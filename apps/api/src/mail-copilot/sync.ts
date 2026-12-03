import { ownerWorkingTimeZone, type Pane, type Room, type UserSettings } from "@space/contracts";
import { SpaceNotFoundError } from "@space/runtime";
import type { MailCopilotService } from "./service.js";
import { createCopilotPaneReopen, type CopilotReopenDeps } from "../copilot-pane-reopen.js";

export interface MailCopilotSyncDeps {
  service: Pick<MailCopilotService, "accounts" | "syncState" | "syncAccount"> & Partial<Pick<MailCopilotService, "pruneActions" | "dailyRun" | "startForNewMail" | "keepAlive">>;
  store: { listRooms(): Promise<Room[]> | Room[]; listPanes(roomId: string, includeClosed?: boolean): Promise<Pane[]> | Pane[]; getUserSettings?(owner: string): Promise<UserSettings | null> | UserSettings | null };
  log: { warn(obj: Record<string, unknown>, message: string): void; info?(obj: Record<string, unknown>, message: string): void };
  intervalMs?: number;
  firstDelayMs?: number;
  /** The Mail Copilot always runs (operator rule): an owner with no open Mail pane gets its newest closed one reopened, or Nous hears it has none. */
  reopen?: CopilotReopenDeps;
}

const DEFAULT_INTERVAL_MS = 60_000;
/** shortcut: after three failures in a row an account is retried every 15 minutes; upgrade to exponential backoff if Gmail quotas bite. */
const FAILURE_HOLD_MS = 15 * 60_000;
/** The action log's year-old rows are dropped at most this often. */
const PRUNE_EVERY_MS = 6 * 3_600_000;

/** Syncs every mail account of one pane (skipping those in `done`, which collects the owner|account keys synced). */
export async function syncPaneAccounts(service: Pick<MailCopilotService, "accounts" | "syncState" | "syncAccount">, owner: string, pane: Pane, log: MailCopilotSyncDeps["log"], done = new Set<string>()): Promise<{ accounts: number; created: number }> {
  let accounts = 0;
  let created = 0;
  const list = await service.accounts(owner, pane).catch((error: unknown) => { log.warn({ err: error, paneId: pane.id }, "Mail Copilot sync could not list accounts"); return []; });
  for (const account of list) {
    const key = `${owner}|${account.email}`;
    if (!account.inPane || account.access === "none" || done.has(key)) continue;
    done.add(key);
    accounts += 1;
    // 2/12: anything one account throws (its state read too) stays with that account; the others are read this round.
    try {
      const state = await service.syncState(owner, account.email);
      if (state && state.consecutiveFailures >= 3 && Date.now() - Date.parse(state.updatedAt) < FAILURE_HOLD_MS) continue;
      created += (await service.syncAccount(owner, pane, account.email)).created;
    } catch (error) {
      log.warn({ err: error, account: account.email, paneId: pane.id }, "Mail Copilot sync failed for an account");
    }
  }
  return { accounts, created };
}

/**
 * Polls Gmail history for every account of every open Mail Copilot pane (one poll per owner and account per tick):
 * new mail becomes MAIL_RECEIVED events, notifications and work items that start the pane's run, each pane's daily
 * organize run starts when due, and a stopped CLI or a stalled run is started again (`keepAlive`). Single-flight: a slow tick is never overlapped.
 */
export function createMailCopilotSync(deps: MailCopilotSyncDeps) {
  let timer: NodeJS.Timeout | null = null;
  let first: NodeJS.Timeout | null = null;
  let running = false;
  let prunedAt = 0;
  const reopener = createCopilotPaneReopen(deps.reopen);
  async function tick(): Promise<{ accounts: number; created: number }> {
    if (running) return { accounts: 0, created: 0 };
    running = true;
    const synced = new Set<string>();
    let created = 0;
    const panes = reopener.collect();
    const owners = new Set<string>(), open = new Set<string>();
    try {
      for (const room of await deps.store.listRooms()) {
        // An Agent Proof room's Mail Copilot (a proof's own pane) is never a live copilot: no sync, run, daily pass or kept-alive CLI on real mail.
        if (!room.ownerUserId || room.kind === "AGENT_PROOF") continue;
        owners.add(room.ownerUserId);
        // Closed panes too, for the reopen below; a room deleted since listRooms() has none.
        const mail = (await Promise.resolve(deps.store.listPanes(room.id, true)).catch((error: unknown) => { if (error instanceof SpaceNotFoundError) return [] as Pane[]; throw error; })).filter((pane) => pane.mode === "MAIL_COPILOT");
        for (const pane of mail) { panes.add(room.ownerUserId, room, pane); if (!pane.isClosed) open.add(room.ownerUserId); }
        for (const pane of mail.filter((pane) => !pane.isClosed)) {
          const fresh = (await syncPaneAccounts(deps.service, room.ownerUserId, pane, deps.log, synced)).created;
          created += fresh;
          if (fresh && deps.service.startForNewMail) await deps.service.startForNewMail(room.ownerUserId, pane).catch((error: unknown) => deps.log.warn({ err: error, paneId: pane.id }, "Mail Copilot could not start a run for new mail"));
          if (deps.service.dailyRun) {
            const zone = ownerWorkingTimeZone(await Promise.resolve(deps.store.getUserSettings?.(room.ownerUserId)).catch(() => null));
            await deps.service.dailyRun(room.ownerUserId, pane, zone).catch((error: unknown) => deps.log.warn({ err: error, paneId: pane.id }, "Mail Copilot daily run could not start"));
          }
          if (deps.service.keepAlive) await deps.service.keepAlive(room.ownerUserId, pane, room.name).catch((error: unknown) => deps.log.warn({ err: error, paneId: pane.id }, "Mail Copilot health check failed"));
        }
      }
      const closed = new Map(panes.candidates().map((entry) => [entry.owner, entry]));
      for (const owner of owners) {
        if (open.has(owner)) { reopener.paneOpen(owner); continue; }
        const last = closed.get(owner);
        if (last) {
          const reopened = await reopener.reopen(owner, last.room, last.pane, "the Mail Copilot always runs (operator rule)");
          if (reopened !== "FAILED") continue;
          await reopener.noPane(owner, "Mail Copilot", `${last.pane.paneName ?? last.pane.title} in room ${last.room.name} is closed and did not reopen. The operator's rule: the Mail Copilot always runs. Reopen it or open a new one (space_open_panes).`);
          continue;
        }
        // No Mail pane at all (its room was deleted): said only to an owner with a connected mailbox.
        await reopener.noPane(owner, "Mail Copilot", "none exists (its room was deleted?), so no mail is synced or answered. The operator's rule: the Mail Copilot always runs. Open one (space_open_panes, mode MAIL_COPILOT).",
          async () => (await deps.service.accounts(owner, null).catch(() => [])).some((account) => account.access !== "none"));
      }
      if (deps.service.pruneActions && Date.now() - prunedAt > PRUNE_EVERY_MS) {
        prunedAt = Date.now();
        await deps.service.pruneActions().catch((error: unknown) => deps.log.warn({ err: error }, "Mail Copilot could not prune its action log"));
      }
    } finally {
      running = false;
    }
    return { accounts: synced.size, created };
  }
  return {
    tick,
    start() {
      const interval = deps.intervalMs ?? DEFAULT_INTERVAL_MS;
      first = setTimeout(() => void tick().catch((error) => deps.log.warn({ err: error }, "Mail Copilot sync tick failed")), deps.firstDelayMs ?? 30_000);
      first.unref();
      timer = setInterval(() => void tick().catch((error) => deps.log.warn({ err: error }, "Mail Copilot sync tick failed")), interval);
      timer.unref();
    },
    stop() {
      if (first) clearTimeout(first);
      if (timer) clearInterval(timer);
      first = null;
      timer = null;
    }
  };
}
