import { CLOSEOUT_NEXT } from "./save-request.js";
import type { NousToolDeps } from "./tool-deps.js";

const CLOSE_IT = /: close it \(space_close_pane\) or give it its next work$/;

/**
 * space_send_to_pane's "save to memory" refusals (standing-orders.ts `saveRepeats`). Slice 36, step log 11-18/12: 54 "saved already: close it",
 * 22 of them then refused by the close guard (plan-open, busy, keep-open): a pane whose close is held gets that hold's next step instead.
 */
export async function saveRepeatLines(closeouts: NousToolDeps["closeouts"], owner: string, roomId: string, paneIds: readonly string[]): Promise<Map<string, string>> {
  const repeats = closeouts?.saveRepeats ? await closeouts.saveRepeats(owner, paneIds).catch(() => new Map<string, string>()) : new Map<string, string>();
  if (!closeouts?.roomCloseouts || ![...repeats.values()].some((line) => CLOSE_IT.test(line))) return repeats;
  const held = new Map((await closeouts.roomCloseouts(owner, roomId).catch(() => [])).filter((entry) => !entry.closable && entry.skip).map((entry) => [entry.pane.id, entry.skip!]));
  return new Map([...repeats].map(([id, line]) => { const skip = held.get(id); return [id, skip ? line.replace(CLOSE_IT, `; space_close_pane holds it (${skip}): ${CLOSEOUT_NEXT[skip]}`) : line]; }));
}
