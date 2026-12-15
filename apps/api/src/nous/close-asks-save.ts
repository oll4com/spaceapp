import type { Pane } from "@space/contracts";
import { paneLabel } from "./digest.js";
import { NOUS_SAVE_TEXT } from "./save-request.js";
import type { NousToolOutcome } from "./tool-deps.js";

/**
 * 5-7/12: 46 space_close_pane calls in 48 h were refused only for "save not asked" on finished panes (closeReadyGuard `askSave`).
 * The close sends them "save to memory" itself (send guards apply); Nous closes each once its save is verified (operator 15/12: Space closes nothing itself);
 * null when there is none to ask or the send was refused, so the close refusal stands. The other panes of the call close on their own.
 */
export async function closeAsksSave(askSave: Pane[], ids: string[], send: (panes: string[], text: string) => Promise<NousToolOutcome>,
  closeRest: (panes: string[]) => Promise<NousToolOutcome>): Promise<NousToolOutcome | null> {
  if (!askSave.length) return null;
  const asked = await send(askSave.map((pane) => pane.id), NOUS_SAVE_TEXT);
  if (!asked.ok) return null;
  const names = askSave.map(paneLabel).join(", "), one = askSave.length === 1, rest = ids.filter((id) => !askSave.some((pane) => pane.id === id));
  const note = `Asked ${names} to "${NOUS_SAVE_TEXT}": close ${one ? "it" : "each"} (space_close_pane) once its save is verified; its closeout line says when.\n${asked.result}`;
  const others = rest.length ? await closeRest(rest) : null;
  return others ? { ...others, result: `${note}\n${others.result}` } : { ...asked, display: `Asked ${names} to save; close once verified`, result: note };
}
