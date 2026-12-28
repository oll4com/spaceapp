import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { GATEWAY_DEFAULT_PROVIDER_ORDER, NOUS_FREE_POOLS, NOUS_SPACE_ROUTES, NOUS_TURN_REASONS, nousFailureCause, nousModelLabel, nousModelMatchesProvider, nousSpaceModel } from "@space/contracts";
import { InMemoryNousRepository } from "@space/db";
import { createNousProviderCatalog } from "../src/nous/providers.js";
import { rankedFreePools } from "@space/gateway";
import { createNousService, NOUS_NOTHING_NEW, type NousRunner } from "../src/nous/service.js";
import { gatewayRefusalCode, refusalKind } from "../src/nous/gateway-refusal.js";
import { createSpaceRouter, failureKindOf, nearestEffort, refusalResetAt, routeModel, spaceAttempts, SpaceRouteError, turnFailureCause, type SpaceRoute, type SpaceRouteFailure } from "../src/nous/space-provider.js";
import { helperRunner, NOUS_MANAGED_NOTE, NOUS_PUBLIC_NOTE, turnRunner, withEarlierAttempts } from "../src/nous/wiring.js";

const route = (name: SpaceRoute["route"], provider: SpaceRoute["provider"], prefix: string, models: SpaceRoute["models"], extra: Partial<SpaceRoute> = {}): SpaceRoute =>
  ({ route: name, name, runtime: provider, prefix, provider, enabled: true, available: true, reason: null, models, ...extra });
const claudeModels = [{ id: "claude-fable-5-1", label: "Fable", efforts: ["low", "medium", "high", "xhigh", "max"] }, { id: "claude-opus-5-5", label: "Opus", efforts: ["low", "medium", "high", "xhigh", "max"] },
  { id: "claude-sonnet-5-5", label: "Sonnet", efforts: ["low", "medium", "high", "xhigh", "max"] }, { id: "claude-haiku-5-5", label: "Haiku", efforts: ["low", "medium", "high", "xhigh", "max"] }];
const codexModels = [{ id: "gpt-6-astra", label: "Astra", efforts: ["low", "medium", "high", "xhigh"] }, { id: "gpt-6.1-sol", label: "Sol", efforts: ["low", "medium", "high"] }, { id: "gpt-6-luna", label: "Luna", efforts: ["low", "medium"] }];
const argonModels = [{ id: "gemini-4-argon-high", label: "Argon High", efforts: ["none"] }, { id: "gemini-4-argon", label: "Argon", efforts: ["none"] }];
const geminiModels = [{ id: "gemini-3.8-flash-high", label: "Flash High", efforts: ["none"] }, { id: "gemini-3.8-flash-low", label: "Flash Low", efforts: ["none"] }];
const antigravityClaudeModels = ["claude-opus-5-5-low", "claude-opus-5-5-high", "claude-sonnet-5-5-low", "claude-sonnet-5-5-medium"].map((id) => ({ id, label: id, efforts: ["none"] }));
// The operator's order: Claude, Codex, Claude via OpenCode, Gemini Argon, Claude (Antigravity), Gemini 3.8 Flash.
const ROUTES = [route("CLAUDE", "claude", "claude", claudeModels), route("CODEX", "codex", "codex", codexModels),
  route("CLAUDE_OPENCODE", "opencode", "opencode-claude", claudeModels), route("ANTIGRAVITY", "gemini", "gemini", argonModels),
  route("ANTIGRAVITY_CLAUDE", "gemini", "antigravity-claude", antigravityClaudeModels), route("ANTIGRAVITY_FLASH", "gemini", "gemini-flash", geminiModels)];

it("Φ3 (37): a failed turn's cause is the kind the router recorded, not the words of its message", () => {
  const failed = (explicit: boolean, ...kinds: string[]) => turnFailureCause(new SpaceRouteError("Quota exhausted. Invalid system prompt.",
    kinds.map((kind) => ({ route: "CLAUDE", name: "Claude", model: "m", kind, reason: "Refused", resetAt: null })) as SpaceRouteFailure[], explicit));
  expect(failed(false, "quota", "skipped")).toBe("quota");
  expect(failed(false, "quota", "unavailable")).toBe("gateway");
  expect(failed(true, "throttle", "quota")).toBe("gateway");
  expect(turnFailureCause(new Error("Invalid system prompt."))).toBe("other");
  expect(turnFailureCause(Object.assign(new Error("Refused."), { code: "INVALID_PROMPT" }))).toBe("system_prompt");
  expect(turnFailureCause(Object.assign(new Error("Refused."), { code: "usage_limit_reached" }))).toBe("quota");
  expect(turnFailureCause(Object.assign(new Error("Refused."), { code: "BROKER_FAILED" }))).toBe("gateway");
  expect(turnFailureCause(new Error("Claude Code stopped. (earlier: quota exhausted)"))).toBe("other");
});

describe("Space provider: ids, classes and efforts", () => {
  it("reads namespaced and auto ids without touching other providers' slashes", () => {
    expect(nousSpaceModel("codex:gpt-6-astra")).toEqual({ route: "CODEX", model: "gpt-6-astra" });
    expect(nousSpaceModel("gemini:gemini-4-argon")).toEqual({ route: "ANTIGRAVITY", model: "gemini-4-argon" });
    expect(nousSpaceModel("gemini-flash:gemini-3.8-flash-high")).toEqual({ route: "ANTIGRAVITY_FLASH", model: "gemini-3.8-flash-high" });
    expect(nousSpaceModel("antigravity-claude:claude-sonnet-5-5-medium")).toEqual({ route: "ANTIGRAVITY_CLAUDE", model: "claude-sonnet-5-5-medium" });
    expect(nousModelMatchesProvider("antigravity-claude:claude-opus-5-5-high", "space")).toBe(true);
    expect(nousModelMatchesProvider("antigravity-claude:gemini-3.8-flash-high", "space")).toBe(false);
    expect(nousSpaceModel("auto")).toEqual({ auto: 3 });
    expect(nousSpaceModel("qwen/qwen3-coder:free")).toBeNull();
    expect(nousModelMatchesProvider("opencode-claude:claude-opus-5-5", "space")).toBe(true);
    expect(nousModelMatchesProvider("opencode-claude:gpt-6-astra", "space")).toBe(false);
    expect(nousModelMatchesProvider("codex:gpt-6-astra", "codex")).toBe(false);
    expect(nousModelLabel("opencode-claude:claude-opus-5-5")).toBe("Claude Opus 5.5 · Claude via OpenCode");
    expect(nousModelLabel("deepseek/deepseek-v4")).toBe("deepseek/deepseek-v4");
  });

  it("maps a class and an effort onto each route instead of forwarding one provider's model id to another", () => {
    expect(routeModel(claudeModels, 3)?.id).toBe("claude-opus-5-5");
    expect(routeModel(codexModels, 2)?.id).toBe("gpt-6.1-sol");
    expect(routeModel(argonModels, 3)?.id).toBe("gemini-4-argon-high");
    // Operator 22/11 c74c7453: Neon over Argon when both are in the catalog.
    expect(routeModel([...argonModels, { id: "gemini-4-neon-high", label: "Neon", efforts: ["none"] }], 3)?.id).toBe("gemini-4-neon-high");
    expect(routeModel(geminiModels, 1)?.id).toBe("gemini-3.8-flash-low");
    expect(([3, 2, 1] as const).map((tier) => routeModel(antigravityClaudeModels, tier)?.id)).toEqual(["claude-opus-5-5-high", "claude-sonnet-5-5-medium", "claude-sonnet-5-5-medium"]);
    expect(nearestEffort("max", ["low", "medium", "high", "xhigh"])).toBe("xhigh");
    expect(nearestEffort("high", ["none"])).toBe("none");
    const plan = spaceAttempts({ model: "auto", effort: "max" }, ROUTES);
    expect(plan.explicit).toBe(false);
    expect(plan.attempts.map((attempt) => `${attempt.id}#${attempt.effort}@${attempt.provider}`)).toEqual([
      "claude:claude-opus-5-5#max@claude", "codex:gpt-6-astra#xhigh@codex", "opencode-claude:claude-opus-5-5#max@opencode", "gemini:gemini-4-argon-high#none@gemini", "antigravity-claude:claude-opus-5-5-high#none@gemini",
      "gemini-flash:gemini-3.8-flash-high#none@gemini"]);
  });

  it("takes the free pools after the subscriptions only for background work, with the namespaced id the OpenCode runner needs (nous_msg:d9b67550)", () => {
    const free = route("INCEPTION", "opencode", "inception", [{ id: "mercury-3", label: "mercury-3", efforts: ["low", "medium", "high", "xhigh", "max"] }], { free: true });
    const routes = [...ROUTES, free];
    // The operator's own, a decision's and a goal turn (free not set) never reach a free pool.
    expect(spaceAttempts({ model: "auto", effort: "high" }, routes).attempts.map((attempt) => attempt.route)).toEqual(["CLAUDE", "CODEX", "CLAUDE_OPENCODE", "ANTIGRAVITY", "ANTIGRAVITY_CLAUDE", "ANTIGRAVITY_FLASH"]);
    const background = spaceAttempts({ model: "auto-light", effort: "high", free: true }, routes).attempts;
    expect(background.map((attempt) => attempt.route)).toEqual(["CLAUDE", "CODEX", "CLAUDE_OPENCODE", "ANTIGRAVITY", "ANTIGRAVITY_CLAUDE", "ANTIGRAVITY_FLASH", "INCEPTION"]);
    expect(background.at(-1)).toMatchObject({ id: "inception:mercury-3", provider: "opencode", free: true });
    // Operator 9/12: the operator's turn takes only the pool it names, last, after every declared route.
    expect(spaceAttempts({ model: "auto", effort: "high", operatorPools: ["INCEPTION" as never] }, routes).attempts.map((attempt) => attempt.route))
      .toEqual(["CLAUDE", "CODEX", "CLAUDE_OPENCODE", "ANTIGRAVITY", "ANTIGRAVITY_CLAUDE", "ANTIGRAVITY_FLASH", "INCEPTION"]);
    expect(spaceAttempts({ model: "auto", effort: "high", operatorPools: ["ZAI"] }, routes).attempts.map((attempt) => attempt.route)).not.toContain("INCEPTION");
    // A declared route with no room for Nous still goes before the pools (operator 7/12 evening).
    expect(spaceAttempts({ model: "auto-light", effort: "high", free: true, noRoom: ["claude"] }, routes).attempts.map((attempt) => attempt.route))
      .toEqual(["CODEX", "ANTIGRAVITY", "ANTIGRAVITY_CLAUDE", "ANTIGRAVITY_FLASH", "CLAUDE", "CLAUDE_OPENCODE", "INCEPTION"]);
  });

  it("tries the routes of a pool with no room for Nous after those that have room (operator 8/11)", () => {
    expect(spaceAttempts({ model: "auto", effort: "high", noRoom: ["claude", "codex"] }, ROUTES).attempts.map((attempt) => attempt.route))
      .toEqual(["ANTIGRAVITY", "ANTIGRAVITY_CLAUDE", "ANTIGRAVITY_FLASH", "CLAUDE", "CODEX", "CLAUDE_OPENCODE"]);
    // Operator 10/12: the paid Claude API key is held with Claude (12-05 06:08 it ran ahead of Max while Max served panes).
    expect(spaceAttempts({ model: "auto", effort: "high", noRoom: ["claude"] }, ROUTES).attempts.map((attempt) => attempt.route))
      .toEqual(["CODEX", "ANTIGRAVITY", "ANTIGRAVITY_CLAUDE", "ANTIGRAVITY_FLASH", "CLAUDE", "CLAUDE_OPENCODE"]);
    // An explicit model keeps its route.
    expect(spaceAttempts({ model: "claude:claude-opus-5-5", effort: "high", noRoom: ["claude"] }, ROUTES).attempts.map((attempt) => attempt.route)).toEqual(["CLAUDE"]);
  });

  it("skips routes that are off or unavailable, and names why", () => {
    const routes = [ROUTES[0]!, { ...ROUTES[1]!, enabled: false }, { ...ROUTES[2]!, available: false, reason: "Today's share of the API budget is used", resetAt: "2026-11-04T00:00:00.000Z", models: [] }, ROUTES[3]!, ROUTES[4]!];
    const plan = spaceAttempts({ model: "auto-balanced", effort: "medium" }, routes);
    expect(plan.attempts.map((attempt) => attempt.id)).toEqual(["claude:claude-sonnet-5-5", "gemini:gemini-4-argon-high", "antigravity-claude:claude-sonnet-5-5-medium"]);
    expect(plan.skipped).toEqual([expect.objectContaining({ route: "CLAUDE_OPENCODE", kind: "skipped", resetAt: "2026-11-04T00:00:00.000Z" })]);
  });

  it("resolves Auto reasoning per route by the model's class (operator 8/11)", () => {
    expect(spaceAttempts({ model: "auto", effort: "auto" }, ROUTES).attempts.map((attempt) => `${attempt.id}#${attempt.effort}`)).toEqual([
      "claude:claude-opus-5-5#xhigh", "codex:gpt-6-astra#xhigh", "opencode-claude:claude-opus-5-5#xhigh", "gemini:gemini-4-argon-high#none", "antigravity-claude:claude-opus-5-5-high#none",
      "gemini-flash:gemini-3.8-flash-high#none"]);
    expect(spaceAttempts({ model: "auto-balanced", effort: "auto" }, ROUTES).attempts[0]).toMatchObject({ id: "claude:claude-sonnet-5-5", effort: "high" });
  });

  it("never adds another model to an explicit model's attempts, Gemini Argon and Neon included (operator 4/12)", () => {
    const routesWithHydrogen = ROUTES.map((r) => r.route === "ANTIGRAVITY"
      ? { ...r, models: [...argonModels, { id: "gemini-4-hydrogen-high", label: "Hydrogen High", efforts: ["none"] }] }
      : r);
    const plan = spaceAttempts({ model: "gemini:gemini-4-argon-high", effort: "high" }, routesWithHydrogen);
    expect(plan.explicit).toBe(true);
    expect(plan.attempts.map((attempt) => attempt.id)).toEqual(["gemini:gemini-4-argon-high"]);

    const codexPlan = spaceAttempts({ model: "codex:gpt-6-astra", effort: "high" }, ROUTES);
    expect(codexPlan.explicit).toBe(true);
    expect(codexPlan.attempts.map((attempt) => attempt.id)).toEqual(["codex:gpt-6-astra"]);
    // An explicit Claude (Antigravity) model runs only on its route.
    expect(spaceAttempts({ model: "antigravity-claude:claude-sonnet-5-5-medium", effort: "none" }, ROUTES).attempts.map((attempt) => attempt.id)).toEqual(["antigravity-claude:claude-sonnet-5-5-medium"]);
  });

  it("tells pool exhaustion, throttles, outages, refused credentials and the turn's own failures apart", () => {
    const kinds = (provider: string, ...codes: string[]) => codes.map((code) => refusalKind(code, provider));
    // 4/11 09:42Z: the pace cap and the fill-first reserve are a pool without room, not a throttle.
    expect(kinds("claude", "usage_limit_reached", "DAILY_ALLOWANCE_REACHED", "http_402", "PACE_CAP", "POOL_RESERVED")).toEqual(Array(5).fill("quota"));
    expect(kinds("opencode", "rate_limit_exceeded", "http_429")).toEqual(["throttle", "throttle"]);
    // A route's own fault fails over: a model not served there (17/11), an empty answer or a tool outside Nous (18/11), a lost sign-in (22/11), a runner
    // that never started (27/11, 4/12), the CLI VPN (29/11), no first reply (23/11), a dead connection (16/12), Azure's content filter (14-17/12).
    for (const code of ["http_404", "EMPTY_ANSWER", "TOOL_REFUSED", "SIGN_IN_NEEDED", "START_FAILED", "BROKER_FAILED", "BROKER_TIMEOUT", "EGRESS_FAILED", "NO_REPLY",
      "GATEWAY_UNREACHABLE", "CONNECTION_LOST", "ECONNREFUSED", "CONTENT_BLOCKED"]) expect(refusalKind(code, "claude"), code).toBe("unavailable");
    expect([refusalKind("http_400", "gemini"), refusalKind("http_400", "claude")]).toEqual(["unavailable", null]);
    expect([refusalKind("http_403", "gemini"), refusalKind("http_403", "claude"), refusalKind("http_401", "opencode")]).toEqual(["unavailable", "auth", "auth"]);
    // The turn's own stop or Space's own request ends it; a code nobody listed settles nothing.
    expect(kinds("claude", "TURN_STOPPED", "TURN_TIMEOUT", "INVALID_PROMPT", "new_code", "toString")).toEqual(["other", "other", "other", null, null]);
    const now = Date.parse("2026-11-03T10:00:00.000Z");
    expect(new Date(refusalResetAt("The first one is back in 2h 5m (at 12:40).", now)!).toISOString()).toBe("2026-11-03T12:05:00.000Z");
    expect(new Date(refusalResetAt("spent", now, "DAILY_ALLOWANCE_REACHED")!).toISOString()).toBe("2026-11-04T00:00:00.000Z");
    expect(new Date(refusalResetAt("Space Gateway answered 400: You have reached your specified API usage limits. You will regain access on 2027-01-01 at 00:00 UTC.", now)!).toISOString()).toBe("2027-01-01T00:00:00.000Z");
    expect(new Date(refusalResetAt("spent", now, "MONTHLY_BUDGET_REACHED")!).toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(refusalResetAt("quota exhausted", now, "PACE_CAP")).toBeNull();
  });

  it("reads a refusal's wait as a number and its unit, never milliseconds", () => {
    const now = Date.parse("2026-11-03T10:00:00.000Z");
    expect(["Try again in 30 seconds.", "back in 5 minutes", "in 2h"].map((text) => refusalResetAt(text, now)! - now)).toEqual([30_000, 300_000, 7_200_000]);
    expect(refusalResetAt("answered in 250ms", now)).toBeNull();
  });
});

describe("Space provider router", () => {
  const ok = (attempt: { id: string }) => ({ text: `answered on ${attempt.id}`, isError: false });

  it("Φ2: a thrown failure keeps its code (the CLI killed, the database down) on the route's failure; a text refusal has none", async () => {
    const router = createSpaceRouter({ routes: async () => ROUTES });
    const refusal = async (thrown: unknown) => (await router.run({ model: "claude:claude-opus-5-5", effort: "high" }, async () => { throw thrown; }).catch((error: SpaceRouteError) => error)) as SpaceRouteError;
    expect((await refusal(Object.assign(new Error("The CLI was stopped by SIGTERM."), { code: "CLI_KILLED" }))).failures.at(-1)).toMatchObject({ route: "CLAUDE", code: "CLI_KILLED" });
    expect((await refusal(Object.assign(new Error("timeout exceeded when trying to connect"), { causeCode: "DATABASE_DOWN" }))).failures.at(-1)).toMatchObject({ code: "DATABASE_DOWN" });
    expect((await refusal(new Error("The CLI was stopped by SIGTERM."))).failures.at(-1)!.code).toBeUndefined();
  });

  it("Φ3: decides by the Gateway's code for the turn's last call, whatever the CLI's text says; no code at all is the turn's own failure", async () => {
    const refused = async (gatewayCode: string | null, text: string, model = "codex:gpt-6-astra", turnId: string | undefined = "nous_turn:a", code?: string) => {
      const refusalCode = vi.fn(async () => gatewayCode);
      const error = await createSpaceRouter({ routes: async () => ROUTES, refusalCode }).run({ model, effort: "high" }, async () => ({ text, isError: true, code }), { turnId })
        .catch((thrown: SpaceRouteError) => thrown) as SpaceRouteError;
      return { ...error.failures.at(-1)!, asked: refusalCode.mock.calls.length };
    };
    // 20/12: Codex said only "exceeded retry limit, last status: 429" at its usage limit.
    expect(await refused("usage_limit_reached", "exceeded retry limit, last status: 429 Too Many Requests")).toMatchObject({ kind: "quota", gatewayCode: "usage_limit_reached" });
    expect(await refused("no_accounts", "The provider stopped.")).toMatchObject({ kind: "unavailable" });
    expect(await refused("http_403", "The provider stopped.")).toMatchObject({ kind: "auth" });
    expect(await refused("http_403", "The provider stopped.", "gemini:gemini-4-argon-high")).toMatchObject({ kind: "unavailable" });
    expect(await refused("http_429", "Gemini has no available tokens/quota.", "gemini:gemini-4-argon-high")).toMatchObject({ kind: "throttle" });
    // 6/12: a 400 that names a reset weeks away is Claude's API limit, not an outage of a minute.
    expect(await refused(null, "You will regain access on 2999-01-01 at 00:00 UTC.", "opencode-claude:claude-opus-5-5", undefined, "http_400")).toMatchObject({ kind: "quota" });
    expect((await refused(null, "API Error: 429 Too many requests"))).toMatchObject({ kind: "other" });
    expect((await refused(null, "API Error: 429 Too many requests")).gatewayCode).toBeUndefined();
    // The turn's own stop is never the route's refusal, and a run without a turn id has no log to read.
    expect(await refused("usage_limit_reached", "No answer within 20 minutes.", undefined, undefined, "TURN_TIMEOUT")).toMatchObject({ kind: "other", asked: 0 });
    // Φ6 (18): the runner's own code settles it before the log; one that says too little (http_429) leaves the log to decide.
    expect(await refused("usage_limit_reached", "The provider stopped.", undefined, undefined, "credit_spent")).toMatchObject({ kind: "quota", gatewayCode: "credit_spent", asked: 0 });
    expect(await refused("usage_limit_reached", "The provider stopped.", undefined, undefined, "http_429")).toMatchObject({ kind: "quota", gatewayCode: "usage_limit_reached", asked: 1 });
    expect(await refused(null, "The provider stopped.", undefined, undefined, "http_429")).toMatchObject({ kind: "throttle", gatewayCode: "http_429", asked: 1 });
    // Claude Code names the pace cap and a spent pool alike; the Gateway's log tells them apart.
    expect(await refused("PACE_CAP", "The provider stopped.", "claude:claude-opus-5-5", undefined, "usage_limit_reached")).toMatchObject({ kind: "quota", gatewayCode: "PACE_CAP", asked: 1 });
    expect(await refused("usage_limit_reached", "API Error: 529 overloaded", undefined, "", "overloaded_error")).toMatchObject({ kind: "throttle", asked: 0 });
  });

  it("Φ3: reads the last call's code from the Gateway's log, waiting once for its next write", async () => {
    const calls = (...rows: Array<[string, string | null]>) => rows.map(([status, errorCode]) => ({ status, errorCode }));
    const sleep = vi.fn(async () => undefined);
    const code = (...reads: Array<ReturnType<typeof calls>>) => gatewayRefusalCode(async () => reads.length > 1 ? reads.shift()! : reads[0]!, sleep)("nous_turn:a", 0);
    expect(await code(calls(["success", null], ["error", "no_accounts"]))).toBe("no_accounts");
    expect(sleep).not.toHaveBeenCalled();
    expect(await code(calls(["success", null]), calls(["success", null], ["error", "http_503"]))).toBe("http_503");
    expect(await code(calls(["error", "http_503"], ["success", null]))).toBeNull();
    expect(await code([])).toBeNull();
    expect(sleep).toHaveBeenCalledTimes(3);
  });

  it("runs four routes concurrently: one exhausted pool never blocks the others, and there is no global lock", async () => {
    const router = createSpaceRouter({ routes: async () => ROUTES });
    let running = 0;
    let peak = 0;
    const call = vi.fn(async (attempt: { id: string; route: string }) => {
      running += 1; peak = Math.max(peak, running);
      await new Promise((done) => setTimeout(done, 20));
      running -= 1;
      return attempt.route === "CODEX" ? { text: "Codex: quota exhausted (all accounts used).", isError: true, code: "usage_limit_reached" } : ok(attempt);
    });
    const explicit = ["claude:claude-opus-5-5", "codex:gpt-6-astra", "opencode-claude:claude-sonnet-5-5", "gemini:gemini-4-argon-high"];
    const results = await Promise.allSettled(explicit.map((model) => router.run({ model, effort: "high" }, call)));
    expect(peak).toBe(4);
    expect(results.map((result) => result.status)).toEqual(["fulfilled", "rejected", "fulfilled", "fulfilled"]);
    // The exhausted explicit route is visible, structured and never replaced by another model.
    const refused = (results[1] as PromiseRejectedResult).reason as SpaceRouteError;
    expect(refused).toBeInstanceOf(SpaceRouteError);
    expect(refused.explicit).toBe(true);
    expect(refused.message).toMatch(/explicit model — quota exhausted/);
    expect(refused.failures).toEqual([expect.objectContaining({ route: "CODEX", model: "gpt-6-astra", kind: "quota" })]);
    expect(call).toHaveBeenCalledTimes(4);
    expect(router.cooling("CODEX")?.kind).toBe("quota");
    expect(router.cooling("CLAUDE")).toBeNull();
  });

  it("skips a failover route that has no room now, read live after the failure, and keeps the order (operator 28/11 nous_msg:38c0d3c3)", async () => {
    let reads = 0;
    // Room at the turn's start; Codex out of quota by the time Claude's 5-minute silence ends.
    const router = createSpaceRouter({ routes: async () => reads++ === 0 ? ROUTES
      : ROUTES.map((entry) => entry.route === "CODEX" ? { ...entry, available: false, reason: "Its Space Gateway accounts are paused or out of quota.", resetAt: "2026-11-28T06:00:00.000Z" } : entry) });
    const call = vi.fn(async (attempt: { id: string; route: string }) => attempt.route === "CLAUDE"
      ? { text: "Claude sent no reply within 5 minutes of the start: the route was unavailable.", isError: true, code: "NO_REPLY" } : ok(attempt));
    const result = await router.run({ model: "auto", effort: "high" }, call);
    expect(call.mock.calls.map(([attempt]) => attempt.route)).toEqual(["CLAUDE", "CLAUDE_OPENCODE"]);
    expect(result.attempt.route).toBe("CLAUDE_OPENCODE");
    expect(result.failures).toEqual([expect.objectContaining({ route: "CLAUDE", kind: "unavailable" }),
      expect.objectContaining({ route: "CODEX", kind: "skipped", reason: "Its Space Gateway accounts are paused or out of quota.", resetAt: "2026-11-28T06:00:00.000Z" })]);
    // A route with room now is still tried in its place.
    reads = 0;
    const roomy = createSpaceRouter({ routes: async () => ROUTES });
    expect((await roomy.run({ model: "auto", effort: "high" }, call)).attempt.route).toBe("CODEX");
  });

  it("fails an auto turn over in the Gateway order and reports the route that served it", async () => {
    const router = createSpaceRouter({ routes: async () => ROUTES });
    const seen: string[] = [];
    const call = vi.fn(async (attempt: { id: string; route: string }, extra: string) => {
      seen.push(`${attempt.id}|${extra}`);
      return attempt.route === "CLAUDE" ? { text: "All 4 Claude accounts in Space Gateway reached their usage limit. The first one is back in 1h 10m (at 12:40).", isError: true, code: "usage_limit_reached" }
        : attempt.route === "CODEX" ? { text: "API Error: 429 rate_limit_error", isError: true, code: "rate_limit_exceeded" } : ok(attempt);
    });
    const onAttempt = vi.fn(async (_attempt: unknown, index: number) => index ? `earlier ${index}` : "");
    const served = await router.run({ model: "auto", effort: "high" }, call, { onAttempt });
    expect(served.attempt.id).toBe("opencode-claude:claude-opus-5-5");
    expect(served.text).toBe("answered on opencode-claude:claude-opus-5-5");
    expect(served.failures.map((failure) => `${failure.route}:${failure.kind}`)).toEqual(["CLAUDE:quota", "CODEX:throttle"]);
    expect(served.failures[0]!.resetAt).not.toBeNull();
    expect(seen).toEqual(["claude:claude-opus-5-5|", "codex:gpt-6-astra|earlier 1", "opencode-claude:claude-opus-5-5|earlier 2"]);
    // The next auto turn skips the cooling routes at once, without asking them again.
    call.mockClear();
    const next = await router.run({ model: "auto", effort: "high" }, call);
    expect(next.attempt.route).toBe("CLAUDE_OPENCODE");
    expect(call).toHaveBeenCalledTimes(1);
    expect(next.failures.map((failure) => `${failure.route}:${failure.kind}`)).toEqual(["CLAUDE:skipped", "CODEX:skipped"]);
    // Response time 18/11 #4 (307 s): an operator turn tries the cooling routes last instead of failing while one of them serves.
    const down = vi.fn(async (attempt: { id: string; route: string }) => attempt.route === "CODEX" ? ok(attempt) : { text: "Claude via OpenCode: quota exhausted.", isError: true, code: "usage_limit_reached" });
    const operator = await router.run({ model: "auto", effort: "high", lastResort: true }, down);
    expect(down.mock.calls.map(([attempt]) => attempt.route)).toEqual(["CLAUDE_OPENCODE", "ANTIGRAVITY", "ANTIGRAVITY_CLAUDE", "ANTIGRAVITY_FLASH", "CLAUDE", "CODEX"]);
    expect(operator.attempt.route).toBe("CODEX");
  });

  it("fails an explicit Gemini Argon turn on quota exhaustion with the reason, and never answers it on Hydrogen or Flash (operator 4/12)", async () => {
    const routesWithHydrogen = ROUTES.map((r) => r.route === "ANTIGRAVITY"
      ? { ...r, models: [...argonModels, { id: "gemini-4-hydrogen-high", label: "Hydrogen High", efforts: ["none"] }] }
      : r);
    const router = createSpaceRouter({ routes: async () => routesWithHydrogen });
    const call = vi.fn(async (attempt: { id: string; route: string }) => attempt.route === "ANTIGRAVITY"
      ? { text: "Gemini Argon (Antigravity): Gemini has no available tokens/quota.", isError: true, code: "usage_limit_reached" } : ok(attempt));
    await expect(router.run({ model: "gemini:gemini-4-argon-high", effort: "high" }, call)).rejects.toThrow(/explicit model is never switched/);
    expect(call.mock.calls.map(([attempt]) => attempt.id)).toEqual(["gemini:gemini-4-argon-high"]);
  });

  it("never fails a pace-held Claude Max over to the paid API-key route, this turn or the next (operator 6/11)", async () => {
    const router = createSpaceRouter({ routes: async () => ROUTES });
    const call = vi.fn(async (attempt: { id: string; route: string }) => attempt.route === "CLAUDE"
      ? { text: "Space Gateway is holding background work: every account used today's share of its week (used today/allowance: 30%/14%).", isError: true, code: "PACE_CAP" }
      : attempt.route === "CODEX" ? { text: "Codex: quota exhausted (all accounts used).", isError: true, code: "usage_limit_reached" } : ok(attempt));
    for (let turn = 0; turn < 2; turn += 1) {
      const served = await router.run({ model: "auto", effort: "high" }, call);
      expect(served.attempt.route).toBe("ANTIGRAVITY");
      expect(served.failures.find((failure) => failure.route === "CLAUDE_OPENCODE")).toMatchObject({ kind: "skipped", reason: expect.stringMatching(/pace- or reserve-held/) });
    }
    expect(call.mock.calls.some(([attempt]) => attempt.route === "CLAUDE_OPENCODE")).toBe(false);
  });

  // Plan clipboard:p-C82oWsZkRi step 2 (operator 27/10, 17/11): the paid key serves only when every Max account is at 100%.
  it("keeps the paid API-key route off while Claude Max has room or is reserve-held, and uses it once Max is out", async () => {
    let quota = { ready: true, key: "room" };
    const router = createSpaceRouter({ routes: async () => [{ ...ROUTES[0]!, quota }, ...ROUTES.slice(1)] });
    let claude = "Claude Code stopped: socket hang up";
    let code = "CONNECTION_LOST";
    const call = vi.fn(async (attempt: { id: string; route: string }) => attempt.route === "CLAUDE" ? { text: claude, isError: true, code }
      : attempt.route === "CODEX" ? { text: "Codex: quota exhausted (all accounts used).", isError: true, code: "usage_limit_reached" } : ok(attempt));
    const routesOf = () => call.mock.calls.map(([attempt]) => attempt.route);
    // An outage on Max with room, then the fill-first reserve: the key is skipped both times.
    for (const refusal of ["Claude Code stopped: socket hang up", "Space Gateway's other Claude accounts reached a usage limit (lab 5-hour 99%); the last one with room, "
      + "crew (5-hour 80%), is kept for Nous's answers to the operator. Try again in a few minutes."]) {
      claude = refusal;
      code = refusal.startsWith("Space Gateway") ? "POOL_RESERVED" : "CONNECTION_LOST";
      const served = await router.run({ model: "auto", effort: "high" }, call);
      expect(served.attempt.route).toBe("ANTIGRAVITY");
      expect(served.failures.find((failure) => failure.route === "CLAUDE_OPENCODE")).toMatchObject({ kind: "skipped", reason: expect.stringMatching(/every Max account is at 100%/) });
    }
    expect(routesOf()).not.toContain("CLAUDE_OPENCODE");
    expect(await router.first({ model: "auto", effort: "high" })).toMatchObject({ route: "ANTIGRAVITY" });
    // Every Max account at 100%: the key serves.
    quota = { ready: false, key: "out" };
    claude = "All 2 Claude accounts in Space Gateway reached their usage limit. The first one is back in 40m.";
    code = "usage_limit_reached";
    const routes = createSpaceRouter({ routes: async () => [{ ...ROUTES[0]!, quota }, ...ROUTES.slice(1)] });
    expect((await routes.run({ model: "auto", effort: "high" }, call)).attempt.route).toBe("CLAUDE_OPENCODE");
  });

  it("returns from Codex to Claude on changed cached room, without retrying an unchanged refusal", async () => {
    let quota = { ready: true, key: "before-refusal" };
    const router = createSpaceRouter({ routes: async () => [{ ...ROUTES[0]!, quota }, ROUTES[1]!] });
    let recovered = false;
    const calls: string[] = [];
    const call = async (attempt: { route: string; id: string }) => {
      calls.push(attempt.route);
      return attempt.route === "CLAUDE" && !recovered ? { text: "usage limit reached; back in 2h", isError: true, code: "usage_limit_reached" } : ok(attempt);
    };
    expect((await router.run({ model: "auto", effort: "high" }, call)).attempt.route).toBe("CODEX");
    expect((await router.run({ model: "auto", effort: "high" }, call)).attempt.route).toBe("CODEX");
    expect(calls).toEqual(["CLAUDE", "CODEX", "CODEX"]);
    recovered = true;
    quota = { ready: true, key: "account-reset" };
    expect((await router.run({ model: "auto", effort: "high" }, call)).attempt.route).toBe("CLAUDE");
    expect(calls.at(-1)).toBe("CLAUDE");
  });

  it("bounds a long quota refusal to a five-minute retry, but preserves throttle backoff", async () => {
    let time = Date.parse("2026-11-04T00:00:00Z");
    const router = createSpaceRouter({ now: () => time, routes: async () => ROUTES.slice(0, 2) });
    let recovered = false;
    const call = async (attempt: { route: string; id: string }) => attempt.route === "CLAUDE" && !recovered
      ? { text: "usage limit reached; back in 2h", isError: true, code: "usage_limit_reached" } : ok(attempt);
    await router.run({ model: "auto", effort: "high" }, call);
    recovered = true; time += 300_000;
    expect((await router.run({ model: "auto", effort: "high" }, call)).attempt.route).toBe("CLAUDE");
    expect(router.cooling("CLAUDE")).toBeNull();
  });

  it("rests a route whose model answered HTTP 404 3 times in a row for 30 min, doubling, and clears the run once it answers; a 503 keeps its minute (Argon 404, 13-14/12)", async () => {
    let time = Date.parse("2026-12-14T00:00:00Z");
    const router = createSpaceRouter({ now: () => time, routes: async () => ROUTES.slice(0, 2) });
    let dead: boolean | "outage" = true;
    const call = async (attempt: { route: string; id: string }) => attempt.route === "CLAUDE" && dead
      ? { text: dead === true ? "Gemini returned HTTP 404: this model is unavailable right now." : "Gemini returned HTTP 503.", isError: true, code: dead === true ? "http_404" : "http_503" } : ok(attempt);
    const rest = () => Date.parse(router.cooling("CLAUDE")!.until) - time;
    for (const expected of [60_000, 60_000, 30 * 60_000, 60 * 60_000]) {
      await router.run({ model: "auto", effort: "high" }, call);
      expect(rest()).toBe(expected);
      time += expected;
    }
    dead = false;
    expect((await router.run({ model: "auto", effort: "high" }, call)).attempt.route).toBe("CLAUDE");
    dead = true;
    await router.run({ model: "auto", effort: "high" }, call);
    expect(rest()).toBe(60_000);
    dead = "outage";
    for (let i = 0; i < 4; i++) { time += 60_000; await router.run({ model: "auto", effort: "high" }, call); expect(rest()).toBe(60_000); }
  });

  it("asks a route that said 'try again in 9s' once more after the wait when every other route is spent; a longer wait or a turn that acted is not (stable 10/12)", async () => {
    let time = Date.parse("2026-12-10T05:21:00Z");
    const waits: number[] = [];
    const router = createSpaceRouter({ now: () => time, sleep: async (ms) => { waits.push(ms); time += ms; }, routes: async () => ROUTES.slice(0, 2) });
    let codexWait = "9s";
    const calls: string[] = [];
    const call = async (attempt: { route: string; id: string }) => {
      calls.push(attempt.route);
      if (attempt.route === "CLAUDE") return { text: "Claude: quota exhausted (Space Gateway 402 credit_spent).", isError: true, code: "credit_spent" };
      return calls.filter((entry) => entry === "CODEX").length === 1 ? { text: `rate limited (Space Gateway 429 rate_limit_exceeded); try again in ${codexWait}.`, isError: true, code: "rate_limit_exceeded" } : ok(attempt);
    };
    expect((await router.run({ model: "auto", effort: "high" }, call)).attempt.route).toBe("CODEX");
    expect(calls).toEqual(["CLAUDE", "CODEX", "CODEX"]);
    expect(waits).toEqual([9_000]);
    // A minute's wait fails the turn as before, and so does a turn that already acted.
    for (const [wait, mayFailOver] of [["60s", true], ["9s", false]] as const) {
      const fresh = createSpaceRouter({ now: () => time, sleep: async (ms) => { waits.push(ms); }, routes: async () => ROUTES.slice(0, 2) });
      calls.length = 0; codexWait = wait;
      await expect(fresh.run({ model: "auto", effort: "high" }, call, { mayFailOver: () => mayFailOver })).rejects.toThrow(SpaceRouteError);
      expect(calls).toEqual(mayFailOver ? ["CLAUDE", "CODEX"] : ["CLAUDE"]);
    }
    expect(waits).toEqual([9_000]);
  });

  it("asks a throttle back within 30 s twice when the turn has not acted, once when it has (plan OtJmfz3Ja-WN step 2, stable 10/12 10:41Z)", async () => {
    for (const [acted, expected] of [[false, ["CODEX", "CODEX", "CODEX"]], [true, ["CODEX", "CODEX"]]] as const) {
      let time = Date.parse("2026-12-10T10:41:00Z");
      const router = createSpaceRouter({ now: () => time, sleep: async (ms) => { time += ms; }, routes: async () => [{ ...ROUTES[0]!, available: false, reason: "No room." }, ROUTES[1]!] });
      const calls: string[] = [];
      const call = async (attempt: { route: string; id: string }) => {
        calls.push(attempt.route);
        return calls.length < 3 ? { text: "rate limited (Space Gateway 429 rate_limit_exceeded); try again in 7s.", isError: true, code: "rate_limit_exceeded" } : ok(attempt);
      };
      const run = router.run({ model: "auto", effort: "high" }, call, { acted: () => acted });
      if (acted) await expect(run).rejects.toThrow(SpaceRouteError); else expect((await run).attempt.route).toBe("CODEX");
      expect(calls).toEqual(expected);
    }
  });

  it("asks a Claude route that had no room at the turn's start and has room now before the turn fails, never after an attempt that acted", async () => {
    let claudeBack = false;
    const routes = async () => [{ ...ROUTES[0]!, available: claudeBack, ...(claudeBack ? {} : { reason: "No room." }) }, ROUTES[1]!];
    const calls: string[] = [];
    const call = async (attempt: { route: string; id: string }) => {
      calls.push(attempt.route);
      if (attempt.route === "CLAUDE") return ok(attempt);
      claudeBack = true;
      return { text: "Codex: quota exhausted (Space Gateway 402 usage_limit_reached).", isError: true, code: "usage_limit_reached" };
    };
    expect((await createSpaceRouter({ routes }).run({ model: "auto", effort: "high" }, call)).attempt.route).toBe("CLAUDE");
    expect(calls).toEqual(["CODEX", "CLAUDE"]);
    claudeBack = false; calls.length = 0;
    await expect(createSpaceRouter({ routes }).run({ model: "auto", effort: "high" }, call, { mayFailOver: () => false })).rejects.toThrow(SpaceRouteError);
    expect(calls).toEqual(["CODEX"]);
  });

  it("rests a spent credit grant 6 hours and a pool with no accounts 5 minutes (10/12: Z.AI credit_spent probed every 5 min, 11 turns failed)", async () => {
    let time = Date.parse("2026-12-10T05:08:00Z");
    const router = createSpaceRouter({ now: () => time, routes: async () => ROUTES.slice(0, 2) });
    let code = "credit_spent";
    let refusal = "zai:glm-4.7 via OpenCode: quota exhausted (Space Gateway 402 credit_spent: Z.AI has spent about $271.30 of its $300 credit; Space Gateway stops at 90% so the card is never charged.)";
    const call = vi.fn(async (attempt: { route: string; id: string }) => attempt.route === "CLAUDE" ? { text: refusal, isError: true, code } : ok(attempt));
    await router.run({ model: "auto", effort: "high" }, call);
    time += 60 * 60_000; call.mockClear();
    expect((await router.run({ model: "auto", effort: "high" }, call)).attempt.route).toBe("CODEX");
    expect(call.mock.calls.map(([attempt]) => attempt.route)).toEqual(["CODEX"]);
    time += 5 * 3_600_000 + 1;
    code = "no_accounts";
    refusal = "ovh:gpt-oss-120b via OpenCode: Space Gateway answered 503 no_accounts: No accounts are available in Space Gateway.; provider unavailable.";
    call.mockClear();
    await router.run({ model: "auto", effort: "high" }, call);
    expect(call.mock.calls.map(([attempt]) => attempt.route)).toEqual(["CLAUDE", "CODEX"]);
    time += 2 * 60_000; call.mockClear();
    await router.run({ model: "auto", effort: "high" }, call);
    expect(call.mock.calls.map(([attempt]) => attempt.route)).toEqual(["CODEX"]);
    time += 3 * 60_000 + 1; call.mockClear();
    await router.run({ model: "auto", effort: "high" }, call);
    expect(call.mock.calls.map(([attempt]) => attempt.route)).toEqual(["CLAUDE", "CODEX"]);
  });

  it("rests a route stopped for silence longer than its 5-minute stop, not the 1-minute outage rest (Response time 28/11 02:07Z)", async () => {
    let time = Date.parse("2026-11-28T02:05:01Z");
    const router = createSpaceRouter({ now: () => time, routes: async () => ROUTES.slice(0, 2) });
    const call = vi.fn(async (attempt: { route: string; id: string }) => {
      if (attempt.route === "CLAUDE") throw Object.assign(new Error("Claude sent no reply within 5 minutes of the start: the route was unavailable."), { code: "NO_REPLY" });
      return ok(attempt);
    });
    await router.run({ model: "auto", effort: "high" }, call);
    time += 2 * 60_000; call.mockClear();
    expect((await router.run({ model: "auto", effort: "high" }, call)).attempt.route).toBe("CODEX");
    expect(call).toHaveBeenCalledTimes(1);
    time += 14 * 60_000;
    expect(router.cooling("CLAUDE")).toBeNull();
    const outage = createSpaceRouter({ now: () => time, routes: async () => ROUTES.slice(0, 2) });
    await outage.run({ model: "auto", effort: "high" }, async (attempt) => attempt.route === "CLAUDE" ? { text: "Gemini could not be reached.", isError: true, code: "CONNECTION_LOST" } : ok(attempt));
    expect(Date.parse(outage.cooling("CLAUDE")!.until) - time).toBe(60_000);
  });

  it("keeps transient backoff even when cached room changes", async () => {
    let key = "first";
    const router = createSpaceRouter({ routes: async () => [{ ...ROUTES[0]!, quota: { ready: true, key } }, ROUTES[1]!] });
    const call = vi.fn(async (attempt: { route: string; id: string }) => attempt.route === "CLAUDE"
      ? { text: "429 rate_limit_error: try again in 60s", isError: true, code: "rate_limit_exceeded" } : ok(attempt));
    await router.run({ model: "auto", effort: "high" }, call);
    key = "reset"; call.mockClear();
    expect((await router.run({ model: "auto", effort: "high" }, call)).attempt.route).toBe("CODEX");
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("stops on a refused credential, on the turn's own failure, and on a helper that already acted", async () => {
    const auth = createSpaceRouter({ routes: async () => ROUTES });
    const authCall = vi.fn(async () => ({ text: "authentication refused (401)", isError: true, code: "http_401" }));
    await expect(auth.run({ model: "auto", effort: "high" }, authCall)).rejects.toThrow(/401/);
    expect(authCall).toHaveBeenCalledTimes(1);
    const acted = createSpaceRouter({ routes: async () => ROUTES });
    const actedCall = vi.fn(async () => ({ text: "quota exhausted", isError: true, code: "usage_limit_reached" }));
    await expect(acted.run({ model: "auto", effort: "high" }, actedCall, { mayFailOver: () => false })).rejects.toMatchObject({ acted: true });
    await expect(acted.run({ model: "auto", effort: "high" }, async () => ({ text: "this run had already acted", isError: true }))).rejects.toMatchObject({ acted: false });
    expect(actedCall).toHaveBeenCalledTimes(1);
  });

  it("takes an operator turn past any route's own refusal to the route that serves, stopping only on the turn's own failure (Response time 17/11, 22/11)", async () => {
    const order = [ROUTES[1]!, ROUTES[3]!, ROUTES[0]!];
    for (const [refusal, code] of [["Gemini Argon (Antigravity): something new went wrong.", undefined], ["authentication refused (401)", "http_401"]] as const) {
      const router = createSpaceRouter({ routes: async () => order });
      const call = vi.fn(async (attempt: { id: string; route: string }) => attempt.route === "CLAUDE" ? ok(attempt) : { text: refusal, isError: true, code });
      const served = await router.run({ model: "auto", effort: "high", lastResort: true }, call);
      expect(served.attempt.route).toBe("CLAUDE");
      expect(served.failures.map((failure) => failure.route)).toEqual(["CODEX", "ANTIGRAVITY"]);
      // A background turn still stops at the first such refusal.
      await expect(createSpaceRouter({ routes: async () => order }).run({ model: "auto", effort: "high" }, call)).rejects.toThrow(refusal.slice(0, 20));
    }
    const own = vi.fn(async () => ({ text: "No answer within 15 minutes.", isError: true, code: "TURN_TIMEOUT" }));
    await expect(createSpaceRouter({ routes: async () => order }).run({ model: "auto", effort: "high", lastResort: true }, own)).rejects.toThrow(/No answer within/);
    expect(own).toHaveBeenCalledTimes(1);
    // DEV3D-057: Claude Code's own step limit (nous-turn-stream's "error_max_turns") is the turn's failure too, not a reason to run it again on Codex.
    const steps = vi.fn(async () => ({ text: "Claude Code stopped (error_max_turns).", isError: true, code: "TURN_LIMIT" }));
    await expect(createSpaceRouter({ routes: async () => order }).run({ model: "auto", effort: "high", lastResort: true }, steps)).rejects.toThrow(/error_max_turns/);
    expect(steps).toHaveBeenCalledTimes(1);
  });

  it("runs background and helper turns on the granted/free pools after every declared route, never operator or decision turns (operator 7/12)", async () => {
    const free = route("ADAPTION", "opencode", "adaption", [{ id: "deepseek-v4.1-flash-1017", label: "deepseek-v4.1-flash-1017", efforts: ["low", "medium", "high", "xhigh", "max"] }], { free: true });
    // Listed first, the pool still waits behind every declared route; with none available it serves background turns only.
    const out = ROUTES.map((entry) => ({ ...entry, available: false, models: [], reason: "Out of quota." }));
    const options = { config: { cliApiBaseUrl: "https://space.example:4911" }, apiBaseUrl: "https://space.example:4911", auth: { sessionSecret: "s".repeat(64) } } as never;
    const pick = async () => ({ provider: "space" as const, model: "auto", effort: "auto", fallbackModel: null });
    const first = async (go: (backend: never) => Promise<unknown>) => {
      const run = vi.fn(async () => ({ text: "ok", isError: false, costUsd: null, tokens: null }));
      await go({ run, unavailable: async () => null } as never);
      return (run.mock.calls[0] as unknown as [{ provider: string; model: string }])[0];
    };
    for (const reason of NOUS_TURN_REASONS) {
      const turn = { owner: "user:operator", turnId: "nous_turn:0123456789abcdef01234567", reason, system: "s", prompt: "p", acted: () => false } as never;
      const run = (routes: unknown[]) => first((backend) => turnRunner(options, backend, pick as never, async () => false, async () => false, createSpaceRouter({ routes: async () => routes as never }))(turn, new AbortController().signal));
      expect(await run([free, ...ROUTES]), reason).toMatchObject({ provider: "claude" });
      if (reason !== "OPERATOR" && reason !== "DECISION") expect(await run([free, ...out]), reason).toMatchObject({ provider: "opencode", model: "adaption:deepseek-v4.1-flash-1017" });
    }
    // Operator 9/12: with every declared route out of quota the operator's own turn answers on Z.AI last; a decision turn and every other pool stay off it.
    const zai = route("ZAI", "opencode", "zai", [{ id: "glm-5.4", label: "glm-5.4", efforts: ["low", "medium", "high"] }], { free: true });
    const operatorRun = (routes: unknown[]) => first((backend) => turnRunner(options, backend, pick as never, async () => false, async () => false, createSpaceRouter({ routes: async () => routes as never }))(
      { owner: "user:operator", turnId: "nous_turn:0123456789abcdef01234567", reason: "OPERATOR", system: "s", prompt: "p", acted: () => false } as never, new AbortController().signal));
    expect(await operatorRun([zai, free, ...out])).toMatchObject({ provider: "opencode", model: "zai:glm-5.4" });
    // A declared route with room still answers the operator before Z.AI.
    expect(await operatorRun([zai, ...ROUTES])).toMatchObject({ provider: "claude" });
    for (const reason of ["DECISION"]) {
      const turn = { owner: "user:operator", turnId: "nous_turn:0123456789abcdef01234567", reason, system: "s", prompt: "p", acted: () => false } as never;
      await expect(first((backend) => turnRunner(options, backend, pick as never, async () => false, async () => false, createSpaceRouter({ routes: async () => [zai, free, ...out] as never }))(turn, new AbortController().signal)), reason)
        .rejects.toThrow(/every enabled route/);
    }
    const helper = await first((backend) => helperRunner(options, backend, pick as never, createSpaceRouter({ routes: async () => [free, ...out] }))(
      { owner: "user:operator", subagentId: "nous_sub:0123456789abcdef01234567", system: "s", prompt: "p", timeoutMs: 60_000 } as never, new AbortController().signal));
    expect(helper).toMatchObject({ provider: "opencode", model: "adaption:deepseek-v4.1-flash-1017" });
    // The catalog puts the pools after every declared route, the Claude API key too (operator 7/12 evening), Z.AI on glm-5.4 only.
    const catalog = createNousProviderCatalog({ listAccounts: async () => ({ data: [{ provider: "ADAPTION", status: "ACTIVE", planType: "api" }, { provider: "ZAI", status: "ACTIVE", planType: "api" }] }),
      modelLoaders: { claude: async () => claudeModels, codex: async () => codexModels },
      providerOrder: async () => [{ route: "CLAUDE", enabled: true }, { route: "CODEX", enabled: true }, { route: "CLAUDE_OPENCODE", enabled: true }] });
    expect((await catalog.routes()).map((entry) => entry.route)).toEqual(["CLAUDE", "CODEX", "CLAUDE_OPENCODE", "ADAPTION", "ZAI"]);
    expect((await catalog.routes()).find((entry) => entry.route === "ZAI")?.models.map((model) => model.id)).toEqual(["glm-5.4"]);
    // The daily ranking (operator 8/12) orders the pools and picks each one's model; a missing or empty ranking keeps NOUS_FREE_POOLS'.
    const ranked = createNousProviderCatalog({ listAccounts: async () => ({ data: [{ provider: "ADAPTION", status: "ACTIVE", planType: "api" }, { provider: "ZAI", status: "ACTIVE", planType: "api" }] }),
      modelLoaders: { claude: async () => claudeModels, codex: async () => codexModels }, providerOrder: async () => [{ route: "CLAUDE", enabled: true }],
      freePools: async () => [{ pool: "ZAI", model: "glm-5.3" }, { pool: "GROQ", model: "openai/gpt-oss-120b" }, { pool: "ADAPTION", model: "qwen3.5-397b" }] });
    expect((await ranked.routes()).filter((entry) => entry.free).map((entry) => [entry.route, entry.models[0]?.id])).toEqual([["ZAI", "glm-5.3"], ["ADAPTION", "qwen3.5-397b"]]);
    const dir = mkdtempSync(join(tmpdir(), "nous-ranking-"));
    expect((await rankedFreePools(join(dir, "missing.json"))).map((entry) => entry.pool)).toEqual(Object.keys(NOUS_FREE_POOLS));
    writeFileSync(join(dir, "ranking.json"), JSON.stringify({ top: [{ id: "groq:openai/gpt-oss-120b" }, { id: "unknown:x" }, { id: "zai:glm-5.4" }] }));
    expect((await rankedFreePools(join(dir, "ranking.json"))).slice(0, 3)).toEqual([{ pool: "GROQ", model: "openai/gpt-oss-120b" }, { pool: "ZAI", model: "glm-5.4" }, { pool: "ADAPTION", model: "deepseek-v4.1-flash-1017" }]);
    expect((await rankedFreePools(join(dir, "ranking.json"))).map((entry) => entry.pool).sort()).toEqual(Object.keys(NOUS_FREE_POOLS).sort());
    rmSync(dir, { recursive: true, force: true });
    expect(nousModelLabel("google:gemini-3-flash-preview")).toBe("gemini-3-flash-preview · Gemini API (free)");
    expect(nousModelLabel("gemini:gemini-3.8-flash-high")).not.toMatch(/free/);
  });

  it("never runs a Nous turn on SpaceApp Model, even with its route on (operator rule 13/11: no new model without the operator)", async () => {
    expect(NOUS_SPACE_ROUTES.LOCAL.provider).toBeNull();
    expect(GATEWAY_DEFAULT_PROVIDER_ORDER.find((entry) => entry.route === "LOCAL")).toEqual({ route: "LOCAL", enabled: false });
    const catalog = createNousProviderCatalog({ listAccounts: async () => ({ data: [{ provider: "LOCAL", status: "ACTIVE", planType: "api" }] }),
      modelLoaders: { claude: async () => claudeModels }, providerOrder: async () => [{ route: "CLAUDE", enabled: true }, { route: "LOCAL", enabled: true }] });
    expect((await catalog.routes()).map((entry) => entry.route)).toEqual(["CLAUDE"]);
  });

  it("keeps the free Live pools to nous/live/* only (operator decision ab7b76db 15/11): no turn or helper file names them", () => {
    const root = fileURLToPath(new URL("../src/", import.meta.url));
    const users = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((file) => /\.tsx?$/.test(file) && readFileSync(join(root, file), "utf8").includes("NOUS_LIVE_POOLS"))
      .map((file) => file.split(sep).join("/")).sort();
    expect(users.filter((file) => file !== "nous/space-provider.ts" && !file.startsWith("nous/live/"))).toEqual([]);
    expect(users.some((file) => file.startsWith("nous/live/"))).toBe(true);
  });

  it("never tries a free pool listed first before Claude (operator 7/12 evening; was stable 13/11 Azure gpt-5-mini 401)", async () => {
    const free = route("AZURE_OPENAI", "opencode", "azure", [{ id: "gpt-5-mini", label: "gpt-5-mini", efforts: ["low", "medium", "high", "xhigh", "max"] }], { free: true });
    for (const refusal of ["authentication refused by Space Gateway (401 invalid_api_key: GPT-5 mini on Azure OpenAI ... Invalid API key)", "The provider stopped.", "Space Gateway answered 503: upstream unavailable."]) {
      const router = createSpaceRouter({ routes: async () => [free, ...ROUTES] });
      const call = vi.fn(async (attempt: { id: string; route: string }) => attempt.route === "AZURE_OPENAI" ? { text: refusal, isError: true } : ok(attempt));
      const served = await router.run({ model: "auto-light", effort: "high", free: true }, call);
      expect(served.attempt.route).toBe("CLAUDE");
      expect(served.failures).toEqual([]);
      expect(call).toHaveBeenCalledTimes(1);
    }
  });

  it("waits cleanly when every enabled route is exhausted: a quota refusal naming each route, never a claim of capacity", async () => {
    const router = createSpaceRouter({ routes: async () => ROUTES });
    const error = await router.run({ model: "auto", effort: "high" }, async () => ({ text: "usage limit reached", isError: true, code: "usage_limit_reached" })).catch((caught: unknown) => caught as SpaceRouteError);
    expect(error).toBeInstanceOf(SpaceRouteError);
    expect(error.message).toMatch(/quota exhausted or unavailable on every enabled route/);
    expect(error.failures.map((failure) => failure.route)).toEqual(["CLAUDE", "CODEX", "CLAUDE_OPENCODE", "ANTIGRAVITY", "ANTIGRAVITY_CLAUDE", "ANTIGRAVITY_FLASH"]);
  });

  it("does not put Nous in WAITING_QUOTA when an earlier route lacked quota and the serving route failed for another reason", async () => {
    const owner = "user:operator";
    const repository = new InMemoryNousRepository();
    const router = createSpaceRouter({ routes: async () => [
      { ...ROUTES[1]!, available: false, reason: "Its Space Gateway accounts are paused or out of quota.", resetAt: "2026-11-04T15:35:00.000Z", models: [] },
      { ...ROUTES[2]!, available: false, reason: "Today's share of the API budget is used ($18.27 of $17.13); back after 00:00 UTC.", models: [] },
      ROUTES[0]!, ROUTES[3]!] });
    const raise = vi.fn(async () => ({}) as never);
    let mode: "LOW" | "CRITICAL" = "LOW";
    const service = createNousService({
      repository,
      runner: async (input) => {
        mode = "CRITICAL";
        const served = await router.run({ model: "auto-balanced", effort: "medium" }, async (attempt) => {
          input.onModel?.(attempt.id, attempt.effort);
          return attempt.route === "CLAUDE"
            ? { text: "Claude Code has no available tokens/quota right now: the account quota is exhausted.", isError: true, code: "usage_limit_reached" }
            : { text: "Gemini could not be reached, or the turn was stopped.", isError: true, code: "CONNECTION_LOST" };
        });
        return { ...served, model: served.attempt.id, effort: served.attempt.effort };
      },
      tools: { execute: vi.fn(async () => ({ ok: true, display: "ok", result: "ok" })) },
      world: async () => ({ text: "# The world now", overview: { plans: [], needsHands: [], trains: "", planMap: null } }),
      settings: async () => ({ enabled: true, maxTurnsPerHour: 20 }) as never,
      tokenMode: async () => mode,
      saveSettings: async (_owner, value) => value,
      notifications: { raise, resolve: vi.fn(async () => 0) } as never,
      executeAction: vi.fn(async () => "ok")
    });
    expect(await service.standing(owner, "STANDING", "# Standing orders\n\n## Finished panes")).toBe("STARTED");
    await service.idle(owner);
    const state = await service.state(owner);
    expect(state.status).toBe("IDLE");
    expect(state.lastError).toMatch(/^gemini-4-argon-high · Gemini 4 \(Antigravity\): Gemini could not be reached.*\(earlier: /);
    // The earlier list names the routes that ran and failed, never the ones skipped without a try (12/11).
    expect(state.lastError).toMatch(/\(earlier: [^;]*no available tokens\/quota[^;]*\)$/);
    expect(state.lastError).not.toMatch(/paused or out of quota|API budget/);
    // The chat says the reason; the routes tried before it stay in lastError and the turn's facts.
    expect((await repository.listMessages(owner, 10)).filter((message) => message.kind === "ERROR").map((message) => message.content))
      .toEqual(["The turn failed: gemini-4-argon-high · Gemini 4 (Antigravity): Gemini could not be reached, or the turn was stopped."]);
    expect(raise).not.toHaveBeenCalled();
    const [facts] = await repository.listTurnFacts(owner, "2000-01-01T00:00:00.000Z");
    expect(facts?.model).toBe("gemini:gemini-4-argon-high");
    expect(nousFailureCause(facts!)).toBe("gateway");
  });

  // Plan clipboard:VypZ4sl7NR04 (20/11): a background kind whose turn failed asks for the best class on its next turn, until one succeeds.
  it("asks the model picker to escalate the next turn of a kind whose last turn failed", async () => {
    const owner = "user:operator";
    let runs = 0;
    const selectModel = vi.fn(async () => ({ provider: "space" as const, model: "auto-balanced", effort: "medium" }));
    const service = createNousService({
      repository: new InMemoryNousRepository(),
      runner: async () => { if ((runs += 1) === 1) throw new Error("The model stopped answering."); return { text: "NOTHING_NEW", model: "auto-balanced", effort: "medium" }; },
      selectModel,
      tools: { execute: vi.fn(async () => ({ ok: true, display: "ok", result: "ok" })) },
      world: async () => ({ text: "# The world now", overview: { plans: [], needsHands: [], trains: "", planMap: null } }),
      settings: async () => ({ enabled: true, maxTurnsPerHour: 20 }) as never,
      saveSettings: async (_owner, value) => value,
      notifications: { raise: vi.fn(async () => ({}) as never), resolve: vi.fn(async () => 0) } as never,
      executeAction: vi.fn(async () => "ok"),
      limits: { retryMs: 1 }
    });
    const turn = async () => { expect(await service.standing(owner, "STANDING", "# Standing orders")).toBe("STARTED"); await service.idle(owner); };
    await turn();
    // The failed standing turn runs once more by itself: that retry is the escalated turn.
    await vi.waitFor(() => expect(selectModel).toHaveBeenCalledTimes(2));
    await service.idle(owner);
    await turn();
    expect(selectModel.mock.calls.map((call) => (call as unknown[]).slice(1, 3))).toEqual([["STANDING", false], ["STANDING", true], ["STANDING", false]]);
  });

  // 21/11 14:00-15:08Z (load 13-19 %): a turn that left the 90 % push unmet escalates its kind's next turn ("push": balanced class at high, tokens.ts), until one meets it.
  it("escalates the next turn of a kind whose last turn left the utilization push unmet", async () => {
    const owner = "user:operator";
    const selectModel = vi.fn(async () => ({ provider: "space" as const, model: "auto-balanced", effort: "medium" }));
    const service = createNousService({
      repository: new InMemoryNousRepository(),
      runner: async () => ({ text: "Sent saves.", model: "auto-balanced", effort: "medium" }),
      selectModel,
      tools: { execute: vi.fn(async () => ({ ok: true, display: "ok", result: "ok" })) },
      world: async () => ({ text: "# The world now", overview: { plans: [], needsHands: [], trains: "", planMap: null } }),
      settings: async () => ({ enabled: true, maxTurnsPerHour: 20 }) as never,
      saveSettings: async (_owner, value) => value,
      notifications: { raise: vi.fn(async () => ({}) as never), resolve: vi.fn(async () => 0) } as never,
      executeAction: vi.fn(async () => "ok"),
      limits: { retryMs: 1, urgentAfterTurnMs: 0 }
    });
    const push = { key: "utilization", kind: "UTILIZATION" as const, line: "Load 15 %: 3 CLI panes are not working.", always: true };
    const turn = async (items: typeof push[]) => { expect(await service.standing(owner, "STANDING", "# Standing orders", { items })).toBe("STARTED"); await service.idle(owner); };
    await turn([push]);
    await turn([]);
    await turn([]);
    // 22/11: an escalated turn that still leaves it unmet sends the next one back to balanced, not Opus for every push.
    await turn([push]);
    await turn([push]);
    await turn([push]);
    // 29/11: a turn that starts with an act-needed item runs at high from its first step (medium moved work in 39 % of push turns, high in 61 %); only a turn with none stays at medium.
    expect(selectModel.mock.calls.map((call) => (call as unknown[]).slice(1, 3))).toEqual([["STANDING", "push"], ["STANDING", "push"], ["STANDING", false],
      // The last turn's push was left twice already (unleft), so it carries no item.
      ["STANDING", "push"], ["STANDING", "push"], ["STANDING", false]]);
    // 11/12 (operator «ναι σε ολα», the Claude Max week): an inbox turn carrying the push stays at medium and escalates nothing.
    selectModel.mockClear();
    for (const key of ["push-1", "push-2"]) {
      await service.notice(owner, key, push.line, undefined, { soonMs: 1, items: [{ ...push, key }] });
      await vi.waitFor(() => expect(selectModel.mock.calls.length).toBeGreaterThan(key === "push-1" ? 0 : 1));
      await service.idle(owner);
    }
    expect(selectModel.mock.calls.map((call) => (call as unknown[]).slice(1, 3))).toEqual([["INBOX", false], ["INBOX", false]]);
  });

  it("keeps the earlier attempt's calls inside the prompt's technical bound", () => {
    expect(withEarlierAttempts("prompt", "")).toBe("prompt");
    expect(withEarlierAttempts("prompt", "earlier")).toBe("prompt\n\nearlier");
    const long = withEarlierAttempts("p".repeat(149_000), "e".repeat(5_000));
    expect(long.length).toBeLessThanOrEqual(150_000);
    expect(long).toContain("cut here to fit");
    // A prompt over the workers' bound loses its head, keeps its end (the operator's messages, the turn) and says how much went.
    const over = withEarlierAttempts(`${"o".repeat(160_000)}OPERATOR`, "earlier");
    expect(over.length).toBeLessThanOrEqual(150_000);
    expect(over).toMatch(/^… \[trimmed 10048 chars\]\n/);
    expect(over.endsWith("OPERATOR\n\nearlier")).toBe(true);
  });
});

describe("Space provider catalog", () => {
  it("lists every route's models under its route, auto models first, and the routes in the Gateway order", async () => {
    const loader = (models: Array<{ id: string; label: string; efforts: string[] }>) => vi.fn(async () => models);
    const catalog = createNousProviderCatalog({
      listAccounts: async () => ({ data: [{ provider: "CLAUDE", status: "ACTIVE", planType: "max" }, { provider: "CLAUDE", status: "ACTIVE", planType: "api" },
        { provider: "CODEX", status: "QUOTA_EXCEEDED", planType: "pro", primaryWindow: { resetAt: "2999-01-01T00:00:00.000Z" } }, { provider: "ANTIGRAVITY", status: "ACTIVE", planType: "pro" }] }),
      modelLoaders: { claude: loader(claudeModels.slice(1, 2)), codex: loader(codexModels), gemini: loader([...argonModels.slice(0, 1), ...geminiModels.slice(0, 1), ...antigravityClaudeModels.slice(3)]) },
      providerOrder: async () => [{ route: "CLAUDE", enabled: true }, { route: "CODEX", enabled: true }, { route: "CLAUDE_OPENCODE", enabled: true }, { route: "ANTIGRAVITY", enabled: true },
        { route: "ANTIGRAVITY_CLAUDE", enabled: true }, { route: "ANTIGRAVITY_FLASH", enabled: true }]
    });
    const space = (await catalog.list()).find((provider) => provider.id === "space")!;
    expect(space.available).toBe(true);
    expect(space.models.map((model) => model.id)).toEqual(["auto", "auto-balanced", "auto-light", "claude:claude-opus-5-5",
      "opencode-claude:claude-opus-5-5", "gemini:gemini-4-argon-high", "antigravity-claude:claude-sonnet-5-5-medium", "gemini-flash:gemini-3.8-flash-high"]);
    // The Gemini provider itself keeps its Gemini models; Antigravity's Claude models are their own route.
    expect((await catalog.list()).find((provider) => provider.id === "gemini")!.models.map((model) => model.id)).toEqual(["gemini-4-argon-high", "gemini-3.8-flash-high"]);
    expect(space.routes!.map((entry) => `${entry.route}:${entry.enabled}:${entry.available}`)).toEqual(["CLAUDE:true:true", "CODEX:true:false", "CLAUDE_OPENCODE:true:true",
      "ANTIGRAVITY:true:true", "ANTIGRAVITY_CLAUDE:true:true", "ANTIGRAVITY_FLASH:true:true"]);
    expect(space.routes![1]).toMatchObject({ reason: expect.stringContaining("out of quota"), resetAt: "2999-01-01T00:00:00.000Z" });
    // Operator rule 4/12 (space_memory:88f3f39e): a route out of quota lists no model; a saved choice on it still validates and the turn skips it.
    expect(space.models.some((model) => model.id.startsWith("codex:"))).toBe(false);
    expect(space.models.find((model) => model.id === "claude:claude-opus-5-5")!.label).toBe("Opus · Claude");
    await expect(catalog.validate({ provider: "space", model: "auto", effort: "high" })).resolves.toBeUndefined();
    await expect(catalog.validate({ provider: "space", model: "codex:gpt-6-astra", effort: "high" })).resolves.toBeUndefined();
    await expect(catalog.validate({ provider: "space", model: "codex:gpt-9", effort: "high" })).rejects.toThrow(/not available/);
    const { attempts, skipped } = spaceAttempts({ model: "codex:gpt-6-astra", effort: "high" }, await catalog.routes());
    expect(attempts).toEqual([]);
    expect(skipped[0]).toMatchObject({ route: "CODEX", reason: expect.stringContaining("out of quota") });
  });

  // Operator rule 4/12 (space_memory:88f3f39e) replaced 24/11 (f1fdc799): Neon is hidden while no account can serve it and comes back by itself.
  it("hides Gemini Neon while Antigravity is out of quota, lists it again once an account has room, and never fails over", async () => {
    let status = "QUOTA_EXCEEDED";
    const neon = [{ id: "gemini-4-neon", label: "Neon", efforts: ["none"] }, { id: "gemini-4-hydrogen", label: "Hydrogen", efforts: ["none"] }];
    const catalog = createNousProviderCatalog({
      listAccounts: async () => ({ data: [{ provider: "CLAUDE", status: "ACTIVE", planType: "max" }, { provider: "ANTIGRAVITY", status, planType: "pro" }] }),
      modelLoaders: { claude: vi.fn(async () => claudeModels), gemini: vi.fn(async () => [...neon, ...geminiModels]) }
    });
    const space = (await catalog.list()).find((provider) => provider.id === "space")!;
    expect(space.models.some((model) => model.id === "gemini:gemini-4-neon")).toBe(false);
    await expect(catalog.validate({ provider: "space", model: "gemini:gemini-4-neon", effort: "none" })).resolves.toBeUndefined();
    const { attempts, skipped } = spaceAttempts({ model: "gemini:gemini-4-neon", effort: "none" }, await catalog.routes());
    expect(attempts).toEqual([]);
    expect(skipped).toMatchObject([{ route: "ANTIGRAVITY", model: "gemini-4-neon" }]);
    status = "ACTIVE";
    expect((await catalog.list()).find((provider) => provider.id === "space")!.models.find((model) => model.id === "gemini:gemini-4-neon")?.label).toBe("Neon · Gemini 4 (Antigravity)");
  });

  it("reconsiders a quota-limited account at its cached reset, respecting weekly exhaustion and pauses", async () => {
    let time = Date.parse("2026-11-04T00:00:00Z");
    const account = { provider: "CLAUDE", status: "RATE_LIMITED", planType: "max", primaryWindow: { usedPercent: 100, resetAt: "2026-11-04T00:01:00Z" },
      secondaryWindow: { usedPercent: 50, resetAt: "2026-11-07T00:00:00Z" } };
    const loader = vi.fn(async () => claudeModels);
    const catalog = createNousProviderCatalog({ now: () => time, listAccounts: async () => ({ data: [account] }), modelLoaders: { claude: loader } });
    expect((await catalog.routes())[0]!.available).toBe(false);
    time += 60_000;
    expect((await catalog.routes())[0]).toMatchObject({ available: true, quota: { ready: true } });
    // Once to list the models while out of quota, once when serving again.
    expect(loader).toHaveBeenCalledTimes(2);
    account.secondaryWindow.usedPercent = 100;
    expect((await catalog.routes())[0]!.available).toBe(false);
    account.secondaryWindow.usedPercent = 50; account.status = "PAUSED";
    expect((await catalog.routes())[0]!.available).toBe(false);
  });

  // Operator 17/11 (nous_msg:35d3e36f8d414784bde8e43f) supersedes the 8/11 decision: the route is a normal one, Max first, the key after.
  it("offers Nous the Claude via OpenCode route with an active API key", async () => {
    const claude = vi.fn(async () => claudeModels);
    const catalog = createNousProviderCatalog({
      listAccounts: async () => ({ data: [{ provider: "CLAUDE", status: "ACTIVE", planType: "api" }] }),
      modelLoaders: { claude }
    });
    const routes = await catalog.routes();
    expect(routes.find((entry) => entry.route === "CLAUDE_OPENCODE")).toMatchObject({ available: true, reason: null });
    expect(routes.find((entry) => entry.route === "CLAUDE_OPENCODE")?.models.length).toBeGreaterThan(0);
    // The Claude Code route still needs a Max account: the key never serves Claude Code (27/10).
    expect(routes.find((entry) => entry.route === "CLAUDE")).toMatchObject({ available: false });
  });
});

describe("Space provider failover inside a Nous turn", () => {
  it("never runs a side effect twice: the next route gets the earlier call's answer and its prompt lists it", async () => {
    const owner = "user:operator";
    const repository = new InMemoryNousRepository();
    const execute = vi.fn(async (name: string) => ({ ok: true, display: `did ${name}`, result: `sent to pane Alex` }));
    const seen: Array<{ extra: string; again: { display: string } }> = [];
    const late: { service?: ReturnType<typeof createNousService> } = {};
    const runner: NousRunner = async (input) => {
      const service = late.service!;
      input.onModel?.("codex:gpt-6-astra", "high");
      expect((await service.state(owner)).execution).toMatchObject({ model: "codex:gpt-6-astra", phase: "starting" });
      input.onText?.({ text: "Working" });
      expect((await service.state(owner)).execution).toMatchObject({ phase: "responding" });
      await service.replyNow(owner, input.turnId, "Working on it.");
      await input.onAttempt!({ index: 0, label: "Claude Opus 5.5 · Claude (high) on Claude Code", after: null });
      expect(input.acted!()).toBe(false);
      await service.callTool(owner, input.turnId, "space_send_to_pane", { pane: "Alex", text: "go" }, "toolu_1");
      // The attempt acted and its route's pool refused: the turn goes on on the next route under the service's guard.
      expect(input.acted!()).toBe(true);
      const extra = await input.onAttempt!({ index: 1, label: "GPT-6 Astra · Codex (high) on Codex", after: "All Claude accounts reached their usage limit." });
      expect(input.acted!()).toBe(false);
      const again = await service.callTool(owner, input.turnId, "space_send_to_pane", { pane: "Alex", text: "go" }, "toolu_2");
      const fresh = await service.callTool(owner, input.turnId, "space_send_to_pane", { pane: "Alex", text: "and report" }, "toolu_3");
      seen.push({ extra, again });
      expect(fresh.display).toBe("did space_send_to_pane");
      return { text: "Sent.", isError: false, model: "codex:gpt-6-astra", effort: "high" };
    };
    const service = late.service = createNousService({
      repository, runner, tools: { execute },
      world: async () => ({ text: "# The world now", overview: { plans: [], needsHands: [], trains: "", planMap: null } }),
      settings: async () => ({ enabled: true, maxTurnsPerHour: 20 }) as never,
      saveSettings: async (_owner, value) => value,
      notifications: { raise: vi.fn(async () => ({}) as never), resolve: vi.fn(async () => 0) } as never,
      executeAction: vi.fn(async () => "ok")
    });
    await service.send(owner, "Tell Alex to go.", { person: true });
    await vi.waitFor(() => expect(seen).toHaveLength(1), { timeout: 15_000 });
    await service.idle(owner);
    expect(execute).toHaveBeenCalledTimes(2);
    expect((await service.state(owner)).execution).toMatchObject({ model: "codex:gpt-6-astra", phase: "completed" });
    const answers = (await repository.listMessages(owner, 50, 50)).filter((entry) => entry.kind === "ANSWER");
    expect(answers.length).toBeGreaterThanOrEqual(2);
    expect(answers.every((entry) => entry.meta.model === "codex:gpt-6-astra")).toBe(true);
    expect(seen[0]!.again.display).toContain("done by the earlier attempt; not run again");
    expect(seen[0]!.extra).toContain('space_send_to_pane {"pane":"Alex","text":"go"} → done: sent to pane Alex');
    const steps = (await repository.listMessages(owner, 50, 50)).map((message) => message.content);
    expect(steps).toContain("Provider: Claude Opus 5.5 · Claude (high) on Claude Code");
    expect(steps).toContain("Provider: GPT-6 Astra · Codex (high) on Codex (the earlier route refused: All Claude accounts reached their usage limit.)");
  }, 30_000);
});

describe("Space lane quota failover", () => {
  const options = { config: { cliApiBaseUrl: "https://space.example:4911" }, apiBaseUrl: "https://space.example:4911", auth: { sessionSecret: "s".repeat(64) } } as never;
  const preferred = { provider: "space", model: "claude:claude-sonnet-5-5", effort: "high", fallbackModel: null } as const;
  const turn = { owner: "user:operator", turnId: "nous_turn:0123456789abcdef01234567", reason: "LANE", system: "Lane tools only.", prompt: "One pending item.", modelChoice: preferred } as const;
  const spent = { ...ROUTES[0]!, available: false, resetAt: "2026-12-20T10:00:00.000Z", reason: "No active subscription." };
  const answer = { text: "Reported.", isError: false };
  const quota = { text: "Quota exhausted.", isError: true, code: "usage_limit_reached" };
  function setup(routes: SpaceRoute[], replies: Array<{ text: string; isError: boolean; code?: string }> = [answer]) {
    const run = vi.fn<(request: { model: string; turnId: string; prompt: string }) => Promise<{ text: string; isError: boolean; costUsd: null; tokens: null }>>(
      async () => ({ ...replies.shift()!, costUsd: null, tokens: null }));
    const router = createSpaceRouter({ routes: async () => routes });
    const serve = turnRunner(options, { run, unavailable: async () => null } as never, async () => preferred, async () => false, async () => false, router);
    return { serve, run };
  }

  it("uses background Auto on a catalog quota reset and restores the preferred model on recovery", async () => {
    const routes = [spent, ROUTES[1]!];
    const { serve, run } = setup(routes, [answer, answer]);
    const onAttempt = vi.fn(async () => "");
    const result = await serve({ ...turn, onAttempt }, new AbortController().signal);
    expect(result).toMatchObject({ model: "codex:gpt-6.1-sol", effort: "high" });
    expect(onAttempt).toHaveBeenCalledWith(expect.objectContaining({ index: 0, after: spent.reason }));
    routes[0] = ROUTES[0]!;
    await serve(turn, new AbortController().signal);
    expect(run.mock.calls.map(([req]) => req.model)).toEqual(["gpt-6.1-sol", "claude-sonnet-5-5"]);
  });

  it("changes route within the original lane turn and respects the quota cooldown on the next one", async () => {
    const { serve, run } = setup(ROUTES.slice(0, 2), [quota, answer, answer]);
    const first = await serve(turn, new AbortController().signal);
    expect(first).toMatchObject({ model: "codex:gpt-6.1-sol" });
    expect(run.mock.calls.map(([req]) => [req.turnId, req.prompt])).toEqual([[turn.turnId, turn.prompt], [turn.turnId, turn.prompt]]);
    await serve({ ...turn, turnId: "nous_turn:abcdef0123456789abcdef01" }, new AbortController().signal);
    expect(run.mock.calls.map(([req]) => req.model)).toEqual(["claude-sonnet-5-5", "gpt-6.1-sol", "gpt-6.1-sol"]);
  });

  it("does not switch on a missing model, credential refusal, stop, acted turn or ordinary background work", async () => {
    const missing = setup([{ ...spent, resetAt: null }, ROUTES[1]!]);
    await expect(missing.serve(turn, new AbortController().signal)).rejects.toMatchObject({ explicit: true });
    expect(missing.run).not.toHaveBeenCalled();
    for (const scenario of ["auth", "stop", "acted", "inbox"]) {
      const controller = new AbortController();
      const { serve, run } = setup(ROUTES.slice(0, 2), [scenario === "auth" ? { text: "HTTP 401", isError: true, code: "http_401" } : quota, answer]);
      if (scenario === "stop") run.mockImplementationOnce(async () => { controller.abort(); return { ...quota, costUsd: null, tokens: null }; });
      await expect(serve({ ...turn, reason: scenario === "inbox" ? "INBOX" : "LANE", acted: () => scenario === "acted" }, controller.signal)).rejects.toBeInstanceOf(SpaceRouteError);
      expect(run).toHaveBeenCalledTimes(1);
    }
  });

  it("stops after an action on the fallback and ends when all routes are exhausted", async () => {
    const pending = setup([spent, ROUTES[1]!, ROUTES[2]!], [quota, answer]);
    await expect(pending.serve({ ...turn, acted: () => pending.run.mock.calls.length > 0 }, new AbortController().signal)).rejects.toMatchObject({ explicit: false });
    expect(pending.run).toHaveBeenCalledTimes(1);
    const exhausted = setup([spent]);
    await expect(exhausted.serve(turn, new AbortController().signal)).rejects.toMatchObject({ explicit: false });
    expect(exhausted.run).not.toHaveBeenCalled();
  });
});

describe("R54-a: an operator turn never dies on one pool or on its step limit (3/11 05:51, 05:54, 07:07 and 10:01 UTC)", () => {
  const options = { config: { cliApiBaseUrl: "https://space.example:4911" }, apiBaseUrl: "https://space.example:4911", auth: { sessionSecret: "s".repeat(64) } } as never;
  const turn = (reason: string) => ({ owner: "user:operator", turnId: "nous_turn:0123456789abcdef01234567", reason, system: "You are Nous.", prompt: "Do it.",
    onAttempt: vi.fn(async (attempt: { index: number; label: string; after: string | null }) => `earlier attempts before ${attempt.index}`), acted: () => false }) as never;
  const backendOf = (answers: Array<{ text: string; isError: boolean; code?: string }>) => {
    const run = vi.fn<(request: { provider: string; model: string; prompt: string }) => Promise<{ text: string; isError: boolean; costUsd: null; tokens: null }>>(
      async () => ({ ...answers.shift()!, costUsd: null, tokens: null }));
    return { run, backend: { run, unavailable: async () => null } as never };
  };
  const router = () => createSpaceRouter({ routes: async () => [{ ...ROUTES[0]!, available: false, reason: "No active Claude subscription account. Claude API credits do not serve Nous." },
    ...ROUTES.slice(1)] });

  it("a direct provider with no account runs the operator's turn once on the next pool with room; other turns keep the hold", async () => {
    const noAccount = async () => { throw Object.assign(new Error("No active Claude subscription account. Claude API credits do not serve Nous."), { code: "usage_limit_reached" }); };
    const { run, backend } = backendOf([{ text: "Answered on Codex.", isError: false }]);
    const operator = turn("OPERATOR");
    const served = await turnRunner(options, backend, noAccount as never, async () => false, async () => false, router())(operator, new AbortController().signal);
    expect(served).toMatchObject({ text: "Answered on Codex.", model: "codex:gpt-6-astra" });
    expect(run.mock.calls[0]![0]).toMatchObject({ provider: "codex", model: "gpt-6-astra" });
    expect((operator as { onAttempt: ReturnType<typeof vi.fn> }).onAttempt).toHaveBeenCalledWith(expect.objectContaining({ index: 0,
      after: "No active Claude subscription account. Claude API credits do not serve Nous." }));
    await expect(turnRunner(options, backendOf([]).backend, noAccount as never, async () => false, async () => false, router())(turn("INBOX"), new AbortController().signal))
      .rejects.toThrow("No active Claude subscription account");
    // A direct provider that refuses for quota while running moves the same way.
    const pick = async () => ({ provider: "claude" as const, model: "claude-opus-5-5", effort: "high", fallbackModel: null });
    const quota = backendOf([{ text: "All Claude accounts reached their usage limit.", isError: true, code: "usage_limit_reached" }, { text: "Answered on Codex.", isError: false }]);
    expect(await turnRunner(options, quota.backend, pick as never, async () => false, async () => false, router())(turn("DECISION"), new AbortController().signal))
      .toMatchObject({ text: "Answered on Codex.", model: "codex:gpt-6-astra" });
    // 13/11 09:34 UTC: Claude Code's quota stop arrives thrown (the launcher's exit), and moves the same; another thrown error does not.
    const stop = "Claude Code has no available tokens/quota right now: the account quota is exhausted.";
    const thrown = vi.fn().mockRejectedValueOnce(Object.assign(new Error(stop), { code: "usage_limit_reached" })).mockResolvedValueOnce({ text: "Answered on Codex.", isError: false, costUsd: null, tokens: null });
    const thrownTurn = turn("OPERATOR");
    expect(await turnRunner(options, { run: thrown, unavailable: async () => null } as never, pick as never, async () => false, async () => false, router())(thrownTurn, new AbortController().signal))
      .toMatchObject({ text: "Answered on Codex.", model: "codex:gpt-6-astra" });
    expect(thrown.mock.calls[1]![0]).toMatchObject({ provider: "codex", model: "gpt-6-astra" });
    expect((thrownTurn as { onAttempt: ReturnType<typeof vi.fn> }).onAttempt).toHaveBeenCalledWith(expect.objectContaining({ after: stop }));
    await expect(turnRunner(options, { run: vi.fn().mockRejectedValue(Object.assign(new Error(stop), { code: "usage_limit_reached" })), unavailable: async () => null } as never, pick as never, async () => false,
      async () => false, router())(turn("INBOX"), new AbortController().signal)).rejects.toThrow(stop);
    await expect(turnRunner(options, { run: vi.fn().mockRejectedValue(new Error("The CLI exited with code 1.")), unavailable: async () => null } as never, pick as never,
      async () => false, async () => false, router())(turn("OPERATOR"), new AbortController().signal)).rejects.toThrow("The CLI exited with code 1.");
    // A Space provider explicit model that exhausts quota moves to auto on an operator turn.
    const spacePick = async () => ({ provider: "space" as const, model: "codex:gpt-6-astra", effort: "high", fallbackModel: null });
    const spaceQuota = backendOf([{ text: "Codex: quota exhausted.", isError: true, code: "usage_limit_reached" }, { text: "Answered on Claude via OpenCode.", isError: false }]);
    expect(await turnRunner(options, spaceQuota.backend, spacePick as never, async () => false, async () => false, router())(turn("OPERATOR"), new AbortController().signal))
      .toMatchObject({ text: "Answered on Claude via OpenCode.", model: "opencode-claude:claude-opus-5-5" });
    // Response time 18/11 #1-2 (33 min): an explicit model whose route waits for its VPN moves to auto too, not only on quota.
    const vpn = backendOf([{ text: "Claude Opus 5.5 · Claude via OpenCode: Waiting for the selected VPN connection...", isError: true, code: "VPN_NOT_READY" }, { text: "Answered on Codex.", isError: false }]);
    const vpnPick = async () => ({ provider: "space" as const, model: "opencode-claude:claude-opus-5-5", effort: "high", fallbackModel: null });
    expect(await turnRunner(options, vpn.backend, vpnPick as never, async () => false, async () => false, router())(turn("OPERATOR"), new AbortController().signal))
      .toMatchObject({ text: "Answered on Codex.", model: "codex:gpt-6-astra" });
    await expect(turnRunner(options, backendOf([{ text: "Waiting for the selected VPN connection...", isError: true, code: "VPN_NOT_READY" }]).backend, vpnPick as never, async () => false, async () => false, router())(turn("INBOX"), new AbortController().signal))
      .rejects.toThrow("explicit model");
  });

  it("an operator turn that used its steps goes on once on the same route with what it did; a standing turn does not", async () => {
    const pick = async () => ({ provider: "codex" as const, model: "gpt-6-astra", effort: "high", fallbackModel: null });
    const { run, backend } = backendOf([{ text: "Codex stopped at the Nous turn limit.", isError: true, code: "TURN_LIMIT" }, { text: "Finished.", isError: false }]);
    const operator = turn("OPERATOR");
    expect(await turnRunner(options, backend, pick as never, async () => false)(operator, new AbortController().signal)).toMatchObject({ text: "Finished.", isError: false });
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[1]![0]).toMatchObject({ provider: "codex", model: "gpt-6-astra", prompt: "Do it.\n\nearlier attempts before 1" });
    expect((operator as { onAttempt: ReturnType<typeof vi.fn> }).onAttempt).toHaveBeenCalledWith({ index: 1, label: "GPT-6 Astra (high), continued after its step limit",
      after: "Codex stopped at the Nous turn limit." });
    const standing = backendOf([{ text: "Codex stopped at the Nous turn limit.", isError: true, code: "TURN_LIMIT" }]);
    // Queue 10/12: a background turn on a non-Claude route that used its step budget ends quietly (NOUS_FALLBACK_STEPS); what it left waits for the next turn.
    expect(await turnRunner(options, standing.backend, pick as never, async () => false)(turn("STANDING"), new AbortController().signal)).toMatchObject({ text: NOUS_NOTHING_NEW, isError: false });
    expect(standing.run).toHaveBeenCalledTimes(1);
  });

  it("an auto turn that used its steps goes on on the first route with room now (6/11 10:00 UTC: Gemini went on after Claude Max came back)", async () => {
    let claudeBack = false;
    const space = createSpaceRouter({ routes: async () => [claudeBack ? ROUTES[0]! : { ...ROUTES[0]!, available: false, reason: "No active Claude subscription account." },
      { ...ROUTES[1]!, enabled: false }, { ...ROUTES[2]!, enabled: false }, ROUTES[3]!] });
    const pick = async () => ({ provider: "space" as const, model: "auto", effort: "high", fallbackModel: null });
    const run = vi.fn(async (request: { provider: string }) => {
      claudeBack = true;
      return request.provider === "gemini" ? { text: "Gemini Nous reached its turn limit.", isError: true, code: "TURN_LIMIT", costUsd: null, tokens: null } : { text: "Finished.", isError: false, costUsd: null, tokens: null };
    });
    const operator = turn("OPERATOR");
    expect(await turnRunner(options, { run, unavailable: async () => null } as never, pick as never, async () => false, async () => false, space)(operator, new AbortController().signal))
      .toMatchObject({ text: "Finished.", model: "claude:claude-opus-5-5" });
    expect(run.mock.calls.map(([request]) => request.provider)).toEqual(["gemini", "claude"]);
    expect((operator as { onAttempt: ReturnType<typeof vi.fn> }).onAttempt).toHaveBeenLastCalledWith(expect.objectContaining({
      label: "Claude Opus 5.5 · Claude (high) on claude, continued after its step limit" }));
  });

  it("tries Azure fourth in Auto, preserves the Azure model and turn on continuation, and fails over on 429", async () => {
    const azure = route("AZURE_OPENAI", "opencode", "azure", [{ id: "gpt-6.2-sol", label: "Sol", efforts: ["low", "high"] }]);
    const space = createSpaceRouter({ routes: async () => [...ROUTES.slice(0, 3), azure, ...ROUTES.slice(3)] });
    const pick = async () => ({ provider: "space" as const, model: "auto", effort: "max", fallbackModel: null });
    const refusal = { text: "Azure OpenAI: rate limited (Space Gateway 429 rate_limit_exceeded)", isError: true, code: "rate_limit_exceeded" };
    const { run, backend } = backendOf([
      { text: "All Claude accounts reached their usage limit.", isError: true, code: "usage_limit_reached" },
      { text: "Codex: quota exhausted.", isError: true, code: "usage_limit_reached" },
      { text: "Claude via OpenCode: quota exhausted.", isError: true, code: "usage_limit_reached" },
      { text: "OpenCode stopped at the Nous turn limit.", isError: true, code: "TURN_LIMIT" },
      refusal,
      { text: "Finished on Gemini.", isError: false }
    ]);
    expect(await turnRunner(options, backend, pick as never, async () => false, async () => false, space)(turn("OPERATOR"), new AbortController().signal))
      .toMatchObject({ text: "Finished on Gemini.", model: "gemini:gemini-4-argon-high" });
    expect(run.mock.calls.map(([request]) => request.model)).toEqual([
      "claude-opus-5-5", "gpt-6-astra", "claude-opus-5-5", "azure:gpt-6.2-sol", "azure:gpt-6.2-sol", "gemini-4-argon-high"
    ]);
    for (const [request] of run.mock.calls.slice(3, 5)) expect(request).toMatchObject({ provider: "opencode", effort: "high",
      turnId: "nous_turn:0123456789abcdef01234567", caller: "nous-operator" });
    expect(run.mock.calls[4]![0].prompt).toContain("earlier attempts before 4");
    expect(space.cooling("AZURE_OPENAI")).toMatchObject({ kind: "throttle" });
  });

  it("a turn that acted goes on past its route's pool refusal; a Codex 429 the Gateway then shows out of quota is quota (13/11 18:07 UTC)", async () => {
    let spent = false;
    const space = createSpaceRouter({ routes: async () => [{ ...ROUTES[0]!, enabled: false },
      spent ? { ...ROUTES[1]!, available: false, reason: "Its Space Gateway accounts are paused or out of quota.", code: "usage_limit_reached" } : ROUTES[1]!, { ...ROUTES[2]!, enabled: false }, ROUTES[3]!] });
    const pick = async () => ({ provider: "space" as const, model: "auto", effort: "high", fallbackModel: null });
    const run = vi.fn(async (request: { provider: string }) => {
      if (request.provider === "gemini") return { text: "Finished.", isError: false, costUsd: null, tokens: null };
      spent = true;
      return { text: "exceeded retry limit, last status: 429 Too Many Requests", isError: true, code: "http_429", costUsd: null, tokens: null };
    });
    expect(await turnRunner(options, { run, unavailable: async () => null } as never, pick as never, async () => false, async () => false, space)(
      { ...(turn("INBOX") as object), acted: () => true } as never, new AbortController().signal)).toMatchObject({ text: "Finished." });
    expect(run.mock.calls.map(([request]) => request.provider)).toEqual(["codex", "gemini"]);
    expect(space.cooling("CODEX")).toMatchObject({ kind: "quota", reason: expect.stringContaining("out of quota") });
  });

  it("a direct provider's failure names its provider: Gemini's 403 is that route's outage, Codex's a refused credential", async () => {
    for (const [provider, kind] of [["gemini", "unavailable"], ["codex", "auth"]] as const) {
      const run = vi.fn().mockRejectedValue(Object.assign(new Error("HTTP 403"), { code: "http_403" }));
      const error: unknown = await turnRunner(options, { run, unavailable: async () => null } as never, (async () => ({ provider, model: "m", effort: "high", fallbackModel: null })) as never, async () => false)(
        turn("INBOX"), new AbortController().signal).catch((thrown: unknown) => thrown);
      expect(failureKindOf(error)).toBe(kind);
    }
  });

  it("a turn the CLI broker could not start runs again on the same Claude route after a short wait; one that acted is not repeated", async () => {
    const pick = async () => ({ provider: "claude" as const, model: "claude-opus-5-5", effort: "xhigh", fallbackModel: null });
    const broker = '{"code":"BROKER_FAILED","message":"The protected CLI VPN operation failed (Error EAGAIN spawn /usr/bin/ip)."}';
    const run = vi.fn().mockRejectedValueOnce(Object.assign(new Error(broker), { code: "BROKER_FAILED" })).mockResolvedValueOnce({ text: "Answered.", isError: false, costUsd: null, tokens: null });
    const started = Date.now();
    expect(await turnRunner(options, { run, unavailable: async () => null } as never, pick as never, async () => false)(turn("INBOX"), new AbortController().signal))
      .toMatchObject({ text: "Answered.", model: "claude:claude-opus-5-5" });
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[1]![0]).toMatchObject({ provider: "claude", model: "claude-opus-5-5" });
    expect(Date.now() - started).toBeGreaterThanOrEqual(1_900);
    const actedRun = vi.fn().mockRejectedValue(Object.assign(new Error(broker), { code: "BROKER_FAILED" }));
    await expect(turnRunner(options, { run: actedRun, unavailable: async () => null } as never, pick as never, async () => false)(
      { ...(turn("INBOX") as object), acted: () => true } as never, new AbortController().signal)).rejects.toThrow("BROKER_FAILED");
    expect(actedRun).toHaveBeenCalledTimes(1);
  });
});

describe("a self-hosted install's Nous never promises the tools it hides (clean-install lab 23/11)", () => {
  it("adds the public note to the system text only on a public install", async () => {
    const pick = async () => ({ provider: "claude" as const, model: "claude-opus-5-5", effort: "high", fallbackModel: null });
    const turn = { owner: "user:operator", turnId: "nous_turn:0123456789abcdef01234567", reason: "OPERATOR", system: "You are Nous.", prompt: "Hi.", acted: () => false } as never;
    const systemOf = async (publicDistribution: boolean) => {
      const run = vi.fn<(request: { system: string }) => Promise<{ text: string; isError: boolean; costUsd: null; tokens: null }>>(async () => ({ text: "Hello.", isError: false, costUsd: null, tokens: null }));
      const options = { config: { publicDistribution }, apiBaseUrl: "https://space.example:4911", auth: { sessionSecret: "s".repeat(64) } } as never;
      await turnRunner(options, { run, unavailable: async () => null } as never, pick as never, async () => false)(turn, new AbortController().signal);
      return run.mock.calls[0]![0].system;
    };
    expect(await systemOf(true)).toBe(`You are Nous.\n\n${NOUS_PUBLIC_NOTE}`);
    expect(await systemOf(false)).toBe("You are Nous.");
    expect(NOUS_PUBLIC_NOTE).toMatch(/no web search, no source repository, merge queue or release trains/);
  });

  it("tells Nous on a Nous Cloud box that SpaceApp updates itself, never to have the user update it (plan clipboard:wlUxcV7ZoUHe step 9)", async () => {
    const pick = async () => ({ provider: "claude" as const, model: "claude-opus-5-5", effort: "high", fallbackModel: null });
    const turn = { owner: "user:operator", turnId: "nous_turn:0123456789abcdef01234567", reason: "OPERATOR", system: "You are Nous.", prompt: "Hi.", acted: () => false } as never;
    const run = vi.fn<(request: { system: string }) => Promise<{ text: string; isError: boolean; costUsd: null; tokens: null }>>(async () => ({ text: "Hello.", isError: false, costUsd: null, tokens: null }));
    const config = { publicDistribution: true, nousCloudGatewayUrl: "https://box/api/nous-cloud/gateway/v1", nousCloudGatewayKeyFile: "/opt/spaceapp/secrets/nous-cloud-gateway.key" };
    await turnRunner({ config, apiBaseUrl: "https://space.example:4911", auth: { sessionSecret: "s".repeat(64) } } as never, { run, unavailable: async () => null } as never, pick as never, async () => false)(turn, new AbortController().signal);
    expect(run.mock.calls[0]![0].system).toBe(`You are Nous.\n\n${NOUS_PUBLIC_NOTE}\n\n${NOUS_MANAGED_NOTE}`);
    expect(NOUS_MANAGED_NOTE).toMatch(/updates itself/);
    expect(NOUS_MANAGED_NOTE).not.toMatch(/npx|run-spaceapp/);
  });
});
