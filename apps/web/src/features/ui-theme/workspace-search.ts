import { useEffect, useState } from "react";
import type { Pane, Room } from "@space/contracts";
import { api } from "../../api.js";
import { searchPlans } from "../nous/nous-search.js";
import { modeIcons } from "../pane-card/pane-mode-icons.js";
import { openSettingsSearch } from "../settings/settings-section-request.js";
import { PanelsTopLeft, PanelTopOpen, Settings, type LucideIcon } from "./app-icons.js";

export interface WorkspaceSearchTargets {
  rooms: Room[];
  openRoom: (roomId: string) => void;
  openPane: (pane: Pane) => void;
}
export interface WorkspaceSearchEntry { id: string; title: string; room?: string; icon: LucideIcon; open: () => void }

/** Rooms, their open panes and Settings that match the Workspace search. */
export function useWorkspaceSearch(targets: WorkspaceSearchTargets | undefined, query: string, active: boolean) {
  const [panes, setPanes] = useState<Pane[]>([]);
  const rooms = targets?.rooms;
  useEffect(() => {
    if (!active || !rooms) return;
    let live = true;
    // A room whose panes cannot be read leaves only its own panes out of the results.
    void Promise.all(rooms.map((room) => api.panes(room.id).then((page) => page.data, () => [] as Pane[])))
      .then((lists) => { if (live) setPanes(lists.flat()); });
    return () => { live = false; };
  }, [active, rooms]);
  if (!active || !targets) return [];
  const roomNames = new Map(targets.rooms.map((room) => [room.id, room.name]));
  const text = query.trim();
  const groups: Array<{ id: string; label: string; icon: LucideIcon; entries: WorkspaceSearchEntry[] }> = [
    { id: "rooms", label: "Rooms", icon: PanelTopOpen, entries: searchPlans(targets.rooms.map((room) => ({
      id: room.id, title: room.name, icon: PanelTopOpen, open: () => targets.openRoom(room.id) })), text) },
    { id: "panes", label: "Panes", icon: PanelsTopLeft, entries: searchPlans(panes.filter((pane) => !pane.isClosed).map((pane) => ({
      id: pane.id, title: pane.paneName ?? pane.title, room: roomNames.get(pane.roomId), icon: modeIcons[pane.mode], open: () => targets.openPane(pane) })), text) },
    { id: "settings", label: "Settings", icon: Settings, entries: [{
      id: "settings-search", title: `Search settings for “${text}”`, icon: Settings, open: () => openSettingsSearch(text) }] }
  ];
  return groups.filter((group) => group.entries.length);
}
