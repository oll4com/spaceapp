import type { Pane, Room } from "@space/contracts";
import type { RoomPaneObservation } from "../room-pane-control.js";
import { spaceTypedTexts } from "../cli-prompt-submit.js";
import { paneLabel } from "./digest.js";
import { clipText } from "./tool-definitions.js";
import { isClosedPane } from "./tool-guards.js";
import type { NousToolDeps } from "./tool-deps.js";

/** A time wait shorter than this whose note names a pane is that pane's (30/11 REVIEW). */
export const NOTE_PANE_WAIT_MS = 90 * 60_000;

type PaneWaitDeps = Pick<NousToolDeps, "rooms" | "listPanes" | "inspectPane" | "paneLastReport">;

/** Follow-ups that wait on a pane: one finished already is read now, one at work wakes Nous when its turn ends. */
export function createPaneWaits(deps: PaneWaitDeps, sent: Map<string, Array<{ text: string; at: number }>>) {
  const lastReport = (owner: string, pane: Pane) => deps.paneLastReport ? deps.paneLastReport(owner, pane.id).catch(() => null) : Promise.resolve(null);
  /** Space typed text into the pane after `since` (a brief just sent): a turn is coming. */
  const typedSince = (pane: Pane, seen: RoomPaneObservation | null, since: number) =>
    [...(sent.get(pane.id) ?? []), ...(seen?.sessionId ? spaceTypedTexts(seen.sessionId) : [])].some((entry) => entry.at > since);

  /** A pane follow-up fires when the pane's turn ends, so on a pane that reported done or failed, sits idle and got nothing since, it would wait for a turn nobody started. */
  async function finished(owner: string, pane: Pane): Promise<string | null> {
    const last = await lastReport(owner, pane);
    if (!last || (last.status !== "DONE" && last.status !== "FAILED")) return null;
    const seen = await deps.inspectPane(pane).catch(() => null);
    if (seen?.state !== "IDLE" || typedSince(pane, seen, Date.parse(last.at))) return null;
    return `${paneLabel(pane)} reported ${last.status.toLowerCase()} at ${last.at.slice(11, 16)} UTC ("${clipText(last.summary, 160)}") and sits idle with nothing sent since: its result is there now and its turn will not end again on its own. `
      + "Read it in this turn (space_pane_reports), then send its next step or close it. Nothing was set; if you will send it work first, send it and add the follow-up after, or give reason.";
  }

  /** The one open pane a note names as "Room/Pane" or by its id. */
  async function named(owner: string, note: string): Promise<Pane | null> {
    const text = note.toLowerCase();
    const hits: Pane[] = [];
    for (const room of await deps.rooms?.(owner).catch(() => [] as Room[]) ?? []) {
      for (const pane of (await deps.listPanes(room.id).catch(() => [] as Pane[])).filter((entry) => !isClosedPane(entry))) {
        if (note.includes(pane.id) || [pane.paneName, pane.title].some((name) => name && text.includes(`${room.name}/${name}`.toLowerCase()))) hits.push(pane);
      }
    }
    return hits.length === 1 ? hits[0]! : null;
  }

  /** 30/11 REVIEW (3 of 24 deferrals could have run; 29/11 19:52Z "Read Bruno/Cody report" waited its hour, Cody reported 20:24Z): a time wait under
   * NOTE_PANE_WAIT_MS whose note names one open pane reads it now when it finished, becomes that pane's turn end when it works, else keeps its time. */
  async function forNote(owner: string, note: string, dueInMs: number): Promise<{ readNow: string } | { pane: { paneId: string; paneLabel: string }; said: string } | null> {
    const pane = dueInMs < NOTE_PANE_WAIT_MS ? await named(owner, note) : null;
    if (!pane) return null;
    const done = await finished(owner, pane);
    if (done) return { readNow: done };
    const seen = await deps.inspectPane(pane).catch(() => null);
    const last = await lastReport(owner, pane);
    if (seen?.state !== "RUNNING" && !typedSince(pane, seen, last ? Date.parse(last.at) : 0)) return null;
    return { pane: { paneId: pane.id, paneLabel: paneLabel(pane) }, said: ` Its note names ${paneLabel(pane)}, at work now: it fires when that pane's turn ends, not at the time given.` };
  }

  return { finished, forNote };
}
