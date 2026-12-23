import type { Pane, Room } from "@space/contracts";
import type { RoomPaneObservation } from "../room-pane-control.js";
import { spaceTypedTexts } from "../cli-prompt-submit.js";
import { isCopilotPaneMode } from "../room-pane-commands.js";
import { paneLabel } from "./digest.js";
import { clipText } from "./tool-definitions.js";
import { isClosedPane } from "./tool-guards.js";
import type { NousToolDeps } from "./tool-deps.js";

/** A time wait shorter than this whose note names a pane is that pane's (30/11 REVIEW; 6/12 REVIEW: "under 2 h"). */
export const NOTE_PANE_WAIT_MS = 120 * 60_000;
/** A report that waits on someone else (the operator, a decision, a queue): its pane's turn can still end without Space typing. */
const WAITS_ON_OTHERS = new Set(["BLOCKED", "NEEDS_DECISION", "NEEDS_YOU", "WAITING", "QUESTION"]);

/** What a held pane follow-up adds to finished()'s fact. */
export const PANE_FINISHED_HELD = " Nothing was set; if you will send it work first, send it and add the follow-up after, or give reason. "
  + "If it should still wait (a running job, a later time), make the call again with that time (at or inMinutes): in this turn it passes.";

type PaneWaitDeps = Pick<NousToolDeps, "rooms" | "listPanes" | "inspectPane" | "paneLastReport">;

/** Follow-ups that wait on a pane: one finished already is read now, one at work wakes Nous when its turn ends. */
export function createPaneWaits(deps: PaneWaitDeps, sent: Map<string, Array<{ text: string; at: number }>>) {
  const lastReport = (owner: string, pane: Pane) => deps.paneLastReport ? deps.paneLastReport(owner, pane.id).catch(() => null) : Promise.resolve(null);
  /** Space typed text into the pane after `since` (a brief just sent): a turn is coming. */
  const typedSince = (pane: Pane, seen: RoomPaneObservation | null, since: number) =>
    [...(sent.get(pane.id) ?? []), ...(seen?.sessionId ? spaceTypedTexts(seen.sessionId) : [])].some((entry) => entry.at > since);
  // 7/12 (Alex/Nik "CI run … in progress", held 4 times in one turn 07:42Z without reason): held once per turn and pane, as lessonHold is; a repeat passes only with a time (a pane-only wait on an idle pane never fires).
  const heldOnce = new Map<string, number>();

  /** A pane follow-up fires when the pane's turn ends, so on a pane that sits idle with nothing sent since its last report, it would wait for a turn nobody started.
   * 6/12 REVIEW: a DONE is mostly followed by its TURN_END or a HEARTBEAT row, so any last report counts but one that waits on someone else. */
  async function finished(owner: string, pane: Pane, turnId?: string): Promise<string | null> {
    // 7/12 REVIEW (Cleo/Emma, Engineer lead, held 5 times 17:40-18:41Z on a 10:25Z report): a copilot's next turn comes from its own queue, not a Nous send.
    if (isCopilotPaneMode(pane.mode)) return null;
    const key = `${turnId}|${pane.id}`;
    if (turnId && heldOnce.has(key)) return null;
    const last = await lastReport(owner, pane);
    if (!last || WAITS_ON_OTHERS.has(last.status)) return null;
    const seen = await deps.inspectPane(pane).catch(() => null);
    if (seen?.state !== "IDLE" || typedSince(pane, seen, Date.parse(last.at))) return null;
    if (turnId) {
      for (const [old, at] of heldOnce) if (Date.now() - at > 6 * 3_600_000) heldOnce.delete(old);
      heldOnce.set(key, Date.now());
    }
    return `${paneLabel(pane)} reported ${last.status.toLowerCase().replace("_", " ")} at ${last.at.slice(11, 16)} UTC ("${clipText(last.summary, 160)}") and sits idle with nothing sent since: its result is there now and its turn will not end again on its own. `
      + "Read it in this turn (space_pane_reports), then send its next step or close it.";
  }

  /** The open panes a note names as "Room/Pane" or by its id. */
  async function named(owner: string, note: string): Promise<Pane[]> {
    const text = note.toLowerCase();
    const hits: Pane[] = [];
    for (const room of await deps.rooms?.(owner).catch(() => [] as Room[]) ?? []) {
      for (const pane of (await deps.listPanes(room.id).catch(() => [] as Pane[])).filter((entry) => !isClosedPane(entry))) {
        if (note.includes(pane.id) || [pane.paneName, pane.title].some((name) => name && text.includes(`${room.name}/${name}`.toLowerCase()))) hits.push(pane);
      }
    }
    return hits;
  }

  /** 30/11 REVIEW (3 of 24 deferrals could have run; 29/11 19:52Z "Read Bruno/Cody report" waited its hour, Cody reported 20:24Z): a time wait under
   * NOTE_PANE_WAIT_MS whose note names open panes reads one now when it finished (6/12 REVIEW: "Read Alex/Andy … Read Cleo/Andy" named two), becomes
   * the one pane's turn end when it works, else keeps its time. */
  async function forNote(owner: string, note: string, dueInMs: number, turnId?: string): Promise<{ readNow: string } | { pane: { paneId: string; paneLabel: string }; said: string } | null> {
    const panes = dueInMs < NOTE_PANE_WAIT_MS ? await named(owner, note) : [];
    for (const each of panes) {
      const done = await finished(owner, each, turnId);
      if (done) return { readNow: done };
    }
    const pane = panes.length === 1 ? panes[0]! : null;
    if (!pane) return null;
    const seen = await deps.inspectPane(pane).catch(() => null);
    const last = await lastReport(owner, pane);
    if (seen?.state !== "RUNNING" && !typedSince(pane, seen, last ? Date.parse(last.at) : 0)) return null;
    return { pane: { paneId: pane.id, paneLabel: paneLabel(pane) }, said: ` Its note names ${paneLabel(pane)}, at work now: it fires when that pane's turn ends, not at the time given.` };
  }

  return { finished, forNote };
}
