import { needsYou, type NotificationListQuery, type SpaceNotification } from "@space/contracts";
import type { FastifyInstance } from "fastify";
import { createAntigravityModelsRefresh } from "../gateway/antigravity-models-refresh.js";
import { createProviderRecoveryWatch, recoveryEvidence } from "../gateway/provider-recovery-watch.js";
import type { ControlRepository, GatewayRepository } from "@space/db";
import type { SpaceStore } from "@space/runtime";
import type { GatewayAdminService } from "../gateway/gateway-service.js";
import type { createRoomCliControl } from "../room-cli-control.js";
import type { RoomPaneController } from "../room-pane-control.js";
import { queuedPromptsReader } from "./busy-pane-guard.js";
import { allNotifications } from "./pane-notices.js";
import { createRecoverySignal } from "./provider-recovery-signal.js";
import { createProviderRecovery } from "./provider-recovery.js";
import type { NousWiring } from "./wiring.js";

export function wireProviderRecovery(d: { app: FastifyInstance; watch: boolean; repository(): GatewayRepository; store: SpaceStore; records: ControlRepository; gateway?: GatewayAdminService | null; refreshAntigravityModels(): Promise<unknown>; nous: { current: NousWiring | null };
  notifications: { list(owner: string, query: NotificationListQuery): Promise<SpaceNotification[]> }; controller: Pick<RoomPaneController, "inspect">;
  command: ReturnType<typeof createRoomCliControl>["commandRoomCli"]; log(event: string, detail: Record<string, unknown>): void }) {
  const signal = createRecoverySignal(d.records, async (owner, room, event, pool) => { await d.nous.current?.providerRecovered(owner, room, event, pool); });
  if (d.watch && d.gateway) {
    const antigravityModels = createAntigravityModelsRefresh(d.refreshAntigravityModels);
    const observe = createProviderRecoveryWatch({ accounts: async () => { const { data } = await d.gateway!.listAccounts(); antigravityModels(data); return data; }, rooms: async () => d.store.listRooms(), records: d.records,
      confirmed: (...args) => recoveryEvidence(d.repository())(...args), signal: (room, pool, since, id) => signal(room, since, id, pool) });
    const tick = () => void observe().catch(() => d.log("quota_recovery.watch_failed", {}));
    let timer: ReturnType<typeof setInterval> | undefined;
    d.app.addHook("onReady", async () => { tick(); timer = setInterval(tick, 60_000); timer.unref(); });
    d.app.addHook("onClose", async () => { clearInterval(timer); });
  }
  const queued = queuedPromptsReader(d.records);
  return createProviderRecovery({ records: d.records, log: d.log, inspect: (pane, fresh) => d.controller.inspect(pane, { fresh }),
    available: async (pane, { startedAt, stoppedAt }) => {
      const result = await d.gateway?.gatewayAdmin("/__space-gateway/admin/claude/quota-recovery", { paneId: pane.id, startedAt, stoppedAt });
      return result?.status === 200 && (result.body as { ready?: unknown } | null)?.ready === true;
    },
    async allowed(pane, hold) {
      const [room, current, session] = await Promise.all([d.store.getRoom(pane.roomId), d.store.getPane(pane.id), d.store.getActivePaneCliSession(pane.id)]);
      if (room.archivedAt || room.kind === "CLI_RECOVERY" || current.isClosed || current.roomId !== room.id || !session?.isActive || session.purpose !== "NORMAL"
        || session.runtimeId !== "cli:claude" || session.accountProfileId !== "space-gateway" || Date.parse(session.startedAt ?? "") > Date.parse(hold.stoppedAt)) return false;
      const owner = room.ownerUserId ?? "user:operator";
      const [plan, scheduled, cards, reports] = await Promise.all([d.store.planExecutions.findForPane(owner, pane.id), queued(owner, room.id),
        allNotifications(d.notifications.list, owner, { status: "WAITING", paneId: pane.id }), d.nous.current?.paneReports.list(owner, pane.id)]);
      if (plan && (!["FAILED", "COMPLETED"].includes(plan.status) || Date.parse(plan.updatedAt) >= Date.parse(hold.startedAt))) return false;
      if (scheduled.has(pane.id) || cards.some(needsYou) || reports?.some(r => r.source === "AGENT" && Date.parse(r.at) >= Date.parse(hold.startedAt)
        && ["DONE", "FAILED", "QUESTION", "NEEDS_YOU", "NEEDS_DECISION"].includes(r.status))) return false;
      return true;
    },
    wake: async (pane, id, stoppedAt) => { const room = await d.store.getRoom(pane.roomId);
      if (!room.archivedAt && !room.nousExcluded && room.kind !== "AGENT_PROOF" && room.kind !== "CLI_RECOVERY") await signal(room, stoppedAt, id); },
    send: (pane, session, fingerprint, id, before) => d.command(pane, { type: "cli_command", paneId: pane.id, answer: "continue", submit: true,
      expectedSessionId: session, expectedPromptFingerprint: fingerprint, when: "NOW" }, id, before)
  });
}
