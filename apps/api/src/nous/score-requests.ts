// The Score's open requests are the Requests tab's In progress + Not done (12/12 report audit: the Score said 15, the tab 14;
// 14/12: it said 14, the tab 12, from a note on a message that does not exist and one whose request was already Done).
import { requestMessageIds, type NousOpenRequest } from "./request-done.js";

type OpenNote = Pick<NousOpenRequest, "messageId" | "messageIds" | "summary" | "openedAt">;
type Listed = { messageId: string; text: string; createdAt: string; planId?: string };

/** Every In progress and Not done the tab lists, except one only its open plan holds (the Score already counts that plan), once each, titled by the operator's own words; an open-request note gives its state and opening time. */
export function scoreRequests(open: OpenNote[], inProgress: Listed[], notDone: Listed[]): Array<{ id: string | null; summary: string; openedAt: string; state?: string }> {
  const notes = new Map(open.flatMap((request) => requestMessageIds(request).map((id) => [id, request] as const)));
  return [...inProgress.filter((message) => !message.planId || notes.has(message.messageId)), ...notDone].map((message) => {
    const note = notes.get(message.messageId);
    return { id: message.messageId, summary: message.text.slice(0, 300) || "Files only", openedAt: note?.openedAt ?? message.createdAt, ...(note ? { state: note.summary } : {}) };
  });
}
