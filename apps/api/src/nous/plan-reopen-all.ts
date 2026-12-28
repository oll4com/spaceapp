import type { ClipboardItem, PlanStep, UpdatePlanProgressRequest } from "@space/contracts";
import { closedWithWork } from "./plan-map.js";

/**
 * Operator 18/12 (nous_msg:3e844b3c): «άνοιξε όλα τα κλειστά πλάνα» reopens EVERY closed plan with work left in one call, checks the count,
 * and holds each of them open: no later turn parks or closes it with work left until a newer operator message says so.
 */
export const REOPEN_ALL_NOTE = "reopen-all-plans";

export interface ReopenAllOrder { order: string; at: string; planIds: string[] }

const ORDER = "Operator order";
const REOPENED = "every closed plan with work left was reopened: ";
const NOTE_HEAD = new RegExp(`^${ORDER} (\\S+) \\(([^)]+)\\): ${REOPENED}([^.]*)\\.`);
/** The note's text names the order, its time and the plans, readable by Nous and parsed back here. */
export const reopenAllNoteText = (entry: ReopenAllOrder) => `${ORDER} ${entry.order} (${entry.at}): ${REOPENED}${entry.planIds.join(", ")}. `
  + "Do not park them or close them with work left without a newer operator message (space_plan_update order).";

export function parseReopenAll(text: string | undefined): ReopenAllOrder | null {
  const match = NOTE_HEAD.exec(text ?? "");
  return match ? { order: match[1]!, at: match[2]!, planIds: match[3]!.split(/,\s*/).filter(Boolean) } : null;
}

/** Why a park or close of a reopened plan is held, null when it may go (not one of them, or a newer operator message ordered it). */
export function reopenAllHold(entry: ReopenAllOrder | null, planId: string, orderAt: string | null): string | null {
  if (!entry?.planIds.includes(planId) || (orderAt && orderAt > entry.at)) return null;
  return `The operator ordered every closed plan reopened (${entry.order}, ${entry.at}) and ${planId} is one of them: it stays open and is worked on, not parked or closed with work left. `
    + "Send its next step to a pane now. Only a newer operator message that orders it parked or closed (its id in order) does that. Nothing changed.";
}

export interface ReopenAllDeps {
  list(owner: string): Promise<ClipboardItem[]>;
  update(owner: string, planId: string, input: UpdatePlanProgressRequest): Promise<ClipboardItem>;
}

/** Reopens every closed plan with work left, then reads them again: `left` are the ones still closed (a managed plan, or all its steps done). */
export async function reopenAllPlans(deps: ReopenAllDeps, owner: string): Promise<{ found: string[]; reopened: string[]; left: Array<{ id: string; why: string }> }> {
  const found = (await deps.list(owner)).filter(closedWithWork);
  const failed = new Map<string, string>();
  for (const plan of found) await Promise.resolve().then(() => deps.update(owner, plan.id, { executionStatus: "IN_PROGRESS" })).catch((error: unknown) => failed.set(plan.id, error instanceof Error ? error.message : String(error)));
  const after = new Map((await deps.list(owner)).map((plan) => [plan.id, plan]));
  const left = found.filter((plan) => after.get(plan.id)?.isCompleted !== false)
    .map((plan) => ({ id: plan.id, why: failed.get(plan.id) ?? "still closed after the reopen (every step is done: give it its open steps with addSteps)" }));
  return { found: found.map((plan) => plan.id), reopened: found.filter((plan) => !left.some((entry) => entry.id === plan.id)).map((plan) => plan.id), left };
}

export const PARKED_OPEN = " It has work left, so it stays open, parked: Space resumes it when its conditions are met (operator 18/12: a park never closes a plan).";

/** space_plans_reopen_all for an operator message `order`: reopens them, records the order (with the plans an earlier one holds), and says what is left. */
export async function reopenAllOutcome(deps: ReopenAllDeps & { note(owner: string): Promise<string | undefined>; setNote(owner: string, text: string): Promise<void> }, owner: string, order: string) {
  const done = await reopenAllPlans(deps, owner);
  const earlier = parseReopenAll(await deps.note(owner))?.planIds ?? [];
  if (done.reopened.length) await deps.setNote(owner, reopenAllNoteText({ order, at: new Date().toISOString(), planIds: [...new Set([...earlier, ...done.reopened])] }));
  return { ok: true, display: `Reopened ${done.reopened.length} of ${done.found.length} closed plans`,
    result: `${done.found.length} closed plan(s) had work left; ${done.reopened.length} reopened (${done.reopened.join(", ") || "none"}).`
      + (done.left.length ? ` Still closed: ${done.left.map((entry) => `${entry.id} (${entry.why})`).join("; ")}.` : " None is left closed.")
      + (done.reopened.length ? " They stay open: no turn parks them or closes them with work left until a newer operator message orders it. Send each its next step to a pane now (space_plans lists them)." : "") };
}

/**
 * space_plan_update's close and park rules (operator 18/12 nous_msg:3e844b3c): a park holds a plan open, never closes it; a plan with work left closes only
 * by the operator's own order; a plan the operator reopened is not parked or closed with work left. `hold` is [title, text]; `parkedOpen` drops the close.
 */
export function planCloseCheck(input: { plan: ClipboardItem | null; planRef: string; closing: boolean; openSteps: PlanStep[]; willBeParked: boolean; park: boolean; ordered: boolean;
  waitsOperator: string | null; completes: boolean; stepsLeft: boolean; reopened: string | null }): { hold?: [string, string]; parkedOpen: boolean } {
  const { plan, closing, openSteps, willBeParked, ordered } = input;
  if (input.reopened && (input.park || (closing && openSteps.length))) return { hold: ["The operator reopened it", input.reopened], parkedOpen: false };
  const parkedOpen = closing && openSteps.length > 0 && !ordered && willBeParked;
  if (closing && openSteps.length && !ordered && !willBeParked) return { parkedOpen, hold: ["Park it or drop its steps", `${openSteps.length} step(s) are still open (${openSteps.map((step) => `step ${step.order}`).join(", ")}). `
    + "A plan with work left stays open: give park {reason, conditions} to hold it open until they are met, or mark each open step CANCELLED with the reason it is dropped and close it at 100%."] };
  // A plan closed while it waits on the operator drops the wait and its Needs you card (plan-needs-you.ts reads open plans only) (nous_msg:f7b5fb39).
  if (closing && input.waitsOperator !== null && !willBeParked) return { parkedOpen, hold: ["It still waits on the operator", `${input.planRef} waits on the operator: "${input.waitsOperator}". Closing it drops that wait and its Needs you card. `
    + "If the operator answered, clear it in the same call (waitsOn: null); if the answer is still due, park it with a condition who OPERATOR so the card stays."] };
  if (input.completes && !parkedOpen && !ordered && plan && (plan.steps.length ? input.stepsLeft : plan.progressPercentage < 100)) return { parkedOpen, hold: ["Not closed under 100%", `${plan.id} would close under 100%, out of sight. `
    + "Finish its work, or close it with progressPercentage 100 and a note saying what was dropped; only the operator's own order (order: their message id) closes it as it is. Nothing changed."] };
  return { parkedOpen };
}
