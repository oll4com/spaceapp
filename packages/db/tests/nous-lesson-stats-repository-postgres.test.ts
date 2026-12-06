// Nous RSI lesson counters on a real, disposable PostgreSQL (migration 0425, plan clipboard:CCIzkVBIbPpG step 5): a recall adds one
// per lesson and moves its last time. Skips without Docker.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresNousLessonStatsRepository } from "../src/nous-lesson-stats-repository.js";
import { applyPendingMigrations } from "../src/migration-runner.js";
import { loadMigrations } from "../src/migrations.js";
import { disposablePostgresUnavailableReason, startDisposablePostgres, type DisposablePostgres } from "./support/disposable-postgres.js";

const unavailable = disposablePostgresUnavailableReason();
const owner = "user:nous";

describe.skipIf(unavailable !== null)(`Nous lesson stats on PostgreSQL${unavailable ? ` (skipped: ${unavailable})` : ""}`, () => {
  let server: DisposablePostgres;
  let pool: pg.Pool;
  let repository: PostgresNousLessonStatsRepository;

  beforeAll(async () => {
    server = await startDisposablePostgres("nous-lesson-stats");
    await server.createDatabase("space_nous_lesson_stats");
    pool = server.pool("space_nous_lesson_stats", 4);
    const client = await pool.connect();
    try {
      await applyPendingMigrations(client, await loadMigrations());
    } finally {
      client.release();
    }
    await pool.query("INSERT INTO users(id, email, role) VALUES ($1, $2, 'OPERATOR')", [owner, "nous@space.local"]);
    repository = new PostgresNousLessonStatsRepository(pool);
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    await server?.stop();
  });

  it("counts each recall once per lesson and keeps when it was last shown", async () => {
    await repository.shown(owner, ["lessons-a", "lessons-b", "lessons-a"], new Date("2026-11-01T00:00:00.000Z"));
    await repository.shown(owner, ["lessons-a"], new Date("2026-11-03T00:00:00.000Z"));
    await repository.shown(owner, []);
    expect(await repository.list(owner)).toEqual([{ key: "lessons-a", shown: 2, lastShownAt: "2026-11-03T00:00:00.000Z" }, { key: "lessons-b", shown: 1, lastShownAt: "2026-11-01T00:00:00.000Z" }]);
  });
});
