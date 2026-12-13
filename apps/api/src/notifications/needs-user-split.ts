import type { NeedsYouAsk, NotificationRaiseInput } from "@space/contracts";
import { withCheckedBlock } from "../nous/pane-notices.js";

type Base = Pick<NotificationRaiseInput, "ownerUserId" | "roomId" | "paneId" | "source" | "link">;

/**
 * Operator 30/11 (nous_msg:0e4208da «δεν καταλαβαινω την ερωτηση»): a copilot's NEEDS_USER card is titled by its ask, never by its details.
 * Operator 12/12 (plan clipboard:wPbwNNNHg2q7 stage 5, the newer rule): the details are that card's body, under the question heading, and no
 * separate INFO report says them again; with no ask only the report goes out ("What you need to do: nothing").
 */
export async function raiseNeedsUserSplit(raise: (input: NotificationRaiseInput) => Promise<unknown>, input: Base & { paneTitle: string; eventId: string;
  message: string; dedupeKey: string; reportKey?: string; ask: NeedsYouAsk | null; checked: string[]; telegram: boolean; payload?: Record<string, unknown> }): Promise<void> {
  const { paneTitle, eventId, message, dedupeKey, reportKey, ask, checked, telegram, payload, ...base } = input;
  const question = ask?.question.trim() ?? null;
  if (!ask || !question) {
    await raise({ ...base, kind: "REPORT", severity: "INFO", title: `${paneTitle}: ${message.split(/(?<=[.!?;])\s|\n/)[0]!.trim()}`.slice(0, 200),
      body: `${message}\n\nWhat you need to do: nothing`, dedupeKey: reportKey ?? `${dedupeKey}:report`, payload: { eventId }, telegram: null });
    return;
  }
  // Goal ee5a573e: a NEEDS_USER card says what the copilot checked first (the daily REVIEW counts the bare ones).
  await raise({ ...base, kind: "NEEDS_USER", severity: "ATTENTION", title: question.slice(0, 200), body: needsUserBody(message, question, checked), dedupeKey,
    payload: { ...payload, eventId, ask }, telegram: telegram ? true : null });
}
/** The question card's body: the copilot's details under the question heading, then what it checked first. */
export const needsUserBody = (message: string, question: string, checked: readonly string[]) => withCheckedBlock(message.trim() || question, checked, 2_000);
