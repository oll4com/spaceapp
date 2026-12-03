// Nous RSI weekly search (plan clipboard:CCIzkVBIbPpG steps 6, 8, 12): one backlog piece a module a week, only where the gate could accept.
import { describe, expect, it } from "vitest";
import { isoWeek, rsiPieces, NOUS_RSI_MIN_VALIDATION, NOUS_RSI_REPLAY_MODEL } from "../src/nous/rsi/optimise.js";
import { NOUS_PROMPT_MODULES } from "../src/nous/rsi/prompt-modules.js";

const now = Date.parse("2026-11-28T09:00:00.000Z");
const cases = { TRAIN: 600, VALIDATION: 200, HELD_OUT: 200 };

describe("Nous RSI weekly search", () => {
  it("names the ISO week, across a year's end", () => {
    expect(isoWeek(now)).toBe("2026-W48");
    expect(isoWeek(Date.parse("2026-11-29T23:59:59Z"))).toBe("2026-W48");
    expect(isoWeek(Date.parse("2026-11-30T00:00:00Z"))).toBe("2026-W49");
    // 1 January 2027 is a Friday: still the last week of 2026; 4 January starts week 1.
    expect(isoWeek(Date.parse("2027-01-01T12:00:00Z"))).toBe("2026-W53");
    expect(isoWeek(Date.parse("2027-01-04T00:00:00Z"))).toBe("2027-W01");
  });

  it("hands out one piece a module a week: the same key all week, a new one the next", () => {
    const [piece, ...rest] = rsiPieces({ enabled: true, modules: NOUS_PROMPT_MODULES, cases, now });
    expect(rest).toEqual([]);
    expect(piece!.key).toBe("rsi:predict-operator:2026-W48");
    expect(rsiPieces({ enabled: true, modules: NOUS_PROMPT_MODULES, cases, now: now + 86_400_000 })[0]!.key).toBe(piece!.key);
    expect(rsiPieces({ enabled: true, modules: NOUS_PROMPT_MODULES, cases, now: now + 3 * 86_400_000 })[0]!.key).toBe("rsi:predict-operator:2026-W49");
    // The pane proposes; every score comes from the API's commands, on the one model, and only an accepted text is submitted.
    expect(piece!.text).toContain(`rsi-replay <file> model=${NOUS_RSI_REPLAY_MODEL} split=TRAIN`);
    expect(piece!.text).toContain(`rsi-gate <current-file> <candidate-file> model=${NOUS_RSI_REPLAY_MODEL}`);
    expect(piece!.text).toMatch(/Not accepted: change nothing/);
    expect(piece!.text).not.toMatch(/HELD_OUT|held.out/i);
  });

  it("hands out nothing when the switch is off or the gate could not accept anything", () => {
    expect(rsiPieces({ enabled: false, modules: NOUS_PROMPT_MODULES, cases, now })).toEqual([]);
    expect(rsiPieces({ enabled: true, modules: NOUS_PROMPT_MODULES, cases: { ...cases, VALIDATION: NOUS_RSI_MIN_VALIDATION - 1 }, now })).toEqual([]);
    expect(rsiPieces({ enabled: true, modules: NOUS_PROMPT_MODULES, cases: { ...cases, HELD_OUT: 0 }, now })).toEqual([]);
    expect(rsiPieces({ enabled: true, modules: NOUS_PROMPT_MODULES, cases: { TRAIN: 0, VALIDATION: 10, HELD_OUT: 10 }, now })).toEqual([]);
  });
});
