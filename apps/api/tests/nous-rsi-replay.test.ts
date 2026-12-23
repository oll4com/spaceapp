// Nous RSI replay (plan clipboard:CCIzkVBIbPpG step 3): a candidate's predictions scored by code against the operator's real answers.
import { describe, expect, it } from "vitest";
import type { NousDecision, SpaceNotification } from "@space/contracts";
import { predictionAccuracy } from "../src/nous/predictions.js";
import { cardCase, decisionCase } from "../src/nous/rsi/eval-cases.js";
import { incumbentScores, NOUS_REPLAY_BATCH, NOUS_REPLAY_PROMPT_CHARS, parsePredictions, predictPrompt, replayBatches, replayPredict, replayRate, scorePrediction } from "../src/nous/rsi/replay.js";

const owner = "user:operator";
const decision = (id: string, status: string, recommendation: string, answer: string | null = null, options: string[] = [], optionId?: string) => ({ id, ownerUserId: owner, title: `Title ${id}`, category: "EXTERNAL",
  options, action: null, status, createdAt: "2026-11-01T00:00:00.000Z", answeredAt: "2026-11-03T10:00:00.000Z", recommendation, body: "", answer, refs: optionId ? { prediction: { optionId, confidence: 80 } } : {} }) as unknown as NousDecision;
const card = (id: string, text: string) => ({ id, ownerUserId: owner, source: "NOUS", status: "RESOLVED", title: "Card added?", body: "", createdAt: "2026-11-02T00:00:00.000Z",
  updatedAt: "2026-11-02T02:00:00.000Z", payload: { ask: { question: "Add the card?", options: ["Έγινε", "Όχι τώρα"], recommended: "Έγινε" }, answer: { text, at: "2026-11-02T01:00:00.000Z" } } }) as unknown as SpaceNotification;

const decisions = [
  // Stored with the old «Πρόβλεψη» lines in the text and the answer id in refs (Φ1.3 (3b)): the ids are scored, the lines never shown.
  decision("nous_decision:a", "APPROVED", "Send it. Πρόβλεψη: ναι (90%)", null, [], "approve"),
  decision("nous_decision:b", "DECLINED", "Πρόβλεψη: ναι (60%)", null, [], "approve"),
  decision("nous_decision:c", "DECLINED", "Prediction: no (70%)", "όχι, περίμενε", [], "decline"),
  decision("nous_decision:d", "ANSWERED", "Πρόβλεψη: (α) (80%)", "(β) αύριο", ["(α) τώρα", "(β) αύριο"], "o0"),
  decision("nous_decision:e", "APPROVED", "No prediction here.")
];
const cases = decisions.map((item) => decisionCase(item)!);

describe("Nous RSI replay prompts", () => {
  it("fills each prompt up to the runner's bound, never past it, and refuses a text no card fits with", () => {
    const card = (index: number, body: string) => ({ ownerUserId: "user:operator", kind: "PREDICT", source: `card-${index}`, occurredAt: "2026-11-01T00:00:00.000Z", input: { form: "CARD", title: `Card ${index}`, body, options: [] }, expected: {} }) as unknown as Parameters<typeof replayBatches>[1][number];
    const cards = Array.from({ length: 50 }, (_, index) => card(index, "x".repeat(1300)));
    const batches = replayBatches("Predict.", cards);
    expect(batches.flat().map((item) => item.source)).toEqual(cards.map((item) => item.source));
    expect(batches.every((batch) => predictPrompt("Predict.", batch).length <= NOUS_REPLAY_PROMPT_CHARS)).toBe(true);
    expect(batches[0]!.length).toBeGreaterThan(5);
    // Short cards: the count bound holds.
    expect(replayBatches("Predict.", Array.from({ length: 45 }, (_, index) => card(index, "short"))).map((batch) => batch.length)).toEqual([NOUS_REPLAY_BATCH, NOUS_REPLAY_BATCH, 5]);
    expect(() => replayBatches("y".repeat(NOUS_REPLAY_PROMPT_CHARS), cards)).toThrow(/The text is too long/);
  });
});

describe("Nous RSI replay", () => {
  it("scores a prediction with the scorecard's own matchers", () => {
    // Answer ids; a case stored before them holds "yes", "no" or a label, read only as those exact values.
    expect(scorePrediction(cases[0]!, "approve")).toBe(true);
    expect(scorePrediction(cases[0]!, "yes")).toBe(true);
    expect(scorePrediction(cases[0]!, "decline")).toBe(false);
    expect(scorePrediction(cases[2]!, "decline")).toBe(true);
    expect(scorePrediction(cases[2]!, "όχι")).toBeNull();
    expect(scorePrediction(cases[3]!, "o1")).toBe(true);
    expect(scorePrediction(cases[3]!, "(β) αύριο")).toBe(true);
    expect(scorePrediction(cases[3]!, "o0")).toBe(false);
    expect(scorePrediction(cases[3]!, "(β)")).toBeNull();
    const asked = cardCase(card("notification:a", "Έγινε"))!;
    expect(scorePrediction(asked, "o0")).toBe(true);
    expect(scorePrediction(asked, "Έγινε")).toBe(true);
    expect(scorePrediction(asked, "Όχι τώρα")).toBe(false);
    expect(scorePrediction(asked, null)).toBeNull();
  });

  it("the incumbent's rate over the cases is the daily review's figure for the same decisions", () => {
    const rate = replayRate(incumbentScores(cases));
    expect(rate).toEqual(predictionAccuracy(decisions, [], "2026-11-01T00:00:00.000Z").decisions);
    expect(rate).toEqual({ matched: 2, total: 4 });
  });

  it("shows a candidate the card and never the answer or the incumbent's guess", () => {
    const prompt = predictPrompt("Predict as the operator would.", cases);
    expect(prompt).toContain('"n":1');
    expect(prompt).toContain("Title nous_decision:a");
    expect(prompt).not.toMatch(/Πρόβλεψη|Prediction:|περίμενε|incumbent|APPROVED|DECLINED/);
  });

  it("reads the answer's JSON whatever stands around it and drops entries that are not a prediction", () => {
    const read = parsePredictions('Here you go:\n```json\n[{"n": 1, "prediction": " yes "}, {"n": 2}, {"n": 9, "prediction": "no"}, {"n": 2, "prediction": "no"}, {"n": 2, "prediction": "yes"}, "x"]\n```', 3);
    expect([...read]).toEqual([[1, "yes"], [2, "no"]]);
    expect(parsePredictions("no list here", 3).size).toBe(0);
    expect(parsePredictions("[{broken", 3).size).toBe(0);
  });

  it("asks every case a batch at a time; a card left without a prediction is a miss", async () => {
    const many = Array.from({ length: NOUS_REPLAY_BATCH * 2 + 5 }, (_, index) => decisionCase(decision(`nous_decision:m${index}`, index % 2 ? "DECLINED" : "APPROVED", "Go."))!);
    const prompts: string[] = [];
    const scores = await replayPredict({ model: "cheap", instructions: "Always say yes." }, many, async ({ model, prompt }) => {
      prompts.push(prompt);
      expect(model).toBe("cheap");
      const count = prompt.split("\n").filter((line) => line.startsWith('{"n":')).length;
      // The last card of each batch gets no entry.
      return JSON.stringify(Array.from({ length: count - 1 }, (_, index) => ({ n: index + 1, prediction: "yes" })));
    });
    expect(prompts.length).toBe(3);
    expect(scores.length).toBe(many.length);
    expect(scores.filter((score) => score.prediction === null).map((score) => score.matched)).toEqual([false, false, false]);
    // "yes" is right for the approved half, less the approved cards among the three left out.
    const approved = many.filter((item) => item.expected.status === "APPROVED").map((item) => item.source);
    const left = new Set(scores.filter((score) => score.prediction === null).map((score) => score.source));
    expect(replayRate(scores)).toEqual({ matched: approved.filter((source) => !left.has(source)).length, total: many.length });
  });
});
