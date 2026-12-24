import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ codex: vi.fn(), agy: vi.fn(), claude: vi.fn(), apiProviders: vi.fn(), tokenUsage: vi.fn(), credits: vi.fn(), redeem: vi.fn(), load: vi.fn() }));
vi.mock("../src/api.js", () => ({
  api: {
    toolbarUsageAccounts: mocks.codex,
    toolbarAntigravityUsageAccounts: mocks.agy,
    toolbarClaudeUsageAccounts: mocks.claude,
    toolbarApiProviderAccounts: mocks.apiProviders,
    nousTokenUsage: mocks.tokenUsage,
    nousLoad: mocks.load,
    toolbarResetCredits: mocks.credits,
    redeemToolbarResetCredit: mocks.redeem,
    gatewayAnthropicBilling: async () => null,
  },
}));

import { cliAccountForecasts } from "../src/features/cli-accounts/cli-account-availability.js";
import { computeApiProviderMetrics, configuredApiProviders } from "../src/features/desktop-widgets/quota-aggregates.js";
import { providerQuotaAtReset } from "../src/features/desktop-widgets/quota-overview.js";
import { NousTokenUsage } from "../src/features/nous/NousTokenUsage.js";
import { NousQuotas } from "../src/features/nous/NousQuotas.js";
import { peekSharedQuotaMetrics, resetSharedQuotaCacheForTests } from "../src/features/desktop-widgets/shared-quota-cache.js";

const sampledAt = new Date().toISOString();
const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
const page = <T,>(data: T[], source: string) => ({
  data, pagination: { page: 1, pageSize: 100, totalItems: data.length, totalPages: 1 }, source, isStale: false, error: null, checkedAt: sampledAt,
});
const group = (fiveHour: number | null, weekly: number | null) => ({
  displayName: "Models", fiveHourRemainingPercent: fiveHour, fiveHourResetAt: null, weeklyRemainingPercent: weekly, weeklyResetAt: at(3 * 24 * 60),
});

describe("Nous Quotas view (operator 2026-10-29, plan clipboard:4pyungpPsrfD)", () => {
  beforeEach(() => {
    resetSharedQuotaCacheForTests();
    const figures = (requests: number, inputTokens: number, outputTokens: number, costUsd: number) => ({ requests, inputTokens, cachedInputTokens: Math.round(inputTokens * 0.9),
      cacheCreationTokens: 0, outputTokens, costUsd });
    mocks.tokenUsage.mockImplementation(async (period: string) => ({ period, timeZone: "Asia$1Jakarta", since: "2026-11-04T17:00:00.000Z", until: "2026-11-05T10:00:00.000Z",
      previousSince: "2026-11-03T17:00:00.000Z", previousUntil: "2026-11-04T10:00:00.000Z", totals: figures(300, 60_000_000, 200_000, 40), previousTotals: figures(500, 120_000_000, 300_000, 80),
      processes: [{ key: "mode:APP_STUDIO", label: "App Studio", kind: "copilot", detail: "1 pane", ...figures(200, 40_000_000, 100_000, 30) },
        { key: "nous:INBOX", label: "Nous · inbox turns", kind: "nous", detail: null, ...figures(100, 20_000_000, 100_000, 10) }],
      providers: [{ key: "CLAUDE", ...figures(300, 60_000_000, 200_000, 40) }],
      days: [{ day: "2026-11-05", providers: { CLAUDE: 60_200_000 } }], risers: [{ key: "nous:INBOX", label: "Nous · inbox turns", kind: "nous", tokens: 20_100_000, before: 5_000_000 }],
      efficiency: [{ reason: "INBOX", turns: 40, costUsd: 10, chained: 4, toolCalls: 360, overTen: 9 }] }));
    mocks.codex.mockResolvedValue(page([
      { id: "codex-a", label: "alpha@example.test", fiveHourRemainingPercent: 80, weeklyRemainingPercent: 70, fiveHourResetAt: at(100), weeklyResetAt: at(5000), sampledAt },
      { id: "codex-b", label: "beta@example.test", fiveHourRemainingPercent: 0, weeklyRemainingPercent: 60, fiveHourResetAt: at(30), weeklyResetAt: at(5000), sampledAt },
    ], "codex"));
    mocks.agy.mockResolvedValue(page([
      { id: "agy-1", label: "gem", email: "gem@example.test", tier: "Google AI Pro", status: "CONNECTED", gemini: group(0, 0), claude: group(null, null), sampledAt },
    ], "space-gemini-profiles"));
    mocks.claude.mockResolvedValue(page([
      { id: "dev", label: "dev", email: "dev@example.test", plan: "Team · Max 5x", status: "CONNECTED", fiveHourRemainingPercent: 96, fiveHourResetAt: at(200),
        weeklyRemainingPercent: 90, weeklyResetAt: at(4 * 24 * 60), weeklyScope: "Fable", sampledAt },
    ], "space-claude-profiles"));
    mocks.apiProviders.mockResolvedValue(page([
      { id: "anthropic", providerId: "anthropic", label: "Claude API (Anthropic)", status: "CONNECTED", balance: "$41.20",
        detail: "Today $1.10 · 7 days $8.80 · This month $23.40", sampledAt },
      { id: "openai", providerId: "openai", label: "OpenAI", status: "UNCONFIGURED", sampledAt },
      { id: "vercel", providerId: "vercel", label: "Vercel AI Gateway", status: "CONNECTED", balance: "$4.77",
        detail: "Credits: $4.77 · Account: owner@example.test (Limited tier)", sampledAt },
    ], "api"));
  });

  it("shows one card per provider and the API spend, never an account list", async () => {
    render(<NousQuotas active />);
    const view = await screen.findByRole("region", { name: "Quotas" });
    await waitFor(() => expect(view.querySelectorAll(".aiq-provider")).toHaveLength(3));
    expect([...view.querySelectorAll(".aiq-provider strong")].map((node) => node.textContent)).toEqual(["Codex", "Antigravity", "Claude"]);
    const codex = view.querySelector<HTMLElement>('[data-provider="codex"]')!;
    // Per provider only (operator 6/11): each window's next reset, no count, name or e-mail of an account.
    expect(within(codex).getByText(/^resets in 30m · \d\d:\d\d$/)).toBeTruthy();
    expect(view.textContent).not.toMatch(/ready|Next back|Every account|example\.test|beta|accounts?\b/);
    expect(view.querySelector(".aiq-ring")).toBeNull();
    expect(within(view).getByText("API providers · 2/2 connected · $45.97")).toBeTruthy();
    expect(within(view).getByText("Credits: $4.77 · (Limited tier)")).toBeTruthy();
    expect(within(view).getByText("Today $1.10 · 7 days $8.80 · This month $23.40")).toBeTruthy();
    // API keys: what is left now (no weekly reset).
    expect(within(view).getByText("$41.20 left")).toBeTruthy();
    // A provider without a key is not in this installation (plan clipboard:sJpyQIBFGszW).
    expect(within(view).queryByText("No key")).toBeNull();
    // Aggregated only: no account cards, no provider buttons, no reset alerts.
    expect(view.querySelector(".account-quota-card, .aiq-alerts, button.aiq-provider")).toBeNull();
    expect(within(view).queryByText(/alpha/)).toBeNull();

    fireEvent.click(within(view).getByRole("button", { name: "Refresh quotas now" }));
    await waitFor(() => expect(mocks.codex).toHaveBeenCalledTimes(2));
  });

  // Operator 14/11 (nous_msg:b25f1b9e): an ADMIN sees Resources' Accounts & quotas here, every card, reset time and Resets button.
  it("gives an ADMIN Resources' account cards with their reset times and the Codex and Claude reset buttons", async () => {
    const claudeId = `gw_account:${"c".repeat(32)}`;
    mocks.claude.mockResolvedValue(page([
      { id: "crew", label: "crew", email: "crew@example.test", plan: "Team · Max 5x", status: "CONNECTED", fiveHourRemainingPercent: 100, fiveHourResetAt: null,
        weeklyRemainingPercent: 0, weeklyResetAt: at(4 * 24 * 60), weeklyScope: null, sampledAt, gatewayAccountId: claudeId, resetCredits: 1 },
    ], "space-claude-profiles"));
    mocks.credits.mockResolvedValue({ data: [{ accountId: "codex-b", availableCreditCount: 2 }, { accountId: claudeId, availableCreditCount: 1 }],
      source: "space-gateway", isStale: false, error: null, checkedAt: sampledAt });
    mocks.redeem.mockImplementation(async (accountId: string) => ({ accountId, outcome: "RESET", completedAt: sampledAt }));
    render(<NousQuotas active isAdmin />);
    const view = await screen.findByRole("region", { name: "Quotas" });
    expect(await within(view).findByText("alpha@example.test")).toBeTruthy();
    // Operator 23/12: one card per provider, the APIs included; its week left (15/12, nous_msg:f6b97aa9) heads the card instead of a second copy on top.
    await waitFor(() => expect([...view.querySelectorAll(".toolbar-metric-provider-section")].map((node) => node.getAttribute("data-provider"))).toEqual(["antigravity", "codex", "claude", "api"]));
    expect(view.querySelectorAll('.aiq-provider[data-provider="codex"]')).toHaveLength(1);
    expect(view.querySelector('.resources-provider-summary [data-provider="codex"] .aiq-avg[title*="weekly"] b')?.textContent).toBe("65%");
    expect(within(view).getByText(/^Updated .+ · refreshes every minute$/)).toBeTruthy();
    // A reset more than a day away names its date and time.
    expect([...view.querySelectorAll(".account-quota-cell small")].some((node) => /^resets \w{3} \d{1,2} \w{3} \d{2}:\d{2}$/.test(node.textContent ?? ""))).toBe(true);
    fireEvent.click(await within(view).findByRole("button", { name: "Resets 2" }));
    await waitFor(() => expect(mocks.redeem).toHaveBeenCalledWith("codex-b", expect.any(String)));
    fireEvent.click(await within(view).findByRole("button", { name: "Resets 1" }));
    await waitFor(() => expect(mocks.redeem).toHaveBeenCalledWith(claudeId, expect.any(String)));
    // Operator 23/12: every token figure is in Token costs.
    expect(within(view).queryByText("Token usage")).toBeNull();
    expect(mocks.tokenUsage).not.toHaveBeenCalled();
  });

  it("leaves out API providers with nothing left to spend and lists Space Gateway's key pools (operator 6/11 21:49 BKK, nous_msg:71a41c2e)", async () => {
    mocks.apiProviders.mockResolvedValue(page([
      { id: "anthropic", providerId: "anthropic", label: "Claude API (Anthropic)", status: "CONNECTED", balance: "$41.20", sampledAt },
      // DeepSeek at $0 (still "available"), OpenRouter at $0 on its free daily requests, Vercel below zero: all out.
      { id: "deepseek", providerId: "deepseek", label: "DeepSeek", status: "CONNECTED", balance: "$0.00", sampledAt },
      { id: "openrouter", providerId: "openrouter", label: "OpenRouter", status: "CONNECTED", balance: "$0.00", sampledAt },
      { id: "vercel-gateway", providerId: "vercel-gateway", label: "Vercel AI Gateway", status: "EXHAUSTED", balance: "$-3.20", sampledAt },
      // The API lists only the pools Space Gateway serves (a paused one is never sent).
      { id: "gateway-adaption", providerId: "adaption", label: "Adaption Labs", status: "CONNECTED", balance: null, detail: "Space Gateway key pool", sampledAt },
      { id: "gateway-nvidia", providerId: "nvidia", label: "NVIDIA NIM", status: "CONNECTED", balance: null, detail: "Space Gateway key pool", sampledAt },
    ], "api"));
    render(<NousQuotas active />);
    const view = await screen.findByRole("region", { name: "Quotas" });
    expect(await within(view).findByText("API providers · 3/3 connected · $41.20")).toBeTruthy();
    expect(within(view).getByText("Adaption Labs")).toBeTruthy();
    expect(within(view).getByText("NVIDIA NIM")).toBeTruthy();
    expect(view.textContent).not.toMatch(/DeepSeek|OpenRouter|Vercel/);
  });

  // Plan clipboard:FDitYcI63D9R (operator 31/10 16:54 BKK): each card shows the pane account menu's "free at reset" (the picker module is
  // only read here, it is Alex/Dana's), labelled apart from the bars' "left now"; a provider that reports no week says unknown.
  it("shows the share free at the weekly reset, the same figure as the account menus", async () => {
    mocks.agy.mockResolvedValue(page([
      { id: "agy-1", label: "gem", email: "gem@example.test", tier: "Google AI Pro", status: "CONNECTED", gemini: group(null, null), claude: group(null, null), sampledAt },
    ], "space-gemini-profiles"));
    render(<NousQuotas active />);
    const view = await screen.findByRole("region", { name: "Quotas" });
    await waitFor(() => expect(view.querySelectorAll(".aiq-provider")).toHaveLength(3));
    const card = (provider: string) => view.querySelector<HTMLElement>(`[data-provider="${provider}"]`)!;
    const [menu] = cliAccountForecasts("cli:claude", peekSharedQuotaMetrics(), Date.now());
    const claude = card("claude").querySelector<HTMLElement>(".quota-at-reset")!;
    expect(claude.textContent).toBe(`At reset${Math.round(menu!.percent!)}% free ${menu!.resetWhen} · under pace`);
    expect(claude.querySelector("b")!.getAttribute("style")).toContain("color");
    expect(within(card("claude")).getByText("Left now")).toBeTruthy();
    expect(card("codex").querySelector(".quota-at-reset")!.textContent).toMatch(/^At reset\d+% free at .+ · (ahead of|on|under) pace$/);
    expect(card("antigravity").querySelector(".quota-at-reset")!.textContent).toBe("At resetunknown (no weekly usage reported)");
  });

  it("sums the credit of every Azure account, a paused one's too, and counts a shared reading once (operator 23/12)", () => {
    const credit = (left: number, scope: string) => ({ left, granted: 5000, currency: "USD", readAt: sampledAt, scope, source: "Billing", stale: false });
    const list = page([{ id: "azure", providerId: "azure", label: "Azure OpenAI", status: "CONNECTED", balance: "$4613.53", sampledAt, pooledAccounts: [
      { label: "one", status: "PAUSED", credit: credit(2346.79, "a") }, { label: "two", status: "CONNECTED", credit: credit(4613.53, "b") }, { label: "three", status: "CONNECTED", credit: credit(4613.53, "b") },
    ] }], "api") as never;
    expect(configuredApiProviders(list)[0]).toMatchObject({ balance: "$6,960.32", limit: "$10,000.00", usage: "$3,039.68", remainingPercent: 69.6 });
    expect(computeApiProviderMetrics(list).totalBalanceUsd).toBeCloseTo(6960.32);
  });

  it("says why a provider has no figure at reset", () => {
    const clock = Date.now();
    const claude = (status: string, weeklyResetAt: string | null) => page([{ id: "a", label: "a", email: null, plan: null, status, fiveHourRemainingPercent: 50,
      fiveHourResetAt: null, weeklyRemainingPercent: 40, weeklyResetAt, weeklyScope: null, sampledAt }], "claude") as never;
    const reason = (list: unknown) => providerQuotaAtReset("claude", { codex: null, agy: null, claude: list as never }, clock).unknown;
    expect(reason(null)).toBe("not read yet");
    expect(reason(claude("EXPIRED", at(600)))).toBe("no subscription account");
    expect(reason(claude("CONNECTED", null))).toBe("no weekly reset time reported");
    // Dev's copied gateway rows (31/10): weeks that reset days ago.
    expect(reason(claude("CONNECTED", at(-3 * 24 * 60)))).toBe("weekly sample out of date");
    expect(providerQuotaAtReset("claude", { codex: null, agy: null, claude: claude("CONNECTED", at(600)) }, clock)).toMatchObject({ unknown: null, entries: [{ accounts: 1 }] });
  });

  // Operator 5/11 17:26 BKK (plan clipboard:qH5emwVaV6yO): who consumed the tokens, per process and provider (never per account, operator 6/11), day, week or month.
  // Operator 23/12: Token costs holds it all, the total split into Nous and everything else.
  it("splits Token costs into Nous and everything else, with the total, providers and risers, across all three periods", async () => {
    // Plan clipboard:TSRt6U3FDZof step 14: work per token from the Load view, per period.
    const period = (wu: number, usd: number) => ({ days: 1, wu, usd, tokens: usd * 2e6, failed: 0, usdPerWu: usd / wu, mtokPerWu: usd * 2 / wu, failedPerWu: 0 });
    mocks.load.mockResolvedValue({ work: { today: { value: period(5, 20), previous: period(10, 20) }, yesterday: { value: period(1, 1), previous: period(1, 1) },
      week: { value: period(100, 300), previous: period(100, 400) }, month: { value: period(1, 1), previous: period(1, 1) }, days: [] } });
    render(<NousTokenUsage active />);
    const view = screen.getByRole("region", { name: "Token costs" });
    for (const [label, period] of [["Today", "day"], ["7 days", "week"], ["30 days", "month"]] as const) {
      fireEvent.click(within(view).getByRole("button", { name: label }));
      await within(view).findByText("$40.00 recorded cost · 300 requests");
      expect(mocks.tokenUsage).toHaveBeenLastCalledWith(period);
      expect(view.querySelector(".nous-load-percent")?.textContent).toBe("60.2M");
    }
    const split = within(view).getByLabelText("Nous and everything else");
    expect([...split.children].map((tile) => tile.textContent)).toEqual(["Nous20.1M33.4%$10.00 · 100 requests", "Everything else40.1M66.6%$30.00 · 200 requests"]);
    const list = (name: string) => within(view).getByRole("list", { name });
    expect(within(list("Nous")).getByText("Nous · inbox turns")).toBeTruthy();
    expect(within(list("Nous")).queryByText("App Studio")).toBeNull();
    expect(within(list("Everything else")).getByText(/66\.6% · 200 req · 200k\/req · \$30\.00 · 1 pane/)).toBeTruthy();
    expect(within(list("By provider")).getByText("CLAUDE")).toBeTruthy();
    expect(within(view).getByText("▼ 50% against the same span before (120.3M)")).toBeTruthy();
    expect(within(view).getByText("5.0M → 20.1M")).toBeTruthy();
    expect(view.querySelector('[aria-label="By account"]')).toBeNull();
    expect(within(within(view).getByLabelText("Work per token")).getByText("$1.00/WU")).toBeTruthy(); // 30 days, the last period clicked
    fireEvent.click(within(view).getByRole("button", { name: "7 days" }));
    expect(await within(view).findByLabelText("better, 25% less a unit than the 7 days before")).toBeTruthy();
    // Plan clipboard:TSRt6U3FDZof step 10: the background turn figures, in English.
    const efficiency = within(view).getByRole("list", { name: "Nous efficiency" });
    expect(within(efficiency).getByText("Inbox turns")).toBeTruthy();
    expect(within(efficiency).getByText("40 turns · $0.25 a turn · 10% started under 60 s after the last turn · 9.0 tool calls a turn · 9 over 10")).toBeTruthy();
    // Operator 23/12: work per token sits above the bars, what grew starts closed, and coming back shows the last read at once.
    expect(within(view).getByLabelText("Work per token").compareDocumentPosition(list("Nous")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(view).getByText("Grew most against the span before").closest("details")!.open).toBe(false);
    cleanup();
    mocks.tokenUsage.mockReturnValue(new Promise(() => undefined));
    render(<NousTokenUsage active />);
    expect(screen.getByText("$40.00 recorded cost · 300 requests")).toBeTruthy();
    // Operator 24/12: and after a page reload, when only this device's storage holds it.
    cleanup();
    vi.resetModules();
    const reloaded = await import("../src/features/nous/NousTokenUsage.js");
    render(<reloaded.NousTokenUsage active />);
    expect(screen.getByText("$40.00 recorded cost · 300 requests")).toBeTruthy();
  });
});
