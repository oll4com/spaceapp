// Operator 18/12 «διόρθωσε όλα»: Semgrep regex_dos on the slice-36 ticket; the prediction regexes that backtracked are read linearly, same answers.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decisionPredictedOption, PREDICTION_TEXT, predictionLine } from "../src/nous/predictions.js";

const OLD_LINE = /^\s*(?:(?:Πρόβλεψη|Prediction)\s*:\s*)?(.*?)\s*\(?\s*(\d{1,3})\s*%\s*\)?[\s.]*$/isu;
const OLD_TEXT = /\s*(?:Πρόβλεψη|Prediction)\s*:[^\n]*/giu;
const OLD_OPTION = /(?:Πρόβλεψη|Prediction)\s*:\s*([^\n]+?)\s*(?:\(\s*\d{1,3}\s*%\s*\)|$)/imu;
const samples = ["yes (90%)", "Πρόβλεψη: ναι (90%)", "Prediction: no (75 %).", "  yes, but by Friday 60%  ", "option B (1234%)", "maybe (70%) .. ", "line\nnext (5%)",
  "no percent here", "Prediction:  (80%)", "(80%)", "yes ( 9 % )", "x %", "Fix it first.\nΠρόβλεψη: ναι (90%)", "Do X.  Prediction: option B (60%) then", "a\n\n  Prediction: c", ""];
const timed = (run: () => unknown) => { const at = performance.now(); run(); return performance.now() - at; };

describe("prediction regexes read linearly", () => {
  it("predictionLine gives the old one-regex answers", () => {
    for (const text of samples) {
      const old = OLD_LINE.exec(text);
      expect(predictionLine(text), text).toEqual(old ? { answer: old[1], confidence: Number(old[2]) } : null);
    }
  });

  it("PREDICTION_TEXT strips what the old pattern stripped", () => {
    for (const text of samples) expect(text.replace(PREDICTION_TEXT, ""), text).toBe(text.replace(OLD_TEXT, ""));
  });

  it("decisionPredictedOption reads the option the old lazy capture read", () => {
    for (const text of samples.filter((sample) => !/\b(?:yes|no)\b/i.test(sample) && !sample.includes("ναι") && sample !== "Prediction:  (80%)")) {
      const old = OLD_OPTION.exec(text)?.[1]?.trim();
      expect(decisionPredictedOption({ recommendation: text, body: "" }), text).toBe(old ? old.replace(/[.…]+$/u, "").trim().slice(0, 200) || null : null);
    }
    // The one change: a line with only "(N %)" names no option (the lazy capture read "(80%)" as one).
    expect(decisionPredictedOption({ recommendation: "Prediction:  (80%)", body: "" })).toBeNull();
  });

  it("stays fast on long runs of spaces and brackets (the old forms hung or took seconds)", () => {
    const spaces = " ".repeat(20_000);
    expect(timed(() => predictionLine(`a${spaces}(${spaces}1 %${spaces}x`))).toBeLessThan(200);
    expect(timed(() => predictionLine(`a${spaces}(${spaces}`))).toBeLessThan(200);
    expect(timed(() => `x${spaces}y`.replace(PREDICTION_TEXT, ""))).toBeLessThan(200);
    expect(timed(() => decisionPredictedOption({ recommendation: `Prediction: a${spaces}(`, body: `Prediction: b${spaces}x` }))).toBeLessThan(200);
  });
});

it("slice 36's save-repeat-lines.ts reads the exact close advice standing-orders.ts writes (else its hold line falls back to «close it» silently)", () => {
  const orders = readFileSync(new URL("../src/nous/standing-orders.ts", import.meta.url), "utf8");
  expect(orders).toContain(": close it (space_close_pane) or give it its next work`");
  expect(readFileSync(new URL("../src/nous/save-repeat-lines.ts", import.meta.url), "utf8")).toContain(String.raw`/: close it \(space_close_pane\) or give it its next work$/`);
});
