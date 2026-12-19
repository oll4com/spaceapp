import { afterEach, describe, expect, it, vi } from "vitest";
import { forwardRoomPaneEvents, HIDDEN_ROOM_PANES_REFRESH_DELAY_MS, onHiddenWarmRoomPanesChanged, readAfterInFlight } from "../src/hidden-room-pane-events.js";

class FakeSource extends EventTarget {
  emit(type: string, data: unknown) {
    this.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(data) }));
  }
}

let eventCount = 0;
function paneEvent(type: string, roomId: string | null) {
  return { id: `event:${++eventCount}`, type, roomId, paneId: "pane:a", turnId: null, workflowId: null, traceId: "trace:a", message: "", payload: {}, createdAt: new Date().toISOString() };
}

describe("hidden warm room pane events (operator 18/12)", () => {
  afterEach(() => vi.useRealTimers());

  it("refreshes a hidden warm room once per burst of its pane events, never the active or a cold room", () => {
    vi.useFakeTimers();
    const source = new FakeSource();
    const refresh = vi.fn();
    const stopForward = forwardRoomPaneEvents(source as unknown as EventSource);
    const stop = onHiddenWarmRoomPanesChanged(() => ({ warmRoomIds: ["room:active", "room:hidden"], activeRoomId: "room:active" }), refresh);

    source.emit("PANE_UPDATED", paneEvent("PANE_UPDATED", "room:hidden"));
    source.emit("PANE_UPDATED", paneEvent("PANE_UPDATED", "room:hidden"));
    source.emit("PANE_CREATED", paneEvent("PANE_CREATED", "room:active"));
    source.emit("PANE_CLOSED", paneEvent("PANE_CLOSED", "room:cold"));
    source.emit("TURN_DELTA", paneEvent("TURN_DELTA", "room:hidden"));
    vi.advanceTimersByTime(HIDDEN_ROOM_PANES_REFRESH_DELAY_MS);
    expect(refresh.mock.calls).toEqual([["room:hidden"]]);

    source.emit("PANE_CLOSED", paneEvent("PANE_CLOSED", "room:hidden"));
    vi.advanceTimersByTime(HIDDEN_ROOM_PANES_REFRESH_DELAY_MS);
    expect(refresh).toHaveBeenCalledTimes(2);

    stop();
    stopForward();
    source.emit("PANE_UPDATED", paneEvent("PANE_UPDATED", "room:hidden"));
    vi.advanceTimersByTime(HIDDEN_ROOM_PANES_REFRESH_DELAY_MS);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("reads a hidden room again after a read already in flight, which may predate the pane change (18/12)", async () => {
    let finish!: () => void;
    const inFlight = new Promise<void>((resolve) => { finish = resolve; });
    const read = vi.fn(async () => undefined);
    const done = readAfterInFlight(inFlight, read);
    await Promise.resolve();
    expect(read).not.toHaveBeenCalled();
    finish();
    await done;
    expect(read).toHaveBeenCalledTimes(1);
    await readAfterInFlight(Promise.reject(new Error("offline")), read);
    await readAfterInFlight(undefined, read);
    expect(read).toHaveBeenCalledTimes(3);
  });
});
