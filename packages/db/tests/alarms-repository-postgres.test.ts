// Alarms on a real, disposable PostgreSQL (migration 0427) and in memory: save, list by time, due by next ring, owner-only delete.
// Skips the PostgreSQL half without Docker.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Alarm } from "@space/contracts";
import { InMemoryAlarmsRepository, PostgresAlarmsRepository, type AlarmsRepository } from "../src/alarms-repository.js";
import { applyPendingMigrations } from "../src/migration-runner.js";
import { loadMigrations } from "../src/migrations.js";
import { disposablePostgresUnavailableReason, startDisposablePostgres, type DisposablePostgres } from "./support/disposable-postgres.js";

const owner = "user:alarms";
const base: Omit<Alarm, "id"> = { ownerUserId: owner, label: "Cook", time: "13:00", days: [], date: "2026-11-29", timeZone: "Asia$1Jakarta", sound: "alarm",
  snoozeMinutes: 10, enabled: true, nextAt: "2026-11-29T06:00:00.000Z", createdAt: "2026-11-29T05:29:00.000Z", updatedAt: "2026-11-29T05:29:00.000Z" };

async function behaves(repository: AlarmsRepository) {
  const cook = await repository.save(base);
  const wake = await repository.save({ ...base, label: "Wake", time: "06:30", days: [1, 2, 3, 4, 5], date: null, nextAt: "2026-11-29T23:30:00.000Z" });
  expect((await repository.list(owner)).map((item) => item.label)).toEqual(["Wake", "Cook"]);
  expect(await repository.get(owner, cook.id)).toEqual(cook);
  expect(await repository.get("user:other", cook.id)).toBeNull();
  expect((await repository.due("2026-11-29T06:00:00.000Z")).map((item) => item.id)).toEqual([cook.id]);
  await repository.save({ ...cook, enabled: false, nextAt: null });
  expect(await repository.due("2026-12-01T00:00:00.000Z")).toEqual([expect.objectContaining({ id: wake.id, days: [1, 2, 3, 4, 5], date: null })]);
  expect(await repository.delete("user:other", wake.id)).toBe(false);
  expect(await repository.delete(owner, wake.id)).toBe(true);
  expect((await repository.list(owner)).map((item) => item.id)).toEqual([cook.id]);
}

it("keeps alarms in memory", async () => behaves(new InMemoryAlarmsRepository()));

const unavailable = disposablePostgresUnavailableReason();
describe.skipIf(unavailable !== null)(`Alarms on PostgreSQL${unavailable ? ` (skipped: ${unavailable})` : ""}`, () => {
  let server: DisposablePostgres;
  let pool: pg.Pool;
  beforeAll(async () => {
    server = await startDisposablePostgres("alarms");
    await server.createDatabase("space_alarms");
    pool = server.pool("space_alarms", 2);
    const client = await pool.connect();
    try { await applyPendingMigrations(client, await loadMigrations()); } finally { client.release(); }
  }, 120_000);
  afterAll(async () => { await pool?.end(); await server?.stop(); });

  it("keeps alarms in PostgreSQL", async () => behaves(new PostgresAlarmsRepository(pool)));
});
