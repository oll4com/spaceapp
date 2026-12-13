// The Score's open requests are the Requests tab's In progress + Not done (12/12 report audit: the Score said 15, the tab 14).
import type { NousOpenRequest } from "./request-done.js";

type OpenNote = Pick<NousOpenRequest, "messageId" | "summary" | "openedAt">;
type Listed = { messageId: string; text: string; createdAt: string };

/** Open-request notes plus every Not done once each; a request the tab shows as Waits for you is the operator's, not counted. */
export function scoreRequests(open: OpenNote[], notDone: Listed[], waitsForYou: Listed[]): Array<{ id: string | null; summary: string; openedAt: string }> {
  const waiting = new Set(waitsForYou.map((request) => request.messageId));
  return [...open.filter((request) => !(request.messageId && waiting.has(request.messageId))).map((request) => ({ id: request.messageId, summary: request.summary, openedAt: request.openedAt })),
    ...notDone.filter((message) => !open.some((request) => request.messageId === message.messageId))
      .map((message) => ({ id: message.messageId, summary: message.text.slice(0, 300) || "Files only", openedAt: message.createdAt }))];
}
