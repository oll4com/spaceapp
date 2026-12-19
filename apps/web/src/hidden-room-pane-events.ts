import { parseStreamEvent } from "./app-shell-utils.js";

/** A pane of some room was created, updated or closed (operator 18/12: hidden Warm rooms refresh on this, not every 30 s). */
export const ROOM_PANES_CHANGED_EVENT = "space:room-panes-changed";
const PANE_EVENT_TYPES = ["PANE_CREATED", "PANE_UPDATED", "PANE_CLOSED"] as const;

export function forwardRoomPaneEvents(source: EventSource): () => void {
  const forward = (message: MessageEvent<string>) => {
    const roomId = parseStreamEvent(message.data)?.roomId;
    if (roomId) window.dispatchEvent(new CustomEvent(ROOM_PANES_CHANGED_EVENT, { detail: { roomId } }));
  };
  for (const type of PANE_EVENT_TYPES) source.addEventListener(type, forward as EventListener);
  return () => {
    for (const type of PANE_EVENT_TYPES) source.removeEventListener(type, forward as EventListener);
  };
}

/** A burst of pane events (a turn updates its pane many times) becomes one read per room. */
export const HIDDEN_ROOM_PANES_REFRESH_DELAY_MS = 500;

/** Calls `refresh` for a pane change in a warm room that is not on screen; the active room has its own stream. */
export function onHiddenWarmRoomPanesChanged(
  rooms: () => { warmRoomIds: readonly string[]; activeRoomId: string | null },
  refresh: (roomId: string) => void
): () => void {
  const timers = new Map<string, number>();
  const listener = (event: Event) => {
    const roomId = (event as CustomEvent<{ roomId?: unknown }>).detail?.roomId;
    if (typeof roomId !== "string" || timers.has(roomId)) return;
    timers.set(roomId, window.setTimeout(() => {
      timers.delete(roomId);
      const { warmRoomIds, activeRoomId } = rooms();
      if (roomId !== activeRoomId && warmRoomIds.includes(roomId)) refresh(roomId);
    }, HIDDEN_ROOM_PANES_REFRESH_DELAY_MS));
  };
  window.addEventListener(ROOM_PANES_CHANGED_EVENT, listener);
  return () => {
    window.removeEventListener(ROOM_PANES_CHANGED_EVENT, listener);
    for (const timer of timers.values()) window.clearTimeout(timer);
  };
}

/** A read already in flight may have started before the pane change; reading again after it ends keeps the room from staying stale until the 120 s fallback (operator 18/12). */
export async function readAfterInFlight(inFlight: Promise<unknown> | undefined, read: () => Promise<void>): Promise<void> {
  if (inFlight) await inFlight.catch(() => undefined);
  await read();
}
