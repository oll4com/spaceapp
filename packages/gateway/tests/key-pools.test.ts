import { AZURE_METADATA_URL } from "../src/providers/key-pools/azure-pilot-inventory.js";
import { createHash, createVerify, generateKeyPairSync } from "node:crypto";
import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { InMemoryGatewayRepository } from "@space/db";
import { GATEWAY_KEYLESS_KEY } from "@space/contracts";
import { AccountPool } from "../src/accounts/account-pool.js";
import { apiKeyAccountActions, registerApiKeyAccountRoutes } from "../src/admin/api-key-accounts.js";
import { generateGatewayApiKey } from "../src/api-keys.js";
import { createCredentialCipher } from "../src/credential-cipher.js";
import { lanPathAllowed } from "../src/lan-access.js";
import { apiKeyRefresher } from "../src/providers/openai-api/embeddings-proxy.js";
import { azureResponseCapability } from "../src/providers/key-pools/azure-codex-catalog.js";
import { azureCostUsd, azureKeyFrom, checkPoolKey, createPoolCreditPolicy, keyPoolProviders, poolCooldownSeconds, readPoolUsage, registerKeyPoolRoutes, type KeyPoolSlug } from "../src/providers/key-pools/key-pools.js";
import { BEDROCK_MODELS, bedrockKeyFrom, vertexKeyFrom, vertexMessages } from "../src/providers/key-pools/cloud-claude.js";
import { ModelChecks } from "../src/providers/key-pools/model-checks.js";
import { userServerRefusal, userServerUrlFrom } from "../src/providers/key-pools/user-server.js";
import { LocalChatUnavailable, localChatServer } from "../src/providers/local/chat.js";
import { RequestLogWriter } from "../src/request-log-writer.js";
import { createGatewayServer } from "../src/server.js";
import { hashKey } from "../src/proxy-util.js";

const cipher = createCredentialCipher(Buffer.alloc(32, 7));
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const keyA = `sk-or-v1-${"a".repeat(64)}`;
const keyB = `sk-or-v1-${"b".repeat(64)}`;
const completion = (text: string) => ({ id: "gen-1", object: "chat.completion", model: "qwen/qwen3-coder",
  choices: [{ index: 0, message: { role: "assistant", content: text } }], usage: { prompt_tokens: 12, completion_tokens: 3, prompt_tokens_details: { cached_tokens: 4 }, cost: 0.000123 } });

async function setup(upstream: (apiKey: string, url: string, body: unknown) => Response | Promise<Response>, slug: KeyPoolSlug = "openrouter", checks?: ModelChecks, now?: () => number,
  { trafficClass = "INTERACTIVE", ...extra }: Pick<Parameters<typeof registerKeyPoolRoutes>[2], "grants" | "creditSpent" | "geminiProChat" | "sharedCredit" | "azureRoom" | "azureCodexCapabilities" | "managedAzure" | "azureGate" | "accountSpent" | "peakDaySpent"> & { trafficClass?: "INTERACTIVE" | "BACKGROUND" } = {}) {
  const repository = new InMemoryGatewayRepository();
  const provider = keyPoolProviders[slug].provider;
  const pool = new AccountPool({ provider, repository, cipher: () => cipher, refresher: apiKeyRefresher, now });
  const calls: { apiKey: string; url: string; body: unknown; headers: Headers }[] = [];
  const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
    const apiKey = String((init?.headers as Record<string, string> | undefined)?.authorization ?? "").replace("Bearer ", "");
    // Google's token exchange posts a form, not JSON.
    let body: unknown;
    try { body = init?.body ? JSON.parse(String(init.body)) : null; } catch { body = String(init!.body); }
    calls.push({ apiKey, url, body, headers: new Headers(init?.headers) });
    return upstream(apiKey, url, body);
  }) as unknown as typeof fetch;
  const admin = Fastify();
  registerApiKeyAccountRoutes(admin, { repository, pools: { [provider]: pool }, cipher: () => cipher, internalToken: "internal", fetchImpl });
  const add = (apiKey: string, as: string = provider) => admin.inject({ method: "POST", url: "/__space-gateway/admin/api-key/add", remoteAddress: "127.0.0.1",
    headers: { "x-space-internal-token": "internal" }, payload: { provider: as, apiKey } });
  const { plainKey, keyHash, keyPrefix } = generateGatewayApiKey();
  await repository.createApiKey({ keyId: `gw_key:${"f".repeat(32)}`, name: "Qwen Code", keyHash, keyPrefix, trafficClass, allowedModels: [],
    enforcedModel: null, allowedReasoningEfforts: [], enforcedReasoningEffort: null, accountIds: [], compressionOverride: null, limits: [], expiresAt: null, createdBy: null });
  const logs = new RequestLogWriter(repository, { intervalMs: 1 });
  const apiLog: Array<{ reqId: string; event: string }> = [];
  const server = createGatewayServer({ repository, version: "test", credentialKeyPresent: () => true,
    requestLog: (record) => apiLog.push(record),
    routes: (app, helpers) => {
      const { claudeOverflow } = registerKeyPoolRoutes(app, helpers, { pools: { [slug]: pool }, logs, settings: () => repository.getSettings(), fetchImpl,
        settleKeyUsage: (keyId, usage) => repository.settleApiKeyUsage(keyId, usage), checks, internalToken: "internal", now, ...extra,
        nousPoolKey: async () => (await repository.listApiKeys()).find((key) => key.name === "nous-free-pools") });
      // The Claude route's call (claude-proxy.ts): 418 when the reserve cannot take the request.
      app.post("/test/claude-overflow", async (request, reply) => {
        if (!(await helpers.authenticate(request, reply))) return reply;
        // authenticate checks scope by URL, and /test/* names no provider: the scope is applied after it.
        const scope = request.headers["x-test-scope"];
        if (scope) request.gatewayApiKey = { ...request.gatewayApiKey!, allowedProviders: String(scope).split(",") as never };
        return (await claudeOverflow(request, reply)) ? reply : reply.code(418).send({});
      });
    } });
  const chat = (payload: Record<string, unknown>, pathSlug: string = slug, headers: Record<string, string> = {}) => server.app.inject({ method: "POST", url: `/pools/${pathSlug}/v1/chat/completions`,
    headers: { authorization: `Bearer ${plainKey}`, ...headers }, payload });
  const models = () => server.app.inject({ method: "GET", url: `/pools/${slug}/v1/models`, headers: { authorization: `Bearer ${plainKey}` } });
  const post = (path: string, payload: Record<string, unknown>, headers: Record<string, string> = {}) =>
    server.app.inject({ method: "POST", url: `/pools/${slug}/v1/${path}`, headers: { authorization: `Bearer ${plainKey}`, ...headers }, payload });
  return { repository, pool, calls, add, chat, models, post, logs, apiLog, server, admin, authorization: `Bearer ${plainKey}` };
}

describe("API-key pools", () => {
  it("prices an Azure deployment at OpenAI's list price, a Data Zone \"-eu\" one 10% more, an unknown model stays unpriced (step log 12/12)", () => {
    const usage = { inputTokens: 100_000, cachedInputTokens: 80_000, outputTokens: 1_000, costUsd: null };
    // Under the 272K long-context line; gpt-6.2-sol: 20K × $2 + 80K × $0.10 + 1K × $10 per 1M.
    expect(azureCostUsd(usage, "gpt-6.2-sol")).toBeCloseTo(0.04 + 0.008 + 0.01, 9);
    expect(azureCostUsd(usage, "gpt-6.2-sol-eu")).toBeCloseTo((0.04 + 0.008 + 0.01) * 1.1, 9);
    expect(azureCostUsd(usage, "gpt-6.2-astra")).toBeCloseTo(0.16 + 0.032 + 0.04, 9);
    expect(azureCostUsd(usage, "no-such-deployment")).toBeNull();
  });
  it("reads a model's efforts from Azure's coded refusal: the known levels after the refused one", () => {
    const refusal = (code: string, list: string) => azureResponseCapability({ code, param: "reasoning.effort",
      message: `Unsupported value: 'xhigh' is not supported with the 'gpt-6.2-astra' model. Supported values are: ${list}.` });
    expect(refusal("unsupported_value", "'low', 'medium', and 'high'")).toEqual(["low", "medium", "high"]);
    expect(refusal("unsupported_value", "none listed")).toBeUndefined();
    expect(refusal("invalid_value", "'low', 'medium', and 'high'")).toBeUndefined();
  });
  it("sends AgentRouter the calling client's own User-Agent and no other pool, and lists only Free.ai's chat models (7/11)", async () => {
    // AgentRouter serves only CLIs it knows: another client gets a 401 "unauthorized client detected" that is no fault of the key.
    const relay = await setup(() => json(completion("OK")), "agentrouter");
    try {
      await relay.add(`sk-${"r".repeat(48)}`);
      expect((await relay.chat({ model: "gpt-6-astra", messages: [] }, "agentrouter", { "user-agent": "codex_cli_rs/0.99.0" })).statusCode).toBe(200);
      expect(relay.calls.at(-1)!.headers.get("user-agent")).toBe("codex_cli_rs/0.99.0");
    } finally { await relay.server.app.close(); await relay.admin.close(); }
    let keyRefused = false, checkDown = false;
    const picky = await setup((_key, url) => url.includes("/dashboard/") && checkDown ? json({}, 503) : url.includes("/dashboard/") && !keyRefused ? json({}) : json({ error: { message: "unauthorized client detected" } }, 401), "agentrouter");
    try {
      await picky.add(`sk-${"r".repeat(48)}`);
      const refused = await picky.chat({ model: "gpt-6-astra", messages: [] }, "agentrouter", { "user-agent": "opencode/2.2.6" });
      expect([refused.statusCode, refused.json().error.code]).toEqual([502, "upstream_client_refused"]);
      expect((await picky.models()).statusCode).toBe(502);
      expect((await picky.repository.listAccounts())[0]!.status).toBe("ACTIVE");
      checkDown = true; // a check with no verdict never takes a healthy key out
      expect((await picky.chat({ model: "gpt-6-astra", messages: [] }, "agentrouter")).statusCode).toBe(502);
      expect((await picky.repository.listAccounts())[0]!.status).toBe("ACTIVE");
      checkDown = false;
      keyRefused = true;
      expect((await picky.chat({ model: "gpt-6-astra", messages: [] }, "agentrouter")).statusCode).toBe(401);
      expect((await picky.repository.listAccounts())[0]!.status).toBe("REAUTH_REQUIRED");
    } finally { await picky.server.app.close(); await picky.admin.close(); }
    const free = await setup((_key, url) => url.endsWith("/models") ? json({ models: [{ id: "qwen7b", type: "chat", self_hosted: true }, { id: "openai/gpt-6.1-terra", type: "chat", self_hosted: false }, { id: "sdxl", type: "image" }] }) : json(completion("OK")), "freeai");
    try {
      await free.add(`fa_${"f".repeat(40)}`);
      await free.chat({ model: "qwen7b", messages: [] }, "freeai", { "user-agent": "codex_cli_rs/0.99.0" });
      expect(free.calls.at(-1)!.headers.get("user-agent")).toBeNull();
      expect((await free.models()).json().data.map((model: { id: string }) => model.id)).toEqual(["qwen7b"]);
    } finally { await free.server.app.close(); await free.admin.close(); }
  });

  it("keeps retired models out of all Azure inventories and refuses direct, enforced and sponsored calls without generation", async () => {
    const disabled = ["gpt-4o", "gpt-4.1", "gpt-4.1-mini", "gpt-4.1-nano"];
    const active = "gpt-4o-mini";
    const data = [...disabled, active].map(id => ({id, model:id, version:"v1"}));
    data.push({id:"other-name", model:disabled[0]!, version:"v1"});
    const rate = {litellm_provider:"azure",supported_endpoints:["/v1/responses"],input_cost_per_token:.001,output_cost_per_token:.002,supports_xhigh_reasoning_effort:true};
    const room = new Map<string,{fraction:number;resource:string}>();
    const f = await setup((_key,url) => url === AZURE_METADATA_URL ? json(Object.fromEntries(data.map(row=>[`azure/${row.model}`,rate])))
      : json({data}), "azure", undefined, () => Date.parse("2026-12-16T06:00:00Z"), {azureRoom:async()=>room,creditSpent:async()=>0});
    try {
      await f.repository.updateSettings({disabledModels: disabled});
      const resource = "example-resource", id = (await f.add(`${resource}:${"k".repeat(72)}`)).json().account.id;
      room.set(id,{resource,fraction:.9});
      for (const query of ["", "space_pilot_catalog=1"]) {
        const url = `/pools/azure/v1/models?${query}`, headers = {authorization:f.authorization};
        const list = (await f.server.app.inject({url, headers})).json();
        expect(list.data.map((row:{id:string})=>row.id)).toEqual([active]);
        if (!query) expect(list.data[0].space_azure_identity).toEqual({model:active, version:"v1"});
        const native = (await f.server.app.inject({url:`${url}&client_version=0`, headers})).json();
        expect(native.models.map((row:{slug:string})=>row.slug)).toEqual([active]);
      }
      for (const path of ["responses", "responses?space_effort_probe=1"]) {
        const response = await f.post(path, {model:"other-name",input:"hi"});
        expect([response.statusCode,response.json().error.code]).toEqual([403,"model_not_allowed"]);
      }
      const before = f.calls.length;
      for (const model of [...disabled, "GPT-4.1", "gpt-4o-2024-11-20"]) {
        for (const path of ["chat/completions", "responses", "sponsored/responses?space_exact=1"]) {
          const response = await f.post(path,{model,input:"hi",messages:[]});
          expect([response.statusCode,response.json().error.code]).toEqual([403,"model_not_allowed"]);
        }
      }
      await f.repository.updateApiKey(`gw_key:${"f".repeat(32)}`, {enforcedModel: disabled[2]});
      expect((await f.chat({model:active,messages:[]})).statusCode).toBe(403);
      expect(f.calls).toHaveLength(before);
    } finally { await f.server.app.close(); await f.admin.close(); }
  });

  it("discovers a paid pool's new picker models only with explicit scoped access or free pricing", async () => {
    const f = await setup(() => json({data:[{id:"demo:free"},{id:"demo-paid"}]}));
    try {
      await f.add(`sk-or-${"k".repeat(40)}`);
      const list = async () => (await f.server.app.inject({url:"/pools/openrouter/v1/models?space_picker=1",headers:{authorization:f.authorization}})).json();
      expect(await list()).toMatchObject({space_picker:true,data:[{id:"demo:free",eligible:true},{id:"demo-paid",eligible:false}]});
      await f.repository.updateApiKey(`gw_key:${"f".repeat(32)}`, {allowedModels:["demo-paid"]});
      expect((await list()).data).toEqual([{id:"demo-paid",eligible:true}]);
    } finally { await f.server.app.close(); await f.admin.close(); }
  });

  it("prefers the probed Azure efforts to unordered price flags for the same deployment and version only", async () => {
    const room = new Map<string,{fraction:number;resource:string}>();
    const efforts = ["max", "xhigh", "high", "medium", "low", "low"];
    const probes = new Map(["astra", "sol", "old", "alias", "not-deployed"].map(id=>[id, {model:id,version:"v1",efforts}]));
    const data = ["astra","sol","old","alias","no-tools"].map(id=>({id, model:id === "alias" ? "new-model" : id, version:id === "old" ? "v2" : "v1"}));
    probes.set("no-tools", {model:"no-tools",version:"v1",efforts:[]});
    const f = await setup((_key,url) => url === AZURE_METADATA_URL ? json(Object.fromEntries(data.map(({model})=>[`azure/${model}`,{
      litellm_provider:"azure",supported_endpoints:["/v1/responses"],input_cost_per_token:.001,output_cost_per_token:.002,
      supports_max_reasoning_effort:model !== "astra", supports_xhigh_reasoning_effort:true
    }]))) : json({data}), "azure", undefined, () => Date.parse("2026-12-16T06:00:00Z"), {azureRoom:async()=>room,azureCodexCapabilities:async()=>probes});
    try {
      const resource = "example-resource", id = (await f.add(`${resource}:${"k".repeat(72)}`)).json().account.id;
      room.set(id,{resource,fraction:.9});
      const url = "/pools/azure/v1/models?space_pilot_catalog=1&client_version=0";
      const models = (await f.server.app.inject({url, headers:{authorization:f.authorization}})).json().models;
      expect(models.map((m: {slug:string;default_reasoning_level:string;supported_reasoning_levels:{effort:string}[]}) =>
        [m.slug,m.default_reasoning_level,m.supported_reasoning_levels.map(l=>l.effort)])).toEqual([
        ["astra","medium",["low","medium","high","xhigh","max"]],
        ["sol","medium",["low","medium","high","xhigh","max"]]
      ]);
      expect(f.calls.every(call=>!call.body)).toBe(true);
    } finally { await f.server.app.close(); await f.admin.close(); }
  });

  it("routes sponsored Responses by account headroom, model and key scope without changing the direct pool", async () => {
    const room = new Map<string, { fraction: number; resource: string }>();
    const owners = new Map<string,string>();
    const first = "resource-a", second = "resource-b", mini = "example-non-reasoning", astra = "gpt-6.2-astra";
    const rate = {litellm_provider:"azure", supported_endpoints:["/v1/responses"], input_cost_per_token:0.001, output_cost_per_token:0.002};
    const f = await setup((_key, url, body) => url === AZURE_METADATA_URL ? json({[`azure/${mini}`]: {...rate,supports_reasoning:false}, [`azure/${astra}`]: rate})
      : url.includes("/deployments?") ? json({ data: (url.includes(second) ? [mini] : [mini, astra]).map(id => ({id, model:id})) })
      : url.endsWith("/models") ? json({ data: [] }) : new Response(JSON.stringify({model: (body as {model:string}).model, status:"completed"}),
        { headers: { "content-type": "application/json", "x-ratelimit-limit-tokens": "250000", "x-ratelimit-limit-requests": "250" } }), "azure", undefined,
      () => Date.parse("2026-12-16T06:00:00Z"), { managedAzure:{get:async h=>owners.get(h),set:(h,id)=>{owners.set(h,id);}}, azureRoom: async () => new Map(room), creditSpent: async () => 0 });
    const send = (model: string, extra = {}) => f.post("sponsored/responses?space_exact=1", { model, input:"hello", ...extra });
    try {
      const ids = [];
      for (const [resource, fraction] of [[first,.6],[second,.9]] as const) {
        const a = (await f.add(`${resource}:${"k".repeat(72)}`)).json().account; ids.push(a.id); room.set(a.id, {fraction,resource});
      }
      expect((await f.server.app.inject({url:"/pools/azure/v1/models?space_pilot_catalog=1",headers:{authorization:f.authorization}})).statusCode).toBe(200);
      expect((await send(mini)).statusCode).toBe(200); expect(f.calls.at(-1)?.url).toContain(second);
      expect((await send(astra,{reasoning:{effort:"xhigh"}})).statusCode).toBe(200); expect(f.calls.at(-1)?.url).toContain(first);
      const thread = "a".repeat(64), managed = {"x-space-codex-thread":thread,"x-space-internal-token":"internal"};
      const next = (headers: Record<string,string>, extra = {}) => f.post("sponsored/responses?space_exact=1",{model:mini,input:"hello",...extra},headers);
      expect((await next(managed)).statusCode).toBe(200);
      expect(owners.get(thread)).toBe(ids[1]);
      expect((await next({"x-space-codex-thread":thread},{previous_response_id:"test"})).statusCode).toBe(400);
      expect((await next(managed,{previous_response_id:"test"})).statusCode).toBe(200);
      const savedRoom = room.get(ids[1]!)!; room.delete(ids[1]!);
      expect((await next(managed,{previous_response_id:"test"})).statusCode).not.toBe(200);
      room.set(ids[1]!,savedRoom);
      const count = f.calls.length;
      expect((await send(mini, {previous_response_id:"resp_test"})).statusCode).toBe(400);
      expect((await send(mini,{reasoning:{effort:"xhigh"}})).statusCode).toBe(400);
      await f.repository.updateApiKey(`gw_key:${"f".repeat(32)}`, { accountIds:[ids[0]], enforcedModel: mini });
      expect((await send(astra)).statusCode).toBe(403); expect(f.calls).toHaveLength(count);
      expect((await send(mini)).statusCode).toBe(200); expect(f.calls.at(-1)?.url).toContain(first);
      room.clear(); expect((await send(mini)).statusCode).toBe(402);
      expect((await f.post("responses", {model:mini, input:"existing pane"})).statusCode).toBe(200);
      // 18/12: a Codex pane pinned to one Azure resource records that owner, so the managed pool continues its history after a switch.
      await f.repository.updateApiKey(`gw_key:${"f".repeat(32)}`, { name:"Codex CLI", enforcedModel:null });
      expect((await f.post("responses", {model:mini, input:"pinned pane"}, {"user-agent":"codex_cli_rs/0.177.4","x-space-project":"pane:test",
        session_id:"thread","x-space-gateway-account":ids[0]!})).statusCode).toBe(200);
      expect(owners.get(hashKey(JSON.stringify(["space-managed-codex",`gw_key:${"f".repeat(32)}`,"pane:test","thread"])))).toBe(ids[0]);
      expect(owners.get(hashKey(JSON.stringify(["space-managed-codex",`gw_key:${"f".repeat(32)}`,"pane:test"])))).toBe(ids[0]); // survives a codex fork's new thread id
      // 18/12: each account's model limits as Azure stated them, for the Gateway's per-model view.
      const rates = (await f.server.app.inject({ method:"POST", url:"/__space-gateway/admin/azure-limits", remoteAddress:"127.0.0.1", headers:{"x-space-internal-token":"internal"} })).json().data;
      expect(rates).toContainEqual(expect.objectContaining({ accountId: ids[0], model: mini, tokensPerMinute: 250000, requestsPerMinute: 250, throttledAt: null }));
    } finally { await f.server.app.close(); await f.admin.close(); }
  });

  it("recovers from Azure capability refusals with identical requests, fenced to the requested deployment and thread owner", async () => {
    const model = "new-deployment", room = new Map<string, {fraction:number; resource:string}>(), owners = new Map<string,string>();
    const custom = {code:"unknown_parameter", param:"tools", message:"Invalid value: 'custom'"};
    const effort = {code:"unsupported_parameter", param:"reasoning.effort", message:"Unsupported parameter"};
    let at = Date.UTC(2026,11,16), failure = custom, remaining = 0, peerVersion = "v1";
    const f = await setup((_key, url) => {
      if (url === AZURE_METADATA_URL) return json({[`azure/${model}`]:{litellm_provider:"azure",supported_endpoints:["/v1/responses"],supports_xhigh_reasoning_effort:true,input_cost_per_token:.001,output_cost_per_token:.002}});
      if (url.includes("/deployments?")) return json({data:[{id:model, model, version:url.includes("resource-first") ? "v1" : peerVersion}]});
      if (url.endsWith("/models")) return json({data:[]});
      if (url.includes("resource-first") && remaining > 0) { remaining--; return json({error:failure}, 400); }
      return json({status:"completed",model});
    }, "azure", undefined, () => at, {creditSpent:async()=>0,managedAzure:{get:async h=>owners.get(h),set:async(h,id)=>{owners.set(h,id);}},azureRoom:async()=>new Map(room)});
    const body = {model, input:[{type:"additional_tools",tools:[{type:"namespace",name:"example",tools:[{type:"custom",name:"sample"}]}]}], reasoning:{effort:"xhigh"}};
    const managed = {"x-space-codex-thread":"b".repeat(64), "x-space-internal-token":"internal"};
    const send = async (expected: string[], extra = {}, headers = {}) => {
      const before = f.calls.length, payload = {...body,...extra};
      const r = await f.post("sponsored/responses?space_exact=1", payload, headers);
      const sent = f.calls.slice(before).filter(c => c.url.endsWith("/responses"));
      expect(sent.map(c => new URL(c.url).hostname.split(".")[0])).toEqual(expected);
      expect(sent.map(c => c.body)).toEqual(expected.map(() => payload));
      return r;
    };
    const first = "resource-first", peer = "resource-other";
    try {
      const add = async (resource:string, fraction:number) => {
        const {id} = (await f.add(`${resource}:${"k".repeat(72)}`)).json().account;
        room.set(id,{fraction,resource}); return id;
      };
      const firstId = await add(first,.9);
      remaining = 1;
      expect((await send([first,first],{},managed)).statusCode).toBe(200);
      failure = effort; remaining = 1;
      const continuation = {previous_response_id:"resp_fixture"};
      expect((await send([first,first],continuation,managed)).statusCode).toBe(200);
      remaining = Infinity;
      expect((await send([first,first])).json().error.code).toBe("unsupported_parameter");
      remaining = 0;
      expect((await f.post("responses",body)).statusCode).toBe(200);
      expect(f.calls.at(-1)?.body).toEqual(body); // A sponsored negative cannot drop effort on the separate direct profile.
      at += 31_000;
      const peerId = await add(peer,.6);
      failure = custom; remaining = Infinity;
      expect((await send([first,first,peer])).statusCode).toBe(200);
      const pinned = await send([first,first],continuation,managed);
      expect(pinned.statusCode).toBe(400);
      await f.logs.flush();
      expect(await f.repository.listRequestLogs({limit:10})).toContainEqual(expect.objectContaining({requestId:pinned.headers["x-request-id"], accountId:firstId,
        model, reasoningEffort:"xhigh", errorCode:"http_400", errorMessage:"Azure rejected the custom tool format (tools)."}));
      expect((await send([first], {input:"no custom tools"})).statusCode).toBe(400);
      failure = {...custom, message:"unrelated validation fixture"};
      const unrelated = await send([first]); expect(unrelated.statusCode).toBe(400);
      await f.logs.flush();
      const log = (await f.repository.listRequestLogs({limit:10})).find(row => row.requestId === unrelated.headers["x-request-id"]);
      expect(log).toBeDefined(); expect(JSON.stringify(log)).not.toContain(failure.message);
      failure = custom; peerVersion = "v2"; at += 31_000;
      expect((await send([first,first])).json().error).toEqual(custom);
      room.delete(peerId); failure = effort;
      expect((await send([first,first])).json().error.code).toBe("unsupported_parameter");
      expect((await send([])).json().error.code).toBe("unsupported_effort");
      at += 29_000;
      expect((await f.server.app.inject({url:"/pools/azure/v1/models?space_pilot_catalog=1",headers:{authorization:f.authorization}})).statusCode).toBe(200);
      at += 2_000; remaining = 0;
      expect((await send([first])).statusCode).toBe(200);
    } finally { await f.server.app.close(); await f.admin.close(); }
  });

  it("synchronizes additions, removals, aliases and limits by actual account; a price alone never advertises a deployment", async () => {
    const alias = "rolling-alias", first = "future-alpha", next = "future-beta";
    let deployed = first, inputLimit = 10001, at = Date.parse("2026-12-16T01:00:00Z"), unavailable = false;
    const room = new Map<string,{fraction:number;resource:string}>();
    const f = await setup((_key,url) => url === AZURE_METADATA_URL ? json(Object.fromEntries([first,next].map(name => [`azure/${name}`,{
      litellm_provider:"azure",supported_endpoints:["/v1/responses"],input_cost_per_token:.005,output_cost_per_token:.01,max_input_tokens:inputLimit,supports_xhigh_reasoning_effort:true
    }]))) : url.includes("/deployments?") ? (unavailable ? json({},503) : json({data:deployed ? [{id:alias,model:deployed}] : []})) : json({status:"completed"}),
    "azure",undefined,()=>at,{azureRoom:async()=>new Map(room)});
    const list = async () => (await f.server.app.inject({url:"/pools/azure/v1/models?space_pilot_catalog=1", headers:{authorization:f.authorization}})).json().data;
    try {
      const account = (await f.add(`example-resource:${"k".repeat(72)}`)).json().account;
      room.set(account.id,{fraction:.8,resource:"example-resource"});
      expect(await list()).toEqual([expect.objectContaining({id:alias, max_input_tokens:inputLimit})]);
      const codexList = await f.server.app.inject({url:"/pools/azure/v1/models?space_pilot_catalog=1&client_version=0.178.0",headers:{authorization:f.authorization}});
      expect(codexList.json().models).toEqual([expect.objectContaining({slug:alias, default_reasoning_level:"xhigh", supported_reasoning_levels:[{effort:"xhigh",description:"xhigh"}]})]);
      deployed=next; inputLimit=40002; at+=3600001;
      expect(await list()).toEqual([expect.objectContaining({id:alias,max_input_tokens:inputLimit})]);
      expect((await f.post("sponsored/responses?space_exact=1",{model:alias,input:"hi"})).statusCode).toBe(200);
      expect(f.calls.at(-1)?.body).toMatchObject({model:alias});
      for (const absent of ["not-in-azure-metadata", ""]) { deployed=absent; expect(await list()).toEqual([]); }
      deployed=next; expect(await list()).toHaveLength(1); unavailable=true; expect(await list()).toEqual([]);
      expect((await f.post("sponsored/responses?space_exact=1",{model:alias,input:"hi"})).statusCode).not.toBe(200);
    } finally { await f.server.app.close(); await f.admin.close(); }
  });

  it("runs an Azure OpenAI pool from the pasted Endpoint and Key: the api-key header, its deployments as models, and 402 from the moment its credit ends (7/11; 4/8/2027 04:44 UTC since 13/11)", async () => {
    const key = "k".repeat(84);
    expect(azureKeyFrom(`Endpoint: https://Space-Oll4-Aoai.openai.azure.com/\nKey: ${key}\nDeployment: gpt-5-mini`)).toBe(`space-oll4-aoai:${key}`);
    expect(azureKeyFrom(`Key: ${key}`)).toBeNull();
    const base = "https://space-oll4-aoai.openai.azure.com/openai";
    let today = Date.parse("2027-08-04T04:43:59Z");
    const deployments = [{ id: "gpt-5-mini", model: "gpt-5-mini" }, { id: "gpt-6.2-astra-eu", model: "gpt-6.2-astra" }];
    const f = await setup((_key, url) => url.startsWith(`${base}/deployments`) ? json({ data: deployments, object: "list" })
      : url.endsWith("/models") ? json({ data: [] }) : json(completion("OK")), "azure", undefined, () => today,
      { trafficClass: "BACKGROUND", creditSpent: async () => 0 });
    try {
      expect((await f.add(`Endpoint: https://space-oll4-aoai.openai.azure.com/ Key: ${key}`)).json().status).toBe("CONNECTED");
      expect(f.calls[0]!.url).toBe(`${base}/v1/models`);
      expect([f.calls[0]!.headers.get("api-key"), f.calls[0]!.headers.get("authorization")]).toEqual([key, null]);
      expect((await f.models()).json().data.map((model: { id: string }) => model.id)).toEqual(["gpt-5-mini"]);
      const catalog = await f.server.app.inject({ url: "/pools/azure/v1/models?client_version=0.175.0", headers: { authorization: f.authorization } });
      expect(catalog.json().models).toEqual([expect.objectContaining({ slug: "gpt-5-mini", visibility: "list", use_responses_lite: false })]);
      expect((await f.chat({ model: "gpt-5-mini", messages: [] })).statusCode).toBe(200);
      expect([f.calls.at(-1)!.url, f.calls.at(-1)!.headers.get("api-key")]).toEqual([`${base}/v1/chat/completions`, key]);
      today = Date.parse("2027-08-04T04:44:00Z");
      const calls = f.calls.length;
      const refused = await f.chat({ model: "gpt-5-mini", messages: [] });
      expect([refused.statusCode, refused.json().error.code, f.calls.length]).toEqual([402, "credit_expired", calls]);
    } finally { await f.server.app.close(); await f.admin.close(); }
  });

  it("merges every scoped Azure deployment page, including an empty resource, without counting a partial list as complete", async () => {
    let continuation = "?page=2", failed = false;
    const f = await setup((_key, raw) => {
      const url = new URL(raw);
      if (!url.pathname.endsWith("/deployments") || url.hostname.startsWith("empty")) return json({ data: [] });
      if (url.searchParams.has("page")) return json({ data: [{ id: "latest", model: "gpt-5-nano" }, { id: "latest-eu", model: "gpt-5-nano" }] });
      if (url.hostname.startsWith("paged")) return json({ data: [{ id: "shared", model: "unready", status: "failed" },
        { id: "pending-only", status: "creating" }, { id: "zero-capacity", sku: {name: "GlobalStandard", capacity: 0} }], nextLink: continuation });
      return failed ? json({}, 503) : json({ data: [{ id: "shared", model: "live-alias-target" }, { id: "only-here" }] });
    }, "azure");
    try {
      for (const [i, name] of ["empty-a", "empty-b", "paged", "another"].entries()) await f.add(`${name}:${String(i).repeat(84)}`);
      const list = await f.models();
      expect(list.statusCode).toBe(200);
      expect(list.json().space_azure_inventory_complete).toBe(true);
      expect(list.json().data.map((r: { id: string }) => r.id)).toEqual(["latest", "only-here", "shared"]);
      expect(list.json().data[0].space_azure_responses).toBeUndefined();
      const catalog = await f.server.app.inject({ url: "/pools/azure/v1/models?client_version=0", headers: { authorization: f.authorization } });
      expect(catalog.json().models.map((m: { slug: string }) => m.slug)).toEqual(["latest", "only-here", "shared"]);
      const scopedId = (await f.add(`scoped-new:${'z'.repeat(84)}`)).json().account.id;
      const keyId = `gw_key:${'f'.repeat(32)}`;
      await f.repository.updateApiKey(keyId, { accountIds: [scopedId], allowedModels: ['shared'] });
      expect((await f.models()).json().data.map((r: { id: string }) => r.id)).toEqual(['shared']);
      await f.repository.updateApiKey(keyId, { accountIds: [], allowedModels: [] });
      continuation = 'https://unrelated.example.test/openai/deployments?page=2';
      expect((await f.models()).statusCode).toBe(502);
      expect(f.calls.some(c => c.url.includes('unrelated.example.test'))).toBe(false);
      continuation = '?page=2'; failed = true;
      expect((await f.models()).statusCode).not.toBe(200);
    } finally { await f.server.app.close(); await f.admin.close(); }
  });

  it("serves pane code work on Azure with any key, except Claude Code and past the credit stop (operator 9/12; Claude Code rule 7/11)", async () => {
    const key = `space-oll4-aoai:${"k".repeat(84)}`;
    const upstream = (_key: string, url: string) => url.includes("/deployments") ? json({ data: [{ id: "gpt-5-mini" }] }) : url.endsWith("/models") ? json({ data: [] }) : json(completion("OK"));
    const ask = { model: "gpt-5-mini", messages: [{ role: "user", content: "Summarize" }] };
    const interactive = await setup(upstream, "azure", undefined, undefined, { creditSpent: async () => 0 });
    try {
      await interactive.add(key);
      for (const userAgent of ["codex_cli_rs/0.99.0", "opencode/2.2.6", "Cursor/1.0", "curl/8.14.1"]) {
        const served = await interactive.chat(ask, "azure", { "user-agent": userAgent });
        expect([userAgent, served.statusCode]).toEqual([userAgent, 200]);
      }
      expect((await interactive.post("responses", { model: "gpt-5-mini", input: "Hi" }, { "user-agent": "codex_cli_rs/0.99.0" })).statusCode).toBe(200);
      const calls = interactive.calls.length;
      const claude = await interactive.chat(ask, "azure", { "user-agent": "claude-cli/2.1.0 (external, cli)" });
      expect([claude.statusCode, claude.json().error.code, interactive.calls.length]).toEqual([403, "client_not_allowed", calls]);
    } finally { await interactive.server.app.close(); await interactive.admin.close(); }
    const spent = await setup(upstream, "azure", undefined, undefined, { creditSpent: async () => 2701 });
    try {
      await spent.add(key);
      const calls = spent.calls.length;
      const refused = await spent.chat(ask, "azure", { "user-agent": "opencode/2.2.6" });
      expect([refused.statusCode, refused.json().error.code, spent.calls.length]).toEqual([402, "credit_spent", calls]);
    } finally { await spent.server.app.close(); await spent.admin.close(); }
    // A stale billing reading uses lifetime pool spend, not spend since the last reading.
    const today = Date.parse("2026-12-12T12:00:00Z");
    for (const [day, leftUsd, status] of [["2026-12-11", 3405, 200], ["2026-12-11", 680, 402], ["2026-12-04", 3405, 402]] as const) {
      const shared = await setup(upstream, "azure", undefined, () => today, { creditSpent: async (_provider, since) => since === day ? 181 : 2701, sharedCredit: async () => ({ day, leftUsd }) });
      try {
        await shared.add(key);
        expect([day, leftUsd, (await shared.chat(ask, "azure", { "user-agent": "opencode/2.2.6" })).statusCode]).toEqual([day, leftUsd, status]);
      } finally { await shared.server.app.close(); await shared.admin.close(); }
    }
  });

  it("freezes a credit at max(10% of it, 3 x its costliest day) left, per Azure account too (operator 18/12)", async () => {
    // Provider level: the $5,000 shared credit's 10% is $500; a $250 day makes the reserve $750.
    const settings = async () => ({ bedrockDailyCapUsd: 150 }) as never;
    const reading = async () => ({ day: "2026-12-18", leftUsd: 700 });
    const at = () => Date.parse("2026-12-18T06:00:00Z");
    const azure = keyPoolProviders.azure;
    for (const [peak, code] of [[undefined, null], [200, null], [250, "credit_spent"]] as const) {
      const policy = createPoolCreditPolicy({ now: at, settings, creditSpent: async () => 0, sharedCredit: reading, ...(peak === undefined ? {} : { peakDaySpent: async () => peak }) });
      expect([peak, (await policy.creditRefusal(azure))?.[0] ?? null]).toEqual([peak, code]);
    }
    // Without a fresh reading the own $3,000 stop: $2,600 spent passes at 10% ($300) and freezes once a $150 day makes it $450.
    for (const [peak, code] of [[0, null], [150, "credit_spent"]] as const) {
      const policy = createPoolCreditPolicy({ now: at, settings, creditSpent: async () => 2600, peakDaySpent: async () => peak });
      expect([peak, (await policy.creditRefusal(azure))?.[0] ?? null]).toEqual([peak, code]);
    }
    // Sponsored route: an account with $200 left of $1,000 (its 10% stop is azureCreditRoom's) freezes once its own costliest day is over $66.67.
    const rate = { litellm_provider: "azure", supported_endpoints: ["/v1/responses"], input_cost_per_token: .001, output_cost_per_token: .002, supports_xhigh_reasoning_effort: true };
    const room = new Map<string, { fraction: number; resource: string; leftUsd: number }>();
    let peak = 30;
    const asked: (string | null)[] = [];
    const f = await setup((_key, url) => url === AZURE_METADATA_URL ? json({ "azure/gpt-5-mini": rate })
      : url.includes("/deployments?") ? json({ data: [{ id: "gpt-5-mini", model: "gpt-5-mini" }] }) : json({ status: "completed" }),
    "azure", undefined, at, { azureRoom: async () => new Map(room), creditSpent: async () => 0, peakDaySpent: async (_provider, accountId) => { asked.push(accountId); return peak; } });
    try {
      const id = (await f.add(`example-resource:${"k".repeat(72)}`)).json().account.id;
      room.set(id, { fraction: .2, resource: "example-resource", leftUsd: 200 });
      expect((await f.server.app.inject({ url: "/pools/azure/v1/models?space_pilot_catalog=1", headers: { authorization: f.authorization } })).statusCode).toBe(200);
      expect((await f.post("sponsored/responses?space_exact=1", { model: "gpt-5-mini", input: "hi" })).statusCode).toBe(200);
      expect(asked).toContain(id);
      peak = 70;
      const before = f.calls.length;
      const frozen = await f.post("sponsored/responses?space_exact=1", { model: "gpt-5-mini", input: "hi" });
      expect([frozen.statusCode, frozen.json().error.code, f.calls.length]).toEqual([402, "credit_freeze_reserve", before]);
    } finally { await f.server.app.close(); await f.admin.close(); }
  });

  it("leaves the per-account daily AI cap closed by default: no gate entry cuts nothing, an opened cap answers 402 (operator 18/12)", async () => {
    const upstream = (_key: string, url: string) => url.includes("/deployments") ? json({ data: [{ id: "gpt-5-mini" }] }) : url.endsWith("/models") ? json({ data: [] }) : json(completion("OK"));
    const room = new Map<string, { fraction: number; resource: string | null; leftUsd: number }>();
    const azureGate: Record<string, { dailyCapUsd: number; holdUsd: number; reserveUsd: number; fixedUsd: number }> = {};
    let at = Date.parse("2026-12-18T06:00:00Z");
    const f = await setup(upstream, "azure", undefined, () => at, { creditSpent: async () => 0, azureRoom: async () => new Map(room), accountSpent: async () => 1_000, azureGate });
    try {
      const id = (await f.add(`space-pir-aoai:${"t".repeat(84)}`)).json().account.id;
      room.set(id, { fraction: 0.5, resource: null, leftUsd: 2_000 });
      const ask = { model: "gpt-5-mini", messages: [{ role: "user", content: "Hi" }] };
      expect((await f.chat(ask, "azure", { "user-agent": "opencode/2.2.6" })).statusCode).toBe(200);
      azureGate[id] = { dailyCapUsd: 20, holdUsd: 1, reserveUsd: 0, fixedUsd: 0 };
      at += 31_000;
      const capped = await f.chat(ask, "azure", { "user-agent": "opencode/2.2.6" });
      expect([capped.statusCode, capped.json().error.code]).toEqual([402, "daily_cap_reached"]);
    } finally { await f.server.app.close(); await f.admin.close(); }
  });

  it("holds a gated Azure account's credit per call and refuses it without moving the call to the other account (operator 16/12)", async () => {
    let inFlight: Promise<void> | null = null;
    const upstream = (_key: string, url: string) => url.includes("/deployments") ? json({ data: [{ id: "gpt-5-mini" }] }) : url.endsWith("/models") ? json({ data: [] })
      : inFlight ? inFlight.then(() => json(completion("OK"))) as unknown as Response : json(completion("OK"));
    const room = new Map<string, { fraction: number; resource: string | null; leftUsd: number }>();
    const azureGate: Record<string, { dailyCapUsd: number; holdUsd: number; reserveUsd: number; fixedUsd: number }> = {};
    let at = Date.parse("2026-12-18T06:00:00Z");
    const f = await setup(upstream, "azure", undefined, () => at, { creditSpent: async () => 0, azureRoom: async () => new Map(room), accountSpent: async () => 0, azureGate });
    try {
      const intratrade = (await f.add(`space-oll4-aoai:${"k".repeat(84)}`)).json().account.id;
      azureGate[intratrade] = { dailyCapUsd: 50, holdUsd: 2, reserveUsd: 10, fixedUsd: 0 };
      await f.add(`space-pir-aoai:${"t".repeat(84)}`);
      const ask = { model: "gpt-5-mini", messages: [{ role: "user", content: "Hi" }] };
      const sent = () => f.calls.filter(c => c.url.includes("/chat/completions")).map(c => c.url.includes("space-oll4-aoai") ? "I" : "T");
      // No verified reading: every call the balancer gives INTRATRADE is refused before any upstream call; EXAMPLECO serves only its own share.
      const codes: number[] = [];
      for (let i = 0; i < 6; i++) codes.push((await f.chat(ask, "azure", { "user-agent": "opencode/2.2.6" })).statusCode);
      expect(sent().every(a => a === "T")).toBe(true);
      expect(codes.filter(c => c === 200).length).toBe(sent().length);
      expect(codes.filter(c => c === 402).length).toBe(6 - sent().length);
      expect(codes).toContain(402);
      await f.logs.flush();
      const refusals = (await f.repository.listRequestLogs({ limit: 50 })).filter(l => l.errorCode === "azure_credit_unverified");
      expect(refusals.every(l => l.accountId === intratrade)).toBe(true);
      // A verified reading with room (read again after 30 s): INTRATRADE serves again.
      room.set(intratrade, { fraction: 0.5, resource: null, leftUsd: 100 });
      at += 31_000;
      const before = sent().length;
      for (let i = 0; i < 4; i++) expect((await f.chat(ask, "azure", { "user-agent": "opencode/2.2.6" })).statusCode).toBe(200);
      expect(sent().length).toBe(before + 4);
      // Room for one $2 hold ($13 − $10 reserve): parallel calls reusing one client x-request-id still each need their own hold.
      room.set(intratrade, { fraction: 0.5, resource: null, leftUsd: 13 });
      at += 31_000;
      const pinned = { "user-agent": "opencode/2.2.6", "x-space-gateway-account": intratrade, "x-request-id": "same-id" };
      let done!: () => void;
      inFlight = new Promise(resolve => { done = resolve; });
      const first = f.chat(ask, "azure", pinned);
      await vi.waitFor(() => expect(sent().length).toBe(before + 5));
      const second = await f.chat(ask, "azure", pinned);
      done();
      const pair = [await first, second];
      expect(pair.map(r => r.statusCode).sort()).toEqual([200, 402]);
    } finally { await f.server.app.close(); await f.admin.close(); }
  });

  it("retries a Codex conversation continued from Space Gateway on Azure without ChatGPT's encrypted reasoning", async () => {
    const upstream = (_key: string, url: string, body: unknown) => url.includes("/deployments") ? json({ data: [{ id: "gpt-5-mini" }] })
      : url.endsWith("/models") ? json({ data: [] })
      : (body as { input: Array<{ type: string }> }).input.some((item) => item.type === "reasoning")
        ? json({ error: { code: "invalid_encrypted_content", message: "could not be verified" } }, 400) : json({ output_text: "OK" });
    const f = await setup(upstream, "azure", undefined, undefined, { creditSpent: async () => 0 });
    try {
      await f.add(`space-oll4-aoai:${"k".repeat(84)}`);
      const input = [{ type: "message", role: "user", content: "hi" }, { type: "reasoning", encrypted_content: "gAAAA-chatgpt" }];
      expect((await f.post("responses", { model: "gpt-5-mini", input }, { "user-agent": "codex_cli_rs/0.177.3" })).statusCode).toBe(200);
      expect(f.calls.filter((call) => call.url.endsWith("/responses")).map((call) => (call.body as { input: unknown[] }).input.length)).toEqual([2, 1]);
    } finally { await f.server.app.close(); await f.admin.close(); }
  });

  it("retries a Codex request once without hosted web search when the Azure deployment does not support it", async () => {
    const upstream = (_key: string, url: string, body: unknown) => url.includes("/deployments") ? json({ data: [{ id: "gpt-5-mini" }] })
      : url.endsWith("/models") ? json({ data: [] })
      : JSON.stringify(body).includes("web_search")
        ? json({ error: { type: "invalid_request_error", code: null, param: null, message: "Tool 'web_search_preview' is not supported with gpt-6.3-astra-2026-12-11." } }, 400)
        : json({ output_text: "OK" });
    const f = await setup(upstream, "azure", undefined, undefined, { creditSpent: async () => 0 });
    try {
      await f.add(`space-oll4-aoai:${"k".repeat(84)}`);
      const tools = [{ type: "function", name: "shell", parameters: {} }, { type: "web_search" }];
      expect((await f.post("responses", { model: "gpt-5-mini", input: "hi", tools, tool_choice: { type: "web_search" } }, { "user-agent": "codex_cli_rs/0.177.3" })).statusCode).toBe(200);
      const sent = f.calls.filter((call) => call.url.endsWith("/responses")).map((call) => call.body as { tools: Array<{ type: string }>; tool_choice?: unknown });
      expect(sent.map((body) => body.tools.map((tool) => tool.type))).toEqual([["function", "web_search"], ["function"]]);
      expect(sent[1]?.tool_choice).toBeUndefined();
    } finally { await f.server.app.close(); await f.admin.close(); }
  });

  it("strips inherited custom tools from forked input.additional_tools on direct Azure Responses when body.tools omits them", async () => {
    const upstream = (_key: string, url: string) => url.includes("/deployments") ? json({ data: [{ id: "gpt-6.3-astra" }] })
      : url.endsWith("/models") ? json({ data: [] }) : json({ output_text: "OK" });
    const f = await setup(upstream, "azure", undefined, undefined, { creditSpent: async () => 0 });
    try {
      await f.add(`space-pir-aoai:${"k".repeat(84)}`);
      const tools = [{ type: "function", name: "exec_command", parameters: {} }];
      const input = [
        { type: "additional_tools", tools: [
          { type: "namespace", name: "functions", tools: [{ type: "custom", name: "exec" }, { type: "function", name: "wait" }] },
          { type: "custom", name: "orphan_custom" },
          { type: "namespace", name: "only_custom", tools: [{ type: "custom", name: "gone" }] }
        ] },
        { type: "message", role: "developer", content: [{ type: "input_text", text: "prior instructions" }] },
        { type: "message", role: "user", content: "continue" }
      ];
      expect((await f.post("responses", { model: "gpt-6.3-astra", tools, input })).statusCode).toBe(200);
      expect((await f.post("responses", { model: "gpt-6.3-astra", tools: [...tools, { type: "custom", name: "exec" }], input })).statusCode).toBe(200);
      expect((await f.post("responses", { model: "gpt-6.3-astra", tools, input: input.slice(2) })).statusCode).toBe(200);
      const sent = f.calls.filter((call) => call.url.endsWith("/responses")).map((call) => call.body as { input: Array<Record<string, unknown>> });
      expect(sent[0]?.input).toEqual([
        { type: "additional_tools", tools: [{ type: "namespace", name: "functions", tools: [{ type: "function", name: "wait" }] }] },
        input[1],
        { type: "message", role: "developer", content: [{ type: "input_text", text: "The following custom tools from an earlier provider are unavailable in this session: exec, orphan_custom, gone. Use the currently declared tools instead." }] },
        input[2]
      ]);
      expect(sent[1]?.input[0]).toEqual({ type: "additional_tools", tools: [{ type: "namespace", name: "functions", tools: [{ type: "custom", name: "exec" }, { type: "function", name: "wait" }] }] });
      expect(sent[2]?.input).toEqual(input.slice(2));
    } finally { await f.server.app.close(); await f.admin.close(); }
  });

  it("retries a stream Azure fails on a ChatGPT subagent message's encrypted content, without that part", async () => {
    const encrypted = (body: unknown) => JSON.stringify(body).includes("gAAAA-chatgpt");
    const upstream = (_key: string, url: string, body: unknown) => url.includes("/deployments") ? json({ data: [{ id: "gpt-5-mini" }] })
      : url.endsWith("/models") ? json({ data: [] })
      : new Response(encrypted(body)
        ? 'data: {"type":"response.created"}\n\ndata: {"type":"error","error":{"code":null,"message":"Encrypted function output content could not be decrypted or decoded."}}\n\n'
        : 'data: {"type":"response.completed","response":{"output_text":"OK"}}\n\n', { status: 200, headers: { "content-type": "text/event-stream" } });
    const f = await setup(upstream, "azure", undefined, undefined, { creditSpent: async () => 0 });
    try {
      await f.add(`space-oll4-aoai:${"k".repeat(84)}`);
      const subagent = { type: "agent_message", author: "/root/review", content: [{ type: "input_text", text: "done" }, { type: "encrypted_content", encrypted_content: "gAAAA-chatgpt" }] };
      const answer = await f.post("responses", { model: "gpt-5-mini", stream: true, input: [{ type: "message", role: "user", content: "hi" }, subagent] },
        { "user-agent": "codex_cli_rs/0.177.3" });
      expect(answer.body).toContain("response.completed");
      const sent = f.calls.filter((call) => call.url.endsWith("/responses")).map((call) => (call.body as { input: Array<{ content?: unknown[] }> }).input);
      expect(sent.map((input) => input[1]?.content?.length)).toEqual([2, 1]);
    } finally { await f.server.app.close(); await f.admin.close(); }
  });

  it("lists Azure deployments for Nous only within its account, provider, model and credit scope", async () => {
    let spent = 0;
    let requests = 0;
    const f = await setup((_key, url) => {
      if (url.endsWith("/responses")) return ++requests === 1
        ? json({ error: { code: "DeploymentNotFound" } }, 404) : json({ output_text: "OK" });
      if (!url.includes("/deployments")) return json({ data: [] });
      return json({ data: url.includes("azure-no-sol") ? [{ id: "gpt-6.2-astra" }] : [{ id: "gpt-6.2-sol" }, { id: "gpt-6.2-astra" }] });
    }, "azure", undefined, () => Date.parse("2026-12-10T00:00:00Z"), { creditSpent: async () => spent, azureCodexCapabilities:async()=>new Map([["gpt-6.2-sol",{model:"gpt-6.2-sol",efforts:["high","xhigh"]}]]) });
    const catalog = (token?: string) => f.server.app.inject({ method: "POST", url: "/__space-gateway/admin/nous-models/azure", remoteAddress: "127.0.0.1",
      headers: token ? { "x-space-internal-token": token } : {} });
    try {
      await f.add(`azure-outside-scope:${"a".repeat(84)}`);
      const account = (await f.add(`azure-nous-scope:${"b".repeat(84)}`)).json().account;
      const withoutSol = (await f.add(`azure-no-sol:${"c".repeat(84)}`)).json().account;
      const keyId = `gw_key:${"b".repeat(32)}`;
      const { plainKey, keyHash, keyPrefix } = generateGatewayApiKey();
      await f.repository.createApiKey({ keyId, name: "nous-free-pools", keyHash, keyPrefix, trafficClass: "BACKGROUND", allowedModels: ["gpt-6.2-sol"],
        allowedProviders: ["azure"], enforcedModel: null, allowedReasoningEfforts: [], enforcedReasoningEffort: null,
        accountIds: [account.id], compressionOverride: null, limits: [], expiresAt: null, createdBy: null });
      expect((await catalog()).statusCode).toBe(403);
      const available = await catalog("internal");
      expect(available.statusCode).toBe(200);
      expect(available.json().models).toEqual([expect.objectContaining({ slug: "gpt-6.2-sol", supported_reasoning_levels: expect.arrayContaining([{ effort: "xhigh", description: "xhigh" }]) })]);
      expect(f.calls.at(-1)!.url).toContain("azure-nous-scope.openai.azure.com");
      await f.repository.updateApiKey(keyId, { accountIds: [withoutSol.id] });
      expect((await catalog("internal")).json()).toEqual({ models: [] });
      await f.repository.updateApiKey(keyId, { accountIds: [withoutSol.id, account.id] });
      expect((await catalog("internal")).json().models[0].slug).toBe("gpt-6.2-sol");
      const response = await f.post("responses", { model: "gpt-6.2-sol", input: "hi" }, { authorization: `Bearer ${plainKey}` });
      expect(response.statusCode).toBe(200);
      expect(f.calls.slice(-2).map(({ url }) => new URL(url).hostname).sort()).toEqual(["azure-no-sol.openai.azure.com", "azure-nous-scope.openai.azure.com"]);
      await f.repository.updateApiKey(keyId, { allowedProviders: ["zai"] });
      expect((await catalog("internal")).statusCode).toBe(403);
      await f.repository.updateApiKey(keyId, { allowedProviders: ["azure"], accountIds: ["gw_account:" + "c".repeat(32)] });
      expect((await catalog("internal")).statusCode).toBe(503);
      await f.repository.updateApiKey(keyId, { accountIds: [account.id] });
      spent = 2700;
      expect((await catalog("internal")).json().error.code).toBe("credit_spent");
      await f.repository.updateApiKey(keyId, { accountIds: [] });
      expect((await catalog("internal")).statusCode).toBe(403);
    } finally { await f.server.app.close(); await f.admin.close(); }
  });

  it("keeps Codex on Global for both an HTTP 429 and an opening stream rate limit", async () => {
    const error = { code: "rate_limit_exceeded", message: "Token rate limit exceeded." };
    const f = await setup((_key, url, body) => {
      if (url.endsWith("/models")) return json({ data: [] });
      const { model, stream } = body as { model: string; stream: boolean };
      if (model.endsWith("-eu")) return json(completion("Unexpected EU success"));
      if (!stream) return new Response(JSON.stringify({ error }), { status: 429, headers: { "retry-after": "12" } });
      const events = [{ type: "response.created" }, { type: "response.failed", response: { error } }];
      return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(""),
        { headers: { "content-type": "text/event-stream", "retry-after-ms": "1500" } });
    }, "azure", undefined, undefined, { creditSpent: async () => 0 });
    try {
      await f.add(`space-oll4-aoai:${"k".repeat(84)}`);
      for (const model of ["gpt-6.2-astra", "gpt-6.1-terra", "gpt-6-luna"]) {
        for (const stream of [true, false]) {
          const start = f.calls.length;
          const response = await f.post("responses", { model, input: "Hi", stream }, { "user-agent": "codex_cli_rs/0.177.4" });
          expect(f.calls.slice(start).map(call => (call.body as { model: string }).model)).toEqual([model]);
          expect([response.statusCode, response.json().error.code]).toEqual([429, error.code]);
          expect(response.headers[stream ? "retry-after-ms" : "retry-after"]).toBe(stream ? "1500" : "12");
        }
      }
      await f.logs.flush();
      const [account] = await f.repository.listAccounts();
      const logs = await f.repository.listRequestLogs({ limit: 6 });
      expect(logs).toHaveLength(6);
      expect(logs.every(row => !row.model.endsWith("-eu") && row.errorCode === "http_429" && row.accountId === account?.id)).toBe(true);
      expect(account?.status).toBe("ACTIVE");
    } finally { await f.server.app.close(); await f.admin.close(); }
  });

  it("rejects an explicit or key-enforced EU deployment without contacting Azure", async () => {
    const f = await setup(() => json({ data: [] }), "azure", undefined, undefined, { creditSpent: async () => 0 });
    try {
      await f.add(`space-oll4-aoai:${"k".repeat(84)}`);
      const start = f.calls.length;
      const explicit = await f.post("responses", { model: "gpt-6.2-astra-eu", input: "Hi" });
      expect([explicit.statusCode, explicit.json().error.code]).toEqual([403, "model_not_allowed"]);
      await f.repository.updateApiKey(`gw_key:${"f".repeat(32)}`, { enforcedModel: "gpt-6.2-sol-eu" });
      const enforced = await f.chat({ model: "gpt-6.2-sol", messages: [] });
      expect([enforced.statusCode, enforced.json().error.code]).toEqual([403, "model_not_allowed"]);
      expect(f.calls).toHaveLength(start);
    } finally { await f.server.app.close(); await f.admin.close(); }
  });

  it("prices unbundled direct Azure deployments from the LiteLLM Azure metadata feed (20/12)", async () => {
    const model = "gpt-9.9-astra";
    const f = await setup((_key, url) => {
      if (url === AZURE_METADATA_URL) {
        return json({
          [`azure/${model}`]: {
            litellm_provider: "azure",
            supported_endpoints: ["/v1/chat/completions", "/v1/responses"],
            input_cost_per_token: 8e-6,
            cache_read_input_token_cost: 4e-7,
            output_cost_per_token: 4e-5
          }
        });
      }
      return json({ id: "resp_1", model, status: "completed", output: [], usage: { input_tokens: 100_000, input_tokens_details: { cached_tokens: 80_000 }, output_tokens: 1_000 } });
    }, "azure", undefined, undefined, { creditSpent: async () => 0 });
    try {
      await f.add(`space-pir-aoai:${"k".repeat(84)}`);
      expect((await f.post("responses", { model, input: "Hi" })).statusCode).toBe(200);
      await f.logs.flush();
      const [row] = await f.repository.listRequestLogs({ limit: 1 });
      // 20K × $8 + 80K × $0.40 + 1K × $40 per 1M = $0.16 + $0.032 + $0.04 = $0.232.
      expect(row?.costUsd).toBeCloseTo(0.232, 9);
      const metadataCalls = f.calls.filter(call => call.url === AZURE_METADATA_URL).length;
      expect(metadataCalls).toBe(1);
    } finally { await f.server.app.close(); await f.admin.close(); }
  });

  it("separates the Azure response model from its deployment and correlates only the pane's Codex thread", async () => {
    const model = "gpt-6.2-astra";
    const headers = { "user-agent": "codex-cli/0.178.0", "x-space-project": "pane:test", session_id: "test-thread" };
    const f = await setup((_key, url, body) => {
      if (url.endsWith("/models")) return json({ data: [] });
      if ((body as {stream?: boolean}).stream) return new Response(
        'data: {"type":"response.created","response":{"model":"astra-snapshot"}}\n\ndata: {"type":"response.completed","response":{}}\n\n',
        { headers: { "content-type": "text/event-stream" } });
      return json({ model: "astra-json" });
    }, "azure", undefined, undefined, { creditSpent: async () => 0 });
    const log = vi.spyOn(f.logs, "add");
    try {
      await f.add(`space-oll4-aoai:${"k".repeat(84)}`);
      const codexThreadHash = createHash("sha256").update(JSON.stringify(["pane:test", "test-thread"])).digest("hex");
      for (const stream of [true, false]) {
        const result = await f.post("responses", { model, input: "Hi", stream }, headers);
        expect(result.statusCode).toBe(200);
        expect(log).toHaveBeenLastCalledWith(expect.objectContaining({ model, codexThreadHash, azureResponseModel: stream ? "astra-snapshot" : "astra-json" }));
      }
      await f.post("responses", { model, input: "Hi" });
      expect(log).toHaveBeenLastCalledWith(expect.objectContaining({ codexThreadHash: null }));
    } finally { await f.server.app.close(); await f.admin.close(); }
  });

  it("binds only a completed Azure Responses tool call to the exact Codex thread, with no arguments or raw call IDs", async () => {
    const model = "gpt-6.2-astra", apim = "00000000-0000-4000-8000-000000000001";
    const headers = { "user-agent": "codex-cli/0.178.0", "x-space-project": "pane:test", session_id: "test-thread" };
    const hash = (...parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
    const thread = hash(headers["x-space-project"], headers.session_id);
    const item = { type: "function_call", call_id: "call_A", name: "tool-name", arguments: "private-arguments" };
    const output = [item, { type: "custom_tool_call", call_id: "call_B" }, { type: "message", call_id: "call_not_a_tool" }];
    const response = { id: "resp_test", status: "completed", model: "snapshot", output };
    const created = { type: "response.created", response: { id: response.id, model: "opening" } };
    const done = { type: "response.output_item.done", item };
    const completed = { type: "response.completed", response };
    let events: unknown[] = [created, done, completed];
    let requestId = apim, redirected = false;
    const f = await setup((_key, url, body) => {
      if (url.endsWith("/models")) return json({ data: [] });
      const result = (body as { stream?: boolean }).stream
        ? new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } })
        : json(response);
      result.headers.set("apim-request-id", requestId);
      result.headers.set("x-request-id", apim);
      return Object.defineProperties(result, { url: { value: url }, redirected: { value: redirected } });
    }, "azure", undefined, undefined, { creditSpent: async () => 0 });
    const log = vi.spyOn(f.logs, "add");
    const ask = async (stream = true) => {
      const result = await f.post("responses", { model, input: "private-input", stream }, headers);
      expect(result.statusCode).toBe(200);
      return log.mock.calls.at(-1)![0];
    };
    try {
      await f.add(`space-oll4-aoai:${"k".repeat(84)}`);
      for (const stream of [true, false]) {
        const row = await ask(stream);
        expect(row).toMatchObject({ model, codexThreadHash: thread, azureResponseModel: "snapshot", azureResourceName: "space-oll4-aoai",
          upstreamRequestId: apim, azureToolCallHashes: [hash(thread, "call_A"), hash(thread, "call_B")] });
        expect(JSON.stringify(row)).not.toMatch(/private-|tool-name|call_A|call_B|test-thread/);
      }
      requestId = "not-an-apim-id";
      events = [created, done, { type: "response.completed", response: { id: response.id } }];
      expect(await ask()).toMatchObject({ azureToolCallHashes: [hash(thread, "call_A")], azureResponseModel: null, upstreamRequestId: null });
      for (const tail of [[], [{ type: "response.incomplete" }], [{ type: "response.failed" }, completed], [completed, completed],
        [{ ...completed, response: { ...response, id: "resp_other" } }], [{ ...completed, response: { ...response, output: [] } }]]) {
        events = [created, done, ...tail];
        expect(await ask()).not.toHaveProperty("azureToolCallHashes");
      }
      redirected = true;
      expect(await ask(false)).not.toHaveProperty("azureToolCallHashes");
    } finally { await f.server.app.close(); await f.admin.close(); }
  });

  it("keeps OpenCode Sol on Global, trying each Sol generation only on an opening rate limit", async () => {
    const primary = "gpt-6.2-sol";
    const sol = [primary, "gpt-6.1-sol", "gpt-6-sol", "gpt-5.6-sol"];
    const agent = { "user-agent": "opencode/2.5.0" };
    const error = { code: "rate_limit_exceeded", message: "Token rate limit exceeded." };
    const created = { type: "response.created" };
    const failed = { type: "response.failed", response: { error } };
    const text = { type: "response.output_text.delta", delta: "rate_limit_exceeded" };
    const sse = (...events: object[]) => new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
      { headers: { "content-type": "text/event-stream" } });
    let serving = sol[3];
    let partial = false;
    let missing = false;
    const f = await setup((_key, url, body) => {
      if (url.endsWith("/models")) return json({ data: [] });
      const { model } = body as { model: string };
      if (partial) return sse(created, text, failed);
      if (model === serving || model.endsWith("-eu")) return sse(created, text, { type: "response.completed" });
      if (missing && model === sol[1]) return json({ error: { code: "DeploymentNotFound" } }, 404);
      if (model === primary) return sse(created, { type: "response.in_progress" }, failed);
      return new Response(JSON.stringify({ error }), { status: 429, headers: { "retry-after": "12" } });
    }, "azure", undefined, undefined, { creditSpent: async () => 0 });
    try {
      await f.add(`space-oll4-aoai:${"k".repeat(84)}`);
      const ask = { model: primary, input: "Hi", stream: true, reasoning: { effort: "high" } };
      const modelsSince = (start: number) => f.calls.slice(start).map(({ body }) => (body as { model: string }).model);
      let start = f.calls.length;
      const moved = await f.post("responses", ask, agent);
      expect(modelsSince(start)).toEqual(sol);
      expect(f.calls.at(-1)!.body).toEqual({ ...ask, model: sol[3] });
      expect([moved.statusCode, moved.headers["x-space-model"]]).toEqual([200, sol[3]]);
      expect(moved.body).toContain("response.output_text.delta");
      expect(moved.body).not.toContain("response.failed");

      serving = undefined;
      missing = true;
      start = f.calls.length;
      const refused = await f.post("responses", ask, agent);
      expect(modelsSince(start)).toEqual(sol);
      expect([refused.statusCode, refused.json().error.code, refused.headers["retry-after"]]).toEqual([429, "rate_limit_exceeded", "12"]);
      expect((await f.repository.listAccounts())[0]?.status).toBe("ACTIVE");

      start = f.calls.length;
      await f.post("responses", ask);
      expect(modelsSince(start)).toEqual([primary]);

      start = f.calls.length;
      partial = true;
      const started = await f.post("responses", ask, agent);
      expect(modelsSince(start)).toEqual([primary]);
      expect(started.body).toContain("response.failed");
      expect(started.headers["x-space-model"]).toBe(primary);

      partial = false;
      start = f.calls.length;
      expect((await f.post("responses", { ...ask, previous_response_id: "resp_saved" }, agent)).statusCode).toBe(429);
      expect(modelsSince(start)).toEqual([primary]);

      const keyId = `gw_key:${"f".repeat(32)}`;
      await f.repository.updateApiKey(keyId, { allowedModels: [primary, sol[2]!] });
      start = f.calls.length;
      expect((await f.post("responses", ask, agent)).statusCode).toBe(429);
      expect(modelsSince(start)).toEqual([primary, sol[2]]);
      await f.repository.updateApiKey(keyId, { enforcedModel: primary });
      start = f.calls.length;
      expect((await f.post("responses", ask, agent)).statusCode).toBe(429);
      expect(modelsSince(start)).toEqual([primary]);
    } finally { await f.server.app.close(); await f.admin.close(); }
  });

  it("sends Azure chat with tools through /responses and drops effort 'none' (gpt-6.2-astra/-sol refuse both on chat/completions, 10/12)", async () => {
    const called = { type: "function_call", call_id: "call_1", name: "read", arguments: "{\"path\":\"/etc/hostname\"}" };
    const done = { id: "resp_1", model: "gpt-6.2-sol", status: "completed", output: [called], usage: { input_tokens: 9, output_tokens: 4 } };
    const sse = [{ type: "response.created", response: { id: "resp_1" } }, { type: "response.output_item.added", output_index: 0, item: { ...called, arguments: "" } },
      { type: "response.function_call_arguments.delta", output_index: 0, delta: called.arguments }, { type: "response.completed", response: done }]
      .map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
    const upstream = (_key: string, url: string, body: unknown) => url.includes("/deployments") ? json({ data: [] }) : url.endsWith("/models") ? json({ data: [] })
      : !url.endsWith("/responses") ? json(completion("OK"))
      : (body as { stream?: boolean }).stream ? new Response(sse, { headers: { "content-type": "text/event-stream" } }) : json(done);
    const azure = await setup(upstream, "azure", undefined, undefined, { creditSpent: async () => 0 });
    try {
      await azure.add(`space-oll4-aoai:${"k".repeat(84)}`);
      const tools = [{ type: "function", function: { name: "read", parameters: { type: "object", properties: {} } } }];
      const messages = [{ role: "system", content: "Be brief." }, { role: "user", content: "Read /etc/hostname" }];
      const agent = { "user-agent": "opencode/2.2.6" };
      const plain = await azure.chat({ model: "gpt-6.2-astra", tools, messages, reasoning_effort: "high" }, "azure", agent);
      expect(azure.calls.at(-1)!.url).toMatch(/\/openai\/v1\/responses$/);
      expect(azure.calls.at(-1)!.body).toMatchObject({ model: "gpt-6.2-astra", instructions: "Be brief.", reasoning: { effort: "high" }, stream: false, tools: [{ type: "function", name: "read" }] });
      expect(plain.json().choices[0]).toMatchObject({ finish_reason: "tool_calls", message: { tool_calls: [{ id: "call_1", function: { name: "read", arguments: called.arguments } }] } });
      const streamed = await azure.chat({ model: "gpt-6.2-sol", tools, messages, stream: true, stream_options: { include_usage: true } }, "azure", agent);
      expect(streamed.body).toContain("\"tool_calls\":[{\"index\":0,\"id\":\"call_1\"");
      expect(streamed.body).toContain("\"finish_reason\":\"tool_calls\"");
      expect(streamed.body).toContain("\"prompt_tokens\":9");
      expect(streamed.body.trim().endsWith("data: [DONE]")).toBe(true);
      // No tools: chat/completions as sent, but without the effort 'none' both models refuse.
      expect((await azure.chat({ model: "gpt-6.2-sol", messages, reasoning_effort: "none" }, "azure", agent)).json().choices[0].message.content).toBe("OK");
      expect(azure.calls.at(-1)!.url).toMatch(/\/chat\/completions$/);
      expect(azure.calls.at(-1)!.body).not.toHaveProperty("reasoning_effort");
      await azure.chat({ model: "gpt-6.2-astra", messages, reasoning_effort: "low" }, "azure", agent);
      expect(azure.calls.at(-1)!.body).toMatchObject({ reasoning_effort: "low" });
    } finally { await azure.server.app.close(); await azure.admin.close(); }
  });

  it("runs Mistral's free tier for background, non-code work only, one upstream request a second (goal 6af25723, 7/12)", async () => {
    const ask = { model: "ministral-14b-2512", messages: [{ role: "user", content: "Summarize" }] };
    const background = await setup(() => json(completion("OK")), "mistral", undefined, undefined, { trafficClass: "BACKGROUND" });
    try {
      await background.add("M".repeat(32));
      const calls = background.calls.length;
      expect((await background.chat(ask, "mistral", { "user-agent": "opencode/2.2.6" })).json().error.code).toBe("client_not_allowed");
      expect(background.calls.length).toBe(calls);
      const started = Date.now();
      const both = await Promise.all([background.chat(ask), background.chat(ask)]);
      expect(both.map((reply) => reply.statusCode)).toEqual([200, 200]);
      expect(Date.now() - started).toBeGreaterThanOrEqual(950);
    } finally { await background.server.app.close(); await background.admin.close(); }
    const interactive = await setup(() => json(completion("OK")), "mistral");
    try {
      await interactive.add("M".repeat(32));
      expect((await interactive.chat(ask)).json().error.code).toBe("key_not_allowed");
    } finally { await interactive.server.app.close(); await interactive.admin.close(); }
  });

  it("sends Claude on Bedrock only inside a recorded credit: Mantle's URL and x-api-key, fixed models, list price +10% logged, 402 without credit, past its day or at 90%, never for Claude Code (7/11)", async () => {
    const message = { id: "msg_1", type: "message", role: "assistant", content: [{ type: "text", text: "OK" }], usage: { input_tokens: 100, output_tokens: 50 } };
    // The key check sends no messages: Bedrock's 400 proves the key.
    const upstream = (_key: string, _url: string, body: unknown) => ((body as { messages: unknown[] }).messages.length ? json(message) : json({ message: "messages: required" }, 400));
    const key = `us-west-2:${"b".repeat(60)}`;
    expect(bedrockKeyFrom("b".repeat(60))).toBe(`us-east-1:${"b".repeat(60)}`);
    expect(bedrockKeyFrom(`  us-east-1 :  ${"b".repeat(60)}  `)).toBe(`us-east-1:${"b".repeat(60)}`);
    expect(bedrockKeyFrom(`https://bedrock-mantle.eu-central-1.api.aws=${"b".repeat(60)}`)).toBe(`eu-central-1:${"b".repeat(60)}`);
    const ask = { model: "claude-opus-5-5", max_tokens: 64, messages: [{ role: "user", content: "Hi" }] };
    // No credit in grants: nothing is sent.
    const unrecorded = await setup(upstream, "bedrock", undefined, undefined, { grants: {}, creditSpent: async () => 0 });
    try {
      await unrecorded.add(key);
      const calls = unrecorded.calls.length;
      const refused = await unrecorded.post("messages", ask);
      expect([refused.statusCode, refused.json().error.code, unrecorded.calls.length]).toEqual([402, "credit_not_recorded", calls]);
    } finally { await unrecorded.server.app.close(); await unrecorded.admin.close(); }
    // Default setup uses GATEWAY_FREE_GRANTS.BEDROCK ($10k AWS grant, valid 24 months).
    const defaultGrant = await setup(upstream, "bedrock", undefined, () => Date.parse("2026-11-20T12:00:00Z"), { creditSpent: async () => 0 });
    try {
      await defaultGrant.add(key);
      const res = await defaultGrant.post("messages", ask);
      expect(res.statusCode).toBe(200);
    } finally { await defaultGrant.server.app.close(); await defaultGrant.admin.close(); }
    let spent = 0;
    let spentToday = 0;
    let today = Date.parse("2026-11-07T12:00:00Z");
    const f = await setup(upstream, "bedrock", undefined, () => today,
      { grants: { BEDROCK: { amount: 100, unit: "usd", since: "2026-11-01", validUntil: "2027-11-01", note: "test" } },
        creditSpent: async (_provider, since) => (since === "2026-11-01" ? spent : spentToday) });
    try {
      expect((await f.add(key)).json().status).toBe("CONNECTED");
      // Opus/Sonnet 4.6 and Haiku 4.5 serve today, Opus/Sonnet 5.5 while AWS lets them (engproj:7SpGOg4SqEsu).
      expect((await f.models()).json().data.map((model: { id: string }) => model.id)).toEqual([...BEDROCK_MODELS]);
      expect((await f.post("messages", ask)).statusCode).toBe(200);
      const sent = f.calls.at(-1)!;
      expect([sent.url, sent.headers.get("x-api-key"), sent.headers.get("anthropic-version"), sent.headers.get("authorization"), (sent.body as { model: string }).model])
        .toEqual(["https://bedrock-runtime.us-west-2.amazonaws.com/anthropic/v1/messages", "b".repeat(60), "2023-06-01", null, "global.anthropic.claude-opus-5-5"]);
      await f.logs.flush();
      const [row] = await f.repository.listRequestLogs({ limit: 5 });
      expect([row!.provider, row!.inputTokens, row!.outputTokens]).toEqual(["BEDROCK", 100, 50]);
      expect(row!.costUsd).toBeCloseTo((100 * 4 + 50 * 20) / 1e6 * 1.1, 9);
      const calls = f.calls.length;
      const codes = async (payload: Record<string, unknown>, path = "messages") => { const answer = await f.post(path, payload); return [answer.statusCode, answer.json().error.code]; };
      expect(await codes({ ...ask, messages: [] }, "chat/completions")).toEqual([404, "unknown_route"]);
      expect(await codes({ ...ask, model: "claude-opus-5-5-20261101" })).toEqual([400, "model_not_listed"]);
      expect(await codes({ ...ask, model: "claude-haiku-5-5" })).toEqual([400, "model_not_listed"]);
      expect(await codes({ ...ask, speed: "fast" })).toEqual([400, "model_not_listed"]);
      // Never for Claude Code (operator 7/11): it runs on the subscriptions alone.
      const fromClaudeCode = await f.post("messages", ask, { "user-agent": "claude-cli/2.1.319 (external, cli)" });
      expect([fromClaudeCode.statusCode, fromClaudeCode.json().error.code]).toEqual([403, "client_not_allowed"]);
      // Operator YES 8/12: the daily cap ($150 default) stops at 90% too; spentToday is what creditSpent returns for today's date.
      spentToday = 135;
      expect(await codes(ask)).toEqual([402, "daily_cap_reached"]);
      await f.repository.updateSettings({ bedrockDailyCapUsd: 200 });
      expect((await f.post("messages", ask)).statusCode).toBe(200);
      spentToday = 0;
      spent = 90;
      expect(await codes(ask)).toEqual([402, "credit_spent"]);
      spent = 0;
      today = Date.parse("2027-11-02T00:00:00Z");
      expect(await codes(ask)).toEqual([402, "credit_expired"]);
      expect(f.calls.length).toBe(calls + 1);
    } finally { await f.server.app.close(); await f.admin.close(); }
  });

  it("runs a 5.5 model Bedrock refuses on its 4.6 fallback with the same key, priced as 4.6, and never takes the key out for a model's 403 (engproj:7SpGOg4SqEsu)", async () => {
    // A past clock: the hold expires before the next test runs on the real one.
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2020-01-01T00:00:00Z"));
    const message = { id: "msg_1", type: "message", role: "assistant", content: [{ type: "text", text: "OK" }], usage: { input_tokens: 100, output_tokens: 50 } };
    let keyRefused = false;
    const f = await setup((_key, _url, body) => {
      const { model, messages } = body as { model: string; messages: unknown[] };
      if (keyRefused) return json({ message: "The security token included in the request is invalid." }, 403);
      if (!messages.length) return json({ message: "messages: required" }, 400);
      return model.includes("5-5") ? json({ message: "This model is not available for this account." }, 403) : json(message);
    }, "bedrock", undefined, undefined, { creditSpent: async () => 0 });
    try {
      expect((await f.add(`us-east-1:${"b".repeat(60)}`)).json().status).toBe("CONNECTED");
      expect((f.calls.at(-1)!.body as { model: string }).model).toBe("global.anthropic.claude-haiku-4-5-20251001-v1:0");
      const ask = { model: "claude-opus-5-5", max_tokens: 64, messages: [{ role: "user", content: "Hi" }] };
      const sentModels = (from: number) => f.calls.slice(from).map((call) => (call.body as { model: string }).model);
      let from = f.calls.length;
      expect((await f.post("messages", ask)).statusCode).toBe(200);
      // The 403 is the model's because the key passes its own check (the Haiku call) in between.
      expect(sentModels(from)).toEqual(["global.anthropic.claude-opus-5-5", "global.anthropic.claude-haiku-4-5-20251001-v1:0", "global.anthropic.claude-opus-4-6-v1"]);
      from = f.calls.length;
      expect((await f.post("messages", ask)).statusCode).toBe(200);
      expect((await f.post("messages", { ...ask, model: "claude-sonnet-4-6" })).statusCode).toBe(200);
      expect(sentModels(from)).toEqual(["global.anthropic.claude-opus-4-6-v1", "global.anthropic.claude-sonnet-4-6"]);
      expect((await f.repository.listAccounts()).find((account) => account.provider === "BEDROCK")!.status).toBe("ACTIVE");
      await f.logs.flush();
      const rows = await f.repository.listRequestLogs({ limit: 5 });
      const opus = rows.find((row) => row.model === "claude-opus-4-6")!;
      expect(opus.costUsd).toBeCloseTo((100 * 5 + 50 * 25) / 1e6 * 1.1, 9);
      // A 403 about the key still takes it out.
      keyRefused = true;
      expect((await f.post("messages", { ...ask, model: "claude-haiku-4-5" })).statusCode).toBe(403);
      expect((await f.repository.listAccounts()).find((account) => account.provider === "BEDROCK")!.status).toBe("REAUTH_REQUIRED");
    } finally { clock.mockRestore(); await f.server.app.close(); await f.admin.close(); }
  });

  it("retries both concurrent Bedrock 5.5 model refusals on 4.6 and does not retry a refused fallback", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2019-01-01T00:00:00Z"));
    let unblock!: () => void;
    const release = new Promise<void>((resolve) => { unblock = resolve; });
    let probes = 0, fallbacks = 0, denyFallback = false;
    const f = await setup(async (_key, _url, body) => {
      const { model, messages } = body as { model: string; messages: unknown[] };
      if (!messages.length) return json({ message: "messages: required" }, 400);
      if (model === "global.anthropic.claude-sonnet-5-5") {
        if (++probes === 2) unblock();
        await release;
      } else if (model === "global.anthropic.claude-sonnet-4-6") {
        fallbacks++;
        if (!denyFallback) return json({ type: "message", content: [{ type: "text", text: "OK" }], usage: { input_tokens: 1, output_tokens: 1 } });
      }
      return json({ message: "This model is not available for this account." }, 403);
    }, "bedrock", undefined, undefined, { creditSpent: async () => 0 });
    try {
      await f.add(`us-east-1:${"b".repeat(60)}`);
      const ask = () => f.post("messages", { model: "claude-sonnet-5-5", max_tokens: 64, messages: [{ role: "user", content: "Hi" }] });
      expect((await Promise.all([ask(), ask()])).map((reply) => reply.statusCode)).toEqual([200, 200]);
      expect([probes, fallbacks]).toEqual([2, 2]);
      denyFallback = true;
      expect((await ask()).statusCode).toBe(403);
      expect([probes, fallbacks]).toEqual([2, 3]);
      expect((await f.repository.listAccounts()).find((account) => account.provider === "BEDROCK")!.status).toBe("ACTIVE");
    } finally { unblock(); clock.mockRestore(); await f.server.app.close(); await f.admin.close(); }
  });

  it("takes Claude Code as the Claude route's reserve only while Bedrock is on, keyed and under its caps; Haiku and Sonnet on Sonnet, the rest on Opus (operator YES 8/12)", async () => {
    const message = { id: "msg_1", type: "message", role: "assistant", content: [{ type: "text", text: "OK" }], usage: { input_tokens: 10, output_tokens: 5 } };
    let spentToday = 0;
    const f = await setup((_key, _url, body) => ((body as { messages: unknown[] }).messages.length ? json(message) : json({ message: "messages: required" }, 400)), "bedrock",
      undefined, () => Date.parse("2026-12-08T12:00:00Z"), { creditSpent: async (_provider, since) => (since === "2026-12-08" ? spentToday : 0) });
    const claudeCode = { "user-agent": "claude-cli/2.1.319 (external, cli)" };
    try {
      // No key yet, and the route is off by default: the Claude route answers.
      expect((await f.post("messages", {}, claudeCode)).statusCode).toBe(403);
      await f.add(`us-east-1:${"b".repeat(60)}`);
      const send = (model: string, extra: Record<string, unknown> = {}) => f.server.app.inject({ method: "POST", url: "/test/claude-overflow",
        headers: { authorization: f.authorization, ...claudeCode }, payload: { model, max_tokens: 64, messages: [{ role: "user", content: "Hi" }], ...extra } });
      expect((await send("claude-opus-5-5")).statusCode).toBe(418);
      const order = (await f.repository.getSettings()).providerOrder.map((entry) => ({ ...entry, enabled: entry.enabled || entry.route === "BEDROCK" }));
      await f.repository.updateSettings({ providerOrder: order });
      for (const [asked, sent] of [["claude-opus-5-5", "claude-opus-5-5"], ["claude-fable-5-1", "claude-opus-5-5"], ["claude-sonnet-5-5", "claude-sonnet-5-5"], ["claude-haiku-5-5", "claude-sonnet-5-5"]]) {
        expect((await send(asked!, { speed: "fast" })).statusCode).toBe(200);
        expect((f.calls.at(-1)!.body as { model: string; speed?: string })).toMatchObject({ model: `global.anthropic.${sent}` });
        expect((f.calls.at(-1)!.body as { speed?: string }).speed).toBeUndefined();
      }
      // A key scoped without bedrock (Nous Cloud customers) never reaches the reserve (security review 5d8b2ba868).
      const scoped = (scope: string) => f.server.app.inject({ method: "POST", url: "/test/claude-overflow", headers: { authorization: f.authorization, ...claudeCode, "x-test-scope": scope },
        payload: { model: "claude-opus-5-5", max_tokens: 64, messages: [{ role: "user", content: "Hi" }] } });
      expect((await scoped("claude,codex")).statusCode).toBe(418);
      expect((await scoped("claude,bedrock")).statusCode).toBe(200);
      // Bedrock refusing an overflow rests that key and project's reserve (10/12: 7,017 Bedrock 400s in 20 min from one pane); another project still overflows.
      expect((await send("claude-opus-5-5", { messages: [] })).statusCode).toBe(400);
      const sent = f.calls.length;
      expect((await send("claude-opus-5-5")).statusCode).toBe(418);
      expect(f.calls.length).toBe(sent);
      expect((await f.server.app.inject({ method: "POST", url: "/test/claude-overflow", headers: { authorization: f.authorization, ...claudeCode, "x-space-project": "pane:other" },
        payload: { model: "claude-opus-5-5", max_tokens: 64, messages: [{ role: "user", content: "Hi" }] } })).statusCode).toBe(200);
      spentToday = 135;
      expect((await send("claude-opus-5-5")).statusCode).toBe(418);
    } finally { await f.server.app.close(); await f.admin.close(); }
  });

  it("calls Claude on Vertex with a token signed from the service-account key: rawPredict and streamRawPredict, Vertex's body, the streamed usage priced (7/11)", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const account = (email: string) => JSON.stringify({ type: "service_account", project_id: "space-oll4-test", private_key_id: "1", client_email: email,
      private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(), client_id: "1" });
    expect(vertexKeyFrom('{"type":"authorized_user"}')).toBeNull();
    const sse = [
      { type: "message_start", message: { id: "msg_2", model: "claude-sonnet-5-5", usage: { input_tokens: 1000, output_tokens: 1 } } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "OK" } },
      { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 100 } },
      { type: "message_stop" }
    ].map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("");
    const token = "oauth2.googleapis.com/token";
    const f = await setup((_key, url, body) => url.endsWith(token) ? json({ access_token: "ya29.test", expires_in: 3600 })
      : url.endsWith(":streamRawPredict") ? new Response(sse, { headers: { "content-type": "text/event-stream" } })
        : (body as { messages: unknown[] }).messages.length ? json({ id: "msg_1", type: "message", content: [], usage: { input_tokens: 10, output_tokens: 1 } })
          : json({ error: { message: "messages: required" } }, 400),
    "vertex", undefined, undefined, { grants: { VERTEX: { amount: 100, unit: "usd", since: "2026-11-01", note: "test" } }, creditSpent: async () => 0 });
    try {
      expect((await f.add(account("claude@space-oll4-test.iam.gserviceaccount.com"))).json().status).toBe("CONNECTED");
      // The JWT is signed with the key and names the service account.
      const [header, claims, signature] = new URLSearchParams(f.calls[0]!.body as string).get("assertion")!.split(".");
      expect(createVerify("RSA-SHA256").update(`${header}.${claims}`).verify(publicKey, signature!, "base64url")).toBe(true);
      expect(JSON.parse(Buffer.from(claims!, "base64url").toString())).toMatchObject({ iss: "claude@space-oll4-test.iam.gserviceaccount.com", aud: `https://${token}` });
      const base = "https://aiplatform.googleapis.com/v1/projects/space-oll4-test/locations/global/publishers/anthropic/models";
      expect(f.calls[1]!.url).toBe(`${base}/claude-haiku-5-5:rawPredict`);
      expect((await f.post("messages", { model: "claude-opus-5-5", max_tokens: 64, messages: [{ role: "user", content: "Hi" }] })).statusCode).toBe(200);
      const sent = f.calls.at(-1)!;
      expect([sent.url, sent.headers.get("authorization"), sent.body]).toEqual([`${base}/claude-opus-5-5:rawPredict`, "Bearer ya29.test",
        { max_tokens: 64, messages: [{ role: "user", content: "Hi" }], anthropic_version: "vertex-2023-10-16" }]);
      const streamed = await f.post("messages", { model: "claude-sonnet-5-5", max_tokens: 64, stream: true, messages: [{ role: "user", content: "Hi" }] });
      expect([streamed.statusCode, streamed.body.includes("message_stop"), f.calls.at(-1)!.url]).toEqual([200, true, `${base}/claude-sonnet-5-5:streamRawPredict`]);
      // One token for the check and both requests.
      expect(f.calls.filter((call) => call.url.endsWith(token))).toHaveLength(1);
      await f.logs.flush();
      const [row] = await f.repository.listRequestLogs({ limit: 5 });
      expect([row!.model, row!.status, row!.inputTokens, row!.outputTokens]).toEqual(["claude-sonnet-5-5", "success", 1000, 100]);
      expect(row!.costUsd).toBeCloseTo((1000 * 2 + 100 * 10) / 1e6 * 1.1, 9);
    } finally { await f.server.app.close(); await f.admin.close(); }
    // Google refuses the token (a deleted key): the key's fault, before any request reaches the model.
    const refusing = (async () => json({ error: "invalid_grant" }, 400)) as unknown as typeof fetch;
    const deleted = vertexKeyFrom(account("deleted@space-oll4-test.iam.gserviceaccount.com"))!;
    await expect(vertexMessages({ apiKey: deleted, body: { model: "claude-opus-5-5" }, streaming: false, headers: {}, fetchImpl: refusing })).rejects.toMatchObject({ status: 401 });
    expect(await checkPoolKey(keyPoolProviders.vertex, deleted, refusing)).toEqual({ ok: false, status: 401 });
  });

  it("sends Z.AI its free models always and its priced paid models only on the startup credit, and runs OVH with no key at all (7/11)", async () => {
    // No usage cost from Z.ai: the gateway prices paid GLM itself.
    let overloaded = false;
    const zaiAnswer = (_key: string, url: string) => url.endsWith("/models") ? json({ data: [{ id: "glm-4.6" }, { id: "glm-9-unpriced" }] })
      : overloaded ? json({ error: { code: "1305", message: "The service may be temporarily overloaded, please try again later" } }, 429)
      : json({ ...completion("OK"), usage: { prompt_tokens: 1_000_000, completion_tokens: 1_000_000 } });
    const ids = (res: { json: () => { data: { id: string }[] } }) => res.json().data.map((model) => model.id);
    let today = Date.parse("2026-12-10T00:00:00Z");
    let spent = 0;
    const cases: Array<[string, Parameters<typeof setup>[4]]> = [["no grant", { grants: {}, creditSpent: async () => 0 }], ["grant", { grants: { ZAI: { amount: 300, unit: "usd", since: "2026-12-06", validUntil: "2027-01-05", note: "test" } }, creditSpent: async () => spent }]];
    for (const [name, extra] of cases) {
      const zai = await setup(zaiAnswer, "zai", undefined, () => today, extra);
      try {
        await zai.add("z".repeat(40));
        const calls = zai.calls.length;
        const paid = await zai.chat({ model: "glm-4.6", messages: [] });
        if (name === "no grant") {
          expect([paid.statusCode, paid.json().error.code, zai.calls.length]).toEqual([402, "credit_not_recorded", calls]);
          expect(ids(await zai.models())).toEqual(["glm-4.5-flash", "glm-4.7-flash", "glm-4.6v-flash"]);
          continue;
        }
        expect(paid.statusCode).toBe(200);
        await zai.logs.flush();
        expect((await zai.repository.listRequestLogs({ limit: 1 }))[0]!.costUsd).toBeCloseTo(0.6 + 2.2, 9);
        expect(ids(await zai.models())).toEqual(["glm-4.5-flash", "glm-4.7-flash", "glm-4.6v-flash", "glm-4.6"]);
        // A paid model without a price is never sent: its spend could not be counted.
        const unpriced = await zai.chat({ model: "glm-9-unpriced", messages: [] });
        expect([unpriced.statusCode, unpriced.json().error.code]).toEqual([403, "model_not_free"]);
        spent = 270;
        const stopped = await zai.chat({ model: "glm-4.6", messages: [] });
        expect([stopped.statusCode, stopped.json().error.code]).toEqual([402, "credit_spent"]);
        spent = 0;
        today = Date.parse("2027-01-05T12:40:00Z");
        const late = await zai.chat({ model: "glm-4.6", messages: [] });
        expect([late.statusCode, late.json().error.code]).toEqual([403, "model_not_free"]);
        expect(ids(await zai.models())).toEqual(["glm-4.5-flash", "glm-4.7-flash", "glm-4.6v-flash"]);
        // 8/12: Z.AI's 1305 "overloaded" is that model's: passed through, the key stays in rotation for its other models.
        overloaded = true;
        expect((await zai.chat({ model: "glm-4.7-flash", messages: [] })).statusCode).toBe(429);
        overloaded = false;
        expect((await zai.repository.listAccounts())[0]!.status).toBe("ACTIVE");
        // Free models never depend on the credit.
        expect((await zai.chat({ model: "glm-4.5-flash", messages: [] })).statusCode).toBe(200);
      } finally { await zai.server.app.close(); await zai.admin.close(); }
    }
    const ovh = await setup((_key, url) => url.endsWith("/models") ? json({ data: [{ id: "gpt-oss-20b" }] }) : json(completion("OK")), "ovh");
    try {
      expect((await ovh.add(GATEWAY_KEYLESS_KEY)).json().status).toBe("CONNECTED");
      expect((await ovh.chat({ model: "gpt-oss-20b", messages: [] })).statusCode).toBe(200);
      expect(ovh.calls.map((call) => call.headers.get("authorization"))).toEqual([null, null]);
    } finally { await ovh.server.app.close(); await ovh.admin.close(); }
  });

  it("runs the user's own Ollama / LM Studio from the server URL as its keyless account, refusing metadata addresses and redirects (plan ProxdWUf5jYV 1α)", async () => {
    for (const slug of ["ollama", "lmstudio"] as const) {
      const local = await setup((_key, url) => url.endsWith("/models") ? json({ data: [{ id: "qwen3:8b" }] }) : json(completion("OK")), slug);
      try {
        expect((await local.add("http://127.0.0.1:11434/v1/")).json().status).toBe("CONNECTED");
        expect((await local.chat({ model: "qwen3:8b", messages: [] })).statusCode).toBe(200);
        expect(local.calls.map((call) => [call.url, call.headers.get("authorization")])).toEqual([
          ["http://127.0.0.1:11434/v1/models", null], ["http://127.0.0.1:11434/v1/chat/completions", null]]);
        const refused = await local.add("http://169.254.169.254");
        expect(refused.statusCode).toBe(422);
        expect(refused.json().error.message).toContain("address refused");
        expect((await local.add("http://user:pw@127.0.0.1:1234")).json().error.code).toBe("invalid_api_key");
      } finally { await local.server.app.close(); await local.admin.close(); }
    }
    const inits: RequestInit[] = [];
    await checkPoolKey(keyPoolProviders.ollama, "http://10.0.0.5:11434", (async (_url: string, init: RequestInit) => { inits.push(init); return json({ data: [] }); }) as unknown as typeof fetch);
    expect(inits[0]?.redirect).toBe("error");
    expect(userServerUrlFrom("https://box.lan:8443/lmstudio/v1")).toBe("https://box.lan:8443/lmstudio");
    expect(userServerUrlFrom("file:///etc/passwd")).toBeNull();
    expect(userServerUrlFrom("http://127.0.0.1:11434/?x=1")).toBeNull();
    const resolving = (...addresses: string[]) => async () => addresses;
    expect(await userServerRefusal("http://ollama.lan:11434", resolving("192.168.1.5"))).toBeNull();
    expect(await userServerRefusal("http://localhost:11434", resolving("127.0.0.1", "::1"))).toBeNull();
    expect(await userServerRefusal("http://evil.example", resolving("8.8.8.8", "169.254.169.254"))).toContain("169.254.169.254");
    expect(await userServerRefusal("http://[::ffff:169.254.169.254]:80")).not.toBeNull();
    expect(await userServerRefusal("http://0.0.0.0:11434")).not.toBeNull();
    expect(await userServerRefusal("http://metadata.google.internal")).toContain("metadata");
  });

  it("starts SpaceApp Model only once its keyless account exists, sends only the pinned models, and says why when it cannot start (plan 20261203)", async () => {
    const start = vi.spyOn(localChatServer, "start").mockResolvedValue("http://127.0.0.1:18095/v1");
    const local = await setup((_key, url) => url.endsWith("/models") ? json({ data: [{ id: "spaceapp-2b" }] }) : json(completion("OK")), "local");
    try {
      // Off until the account is added: nothing starts and nothing is sent.
      expect((await local.chat({ model: "spaceapp-2b", messages: [] })).statusCode).toBe(503);
      expect([start.mock.calls.length, local.calls.length]).toEqual([0, 0]);
      expect((await local.add(GATEWAY_KEYLESS_KEY)).json().status).toBe("CONNECTED");
      expect(start).toHaveBeenLastCalledWith(null);
      expect((await local.chat({ model: "spaceapp-2b", messages: [] })).statusCode).toBe(200);
      expect(start).toHaveBeenLastCalledWith("spaceapp-2b");
      expect(local.calls.at(-1)!.url).toBe("http://127.0.0.1:18095/v1/chat/completions");
      expect(local.calls.at(-1)!.headers.get("authorization")).toBeNull();
      expect((await local.chat({ model: "qwen3-8b", messages: [] })).json().error.code).toBe("model_not_listed");
      start.mockRejectedValueOnce(new LocalChatUnavailable("The local model spaceapp-4b is not installed."));
      const missing = await local.chat({ model: "spaceapp-4b", messages: [] });
      expect([missing.statusCode, missing.json().error.code]).toEqual([503, "model_unavailable"]);
    } finally { start.mockRestore(); await local.server.app.close(); await local.admin.close(); }
  });

  it("lists each pool's supported models through its first active key for the API, and names why when it cannot (7/11)", async () => {
    let catalog = 200;
    const f = await setup((_key, url) => !url.endsWith("/models") ? json({ data: [] })
      : catalog === 200 ? json({ data: [{ id: "jina-ai/jina-embeddings-v3" }, { id: "jina-ai/jina-reranker-v3" }] }) : json({ error: { message: "no" } }, catalog), "jina");
    const list = (token = "internal") => f.server.app.inject({ method: "POST", url: "/__space-gateway/admin/pool-models", remoteAddress: "127.0.0.1",
      headers: { "x-space-internal-token": token }, payload: {} });
    try {
      expect((await list()).json().data).toEqual([{ provider: "JINA", models: null, error: "No active key." }]);
      await f.add(`jina_${"j".repeat(60)}`);
      expect((await list()).json().data).toEqual([{ provider: "JINA", models: ["jina-embeddings-v3", "jina-reranker-v3"], error: null }]);
      catalog = 404;
      expect((await list()).json().data).toEqual([{ provider: "JINA", models: null, error: "Jina AI answered HTTP 404 to its model list." }]);
      expect((await list("wrong")).statusCode).toBe(403);
    } finally { await f.server.app.close(); await f.admin.close(); }
  });

  it("sends Mixedbread no x-request-id, which it refuses unless it is a UUID (7/11)", async () => {
    const f = await setup(() => json({ model: "mixedbread-ai/mxbai-embed-large-v1", usage: { prompt_tokens: 3, total_tokens: 3 }, data: [{ embedding: [0.1] }] }), "mixedbread");
    try {
      expect((await f.add(`mxb_${"m".repeat(40)}`)).json().status).toBe("CONNECTED");
      expect((await f.post("embeddings", { model: "mixedbread-ai/mxbai-embed-large-v1", input: ["hello"] })).statusCode).toBe(200);
      expect(f.calls.at(-1)!.url).toBe("https://api.mixedbread.com/v1/embeddings");
      expect(f.calls.at(-1)!.headers.has("x-request-id")).toBe(false);
    } finally { await f.server.app.close(); await f.admin.close(); }
  });

  it("serves Jina AI's embeddings and rerank through the pool, counts rerank's total_tokens, and lists its models by the ids they take (7/11)", async () => {
    const f = await setup((_key, url) => url.endsWith("/models") ? json({ data: [{ id: "jina-ai/jina-embeddings-v3" }, { id: "jina-ai/jina-reranker-v3" }] })
      : url.endsWith("/rerank") ? json({ model: "jina-reranker-v3", usage: { total_tokens: 42 }, results: [{ index: 0, relevance_score: 0.9 }] })
      : url.endsWith("/embeddings") ? json({ model: "jina-embeddings-v3", usage: { prompt_tokens: 3, total_tokens: 3 }, data: [{ embedding: [0.1] }] }) : json({ data: [] }), "jina");
    try {
      expect((await f.add(`jina_${"j".repeat(60)}`)).json().status).toBe("CONNECTED");
      expect((await f.post("rerank", { model: "jina-reranker-v3", query: "q", documents: ["d"] })).json().results).toHaveLength(1);
      expect((await f.post("embeddings", { model: "jina-embeddings-v3", input: ["hello"] })).statusCode).toBe(200);
      expect(f.calls.slice(-2).map((call) => call.url)).toEqual(["https://api.jina.ai/v1/rerank", "https://api.jina.ai/v1/embeddings"]);
      await f.logs.flush();
      const logged = (await f.repository.listRequestLogs({ limit: 10 })).map((row) => `${row.model}:${row.inputTokens}`);
      expect(logged).toEqual(expect.arrayContaining(["jina-reranker-v3:42", "jina-embeddings-v3:3"]));
      expect((await f.models()).json().data.map((model: { id: string }) => model.id)).toEqual(["jina-embeddings-v3", "jina-reranker-v3"]);
    } finally { await f.server.app.close(); await f.admin.close(); }
  });

  it("hides a free pool's model that answers 410 or 404 from /models, keeps one that answers 429, and brings one back on a 200", async () => {
    const checks = new ModelChecks(new InMemoryGatewayRepository());
    const answers: Record<string, number> = { "old/eol": 410, "not/served": 404, "busy/model": 429, "good/model": 200 };
    const f = await setup((_key, url, body) => {
      if (url.includes("/nvcf/functions")) return json({ functions: [] });
      if (url.endsWith("/models")) return json({ object: "list", data: Object.keys(answers).map((id) => ({ id })) });
      const status = answers[(body as { model: string }).model]!;
      return status === 200 ? json(completion("OK")) : json({ error: { message: `HTTP ${status}` } }, status);
    }, "nvidia", checks);
    try {
      await f.add(`nvapi-${"n".repeat(64)}`);
      for (const model of ["old/eol", "not/served", "good/model"]) await f.chat({ model, messages: [] });
      await new Promise((done) => setTimeout(done, 0));
      expect((await f.models()).json().data.map((row: { id: string }) => row.id)).toEqual(["busy/model", "good/model"]);
      expect((await f.chat({ model: "busy/model", messages: [] })).statusCode).toBe(429);
      await new Promise((done) => setTimeout(done, 0));
      expect(checks.dead("NVIDIA").map((check) => [check.model, check.status])).toEqual([["old/eol", 410], ["not/served", 404]]);
      expect(checks.isDead("NVIDIA", "busy/model")).toBe(false);
      await checks.record("NVIDIA", "old/eol", 200, null);
      expect(checks.isDead("NVIDIA", "old/eol")).toBe(false);
    } finally { await f.server.app.close(); await f.admin.close(); }
  });
  it("correlates pooled CLI calls through the validated Gateway API id (OBS-006)", async () => {
    const f = await setup((_key, url) => json(url.endsWith("/key") ? { data: {} } : completion("hello")));
    try {
      await f.add(keyA);
      const ids: string[] = [];
      for (const supplied of ["req:qwen-pane", "x".repeat(121), undefined]) {
        const response = await f.chat({ model: "qwen/qwen3-coder", messages: [{ role: "user", content: "PRIVATE_PROMPT" }] }, "openrouter",
          supplied ? { "x-request-id": supplied } : {});
        expect(response.statusCode).toBe(200);
        ids.push(String(response.headers["x-request-id"]));
      }
      await f.logs.flush();
      expect(ids[0]).toBe("req:qwen-pane");
      for (const id of ids.slice(1)) expect(id).toMatch(/^req_[0-9a-f]{32}$/);
      expect((await f.repository.listRequestLogs({ limit: 10 })).map((row) => row.requestId).reverse()).toEqual(ids);
      expect(f.apiLog.map((row) => row.reqId)).toEqual(ids);
      expect(f.calls.filter((call) => call.url.endsWith("/chat/completions")).map((call) => call.headers.get("x-request-id"))).toEqual(ids);
      expect(JSON.stringify(f.apiLog)).not.toContain("PRIVATE_PROMPT");
    } finally { await f.server.app.close(); await f.admin.close(); }
  });
  it("adds OpenRouter keys checked against the provider and refuses keys of the wrong shape or provider", async () => {
    const { add, repository, calls } = await setup((apiKey, url) => (url.endsWith("/key") && apiKey === keyA ? json({ data: { label: "x" } }) : json({ error: {} }, 401)));
    expect((await add(keyA)).json()).toMatchObject({ status: "CONNECTED", account: { label: `OpenRouter API key …${keyA.slice(-4)}` } });
    expect(calls[0]!.url).toBe("https://openrouter.ai/api/v1/key");
    expect((await add(keyB)).json().error.code).toBe("api_key_rejected");
    expect((await add("sk-proj-not-openrouter")).json().error.code).toBe("invalid_api_key");
    expect((await add(keyA, "GOOGLE_AI")).statusCode).toBe(422);
    const [account] = await repository.listAccounts();
    expect(account).toMatchObject({ provider: "OPENROUTER", source: "API_KEY" });
    expect(JSON.stringify(account)).not.toContain(keyA);
  });

  it("passes a chat request through to a pooled key and moves on from a key without credit", async () => {
    const { add, chat, calls, logs, repository } = await setup((apiKey, url) => {
      if (url.endsWith("/key")) return json({ data: {} });
      return apiKey === keyA ? json({ error: { message: "Insufficient credits", code: 402 } }, 402) : json(completion("hello"));
    });
    await add(keyA);
    await add(keyB);
    const responses = [];
    for (let index = 0; index < 3; index += 1) {
      responses.push(await chat({ model: "qwen/qwen3-coder", messages: [{ role: "user", content: "hi" }], temperature: 0.2 }));
    }
    expect(responses.map((response) => response.statusCode)).toEqual([200, 200, 200]);
    expect(responses[0]!.json().choices[0].message.content).toBe("hello");
    const sent = calls.filter((call) => call.url.endsWith("/chat/completions"));
    // Round robin reaches the key without credit once; from then on it stays out of rotation.
    expect(sent.filter((call) => call.apiKey === keyA)).toHaveLength(1);
    expect(sent.at(-1)!.apiKey).toBe(keyB);
    expect(sent[0]!.body).toMatchObject({ model: "qwen/qwen3-coder", temperature: 0.2 });
    await logs.flush();
    const [log] = await repository.listRequestLogs({ limit: 5 });
    expect(log).toMatchObject({ provider: "OPENROUTER", status: "success", model: "qwen/qwen3-coder", inputTokens: 12, outputTokens: 3, cachedInputTokens: 4,
      costUsd: 0.000123 });
  });

  it("takes a rejected key out of rotation until it is added again", async () => {
    let revoked = true;
    const { add, chat, calls, repository } = await setup((apiKey, url) => {
      if (url.endsWith("/key")) return json({ data: {} });
      return apiKey === keyA && revoked ? json({ error: { message: "User not found.", code: 401 } }, 401) : json(completion("hello"));
    });
    await add(keyA);
    await add(keyB);
    for (let index = 0; index < 3; index += 1) {
      expect((await chat({ model: "qwen/qwen3-coder", messages: [{ role: "user", content: "hi" }] })).statusCode).toBe(200);
    }
    const sent = () => calls.filter((call) => call.url.endsWith("/chat/completions")).map((call) => call.apiKey);
    expect(sent().filter((apiKey) => apiKey === keyA)).toHaveLength(1);
    const stored = (await repository.listAccounts()).find((account) => account.label.endsWith(keyA.slice(-4)))!;
    expect(stored.status).toBe("REAUTH_REQUIRED");
    // Adding the key again (a new key, or the provider accepts it again) brings it back.
    revoked = false;
    await add(keyA);
    calls.length = 0;
    for (let index = 0; index < 2; index += 1) await chat({ model: "qwen/qwen3-coder", messages: [{ role: "user", content: "hi" }] });
    expect(sent()).toContain(keyA);
  });

  it("streams through, logs the usage of the last event, and serves the provider's model list", async () => {
    const stream = 'data: {"choices":[{"delta":{"content":"he"}}]}\n\ndata: {"choices":[{"delta":{"content":"y"}}],"usage":{"prompt_tokens":5,"completion_tokens":2}}\n\ndata: [DONE]\n\n';
    const { add, chat, models, logs, repository } = await setup((_apiKey, url) => {
      if (url.endsWith("/key")) return json({ data: {} });
      if (url.endsWith("/models")) return json({ data: [{ id: "qwen/qwen3-coder" }] });
      return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
    });
    await add(keyA);
    const response = await chat({ model: "qwen/qwen3-coder", messages: [], stream: true, stream_options: { include_usage: true } });
    expect(response.statusCode).toBe(200);
    expect(response.body).toBe(stream);
    await logs.flush();
    // A provider that reports no cost leaves it unknown rather than zero.
    expect((await repository.listRequestLogs({ limit: 5 }))[0]).toMatchObject({ status: "success", inputTokens: 5, outputTokens: 2, costUsd: null });
    expect((await models()).json()).toEqual({ data: [{ id: "qwen/qwen3-coder" }] });
  });

  it("takes a key out of rotation when its stream fails for lack of credit after a 200 (OpenAI, 29/10)", async () => {
    // The stream OpenAI sent on stable 29/10 17:09 UTC for the key without credit (messages shortened).
    const stream = 'event: response.created\ndata: {"type":"response.created","response":{"status":"in_progress","error":null}}\n\n'
      + 'event: error\ndata: {"type":"error","error":{"type":"insufficient_quota","code":"credit_balance_exhausted","message":"You have no credits remaining."}}\n\n'
      + 'event: response.failed\ndata: {"type":"response.failed","response":{"status":"failed","error":{"type":"insufficient_quota","code":"credit_balance_exhausted","message":"You have no credits remaining."}}}\n\n';
    const { add, chat, logs, repository } = await setup((_apiKey, url) => url.endsWith("/key") ? json({ data: {} })
      : new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } }));
    await add(keyA);
    expect((await chat({ model: "openai/gpt-6-astra", messages: [], stream: true })).body).toBe(stream);
    await logs.flush();
    expect((await repository.listRequestLogs({ limit: 5 }))[0]).toMatchObject({ status: "error", errorCode: "insufficient_quota" });
    const [account] = await repository.listAccounts();
    expect(account?.status).toBe("QUOTA_EXCEEDED");
    expect((await chat({ model: "openai/gpt-6-astra", messages: [], stream: true })).statusCode).toBe(503);
  });

  it("keeps a key whose provider refuses one model, and a passing test brings a rejected key back after a restart (Mistral, 22/12)", async () => {
    let keyDead = false;
    const { add, chat, repository, pool } = await setup((_apiKey, url) => keyDead ? json({ error: { message: "Forbidden" } }, 403)
      : url.endsWith("/key") ? json({ data: {} }) : json({ error: { message: "This model is not in your plan" } }, 403));
    await add(keyA);
    const ask = () => chat({ model: "openai/gpt-6-astra", messages: [] });
    const stored = async () => (await repository.listAccounts())[0]!;
    expect((await ask()).statusCode).toBe(403);
    expect((await stored()).status).toBe("ACTIVE");
    keyDead = true;
    await ask();
    expect((await stored()).status).toBe("REAUTH_REQUIRED");
    await pool.markPermanentFailure(await stored(), "token_invalidated");
    pool.signedIn((await stored()).id); // as after a restart: only storage remembers the rejection
    const check = (async () => json({ data: {} })) as unknown as typeof fetch;
    expect((await apiKeyAccountActions({ entry: keyPoolProviders.openrouter, pool, fetchImpl: check }).test(await stored(), {})).ok).toBe(true);
    expect(await stored()).toMatchObject({ status: "ACTIVE", statusReason: null, credentialsExpiresAt: null });
  });

  it("keeps an AMD Token Lab key whose access period ended out as exhausted, not as needing re-entry (403 access_expired, 10/12)", async () => {
    const ended = { error: { code: "access_expired", message: "Token Lab access period has ended" } };
    const { add, chat, repository, pool } = await setup((_apiKey, url) => url.endsWith("/models") ? json({ data: [{ id: "DeepSeek-V4-Flash" }] }) : json(ended, 403), "amd");
    await add(`tl-1${"a".repeat(47)}`);
    expect((await chat({ model: "DeepSeek-V4-Flash", messages: [] })).statusCode).toBe(403);
    const [account] = await repository.listAccounts();
    expect([account?.status, account?.statusReason]).toEqual(["QUOTA_EXCEEDED", "Token Lab access period has ended"]);
    // A key the old mapping marked for re-entry (stable 7/12) moves to exhausted when the operator tests it.
    await pool.markPermanentFailure(account!, "token_invalidated", false);
    const tested = await apiKeyAccountActions({ entry: keyPoolProviders.amd, pool, fetchImpl: (async () => json(ended, 403)) as unknown as typeof fetch }).test((await repository.listAccounts())[0]!, {});
    expect(tested.ok).toBe(false);
    expect((await repository.listAccounts())[0]).toMatchObject({ status: "QUOTA_EXCEEDED", statusReason: "Token Lab access period has ended" });
  });

  it("logs a stream that fails at the rate limit after a 200 as an error and keeps the key (Azure, 10/12)", async () => {
    const stream = 'event: response.created\ndata: {"type":"response.created","response":{"status":"in_progress","error":null}}\n\n'
      + 'event: response.failed\ndata: {"type":"response.failed","response":{"status":"failed","usage":null,"error":{"code":"rate_limit_exceeded","message":"Your requests to gpt-6.2-astra have exceeded token rate limit."}}}\n\n';
    const { add, chat, logs, repository } = await setup((_apiKey, url) => url.endsWith("/key") ? json({ data: {} })
      : new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } }));
    await add(keyA);
    expect((await chat({ model: "openai/gpt-6-astra", messages: [], stream: true })).body).toBe(stream);
    await logs.flush();
    expect((await repository.listRequestLogs({ limit: 5 }))[0]).toMatchObject({ status: "error", errorCode: "rate_limit_exceeded" });
    expect((await repository.listAccounts())[0]?.status).toBe("ACTIVE");
  });

  it("never sends Gemini Pro to the AI Studio key: chat goes to the Antigravity fallback, every other Pro path is refused (17/11)", async () => {
    const geminiProChat = vi.fn(async (_request: unknown, reply: { send: (body: unknown) => unknown }) => reply.send({ fallback: true }));
    const { add, chat, post, calls } = await setup(() => json({ data: [], choices: [{ message: { content: "flash" } }] }), "gemini", undefined, undefined, { geminiProChat });
    expect((await add(`AIza${"g".repeat(35)}`)).statusCode).toBe(200);
    const sent = calls.length;
    for (const model of ["gemini-2.5-pro", "gemini-3.1-pro-preview"]) expect((await chat({ model, messages: [{ role: "user", content: "hi" }] })).json()).toEqual({ fallback: true });
    expect(geminiProChat).toHaveBeenCalledTimes(2);
    expect((await post("responses", { model: "gemini-2.5-pro", input: "hi" })).statusCode).toBe(403);
    expect(calls).toHaveLength(sent);
    // Flash stays on the free key.
    expect((await chat({ model: "gemini-3-flash-preview", messages: [{ role: "user", content: "hi" }] })).statusCode).toBe(200);
    expect(calls.at(-1)?.url).toBe("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
    expect(geminiProChat).toHaveBeenCalledTimes(2);
  });

  it("mints a one-use Gemini Live token with the pool's key, the setup locked inside it, and never hands the key out (Nous Live, 16/11)", async () => {
    const geminiKey = `AIza${"g".repeat(35)}`;
    const { add, post, calls, logs, repository } = await setup((_apiKey, url) => url.endsWith("/v1alpha/auth_tokens") ? json({ name: "auth_tokens/one-use" }) : json({ data: [] }), "gemini");
    expect((await add(geminiKey)).statusCode).toBe(200);
    const setupBody = { model: "models/gemini-3.1-flash-live-preview", generationConfig: { responseModalities: ["AUDIO"] } };
    const minted = await post("live/token", { setup: setupBody });
    expect(minted.statusCode).toBe(200);
    expect(minted.body).not.toContain(geminiKey);
    expect(minted.json()).toMatchObject({ token: "auth_tokens/one-use", model: "gemini-3.1-flash-live-preview",
      websocketUrl: "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained?access_token=auth_tokens%2Fone-use" });
    const call = calls.find((entry) => entry.url.endsWith("/v1alpha/auth_tokens"))!;
    expect(call.headers.get("x-goog-api-key")).toBe(geminiKey);
    expect(call.body).toMatchObject({ uses: 1, bidiGenerateContentSetup: setupBody });
    expect((await post("live/token", {})).statusCode).toBe(400);
    await logs.flush();
    expect((await repository.listRequestLogs({ limit: 10 })).some((row) => row.model === "gemini-3.1-flash-live-preview" && row.status === "success")).toBe(true);
    const other = await setup(() => json({}), "openrouter");
    expect((await other.post("live/token", { setup: setupBody })).statusCode).toBe(404);
  });

  it("reports the remaining cooldown to OpenCode only for the requested account scope", async () => {
    let now = Date.parse("2026-12-21T14:31:00Z");
    let limited = true;
    const f = await setup((_key, url) => url.endsWith("/models") ? json({ data: [] }) : limited
      ? new Response(JSON.stringify({ error: { code: "provider_limit" } }), { status: 429, headers: { "retry-after": "60" } })
      : json(completion("OK")), "adaption", undefined, () => now);
    const payload = { model: "glm-5.3-flash", messages: [] };
    const pin = (id: string) => ({ "x-space-gateway-account": id });
    try {
      const { account } = (await f.add(`pt_live_${"a".repeat(40)}`)).json();
      const { account: other } = (await f.add(`pt_live_${"b".repeat(40)}`)).json();
      const first = await f.chat(payload, "adaption", pin(account.id));
      expect([first.statusCode, first.json().error.code, first.headers["retry-after"]]).toEqual([429, "provider_limit", "60"]);
      now += 6_000;
      const calls = f.calls.length;
      const cooling = await f.chat(payload, "adaption", pin(account.id));
      expect([cooling.statusCode, cooling.json().error.code, cooling.headers["retry-after"]]).toEqual([429, "rate_limit_exceeded", "54"]);
      expect(cooling.json().error.message).toContain("54s");
      const empty = await f.chat(payload, "adaption", pin(`gw_account:${"0".repeat(32)}`));
      expect([empty.statusCode, empty.json().error.code, empty.headers["retry-after"]]).toEqual([503, "no_accounts", undefined]);
      expect(f.calls).toHaveLength(calls);
      limited = false;
      expect((await f.chat(payload, "adaption", pin(other.id))).statusCode).toBe(200);
      now += 54_000;
      expect((await f.chat(payload, "adaption", pin(account.id))).statusCode).toBe(200);
    } finally { await f.server.app.close(); await f.admin.close(); }
  });

  it("answers an unknown pool with 404, an empty pool with no accounts, and opens the pools to the LAN", async () => {
    const { chat } = await setup(() => json({}));
    expect((await chat({ model: "x", messages: [] }, "anthropic")).statusCode).toBe(404);
    expect((await chat({ model: "x", messages: [] })).statusCode).toBe(503);
    expect(lanPathAllowed("/pools/openrouter/v1/chat/completions")).toBe(true);
    expect(readPoolUsage({ response: { usage: { input_tokens: 9, output_tokens: 1 } } })).toEqual({ inputTokens: 9, outputTokens: 1, cachedInputTokens: null, costUsd: null });
    expect(readPoolUsage({ usage: { prompt_tokens: 1, completion_tokens: 1, cost: Number.NaN } })?.costUsd).toBeNull();
  });

  it("runs a Cloudflare pool from its <account>:<token> key: the account in every URL, only the token sent, its catalog as an OpenAI list", async () => {
    const account = "9371fb332815f9e747d46af264e69f6b";
    const token = "t".repeat(40);
    const base = `https://api.cloudflare.com/client/v4/accounts/${account}/ai`;
    let chatAnswer = () => json({ object: "chat.completion", choices: [], usage: { prompt_tokens: 3, completion_tokens: 1, neurons: 2 } });
    const f = await setup((apiKey, url) => {
      if (apiKey !== token) return json({ success: false, errors: [{ code: 10000, message: "Authentication error" }] }, 401);
      if (url.startsWith(`${base}/models/search`)) return json({ success: true, result: [{ name: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
        properties: [{ property_id: "async_queue", value: "true" }, { property_id: "context_window", value: "24000" }] }, { name: "@cf/openai/gpt-oss-120b" }] });
      return chatAnswer();
    }, "cloudflare");
    try {
      expect((await f.add(token)).json().error.code).toBe("invalid_api_key");
      expect((await f.add(`${account}:${token}`)).json()).toMatchObject({ status: "CONNECTED", account: { label: `Cloudflare Workers AI API key …${token.slice(-4)}` } });
      expect(f.calls[0]).toMatchObject({ apiKey: token, url: `${base}/models/search?task=Text%20Generation&per_page=1` });
      expect((await f.models()).json()).toEqual({ object: "list", data: [{ id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", object: "model", owned_by: "Cloudflare Workers AI", context_window: 24000 },
        { id: "@cf/openai/gpt-oss-120b", object: "model", owned_by: "Cloudflare Workers AI" }] });
      expect((await f.chat({ model: "@cf/openai/gpt-oss-120b", messages: [] })).statusCode).toBe(200);
      expect(f.calls.at(-1)).toMatchObject({ apiKey: token, url: `${base}/v1/chat/completions` });
      // An end-of-life model is that model's refusal: passed through, the key stays in rotation.
      chatAnswer = () => json({ errors: [{ message: "AiError: model is deprecated" }] }, 410);
      expect((await f.chat({ model: "@cf/old/model", messages: [] })).statusCode).toBe(410);
      expect((await f.repository.listAccounts())[0]!.status).toBe("ACTIVE");
      // The daily neurons are spent: the key cools down until 00:00 UTC and the pool has no other key.
      chatAnswer = () => json({ errors: [{ code: 4006, message: "you have used up your daily free allocation of 10,000 neurons" }] }, 429);
      const firstLimit = await f.chat({ model: "@cf/openai/gpt-oss-120b", messages: [] });
      expect(firstLimit.statusCode).toBe(429);
      expect(Number(firstLimit.headers["retry-after"])).toBeGreaterThan(0);
      expect((await f.repository.listAccounts())[0]!.status).toBe("RATE_LIMITED");
      const cooling = await f.chat({ model: "@cf/openai/gpt-oss-120b", messages: [] });
      expect(cooling.statusCode).toBe(429);
      expect(Number(cooling.headers["retry-after"])).toBeGreaterThan(0);
    } finally { await f.server.app.close(); await f.admin.close(); }
  });

  it("checks Groq, NVIDIA, Adaption Labs, AMD Token Lab, Inception Labs and Jina AI keys with a request that spends nothing, and cools a throttled key as long as the provider says", async () => {
    const keys = { groq: `gsk_${"g".repeat(52)}`, nvidia: `nvapi-${"n".repeat(64)}`, adaption: `pt_live_${"a".repeat(40)}`, amd: `tl-1${"a".repeat(47)}`,
      inception: `sk_${"i".repeat(40)}`, jina: `jina_${"j".repeat(60)}`, mixedbread: `mxb_${"m".repeat(40)}`, agentrouter: `sk-${"r".repeat(48)}`, freeai: `fa_${"f".repeat(40)}` } as const;
    // Inception and Jina answer /models without a key and refused real keys on their batches and classifiers (7/11): a 1-token chat, a one-word embedding.
    const checks = { groq: "https://api.groq.com/openai/v1/models", nvidia: "https://api.nvcf.nvidia.com/v2/nvcf/functions",
      adaption: "https://api.prod.adaptionlabs.ai/api/v1/models", amd: "https://api.tokenlab.amd.com/v1/models", inception: "https://api.inceptionlabs.ai/v1/chat/completions",
      jina: "https://api.jina.ai/v1/embeddings", mixedbread: "https://api.mixedbread.com/v1/files", agentrouter: "https://agentrouter.org/v1/dashboard/billing/subscription",
      freeai: "https://api.free.ai/v1/models" };
    for (const slug of ["groq", "nvidia", "adaption", "amd", "inception", "jina", "mixedbread", "agentrouter", "freeai"] as const) {
      const f = await setup(() => json({ data: [] }), slug);
      try {
        // Mixedbread's and Free.ai's key shapes are not documented: only their checks tell a wrong key (Free.ai's none).
        if (slug !== "mixedbread" && slug !== "freeai") expect((await f.add("sk-not-this-provider-0000000000")).json().error.code).toBe("invalid_api_key");
        expect((await f.add(keys[slug])).json().status).toBe("CONNECTED");
        expect(f.calls[0]).toMatchObject({ apiKey: keys[slug], url: checks[slug], body: keyPoolProviders[slug].checkBody ?? null });
      } finally { await f.server.app.close(); await f.admin.close(); }
    }
    // Mistral's free tier (7/11): its catalog needs the key, every model is free, a throttled 429 still proves the key.
    expect(keyPoolProviders.mistral).toMatchObject({ provider: "MISTRAL", baseUrl: "https://api.mistral.ai/v1", checkUrl: "https://api.mistral.ai/v1/models", checkAccepts: [429] });
    const mistral = await setup(() => json({ data: [{ id: "mistral-small-latest" }] }), "mistral");
    try {
      expect((await mistral.add("short")).json().error.code).toBe("invalid_api_key");
      expect((await mistral.add("M".repeat(32))).json().status).toBe("CONNECTED");
      expect(mistral.calls[0]).toMatchObject({ apiKey: "M".repeat(32), url: "https://api.mistral.ai/v1/models" });
    } finally { await mistral.server.app.close(); await mistral.admin.close(); }
    // The API's Vault reconcile asks by hash whether a key is an account: nothing reaches the provider.
    const known = await setup(() => json({ data: [] }), "groq");
    try {
      const ask = (apiKey: string) => known.admin.inject({ method: "POST", url: "/__space-gateway/admin/api-key/known", remoteAddress: "127.0.0.1",
        headers: { "x-space-internal-token": "internal" }, payload: { provider: "GROQ", apiKey } });
      expect((await ask(keys.groq)).json()).toEqual({ known: false });
      await known.add(keys.groq);
      const before = known.calls.length;
      expect((await ask(keys.groq)).json()).toEqual({ known: true });
      expect((await ask(`gsk_${"h".repeat(52)}`)).json()).toEqual({ known: false });
      expect(known.calls.length).toBe(before);
      expect((await known.admin.inject({ method: "POST", url: "/__space-gateway/admin/api-key/known", remoteAddress: "127.0.0.1", payload: { provider: "GROQ", apiKey: keys.groq } })).statusCode).not.toBe(200);
    } finally { await known.server.app.close(); await known.admin.close(); }
    // A new free pool account joins the `<who>-free-pools` keys at once (7/11: Inception joined and no free-pools key reached it).
    const scoped = await setup(() => json({ data: [] }), "groq");
    try {
      const make = async (name: string) => (await scoped.repository.createApiKey({ keyId: `gw_key:${name.length.toString(16).padStart(32, "0")}`, name, keyHash: `hash-${name}`,
        keyPrefix: "sk-sgw-x", trafficClass: "BACKGROUND", allowedModels: [], enforcedModel: null, allowedReasoningEfforts: [], enforcedReasoningEffort: null, accountIds: [],
        compressionOverride: null, limits: [], expiresAt: null, createdBy: null })).id;
      const nous = await make("nous-free-pools");
      const other = await make("summary-writer");
      const added = (await scoped.add(keys.groq)).json().account.id;
      const byId = async (id: string) => (await scoped.repository.listApiKeys()).find((key) => key.id === id)!;
      expect((await byId(nous)).accountIds).toEqual([added]);
      expect((await byId(other)).accountIds).toEqual([]);
      // The same key again is no new account: nothing changes.
      await scoped.add(keys.groq);
      expect((await byId(nous)).accountIds).toEqual([added]);
    } finally { await scoped.server.app.close(); await scoped.admin.close(); }
    // A relay's account joins the other free-pools keys, never Nous's (plan clipboard:09Xmh_hkoGrp step 3).
    const relay = await setup(() => json({}), "agentrouter");
    try {
      const make = async (name: string) => (await relay.repository.createApiKey({ keyId: `gw_key:${name.length.toString(16).padStart(32, "0")}`, name, keyHash: `hash-${name}`,
        keyPrefix: "sk-sgw-x", trafficClass: "BACKGROUND", allowedModels: [], enforcedModel: null, allowedReasoningEfforts: [], enforcedReasoningEffort: null, accountIds: [],
        compressionOverride: null, limits: [], expiresAt: null, createdBy: null })).id;
      const nous = await make("nous-free-pools");
      const openCode = await make("opencode-free-pools");
      const added = (await relay.add(keys.agentrouter)).json().account.id;
      const byId = async (id: string) => (await relay.repository.listApiKeys()).find((key) => key.id === id)!;
      expect((await byId(nous)).accountIds).toEqual([]);
      expect((await byId(openCode)).accountIds).toEqual([added]);
    } finally { await relay.server.app.close(); await relay.admin.close(); }
    // 7/11: Inception's check names a model the granted key serves (mercury-2 answered it 404), and its throttled 429 proves the key.
    expect(keyPoolProviders.inception.checkBody).toMatchObject({ model: "mercury-3" });
    for (const [status, ok] of [[429, true], [401, false], [404, false]] as const) {
      expect(await checkPoolKey(keyPoolProviders.inception, keys.inception, (async () => json({ error: {} }, status)) as unknown as typeof fetch)).toEqual({ ok, status });
    }
    expect(await checkPoolKey(keyPoolProviders.groq, keys.groq, (async () => json({ error: {} }, 429)) as unknown as typeof fetch)).toEqual({ ok: false, status: 429 });
    // 7/12: the refusal's own words reach the account test, the key never.
    expect(await checkPoolKey(keyPoolProviders.inception, keys.inception, (async () => json({ error: { message: `Free tier limit reached for ${keys.inception}.` } }, 402)) as unknown as typeof fetch))
      .toEqual({ ok: false, status: 402, detail: "Free tier limit reached for [key]." });
    expect(await checkPoolKey(keyPoolProviders.amd, keys.amd, (async () => new Response("Forbidden", { status: 403 })) as unknown as typeof fetch))
      .toEqual({ ok: false, status: 403, detail: "Forbidden" });
    const now = Date.UTC(2026, 10, 5, 22, 0);
    expect(poolCooldownSeconds(keyPoolProviders.groq, new Date(now + 17_000).toUTCString(), "", now)).toBe(17);
    expect(poolCooldownSeconds(keyPoolProviders.groq, null, "", now, "1500")).toBe(1.5);
    expect(poolCooldownSeconds(keyPoolProviders.groq, "17", "Rate limit reached", now)).toBe(17);
    expect(poolCooldownSeconds(keyPoolProviders.groq, null, "Rate limit reached on requests per day (RPD). Please try again in 7m12s.", now)).toBeUndefined();
    expect(poolCooldownSeconds(keyPoolProviders.groq, null, "Rate limit reached on tokens per day (TPD): Limit 100000", now)).toBe(2 * 3600);
    expect(poolCooldownSeconds(keyPoolProviders.cloudflare, null, "", now, null, 4006)).toBe(2 * 3600);
    expect(poolCooldownSeconds(keyPoolProviders.nvidia, null, "HTTP 429", now)).toBe(60);
  });
});
