import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyPendingMigrations } from "../src/migration-runner.js";
import { loadMigrations } from "../src/migrations.js";
import { PostgresSpaceStore } from "../src/space-store.js";
import { disposablePostgresUnavailableReason, startDisposablePostgres, type DisposablePostgres } from "./support/disposable-postgres.js";

const unavailable = disposablePostgresUnavailableReason();

// Operator 19/12: a pane another copilot opens is red with that copilot's icon; 0483 turns the open Engineer workers so.
describe.skipIf(unavailable !== null)(`0483 Engineer workers red on disposable PostgreSQL${unavailable ? ` (${unavailable})` : ""}`, () => {
  let server: DisposablePostgres;
  beforeAll(async () => { server = await startDisposablePostgres("engineer-red"); }, 120_000);
  afterAll(async () => { await server?.stop(); }, 120_000);

  it("colors open uncolored or blue workers red and marks their kickoff line, never the lead, a closed worker or an operator color", async () => {
    await server.createDatabase("engineer_red");
    const pool = server.pool("engineer_red");
    const migrations = await loadMigrations();
    const index = migrations.findIndex((item) => item.filename.startsWith("0483_engineer_workers_red"));
    expect(index).toBeGreaterThan(0);
    const client = await pool.connect();
    try { await applyPendingMigrations(client, migrations.slice(0, index)); } finally { client.release(); }
    const store = new PostgresSpaceStore(pool);
    const room = await store.createRoom({ kind: "AGENT_PROOF", name: "AGENT_PROOF red", initialPaneCount: 0 });
    const at = "2026-12-19T03:00:00.000Z";
    const pane = async (role: "WORKER" | "LEAD", color: "blue" | "green" | null, closed = false) => {
      const created = await store.createPane({ roomId: room.id, title: "Engineer", mode: "TERMINAL", ...(color ? { categoryColor: color } : {}) });
      await pool.query(`UPDATE panes SET engineer_copilot_metadata = $2, is_closed = $3, task_metadata = $4 WHERE id = $1`,
        [created.id, { version: 1, role }, closed, { topics: [{ title: "Kickoff", summary: "", source: "ai", at, fromNous: true }] }]);
      return created.id;
    };
    const ids = [await pane("WORKER", null), await pane("WORKER", "blue"), await pane("WORKER", "green"), await pane("WORKER", null, true), await pane("LEAD", null)];
    await pool.query(migrations[index]!.sql);
    const rows = new Map((await pool.query<{ id: string; color: string | null; topic: Record<string, unknown> }>(
      "SELECT id, category_color AS color, task_metadata->'topics'->0 AS topic FROM panes")).rows.map((row) => [row.id, row]));
    expect(ids.map((id) => rows.get(id)!.color)).toEqual(["red", "red", "green", null, null]);
    expect(ids.map((id) => rows.get(id)!.topic.fromCopilot ?? rows.get(id)!.topic.fromNous)).toEqual(["ENGINEER_COPILOT", "ENGINEER_COPILOT", "ENGINEER_COPILOT", true, true]);
  }, 120_000);
});
