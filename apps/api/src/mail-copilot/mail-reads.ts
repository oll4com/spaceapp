import type { TextClassify } from "../text-classifier.js";

// Φ3 (21), plan 3.2: what a draft promises, what a program mail is and what a memory says are the classifier's typed kinds, never
// words (until 22/12 PROGRAM_MAIL, FUNDING_MAIL, OUTSIDE_ACTS, NEGATION, REJECTION_RULE, OWN_ADDRESS and the password regex of service.ts).
// Unsure (below 0.8) is the last kind; no classifier answer is null. The operator cases are in the mail-copilot tests.
export async function kindOf<K extends string>(classify: TextClassify | undefined, question: string, kinds: readonly [K, ...K[]], text: string): Promise<K | null> {
  const verdict = await classify?.({ question, kinds, text: text.slice(0, 6000) }).catch(() => null);
  return verdict ? verdict.confidence >= 0.8 ? verdict.kind : kinds.at(-1)! : null;
}

export const FUNDING_KINDS = ["PROGRAM", "FUNDING", "OTHER"] as const;
/** Rule 12/11 (Space memory 966252e2) and mailmem:SLvZ9IZgCRc4: PROGRAM is also funding mail. */
export const fundingKind = (text: string, classify?: TextClassify) => kindOf(classify, "Is this mail about a program or funding? "
  + "PROGRAM: a startup, accelerator, incubator, affiliate, partner, founders or open-source program or its application, or free, API, cloud, GPU or compute credits. "
  + "FUNDING: funding, investors, investment, grants, venture capital or a seed round. OTHER: anything else.", FUNDING_KINDS, text);

export const STEP_KINDS = ["NONE", "OFFERED_STEP"] as const;
/** Whether program mail offers a next step; unsure is OFFERED_STEP and the caller treats null as one too, so a possible offer stays in the inbox. */
export const stepKind = (text: string, classify?: TextClassify) => kindOf(classify, "Does this mail offer its reader a concrete next step they can take up or answer? "
  + "OFFERED_STEP: yes, such as a call, a meeting, a new partnership or deal, an alternative program or a contact person to write to (a rejection or greeting that offers one counts, also beside a condition about the future), an invitation to apply again with a date or a step to take, agreement to something the reader proposed, or something the reader is asked or told how to submit, complete, choose, activate or book. "
  + "NONE: no, such as season's greetings, thanks, news, a plain rejection, a hope to continue an existing cooperation, "
  + "or only a possibility that the sender may reconsider later if some result or condition is met, with nothing to take up or answer now.", STEP_KINDS, text);

export const COMMITMENT_KINDS = ["CALL", "VISIT", "PAYMENT", "NONE"] as const;
export type Commitment = Exclude<(typeof COMMITMENT_KINDS)[number], "NONE">;
export const COMMITMENT_LABEL: Record<Commitment, string> = { CALL: "a phone call", VISIT: "a visit", PAYMENT: "a payment" };
/** R12-6: a promise in a reply that binds the operator outside the mailbox. */
export const draftCommitment = (text: string, classify?: TextClassify) => kindOf(classify, "Does this reply, written for the operator, promise an act outside the mailbox? "
  + "CALL: the writer will phone or call the recipient. VISIT: the writer will visit or come by. PAYMENT: the writer will pay, refund, transfer or reimburse money. "
  + "NONE: no such promise (thanks, information, a time the recipient asked for).", COMMITMENT_KINDS, text);

/** R12-6: whether one of these memories lets the operator promise the act. */
export async function memoriesAllow(act: Commitment, memories: readonly string[], classify?: TextClassify): Promise<boolean> {
  if (!memories.length) return false;
  const text = `Act: ${COMMITMENT_LABEL[act]}\nMemories:\n${memories.map((memory, index) => `${index + 1}. ${memory}`).join("\n")}`;
  return await kindOf(classify, "The text names an act a reply promises and lists memories of the operator. "
    + "ALLOWS: a memory says the operator does that act for this recipient or this kind of mail. NOT_ALLOWED: none says so, or one forbids it.", ["ALLOWS", "NOT_ALLOWED"], text) === "ALLOWS";
}

export const MEMORY_KINDS = ["OWN_ADDRESS", "REJECTION_RULE", "OTHER"] as const;
/** R23-1 (an address marked as the operator's own) and 2/11 Northwind/QNC (a rule about rejections never speaks of a thread that asks to schedule). */
export const memoryKind = (text: string, classify?: TextClassify) => kindOf(classify, "What does this memory about the operator's mail say? "
  + "OWN_ADDRESS: an address is the operator's own (an alias, a mailbox or an account of theirs). "
  + "REJECTION_RULE: a rule about replying to rejections, receipts, confirmations of an application, or closed or filled roles. OTHER: anything else.", MEMORY_KINDS, text);

/** nous_msg:fe72e061 (Upwork 7/11): a mail to a site about its password, a reset, recovery or an account unlock. */
export const asksReset = async (text: string, classify?: TextClassify) => await kindOf(classify, "Does this mail ask a site about a password, a password reset, "
  + "account recovery or unlocking an account? RESET: yes. OTHER: no.", ["RESET", "OTHER"], text) === "RESET";
