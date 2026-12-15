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
  const create = () => createProviderRecoveryWatch({ now: () => now, accounts: async () => a, rooms: async () => [room, { ...room, kind: "AGENT_PROOF", ownerUserId: "user:proof" }], records, confirmed, signal });
  await create()(); expect(signal).not.toHaveBeenCalled();
  a[1] = make("two", "CLAUDE", "ACTIVE"); a[4] = make("metered", "OPENAI_API", "ACTIVE");
  await create()(); expect(signal).not.toHaveBeenCalled(); confirmed.mockResolvedValue(true);
  await create()(); await create()(); expect(signal.mock.calls.map(x => (x as unknown[])[1])).toEqual(["claude", "openai_api"]);
  expect((await records.list("watch", "user:proof"))).toHaveLength(0);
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
