/**
 * Lines Space writes in one file and recognizes in another: both sides use the constant, so no words are guessed (No Text Heuristics).
 * No imports here: every layer can read it.
 */

/** How an operator's answer on a card, and Space's own answer to one, open in Nous's conversation, after the "[Room · Pane] " label. */
export const CARD_ANSWER = "My answer";
export const SPACE_ANSWERED = "Space answered";
/** The notes after a card answer, each in parentheses on its own line. */
export const NOT_TYPED = "Space did not type it";
export const FROM_PHONE = "From the operator's phone";
export const CARD_STAYS_OPEN = "Card stays open";
const ANSWER_HEAD = new RegExp(`^\\[[^\\]]*\\]\\s*${CARD_ANSWER} to\\b[^"]*"[\\s\\S]*?":\\s*`);
const ANSWER_NOTES = new RegExp(`\\n\\((?:${NOT_TYPED}|${FROM_PHONE}|${CARD_STAYS_OPEN})[\\s\\S]*$`);
/** The operator's own words of a message: a card answer without the quoted question and Space's notes. */
export const ownWords = (content: string) => content.replace(ANSWER_HEAD, "").replace(ANSWER_NOTES, "");

/** An automatic report of an OpenCode run that stopped. */
export const RUN_FAILED = "Run failed ";
/** A turn's ERROR row. */
export const TURN_FAILED = "The turn failed: ";
/** space_settle_decision's outcomes. */
export const DECISION_DONE = "Done (marked by Nous): ";
export const DECISION_VOID = "Void (marked by Nous): ";
/** The reason of a wait the run-now gate let through, in parentheses at the end: on a follow-up, and on a plan or goal. */
export const WAIT_REASON = "wait reason: ";
export const PLAN_REASON = "reason: ";
/** An incident added to a lesson, then how it came there. */
export const LESSON_INCIDENT = "--- Incident";
export const LESSON_MERGED = "merged from";
export const LESSON_SAVED_AS = "saved as";
/** The requests section of a standing turn. */
export const OPEN_REQUESTS = "## Open requests";
/** A request receipt's note: "closed <at> with no alert: <note>". */
export const CLOSED_QUIETLY = "with no alert: ";
/** A forced restart that left the old CLI running. */
export const RAIL_CLI_NOT_RESTARTED = "The CLI did not restart even when forced:";
/** A plan or open request row with no pane, between " · " marks. */
export const NO_PANE = "no pane";
/** The end of a time follow-up's note that names its pane: "(about <label>, <pane id>)". */
export const ABOUT_PANE = "(about ";
/** How a CHAT turn's prompt names the room's folder. */
export const WORKSPACE_DIRECTORY = "Space workspace directory:";
/** The AGENTS.md section an Engineer project waits on for the operator's own yes. */
export const PROTECTED_CODE = "User-Protected Code";
/** How a Gmail "action needed" notice opens, and the interview task it names. */
export const JOB_ACTION_NEEDED = "Action needed: ";
export const JOB_NOTICE_TASK = ". Task: ";
/** How a Room Agent decision that gives up opens. */
export const NEEDS_YOU = "Needs you: ";
/** How the busy-pane guard's refusal starts (busy-pane-guard.ts); quota-handover.ts opens a new pane on it. */
export const BUSY_PANE_GUARD = "Busy-pane guard";
