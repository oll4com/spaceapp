import type { FastifyRequest } from "fastify";
import type { InboxEvent, InboxThread, NousClientContext, NousMessage } from "@space/contracts";
import { SpaceConflictError } from "@space/runtime";
import { requestNousClient } from "../request-helpers.js";

/**
 * A follow-up in a request's Inbox Thread (operator 2/12, plan g4ym6_9tFv5J): the operator writes one more prompt under a Done (or still open)
 * request. The request reopens at once, the prompt reaches Nous as a new operator message tied to that request, and Nous's answers to it land in
 * the same Thread.
 */
export interface NousFollowUp {
  /** The request's own operator message (nous_msg:…). */
  requestId: string;
  /** The Done record the operator wrote under (notification:…), when the Thread holds one. */
  doneRef?: string;
  threadId: string;
}

/** The follow-up an operator message carries (meta.followUp), or null. */
export function followUpOf(message: Pick<NousMessage, "meta">): NousFollowUp | null {
  const value = (message.meta as { followUp?: Partial<NousFollowUp> } | undefined)?.followUp;
  if (!value || typeof value.requestId !== "string" || typeof value.threadId !== "string") return null;
  return { requestId: value.requestId, threadId: value.threadId, ...(typeof value.doneRef === "string" ? { doneRef: value.doneRef } : {}) };
}

/** The words before a follow-up in the turn's operator messages: which request it continues, so Nous works it with that request's history. */
export function followUpNote(message: Pick<NousMessage, "meta">): string {
  const followUp = followUpOf(message);
  if (!followUp) return "";
  return ` (a follow-up the operator wrote in the Inbox thread of their request [${followUp.requestId}], which Space reopened${followUp.doneRef ? ` after its Done ${followUp.doneRef}` : ""}:`
    + ` handle it as more of that request, with its history, and record its Done naming ${followUp.requestId})`;
}

export interface RequestFollowUpDeps {
  /** request-done.ts reopen, as the operator: a Done record does not hold it. */
  reopen(owner: string, messageId: string, note: string): Promise<{ ok: boolean; line: string }>;
  send(owner: string, content: string, options: { person: boolean; client?: NousClientContext; mobile?: { device: string; scopes: string[] }; clientId?: string; quoteId: string; followUp: NousFollowUp }): Promise<NousMessage>;
  byClientId(owner: string, clientId: string): Promise<NousMessage | null>;
  getMessage(owner: string, id: string): Promise<NousMessage | null>;
  inbox: {
    followUp(owner: string, threadId: string, message: Pick<NousMessage, "id" | "content" | "createdAt">): Promise<void>;
    answer(owner: string, followUpId: string, answer: Pick<NousMessage, "id" | "content" | "createdAt">): Promise<void>;
    syncRef(owner: string, ref: string): Promise<void>;
  };
  /** Throws unless a person at the dock or a paired phone sent the request (a chat message's own test). */
  assertPerson?(request: FastifyRequest): void;
  warn?(details: Record<string, unknown>, message: string): void;
}

export function createRequestFollowUp(deps: RequestFollowUpDeps) {
  const warn = (details: Record<string, unknown>, message: string) => deps.warn?.(details, message);
  // A retry under the same clientId waits for the first try and answers its message: one prompt is never sent twice.
  const sending = new Map<string, Promise<{ message: NousMessage; reopened: boolean }>>();

  async function sendNow(owner: string, thread: InboxThread, events: readonly InboxEvent[], input: { prompt: string; clientId?: string },
    sender: { person: boolean; client?: NousClientContext; mobile?: { device: string; scopes: string[] } }) {
    const requestId = thread.refs.requestId!;
    const known = input.clientId ? await deps.byClientId(owner, input.clientId) : null;
    if (known) return { message: known, reopened: false };
    const doneRef = events.findLast((event) => event.type === "REPORT" && event.ref?.startsWith("notification:"))?.ref;
    // Reopened first, so the request reads In progress before Nous's turn reads the requests; one already open stays as it is.
    const reopen = await deps.reopen(owner, requestId, `Operator follow-up in the Inbox${doneRef ? ` after Done ${doneRef}` : ""}: ${input.prompt}`);
    const message = await deps.send(owner, input.prompt, { person: sender.person, quoteId: requestId,
      followUp: { requestId, threadId: thread.id, ...(doneRef ? { doneRef } : {}) },
      ...(sender.client ? { client: sender.client } : {}), ...(sender.mobile ? { mobile: sender.mobile } : {}), ...(input.clientId ? { clientId: input.clientId } : {}) });
    await deps.inbox.followUp(owner, thread.id, message);
    // The full requests sync is heavy; the Thread already shows the prompt, the request's own status follows in the background.
    void deps.inbox.syncRef(owner, requestId).catch((error) => warn({ err: error, owner, requestId }, "Inbox follow-up sync failed."));
    return { message, reopened: reopen.ok };
  }

  /** FOLLOW_UP on a Thread: only a request's Thread takes one. */
  async function send(owner: string, thread: InboxThread, events: readonly InboxEvent[], input: { prompt: string; clientId?: string },
    sender: { person: boolean; client?: NousClientContext; mobile?: { device: string; scopes: string[] } }): Promise<{ message: NousMessage; reopened: boolean }> {
    if (!thread.refs.requestId) throw new SpaceConflictError("Only a request's thread takes a follow-up.");
    if (!input.clientId) return sendNow(owner, thread, events, input, sender);
    const key = `${owner} ${input.clientId}`;
    const earlier = sending.get(key);
    const work = (async () => { await earlier?.catch(() => undefined); return sendNow(owner, thread, events, input, sender); })();
    sending.set(key, work);
    try { return await work; } finally { if (sending.get(key) === work) sending.delete(key); }
  }

  return {
    send,
    /** The Inbox route's FOLLOW_UP (InboxRoutesDeps.followUp): sent as the chat sends, with where the operator wrote from. */
    async route(request: FastifyRequest, owner: string, thread: InboxThread, events: InboxEvent[], input: { prompt: string; clientId?: string }) {
      let person = Boolean(deps.assertPerson);
      try { deps.assertPerson?.(request); } catch { person = false; }
      const sent = await send(owner, thread, events, input, { person, client: requestNousClient(request),
        ...(request.mobileDevice ? { mobile: { device: request.mobileDevice.id, scopes: request.mobileDevice.scopes } } : {}) });
      return { messageId: sent.message.id, reopened: sent.reopened };
    },
    /** An answer of Nous's (interim ones too): each follow-up it replies to gets it in its Thread. Never throws (the answer is stored already). */
    async answered(owner: string, answer: NousMessage): Promise<void> {
      const replyTo = (answer.meta as { replyTo?: unknown } | undefined)?.replyTo;
      if (!Array.isArray(replyTo)) return;
      for (const id of replyTo) {
        if (typeof id !== "string") continue;
        try {
          const message = await deps.getMessage(owner, id);
          if (message?.kind === "OPERATOR" && followUpOf(message)) await deps.inbox.answer(owner, id, answer);
        } catch (error) { warn({ err: error, owner, id }, "Inbox follow-up answer failed."); }
      }
    }
  };
}
export type RequestFollowUp = ReturnType<typeof createRequestFollowUp>;
