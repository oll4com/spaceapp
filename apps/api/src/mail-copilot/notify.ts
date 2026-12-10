import { MAIL_FLAG_YES_NO, makeNeedsYouAsk, mailFlagAsksYesNo, resolveMailCopilotPaneMetadata, type MailComposeInput, type MailCopilotEvent, type NeedsYouAsk, type Pane } from "@space/contracts";
import type { NotificationService } from "../notifications/service.js";
import { allNotifications } from "../nous/pane-notices.js";
import { raiseNeedsUserSplit } from "../notifications/needs-user-split.js";

const NEEDS_YOU = new Set(["QUESTION", "REVIEW_REQUESTED", "NEEDS_USER", "RULE_PROPOSED"]);
const RESOLVES = new Set(["ANSWERED", "REVIEW_DECIDED", "RULE_DECIDED"]);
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

const SECURITY_ALERT = /ύποπτ\S* (?:σύνδεσ|δραστηριότ|είσοδ)|ειδοποι\S* (?:ασφαλείας|σύνδεσης)|νέα\S* σύνδεσ|suspicious (?:sign[- ]?in|login|activity)|unusual (?:sign[- ]?in|activity)|security alert|new (?:sign[- ]?in|login)/i;
const PAYMENT_FAILED = /αποτυχ\S* (?:πληρωμ|χρέωσ)|(?:πληρωμή|χρέωση)[^.·]{0,40}απέτυχε|απέτυχε η (?:χρέωση|πληρωμή)|ληξιπρόθεσμ|χωρίς έγκυρη πληρωμή|payment (?:failed|failure|declined|unsuccessful)|(?:failed|declined|unsuccessful) payment|(?:charge|card)[^.]{0,30}(?:declined|failed)|past due|overdue/i;
const ALREADY_ASKED = /αντίγραφ|διπλότυπ|ήδη (?:έχει )?(?:τεθεί|ανοιχτ|αναφερθεί)|already (?:asked|open|reported)|duplicate|copy of/i;
/**
 * Nous decision 8/12 (audit C21, operator 30/11 split rule kept): a no-ask report of a security alert or a failed payment gets its question card
 * (7 d before: 92 of 118 reports in a day said "nothing to do", among them a suspicious sign-in and Workspace/LinkedIn payment failures). A copy of
 * one already asked stays a report.
 */
export function mailMustAsk(message: string): string | null {
  if (ALREADY_ASKED.test(message)) return null;
  if (SECURITY_ALERT.test(message)) return "Security alert on this account: was it you? If not, secure the account.";
  if (PAYMENT_FAILED.test(message)) return "A payment failed: update the payment method, or let the service lapse?";
  return null;
}

/** Whether a Mail Copilot event may raise or resolve a Space notification (checked before any lookup). */
export function mailCopilotEventNotifies(event: MailCopilotEvent): boolean {
  return NEEDS_YOU.has(event.type) || RESOLVES.has(event.type) || RULE_NEWS.has(event.type) || FIX_NEWS.has(event.type) || event.type === "MAIL_RECEIVED";
}

/** New mail (INFO), what the copilot waits on (ATTENTION), learned and retired rules (INFO) and their resolutions, by the pane's settings. */
export async function notifyMailCopilotEvent(event: MailCopilotEvent, input: { roomId: string; pane: Pane; owner: string;
  notifications: Pick<NotificationService, "raise" | "resolve"> & Partial<Pick<NotificationService, "list">> }): Promise<void> {
  const { roomId, pane, owner, notifications } = input;
  const settings = resolveMailCopilotPaneMetadata(pane.mailCopilotMetadata).settings;
  const key = String(event.payload.questionId ?? event.payload.reviewId ?? event.payload.ruleId ?? event.id);
  const telegram = settings.notifications.telegram ? true : null;
  if (RESOLVES.has(event.type)) {
    await notifications.resolve(owner, mailCopilotNoticeKey(key));
    if (notifications.list) await resolveAgentAsksNaming(owner, key, notifications as Pick<NotificationService, "list" | "resolve">);
    return;
  }
  if (event.type === "MAIL_RECEIVED") {
    // A mail an approved rule already archived or trashed on arrival, or a copy of our own send, is no news (plan 7CXNVWatGSsd C14, C15).
    if (!settings.notifications.newMail || !event.accountEmail || !event.threadId || event.payload.organizedBy || event.payload.ownCopy) return;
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
    const question = own ?? mailMustAsk(event.message);
    // Space's own ask is one card per thread, like its report (C20): the copilot reports the same alert every round.
    const askKey = !own && question && event.accountEmail && event.threadId ? `must-ask:${event.accountEmail}:${event.threadId}` : key;
    // Words on the card hand the mail to the copilot (Send to AI), an option acknowledges.
    await raiseNeedsUserSplit((raised) => notifications.raise(raised), { ownerUserId: owner, roomId, paneId: pane.id, source: "MAIL_COPILOT", link, paneTitle: pane.title, eventId: event.id,
      // Audit 8/12 (plan 7CXNVWatGSsd): 151 of 328 reports in 7 d repeated a thread already reported; one report card per thread, refreshed while unanswered.
      ...(event.accountEmail && event.threadId ? { reportKey: `mail-copilot:report:${event.accountEmail}:${event.threadId}`.slice(0, 200) } : {}),
      message: event.message, dedupeKey: mailCopilotNoticeKey(askKey), checked: mailChecked(event, pane), telegram: telegram === true,
      ask: question ? makeNeedsYouAsk(question, { kind: "MAIL_FIX", ...(event.accountEmail ? { account: event.accountEmail } : {}), ...(event.threadId ? { threadId: event.threadId } : {}) },
        [...(mailFlagAsksYesNo(question) ? MAIL_FLAG_YES_NO : []), "I handled it", "Ignore it"]) : null });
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
  await notifications.raise({ ownerUserId: owner, roomId, paneId: pane.id, source: "MAIL_COPILOT", kind: event.type, severity: "ATTENTION",
    title: `Mail Copilot needs you (${pane.title})`, body: event.message, link,
    dedupeKey: mailCopilotNoticeKey(key), payload: { eventId: event.id, ask: mailAsk(event), ...(event.payload.operatorReads ? { operatorReads: event.payload.operatorReads } : {}),
      ...(event.type === "REVIEW_REQUESTED" ? mailReview(event) : {}) }, telegram });
}

/** What a review's Approve sends, on its card (operator 5/12 nous_msg:0b844c99): the Nous app reads notifications, not Mail Copilot events. */
function mailReview(event: MailCopilotEvent): { review?: Record<string, unknown> } {
  const draft = event.payload.draft as MailComposeInput | undefined;
  if (!draft?.text) return {};
  const files = Array.isArray(event.payload.attachments) ? event.payload.attachments as Array<{ filename?: unknown }> : [];
  return { review: { text: draft.text, from: typeof event.payload.from === "string" ? event.payload.from : draft.account, to: draft.to, cc: draft.cc ?? [],
    subject: draft.subject, attachments: files.map((file) => String(file.filename ?? "")).filter(Boolean), inReplyTo: draft.inReplyToMessageId ?? null } };
}

const ITEM_IDS = /\bmail(?:rev|q):[\w-]+/g;
/** Goal 7365014c (27/11 card 9f8d98b7: mailrev:EdsAoru7sb12 decided at 16:46, the agent's "approve it in Mail Copilot" card stayed open until the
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
  if (event.type === "REVIEW_REQUESTED") return decide("REVIEW", event.payload.reviewId);
  return decide("RULE", event.payload.ruleId);
}
