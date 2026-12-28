import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresSpaceStore, paneCliTranscriptTrimStep } from "../src/space-store.js";
import { loadMigrations } from "../src/migrations.js";
import { applyMigration } from "../src/migration-runner.js";
import { PANE_CLI_TRANSCRIPT_CHUNK_CAP } from "@space/runtime";
import { integrationPostgres } from "./support/disposable-postgres.js";

const postgres = integrationPostgres(process.env.SPACE_CLI_OUTPUT_TEST_PG_SOCKET, "cli-host-output");
describe.skipIf(postgres.skip)("CLI host output PostgreSQL atomicity", () => {
  let pool: pg.Pool;
  let store: PostgresSpaceStore;
  beforeAll(async () => {
    pool = new pg.Pool({ host: await postgres.socket(), user: "postgres", database: "postgres", max: 4 });
    store = new PostgresSpaceStore(pool);
    const client = await pool.connect();
    try {
      await client.query("CREATE TABLE IF NOT EXISTS space_schema_migrations(id text PRIMARY KEY,filename text NOT NULL,applied_at timestamptz DEFAULT now())");
      for (const migration of await loadMigrations()) {
        if (!(await client.query("SELECT id FROM space_schema_migrations WHERE id=$1", [migration.id])).rowCount) {
          await applyMigration(client, migration);
        }
      }
    } finally { client.release(); }
  }, 60000);
  afterAll(async () => { await pool?.end(); await postgres.stop(); }, 60_000);

  it("records pane closure without rewriting historical session failures", async () => {
    const room = await store.createRoom({ kind: "AGENT_PROOF", name: "AGENT_PROOF closure reason", initialPaneCount: 0 });
    const pane = await store.createPane({ roomId: room.id, title: "CLI", mode: "TERMINAL" });
    try {
      const identity = {
        paneId: pane.id, roomId: room.id, runtimeId: "cli:codex", providerId: "codex",
        agentId: "codex", modelId: null, reasoningEffort: "medium", cwd: "/etc"
      };
      const failed = await store.createPaneCliSession({
        ...identity, status: "ERROR", statusReason: "Provider authentication failed.", isActive: false
      });
      const running = await store.createPaneCliSession({
        ...identity, status: "RUNNING", statusReason: "CLI running.", isActive: true
      });
      const historicalBeforeClose = await store.getPaneCliSession(failed.sessionId);
      await store.updatePane(pane.id, { isClosed: true, status: "CLOSED" });
      expect(await store.getPaneCliSession(running.sessionId)).toMatchObject({
        status: "EXITED", statusReason: "Pane closed by operator.", isActive: false,
        endedAt: expect.any(String)
      });
      expect(await store.getPaneCliSession(failed.sessionId)).toEqual(historicalBeforeClose);
      const exited = await store.getPaneCliSession(running.sessionId);
      await store.updatePane(pane.id, { isClosed: true, status: "CLOSED" });
      expect(await store.getPaneCliSession(running.sessionId)).toEqual(exited);
    } finally {
      await store.deleteRoom(room.id);
    }
  });

  it("rolls back partial output, retries without gaps and deduplicates concurrent replays", async () => {
    const room = await store.createRoom({ kind: "AGENT_PROOF", name: "AGENT_PROOF oversized output", initialPaneCount: 0 });
    const pane = await store.createPane({ roomId: room.id, title: "Output", mode: "TERMINAL", cwd: "/etc" });
    const session = await store.createPaneCliSession({
      paneId: pane.id, roomId: room.id, runtimeId: "cli:codex", providerId: "codex",
      agentId: "codex", modelId: null, reasoningEffort: "high", cwd: "/etc"
    });
    const content = "α😀漢".repeat(14000);
    const input = {
      sessionId: session.sessionId, paneId: pane.id, roomId: room.id,
      generationId: "019f4e26-28e1-7cb8-8e82-5fe14f793741", outputSequence: 7,
      stream: "stdout" as const, content
    };
    await pool.query(`CREATE FUNCTION reject_second_output_row() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.sequence = 1 THEN RAISE EXCEPTION 'injected output write failure'; END IF; RETURN NEW; END $$`);
    await pool.query("CREATE TRIGGER fail_output BEFORE INSERT ON pane_cli_transcript_chunks FOR EACH ROW EXECUTE FUNCTION reject_second_output_row()");
    // The failing row is the oversized batch's second one: the whole list rolls back, the next batch too.
    await expect(store.appendPaneCliHostOutputChunks([input, { ...input, outputSequence: 8, content: "next" }]))
      .rejects.toThrow("injected output write failure");
    expect(await store.listPaneCliTranscriptChunks(session.sessionId)).toEqual([]);
    expect(await store.getPaneCliHostOutputCursor(session.sessionId, input.generationId)).toBe(-1);
    await pool.query("DROP TRIGGER fail_output ON pane_cli_transcript_chunks");
    await pool.query("DROP FUNCTION reject_second_output_row()");
    const [first, second] = await Promise.all([
      store.appendPaneCliHostOutputChunks([input]), store.appendPaneCliHostOutputChunks([input])
    ]);
    expect(second).toBe(first);
    const rows = await store.listPaneCliTranscriptChunks(session.sessionId);
    expect(rows.at(-1)?.sequence).toBe(first);
    expect(rows.length).toBeGreaterThan(1);
    expect(rows.map(row => row.content).join("")).toBe(content);
    expect(rows.map(row => row.sequence)).toEqual(rows.map((_, i) => i));
    expect(rows.every(row => row.content.length <= 32768 && row.byteLength <= 65536)).toBe(true);
    expect(rows.slice(0, -1).every(row => row.hostOutputSequence === null)).toBe(true);
    expect(await store.getPaneCliHostOutputCursor(session.sessionId, input.generationId)).toBe(7);
    await store.appendPaneCliHostOutputChunks([{ ...input, outputSequence: 8, content: "next" }]);
    expect((await store.listPaneCliTranscriptChunks(session.sessionId)).map(row => row.content).join("")).toBe(content + "next");
  });

  it("stores overlapping lists from two transports once, in order, with the replay cursor and the throttled task preview", async () => {
    const room = await store.createRoom({ kind: "AGENT_PROOF", name: "AGENT_PROOF host output lists", initialPaneCount: 0 });
    const pane = await store.createPane({ roomId: room.id, title: "Lists", mode: "TERMINAL", cwd: "/etc" });
    const session = await store.createPaneCliSession({
      paneId: pane.id, roomId: room.id, runtimeId: "cli:codex", providerId: "codex",
      agentId: "codex", modelId: null, reasoningEffort: "high", cwd: "/etc"
    });
    const generationId = "019f4e26-28e1-7cb8-8e82-5fe14f793741";
    const batch = (outputSequence: number, content = `k${outputSequence} `) => ({
      sessionId: session.sessionId, paneId: pane.id, roomId: room.id, generationId, outputSequence, stream: "stdout" as const, content
    });
    const [k1, k2, k3, k4, k5] = [1, 2, 3, 4, 5].map((n) => batch(n));
    const preview = async () => (await store.getCliTaskRevision(session.cliTaskRevisionId!))?.preview;
    const previewBefore = await preview();
    // Either transport may lock first; the second stores only what the first did not, and a batch repeated in a list goes in once.
    const [a, b] = await Promise.all([
      store.appendPaneCliHostOutputChunks([k1!, k2!, k3!]),
      store.appendPaneCliHostOutputChunks([k1!, k2!, k2!, k3!, k4!, k5!, k5!])
    ]);
    expect([a, b]).toEqual([2, 4]);
    let rows = await store.listPaneCliTranscriptChunks(session.sessionId);
    expect(rows.map((row) => [row.sequence, row.content, row.hostOutputSequence]))
      .toEqual([1, 2, 3, 4, 5].map((n, i) => [i, `k${n} `, n]));
    expect(await store.getPaneCliHostOutputCursor(session.sessionId, generationId)).toBe(5);

    // An oversized batch keeps its cursor on its final row only, and the list's last batch follows it.
    const big = batch(6, "α😀漢".repeat(14000));
    const last = await store.appendPaneCliHostOutputChunks([big, batch(7, "tail")]);
    rows = await store.listPaneCliTranscriptChunks(session.sessionId);
    const added = rows.slice(5);
    expect(added.length).toBeGreaterThan(2);
    expect(added.map((row) => row.sequence)).toEqual(added.map((_, i) => 5 + i));
    expect(added.slice(0, -2).every((row) => row.hostOutputSequence === null)).toBe(true);
    expect(added.slice(-2).map((row) => row.hostOutputSequence)).toEqual([6, 7]);
    expect(added.slice(0, -1).map((row) => row.content).join("")).toBe(big.content);
    expect(last).toBe(rows.at(-1)?.sequence);
    expect(await store.getPaneCliHostOutputCursor(session.sessionId, generationId)).toBe(7);

    // Without a preview the task's preview stays; a preview-only write sets it and stores no row.
    expect(await preview()).toBe(previewBefore);
    expect(await store.appendPaneCliHostOutputChunks([], batch(7, "tail"))).toBe(-1);
    expect(await preview()).toBe("tail");
    expect(await store.listPaneCliTranscriptChunks(session.sessionId)).toEqual(rows);
    await expect(store.appendPaneCliHostOutputChunks([k1!, { ...k2!, sessionId: "cli_session:other" }])).rejects.toThrow("one CLI session");
  });

  async function retentionFixture() {
    const room = await store.createRoom({ kind: "AGENT_PROOF", name: "AGENT_PROOF transcript retention", initialPaneCount: 0 });
    const pane = await store.createPane({ roomId: room.id, title: "Retention", mode: "TERMINAL", cwd: "/etc" });
    const session = await store.createPaneCliSession({
      paneId: pane.id, roomId: room.id, runtimeId: "cli:codex", providerId: "codex",
      agentId: "codex", modelId: null, reasoningEffort: "high", cwd: "/etc"
    });
    // Sparse sequences and reversed timestamps exercise retention by sequence,
    // rather than an assumed contiguous counter or timestamp ordering.
    await pool.query(`
      INSERT INTO pane_cli_transcript_chunks
        (chunk_id,session_id,pane_id,room_id,sequence,stream,content,byte_length,created_at)
      SELECT $1 || ':' || n,$1,$2,$3,n*3,'stdout','seed',4,now()-n*interval '1 second'
      FROM generate_series(0,$4::integer-2) n
    `, [session.sessionId, pane.id, room.id, PANE_CLI_TRANSCRIPT_CHUNK_CAP]);
    return { room, pane, session };
  }

  it("retains exactly the latest chunks at the cap, across gaps and late older writes", async () => {
    const { room, pane, session } = await retentionFixture();
    const input = { sessionId: session.sessionId, paneId: pane.id, roomId: room.id, stream: "stdout" as const, content: "new" };
    const first = await store.appendPaneCliTranscriptChunkAtNextSequence(input);
    const atCap = await store.listPaneCliTranscriptChunks(session.sessionId);
    expect(atCap).toHaveLength(PANE_CLI_TRANSCRIPT_CHUNK_CAP);
    expect(atCap[0]?.sequence).toBe(0);
    const second = await store.appendPaneCliTranscriptChunkAtNextSequence(input);
    await store.appendPaneCliTranscriptChunk({ ...input, sequence: 1, content: "late older output" });
    const retained = await store.listPaneCliTranscriptChunks(session.sessionId);
    expect(retained.map(row => row.sequence)).toEqual([
      ...Array.from({ length: PANE_CLI_TRANSCRIPT_CHUNK_CAP-2 }, (_, i) => (i+1)*3),
      first.sequence, second.sequence
    ]);
  });

  it("trims host output once per step and never holds a full step past the cap", async () => {
    const { room, pane, session } = await retentionFixture();
    const counts: number[] = [];
    for (let outputSequence = 0; outputSequence < paneCliTranscriptTrimStep + 2; outputSequence += 1) {
      await store.appendPaneCliHostOutputChunks([{
        sessionId: session.sessionId, paneId: pane.id, roomId: room.id,
        generationId: "019f4e26-28e1-7cb8-8e82-5fe14f793742", outputSequence, stream: "stdout", content: "x"
      }]);
      counts.push(Number((await pool.query("SELECT count(*) AS n FROM pane_cli_transcript_chunks WHERE session_id=$1", [session.sessionId])).rows[0].n));
    }
    expect(Math.max(...counts)).toBeLessThan(PANE_CLI_TRANSCRIPT_CHUNK_CAP + paneCliTranscriptTrimStep);
    expect(counts.filter((count, index) => index > 0 && count < counts[index - 1]!)).toEqual([PANE_CLI_TRANSCRIPT_CHUNK_CAP]);
    expect(await store.listPaneCliTranscriptChunks(session.sessionId)).toHaveLength(PANE_CLI_TRANSCRIPT_CHUNK_CAP);
  });

  it("carries DEC modes opened in trimmed or unread rows to the replay tail, and not closed ones (nous_msg:8cc047a3abc64287982d92d5)", async () => {
    const { room, pane, session } = await retentionFixture();
    await pool.query(`UPDATE pane_cli_transcript_chunks SET content = $2 WHERE session_id = $1 AND sequence = 0`,
      [session.sessionId, "\x1b[?1049h\x1b[?1003h\x1b[?2004h"]);
    await pool.query(`UPDATE pane_cli_transcript_chunks SET content = $2 WHERE session_id = $1 AND sequence = 3`, [session.sessionId, "\x1b[?2004l"]);
    for (let outputSequence = 0; outputSequence < paneCliTranscriptTrimStep + 2; outputSequence += 1) {
      await store.appendPaneCliHostOutputChunks([{
        sessionId: session.sessionId, paneId: pane.id, roomId: room.id,
        generationId: "019f4e26-28e1-7cb8-8e82-5fe14f793743", outputSequence, stream: "stdout", content: outputSequence === 0 ? "\x1b[?1006h" : "x"
      }]);
    }
    const tail = await store.listPaneCliTranscriptChunks(session.sessionId);
    expect((await pool.query("SELECT 1 FROM pane_cli_transcript_chunks WHERE session_id=$1 AND sequence=0", [session.sessionId])).rowCount).toBe(0);
    // Trimmed rows (0, 3) and a mode in a row still stored but before the tail both count.
    expect(await store.getPaneCliTerminalModes(session.sessionId, tail.at(-2)!.sequence)).toBe("\x1b[?1049h\x1b[?1003h\x1b[?1006h");
  });

  it("prunes split host output atomically and keeps its replay cursor idempotent", async () => {
    const { room, pane, session } = await retentionFixture();
    const input = {
      sessionId: session.sessionId, paneId: pane.id, roomId: room.id,
      generationId: "019f4e26-28e1-7cb8-8e82-5fe14f793741", outputSequence: 7,
      stream: "stdout" as const, content: "α😀漢".repeat(14000)
    };
    const written = await store.appendPaneCliHostOutputChunks([input]);
    const retained = await store.listPaneCliTranscriptChunks(session.sessionId);
    const outputRows = retained.filter(row => row.content !== "seed");
    expect(outputRows.length).toBeGreaterThan(1);
    expect(retained).toHaveLength(PANE_CLI_TRANSCRIPT_CHUNK_CAP);
    expect(retained[0]?.sequence).toBe((outputRows.length-1)*3);
    expect(outputRows.map(row => row.content).join("")).toBe(input.content);
    expect(retained.at(-1)?.sequence).toBe(written);
    expect(await store.appendPaneCliHostOutputChunks([input])).toBe(written);
    expect((await store.listPaneCliTranscriptChunks(session.sessionId)).map(row => row.chunkId))
      .toEqual(retained.map(row => row.chunkId));
    expect(await store.getPaneCliHostOutputCursor(session.sessionId, input.generationId)).toBe(7);
  });
});
