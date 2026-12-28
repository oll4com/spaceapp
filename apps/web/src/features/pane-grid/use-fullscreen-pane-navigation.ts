import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { Pane } from "@space/contracts";
import { useStableCallback } from "../../render-performance.js";
import { prepareFullscreenPaint } from "../terminal-pane/fullscreen-buffered-paint.js";
import { sortPanesForGrid } from "./pane-grid-layout.js";

// Fail open if a renderer stalls; never strand navigation behind a disconnected terminal.
const FULLSCREEN_RENDER_WATCHDOG_MS = 1200;
type Switch = { room: string; from: string; to: string; abort: AbortController };

export function useFullscreenPaneNavigation(room: string | null, active: string | null, panes: Pane[], select: (id: string) => void) {
  const current = useRef<Switch | null>(null);
  const [stage, setStage] = useState<Switch | null>(null);
  const valid = useCallback((s: Switch) => s.room === room && s.from === active &&
    panes.some(p => p.id === s.to && p.mode === "TERMINAL"), [room, active, panes]);
  const cancel = () => { current.current?.abort.abort(); current.current = null; };
  useLayoutEffect(() => () => cancel(), []);
  useLayoutEffect(() => {
    if (current.current && !valid(current.current)) { cancel(); setStage(null); }
  }, [valid]);
  const finish = useStableCallback((s: Switch) => {
    if (current.current !== s) return;
    cancel(); setStage(null);
    if (valid(s)) select(s.to);
  });
  const navigate = useStableCallback((direction: "previous" | "next", fromPaneId?: string) => {
    const ordered = sortPanesForGrid(panes);
    if (ordered.length < 2) return;
    const from = fromPaneId ?? active;
    const index = Math.max(0, ordered.findIndex(p => p.id === (current.current?.to ?? from)));
    const to = ordered[(index + (direction === "next" ? 1 : -1) + ordered.length) % ordered.length]!;
    if (current.current) { cancel(); setStage(null); }
    if (room && from && to.id !== from && to.mode === "TERMINAL") {
      const s = { room, from, to: to.id, abort: new AbortController() };
      if (prepareFullscreenPaint(to.id, () => finish(s), s.abort.signal)) {
        current.current = s; setStage(s);
        const watchdog = window.setTimeout(() => finish(s), FULLSCREEN_RENDER_WATCHDOG_MS);
        s.abort.signal.addEventListener("abort", () => window.clearTimeout(watchdog), { once: true });
        return;
      }
    }
    select(to.id);
  });
  return { navigate, stagingPaneId: stage && valid(stage) ? stage.to : null };
}
