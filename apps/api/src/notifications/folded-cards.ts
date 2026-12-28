import type { NotificationRaiseInput, SpaceNotification } from "@space/contracts";

/**
 * Operator 7/12 (Mail Copilot card 7621b605 closed as a "Duplicate of browser handoff notification:f8519ba9…" and lost when that handoff
 * ended): a card closed as a duplicate of a waiting card rides on it (`payload.folded`) and is raised again when that card closes.
 */
// format: id-prefix
const CARD_ID = /\bnotification:[A-Za-z0-9_-]+/g;

/** The other card a close reason names, or null: the id decides, whatever the words ("Duplicate of", "Moved to my card"). */
export const foldTargetOf = (reason: unknown, selfId: string): string | null =>
  (typeof reason === "string" ? reason.match(CARD_ID) : null)?.find((id) => id !== selfId) ?? null;

export type FoldedCard = Pick<NotificationRaiseInput, "roomId" | "paneId" | "source" | "kind" | "severity" | "title" | "body" | "link" | "dedupeKey" | "payload"> & { id: string };

/** What a folded card keeps on its target: enough to raise it again (its own folded cards come along, flat). Its answer stays behind: raised again, it asks anew. */
export function foldedEntries(card: SpaceNotification): FoldedCard[] {
  const { folded: _folded, resolvedReason: _reason, resolvedBy: _by, answer: _answer, ...payload } = card.payload;
  return [{ id: card.id, roomId: card.roomId, paneId: card.paneId, source: card.source, kind: card.kind, severity: card.severity, title: card.title,
    body: card.body, link: card.link, dedupeKey: card.dedupeKey, payload }, ...foldedOn(card)];
}

/** The cards folded into this one. */
export const foldedOn = (card: Pick<SpaceNotification, "payload">): FoldedCard[] => Array.isArray(card.payload.folded) ? card.payload.folded as FoldedCard[] : [];
/** 17/12 (mailrule:ui78SX0-UyPX): an ask that decides its own item (a copilot's rule, review, question; a mail fix) is never merged into or folded as another card. */
export const decidesOneItem = (card: Pick<SpaceNotification, "payload">) =>
  ["COPILOT_DECISION", "COPILOT_QUESTION", "MAIL_FIX"].includes((card.payload.ask as { answer?: { kind?: string } } | undefined)?.answer?.kind ?? "");
/** 18/12 (lab VM, card cf743ece): the operator's answer on a Nous card that names a folded card among its items answers that card too, so it is not raised again. */
export const answeredOn = (card: Pick<SpaceNotification, "payload">, foldedId: string): boolean =>
  Boolean(card.payload.answer) && Array.isArray(card.payload.items) && (card.payload.items as Array<{ ref?: unknown }>).some((item) => item?.ref === foldedId);
/** The operator answered this card themselves (an answer Space gave carries `by`). */
export const operatorAnswered = (card: Pick<SpaceNotification, "payload">): boolean => {
  const answer = card.payload.answer as { text?: unknown; by?: unknown } | undefined;
  return typeof answer?.text === "string" && answer.by === undefined;
};
/** What Nous reads when the card writer found two waiting cards with one ask: the cards' ids only, their words are theirs to read. */
export const sameAskNotice = (card: Pick<SpaceNotification, "id">, other: Pick<SpaceNotification, "id">) =>
  `Needs you cards ${card.id} and ${other.id} look like the same ask (the card writer's reading, not checked). Read both. If doing it once settles both, close the one that says less with `
  + "space_resolve_notification and the reason \"Duplicate of <the other card's id>\": it rides on the other. If they differ in any step, document or account, leave both.";
