import { describe, expect, it } from "vitest";
import { decideStreamingModeration } from "../src/moderation.js";

describe("streaming moderation policy", () => {
  it("uses warning, five minutes, then thirty minutes for repeated abuse", () => {
    expect([0, 1, 2].map(previousStrikes => decideStreamingModeration({ previousStrikes, verdict: "ABUSE" }).decision))
      .toEqual(["WARN", "TIMEOUT_5M", "TIMEOUT_30M"]);
  });
  it("applies a thirty minute timeout to a severe message at once", () => {
    expect(decideStreamingModeration({ previousStrikes: 0, verdict: "SEVERE" })).toMatchObject({ decision: "TIMEOUT_30M", durationSeconds: 1800 });
  });
  it("reserves uncertain cases for review", () => {
    expect(decideStreamingModeration({ previousStrikes: 0, verdict: "AMBIGUOUS" }).decision).toBe("REVIEW");
  });
  it("does nothing to a safe message or without a verdict, whatever the strikes", () => {
    for (const verdict of ["SAFE", null] as const) {
      expect(decideStreamingModeration({ previousStrikes: 2, verdict })).toMatchObject({ decision: "ALLOW", strike: false });
    }
  });
  it("keeps the longest timeout at thirty minutes, however many strikes came before", () => {
    for (const verdict of ["ABUSE", "SEVERE"] as const) {
      expect(decideStreamingModeration({ previousStrikes: 9, verdict })).toMatchObject({ decision: "TIMEOUT_30M", durationSeconds: 1800 });
    }
  });
  it("never escalates an uncertain message of a repeat offender: no strike, no timeout", () => {
    expect(decideStreamingModeration({ previousStrikes: 5, verdict: "AMBIGUOUS" })).toEqual({ decision: "REVIEW", reason: "AMBIGUOUS", strike: false, durationSeconds: null });
  });
  it("counts a warning as a strike without muting, and names a repeat as repeated", () => {
    expect(decideStreamingModeration({ previousStrikes: 0, verdict: "ABUSE" })).toEqual({ decision: "WARN", reason: "ABUSE", strike: true, durationSeconds: null });
    expect(decideStreamingModeration({ previousStrikes: 1, verdict: "ABUSE" })).toEqual({ decision: "TIMEOUT_5M", reason: "REPEATED_ABUSE", strike: true, durationSeconds: 300 });
  });
});
