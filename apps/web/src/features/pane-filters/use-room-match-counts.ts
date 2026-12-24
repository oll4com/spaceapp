import { useEffect, useState } from "react";
import { usePanePolling } from "../../use-pane-polling.js";
import type { PaneFiltersByRoom } from "./pane-filters.js";
import { SIGNALS_POLL_MS } from "./use-pane-filters.js";

// Outlives the dock, which unmounts on close, so a reopened dock starts from the last counts.
const lastCounts = new Map<string, string>();
const countKey = (roomId: string, filters: readonly string[] | undefined) => `${roomId} ${filters?.join() ?? ""}`;

/** paneMatchCount per filtered room: the active room's count is given, the others are read while the Rooms dock is open.
 *  undefined: not read yet; "": the first read failed. */
export function useRoomMatchCounts(roomIds: string[], filtersByRoom: PaneFiltersByRoom, activeRoomId: string | null, activeCount: string | undefined) {
  const [counts, setCounts] = useState<Record<string, string | undefined>>(() => Object.fromEntries(roomIds.map((id) => [id, lastCounts.get(countKey(id, filtersByRoom[id]))])));
  const others = roomIds.filter((id) => id !== activeRoomId && filtersByRoom[id]?.length);

  // Stored too, so the count stays in place when another room becomes active.
  useEffect(() => {
    if (activeRoomId && activeCount !== undefined) setCounts((current) => ({ ...current, [activeRoomId]: activeCount }));
  }, [activeRoomId, activeCount]);

  usePanePolling(async (signal) => {
    const { countMatchingPanes } = await import("./read-pane-signals.js");
    await Promise.all(others.map(async (roomId) => {
      const count = await countMatchingPanes(roomId, filtersByRoom[roomId] ?? []).catch(() => undefined);
      // A failed read keeps the last count; the next one retries.
      if (signal.aborted) return;
      if (count !== undefined) lastCounts.set(countKey(roomId, filtersByRoom[roomId]), count);
      setCounts((current) => {
        const next = count ?? current[roomId] ?? "";
        return current[roomId] === next ? current : { ...current, [roomId]: next };
      });
    }));
  }, SIGNALS_POLL_MS, others.length > 0, true, others.join());

  return counts;
}
