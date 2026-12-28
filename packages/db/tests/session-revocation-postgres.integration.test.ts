import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadMigrations } from "../src/migrations.js";
import { applyMigration } from "../src/migration-runner.js";
import { PostgresSessionRevocationRepository } from "../src/session-revocation-repository.js";
import { integrationPostgres } from "./support/disposable-postgres.js";

// A disposable PostgreSQL: a maintainer's loopback address or reports-folder socket, else a container.
const address = process.env.SPACE_CONTINUATION_TEST_DATABASE_URL;
const socket = process.env.SPACE_CONTINUATION_TEST_PG_SOCKET;
const postgres = integrationPostgres(socket, "session-revocation");
describe.skipIf(!address && postgres.skip)("session revocations in PostgreSQL (SEC-011)", () => {
  let pool: pg.Pool;
  let repository: PostgresSessionRevocationRepository;
  beforeAll(async () => {
    if (socket || !address) {
      pool = new pg.Pool({ host: await postgres.socket("continuation-pg-socket"), database: "postgres", user: "postgres", max: 3 });
    } else {
      const target = new URL(address!);
      if (target.hostname !== "127.0.0.1" || !target.port || target.port === "5432") throw Error("Disposable loopback test database required.");
      pool = new pg.Pool({ connectionString: address, max: 3 });
    }
    const client = await pool.connect();
    try {
      await client.query("CREATE TABLE IF NOT EXISTS space_schema_migrations (id text PRIMARY KEY, filename text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())");
      for (const migration of await loadMigrations()) {
        if (!(await client.query("SELECT id FROM space_schema_migrations WHERE id = $1", [migration.id])).rowCount) await applyMigration(client, migration);
      }
    } finally { client.release(); }
    repository = new PostgresSessionRevocationRepository(pool);
  }, 60_000);
  afterAll(async () => { await pool?.end(); await postgres.stop(); }, 60_000);

  it("stores, loads, upgrades and prunes revocations", async () => {
    const now = Date.now();
    const hash = "a".repeat(64);
    await repository.revokeSignature(hash, now + 60_000);
    await repository.revokeSignature(hash, now + 30_000); // never shortens an existing revocation
    await repository.revokeSignature("b".repeat(64), now - 1);
    await repository.revokeUser("user:sec011", now);
    await repository.revokeUser("user:sec011", now - 10_000); // never moves the epoch back
    const loaded = await repository.load(now);
    expect(loaded.signatures).toEqual([[hash, now + 60_000]]);
    expect(loaded.userEpochs).toContainEqual(["user:sec011", now]);
    expect(await repository.pruneExpired(now)).toBe(1);
    await expect(repository.revokeSignature("not-a-hash", now)).rejects.toThrow(/Invalid session signature hash/);
  });
});
