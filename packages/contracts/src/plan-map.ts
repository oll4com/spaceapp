import { z } from "zod";
import { needsYouFieldSchema } from "./notifications.js";

/**
 * Plan map (operator request 2026-10-25): what a plan waits on, the plans it depends on and the date it must keep, so the
 * Nous dock and Nous's world show one picture of every plan. A wait on another plan is `dependsOn`, never `waitsOn`.
 * A leaf module: schemas.ts and nous.ts both import it (an import from schemas.ts into nous.ts made a cycle, 2026-10-25).
 */
export const planWaitsOnKindSchema = z.enum(["OPERATOR", "DATE", "PROMOTE", "THIRD_PARTY", "PLAN", "NOUS", "SERVER"]);
export type PlanWaitsOnKind = z.infer<typeof planWaitsOnKindSchema>;
/**
 * An OPERATOR wait's ask (operator 30/11, plan clipboard:_PGpeausc0_y «δεν καταλαβαινω τι θελεις να κανω»): the one thing he does or
 * answers, in his language; how he answers (DONE his hands at `url` with `steps`, APPROVE yes/no, TEXT he types it, CODE a one-time code);
 * the plan step that waits on it.
 * Space's plan card shows exactly this (plan-needs-you.ts).
 */
export const planWaitAskSchema = z.object({
  question: z.string().trim().min(1).max(300),
  answer: z.enum(["DONE", "APPROVE", "TEXT", "CODE"]),
  step: z.number().int().positive().optional(),
  // DONE (his hands): the exact page and the numbered steps there (lessons-1101-hands-card-recommend: he answered "open the exact page first").
  url: z.string().trim().url().startsWith("https://").optional(),
  steps: z.array(z.string().trim().min(1).max(200)).max(8).optional(),
  // TEXT with 2+ values (weight, age…): one box each (operator 30/11 nous_msg:81dbd065).
  fields: z.array(needsYouFieldSchema).min(1).optional()
}).strict().refine((ask) => !ask.fields || ask.answer === "TEXT", { message: "fields only with answer TEXT", path: ["fields"] });
export type PlanWaitAsk = z.infer<typeof planWaitAskSchema>;
/**
 * What holds a wait on a clock (a plan's or goal's DATE wait, a follow-up on a time): declared by whoever sets it, never read from its words
 * (no-text-heuristics.md). PANE_TURN is a job a pane runs; QUOTA_RESET a provider pool or a site's cap that is used up.
 */
export const WAIT_HOLDS = ["TIME", "TICKET", "PANE_TURN", "OPERATOR", "THIRD_PARTY", "QUOTA_RESET"] as const;
export const waitHoldSchema = z.enum(WAIT_HOLDS);
export type WaitHold = z.infer<typeof waitHoldSchema>;
/** The provider pools (tokens.ts keys) a pane's work can run on. */
export const waitPoolsSchema = z.array(z.enum(["claude", "codex", "gemini"])).min(1);
export type WaitPools = z.infer<typeof waitPoolsSchema>;
export const planWaitsOnSchema = z.object({
  kind: planWaitsOnKindSchema,
  // Whole since 31/10 (was 200): what a plan or goal waits on is stored as JSON, with no column bound.
  what: z.string().trim().min(1),
  until: z.string().datetime({ offset: true }).nullable().default(null),
  ask: planWaitAskSchema.optional(),
  hold: waitHoldSchema.optional().describe("With DATE, required over an hour: what holds it until then. TIME: a fixed date or hour; TICKET: a merge-queue ticket (its q- id in what); PANE_TURN: a job the plan's pane runs; OPERATOR; THIRD_PARTY; QUOTA_RESET: a used-up cap or quota (give pools when it is a provider's)."),
  pools: waitPoolsSchema.optional().describe("With hold QUOTA_RESET on a provider: every pool that can do this work (claude, codex, gemini; code is never gemini). When one has room now, the work runs there instead of waiting.")
  // Nous review 05/12 (space_goal_update, "expected object"): a string has no kind to guess, so the refusal names the shape.
}, { error: (issue) => issue.code === "invalid_type" ? `takes {"kind": "${planWaitsOnKindSchema.options.join("|")}", "what": "the words", "until": "ISO date (DATE)"}, not a string` : undefined }).strict();
export type PlanWaitsOn = z.infer<typeof planWaitsOnSchema>;
/** The progress-update keys that change only the plan map and the model it needs: allowed on a managed plan too (its execution owns the rest). */
export const PLAN_MAP_KEYS = ["dependsOn", "dueAt", "waitsOn", "parked", "minimumModel", "minimumReasoning"] as const;

/**
 * Parked plans (operator 13/11 nous_msg:4080b166, plan clipboard:7S_jA46vDkU9): why a plan is parked (open, or closed with work left)
 * and what must happen for it to resume. Space checks the machine checks on the standing tick and resumes the plan when all are met;
 * MANUAL ones Nous records MET with evidence. `who` does it (DATE and PLAN do themselves).
 */
export const planResumeWhoSchema = z.enum(["NOUS", "AGENT", "OPERATOR", "THIRD_PARTY", "DATE", "PLAN", "PROMOTE"]);
export type PlanResumeWho = z.infer<typeof planResumeWhoSchema>;
const resumeTime = z.string().datetime({ offset: true });
export const planResumeCheckSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("DATE"), at: resumeTime }).strict(),
  /** Met when that plan is completed and not itself parked. */
  z.object({ kind: z.literal("PLAN"), planId: z.string().trim().min(1) }).strict(),
  /** Met when the merge-queue ticket is DEPLOYED on dev, or (on: stable) its commit is on stable's main. */
  z.object({ kind: z.literal("TICKET"), ticket: z.string().trim().regex(/^q-\d{8}-\d{6}-[0-9a-f]{4}$/), on: z.enum(["dev", "stable"]).default("dev") }).strict(),
  /** Met when the Nous decision is no longer OPEN. */
  z.object({ kind: z.literal("DECISION"), id: z.string().trim().min(1) }).strict(),
  z.object({ kind: z.literal("MANUAL") }).strict()
]);
export type PlanResumeCheck = z.infer<typeof planResumeCheckSchema>;
export const planResumeConditionSchema = z.object({
  id: z.string().trim().min(1).max(40).optional(),
  who: planResumeWhoSchema,
  what: z.string().trim().min(1),
  check: planResumeCheckSchema.default({ kind: "MANUAL" }),
  state: z.enum(["OPEN", "MET"]).default("OPEN"),
  checkedAt: resumeTime.nullable().default(null),
  metAt: resumeTime.nullable().default(null),
  evidence: z.string().trim().min(1).nullable().default(null)
}).strict();
export const planParkedSchema = z.object({
  reason: z.string().trim().min(1),
  since: resumeTime.default(() => new Date().toISOString()),
  conditions: z.array(planResumeConditionSchema).min(1)
    .transform((conditions) => conditions.map((condition, index) => ({ ...condition, id: condition.id ?? `c${index + 1}` }))),
  /** Set by Space when every condition was met and it reopened the plan; a resumed record stays as the plan's history. */
  resumedAt: resumeTime.nullable().default(null)
}).strict();
export type PlanParked = z.infer<typeof planParkedSchema>;
export type PlanResumeCondition = PlanParked["conditions"][number];
/** Parked now: a record that Space has not resumed. */
export const planIsParked = <T extends { parked?: PlanParked | null }>(plan: T): plan is T & { parked: PlanParked } => Boolean(plan.parked && !plan.parked.resumedAt);

/** Operator 23/12: a CANCELLED step was not done and never will be: no work left, never counted in the plan's percentage. */
export const planStepSettled = (step: { status: string }) => step.status === "COMPLETED" || step.status === "CANCELLED";
/** No longer open: settled, or FAILED (which still keeps the plan under 100%). */
export const planStepClosed = (step: { status: string }) => planStepSettled(step) || step.status === "FAILED";

/**
 * What a plan reads as (operator 23/11, phone: a plan parked at 69% read "Done"). Parking closes a plan (COMPLETED), so COMPLETED alone
 * is not done: a parked plan, or a closed one with work left, reads PARKED with its reason and the first open condition it waits on.
 */
export function planShownStatus(plan: {
  status: string; progress: number; steps?: ReadonlyArray<{ status: string }>;
  parked?: { reason: string; resumedAt?: string | null; conditions?: ReadonlyArray<{ what: string; state: string }> } | null;
}): { status: string; reason: string | null; waitsOn: string | null } {
  const parked = plan.parked && !plan.parked.resumedAt ? plan.parked : null;
  const workLeft = plan.progress < 100 || Boolean(plan.steps?.some((step) => !planStepSettled(step)));
  if (!parked && !(plan.status === "COMPLETED" && workLeft)) return { status: plan.status, reason: null, waitsOn: null };
  return { status: "PARKED", reason: parked?.reason ?? null, waitsOn: parked?.conditions?.find((condition) => condition.state !== "MET")?.what ?? null };
}

/** Operator 22/11 (50 plans closed at 100% with steps still PENDING/IN_PROGRESS/BLOCKED): a plan that closes takes its open steps with it. */
export function closeOpenPlanSteps<S extends { status: string; progress: number; completedAt?: string | null }>(steps: S[], at = new Date().toISOString()): S[] {
  return steps.map((step) => planStepClosed(step) ? step : { ...step, status: "COMPLETED", progress: 100, completedAt: at });
}

/** A plan's own task still to run: the check the plan waits for. `nextRunAt` null: its trigger starts it, not a date. */
export type PlanCheck = { id: string; title: string; nextRunAt: string | null };
/** A run is ahead: a date, or an armed trigger (firing it writes a schedule, arming it clears the schedule). */
export const taskRunIsAhead = (task: { trigger?: string; schedule?: { nextRunAt: string | null } | null }) =>
  Boolean(task.schedule?.nextRunAt) || (task.trigger === "WEBHOOK" && !task.schedule);
const planCheckLine = (check: PlanCheck) => `${check.id} · ${check.nextRunAt ?? "when its trigger fires"} · ${check.title}`;
/** Why a plan with a check ahead cannot be closed. */
export const planChecksProblem = (checks: PlanCheck[]) => `The plan stays open: it has a check ahead (${checks.map(planCheckLine).join("; ")}). It can close once that task has run, or is done, deleted or unlinked from the plan.`;
/**
 * Operator 23/12: a plan with a check ahead is not closed, and names the task that runs it. Each check is one BLOCKED step whose id is
 * the task's (the pane that runs it closes the step), and the plan waits until the first one. `checks` come soonest first, triggers last.
 */
export function holdPlanForChecks<S extends { id: string; order: number }>(steps: S[], checks: PlanCheck[]) {
  const waiting = { status: "BLOCKED" as const, progress: 0, completedAt: null };
  const last = Math.max(0, ...steps.map((step) => step.order));
  const { nextRunAt: until } = checks[0]!, what = planCheckLine(checks[0]!);
  const waitsOn: PlanWaitsOn = until ? { kind: "DATE", what, until, hold: "TIME" } : { kind: "SERVER", what, until };
  const added = checks.filter((check) => !steps.some((step) => step.id === check.id)).map((check, index) => ({
    id: check.id, order: last + index + 1, title: planCheckLine(check).slice(0, 200), agent: null, notes: null, proof: null, startedAt: null, ...waiting }));
  return {
    // A plan without steps keeps none: its percentage would restart from 0.
    steps: steps.length ? [...steps.map((step) => checks.some((check) => check.id === step.id) ? { ...step, ...waiting } : step), ...added] : steps,
    waitsOn
  };
}

/** Never report 100% when open steps remain unclosed (for example on a parked plan). */
export function clampOpenPlanProgress(percentage: number, steps: ReadonlyArray<{ status: string; progress: number }>): number {
  if (percentage < 100 || steps.every(planStepClosed)) return percentage;
  return planStepsPercentage(steps);
}

/** A plan's percentage from its steps (COMPLETED counts 100, CANCELLED is left out); task:jtb3OpgyqU99: under 100 until every step is settled, since 100 closes the plan. */
export function planStepsPercentage(steps: ReadonlyArray<{ status: string; progress: number }>): number {
  if (steps.every(planStepSettled)) return 100;
  const counted = steps.filter((step) => step.status !== "CANCELLED");
  const sum = counted.reduce((acc, step) => acc + (step.status === "COMPLETED" ? 100 : step.progress), 0);
  return Math.min(99, Math.round(sum / counted.length));
}

/** Why `planId` may not depend on `dependsOn` (itself, a plan that is not open, a loop); null when it may. */
export function planDependencyProblem(planId: string | null, dependsOn: string[], plans: ReadonlyArray<{ id: string; dependsOn: string[] }>): string | null {
  if (planId && dependsOn.includes(planId)) return "A plan cannot depend on itself.";
  const known = new Map(plans.map((plan) => [plan.id, plan.dependsOn]));
  const missing = dependsOn.find((id) => !known.has(id));
  if (missing) return `Plan ${missing} is not an open plan.`;
  if (!planId) return null;
  known.set(planId, dependsOn);
  const walk = (id: string, path: string[]): string[] | null => {
    for (const next of known.get(id) ?? []) {
      if (next === planId) return [...path, id, next];
      if (path.includes(next)) continue;
      const loop = walk(next, [...path, id]);
      if (loop) return loop;
    }
    return null;
  };
  const loop = walk(planId, []);
  return loop ? `The dependency would loop: ${loop.join(" → ")}.` : null;
}
/**
 * `dependsOn` without the plans already completed, and why the rest may not be named (planDependencyProblem). A completed plan is a met
 * dependency, as the plan map reads it, so it is dropped rather than refused (15/11 13:42Z: "Plan clipboard:vStwchpvnWec is not an open plan"
 * three minutes after it was completed).
 */
export function checkPlanDependencies(planId: string | null, dependsOn: string[], plans: ReadonlyArray<{ id: string; dependsOn: string[]; done: boolean }>): { dependsOn: string[]; problem: string | null } {
  const done = new Set(plans.filter((plan) => plan.done && plan.id !== planId).map((plan) => plan.id));
  const open = dependsOn.filter((id) => !done.has(id));
  return { dependsOn: open, problem: planDependencyProblem(planId, open, plans.filter((plan) => !plan.done)) };
}
// Re-parking a plan that is still parked keeps its clock (the Score's "Parked plans" age), so re-parking never resets it.
export const keepParkedClock = (existing: PlanParked | null | undefined, next: PlanParked | null): PlanParked | null =>
  next && existing && !existing.resumedAt ? { ...next, since: existing.since } : next;
