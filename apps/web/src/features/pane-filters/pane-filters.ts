import type { Pane } from "@space/contracts";
import { sideSurfaceMeta } from "../docks/side-surface-meta.js";
import { paneOpener } from "../pane-card/PaneOpenerIcon.js";
import { modeIcons } from "../pane-card/pane-mode-icons.js";
import { CircleStop, ListChecks, Minus, Play, UserCheck } from "../ui-theme/app-icons.js";

const QUIET = "var(--room-muted, #a2a7ad)";
// The creators carry the icon and color of the pane header (PaneOpenerIcon).
export const PANE_FILTER_GROUPS = [
  { title: "Status", filters: [
    { id: "running", label: "Running", Icon: Play, tone: "#3fb950" },
    { id: "stopped", label: "Stopped", Icon: CircleStop, tone: QUIET }
  ] },
  { title: "Created by", filters: [
    { id: "operator", label: "Human", Icon: UserCheck, tone: "#e3b341" },
    { id: "nous", label: "Nous", Icon: sideSurfaceMeta.nous.icon, tone: "#4c9aff" },
    { id: "copilot", label: "Copilot", Icon: modeIcons.ENGINEER_COPILOT, tone: "#e5484d" }
  ] },
  { title: "Plan", filters: [
    { id: "plan", label: "Running a plan", Icon: ListChecks, tone: "#2bb3a3" },
    { id: "no-plan", label: "No plan", Icon: Minus, tone: QUIET }
  ] }
] as const;

export type PaneFilterId = (typeof PANE_FILTER_GROUPS)[number]["filters"][number]["id"];
export type PaneFiltersByRoom = Record<string, PaneFilterId[] | undefined>;
/** Pane ids from the last server read; `planned` is null while no plan filter asked for it. */
export interface PaneSignals { running: string[]; planned: string[] | null }

const FILTER_IDS: readonly PaneFilterId[] = PANE_FILTER_GROUPS.flatMap((group) => group.filters.map((filter) => filter.id));
const OPENER_IDS = PANE_FILTER_GROUPS[1].filters.map((filter) => filter.id);
export const PANE_FILTERS_STORAGE_KEY = "space.paneFilters.v1";

/** Filters of one group widen the choice, groups narrow it. A status or plan not read yet hides nothing. */
export function paneMatchesFilters(pane: Pane, filters: readonly PaneFilterId[], signals: PaneSignals | undefined): boolean {
  const has = (id: PaneFilterId) => filters.includes(id);
  const either = (yes: PaneFilterId, no: PaneFilterId, value: boolean | undefined) => value === undefined || has(yes) === has(no) || has(value ? yes : no);
  const openedBy = paneOpener(pane)?.by;
  return either("running", "stopped", signals?.running.includes(pane.id))
    && either("plan", "no-plan", signals?.planned?.includes(pane.id))
    && (!OPENER_IDS.some(has) || OPENER_IDS.some((id) => id === openedBy && has(id)));
}

/** "open/minimized", e.g. "5/3": the matching panes on screen, then every minimized pane, as on the rail. */
export function paneMatchCount(panes: Pane[], filters: readonly PaneFilterId[], signals: PaneSignals | undefined): string {
  const present = panes.filter((pane) => !pane.isClosed);
  const onScreen = present.filter((pane) => !pane.isMinimized);
  return `${onScreen.filter((pane) => paneMatchesFilters(pane, filters, signals)).length}/${present.length - onScreen.length}`;
}

export function readStoredPaneFilters(): PaneFiltersByRoom {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(PANE_FILTERS_STORAGE_KEY) ?? "{}");
    return Object.fromEntries(Object.entries(stored ?? {}).map(([roomId, ids]) => [roomId, FILTER_IDS.filter((id) => Array.isArray(ids) && ids.includes(id))]));
  } catch {
    return {};
  }
}

export function writeStoredPaneFilters(roomId: string, filters: PaneFilterId[]): void {
  try {
    // Read again first, so another tab's rooms keep theirs; an empty choice leaves no entry.
    window.localStorage.setItem(PANE_FILTERS_STORAGE_KEY, JSON.stringify({ ...readStoredPaneFilters(), [roomId]: filters.length ? filters : undefined }));
  } catch {
    // Storage can be unavailable (private mode, quota); the filter still applies for the session.
  }
}
