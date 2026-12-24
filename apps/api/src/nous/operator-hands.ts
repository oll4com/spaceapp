import { operatorHandsSchema, type OperatorHands } from "@space/contracts";
import { z } from "zod";

export { operatorHandsSchema, type OperatorHands };

/** Φ1.6: the hands a Needs you item asks of the operator, declared by the asker as a typed field the policy reads before any words. */
export const HANDS_LABEL = {
  SIGN_IN: "a sign-in or password",
  CODE: "a one-time code",
  CAPTCHA: "a CAPTCHA or bot check",
  PAIRING: "device pairing",
  VAULT: "a Vault change",
  PAYMENT: "a payment, card or KYC",
  IDENTITY: "an identity check or their own interview or test",
  DEVICE_APPROVAL: "an approval on their own phone or bank app",
  SIGNATURE: "a signature",
  CALL_PRINT: "a phone call or a print",
  HARDWARE: "a hand on hardware",
  ROOT_HOST: "root access or a host no agent reaches",
  PERSONAL_DATA: "personal data only they hold",
  OPERATOR_ORDER: "what the operator ordered themselves"
} as const satisfies Record<OperatorHands, string>;
const HANDS_FOR_YOU: Partial<Record<string, string>> = {
  [HANDS_LABEL.IDENTITY]: "an identity check or your own interview or test",
  [HANDS_LABEL.DEVICE_APPROVAL]: "an approval on your own phone or bank app",
  [HANDS_LABEL.PERSONAL_DATA]: "personal data only you hold",
  [HANDS_LABEL.OPERATOR_ORDER]: "what you ordered yourself"
};
/** A HANDS_LABEL as the operator's own card says it to them. */
export const handsForYou = (label: string) => HANDS_FOR_YOU[label] ?? label;
/** The hands done on a web page: a pane's ask for them goes with that page. */
export const PAGE_HANDS: ReadonlySet<OperatorHands> = new Set(["SIGN_IN", "CAPTCHA", "PAYMENT", "IDENTITY"]);
/** The kinds a reason alone never closes until the operator answers (operator 22/11 nous_msg:6573b247). */
export const SECURITY_HANDS: ReadonlySet<OperatorHands> = new Set(["SIGN_IN", "CODE", "CAPTCHA", "PAIRING", "VAULT", "PAYMENT", "IDENTITY"]);
/** R65: the hands whose answer a memory fact may already hold; what the others do (sign in, a code, pay, a call) no memory does. */
export const MEMORY_HANDS: ReadonlySet<OperatorHands> = new Set(["PERSONAL_DATA", "OPERATOR_ORDER"]);

/** Φ1.6 (R83-1): a PAYMENT item's payment, typed: the pane has passed sign-in, CAPTCHA and plan choice and stands at the card form with this amount verified. */
export const paymentAskSchema = z.object({
  amount: z.number().nonnegative().describe("The verified total due now on the open page (0 for a free trial that takes a card)."),
  currency: z.string().regex(/^[A-Z]{3}$/).describe("ISO 4217, e.g. EUR, USD."),
  payee: z.string().trim().min(2).max(120).describe("Who is paid, as the page names them."),
  at: z.literal("CARD_FORM").describe("The pane's browser is at the final card-input form: every step before it is done.")
}).strict();
export type PaymentAsk = z.infer<typeof paymentAskSchema>;

/** The hands a card declares, in order: a pane's needs-you on the card itself, Nous's on each item; values that are no kind are skipped. */
export const declaredHands = (payload: Record<string, unknown>): OperatorHands[] => [payload as { hands?: unknown }, ...(Array.isArray(payload.items) ? payload.items as Array<{ hands?: unknown }> : [])]
  .map((item) => item?.hands).filter((hands): hands is OperatorHands => typeof hands === "string" && Object.hasOwn(HANDS_LABEL, hands));
/** The card's own agent said it needs no hands (a question, a decision): nothing reads its words for some. */
export const declaresNoHands = (payload: Record<string, unknown>): boolean => payload.hands === "NONE";
