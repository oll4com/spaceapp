import { describe, expect, it, vi } from "vitest";
import type { NousDecision, NousMessage } from "@space/contracts";
import { operatorAnswerHandler } from "../src/nous/operator-answer.js";

const owner = "user:operator";
const decision = (patch: Partial<NousDecision> = {}): NousDecision => ({ id: "nous_decision:abc12345", ownerUserId: owner, category: "EXTERNAL", title: "Send the proposal", body: "",
  options: ["Send", "Hold"], recommendation: null, refs: {}, action: { type: "PANE_TEXT", roomId: "room:a", paneId: "pane:b", text: "send", mode: "PROMPT" }, status: "OPEN",
  answer: null, outcome: null, createdAt: "2026-12-21T10:00:00.000Z", answeredAt: null, ...patch } as NousDecision);
const message = (patch: Partial<NousMessage> = {}): NousMessage => ({ id: "nous_msg:op000001", ownerUserId: owner, turnId: null, kind: "OPERATOR", status: "DONE", content: "ναι στείλε το",
  meta: { person: true }, createdAt: "2026-12-21T10:05:00.000Z", ...patch } as NousMessage);
const ctx = { owner, turnId: "turn:1", callId: "call:1", traceId: "trace:1" } as never;

function setup(current: NousDecision, rows: NousMessage[]) {
  const answerDecision = vi.fn(async (_owner: string, _id: string, input: { optionId?: string }) => ({ ...current, status: input.optionId === "approve" ? "APPROVED" : input.optionId === "decline" ? "DECLINED" : "ANSWERED", outcome: input.optionId === "approve" ? "ran" : null }) as NousDecision);
  const tool = operatorAnswerHandler({ decision: async () => current, listConversation: async () => rows, answerDecision }, async (_owner, id) => id).space_record_operator_answer;
  return { tool, answerDecision };
}

describe("space_record_operator_answer (plan eGnPLOrIPPAU Φ1.3)", () => {
  it("runs the chosen answer from the operator's own later message, with their words as its note", async () => {
    const { tool, answerDecision } = setup(decision(), [message()]);
    const outcome = await tool({ decision: "nous_decision:abc12345", optionId: "approve", operatorMessageId: "nous_msg:op000001" }, ctx);
    expect(outcome).toMatchObject({ ok: true, display: "Recorded the operator's answer: Approve" });
    expect(outcome.result).toContain("approved (Approve, from nous_msg:op000001); outcome: ran");
    expect(answerDecision).toHaveBeenCalledWith(owner, "nous_decision:abc12345", { answer: "ANSWER", optionId: "approve", text: "ναι στείλε το" });
  });

  it("refuses a message that is not the operator's own, or came before the ask, and an id that is not one of its answers", async () => {
    for (const row of [message({ meta: { person: false } }), message({ kind: "ANSWER" }), message({ ownerUserId: "user:other" }), message({ createdAt: "2026-12-21T09:59:00.000Z" })]) {
      const { tool, answerDecision } = setup(decision(), [row]);
      expect(await tool({ decision: "nous_decision:abc12345", optionId: "approve", operatorMessageId: "nous_msg:op000001" }, ctx)).toMatchObject({ ok: false, refused: true });
      expect(answerDecision).not.toHaveBeenCalled();
    }
    const missing = setup(decision(), []);
    expect(await missing.tool({ decision: "nous_decision:abc12345", optionId: "decline", operatorMessageId: "nous_msg:op000001" }, ctx)).toMatchObject({ ok: false, refused: true, display: "Not the operator's own message" });
    const noApprove = setup(decision({ action: null }), [message()]);
    const refused = await noApprove.tool({ decision: "nous_decision:abc12345", optionId: "approve", operatorMessageId: "nous_msg:op000001" }, ctx);
    expect(refused).toMatchObject({ ok: false, refused: true, display: "Not one of its answers" });
    expect(refused.result).toContain("o0 (Send), o1 (Hold), decline (Decline)");
  });

  it("Φ1.3 (4): a no recorded from their words carries the scope Nous read in them; a scope on another answer is refused", async () => {
    const { tool, answerDecision } = setup(decision(), [message({ content: "όχι, και μη μου το ξαναφέρεις" })]);
    const scope = { until: "ALWAYS", subject: "TOPIC" } as const;
    expect(await tool({ decision: "nous_decision:abc12345", optionId: "approve", operatorMessageId: "nous_msg:op000001", scope }, ctx)).toMatchObject({ ok: false, refused: true, display: "A scope is for a no" });
    expect(await tool({ card: "notification:card0001", optionId: "o0", operatorMessageId: "nous_msg:op000001", scope }, ctx)).toMatchObject({ ok: false, refused: true, display: "A scope is for a decision" });
    expect(answerDecision).not.toHaveBeenCalled();
    expect(await tool({ decision: "nous_decision:abc12345", optionId: "decline", operatorMessageId: "nous_msg:op000001", scope }, ctx)).toMatchObject({ ok: true });
    expect(answerDecision).toHaveBeenCalledWith(owner, "nous_decision:abc12345", { answer: "ANSWER", optionId: "decline", text: "όχι, και μη μου το ξαναφέρεις", scope });
  });

  it("leaves a closed decision as it is", async () => {
    const { tool, answerDecision } = setup(decision({ status: "DECLINED", answer: "no" }), [message()]);
    expect(await tool({ decision: "nous_decision:abc12345", optionId: "approve", operatorMessageId: "nous_msg:op000001" }, ctx)).toMatchObject({ ok: true, display: "That decision was already closed" });
    expect(answerDecision).not.toHaveBeenCalled();
  });
});
