// Nous Cloud second phone (migration 0435) on a real, disposable PostgreSQL: the rows the provisioner writes over psql (default tenant)
// are what the store lists, and the table refuses slot 1, a slot above 20, a malformed hash and a second row for one slot.
// Skips without Docker.
import { createHash } from "node:crypto";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyPendingMigrations } from "../src/migration-runner.js";
import { loadMigrations } from "../src/migrations.js";
import { PostgresSpaceStore } from "../src/space-store.js";
import { disposablePostgresUnavailableReason, startDisposablePostgres, type DisposablePostgres } from "./support/disposable-postgres.js";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const unavailable = disposablePostgresUnavailableReason();
describe.skipIf(unavailable !== null)(`Owner device credentials on PostgreSQL${unavailable ? ` (skipped: ${unavailable})` : ""}`, () => {
  let server: DisposablePostgres;
  let pool: pg.Pool;
  beforeAll(async () => {
    server = await startDisposablePostgres("owner-device");
    await server.createDatabase("space_owner_device");
    pool = server.pool("space_owner_device", 2);
    const client = await pool.connect();
    try { await applyPendingMigrations(client, await loadMigrations()); } finally { client.release(); }
  }, 120_000);
  afterAll(async () => { await pool?.end(); await server?.stop(); });

  it("lists the provisioner's rows by slot and refuses bad ones", async () => {
    const insert = (slot: number, id: string, hash: string) => pool.query("INSERT INTO owner_device_credentials (slot, id, secret_sha256) VALUES ($1, $2, $3)", [slot, id, hash]);
    await insert(3, "odc_b", sha("three"));
    await insert(2, "odc_a", sha("two"));
    const store = new PostgresSpaceStore(pool);
    expect(await store.listOwnerDeviceCredentials()).toEqual([
      { slot: 2, id: "odc_a", secretSha256: sha("two") },
      { slot: 3, id: "odc_b", secretSha256: sha("three") }
    ]);
    await expect(insert(1, "odc_c", sha("one"))).rejects.toThrow();
    await expect(insert(21, "odc_d", sha("x"))).rejects.toThrow();
    await expect(insert(4, "odc_e", "NOT-A-HASH")).rejects.toThrow();
    await expect(insert(2, "odc_f", sha("again"))).rejects.toThrow();
    await pool.query("DELETE FROM owner_device_credentials WHERE slot = 2");
    expect((await store.listOwnerDeviceCredentials()).map((row) => row.slot)).toEqual([3]);
  });
});
