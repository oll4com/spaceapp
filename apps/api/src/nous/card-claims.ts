import { waitsOnOperator, type SpaceNotification } from "@space/contracts";
import { unknownRefs } from "./named-refs.js";

const CARD_ID = /(?<![\w:-])notification:[A-Za-z0-9_-]{6,80}(?![A-Za-z0-9_-])/g;
const CLAIMS_WAITING = /\b(?:open|opened|waiting|waits|pending)\b|needs you|ανοιχτ|περιμέν|εκκρεμ/i;
const SENTENCE = /[^.!?\n]+[.!?]*/g;

const at = (iso: string | null | undefined) => iso ? `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC` : "earlier";

/** What became of a card that no longer waits on the operator, in one clause. */
export function cardOutcome(card: SpaceNotification): string {
  const answer = card.payload.answer as { text?: unknown; at?: unknown } | undefined;
  if (card.status === "ACKED") return typeof answer?.text === "string" && answer.text.trim()
    ? `you answered it at ${at(typeof answer.at === "string" ? answer.at : card.ackedAt)}: «${answer.text.trim().slice(0, 300)}»`
    : `you acknowledged it at ${at(card.ackedAt)}`;
  const reason = typeof card.payload.resolvedReason === "string" ? card.payload.resolvedReason.trim() : "";
  if (card.status === "RESOLVED") return `it was closed at ${at(card.resolvedAt)}${reason ? `: ${reason}` : ""}`;
  return "it is not in Needs you";
}

/**
 * Operator 8/12 (nous_msg:4035f0c522c548d88ed73679): Nous wrote "the card is already open in Needs you" about a card the operator had
 * just answered. A sentence that names a card and says it is open or waiting is checked at send time; a card that no longer waits gets
 * the sentence rewritten to what became of it. Unknown ids stay for `unknownRefs`.
 * shortcut: one sentence per claim (the id and the claim in the same sentence); widen when Nous splits them.
 */
export async function correctCardClaims(text: string, getCard: (id: string) => Promise<SpaceNotification | null>): Promise<{ text: string; corrected: string[] }> {
  const ids = [...new Set(text.match(CARD_ID) ?? [])];
  if (!ids.length) return { text, corrected: [] };
  const cards = new Map(await Promise.all(ids.map(async (id) => [id, await getCard(id).catch(() => null)] as const)));
  const corrected = new Set<string>();
  const next = text.replace(SENTENCE, (sentence) => {
    if (!CLAIMS_WAITING.test(sentence)) return sentence;
    const stale = (sentence.match(CARD_ID) ?? []).map((id) => cards.get(id)).filter((card): card is SpaceNotification => Boolean(card) && !waitsOnOperator(card!));
    if (!stale.length) return sentence;
    stale.forEach((card) => corrected.add(card.id));
    const lead = /^\s*(?:[-*+>]\s+)?/.exec(sentence)![0];
    return `${lead}${stale.map((card) => `Card ${card.id} is no longer in Needs you: ${cardOutcome(card)}.`).join(" ")}`;
  });
  return { text: next, corrected: [...corrected] };
}

/** Nous's checks of the refs a final answer names, for its service deps. */
export const namedRefChecks = (getCard: (owner: string, id: string) => Promise<SpaceNotification | null>) => ({
  unknownRefs: (owner: string, text: string) => unknownRefs(text, async (id) => Boolean(await getCard(owner, id))),
  cardClaims: (owner: string, text: string) => correctCardClaims(text, (id) => getCard(owner, id))
});
