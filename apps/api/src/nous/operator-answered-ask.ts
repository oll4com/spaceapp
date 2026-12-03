import type { NousDecision, NousMessage, SpaceNotification } from "@space/contracts";
import { lumoraShopCard } from "../lumora-shop.js";
import { AUTO_APPROVED } from "./predictions.js";
import { operatorAsk } from "./tool-guards.js";

/**
 * Operator 28/11 14:00 BKK (Dana's hirelo1 interview card, answered «δεν με ενδιαφέρει» from the pane board): the operator's own message about
 * an ask's pane, or naming the ask, written after it, answers it. Then Nous may close the card with a reason and pass the answer to the pane.
 * Null: the operator has not answered it, so the guards hold.
 */
export function operatorAnswerTo(item: Pick<SpaceNotification, "id" | "paneId" | "createdAt">, messages: NousMessage[]): NousMessage | null {
  const after = Date.parse(item.createdAt);
  return messages.filter((message) => message.kind === "OPERATOR" && message.meta.person === true && Date.parse(message.createdAt) > after
    && ((item.paneId && (message.meta.refs as { paneId?: unknown } | undefined)?.paneId === item.paneId) || (item.id && message.content.includes(item.id))))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0] ?? null;
}

/**
 * Operator 3/12 nous_msg:ce8cce07 (example.invalid Needs you cards closed by Nous while held, "the pane takes it"): a shop card, held or shown,
 * closes only with a reason citing the operator's own message or a decision they (not an allowance) answered. Null: it may close.
 */
export async function lumoraCardStays(item: SpaceNotification, reason: string | undefined, look: {
  operatorMessage: (id: string) => Promise<unknown>; decision?: (id: string) => Promise<Pick<NousDecision, "status" | "answer"> | null> }): Promise<string | null> {
  if (!(operatorAsk(item) || item.kind === "REVIEW_REQUESTED") || !lumoraShopCard(`${item.title}\n${item.body ?? ""}`)) return null;
  for (const id of reason?.match(/nous_msg:[A-Za-z0-9_-]{6,80}/g) ?? []) if (await look.operatorMessage(id)) return null;
  for (const id of reason?.match(/nous_decision:[A-Za-z0-9_-]{6,80}/g) ?? []) {
    const decision = await look.decision?.(id).catch(() => null);
    if (decision && ["APPROVED", "DECLINED", "ANSWERED"].includes(decision.status) && !AUTO_APPROVED.test(decision.answer ?? "") && !/^Approved by the away grant/.test(decision.answer ?? "")) return null;
  }
  return `("${item.title}") is an example.invalid shop card (an order, customer, payment or refund): it stays in Needs you. Nothing closed. Close it only with a \`reason\` citing `
    + "the operator's own answer (nous_msg:<id>) or a decision they answered themselves (nous_decision:<id>) that shows it is done (operator 3/12 nous_msg:ce8cce07).";
}
