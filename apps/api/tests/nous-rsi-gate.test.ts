// Nous RSI gate (plan clipboard:CCIzkVBIbPpG step 4): the only judge of a candidate text; HELD_OUT leaves as pass or fail.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { NousDecision } from "@space/contracts";
import { InMemoryNousEvalCasesRepository } from "@space/db";
import { decisionCase } from "../src/nous/rsi/eval-cases.js";
import { candidateHash, createNousGate, gateVerdict, NousGateUnavailable, pairedScores } from "../src/nous/rsi/gate.js";
import type { ReplayRunner } from "../src/nous/rsi/replay.js";

const owner = "user:operator";
// 50 answered decisions, a day apart: the operator approves the EXTERNAL ones and declines the DESTRUCTIVE ones (every third).
const decisions = Array.from({ length: 50 }, (_, index) => ({ id: `nous_decision:${String(index).padStart(2, "0")}`, ownerUserId: owner, title: `Card ${index}`,
  category: index % 3 === 0 ? "DESTRUCTIVE" : "EXTERNAL", options: [], action: null, status: index % 3 === 0 ? "DECLINED" : "APPROVED", createdAt: "2026-10-01T00:00:00.000Z",
  answeredAt: new Date(Date.parse("2026-10-01T10:00:00.000Z") + index * 86_400_000).toISOString(), recommendation: "Go.", body: "", answer: null, refs: {} }) as unknown as NousDecision);
const now = () => Date.parse("2026-12-01T00:00:00.000Z");

/** A model that follows the text it is given: "always yes", or "no to DESTRUCTIVE"; `cheat` answers by a list of known cards. */
const runner = (seen: string[] = []): ReplayRunner => async ({ prompt }) => {
  seen.push(prompt);
  const cards = prompt.split("\n").filter((line) => line.startsWith('{"n":')).map((line) => JSON.parse(line) as { n: number; category: string; title: string });
  const known = /KNOWN: (.*)/.exec(prompt)?.[1]?.split(",") ?? null;
  return JSON.stringify(cards.map((card) => ({ n: card.n, prediction: known ? (known.includes(card.title) ? "no" : "yes") : prompt.startsWith("No to DESTRUCTIVE") && card.category === "DESTRUCTIVE" ? "no" : "yes" })));
};
async function seeded() {
  const cases = new InMemoryNousEvalCasesRepository();
  await cases.add(decisions.map((decision) => decisionCase(decision)!));
  return cases;
}

describe("Nous RSI gate", () => {
  it("counts only the cases two texts differ on, and asks a clear margin", () => {
    const score = (matched: Array<boolean | null>) => matched.map((value, index) => ({ source: `s${index}`, prediction: "yes", matched: value }));
    expect(pairedScores(score([true, false, false, null, true]), score([true, true, true, true, false]))).toEqual({ wins: 2, losses: 1 });
    expect(gateVerdict({ wins: 9, losses: 1 }, { wins: 3, losses: 2 }).accepted).toBe(true);
    // No gain on cards it never met: a tie on HELD_OUT is not enough.
    expect(gateVerdict({ wins: 9, losses: 1 }, { wins: 2, losses: 2 })).toMatchObject({ accepted: false, reason: expect.stringContaining("HELD_OUT") });
    expect(gateVerdict({ wins: 6, losses: 1 }, { wins: 2, losses: 0 })).toMatchObject({ accepted: false, reason: expect.stringContaining("Not clearly better") });
    expect(gateVerdict({ wins: 0, losses: 0 }, { wins: 0, losses: 0 }).accepted).toBe(false);
    expect(gateVerdict({ wins: 9, losses: 1 }, { wins: 1, losses: 3 })).toMatchObject({ accepted: false, reason: expect.stringContaining("HELD_OUT") });
  });

  it("accepts a text that predicts the operator better, never the same text against itself", async () => {
    const seen: string[] = [];
    const recorded: Array<[string, boolean]> = [];
    const gate = createNousGate({ cases: await seeded(), run: runner(seen), now, record: async (_owner, hash, result) => { recorded.push([hash, result.accepted]); } });
    const better = await gate.judge(owner, { current: "Always yes.", candidate: "No to DESTRUCTIVE cards, yes to the rest.", model: "cheap" });
    // 50 cases: 10 VALIDATION, 10 HELD_OUT; "always yes" misses the DESTRUCTIVE ones.
    expect(better).toMatchObject({ accepted: true, heldOut: { passed: true, cases: 10 }, validation: { candidate: { matched: 10, total: 10 }, losses: 0 } });
    expect(better.validation.wins).toBe(10 - better.validation.current.matched);
    // What leaves about HELD_OUT is one fact and its size.
    expect(Object.keys(better.heldOut)).toEqual(["passed", "cases"]);
    // No prompt carries an answer.
    expect(seen.join("\n")).not.toMatch(/APPROVED|DECLINED|incumbent/);
    expect((await gate.judge(owner, { current: "Always yes.", candidate: "Always yes.", model: "cheap" })).accepted).toBe(false);
    // Every run is recorded with its verdict, by the hash the merge queue computes of the same text (trimmed).
    expect(recorded).toEqual([[candidateHash("  No to DESTRUCTIVE cards, yes to the rest.\n"), true], [candidateHash("Always yes."), false]]);
    expect(recorded[0]![0]).toBe(createHash("sha256").update("No to DESTRUCTIVE cards, yes to the rest.").digest("hex"));
  });

  it("refuses a text that learned the VALIDATION answers by heart: it is behind on HELD_OUT", async () => {
    const cases = await seeded();
    const gate = createNousGate({ cases, run: runner(), now });
    const validation = (await gate.replay(owner, { model: "cheap", instructions: "Always yes." }, "VALIDATION")).cases;
    // VALIDATION gives right or wrong per case and nothing else.
    expect(Object.keys(validation[0]!)).toEqual(["source", "matched"]);
    const declined = decisions.filter((decision) => validation.some((score) => score.source === decision.id && score.matched === false)).map((decision) => decision.title);
    // The candidate knows only the VALIDATION cards the operator declined and says yes to every other: it beats "always yes" on every
    // one of them and gains nothing on HELD_OUT.
    const result = await gate.judge(owner, { current: "Always yes.", candidate: `KNOWN: ${declined.join(",")}`, model: "cheap" });
    expect(result.validation).toMatchObject({ wins: declined.length, losses: 0, candidate: { matched: 10, total: 10 } });
    expect(result).toMatchObject({ accepted: false, reason: expect.stringContaining("HELD_OUT"), heldOut: { passed: false } });
    // Against a text that knows the rule it is behind there.
    expect((await gate.judge(owner, { current: "No to DESTRUCTIVE cards, yes to the rest.", candidate: `KNOWN: ${declined.join(",")}`, model: "cheap" })).heldOut.passed).toBe(false);
  });

  it("TRAIN answers each case whole for a reflection; an instance with no model runner says so", async () => {
    const gate = createNousGate({ cases: await seeded(), run: runner(), now });
    const train = await gate.replay(owner, { model: "cheap", instructions: "Always yes." }, "TRAIN");
    expect(train.cases.length).toBe(30);
    expect(train.cases[0]).toMatchObject({ source: "nous_decision:00", prediction: "yes", matched: false, status: "DECLINED", input: { title: "Card 0" } });
    await expect(createNousGate({ cases: await seeded(), run: null, now }).judge(owner, { current: "a", candidate: "b", model: "cheap" })).rejects.toBeInstanceOf(NousGateUnavailable);
  });
});
