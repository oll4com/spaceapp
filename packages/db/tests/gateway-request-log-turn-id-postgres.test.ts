// x-space-turn-id on a real, disposable PostgreSQL (migration 0449): the batch insert writes turn_id and turnRequestLogs reads one turn's window.
// Skips without Docker.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresGatewayRepository, type GatewayRequestLogInsert } from "../src/gateway-repository.js";
import { applyPendingMigrations } from "../src/migration-runner.js";
import { loadMigrations } from "../src/migrations.js";
import { disposablePostgresUnavailableReason, startDisposablePostgres, type DisposablePostgres } from "./support/disposable-postgres.js";

const log = (requestedAt: string, turnId: string | null): GatewayRequestLogInsert => ({
  requestId: `req_${requestedAt}`, requestedAt, provider: "CLAUDE", accountId: null, apiKeyId: null, model: "claude-opus-5-5", reasoningEffort: null,
  serviceTier: null, transport: "http", status: "success", errorCode: null, latencyMs: 900, firstTokenMs: 200, inputTokens: 1000, cachedInputTokens: 500,
  outputTokens: 100, reasoningTokens: null, costUsd: 0.01, compressionTokensSaved: null, stickyKind: null, stickyKeyHash: null, project: "nous", turnId
});

const unavailable = disposablePostgresUnavailableReason();
describe.skipIf(unavailable !== null)(`Gateway request log turn id on PostgreSQL${unavailable ? ` (skipped: ${unavailable})` : ""}`, () => {
  let server: DisposablePostgres;
  let pool: pg.Pool;
  beforeAll(async () => {
    server = await startDisposablePostgres("gw-turn-id");
    await server.createDatabase("space_gw_turn");
    pool = server.pool("space_gw_turn", 2);
    const client = await pool.connect();
    try { await applyPendingMigrations(client, await loadMigrations()); } finally { client.release(); }
  }, 120_000);
  afterAll(async () => { await pool?.end(); await server?.stop(); });

  it("persists Azure response identity separately from deployment and leaves old writers compatible", async () => {
    const row = log("2030-01-11T00:00:00.000Z", null);
    const thread = "a".repeat(64), calls = ["b".repeat(64), "c".repeat(64)], apim = "00000000-0000-4000-8000-000000000001";
    await new PostgresGatewayRepository(pool).insertRequestLogs([
      { ...row, provider: "AZURE_OPENAI", model: "deployment", azureResponseModel: "astra-snapshot", codexThreadHash: thread,
        azureResourceName: "resource-test", azureToolCallHashes: calls, upstreamRequestId: apim },
      log("2030-01-11T00:00:01.000Z", null)
    ]);
    const result = await pool.query(`SELECT model, azure_response_model, codex_thread_hash, azure_resource_name, upstream_request_id,
      $1 = ANY(azure_tool_call_hashes) AS matches FROM space_gateway_request_logs
      WHERE requested_at >= '2030-01-11T00:00:00Z' ORDER BY requested_at`, [calls[1]]);
    expect(result.rows).toEqual([
      { model: "deployment", azure_response_model: "astra-snapshot", codex_thread_hash: thread, azure_resource_name: "resource-test", upstream_request_id: apim, matches: true },
      { model: "claude-opus-5-5", azure_response_model: null, codex_thread_hash: null, azure_resource_name: null, upstream_request_id: null, matches: null }
    ]);
  });

  it("stores turn_id and reads one turn's calls oldest first inside the window", async () => {
    const repository = new PostgresGatewayRepository(pool);
    await repository.insertRequestLogs([log("2030-01-10T11:00:02.000Z", "nous_turn:a"), log("2030-01-10T11:00:01.000Z", "nous_turn:a"),
      log("2030-01-10T11:00:03.000Z", "nous_turn:b"), log("2030-01-10T11:00:04.000Z", null), log("2030-01-10T12:30:00.000Z", "nous_turn:a")]);
    const rows = await repository.turnRequestLogs("nous_turn:a", "2030-01-10T11:00:00.000Z", "2030-01-10T12:00:00.000Z");
    expect(rows.map((row) => [row.requestedAt, row.model, row.inputTokens, row.cachedInputTokens, row.outputTokens, row.latencyMs, row.costUsd])).toEqual([
      ["2030-01-10T11:00:01.000Z", "claude-opus-5-5", 1000, 500, 100, 900, 0.01], ["2030-01-10T11:00:02.000Z", "claude-opus-5-5", 1000, 500, 100, 900, 0.01]]);
  });
});
