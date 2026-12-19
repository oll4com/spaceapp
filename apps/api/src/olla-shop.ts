import { mailQuoteSplit } from "@space/contracts";
/**
 * Operator 3/12 nous_msg:ce8cce07df3b475983dbd94c («πρέπει πάντα να ελέγχουμε την πληρωμή», the example.invalid Needs you cards were lost; the
 * #160003 reply went out under maySend unseen): a customer reply about money carries a payment check. 5/12 nous_msg:9fcf6cc9: shop cards are Nous's
 * to close like any other card, and Skroutz orders are accepted without an operator card.
 */
export const LUMORA_MAILBOX = "info@example.invalid";
const SHOP = /\bolla(?:\.gr)?\b|\bskroutz\b|\btemu\b/iu;
const SHOP_TOPIC = /\border|\bcustomer|\bpayment|\bpaid\b|\bdeposit|\brefund|παραγγελ|πελ[αά]τ|πληρ[ωώ]|κατ[αά]θεσ|επιστροφ/iu;
// Any mailbox: "order" only as an order number or "your order" ("in order to" is no order).
const ORDER_TOPIC = /\border\s*(?:#|no\.?\s*)?\d|\byour order\b|παραγγελ/iu;
const PAY_REFUND = /\bpayments?\b|\bpaid\b|\bdeposit|\brefund|\bbank transfer\b|πληρ[ωώ]|κατ[αά]θεσ|αντικαταβολ|επιστροφ\p{L}*\s+(?:των\s+)?χρημ[αά]των/iu;
const PAYMENT_TOPIC = /\bpayment|\bpaid\b|\bdeposit|\bdeliver|\bshipp|\brefund|πληρ[ωώ]|κατ[αά]θεσ|παρ[αά]δοσ|αποστολ|επιστροφ|αντικαταβολ/iu;

const fromShop = (account: string | null | undefined) => account?.trim().toLowerCase() === LUMORA_MAILBOX;
const external = (to: string[]) => to.some((address) => !/@example.invalid>?\s*$/i.test(address.trim()));

/** A Needs you / review card about an lumora, Skroutz or Temu order, customer, payment or refund (4/12: the info mailbox named alone, as every card of it does in "Checked first", is none). */
export const lumoraShopCard = (text: string) => SHOP.test(text) && SHOP_TOPIC.test(text);

type Draft = { account: string; to: string[]; subject: string; text: string };

/**
 * Why this mail is the operator's to read (never maySend's): info@example.invalid to a customer (e39715ba), or any mail about a payment, deposit or refund.
 * Operator 5/12 nous_msg:9fcf6cc9: a routine order or shipping mail from another mailbox goes under the usual autonomy, rules and maySend.
 */
export function shopMailForOperator(draft: Draft | undefined): string | null {
  if (!draft) return null;
  if (fromShop(draft.account) && external(draft.to)) return `a reply from ${LUMORA_MAILBOX} to a customer is yours to read`;
  return PAY_REFUND.test(`${draft.subject}\n${draft.text}`) ? "a mail about a payment, deposit or refund is yours to read" : null;
}

// Words of an order, money, shipping, price, offer, stock or complaint (English and Greek): a reply with any is no courtesy reply. Errs to holding.
const COMMITS = /\border|\bpa(?:y|id)|\bdeposit|\brefund|\breturn|\bship|\bdeliver|\bcourier|\btracking|\bprice|\bcost|\boffer|\bquote|\bdiscount|\binvoice|\breceipt|\bcomplain|\bcancel|\bstock|\bavailab|\bwarrant|\bguarantee|\beur(?:o|os)?\b|[€$£]|παραγγελ|πληρ[ωώ]|κατ[αά]θεσ|επιστροφ|αποστολ|απ[οό]στειλ|παρ[αά]δοσ|παραδ[ωώ]σ|τιμ[ηήέ]|κ[οό]στ|προσφορ|[εέ]κπτωσ|τιμολ[οό]γ|απ[οό]δειξ|παρ[αά]πον|ακ[υύ]ρω|αντικαταβολ|απ[οό]θεμα|διαθ[εέ]σιμ|εγγ[υύ]ησ|ευρ[ωώ]/iu;
/**
 * Operator 5/12 nous_msg:0b844c99 («τέτοια τύπου μήνυμα θέλω να τα απαντάς εσυ», a thank-you to an example.invalid buyer): a reply whose own words
 * (quoted history and the thread's subject aside) name no order, payment, refund, return, shipping, price, offer or complaint is a courtesy reply, Nous's under "May send".
 */
// The subject is the thread's (mailrev:exampleRev40: «RE: Τελική παρτίδα αποθέματος…» on a pure thank-you), so only the reply's own words count.
export const courtesyReply = (draft: Draft) => !COMMITS.test(mailQuoteSplit(draft.text).text) && !needsPaymentCheck(draft);

/** A Skroutz order to accept (its new-order mail, or an ask to accept one). */
export const skroutzOrder = (text: string) => /\bskroutz\b/iu.test(text) && /ν[εέ]α\s+παραγγελ|\bnew\s+order|αποδοχ|\baccept/iu.test(text);
// Operator 7/12 nous_msg:3ba3b416: the API runner accepts (5/12 67c072c3, 9fcf6cc9: every order, no stock check); Nous opened panes to re-accept.
export const SKROUTZ_ORDER_NOTE = "A Skroutz order is no operator card and never yours to accept (operator 7/12 nous_msg:3ba3b416): the automatic API runner "
  + "accepts it (robotstore cron every 10 min on lumora-u421-nginx: /var/www/vhosts/example.invalid/skroutz-auto-accept/skroutz-auto-accept.php, log "
  + "public_html/l@gs/skroutz_auto_accept.log). Check its state in that log or with the read-only GET bin/skroutz-get-orders.php from the "
  + "lumora-stock-master workspace; never accept by hand and never open a pane or agent to accept. Report it as accepted by the automatic system, never by an agent. "
  + "Act only when the runner's summary shows failed>0 or get_errors>0, or the order is still open over 30 minutes after it entered the bridge: "
  + "then one card per order, for the technical failure only.";

const ORDER_ID = /\b\d{6}-\d{6,8}\b|#\s?\d{5,7}\b/g;
/** The order numbers a card names (Skroutz 261205-1600004, example.invalid #160003): two shop cards naming one are one card. */
export const shopOrderIds = (text: string) => new Set((text.match(ORDER_ID) ?? []).map((id) => id.replace(/\s/g, "")));

const OFFER = /προσφορ|\boffer|\bquot(?:e|ation)|χονδρικ|\bwholesale|\bb2b\b/iu;
const CUSTOMER_ORDER = /\byour order\b|παραγγελ\p{L}*\s+σας/iu;
const REFUND = /\brefund|επιστροφ\p{L}*\s+(?:των\s+)?χρημ[αά]των/iu;
/** A reply to a shop customer about an order's payment, deposit, delivery or refund: it needs a paymentCheck before approval. */
export function needsPaymentCheck(draft: Draft | undefined): boolean {
  if (!draft) return false;
  const text = `${draft.subject}\n${draft.text}`;
  // engproj:7CWIHnBqBgN_: a wholesale/stock offer quoting shipping or payment terms is a sale, not a reply about a customer's own order or money.
  if (OFFER.test(text) && !shopOrderIds(text).size && !CUSTOMER_ORDER.test(text) && !REFUND.test(text) && !PAID_CLAIM.test(text)) return false;
  return ((fromShop(draft.account) && external(draft.to)) || SHOP.test(text)) && (PAYMENT_TOPIC.test(text) || ORDER_TOPIC.test(text) || PAY_REFUND.test(text));
}

// «Payment received» in a reply: never with a bank check that found nothing (4/12 nous_msg:ce8cce07, #160003 «Λάβαμε την κατάθεσή σας»).
const PAID_CLAIM = /\b(?:received|got|confirm(?:ed)?)\s+(?:your\s+)?(?:payment|deposit|transfer)|\b(?:payment|deposit|transfer)\s+(?:(?:has|have)\s+been\s+|was\s+|is\s+)?(?:received|confirmed|credited)|(?:λ[αά]βαμε|[εέ]λαβα|παραλ[αά]βαμε)\s+(?:την|τη)\s+(?:πληρ[ωώ]μ|κατ[αά]θεσ)|(?:πληρ[ωώ]μ|κατ[αά]θεσ)\p{L}*\s+(?:σας\s+)?(?:[εέ]χει\s+)?(?:ληφθε[ιί]|ελ[ηή]φθη|παραληφθε[ιί]|επιβεβαι[ωώ]θηκε|πιστ[ωώ]θηκε)/iu;
export const PAID_CLAIM_NOT_FOUND = "This reply tells the customer their payment arrived, but the paymentCheck found no payment (NOT_FOUND). "
  + "Nothing was raised: never confirm a payment the bank does not show (operator nous_msg:ce8cce07); write that it is being checked, or check the bank again.";
/** The payment gate: a reply that confirms a payment while the bank check found none. */
export const paidClaimWithoutPayment = (draft: Draft, check: PaymentCheck | undefined) => check?.status === "NOT_FOUND" && PAID_CLAIM.test(`${draft.subject}\n${draft.text}`);

export const PAYMENT_CHECK_MISSING = "This reply answers a customer about an order's payment, deposit, delivery or refund and carries no paymentCheck "
  + "(the bank, date and amount found, or NOT_FOUND, with the source checked; operator 3/12 nous_msg:ce8cce07). Check the bank first, then request the review again with paymentCheck.";

export type PaymentCheck = { status: "FOUND" | "NOT_FOUND"; bank?: string; date?: string; amount?: string; source: string };
/** The line the review card shows, so the operator reads the bank check with the reply. */
export const paymentLine = (check: PaymentCheck | undefined) => !check ? null
  : `Payment check: ${check.status === "FOUND" ? `found ${check.amount} on ${check.date} at ${check.bank}` : "NOT FOUND"} (source: ${check.source})`;

// Operator 19/12 (SK1621101 «ετοιμοπαράδοτο;» answered with no stock look): a reply about a product may carry its live example.invalid stock, shown on the card.
export type StockCheck = { products: Array<{ productCode: string; amount: number }>; source: string };
/** The line the review card shows, so Nous and the operator read the stock with the reply. */
export const stockLine = (check: StockCheck | undefined) => !check?.products.length ? null : `Stock check (example.invalid): ${check.products
  .map((item) => `${item.productCode} ${item.amount > 0 ? `${item.amount} in stock` : "OUT OF STOCK"}`).join(", ")} (source: ${check.source})`;
