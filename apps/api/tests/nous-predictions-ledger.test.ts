import { describe, expect, it, vi } from "vitest";
import { NEEDS_YOU_CHECK_AGAIN, NEEDS_YOU_GO_NOW, NEEDS_YOU_LATER_TODAY, type NousDecision } from "@space/contracts";
import { InMemoryNousRepository } from "@space/db";
import { autoAnswered, cardAnswerMatched, cardOptionMatched, cardTextMatched, decisionAnsweredOptionId, decisionPredictedOptionId, decisionPredictionMatched, predictionAccuracy } from "../src/nous/predictions.js";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NousLedgerRow } from "@space/db";
import { DECISION_RULES_NOTE, mirrorLedger, syncRailLedger } from "../src/nous/rail-ledger.js";
import { createNousService, type NousServiceDeps } from "../src/nous/service.js";
import { schemas } from "../src/nous/tool-definitions.js";
import { localDayHour, operatorAsksByDay } from "../src/nous/daily-review.js";
import { nousScoreErrors } from "../src/nous/score.js";

const owner = "user:operator";
const decision = (extra: Partial<NousDecision>): NousDecision => ({ id: "nous_decision:d1", ownerUserId: owner, category: "DIRECTION", title: "Which way?", body: "", options: [],
  recommendation: null, refs: {}, action: null, status: "OPEN", answer: null, outcome: null, createdAt: "2026-10-28T10:00:00.000Z", answeredAt: null, ...extra });

describe("decision ledger: option predictions and the copilot rails (R11-3)", () => {
  it("reads a prediction that names an option and scores it against the recommended option or the operator's words", () => {
    // Φ1.3 (3b): a prediction is an answer id; one stored before the ids reads only as its exact value ("yes", "no", an option's label).
    const asked = (prediction: Record<string, unknown>, extra: Partial<NousDecision> = {}) => decision({ options: ["(α) Lab", "(β) Shop"], refs: { prediction } as never, ...extra });
    expect(decisionPredictedOptionId(asked({ optionId: "o1", confidence: 80 }))).toBe("o1");
    expect(decisionPredictedOptionId(asked({ answer: "(β) Shop", confidence: 80 }))).toBe("o1");
    expect(decisionPredictedOptionId(asked({ answer: "β", confidence: 80 }))).toBeNull();
    expect(decisionPredictedOptionId(asked({ answer: "yes", confidence: 80 }))).toBeNull();
    expect(decisionPredictedOptionId(decision({ refs: { prediction: { optionId: "approve", confidence: 80 } } as never }))).toBe("approve");
    expect(decisionPredictedOptionId(decision({ refs: { prediction: { answer: "no", confidence: 80 } } as never }))).toBe("decline");
    // The operator's choice is the status, or the option label the server stored ("<label>" or "<label>: <note>"); their own words choose nothing.
    expect(decisionAnsweredOptionId(asked({}, { status: "ANSWERED", answer: "(β) Shop: this week" }))).toBe("o1");
    expect(decisionAnsweredOptionId(asked({}, { status: "ANSWERED", answer: "β" }))).toBeNull();
    expect(decisionAnsweredOptionId(asked({}, { status: "DECLINED", answer: "not now" }))).toBe("decline");
    expect(decisionAnsweredOptionId(decision({ status: "APPROVED" }))).toBe("approve");
    expect(decisionPredictionMatched(asked({ optionId: "o1", confidence: 80 }, { status: "ANSWERED", answer: "(β) Shop" }))).toBe(true);
    expect(decisionPredictionMatched(asked({ optionId: "o0", confidence: 80 }, { status: "ANSWERED", answer: "(β) Shop" }))).toBe(false);
    expect(decisionPredictionMatched(asked({ optionId: "o0", confidence: 80 }, { status: "ANSWERED", answer: "ναι, το lab" }))).toBeNull();
    // 16/12 2847b4ce (Statuta) and 6 more of that week: options beside an action have no button, so the Approve that ran it was charged as a miss of "o0".
    const action = { type: "PANE_TEXT", roomId: "room:a", paneId: "pane:a", text: "Send it.", mode: "PROMPT" } as NousDecision["action"];
    expect(decisionPredictionMatched(asked({ optionId: "o0", confidence: 90 }, { action, status: "APPROVED" }))).toBeNull();
    expect(decisionPredictionMatched(asked({ optionId: "o0", confidence: 90 }, { action, status: "DECLINED" }))).toBe(false);
    expect(decisionPredictionMatched(asked({ optionId: "approve", confidence: 90 }, { action, status: "APPROVED" }))).toBe(true);
    expect(decisionPredictionMatched(asked({ optionId: "decline", confidence: 90 }, { action, status: "APPROVED" }))).toBe(false);
    const at = "2026-10-28T11:00:00.000Z";
    const scored = predictionAccuracy([
      asked({ optionId: "o0", confidence: 70 }, { status: "ANSWERED", answer: "(β) Shop", answeredAt: at }),
      asked({ optionId: "o1", confidence: 80 }, { status: "ANSWERED", answer: "(β) Shop: today", answeredAt: at }),
      decision({ refs: { prediction: { optionId: "approve", confidence: 90 } }, status: "APPROVED", answeredAt: at }),
      asked({ optionId: "o0", confidence: 70 }, { status: "ANSWERED", answer: "something else", answeredAt: at })], [], "2026-10-28T00:00:00.000Z");
    expect(scored.decisions).toEqual({ matched: 2, total: 3 });
  });

  it("scores a card by the option the operator chose, a note with it or not, and leaves Space's own answers out (R19-3)", () => {
    // 30/10 scorecard: cards 22 of 40 while the ledger counted "<option>: <note>" answers as matches.
    const card = (text: string, by?: string) => ({ id: `n:${text}`, updatedAt: "2026-10-30T01:00:00.000Z",
      payload: { ask: { question: "When?", options: ["Now, one by one", "Tomorrow"], recommended: "Now, one by one" }, answer: { text, at: "2026-10-30T01:00:00.000Z", ...(by ? { by } : {}) } } });
    const cards = [card("Now, one by one"), card("Now, one by one: start with Upwork"), card("Tomorrow"), card("Tomorrow: after 10"), card("Now, one by one", "TIMING"), card("Now, one by one", "ALWAYS"),
      { id: "n:default", updatedAt: "2026-10-30T01:00:00.000Z", payload: { recommendedDefault: true, ask: { question: "Plan wait?", options: ["Done", "Need help from an agent", "Not now"], recommended: "Need help from an agent" }, answer: { text: "Done", at: "2026-10-30T01:00:00.000Z" } } }];
    expect(cardAnswerMatched(cards[6] as never, "2026-10-30T00:00:00.000Z")).toBeNull();
    expect(predictionAccuracy([], cards as never, "2026-10-30T00:00:00.000Z").cards).toEqual({ matched: 2, total: 4 });
  });

  it("Φ1.3: a card is scored by its option id: the recommended option a match, another option a miss, no option or no recommendation unscored", () => {
    const ask = { options: ["Card added", "Skip"], recommended: "Card added" };
    expect([cardOptionMatched(ask, "o0"), cardOptionMatched(ask, "o1"), cardOptionMatched(ask, null), cardOptionMatched({ options: ask.options }, "o0")]).toEqual([true, false, null, null]);
    // A recommended option the card does not list has no id, so nothing is scored against it.
    expect(cardOptionMatched({ options: ask.options, recommended: "Later" }, "o0")).toBeNull();
  });

  it("Φ1.3: words are never read for a yes: the R21/R38 phrasings that a word list once read as the option stay unscored; a stored pick keeps its match", () => {
    // R21-pred-1 (ledger 166, 168) and R38 (findings 20261102-card-prediction): Nous records what such words choose (space_record_operator_answer).
    const words: Array<[string[], string, string]> = [
      [["Card added", "Skip"], "Card added", "ειναι ετοιμο εβαλα καρτα -- προχωρησε την χρεωση"],
      [["Installed, download works", "Still fails"], "Installed, download works", "ναι δουλεψε μια χαρα"],
      [["I'll type it", "Fill it myself", "Skip"], "I'll type it", "10260"],
      [["Έχω τον κωδικό", "Δεν μπορώ να πάρω SMS"], "Δεν μπορώ να πάρω SMS", "λογω διακοπως και των 2 αριθμων δεν μπορώ να λαβω κανενα sms"],
      [["Ναι, όλα Όχι", "Κάποιο Ναι"], "Ναι, όλα Όχι", "ναι σε ολα απλα να υπαρχουν διαφορετικα needs you για καθε δουλεια!!"]
    ];
    for (const [options, recommended, text] of words) expect(cardTextMatched({ options, recommended }, text), text).toBeNull();
    // An answer stored as another option's label (findings rows 3, 11, 13, 15, 46, 56, 57) stays a miss; the recommended one, alone or with a note, a match.
    const picks: Array<[string[], string, string, boolean]> = [
      [["Yes, I made it", "No: delete it and change the Robot password"], "No: delete it and change the Robot password", "Yes, I made it", false],
      [["Installed", "Download failed"], "Installed", "Download failed", false],
      [["Done", "Failed", "Need links/steps"], "Done", "Need links/steps", false],
      [["Yes, submit", "No, skip"], "Yes, submit", "Yes, submit", true],
      [["Yes, submit", "No, skip"], "Yes, submit", "Yes, submit: after lunch", true]
    ];
    for (const [options, recommended, text, matched] of picks) expect(cardTextMatched({ options, recommended }, text), text).toBe(matched);
  });

  it("Φ1.3: Greek done words and an «I send it» value (R60) are words, unscored; an option's own label stays a pick", () => {
    const words: Array<[string[], string, string]> = [
      [["Go now", "Αργότερα"], "Go now", "στο προσθεσα"],
      [["Ναι, το αλλάζω τώρα", "Όχι ακόμα"], "Ναι, το αλλάζω τώρα", "τον αλλαξα για δες τωρα"],
      [["Στέλνω ελληνικό IBAN + ΑΦΜ", "Revolut (+ ΑΦΜ)"], "Στέλνω ελληνικό IBAN + ΑΦΜ", "ΑΦΜ 000000000 IBAN GR00 0000 0000 0000 0000 0000 000"]
    ];
    for (const [options, recommended, text] of words) expect(cardTextMatched({ options, recommended }, text), text).toBeNull();
    expect(cardTextMatched({ options: ["Στέλνω ελληνικό IBAN + ΑΦΜ", "Revolut (+ ΑΦΜ)"], recommended: "Στέλνω ελληνικό IBAN + ΑΦΜ" }, "Revolut (+ ΑΦΜ)")).toBe(false);
  });

  it("Φ1.3: on a Go now or Check again card only the option itself is scored; arriving, finishing or recheck words (2026-11-16/25 REVIEW) are unscored", () => {
    const goNowAsk = { recommended: NEEDS_YOU_GO_NOW, options: [NEEDS_YOU_GO_NOW, "Failed", "Need links/steps"] };
    expect([cardTextMatched(goNowAsk, NEEDS_YOU_GO_NOW), cardTextMatched(goNowAsk, "Failed")]).toEqual([true, false]);
    for (const text of ["ανοιξε σελιδα και δωσε μου focus", "συνεχισε", "μπήκα", "signed in", "ελενξε το ξανα", "τα εχω κανει ολα!!"]) expect(cardTextMatched(goNowAsk, text), text).toBeNull();
    const checkAsk = { recommended: NEEDS_YOU_CHECK_AGAIN, options: [NEEDS_YOU_GO_NOW, NEEDS_YOU_CHECK_AGAIN, NEEDS_YOU_LATER_TODAY] };
    expect([cardTextMatched(checkAsk, NEEDS_YOU_CHECK_AGAIN), cardTextMatched(checkAsk, NEEDS_YOU_GO_NOW), cardTextMatched(checkAsk, "already done")]).toEqual([true, false, null]);
  });

  it("Φ1.3: a card's stored option id wins over its text (ledger 1608 «τον εφτιαξα» is scored by the option Nous recorded, not by the words)", () => {
    const card = (optionId?: string) => ({ id: `n:${optionId ?? "none"}`, status: "ACKED", updatedAt: "2026-11-17T01:00:00.000Z",
      payload: { ask: { question: "Account made?", options: ["Έγινε", "Αργότερα"], recommended: "Έγινε" }, answer: { text: "ειναι εοτιμο ςο λογαριασμος τον εφτιαξα", at: "2026-11-17T01:00:00.000Z", ...(optionId ? { optionId } : {}) } } });
    const since = "2026-11-17T00:00:00.000Z";
    expect([cardAnswerMatched(card("o0") as never, since), cardAnswerMatched(card("o1") as never, since), cardAnswerMatched(card() as never, since)]).toEqual([true, false, null]);
  });

  it("an answer Space gave by any standing rule is never scored as the operator's", () => {
    const card = (by?: string) => ({ id: "n:1", status: "ACKED", updatedAt: "2026-12-21T01:00:00.000Z",
      payload: { ask: { options: ["Approve", "Decline"], recommended: "Approve" }, answer: { text: "Approve", optionId: "o0", at: "2026-12-21T01:00:00.000Z", ...(by ? { by } : {}) } } });
    const cards = [undefined, "ALWAYS", "TIMING", "HANDLED", "NEVER_BUY", "LEARNED"].map(card);
    expect(predictionAccuracy([], cards as never, "2026-12-21T00:00:00.000Z").cards).toEqual({ matched: 1, total: 1 });
  });

  it("R38: a Go now visit is scored once its card stops waiting, by the answer it ended with", () => {
    const card = (status: string, text: string) => ({ id: `n:${status}:${text}`, status, updatedAt: "2026-11-02T01:00:00.000Z",
      payload: { ask: { question: "Sign in to NVIDIA", options: ["Go now", "Failed", "Need links/steps"], recommended: "Go now" }, answer: { text, at: "2026-11-02T01:00:00.000Z" } } });
    const since = "2026-11-02T00:00:00.000Z";
    expect(cardAnswerMatched(card("READ", "Go now") as never, since)).toBeNull();
    // Read from the status, not the words: nothing on a card that still waits is a result.
    expect(cardAnswerMatched(card("OPEN", "Failed") as never, since)).toBeNull();
    expect(cardAnswerMatched(card("RESOLVED", "Go now") as never, since)).toBe(true);
    expect(cardAnswerMatched(card("ACKED", "Failed") as never, since)).toBe(false);
    expect(cardAnswerMatched(card("ACKED", "Need links/steps") as never, since)).toBe(false);
    // Daily Nous errors 1/12 (31d13a2a): the page watch's "Answered in the page" is the operator acting there, so Go now matched.
    const inPage = card("ACKED", 'Answered in the page: https://www.fiverr.com/verification/user ("It needs a human touch")');
    // Φ1.3: free text without an option id or a typed route is not scored by its words.
    expect(cardAnswerMatched(inPage as never, since)).toBeNull();
    (inPage.payload.answer as Record<string, unknown>).routed = "PAGE";
    expect(cardAnswerMatched(inPage as never, since)).toBe(true);
  });

  it("writes an option prediction and its match into the ledger when the operator answers", async () => {
    const repository = new InMemoryNousRepository();
    const service = createNousService({ repository, runner: async () => ({ text: "ok", isError: false }), world: async () => ({ text: "world", overview: {} }),
      settings: async () => ({ enabled: false, maxTurnsPerHour: 20 }), notifications: { raise: vi.fn(async () => null), resolve: vi.fn(async () => 0) }, executeAction: vi.fn() } as unknown as NousServiceDeps);
    const asked = await service.ask({ ownerUserId: owner, category: "DIRECTION", title: "Which plan?", body: "(α) fast (β) safe (γ) both", options: ["(α)", "(β)", "(γ)"],
      recommendation: "Both.", refs: { prediction: { optionId: "o2", confidence: 75 } }, action: null }, { checked: ["The plan map"] });
    await service.answer(owner, asked.id, { answer: "ANSWER", optionId: "o2" });
    expect((await repository.listLedger(owner, "2000-01-01T00:00:00.000Z"))[0]).toMatchObject({ source: "NOUS_DECISION", predicted: "o2", answer: "ANSWERED: (γ)", match: true });
    await service.idle(owner);
  });

  it("goal 7365014c step 2: scores a predicted written answer by its yes or no and its words, and counts it in the accuracy", () => {
    // 6/11 measurement: 26 of 42 misses were written answers ("yes, but sooner"). Φ1.3 (3b): a written prediction stored before the ids is not scored
    // by its words; a written answer with no option is the operator's message to Nous, so neither counts in the accuracy.
    const predicted = "ναι, αλλά όλα μέσα σε μία εβδομάδα";
    const written = { refs: { prediction: { answer: predicted, confidence: 70, written: true as const } } };
    expect(decisionPredictedOptionId(decision(written))).toBeNull();
    const at = "2026-11-06T11:00:00.000Z";
    expect(predictionAccuracy([decision({ ...written, status: "ANSWERED", answer: "ναι αλλά όλα σε μία εβδομάδα", answeredAt: at }),
      decision({ ...written, id: "nous_decision:d2", status: "APPROVED", answer: null, answeredAt: at })], [], "2026-11-06T00:00:00.000Z").decisions).toEqual({ matched: 0, total: 0 });
  });

  it("14/11: a yes or no prediction matches a written answer that leads with the same yes or no (13-14/11 ledger phrasings)", () => {
    // Φ1.3 (3b): a yes or no is the button the operator pressed; written words, whatever they lead with, are not scored.
    const at = "2026-11-14T01:00:00.000Z";
    const yes = { refs: { prediction: { optionId: "approve" as const, confidence: 85 } } };
    expect(predictionAccuracy([decision({ ...yes, status: "APPROVED", answer: null, answeredAt: at }),
      decision({ ...yes, id: "nous_decision:d2", status: "DECLINED", answer: "Όχι τώρα: το GitHub μένει", answeredAt: at }),
      decision({ ...yes, id: "nous_decision:d3", status: "ANSWERED", answer: "Ναι, 12:15 στο PC μου", answeredAt: at })], [], "2026-11-14T00:00:00.000Z").decisions)
      .toEqual({ matched: 1, total: 2 });
  });

  it("goal 7365014c step 2: the server marks couldHaveDecided on a send May send covers, never on another decision", async () => {
    // 6/11 measurement: couldHaveDecided read 0 because only the operator's feedback button set it.
    const repository = new InMemoryNousRepository();
    let maySend = false;
    const service = createNousService({ repository, runner: async () => ({ text: "ok", isError: false }), world: async () => ({ text: "world", overview: {} }),
      settings: async () => ({ enabled: false, maxTurnsPerHour: 20, maySend }), notifications: { raise: vi.fn(async () => null), resolve: vi.fn(async () => 0) },
      executeAction: vi.fn(async () => "sent") } as unknown as NousServiceDeps);
    const send = await service.ask({ ownerUserId: owner, category: "EXTERNAL", title: "Send the reply", body: "To Anna", options: [], recommendation: "",
      refs: { prediction: { optionId: "approve", confidence: 90 }, sendKind: "mail-reply" }, action: { type: "SPACE_CONTROL", roomId: "room:r1", actions: [{ kind: "pane", operation: "prompt", text: "send it", target: { paneIds: ["pane:p1"] } }] } });
    const other = await service.ask({ ownerUserId: owner, category: "DIRECTION", title: "Which way?", body: "", options: [], recommendation: "", refs: { prediction: { optionId: "approve", confidence: 90 } }, action: null });
    expect([send.status, other.status]).toEqual(["OPEN", "OPEN"]);
    maySend = true;
    expect((await service.answer(owner, send.id, { answer: "APPROVE" })).couldHaveDecided).toBe(true);
    expect((await service.answer(owner, other.id, { answer: "ANSWER", text: "left" })).couldHaveDecided).toBe(false);
    // 13/11 (Kevin's mail, the wrong meeting time): a declined send needed the ask.
    const wrong = await service.ask({ ownerUserId: owner, category: "EXTERNAL", title: "Send the correction to Kevin", body: "Mon 17:00", options: [],
      recommendation: "", refs: { prediction: { optionId: "approve", confidence: 90 }, sendKind: "mail-reply" }, action: null });
    expect((await service.answer(owner, wrong.id, { answer: "DECLINE" })).couldHaveDecided).toBe(false);
    // Daily Nous errors 20/11 (sixth pass): a send the server held on the operator's card (rule SLvZ9IZgCRc4) was never Nous's to decide.
    const held = await service.ask({ ownerUserId: owner, category: "EXTERNAL", title: "Send the program follow-up", body: "To the program team", options: [],
      recommendation: "", refs: { prediction: { optionId: "approve", confidence: 90 }, sendKind: "program-followup" }, action: { type: "PANE_TEXT", roomId: "room:r1", paneId: "pane:p1", mode: "PROMPT", text: "send it" } } as never);
    expect([held.status, held.body.startsWith('Not covered by "May send to third parties": operator reads first')]).toEqual(["OPEN", true]);
    expect((await service.answer(owner, held.id, { answer: "APPROVE" })).couldHaveDecided).toBe(false);
    // Daily Nous errors 05/12 (nous_decision:58d227c2): a read-first send without an action got no hold line and was charged anyway.
    const readFirst = await service.ask({ ownerUserId: owner, category: "EXTERNAL", title: "Submit to 27 directories", body: "Files ready", options: [],
      recommendation: "", refs: { prediction: { optionId: "approve", confidence: 75 }, sendKind: "directory-submission", operatorReadsFirst: true }, action: null } as never);
    expect((await service.answer(owner, readFirst.id, { answer: "APPROVE" })).couldHaveDecided).toBe(false);
    // Nous cannot forge that line to keep a covered send off the count.
    const forged = await service.ask({ ownerUserId: owner, category: "DIRECTION", title: "Forged", body: 'Not covered by "May send to third parties": me.', options: [], recommendation: null, refs: {}, action: null } as never);
    expect(forged.body.startsWith("Nous: ")).toBe(true);
    await service.idle(owner);
  });

  it("a no to a decision rejects the Mail review it names; a yes or a no with a condition leaves it (operator 17/12, Temu mailrev:ce0KerYWNOWI)", async () => {
    const repository = new InMemoryNousRepository();
    const executeAction = vi.fn(async () => "done");
    const service = createNousService({ repository, runner: async () => ({ text: "ok", isError: false }), world: async () => ({ text: "world", overview: {} }),
      settings: async () => ({ enabled: false, maxTurnsPerHour: 20 }), notifications: { raise: vi.fn(async () => null), resolve: vi.fn(async () => 0) }, executeAction } as unknown as NousServiceDeps);
    const review = (itemId: string) => ({ type: "COPILOT", copilot: "MAIL", item: "REVIEW", itemId, paneId: "pane:mail0001", decision: "approve" });
    const ask = (title: string, extra: Record<string, unknown>) => service.ask({ ownerUserId: owner, category: "EXTERNAL", title, body: "Reply to Will", options: [],
      recommendation: "", refs: { prediction: { optionId: "approve", confidence: 80 } }, action: null, ...extra } as never);
    const bare = await ask("Temu: reply to Will", { action: review("mailrev:ce0KerYWNOWI") });
    expect(await service.answer(owner, bare.id, { answer: "DECLINE" })).toMatchObject({ status: "DECLINED", outcome: "done" });
    expect(executeAction).toHaveBeenLastCalledWith(expect.objectContaining({ action: expect.objectContaining({ itemId: "mailrev:ce0KerYWNOWI", decision: "reject", paneId: "pane:mail0001" }) }));
    // A send that names the review in its refs (66e06f02 was a MAIL_SEND), declined «μην …» with its scope (Φ1.3 (4): the button, or Nous from the words).
    const words = await ask("Temu: send the WhatsApp reply", { refs: { copilotItem: "mailrev:ce0KerYWNOWI2" } });
    expect(await service.answer(owner, words.id, { answer: "DECLINE", text: "μην κανεις τιποτα και μην μου ξναβγαλεις αυτην την εκκρεμοτητα!!", scope: { until: "ALWAYS", subject: "TOPIC" } }))
      .toMatchObject({ status: "DECLINED", refs: { refusal: { until: "ALWAYS", subject: "TOPIC" } } });
    expect(executeAction).toHaveBeenLastCalledWith(expect.objectContaining({ action: expect.objectContaining({ itemId: "mailrev:ce0KerYWNOWI2", decision: "reject", paneId: null }) }));
    expect(executeAction).toHaveBeenCalledTimes(2);
    // The same words without a scope are only words: nothing is read from them, nothing rejected; a yes takes no scope.
    const unread = await ask("Temu: send the WhatsApp reply once more", { refs: { copilotItem: "mailrev:ce0KerYWNOWI3" } });
    await service.answer(owner, unread.id, { answer: "ANSWER", text: "μην κανεις τιποτα και μην μου ξναβγαλεις αυτην την εκκρεμοτητα!!" });
    expect(executeAction).toHaveBeenCalledTimes(2);
    const yes = await ask("Temu: reply to Will at last", { action: review("mailrev:yes0000001") });
    await expect(service.answer(owner, yes.id, { answer: "APPROVE", scope: { until: "DAY", subject: "ACTION" } })).rejects.toThrow("Only a no has a scope.");
    const condition = await ask("Temu: reply to Will again", { action: review("mailrev:other00001") });
    await service.answer(owner, condition.id, { answer: "DECLINE", text: "No: change the tone first" });
    expect(executeAction).toHaveBeenCalledTimes(2);
    await service.idle(owner);
  });

  it("appends the operator's rail answers to the ledger once each", async () => {
    // 28/10: the ledger held 43 rows while the day's answers were 48 (the rails' own answers never reached it).
    const repository = new InMemoryNousRepository();
    const answers = vi.fn(async () => [
      { source: "Mail Copilot", id: "mailevt:review0001", type: "REVIEW_DECIDED", decision: "approve", title: "You approved the reply; it was sent", at: "2026-10-28T10:00:00.000Z" },
      { source: "Job Copilot", id: "jobevt:answer0001", type: "ANSWERED", decision: "answered", title: "You answered: 10260", at: "2026-10-28T10:05:00.000Z" }]);
    const now = Date.parse("2026-10-28T12:00:00.000Z");
    expect(await syncRailLedger(owner, answers, repository, now)).toBe(2);
    expect(await syncRailLedger(owner, answers, repository, now + 600_000)).toBe(0);
    expect((await repository.listLedger(owner, "2000-01-01T00:00:00.000Z")).map(({ source, kind, answer, ref, match }) => [source, kind, answer, ref, match])).toEqual(expect.arrayContaining([
      ["RAIL:Mail Copilot", "REVIEW_DECIDED", "approve", "Mail Copilot:mailevt:review0001", null], ["RAIL:Job Copilot", "ANSWERED", "answered", "Job Copilot:jobevt:answer0001", null]]));
    expect(answers).toHaveBeenLastCalledWith(owner, new Date(now + 600_000 - 24 * 3_600_000).toISOString());
  });
});

describe("Daily Nous errors 4/12: a one-time code typed as the answer of a card that asks for it", () => {
  it("a code typed on a card is no option: unscored, never read as the option done (Φ1.3)", () => {
    // 270d9406 (29/11): the AWS MFA card «Το έκανα» answered with the 6 digits; a code ask types codes into the pane (R27-3), and words are not scored.
    const options = ["Το έκανα", "Not now", "Κάν' το εσύ", "Απέτυχε"];
    const aws = { question: "The AWS sign-in page asks for the MFA code from your phone's authenticator app. Open the page and type it?", options, recommended: "Το έκανα" };
    expect([cardTextMatched(aws, "731905"), cardTextMatched({ ...aws, question: "Which amount do we claim?" }, "2400"), cardTextMatched(aws, "Το έκανα")]).toEqual([null, null, true]);
  });
});

describe("plan clipboard:USQ6ktIIN_1D: a prediction on every rail answer, and the ledger file and decision-rules note written by Space", () => {
  it("predicts a rail answer from the rail and kind's earlier answers (5 or more, 80 %), never a question's bare \"answered\"", async () => {
    const repository = new InMemoryNousRepository();
    for (const n of [1, 2, 3, 4, 5]) await repository.appendLedger({ ownerUserId: owner, source: "RAIL:Marketing Copilot", kind: "POST_DECIDED", title: `Post ${n}`, predicted: null, answer: "approve", match: null, ref: `Marketing Copilot:mktevt:p${n}` });
    const answers = vi.fn(async () => [
      { source: "Marketing Copilot", id: "mktevt:p6", type: "POST_DECIDED", decision: "approve", title: "Post 6", at: "2026-11-03T10:00:00.000Z" },
      { source: "Marketing Copilot", id: "mktevt:p7", type: "POST_DECIDED", decision: "reject", title: "Post 7", at: "2026-11-03T10:01:00.000Z" },
      { source: "Mail Copilot", id: "mailevt:r1", type: "REVIEW_DECIDED", decision: "approve", title: "Reply", at: "2026-11-03T10:02:00.000Z" },
      { source: "Job Copilot", id: "jobevt:q1", type: "ANSWERED", decision: "answered", title: "You answered: 10260", at: "2026-11-03T10:03:00.000Z" }]);
    expect(await syncRailLedger(owner, answers, repository)).toBe(4);
    const rows = await repository.listLedger(owner, "2000-01-01T00:00:00.000Z");
    expect(Object.fromEntries(rows.filter((row) => !/Marketing Copilot:mktevt:p[1-5]$/.test(row.ref ?? "")).map((row) => [row.ref, [row.predicted, row.match]]))).toEqual({
      "Marketing Copilot:mktevt:p6": ["approve", true], "Marketing Copilot:mktevt:p7": ["approve", false],
      "Mail Copilot:mailevt:r1": [null, null], "Job Copilot:jobevt:q1": [null, null] });
  });

  it("appends each new ledger row to the file with its rule, and keeps the note's Space part to the kinds whose last answers agree", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nous-ledger-"));
    const file = join(dir, "decisions", "ledger.md");
    const rows: NousLedgerRow[] = [];
    const notes = new Map<string, string>([[DECISION_RULES_NOTE, "Nous's own rule: company facts come from memory."]]);
    const repo = {
      listLedger: async () => [...rows].reverse(),
      listNotes: async () => [...notes].map(([key, text]) => ({ key, text, updatedAt: "2026-11-03T00:00:00.000Z" })),
      setNote: vi.fn(async (_owner: string, key: string, text: string | null) => { if (text === null) notes.delete(key); else notes.set(key, text); })
    };
    const row = (at: string, extra: Partial<NousLedgerRow>): NousLedgerRow => ({ ownerUserId: owner, source: "NOUS_DECISION", kind: "EXTERNAL", title: "Send the offer",
      predicted: "APPROVE", answer: "APPROVED", match: true, ref: `nous_decision:${at}`, at, ...extra });
    const mirror = (now: string) => mirrorLedger(owner, repo, { file, timeZone: "Asia$1Jakarta", now: Date.parse(now) });
    rows.push(row("2026-11-03T09:00:00.000Z", {}));
    // The first run only marks where it starts: the rows before it are Nous's own lines.
    expect(await mirror("2026-11-03T09:30:00.000Z")).toBe(0);
    writeFileSync(file, "# Ledger\n3/11: 8 answers, 4 HIT.\n");
    rows.push(row("2026-11-03T10:00:00.000Z", { title: "Pay | renew" }), row("2026-11-03T10:00:00.000Z", { source: "ALLOWANCE", answer: "APPROVED: allowance maySend", predicted: null, match: null, ref: "nous_decision:allow" }),
      row("2026-11-03T10:05:00.000Z", { source: "NEEDS_YOU:NOUS", kind: "NOUS:QUESTION", title: "Ready now?", predicted: "Go now", answer: "Later today", match: false, ref: "notification:c1" }));
    expect(await mirror("2026-11-03T10:10:00.000Z")).toBe(3);
    const lines = readFileSync(file, "utf8").split("\n");
    expect(lines.slice(2, 5)).toEqual(["", "| When | Source kind | Title | Prediction | Answer | Match | Rule |", "|---|---|---|---|---|---|---|"]);
    expect(lines).toContain("| 2026-11-03 17:00 | NOUS_DECISION EXTERNAL | Pay \\| renew (nous_decision:2026-11-03T10:00:00.000Z) | APPROVE | APPROVED | HIT | rule: APPROVED (2 in a row) |");
    expect(lines).toContain("| 2026-11-03 17:00 | ALLOWANCE EXTERNAL | Send the offer (nous_decision:allow) | — | APPROVED: allowance maySend | — | — |");
    expect(lines).toContain("| 2026-11-03 17:05 | NEEDS_YOU:NOUS NOUS:QUESTION | Ready now? (notification:c1) | Go now | Later today | MISS | — |");
    expect(notes.get(DECISION_RULES_NOTE)).toBe("Nous's own rule: company facts come from memory.\n\nLearned from the operator's answers (Space rewrites this part from the decision ledger; "
      + "a kind leaves it when an answer differs):\n- NOUS_DECISION EXTERNAL: APPROVED (last 2 answers alike, latest 2026-11-03 17:00)\n(end of Space's part)");
    // Nothing new: no line, no note write. A different answer ends the rule; Nous's text after Space's part stays.
    repo.setNote.mockClear();
    expect(await mirror("2026-11-03T10:20:00.000Z")).toBe(0);
    expect(repo.setNote).not.toHaveBeenCalled();
    notes.set(DECISION_RULES_NOTE, `${notes.get(DECISION_RULES_NOTE)}\n\nNous added this later.`);
    rows.push(row("2026-11-03T11:00:00.000Z", { answer: "DECLINED: not this one", match: false }));
    expect(await mirror("2026-11-03T11:10:00.000Z")).toBe(1);
    expect(notes.get(DECISION_RULES_NOTE)).toBe("Nous's own rule: company facts come from memory.\n\nNous added this later.");
    expect(readFileSync(file, "utf8").trimEnd().split("\n").at(-1)).toBe("| 2026-11-03 18:00 | NOUS_DECISION EXTERNAL | Send the offer (nous_decision:2026-11-03T11:00:00.000Z) | APPROVE | DECLINED: not this one | MISS | — |");
    // Operator 12/12 (plan clipboard:wPbwNNNHg2q7 stage 4): a question back on a card is ASKS_BACK per source, never a HIT or a MISS, and two alike teach no rule.
    const asksBack = (minute: number, ref: string) => row(`2026-11-03T12:0${minute}:00.000Z`, { source: "ASKS_BACK:AGENT", kind: "AGENT:NEEDS_YOU", title: "Which colour?", predicted: "red", answer: "I need more information", match: null, ref });
    rows.push(asksBack(0, "notification:c2"), asksBack(1, "notification:c3"), row("2026-11-03T12:02:00.000Z", { source: "ASKS_BACK:MAIL_COPILOT", kind: "MAIL_COPILOT:QUESTION", title: "Reply to the bank?", predicted: null, answer: "What do you mean", match: null, ref: "notification:c4" }));
    expect(await mirror("2026-11-03T12:10:00.000Z")).toBe(3);
    expect(readFileSync(file, "utf8")).toContain("| 2026-11-03 19:01 | ASKS_BACK:AGENT AGENT:NEEDS_YOU | Which colour? (notification:c3) | red | I need more information | ASKS_BACK | — |");
    expect(notes.get(DECISION_RULES_NOTE)).not.toContain("ASKS_BACK");
    const { ledgerLines } = await import("../src/nous/daily-review.js");
    expect(ledgerLines(rows)).toEqual(["- 4 answers, 2 of 4 with a prediction went as predicted",
      '- Miss [NEEDS_YOU:NOUS] "Ready now?": predicted Go now, answered "Later today"', '- Miss [NOUS_DECISION] "Send the offer": predicted APPROVE, answered "DECLINED: not this one"',
      "- Asked back on a card that was not clear (ASKS_BACK, each a correction for its author): AGENT 2, MAIL_COPILOT 1"]);
  });
});

describe("Φ1.3 (6): who answered is a typed field", () => {
  it("scores only the operator's own answers, never Space's by their words, and Nous cannot write who answered", () => {
    const answered = (refs: Record<string, unknown>, answer: string) => ({ refs, answer }) as unknown as NousDecision;
    for (const by of ["ALLOWANCE", "ALWAYS", "AWAY", "RELEASE_OK", "NPM_REQUEST"]) expect(autoAnswered(answered({ answeredBy: by }, "yes"))).toBe(true);
    expect(autoAnswered(answered({ answeredBy: "OPERATOR" }, "Approved by allowance maySend"))).toBe(false);
    expect(autoAnswered(answered({}, "Approved by allowance maySend"))).toBe(false);
    const ask = { category: "EXTERNAL", title: "Send it", body: "Ready.", recommendation: "Send.", checked: ["The draft: ready"] };
    expect(schemas.space_ask_operator.safeParse({ ...ask, refs: { planId: "clipboard:plan01" } }).success).toBe(true);
    for (const refs of [{ answeredBy: "OPERATOR" }, { npmRequest: { messageId: "nous_msg:x", product: "run-spaceapp", version: "1.2.6" } }, { refusal: { until: "ALWAYS", subject: "TOPIC" } }])
      expect(schemas.space_ask_operator.safeParse({ ...ask, refs }).success).toBe(false);
  });
});

describe("Ledger 4/5: predictions count on the operator's day, not the UTC one", () => {
  const [before, midnight] = ["2026-11-03T16:59:59.999Z", "2026-11-03T17:00:00.000Z"]; // the last ms of 3/11 and the first of 4/11 in Jakarta
  const at = (id: string, time: string, optionId: string, extra: Partial<NousDecision> = {}) => decision({ id: `nous_decision:${id}`, title: id, status: "APPROVED",
    createdAt: time, answeredAt: time, refs: { prediction: { optionId, confidence: 90 }, answeredBy: "OPERATOR" }, ...extra });
  const missesBefore = at("before", before, "decline");
  const missesAtMidnight = at("midnight", midnight, "decline");
  const misses = (decisions: NousDecision[], timeZone: string) => Object.fromEntries(nousScoreErrors({ now: Date.parse("2026-11-03T20:00:00.000Z"), timeZone, facts: [], lessons: [], decisions })
    .filter((day) => day.predictionMisses).map((day) => [day.day, day.predictionMisses]));

  it("splits misses at Jakarta midnight, where UTC sees one day", () => {
    expect(misses([missesBefore, missesAtMidnight], "Asia$1Jakarta")).toEqual({ "2026-11-03": 1, "2026-11-04": 1 });
    expect(misses([missesBefore, missesAtMidnight], "UTC")).toEqual({ "2026-11-03": 2 });
  });

  it("splits the operator's asks at Jakarta midnight, over the two whole local days", () => {
    const days = operatorAsksByDay([], [missesBefore, missesAtMidnight], "2026-11-02T17:00:00.000Z", (iso) => localDayHour(Date.parse(iso), "Asia$1Jakarta").day);
    expect(days.map((day) => [day.day, day.decisions])).toEqual([["2026-11-03", 1], ["2026-11-04", 1]]);
  });

  it("keeps an answer without an option and Space's own answer out of the day: neither a hit nor a miss", () => {
    const unscored = [at("words", midnight, "approve", { status: "ANSWERED", answer: "Neither of them" }),
      at("space", midnight, "decline", { refs: { prediction: { optionId: "decline", confidence: 90 }, answeredBy: "ALWAYS" } })];
    expect(misses(unscored, "Asia$1Jakarta")).toEqual({});
    expect(predictionAccuracy(unscored, [], midnight).decisions).toEqual({ matched: 0, total: 0 });
  });
});
