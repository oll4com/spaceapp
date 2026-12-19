import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

class FakeSource extends EventTarget {
  closed = false;
  constructor(readonly url: string) { super(); }
  close() { this.closed = true; }
  emit(type: string, data: Record<string, unknown>) { this.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(data) })); }
}
const sources: FakeSource[] = [];

vi.mock("../src/runtime/SpaceRuntime.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/runtime/SpaceRuntime.js")>()),
  eventGateway: { supported: true, open: (url: string) => { const source = new FakeSource(url); sources.push(source); return source; } }
}));

vi.mock("../src/api.js", async () => ({ api: { eventStreamUrl: (await import("../src/live-api.js")).eventStreamUrl } }));

const { useAppEventStream, streamResumeId, trackStreamEventIds } = await import("../src/app-event-stream.js");

describe("general event stream (operator 18/12)", () => {
  it("opens after the first terminal bootstrap, stays open when a room switch or new pane unbootstraps, resumes by id", () => {
    const catalog = { current: vi.fn(async () => undefined) };
    const view = renderHook(({ auth, booted }) => useAppEventStream(auth, booted, catalog), { initialProps: { auth: true, booted: false } });
    expect(sources).toHaveLength(0);

    view.rerender({ auth: true, booted: true });
    expect(sources.map((source) => source.url)).toEqual(["/api/events/stream?replayLimit=200"]);
    sources[0]!.emit("PANE_UPDATED", { id: "event:global-1", type: "PANE_UPDATED" });
    expect(streamResumeId("global")).toBe("event:global-1");

    view.rerender({ auth: true, booted: false });
    expect(sources).toHaveLength(1);
    expect(sources[0]!.closed).toBe(false);

    const room = new FakeSource("room");
    const stop = trackStreamEventIds(room as unknown as EventSource, "room:a");
    room.emit("TURN_DELTA", { id: "event:room-1" });
    room.emit("TURN_DELTA", { id: "event:room-2" });
    room.emit("NOT_A_SPACE_EVENT", { id: "event:ignored" });
    stop();
    room.emit("TURN_DELTA", { id: "event:after-stop" });
    expect(streamResumeId("room:a")).toBe("event:room-2");

    // Sign-out closes the stream and forgets every id, so another account replays in full.
    view.rerender({ auth: false, booted: false });
    expect(sources[0]!.closed).toBe(true);
    expect(streamResumeId("room:a")).toBeUndefined();
    view.rerender({ auth: true, booted: false });
    expect(sources).toHaveLength(1);
    view.rerender({ auth: true, booted: true });
    expect(sources[1]!.url).toBe("/api/events/stream?replayLimit=200");
    view.unmount();
  });
});
