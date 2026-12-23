import { DECISION_DONE } from "../space-lines.js";
import { holdCodeOf, type NousDecision, type NousDecisionOutcomeCode } from "@space/contracts";

/** What an approved decision's action came to: the line Nous and the operator read, and the code Space decides from. */
export interface DecisionOutcome { outcome: string; outcomeCode: NousDecisionOutcomeCode }
/** An action's answer: a plain line is a success (OK). */
export type NousActionResult = string | DecisionOutcome;
export const outcomeOf = (ran: NousActionResult): DecisionOutcome => typeof ran === "string" ? { outcome: ran, outcomeCode: "OK" } : ran;

const failureCode = (error: unknown): NousDecisionOutcomeCode => {
  const hold = holdCodeOf(error);
  return hold === "SESSION_GONE" || hold === "ITEM_DECIDED" ? hold : "FAILED";
};
/** An approved action, run to its outcome: a thrown error is the failure it names. */
export const actionOutcome = (run: Promise<NousActionResult>, failed = "Failed"): Promise<DecisionOutcome> => run.then(outcomeOf,
  (error: unknown) => ({ outcome: `${failed}: ${error instanceof Error ? error.message : String(error)}`, outcomeCode: failureCode(error) }));

type Coded = Pick<NousDecision, "outcomeCode">;
const has = (...codes: NousDecisionOutcomeCode[]) => { const set = new Set<unknown>(codes); return (decision: Coded) => set.has(decision.outcomeCode); };
/** The action ran and failed. */
export const outcomeFailed = has("FAILED", "SESSION_GONE", "ITEM_DECIDED");
/** The approved text never reached its pane (yet). */
export const outcomeUndelivered = has("FAILED", "SESSION_GONE", "NOT_RUN", "HELD");
/** What was approved has not happened. */
export const outcomeNotDone = has("FAILED", "SESSION_GONE", "ITEM_DECIDED", "NOT_RUN", "HELD", "NOT_SENT", "ITEM_STALE");
/** space_settle_decision closed it: done with proof, or void (goal 84ba917a). */
export const outcomeSettled = has("DONE", "VOID");
/** What stands between the proof and the reason in a DONE outcome. */
export const DONE_PROOF_END = " — ";
export const doneProof = (decision: Pick<NousDecision, "outcome" | "outcomeCode">): string | undefined => decision.outcomeCode === "DONE"
  ? decision.outcome?.slice(DECISION_DONE.length).split(DONE_PROOF_END)[0] : undefined;
