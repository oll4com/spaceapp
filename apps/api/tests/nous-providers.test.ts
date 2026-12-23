import { describe, expect, it, vi } from "vitest";
import { GATEWAY_DEFAULT_PROVIDER_ORDER, nousRouteModel } from "@space/contracts";
import { createNousProviderCatalog, NOUS_CLOUD_NO_CLAUDE, NOUS_PUBLIC_NO_CLAUDE } from "../src/nous/providers.js";
import { spaceAttempts } from "../src/nous/space-provider.js";

const active = (provider: string, planType = "subscription") => ({ provider, status: "ACTIVE", planType });
const astra = { id: "gpt-6-astra", label: "GPT-6 Astra", efforts: ["low", "high", "xhigh"] };
const own = async (catalog: { list: () => Promise<Array<{ id: string }>> }) => (await catalog.list()).filter((provider) => provider.id !== "space");
const accountReader = (...data: ReturnType<typeof active>[]) => async () => ({ data });

describe("Nous provider catalog", () => {
  it("uses each native catalog and keeps provider-specific model and effort choices", async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => new Response(JSON.stringify(String(url).includes("/backend-api/")
      ? { models: [
        { slug: astra.id, display_name: astra.label, supported_reasoning_levels: [{ effort: "low" }, { effort: "high" }, { effort: "xhigh" }] },
        { slug: "hidden-model", visibility: "hide", supported_reasoning_levels: ["high"] },
        { slug: "missing-effort-metadata" },
        { slug: "no-tools", supports_tools: false, supported_reasoning_levels: ["high"] }
      ] }
      : String(url).includes("/pools/") ? { data: [
        { id: "gpt-6-astra" }, { id: "gpt-5.2" }, { id: "o3-mini" }, { id: "gpt-4.1" }, { id: "text-embedding-3-small" },
        { id: "gpt-5-audio" }, { id: "gpt-5-chat-latest" }, { id: "gpt-5-pro" }, { id: "o3-deep-research" }, { id: "gpt-6-no-tools", supports_tools: false }
      ] } : { data: [{ id: "claude-opus-5-5", display_name: "Claude Opus 5.5" }] })));
    const readFileImpl = vi.fn(async () => JSON.stringify({ models: "gemini-3.8-flash-high\tGemini High\ngemini-3.8-flash-medium\tGemini Medium\nclaude-opus-4-6-thinking\tClaude\n" }));
    const catalog = createNousProviderCatalog({
      listAccounts: accountReader(active("CODEX"), active("CLAUDE"), active("ANTIGRAVITY"), active("OPENAI_API", "api")),
      fetchImpl: fetchImpl as typeof fetch, authHeaders: async () => ({ Authorization: "Bearer internal-test-key" }), readFileImpl
    });
    const result = await own(catalog) as Awaited<ReturnType<typeof catalog.list>>;
    expect(result.map((provider) => [provider.id, provider.available])).toEqual([["codex", true], ["claude", true], ["gemini", true]]);
    expect(result[0].models).toEqual([astra]);
    expect(result[1].models[0]).toMatchObject({ id: "claude-opus-5-5", label: "Claude Opus 5.5" });
    expect(result[2].models.map((model) => [model.id, model.efforts])).toEqual([["gemini-3.8-flash-high", ["none"]], ["gemini-3.8-flash-medium", ["none"]]]);
    expect(readFileImpl).toHaveBeenCalledWith("/opt/spaceapp/var/gemini-models.last-good.json");
    // A provider that is up but lists no Argon model says so.
    expect((await catalog.list())[0].routes?.find((route) => route.route === "ANTIGRAVITY")).toMatchObject({ available: false, reason: "No Argon model in provider catalog." });
    expect(fetchImpl).toHaveBeenCalledWith(expect.stringContaining("/v1/models?limit=100"), expect.objectContaining({
      headers: { Authorization: "Bearer internal-test-key", "anthropic-version": "2023-06-01", "user-agent": "claude-code/space-nous-catalog" }, redirect: "error"
    }));
  });

  it("does not confuse Claude API credits, paused accounts or installed runtimes with active subscriptions", async () => {
    const loader = vi.fn(async () => [astra]);
    const claude = vi.fn(async () => [{ id: "claude-opus-5-5", label: "Opus", efforts: ["high"] }]);
    const catalog = createNousProviderCatalog({ listAccounts: async () => ({ data: [
      active("CLAUDE", "api"), { ...active("CODEX"), status: "PAUSED" }, { ...active("ANTIGRAVITY"), status: "RATE_LIMITED" }
    ] }), modelLoaders: { codex: loader, claude, gemini: loader } });
    const all = await catalog.list();
    const providers = all.filter((provider) => provider.id !== "space");
    expect(providers.every((provider) => !provider.available)).toBe(true);
    expect(providers.find((provider) => provider.id === "claude")?.reason).toContain("subscription");
    // The API-key account serves Nous only through "Claude via OpenCode" (nous_msg:35d3e36f8d414784bde8e43f, superseding 8/11), never Claude Code.
    expect(all[0].routes?.filter((route) => route.available).map((route) => route.route)).toEqual(["CLAUDE_OPENCODE"]);
    // A provider no account can serve lists no model (operator rule 4/12, space_memory:88f3f39e, replaced 24/11 f1fdc799).
    expect(providers.find((provider) => provider.id === "codex")?.models).toEqual([]);
    // Bedrock remains listed but unavailable without a Bedrock account.
    expect(all[0].routes?.map((route) => route.route)).toEqual(["CLAUDE", "CODEX", "CLAUDE_OPENCODE", "AZURE_OPENAI", "ANTIGRAVITY", "ANTIGRAVITY_CLAUDE", "ANTIGRAVITY_FLASH", "BEDROCK"]);
    expect(all[0].routes?.find((route) => route.route === "BEDROCK")).toMatchObject({ available: false, reason: "No active Bedrock account in Space Gateway. Add one under Space Gateway → Accounts." });
    expect(all[0].routes?.find((route) => route.route === "ANTIGRAVITY")?.name).toBe("Gemini 4 (Antigravity)");
    expect(all[0].routes?.find((route) => route.route === "ANTIGRAVITY_FLASH")?.name).toBe("Gemini Flash (Antigravity)");
    expect(all[0].routes?.find((route) => route.route === "ANTIGRAVITY_CLAUDE")?.name).toBe("Claude (Antigravity)");
    // An unavailable provider keeps its own reason on every Antigravity route, not "No … model in provider catalog" (12/11).
    expect(all[0].routes?.filter((route) => route.route.startsWith("ANTIGRAVITY")).map((route) => route.reason))
      .toEqual(Array(3).fill("Its Space Gateway accounts are paused or out of quota."));
  });

  it("offers Sol and its supported efforts in the fourth route from the scoped Azure catalog", async () => {
    const azureCatalog = vi.fn()
      .mockResolvedValueOnce({ models: [] })
      .mockResolvedValue({ models: [
        { slug: "gpt-6.2-sol", supported_reasoning_levels: [{ effort: "none" }, { effort: "low" }, { effort: "high" }] },
        { slug: "gpt-6.2-astra", supported_reasoning_levels: [{ effort: "high" }] }
      ] });
    let status = "ACTIVE";
    const catalog = createNousProviderCatalog({
      listAccounts: async () => ({ data: [{ ...active("AZURE_OPENAI", "api"), status }] }), azureCatalog, cacheMs: 0
    });
    expect((await catalog.routes())[3]).toMatchObject({ route: "AZURE_OPENAI", enabled: true, available: false });
    expect((await catalog.routes())[3]).toMatchObject({ available: true, provider: "opencode",
      models: [{ id: "gpt-6.2-sol", efforts: ["low", "high"] }] });
    status = "PAUSED";
    expect((await catalog.routes())[3]).toMatchObject({ available: false });
  });

  it("offers Bedrock with an active Bedrock account, only its pool's models, before the GLM and free pools", async () => {
    const claude = vi.fn(async () => [{ id: "claude-opus-4-6", label: "Opus 4.6", efforts: ["high"] }, { id: "claude-sonnet-4-6", label: "Sonnet 4.6", efforts: ["high"] }, { id: "claude-fable-5-2", label: "Fable", efforts: ["high"] }]);
    const catalog = createNousProviderCatalog({ listAccounts: accountReader(active("CLAUDE"), active("BEDROCK", "api"), active("ZAI", "api")), modelLoaders: { claude },
      freePools: async () => [{ pool: "ZAI" as const, model: "glm-5.4" }] });
    const routes = await catalog.routes();
    const ids = routes.map((route) => route.route);
    expect(ids.indexOf("BEDROCK")).toBeGreaterThan(-1);
    expect(ids.indexOf("BEDROCK")).toBeLessThan(ids.indexOf("ZAI"));
    expect(routes.find((route) => route.route === "BEDROCK")).toMatchObject({ name: "Claude on Amazon Bedrock (AWS credits)", available: true, reason: null });
    expect(routes.find((route) => route.route === "BEDROCK")?.models.map((model) => model.id)).toEqual(["claude-opus-4-6", "claude-sonnet-4-6"]);
  });

  it("serves Nous on Bedrock with Opus 4.6 for the top class and Sonnet 4.6 below, without a Claude account, under a daily token cap", async () => {
    let now = Date.parse("2026-12-10T23:30:00Z");
    let used = 5_000_000;
    const catalog = createNousProviderCatalog({ listAccounts: accountReader(active("BEDROCK", "api"), active("ZAI", "api")), now: () => now,
      providerOrder: async () => GATEWAY_DEFAULT_PROVIDER_ORDER.map((entry) => ({ ...entry, enabled: entry.route === "BEDROCK" })),
      bedrockToday: async () => ({ used, cap: 20_000_000 }), freePools: async () => [{ pool: "ZAI" as const, model: "glm-5.4" }] });
    let routes = await catalog.routes();
    const bedrock = () => routes.find((route) => route.route === "BEDROCK")!;
    expect(bedrock()).toMatchObject({ available: true, reason: "Nous today: 5.0M of 20.0M tokens", resetAt: null });
    expect(nousRouteModel(bedrock().models, 3)?.id).toBe("claude-opus-4-6");
    expect(nousRouteModel(bedrock().models, 2)?.id).toBe("claude-sonnet-4-6");
    expect(nousRouteModel(bedrock().models, 1)?.id).toBe("claude-sonnet-4-6");
    expect(spaceAttempts({ model: "auto", effort: "auto", free: true }, routes).attempts.map((attempt) => attempt.id)).toEqual(["bedrock:claude-opus-4-6", "zai:glm-5.4"]);
    // The cap reached: Bedrock is skipped until 00:00 UTC and auto falls through to GLM.
    used = 20_000_000;
    routes = await catalog.routes();
    expect(bedrock()).toMatchObject({ available: false, reason: "Nous's daily Bedrock token cap reached: 20.0M of 20.0M tokens", resetAt: "2026-12-11T00:00:00.000Z" });
    expect(spaceAttempts({ model: "auto-balanced", effort: "auto", free: true }, routes).attempts.map((attempt) => attempt.id)).toEqual(["zai:glm-5.4"]);
    // The next UTC day counts from zero again.
    now = Date.parse("2026-12-11T00:05:00Z");
    used = 0;
    routes = await catalog.routes();
    expect(spaceAttempts({ model: "auto-balanced", effort: "auto", free: true }, routes).attempts.map((attempt) => attempt.id)).toEqual(["bedrock:claude-sonnet-4-6", "zai:glm-5.4"]);
  });

  it("marks Claude via OpenCode unavailable when the Claude API monthly budget is reached", async () => {
    const claude = vi.fn(async () => [{ id: "claude-opus-5-5", label: "Opus", efforts: ["high"] }]);
    const catalog = createNousProviderCatalog({
      listAccounts: async () => ({ data: [active("CLAUDE", "api")] }),
      apiBudget: async () => ({ budgetUsd: 900, monthSpentUsd: 900.09, remainingUsd: -0.09, daysLeft: 13, allowanceTodayUsd: 0.85, todaySpentUsd: 11.1, stop: "MONTHLY_BUDGET_REACHED" }),
      modelLoaders: { claude }
    });
    const routes = await catalog.routes();
    const opencode = routes.find((route) => route.route === "CLAUDE_OPENCODE");
    expect(opencode).toMatchObject({ available: false, reason: "Claude API monthly budget reached." });
  });

  it("marks Claude via OpenCode unavailable when only a Max account is active and the API key is out", async () => {
    const claude = vi.fn(async () => [{ id: "claude-opus-5-5", label: "Opus", efforts: ["high"] }]);
    const catalog = createNousProviderCatalog({
      listAccounts: async () => ({ data: [active("CLAUDE", "max5x"), { ...active("CLAUDE", "api"), status: "QUOTA_EXCEEDED" }] }),
      modelLoaders: { claude }
    });
    const routes = await catalog.routes();
    expect(routes.find((route) => route.route === "CLAUDE")).toMatchObject({ available: true });
    expect(routes.find((route) => route.route === "CLAUDE_OPENCODE")).toMatchObject({ available: false, reason: "The Claude API key is paused or out of quota." });
  });

  it("says no Claude API key is connected when there is none, not that it is paused", async () => {
    const catalog = createNousProviderCatalog({ listAccounts: async () => ({ data: [] }), modelLoaders: { claude: async () => [] } });
    expect((await catalog.routes()).find((route) => route.route === "CLAUDE_OPENCODE")).toMatchObject({ available: false, reason: "No Claude API key is connected." });
  });

  it("does not include free pools or third-party relays on the Space provider", async () => {
    const catalog = createNousProviderCatalog({ listAccounts: accountReader(active("INCEPTION", "api"), active("OPENROUTER", "api"), { ...active("GROQ", "api"), status: "PAUSED" },
      active("AGENTROUTER", "api")), modelLoaders: { codex: async () => [], claude: async () => [], gemini: async () => [] }, fetchImpl: (async () => Response.json({ data: [] })) as unknown as typeof fetch });
    const routes = await catalog.routes();
    expect(routes.filter((route) => route.free)).toEqual([]);
    expect(routes.some((route) => route.route === "AGENTROUTER" || route.route === "FREEAI" || route.route === "INCEPTION")).toBe(false);
  });

  it("does not offer OpenRouter, DeepSeek or other gateway accounts in the Nous provider catalog", async () => {
    const catalog = createNousProviderCatalog({ listAccounts: accountReader(active("OPENROUTER", "api"), active("DEEPSEEK", "api"), active("GOOGLE_AI", "api")) });
    const providers = await catalog.list();
    expect(providers.map((provider) => provider.id)).toEqual(["space", "codex", "claude", "gemini"]);
    expect(providers.find((provider) => provider.id === "openrouter")).toBeUndefined();
    expect(providers.find((provider) => provider.id === "deepseek")).toBeUndefined();
    expect(providers.find((provider) => provider.id === "google_ai")).toBeUndefined();
  });

  it("fails closed when accounts or model metadata cannot be checked, without exposing upstream error text", async () => {
    const accountFailure = createNousProviderCatalog({ listAccounts: async () => { throw new Error("private account details"); } });
    expect((await accountFailure.list()).every((provider) => !provider.available && !provider.reason?.includes("private"))).toBe(true);
    const modelFailure = createNousProviderCatalog({ listAccounts: accountReader(active("CODEX")), modelLoaders: { codex: async () => { throw new Error("secret response"); } } });
    expect((await own(modelFailure))[0]).toMatchObject({ available: false, models: [], reason: "The provider model catalog is unavailable." });
  });

  it("keeps public credential-container choices unavailable until they have a supported runner", async () => {
    const codex = vi.fn(async () => [astra]);
    const catalog = createNousProviderCatalog({ publicCredentialHost: true, listAccounts: accountReader(active("CODEX"), active("CLAUDE")),
      modelLoaders: { codex, claude: async () => [{ id: "claude-opus-5-5", label: "Opus", efforts: ["high"] }] } });
    expect((await own(catalog) as Awaited<ReturnType<typeof catalog.list>>).map((provider) => [provider.id, provider.available])).toEqual([["codex", false], ["claude", true], ["gemini", false]]);
    expect(codex).not.toHaveBeenCalled();
    // Without Claude a public install still answers on the free model: the reason says so, not "API credits do not serve Nous".
    const none = createNousProviderCatalog({ publicCredentialHost: true, listAccounts: async () => ({ data: [] }) });
    expect((await none.list()).find((provider) => provider.id === "claude")).toMatchObject({ available: false, reason: NOUS_PUBLIC_NO_CLAUDE });
    // A Nous Cloud box never promises the free model (operator 29/11 nous_msg:7600fd2e).
    const box = createNousProviderCatalog({ publicCredentialHost: true, nousCloudBox: true, listAccounts: async () => ({ data: [] }) });
    expect((await box.list()).find((provider) => provider.id === "claude")).toMatchObject({ available: false, reason: NOUS_CLOUD_NO_CLAUDE });
    expect(NOUS_CLOUD_NO_CLAUDE).not.toMatch(/free|opencode/i);
  });

  it("does not advertise an active embeddings-only OpenAI account as a working Nous provider", async () => {
    const catalog = createNousProviderCatalog({ listAccounts: accountReader(active("OPENAI_API", "api")), authHeaders: async () => ({}),
      fetchImpl: (async () => new Response(JSON.stringify({ data: [{ id: "text-embedding-3-small" }, { id: "gpt-image-1" }, { id: "whisper-1" }] }))) as typeof fetch });
    expect((await catalog.list()).find((provider) => provider.id === "openai")).toBeUndefined();
  });

  it("validates provider, model and effort together, and rechecks current account availability", async () => {
    let enabled = true;
    const loader = vi.fn(async () => [astra]);
    const catalog = createNousProviderCatalog({ listAccounts: async () => ({ data: enabled ? [active("CODEX")] : [] }), modelLoaders: { codex: loader } });
    await expect(catalog.validate({ provider: "codex", model: astra.id, effort: "high" })).resolves.toBeUndefined();
    await expect(catalog.validate({ provider: "codex", model: "claude-opus-5-5", effort: "high" })).rejects.toMatchObject({ statusCode: 400 });
    await expect(catalog.validate({ provider: "codex", model: astra.id, effort: "max" })).rejects.toThrow("reasoning effort");
    enabled = false;
    await expect(catalog.validate({ provider: "codex", model: astra.id, effort: "high" })).rejects.toThrow("No active");
    expect(loader).toHaveBeenCalledTimes(1);

    const geminiFlash = { id: "gemini-3.8-flash-high", label: "Gemini 3.8 Flash (High)", efforts: ["none"] };
    const geminiCatalog = createNousProviderCatalog({ listAccounts: async () => ({ data: [active("ANTIGRAVITY")] }), modelLoaders: { gemini: async () => [geminiFlash] } });
    await expect(geminiCatalog.validate({ provider: "gemini", model: geminiFlash.id, effort: "none" })).resolves.toBeUndefined();
    await expect(geminiCatalog.validate({ provider: "gemini", model: geminiFlash.id, effort: "high" })).resolves.toBeUndefined();
  });

  it("coalesces model discovery, expires model metadata and removes a retired model", async () => {
    let time = 0;
    const loader = vi.fn().mockResolvedValueOnce([astra]).mockResolvedValueOnce([]);
    const catalog = createNousProviderCatalog({ listAccounts: accountReader(active("CODEX")), modelLoaders: { codex: loader }, now: () => time });
    const [a, b] = await Promise.all([catalog.list(), catalog.list()]);
    expect(a[0].models).toEqual(b[0].models);
    expect(loader).toHaveBeenCalledTimes(1);
    time = 30_001;
    expect((await catalog.list())[0]).toMatchObject({ available: false, models: [] });
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it("validates the selected provider without waiting for other provider catalogs", async () => {
    const unrelated = vi.fn(() => new Promise<never>(() => {}));
    const catalog = createNousProviderCatalog({ listAccounts: accountReader(active("CODEX"), active("CLAUDE")),
      modelLoaders: { codex: async () => [astra], claude: unrelated } });
    await expect(catalog.validate({ provider: "codex", model: astra.id, effort: "high" })).resolves.toBeUndefined();
    expect(unrelated).not.toHaveBeenCalled();
  });

  it("reads an Antigravity route's room from its quota group and names the reset of a pool's full windows (17/11)", async () => {
    const at = Date.parse("2026-11-17T13:00:00Z");
    const w = (usedPercent: number, resetAt: string) => ({ usedPercent, resetAt });
    const pro = { ...active("ANTIGRAVITY"), quotaGroups: [{ key: "claude", primaryWindow: w(0, "2026-11-17T17:41:00Z"), secondaryWindow: w(100, "2026-11-18T01:16:00Z") },
      { key: "gemini", primaryWindow: w(100, "2026-11-20T23:19:00Z"), secondaryWindow: w(100, "2026-11-21T03:43:00Z") }] };
    // Its Argon 5-hour bucket full, its week at 98%: Flash answered here.
    const free = { ...pro, quotaGroups: [pro.quotaGroups[0], { key: "gemini", primaryWindow: w(100, "2026-11-24T05:21:00Z"), secondaryWindow: w(98.3, "2026-11-24T05:21:00Z") }] };
    const codex = { ...active("CODEX"), status: "RATE_LIMITED", primaryWindow: w(0, "2026-11-17T17:47:00Z"), secondaryWindow: w(100, "2026-11-21T01:45:00Z") };
    const gemini = async () => [{ id: "gemini-4-argon-high", label: "Argon", efforts: ["none"] }, { id: "gemini-4-hydrogen-high", label: "Hydrogen", efforts: ["none"] },
      { id: "gemini-pro-orchestrator-g1-pro", label: "Orchestrator", efforts: ["none"] }, { id: "gemini-3.8-flash-high", label: "Flash", efforts: ["none"] },
      { id: "claude-sonnet-5-5-medium", label: "Sonnet", efforts: ["none"] }];
    const catalog = createNousProviderCatalog({ listAccounts: async () => ({ data: [pro, free, codex] }), modelLoaders: { gemini, codex: async () => [astra] }, now: () => at });
    const routes = Object.fromEntries(((await catalog.list())[0].routes ?? []).map((route) => [route.route, route]));
    expect(routes.ANTIGRAVITY).toMatchObject({ available: false, resetAt: "2026-11-21T03:43:00.000Z" });
    expect(routes.ANTIGRAVITY_FLASH).toMatchObject({ available: true, resetAt: null });
    expect(routes.ANTIGRAVITY_CLAUDE).toMatchObject({ available: false, resetAt: "2026-11-18T01:16:00.000Z" });
    expect(routes.CODEX).toMatchObject({ available: false, resetAt: "2026-11-21T01:45:00.000Z" });
    const fullRoutes = Object.fromEntries((await catalog.routes()).map((route) => [route.route, route]));
    expect(fullRoutes.ANTIGRAVITY_FLASH?.models.map((m) => m.id)).toEqual(["gemini-3.8-flash-high"]);
    const openPro = { ...pro, quotaGroups: [pro.quotaGroups[0], { key: "gemini", primaryWindow: w(20, "2026-11-20T23:19:00Z"), secondaryWindow: w(10, "2026-11-21T03:43:00Z") }] };
    const openCatalog = createNousProviderCatalog({ listAccounts: async () => ({ data: [openPro] }), modelLoaders: { gemini }, now: () => at });
    const openRoutes = Object.fromEntries((await openCatalog.routes()).map((route) => [route.route, route]));
    expect(openRoutes.ANTIGRAVITY?.models.map((m) => m.id)).toEqual(["gemini-4-argon-high", "gemini-4-hydrogen-high"]);

    // When Argon quota is exhausted (100%), ANTIGRAVITY falls back cleanly to Hydrogen and stays available
    const argonSpentPro = { ...pro, quotaGroups: [
      pro.quotaGroups[0],
      { key: "argon", primaryWindow: w(100, "2026-11-20T23:19:00Z"), secondaryWindow: w(100, "2026-11-21T03:43:00Z") },
      { key: "gemini", primaryWindow: w(20, "2026-11-20T23:19:00Z"), secondaryWindow: w(10, "2026-11-21T03:43:00Z") }
    ] };
    const argonSpentCatalog = createNousProviderCatalog({ listAccounts: async () => ({ data: [argonSpentPro] }), modelLoaders: { gemini }, now: () => at });
    const argonSpentRoutes = Object.fromEntries((await argonSpentCatalog.routes()).map((route) => [route.route, route]));
    expect(argonSpentRoutes.ANTIGRAVITY).toMatchObject({ available: true });
    expect(argonSpentRoutes.ANTIGRAVITY?.models.map((m) => m.id)).toEqual(["gemini-4-hydrogen-high"]);

    // Operator 22/11 c74c7453: a catalog with Neon serves Neon, never Argon; the Neon orchestrator stays out of both routes.
    const withNeon = async () => [...await gemini(), { id: "gemini-4-neon-high", label: "Neon", efforts: ["none"] }, { id: "gemini-pro-orchestrator-neon", label: "Orchestrator", efforts: ["none"] }];
    const neonRoutes = Object.fromEntries((await createNousProviderCatalog({ listAccounts: async () => ({ data: [openPro] }), modelLoaders: { gemini: withNeon }, now: () => at }).routes()).map((route) => [route.route, route]));
    expect(neonRoutes.ANTIGRAVITY?.models.map((m) => m.id)).toEqual(["gemini-4-hydrogen-high", "gemini-4-neon-high"]);
    expect(neonRoutes.ANTIGRAVITY_FLASH?.models.map((m) => m.id)).toEqual(["gemini-3.8-flash-high"]);
  });
});
