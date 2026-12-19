import type { NousDecisionAction, NotificationListQuery, SpaceNotification } from "@space/contracts";
import { allNotifications, CLOSED_PANE_NOTICE_PREFIX, NOUS_PLAN_NOTICE_PREFIX } from "./pane-notices.js";

/**
 * 17/12 (nous_msg:3bc75a68, mailrule:ui78SX0-UyPX): a closed Mail Copilot pane's six rule cards were carried as one card that answered Nous; the
 * operator's Approve decided nothing. Such a card is now carried alone (plan-needs-you `carry`, `decidesOneItem`); an answer lost before is
 * applied once from the server at start (`carryOrphans`), and the other merged items are asked again, each on its own card.
 */
type Ask = { question?: string; answer?: { kind?: string; copilot?: string; item?: string; itemId?: string } };
const askOf = (card: Pick<SpaceNotification, "payload">) => card.payload.ask as Ask | undefined;

export interface LostDecisionDeps {
  notifications: {
    list(owner: string, query: NotificationListQuery): Promise<SpaceNotification[]>;
    get(owner: string, id: string): Promise<SpaceNotification | null>;
    addPayload(owner: string, id: string, payload: Record<string, unknown>, closed?: boolean): Promise<SpaceNotification | null>;
  };
  /** The Needs you click's own path (wiring `decideCopilot`). */
  decide(owner: string, action: Extract<NousDecisionAction, { type: "COPILOT" }>): Promise<string>;
  /** Whether the copilot's rule still waits for a decision: an answer is never applied over a later one.
   * shortcut: wiring reads Mail rules only (the 17/12 loss); give Marketing and Freelance their PROPOSED read when one of theirs is lost. */
  rulePending(owner: string, copilot: string, itemId: string): Promise<boolean>;
  /** plan-needs-you `carry` with the cards to carry. */
  carry(owner: string, paneId: string, cards: SpaceNotification[]): Promise<number>;
}

/** Run at start: each carried card the operator answered Approve or Decline that only reached Nous, once (`payload.replayed`). */
export async function replayLostDecisions(owner: string, deps: LostDecisionDeps): Promise<{ decided: string[]; asked: number; failed: string[] }> {
  const result = { decided: [] as string[], asked: 0, failed: [] as string[] };
  const answered = (await allNotifications(deps.notifications.list, owner, { status: "ALL", source: "NOUS", payloadHas: "carried" })).filter((card) => {
    const answer = card.payload.answer as { text?: unknown; routed?: unknown } | undefined;
    return card.status === "ACKED" && !card.payload.replayed && answer?.routed === "NOUS" && (answer.text === "Approve" || answer.text === "Decline")
      && (card.dedupeKey?.startsWith(CLOSED_PANE_NOTICE_PREFIX) || card.dedupeKey?.startsWith(NOUS_PLAN_NOTICE_PREFIX));
  });
  for (const card of answered) try {
    const carried = (card.payload.carried as Array<{ id?: string; paneId?: string }>).filter((entry) => entry.id && entry.paneId);
    const originals = (await Promise.all(carried.map(async (entry) => ({ paneId: entry.paneId!, card: await deps.notifications.get(owner, entry.id!) }))))
      .filter((entry): entry is { paneId: string; card: SpaceNotification } => Boolean(entry.card));
    // shortcut: rules only (a lost review Approve could send a stale mail); add another item when its own pending check exists.
    const pendingRule = async (original: SpaceNotification) => {
      const target = askOf(original)?.answer;
      return target?.kind === "COPILOT_DECISION" && target.item === "RULE" && target.copilot && target.itemId && await deps.rulePending(owner, target.copilot, target.itemId) ? target : null;
    };
    const [first, ...rest] = originals;
    let decided: string | null = null;
    // The operator saw the first card's question only: the answer is that card's.
    const target = first && askOf(first.card)?.question === askOf(card)?.question ? await pendingRule(first.card) : null;
    if (target) {
      decided = await deps.decide(owner, { type: "COPILOT", copilot: target.copilot as never, item: "RULE", itemId: target.itemId!, paneId: null,
        decision: (card.payload.answer as { text: string }).text === "Approve" ? "approve" : "reject" });
      result.decided.push(target.itemId!);
    }
    // The rest were never shown: each still pending is asked again on its own card (status read: carry moves only waiting cards).
    let askedAgain = 0;
    for (const entry of rest) {
      if (await pendingRule(entry.card)) askedAgain += await deps.carry(owner, entry.paneId, [{ ...entry.card, status: "READ" }]);
    }
    result.asked += askedAgain;
    await deps.notifications.addPayload(owner, card.id, { replayed: { at: new Date().toISOString(), decided, askedAgain } }, true);
  } catch {
    // Not marked: the next start tries it again; one failing card never holds back the others.
    result.failed.push(card.id);
  }
  return result;
}
