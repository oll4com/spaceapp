import { describe, expect, it } from "vitest";
import { nousDecisionAnswerInputSchema, nousDecisionOptions } from "../src/nous.js";

const action = { type: "PANE_TEXT", roomId: "room:a", paneId: "pane:b", text: "go", mode: "PROMPT" } as never;

describe("decision answers by id (plan eGnPLOrIPPAU Φ1.3)", () => {
  it("lists the dock's answers with ids and effects, never from their words", () => {
    expect(nousDecisionOptions({ options: [], action })).toEqual([{ id: "approve", label: "Approve", effect: "APPROVE" }, { id: "decline", label: "Decline", effect: "DECLINE" }]);
    expect(nousDecisionOptions({ options: [], action: null }).map((option) => option.id)).toEqual(["approve", "decline"]);
    expect(nousDecisionOptions({ options: ["Ναι", "Hold"], action: null })).toEqual([{ id: "o0", label: "Ναι", effect: "CUSTOM" }, { id: "o1", label: "Hold", effect: "CUSTOM" },
      { id: "decline", label: "Decline", effect: "DECLINE" }]);
    expect(nousDecisionOptions({ options: ["Send"], action }).map((option) => option.id)).toEqual(["approve", "o0", "decline"]);
  });

  it("takes an option id on an ANSWER only, and an answer needs words or an option", () => {
    expect(nousDecisionAnswerInputSchema.safeParse({ answer: "ANSWER", optionId: "o2" }).success).toBe(true);
    expect(nousDecisionAnswerInputSchema.safeParse({ answer: "ANSWER", optionId: "approve", text: "note" }).success).toBe(true);
    for (const input of [{ answer: "ANSWER" }, { answer: "APPROVE", optionId: "o0" }, { answer: "ANSWER", optionId: "o6" }, { answer: "ANSWER", optionId: "yes" }]) {
      expect(nousDecisionAnswerInputSchema.safeParse(input).success, JSON.stringify(input)).toBe(false);
    }
  });
});
