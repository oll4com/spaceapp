import { z } from "zod";
import { nousPaneBoardSettingsSchema } from "./nous-pane-board.js";
import { nousLiveVoiceChoiceSchema } from "./nous-live.js";
import { planWaitsOnKindSchema } from "./plan-map.js";
import { nousGoalsSettingsSchema } from "./nous-goals.js";
import { groupPatchSchema, patchSchema } from "./partial-update.js";
import { orderedRange } from "./range-rules.js";
import { mailComposeInputSchema } from "./mail-copilot.js";
import type { GatewayProviderRoute } from "./gateway.js";

/** Where a headless CLI turn calls its Space tools (Nous's, or a Dot's on Claude Code); the launchers accept only this path. */
export const NOUS_MCP_PATH = "/api/cli/nous/mcp";

/** Nous reads the owner's saved provider, model and effort for every turn (operator request 2026-10-29). */
export const NOUS_MODEL_ID = "gpt-6-astra";
export const NOUS_EFFORT = "high";
/**
 * Technical bound on a Nous turn's system text (persona and shell note), checked by the worker and both runners: Claude Code takes it as
 * one --append-system-prompt argument and Linux caps one argument at 131,072 bytes (Greek takes two a character). Stable 31/10 13:10 UTC:
 * the persona grew past the old 20,000 and every turn failed "Invalid system prompt."
 */
export const NOUS_SYSTEM_MAX_CHARS = 60_000;
/**
 * Technical bound on a Nous turn's prompt (model context), checked by the worker: Claude's 200,000-token window less the persona and
 * tool schemas (about 30,000 tokens) must leave the larger half to the turn's tool answers, so the prompt gets about 50,000 tokens:
 * 150,000 characters (English about 4 a token, Greek about 2). The API first selects named sections whole within this bound
 * (NOUS_PROMPT_BUDGET_CHARS, retrieval.ts), then fits what can never leave to it at line boundaries (prompt-budget.ts), every cut named
 * with how to read the rest. The worker and every runner (space-codex-, space-chat-, space-gemini-nous-turn.mjs) check the same number. Stable 1/11: 34 operator turns failed "Invalid prompt." at 05:45-07:33 UTC, then 59 of 68 at 09:33-10:00 UTC
 * past the old 400,000 bound; the day before cost $1,124 over 569 turns on that size.
 */
export const NOUS_PROMPT_MAX_CHARS = 150_000;
/**
 * Operator 17/12 (nous_msg:5d1f6715e8b94658967e2aa4, plan clipboard:TSRt6U3FDZof step 6: "90k"): the prompt budget of an INBOX, STANDING,
 * GOAL or DECISION turn; every one sat at the 150,000 bound. Operator turns too since 22/12 (operator, plan clipboard:y53qIzTT8fWv step 10: "Α"). Guard: nous-prompt-budget.test.ts.
 * INBOX turns back to NOUS_PROMPT_MAX_CHARS after the 24 h A/B (19/12, nous_msg:68b43fa175c747f09571ac11): unhandled must items a turn 3.50 at 90k vs 1.19 at 150k.
 */
export const NOUS_BACKGROUND_PROMPT_CHARS = 90_000;
// "space" (operator 3/11 15:03 BKK, plan clipboard:52W5YTibb65k): every Space Gateway provider in one, in the Gateway's provider order.
export const NOUS_PROVIDERS = ["space", "codex", "claude", "gemini"] as const;
export type NousProvider = typeof NOUS_PROVIDERS[number];
/** What a worker turn runs on: a single provider, or "opencode" (Claude on the API-key account, run by OpenCode). */
export type NousRunProvider = Exclude<NousProvider, "space"> | "opencode";
/** The Space Gateway pool each Nous provider runs on; every Nous turn goes through Space Gateway ("SPACE": all of them, by the order). */
export const NOUS_PROVIDER_GATEWAY: Record<NousProvider, string> = {
  space: "SPACE", codex: "CODEX", claude: "CLAUDE", gemini: "ANTIGRAVITY"
};
export const NOUS_PROVIDER_NAMES: Record<NousProvider, string> = {
  space: "Space (all providers)", codex: "Codex (OpenAI)", claude: "Claude (Anthropic)", gemini: "Gemini (Antigravity)"
};
export const NOUS_AZURE_MODEL = "gpt-6.2-sol";
/**
 * The Space provider's routes: the prefix of their namespaced model ids ("codex:gpt-6-astra"; a colon,
 * as provider ids such as OpenRouter's carry slashes), the provider and runtime that run them.
 * A namespaced model is explicit: it runs on its route only and an exhausted route is reported, never silently replaced. The "auto" models
 * follow the Gateway's provider order and say which route served the turn.
 */
/** `provider` null: a Space Gateway route Nous has no runner for (the free key pools); Nous's Space provider leaves it out. */
export const NOUS_SPACE_ROUTES: Record<GatewayProviderRoute, { prefix: string; provider: NousRunProvider | null; name: string; runtime: string }> = {
  CLAUDE: { prefix: "claude", provider: "claude", name: "Claude", runtime: "Claude Code" },
  CODEX: { prefix: "codex", provider: "codex", name: "Codex", runtime: "Codex" },
  CLAUDE_OPENCODE: { prefix: "opencode-claude", provider: "opencode", name: "Claude via OpenCode", runtime: "OpenCode" },
  AZURE_OPENAI: { prefix: "azure", provider: "opencode", name: "Azure OpenAI", runtime: "OpenCode" },
  ANTIGRAVITY: { prefix: "gemini", provider: "gemini", name: "Gemini 4 (Antigravity)", runtime: "Gemini (native)" },
  ANTIGRAVITY_FLASH: { prefix: "gemini-flash", provider: "gemini", name: "Gemini Flash (Antigravity)", runtime: "Gemini (native)" },
  // The Claude models Antigravity serves (its "Claude · GPT" quota group), run by the same native Gemini runner (operator 8/11).
  ANTIGRAVITY_CLAUDE: { prefix: "antigravity-claude", provider: "gemini", name: "Claude (Antigravity)", runtime: "Gemini (native)" },
  BEDROCK: { prefix: "bedrock", provider: "opencode", name: "Claude on Amazon Bedrock (AWS credits)", runtime: "OpenCode" },
  VERTEX: { prefix: "vertex", provider: null, name: "Claude on Google Vertex AI (Google Cloud credits)", runtime: "Space Gateway only" },
  // No Nous turn runs on it (provider null, operator rule 13/11): Space Gateway clients and the approved internal tasks only.
  LOCAL: { prefix: "local", provider: null, name: "SpaceApp Model (local CPU)", runtime: "Space Gateway only" }
};
/**
 * Granted and free pools for Nous's background and helper turns only, in this order after every declared route (operator 7/12 evening; usage order
 * engproj:SiDVGd-Gsj52; supersedes rule 13/11). Keyed by Space Gateway account provider; OpenCode runs `<prefix>:<model>` on `/pools/<slug>`
 * with the nous-free-pools key. Each model answered a tool call 7/12. Out: Inception (402), AMD (access expired), Cloudflare (`@cf/` ids fail
 * the model id shape), Free.ai, Mistral and AgentRouter (not in the nous-free-pools key's scope). The daily ranking (apps/api/src/nous/model-ranking.ts)
 * replaces this order and these models once it has run; they stay the fallback.
 */
export const NOUS_FREE_POOLS = {
  ADAPTION: { prefix: "adaption", slug: "adaption", name: "Adaption Labs (granted)", model: "deepseek-v4.1-flash-1017" },
  ZAI: { prefix: "zai", slug: "zai", name: "Z.AI", model: "glm-5.4" },
  NVIDIA: { prefix: "nvidia", slug: "nvidia", name: "NVIDIA (free)", model: "nvidia/nemotron-3.5-lightning-30b-a3b" },
  OVH: { prefix: "ovh", slug: "ovh", name: "OVH (free)", model: "gpt-oss-120b" },
  GOOGLE_AI: { prefix: "google", slug: "gemini", name: "Gemini API (free)", model: "gemini-3-flash-preview" },
  GROQ: { prefix: "groq", slug: "groq", name: "Groq (free)", model: "openai/gpt-oss-120b" }
} as const;
export type NousFreePool = keyof typeof NOUS_FREE_POOLS;
/** A Space route Nous tries: a Gateway route or a free pool. */
export type NousRoute = GatewayProviderRoute | NousFreePool;
/** The free pool a namespaced id ("adaption:deepseek-v4.1-flash-1017") runs on, else null. */
export const nousFreePoolOf = (id: string): NousFreePool | null =>
  (Object.keys(NOUS_FREE_POOLS) as NousFreePool[]).find((pool) => id.startsWith(`${NOUS_FREE_POOLS[pool].prefix}:`)) ?? null;
/** Auto models of the Space provider and the tier each asks every route for (3: Opus/Astra class, 2: Sonnet/Sol class, 1: Haiku/Luna class). */
export const NOUS_SPACE_AUTO: Record<string, { tier: 1 | 2 | 3; label: string }> = {
  auto: { tier: 3, label: "Auto: best model for you and decisions, balanced in the background, Gateway order" },
  "auto-balanced": { tier: 2, label: "Auto: balanced model, Gateway order" },
  "auto-light": { tier: 1, label: "Auto: light model, Gateway order" }
};
/** A Space model id read: an auto tier, or a route and that route's own model id; null for anything else. */
export function nousSpaceModel(model: string): { auto: 1 | 2 | 3 } | { route: GatewayProviderRoute; model: string } | null {
  const auto = NOUS_SPACE_AUTO[model];
  if (auto) return { auto: auto.tier };
  const colon = model.indexOf(":");
  if (colon < 0 || colon >= model.length - 1) return null;
  const prefix = model.slice(0, colon);
  const target = model.slice(colon + 1);
  // format: id-prefix
  if (prefix === "gemini" && /flash/i.test(target)) {
    return { route: "ANTIGRAVITY_FLASH", model: target };
  }
  const route = (Object.keys(NOUS_SPACE_ROUTES) as GatewayProviderRoute[]).find((key) => NOUS_SPACE_ROUTES[key].prefix === prefix);
  return route ? { route, model: target } : null;
}
/** Model class: 3 Opus/Fable/Astra/Argon/Hydrogen, 1 Haiku/Luna/Flash-low and other light models, 2 the rest (Nous's Space provider and Gateway /pools/space). */
export function nousModelTier(model: string): 1 | 2 | 3 {
  // format: id-prefix
  if (/opus|fable|astra|gemini-\d+-neon|argon|hydrogen/i.test(model)) return 3;
  // "mini" only as its own part of the id: "gemini" holds it too.
  // format: id-prefix
  if (/haiku|luna|flash-low|(?:^|[-_/])(?:mini|nano|lite)(?:$|[-_.:])|[:/]free\b/i.test(model)) return 1;
  return 2;
}
// Operator 22/11 c74c7453: Gemini 4 Neon before Argon. Antigravity's Claude ids carry their effort (claude-opus-5-5-high): the top class takes high, the others Sonnet medium.
const SPACE_PREFERRED = ["claude-opus-5-5", "gpt-6-astra", "gemini-4-neon-high", "gemini-4-neon-xhigh", "gemini-4-argon-high", "gemini-4-hydrogen-high", "gemini-4-hydrogen-xhigh", "claude-opus-5-5-high", "claude-sonnet-5-5", "gpt-6.1-sol", "gemini-4-neon", "gemini-4-neon-medium", "gemini-4-argon", "gemini-4-hydrogen-medium", "claude-sonnet-5-5-medium",
  "claude-opus-4-6-thinking", "claude-opus-4-6", "claude-sonnet-4-6",
  "gemini-3.8-flash-high", "gemini-3.8-flash-medium", "claude-haiku-5-5", "gpt-6-luna", "gemini-3.8-flash-low"];
/** A route's model for a class: the same class first, else the nearest below, else the nearest above; the known flagship of a class first. */
export function nousRouteModel<T extends { id: string }>(models: T[], tier: 1 | 2 | 3): T | null {
  const rank = (model: T) => {
    const own = nousModelTier(model.id);
    const preferred = SPACE_PREFERRED.indexOf(model.id);
    return [Math.abs(own - tier) * 2 + (own > tier ? 1 : 0), preferred < 0 ? SPACE_PREFERRED.length : preferred];
  };
  return [...models].sort((a, b) => { const [x, y] = [rank(a), rank(b)]; return x[0]! - y[0]! || x[1]! - y[1]!; })[0] ?? null;
}
/** API-key pools: no quota windows, billed per token by the provider. */
export const nousKeyPoolProvider = (provider?: string): boolean => Boolean(provider && false);
export const NOUS_CLAUDE_MODELS = ["claude-fable-5-1", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"] as const;
export const NOUS_CODEX_MODELS = ["gpt-6-astra", "gpt-6.1-sol", "gpt-6.1-terra", "gpt-6-sol", "gpt-6-luna"] as const;
/** Known choices for defaults only; the live catalog supplies the selectable models. */
export const NOUS_MODELS = [...NOUS_CODEX_MODELS, ...NOUS_CLAUDE_MODELS] as const;
const nousModelIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/+-]{0,159}$/);
export interface NousProviderModel { id: string; label: string; efforts: string[] }
/** One route of the Space provider as Settings shows it: on or off in the Gateway's order, and why it cannot serve now. */
export interface NousSpaceRouteState { route: NousRoute; name: string; runtime: string; enabled: boolean; available: boolean; reason: string | null;
  /** When an exhausted or cooling route is expected back, only when known. */
  resetAt?: string | null }
export interface NousProviderOption { id: string; name: string; available: boolean; reason: string | null; models: NousProviderModel[];
  /** The Space provider only: its routes in the Gateway's provider order. */
  routes?: NousSpaceRouteState[]; /** What the provider has left (Nous's provider advice), e.g. "62% left now, 54% at the weekly reset". */ room?: string;
  /** Subscription pools: the share free at the last weekly reset at this pace (the pickers' "54% free at Tue 10:00"); null: no current weekly window. */
  atReset?: { percent: number; resetAt: string; /** Codex weekly reset credits (quotaResetCredits). */ resetCredits?: { credits: number; accounts: number; weekPercent: number } } | null }
/** Old settings have no provider: their saved Claude model remains authoritative. */
export function nousProvider(settings: { provider?: NousProvider; models?: { operator?: { model: string } } }): NousProvider {
  return settings.provider ?? (settings.models?.operator ? nousModelProvider(settings.models.operator.model) : "codex");
}
export const nousModelProvider = (model: string): NousProvider => model.startsWith("claude-") ? "claude" : model.startsWith("gemini-") ? "gemini" : "codex";
export function isGeminiModel(model: string): boolean {
  if (model.startsWith("gemini-") || model.startsWith("gemini:") || model.startsWith("gemini-flash:")) return true;
  const parsed = nousSpaceModel(model);
  return Boolean(parsed && !("auto" in parsed) && NOUS_SPACE_ROUTES[parsed.route]?.provider === "gemini");
}
export function normalizeModelChoice(choice: NousModelChoice): NousModelChoice {
  return isGeminiModel(choice.model) ? { ...choice, effort: "none" } : choice;
}
export function normalizeCriticalModelChoice<T extends { model: string; effort: "low" | "medium" | "none" }>(choice: T): T {
  return isGeminiModel(choice.model) ? { ...choice, effort: "none" } : choice;
}
export function nousModelMatchesProvider(model: string, provider: NousProvider): boolean {
  if (provider === "space") {
    const parsed = nousSpaceModel(model);
    if (!parsed || "auto" in parsed) return parsed !== null;
    const runs = NOUS_SPACE_ROUTES[parsed.route].provider;
    if (!runs) return false;
    if (parsed.route === "AZURE_OPENAI") return parsed.model === NOUS_AZURE_MODEL;
    return runs === "opencode" || parsed.route === "ANTIGRAVITY_CLAUDE" ? parsed.model.startsWith("claude-") : nousModelMatchesProvider(parsed.model, runs);
  }
  return provider === "codex" ? /^(?:gpt-|o[1-9])/.test(model) : nousModelProvider(model) === provider;
}
export function nousCheaperModel(provider: NousProvider, critical = false): NousModelChoice {
  if (provider === "space") return { model: critical ? "auto-light" : "auto-balanced", effort: "medium" };
  if (provider === "claude") return { model: critical ? "claude-haiku-5-5" : "claude-sonnet-5-5", effort: "medium" };
  if (provider === "gemini") return { model: critical ? "gemini-4-hydrogen-low" : "gemini-4-hydrogen-medium", effort: "none" };
  return { model: critical ? "gpt-6-luna" : "gpt-6.1-sol", effort: "medium" };
}
export function nousModelLabel(model: string): string {
  const pool = nousFreePoolOf(model);
  if (pool) return `${model.slice(NOUS_FREE_POOLS[pool].prefix.length + 1)} · ${NOUS_FREE_POOLS[pool].name}`;
  const space = nousSpaceModel(model);
  if (space) return "auto" in space ? NOUS_SPACE_AUTO[model]!.label : `${baseModelLabel(space.model)} · ${NOUS_SPACE_ROUTES[space.route].name}`;
  return baseModelLabel(model);
}
function baseModelLabel(model: string): string {
  return model.startsWith("claude-") ? model.replace(/^claude-(\w)/, (_, first: string) => `Claude ${first.toUpperCase()}`).replace(/-(\d)-(\d)$/, " $1.$2")
    // format: id-prefix
    : model.replace(/^gpt-/, "GPT-").replace(/-(astra|sol|terra|luna)$/, (_, name: string) => ` ${name.charAt(0).toUpperCase()}${name.slice(1)}`);
}
/** "auto" (operator 8/11): each Space route picks the effort by its model's class (`nousAutoEffort`); last, so low-spend's "at most high" caps it. */
export const NOUS_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "auto"] as const;
/** Auto reasoning: Opus/Astra class xhigh (the operator's Opus 5.5 default, 2026-10-21), Sonnet/Sol high, Haiku/Luna medium. */
export const nousAutoEffort = (model: string): string => ({ 3: "xhigh", 2: "high", 1: "medium" } as const)[nousModelTier(model)];
export const nousModelChoiceSchema = z.object({
  model: nousModelIdSchema.default(NOUS_MODEL_ID),
  effort: z.enum(NOUS_EFFORTS).default(NOUS_EFFORT)
}).strict();
export type NousModelChoice = z.infer<typeof nousModelChoiceSchema>;
/** Why a turn runs: the operator wrote, the inbox, a decision answer, the Away round (HEARTBEAT), Space's standing orders, the daily self-review (REVIEW, 2026-10-24), or the goal loop (GOAL, 2026-10-27). */
/**
 * NOTHING_NEW is a background turn's signal to Space that it has nothing to tell; it is never text for the operator. Stable 2/11: 110 answers
 * began with it and one was only it, all shown in the operator's chat. An answer without it is posted; an answer that was only it is not.
 */
export const withoutNothingNew = (text: string): string => text.replace(/^[ \t*_`]*NOTHING_NEW[.!…*_` \t]*$/gm, "").trim();

/** LANE: a Nous lane's turn (plan clipboard:CHtRG1NBudx_, apps/api/src/nous/lanes.ts); its answer is never posted, like a goal turn's. */
export const NOUS_TURN_REASONS = ["OPERATOR", "INBOX", "DECISION", "HEARTBEAT", "STANDING", "REVIEW", "GOAL", "LANE"] as const;
export const nousTurnReasonSchema = z.enum(NOUS_TURN_REASONS);
/** A facts row's reasons: every turn's, and MEMORY_REVIEW (plan coWUp-NOwDb6 step 3), no turn but the row of a background memory review (its cost and cursor). */
export const NOUS_TURN_FACT_REASONS = [...NOUS_TURN_REASONS, "MEMORY_REVIEW"] as const;
/** Background reasons: their NOTHING_NEW posts nothing (service.ts), and the memory review counts only the other turns (memory-review.ts). */
export const NOUS_SILENT_REASONS: ReadonlySet<string> = new Set(["INBOX", "STANDING", "HEARTBEAT", "REVIEW", "MEMORY_REVIEW", "LANE"]);
export type NousTurnReason = z.infer<typeof nousTurnReasonSchema>;
/** The turn kinds the operator sets a model for; HEARTBEAT (the Away round) runs as a standing turn; goal turns' "auto" runs the balanced class (operator 8/11, nousTokenModel). */
export const NOUS_TURN_KINDS = ["operator", "decision", "inbox", "standing", "helper", "goal"] as const;
export type NousTurnKind = typeof NOUS_TURN_KINDS[number];
/** Astra high for each normal turn kind (operator request 2026-10-29). */
export const NOUS_EFFORT_BY_KIND: Record<NousTurnKind, typeof NOUS_EFFORTS[number]> = { operator: "high", decision: "high", inbox: "high", standing: "high", helper: "high", goal: "high" };
export const nousDefaultModel = (kind: NousTurnKind): NousModelChoice => ({ model: NOUS_MODEL_ID, effort: NOUS_EFFORT_BY_KIND[kind] });
const choice = (kind: NousTurnKind) => nousModelChoiceSchema.default(() => nousDefaultModel(kind));
export const nousModelsSettingsSchema = z.object({
  operator: choice("operator"), decision: choice("decision"), inbox: choice("inbox"), standing: choice("standing"), helper: choice("helper"),
  /** The goal loop's turns (2026-10-27); "auto" runs the balanced class (operator 8/11), never downgraded further in low-spend mode. */
  goal: choice("goal"),
  /** A lane's own model (Nous Lanes step 8); unset runs the lane's Sonnet 5.5 (operator 18/12), dropped when it leaves the provider. */
  "pane-steward": nousModelChoiceSchema.optional(), "copilot-desk": nousModelChoiceSchema.optional(), custom: nousModelChoiceSchema.optional()
}).strict();
/** Nous Lanes (plan clipboard:CHtRG1NBudx_): small Nous turns beside Nous, each with its own lines and tools (apps/api/src/nous/lanes.ts). */
export const NOUS_LANE_IDS = ["pane-steward", "copilot-desk", "custom"] as const;
export type NousLaneId = typeof NOUS_LANE_IDS[number];
const laneSetting = z.object({ enabled: z.boolean().default(true) }).strict().optional();
/** Every lane on (also unset) until the operator turns it off in Settings › Nous › Lanes (operator 19/12). */
export const nousLanesSettingsSchema = z.object({ "pane-steward": laneSetting, "copilot-desk": laneSetting, custom: laneSetting }).strict();
/** A lane in the dock's Lanes tab: on or off, why it waits, its turn now, its last report and the lines it holds. */
export interface NousLaneView { id: NousLaneId; title: string; enabled: boolean; held: string | null; running: { turnId: string; startedAt: string } | null;
  last: { at: string; done: string[] } | null; holding: string[] }
/** The Lanes tab's statistics since a time (GET /api/nous/lanes/stats, operator 19/12), from nous_turn_facts; `series` counts turns per bucket from `since`. */
/** One step of a lane from Nous's step log (lane-log.ts): its fields as the step log wrote them (secrets redacted there). */
export interface NousLaneLogEvent { at: string; step: string; lane: NousLaneId | null; turnId: string | null; problem: boolean; fields: Record<string, unknown> }
/** A page of the lanes' log, newest first; `before` reads the next older page, null when there is none. */
export interface NousLaneLogPage { events: NousLaneLogEvent[]; before: string | null }
export interface NousLaneStats { since: string; bucket: "hour" | "day"; buckets: number; nousTurns: number; peakConcurrent: number;
  lanes: Array<{ id: NousLaneId; title: string; turns: number; failed: number; stopped: number; costUsd: number; outputTokens: number; avgSeconds: number; reports: number;
    tools: Array<{ name: string; calls: number; failed: number; held: number }>; series: number[] }> }
/** Nous › Models (operator 20/12): one row a SpaceApp model; `inputs` are typed facts (gateway pools give none, so their rows are text). */
export type NousModelInput = "text" | "image" | "audio";
/** Artificial Analysis' category indices (its `artificial_analysis_<key>_index`), read by the daily ranking. */
export const NOUS_MODEL_AA_CATEGORIES = ["intelligence", "coding", "agentic", "engineering", "finance_and_accounting", "legal", "healthcare_and_medical", "economics", "strategy_and_ops"] as const;
export type NousModelAaCategory = typeof NOUS_MODEL_AA_CATEGORIES[number];
export interface NousModelRow { id: string; name: string; provider: string; source: "gateway" | "cli" | "provider" | "voice"; inputs: NousModelInput[]; available: boolean;
  /** The ranking's own check (0-4) and its answer time; null where the ranking never checked the model. */
  check: number | null; ms: number | null; aa: Partial<Record<NousModelAaCategory, number>> }
export interface NousModelsView { checkedAt: string | null; artificialAnalysis: string | null; models: NousModelRow[] }
export type NousModelsSettings = z.infer<typeof nousModelsSettingsSchema>;
/** The turn kind of a reason: HEARTBEAT (the Away round) and REVIEW (the daily self-review) run as standing turns. */
export function nousTurnKindOf(reason: NousTurnReason | "HELPER"): NousTurnKind {
  return reason === "OPERATOR" ? "operator" : reason === "DECISION" ? "decision" : reason === "INBOX" ? "inbox" : reason === "HELPER" ? "helper" : reason === "GOAL" ? "goal" : "standing";
}
/** The model and effort of a turn by its reason; without saved models (older settings, tests) the kind's default. */
export function nousModelFor(models: Partial<NousModelsSettings> | null | undefined, reason: NousTurnReason | "HELPER"): NousModelChoice {
  const kind = nousTurnKindOf(reason);
  return models?.[kind] ?? nousDefaultModel(kind);
}
export const nousSpendModeSchema = z.enum(["NORMAL", "LOW", "CRITICAL"]);
export type NousSpendMode = z.infer<typeof nousSpendModeSchema>;
export const NOUS_LOW_SPEND_KINDS = ["inbox", "standing", "helper"] as const;
export const nousLowSpendModel = (): NousModelChoice => ({ model: "claude-sonnet-5-5", effort: "medium" });
const lowChoice = nousModelChoiceSchema.default(nousLowSpendModel);
export const NOUS_CRITICAL_SPEND_EFFORTS = ["none", "low", "medium"] as const;
export const nousCriticalSpendModel = () => ({ model: "claude-haiku-5-5" as const, effort: "medium" as const });
const criticalChoice = z.object({
  model: nousModelIdSchema.default("claude-haiku-5-5"),
  effort: z.enum(NOUS_CRITICAL_SPEND_EFFORTS).default("medium")
}).strict().default(nousCriticalSpendModel);
/** The default Load target of every spend mode (the Load tab below; operator 31/10 17:22 BKK). */
export const NOUS_LOAD_TARGET = 90;
const loadTarget = z.number().int().min(0).max(100).default(NOUS_LOAD_TARGET);
export const nousLowSpendSettingsSchema = z.object({
  mode: z.enum(["AUTO", "ON", "OFF"]).default("AUTO"),
  /** Runtime-only automatic turn override, per kind and mode; normal models remain stored. */
  cheaperModel: z.boolean().default(true),
  minMaxAccountsWithRoom: z.number().int().min(1).max(100).default(2),
  roomRemainingPercent: z.number().min(1).max(100).default(10),
  lowBudgetRemainingPercent: z.number().min(0).max(100).default(40),
  criticalBudgetRemainingPercent: z.number().min(0).max(100).default(20),
  maxTurnsPerHour: z.number().int().min(1).max(120).default(6),
  models: z.object({ inbox: lowChoice, standing: lowChoice, helper: lowChoice }).strict().default(() => ({ inbox: nousLowSpendModel(), standing: nousLowSpendModel(), helper: nousLowSpendModel() })),
  criticalModels: z.object({ inbox: criticalChoice, standing: criticalChoice, helper: criticalChoice }).strict().default(() => ({ inbox: nousCriticalSpendModel(), standing: nousCriticalSpendModel(), helper: nousCriticalSpendModel() })),
  /** The Load target per spend mode (operator 13/11 07:30 BKK, nous_msg:de65e4c2, plan 20261113-nous-load-setting); 0 never pushes. */
  loadTargets: z.object({ NORMAL: loadTarget, LOW: loadTarget, CRITICAL: loadTarget }).strict()
    .default(() => ({ NORMAL: NOUS_LOAD_TARGET, LOW: NOUS_LOAD_TARGET, CRITICAL: NOUS_LOAD_TARGET }))
}).strict().refine(...orderedRange("criticalBudgetRemainingPercent", "lowBudgetRemainingPercent",
  { message: "The critical budget threshold must not exceed the low budget threshold.", path: ["criticalBudgetRemainingPercent"] }));
export type NousLowSpendSettings = z.infer<typeof nousLowSpendSettingsSchema>;
/** The fallback Claude Code moves a turn to when the main model is overloaded or unavailable; "none" by default (operator decision 2026-10-21). */
export const NOUS_FALLBACK_MODELS = ["none", ...NOUS_CLAUDE_MODELS] as const;
/**
 * Standing orders (operator orders 2026-10-21): Space itself, every tick, finds the finished CLI panes (done or idle this long,
 * nothing waiting on them) and the stalled plans, and brings them to Nous in a turn of their own until each one is handled.
 */
export const nousStandingOrdersSettingsSchema = z.object({
  closeFinishedPanes: z.boolean().default(true),
  /** The operator's own panes (OPERATOR_TEST) too, once their task is done (operator order 2026-10-24, on by default). */
  closeOperatorPanes: z.boolean().default(true),
  finishedAfterMinutes: z.number().int().min(5).max(720).default(30),
  stalledAfterHours: z.number().min(1).max(72).default(3),
  tickMinutes: z.number().int().min(2).max(60).default(10),
  /** The daily self-review turn (operator decision 2026-10-24, replacing the scheduled task in a pane): once a day at this hour in the operator's zone. */
  dailyReview: z.boolean().default(true),
  dailyReviewHour: z.number().int().min(0).max(23).default(3),
  /** Plan clipboard:CCIzkVBIbPpG step 12 (operator 28/11: «να γινεται αυτοματα»): the self-improvement loop acts by itself (weekly prompt search, re-opened fixes); off, it only measures. */
  rsi: z.boolean().default(true),
  /** R13-9 (goal ab5f85bd): the times of day (operator's zone) Space brings Nous the list of what waits for the operator; empty = off. */
  pendingsHours: z.array(z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)).max(12).default(["09:50", "12:50", "15:50", "18:50", "21:50"])
}).strict();
export type NousStandingOrdersSettings = z.infer<typeof nousStandingOrdersSettingsSchema>;
/** How long one inbox message runs before a batch is split into several (a reading size, not a cap: nothing is cut, 31/10). */
export const NOUS_MESSAGE_MAX_CHARS = 20_000;
// No length cap on a stored message or the operator's own (operator 31/10 «Βγάλε όλα τα όρια»: until then 20,000 and 8,000);
// the API's request body limit is the technical bound.

const isoDateTime = z.string().datetime({ offset: true });
export const nousMessageIdSchema = z.string().regex(/^nous_msg:[A-Za-z0-9_-]{6,80}$/);
export const nousDecisionIdSchema = z.string().regex(/^nous_decision:[A-Za-z0-9_-]{6,80}$/);

/** OPERATOR: the operator wrote it; INBOX: what the monitor and the notifications brought; ANSWER: Nous's reply. */
export const nousMessageKindSchema = z.enum(["OPERATOR", "INBOX", "ANSWER", "TOOL", "DECISION", "ERROR"]);
export type NousMessageKind = z.infer<typeof nousMessageKindSchema>;
export const nousMessageStatusSchema = z.enum(["RUNNING", "DONE", "FAILED", "REFUSED"]);
export type NousMessageStatus = z.infer<typeof nousMessageStatusSchema>;

export const nousMessageSchema = z.object({
  id: nousMessageIdSchema,
  ownerUserId: z.string().min(1).max(200),
  turnId: z.string().min(1).max(120).nullable(),
  kind: nousMessageKindSchema,
  status: nousMessageStatusSchema,
  content: z.string(),
  meta: z.record(z.string(), z.unknown()),
  createdAt: isoDateTime,
  updatedAt: isoDateTime
}).strict();
export type NousMessage = z.infer<typeof nousMessageSchema>;

/** Messenger-style reactions on a Nous answer (operator nous_msg:b1e70172): stored as meta.reaction {emoji, at}, read by Nous's next turn, never start one. */
export const NOUS_REACTIONS = ["👍", "❤️", "😆", "😮", "😢", "😡"] as const;
export const nousReactionInputSchema = z.object({ emoji: z.enum(NOUS_REACTIONS).nullable() }).strict();
export type NousReaction = { emoji: (typeof NOUS_REACTIONS)[number]; at: string };
/** Reply to a message (same request): the operator message's meta.quote, the quoted message as it was when they replied. */
export type NousQuote = { id: string; kind: NousMessageKind; text: string };

/**
 * How one of the operator's requests ended, as Nous reports it (space_nous_outcome): SELF with its own tools, HELPER when a
 * pane had to do it because Nous lacked a tool (`missing` names it), OPERATOR when it is the operator's decision, PENDING.
 */
export const nousRequestOutcomeSchema = z.object({
  summary: z.string().trim().min(1).max(300),
  outcome: z.enum(["SELF", "HELPER", "OPERATOR", "PENDING"]),
  missing: z.string().trim().min(1).max(300).optional(),
  /** The operator said Nous was wrong or repeated a request Nous reported done (not a new request, a card answer or a repeat while pending). */
  correction: z.boolean().optional(),
  /** A correction about the same mistake an earlier corrected operator message named, before Nous reported it fixed: that message (one mistake, one correction). */
  repeats: nousMessageIdSchema.optional()
}).strict();
export type NousRequestOutcome = z.infer<typeof nousRequestOutcomeSchema>;
/**
 * A reported outcome as the turn's facts keep it (operator 31/10 09:55 BKK, plan clipboard:2NOOFNJDUIMO): the operator messages it
 * covers, written by the server from the id Nous gave or the messages the turn answered, its plan, and a question only answered.
 */
export const nousTurnOutcomeSchema = nousRequestOutcomeSchema.extend({
  messageIds: z.array(nousMessageIdSchema).max(20).optional(),
  plan: z.string().max(160).regex(/^clipboard:[A-Za-z0-9_-]+$/).optional(),
  answerOnly: z.boolean().optional()
}).strict();
export type NousTurnOutcome = z.infer<typeof nousTurnOutcomeSchema>;

/** The Requests tab: each operator message and how it ended (GET /api/nous/requests). */
// NOT_DONE (operator 6/11 nous_msg:2c610048 «an answer does NOT mean completion»): answered, but no Done record, no DROPPED close and not only a question.
export const nousRequestStatusSchema = z.enum(["DONE", "ANSWERED", "IN_PROGRESS", "WAITS_FOR_YOU", "NOT_DONE", "NOT_ANSWERED"]);
export type NousRequestStatus = z.infer<typeof nousRequestStatusSchema>;
export interface NousOperatorRequest {
  messageId: string; createdAt: string; text: string; status: NousRequestStatus;
  /** DONE: the Done record's summary, where it is live and its merge-queue tickets. */
  doneSummary?: string; where?: "stable" | "dev" | "no code"; tickets?: string[];
  /** The plan it is linked to and its progress. */
  planId?: string; planPercent?: number;
  /** The first answer of Nous that covered it, and its Done record's time and id (one record can cover several messages: a plan's). */
  answeredAt?: string; doneAt?: string; doneId?: string;
  /** The first reply that reached the chat for it: an operator turn's space_reply_now, else its answer (the Score's first answer). */
  repliedAt?: string;
  /** Of the time to its Done, how long it waited on the operator alone (their own test or answer): the Score leaves it out. */
  operatorWaitMs?: number;
  /** A follow-up written in an earlier request's Inbox Thread (plan g4ym6_9tFv5J): that request's message id; the follow-up joins its Thread. */
  followUpOf?: string;
}

/**
 * The Load tab (operator 31/10 13:58 BKK, plan clipboard:f4SH36t3fJ6c): the share of the server's capacity and of the token pools Nous and
 * its agents use now (GET /api/nous/load), its series over a range and its averages, whose goal is to rise toward the target
 * (90 % since operator 31/10 17:22 BKK: «θελω 90% τουλαχιστον»; per spend mode in `lowSpend.loadTargets` since 13/11).
 */
export const nousLoadRangeSchema = z.enum(["1h", "24h", "7d", "30d"]);
export type NousLoadRange = z.infer<typeof nousLoadRangeSchema>;
export type NousLoadPartKey = "cpu" | "memory" | "load" | "pressure" | "tokens" | "panes" | "helpers";
export interface NousLoadPart { key: NousLoadPartKey; label: string; percent: number | null; detail: string }
/** An average and the one of the period before it (the trend); null without samples. */
export interface NousLoadAverage { value: number | null; previous: number | null }
export interface NousLoad {
  /** The newest sample; null before the first one. */
  at: string | null; overall: number | null; target: number;
  /** The spend mode whose Load target is in force (Settings → Nous → Low-spend mode). */
  targetMode?: NousSpendMode | null;
  level: "CALM" | "BUSY" | "OVERLOADED" | null;
  /** The hard limit that holds the overall at 100 (OVERLOADED, Nous's pool with no room). */
  limit: string | null;
  /** The physical host's swap as its source reads it, with the reading's age ("pve swap 44.13% (12 s old)"); the parts are this VM's. */
  host?: string | null;
  parts: NousLoadPart[];
  range: NousLoadRange;
  series: Array<{ at: string; value: number }>;
  averages: { hour: NousLoadAverage; today: NousLoadAverage; week: NousLoadAverage; month: NousLoadAverage; bestDay: { day: string; value: number } | null };
  /** Work per token (operator 19/12, plan clipboard:TSRt6U3FDZof step 15): UTC days; absent or null before the first read. */
  work?: NousWorkUnits | null;
}
/** Work units (WU: plan steps completed, distinct DONE tickets, other DONE) and what they cost over some UTC days; per-WU figures null without a WU. */
export interface NousWorkPeriod { days: number; wu: number; usd: number; tokens: number; failed: number; usdPerWu: number | null; mtokPerWu: number | null; failedPerWu: number | null }
export interface NousWorkUnits {
  today: { value: NousWorkPeriod; previous: NousWorkPeriod }; yesterday: { value: NousWorkPeriod; previous: NousWorkPeriod };
  week: { value: NousWorkPeriod; previous: NousWorkPeriod }; month: { value: NousWorkPeriod; previous: NousWorkPeriod };
  days: Array<{ day: string; wu: number; usd: number; failed: number }>;
}
/**
 * One linked SpaceApp's load (GET /api/instance-links/load, operator nous_msg:766c70a6): what its read returned. `parts` holds CPU,
 * Memory, Load, Pressure and CLI panes as far as it answers them; one that does not answer stays listed with `answeredAt`.
 */
export interface NousLinkedLoad { id: string; label: string; host: string | null; answering: boolean; answeredAt: string | null;
  overall: number | null; level: NousLoad["level"]; parts: NousLoadPart[]; error: string | null }

/**
 * Score (operator 3/11 23:11 BKK, plan clipboard:1NF6u6gcCwtj): Nous's performance as points that can go negative; open plans and operator
 * requests cost points while they stay open, finished work and the scorecard give them. GET /api/nous/score and /api/nous/score/history.
 */
export const nousScoreRangeSchema = z.enum(["24h", "7d", "30d"]);
export type NousScoreRange = z.infer<typeof nousScoreRangeSchema>;
export type NousScoreTileKey = "plans" | "panes" | "goals" | "projects" | "dailyTasks" | "response" | "dailyErrors" | "requests" | "completed" | "done" | "utilization"
  | "corrections" | "couldHaveDecided" | "scorecard" | "marketing" | "lostTokens" | "browsers" | "idlePanes" | "approvedNotDone" | "parked" | "reset" | "operatorAsks"
  | "workCost";
/** One thing that gives or costs points (a plan, a request, a dimension); `id` is a plan, message or decision id when there is one. */
export interface NousScoreItem { id: string | null; label: string; points: number; detail: string;
  /** Daily Nous errors' day rows: each counted correction and lesson (its message id and summary, its key and date), so a code-fix pane reads which ones cost. */
  records?: string[] }
export interface NousScoreTile { key: NousScoreTileKey; label: string; points: number; detail: string; items: NousScoreItem[] }
export interface NousScore {
  at: string; score: number;
  /** Against the snapshot of 24 hours and 7 days ago; null when there is none yet. */
  change24h: number | null; change7d: number | null;
  tiles: NousScoreTile[];
  /** Every costing tile and each big project on its own, most negative first; share is its % of all the points lost. */
  breakdown: Array<{ label: string; points: number; share: number; detail: string }>;
  /** The owner's score reset (POST /api/nous/score/reset): only what happened after it counts; null or absent when never reset. */
  resetAt?: string | null;
  /** The same snapshot with every window 24 h or 30 days long (operator 14/11, nous_msg:cf45a823); `tiles` and `score` above are the 7 days'. */
  periods?: Partial<Record<NousScoreRange, Pick<NousScore, "score" | "tiles">>>;
}
export interface NousScoreHistory { range: NousScoreRange; points: Array<{ at: string; value: number }> }

/** Why a turn failed, stored once when it ends: the provider or gateway had an outage, no account had quota, the prompt was refused, or anything else. */
export const NOUS_FAILURE_CAUSES = ["gateway", "quota", "system_prompt", "other"] as const;
export type NousFailureCause = (typeof NOUS_FAILURE_CAUSES)[number];

/** One turn's facts (migration 0212), kept when the conversation is cleared: the source of Nous's scorecard. */
export const nousTurnFactsSchema = z.object({
  turnId: z.string().min(1).max(120),
  ownerUserId: z.string().min(1).max(200),
  reason: z.enum(NOUS_TURN_FACT_REASONS),
  status: z.enum(["DONE", "FAILED", "STOPPED", "TIMEOUT"]),
  /** Per tool name: calls, failures, the failures that were a gate holding back (not mistakes), and the turn's mistakes' texts: `error` the first
   * (2/11 REVIEW, rows before 8/11), `errors` up to 3 (8/11, brief tool-error-samples); `heldErrors` the samples migration 0489 counted as refused. */
  tools: z.record(z.string(), z.object({ calls: z.number().int().min(0), failed: z.number().int().min(0), refused: z.number().int().min(0), error: z.string().max(300).optional(),
    errors: z.array(z.string().max(300)).optional(), heldErrors: z.array(z.string().max(300)).optional() }).strict()),
  /** Plan progress points the turn recorded (space_plan_update, increases only). */
  planPoints: z.number().int().min(0),
  outcomes: z.array(nousTurnOutcomeSchema),
  startedAt: isoDateTime,
  endedAt: isoDateTime,
  /** The model and effort the turn ran on, and what Claude Code reported it cost (total_cost_usd, modelUsage); null before 2026-10-21. */
  model: z.string().max(80).nullable().default(null),
  effort: z.string().max(16).nullable().default(null),
  costUsd: z.number().min(0).nullable().default(null),
  tokens: z.record(z.string(), z.unknown()).nullable().default(null),
  /** The goal a GOAL turn worked (2026-10-27), so the Goals view and space_nous_turn_costs show the cost per goal. */
  goalId: z.string().max(120).nullable().default(null),
  /** The lane a LANE turn was (Nous Lanes, migration 0482). */
  laneId: z.string().max(40).nullable().optional(),
  /** R11-1: a failed or timed-out turn's error, short (migration 0261), for people to read. */
  error: z.string().max(300).nullable().default(null),
  failureCause: z.enum(NOUS_FAILURE_CAUSES).nullable().default(null)
}).strict();
export type NousTurnFacts = z.infer<typeof nousTurnFactsSchema>;

/** R38-1 (28/10 22:00 → 29/10 01:59 UTC: 80 FAILED turns kept no error, so no cause): a FAILED turn thrown with no message is stored with this reason. */
export const NOUS_TURN_FAILED_NO_ERROR = "The turn failed with no error message.";
/** The error a turn's facts store: a FAILED turn's never empty. */
export const nousTurnFactsError = (turn: Pick<NousTurnFacts, "status" | "error">) => turn.status === "FAILED" && !turn.error?.trim() ? NOUS_TURN_FAILED_NO_ERROR : turn.error;
/** A turn failure's cause, from what its facts store: TIMEOUT by its status, a FAILED turn with no stored cause (before migration 0495) "other" (null: no failure). */
export function nousFailureCause(turn: Pick<NousTurnFacts, "status" | "failureCause">): NousFailureCause | "timeout" | null {
  return turn.status === "TIMEOUT" ? "timeout" : turn.status === "FAILED" ? turn.failureCause ?? "other" : null;
}

/** The operator's four kinds of critical decisions (2026-10-17). */
export const nousDecisionCategorySchema = z.enum(["RELEASE", "DESTRUCTIVE", "EXTERNAL", "DIRECTION"]);
export type NousDecisionCategory = z.infer<typeof nousDecisionCategorySchema>;
export const nousDecisionStatusSchema = z.enum(["OPEN", "APPROVED", "DECLINED", "ANSWERED", "CANCELLED"]);
export type NousDecisionStatus = z.infer<typeof nousDecisionStatusSchema>;

const refId = z.string().min(1).max(200);
export const nousCopilotSchema = z.enum(["MAIL", "MARKETING", "FREELANCE", "JOB", "DESIGN", "APP_STUDIO", "VIDEO", "SECURITY", "MONITORING", "ENGINEER"]);
export type NousCopilot = z.infer<typeof nousCopilotSchema>;

/** deploy/space-guard's deletes: only on another server, named by `host`. */
export const NOUS_ROOT_DELETES = ["host.vm-destroy", "host.ct-destroy", "host.vm-snapshot-delete", "host.ct-snapshot-delete", "host.volume-delete", "host.site-remove",
  "host.subscription-remove", "host.database-remove", "host.hestia-site-remove", "host.hestia-database-remove", "host.hestia-user-remove", "host.hestia-backup-delete"] as const;
/** deploy/space-guard's actions this server's agents ask for. The two in NOUS_ROOT_ACCEPTED need the operator's yes (on this server only), every other one the protection PIN too. */
export const nousRootActionSchema = z.enum(["host.shell", "host.root-session", "host.service-restart", "host.package-install", ...NOUS_ROOT_DELETES]);
export type NousRootAction = z.infer<typeof nousRootActionSchema>;
export const NOUS_ROOT_ACCEPTED: readonly NousRootAction[] = ["host.service-restart", "host.package-install"];

/**
 * What the server runs on the operator's yes. The model proposes it with the question; after the yes the server runs
 * exactly this, so a critical action never depends on what the model says later.
 */
/** What a memory review proposes (plan coWUp-NOwDb6 step 3); bounds are the tools' own (space_memory_save, space_skill_save). */
export const nousReviewMemorySchema = z.object({ title: z.string().trim().min(1).max(160), body: z.string().trim().min(1).max(10_000), why: z.string().trim().max(500).default("") }).strict();
export const nousReviewSkillSchema = z.object({ name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,52}$/), description: z.string().trim().min(1).max(300),
  steps: z.array(z.string().trim().min(1).max(500)).min(1), why: z.string().trim().max(500).default("") }).strict();
export const nousMemoryReviewProposalsSchema = z.object({ memories: z.array(nousReviewMemorySchema), skills: z.array(nousReviewSkillSchema) }).strict();
export type NousMemoryReviewProposals = z.infer<typeof nousMemoryReviewProposalsSchema>;
export const nousDecisionActionSchema = z.discriminatedUnion("type", [
  /** Text typed into one pane: a prompt answer or an instruction the guardrails held back. */
  z.object({
    type: z.literal("PANE_TEXT"), roomId: refId, paneId: refId, text: z.string().max(4_000), mode: z.enum(["PROMPT", "ANSWER"]),
    /** ANSWER only: the prompt the operator saw; a changed prompt is not answered. */
    fingerprint: z.string().max(200).optional()
  }).strict(),
  /** A copilot's review, rule, campaign or lead decision, as the operator. */
  z.object({
    type: z.literal("COPILOT"), copilot: nousCopilotSchema, item: z.enum(["REVIEW", "RULE", "CAMPAIGN", "LEAD"]), itemId: refId,
    paneId: refId.nullable(), decision: z.string().min(1).max(40), text: z.string().max(20_000).optional(), note: z.string().max(2_000).optional(),
    /** A Marketing review's new time: a stale post (marketingPostStale) goes out again only with one. */
    scheduledAt: z.string().datetime({ offset: true }).optional()
  }).strict(),
  /** Approves the product's release train at its current candidate commit. */
  z.object({ type: z.literal("RELEASE_APPROVE"), product: z.string().min(1).max(80),
    /** Φ1.3 (6): a public npm release of exactly this version, asked of the operator; their tap on it is the npm request. */
    channel: z.literal("NPM").optional(), version: z.string().min(1).max(40).optional() }).strict(),
  /** A Space Control batch (space_execute) in one of the owner's rooms that Nous may not run itself: deletes, publishing, settings. */
  z.object({ type: z.literal("SPACE_CONTROL"), roomId: refId, actions: z.array(z.record(z.string(), z.unknown())).min(1).max(20) }).strict(),
  /** Rebuilds the Vault broker from stable's committed code and restarts it, as root (scripts/space-vault-broker-reinstall.mjs). */
  z.object({ type: z.literal("VAULT_BROKER_REINSTALL") }).strict(),
  /** One root action through deploy/space-guard (docs/agents/protection-pin.md); an agent asks, a signed-in ADMIN's press runs it. */
  z.object({ type: z.literal("ROOT_COMMAND"), action: nousRootActionSchema, args: z.array(z.string().min(1).max(3_000)).min(1).max(2),
    /** Another server, by its name in /etc/space-guard.json; without it this one. */
    host: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/).optional() }).strict(),
  /** Makes a staged agent site public on its *.sites domain (plan coWUp-NOwDb6 step 10, apps/api/src/public-sites-service.ts). */
  z.object({ type: z.literal("PUBLIC_SITE"), siteId: z.string().regex(/^psite:[A-Za-z0-9_-]{1,40}$/) }).strict(),
  /** One mail Nous wrote, sent as shown on the card from a connected Gmail account (plan pmNfryW0N_6D: Nous Cloud sends mail only on the operator's yes). */
  z.object({ type: z.literal("MAIL_SEND"), mail: mailComposeInputSchema.omit({ track: true }).extend({ text: z.string().max(20_000) }) }).strict()
]);
export type NousDecisionAction = z.infer<typeof nousDecisionActionSchema>;

export const nousRootCommandText = ({ action, args }: { action: NousRootAction; args: readonly string[] }): string =>
  action === "host.shell" ? args.join(" ") : [action, ...args].join(" ");

/**
 * R27-1: a test VM or CT (vmid) on a host, or one of its snapshots, that an agent pane created and recorded when it made it
 * (scripts/space-test-resource.mjs); "May delete what Nous created" covers deleting it.
 */
export const nousTestTargetSchema = z.object({
  host: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9.-]{0,62}$/),
  vmid: z.number().int().min(100).max(999_999_999),
  snapshot: z.string().trim().regex(/^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,127}$/).optional()
}).strict();
export type NousTestTarget = z.infer<typeof nousTestTargetSchema>;

/** approve, decline or o<index into its at most 6 options from 0>: the ids Telegram's buttons already carry (nd:<id>:o<index>). */
export const nousDecisionOptionIdSchema = z.enum(["approve", "decline", "o0", "o1", "o2", "o3", "o4", "o5"]);
export type NousDecisionOptionId = z.infer<typeof nousDecisionOptionIdSchema>;
/** Φ1.3 (4): how far the operator's no reaches, chosen on its button or by Nous from their words: how long, and this action only or its whole subject. */
export const nousRefusalScopeSchema = z.object({ until: z.enum(["DAY", "ALWAYS"]).describe("DAY: a day; ALWAYS: until the operator raises it themselves."),
  subject: z.enum(["ACTION", "TOPIC"]).describe("ACTION: this action only; TOPIC: any ask on this subject, whatever its action.") }).strict();
export type NousRefusalScope = z.infer<typeof nousRefusalScopeSchema>;
/** Φ1.3 (6): who answered a decision, written by the server with the answer; never read from the answer's words. */
export const nousAnswerBySchema = z.enum(["OPERATOR", "ALLOWANCE", "ALWAYS", "AWAY", "RELEASE_OK", "NPM_REQUEST"]);
export type NousAnswerBy = z.infer<typeof nousAnswerBySchema>;
/** Φ3 (40): how a decision closed with no answer of the operator: Nous took it back, a corrected ask replaced it, or Space found it moot. */
export const nousDecisionClosedAsSchema = z.enum(["WITHDRAWN", "REPLACED", "BY_SPACE"]);
export type NousDecisionClosedAs = z.infer<typeof nousDecisionClosedAsSchema>;
/** Φ3 (51): what an approved decision's action came to. UNCONFIRMED: it left, nothing shows it arrived. HELD: waits for its pane. NOT_SENT: the thread moved on.
 * ITEM_STALE / ITEM_DECIDED: the copilot item's time passed, or it stopped waiting. SESSION_GONE: the question went with its CLI session. */
export const nousDecisionOutcomeCodeSchema = z.enum(["OK", "ANSWERED", "UNCONFIRMED", "HELD", "NOT_SENT", "ITEM_STALE", "DONE", "VOID", "FAILED", "NOT_RUN", "SESSION_GONE", "ITEM_DECIDED"]);
export type NousDecisionOutcomeCode = z.infer<typeof nousDecisionOutcomeCodeSchema>;
export const nousDecisionRefsSchema = z.object({
  roomId: refId.optional(), paneId: refId.optional(), planId: refId.optional(), notificationId: refId.optional(),
  // Operator request 2026-10-21: the operator reads every text a decision sends before approving it ("Show everything").
  files: z.array(z.string().trim().min(1).max(400)).max(10).optional()
    .describe("The files holding every text the action sends, word for word (emails, posts, messages): agent-workspace paths or Agent Files/Media artifact ids."),
  /** Queue item 27 (27/10 Temu/Will: a second reply started): an approved send holds itself when the thread got a reply after it was asked. */
  mailThread: z.object({ account: z.string().trim().email().max(320), threadId: z.string().trim().min(1).max(200) }).strict().optional()
    .describe("A send that answers a mail thread: its account and threadId; if a reply goes out there after you ask, the approved action holds instead of sending twice."),
  /** "May send to third parties" (2026-10-28): what kind of send this is and who receives it, so a learned kind can run on the allowance. */
  // R70 (2/11 07:44 "marketing-hacker_news" refused, nothing asked): capitals, underscores and spaces are read as the hyphenated kind.
  sendKind: z.preprocess((kind) => typeof kind === "string" ? kind.trim().toLowerCase().replace(/[_\s]+/g, "-") : kind, z.string().regex(/^[a-z0-9][a-z0-9-]{1,39}$/)).optional()
    .describe("An EXTERNAL send's kind in lower-case words with hyphens (pilot-offer, mail-reply, job-followup); the same kind every time for the same kind of send."),
  recipients: z.array(z.string().trim().email().max(320)).max(50).optional()
    .describe("Every address an EXTERNAL send reaches."),
  /** Operator 3/12 (nous_msg:d2349e51): Nous's own "read the text first" ask is never run by an allowance. */
  operatorReadsFirst: z.literal(true).optional()
    .describe("true when the operator must read this before it runs: no allowance (\"May send to third parties\" included) approves it; it stays their card."),
  irreversible: z.literal(true).optional().describe("Written by the server from the ask's IRREVERSIBLE effect; never set it."),
  /** R13-12: the site an EXTERNAL ask is about; Space puts its Vault logins and its mail on the card. */
  site: z.string().trim().min(3).max(200).optional().describe("The site an EXTERNAL ask is about (e.g. upwork.com): Space adds its Vault logins and its mail of 30 days to the card."),
  /** R10-18 (operator rule d5ee2808: an e-mail is approved as its exact text): written by the server at ask time, re-checked on the yes. */
  fileHashes: z.array(z.object({ ref: z.string().trim().min(1).max(400), sha256: z.string().regex(/^[0-9a-f]{64}$/), size: z.number().int().min(0) }).strict()).max(10).optional()
    .describe("Written by the server when you ask; never set it."),
  /** Goal 84ba917a (6/11: 8 marketing decisions named their post only in a title or file name): the copilot item the send decides. */
  copilotItem: refId.optional().describe("Written by the server when you ask: the copilot item (mktpost:…, flmsg:…, a review id) this send decides; never set it."),
  /** R12-11 (goal 7365014c criterion 3): the prediction the ledger scores, the answer id the ask's `prediction` named (plan eGnPLOrIPPAU Φ1.3 (3b)). */
  prediction: z.object({ optionId: nousDecisionOptionIdSchema.optional(), confidence: z.number().int().min(0).max(100).nullable(),
    // Stored before answer ids: "yes", "no", an option's label, or the words expected (written); read only as those exact values.
    answer: z.string().trim().min(1).max(200).optional(), written: z.literal(true).optional() }).strict().optional()
    .describe("Written by the server when you ask; give space_ask_operator's `prediction` instead."),
  /** Φ1.3 (4): the scope of the operator's no, stored with their Decline (service.answer). */
  refusal: nousRefusalScopeSchema.optional().describe("Written by the server from the operator's Decline."),
  answeredBy: nousAnswerBySchema.optional().describe("Written by the server with the answer."),
  npmRequest: z.object({ messageId: z.string().min(1).max(120), product: z.string().min(1).max(80), version: z.string().min(1).max(40) }).strict().optional()
    .describe("Written by the server: the operator's own npm request message this release approval carries."),
  testDeletes: z.array(nousTestTargetSchema).min(1).max(50).optional()
    .describe("A DESTRUCTIVE PANE_TEXT that removes test VMs/CTs or their snapshots: every target it removes ({host, vmid} for a whole VM or CT, "
      + "{host, vmid, snapshot} for one snapshot). Under \"May delete what Nous created\" it runs at once when each target has the creation record "
      + "the pane made with space-test-resource and the text removes nothing else."),
  /** Audit §4 item 3 (plan clipboard:USQ6ktIIN_1D): what a DESTRUCTIVE PANE_TEXT cleanup removes, checked by `mayCleanSystemCovers`. */
  cleanup: z.array(z.string().trim().min(1).max(4096)).min(1).optional()
    .describe("A DESTRUCTIVE PANE_TEXT that frees disk: every target it removes, each also written in the text (/tmp/space-*, /tmp/tmp.* "
      + "paths, \"docker image prune\", \"docker builder prune\"). Under \"May clean regenerable system files\" it runs at once when the text deletes nothing else.")
}).strict();
export type NousDecisionRefs = z.infer<typeof nousDecisionRefsSchema>;

export const nousDecisionSchema = z.object({
  id: nousDecisionIdSchema,
  ownerUserId: z.string().min(1).max(200),
  category: nousDecisionCategorySchema,
  title: z.string().min(1).max(200),
  body: z.string().max(4_000),
  options: z.array(z.string().min(1).max(200)).max(6),
  recommendation: z.string().max(2_000).nullable(),
  /** memoryReview: only Space writes it (memory-review.ts), never the ask tool; the yes saves them all, an answer with their numbers those. */
  refs: nousDecisionRefsSchema.extend({ memoryReview: nousMemoryReviewProposalsSchema.optional(),
    /** Rule review (apps/api/src/nous/rule-review.ts): the findings this decision asks about, numbered in its body. */
    ruleReview: z.object({ findingIds: z.array(z.string().min(1).max(80)).min(1) }).strict().optional() }),
  action: nousDecisionActionSchema.nullable(),
  status: nousDecisionStatusSchema,
  answer: z.string().max(2_000).nullable(),
  /** What the server did on the answer ("Approved the review", "Failed: …"). */
  outcome: z.string().max(2_000).nullable(),
  createdAt: isoDateTime,
  answeredAt: isoDateTime.nullable(),
  /** The operator's feedback after answering: Nous could have decided this itself (migration 0213). */
  couldHaveDecided: z.boolean().optional(),
  closedAs: nousDecisionClosedAsSchema.nullable().optional(),
  /** The code of `outcome`; null while the decision is open (its outcome is then a hold line) or has none. */
  outcomeCode: nousDecisionOutcomeCodeSchema.nullable().optional(),
  /** Served only (never stored): what an allowance-held decision waits for before it runs by itself (`nousDecisionRunsWhen`). */
  runsWhen: z.string().max(2_000).optional()
}).strict();
export type NousDecision = z.infer<typeof nousDecisionSchema>;

/** What an answer sets off (plan eGnPLOrIPPAU Φ1.3): the code acts on the chosen option's effect, never on its words. */
export const NOUS_OPTION_EFFECTS = ["APPROVE", "DECLINE", "DEFER", "CUSTOM"] as const;
export type NousOptionEffect = (typeof NOUS_OPTION_EFFECTS)[number];
export interface NousDecisionOption { id: NousDecisionOptionId; label: string; effect: NousOptionEffect }
/** A decision's answers with their ids, as the Nous dock shows them: Approve with an action or no options, its own options, Decline. */
export function nousDecisionOptions(decision: Pick<NousDecision, "options" | "action">): NousDecisionOption[] {
  const approve: NousDecisionOption[] = decision.action || !decision.options.length ? [{ id: "approve", label: "Approve", effect: "APPROVE" }] : [];
  return [...approve, ...decision.options.map((label, index): NousDecisionOption => ({ id: nousDecisionOptionIdSchema.parse(`o${index}`), label, effect: "CUSTOM" })),
    { id: "decline", label: "Decline", effect: "DECLINE" }];
}
/** Space Link v2 step 9c: what a linked SpaceApp shows its superior of an open decision: the card and what its content hash covers, no local refs. */
export const nousLinkDecisionSchema = nousDecisionSchema.pick({ id: true, category: true, title: true, body: true, options: true, recommendation: true, action: true, status: true, createdAt: true })
  .extend({ refs: nousDecisionRefsSchema.pick({ fileHashes: true }) });
export type NousLinkDecision = z.infer<typeof nousLinkDecisionSchema>;

/** Account facts (sign-ins, connected Google accounts, Vault logins): Nous's, never the operator's (operator 2/11 09:49 BKK, 30/10 08:44 BKK). */
const ACCOUNT_FACT_LINE = /^(?:[-•]\s*)?(?:Vault: \d+ logins? for |Sign-ins for |Connected Google accounts: |Space's account facts:\s*$)/;
/** R10-17's "Mail from/with <domain> in N days: <mailbox>: …" without the operator's mailbox: Nous keeps it, the operator reads its kind. */
const MAIL_LINE_MAILBOX = /^((?:- )?Mail (?:from|with) \S+ in \d+ days: )[^\s:@]+@[^\s:]+: (\d+\+? threads?)/;
export const mailLineForOperator = (line: string): string => line.replace(MAIL_LINE_MAILBOX, "$1$2 in a connected mailbox");
/** A decision or card body without the account-fact lines and mailboxes Space wrote into it before 2/11, so a stored record reads clean everywhere. */
export function withoutAccountFacts(body: string): string {
  const lines = body.split("\n");
  const kept = lines.filter((line) => !ACCOUNT_FACT_LINE.test(line)).map(mailLineForOperator);
  return kept.length === lines.length && kept.every((line, index) => line === lines[index]) ? body : kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** The first body line only the server writes on a decision an allowance holds: a send of the old maySend hold, a guarded host restart. */
export const NOUS_SEND_HOLD_LINE = "Approved by allowance maySend: goes out at";
export const NOUS_RESTART_HOLD_LINE = "Held for \"May run guarded host restarts\":";
/** On that line, before what the restart waits for. */
export const NOUS_HOLD_CLEARS = "once this clears: ";
/** R10-18: the outcome an OPEN decision carries once a yes was held for a changed file; no Approve until Nous's new card replaces it. */
export const NOUS_TEXT_CHANGED_LINE = "Text changed: wait for the new card.";

/**
 * Operator 31/10 17:00 BKK («You are asking me for approve AGAIN!!!»): a decision an allowance holds runs by itself, so it is no ask: no
 * buttons, card, count, push or pendings line. Its answer is what it waits for (the dock and the Nous app show "Runs by itself when
 * this clears: …"); null for a decision that asks, or one the server already gave back to the operator (an outcome was written).
 */
export function nousDecisionRunsWhen(decision: Pick<NousDecision, "status" | "body" | "outcome">): string | null {
  if (decision.status !== "OPEN" || decision.outcome) return null;
  if (decision.body.startsWith(NOUS_RESTART_HOLD_LINE)) return new RegExp(`${NOUS_HOLD_CLEARS}(.+?)\\.?$`, "m").exec(decision.body)?.[1] ?? "its preconditions clear";
  return decision.body.startsWith(NOUS_SEND_HOLD_LINE) ? "Space's next minute check sends it (May send to third parties)" : null;
}

/**
 * A decision's kind for "Always approve" (operator request 2026-10-18): what its action does without its target, so the next
 * decision of that kind runs on its own. Null for what stays the operator's every time: releases, irreversible actions, text for
 * a pane (its words carry the risk) and questions without an action.
 */
export function nousDecisionKind(decision: Pick<NousDecision, "category" | "action">): { key: string; label: string } | null {
  const action = decision.action;
  if (!action || decision.category === "RELEASE" || decision.category === "DESTRUCTIVE") return null;
  // A held Security or Monitoring Copilot change (a reboot, a delete, a restart on a host) is decided by a person every time.
  // A mail campaign reaches customers: every one is the operator's own yes (plan clipboard:IJ2ovfLg1Lbw).
  if (action.type === "COPILOT" && (action.copilot === "SECURITY" || action.copilot === "MONITORING" || (action.copilot === "MAIL" && action.item === "CAMPAIGN"))) return null;
  if (action.type === "COPILOT") {
    return { key: `COPILOT:${action.copilot}:${action.item}:${action.decision}`, label: `${action.decision} the ${action.copilot.toLowerCase()} copilot's ${action.item.toLowerCase()}s` };
  }
  if (action.type !== "SPACE_CONTROL") return null;
  const ops = [...new Set(action.actions.map((entry) => [entry.kind, entry.operation].filter((part) => typeof part === "string").join(" ")))].sort();
  return { key: `SPACE_CONTROL:${ops.join(",")}`, label: `run in Space Control: ${ops.join(", ")}` };
}
export const nousStandingApprovalSchema = z.object({ key: z.string().min(1).max(2_000), label: z.string().min(1).max(2_000), at: isoDateTime }).strict();
export type NousStandingApproval = z.infer<typeof nousStandingApprovalSchema>;

/** Saved in the owner's user settings (`nous`); off until the operator turns it on. */
const nousCharacterModeSchema = z.enum(["default", "friendly", "professional", "companion"]);
/** Plan clipboard:lIJvTm_bz0ck step Ε13: what Nous does by itself in turns the person did not start, lowest first; unset is "small" (Nous as before). */
export const NOUS_AUTONOMY_LEVELS = ["observe", "propose", "small", "category"] as const;
export type NousAutonomy = typeof NOUS_AUTONOMY_LEVELS[number];
export const nousAutonomyRank = (level: NousAutonomy | undefined) => NOUS_AUTONOMY_LEVELS.indexOf(level ?? "small");
/** ~$50 a day at Nous's Bedrock mix (9-10/12: 0.8M tokens cost $1.89), below the Gateway's $150 Bedrock day cap. */
export const NOUS_BEDROCK_DAILY_TOKENS = 20_000_000;
/** The acceptance rate at which a review kind is approved for the operator when Settings holds none (operator 14/12). */
export const NOUS_LEARNED_APPROVE_PERCENT = 85;
export const nousSettingsSchema = z.object({
  /** Missing tabs stay on. Conversation is always visible and cannot be switched off. */
  dockTabs: z.object({
    needs: z.boolean().optional(), done: z.boolean().optional(), updates: z.boolean().optional(), decisions: z.boolean().optional(), overview: z.boolean().optional(),
    panes: z.boolean().optional(), plans: z.boolean().optional(), goals: z.boolean().optional(), startup: z.boolean().optional(), investors: z.boolean().optional(), contacts: z.boolean().optional(), affiliate: z.boolean().optional(), funding: z.boolean().optional(), jobs: z.boolean().optional(), crypto: z.boolean().optional(), marketing: z.boolean().optional(), examplestore: z.boolean().optional(), quotas: z.boolean().optional(), shared: z.boolean().optional(), requests: z.boolean().optional(),
    load: z.boolean().optional(), score: z.boolean().optional(), taskRuns: z.boolean().optional(),
    // The Nous app's own tabs (nous_msg:b4fb69589b394a6aa4679dc2, app 0.2.34): its Settings › Tabs saves them here; the web dock has neither tab.
    appointments: z.boolean().optional(), signature: z.boolean().optional(),
    // Operator 17/12: the operator's rules and the rule review's findings (NousRules.tsx).
    rules: z.boolean().optional(), lanes: z.boolean().optional(), models: z.boolean().optional()
  }).strict().optional(),
  /**
   * The Nous app's Media › YouTube chips (operator 15/11 nous_msg:e90fdeaf): unset shows the app's built-in presets; once saved, this list
   * replaces them, so the operator adds their own links and removes any chip, a built-in one too. Phone, tablet and web read the same list.
   */
  mediaPresets: z.array(z.object({ label: z.string().trim().min(1).max(80), url: z.url({ protocol: /^https?$/ }).max(2_000) }).strict()).optional(),
  /** Nous Live's voice provider, model, voice and language (nous_msg:7f739948); unset is the phone's own voice. */
  liveVoice: nousLiveVoiceChoiceSchema.optional(),
  /** Nous Cloud's view (operator 29/11): simple (also unset) is only the dialogue in plain words, advanced shows the steps, models and rooms; read only on a box. */
  cloudMode: z.enum(["simple", "advanced"]).optional(),
  /** Nous's character with the operator (operator 30/11 nous_msg:84b23c2a): default (also unset or unknown) is today's Nous unchanged; the others add a tone block. */
  characterMode: nousCharacterModeSchema.optional().catch(undefined),
  /** Observe tells only, propose asks before any change, small (unset) is today's Nous, category also turns on maySend; raised by a person only. */
  autonomy: z.enum(NOUS_AUTONOMY_LEVELS).optional().catch(undefined),
  /** Operator 13/12: where Nous opens new panes; fill fills each room before a new one, spread (also unset) spreads them over the open rooms. */
  panePlacement: z.enum(["fill", "spread"]).optional().catch(undefined),
  enabled: z.boolean().default(false),
  maxTurnsPerHour: z.number().int().min(1).max(120).default(20),
  /** Operator 8/12 (nous_msg:cafa6e87): Nous's Bedrock tokens (input, cache reads included, + output) per UTC day; reached, Bedrock is skipped until 00:00 UTC; unset is NOUS_BEDROCK_DAILY_TOKENS. */
  bedrockDailyTokens: z.number().int().min(0).max(1_000_000_000).optional(),
  /** Deprecated JSON field from the first dev slice; lowSpend.mode now controls the policy. */
  lowTokenAutomatic: z.boolean().default(true),
  lowSpend: nousLowSpendSettingsSchema.default(() => nousLowSpendSettingsSchema.parse({})),
  /** Turbo (operator 18/12, plan clipboard:CvoNv3ZFQFZC): load to the maximum over the spend, pace and quiet-hour rules (turbo.ts); a person only. */
  turboMode: z.boolean().default(false),
  /** When Turbo was last turned on; the server sets it. */
  turboSince: z.string().datetime({ offset: true }).optional().catch(undefined),
  /** The operator lets Nous promote dev to stable without asking, batched (operator decision 2026-10-17, off by default). */
  mayPromote: z.boolean().default(false),
  /** The operator lets Nous approve changes to the protected Warm code (operator decision 2026-10-17, off by default). */
  mayApproveWarm: z.boolean().default(false),
  /** The operator lets Nous approve the Security Copilot's stable hotfix tickets (operator decision 2026-10-24, off by default). */
  maySecurityHotfix: z.boolean().default(false),
  /**
   * R16-7 (operator rule f360b58c 29/10 16:07 BKK «Τέτοια τύπου approve μην με ρωτάς τα προχωράς άμεσα»): the Security and Monitoring Copilots run
   * changes on the operator's own hosts (upgrades, restarts, config, WAF, containers, guest starts, cache clears) with a backup and a rollback
   * without asking; on, they ask as before. Off by default; a person only.
   */
  askOwnHostChanges: z.boolean().default(false),
  /**
   * Retired: Space no longer spends a reset credit by itself; only the operator does, with the Resources button (operator 14/11
   * «Τα reset τα κανω μονο εγω!!!»). Kept so saved settings still parse; nothing reads it.
   */
  autoResetCredits: z.boolean().optional(),
  /** The operator lets the server approve Nous's learned sends to third parties after a 10-minute hold (operator decision 2026-10-28, off by default). */
  maySend: z.boolean().default(false),
  /** The operator lets the server delete Agent Files Nous made itself, a copy kept first (operator decision 2026-10-28, off by default). */
  mayDeleteOwn: z.boolean().default(false),
  /** The operator lets the server approve a release train candidate whose captain recorded a green lab proof (operator decision 2026-10-28, off by default). */
  mayPublish: z.boolean().default(false),
  /** R16-1: the operator lets the server approve a guarded Browser Host or pane host restart whose facts all hold (off by default, a person only). */
  mayRestartHosts: z.boolean().default(false),
  /** Audit §4 item 4 (operator rule «Ποτέ αγορά, πάντα δωρεάν διαδρομή»): a question whether to buy something paid is answered "no purchase" at once (off by default, a person only). */
  /** Audit §4 item 3: a DESTRUCTIVE pane prompt removing only regenerable targets (refs.cleanup) runs at once (off by default, a person only). */
  mayCleanSystem: z.boolean().default(false),
  neverBuy: z.boolean().default(false),
  /** Operator 14/12: a copilot review kind whose acceptance rate (approved / (answers + 1), 30 days) reaches this is approved by Space with Nous on; 100 never; lowering it is a person's. Absent: NOUS_LEARNED_APPROVE_PERCENT. */
  learnedApprovePercent: z.number().int().min(50).max(100).optional(),
  /**
   * Operator 2/11 BKK: on, Nous has no right to refuse, narrow or question any task the operator asks; they took every responsibility and the
   * decision is theirs. Security matters are the exception and keep every rule; Space's own gates are unchanged. Off by default; a person only turns it on.
   */
  neverRefuse: z.boolean().default(false),
  /** Plan coWUp-NOwDb6 step 3: every MEMORY_REVIEW_EVERY_TURNS turns a tool-less review proposes memories and skills for the operator's yes; absent is on. */
  memoryReview: z.boolean().optional(),
  /** Bash in Nous's own turns, like a CLI pane but never with sudo (operator order 2026-10-24, on by default); helpers have none. */
  shell: z.boolean().default(true),
  /** Kinds of decisions the operator approved with "Always approve" in the dock; a PATCH can only remove them. */
  // Every kind the operator chose (until 31/10 the newest 50 kept, older choices dropped).
  alwaysApprove: z.array(nousStandingApprovalSchema).default([]),
  /** The pane board's summaries (plan clipboard:Y9cgKVHFaHrr); a function default so a PATCH without it keeps the saved one. */
  paneBoard: nousPaneBoardSettingsSchema.default(() => nousPaneBoardSettingsSchema.parse({})),
  /** Space's standing orders (operator orders 2026-10-21): finished panes and stalled plans brought to Nous every tick. */
  standingOrders: nousStandingOrdersSettingsSchema.default(() => nousStandingOrdersSettingsSchema.parse({})),
  /** The provider selected in Settings. Absent on legacy settings: inferred from their stored operator model. */
  provider: z.enum(NOUS_PROVIDERS).optional(),
  /** Saved choices always win over the new-account defaults. */
  models: nousModelsSettingsSchema.default(() => nousModelsSettingsSchema.parse({})),
  /** Claude Code's --fallback-model for every turn; off by default (operator decision 2026-10-21, kept 2026-10-24). */
  fallbackModel: nousModelIdSchema.default("none"),
  /** The operator talks to Nous from the paired Telegram chat and answers its decisions there (2026-10-24); off until a person turns it on. */
  telegramInbound: z.boolean().default(false),
  /** A copilot's question waits up to an hour for Nous before it reaches the operator (Ask Last step 7, 2026-10-27); on by default. */
  copilotQuestionsNousFirst: z.boolean().default(true),
  /** The goal loop (operator request 2026-10-27, plan clipboard:DR51jZJEB0j1); a function default so a PATCH without it keeps the saved one. */
  goals: nousGoalsSettingsSchema.default(() => nousGoalsSettingsSchema.parse({})),
  lanes: nousLanesSettingsSchema.optional()
}).strict();
export type NousSettings = z.infer<typeof nousSettingsSchema>;
/** Legacy low-spend defaults belong to Claude; never let them move a Codex turn to another provider. */
export function nousSettingsWithProvider(settings: NousSettings): NousSettings {
  const provider = nousProvider(settings);
  const models = { ...settings.models };
  for (const kind of NOUS_TURN_KINDS) {
    if (models[kind]) models[kind] = normalizeModelChoice(models[kind]);
  }
  for (const lane of NOUS_LANE_IDS) if (models[lane] && !nousModelMatchesProvider(models[lane].model, provider)) delete models[lane];
  const lowSpend = { ...settings.lowSpend, models: { ...settings.lowSpend.models }, criticalModels: { ...settings.lowSpend.criticalModels } };
  for (const kind of NOUS_LOW_SPEND_KINDS) {
    if (!nousModelMatchesProvider(lowSpend.models[kind].model, provider)) {
      lowSpend.models[kind] = nousCheaperModel(provider);
    } else {
      lowSpend.models[kind] = normalizeModelChoice(lowSpend.models[kind]);
    }
    if (!nousModelMatchesProvider(lowSpend.criticalModels[kind].model, provider)) {
      const choice = nousCheaperModel(provider, true);
      lowSpend.criticalModels[kind] = { model: choice.model, effort: choice.effort === "none" ? "none" : "medium" };
    } else {
      lowSpend.criticalModels[kind] = normalizeCriticalModelChoice(lowSpend.criticalModels[kind]);
    }
  }
  return { ...settings, provider, models, lowSpend };
}

/**
 * Nous on a self-hosted install (operator decision 2026-10-27, B+C3): the owner's own Claude plan pays for every turn, so the
 * defaults are lean (Sonnet 5.5; batched inbox; a goal turn every 15 minutes at most; no shell, finished-pane sweeps, daily
 * review or pane board). Every value stays a setting, and a stored value always wins.
 */
const sonnet = (effort: "medium" | "low") => ({ model: "claude-sonnet-5-5", effort });
export const NOUS_PUBLIC_DEFAULTS = {
  maxTurnsPerHour: 6,
  shell: false,
  paneBoard: { enabled: false, language: "en" },
  standingOrders: { closeFinishedPanes: false, dailyReview: false, rsi: false },
  goals: { gapSeconds: 900 },
  models: { operator: sonnet("medium"), decision: sonnet("medium"), inbox: sonnet("low"), standing: sonnet("low"), helper: sonnet("low"), goal: sonnet("low") },
  // The maintainer's own business pages (operator 5/11, plan clipboard:NtXOwLkXVN1x): off until the owner turns them on in Dock tabs.
  dockTabs: { startup: false, funding: false, crypto: false }
} as const;
/** Stored Nous settings with the self-hosted defaults under them, one level deep for the grouped settings. */
export function withNousPublicDefaults(stored: Record<string, unknown>): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...NOUS_PUBLIC_DEFAULTS, ...stored };
  for (const key of ["paneBoard", "standingOrders", "goals", "models", "dockTabs"] as const) {
    const own = stored[key];
    merged[key] = { ...NOUS_PUBLIC_DEFAULTS[key], ...(own && typeof own === "object" ? own : {}) };
  }
  return merged;
}

/**
 * Nous Away mode (operator request 2026-10-17, plan clipboard:B7eTUHTJYg3X): what the operator's away grant lets Nous decide
 * alone. PROMOTE: promote dev to stable, only right after live:verify:dev passed; TEST_PANES: restart or close the operator's own
 * test panes. Never under any grant: npm or GitHub publishing, payments, deletes, sends to third parties, Warm code, pane-host or
 * browser-host restarts.
 */
export const nousAwayGrantSchema = z.enum(["PROMOTE", "TEST_PANES"]);
export type NousAwayGrant = z.infer<typeof nousAwayGrantSchema>;
export const nousAwaySchema = z.object({
  id: z.string().min(1).max(120),
  startedAt: isoDateTime,
  until: isoDateTime.nullable(),
  reason: z.string().max(500),
  mandate: z.string().max(2_000),
  grant: z.array(nousAwayGrantSchema)
}).strict();
export type NousAway = z.infer<typeof nousAwaySchema>;
/** Settings → Assistants & AI → Nous: the operator starts or ends Away, and widens or narrows its grant. */
export const nousAwayInputSchema = z.object({
  away: z.boolean(),
  grant: z.array(nousAwayGrantSchema).max(2).optional(),
  until: isoDateTime.optional()
}).strict();

/**
 * OFF: not turned on; PAUSED_MODEL: the model failed and Nous waits (the other notifications go out again meanwhile);
 * WAITING_QUOTA: no account of its provider has room for automatic turns; they wait, the operator's messages still run (4/11);
 * UNAVAILABLE: no turn can run here now (`unavailable` says why: dev, or a public install whose Claude Code is not signed in).
 */
export const nousStatusSchema = z.enum(["OFF", "IDLE", "THINKING", "PAUSED_MODEL", "WAITING_QUOTA", "UNAVAILABLE"]);
export type NousStatus = z.infer<typeof nousStatusSchema>;

export const nousExecutionSchema = z.object({
  turnId: z.string(), model: z.string(), effort: z.string().nullable(),
  phase: z.enum(["starting", "responding", "completed"])
});
export type NousExecution = z.infer<typeof nousExecutionSchema>;

export const nousStateSchema = z.object({
  status: nousStatusSchema,
  settings: nousSettingsSchema,
  execution: nousExecutionSchema.nullable().optional(),
  model: z.string(),
  effort: z.string(),
  /** `draft`: the answer as it is written (streamed, operator request 2026-10-24); the dock shows it with "Nous is writing…". */
  running: z.object({ turnId: z.string(), startedAt: isoDateTime, reason: nousTurnReasonSchema, draft: z.string().nullable().optional(),
    /** "Working on…": the label of the turn's newest tool call still running (plan clipboard:wRch_ZXi5o9t step A3), null between calls. */
    working: z.string().nullable().optional() }).nullable(),
  turnsThisHour: z.number().int().min(0),
  lastError: z.string().max(1_000).nullable(),
  unavailable: z.string().max(300).nullable().optional(),
  openDecisions: z.number().int().min(0),
  inbox: z.number().int().min(0),
  /** The inbox lines themselves (key, text, when queued), the dock's Inbox view; optional for older servers. */
  inboxItems: z.array(z.object({ key: z.string(), text: z.string(), at: isoDateTime.nullable() }).strict()).optional(),
  /** Nous Lanes (operator 19/12): how many are on and how many run a turn now, the hero's Lanes icon. */
  lanes: z.object({ on: z.number().int().min(0), running: z.number().int().min(0) }).strict().optional(),
  /** The open away session; absent or null while the operator is here. */
  away: nousAwaySchema.nullable().optional(),
  /** The goals (2026-10-27): how many are ACTIVE (the composer's Goals badge) and whether a goal turn is due or held. */
  goals: z.object({ active: z.number().int().min(0), nextAt: isoDateTime.nullable(), held: z.string().max(200).nullable() }).strict().optional()
}).strict();
export type NousState = z.infer<typeof nousStateSchema>;

/**
 * A file the operator sends Nous with a message (plan clipboard:hQg9iKGYDqx7): an image it looks at, a document it reads
 * as extracted text, a video it gets as a reference with sampled frames, or another file it knows by name and size.
 */
export const nousAttachmentIdSchema = z.string().regex(/^nous_file:[A-Za-z0-9_-]{6,80}$/);
export const nousAttachmentKindSchema = z.enum(["IMAGE", "DOCUMENT", "VIDEO", "FILE"]);
export type NousAttachmentKind = z.infer<typeof nousAttachmentKindSchema>;
/** The server appends the files' block (for Nous's turn) to the operator's message after this line; the dock hides it. */
export const NOUS_ATTACHMENTS_MARKER = "[[Attachments:";
export const NOUS_ATTACHMENTS_END = "[[End of attachments]]";
export const nousAttachmentSchema = z.object({
  id: nousAttachmentIdSchema,
  messageId: nousMessageIdSchema.nullable(),
  kind: nousAttachmentKindSchema,
  filename: z.string().min(1).max(200),
  mimeType: z.string().min(1).max(200),
  byteSize: z.number().int().min(1),
  width: z.number().int().min(1).nullable(),
  height: z.number().int().min(1).nullable(),
  durationSeconds: z.number().min(0).nullable(),
  /** How much of a document Nous can read, e.g. "FULL" or "PARTIAL: first 40 of 120 pages". */
  readable: z.string().max(300).nullable(),
  createdAt: isoDateTime
}).strict();
export type NousAttachment = z.infer<typeof nousAttachmentSchema>;

export const nousSendInputSchema = z.object({
  content: z.string().trim().default(""),
  // Any number of files a message (until 31/10 at most 10); each file's size stays bounded by its kind.
  attachmentIds: z.array(nousAttachmentIdSchema).optional(),
  // The Nous app's outbox id (nous_msg:acccb43f): a retry of a message SpaceApp already stored answers that message, never a second one.
  clientId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).optional(),
  // Reply (nous_msg:b1e70172): the message this one answers; SpaceApp stores its text as meta.quote.
  quoteId: nousMessageIdSchema.optional()
}).strict().refine((input) => input.content.length > 0 || Boolean(input.attachmentIds?.length), { message: "Write a message or attach a file." });

/**
 * A PATCH names only what it changes, inside a group too (run-spaceapp 1.2.0 lab 4/11: `{"paneBoard":{"enabled":true}}` filled the
 * group's other fields with their defaults, so a public install stored the pane board language el and its lines turned Greek).
 */
export const nousSettingsInputSchema = patchSchema(nousSettingsSchema).extend({
  lowSpend: groupPatchSchema(nousLowSpendSettingsSchema).optional(),
  paneBoard: groupPatchSchema(nousPaneBoardSettingsSchema).optional(),
  standingOrders: groupPatchSchema(nousStandingOrdersSettingsSchema).optional(),
  models: groupPatchSchema(nousModelsSettingsSchema).optional(),
  goals: groupPatchSchema(nousGoalsSettingsSchema).optional(),
  lanes: groupPatchSchema(nousLanesSettingsSchema).optional(),
  // A saved unknown value reads as Default; a PATCH with one is refused.
  characterMode: nousCharacterModeSchema.optional(),
  turboSince: z.never().optional()
}).strict();
export type NousSettingsInput = z.infer<typeof nousSettingsInputSchema>;
/** What a superior Nous sets here over Space Link (ADR-014 v2 step 9d): start and stop, turns an hour, the goal loop, the spend mode; never a grant or allowance. */
export const nousLinkSettingsInputSchema = nousSettingsInputSchema.pick({ enabled: true, maxTurnsPerHour: true, goals: true })
  .extend({ lowSpend: z.object({ mode: z.enum(["AUTO", "ON", "OFF"]) }).strict().optional() }).strict();
const NOUS_SETTINGS_GROUPS = ["dockTabs", "lowSpend", "paneBoard", "standingOrders", "models", "goals", "lanes"] as const;
/** The saved settings with a PATCH on them: a group the PATCH names keeps the fields it does not name. */
export function mergeNousSettings(before: NousSettings, patch: NousSettingsInput): NousSettings {
  const merged: Record<string, unknown> = { ...before, ...patch };
  for (const key of NOUS_SETTINGS_GROUPS) if (patch[key]) merged[key] = { ...before[key], ...patch[key] };
  if (patch.turboMode !== undefined && patch.turboMode !== before.turboMode) merged.turboSince = patch.turboMode ? new Date().toISOString() : undefined;
  return nousSettingsWithProvider(nousSettingsSchema.parse(merged));
}

export const nousDecisionAnswerInputSchema = z.object({
  answer: z.enum(["APPROVE", "DECLINE", "ANSWER"]),
  text: z.string().trim().min(1).max(2_000).optional(),
  /** ANSWER: the chosen option (nousDecisionOptions); its effect decides, `text` is only a note beside it. */
  optionId: nousDecisionOptionIdSchema.optional(),
  /** APPROVE only: approve this kind of decision from now on too. */
  always: z.boolean().optional(),
  /** A no only (DECLINE, or the decline option): how far it holds (Φ1.3 (4)). */
  scope: nousRefusalScopeSchema.optional()
}).strict().refine((input) => input.answer !== "ANSWER" || Boolean(input.text || input.optionId), { message: "An answer needs text or an option.", path: ["text"] })
  .refine((input) => !input.optionId || input.answer === "ANSWER", { message: "An option is an ANSWER.", path: ["optionId"] })
  .refine((input) => !input.always || input.answer === "APPROVE", { message: "Only an approval can be always.", path: ["always"] });
export type NousDecisionAnswerInput = z.infer<typeof nousDecisionAnswerInputSchema>;

/** "You could have decided this" on an answered decision, from the operator in the Nous dock. */
export const nousDecisionFeedbackInputSchema = z.object({ couldHaveDecided: z.boolean() }).strict();
export type NousDecisionFeedbackInput = z.infer<typeof nousDecisionFeedbackInputSchema>;

/** Plan map (operator request 2026-10-25): a server-wide condition that holds every plan until it clears. */
export const nousGlobalHoldSchema = z.object({
  kind: z.enum(["NOUS_OFF", "MODEL_PAUSED", "LOW_SPEND", "QUEUE_PAUSED", "QUEUE_DOWN", "PLAN_CONTROLLER_OFF", "OVERLOADED"]),
  text: z.string(), since: z.string().nullable()
}).strict();
export type NousGlobalHold = z.infer<typeof nousGlobalHoldSchema>;
/** What one plan waits on now and where Space learned it: the plan's own `waitsOn`, an unfinished dependency, its managed execution, its pane's board line, its pane's report, or a server-wide hold. */
export const nousPlanHoldSchema = z.object({
  kind: planWaitsOnKindSchema, what: z.string(), until: z.string().nullable(),
  source: z.enum(["PLAN", "DEPENDENCY", "EXECUTION", "PANE", "REPORT", "SERVER"])
}).strict();
export type NousPlanHold = z.infer<typeof nousPlanHoldSchema>;
export const nousPlanHoldsSchema = z.object({
  holds: z.array(nousGlobalHoldSchema),
  /**
   * What to do first (2026-10-25): the server-wide holds (no plan ids: they hold every plan), then each blocker someone can act on
   * (you, a third party, a promote, Nous), merged when plans wait on the same thing, then plans others depend on (FINISH).
   * A wait for a date or for another plan is not a blocker: the date passes, the other plan is listed itself.
   */
  unblockFirst: z.array(z.object({
    kind: z.union([planWaitsOnKindSchema, z.literal("FINISH")]), what: z.string(), planIds: z.array(z.string()), unsticks: z.number().int().min(0)
  }).strict()),
  /** The dates: each plan's due date (DUE) and the time a plan waiting for a date resumes (RESUMES), soonest first; overdue = passed. */
  dates: z.array(z.object({ planId: z.string(), title: z.string(), at: z.string(), kind: z.enum(["DUE", "RESUMES"]), overdue: z.boolean() }).strict())
}).strict();
export type NousPlanHolds = z.infer<typeof nousPlanHoldsSchema>;

/** One plan row of the dock's overview. */
const nousOverviewPlanSchema = z.object({
    id: z.string(), title: z.string(), progress: z.number().int().min(0).max(100), status: z.string(),
    /** `pane` names the plan's pane only while it is open; `paneClosed`: its pane was closed or deleted (operator request 2026-10-26). */
    room: z.string().nullable(), pane: z.string().nullable(), paneClosed: z.boolean().optional(), nextStep: z.string().nullable(),
    /** The open pane's id (plan clipboard:PHmjUTRmWM6C: Needs you ties a pane's cards to its plan). */
    paneId: z.string().nullable().optional(),
    /** Its pane is working now (the state the Live view's Running tile counts; plan clipboard:RXqSSUQSdwJK). */
    active: z.boolean().optional(),
    /** The plan map (2026-10-25): dependency depth (0 = depends on no open plan), the open plans it depends on, its date and hold. */
    level: z.number().int().min(0).optional(), dependsOn: z.array(z.string()).optional(), dueAt: z.string().nullable().optional(),
    overdue: z.boolean().optional(), hold: nousPlanHoldSchema.nullable().optional(),
    /** Parked now (plan clipboard:7S_jA46vDkU9): why, and how many resume conditions are met. */
    parked: z.object({ reason: z.string(), met: z.number().int().min(0), total: z.number().int().min(0),
      /** Each resume condition (operator nous_msg:8076f33e): who or what it waits on, its text, a DATE check's date, OPEN or MET. */
      conditions: z.array(z.object({ who: z.string(), what: z.string(), at: z.string().nullable(), state: z.enum(["OPEN", "MET"]), metAt: z.string().nullable() }).strict()).optional()
    }).strict().optional()
  }).strict();

/** The dock's overview: every open plan, what needs the operator's hands, the release trains and Nous's plan map. */
export const nousOverviewSchema = z.object({
  plans: z.array(nousOverviewPlanSchema),
  /** Closed plans with work left, under 100% or parked now (operator nous_msg:8076f33e): the Plans view and the board's Plans column show them. */
  closedPlans: z.array(nousOverviewPlanSchema).optional(),
  needsHands: z.array(z.object({ id: z.string(), source: z.string(), title: z.string(), room: z.string().nullable() }).strict()),
  trains: z.string(),
  planMap: z.string().nullable(),
  planHolds: nousPlanHoldsSchema.optional(),
  /** The dock's live stats (plan clipboard:wr9yNPJwkDrp): the owner's rooms and their CLI panes by state, from the world's activity samples. */
  live: z.object({
    rooms: z.number().int().min(0),
    agents: z.object({ running: z.number().int().min(0), waiting: z.number().int().min(0), idle: z.number().int().min(0), total: z.number().int().min(0) }).strict()
  }).strict().optional(),
  /** The dock's Panes cards (plan clipboard:MAongwnxq9Ro): every open pane with Nous's last check, verdict and next check. */
  panes: z.array(z.object({
    paneId: z.string(), roomId: z.string(), room: z.string(), pane: z.string(), state: z.string().nullable(),
    checkedAt: z.string().nullable(), verdict: z.enum(["OK_WORKING", "WAITING_OPERATOR", "WAITING_DATE", "NEEDS_ACTION", "BLOCKED", "OPERATOR_TEST", "KEEP_OPEN", "WAITING_OTHER"]).nullable(),
    note: z.string().nullable(), nextCheckAt: z.string().nullable(), dueAt: z.string(), overdue: z.boolean(),
    /** Pane Watch step 10 (plan clipboard:JDehxybeEgwv): when the pane last changed (report, state, cards, plan, work); after checkedAt = changed since Nous's check. */
    changedAt: z.string().nullable().optional(),
    /** The pane's newest report (plan clipboard:ot6-jLKOWDNC); its summary is the pane's own words. */
    report: z.object({ at: z.string(), status: z.string(), source: z.enum(["AGENT", "AUTO"]), summary: z.string() }).strict().nullable().optional()
  }).strict()).optional()
}).strict();
export type NousOverview = z.infer<typeof nousOverviewSchema>;
