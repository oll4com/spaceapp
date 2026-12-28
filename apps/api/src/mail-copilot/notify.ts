import { cutAtBoundary, MAIL_FLAG_YES_NO, makeNeedsYouAsk, NEEDS_YOU_IGNORE, resolveMailCopilotPaneMetadata, type MailComposeInput, type MailCopilotEvent, type NeedsYouAsk, type Pane, type SpaceNotification } from "@space/contracts";
import type { NotificationService } from "../notifications/service.js";
import { readsAs } from "../nous/held-once-reads.js";
import { allNotifications } from "../nous/pane-notices.js";
import { foldTargetOf } from "../notifications/folded-cards.js";
import { raiseNeedsUserSplit } from "../notifications/needs-user-split.js";
import { firstSentence } from "../notifications/needs-you-brief.js";
import { statedPayload, withStated } from "../notifications/needs-you-gate.js";
import type { TextClassify } from "../text-classifier.js";

const NEEDS_YOU = new Set(["QUESTION", "REVIEW_REQUESTED", "NEEDS_USER", "RULE_PROPOSED"]);
const RESOLVES = new Set(["ANSWERED", "REVIEW_DECIDED", "RULE_DECIDED"]);
// Stage 7 (plan clipboard:wPbwNNNHg2q7): each close says why in a sentence.
const RESOLVED_BECAUSE: Record<string, string> = { ANSWERED: "Mail Copilot recorded an answer to this question.",
  REVIEW_DECIDED: "This review was decided in Mail Copilot.", RULE_DECIDED: "This proposed rule was decided in Mail Copilot." };
/** A rule learned (or retired) from the operator's own actions is news, not a request; so is a mail a FIX rule sent to the copilot, and what it fixed. */
const RULE_NEWS = new Set(["RULE_LEARNED", "RULE_RETIRED"]);
const FIX_NEWS = new Set(["FIX_REQUESTED", "FIXED"]);

/** The dedupe key of a Mail Copilot needs-you notification (a question, review or rule by its id, anything else by its event). */
export const mailCopilotNoticeKey = (key: string) => `mail-copilot:${key}`;

/**
 * One Updates entry for the same subject from the same sender on one day, refreshed by the newest (operator 4/12: Workable x6, Elastic x4).
 * shortcut: a UTC-day bucket, not a rolling 24 h, so mails either side of midnight make two entries; upgrade if that shows up.
 */
// The whole key is cut to the notification schema's 200: a long subject after account and sender failed the raise and lost the notice (7/12).
export const sameMailKey = (event: Pick<MailCopilotEvent, "accountEmail" | "messageId" | "id" | "createdAt">, sender: string | undefined, subject: string) => (sender
  ? `mail:${event.accountEmail}:${sender.toLowerCase()}:${event.createdAt.slice(0, 10)}:${subject.toLowerCase().replace(/\s+/g, " ").trim()}`
  : `mail:${event.accountEmail}:${event.messageId ?? event.id}`).slice(0, 200);

/**
 * Nous decision 8/12 (audit C21, operator 30/11 split rule kept): a no-ask report of a security alert or a failed payment gets its question card
 * (7 d before: 92 of 118 reports in a day said "nothing to do", among them a suspicious sign-in and Workspace/LinkedIn payment failures). Φ3 (11): the
 * copilot's typed `alert` decides, never the report's words; a copy of one already asked carries askedIn and no alert.
 */
export function mailMustAsk(alert: unknown): string | null {
  return alert === "SECURITY_ALERT" ? "Security alert on this account: was it you? If not, secure the account."
    : alert === "PAYMENT_FAILED" ? "A payment failed: update the payment method, or let the service lapse?" : null;
}

/** Whether a Mail Copilot event may raise or resolve a Space notification (checked before any lookup). */
export function mailCopilotEventNotifies(event: MailCopilotEvent): boolean {
  return NEEDS_YOU.has(event.type) || RESOLVES.has(event.type) || RULE_NEWS.has(event.type) || FIX_NEWS.has(event.type) || event.type === "MAIL_RECEIVED";
}

/** New mail (INFO), what the copilot waits on (ATTENTION), learned and retired rules (INFO) and their resolutions, by the pane's settings. */
export async function notifyMailCopilotEvent(event: MailCopilotEvent, input: { roomId: string; pane: Pane; owner: string;
  notifications: Pick<NotificationService, "raise" | "resolve"> & Partial<Pick<NotificationService, "list">>; classify?: TextClassify }): Promise<void> {
  const { roomId, pane, owner, notifications } = input;
  const settings = resolveMailCopilotPaneMetadata(pane.mailCopilotMetadata).settings;
  const key = String(event.payload.questionId ?? event.payload.reviewId ?? event.payload.ruleId ?? event.id);
  const telegram = settings.notifications.telegram ? true : null;
  if (RESOLVES.has(event.type)) {
    await notifications.resolve(owner, mailCopilotNoticeKey(key), RESOLVED_BECAUSE[event.type] ?? `Mail Copilot reported ${event.type.toLowerCase().replaceAll("_", " ")}`);
    if (notifications.list) await resolveAgentAsksNaming(owner, key, notifications as Pick<NotificationService, "list" | "resolve">);
    return;
  }
  if (event.type === "MAIL_RECEIVED") {
    // A mail an approved rule already archived or trashed on arrival, or a copy of our own send, is no news (plan 7CXNVWatGSsd C14, C15).
    if (!settings.notifications.newMail || !event.accountEmail || !event.threadId || event.payload.restored || event.payload.organizedBy || event.payload.ownCopy || event.payload.campaignMail) return;
    if (settings.notifications.mutedAccounts.some((email) => email.toLowerCase() === event.accountEmail!.toLowerCase())) return;
    const from = event.payload.from as { name?: string; address?: string } | undefined;
    const subject = typeof event.payload.subject === "string" && event.payload.subject ? event.payload.subject : "(no subject)";
    const snippet = typeof event.payload.snippet === "string" ? event.payload.snippet : "";
    await notifications.raise({ ownerUserId: owner, roomId, paneId: pane.id, source: "MAIL_COPILOT", kind: "MAIL_RECEIVED", severity: "INFO",
      title: `${from?.name || from?.address || "New mail"} · ${event.accountEmail}`, body: `${subject}${snippet ? ` — ${snippet}` : ""}`.slice(0, 2000),
      link: { roomId, paneId: pane.id, target: `thread:${event.accountEmail}:${event.threadId}` }, dedupeKey: sameMailKey(event, from?.address, subject),
      payload: { eventId: event.id }, telegram });
    return;
  }
  if (!settings.notifications.needsYou) return;
  // Operator rule 28/11: a job test or interview invite stays for the Job Copilot, with no Mail Copilot card; a Skroutz order is Nous's (5/12 nous_msg:9fcf6cc9).
  if (event.type === "NEEDS_USER" && (event.payload.forJobCopilot || event.payload.skroutzOrder)) return;
  const link = { roomId, paneId: pane.id, target: event.threadId && event.accountEmail ? `thread:${event.accountEmail}:${event.threadId}` : `event:${event.id}` };
  if (event.type === "NEEDS_USER") {
    const own = typeof event.payload.ask === "string" && event.payload.ask.trim() ? event.payload.ask.trim() : null;
    const question = own ?? mailMustAsk(event.payload.alert);
    // Space's own ask is one card per thread, like its report (C20): the copilot reports the same alert every round.
    const askKey = !own && question && event.accountEmail && event.threadId ? `must-ask:${event.accountEmail}:${event.threadId}` : key;
    // Words on the card hand the mail to the copilot (Send to AI), an option acknowledges.
    await raiseNeedsUserSplit((raised) => notifications.raise(withStated(raised, event)), { ownerUserId: owner, roomId, paneId: pane.id, source: "MAIL_COPILOT", link, paneTitle: pane.title, eventId: event.id,
      // Audit 8/12 (plan 7CXNVWatGSsd): 151 of 328 reports in 7 d repeated a thread already reported; one report card per thread, refreshed while unanswered.
      ...(event.accountEmail && event.threadId ? { reportKey: `mail-copilot:report:${event.accountEmail}:${event.threadId}`.slice(0, 200) } : {}),
      message: event.message, dedupeKey: mailCopilotNoticeKey(askKey), checked: mailChecked(event, pane), telegram: telegram === true,
      ask: question ? makeNeedsYouAsk(question, { kind: "MAIL_FIX", ...(event.accountEmail ? { account: event.accountEmail } : {}), ...(event.threadId ? { threadId: event.threadId } : {}) },
        await mailNeedsUserOptions(question, input.classify)) : null });
    return;
  }
  if (FIX_NEWS.has(event.type)) {
    // The operator's own click needs no notice; the copilot taking a mail on its own, and every fix, do.
    if (event.type === "FIX_REQUESTED" && event.payload.by !== "rule") return;
    await notifications.raise({ ownerUserId: owner, roomId, paneId: pane.id, source: "MAIL_COPILOT", kind: event.type, severity: "INFO",
      title: event.type === "FIXED" ? `Mail Copilot fixed a mail (${pane.title})` : `Mail Copilot took a mail to fix (${pane.title})`, body: event.message,
      link, dedupeKey: `mail-copilot:${event.type}:${event.id}`, payload: { eventId: event.id }, telegram });
    return;
  }
  if (RULE_NEWS.has(event.type)) {
    await notifications.raise({ ownerUserId: owner, roomId, paneId: pane.id, source: "MAIL_COPILOT", kind: event.type, severity: "INFO",
      title: `Mail Copilot ${event.type === "RULE_LEARNED" ? "learned a rule" : "retired a rule"} (${pane.title})`, body: event.message,
      link: { roomId, paneId: pane.id, target: `event:${event.id}` }, dedupeKey: `mail-copilot:${event.type}:${key}`, payload: { eventId: event.id }, telegram });
    return;
  }
  await notifications.raise(withStated({ ownerUserId: owner, roomId, paneId: pane.id, source: "MAIL_COPILOT", kind: event.type, severity: "ATTENTION",
    title: `Mail Copilot needs you (${pane.title})`, body: event.type === "REVIEW_REQUESTED" ? reviewBody(event.message) : event.message, link,
    dedupeKey: mailCopilotNoticeKey(key), payload: { eventId: event.id, asker: pane.title, ask: mailAsk(event), ...(event.payload.operatorReads ? { operatorReads: event.payload.operatorReads } : {}),
      ...(MAIL_DECISION_BRIEF[event.type] ? statedPayload("MAIL_COPILOT", MAIL_DECISION_BRIEF[event.type]!) : {}),
      ...(event.type === "REVIEW_REQUESTED" ? mailReview(event) : {}) }, telegram }, event));
}

/**
 * 15/12 review (34 send reviews and 6 rule proposals reached the operator without why or effects): these are never held for Nous, so the brief
 * gate never sees them; their why and their Approve | Decline effects are the same on every card, so the producer states them.
 */
const MAIL_DECISION_BRIEF: Partial<Record<string, { why: string; effects: string[] }>> = {
  REVIEW_REQUESTED: { why: "Mail Copilot sends a mail from your account only after you approve it.", effects: ["The mail is sent as written", "The mail is not sent"] },
  RULE_PROPOSED: { why: "Mail Copilot starts a new rule on your mail only after you approve it.", effects: ["The rule starts acting on your mail", "The rule is dropped"] }
};

export const ASK_KINDS = ["NEEDS_USER", "QUESTION", "REVIEW_REQUESTED"] as const;
const day = (iso: string) => `${iso.slice(0, 16).replace("T", " ")} UTC`;
const YES_NO_QUESTION = `The text is one question a mail assistant asks its operator. YES_NO: it asks one thing and a plain Yes or a plain No answers it, also when it adds what follows from a No or a Yes ("was it you? If not, secure the account"). OTHER: it asks what, which, who, when or how, it offers two or more ways to go ("reject it or ask for a free one?"), or it asks nothing.`;
/** A mail question's answers: Yes / No only when it asks yes or no (unread, it offers neither: the card takes words). */
export const mailNeedsUserOptions = async (question: string, classify?: TextClassify) =>
  [...(await readsAs("YES_NO", YES_NO_QUESTION, question, classify) ? MAIL_FLAG_YES_NO : []), "I handled it", NEEDS_YOU_IGNORE];
/** A re-asked mail's question: the event's own ask, else Space's must-ask, else one naming the sender and the subject (or the copilot's first sentence). */
export function reaskQuestion(event: Pick<MailCopilotEvent, "message" | "payload">, from: string | undefined, subject: string | undefined): string {
  const about = subject?.trim() || firstSentence(event.message).slice(0, 150);
  return typeof event.payload.ask === "string" && event.payload.ask.trim() ? event.payload.ask.trim() : mailMustAsk(event.payload.alert)
    ?? `What should happen with the mail ${from?.trim() ? `from ${from.trim()} ` : ""}about "${about}"?`;
}
/** Why a re-asked card came back: since when the mail waits and how the previous card on its thread ended. */
export function reaskWhy(since: string, previous: Pick<SpaceNotification, "payload" | "resolvedAt" | "updatedAt"> | undefined): string {
  const answer = previous?.payload.answer as { text?: unknown; at?: unknown; by?: unknown } | undefined;
  const reason = typeof previous?.payload.resolvedReason === "string" ? previous.payload.resolvedReason : null;
  const ended = !previous ? "No earlier card on it was found." : typeof answer?.text === "string"
    ? `The previous card was answered by ${typeof answer.by === "string" ? answer.by : "you"}${typeof answer.at === "string" ? ` on ${day(answer.at)}` : ""}: "${answer.text}", before this mail's newest message.`
    : `The previous card closed on ${day(previous.resolvedAt ?? previous.updatedAt)} without your answer${reason ? `: ${reason}` : " (no reason was recorded)"}.`;
  return `Asked again: this mail waits in the inbox since ${day(since)}. ${ended}`;
}

/**
 * Operator 12/12 («έχουν χαθεί πολλά need you»: 75 INBOX threads kept by NEEDS_USER, no waiting card): a thread still in the inbox whose latest
 * decision is NEEDS_USER gets its Needs you card again unless a card on it waits, the operator answered one, or it was re-asked since its newest mail.
 * Its question is the event's own ask, else one naming the mail (plan clipboard:wPbwNNNHg2q7 stage 5: one constant question for every mail);
 * its body says since when the mail waits and how the previous card ended.
 */
export async function reaskLostNeedsUser(kept: Array<{ event: MailCopilotEvent; receivedAt: string | null; from?: string; subject?: string }>, input: { roomId: string; pane: Pane; owner: string;
  notifications: Pick<NotificationService, "raise" | "list">; classify?: TextClassify }): Promise<number> {
  const { roomId, pane, owner, notifications } = input;
  if (!kept.length || !resolveMailCopilotPaneMetadata(pane.mailCopilotMetadata).settings.notifications.needsYou) return 0;
  const cards = (await Promise.all(ASK_KINDS.map((kind) => allNotifications(notifications.list, owner, { status: kind === "NEEDS_USER" ? "ALL" : "WAITING", source: "MAIL_COPILOT", kind }))))
    .flat().filter((card) => card.link?.target?.startsWith("thread:"));
  let raised = 0;
  for (const { event, receivedAt, from, subject } of kept) {
    if (!event.accountEmail || !event.threadId || event.payload.forJobCopilot || event.payload.skroutzOrder) continue;
    const target = `thread:${event.accountEmail}:${event.threadId}`;
    const since = receivedAt ?? event.createdAt;
    const answeredAt = (card: (typeof cards)[number]) => (card.payload.answer as { at?: unknown } | undefined)?.at;
    const closedSince = (card: (typeof cards)[number]) => String(card.resolvedAt ?? card.updatedAt) >= since;
    const settled = (on: string) => cards.some((card) => card.link?.target === on && (card.status === "OPEN" || card.status === "READ"
      || String(answeredAt(card) ?? "") >= since || (card.payload.reasked === true && card.createdAt >= since)
      // 21/12: a card closed as a duplicate since the newest mail rides on the card it repeats (folded-cards.ts), which asks it; never re-asked here.
      || (foldTargetOf(card.payload.resolvedReason, card.id) !== null && closedSince(card))
      // 21/12 (8af90c1c, 916f26c6: Nous closed them as duplicates, the next scan asked again): Nous closed it with a reason, so it was decided, not lost.
      || (card.status === "RESOLVED" && card.payload.resolvedBy === "nous" && closedSince(card))));
    // 21/12 (8b7c85b4): the copilot said the question is asked on another thread's card (askedIn), which decides this thread too.
    const askedIn = typeof event.payload.askedIn === "string" ? `thread:${event.accountEmail}:${event.payload.askedIn}` : null;
    if (settled(target) || (askedIn !== null && askedIn !== target && settled(askedIn))) continue;
    const question = reaskQuestion(event, from, subject);
    const why = reaskWhy(since, cards.filter((card) => card.link?.target === target).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]);
    await raiseNeedsUserSplit((card) => notifications.raise(withStated(card, event)), { ownerUserId: owner, roomId, paneId: pane.id, source: "MAIL_COPILOT", link: { roomId, paneId: pane.id, target },
      paneTitle: pane.title, eventId: event.id, reportKey: `mail-copilot:report:${event.accountEmail}:${event.threadId}`.slice(0, 200), message: `${event.message}\n\n${why}`,
      dedupeKey: mailCopilotNoticeKey(`reask:${event.accountEmail}:${event.threadId}`).slice(0, 200), checked: mailChecked(event, pane), telegram: false, payload: { reasked: true, ownTopic: true },
      ask: makeNeedsYouAsk(question, { kind: "MAIL_FIX", account: event.accountEmail, threadId: event.threadId }, await mailNeedsUserOptions(question, input.classify)) });
    raised += 1;
  }
  return raised;
}

/** What a review's Approve sends, on its card (operator 5/12 nous_msg:0b844c99): the Nous app reads notifications, not Mail Copilot events. */
function mailReview(event: MailCopilotEvent): { review?: Record<string, unknown> } {
  const draft = event.payload.draft as MailComposeInput | undefined;
  if (!draft?.text) return {};
  const files = Array.isArray(event.payload.attachments) ? event.payload.attachments as Array<{ filename?: unknown }> : [];
  return { review: { text: draft.text, from: typeof event.payload.from === "string" ? event.payload.from : draft.account, to: draft.to, cc: draft.cc ?? [], bcc: draft.bcc ?? [],
    subject: draft.subject, attachments: files.map((file) => String(file.filename ?? "")).filter(Boolean), inReplyTo: draft.inReplyToMessageId ?? null } };
}

/**
 * Operator 19/12 («δεν καταλαβαίνω τι αφορά»): the agent's summary was often a change note ("Replaces mailrev:…; X removed"), so the card asks
 * what Approve does, from the draft itself; the summary stays the card's body, without the bare review id.
 */
function reviewQuestion(event: MailCopilotEvent): { question?: string } {
  const draft = event.payload.draft as MailComposeInput | undefined;
  if (!draft?.to?.length) return {};
  return { question: mailReviewQuestion(draft.to, typeof event.payload.from === "string" ? event.payload.from : draft.account, Boolean(draft.inReplyToMessageId || draft.threadId), draft.cc?.length, draft.bcc?.length) };
}
/** What Approve does, in one line (also the rebuild's, needs-you-remake.ts). 22/12: seven Bcc customers were a mail "to" our own address, so hidden recipients are counted; the card lists them all. */
export const mailReviewQuestion = (to: readonly string[], from: string, reply: boolean, cc = 0, bcc = 0) => {
  const more = [cc && `${cc} in Cc`, bcc && `${bcc} in Bcc`].filter(Boolean).join(", ");
  return `Send ${reply ? "this reply" : "this new mail"} to ${cutAtBoundary(to.join(", "), 160)}${more ? ` (plus ${more})` : ""} from ${from}?`;
};
/** The card body of a review: its summary, another draft's id said in words (its `replaces` closes that draft; the id tells the operator nothing). */
export const reviewBody = (message: string) => message.replace(/\bmailrev:[\w-]+/g, "an earlier draft"); // format: id-prefix

// format: id-prefix
const ITEM_IDS = /\bmail(?:rev|q):[\w-]+/g;
/** Goal 7365014c (27/11 card 9f8d98b7: mailrev:exampleRev23 decided at 16:46, the agent's "approve it in Mail Copilot" card stayed open until the
 *  operator marked it Failed): an agent needs-you card that asks for this item and no other closes with it. */
async function resolveAgentAsksNaming(owner: string, key: string, notifications: Pick<NotificationService, "list" | "resolve">): Promise<void> {
  const cards = await allNotifications(notifications.list, owner, { status: "WAITING", source: "AGENT", kind: "NEEDS_YOU" });
  for (const card of cards) {
    if (!card.dedupeKey?.startsWith("agent:needs-you:")) continue;
    const ask = card.payload.ask as { question?: unknown } | undefined;
    const ids = new Set(`${card.title}\n${card.body}\n${typeof ask?.question === "string" ? ask.question : ""}`.match(ITEM_IDS) ?? []);
    if (ids.size === 1 && ids.has(key)) await notifications.resolve(owner, card.dedupeKey, `Mail Copilot ${key} was decided`);
  }
}

/** Goal ee5a573e: what the copilot read before it handed a mail to the operator (its card's "Checked first:", counted by the daily REVIEW). */
function mailChecked(event: MailCopilotEvent, pane: Pane): string[] {
  const memories = Array.isArray(event.payload.memoryIds) ? event.payload.memoryIds.length : 0;
  return [event.threadId ? `Thread: ${event.accountEmail ?? "the mailbox"} ${event.threadId}, read by ${pane.title}` : `Mailbox: ${event.accountEmail ?? "the account"}, read by ${pane.title}`,
    `Labels and rules: none of ${pane.title}'s rules settles this mail alone`,
    ...(memories ? [`Copilot memory: ${memories} entr${memories === 1 ? "y" : "ies"} used`] : [])];
}

/** Needs you as questions (plan clipboard:5AQvaoSR-IZa): what the card asks and where the operator's answer goes. */
function mailAsk(event: MailCopilotEvent): NeedsYouAsk {
  const decide = (item: "REVIEW" | "RULE", itemId: unknown) => makeNeedsYouAsk(event.message, { kind: "COPILOT_DECISION", copilot: "MAIL", item, itemId: String(itemId) }, ["Approve", "Decline"],
    event.payload.vouched ? "Approve" : null);
  if (event.type === "QUESTION") {
    return makeNeedsYouAsk(event.message, { kind: "COPILOT_QUESTION", copilot: "MAIL", questionId: String(event.payload.questionId) },
      Array.isArray(event.payload.options) ? event.payload.options.map(String) : [], typeof event.payload.recommended === "string" ? event.payload.recommended : null);
  }
  if (event.type === "REVIEW_REQUESTED") return { ...decide("REVIEW", event.payload.reviewId), ...reviewQuestion(event) };
  // Operator 18/12 (mailrule:3csEjhab-cxj): with no about the brief took the pane's last report, so six rule cards showed one subject.
  const about = ruleAbout(event);
  return { ...decide("RULE", event.payload.ruleId), ...(about ? { about } : {}) };
}

/** What a proposed rule does, from its condition and action: "ARCHIVE every mail from piraeusbank.gr, subject like «…» (in someone@example.invalid)". */
export function ruleAbout(event: Pick<MailCopilotEvent, "payload" | "accountEmail">): string {
  const condition = (event.payload.condition ?? {}) as Record<string, unknown>;
  const action = (event.payload.action ?? {}) as { type?: unknown; labels?: unknown };
  const from = [condition.fromAddress, condition.domain, condition.fromContains].find((value) => typeof value === "string" && value);
  const parts = [from ? `from ${String(from)}` : "", typeof condition.subjectPattern === "string" ? `subject like «${condition.subjectPattern}»` : "",
    condition.hasAttachment === true ? "with an attachment" : ""].filter(Boolean);
  if (typeof action.type !== "string" || !parts.length) return "";
  const labels = Array.isArray(action.labels) && action.labels.length ? ` → ${action.labels.join(", ")}` : "";
  return `${action.type}${labels} every mail ${parts.join(", ")}${event.accountEmail ? ` (in ${event.accountEmail})` : ""}`.slice(0, 200);
}
