import { useEffect, useRef } from "react";
import { subscribeCoreApiAvailability } from "./core-api-state.js";

/** Poll presentation data without queueing overlapping requests on slow links. */
export function usePanePolling(
  poll: (signal: AbortSignal) => Promise<unknown>,
  intervalMs: number,
  enabled = true,
  immediate = true,
  resetKey?: string,
): void {
  const pollRef = useRef(poll);
  pollRef.current = poll;
  const inFlight = useRef(false);
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    const controller = new AbortController();
    let timer: number | undefined;
    const schedule = () => {
      if (!disposed) timer = window.setTimeout(() => void tick(), intervalMs);
    };
    const tick = async () => {
      if (disposed) return;
      if (inFlight.current || document.visibilityState === "hidden") {
        schedule();
        return;
      }
      inFlight.current = true;
      try {
        await pollRef.current(controller.signal);
      } catch {
        // The consumer owns error presentation; the next settled tick retries.
      } finally {
        inFlight.current = false;
        schedule();
      }
    };
    const visible = () => {
      if (document.visibilityState !== "visible" || inFlight.current) return;
      window.clearTimeout(timer);
      void tick();
    };
    if (immediate) void tick();
    else schedule();
    document.addEventListener("visibilitychange", visible);
    // Space answers again after a restart (nous_msg:1be51d08): re-read now, so a pane whose read failed meanwhile is not left empty until its next tick.
    let out = false;
    const unsubscribe = subscribeCoreApiAvailability((outage) => {
      if (out && !outage) visible();
      out = Boolean(outage);
    });
    return () => {
      disposed = true;
      unsubscribe();
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [enabled, intervalMs, immediate, resetKey]);
}

/** setInterval for a presentation read: a hidden page skips its ticks and reads once when it shows again. Returns the stop. */
export function startVisiblePoll(read: () => void, intervalMs: number): () => void {
  let skipped = false;
  const timer = window.setInterval(() => {
    if (document.visibilityState === "hidden") skipped = true;
    else read();
  }, intervalMs);
  const shown = () => {
    if (!skipped || document.visibilityState === "hidden") return;
    skipped = false;
    read();
  };
  document.addEventListener("visibilitychange", shown);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", shown);
  };
}
