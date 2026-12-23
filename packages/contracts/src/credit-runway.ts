import type { NousProgram } from "./nous-programs.js";

/**
 * Credits runway (operator 20/12): each approved program's credit line, its spend per day so far, when it runs out against when it expires,
 * the daily spend that lasts to expiry and the date to pause until. One reading for the Nous › Credits tab and `space_programs runway`.
 */
export type CreditRunwayVerdict = "RUNS_OUT_EARLY" | "UNDERUSED" | "ON_TRACK" | "NO_END" | "NOT_MEASURED";
export interface CreditRunwayLine {
  programId: string; parent: string; program: string; project: string | null; what: string; currency: string | null;
  total: number; used: number | null; usedPercent: number | null; startAt: string | null; endAt: string | null; usageAt: string | null;
  /** Average spend per day from the start to the reading. shortcut: an average since the start, so a pause shows only slowly; a daily usage history gives the recent pace. */
  perDay: number | null; runOutAt: string | null; daysLeft: number | null;
  /** The spend per day that uses what is left by the expiry. */
  targetPerDay: number | null; projectedPercent: number | null;
  /** Paused until this day, then spent at today's pace, the credit lasts exactly to its expiry. */
  pauseUntil: string | null; stale: boolean; verdict: CreditRunwayVerdict;
}

const DAY = 86_400_000;
/** The goal: spend at least this share of a grant before it expires, without running out early. */
export const CREDIT_RUNWAY_GOAL_PERCENT = 80;
/** Readings older than this are flagged: the meters run daily, so two days means one missed. */
const STALE_DAYS = 2;
/** Running out this close to the expiry still counts as on track. */
const EARLY_SLACK_DAYS = 3;

const iso = (ms: number) => new Date(ms).toISOString();
const time = (value: string | null | undefined) => (value ? Date.parse(value) : Number.NaN);

/** The approved programs' credit lines (ACTIVE, with a total, not a monthly seat, not expired), or their amount when none, soonest trouble first. */
export function creditRunway(programs: NousProgram[], now = Date.now()): CreditRunwayLine[] {
  const lines: CreditRunwayLine[] = [];
  for (const program of programs) {
    if (program.status !== "APPROVED") continue;
    const counted = (line: NousProgram["benefits"][number]) => line.status === "ACTIVE" && typeof line.total?.value === "number" && line.total.value > 0 && !!line.total.currency;
    // Operator 21/12 (AWS, UpCloud, B2 missing): a money program in use with no active credit line still shows, from its amount, until it gets one.
    const fallback = !program.benefits.some(counted) && program.givesMoney === true && program.usage?.state !== "UNUSED" && (program.amount?.value ?? 0) > 0 && program.amount?.currency
      ? [{ what: program.amount!.text, status: "ACTIVE", total: program.amount, used: null, remaining: null, usageAt: null, validUntil: null, since: null, perMonth: null } as unknown as NousProgram["benefits"][number]] : [];
    for (const line of [...program.benefits, ...fallback]) {
      const total = line.total?.value;
      // A seat or subscription (perMonth) accrues month by month, and a total without a currency is a count (course codes): neither has a runway.
      if (line.status !== "ACTIVE" || typeof total !== "number" || total <= 0 || !line.total?.currency || typeof line.perMonth?.value === "number") continue;
      const end = time(line.validUntil ?? program.validUntil), start = time(line.since ?? program.decidedAt ?? program.appliedAt);
      if (end <= now) continue;
      const used = line.used?.value ?? (typeof line.remaining?.value === "number" ? total - line.remaining.value : null);
      const at = time(line.usageAt);
      const base = { programId: program.id, parent: program.parent, program: program.program, project: program.project, what: line.what,
        currency: line.total?.currency ?? null, total, used, usedPercent: used === null ? null : Math.min(100, Math.max(0, (used / total) * 100)),
        startAt: Number.isNaN(start) ? null : iso(start), endAt: Number.isNaN(end) ? null : iso(end), usageAt: line.usageAt,
        daysLeft: Number.isNaN(end) ? null : (end - now) / DAY, stale: Number.isNaN(at) || now - at > STALE_DAYS * DAY };
      if (used === null || Number.isNaN(at) || Number.isNaN(start) || at <= start) {
        lines.push({ ...base, perDay: null, runOutAt: null, targetPerDay: null, projectedPercent: null, pauseUntil: null, verdict: "NOT_MEASURED" });
        continue;
      }
      const left = Math.max(0, total - used), perDay = used / Math.max(1, (at - start) / DAY);
      const runOut = perDay > 0 ? at + (left / perDay) * DAY : Number.NaN;
      if (Number.isNaN(end)) {
        lines.push({ ...base, perDay, runOutAt: Number.isNaN(runOut) ? null : iso(runOut), targetPerDay: null, projectedPercent: null, pauseUntil: null, verdict: "NO_END" });
        continue;
      }
      const projectedPercent = Math.min(100, ((used + perDay * ((end - at) / DAY)) / total) * 100);
      const early = !Number.isNaN(runOut) && runOut < end - EARLY_SLACK_DAYS * DAY;
      // runOutAt only before the expiry: later, the expiry ends it first.
      lines.push({ ...base, perDay, runOutAt: Number.isNaN(runOut) || runOut >= end ? null : iso(runOut), targetPerDay: left / Math.max(1, (end - now) / DAY), projectedPercent,
        pauseUntil: early ? iso(Math.max(now, end - (left / perDay) * DAY)) : null,
        verdict: early ? "RUNS_OUT_EARLY" : projectedPercent < CREDIT_RUNWAY_GOAL_PERCENT ? "UNDERUSED" : "ON_TRACK" });
    }
  }
  const order: Record<CreditRunwayVerdict, number> = { RUNS_OUT_EARLY: 0, UNDERUSED: 1, NOT_MEASURED: 2, NO_END: 3, ON_TRACK: 4 };
  const soon = (line: CreditRunwayLine) => time(line.runOutAt ?? line.endAt) || Number.MAX_SAFE_INTEGER;
  return lines.sort((a, b) => order[a.verdict] - order[b.verdict] || soon(a) - soon(b));
}
