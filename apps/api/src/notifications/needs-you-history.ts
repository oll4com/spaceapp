import { isDeepStrictEqual } from "node:util";
import { NOTIFICATION_SOURCE_LABELS, needsYouAsk, needsYouHistory, type NeedsYouHistory, type NotificationRaiseInput, type SpaceNotification } from "@space/contracts";

// Operator 12/12 (plan clipboard:wPbwNNNHg2q7 stage 7): a card asked again carries what came before, a close says who and why, and a refresh that
// changes nothing is no event (one Nous card logged 536 events in 134 minutes). Notes: docs/agents/needs-you.md.

// Technical: a new card carries its newest earlier cards; Show everything (EARLIER) reads every one of them.
export const HISTORY_ON_CARD = 10;
const words = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : undefined;

/** Who ended a closed card: whoever answered it (the operator unless the answer names another), else whom the close named, else the card's own source. */
export function needsYouClosedBy(card: Pick<SpaceNotification, "status" | "source" | "payload">): string {
  if (card.status === "ACKED") return words((card.payload.answer as { by?: unknown } | undefined)?.by) ?? "You";
  const by = words(card.payload.resolvedBy);
  return by === "nous" ? "Nous" : by ?? NOTIFICATION_SOURCE_LABELS[card.source];
}

/** One history entry for `card`: its question, and the operator's answer or who closed it and why. */
export function historyEntry(card: SpaceNotification, how: NeedsYouHistory["how"]): NeedsYouHistory {
  const answer = words((card.payload.answer as { text?: unknown } | undefined)?.text);
  const closed = card.status === "ACKED" || card.status === "RESOLVED";
  const reason = card.status === "RESOLVED" ? words(card.payload.resolvedReason) : undefined;
  return { how, id: card.id, at: card.resolvedAt ?? card.ackedAt ?? card.updatedAt, question: words(needsYouAsk(card).question) ?? card.title,
    ...(answer ? { answer } : {}), ...(closed ? { by: needsYouClosedBy(card) } : {}), ...(reason ? { reason } : {}) };
}

/** The history a new card of a subject starts with: the earlier card's own earlier cards, then the earlier card itself (a question folded there was not replaced here). */
export const startedHistory = (earlier: SpaceNotification): NeedsYouHistory[] =>
  [...needsYouHistory(earlier).filter((entry) => entry.how === "EARLIER"), historyEntry(earlier, "EARLIER")].slice(-HISTORY_ON_CARD);

const wordsOf = (question: string) => new Set(question.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []);
/**
 * Review 12/12: a pane's handoff key, a plan's key and a browser tab each hold many different questions over time, so a card was "asked before"
 * only by an earlier one that had folded its key in, on the same linked thing (never a tab), or with its question: the same, or the shorter one's
 * words in the longer (60% of four or more as `sameNeedsYouTopic`, all of two or three).
 * shortcut: only the newest closed card of the subject is read (`earlierCard`), so a same question behind a different one is not found; read the
 * subject's closed cards a page at a time when the log shows such cards.
 */
export function askedBefore(earlier: SpaceNotification, card: Pick<SpaceNotification, "title" | "body" | "link" | "payload" | "dedupeKey">): boolean {
  if (card.dedupeKey && Array.isArray(earlier.payload.mergedKeys) && earlier.payload.mergedKeys.includes(card.dedupeKey)) return true;
  const target = card.link.target;
  if (target && !target.startsWith("tab:") && earlier.link.target === target) return true;
  const [was, now] = [needsYouAsk(earlier).question.trim().toLowerCase(), needsYouAsk(card).question.trim().toLowerCase()];
  const [small, large] = [wordsOf(was), wordsOf(now)].sort((left, right) => left.size - right.size) as [Set<string>, Set<string>];
  return was === now || (small.size >= 2 && [...small].filter((word) => large.has(word)).length / small.size >= (small.size >= 4 ? 0.6 : 1));
}

/** Who closed a card and why. */
export const closedByWhy = (card: SpaceNotification) =>
  `${needsYouClosedBy(card)} · ${words(card.payload.resolvedReason) ?? (card.payload.dismissed ? "closed without answering" : "no reason was recorded")}`;
/** The CLOSED line of a card closed without the operator's answer (Inbox Thread, Done). */
export const closedWithoutAnswer = (card: SpaceNotification) => `Closed without your answer · ${closedByWhy(card)}`;

/** A refresh changed nothing anyone reads (its time aside): no event, no log line, no re-render. */
export const sameCard = (before: SpaceNotification, after: SpaceNotification) => before.id === after.id
  && (["title", "body", "severity", "status", "link", "roomId", "paneId", "readAt", "payload"] as const).every((key) => isDeepStrictEqual(before[key], after[key]));

// A JSON shape that ignores key order (jsonb reorders keys).
const canon = (value: unknown): unknown => Array.isArray(value) ? value.map(canon) : value && typeof value === "object"
  ? Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => [key, canon(entry)])) : value;
const same = (left: unknown, right: unknown) => JSON.stringify(canon(left)) === JSON.stringify(canon(right));
// What Space writes on a stored card after its raise and a refresh keeps (the stores' `CARRIED`, Mark read, files): a raise without them changes nothing.
const ADDED_AFTER_RAISE = new Set(["translated", "mailTranslated", "markedReadAt", "back", "files", "recall", "history"]);

/** A refresh that would store the same words, link and payload is no event: no write at all (`sameCard` then has nothing to publish). */
export function unchangedRefresh(existing: SpaceNotification, input: NotificationRaiseInput): boolean {
  if (existing.title !== input.title || existing.body !== input.body || existing.severity !== input.severity || !same(existing.link, input.link)
    || (input.roomId !== null && input.roomId !== existing.roomId) || (input.paneId !== null && input.paneId !== existing.paneId)) return false;
  const keys = new Set([...Object.keys(existing.payload), ...Object.keys(input.payload)]);
  return [...keys].every((key) => key in input.payload ? same(existing.payload[key], input.payload[key]) : ADDED_AFTER_RAISE.has(key));
}
