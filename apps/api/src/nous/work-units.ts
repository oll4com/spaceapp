import type { NousWorkPeriod, NousWorkUnits } from "@space/contracts";
import type { GatewaySavingsDailyRow } from "@space/db";

/**
 * Work done per token (operator 18/12 15:50Z, plan clipboard:TSRt6U3FDZof steps 14-20): work units (WU) per UTC day from records that
 * already exist — plan steps completed that day, distinct tickets in that day's DONE reports, DONE reports with no plan and no ticket
 * (one per pane and text, digits aside: a routine cycle reporting the same line again is one unit) — against the gateway's $ and tokens
 * that day; FAILED reports per WU is the quality counterweight. Shown in the Load tab, the world's Utilization block, the Turbo line,
 * the Score and the daily REVIEW (operator 19/12 «να βελτιώνεται η συνολική τιμή tokens για το έργο που παράγουν»). Read only.
 */
export interface WorkUnitsInput {
  steps: Array<{ status: string; completedAt?: string | null }>;
  reports: Array<{ at: string; status: string; planId: string | null; ticket: string | null; paneId: string; summary: string }>;
  projects: Array<Pick<GatewaySavingsDailyRow, "day" | "project" | "costUsd" | "inputTokens" | "outputTokens">>;
}

export interface WorkUnitsDay { day: string; wu: number; steps: number; tickets: number; other: number; failed: number; usd: number; paneUsd: number; tokens: number }

const routine = (report: WorkUnitsInput["reports"][number]) => `${report.paneId} ${report.summary.replace(/\d+/g, "#").replace(/\s+/g, " ").trim().toLowerCase()}`;

export function workUnitsDay({ steps, reports, projects }: WorkUnitsInput, day: string): WorkUnitsDay {
  const done = reports.filter((report) => report.at.startsWith(day) && report.status === "DONE");
  const stepCount = steps.filter((step) => step.status === "COMPLETED" && step.completedAt?.startsWith(day)).length;
  const tickets = new Set(done.flatMap((report) => report.ticket ? [report.ticket] : [])).size;
  const other = new Set(done.filter((report) => !report.planId && !report.ticket).map(routine)).size;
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

const DAY_MS = 86_400_000;
const utcDay = (at: number) => new Date(at).toISOString().slice(0, 10);

/** The sum of some days as one period; the per-WU figures are null without a WU. */
export function workPeriod(days: WorkUnitsDay[]): NousWorkPeriod {
  const sum = (key: "wu" | "usd" | "tokens" | "failed") => days.reduce((total, day) => total + day[key], 0);
  const [wu, usd, tokens, failed] = [sum("wu"), sum("usd"), sum("tokens"), sum("failed")];
  return { days: days.length, wu, usd, tokens, failed, usdPerWu: wu ? usd / wu : null, mtokPerWu: wu ? tokens / 1e6 / wu : null, failedPerWu: wu ? failed / wu : null };
}

/** The Load tab's block: today so far, yesterday, the last 7 and 30 whole days, each against the period before it, and the days for a graph. */
export function workUnitsView(days: WorkUnitsDay[], now: number): NousWorkUnits {
  const before = (from: number, to: number) => days.filter((day) => day.day >= utcDay(now - from * DAY_MS) && day.day < utcDay(now - to * DAY_MS));
  const pair = (span: number, back: number) => ({ value: workPeriod(before(back + span - 1, back - 1)), previous: workPeriod(before(back + 2 * span - 1, back + span - 1)) });
  return { today: pair(1, 0), yesterday: pair(1, 1), week: pair(7, 1), month: pair(30, 1), days: days.map(({ day, wu, usd, failed }) => ({ day, wu, usd, failed })) };
}

const money = (value: number | null) => value === null ? "no WU" : `$${value.toFixed(2)}/WU`;

/** The world's Utilization line: Load is panes working; this says what that work cost a unit, so the push weighs output, not only busy panes. */
export function workUnitsWorldLine(view: NousWorkUnits): string {
  const { yesterday, week, today } = view;
  return `Work per token (WU = plan steps + tickets + other DONE; FAILED is the counterweight): yesterday ${yesterday.value.wu} WU at ${money(yesterday.value.usdPerWu)}`
    + ` (${yesterday.value.failed} FAILED), the 7 days before ${money(week.value.usdPerWu)}; today so far ${today.value.wu} WU at ${money(today.value.usdPerWu)}.`
    + " More panes busy is worth it only while $/WU holds: prefer the work that finishes steps and tickets, and stop a pane that spends without finishing.";
}

/** The Turbo line: its days (from the day it turned on) against the 7 days before. */
export function turboWorkLine(days: WorkUnitsDay[], since: string | undefined): string | null {
  if (!since || !days.length) return null;
  const start = since.slice(0, 10), earlier = utcDay(Date.parse(`${start}T00:00:00Z`) - 7 * DAY_MS);
  const on = workPeriod(days.filter((day) => day.day >= start)), off = workPeriod(days.filter((day) => day.day >= earlier && day.day < start));
  return `Turbo's yield since ${start}: ${on.wu} WU at ${money(on.usdPerWu)}, FAILED ${on.failedPerWu?.toFixed(2) ?? "–"}/WU; the 7 days before ${money(off.usdPerWu)}, FAILED ${off.failedPerWu?.toFixed(2) ?? "–"}/WU.`
    + " Turbo pays only while $/WU and FAILED/WU do not rise; if they rise, tell the operator which panes spend without finishing.";
}

/**
 * The Score's Work per token (operator 19/12): each whole UTC day, its net work (WU − FAILED) against the work its $ would have bought at the
 * $/WU of the 7 days before it, in percent × perPercent. A day that finished twice the work for its money gives +100 × perPercent; a day of no
 * work, −100 × perPercent. Days with no spend or no baseline are left out.
 */
export function workUnitsScore(days: WorkUnitsDay[], perPercent: number, inWindow: (day: string) => boolean, today: string) {
  return days.filter((day) => day.day < today && inWindow(day.day) && day.usd > 0).flatMap((day) => {
    const base = workPeriod(days.filter((entry) => entry.day < day.day && entry.day >= utcDay(Date.parse(`${day.day}T00:00:00Z`) - 7 * DAY_MS)));
    if (!base.usdPerWu) return [];
    const percent = (Math.max(0, day.wu - day.failed) / (day.usd / base.usdPerWu) - 1) * 100;
    return [{ day: day.day, percent, points: Math.round(percent * perPercent * 10) / 10,
      text: `${day.wu} WU − ${day.failed} FAILED for $${day.usd.toFixed(0)} (${money(day.wu ? day.usd / day.wu : null)}) against ${money(base.usdPerWu)} the 7 days before` }];
  });
}

export interface WorkUnitsDeps {
  plans(owner: string): Promise<Array<{ steps: WorkUnitsInput["steps"] }>>;
  outcomes(owner: string, since: string): Promise<WorkUnitsInput["reports"]>;
  /** The gateway's daily rollup rows from a UTC day on; absent without a gateway. */
  costs?(fromDay: string): Promise<WorkUnitsInput["projects"]>;
  now?(): number;
  warn?(error: unknown): void;
}

/** 38 days: the Load tab's 30 and the 7 before the Score's first day. */
export const WORK_UNITS_DAYS = 38;
const KEEP_MS = 10 * 60_000;

/** One read per owner every 10 minutes (plans, reports and the gateway rollup), shared by the Load tab, the world, the Score and the review. */
export function createWorkUnits(deps: WorkUnitsDeps) {
  const now = deps.now ?? Date.now;
  const kept = new Map<string, { at: number; days: WorkUnitsDay[] }>();
  const reading = new Map<string, Promise<WorkUnitsDay[]>>();
  const read = (owner: string) => reading.get(owner) ?? reading.set(owner, (async () => {
    const at = now(), from = utcDay(at - (WORK_UNITS_DAYS - 1) * DAY_MS);
    const [plans, reports, projects] = await Promise.all([deps.plans(owner), deps.outcomes(owner, `${from}T00:00:00.000Z`), deps.costs?.(from) ?? []]);
    const input = { steps: plans.flatMap((plan) => plan.steps), reports, projects };
    const days = Array.from({ length: WORK_UNITS_DAYS }, (_, index) => workUnitsDay(input, utcDay(at - (WORK_UNITS_DAYS - 1 - index) * DAY_MS)));
    kept.set(owner, { at, days });
    return days;
  })().finally(() => reading.delete(owner))).get(owner)!;
  /** The days, oldest first, today last; a failed read keeps the last days (none before the first). */
  const days = async (owner: string): Promise<WorkUnitsDay[]> => {
    const entry = kept.get(owner);
    if (entry && now() - entry.at < KEEP_MS) return entry.days;
    return read(owner).catch((error) => { deps.warn?.(error); return entry?.days ?? []; });
  };
  /** The last days without waiting (null before the first read); a stale entry starts a read for the next caller. */
  const cached = (owner: string): WorkUnitsDay[] | null => {
    const entry = kept.get(owner);
    if (!entry || now() - entry.at >= KEEP_MS) void days(owner);
    return entry?.days ?? null;
  };
  return { days, cached, view: (owner: string): NousWorkUnits | null => { const known = cached(owner); return known ? workUnitsView(known, now()) : null; } };
}
export type WorkUnitsMonitor = ReturnType<typeof createWorkUnits>;
