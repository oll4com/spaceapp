import { expect, it } from "vitest";
import { disposablePostgresUnavailableReason, startDisposablePostgres } from "./support/disposable-postgres.js";
import { loadMigrations } from "../src/migrations.js";
import { InMemoryGatewayRepository, PostgresGatewayRepository, type GatewayRequestLogInsert } from "../src/gateway-repository.js";
import type { GatewayLogGroup } from "../src/gateway-log-aggregates.js";

const accountA = `gw_account:${"1".repeat(32)}`;
const accountB = `gw_account:${"2".repeat(32)}`;
const keyId = `gw_key:${"b".repeat(32)}`;

function logRows(): GatewayRequestLogInsert[] {
  const base = { provider: "CODEX" as const, apiKeyId: keyId, reasoningEffort: "high", serviceTier: null, transport: "http", errorCode: null,
    cachedInputTokens: 0, reasoningTokens: null, compressionTokensSaved: null, stickyKind: null, stickyKeyHash: null, costUsd: 0.001 };
  const rows: GatewayRequestLogInsert[] = [];
  // Ten successful requests on one model with known latencies (100..1000 ms) and TTFT (10..100 ms).
  for (let index = 1; index <= 10; index += 1) {
    rows.push({ ...base, requestId: `ok-${index}`, requestedAt: `2030-01-01T10:0${index % 10}:00.000Z`, accountId: accountA, model: "gpt-6-sol",
      status: "success", latencyMs: index * 100, firstTokenMs: index * 10, inputTokens: 1000, outputTokens: 50, cachedInputTokens: 400,
      cacheCreationTokens: index === 1 ? 300 : null, clientName: index % 2 ? "Codex CLI" : "Claude Code", project: index <= 3 ? "space" : null });
  }
  rows.push({ ...base, requestId: "rl-1", requestedAt: "2030-01-01T11:00:00.000Z", accountId: accountB, model: "gemini-3.5", provider: "ANTIGRAVITY",
    status: "error", errorCode: "http_429", errorMessage: "Individual quota reached", latencyMs: 50, firstTokenMs: null, inputTokens: null, outputTokens: null, costUsd: null });
  rows.push({ ...base, requestId: "q-1", requestedAt: "2030-01-01T11:30:00.000Z", accountId: accountA, model: "gpt-6-sol", status: "error",
    errorCode: "insufficient_quota", latencyMs: 20, firstTokenMs: null, inputTokens: null, outputTokens: null, costUsd: null });
  rows.push({ ...base, requestId: "e-1", requestedAt: "2030-01-02T09:00:00.000Z", accountId: null, model: "gpt-6-sol", status: "error",
    errorCode: "upstream_error", errorMessage: "Bad gateway from upstream", latencyMs: 5000, firstTokenMs: null, inputTokens: null, outputTokens: null, costUsd: null });
  // A warm-up request: listed, but never counted.
  rows.push({ ...base, requestId: "warm-1", requestedAt: "2030-01-01T12:00:00.000Z", accountId: accountA, model: "gpt-6-sol", status: "success",
    latencyMs: 99_999, firstTokenMs: 99_999, inputTokens: 5, outputTokens: 1, costUsd: 5, source: "limit_warmup" });
  return rows;
}

it.skipIf(disposablePostgresUnavailableReason() !== null)("serves the Space Gateway dashboard, filters, details and warm-ups from Postgres like the in-memory twin", async () => {
  const migrations = await loadMigrations();
  const target = migrations.find((item) => item.id === "0165_space_gateway_headroom_stats");
  expect(target, "Space Gateway Headroom statistics migration must exist").toBeDefined();
  const server = await startDisposablePostgres("gateway-parity");
  const pool = server.pool("postgres", 4);
  try {
    for (const item of migrations.filter((item) => item.id < target!.id)) await pool.query(item.sql);
    // A day recorded before 0165 is carried into the savings rollup by the migration.
    await pool.query(`INSERT INTO space_gateway_usage_daily(day, provider, account_id, api_key_id, model, requests, errors, input_tokens, cached_input_tokens,
      output_tokens, cost_usd, compression_tokens_saved) VALUES ('2029-12-30','CODEX','','','gpt-6-sol',7,1,700,70,7,0.7,77)`);
    await pool.query(target!.sql);
    await pool.query(target!.sql);
    await pool.query(migrations.find((item) => item.id === "0204_token_usage_routes")!.sql);
    for (const id of ["0429_space_gateway_disabled_live_providers", "0430_space_gateway_requests_limit", "0432_space_gateway_nous_cloud_policy", "0434_gateway_local_model_pool", "0442_gateway_ollama_lmstudio_pools", "0449_gateway_request_log_turn_id", "0451_gateway_bedrock_daily_cap", "0457_gateway_pace_cap_enabled", "0473_gateway_azure_response_model", "0474_gateway_azure_tool_evidence", "0475_gateway_disabled_models"]) await pool.query(migrations.find((item) => item.id === id)!.sql);
    expect((await pool.query(`SELECT requests, failed, input_tokens, compression_saved, client, project FROM space_gateway_savings_daily WHERE day = '2029-12-30'`)).rows)
      .toEqual([{ requests: "7", failed: "1", input_tokens: "700", compression_saved: "77", client: "", project: "" }]);
    await pool.query(`DELETE FROM space_gateway_savings_daily`);

    const repository = new PostgresGatewayRepository(pool);
    const twin = new InMemoryGatewayRepository();

    // Settings: the new preferences have codex-lb's defaults and are validated by the database.
    expect(await repository.getSettings()).toMatchObject({ displayTimeFormat: "24H", displayAccountWindows: "BOTH", displayBurnProjection: true,
      upstreamStreamTransport: "DEFAULT", promptCacheTtlSeconds: 1800, importWithoutOverwrite: true, warmupEnabled: false, warmupWindows: "BOTH",
      warmupModel: "auto", warmupPrompt: "Say OK.", warmupCooldownSeconds: 3600, warmupMinAvailablePercent: 100, claudeApiKeyFallback: false, anthropicMonthlyBudgetUsd: null, anthropicCreditsUsd: null, lanMode: "ENV", lanHost: null,
      lanPort: null, lanAllowedSources: [], disabledLiveProviders: [],
      nousCloudNewKeyLimits: [{ limitType: "COST_USD", limitWindow: "DAILY", maxValue: 5_000_000, modelFilter: null }] });
    expect((await repository.getSettings()).disabledModels).toEqual(["gpt-4o", "gpt-4.1", "gpt-4.1-mini", "gpt-4.1-nano"]);
    await repository.updateSettings({ disabledModels: [] });
    await pool.query(migrations.find(item => item.id === "0475_gateway_disabled_models")!.sql);
    expect((await repository.getSettings()).disabledModels).toEqual([]);
    const requestsDefault = [{ limitType: "REQUESTS" as const, limitWindow: "DAILY" as const, maxValue: 200, modelFilter: null }];
    expect((await repository.updateSettings({ nousCloudNewKeyLimits: requestsDefault })).nousCloudNewKeyLimits).toEqual(requestsDefault);
    // Migration 0432: the boxes' policy starts empty (built-in order) and a saved one reads back whole.
    expect((await repository.getSettings()).nousCloudPolicy).toEqual({});
    const policy = { turns: { operator: ["gemini" as const, "claude" as const] }, allowedModels: ["claude-sonnet-5-5"] };
    expect((await repository.updateSettings({ nousCloudPolicy: policy })).nousCloudPolicy).toEqual(policy);
    // Migration 0451: Bedrock's daily cap starts at $150 and a saved one reads back.
    expect((await repository.getSettings()).bedrockDailyCapUsd).toBe(150);
    expect((await repository.updateSettings({ bedrockDailyCapUsd: 80 })).bedrockDailyCapUsd).toBe(80);
    expect((await repository.getSettings()).paceCapEnabled).toBe(true);
    expect((await repository.updateSettings({ paceCapEnabled: false })).paceCapEnabled).toBe(false);
    expect(await repository.updateSettings({ displayTimeFormat: "12H", warmupEnabled: true, lanMode: "ON", lanHost: "10.0.0.207", lanPort: 4925,
      lanAllowedSources: ["10.0.0.0/24"], promptCacheTtlSeconds: 900, disabledLiveProviders: ["amazon", "vercel"] })).toMatchObject({ displayTimeFormat: "12H", warmupEnabled: true,
      lanMode: "ON", lanHost: "10.0.0.207", lanPort: 4925, lanAllowedSources: ["10.0.0.0/24"], promptCacheTtlSeconds: 900, disabledLiveProviders: ["amazon", "vercel"] });
    // Nous's Space provider order: before migration 0287 the default order is read; after it, the column's default and a reorder kept whole.
    expect((await repository.getSettings()).providerOrder[0]).toEqual({ route: "CLAUDE", enabled: true });
    const orderMigration = migrations.find((item) => item.id === "0287_gateway_provider_order")!;
    await pool.query(orderMigration.sql);
    await pool.query(orderMigration.sql);
    expect((await repository.getSettings()).providerOrder.map((entry) => `${entry.route}:${entry.enabled}`)).toEqual(["CLAUDE:true", "CODEX:true", "CLAUDE_OPENCODE:true",
      "AZURE_OPENAI:true", "ANTIGRAVITY:true", "ANTIGRAVITY_CLAUDE:true", "ANTIGRAVITY_FLASH:true", "BEDROCK:false", "VERTEX:false", "LOCAL:false"]);
    const reordered = [{ route: "CODEX", enabled: true }, { route: "CLAUDE", enabled: false }, { route: "ANTIGRAVITY", enabled: true }, { route: "ANTIGRAVITY_FLASH", enabled: true }, { route: "ANTIGRAVITY_CLAUDE", enabled: true }, { route: "CLAUDE_OPENCODE", enabled: true }, { route: "BEDROCK", enabled: false }, { route: "VERTEX", enabled: false }, { route: "LOCAL", enabled: false }, { route: "AZURE_OPENAI", enabled: false }] as const;
    await repository.updateSettings({ providerOrder: reordered.map((entry) => ({ ...entry })) });
    expect((await repository.getSettings()).providerOrder).toEqual(reordered);
    await expect(repository.updateSettings({ upstreamStreamTransport: "UDP" as never })).rejects.toThrow();
    await expect(repository.updateSettings({ warmupMinAvailablePercent: 0 })).rejects.toThrow();

    for (const [id, external, label, email] of [[accountA, "chatgpt-a", "Team A", "a@example.test"], [accountB, "ag-b", "Gemini B", "b@example.test"]] as const) {
      const input = { accountId: id, provider: id === accountA ? "CODEX" as const : "ANTIGRAVITY" as const, label, email, externalAccountId: external,
        planType: "plus", credentialsEncrypted: "v1.x", credentialsExpiresAt: null, source: "OAUTH" as const, sourceRef: null, lastRefreshAt: null };
      await repository.upsertAccount(input);
      await twin.upsertAccount(input);
    }
    expect(await repository.updateAccountPreferences(accountA, { alias: "Main team", warmupEnabled: true })).toMatchObject({ alias: "Main team", warmupEnabled: true });
    expect(await repository.updateAccountPreferences(accountA, { alias: null })).toMatchObject({ alias: null, warmupEnabled: true });
    expect(await repository.updateAccountPreferences(`gw_account:${"9".repeat(32)}`, { alias: "x" })).toBeNull();
    await repository.updateAccountPreferences(accountA, { alias: "Main team" });
    await twin.updateAccountPreferences(accountA, { alias: "Main team" });

    const keyInput = { keyId, name: "Codex CLI", keyHash: "c".repeat(64), keyPrefix: "sk-sgw-abcdefgh", trafficClass: "INTERACTIVE" as const,
      allowedModels: [], enforcedModel: null, allowedReasoningEfforts: [], enforcedReasoningEffort: null, accountIds: [accountA],
      compressionOverride: null, expiresAt: null, createdBy: null,
      limits: [{ limitType: "TOTAL_TOKENS" as const, limitWindow: "DAILY" as const, maxValue: 1000, modelFilter: null, resetAt: "2030-01-02T00:00:00.000Z" }] };
    await repository.createApiKey(keyInput);
    await twin.createApiKey(keyInput);

    await repository.insertRequestLogs(logRows());
    await twin.insertRequestLogs(logRows());

    // Request log list: every stored field comes back, filters narrow it, and warm-ups are listed.
    const all = await repository.listRequestLogs({ limit: 50 });
    expect(all).toHaveLength(14);
    expect(all.find((log) => log.requestId === "ok-1")).toMatchObject({ cacheCreationTokens: 300, clientName: "Codex CLI", project: "space", source: null });
    expect(all.find((log) => log.requestId === "warm-1")?.source).toBe("limit_warmup");
    const search = async (filter: Parameters<typeof repository.listRequestLogs>[0]["filter"]) => {
      const [fromDb, fromTwin] = await Promise.all([repository.listRequestLogs({ limit: 50, filter }), twin.listRequestLogs({ limit: 50, filter })]);
      expect(fromDb.map((log) => log.requestId).sort()).toEqual(fromTwin.map((log) => log.requestId).sort());
      return fromDb.map((log) => log.requestId).sort();
    };
    expect(await search({ q: "main TEAM" })).toHaveLength(12);
    expect(await search({ q: "quota reached" })).toEqual(["rl-1"]);
    expect(await search({ q: "100%_" })).toEqual([]);
    expect(await search({ statuses: ["RATE_LIMITED"] })).toEqual(["rl-1"]);
    expect(await search({ statuses: ["QUOTA", "ERROR"] })).toEqual(["e-1", "q-1"]);
    expect(await search({ providers: ["ANTIGRAVITY"], models: ["gemini-3.5"] })).toEqual(["rl-1"]);
    expect(await search({ from: "2030-01-02T00:00:00.000Z" })).toEqual(["e-1"]);
    expect(await search({ clients: ["Claude Code"], to: "2030-01-01T10:06:00.000Z" })).toEqual(["ok-10", "ok-2", "ok-4"]);
    // The key is named "Codex CLI", so every request matches.
    expect(await search({ q: "codex cli" })).toHaveLength(14);
    const detail = await repository.getRequestLog(all[0]!.id);
    expect(detail?.requestId).toBe(all[0]!.requestId);
    expect(await repository.getRequestLog("not-a-number")).toBeNull();

    const facets = await repository.requestLogFacets({ from: "2030-01-01T00:00:00.000Z" });
    expect(facets).toEqual(await twin.requestLogFacets({ from: "2030-01-01T00:00:00.000Z" }));
    expect(facets.statuses).toEqual(expect.arrayContaining([{ value: "SUCCESS", count: 11 }, { value: "RATE_LIMITED", count: 1 }]));
    expect(facets.accounts).toEqual([{ value: accountA, count: 12 }, { value: accountB, count: 1 }]);

    // Aggregates: Postgres and the twin agree for every group, percentiles follow percentile_cont, warm-ups are left out.
    for (const group of ["total", "model", "provider", "account", "apiKey", "client", "project", "route", "errorCode", "failure", "status", "hour", "day", "minute"] as GatewayLogGroup[]) {
      const [fromDb, fromTwin] = await Promise.all([repository.aggregateRequestLogs({}, group), twin.aggregateRequestLogs({}, group)]);
      expect(fromDb, group).toEqual(fromTwin);
    }
    const [total] = await repository.aggregateRequestLogs({}, "total");
    expect(total).toMatchObject({ requests: 13, errors: 2, rateLimited: 1, unpriced: 0, inputTokens: 10_000, cachedInputTokens: 4000, cacheCreationTokens: 300,
      outputTokens: 500, latency: { samples: 10, averageMs: 550, p50Ms: 550, p95Ms: 955 }, ttft: { samples: 10, p50Ms: 55, p95Ms: 95.5 },
      lastAt: "2030-01-02T09:00:00.000Z" });
    expect(total!.costUsd).toBeCloseTo(0.01, 10);
    expect((await repository.aggregateRequestLogs({}, "hour", { orderBy: "key" })).map((row) => row.key))
      .toEqual(["2030-01-01T10:00:00.000Z", "2030-01-01T11:00:00.000Z", "2030-01-02T09:00:00.000Z"]);
    expect((await repository.aggregateRequestLogs({}, "route")).map((row) => row.key)).toEqual([`CODEX|gpt-6-sol||${keyId}`, `ANTIGRAVITY|gemini-3.5||${keyId}`]);
    expect((await repository.aggregateRequestLogs({ statuses: ["ERROR", "QUOTA", "RATE_LIMITED"] }, "errorCode", { limit: 1 }))).toHaveLength(1);

    // Lifetime totals come from the daily rollups and leave the warm-up out.
    expect(await repository.usageTotals({ accountId: accountA })).toEqual({ requests: 11, inputTokens: 10_000, cachedInputTokens: 4000, outputTokens: 500,
      costUsd: 0.01 });
    expect(await repository.usageTotals({ apiKeyId: keyId })).toMatchObject({ requests: 13 });

    // The token usage page imports logs after a cursor (warm-ups left out) and matches Claude Code transcripts by request id.
    const claude = { ...logRows()[0]!, requestId: "claude-1", provider: "CLAUDE" as const, model: "claude-opus-5-5", outputTokens: 42,
      requestedAt: "2030-01-03T10:00:00.000Z", upstreamRequestId: "req_011abc" };
    for (const store of [repository, twin]) {
      await store.insertRequestLogs([claude]);
      const after = await store.requestLogsAfter(null, 5000);
      expect(after.map((log) => log.requestId)).toEqual([...logRows().filter((row) => row.source !== "limit_warmup").map((row) => row.requestId), "claude-1"]);
      expect((await store.requestLogsAfter(after.at(-2)!.id, 10)).map((log) => log.requestId)).toEqual(["claude-1"]);
      expect(await store.claudeLogKeys("2030-01-03T09:00:00.000Z", "2030-01-03T11:00:00.000Z")).toEqual([
        { upstreamRequestId: "req_011abc", requestedAt: "2030-01-03T10:00:00.000Z", model: "claude-opus-5-5", inputTokens: 1000, outputTokens: 42 }]);
    }

    // Usage history for the 7-day trend.
    await repository.saveUsageWindows(accountA, [{ window: "SECONDARY", usedPercent: 40, resetAt: "2030-01-05T00:00:00.000Z", windowMinutes: 10080 }]);
    const history = await repository.usageHistory(accountA, "2000-01-01T00:00:00.000Z");
    expect(history).toEqual([expect.objectContaining({ window: "SECONDARY", quotaKey: "", usedPercent: 40, resetAt: "2030-01-05T00:00:00.000Z" })]);
    // A busy account: 25,000 equal samples over 25 hours, then a rise. The newest value is read and every hour still has its samples.
    await pool.query(`INSERT INTO space_gateway_usage_history(account_id, quota_key, usage_window, used_percent, reset_at, recorded_at)
      SELECT $1, '', 'PRIMARY', 10, NULL::timestamptz, '2030-02-01T00:00:00Z'::timestamptz + n * interval '3.6 seconds' FROM generate_series(0, 24999) n
      UNION ALL SELECT $1, '', 'PRIMARY', 70, NULL::timestamptz, '2030-02-02T01:00:00Z'::timestamptz`, [accountB]);
    const busy = await repository.usageHistory(accountB, "2030-02-01T00:00:00.000Z");
    expect(busy).toHaveLength(25 * 2 + 1);
    expect(new Set(busy.map((point) => point.recordedAt.slice(0, 13))).size).toBe(26);
    expect(busy.at(-1)).toMatchObject({ usedPercent: 70, recordedAt: "2030-02-02T01:00:00.000Z" });

    // Warm-ups: one attempt per account, window and reset.
    const attempt = await repository.claimWarmup({ accountId: accountA, window: "PRIMARY", resetAt: "2030-01-01T15:00:00.000Z", model: "gpt-6-luna" });
    expect(attempt).toEqual(expect.any(Number));
    expect(await repository.claimWarmup({ accountId: accountA, window: "PRIMARY", resetAt: "2030-01-01T15:00:00.000Z", model: null })).toBeNull();
    await repository.finishWarmup(attempt!, { status: "SUCCEEDED" });
    expect(await repository.latestWarmups()).toEqual([expect.objectContaining({ accountId: accountA, window: "PRIMARY", status: "SUCCEEDED", model: "gpt-6-luna" })]);

    // Keys: full edit keeps usage of an unchanged limit, replaces the account scope, and regenerate keeps the id.
    await repository.settleApiKeyUsage(keyId, { inputTokens: 100, outputTokens: 20, costMicros: 0, model: null, at: "2030-01-01T12:00:00.000Z" });
    const edited = await repository.updateApiKey(keyId, { name: "Codex CLI 2", trafficClass: "BACKGROUND", allowedModels: ["gpt-6-sol"], enforcedModel: "gpt-6-sol",
      enforcedReasoningEffort: "low", accountIds: [accountA, accountB], compressionOverride: "OFF", expiresAt: "2031-01-01T00:00:00.000Z",
      limits: [{ limitType: "TOTAL_TOKENS", limitWindow: "DAILY", maxValue: 5000, modelFilter: null, resetAt: "2030-01-09T00:00:00.000Z" },
        { limitType: "COST_USD", limitWindow: "MONTHLY", maxValue: 2_000_000, modelFilter: "gpt-6-sol", resetAt: "2030-02-01T00:00:00.000Z" }] });
    expect(edited).toMatchObject({ name: "Codex CLI 2", trafficClass: "BACKGROUND", enforcedModel: "gpt-6-sol", enforcedReasoningEffort: "low",
      accountScopeEnabled: true, compressionOverride: "OFF", expiresAt: "2031-01-01T00:00:00.000Z",
      limits: [{ limitType: "TOTAL_TOKENS", maxValue: 5000, currentValue: 120, resetAt: "2030-01-02T00:00:00.000Z" },
        { limitType: "COST_USD", maxValue: 2_000_000, currentValue: 0, modelFilter: "gpt-6-sol" }] });
    expect(edited?.accountIds.sort()).toEqual([accountA, accountB]);
    expect((await repository.updateApiKey(keyId, { resetUsage: true, accountIds: [] }))).toMatchObject({ accountScopeEnabled: false, accountIds: [],
      limits: [{ currentValue: 0 }, { currentValue: 0 }] });
    expect((await repository.updateApiKey(keyId, { enforcedModel: null, expiresAt: null }))).toMatchObject({ enforcedModel: null, expiresAt: null, name: "Codex CLI 2" });
    const regenerated = await repository.regenerateApiKey(keyId, { keyHash: "e".repeat(64), keyPrefix: "sk-sgw-newprefx" });
    expect(regenerated).toMatchObject({ id: keyId, keyPrefix: "sk-sgw-newprefx", name: "Codex CLI 2" });
    // A REQUESTS limit counts one per settled request, whatever its tokens or cost (migration 0430).
    for (const target of [repository, twin]) {
      await target.updateApiKey(keyId, { limits: [{ limitType: "REQUESTS", limitWindow: "DAILY", maxValue: 3, modelFilter: null, resetAt: "2030-01-02T00:00:00.000Z" }] });
      for (const at of ["2030-01-01T12:00:00.000Z", "2030-01-01T12:01:00.000Z"]) await target.settleApiKeyUsage(keyId, { inputTokens: 900, outputTokens: 9, costMicros: 70, model: null, at });
      expect((await target.listApiKeys()).find((key) => key.id === keyId)?.limits).toMatchObject([{ limitType: "REQUESTS", currentValue: 2 }]);
    }
    expect(await repository.findApiKeyByHash("c".repeat(64))).toBeNull();
    expect((await repository.findApiKeyByHash("e".repeat(64)))?.id).toBe(keyId);
    expect(await repository.regenerateApiKey(`gw_key:${"f".repeat(32)}`, { keyHash: "f".repeat(64), keyPrefix: "sk-sgw-zzzzzzzz" })).toBeNull();

    // Daily savings rollups (Headroom lifetime/history) match the twin; warm-ups are left out.
    expect(await repository.savingsDaily()).toEqual(await twin.savingsDaily());
    expect(await repository.savingsDaily({ from: "2030-01-02", to: "2030-01-02" })).toEqual([expect.objectContaining({ day: "2030-01-02", requests: 1, failed: 1, model: "gpt-6-sol" })]);
    // Codex CLI requests split over two projects ("space" for the first three requests, none for the rest).
    const jan1 = (await repository.savingsDaily({ from: "2030-01-01", to: "2030-01-01" })).filter((row) => row.provider === "CODEX" && row.client === "Codex CLI");
    expect(jan1.map((row) => [row.project, row.requests])).toEqual([["", 3], ["space", 2]]);
    expect(jan1.reduce((sum, row) => ({ requests: sum.requests + row.requests, cachedRequests: sum.cachedRequests + row.cachedRequests,
      inputTokens: sum.inputTokens + row.inputTokens, cacheCreationTokens: sum.cacheCreationTokens + row.cacheCreationTokens }),
    { requests: 0, cachedRequests: 0, inputTokens: 0, cacheCreationTokens: 0 })).toEqual({ requests: 5, cachedRequests: 5, inputTokens: 5000, cacheCreationTokens: 300 });
    // Hourly waste signals and stage timings add up.
    await repository.recordCompressionSignals([
      { hour: "2030-01-01T10:10:00.000Z", mode: "ON", provider: "CODEX", kind: "waste", name: "base64", count: 1, value: 50, maxValue: 50 },
      { hour: "2030-01-01T10:40:00.000Z", mode: "ON", provider: "CODEX", kind: "waste", name: "base64", count: 1, value: 25, maxValue: 25 },
      { hour: "2030-01-01T10:40:00.000Z", mode: "ON", provider: "CODEX", kind: "stage", name: "pipeline_total", count: 1, value: 3.5, maxValue: 3.5 }
    ]);
    expect(await repository.compressionSignalsSince("2030-01-01T10:30:00.000Z")).toEqual([
      { hour: "2030-01-01T10:00:00.000Z", mode: "ON", provider: "CODEX", kind: "stage", name: "pipeline_total", count: 1, value: 3.5, maxValue: 3.5 },
      { hour: "2030-01-01T10:00:00.000Z", mode: "ON", provider: "CODEX", kind: "waste", name: "base64", count: 2, value: 75, maxValue: 50 }
    ]);
    // Request logs keep cache busts and compression detail.
    await repository.insertRequestLogs([{ ...logRows()[0]!, requestId: "bust-1", provider: "CLAUDE", cacheBust: true, cacheCreationTokens: 900,
      compressionDetail: { strategies: ["smart_crusher"], waste: { json_bloat: 600 } } }]);
    expect((await repository.listRequestLogs({ limit: 1 }))[0]).toMatchObject({ requestId: "bust-1", cacheBust: true,
      compressionDetail: { strategies: ["smart_crusher"], waste: { json_bloat: 600 } } });
    expect((await repository.savingsDaily()).find((row) => row.provider === "CLAUDE")).toMatchObject({ cacheBusts: 1, cacheBustTokens: 900 });

    // Import with overwrite: the account keeps its id and alias and takes the new upstream sign-in.
    await repository.setAccountStatus(accountB, "PAUSED", "Operator");
    const replaced = await repository.replaceAccountSignIn(accountB, { email: "new@example.test", externalAccountId: "ag-new", planType: null,
      credentialsEncrypted: "v1.new", credentialsExpiresAt: null, source: "IMPORT_AUTH_JSON", sourceRef: null, lastRefreshAt: "2030-01-02T00:00:00.000Z" });
    expect(replaced).toMatchObject({ id: accountB, email: "new@example.test", externalAccountId: "ag-new", planType: "plus", credentialsEncrypted: "v1.new",
      status: "PAUSED", label: "Gemini B" });
    expect(await repository.replaceAccountSignIn(`gw_account:${"9".repeat(32)}`, { email: null, externalAccountId: "x", planType: null, credentialsEncrypted: "v1.x",
      credentialsExpiresAt: null, source: "OAUTH", sourceRef: null, lastRefreshAt: null })).toBeNull();
    // Warm-up attempts carry the runner's clock.
    await repository.claimWarmup({ accountId: accountA, window: "SECONDARY", resetAt: "2030-01-12T00:00:00.000Z", model: null, attemptedAt: "2030-01-09T00:00:00.000Z" });
    expect((await repository.latestWarmups()).find((row) => row.accountId === accountA)).toMatchObject({ window: "SECONDARY", attemptedAt: "2030-01-09T00:00:00.000Z" });

    expect(await repository.ping()).toBeGreaterThanOrEqual(0);

    // Cache misses: Postgres counts every conversation like gatewayCacheMisses, missing accounts and failed requests included.
    const turn = (minute: number, stickyKeyHash: string | null, accountId: string | null, cached: number | null, created: number | null, status = "success") => ({ ...logRows()[0]!,
      requestId: `miss-${stickyKeyHash}-${minute}`, requestedAt: new Date(Date.UTC(2031, 0, 1, 10, minute)).toISOString(), stickyKeyHash, accountId, status,
      cachedInputTokens: cached, cacheCreationTokens: created });
    const [k1, k2] = ["1".repeat(16), "2".repeat(16)];
    const turns = [turn(0, k1, accountA, 0, 900), turn(20, k1, accountA, 0, 900), turn(21, k1, accountB, null, 900), turn(22, k1, accountB, 0, null),
      turn(23, k1, accountB, 500, 0), turn(0, k2, accountA, 700, null), turn(1, k2, accountB, 0, 0, "error"), turn(5, k2, null, 0, 100),
      turn(0, null, accountA, 0, 900), turn(1, null, accountA, 0, 0)];
    for (const store of [repository, twin]) {
      await store.insertRequestLogs(turns);
      expect(await store.cacheMissesSince("2031-01-01T00:00:00.000Z")).toEqual({ ttlExpiry: 1, accountSwitch: 1, prefixChange: 2 });
    }
  } finally {
    await server.stop();
  }
}, 240_000);
