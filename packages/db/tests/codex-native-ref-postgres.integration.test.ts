import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresSpaceStore } from "../src/space-store.js";
import { loadMigrations } from "../src/migrations.js";
import { applyMigration } from "../src/migration-runner.js";
import { integrationPostgres } from "./support/disposable-postgres.js";

const postgres = integrationPostgres(process.env.SPACE_CODEX_REF_TEST_PG_SOCKET, "codex-native-ref");
describe.skipIf(postgres.skip)("Codex native reference recovery PostgreSQL transactions", () => {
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

  let roomId: string;
  async function session() {
    if (!roomId) roomId = (await store.createRoom({ kind: "AGENT_PROOF", name: "AGENT_PROOF Codex native refs", initialPaneCount: 0 })).id;
    const pane = await store.createPane({ roomId, title: "Codex", mode: "TERMINAL", cwd: "/etc" });
    return store.createPaneCliSession({ paneId: pane.id, roomId, runtimeId: "cli:codex", providerId: "codex",
      agentId: "codex", modelId: "gpt-6-astra", reasoningEffort: "medium", cwd: "/etc", status: "RUNNING" });
  }
  async function orphan(thread: string) {
    const old = await session();
    await store.claimPaneCliCodexThread(old.sessionId, thread, "AUTO");
    await pool.query("DELETE FROM pane_cli_sessions WHERE session_id = $1", [old.sessionId]);
    expect((await store.getCliTaskRevision(old.cliTaskRevisionId!))?.nativeTaskRef).toBe(thread);
    expect(await store.getPaneCliCodexThreadOwnership(thread)).toBeNull();
    return old;
  }

  it("recovers a retained revision after its Space session was removed and is idempotent", async () => {
    const thread = "01a0cd3f-7e82-7a03-92dc-0e82b344b441";
    const old = await orphan(thread);
    const active = await session();
    await store.claimPaneCliCodexThread(active.sessionId, thread, "AUTO");
    await store.claimPaneCliCodexThread(active.sessionId, thread, "AUTO");
    expect((await store.getPaneCliSession(active.sessionId))?.codexThreadId).toBe(thread);
    expect((await store.getPaneCliSession(active.sessionId))?.cliTaskRevisionId).toBe(old.cliTaskRevisionId);
    expect((await store.getCliTaskRevision(active.cliTaskRevisionId!))?.nativeTaskRef).toBeNull();
    expect((await store.getCliTaskRevision(old.cliTaskRevisionId!))?.nativeTaskRef).toBe(thread);
  });

  it.each(["RUNNING", "EXITED"] as const)("protects another %s session even with missing ownership metadata", async status => {
    const thread = status === "RUNNING" ? "01a0cd3f-7e82-7a03-92dc-0e82b344b442" : "01a0cd3f-7e82-7a03-92dc-0e82b344b443";
    const owner = await session();
    await store.claimPaneCliCodexThread(owner.sessionId, thread, "AUTO");
    await store.updatePaneCliSession(owner.sessionId, { status, isActive: status === "RUNNING" });
    await pool.query("DELETE FROM pane_cli_codex_thread_ownerships WHERE thread_id = $1", [thread]);
    const target = await session();
    await expect(store.claimPaneCliCodexThread(target.sessionId, thread, "AUTO")).rejects.toThrow(/another logical task/);
    expect((await store.getPaneCliSession(target.sessionId))?.codexThreadId).toBeNull();
    expect((await store.getCliTaskRevision(owner.cliTaskRevisionId!))?.nativeTaskRef).toBe(thread);
    await store.claimPaneCliCodexThread(target.sessionId, thread, "HISTORY_TRANSFER");
    expect((await store.getCliTaskRevision(target.cliTaskRevisionId!))?.nativeTaskRef).toBe(thread);
  });

  it.each(["fresh", "orphan"])("serializes simultaneous claims of a %s thread without unique-key failures", async kind => {
    const thread = kind === "fresh" ? "01a0cd3f-7e82-7a03-92dc-0e82b344b445" : "01a0cd3f-7e82-7a03-92dc-0e82b344b444";
    if (kind === "orphan") await orphan(thread);
    const [a, b] = await Promise.all([session(), session()]);
    const outcomes = await Promise.allSettled([a,b].map(s => store.claimPaneCliCodexThread(s.sessionId, thread, "AUTO")));
    expect(outcomes.filter(r => r.status === "fulfilled")).toHaveLength(1);
    const rejected = outcomes.find(r => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason.message).toMatch(/permanently owned|another logical task/);
    const owner = await store.getPaneCliCodexThreadOwnership(thread);
    const loser = owner?.cliSessionId === a.sessionId ? b : a;
    expect((await store.getPaneCliSession(loser.sessionId))?.codexThreadId).toBeNull();
    expect((await pool.query("SELECT count(*)::int AS n FROM cli_task_revisions WHERE native_task_ref=$1", [thread])).rows[0].n).toBe(1);
  });
});
