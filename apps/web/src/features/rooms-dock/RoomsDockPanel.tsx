import { useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { isTestRoom, panesTowardCap, type AuthMe, type Pane, type Room } from "@space/contracts";
import { api } from "../../api.js";
import { cliRuntimePresentation } from "../../cli-runtime-presentation.js";
import type { SpaceRuntime } from "../../runtime/SpaceRuntime.js";
import { classifyRoomWarmPresentation } from "../../warm-room-startup.js";
import { lazyWithPreload } from "../../lazy-with-preload.js";
import { RoomPaneComposer } from "../room-pane-composer/RoomPaneComposer.js";
import { SPACE_PANE_CONTEXT_MIME, readPaneContextDragPayload } from "../pane-drag/pane-drag.js";
import { RecoverableSurface } from "../SurfaceErrorBoundary.js";
import { SpaceToggle } from "../ui-controls/SpaceToggle.js";
import { DockButton, DockChips, DockIconButton, DockSearch } from "../dock-kit/DockKit.js";
import { ArrowUpDown, Bot, ChevronRight, CircleStop, EyeOff, FolderOpen, GitBranch, ListFilter, MoreHorizontal, PanelsTopLeft, Plus, RectangleHorizontal, Save, Terminal, Trash2, type LucideIcon } from "../ui-theme/app-icons.js";
import type { PaneFilterId, PaneFiltersByRoom } from "../pane-filters/pane-filters.js";
import { useRoomMatchCounts } from "../pane-filters/use-room-match-counts.js";
import { modeIcons } from "../pane-card/pane-mode-icons.js";
import { paneModeLabel } from "../pane-float/pane-mode-labels.js";
import { hasOwnProject } from "../pane-visibility/server-modules.js";
import type { AdminUsers } from "./useAdminUsers.js";
import { ensureProjectFolder } from "./room-catalog.js";
import { PublicFolderHint } from "./PublicFolderHint.js";
import { RoomSharing } from "./RoomSharing.js";
import { isViewOnlyRoom } from "./room-share-view.js";
import type { AdminRoomFilterMode, RoomsDock } from "./useRoomsDock.js";
import { SPACE_OPEN_PLAN_PANE_EVENT, type OpenPlanPaneDetail } from "../clipboard-dock/plan-assignee.js";
import "./rooms-dock.css";

const LazyProjectSourcePicker = lazyWithPreload(() => import("../source-control/ProjectSourcePicker.js").then(module => ({ default: module.ProjectSourcePicker })));

import type { RoomEntry } from "./room-entries.js";
export { selectRoomEntries, type RoomEntry } from "./room-entries.js";

export interface RoomsDockPanelProps {
  dock: RoomsDock;
  adminUsers: AdminUsers;
  entries: RoomEntry[];
  isRoomListFiltered: boolean;
  catalog: {
    rooms: Room[];
    setRooms: Dispatch<SetStateAction<Room[]>>;
    selectedRoomId: string | null;
    /** Panes of the active room. */
    panes: Pane[];
    roomRuntimes: Record<string, { panes: Pane[]; bootstrappedPaneIds: string[] }>;
    roomPaneLoadStates: Record<string, "loading" | "loaded" | "error">;
    warmRoomIds: string[];
    warmRoomEnabled: boolean;
    roomPaneCounts: Record<string, number>;
    roomCliRuntimeIds: Record<string, string[]>;
    /** Distinct open pane modes per room, from the cli-activity sample (rooms without live panes). */
    roomPaneModes: Record<string, Pane["mode"][]>;
    paneFiltersByRoom: PaneFiltersByRoom;
    /** paneMatchCount of the active room, from its live panes. */
    activeRoomMatchCount: string | undefined;
  };
  access: {
    auth: AuthMe | null;
    isAdminMode: boolean;
    runtimeKind: SpaceRuntime["kind"] | null;
  };
  actions: {
    createRoom: () => Promise<void>;
    roomCreationPending: boolean;
    selectRoom: (roomId: string, options?: { keepCompactSurfaceOpen?: boolean }) => Promise<void>;
    /** Asks in the app before deleting; running CLI sessions are named in the question. */
    requestRoomDelete: (room: Room) => Promise<void>;
    /** Deletes the listed test rooms behind one confirmation. */
    requestTestRoomsDelete: (rooms: Room[]) => Promise<void>;
    deletePendingRoomId: string | null;
    setSelectedPaneId: (paneId: string | null) => void;
    addFilesPane: (count?: number, targetRoomId?: string) => Promise<void>;
    addRootAdminPane: (targetRoomId?: string) => Promise<void>;
    isRoomWorktreeEnabled: (roomId: string) => boolean;
    setRoomWorktreeEnabled: (roomId: string, enabled: boolean) => void;
    projectPresets: { label: string; path: string }[];
    reportError: (message: string) => void;
    /** The delete confirmation, rendered at the end of the dock. */
    roomDeleteConfirmDialog: ReactNode;
    /** A pane (header or minimized chip) dropped on a room moves there; its running CLI keeps running. */
    movePaneToRoom: (paneId: string, roomId: string) => Promise<void>;
  };
  composer: {
    preparingRoomId: string | null;
    /** Panes of the room on screen (the outgoing room while the next one prepares). */
    presentationPanes: Pane[];
    presentationRoom: Room | null;
    addRoomPanes: Parameters<typeof RoomPaneComposer>[0]["onApply"];
    openSettingsSurface: () => void;
  };
}

const adminRoomFilterOptions: { id: AdminRoomFilterMode; label: string }[] = [
  { id: "mine", label: "My rooms" },
  { id: "all", label: "All accounts" },
  { id: "user", label: "Selected account" }
];
const ATTENTION_FIRST_KEY = "space.roomsDock.attentionFirst";
const STOPPED_ONLY_KEY = "space.roomsDock.stoppedOnly";
const STOPPED_HUMAN: PaneFilterId[] = ["stopped", "operator"];
// The project folder rooms get when none is chosen; the row names only another one.
const DEFAULT_PROJECT_PATH = "/opt/spaceapp";
// The row stays one line in the dock's width; the rest is "+N" with their names on hover (operator ask 14/11).
const MAX_ROOM_TYPE_ICONS = 6;

export type RoomPaneTypeIcon = { key: string; label: string } & ({ iconSrc: string; brand: string } | { Icon: LucideIcon });

/** One icon per pane type open in a room: running CLIs by runtime, then every other pane mode, each once. */
export function roomPaneTypeIcons(cliRuntimeIds: string[], paneModes: Pane["mode"][]): RoomPaneTypeIcon[] {
  return [
    ...[...new Set(cliRuntimeIds)].flatMap((runtimeId): RoomPaneTypeIcon[] => {
      const presentation = cliRuntimePresentation(runtimeId);
      return presentation ? [{ key: presentation.id, label: presentation.shortLabel, iconSrc: presentation.iconSrc, brand: presentation.brand }] : [];
    }),
    // TERMINAL panes are shown by their running CLI above.
    ...[...new Set(paneModes)].filter((mode) => mode !== "TERMINAL").map((mode) => ({ key: mode, label: paneModeLabel(mode), Icon: modeIcons[mode] }))
  ];
}

/** An on/off choice of the dock, kept in this browser. */
function useStoredToggle(key: string): [boolean, () => void] {
  const [on, setOn] = useState(() => { try { return window.localStorage.getItem(key) === "1"; } catch { return false; } });
  return [on, () => {
    setOn(!on);
    try { window.localStorage.setItem(key, on ? "0" : "1"); } catch { /* the choice then lasts this visit */ }
  }];
}

/** The Rooms dock: room list with filters, per-room project settings and the pane composer. */
export function RoomsDockPanel({ dock, adminUsers, entries, isRoomListFiltered, catalog, access, actions, composer }: RoomsDockPanelProps) {
  const {
    roomSearch, setRoomSearch, adminRoomFilterMode, setAdminRoomFilterMode, adminSelectedUserId, setAdminSelectedUserId,
    dockExpandedRoomId, setDockExpandedRoomId, dockProjectPathDrafts,
    setDockProjectPathDrafts, dockProjectSavingRoomId, setDockProjectSavingRoomId, isAddingPresetRoomId, setIsAddingPresetRoomId,
    newPresetDraft, setNewPresetDraft, projectPickerRoom, setProjectPickerRoom, roomProjectSources, assignPickedProjectToRoom,
    handleAddNewPreset, saveDockProject, roomReorderPending, draggedRoomId, dragOverRoomId, handleRoomPointerDown,
    testRoomsOpen, setTestRoomsOpen
  } = dock;
  const { adminUsersList, adminUsersListWithLiveCounts, userEmailById } = adminUsers;
  const { rooms, setRooms, selectedRoomId, panes, roomRuntimes, roomPaneLoadStates, warmRoomIds, warmRoomEnabled, roomPaneCounts, roomCliRuntimeIds, roomPaneModes, paneFiltersByRoom, activeRoomMatchCount } = catalog;
  const { auth, isAdminMode, runtimeKind } = access;
  const {
    createRoom, roomCreationPending, selectRoom, requestRoomDelete, requestTestRoomsDelete, deletePendingRoomId, setSelectedPaneId, addFilesPane, addRootAdminPane,
    isRoomWorktreeEnabled, setRoomWorktreeEnabled, projectPresets, reportError: setError, roomDeleteConfirmDialog, movePaneToRoom
  } = actions;
  const matchCounts = useRoomMatchCounts(entries.map(({ room }) => room.id), paneFiltersByRoom, selectedRoomId, activeRoomMatchCount);
  const [paneDropRoomId, setPaneDropRoomId] = useState<string | null>(null);
  const [attentionFirst, toggleAttentionFirst] = useStoredToggle(ATTENTION_FIRST_KEY);
  const [stoppedOnly, toggleStoppedOnly] = useStoredToggle(STOPPED_ONLY_KEY);
  const stoppedCounts = useRoomMatchCounts(entries.map(({ room }) => room.id), stoppedOnly ? Object.fromEntries(entries.map(({ room }) => [room.id, STOPPED_HUMAN])) : {}, null, undefined);
  // Drag reorder writes the stored order, so it works only on the list in that order.
  const reorderLocked = isRoomListFiltered || attentionFirst || stoppedOnly;
  const [roomNameDrafts, setRoomNameDrafts] = useState<Record<string, string>>({});
  const [roomNameSavingId, setRoomNameSavingId] = useState<string | null>(null);

  const saveRoomName = async (room: Room) => {
    const name = roomNameDrafts[room.id]?.trim();
    if (roomNameSavingId || name === undefined || name === room.name) return;
    if (!name) {
      setError("Room name is required.");
      return;
    }
    setRoomNameSavingId(room.id);
    try {
      const updated = await api.updateRoom(room.id, { name });
      setRooms((current) => current.map((r) => (r.id === room.id ? updated : r)));
      setRoomNameDrafts(({ [room.id]: _saved, ...rest }) => rest);
    } catch (err) {
      setError(err instanceof Error ? `The room could not be renamed: ${err.message}` : "The room could not be renamed.");
    } finally {
      setRoomNameSavingId(null);
    }
  };
  const { preparingRoomId, presentationPanes, presentationRoom, addRoomPanes, openSettingsSurface } = composer;
  // A room not read yet stays hidden, so the list never shows every room and then shrinks; one whose read failed is listed.
  const filteredRoomEntries = stoppedOnly ? entries.filter(({ room }) => (stoppedCounts[room.id] ?? "0").split("/")[0] !== "0") : entries;
  const checkingRooms = stoppedOnly && entries.some(({ room }) => stoppedCounts[room.id] === undefined);
  const attentionRank = ({ activity }: RoomEntry) => activity.urgent ? 0 : activity.attention ? 1 : 2;
  const workspaceEntries = filteredRoomEntries.filter(({ room }) => !isTestRoom(room)).sort((a, b) => attentionFirst ? attentionRank(a) - attentionRank(b) : 0);
  const testEntries = filteredRoomEntries.filter(({ room }) => isTestRoom(room));
  // The group opens itself for a search and for an active test room, so a match is never hidden.
  const testRoomsShown = testRoomsOpen || Boolean(roomSearch.trim()) || testEntries.some(({ room }) => room.id === selectedRoomId);

  const toggleRoomSettings = (room: Room) => {
    setDockExpandedRoomId(current => current === room.id ? null : room.id);
    if (!dockProjectPathDrafts[room.id]) {
      setDockProjectPathDrafts(prev => ({ ...prev, [room.id]: room.projectPath || "/opt/spaceapp" }));
    }
  };

  const renderRoom = ({ room, activity }: RoomEntry) => {
    const isExpanded = dockExpandedRoomId === room.id;
    // "Warm" must mean truly ready: pane data loaded AND every visible
    // terminal pane bootstrapped (socket attached). Rooms whose data is
    // loaded but whose terminals are still attaching show "Warming".
    // User-approved 2026-08-14 (dock showed warm before it was true).
    const roomTerminalsBootstrapped = (roomId: string): boolean => {
      const runtime = roomRuntimes[roomId];
      if (!runtime) return false;
      const terminals = runtime.panes.filter(
        (pane) => pane.mode === "TERMINAL" && !pane.isMinimized
      );
      if (terminals.length === 0) return true;
      const bootstrapped = new Set(runtime.bootstrappedPaneIds ?? []);
      return terminals.every((pane) => bootstrapped.has(pane.id));
    };
    const warmPresentation = classifyRoomWarmPresentation({
      roomId: room.id,
      activeRoomId: selectedRoomId,
      warmRoomIds,
      hydratingRoomIds: new Set(
        Object.entries(roomPaneLoadStates)
          .filter(([roomId, state]) => (
            state === "loading" ||
            (state === "loaded" && !roomTerminalsBootstrapped(roomId))
          ))
          .map(([roomId]) => roomId)
      ),
      loadedRoomIds: new Set(
        Object.entries(roomPaneLoadStates)
          .filter(([roomId, state]) => (
            state === "loaded" && roomTerminalsBootstrapped(roomId)
          ))
          .map(([roomId]) => roomId)
      )
    });
    const livePanes = room.id === selectedRoomId ? panes : roomRuntimes[room.id]?.panes;
    const roomTypeIcons = roomPaneTypeIcons(roomCliRuntimeIds[room.id] ?? [], livePanes ? livePanes.filter((pane) => !pane.isClosed).map((pane) => pane.mode) : roomPaneModes[room.id] ?? []);
    const effectivePath = room.projectPath || DEFAULT_PROJECT_PATH;
    const folderName = effectivePath.split(/[\\/]/).filter(Boolean).pop() || effectivePath;
    const isActive = room.id === selectedRoomId;
    const matchCount = (paneFiltersByRoom[room.id]?.length && matchCounts[room.id]) || undefined;
    const [openCount, minimizedCount] = matchCount?.split("/") ?? [];
    const pathDraft = dockProjectPathDrafts[room.id] ?? effectivePath;
    const isPathChanged = pathDraft.trim() !== effectivePath && pathDraft.trim() !== (room.projectPath ?? "");
    return (
      <div
        key={room.id}
        className={[
          "room-item",
          isActive ? "selected" : "",
          isExpanded ? "is-expanded" : "",
          activity.attention ? "has-attention" : "",
          activity.urgent ? "is-urgent" : "",
          draggedRoomId === room.id ? "is-dragging" : "",
          (dragOverRoomId === room.id && draggedRoomId !== room.id) || paneDropRoomId === room.id ? "is-drop-target" : ""
        ].filter(Boolean).join(" ")}
        data-room-id={room.id}
        data-warm-presentation={warmRoomEnabled ? warmPresentation : undefined}
        title={reorderLocked ? room.name : room.sharePermission ? `Drag to reorder ${room.name}` : `Drag to reorder ${room.name}, or onto the trash to delete it`}
        onPointerDown={(event) => { if (!reorderLocked) handleRoomPointerDown(event, room.id, room.sharePermission ? undefined : () => void requestRoomDelete(room)); }}
        onContextMenu={(event) => event.preventDefault()}
        onDragOver={(event) => {
          // Panes are dragged from the active room, so it is never a target.
          if (isActive || !event.dataTransfer.types.includes(SPACE_PANE_CONTEXT_MIME)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          setPaneDropRoomId(room.id);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setPaneDropRoomId((current) => current === room.id ? null : current);
        }}
        onDrop={(event) => {
          setPaneDropRoomId(null);
          const payload = readPaneContextDragPayload(event.dataTransfer);
          if (!payload || payload.roomId === room.id) return;
          event.preventDefault();
          void movePaneToRoom(payload.id, room.id).catch((err: unknown) => setError(err instanceof Error ? err.message : "Pane move failed"));
        }}
        onAnimationEnd={(event) => {
          if (event.target === event.currentTarget && event.animationName === event.currentTarget.dataset.pressAnimation) {
            delete event.currentTarget.dataset.pressAnimation;
          }
        }}
      >
        <div className="room-item-row">
          {activity.attention ? (
            <button
              type="button"
              className="room-status-slot"
              title={`${activity.reasons.join("\n")}\n\nClick to open ${activity.paneId ? "the pane" : "the room"}`}
              aria-label={`${room.name} needs attention: ${activity.reasons.join("; ")}. Open ${activity.paneId ? "the pane" : "the room"}`}
              disabled={deletePendingRoomId === room.id || roomReorderPending}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => {
                if (!activity.paneId) return void selectRoom(room.id, { keepCompactSurfaceOpen: true });
                const detail: OpenPlanPaneDetail = { roomId: room.id, paneId: activity.paneId };
                window.dispatchEvent(new CustomEvent<OpenPlanPaneDetail>(SPACE_OPEN_PLAN_PANE_EVENT, { detail }));
              }}
            >
              <span className="room-status-dot" aria-hidden="true" />
            </button>
          ) : <span className="room-status-slot" aria-hidden="true"><span className="room-status-dot" /></span>}
          <button
            className="room-select"
            data-room-id={room.id}
            onClick={(event) => {
              void selectRoom(room.id, { keepCompactSurfaceOpen: true });
              const item = event.currentTarget.closest<HTMLElement>(".room-item");
              if (item) {
                // A different animation name replays a rapid press without forcing layout.
                item.dataset.pressAnimation = item.dataset.pressAnimation === "room-card-press-pop" ? "room-card-press-pop-repeat" : "room-card-press-pop";
              }
            }}
            disabled={deletePendingRoomId === room.id || roomReorderPending}
            aria-label={`Open ${room.name}`}
            aria-current={isActive ? "true" : undefined}
          >
            <span className="room-select-text">
              <span className="room-name">{room.name}</span>
              {activity.attention ? <span className="sr-only">Needs attention</span> : null}
              <span className="room-meta">
                {room.nousExcluded ? <span className="room-flag" title="Nous off: Nous does not read or act in this room"><EyeOff aria-hidden="true" /></span> : null}
                {room.copilotsOnly ? <span className="room-flag" title="Copilots only: Nous opens only copilot panes in this room"><Bot aria-hidden="true" /></span> : null}
                {effectivePath === DEFAULT_PROJECT_PATH || !hasOwnProject(effectivePath) ? null : <span className="room-folder" title={`Project: ${effectivePath}`}>{folderName}</span>}
                {roomTypeIcons.length ? (
                  <span
                    className="room-cli-runtime-icons"
                    aria-label={`Open pane types: ${roomTypeIcons.map((icon) => icon.label).join(", ")}`}
                  >
                    {roomTypeIcons.slice(0, MAX_ROOM_TYPE_ICONS).map((icon) => "iconSrc" in icon ? (
                      <img
                        key={icon.key}
                        className="room-cli-runtime-icon"
                        src={icon.iconSrc}
                        alt=""
                        aria-hidden="true"
                        title={icon.label}
                        data-terminal-runtime-brand={icon.brand}
                        draggable={false}
                      />
                    ) : (
                      <span key={icon.key} className="room-pane-type-icon" title={icon.label} data-pane-mode={icon.key} aria-hidden="true">
                        <icon.Icon />
                      </span>
                    ))}
                    {roomTypeIcons.length > MAX_ROOM_TYPE_ICONS ? (
                      <span className="room-cli-runtime-more" aria-hidden="true" title={roomTypeIcons.slice(MAX_ROOM_TYPE_ICONS).map((icon) => icon.label).join(", ")}>+{roomTypeIcons.length - MAX_ROOM_TYPE_ICONS}</span>
                    ) : null}
                  </span>
                ) : null}
                {isAdminMode && adminRoomFilterMode !== "mine" ? (
                  <span
                    className={`room-owner-badge${room.ownerUserId === auth?.user?.id ? " is-mine" : ""}`}
                    title={`Owner: ${room.ownerUserId ? userEmailById.get(room.ownerUserId) ?? room.ownerUserId : "System"}`}
                  >
                    {room.ownerUserId === auth?.user?.id
                      ? "You"
                      : (room.ownerUserId ? userEmailById.get(room.ownerUserId) ?? room.ownerUserId : "System")}
                  </span>
                ) : null}
              </span>
            </span>
            <span
              className={`room-cli-badge${matchCount === undefined ? "" : " is-filtered"}`}
              title={matchCount === undefined ? "Panes in this room" : "Open panes that match this room's filters / minimized panes / all its panes"}
            >
              {matchCount === undefined ? null : <ListFilter aria-hidden="true" />}
              <span className="sr-only">Panes </span>
              {matchCount === undefined ? null : <>
                <strong>{openCount}</strong><span className="sr-only">/</span>
                <RectangleHorizontal aria-hidden="true" />
                <span className="room-pane-minimized">{minimizedCount}</span><span className="sr-only">/</span>
              </>}
              <PanelsTopLeft aria-hidden="true" />
              <span className="room-pane-total">{roomPaneCounts[room.id] ?? (isActive && roomPaneLoadStates[room.id] === "loaded"
                ? panes.filter((pane) => !pane.isClosed).length
                : roomRuntimes[room.id]?.panes.filter((pane) => !pane.isClosed).length ?? "—")}</span>
            </span>
          </button>
          {room.sharePermission ? null : <button
            type="button"
            className="room-dock-expand-btn"
            aria-expanded={isExpanded}
            title={isExpanded ? "Close room settings" : "Room settings: name, project folder, worktrees, delete"}
            aria-label={isExpanded ? `Collapse ${room.name}` : `Configure project for ${room.name}`}
            onClick={(e) => {
              e.stopPropagation();
              toggleRoomSettings(room);
            }}
          >
            <MoreHorizontal aria-hidden="true" />
          </button>}
        </div>
        {isExpanded && (
          <div className="room-dock-expansion" onClick={(e) => e.stopPropagation()}>
            <div className="room-dock-field-header">
              <span className="room-dock-field-title">Room name</span>
            </div>
            <div className="room-dock-input-row">
              <input
                type="text"
                className="room-dock-project-input dock-kit-field"
                aria-label={`Name of ${room.name}`}
                value={roomNameDrafts[room.id] ?? room.name}
                disabled={roomNameSavingId === room.id}
                onChange={(e) => {
                  const val = e.target.value;
                  setRoomNameDrafts((prev) => ({ ...prev, [room.id]: val }));
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void saveRoomName(room);
                  } else if (e.key === "Escape") {
                    setRoomNameDrafts(({ [room.id]: _discarded, ...rest }) => rest);
                  }
                }}
              />
              {(roomNameDrafts[room.id] ?? room.name) === room.name ? null : <DockIconButton
                tone="primary"
                icon={Save}
                disabled={roomNameSavingId === room.id || !roomNameDrafts[room.id]?.trim() || roomNameDrafts[room.id]?.trim() === room.name}
                label="Save room name"
                onClick={() => void saveRoomName(room)}
              />}
            </div>
            <div className="room-dock-field-header">
              <span className="room-dock-field-title">Project folder</span>
              {runtimeKind === "live" && auth?.isAuthenticated ? (
                <DockButton
                  tone="ghost"
                  className="room-dock-choose-project-btn"
                  disabled={dockProjectSavingRoomId === room.id}
                  title="Choose a new project, local folder, Git URL or repository"
                  aria-label={`Choose project for ${room.name}`}
                  onClick={() => setProjectPickerRoom({ id: room.id, name: room.name })}
                >
                  Browse
                </DockButton>
              ) : null}
              {room.projectPath ? (
                <DockButton
                  tone="ghost"
                  className="room-dock-clear-btn"
                  disabled={dockProjectSavingRoomId === room.id}
                  title="Clear project directory"
                  aria-label="Clear project directory"
                  onClick={async () => {
                    setDockProjectSavingRoomId(room.id);
                    try {
                      const updated = await api.updateRoom(room.id, { name: room.name, projectPath: null });
                      setRooms((current) => current.map((r) => (r.id === room.id ? updated : r)));
                      setDockProjectPathDrafts((prev) => ({ ...prev, [room.id]: "" }));
                    } catch (err) {
                      setError(err instanceof Error ? `The project directory could not be cleared: ${err.message}` : "The project directory could not be cleared.");
                    } finally {
                      setDockProjectSavingRoomId(null);
                    }
                  }}
                >
                  Clear
                </DockButton>
              ) : null}
            </div>
            <div className="room-dock-input-row">
              <input
                type="text"
                className="room-dock-project-input dock-kit-field"
                aria-label={`Project folder of ${room.name}`}
                placeholder="e.g. /opt/spaceapp"
                value={pathDraft}
                disabled={dockProjectSavingRoomId === room.id}
                onChange={(e) => {
                  const val = e.target.value;
                  setDockProjectPathDrafts((prev) => ({ ...prev, [room.id]: val }));
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (isPathChanged) void saveDockProject(room.id);
                  } else if (e.key === "Escape") {
                    setDockProjectPathDrafts((prev) => ({ ...prev, [room.id]: effectivePath }));
                  }
                }}
              />
              {isPathChanged ? <DockIconButton
                tone="primary"
                icon={Save}
                disabled={dockProjectSavingRoomId === room.id}
                label="Save project directory"
                onClick={() => void saveDockProject(room.id)}
              /> : null}
            </div>
            <PublicFolderHint />
            {roomProjectSources[room.id] && room.projectPath ? (
              <p className="room-dock-project-source" title={room.projectPath}>Source: {roomProjectSources[room.id]}</p>
            ) : null}
            <div className="room-dock-presets-row" role="group" aria-label="Project presets">
              {projectPresets.map((preset) => {
                const isActivePreset = pathDraft === preset.path || (preset.label === "lumora" && pathDraft === "/srv/lumora");
                return (
                  <button
                    key={preset.label}
                    type="button"
                    className={`room-dock-preset-chip${isActivePreset ? " active" : ""}`}
                    aria-pressed={isActivePreset}
                    title={preset.path}
                    onClick={async () => {
                      setDockProjectPathDrafts((prev) => ({ ...prev, [room.id]: preset.path }));
                      await ensureProjectFolder(preset.path);
                      try {
                        const updated = await api.updateRoom(room.id, { name: room.name, projectPath: preset.path });
                        setRooms((current) => current.map((r) => (r.id === room.id ? updated : r)));
                      } catch (err) {
                        setError(err instanceof Error ? `The project preset could not be saved: ${err.message}` : "The project preset could not be saved.");
                      }
                    }}
                  >
                    {preset.label}
                  </button>
                );
              })}
              <button
                type="button"
                className="room-dock-preset-chip room-dock-preset-add-btn"
                title="Add a project preset"
                aria-label="Add a project preset"
                onClick={() => {
                  setIsAddingPresetRoomId(isAddingPresetRoomId === room.id ? null : room.id);
                  setNewPresetDraft("");
                }}
              >
                <Plus aria-hidden="true" /> New
              </button>
            </div>
            {isAddingPresetRoomId === room.id ? (
              <div className="room-dock-new-preset-box">
                <input
                  type="text"
                  className="room-dock-new-preset-input dock-kit-field"
                  aria-label="New preset name"
                  placeholder="preset name (e.g. space3)"
                  value={newPresetDraft}
                  onChange={(e) => {
                    const cleaned = e.target.value.replace(/[^a-zA-Z0-9_-]/g, "");
                    setNewPresetDraft(cleaned);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleAddNewPreset(room.id);
                    } else if (e.key === "Escape") {
                      setIsAddingPresetRoomId(null);
                      setNewPresetDraft("");
                    }
                  }}
                  autoFocus
                />
                <DockButton
                  tone="primary"
                  className="room-dock-new-preset-confirm-btn"
                  disabled={!newPresetDraft.trim()}
                  onClick={() => void handleAddNewPreset(room.id)}
                >
                  Add & Create
                </DockButton>
                <DockButton
                  tone="ghost"
                  className="room-dock-new-preset-cancel-btn"
                  onClick={() => {
                    setIsAddingPresetRoomId(null);
                    setNewPresetDraft("");
                  }}
                >
                  Cancel
                </DockButton>
              </div>
            ) : null}
            <div className="room-dock-toggles">
              <SpaceToggle
                compact
                label={<span className="room-dock-worktree-label"><GitBranch aria-hidden="true" /> Isolated Git worktrees</span>}
                detail="New CLI panes in this room each get their own Git branch."
                checked={isRoomWorktreeEnabled(room.id)}
                onChange={(enabled) => setRoomWorktreeEnabled(room.id, enabled)}
              />
              <SpaceToggle
                compact
                label={<span className="room-dock-worktree-label"><EyeOff aria-hidden="true" /> Keep Nous out</span>}
                detail="Nous does not read, watch or act in this room."
                checked={Boolean(room.nousExcluded)}
                onChange={async (enabled) => {
                  try {
                    const updated = await api.updateRoom(room.id, { name: room.name, nousExcluded: enabled });
                    setRooms((current) => current.map((r) => (r.id === room.id ? updated : r)));
                  } catch (err) {
                    setError(err instanceof Error ? `The Nous setting could not be saved: ${err.message}` : "The Nous setting could not be saved.");
                  }
                }}
              />
              <SpaceToggle
                compact
                label={<span className="room-dock-worktree-label"><Bot aria-hidden="true" /> Copilots only</span>}
                detail="Nous opens only copilot panes in this room, so copilots stay apart."
                checked={Boolean(room.copilotsOnly)}
                onChange={async (enabled) => {
                  try {
                    const updated = await api.updateRoom(room.id, { name: room.name, copilotsOnly: enabled });
                    setRooms((current) => current.map((r) => (r.id === room.id ? updated : r)));
                  } catch (err) {
                    setError(err instanceof Error ? `The copilots setting could not be saved: ${err.message}` : "The copilots setting could not be saved.");
                  }
                }}
              />
            </div>
            <RoomSharing roomId={room.id} />
            <div className="room-dock-actions-row">
              <DockButton
                icon={FolderOpen}
                className="room-dock-action-btn"
                title="Open files"
                aria-label="Open files"
                onClick={async () => {
                  await selectRoom(room.id);
                  const effective = room.projectPath || dockProjectPathDrafts[room.id];
                  if (effective) {
                    await ensureProjectFolder(effective);
                  }
                  const existingFiles = (room.id === selectedRoomId ? panes : roomRuntimes[room.id]?.panes ?? []).find((p) => !p.isClosed && p.mode === "FILES");
                  if (existingFiles) {
                    setSelectedPaneId(existingFiles.id);
                    if (effective) {
                      window.dispatchEvent(new CustomEvent("space:files:navigate", { detail: { path: effective } }));
                    }
                  } else {
                    await addFilesPane(1, room.id);
                  }
                }}
              >
                Files
              </DockButton>
              <DockButton
                icon={Terminal}
                className="room-dock-action-btn"
                title="Open terminal"
                aria-label="Open terminal"
                onClick={async () => {
                  await selectRoom(room.id);
                  const effective = room.projectPath || dockProjectPathDrafts[room.id];
                  if (effective) {
                    await ensureProjectFolder(effective);
                  }
                  await addRootAdminPane(room.id);
                }}
              >
                Terminal
              </DockButton>
              <DockIconButton
                tone="danger"
                icon={Trash2}
                onClick={() => void requestRoomDelete(room)}
                disabled={deletePendingRoomId === room.id || roomReorderPending}
                label={`Delete ${room.name}`}
              />
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="side-surface-panel side-surface-room-panel">
      <div className="rooms-controls">
        <div className="rooms-toolbar">
          <DockSearch className="rooms-search" name="room-search" label="Find a room" placeholder="Find a room…" value={roomSearch} onChange={setRoomSearch} />
          <DockIconButton
            icon={ArrowUpDown}
            className="rooms-attention-first"
            aria-pressed={attentionFirst}
            label="Rooms that need you first"
            title={attentionFirst ? "Rooms that need you are first (drag reorder is off). Click for your own order." : "Put rooms that need you first"}
            onClick={toggleAttentionFirst}
          />
          <DockIconButton
            icon={CircleStop}
            aria-pressed={stoppedOnly}
            label="Only rooms with a stopped human pane"
            title={stoppedOnly ? "Only rooms with a stopped pane you opened are listed (drag reorder is off). Click for all rooms." : "Hide rooms without a stopped pane you opened"}
            onClick={toggleStoppedOnly}
          />
          <DockButton
            tone="primary"
            icon={Plus}
            className="rooms-new"
            onClick={() => void createRoom()}
            disabled={roomCreationPending}
            busy={roomCreationPending}
            title="Create empty room"
          >
            New room
          </DockButton>
        </div>
        {isAdminMode ? (
          <div className="rooms-admin-account-filter">
            <DockChips
              className="rooms-filter"
              label="Filter rooms by account"
              options={adminRoomFilterOptions}
              value={adminRoomFilterMode}
              onChange={(mode) => {
                setAdminRoomFilterMode(mode);
                if (mode === "user" && !adminSelectedUserId && adminUsersList.length > 0) {
                  const otherUser = adminUsersList.find((u) => u.id !== auth?.user?.id) ?? adminUsersList[0];
                  if (otherUser) setAdminSelectedUserId(otherUser.id);
                }
              }}
            />
            {adminRoomFilterMode === "user" ? (
              <select
                className="rooms-account-select dock-kit-select"
                aria-label="Select account to view rooms"
                value={adminSelectedUserId}
                onChange={(e) => setAdminSelectedUserId(e.target.value)}
              >
                <option value="" disabled>Choose account…</option>
                {adminUsersListWithLiveCounts.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.email || u.id} ({u.role}) — {u.roomCount ?? 0} {u.roomCount === 1 ? "room" : "rooms"}
                  </option>
                ))}
              </select>
            ) : null}
          </div>
        ) : null}
        {isRoomListFiltered ? <div className="rooms-filter-summary"><span role="status">{filteredRoomEntries.length} of {rooms.length} rooms</span>
          <button type="button" onClick={() => { setRoomSearch(""); if (isAdminMode) setAdminRoomFilterMode("mine"); }}>Clear filters</button></div> : null}
      </div>
      <div className={`room-list${draggedRoomId ? " is-room-dragging" : ""}`}>
        {filteredRoomEntries.length === 0 ? <p className="rooms-empty" role="status">{rooms.length === 0 ? "Create a room to get started." : checkingRooms ? "Checking…" : "No rooms match these filters."}</p> : null}
        {workspaceEntries.map(renderRoom)}
        {testEntries.length ? (
          <div className="room-group">
            <div className="room-group-header">
              <button
                type="button"
                className="room-group-toggle"
                aria-expanded={testRoomsShown}
                title="Agent Proof and CLI Recovery rooms"
                onClick={() => setTestRoomsOpen(!testRoomsShown)}
              >
                <ChevronRight aria-hidden="true" />
                <span>Test rooms</span>
                <span className="room-group-count">{testEntries.length}</span>
              </button>
              <DockButton
                tone="ghost"
                icon={Trash2}
                className="room-group-delete"
                onClick={() => void requestTestRoomsDelete(testEntries.map(({ room }) => room))}
                disabled={Boolean(deletePendingRoomId) || roomReorderPending}
                title={`Delete all ${testEntries.length} test rooms`}
              >
                Delete all
              </DockButton>
            </div>
            {/* Collapsed rooms stay mounted: proof scripts select them by data-room-id. */}
            <div className="room-group-items" hidden={!testRoomsShown}>
              {testEntries.map(renderRoom)}
            </div>
          </div>
        ) : null}
        {draggedRoomId && !rooms.find((room) => room.id === draggedRoomId)?.sharePermission ? (
          <div className="room-delete-zone" data-room-delete-zone="" role="note">
            <Trash2 aria-hidden="true" />
            <span>Drop here to delete the room</span>
          </div>
        ) : null}
      </div>
      {projectPickerRoom ? (
        <RecoverableSurface fallback={null}>
          <LazyProjectSourcePicker
            context={{ kind: "room", roomId: projectPickerRoom.id, roomName: projectPickerRoom.name }}
            isAdmin={auth?.user?.role === "ADMIN" || auth?.user?.role === "OPERATOR"}
            defaultParent="/opt/spaceapp/projects"
            onOpened={(result) => assignPickedProjectToRoom(projectPickerRoom.id, result)}
            onClose={() => setProjectPickerRoom(null)}
          />
        </RecoverableSurface>
      ) : null}
      {isViewOnlyRoom(presentationRoom) ? null : <div className="room-pane-composer-slot" inert={preparingRoomId ? true : undefined}>
        <RoomPaneComposer
          activePaneCount={panesTowardCap(presentationPanes)}
          onApply={addRoomPanes}
          onOpenSettings={openSettingsSurface}
          room={presentationRoom}
          isWorktreeEnabled={presentationRoom ? isRoomWorktreeEnabled(presentationRoom.id) : false}
          defaultCollapsed={true}
        />
      </div>}
      {roomDeleteConfirmDialog}
    </div>
  );
}
