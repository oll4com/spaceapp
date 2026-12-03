import type { PaneColumnAnchorMap } from "./pane-grid-layout.js";

type Ref<T> = { current: T };
export type RoomPaneAnchors = { roomId: string | null; byRoom: Map<string, { columnCount: number | null; anchors: PaneColumnAnchorMap }> };

// Each room keeps its dropped grid positions across a warm round trip; anchors reset on a column change and drop for hidden panes.
export function syncRoomPaneAnchors(
  rooms: RoomPaneAnchors,
  anchors: Ref<PaneColumnAnchorMap>,
  columnCount: Ref<number | null>,
  roomId: string | null,
  panes: ReadonlyArray<{ id: string; roomId: string }>,
  visiblePanes: ReadonlyArray<{ id: string }>,
  nextColumnCount: number
): void {
  if (rooms.roomId !== roomId) {
    if (rooms.roomId) rooms.byRoom.set(rooms.roomId, { columnCount: columnCount.current, anchors: anchors.current });
    const saved = roomId ? rooms.byRoom.get(roomId) : undefined;
    rooms.roomId = roomId;
    anchors.current = saved?.anchors ?? new Map();
    columnCount.current = saved?.columnCount ?? null;
  }
  // The panes shown still belong to the room being left: keep the incoming room's anchors untouched.
  if (!panes.every((pane) => pane.roomId === roomId)) return;
  if (columnCount.current !== nextColumnCount) {
    columnCount.current = nextColumnCount;
    anchors.current = new Map();
    return;
  }
  const paneIds = new Set(visiblePanes.map((pane) => pane.id));
  for (const paneId of Array.from(anchors.current.keys())) {
    if (!paneIds.has(paneId)) anchors.current.delete(paneId);
  }
}

// A new layout drops the dropped grid positions of its own room only, also when the user has left that room.
export function dropRoomPaneAnchors(rooms: RoomPaneAnchors, anchors: Ref<PaneColumnAnchorMap>, roomId: string): void {
  if (rooms.roomId === roomId) anchors.current = new Map();
  else rooms.byRoom.delete(roomId);
}
