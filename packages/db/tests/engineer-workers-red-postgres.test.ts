import { engineerCopilotPaneMetadataSchema } from "@space/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyPendingMigrations } from "../src/migration-runner.js";
import { loadMigrations } from "../src/migrations.js";
import { PostgresSpaceStore } from "../src/space-store.js";
import { disposablePostgresUnavailableReason, startDisposablePostgres, type DisposablePostgres } from "./support/disposable-postgres.js";

const unavailable = disposablePostgresUnavailableReason();

// Operator 19/12: a pane another copilot opens is red with that copilot's icon; 0483 turns the open Engineer workers so.
describe.skipIf(unavailable !== null)(`0483 Engineer workers red and 0484 every open pane colored on disposable PostgreSQL${unavailable ? ` (${unavailable})` : ""}`, () => {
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
      const created = await store.createPane({ roomId: room.id, title: "Engineer", mode: "TERMINAL" });
      await pool.query(`UPDATE panes SET engineer_copilot_metadata = $2, is_closed = $3, task_metadata = $4, category_color = $5 WHERE id = $1`,
        [created.id, { version: 1, role }, closed, { topics: [{ title: "Kickoff", summary: "", source: "ai", at, fromNous: true }] }, color]);
      return created.id;
    };
    const ids = [await pane("WORKER", null), await pane("WORKER", "blue"), await pane("WORKER", "green"), await pane("WORKER", null, true), await pane("LEAD", null)];
    await pool.query(migrations[index]!.sql);
    const rows = new Map((await pool.query<{ id: string; color: string | null; topic: Record<string, unknown> }>(
      "SELECT id, category_color AS color, task_metadata->'topics'->0 AS topic FROM panes")).rows.map((row) => [row.id, row]));
    expect(ids.map((id) => rows.get(id)!.color)).toEqual(["red", "red", "green", null, null]);
    expect(ids.map((id) => rows.get(id)!.topic.fromCopilot ?? rows.get(id)!.topic.fromNous)).toEqual(["ENGINEER_COPILOT", "ENGINEER_COPILOT", "ENGINEER_COPILOT", true, true]);
  }, 120_000);

  // Operator 19/12: every pane shows its opener's color; the store gives an uncolored new pane purple, and 0484 colors the open uncolored ones.
  it("makes a new uncolored pane purple, and 0484 colors open uncolored panes by opener, never a chosen color or a closed pane", async () => {
    await server.createDatabase("every_colored");
    const pool = server.pool("every_colored");
    const migrations = await loadMigrations();
    const index = migrations.findIndex((item) => item.filename.startsWith("0484_every_open_pane_colored"));
    expect(index).toBeGreaterThan(0);
    const client = await pool.connect();
    try { await applyPendingMigrations(client, migrations.slice(0, index)); } finally { client.release(); }
    const store = new PostgresSpaceStore(pool);
    const room = await store.createRoom({ kind: "AGENT_PROOF", name: "AGENT_PROOF colors", initialPaneCount: 0 });
    const files = (requestId: string) => store.createPanes([{ roomId: room.id, title: "Files", mode: "FILES" }], "trace_colors", { actorId: "user_1", requestId, payloadHash: requestId });
    const [fresh] = await files("web:fresh");
    expect(fresh!.categoryColor).toBe("purple");
    const [nous] = await files("nous:turn_1:call_1"), [task] = await files("control_open:abc");
    const [worker, operator, chosen, closed] = await Promise.all([1, 2, 3, 4].map(() => store.createPane({ roomId: room.id, title: "Pane", mode: "TERMINAL" })));
    await pool.query("UPDATE panes SET category_color = NULL WHERE id = ANY($1)", [[nous!.id, task!.id, worker!.id, operator!.id, closed!.id]]);
    await pool.query("UPDATE panes SET engineer_copilot_metadata = $2 WHERE id = $1", [worker!.id, { version: 1, role: "WORKER" }]);
    await pool.query("UPDATE panes SET category_color = 'green' WHERE id = $1", [chosen!.id]);
    await pool.query("UPDATE panes SET is_closed = true WHERE id = $1", [closed!.id]);

    await pool.query(migrations[index]!.sql);
    const colors = new Map((await pool.query<{ id: string; color: string | null }>("SELECT id, category_color AS color FROM panes")).rows.map((row) => [row.id, row.color]));
    expect([nous, task, worker, operator, chosen, closed].map((pane) => colors.get(pane!.id))).toEqual(["blue", "purple", "red", "yellow", "green", null]);
  }, 120_000);

  // Operator 23/12: workers are CLI tabs inside the Engineer Copilot, so no list, count or order of a room has them.
  it("keeps an Engineer CLI tab out of its room's list, cap, order and overview, and finds it by id", async () => {
    await server.createDatabase("engineer_tabs");
    const pool = server.pool("engineer_tabs");
    const client = await pool.connect();
    try { await applyPendingMigrations(client, await loadMigrations()); } finally { client.release(); }
    const store = new PostgresSpaceStore(pool);
    const room = await store.createRoom({ kind: "AGENT_PROOF", name: "AGENT_PROOF tabs", initialPaneCount: 0 });
    const open = (title: string) => store.createPane({ roomId: room.id, title, mode: "TERMINAL" });
    const first = await open("One");
    const tabs = [];
    for (let n = 0; n < room.paneCap; n += 1) tabs.push(await store.createPane({ roomId: room.id, title: `Tab ${n}`, mode: "TERMINAL",
      engineerCopilotMetadata: engineerCopilotPaneMetadataSchema.parse({ version: 1, role: "WORKER", projectId: `engproj:tab${String(n).padStart(5, "0")}` }) }));
    expect(tabs[0]!.engineerCopilotMetadata).toMatchObject({ role: "WORKER", projectId: "engproj:tab00000" });
    const second = await open("Two");
    expect((await store.listPanes(room.id)).map((pane) => pane.id)).toEqual([first.id, second.id]);
    expect(await store.listPanes(room.id, false, true)).toHaveLength(room.paneCap + 2);
    expect((await store.getPane(tabs[0]!.id)).id).toBe(tabs[0]!.id);
    expect((await store.reorderPanes(room.id, [second.id, first.id])).map((pane) => pane.id)).toEqual([second.id, first.id]);
    expect((await store.listPanes(room.id)).map((pane) => pane.id)).toEqual([second.id, first.id]);
  }, 120_000);

  it("0485 colors the closed uncolored panes too, so one reopened later keeps a color", async () => {
    await server.createDatabase("closed_colored");
    const pool = server.pool("closed_colored");
    const migrations = await loadMigrations();
    const index = migrations.findIndex((item) => item.filename.startsWith("0485_closed_panes_colored"));
    expect(index).toBeGreaterThan(0);
    const client = await pool.connect();
    try { await applyPendingMigrations(client, migrations.slice(0, index)); } finally { client.release(); }
    const store = new PostgresSpaceStore(pool);
    const room = await store.createRoom({ kind: "AGENT_PROOF", name: "AGENT_PROOF closed", initialPaneCount: 0 });
    const [closed, chosen] = await Promise.all([1, 2].map(() => store.createPane({ roomId: room.id, title: "Pane", mode: "TERMINAL" })));
    await pool.query("UPDATE panes SET category_color = NULL, is_closed = true WHERE id = $1", [closed!.id]);
    await pool.query("UPDATE panes SET category_color = 'green', is_closed = true WHERE id = $1", [chosen!.id]);
    await pool.query(migrations[index]!.sql);
    const colors = new Map((await pool.query<{ id: string; color: string | null }>("SELECT id, category_color AS color FROM panes")).rows.map((row) => [row.id, row.color]));
    expect([closed, chosen].map((pane) => colors.get(pane!.id))).toEqual(["yellow", "green"]);
  }, 120_000);
});
