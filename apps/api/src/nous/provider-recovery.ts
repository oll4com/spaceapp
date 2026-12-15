import { createHash } from "node:crypto";
import type { Pane } from "@space/contracts";
import type { ControlRepository } from "@space/db";
import { lastPromptAt } from "../queue-operator-grants.js";
import { atEmptyPrompt } from "../room-agent-autopilot.js";
import type { RoomPaneObservation } from "../room-pane-control.js";
export interface QuotaHandoverRecord { status: "HANDING_OVER" | "HANDED_OVER" | "NO_ROOM" | "RETURNED" | "RESUMED" | "POOL_WAIT" | "POOL_READY" | "POOL_SENDING" | "POOL_SENT" | "POOL_CONFIRMED" | "RESUME_ATTEMPT"; since: string | null; at: string; to?: string; from?: string; until?: string | null }

type Hold = NonNullable<RoomPaneObservation["poolHold"]>;
export type RecoverySource = "space" | "nous";
export type RecoveryCheck = (pane: Pane, source: RecoverySource, seen?: RoomPaneObservation) => Promise<"other" | "waiting" | "owned">;
export interface RecoveryStamp extends Hold { session: string; native: string; delivery: string; notified: boolean }
type RecordValue = QuotaHandoverRecord & { recovery?: RecoveryStamp };
interface Deps {
  records: Pick<ControlRepository, "get" | "write">;
  inspect(pane: Pane, fresh: boolean): Promise<RoomPaneObservation>;
  available(pane: Pane, hold: Hold): Promise<boolean>;
  allowed(pane: Pane, hold: Hold): Promise<boolean>;
  wake(pane: Pane, delivery: string, stoppedAt: string): Promise<void>;
  send(pane: Pane, session: string, fingerprint: string, delivery: string, beforeInput: () => Promise<void>): Promise<unknown>;
  log(event: string, detail: Record<string, unknown>): void;
}

/** Both reconcilers and the existing handover compete for one versioned record. No terminal text is stored. */
export function createProviderRecovery(d: Deps): RecoveryCheck {
  return async (pane, source, seen) => {
    if (pane.isClosed || pane.terminalRuntimeId !== "cli:claude") return "other";
    const view = seen ?? await d.inspect(pane, false);
    const hold = view.poolHold;
    const key = `quota-handover:${pane.id}`;
    if (!hold && view.poolHold === undefined) return "other";
    const row = await d.records.get("pane_state", "space", key);
    let value = row?.value as RecordValue | undefined, version = row?.version ?? 0;
    const put = async (status: RecordValue["status"], stamp: RecoveryStamp) => {
      const next: RecordValue = { status, since: stamp.stoppedAt, at: new Date().toISOString(), recovery: stamp };
      if (!await d.records.write({ kind: "pane_state", actorId: "space", roomId: pane.roomId, key, version: version + 1, value: next }, version)) return false;
      value = next; version++; return true;
    };
    const prior = value?.recovery;
    // A failed Nous notice must neither hold Space's send nor disappear when the native turn advances.
    if (prior && !prior.notified && value && value.status !== "POOL_WAIT") {
      try { await d.wake(pane, prior.delivery, prior.stoppedAt); if (!await put(value.status, { ...prior, notified: true })) return "owned"; }
      catch { d.log("quota_recovery.notice_pending", { paneId: pane.id, delivery: prior.delivery }); }
    }
    if (prior && prior.session === view.sessionId && prior.native === view.nativeTaskRef && ["POOL_SENDING", "POOL_SENT"].includes(value!.status)) {
      const prev = view.tasks.findIndex(t => t.taskId === prior.taskId), next = prev < 0 ? null : view.tasks[prev + 1];
      if (next?.title.trim() === "continue" && next.modelsUsed.length && next.taskId !== hold?.taskId) {
        if (await put("POOL_CONFIRMED", value!.recovery!)) d.log("quota_recovery.confirmed", { paneId: pane.id, delivery: prior.delivery });
      }
    }
    if (!hold || !view.sessionId || !view.nativeTaskRef) return prior?.session === view.sessionId && prior?.native === view.nativeTaskRef && view.tasks.at(-1)?.taskId === prior?.taskId ? "owned" : "other";
    const delivery = `quota:${createHash("sha256").update(JSON.stringify([pane.id, view.sessionId, view.nativeTaskRef, hold.taskId, hold.stoppedAt])).digest("hex")}`;
    const same = value?.recovery?.delivery === delivery;
    if (value && ["HANDING_OVER", "HANDED_OVER", "RESUME_ATTEMPT", "RESUMED"].includes(value.status) && (value.since === hold.stoppedAt || Date.parse(value.at) >= Date.parse(hold.startedAt))) return "owned";
    if (same && ["POOL_SENDING", "POOL_SENT", "POOL_CONFIRMED"].includes(value!.status)) return "owned";
    let stamp = same ? value!.recovery! : { ...hold, session: view.sessionId, native: view.nativeTaskRef, delivery, notified: false };
    if (!same && !await put("POOL_WAIT", stamp)) return "owned";
    if (!await d.available(pane, hold)) return "waiting";
    if (value?.status === "POOL_WAIT") {
      if (!await put("POOL_READY", stamp)) return "owned";
      try { await d.wake(pane, delivery, hold.stoppedAt); stamp = { ...stamp, notified: true }; if (!await put("POOL_READY", stamp)) return "owned"; }
      catch { d.log("quota_recovery.notice_pending", { paneId: pane.id, delivery }); }
    }
    const eligible = (v: RoomPaneObservation) => v.sessionId === stamp.session && v.nativeTaskRef === stamp.native && v.poolHold?.taskId === hold.taskId
      && v.poolHold.stoppedAt === hold.stoppedAt && v.tasks.at(-1)?.taskId === hold.taskId && lastPromptAt(pane.id) <= Date.parse(hold.stoppedAt)
      && atEmptyPrompt({ ...v, usageLimited: false });
    const fresh = await d.inspect(pane, true);
    if (!eligible(fresh) || !await d.allowed(pane, hold)) return "owned";
    // This callback runs inside the terminal mutation, after the existing session and fingerprint checks, before any input.
    await d.send(pane, stamp.session, fresh.promptFingerprint!, delivery, async () => {
      if (!eligible(await d.inspect(pane, true)) || !await d.allowed(pane, hold) || !await put("POOL_SENDING", stamp)) throw new Error("Quota continuation no longer current; nothing was typed.");
      d.log("quota_recovery.sending", { paneId: pane.id, source, delivery });
    });
    if (await put("POOL_SENT", stamp)) d.log("quota_recovery.sent", { paneId: pane.id, source, delivery });
    return "owned";
  };
}
