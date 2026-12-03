import { describe, expect, it, vi } from "vitest";
import type { InboxEvent, InboxThread, NousMessage } from "@space/contracts";
import { createRequestFollowUp, followUpNote, followUpOf } from "../src/nous/request-follow-up.js";

// Plan g4ym6_9tFv5J (operator 2/12): one more prompt in a request's Inbox Thread reopens it and reaches Nous tied to that request.
const owner = "user:operator";
const thread = { id: "inbox_thread:t0000001", refs: { requestId: "nous_msg:asked0001" } } as unknown as InboxThread;
const events = [{ type: "REQUEST", ref: "nous_msg:asked0001" }, { type: "REPORT", ref: "notification:done0001" }] as unknown as InboxEvent[];
const message = (id: string, patch: Partial<NousMessage> = {}): NousMessage => ({ id, ownerUserId: owner, turnId: null, kind: "OPERATOR", status: "PENDING",
  content: "x", meta: {}, createdAt: "2026-12-02T10:00:00.000Z", updatedAt: "2026-12-02T10:00:00.000Z", ...patch });

function fixture() {
  const stored = new Map<string, NousMessage>();
  const deps = {
    reopen: vi.fn(async () => ({ ok: true, line: "Reopened" })),
    send: vi.fn(async (_owner: string, content: string, options: { clientId?: string; followUp: unknown; quoteId: string }) => {
      const sent = message(`nous_msg:fu${String(stored.size).padStart(6, "0")}`, { content, meta: { followUp: options.followUp, quoteId: options.quoteId, ...(options.clientId ? { clientId: options.clientId } : {}) } });
      stored.set(sent.id, sent);
      return sent;
    }),
    byClientId: vi.fn(async (_owner: string, clientId: string) => [...stored.values()].find((item) => (item.meta as { clientId?: string }).clientId === clientId) ?? null),
    getMessage: vi.fn(async (_owner: string, id: string) => stored.get(id) ?? null),
    inbox: { followUp: vi.fn(async () => undefined), answer: vi.fn(async () => undefined), syncRef: vi.fn(async () => undefined) }
  };
  return { deps, stored, followUp: createRequestFollowUp(deps) };
}

describe("Inbox follow-up (plan g4ym6_9tFv5J)", () => {
  it("reopens as the operator, sends tied to the request and its Done, and shows in the Thread; a retry with the same clientId sends once", async () => {
    const f = fixture();
    const input = { prompt: "Και στο κινητό", clientId: "client-follow-0001" };
    const [first, retry] = await Promise.all([f.followUp.send(owner, thread, events, input, { person: true }), f.followUp.send(owner, thread, events, input, { person: true })]);
    expect(retry.message.id).toBe(first.message.id);
    expect(first.reopened).toBe(true);
    expect(f.deps.send).toHaveBeenCalledTimes(1);
    expect(f.deps.reopen).toHaveBeenCalledWith(owner, "nous_msg:asked0001", "Operator follow-up in the Inbox after Done notification:done0001: Και στο κινητό");
    expect(f.deps.send.mock.calls[0]![2]).toMatchObject({ quoteId: "nous_msg:asked0001", clientId: "client-follow-0001",
      followUp: { requestId: "nous_msg:asked0001", threadId: thread.id, doneRef: "notification:done0001" } });
    expect(f.deps.inbox.followUp).toHaveBeenCalledWith(owner, thread.id, first.message);
    expect(followUpOf(first.message)).toEqual({ requestId: "nous_msg:asked0001", threadId: thread.id, doneRef: "notification:done0001" });
    expect(followUpNote(first.message)).toContain("[nous_msg:asked0001]");
    expect(followUpNote(message("nous_msg:plain0001"))).toBe("");
  });

  it("refuses a Thread that is no request's", async () => {
    const f = fixture();
    await expect(f.followUp.send(owner, { ...thread, refs: {} } as InboxThread, events, { prompt: "x" }, { person: true })).rejects.toThrow(/request's thread/);
    expect(f.deps.reopen).not.toHaveBeenCalled();
  });

  it("puts Nous's answer to a follow-up in its Thread, and nothing for other answers; a failing Thread never throws", async () => {
    const f = fixture();
    const { message: sent } = await f.followUp.send(owner, thread, events, { prompt: "Και στο κινητό" }, { person: true });
    const plain = message("nous_msg:plain0001");
    f.stored.set(plain.id, plain);
    const answer = message("nous_msg:answer001", { kind: "ANSWER", meta: { replyTo: [sent.id, plain.id, 7] } });
    await f.followUp.answered(owner, answer);
    expect(f.deps.inbox.answer).toHaveBeenCalledTimes(1);
    expect(f.deps.inbox.answer).toHaveBeenCalledWith(owner, sent.id, answer);
    f.deps.inbox.answer.mockRejectedValueOnce(new Error("down"));
    await expect(f.followUp.answered(owner, answer)).resolves.toBeUndefined();
  });
});
