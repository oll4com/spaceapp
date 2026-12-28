import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  taskMetadataSchema,
  taskTitleSettingsSchema,
  type TaskTitleState,
} from "@space/contracts";
import { PostgresSpaceStore } from "../src/space-store.js";
import { PostgresTaskTitleRepository } from "../src/task-title-repository.js";
import { loadMigrations } from "../src/migrations.js";
import { applyMigration } from "../src/migration-runner.js";
import { integrationPostgres } from "./support/disposable-postgres.js";
const postgres = integrationPostgres(process.env.SPACE_TASK_TITLES_TEST_PG_SOCKET, "task-titles");
describe.skipIf(postgres.skip)("task title PostgreSQL transactions", () => {
  let pool: pg.Pool,
    store: PostgresSpaceStore,
    repository: PostgresTaskTitleRepository;
  beforeAll(async () => {
    pool = new pg.Pool({
      host: await postgres.socket(),
      user: "postgres",
      database: "postgres",
      max: 6,
    });
    store = new PostgresSpaceStore(pool);
    repository = new PostgresTaskTitleRepository(pool);
    const client = await pool.connect();
    try {
      await client.query(
        "CREATE TABLE IF NOT EXISTS space_schema_migrations(id text PRIMARY KEY,filename text NOT NULL,applied_at timestamptz DEFAULT now())",
      );
      for (const migration of await loadMigrations())
        if (
          !(
            await client.query(
              "SELECT id FROM space_schema_migrations WHERE id=$1",
              [migration.id],
            )
          ).rowCount
        )
          await applyMigration(client, migration);
    } finally {
      client.release();
    }
  }, 60_000);
  afterAll(async () => {
    await pool?.end();
    await postgres.stop();
  }, 60_000);
  async function fixture() {
    const room = await store.createRoom({
      kind: "AGENT_PROOF",
      name: "AGENT_PROOF task title transaction",
      initialPaneCount: 0,
    });
    const pane = await store.createPane({
      roomId: room.id,
      title: "Initial title",
      mode: "TERMINAL",
      terminalRuntimeId: "cli:qwen",
      cwd: "/title-test",
    });
    const session = await store.createPaneCliSession({
      paneId: pane.id,
      roomId: room.id,
      runtimeId: "cli:qwen",
      providerId: "qwen",
      agentId: "qwen",
      modelId: null,
      reasoningEffort: "none",
      cwd: "/title-test",
    });
    const key = `task:${pane.id}`,
      now = new Date().toISOString();
    const state: TaskTitleState = {
      key,
      version: 1,
      paneId: pane.id,
      sessionId: session.sessionId,
      runtimeId: session.runtimeId,
      nativeId: null,
      revisionId: session.cliTaskRevisionId,
      requestHash: "test-hash",
      request: "Repair workspace navigation",
      title: "Workspace navigation",
      dueAt: now,
      lastAttemptAt: null,
      preferredCandidateId: null,
      metadata: taskMetadataSchema.parse({
        taskKey: key,
        version: 1,
        description: "Improve navigation",
        steps: [],
        source: "ai",
        generationStatus: "ready",
        nativeSyncStatus: "unsupported",
        updatedAt: now,
      }),
    };
    await repository.enqueue(state, 0);
    return { pane, session, state, now };
  }
  it("projects pane metadata and task history in one transaction and rejects stale versions", async () => {
    const f = await fixture();
    expect((await store.applyTaskTitle(f.state))?.title).toBe(
      "Workspace navigation",
    );
    expect(
      (await store.getCliTaskRevision(f.session.cliTaskRevisionId!))
        ?.displayTitle,
    ).toBe("Workspace navigation");
    const newer = {
      ...f.state,
      version: 2,
      title: "New request",
      metadata: { ...f.state.metadata, version: 2 },
    };
    await repository.enqueue(newer, 1);
    expect(await store.applyTaskTitle(f.state)).toBeNull();
    await store.applyTaskTitle(newer);
    expect((await store.getPane(f.pane.id)).title).toBe("New request");
  });
  it("lets a transcript write that holds the session finish while a title waits on it (API audit 6/11: 155 deadlocks)", async () => {
    const f = await fixture();
    const writer = await pool.connect();
    try {
      // A transcript write locks its session row, then its INSERT checks the pane's key (foreign key).
      await writer.query("BEGIN");
      await writer.query("SELECT 1 FROM pane_cli_sessions WHERE session_id=$1 FOR UPDATE", [f.session.sessionId]);
      const title = store.applyTaskTitle(f.state).catch((error: unknown) => error);
      while (!(await pool.query("SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock'")).rowCount)
        await new Promise((resolve) => setTimeout(resolve, 20));
      await writer.query(
        "INSERT INTO pane_cli_transcript_chunks (chunk_id,session_id,pane_id,room_id,sequence,stream,content,byte_length) VALUES ($1,$2,$3,$4,0,'stdout','x',1)",
        [`cli_chunk:${f.pane.id}`, f.session.sessionId, f.pane.id, f.pane.roomId],
      );
      await writer.query("COMMIT");
      expect(((await title) as { title?: string } | null)?.title).toBe("Workspace navigation");
    } finally {
      writer.release();
    }
  });
  it("preserves a manual title when an older automatic result reaches projection", async () => {
    const f = await fixture();
    await store.updatePane(f.pane.id, {
      title: "Pinned title",
      titleSource: "manual",
    });
    await store.applyTaskTitle(f.state);
    expect((await store.getPane(f.pane.id)).title).toBe("Pinned title");
    expect(
      (await store.getCliTaskRevision(f.session.cliTaskRevisionId!))
        ?.displayTitle,
    ).toBe("Pinned title");
  });
  it("leases a queue item once and rejects a superseded worker result", async () => {
    await pool.query("UPDATE task_title_states SET due_at=NULL");
    const f = await fixture();
    const claims = await Promise.all(
      Array.from({ length: 4 }, () => repository.claim(f.now)),
    );
    expect(claims.filter(Boolean)).toHaveLength(1);
    const lease = claims.find(Boolean)!;
    await repository.enqueue({ ...f.state, version: 2 }, 1);
    expect(await repository.finish(lease, { ...f.state, dueAt: null })).toBe(
      false,
    );
    expect((await repository.claim(f.now))?.state.version).toBe(2);
  });
  it("caps no total across tasks: competing tasks each get their attempt", async () => {
    await pool.query("DELETE FROM task_title_attempts");
    const policy = taskTitleSettingsSchema.parse({});
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        repository.reserveAttempt(
          `budget:${index}`,
          "free",
          new Date().toISOString(),
          policy,
        ),
      ),
    );
    expect(results.filter(Boolean)).toHaveLength(8);
  });
  it("serializes competing batches while permitting exactly one fallback", async () => {
    await pool.query("DELETE FROM task_title_attempts");
    const policy = taskTitleSettingsSchema.parse({}),
      now = new Date().toISOString();
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        repository.reserveAttempt(
          "same-task",
          "first",
          now,
          policy,
          `batch-${index}`,
        ),
      ),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    const batch = `batch-${results.indexOf(true)}`;
    expect(
      await repository.reserveAttempt(
        "same-task",
        "fallback",
        now,
        policy,
        batch,
      ),
    ).toBe(true);
    expect(
      await repository.reserveAttempt("same-task", "third", now, policy, batch),
    ).toBe(false);
    expect(await repository.latestAttempt("same-task")).toBe(now);
    expect(
      await repository.reserveAttempt(
        "same-task",
        "first",
        new Date(Date.parse(now) + 60_000).toISOString(),
        policy,
        "later-batch",
      ),
    ).toBe(true);
  });
});
