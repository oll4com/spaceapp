// Nous RSI change ledger (plan clipboard:CCIzkVBIbPpG step 1): queue.md's DONE tickets become rows measured from raw turn facts.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { nousTurnFactsSchema, type NousTurnFacts } from "@space/contracts";
import { InMemoryNousChangesRepository } from "@space/db";
import { changeVerdict, countMetric, createNousChanges, lineMetric, queueChanges, NOUS_CHANGE_WINDOW_MS, NOUS_PREDICTIONS_METRIC } from "../src/nous/rsi/changes.js";
import { upgradeQueueOpenLines } from "../src/nous/utilization.js";

const owner = "user:operator";
const DAY = 86_400_000;
const deployed = Date.parse("2026-11-10T12:00:00.000Z");
let turnSeq = 0;
const turn = (at: number, tools: NousTurnFacts["tools"] = {}): NousTurnFacts => nousTurnFactsSchema.parse({ turnId: `turn-${turnSeq++}`, ownerUserId: owner, reason: "INBOX", status: "DONE",
  tools, planPoints: 0, outcomes: [], startedAt: new Date(at).toISOString(), endedAt: new Date(at + 1000).toISOString() });
const failed = (n: number, errors: string[] = []) => ({ space_db_query: { calls: n + 1, failed: n, refused: 0, errors } });

// The shapes queue.md really has (28/11): a numbered DONE, an OPEN closed in place, a DONE "already shipped" naming the same ticket again.
const QUEUE = [
  "1. DONE 27/10 q-20261110-120000-8149 — [27/10 1c] space_db_query guessed columns (~57 in 7 days); fix: the column list in the description.",
  "- OPEN 2026-11-28 REVIEW: cards answered by a question back; evidence: 3 cards; fix: refuse a card (space_ask_operator) with no context. [DONE 2026-11-28 q-20261110-120100-08a5]",
  "- DONE 2026-11-22 (already shipped, no new code: 7fd91c8846 q-20261110-120000-8149) was OPEN 2026-11-18 REVIEW: something else",
  "- OPEN 2026-11-28 REVIEW: space_mail_read failed on HTML; evidence: 4; fix: htmlToText",
  "- DONE 2026-11-27 q-20261127-090000-aaaa REVIEW: 42703 guesses; metric:tool:space_db_query~42703; evidence: 12; fix: columns in the error."
].join("\n");

describe("Nous RSI change ledger", () => {
  it("reads one change per DONE ticket, with the tools its cause names as the metric", () => {
    const changes = queueChanges(QUEUE);
    expect(changes.map((change) => [change.ref, change.metric, change.deployedAt])).toEqual([
      ["q-20261110-120000-8149", "tool:space_db_query", "2026-11-10T12:00:00.000Z"],
      // The tool is named only in the fix: nothing countable, the row will say UNMEASURED.
      ["q-20261110-120100-08a5", null, "2026-11-10T12:01:00.000Z"],
      ["q-20261127-090000-aaaa", "tool:space_db_query~42703", "2026-11-27T09:00:00.000Z"]
    ]);
    // queue 3/12 idle-panes: one ticket closed two lines, only the second with a metric; the first line stays the cause.
    const [shared] = queueChanges(["- DONE 2026-12-04 q-20261204-065856-81b2 an open request naming the operator's card waits on it",
      "- DONE 2026-12-04 q-20261204-065856-81b2 a KEEP_OPEN check for a task is refused; metric:steplog:line:finished; evidence: 9 panes"].join("\n"));
    expect([shared!.metric, shared!.cause]).toEqual(["steplog:line:finished", "- DONE 2026-12-04 q-20261204-065856-81b2 an open request naming the operator's card waits on it"]);
    expect(lineMetric("- OPEN x: a (space_note, space_lessons); evidence: 2; fix: y")).toBe("tool:space_note,tool:space_lessons");
  });

  it("counts mistakes (failed minus refused) or matching error texts, inside the window only", () => {
    const facts = [turn(deployed - DAY, { space_db_query: { calls: 5, failed: 4, refused: 1, errors: ["42703 column x does not exist", "42P01 no table", "42703 again"] } }),
      turn(deployed - 8 * DAY, failed(9)), turn(deployed + DAY, failed(1))];
    expect(countMetric(facts, "tool:space_db_query", deployed - NOUS_CHANGE_WINDOW_MS, deployed)).toEqual({ count: 3, turns: 1 });
    expect(countMetric(facts, "tool:space_db_query~42703", deployed - NOUS_CHANGE_WINDOW_MS, deployed)).toEqual({ count: 2, turns: 1 });
    expect(countMetric(facts, "tool:space_db_query,tool:space_note", deployed, deployed + NOUS_CHANGE_WINDOW_MS)).toEqual({ count: 1, turns: 1 });
    expect(countMetric(facts, "predictions", deployed, deployed + DAY)).toBeNull();
  });

  it("gives a verdict only to a clear case, as rates per turn", () => {
    expect(changeVerdict({ count: 57, turns: 3000 }, { count: 8, turns: 3000 })).toBe("KEPT");
    expect(changeVerdict({ count: 8, turns: 3000 }, { count: 30, turns: 3000 })).toBe("WORSE");
    expect(changeVerdict({ count: 12, turns: 3000 }, { count: 9, turns: 3000 })).toBe("NO_EFFECT");
    // Twice the failures in a week with twice the turns is the same rate.
    expect(changeVerdict({ count: 20, turns: 1000 }, { count: 40, turns: 2000 })).toBe("NO_EFFECT");
    // Too few failures for any verdict: none, or 2 then 1 in ~3,300 turns a week (28/11 space_set_pane_model) can never read KEPT or WORSE.
    expect(changeVerdict({ count: 0, turns: 500 }, { count: 0, turns: 500 })).toBe("UNMEASURED");
    expect(changeVerdict({ count: 2, turns: 3098 }, { count: 1, turns: 3612 })).toBe("UNMEASURED");
    expect(changeVerdict({ count: 4, turns: 3000 }, { count: 0, turns: 3000 })).toBe("KEPT");
    expect(changeVerdict({ count: 5, turns: 0 }, { count: 0, turns: 500 })).toBe("UNMEASURED");
  });

  it("a tick records live tickets with the week before, then the week after once it has passed; counts never move again", async () => {
    const repository = new InMemoryNousChangesRepository();
    const facts = [...Array.from({ length: 20 }, (_, index) => turn(deployed - (index % 6 + 1) * DAY, failed(2))), ...Array.from({ length: 20 }, (_, index) => turn(deployed + (index % 6 + 1) * DAY))];
    let now = deployed + DAY;
    const asked: string[] = [];
    const changes = createNousChanges({ repository, queueText: async () => QUEUE, onStable: async (id) => id !== "q-20261127-090000-aaaa",
      turnFacts: async (_owner, since) => { asked.push(since); return facts; }, now: () => now });

    await changes.tick(owner);
    let rows = await repository.list(owner);
    // The third ticket is not on stable yet: no row.
    expect(rows.map((row) => [row.ref, row.verdict, row.before, row.after])).toEqual([
      ["q-20261110-120000-8149", null, { count: 40, turns: 20 }, null],
      ["q-20261110-120100-08a5", "UNMEASURED", null, null]
    ]);
    expect(asked).toEqual([new Date(deployed - NOUS_CHANGE_WINDOW_MS).toISOString()]);

    now = deployed + NOUS_CHANGE_WINDOW_MS + 1;
    await changes.tick(owner);
    rows = await repository.list(owner);
    expect(rows[0]).toMatchObject({ verdict: "KEPT", after: { count: 0, turns: 20 }, measuredAt: new Date(now).toISOString() });

    // Old failures reclassified or new ones written later do not reach a measured row.
    facts.push(turn(deployed + DAY, failed(50)));
    now += 30 * DAY;
    await changes.tick(owner);
    expect((await repository.list(owner))[0]).toMatchObject({ verdict: "KEPT", after: { count: 0, turns: 20 } });
  });

  it("a lesson is a change too: one row per text it had, measured by the tools it names", async () => {
    const repository = new InMemoryNousChangesRepository();
    const written = new Date(deployed).toISOString();
    const notes = [{ key: "lessons-db-columns", text: "space_db_query: read the table's columns before guessing one.", updatedAt: written },
      { key: "lessons-tone", text: "Answer the operator in Greek.", updatedAt: written }, { key: "day-2026-11-10", text: "space_db_query ran", updatedAt: written }];
    const facts = [...Array.from({ length: 10 }, () => turn(deployed - DAY, failed(3))), ...Array.from({ length: 10 }, () => turn(deployed + DAY, failed(5)))];
    let now = deployed + 20 * DAY;
    const changes = createNousChanges({ repository, queueText: async () => "", onStable: async () => true, turnFacts: async () => facts, notes: async () => notes, now: () => now });
    await changes.tick(owner);
    expect((await repository.list(owner)).map((row) => [row.kind, row.ref, row.metric, row.verdict, row.before?.count, row.after?.count])).toEqual([
      ["LESSON", `lessons-db-columns@${written}`, "tool:space_db_query", "WORSE", 30, 50], ["LESSON", `lessons-tone@${written}`, null, "UNMEASURED", undefined, undefined]]);
    // The same text is not measured twice; a rewritten lesson is a new change.
    notes[0] = { ...notes[0]!, text: "space_db_query: use space_db_columns first.", updatedAt: new Date(deployed + 21 * DAY).toISOString() };
    now = deployed + 22 * DAY;
    await changes.tick(owner);
    expect((await repository.list(owner)).map((row) => row.ref)).toEqual([`lessons-db-columns@${written}`, `lessons-tone@${written}`, `lessons-db-columns@${notes[0]!.updatedAt}`]);
  });

  it("back-fills an old ticket in one tick: before, after and verdict", async () => {
    const repository = new InMemoryNousChangesRepository();
    const facts = [turn(deployed - DAY, failed(3)), turn(deployed + DAY, failed(40))];
    const reopened: string[] = [];
    const changes = createNousChanges({ repository, queueText: async () => QUEUE.split("\n")[0]!, onStable: async () => true, turnFacts: async () => facts, now: () => deployed + 20 * DAY,
      reopen: async (line) => { reopened.push(line); } });
    await changes.tick(owner);
    expect(await repository.list(owner)).toMatchObject([{ kind: "CODE", before: { count: 3, turns: 1 }, after: { count: 40, turns: 1 }, verdict: "WORSE" }]);
    // Plan step 10: a fix measured WORSE goes back to the queue by itself, once, as a line the hand-out reads, its metric kept.
    await changes.tick(owner);
    expect(reopened.length).toBe(1);
    expect(reopened[0]).toMatch(/^- OPEN 2026-11-30 RSI: the fix of q-20261110-120000-8149 made its cause worse; metric:tool:space_db_query; evidence: 3 in 1 turns the week before it, 40 in 1 the week after/);
    expect(upgradeQueueOpenLines(reopened[0]!)).toEqual(reopened);
    expect(lineMetric(reopened[0]!)).toBe("tool:space_db_query");
  });

  it("a ledger that forgot its rows does not append a WORSE line queue.md already holds (4539 ×115, 8-10/12)", async () => {
    const facts = [turn(deployed - DAY, failed(3)), turn(deployed + DAY, failed(40))];
    let queue = QUEUE.split("\n")[0]!;
    const reopened: string[] = [];
    const tick = () => createNousChanges({ repository: new InMemoryNousChangesRepository(), queueText: async () => queue, onStable: async () => true, turnFacts: async () => facts,
      now: () => deployed + 20 * DAY, reopen: async (line) => { reopened.push(line); queue += `\n${line}\n`; } }).tick(owner);
    await tick();
    await tick();
    expect(reopened.length).toBe(1);
  });

  it("a second fix of the same metric that did not lower it goes back once, naming both (plan step 11)", async () => {
    const repository = new InMemoryNousChangesRepository();
    const line = (ticket: string) => `- DONE x ${ticket} REVIEW: columns guessed; metric:tool:space_db_query; evidence: 9; fix: something`;
    // The same rate every week: each fix measures NO_EFFECT.
    const facts = Array.from({ length: 30 }, (_, index) => turn(deployed + (index - 9) * DAY, failed(2)));
    const reopened: string[] = [];
    const changes = createNousChanges({ repository, queueText: async () => [line("q-20261110-120000-aaaa"), line("q-20261111-120000-bbbb")].join("\n"), onStable: async () => true,
      turnFacts: async () => facts, now: () => deployed + 20 * DAY, reopen: async (text) => { reopened.push(text); } });
    await changes.tick(owner);
    await changes.tick(owner);
    expect((await repository.list(owner)).map((row) => row.verdict)).toEqual(["NO_EFFECT", "NO_EFFECT"]);
    expect(reopened.length).toBe(1);
    expect(reopened[0]).toMatch(/^- OPEN 2026-11-30 RSI: 2 fixes of one cause did not lower it \(q-20261110-120000-aaaa, q-20261111-120000-bbbb\); the last did not lower its cause; metric:tool:space_db_query; /);
    expect(upgradeQueueOpenLines(reopened[0]!)).toEqual(reopened);
  });

  it("a verdict stored under an older rule is judged again from its counts before it counts as an earlier fix that did not lower it", async () => {
    const repository = new InMemoryNousChangesRepository();
    // 28/11: q-20261117-022707-bdb9 was stored NO_EFFECT on 1 then 0 failures in ~3,500 turns, which changeVerdict now calls UNMEASURED.
    await repository.add({ ownerUserId: owner, kind: "CODE", ref: "q-20261101-120000-0001", cause: "old", metric: "tool:space_db_query", deployedAt: new Date(deployed - 15 * DAY).toISOString(),
      before: { count: 1, turns: 3498 }, after: { count: 0, turns: 3515 }, verdict: "NO_EFFECT", measuredAt: new Date(deployed - 8 * DAY).toISOString() });
    const facts = Array.from({ length: 30 }, (_, index) => turn(deployed + (index - 9) * DAY, failed(2)));
    const reopened: string[] = [];
    const changes = createNousChanges({ repository, queueText: async () => "- DONE x q-20261110-120000-aaaa REVIEW: columns guessed; metric:tool:space_db_query; evidence: 9; fix: something",
      onStable: async () => true, turnFacts: async () => facts, now: () => deployed + 20 * DAY, reopen: async (text) => { reopened.push(text); } });
    await changes.tick(owner);
    expect((await repository.list(owner)).find((row) => row.ref === "q-20261110-120000-aaaa")?.verdict).toBe("NO_EFFECT");
    expect(reopened).toEqual([]);
  });

  it("a NO_EFFECT whose week before was too small to ever read KEPT is no failed fix and sends nothing back (14/12 019e)", async () => {
    const repository = new InMemoryNousChangesRepository();
    // 14/12: four earlier fixes had not lowered space_ask_operator; 019e had 1 mistake before and 4 from other causes after.
    for (const [index, ref] of ["q-20261101-120000-0001", "q-20261102-120000-0002"].entries()) await repository.add({ ownerUserId: owner, kind: "CODE", ref, cause: "old",
      metric: "tool:space_db_query", deployedAt: new Date(deployed - (30 - index) * DAY).toISOString(), before: { count: 30, turns: 3000 }, after: { count: 30, turns: 3000 },
      verdict: "NO_EFFECT", measuredAt: new Date(deployed - 20 * DAY).toISOString() });
    const facts = [turn(deployed - 3 * DAY, failed(1)), ...Array.from({ length: 4 }, (_, index) => turn(deployed + (index + 1) * DAY, failed(1))),
      ...Array.from({ length: 14 }, (_, index) => turn(deployed + (index - 7) * DAY + 3600_000))];
    const reopened: string[] = [];
    const changes = createNousChanges({ repository, queueText: async () => "- DONE x q-20261110-120000-aaaa REVIEW: columns guessed; metric:tool:space_db_query; evidence: 9; fix: something",
      onStable: async () => true, turnFacts: async () => facts, now: () => deployed + 20 * DAY, reopen: async (text) => { reopened.push(text); } });
    await changes.tick(owner);
    expect((await repository.list(owner)).find((row) => row.ref === "q-20261110-120000-aaaa")).toMatchObject({ before: { count: 1 }, after: { count: 4 }, verdict: "NO_EFFECT" });
    expect(reopened).toEqual([]);
  });

  it("fixes measured with no turns on a side are UNMEASURED, never 'did not lower it', and send nothing back", async () => {
    const repository = new InMemoryNousChangesRepository();
    const line = (ticket: string) => `- DONE x ${ticket} REVIEW: preview input; metric:tool:space_execute; evidence: 9; fix: something`;
    const reopened: string[] = [];
    const changes = createNousChanges({ repository, queueText: async () => [line("q-20261110-120000-aaaa"), line("q-20261111-120000-bbbb"), line("q-20261112-120000-cccc")].join("\n"),
      onStable: async () => true, turnFacts: async () => [], now: () => deployed + 20 * DAY, reopen: async (text) => { reopened.push(text); } });
    await changes.tick(owner);
    await changes.tick(owner);
    expect((await repository.list(owner)).map((row) => row.verdict)).toEqual(["UNMEASURED", "UNMEASURED", "UNMEASURED"]);
    expect(reopened).toEqual([]);
  });

  it("a module text that runs is measured on the live predictions a week each side, and goes back when WORSE (plan step 9)", async () => {
    const repository = new InMemoryNousChangesRepository();
    let now = deployed;
    const reopened: string[] = [];
    const asked: Array<[number, number]> = [];
    const changes = createNousChanges({ repository, queueText: async () => "", onStable: async () => true, turnFacts: async () => [], now: () => now, reopen: async (text) => { reopened.push(text); },
      modules: () => [{ id: "predict-operator", text: " Say no to DESTRUCTIVE cards. " }, { id: "empty", text: "" }],
      predictions: async (_owner, from, to) => { asked.push([from, to]); return from < deployed ? { count: 10, turns: 100 } : { count: 40, turns: 100 }; } });
    await changes.tick(owner);
    const ref = `module:predict-operator@${createHash("sha256").update("Say no to DESTRUCTIVE cards.").digest("hex").slice(0, 12)}`;
    expect(await repository.list(owner)).toMatchObject([{ kind: "PROMPT", ref, metric: NOUS_PREDICTIONS_METRIC, deployedAt: new Date(deployed).toISOString(), before: { count: 10, turns: 100 }, verdict: null }]);
    now = deployed + NOUS_CHANGE_WINDOW_MS;
    await changes.tick(owner);
    await changes.tick(owner);
    expect(await repository.list(owner)).toMatchObject([{ after: { count: 40, turns: 100 }, verdict: "WORSE" }]);
    expect(asked).toEqual([[deployed - NOUS_CHANGE_WINDOW_MS, deployed], [deployed, deployed + NOUS_CHANGE_WINDOW_MS]]);
    expect(reopened).toEqual([expect.stringMatching(new RegExp(`^- OPEN 2026-11-17 RSI: the module text ${ref} made Nous's live predictions worse; metric:predictions; evidence: 10 in 100 .*fix: put the module's text before this one back`))]);
  });
});
