import { describe, expect, it, vi } from "vitest";
import { InMemoryNousRepository } from "@space/db";
import { createNousService } from "../src/nous/service.js";
import { turnCallsCost } from "../src/nous/turn-trace.js";

// engproj:rEt5CMpLkx8B: 598 turns in 7 days had no price although Space Gateway priced their calls (zai, ovh, nvidia): the turn now takes the Gateway's cost.
async function costOf(run: { costUsd?: number | null }, gatewayCost?: (turnId: string, since: string, until: string) => Promise<number | null>) {
  const owner = "user:operator";
  const repository = new InMemoryNousRepository();
  let settings = { enabled: true, maxTurnsPerHour: 20 };
  const service = createNousService({
    repository,
    runner: async () => ({ text: "Done.", isError: false, ...run }),
    tools: { execute: vi.fn() },
    world: async () => ({ text: "# The world now", overview: { plans: [], needsHands: [], trains: "", planMap: null } }),
    settings: async () => settings,
    saveSettings: async (_owner: string, value: typeof settings) => { settings = value; return value; },
    notifications: { raise: vi.fn(async () => ({}) as never), resolve: vi.fn(async () => {}) } as never,
    executeAction: vi.fn(async () => "Sent."),
    limits: { inboxDebounceMs: 10 },
    gatewayCost
  } as never);
  await service.send(owner, "How is it going?");
  await service.idle(owner);
  const [facts] = await repository.listTurnFacts(owner, "2000-01-01T00:00:00.000Z");
  return facts!.costUsd;
}

describe("a turn's price", () => {
  it("comes from Space Gateway's priced calls when the run reports none", async () => {
    const gatewayCost = vi.fn(async () => 0.42);
    expect(await costOf({ costUsd: null }, gatewayCost)).toBe(0.42);
    expect(gatewayCost).toHaveBeenCalledWith(expect.stringMatching(/^nous_turn:/), expect.any(String), expect.any(String));
  });
  it("keeps the run's own cost, and stays unpriced when the Gateway priced nothing or failed", async () => {
    const gatewayCost = vi.fn(async () => 9);
    expect(await costOf({ costUsd: 0.12 }, gatewayCost)).toBe(0.12);
    expect(gatewayCost).not.toHaveBeenCalled();
    expect(await costOf({ costUsd: null }, async () => null)).toBeNull();
    expect(await costOf({ costUsd: null }, async () => { throw new Error("db down"); })).toBeNull();
    expect(await costOf({ costUsd: null })).toBeNull();
  });
  it("sums only the priced calls", () => {
    expect(turnCallsCost([{ costUsd: 0.1 }, { costUsd: null }, { costUsd: 0.2 }])).toBe(0.3);
    expect(turnCallsCost([{ costUsd: null }])).toBeNull();
    expect(turnCallsCost([])).toBeNull();
  });
});
