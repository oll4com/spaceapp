import type { Pane } from "@space/contracts";
import type { RoomPaneObservation } from "../room-pane-control.js";
import { paneLabel } from "./digest.js";

// 4/12 06:56Z Dana: space-control's RAIL_CLI_NOT_RESTARTED (a forced restart that still left the old CLI) is a refusal with the next step, not a failed tool.
const NOT_RESTARTED = /^The CLI did not restart even when forced:\s*/;

/** The refusal text when every pane the restart did not complete is one a forced restart could not replace; else null. */
export function forcedRestartRefusal(entries: ReadonlyArray<{ paneId?: string | null; detail?: string }>, panes: readonly Pane[]): string | null {
  if (!entries.length || !entries.every((entry) => NOT_RESTARTED.test(entry.detail ?? ""))) return null;
  const named = entries.map((entry) => {
    const pane = panes.find((item) => item.id === entry.paneId);
    return `${pane ? `${paneLabel(pane)} (${pane.id})` : entry.paneId ?? "the pane"}: ${(entry.detail ?? "").replace(NOT_RESTARTED, "")}`;
  });
  return `Restart tried twice (stop, then forced) and the CLI is not replaced: ${named.join("; ")}. Do not restart it again. `
    + "Next: close it (space_close_pane), open a new pane of the same kind and CLI in that room (space_open_panes), then send it its work again.";
}

/** Slice 17 (Daily Nous errors: "status FAILED ... results[{paneId…" ×1): each pane a restart did not complete, why, its re-read, and what to do; null when none. */
export function restartAdvice(entries: ReadonlyArray<{ paneId?: string | null; status?: string; detail?: string; error?: string }>, panes: readonly Pane[],
  seen: ReadonlyMap<string, RoomPaneObservation | null>, up: (read: RoomPaneObservation | null | undefined) => boolean): string | null {
  if (!entries.length) return null;
  const why = entries.map((entry) => {
    const pane = panes.find((item) => item.id === entry.paneId);
    const read = entry.paneId && seen.has(entry.paneId) ? ` Read again for up to 30 s: ${up(seen.get(entry.paneId)) ? "now at its prompt" : `state ${seen.get(entry.paneId)?.state ?? "unreadable"}`}.` : "";
    return `${entry.status} ${pane ? paneLabel(pane) : entry.paneId ?? "restart"}: ${(entry.error || entry.detail || "no reason given").replace(/\s*\n\s*/g, " ")}${read}`;
  });
  return `${why.join("\n")}\nRead the pane (space_read_pane): if its CLI is back at a prompt, the restart took; if not, restart it once more, `
    + "and if that fails too, close it (space_close_pane) and open a new pane (space_open_panes).";
}
