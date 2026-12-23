import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Pane } from "@space/contracts";
import { paneMatchCount, paneMatchesFilters, readStoredPaneFilters, writeStoredPaneFilters, type PaneFilterId, type PaneSignals } from "./pane-filters.js";

const NO_FILTERS: PaneFilterId[] = [];
export const SIGNALS_POLL_MS = 5_000;

/** The room's pane filters: which panes the grid shows. A filtered-out pane stays mounted, like the neighbours of a maximized one. */
export function usePaneFilters({ roomId, displayedRoomId, panes, selectedPaneId, selectPane }: {
  roomId: string | null;
  /** The room on screen: the previous one while a switch prepares the next. */
  displayedRoomId: string | null;
  panes: Pane[];
  selectedPaneId: string | null;
  selectPane: (paneId: string) => void;
}) {
  const [filtersByRoom, setFiltersByRoom] = useState(readStoredPaneFilters);
  // The room whose signals were read since it was entered; older ones may miss a prompt sent just before leaving.
  const [readRoomId, setReadRoomId] = useState<string | null>(null);
  const [signalsByRoom, setSignalsByRoom] = useState<Record<string, PaneSignals | undefined>>({});
  // The pane being worked on stays in view when it stops matching, until the operator leaves the room.
  const [keptByRoom, setKeptByRoom] = useState<Record<string, string | undefined>>({});
  const filters = (roomId ? filtersByRoom[roomId] : undefined) ?? NO_FILTERS;
  const wantsPlans = filters.includes("plan") || filters.includes("no-plan");
  const wantsSignals = wantsPlans || filters.includes("running") || filters.includes("stopped");
  const signals = roomId ? signalsByRoom[roomId] : undefined;
  const signalsKnown = !wantsSignals || Boolean(signals && (!wantsPlans || signals.planned));

  const shown = useCallback((id: string, candidates: Pane[]): Pane[] => {
    const active = filtersByRoom[id];
    return active?.length
      ? candidates.filter((pane) => pane.id === keptByRoom[id] || paneMatchesFilters(pane, active, signalsByRoom[id]))
      : candidates;
  }, [filtersByRoom, keptByRoom, signalsByRoom]);

  const keep = useCallback((id: string, paneId: string | undefined) => {
    setKeptByRoom((current) => current[id] === paneId ? current : { ...current, [id]: paneId });
  }, []);

  const setFilters = (next: PaneFilterId[]) => {
    if (!roomId) return;
    writeStoredPaneFilters(roomId, next);
    setFiltersByRoom((current) => ({ ...current, [roomId]: next }));
    keep(roomId, undefined);
    // Nothing refreshed these while no filter needed them.
    if (!wantsSignals) setSignalsByRoom((current) => ({ ...current, [roomId]: undefined }));
  };

  useEffect(() => () => {
    if (displayedRoomId) keep(displayedRoomId, undefined);
  }, [displayedRoomId, keep]);

  useEffect(() => {
    if (!roomId || !wantsSignals) return;
    let live = true;
    const read = () => {
      if (document.visibilityState === "hidden") return;
      void import("./read-pane-signals.js").then((module) => module.readPaneSignals(roomId, wantsPlans)).then((next) => {
        if (!live) return;
        setSignalsByRoom((current) => JSON.stringify(current[roomId]) === JSON.stringify(next) ? current : { ...current, [roomId]: next });
        setReadRoomId(roomId);
      }).catch(() => undefined); // the last read stays; the next one retries
    };
    read();
    const timer = window.setInterval(read, SIGNALS_POLL_MS);
    document.addEventListener("visibilitychange", read);
    return () => {
      live = false;
      setReadRoomId(null);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", read);
    };
  }, [roomId, wantsSignals, wantsPlans]);

  // Only panes that match, without the kept one; undefined while unfiltered or not read yet.
  const matchCount = filters.length && signalsKnown
    ? paneMatchCount(panes, filters, signals)
    : undefined;

  const previous = useRef({ roomId, selectedPaneId });
  useLayoutEffect(() => {
    // A selection made before its pane is listed counts once the pane arrives.
    if (selectedPaneId && !panes.some((pane) => pane.id === selectedPaneId)) return;
    const last = previous.current;
    previous.current = { roomId, selectedPaneId };
    if (!roomId || !selectedPaneId || !filters.length) return;
    const visible = shown(roomId, panes);
    const isShown = visible.some((pane) => pane.id === selectedPaneId);
    // Someone opened this pane, unlike the fallback after the selected pane was closed or minimized.
    const isOpened = last.roomId === roomId && last.selectedPaneId !== selectedPaneId
      && panes.some((pane) => pane.id === last.selectedPaneId && !pane.isMinimized);
    if (isOpened || (isShown && signalsKnown && (!wantsSignals || readRoomId === roomId))) keep(roomId, selectedPaneId);
    else if (!isShown) {
      const first = visible.find((pane) => !pane.isMinimized);
      if (first) selectPane(first.id);
    }
  }, [roomId, selectedPaneId, panes, filters, shown, signalsKnown, wantsSignals, readRoomId, keep, selectPane]);

  return { filters, setFilters, shown, keep, filtersByRoom, matchCount };
}
