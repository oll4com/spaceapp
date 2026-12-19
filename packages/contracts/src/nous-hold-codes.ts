/** Why a Space guard refused a call on purpose (a refusal, never a mistake): callers branch on this code, never on the error's words (plan eGnPLOrIPPAU Φ1.1). */
export const NOUS_HOLD_CODES = [
  "PANE_BUSY", "PANE_NOT_READY", "PROMPT_CHANGED", "ROOM_FULL", "AMBIGUOUS_REF", "NOT_FOUND", "PRIVATE_ADDRESS", "SECRET_PATH", "PRIVATE_FILE",
  "LINK_DOWN", "QUOTA_NO_ROOM", "OPERATOR_TURN_OWNS", "OPERATOR_HOLDS_CONTROL", "ALREADY_DONE", "NEEDS_OPERATOR_SOURCE", "SCHEMA", "OPERATOR_RESTORED",
  // Space Control refusals (plan eGnPLOrIPPAU Φ1.1 3/3).
  "SESSION_CHANGED", "MODEL_UNSUPPORTED", "MODEL_NOT_IN_MENU", "VAULT_FILL", "MCP_HELD", "MCP_ASK", "NO_SESSION", "PANE_CLOSED", "MISSING_ID",
  "SCHEDULE_ELSEWHERE", "PANE_ELSEWHERE", "NO_BROWSER", "DRAFT_PENDING"
] as const;
export type NousHoldCode = (typeof NOUS_HOLD_CODES)[number];
const HOLD_CODES: ReadonlySet<string> = new Set(NOUS_HOLD_CODES);
export const isNousHoldCode = (value: unknown): value is NousHoldCode => typeof value === "string" && HOLD_CODES.has(value);
/** Typed facts a refusal carries beside its code (ROOM_FULL: the effective cap; SCHEDULE_ELSEWHERE: its room; NO_BROWSER: the pane). */
export interface NousHoldFacts { paneCap?: number; roomId?: string; paneId?: string }
/** Marks a thrown error with its hold code (and its facts). */
export const withHoldCode = <E extends Error>(error: E, holdCode: NousHoldCode, facts: NousHoldFacts = {}): E & { holdCode: NousHoldCode } & NousHoldFacts => Object.assign(error, { holdCode }, facts);
/** The facts a coded error carries. */
export const holdFactsOf = (value: unknown): NousHoldFacts => {
  const { paneCap, roomId, paneId } = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  return { ...(typeof paneCap === "number" ? { paneCap } : {}), ...(typeof roomId === "string" ? { roomId } : {}), ...(typeof paneId === "string" ? { paneId } : {}) };
};
/** The hold code an error (or a tool outcome) carries, or null. */
export const holdCodeOf = (value: unknown): NousHoldCode | null => {
  const code = value && typeof value === "object" ? (value as { holdCode?: unknown }).holdCode : undefined;
  return isNousHoldCode(code) ? code : null;
};
