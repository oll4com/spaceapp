// The Score's open requests are the Requests tab's In progress + Not done (12/12 report audit: the Score said 15, the tab 14;
// 14/12: it said 14, the tab 12, from a note on a message that does not exist and one whose request was already Done).
import type { NousOpenRequest } from "./request-done.js";

type OpenNote = Pick<NousOpenRequest, "messageId" | "summary" | "openedAt">;
type Listed = { messageId: string; text: string; createdAt: string };

/** Every In progress and Not done the tab lists, once each; an open-request note only gives its summary and opening time. */
export function scoreRequests(open: OpenNote[], inProgress: Listed[], notDone: Listed[]): Array<{ id: string | null; summary: string; openedAt: string }> {
  const notes = new Map(open.filter((request) => request.messageId).map((request) => [request.messageId!, request]));
  return [...inProgress, ...notDone].map((message) => {
    const note = notes.get(message.messageId);
    return note ? { id: message.messageId, summary: note.summary, openedAt: note.openedAt }
      : { id: message.messageId, summary: message.text.slice(0, 300) || "Files only", openedAt: message.createdAt };
  });
}
