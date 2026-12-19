/** Window event carrying a CLI_PANE_STATUS_CHANGED from the event stream: `{ paneId }`. */
export const CLI_PANE_STATUS_EVENT = "space-cli-pane-status";
/** Re-read only when the event stream may have missed a change (disconnected); a change normally arrives as CLI_PANE_STATUS_EVENT. */
export const CLI_PANE_STATUS_FALLBACK_POLL_MS = 60_000;

type StreamSource = Pick<EventSource, "addEventListener" | "removeEventListener">;

export function forwardCliPaneStatusEvents(source: StreamSource): () => void {
  const listener = (message: MessageEvent<string>) => {
    let paneId: unknown;
    try { paneId = (JSON.parse(message.data) as { paneId?: unknown } | null)?.paneId; } catch { return; }
    if (typeof paneId === "string") window.dispatchEvent(new CustomEvent(CLI_PANE_STATUS_EVENT, { detail: { paneId } }));
  };
  source.addEventListener("CLI_PANE_STATUS_CHANGED", listener as EventListener);
  return () => source.removeEventListener("CLI_PANE_STATUS_CHANGED", listener as EventListener);
}

/**
 * Runs `poll` now, then when the pane's status event arrives or after the delay `poll` returns (null stops it).
 * One read at a time: an event during a read runs one more read right after it.
 */
export function startPaneStatusPoll(paneId: string, poll: () => Promise<number | null>): () => void {
  let disposed = false;
  let stopped = false;
  let running = false;
  let again = false;
  let timer: number | null = null;
  const run = async (): Promise<void> => {
    if (disposed || stopped) return;
    if (running) {
      again = true;
      return;
    }
    if (timer !== null) window.clearTimeout(timer);
    timer = null;
    running = true;
    const next = await poll().catch(() => CLI_PANE_STATUS_FALLBACK_POLL_MS);
    running = false;
    if (disposed) return;
    if (next === null) {
      stopped = true;
      return;
    }
    if (again) {
      again = false;
      return run();
    }
    timer = window.setTimeout(() => void run(), next);
  };
  const onStatus = (event: Event) => {
    if ((event as CustomEvent<{ paneId?: unknown }>).detail?.paneId === paneId) void run();
  };
  window.addEventListener(CLI_PANE_STATUS_EVENT, onStatus);
  void run();
  return () => {
    disposed = true;
    if (timer !== null) window.clearTimeout(timer);
    window.removeEventListener(CLI_PANE_STATUS_EVENT, onStatus);
  };
}
