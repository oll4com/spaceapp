import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDemoFixture } from "../src/demo/demo-fixture.js";
import { SystemAnalyticsWorkspace } from "../src/features/system-analytics/SystemAnalyticsWorkspace.js";

const mocks = vi.hoisted(() => ({
  models: vi.fn(),
  anthropicBilling: vi.fn()
}));

vi.mock("../src/api.js", () => ({
  api: {
    systemAnalyticsModels: mocks.models,
    gatewayAnthropicBilling: mocks.anthropicBilling
  }
}));

describe("SystemAnalyticsWorkspace", () => {
  it("loads daily, weekly and monthly token totals in the Health usage view", async () => {
    render(<SystemAnalyticsWorkspace />);
    expect(await screen.findAllByText("gpt-5.6-sol")).toBeTruthy();
    expect(mocks.models).toHaveBeenCalledWith("24h", "all", false);
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.getByText("Tokens in / out / reasoning")).toBeTruthy();
    for (const [label, range] of [["7 days", "7d"], ["30 days", "30d"], ["1 day", "24h"]]) {
      fireEvent.click(screen.getByRole("button", { name: label }));
      await waitFor(() => expect(mocks.models).toHaveBeenCalledWith(range, "all", true));
      expect(await screen.findAllByText("gpt-5.6-sol")).toBeTruthy();
    }
  });

  it("splits Space Gateway and direct usage, shows the API value and each account's models", async () => {
    const base = createDemoFixture().systemAnalyticsModels;
    const row = base.models[0];
    const totals = (tokensIn: number, tokensOut: number, costUsd: number) => ({ tokensIn, tokensOut, tokensReasoning: 0, costUsd, unpricedTurns: 0 });
    mocks.models.mockImplementation(async (range, route = "all") => ({
      ...base, range, route,
      models: [
        { ...row, modelId: "claude-opus-5-5", providerId: "anthropic", tokensIn: route === "direct" ? 100 : 1100, tokensOut: 10, tokensReasoning: 0, costUsd: 1.5, unpricedTurns: 0 },
        { ...row, modelId: "big-pickle", providerId: "opencode", tokensIn: 50, tokensOut: 5, tokensReasoning: 0, costUsd: null, unpricedTurns: 3 }
      ],
      providers: [{ providerId: "anthropic", modelCount: 1, activeSessions: 0, completedTurns: 4, tokensIn: 1100, tokensOut: 10, lastActivityAt: null, costUsd: 1.5 }],
      routes: { gateway: totals(1000, 5, 1.25), direct: totals(150, 10, 0.25) },
      timeline: { bucketSeconds: 3600, points: [
        { at: "2027-01-15T06:00:00.000Z", gatewayTokens: 0, directTokens: 0, costUsd: 0 },
        { at: "2027-01-15T07:00:00.000Z", gatewayTokens: 1005, directTokens: 160, costUsd: 1.5 }
      ] },
      composition: { cacheRead: 900, cacheWrite: 50, freshInput: 200, output: 15 },
      accounts: [{
        accountKey: "gw_account:lab", label: "lab", route: "GATEWAY", ...totals(1000, 5, 1.25),
        weeklyPace: { usedPercent: 39, passedPercent: 67, points: -28, resetAt: "2027-01-17T21:00:00.000Z", pace: "UNDER" },
        models: [{ providerId: "anthropic", modelId: "claude-opus-5-5", tokensIn: 1000, tokensOut: 5, costUsd: 1.25 }]
      }, {
        accountKey: "cli:opencode/opencode", label: "opencode · OpenCode CLI (direct)", route: "DIRECT", ...totals(50, 5, 0), unpricedTurns: 3,
        models: [{ providerId: "opencode", modelId: "big-pickle", tokensIn: 50, tokensOut: 5, costUsd: 0 }]
      }]
    }));
    render(<SystemAnalyticsWorkspace />);
    const summary = await screen.findByRole("region", { name: "Period token totals" });
    expect(within(summary).getByText("$1.50")).toBeTruthy();
    expect(within(summary).getByText("3 turns have no price")).toBeTruthy();
    // Space Gateway and direct each show their tokens and API value under one split bar.
    const routes = summary.querySelector(".token-route-split")!;
    expect([...routes.querySelectorAll("dl > div")].map(part => part.textContent)).toEqual(["Space Gateway1,005$1.25", "Direct160$0.25"]);
    expect(routes.querySelectorAll(".token-split-bar i")).toHaveLength(2);
    expect(screen.getByText("API value $1.50", { selector: ".system-analytics-provider-card small" })).toBeTruthy();

    // Tokens over time: one bar per hour, a tooltip per bar, and the same figures as a table.
    const timeline = screen.getByRole("article", { name: "Tokens over time" });
    expect(within(timeline).getByText("One bar per 1 h")).toBeTruthy();
    expect(timeline.querySelectorAll("path.series-gateway")).toHaveLength(1);
    expect(timeline.querySelectorAll("path.series-direct")).toHaveLength(1);
    fireEvent.mouseEnter(timeline.querySelectorAll(".token-chart-hit")[1]!);
    expect(within(timeline).getByRole("status").textContent).toContain("Space Gateway 1,005");
    expect(within(timeline).getByRole("status").textContent).toContain("API value $1.50");
    expect(timeline.querySelectorAll(".token-chart-table tbody tr")).toHaveLength(2);
    // What the tokens are: every part named with its value and share.
    const composition = screen.getByRole("article", { name: "What the tokens are" });
    expect(within(composition).getByText("Cache reads").closest("li")!.textContent).toContain("77.3%");
    expect(within(composition).getByText("Output").closest("li")!.textContent).toContain("15");

    const accounts = screen.getByRole("region", { name: "Tokens by account" });
    // An account whose models have no price says so instead of showing $0.00.
    expect(within(accounts).getByText("Direct · No API price")).toBeTruthy();
    // Each subscription account's week against its pace (plan clipboard:nUloPOH3blDT); a direct profile has none.
    expect(within(accounts).getByText("Week 39% used · 67% passed · pace -28 (under)")).toBeTruthy();
    expect(within(accounts).getAllByText(/^Week /)).toHaveLength(1);
    fireEvent.click(within(accounts).getByRole("button", { name: "View token usage for lab" }));
    expect(within(accounts).getByRole("table", { name: "Models of lab" }).textContent).toContain("$1.25");

    fireEvent.click(screen.getByRole("button", { name: "Direct" }));
    await waitFor(() => expect(mocks.models).toHaveBeenCalledWith("24h", "direct", false));
    expect((await screen.findAllByText("100 in / 10 out", { exact: false })).length).toBeGreaterThan(0);
  });

  it("shows Anthropic's bill next to the gateway estimate, asks for a key when none is saved, and stays hidden for non-admins", async () => {
    const status = { configured: true, keyHint: "…aaaa", savedAt: "2027-01-15T06:00:00.000Z", lastSyncAt: "2027-01-15T07:55:00.000Z", lastError: null,
      upstream: [{ accountId: `gw_account:${"d".repeat(32)}`, apiKeyId: "apikey_gateway", keyName: "Space Gateway", workspaceId: "" }] };
    mocks.anthropicBilling.mockResolvedValue({ status, days: [{ day: "2027-01-16", reported: false, organizationUsd: 0, workspaceUsd: 0, gatewayEstimateUsd: 0, gatewayBilledUsd: 0, models: [] },
      { day: "2027-01-15", reported: true, organizationUsd: 20, workspaceUsd: 13, gatewayEstimateUsd: 10, gatewayBilledUsd: 12,
      models: [{ model: "claude-opus-5-5", billedUsd: 12, listUsd: 10, factor: 1.2, gatewayEstimateUsd: 10, gatewayBilledUsd: 12 }] }] });
    const view = render(<SystemAnalyticsWorkspace />);
    const panel = await screen.findByRole("region", { name: "Anthropic bill" });
    expect(mocks.anthropicBilling).toHaveBeenLastCalledWith(1);
    expect(within(panel).getByText("Space Gateway real charge").parentElement?.textContent).toContain("$12.00");
    expect(within(panel).getByText("Space Gateway estimate").parentElement?.textContent).toContain("$10.00");
    expect(within(within(panel).getByRole("table", { name: "Anthropic bill by model" })).getByText("×1.20")).toBeTruthy();
    expect(within(panel).getByText(/Anthropic has not posted 2027-01-16 yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "7 days" }));
    await waitFor(() => expect(mocks.anthropicBilling).toHaveBeenLastCalledWith(7));
    view.unmount();

    mocks.anthropicBilling.mockResolvedValue({ status: { ...status, configured: false, keyHint: null, upstream: [] }, days: [] });
    const empty = render(<SystemAnalyticsWorkspace />);
    expect(await screen.findByText(/Save an Anthropic Admin API key in Space Gateway/)).toBeTruthy();
    empty.unmount();

    mocks.anthropicBilling.mockRejectedValue(new Error("Administrator permissions are required."));
    render(<SystemAnalyticsWorkspace />);
    expect(await screen.findAllByText("gpt-5.6-sol")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Anthropic bill" })).toBeNull();
  });

  it("sums models across providers, excludes duplicate reasoning, and updates the selected model across periods", async () => {
    const base = createDemoFixture().systemAnalyticsModels;
    const row = base.models[0];
    mocks.models.mockImplementation(async (range) => {
      const scale = range === "7d" ? 2 : 1;
      return { ...base, range, models: [
        { ...row, modelId: "shared-model", providerId: "provider-a", tokensIn: 100 * scale, tokensOut: 20 * scale, tokensReasoning: 10 * scale },
        { ...row, modelId: "shared-model", providerId: "provider-b", tokensIn: 200 * scale, tokensOut: 30 * scale, tokensReasoning: 15 * scale },
        { ...row, modelId: "other-model", providerId: "provider-a", tokensIn: 5 * scale, tokensOut: 5 * scale, tokensReasoning: 0 },
        { ...row, modelId: "unknown-model", providerId: "provider-a", tokensIn: null, tokensOut: null, tokensReasoning: null }
      ] };
    });
    render(<SystemAnalyticsWorkspace />);
    const totals = await screen.findByRole("region", { name: "Period token totals" });
    expect(within(totals).getByText("360")).toBeTruthy();
    const shared = screen.getByRole("button", { name: "View token usage for shared-model" });
    expect(within(shared).getByText("350 tokens")).toBeTruthy();
    expect(within(screen.getByRole("button", { name: "View token usage for unknown-model" })).getByText("— tokens")).toBeTruthy();
    fireEvent.click(shared);
    expect(screen.queryByRole("button", { name: "View token usage for other-model" })).toBeNull();
    expect(screen.getAllByRole("row")).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "7 days" }));
    expect(await screen.findByText("700 tokens")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Period token totals" })).getByText("720")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "All models" }));
    expect(screen.getByRole("button", { name: "View token usage for other-model" })).toBeTruthy();
  });

  it("refreshes only on explicit action and sorts every model column", async () => {
    render(<SystemAnalyticsWorkspace />);
    await screen.findByRole("button", { name: "Total tokens" });
    await waitFor(() => expect(new Set(mocks.models.mock.calls.map(([range]) => range)).size).toBe(5));
    const calls = mocks.models.mock.calls.length;
    vi.useFakeTimers();
    try {
      await act(async () => { await vi.advanceTimersByTimeAsync(31000); document.dispatchEvent(new Event("visibilitychange")); });
      expect(mocks.models).toHaveBeenCalledTimes(calls);
    } finally { vi.useRealTimers(); }
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(mocks.models).toHaveBeenCalledTimes(calls + 1));
    for (const label of ["Provider / model", "Coverage", "Sessions / active", "Completed / aborted", "Total tokens", "Tokens in / out / reasoning", "TTFT", "Duration", "Tok/s", "Last activity"]) {
      const button = screen.getByRole("button", { name: label });
      fireEvent.click(button);
      expect(button.closest("th")?.getAttribute("aria-sort")).toBe("ascending");
      fireEvent.click(button);
      expect(button.closest("th")?.getAttribute("aria-sort")).toBe("descending");
    }
  });

  it("shows a period already read at once, while its fresh figures load", async () => {
    render(<SystemAnalyticsWorkspace />);
    // After the first period the others are read from the server's cache.
    await waitFor(() => expect(mocks.models).toHaveBeenCalledWith("30d", "all", false));
    await screen.findByText(/^Updated /);
    mocks.models.mockImplementation(() => new Promise(() => undefined));
    fireEvent.click(screen.getByRole("button", { name: "7 days" }));
    expect(screen.getByText("All models · Last 7 days")).toBeTruthy();
    expect(screen.getByText("Updating…")).toBeTruthy();
  });

  it("hides zero-token models and providers without changing period totals", async () => {
    const fixture = createDemoFixture().systemAnalyticsModels;
    const model = fixture.models[0]!;
    const provider = fixture.providers[0]!;
    mocks.models.mockImplementation(async range => ({ ...fixture, range,
      models: [
        { ...model, modelId: "used-model", tokensIn: 10, tokensOut: 2 },
        { ...model, modelId: "zero-model", tokensIn: 0, tokensOut: 0 }
      ],
      providers: [
        { ...provider, providerId: "used-provider", tokensIn: 10, tokensOut: 2 },
        { ...provider, providerId: "zero-provider", tokensIn: 0, tokensOut: 0 }
      ]
    }));
    render(<SystemAnalyticsWorkspace />);
    await screen.findByRole("button", { name: "View token usage for used-model" });
    expect(screen.queryByText("zero-model")).toBeNull();
    expect(screen.queryByText("zero-provider")).toBeNull();
    expect(within(screen.getByRole("region", { name: "Period token totals" })).getByText("12")).toBeTruthy();
    expect(screen.getAllByRole("row")).toHaveLength(2);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    const fixture = createDemoFixture();
    mocks.models.mockImplementation(async (range) => ({ ...fixture.systemAnalyticsModels, range }));
    mocks.anthropicBilling.mockRejectedValue(new Error("Administrator permissions are required."));
  });
});
