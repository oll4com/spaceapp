import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CLI_PANE_STATUS_EVENT, CLI_PANE_STATUS_FALLBACK_POLL_MS, forwardCliPaneStatusEvents, startPaneStatusPoll
} from "../src/features/terminal-pane/cli-pane-status-poll.js";

const statusEvent = (paneId: string) => window.dispatchEvent(new CustomEvent(CLI_PANE_STATUS_EVENT, { detail: { paneId } }));

afterEach(() => { vi.useRealTimers(); });

describe("CLI pane status poll (operator 18/12: per-pane polls became SSE)", () => {
  it("reads at once, then on the pane's status event or after the sparse fallback, and stops on null", async () => {
    vi.useFakeTimers();
    const results: Array<number | null> = [CLI_PANE_STATUS_FALLBACK_POLL_MS, CLI_PANE_STATUS_FALLBACK_POLL_MS, null];
    const poll = vi.fn(async () => results.shift() ?? null);
    const stop = startPaneStatusPoll("pane:a", poll);
    await vi.advanceTimersByTimeAsync(0);
    expect(poll).toHaveBeenCalledTimes(1);

    statusEvent("pane:other");
    await vi.advanceTimersByTimeAsync(59_000);
    expect(poll).toHaveBeenCalledTimes(1);
    statusEvent("pane:a");
    await vi.advanceTimersByTimeAsync(0);
    expect(poll).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(CLI_PANE_STATUS_FALLBACK_POLL_MS);
    expect(poll).toHaveBeenCalledTimes(3);

    statusEvent("pane:a");
    await vi.advanceTimersByTimeAsync(CLI_PANE_STATUS_FALLBACK_POLL_MS * 2);
    expect(poll).toHaveBeenCalledTimes(3);
    stop();
  });

  it("runs one read at a time and one more read after an event that arrived during it", async () => {
    let release!: () => void;
    const poll = vi.fn(() => poll.mock.calls.length === 1 ? new Promise<number>((resolve) => { release = () => resolve(60_000); }) : Promise.resolve(null));
    const stop = startPaneStatusPoll("pane:a", poll);
    statusEvent("pane:a");
    statusEvent("pane:a");
    expect(poll).toHaveBeenCalledTimes(1);
    release();
    await vi.waitFor(() => expect(poll).toHaveBeenCalledTimes(2));
    stop();
  });

  it("forwards CLI_PANE_STATUS_CHANGED from the event stream as a window event", () => {
    const target = new EventTarget();
    const seen: unknown[] = [];
    const onStatus = (event: Event) => seen.push((event as CustomEvent).detail);
    window.addEventListener(CLI_PANE_STATUS_EVENT, onStatus);
    const stop = forwardCliPaneStatusEvents(target as unknown as EventSource);
    target.dispatchEvent(new MessageEvent("CLI_PANE_STATUS_CHANGED", { data: JSON.stringify({ paneId: "pane:a" }) }));
    target.dispatchEvent(new MessageEvent("CLI_PANE_STATUS_CHANGED", { data: "{bad" }));
    stop();
    target.dispatchEvent(new MessageEvent("CLI_PANE_STATUS_CHANGED", { data: JSON.stringify({ paneId: "pane:b" }) }));
    window.removeEventListener(CLI_PANE_STATUS_EVENT, onStatus);
    expect(seen).toEqual([{ paneId: "pane:a" }]);
  });
});
