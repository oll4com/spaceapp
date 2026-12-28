import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresSpaceStore } from "../src/space-store.js";
import { PostgresControlRepository } from "../src/space-control-repository.js";
import { loadMigrations } from "../src/migrations.js";
import { applyMigration } from "../src/migration-runner.js";
import { integrationPostgres } from "./support/disposable-postgres.js";

// A disposable PostgreSQL: a maintainer's socket in the reports root, else a container.
const postgres = integrationPostgres(process.env.SPACE_CONTROL_TEST_PG_SOCKET, "space-control");
describe.skipIf(postgres.skip)("Space Control repository PostgreSQL writes", () => {
  let pool: pg.Pool;
  let store: PostgresSpaceStore;
  beforeAll(async () => {
    pool = new pg.Pool({ host: await postgres.socket("control-pg-socket"), database: "postgres", user: "postgres", max: 5 });
    store = new PostgresSpaceStore(pool);
    const client = await pool.connect();
    try {
      await client.query("CREATE TABLE IF NOT EXISTS space_schema_migrations (id text PRIMARY KEY, filename text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())");
      for (const migration of await loadMigrations()) {
        if (!(await client.query("SELECT id FROM space_schema_migrations WHERE id = $1", [migration.id])).rowCount) await applyMigration(client, migration);
      }
    } finally { client.release(); }
  }, 60_000);
  afterAll(async () => { await pool?.end(); await postgres.stop(); }, 60_000);

  it("keeps a pane record writable after the pane moves to another room", async () => {
    const source = await store.createRoom({ kind: "AGENT_PROOF", name: "AGENT_PROOF control source", initialPaneCount: 0 });
    const target = await store.createRoom({ kind: "AGENT_PROOF", name: "AGENT_PROOF control target", initialPaneCount: 0 });
    const repository = new PostgresControlRepository(pool);
    const record = { kind: "pane_state" as const, actorId: "shared", key: `pane:${source.id}`, roomId: source.id, version: 1, value: { stoppedAt: "a" } };
    expect(await repository.write(record, 0)).toBe(true);

    expect(await repository.write({ ...record, roomId: target.id, version: 2, value: { stoppedAt: "b" } }, 1)).toBe(true);
    expect(await repository.get("pane_state", "shared", record.key)).toEqual({ ...record, roomId: target.id, version: 2, value: { stoppedAt: "b" } });
    expect(await repository.list("pane_state", "shared", target.id)).toHaveLength(1);
    expect(await repository.list("pane_state", "shared", source.id)).toHaveLength(0);

    expect(await repository.write({ ...record, roomId: target.id, value: { stoppedAt: "stale" } }, 1)).toBe(false);
    expect((await repository.get("pane_state", "shared", record.key))?.value).toEqual({ stoppedAt: "b" });
  });

  // Stable 2026-10-28: run-spaceapp 1.1.9's train went with its captain's old room through room_id's ON DELETE CASCADE (0260).
  it("lists every record of a room and every active one beyond 1,000", async () => {
    const room = await store.createRoom({ kind: "AGENT_PROOF", name: "AGENT_PROOF control many", initialPaneCount: 0 });
    await pool.query(`INSERT INTO space_control_records(kind, actor_id, record_key, room_id, value)
      SELECT 'operation', 'many', 'control_operation:many-' || n, $1, '{"status":"RUNNING"}'::jsonb FROM generate_series(1, 1001) n`, [room.id]);
    const repository = new PostgresControlRepository(pool);
    expect(await repository.list("operation", "many", room.id)).toHaveLength(1001);
    expect((await repository.listActive("operation", ["RUNNING"])).filter((record) => record.actorId === "many")).toHaveLength(1001);
  });

  it("keeps a release train (no room) when its captain's room is deleted, and still needs a room for every other kind", async () => {
    const captainRoom = await store.createRoom({ kind: "AGENT_PROOF", name: "AGENT_PROOF train captain", initialPaneCount: 0 });
    const repository = new PostgresControlRepository(pool);
    const train = { kind: "release_train" as const, actorId: "space", key: "run-spaceapp-test", roomId: captainRoom.id, version: 1,
      value: { product: "run-spaceapp-test", version: "9.9.9", status: "OPEN", roomId: captainRoom.id } };
    expect(await repository.write(train, 0)).toBe(true);
    expect((await pool.query("SELECT room_id FROM space_control_records WHERE kind='release_train' AND record_key='run-spaceapp-test'")).rows).toEqual([{ room_id: null }]);
    await store.deleteRoom(captainRoom.id);
    expect(await repository.get("release_train", "space", "run-spaceapp-test")).toEqual({ ...train, roomId: "" });
    expect(await repository.write({ ...train, value: { ...train.value, status: "PUBLISHING" } }, 1)).toBe(true);
    await expect(pool.query("INSERT INTO space_control_records(kind,actor_id,record_key,room_id,value) VALUES('pane_state','shared','pane:no-room',NULL,'{}'::jsonb)"))
      .rejects.toThrow(/space_control_records_room_check/);
  });
});
