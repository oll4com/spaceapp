import { NOUS_ATTACHMENTS_MARKER, type NousMessage, type NousQuote, type NousReaction } from "@space/contracts";

// Messenger-style reactions and replies in the Nous chat (operator nous_msg:b1e70172, plan clipboard:rffIa5wou-MH).

const clip = (text: string, max: number) => text.length > max ? `${text.slice(0, max - 1)}…` : text;
const QUOTE_CHARS = 300;

/** What an operator message stores when it replies to `quoted`: its words as they were, without the files block. */
export function quoteFor(quoted: NousMessage): NousQuote {
  return { id: quoted.id, kind: quoted.kind, text: clip((quoted.content.split(NOUS_ATTACHMENTS_MARKER)[0] ?? "").trim() || "(files)", QUOTE_CHARS) };
}

const quoteOf = (message: NousMessage): NousQuote | null => {
  const quote = message.meta?.quote as Partial<NousQuote> | undefined;
  return quote && typeof quote.id === "string" && typeof quote.text === "string" ? { id: quote.id, kind: quote.kind ?? "ANSWER", text: quote.text } : null;
};

/** The words before an operator message that replies to another: which message and what it said, so Nous answers in that context. */
export function quoteNote(message: NousMessage): string {
  const quote = quoteOf(message);
  if (!quote) return "";
  return ` (replying to ${quote.kind === "OPERATOR" ? "their own earlier message" : "your message"} [${quote.id}]: "${quote.text}")`;
}

export const reactionOf = (message: NousMessage): NousReaction | null => {
  const reaction = message.meta?.reaction as Partial<NousReaction> | undefined;
  return reaction && typeof reaction.emoji === "string" && typeof reaction.at === "string" ? { emoji: reaction.emoji as NousReaction["emoji"], at: reaction.at } : null;
};

/** The history line of the operator's reaction on an answer, placed at the time they reacted: a signal to read, never a message to answer. */
export function reactionLine(message: NousMessage): { id: string; at: string; text: string } | null {
  const reaction = message.kind === "ANSWER" ? reactionOf(message) : null;
  if (!reaction) return null;
  return { id: `${message.id}#reaction`, at: reaction.at,
    text: `Operator reacted ${reaction.emoji} to your message [${message.id}]: "${clip(message.content.trim(), 160)}" (a reaction only: nothing to answer; take it as their feedback)` };
}
