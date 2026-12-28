/**
 * Needs you plan stage 4 (clipboard:wPbwNNNHg2q7, operator 12/12): an answer that asks for more information or reports a problem is no
 * answer. The card stays open with it (`payload.back`), the asker's reply comes back onto the same card, and it never ends silently.
 * Here: which answers are one, the fixed words each side gets, and what a later raise of the card added.
 */
import { NEEDS_YOU_BACK_REPLY_MS, needsYouAsk, needsYouBack, needsYouBriefGaps, needsYouBackOwed, NEEDS_YOU_PROBLEM_OPTIONS,
  type NeedsYouBack, type NeedsYouBackKind, type SpaceNotification } from "@space/contracts";
import { CARD_STAYS_OPEN } from "../space-lines.js";

type Card = Pick<SpaceNotification, "source" | "title" | "body" | "payload">;
/**
 * Which kind of answer back this is, or null for an answer that closes the card (Φ1.3: never read from words). The card's button (`input.back`)
 * and the preset problem options (NEEDS_YOU_PROBLEM_OPTIONS) count; typed words, a field form and every other option are answers.
 */
export function needsYouBackKind(_card: Card, input: { option?: string; text?: string; back?: NeedsYouBackKind }): NeedsYouBackKind | null {
  return input.back ?? (input.option && NEEDS_YOU_PROBLEM_OPTIONS.includes(input.option) ? "PROBLEM" : null);
}

const GAP_WORDS: Record<string, string> = { SUBJECT: "what it is about", SUBJECT_IS_QUESTION: "a subject that is not the question again", WHY: "why it needs the operator",
  ORIGIN: "where it comes from", FIXED_QUESTION: "a question of its own, not a stock one", EFFECTS: "what each answer does" };
/** What the card's brief lacks, in words for its asker; what the server could not look up (LOOKUP_ gaps) is not the asker's to add. */
const gapsOf = (card: Card) => needsYouBriefGaps(card).flatMap((gap) => GAP_WORDS[gap] ?? []);
const minutes = NEEDS_YOU_BACK_REPLY_MS / 60_000;
const said = (kind: NeedsYouBackKind) => kind === "UNCLEAR" ? "asked back (the card was not clear to them: a correction)" : "reported a problem";

/** How a reader tells a question back from an answer in Nous's conversation (`cardAnswerOnly`, progress.ts): the start of the note below. */
export const NEEDS_YOU_ASKED_BACK_NOTE = `\n(${CARD_STAYS_OPEN}: the operator asked back`;
/** Appended to the operator's words when they go to Nous: stop-order.ts and work-claims.ts strip it from his own words by its first three words. */
export const needsYouBackNousNote = (kind: NeedsYouBackKind, id: string) => `\n(${CARD_STAYS_OPEN}: the operator ${said(kind)}; reply on this same card ${id}, never a new one.)`;

/** Appended to the operator's words in the asking pane: the card is still open, and the reply belongs on it. */
export function needsYouBackPaneNote(card: Card, kind: NeedsYouBackKind): string {
  const gaps = gapsOf(card);
  return `\nThis is no answer: the operator ${said(kind)}. Your card stays open and waits ${minutes} minutes for you. Reply on that same card: report needs-you again `
    + `for the same matter, answering their words in plain language${gaps.length ? `, and add what the card lacks: ${gaps.join("; ")}` : ""}. Never a new card for it.`;
}

/** Nous's line (`card-back:<id>`), whoever got the words: Nous sees every card that did not close, and replies itself when nobody else can. */
export function needsYouBackNousLine(card: Card & { id: string }, entry: NeedsYouBack, where: string, question: string): string {
  const gaps = gapsOf(card);
  const until = new Date(Date.parse(entry.at) + NEEDS_YOU_BACK_REPLY_MS).toISOString().slice(11, 16);
  return `The operator ${said(entry.kind)} on Needs-you card ${card.id}${where ? ` (${where})` : ""} "${question}": "${entry.text}". The card stays open, out of Needs you until ${until} UTC. `
    + (entry.to.kind === "AGENT" ? `${entry.to.name} got their words and owes the reply: see that it reports needs-you again for the same matter (the same card).`
      : "The reply is yours: raise the same card again (space_notify_operator for the same pane or plan) answering their words in plain language.")
    + `${gaps.length ? ` The card lacks: ${gaps.join("; ")}.` : ""} Never a new card for it; with no reply by ${until} UTC it returns to Needs you as "No reply from ${entry.to.name}".`;
}

/** Nous is off and no asker is there: Space's own reply on the card, so the operator is not left waiting for nobody. */
export const NEEDS_YOU_BACK_NOBODY = "Nous is off and nobody else can reply to this. Show everything (under More) has all that Space knows about it.";

const linesOf = (card: Card) => [card.title, needsYouAsk(card).question, ...card.body.split("\n")].map((line) => line.trim()).filter(Boolean);
/**
 * A raise onto a card whose asker owes a reply is that reply when it says something the card did not: the card's `payload.back` with the
 * reply's time and what was added. Null when nothing is owed, the text is the same (a producer's periodic refresh), or the raise carries its own `back`.
 */
export function needsYouBackReply(prior: Card, next: Card, at: string): NeedsYouBack[] | null {
  if (!needsYouBackOwed(prior) || next.payload.back != null) return null;
  const before = new Set(linesOf(prior)), added = [...new Set(linesOf(next))].filter((line) => !before.has(line));
  if (!added.length) return null;
  const back = needsYouBack(prior);
  return [...back.slice(0, -1), { ...back.at(-1)!, repliedAt: at, added: added.join("\n") }];
}
