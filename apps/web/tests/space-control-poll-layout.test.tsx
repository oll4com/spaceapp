import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CONTROL_CLIENT_HEARTBEAT_MS, forwardControlClientCommands, useSpaceControlClient } from "../src/features/room-agent/space-control-client.js";
import { installSpaceRuntime } from "../src/runtime/SpaceRuntime.js";
import { liveRuntime } from "../src/live/live-runtime.js";

let frames: Map<number, FrameRequestCallback>;
let requests: Array<{ roomId: string; geometry: unknown }>;
beforeEach(() => {
  installSpaceRuntime(liveRuntime);
  vi.useFakeTimers();
  frames = new Map(); requests = [];
  let nextId = 0;
  vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => {
    frames.set(++nextId, callback); return nextId;
  });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(id => { frames.delete(id); });
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/auth/csrf") return new Response(JSON.stringify({ csrfToken: "fixture-csrf" }));
    if (path.endsWith("/client")) requests.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ commands: [], layout: null }));
  }));
});
afterEach(() => { cleanup(); document.body.replaceChildren(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function pane(roomId: string) {
  const element = document.body.appendChild(document.createElement("article"));
  element.dataset.spaceRoomId = roomId; element.dataset.spacePaneId = `pane:${roomId}`;
  const width = vi.fn(() => 640);
  Object.defineProperty(element, "offsetWidth", { get: width });
  element.getBoundingClientRect = vi.fn(() => ({ x: 10, y: 20, width: 640, height: 480 }) as DOMRect);
  return { element, width };
}
async function paint() {
  act(() => {
    const callbacks = [...frames.values()]; frames.clear();
    callbacks.forEach(callback => callback(16));
  });
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
}
it("collects current control geometry after paint without a layout read during the room commit", async () => {
  const p = pane("room:one");
  renderHook(() => useSpaceControlClient("room:one", true, async () => {}, () => {}));
  expect(p.width).not.toHaveBeenCalled();
  expect(requests).toEqual([]);
  await paint();
  expect(requests).toEqual([expect.objectContaining({ roomId: "room:one", geometry: [{ paneId: "pane:room:one", x: 10, y: 20, width: 640, height: 480 }] })]);
});
it("cancels obsolete room measurements before their frame runs", async () => {
  const old = pane("room:old"), current = pane("room:current");
  const hook = renderHook(({ roomId }) => useSpaceControlClient(roomId, true, async () => {}, () => {}), { initialProps: { roomId: "room:old" } });
  hook.rerender({ roomId: "room:current" });
  await paint();
  expect(old.width).not.toHaveBeenCalled();
  expect(current.width).toHaveBeenCalled();
  expect(requests.map(request => request.roomId)).toEqual(["room:current"]);
});
it("releases an unfocused client once instead of on every poll", async () => {
  pane("room:one");
  renderHook(() => useSpaceControlClient("room:one", true, async () => {}, () => {}));
  await paint();
  vi.mocked(document.hasFocus).mockReturnValue(false);
  act(() => { window.dispatchEvent(new Event("blur")); });
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  const released = vi.mocked(fetch).mock.calls.filter(([path]) => String(path).endsWith("client/release"));
  expect(released).toHaveLength(1);
});
it("rechecks focus before collecting geometry after the scheduled frame", async () => {
  const p = pane("room:one");
  renderHook(() => useSpaceControlClient("room:one", true, async () => {}, () => {}));
  vi.mocked(document.hasFocus).mockReturnValue(false);
  await paint();
  expect(p.width).not.toHaveBeenCalled();
  expect(requests).toEqual([]);
});
it("heartbeats every 6 s and asks at once when the event stream says a command waits for its room", async () => {
  pane("room:one");
  renderHook(() => useSpaceControlClient("room:one", true, async () => {}, () => {}));
  await paint();
  expect(requests).toHaveLength(1);
  const source = new EventTarget() as unknown as EventSource;
  const stop = forwardControlClientCommands(source);
  // Another room's command does not wake this client.
  act(() => { source.dispatchEvent(new MessageEvent("CONTROL_CLIENT_COMMAND", { data: JSON.stringify({ roomId: "room:two" }) })); });
  await paint();
  expect(requests).toHaveLength(1);
  act(() => { source.dispatchEvent(new MessageEvent("CONTROL_CLIENT_COMMAND", { data: JSON.stringify({ roomId: "room:one" }) })); });
  await paint();
  expect(requests).toHaveLength(2);
  stop();
  await act(async () => { await vi.advanceTimersByTimeAsync(CONTROL_CLIENT_HEARTBEAT_MS - 1); });
  await paint();
  expect(requests).toHaveLength(2);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  await paint();
  expect(requests).toHaveLength(3);
});
