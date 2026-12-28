import { expect, it, vi } from "vitest";
import { InMemoryControlRepository } from "@space/db";
import type { GatewayAccount, Room } from "@space/contracts";
import { createProviderRecoveryWatch, recoveryEvidence } from "../src/gateway/provider-recovery-watch.js";

const now = Date.parse("2026-12-14T10:00:00Z");
const room = { id: "room:quota", kind: "WORKSPACE", ownerUserId: "user:operator" } as Room;
const make = (id: string, provider: GatewayAccount["provider"], status: GatewayAccount["status"] = "RATE_LIMITED", planType = "subscription") =>
  ({ id, provider, status, planType, primaryWindow: { usedPercent: status === "ACTIVE" ? 5 : 100 }, secondaryWindow: { usedPercent: 50 } }) as GatewayAccount;

it("remembers whole pools down before a restart and wakes once without any held pane, including metered keys", async () => {
  const a = [make("one", "CLAUDE"), make("two", "CLAUDE"), make("key", "CLAUDE", "ACTIVE", "api"), make("other", "CODEX"), make("metered", "OPENAI_API")];
  const signal = vi.fn(async () => {}), confirmed = vi.fn(async () => false), records = new InMemoryControlRepository();
  let at = now;
  const create = () => createProviderRecoveryWatch({ now: () => at, accounts: async () => a, rooms: async () => [room, { ...room, kind: "AGENT_PROOF", ownerUserId: "user:proof" }], records, confirmed, signal });
  await create()(); expect(signal).not.toHaveBeenCalled();
  a[1] = make("two", "CLAUDE", "ACTIVE"); a[4] = make("metered", "OPENAI_API", "ACTIVE");
  await create()(); expect(signal).not.toHaveBeenCalled(); confirmed.mockResolvedValue(true);
  const last = create(); await last(); expect(signal.mock.calls.map(x => (x as unknown[])[1])).toEqual(["claude"]);
  at += 15 * 60_000; await last(); await last(); expect(signal.mock.calls.map(x => (x as unknown[])[1])).toEqual(["claude", "openai_api"]);
  expect((await records.list("watch", "user:proof"))).toHaveLength(0);
});

it("a key pool's one-minute rate limit is no outage; one that lasts, or a used-up quota, is", async () => {
  const pool = (status: GatewayAccount["status"]) => [{ ...make("key", "ADAPTION", status), primaryWindow: { usedPercent: null }, secondaryWindow: { usedPercent: null } } as GatewayAccount];
  let at = now, accounts = pool("ACTIVE");
  const signal = vi.fn(async () => {});
  const observe = createProviderRecoveryWatch({ now: () => at, accounts: async () => accounts, rooms: async () => [room], records: new InMemoryControlRepository(), confirmed: async () => true, signal });
  const tick = async (status: GatewayAccount["status"]) => { accounts = pool(status); await observe(); at += 60_000; };
  for (let i = 0; i < 5; i++) { await tick("RATE_LIMITED"); await tick("ACTIVE"); }
  expect(signal).not.toHaveBeenCalled();
  for (let i = 0; i < 4; i++) await tick("RATE_LIMITED");
  for (let i = 0; i < 16; i++) await tick("ACTIVE");
  expect(signal).toHaveBeenCalledTimes(1);
  await tick("QUOTA_EXCEEDED"); for (let i = 0; i < 16; i++) await tick("ACTIVE");
  expect(signal).toHaveBeenCalledTimes(2);
});

it("a key pool that serves one request and fills up again has not recovered (22/12: groq, 100 requests a day, 152 such turns in 3 days)", async () => {
  const pool = (status: GatewayAccount["status"]) => [{ ...make("key", "GROQ", status), primaryWindow: { usedPercent: null }, secondaryWindow: { usedPercent: null } } as GatewayAccount];
  let at = now, accounts = pool("ACTIVE"), served = 0;
  const signal = vi.fn(async () => {});
  const observe = createProviderRecoveryWatch({ now: () => at, accounts: async () => accounts, rooms: async () => [room], records: new InMemoryControlRepository(),
    confirmed: async (_id, _provider, since) => served > Date.parse(since), signal });
  const ticks = async (status: GatewayAccount["status"], count: number) => { for (let i = 0; i < count; i++) { accounts = pool(status); await observe(); at += 60_000; } };
  // Full, open but idle, one request, full again: the idle minutes and the old success count for nothing.
  for (let i = 0; i < 3; i++) { await ticks("RATE_LIMITED", 14); await ticks("ACTIVE", 20); served = at; await ticks("ACTIVE", 5); }
  expect(signal).not.toHaveBeenCalled();
  await ticks("RATE_LIMITED", 14); served = at + 1; await ticks("ACTIVE", 20);
  expect(signal).toHaveBeenCalledTimes(1);
});

it("does not use another Antigravity group's usage or a different pool's success", async () => {
  const repo = { usageHistory: vi.fn().mockResolvedValue([{ quotaKey: "gemini", window: "PRIMARY", usedPercent: 1, recordedAt: new Date(now).toISOString() }]),
    listRequestLogs: vi.fn().mockResolvedValue([{ requestedAt: new Date(now).toISOString() }]) };
  const probe = recoveryEvidence(repo, () => now), since = new Date(now - 60_000).toISOString();
  expect(await probe("a", "ANTIGRAVITY", since, "claude")).toBe(false); expect(await probe("a", "ANTIGRAVITY", since, "gemini")).toBe(true);
  expect(repo.listRequestLogs).not.toHaveBeenCalled();
  expect(await probe("key", "OPENAI_API", since, null)).toBe(true);
  expect(repo.listRequestLogs).toHaveBeenCalledWith({ limit: 1, accountId: "key", filter: { from: since, providers: ["OPENAI_API"], statuses: ["SUCCESS"] } });
});

it("a full window past its reset holds nothing, and the return still needs a measurement made after that reset (23/12: Gemini's old 5-hour 100%)", async () => {
  const resetAt = new Date(now).toISOString(), iso = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
  const account = { ...make("free", "ANTIGRAVITY", "ACTIVE", "free"), quotaGroups: [{ key: "gemini", primaryWindow: { usedPercent: 100, resetAt }, secondaryWindow: { usedPercent: 41.6, resetAt: iso(9_999) } }] } as unknown as GatewayAccount;
  const full = { quotaKey: "gemini", window: "PRIMARY", usedPercent: 100, resetAt, recordedAt: iso(-20) };
  const week = (minutes: number) => ({ quotaKey: "gemini", window: "SECONDARY", usedPercent: 41.6, resetAt: iso(9_999), recordedAt: iso(minutes) });
  let at = now - 30 * 60_000, samples = [full, week(-10)];
  const signal = vi.fn(async () => {});
  const observe = createProviderRecoveryWatch({ now: () => at, accounts: async () => [account], rooms: async () => [room], records: new InMemoryControlRepository(), signal,
    confirmed: recoveryEvidence({ usageHistory: async () => samples as never, listRequestLogs: async () => [] }, () => at) });
  await observe(); at = now + 60_000; await observe(); expect(signal).not.toHaveBeenCalled();
  samples = [full, week(1)]; await observe(); expect(signal).toHaveBeenCalledTimes(1);
});
