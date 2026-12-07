// R27-3, migration 0436 on a real, disposable PostgreSQL: the one-time code kept in clear text from card 270d9406 becomes a marker in
// every listed copy (a transcript keeps its length), a longer number holding the same digits and rows outside the list stay.
// Skips without Docker.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyPendingMigrations } from "../src/migration-runner.js";
import { loadMigrations } from "../src/migrations.js";
import { disposablePostgresUnavailableReason, startDisposablePostgres, type DisposablePostgres } from "./support/disposable-postgres.js";

const card = "notification:270d940687024b2c801a9029";
const unavailable = disposablePostgresUnavailableReason();
describe.skipIf(unavailable !== null)(`Masking a kept one-time code (0436) on PostgreSQL${unavailable ? ` (skipped: ${unavailable})` : ""}`, () => {
  let server: DisposablePostgres;
  let pool: pg.Pool;
  beforeAll(async () => {
    server = await startDisposablePostgres("mask-code");
    await server.createDatabase("space_mask_code");
    pool = server.pool("space_mask_code", 2);
    const client = await pool.connect();
    try { await applyPendingMigrations(client, (await loadMigrations()).filter((migration) => !migration.filename.startsWith("0436_"))); } finally { client.release(); }
  }, 120_000);
  afterAll(async () => { await pool?.end(); await server?.stop(); });

  it("masks every listed copy and nothing else", async () => {
    const q = (sql: string, values: unknown[] = []) => pool.query(sql, values);
    await q(`INSERT INTO users(id,email,role) VALUES ('user:operator','op@mask.test','OPERATOR');
      INSERT INTO rooms(id,name,trace_id,owner_user_id,room_order) VALUES ('room:r','R','trace:r','user:operator',0);
      INSERT INTO panes(id,room_id,title,mode,status,pane_order) VALUES ('pane:p','room:r','Chat','CHAT','IDLE',0);
      INSERT INTO pane_cli_sessions(session_id,pane_id,room_id,runtime_id,provider_id,agent_id,reasoning_effort,status) VALUES ('s','pane:p','room:r','runtime','provider','agent','none','IDLE')`);
    await q(`INSERT INTO space_notifications (id, owner_user_id, source, kind, severity, title, payload) VALUES ($1, 'user:operator', 'NOUS', 'NEEDS_HANDS', 'ATTENTION', 'AWS MFA', $2)`,
      [card, { ask: { question: "MFA code?" }, answer: { text: "424242" } }]);
    await q(`INSERT INTO nous_decision_ledger (owner_user_id, source, kind, title, answer, ref) VALUES ('user:operator', 'NEEDS_YOU:NOUS', 'NOUS:NEEDS_HANDS', 'AWS MFA', '424242', $1)`, [card]);
    await q(`INSERT INTO nous_messages (id, owner_user_id, kind, status, content, meta) VALUES ('nous_msg:5fa004ff1cbb4d24b1e537d7', 'user:operator', 'OPERATOR', 'DONE', 'My answer: 424242', '{"note": "code 424242, run 14242421"}'),
      ('nous_msg:6813662332954ca4ae191bf6', 'user:operator', 'TOOL', 'DONE', 'Score 424242', '{}')`);
    await q(`INSERT INTO pane_cli_transcript_chunks (chunk_id, session_id, pane_id, room_id, sequence, stream, content, byte_length) VALUES ('cli_chunk:6OXG8kkUcDSa', 's', 'pane:p', 'room:r', 1, 'stdout', $1, 20)`,
      ["sent \u001b[38;2;1m424242\u001b[0m"]);
    const client = await pool.connect();
    try { await applyPendingMigrations(client, await loadMigrations()); } finally { client.release(); }
    const one = async (sql: string) => (await q(sql)).rows[0];
    expect(await one(`SELECT payload->'answer'->>'text' AS text FROM space_notifications WHERE id = '${card}'`)).toEqual({ text: "[code, not kept]" });
    expect(await one(`SELECT answer FROM nous_decision_ledger`)).toEqual({ answer: "[code, not kept]" });
    expect(await one(`SELECT content, meta FROM nous_messages WHERE id = 'nous_msg:5fa004ff1cbb4d24b1e537d7'`))
      .toEqual({ content: "My answer: [code, not kept]", meta: { note: "code [code, not kept], run 14242421" } });
    expect(await one(`SELECT content FROM nous_messages WHERE id = 'nous_msg:6813662332954ca4ae191bf6'`)).toEqual({ content: "Score 424242" });
    const chunk = await one(`SELECT content FROM pane_cli_transcript_chunks`);
    expect(chunk).toEqual({ content: "sent \u001b[38;2;1m######\u001b[0m" });
  });
});
