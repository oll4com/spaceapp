import { describe, expect, it } from "vitest";
import { createAzureUsageGate, parseAzureGate } from "../src/providers/key-pools/azure-usage-gate.js";

const A = `gw_account:${"a".repeat(32)}`, B = `gw_account:${"b".repeat(32)}`;
const limits = { dailyCapUsd: 10, holdUsd: 2, reserveUsd: 5, fixedUsd: 1 };

function gate(left: number | null, today: number | null = 0) {
  let at = Date.parse("2026-12-18T06:00:00Z"), reads = 0;
  const g = createAzureUsageGate({ [A]: limits }, {
    room: async ids => { reads += 1; return new Map(left === null ? [] : ids.map(id => [id, { fraction: 0.5, resource: null, leftUsd: left }])); },
    todaySpent: async () => { if (today === null) throw new Error("db down"); return today; },
    now: () => at });
  return { g, tick: (ms: number) => { at += ms; }, reads: () => reads };
}

describe("Azure usage gate (operator 16/12: ACTIVE account, credit-backed calls)", () => {
  it("parses only well-formed account limits and refuses a malformed gate", () => {
    expect(parseAzureGate(undefined)).toEqual({});
    expect(parseAzureGate(JSON.stringify({ [A]: { dailyCapUsd: 10, holdUsd: 2, reserveUsd: 5 } }))[A]!.fixedUsd).toBe(0);
    expect(() => parseAzureGate("{not json")).toThrow();
    expect(() => parseAzureGate(JSON.stringify({ "gw_account:x": limits }))).toThrow();
    expect(() => parseAzureGate(JSON.stringify({ [A]: { ...limits, holdUsd: 0 } }))).toThrow();
  });

  it("leaves ungated accounts alone and refuses a gated one without a verified reading or day spend", async () => {
    expect(await gate(null).g.admit(B, "r1", "B")).toBeNull();
    expect((await gate(null).g.admit(A, "r1", "A"))?.[0]).toBe("azure_credit_unverified");
    expect((await gate(100, null).g.admit(A, "r1", "A"))?.[0]).toBe("azure_credit_unverified");
  });

  it("holds atomically under parallel calls: $14 left − $5 reserve − $1 fixed = $8 takes four $2 holds", async () => {
    const { g, reads } = gate(14);
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => g.admit(A, `r${i}`, "A")));
    expect(results.map(r => r?.[0] ?? "held")).toEqual(["held", "held", "held", "held", "azure_credit_low", "azure_credit_low"]);
    expect(reads()).toBeLessThanOrEqual(6);
    g.release("r0");
    expect(await g.admit(A, "r4", "A")).toBeNull();
  });

  it("settles the real cost in place of the hold, counts it until the rollup has it, and stops at the daily cap", async () => {
    const { g, tick } = gate(1000, 4);
    expect(await g.admit(A, "r1", "A")).toBeNull();
    g.settle(A, "r1", 3.5);
    // 4 (rollup) + 3.5 (settled) + 2 (new hold) = 9.5 ≤ 10
    expect(await g.admit(A, "r2", "A")).toBeNull();
    expect((await g.admit(A, "r3", "A"))?.[0]).toBe("daily_cap_reached");
    g.release("r2");
    tick(11 * 60_000);
    expect(await g.admit(A, "r3", "A")).toBeNull();
    // An unknown cost after usage keeps the hold's amount.
    g.settle(A, "r3", null);
    expect(await g.admit(A, "r4", "A")).toBeNull();
    expect(await g.admit(A, "r5", "A")).toBeNull();
    expect((await g.admit(A, "r6", "A"))?.[0]).toBe("daily_cap_reached");
  });
});
