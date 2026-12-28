import type { NousSettings } from "@space/contracts";

/** Turbo (operator 18/12 nous_msg:731ca0e4, plan clipboard:CvoNv3ZFQFZC): the operator's switch that pushes the load to the maximum over every spend, pace and calm rule. */
export const NOUS_TURBO_LOAD_TARGET = 100;

/** The world's first line while Turbo is on: what it overrides and what it never does. */
export function nousTurboText(since: string | undefined, zone: string, yieldLine: string | null = null): string {
  const at = since ? ` since ${new Date(since).toLocaleTimeString("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit" })}` : "";
  return `TURBO ON (the operator's switch${at}): it outranks every spend, pace and calm rule below. Every open plan and every waiting request gets a pane or a helper now; `
    + `push the load to the maximum (target ${NOUS_TURBO_LOAD_TARGET}%). Low-spend reads NORMAL, the inbox has no hourly cap, helpers have no cap, automatic turns keep their configured models, `
    + "an allowed promote runs now with space-queue promote --urgent (no 6-hour gap), a full room is no hold (space_create_room, then open there). "
    + "Space runs at Turbo pace: every inbox line wakes you within a minute, standing orders every 2 minutes, the idle-capacity push every tick, a pane finished after 5 idle minutes, a plan stalled after 1 hour. "
    + "Be demanding: send each pane a firm, concrete next step to finish now, act on every idle or stalled pane this turn, never leave work for a later turn; a pane whose question waits for the operator takes no new prompt (answer it with space_answer_pane or leave it), "
    + "and quiet hours hold no work (cards, notices and hand requests still wait for the operator's morning). "
    + "Never bypassed: the Vault, sign-ins, one-time codes, auth, RELEASE/DESTRUCTIVE/EXTERNAL decisions, reset credits (only the operator spends them), "
    + "providers the advice says to avoid or with no room, and an OVERLOADED server (swap past 90%): then new work waits."
    // Operator 19/12 (plan clipboard:TSRt6U3FDZof step 18): Turbo is judged by the work its tokens bought (work-units.ts turboWorkLine).
    + (yieldLine ? ` ${yieldLine}` : "");
}

/** Turbo's pace (operator 18/12 «πιο γρήγορα, πιο απαιτητικά, πιο άμεσα»): the standing orders at the contract's fastest values. */
export function turboStandingOrders(settings: NousSettings): NousSettings["standingOrders"] {
  return settings.turboMode ? { ...settings.standingOrders, tickMinutes: 2, finishedAfterMinutes: 5, stalledAfterHours: 1 } : settings.standingOrders;
}

const MINUTE = 60_000, HOUR = 60 * MINUTE;
/**
 * How hard Nous pushes the work no saved setting paces (operator 22/12 «να πιέζει τα πράγματα παραπάνω, και εκτός Turbo· με Turbo ακόμα περισσότερο»).
 * Before: requests 30 min and 8 h, copilots 4 h, an undated goal wait and a paneless plan 24 h, Turbo or not.
 */
export const nousPace = (turbo: boolean) => turbo
  ? { requestIdleMs: 5 * MINUTE, requestSweepMs: 10 * MINUTE, sameRequestsMs: HOUR, copilotQuietHours: 1, undatedGoalMs: 2 * HOUR, goalTurnsPerDay: 6, panelessPlanMs: 4 * HOUR }
  : { requestIdleMs: 15 * MINUTE, requestSweepMs: 15 * MINUTE, sameRequestsMs: 4 * HOUR, copilotQuietHours: 2, undatedGoalMs: 6 * HOUR, goalTurnsPerDay: 3, panelessPlanMs: 12 * HOUR };

/** Turbo's goal loop: the saved gap and back-offs, never slower than these; the saved settings are not rewritten. */
export function turboGoals({ turboMode, goals }: Pick<NousSettings, "turboMode" | "goals">): NousSettings["goals"] {
  return turboMode ? { ...goals, gapSeconds: Math.min(goals.gapSeconds, 120), backoffMinutes: Math.min(goals.backoffMinutes, 10), backoffMaxMinutes: Math.min(goals.backoffMaxMinutes, 60) } : goals;
}
