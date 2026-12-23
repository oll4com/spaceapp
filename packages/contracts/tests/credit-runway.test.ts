// Credits runway (operator 20/12): pace per day, run-out against expiry, pause date and goal verdicts.
import { describe, expect, it } from "vitest";
import { creditRunway } from "../src/credit-runway.js";
import type { NousProgram, NousProgramBenefit } from "../src/nous-programs.js";

const now = Date.parse("2026-12-20T00:00:00Z");
const amount = (value: number) => ({ text: `$${value}`, value, currency: "USD" });
const line = (over: Partial<NousProgramBenefit>): NousProgramBenefit => ({ what: "Credits", account: null, perMonth: null, total: amount(1000), used: null, remaining: null,
  usageAt: "2026-12-20T00:00:00Z", validUntil: null, status: "ACTIVE", source: null, notes: null, allocations: [], ...over });
const program = (id: string, benefits: NousProgramBenefit[], over: Partial<NousProgram> = {}) => ({ id, parent: id, program: id, project: "SpaceApp", status: "APPROVED",
  decidedAt: "2026-11-20T00:00:00Z", appliedAt: null, validUntil: null, usage: null, benefits, ...over }) as unknown as NousProgram;

describe("creditRunway", () => {
  it("flags a grant spent faster than its expiry allows, with the pause date and the daily target", () => {
    // $600 of $1,000 in 30 days = $20/day: $400 left lasts 20 days (9/1) but expires 20/6; pause until 31/5, or spend $400 / 182 days.
    const [row] = creditRunway([program("azure", [line({ used: amount(600), validUntil: "2027-06-20T00:00:00Z" })])], now);
    expect(row!.verdict).toBe("RUNS_OUT_EARLY");
    expect(row!.perDay).toBeCloseTo(20);
    expect(row!.runOutAt).toBe("2027-01-09T00:00:00.000Z");
    expect(row!.pauseUntil).toBe("2027-05-31T00:00:00.000Z");
    expect(row!.targetPerDay).toBeCloseTo(400 / 182);
  });
  it("calls a slow grant underused, a paced one on track, and leaves out seats, counts, expired and unapproved lines", () => {
    const rows = creditRunway([
      program("slow", [line({ used: amount(30), validUntil: "2027-01-19T00:00:00Z" })]),
      program("paced", [line({ used: amount(500), validUntil: "2027-01-19T00:00:00Z" })]),
      program("seat", [line({ perMonth: amount(100), used: amount(100), validUntil: "2027-06-01T00:00:00Z" })]),
      program("gone", [line({ used: amount(1), validUntil: "2026-12-01T00:00:00Z" })]),
      program("unused", [line({ used: amount(0), validUntil: "2027-06-01T00:00:00Z" })], { usage: { state: "UNUSED", evidence: "x", checkedAt: null } } as Partial<NousProgram>),
      program("applied", [line({ used: amount(1), validUntil: "2027-06-01T00:00:00Z" })], { status: "APPLIED" }),
      program("codes", [line({ total: { text: "20 codes", value: 20, currency: null }, used: { text: "14", value: 14, currency: null }, validUntil: "2027-06-01T00:00:00Z" })])
    ], now);
    // Operator 21/12: an approved credit not used yet (the second Azure) is shown, as underused.
    expect(rows.map((row) => [row.programId, row.verdict])).toEqual([["slow", "UNDERUSED"], ["unused", "UNDERUSED"], ["paced", "ON_TRACK"]]);
    // The slow one lasts past its expiry: no run-out date.
    expect(rows[0]!.runOutAt).toBeNull();
  });
  it("says not measured, and stale, when a line has no usage reading", () => {
    const [row] = creditRunway([program("civo", [line({ usageAt: null, validUntil: "2027-05-31T00:00:00Z" })])], now);
    expect(row).toMatchObject({ verdict: "NOT_MEASURED", stale: true, perDay: null });
  });
  it("shows a money program with no credit line (AWS, UpCloud) from its amount, not measured; never a perk, an unused one or one with a line", () => {
    const money = { givesMoney: true, amount: { text: "$10,000 AWS credits", value: 10_000, currency: "USD" } } as Partial<NousProgram>;
    const rows = creditRunway([
      program("aws", [], { ...money, validUntil: "2028-12-08T00:00:00Z" }),
      program("b2", [line({ status: "PENDING" })], money),
      program("perk", [], { ...money, givesMoney: false }),
      program("idle", [], { ...money, usage: { state: "UNUSED", evidence: "x", checkedAt: null } } as Partial<NousProgram>),
      program("lined", [line({ used: amount(500), validUntil: "2027-01-19T00:00:00Z" })], money)
    ], now);
    expect(rows.map((row) => [row.programId, row.verdict, row.what])).toEqual([["aws", "NOT_MEASURED", "$10,000 AWS credits"], ["b2", "NOT_MEASURED", "$10,000 AWS credits"],
      ["lined", "ON_TRACK", "Credits"]]);
    expect(rows[0]).toMatchObject({ total: 10_000, currency: "USD", used: null, endAt: "2028-12-08T00:00:00.000Z" });
  });
});
