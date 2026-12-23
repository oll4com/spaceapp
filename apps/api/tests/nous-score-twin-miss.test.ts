import { describe, expect, it } from "vitest";
import { nousDecisionSchema } from "@space/contracts";
import { nousScoreErrors } from "../src/nous/score.js";

// 12/11 04:54 (Plesk 2e8ad90b + e02eaed6, open together, both answered no): one wrong prediction was charged as two misses.
describe("a prediction miss on a twin ask", () => {
  const NOW = Date.parse("2026-11-12T12:00:00.000Z");
  const ask = (id: string, title: string, createdAt: string, answeredAt: string) => nousDecisionSchema.parse({ id, ownerUserId: "user:operator",
    category: "DIRECTION", title, body: "", options: [], recommendation: null, refs: { prediction: { optionId: "decline", confidence: 80 } }, action: null, status: "APPROVED",
    answer: null, outcome: null, createdAt, answeredAt });
  const misses = (...decisions: ReturnType<typeof ask>[]) => nousScoreErrors({ now: NOW, timeZone: "UTC", facts: [], decisions, lessons: [] })
    .reduce((sum, day) => sum + day.predictionMisses, 0);
  const first = ask("nous_decision:2e8ad90b", "Plesk του public-host: να περάσουμε σε Web Admin μηνιαίο (~$17/μήνα) αντί για ανανέωση του Web Pro με €280,39 στις 25/11;",
    "2026-11-12T04:50:00.000Z", "2026-11-12T05:10:00.000Z");
  const reworded = "Plesk: να περάσουμε από Web Pro (~$330/έτος) σε Web Admin (~$187/έτος) πριν τις 25/11;";

  it("is charged once while both were open; a later re-ask or another subject is charged again", () => {
    expect(misses(first)).toBe(1);
    expect(misses(first, ask("nous_decision:e02eaed6", reworded, "2026-11-12T04:54:00.000Z", "2026-11-12T05:11:00.000Z"))).toBe(1);
    expect(misses(first, ask("nous_decision:later001", reworded, "2026-11-12T06:00:00.000Z", "2026-11-12T06:30:00.000Z"))).toBe(2);
    expect(misses(first, ask("nous_decision:other001", "Turso: ποιο έτος ίδρυσης γράφουμε στη φόρμα;", "2026-11-12T04:55:00.000Z", "2026-11-12T05:12:00.000Z"))).toBe(2);
  });

  it("is charged once when two open asks offered the same option and both got it (4/12 Hackathon SF flight + hotel)", () => {
    const wait = "Β) Περίμενε την έγκριση της συμμετοχής";
    const option = (id: string, title: string, answeredAt: string, answer = wait) => nousDecisionSchema.parse({ ...ask(id, title, "2026-11-12T04:50:00.000Z", answeredAt),
      status: "ANSWERED", refs: { prediction: { optionId: "o0", confidence: 55 } }, options: ["Α) Κλείσε τώρα", answer], answer });
    const flight = option("nous_decision:e8fe80ef", "Hackathon SF: κλείνουμε τώρα επιστρεπτέα πτήση BKK→SFO (7/12, επιστροφή 11-12/12);", "2026-11-12T05:01:01.000Z");
    expect(misses(flight, option("nous_decision:dc9eab9f", "Hackathon SF: κλείνουμε τώρα ξενοδοχείο SoMa 7–11/12 με δωρεάν ακύρωση;", "2026-11-12T05:01:31.000Z"))).toBe(1);
    expect(misses(flight, option("nous_decision:golf0001", "Golf Plus: πτώση τιμής;", "2026-11-12T05:02:00.000Z", "Β) Περίμενε κάτι άλλο"))).toBe(2);
  });
});
