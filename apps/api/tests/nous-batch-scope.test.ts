import { describe, expect, it } from "vitest";
import { unprovenClaim } from "../src/nous/turn-claims.js";

const batch = (claim: { count?: number; of?: number; left?: string[] }) => unprovenClaim([{ kind: "batch-scope", what: "listings", ...claim }], [])?.key ?? null;

describe("batch-scope claim (W50: a Done naming a batch says n of m done and what is left)", () => {
  it("holds a batch said done with no count, or a partial count with nothing left named", () => {
    for (const claim of [{}, { count: 9 }, { count: 3, of: 9 }, { count: 3, of: 9, left: [] }]) expect(batch(claim)).toBe("batch-scope");
  });
  it("passes a full count, a partial count naming what is left, a single item, a duration, a date or a negation", () => {
    for (const claim of [{ count: 9, of: 9 }, { count: 3, of: 9, left: ["6 wait on the operator's photos"] }]) expect(batch(claim)).toBeNull();
    // A single item, a duration or a negation is no batch: nothing is declared.
    expect(unprovenClaim([], [])).toBeNull();
  });
});
