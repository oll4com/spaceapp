// 14/12 08:18Z (lessons-close-by-name-wrong-pane): Nous closed "Emma" meaning the stray pane of 08:11, but Emma was by then Iris's browser opened 3 min before.
import type { Pane } from "@space/contracts";
import type { NousToolOutcome } from "./tool-deps.js";

/** A room has 16 names for up to 16 panes, so a freed name comes back at once; a pane this young may carry a name Nous read for another one. */
export const YOUNG_PANE_MS = 15 * 60_000;

/** Panes named (not by id) whose name reached another pane before (`reused`: pane id → that pane's id) and that opened under YOUNG_PANE_MS ago
 * close only by their id: a refusal naming each id, or null. */
export function youngByNameGuard(refs: unknown[], panes: Pane[], reused: ReadonlyMap<string, string>, now = Date.now()): NousToolOutcome | null {
  const young = panes.filter((pane, index) => {
    const ref = String(refs[index] ?? "").trim();
    return ref !== pane.id && `pane:${ref}` !== pane.id && reused.has(pane.id) && now - Date.parse(pane.createdAt) < YOUNG_PANE_MS;
  });
  if (!young.length) return null;
  const listed = young.map((pane) => `${pane.paneName ?? pane.title} is now ${pane.id} (${pane.mode.toLowerCase()}, opened ${Math.max(0, Math.round((now - Date.parse(pane.createdAt)) / 60_000))} min ago; `
    + `the name reached ${reused.get(pane.id)} before)`).join("; ");
  return { ok: false, refused: true, display: "Not closed: that name is on a new pane",
    result: `Pane names are reused as soon as a pane closes: ${listed}. If this new pane is the one you mean, close it again with its id; `
      + "if you meant the earlier pane of that name, it is closed already. Nothing was closed." };
}
