import { describe, expect, it } from "vitest";
import { RUN_TOTALS_WINDOW_MS, runTotalsSince, sumRunCounters } from "../src/copilot-run-totals.js";

describe("copilot header totals (operator 19/12: a new run does not read 0)", () => {
  it("sums each counter the schema names over every run", () => {
    const shape = { drafted: null, sent: null };
    expect(sumRunCounters(shape, [{ counters: { drafted: 2, sent: 1 } }, { counters: { drafted: 3, sent: 0 } }])).toEqual({ drafted: 5, sent: 1 });
    expect(sumRunCounters(shape, [])).toEqual({ drafted: 0, sent: 0 });
  });
  it("starts the window 24 hours back", () => {
    expect(Date.parse(runTotalsSince(1_000_000_000_000))).toBe(1_000_000_000_000 - RUN_TOTALS_WINDOW_MS);
  });
});
