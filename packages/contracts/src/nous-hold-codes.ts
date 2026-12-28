/** Why a Space guard refused a call on purpose (a refusal, never a mistake): callers branch on this code, never on the error's words (plan eGnPLOrIPPAU Φ1.1). */
export const NOUS_HOLD_CODES = [
  "PANE_BUSY", "PANE_NOT_READY", "PROMPT_CHANGED", "ROOM_FULL", "BROWSER_PANES_FULL", "AMBIGUOUS_REF", "NOT_FOUND", "PRIVATE_ADDRESS", "SECRET_PATH", "PRIVATE_FILE",
  "LINK_DOWN", "QUOTA_NO_ROOM", "OPERATOR_TURN_OWNS", "OPERATOR_HOLDS_CONTROL", "ALREADY_DONE", "NEEDS_OPERATOR_SOURCE", "SCHEMA", "OPERATOR_RESTORED",
  // Space Control refusals (plan eGnPLOrIPPAU Φ1.1 3/3).
  "SESSION_CHANGED", "MODEL_UNSUPPORTED", "MODEL_NOT_IN_MENU", "VAULT_FILL", "MCP_HELD", "MCP_ASK", "NO_SESSION", "PANE_CLOSED", "MISSING_ID",
  "SCHEDULE_ELSEWHERE", "PANE_ELSEWHERE", "NO_BROWSER", "DRAFT_PENDING",
  // Model changes and held deliveries (Φ1.1 4).
  "MODEL_NOT_LISTED", "EFFORT_NOT_IN_MENU", "MODEL_UNCONFIRMED", "MODEL_CONTROL_DOWN", "CATALOG_DOWN", "THREAD_PENDING", "MODEL_REFUSED", "AWAITS_PROMPT", "INPUT_NOT_READY", "NOT_WAITING",
  // A typed text the CLI kept as an unsent draft after every Enter (Φ1.1 5).
  "DRAFT_LEFT",
  // A CLI that did not say whether its turn runs (Φ1.1 6).
  "TURN_UNKNOWN",
  // Send receipts (Φ1.1 7): the room lock never came, a CLI runtime turned off.
  "ROOM_LOCK_TIMEOUT", "CLI_DISABLED",
  // File reads and writes whose answer names the next call (Φ1.1 9).
  "IS_FOLDER", "BINARY_FILE", "TOO_BIG", "FILE_EXISTS", "NOT_WRITABLE", "NOT_REGULAR_FILE",
  // Plan updates refused with the fix named (Φ1.1 10): a dependency on itself, a closed plan or a loop; a step of a plan that has none.
  "PLAN_DEPENDENCY", "PLAN_HAS_NO_STEPS",
  // A clipboard id the owner has no item for (Φ1.1 11); itemId names it.
  "NO_CLIPBOARD_ITEM",
  // Space Control results not yet confirmed (Φ1.1 13): a started/reopened CLI before its prompt, a stop while the turn still yields.
  "CLI_NOT_CONFIRMED", "STOP_NOT_CONFIRMED",
  // Pane selection and the safety guard (Φ1.1 14): no pane matched the target, a named pane is not in the room, Jev held a destructive action.
  "NO_PANE_MATCH", "NO_PANE_NAMED", "SAFETY_HELD",
  // A pane's CLI session ended (exited, asleep or failed) before the keystroke (Φ1.1 15); hostState names the host's status when it is known.
  "CLI_ENDED",
  // Φ3 (28): another task has this objective; a Design, Video or Engineer pane takes requests, not runs; an artifact that is no image.
  "OBJECTIVE_TAKEN", "REQUESTS_ONLY", "NOT_IMAGE",
  // Φ3 (29): a site down for both readers, a web search over its time, a campaign with failed deliverability checks.
  "SITE_DOWN", "SEARCH_SLOW", "CHECKS_FAILED",
  // Φ3 (35): a Marketing post approved or retried after its time passed by 24 hours.
  "MARKETING_STALE",
  // Why Nous's send to a pane was refused (engproj:uEXOslOC8i22): the pane is the operator's (for Nous, for a lane), its question is open, or it has an unfinished task;
  "OPERATOR_PANE", "LANE_OPERATOR_PANE", "QUESTION_OPEN", "PANE_HAS_TASK",
  // a save already asked, on a done that leaves work, with no done report since the last work, or held by the second check;
  "SAVE_REPEATED", "WORK_LEFT", "NO_DONE_REPORT", "SAVE_CHECK",
  // the pane's model or CLI cannot take it, its provider has no balance or Gemini quota, it did not reopen, or a promote already runs or waits for an idle pane;
  "MODEL_UNAVAILABLE", "QUOTA_NO_BALANCE", "GEMINI_NO_QUOTA", "REOPEN_FAILED", "NO_AI_CLI", "PROMOTE_IN_FLIGHT", "PROMOTE_NEEDS_IDLE",
  // the text needs the operator, breaks their rule, names an account to check, or sets focus for a time;
  "NEEDS_APPROVAL", "NEVER_BUY", "OPERATOR_RULE", "ACCOUNT_CHECK", "TIMED_FOCUS", "FAST_CHANNEL",
  // the call names no room, the pane left its room mid-send, the work is elsewhere already, or this turn, lane or autonomy level may not act.
  "MISSING_ROOM", "PANE_LEFT_ROOM", "WORK_ELSEWHERE", "OTHER_TURN", "NOT_LANE_TOOL", "AUTONOMY",
  // Φ6 (7): another pane holds the browser account on another route; a tab a handoff, a control lease or a Vault fill keeps open.
  "BROWSER_ROUTE", "TAB_STAYS",
  // Φ3 (47): a key the CLI screen did not answer; a CLI a forced restart did not replace; a copilot question no copilot has.
  "NO_SCREEN_CHANGE", "CLI_NOT_REPLACED", "QUESTION_GONE",
  // Φ3 (51): a copilot item already decided; an approved answer whose question went with its CLI session.
  "ITEM_DECIDED", "SESSION_GONE"
] as const;
export type NousHoldCode = (typeof NOUS_HOLD_CODES)[number];
const HOLD_CODES: ReadonlySet<string> = new Set(NOUS_HOLD_CODES);
export const isNousHoldCode = (value: unknown): value is NousHoldCode => typeof value === "string" && HOLD_CODES.has(value);
/** Typed facts a refusal carries beside its code (ROOM_FULL: the effective cap; SCHEDULE_ELSEWHERE: its room; NO_BROWSER: the pane). */
export interface NousHoldFacts { paneCap?: number; roomId?: string; paneId?: string; itemId?: string }
/** Marks a thrown error with its hold code (and its facts). */
export const withHoldCode = <E extends Error>(error: E, holdCode: NousHoldCode, facts: NousHoldFacts = {}): E & { holdCode: NousHoldCode } & NousHoldFacts => Object.assign(error, { holdCode }, facts);
/** The facts a coded error carries. */
export const holdFactsOf = (value: unknown): NousHoldFacts => {
  const { paneCap, roomId, paneId, itemId } = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  return { ...(typeof paneCap === "number" ? { paneCap } : {}), ...(typeof roomId === "string" ? { roomId } : {}), ...(typeof paneId === "string" ? { paneId } : {}),
    ...(typeof itemId === "string" ? { itemId } : {}) };
};
/** The hold code an error (or a tool outcome) carries, or null. */
export const holdCodeOf = (value: unknown): NousHoldCode | null => {
  const code = value && typeof value === "object" ? (value as { holdCode?: unknown }).holdCode : undefined;
  return isNousHoldCode(code) ? code : null;
};
