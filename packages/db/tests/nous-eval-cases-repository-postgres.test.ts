// Nous RSI evaluation set on a real, disposable PostgreSQL (migration 0424, plan clipboard:CCIzkVBIbPpG step 2): a case is added once
// and never rewritten; its label sits in a column the Nous reader role is never granted. Skips without Docker.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresNousEvalCasesRepository, type NousEvalCase } from "../src/nous-eval-cases-repository.js";
import { applyPendingMigrations } from "../src/migration-runner.js";
import { loadMigrations } from "../src/migrations.js";
import { disposablePostgresUnavailableReason, startDisposablePostgres, type DisposablePostgres } from "./support/disposable-postgres.js";

const unavailable = disposablePostgresUnavailableReason();
const owner = "user:nous";

describe.skipIf(unavailable !== null)(`Nous eval cases on PostgreSQL${unavailable ? ` (skipped: ${unavailable})` : ""}`, () => {
  let server: DisposablePostgres;
  let pool: pg.Pool;
  let repository: PostgresNousEvalCasesRepository;

  beforeAll(async () => {
    server = await startDisposablePostgres("nous-eval-cases");
    await server.createDatabase("space_nous_eval_cases");
    pool = server.pool("space_nous_eval_cases", 4);
    const client = await pool.connect();
    try {
      await applyPendingMigrations(client, await loadMigrations());
    } finally {
      client.release();
    }
    await pool.query("INSERT INTO users(id, email, role) VALUES ($1, $2, 'OPERATOR')", [owner, "nous@space.local"]);
    repository = new PostgresNousEvalCasesRepository(pool);
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    await server?.stop();
  });

  it("adds a case once, lists oldest first and says where the next sync starts", async () => {
    const made = (source: string, occurredAt: string, kind: NousEvalCase["kind"] = "PREDICT"): NousEvalCase => ({ ownerUserId: owner, kind, source, occurredAt,
      input: { form: "DECISION", title: source }, expected: { status: "APPROVED", answer: null } });
    expect(await repository.add([made("nous_decision:b", "2026-11-02T00:00:00.000Z"), made("nous_decision:a", "2026-11-01T00:00:00.000Z"), made("turn-1#0", "2026-11-03T00:00:00.000Z", "CORRECTION")])).toBe(3);
    expect(await repository.add([{ ...made("nous_decision:a", "2026-11-09T00:00:00.000Z"), expected: { status: "DECLINED" } }, made("nous_decision:c", "2026-11-04T00:00:00.000Z")])).toBe(1);
    expect(await repository.add([])).toBe(0);
    expect((await repository.list(owner, "PREDICT")).map((item) => [item.source, item.expected.status])).toEqual([["nous_decision:a", "APPROVED"], ["nous_decision:b", "APPROVED"], ["nous_decision:c", "APPROVED"]]);
    expect((await repository.list(owner)).length).toBe(4);
    expect(await repository.latest(owner)).toEqual({ PREDICT: "2026-11-04T00:00:00.000Z", CORRECTION: "2026-11-03T00:00:00.000Z" });
    // The label's column is named like a secret, which is what keeps it from space_db_query (SECRET_COLUMN in apps/api/src/nous/db.ts).
    const columns = await pool.query<{ name: string }>("SELECT column_name AS name FROM information_schema.columns WHERE table_name = 'nous_eval_cases'");
    expect(columns.rows.map((row) => row.name).filter((name) => /sealed/.test(name))).toEqual(["sealed_expected"]);
  });
});
