import { expect, it } from "vitest";
import type { NousGoal, NousProgram, NousScore } from "@space/contracts";
import { tickSnapshot } from "../src/nous/step-snapshot.js";
import type { NousTokens } from "../src/nous/tokens.js";
import type { NousLoadSummary } from "../src/nous/utilization.js";

// Plan clipboard:ctLH0WLP19Wf A1: each tick carries load, score and quotas, so the step log shows what Nous saw next to what it did.
it("puts load parts, the quota line, the worst score parts and the spend mode on a tick, and nothing it does not know", () => {
  const load = { overall: 39.4, target: 90, level: "CALM", limit: null, parts: [
    { key: "cpu", label: "CPU", percent: 59.2, detail: "20 cores" },
    { key: "tokens", label: "Tokens", percent: 95, detail: "quota used: Claude Max 84% · Codex 100% · Gemini 100%" },
    { key: "panes", label: "CLI panes", percent: 39, detail: "13 of 33 working, 5 parked" },
    { key: "helpers", label: "Helpers", percent: null, detail: "0 of 5 slots" }] } as unknown as NousLoadSummary;
  const score = { score: -170.4, breakdown: [{ label: "Goals", points: -304, detail: "10 active · unmet days, no progress and overdue" }, { label: "Open requests", points: -114, detail: "5 open" },
    { label: "Idle open panes", points: -72, detail: "2 panes idle past 60 min" }, { label: "Daily Nous errors", points: -63, detail: "Today: 3 · 7 d: 31" }, { label: "Requests done", points: 147, detail: "x" }] } as unknown as NousScore;
  const spend = { mode: "LOW", noRoom: ["codex", "gemini"], budget: { budgetUsd: 1000, spentUsd: 1002.57 }, lastHour: { costUsd: 13.456, turns: 30, unpricedTurns: 0 } } as unknown as NousTokens;
  expect(tickSnapshot(load, score, spend)).toEqual({
    load: { overall: 39, target: 90, level: "CALM", limit: null, parts: { cpu: 59, tokens: 95, panes: 39, helpers: null },
      quota: "quota used: Claude Max 84% · Codex 100% · Gemini 100%", panes: "13 of 33 working, 5 parked", helpers: "0 of 5 slots" },
    // Queue 3/12 REVIEW: every negative part (a top-3 cut hid Daily Nous errors from the step log) with what the score's window counts.
    score: { points: -170, worst: ["Goals -304", "Open requests -114", "Idle open panes -72", "Daily Nous errors -63"],
      why: { Goals: "10 active · unmet days, no progress and overdue", "Open requests": "5 open", "Idle open panes": "2 panes idle past 60 min", "Daily Nous errors": "Today: 3 · 7 d: 31" } },
    spend: { mode: "LOW", noRoom: ["codex", "gemini"], budgetUsd: 1000, spentUsd: 1002.57, lastHourUsd: 13.46 } });
  expect(tickSnapshot(null, null, null)).toEqual({});
});

// A5+A6: a goal's wait, and the programs past their reply date or due to re-apply, also the ones no turn touched.
it("carries each ACTIVE goal's wait and the programs that are due", () => {
  const now = Date.parse("2026-11-30T12:00:00.000Z");
  const goals = [{ id: "nous_goal:91e45be1", lastWorkedAt: "2026-11-30T10:00:00.000Z", limit: null, waitsOn: { kind: "DATE", what: "x", until: "2026-12-01T02:30:00Z" } },
    { id: "nous_goal:27387eef", lastWorkedAt: null, limit: null, waitsOn: null }] as unknown as NousGoal[];
  const program = (id: string, page: string, status: string, expectedReplyBy: string | null, reapply: NousProgram["reapply"] = null) => ({ id, page, status, expectedReplyBy, reapply }) as unknown as NousProgram;
  const programs = [program("nvidia", "startup", "APPLIED", "2026-11-29T00:00:00Z"), program("aws", "startup", "IN_PROGRESS", "2026-12-05T00:00:00Z"), program("zai", "startup", "APPLIED", "2026-11-30T00:00:00Z"),
    program("awin", "affiliate", "APPROVED", null), program("temu", "affiliate", "REJECTED", null, { needed: true, why: "new site", when: "2026-11-30T00:00:00Z" })];
  expect(tickSnapshot(null, null, null, goals, programs, now)).toEqual({
    goals: [{ id: "nous_goal:91e45be1", lastWorkedAt: "2026-11-30T10:00:00.000Z", until: null, waits: "DATE until 2026-12-01T02:30:00Z" },
      { id: "nous_goal:27387eef", lastWorkedAt: null, until: null, waits: null }],
    programsDue: ["startup/nvidia reply overdue", "affiliate/temu re-apply due"] });
});
