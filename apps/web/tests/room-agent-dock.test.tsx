import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Room, RoomAgentPaneStripItem, RoomAgentSession, RoomAgentTimelineMessage } from "@space/contracts";
import { RoomAgentDock } from "../src/features/room-agent/RoomAgentDock.js";
import { DockActiveContext } from "../src/features/docks/dock-active-context.js";
import { liveRuntime } from "../src/live/live-runtime.js";
import { installSpaceRuntime } from "../src/runtime/SpaceRuntime.js";

const room: Room = {
  id: "room:agent-dock",
  name: "Agent Dock Room",
  description: null,
  kind: "WORKSPACE",
  order: 0,
  paneLayoutColumns: null,
  paneLayoutHeight: 1,
  paneCap: 16,
  traceId: "trace:agent-dock",
  archivedAt: null,
  createdAt: "2026-07-11T00:00:00.000Z",
  updatedAt: "2026-07-11T00:00:00.000Z"
};

// Today's local midnight, so the dock's "Today" separator holds on any run date.
const at = (second: number) => { const day = new Date(); day.setHours(0, 0, second, 0); return day.toISOString(); };
const event = (id: string, content: string, second: number, meta: Record<string, unknown> = {}): RoomAgentTimelineMessage => ({
  id, role: "system", content, status: "COMPLETED", createdAt: at(second),
  meta: { type: "MONITOR_EVENT", eventId: id, eventKind: "FINISHED", severity: "INFO", status: "OPEN", decision: null, detail: null, paneId: "pane:bob-agent", paneName: "Bob", ...meta }
});
const waitingEvent = (id: string, meta: Record<string, unknown> = {}) => event(id, "Dana is waiting: Permission prompt", 2,
  { eventKind: "WAITING", severity: "ATTENTION", paneId: "pane:dana-agent", paneName: "Dana", ...meta });

function session(input: Partial<RoomAgentSession> = {}): RoomAgentSession {
  return { roomId: room.id, messages: [event("room_agent_event:first", "Bob finished", 0)], monitor: { enabled: true, autopilot: true }, ...input };
}

const strip: RoomAgentPaneStripItem[] = [
  { paneId: "pane:bob-agent", paneName: "Bob", title: "Claude", mode: "TERMINAL", runtimeId: "cli:claude", activity: "WAITING",
    reason: "Permission prompt", since: at(0), modelId: "claude-opus-5-5", taskTitle: "Fix login redirect", isMinimized: true },
  { paneId: "pane:dana-agent", paneName: "Dana", title: "Codex", mode: "TERMINAL", runtimeId: "cli:codex", activity: "WORKING",
    reason: null, since: null, modelId: null, taskTitle: null, isMinimized: false },
  { paneId: "pane:andy-browser", paneName: "Andy", title: "Docs", mode: "BROWSER", runtimeId: null, activity: "NONE",
    reason: null, since: null, modelId: null, taskTitle: null, isMinimized: false }
];

type Handler = (url: string, method: string, body: any) => Response | Promise<Response> | undefined;
function serve(handler: Handler = () => undefined, fallback: () => RoomAgentSession = () => session()) {
  const requests: Array<{ method: string; url: string; body: any }> = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (url === "/api/auth/csrf") return Response.json({ csrfToken: "csrf:room-agent", headerName: "x-space-csrf-token" });
    requests.push({ method, url, body });
    return (await handler(url, method, body)) ?? Response.json(fallback());
  });
  vi.stubGlobal("fetch", fetchMock);
  return { requests, fetchMock };
}

beforeEach(() => {
  installSpaceRuntime(liveRuntime);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Room Agent dock", () => {
  it("puts the room in one line that opens the pane list, and a row opens its pane", async () => {
    serve(() => undefined, () => session({ messages: [], paneStrip: strip }));
    const onOpenPane = vi.fn();
    render(<RoomAgentDock activeRoom={room} onOpenPane={onOpenPane} />);

    const summary = await screen.findByRole("button", { name: "3 panes · 1 working · 1 waiting" });
    expect(screen.queryByRole("list", { name: "Room panes" })).toBeNull();
    fireEvent.click(summary);
    const list = screen.getByRole("list", { name: "Room panes" });
    expect(within(list).getByText("Fix login redirect")).toBeTruthy();
    expect(within(list).getByText("Permission prompt · minimized")).toBeTruthy();
    expect(within(list).getByText("Browser")).toBeTruthy();
    fireEvent.click(within(list).getByRole("button", { name: "Open Bob: Fix login redirect" }));
    expect(onOpenPane).toHaveBeenCalledWith("pane:bob-agent");
    fireEvent.click(summary);
    expect(screen.queryByRole("list", { name: "Room panes" })).toBeNull();
  });

  it("shows what the monitor saw as rows that can be answered, declined, opened and dismissed", async () => {
    const waiting = waitingEvent("room_agent_event:ask", { status: "ESCALATED", decision: "Needs you: only the operator may approve git push.",
      detail: "Bash: git push github main\n❯ 1. Yes\n  2. No" });
    const finished = event("room_agent_event:done", "Bob finished", 3, { detail: "Fix login redirect" });
    const { requests } = serve((url) => {
      if (url.endsWith("/answer")) return Response.json(session({ messages: [{ ...waiting, meta: { ...waiting.meta, status: "HANDLED", decision: "You answered \"1\" in the Room Agent." } }, finished] }));
      if (url.endsWith("/ack")) return Response.json(session({ messages: [{ ...waiting, meta: { ...waiting.meta, status: "HANDLED", decision: "You answered \"1\" in the Room Agent." } }] }));
      return undefined;
    }, () => session({ messages: [waiting, finished] }));
    const onOpenPane = vi.fn();
    render(<RoomAgentDock activeRoom={room} onOpenPane={onOpenPane} />);

    const log = await screen.findByRole("log", { name: "Room Agent events" });
    expect(within(log).getByText(/git push github main/)).toBeTruthy();
    expect(within(log).getByText("Needs you")).toBeTruthy();
    fireEvent.click(within(log).getByRole("button", { name: "Open Dana" }));
    expect(onOpenPane).toHaveBeenCalledWith("pane:dana-agent");
    fireEvent.click(within(log).getByRole("button", { name: "Answer" }));
    fireEvent.change(within(log).getByRole("textbox", { name: "Answer for Dana" }), { target: { value: "1" } });
    fireEvent.click(within(log).getByRole("button", { name: "Send" }));
    expect(await within(log).findByText("You answered \"1\" in the Room Agent.")).toBeTruthy();
    expect(requests).toContainEqual({ method: "POST", url: "/api/rooms/room%3Aagent-dock/room-agent/events/room_agent_event%3Aask/answer", body: { answer: "1" } });
    expect(within(log).queryByRole("button", { name: "Answer" })).toBeNull();

    fireEvent.click(within(log).getAllByRole("button", { name: "Dismiss" }).at(-1)!);
    await waitFor(() => expect(within(log).queryByText("Bob finished")).toBeNull());
    expect(requests).toContainEqual(expect.objectContaining({ method: "POST", url: "/api/rooms/room%3Aagent-dock/room-agent/events/room_agent_event%3Adone/ack" }));
  });

  it("counts a pane's earlier finished notices, shows earlier ones and dismisses all finished", async () => {
    const finished = event("room_agent_event:done", "Bob finished", 3, { earlier: 4 });
    let dismissed = false;
    const { requests } = serve((url) => { if (url.endsWith("/ack")) dismissed = true; return undefined; },
      () => dismissed ? session({ messages: [] }) : session({ messages: [finished], olderEvents: 7 }));
    render(<RoomAgentDock activeRoom={room} />);
    expect(await screen.findByText("Bob finished · 4 earlier")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show earlier notices (7)" }));
    await waitFor(() => expect(requests.at(-1)!.url).toBe("/api/rooms/room%3Aagent-dock/room-agent?events=200"));
    fireEvent.click(screen.getByRole("button", { name: "Dismiss all finished notices" }));
    await waitFor(() => expect(screen.queryByText("Bob finished · 4 earlier")).toBeNull());
    expect(requests).toContainEqual({ method: "POST", url: "/api/rooms/room%3Aagent-dock/room-agent/events/room_agent_event%3Adone/ack", body: { allFinished: true } });
    expect(screen.queryByRole("button", { name: "Dismiss all finished notices" })).toBeNull();
  });

  it("shows events Nous takes as sent to Nous: read, never new, nothing to answer", async () => {
    const waiting = waitingEvent("room_agent_event:nous", { sentToNous: true });
    serve(() => undefined, () => session({ messages: [waiting] }));
    render(<RoomAgentDock activeRoom={room} onOpenPane={vi.fn()} />);
    const log = await screen.findByRole("log", { name: "Room Agent events" });
    expect(within(log).getByText("Sent to Nous")).toBeTruthy();
    expect(within(log).queryByText("New")).toBeNull();
    expect(within(log).queryByRole("button", { name: "Answer" })).toBeNull();
    expect(log.querySelector('[data-attention="true"]')).toBeNull();
  });

  it("declines a pane question with Escape from its row", async () => {
    const row = waitingEvent("room_agent_event:decline");
    const { requests } = serve(() => undefined, () => session({ messages: [row] }));
    render(<RoomAgentDock activeRoom={room} />);
    fireEvent.click(await screen.findByRole("button", { name: "Decline" }));
    await waitFor(() => expect(requests).toContainEqual(expect.objectContaining({ url: expect.stringContaining("/answer"), body: { decline: true } })));
  });

  it("switches the room monitor and the autopilot from settings and clears the history after confirming", async () => {
    let monitor = { enabled: true, autopilot: true };
    let cleared = false;
    const { requests } = serve((url, method, body) => {
      if (url.endsWith("/monitor")) { monitor = { ...monitor, ...body }; return Response.json(session({ monitor })); }
      if (method === "DELETE") { cleared = true; return Response.json(session({ messages: [], monitor })); }
      return undefined;
    }, () => session({ monitor, ...(cleared ? { messages: [] } : {}) }));
    render(<RoomAgentDock activeRoom={room} />);

    fireEvent.click(await screen.findByRole("button", { name: "Room Agent settings" }));
    expect((screen.getByRole("switch", { name: "Let the Room Agent answer pane prompts" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("switch", { name: "Monitor this room" }));
    await waitFor(() => expect((screen.getByRole("switch", { name: "Monitor this room" }) as HTMLInputElement).checked).toBe(false));
    expect(screen.getByText("Monitoring off")).toBeTruthy();
    expect(requests).toContainEqual({ method: "PATCH", url: "/api/rooms/room%3Aagent-dock/room-agent/monitor", body: { enabled: false } });

    fireEvent.click(screen.getByRole("button", { name: "Clear Room Agent history" }));
    fireEvent.click(within(screen.getByRole("alertdialog", { name: "Clear Room Agent history?" })).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(requests.some((request) => request.method === "DELETE")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Clear Room Agent history" }));
    fireEvent.click(within(screen.getByRole("alertdialog", { name: "Clear Room Agent history?" })).getByRole("button", { name: "Clear history" }));
    expect(await screen.findByText("Monitoring is off in this room.")).toBeTruthy();
    expect(requests).toContainEqual(expect.objectContaining({ method: "DELETE", url: "/api/rooms/room%3Aagent-dock/room-agent/transcript" }));
  });

  it("shows a room-selection empty state without requesting a session", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<RoomAgentDock activeRoom={null} />);
    expect(screen.getByText("Select a room to see its Room Agent.")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("ignores a stale load response after switching rooms", async () => {
    const secondRoom = { ...room, id: "room:agent-dock-2", name: "Second Agent Room" };
    let resolveFirst!: (response: Response) => void;
    let resolveSecond!: (response: Response) => void;
    const firstResponse = new Promise<Response>((resolve) => { resolveFirst = resolve; });
    const secondResponse = new Promise<Response>((resolve) => { resolveSecond = resolve; });
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => String(input).includes(encodeURIComponent(secondRoom.id)) ? secondResponse : firstResponse));

    const view = render(<RoomAgentDock activeRoom={room} />);
    view.rerender(<RoomAgentDock activeRoom={secondRoom} />);
    resolveSecond(Response.json(session({ roomId: secondRoom.id, messages: [event("room_agent_event:second", "The second room.", 1)] })));
    expect(await screen.findByText("The second room.")).toBeTruthy();
    await act(async () => {
      resolveFirst(Response.json(session({ messages: [event("room_agent_event:stale", "Stale first-room event.", 1)] })));
      await firstResponse;
    });
    expect(screen.queryByText("Stale first-room event.")).toBeNull();
    expect(screen.getByText("The second room.")).toBeTruthy();
  });
});

describe("Room Agent dock states", () => {
  it("shows loading before the first load and a retryable error when it fails", async () => {
    const freshRoom = { ...room, id: "room:agent-dock-first-load", name: "First Load Room" };
    let attempt = 0;
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    vi.stubGlobal("fetch", vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) {
        await firstGate;
        return Response.json({ error: { code: "ROOM_AGENT_UNAVAILABLE", message: "Room Agent is offline." } }, { status: 503 });
      }
      return Response.json(session({ roomId: freshRoom.id, messages: [] }));
    }));
    render(<RoomAgentDock activeRoom={freshRoom} />);

    expect(screen.getByText("Connecting to the Room Agent…")).toBeTruthy();
    expect(screen.queryByText("Nothing to report.")).toBeNull();
    await act(async () => { releaseFirst(); await firstGate; });
    const failure = await screen.findByRole("alert");
    expect(failure.textContent).toContain("The Room Agent could not be reached");
    fireEvent.click(within(failure).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Nothing to report.")).toBeTruthy();
    expect(screen.getByText("Monitoring")).toBeTruthy();
  });

  it("shows a failed action in a dismissible notice and keeps the events", async () => {
    serve((url) => url.endsWith("/ack")
      ? Response.json({ error: { code: "ROOM_AGENT_UNAVAILABLE", message: "The event store is unavailable." } }, { status: 503 }) : undefined);
    render(<RoomAgentDock activeRoom={room} />);
    fireEvent.click(await screen.findByRole("button", { name: "Dismiss" }));
    const alert = await screen.findByRole("alert");
    expect(alert.classList.contains("room-agent-error")).toBe(true);
    fireEvent.click(within(alert).getByRole("button", { name: "Dismiss message" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Bob finished")).toBeTruthy();
  });

  it("polls every 20 s, only while the dock is visible", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const { fetchMock } = serve();
      const view = render(<DockActiveContext.Provider value={false}><RoomAgentDock activeRoom={room} /></DockActiveContext.Provider>);
      await screen.findByText("Monitoring");
      const initialReads = fetchMock.mock.calls.length;
      await act(async () => { vi.advanceTimersByTime(60_000); });
      expect(fetchMock.mock.calls.length).toBe(initialReads);

      view.rerender(<DockActiveContext.Provider value={true}><RoomAgentDock activeRoom={room} /></DockActiveContext.Provider>);
      await act(async () => { vi.advanceTimersByTime(20_100); });
      await waitFor(() => expect(fetchMock.mock.calls.length).toBe(initialReads + 1));
    } finally {
      vi.useRealTimers();
    }
  });
});
