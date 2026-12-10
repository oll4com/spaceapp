import type { NeedsYouAsk, NotificationRaiseInput } from "@space/contracts";
import { withCheckedBlock } from "../nous/pane-notices.js";

type Base = Pick<NotificationRaiseInput, "ownerUserId" | "roomId" | "paneId" | "source" | "link">;

/**
 * Operator 30/11 (nous_msg:0e4208da «δεν καταλαβαινω την ερωτηση»): a copilot's NEEDS_USER is its ask alone as the question card (title = the
 * question), its details a separate INFO report with no answer box ending "What you need to do: …"; with no ask only the report goes out.
 */
export async function raiseNeedsUserSplit(raise: (input: NotificationRaiseInput) => Promise<unknown>, input: Base & { paneTitle: string; eventId: string;
  message: string; dedupeKey: string; reportKey?: string; ask: NeedsYouAsk | null; checked: string[]; telegram: boolean; payload?: Record<string, unknown> }): Promise<void> {
  const { paneTitle, eventId, message, dedupeKey, reportKey, ask, checked, telegram, payload, ...base } = input;
  const question = ask?.question.trim() ?? null;
  if (!question || message.trim() !== question) await raise({ ...base, kind: "REPORT", severity: "INFO", title: `${paneTitle}: ${message.split(/(?<=[.!?;])\s|\n/)[0]!.trim()}`.slice(0, 200),
    body: `${message}\n\nWhat you need to do: ${question ? `${question} (asked in its own card)` : "nothing"}`, dedupeKey: reportKey ?? `${dedupeKey}:report`, payload: { eventId }, telegram: null });
  if (!ask || !question) return;
  // Goal ee5a573e: a NEEDS_USER card says what the copilot checked first (the daily REVIEW counts the bare ones).
  await raise({ ...base, kind: "NEEDS_USER", severity: "ATTENTION", title: question.slice(0, 200), body: withCheckedBlock(question, checked, 2_000), dedupeKey,
    payload: { ...payload, eventId, ask }, telegram: telegram ? true : null });
}
