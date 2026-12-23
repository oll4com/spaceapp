import type { Pane } from "@space/contracts";
import type { NousPaneWatchRow } from "@space/db";
import type { SpaceStore } from "@space/runtime";
import type { GatewayAdminService } from "../gateway/gateway-service.js";
import { lastPromptAt, operatorWorkHold } from "../queue-operator-grants.js";
import { atEmptyPrompt } from "../room-agent-autopilot.js";
import type { RoomPaneObservation } from "../room-pane-control.js";
import type { BoardPaneInput, PaneBoardSnapshot } from "./pane-board.js";
import { gatewayModelRecovered } from "./gateway-no-accounts.js";

type Snapshot = PaneBoardSnapshot & { prompts?: ReadonlySet<string> | null; executions: Array<{ paneId: string | null }> };
export type AfterWatch = (owner: string, inputs: BoardPaneInput[], rows: ReadonlyMap<string, NousPaneWatchRow>, snapshot: Snapshot) => Promise<void>;
interface Checks {
  store: Pick<SpaceStore, "getActivePaneCliSession" | "getPane" | "planExecutions">;
  admin?: Pick<GatewayAdminService, "listRequestLogs">;
  inspect(pane: Pane): Promise<RoomPaneObservation>;
  queued(owner: string): Promise<Set<string>>;
  latest(owner: string, paneId: string): Promise<{ status: string; at: string } | null>;
  resume(owner: string, pane: Pane, version: number, stop: string, progress: number, stillReady: () => Promise<boolean>): Promise<void>;
  warn(error: unknown): void;
}

// Only the uncovered Azure 429. Native resets, Room Agent API errors and Claude pool holds keep their own recovery paths.
export function watch429(d: Checks): AfterWatch {
  return async (owner, inputs, rows, snapshot) => {
    const admin = d.admin;
    if (!admin || !snapshot.prompts) return;
    for (const input of inputs) try {
      const { room, pane, report, check, plan } = input, id = pane.id;
      const row = rows.get(id);
      if (pane.mode !== "TERMINAL" || pane.isClosed || room.kind === "AGENT_PROOF" || input.state !== "waiting" || !row
        || row.roomId !== room.id || row.parts.state !== "waiting" || !row.changed.includes("state")) continue;
      const detail = snapshot.rooms.find(entry => entry.room.id === room.id)?.sample?.details[id];
      if (!detail?.sessionId || detail.status !== "waiting" || detail.resetsAt || !["Usage limit", "Needs input"].includes(detail.reason ?? "")) continue;
      if (input.notifications.length || input.decisions.length || input.copilotItems.length || snapshot.prompts.has(id)
        || snapshot.executions.some(e => e.paneId === id) || snapshot.tasks?.some(t => t.paneId === id)
        || (check && ["WAITING_OPERATOR", "WAITING_DATE", "BLOCKED", "KEEP_OPEN", "WAITING_OTHER"].includes(check.verdict ?? ""))) continue;
      if (plan && (plan.isCompleted || plan.progressPercentage >= 100 || plan.executionStatus !== "IN_PROGRESS")) continue;
      if ((!plan && !report && !pane.taskMetadata) || (report && !["STARTED", "PROGRESS"].includes(report.status))) continue;
      const session = await d.store.getActivePaneCliSession(id);
      if (session?.sessionId !== detail.sessionId || session.runtimeId !== "cli:codex" || !session.isActive) continue;
      const view = await d.inspect(pane), task = view.tasks.at(-1), stop = view.gatewayStopAt;
      if (!stop || task?.status !== "COMPLETED" || !view.nativeTaskRef || !atEmptyPrompt(view) || view.sessionId !== session.sessionId || !view.effectiveModelId
        || !(Date.parse(task.timing.startedAt ?? "") <= Date.parse(stop) && Date.parse(stop) <= Date.parse(row.changedAt))) continue;
      const latest = async () => (await admin.listRequestLogs({ limit: 1, filter: { q: id } })).data[0];
      const log = await latest();
      if (log?.project !== id || log.requestedAt !== stop || log.provider !== "AZURE_OPENAI" || log.model !== view.effectiveModelId
        || !["http_429", "rate_limit_exceeded"].includes(log.errorCode ?? "")) continue;
      if (!await gatewayModelRecovered(admin, `space-gateway-azure/${log.model}`, stop)) continue;
      await d.resume(owner, pane, row.version, detail.since ?? stop, Date.parse(report?.at ?? ""), async () => {
        const current = await d.store.getPane(id), newest = await d.latest(owner, id);
        if (current.isClosed || current.roomId !== room.id || newest?.at !== report?.at || (await d.queued(owner)).has(id)
          || (await d.store.planExecutions.listActive()).some(e => e.paneId === id) || (await latest())?.id !== log.id) return false;
        const fresh = await d.inspect(current);
        return atEmptyPrompt(fresh) && fresh.sessionId === view.sessionId && fresh.nativeTaskRef === view.nativeTaskRef
          && fresh.tasks.at(-1)?.status === "COMPLETED" && fresh.tasks.at(-1)?.taskId === task.taskId && fresh.gatewayStopAt === stop && fresh.promptFingerprint === view.promptFingerprint
          && fresh.effectiveModelId === log.model && lastPromptAt(id) <= Date.parse(stop) && !operatorWorkHold(id, false, stop);
      });
    } catch (error) { d.warn(error); }
  };
}
