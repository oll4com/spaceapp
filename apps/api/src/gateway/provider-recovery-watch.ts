import type { GatewayAccount, GatewayProvider, Room } from "@space/contracts";
import type { ControlRepository, GatewayRepository } from "@space/db";
import { createHash } from "node:crypto";
import { nousWindowUsed } from "../nous/tokens.js";

type Accounts = Pick<GatewayAccount, "id" | "provider" | "planType" | "status" | "primaryWindow" | "secondaryWindow" | "quotaGroups">[];
const quotaHeld = (a: Accounts[number], at: number) => a.status === "QUOTA_EXCEEDED" || [a.primaryWindow, a.secondaryWindow].some(w => nousWindowUsed(w, at) === 100);
const held = (a: Accounts[number], at: number) => a.status === "RATE_LIMITED" || quotaHeld(a, at);
/** A key pool's 429 cools its key 30-60 s (key-pools.ts): a shorter hold with no quota used up is no outage (22/12: 101 of 121 recovery lines were Adaption's). */
const RATE_LIMIT_HOLD_MS = 3 * 60_000;
/** A rolling daily limit frees one request at a time (groq: 100 a day, one per 14.4 min), so a key pool is back once it has served this long without a new hold. */
const KEY_POOL_SETTLE_MS = 15 * 60_000;
/** These publish quota windows and wake at once; every other provider is a metered or key pool. */
const WINDOWED: ReadonlySet<GatewayProvider> = new Set<GatewayProvider>(["CLAUDE", "CODEX", "ANTIGRAVITY"]);
const serving = (a: Accounts[number], at: number) => a.status === "ACTIVE" && !held(a, at);
const poolOf = (a: Accounts[number]) => a.provider === "CLAUDE" && a.planType === "api" ? "claude_api_key" : a.provider.toLowerCase();

/** A pool's first measured return wakes Nous even if no native pane hold has been discovered. It never dispatches pane input. */
export function createProviderRecoveryWatch(d: { accounts(): Promise<Accounts>; rooms(): Promise<Room[]>; records: Pick<ControlRepository, "get" | "write">;
  confirmed(accountId: string, provider: GatewayProvider, since: string, group: string | null): Promise<boolean>;
  signal(room: Room, key: string, since: string, id: string): Promise<void>; now?: () => number }) {
  let running = false;
  const heldSince = new Map<string, number>(), lastHeld = new Map<string, number>(), servedSince = new Map<string, number>();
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
      const at = d.now?.() ?? Date.now();
      for (const [pool, accounts] of pools) {
        if (!accounts.every(a => held(a, at))) { heldSince.delete(pool); continue; }
        if (!heldSince.has(pool)) heldSince.set(pool, at);
        lastHeld.set(pool, at); servedSince.delete(pool);
      }
      const owners = new Map<string, Room>();
      for (const room of await d.rooms()) if (!room.archivedAt && !room.nousExcluded && room.kind !== "AGENT_PROOF" && room.kind !== "CLI_RECOVERY") owners.set(room.ownerUserId ?? "user:operator", room);
      for (const [owner, room] of owners) {
        const key = "gateway-quota-outages", row = await d.records.get("watch", owner, key);
        const waits: Record<string, string> = { ...(row?.value as Record<string, string> | undefined) };
        let dirty = false;
        for (const [pool, accounts] of pools) {
          if (accounts.every(a => held(a, at))) {
            if (!waits[pool] && (accounts.some(a => quotaHeld(a, at)) || at - heldSince.get(pool)! >= RATE_LIMIT_HOLD_MS)) { waits[pool] = new Date(at).toISOString(); dirty = true; }
            continue;
          }
          const since = waits[pool]; if (!since) continue;
          const keyPool = !WINDOWED.has(accounts[0]!.provider), from = keyPool ? new Date(Math.max(Date.parse(since), lastHeld.get(pool) ?? 0)).toISOString() : since;
          for (const a of accounts.filter(a => serving(a, at))) if (await d.confirmed(a.id, a.provider, from, pool.startsWith("antigravity-") ? pool.slice("antigravity-".length) : null)) {
            if (keyPool) {
              if (!servedSince.has(pool)) servedSince.set(pool, at);
              if (at - servedSince.get(pool)! < KEY_POOL_SETTLE_MS) break;
            }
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
    if (!WINDOWED.has(provider)) return false;
    // Two maximum configured Gateway usage-poll intervals: older measurements cannot confirm current capacity.
    const from = new Date(Math.max(Date.parse(since), now() - 2 * 3_600_000)).toISOString();
    const samples = await repo.usageHistory(accountId, from);
    const newest = new Map<string, (typeof samples)[number]>();
    for (const s of samples) if (s.quotaKey === (group ?? "") && Date.parse(s.recordedAt) > Date.parse(since)) newest.set(`${s.quotaKey}:${s.window}`, s);
    const last = [...newest.values()];
    // A provider may stop publishing a full window after its reset (Antigravity's 5-hour one): any window measured after that reset shows the account is back.
    return last.length > 0 && last.every(s => s.usedPercent < 100 || last.some(other => Date.parse(other.recordedAt) > Date.parse(s.resetAt ?? "")));
  };
}
