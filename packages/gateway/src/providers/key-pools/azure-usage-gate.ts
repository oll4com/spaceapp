import { z } from "zod";
import type { AzureRoom } from "../../azure-account-credits.js";

// Operator 16/12 (nous_decision:2ba0d9111e014519aa265bd7): a gated Azure account stays ACTIVE; each new call needs a hold against its verified credit.
const limits = z.object({
  dailyCapUsd: z.number().positive(),
  holdUsd: z.number().positive(),
  reserveUsd: z.number().nonnegative(),
  fixedUsd: z.number().nonnegative().default(0)
}).strict();
export type AzureGateConfig = Record<string, z.infer<typeof limits>>;

/** SPACE_GATEWAY_AZURE_CREDIT_GATE: {"gw_account:<hex>": {dailyCapUsd, holdUsd, reserveUsd, fixedUsd}}. Malformed throws: a broken gate never opens an account. */
export function parseAzureGate(raw: string | undefined): AzureGateConfig {
  return raw?.trim() ? z.record(z.string().regex(/^gw_account:[a-f0-9]{32}$/), limits).parse(JSON.parse(raw)) : {};
}

const READ_REUSE_MS = 30_000;
// Longer than the log batch and daily rollup: a settled cost may count twice for a while, never zero times.
const SETTLED_KEEP_MS = 10 * 60_000;
const sum = (values: Iterable<number>) => { let total = 0; for (const v of values) total += v; return total; };

export function createAzureUsageGate(config: AzureGateConfig, deps: {
  room?: (ids: string[], now: number) => Promise<Map<string, AzureRoom>>;
  todaySpent?: (accountId: string, day: string) => Promise<number>;
  now: () => number;
}) {
  const holds = new Map<string, Map<string, number>>();
  const settled = new Map<string, { at: number; usd: number }[]>();
  const reads = new Map<string, { at: number; day: string; left: number | null; today: number | null }>();

  async function read(id: string, at: number) {
    const day = new Date(at).toISOString().slice(0, 10);
    const saved = reads.get(id);
    if (saved && saved.day === day && at - saved.at < READ_REUSE_MS) return saved;
    const [room, today] = await Promise.all([
      deps.room ? deps.room([id], at).catch(() => undefined) : undefined,
      deps.todaySpent ? deps.todaySpent(id, day).catch(() => null) : null]);
    const left = room?.get(id)?.leftUsd;
    const fresh = { at, day, left: typeof left === "number" && Number.isFinite(left) ? left : null, today: typeof today === "number" && Number.isFinite(today) ? today : null };
    reads.set(id, fresh);
    return fresh;
  }

  /** Holds this call's share of a gated account's credit, or says why it may not start (code, message). Ungated accounts pass untouched. */
  async function admit(id: string, requestId: string, label: string): Promise<[string, string] | null> {
    const limit = config[id];
    if (!limit || holds.get(id)?.has(requestId)) return null;
    const at = deps.now();
    const r = await read(id, at);
    // Synchronous from here: check and hold cannot interleave with another request in this process.
    const recent = (settled.get(id) ?? []).filter(s => at - s.at < SETTLED_KEEP_MS);
    settled.set(id, recent);
    const pending = sum(holds.get(id)?.values() ?? []) + sum(recent.map(s => s.usd));
    if (r.left === null || r.today === null) {
      return ["azure_credit_unverified", `${label} has no verified credit reading (missing, older than 36 h, expired, past its 10% stop, or unreadable); Space Gateway starts no new call there and does not move it to another Azure account.`];
    }
    const available = r.left - limit.fixedUsd - limit.reserveUsd - pending;
    if (available < limit.holdUsd) {
      return ["azure_credit_low", `${label} has about $${available.toFixed(2)} usable after its $${limit.reserveUsd} reserve, $${limit.fixedUsd} standing costs and calls in flight; a new call needs $${limit.holdUsd}. No other Azure account takes it.`];
    }
    if (r.today + pending + limit.holdUsd > limit.dailyCapUsd) {
      return ["daily_cap_reached", `${label} has used about $${(r.today + pending).toFixed(2)} of its $${limit.dailyCapUsd} daily cap (UTC); no other Azure account takes the call.`];
    }
    const mine = holds.get(id) ?? new Map<string, number>();
    mine.set(requestId, limit.holdUsd);
    holds.set(id, mine);
    return null;
  }

  /** The call's real cost replaces its hold (an unknown cost after usage keeps the hold's amount). */
  function settle(id: string, requestId: string, costUsd: number | null) {
    const held = holds.get(id)?.get(requestId);
    if (held === undefined) return;
    holds.get(id)!.delete(requestId);
    const usd = costUsd ?? held;
    if (usd > 0) settled.set(id, [...(settled.get(id) ?? []), { at: deps.now(), usd }]);
  }

  /** Frees every hold the request still has (no usage reached the account). */
  function release(requestId: string) {
    for (const mine of holds.values()) mine.delete(requestId);
  }

  return { admit, settle, release };
}
