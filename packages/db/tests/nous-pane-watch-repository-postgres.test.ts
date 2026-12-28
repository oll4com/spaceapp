// Pane Watch on a real, disposable PostgreSQL (migration 0471, plan clipboard:JDehxybeEgwv): one row per pane and owner, a save replaces it,
// and the in-memory repository answers the same. Skips without Docker.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InMemoryNousPaneWatchRepository, PostgresNousPaneWatchRepository, type NousPaneWatchRepository } from "../src/nous-pane-watch-repository.js";
import { applyPendingMigrations } from "../src/migration-runner.js";
import { loadMigrations } from "../src/migrations.js";
import { disposablePostgresUnavailableReason, startDisposablePostgres, type DisposablePostgres } from "./support/disposable-postgres.js";

const unavailable = disposablePostgresUnavailableReason();
const owner = "user:nous";

async function roundTrip(repository: NousPaneWatchRepository) {
  const first = { paneId: "pane:andy0001", roomId: "room:bruno0001", parts: { state: "a1", report: "b2" }, version: 1, changedAt: "2026-12-15T09:00:00.000Z", changed: ["new"] };
  await repository.save(owner, first);
  await repository.save(owner, { ...first, parts: { state: "c3", report: "b2" }, version: 2, changedAt: "2026-12-15T09:05:00.000Z", changed: ["state"] });
  expect(await repository.list(owner)).toEqual([{ ...first, parts: { state: "c3", report: "b2" }, version: 2, changedAt: "2026-12-15T09:05:00.000Z", changed: ["state"] }]);
  expect(await repository.list("user:someone")).toEqual([]);
}

it("in memory: one row per pane, a save replaces it", () => roundTrip(new InMemoryNousPaneWatchRepository()));

describe.skipIf(unavailable !== null)(`Pane Watch on PostgreSQL${unavailable ? ` (skipped: ${unavailable})` : ""}`, () => {
  let server: DisposablePostgres;
  let pool: pg.Pool;

  beforeAll(async () => {
    server = await startDisposablePostgres("nous-pane-watch");
    await server.createDatabase("space_nous_pane_watch");
    pool = server.pool("space_nous_pane_watch", 4);
    const client = await pool.connect();
    try {
      await applyPendingMigrations(client, await loadMigrations());
    } finally {
      client.release();
    }
    await pool.query("INSERT INTO users(id, email, role) VALUES ($1, $2, 'OPERATOR')", [owner, "nous@space.local"]);
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    await server?.stop();
  });

  it("answers as the in-memory repository", () => roundTrip(new PostgresNousPaneWatchRepository(pool)));
});
