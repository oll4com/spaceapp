import { nothingLeft, type LeftReport } from "./done-left.js";

/**
 * Plan clipboard:eGnPLOrIPPAU Φ1.5 (operator 19/12): the one reading of a CLI pane's state, from structured sources only: its CLI's live state
 * (inspectPane, from the CLI's protocol where it has one), Space Control's queued prompts, who prompted it last and its own space-progress report.
 * Never its screen text or last answer. The first row that matches wins.
 */
export type PaneState = "BUSY" | "WAITS_OPERATOR" | "FINISHED" | "WORK_LEFT" | "WORK_OPEN" | "NO_DONE";

export interface PaneStateInput {
  /** inspectPane().state: RUNNING | IDLE | WAITING_FOR_INPUT | EXITED | ERROR | UNKNOWN. */
  live?: string | null;
  /** Prompts Space Control holds for its next turn. */
  queued?: number;
  /** The operator in person prompted it last and has not written since its answer. */
  operatorLast?: boolean;
  /** Its own newest work report (space-progress). */
  last: LeftReport | null;
}

// WAITING too (operator 15/11 nous_msg:9f70dbbe: a pane that reported waiting was saved and closed under the operator).
const WAITING_REPORTS = new Set(["BLOCKED", "NEEDS_DECISION", "NEEDS_YOU", "QUESTION", "WAITING"]);

export const PANE_STATE_TABLE: ReadonlyArray<readonly [PaneState, (input: PaneStateInput) => boolean]> = [
  ["BUSY", (input) => input.live === "RUNNING" || (input.queued ?? 0) > 0],
  ["WAITS_OPERATOR", (input) => input.live === "WAITING_FOR_INPUT" || Boolean(input.operatorLast) || WAITING_REPORTS.has(input.last?.status ?? "")],
  ["FINISHED", (input) => input.last?.status === "FAILED" || nothingLeft(input.last)],
  ["WORK_LEFT", (input) => input.last?.status === "DONE"],
  ["WORK_OPEN", (input) => Boolean(input.last)],
  ["NO_DONE", () => true],
];

export const paneState = (input: PaneStateInput): PaneState => PANE_STATE_TABLE.find(([, matches]) => matches(input))![0];

/** Operator 22/12 «ένα pane που περιμένει deploy ή build να παίρνει άλλη δουλειά όσο περιμένει»: its own last report waits and asks nobody anything (a wait on the operator carries `needs`, a card or a decision). */
export const waitsElsewhere = (last: { status: string; needs?: string | null } | null | undefined): boolean => last?.status === "WAITING" && !last.needs;

/** Why the waiting report holds it, for the operator-wait guards; null when no structured source says it waits. */
export function waitsReason(report: { status: string } | null, operatorLast: boolean): string | null {
  if (operatorLast) return "the operator prompted it last and has not written since its answer";
  return report && WAITING_REPORTS.has(report.status) ? `its last report is ${report.status.toLowerCase().replace("_", " ")}` : null;
}
