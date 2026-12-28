import type { Pane } from "@space/contracts";
import { dashboardStatus } from "../agents-dashboard/dashboard-model.js";
import { readRoomAgents } from "../agents-dashboard/room-agents.js";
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
  const [{ data, activity }, plans] = await Promise.all([readRoomAgents(roomId), withPlans ? requestOpenPlans(false) : null]);
  return { panes: data, signals: {
    running: data.filter((pane) => (activity?.[pane.id] ?? dashboardStatus(pane)) === "working").map((pane) => pane.id),
    planned: plans && data.filter((pane) => resolveActivePlan(plans, pane)).map((pane) => pane.id)
  } };
}
