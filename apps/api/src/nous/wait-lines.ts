import type { NousTurnItem } from "./turn-items.js";
import { NEEDS_YOU } from "../space-lines.js";

/** Queue item 39 (28/10 10:58 and 11:08 BKK): a wait that flickers re-raises the same WAITING event, and Nous ran a turn for each. */
export const NOUS_WAIT_LINE_REPEAT_MS = 60 * 60_000;

/**
 * Whether a WAITING/STUCK inbox line for a pane is new: the same pane, kind and question text within NOUS_WAIT_LINE_REPEAT_MS is not
 * sent again (the monitor still records the event); a changed text or an hour later is.
 */
export function createWaitLineGate(now: () => number = Date.now) {
  const sent = new Map<string, { text: string; at: number }>();
  return (paneId: string, kind: string, text: string): boolean => {
    const key = `${paneId}:${kind}`;
    const last = sent.get(key);
    if (last && last.text === text && now() - last.at < NOUS_WAIT_LINE_REPEAT_MS) return false;
    if (sent.size > 2_000) sent.clear();
    sent.set(key, { text, at: now() });
    return true;
  };
}

/**
 * Slice 33 (goal 401b115b, 18/12 06:49 Andy): a wait the Room Agent gave up on (ESCALATED, "Needs you: …") repeated its OPEN line's text,
 * so the gate above dropped it and Nous never heard the wait was now its own. The give-up is its own line, part of the gate text.
 */
export const roomAgentGaveUp = (event: { kind: string; status: string; decision?: string | null }) => (event.kind === "WAITING" || event.kind === "STUCK") && event.status === "ESCALATED" && event.decision
  ? `. The Room Agent gave up on it (${event.decision.replace(NEEDS_YOU, "")}): it is yours now, act in the pane (space_send_to_pane or space_answer_pane) or raise your own card with \`checked\``
  : "";

/**
 * Slice 34 (goal 401b115b; step log 16/12 06:49-08:22: Alex/Bob's "…&& date -u" wait reached turn 63bebe68 with no item, the turn answered in words
 * and the pane waited 95 min): a wait the Room Agent gave up on is a WAIT item, so a turn that leaves it without an act on that pane is held.
 */
export const gaveUpWaitItem = (event: { eventId: string; kind: string; status: string; decision?: string | null; paneId?: string | null }, paneName: string, line: string): NousTurnItem | null =>
  event.paneId && roomAgentGaveUp(event) ? { key: `wait-gave-up:${event.eventId}`, kind: "WAIT", pane: event.paneId, paneName, line, always: true } : null;
