import { describe, expect, it } from "vitest";
import { workUnitsDay, workUnitsText } from "../src/nous/work-units.js";

describe("work units per token (plan clipboard:TSRt6U3FDZof step 14)", () => {
  const input = {
    steps: [{ status: "COMPLETED", completedAt: "2026-12-18T03:00:00.000Z" }, { status: "COMPLETED", completedAt: "2026-12-17T23:00:00.000Z" }, { status: "RUNNING", completedAt: null }],
    reports: [
      { at: "2026-12-18T04:00:00.000Z", status: "DONE", planId: "clipboard:p", ticket: "q-1" },
      { at: "2026-12-18T05:00:00.000Z", status: "DONE", planId: "clipboard:p", ticket: "q-1" },
      { at: "2026-12-18T06:00:00.000Z", status: "DONE", planId: null, ticket: null },
      { at: "2026-12-18T06:30:00.000Z", status: "DONE", planId: "clipboard:p", ticket: null },
      { at: "2026-12-18T07:00:00.000Z", status: "FAILED", planId: null, ticket: null }],
    projects: [{ day: "2026-12-18", project: "pane:a", costUsd: 30, inputTokens: 5e6, outputTokens: 1e6 }, { day: "2026-12-18", project: "nous", costUsd: 10, inputTokens: 2e6, outputTokens: 0 },
      { day: "2026-12-17", project: "nous", costUsd: 99, inputTokens: 9e6, outputTokens: 0 }]
  };
  it("counts steps, distinct tickets and plan-less DONEs of the day against that day's cost", () => {
    const day = workUnitsDay(input, "2026-12-18");
    expect(day).toEqual({ day: "2026-12-18", wu: 3, steps: 1, tickets: 1, other: 1, failed: 1, usd: 40, paneUsd: 30, tokens: 8e6 });
    expect(workUnitsText(day)).toBe("2026-12-18 3 WU (1 steps, 1 tickets, 1 other DONE), $40 → $13.33/WU (panes $10.00), 2.7M tokens/WU, 1 FAILED (0.33/WU)");
  });
  it("says no WU instead of dividing by zero", () => {
    expect(workUnitsText(workUnitsDay({ steps: [], reports: [], projects: input.projects }, "2026-12-17"))).toBe("2026-12-17 0 WU (0 steps, 0 tickets, 0 other DONE), $99 → no WU");
  });
});
