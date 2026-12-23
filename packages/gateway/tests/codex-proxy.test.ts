import { describe, expect, it, vi } from "vitest";
import { InMemoryGatewayRepository } from "@space/db";
import { AccountPool, type CredentialRefresher, type StoredCredentials } from "../src/accounts/account-pool.js";
import { generateGatewayApiKey } from "../src/api-keys.js";
import { createCredentialCipher } from "../src/credential-cipher.js";
import { compressBlock } from "../src/compression/engine.js";
import { applyRequestPolicy, PolicyRejection } from "../src/policy.js";
import { registerCodexProxyRoutes } from "../src/providers/codex/codex-proxy.js";
import { RequestLogWriter } from "../src/request-log-writer.js";
import { createPriorityPanes } from "../src/admin/priority-panes.js";
import { createGatewayServer } from "../src/server.js";

const cipher = createCredentialCipher(Buffer.alloc(32, 9));
const nowMs = Date.parse("2030-01-10T00:00:00Z");
const accountA = `gw_account:${"a".repeat(32)}`;
const accountB = `gw_account:${"b".repeat(32)}`;

const sse = (...events: [string, Record<string, unknown>][]) => events.map(([type, body]) => `event: ${type}\ndata: ${JSON.stringify({ type, ...body })}\n\n`).join("");
const completed = (id: string, extra: Record<string, unknown> = {}) => sse(
  ["response.created", { response: { id, model: "gpt-5.6-sol" } }],
  ["response.output_text.delta", { delta: "Hello" }],
  ["response.completed", { response: { id, model: "gpt-5.6-sol", output: [{ type: "message" }], usage: { input_tokens: 100, input_tokens_details: { cached_tokens: 40 }, output_tokens: 7 }, ...extra } }]
);

function streamResponse(body: string, status = 200, headers: Record<string, string> = {}) {
  const bytes = new TextEncoder().encode(body);
  return new Response(new ReadableStream({ start(controller) { controller.enqueue(bytes.slice(0, 20)); controller.enqueue(bytes.slice(20)); controller.close(); } }),
    { status, headers: { "content-type": "text/event-stream", ...headers } });
}

async function setup(upstream: (accountId: string | null, body: Record<string, unknown>) => Response, keyOverrides: Record<string, unknown> = {},
  compression?: { run: (text: string) => Promise<ReturnType<typeof compressBlock>>; record: (rows: never[]) => Promise<void> },
  modelPlans?: { eligible: (accounts: never[], model: string | null) => never[] }, speedDefaults?: Record<string, string>,
  refresher: CredentialRefresher = { needsRefresh: () => false, refresh: vi.fn() }) {
  const repository = new InMemoryGatewayRepository();
  for (const [accountId, external, used] of [[accountA, "chatgpt-a", 10], [accountB, "chatgpt-b", 50]] as const) {
    const credentials: StoredCredentials = { accessToken: `token-${external}`, refreshToken: "rt", idToken: null, upstreamAccountId: external, accessExpiresAtMs: null };
    await repository.upsertAccount({ accountId, provider: "CODEX", label: external, email: null, externalAccountId: external, planType: "plus",
      credentialsEncrypted: cipher.encrypt(JSON.stringify(credentials), accountId), credentialsExpiresAt: null, source: "OAUTH", sourceRef: null,
      lastRefreshAt: new Date(nowMs).toISOString() });
    await repository.saveUsageWindows(accountId, [{ window: "PRIMARY", usedPercent: used, resetAt: null, windowMinutes: 300 }]);
  }
  await repository.updateSettings({ planPriority: [], routingStrategy: "USAGE_WEIGHTED", subscriptionRouting: "WEEKLY_PACE" });
  const { plainKey, keyHash, keyPrefix } = generateGatewayApiKey();
  await repository.createApiKey({ keyId: `gw_key:${"c".repeat(32)}`, name: "CLI", keyHash, keyPrefix, trafficClass: "INTERACTIVE", allowedModels: [],
    enforcedModel: null, allowedReasoningEfforts: [], enforcedReasoningEffort: null, accountIds: [], compressionOverride: null, limits: [],
    expiresAt: null, createdBy: null, ...keyOverrides });
  const pool = new AccountPool({ provider: "CODEX", repository, cipher: () => cipher, refresher, now: () => nowMs });
  const logs = new RequestLogWriter(repository, { intervalMs: 1 });
  const priorityPanes = createPriorityPanes({ now: () => nowMs });
  const calls: { url: string; accountId: string | null; body: Record<string, unknown>; headers: Record<string, string> }[] = [];
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    calls.push({ url, accountId: headers["chatgpt-account-id"] ?? null, body, headers });
    return upstream(headers["chatgpt-account-id"] ?? null, body);
  }) as unknown as typeof fetch;
  const apiLog: Array<{ reqId: string; event: string }> = [];
  const server = createGatewayServer({ repository, version: "test", credentialKeyPresent: () => true, now: () => new Date(nowMs),
    requestLog: (record) => apiLog.push(record),
    routes: (app, helpers) => registerCodexProxyRoutes(app, helpers, { pool, logs, settings: () => repository.getSettings(), fetchImpl, now: () => nowMs,
      settleKeyUsage: (keyId, usage) => repository.settleApiKeyUsage(keyId, usage), compression: compression as never, modelPlans: modelPlans as never,
      ...(speedDefaults ? { speedDefaults: async () => speedDefaults } : {}), priorityPanes }) });
  const post = (payload: Record<string, unknown>, headers: Record<string, string> = {}) => server.app.inject({
    method: "POST", url: "/backend-api/codex/responses", headers: { authorization: `Bearer ${plainKey}`, "user-agent": "codex_cli_rs/0.150.1", ...headers }, payload
  });
  const postChat = (payload: Record<string, unknown>) => server.app.inject({
    method: "POST", url: "/v1/chat/completions", headers: { authorization: `Bearer ${plainKey}` }, payload
  });
  const postCompact = (payload: Record<string, unknown>, url = "/backend-api/codex/responses/compact") => server.app.inject({
    method: "POST", url, headers: { authorization: `Bearer ${plainKey}` }, payload
  });
  const postV1 = (payload: Record<string, unknown>) => server.app.inject({
    method: "POST", url: "/v1/responses", headers: { authorization: `Bearer ${plainKey}` }, payload
  });
  return { repository, pool, logs, calls, post, postChat, postCompact, postV1, server, apiLog, priorityPanes };
}

describe("Codex proxy", () => {
  it("keeps a caller's x-request-id as the log id only when it fits the column, and answers with the id it logged (OBS-006)", async () => {
    const { post, logs, repository, calls, apiLog, server } = await setup(() => streamResponse(completed("resp_1")));
    const ids: string[] = [];
    for (const requestId of ["req:cli-pane-7f3a", "x".repeat(120), "x".repeat(121), "has space", "  ", undefined]) {
      const response = await post({ model: "gpt-5.6-sol", stream: true, input: "PRIVATE_PROMPT" }, requestId === undefined ? {} : { "x-request-id": requestId });
      expect(response.statusCode).toBe(200);
      ids.push(String(response.headers["x-request-id"]));
    }
    await logs.flush();
    const logged = (await repository.listRequestLogs({ limit: 10 })).map((log) => log.requestId).reverse();
    expect(logged).toEqual(ids);
    expect(ids[0]).toBe("req:cli-pane-7f3a");
    expect(ids[1]).toBe("x".repeat(120));
    for (const id of ids.slice(2)) expect(id).toMatch(/^req_[0-9a-f]{32}$/);
    expect(apiLog.map((row) => row.reqId)).toEqual(ids);
    expect(calls.map((call) => call.headers["x-request-id"])).toEqual(ids);
    expect(JSON.stringify(apiLog)).not.toMatch(/PRIVATE_PROMPT|token-chatgpt|authorization|has space/);
    await server.app.close();
  });

  it("links native turn metadata to model rows while preserving the transport API event", async () => {
    const { post, logs, repository, calls, apiLog, server } = await setup(() => streamResponse(completed("resp_trace")));
    const candidates = ["req:original-api", undefined, "x".repeat(121), "has space"];
    for (const [index, source] of candidates.entries()) {
      const response = await post({ model: "gpt-5.6-sol", stream: true, input: "PRIVATE_PROMPT",
        client_metadata: { "x-codex-turn-metadata": JSON.stringify({ turn_id: `native-turn-${index}`, space_request_id: source, other: "PRIVATE_METADATA" }) }
      }, { "x-request-id": `req:transport-${index}` });
      expect(response.headers["x-request-id"]).toBe(index === 0 ? source : `req:transport-${index}`);
    }
    await logs.flush();
    expect((await repository.listRequestLogs({ limit: 10 })).map(row => row.requestId).reverse())
      .toEqual(["req:original-api", "req:transport-1", "req:transport-2", "req:transport-3"]);
    expect(apiLog.filter(row => row.event === "gateway.model_request")).toEqual([
      { event: "gateway.model_request", reqId: "req:original-api", transportRequestId: "req:transport-0", nativeTurnId: "native-turn-0" }
    ]);
    expect(apiLog.filter(row => row.event === "gateway.request").map(row => row.reqId)).toEqual(candidates.map((_, i) => `req:transport-${i}`));
    expect(calls[0]?.headers["x-request-id"]).toBe("req:original-api");
    expect(JSON.stringify(apiLog)).not.toMatch(/PRIVATE|has space|authorization/);
    await server.app.close();
  });

  it("holds new background work at the pace cap (operator 11/12, nous_msg:1dea3f4f), never Nous's runs or a pane on an open operator request", async () => {
    const harness = await setup(() => streamResponse(completed("resp_pace")));
    const day = 86_400, now = nowMs / 1000;
    const original = harness.pool.toBalancerState.bind(harness.pool);
    vi.spyOn(harness.pool, "toBalancerState").mockImplementation((account) => ({ ...original(account), secondaryUsedPercent: account.id === accountA ? 71 : 75,
      secondaryResetAt: now + 3.5 * day, weekDayStart: { at: (now - day / 2) * 1000, usedPercent: 60 } }));
    const ask = (project: string) => harness.post({ model: "gpt-5.6-sol", stream: true, input: "hi" }, { "x-space-project": project });
    const held = await ask("pane:finn0001");
    expect(held.statusCode).toBe(429);
    expect(held.body).toMatch(/background work resumes at \d{4}-\d\d-\d\d \d\d:\d\d UTC/);
    for (const project of ["nous", "nous-helper", "nous-operator"]) expect((await ask(project)).statusCode, project).toBe(200);
    harness.priorityPanes.set(["pane:bruno0001"]);
    expect((await ask("pane:bruno0001")).statusCode).toBe(200);
    expect((await ask("pane:finn0001")).statusCode).toBe(429);
  });

  it("retries a conversation continued from Azure on the same account without Azure's encrypted reasoning", async () => {
    const rejected = JSON.stringify({ error: { code: "invalid_encrypted_content", message: "could not be verified", type: "invalid_request_error" } });
    const { post, postCompact, calls } = await setup((_, body) => (body.input as Array<{ type: string }>).some((item) => item.type === "reasoning")
      ? new Response(rejected, { status: 400, headers: { "content-type": "application/json" } })
      : body.stream ? streamResponse(completed("resp_fork")) : new Response(JSON.stringify({ output: [] }), { headers: { "content-type": "application/json" } }));
    const input = [{ type: "message", role: "user", content: "hi" }, { type: "reasoning", encrypted_content: "gAAAA-azure" }, { type: "message", role: "user", content: "more" }];
    expect((await post({ model: "gpt-5.6-sol", stream: true, input })).statusCode).toBe(200);
    expect(calls.map((call) => [call.accountId, (call.body.input as unknown[]).length])).toEqual([["chatgpt-a", 3], ["chatgpt-a", 2]]);
    calls.length = 0;
    expect((await postCompact({ model: "gpt-5.6-sol", input })).statusCode).toBe(200);
    expect(calls.map((call) => (call.body.input as unknown[]).length)).toEqual([3, 2]);
  });

  it("streams a reply from the least-used account and logs usage", async () => {
    const { post, calls, logs, repository } = await setup(() => streamResponse(completed("resp_1"), 200, { "x-codex-primary-used-percent": "12" }));
    const response = await post({ model: "gpt-5.6-sol", stream: true, input: "hi", service_tier: "fast", reasoning: { effort: "ultra" } });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/event-stream");
    expect(response.body).toContain("response.completed");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ accountId: "chatgpt-a", body: { stream: true, service_tier: "priority", reasoning: { effort: "max" } } });
    expect(calls[0]!.headers).toMatchObject({ authorization: "Bearer token-chatgpt-a", "user-agent": "codex_cli_rs/0.150.1" });
    await logs.flush();
    const [log] = await repository.listRequestLogs({ limit: 5 });
    expect(log).toMatchObject({ status: "success", accountId: accountA, model: "gpt-5.6-sol", inputTokens: 100, cachedInputTokens: 40, outputTokens: 7,
      reasoningEffort: "ultra", serviceTier: "priority", firstTokenMs: 0 });
    // gpt-5.6-sol priority: 8 input, 0.8 cached, 40 output per 1M tokens.
    expect(log!.costUsd).toBeCloseTo((60 * 8 + 40 * 0.8 + 7 * 40) / 1e6, 10);
    expect((await repository.listAccounts()).find((account) => account.id === accountA)?.primaryWindow.usedPercent).toBe(12);
  });

  it("appends the provider's output policy to the instructions for Codex CLI, never for other clients", async () => {
    const { post, postV1, calls, repository, logs } = await setup(() => streamResponse(completed("resp_p")));
    await repository.updateSettings({ compressionProviders: { CODEX: { outputPolicy: "LEAN" } } });
    await post({ model: "gpt-5.6-sol", stream: true, input: "hi", instructions: "Base." });
    expect(String(calls[0]!.body.instructions)).toMatch(/^Base\.\n\n\[Space Gateway output policy v1: lean\]\n\nYou are a lazy senior developer\./);
    await post({ model: "gpt-5.6-sol", stream: true, input: "hi", instructions: "Base." }, { "x-space-gateway-output-policy": "off" });
    expect(calls[1]!.body.instructions).toBe("Base.");
    await postV1({ model: "gpt-5.6-sol", stream: true, input: "hi", instructions: "Base." });
    expect(calls[2]!.body.instructions).toBe("Base.");
    await logs.flush();
    const outcomes = (await repository.listRequestLogs({ limit: 5 })).map((log) => log.compressionDetail?.outputPolicy ?? null);
    expect(outcomes.sort()).toEqual(["LEAN", null, null].sort());
  });

  it("moves to another account when the first is out of quota before any output", async () => {
    const { post, calls, repository } = await setup((accountId) => accountId === "chatgpt-a"
      ? new Response(JSON.stringify({ error: { type: "usage_limit_reached", message: "You've hit your usage limit.", resets_in_seconds: 600 } }), { status: 429 })
      : streamResponse(completed("resp_2")));
    const response = await post({ model: "gpt-5.6-sol", stream: true, input: "hi" });
    expect(response.statusCode).toBe(200);
    expect(calls.map((call) => call.accountId)).toEqual(["chatgpt-a", "chatgpt-b"]);
    expect((await repository.listAccounts()).find((account) => account.id === accountA)).toMatchObject({ status: "RATE_LIMITED", blockedUntil: new Date(nowMs + 600_000).toISOString() });
  });

  it("tells the caller when to come back once every account is at its limit (Retry-After, process audit 5/12)", async () => {
    const { post, postV1, repository } = await setup(() => new Response(JSON.stringify({ error: { type: "usage_limit_reached", message: "You've hit your usage limit.", resets_in_seconds: 600 } }), { status: 429 }));
    for (const id of [accountA, accountB]) await repository.saveUsageWindows(id, [{ window: "PRIMARY", usedPercent: 100, resetAt: new Date(nowMs + 600_000).toISOString(), windowMinutes: 300 }]);
    await post({ model: "gpt-5.6-sol", stream: true, input: "hi" });
    for (const send of [post, postV1]) {
      const refused = await send({ model: "gpt-5.6-sol", stream: true, input: "hi" });
      expect(refused.statusCode).toBe(429);
      expect(Number(refused.headers["retry-after"])).toBeGreaterThan(60);
      expect(Number(refused.headers["retry-after"])).toBeLessThanOrEqual(600);
      expect(refused.headers["x-should-retry"]).toBe("false");
    }
  });

  it("limitRetryHeaders: no header without a future reset, a near reset may be retried by the client", async () => {
    const { limitRetryHeaders } = await import("../src/providers/codex/codex-proxy.js");
    expect(limitRetryHeaders(null, 100)).toEqual({});
    expect(limitRetryHeaders(90, 100)).toEqual({});
    expect(limitRetryHeaders(130.2, 100)).toEqual({ "retry-after": "31" });
    expect(limitRetryHeaders(400, 100)).toEqual({ "retry-after": "300", "x-should-retry": "false" });
  });

  it("moves on when the stream fails before output, but not after output", async () => {
    const early = await setup((accountId) => accountId === "chatgpt-a"
      ? streamResponse(sse(["response.created", { response: { id: "x" } }], ["response.failed", { response: { error: { code: "rate_limit_exceeded", message: "Try again in 20s" } } }]))
      : streamResponse(completed("resp_3")));
    expect((await early.post({ model: "m", stream: true, input: "hi" })).body).toContain("resp_3");
    expect(early.calls.map((call) => call.accountId)).toEqual(["chatgpt-a", "chatgpt-b"]);
    const late = await setup(() => streamResponse(sse(["response.output_text.delta", { delta: "partial" }], ["response.failed", { response: { error: { code: "server_error" } } }])));
    const response = await late.post({ model: "m", stream: true, input: "hi" });
    expect(response.body).toContain("partial");
    expect(late.calls).toHaveLength(1);
  });

  it("returns the final response as JSON to non-streaming clients", async () => {
    const { post, calls } = await setup(() => streamResponse(completed("resp_4")));
    const response = await post({ model: "gpt-5.6-sol", input: "hi" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ id: "resp_4", output: [{ type: "message" }] });
    expect(calls[0]!.body.stream).toBe(true);
  });

  it("takes OpenAI-style /v1/responses requests like codex-lb: string input, messages, store false", async () => {
    const { postV1: send, calls } = await setup(() => streamResponse(completed("resp_v1")));
    expect((await send({ model: "gpt-5.6-sol", input: "Reply with ok", store: true })).statusCode).toBe(200);
    expect(calls[0]!.body).toMatchObject({ instructions: "", store: false, input: [{ role: "user", content: [{ type: "input_text", text: "Reply with ok" }] }] });
    expect((await send({ model: "gpt-5.6-sol", instructions: "Be brief.", messages: [{ role: "system", content: "Answer in English." }, { role: "user", content: "hi" }] })).statusCode).toBe(200);
    expect(calls[1]!.body).toMatchObject({ instructions: "Be brief.\nAnswer in English.", store: false, input: [{ type: "message", role: "user", content: [{ type: "input_text", text: "hi" }] }] });
    expect(calls[1]!.body.messages).toBeUndefined();
    const both = await send({ model: "gpt-5.6-sol", input: "a", messages: [{ role: "user", content: "b" }] });
    expect(both.statusCode).toBe(400);
    expect(both.json().error.message).toMatch(/either 'input' or 'messages'/);
    expect(calls).toHaveLength(2);
  });

  it("refreshes a rejected access token and retries the same account once, like codex-lb", async () => {
    const expired = () => new Response(JSON.stringify({ error: { code: "token_expired", message: "Your authentication token has expired. Please try refreshing it." } }), { status: 401 });
    const yesterday = new Date(nowMs - 86_400_000).toISOString();
    const renewing: CredentialRefresher = { needsRefresh: () => false, refresh: async (credentials) => ({ ...credentials, accessToken: "token-renewed" }) };
    let rejected = false;
    const renewed = await setup((accountId) => {
      if (accountId === "chatgpt-a" && !rejected) { rejected = true; return expired(); }
      return streamResponse(completed("resp_renewed"));
    }, {}, undefined, undefined, undefined, renewing);
    await renewed.repository.withAccountCredentialLock(accountA, async () => ({ lastRefreshAt: yesterday }));
    const response = await renewed.post({ model: "gpt-5.6-sol", stream: true, input: "hi" });
    expect(response.body).toContain("resp_renewed");
    expect(renewed.calls.map((call) => [call.accountId, call.headers.authorization])).toEqual([["chatgpt-a", "Bearer token-chatgpt-a"], ["chatgpt-a", "Bearer token-renewed"]]);
    expect((await renewed.repository.listAccounts()).find((account) => account.id === accountA)).toMatchObject({ status: "ACTIVE", lastRefreshAt: new Date(nowMs).toISOString() });

    // The refresh token is refused too: the account needs a re-login and the request moves on.
    const refusing: CredentialRefresher = { needsRefresh: () => false, refresh: async () => { throw Object.assign(new Error("reused"), { code: "refresh_token_reused" }); } };
    const refused = await setup((accountId) => accountId === "chatgpt-a" ? expired() : streamResponse(completed("resp_b")), {}, undefined, undefined, undefined, refusing);
    await refused.repository.withAccountCredentialLock(accountA, async () => ({ lastRefreshAt: yesterday, credentialsExpiresAt: "2030-01-20T00:00:00.000Z" }));
    expect((await refused.post({ model: "gpt-5.6-sol", stream: true, input: "hi" })).body).toContain("resp_b");
    expect(refused.calls.map((call) => call.accountId)).toEqual(["chatgpt-a", "chatgpt-b"]);
    expect((await refused.repository.listAccounts()).find((account) => account.id === accountA))
      .toMatchObject({ status: "REAUTH_REQUIRED", credentialsExpiresAt: new Date(nowMs).toISOString() });
  });

  it("keeps a continuation on the account that owns the previous response", async () => {
    const { post, calls, repository } = await setup((accountId) => streamResponse(completed(`resp_${accountId}`)));
    await post({ model: "m", stream: true, input: "first" });
    await repository.saveUsageWindows(accountA, [{ window: "PRIMARY", usedPercent: 90, resetAt: null, windowMinutes: 300 }]);
    await post({ model: "m", stream: true, input: "next", previous_response_id: "resp_chatgpt-a" });
    expect(calls.map((call) => call.accountId)).toEqual(["chatgpt-a", "chatgpt-a"]);
  });

  it("applies key policy and reports empty pools like codex-lb", async () => {
    const restricted = await setup(() => streamResponse(completed("r")), { allowedModels: ["gpt-5.6-sol"], allowedReasoningEfforts: ["low"] });
    expect((await restricted.post({ model: "gpt-6", input: "hi" })).json()).toMatchObject({ error: { code: "model_not_allowed" } });
    expect((await restricted.post({ model: "gpt-5.6-sol", input: "hi", reasoning: { effort: "high" } })).statusCode).toBe(403);
    const empty = await setup(() => streamResponse(completed("r")));
    await empty.repository.setAccountStatus(accountA, "PAUSED", null);
    await empty.repository.setAccountStatus(accountB, "PAUSED", null);
    empty.pool.invalidate();
    const response = await empty.post({ model: "m", input: "hi" });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ error: { code: "no_accounts", message: "All accounts are paused" } });
  });

  it("passes request errors through unchanged, and logs the account that answered them", async () => {
    const { post, calls, logs, repository } = await setup(() => new Response(JSON.stringify({ error: { type: "invalid_request_error", message: "Unknown parameter: foo" } }), { status: 400 }));
    const response = await post({ model: "m", input: "hi", foo: 1 });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: { type: "invalid_request_error", message: "Unknown parameter: foo" } });
    expect(calls).toHaveLength(1);
    // 2026-10-27: such rows were logged with no account, so a week of upstream refusals read as "no account" failures.
    await logs.flush();
    const [log] = await repository.listRequestLogs({ limit: 1 });
    expect(log).toMatchObject({ status: "error", accountId: calls[0]!.accountId === "chatgpt-a" ? accountA : accountB });
  });

  it("never serves a retired model with its successor: the call fails naming the model to ask (operator rule 4/12, space_memory:88f3f39e)", async () => {
    const { post, calls, repository } = await setup(() => streamResponse(completed("resp_1")));
    const retired = await post({ model: "gpt-5.5", input: "hi" });
    expect(retired.statusCode).toBe(400);
    expect(retired.json()).toMatchObject({ error: { code: "model_retired", message: expect.stringContaining("ask gpt-5.6-sol by name") } });
    expect((await post({ model: "gpt-5.4-mini", input: "hi" })).json()).toMatchObject({ error: { message: expect.stringContaining("ask gpt-5.6-luna") } });
    expect(calls).toHaveLength(0);
    // Each refusal is logged with the model the client asked, so a client still naming it shows in the logs.
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect((await repository.listRequestLogs({ limit: 5 })).map((log) => `${log.model} ${log.status} ${log.errorCode}`).sort())
      .toEqual(["gpt-5.4-mini error model_retired", "gpt-5.5 error model_retired"]);
    expect(() => applyRequestPolicy({ model: "gpt-5.5" }, { allowedModels: ["gpt-5.5"], enforcedModel: null } as never)).toThrow(PolicyRejection);
    expect(applyRequestPolicy({ model: "gpt-5.6-sol" }, { allowedModels: ["gpt-5.6-sol"], enforcedModel: null } as never)).toMatchObject({ model: "gpt-5.6-sol" });
  });

  it("counts usage against key limits and rejects once a limit is used up", async () => {
    const { post, calls, repository } = await setup(() => streamResponse(completed("resp_limit")), {
      limits: [{ limitType: "TOTAL_TOKENS", limitWindow: "DAILY", maxValue: 150, modelFilter: null, resetAt: new Date(nowMs + 3_600_000).toISOString() }]
    });
    expect((await post({ model: "gpt-5.6-sol", stream: true, input: "one" })).statusCode).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect((await repository.listApiKeys())[0]!.limits[0]!.currentValue).toBe(107);
    expect((await post({ model: "gpt-5.6-sol", stream: true, input: "two" })).statusCode).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const blocked = await post({ model: "gpt-5.6-sol", stream: true, input: "three" });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toMatchObject({ error: { code: "rate_limit_exceeded", limit_scope: "gateway_key", message: expect.stringMatching(/^API key total_tokens daily limit exceeded \(key ".+": \d+ used of its 150 cap; .+\)\. Try again in \d+s$/) } });
    expect(calls).toHaveLength(2);
  });

  it("serves Chat Completions through the same account pool", async () => {
    const { postChat, calls, logs, repository } = await setup(() => streamResponse(completed("resp_chat")));
    const plain = await postChat({ model: "gpt-5.6-sol", messages: [{ role: "system", content: "Be brief." }, { role: "user", content: "hi" }] });
    expect(plain.statusCode).toBe(200);
    expect(plain.json()).toMatchObject({ object: "chat.completion", model: "gpt-5.6-sol", choices: [{ finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 7 } });
    expect(calls[0]!.body).toMatchObject({ instructions: "Be brief.", stream: true, store: false, input: [{ type: "message", role: "user" }] });
    const streamed = await postChat({ model: "gpt-5.6-sol", stream: true, messages: [{ role: "user", content: "hi" }] });
    expect(streamed.headers["content-type"]).toContain("text/event-stream");
    expect(streamed.body).toContain("chat.completion.chunk");
    expect(streamed.body.trim().endsWith("data: [DONE]")).toBe(true);
    expect((await postChat({ model: "m", messages: [] })).statusCode).toBe(400);
    await logs.flush();
    expect((await repository.listRequestLogs({ limit: 5 })).filter((log) => log.status === "success")).toHaveLength(2);
  });

  it("compresses tool outputs when On, only measures them in Shadow, and skips them on request", async () => {
    const big = JSON.stringify(Array.from({ length: 80 }, (_, index) => ({ id: index, status: "ok", note: `row ${index}` })));
    const recorded: unknown[] = [];
    const compressors = { smartCrusher: (text: string) => JSON.stringify(JSON.parse(text).slice(0, 3)) };
    const tokens = { count: (text: string) => Math.ceil(text.length / 4) };
    const compression = { run: async (text: string) => compressBlock(text, compressors, tokens), record: async (rows: unknown[]) => { recorded.push(...rows); } };
    const body = { model: "gpt-5.6-sol", stream: true, input: [{ type: "function_call_output", call_id: "c", output: big }] };
    const on = await setup(() => streamResponse(completed("r_on")), {}, compression);
    await on.repository.updateSettings({ compressionMode: "ON" });
    await on.post(body);
    expect(JSON.parse(String((on.calls[0]!.body.input as { output: string }[])[0]!.output))).toHaveLength(3);
    await on.logs.flush();
    expect((await on.repository.listRequestLogs({ limit: 1 }))[0]!.compressionTokensSaved).toBeGreaterThan(0);
    await on.post(body, { "x-space-gateway-compression": "off" });
    expect((on.calls[1]!.body.input as { output: string }[])[0]!.output).toBe(big);
    expect(recorded).toEqual(expect.arrayContaining([expect.objectContaining({ mode: "ON", strategy: "smart_crusher", blocks: 1 })]));
    // Off (there is no Shadow any more) sends the body unchanged and records nothing.
    const off = await setup(() => streamResponse(completed("r_off")), {}, compression);
    await off.repository.updateSettings({ compressionMode: "OFF" });
    recorded.length = 0;
    await off.post(body);
    expect((off.calls[0]!.body.input as { output: string }[])[0]!.output).toBe(big);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(recorded).toEqual([]);
  });

  it("compacts through the pool and moves on when an account is rate limited", async () => {
    const compacted = { object: "response.compaction", id: "cmp_1", model: "gpt-5.6-sol", output: [{ type: "compaction", encrypted_content: "x" }],
      usage: { input_tokens: 900, input_tokens_details: { cached_tokens: 100 }, output_tokens: 50 } };
    const { postCompact, calls, logs, repository } = await setup((accountId) => accountId === "chatgpt-a"
      ? new Response(JSON.stringify({ error: { code: "rate_limit_exceeded", message: "Slow down" } }), { status: 429 })
      : new Response(JSON.stringify(compacted), { headers: { "content-type": "application/json" } }));
    const response = await postCompact({ model: "gpt-5.6-sol", instructions: "Summarize", input: [], stream: true, reasoning: { effort: "ultra" } }, "/v1/responses/compact");
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(compacted);
    expect(calls.map((call) => call.accountId)).toEqual(["chatgpt-a", "chatgpt-b"]);
    expect(calls[0]!.url).toMatch(/\/codex\/responses\/compact$/);
    expect(calls[0]!.body).not.toHaveProperty("stream");
    expect(calls[0]!.body.reasoning).toEqual({ effort: "max" });
    expect(calls[0]!.headers.accept).toBe("application/json");
    await logs.flush();
    const [log] = await repository.listRequestLogs({ limit: 5 });
    expect(log).toMatchObject({ status: "success", accountId: accountB, inputTokens: 900, cachedInputTokens: 100, outputTokens: 50 });
  });

  it("sends a model only to accounts whose plan offers it", async () => {
    // chatgpt-a is less used, but only chatgpt-b's plan offers the model.
    const plans = { eligible: (accounts: Array<{ externalAccountId: string | null }>, model: string | null) =>
      model === "gpt-5.3-codex-spark" ? accounts.filter((account) => account.externalAccountId === "chatgpt-b")
        : model === "gpt-nowhere" ? [] : accounts };
    const { post, calls } = await setup(() => streamResponse(completed("resp_plan")), {}, undefined, plans as never);
    expect((await post({ model: "gpt-5.3-codex-spark", stream: true, input: "hi" })).statusCode).toBe(200);
    expect(calls.map((call) => call.accountId)).toEqual(["chatgpt-b"]);
    const refused = await post({ model: "gpt-nowhere", stream: true, input: "hi" });
    expect(refused.statusCode).toBe(503);
    expect(refused.json()).toMatchObject({ error: { code: "no_plan_support_for_model" } });
    expect(calls).toHaveLength(1);
  });

  it("gives a request without a speed its model's default speed", async () => {
    const { post, calls } = await setup(() => streamResponse(completed("resp_speed")), {}, undefined, undefined, { "gpt-6-astra": "fast" });
    await post({ model: "gpt-6-astra", stream: true, input: "hi" });
    await post({ model: "gpt-6-astra", stream: true, input: "hi", service_tier: "default" });
    await post({ model: "gpt-5.6-sol", stream: true, input: "hi" });
    expect(calls.map((call) => call.body.service_tier ?? null)).toEqual(["priority", null, null]);
  });
});
