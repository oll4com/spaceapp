/** The kinds of operator hands (packages/contracts OPERATOR_HANDS). */
export const HANDS = ["SIGN_IN", "CODE", "CAPTCHA", "PAIRING", "VAULT", "PAYMENT", "IDENTITY", "DEVICE_APPROVAL", "SIGNATURE", "CALL_PRINT", "HARDWARE", "ROOT_HOST", "PERSONAL_DATA", "OPERATOR_ORDER"];
/** What a needs-you asks and what its checks prove (packages/contracts NEEDS_YOU_ASKS, NEEDS_YOU_EVIDENCE). */
export const ASKS = ["ACT", "QUESTION", "SEND_DRAFT", "APP_VERSION", "FORM_CLICKS", "STEPS", "SCHEDULE", "READINESS", "DONE_CHECK", "NEWS"];
export const EVIDENCE = ["VAULT", "MAIL", "MEMORY", "PORTAL", "FORM_FILLED", "SOLVER_FAILED", "SITE_BLOCKED", "VPN_TRIED", "AT_COMPUTER", "CHANGED", "FLOW_PASSES"];
// Operator 12/12 (Needs you stage 6): an ask that becomes a card says what it is about and why it needs the operator, or it is refused.
export const STATED = " The ask also says what it is about (about) and why it needs the operator and not you or Nous (why), or it is refused.";
export const stated = {
  about: { type: "string", minLength: 10, maxLength: 200, description: "Required with an ask: what this is and which account, client or project, for an operator who has never heard of it." },
  why: { type: "string", minLength: 10, maxLength: 300, description: "Required with an ask: why this needs the operator and not you or Nous." },
  hands: { type: "string", enum: HANDS, description: "Required when only the operator's own hands can do what is asked: what they do (a sign-in, a one-time code, a payment or card, an identity check or their own interview or test, a signature, a call...). Leave it out for a question or decision." }
};
