import type { Pane } from "@space/contracts";
import { api } from "../../api.js";
import { dashboardStatus } from "../agents-dashboard/dashboard-model.js";
import { requestOpenPlans, resolveActivePlan } from "../terminal-pane/CliPlansMenu.js";
import { paneMatchCount, type PaneFilterId, type PaneSignals } from "./pane-filters.js";

/** Running as the pane header shows it, a plan as the pane's own plan badge shows it. */
export async function readPaneSignals(roomId: string, withPlans: boolean): Promise<PaneSignals> {
  return (await readRoomPanes(roomId, withPlans)).signals;
}

/** paneMatchCount for a room whose panes this page does not hold. */
export async function countMatchingPanes(roomId: string, filters: readonly PaneFilterId[]): Promise<string> {
  const { panes, signals } = await readRoomPanes(roomId, filters.includes("plan") || filters.includes("no-plan"));
  return paneMatchCount(panes, filters, signals);
}

async function readRoomPanes(roomId: string, withPlans: boolean): Promise<{ panes: Pane[]; signals: PaneSignals }> {
  const [{ data, activity, details }, plans] = await Promise.all([api.dashboardAgents(roomId), withPlans ? requestOpenPlans(false) : null]);
  return { panes: data, signals: {
    // A finished turn whose background shell runs on counts as running, as in the pane header (operator 22/12); BACKGROUND_SHELL_REASON in the API.
    running: data.filter((pane) => (activity?.[pane.id] ?? dashboardStatus(pane)) === "working" || details?.[pane.id]?.reason === "Background shell").map((pane) => pane.id),
    planned: plans && data.filter((pane) => resolveActivePlan(plans, pane)).map((pane) => pane.id)
  } };
}
