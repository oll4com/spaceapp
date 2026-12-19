import type { NotificationRaiseInput, SpaceNotification } from "@space/contracts";

/**
 * Operator 7/12 (Mail Copilot card 7621b605 closed as a "Duplicate of browser handoff notification:f8519ba9…" and lost when that handoff
 * ended): a card closed as a duplicate of a waiting card rides on it (`payload.folded`) and is raised again when that card closes.
 */
const FOLD_TARGET = /duplicate\b[^]*?\b(notification:[A-Za-z0-9_-]+)/iu;

/** The waiting card a close reason folds into, or null. */
export const foldTargetOf = (reason: unknown, selfId: string): string | null => {
  const id = typeof reason === "string" ? FOLD_TARGET.exec(reason)?.[1] ?? null : null;
  return id && id !== selfId ? id : null;
};

export type FoldedCard = Pick<NotificationRaiseInput, "roomId" | "paneId" | "source" | "kind" | "severity" | "title" | "body" | "link" | "dedupeKey" | "payload"> & { id: string };

/** What a folded card keeps on its target: enough to raise it again (its own folded cards come along, flat). */
export function foldedEntries(card: SpaceNotification): FoldedCard[] {
  const { folded: _folded, resolvedReason: _reason, resolvedBy: _by, ...payload } = card.payload;
  return [{ id: card.id, roomId: card.roomId, paneId: card.paneId, source: card.source, kind: card.kind, severity: card.severity, title: card.title,
    body: card.body, link: card.link, dedupeKey: card.dedupeKey, payload }, ...foldedOn(card)];
}

/** The cards folded into this one. */
export const foldedOn = (card: Pick<SpaceNotification, "payload">): FoldedCard[] => Array.isArray(card.payload.folded) ? card.payload.folded as FoldedCard[] : [];
/** 17/12 (mailrule:ui78SX0-UyPX): an ask that decides its own item (a copilot's rule, review, question; a mail fix) is never merged into or folded as another card. */
export const decidesOneItem = (card: Pick<SpaceNotification, "payload">) =>
  ["COPILOT_DECISION", "COPILOT_QUESTION", "MAIL_FIX"].includes((card.payload.ask as { answer?: { kind?: string } } | undefined)?.answer?.kind ?? "");
/** 18/12 (VM 203, card cf743ece): the operator's answer on a Nous card that names a folded card among its items answers that card too, so it is not raised again. */
export const answeredOn = (card: Pick<SpaceNotification, "payload">, foldedId: string): boolean =>
  Boolean(card.payload.answer) && Array.isArray(card.payload.items) && (card.payload.items as Array<{ ref?: unknown }>).some((item) => item?.ref === foldedId);
