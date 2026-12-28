import { distinctFromSchema } from "./open-questions.js";
import { z } from "zod";
import { recommendedByLine, type RecommendedBy, NEEDS_YOU_CHECKED_HEADER, NEEDS_YOU_HANDS_EXTRAS, artifactIdsIn, needsYou, needsYouAsksData, needsYouBackOwed, needsYouDataFields, needsYouStatedFields, COPILOT_QUESTION_SOURCES, heldUnderAllowance, NEEDS_YOU_COMPLETION_OPTION, NEEDS_YOU_GO_NOW, needsYouMail, needsYouTargetSchema, needsYouTypedFields, NOTIFICATION_SOURCE_LABELS, type NeedsYouAsk, type NotificationListQuery, type NotificationRaiseInput, type Pane, type Room, type SpaceNotification } from "@space/contracts";
import { isBrowserPane } from "../pane-guards.js";
import { heldForNousNote } from "./copilot-questions.js";
import { paneLabel } from "./digest.js";
import { entryRefusal, heldBriefCompleted, statedPayload } from "../notifications/needs-you-gate.js";
import type { MemoryEntryLite } from "./operator-facts.js";
import { cardTextMatched } from "./predictions.js";
import { TYPED_CODE_REFUSAL } from "./code-ask-card.js";
import { inSlices } from "./retrieval.js";
import { DOCUMENT_MISSING, fileAskedFor } from "./approval-files.js";
import type { TextClassify } from "../text-classifier.js";
import { operatorDocumentRequestSchema } from "./operator-document-request.js";
import { MEMORY_HANDS, operatorHandsSchema, PAGE_HANDS, paymentAskSchema, SECURITY_HANDS, type OperatorHands } from "./operator-hands.js";
import { CARD_ANSWER } from "../space-lines.js";

/** Why a card for the operator was not raised; `label`: its short line in Nous's log, else the text's first line. */
export interface SigninRefusal { text: string; label?: string }

/**
 * space_notify_operator (operator request 2026-10-17, plan clipboard:8FfXWclYUfOH): what only the operator's hands can do
 * (sign-in, password, CAPTCHA, a click bot protection blocks, a document or an answer only they have) reaches them as ONE
 * Space notification per pane, on that pane; a click takes them there. A new list for the same pane replaces the card's
 * items and alerts once more; the same list changes nothing. A card whose pane is gone is resolved.
 */
export const NOUS_PANE_NOTICE_PREFIX = "nous:pane:";
/** Nous's own card about a pane: it waits on the operator in Needs you, never at the pane's prompt. */
export const isNousCard = (item: Pick<SpaceNotification, "source" | "dedupeKey">) => item.source === "NOUS" && Boolean(item.dedupeKey?.startsWith(NOUS_PANE_NOTICE_PREFIX));
export const NOUS_GENERAL_NOTICE_KEY = "nous:general";
/** A plan's Needs you item, one per plan, with no pane (plan-needs-you.ts; operator 13/11 nous_msg:2e24947d). */
export const NOUS_PLAN_NOTICE_PREFIX = "nous:plan:";
/** A closed pane's asks no plan carries (plan-needs-you.ts `carry`, 15/11 nous_msg:9f70dbbe); contracts `needsYou` lists it without a pane. */
export const CLOSED_PANE_NOTICE_PREFIX = "nous:closed-pane:";
/** Operator 3/12 («δεν θελω να κλεινει χωρις να το ξερει ο Nous»): the inbox key and line of a close Space made itself (standing-orders.ts). */
/** Operator 3/12 (report 69080 lost): a pane's wait or error keeps its own inbox line, so a later turn end of that pane never replaces it before Nous reads it. */
/** 20/12 (decision 91675 lost): a pane's decision or question has its own key outside the Pane Steward's (it cannot decide), so it reaches Nous and no later wait of that pane replaces it. */
const asksNous = (status?: string) => status === "NEEDS_DECISION" || status === "QUESTION";
export const reportNoticeKey = (paneId: string, kind: "ERROR" | "WAITING" | "FINISHED", status?: string) => asksNous(status) ? `pane-decision:${paneId}`
  : kind === "FINISHED" ? `report:${paneId}` : `report:${paneId}:${kind.toLowerCase()}`;
/** 22/12 (plan clipboard:y53qIzTT8fWv step 5): 16 of the day's 29 sends refused QUESTION_OPEN came from this line, which named no tool. */
export const reportAnswerTool = (status: string) => asksNous(status) ? " · your answer goes with space_answer_pane, never space_send_to_pane" : "";
export const spaceClosedNotice = (where: string, paneId: string, why: string): [string, string] => [`space-closed:${paneId}`,
  `Space closed ${where} (${paneId}) ${why}; it reopens with its history (space_execute pane reopen) or with a task bound to it.`];
const nousKey = (key: string | null) => Boolean(key?.startsWith(NOUS_PANE_NOTICE_PREFIX) || key?.startsWith(NOUS_PLAN_NOTICE_PREFIX) || key === NOUS_GENERAL_NOTICE_KEY);

/** Needs you as questions (plan clipboard:5AQvaoSR-IZa): the card asks its first item's question; the operator's answer comes back to Nous. */
/** Operator rule 13/11 nous_msg:83c0acb8 supersedes R20-asks-2 (cc31fdd2): the operator gets focus at the one step only they can do, never a list. */
const stepsField = { steps: z.array(z.string().trim().min(3).max(300)).min(1).max(10).optional()
  .describe("Leave empty: a card carries no steps for the operator (operator rule 13/11 nous_msg:83c0acb8). Do every step yourself and raise the card at the one only they can do; a card with steps is refused.") };
/** nous_msg:0cb8d563: the Agent Files an item is about, shown on the card as chips that open them. */
const filesField = { files: z.array(z.string().trim().regex(/^artifact:[A-Za-z0-9_-]{6,80}$/)).min(1).max(20).optional()
  .describe("The Agent Files this item is about (artifact:<id>): the card shows each as a chip that opens it.") };
const ruleDiffers = z.string().trim().min(3).max(200).optional()
  .describe("Only when Space answered that an operator rule, a memory, its records or an open card already answers this item (R65, R66): how this case differs, or why that does not answer it (shown on the card). A card answered in the last 2 hours passes only when this names that card.");
const triedStored = z.string().trim().min(3).max(200).optional()
  .describe("A sign-in item at a site where the Vault holds a login or Space signed in before (R66): the stored method the pane tried and why it failed (shown on the card).");
const askFields = {
  // 2026-11-28 REVIEW (Loom card 4e5047eb answered «ποια ειναι η Loom τι αφορά;;»): a choice names what it is about before it asks.
  about: z.string().trim().min(10).max(200).optional().describe("Required: what this is and which of our accounts, in one line for an operator who has never heard of it, "
    + "e.g. \"Loom: Atlassian's screen-recording service, billed to your Gmail since March; no Space feature uses it\". The card shows it first."),
  // Operator 12/12 (plan clipboard:wPbwNNNHg2q7 stage 6): every card says why it needs him and what each answer sets off.
  why: needsYouStatedFields.why.describe("Required: why this needs the operator and not you or an agent, in one line, e.g. \"only he holds the card that pays it\". The card shows it under what it is about."),
  effects: needsYouStatedFields.effects.describe("Required with options: what each option sets off, one per option in the same order, e.g. [\"I pay it today\", \"I cancel the order\"]. The card shows each beside its answer."),
  dataOwner: needsYouDataFields.dataOwner.describe("Whose data it needs (operator 7/12): PERSONAL (their own phone, ID, personal account), COMPANY (name it in `company`), "
    + "BOTH (`company` says which part is whose) or NONE (only a click or a code). Required when the item asks for a value, a document, a bank, a payment, KYC/ID or a phone/SMS step."),
  company: needsYouDataFields.company.describe("With COMPANY or BOTH: which company (CONTOSO/ExampleStore, OLL4, SpaceApp, EXAMPLECO, example.invalid); with BOTH also which part is whose."),
  question: z.string().trim().min(1).max(300).optional().describe("The ONE question the operator answers from the card, in the operator's language (their answer reaches you as their message about this pane)."),
  options: z.array(z.string().trim().min(1).max(80)).min(1).max(6).optional().describe("The answers to pick from, at most 6."),
  recommended: z.string().trim().min(1).max(80).optional().describe("Your recommendation: one of the options; required whenever you give options."),
  onPage: z.array(z.string().trim().min(1).max(80)).min(1).max(6).optional().describe("With a page as target: the options, word for word, that the operator does on that page (\"I'll do it now\"); picking one also opens the page. Any other answer stays on the card."),
  code: z.literal(true).optional().describe("R27-3: the item asks the operator for a one-time code (2FA, OTP, SMS) that only reaches them: they type it on the card and "
    + "it goes straight into this pane's prompt; Space keeps it nowhere (not the card, the ledger, notes or your conversation). `question` says which site and where "
    + "the code arrives; no options, link or steps."),
  hands: operatorHandsSchema.describe("Required: what only the operator's hands can do here (Φ1.6): SIGN_IN, CODE, CAPTCHA, PAIRING, VAULT, PAYMENT (card, KYC), IDENTITY (ID check, "
    + "their own interview or test), DEVICE_APPROVAL (their phone or bank app), SIGNATURE, CALL_PRINT, HARDWARE, ROOT_HOST, PERSONAL_DATA. An item that needs none of these is no Needs you card: answer it yourself. Space reads this, not the item's words."),
  asks: needsYouTypedFields.asks,
  // Φ6 (24): the time each option names, so the quiet-hours and unproven-flow checks read no words.
  slots: z.array(z.union([z.literal("NOW"), z.literal("ANY"), z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)])).max(6).optional()
    .describe("With options that name a time: the time of each, in the options' order: NOW, its start as \"HH:MM\" in the operator's time zone, or ANY when it names none."),
  payment: paymentAskSchema.optional().describe("Required with hands PAYMENT: the payment at the open card form {amount, currency, payee, at: \"CARD_FORM\"}; Space reads it, not `checked`."),
  answerKind: z.literal("text").optional().describe("The item asks for a value only the operator has (a phone number, a name, an amount, an address): the card shows a "
    + "text field and Send, and what they type reaches you as their answer. A question without options (not sign-in or install work) is asked so by default.")
};

/**
 * Ask last (operator goal nous_goal:ee5a573e, 2026-10-27: «find the information yourself before you ask me»): every card, focus request
 * and question to the operator carries what Nous checked first; the card and the decision show it to the operator under "Checked first:".
 */
export const NOUS_ASK_LAST_RULE = "Ask last (operator goal ee5a573e, 2026-10-27): find it yourself first (Space Memory and operator facts, your own answers and notes, "
  + "pane reports and files, Vault, mail, DB, git, web, Live history) and list in `checked` (1-8 items) each source you consulted and what it showed; "
  // 23/11 REVIEW (1 of 54 asks refused for missing checked): the refusal shows the value's form, so the retry carries it.
  + "ask the operator only for their hands, taste, money or a third party's approval. "
  + "Example: \"checked\": [\"Space Memory: no entry on X\", \"mail: no reply from Y since 27/10\"].";
/** 14/11 (prediction misses x10 of 7 d, Dana's rule 6, Space Memory b78789c1): 7 predicted a plain yes and got the operator's own value or
 * scope (5), a plan id they had written an hour before (B1/B2 12/11) or a company fact Space Memory held (Turso 12/11). */
export const NOUS_PREDICT_FROM_WORDS = "Predict from the operator's own words first: a value, scope or combination they wrote on this subject (chat or a card answer) is the answer, "
  + "so act on it or predict exactly that, not a plain yes; a personal or company fact is read from Space Memory, and a guess keeps a low confidence.";
/** R12-11 (29/10: 5 of the day's 17 decisions had no prediction and could not be scored): every decision and every card question predicts. */
export const NOUS_PREDICTION_RULE = "Every decision carries a prediction (goal 7365014c criterion 3): give space_ask_operator `prediction` {optionId: \"approve\", \"decline\" "
  + "or \"o0\"… for its options in order; confidence 0-100}, and give every card item with options its `recommended` option. " + NOUS_PREDICT_FROM_WORDS;
export const nousCheckedSchema = z.array(z.string().trim().min(3).max(200), { error: NOUS_ASK_LAST_RULE }).min(1, { error: NOUS_ASK_LAST_RULE }).max(8)
  .describe("What you checked before asking, 1-8 items: each a source and what it showed, e.g. \"Space Memory: no entry on X\", \"mail: no reply from Y since 27/10\".");
/** The "Checked first:" block the operator reads under a card or a decision; empty without items. */
export const checkedBlock = (checked: readonly string[] | undefined) => checked?.length ? `${NEEDS_YOU_CHECKED_HEADER}${checked.map((item) => `• ${item}`).join("\n")}` : "";
/** Text clipped to leave room for its checked block at the end, so the operator always sees what was checked. */
export function withCheckedBlock(text: string, checked: readonly string[] | undefined, max: number): string {
  const block = checkedBlock(checked);
  const room = max - block.length;
  return `${text.length > room ? `${text.slice(0, room - 1)}…` : text}${block}`;
}

export const notifyOperatorArgsSchema = z.object({
  room: z.string().trim().min(1).max(200).optional().describe("The room's name as shown in the world (or its id); with `plan` and no pane, the plan's room by default."),
  pane: z.string().trim().min(1).max(160).optional().describe("The pane that needs the operator. Give it, or `plan` when no pane works on it (a card with neither never shows in Needs you)."),
  plan: z.string().trim().regex(/^clipboard:[A-Za-z0-9_-]{6,80}$/).optional().describe("The plan (clipboard:<id>) the card is about. Without a pane the card is that plan's "
    + "Needs you item (one per plan; it opens the plan); with a pane it ties the card to the plan, so it moves to the plan when the pane closes."),
  title: z.string().trim().min(1).max(80).describe("What waits there, in a few words in the operator's language."),
  items: z.array(z.object({
    text: z.string().trim().min(1).max(200).describe("One thing only the operator can do, in the operator's language, at most 200 characters (details stay in the pane)."),
    ref: z.string().trim().min(1).max(120).optional().describe("The notification, decision or task id it comes from; a copilot question held for you goes to the operator with the card."),
    since: z.string().trim().min(3).max(200).optional().describe("What changed since the operator answered the same question (R16-2); the card shows it as \"Since then\"."),
    ruleDiffers,
    triedStored,
    target: needsYouTargetSchema.optional(),
    documentRequest: operatorDocumentRequestSchema.optional().describe("An ask to supply a document, classified from its availability, in any language. "
      + "Use OPERATOR_ONLY only with dataOwner PERSONAL after checking mail, Vault, workspace and Space Memory; record those checks in checked. "
      + "AVAILABLE_TO_SPACE and UNKNOWN stay with Nous to retrieve or investigate. Ownership alone never means operator-only. "
      + "For signatures, identity checks or permission to send a document, use the corresponding hands or decision flow instead."),
    ...askFields,
    ...stepsField,
    ...filesField
  })).min(1).max(12).describe("The whole list for that pane now: it replaces the card's earlier list."),
  distinctFrom: distinctFromSchema,
  checked: nousCheckedSchema,
  evidence: needsYouTypedFields.evidence
});
export type NotifyOperatorArgs = z.infer<typeof notifyOperatorArgsSchema>;

/**
 * space_focus_pane (Needs you, operator request 2026-10-24): an alias of space_notify_operator for one pane with one item. The card is the
 * focus: the operator's screen brings them to the pane for it (banner, maximize, focus, back when it resolves). One open card per pane.
 */
export const focusPaneSchema = z.object({
  room: z.string().trim().min(1).max(200).describe("The room's name as shown in the world (or its id)."),
  pane: z.string().trim().min(1).max(160).describe("A pane's name in that room (Andy, Bob, ...)."),
  reason: z.string().trim().min(1).max(200).describe("What only the operator can do or answer there, in one line in the operator's language (it is the card's item)."),
  ref: z.string().trim().min(1).max(120).optional().describe("The notification, decision or task id it comes from; a copilot question held for you goes to the operator with the card."),
  since: z.string().trim().min(3).max(200).optional().describe("What changed since the operator answered the same question (R16-2); the card shows it as \"Since then\"."),
  ruleDiffers,
  triedStored,
  target: needsYouTargetSchema.optional(),
  ...askFields,
  ...stepsField,
  ...filesField,
  distinctFrom: distinctFromSchema,
  checked: nousCheckedSchema,
  evidence: needsYouTypedFields.evidence
});
export const FOCUS_PANE_DESCRIPTION = "Bring the operator to a pane that needs their hands (a sign-in or browser handoff, a one-time code, a CAPTCHA, pairing, the Vault, "
  + "a payment or KYC, their own interview or test; the full list is space_notify_operator's, anything else is refused): the same card as space_notify_operator with one item. Their screen offers Go now / Not now, switches room, maximizes the pane, focuses what needs "
  + "them and takes them back when the card resolves; give `target` (the mail thread, the page) so it opens exactly what needs them; resolve it with space_resolve_notification when nothing is left. Ask it as a question with options and your "
  + "recommendation: they can answer from the card without going, and the answer reaches you as their message about the pane. It gives `about`, `why` and, with options, one `effects` line per option, or it is refused (operator 12/12). One open card per pane: the same reason "
  + "again changes nothing. Never for what you can answer yourself (a copilot's question: space_copilot_answer) or for decisions (those go through space_ask_operator).";

export interface NousPaneNoticesDeps {
  notifications: {
    raise(input: NotificationRaiseInput, options?: { realert?: boolean }): Promise<SpaceNotification>;
    resolve(owner: string, dedupeKey: string, reason?: string): Promise<number>;
    list(owner: string, query: NotificationListQuery): Promise<SpaceNotification[]>;
    /** R16-8: a held copilot card an item names (`ref`) stays held and is answered through Nous's card. */
    get?(owner: string, id: string): Promise<SpaceNotification | null>;
    addPayload?(owner: string, id: string, payload: Record<string, unknown>): Promise<SpaceNotification | null>;
    releaseHeldForNous?(owner: string, id: string, add?: { body?: string; payload?: Record<string, unknown> }): Promise<SpaceNotification | null>;
  };
  /** R11-2 (6): the operator-rule memories, to take a card item's recommended option from the rule that answers its question. */
  operatorRules?(): Promise<Array<{ id: string; title: string; body: string }>>;
  /** R13-7: the owner's decision-ledger rows since a time, newest first (the operator's earlier answers to cards). */
  ledger?(owner: string, since: string): Promise<Array<{ source: string; title: string; answer: string; at: string; ref?: string | null; predicted?: string | null; match?: boolean | null }>>;
  now?: () => number;
  /** A sign-in card's Google account against the tab it opens (site-signin-account.ts): why no card forms, or null. */
  signinCard?(input: NotificationRaiseInput): Promise<SigninRefusal | null>;
  /** R23-3: whether an artifact a card names opens for the owner (not deleted, in one of their rooms): Needs you shows it. */
  artifactOpens?(owner: string, id: string): Promise<boolean>;
  /** A gone pane's open asks move to their plan's item before its card resolves (plan-needs-you.ts `carry`). */
  carry?(owner: string, paneId: string): Promise<number>;
  /** A plan's open pane (its room and pane), for a plan's card raised with no pane: Go takes the operator there (operator 13/11 15:37 WIB). */
  planPane?(owner: string, planId: string): Promise<{ roomId: string; paneId: string } | null>;
  /** 16/11 REVIEW: whether a code card's page is open near its pane (needs-you-browser-page.ts `createCodePageOpen`). */
  codePageOpen?(owner: string, pane: Pane, target: string | undefined, text: string): Promise<boolean>;
  /** 16/11 REVIEW: when the pane last reported (its newest pane report), null with none. */
  paneReportAt?(owner: string, paneId: string): Promise<string | null>;
  /** The artifact ids the pane's newest asking report and its turn end name (pane-reports.ts `askedReportFiles`). */
  paneReportFiles?(owner: string, paneId: string): Promise<string[]>;
  /** Nous's kept readings (nous-reads.ts): whether an item asks to approve a document. */
  classify?: TextClassify;
}

/**
 * R65 (goal ee5a573e: 3/11 a Hetzner pay card asked what the operator had answered on 2/11 «Όχι ακόμα», and the DAC7 item a company fact memory held):
 * a card question's stems: accents folded, letters cut to 5 (Greek inflects: πλήρωσες, πληρώνεις), numbers whole ("129,50", "0.2.13"), 3 characters or
 * more, function words out.
 */
export const foldText = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
const CARD_STOP_WORDS = new Set(["the", "and", "for", "with", "you", "your", "this", "that", "what", "which", "from", "have", "has", "are", "was", "were", "will", "would",
  "should", "can", "could", "did", "does", "not", "now", "yet", "any", "all", "its", "our", "out", "there", "here", "then", "than", "into", "about", "answer", "operator", "my",
  "του", "της", "των", "τον", "την", "τις", "τους", "και", "για", "απο", "στο", "στη", "στην", "στα", "στον", "που", "θα", "δεν", "μην", "ειναι", "εχεις", "εχει", "μου", "σου",
  "μας", "σας", "ναι", "οχι", "αυτο", "αυτη", "ποιο", "ποια", "πως", "τωρα", "ακομα", "ηδη"]);
export function cardStems(text: string): Set<string> {
  return new Set((foldText(text).match(/[\p{L}\p{N}]+(?:[.,]\p{N}+)*/gu) ?? []).filter((word) => word.length >= 3 && !CARD_STOP_WORDS.has(word))
    .map((word) => /\p{N}/u.test(word) ? word : word.slice(0, 5)));
}
export interface CardMemoryEntry { id: string; title: string; body: string; rule: boolean; stems: Set<string> }
const cardMemoryKept = new WeakMap<MemoryEntryLite, CardMemoryEntry>();
/**
 * R65's memory for cards: each entry with its stems, kept by the entry (memoryEntries hands an unchanged block's entry back), so a memory save stems
 * its new entry only: stemming all 4,468 held the API's main thread 554 ms on every save (stable 14/11). The first build runs in slices.
 */
export async function cardMemoryEntries(entries: MemoryEntryLite[]): Promise<CardMemoryEntry[]> {
  await inSlices(entries, (entry) => cardMemoryKept.has(entry) || cardMemoryKept.set(entry, { id: entry.id, title: entry.title, body: entry.body,
    rule: entry.tags.some((tag) => /^operator-rules?$/i.test(tag)), stems: cardStems(`${entry.title} ${entry.body}`) }));
  return entries.map((entry) => cardMemoryKept.get(entry)!);
}
/** R65: how many of a card question's stems a text holds, and their share of the question's. */
export function sharedStems(question: Set<string>, text: Set<string>): { shared: number; share: number } {
  const shared = [...question].filter((stem) => text.has(stem)).length;
  return { shared, share: question.size ? shared / question.size : 0 };
}
/**
 * R65: the operator's earlier answer to the same question: a "My answer to "…"" rule (Space saves the operator's card answers so) whose quoted
 * question holds at least two of this one's stems and half of them. Only the quoted question counts: matched against a whole rule's text, short
 * questions met 5 unrelated rules in 13 (4/11 evaluation, ~/agent-workspace/active/20261104-nous-r65/eval.txt).
 */
const CARD_QUESTION = new RegExp(`${CARD_ANSWER} to "(.+?)":`);
export function answersSameQuestion(question: Set<string>, rule: { title: string }): boolean {
  const quoted = CARD_QUESTION.exec(rule.title)?.[1];
  if (!quoted) return false;
  const { shared, share } = sharedStems(question, cardStems(quoted));
  return shared >= 2 && share >= 0.5;
}
/** R65: a memory entry that holds a fact question: three of its stems at least, and 60 % of them. */
export function holdsFact(question: Set<string>, text: Set<string>): boolean {
  const { shared, share } = sharedStems(question, text);
  return shared >= 3 && share >= 0.6;
}
/** A memory entry holds the fact only when its title and one body line do: over a whole long entry generic words met unrelated questions (9-11/12: a pane-closeout transcript "held" the Stripe submit 5 times, a Starlink note a Google AI Pro card). */
export function holdsFactInLine(question: Set<string>, entry: { title: string; body: string }): boolean {
  const lines = entry.body.split("\n").filter((line) => line.trim());
  return (lines.length ? lines : [""]).some((line) => holdsFact(question, cardStems(`${entry.title} ${line}`)));
}
/** R66 (4/11: W-8BEN, DeepInfra Turnstile, Skroutz return, Sentry card and X sign-in each reached the operator on two cards): two card texts on one
 * subject by their words: two stems at least, and half of the shorter text's. */
export function sameCardSubject(left: string, right: string): boolean {
  const [a, b] = [cardStems(left), cardStems(right)];
  const { shared } = sharedStems(a, b);
  return shared >= 2 && shared / Math.min(a.size, b.size) >= 0.5;
}

/** R12-1: a decision title's words (case-folded letters and digits, at least 3 characters, common words left out). */
const TITLE_STOP_WORDS = new Set(["the", "and", "for", "with", "this", "that", "from", "into", "του", "της", "των", "και", "για", "στο", "στη", "στην", "από", "με", "να"]);
export const titleWords = (title: string) => new Set((title.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}._-]{2,}/gu) ?? []).filter((word) => !TITLE_STOP_WORDS.has(word)));

const questionShape = (question: string) => question.toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").trim();
/**
 * R13-7 (cards predicted 13 of 26): the option the operator picked the last 2 times Nous asked the same question (its shape: digits
 * aside), when both agree and it is one of this item's options; else (2026-10-30 REVIEW: cards 54 %) R16-9's base rate over the answers
 * to that question; null otherwise and for hands items (sign-in, CAPTCHA, handoff).
 */
export function ledgerRecommendation(item: { hands?: OperatorHands; question?: string; options?: string[] }, rows: Array<{ source: string; title: string; answer: string; at: string }>):
  { option: string; answers: number } | null {
  if (!item.question || !item.options?.length || (item.hands && SECURITY_HANDS.has(item.hands))) return null;
  const shape = questionShape(item.question);
  const same = rows.filter((row) => row.source === "NEEDS_YOU:NOUS" && questionShape(row.title) === shape).sort((left, right) => right.at.localeCompare(left.at));
  const last = same.slice(0, 2).map((row) => row.answer.split(": ")[0]!.trim());
  if (last.length === 2 && last[0] === last[1] && item.options.includes(last[0]!) && !NEEDS_YOU_COMPLETION_OPTION.test(last[0]!)) return { option: last[0]!, answers: 2 };
  return baseRateRecommendation(same.map((row) => ({ source: "NEEDS_YOU:NOUS", kind: "NOUS:QUESTION", answer: row.answer })), { source: "NOUS", kind: "QUESTION", options: item.options });
}

/**
 * R16-9 (29/10: 15 of 32 card and rail answers carried no prediction): a needs-you card with options and none recommended takes the option
 * the operator chose in at least 80 % of their last answers to that kind (same source and kind, options of this card, 5 or more in 30 days).
 */
export function baseRateRecommendation(rows: Array<{ source: string; kind: string; answer: string }>, card: { source: string; kind: string; options: readonly string[] }):
  { option: string; answers: number } | null {
  // Goal 7365014c (ledger 21-26/11: 4 of the last 11 Mail flag answers were typed orders to act, «κανε οσα ζητησε η google», yet "Ignore it"
  // stayed at 100 %): every answer of the kind counts, and it agrees with the option only as the ledger scores it (cardTextMatched).
  const all = rows.filter((row) => row.source === `NEEDS_YOU:${card.source}` && row.kind === `${card.source}:${card.kind}`).map((row) => row.answer.trim());
  const answers = all.map((answer) => answer.split(": ")[0]!.trim()).filter((answer) => card.options.includes(answer));
  // 2/11 rule 4 (operator: a .gr domain flag said «Recommended "I handled it" by your last 6 answers»): a Mail Copilot flag learns from 2 answers.
  const mailFlag = card.source === "MAIL_COPILOT" && card.kind === "NEEDS_USER";
  if (answers.length < (mailFlag ? 2 : 5)) return null;
  const counts = new Map<string, number>();
  for (const answer of answers) counts.set(answer, (counts.get(answer) ?? 0) + 1);
  const [option, count] = [...counts].sort((left, right) => right[1] - left[1])[0]!;
  // Operator 16/11 21:55 WIB («δεν ειπα ποτε done»): a completion ("Done", "Signed in") is never predicted, the operator says it; the mail flag's
  // "I handled it" stays, since it routes the flag to Nous rather than closing anything (2/11 rule 4).
  if (!mailFlag && NEEDS_YOU_COMPLETION_OPTION.test(option)) return null;
  const agree = all.filter((answer) => cardTextMatched({ recommended: option, options: card.options }, answer)).length;
  return count / answers.length >= 0.8 && agree / all.length >= 0.8 ? { option, answers: all.length } : null;
}

type GateNoted = NotifyOperatorArgs["items"][number] & { answersSource?: string };
/** S5: the gate notes the operator reads under "Checked first:", not in the item; with several items each names its item. */
const gateNotes = (items: GateNoted[]) => items.flatMap((item) => [
  item.ruleDiffers ? `Differs from what Space holds: ${item.ruleDiffers}` : "", item.triedStored ? `Stored sign-in tried: ${item.triedStored}` : "",
  item.answersSource ? `It answers the ${item.answersSource}'s question` : ""
].filter(Boolean).map((note) => items.length > 1 ? `${item.text}: ${note}` : note));
/** The notes and `since` of a card's items, so a changed one still updates the card. */
const noteKey = (items: unknown) => JSON.stringify((Array.isArray(items) ? items as Array<Record<string, unknown>> : []).map((item) => [item.since, item.ruleDiffers, item.triedStored, item.answersSource]));
const bodyOf = (items: NotifyOperatorArgs["items"]) => items.map((item) => `• ${item.about ? `${item.about}\n  ` : ""}${item.text}${(item.steps ?? []).map((step, index) => `\n  ${index + 1}. ${step}`).join("")}`).join("\n");
/** R60: the hands extras in Greek; an extra is the same option only by its exact label (Φ1.3 (6)). */
const EXTRAS_EL = NEEDS_YOU_HANDS_EXTRAS.el;
/** R21-3: a status the operator reports after acting is never the recommended answer of a hands card. */
const STATUS_QUESTION = "The text is a question an agent puts to the operator of its workspace about work only the operator can do, and the answer the agent recommends, in English or Greek. "
  + "DONE: the recommended answer reports that the work is already done (Done, Installed, Ready, Signed in, Έγινε). OTHER: any other answer, such as something they will do, a choice, an approval, or that it is not done yet.";
export const NOUS_HANDS_RULE = "A card for the operator's hands opens the exact page: its https link or `target` (the tab), and no steps (operator rule 13/11 nous_msg:83c0acb8: "
  + "focus only when needed, at the one step only they can do). Work with no web page is no SIGN_IN, CAPTCHA, PAYMENT or IDENTITY: give `hands` what it is (HARDWARE, CALL_PRINT, DEVICE_APPROVAL).";
/** The items whose hands act on a web page (`PAGE_HANDS`) that open none: no `target`, no https link in their words. */
const pageMissing = (items: NotifyOperatorArgs["items"]) => items.filter((item) => PAGE_HANDS.has(item.hands) && !item.target
  // format: url
  && !/https:\/\/\S+/.test([item.text, item.question ?? "", ...(item.steps ?? [])].join("\n")));
// Operator 30/11 (plan wqXAmJh1htYM Teleport card refused 5 times): a test on the operator's own phone or app is their hands; no agent can tap there.
export const OPERATOR_DEVICE_TEST = /\b(?:on|from|with) (?:your|the|my) (?:phone|mobile|handset)\b|\bphone[- ]test|\bnous cloud app\b|\bfrom the (?:mobile )?app\b|(?<!\p{L})(?:από|στο) (?:το )?κινητ[οό](?!\p{L})/iu;
const NOUS_FIELDS = { about: "`about`", why: "`why`", effects: "`effects`", lines: "" };
const live = (item: SpaceNotification) => item.status === "OPEN" || item.status === "READ";
// 13/11 Cartesia card: a pane agent's own needs-you card (`agentNeedsYouKey` in pane-reports.ts) joins Nous's duplicate check, so one ask is one card.
const agentAsk = (item: SpaceNotification) => item.source === "AGENT" && Boolean(item.dedupeKey?.startsWith("agent:needs-you:"));
/** The card's question: `lead` (the newest item with a target) when it asks, else its first item that asks one (a recommendation that is not an
 * option is dropped), answered through Nous. */
function askOf(items: NotifyOperatorArgs["items"], lead?: NotifyOperatorArgs["items"][number]): NeedsYouAsk | null {
  // R27-3: a one-time code is the card's question, typed by the operator and sent into the pane, never through Nous.
  const code = items.find((entry) => entry.code);
  if (code) return { question: code.question ?? code.text, code: true, answer: { kind: "PANE" } };
  const asks = (entry: NotifyOperatorArgs["items"][number]) => Boolean(entry.question || entry.answerKind === "text");
  const goes = (entry: NotifyOperatorArgs["items"][number]) => !entry.code && entry.recommended === NEEDS_YOU_GO_NOW && entry.options?.[0] === NEEDS_YOU_GO_NOW;
  // Operator nous_msg:4b36b80e (6/11): an item that joins the card with its own page asks first, its Go now on top, not under an older item's question.
  // Brief 20261103 (goal 7365014c): with no item asking, the first one Space gave the Go now options is the card's question.
  const item = (lead && (asks(lead) || goes(lead)) ? lead : undefined) ?? items.find(asks) ?? items.find(goes);
  if (!item) return null;
  return { question: item.question ?? item.text, ...(item.answerKind === "text" ? { answerKind: "text" as const } : {}), ...(item.options?.length ? { options: item.options } : {}),
    ...(item.recommended && item.options?.includes(item.recommended) ? { recommended: item.recommended } : {}), ...(item.onPage ? { onPage: item.onPage } : {}), answer: { kind: "NOUS" } };
}

/** Every notification the query matches, page by page (the list answers 200 at most). */
export async function allNotifications(list: (owner: string, query: NotificationListQuery) => Promise<SpaceNotification[]>, owner: string,
  query: Omit<NotificationListQuery, "limit" | "before">): Promise<SpaceNotification[]> {
  const out: SpaceNotification[] = [];
  for (let before: string | undefined; ;) {
    const page = await list(owner, { ...query, limit: 200, ...(before ? { before } : {}) });
    out.push(...page);
    if (page.length < 200) return out;
    before = page.at(-1)!.createdAt;
  }
}

export function createNousPaneNotices(deps: NousPaneNoticesDeps) {
  const now = deps.now ?? Date.now;
  // Every waiting Nous card (until 31/10 among the newest 200 Nous records of any status, so an older open card was missed).
  const openCards = async (owner: string) => (await allNotifications(deps.notifications.list, owner, { status: "WAITING", source: "NOUS" }))
    .filter((item) => item.source === "NOUS" && live(item) && nousKey(item.dedupeKey));

  return {
    /** The room and pane are already the owner's (resolved by the tool). */
    /** R20-ask-1's account facts stay Nous's (its tool's holds): the card never carries them (operator 2/11 09:49 WIB). */
    async notify(owner: string, room: Room | null, pane: Pane | null, args: NotifyOperatorArgs): Promise<{ ok: boolean; display: string; result: string; refused?: boolean }> {
      const dedupeKey = pane ? `${NOUS_PANE_NOTICE_PREFIX}${pane.id}` : args.plan ? `${NOUS_PLAN_NOTICE_PREFIX}${args.plan}` : NOUS_GENERAL_NOTICE_KEY;
      const where = pane ? `${pane.paneName ?? pane.title} in ${room?.name ?? "its room"}` : room?.name ?? `plan ${args.plan ?? "?"}`;
      const title = args.title;
      // R13-7: the operator's last 2 agreeing answers to the same question set an item's recommended option.
      const ledger = deps.ledger && args.items.some((item) => item.question)
        ? await deps.ledger(owner, new Date(now() - 90 * 86_400_000).toISOString()).catch(() => []) : [];
      const recommendedBy: RecommendedBy[] = [];
      if (ledger.length) args = { ...args, items: args.items.map((item) => {
        const found = ledgerRecommendation(item, ledger);
        if (!found) return item;
        recommendedBy.push(found);
        return { ...item, recommended: found.option, text: `${item.text} (${recommendedByLine(found)})` };
      }) };
      // R16-2 (29/10: three cards for the 4 allowance switches in 50 minutes, the third answered «Δεν καταλαβαίνω την ερώτηση σου!!»): a question
      // the operator answered on a Nous card in the last 2 hours is not asked again unless the item says what changed since.
      const answered = ledger.filter((row) => row.source === "NEEDS_YOU:NOUS" && Date.parse(row.at) >= now() - 2 * 3_600_000);
      // 12/12 (plan clipboard:wPbwNNNHg2q7 stage 4): the reply to what the operator asked back on this card is no second ask, so this hold lets it through.
      const owed = answered.length > 0 && (await openCards(owner).catch(() => [])).some((item) => item.dedupeKey === dedupeKey && needsYouBackOwed(item));
      for (const item of args.items) {
        const asked = item.question && !item.since ? titleWords(item.question) : new Set<string>();
        const twin = asked.size >= 2 ? answered.find((row) => [...asked].filter((word) => titleWords(row.title).has(word)).length / asked.size >= 0.6) : undefined;
        // W45 step 2: R16-2 and the by-day timing rule below are holds (REFUSED), final for the same item (2/11: 2 and 4 stored FAILED).
        if (twin && !owed) return { ok: false, refused: true, display: "The operator already answered this", result: `The operator answered "${twin.title.slice(0, 120)}"${twin.ref ? ` (card ${twin.ref})` : ""} at `
          + `${twin.at.slice(11, 16)} UTC: "${twin.answer.slice(0, 160)}". Nothing raised. Do not call it again with this item; state the server's fact instead of asking them to `
          + "confirm it, or give the item `since` naming what changed since that answer." };
      }
      // Operator 13/11 07:12 WIB (plan clipboard:T2uboz26Oh3q S5): `since`, `ruleDiffers` and `triedStored` stay item fields, never words in the item;
      // the card shows `since` as "Since then" and the others under "Checked first:" (`gateNotes`).
      const typed = args.items.find((item) => !item.code && item.hands === "CODE");
      if (typed) return { ok: false, refused: true, display: "A one-time code goes through a code card", result: `"${(typed.question ?? typed.text).slice(0, 120)}" ${TYPED_CODE_REFUSAL}` };
      // R27-3: a one-time code goes from the card straight into its pane's prompt: one a card, on a pane, with nothing to pick from.
      const codes = args.items.filter((item) => item.code);
      if (codes.length && (!pane || codes.length > 1 || codes.some((item) => item.options?.length))) return { ok: false, refused: true, display: "A code item goes to its pane",
        result: "A one-time code item (`code: true`) is typed into its pane's prompt: one a card, on a pane, with a question and no options. Nothing raised." };
      // 16/11 REVIEW (nous_msg:33444df3: a Shopify SMS code card on Dino/Bob said a code was sent; no Shopify tab was open, nothing showed it sent): a code
      // card goes while its page is open and the pane reported in the last 15 minutes (a browser pane makes no reports). Cannot tell: it goes.
      const code = codes[0];
      if (code && pane) {
        const open = await deps.codePageOpen?.(owner, pane, code.target, `${code.text}\n${code.question ?? ""}`).catch(() => null);
        const reportAt = deps.paneReportAt && !isBrowserPane(pane) ? await deps.paneReportAt(owner, pane.id).catch(() => undefined) : undefined;
        const age = reportAt ? now() - Date.parse(reportAt) : 0;
        const why = open === false ? "no tab at its site is open" : reportAt === null ? `${where} has made no report`
          : age >= 15 * 60_000 ? `${where}'s newest report is ${Math.floor(age / 60_000)} min old` : null;
        if (why) return { ok: false, refused: true, display: "Reopen the page and request the code first", result: `A one-time code card goes only while its page `
          + `waits for the code, and ${why}. Have the pane reopen the page, request the code there and report what the site showed, then raise the card with `
          + "that tab as `target`. Nothing raised." };
      }
      // 21/11 REVIEW (5 hands cards answered against the recommendation: SMS window closed, AWS puzzle not open, Braintrust browser closed): a hands
      // card goes while its page is live: a tab target some browser holds; an address target, for a CAPTCHA (mid-flow), a tab at its site near the pane
      // (opening the address afresh lands at the start, not at the step). Cannot tell: it goes.
      const stale = pane && deps.codePageOpen ? args.items.find((item) => !item.code && (item.target?.startsWith("tab:") ? !MEMORY_HANDS.has(item.hands)
        : item.target?.startsWith("url:") && item.hands === "CAPTCHA")) : undefined;
      if (stale && pane && await deps.codePageOpen!(owner, pane, stale.target, `${stale.text}\n${stale.question ?? ""}`).catch(() => null) === false) {
        return { ok: false, refused: true, display: "Bring the page back to that step first", result: `"${stale.text.slice(0, 120)}": no browser holds its page `
          + `(${stale.target}). Have the pane reopen the page at the step only the operator can do and report what it shows, then raise the card with that tab `
          + "as `target`. Nothing raised." };
      }
      // R20-asks-2 (operator rule cc31fdd2, 13/11 nous_msg:83c0acb8): a hands item opens its page (link or target), no steps; one asked with options also offers
      // "Failed" and "Need links/steps" (7 of 36 cards on 30/10 were answered against a «Done/Installed» recommendation).
      // R23-3 (31/10, operator «Θέλω να τα δω όλα αυτά»: icon and video options asked by id): Needs you shows every artifact a card names,
      // so one that does not open for the owner would show nothing.
      // Operator nous_msg:9e8947ef (4/12 14:17 WIB, the CV v9 card with no CV): an item carrying no files gets those its pane's report names (ones that open).
      const reported = pane && deps.paneReportFiles && args.items.some((item) => !item.files?.length) ? await deps.paneReportFiles(owner, pane.id).catch(() => []) : [];
      const attach: string[] = [];
      for (const id of reported) if (!deps.artifactOpens || await deps.artifactOpens(owner, id).catch(() => false)) attach.push(id);
      if (attach.length) args = { ...args, items: args.items.map((item) => item.files?.length ? item : { ...item, files: attach }) };
      for (const id of new Set(args.items.flatMap((item) => artifactIdsIn([item.text, item.question ?? "", ...(item.options ?? []), ...(item.files ?? [])].join("\n"))))) {
        if (deps.artifactOpens && !await deps.artifactOpens(owner, id).catch(() => false)) return { ok: false, refused: true, display: "A named artifact does not open",
          result: `${id} is no artifact of your rooms (deleted, mistyped, or another owner's): Needs you shows each artifact a card names. Name it by its exact id `
            + "(space_files_list artifacts) or leave it out. Nothing raised." };
      }
      // Operator 27/11 (card 279efb10 «Which server do you order?»: «δεν επριεχει τα αρχεια … δεν περιεχει το πλανο»): an item saying something is in
      // Agent Files or attached carries those files, and a question with options names its pane or its plan, so the card opens the why.
      // Operator nous_msg:9e8947ef (4/12 14:20 WIB, «Δεν μου έχεις επισυνάψει το βιογραφικό!!! Πως να το εγκρίνω;»): an approve-this-document item carries it.
      const fileless = (await Promise.all(args.items.map(async (item) => ({ item,
        // format: id-prefix
        asked: /^(?:thread|review):/.test(item.target ?? "") ? null : await fileAskedFor(`${item.text}\n${item.question ?? ""}\n${item.about ?? ""}`, item.files ?? [], deps.classify) })))).find((entry) => entry.asked);
      if (fileless?.asked === "SAYS_ATTACHED") return { ok: false, refused: true, display: "Attach the files it names", result: `"${fileless.item.text.slice(0, 120)}" names files in Agent Files `
        + "but carries none: give the item `files` with each one's artifact:<id> (space_files_list artifacts), so the card shows them. Nothing raised." };
      if (fileless) return { ok: false, refused: true, display: "Attach the document it asks about", result: `"${fileless.item.text.slice(0, 120)}": ${DOCUMENT_MISSING} Nothing raised.` };
      // Operator 7/12 (nous_msg:ed029df6) and 12/12 (plan clipboard:wPbwNNNHg2q7 stage 6): every item says what it is, why it needs him and what each
      // option sets off, so he answers it instead of asking back (2026-11-28 REVIEW: Loom, the server order); an item asking for data says whose.
      const unexplained = args.items.map((item) => ({ item, lacks: entryRefusal("NOUS", { question: item.question ?? item.text, options: item.options }, item, NOUS_FIELDS) })).find((entry) => entry.lacks);
      if (unexplained) return { ok: false, refused: true, display: "Say what this is", result: `"${(unexplained.item.question ?? unexplained.item.text).slice(0, 120)}": ${unexplained.lacks} Nothing raised.` };
      const ownerless = args.items.find((item) => !item.dataOwner && needsYouAsksData(item));
      if (ownerless) return { ok: false, refused: true, display: "Say whose data it needs", result: `"${(ownerless.question ?? ownerless.text).slice(0, 120)}" asks for a value, `
        + "a document, a bank, a payment, KYC/ID or a phone/SMS step and is missing `dataOwner`: PERSONAL, COMPANY (with `company`), BOTH (with `company` saying "
        + "which part is whose) or NONE. Nothing raised." };
      const planless = !pane && !args.plan ? args.items.find((item) => item.options?.length) : undefined;
      if (planless) return { ok: false, refused: true, display: "Name the plan the question comes from", result: `"${(planless.question ?? planless.text).slice(0, 120)}": `
        + "a question with options on a card with no pane names its `plan` (clipboard:<id>), so the operator can open why it is asked; a choice that is a decision "
        + "goes through space_ask_operator. Nothing raised." };
      const bare = pageMissing(args.items);
      if (bare.length) return { ok: false, refused: true, display: "A hands card needs its link", result: `"${bare[0]!.text.slice(0, 120)}": ${NOUS_HANDS_RULE} Nothing raised.` };
      const extras = NEEDS_YOU_HANDS_EXTRAS.en;
      const hands = (item: NotifyOperatorArgs["items"][number]) => !MEMORY_HANDS.has(item.hands);
      // Operator 13/11 15:37 WIB («δεν καταλαβαίνω καν τι αφορά»): a plan's card shows no item as a bare free-text box: it asks with its options, is hands work,
      // or says it wants a typed value (answerKind "text").
      const vague = !pane && args.plan ? args.items.find((item) => item.question && !item.code && !item.options?.length && item.answerKind !== "text" && !hands(item)) : undefined;
      if (vague) return { ok: false, refused: true, display: "A plan card asks with its options", result: `"${vague.text.slice(0, 120)}": a plan's card item `
        + "is a question in the operator's language with its options and your recommendation (a yes/no is Approve / Reject), hands work with its link, or "
        + "answerKind \"text\" for a value they type. Nothing raised." };
      const goNow = (item: NotifyOperatorArgs["items"][number]) => ({ ...item, ...(hands(item) ? { question: item.question ?? item.text } : {}), options: [NEEDS_YOU_GO_NOW, ...extras], recommended: NEEDS_YOU_GO_NOW });
      // The ask a card raised before brief 20261103 carries (only hands items took the Go now options): the same list is no reason to alert again.
      const askBefore = askOf(args.items.map((item) => !item.code && !item.options?.length && hands(item) ? goNow(item) : item));
      args = { ...args, items: args.items.map((item) => {
        if (item.code) return item;
        // Operator 4/11 18:42 WIB («δεν μου δινει θεση να γραφω το τηλεφωνο»): a question without options asks for a value, typed on the card.
        if (item.answerKind === "text" || (item.question && !item.options?.length && !hands(item))) return { ...item, answerKind: "text" as const };
        // R27-2 (Mercor card 11:52 went unscored; the operator answered «open the page and go to the point» 2/2): an item without options
        // asks whether they go now, and recommends it; since brief 20261103 (goal 7365014c: Cleo/Iris and Cleo/Dana cards stored no
        // recommendation and counted as "no prediction") every item, not only hands work.
        if (!item.options?.length) return goNow(item);
        if (!hands(item)) return item;
        // R60 (1/11 Twitch 2FA: «Έγινε, Απέτυχε, Θέλω βοήθεια» got "Failed" and "Need links/steps" too): the extras speak the options' language,
        // and an option saying the same in either language is the extra.
        const greek = item.options.some((option) => /\p{Script=Greek}/u.test(option));
        // Φ1.3 (6): an extra already there by its exact label in either language is not added twice; no other words are read.
        return { ...item, options: [...item.options, ...(greek ? EXTRAS_EL : extras).filter((_, index) => !item.options!.some((option) => option === extras[index] || option === EXTRAS_EL[index]))].slice(0, 6) };
      }) };
      // R60 (1/11 X Premium card recommended "Failed", answered "Updated the card"): the fallback a card offers is never its prediction.
      const fallback = args.items.find((item) => item.recommended && [NEEDS_YOU_HANDS_EXTRAS.en[0], EXTRAS_EL[0]].some((label) => label === item.recommended!.trim()));
      if (fallback) return { ok: false, refused: true, display: `"${fallback.recommended}" is no recommendation`, result: `"${(fallback.question ?? fallback.text).slice(0, 120)}": `
        + `"${fallback.recommended}" is the fallback the card offers, never a prediction: recommend what the operator will do, or "Need links/steps". Nothing raised.` };
      // R21-3 (REVIEW 1/11: cards predicted 30 of 57 against decisions 80 %; 31/10 NVIDIA → "Need links/steps", Lendorra → «Βάλε agent να το κανει»):
      // a hands item never recommends a status ("Done", "Installed"); since 16/11 21:55 WIB not even by the base rate.
      const doneGuess = (await Promise.all(args.items.map(async (item) => {
        if (!item.question || !item.options?.length || !item.recommended || item.recommended === NEEDS_YOU_GO_NOW || !hands(item)) return null;
        const read = await deps.classify?.({ question: STATUS_QUESTION, kinds: ["DONE", "OTHER"], text: `Question: ${item.question}\nRecommended answer: ${item.recommended}` }).catch(() => null);
        return read?.kind === "DONE" && read.confidence >= 0.8 ? item : null;
      }))).find((item) => item !== null);
      if (doneGuess) return { ok: false, refused: true, display: `"${doneGuess.recommended}" is no recommendation for a hands card`, result: `"${(doneGuess.question ?? doneGuess.text).slice(0, 120)}": `
        + `"${doneGuess.recommended}" is never recommended on a hands card: only the operator says it is done (16/11); hands cards recommending a status were wrong `
        + "most (REVIEW 1/11: 30 of 57). Recommend what they will pick (\"Need links/steps\", or what they will do), or have an agent do it. Nothing raised." };
      // R12-11: a card question with options names the one Nous expects the operator to pick (hands-only items without options need none).
      const unpredicted = args.items.find((item) => item.options?.length && !(item.recommended && item.options.includes(item.recommended)));
      // Daily Nous errors 14/11 (9/11 03:03): the answer names the field to add, like the fallback refusal above.
      if (unpredicted) return { ok: false, refused: true, display: "Asked without a recommended option", result: `"${(unpredicted.question ?? unpredicted.text).slice(0, 120)}" has options and no recommended one: ${NOUS_PREDICTION_RULE} Nothing raised.` };
      // R16-8 (19:11 WIB: the MOBILE BUZZ refund reached the operator twice, the Mail card 6123bb27 released by card 1a969a7e's ref): a held
      // copilot card an item names stays held and is answered through this card; it resolves when this card is answered or resolved.
      const held = new Map<string, SpaceNotification>();
      for (const ref of new Set(args.items.map((item) => item.ref).filter((ref): ref is string => Boolean(ref)))) {
        const found = await deps.notifications.get?.(owner, ref).catch(() => null);
        if (found && live(found) && found.payload.heldForNous) held.set(ref, found);
      }
      // Operator 2/11 15:08 WIB («να μην φτανει σε εμενα το aprove»): an approval "May send" covers is Nous's to decide, never put on his card.
      const yours = [...held.values()].find((found) => heldUnderAllowance(found));
      if (yours) return { ok: false, refused: true, display: "This approval is yours, not the operator's", result: `${yours.id} is held for you under "May send to third parties": `
        + `decide it yourself (approve, edit, revise or reject: ${heldForNousNote(yours).trim()}). The operator sees it only if he turns the allowance off. Nothing raised.` };
      if (held.size) args = { ...args, items: args.items.map((item) => item.ref && held.has(item.ref)
        ? { ...item, answersSource: NOTIFICATION_SOURCE_LABELS[held.get(item.ref)!.source] } : item) };
      // Operator 13/11 07:12 WIB (plan clipboard:T2uboz26Oh3q S2): a card naming no pane that answers a held card is about that card's pane: it joins
      // that pane's Nous card (one per pane), so the card opens the pane.
      const heir = pane || args.plan ? undefined : [...held.values()].find((found) => found.roomId && found.paneId);
      const roomId = heir?.roomId ?? room?.id ?? null;
      const paneId = pane?.id ?? heir?.paneId ?? null;
      const key = heir ? `${NOUS_PANE_NOTICE_PREFIX}${heir.paneId}` : dedupeKey;
      // Go to pane opens the item (operator 1/11 11:58 WIB): the newest item's target (nous_msg:4b36b80e: the page an item joining the card brings),
      // else the target of the card an item answers (`ref`).
      const lead = args.items.findLast((item) => item.target);
      let target = lead?.target;
      for (const ref of target ? [] : args.items.map((item) => item.ref).filter((ref): ref is string => Boolean(ref))) {
        const found = held.get(ref) ?? await deps.notifications.get?.(owner, ref).catch(() => null);
        if (found?.link.target && found.paneId === paneId) { target = found.link.target; break; }
      }
      // Operator 12/11 23:19 WIB: an item naming a Mail review (its ref or words, mailrev:…) opens that review and its mail, without Nous naming it.
      target ??= needsYouMail({ body: "", payload: { items: args.items } })?.target;
      // R27-2: a hands card on a browser pane opens the exact page the operator acts on.
      // format: id-prefix
      if (pane && isBrowserPane(pane) && !/^(?:url|tab):/.test(target ?? "") && args.items.some((item) => PAGE_HANDS.has(item.hands))) {
        return { ok: false, refused: true, display: "A hands card on a browser pane needs its page", result: `${where} is a browser pane: give the hands item \`target\` `
          + "\"url:https://…\" (the exact page to act on) or \"tab:<tabId>\" (space_browser_tabs lists them), so Go now opens it (R27-2: the operator answered «open the "
          + "page and go to the point»). Nothing raised." };
      }
      // Operator 13/11 15:37 WIB («παταω go to pane και δεν κανει τιποτα»): a plan's card stays off any pane (one per plan), its link names the plan's open pane.
      const planPane = !paneId && args.plan ? await deps.planPane?.(owner, args.plan).catch(() => null) ?? null : null;
      const items = bodyOf(args.items);
      const body = `${items}${checkedBlock([...(args.checked ?? []), ...gateNotes(args.items)])}`;
      const ask = askOf(args.items, lead);
      // shortcut: the brief holds one why, the asking item's (else the first item's); show every item's why if cards with several items leave him asking.
      const asking = args.items.find((item) => ask?.options && item.options === ask.options);
      const current = (await openCards(owner)).find((item) => item.dedupeKey === key);
      // Other wording of what was checked is no new list: the operator is not alerted again for it (a changed gate note is one, as when it was in the item).
      if (current && (current.payload.raisedTitle ?? current.title) === title && current.body.split(NEEDS_YOU_CHECKED_HEADER)[0] === items && [ask, askBefore].some((same) => JSON.stringify(current.payload.ask ?? null) === JSON.stringify(same))
        && (current.link.target ?? null) === (target ?? null) && noteKey(current.payload.items) === noteKey(args.items)) {
        return { ok: true, display: `The card for ${where} already lists this`, result: `Unchanged (${current.id}); the operator was not alerted again.` };
      }
      const raise: NotificationRaiseInput = {
        ownerUserId: owner, roomId, paneId, source: "NOUS", kind: "NEEDS_HANDS", severity: "ATTENTION", title, body,
        link: { ...(roomId ? { roomId } : {}), ...(paneId ? { paneId, ...(target ? { target } : {}) } : planPane ?? {}) }, dedupeKey: key, telegram: null,
        payload: { ...(pane && title === `${paneLabel(pane)} needs you` ? { asker: paneLabel(pane) } : {}), items: args.items, checked: args.checked, ...(args.evidence ? { evidence: args.evidence } : {}), ...(recommendedBy.length ? { recommendedBy } : {}), ...(args.plan ? { planId: args.plan } : {}), ...(args.items.some((item) => item.files) ? { files: [...new Set(args.items.flatMap((item) => item.files ?? []))] } : {}), alertAt: new Date(now()).toISOString(), ...(ask ? { ask } : {}),
          ...statedPayload("NOUS", { why: (asking ?? args.items[0]!).why, effects: asking?.effects }) }
      };
      const signinRefused = await deps.signinCard?.(raise).catch(() => null);
      if (signinRefused) return { ok: false, refused: true, display: signinRefused.label ?? signinRefused.text.split("\n")[0]!, result: signinRefused.text };
      const card = await deps.notifications.raise(raise, { realert: Boolean(current) });
      for (const ref of held.keys()) await deps.notifications.addPayload?.(owner, ref, { heldForNous: { until: new Date(now() + 30 * 86_400_000).toISOString(), card: card.id } }).catch(() => null);
      return { ok: true, display: `${current ? "Updated" : "Sent"} the operator's card for ${where} (${args.items.length} item${args.items.length === 1 ? "" : "s"})`,
        result: `Notification ${card.id}. Resolve it with space_resolve_notification when nothing is left there.` };
    },

    /** Daily Nous errors 13/11 (agent cards 079c6e5a AWS code, 85a5c16a npm: held for Nous up to an hour while each notify and focus on their pane was
     *  refused as "already asks"): Nous forwarding a pane agent's held card shows it now, Nous's note first and its pick as the recommendation.
     *  Null when it is not held for Nous (shown already, or an allowance's). */
    async release(owner: string, card: SpaceNotification, items: Array<{ text: string; question?: string; recommended?: string; steps?: string[]; about?: string; why?: string }>): Promise<SpaceNotification | null> {
      if ((!card.payload.heldForNous && !needsYouBackOwed(card)) || heldUnderAllowance(card) || !deps.notifications.releaseHeldForNous) return null; // 12/12 stage 4: a reply the operator is owed goes onto the agent's card too
      const ask = card.payload.ask as NeedsYouAsk | undefined;
      const pick = items.find((item) => item.recommended && ask?.options?.includes(item.recommended))?.recommended;
      const note = items.map((item) => [item.text, item.question, ...item.steps ?? [], item.recommended ? `Recommended: "${item.recommended}".` : ""].filter(Boolean).join(" ")).join("\n");
      // Nous's note leads: a body over 2,000 characters keeps its start.
      return deps.notifications.releaseHeldForNous(owner, card.id, { body: `Nous: ${note}\n\n${card.body}`, payload: { nousItems: items, ...heldBriefCompleted(card, items, pick) } });
    },
    /** R66: every open Nous card (every pane), every open pane agent's needs-you card and every copilot card in the operator's Needs you, for the duplicate-subject check before a new item. */
    async open(owner: string): Promise<SpaceNotification[]> {
      // 2026-12-03 REVIEW (2/12 SK885776: the Mail Copilot's stock question and Nous's own card on it 6 s apart): a copilot's card that reached the operator is the ask too.
      const copilots = (await allNotifications(deps.notifications.list, owner, { status: "NEEDS_YOU" })).filter((item) => COPILOT_QUESTION_SOURCES.includes(item.source));
      return [...await openCards(owner), ...(await allNotifications(deps.notifications.list, owner, { status: "WAITING", source: "AGENT" })).filter((item) => agentAsk(item) && live(item)), ...copilots];
    },
    /** 13/11 REVIEW (one npm 2FA link on 3 cards): Nous's pane cards, agents' needs-you cards and copilots' needs-you cards raised since `since` that are closed now, for the same check. */
    async closedSince(owner: string, since: number): Promise<SpaceNotification[]> {
      const out: SpaceNotification[] = [];
      // 15/12 Example Bank 30 EUR (Finn): the operator answered the Mail Copilot's card «Ignore it» and Nous asked it again 4 min later; a copilot's answered card asked it too.
      for (const source of ["NOUS", "AGENT", ...COPILOT_QUESTION_SOURCES] as const) {
        for (let before: string | undefined; ;) {
          const page = await deps.notifications.list(owner, { status: "ALL", source, limit: 200, ...(before ? { before } : {}) });
          const fresh = page.filter((item) => Date.parse(item.createdAt) >= since);
          // 17/11 (card 1e91952e resolved unread by its pane's done): a card closed with no read and no answer never reached the operator, so it asks nothing.
          out.push(...fresh.filter((item) => !live(item) && (item.readAt || item.payload.answer) && (agentAsk(item) || (item.source === "NOUS" && nousKey(item.dedupeKey))
            || (COPILOT_QUESTION_SOURCES.includes(item.source) && needsYou(item)))));
          if (page.length < 200 || fresh.length < page.length) break;
          before = page.at(-1)!.createdAt;
        }
      }
      return out;
    },

    /** The world's section: Nous's open cards, so it can update or resolve them; empty when there are none. */
    async summary(owner: string, names: { room(id: string | null): string | null; pane(id: string | null): string | null }): Promise<string> {
      const cards = await openCards(owner);
      if (!cards.length) return "";
      // Inbox upgrade step 3 (plan clipboard:LkwKdOOh2mXK: a Huawei CAPTCHA card stayed after its work moved to the audio solver): each card's age,
      // and its cause ending (work moved elsewhere or ended) resolves it, not only the operator's hands.
      return ["## Your cards to the operator (space_notify_operator: one per pane; resolve with space_resolve_notification when done, or when its work "
        + "moved elsewhere or ended: a card whose cause is gone is a stale card)",
        ...cards.map((card) => {
          const items = Array.isArray(card.payload.items) ? card.payload.items.length : card.body.split("\n").length;
          return `- [${card.id}] ${card.title} · ${names.pane(card.paneId) ?? (typeof card.payload.planId === "string" ? `plan ${card.payload.planId}` : "no pane")} in ${names.room(card.roomId) ?? "a room"} · ${items} item${items === 1 ? "" : "s"} · since ${card.createdAt.slice(11, 16)} UTC${card.status === "READ" ? " · read" : ""}`;
        })].join("\n");
    },

    /** Cards of panes that are no longer open are resolved (the world calls this with the owner's open panes). */
    async reconcile(owner: string, openPaneIds: ReadonlySet<string>): Promise<number> {
      let resolved = 0;
      for (const card of await openCards(owner)) {
        const paneId = card.dedupeKey?.startsWith(NOUS_PANE_NOTICE_PREFIX) ? card.dedupeKey.slice(NOUS_PANE_NOTICE_PREFIX.length) : null;
        if (!paneId || openPaneIds.has(paneId)) continue;
        // Its asks move to the plan the pane worked on first (operator 13/11 nous_msg:2e24947d), as on PANE_CLOSED (browser-handoff.ts).
        // A failed move keeps the card (operator 15/11 nous_msg:9f70dbbe: an ask never leaves Needs you unanswered).
        if (await Promise.resolve(deps.carry?.(owner, paneId)).then(() => false, () => true)) continue;
        resolved += await deps.notifications.resolve(owner, card.dedupeKey!, "its pane is gone");
      }
      return resolved;
    }
  };
}
export type NousPaneNotices = ReturnType<typeof createNousPaneNotices>;
