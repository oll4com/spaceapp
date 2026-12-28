import { cliToggleRuntimeIds, type Pane } from "@space/contracts";
import { isCliPane } from "../pane-guards.js";

/**
 * Recount 23/12 (plan WDP2IqgD5Jck step 4): 25 of 48 repeated "save to memory" sends followed new work Nous had sent the pane. Work sent to a CLI pane
 * asks for the pane's own save after its last report, which `verifyNow` (standing-orders.ts) counts unasked, so no separate save is sent; as date-park-reopen.ts does for a reopen.
 */
export const OWN_SAVE_NOTE = "\n\n(Space: when this work is done, after your last report (space-progress), save what changed to Space Memory (space-memory-save) before you end the turn.)";

/**
 * The text a work send types: the own-save note added when every pane is a plain CLI pane that saves to memory (savesToMemory in standing-orders.ts; copilots
 * take briefs), unless it is no new work (`noWork`: an answer relayed, a memory-only text), a slash command (the note would break it) or already asks for a save.
 */
export function withOwnSave(text: string, panes: ReadonlyArray<Pick<Pane, "mode" | "terminalRuntimeId">>, noWork = false): string {
  const saving = panes.length > 0 && panes.every((pane) => pane.mode === "TERMINAL" && isCliPane(pane) && (cliToggleRuntimeIds as readonly string[]).includes(pane.terminalRuntimeId ?? ""));
  return saving && !noWork && !text.trimStart().startsWith("/") && !/space-memory-save/i.test(text) ? `${text}${OWN_SAVE_NOTE}` : text;
}
