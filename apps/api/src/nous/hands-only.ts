import { heldUnderAllowance, NEEDS_YOU_CHECKED_HEADER, needsOperatorHandsText, needsYouFiles, type SpaceNotification } from "@space/contracts";
import { DEVICE_APPROVAL, OPERATOR_ORDER_ID } from "../signin-readback.js";
import { BOT_CHECK_ASK, CARD_ENTRY_STEPS_REFUSAL, CARD_FREEZE_ASK, CHECKOUT_PAYMENT_ASK, codeAsk, DATA_ASK, HOST_NAMED, MFA_ASK, ORDER_ITEM, PAIRING_ASK, ROOT_WORK, VAULT_ASK } from "./tool-guards.js";
import { NOUS_PANE_NOTICE_PREFIX, NOUS_PLAN_NOTICE_PREFIX, OPERATOR_DEVICE_TEST } from "./pane-notices.js";
import { labTestHold } from "./pane-watch.js";
import type { OperatorDocumentItem } from "./operator-document-request.js";
import { declaredHands, declaresNoHands, HANDS_LABEL, type OperatorHands, type PaymentAsk } from "./operator-hands.js";

/**
 * Operator 2/12 (nous_msg:48a2da9a, nous_msg:4d3d0284): Mail Copilot's SK885776 stock and price question reached Needs you through Nous's card. Nous's
 * space_notify_operator and space_focus_pane carry only what needs the operator's own hands; a question Nous or a pane can answer is answered there.
 */

const SIGN_IN = /\bsign(?:ed|ing)?[ -]?in\b|\blog(?:ged|ging)?[ -]?in\b|\blogin\b|\bhand-?off\b|\bpasswords?\b|\bcredentials\b|(?<!\p{L})(?:σύνδεσ|συνδεσ|συνδέσ)(?!μ)|συνδεθ|κωδικ\p{L}* πρόσβασης/iu;
// Report 72208 (5/12): "the pane is signed in as oll4com" is a state the agent already has, not a sign-in asked of the operator.
const SIGNED_IN_STATE = /\b(?:is|are|was|were|already|still|stays?|remains?) (?:signed|logged)[ -]?in\b|\b(?:signed|logged)[ -]?in (?:as|with)\b/giu;
const PAIRING = /\bqr\b|\bscan (?:the |this )?(?:code|qr)\b|\bpair \S+(?: \S+)? with\b|σάρωσ|σκάναρ/i;
// The act of paying, never a customer's question about payment terms or options.
const PAYMENT = /\bpay\b(?! ?(?:options?|methods?|terms))|\bpaying\b|\bpayment (?:method|details|page|form|approval|failed|declined|due)\b|\b(?:make|approve|confirm|complete|retry) (?:a |the |this )?payment\b|\bcheckout\b|\b(?:credit|debit|bank|saved|stored) card\b|3-?d ?secure|\b3ds\b|\b(?:bank|wire) transfer\b|\btop[- ]?up\b|\bkyc\b|\b(?:enter|type|fill in|add)\b[^.\n]{0,20}\b(?:bank|card|payout|iban) details\b|(?<!\p{L})(?:πλήρωσε|πληρωσε|πληρώστε|πληρωστε)(?!\p{L})|πληρωμ\p{L}* (?:με|μέσω) κάρτα/iu;
const SIGNATURE = /\bsign (?:the |this |a )?(?:contract|agreement|document|form|nda|offer)\b|\be-?signature\b|\bdocusign\b|υπογρ[αά]φ|υπόγραψ/iu;
const TAX_ID = /\bdac7\b|\bw-?8\s?ben\w*|\bw-?9\b|\b(?:tax|national) id\b|\btin\b|\bupload\b[^.\n]{0,30}\bid\b/i;
const PHONE_CALL = /\bphone call\b|\bcall\b[^.\n]{0,40}\bby phone\b|\bcall (?:the |their )?(?:support|hotline|bank|number)\b|(?<!\p{L})τηλεφών(?:ησε|ησέ|ημα)/iu;
const PRINT = /\bprint(?:ed|ing)?\b|εκτύπω|τύπωσε/iu;
// A command on a named host (the R66 access check in heldAnswer has already refused one an agent has access to).
const HOST_RUN = new RegExp(String.raw`\b(?:run|execute|ssh)\b[^.\n]{0,60}?\b(?:on|into|to)\s+(?:the\s+)?(?:host\s+|server\s+)?${HOST_NAMED.source}|(?:εντολ\p{L}*|τρέξε)[^.\n]{0,60}?(?:στο|στον|στη)\s+${HOST_NAMED.source}`, "iu");
// The operator's own number or address for a form, asked as "which": DATA_ASK takes "your phone number".
const OWN_DATA = /\b(?:which|what)\s+(?:phone|mobile|telephone|home address|iban|tax number|vat number)\b|(?<!\p{L})(?:ποιο|ποιος|ποια)\s+(?:τηλέφωνο|κινητό|ΑΦΜ|IBAN)|αριθμ\p{L}* του κινητού/iu;
const BANK_APP = /\bapprove\b[^.\n]{0,40}\b(?:bank(?:ing)?|in the \S+ app)\b|\bbank(?:ing)? app\b|\b(?:revolut|wise|n26)\b|\be-?banking\b|τράπεζ|τραπεζ/i;
// A hand on hardware: a switch, a cable, a power button.
const PHYSICAL = /\b(?:turn|switch|power)(?:ed|ing)? (?:on|off)\b[^.\n]{0,40}\b(?:switch(?:es)?|router|modem|ups|server|machine|pc|device)\b|\b(?:plug|unplug|insert|reseat)\b[^.\n]{0,20}\b(?:cable|usb|power|ethernet|disk|drive|sim)\b|διακόπτ|καλώδι/iu;
// A bare code to type ("Type 482 913 on the link page"): the 13/11 Iris pairing code the operator waited for.
const CODE = (text: string) => codeAsk([text]) || MFA_ASK.test(text) || /\b(?:type|enter)\s+(?:the\s+)?\d{3}[ -]?\d{3}\b/i.test(text);

/** The hands kinds a Nous card may carry, by name; the first that matches names the item's. */
const HANDS: Array<[string, (text: string) => boolean]> = [
  [HANDS_LABEL.SIGN_IN, (text) => SIGN_IN.test(text.replace(SIGNED_IN_STATE, " ")) || DEVICE_APPROVAL.test(text)],
  [HANDS_LABEL.CODE, CODE],
  [HANDS_LABEL.CAPTCHA, (text) => BOT_CHECK_ASK.test(text)],
  [HANDS_LABEL.PAIRING, (text) => PAIRING_ASK.test(text) || PAIRING.test(text)],
  [HANDS_LABEL.VAULT, (text) => VAULT_ASK.test(text)],
  [HANDS_LABEL.PAYMENT, (text) => PAYMENT.test(text) || CHECKOUT_PAYMENT_ASK.test(text)],
  [HANDS_LABEL.IDENTITY, (text) => needsOperatorHandsText(text) || TAX_ID.test(text)],
  [HANDS_LABEL.DEVICE_APPROVAL, (text) => OPERATOR_DEVICE_TEST.test(text) || BANK_APP.test(text) || CARD_FREEZE_ASK.test(text)],
  [HANDS_LABEL.SIGNATURE, (text) => SIGNATURE.test(text)],
  [HANDS_LABEL.CALL_PRINT, (text) => PHONE_CALL.test(text) || PRINT.test(text)],
  [HANDS_LABEL.HARDWARE, (text) => PHYSICAL.test(text)],
  [HANDS_LABEL.ROOT_HOST, (text) => ROOT_WORK.test(text) || HOST_RUN.test(text)],
  [HANDS_LABEL.PERSONAL_DATA, (text) => DATA_ASK.test(text) || OWN_DATA.test(text)]
];

/** The hands kind a text asks for, or null when no agent's hands are short of it. */
export function handsKind(text: string): string | null {
  return HANDS.find(([, asks]) => asks(text))?.[0] ?? null;
}

export interface HandsItem extends OperatorDocumentItem { text: string; question?: string | undefined; steps?: string[] | undefined; target?: string | undefined; code?: true | undefined; hands?: OperatorHands | undefined; ref?: string | undefined }

/** Φ1.6 (R83-1): a PAYMENT item goes up only with its typed payment at the card form and no steps; null when it may. Reads no words. */
export function typedPaymentHold(items: ReadonlyArray<{ hands?: OperatorHands | undefined; payment?: PaymentAsk | undefined; steps?: string[] | undefined }>): string | null {
  const paying = items.filter((item) => item.hands === "PAYMENT");
  if (paying.some((item) => !item.payment)) return "Not asked: premature checkout/payment card. A PAYMENT item names its payment {amount, currency, payee, at: \"CARD_FORM\"}: "
    + "have the pane pass sign-in, CAPTCHA and plan or package choice, open the final card form and verify the total there first. Nothing raised.";
  return paying.some((item) => item.steps?.length) ? CARD_ENTRY_STEPS_REFUSAL : null;
}

/** Why a Nous card is refused, or null: tests are SpaceApp's and Nous's alone (operator 5/12), not even an operator order raises one as their card.
 *  Whether an item needs the operator's hands is its required typed `hands` (Φ1.6, pane-notices askFields), never its words; an OPERATOR_ORDER item
 *  stands on the operator's message, named by id in `checked` (checked only when given). */
export function notHandsRefusal(items: readonly HandsItem[], checked?: readonly string[]): string | null {
  const lab = labTestHold(items.filter((item) => !item.code).map((item) => `${item.text} ${item.question ?? ""}`), "Nothing raised.", true);
  if (lab) return `Not raised: ${lab[1]}`;
  return checked && items.some((item) => item.hands === "OPERATOR_ORDER") && !checked.some((line) => OPERATOR_ORDER_ID.test(ORDER_ITEM.exec(line)?.[1] ?? ""))
    ? "Not raised: an OPERATOR_ORDER item names the operator's own message in `checked` (\"operator order nous_msg:<id>\"); without it, answer it yourself. Nothing raised." : null;
}

/** A held question a refused card may free to Needs you: only one that needs the operator's hands (2/12: a lessons refusal freed the SK885776 question). */
export const heldNeedsHands = (card: { title: string; body: string | null; payload: Record<string, unknown> }) =>
  Boolean((card.payload.ask as { code?: unknown } | undefined)?.code) || declaredHands(card.payload).length > 0
  // 5/12 card 72208: its "Checked first" evidence ("signed in as oll4com") is no ask; it passed a PR text Nous could write as a sign-in.
  || !declaresNoHands(card.payload) && Boolean(handsKind([card.title, (card.body ?? "").split(NEEDS_YOU_CHECKED_HEADER)[0]!, (card.payload.ask as { question?: unknown } | undefined)?.question ?? ""].join("\n")));

interface HeldStore {
  get?(owner: string, id: string): Promise<SpaceNotification | null>;
  releaseHeldForNous?(owner: string, id: string): Promise<unknown>;
}

/** A refused card frees the held questions its items name to Needs you now when they need the operator's hands (nous_msg:766ca4f6); any other stays Nous's (2/12, nous_msg:48a2da9a). */
export async function releaseNamedHeld(notifications: HeldStore | undefined, owner: string, items: Array<{ ref?: string }>): Promise<{ released: string[]; kept: string[] }> {
  const released: string[] = [];
  const kept: string[] = [];
  for (const ref of new Set(items.map((item) => item.ref).filter((ref): ref is string => Boolean(ref?.startsWith("notification:"))))) {
    const held = await notifications?.get?.(owner, ref).catch(() => null);
    if (!held?.payload.heldForNous || heldUnderAllowance(held)) continue;
    if (!heldNeedsHands(held)) kept.push(ref);
    else if (await notifications?.releaseHeldForNous?.(owner, ref).catch(() => null)) released.push(ref);
  }
  return { released, kept };
}

/** What a refusal adds about the held cards it named: freed to Needs you, or still Nous's to answer. */
export function namedHeldNote({ released, kept }: { released: string[]; kept: string[] }): string {
  const plural = (refs: string[], one: string, many: string) => refs.length === 1 ? one : many;
  return (released.length ? `\nThe held card${plural(released, "", "s")} ${released.join(", ")} now show${plural(released, "s", "")} in the operator's Needs you as raised.` : "")
    + (kept.length ? `\nThe held card${plural(kept, "", "s")} ${kept.join(", ")} still wait${plural(kept, "s", "")} on you, not the operator: `
      + "answer with space_copilot_answer or a brief to the pane, or close with space_resolve_notification and a reason." : "");
}

/** Operator nous_msg:9e8947ef (4/12, the CV v9 card with no CV): the same open card raised again with the same asks and more files only attaches them. */
export function addsOnlyFiles(card: { payload: Record<string, unknown> } | undefined, items: ReadonlyArray<{ text: string; question?: string | undefined; files?: string[] | undefined }>): boolean {
  const had = card && Array.isArray(card.payload.items) ? card.payload.items as Array<{ text?: string; question?: string; files?: string[] }> : [];
  const ask = (item: { text?: string | undefined; question?: string | undefined }) => (item.question ?? item.text ?? "").trim().toLowerCase();
  const asked = new Set(had.map(ask));
  const filed = new Set([...had.flatMap((item) => item.files ?? []), ...card ? needsYouFiles(card).map((file) => file.artifactId) : []]);
  return had.length > 0 && items.every((item) => asked.has(ask(item))) && items.some((item) => item.files?.some((file) => !filed.has(file)));
}

/** `addsOnlyFiles` for Nous's open card on that pane or plan (`space_notify_operator` raising it again). */
export async function raisedAgainWithFiles(notices: { open?(owner: string): Promise<SpaceNotification[]> }, owner: string, paneId: string | null,
  args: { plan?: string | undefined; items: Parameters<typeof addsOnlyFiles>[1] }): Promise<boolean> {
  const key = paneId ? `${NOUS_PANE_NOTICE_PREFIX}${paneId}` : `${NOUS_PLAN_NOTICE_PREFIX}${args.plan}`;
  const cards = notices.open ? await notices.open(owner).catch(() => []) : [];
  return addsOnlyFiles(cards.find((card) => card.source === "NOUS" && card.dedupeKey === key), args.items);
}
