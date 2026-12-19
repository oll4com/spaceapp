/**
 * 19/12 recount (engproj:z-R7yZqSM9Wg): 128 saves refused by the save second check in 24 h, most of them repeats, and 37 closes by a name that had
 * passed to a new pane. The check's LEFT_WORK holds a pane's save until the pane reports again; the standing orders read the hold here.
 */
import type { BoardPaneInput } from "./pane-board.js";

export interface LeftWork { at: string; left: string }

/** Pane id → the LEFT_WORK verdict on its answer of `at`, fed by the second check's audit rows (save-second-check.ts `record`). */
export function createLeftWorkHold() {
  const held = new Map<string, LeftWork>();
  return {
    note(paneId: string, result: Record<string, unknown>): void {
      if (result.verdict === "LEFT_WORK" && typeof result.reportAt === "string" && typeof result.left === "string") held.set(paneId, { at: result.reportAt, left: result.left });
      else if (result.verdict === "PASS") held.delete(paneId);
    },
    get: (paneId: string): LeftWork | null => held.get(paneId) ?? null
  };
}

/** The hold still covering the pane: none of its reports is newer than the answer the check read. */
export function leftWorkHeld(input: Pick<BoardPaneInput, "pane" | "report">, read: ((paneId: string) => LeftWork | null) | undefined): LeftWork | null {
  const held = read?.(input.pane.id);
  return held && (!input.report || Date.parse(input.report.at) <= Date.parse(held.at)) ? held : null;
}

export const leftWorkLine = (held: LeftWork, hhmm: (at: string) => string) => `the second check read its answer of ${hhmm(held.at)} as leaving work: "${held.left.replace(/\s+/g, " ")}"`
  + " → send it that work (space_send_to_pane); no save or close until it reports again";
