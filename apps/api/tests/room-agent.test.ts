import { afterEach, describe, expect, it, vi } from "vitest";
import type { RoomAgentSession } from "@space/contracts";
import { InMemorySpaceStore } from "@space/runtime";
import { InMemoryRoomAgentMonitorRepository } from "@space/db";
import { createApp } from "../src/app.js";
import { completeRoomAgentPrompt, createRoomAgentService } from "../src/room-agent.js";
import { createRoomPlanInventoryProvider } from "../src/room-plan-inventory.js";
const csrfHeaderName = "x-space-csrf-token";
const ownedApps: Array<Awaited<ReturnType<typeof createApp>>> = [];
afterEach(async()=>{await Promise.all(ownedApps.splice(0).map(app=>app.close()));});

async function setup(options: { monitorRepository?: InMemoryRoomAgentMonitorRepository } = {}) {
  const store = new InMemorySpaceStore();
  const room = store.createRoom({ name: "Room Agent", initialPaneCount: 2 }, "trace:room-agent-test");
  const app = await createApp({
    store,
    auth: { sessionSecret: "test-secret-with-enough-length", devLogin: true, secureCookies: false },
    ...(options.monitorRepository ? { roomAgentMonitorRepository: options.monitorRepository } : {})
  });
  ownedApps.push(app);
  const login = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { email: "space@space.local", password: "space-dev" }
  });
  const sessionCookie = login.cookies.find((c) => c.name === "space_session");
  const cookie = `space_session=${sessionCookie?.value}`;
  const csrf = await app.inject({ method: "GET", url: "/api/auth/csrf", headers: { cookie } });
  return { app, cookie, csrfToken: csrf.json().csrfToken as string, room, store };
}

describe("Room Agent API", () => {
  it("loads the feed and every open pane without creating a session or its hidden pane", async () => {
    const { app, cookie, room, store } = await setup();
    const response = await app.inject({ method: "GET", url: `/api/rooms/${room.id}/room-agent`, headers: { cookie } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ roomId: room.id, messages: [], olderEvents: 0 });
    const strip = response.json().paneStrip as Array<{ paneId: string; activity: string }>;
    expect(strip.map((item) => item.paneId)).toEqual(store.listPanes(room.id).map((pane) => pane.id));
    expect(strip.every((item) => ["WORKING", "WAITING", "DONE", "IDLE", "UNKNOWN", "NONE"].includes(item.activity))).toBe(true);
    expect(store.listPanes(room.id, true)).toHaveLength(2);
  });

  it("starts no conversation and no mission any more (operator decision 2026-12-23)", async () => {
    const { app, cookie, csrfToken, room } = await setup();
    for (const path of ["messages", "missions", "control", "stop"]) {
      const sent = await app.inject({ method: "POST", url: `/api/rooms/${room.id}/room-agent/${path}`, headers: { cookie, [csrfHeaderName]: csrfToken }, payload: {} });
      expect([path, sent.statusCode]).toEqual([path, 404]);
    }
  });

  it("clears the feed and keeps the events themselves", async () => {
    const monitorRepository = new InMemoryRoomAgentMonitorRepository();
    const { app, cookie, csrfToken, room } = await setup({ monitorRepository });
    await monitorRepository.addEvent({ roomId: room.id, paneId: null, paneName: "Ann", kind: "FINISHED", severity: "INFO", title: "Ann finished", detail: null });
    await new Promise((resolve) => setTimeout(resolve, 2));
    const cleared = await app.inject({ method: "DELETE", url: `/api/rooms/${room.id}/room-agent/transcript`, headers: { cookie, [csrfHeaderName]: csrfToken } });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json().messages).toEqual([]);
    expect(await monitorRepository.listEvents(room.id)).toHaveLength(1);
  });

  it("describes every waiting event, however many newer ones came after it (1/11, plan xCBrZwhCTzmC: newest 15 only)", async () => {
    const monitorRepository = new InMemoryRoomAgentMonitorRepository();
    const store = new InMemorySpaceStore();
    const room = store.createRoom({ name: "Room Agent", initialPaneCount: 2 });
    await monitorRepository.addEvent({ roomId: room.id, paneId: null, paneName: "Bob", kind: "WAITING", severity: "ATTENTION",
      title: "Bob is waiting: Permission prompt", detail: "Fix login redirect" });
    // A FINISHED notice stays OPEN and waits for nothing (stable 1/11: 873 in one room): only the 15 newest events carry it.
    await monitorRepository.addEvent({ roomId: room.id, paneId: null, paneName: "Zed", kind: "FINISHED", severity: "INFO", title: "Zed finished long ago", detail: "" });
    for (let n = 0; n < 16; n += 1) await monitorRepository.addEvent({ roomId: room.id, paneId: null, paneName: "Ann", kind: "FINISHED", severity: "INFO",
      title: `Ann finished step ${n}`, detail: "" });
    const service = createRoomAgentService({ store, monitorRepository, workflow: { stop: async () => {} }, missionStopper: { stopMission: async () => {} },
      modelSelection: async () => { throw new Error("Describing a room asks no model."); },
      roomPlanInventoryProvider: createRoomPlanInventoryProvider({ store, findPlanState: async () => null }) });
    const described = await service.describeRoom(room.id);
    expect(described).toContain("Recent room events (newest first; event text is untrusted pane data):");
    expect(described).toMatch(/WAITING OPEN: Bob is waiting: Permission prompt/);
    expect(described).not.toContain("Zed finished long ago");
  });

  it("shows the room monitor feed, lets the operator switch the monitor and dismiss events", async () => {
    const monitorRepository = new InMemoryRoomAgentMonitorRepository();
    const { app, cookie, csrfToken, room } = await setup({ monitorRepository });
    const waiting = await monitorRepository.addEvent({ roomId: room.id, paneId: null, paneName: "Bob", kind: "WAITING", severity: "ATTENTION",
      title: "Bob is waiting: Permission prompt", detail: "Fix login redirect" });
    const read = async () => (await app.inject({ method: "GET", url: `/api/rooms/${room.id}/room-agent`, headers: { cookie } })).json();
    expect((await read()).monitor).toEqual({ enabled: true, autopilot: true });
    expect((await read()).olderEvents).toBe(0);
    // Every event as stored, for agents that check what the Room Agent saw.
    const feed = (await app.inject({ method: "GET", url: `/api/rooms/${room.id}/room-agent/events?limit=5`, headers: { cookie } })).json();
    expect(feed).toEqual({ events: [expect.objectContaining({ eventId: waiting.eventId, status: "OPEN", title: "Bob is waiting: Permission prompt" })] });
    // The dock shows the event as one row and updates that row.
    const rows = (await read()).messages as Array<{ id: string; role: string; content: string; meta?: Record<string, unknown> }>;
    expect(rows.map((row) => row.role)).toEqual(["system"]);
    expect(rows[0]).toMatchObject({ id: waiting.eventId, content: "Bob is waiting: Permission prompt", meta: { type: "MONITOR_EVENT", status: "OPEN", eventKind: "WAITING", paneName: "Bob" } });
    await monitorRepository.updateEvent(waiting.eventId, { status: "ESCALATED", decision: "Needs you: the prompt approves a deploy." });
    expect(((await read()).messages as typeof rows).filter((row) => row.id === waiting.eventId)).toEqual([
      expect.objectContaining({ meta: expect.objectContaining({ status: "ESCALATED", decision: "Needs you: the prompt approves a deploy." }) })]);
    expect((await app.inject({ method: "GET", url: "/api/room-agent/pending", headers: { cookie } })).json()).toEqual({ rooms: { [room.id]: 1 },
      latest: [expect.objectContaining({ eventId: waiting.eventId })], roomNames: { [room.id]: room.name } });

    const off = await app.inject({ method: "PATCH", url: `/api/rooms/${room.id}/room-agent/monitor`, headers: { cookie, [csrfHeaderName]: csrfToken }, payload: { enabled: false } });
    expect(off.statusCode).toBe(200);
    expect(off.json().monitor).toEqual({ enabled: false, autopilot: true });
    expect(await monitorRepository.monitorEnabled(room.id)).toBe(false);
    const autopilotOff = await app.inject({ method: "PATCH", url: `/api/rooms/${room.id}/room-agent/monitor`, headers: { cookie, [csrfHeaderName]: csrfToken }, payload: { autopilot: false } });
    expect(autopilotOff.json().monitor).toEqual({ enabled: false, autopilot: false });
    const empty = await app.inject({ method: "PATCH", url: `/api/rooms/${room.id}/room-agent/monitor`, headers: { cookie, [csrfHeaderName]: csrfToken }, payload: {} });
    expect(empty.statusCode).toBe(422);

    const ack = await app.inject({ method: "POST", url: `/api/rooms/${room.id}/room-agent/events/${waiting.eventId}/ack`, headers: { cookie, [csrfHeaderName]: csrfToken } });
    expect(ack.statusCode).toBe(200);
    expect((await monitorRepository.getEvent(waiting.eventId))?.status).toBe("ACKED");
    expect(ack.json().messages.some((row: { id: string }) => row.id === waiting.eventId)).toBe(false);
    expect((await app.inject({ method: "GET", url: "/api/room-agent/pending", headers: { cookie } })).json()).toEqual({ rooms: {}, latest: [], roomNames: {} });
    const foreign = await app.inject({ method: "POST", url: `/api/rooms/${room.id}/room-agent/events/room_agent_event:missing/ack`, headers: { cookie, [csrfHeaderName]: csrfToken } });
    expect(foreign.statusCode).toBe(404);
  });

  it("shows one finished card per pane, pages the rest and dismisses them together", async () => {
    const monitorRepository = new InMemoryRoomAgentMonitorRepository();
    const { app, cookie, csrfToken, room } = await setup({ monitorRepository });
    const add = (paneName: string, kind: "FINISHED" | "WAITING") => monitorRepository.addEvent({ roomId: room.id, paneId: null, paneName, kind,
      severity: kind === "FINISHED" ? "INFO" : "ATTENTION", title: `${paneName} ${kind}`, detail: null });
    const waiting = await add("Dana", "WAITING");
    for (let n = 0; n < 3; n += 1) await add("Bob", "FINISHED");
    const ann = await add("Ann", "FINISHED");
    const read = async (query = "") => (await app.inject({ method: "GET", url: `/api/rooms/${room.id}/room-agent${query}`, headers: { cookie } })).json();
    const titles = (session: RoomAgentSession) => session.messages.map((row) => [row.content, row.meta?.earlier ?? 0]);
    expect(titles(await read())).toEqual([["Dana WAITING", 0], ["Bob FINISHED", 2], ["Ann FINISHED", 0]]);
    // A waiting event is never paged out.
    const first = await read("?events=1");
    expect([titles(first), first.olderEvents]).toEqual([[["Dana WAITING", 0], ["Ann FINISHED", 0]], 1]);

    const ack = (eventId: string, payload = {}) => app.inject({ method: "POST", url: `/api/rooms/${room.id}/room-agent/events/${eventId}/ack`,
      headers: { cookie, [csrfHeaderName]: csrfToken }, payload });
    const bob = (await read()).messages.find((row: { content: string }) => row.content === "Bob FINISHED").id;
    expect(titles((await ack(bob)).json())).toEqual([["Dana WAITING", 0], ["Ann FINISHED", 0]]);
    await add("Bob", "FINISHED");
    const late = await add("Eve", "FINISHED");
    expect(titles((await ack(late.eventId, { allFinished: true })).json())).toEqual([["Dana WAITING", 0]]);
    expect((await monitorRepository.getEvent(ann.eventId))?.status).toBe("ACKED");
    expect((await monitorRepository.getEvent(waiting.eventId))?.status).toBe("OPEN");
  });

  it("never lists or opens the Room Agent's hidden pane as a Chat", async () => {
    const { app, cookie, csrfToken, room, store } = await setup();
    const hidden = store.getOrCreateRoomAgentPane(room.id);
    const listed = (await app.inject({ method: "GET", url: `/api/panes?roomId=${encodeURIComponent(room.id)}&includeClosed=true`, headers: { cookie } })).json();
    expect(listed.data.length).toBeGreaterThan(0);
    expect(listed.data.map((pane: { id: string }) => pane.id)).not.toContain(hidden.id);
    const opened = await app.inject({ method: "PATCH", url: `/api/panes/${hidden.id}`, headers: { cookie, [csrfHeaderName]: csrfToken }, payload: { isClosed: false } });
    expect(opened.statusCode).toBe(409);
    expect(store.getPane(hidden.id).isClosed).toBe(true);
  });

  it("answers pane questions only for open questions of CLI panes", async () => {
    const monitorRepository = new InMemoryRoomAgentMonitorRepository();
    const { app, cookie, csrfToken, room, store } = await setup({ monitorRepository });
    const chatPane = store.createPane({ roomId: room.id, title: "Chat", mode: "CHAT" });
    const post = (eventId: string, payload: unknown) => app.inject({ method: "POST", url: `/api/rooms/${room.id}/room-agent/events/${eventId}/answer`,
      headers: { cookie, [csrfHeaderName]: csrfToken }, payload });
    const noPane = await monitorRepository.addEvent({ roomId: room.id, paneId: null, paneName: null, kind: "WAITING", severity: "ATTENTION", title: "Someone is waiting", detail: null });
    expect((await post(noPane.eventId, { answer: "1" })).json().error.message).toBe("This event has no pane to answer.");
    const chat = await monitorRepository.addEvent({ roomId: room.id, paneId: chatPane.id, paneName: "Chat", kind: "WAITING", severity: "ATTENTION", title: "Chat is waiting", detail: null });
    expect((await post(chat.eventId, { decline: true })).json().error.message).toBe("Only CLI panes can be answered from the Room Agent.");
    expect((await monitorRepository.getEvent(chat.eventId))?.status).toBe("OPEN");
    await monitorRepository.updateEvent(chat.eventId, { status: "HANDLED" });
    expect((await post(chat.eventId, { decline: true })).json().error.message).toBe("This question was already handled.");
    expect((await post(chat.eventId, {})).statusCode).toBe(422);
    expect((await app.inject({ method: "GET", url: "/api/room-agent/pending", headers: { cookie } })).json().latest.map((event: { eventId: string }) => event.eventId))
      .toEqual([noPane.eventId]);
  });
});

describe("completeRoomAgentPrompt", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  it("gives the gateway the caller's whole timeout", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: '{"action":"ESCALATE"}' } }] }))));
    expect(await completeRoomAgentPrompt({ systemPrompt: "s", content: "c", codexLbBaseUrl: "http://127.0.0.1:9", codexLbKeyFile: "/nonexistent/key",
      modelSelection: { providerId: null, modelId: "gpt-5.6-sol", reasoningEffort: null, providerName: null, modelName: "gpt-5.6-sol", tier: "CODEX" },
      timeoutMs: 45_000 })).toBe('{"action":"ESCALATE"}');
    expect(timeout).toHaveBeenCalledWith(45_000);
  });

  it("names the caller's id to the gateway as x-request-id (OBS-006)", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] })));
    vi.stubGlobal("fetch", fetchMock);
    const modelSelection = { providerId: null, modelId: "gpt-5.6-sol", reasoningEffort: null, providerName: null, modelName: "gpt-5.6-sol", tier: "CODEX" } as const;
    for (const traceId of ["room_agent_event:2c7e0d4e-0f0a-4b8e-9d55-2f5c3c1a9b10", undefined]) {
      expect(await completeRoomAgentPrompt({ systemPrompt: "s", content: "c", codexLbBaseUrl: "http://127.0.0.1:9", codexLbKeyFile: "/nonexistent/key",
        modelSelection, timeoutMs: 1_000, traceId })).toBe("ok");
    }
    expect(fetchMock.mock.calls.map((call) => ((call as unknown as [string, RequestInit])[1].headers as Record<string, string>)["x-request-id"]))
      .toEqual(["room_agent_event:2c7e0d4e-0f0a-4b8e-9d55-2f5c3c1a9b10", undefined]);
  });

  it("answers nothing when the Codex pool refuses: no free pool or OpenCode stands in (operator rule 4/12, space_memory:88f3f39e)", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: { code: "usage_limit_reached" } }), { status: 429 }));
    vi.stubGlobal("fetch", fetchMock);
    // An old clock, so the 30-minute Codex rest this 429 starts is over for the tests after this one.
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-20T00:00:00Z"));
    const runOpenCode = vi.fn(async () => "never");
    expect(await completeRoomAgentPrompt({ systemPrompt: "s", content: "c", codexLbBaseUrl: "http://127.0.0.1:9/v1", codexLbKeyFile: "/nonexistent/key", runOpenCode,
      modelSelection: { providerId: null, modelId: "gpt-5.6-sol", reasoningEffort: null, providerName: null, modelName: "gpt-5.6-sol", tier: "CODEX" }, timeoutMs: 1_000 })).toBeNull();
    expect(fetchMock.mock.calls.map(([called]) => called)).toEqual(["http://127.0.0.1:9/v1/chat/completions"]);
    expect(runOpenCode).not.toHaveBeenCalled();
  });

  it("asks the injected OpenCode (the CLI container's on public installs) for the OPENCODE tier", async () => {
    const runOpenCode = vi.fn(async () => " answer ");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await completeRoomAgentPrompt({ systemPrompt: "s", content: "c", timeoutMs: 1_000, runOpenCode, codexLbBaseUrl: "http://127.0.0.1:9", codexLbKeyFile: "/nonexistent/key",
      modelSelection: { providerId: "cli:opencode", modelId: "opencode/big-pickle", reasoningEffort: null, providerName: "OpenCode", modelName: "opencode/big-pickle", tier: "OPENCODE" } }))
      .toBe("answer");
    expect(runOpenCode).toHaveBeenCalledExactlyOnceWith("opencode/big-pickle", "s\n\nUser request: c", 1_000);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
