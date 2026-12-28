// Nous RSI evaluation set (plan clipboard:CCIzkVBIbPpG step 2): cases cut from the operator's real answers and corrections.
import { describe, expect, it } from "vitest";
import { NEEDS_YOU_GO_NOW, nousTurnFactsSchema, type NousDecision, type SpaceNotification } from "@space/contracts";
import { InMemoryNousEvalCasesRepository } from "@space/db";
import { cardCase, correctionCases, createNousEvalCases, decisionCase, evalSplit } from "../src/nous/rsi/eval-cases.js";

const owner = "user:operator";
const decision = (id: string, status: string, answeredAt: string | null, patch: Partial<NousDecision> = {}) => ({ id, ownerUserId: owner, title: id, category: "EXTERNAL", options: [],
  action: null, status, createdAt: "2026-11-01T00:00:00.000Z", answeredAt, recommendation: "Send it.\nΠρόβλεψη: ναι (90%)", body: "The mail to Lexroom. Prediction: yes (80%). It is ready.", answer: null,
  refs: { prediction: { optionId: "approve", confidence: 90 } }, ...patch }) as unknown as NousDecision;
const card = (id: string, text: string, patch: Record<string, unknown> = {}, status = "RESOLVED") => ({ id, ownerUserId: owner, source: "NOUS", status, title: "Card added?", body: "Azure asks for a card.",
  createdAt: "2026-11-02T00:00:00.000Z", updatedAt: "2026-11-02T02:00:00.000Z",
  payload: { ask: { question: "Add the card?", options: ["Έγινε", "Όχι τώρα"], recommended: "Έγινε" }, answer: { text, at: "2026-11-02T01:00:00.000Z" }, ...patch } }) as unknown as SpaceNotification;

describe("Nous RSI evaluation set", () => {
  it("a decision the operator answered is a case without Nous's own prediction in what a candidate reads", () => {
    const made = decisionCase(decision("nous_decision:a", "ANSWERED", "2026-11-03T10:00:00.000Z", { answer: "ναι αλλά αύριο" }))!;
    expect(made).toMatchObject({ kind: "PREDICT", source: "nous_decision:a", occurredAt: "2026-11-03T10:00:00.000Z",
      input: { form: "DECISION", recommendation: "Send it.", body: "The mail to Lexroom.  It is ready." },
      expected: { status: "ANSWERED", answer: "ναι αλλά αύριο", incumbent: "approve" } });
    expect(JSON.stringify(made.input)).not.toMatch(/Πρόβλεψη|Prediction/);
    // Still open, cancelled, or approved by a standing grant: not the operator's own answer.
    expect(decisionCase(decision("nous_decision:b", "OPEN", null))).toBeNull();
    expect(decisionCase(decision("nous_decision:c", "CANCELLED", "2026-11-03T10:00:00.000Z"))).toBeNull();
    expect(decisionCase(decision("nous_decision:d", "APPROVED", "2026-11-03T10:00:00.000Z", { answer: "Approved by allowance mail", refs: { answeredBy: "ALLOWANCE" } }))).toBeNull();
  });

  it("a card the operator answered is a case; Space's own answers and a visit still waiting are not", () => {
    expect(cardCase(card("notification:a", "το εβαλα"))).toMatchObject({ kind: "PREDICT", source: "notification:a", occurredAt: "2026-11-02T01:00:00.000Z",
      input: { form: "CARD", question: "Add the card?", options: ["Έγινε", "Όχι τώρα"] }, expected: { answer: "το εβαλα", incumbent: "Έγινε" } });
    expect(cardCase(card("notification:b", "Έγινε", { recommendedDefault: true }))!.expected.incumbent).toBeNull();
    for (const by of ["ALWAYS", "TIMING", "HANDLED", "NEVER_BUY", "LEARNED"]) expect(cardCase(card("notification:c", "Έγινε", { answer: { text: "Έγινε", by } })), by).toBeNull();
    expect(cardCase(card("notification:d", NEEDS_YOU_GO_NOW, {}, "OPEN"))).toBeNull();
    expect(cardCase({ ...card("notification:e", "x"), payload: {} } as SpaceNotification)).toBeNull();
  });

  it("the split is by time and only ages a case towards TRAIN", () => {
    const cases = Array.from({ length: 10 }, (_, index) => ({ source: `s${index}`, occurredAt: `2026-11-${String(index + 1).padStart(2, "0")}T00:00:00.000Z` }));
    const first = evalSplit(cases, "2026-11-10T00:00:00.000Z");
    expect([first.TRAIN.length, first.VALIDATION.map((item) => item.source), first.HELD_OUT.map((item) => item.source)]).toEqual([6, ["s6", "s7"], ["s8", "s9"]]);
    // A run started on the 5th never sees what happened later.
    expect(evalSplit(cases, "2026-11-05T00:00:00.000Z").HELD_OUT.map((item) => item.source)).toEqual(["s4"]);
    const later = evalSplit([...cases, ...Array.from({ length: 10 }, (_, index) => ({ source: `t${index}`, occurredAt: `2026-11-${index + 11}T00:00:00.000Z` }))], "2026-11-30T00:00:00.000Z");
    expect(later.TRAIN.map((item) => item.source)).toEqual(expect.arrayContaining(["s8", "s9"]));
    expect(later.HELD_OUT.every((item) => item.source.startsWith("t"))).toBe(true);
  });

  it("a sync adds each case once, reads corrections from the newest one on, and counts per kind and split", async () => {
    const repository = new InMemoryNousEvalCasesRepository();
    const fact = (turnId: string, endedAt: string, correction: boolean) => nousTurnFactsSchema.parse({ turnId, ownerUserId: owner, reason: "OPERATOR", status: "DONE", tools: {}, planPoints: 0,
      outcomes: [{ summary: `said ${turnId}`, outcome: "SELF", ...(correction ? { correction: true } : {}) }], startedAt: endedAt, endedAt });
    const decisions = Array.from({ length: 9 }, (_, index) => decision(`nous_decision:${index}`, "APPROVED", `2026-11-0${index + 1}T10:00:00.000Z`));
    const asked: string[] = [];
    const evalCases = createNousEvalCases({ repository, decisions: async () => decisions, cards: async () => [card("notification:a", "το εβαλα")],
      turnFacts: async (_owner, since) => { asked.push(since); return [fact("turn-1", "2026-11-04T00:00:00.000Z", true), fact("turn-2", "2026-11-05T00:00:00.000Z", false)]; },
      now: () => Date.parse("2026-11-20T00:00:00.000Z") });

    expect(await evalCases.sync(owner)).toBe(11);
    expect(await evalCases.sync(owner)).toBe(0);
    // The first sync reads 30 days back, the next from the newest correction.
    expect(asked).toEqual(["2026-10-21T00:00:00.000Z", "2026-11-04T00:00:00.000Z"]);
    expect(correctionCases([fact("turn-1", "2026-11-04T00:00:00.000Z", true)])[0]).toMatchObject({ source: "turn-1#0", expected: { summary: "said turn-1" } });
    expect(await evalCases.counts(owner)).toEqual({ PREDICT: { TRAIN: 6, VALIDATION: 2, HELD_OUT: 2 }, TOOL: { TRAIN: 0, VALIDATION: 0, HELD_OUT: 0 }, CORRECTION: { TRAIN: 1, VALIDATION: 0, HELD_OUT: 0 } });
    // A case is never rewritten: the operator's first answer stays the label.
    decisions[0] = decision("nous_decision:0", "DECLINED", "2026-11-01T10:00:00.000Z");
    await evalCases.sync(owner);
    expect((await repository.list(owner, "PREDICT"))[0]!.expected.status).toBe("APPROVED");
  });
});
