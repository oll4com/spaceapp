import { describe, expect, it } from "vitest";
import { z } from "zod";
import { NOUS_CARD_ANSWER } from "../src/nous/correction-count.js";
import { NOT_THEIR_WORDS } from "../src/nous/decision-checks.js";
import { phoneTurnRefusal } from "../src/nous/phone-rule.js";
import { nearestIssues } from "../src/nous/tool-guards.js";
import { queueCommands } from "../src/queue-operator-grants.js";
import { CARD_ANSWER, FROM_PHONE, NOT_TYPED, ownWords, SPACE_ANSWERED } from "../src/space-lines.js";

describe("lines Space writes and reads back", () => {
  it("keeps only the operator's words of a card answer", () => {
    expect(ownWords(`[Room · Pane] ${CARD_ANSWER} to "Which one?": the second\n(${NOT_TYPED}: busy)`)).toBe("the second");
    expect(ownWords(`[Room · Pane] ${CARD_ANSWER} to this pane's prompt: yes\n(${FROM_PHONE}: Space typed nothing into the pane.)`)).toBe(`[Room · Pane] ${CARD_ANSWER} to this pane's prompt: yes`);
    expect(ownWords("My answers are in the file")).toBe("My answers are in the file");
  });

  it("tells a card answer from typed words", () => {
    expect(NOUS_CARD_ANSWER.test(`[Room · Pane] ${CARD_ANSWER} to "Q": yes`)).toBe(true);
    expect(NOUS_CARD_ANSWER.test("My answers: yes")).toBe(false);
    expect(NOT_THEIR_WORDS.test(`[Room · Pane] ${SPACE_ANSWERED} by the rule`)).toBe(true);
  });
});

describe("queue commands in a text", () => {
  it("lists each verb with its ticket", () => {
    expect(queueCommands("space-queue status; SPACE-QUEUE  Approve q-20261222-094538-55fb && space-queue default-target dev")).toEqual([
      { verb: "status", ticket: null }, { verb: "approve", ticket: "q-20261222-094538-55fb" }, { verb: "default-target", ticket: null }]);
    expect(queueCommands("the space-queue: promote it")).toEqual([]);
  });

  it("a phone turn still refuses exactly the operator's verbs", () => {
    const refusal = (text: string) => phoneTurnRefusal("space_send_to_pane", { text });
    for (const verb of ["promote", "approve q-20261222-094538-55fb", "default-target dev", "pause", "resume", "Promote."]) expect(refusal(`run space-queue ${verb}`), verb).toBe("a merge-queue command");
    for (const verb of ["submit", "status", "wait", "cancel"]) expect(refusal(`space-queue ${verb}`), verb).toBeNull();
  });
});

it("a schema issue names the unknown keys it refused", () => {
  const parsed = z.strictObject({ a: z.string() }).safeParse({ a: "x", force: true });
  expect(nearestIssues(parsed.error!.issues)[0]?.unknownKeys).toEqual(["force"]);
});
