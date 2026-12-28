// Operator 18/12 «διόρθωσε όλα»: Semgrep regex_dos on the slice-36 ticket. Φ1.3 (3b): no prediction is read from text any more; what is left
// of the old lines is the eval cases' redaction of cards stored with them, which must stay linear.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { NousDecision } from "@space/contracts";
import { decisionPredictedOptionId } from "../src/nous/predictions.js";
import { decisionCase } from "../src/nous/rsi/eval-cases.js";
import { saveRepeatLines } from "../src/nous/save-repeat-lines.js";
import { CLOSEOUT_NEXT, SAVED_CLOSE_IT } from "../src/nous/save-request.js";
import { schemas } from "../src/nous/tool-definitions.js";

const samples = ["yes (90%)", "Πρόβλεψη: ναι (90%)", "Prediction: no (75 %).", "  yes, but by Friday 60%  ", "option B (1234%)", "maybe (70%) .. ", "line\nnext (5%)",
  "no percent here", "Prediction:  (80%)", "(80%)", "yes ( 9 % )", "x %", "Fix it first.\nΠρόβλεψη: ναι (90%)", "Do X.  Prediction: option B (60%) then", "a\n\n  Prediction: c", ""];
const timed = (run: () => unknown) => { const at = performance.now(); run(); return performance.now() - at; };
const decision = (recommendation: string, body = ""): NousDecision => ({ id: "nous_decision:r1", ownerUserId: "user:operator", category: "DIRECTION", title: "Which?", body,
  options: ["option B", "c"], recommendation, refs: {}, action: null, status: "ANSWERED", answer: "c", outcome: null, createdAt: "2026-12-01T00:00:00.000Z", answeredAt: "2026-12-01T01:00:00.000Z" });

describe("prediction regexes read linearly", () => {
  it("predictionLine gives the old one-regex answers", () => {
    // The line given as the prediction is no answer id: every old form is refused.
    for (const text of samples) expect(schemas.space_ask_operator.safeParse({ category: "DIRECTION", title: "t", body: "b", recommendation: "r", prediction: text,
      checked: ["Space Memory: nothing on it"] }).success, text).toBe(false);
  });

  it("PREDICTION_TEXT strips what the old pattern stripped", () => {
    // A case cut from a card stored with the old line shows a candidate no «Prediction:» of Nous's.
    for (const text of samples) expect(decisionCase(decision(text, text))!.input.recommendation, text).not.toMatch(/(?:Πρόβλεψη|Prediction)\s*:/u);
  });

  it("decisionPredictedOption reads the option the old lazy capture read", () => {
    // Words in the recommendation or body name no option: only refs.prediction does.
    for (const text of samples) expect(decisionPredictedOptionId(decision(text, text)), text).toBeNull();
  });

  it("stays fast on long runs of spaces and brackets (the old forms hung or took seconds)", () => {
    const spaces = " ".repeat(20_000);
    expect(timed(() => decisionCase(decision(`Prediction: a${spaces}(${spaces}1 %${spaces}x`, `Prediction: b${spaces}x`)))).toBeLessThan(200);
    expect(timed(() => decisionCase(decision(`a${spaces}(${spaces}`, `x${spaces}y`)))).toBeLessThan(200);
  });
});

it("slice 36's save-repeat-lines.ts reads the exact close advice standing-orders.ts writes (else its hold line falls back to «close it» silently)", async () => {
  expect(readFileSync(new URL("../src/nous/standing-orders.ts", import.meta.url), "utf8")).toContain("${SAVED_CLOSE_IT}`");
  const lines = await saveRepeatLines({ saveRepeats: async () => new Map([["pane:a", `saved already (x)${SAVED_CLOSE_IT}`], ["pane:b", `saved already (y)${SAVED_CLOSE_IT}`]]),
    roomCloseouts: async () => [{ pane: { id: "pane:a" }, closable: false, skip: "plan-open" }] } as never, "user:operator", "room:r", ["pane:a", "pane:b"]);
  expect([...lines.values()]).toEqual([`saved already (x); space_close_pane holds it (plan-open): ${CLOSEOUT_NEXT["plan-open"]}`, `saved already (y)${SAVED_CLOSE_IT}`]);
});
