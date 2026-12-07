import type { NousGoal, NousLoadPart, NousProgram, NousScore } from "@space/contracts";
import type { NousTokens } from "./tokens.js";
import { reapplyDue } from "./program-round.js";
import { replyOverdue } from "./programs.js";

// The load summary by shape: utilization.ts re-exports this file, so importing its type back would be a module cycle.
type LoadSeen = { overall: number; target: number; level: string; limit: unknown; parts: NousLoadPart[] };

/**
 * Plan clipboard:ctLH0WLP19Wf A1 (operator 30/11 «ελεγχει το load - score - quotas»): what Nous saw at each standing tick, so the step log
 * shows load, score and quotas next to what Nous did with them. Numbers and short labels only; the reader prints them per hour.
 */
export function tickSnapshot(load: LoadSeen | null, score: NousScore | null, spend: NousTokens | null, goals: NousGoal[] | null = null,
  programs: NousProgram[] | null = null, now = Date.now()): Record<string, unknown> {
  const today = new Date(now).toISOString().slice(0, 10);
  const part = (key: string) => load?.parts.find((entry) => entry.key === key);
  return {
    ...(load ? { load: { overall: Math.round(load.overall), target: load.target, level: load.level, limit: load.limit,
      parts: Object.fromEntries(load.parts.map((entry) => [entry.key, entry.percent === null ? null : Math.round(entry.percent)])),
      quota: part("tokens")?.detail ?? null, panes: part("panes")?.detail ?? null, helpers: part("helpers")?.detail ?? null } } : {}),
    // Queue 3/12 REVIEW (score and step log disagreed on Goals, Daily Nous errors): every negative part with what its window counts, so B10 shows it.
    ...(score ? { score: { points: Math.round(score.score), worst: score.breakdown.filter((row) => row.points < 0).map((row) => `${row.label} ${Math.round(row.points)}`),
      why: Object.fromEntries(score.breakdown.filter((row) => row.points < 0).map((row) => [row.label, row.detail])) } } : {}),
    ...(spend ? { spend: { mode: spend.mode, noRoom: spend.noRoom ?? [], budgetUsd: spend.budget?.budgetUsd ?? null, spentUsd: spend.budget?.spentUsd ?? null,
      lastHourUsd: spend.lastHour ? Math.round(spend.lastHour.costUsd * 100) / 100 : null } } : {}),
    // A5: each ACTIVE goal's last GOAL turn, its deadline and what it waits on (kinds and dates only, never the operator's words).
    ...(goals ? { goals: goals.map((goal) => ({ id: goal.id, lastWorkedAt: goal.lastWorkedAt, until: goal.limit?.kind === "DATE" ? goal.limit.until : null,
      waits: goal.waitsOn ? `${goal.waitsOn.kind}${goal.waitsOn.until ? ` until ${goal.waitsOn.until}` : ""}` : null })) } : {}),
    // A6: the programs the program round pushes, by its rules (1/12: a reply due "by 1/12" read overdue at 00:00 while the round waits a day).
    ...(programs ? { programsDue: programs.filter((program) => replyOverdue(program, now) || reapplyDue(program, today))
      .map((program) => `${program.page}/${program.id}${replyOverdue(program, now) ? " reply overdue" : " re-apply due"}`) } : {})
  };
}
