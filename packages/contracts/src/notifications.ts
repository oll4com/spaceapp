import { z } from "zod";
import type { UiLanguage } from "./ui-language.js";

/**
 * Space notifications: one record per thing a pane or service wants the operator to see, owned by a user,
 * delivered through the channels the user turned on (in-app badges and toasts, sound, browser desktop
 * notifications, Telegram) and kept in the Notification Center until read or acknowledged.
 */
export const NOTIFICATION_SOURCES = ["MAIL_COPILOT", "JOB_COPILOT", "MARKETING_COPILOT", "FREELANCE_COPILOT", "DESIGN", "APP_STUDIO", "VIDEO", "SECURITY_COPILOT", "MONITORING_COPILOT", "ENGINEER_COPILOT", "ROOM_AGENT", "COUNCIL", "NOUS", "BROWSER_HANDOFF", "ROOM_WATCHDOG", "SYSTEM", "AGENT"] as const;
export const notificationSourceSchema = z.enum(NOTIFICATION_SOURCES);
export type NotificationSource = z.infer<typeof notificationSourceSchema>;
/**
 * What only the operator's own hands can do: a CAPTCHA or browser handoff, a sign-in, a copilot's NEEDS_USER click. It reaches
 * them at once in the app, on the desktop and on Telegram and never waits for Nous (operator rule 2026-10-17, plan clipboard:xEQOrVRQgeAn).
 */
export const needsOperatorHands = (source: NotificationSource, kind: string) => source === "BROWSER_HANDOFF" || /SIGN_IN|LOGIN|CAPTCHA|HANDOFF|NEEDS_USER|NEEDS_YOU/i.test(kind);
/** Operator 27/11 (nous_msg:766ca4f6, a Crosschq ID.me card held an hour for Nous): what only the operator's own person can do, by its words: prove
 *  their identity (KYC, ID.me, passport) or take their own interview or test. Such a question is never held for Nous. Sign-ins and codes are not
 *  here: Space fills those from the Vault and mail first (vaultCodeHold, the Vault fill gap), and a code that expires is shown at once (EXPIRING_CODE). */
export const OPERATOR_HANDS_TEXT = /\b(?:id\.me|kyc|identity (?:verification|check)|verify (?:your|my|his|her|their) identity|passport|id document|selfie|liveness check|interview\w*|assessment|exam|(?:coding|skills?|online|technical|take[- ]home|aptitude|personality) (?:test|challenge|quiz))\b|ταυτοποίησ|ταυτότητ|διαβατήρι|συνέντευξ/i;
export const needsOperatorHandsText = (text: string) => OPERATOR_HANDS_TEXT.test(text);
export const NOTIFICATION_SOURCE_LABELS: Record<NotificationSource, string> = {
  MAIL_COPILOT: "Mail Copilot", JOB_COPILOT: "Job Copilot", MARKETING_COPILOT: "Marketing Copilot", FREELANCE_COPILOT: "Freelance Copilot", DESIGN: "Design", APP_STUDIO: "App Studio", VIDEO: "Video", SECURITY_COPILOT: "Security Copilot", MONITORING_COPILOT: "Monitoring Copilot", ENGINEER_COPILOT: "Engineer Copilot", ROOM_AGENT: "Room Agent", COUNCIL: "Council", NOUS: "Nous", BROWSER_HANDOFF: "Browser", ROOM_WATCHDOG: "Room watchdog", SYSTEM: "Space", AGENT: "Agent"
};
/**
 * Needs you (operator request 2026-10-24): a notification on a pane whose kind needs the operator there (hands, a question, a review or
 * approval, a CLI prompt waiting for them, a CLI's explicit needs-you, Nous's card). The web brings them to the pane for it instead of
 * showing a toast, and takes them back when it resolves. Never INFO; failures, "posts due" and finished work stay toasts.
 * Operator 3/12 (nous_msg:9fd4c3ed «Notification κατω δεξια … και οχι εγγραφες στο Need you»): a pane's own state (usage limit, quota or rate
 * limit wait: PANE_STATE_NOTICE_KINDS) needs no hands and is only a toast, never a Needs you card. So are the Room Agent's pane states
 * (WAITING "needs input", STUCK, OVERLAP): Nous or a pane answers them; a question on the pane's screen is its QUESTION card.
 */
export const PANE_STATE_NOTICE_KINDS = /^(?:USAGE_LIMIT|QUOTA_WAIT|WAITING_QUOTA|RATE_LIMIT)$/;
export const NEEDS_YOU_KINDS = /^(NEEDS_HANDS|NEEDS_YOU|NEEDS_USER|QUESTION|REVIEW_REQUESTED|RULE_PROPOSED|CAMPAIGN_PROPOSED|CAMPAIGN_REVIEW|CLIENT_READY|HANDOFF_REQUESTED|BROWSER_HANDOFF_REQUESTED|SIGN_IN|(?:DESIGN|VIDEO)_(?:APPROVAL|QUESTION)|APP_STUDIO_QUESTION|SECURITY_(?:QUESTION|REVIEW)|MONITORING_(?:QUESTION|REVIEW))$/;
// A plan's own card (`nous:plan:<id>`, the API's plan-needs-you.ts) needs no pane: it outlives the panes that worked on the plan. So does a closed
// pane's room item (`nous:closed-pane:<id>`, its asks no plan carries, operator 15/11 nous_msg:9f70dbbe).
export const needsYou = (notification: { source: NotificationSource; kind: string; severity: NotificationSeverity; paneId: string | null; roomId: string | null; dedupeKey?: string | null }) =>
  Boolean((notification.paneId && notification.roomId) || notification.dedupeKey?.startsWith("nous:plan:") || notification.dedupeKey?.startsWith("nous:closed-pane:")) && notification.severity !== "INFO" && NEEDS_YOU_KINDS.test(notification.kind);
/**
 * Operator 16/11 21:55 WIB («δεν ειπα ποτε done!! ανοιξε ξανα τα Needs you»): what still waits on the operator: an unread record, or a needs-you
 * card they opened (READ) but never answered. Opening a card never takes it out of pending counts, badges, room attention or Nous's world.
 */
export const waitsOnOperator = (notification: Parameters<typeof needsYou>[0] & { status: string }) =>
  notification.status === "OPEN" || (notification.status === "READ" && needsYou(notification));
/**
 * Operator 17/11 14:04 WIB («παταω mark all as read και δεν μηδενιζει!!»): what the unread counts (bell, rail, Notifications dock) hold. Mark all
 * read stamps `payload.markedReadAt` on the needs-you cards it reads; they leave the counts unanswered and still wait in Needs you and Nous's world
 * (`waitsOnOperator`). A raise that reopens the card or changes its text drops the stamp, so it counts again.
 */
export const unreadForOperator = (notification: Parameters<typeof waitsOnOperator>[0] & { payload?: Record<string, unknown> }) =>
  waitsOnOperator(notification) && !(notification.status === "READ" && notification.payload?.markedReadAt);
/** Operator 16/11 21:55 WIB: an option saying the work is done; only the operator gives it: never recommended, defaulted or answered "Always". */
export const NEEDS_YOU_COMPLETION_OPTION = /^\s*(?:all )?(?:done|finished|completed|installed|resolved|fixed|handled|signed in|logged in|i(?:'ve| have)? (?:handled|done|did|finished|signed|logged|paid|installed|fixed)|έγινε|το έκανα|ολοκληρώθηκε|τελείωσε)(?![\p{L}])/iu;

/**
 * 8/12 needs-you audit (cards 2a570d68, b6b55289, 54c7dae8: «Να στείλετε την πληρωμένη παραγγελία…;» offered only "I handled it" / "Ignore it"): a
 * Mail Copilot flag that asks yes or no is answered Yes / No, sent to the copilot as a fix with the question; an open or either/or question keeps words.
 */
export const MAIL_FLAG_YES_NO = ["Yes", "No"] as const;
const OPEN_QUESTION = /^(?:what|which|who|whom|when|where|why|how)\b|^(?:τι|πότε|πού|πώς|γιατί)(?!\p{L})|^(?:ποι|πόσ)|(?:,\s*or|\sor)\s|\sή\s/iu;
export const mailFlagAsksYesNo = (question: string): boolean => /[?;\u037e]/.test(question) && !OPEN_QUESTION.test(question.trim());
/** The copilot's note for a Yes / No on its flag, with the operator's own words when given. */
export const mailFlagFixNote = (question: string, option: string, text?: string): string => `${question} → ${option}${text?.trim() ? `. ${text.trim()}` : ""}`;

/** The copilots whose questions go to Nous first and are swept once answered (Ask Last step 7, 2026-10-27). */
export const COPILOT_QUESTION_SOURCES: readonly NotificationSource[] = ["JOB_COPILOT", "MAIL_COPILOT", "MARKETING_COPILOT", "FREELANCE_COPILOT", "DESIGN", "APP_STUDIO",
  "VIDEO", "SECURITY_COPILOT", "MONITORING_COPILOT", "ENGINEER_COPILOT"];
/** A copilot's question to the operator: its source, and a QUESTION kind or a `…:question:<id>` dedupe key. */
export const isCopilotQuestion = (notification: { source: NotificationSource; kind: string; dedupeKey: string | null }) =>
  COPILOT_QUESTION_SOURCES.includes(notification.source) && (/QUESTION/i.test(notification.kind) || /:question:/i.test(notification.dedupeKey ?? ""));
/**
 * What "Copilot questions go to Nous first" holds for Nous: a copilot's question, since queue item 32 (28/10 09:03 WIB: five cards the
 * operator dismissed within 11 s) a Mail Copilot NEEDS_USER card, and since 2/11 (operator 10:16 WIB «κλεισε οτι μπορεις να κανεις εσυ --
 * και αφησε μονο οτι πραγματικα θες απο εμας!!»: ~32 Needs you cards, about 15 his) every copilot's NEEDS_USER and every agent's needs-you:
 * Nous does it, hands it to an agent, closes it, or puts it on its own card for the operator. Sign-in, CAPTCHA and handoff kinds are never
 * held (other sources); Nous's own cards are not either.
 */
export const isNousFirstCard = (notification: { source: NotificationSource; kind: string; dedupeKey: string | null }) =>
  isCopilotQuestion(notification) || (COPILOT_QUESTION_SOURCES.includes(notification.source) && notification.kind === "NEEDS_USER")
  || (notification.source === "AGENT" && notification.kind === "NEEDS_YOU")
  || (NOUS_FIRST_REVIEWS.has(notification.source) && notification.kind === "REVIEW_REQUESTED");
/** The sources whose cards may be held for Nous (isNousFirstCard): the copilots and the agents' needs-you. */
export const NOUS_FIRST_SOURCES: readonly NotificationSource[] = [...COPILOT_QUESTION_SOURCES, "AGENT"];

/**
 * 2/11 (operator: two Mail Copilot cards for the same Google Cloud billing account): a needs-you card about what an open one of the same
 * source, kind and pane is about refreshes that one. The same mail thread or page, a shared account-like id or host, or most of the
 * shorter text's words in the other. Copilot questions and reviews are never merged (each is its own item).
 */
export const NEEDS_YOU_TOPIC_KINDS = /^(?:NEEDS_USER|NEEDS_YOU)$/;
// Mail providers' hosts name no topic (nearly every mail matches one).
// format: url
const TOPIC_HOST_SKIP = /^(?:gmail|googlemail|google|outlook|hotmail|live|yahoo|icloud|proton|protonmail)\.[a-z.]+$/;
function topicOf(card: { kind: string; title: string; body: string; payload?: Record<string, unknown> }) {
  const asked = (card.payload?.ask as { question?: unknown } | undefined)?.question;
  // 4/12 (a Streamo recruiter card overwrote a Skroutz order card): the "Checked first" lines every Mail Copilot card shares name no topic.
  const body = card.body.split(NEEDS_YOU_CHECKED_HEADER)[0]!;
  // 12/12: a stored card's title may be its brief's subject; its topic is still read from the title its producer raised (payload.raisedTitle).
  const title = typeof card.payload?.raisedTitle === "string" ? card.payload.raisedTitle : card.title;
  const text = `${title}\n${body}`.slice(0, 2_000);
  const ids = (text.match(/\b(?=[A-Za-z0-9-]*\d)(?=[A-Za-z0-9-]*[A-Za-z])[A-Za-z0-9][A-Za-z0-9-]{7,}\b|\b\d{9,}\b/g) ?? []).map((id) => id.toLowerCase());
  // 12/12 (plan clipboard:wPbwNNNHg2q7 stage 5): a copilot's NEEDS_USER card carries its details as body; a host counts only when its question
  // names it (stable's 276 such cards: 9 hosts in the details folded 243 pairs of unrelated mails, one host 175 of them).
  const named = card.kind === "NEEDS_USER" && typeof asked === "string" && asked.trim() ? `${title}\n${asked}`.slice(0, 2_000) : text;
  const hosts = (named.toLowerCase().match(/\b(?:[a-z0-9-]+\.)+[a-z]{2,24}\b/g) ?? []).filter((host) => !TOPIC_HOST_SKIP.test(host.replace(/^www\./, "")));
  // The body's words (a copilot's card titles are all "<Copilot> needs you (<pane>)"), the title's when there is no body.
  const words = new Set(((body || title).slice(0, 2_000).toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []));
  return { keys: new Set([...ids, ...hosts]), words };
}
export function sameNeedsYouTopic(left: { source: NotificationSource; kind: string; paneId: string | null; title: string; body: string; link?: { target?: string | null }; payload?: Record<string, unknown> },
  right: typeof left): boolean {
  if (left.source !== right.source || left.kind !== right.kind || left.paneId !== right.paneId || !NEEDS_YOU_TOPIC_KINDS.test(left.kind)) return false;
  const target = left.link?.target;
  // format: id-prefix
  if (target && target === right.link?.target && /^(?:thread|url):/.test(target)) return true;
  const [a, b] = [topicOf(left), topicOf(right)];
  if ([...a.keys].some((key) => b.keys.has(key))) return true;
  const [small, large] = a.words.size <= b.words.size ? [a.words, b.words] : [b.words, a.words];
  return small.size >= 4 && [...small].filter((word) => large.has(word)).length / small.size >= 0.6;
}
/** R24-2 (operator 1/11 11:50 WIB: «σου εχω ζητησει παρα πολλες φορές να κανεις εσυ τις αποδοχες»): these reviews are Nous's to approve first. */
const NOUS_FIRST_REVIEWS = new Set<NotificationSource>(["MARKETING_COPILOT", "FREELANCE_COPILOT"]);
/** The question's item id: the card's ask target, else the dedupe key's last `prefix:id` (job-apply:question:jobq:x → jobq:x). */
export function copilotQuestionItemId(notification: { dedupeKey: string | null; payload: Record<string, unknown> }): string | null {
  const answer = (notification.payload.ask as { answer?: { questionId?: unknown } } | undefined)?.answer;
  if (typeof answer?.questionId === "string") return answer.questionId;
  const parts = notification.dedupeKey?.split(":") ?? [];
  return parts.length >= 2 ? parts.slice(-2).join(":") : null;
}
/**
 * Operator 2/11 15:08 WIB («να μην φτανει σε εμενα το aprove και να το κανεις παντα ΕΣΥ ΑΠΟ ΤΗΝ ΣΤΙΓΜΉ ΠΟΥ ΕΙΝΣΑΙ ενεργοποιημενο!! αλλιως φυσικα να
 * ζηταει απο εμενα aprove»): the approvals "May send to third parties" covers: a Mail, Marketing, Freelance or Job review, a paused Mail campaign's
 * resume and a Marketing campaign proposal. Never a Mail campaign review (operator 12/12 «θελω εγω να εγκρινω τις καμπανιες»: he approves each one).
 * While Nous is on with that allowance, such a card is Nous's alone (`heldForNous.allowance`, no time limit): it reaches the operator only when
 * the allowance or Nous is turned off. Every surface reads this one predicate (the notification hold, the panes' "Nous reviewing").
 */
export const isNousApproval = (notification: { source: NotificationSource; kind: string; payload?: Record<string, unknown> }) =>
  // Nous 13/11 (mailrev:exampleRev33, Akamai credits): a review a rule memory says the operator reads first (`payload.operatorReads`) is theirs.
  !notification.payload?.operatorReads && ((notification.kind === "REVIEW_REQUESTED" && NOUS_APPROVAL_SOURCES.has(notification.source))
  // Operator 3/11 18:28 WIB («κανε το εσυ μην μου ερχονται τετοια Needs you!!!»): resuming a paused campaign is "May send"'s too.
  || (notification.source === "MAIL_COPILOT" && notification.kind === "CAMPAIGN_PAUSED")
  // Audit §4 item 1 (plan USQ6ktIIN_1D): a Marketing campaign proposal only opens a brief; each of its posts is still a review.
  || (notification.source === "MARKETING_COPILOT" && notification.kind === "CAMPAIGN_PROPOSED")
  // Operator 18/12 («γιατι μου ερχεται needs you για μια απλη αρχειοθετηση;;» → «Όλοι από τον Nous»): every Mail Copilot rule proposal is Nous's.
  || (notification.source === "MAIL_COPILOT" && notification.kind === "RULE_PROPOSED"));
const NOUS_APPROVAL_SOURCES = new Set<NotificationSource>(["MAIL_COPILOT", "MARKETING_COPILOT", "FREELANCE_COPILOT", "JOB_COPILOT"]);
/** The allowance a card is held for Nous under (`payload.heldForNous.allowance`, isNousApproval), or null for an hour's hold. */
export const heldUnderAllowance = (notification: { payload: Record<string, unknown> }): string | null => {
  const allowance = (notification.payload.heldForNous as { allowance?: unknown } | undefined)?.allowance;
  return typeof allowance === "string" ? allowance : null;
};
/**
 * Held for Nous until this time (`payload.heldForNous.until`), or for as long as the allowance it is held under is on: out of Needs you, the
 * banner, Telegram, push, the desktop pop-up and the pending counts (pane dots, rooms' "Needs attention").
 */
export function heldForNous(notification: { payload: Record<string, unknown> }, at = Date.now()): boolean {
  if (heldUnderAllowance(notification)) return true;
  // 12/12 (plan clipboard:wPbwNNNHg2q7 stage 4): a card whose asker owes the operator a reply waits on that asker, like a held one.
  if (needsYouBackState(notification, at)?.state === "WAITING") return true;
  const until = (notification.payload.heldForNous as { until?: unknown } | undefined)?.until;
  return typeof until === "string" && Date.parse(until) > at;
}
/** Operator 12/12 (stage 4): how long a card waits for its asker's reply to the operator's question back before it returns saying nobody replied. 30 minutes: an agent's turn ends inside it, and the operator is still on the subject. */
export const NEEDS_YOU_BACK_REPLY_MS = 30 * 60_000;
export const NEEDS_YOU_BACK_KINDS = ["UNCLEAR", "PROBLEM"] as const;
export type NeedsYouBackKind = typeof NEEDS_YOU_BACK_KINDS[number];
/** The button's own words when the operator types none. */
export const NEEDS_YOU_MORE_INFO = "I need more information";
/**
 * Operator 12/12 («αναφερω ξανα οτι αυτο δεν ειναι με ασαφηνεια και μετα ή δημιουργητε ξανα το Need you ή χανεταια τελιώς»): an answer that asks
 * back or reports a problem is kept on the card (`payload.back`), which stays open. `to` owes the reply (SPACE: nobody could, Space said so itself);
 * `added` is what the reply brought; `noReplyAt` is when the wait ran out (NEEDS_YOU_BACK_REPLY_MS).
 */
export const needsYouBackSchema = z.object({
  kind: z.enum(NEEDS_YOU_BACK_KINDS), text: z.string(), at: z.string(), form: z.string().optional(),
  to: z.object({ kind: z.enum(["AGENT", "NOUS", "SPACE"]), name: z.string() }),
  repliedAt: z.string().optional(), added: z.string().optional(), noReplyAt: z.string().optional()
});
export type NeedsYouBack = z.infer<typeof needsYouBackSchema>;
/** Every question back a card holds, oldest first; an entry that does not parse is left out. */
export const needsYouBack = (card: { payload: Record<string, unknown> }): NeedsYouBack[] => (Array.isArray(card.payload.back) ? card.payload.back : [])
  .flatMap((entry) => { const parsed = needsYouBackSchema.safeParse(entry); return parsed.success ? [parsed.data] : []; });
/** The asker still owes a reply to what the operator asked back: no raise of the same card has answered it yet (a late reply still lands on it). */
export const needsYouBackOwed = (card: { payload: Record<string, unknown> }): boolean => { const last = needsYouBack(card).at(-1); return Boolean(last && !last.repliedAt); };
/** Where a card's newest question back stands: WAITING on its asker (out of Needs you), REPLIED, or NO_REPLY once the wait ran out; null when it has none. */
export function needsYouBackState(card: { payload: Record<string, unknown> }, at = Date.now()): { entry: NeedsYouBack; state: "WAITING" | "REPLIED" | "NO_REPLY" } | null {
  const entry = needsYouBack(card).at(-1);
  if (!entry) return null;
  return { entry, state: entry.repliedAt ? "REPLIED" : entry.noReplyAt || !(Date.parse(entry.at) + NEEDS_YOU_BACK_REPLY_MS > at) ? "NO_REPLY" : "WAITING" };
}

/**
 * Operator 12/12 (plan clipboard:wPbwNNNHg2q7 stage 7): a card asked again carries what came before (`payload.history`, oldest first): EARLIER is a
 * closed card of the same subject (its key, a key it had folded in, or its mail/page) with its answer or why it closed; FOLDED is a question this
 * card replaced when a newer ask on its topic was folded into it. `by` is who answered or closed the earlier card (You, Nous, Space, its source).
 */
export const needsYouHistorySchema = z.object({
  how: z.enum(["EARLIER", "FOLDED"]), id: z.string(), at: z.string(), question: z.string(), answer: z.string().optional(), by: z.string().optional(), reason: z.string().optional()
});
export type NeedsYouHistory = z.infer<typeof needsYouHistorySchema>;
export const needsYouHistory = (card: { payload: Record<string, unknown> }): NeedsYouHistory[] => (Array.isArray(card.payload.history) ? card.payload.history : [])
  .flatMap((entry) => { const parsed = needsYouHistorySchema.safeParse(entry); return parsed.success ? [parsed.data] : []; });

export const notificationSeveritySchema = z.enum(["INFO", "ATTENTION", "URGENT"]);
export type NotificationSeverity = z.infer<typeof notificationSeveritySchema>;
export const notificationStatusSchema = z.enum(["OPEN", "READ", "ACKED", "RESOLVED"]);
export type NotificationStatus = z.infer<typeof notificationStatusSchema>;

const isoDateTime = z.string().datetime({ offset: true });
export const notificationIdSchema = z.string().regex(/^notification:[A-Za-z0-9_-]{6,80}$/);

/** Where a click takes the operator: a room, a pane in it, a side surface, and a pane-specific target ("thread:<account>:<id>"). */
export const notificationLinkSchema = z.object({
  roomId: z.string().min(1).max(200).optional(),
  paneId: z.string().min(1).max(200).optional(),
  surface: z.string().min(1).max(60).optional(),
  target: z.string().min(1).max(500).optional()
}).strict();
export type NotificationLink = z.infer<typeof notificationLinkSchema>;
/**
 * Go to pane opens the item itself (operator 1/11 11:58 WIB «πρέπει πάντα να βλέπω ακριβώς την σελίδα ή το εμαιλ»): a needs-you producer
 * names it as the link's target, which the pane opens on Go now.
 */
// format: id-prefix
export const needsYouTargetSchema = z.string().trim().max(500).regex(/^(?:browser|activity|setup|[a-z][a-z-]*:\S+)$/, "a target such as thread:<account>:<threadId> or url:https://…")
  .describe("What Go to pane opens in the pane: thread:<gmail account>:<threadId> (a Mail Copilot thread), url:https://… (that page in a browser pane: its open tab, else a new tab), "
    + "tab:<tabId> (a browser pane's tab), browser (a copilot's browser), or a copilot item: question:<id>, review:<id>, post:<id>, lead:<id>, request:<id>, campaign:<id>.");

/**
 * The mail a card is about (operator 12/11 23:19 WIB: the mail's preview inside the card, Go now opening that mail): the Mail review its target
 * or decision names, else one its items or words name (mailrev:…), and its thread target. Go opens `review:<id>` (the review and its thread) or the thread.
 */
export function needsYouMail(record: { body: string; payload: Record<string, unknown>; link?: { target?: string | null } | null }): { reviewId: string | null; account: string | null; threadId: string | null; target: string } | null {
  const target = record.link?.target ?? "";
  const thread = /^thread:([^:]+):(.+)$/.exec(target);
  const answer = (record.payload.ask as { answer?: { kind?: string; copilot?: string; item?: string; itemId?: string } } | undefined)?.answer;
  const items = Array.isArray(record.payload.items) ? record.payload.items as Array<{ ref?: unknown; text?: unknown }> : [];
  // shortcut: a card naming several reviews opens the first, until a card carries one review per item.
  const reviewId = /^review:(mailrev:[A-Za-z0-9_-]{6,80})$/.exec(target)?.[1]
    ?? (answer?.kind === "COPILOT_DECISION" && answer.copilot === "MAIL" && answer.item === "REVIEW" && /^mailrev:[A-Za-z0-9_-]{6,80}$/.test(answer.itemId ?? "") ? answer.itemId : undefined)
    ?? /\bmailrev:[A-Za-z0-9_-]{6,80}/.exec([...items.map((item) => `${String(item.ref ?? "")} ${String(item.text ?? "")}`), record.body].join("\n"))?.[0];
  if (!reviewId && !thread) return null;
  return { reviewId: reviewId ?? null, account: thread?.[1] ?? null, threadId: thread?.[2] ?? null, target: reviewId ? `review:${reviewId}` : target };
}

export const spaceNotificationSchema = z.object({
  id: notificationIdSchema,
  ownerUserId: z.string().min(1).max(200),
  roomId: z.string().min(1).max(200).nullable(),
  paneId: z.string().min(1).max(200).nullable(),
  source: notificationSourceSchema,
  /** Free kind inside the source ("MAIL_RECEIVED", "HANDOFF_REQUESTED", …). */
  kind: z.string().min(1).max(60),
  severity: notificationSeveritySchema,
  // Technical: a card's title and body (Telegram, push and the desktop pop-up take them); the whole text stays on the payload or link.
  title: z.string().min(1).max(200),
  body: z.string().max(2000),
  link: notificationLinkSchema,
  /** One open notification per key; raising the same key again refreshes it instead of adding another. */
  dedupeKey: z.string().max(200).nullable(),
  status: notificationStatusSchema,
  payload: z.record(z.string(), z.unknown()),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  readAt: isoDateTime.nullable(),
  ackedAt: isoDateTime.nullable(),
  resolvedAt: isoDateTime.nullable()
}).strict();
export type SpaceNotification = z.infer<typeof spaceNotificationSchema>;

/**
 * Needs you as questions (operator request 2026-10-27, plan clipboard:5AQvaoSR-IZa): the ONE question a needs-you record asks, its
 * options (the recommended one marked) and where the operator's answer goes, kept in payload.ask. PANE: the pane's next prompt;
 * COPILOT_QUESTION: the copilot's own answer path; COPILOT_DECISION: approve or decline its review or rule; NOUS: Nous's message;
 * MAIL_FIX: an option acknowledges, words hand the mail to Mail Copilot's Send to AI; ACK: acknowledged only.
 */
export const needsYouAnswerKindSchema = z.enum(["PANE", "COPILOT_QUESTION", "COPILOT_DECISION", "NOUS", "MAIL_FIX", "ACK"]);
/** What answering an ask may set off (Nous Pro security review P1-2): a phone answers a NONE ask with act, any other with its signed decide. */
export const needsYouRiskSchema = z.enum(["NONE", "EXTERNAL", "DESTRUCTIVE", "RELEASE", "PAYMENT"]);
export type NeedsYouRisk = z.infer<typeof needsYouRiskSchema>;
/** Operator 30/11 (nous_msg:81dbd065 «κουτάκια με τις ερωτήσεις… βάρος ηλικία»): one box per value a typed ask needs. */
export const needsYouFieldSchema = z.object({ label: z.string().trim().min(1).max(80), type: z.enum(["text", "number", "date"]) }).strict();
export type NeedsYouField = z.infer<typeof needsYouFieldSchema>;
/** The boxes' answer as one text, {label: value} JSON (the filled boxes only), so every answer path (card, Inbox, phone) sends the same. */
export const needsYouFieldsAnswer = (fields: readonly NeedsYouField[], values: readonly string[]): string =>
  JSON.stringify(Object.fromEntries(fields.flatMap((field, index) => values[index]?.trim() ? [[field.label, values[index]!.trim()]] : [])));
/** Operator 7/12 (nous_msg:ed029df6 «αν χρειάζεται τα προσωπικά μου στοιχεία ή της εταιρείας»): whose data an item needs; the card shows it as "Data needed". */
export const needsYouDataOwnerSchema = z.enum(["PERSONAL", "COMPANY", "BOTH", "NONE"]);
export const needsYouDataFields = {
  about: z.string().trim().min(10).max(200).optional(),
  dataOwner: needsYouDataOwnerSchema.optional(),
  /** COMPANY or BOTH: which company (CONTOSO/ExampleStore, OLL4, SpaceApp, EXAMPLECO, example.invalid); with BOTH, also which part is whose. */
  company: z.string().trim().min(2).max(120).optional()
};
/** An item asking for a value, a document, a bank, a payment, KYC/ID or a phone/SMS step: it must say whose data (dataOwner). */
const DATA_ASK = /\b(?:bank|iban|swift|payout|payments?|pay|credit card|debit card|invoice|billing|kyc|identity|passport|id card|tax id|vat|document|upload|sms|phone)\b|τράπεζ|πληρωμ|πληρώ|ταυτότητ|ταυτοποίησ|έγγραφ|τηλέφων|ΑΦΜ/iu;
const DATA_OWNER_LABELS: Record<string, string> = { PERSONAL: "Personal (yours)", COMPANY: "Company", BOTH: "Personal and company", NONE: "None (a click or a code)" };
/** A card's "What it is" and "Data needed" from its brief, its items or its ask; null when not stated (NousNeedsYou.tsx holds its own, Warm-protected, copy). */
export function needsYouFacts(item: { payload: Record<string, unknown> }): { about: string | null; data: string | null; company: string | null } {
  const items = (Array.isArray(item.payload.items) ? item.payload.items : [item.payload.ask]) as Array<{ dataOwner?: unknown; company?: unknown } | null | undefined>;
  const text = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : null;
  const owned = items.find((entry) => DATA_OWNER_LABELS[text(entry?.dataOwner) ?? ""]);
  return { about: briefSubject(item.payload) || null, data: owned ? DATA_OWNER_LABELS[text(owned.dataOwner)!]! : null, company: owned ? text(owned.company) : null };
}
export const needsYouAsksData = (item: { text?: string; question?: string; answerKind?: string }) =>
  item.answerKind === "text" || DATA_ASK.test(`${item.text ?? ""}\n${item.question ?? ""}`);
export const needsYouAskSchema = z.object({
  question: z.string().trim().min(1).max(300),
  ...needsYouDataFields,
  risk: needsYouRiskSchema.optional(),
  options: z.array(z.string().trim().min(1).max(80)).max(6).optional(),
  recommended: z.string().trim().min(1).max(80).optional(),
  /** The options the operator does on the card's page: picking one also opens it (nous_msg:4eed6a40); any other answer stays on the card. */
  onPage: z.array(z.string().trim().min(1).max(80)).max(6).optional(),
  /** R27-3: the answer is a one-time code (2FA, OTP): typed into the pane only, never kept on the record, in the ledger or with Nous. */
  code: z.literal(true).optional(),
  /**
   * Operator 4/11 18:42 WIB («δεν μου δινει θεση να γραφω το τηλεφωνο»: a card asked for a phone number and offered only Done / There is a
   * problem): the answer is a value the operator types (a phone, a name, an amount); the card leads with a text field and Send.
   */
  answerKind: z.literal("text").optional(),
  /** With answerKind "text": one box per value; the answer is `needsYouFieldsAnswer`. Without it the card keeps its one text field. */
  fields: z.array(needsYouFieldSchema).min(1).optional(),
  /** Operator 7/12 (needs-you audit, hirelo1 link expiring the same day showed as ATTENTION): when the ask runs out; under 12 h it reads URGENT. */
  deadline: isoDateTime.optional(),
  answer: z.object({
    kind: needsYouAnswerKindSchema,
    copilot: z.string().min(1).max(40).optional(),
    questionId: z.string().min(1).max(200).optional(),
    item: z.enum(["REVIEW", "RULE", "CAMPAIGN", "LEAD"]).optional(),
    itemId: z.string().min(1).max(200).optional(),
    account: z.string().min(1).max(320).optional(),
    threadId: z.string().min(1).max(200).optional()
  }).strict()
}).strict().refine((ask) => !ask.recommended || (ask.options ?? []).includes(ask.recommended), { message: "recommended must be one of the options", path: ["recommended"] })
  .refine((ask) => !ask.fields || ask.answerKind === "text", { message: "fields need answerKind \"text\"", path: ["fields"] });
export type NeedsYouAsk = z.infer<typeof needsYouAskSchema>;

/** An ask from a producer's own words, clipped to the schema's bounds (at most 6 options; a recommendation that is not an option is dropped). */
export function makeNeedsYouAsk(question: string, answer: NeedsYouAsk["answer"], options: readonly string[] = [], recommended?: string | null): NeedsYouAsk {
  const clip = (text: string, max: number) => { const value = text.replace(/\s+/g, " ").trim(); return value.length > max ? `${value.slice(0, max - 1)}…` : value; };
  const line = question.replace(/\s+/g, " ").trim();
  const picks = [...new Set(options.map((option) => clip(option, 80)).filter(Boolean))].slice(0, 6);
  const best = recommended ? clip(recommended, 80) : "";
  return { question: cutAtBoundary(line, NEEDS_YOU_QUESTION_MAX) || "What should happen next?", ...(picks.length ? { options: picks } : {}), ...(best && picks.includes(best) ? { recommended: best } : {}), answer };
}

/**
 * The ask's risk: its producer's own, else by where the answer goes. An acknowledgement, a word to Nous, a pane's prompt and a copilot's
 * question are NONE (a phone's answer to the last two goes to Nous, never typed, and Nous keeps its phone rule); a Security or Monitoring
 * decision changes a host (DESTRUCTIVE); every other decision or fix sends or changes something for the operator (EXTERNAL).
 */
export function needsYouAskRisk(notification: Pick<SpaceNotification, "source" | "title" | "body" | "payload">): NeedsYouRisk {
  const ask = needsYouAsk(notification);
  if (ask.risk) return ask.risk;
  if (["ACK", "NOUS", "PANE", "COPILOT_QUESTION"].includes(ask.answer.kind)) return "NONE";
  return ask.answer.kind === "COPILOT_DECISION" && (notification.source === "SECURITY_COPILOT" || notification.source === "MONITORING_COPILOT") ? "DESTRUCTIVE" : "EXTERNAL";
}

// Operator 7/12 (needs-you audit): a dismissal is never the predicted answer (Mail flags about refunds recommended "Ignore it"), and "Do it yourself"
// is not offered where only the operator can act: an approval, or their own identity, voice or sign-in (KYC, AI-twin voice, passkey cards).
const DISMISSAL = /^(?:ignore it|not relevant)$/i;
const OPERATOR_ONLY = /\b(?:kyc|identity|passkey|voice|interview|selfie|sms)\b|(?<!\p{L})(?:ταυτότητ|φων[ήη]|συνέντευξ)/iu;
export const NEEDS_YOU_DO_IT_YOURSELF = "Do it yourself";
export function honestNeedsYouAsk(ask: NeedsYouAsk, text: string): NeedsYouAsk {
  const ownOnly = (ask.options ?? []).includes("Approve") || OPERATOR_ONLY.test(`${ask.question}\n${text}`);
  const options = ownOnly ? ask.options?.filter((option) => option !== NEEDS_YOU_DO_IT_YOURSELF) : ask.options;
  const { recommended: _recommended, options: _options, ...rest } = ask;
  return { ...rest, ...(options?.length ? { options } : {}),
    ...(ask.recommended && !DISMISSAL.test(ask.recommended) && options?.includes(ask.recommended) ? { recommended: ask.recommended } : {}) };
}

/** A record's ask: its payload.ask, or (older records and producers without one) the body's first line, answered through Nous. */
export function needsYouAsk(notification: Pick<SpaceNotification, "title" | "body" | "payload">): NeedsYouAsk {
  const parsed = needsYouAskSchema.safeParse(notification.payload.ask);
  if (parsed.success) return honestNeedsYouAsk(parsed.data, `${notification.title}\n${notification.body}`);
  const first = notification.body.split("\n").map((line) => line.trim()).find(Boolean) ?? notification.title;
  return { question: first.length > 300 ? `${first.slice(0, 299)}…` : first, answer: { kind: "NOUS" } };
}
/** Why Space recommends a card's option, beside the English line it writes in the card's text: the web shows that line in the operator's language. */
const recommendedBySchema = z.union([z.object({ option: z.string(), answers: z.number() }).strict(),
  z.object({ option: z.string(), id: z.string(), title: z.string() }).strict()]);
export type RecommendedBy = z.infer<typeof recommendedBySchema>;
export const recommendedByOf = (payload: SpaceNotification["payload"]): RecommendedBy[] => z.array(recommendedBySchema).safeParse(payload.recommendedBy).data ?? [];
export const RECOMMENDED_BY_ANSWERS = 'Recommended "{option}" by your last {answers} answers.';
export const RECOMMENDED_BY_RULE = 'Recommended "{option}" by your rule [{id}] "{title}".';
export const recommendedByLine = (by: RecommendedBy): string => "id" in by ? `Recommended "${by.option}" by your rule [${by.id}] "${by.title}".`
  : `Recommended "${by.option}" by your last ${by.answers} answers.`;
/** Operator 20/12: the question the low-cost model wrote for the card (`payload.written`, apps/api notifications/needs-you-writer.ts), else the producer's. */
export function needsYouQuestion(notification: Pick<SpaceNotification, "title" | "body" | "payload">): string {
  const written = (notification.payload.written as { question?: unknown } | undefined)?.question;
  return typeof written === "string" && written.trim() ? written : needsYouAsk(notification).question;
}

/**
 * Operator 12/12 (plan clipboard:wPbwNNNHg2q7 stage 2: the question, where it comes from and what it is about, all clear): what a needs-you card is about,
 * `payload.brief`, filled by the server at raise (apps/api notifications/needs-you-brief.ts). `subject` is the matter, never the question; `origin`
 * who asks (names kept as written then, so they outlive the pane) and what set it off; `why` why the operator and not Nous; `effects` what each
 * option of the ask sets off, in the options' order; `gaps` what nothing stated (NEEDS_YOU_BRIEF_GAPS) or could not be read.
 */
// Technical: a brief's line is one sentence the card shows whole (300, the ask's question bound); a name is a title's 200; a ref a target's 500; a gap is a code.
export const NEEDS_YOU_BRIEF_LINE_MAX = 300;
export const NEEDS_YOU_BRIEF_NAME_MAX = 200;
export const NEEDS_YOU_BRIEF_REF_MAX = 500;
export const NEEDS_YOU_BRIEF_GAP_MAX = 60;
export const needsYouTriggerSchema = z.object({ kind: z.enum(["MAIL", "PLAN", "REQUEST", "PAGE", "TASK"]), label: z.string().trim().min(1).max(NEEDS_YOU_BRIEF_LINE_MAX),
  ref: z.string().max(NEEDS_YOU_BRIEF_REF_MAX) }).strict();
export type NeedsYouTrigger = z.infer<typeof needsYouTriggerSchema>;
export const needsYouBriefSchema = z.object({
  subject: z.string().trim().max(NEEDS_YOU_BRIEF_LINE_MAX),
  origin: z.object({ source: notificationSourceSchema, room: z.string().trim().min(1).max(NEEDS_YOU_BRIEF_NAME_MAX).optional(), pane: z.string().trim().min(1).max(NEEDS_YOU_BRIEF_NAME_MAX).optional(),
    agent: z.string().trim().min(1).max(NEEDS_YOU_BRIEF_NAME_MAX).optional(), triggers: z.array(needsYouTriggerSchema) }).strict(),
  why: z.string().trim().max(NEEDS_YOU_BRIEF_LINE_MAX),
  effects: z.array(z.string().trim().max(NEEDS_YOU_BRIEF_LINE_MAX)).optional(),
  gaps: z.array(z.string().min(1).max(NEEDS_YOU_BRIEF_GAP_MAX))
}).strict();
export type NeedsYouBrief = z.infer<typeof needsYouBriefSchema>;
/** What a brief may lack. The first six are read from the card itself (needsYouBriefGaps); a LOOKUP_ gap is something the card names that the server could not read. */
export const NEEDS_YOU_BRIEF_GAPS = ["SUBJECT", "SUBJECT_IS_QUESTION", "WHY", "ORIGIN", "FIXED_QUESTION", "EFFECTS"] as const;
/**
 * The questions Space writes itself, the same words on every card of their kind (audit 7-12/12: 54 browser phrases, 11 "Start now?"): such a
 * card needs its subject beside the question. Guard: apps/api/tests/needs-you-brief.test.ts holds the producers' phrases against this list.
 */
export const needsYouFixedQuestion = (question: string): boolean =>
  question === NEEDS_YOU_START_NOW || question === "What should happen next?" || needsYouHandoffOf(question) !== null;
/** A browser handoff's own words per kind: the whole phrase without a site (`here`), or what the site follows (`on`). */
const NEEDS_YOU_HANDOFFS = {
  LOGIN: { here: "Sign in in the pane's browser", on: "Sign in to" },
  MFA: { here: "Enter the sign-in code in the pane's browser", on: "Enter the sign-in code on" },
  CAPTCHA: { here: "Solve the check in the pane's browser", on: "Solve the check on" },
  OTHER: { here: "The browser needs you", on: "Take over the browser on" }
} as const;
export type NeedsYouHandoffKind = keyof typeof NEEDS_YOU_HANDOFFS;
export const needsYouHandoffPhrase = (kind: NeedsYouHandoffKind, site: string | null): string =>
  site ? `${NEEDS_YOU_HANDOFFS[kind].on} ${site}` : NEEDS_YOU_HANDOFFS[kind].here;
/** The kind, site and account of a question that is only such a phrase, else null. */
export function needsYouHandoffOf(question: string): { kind: NeedsYouHandoffKind; site: string | null; account: string | null } | null {
  const account = /\s\(([^()\s]+)\)$/.exec(question)?.[1] ?? null;
  const phrase = account ? question.slice(0, -(account.length + 3)) : question;
  const last = phrase.slice(phrase.lastIndexOf(" ") + 1);
  for (const kind of Object.keys(NEEDS_YOU_HANDOFFS) as NeedsYouHandoffKind[]) for (const site of [null, last]) {
    if (phrase === needsYouHandoffPhrase(kind, site)) return { kind, site, account };
  }
  return null;
}
/** A title that names only who asks («Andy needs you», «Mail Copilot needs you (Mail 1)», «Cody has a question for you»): raise stores the subject instead. */
export const NEEDS_YOU_GENERIC_TITLE = /\b(?:needs you|has a question(?: for you)?)(?:\s*\([^()]*\))?\s*$/i;
const briefLine = (value: unknown, max = NEEDS_YOU_BRIEF_LINE_MAX) => {
  const line = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};
const storedBrief = (payload: Record<string, unknown>) => { const parsed = needsYouBriefSchema.safeParse(payload.brief); return parsed.success ? parsed.data : null; };
/** A card's subject: its brief's; for a card made before briefs, what its items or ask say it is, or its plan's wait (payload.what). */
function briefSubject(payload: Record<string, unknown>): string {
  const items = (Array.isArray(payload.items) ? payload.items : []) as Array<{ about?: unknown } | null | undefined>;
  return storedBrief(payload)?.subject || [...items.map((entry) => entry?.about), (payload.ask as { about?: unknown } | undefined)?.about, payload.what].map((value) => briefLine(value)).find(Boolean) || "";
}
type BriefCard = Pick<SpaceNotification, "source" | "title" | "body" | "payload">;
const sameWords = (left: string, right: string) => left.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() === right.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
function briefGaps(brief: NeedsYouBrief, card: BriefCard): string[] {
  const ask = needsYouAsk(card);
  // Its own options: the producer's, not the ones the reader falls back to.
  const own = (card.payload.ask as { options?: unknown } | undefined)?.options;
  const found: Array<(typeof NEEDS_YOU_BRIEF_GAPS)[number] | false> = [!brief.subject && "SUBJECT", Boolean(brief.subject) && sameWords(brief.subject, ask.question) && "SUBJECT_IS_QUESTION",
    !brief.why && "WHY", !brief.origin.room && !brief.origin.pane && !brief.origin.agent && !brief.origin.triggers.length && "ORIGIN",
    needsYouFixedQuestion(ask.question) && "FIXED_QUESTION",
    Array.isArray(own) && own.length > 0 && brief.effects?.length !== own.length && "EFFECTS"];
  const known = new Set<string>(NEEDS_YOU_BRIEF_GAPS);
  return [...found.filter((gap): gap is (typeof NEEDS_YOU_BRIEF_GAPS)[number] => Boolean(gap)), ...brief.gaps.filter((gap) => !known.has(gap))];
}
/** A record's brief for every reader: its payload.brief, or (cards made before 12/12) what the card itself says, with its gaps. */
export function needsYouBrief(card: BriefCard): NeedsYouBrief {
  const stored = storedBrief(card.payload);
  if (stored) return stored;
  const old: NeedsYouBrief = { subject: briefSubject(card.payload), origin: { source: card.source, triggers: [] }, why: briefLine(card.payload.why), gaps: [] };
  return { ...old, gaps: briefGaps(old, card) };
}
/** What the card's brief lacks, read from the card as it is now, and whatever its builder could not read (its other stored gaps). */
export const needsYouBriefGaps = (card: BriefCard): string[] => briefGaps(needsYouBrief(card), card);
/**
 * Operator 12/12 (plan clipboard:wPbwNNNHg2q7 stage 6): no card is written without what it is about and why it needs the operator. These gaps
 * refuse an author at its entry point and hold a card that arrives anyway for Nous to complete; the other gaps never stop a card.
 */
export const NEEDS_YOU_BLOCKING_GAPS: readonly string[] = ["SUBJECT", "SUBJECT_IS_QUESTION", "WHY"];
// Technical: `about` keeps the ask's own bound (needsYouDataFields); a why or an effect is one brief line; 12 effects is the widest option list any ask tool takes.
export const needsYouStatedFields = {
  about: needsYouDataFields.about,
  why: z.string().trim().min(10).max(NEEDS_YOU_BRIEF_LINE_MAX).optional(),
  effects: z.array(z.string().trim().min(3).max(NEEDS_YOU_BRIEF_LINE_MAX)).min(1).max(12).optional()
};
/** Φ1.6: what only the operator's hands can do, declared by the asker (labels: apps/api/src/nous/operator-hands.ts; the MCP tools' copy: scripts/lib/stated-ask.mjs). */
export const OPERATOR_HANDS = ["SIGN_IN", "CODE", "CAPTCHA", "PAIRING", "VAULT", "PAYMENT", "IDENTITY", "DEVICE_APPROVAL", "SIGNATURE", "CALL_PRINT", "HARDWARE", "ROOT_HOST", "PERSONAL_DATA", "OPERATOR_ORDER"] as const;
export type OperatorHands = typeof OPERATOR_HANDS[number];
export const operatorHandsSchema = z.enum(OPERATOR_HANDS);
/** Φ6 (24): what a card asks and what its `checked` lines prove, declared by the asker, so no check reads its words (the MCP tools' copy: scripts/lib/stated-ask.mjs). */
export const NEEDS_YOU_ASKS = ["ACT", "QUESTION", "SEND_DRAFT", "APP_VERSION", "FORM_CLICKS", "STEPS", "SCHEDULE", "READINESS", "DONE_CHECK", "NEWS"] as const;
export type NeedsYouAsks = typeof NEEDS_YOU_ASKS[number];
export const NEEDS_YOU_EVIDENCE = ["VAULT", "MAIL", "MEMORY", "PORTAL", "FORM_FILLED", "SOLVER_FAILED", "SITE_BLOCKED", "VPN_TRIED", "AT_COMPUTER", "CHANGED", "FLOW_PASSES"] as const;
export type NeedsYouEvidence = typeof NEEDS_YOU_EVIDENCE[number];
export const needsYouTypedFields = {
  asks: z.enum(NEEDS_YOU_ASKS).optional().describe("What this asks of the operator: ACT (the one act only they can do), QUESTION (a choice or a value), SEND_DRAFT (send or approve a drafted mail, message or post), "
    + "APP_VERSION (which app version they run). No card is raised for FORM_CLICKS (only ticks and a button on a form), STEPS (a list of steps), SCHEDULE (when they are free), READINESS (whether they are ready, or whether or when they will do it), "
    + "DONE_CHECK (whether they did it) or NEWS (status, FYI, words for an agent). Space reads this, not the words."),
  evidence: z.array(z.enum(NEEDS_YOU_EVIDENCE)).max(NEEDS_YOU_EVIDENCE.length).optional().describe("What the `checked` lines prove; Space reads this, not the lines: VAULT, MAIL, MEMORY (searched there for what is asked), PORTAL (tried the site that issues the document), "
    + "FORM_FILLED (every field is filled, only the bot check is left), SOLVER_FAILED (the solver's loop is finished and could not pass), SITE_BLOCKED (the site blocks this server), VPN_TRIED (every CLI VPN route was tried), "
    + "AT_COMPUTER (the operator is at a computer now), CHANGED (what is different since their last answer), FLOW_PASSES (the flow that failed passes now).")
};
/** A copilot's ask says what it is about and why it needs the operator (stage 6, task 3), required at its route when a card comes of it, and the hands it needs, if any. */
export const needsYouAboutWhy = { about: needsYouStatedFields.about, why: needsYouStatedFields.why, hands: operatorHandsSchema.optional() };
export interface NeedsYouStated { about?: string | undefined; why?: string | undefined; effects?: readonly string[] | undefined; hands?: OperatorHands | undefined }
/** The same check before a card exists: what an author's ask lacks, of the blocking gaps and one effect per option it gives. */
export function needsYouEntryGaps(source: NotificationSource, ask: { question: string; options?: readonly string[] | undefined }, stated: NeedsYouStated): string[] {
  const brief: NeedsYouBrief = { subject: briefLine(stated.about), origin: { source, triggers: [] }, why: briefLine(stated.why), ...(stated.effects ? { effects: [...stated.effects] } : {}), gaps: [] };
  const question = briefLine(ask.question) || "?";
  return briefGaps(brief, { source, title: question, body: "", payload: { ask: { question, ...(ask.options?.length ? { options: [...ask.options] } : {}), answer: { kind: "NOUS" } } } })
    .filter((gap) => NEEDS_YOU_BLOCKING_GAPS.includes(gap) || gap === "EFFECTS");
}
/** What holds a card that arrived: its blocking gaps as they stand after the builder's mechanical filling. */
export const needsYouBlockingGaps = (card: BriefCard): string[] => needsYouBriefGaps(card).filter((gap) => NEEDS_YOU_BLOCKING_GAPS.includes(gap));

/**
 * Operator 2/11 13:15 WIB («το go to pane παει στο cli … πρεπει να με πηγαινει στο broswer στην σελιδα που ειναι συμπληρωμενα τα παντα»): a card a
 * CLI pane raised about a page names the browser pane holding it; Go now and Go to pane open that pane at that tab, never the CLI. The link
 * keeps the asking pane (dedupe, answers, Needs you).
 */
export const needsYouBrowserPageSchema = z.object({ roomId: z.string().min(1).max(200), paneId: z.string().min(1).max(200), target: needsYouTargetSchema.optional() });
export type NeedsYouBrowserPage = z.infer<typeof needsYouBrowserPageSchema>;
export function needsYouBrowserPage(notification: Pick<SpaceNotification, "payload">): NeedsYouBrowserPage | null {
  const parsed = needsYouBrowserPageSchema.safeParse(notification.payload?.browserPage);
  return parsed.success ? parsed.data : null;
}

// Panes whose own screen is where the operator's hands work happens (a browser, a copilot's browser, a VM).
const HANDS_PANE_MODES = new Set(["BROWSER", "YOUTUBE", "JOB_APPLY", "MARKETING_COPILOT", "FREELANCE_COPILOT", "VNC"]);
/**
 * Operator 3/11 19:25 WIB («δεν πρεπει να γινεται focus και αλλαγη οθονης στο χειριστη χωρις εγω να το εχω επιλεξει να παω»; a phone-only update
 * card on Cleo/Iris opened a browser): whether Space holds what a needs-you card asks for, so Go has somewhere to take the operator. A card
 * with a target or a browser page does, a copilot's or a browser's own card does, a card on a browser or VM pane does; an agent's or Nous's
 * card on any other pane with no target (steps on a phone, at a desk) does not: it is answered from the card, and offers no Go. The pane's
 * mode is the caller's, else the one the server stamped when it raised the card (`payload.paneMode`); a card with neither keeps its Go.
 */
/** Operator 8/12 (a closed pane's cards lost their pane): the pane a card's link names, else the one its carried asks came from (`payload.carried`), so Go reopens it. */
export const needsYouLinkedPane = (notification: { link?: { paneId?: string | null } | null; payload?: Record<string, unknown> }): string | null => {
  const carried = Array.isArray(notification.payload?.carried) ? (notification.payload.carried[0] as { paneId?: unknown } | undefined)?.paneId : undefined;
  return notification.link?.paneId ?? (typeof carried === "string" ? carried : null);
};
export function needsYouHasPlace(notification: Pick<SpaceNotification, "source" | "link" | "payload"> & { paneId?: string | null }, paneMode?: string | null): boolean {
  if (notification.link?.target || needsYouBrowserPage(notification)) return true;
  if (notification.source !== "NOUS" && notification.source !== "AGENT") return true;
  // Operator 13/11 nous_msg:0fa7d370: a card on no pane, surface or plan offered "Go to pane", and its click only reopened Needs you.
  if (!notification.paneId && !needsYouLinkedPane(notification) && !notification.link?.surface && typeof notification.payload?.planId !== "string") return false;
  const mode = paneMode ?? (typeof notification.payload?.paneMode === "string" ? notification.payload.paneMode : null);
  return mode === null || HANDS_PANE_MODES.has(mode);
}
/**
 * What a card with nowhere to go offers in place of its default Go now / Failed / Need links/steps (operator 3/11 19:30 WIB «αυτο επρεπε απλα να
 * μου ερχεται με needs you και να δινω feedback οτι το εκανα και ολα καλα»): sent as his words, they reach Nous (or the asking pane) and close it.
 */
export const NEEDS_YOU_DONE_ANSWERS = ["Done, all good", "There is a problem"] as const;
/** The options a hands card adds for a failure (pane-notices), in English and Greek. */
export const NEEDS_YOU_HANDS_EXTRAS = { en: ["Failed", "Need links/steps"], el: ["Απέτυχε", "Χρειάζομαι link/βήματα"] } as const;
/** Stage 4: the preset options that report a problem; the card keeps open with them. Typed words never are one (Φ1.3): the card's button sends `back`. */
export const NEEDS_YOU_PROBLEM_OPTIONS: readonly string[] = [NEEDS_YOU_DONE_ANSWERS[1], ...NEEDS_YOU_HANDS_EXTRAS.en, ...NEEDS_YOU_HANDS_EXTRAS.el];
/**
 * Operator 20/11 18:24 WIB (nous_msg:e519138e): a card closes with one tap «Completed», sent as "Done, all good" (its option when it lists it, else
 * as his words), unless it asks for a code, a review or a typed value; null then. The Needs you card and the Notifications dock row both use it.
 */
export function needsYouCompletedAnswer(notification: Pick<SpaceNotification, "title" | "body" | "payload">): { optionId: NeedsYouOptionId } | { text: string } | null {
  const ask = needsYouAsk(notification);
  if (ask.answer.kind === "COPILOT_DECISION" || ask.code || ask.answerKind === "text") return null;
  // Φ1.3: the option goes by its id, as every card button.
  const handled = needsYouOptionId(ask, "I handled it"), done = needsYouOptionId(ask, NEEDS_YOU_DONE_ANSWERS[0]);
  // A Mail Copilot flag takes words as a job for the copilot (pane-board-routes MAIL_FIX), so Completed is its own «I handled it».
  if (ask.answer.kind === "MAIL_FIX") return handled ? { optionId: handled } : null;
  return done ? { optionId: done } : { text: NEEDS_YOU_DONE_ANSWERS[0] };
}

/** The header the web folds "What Nous checked" on (Nous's cards, pane-notices.ts); a translation keeps it as it is. */
export const NEEDS_YOU_CHECKED_HEADER = "\n\nChecked first:\n";
/**
 * Operator 1/11 23:09 WIB «needs you να ειναι στην γλώσσα που εχω ορισει»: a needs-you card's texts in the order the server translates them
 * (title, body before the checked block, the checked block, question, options, their effects, then the brief's subject and why); `from` names exactly that text.
 */
export function needsYouCardTexts(record: Pick<SpaceNotification, "title" | "body" | "payload">): { texts: string[]; from: string } {
  const ask = needsYouAsk(record);
  const split = record.body.lastIndexOf(NEEDS_YOU_CHECKED_HEADER);
  // Stage 3 (plan clipboard:wPbwNNNHg2q7): the face's Subject and Why you, last so every earlier text keeps its place.
  // Stage 6: one effect per option, right after the options; a card without them (every card until 12/12) keeps the texts it had, so no translator bump.
  const effects = storedBrief(record.payload)?.effects ?? [];
  const texts = [record.title, split < 0 ? record.body : record.body.slice(0, split), split < 0 ? "" : record.body.slice(split + NEEDS_YOU_CHECKED_HEADER.length),
    needsYouQuestion(record), ...(ask.options ?? []), ...(effects.length === ask.options?.length ? effects : []), briefSubject(record.payload), storedBrief(record.payload)?.why ?? briefLine(record.payload.why)];
  return { texts, from: JSON.stringify(texts) };
}
/** `payload.translated`: the card in the operator's language; the record's own text is the original. */
/** `version`: the translator that made it (none: before 1/11 21:00 UTC); the server makes an older one again once. `subject`/`why`: the brief's (version 4 on). `reasons`: earlier cards' close reasons by history entry id (version 6 on). */
export interface NeedsYouTranslation { language: UiLanguage; from: string; title: string; body: string; question: string; options: string[]; effects?: string[]; subject?: string; why?: string; reasons?: Record<string, string>; version?: number }
/** The card's translation into `language`, only while it is the translation of the card's current text (or, before version 4, of its texts without the brief's two). */
export function needsYouTranslation(record: Pick<SpaceNotification, "title" | "body" | "payload">, language: UiLanguage): NeedsYouTranslation | null {
  const translated = record.payload.translated as Partial<NeedsYouTranslation> | undefined;
  const { texts, from } = needsYouCardTexts(record);
  return translated?.language === language && (translated.from === from || translated.from === JSON.stringify(texts.slice(0, -2))) && typeof translated.title === "string"
    && typeof translated.body === "string" && typeof translated.question === "string" && Array.isArray(translated.options) ? translated as NeedsYouTranslation : null;
}
/**
 * `payload.mailTranslated` (operator 21/11 nous_msg:e9b4df3e): the mail a card names (needsYouMail), translated once when the card is raised if it
 * reads in neither Greek nor English; `original` is the mail it was made from. Without `subject`/`text` the mail needed no translation.
 */
/**
 * "Show everything" on a needs-you card (GET /api/notifications/:id/dossier, plan clipboard:wPbwNNNHg2q7 stage 3): built when read, nothing
 * stored. A section whose source is missing or failed has no entries and says why (`empty`); THREAD, EARLIER and REPORTS_SINCE come a page at a
 * time and `cursor` asks for their next page.
 */
export const NEEDS_YOU_DOSSIER_SECTIONS = ["CARD", "REPORT", "CHECKED", "RECALL", "WHAT_WHY", "PLAN", "MAIL", "THREAD", "EARLIER", "REPORTS_SINCE", "LINKS"] as const;
export type NeedsYouDossierKey = (typeof NEEDS_YOU_DOSSIER_SECTIONS)[number];
/** `label`: one of Space's English labels (the web translates it); `text` is markdown, whole; `translated` the kept translation of it. */
export interface NeedsYouDossierEntry { at?: string; label?: string; text: string; translated?: string }
export interface NeedsYouDossierSection { key: NeedsYouDossierKey; entries: NeedsYouDossierEntry[]; empty?: string }
export interface NeedsYouDossier { id: string; sections: NeedsYouDossierSection[]; cursor: string | null }
export interface NeedsYouMailTranslation { language: UiLanguage; original: { subject: string; text: string; at: string | null }; subject?: string; text?: string }
/** The mail's translation into `language`, only while the card shows the mail it was made from (same subject and time). */
export function needsYouMailTranslation(record: Pick<SpaceNotification, "payload">, language: UiLanguage, mail: { subject: string; at: string | null }): { subject: string; text: string } | null {
  const stored = record.payload.mailTranslated as Partial<NeedsYouMailTranslation> | undefined;
  return stored?.language === language && stored.original?.subject === mail.subject && (stored.original.at ?? null) === mail.at
    && typeof stored.subject === "string" && typeof stored.text === "string" ? { subject: stored.subject, text: stored.text } : null;
}

/**
 * Goal 7365014c-d: what "Always answer like this" stores for a needs-you card, or null when it may not: no recommended option (or only
 * the first option raise defaulted to), or a
 * handoff, sign-in, CAPTCHA or other hands item. The kind holds the source, the record kind, the question's shape (numbers as #), the
 * options and the recommended option itself, so a later card with the same question but another recommendation is never answered for them.
 */
export function needsYouAnswerKind(record: Pick<SpaceNotification, "source" | "kind" | "title" | "body" | "payload">): { key: string; label: string } | null {
  const ask = needsYouAsk(record);
  // R37-2: "Go now" is the operator going to the pane; no standing answer can go for them. Nor on a "Start now?" page (its "Check again" too).
  // Space's plan card (`derived`) is never answered for him (30/11, plan clipboard:_PGpeausc0_y): only he says a wait is done or handed on.
  if (!ask.recommended || record.payload.recommendedDefault || record.payload.derived === true || ask.recommended === NEEDS_YOU_GO_NOW || ask.question === NEEDS_YOU_START_NOW || NEEDS_YOU_COMPLETION_OPTION.test(ask.recommended) || record.source === "BROWSER_HANDOFF" || /SIGN_IN|LOGIN|CAPTCHA|HANDOFF|NEEDS_USER|NEEDS_HANDS/i.test(record.kind)) return null;
  // R15-2: a copilot review recommends only when vouched (R12-4), so its kind is the rail and the decision, never the review's own words.
  if (ask.answer.kind === "COPILOT_DECISION" && ask.answer.item === "REVIEW") {
    return { key: `needs-you:${record.source}:REVIEW:${ask.recommended}`, label: `answer "${ask.recommended}" on every vouched ${NOTIFICATION_SOURCE_LABELS[record.source]} review` };
  }
  const shape = ask.question.toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").trim();
  return { key: `needs-you:${record.source}:${record.kind}:${shape}:${(ask.options ?? []).join("|")}:${ask.recommended}`.slice(0, 2_000),
    label: `answer "${ask.recommended}" when ${record.source.toLowerCase().replace(/_/g, " ")} asks "${ask.question.slice(0, 160)}"` };
}

/** Operator 14/12 («ο Nous να μαθαίνει από το approve μου»): the operator's acceptance rate of a review kind, kept on each waiting card of it (`payload.approvalRate`). */
export interface NeedsYouApprovalRate { approved: number; answers: number; percent: number; threshold: number }
/** The kind a copilot review's acceptance rate is learned over: its copilot and, for one a rule made the operator's (`operatorReads`), that rule and its mailbox. */
export function needsYouReviewKind(record: Pick<SpaceNotification, "source" | "title" | "body" | "payload">): string | null {
  const ask = needsYouAsk(record);
  if (ask.answer.kind !== "COPILOT_DECISION" || ask.answer.item !== "REVIEW" || !ask.options?.includes("Approve")) return null;
  const reads = record.payload.operatorReads;
  const from = (record.payload.review as { from?: unknown } | undefined)?.from;
  return `${record.source}:REVIEW${typeof reads === "string" ? `:${reads}:${typeof from === "string" ? from.toLowerCase() : ""}` : ""}`;
}
/** An answer that took the review as it is: Approve with at most three words (a longer note asks for a redraft, R20-9). */
export function needsYouApproved(answer: string): boolean {
  const [option, ...note] = answer.split(": ");
  return option === "Approve" && note.join(": ").split(/\s+/).filter(Boolean).length <= 3;
}
/** The rate kept on a card, or null. */
export function needsYouApprovalRate(record: Pick<SpaceNotification, "payload">): NeedsYouApprovalRate | null {
  const rate = record.payload.approvalRate as Partial<NeedsYouApprovalRate> | undefined;
  return rate && [rate.approved, rate.answers, rate.percent, rate.threshold].every((value) => typeof value === "number") ? rate as NeedsYouApprovalRate : null;
}

/** The fixed words a trigger's label starts with (needs-you-brief.ts), in the operator's language. */
const SET_OFF_WORDS: Partial<Record<UiLanguage, Array<[from: string, to: string]>>> = { el: [["Asked by ", "Ρώτησε: "], ['Card "', 'Κάρτα "']] };
/** What set a card off as its From line says it: never again its own subject or the agent already named beside it (audit 22/12: "Jack · … · Asked by Jack"). */
export const needsYouSetOff = ({ subject, origin }: NeedsYouBrief, language: UiLanguage = "en"): string[] => [...new Set(origin.triggers
  .map(({ label }) => subject && label.startsWith(subject) ? label.slice(subject.length).replace(/^[\s,:]+/, "") : label))]
  .filter((label) => label && label !== `Asked by ${origin.agent}`)
  .map((label) => {
    const word = SET_OFF_WORDS[language]?.find(([from]) => label.startsWith(from));
    return word ? word[1] + label.slice(word[0].length) : label;
  });

/** R27-2: the answer a Nous hands card recommends: the operator goes to the pane now, to the page it names (the card stays for the visit). */
export const NEEDS_YOU_GO_NOW = "Go now";
/** Goal 7365014c (Nous 13/11): an agent's hands card for a page, with no options of its own, asks whether to start now, never "when". */
export const NEEDS_YOU_LATER_TODAY = "Later today";
export const NEEDS_YOU_START_NOW = "Start now?";
/** 2026-11-25 REVIEW (ledger 24/11 «ελενξε το ξανα»): a "Start now?" page no live surface proves unstarted may be done already: recheck it. */
export const NEEDS_YOU_CHECK_AGAIN = "Check again";
/** Space's own words on those cards in the operator's language, as Nous asked them; the card translator never rewords them. */
export const NEEDS_YOU_FIXED_WORDS: Partial<Record<UiLanguage, Record<string, string>>> = {
  el: { [NEEDS_YOU_GO_NOW]: "Πάμε τώρα", [NEEDS_YOU_LATER_TODAY]: "Αργότερα σήμερα", [NEEDS_YOU_START_NOW]: "Ξεκινάς τώρα;", [NEEDS_YOU_CHECK_AGAIN]: "Έλεγξέ το ξανά",
    // 22/12: the options Space writes itself, as the web's buttons say them (ui-language-el.ts); the model wrote «Αγνόρέήστο», «Εγκρίθηκε».
    Approve: "Έγκριση", Decline: "Απόρριψη", "I handled it": "Το χειρίστηκα", "Ignore it": "Αγνόησέ το", Failed: "Απέτυχε", "Need links/steps": "Χρειάζομαι συνδέσμους/βήματα",
    Done: "Έγινε", "Do it yourself": "Κάν' το εσύ", [NEEDS_YOU_DONE_ANSWERS[0]]: "Το έκανα, όλα καλά", [NEEDS_YOU_DONE_ANSWERS[1]]: "Υπάρχει πρόβλημα", Yes: "Ναι", No: "Όχι",
    // Stage 8: Space's own whole-text phrases (the ones with a site or a name in them go to the model whole: apps/api browser-handoff.ts, mail-copilot/notify.ts).
    "What should happen next?": "Τι να γίνει στη συνέχεια;", "The browser needs you": "Ο browser σε χρειάζεται",
    "Sign in in the pane's browser": "Συνδέσου στον browser του pane", "Enter the sign-in code in the pane's browser": "Βάλε τον κωδικό σύνδεσης στον browser του pane",
    "Solve the check in the pane's browser": "Λύσε τον έλεγχο στον browser του pane" }
};

/** The end of an agent's needs-you question past 300 characters (the card's question); its whole ask is in the card's body. */
export const NEEDS_YOU_QUESTION_MORE = " … (the whole ask is under Details)";
// Technical: a card's title is one line of 200 characters, its question 300 (the schemas below); a longer text is cut at a boundary, its source keeps the rest.
export const NEEDS_YOU_TITLE_MAX = 200;
export const NEEDS_YOU_QUESTION_MAX = 300;
/** Stage 8 (12/12, audit: 34 titles cut inside a word): `text` whole within `max` characters, else up to the last sentence end (past 40 % of `max`) or word end of what fits with `more` after it. */
export function cutAtBoundary(text: string, max: number, more = "…"): string {
  if (text.length <= max) return text;
  const head = text.slice(0, Math.max(0, max - more.length));
  const floor = max * 0.4;
  const end = Math.max(head.lastIndexOf(". "), head.lastIndexOf("? "), head.lastIndexOf("; "));
  const space = head.lastIndexOf(" ");
  return `${end > floor ? head.slice(0, end + 1) : space > floor ? head.slice(0, space) : head}${more}`;
}

/** R23-3 (operator «Θέλω να τα δω όλα αυτά»: icon and video options asked by id): the artifact ids a needs-you text names, each once, in order. */
export const artifactIdsIn = (text: string): string[] => [...new Set(text.match(/\bartifact:[A-Za-z0-9_-]{6,120}/g) ?? [])];

/**
 * R16-3 (operator rule 29/10 16:25 WIB, three «Now, one by one» answers in a day): an ask whose options are about WHEN to hand something
 * over (now against later, tomorrow, a batch); its «now» option, which Space answers with by day.
 */
export function needsYouTimingNow(record: Pick<SpaceNotification, "title" | "body" | "payload">): string | null {
  const options = needsYouAsk(record).options ?? [];
  const now = options.find((option) => /^\s*(?:right )?(?:now|τώρα)(?![a-z])/i.test(option));
  return now && options.some((option) => option !== now && /\b(?:later|tomorrow|batch|together)\b|all at once|αύριο|αργότερα|μετά|μαζί/i.test(option)) ? now : null;
}

/** Φ1.3: a card's option by id, `o<n>` the ask's n-th option (an ask lists up to 6); the label is only shown. */
export const NEEDS_YOU_OPTION_IDS = ["o0", "o1", "o2", "o3", "o4", "o5"] as const;
export const needsYouOptionIdSchema = z.enum(NEEDS_YOU_OPTION_IDS);
export type NeedsYouOptionId = z.infer<typeof needsYouOptionIdSchema>;
export const needsYouOptionId = (ask: Pick<NeedsYouAsk, "options">, option: string): NeedsYouOptionId | null => NEEDS_YOU_OPTION_IDS[(ask.options ?? []).indexOf(option)] ?? null;
export const needsYouOptionById = (ask: Pick<NeedsYouAsk, "options">, id: NeedsYouOptionId): string | null => ask.options?.[NEEDS_YOU_OPTION_IDS.indexOf(id)] ?? null;

/** The operator's answer to a needs-you record (POST /api/notifications/:id/answer): one of its options (by id; a label from Space's own code), words, or both. */
export const notificationAnswerInputSchema = z.object({
  optionId: needsYouOptionIdSchema.optional(),
  option: z.string().trim().min(1).max(80).optional(),
  text: z.string().trim().min(1).max(2000).optional(),
  /** "Always answer like this": with the recommended option, the next card of this kind is answered with it (needsYouAnswerKind). */
  always: z.boolean().optional(),
  /** Stage 4 (12/12): the card's "I need more information" (UNCLEAR) or a problem report; the card stays open and its asker owes a reply on it. */
  back: z.enum(NEEDS_YOU_BACK_KINDS).optional()
}).strict().refine((input) => input.optionId || input.option || input.text, { message: "Pick an option or write an answer." });
export type NotificationAnswerInput = z.infer<typeof notificationAnswerInputSchema>;
export const notificationAnswerResultSchema = z.object({ routed: needsYouAnswerKindSchema, display: z.string(), notification: spaceNotificationSchema.nullable() }).strict();
export type NotificationAnswerResult = z.infer<typeof notificationAnswerResultSchema>;

/** Technical: a card's body holds 2,000 characters (the stored column, Telegram and push); a longer text keeps its start and says the
 *  rest is in its source (the pane, copilot or record the card opens), so no producer cuts silently (plan clipboard:xCBrZwhCTzmC step 4). */
export const NOTIFICATION_BODY_MORE = "\n… (more in its source: open this card)";
const wholeOrMarkedBody = (value: unknown) => typeof value === "string" && value.length > 2000
  ? `${value.slice(0, 2000 - NOTIFICATION_BODY_MORE.length)}${NOTIFICATION_BODY_MORE}` : value ?? "";
/** Technical: a card's title is one line of 200 characters; a longer one ends with "…" (its body and source carry the rest). */
const lineOrMarkedTitle = (value: unknown) => typeof value === "string" ? cutAtBoundary(value.trim(), NEEDS_YOU_TITLE_MAX) : value;
export const notificationRaiseInputSchema = z.object({
  ownerUserId: z.string().min(1).max(200),
  roomId: z.string().min(1).max(200).nullable().default(null),
  paneId: z.string().min(1).max(200).nullable().default(null),
  source: notificationSourceSchema,
  kind: z.string().min(1).max(60),
  severity: notificationSeveritySchema.default("INFO"),
  title: z.preprocess(lineOrMarkedTitle, z.string().trim().min(1).max(NEEDS_YOU_TITLE_MAX)),
  body: z.preprocess(wholeOrMarkedBody, z.string().max(2000)),
  link: notificationLinkSchema.default({}),
  dedupeKey: z.string().max(200).nullable().default(null),
  payload: z.record(z.string(), z.unknown()).default({}),
  /** Producer override for Telegram (a pane setting); null follows the user's channel settings. */
  telegram: z.boolean().nullable().default(null)
}).strict();
export type NotificationRaiseInput = z.infer<typeof notificationRaiseInputSchema>;

/** What the shared event stream carries: ids only, never title or body, because an ADMIN or OPERATOR receives everyone's events. */
export const notificationStreamPayloadSchema = z.object({
  notificationId: notificationIdSchema,
  ownerUserId: z.string().min(1).max(200),
  source: notificationSourceSchema,
  kind: z.string().min(1).max(60),
  severity: notificationSeveritySchema,
  status: notificationStatusSchema,
  roomId: z.string().min(1).max(200).nullable(),
  paneId: z.string().min(1).max(200).nullable()
}).strict();
export type NotificationStreamPayload = z.infer<typeof notificationStreamPayloadSchema>;

export const notificationsPendingSchema = z.object({
  total: z.number().int().min(0),
  bySource: z.record(z.string(), z.number().int().min(0)),
  byRoom: z.record(z.string(), z.number().int().min(0)),
  byPane: z.record(z.string(), z.number().int().min(0)),
  latest: z.array(spaceNotificationSchema).max(50)
}).strict();
export type NotificationsPending = z.infer<typeof notificationsPendingSchema>;

/** A completed operator request, written by Nous and acknowledged in the Done tab. */
export const requestDonePayloadSchema = z.object({
  request: z.string().trim().min(1).max(300),
  summary: z.string().trim().min(1).max(600),
  planId: z.string().max(160).regex(/^clipboard:[A-Za-z0-9_-]+$/).optional(),
  tickets: z.array(z.string().regex(/^q-\d{8}-\d{6}-[0-9a-f]{4}$/)).optional(),
  where: z.enum(["stable", "dev", "no code"]),
  /** What Nous checked on the surface the operator uses and what it showed (31/10: "done" claimed three times without it). */
  verified: z.string().trim().min(10).max(300).optional()
}).strict();
export type RequestDonePayload = z.infer<typeof requestDonePayloadSchema>;

/**
 * Nous › Updates (operator 4/11 15:04 WIB, R73): what the operator must know, newest first: a program approved or rejected (written by the
 * programs registry itself) and other developments Nous posts with space_operator_update. The card shows title and body; `report` (the full
 * report, in the operator's agent language) and `links` open only when he selects the entry.
 */
export const OPERATOR_UPDATE_KIND = "OPERATOR_UPDATE";
export const operatorUpdateLinkSchema = z.object({
  label: z.string().trim().min(1).max(200),
  url: z.string().trim().url().max(2_000).refine((value) => /^https?:\/\//i.test(value), "Only http(s) links")
});
export const operatorUpdatePayloadSchema = z.object({
  report: z.string().trim().min(1).max(20_000),
  links: z.array(operatorUpdateLinkSchema).max(50).default([]),
  programId: z.string().min(1).max(200).optional(),
  /** The request (nous_msg:…) and plan (clipboard:…) the update is about: it joins that request's Thread in the Inbox. */
  requestId: z.string().min(1).max(200).optional(),
  planId: z.string().min(1).max(200).optional()
});
export type OperatorUpdatePayload = z.infer<typeof operatorUpdatePayloadSchema>;

export const notificationListQuerySchema = z.object({
  /** NEEDS_YOU: the needs-you requests still waiting (open or read, not resolved or acknowledged) on panes that are still open. */
  /** WAITING: open or read (not resolved or acknowledged), any kind: what still waits, read whole instead of "the newest 200 of every status". */
  status: z.enum(["OPEN", "ALL", "NEEDS_YOU", "WAITING"]).default("ALL"),
  source: notificationSourceSchema.optional(),
  excludeSource: notificationSourceSchema.optional(),
  kind: z.string().min(1).max(60).optional(),
  dedupeKey: z.string().min(1).max(200).optional(),
  paneId: z.string().min(1).max(200).optional(),
  /** Only the ones raised on a pane / above INFO: the pane board reads its 20 of 7,440 waiting records with both (stable 14/11). */
  onPane: z.boolean().optional(),
  aboveInfo: z.boolean().optional(),
  /** Only the ones whose payload holds a value under this key (heldForNous, mergedKeys, heldUntil): readers that keep only those read every
   *  waiting record for them, 7,445 records in 38 pages to find none held for Nous (stable 14/11). */
  payloadHas: z.string().min(1).max(60).optional(),
  limit: z.number().int().min(1).max(200).default(50),
  before: isoDateTime.optional(),
  since: isoDateTime.optional(),
  /** Only records changed (created or updated) at or after this time: the web's list between its full reads (CHECK3 18/12). */
  updatedSince: isoDateTime.optional()
}).strict();
export type NotificationListQuery = z.infer<typeof notificationListQuerySchema>;

/** The user's channel settings; a source may turn its own delivery down further. */
export const notificationChannelOverridesSchema = z.object({
  inApp: z.boolean().optional(),
  desktop: z.boolean().optional(),
  telegram: z.boolean().optional(),
  push: z.boolean().optional()
}).strict();
const clockTimeSchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM (24 hours).");
export const quietHoursSchema = z.object({ enabled: z.boolean().default(true), start: clockTimeSchema.default("23:00"), end: clockTimeSchema.default("09:00") }).strict();
export type QuietHours = z.infer<typeof quietHoursSchema>;
export const defaultQuietHours: QuietHours = { enabled: true, start: "23:00", end: "09:00" };
/** Appointment reminders (operator 2/11 15:22 WIB, 30 min added 17/11 nous_msg:e58363a2): minutes before every appointment; one in quiet hours goes just before they start. */
export const DEFAULT_APPOINTMENT_REMINDER_MINUTES = [1440, 180, 60, 30];
export const appointmentRemindersSchema = z.object({
  enabled: z.boolean().default(true),
  leadMinutes: z.array(z.number().int().min(1).max(60 * 24 * 30)).default(DEFAULT_APPOINTMENT_REMINDER_MINUTES)
}).strict();
export type AppointmentReminders = z.infer<typeof appointmentRemindersSchema>;
/** A hand request: only the operator's hands can do it (a handoff, sign-in, CAPTCHA, needs-you, or Nous's per-pane card). */
export const isHandRequest = (source: NotificationSource, kind: string) => needsOperatorHands(source, kind) || (source === "NOUS" && kind === "NEEDS_HANDS");
export const notificationSettingsSchema = z.object({
  channels: z.object({
    /** Badges and the Notification Center. Off keeps the record but shows no badge. */
    inApp: z.boolean().default(true),
    toast: z.boolean().default(true),
    sound: z.boolean().default(true),
    /** Browser desktop notifications while Space is in the background (needs the browser's permission). */
    desktop: z.boolean().default(true),
    /** Telegram through the paired bot, for ATTENTION and URGENT notifications. */
    telegram: z.boolean().default(true),
    /** Push (FCM) to the user's registered Android devices, for ATTENTION and URGENT notifications, also with the app closed. */
    push: z.boolean().default(true)
  }).strict().default({ inApp: true, toast: true, sound: true, desktop: true, telegram: true, push: true }),
  perSource: z.partialRecord(notificationSourceSchema, notificationChannelOverridesSchema).default({}),
  /**
   * The operator's night (operator request 2026-10-20, plan clipboard:9XSwTPyxXP1W), in their working time zone: what needs their hands
   * (handoffs, sign-ins, CAPTCHAs, needs-you, Nous's cards) is recorded without alerts and comes as one morning batch. URGENT never waits.
   */
  quietHours: quietHoursSchema.default(defaultQuietHours),
  appointmentReminders: appointmentRemindersSchema.default({ enabled: true, leadMinutes: DEFAULT_APPOINTMENT_REMINDER_MINUTES })
}).strict();
export type NotificationSettings = z.infer<typeof notificationSettingsSchema>;
export const defaultNotificationSettings: NotificationSettings = notificationSettingsSchema.parse({});

export function resolveNotificationSettings(settings: NotificationSettings | null | undefined): NotificationSettings {
  return settings ? notificationSettingsSchema.parse(settings) : defaultNotificationSettings;
}

/** Whether one channel is on for a notification: the channel switch, then the source's own override. */
export function notificationChannelEnabled(settings: NotificationSettings, source: NotificationSource, channel: "inApp" | "desktop" | "telegram" | "push"): boolean {
  const override = settings.perSource[source]?.[channel];
  return override ?? settings.channels[channel];
}

/** An Android device of the user that receives Space notifications as FCM pushes (registered by the app's page). */
export const pushDeviceTokenSchema = z.string().regex(/^[A-Za-z0-9:_.-]{20,4096}$/);
/**
 * N2/R6 (operator 3/11): what reaches one phone. HANDS: what only the operator's hands can do and URGENT; NOUS (every device's default):
 * also what is not held for Nous and what Nous leaves to the operator; ALL: also the ATTENTION held for Nous. Quiet hours hold every level.
 */
export const pushLevelSchema = z.enum(["HANDS", "NOUS", "ALL"]);
export type PushLevel = z.infer<typeof pushLevelSchema>;
export const pushDeviceRegistrationSchema = z.object({
  token: pushDeviceTokenSchema,
  platform: z.literal("ANDROID").default("ANDROID"),
  appVersion: z.string().trim().min(1).max(40).nullable().default(null),
  // Left out (older apps, the web), the device keeps its level.
  level: pushLevelSchema.optional()
}).strict();
export type PushDeviceRegistration = z.infer<typeof pushDeviceRegistrationSchema>;
export const pushDeviceRemovalSchema = z.object({ token: pushDeviceTokenSchema }).strict();
/** A push device as the user's devices list shows it: never its token, only an id derived from it. */
export const pushDeviceIdSchema = z.string().regex(/^push_device:[0-9a-f]{24}$/);
export interface PushDevice { id: string; platform: "ANDROID"; appVersion: string | null; level: PushLevel; lastSeenAt: string; isCurrent: boolean }
