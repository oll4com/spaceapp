import { readFile } from "node:fs/promises";
import { antigravityModelRequiresPaidPlan, GATEWAY_DEFAULT_PROVIDER_ORDER, isGatewayFreePlan, NOUS_AZURE_MODEL, NOUS_FREE_POOLS, NOUS_PROVIDER_GATEWAY, NOUS_PROVIDER_NAMES, NOUS_SPACE_AUTO, NOUS_SPACE_ROUTES, nousModelLabel, type GatewayApiBudgetPace, type GatewayProviderOrder, type NousRoute,
  type GatewayProviderRoute, type NousProvider, type NousProviderModel, type NousProviderOption } from "@space/contracts";
import type { SpaceRoute } from "./space-provider.js";
import { CODEX_LB_BASE_URL, codexAuthHeaders } from "../asteroids-arena/providers.js";
import { SPACE_INSTALL_ROOT } from "@space/contracts";
import { staticFreePools, type RankedFreePool } from "@space/gateway";

type CatalogProvider = Exclude<NousProvider, "space"> | "azure";
type Window = { resetAt?: string | null; usedPercent?: number | null } | null | undefined;
type CatalogAccount = { id?: string; provider: string; status: string; planType?: string | null; primaryWindow?: Window; secondaryWindow?: Window;
  quotaGroups?: Array<{ key: string; primaryWindow?: Window; secondaryWindow?: Window }> };
type ModelLoader = () => Promise<NousProviderModel[]>;
export interface NousProviderCatalogOptions {
  /** Sanitized gateway account metadata, never credentials. Re-read on every selection and validation. */
  listAccounts?: () => Promise<{ data: CatalogAccount[] }>;
  /** Azure deployments visible to the Nous runner's key. */
  azureCatalog?: () => Promise<unknown>;
  /** Claude API key monthly budget pace from Space Gateway. */
  apiBudget?: () => Promise<GatewayApiBudgetPace | null>;
  /** Public credential containers currently implement only Claude's Nous tool loop. */
  publicCredentialHost?: boolean;
  /** A Nous Cloud box (managedBox): never offers OpenCode's free model. */
  nousCloudBox?: boolean;
  modelLoaders?: Partial<Record<CatalogProvider, ModelLoader>>;
  /** Space Gateway's provider order (settings `providerOrder`) for the Space provider; default the operator's first order. */
  providerOrder?: () => Promise<GatewayProviderOrder>;
  /** A Space route's cool-down after a refusal (space-provider.ts), shown as its reason. */
  cooling?: (route: NousRoute) => { until: string; reason: string } | null;
  /** The free pools in order with their models (the daily ranking, @space/gateway nous-model-ranking.ts); default NOUS_FREE_POOLS' own. */
  freePools?: () => Promise<RankedFreePool[]>;
  /** Nous's Bedrock tokens this UTC day and its daily cap (settings `bedrockDailyTokens`); unread, the Gateway's own Bedrock day cap still stops spend. */
  bedrockToday?: () => Promise<{ used: number; cap: number }>;
  fetchImpl?: typeof fetch;
  authHeaders?: () => Promise<Record<string, string>>;
  readFileImpl?: (path: string) => Promise<string>;
  now?: () => number;
  cacheMs?: number;
}

const PROVIDERS = (Object.keys(NOUS_PROVIDER_NAMES) as NousProvider[]).map((id) => ({ id, name: NOUS_PROVIDER_NAMES[id], gateway: NOUS_PROVIDER_GATEWAY[id] }));
const AZURE = { id: "azure", name: NOUS_SPACE_ROUTES.AZURE_OPENAI.name, gateway: "AZURE_OPENAI" } as const;
/**
 * Each Space route's own provider option; the OpenCode route reads the Claude catalog but runs on the API-key account.
 */
const ROUTE_PROVIDER: Partial<Record<GatewayProviderRoute, CatalogProvider>> = {
  CLAUDE: "claude", CODEX: "codex", CLAUDE_OPENCODE: "claude", AZURE_OPENAI: "azure", ANTIGRAVITY: "gemini", ANTIGRAVITY_FLASH: "gemini", ANTIGRAVITY_CLAUDE: "gemini",
  BEDROCK: "claude"
};
// The thinking budgets the OpenCode runner maps (scripts/space-opencode-nous-turn.mjs).
const OPENCODE_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
// Operator 8/12 (nous_msg:cafa6e87): Nous on Bedrock runs Opus 4.6 (auto's top class) and Sonnet 4.6 (balanced and light), its own list, not the Claude catalog's.
// shortcut: 5.5 left out while AWS holds it at quota 0 (gateway-bedrock-reserve.md), add it here once AWS serves it.
const BEDROCK_NOUS_MODELS: NousProviderModel[] = ["claude-opus-4-6", "claude-sonnet-4-6"].map((id) => ({ id, label: nousModelLabel(id), efforts: OPENCODE_EFFORTS }));
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/+-]{0,159}$/;
const EFFORTS = new Set(["none", "minimal", "low", "medium", "high", "xhigh", "max"]);
const GEMINI_MODELS_FILE = `${SPACE_INSTALL_ROOT}/var/gemini-models.last-good.json`;
const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const string = (value: unknown): string => typeof value === "string" ? value.trim() : "";

function modelRows(value: unknown): Record<string, unknown>[] {
  const body = object(value);
  const rows = body?.models ?? body?.data;
  return Array.isArray(rows) ? rows.map(object).filter((row): row is Record<string, unknown> => row !== null) : [];
}

function cleanModels(models: NousProviderModel[]): NousProviderModel[] {
  const seen = new Set<string>();
  return models.flatMap((model) => {
    const id = string(model.id);
    const efforts = [...new Set(model.efforts.filter((effort) => EFFORTS.has(effort)))];
    if (!MODEL_ID.test(id) || seen.has(id) || !efforts.length) return [];
    seen.add(id);
    return [{ id, label: string(model.label).slice(0, 160) || id, efforts }];
  });
}

function codexModels(payload: unknown): NousProviderModel[] {
  return modelRows(payload).flatMap((row) => {
    if (row.visibility === "hide" || row.supports_tools === false || row.supports_function_calling === false) return [];
    const levels = row.supported_reasoning_levels ?? row.supportedReasoningEfforts;
    const efforts = Array.isArray(levels) ? levels.map((level) => string(object(level)?.effort ?? object(level)?.reasoningEffort ?? level)) : [];
    // Missing reasoning metadata is not evidence that an arbitrary effort will work.
    return [{ id: string(row.slug ?? row.id), label: string(row.display_name ?? row.displayName ?? row.name), efforts }];
  });
}

function claudeModels(payload: unknown): NousProviderModel[] {
  return modelRows(payload).filter((row) => /^claude-/.test(string(row.id))).map((row) => ({
    id: string(row.id), label: string(row.display_name ?? row.displayName),
    // The native Claude Code runner accepts these effort levels; Anthropic's listing has no effort field.
    efforts: ["low", "medium", "high", "xhigh", "max"]
  }));
}

/** Live gateway catalogs and the native Gemini catalog snapshot; never an installed-CLI or hardcoded-model inventory. */
/** Clean-install lab 23/11: a public install without Claude still answers (wiring.ts, free OpenCode model) and takes an Anthropic API key. */
export const NOUS_PUBLIC_NO_CLAUDE = "Claude Code is not signed in, so Nous answers on OpenCode's free model (the Getting Started pane's). For a stronger Nous, sign in to Claude Code under the CLI providers, or add an Anthropic API key (credentials set claude).";
/** A Nous Cloud box has no free model (operator 29/11 nous_msg:7600fd2e): without Claude Code its turns run on the box's Space Gateway key. */
export const NOUS_CLOUD_NO_CLAUDE = "Claude Code is not signed in, so Nous answers through Nous Cloud's own Claude and Gemini access.";
export function createNousProviderCatalog(options: NousProviderCatalogOptions = {}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const authHeaders = options.authHeaders ?? codexAuthHeaders;
  const read = options.readFileImpl ?? ((path: string) => readFile(path, "utf8"));
  const now = options.now ?? Date.now;
  const cacheMs = options.cacheMs ?? 30_000;
  const cached = new Map<CatalogProvider, { at: number; models: NousProviderModel[] }>();
  const pending = new Map<CatalogProvider, Promise<NousProviderModel[]>>();

  async function gateway(path: string, headers: Record<string, string> = {}): Promise<unknown> {
    const response = await fetchImpl(`${CODEX_LB_BASE_URL}${path}`, {
      headers: { ...await authHeaders(), ...headers }, signal: AbortSignal.timeout(15_000), redirect: "error"
    });
    if (!response.ok) throw new Error("Provider model catalog is unavailable.");
    return response.json();
  }
  const loaders: Record<CatalogProvider, ModelLoader> = {
    codex: options.modelLoaders?.codex ?? (async () => {
      try {
        return codexModels(await gateway("/backend-api/codex/models"));
      } catch {
        return codexModels(await gateway("/v1/models"));
      }
    }),
    azure: options.modelLoaders?.azure ?? (async () => codexModels(await options.azureCatalog?.())
      .filter((model) => model.id === NOUS_AZURE_MODEL).map((model) => ({ ...model, efforts: model.efforts.filter((effort) => OPENCODE_EFFORTS.includes(effort)) }))),
    claude: options.modelLoaders?.claude ?? (async () => claudeModels(await gateway("/v1/models?limit=100", {
      "anthropic-version": "2023-06-01", "user-agent": "claude-code/space-nous-catalog"
    }))),
    gemini: options.modelLoaders?.gemini ?? (async () => {
      let payload: Record<string, unknown> | null = null;
      try {
        payload = object(JSON.parse(await read(GEMINI_MODELS_FILE)));
      } catch { /* missing or invalid snapshot */ }
      const models = string(payload?.models).split("\n").flatMap((line) => {
        const [id, label] = line.split("\t").map((part) => part.trim());
        // This native runner targets Gemini and Antigravity's Claude models. Thinking variants are encoded in the native model id.
        // format: id-prefix
        return id && /^(?:gemini|claude)-/.test(id) ? [{ id, label: label || id, efforts: ["none"] }] : [];
      });
      if (!models.length) {
        return [
          { id: "gemini-4-neon", label: "Gemini 4 Neon", efforts: ["none"] },
          { id: "gemini-4-neon-high", label: "Gemini 4 Neon (High)", efforts: ["none"] },
          { id: "gemini-4-hydrogen-high", label: "Gemini 4 Hydrogen (High)", efforts: ["none"] }
        ];
      }
      return models;
    })
  };

  function modelsFor(provider: CatalogProvider): Promise<NousProviderModel[]> {
    const recent = cached.get(provider);
    if (recent && now() - recent.at < cacheMs) return Promise.resolve(recent.models);
    const running = pending.get(provider);
    if (running) return running;
    const result = Promise.resolve().then(loaders[provider]).then(cleanModels).then((models) => {
      if (models.length) cached.set(provider, { at: now(), models });
      else cached.delete(provider);
      return models;
    }).finally(() => pending.delete(provider));
    pending.set(provider, result);
    return result;
  }

  async function accountState() {
    let accounts: CatalogAccount[] = [];
    let accountsAvailable = false;
    try {
      if (options.listAccounts) { accounts = (await options.listAccounts()).data; accountsAvailable = true; }
    } catch { /* No private gateway failure text is included in the public catalog. */ }
    return { accounts, accountsAvailable };
  }

  // Read cached windows only: no upstream probe. A spent weekly window still blocks an expired 5h window.
  function quotaState(account: CatalogAccount) {
    const windows = [account.primaryWindow, account.secondaryWindow].filter((window) => window?.usedPercent != null);
    const expired = (window: Window) => Number.isFinite(Date.parse(window?.resetAt ?? "")) && Date.parse(window!.resetAt!) <= now();
    const blocked = windows.some((window) => window!.usedPercent! >= 100 && !expired(window));
    const reset = windows.some(expired);
    const eligible = account.status === "ACTIVE" || (["RATE_LIMITED", "QUOTA_EXCEEDED"].includes(account.status) && reset);
    return { eligible: eligible && !blocked, ready: eligible && !blocked && windows.length > 0 };
  }

  // The Gemini provider itself offers Gemini models only; Antigravity's Claude models are its own Space route (`antigravityClaude`).
  async function providerOption({ id, name, gateway: provider }: typeof PROVIDERS[number] | typeof AZURE, { accounts, accountsAvailable }: Awaited<ReturnType<typeof accountState>>, antigravityClaude = false, apiKey = false): Promise<NousProviderOption & { code?: string }> {
    const base = { id, name, available: false, models: [] as NousProviderModel[] };
    if (options.publicCredentialHost && id !== "claude") {
      return { ...base, reason: "This installation's credential container does not support this Nous provider yet." };
    }
    if (!accountsAvailable) return { ...base, reason: "The active provider accounts could not be checked.", code: "GATEWAY_UNREACHABLE" };
    const pace = (id === "claude" && apiKey && options.apiBudget) ? await options.apiBudget().catch(() => null) : null;
    const keyBlocked = Boolean(pace?.stop || (typeof pace?.remainingUsd === "number" && pace.remainingUsd <= 0));
    // The key route counts only the API-key account: its Gateway key ("Claude API credits (CLIs)") is scoped to it, so a Max account never serves it (12-10: QUOTA_EXCEEDED key, route still tried).
    const active = accounts.some((account) => account.provider === provider && quotaState(account).eligible
      && (id !== "claude" || (apiKey ? !keyBlocked && account.planType?.toLowerCase() === "api" : account.planType?.toLowerCase() !== "api")));
    const catalog = async () => (await modelsFor(id as CatalogProvider)).filter((model) => antigravityClaude || id !== "gemini" || model.id.startsWith("gemini-"));
    // A provider out of quota keeps its models here so a saved choice on a Space route still validates; `list` hides them (operator rule 4/12).
    const listed = !active && accounts.some((account) => account.provider === provider) ? await catalog().catch(() => []) : [];
    const pooled = id === "claude" || accounts.some((account) => account.provider === provider);
    if (!active) return { ...base, models: listed, ...(pooled ? { code: "usage_limit_reached" } : {}), reason: id === "claude"
      ? (apiKey ? (keyBlocked ? "Claude API monthly budget reached." : accounts.some((account) => account.provider === provider && account.planType?.toLowerCase() === "api")
        ? "The Claude API key is paused or out of quota." : "No Claude API key is connected.") : options.publicCredentialHost ? (options.nousCloudBox ? NOUS_CLOUD_NO_CLAUDE : NOUS_PUBLIC_NO_CLAUDE)
        : "No active Claude subscription account. Claude API credits do not serve Nous.")
      : pooled ? `Its Space Gateway accounts are paused or out of quota.`
      : `No active ${name} account in Space Gateway. Add one under Space Gateway → Accounts.` };
    try {
      const models = await catalog();
      return models.length ? { ...base, models, available: true, reason: null }
        : { ...base, reason: "The provider did not advertise a supported Nous model." };
    } catch {
      return { ...base, reason: "The provider model catalog is unavailable.", code: "GATEWAY_UNREACHABLE" };
    }
  }

  /** When the first of a pool's accounts is back: the last reset of its full windows, an unknown use counting as full (17/11: Codex said back at its 5h reset, its week full to 21/11). */
  function poolReset(accounts: CatalogAccount[], gateway: string): string | null {
    const at = accounts.filter((account) => account.provider === gateway).map((account) => Math.max(...[account.primaryWindow, account.secondaryWindow]
      .filter((window) => (window?.usedPercent ?? 100) >= 100).map((window) => Date.parse(window?.resetAt ?? "")).filter((value) => Number.isFinite(value) && value > now())))
      .filter(Number.isFinite).sort((a, b) => a - b)[0];
    return at === undefined ? null : new Date(at).toISOString();
  }

  /** Gemini 4 Neon's ids (gemini-4-neon-high…), not the Neon orchestrator's. */
  const NEON = /^gemini-\d+-neon\b/;
  /**
   * 17/11: an Antigravity account's room is its quota group's (Claude routes "claude", Gemini "gemini"), never its empty own windows, which showed
   * spent Argon and Claude ready. The Gemini 5-hour bucket is Argon's (its reset is Argon's): Flash answered with it full, so Flash reads the week only.
   */
  function antigravityView(state: Awaited<ReturnType<typeof accountState>>, route: GatewayProviderRoute): Awaited<ReturnType<typeof accountState>> {
    if (!route.startsWith("ANTIGRAVITY")) return state;
    const key = route === "ANTIGRAVITY_CLAUDE" ? "claude" : route === "ANTIGRAVITY" ? "argon" : "gemini";
    return { ...state, accounts: state.accounts.map((account) => {
      const group = account.provider === "ANTIGRAVITY"
        ? (account.quotaGroups?.find((entry) => entry.key === key) ?? (key === "argon" ? account.quotaGroups?.find((entry) => entry.key === "gemini") : undefined))
        : undefined;
      // 22/11 (c74c7453): Argon's 5-hour window full while Gemini/Neon has room reads the Gemini group too.
      const effectiveGroup = route === "ANTIGRAVITY" && ((group?.primaryWindow?.usedPercent ?? 0) >= 100 || (group?.secondaryWindow?.usedPercent ?? 0) >= 100)
        ? (account.quotaGroups?.find((entry) => entry.key === "gemini") ?? group)
        : group;
      const isFree = isGatewayFreePlan(account.planType);
      return effectiveGroup ? { ...account, primaryWindow: (route === "ANTIGRAVITY_FLASH" || isFree) ? undefined : effectiveGroup.primaryWindow, secondaryWindow: effectiveGroup.secondaryWindow } : account;
    }) };
  }

  /** The Space provider's routes in the Gateway's order, each with its own models (unprefixed), availability and reason. */
  async function routes(state?: Awaited<ReturnType<typeof accountState>>): Promise<SpaceRoute[]> {
    const accounts = state ?? await accountState();
    const order = await (options.providerOrder?.() ?? Promise.resolve(GATEWAY_DEFAULT_PROVIDER_ORDER)).catch(() => GATEWAY_DEFAULT_PROVIDER_ORDER);
    return Promise.all(order.flatMap(({ route, enabled }) => {
      const own = ROUTE_PROVIDER[route as keyof typeof ROUTE_PROVIDER];
      const meta = NOUS_SPACE_ROUTES[route as keyof typeof NOUS_SPACE_ROUTES];
      return own && meta && meta.provider ? [{ route: route as GatewayProviderRoute, enabled, own, provider: meta.provider, meta }] : [];
    }).map(async ({ route, enabled, own, provider, meta }) => {
      const base = { route, name: meta.name, runtime: meta.runtime, prefix: meta.prefix, provider, enabled };
      const view = antigravityView(accounts, route);
      // Operator 17/11 (nous_msg:35d3e36f8d414784bde8e43f): CLAUDE_OPENCODE is a normal route again; only an active key account keeps it available.
      const definition = own === "azure" ? AZURE : PROVIDERS.find((item) => item.id === own)!;
      let option: Pick<NousProviderOption, "available" | "reason" | "models"> & { code?: string } = await providerOption(definition, view, true, route === "CLAUDE_OPENCODE");
      let capResetAt: string | null = null;
      // "No … model" only when the provider itself is up: an unavailable one keeps its own reason (no account, quota, catalog down).
      if (route === "ANTIGRAVITY") {
        const argonGroup = (a: (typeof accounts.accounts)[number]) => a.quotaGroups?.find((g) => g.key === "argon");
        const hasArgonQuota = accounts.accounts.some((a) => a.provider === "ANTIGRAVITY" && (argonGroup(a)?.primaryWindow?.usedPercent ?? 0) < 100 && (argonGroup(a)?.secondaryWindow?.usedPercent ?? 0) < 100);
        const top = option.models.filter((m) => NEON.test(m.id) || m.id.includes("argon") || m.id.includes("hydrogen"));
        // Operator 22/11 c74c7453 («gemini 4 neon και οχι το argon»): Argon only while the catalog has no Neon and Argon has quota.
        const rest = top.filter((m) => !m.id.includes("argon"));
        const models = (top.some((m) => NEON.test(m.id)) || !hasArgonQuota) && rest.length ? rest : top;
        option = { ...option, models, available: option.available && models.length > 0,
          reason: models.length || !option.available ? option.reason : "No Argon model in provider catalog." };
      } else if (route === "ANTIGRAVITY_FLASH") {
        const flash = option.models.filter((m) => m.id.startsWith("gemini-") && !NEON.test(m.id) && !m.id.includes("argon") && !m.id.includes("hydrogen") && !m.id.includes("orchestrator"));
        option = { ...option, models: flash, available: option.available && flash.length > 0,
          reason: flash.length || !option.available ? option.reason : "No 3.8 Flash model in provider catalog." };
      } else if (route === "ANTIGRAVITY_CLAUDE") {
        const paidActive = view.accounts.some((account) => account.provider === "ANTIGRAVITY" && !isGatewayFreePlan(account.planType) && quotaState(account).eligible);
        const claude = option.models.filter((m) => m.id.startsWith("claude-") && (paidActive || !antigravityModelRequiresPaidPlan(m.id)));
        option = { ...option, models: claude, available: option.available && claude.length > 0,
          reason: claude.length || !option.available ? option.reason : "No Claude model in the Antigravity catalog." };
      } else if (route === "BEDROCK") {
        // Bedrock has its own pool accounts and model list; override the Claude catalog's availability check.
        const bedrockActive = accounts.accounts.some((a) => a.provider === "BEDROCK" && quotaState(a).eligible);
        const today = bedrockActive ? await options.bedrockToday?.().catch(() => null) ?? null : null;
        const spent = today !== null && today.used >= today.cap;
        const millions = (tokens: number) => `${(tokens / 1e6).toFixed(1)}M`;
        if (spent) { const day = new Date(now()); capResetAt = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() + 1)).toISOString(); }
        option = { ...option, models: BEDROCK_NOUS_MODELS, available: bedrockActive && !spent,
          code: spent || (!bedrockActive && accounts.accounts.some((a) => a.provider === "BEDROCK")) ? "usage_limit_reached" : undefined,
          reason: !bedrockActive
            ? (accounts.accounts.some((a) => a.provider === "BEDROCK") ? "Its Space Gateway accounts are paused or out of quota."
              : "No active Bedrock account in Space Gateway. Add one under Space Gateway → Accounts.")
            : today ? `${spent ? "Nous's daily Bedrock token cap reached" : "Nous today"}: ${millions(today.used)} of ${millions(today.cap)} tokens` : null };
      }
      const pool = accounts.accounts.filter((account) => account.provider === definition.gateway
        && (route !== "CLAUDE" || account.planType?.toLowerCase() !== "api"));
      const quota = route === "CLAUDE" || route === "CODEX" ? {
        ready: pool.some((account) => quotaState(account).ready),
        // Include effective readiness so crossing a cached reset changes the evidence without fetching upstream.
        key: JSON.stringify(pool.map((account) => [account.id, account.status, account.primaryWindow, account.secondaryWindow, quotaState(account)]).sort())
      } : undefined;
      const cool = options.cooling?.(route);
      const resetAt = cool?.until ?? (route === "BEDROCK" ? capResetAt : route === "CLAUDE_OPENCODE" ? null : poolReset(view.accounts, definition.gateway));
      return { ...base, ...option, name: meta.name, quota, reason: option.available && cool ? `Cooling down after a refusal: ${cool.reason.slice(0, 200)}` : option.reason, resetAt: option.available && !cool ? null : resetAt };
    })).then(async (own) => {
      // The granted and free pools after every declared route (operator 7/12 evening: GLM after Claude, OpenCode, Codex), in the daily ranking's
      // order and models (operator 8/12). Only pools with an active account are listed: the others would only crowd Settings.
      const ranked = options.publicCredentialHost || !accounts.accountsAvailable ? [] : await (options.freePools ?? (async () => staticFreePools()))().catch(staticFreePools);
      const free = ranked
        .filter(({ pool }) => accounts.accounts.some((account) => account.provider === pool && (account.status === "ACTIVE" || account.status === "RATE_LIMITED")))
        .map(({ pool, model }): SpaceRoute => {
          const { prefix, name } = NOUS_FREE_POOLS[pool];
          const cool = options.cooling?.(pool);
          return { route: pool, name, runtime: "OpenCode (free pool)", prefix, provider: "opencode", enabled: true, free: true, available: true,
            models: [{ id: model, label: model, efforts: OPENCODE_EFFORTS }], reason: cool ? `Cooling down after a refusal: ${cool.reason.slice(0, 200)}` : null, resetAt: cool?.until ?? null };
        });
      return [...own, ...free];
    });
  }

  async function spaceOption(state: Awaited<ReturnType<typeof accountState>>, everyRoute = false): Promise<NousProviderOption> {
    const all = await routes(state);
    const usable = all.filter((route) => route.available || Boolean(options.cooling?.(route.route)));
    const auto = usable.some((route) => route.enabled)
      ? Object.entries(NOUS_SPACE_AUTO).map(([id, entry]) => ({ id, label: entry.label, efforts: ["auto", "low", "medium", "high", "xhigh", "max"] })) : [];
    const seen = new Set<string>();
    // Operator rule 4/12 (space_memory:88f3f39e, replaces 24/11 f1fdc799): a route no account can serve lists no model until it has room again;
    // saving settings still accepts every route's models (`everyRoute`), so a saved choice on a route out of room never blocks a save.
    const models = [...auto, ...(everyRoute ? all : usable).flatMap((route) => route.models.map((model) => ({ id: `${route.prefix}:${model.id}`,
      label: `${model.label} · ${route.name}`, efforts: model.efforts })))]
      .filter((model) => {
        if (seen.has(model.id)) return false;
        seen.add(model.id);
        return true;
      });
    return { id: "space", name: NOUS_PROVIDER_NAMES.space, available: usable.length > 0 && models.length > 0, models,
      reason: usable.length ? null : options.publicCredentialHost ? "This installation's credential container does not support this Nous provider yet."
        : `No Space Gateway route can serve now: ${all.map((route) => `${route.name}: ${route.reason ?? "off"}`).join("; ")}`,
      routes: all.map(({ route, name, runtime, enabled, available, reason, resetAt }) => ({ route, name, runtime, enabled, available, reason, resetAt: resetAt ?? null })) };
  }

  async function list(): Promise<NousProviderOption[]> {
    const state = await accountState();
    // Operator rule 4/12 (space_memory:88f3f39e): a provider no account can serve lists no model; a saved choice shows as "(unavailable)".
    return Promise.all(PROVIDERS.map(async (provider) => provider.id === "space" ? spaceOption(state)
      : providerOption(provider, state).then(({ code: _code, ...option }) => option.available ? option : { ...option, models: [] })));
  }

  async function validate(choice: { provider: string; model: string; effort: string }): Promise<void> {
    // A slow unrelated model catalog must never delay an otherwise valid turn.
    const definition = PROVIDERS.find((item) => item.id === choice.provider);
    const provider: (NousProviderOption & { code?: string }) | undefined = !definition ? undefined : definition.id === "space" ? await spaceOption(await accountState(), true) : await providerOption(definition, await accountState());
    const reject = (message: string, code?: string): never => { throw Object.assign(new Error(message), { statusCode: 400, ...(code ? { code } : {}) }); };
    if (!provider?.available) reject(provider?.reason ?? "This Nous provider is not available.", provider?.code);
    const model = provider!.models.find((item) => item.id === choice.model);
    if (!model) reject("The selected model is not available from this Nous provider.");
    const effort = (model!.efforts.length === 1 && model!.efforts[0] === "none") ? "none" : choice.effort;
    if (!model!.efforts.includes(effort)) reject("The selected reasoning effort is not supported by this Nous model.");
  }

  return { list, validate, routes: () => routes() };
}
