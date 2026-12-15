import type { GatewayAccount, GatewayProvider, Room } from "@space/contracts";
import type { ControlRepository, GatewayRepository } from "@space/db";
import { createHash } from "node:crypto";

type Accounts = Pick<GatewayAccount, "id" | "provider" | "planType" | "status" | "primaryWindow" | "secondaryWindow" | "quotaGroups">[];
const held = (a: Accounts[number]) => ["RATE_LIMITED", "QUOTA_EXCEEDED"].includes(a.status) || [a.primaryWindow, a.secondaryWindow].some(w => w.usedPercent === 100);
const serving = (a: Accounts[number]) => a.status === "ACTIVE" && !held(a);
const poolOf = (a: Accounts[number]) => a.provider === "CLAUDE" && a.planType === "api" ? "claude_api_key" : a.provider.toLowerCase();

/** A pool's first measured return wakes Nous even if no native pane hold has been discovered. It never dispatches pane input. */
export function createProviderRecoveryWatch(d: { accounts(): Promise<Accounts>; rooms(): Promise<Room[]>; records: Pick<ControlRepository, "get" | "write">;
  confirmed(accountId: string, provider: GatewayProvider, since: string, group: string | null): Promise<boolean>;
  signal(room: Room, key: string, since: string, id: string): Promise<void>; now?: () => number }) {
  let running = false;
  return async () => {
    if (running) return;
    running = true;
    try {
      const pools = new Map<string, Accounts>();
      for (const a of await d.accounts()) {
        if (["PAUSED", "DEACTIVATED", "REAUTH_REQUIRED"].includes(a.status)) continue;
        const add = (key: string, account: Accounts[number]) => { const pool = pools.get(key) ?? []; pool.push(account); pools.set(key, pool); };
        if (a.provider === "ANTIGRAVITY" && a.quotaGroups?.length) {
          for (const g of a.quotaGroups) add(`antigravity-${g.key}`, { ...a, primaryWindow: g.primaryWindow, secondaryWindow: g.secondaryWindow });
        } else add(poolOf(a), a);
      }
      const owners = new Map<string, Room>();
      for (const room of await d.rooms()) if (!room.archivedAt && !room.nousExcluded && room.kind !== "AGENT_PROOF" && room.kind !== "CLI_RECOVERY") owners.set(room.ownerUserId ?? "user:operator", room);
      for (const [owner, room] of owners) {
        const key = "gateway-quota-outages", row = await d.records.get("watch", owner, key);
        const waits: Record<string, string> = { ...(row?.value as Record<string, string> | undefined) };
        let dirty = false;
        for (const [pool, accounts] of pools) {
          if (accounts.every(held)) {
            if (!waits[pool]) { waits[pool] = new Date(d.now?.() ?? Date.now()).toISOString(); dirty = true; }
            continue;
          }
          const since = waits[pool]; if (!since) continue;
          for (const a of accounts.filter(serving)) if (await d.confirmed(a.id, a.provider, since, pool.startsWith("antigravity-") ? pool.slice("antigravity-".length) : null)) {
            const id = createHash("sha256").update(JSON.stringify([owner, pool, since])).digest("hex");
            await d.signal(room, pool, since, id); delete waits[pool]; dirty = true; break;
          }
        }
        if (dirty) await d.records.write({ kind: "watch", actorId: owner, key, roomId: room.id, version: (row?.version ?? 0) + 1, value: waits }, row?.version ?? 0);
      }
    } finally { running = false; }
  };
}

/** A successful routed request works for metered/key pools too, whose providers may not publish quota windows. */
export function recoveryEvidence(repo: Pick<GatewayRepository, "usageHistory" | "listRequestLogs">, now = Date.now) {
  return async (accountId: string, provider: GatewayProvider, since: string, group: string | null) => {
    const [answer] = group ? [] : await repo.listRequestLogs({ accountId, limit: 1, filter: { from: since, providers: [provider], statuses: ["SUCCESS"] } });
    if (answer && Date.parse(answer.requestedAt) > Date.parse(since)) return true;
    if (provider !== "CLAUDE" && provider !== "CODEX" && provider !== "ANTIGRAVITY") return false;
    // Two maximum configured Gateway usage-poll intervals: older measurements cannot confirm current capacity.
    const from = new Date(Math.max(Date.parse(since), now() - 2 * 3_600_000)).toISOString();
    const samples = await repo.usageHistory(accountId, from);
    const newest = new Map<string, number>();
    for (const s of samples) if (s.quotaKey === (group ?? "") && Date.parse(s.recordedAt) > Date.parse(since)) newest.set(`${s.quotaKey}:${s.window}`, s.usedPercent);
    return newest.size > 0 && [...newest.values()].every(used => used < 100);
  };
}
