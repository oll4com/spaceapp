import type { LeftReport } from "./done-left.js";
import { within } from "./lessons.js";
import { closeoutKeepsOpen } from "./pane-later-holds.js";
import { paneState } from "./pane-state.js";
import { closeoutActionOf, closeoutCode, CloseoutAction, type CloseoutCode } from "./save-request.js";
import type { RoomCloseout } from "./tool-deps.js";

/**
 * Plan clipboard:y53qIzTT8fWv step 5: 22/12 02:35-15:35Z Space refused 156 of 299 closes and 236 of 758 sends, most of them a save or a close of a pane its guard
 * holds (plan-open: 117), whose line said only "done". Read only: the guards' own reading (`roomCloseouts`), said on the pane's line before the call.
 * Each open pane whose save or close the guards refuse now (pane id → its mark); a working pane's state already says so, and a pane that only lacks its save has none.
 */
export async function paneHoldLines(closeouts: readonly RoomCloseout[], lastWork: (paneId: string) => Promise<LeftReport | null>): Promise<Map<string, string>> {
  const marks = await Promise.all(closeouts.filter((entry) => !entry.closable).map(async (entry) => {
    const code: CloseoutCode = closeoutCode(entry);
    if (code === "busy") return null;
    if (closeoutActionOf(code) !== CloseoutAction.SAVE) return [entry.pane.id, `${closeoutKeepsOpen(entry.skip) || code === "save-pending" ? "save and close" : "close"} refused now (${code})`] as const;
    // The save guard's own check past the closeout (tools.ts `leftHold`): a done that leaves work, unless a date reopens the pane.
    return !entry.reopenAt && paneState({ last: await lastWork(entry.pane.id).catch(() => null) }) === "WORK_LEFT" ? [entry.pane.id, "save and close refused now (WORK_LEFT)"] as const : null;
  }));
  return new Map(marks.filter((mark) => mark !== null));
}

/** The marks for one world read; a read that fails or outlasts `waitMs` (an operator turn) adds none, so it never holds the turn. */
export async function readPaneHolds(closeouts: Promise<RoomCloseout[]> | undefined, lastWork: (paneId: string) => Promise<LeftReport | null>, waitMs: number | null): Promise<Map<string, string>> {
  const read = (closeouts ?? Promise.resolve([])).then((entries) => paneHoldLines(entries, lastWork));
  return await (waitMs === null ? read : within(read, waitMs)).catch(() => null) ?? new Map();
}
