import { describe, expect, it, vi } from "vitest";
import { createWorkUnits, turboWorkLine, workUnitsDay, workUnitsScore, workUnitsText, workUnitsView, workUnitsWorldLine, type WorkUnitsDay } from "../src/nous/work-units.js";

const report = (at: string, status: string, planId: string | null, ticket: string | null, summary = "done", paneId = "pane:a") => ({ at, status, planId, ticket, paneId, summary });
const day = (date: string, wu: number, usd: number, failed = 0): WorkUnitsDay => ({ day: date, wu, steps: wu, tickets: 0, other: 0, failed, usd, paneUsd: usd, tokens: usd * 1e6 });

describe("work units per token (plan clipboard:TSRt6U3FDZof steps 14-20)", () => {
  const input = {
    steps: [{ status: "COMPLETED", completedAt: "2026-12-18T03:00:00.000Z" }, { status: "COMPLETED", completedAt: "2026-12-17T23:00:00.000Z" }, { status: "RUNNING", completedAt: null }],
    reports: [
      report("2026-12-18T04:00:00.000Z", "DONE", "clipboard:p", "q-1"),
      report("2026-12-18T05:00:00.000Z", "DONE", "clipboard:p", "q-1"),
      report("2026-12-18T06:00:00.000Z", "DONE", null, null, "Security Copilot: discovery 36 hosts"),
      // 19/12: a routine cycle reporting the same line again (digits aside) is one unit, not one a cycle.
      report("2026-12-18T06:10:00.000Z", "DONE", null, null, "Security Copilot: discovery 37 hosts"),
      report("2026-12-18T06:30:00.000Z", "DONE", "clipboard:p", null),
      report("2026-12-18T07:00:00.000Z", "FAILED", null, null)],
    projects: [{ day: "2026-12-18", project: "pane:a", costUsd: 30, inputTokens: 5e6, outputTokens: 1e6 }, { day: "2026-12-18", project: "nous", costUsd: 10, inputTokens: 2e6, outputTokens: 0 },
      { day: "2026-12-17", project: "nous", costUsd: 99, inputTokens: 9e6, outputTokens: 0 }]
  };
  it("counts steps, distinct tickets and plan-less DONEs (one per pane and text) of the day against that day's cost", () => {
    const entry = workUnitsDay(input, "2026-12-18");
    expect(entry).toEqual({ day: "2026-12-18", wu: 3, steps: 1, tickets: 1, other: 1, failed: 1, usd: 40, paneUsd: 30, tokens: 8e6 });
    expect(workUnitsText(entry)).toBe("2026-12-18 3 WU (1 steps, 1 tickets, 1 other DONE), $40 → $13.33/WU (panes $10.00), 2.7M tokens/WU, 1 FAILED (0.33/WU)");
  });
  it("says no WU instead of dividing by zero", () => {
    expect(workUnitsText(workUnitsDay({ steps: [], reports: [], projects: input.projects }, "2026-12-17"))).toBe("2026-12-17 0 WU (0 steps, 0 tickets, 0 other DONE), $99 → no WU");
  });

  const days = [...Array.from({ length: 7 }, (_, index) => day(`2026-12-1${index}`, 10, 50, 2)), day("2026-12-17", 10, 50, 1), day("2026-12-18", 40, 100), day("2026-12-19", 5, 20)];
  const now = Date.parse("2026-12-19T10:00:00Z");
  it("gives the Load tab today, yesterday, 7 and 30 days, each against the period before", () => {
    const view = workUnitsView(days, now);
    expect(view.yesterday.value).toMatchObject({ days: 1, wu: 40, usd: 100, usdPerWu: 2.5 });
    expect(view.yesterday.previous).toMatchObject({ wu: 10, usdPerWu: 5 });
    expect(view.today.value).toMatchObject({ wu: 5, usdPerWu: 4 });
    expect(view.week.value).toMatchObject({ days: 7, wu: 100, usd: 400 });
    expect(view.days).toHaveLength(10);
    expect(workUnitsWorldLine(view)).toContain("yesterday 40 WU at $2.50/WU (0 FAILED), the 7 days before $4.00/WU; today so far 5 WU at $4.00/WU.");
  });
  it("scores each whole day's net work against what its $ bought at the 7 days before's $/WU", () => {
    const scored = workUnitsScore(days, 0.5, (date) => date >= "2026-12-17", "2026-12-19");
    // 18/12: 40 WU for $100 at $5/WU before = 20 expected → +100 % → +50; 17/12: 9 net for $50 at $5/WU = 10 expected → −10 % → −5; today is left out.
    expect(scored.map((entry) => [entry.day, entry.points])).toEqual([["2026-12-17", -5], ["2026-12-18", 50]]);
    expect(workUnitsScore([day("2026-12-18", 0, 10)], 0.5, () => true, "2026-12-19")).toEqual([]);
  });
  it("judges Turbo by its days against the 7 before it", () => {
    expect(turboWorkLine(days, "2026-12-18T09:00:00.000Z")).toContain("since 2026-12-18: 45 WU at $2.67/WU, FAILED 0.00/WU; the 7 days before $5.00/WU, FAILED 0.19/WU.");
    expect(turboWorkLine(days, undefined)).toBeNull();
    expect(turboWorkLine([], "2026-12-18T09:00:00.000Z")).toBeNull(); // before the first read, no line rather than "0 WU"
  });
  it("reads once per 10 minutes per owner and keeps the last days when a read fails", async () => {
    let at = now;
    const plans = vi.fn(async () => [{ steps: input.steps }]);
    const outcomes = vi.fn(async () => input.reports);
    const monitor = createWorkUnits({ plans, outcomes, costs: async () => input.projects, now: () => at });
    expect(monitor.cached("user:a")).toBeNull();
    const read = await monitor.days("user:a");
    expect(read).toHaveLength(38);
    expect(read.at(-2)).toMatchObject({ day: "2026-12-18", wu: 3 });
    await monitor.days("user:a");
    expect(plans).toHaveBeenCalledTimes(1); // cached() started the read, days() joined it, the next one was kept
    at += 11 * 60_000;
    outcomes.mockRejectedValueOnce(new Error("db down"));
    expect(await monitor.days("user:a")).toBe(read);
    expect(monitor.view("user:a")?.days).toHaveLength(38);
  });
});
