/** 30/11 REVIEW (AWS INTRATRADE card 00:10 BKK): an item telling the operator to type a one-time code, not marked `code: true`. */
const CODE_KIND = /\b(?:2fa|mfa|t?otp|one[- ]time|two[- ]factor|2[- ]step|authenticator|verification|security|sign[- ]?in|login|sms|\d[- ]?digit)\b|μιας χρήσης|μίας χρήσης|επαλήθευσης/i;
const TYPE_CODE = /\b(?:type|enter|give|send|paste|tell)\b[^.\n]{0,50}\b(?:code|otp|passcode)\b|\b(?:code|otp|passcode)\b[^.\n]{0,30}\b(?:type|enter)\b|(?:πληκτρολ|γράψ|γραψ|δώσ|δωσ)[^.\n]{0,40}κωδικ/i;

export const typedCodeItem = (text: string): boolean => CODE_KIND.test(text) && TYPE_CODE.test(text);

export const TYPED_CODE_REFUSAL = "asks the operator to type a one-time code, and a card without `code: true` has a words field whose text goes to you, "
  + "the chat and the ledger (30/11: the AWS MFA code 136623 reached your conversation so). Raise it as `code: true` on the CLI pane that asked for it "
  + "(no options; what they type goes straight into that pane's prompt and is kept nowhere), or leave the browser handoff card, which routes the code so. Nothing raised.";
