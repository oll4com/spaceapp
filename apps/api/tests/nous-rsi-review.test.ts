// Nous RSI in the daily review (plan clipboard:CCIzkVBIbPpG step 5): the ledger's verdicts and the lessons no turn recalls.
import { describe, expect, it } from "vitest";
import type { NousChange } from "@space/db";
import { renderDailyReview } from "../src/nous/daily-review.js";
import { countLessonsShown, renderRsiReview } from "../src/nous/rsi/review.js";

const owner = "user:operator";
const now = Date.parse("2026-12-01T03:00:00.000Z");
const DAY = 86_400_000;
const at = (daysAgo: number) => new Date(now - daysAgo * DAY).toISOString();
const change = (kind: NousChange["kind"], ref: string, verdict: NousChange["verdict"], cause: string, measuredDaysAgo: number | null = 1): NousChange => ({ ownerUserId: owner, kind, ref, cause,
  metric: "tool:space_db_query", deployedAt: at(9), before: { count: 8, turns: 300 }, after: verdict ? { count: 30, turns: 300 } : null, verdict, measuredAt: measuredDaysAgo === null ? null : at(measuredDaysAgo) });

describe("Nous RSI review lines", () => {
  it("says what worked, what moved nothing and what got worse, and what to do with each", () => {
    const notes = [{ key: "lessons-db-columns", text: "space_db_query …", updatedAt: at(9) }, { key: "lessons-old", text: "…", updatedAt: at(60) },
      { key: "lessons-used", text: "…", updatedAt: at(60) }, { key: "lessons-new", text: "…", updatedAt: at(3) }];
    const lines = renderRsiReview({ now, notes, stats: [{ key: "lessons-used", shown: 4, lastShownAt: at(2) }, { key: "lessons-old", shown: 1, lastShownAt: at(45) }], changes: [
      change("CODE", "q-20261120-120000-aaaa", "KEPT", "- DONE x REVIEW: columns guessed; evidence: 57; fix: list them"),
      change("CODE", "q-20261120-130000-bbbb", "WORSE", "- DONE y REVIEW: mail read failed; evidence: 4; fix: htmlToText"),
      change("CODE", "q-20261120-140000-cccc", "NO_EFFECT", "- DONE z REVIEW: cards asked back; evidence: 3; fix: refuse"),
      change("CODE", "q-20261101-140000-dddd", "KEPT", "old", 20), change("CODE", "q-20261130-140000-eeee", null, "young", null),
      change("LESSON", `lessons-db-columns@${at(9)}`, "WORSE", "lessons-db-columns"),
      // An older text of the same lesson: its verdict is not about what the lesson says now.
      change("LESSON", `lessons-db-columns@${at(30)}`, "WORSE", "lessons-db-columns", 20)] }).join("\n");
    expect(lines).toContain("Fixes measured in the last 7 days: 1 worked (KEPT), 1 moved nothing (NO_EFFECT), 1 made it worse (WORSE), 0 named nothing countable (UNMEASURED); 1 still inside their week");
    expect(lines).toContain('WORSE q-20261120-130000-bbbb: - DONE y REVIEW: mail read failed (tool:space_db_query: 8 in 300 turns before, 30 in 300 after): unless an OPEN line in nous/upgrades/queue.md already names q-20261120-130000-bbbb');
    expect(lines).toContain('"the fix of q-20261120-140000-cccc did not move the count"');
    expect(lines.match(/lessons-db-columns \(/g)?.length).toBe(1);
    expect(lines).toContain("- 3 of 4 lessons name no tool and no metric: they are notes, never counted as improvements.");
    // Never recalled or last recalled over 30 days ago, and old enough to have had the chance.
    expect(lines).toContain("Lessons no turn recalled in 30 days (1): lessons-old.");
    expect(renderRsiReview({ now, notes: [], stats: [], changes: [] })).toEqual([]);
    // Plan steps 8, 9, 12: the gate's runs, each text that went live with its measure on live predictions, the evaluation set's size.
    const prompt = (ref: string, verdict: NousChange["verdict"]): NousChange => ({ ...change("PROMPT", ref, verdict, "text"), metric: "predictions" });
    const search = renderRsiReview({ now, notes: [], stats: [], cases: { PREDICT: { TRAIN: 60, VALIDATION: 20, HELD_OUT: 20 } },
      changes: [prompt("gate:aa", "KEPT"), prompt("gate:bb", "NO_EFFECT"), prompt("module:predict-operator@abc", "WORSE"), { ...prompt("module:predict-operator@def", null), before: null }] }).join("\n");
    expect(search).toContain("- Prompt search: the gate judged 2 candidate texts in the last 7 days and accepted 1");
    expect(search).toContain("- Prompt text module:predict-operator@abc, live since 2026-11-22: WORSE on your live predictions (predictions missed: 8 of 300 answered cards before, 30 of 300 after).");
    expect(search).toContain("- Prompt text module:predict-operator@def, live since 2026-11-22: still inside its week on your live predictions.");
    expect(search).toContain("- Evaluation set: PREDICT 100 (train 60, validation 20, held out 20)");
  });

  it("stands in the daily review before its orders", () => {
    const text = renderDailyReview({ since: at(1), day: "2026-12-01", hour: 3, facts: [], decisions: [], rsi: ["- Fixes measured in the last 7 days: 1 worked (KEPT)"] });
    expect(text.indexOf("## Self-improvement, measured")).toBeGreaterThan(0);
    expect(text.indexOf("## Self-improvement, measured")).toBeLessThan(text.indexOf("## Orders"));
    expect(renderDailyReview({ since: at(1), day: "2026-12-01", hour: 3, facts: [], decisions: [] })).not.toContain("Self-improvement");
  });

  it("counts every lesson a recall returns, and a failed count never breaks a recall", async () => {
    const shown: string[][] = [];
    const lessons = countLessonsShown({ recall: async (_owner: string, text: string) => (text ? [{ key: "lessons-a" }, { key: "lessons-b" }] : []), other: () => "kept" },
      async (_owner, keys) => { shown.push(keys); throw new Error("database down"); });
    expect((await lessons.recall(owner, "x")).map((match) => match.key)).toEqual(["lessons-a", "lessons-b"]);
    expect(await lessons.recall(owner, "")).toEqual([]);
    expect(shown).toEqual([["lessons-a", "lessons-b"]]);
    expect(lessons.other()).toBe("kept");
  });
});
