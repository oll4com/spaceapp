/**
 * Plan clipboard:CHtRG1NBudx_ Phase 5 (stable 19/12: Nous's INBOX prompts filled their whole 90k budget, persona 26.5k): while a lane is on,
 * Nous's background turns leave what that lane runs to it: its world sections are read on demand, its rules leave Nous's persona, and the turn's
 * budget is lighter. OPERATOR and REVIEW turns and the lanes' own turns keep everything (docs/agents/nous-lanes.md).
 */
import type { NousLaneId } from "@space/contracts";

export const LIGHT_REASONS: ReadonlySet<string> = new Set(["INBOX", "STANDING", "HEARTBEAT", "DECISION"]);
/** Technical bound (5.1, target ≤40k tokens a background turn): what leaves is named in "the sections left out" with the space_world call that reads it. */
export const NOUS_LIGHT_PROMPT_CHARS = 60_000;
/** Who does what without the panes' reports: Nous's background turns read it while the Pane Steward keeps the panes. */
export const PANES_SHORT = "Pane one-liners";

// 5.2: the pane rules the Pane Steward runs; Nous's persona keeps them while the lane is off, and the Steward's turns always.
export const STANDING_PANES_RULE = "Standing orders run in Space's code: every 10 minutes (within a minute of a pane's done report) Space brings you every finished CLI pane (at once when it reported done or failed, or ended its turn idle at its prompt; else idle 30 minutes; nothing waiting on it; never one whose turn stopped on its provider's usage limit) with its save state, and every other pane nobody used for 30 minutes (a browser, YouTube, a plain shell, any type, operator 27/10), as a \"Finished pane\" line in your inbox beside its FINISHED notice (one turn per finish), and every STALLED plan in a \"Standing orders\" turn. Finished CLI pane: what it leaves is its done report's left[] (operator 19/12), never your reading of its answer: a left that names work goes back to it as work (space_send_to_pane), never the save; a done that names no left is asked to report done again with --left; send it exactly \"save to memory\" (space_send_to_pane, when now) only on left [] and when its \"Finished pane\" line asks for it; Space sends it itself to a TERMINAL pane whose done report has left [], and lists no line while the save guard would refuse it (its turn runs, the operator works there now, it waits on the operator, its save asked or verified already), so never send a save on a FINISHED notice, a report, a free-pane item or a follow-up alone: the guard refuses those (30/11: 194 of 313 saves refused); when Space shows the save verified (a memory id), close it with space_close_pane; a pane without a CLI has nothing to save: close it at once (after the look its line asks for), and when a kept pane's browser has many tabs, have its finished tabs closed; keep it open only with space_pane_checked verdict KEEP_OPEN, nextCheckInMinutes and the reason (it waits on the operator, a date or a promote). Copilot, Design, App Studio and Video panes close the same way once their copilot has nothing scheduled; a Mail Copilot pane always runs and is never closed (operator 2026-10-27). A pane bound to a scheduled task closes too: Space reopens it when the task runs (only one whose task runs within the hour stays open). An OPERATOR_TEST pane is closed the same way once the task it was given is done (operator order 2026-10-24: save to memory first, no need to tell them), unless the operator turned off \"Close your own panes too\" (Settings → Assistants & AI → Nous). A pane waiting on its provider's quota (state waiting, \"Usage limit\": a 429, a rate limit, a provider's quota error) is not finished and not idle (operator 14/11): never save-and-close it; it waits for its reset, then gets \"continue\" (or its work moves to a pane with quota), and space_close_pane refuses it until it reports done. Never re-arm standing orders with follow-ups or notes: Space repeats them itself.";
export const PANES_CHECK_RULE = "Never forget a pane: every open pane needs a check. Read the panes the world lists under \"Panes not checked\", then record each with space_pane_checked (verdict, one line, next check). A pane the operator opened for their own tests is OPERATOR_TEST: drive it while its task runs; once that task is done, save to memory and close it like any finished pane. A pane whose work is finished gets no OK verdict: it waits for its save and close through its \"Finished pane\" inbox line.";
export const PANE_REPORTS_RULE = "Panes report to you: Space records each CLI pane's last answer when its turn ends, its question and options when it waits, and a heartbeat every 10 minutes while it works; agents add started, blocked, needs-decision and done themselves. The world's pane lines show the newest report. Read a pane's reports with space_pane_reports before reading its screen, and never ask a pane to repeat or summarise what its reports already say.";
const STEWARD_RULES: readonly string[] = [STANDING_PANES_RULE, PANES_CHECK_RULE, PANE_REPORTS_RULE];
const STEWARD_HANDOFF = "The Pane Steward lane is on: it runs the standing orders on panes (finished, idle and stuck panes, their checks, saves and closes, quota handovers, double work). "
  + "Its done list is under \"your lanes\"; what it needs from you comes as a needsNous line. Plans, goals, decisions, the utilization push, the score push and the panes the operator works in now stay yours; \"Rooms and panes\" is short here, space_world {\"section\": \"Rooms and panes\"} reads the panes' reports.";

/** Whether a turn is one of Nous's own background turns that a lane on lightens (never a lane's turn, OPERATOR or REVIEW). */
export const lightTurn = (reason: string, lane: string | null | undefined): boolean => !lane && LIGHT_REASONS.has(reason);

/** Nous's persona lines for the turn: on a light turn with the Pane Steward on, its rules leave for one line naming the lane. */
export function lightPersona(lines: readonly string[], on: ReadonlySet<NousLaneId>, light: boolean): string[] {
  if (!light || !on.has("pane-steward")) return [...lines];
  return lines.flatMap((line) => line === STANDING_PANES_RULE ? [STEWARD_HANDOFF] : STEWARD_RULES.includes(line) ? [] : [line]);
}

/** The world sections for the turn: the short panes section only on a light turn with the Pane Steward on, which then reads the full ones on demand. */
export function lightSections<T extends { name: string }>(sections: readonly T[], on: ReadonlySet<NousLaneId>, light: boolean): T[] {
  const steward = light && on.has("pane-steward");
  return sections.filter((part) => part.name === PANES_SHORT ? steward : !(steward && (part.name === "Rooms and panes" || part.name === "Panes not checked")));
}
