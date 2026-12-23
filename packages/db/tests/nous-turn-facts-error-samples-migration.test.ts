// Slice 15 (14/11): migration 0338 fills each tool's error samples a turn kept only 3 of from the turn's FAILED TOOL messages. Skips without Docker.
import type pg from "pg";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyPendingMigrations } from "../src/migration-runner.js";
import { loadMigrations } from "../src/migrations.js";
import { disposablePostgresUnavailableReason, startDisposablePostgres, type DisposablePostgres } from "./support/disposable-postgres.js";

const unavailable = disposablePostgresUnavailableReason();

describe.skipIf(unavailable !== null)(`Nous turn facts error samples migration${unavailable ? ` (skipped: ${unavailable})` : ""}`, () => {
  let server: DisposablePostgres;
  let pool: pg.Pool;
  const tool = async (id: string, turn: string, name: string, status: string, result: string, at: number) => pool.query(
    "INSERT INTO nous_messages(id, owner_user_id, turn_id, kind, status, content, meta, created_at) VALUES ($1, 'user:nf', $2, 'TOOL', $3, $4, $5::jsonb, to_timestamp($6))",
    [id, turn, status, `${name} FAILED`, JSON.stringify({ name, result }), at]);

  beforeAll(async () => {
    server = await startDisposablePostgres("nous-error-samples");
    await server.createDatabase("space_nous_error_samples");
    pool = server.pool("space_nous_error_samples", 2);
    const client = await pool.connect();
    try { await applyPendingMigrations(client, await loadMigrations()); } finally { client.release(); }
    await pool.query("INSERT INTO users(id, email, role) VALUES ('user:nf', 'nf@space.local', 'OPERATOR')");
    const facts = (turn: string, tools: object) => pool.query("INSERT INTO nous_turn_facts(turn_id, owner_user_id, reason, status, tools, started_at, ended_at) VALUES ($1, 'user:nf', 'OPERATOR', 'DONE', $2::jsonb, now(), now())", [turn, JSON.stringify(tools)]);
    // Five failures, three kept, one dropped by the database (refused), one refused by a gate: the two unsampled ones come back.
    await facts("turn:a", { space_task_update: { calls: 6, failed: 6, refused: 1, errors: ["No task t1.", "No task t2.", "No task t3."] }, space_reply_now: { calls: 1, failed: 0, refused: 0 } });
    for (const [index, id] of ["t1", "t2", "t3", "t4"].entries()) await tool(`m:a${index}`, "turn:a", "space_task_update", "FAILED", `No task ${id}.\nMore text`, 100 + index);
    await tool("m:a4", "turn:a", "space_task_update", "FAILED", "FAILED tasks.update: [\n  {\"message\": \"Invalid request data\"}\n]", 104);
    await tool("m:a5", "turn:a", "space_task_update", "FAILED", "Connection terminated unexpectedly", 105);
    await tool("m:a6", "turn:a", "space_task_update", "REFUSED", "Held: ask first", 106);
    // Every failure already sampled: untouched.
    await facts("turn:b", { space_git: { calls: 1, failed: 1, refused: 0, errors: ["kept"] } });
    await tool("m:b0", "turn:b", "space_git", "FAILED", "other text", 200);
  }, 120_000);
  afterAll(async () => { await pool?.end(); await server?.stop(); });

  it("rebuilds the samples of turns with more failures than texts, skipping database drops and refusals", async () => {
    await pool.query(await readFile(new URL("../migrations/0338_nous_turn_facts_error_samples.sql", import.meta.url), "utf8"));
    const rows = Object.fromEntries((await pool.query<{ turn_id: string; tools: Record<string, unknown> }>("SELECT turn_id, tools FROM nous_turn_facts")).rows.map((row) => [row.turn_id, row.tools]));
    expect(rows["turn:a"]).toEqual({ space_task_update: { calls: 6, failed: 6, refused: 1,
      errors: ["No task t1.", "No task t2.", "No task t3.", "No task t4.", "FAILED tasks.update: [ {\"message\": \"Invalid request data\"} ]"] }, space_reply_now: { calls: 1, failed: 0, refused: 0 } });
    expect(rows["turn:b"]).toEqual({ space_git: { calls: 1, failed: 1, refused: 0, errors: ["kept"] } });
  });
  // Φ2 (4), 21/12: migration 0489 stores the holds historicalToolHold read from old samples' words as refused + heldErrors, by turn, tool,
  // position and md5 (ids of real rows it lists), so the views read counts.
  it("0489 moves exactly the listed samples whose text matches into heldErrors and counts them refused", async () => {
    const noStep = "The plan has no step 5; its steps are none. Add new steps with addSteps.";
    const facts = (turn: string, tools: object) => pool.query("INSERT INTO nous_turn_facts(turn_id, owner_user_id, reason, status, tools, started_at, ended_at) VALUES ($1, 'user:nf', 'OPERATOR', 'DONE', $2::jsonb, now(), now())", [turn, JSON.stringify(tools)]);
    // A listed sample (position 0) moves; the counted one after it and another tool stay.
    await facts("nous_turn:7f93f94cbe8d495083297284", { space_plan_update: { calls: 2, failed: 2, refused: 0, errors: [noStep, "Unexpected storage error"] },
      space_git: { calls: 1, failed: 1, refused: 0, errors: ["git took longer than 15 s."] } });
    // A legacy `error` row (before 8/11) of a listed turn: one sample, moved; the cap keeps refused at failed.
    await facts("nous_turn:1d110bf4d9944461b864c9bc", { space_request_done: { calls: 1, failed: 1, refused: 0, error: "No such plan" } });
    // A listed turn whose text differs (another database) and a turn not listed: untouched.
    await facts("nous_turn:006d1a720bc24bf5b80d0ac1", { space_web_read: { calls: 2, failed: 2, refused: 0, errors: ["other text", "more"] } });
    await facts("nous_turn:other", { space_plan_update: { calls: 1, failed: 1, refused: 0, errors: [noStep] } });
    const read = async () => Object.fromEntries((await pool.query<{ turn_id: string; tools: object }>("SELECT turn_id, tools FROM nous_turn_facts")).rows.map((row) => [row.turn_id, row.tools]));
    const before = await read();
    await pool.query(await readFile(new URL("../migrations/0489_nous_turn_facts_held_samples.sql", import.meta.url), "utf8"));
    const rows = await read();
    expect(rows["nous_turn:7f93f94cbe8d495083297284"]).toEqual({
      space_plan_update: { calls: 2, failed: 2, refused: 1, errors: ["Unexpected storage error"], heldErrors: [noStep] },
      space_git: { calls: 1, failed: 1, refused: 0, errors: ["git took longer than 15 s."] } });
    expect(rows["nous_turn:1d110bf4d9944461b864c9bc"]).toEqual({ space_request_done: { calls: 1, failed: 1, refused: 1, errors: [], heldErrors: ["No such plan"] } });
    for (const turn of ["nous_turn:006d1a720bc24bf5b80d0ac1", "nous_turn:other", "turn:a", "turn:b"]) expect(rows[turn], turn).toEqual(before[turn]);
  });
});
