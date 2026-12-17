import { describe, expect, it, vi } from "vitest";
import { NOUS_TURN_KINDS, gatewayWeekPace, type ApiProviderAccount, nousLowSpendSettingsSchema, nousSettingsSchema, type ClaudeUsageAccountList, type GatewayAccount, type NousSpendMode } from "@space/contracts";
import { createClaudeUsageAccountProvider } from "../src/claude-usage-services.js";
import { createApiProviderAccountProvider } from "../src/api-provider-balance-services.js";
import { computeNousTokens, createNousTokenMonitor, NOUS_MODE_HOLD_MS, type NousHeldMode, nousProviderAdvice, nousProviderRooms, nousProviderRoomText, poolLocked, nousTokenModel, readNousTokens, renderNousProviderAdvice, renderNousTokens, renderNousTokenSummary } from "../src/nous/tokens.js";
import { CODE_MODEL_RULE } from "../src/nous/model-routing.js";
import { createNousSubagents } from "../src/nous/subagents.js";

const claudeSettings = (value: Record<string, unknown> = {}) => nousSettingsSchema.parse({ provider: "claude",
  models: Object.fromEntries(NOUS_TURN_KINDS.map((kind) => [kind, { model: "claude-fable-5-1", effort: ["operator", "decision", "goal"].includes(kind) ? "max" : "high" }])), ...value });
const now = Date.parse("2026-10-24T09:00:00Z");
const reset = "2026-10-24T10:00:00.000Z";
const weeklyReset = "2026-10-25T10:00:00.000Z";
const account = (id: string, used = 10, extra: Partial<GatewayAccount> = {}): GatewayAccount => ({
  id, provider: "CLAUDE", label: id, alias: null, email: `${id}@example.com`, planType: "max", status: "ACTIVE", statusReason: null,
  priority: 0, warmupEnabled: false, resetCreditsAvailable: null, lastRefreshAt: new Date(now).toISOString(), lastUsedAt: null, createdAt: new Date(now).toISOString(),
  primaryWindow: { usedPercent: used, resetAt: reset, windowMinutes: 300 }, secondaryWindow: { usedPercent: 10, resetAt: weeklyReset, windowMinutes: 10080 }, ...extra
});
const profiles = { data: [{ id: "main", label: "Main", status: "CONNECTED", email: "main@example.com", fiveHourRemainingPercent: 15, weeklyRemainingPercent: 90 }] } as ClaudeUsageAccountList;
const config = nousLowSpendSettingsSchema.parse({});
const compute = (accounts: GatewayAccount[] | null, extra: Partial<Parameters<typeof computeNousTokens>[0]> = {}) => computeNousTokens({ accounts, profiles, settings: config, now, ...extra });
const budget = (spentUsd: number) => ({ budgetUsd: 100, spentUsd });
// 88% of the week used 25 hours before its reset: at that pace it runs out first, so no room of it would reset unused.
const spentWeek = { secondaryWindow: { usedPercent: 88, resetAt: weeklyReset, windowMinutes: 10080 } };

describe("Nous automatic low-spend policy", () => {
  it("uses the selected provider's quota and honors weekly-only Codex accounts", () => {
    const accounts = [account("claude", 100), account("codex-a", 5, { provider: "CODEX", planType: "pro" }),
      account("codex-b", 10, { provider: "CODEX", planType: "prolite", primaryWindow: { usedPercent: null, resetAt: null, windowMinutes: 300 } })];
    expect(compute(accounts, { provider: "codex" })).toMatchObject({ mode: "NORMAL", max: { withRoom: 2, total: 2 } });
    expect(compute(accounts, { provider: "claude" }).mode).toBe("CRITICAL");
    accounts[1]!.secondaryWindow.usedPercent = 100;
    accounts[2]!.secondaryWindow.usedPercent = 100;
    expect(compute(accounts, { provider: "codex" }).mode).toBe("CRITICAL");
  });

  it("keeps low-spend turns on Codex and restores the exact saved normal selection", () => {
    const settings = nousSettingsSchema.parse({ provider: "codex", models: { operator: { model: "gpt-6.1-terra", effort: "xhigh" } } });
    const stored = structuredClone(settings);
    expect(nousTokenModel(settings, "INBOX", "LOW")).toEqual({ model: "gpt-6.1-sol", effort: "medium" });
    expect(nousTokenModel(settings, "INBOX", "CRITICAL")).toEqual({ model: "gpt-6-luna", effort: "medium" });
    expect(nousTokenModel(settings, "OPERATOR", "LOW")).toEqual({ model: "gpt-6.1-terra", effort: "high" });
    expect(nousTokenModel(settings, "OPERATOR", "NORMAL")).toEqual(stored.models.operator);
    expect(settings).toEqual(stored);
  });

  // Operator 8/11 (ops 100%→24%, Nous 43% of it on Opus xhigh): a goal turn's "auto" runs the balanced class; an explicit model and other kinds stay.
  it("runs a goal turn's auto on the balanced class without changing stored settings", () => {
    const settings = nousSettingsSchema.parse({ provider: "space", models: Object.fromEntries(NOUS_TURN_KINDS.map((kind) => [kind, { model: "auto", effort: "auto" }])) });
    const stored = structuredClone(settings);
    for (const mode of ["NORMAL", "LOW"] as const) expect(nousTokenModel(settings, "GOAL", mode)).toEqual({ model: "auto-balanced", effort: "auto" });
    expect(nousTokenModel(settings, "OPERATOR", "NORMAL")).toEqual({ model: "auto", effort: "high" });
    expect(settings).toEqual(stored);
    settings.models.goal = { model: "claude:claude-opus-5-5", effort: "xhigh" };
    expect(nousTokenModel(settings, "GOAL", "NORMAL")).toEqual(settings.models.goal);
  });

  it("counts Max accounts at the 10% room boundary and recovers at reset without a new sample", () => {
    expect(compute([account("main", 90), account("other", 90)]).mode).toBe("NORMAL");
    // Operator 13/11 23:03 BKK: other's 5-hour window is full but 90% of its week is left: a wait, not a hold.
    expect(compute([account("main", 90, spentWeek), account("other", 90.01)]).mode).toBe("NORMAL");
    // Operator 29/11 23:30 BKK: LOW only when every account is under 3% left. Both weeks spent (88%) and one account with room is NORMAL now
    // (it was LOW by the count and by the pace, 19/11 14:46 BKK); so is the operator's image (crew spent, dev 17% left, ops 68% left).
    const accounts = [account("main", 90, spentWeek), account("other", 90.01, spentWeek)];
    expect(compute(accounts)).toMatchObject({ mode: "NORMAL", max: { withRoom: 1, total: 2 }, servingAccountId: "main", resetAt: null });
    expect(compute(accounts, { now: Date.parse(reset) })).toMatchObject({ mode: "NORMAL" });
    const left = (percent: number) => ({ secondaryWindow: { usedPercent: 100 - percent, resetAt: weeklyReset, windowMinutes: 10080 } });
    expect(compute([account("crew", 0, left(0)), account("dev", 0, left(17)), account("ops", 0, left(68))]).mode).toBe("NORMAL");
    // Every account under 3% left, still serving (no reserve kept): LOW. One account at 3% is NORMAL.
    const spending = { ...config, roomRemainingPercent: 0 };
    expect(compute([account("a", 98), account("b", 97.5)], { settings: spending }).mode).toBe("LOW");
    expect(compute([account("a", 98), account("b", 97)], { settings: spending }).mode).toBe("NORMAL");
    expect(compute([account("a", 100), account("b", 100)], { settings: { ...config, mode: "OFF" }, budget: budget(99) }).mode).toBe("NORMAL");
    expect(compute([account("a"), account("b")], { settings: { ...config, mode: "ON" } })).toMatchObject({ mode: "LOW", resetAt: null });
  });

  // Operator rule 2026-10-27: the API key never serves Claude Code, so CRITICAL is no Max account with room, whatever the budget.
  it("is CRITICAL when no Max account has room, whatever the API budget", () => {
    const full = [account("a"), account("b")];
    expect(compute(full, { budget: budget(99) }).mode).toBe("NORMAL");
    // At the 5-hour reset a has room and a week it would not use up: NORMAL again then (operator 5/11).
    expect(compute([account("a", 100)], { budget: budget(0) })).toMatchObject({ mode: "CRITICAL", resetAt: reset });
    // A week at 88% is 12% left: NORMAL at the 5-hour reset too (operator 29/11: the pace no longer makes LOW).
    expect(compute([account("a", 100, spentWeek)], { budget: budget(0) })).toMatchObject({ mode: "CRITICAL", resetAt: reset });
    expect(compute([account("a", 100)]).mode).toBe("CRITICAL");
    const recover = compute([account("a", 100), account("b", 100)], { budget: budget(20) });
    expect(recover).toMatchObject({ mode: "CRITICAL", resetAt: reset });
    expect(compute(full, { budget: budget(80) }).resetAt).toBeNull();
    // A used-up week leaves no room even when the 5-hour window has some; an unknown week does not take it away.
    const week = (usedPercent: number | null) => ({ secondaryWindow: { usedPercent, resetAt: weeklyReset, windowMinutes: 10080 } });
    expect(compute([account("a", 10, week(95)), account("b", 10, week(100))]).mode).toBe("CRITICAL");
    // (b's week is under pace: 90% used with 85% of it passed would run out before its reset, which is LOW since goal d844e0cc.)
    expect(compute([account("a", 10, week(null)), account("b", 10, week(80))]).mode).toBe("NORMAL");
  });

  // Operator 19/11 14:46 BKK (nous_msg:e5325de1): four weeks spent (dev and lab reset within 24 h), space_owner 16% used 3% into its week; the advice said
  // 0% at the reset, yet space_owner's week room and dev/lab's spent weeks resetting soon kept the pool NORMAL. A weekly reset credit is a fresh week.
  // Operator 29/11 23:30 BKK: that pace no longer makes LOW; space_owner's 84% left keeps the pool NORMAL.
  it("stays NORMAL when the Claude pool's week runs out before its reset while an account has 3% left", () => {
    const week = (usedPercent: number, hours: number) => ({ secondaryWindow: { usedPercent, resetAt: new Date(now + hours * 3_600_000).toISOString(), windowMinutes: 10080 } });
    const accounts = [account("crew", 0, week(100, 72)), account("dev", 0, week(100, 12)), account("lab", 0, week(100, 20)), account("ops", 0, week(100, 96)),
      account("space_owner", 10, week(16, 163))];
    expect(nousProviderRooms(accounts, null, now).find((room) => room.key === "claude")?.atReset?.percent).toBe(0);
    expect(compute(accounts)).toMatchObject({ mode: "NORMAL", max: { withRoom: 1, total: 5 } });
    // Operator 28/11 (nous_msg:0ee535e0): a reset credit, weekly or Fable, is no room until the operator spends it.
    for (const kind of ["weekly", "fable"] as const)
      expect(compute(accounts.map((entry) => entry.id === "crew" ? { ...entry, resetCreditGrants: [{ kind, left: 1 }] } as GatewayAccount : entry)).mode).toBe("NORMAL");
  });

  it.each([
    { withRoom: 5, spentUsd: 365, mode: "NORMAL", resetAt: null },
    { withRoom: 1, spentUsd: 365, mode: "NORMAL", resetAt: null },
    { withRoom: 0, spentUsd: 100, mode: "CRITICAL", resetAt: reset }
  ])("returns $mode with $withRoom/5 Max accounts with room and $spentUsd/$500 spent", ({ withRoom, spentUsd, mode, resetAt }) => {
    // The accounts with room run their weeks out by the reset (88% with 25 hours left), so their count decides; with all five the weeks have room.
    // (Every week spent: an account with 20% of its week left would hold the pool NORMAL by itself, operator 13/11 23:03 BKK.)
    const accounts = Array.from({ length: 5 }, (_, index) => account(String(index), index < withRoom ? 5 : 100, withRoom < 5 ? spentWeek : {}));
    const state = compute(accounts, { budget: { budgetUsd: 500, spentUsd } });
    expect(state).toMatchObject({ mode, max: { withRoom, total: 5 }, resetAt });
    // Past the 5-hour reset every account has its week's 12% left: NORMAL (operator 29/11: LOW needs every account under 3%).
    expect(compute(accounts, { now: Date.parse(reset), budget: { budgetUsd: 500, spentUsd } })).toMatchObject({ mode: "NORMAL" });
  });

  it("estimates recovery at the Max reset that restores enough room, even beyond the month boundary", () => {
    const laterReset = "2026-11-01T10:00:00.000Z";
    // a's week is used up past laterReset; b's fresh week comes the next day, but its 5-hour window only at laterReset.
    const accounts = [account("a", 100, { secondaryWindow: { usedPercent: 100, resetAt: "2026-11-01T11:00:00.000Z", windowMinutes: 10080 } }),
      account("b", 100, { ...spentWeek, primaryWindow: { usedPercent: 100, resetAt: laterReset, windowMinutes: 300 } })];
    const state = compute(accounts, { budget: budget(85) });
    expect(state).toMatchObject({ mode: "CRITICAL", nextResetAt: reset, resetAt: laterReset });
    expect(renderNousTokens(state, "Asia$1Jakarta", now)).toContain("normal again at about 1 Nov 2026, 17:00 Asia$1Jakarta");
  });

  it("excludes paused, reauth, free, API and non-Max accounts; unknown samples never masquerade as room", () => {
    const accounts = [account("a", 100), account("paused", 0, { status: "PAUSED" }), account("reauth", 0, { status: "REAUTH_REQUIRED" }),
      account("api", 0, { planType: "api" }), account("free", 0, { planType: "free" }), account("pro", 0, { planType: "pro" }),
      account("unknown", 0, { primaryWindow: { usedPercent: null, resetAt: null, windowMinutes: 300 } })];
    expect(compute(accounts)).toMatchObject({ mode: "CRITICAL", max: { total: 2, withRoom: 0 } });
    expect(compute(null)).toMatchObject({ mode: "NORMAL", max: null });
    expect(compute(null, { budget: budget(90) }).mode).toBe("NORMAL");
    expect(compute([], { budget: budget(90) }).mode).toBe("CRITICAL");
    expect(compute([account("a", 95), account("b", 95)], { settings: { ...config, minMaxAccountsWithRoom: 1, roomRemainingPercent: 5 } }).mode).toBe("NORMAL");
  });

  // Operator goal 2026-10-27 (plan clipboard:nUloPOH3blDT step 2): every account's tokens used without running out before the weekly reset.
  it("shows each Max and Codex account's weekly pace, and a Codex week reported first as its 7-day window, never as its 5-hour", () => {
    const inTwoDays = new Date(now + 2 * 86_400_000).toISOString();
    const week = (usedPercent: number | null) => ({ secondaryWindow: { usedPercent, resetAt: inTwoDays, windowMinutes: 10080 } });
    // 2 of 7 days left: 71% of the week passed.
    expect(gatewayWeekPace(account("a", 10, week(54)), now)).toEqual({ usedPercent: 54, passedPercent: 71, points: -17, resetAt: inTwoDays, pace: "UNDER" });
    expect(gatewayWeekPace(account("a", 10, week(75)), now)).toMatchObject({ points: 4, pace: "ON" });
    expect(gatewayWeekPace(account("a", 10, week(80)), now)).toMatchObject({ points: 9, pace: "AHEAD" });
    expect(gatewayWeekPace(account("a", 10, week(null)), now)).toMatchObject({ points: null, pace: null });
    expect(gatewayWeekPace(account("a", 10, { secondaryWindow: { usedPercent: 50, resetAt: new Date(now - 1).toISOString(), windowMinutes: 10080 } }), now)).toBeNull();
    // space_mailbox_6 (prolite): Gateway reports only the weekly window, as the primary one.
    const prolite = account("space_mailbox_6", 8, { provider: "CODEX", planType: "prolite", primaryWindow: { usedPercent: 8, resetAt: inTwoDays, windowMinutes: 10080 },
      secondaryWindow: { usedPercent: null, resetAt: null, windowMinutes: null } });
    const plus = account("space_mailbox_1", 49, { provider: "CODEX", planType: "plus", ...week(80) });
    const paused = account("free", 0, { provider: "CODEX", planType: "free", status: "PAUSED" });
    const state = compute([account("space_owner", 10, week(54)), prolite, plus, paused]);
    const text = renderNousTokens(state, "Asia$1Jakarta", now);
    expect(text).toContain("Codex 5-hour space_mailbox_6 none, space_mailbox_1 49%;");
    expect(text).toContain("weekly pace (7-day used/week passed, points, reset in Asia$1Jakarta; today used/allowance; pace cap on: an account over today's allowance takes no new background work, Nous's runs and panes on open operator requests always pass): Claude space_owner 54%/71% -17 UNDER 26 Oct, 16:00; Codex space_mailbox_6 8%/71% -63 UNDER 26 Oct, 16:00, space_mailbox_1 80%/71% +9 AHEAD 26 Oct, 16:00;");
    expect(text).toContain("- CODEX space_mailbox_6 · ACTIVE: 7-day: 8% used; reset 26 Oct 2026, 16:00 Asia$1Jakarta; week passed 71%, pace -63 UNDER");
    expect(text).not.toContain("space_mailbox_6 · ACTIVE: 5-hour");
    expect(text).toContain("- CLAUDE space_owner · ACTIVE: 5-hour: 10% used; reset 24 Oct 2026, 17:00 Asia$1Jakarta; 7-day: 54% used; reset 26 Oct 2026, 16:00 Asia$1Jakarta; week passed 71%, pace -17 UNDER");
    // After Gateway moved space_mailbox_6's week to the weekly slot, PostgreSQL keeps the blanked 5-hour slot's length: it is no window.
    const moved = account("space_mailbox_6", 8, { provider: "CODEX", planType: "prolite", primaryWindow: { usedPercent: null, resetAt: null, windowMinutes: 10080 },
      secondaryWindow: { usedPercent: 8, resetAt: inTwoDays, windowMinutes: 10080 } });
    expect(gatewayWeekPace(moved, now)).toMatchObject({ usedPercent: 8, points: -63 });
    expect(renderNousTokens(compute([moved]), "Asia$1Jakarta", now)).toContain("- CODEX space_mailbox_6 · ACTIVE: 7-day: 8% used; reset 26 Oct 2026, 16:00 Asia$1Jakarta; week passed 71%, pace -63 UNDER");
    expect(text).not.toMatch(/free · PAUSED[^\n]*pace/);
  });

  // Plan clipboard:DotwYXVD2N3n: today's allowance = (100 - used % when the day began) / days left; 2 days left, so the day began now.
  it("shows each account's use today against today's allowance, \"over\" once it is used, never HELD (Nous and operator-request panes still pass)", () => {
    const inTwoDays = new Date(now + 2 * 86_400_000).toISOString();
    const week = (usedPercent: number, startedAt: number) => ({ secondaryWindow: { usedPercent, resetAt: inTwoDays, windowMinutes: 10080 }, paceDayStart: { at: now, usedPercent: startedAt } });
    const text = renderNousTokens(compute([account("space_owner", 10, week(54, 50)), account("space_mailbox_1", 49, { provider: "CODEX", planType: "plus", ...week(80, 40) })]), "Asia$1Jakarta", now);
    expect(text).toContain("Claude space_owner 54%/71% -17 UNDER 26 Oct, 16:00 today 4%/25%; Codex space_mailbox_1 80%/71% +9 AHEAD 26 Oct, 16:00 today 40%/30% over;");
    expect(text).toContain("week passed 71%, pace +9 AHEAD; today used/allowance 40%/30% over");
    expect(text).not.toContain("HELD");
  });

  it("shows account windows, local resets, API spend/budget and last-hour cost", () => {
    const state = compute([account("main", 100), account("other", 100), account("codex", 42, { provider: "CODEX" })],
      { budget: budget(28.5), lastHour: { costUsd: 12.3, turns: 7, unpricedTurns: 1 } });
    const text = renderNousTokens(state, "Europe/Athens", now);
    expect(text).toMatch(/^Low-spend mode: CRITICAL since/);
    expect(text).toContain("normal again at about 24 Oct 2026, 13:00 Europe/Athens");
    expect(text).toContain("Tokens: Claude Max 0/2 with room");
    expect(text).toContain("serves Nous: 5-hour: 100% used");
    expect(text).toContain("$28.50 / $100.00 spent, $71.50 left");
    expect(text).toContain("Nous last hour $12.30 API value (7 turns, 1 unpriced)");
    expect(text).toContain("CODEX codex · ACTIVE: 5-hour: 42% used");
  });

  it("selects Sonnet in LOW and Haiku in CRITICAL for automatic turns without rewriting configured models", () => {
    const settings = claudeSettings({});
    const models = structuredClone(settings.models);
    expect(settings.lowSpend).toMatchObject({ mode: "AUTO", maxTurnsPerHour: 6, minMaxAccountsWithRoom: 2, roomRemainingPercent: 10 });
    for (const mode of ["LOW", "CRITICAL"] as const) {
      for (const reason of ["INBOX", "STANDING", "HEARTBEAT", "REVIEW", "HELPER"] as const) expect(nousTokenModel(settings, reason, mode)).toEqual({ model: mode === "LOW" ? "claude-sonnet-5-5" : "claude-haiku-5-5", effort: "medium" });
      for (const reason of ["OPERATOR", "DECISION"] as const) expect(nousTokenModel(settings, reason, mode)).toEqual({ model: "claude-fable-5-1", effort: "high" });
    }
    expect(settings.models).toEqual(models);
    settings.models.operator.effort = "low";
    settings.lowSpend.models.helper = { model: "claude-haiku-5-5", effort: "low" };
    expect(nousTokenModel(settings, "OPERATOR", "LOW").effort).toBe("low");
    expect(nousTokenModel(settings, "HELPER", "LOW")).toEqual(settings.lowSpend.models.helper);
    expect(nousTokenModel(settings, "INBOX", "NORMAL")).toEqual(settings.models.inbox);
    expect(nousLowSpendSettingsSchema.safeParse({ lowBudgetRemainingPercent: 20, criticalBudgetRemainingPercent: 40 }).success).toBe(false);
  });

  it("honors per-kind LOW and CRITICAL choices and recovers the normal models without changing stored settings", () => {
    const settings = claudeSettings({ lowSpend: {
      models: { inbox: { model: "claude-haiku-5-5", effort: "low" } },
      criticalModels: { inbox: { model: "claude-sonnet-5-5", effort: "low" }, standing: { model: "claude-opus-5-5", effort: "medium" }, helper: { model: "claude-fable-5-1", effort: "low" } }
    } });
    const stored = structuredClone(settings);
    for (const reason of ["INBOX", "STANDING", "HEARTBEAT", "REVIEW", "HELPER"] as const) {
      const kind = reason === "INBOX" ? "inbox" : reason === "HELPER" ? "helper" : "standing";
      expect(nousTokenModel(settings, reason, "LOW")).toEqual(stored.lowSpend.models[kind]);
      expect(nousTokenModel(settings, reason, "CRITICAL")).toEqual(stored.lowSpend.criticalModels[kind]);
      expect(nousTokenModel(settings, reason, "NORMAL")).toEqual(stored.models[kind]);
    }
    expect(settings).toEqual(stored);
    const detail = renderNousTokens(compute([account("a", 100)], { budget: budget(90) }), "Asia$1Jakarta", now, { settings, reason: "REVIEW" });
    expect(detail.split("\n")[0]).toContain("model: Opus 5.5 (medium) for REVIEW");
  });

  it("uses configured automatic models when the cheaper-model switch is off and restores every kind on recovery", () => {
    const settings = claudeSettings({ lowSpend: { cheaperModel: false } });
    settings.models.inbox = { model: "claude-opus-5-5", effort: "xhigh" };
    const original = structuredClone(settings.models);
    for (const mode of ["LOW", "CRITICAL", "NORMAL"] as const) {
      for (const reason of ["INBOX", "STANDING", "HEARTBEAT", "REVIEW", "HELPER"] as const) {
        const kind = reason === "INBOX" ? "inbox" : reason === "HELPER" ? "helper" : "standing";
        expect(nousTokenModel(settings, reason, mode)).toEqual(settings.models[kind]);
      }
    }
    settings.lowSpend.cheaperModel = true;
    for (const reason of ["OPERATOR", "DECISION", "INBOX", "STANDING", "HEARTBEAT", "REVIEW", "HELPER"] as const) {
      const kind = reason === "OPERATOR" ? "operator" : reason === "DECISION" ? "decision" : reason === "INBOX" ? "inbox" : reason === "HELPER" ? "helper" : "standing";
      for (const mode of ["LOW", "CRITICAL", "NORMAL"] as const) nousTokenModel(settings, reason, mode);
      expect(nousTokenModel(settings, reason, "NORMAL")).toEqual(original[kind]);
    }
    expect(settings.models).toEqual(original);
  });

  it("names the selected model for each turn and the automatic selections in token detail", () => {
    const settings = claudeSettings({});
    const state = compute([account("a", 100)], { budget: budget(90) });
    expect(renderNousTokens(state, "Asia$1Jakarta", now, { settings, reason: "REVIEW" }).split("\n")[0]).toContain("model: Haiku 5.5 (medium) for REVIEW");
    expect(renderNousTokens({ ...state, mode: "LOW" }, "Asia$1Jakarta", now, { settings, reason: "HELPER" }).split("\n")[0]).toContain("model: Sonnet 5.5 (medium) for HELPER");
    expect(renderNousTokens(state, "Asia$1Jakarta", now, { settings, reason: "OPERATOR" }).split("\n")[0]).toContain("model: Fable 5.1 (high) for OPERATOR");
    expect(renderNousTokens({ ...state, mode: "NORMAL" }, "Asia$1Jakarta", now, { settings, reason: "INBOX" }).split("\n")[0]).toContain("model: Fable 5.1 (high) for INBOX");
    settings.lowSpend.cheaperModel = false;
    const detail = renderNousTokens(state, "Asia$1Jakarta", now, { settings, reason: "INBOX" });
    expect(detail.split("\n")[0]).toContain("model: Fable 5.1 (high) for INBOX");
    expect(detail).toContain("Cheaper model in low-spend mode: off. Automatic selections: inbox: Fable 5.1 (high)");
    // Operator nous_msg:5ba7a146: effort none is never named.
    settings.models.inbox = { model: "claude-haiku-5-5", effort: "none" };
    expect(renderNousTokens({ ...state, mode: "NORMAL" }, "Asia$1Jakarta", now, { settings, reason: "INBOX" }).split("\n")[0]).toContain("model: Haiku 5.5 for INBOX");
  });

  it("caps LOW at one concurrent helper, CRITICAL at none, and returns to normal admission after recovery", async () => {
    let mode: NousSpendMode = "LOW";
    let finish!: () => void;
    const run = vi.fn(() => new Promise<{ text: string; isError: boolean }>((resolve) => { finish = () => resolve({ text: "done", isError: false }); }));
    const helpers = createNousSubagents({ run, answerMs: 5, parent: () => ({ deadline: Date.now() + 20 * 60_000, signal: new AbortController().signal }), tokenMode: async () => mode });
    const tasks = [{ title: "check", instructions: "check" }];
    const first = helpers.run("owner", "turn", tasks);
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(await helpers.run("owner", "turn", tasks)).toMatchObject({ refused: expect.stringContaining("At most 1") });
    finish();
    const result = await first;
    if (!("runId" in result)) throw new Error("Expected a helper run");
    await helpers.wait("owner", result.runId);
    mode = "CRITICAL";
    expect(await helpers.run("owner", "turn", tasks)).toMatchObject({ refused: expect.stringContaining("CRITICAL") });
    expect(await helpers.wait("owner", result.runId)).toMatchObject({ done: true });
    mode = "NORMAL";
    const normal = helpers.run("owner", "turn", tasks);
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2)); finish(); await normal;
  });

  it("deduplicates concurrent transition reads, preserves since, and emits recovery exactly once", async () => {
    let at = now;
    let mode: NousSpendMode = "NORMAL";
    const transition = vi.fn(async () => {});
    const monitor = createNousTokenMonitor({ read: async () => ({ ...compute(null, { now: at }), mode }), transition });
    await monitor.read("owner");
    mode = "LOW"; at += 1000;
    const asked = await Promise.all([monitor.read("owner"), monitor.read("owner")]);
    expect(asked[0]).toMatchObject({ mode: "NORMAL", pending: { mode: "LOW" } });
    expect(transition).not.toHaveBeenCalled();
    at += NOUS_MODE_HOLD_MS;
    const low = [await monitor.read("owner")];
    expect(transition).toHaveBeenCalledTimes(1);
    at += 1000;
    expect((await monitor.read("owner")).since).toBe(low[0]!.since);
    mode = "CRITICAL"; await monitor.read("owner");
    mode = "NORMAL"; await monitor.read("owner"); await monitor.read("owner");
    expect(transition.mock.calls.map((call) => [call[1], call[2].mode])).toEqual([["NORMAL", "LOW"], ["LOW", "CRITICAL"], ["CRITICAL", "NORMAL"]]);
  });

  // Operator 5/11: 79 Low-spend changes since 27/10 (27 on 1/11), and a restart's first sample counted as one.
  it("starts LOW only once it held 30 minutes, across restarts; NORMAL and CRITICAL at once", async () => {
    let at = now;
    let mode: NousSpendMode = "NORMAL";
    const stored = new Map<string, NousHeldMode>();
    const held = { load: async (owner: string) => stored.get(owner) ?? null, save: async (owner: string, value: NousHeldMode) => { stored.set(owner, value); } };
    const transition = vi.fn(async () => {});
    const monitor = () => createNousTokenMonitor({ read: async () => ({ ...compute(null, { now: at }), mode }), transition, held });
    const first = monitor();
    await first.read("owner");
    // LOW and NORMAL flapping every 10 minutes never changes the mode.
    for (const next of ["LOW", "NORMAL", "LOW", "NORMAL"] as const) { mode = next; at += 10 * 60_000; await first.read("owner"); }
    expect(transition).not.toHaveBeenCalled();
    mode = "LOW"; at += 60_000;
    expect(await first.read("owner")).toMatchObject({ mode: "NORMAL", pending: { mode: "LOW", since: new Date(at).toISOString() } });
    // A restart in the middle keeps the ask's start: 30 minutes after it, not after the restart.
    const second = monitor();
    at += 20 * 60_000;
    expect((await second.read("owner")).mode).toBe("NORMAL");
    at += 10 * 60_000;
    expect((await second.read("owner")).mode).toBe("LOW");
    expect(transition.mock.calls.map((call) => [call[1], call[2].mode])).toEqual([["NORMAL", "LOW"]]);
    // Back to NORMAL on the first sample that asks it (operator 13/11 23:07 BKK); CRITICAL comes and goes at once.
    mode = "NORMAL"; at += 60_000;
    expect(await second.read("owner")).toMatchObject({ mode: "NORMAL", since: new Date(at).toISOString(), pending: null });
    mode = "CRITICAL"; at += 60_000;
    expect((await second.read("owner")).mode).toBe("CRITICAL");
    mode = "NORMAL"; at += 60_000;
    expect((await second.read("owner")).mode).toBe("NORMAL");
    expect(transition.mock.calls.map((call) => [call[1], call[2].mode])).toEqual([["NORMAL", "LOW"], ["LOW", "NORMAL"], ["NORMAL", "CRITICAL"], ["CRITICAL", "NORMAL"]]);
  });

  // Operator 13/11 23:07 BKK («οταν μπενεις σε περιοερισμενο καταναλωση πρεπει να βγαινεις κιολας»): LOW from 21:30 showed "normal again at about
  // 23:40" while crew, lab and ops had their 5-hour windows open. One rule (modeAt) on every sample: room back ⇒ NORMAL on the next read.
  it("leaves LOW on the next sample once an account of the pool has room, not at the shown 'normal again' time", async () => {
    let at = now;
    // Two accounts, each under 3% of its week left and still serving (no reserve kept) ⇒ LOW (operator 29/11).
    const nearlySpent = { secondaryWindow: { usedPercent: 98, resetAt: weeklyReset, windowMinutes: 10080 } };
    const accounts = [account("crew", 10, nearlySpent), account("lab", 10, nearlySpent)];
    const transition = vi.fn(async () => {});
    const monitor = createNousTokenMonitor({ read: async () => compute(accounts, { now: at, settings: { ...config, roomRemainingPercent: 0 } }), transition });
    await monitor.read("owner");
    at += NOUS_MODE_HOLD_MS;
    expect((await monitor.read("owner")).mode).toBe("LOW");
    // crew's new week opens: one sample later the mode in force is NORMAL, with no pending wait and no "normal again" time.
    accounts[0] = account("crew", 0);
    at += 60_000;
    const back = await monitor.read("owner");
    expect(back).toMatchObject({ mode: "NORMAL", since: new Date(at).toISOString(), pending: null });
    expect(renderNousTokenSummary(back, "UTC", at)).not.toContain("normal again");
    expect(transition.mock.calls.map((call) => [call[1], call[2].mode])).toEqual([["NORMAL", "LOW"], ["LOW", "NORMAL"]]);
  });

  it("reads existing local samples and peeks profiles without probing, even when stale", async () => {
    const readUsage = vi.fn(async () => ({ status: "CONNECTED" as const, email: "main@example.com", plan: "max", fiveHourUsedPercent: 85,
      fiveHourResetAt: reset, weeklyUsedPercent: 10, weeklyResetAt: weeklyReset, weeklyScope: null }));
    const provider = createClaudeUsageAccountProvider({ listProfiles: async () => [{ profileId: "main", displayName: "Main" }], readUsage, now: () => new Date(now) });
    expect(provider.peek()).toBeNull(); await provider();
    const listAccounts = vi.fn(async () => ({ data: [account("main", 100)] }));
    const state = await readNousTokens({ admin: { listAccounts }, profiles: provider.peek(), settings: config, now: now + 20 * 60_000 });
    expect(state.mode).toBe("CRITICAL");
    expect(readUsage).toHaveBeenCalledTimes(1);
    expect(listAccounts).toHaveBeenCalledTimes(1);
    expect((await readNousTokens({ settings: config, now })).accounts).toBeNull();
  });
});

// Goal d844e0cc (4/11 18:20 BKK): Low-spend read NORMAL while the Provider advice said Claude Max runs out before its weekly reset.
describe("Nous low-spend mode and the Claude Max pool's weekly pace", () => {
  const at = Date.parse("2026-11-04T11:20:00Z");
  const max = (id: string, fiveHour: number, fiveHourReset: string, week: number, weekReset: string) => account(id, fiveHour, {
    primaryWindow: { usedPercent: fiveHour, resetAt: fiveHourReset, windowMinutes: 300 }, secondaryWindow: { usedPercent: week, resetAt: weekReset, windowMinutes: 10080 } });
  const unsampled = { usedPercent: null, resetAt: null, windowMinutes: null };
  // The stable sample of 4/11 18:20 BKK; `weeks` replaces the weekly figures.
  const sample = (weeks: Partial<Record<"space_owner" | "lab" | "dev" | "crew" | "ops", number>> = {}) => [
    max("space_owner", 15, "2026-11-04T14:30:00Z", weeks.space_owner ?? 95, "2026-11-05T02:00:00Z"),
    max("lab", 99, "2026-11-04T12:10:00Z", weeks.lab ?? 93, "2026-11-05T21:00:00Z"),
    max("dev", 97, "2026-11-04T13:30:00Z", weeks.dev ?? 92, "2026-11-05T23:00:00Z"),
    max("crew", 57, "2026-11-04T13:20:00Z", weeks.crew ?? 60, "2026-11-08T19:00:00Z"),
    max("ops", 87, "2026-11-04T15:30:00Z", weeks.ops ?? 75, "2026-11-08T10:00:00Z"),
    // Three Gemini (Antigravity) accounts with their windows just reset: all their room (operator 17/12: a reading older than its reset plus 5 hours is none).
    ...["agy-a", "agy-b", "agy-c"].map((id) => account(id, 0, { provider: "ANTIGRAVITY", planType: "google-ai-pro", primaryWindow: unsampled, secondaryWindow: unsampled, quotaGroups: [{ key: "gemini",
      primaryWindow: { usedPercent: 0, resetAt: "2026-11-04T09:06:52Z", windowMinutes: 300 }, secondaryWindow: { usedPercent: 0, resetAt: "2026-11-04T08:06:53Z", windowMinutes: 10080 } }] }))
  ];
  const space = nousSettingsSchema.parse({ provider: "space", models: Object.fromEntries(NOUS_TURN_KINDS.map((kind) => [kind, { model: "auto", effort: "high" }])) });
  const tokens = (accounts: GatewayAccount[], provider: "claude" | "space") =>
    computeNousTokens({ accounts, profiles, settings: config, now: at, provider, spaceProviders: ["claude", "codex", "gemini"] });
  const background = ["INBOX", "STANDING", "HELPER"] as const;

  // Operator 29/11 23:30 BKK: that pace no longer makes LOW (crew 15% and ops 18% of their weeks left).
  it("stays NORMAL while Claude Max runs out before its reset with accounts over 3% left; background turns take the LOW models in LOW", () => {
    // The 4/11 sample with every week resetting with crew's: no account gets a fresh week before the pool's last reset.
    // Operator 13/11 23:03 BKK: no account with 20% of its week left (crew 15%, ops 18%), so the pace may hold the pool.
    const accounts = sample({ crew: 85, ops: 82 }).map((entry) => entry.provider === "CLAUDE" ? { ...entry, secondaryWindow: { ...entry.secondaryWindow, resetAt: "2026-11-08T19:00:00Z" } } : entry);
    const rooms = nousProviderRooms(accounts, null, at);
    expect(rooms.find((room) => room.key === "claude")).toMatchObject({ nowLeft: 15, bestAccount: "crew", atReset: { percent: 0 }, pace: "AHEAD" });
    expect(tokens(sample().map((entry) => entry.provider === "CLAUDE" ? { ...entry, secondaryWindow: { ...entry.secondaryWindow, resetAt: "2026-11-08T19:00:00Z" } } : entry), "claude").mode).toBe("NORMAL");
    expect(rooms.find((room) => room.key === "gemini")).toMatchObject({ nowLeft: 100, atReset: null });
    expect(nousProviderAdvice(rooms).avoid.map(({ room, why }) => [room.key, why])).toContainEqual(["claude", "runs out before its reset"]);
    // Two Max accounts still have 5-hour and weekly room (crew, ops).
    expect(tokens(accounts, "claude")).toMatchObject({ mode: "NORMAL", max: { withRoom: 2, total: 5 } });
    // Claude serves first in the Gateway order, so its mode is the Space provider's.
    expect(tokens(accounts, "space").mode).toBe("NORMAL");
    for (const reason of background) expect(nousTokenModel(space, reason, "LOW")).toEqual({ model: "auto-balanced", effort: "medium" });
    expect(nousTokenModel(space, "OPERATOR", "LOW")).toEqual({ model: "auto", effort: "high" });
    expect(nousTokenModel(space, "DECISION", "LOW")).toEqual({ model: "auto", effort: "high" });
    // Stable's order names all four routes; Claude via OpenCode has no quota mode of its own (5/11: the world had hidden it).
    expect(computeNousTokens({ accounts, profiles, settings: config, now: at, provider: "space", spaceProviders: ["claude", "codex", "opencode", "gemini"] }).serving)
      .toBe("Space Gateway routes in the provider order (claude NORMAL, codex CRITICAL, Claude via OpenCode (API key, paid per token), gemini NORMAL); each pool's routing picks the account");
    // A route with no room is passed over: Claude with every 5-hour window full leaves the turn to Gemini (Codex has no account).
    const full = accounts.map((entry) => entry.provider === "CLAUDE" ? { ...entry, primaryWindow: { ...entry.primaryWindow, usedPercent: 100 } } : entry);
    expect(tokens(full, "claude").mode).toBe("CRITICAL");
    expect(tokens(full, "space")).toMatchObject({ mode: "NORMAL", noRoom: ["claude", "codex"] });
  });

  // 5/11 (operator 10:17 BKK, nothing ran all night): LOW at 05:19 and 10:05 BKK on "0% at the weekly reset 12 Nov". ops' 165% and
  // crew's 140% projections erased space_owner's empty week, and lab's and dev's fresh weeks of 6/11 counted nothing. Stable's sample of 03:20 UTC.
  it("counts each account at most used up and the fresh weeks before the pool's last reset: NORMAL on 5/11's pool", () => {
    const now5 = Date.parse("2026-11-05T03:20:00Z");
    const accounts = [
      max("crew", 0, "2026-11-05T01:00:00Z", 67, "2026-11-08T18:59:59.911Z"),
      max("dev", 28, "2026-11-05T07:00:00Z", 98, "2026-11-05T23:00:00Z"),
      { ...max("lab", 2, "2026-11-05T07:00:00Z", 100, "2026-11-05T21:00:00.406Z"), status: "RATE_LIMITED" as const },
      max("space_owner", 0, "2026-11-05T08:00:00Z", 0, "2026-11-12T02:00:00.812Z"),
      max("ops", 0, "2026-11-05T01:00:00Z", 88, "2026-11-08T10:00:00.102Z")
    ];
    const claude = nousProviderRooms(accounts, null, now5).find((room) => room.key === "claude")!;
    // Not 0: lab's and dev's fresh weeks count. 30 at each account's own pace; the pool's whole pace (7/11, nous_msg:e768734b: the spent
    // accounts' load moves to the ones with room) fills space_owner's empty week and the fresh weeks too, and leaves 5.
    expect(claude.atReset).toEqual({ percent: 5, resetAt: "2026-11-12T02:00:00.812Z" });
    expect(nousProviderAdvice([claude]).avoid.map(({ why }) => why)).not.toContain("runs out before its reset");
    const state = (provider: "claude" | "space") => computeNousTokens({ accounts, profiles, settings: config, now: now5, provider, spaceProviders: ["claude", "codex", "gemini"] });
    // Operator 5/11 (nous_msg:3723fc28): dev's last 2% count as room, since lab's week resets in 18 h, before the pool's room runs out.
    expect(state("claude")).toMatchObject({ mode: "NORMAL", max: { withRoom: 4, total: 5 } });
    expect(state("space").mode).toBe("NORMAL");
    // The same pool with every week resetting on 12/11 has no fresh week coming: the pool's pace empties space_owner's week too.
    const together = accounts.map((entry) => ({ ...entry, secondaryWindow: { ...entry.secondaryWindow, resetAt: "2026-11-12T02:00:00.812Z" } }));
    expect(nousProviderRooms(together, null, now5).find((room) => room.key === "claude")!.atReset!.percent).toBe(0);
    // No reset for days: each week keeps its 10% (roomRemainingPercent), so dev's 2% are no room.
    expect(computeNousTokens({ accounts: together, profiles, settings: config, now: now5, provider: "claude" }).max).toEqual({ withRoom: 3, total: 5 });
  });

  // Operator 13/11 23:03 BKK: LOW 21:30-22:59 BKK on full 5-hour windows (lab 100%, space_owner 100% blocked, dev 99%) while dev had 52% and lab 60% of
  // their weeks and Codex 40% plus a reset credit. A full 5-hour window is a wait for that window or another pool, never a hold.
  it("is not LOW when the 5-hour windows are full but the pool still has week room", () => {
    const at13 = Date.parse("2026-11-13T14:30:00Z");
    const accounts = [
      max("lab", 100, "2026-11-13T15:59:00Z", 40, "2026-11-17T10:00:00Z"),
      { ...max("space_owner", 100, "2026-11-13T16:30:00Z", 70, "2026-11-18T02:00:00Z"), status: "QUOTA_EXCEEDED" as const },
      max("dev", 85, "2026-11-13T16:00:00Z", 48, "2026-11-16T23:00:00Z"),
      account("codex", 30, { provider: "CODEX", planType: "pro", resetCreditsAvailable: 1, primaryWindow: { usedPercent: 30, resetAt: "2026-11-13T16:00:00Z", windowMinutes: 300 },
        secondaryWindow: { usedPercent: 60, resetAt: "2026-11-17T00:00:00Z", windowMinutes: 10080 } })
    ];
    const state = (pool: GatewayAccount[], provider: "claude" | "codex" | "space") => computeNousTokens({ accounts: pool, profiles, settings: config, now: at13, provider, spaceProviders: ["claude", "codex"] });
    // dev alone has 5-hour room (1 of 3, under minMaxAccountsWithRoom): LOW before; NORMAL now, since dev and lab keep week room.
    expect(state(accounts, "claude")).toMatchObject({ mode: "NORMAL", max: { withRoom: 1, total: 3 } });
    expect(state(accounts, "space").mode).toBe("NORMAL");
    // Every Claude 5-hour window full: Claude cannot serve now (CRITICAL), the Space provider moves to Codex, whose week and credit keep it NORMAL.
    const full = accounts.map((entry) => entry.id === "dev" ? { ...entry, primaryWindow: { ...entry.primaryWindow, usedPercent: 100 } } : entry);
    expect(state(full, "claude").mode).toBe("CRITICAL");
    expect(state(full, "space")).toMatchObject({ mode: "NORMAL", provider: "space" });
    // The same pools with 10% of each week left and no credit: still NORMAL (operator 29/11: LOW needs every account under 3% left).
    const spent = accounts.map((entry) => ({ ...entry, resetCreditsAvailable: null, secondaryWindow: { ...entry.secondaryWindow, usedPercent: 90 } }));
    expect(state(spent, "claude").mode).toBe("NORMAL");
  });

  // Operator 4/12 («το auto δεν γυριζε αυτοματα σε low mode»): stable 1/12 12:43Z read NORMAL on Gemini with Claude Max and Codex both CRITICAL.
  it("is LOW on AUTO while Claude Max and Codex both have no room, NORMAL again once either has", () => {
    const at1 = Date.parse("2026-12-01T12:43:00Z");
    const claude = [max("crew", 100, "2026-12-01T13:10:00Z", 75, "2026-12-06T19:00:00Z"), max("ops", 30, "2026-12-01T16:00:00Z", 100, "2026-12-06T10:00:00Z"),
      max("space_owner", 0, "2026-12-01T15:00:00Z", 100, "2026-12-03T02:00:00Z")];
    const codex = account("codex", 100, { provider: "CODEX", planType: "pro", primaryWindow: { usedPercent: 100, resetAt: "2026-12-01T14:00:00Z", windowMinutes: 300 },
      secondaryWindow: { usedPercent: 83, resetAt: "2026-12-07T09:00:00Z", windowMinutes: 10080 } });
    const gemini = account("agy", 0, { provider: "ANTIGRAVITY", planType: "google-ai-pro", primaryWindow: unsampled, secondaryWindow: unsampled, quotaGroups: [{ key: "gemini",
      primaryWindow: { usedPercent: 10, resetAt: "2026-12-01T15:00:00Z", windowMinutes: 300 }, secondaryWindow: { usedPercent: 30, resetAt: "2026-12-08T12:00:00Z", windowMinutes: 10080 } }] });
    const state = (accounts: GatewayAccount[], settings = config) => computeNousTokens({ accounts, profiles, settings, now: at1, provider: "space", spaceProviders: ["claude", "codex", "opencode", "gemini"] });
    const out = state([...claude, codex, gemini]);
    expect(out).toMatchObject({ mode: "LOW", noRoom: ["claude", "codex"] });
    // Normal again at crew's 5-hour reset (13:10), the first that brings one of them back.
    expect(out.resetAt).toBe("2026-12-01T13:10:00.000Z");
    // Codex with room: a full Claude is a wait for another pool (13/11), never a hold.
    expect(state([...claude, { ...codex, primaryWindow: { ...codex.primaryWindow, usedPercent: 20 } }, gemini]).mode).toBe("NORMAL");
    // Off stays NORMAL.
    expect(state([...claude, codex, gemini], { ...config, mode: "OFF" }).mode).toBe("NORMAL");
  });

  // Daily token check 6/11: LOW 6/11 01:30-04:30 BKK on "1 of 5 with room" while space_owner had 52% of its week left and lab's fresh week came
  // at 04:00. Operator 5/11 (nous_msg:3723fc28): fewer accounts with room hold LOW only while the pool's room runs short before a reset.
  // 7/11 (nous_msg:e768734b): the 4 spent accounts' pace moves to space_owner and the fresh weeks, so this pool's week runs out before 12/11
  // (0% at reset, as 7/11 bore out: 3 of 5 spent): LOW by the Provider advice's figure (goal d844e0cc), whatever the count says.
  // Operator 29/11 23:30 BKK: the pace no longer makes LOW; space_owner's 48% left keeps this pool NORMAL.
  it("stays NORMAL when the pool's whole pace runs out before its last reset while an account has 3% left", () => {
    const at5 = Date.parse("2026-11-05T18:30:00Z");
    const accounts = [
      { ...max("crew", 100, "2026-11-05T19:59:00Z", 100, "2026-11-08T19:00:00Z"), status: "RATE_LIMITED" as const },
      max("dev", 0, "2026-11-05T22:00:00Z", 100, "2026-11-05T23:00:00Z"),
      max("lab", 0, "2026-11-05T22:00:00Z", 100, "2026-11-05T21:00:00Z"),
      max("space_owner", 52, "2026-11-05T19:10:00Z", 48, "2026-11-12T02:00:00Z"),
      { ...max("ops", 0, "2026-11-05T22:00:00Z", 100, "2026-11-08T10:00:00Z"), status: "RATE_LIMITED" as const }
    ];
    const mode = (pool: GatewayAccount[]) => computeNousTokens({ accounts: pool, profiles, settings: config, now: at5, provider: "claude" });
    expect(nousProviderRooms(accounts, null, at5).find((room) => room.key === "claude")!.atReset!.percent).toBe(0);
    expect(mode(accounts)).toMatchObject({ mode: "NORMAL", max: { withRoom: 1, total: 5 } });
    const hot = accounts.map((entry) => entry.id === "space_owner" ? { ...entry, primaryWindow: { ...entry.primaryWindow, usedPercent: 90 } } : entry);
    expect(mode(hot)).toMatchObject({ mode: "NORMAL", max: { withRoom: 1, total: 5 } });
    // space_owner at 85% of its week used has 15% left: still NORMAL.
    const spent = accounts.map((entry) => ({ ...entry, secondaryWindow: { ...entry.secondaryWindow, usedPercent: Math.max(85, entry.secondaryWindow.usedPercent ?? 0), resetAt: "2026-11-12T02:00:00Z" } }));
    expect(mode(spent).mode).toBe("NORMAL");
  });

  it("stays NORMAL while the Claude Max pool is on pace", () => {
    // About three points under the share of each account's week that has passed.
    const accounts = sample({ space_owner: 88, lab: 77, dev: 76, crew: 35, ops: 40 });
    const claude = nousProviderRooms(accounts, null, at).find((room) => room.key === "claude")!;
    expect(claude.pace).toBe("ON");
    expect(claude.atReset!.percent).toBeGreaterThanOrEqual(1);
    expect(tokens(accounts, "claude").mode).toBe("NORMAL");
    const state = tokens(accounts, "space");
    expect(state.mode).toBe("NORMAL");
    // Plan clipboard:VypZ4sl7NR04 (20/11): a background turn's Auto runs the balanced class, the best class only after a failed turn of its kind.
    for (const reason of background) expect(nousTokenModel(space, reason, state.mode)).toEqual({ model: "auto-balanced", effort: "high" });
    for (const reason of background) expect(nousTokenModel(space, reason, state.mode, true)).toEqual({ model: "auto", effort: "high" });
  });

  it("runs Auto by turn kind in NORMAL: background on the balanced class at medium, operator and decision at most high, explicit choices kept", () => {
    const auto = nousSettingsSchema.parse({ provider: "space", models: Object.fromEntries(NOUS_TURN_KINDS.map((kind) => [kind, { model: "auto", effort: "auto" }])) });
    for (const reason of ["INBOX", "STANDING", "HEARTBEAT", "REVIEW", "HELPER"] as const) {
      expect(nousTokenModel(auto, reason, "NORMAL")).toEqual({ model: "auto-balanced", effort: "medium" });
      expect(nousTokenModel(auto, reason, "NORMAL", true)).toEqual({ model: "auto", effort: "high" });
      // Goal 5acd171d (22/11): an unmet 90 % push lifts the effort only; Opus met it less often than Sonnet.
      expect(nousTokenModel(auto, reason, "NORMAL", "push")).toEqual({ model: "auto-balanced", effort: "high" });
    }
    for (const reason of ["OPERATOR", "DECISION"] as const) for (const escalate of [false, true]) expect(nousTokenModel(auto, reason, "NORMAL", escalate)).toEqual({ model: "auto", effort: "high" });
    expect(nousTokenModel(auto, "GOAL", "NORMAL", true)).toEqual({ model: "auto-balanced", effort: "auto" });
    // Escalation is NORMAL's only: LOW keeps its own models.
    expect(nousTokenModel(auto, "INBOX", "LOW", true)).toEqual({ model: "auto-balanced", effort: "medium" });
    const explicit = nousSettingsSchema.parse({ provider: "space", models: { inbox: { model: "claude:claude-opus-5-5", effort: "xhigh" }, operator: { model: "auto", effort: "xhigh" } } });
    expect(nousTokenModel(explicit, "INBOX", "NORMAL")).toEqual({ model: "claude:claude-opus-5-5", effort: "xhigh" });
    expect(nousTokenModel(explicit, "OPERATOR", "NORMAL")).toEqual({ model: "auto", effort: "xhigh" });
  });
});

// Plan clipboard:mjpENip0ilmC (operator 31/10 13:12 BKK): Nous sees what every provider has left, the pickers' figure, and Space's advice.
describe("Nous provider room and advice", () => {
  const window = (usedPercent: number | null, resetAt: string | null, windowMinutes: number) => ({ usedPercent, resetAt, windowMinutes });
  const none = window(null, null, 300);
  // The week resets in 25 hours: 143 of its 168 hours have passed (85%).
  const pools = [
    account("max-a", 10, { secondaryWindow: window(88, weeklyReset, 10080) }),
    account("codex", 5, { provider: "CODEX", planType: "plus", secondaryWindow: window(20, weeklyReset, 10080) }),
    account("codex-paused", 100, { provider: "CODEX", planType: "free", status: "PAUSED" }),
    account("agy", 0, { provider: "ANTIGRAVITY", planType: "google-ai-pro", primaryWindow: none, secondaryWindow: { ...none, windowMinutes: null }, quotaGroups: [
      { key: "gemini", primaryWindow: window(10, reset, 300), secondaryWindow: window(50, weeklyReset, 10080) },
      { key: "claude", primaryWindow: window(0, reset, 300), secondaryWindow: window(0, weeklyReset, 10080) }] })
  ];
  const api = (providerId: string, label: string, status: ApiProviderAccount["status"], balance: string | null, remainingPercent?: number): ApiProviderAccount =>
    ({ id: providerId, providerId, label, status, balance, currency: "USD", remainingPercent, detail: null, sampledAt: new Date(now).toISOString() });
  const sample = { data: [api("openrouter", "OpenRouter", "CONNECTED", "$12.30", 41), api("deepseek", "DeepSeek", "EXHAUSTED", "$0.00"), api("openai", "OpenAI", "CONNECTED", "Configured")],
    pagination: { page: 1, pageSize: 3, totalItems: 3, totalPages: 1 }, source: "test", isStale: false, error: null, checkedAt: new Date(now).toISOString() };

  it("gives each pool its share left now and at the weekly reset at this pace, and each API key its balance", () => {
    const rooms = nousProviderRooms(pools, sample.data, now);
    const room = (key: string) => rooms.find((entry) => entry.key === key)!;
    // Claude Max: 88 used + 88/143 an hour for 25 hours runs out; 3 points ahead of the week is still ON.
    expect(room("claude")).toMatchObject({ provider: "claude", accounts: 1, nowLeft: 12, atReset: { percent: 0, resetAt: weeklyReset }, pace: "ON" });
    // The paused Codex account is not counted: 20 + 20/143 × 25 used at the reset leaves 77%.
    expect(room("codex")).toMatchObject({ accounts: 1, nowLeft: 80, atReset: { percent: 77 }, pace: "UNDER", points: -65 });
    expect(room("gemini")).toMatchObject({ provider: "gemini", nowLeft: 50, atReset: { percent: 41 } });
    expect(room("antigravity-claude")).toMatchObject({ provider: null, nowLeft: 100, atReset: { percent: 100 } });
    expect(room("openrouter").api).toEqual({ balance: "$12.30", percent: 41, exhausted: false });
    // Unknown stays unknown: OpenAI reports no balance and no Claude API sample exists.
    expect(nousProviderRoomText(room("openai"))).toBe("balance not reported");
    expect(nousProviderRoomText(room("anthropic"))).toBe("balance unknown");
    expect(nousProviderRoomText(room("openrouter"))).toBe("$12.30 left (41%)");
    expect(nousProviderRoomText(room("codex"))).toBe("80% left now, 77% at the weekly reset, pace UNDER");

    const { use, avoid } = nousProviderAdvice(rooms);
    expect(use.map((entry) => entry.key)).toEqual(["antigravity-claude", "codex", "gemini"]);
    expect(avoid.map(({ room: entry, why }) => [entry.key, why])).toEqual([["claude", "runs out before its reset"], ["deepseek", "no balance left"]]);
    // No room now and AHEAD of pace are reasons to avoid too.
    const ahead = nousProviderRooms([account("max-b", 95, { secondaryWindow: window(95, weeklyReset, 10080) })], null, now);
    expect(nousProviderAdvice(ahead).avoid[0]).toMatchObject({ why: "no room now" });
    const fast = nousProviderRooms([account("codex", 5, { provider: "CODEX", planType: "plus", secondaryWindow: window(60, "2026-10-27T10:00:00.000Z", 10080) })], null, now);
    expect(nousProviderAdvice(fast).avoid[0]).toMatchObject({ why: "runs out before its reset" });
    // Operator 5/11 12:32 BKK: a pool AHEAD of pace whose week would still reset with room (a fresh account) is used, never avoided.
    const pooled = { key: "claude", name: "Claude Max", provider: "claude" as const, accounts: 2, nowLeft: 60, atReset: { percent: 30, resetAt: weeklyReset }, pace: "AHEAD" as const, points: 12 };
    expect(nousProviderAdvice([pooled])).toMatchObject({ avoid: [], use: [pooled] });
    expect(nousProviderAdvice([{ ...pooled, atReset: null }]).avoid[0]).toMatchObject({ why: "ahead of pace" });
  });

  // Operator 29/11 14:23 BKK (nous_msg:eb2fb2bb): locked only when every account is under 3%, or the only one at 3% or more is under 8%.
  it("locks a pool only when every account is under 3%, or the one account at 3% or more is under 8%", () => {
    const max = (lefts: number[]) => lefts.map((left, index) => account(`m${index}`, 100 - left, { status: left ? "ACTIVE" : "QUOTA_EXCEEDED" }));
    const locked = (lefts: number[]) => nousProviderAdvice(nousProviderRooms(max(lefts), null, now)).avoid.some(({ why }) => why === "no room now");
    expect([[9, 7, 4], [9], [4, 3]].map(locked)).toEqual([false, false, false]);
    expect([[2, 1], [7], [7, 0, 0]].map(locked)).toEqual([true, true, true]);
    expect(poolLocked({ nowLeft: null, lefts: [8] })).toBe(false);
    // The kept reserve (10% while the 5-hour windows run short) never makes Claude CRITICAL where the pool is open.
    expect(compute(max([9, 7, 4]))).toMatchObject({ max: { withRoom: 0, total: 3 } });
    expect(compute(max([9, 7, 4])).mode).not.toBe("CRITICAL");
    expect(compute(max([7, 0, 0])).mode).toBe("CRITICAL");
  });

  it("puts the rooms and the advice in the world's Tokens lines and space_token_state from the API keys' last sample only", async () => {
    const tokens = compute(pools, { api: sample });
    const summary = renderNousTokenSummary(tokens, "UTC", now);
    expect(summary).toContain("Providers (left now, at this pace at the weekly reset in UTC, pace): Claude Max 12% left now, 0% at the weekly reset 25 Oct, 10:00, pace ON; Codex 80% left now, 77%");
    expect(summary).toContain("OpenRouter $12.30 left (41%)");
    expect(summary).toContain("Provider advice: use now Claude · GPT on Antigravity (100% would reset unused 25 Oct, 10:00), Codex (77% would reset unused 25 Oct, 10:00), Gemini (Antigravity) (41%");
    expect(summary).toContain("avoid DeepSeek (no balance left). Ahead of its week pace (a guide only: its accounts still run and take panes, helpers and background work): Claude Max (runs out before its reset). Non-code work (research, reading, mail drafts, checks, summaries) goes by default "
      + "to a Gemini (Antigravity) pane (pane type gemini, a Claude or GPT model there for the Claude · GPT pool), not to Claude Max. Model per task (live quota; first with room): code change → GPT-6 Astra (gpt-6-astra), Claude Opus 5.5 (claude-opus-5-5); ");
    // B4: Claude Max runs out before its reset, so Codex leads code; operator 30/11: never Flash 3.8 or Antigravity for code.
    expect(summary).toContain(CODE_MODEL_RULE);
    const detail = renderNousTokens(tokens, "UTC", now);
    expect(detail).toContain("- ANTIGRAVITY agy · ACTIVE: gemini models: 5-hour: 10% used");
    expect(detail).toContain("- API OpenRouter · CONNECTED: balance $12.30; 41% left");
    expect(renderNousTokenSummary(compute(null), "UTC", now)).toContain("Providers: unknown (no Space Gateway account sample).");

    // The balance provider's peek never asks a provider: Nous reads only what the quota views already fetched.
    const provider = createApiProviderAccountProvider();
    expect(provider.peek()).toBeNull();
    expect((await readNousTokens({ settings: config, now, api: provider.peek() })).api).toBeNull();
  });

  it("names each Space Gateway key pool in the world's Providers line and an out-of-credit key as such (nous_msg:71a41c2e)", () => {
    const row = (id: string, providerId: string, label: string, status: ApiProviderAccount["status"], detail: string): ApiProviderAccount =>
      ({ id, providerId, label, status, balance: null, currency: null, detail, sampledAt: null });
    const rooms = nousProviderRooms([], [row("openai", "openai", "OpenAI", "EXHAUSTED", "No credit"), row("gateway-adaption", "adaption", "Adaption Labs", "CONNECTED", "Space Gateway key pool"),
      row("gateway-amd_token_lab", "amd_token_lab", "AMD Token Lab", "CONNECTED", "Space Gateway key pool"), row("gateway-nvidia", "nvidia", "NVIDIA NIM", "CONNECTED", "Space Gateway key pool"),
      row("gateway-groq", "groq", "Groq", "EXHAUSTED", "Space Gateway key pool · out of credits")], Date.parse("2026-11-06T16:00:00.000Z"));
    const text = (key: string) => nousProviderRoomText(rooms.find((room) => room.key === key));
    expect(["gateway-adaption", "gateway-amd_token_lab", "gateway-nvidia"].map(text)).toEqual(Array(3).fill("Space Gateway key pool"));
    expect([text("gateway-groq"), text("openai")]).toEqual(["Space Gateway key pool · out of credits", "no balance left"]);
    expect(nousProviderAdvice(rooms).avoid.map((entry) => entry.room.name)).toEqual(["OpenAI API", "Groq"]);
  });

  // Operator 7/12 (nous_msg:09ea03ad): the Z.ai $300 grant takes non-code work by default while it serves; a spent grant drops back to Antigravity.
  it("names Z.ai GLM as use now and the non-code default while its grant serves", () => {
    const zai = (status: ApiProviderAccount["status"]) => nousProviderRooms([], [{ id: "gateway-zai", providerId: "zai", label: "Z.AI", status, balance: null, currency: null, detail: "Granted $300", sampledAt: null }], Date.now());
    const open = renderNousProviderAdvice(zai("CONNECTED"), (value) => value, "UTC");
    expect(open).toContain("use now Z.ai GLM (the $300 grant");
    expect(open).toContain("Non-code work (research, reading, mail drafts, checks, summaries, browser and admin helpers) goes by default to an OpenCode pane on Z.ai GLM");
    expect(renderNousProviderAdvice(zai("EXHAUSTED"), (value) => value, "UTC")).not.toContain("Z.ai GLM (");
  });
});

describe("Antigravity pool with unsampled accounts (22/11)", () => {
  // Queue 5/12: space_open_panes gemini failed 4 of 151 on the room catalog's Google quota check while the advice said "use now Gemini".
  it("follows the gemini pane open check: no Google quota avoids every Antigravity pool, never \"use now\", and refuses the open up front", async () => {
    const { geminiPaneQuota } = await import("../src/antigravity-usage-services.js");
    const { createPaneQuotaGuard } = await import("../src/nous/pane-quota-guard.js");
    const { createMaxRefusals, handoverTarget, noRoomPools } = await import("../src/nous/quota-handover.js");
    const group = (fiveHourRemainingPercent: number | null) => ({ fiveHourRemainingPercent, weeklyRemainingPercent: 50 });
    const usage = (left: number | null, status = "CONNECTED") => ({ data: [{ status, gemini: group(left) }] }) as never;
    expect(geminiPaneQuota(usage(0)).allowed).toBe(false);
    expect(geminiPaneQuota(usage(40)).allowed).toBe(true);
    expect(geminiPaneQuota(usage(40, "ERROR")).allowed).toBe(false);
    expect(geminiPaneQuota(null).allowed).toBe(true);
    const agy = account("agy", 0, { provider: "ANTIGRAVITY", planType: "google-ai-pro", quotaGroups: [{ key: "gemini",
      primaryWindow: { usedPercent: 10, resetAt: reset, windowMinutes: 300 }, secondaryWindow: { usedPercent: 10, resetAt: weeklyReset, windowMinutes: 10080 } }] });
    const tokens = (geminiPanes: boolean | null) => ({ ...compute([account("max", 20), agy]), geminiPanes });
    const advice = (geminiPanes: boolean | null) => renderNousTokens(tokens(geminiPanes), "UTC", now).split("\n").find((line) => line.startsWith("Provider advice:"))!;
    expect(advice(null)).toMatch(/use now [^;]*Gemini \(Antigravity\)/);
    expect(advice(true)).toMatch(/use now [^;]*Gemini \(Antigravity\)/);
    expect(advice(false)).not.toMatch(/use now [^;]*Gemini/);
    expect(advice(false)).toContain("Gemini (Antigravity) (no Google quota for gemini panes)");
    expect(advice(false)).not.toContain("pane type gemini");
    expect(advice(false)).not.toContain("research → Gemini 4 Neon");
    expect(advice(true)).toContain("research → Gemini 4 Neon");
    expect(renderNousTokenSummary(tokens(false), "UTC", now)).not.toContain("Gemini 4 Neon (gemini-4-neon)");
    const rooms = nousProviderRooms([account("max", 20), agy], null, now, false);
    expect(noRoomPools(rooms).map((room) => room.key)).toContain("gemini");
    expect(handoverTarget(rooms, false)?.pool).not.toBe("gemini");
    const guard = createPaneQuotaGuard({ providerRooms: async () => rooms }, createMaxRefusals());
    expect(await guard("user:operator", ["gemini"], "Nothing opened.")).toMatchObject({ ok: false, refused: true, display: "Gemini (Antigravity): no Google quota for gemini panes" });
    expect(await guard("user:operator", ["claude"], "Nothing opened.")).toBeNull();
    const open = createPaneQuotaGuard({ providerRooms: async () => nousProviderRooms([account("max", 20), agy], null, now, true) }, createMaxRefusals());
    expect(await open("user:operator", ["gemini"], "Nothing opened.")).toBeNull();
  });

  it("counts no window without a reset as room, so a pool whose sampled accounts are all at 100% has no room", async () => {
    const { noRoomPools, quotaPool } = await import("../src/nous/quota-handover.js");
    const w = (usedPercent: number, resetAt: string | null, windowMinutes: number) => ({ usedPercent, resetAt, windowMinutes });
    const agy = (id: string, planType: string, claude: [number, string | null], gemini: [number, number]) => account(id, 0, { provider: "ANTIGRAVITY", planType,
      quotaGroups: [{ key: "claude", primaryWindow: w(claude[0], claude[1], 300), secondaryWindow: w(claude[0], claude[1], 10080) },
        { key: "gemini", primaryWindow: w(gemini[0], reset, 300), secondaryWindow: w(gemini[1], weeklyReset, 10080) }] });
    const accounts = [
      ...["paid-a", "paid-b", "paid-c"].map((id, i) => agy(id, "google-ai-pro", [100, weeklyReset], [23 + 30 * i, 40 + 7 * i])),
      ...["free-a", "free-b", "free-c", "free-d", "free-e"].map((id) => agy(id, "free", [100, weeklyReset], [100, 10])),
      // Google omits the reset of an unused bucket: 0% used, reset unknown, which is no sample.
      ...["free-f", "free-g"].map((id) => agy(id, "free", [0, null], [100, 10]))
    ];
    const rooms = nousProviderRooms(accounts, null, now);
    const claude = rooms.find((room) => room.key === "antigravity-claude")!;
    // Only the three paid accounts serve Claude 5 models (the Gateway's antigravityModelRequiresPaidPlan).
    expect(claude).toMatchObject({ accounts: 3, nowLeft: 0, atReset: { percent: 0 } });
    const { use, avoid } = nousProviderAdvice(rooms);
    expect(avoid).toContainEqual({ room: claude, why: "no room now" });
    expect(use.map((room) => room.key)).not.toContain("antigravity-claude");
    // New panes, sends, model switches and the idle filler refuse the pools noRoomPools lists.
    expect(noRoomPools(rooms).map((room) => room.key)).toContain(quotaPool("cli:gemini", "claude-opus-5-5"));
    expect(noRoomPools(rooms).map((room) => room.key)).not.toContain(quotaPool("cli:gemini", "gemini-3.8-flash"));
    expect(rooms.find((room) => room.key === "gemini")!.nowLeft).toBeGreaterThan(10);
  });

  it("counts free accounts in the Gemini pool again: the Gateway serves Neon as Hydrogen on them once paid accounts are spent (4/12)", async () => {
    const { noRoomPools, quotaPool } = await import("../src/nous/quota-handover.js");
    const w = (usedPercent: number, resetAt: string | null, windowMinutes: number) => ({ usedPercent, resetAt, windowMinutes });
    const agy = (id: string, planType: string, week: number) => account(id, 0, { provider: "ANTIGRAVITY", planType,
      quotaGroups: [{ key: "gemini", primaryWindow: w(0, reset, 300), secondaryWindow: w(week, weeklyReset, 10080) }] });
    const rooms = nousProviderRooms([agy("paid-a", "google-ai-pro", 100), agy("paid-b", "google-ai-pro", 100), agy("free-a", "free", 0), agy("free-b", "free", 0)], null, now);
    expect(rooms.find((room) => room.key === "gemini")).toMatchObject({ accounts: 4 });
    expect(rooms.find((room) => room.key === "gemini")!.nowLeft).toBeGreaterThan(0);
    expect(noRoomPools(rooms).map((room) => room.key)).not.toContain(quotaPool("cli:gemini", "gemini-4-neon"));
  });

  it("calls a pool whose accounts were never sampled quota unknown, never use now, and judges Argon by its own group", async () => {
    const { noRoomPools, quotaPool } = await import("../src/nous/quota-handover.js");
    const w = (usedPercent: number, resetAt: string | null, windowMinutes: number) => ({ usedPercent, resetAt, windowMinutes });
    const agy = (id: string, argon: [number, string | null]) => account(id, 0, { provider: "ANTIGRAVITY", planType: "google-ai-pro",
      quotaGroups: [{ key: "claude", primaryWindow: w(0, null, 300), secondaryWindow: w(0, null, 10080) },
        { key: "argon", primaryWindow: w(argon[0], argon[1], 300), secondaryWindow: w(argon[0], argon[1], 10080) },
        { key: "gemini", primaryWindow: w(20, reset, 300), secondaryWindow: w(20, weeklyReset, 10080) }] });
    const rooms = nousProviderRooms([agy("paid-a", [100, weeklyReset]), agy("paid-b", [100, weeklyReset])], null, now);
    const claude = rooms.find((room) => room.key === "antigravity-claude")!;
    expect(claude.nowLeft).toBeNull();
    expect(nousProviderAdvice(rooms).avoid).toContainEqual({ room: claude, why: "quota unknown" });
    expect(nousProviderAdvice(rooms).use.map((room) => room.key)).toEqual(["gemini"]);
    expect([quotaPool("cli:gemini", "gemini-4-argon"), quotaPool("cli:gemini", "gemini-4-neon")]).toEqual(["antigravity-argon", "gemini"]);
    expect(noRoomPools(rooms).map((room) => room.key)).toEqual(expect.arrayContaining(["antigravity-claude", "antigravity-argon"]));
    expect(noRoomPools(rooms).map((room) => room.key)).not.toContain("gemini");
  });

  it("counts a free account's Claude room as none: Claude 5 runs only on paid Antigravity accounts", () => {
    const w = (usedPercent: number, windowMinutes: number) => ({ usedPercent, resetAt: windowMinutes === 300 ? reset : weeklyReset, windowMinutes });
    const agy = (id: string, planType: string, used: number) => account(id, 0, { provider: "ANTIGRAVITY", planType,
      quotaGroups: [{ key: "claude", primaryWindow: w(used, 300), secondaryWindow: w(used, 10080) }] });
    const claude = (accounts: GatewayAccount[]) => nousProviderRooms(accounts, null, now).find((room) => room.key === "antigravity-claude")!;
    expect(claude([agy("paid-a", "google-ai-pro", 100), agy("free-a", "free", 0)])).toMatchObject({ accounts: 1, nowLeft: 0, bestAccount: "paid-a" });
    expect(claude([agy("paid-a", "google-ai-pro", 40), agy("free-a", "free", 0)])).toMatchObject({ accounts: 1, nowLeft: 60 });
  });
});
