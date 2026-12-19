import type { GatewaySavingsDailyRow } from "@space/db";

/**
 * Work done per token (operator 18/12 15:50Z, plan clipboard:TSRt6U3FDZof step 14): work units (WU) per UTC day from records that
 * already exist — plan steps completed that day, distinct tickets in that day's DONE reports, DONE reports with no plan and no ticket —
 * against the gateway's $ and tokens that day; FAILED reports per WU is the quality counterweight. Read only.
 */
export interface WorkUnitsInput {
  steps: Array<{ status: string; completedAt?: string | null }>;
  reports: Array<{ at: string; status: string; planId: string | null; ticket: string | null }>;
  projects: Array<Pick<GatewaySavingsDailyRow, "day" | "project" | "costUsd" | "inputTokens" | "outputTokens">>;
}

export interface WorkUnitsDay { day: string; wu: number; steps: number; tickets: number; other: number; failed: number; usd: number; paneUsd: number; tokens: number }

export function workUnitsDay({ steps, reports, projects }: WorkUnitsInput, day: string): WorkUnitsDay {
  const done = reports.filter((report) => report.at.startsWith(day) && report.status === "DONE");
  const stepCount = steps.filter((step) => step.status === "COMPLETED" && step.completedAt?.startsWith(day)).length;
  const tickets = new Set(done.flatMap((report) => report.ticket ? [report.ticket] : [])).size;
  const other = done.filter((report) => !report.planId && !report.ticket).length;
  const rows = projects.filter((row) => row.day === day);
  return { day, wu: stepCount + tickets + other, steps: stepCount, tickets, other,
    failed: reports.filter((report) => report.at.startsWith(day) && report.status === "FAILED").length,
    usd: rows.reduce((sum, row) => sum + row.costUsd, 0), paneUsd: rows.filter((row) => row.project.startsWith("pane:")).reduce((sum, row) => sum + row.costUsd, 0),
    tokens: rows.reduce((sum, row) => sum + row.inputTokens + row.outputTokens, 0) };
}

export function workUnitsText(entry: WorkUnitsDay): string {
  const per = (value: number) => entry.wu ? value / entry.wu : null;
  const usd = per(entry.usd), mtok = per(entry.tokens / 1e6), failed = per(entry.failed);
  return `${entry.day} ${entry.wu} WU (${entry.steps} steps, ${entry.tickets} tickets, ${entry.other} other DONE), $${entry.usd.toFixed(0)} → `
    + (usd === null ? "no WU" : `$${usd.toFixed(2)}/WU (panes $${per(entry.paneUsd)!.toFixed(2)}), ${mtok!.toFixed(1)}M tokens/WU, ${entry.failed} FAILED (${failed!.toFixed(2)}/WU)`);
}

/** The daily REVIEW's reads for `day` and the day before; a failed read leaves the line out, never the review. */
export const readWorkUnits = (day: string, plans: () => Promise<Array<{ steps: WorkUnitsInput["steps"] }>>, outcomes: (since: string) => Promise<WorkUnitsInput["reports"]>) =>
  Promise.all([plans(), outcomes(new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString())])
    .then(([all, reports]): Omit<WorkUnitsInput, "projects"> => ({ steps: all.flatMap((plan) => plan.steps), reports })).catch(() => undefined);
