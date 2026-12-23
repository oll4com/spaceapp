/**
 * Plan clipboard:CHtRG1NBudx_ step 20 (operator 19/12): the standing orders resend "Finished pane X" every tick, and 50 of the Pane Steward's
 * turns on 19/12 started on such a line alone, after it had recorded the pane's wait. The line waits while that check holds, unless the pane
 * ended a turn after it (a monitor FINISHED event); the pane comes back by its due check in "Panes not checked" either way.
 */
// NOUS_FINISHED_KEY of standing-orders.ts, not imported: that import closes a dependency cycle through service.ts.
const FINISHED_KEY = "finished:";

/** The pane a monitor FINISHED line is about (`monitor:<paneId>:FINISHED`, wiring.ts), else null. */
export const paneTurnEnded = (key: string): string | null => /^monitor:(pane:[^:]+):FINISHED$/.exec(key)?.[1] ?? null;

/** The pane a finished-pane line is about, else null. */
export const finishedPane = (key: string): string | null => key.startsWith(FINISHED_KEY) ? key.slice(FINISHED_KEY.length) || null : null;

/** Why a finished pane's line waits for the Steward's next check; null when it goes in now. */
export function finishedLineHeld(check: { checkedAt: string; nextCheckAt: string | null; verdict?: string | null } | null, lastTurnEnd: number | undefined, now: number): string | null {
  // Operator-approved 21/12: a dated wait is closed now with its reopen task (18/12 rule), not left open until the date.
  if (!check?.nextCheckAt || check.verdict === "WAITING_DATE") return null;
  const next = Date.parse(check.nextCheckAt);
  if (!(next > now) || (lastTurnEnd ?? 0) > Date.parse(check.checkedAt)) return null;
  return `checked ${check.checkedAt}; next check ${check.nextCheckAt}`;
}
