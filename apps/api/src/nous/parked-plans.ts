import { nousDecisionOptions, planIsParked, planStepSettled, spaceRefText, type ClipboardItem, type NousDecision, type PlanParked, type PlanResumeCondition, type PlanWaitsOn, type UpdatePlanProgressRequest } from "@space/contracts";
import { durationText } from "./digest.js";
import { decisionPredictedOptionId } from "./predictions.js";

/**
 * Parked plans resume by themselves (operator 13/11 nous_msg:4080b166, plan clipboard:7S_jA46vDkU9): every 10 minutes Space checks each
 * parked plan's DATE, PLAN, TICKET and DECISION conditions, marks the met ones, and when every condition is met reopens the plan and tells
 * Nous, whose push then puts it on a pane with its next step. MANUAL conditions (NOUS, AGENT, OPERATOR, THIRD_PARTY) are Nous's to mark.
 */
export interface ParkedPlansDeps {
  /** Every plan, open and closed (the backfill, once per process). */
  plans(owner: string): Promise<ClipboardItem[]>;
  /** The plans parked now. */
  parked(owner: string): Promise<ClipboardItem[]>;
  get(owner: string, id: string): Promise<ClipboardItem | null>;
  update(owner: string, id: string, input: UpdatePlanProgressRequest): Promise<ClipboardItem>;
  /** A queue ticket's status ("DEPLOYED", ...), null when unknown. */
  ticketStatus(id: string): Promise<string | null>;
  onStable(id: string): Promise<boolean>;
  decision(owner: string, id: string): Promise<Pick<NousDecision, "status"> | null>;
  notice(owner: string, key: string, line: string): Promise<void>;
  now?: () => number;
}

/** How often a parked plan's open THIRD_PARTY condition comes back to Nous to check for their answer. */
export const THIRD_PARTY_CHECK_MS = 24 * 3_600_000;

/** From day 2 (the first day the Score charges) a parked plan none of whose open conditions is Nous's to do or check is ordered once to move or be dropped (W50 audit: 32 plans, -462). */
export const PARKED_MOVE_MS = 24 * 3_600_000;

/** A parked plan's own ask to the operator (refs.planId) unanswered this long is stale: acted on once (W51: ProxdWUf5jYV at 98% sat on 37479e8d, -72). */
export const STALE_ASK_MS = 48 * 3_600_000;

/**
 * The standing orders' hold-A line for a parked plan (nous_msg:4080b166): its open NOUS/AGENT conditions once per stalled window, else its open
 * THIRD_PARTY ones once a day (4/12 step log: car.gr listings, Lemon.io and offers sat 8-10 days never checked, Parked plans -344), else (only
 * OPERATOR, DATE, PLAN, TICKET... left) once from day 2: move it or ask the operator to drop it. Null when none is due.
 */
export function parkedNudge(plan: ClipboardItem & { parked: PlanParked }, at: number, stalledMs: number, lastAt: number,
  ask?: Pick<NousDecision, "id" | "title" | "createdAt" | "refs" | "options" | "action">): { plan: ClipboardItem; line: string } | null {
  const open = (who?: string[]) => plan.parked.conditions.filter((entry) => entry.state === "OPEN" && (!who || who.includes(entry.who)));
  const mine = open(["NOUS", "AGENT"]);
  const theirs = mine.length ? [] : open(["THIRD_PARTY"]);
  const own = mine.length ? mine : theirs.length ? theirs : open();
  const moved = parkedSince(plan);
  // shortcut: "once" is once per parked-store entry (pruned after 72 h), so an unmoved plan is ordered again every ~3 days; fine while it keeps costing.
  // Only others left and its own ask open: it waits on the operator's answer until that is stale, then once more.
  const asked = !mine.length && !theirs.length && ask ? Date.parse(ask.createdAt) : null;
  const predicted = ask && nousDecisionOptions(ask).find((answer) => answer.id === decisionPredictedOptionId({ ...ask, status: "OPEN", answer: null }))?.label;
  const due = mine.length || theirs.length ? at - moved >= (mine.length ? stalledMs : THIRD_PARTY_CHECK_MS) && at - lastAt >= (mine.length ? stalledMs : THIRD_PARTY_CHECK_MS)
    : asked !== null ? at - asked >= STALE_ASK_MS && lastAt < asked + STALE_ASK_MS
    : at - moved >= PARKED_MOVE_MS && lastAt < moved + PARKED_MOVE_MS;
  if (!own.length || !due) return null;
  return { plan, line: `Parked plan [${plan.id}] "${(plan.title ?? plan.text.slice(0, 80)).replace(/\s+/g, " ")}" ${plan.isCompleted ? "closed" : "open"} at ${plan.progressPercentage}%, unmoved ${durationText(at - moved)} · `
    + `${own.map((entry) => `${entry.id} ${entry.who}: ${entry.what.replace(/\s+/g, " ")}`).join("; ")}: `
    + (mine.length ? "do it now (a pane for an AGENT one), or record it met with its evidence "
      : theirs.length ? "check for their answer now (mail, their site) and follow up once if none came; it came: record it met with its evidence "
      : ask && asked !== null ? `your ask ${ask.id} "${ask.title.replace(/\s+/g, " ")}" is unanswered ${durationText(at - asked)}: act on it once, now: `
        + `close the plan with what was done (space_plan_update progressPercentage 100, a note saying what was done and what was left out, park: null; a new plan for the rest if still wanted) and withdraw the ask (space_withdraw_decision)`
        + `${predicted ? `, as you predicted ("${predicted}")` : ""}, or ask once more with your recommendation and what you do if no answer comes (space_ask_operator, replaces ${ask.id}).`
      : "it costs Score each day it sits (-2 x days²): move it now, once: meet a condition and record it with its evidence "
        + "(space_plan_update condition {id, met: true, evidence}), or reopen it with a step a pane can run now; nothing can move it: ask the operator once (space_ask_operator) whether to drop it.")
    + (mine.length || theirs.length ? "(space_plan_update condition {id, met: true, evidence}); no longer wanted: re-park it with the real conditions or drop its steps." : "") };
}

const WAIT_WHO: Record<PlanWaitsOn["kind"], PlanResumeCondition["who"]> = { OPERATOR: "OPERATOR", DATE: "DATE", PROMOTE: "PROMOTE", THIRD_PARTY: "THIRD_PARTY", PLAN: "PLAN", NOUS: "NOUS", SERVER: "NOUS" };
const TICKET = /\bq-\d{8}-\d{6}-[0-9a-f]{4}\b/;

/** The park a plan gets from what it already records: its whole-plan wait and the open plans it depends on. Null when it needs none. */
export function derivedPark(plan: ClipboardItem, open: Set<string>, at: string): PlanParked | null {
  if (plan.parked || plan.source !== "PLAN") return null;
  const openStep = plan.steps.find((step) => !planStepSettled(step));
  const closedWithWork = plan.isCompleted && plan.progressPercentage < 100 && Boolean(openStep);
  if (plan.isCompleted ? !closedWithWork : !plan.waitsOn) return null;
  const conditions: PlanResumeCondition[] = [];
  const wait = plan.waitsOn;
  if (wait) {
    const ticket = wait.kind === "PROMOTE" ? TICKET.exec(wait.what)?.[0] : undefined;
    conditions.push({ id: "c1", who: WAIT_WHO[wait.kind], what: wait.what, state: "OPEN", checkedAt: null, metAt: null, evidence: null,
      check: wait.kind === "DATE" && wait.until ? { kind: "DATE", at: wait.until } : ticket ? { kind: "TICKET", ticket, on: "stable" } : { kind: "MANUAL" } });
  }
  for (const id of plan.dependsOn ?? []) if (open.has(id)) conditions.push({ id: `c${conditions.length + 1}`, who: "PLAN", what: `Plan ${id} is done`, check: { kind: "PLAN", planId: id }, state: "OPEN", checkedAt: null, metAt: null, evidence: null });
  if (!conditions.length) conditions.push({ id: "c1", who: "NOUS", what: `Decide the open step "${openStep!.title}": resume it, or drop the steps left`, check: { kind: "MANUAL" }, state: "OPEN", checkedAt: null, metAt: null, evidence: null });
  return { reason: wait ? `Waits on ${wait.kind.toLowerCase().replace("_", " ")}: ${wait.what}` : `Closed at ${plan.progressPercentage}% with steps left`, since: plan.lastProgressAt ?? at, conditions, resumedAt: null };
}

/**
 * When a parked plan last moved (the park, a met condition, progress): the standing orders' hold and the Score's "Parked plans" count from it.
 * When every open condition is a DATE, nothing can move it before the latest of them, so the clock starts there.
 */
export function parkedSince(plan: ClipboardItem & { parked: PlanParked }): number {
  const open = plan.parked.conditions.filter((entry) => entry.state === "OPEN");
  const moved = Math.max(...[plan.parked.since, plan.lastProgressAt, ...plan.parked.conditions.map((entry) => entry.metAt)].filter((entry): entry is string => Boolean(entry)).map(Date.parse));
  return Math.max(moved, ...open.flatMap((entry) => open.every((condition) => condition.check.kind === "DATE") && entry.check.kind === "DATE" ? [Date.parse(entry.check.at)] : []));
}

/** A recorded wait no act of Nous ends: a promote, the server, a date ahead. With its `until` passed, or a date with none, it is Nous's again. */
export function waitEndsItself(wait: Pick<PlanWaitsOn, "kind" | "until">, at: number): boolean {
  return wait.until ? ["PROMOTE", "SERVER", "DATE"].includes(wait.kind) && Date.parse(wait.until) > at : wait.kind === "PROMOTE" || wait.kind === "SERVER";
}

/**
 * Parked with only conditions no act of Nous meets open: a date ahead, a ticket, a promote, or the server (`derivedPark` makes that one NOUS).
 * 22/12: every push asked for its next step (84 of 163 held plan items). It is asked again when Space resumes it, or by `parkedNudge`.
 */
export function parkEndsItself(plan: ClipboardItem, at: number): boolean {
  if (!planIsParked(plan)) return false;
  const open = plan.parked.conditions.filter((entry) => entry.state === "OPEN");
  const server = plan.waitsOn?.kind === "SERVER" && waitEndsItself(plan.waitsOn, at);
  return open.length > 0 && open.every(({ who, check }) => check.kind === "DATE" ? Date.parse(check.at) > at
    : check.kind === "TICKET" || (check.kind === "MANUAL" && (who === "PROMOTE" || (who === "NOUS" && server))));
}

export function createParkedPlans(deps: ParkedPlansDeps) {
  const now = deps.now ?? Date.now;
  const backfilled = new Set<string>();

  /** The evidence a machine check is met, null while it is not (or for MANUAL). */
  async function met(owner: string, condition: PlanResumeCondition, at: number): Promise<string | null> {
    const check = condition.check;
    if (check.kind === "DATE") return Date.parse(check.at) <= at ? `${check.at} passed` : null;
    if (check.kind === "PLAN") {
      const plan = await deps.get(owner, check.planId).catch(() => null);
      if (!plan) return `${check.planId} no longer exists`;
      return plan.isCompleted && !planIsParked(plan) ? `${check.planId} closed at ${plan.progressPercentage}%` : null;
    }
    if (check.kind === "TICKET") {
      if (check.on === "stable") return await deps.onStable(check.ticket).catch(() => false) ? `${check.ticket} is on stable` : null;
      return await deps.ticketStatus(check.ticket).catch(() => null) === "DEPLOYED" ? `${check.ticket} deployed to dev` : null;
    }
    if (check.kind === "DECISION") {
      // A bare id (74bb860c… without the prefix) was never found, so NdUqdzgGp_BR sat parked 11 days on an answered decision (W50).
      const id = spaceRefText("decision", check.id);
      const decision = await deps.decision(owner, id).catch(() => null);
      return decision && decision.status !== "OPEN" ? `${check.id} ${decision.status.toLowerCase()}` : null;
    }
    return null;
  }

  /** Parks every waiting or closed-with-work plan once (backfill), with conditions derived from its wait and dependencies. */
  async function backfill(owner: string, plans: ClipboardItem[]): Promise<number> {
    const at = new Date(now()).toISOString();
    const open = new Set(plans.filter((plan) => !plan.isCompleted).map((plan) => plan.id));
    let count = 0;
    for (const plan of plans) {
      const parked = derivedPark(plan, open, at);
      if (parked && await deps.update(owner, plan.id, { parked }).then(() => true, () => false)) count += 1;
    }
    if (count) await deps.notice(owner, "parked-backfill", `${count} waiting or closed plan${count === 1 ? " was" : "s were"} parked with conditions derived from their wait and dependencies `
      + "(see ## Parked plans): for each, check the reason and conditions, replace them with space_plan_update park where they are vague (a NOUS \"Decide the open step\" condition means you choose: resume it or drop its steps), and mark the met ones.");
    return count;
  }

  return {
    backfill,
    /** One pass for one owner: backfill once per process, then check every parked plan. Returns the plans resumed. */
    async check(owner: string): Promise<string[]> {
      if (!backfilled.has(owner)) {
        backfilled.add(owner);
        await backfill(owner, await deps.plans(owner));
      }
      const plans = await deps.parked(owner);
      const at = now();
      const iso = new Date(at).toISOString();
      const resumed: string[] = [];
      for (const plan of plans.filter(planIsParked)) {
        let changed = false;
        const conditions: PlanResumeCondition[] = [];
        for (const condition of plan.parked.conditions) {
          if (condition.state === "MET" || condition.check.kind === "MANUAL") { conditions.push(condition); continue; }
          const evidence = await met(owner, condition, at);
          changed = true;
          conditions.push(evidence ? { ...condition, state: "MET", metAt: iso, checkedAt: iso, evidence } : { ...condition, checkedAt: iso });
        }
        const allMet = conditions.every((condition) => condition.state === "MET");
        if (!changed && !allMet) continue;
        const parked: PlanParked = { ...plan.parked, conditions, ...(allMet ? { resumedAt: iso } : {}) };
        if (!allMet) { await deps.update(owner, plan.id, { parked }).catch(() => undefined); continue; }
        // Reopen: a closed plan with no open step gets one, or its derived 100 % would close it again.
        const reopen: UpdatePlanProgressRequest = !plan.isCompleted ? { parked, waitsOn: null }
          : { parked, waitsOn: null, executionStatus: "IN_PROGRESS",
            ...(plan.steps.some((step) => !planStepSettled(step)) ? {} : { steps: [...plan.steps, { id: `resume-${plan.steps.length + 1}`, order: plan.steps.length + 1, title: `Resume: ${plan.parked.reason}`.slice(0, 200),
              status: "PENDING", progress: 0, agent: null, notes: null, proof: null, startedAt: null, completedAt: null }] }) };
        const done = await deps.update(owner, plan.id, reopen).then(() => true, async () =>
          // A managed plan takes only the map: it is marked resumed and Nous restarts its execution.
          plan.isCompleted ? deps.update(owner, plan.id, { parked, waitsOn: null }).then(() => false, () => false) : false);
        resumed.push(plan.id);
        await deps.notice(owner, `parked-resumed:${plan.id}`, `Plan [${plan.id}] "${plan.title ?? plan.text.replace(/\s+/g, " ").slice(0, 80)}" ${done || !plan.isCompleted ? "resumed" : "has every resume condition met but could not be reopened (managed): reopen it"}: `
          + `every condition is met (${conditions.map((condition) => `${condition.id} ${condition.who}: ${condition.evidence ?? condition.what}`).join("; ")}). Put it on a pane at its minimum model with its next step now.`);
      }
      return resumed;
    }
  };
}
