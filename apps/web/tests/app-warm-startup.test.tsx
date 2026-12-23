import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_DIAGNOSTICS_PERFORMANCE_EVENT, type AppDiagnosticsPerformanceDetail } from "../src/app-diagnostics/app-diagnostics-performance.js";
import { LiveSpaceApp as App } from "../src/live/LiveSpaceApp.js";
import { resetCliVpnRoutingStatusForTests } from "../src/cli-vpn-routing.js";
import { deferred, installFetchFixture, openSettingsSection, reviewPanes, setViewport, setWarmRoomTelemetry, workspaceAction } from "./responsive-shell-fixture.js";

const paneRequest = (roomId: string) => `/api/panes?roomId=${encodeURIComponent(roomId)}`;

describe("app warm startup", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState({}, "", "/");
    window.localStorage.setItem("space.uiTheme.v1", "classic");
    setViewport(1440, 900);
    setWarmRoomTelemetry({ hardwareConcurrency: 4 });
  });

  afterEach(() => {
    cleanup();
    resetCliVpnRoutingStatusForTests();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("lets the active room load before starting the bounded parallel warm pass", async () => {
    const activeGate = deferred<void>();
    const fixture = installFetchFixture({
      rooms: [
        { id: "room:active", name: "Active" },
        { id: "room:next", name: "Next" },
        { id: "room:other", name: "Other" }
      ],
      paneRequestDeferredByRoom: { "room:active": activeGate.promise }
    });
    render(<App />);

    try {
      await waitFor(() => expect(fixture.requests.some(({ url }) => url === paneRequest("room:active"))).toBe(true));
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 25)); });
      expect(fixture.requests.filter(({ url }) => url.startsWith("/api/panes?roomId=")).map(({ url }) => url)).toEqual([
        paneRequest("room:active")
      ]);
      expect(fixture.requests.some(({ url }) => url === "/readyz")).toBe(false);
    } finally {
      await act(async () => activeGate.resolve());
    }
    await waitFor(() => expect(fixture.requests.some(({ url }) => url === paneRequest("room:other"))).toBe(true));
    expect(fixture.requests.filter(({ url }) => url.startsWith("/api/panes?roomId=")).map(({ url }) => url)).toEqual([
      paneRequest("room:active"), paneRequest("room:next"), paneRequest("room:other")
    ]);
    await waitFor(() => expect(fixture.requests.some(({ url }) => url === "/readyz")).toBe(true));
  });

  it("hydrates only five other rooms and excludes proof rooms even when all candidates are empty", async () => {
    window.sessionStorage.setItem("space.warmRoom.mru.v1", JSON.stringify(["room:8", "room:proof", "room:gone"]));
    const fixture = installFetchFixture({
      rooms: [
        { id: "room:0", name: "Active" },
        { id: "room:proof", name: "Proof", kind: "AGENT_PROOF" },
        ...Array.from({ length: 8 }, (_, index) => ({ id: `room:${index + 1}`, name: `Room ${index + 1}` }))
      ]
    });
    render(<App />);

    await waitFor(() => expect(fixture.requests.some(({ url }) => url === "/readyz")).toBe(true));
    expect([...new Set(fixture.requests.filter(({ url }) => url.startsWith("/api/panes?roomId=")).map(({ url }) => url))]).toEqual([
      "room:0", "room:8", "room:1", "room:2", "room:3", "room:4"
    ].map(paneRequest));
  });

  it("keeps nine visited rooms on the same mounted panes under Room limit 16 without increasing startup preloads", async () => {
    const rooms = Array.from({ length: 9 }, (_, order) => ({ id: `room:${order}`, name: `Room ${order}`, order }));
    const ids = rooms.map(room => room.id);
    window.sessionStorage.setItem("space.warmRoom.mru.v1", JSON.stringify([...ids].reverse()));
    window.sessionStorage.setItem("space.workspace.dock.v1", JSON.stringify({ surface: "rooms", desktopOpen: true, compactOpen: false }));
    const fixture = installFetchFixture({ rooms, panesByRoom: Object.fromEntries(ids.map(id => [id, reviewPanes(id, 1)])) });
    const fetch = globalThis.fetch;
    vi.stubGlobal("fetch", async (request: RequestInfo | URL, init?: RequestInit) => {
      const response = await fetch(request, init);
      return String(request) === "/api/auth/me" ? { ...response, json: async () => ({ ...await response.json(), settings: { roomLimit: 16 } }) } : response;
    });
    const dispatched = vi.spyOn(window, "dispatchEvent");
    const firstRoomHydrations = () => dispatched.mock.calls.filter(([event]) => {
      if (event.type !== APP_DIAGNOSTICS_PERFORMANCE_EVENT) return false;
      const { metric, phase, roomId } = (event as CustomEvent<AppDiagnosticsPerformanceDetail>).detail;
      return metric === "ROOM_HYDRATION" && phase === "START" && roomId === ids[0];
    });
    const { container } = render(<App />);
    const paneReads = () => fixture.requests.filter(({ url }) => url.startsWith("/api/panes?roomId="));
    const firstPane = await waitFor(() => {
      const pane = container.querySelector('[data-space-pane-id="pane:room:0:1"]');
      expect(pane).toBeTruthy();
      return pane;
    });
    const shell = container.querySelector<HTMLElement>(".space-shell")!;
    await waitFor(() => expect(shell.dataset.warmRoomCount).toBe("6"));
    expect(shell.dataset.warmRoomSafeCapacity).toBe("16");
    expect(new Set(paneReads().map(({ url }) => url))).toEqual(new Set([ids[0]!, ...ids.slice(-5)].map(paneRequest)));
    expect(JSON.parse(window.sessionStorage.getItem("space.warmRoom.mru.v1")!)).toEqual([ids[0], ...ids.slice(1).reverse()]);
    for (const room of rooms.slice(1)) {
      fireEvent.click(screen.getByLabelText("Next room"));
      await waitFor(() => expect(container.querySelector(`[data-room-runtime-id="${room.id}"]`)?.getAttribute("aria-hidden")).toBe("false"));
    }
    expect(shell.dataset.warmRoomCount).toBe("9");
    expect(firstRoomHydrations()).toHaveLength(1);
    fireEvent.click(await screen.findByLabelText("Open Room 0"));
    await waitFor(() => expect(container.querySelector('[data-room-runtime-id="room:0"]')?.getAttribute("aria-hidden")).toBe("false"));
    expect(container.querySelector('[data-space-pane-id="pane:room:0:1"]')).toBe(firstPane);
    expect(firstRoomHydrations()).toHaveLength(1);
  });

  it("resizes the resident set only after a Room limit save succeeds, without reloading the page", async () => {
    const rooms = Array.from({ length: 4 }, (_, order) => ({ id: `room:${order}`, name: `Room ${order}`, order }));
    const saved = { roomLimit: 2 };
    const gate = deferred<void>();
    const fixture = installFetchFixture({ rooms, panesByRoom: Object.fromEntries(rooms.map(({ id }) => [id, reviewPanes(id, 1)])) });
    const fetch = globalThis.fetch;
    vi.stubGlobal("fetch", async (request: RequestInfo | URL, init?: RequestInit) => {
      if (String(request) === "/api/user-settings") {
        if (init?.method === "PATCH") {
          const { roomLimit } = JSON.parse(String(init.body));
          if (roomLimit === 3) return new Response(null, { status: 409 });
          if (roomLimit === 1) await gate.promise;
          if (roomLimit !== undefined) saved.roomLimit = roomLimit;
        }
        return new Response(JSON.stringify(saved));
      }
      const response = await fetch(request, init);
      return String(request) === "/api/auth/me" ? { ...response, json: async () => ({ ...await response.json(), settings: { ...saved } }) } : response;
    });
    const { container } = render(<App />);
    const shell = () => container.querySelector<HTMLElement>(".space-shell")!.dataset;
    await waitFor(() => expect(shell().warmRoomCount).toBe("2"));
    expect(new Set(fixture.requests.filter(({ url }) => url.startsWith("/api/panes?roomId=")).map(({ url }) => url))).toEqual(new Set([paneRequest("room:0"), paneRequest("room:1")]));
    fireEvent.click(await workspaceAction(/^(Open|Show) settings dock$/));
    await openSettingsSection("Rooms, panes and browsers");
    const select = await screen.findByLabelText<HTMLSelectElement>("Room limit");
    await waitFor(() => expect(select.value).toBe("2"));
    fireEvent.change(select, { target: { value: "1" } });
    expect(shell().warmRoomSafeCapacity).toBe("2");
    await act(async () => { gate.resolve(); });
    await waitFor(() => expect(shell().warmRoomCount).toBe("1"));
    expect(shell().warmRoomSafeCapacity).toBe("1");
    expect(container.querySelector('[data-room-runtime-id="room:0"]')?.getAttribute("aria-hidden")).toBe("false");
    fireEvent.change(select, { target: { value: "3" } });
    await waitFor(() => expect(select.value).toBe("1"));
    expect(shell().warmRoomSafeCapacity).toBe("1");
    fireEvent.change(select, { target: { value: "4" } });
    await waitFor(() => expect(shell().warmRoomSafeCapacity).toBe("4"));
  });

  it.each([
    { local: true, server: false, expectedBackground: false },
    { local: false, server: true, expectedBackground: true },
    { local: false, server: undefined, expectedBackground: false }
  ])("uses hydrated Warm settings at startup (local $local, server $server)", async ({ local, server, expectedBackground }) => {
    window.localStorage.setItem("space.warmRoom.enabled.v1", String(local));
    const fixture = installFetchFixture({
      rooms: [{ id: "room:active", name: "Active" }, { id: "room:next", name: "Next" }]
    });
    const fixtureFetch = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (request: RequestInfo | URL, init?: RequestInit) => {
      const response = await fixtureFetch(request, init);
      if (String(request) !== "/api/auth/me" || server === undefined) return response;
      return {
        ...response,
        json: async () => ({ ...await response.json(), settings: { warmRoomEnabled: server } })
      };
    }));
    render(<App />);

    await waitFor(() => expect(fixture.requests.some(({ url }) => url === "/readyz")).toBe(true));
    expect(fixture.requests.some(({ url }) => url === paneRequest("room:active"))).toBe(true);
    expect(fixture.requests.some(({ url }) => url === paneRequest("room:next"))).toBe(expectedBackground);
    const settingsWrites = fixture.requestBodies
      .filter(({ url }) => url === "/api/user-settings")
      .map(({ body }) => JSON.parse(body));
    expect(settingsWrites.filter((body) => "warmRoomEnabled" in body || "warmRoomConnectedPaneLimit" in body)).toEqual([]);
  });

  it("skips background room hydration when the active room is an Agent Proof", async () => {
    const fixture = installFetchFixture({
      rooms: [
        { id: "room:proof", name: "Proof", kind: "AGENT_PROOF" },
        { id: "room:other", name: "Other" }
      ]
    });
    render(<App />);

    await waitFor(() => expect(fixture.requests.some(({ url }) => url === "/readyz")).toBe(true));
    const paneRequests = fixture.requests.filter(({ url }) => url.startsWith("/api/panes?roomId="));
    expect(paneRequests.length).toBeGreaterThan(0);
    expect(paneRequests.every(({ url }) => url === paneRequest("room:proof"))).toBe(true);
  });
});
