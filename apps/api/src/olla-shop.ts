/**
 * Operator 3/12 nous_msg:ce8cce07df3b475983dbd94c («πρέπει πάντα να ελέγχουμε την πληρωμή», the example.invalid Needs you cards were lost; the
 * #160372 reply went out under maySend unseen): example.invalid shop cards and mail stay the operator's, and a customer reply about money carries a payment check.
 */
export const LUMORA_MAILBOX = "info@example.invalid";
const SHOP = /\bolla(?:\.gr)?\b|\bskroutz\b|\btemu\b/iu;
const SHOP_TOPIC = /\border|\bcustomer|\bpayment|\bpaid\b|\bdeposit|\brefund|παραγγελ|πελ[αά]τ|πληρ[ωώ]|κατ[αά]θεσ|επιστροφ/iu;
// Any mailbox: "order" only as an order number or "your order" ("in order to" is no order).
const MONEY_TOPIC = /\border\s*(?:#|no\.?\s*)?\d|\byour order\b|\bpayments?\b|\bpaid\b|\bdeposit|\brefund|\bbank transfer\b|παραγγελ|πληρ[ωώ]|κατ[αά]θεσ|αντικαταβολ|επιστροφ\p{L}*\s+(?:των\s+)?χρημ[αά]των/iu;
const PAYMENT_TOPIC = /\bpayment|\bpaid\b|\bdeposit|\bdeliver|\bshipp|\brefund|πληρ[ωώ]|κατ[αά]θεσ|παρ[αά]δοσ|αποστολ|επιστροφ|αντικαταβολ/iu;

const fromShop = (account: string | null | undefined) => account?.trim().toLowerCase() === LUMORA_MAILBOX;
const external = (to: string[]) => to.some((address) => !/@example.invalid>?\s*$/i.test(address.trim()));

/** A Needs you / review card about the example.invalid info mailbox or an lumora, Skroutz or Temu order, customer, payment or refund. */
export const lumoraShopCard = (text: string) => text.toLowerCase().includes(LUMORA_MAILBOX) || (SHOP.test(text) && SHOP_TOPIC.test(text));

type Draft = { account: string; to: string[]; subject: string; text: string };

/** Why this mail is the operator's to read (never maySend's): info@example.invalid to a customer, or any mail about an order, payment, deposit or refund. */
export function shopMailForOperator(draft: Draft | undefined): string | null {
  if (!draft) return null;
  if (fromShop(draft.account) && external(draft.to)) return `a reply from ${LUMORA_MAILBOX} to a customer is yours to read`;
  return MONEY_TOPIC.test(`${draft.subject}\n${draft.text}`) ? "a mail about an order, payment, deposit or refund is yours to read" : null;
}

/** A reply to a shop customer about an order's payment, deposit, delivery or refund: it needs a paymentCheck before approval. */
export function needsPaymentCheck(draft: Draft | undefined): boolean {
  if (!draft) return false;
  const text = `${draft.subject}\n${draft.text}`;
  return ((fromShop(draft.account) && external(draft.to)) || SHOP.test(text)) && PAYMENT_TOPIC.test(text);
}

export const PAYMENT_CHECK_MISSING = "This reply answers a customer about an order's payment, deposit, delivery or refund and carries no paymentCheck "
  + "(the bank, date and amount found, or NOT_FOUND, with the source checked; operator 3/12 nous_msg:ce8cce07). Check the bank first, then request the review again with paymentCheck.";

export type PaymentCheck = { status: "FOUND" | "NOT_FOUND"; bank?: string; date?: string; amount?: string; source: string };
/** The line the review card shows, so the operator reads the bank check with the reply. */
export const paymentLine = (check: PaymentCheck | undefined) => !check ? null
  : `Payment check: ${check.status === "FOUND" ? `found ${check.amount} on ${check.date} at ${check.bank}` : "NOT FOUND"} (source: ${check.source})`;
