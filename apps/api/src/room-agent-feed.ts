import type { RoomAgentEvent, RoomAgentTimelineMessage } from "@space/contracts";

/** `earlier`: how many older "finished" events of the same pane this card stands for. */
export type RoomAgentFeedEvent = RoomAgentEvent & { earlier?: number };

/** Technical: cards one session answer carries (23/12: 2,920 events in one room, sent on every poll); GET `/room-agent?events=N` reads further back. */
export const ROOM_AGENT_FEED_PAGE = 100;

/** The dock's cards from events listed newest first: one "finished" card per pane, the newest `limit` cards and every event still waiting. */
export function roomAgentFeed(events: RoomAgentEvent[], limit = ROOM_AGENT_FEED_PAGE): { events: RoomAgentFeedEvent[]; older: number } {
  const finished = new Map<string, RoomAgentFeedEvent>();
  const cards: RoomAgentFeedEvent[] = [];
  for (const event of events) {
    if (event.status === "ACKED") continue;
    if (event.kind !== "FINISHED") { cards.push(event); continue; }
    const key = JSON.stringify([event.paneId, event.paneName]);
    const newest = finished.get(key);
    if (newest) { newest.earlier = (newest.earlier ?? 0) + 1; continue; }
    const card = { ...event };
    finished.set(key, card);
    cards.push(card);
  }
  const shown = cards.filter((event, index) => index < limit || (event.severity === "ATTENTION" && (event.status === "OPEN" || event.status === "ESCALATED")));
  return { events: shown, older: cards.length - shown.length };
}

/**
 * What the room monitor saw, as the dock's rows, oldest first. The row's id is the event id, so an event that becomes
 * HANDLED, ESCALATED or RESOLVED updates the same row.
 */
export function roomAgentEventRows(events: RoomAgentFeedEvent[]): RoomAgentTimelineMessage[] {
  return events
    .map((event): RoomAgentTimelineMessage => ({
      id: event.eventId, role: "system", content: event.title, status: "COMPLETED", createdAt: event.createdAt,
      meta: { type: "MONITOR_EVENT", eventId: event.eventId, eventKind: event.kind, severity: event.severity, status: event.status,
        decision: event.decision, detail: event.detail, paneId: event.paneId, paneName: event.paneName, updatedAt: event.updatedAt,
        ...(event.earlier ? { earlier: event.earlier } : {}) }
    }))
    .sort((left, right) => (left.createdAt ?? "").localeCompare(right.createdAt ?? ""));
}
