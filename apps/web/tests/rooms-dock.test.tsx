import { readFileSync } from "node:fs";
import { roomActionFilter, roomRailVisibility } from "../src/features/rooms-dock/room-share-view.js";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Pane, Room } from "@space/contracts";

const api = vi.hoisted(() => ({
  listAdminUsers: vi.fn(),
  updateRoom: vi.fn(),
  reorderRooms: vi.fn(),
  ensureProject: vi.fn(),
  rooms: vi.fn(),
  cliRuntimes: vi.fn(async () => ({ data: [] })),
  cliRuntimesSnapshot: vi.fn(() => null),
  cliRuntimeSettings: vi.fn(async () => ({ settings: [] })),
  cliRuntimeSettingsSnapshot: vi.fn(() => null),
  invalidateCliRuntimes: vi.fn(),
  invalidateCliRuntimeSettings: vi.fn()
}));
vi.mock("../src/api.js", () => ({ api }));
const countMatchingPanes = vi.hoisted(() => vi.fn(async () => "0/0"));
vi.mock("../src/features/pane-filters/read-pane-signals.js", () => ({ countMatchingPanes }));

import { useAdminUsers } from "../src/features/rooms-dock/useAdminUsers.js";
import { useRoomsDock, type RoomsDock } from "../src/features/rooms-dock/useRoomsDock.js";
import { RoomsDockPanel, roomPaneTypeIcons, selectRoomEntries, type RoomsDockPanelProps } from "../src/features/rooms-dock/RoomsDockPanel.js";
import { loadBoundedRoomCatalog, reorderRoomsById, sortRoomsByOrder } from "../src/features/rooms-dock/room-catalog.js";

function room(id: string, order: number, extra: Partial<Room> = {}): Room {
  return { id, name: `Room ${id}`, order, createdAt: "2026-10-01T00:00:00.000Z", updatedAt: "2026-10-01T00:00:00.000Z", ownerUserId: "user:me", projectPath: null, ...extra } as Room;
}

describe("room catalog helpers", () => {
  beforeEach(() => api.rooms.mockReset());

  it("orders rooms by order, creation time and id", () => {
    const rooms = [room("c", 1), room("b", 0, { createdAt: "2026-10-02T00:00:00.000Z" }), room("a", 0)];
    expect(sortRoomsByOrder(rooms).map((r) => r.id)).toEqual(["a", "b", "c"]);
  });

  it("moves a dragged room before the target and renumbers the order", () => {
    const rooms = [room("a", 0), room("b", 1), room("c", 2)];
    expect(reorderRoomsById(rooms, "c", "a").map((r) => [r.id, r.order])).toEqual([["c", 0], ["a", 1], ["b", 2]]);
    expect(reorderRoomsById(rooms, "a", "a")).toBe(rooms);
  });

  it("reads at most 20 catalog pages", async () => {
    api.rooms.mockImplementation(async (query?: { page?: number }) => ({ data: [room(`p${query?.page}`, query?.page ?? 0)], pagination: { totalPages: 50 } }));
    const rooms = await loadBoundedRoomCatalog();
    expect(rooms).toHaveLength(20);
    expect(api.rooms).toHaveBeenCalledTimes(20);
  });
});

describe("useAdminUsers", () => {
  afterEach(() => cleanup());

  it("loads accounts for admins and counts rooms from the live catalog", async () => {
    api.listAdminUsers.mockResolvedValue({ users: [{ id: "user:me", email: "me@example.test", role: "ADMIN", roomCount: 9 }, { id: "user:two", email: "", role: "USER", roomCount: 4 }] });
    const rooms = [room("a", 0), room("b", 1, { ownerUserId: "user:two" }), room("c", 2, { ownerUserId: "user:two" })];
    const { result, rerender } = renderHook(({ role }: { role: string | undefined }) => useAdminUsers(role, rooms), { initialProps: { role: "USER" as string | undefined } });
    expect(api.listAdminUsers).not.toHaveBeenCalled();
    rerender({ role: "ADMIN" });
    await act(async () => { await Promise.resolve(); });
    expect(result.current.userEmailById.get("user:two")).toBe("user:two");
    expect(result.current.adminUsersListWithLiveCounts.map((user) => user.roomCount)).toEqual([1, 2]);
  });
});

function useDockHarness(initialRooms: Room[], reportError = vi.fn(), addNamedProjectPreset = vi.fn()) {
  const [rooms, setRooms] = useState(initialRooms);
  const dock = useRoomsDock({ rooms, setRooms, reportError, addNamedProjectPreset });
  return { rooms, dock };
}

describe("useRoomsDock", () => {
  beforeEach(() => {
    for (const fn of [api.listAdminUsers, api.updateRoom, api.reorderRooms, api.ensureProject, api.rooms]) fn.mockReset();
    api.ensureProject.mockResolvedValue({});
  });
  afterEach(() => cleanup());

  it("saves a project draft for a room", async () => {
    api.updateRoom.mockImplementation(async (id: string, input: { name: string; projectPath: string | null }) => room(id, 0, { projectPath: input.projectPath }));
    const { result } = renderHook(() => useDockHarness([room("a", 0)]));
    act(() => result.current.dock.setDockProjectPathDrafts({ a: " /opt/spaceapp/projects/demo " }));
    await act(async () => { await result.current.dock.saveDockProject("a"); });
    expect(api.ensureProject).toHaveBeenCalledWith({ path: "/opt/spaceapp/projects/demo" });
    expect(api.updateRoom).toHaveBeenCalledWith("a", { name: "Room a", projectPath: "/opt/spaceapp/projects/demo" });
    expect(result.current.rooms[0]!.projectPath).toBe("/opt/spaceapp/projects/demo");
    expect(result.current.dock.dockProjectSavingRoomId).toBeNull();
  });

  it("creates a named preset folder and points the room at it", async () => {
    const addNamedProjectPreset = vi.fn();
    api.updateRoom.mockImplementation(async (id: string, input: { projectPath: string }) => room(id, 0, { projectPath: input.projectPath }));
    const { result } = renderHook(() => useDockHarness([room("a", 0)], vi.fn(), addNamedProjectPreset));
    act(() => { result.current.dock.setIsAddingPresetRoomId("a"); result.current.dock.setNewPresetDraft("space3"); });
    await act(async () => { await result.current.dock.handleAddNewPreset("a"); });
    expect(addNamedProjectPreset).toHaveBeenCalledWith("space3", "/opt/spaceapp/projects/space3");
    expect(result.current.dock.dockProjectPathDrafts).toEqual({ a: "/opt/spaceapp/projects/space3" });
    expect(result.current.dock.isAddingPresetRoomId).toBeNull();
    expect(result.current.rooms[0]!.projectPath).toBe("/opt/spaceapp/projects/space3");
  });

  it("reorders rooms with a right-button drag and restores them when the server refuses", async () => {
    const reportError = vi.fn();
    api.reorderRooms.mockRejectedValue(new Error("Reorder refused"));
    const rooms = [room("a", 0), room("b", 1)];
    const { result } = renderHook(() => useDockHarness(rooms, reportError));
    const target = document.createElement("div");
    target.className = "room-item";
    target.dataset.roomId = "a";
    document.body.append(target);
    act(() => result.current.dock.handleRoomPointerDown({ button: 2, pointerId: 7, preventDefault: () => undefined } as never, "b"));
    expect(result.current.dock.draggedRoomId).toBe("b");
    await act(async () => {
      const up = new MouseEvent("pointerup", { button: 2 }) as PointerEvent;
      Object.defineProperty(up, "pointerId", { value: 7 });
      Object.defineProperty(up, "target", { value: target });
      window.dispatchEvent(up);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(api.reorderRooms).toHaveBeenCalledWith(["b", "a"]);
    expect(result.current.rooms.map((r) => r.id)).toEqual(["a", "b"]);
    expect(reportError).toHaveBeenLastCalledWith("Reorder refused");
    expect(result.current.dock.draggedRoomId).toBeNull();
    target.remove();
  });
  it("starts a left-button drag only after the pointer moves and deletes on a trash drop", async () => {
    const rooms = [room("a", 0), room("b", 1)];
    const { result } = renderHook(() => useDockHarness(rooms));
    const zone = document.createElement("div");
    zone.dataset.roomDeleteZone = "";
    document.body.append(zone);
    const fire = (type: string, init: { button?: number; buttons: number; clientX: number; target?: Element }) => {
      const event = new MouseEvent(type, init) as PointerEvent;
      Object.defineProperty(event, "pointerId", { value: 3 });
      if (init.target) Object.defineProperty(event, "target", { value: init.target });
      window.dispatchEvent(event);
    };
    const onDropDelete = vi.fn();
    const down = { button: 0, pointerId: 3, pointerType: "mouse", clientX: 0, clientY: 0, target: document.body, preventDefault: () => undefined } as never;
    act(() => result.current.dock.handleRoomPointerDown(down, "b", onDropDelete));
    act(() => fire("pointerup", { button: 0, buttons: 0, clientX: 0 }));
    expect(result.current.dock.draggedRoomId).toBeNull();
    expect(onDropDelete).not.toHaveBeenCalled();

    act(() => result.current.dock.handleRoomPointerDown(down, "b", onDropDelete));
    act(() => fire("pointermove", { buttons: 1, clientX: 3 }));
    expect(result.current.dock.draggedRoomId).toBeNull();
    act(() => fire("pointermove", { buttons: 1, clientX: 20 }));
    expect(result.current.dock.draggedRoomId).toBe("b");
    act(() => fire("pointerup", { button: 0, buttons: 0, clientX: 20, target: zone }));
    expect(onDropDelete).toHaveBeenCalledTimes(1);
    expect(api.reorderRooms).not.toHaveBeenCalled();
    expect(result.current.dock.draggedRoomId).toBeNull();
    zone.remove();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});

describe("selectRoomEntries for multi-user accounts", () => {
  // Operator-approved 2026-10-17: a USER's list from the API already holds only their own and shared rooms.
  const rooms = [room("a", 0), room("b", 1, { ownerUserId: "user:other", name: "Shared by other" })];
  const dock = { roomSearch: "", adminRoomFilterMode: "all", adminSelectedUserId: null } as unknown as Parameters<typeof selectRoomEntries>[0]["dock"];
  const base = { rooms, selectedRoomId: "a", panes: [] as Pane[], roomRuntimes: {}, completions: {}, roomCliActivityCounts: {},
    isAdminMode: false, userId: "user:me", dock, userEmailById: new Map<string, string>() };
  it("shows a USER the rooms shared with them and keeps the owner filter for everyone else", () => {
    expect(selectRoomEntries({ ...base, listsEveryRoom: true }).entries.map((entry) => entry.room.id)).toEqual(["a", "b"]);
    expect(selectRoomEntries(base).entries.map((entry) => entry.room.id)).toEqual(["a"]);
  });
});

describe("roomPaneTypeIcons", () => {
  it("shows each open pane type once: running CLIs first, terminals only through their CLI", () => {
    const icons = roomPaneTypeIcons(["cli:claude", "cli:claude"], ["TERMINAL", "MAIL_COPILOT", "BROWSER", "MAIL_COPILOT", "JOB_APPLY"]);
    expect(icons.map((icon) => icon.label)).toEqual(["Claude Code", "Mail Copilot", "Browser", "Job Copilot"]);
    expect("iconSrc" in icons[0]!).toBe(true);
    expect(icons.slice(1).every((icon) => "Icon" in icon)).toBe(true);
  });
});

describe("RoomsDockPanel", () => {
  afterEach(() => cleanup());

  function Panel({ overrides, initialRooms, selectedRoomId = "a", listsEveryRoom = false, presentationRoom = null, inboxThreads, notificationRooms, filters = {} }: { filters?: Partial<Pick<RoomsDockPanelProps["catalog"], "paneFiltersByRoom" | "activeRoomMatchCount">>; overrides?: Partial<RoomsDockPanelProps["actions"]>; initialRooms?: Room[]; selectedRoomId?: string; listsEveryRoom?: boolean; presentationRoom?: Room | null; inboxThreads?: Parameters<typeof selectRoomEntries>[0]["inboxThreads"]; notificationRooms?: Record<string, number> }) {
    const [rooms, setRooms] = useState(initialRooms ?? [room("a", 0), room("b", 1, { ownerUserId: "user:other", name: "Other" })]);
    const dock: RoomsDock = useRoomsDock({ rooms, setRooms, reportError: () => undefined, addNamedProjectPreset: () => undefined });
    const { entries, isRoomListFiltered } = selectRoomEntries({
      rooms, selectedRoomId, panes: [] as Pane[], roomRuntimes: {}, completions: {}, roomCliActivityCounts: {},
      isAdminMode: false, userId: "user:me", dock, userEmailById: new Map(), listsEveryRoom, inboxThreads, notificationRooms
    });
    return (
      <RoomsDockPanel
        dock={dock}
        adminUsers={{ adminUsersList: [], userEmailById: new Map(), adminUsersListWithLiveCounts: [] }}
        entries={entries}
        isRoomListFiltered={isRoomListFiltered}
        catalog={{ rooms, setRooms, selectedRoomId, panes: [], roomRuntimes: {}, roomPaneLoadStates: {}, warmRoomIds: [], warmRoomEnabled: true, roomPaneCounts: { a: 3 }, roomCliRuntimeIds: {}, roomPaneModes: { b: ["MAIL_COPILOT", "BROWSER", "JOB_APPLY", "BROWSER"] }, paneFiltersByRoom: {}, activeRoomMatchCount: undefined, ...filters }}
        access={{ auth: null, isAdminMode: false, runtimeKind: "demo" }}
        actions={{
          createRoom: vi.fn(async () => undefined), roomCreationPending: false, selectRoom: vi.fn(async () => undefined), requestRoomDelete: vi.fn(async () => undefined),
          requestTestRoomsDelete: vi.fn(async () => undefined), deletePendingRoomId: null, setSelectedPaneId: vi.fn(), addFilesPane: vi.fn(async () => undefined), addRootAdminPane: vi.fn(async () => undefined),
          isRoomWorktreeEnabled: () => true, setRoomWorktreeEnabled: vi.fn(), projectPresets: [{ label: "space", path: "/opt/spaceapp" }],
          reportError: vi.fn(), roomDeleteConfirmDialog: null, movePaneToRoom: vi.fn(async () => undefined),
          ...overrides
        }}
        composer={{ preparingRoomId: null, presentationPanes: [], presentationRoom, addRoomPanes: vi.fn(async () => undefined), openSettingsSurface: vi.fn() }}
      />
    );
  }

  it("shows a room's open pane types once each, named on hover", () => {
    render(<Panel listsEveryRoom />);
    const icons = screen.getByLabelText("Open pane types: Mail Copilot, Browser, Job Copilot");
    expect([...icons.querySelectorAll("[data-pane-mode]")].map((icon) => icon.getAttribute("title"))).toEqual(["Mail Copilot", "Browser", "Job Copilot"]);
  });

  it("shows how many panes match beside the total of each filtered room and follows changes", async () => {
    countMatchingPanes.mockResolvedValue("1/2");
    const paneFiltersByRoom = { a: ["running" as const], b: ["stopped" as const] };
    const { container, rerender } = render(<Panel listsEveryRoom filters={{ paneFiltersByRoom, activeRoomMatchCount: "0/3" }} />);
    const badge = (id: string) => container.querySelector(`.room-select[data-room-id="${id}"] .room-cli-badge`)?.textContent;
    expect(badge("a")).toBe("Panes 0/3/3");
    expect([...container.querySelectorAll('.room-select[data-room-id="a"] .room-cli-badge > svg')].map((icon) => icon.getAttribute("data-app-icon"))).toEqual(["ListFilter", "RectangleHorizontal", "PanelsTopLeft"]);
    await waitFor(() => expect(badge("b")).toBe("Panes 1/2/—"));
    expect(countMatchingPanes.mock.calls).toEqual([["b", ["stopped"]]]);
    countMatchingPanes.mockResolvedValue("1/1");
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => expect(badge("b")).toBe("Panes 1/1/—"));
    rerender(<Panel listsEveryRoom filters={{ paneFiltersByRoom, activeRoomMatchCount: "1/3" }} />);
    expect(badge("a")).toBe("Panes 1/3/3");
    rerender(<Panel listsEveryRoom />);
    expect(badge("a")).toBe("Panes 3");
  });

  it("hides rooms without a stopped human pane on request and remembers the choice", async () => {
    window.localStorage.removeItem("space.roomsDock.stoppedOnly");
    countMatchingPanes.mockReset().mockImplementation(async (id?: string) => id === "a" ? "0/2" : "1/0");
    const { container } = render(<Panel listsEveryRoom />);
    const order = () => [...container.querySelectorAll(".room-item")].map((item) => item.getAttribute("data-room-id"));
    expect(countMatchingPanes).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Only rooms with a stopped human pane" }));
    expect(order()).toEqual([]);
    expect(screen.getByText("Checking…")).toBeTruthy();
    await waitFor(() => expect(order()).toEqual(["b"]));
    expect(countMatchingPanes.mock.calls).toEqual([["a", ["stopped", "operator"]], ["b", ["stopped", "operator"]]]);
    expect(window.localStorage.getItem("space.roomsDock.stoppedOnly")).toBe("1");
    fireEvent.click(screen.getByRole("button", { name: "Only rooms with a stopped human pane" }));
    expect(order()).toEqual(["a", "b"]);
    window.localStorage.removeItem("space.roomsDock.stoppedOnly");
  });

  it("reopens on the last stopped-only list at once and lists a room whose first read failed", async () => {
    window.localStorage.setItem("space.roomsDock.stoppedOnly", "1");
    countMatchingPanes.mockReset().mockImplementation(async (id?: string) => { if (id === "y") throw new Error("offline"); return "0/2"; });
    const initialRooms = [room("x", 0), room("y", 1)];
    const first = render(<Panel listsEveryRoom initialRooms={initialRooms} />);
    const order = (container: HTMLElement) => [...container.querySelectorAll(".room-item")].map((item) => item.getAttribute("data-room-id"));
    await waitFor(() => expect(order(first.container)).toEqual(["y"]));
    first.unmount();
    countMatchingPanes.mockReset().mockResolvedValue("1/0");
    await act(async () => { render(<Panel listsEveryRoom initialRooms={initialRooms} />); });
    cleanup();
    countMatchingPanes.mockReset().mockReturnValue(new Promise<string>(() => undefined));
    expect(order(render(<Panel listsEveryRoom initialRooms={initialRooms} />).container)).toEqual(["x", "y"]);
    window.localStorage.removeItem("space.roomsDock.stoppedOnly");
  });

  it("names why a room needs the operator on its dot, opens that pane, turns red when urgent and sorts it first on request", () => {
    window.localStorage.removeItem("space.roomsDock.attentionFirst");
    const opened = vi.fn();
    window.addEventListener("space:plan-pane:open", opened);
    const { container } = render(<Panel listsEveryRoom initialRooms={[room("a", 0), room("b", 1, { name: "Other", projectPath: "/srv/other" })]} notificationRooms={{ b: 1 }}
      inboxThreads={[{ title: "Approve the deploy", priority: "URGENT", waitingFor: "OPERATOR", refs: { roomId: "b", paneId: "pane:x" } }]} />);
    const order = () => [...container.querySelectorAll(".room-item")].map((item) => item.getAttribute("data-room-id"));
    expect(order()).toEqual(["a", "b"]);
    expect(container.querySelector('.room-item[data-room-id="b"]')?.className).toContain("is-urgent");
    expect(container.querySelector('.room-item[data-room-id="a"] button.room-status-slot')).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Other needs attention: Approve the deploy. Open the pane" }));
    expect((opened.mock.calls[0]![0] as CustomEvent).detail).toEqual({ roomId: "b", paneId: "pane:x" });
    window.removeEventListener("space:plan-pane:open", opened);
    // The default project folder is not repeated on every row; another one is.
    expect([...container.querySelectorAll(".room-folder")].map((folder) => folder.textContent)).toEqual(["other"]);
    fireEvent.click(screen.getByRole("button", { name: "Rooms that need you first" }));
    expect(order()).toEqual(["b", "a"]);
    expect(window.localStorage.getItem("space.roomsDock.attentionFirst")).toBe("1");
    window.localStorage.removeItem("space.roomsDock.attentionFirst");
  });

  it("lists own rooms, filters by search and opens a room", { timeout: 30_000 }, () => {
    const selectRoom = vi.fn(async () => undefined);
    const { container } = render(<Panel overrides={{ selectRoom }} />);
    expect(Array.from(container.querySelectorAll(".room-item")).map((item) => item.getAttribute("data-room-id"))).toEqual(["a"]);
    expect(container.querySelector(".room-cli-badge")?.textContent).toBe("Panes 3");
    // A bare number did not say it counts panes (operator 22/12).
    expect(container.querySelector(".room-cli-badge > svg + .room-pane-total")?.textContent).toBe("3");
    fireEvent.click(screen.getByRole("button", { name: "Open Room a" }));
    expect(selectRoom).toHaveBeenCalledWith("a", { keepCompactSurfaceOpen: true });
    fireEvent.change(screen.getByRole("searchbox", { name: "Find a room" }), { target: { value: "zzz" } });
    expect(screen.getByText("No rooms match these filters.").getAttribute("role")).toBe("status");
    expect(container.querySelector(".rooms-filter-summary [role=\"status\"]")?.textContent).toBe("0 of 2 rooms");
  });

  it("selects immediately on repeated card presses without measuring the card", async () => {
    const selectRoom = vi.fn(async () => undefined);
    await act(async () => { render(<Panel listsEveryRoom overrides={{ selectRoom }} />); });
    const button = screen.getByRole("button", { name: "Open Other" });
    const card = button.closest<HTMLElement>(".room-item")!;
    const readWidth = vi.fn(() => 200);
    Object.defineProperty(card, "offsetWidth", { get: readWidth });

    fireEvent.click(button);
    expect(selectRoom.mock.calls).toEqual([["b", { keepCompactSurfaceOpen: true }]]);
    expect(readWidth).not.toHaveBeenCalled();
    const first = card.dataset.pressAnimation;
    expect(first).toBeTruthy();
    fireEvent.click(button);
    expect(selectRoom).toHaveBeenCalledTimes(2);
    expect(selectRoom).toHaveBeenLastCalledWith("b", { keepCompactSurfaceOpen: true });
    expect(readWidth).not.toHaveBeenCalled();
    const second = card.dataset.pressAnimation;
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);

    const end = (name: string | undefined) => Object.assign(new Event("animationend", { bubbles: true }), { animationName: name });
    fireEvent(card, end(first));
    fireEvent(button, end(second));
    expect(card.dataset.pressAnimation).toBe(second);
    fireEvent(card, end(second));
    expect(card.dataset.pressAnimation).toBeUndefined();
  });

  it("moves a pane dropped on another room and never targets the active room", () => {
    const movePaneToRoom = vi.fn(async () => undefined);
    const rooms = [room("a", 0), room("b", 1)];
    const { container } = render(<Panel initialRooms={rooms} overrides={{ movePaneToRoom }} />);
    const payload = JSON.stringify({ id: "pane:1", title: "Dana", mode: "TERMINAL", roomId: "a", roomName: "Room a" });
    const dataTransfer = { types: ["text/plain", "application/x-space-pane-context"], dropEffect: "none", getData: (type: string) => type === "application/x-space-pane-context" ? payload : "pane:1" };
    const target = container.querySelector<HTMLElement>('.room-item[data-room-id="b"]')!;
    const active = container.querySelector<HTMLElement>('.room-item[data-room-id="a"]')!;
    expect(fireEvent.dragOver(active, { dataTransfer })).toBe(true);
    expect(fireEvent.dragOver(target, { dataTransfer })).toBe(false);
    expect(target.classList.contains("is-drop-target")).toBe(true);
    fireEvent.drop(target, { dataTransfer });
    expect(movePaneToRoom).toHaveBeenCalledWith("pane:1", "b");
    expect(target.classList.contains("is-drop-target")).toBe(false);
  });

  it("shows no write control in a room shared to view only (MU-007)", () => {
    const shared = room("b", 1, { ownerUserId: "user:other", name: "Other", sharePermission: "VIEW" });
    const { container } = render(<Panel initialRooms={[room("a", 0), shared]} listsEveryRoom presentationRoom={shared} />);
    expect(screen.getByRole("button", { name: "Configure project for Room a" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Configure project for Other" })).toBeNull();
    expect(container.querySelector(".room-pane-composer-slot")).toBeNull();
    cleanup();
    expect(render(<Panel presentationRoom={room("a", 0)} />).container.querySelector(".room-pane-composer-slot")).not.toBeNull();
    const view = { ...shared }, collaborate = { ...shared, sharePermission: "COLLABORATE" as const };
    const actions = ["add-cli", "create", "rename-room", "pane-layout", "sticky-note", "surface-rooms", "theme"].map((id) => ({ id }));
    expect(actions.filter(roomActionFilter(view)).map((action) => action.id)).toEqual(["surface-rooms", "theme"]);
    expect(actions.filter(roomActionFilter(collaborate))).toHaveLength(actions.length);
    const rail = roomRailVisibility({ isVisible: (id: string) => id !== "music" }, view);
    expect(["create", "layout", "sticky", "music", "docks"].filter((id) => rail.isVisible(id))).toEqual(["docks"]);
    // Pane cards keep their buttons in DOM; one rule hides them only while the shell marks a VIEW room.
    const css = readFileSync("src/features/rooms-dock/room-share-view.css", "utf8");
    expect(css.replace(/\/\*[^]*?\*\//g, "").trim()).toBe(".space-shell[data-view-only-room] .pane-card > header :is(.pane-actions, .pane-actions-fixed) {\n  display: none !important;\n}");
  });

  it("expands the project settings of a room", () => {
    const setRoomWorktreeEnabled = vi.fn();
    render(<Panel overrides={{ setRoomWorktreeEnabled }} />);
    fireEvent.click(screen.getByRole("button", { name: "Configure project for Room a" }));
    expect((screen.getByPlaceholderText("e.g. /opt/spaceapp") as HTMLInputElement).value).toBe("/opt/spaceapp");
    expect(screen.getByRole("button", { name: "space" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Collapse Room a" }));
    expect(screen.queryByPlaceholderText("e.g. /opt/spaceapp")).toBeNull();
  });

  it("renames a room from its settings", async () => {
    api.updateRoom.mockReset();
    api.updateRoom.mockImplementation(async (id: string, body: { name: string }) => room(id, 0, { name: body.name }));
    render(<Panel />);
    fireEvent.click(screen.getByRole("button", { name: "Configure project for Room a" }));
    const input = screen.getByRole("textbox", { name: "Name of Room a" }) as HTMLInputElement;
    expect(screen.queryByRole("button", { name: "Save room name" })).toBeNull();
    fireEvent.change(input, { target: { value: "   " } });
    expect((screen.getByRole("button", { name: "Save room name" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: "  My room " } });
    await act(async () => { fireEvent.keyDown(input, { key: "Enter" }); });
    expect(api.updateRoom).toHaveBeenCalledWith("a", { name: "My room" });
    expect(screen.getByRole("textbox", { name: "Name of My room" })).toBeTruthy();
  });

  it("offers to save the project folder only when it changed, and Escape restores it", async () => {
    api.updateRoom.mockReset();
    render(<Panel initialRooms={[room("a", 0, { projectPath: "/opt/spaceapp/projects/a" })]} />);
    fireEvent.click(screen.getByRole("button", { name: "Configure project for Room a" }));
    const input = screen.getByRole("textbox", { name: "Project folder of Room a" }) as HTMLInputElement;
    const save = () => screen.queryByRole("button", { name: "Save project directory" });
    expect(save()).toBeNull();
    await act(async () => { fireEvent.keyDown(input, { key: "Enter" }); });
    expect(api.updateRoom).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "" } });
    expect(save()).not.toBeNull();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("/opt/spaceapp/projects/a");
    expect(save()).toBeNull();
  });

  it("deletes a room from its settings and renders the confirmation at the end of the dock", () => {
    const requestRoomDelete = vi.fn(async () => undefined);
    const { container } = render(<Panel overrides={{ requestRoomDelete, roomDeleteConfirmDialog: <div data-testid="room-delete-confirm" /> }} />);
    expect(screen.queryByRole("button", { name: "Delete Room a" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Configure project for Room a" }));
    expect(screen.getByRole("button", { name: "Add a project preset" }).getAttribute("title")).toBe("Add a project preset");
    fireEvent.click(screen.getByRole("button", { name: "Delete Room a" }));
    expect(requestRoomDelete).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }));
    expect(container.querySelector(".side-surface-room-panel")?.lastElementChild?.getAttribute("data-testid")).toBe("room-delete-confirm");
  });

  it("keeps Agent Proof and CLI Recovery rooms in a collapsed Test rooms group", () => {
    const rooms = [room("a", 0), room("p", 1, { kind: "AGENT_PROOF", name: "Agent Proof 1" }), room("r", 2, { kind: "CLI_RECOVERY", name: "Recovery" })];
    const { container, unmount } = render(<Panel initialRooms={rooms} />);
    const listed = () => Array.from(container.querySelectorAll(".room-item"))
      .filter((item) => !item.closest("[hidden]"))
      .map((item) => item.getAttribute("data-room-id"));
    // Collapsed test rooms stay mounted for proof scripts that select rooms by data-room-id.
    expect(container.querySelector('.room-select[data-room-id="p"]')).toBeTruthy();
    const group = screen.getByRole("button", { name: /Test rooms/ });
    expect(group.getAttribute("aria-expanded")).toBe("false");
    expect(group.textContent).toContain("2");
    expect(listed()).toEqual(["a"]);
    fireEvent.click(group);
    expect(listed()).toEqual(["a", "p", "r"]);
    fireEvent.click(group);
    fireEvent.change(screen.getByRole("searchbox", { name: "Find a room" }), { target: { value: "proof" } });
    expect(listed()).toEqual(["p"]);
    unmount();
    render(<Panel initialRooms={rooms} selectedRoomId="p" />);
    expect(screen.getByRole("button", { name: /Test rooms/ }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("button", { name: "Open Agent Proof 1" }).getAttribute("aria-current")).toBe("true");
  });

  it("deletes every listed test room with one button", () => {
    const requestTestRoomsDelete = vi.fn(async () => undefined);
    const rooms = [room("a", 0), room("p", 1, { kind: "AGENT_PROOF", name: "Agent Proof 1" }), room("r", 2, { kind: "CLI_RECOVERY", name: "Recovery" })];
    render(<Panel initialRooms={rooms} overrides={{ requestTestRoomsDelete }} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete all" }));
    expect(requestTestRoomsDelete).toHaveBeenCalledWith([expect.objectContaining({ id: "p" }), expect.objectContaining({ id: "r" })]);
  });

  it("reports a failed project clear instead of failing silently", async () => {
    const reportError = vi.fn();
    api.updateRoom.mockRejectedValueOnce(new Error("offline"));
    render(<Panel overrides={{ reportError }} initialRooms={[room("a", 0, { projectPath: "/opt/spaceapp/projects/a" })]} />);
    fireEvent.click(screen.getByRole("button", { name: "Configure project for Room a" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Clear project directory" })); });
    expect(reportError).toHaveBeenCalledWith("The project directory could not be cleared: offline");
  });
});

describe("public install folder hint", () => {
  it("names the exact launcher command", async () => {
    const { publicFolderCommand } = await import("../src/features/rooms-dock/PublicFolderHint.js");
    expect(publicFolderCommand("npx --yes run-spaceapp@latest update")).toBe("npx --yes run-spaceapp@latest workspace add <absolute-path-of-your-folder>");
  });
});
