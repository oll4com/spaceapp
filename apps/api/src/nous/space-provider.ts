import { setTimeout as delay } from "node:timers/promises";
import { claudePoolWaitMs } from "../cli-adapters/claude/transcript.js";
import { turnFailureCode, type TurnFailureCode } from "../error-cause.js";
import { refusalCodeOf, refusalKind, type SpaceFailureKind } from "./gateway-refusal.js";
import { NOUS_EFFORTS, NOUS_FREE_POOLS, NOUS_SPACE_ROUTES, nousAutoEffort, nousModelLabel, nousRouteModel, nousSpaceModel,
  type GatewayProviderRoute, type NousFailureCause, type NousFreePool, type NousRoute, type NousProviderModel, type NousRunProvider, type NousSpaceRouteState } from "@space/contracts";

/**
 * Nous's "Space" provider (operator 3/11 15:03 BKK and nous_msg:6814c9eae, plan clipboard:52W5YTibb65k): every Space Gateway route in the
 * Gateway's provider order. An explicit model ("codex:gpt-6-astra") runs on its route only: when that route has no room the caller gets a
 * structured refusal (route, model, why, reset when known), never another model. An auto model tries the enabled routes in order, each with its
 * own model of the same class, and says which route served. Account exhaustion stays inside the Gateway (fill-first moves to the next account);
 * what reaches Nous is a pool refusal, a transient throttle or outage, or a refused credential, and each route cools down on its own: no lock
 * of one route ever holds another, so concurrent turns and helpers on different routes run side by side.
 */
export interface SpaceRoute extends NousSpaceRouteState { prefix: string; provider: NousRunProvider; models: NousProviderModel[]; quota?: { ready: boolean; key: string };
  /** Why it is not available, for code to read (`reason` is for people): `usage_limit_reached` when its accounts have no room. */
  code?: string;
  /** A free or granted pool (NOUS_FREE_POOLS): OpenCode runs its namespaced id on Space Gateway's `/pools/<slug>`; only background and helper choices (`free: true`) use it. */
  free?: boolean }
export interface SpaceAttempt { route: NousRoute; name: string; runtime: string; provider: NousRunProvider; model: string; effort: string; free?: boolean;
  /** The namespaced id the turn's facts keep: the route and model that served. */
  id: string }
/** `code` (Φ2): a thrown failure's code when it is Space's own restart or database (turn-space-down.ts). */
export interface SpaceRouteFailure { route: NousRoute; name: string; model: string | null; kind: SpaceFailureKind | "skipped"; reason: string; resetAt: string | null; code?: TurnFailureCode;
  /** Skipped for its own earlier failure: `resetAt` ends that pause, it is no quota reset. */
  cooling?: true;
  /** The runner's code or the Gateway's for the refused call; missing: neither named one, so the kind is "other". */
  gatewayCode?: string }

/**
 * The Nous app's Live voice call (operator decision ab7b76db 15/11, plan clipboard:f5TgJ4IIJF1m), in this order, on Space Gateway's `/pools/<slug>` under the `nous-live` key. Only `nous/live/*`
 * may import it (guard: nous-space-provider.test.ts); turns and helpers use NOUS_FREE_POOLS instead.
 */
export const NOUS_LIVE_POOLS = [
  { slug: "gemini", model: "gemini-3-flash-preview" }, { slug: "gemini", model: "gemini-3.5-flash-lite" },
  { slug: "groq", model: "openai/gpt-oss-120b" }, { slug: "inception", model: "mercury-3" },
  // 16/11: Cloudflare scout answered in 0.5-1.2 s and handed real work off 3/3 while Gemini and groq were rate limited (probes.md).
  { slug: "cloudflare", model: "@cf/meta/llama-4-scout-17b-16e-instruct" }
] as const;

export { nousModelTier } from "@space/contracts";
export type { SpaceFailureKind } from "./gateway-refusal.js";
/** Space Gateway's pace hold of background work (plan clipboard:DotwYXVD2N3n): today's share of every account's week is used. */
export const NOUS_PACE_HOLD = "PACE_CAP";
/** The pace hold, and the Gateway's fill-first reserve (the last Claude account with room is kept for the operator's turns): Max still has room. */
const MAX_HOLDS = new Set<string | null>([NOUS_PACE_HOLD, "POOL_RESERVED"]);
/** A route's model for a class (shared with Gateway /pools/space). */
export const routeModel = (models: NousProviderModel[], tier: 1 | 2 | 3): NousProviderModel | null => nousRouteModel(models, tier);

/** The effort itself when the model takes it, else the nearest it takes (the lower on a tie). */
export function nearestEffort(effort: string, efforts: string[]): string {
  if (efforts.includes(effort)) return effort;
  const at = NOUS_EFFORTS.indexOf(effort as typeof NOUS_EFFORTS[number]);
  return [...efforts].sort((a, b) => {
    const [x, y] = [NOUS_EFFORTS.indexOf(a as typeof NOUS_EFFORTS[number]), NOUS_EFFORTS.indexOf(b as typeof NOUS_EFFORTS[number])];
    return Math.abs(x - at) - Math.abs(y - at) || x - y;
  })[0] ?? effort;
}

const attemptOf = (route: SpaceRoute, model: NousProviderModel, effort: string): SpaceAttempt => ({ route: route.route, name: route.name, runtime: route.runtime,
  provider: route.provider, model: model.id, effort: nearestEffort(effort === "auto" ? nousAutoEffort(model.id) : effort, model.efforts), id: `${route.prefix}:${model.id}`, ...(route.free ? { free: true } : {}) });
/** What a choice may use: only `free: true` (background and helper turns, operator 7/12) lets auto try the free pools. */
export type SpaceChoice = { model: string; effort: string; free?: boolean;
  /** The subscription pools with no room for Nous now (NousTokens.noRoom): an auto model tries their routes after the routes that have room. */
  noRoom?: string[];
  /** The operator's turn: a cooling route is tried last, never skipped (Response time 18/11 #4: Argon cooled while it served an inbox turn). */
  lastResort?: boolean;
  /** The free pools an operator turn takes last, after every declared route (operator 9/12: Z.AI; the other pools and decision turns stay `free` only). */
  operatorPools?: NousFreePool[] };

/** What a choice tries: an explicit model its route only; an auto model each enabled, available route in order. */
export function spaceAttempts(choice: SpaceChoice, routes: SpaceRoute[]): { explicit: boolean; attempts: SpaceAttempt[]; skipped: SpaceRouteFailure[] } {
  const parsed = nousSpaceModel(choice.model);
  if (!parsed) return { explicit: true, attempts: [], skipped: [] };
  if (!("auto" in parsed)) {
    const route = routes.find((entry) => entry.route === parsed.route);
    // An unavailable route lists its models for Settings only; it is skipped with its reason, never tried.
    const served = route?.available ? route.models : [];
    const model = served.find((entry) => entry.id === parsed.model);
    const attempts: SpaceAttempt[] = [];
    const skipped: SpaceRouteFailure[] = [];
    if (route && model) attempts.push(attemptOf(route, model, choice.effort));
    else skipped.push({ route: parsed.route, name: NOUS_SPACE_ROUTES[parsed.route].name, model: parsed.model, kind: "skipped",
      reason: route?.reason ?? "This model is not in the route's catalog now.", resetAt: route?.resetAt ?? null });
    // Operator rule 4/12 (space_memory:88f3f39e, supersedes 22/11 c74c7453): an explicit model is never switched, Argon and Neon included.
    return { explicit: true, attempts, skipped };
  }
  const attempts: SpaceAttempt[] = [];
  const skipped: SpaceRouteFailure[] = [];
  for (const route of routes) {
    if (!route.enabled || (route.free && choice.free !== true && !choice.operatorPools?.includes(route.route as NousFreePool))) continue;
    const model = route.available ? routeModel(route.models, parsed.auto) : null;
    if (model) attempts.push(attemptOf(route, model, choice.effort));
    else skipped.push({ route: route.route, name: route.name, model: null, kind: "skipped", reason: route.reason ?? "No model for this turn.", resetAt: route.resetAt ?? null });
  }
  // Operator 8/11 (ops's 5-hour window at 4%, Nous still on Opus): a pool past Nous's reserve serves only after the routes that have room.
  // Operator 7/12 evening: the granted/free pools stay last, behind a declared route even when it has no room.
  // Operator 10/12 (audit 10/12 step 2, rule 17/11): the paid Claude API key is held with Claude, so it runs after Max, never ahead of it.
  const pool = (attempt: SpaceAttempt) => attempt.route === "CLAUDE_OPENCODE" ? "claude" : attempt.provider;
  const held = (attempt: SpaceAttempt) => attempt.free ? 2 : choice.noRoom?.includes(pool(attempt)) ? 1 : 0;
  return { explicit: false, attempts: attempts.sort((left, right) => held(left) - held(right)), skipped };
}

/** When a refused route is back: a spent API budget by its code, else what the refusal says ("back in 2h 13m", "try again in 30s" or a timestamp). */
export function refusalResetAt(message: string, now: number, code: string | null = null): number | null {
  const date = new Date(now);
  if (code === "DAILY_ALLOWANCE_REACHED") return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1);
  if (code === "MONTHLY_BUDGET_REACHED") return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
  const back = claudePoolWaitMs(message);
  if (back !== null) return now + back;
  // The wait as a number and its unit ("in 30s", "in 5 minutes"), never milliseconds.
  const again = /\bin (\d+) ?([smh])(?!s)/i.exec(message);
  if (again) return now + Number(again[1]) * { h: 3_600_000, m: 60_000, s: 1_000 }[again[2]!.toLowerCase() as "s" | "m" | "h"];
  // OpenCode's API limit (6/12): "You will regain access on 2027-01-01 at 00:00 UTC."
  // format: iso-date
  const regain = /regain access on (\d{4}-\d\d-\d\d) at (\d\d:\d\d) UTC/i.exec(message);
  if (regain && Date.parse(`${regain[1]}T${regain[2]}:00Z`) > now) return Date.parse(`${regain[1]}T${regain[2]}:00Z`);
  const stamp = /\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?Z/.exec(message);
  const at = stamp ? Date.parse(stamp[0]) : NaN;
  return Number.isFinite(at) && at > now ? at : null;
}

// Without a reset in the refusal, a pool refusal is probed again after 5 minutes (the Gateway's cached quota may be stale), a throttle or outage after 1.
const QUOTA_PROBE_MS = 5 * 60_000;
const TRANSIENT_MS = 60_000;
// A route the worker stopped for silence (apps/worker/src/nous-turn.ts NOUS_FIRST_REPLY_MS, 2 min since 28/11) cost a turn 5 minutes to find out: after 1 minute's
// rest each next turn paid it again (Response time 27-28/11: 10 such stops, 22:06/22:22/22:31Z one outage), so it rests three times that.
const SILENT_MS = 15 * 60_000;
// 10/12 05:08-06:52Z: Z.AI's 402 credit_spent (the Gateway's own sums, not a stale cache) was probed every 5 min and failed 11 turns; a spent grant comes back only by an operator change.
const CREDIT_REFUSALS = new Set(["credit_spent", "credit_expired", "credit_not_recorded"]);
const CREDIT_REST_MS = 6 * 3_600_000;
// A pool with no usable account (Gateway 503 no_accounts, 9 OVH and 2 Groq turns failed 8-10/12) rests like a quota refusal, not the 1-minute outage rest.
const NO_ACCOUNTS = "no_accounts";
// 13-14/12: Argon's 404 rested 1 min each time and failed 14 turns over to Bedrock; a dead model (HTTP 404) 3 times in a row rests 30 min, doubling to 6 h, until it answers.
// Only the 404: a throttle, quota or transient outage keeps its own rest, so no live route is held longer.
const DEAD_MODEL = "http_404";
const FAIL_STREAK = 3;
const STREAK_REST_MS = 30 * 60_000;
const STREAK_MAX_MS = 6 * 3_600_000;

/** A route that refused: what, why, and when it is expected back. */
// 6/12 13:16Z (nous_msg:b09cb0bd): Antigravity's HTTP 403 with every other route out of quota posted "The turn failed" and retried every few seconds.
// 7/12 08:17-09:59Z (Nous queue 2026-12-08, 28 operator turns failed): Gemini's HTTP 503 while Claude and its API key were out is the same wait.
const ROOMLESS_CODES = new Set(["http_403", "http_500", "http_502", "http_503", "http_504"]);
const roomless = (failure: SpaceRouteFailure) => failure.kind === "quota" || failure.kind === "skipped" || (failure.kind === "unavailable" && ROOMLESS_CODES.has(failure.gatewayCode ?? ""));
/** No route had room: each ran out of quota, was skipped, or refused with HTTP 403 or 5xx while the others had no room either. */
export const spaceOutOfRoom = (failures: SpaceRouteFailure[]) => failures.length > 0 && failures.every(roomless) && failures.some((failure) => failure.kind !== "unavailable");

export class SpaceRouteError extends Error {
  /** `acted`: the run had already called a tool, so it never moved to another route. */
  constructor(message: string, readonly failures: SpaceRouteFailure[], readonly explicit: boolean, readonly acted = false) { super(message); }
  /** The refusal that ended the turn: an explicit model's own, else the last route's; none when no route had room. */
  get own(): SpaceRouteFailure | undefined { return this.explicit ? this.failures[0] : spaceOutOfRoom(this.failures) ? undefined : this.failures.at(-1); }
  get kind(): SpaceFailureKind { return !this.own || this.own.kind === "skipped" ? "quota" : this.own.kind; }
}

/** A failed turn's code: a direct provider's own, or that of the route whose refusal ended it. */
export const failureCodeOf = (error: unknown): string | null => (error instanceof SpaceRouteError ? error.own?.gatewayCode : (error as { code?: string } | null)?.code) ?? null;
export const failureKindOf = (error: unknown): SpaceFailureKind => error instanceof SpaceRouteError ? error.kind : refusalKind(failureCodeOf(error), (error as { provider?: string } | null)?.provider ?? "") ?? "other";
/** The cause a failed turn's facts store (nousFailureCause), so the Score and the scorecard never read its error text again. */
export function turnFailureCause(error: unknown): NousFailureCause {
  const kind = failureKindOf(error);
  if (kind === "quota") return "quota";
  if (kind === "throttle" || kind === "unavailable") return "gateway";
  return failureCodeOf(error) === "INVALID_PROMPT" ? "system_prompt" : "other";
}

const clip = (value: string, max: number) => value.length > max ? `${value.slice(0, max - 1)}…` : value;
export const spaceRoutePrefix = (route: NousRoute) => route in NOUS_FREE_POOLS ? NOUS_FREE_POOLS[route as keyof typeof NOUS_FREE_POOLS].prefix : NOUS_SPACE_ROUTES[route as GatewayProviderRoute].prefix;
const describe = (failure: SpaceRouteFailure) => `${failure.model ? nousModelLabel(`${spaceRoutePrefix(failure.route)}:${failure.model}`) : failure.name}: `
  + `${clip(failure.reason, 240)}${failure.resetAt ? ` (back about ${failure.resetAt.slice(0, 16).replace("T", " ")} UTC)` : ""}`;

export interface SpaceRunResult { text: string; isError: boolean; costUsd?: number | null; tokens?: Record<string, unknown> | null; code?: string }
export interface SpaceRunHooks {
  /** Lanes respect a prior quota refusal even for their preferred model; the runner can then use background Auto. */
  lane?: boolean;
  /** Before each attempt: the route about to run and, after a failover, why; returns text to add to the prompt (earlier attempts' tool results). */
  onAttempt?(attempt: SpaceAttempt, index: number, after: SpaceRouteFailure | null): Promise<string> | string;
  /** False when the failed attempt already acted and nothing guards a repeat (a helper's tool calls): then its failure is the answer. */
  mayFailOver?(): boolean;
  /** True once the turn called a tool on any attempt: its throttled route is then asked again only once. */
  acted?(): boolean;
  /** The turn's id in Space Gateway's request log. */
  turnId?: string;
  signal?: AbortSignal;
}

/** Stable 10/12: 10 of 22 failed Nous turns had Azure Sol's per-minute token limit ("try again in 1s/9s/22s") before spent routes; a wait this short is asked again,
 * twice for a turn that has not acted (plan OtJmfz3Ja-WN step 2: 10:41-11:28Z the one retry met the same minute's limit). */
const THROTTLE_WAIT_MS = 30_000;
const THROTTLE_RETRIES = 2;

export function createSpaceRouter(deps: { routes(): Promise<SpaceRoute[]>; refusalCode?: (turnId: string, since: number) => Promise<string | null>; now?: () => number; sleep?: (ms: number, signal?: AbortSignal) => Promise<void> }) {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number, signal?: AbortSignal) => delay(ms, undefined, { signal }).catch(() => undefined));
  // Per route, never one lock for all: a route cooling down only skips itself.
  const cooling = new Map<NousRoute, { until: number; kind: SpaceFailureKind; reason: string; model: string; code: string | null; quotaKey?: string }>();
  const coolingOf = (route: NousRoute) => {
    const entry = cooling.get(route);
    if (entry && entry.until <= now()) cooling.delete(route);
    return cooling.get(route) ?? null;
  };
  const streak = new Map<NousRoute, number>();
  const answered = (route: NousRoute) => { cooling.delete(route); streak.delete(route); };
  const codeOf = (turnId: string | undefined, provider: NousRunProvider, code: string | undefined, since: number) =>
    refusalCodeOf(code, provider, async () => turnId ? deps.refusalCode?.(turnId, since) : null);
  function failed(attempt: SpaceAttempt, text: string, gatewayCode: string | null, route?: SpaceRoute, code?: TurnFailureCode): SpaceRouteFailure {
    const reset = refusalResetAt(text, now(), gatewayCode);
    const said = refusalKind(gatewayCode, attempt.provider) ?? "other";
    // A refusal that names a far reset is a spent limit whatever its status (6/12: Claude's API limit answers 400, "regain access on 2027-01-01").
    const kind = (said === "unavailable" || said === "throttle") && reset !== null && reset > now() + QUOTA_PROBE_MS ? "quota" : said;
    const run = kind === "unavailable" && gatewayCode === DEAD_MODEL ? (streak.get(attempt.route) ?? 0) + 1 : 0;
    if (run) streak.set(attempt.route, run);
    if (kind === "quota" || kind === "throttle" || kind === "unavailable") {
      const until = kind === "quota" ? (CREDIT_REFUSALS.has(gatewayCode ?? "") ? reset ?? now() + CREDIT_REST_MS : Math.min(reset ?? Infinity, now() + QUOTA_PROBE_MS))
        : reset ?? now() + Math.max(gatewayCode === "NO_REPLY" ? SILENT_MS : gatewayCode === NO_ACCOUNTS ? QUOTA_PROBE_MS : TRANSIENT_MS,
          run >= FAIL_STREAK ? Math.min(STREAK_REST_MS * 2 ** (run - FAIL_STREAK), STREAK_MAX_MS) : 0);
      cooling.set(attempt.route, { until, kind, reason: text, model: attempt.model, code: gatewayCode, quotaKey: route?.quota?.key });
    }
    return { route: attempt.route, name: attempt.name, model: attempt.model, kind, reason: text, resetAt: reset === null ? null : new Date(reset).toISOString(), ...(code ? { code } : {}), ...(gatewayCode ? { gatewayCode } : {}) };
  }
  // Operator 27/10 and 17/11: the paid Claude API key serves only when every Max account is at 100%, never while Max has room or is only pace- or reserve-held.
  const maxHeldApiKey = (attempt: SpaceAttempt, routes: SpaceRoute[]) => {
    if (attempt.route !== "CLAUDE_OPENCODE") return false;
    const cool = coolingOf("CLAUDE");
    if (cool && MAX_HOLDS.has(cool.code)) return true;
    // Max's own quota refusal is fresher than the cached room; a throttle or outage leaves that room in place.
    return cool?.kind !== "quota" && routes.find((route) => route.route === "CLAUDE")?.quota?.ready === true;
  };
  return {
    codeOf,
    /** The first route an auto model may run on now (on, with room, not cooling); null for an explicit model or when none may. */
    async first(choice: SpaceChoice): Promise<SpaceAttempt | null> {
      const routes = await deps.routes();
      const plan = spaceAttempts(choice, routes);
      return plan.explicit ? null : plan.attempts.find((attempt) => !coolingOf(attempt.route) && !maxHeldApiKey(attempt, routes)) ?? null;
    },
    /** A route's cool-down, for the catalog's reasons. */
    cooling: (route: NousRoute) => { const entry = coolingOf(route); return entry ? { until: new Date(entry.until).toISOString(), kind: entry.kind, reason: entry.reason } : null; },
    async run<T extends SpaceRunResult>(choice: SpaceChoice, call: (attempt: SpaceAttempt, extraPrompt: string) => Promise<T>, hooks: SpaceRunHooks = {}): Promise<T & { attempt: SpaceAttempt; failures: SpaceRouteFailure[] }> {
      const routes = await deps.routes();
      // Every new turn starts at the configured first route. A fresh cached quota recovery cancels only quota cooldowns,
      // never auth/outage/rate backoff. Unchanged stale "room" cannot repeatedly override a real refusal.
      for (const route of routes) {
        const cool = coolingOf(route.route);
        if (cool?.kind === "quota" && route.quota?.ready && route.quota.key !== cool.quotaKey) cooling.delete(route.route);
      }
      const plan = spaceAttempts(choice, routes);
      const failures: SpaceRouteFailure[] = [...plan.skipped];
      let last: SpaceRouteFailure | null = null;
      const deferred = new Set<SpaceAttempt>();
      // The loop also reaches the attempts it defers to its end.
      for (const [index, attempt] of plan.attempts.entries()) {
        // Operator 6/11 14:10 BKK (step 6): a pace or reserve hold is no shortage, so the paid Claude API key never takes Claude Max's held work.
        if (!plan.explicit && maxHeldApiKey(attempt, routes)) {
          failures.push({ route: attempt.route, name: attempt.name, model: attempt.model, kind: "skipped", reason: "Claude Max has room or is only pace- or reserve-held: the paid Claude API key serves only when every Max account is at 100%", resetAt: null });
          continue;
        }
        const prior = coolingOf(attempt.route);
        const respectCooldown = !plan.explicit || (hooks.lane && prior?.kind === "quota");
        const cool = respectCooldown && !deferred.has(attempt) ? prior : null;
        // Argon's own quota/model outage leaves Neon/Hydrogen free; a dead Antigravity sign-in is shared by every model on the route.
        if (cool && !(attempt.route === "ANTIGRAVITY" && (attempt.model.includes("hydrogen") || attempt.model.includes("neon")) && cool.model.includes("argon") && cool.code !== "SIGN_IN_NEEDED")) {
          if (choice.lastResort) { deferred.add(attempt); plan.attempts.push(attempt); continue; }
          failures.push({ route: attempt.route, name: attempt.name, model: attempt.model, kind: "skipped", cooling: true, reason: `cooling down after: ${clip(cool.reason, 200)}`, resetAt: new Date(cool.until).toISOString(), ...(cool.code ? { gatewayCode: cool.code } : {}) });
          continue;
        }
        // Operator 28/11 (nous_msg:38c0d3c3): a failover reads room now, not at the turn's start (Claude's 5-minute silence aged Codex's state);
        // order and models stay; an unreadable state never takes room away.
        if (last && !plan.explicit && attempt.route !== last.route) {
          const live = (await deps.routes().catch(() => null))?.find((route) => route.route === attempt.route);
          if (live && !live.available) {
            failures.push({ route: attempt.route, name: attempt.name, model: attempt.model, kind: "skipped", reason: live.reason ?? "No room now.", resetAt: live.resetAt ?? null });
            continue;
          }
        }
        const extra = await hooks.onAttempt?.(attempt, index, last) ?? "";
        const startedAt = now();
        let result: T;
        let thrown: TurnFailureCode | undefined;
        try {
          result = await call(attempt, extra);
        } catch (error) {
          if (hooks.signal?.aborted) throw error;
          result = { text: error instanceof Error ? error.message : String(error), isError: true, code: (error as { code?: string } | null)?.code } as T;
          thrown = turnFailureCode(error);
        }
        if (!result.isError) {
          answered(attempt.route);
          return { ...result, attempt, failures };
        }
        let text = result.text || "The provider stopped.";
        let gatewayCode = await codeOf(hooks.turnId, attempt.provider, result.code, startedAt);
        // 13/11 18:07 UTC (Codex at its usage limit; its CLI said only "exceeded retry limit, last status: 429"): a throttle after which the
        // Gateway shows the route's pool out of quota is that quota.
        if (refusalKind(gatewayCode, attempt.provider) === "throttle") {
          const after = (await deps.routes().catch(() => [])).find((route) => route.route === attempt.route);
          if (after && !after.available && after.code === "usage_limit_reached") { text = `${text} — ${after.reason}`; gatewayCode = after.code; }
        }
        last = failed(attempt, text, gatewayCode, routes.find((route) => route.route === attempt.route), thrown);
        failures.push(last);
        // An explicit model is never replaced; the turn's own failure, a refused credential or an attempt that acted unguarded stop here.
        // Stable 13/11 14:31 BKK (Azure gpt-5-mini 401 failed every background turn): a free/granted pool's failure of any kind goes on to the next route.
        // Response time 17/11 and 22/11 (8 operator waits of 9-33 min): a route's unlisted refusal (Argon 404, a lost Gemini sign-in) ended
        // each operator turn before Claude, which served; an operator turn goes on past any route's own refusal and stops only on its own failure.
        const stops = choice.lastResort ? refusalKind(gatewayCode, attempt.provider) === "other" : !attempt.free && (last.kind === "auth" || last.kind === "other");
        if (plan.explicit || stops || hooks.mayFailOver?.() === false) break;
      }
      const retry = async (attempt: SpaceAttempt): Promise<(T & { attempt: SpaceAttempt; failures: SpaceRouteFailure[] }) | null> => {
        const startedAt = now();
        let result: T;
        let thrown: TurnFailureCode | undefined;
        try {
          result = await call(attempt, await hooks.onAttempt?.(attempt, plan.attempts.indexOf(attempt), last) ?? "");
        } catch (error) {
          if (hooks.signal?.aborted) throw error;
          result = { text: error instanceof Error ? error.message : String(error), isError: true, code: (error as { code?: string } | null)?.code } as T;
          thrown = turnFailureCode(error);
        }
        if (!result.isError) {
          answered(attempt.route);
          return { ...result, attempt, failures };
        }
        const text = result.text || "The provider stopped.";
        last = failed(attempt, text, await codeOf(hooks.turnId, attempt.provider, result.code, startedAt), routes.find((route) => route.route === attempt.route), thrown);
        failures.push(last);
        return null;
      };
      const goesOn = () => !plan.explicit && !(last && (last.kind === "auth" || last.kind === "other")) && hooks.mayFailOver?.() !== false;
      // Every route spent and one throttle said it is back within seconds: wait for it and ask that route again, unless the turn acted or stopped itself.
      for (let round = 0; round < THROTTLE_RETRIES && last && goesOn() && !(round > 0 && hooks.acted?.()); round++) {
        const soon = failures.findLast((failure) => failure.kind === "throttle" && failure.resetAt && Date.parse(failure.resetAt) - now() <= THROTTLE_WAIT_MS);
        const again = soon && plan.attempts.find((attempt) => attempt.route === soon.route && attempt.model === soon.model);
        if (!soon || !again) break;
        await sleep(Math.max(0, Date.parse(soon.resetAt!) - now()), hooks.signal);
        if (hooks.signal?.aborted) throw new SpaceRouteError(`${describe(last)} — stopped while waiting for ${soon.name}.`, failures, false);
        const served = await retry(again);
        if (served) return served;
      }
      // Plan OtJmfz3Ja-WN step 2: before the turn fails, a Claude route that had no room at its start and has room now is asked once; the order stays.
      if (goesOn()) {
        const tried = new Set(failures.filter((failure) => failure.kind !== "skipped").map((failure) => failure.route));
        const live = await deps.routes().catch(() => []);
        const claude = spaceAttempts(choice, live).attempts
          .find((attempt) => attempt.model.startsWith("claude-") && !tried.has(attempt.route) && !coolingOf(attempt.route) && !maxHeldApiKey(attempt, live));
        const served = claude ? await retry(claude) : null;
        if (served) return served;
      }
      const kinds = new Set(failures.map((failure) => failure.kind));
      const list = failures.map(describe).join("; ");
      if (plan.explicit) {
        const failure = failures[0];
        const what = failure?.kind === "quota" || failure?.kind === "skipped" ? "quota exhausted or unavailable" : failure?.kind === "auth" ? "credential refused" : "failed";
        throw new SpaceRouteError(`Space provider, explicit model — ${what}: ${list || "no such route"}. An explicit model is never switched; choose an Auto model in Settings → Nous to fail over.`, failures, true);
      }
      // Only routes that ran and failed: a route skipped (off for Nous, no model, cooling down) is no failure of this turn.
      const tried = failures.slice(0, -1).filter((failure) => failure.kind !== "skipped");
      const earlier = tried.length ? ` (earlier: ${tried.map(describe).join("; ")})` : "";
      if (last && (last.kind === "auth" || last.kind === "other")) throw new SpaceRouteError(`${describe(last)}${earlier}`, failures, false);
      if (last && hooks.mayFailOver?.() === false) throw new SpaceRouteError(`${describe(last)} — not retried on another route: this run had already acted.${earlier}`, failures, false, true);
      if (last && !spaceOutOfRoom(failures)) throw new SpaceRouteError(`${describe(last)}${earlier}`, failures, false);
      throw new SpaceRouteError(`Space provider: quota exhausted or unavailable on every enabled route${kinds.size ? "" : " (none is on)"}: ${list || "no route is on in Space Gateway → Settings → Routing"}.`, failures, false);
    }
  };
}
export type SpaceRouter = ReturnType<typeof createSpaceRouter>;
