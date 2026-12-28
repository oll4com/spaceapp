import { randomBytes } from "node:crypto";
import {
  MAIL_SYSTEM_LABELS, answeredMail, mailQuoteSplit, mailRuleMatches, mailSubjectKey, mailSubjectKeyPattern, mailThreadActionLabels, resolveMailCopilotPaneMetadata, type ConnectorCapability, type MailActionRecord, type MailOperatorAction, type MailRule, type MailRuleDecision, type MailRuleProposal, type MailRuleSubject, type MailAccountSummary, type MailComposeInput, type MailCopilotEvent,
  type MailCopilotEventInput, type MailCopilotEventType, type MailCopilotMemory, type MailCopilotMemoryCreate, type MailCopilotMemoryQuery, type MailCopilotMemoryUpdate,
  type MailActionLogEntry, type MailCopilotFixRequest, type MailFixRequestView, type MailCopilotPaneMetadata, type MailCopilotPendingItem, type MailHabitLevel, type MailHabits, type MailHabitSender, type MailCopilotReviewDecision, type MailCopilotRsvpRequest, type MailCopilotRun, type MailCopilotRunView, type MailLabel,
  type MailMessage, type MailThread, type MailThreadAction, type MailThreadLabel, type MailThreadLabels, type MailThreadSummary, type MailThreadsPage, type MailThreadsQuery, type Pane,
  mailCopilotRunCountersSchema
} from "@space/contracts";
import { runTotalsSince, sumRunCounters } from "../copilot-run-totals.js";
import { latestRunStart } from "../copilot-run-starter.js";
import { nextScheduledRun } from "../next-scheduled-run.js";
import { JOB_APPLY_MAIL_LABELS, withHoldCode, type CopilotNextStart, type CopilotRunStarter, type NeedsYouStated } from "@space/contracts";
import type { MailCopilotRepository } from "@space/db";
import type { RailAnswerBy } from "@space/db";
import { forbiddenByMemoryText, forbiddingMemory, MEMORY_HITS_NOTE, questionMemoryHits, reviewEditMemoryText, reviewRequiringMemories, type ForbiddingDraft } from "@space/db";
import { SpaceConflictError, SpaceNotFoundError } from "@space/runtime";
import { GmailMailboxError, withMailCode } from "../job-apply/gmail-mailbox.js";
import { operatorOrder, operatorOrderOverride, type OperatorMessageRefs } from "../copilot-operator-order.js";
import { exclusiveJobLabels, jobLabelIdsOf } from "../job-apply/gmail-organize.js";
import { createImapMailClient, type ImapOpen, type ImapPool } from "./imap-client.js";
import { connectorSealContext, type ConnectorCrypto } from "../dot-connectors.js";
import { createGmailClient, mapLimited, type GmailClient, type GmailJson, type GmailMetadataReader } from "./gmail-client.js";
import { classifyThreadChange, jobLabelChange, netThreadChanges, type GmailHistoryEntry } from "./history.js";
import type { MailCopilotKickoff } from "./kickoff.js";
import { EMPTY_PROMPT_WHY } from "../copilot-brief-watch.js";
import { buildMime, header, parseParticipants, parsePayload, type MimeAttachment } from "./gmail-mime.js";
import { AUTOMATED_MAIL_HEADERS, automatedMail, deliveryReport } from "./automated-mail.js";
import { sanitizeMailHtml } from "./html-sanitizer.js";
import { catalogEvidence, counterparts, historyEvidence, programEvidence, resolveSender, sharedMail, signinEvidence, type SenderCatalog } from "./sender-resolution.js";
import { decodeHtmlEntities, linksMissingFromText } from "../mail-html-text.js";
import { mailCopilotNoticeKey } from "./notify.js";
import { courtesyReply, needsPaymentCheck, LUMORA_MAILBOX, PAID_CLAIM_NOT_FOUND, paidClaimWithoutPayment, PAYMENT_CHECK_MISSING, paymentLine, shopMailForOperator, SKROUTZ_ORDER_NOTE, skroutzOrder, stockLine, type PaymentCheck, type StockCheck } from "../lumora-shop.js";
import { OPERATOR_READS_ACCOUNT_REASON, operatorReadsAccount } from "./operator-reads.js";
import { companiesNamed } from "./company-mix.js";
import { reviewedReply, reserveReply } from "./reviewed-reply-pair.js";
import { companyDomains, domainCompanies, fitsCompanies, mailCompanies } from "./company-sender.js";
import { mailProbeIssue, thirdPartyMailIssue } from "./third-party-quality.js";
import { threadAskKind } from "./thread-ask.js";
import { arrivalSignal } from "./arrival-signal.js";
import { asksReset, COMMITMENT_LABEL, draftCommitment, fundingKind, memoriesAllow, memoryKind, stepKind } from "./mail-reads.js";
import { ruleReader } from "../rule-memory-reading.js";
import type { TextClassify, TextRead } from "../text-classifier.js";
import { resetRefusal } from "../signin-readback.js";
import type { MailImapAccountInput, NousProgram, SiteSignin } from "@space/contracts";

/** The owner's Google connector: every account allowed for Space and an access token per capability. */
export interface MailCopilotGoogleAccess {
  googleConfigured: boolean;
  googleAccounts(owner: string): Promise<Array<{ email: string; capabilities: ConnectorCapability[] }>>;
  googleAccessToken(owner: string, email: string, capability: ConnectorCapability): Promise<string>;
  /** The connector gateway's tools; the copilot calls only `calendar.respond`, after the operator approved the answer. */
  tool?(owner: string, toolId: string, args: Record<string, unknown>): Promise<{ status: "COMPLETED"; result: unknown } | { status: "BLOCKED"; statusReason: string }>;
}
type MailCopilotRsvp = { response: "accepted" | "declined" | "tentative"; eventId?: string; iCalUID?: string; comment?: string };
const RSVP_LABEL = { accepted: "Yes", declined: "No", tentative: "Maybe" } as const;

export interface MailCopilotServiceOptions {
  google(): MailCopilotGoogleAccess | null;
  /** The stored sign-in record of a site (domain): a support mail about the password of a site whose sign-in works is refused (nous_msg:fe72e061). */
  siteSignin?(owner: string, domain: string): Promise<SiteSignin | null>;
  /** Nous's program registry: the address each program was applied with is the From for that counterpart (operator 3/12, nous_msg:b8dd0b77). */
  programs?(owner: string): Promise<NousProgram[]>;
  /** The recorded mail history per counterpart (sender-identities.json): which address each one knows us by from past mail. */
  senderHistory?(): Promise<SenderCatalog | null>;
  /** The owner's Mail Campaigns sender addresses: their mail in an own mailbox is seed evidence the copilot never triages (Nous 11/12, plan gOeW-GAtCN5T). */
  campaignSenders?(owner: string): Promise<string[]>;
  gmailFetch?: typeof fetch;
  /** Seals the read-only IMAP mailboxes' passwords (plan clipboard:c9d6Ld3lwEvJ); without it no IMAP mailbox is offered. `imapOpen`: tests. */
  crypto?: ConnectorCrypto;
  imapOpen?: ImapOpen;
  /** Open tracking (mail-campaigns/open-tracking.ts): one recipient's tracked HTML part; null when tracking is off on this instance. */
  track?(owner: string, input: { recipient: string; recipientName: string; subject: string; text: string; from?: string }): Promise<string> | null;
  /** The copilot's memory, activity feed / work queue and runs. */
  repository: MailCopilotRepository;
  /** Every activity event, for the room stream and notifications. */
  onEvent?(event: MailCopilotEvent): void;
  /** Closes a Space notification by its dedupe key (a NEEDS_USER mail the operator handled no longer needs them). */
  resolveNotice?(owner: string, dedupeKey: string, reason?: string): Promise<unknown>;
  /** Raises Needs you again for inbox threads kept by NEEDS_USER that lost their card (operator 12/12); answers how many it raised. */
  reaskNeedsUser?(owner: string, pane: Pane, kept: Array<{ event: MailCopilotEvent; receivedAt: string | null; from?: string; subject?: string }>): Promise<number>;
  /** Starts a run for new work nobody pressed Start for (a mail sent to the copilot to fix). */
  kickoff?: MailCopilotKickoff;
  /** One line to Nous's inbox; `urgent` reaches it within seconds. */
  notice?(owner: string, key: string, line: string, urgent?: boolean): Promise<unknown> | unknown;
  /** The operator's messages to Nous: a review's operatorOrder is checked against them. */
  operatorMessages?: OperatorMessageRefs;
  /** Plan 3.2: asks whether an agent's mail to someone outside our accounts is a test or probe (third-party-quality.ts). */
  classify?: TextClassify;
  /** What a rule memory forbids or requires (rule-memory-reading.ts); unset or unanswered, a review it may concern is the operator's. */
  read?: TextRead;
  now?(): string;
}

export interface MailEventContext { paneId?: string | null; runId?: string | null }
const NEXT_POLL_MS = 2_000;
const NEXT_MAX_WAIT_MS = 120_000;
/** A TAKEN item nobody reported for this long goes back to the queue (a crashed CLI). */
const TAKEN_STALE_MS = 30 * 60_000;
/** Technical: space_mail_next's thread text budget, so the whole answer stays under the MCP text page (scripts/lib/mcp-result.mjs, 40,000) with the item, run, memories and habits; the rest via space_mail_thread_read. */
export const NEXT_THREAD_TEXT_MAX_CHARS = 24_000;
// A run new mail started re-offers an unhandled INBOX thread once its last decision is this old: the hourly organize rhythm (operator 26/11).
const RECHECK_UNHANDLED_MS = 60 * 60_000;
/** A run's own INBOX count judges the done report written right after it; an older one is read again. */
const REPORT_COUNT_FRESH_MS = 30 * 60_000;
/** A RUNNING run with no activity this long, whose CLI sits at an empty prompt, lost its agent: it gets its kickoff again. */
const RUN_IDLE_MS = 10 * 60_000;
/** A thread with one of these was decided once; SKIPPED is undecided and comes back in the next daily run. */
const DECIDED_TYPES: MailCopilotEventType[] = ["TRIAGED", "REPLIED", "DRAFTED", "ARCHIVED", "TRASHED", "LABELED", "NEEDS_USER", "FIXED"];
/** Senders a copilot never answers on its own. */
/** Φ3: a delivery failure report, as deliveryReport read it from the mail's structure when it arrived. */
const bounceOf = (event: MailCopilotEvent) => event.payload.bounce as { failed?: string[] } | undefined;
const ADDRESS = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const addressesIn = (value: unknown) => [...new Set(JSON.stringify(value ?? null).toLowerCase().match(ADDRESS) ?? [])];
/** Score (audit 6/11): a delivery report bounced our send only when it names one of `sentTo` or no address at all (Hetzner's tco@ was an internal forward). */
const bouncedFor = (events: MailCopilotEvent[], sentTo: string[]) => events.some((event) => {
  const bounce = bounceOf(event);
  if (!bounce) return false;
  // Its X-Failed-Recipients, else the addresses its text names other than the reporting sender's own.
  const sender = addressesIn((event.payload.from as { address?: string } | undefined)?.address);
  const named = bounce.failed?.length ? bounce.failed : addressesIn(event.payload.snippet).filter((address) => !sender.includes(address));
  return !named.length || named.some((address) => sentTo.includes(address));
});
/** Thread events that mean someone is on it: a review or question raised, or the operator's needs-you item. */
/** 8/12 (mailrev:exampleRev21, Mail Copilot 16: to x@example.com, subject/text/summary "t" reached the operator as an empty Approval): a placeholder is never a review. */
const RESERVED_RECIPIENT = /@(?:[\w-]+\.)*(?:example\.(?:com|net|org)|[\w-]+\.invalid)$/i;
export const placeholderDraft = (draft: Pick<MailComposeInput, "to" | "cc" | "bcc" | "text">, summary: string): string | null => {
  const reserved = [...draft.to, ...(draft.cc ?? []), ...(draft.bcc ?? [])].find((address) => RESERVED_RECIPIENT.test(address));
  if (reserved) return `${reserved} is a reserved test address (RFC 2606) that no mail reaches`;
  if (!/\p{L}{2}/u.test(draft.text)) return "the draft's text has no words";
  if (!/\p{L}{2}/u.test(summary)) return "the summary has no words to say what this mail is";
  return null;
};
const HANDED_OVER: MailCopilotEventType[] = ["REVIEW_REQUESTED", "NEEDS_USER", "QUESTION", "REPLIED", "SENT"];
/** The Freelance Copilot reads its mailbox's codes and new mail from the same INBOX, minutes to hours after they came. */
const IMAP_ARCHIVE_AFTER_MS = 24 * 3_600_000;
const IMAP_SETTLED = new Set(["SKIPPED", "ARCHIVED", "LABELED"]);
const OUT_OF_INBOX = new Set<MailThreadAction["action"]>(["archive", "trash", "move"]);
/**
 * Operator P0 1/11 03:15 WIB: the accountant's mails of 31/10 (a ΓΕΜΗ deadline that day) and the ΓΕΜΗ notice waited 7 hours while the
 * copilot was down and the operator slept. Mail from these senders (no-reply ones too), or non-automated mail naming a deadline, reaches
 * Nous at once, whatever the copilot does. shortcut: a fixed list of government and bank domains; make it a setting when the operator names others.
 */
const IMPORTANT_SENDER_DOMAINS = ["gov.gr", "businessportal.gr", "gsis.gr", "aade.gr", "efka.gr", "nbg.gr", "piraeusbank.gr", "eurobank.gr", "alpha.gr", "alphabank.gr", "optimabank.gr", "revolut.com"];
/** Why a new mail is important by itself (its sender's domain, or a deadline the classifier read in a person's mail), else null. */
export function importantMailSignal(fromAddress: string, deadline: boolean, automated: boolean): string | null {
  const domain = fromAddress.split("@")[1]?.toLowerCase() ?? "";
  if (IMPORTANT_SENDER_DOMAINS.some((entry) => domain === entry || domain.endsWith(`.${entry}`))) return `a government or bank sender (${domain})`;
  return !automated && deadline ? "it names a deadline" : null;
}
/** One needs-you card per thread and signal in this window: Google sent the same payment failure three times in a minute on 1/12. */
const SURFACE_REPEAT_MS = 24 * 3_600_000;
/** A copilot that does not move: kicked again after this long with mail waiting; a kick that brought nothing is retried after RUN_IDLE_MS (the kickoff's own resend gap). */
const STALL_MS = 15 * 60_000;
/** Ordinary new mail waits this long for company: one run takes what came together instead of one run a mail (22/12: 7 days, 538 mails in 337 ten-minute groups, a paid run each). */
const NEW_MAIL_HOLD_MS = 30 * 60_000;
/** Mail that shall not wait: a hand-off, a scan's item, a must-surface or important mail, the shop's. */
const urgentItem = (item: MailCopilotEvent) => item.type !== "MAIL_RECEIVED" || Boolean(item.payload.mustSurface || item.payload.important)
  || operatorReadsAccount([item.accountEmail, (item.payload.from as { address?: string } | undefined)?.address]);
/** A mail shape the copilot archived in this many threads, with no other decision on it, is archived on arrival. */
const SETTLED_ARCHIVES = 3;
const SETTLED_WINDOW_MS = 30 * 24 * 3_600_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const senderAddress = (from: string) => (from.match(/<([^>]+)>/)?.[1] ?? from).trim().toLowerCase();
const senderDomain = (from: string) => senderAddress(from).split("@").at(-1)?.trim() ?? "";
/** B (2/11): a draft of ours on a thread not sent this long after it was made brings Nous one line; drafts older than DRAFT_WATCH_MS are left. */
const DRAFT_UNSENT_MS = 15 * 60_000;
const DRAFT_WATCH_MS = 48 * 3_600_000;
/** Operator 26/11: a Gmail draft untouched this long is offered to the copilot to send; a younger one may still be being written. */
const DRAFT_IDLE_MS = 30 * 60_000;
/** Gmail empties Spam after 30 days: a Drafts or Spam item offered within this window is not offered again. */
const FOLDER_SEEN_MS = 31 * 24 * 3_600_000;
/** A pane action and the operator action it is in the log. */
const LOGGED_ACTION: Partial<Record<MailThreadAction["action"], MailOperatorAction>> = {
  archive: "ARCHIVE", unarchive: "UNARCHIVE", trash: "TRASH", untrash: "UNTRASH", star: "STAR", unstar: "UNSTAR", label: "LABEL", unlabel: "UNLABEL", move: "MOVE", not_spam: "NOT_SPAM"
};
/** An Undo within this window removes the operator's own action from the log instead of recording the reverse. */
const UNDO_WINDOW_MS = 15 * 60_000;
// No UNLABEL: taking a label off is always recorded, so the thread's label history keeps when it went on and when it came off (operator 3/11).
const UNDOES: Partial<Record<MailOperatorAction, MailOperatorAction>> = { UNARCHIVE: "ARCHIVE", UNTRASH: "TRASH", UNSTAR: "STAR" };
/** The thread actions that change its labels; their answer carries the thread's labels after the change. */
const LABEL_ACTIONS: ReadonlySet<MailThreadAction["action"]> = new Set(["label", "unlabel", "move"]);
/** The user labels (Gmail's Label_ ids, by name) among a thread's label ids. */
export function userLabelsOf(all: ReadonlyArray<{ id: string; name: string; type: string }>, ids: Iterable<string>): MailThreadLabel[] {
  const own = new Set(ids);
  return all.filter((label) => label.type === "user" && own.has(label.id)).map(({ id, name }) => ({ id, name })).sort((left, right) => left.name.localeCompare(right.name));
}
/** Labels Gmail names by fixed ids; anything else may be a label's name and is looked up per account. */
const FIXED_LABEL = /^(INBOX|STARRED|IMPORTANT|SENT|DRAFT|SPAM|TRASH|UNREAD|CHAT|CATEGORY_[A-Z]+|Label_\d+)$/;
const headersOf = (message: GmailJson) => (message.payload as { headers?: unknown } | undefined)?.headers;
/** Φ3 (19): a sent mail forwards when none of its recipients (besides us) took part in the mail before it; read from addresses, never a "Fwd:" subject. */
const forwards = (recipients: unknown, before: readonly GmailJson[], own: ReadonlySet<string>) => {
  const earlier = new Set(addressesIn(before.map((message) => ["From", "To", "Cc"].map((name) => header(headersOf(message), name)))));
  const others = addressesIn(recipients).filter((address) => !own.has(address));
  return before.length > 0 && others.length > 0 && !others.some((address) => earlier.has(address));
};
// Operator 13/12: Mail Campaigns mail always carries List-Unsubscribe (mail-campaigns/mime.ts); the shop's form questions from the same info@ address do not and were never triaged.
const campaignHeader = (message: GmailJson | undefined) => Boolean(message && header(headersOf(message), "List-Unsubscribe"));
/** What Gmail's history tells about mailbox changes (new mail, and everything done to mail in any client). */
const HISTORY_TYPES = ["messageAdded", "messageDeleted", "labelAdded", "labelRemoved"] as const;
/** shortcut: one sync reads at most this much history and continues next tick; raise it if bulk actions lag behind. */
const SYNC_MAX_PAGES = 4;
const SYNC_MAX_THREADS = 300;
/** A change history shows within this window of Space's own write of the same action on the thread is that write. */
const SPACE_WRITE_WINDOW_MS = 15 * 60_000;
/** Job Copilot files mail under these labels; those changes are Space's own. */
const JOB_COPILOT_LABEL_PREFIX = "Job Applications/";
/** The first look at a mailbox: conversations of the last 30 days, 100 per tick, read as inferred habits. */
const BACKFILL_QUERY = "in:anywhere newer_than:30d -in:spam -in:drafts -in:chats -in:sent";
const BACKFILL_THREADS_PER_TICK = 100;
/** How far back habits look. */
const HABIT_WINDOW_MS = 180 * 24 * 3_600_000;
/** Where the operator put a mail: the decisions a share is counted over (a reply, a star or emptying the trash comes on top). */
const DISPOSITIONS: ReadonlySet<MailOperatorAction> = new Set(["ARCHIVE", "TRASH", "DELETE", "MOVE", "LABEL", "SPAM"]);
/** The thread action an approved organizing rule takes on new mail. */
const RULE_THREAD_ACTION: Partial<Record<string, "archive" | "trash" | "move" | "label">> = { ARCHIVE: "archive", TRASH: "trash", MOVE: "move", LABEL: "label" };
const HABIT_VERB: Record<MailOperatorAction, string> = {
  ARCHIVE: "archived", UNARCHIVE: "moved back to the inbox", TRASH: "trashed", UNTRASH: "restored from trash", DELETE: "deleted for good", MOVE: "moved to", LABEL: "labeled", UNLABEL: "removed the label",
  STAR: "starred", UNSTAR: "unstarred", SPAM: "reported as spam", NOT_SPAM: "marked not spam", REPLY: "replied to", FORWARD: "forwarded", FIX: "sent to the copilot to fix"
};
/** A rule is learned from at least this many observed operator actions of one kind on one sender, this consistent, in this window. */
const LEARN_MIN_ACTIONS = 3;
const LEARN_MIN_SHARE = 0.9;
const LEARN_WINDOW_MS = 90 * 24 * 3_600_000;
/** shortcut: at most this many learned rules per account and day (a bulk clean-up would otherwise make dozens); raise it if the operator wants faster learning. */
const LEARN_MAX_PER_DAY = 10;
/** What the server may learn a rule for: where mail goes, reversibly; never a reply, a send or a permanent deletion (a star needs no rule). */
// A delete-for-good habit is learned as TRASH, which Gmail keeps 30 days (DELETE is the operator's most used action: 442 in 30 days to 5/12).
const LEARNABLE: Partial<Record<MailOperatorAction, "ARCHIVE" | "MOVE" | "LABEL" | "TRASH" | "FIX">> = { ARCHIVE: "ARCHIVE", MOVE: "MOVE", LABEL: "LABEL", TRASH: "TRASH", DELETE: "TRASH", FIX: "FIX" };
/** The operator's action that takes a rule's action back: it counts against the rule. */
const REVERSES: Partial<Record<MailOperatorAction, MailOperatorAction[]>> = { UNARCHIVE: ["ARCHIVE", "MOVE"], UNTRASH: ["TRASH"], UNLABEL: ["LABEL", "MOVE"] };
/** Restore guard (plan clipboard:7CXNVWatGSsd C8: 147 operator restores of agent archives in 30 d): a sender domain + subject shape the operator brought back this often stays in the inbox. */
const RESTORES = ["UNARCHIVE", "UNTRASH", "NOT_SPAM"];
/** Whether a logged Space write is what Gmail history shows as `action`; a label/unlabel of INBOX reads back as an unarchive/archive (17/12: 110 agent re-inboxings were logged as the operator's restores). */
function spaceWroteIt(row: MailActionRecord, action: MailOperatorAction): boolean {
  if (row.action === action || (action === "REPLY" && row.action === "FORWARD")) return true;
  return row.labelIds.includes("INBOX") && ((row.action === "LABEL" && action === "UNARCHIVE") || (row.action === "UNLABEL" && action === "ARCHIVE"));
}
const RESTORE_GUARD_MIN = 2;
/** A restored shape covers the subjects it starts with, word-bounded, as a rule's subject pattern does: "…backup failed" covers "…backup failed: interrupted by signal" (C16). */
const restoredShapeCovers = (restored: string | null, key: string) => !!restored && key.startsWith(restored) && !/[\p{L}\p{N}]/u.test(key[restored.length] ?? "");
/** The operator's actions that settle a conversation: its waiting triage items close. */
const HANDLES_MAIL: ReadonlySet<MailOperatorAction> = new Set(["ARCHIVE", "TRASH", "DELETE", "MOVE", "SPAM", "REPLY", "FORWARD", "FIX"]);
/** The action log keeps a year. */
const ACTION_RETENTION_MS = 365 * 24 * 3_600_000;

/** The accounts a pane works with: the chosen ones, else every account allowed for Space. */
/** A conversation as the agent gets it: text without the HTML, plus the HTML's links the text misses. */
export function agentThread<T extends { messages: MailMessage[] }>(thread: T): T & { messages: Array<MailMessage & { links: Array<{ text: string; url: string }> }> } {
  const earlier: string[] = [];
  return { ...thread, messages: thread.messages.map((message) => {
    const text = withoutRepeatedQuote(message.text, earlier.join(" "));
    earlier.push(quoteComparable(message.text.split("\n")));
    return { ...message, text, html: null, links: message.html ? linksMissingFromText(message.html, message.text) : [] };
  }) };
}

// 20/12 (mailrun:2tdgMWmHT54g): a long thread cut space_mail_next's answer past the MCP page and the agent lost the items it took.
// Each message keeps an equal share of the budget (a short one gives its spare to the rest); a cut one says how to read it whole.
export function fitThreadText<T extends { messages: Array<{ text: string }> }>(thread: T, max = NEXT_THREAD_TEXT_MAX_CHARS): T & { textCut?: string } {
  const lengths = thread.messages.map((message) => message.text.length);
  if (lengths.reduce((sum, length) => sum + length, 0) <= max) return thread;
  let share = max / lengths.length;
  for (const [index, length] of [...lengths].sort((a, b) => a - b).entries()) {
    if (length > share) break;
    share += (share - length) / Math.max(1, lengths.length - index - 1);
  }
  const keep = Math.floor(share);
  return { ...thread, textCut: "Long messages are cut; read the whole conversation with space_mail_thread_read.",
    messages: thread.messages.map((message) => message.text.length <= keep ? message : { ...message, text: `${message.text.slice(0, keep)}\n…(${message.text.length - keep} more characters)` }) };
}

// Plan clipboard:nsWKwUFhUFWA slice 5: a reply's quoted history repeats the thread's earlier messages, which the agent reads above it.
// Only a quoted tail whose text an earlier message of this thread already holds is left out; a quote with anything new stays whole.
// format: mail-header (the mark a mail program puts before a quoted message)
const QUOTE_START = /^(?:>|-{2,}\s*Original Message\s*-{2,}|_{10,}\s*$)/i;
// format: mail-header (the attribution line a mail program writes above a quote)
const QUOTE_HEADER = /(?:wrote|έγραψε|a écrit|schrieb|escribió|ha scritto):\s*$/i;
// The quote's own header lines (Outlook's From/Sent block, "On … wrote:") are left out of the comparison: the thread lists them as metadata.
// format: mail-header (From:/Sent:/To: and the attribution line)
const HEADER_LINE = /^(?:(?:From|Sent|To|Cc|Subject|Date|Από|Προς|Κοιν|Θέμα|Ημερομηνία|Στάλθηκε):|-{2,}\s*Original Message|_{10,}\s*$)|(?:wrote|έγραψε|a écrit|schrieb|escribió|ha scritto):\s*$/i;
// format: mail-header (the attribution line wrapped over two lines)
const WRAPPED_HEADER = /^(?:On|Στις|Le|Am|El|Il)\s[^\n]*\n[^\n]*(?:wrote|έγραψε|a écrit|schrieb|escribió|ha scritto):[ \t]*$/gim;
// format: mail-header (how an attribution line starts)
const QUOTE_INTRO = /^(?:On|Στις|Le|Am|El|Il)\s/;
function quoteComparable(lines: string[]): string {
  const unquoted = lines.map((line) => line.replace(/^(?:\s*>)+\s?/, "")).join("\n").replace(WRAPPED_HEADER, "");
  return unquoted.split("\n").filter((line) => !HEADER_LINE.test(line.trim())).join(" ").replace(/\s+/g, " ").trim();
}
export function withoutRepeatedQuote(text: string, earlier: string): string {
  const lines = text.split("\n");
  const first = lines.findIndex((line) => QUOTE_START.test(line));
  if (first <= 0 || !earlier) return text;
  let start = first;
  // The "On <date>, <name> wrote:" line above the quote, wrapped over one or two lines.
  const prev = (from: number) => { let at = from - 1; while (at >= 0 && !lines[at]!.trim()) at -= 1; return at; };
  const header = prev(start);
  if (header >= 0 && QUOTE_HEADER.test(lines[header]!)) {
    start = header;
    const above = prev(header);
    if (above >= 0 && QUOTE_INTRO.test(lines[above]!) && !QUOTE_INTRO.test(lines[header]!)) start = above;
  }
  const quoted = quoteComparable(lines.slice(first));
  if (!quoted || !earlier.includes(quoted)) return text;
  const left = lines.slice(start).join("\n").length;
  return `${lines.slice(0, start).join("\n").trimEnd()}\n\n[Quoted text of the earlier messages above left out: ${left} characters.]`;
}

export function paneAccountEmails(pane: Pane | null, accounts: ReadonlyArray<{ email: string }>): string[] {
  const chosen = pane?.mode === "MAIL_COPILOT" ? resolveMailCopilotPaneMetadata(pane.mailCopilotMetadata).settings.accounts : [];
  const all = accounts.map((account) => account.email);
  return chosen.length ? all.filter((email) => chosen.includes(email)) : all;
}

function accessOf(capabilities: readonly ConnectorCapability[]): MailAccountSummary["access"] {
  return capabilities.includes("MAIL_ORGANIZE") ? "full" : capabilities.includes("MAIL_READ") ? "read" : "none";
}
function gmailError(account: string, error: unknown): Error {
  // Gmail's own error stays as the cause: Nous decides a failed read from its status, rate limit and retry time (Φ1.1 8).
  if (error instanceof GmailMailboxError) return Object.assign(new SpaceConflictError(`${account}: ${error.message}`), { cause: error });
  return error instanceof Error ? error : new Error(String(error));
}
/** As Gmail answers: a reply goes from the "Send mail as" address the mail was sent to, anything else from the default one; the account itself when Gmail lists none.
 * `unsendable` names the corporate address the mail was written to when this account cannot send as it and would answer from a shared provider's address (operator rule 21/10, memory f5bcfe1b). */
async function senderFor(client: GmailClient, account: string, headers: unknown, ourFrom: string | null = null): Promise<{ sender: { from: string; fromName?: string }; unsendable: string | null }> {
  const aliases = await client.sendAs().catch(() => []);
  const recipients = new Set(parseParticipants([header(headers, "To"), header(headers, "Cc")].filter(Boolean).join(", ")).map((entry) => entry.address.toLowerCase()));
  const alias = aliases.find((entry) => entry.email === ourFrom) ?? aliases.find((entry) => recipients.has(entry.email)) ?? aliases.find((entry) => entry.isDefault);
  const sender = alias ? { from: alias.email, fromName: alias.name } : { from: account };
  // `ourFrom`: the corporate address we already wrote this thread from; the reply goes from it or not at all.
  if (ourFrom) return { sender, unsendable: sender.from === ourFrom ? null : ourFrom };
  const reached = recipients.has(sender.from) || recipients.has(account.toLowerCase()) || !sharedMail(sender.from);
  return { sender, unsendable: reached ? null : [...recipients].find((address) => !sharedMail(address)) ?? null };
}
/** The inbox messages dated since `since` (ISO), read by date when Gmail's history no longer reaches back (DATA-001).
 * Gmail's `after:` takes whole seconds; a message seen twice is skipped by its MAIL_RECEIVED event. */
async function inboxSince(client: GmailClient, since: string): Promise<Map<string, { id: string; threadId: string }>> {
  const from = Date.parse(since);
  const added = new Map<string, { id: string; threadId: string }>();
  if (!Number.isFinite(from)) return added;
  let pageToken: string | undefined;
  do {
    const page = await client.listThreads({ labelIds: ["INBOX"], q: `after:${Math.floor(from / 1000)}`, pageToken, maxResults: 500 });
    const threads = await mapLimited(page.ids, 4, (id) => client.thread(id, "metadata"));
    for (const thread of threads) for (const message of (thread.messages as GmailJson[] | undefined) ?? []) {
      if (typeof message.id === "string" && typeof message.threadId === "string" && ((message.labelIds as string[] | undefined) ?? []).includes("INBOX")
        && Number(message.internalDate) >= from) added.set(message.id, { id: message.id, threadId: message.threadId });
    }
    pageToken = page.nextPageToken ?? undefined;
  } while (pageToken);
  return added;
}

function iso(internalDate: unknown): string | null {
  const ms = Number(internalDate);
  return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null;
}
/** Unified paging: one Gmail page token per account, carried as one opaque token. */
function encodeCursor(tokens: Record<string, string>): string | null {
  return Object.keys(tokens).length ? Buffer.from(JSON.stringify(tokens), "utf8").toString("base64url") : null;
}
function decodeCursor(token: string | undefined): Record<string, string> {
  if (!token) return {};
  try {
    const parsed = JSON.parse(Buffer.from(token, "base64url").toString("utf8")) as unknown;
    return parsed && typeof parsed === "object" ? Object.fromEntries(Object.entries(parsed as Record<string, unknown>).filter(([, value]) => typeof value === "string")) as Record<string, string> : {};
  } catch {
    return {};
  }
}

/** One kind of mail's actions in words: "moved to Clients 4 of 5 (80%); replied to once". */
export function habitWords(level: MailHabitLevel, limit = Infinity): string {
  return level.actions.slice(0, limit).map((entry) => {
    const target = entry.labels.length ? ` ${entry.labels.map((label) => label.name).join(", ")}` : "";
    const counted = entry.observed ? (entry.share !== null ? `${entry.observed} of ${level.decisions} (${Math.round(entry.share * 100)}%)` : entry.observed === 1 ? "once" : `${entry.observed} times`) : "";
    const inferred = entry.inferred ? `${counted ? ", plus " : ""}${entry.inferred} inferred from the mailbox` : "";
    return `${HABIT_VERB[entry.action]}${target} ${counted}${inferred}`.replace(/\s+/g, " ").trim();
  }).join("; ");
}
/** How many of a sender's actions the operator was seen doing (in the pane or in Gmail), as opposed to inferred. */
const observedOf = (habit: MailHabitSender) => habit.level.actions.reduce((sum, entry) => sum + entry.observed, 0);
/** Groups action rows into one habit level: per action and labels, observed and inferred counts, share of the decisions, last time. */
function habitLevel(kind: MailHabitLevel["level"], key: string, rows: readonly MailActionRecord[], names: ReadonlyMap<string, string>): MailHabitLevel | null {
  if (!rows.length) return null;
  const groups = new Map<string, MailHabitLevel["actions"][number]>();
  for (const row of rows) {
    const id = `${row.action}|${[...row.labelIds].sort().join(",")}`;
    const group = groups.get(id) ?? { action: row.action, labels: row.labelIds.map((label) => ({ id: label, name: names.get(label) ?? label })), observed: 0, inferred: 0, share: null, lastAt: row.occurredAt };
    if (row.source === "BACKFILL") group.inferred += 1; else group.observed += 1;
    if (row.occurredAt > group.lastAt) group.lastAt = row.occurredAt;
    groups.set(id, group);
  }
  const actions = [...groups.values()];
  const decisions = actions.filter((entry) => DISPOSITIONS.has(entry.action)).reduce((sum, entry) => sum + entry.observed, 0);
  for (const entry of actions) entry.share = decisions && DISPOSITIONS.has(entry.action) ? Math.round((entry.observed / decisions) * 100) / 100 : null;
  actions.sort((left, right) => Number(DISPOSITIONS.has(right.action)) - Number(DISPOSITIONS.has(left.action)) || right.observed - left.observed || right.inferred - left.inferred || right.lastAt.localeCompare(left.lastAt));
  return { level: kind, key, decisions, actions };
}

/** A message under SENT in the thread, to every recipient of the draft, after the answered message, whose text holds the draft's whole text (spacing and case aside). */
export function sentAlready(thread: MailThread, draft: MailComposeInput): MailMessage | null {
  const norm = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();
  const text = norm(draft.text);
  const after = thread.messages.find((message) => message.messageId === draft.inReplyToMessageId)?.receivedAt ?? null;
  return text ? thread.messages.find((message) => message.labelIds.includes("SENT")
    && draft.to.every((address) => [...message.to, ...message.cc].some((who) => who.address.toLowerCase() === address.toLowerCase()))
    && (!after || !message.receivedAt || message.receivedAt > after) && norm(message.text).includes(text)) ?? null : null;
}

/** The day (the daily run's mark) and hour of a moment in a time zone. */
function dayAndHour(at: Date, timeZone: string): { day: string; hour: string } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(at).map((part) => [part.type, part.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: parts.hour! };
}

const NEVER_IN_ONE_MAIL = ["CONTOSO", "EXAMPLECO", "EXAMPLE IMPORTS"];
export function createMailCopilotService(options: MailCopilotServiceOptions) {
  const now = options.now ?? (() => new Date().toISOString());
  const { repository } = options;
  const rules = ruleReader(options.read);
  const starting = new Map<string, Promise<boolean>>();
  // 14/12 audit: a run end that repeats the last one's unhandled/unchecked line word for word told Nous nothing new (27 of 76 notices in 7 d).
  const lastNeedsAction = new Map<string, string>();
  /**
   * Per owner|account (5/12: three Mail panes of one owner each read the same inboxes every hour): the hour (`YYYY-MM-DDTHH`, owner's zone)
   * of its last whole organize pass, the day of its last daily one (SKIPPED offered again), and, after Gmail refused a page (rate limit),
   * when it is tried again and whether the refused pass was the daily one. Only an account Gmail answered in full counts as done. A restart runs one pass early.
   */
  const hourlyPasses = new Map<string, string>();
  const sweeping = new Set<string>();
  const dailyPasses = new Map<string, string>();
  const passRetry = new Map<string, { at: number; daily: string | null }>();
  const PASS_RETRY_MS = 5 * 60_000;
  /** Per pane: kicks tried in the current stall, when the last went, whether Nous was told. */
  const stalls = new Map<string, { attempts: number; at: number; told: boolean }>();
  /** B (2/11): drafts and policy blocks Nous was told of, and each thread's last block. shortcut: in memory, an API restart tells each once more. */
  const toldUnsent = new Set<string>();
  const blockedThreads = new Map<string, string>();
  /** The last Drafts/Spam scan error recorded per owner and account: one NOTE per new error, cleared by a scan that worked. */
  const folderErrors = new Map<string, string>();
  /** R23-1: the owner's connected accounts and their send-as aliases, read once in 10 minutes. */
  const own = new Map<string, { at: number; addresses: Promise<Set<string>> }>();
  function ownAddresses(owner: string): Promise<Set<string>> {
    const cached = own.get(owner);
    if (cached && Date.parse(now()) - cached.at < 10 * 60_000) return cached.addresses;
    const addresses = (async () => {
      const accounts = await allowedAccounts(owner, null).catch(() => []);
      const lists = await mapLimited(accounts, 4, async (account) => [account.email.toLowerCase(),
        ...(await clientFor(owner, account.email).then((client) => client.sendAs()).catch(() => [])).map((alias) => alias.email)]);
      return new Set(lists.flat());
    })();
    own.set(owner, { at: Date.parse(now()), addresses });
    return addresses;
  }
  /**
   * A person Space knows the operator deals with: they wrote to them in the last 90 days, or the copilot keeps a contact memory of them.
   * Never the operator's own address (R23-1): a connected account, its send-as alias, or one the copilot's memory marks as theirs.
   */
  async function knownCorrespondent(owner: string, address: string): Promise<string | null> {
    if ((await ownAddresses(owner)).has(address)) return null;
    const memories = (await repository.listMemory(owner, { contactEmail: address, kinds: ["CONTACT", "FACT"] })).filter((entry) => entry.contactEmail?.toLowerCase() === address);
    for (const entry of memories) if (await memoryKind(entry.text, options.classify) === "OWN_ADDRESS") return null;
    const wrote = (await repository.listActions(owner, { fromAddress: address, actions: ["REPLY", "FORWARD"], actors: ["OPERATOR"],
      since: new Date(Date.parse(now()) - 90 * 86_400_000).toISOString(), limit: 1 }))[0];
    if (wrote) return `the operator wrote to ${address} on ${wrote.occurredAt.slice(0, 10)}`;
    const memory = memories.find((entry) => entry.kind === "CONTACT");
    return memory ? `the copilot's memory ${memory.id} knows them: ${memory.text.slice(0, 160)}` : null;
  }
  const deciding = new Map<string, Promise<{ decision: MailCopilotReviewDecision["decision"]; sent: { messageId: string; threadId: string } | null }>>();

  /** The rule memory that requires the operator to read this review (`reviewRequiringMemories`), or null. */
  async function requiredMemory(owner: string, draft: MailComposeInput | undefined, message: string, account: string | null | undefined, reasoning?: string | null, courtesy = false) {
    // Operator 3/12 nous_msg:ce8cce07: example.invalid customer and payment/refund mail is the operator's card, never held for Nous nor sent by maySend
    // (5/12 nous_msg:0b844c99: except a checked courtesy reply).
    const shop = courtesy ? null : shopMailForOperator(draft);
    if (shop) return { id: "lumora-shop", text: shop };
    const address = draft?.to[0] ? senderAddress(draft.to[0]).toLowerCase() : undefined;
    // 22/11 (lessons-1121-investor-review-autosent, mailrev:exampleRev35): include draft body and reasoning so funding/investor rules match.
    const item = [draft?.subject, message.replace(/^Review: /, ""), draft?.text, reasoning].filter(Boolean).join(" ");
    const [memory] = await reviewRequiringMemories((query) => repository.listMemory(owner, { query, kinds: ["FACT", "LESSON", "PREFERENCE"], contactEmail: address,
      domain: address ? senderDomain(address) : undefined }), rules, item,
    [address, account].filter((value): value is string => Boolean(value)));
    return memory ?? null;
  }
  async function record(owner: string, input: MailCopilotEventInput & MailEventContext & { type: MailCopilotEventType; status?: "PENDING" | "TAKEN" | "DONE" | null }): Promise<MailCopilotEvent> {
    const event = await repository.createEvent({
      ownerUserId: owner, paneId: input.paneId ?? null, runId: input.runId ?? null, accountEmail: input.accountEmail ?? null, threadId: input.threadId ?? null, messageId: input.messageId ?? null,
      type: input.type, status: input.status ?? null, message: input.message, payload: input.payload ?? {}
    });
    try { options.onEvent?.(event); } catch { /* listeners never break the write */ }
    return event;
  }
  const paneSettings = (pane: Pane | null): MailCopilotPaneMetadata["settings"] => resolveMailCopilotPaneMetadata(pane?.mailCopilotMetadata).settings;

  async function allowedAccounts(owner: string, pane: Pane | null): Promise<Array<{ email: string; capabilities: ConnectorCapability[]; inPane: boolean; imap?: true }>> {
    const google = options.google();
    const accounts: Array<{ email: string; capabilities: ConnectorCapability[]; imap?: true }> = google?.googleConfigured ? await google.googleAccounts(owner).catch(() => []) : [];
    // An IMAP mailbox is MAIL_READ: the pane reads and syncs it, and its client refuses every write but read state and archive.
    for (const record of await imapRecords(owner)) if (!accounts.some((account) => account.email === record.accountEmail)) accounts.push({ email: record.accountEmail, capabilities: ["MAIL_READ"], imap: true });
    const inPane = new Set(paneAccountEmails(pane, accounts));
    return accounts.map((account) => ({ ...account, inPane: inPane.has(account.email) }));
  }
  const imapRecords = (owner: string) => options.crypto ? repository.listImapAccounts(owner).catch(() => []) : Promise.resolve([]);
  const imapPool: ImapPool = new Map();
  async function imapClient(owner: string, email: string): Promise<GmailClient | null> {
    const record = (await imapRecords(owner)).find((entry) => entry.accountEmail === email);
    if (!record) return null;
    return createImapMailClient({ account: email, config: record.config, password: options.crypto!.open(record.passwordSealed, connectorSealContext("mail-copilot-imap", owner, email)), open: options.imapOpen, pool: imapPool,
      // The action log holds the id each move gave the mail.
      movedTo: async (id) => (await repository.listActions(owner, { accountEmail: email, threadId: id, actions: ["ARCHIVE", "UNARCHIVE"], limit: 1 }))[0]?.messageId ?? null });
  }
  async function clientFor(owner: string, email: string, capability: ConnectorCapability = "MAIL_READ", foreground = false): Promise<GmailClient> {
    const imap = await imapClient(owner, email);
    if (imap) return imap;
    const google = options.google();
    if (!google?.googleConfigured) throw withMailCode(new SpaceConflictError("Google access is unavailable on this server."), "ACCOUNT");
    const token = await google.googleAccessToken(owner, email, capability).catch((error: unknown) => {
      const code = (error as { code?: unknown } | null)?.code;
      // Only a missing or revoked grant is the operator's to fix; a token refresh lost to the network (8/12 07:07-07:10) keeps its own reason.
      if (code !== "CONNECTOR_NEEDS_CONNECTION" && code !== "CONNECTOR_RECONNECT") {
        throw new SpaceConflictError(`Google gave no Gmail token for ${email} (${error instanceof Error ? error.message.slice(0, 200) : "unknown error"}); its access is still allowed.`);
      }
      throw withMailCode(new SpaceConflictError(`${email} has not allowed ${capability === "MAIL_ORGANIZE" ? "full Gmail access" : "reading its Gmail"} for Space. Allow it in Setup → Accounts.`), "ACCOUNT");
    });
    return createGmailClient({ accessToken: token, fetchImpl: options.gmailFetch, account: email, foreground });
  }
  /** The connector that answers invitations for `email`; names the re-consent when the account never allowed Google Calendar (12/11). */
  async function calendarAccess(owner: string, email: string) {
    const google = options.google();
    if (!google?.googleConfigured || !google.tool) throw new SpaceConflictError("Google Calendar is unavailable on this server.");
    const account = (await allowedAccounts(owner, null)).find((entry) => entry.email === email);
    if (!account?.capabilities.includes("CALENDAR")) {
      throw new SpaceConflictError(`${email} has not allowed Google Calendar for Space, so the copilot cannot answer invitations. Allow Gmail & Calendar again for it in Job Copilot Setup → Google account.`);
    }
    return google as MailCopilotGoogleAccess & Required<Pick<MailCopilotGoogleAccess, "tool">>;
  }
  /** The pane's accounts with Gmail read access, or the one named; refuses an account outside the pane. */
  /** The file parts of one of the account's messages (a Gmail draft holding a CV, say), as parsePayload lists them. */
  async function attachmentsOf(client: GmailClient, account: string, messageId: string) {
    const message = await client.message(messageId, "full").catch((error) => { throw gmailError(account, error); });
    return parsePayload(message.payload as Record<string, unknown> | undefined).attachments;
  }
  /** R12-5: a review or question the copilot's own memory forbids (scoped to the correspondent, or about the same words) is never raised. */
  async function refuseForbidden(owner: string, item: string, counterpart?: string, account?: string, scheduling = false, order?: string, review = false,
    draft?: ForbiddingDraft, threadId?: string, inboundText?: string): Promise<string | undefined> {
    const address = counterpart ? senderAddress(counterpart).toLowerCase() : undefined;
    const memory = await forbiddingMemory(async (query) => {
      const kept: MailCopilotMemory[] = [];
      for (const found of await repository.listMemory(owner, { query, kinds: ["FACT", "LESSON", "PREFERENCE"], contactEmail: address, domain: address ? senderDomain(address) : undefined })) {
        if (scheduling && await memoryKind(`${found.key ?? ""} ${found.text}`, options.classify) === "REJECTION_RULE") continue;
        kept.push(found);
      }
      return kept;
    }, rules, item, (found) => Boolean(address && (found.contactEmail || found.domain)),
      [address, account, threadId].filter((value): value is string => Boolean(value)), review, draft, inboundText);
    if (memory && !order) throw new SpaceConflictError(forbiddenByMemoryText("Mail Copilot", memory));
    return memory && order ? operatorOrderOverride(order, memory.id) : undefined;
  }
  /**
   * R12-6 (29/10 09:2x WIB: mailrev:exampleRev39 asked "approve only if you or someone will call" while mailmem:ayKBBtka7V3t said what to
   * write to example.invalid orders): a reply promising a call, a visit or a payment needs a memory about the recipient or the account that allows
   * it; else it is refused, naming the stored policy for that mail when one exists.
   */
  /** nous_msg:fe72e061 (Upwork 7/11): a mail to a site about its password or a reset while the stored sign-in works waits for the operator's order. */
  async function refuseWorkingSigninSupport(owner: string, draft: MailComposeInput, order?: string): Promise<void> {
    if (!options.siteSignin || !(await asksReset(`${draft.subject}\n${draft.text}`, options.classify))) return;
    for (const domain of new Set(draft.to.map((to) => senderDomain(senderAddress(to).toLowerCase())).filter((domain) => domain.includes(".")))) {
      const guard = resetRefusal(await options.siteSignin(owner, domain).catch(() => null), order);
      if (guard.refusal) throw new SpaceConflictError(`${guard.refusal} Nothing was recorded.`);
    }
  }
  /**
   * Operator 26/11 (nous_msg:c8000184, Space Memory c162dd24): «ποτέ δεν συνδυάζουμε σε κανένα πρόγραμμα, σε κανένα email τις 2 εταιρείες μεταξύ τους» —
   * one program could cancel both. Names and ids come from nous_programs (company-mix.ts); a company id not recorded in its program is not seen.
   */
  async function refuseMixedCompanies(owner: string, text: string, nothing = "Nothing was recorded."): Promise<void> {
    const named = companiesNamed(text, await options.programs?.(owner).catch(() => []) ?? [], NEVER_IN_ONE_MAIL);
    if (named.length > 1) throw new SpaceConflictError(`Refused: this mail names ${named.join(" and ")} (by name or by an id from their programs), and the operator's rule is `
      + "never to combine our companies in one mail, form or program to a provider (26/11 c162dd24, 18/12): both could be banned. Write one mail per company, "
      + `each from that company's own address. ${nothing}`);
  }
  /** Operator 18/12 (goal 401b115b): an agent's mail to someone outside our accounts is no test or probe and is in the recipient's language (third-party-quality.ts). */
  async function refuseThirdPartyIssue(client: GmailClient, draft: MailComposeInput, threadText: string | null | undefined, nothing: string, checkLanguage = true): Promise<void> {
    const probe = await mailProbeIssue(draft, options.classify);
    if (probe) throw new SpaceConflictError(`Refused: ${probe}. ${nothing}`);
    let issue = thirdPartyMailIssue(draft, threadText, checkLanguage);
    // A new mail has no thread to show the recipient's language: their last mail to us does (a Greek company on a .com domain, 18/12).
    const address = !threadText && issue ? senderAddress(draft.to[0] ?? "") : "";
    const [last] = address ? (await client.listMessages({ q: `from:${address}`, maxResults: 1 }).catch(() => ({ ids: [] }))).ids : [];
    const words = last ? await client.message(last, "metadata").then((message) => typeof message.snippet === "string" ? decodeHtmlEntities(message.snippet) : "", () => "") : "";
    if (words) issue = thirdPartyMailIssue(draft, words, checkLanguage);
    if (issue) throw new SpaceConflictError(`Refused: ${issue}. ${nothing}`);
  }
  async function refuseCommitment(owner: string, draft: MailComposeInput, scheduling = false): Promise<void> {
    // A thread that asks to arrange a call is answered with the call: that is the reply it asked for, not an outside promise.
    const act = await draftCommitment(draft.text, options.classify);
    if (!act || act === "NONE" || (scheduling && act === "CALL")) return;
    const recipient = senderAddress(draft.to[0] ?? "").toLowerCase();
    const domains = [...new Set([senderDomain(recipient), senderDomain(draft.account)].filter((domain) => domain.includes(".")))];
    const kinds: MailCopilotMemory["kind"][] = ["FACT", "LESSON", "PREFERENCE", "TEMPLATE"];
    // The memories naming the domains, and the recipient's and the account's own (the search reads no account).
    const about = [...await repository.listMemory(owner, { query: domains.join(" or "), kinds }),
      ...await repository.listMemory(owner, { contactEmail: recipient, domain: senderDomain(recipient), kinds })]
      .filter((memory) => memory.contactEmail === recipient || (memory.domain && domains.includes(memory.domain)) || memory.accountEmail === draft.account
        || domains.some((domain) => `${memory.key ?? ""} ${memory.text}`.toLowerCase().includes(domain)));
    if (await memoriesAllow(act, about.map((memory) => `${memory.key ?? ""} ${memory.text}`), options.classify)) return;
    const subject = new Set(draft.subject.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= 4));
    const overlap = (memory: MailCopilotMemory) => `${memory.key ?? ""} ${memory.text}`.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => subject.has(word)).length;
    const policy = about.sort((left, right) => overlap(right) - overlap(left))[0];
    throw new SpaceConflictError(`Not raised: the reply commits the operator to ${COMMITMENT_LABEL[act]}, and no memory for ${domains.join(" or ") || "this mail"} allows it. `
      + (policy ? `Write what ${policy.id} says for this mail instead: "${policy.text.replace(/\s+/g, " ").slice(0, 300)}". ` : "Leave the promise out, or ask the operator with space_mail_question_ask. ")
      + "Nothing was recorded.");
  }
  /** B (2/11): a reply a rule blocked brings Nous ONE line naming the thread and the rule; the draft watch names it again. */
  async function tellBlocked(owner: string, draft: MailComposeInput, error: unknown): Promise<void> {
    if (!(error instanceof SpaceConflictError)) return;
    const thread = `${draft.account}:${draft.threadId ?? draft.subject}`;
    blockedThreads.set(thread, error.message);
    if (toldUnsent.has(`blocked:${thread}`)) return;
    toldUnsent.add(`blocked:${thread}`);
    await Promise.resolve(options.notice?.(owner, `mail-send-blocked:${thread}`, `Mail Copilot reply blocked by policy, NOT sent: "${draft.subject}" → ${draft.to.join(", ")} (${draft.account}, thread ${draft.threadId ?? "new"}). `
      + `${error.message} Read the thread (space_mail_read ${draft.account} thread ${draft.threadId ?? "?"}): if the rule does not fit this mail, have the reply sent; never tell the operator it was answered.`, true)).catch(() => undefined);
  }
  /**
   * B (2/11: the Northwind/QNC reply sat as a Gmail draft 23:15-03:22 UTC while Nous told the operator it was answered): a draft the copilot made on a
   * thread that is not sent 15 minutes on (at once when a rule blocked its review), with no review open or rejected for it and still in Gmail, brings
   * Nous ONE line naming the thread, the draft and the block.
   */
  async function watchDrafts(owner: string): Promise<void> {
    if (!options.notice) return;
    const at = Date.parse(now());
    const events = await repository.listEvents(owner, { types: ["DRAFTED", "SENT", "REVIEW_REQUESTED", "REVIEW_DECIDED", "NOTE"], since: new Date(at - DRAFT_WATCH_MS).toISOString() });
    for (const draft of events.filter((event) => event.type === "DRAFTED" && typeof event.payload.draftId === "string" && event.accountEmail && event.threadId)) {
      const draftId = String(draft.payload.draftId);
      const block = blockedThreads.get(`${draft.accountEmail}:${draft.threadId}`);
      if (toldUnsent.has(`draft:${draftId}`) || (!block && at - Date.parse(draft.createdAt) < DRAFT_UNSENT_MS)) continue;
      const later = events.filter((event) => event.threadId === draft.threadId && event.createdAt >= draft.createdAt);
      const decided = new Map(later.filter((event) => event.type === "REVIEW_DECIDED").map((event) => [event.payload.reviewId, event.payload.decision]));
      if (later.some((event) => event.type === "SENT" || (event.type === "REVIEW_REQUESTED" && [undefined, "reject"].includes(decided.get(event.payload.reviewId) as string | undefined)))
        || events.some((event) => event.type === "NOTE" && event.payload.draftId === draftId && (event.payload.deleted || event.payload.unsentNoticed))) continue;
      // Sent or discarded in Gmail itself: Gmail no longer holds the draft.
      const gone = await clientFor(owner, draft.accountEmail!).then((client) => client.draftMessageId(draftId)).then(() => false, (error: unknown) => error instanceof GmailMailboxError && error.status === 404);
      toldUnsent.add(`draft:${draftId}`);
      if (gone) continue;
      const sent = await Promise.resolve(options.notice(owner, `mail-draft-unsent:${draftId}`, `Mail Copilot draft NOT sent: ${draftSummary(draft)} (${draft.accountEmail}, thread ${draft.threadId}, `
        + `draft ${draftId}) has sat unsent since ${draft.createdAt.slice(11, 16)} UTC with no review open for it. ${block ? `Its review was blocked: ${block} ` : ""}`
        + `Read the thread (space_mail_read ${draft.accountEmail} thread ${draft.threadId}), then have it sent (a review you or the operator approve) or deleted; until a sent message shows, never say it was answered.`, true)).then(() => true, () => false);
      // Persist once-per-draft notice so API restarts do not re-wake zero-tool INBOX turns for the same draft (2/12: 5 repeats, $0.86).
      if (sent) await repository.createEvent({ ownerUserId: owner, paneId: draft.paneId, runId: draft.runId, accountEmail: draft.accountEmail, threadId: draft.threadId,
        messageId: null, type: "NOTE", status: null, message: `Notified Nous of unsent draft ${draftId}`, payload: { draftId, unsentNoticed: true } }).catch(() => undefined);
    }
  }
  /**
   * Operator 26/11 ("check the drafts always, so a forgotten one goes out with the next check, and the spam folders for mail that went there by
   * mistake"): every sync offers the copilot each Gmail draft untouched 30 minutes (once per saved version, none with a review open on its thread)
   * and each Spam conversation (once; none the operator reported as spam) as TRIAGE items with `payload.folder`. Sending keeps the autonomy gate.
   */
  async function scanFolders(owner: string, pane: Pane, email: string, client: GmailClient): Promise<number> {
    const at = Date.parse(now());
    const since = new Date(at - FOLDER_SEEN_MS).toISOString();
    const events = await repository.listEvents(owner, { accountEmail: email, types: ["TRIAGE", "REVIEW_REQUESTED", "REVIEW_DECIDED"], since });
    const seen = new Set(events.filter((event) => event.type === "TRIAGE" && event.payload.folder === "DRAFT").map((event) => `DRAFT:${event.messageId}`));
    const offered = new Map<string, Set<string | null>>();
    const lastOffered = new Map<string, MailCopilotEvent>();
    for (const event of events) if (event.type === "TRIAGE" && event.payload.folder === "SPAM" && event.threadId) {
      offered.set(event.threadId, (offered.get(event.threadId) ?? new Set()).add(event.messageId));
      if (!lastOffered.has(event.threadId)) lastOffered.set(event.threadId, event);
    }
    const ownEvents = await repository.listEvents(owner, { accountEmail: email, types: ["DRAFTED", "NEEDS_USER"], since });
    const ownDrafts = new Map(ownEvents.filter((event) => event.type === "DRAFTED" && typeof event.payload.draftId === "string").map((event) => [String(event.payload.draftId), event.createdAt]));
    const decided = new Set(events.filter((event) => event.type === "REVIEW_DECIDED").map((event) => event.payload.reviewId));
    const reviewing = new Set(events.filter((event) => event.type === "REVIEW_REQUESTED" && !decided.has(event.payload.reviewId)).map((event) => event.threadId));
    const reported = new Set((await repository.listActions(owner, { accountEmail: email, actions: ["SPAM"], actors: ["OPERATOR"], since })).map((action) => action.threadId));
    let created = 0;
    let pageToken: string | undefined;
    const listed = new Set<string>();
    do {
      const page = await client.listDrafts(pageToken);
      for (const draft of page.drafts) {
        listed.add(draft.messageId);
        if (seen.has(`DRAFT:${draft.messageId}`) || reviewing.has(draft.threadId)) continue;
        // 2/12 (5 program drafts offered back as forgotten): the copilot's own draft is watched by watchDrafts, not offered as forgotten.
        const ours = ownDrafts.get(draft.id);
        if (ours && at - Date.parse(ours) < DRAFT_WATCH_MS) continue;
        const message = await client.message(draft.messageId, "metadata");
        const savedAt = iso(message.internalDate);
        if (!savedAt || at - Date.parse(savedAt) < DRAFT_IDLE_MS) continue;
        // The operator was already asked about this thread after the draft was saved: their answer comes first.
        if (ownEvents.some((event) => event.type === "NEEDS_USER" && event.threadId === draft.threadId && event.createdAt >= savedAt)) continue;
        const facts = ruleSubject(message);
        const to = header(headersOf(message), "To");
        await record(owner, { paneId: pane.id, type: "TRIAGE", status: "PENDING", accountEmail: email, threadId: draft.threadId, messageId: draft.messageId,
          message: `Unsent draft in Drafts (draft ${draft.id}, last saved ${savedAt.slice(0, 16)} UTC): ${facts.subject || "(no subject)"} → ${to || "no recipient"}. `
            + `If it is finished, send it (under ASSIST a review with attachmentsFrom: ${draft.messageId} when it carries files) and discard the draft once it went out (space_mail_delete draftId); `
            + "if it is unfinished or unclear, ask the operator; never send a half-written draft.",
          payload: { folder: "DRAFT", draftId: draft.id, subject: facts.subject, to, snippet: decodeHtmlEntities(String(message.snippet ?? "")).slice(0, 500), receivedAt: savedAt } });
        created += 1;
      }
      pageToken = page.nextPageToken ?? undefined;
    } while (pageToken);
    // A waiting draft item whose version Gmail no longer holds (sent or discarded in Gmail, or edited: its new version comes next) is closed, never sent twice.
    for (const item of events) if (item.type === "TRIAGE" && item.status === "PENDING" && item.payload.folder === "DRAFT" && item.messageId && !listed.has(item.messageId)) await repository.setItemStatus(owner, item.id, "DONE");
    // 2/12: a Spam thread offered before gets a second look only when it has mail of the last 2 days.
    // shortcut: mail that reached Spam during a sync outage longer than 2 days gets no second look; widen newer_than if outages run longer.
    const fresh = new Set<string>();
    if (offered.size) do {
      const page = await client.listThreads({ labelIds: ["SPAM"], q: "newer_than:2d", maxResults: 100, ...(pageToken ? { pageToken } : {}) });
      for (const id of page.ids) fresh.add(id);
      pageToken = page.nextPageToken ?? undefined;
    } while (pageToken);
    const campaign = await campaignSenders(owner);
    do {
      const page = await client.listThreads({ labelIds: ["SPAM"], maxResults: 100, ...(pageToken ? { pageToken } : {}) });
      for (const id of page.ids) {
        // 11/12 operator («110 spam», yes to trashing junk): a thread still in Spam an hour after its offer comes again, so junk left there under the old rule goes to the Trash.
        const last = lastOffered.get(id);
        const stale = !!last && last.status === "DONE" && Date.parse(last.createdAt) < at - RECHECK_UNHANDLED_MS;
        const before = stale ? undefined : offered.get(id);
        if (reported.has(id) || (before && !fresh.has(id))) continue;
        const raw = await client.thread(id, "metadata", ["From", "To", "Subject", "Date", ...AUTOMATED_MAIL_HEADERS]);
        const thread = await threadSummary(email, raw);
        // 11/12: the copilot trashed seed copies from Spam, which read as clean afterwards; our own campaign mail stays where Gmail put it.
        if (!thread || (campaign.has(thread.from.address.toLowerCase()) && campaignHeader((raw.messages as GmailJson[] | undefined)?.at(-1))
          && !(await arrivalSignal({ from: thread.from.address, subject: thread.subject, snippet: thread.snippet }, options.classify)).surface)) continue;
        // Offered again only for new mail from someone else in a thread we wrote in or from a known correspondent; junk and phishing stay out.
        const why = !before ? null : before.has(thread.messageId) || thread.newestLabelIds?.includes("SENT") ? false
          : thread.labelIds.includes("SENT") ? "we wrote in this thread"
            : thread.automated ? false : await knownCorrespondent(owner, thread.from.address.toLowerCase()).catch(() => null) ?? false;
        if (why === false) continue;
        await record(owner, { paneId: pane.id, type: "TRIAGE", status: "PENDING", accountEmail: email, threadId: id, messageId: thread.messageId,
          message: `${why ? `New mail in a Spam conversation offered before (${why})` : "In Spam"}: ${thread.subject || "(no subject)"} from ${thread.from.name || thread.from.address}. `
            + "Real mail that Gmail took for spam (a person, a known correspondent, "
            + "a service the operator uses; never phishing) goes back to the inbox with space_mail_not_spam and is then handled like any inbox mail; junk and phishing go to the Trash with space_mail_trash (report skipped).",
          payload: { folder: "SPAM", from: thread.from, subject: thread.subject, snippet: thread.snippet, labelIds: thread.labelIds, receivedAt: thread.receivedAt, ...(why ? { again: why } : {}) } });
        created += 1;
      }
      pageToken = page.nextPageToken ?? undefined;
    } while (pageToken);
    return created;
  }
  async function mailAccounts(owner: string, pane: Pane | null, account: string): Promise<string[]> {
    const accounts = (await allowedAccounts(owner, pane)).filter((entry) => entry.inPane && entry.capabilities.includes("MAIL_READ"));
    if (account === "all") return accounts.map((entry) => entry.email);
    if (!accounts.some((entry) => entry.email === account)) throw withMailCode(new SpaceConflictError(`${account} is not a mail account of this pane.`), "NOT_MAIL_ACCOUNT");
    return [account];
  }

  async function threadSummary(account: string, thread: GmailJson): Promise<MailThreadSummary | null> {
    const messages = (thread.messages as GmailJson[] | undefined) ?? [];
    const newest = messages[messages.length - 1];
    if (!newest) return null;
    const labels = new Set(messages.flatMap((message) => (message.labelIds as string[] | undefined) ?? []));
    const headers = (newest.payload as { headers?: unknown } | undefined)?.headers;
    const first = messages[0]!;
    const hasAttachment = messages.some((message) => {
      const parts = ((message.payload as { parts?: Array<{ filename?: string }> } | undefined)?.parts ?? []);
      return parts.some((part) => part.filename);
    });
    return {
      account, threadId: String(thread.id ?? newest.threadId ?? ""), messageId: String(newest.id ?? ""),
      from: parseParticipants(header(headers, "From"))[0] ?? { name: "", address: "" },
      subject: header((first.payload as { headers?: unknown } | undefined)?.headers, "Subject").slice(0, 1000),
      snippet: decodeHtmlEntities(String(newest.snippet ?? "")).slice(0, 500), receivedAt: iso(newest.internalDate),
      unread: labels.has("UNREAD"), starred: labels.has("STARRED"), hasAttachment, messageCount: messages.length,
      labelIds: [...labels], newestLabelIds: (newest.labelIds as string[] | undefined) ?? [], automated: automatedMail(newest)
    };
  }

  function toMessage(account: string, message: GmailJson, loadImages: boolean): MailMessage {
    const payload = message.payload as Record<string, unknown> | undefined;
    const headers = (payload as { headers?: unknown } | undefined)?.headers;
    const parsed = parsePayload(payload);
    const messageId = String(message.id ?? "");
    const byCid = new Map(parsed.attachments.filter((attachment) => attachment.contentId).map((attachment) => [attachment.contentId!, attachment.attachmentId]));
    const sanitized = parsed.html ? sanitizeMailHtml(parsed.html, { loadImages, cidUrl: (cid) => {
      const attachmentId = byCid.get(cid);
      return attachmentId ? `/api/mail-copilot/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}?account=${encodeURIComponent(account)}&inline=1` : null;
    } }) : null;
    const labelIds = (message.labelIds as string[] | undefined) ?? [];
    const bounce = deliveryReport(message);
    return {
      ...(bounce ? { bounce } : {}), account, messageId, threadId: String(message.threadId ?? ""),
      from: parseParticipants(header(headers, "From"))[0] ?? { name: "", address: "" },
      to: parseParticipants(header(headers, "To")), cc: parseParticipants(header(headers, "Cc")), replyTo: parseParticipants(header(headers, "Reply-To")),
      subject: header(headers, "Subject").slice(0, 1000), receivedAt: iso(message.internalDate),
      rfcMessageId: header(headers, "Message-ID").slice(0, 1000) || null, references: header(headers, "References") || null,
      labelIds, unread: labelIds.includes("UNREAD"), starred: labelIds.includes("STARRED"),
      text: parsed.text, html: sanitized?.html ?? null, blockedImages: sanitized?.blockedImages ?? false, attachments: parsed.attachments
    };
  }

  const RULE_ACTION_FOR: Record<string, MailRule["action"]["type"]> = { send: "REPLY" };
  /**
   * The gate on what the copilot sends (organizing is never gated). ASSIST: the agent drafts and asks. RULES: only
   * under an approved rule of the owner that names this action and matches the message (the rule's use is recorded).
   * FULL: on its own judgement.
   */
  type GateContext = { paneId: string | null; accountEmail: string | null; threadId: string | null; messageId?: string | null };
  async function authorize(owner: string, pane: Pane | null, action: string, ruleId: string | undefined, subject: () => Promise<MailRuleSubject | null>, context: GateContext): Promise<void> {
    const autonomy = paneSettings(pane).autonomy;
    if (autonomy === "FULL") return;
    if (autonomy === "ASSIST") throw new SpaceConflictError(`MAIL_NEEDS_REVIEW: autonomy is Assist, so the copilot cannot ${action} on its own; ask with space_mail_review_request.`);
    if (!ruleId) throw new SpaceConflictError(`MAIL_NEEDS_REVIEW: autonomy is Rules; name the approved rule (ruleId) that covers ${action}, or ask with space_mail_review_request.`);
    const rule = await repository.getRule(owner, ruleId);
    if (!rule || rule.status !== "APPROVED") throw new SpaceConflictError(`MAIL_NEEDS_REVIEW: rule ${ruleId} is not an approved rule of the operator.`);
    if (rule.accountEmail && context.accountEmail && rule.accountEmail !== context.accountEmail) throw new SpaceConflictError(`MAIL_NEEDS_REVIEW: rule "${rule.name}" belongs to ${rule.accountEmail}.`);
    if (rule.action.type !== RULE_ACTION_FOR[action]) throw new SpaceConflictError(`MAIL_NEEDS_REVIEW: rule "${rule.name}" allows ${rule.action.type}, not ${action}.`);
    const facts = await subject();
    if (!facts || !mailRuleMatches(rule.condition, facts)) throw new SpaceConflictError(`MAIL_NEEDS_REVIEW: rule "${rule.name}" does not match this message; ask with space_mail_review_request.`);
    await repository.updateRule(owner, rule.id, { appliedCount: rule.appliedCount + 1, lastAppliedAt: now() });
    await record(owner, { ...context, type: "RULE_APPLIED", message: `Rule "${rule.name}" let the copilot ${action}`, payload: { ruleId: rule.id, action } });
  }
  /** The facts a rule is checked against, from a message's metadata. Gmail's metadata format carries no parts, so attachments read false here. */
  /**
   * Plan clipboard:CHtRG1NBudx_ 3.3 (the copilot asked the operator about mail its own rule covered): before needs_user, the approved rules that
   * match the mail and the memories that answer the ask come back, nothing recorded; the copilot applies one and says why, or reports again with afterRules.
   */
  async function refuseCoveredAsk(owner: string, item: MailCopilotEvent, ask: string): Promise<void> {
    const email = item.accountEmail;
    const client = email && item.threadId ? await clientFor(owner, email).catch(() => null) : null;
    const thread = client ? await client.thread(item.threadId!, "metadata").catch(() => null) : null;
    const message = thread ? correspondent((thread.messages as GmailJson[] | undefined) ?? [], await mine(owner, email!)) : null;
    const facts = message ? ruleSubject(message) : null;
    const rules = facts ? (await repository.listRules(owner, { status: ["APPROVED"], accountEmail: email })).filter((rule) => (rule.accountEmail === null || rule.accountEmail === email) && mailRuleMatches(rule.condition, facts)) : [];
    const memories = await questionMemoryHits((query) => repository.listMemory(owner, { query, kinds: ["CONTACT", "FACT", "LESSON", "PREFERENCE"] }), ask);
    if (!rules.length && !memories.length) return;
    throw new SpaceConflictError("Not recorded, nothing asked: your own rules and memory may already cover this mail."
      + (rules.length ? ` Approved rules that match it: ${rules.map((rule) => `${rule.id} "${rule.name}" (${rule.action.type})`).join("; ")}.` : "")
      + (memories.length ? ` Memories: ${memories.map((memory) => `${memory.id}: ${memory.text}`).join("; ")}.` : "")
      + " Apply the one that fits (name its ruleId, or memoryIds) and report that outcome with why in the summary; only if none fits, report needs_user again with afterRules: true and say in why what they miss.");
  }
  function ruleSubject(message: GmailJson): MailRuleSubject {
    const headers = headersOf(message);
    const parts = ((message.payload as { parts?: Array<{ filename?: string }> } | undefined)?.parts ?? []);
    return { from: header(headers, "From"), subject: header(headers, "Subject"), labelIds: (message.labelIds as string[] | undefined) ?? [], hasAttachment: parts.some((part) => part.filename) };
  }
  /** The message a conversation is about: the newest one someone else sent (the operator's own reply is not the correspondent). */
  /** The account and every address the owner sends as: never the correspondent (13/11 cbc40ebc: a reply from the send-as alias space_owner@ was logged as the correspondent, so the Score never saw the Vultr send). */
  const campaignSenders = async (owner: string) => new Set((await options.campaignSenders?.(owner).catch(() => []) ?? []).map((address) => address.toLowerCase()));
  const mine = async (owner: string, account: string) => new Set([account, ...await ownAddresses(owner)].map((address) => address.toLowerCase()));
  /** The address a reply goes from, and why it may not go at all (corporate rule f5bcfe1b); `send` and `requestReview` ask the same. */
  async function replySender(owner: string, client: GmailClient, input: MailComposeInput, original: GmailJson | null) {
    const chosen = await chooseReplySender(owner, client, input, original);
    // Operator 19/12 (BytePlus): a mail for one of our companies never goes from another company's domain, whoever approves it.
    const { companies } = chosen;
    if (fitsCompanies(chosen.sender.from, companies)) return chosen;
    const domains = companyDomains(companies);
    const held = domainCompanies(chosen.sender.from).join("/");
    return { ...chosen, unsendable: { address: null, company: true, why: `This mail speaks for ${companies.join("/") || "none of our companies"}, and ${chosen.sender.from} ${held ? `is ${held}'s address` : "may send for no company"}: `
      + "the operator's rule is that each company writes only from its own domain (19/12), as a program open once per company could cancel both.",
      remedy: domains.length ? `send it from ${companies.join("/")}'s address (${domains.map((domain) => `@${domain}`).join(", ")}), with that address added under Gmail's "Send mail as" if needed.`
        : `${companies.join("/") || "this company"} has no address of its own until its new site (operator 19/12): nothing is sent for it; ask the operator.` } };
  }
  async function chooseReplySender(owner: string, client: GmailClient, input: MailComposeInput, original: GmailJson | null) {
    // A draft that names its thread but no message answers the thread's newest mail from someone else (mailrev:exampleRev15: AWS mail written to
    // space_owner@spaceapp.example went out from Gmail's default space_mailbox_2@gmail.com).
    // Our own mail in the thread (Gmail's SENT label, or a From we send as) is never the one answered: its To is a third party, not us
    // (mailrev:exampleRev18, 21/11: space_owner@spaceapp.example's mail to inceptionprogram@nvidia.com was read as written to NVIDIA).
    let answered = (original?.payload as { headers?: unknown } | undefined)?.headers;
    let ourFrom: string | null = null;
    const threadId = input.threadId ?? (typeof original?.threadId === "string" ? original.threadId : null);
    if (threadId) {
      const own = await mine(owner, input.account);
      const fromOf = (message: GmailJson) => senderAddress(header(headersOf(message), "From"));
      const ours = (message: GmailJson) => own.has(fromOf(message)) || ((message.labelIds as string[] | undefined) ?? []).includes("SENT");
      if (!original || ours(original)) {
        const thread = await client.thread(threadId, "metadata").catch((error) => { throw gmailError(input.account, error); });
        const messages = [...((thread.messages as GmailJson[] | undefined) ?? [])].reverse();
        ourFrom = messages.filter(ours).map(fromOf).find((address) => address && !sharedMail(address)) ?? null;
        const other = messages.find((message) => !ours(message));
        answered = other ? headersOf(await client.message(String(other.id), "metadata").catch((error) => { throw gmailError(input.account, error); })) : undefined;
      }
    }
    const known = await establishedSender(owner, input, threadId ?? undefined);
    if (known.from || known.candidates.length) {
      const alias = known.from === input.account.toLowerCase() ? { email: known.from, name: "" } : (await client.sendAs().catch(() => [])).find((entry) => entry.email === known.from);
      const sender = alias ? { from: alias.email, ...(alias.name ? { fromName: alias.name } : {}) } : (await senderFor(client, input.account, answered, ourFrom)).sender;
      return { sender, reason: known.reason, companies: known.companies, unsendable: alias ? null : known.from
        ? { address: known.from, why: `${known.from} is the address this counterpart knows us by (${known.reason}), and ${input.account} cannot send as it.`, remedy: `add ${known.from} under Gmail's "Send mail as" for ${input.account}, or send from ${known.from}'s own account.` }
        : { why: `${known.reason} The From is not clear.`, remedy: `the operator says which of ${known.candidates.join(", ")} this counterpart knows us by, and the program's account is corrected to it.` } };
    }
    const { sender, unsendable } = await senderFor(client, input.account, answered, ourFrom);
    return { sender, reason: null, companies: known.companies, unsendable: unsendable ? { address: unsendable,
      why: `This thread was written ${ourFrom ? "from" : "to"} ${unsendable}, which ${input.account} cannot send as; sending from ${sender.from} would break the rule to send only from corporate addresses.`,
      remedy: `add ${unsendable} under Gmail's "Send mail as" for ${input.account}, or send from ${unsendable}'s own route.` } : null };
  }
  /** An earlier review of this very mail (account, thread, answered message, recipients, subject, text) still open or sent; a rejected one may be raised again. */
  async function sameReview(owner: string, draft: MailComposeInput): Promise<{ reviewId: string; sentAt: string | null; operatorReads?: string } | null> {
    const key = (value: MailComposeInput) => JSON.stringify([value.account.toLowerCase(), value.threadId ?? null, ...[value.to, value.cc ?? [], value.bcc ?? []].map((list) => list.map((address) => address.toLowerCase()).sort()),
      value.inReplyToMessageId ?? null, value.subject.trim(), value.text.replace(/\s+/g, " ").trim()]);
    const events = await repository.listEvents(owner, { accountEmail: draft.account, types: ["REVIEW_REQUESTED", "REVIEW_DECIDED"] });
    const decided = new Map(events.filter((event) => event.type === "REVIEW_DECIDED").map((event) => [event.payload.reviewId, event]));
    for (const event of events) {
      if (event.type !== "REVIEW_REQUESTED" || !event.payload.draft || key(event.payload.draft as MailComposeInput) !== key(draft)) continue;
      const decision = decided.get(event.payload.reviewId);
      if (!decision) return { reviewId: String(event.payload.reviewId), sentAt: null, ...(event.payload.operatorReads ? { operatorReads: String(event.payload.operatorReads) } : {}) };
      if (decision.payload.sent) return { reviewId: String(event.payload.reviewId), sentAt: decision.createdAt };
    }
    return null;
  }
  /**
   * 3/12 REVIEW (Sproutcamp 1/12: mailrev:exampleRev14 said "Replaces mailrev:exampleRev28"; the short draft's card kept "Approve" 10 h until the operator
   * declined it): an open review the new one names in `replaces`, on the same thread or to the same recipients, closes as superseded (no ledger answer).
   */
  /** A DRAFTED event's subject → recipients; rows before Φ3 (18) carry no summary and show their whole line. */
  function draftSummary(event: { message: string; payload: Record<string, unknown> }): string {
    return typeof event.payload.summary === "string" ? event.payload.summary : event.message;
  }
  async function supersedeReplaced(owner: string, pane: Pane, draft: MailComposeInput, replaces: readonly string[], reviewId: string): Promise<void> {
    const named = new Set(replaces);
    if (!named.size) return;
    const recipients = (value: MailComposeInput) => value.to.map((address) => address.toLowerCase()).sort().join(",");
    const events = await repository.listEvents(owner, { accountEmail: draft.account, types: ["REVIEW_REQUESTED", "REVIEW_DECIDED"] });
    const decided = new Set(events.filter((event) => event.type === "REVIEW_DECIDED").map((event) => event.payload.reviewId));
    for (const old of events) {
      const oldDraft = old.payload.draft as MailComposeInput | undefined;
      if (old.type !== "REVIEW_REQUESTED" || !named.has(String(old.payload.reviewId)) || decided.has(old.payload.reviewId) || !oldDraft) continue;
      if (!(draft.threadId && old.threadId === draft.threadId) && recipients(oldDraft) !== recipients(draft)) continue;
      await record(owner, { paneId: pane.id, type: "REVIEW_DECIDED", accountEmail: old.accountEmail, threadId: old.threadId, message: `Replaced by ${reviewId}; nothing was sent`,
        payload: { reviewId: old.payload.reviewId, decision: "superseded", note: `Replaced by ${reviewId}`, sent: null, replacedBy: reviewId } });
    }
  }
  /** The address the recipients know us by, from programs, site sign-ins, the recorded history and every readable mailbox's history with them. */
  async function establishedSender(owner: string, input: MailComposeInput, threadId?: string) {
    const ours = await mine(owner, input.account);
    const targets = counterparts(input.to).filter((target) => ![...ours].some((address) => address === target || address.endsWith(`@${target}`)));
    if (!targets.length) return { ...resolveSender([]), companies: [] as string[] };
    const programs = await options.programs?.(owner).catch(() => []) ?? [];
    const signins = await Promise.all(targets.filter((target) => !target.includes("@")).map((domain) => options.siteSignin?.(owner, domain).catch(() => null) ?? null));
    const accounts = (await allowedAccounts(owner, null)).filter((account) => account.capabilities.includes("MAIL_READ"));
    // The thread may sit in another mailbox than the From (founders@nouscloud.example composes a reply to a thread in a connected Gmail); a foreign id just reads nothing.
    const history = await mapLimited(accounts, 4, async (account) => historyEvidence(await clientFor(owner, account.email), account.email, ours, targets, threadId, options.classify).catch(() => []));
    const recorded = await catalogEvidence(await options.senderHistory?.().catch(() => null) ?? null, targets, undefined, options.classify);
    const companies = mailCompanies(programs, threadId, `${input.subject}\n${input.text}`, history.flat());
    const evidence = [...programEvidence(programs, targets, threadId), ...signins.flatMap(signinEvidence), ...recorded, ...history.flat()];
    return { ...resolveSender(evidence.filter((row) => fitsCompanies(row.address, companies)), input.to, input.account), companies };
  }
  /** Why sending this draft would fail at the send (no "Send mail as" route for its thread's corporate address), null when it would go. */
  /** The From a send of `draft` uses (replySender) and why it cannot go, null when it can. */
  async function draftSender(owner: string, draft: MailComposeInput): Promise<{ from: string; unsendable: string | null; need?: string }> {
    const client = await clientFor(owner, draft.account);
    const original = draft.inReplyToMessageId ? await client.message(draft.inReplyToMessageId, "metadata").catch((error) => { throw gmailError(draft.account, error); }) : null;
    if (reviewedReply(owner, draft)?.route === "gmail") return { from: draft.account, unsendable: null };
    const { sender, unsendable } = await replySender(owner, client, draft, original);
    return { from: sender.from, unsendable: unsendable ? `${unsendable.why} Add the route: ${unsendable.remedy}` : null,
      ...(unsendable && "address" in unsendable && unsendable.address ? { need: unsendable.address } : {}) };
  }
  /** The From a review's card shows; the send resolves its own. Kept 10 minutes like ownAddresses: every mailbox is searched for it, and one card was opened 44 times in a day (22/12). */
  const shown = new Map<string, { at: number; from: Promise<string> }>();
  function shownFrom(owner: string, reviewId: string, draft: MailComposeInput): Promise<string> {
    for (const [id, entry] of shown) if (Date.parse(now()) - entry.at >= 10 * 60_000) shown.delete(id);
    const kept = shown.get(reviewId);
    if (kept) return kept.from;
    const from = (async () => {
      const client = await clientFor(owner, draft.account);
      const original = draft.inReplyToMessageId ? await client.message(draft.inReplyToMessageId, "metadata") : null;
      const { sender, unsendable } = await replySender(owner, client, draft, original);
      if (!unsendable) return sender.from;
      shown.delete(reviewId); // a "Send mail as" added since shows on the next open
      return `${sender.from} (cannot send: ${unsendable.why})`;
    })().catch(() => { shown.delete(reviewId); return `${draft.account} (sender not checked: Gmail unreachable)`; });
    shown.set(reviewId, { at: Date.parse(now()), from });
    return from;
  }
  async function draftUnsendable(owner: string, draft: MailComposeInput): Promise<string | null> {
    return (await draftSender(owner, draft)).unsendable;
  }
  function correspondent(messages: GmailJson[], own: ReadonlySet<string>): GmailJson | null {
    return [...messages].reverse().find((message) => !own.has(senderAddress(header(headersOf(message), "From")))) ?? messages.at(-1) ?? null;
  }
  /** The agent's archive, trash or move of a shape the operator restored RESTORE_GUARD_MIN+ times (any account, LEARN_WINDOW_MS) is refused; it only blocks. */
  async function refuseRestoredShape(owner: string, client: GmailClient, account: string, threadId: string): Promise<void> {
    const refusal = await restoredShape(owner, client, account, threadId);
    if (refusal) throw withHoldCode(new SpaceConflictError(`Not moved out of the inbox: ${refusal}. Leave it in the inbox; report needs_user if it waits on the operator, else skipped. Nothing was changed.`), "OPERATOR_RESTORED");
  }
  /** Only ordinary mail waits, the oldest (`waiting` is newest first) for less than the hold. */
  const heldForCompany = (waiting: MailCopilotEvent[]) => waiting.length > 0 && !waiting.some(urgentItem) && Date.parse(now()) - Date.parse(waiting.at(-1)!.createdAt) < NEW_MAIL_HOLD_MS;
  /** The copilot's own settled decision: this sender and subject shape archived every time, never raised, answered or filed otherwise by anyone. */
  async function settledArchive(owner: string, account: string, address: string, subject: string): Promise<boolean> {
    const key = mailSubjectKey(subject), since = new Date(Date.parse(now()) - SETTLED_WINDOW_MS).toISOString();
    if (!address || !key) return false;
    const log = (await repository.listActions(owner, { accountEmail: account, fromAddress: address, since })).filter((row) => row.subjectKey === key);
    if (log.some((row) => !["ARCHIVE", "TRASH", ...(row.actor === "OPERATOR" ? ["DELETE"] : [])].includes(row.action))) return false;
    if (new Set(log.filter((row) => row.actor === "AGENT" && row.action === "ARCHIVE").map((row) => row.threadId)).size < SETTLED_ARCHIVES) return false;
    const events = await repository.listEvents(owner, { accountEmail: account, types: ["MAIL_RECEIVED", "TRIAGE", "FIX_REQUESTED", "NEEDS_USER", "REPLIED", "DRAFTED", "QUESTION", "REVIEW_REQUESTED"], since });
    const threads = new Set([...log.map((row) => row.threadId), ...events.filter((event) => (event.payload.from as { address?: string } | undefined)?.address?.toLowerCase() === address
      && mailSubjectKey(String(event.payload.subject ?? "")) === key).map((event) => event.threadId)]);
    return !events.some((event) => event.type !== "MAIL_RECEIVED" && event.type !== "TRIAGE" && threads.has(event.threadId!));
  }
  /** Why the operator keeps this thread's shape in the inbox, or null; itemContext tells the agent before it tries. */
  async function restoredShape(owner: string, client: GmailClient, account: string, threadId: string): Promise<string | null> {
    const list = await client.thread(threadId, "metadata").then((thread) => (thread.messages as GmailJson[] | undefined) ?? [], () => []);
    const message = correspondent(list, await mine(owner, account));
    if (!message) return null;
    const facts = ruleSubject(message), address = senderAddress(facts.from), key = mailSubjectKey(facts.subject);
    if (!address.includes("@") || !key) return null;
    const domain = senderDomain(address), since = new Date(Date.parse(now()) - LEARN_WINDOW_MS).toISOString();
    const restores = (await repository.listActions(owner, { fromDomain: domain, actions: RESTORES, actors: ["OPERATOR"], since })).filter((row) => restoredShapeCovers(row.subjectKey, key));
    if (restores.length < RESTORE_GUARD_MIN) return null;
    return `the operator brought mail from ${domain} shaped "${key}" back ${restores.length} times `
      + `(${restores.map((row) => `${row.action} ${row.occurredAt.slice(0, 10)}`).join(", ")})`;
  }
  /** One row of the per-account action log; a failed write never fails the action itself. */
  async function logAction(owner: string, input: { accountEmail: string; threadId: string; messageId?: string | null; action: MailOperatorAction; labelIds?: string[]; facts: Pick<MailRuleSubject, "from" | "subject"> | null;
    actor: MailActionRecord["actor"]; source: MailActionRecord["source"]; ruleId?: string | null; occurredAt?: string }): Promise<MailActionRecord | null> {
    const address = input.facts ? senderAddress(input.facts.from) : "";
    return repository.recordAction({ ownerUserId: owner, accountEmail: input.accountEmail, threadId: input.threadId, messageId: input.messageId ?? null, action: input.action, labelIds: input.labelIds ?? [],
      fromAddress: address.includes("@") ? address.slice(0, 320) : null, fromDomain: address.includes("@") ? senderDomain(address).slice(0, 200) : null,
      subject: input.facts ? input.facts.subject.slice(0, 1000) : null, subjectKey: input.facts ? mailSubjectKey(input.facts.subject) || null : null,
      actor: input.actor, source: input.source, ruleId: input.ruleId ?? null, ...(input.occurredAt ? { occurredAt: input.occurredAt } : {}) }).catch(() => null);
  }
  /**
   * What the operator did in Gmail web, on the phone or in another client, read from history: one action log row
   * per thread and action, with the correspondent and subject. Space's own writes (the pane, the copilot, Job
   * Copilot's filing) are already in the log or carry Job Copilot's labels, so they are not counted twice.
   */
  async function learnFromHistory(owner: string, email: string, client: GmailClient, entries: GmailHistoryEntry[], paneId: string | null): Promise<number> {
    const changes = netThreadChanges(entries).filter((change) => classifyThreadChange(change).length);
    if (!changes.length) return 0;
    const ignored = changes.some((change) => [...change.added, ...change.removed].some((label) => label.startsWith("Label_")))
      ? new Set((await client.labels()).filter((label) => label.name.startsWith(JOB_COPILOT_LABEL_PREFIX)).map((label) => label.id)) : new Set<string>();
    const since = new Date(Date.parse(now()) - SPACE_WRITE_WINDOW_MS).toISOString();
    const rows: MailActionRecord[] = [];
    const logged = await mapLimited(changes, 4, async (change): Promise<number> => {
      const recent = await repository.listActions(owner, { accountEmail: email, threadId: change.threadId, since });
      const job = jobLabelChange(change, ignored);
      if (job.added.length || job.removed.length) return logJobFiling(owner, email, client, change.threadId, job, recent);
      const fresh = classifyThreadChange(change, ignored).filter((entry) => !recent.some((row) => spaceWroteIt(row, entry.action)));
      if (!fresh.length) return 0;
      let facts: MailRuleSubject | null;
      let messages: GmailJson[] = [];
      let own: ReadonlySet<string> = new Set([email]);
      if (change.deleted) {
        // A deleted message has no metadata left; the log or the new-mail event still knows who sent it.
        const known = (await repository.listActions(owner, { accountEmail: email, threadId: change.threadId, limit: 1 }))[0];
        const received = known ? null : (await repository.listEvents(owner, { accountEmail: email, threadId: change.threadId, types: ["MAIL_RECEIVED"], limit: 1 }))[0];
        const from = known?.fromAddress ?? String((received?.payload.from as { address?: string } | undefined)?.address ?? "");
        facts = from || known?.subject || received ? { from, subject: known?.subject ?? String(received?.payload.subject ?? ""), labelIds: [], hasAttachment: false } : null;
        // A deleted message Space never saw (a draft, mail older than the log) says nothing about the operator's habits.
        if (!facts) return 0;
      } else {
        messages = await client.thread(change.threadId, "metadata").then((thread) => (thread.messages as GmailJson[] | undefined) ?? [], () => []);
        const message = correspondent(messages, own = await mine(owner, email));
        facts = message ? ruleSubject(message) : null;
      }
      let count = 0;
      for (const entry of fresh) {
        let action = entry.action;
        let messageId: string | null = null;
        if (action === "REPLY") {
          // A sent message is a reply or a forward of someone's mail; a new message of the operator's own is no action on mail.
          const sent = messages.find((message) => change.sent.includes(String(message.id ?? "")));
          const answered = messages.some((message) => !own.has(senderAddress(header(headersOf(message), "From"))));
          if (sent && forwards(["To", "Cc"].map((name) => header(headersOf(sent), name)), messages.filter((message) => !change.sent.includes(String(message.id ?? ""))), own)) action = "FORWARD";
          else if (!answered) continue;
          messageId = sent ? String(sent.id ?? "") || null : null;
        }
        const row = await logAction(owner, { accountEmail: email, threadId: change.threadId, messageId, action, labelIds: entry.labelIds, facts, actor: "OPERATOR", source: "GMAIL" });
        if (!row) continue;
        count += 1;
        rows.push(row);
        if (HANDLES_MAIL.has(row.action)) await closeHandledItems(owner, email, change.threadId).catch(() => undefined);
      }
      return count;
    });
    // Learned one row at a time: parallel learning saw the same habit twice and made two identical rules (bulk deletes, 5/12).
    for (const row of rows) await learnRules(owner, row, paneId).catch(() => undefined);
    return logged.reduce((sum, count) => sum + count, 0);
  }
  /**
   * Job Copilot's filing (its triage, its one-label rule) seen in history, as the thread's label history (actor SPACE): only the
   * labels no row of the last minutes already holds (the operator's own Move to a Job Applications label is recorded by the pane).
   */
  async function logJobFiling(owner: string, email: string, client: GmailClient, threadId: string, job: { added: string[]; removed: string[] }, recent: MailActionRecord[]): Promise<number> {
    const held = (actions: MailOperatorAction[], label: string) => recent.some((row) => actions.includes(row.action) && row.labelIds.includes(label));
    const changes = [["LABEL", job.added.filter((label) => !held(["LABEL", "MOVE"], label))], ["UNLABEL", job.removed.filter((label) => !held(["UNLABEL"], label))]] as const;
    if (changes.every(([, labels]) => !labels.length)) return 0;
    const message = correspondent(await client.thread(threadId, "metadata").then((thread) => (thread.messages as GmailJson[] | undefined) ?? [], () => []), await mine(owner, email));
    let count = 0;
    for (const [action, labelIds] of changes) {
      if (labelIds.length && await logAction(owner, { accountEmail: email, threadId, action, labelIds, facts: message ? ruleSubject(message) : null, actor: "SPACE", source: "GMAIL" })) count += 1;
    }
    return count;
  }
  /**
   * One step of the first look at an account's mailbox: where each conversation of the last 30 days ended up says
   * what the operator does with that kind of mail (trash, a label without the inbox = moved, out of the inbox =
   * archived, starred). Rows are BACKFILL: an inbox-skipping Gmail filter looks like an archive, so they are hints
   * for the copilot and never make a rule. Continues through `backfillPageToken`; done when the window is read.
   */
  async function backfillStep(owner: string, email: string, client: GmailClient, pageToken: string | null): Promise<number> {
    const page = await client.listThreads({ q: BACKFILL_QUERY, pageToken: pageToken ?? undefined, maxResults: BACKFILL_THREADS_PER_TICK });
    const userLabels = await client.labels();
    const jobLabels = new Set(userLabels.filter((label) => label.name.startsWith(JOB_COPILOT_LABEL_PREFIX)).map((label) => label.id));
    const counts = await mapLimited(page.ids, 4, async (threadId): Promise<number> => {
      const messages = await client.thread(threadId, "metadata").then((thread) => (thread.messages as GmailJson[] | undefined) ?? [], () => []);
      const own = await mine(owner, email);
      const message = correspondent(messages, own);
      // Conversations only of the operator's own mail say nothing about how they handle mail they receive.
      if (!message || own.has(senderAddress(header(headersOf(message), "From")))) return 0;
      const labels = new Set(messages.flatMap((entry) => (entry.labelIds as string[] | undefined) ?? []));
      const filed = [...labels].filter((label) => /^Label_\d+$/.test(label) && !jobLabels.has(label));
      const actions: Array<{ action: MailOperatorAction; labelIds: string[] }> = [];
      if (labels.has("TRASH")) actions.push({ action: "TRASH", labelIds: [] });
      else if (filed.length) actions.push({ action: labels.has("INBOX") ? "LABEL" : "MOVE", labelIds: filed });
      else if (!labels.has("INBOX") && ![...labels].some((label) => jobLabels.has(label))) actions.push({ action: "ARCHIVE", labelIds: [] });
      if (labels.has("STARRED")) actions.push({ action: "STAR", labelIds: [] });
      const occurredAt = iso(messages.at(-1)?.internalDate) ?? undefined;
      for (const entry of actions) await logAction(owner, { accountEmail: email, threadId, action: entry.action, labelIds: entry.labelIds, facts: ruleSubject(message), actor: "OPERATOR", source: "BACKFILL", occurredAt });
      return actions.length;
    });
    await repository.setSyncState(owner, email, page.nextPageToken ? { backfillPageToken: page.nextPageToken } : { backfillPageToken: null, backfillDoneAt: now() });
    return counts.reduce((sum, count) => sum + count, 0);
  }
  /**
   * How the operator handled mail like this on this account: by the sender, by the sender with this subject's
   * shape, and by the sender's domain, from the action log (observed in the pane and in Gmail, inferred from the
   * first look). Only the operator's own actions count, never the copilot's.
   */
  /** The account's label names for the labels these rows name (Gmail is asked only when there are any). */
  async function labelNames(owner: string, account: string, rows: readonly MailActionRecord[]): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    if (rows.some((row) => row.labelIds.length)) {
      for (const label of await clientFor(owner, account).then((client) => client.labels()).catch(() => [])) names.set(label.id, label.name);
    }
    return names;
  }
  async function habitsFor(owner: string, account: string, input: { from: string; subject?: string | null }): Promise<MailHabits> {
    const sender = senderAddress(input.from);
    const domain = senderDomain(sender);
    const subjectKey = input.subject ? mailSubjectKey(input.subject) || null : null;
    const since = new Date(Date.parse(now()) - HABIT_WINDOW_MS).toISOString();
    const [bySender, byDomain] = await Promise.all([
      // Every action of the habit window (until 31/10 the newest 500 a sender or domain).
      sender.includes("@") ? repository.listActions(owner, { accountEmail: account, fromAddress: sender, actors: ["OPERATOR"], since }) : Promise.resolve([]),
      domain ? repository.listActions(owner, { accountEmail: account, fromDomain: domain, actors: ["OPERATOR"], since }) : Promise.resolve([])
    ]);
    const names = await labelNames(owner, account, [...bySender, ...byDomain]);
    const levels = [
      habitLevel("sender", sender, bySender, names),
      subjectKey ? habitLevel("subject", `${sender} · ${subjectKey}`, bySender.filter((row) => row.subjectKey === subjectKey), names) : null,
      habitLevel("domain", domain, byDomain, names)
    ].filter((entry): entry is MailHabitLevel => Boolean(entry));
    return {
      account, sender, domain, subjectKey,
      summary: levels.map((entry) => `${entry.level === "subject" ? `Same sender and subject shape "${subjectKey}"` : entry.key} on ${account}: ${habitWords(entry)}`),
      levels,
      examples: bySender.map((row) => ({ action: row.action, subject: row.subject, source: row.source, at: row.occurredAt }))
    };
  }
  /**
   * Learned rules: after each observed operator action, a consistent habit (3 or more times, 90% of the decisions
   * on that sender, or on that sender with this subject's shape, in 90 days) becomes an APPROVED rule of that
   * account (operator decision 2026-10-14), and a learned rule the operator now contradicts (takes the copilot's
   * rule action back, or acts otherwise often enough) is retired. A rule once learned is never learned again.
   */
  async function learnRules(owner: string, row: MailActionRecord, paneId: string | null): Promise<void> {
    if (row.actor !== "OPERATOR" || row.source === "BACKFILL" || !row.fromAddress) return;
    const since = new Date(Date.parse(now()) - LEARN_WINDOW_MS).toISOString();
    const rows = (await repository.listActions(owner, { accountEmail: row.accountEmail, fromAddress: row.fromAddress, actors: ["OPERATOR"], since })).filter((entry) => entry.source !== "BACKFILL");
    const rules = (await repository.listRules(owner, { accountEmail: row.accountEmail })).filter((rule) => rule.accountEmail === row.accountEmail);
    const sameLabels = (left: readonly string[], right: readonly string[]) => left.length === right.length && left.every((label) => right.includes(label));
    /** How consistently the rows in scope do `type` (with these labels): matches over the decisions of that kind, reversals counting against. */
    const consistency = (scope: MailActionRecord[], type: string, labels: readonly string[]) => {
      // A hand-off to the copilot comes on top of where the mail went: counted over the conversations the operator handled.
      if (type === "FIX") {
        const threads = new Set(scope.map((entry) => entry.threadId));
        const fixed = new Set(scope.filter((entry) => entry.action === "FIX").map((entry) => entry.threadId));
        return { matches: fixed.size, decisions: threads.size, share: threads.size ? fixed.size / threads.size : 0 };
      }
      const matches = scope.filter((entry) => LEARNABLE[entry.action] === type && sameLabels(entry.labelIds, labels)).length;
      const against = scope.filter((entry) => (REVERSES[entry.action] ?? []).includes(type as MailOperatorAction)).length;
      const decisions = scope.filter((entry) => DISPOSITIONS.has(entry.action)).length + against;
      return { matches, decisions, share: decisions ? matches / decisions : 0 };
    };
    const facts = (entry: MailActionRecord): MailRuleSubject => ({ from: entry.fromAddress ?? "", subject: entry.subject ?? "", labelIds: [], hasAttachment: false });
    // Contradictions: a reversal of what a learned rule just did, or a habit that is no longer consistent.
    const lastAgent = REVERSES[row.action] ? (await repository.listActions(owner, { accountEmail: row.accountEmail, threadId: row.threadId, actors: ["AGENT"], limit: 1 }))[0] : undefined;
    // A FIX rule's mail is handled by the copilot afterwards, so the operator's later actions on it are no contradiction; the Rules tab retires it.
    for (const rule of rules.filter((entry) => entry.status === "APPROVED" && entry.proposedBy === "LEARNED" && entry.action.type !== "FIX" && entry.condition.fromAddress === row.fromAddress)) {
      const scope = rows.filter((entry) => mailRuleMatches(rule.condition, facts(entry)));
      const taken = Boolean(lastAgent?.ruleId === rule.id && (REVERSES[row.action] ?? []).includes(lastAgent.action));
      const { share } = consistency(scope, rule.action.type, rule.action.labels ?? []);
      if (!taken && share >= LEARN_MIN_SHARE) continue;
      await repository.updateRule(owner, rule.id, { status: "RETIRED", decidedAt: now() });
      await record(owner, { paneId, type: "RULE_RETIRED", accountEmail: rule.accountEmail, threadId: row.threadId,
        message: `Rule retired: ${rule.name} (${taken ? "you took back what it did" : `you now do this ${Math.round(share * 100)}% of the time`})`, payload: { ruleId: rule.id, name: rule.name, reason: taken ? "REVERSED" : "INCONSISTENT" } });
    }
    const type = LEARNABLE[row.action];
    if (!type) return;
    const subjectScope = row.subjectKey ? rows.filter((entry) => entry.subjectKey === row.subjectKey) : [];
    const candidates = [
      { scope: rows, condition: { fromAddress: row.fromAddress } },
      ...(row.subjectKey ? [{ scope: subjectScope, condition: { fromAddress: row.fromAddress, subjectPattern: mailSubjectKeyPattern(row.subjectKey) } }] : [])
    ];
    const chosen = candidates.find((candidate) => {
      const stats = consistency(candidate.scope, type, row.labelIds);
      return stats.matches >= LEARN_MIN_ACTIONS && stats.share >= LEARN_MIN_SHARE;
    });
    if (!chosen) return;
    const action = { type, ...(type === "MOVE" || type === "LABEL" ? { labels: row.labelIds } : {}) };
    const known = rules.some((rule) => JSON.stringify(rule.condition) === JSON.stringify(chosen.condition) && rule.action.type === type && sameLabels(rule.action.labels ?? [], action.labels ?? []));
    if (known) return;
    const today = await repository.listEvents(owner, { accountEmail: row.accountEmail, types: ["RULE_LEARNED"], since: new Date(Date.parse(now()) - 24 * 3_600_000).toISOString(), limit: LEARN_MAX_PER_DAY });
    if (today.length >= LEARN_MAX_PER_DAY) return;
    const stats = consistency(chosen.scope, type, row.labelIds);
    const labelNames = action.labels?.length ? await clientFor(owner, row.accountEmail).then((client) => client.labels()).then((labels) => action.labels!.map((id) => labels.find((label) => label.id === id)?.name ?? id), () => action.labels!) : [];
    const what = type === "MOVE" ? `Move to ${labelNames.join(", ")}` : type === "LABEL" ? `Label ${labelNames.join(", ")}` : type === "ARCHIVE" ? "Archive" : type === "FIX" ? "Send to the copilot to fix" : "Trash";
    const about = chosen.condition.subjectPattern ? ` about "${row.subject?.slice(0, 80) ?? row.subjectKey}"` : "";
    const rule = await repository.createRule({ ownerUserId: owner, accountEmail: row.accountEmail, name: `${what} mail from ${row.fromAddress}${about}`.slice(0, 200), condition: chosen.condition, action, status: "APPROVED",
      confidence: Math.round(stats.share * 100) / 100, proposedBy: "LEARNED",
      evidence: [`You did this ${stats.matches} of ${stats.decisions} times on ${row.accountEmail} in the last 90 days`, ...chosen.scope.filter((entry) => LEARNABLE[entry.action] === type).slice(0, 3).map((entry) => `${entry.occurredAt.slice(0, 10)}: ${entry.subject ?? "(no subject)"} (${entry.source === "GMAIL" ? "in Gmail" : "in the pane"})`.slice(0, 300))] });
    await record(owner, { paneId, type: "RULE_LEARNED", accountEmail: rule.accountEmail, threadId: row.threadId, message: `Rule learned from your actions: ${rule.name}`, payload: { ruleId: rule.id, name: rule.name, condition: rule.condition, action: rule.action } });
  }
  /**
   * A conversation the operator already handled (or handed to the copilot to fix) needs no triage: its waiting
   * MAIL_RECEIVED and TRIAGE items close, so the copilot does not spend a turn on mail that is already done.
   */
  async function closeHandledItems(owner: string, account: string, threadId: string): Promise<void> {
    const waiting = await repository.listEvents(owner, { accountEmail: account, threadId, types: ["MAIL_RECEIVED", "TRIAGE"], status: ["PENDING"] });
    for (const item of waiting) await repository.setItemStatus(owner, item.id, "DONE");
    // Needs you as questions (plan clipboard:5AQvaoSR-IZa): a mail the copilot left to the operator stops asking once they handled it.
    if (!options.resolveNotice) return;
    const why = "you handled its mail thread in Mail";
    for (const asked of await repository.listEvents(owner, { accountEmail: account, threadId, types: ["NEEDS_USER"] })) await options.resolveNotice(owner, mailCopilotNoticeKey(asked.id), why);
    // Stage 7 task 4: Space's own ask and the re-ask are keyed by thread (notify.ts), so the event ids above never reach them.
    await options.resolveNotice(owner, mailCopilotNoticeKey(`must-ask:${account}:${threadId}`), why);
    await options.resolveNotice(owner, mailCopilotNoticeKey(`reask:${account}:${threadId}`).slice(0, 200), why);
  }
  /** The copilot's questions about a hand-off (same conversation, or asked while it was being worked on) with the operator's answers. */
  function exchangesFor(request: MailCopilotEvent, until: string | null, questions: MailCopilotEvent[], answers: MailCopilotEvent[]): MailFixRequestView["exchanges"] {
    return questions.filter((question) => question.createdAt >= request.createdAt && (!until || question.createdAt <= until)
      && (question.threadId ? question.threadId === request.threadId : question.paneId === request.paneId))
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
      .map((question) => {
        const answer = answers.find((entry) => entry.payload.questionId === question.payload.questionId);
        return { question: String(question.payload.question ?? question.message), askedAt: question.createdAt, answer: answer ? String(answer.payload.answer ?? "") : null, answeredAt: answer?.createdAt ?? null };
      });
  }
  /** A LESSON memory per sender and kind of mail (the latest fix wins): what the operator asked, what they decided, what fixed it. */
  async function rememberFix(owner: string, item: MailCopilotEvent, summary: string): Promise<MailCopilotMemory> {
    const from = item.payload.from as { address?: string; name?: string } | null | undefined;
    const address = from?.address?.toLowerCase() || null;
    const subject = String(item.payload.subject ?? "");
    const [questions, answers] = await Promise.all([repository.listEvents(owner, { types: ["QUESTION"], since: item.createdAt }), repository.listEvents(owner, { types: ["ANSWERED"], since: item.createdAt })]);
    const decided = exchangesFor(item, null, questions, answers).filter((entry) => entry.answer).map((entry) => `asked "${entry.question.slice(0, 300)}", the operator answered "${entry.answer!.slice(0, 300)}"`);
    const text = [`"${subject}"${address ? ` from ${address}` : ""} was sent to the copilot to fix${item.payload.note ? ` with the request "${String(item.payload.note).slice(0, 400)}"` : ""}.`,
      decided.length ? `The copilot ${decided.join("; ")}.` : "", `What fixed it: ${summary}`].filter(Boolean).join(" ").slice(0, 4000);
    return repository.upsertMemory({ ownerUserId: owner, kind: "LESSON", key: `fix: ${mailSubjectKey(subject) || subject.slice(0, 200)}`.slice(0, 300), text, contactEmail: address, domain: address ? senderDomain(address) || null : null,
      accountEmail: item.accountEmail, tags: ["fix"], source: "LEARNED", confidence: 0.8, pinned: false });
  }
  /** Label names (the unified view's ids) become this account's label ids. */
  async function resolveLabelIds(client: GmailClient, ids: string[]): Promise<string[]> {
    if (ids.every((id) => FIXED_LABEL.test(id))) return ids;
    const labels = await client.labels();
    return ids.map((id) => labels.find((label) => label.id === id)?.id ?? labels.find((label) => label.name === id)?.id ?? id);
  }

  return {
    /** The read-only IMAP mailboxes (no password). */
    imapAccounts: async (owner: string) => (await imapRecords(owner)).map((record) => ({ email: record.accountEmail, host: record.config.host, port: record.config.port, user: record.config.user })),
    /** Connects an IMAP mailbox after a login and an INBOX read succeed; the password is stored sealed only. */
    async connectImap(owner: string, input: MailImapAccountInput): Promise<{ email: string; host: string }> {
      if (!options.crypto) throw new SpaceConflictError("IMAP mailboxes need the connector key on this server.");
      const email = input.email.toLowerCase();
      const config = { host: input.host, port: input.port, secure: input.secure, user: input.user };
      await createImapMailClient({ account: email, config, password: input.password, open: options.imapOpen }).profile().catch((error: unknown) => {
        throw new SpaceConflictError(`${email}: the IMAP login or INBOX read failed (${error instanceof Error ? error.message.slice(0, 200) : "unknown error"}).`);
      });
      await repository.setImapAccount(owner, { accountEmail: email, config, passwordSealed: options.crypto.seal(input.password, connectorSealContext("mail-copilot-imap", owner, email)) });
      return { email, host: config.host };
    },
    disconnectImap: (owner: string, email: string) => repository.deleteImapAccount(owner, email.toLowerCase()),
    /** Every Google account allowed for Space, what it grants, whether this pane uses it and its inbox counts. */
    async accounts(owner: string, pane: Pane | null): Promise<MailAccountSummary[]> {
      const accounts = await allowedAccounts(owner, pane);
      return mapLimited(accounts, 4, async (account): Promise<MailAccountSummary> => {
        const access = accessOf(account.capabilities);
        const imap = account.imap ? { imap: true as const } : {};
        if (access === "none" || !account.inPane) return { email: account.email, access, inPane: account.inPane, unread: null, error: null, ...imap };
        try {
          const counts = await (await clientFor(owner, account.email)).labelCounts("INBOX");
          return { email: account.email, access, inPane: true, unread: counts?.unread ?? null, ...(counts ? { total: counts.total } : {}), error: null, ...imap };
        } catch (error) {
          return { email: account.email, access, inPane: true, unread: null, error: gmailError(account.email, error).message.slice(0, 300), ...imap };
        }
      });
    },
    /** The accounts allowed to read Gmail, without a Gmail call (Nous › Contacts' sync). */
    async readableAccounts(owner: string): Promise<string[]> {
      return (await allowedAccounts(owner, null)).filter((account) => accessOf(account.capabilities) !== "none").map((account) => account.email);
    },
    /** One account's mailbox, metadata reads only: nothing here sends, labels, archives, trashes or marks read (Nous › Contacts' sync). */
    async readMailbox(owner: string, email: string): Promise<GmailMetadataReader> {
      const client = await clientFor(owner, email);
      return { profile: () => client.profile(), sendAs: () => client.sendAs(), listThreads: (input) => client.listThreads(input),
        thread: (id, headers) => client.thread(id, "metadata", headers), message: (id) => client.message(id, "metadata"), history: (input) => client.history(input) };
    },
    /** System labels in rail order, then the account's own labels; unread counts for the inbox and user labels, and every conversation of the inbox (operator 22/12). */
    async labels(owner: string, pane: Pane | null, account: string): Promise<MailLabel[]> {
      const emails = await mailAccounts(owner, pane, account);
      const perAccount = await mapLimited(emails, 3, async (email) => {
        const client = await clientFor(owner, email);
        const labels = await client.labels().catch((error) => { throw gmailError(email, error); });
        const counts = new Map<string, { unread: number; total: number } | null>();
        await mapLimited(labels.filter((label) => label.id === "INBOX" || label.type === "user"), 6, async (label) => { counts.set(label.id, await client.labelCounts(label.id)); });
        return { labels, counts };
      });
      const merged = new Map<string, MailLabel>();
      for (const { id, name } of MAIL_SYSTEM_LABELS) merged.set(id, { id, name, type: "system", unread: null });
      for (const { labels, counts } of perAccount) {
        for (const label of labels) {
          const existing = merged.get(label.id) ?? (label.type === "system" ? null : merged.get(label.name));
          const counted = counts.get(label.id);
          const count = counted?.unread ?? null;
          if (existing) {
            if (label.id === "INBOX" && counted) existing.total = (existing.total ?? 0) + counted.total;
            existing.unread = count === null && existing.unread === null ? null : (existing.unread ?? 0) + (count ?? 0);
          } else if (label.type !== "system") {
            // User labels merge by name across accounts, keyed by name so the unified view shows one row.
            merged.set(label.name, { id: label.name, name: label.name, type: "user", unread: count });
          }
        }
      }
      return [...merged.values()].filter((label) => label.type === "system" ? MAIL_SYSTEM_LABELS.some((entry) => entry.id === label.id) : true);
    },
    /** One page of threads of one account or, unified, of every account of the pane, newest first. */
    async threads(owner: string, pane: Pane | null, query: MailThreadsQuery): Promise<MailThreadsPage> {
      const emails = await mailAccounts(owner, pane, query.account);
      const cursors = decodeCursor(query.pageToken);
      const nextCursors: Record<string, string> = {};
      const errors: MailThreadsPage["errors"] = [];
      const perAccount = query.account === "all" ? Math.max(5, Math.ceil(query.max / Math.max(1, emails.length))) : query.max;
      const pages = await mapLimited(emails, 3, async (email): Promise<MailThreadSummary[]> => {
        if (query.pageToken && !cursors[email]) return [];
        try {
          const client = await clientFor(owner, email);
          // Gmail's user labels differ per account; a label named across accounts resolves by name.
          let labelIds: string[] | undefined = query.labelId === "ALL" ? undefined : [query.labelId];
          if (labelIds && !MAIL_SYSTEM_LABELS.some((entry) => entry.id === query.labelId)) {
            const own = (await client.labels()).find((label) => label.id === query.labelId || label.name === query.labelId);
            if (!own) return [];
            labelIds = [own.id];
          }
          const page = await client.listThreads({ labelIds, q: query.q, pageToken: cursors[email], maxResults: perAccount });
          if (page.nextPageToken) nextCursors[email] = page.nextPageToken;
          const threads = await mapLimited(page.ids, 6, (id) => client.thread(id, "metadata"));
          const summaries = (await Promise.all(threads.map((thread) => threadSummary(email, thread)))).filter((thread): thread is MailThreadSummary => Boolean(thread));
          const all = summaries.some((row) => row.labelIds.some((id) => id.startsWith("Label_"))) ? await client.labels() : [];
          return summaries.map((row) => ({ ...row, labels: userLabelsOf(all, row.labelIds) }));
        } catch (error) {
          errors.push({ account: email, message: gmailError(email, error).message.slice(0, 300) });
          return [];
        }
      });
      const threads = pages.flat().sort((left, right) => (right.receivedAt ?? "").localeCompare(left.receivedAt ?? ""));
      // Every account's page whole: every cursor moved past its threads, so a cut here skipped them for good (until 31/10).
      return { threads, nextPageToken: encodeCursor(nextCursors), errors };
    },
    /** A thread with every message: text for the agent, sanitized HTML for the reader, attachments to download. */
    /** `foreground`: the operator opened it; the account's other Gmail reads wait for it. */
    async thread(owner: string, pane: Pane | null, account: string, threadId: string, loadImages = false, foreground = false): Promise<MailThread> {
      const [email] = await mailAccounts(owner, pane, account);
      const client = await clientFor(owner, email!, "MAIL_READ", foreground);
      // R25-2b (30/10, 1/11: an id no connected account opened as a thread): Gmail opens a thread only by its first message's id, so a
      // later message's id is read as that message's thread; any other 404 stays Gmail's own answer.
      const found = await client.thread(threadId, "full").then((thread) => ({ thread, id: threadId }), async (error) => {
        const id = error instanceof GmailMailboxError && error.status === 404 ? await client.message(threadId, "metadata").then((message) => message.threadId, () => null) : null;
        if (typeof id !== "string" || id === threadId) throw gmailError(email!, error);
        return { thread: await client.thread(id, "full").catch((again) => { throw gmailError(email!, again); }), id };
      });
      const messages = ((found.thread.messages as GmailJson[] | undefined) ?? []).map((message) => toMessage(email!, message, loadImages));
      if (!messages.length) throw new SpaceNotFoundError(`Thread ${threadId} was not found.`);
      return { account: email!, threadId: found.id, subject: messages[0]!.subject, messages };
    },
    /**
     * Archive, trash, star, read, labels and a move to a label on a whole thread (full access). Organizing is the
     * copilot's own job at every autonomy (operator 2026-10-27; only sending is gated). Everything but read marks lands
     * in the account's action log (actor AGENT for the copilot), which the copilot learns from.
     */
    async modify(owner: string, pane: Pane | null, threadId: string, rawInput: MailThreadAction, by: "operator" | "agent" = "operator", ruleId?: string): Promise<{ labels?: MailThreadLabel[] }> {
      await mailAccounts(owner, pane, rawInput.account);
      const client = await clientFor(owner, rawInput.account, "MAIL_ORGANIZE");
      const input: MailThreadAction = rawInput.labelIds?.length ? { ...rawInput, labelIds: await resolveLabelIds(client, rawInput.labelIds).catch((error) => { throw gmailError(rawInput.account, error); }) } : rawInput;
      if (by === "agent" && mailThreadActionLabels(input).removeLabelIds.includes("INBOX") && (await imapRecords(owner)).some((record) => record.accountEmail === input.account)) {
        const [mail] = ((await client.thread(threadId, "metadata").catch((error: unknown) => { throw gmailError(input.account, error); })).messages as GmailJson[] | undefined) ?? [];
        if (Date.parse(now()) - Number(mail?.internalDate) < IMAP_ARCHIVE_AFTER_MS) throw new SpaceConflictError("Not archived yet: mail of an IMAP mailbox stays in its inbox for a day, because other copilots read it there. Report the item; Space archives it after that.");
      }
      // Taking INBOX off is an archive by another name; Gmail also takes it off when TRASH or SPAM goes on.
      const guarded = by === "agent" && !ruleId && (OUT_OF_INBOX.has(input.action) || (input.action === "unlabel" && input.labelIds?.includes("INBOX"))
        || (input.action === "label" && input.labelIds?.some((id) => id === "TRASH" || id === "SPAM")));
      if (guarded) await this.refuseOfferArchive(owner, pane, rawInput.account, threadId);
      if (guarded) await refuseRestoredShape(owner, client, rawInput.account, threadId);
      const logged = LOGGED_ACTION[input.action];
      // Read after the change: the correspondent for the log, and the labels a label action answers with.
      let after: Promise<GmailJson[]> | null = null;
      let movedTo: string | void = undefined;
      const messages = () => after ??= client.thread(movedTo ?? threadId, "metadata").then((thread) => (thread.messages as GmailJson[] | undefined) ?? [], (error: unknown) => { throw gmailError(input.account, error); });
      const subject = () => messages().then(async (list) => {
        const message = correspondent(list, await mine(owner, input.account));
        return message ? ruleSubject(message) : null;
      });
      const labelsNow = async () => LABEL_ACTIONS.has(input.action)
        ? { labels: userLabelsOf(await client.labels(), (await messages()).flatMap((message) => (message.labelIds as string[] | undefined) ?? [])) } : {};
      // Job labels the one-label rule took off with this write (only those the thread had): the same hand took them off.
      let siblings: string[] = [];
      try {
        if (input.action === "trash" || input.action === "untrash") await client.trashThread(threadId, input.action === "untrash");
        else {
          let change = mailThreadActionLabels(input);
          const asked = change.removeLabelIds;
          if (!change.addLabelIds.length && !change.removeLabelIds.length) throw new SpaceConflictError("Name the labels to add or remove.");
          // One Job Applications label a thread (operator 3/11): a label or move to one takes the others off in the same write.
          let held = new Set<string>();
          if (change.addLabelIds.some((id) => /^Label_/.test(id))) {
            change = exclusiveJobLabels(change, jobLabelIdsOf(await client.labels()));
            if (logged && change.removeLabelIds.some((id) => !asked.includes(id))) {
              held = new Set(((await client.thread(threadId, "metadata")).messages as GmailJson[] | undefined ?? []).flatMap((message) => (message.labelIds as string[] | undefined) ?? []));
            }
          }
          movedTo = await client.modifyThread(threadId, change);
          siblings = change.removeLabelIds.filter((id) => held.has(id) && !asked.includes(id));
        }
      } catch (error) {
        throw gmailError(input.account, error);
      }
      if (!logged) return {};
      // Back in an IMAP inbox the mail has a new number: this marks it as seen, or the sync would take it for new mail and the copilot archive it again.
      if (logged === "UNARCHIVE" && movedTo) await record(owner, { paneId: pane?.id ?? null, type: "MAIL_RECEIVED", accountEmail: input.account, threadId: movedTo, messageId: movedTo, message: "Back in the inbox", payload: { restored: true } }).catch(() => undefined);
      // The operator's Undo takes their own action back out of the log; it was never a habit.
      // A moved IMAP mail keeps both rows: they lead from its old ids to the new one.
      const undone = by === "operator" && !movedTo ? UNDOES[logged] : undefined;
      if (undone) {
        const since = new Date(Date.parse(now()) - UNDO_WINDOW_MS).toISOString();
        const recent = (await repository.listActions(owner, { accountEmail: input.account, threadId, actions: [undone], since, limit: 1 }).catch(() => []))[0];
        if (recent?.actor === "OPERATOR") {
          await repository.deleteActions(owner, [recent.id]).catch(() => 0);
          return {};
        }
      }
      const actor = by === "agent" ? "AGENT" : "OPERATOR";
      const facts = await subject().catch(() => null);
      const row = await logAction(owner, { accountEmail: input.account, threadId, action: logged, messageId: movedTo ?? null, labelIds: input.labelIds, facts, actor, source: "PANE", ruleId });
      if (siblings.length) await logAction(owner, { accountEmail: input.account, threadId, action: "UNLABEL", labelIds: siblings, facts, actor, source: "PANE", ruleId }).catch(() => null);
      if (row) await learnRules(owner, row, pane?.id ?? null).catch(() => undefined);
      if (by === "operator" && HANDLES_MAIL.has(logged)) await closeHandledItems(owner, input.account, threadId).catch(() => undefined);
      return labelsNow().catch(() => ({}));
    },
    /** An open thread's labels now and every recorded add and removal of a label, newest first, with the label names (the reader's "Label history"). */
    async threadLabels(owner: string, pane: Pane | null, account: string, threadId: string): Promise<MailThreadLabels> {
      const [email] = await mailAccounts(owner, pane, account);
      const client = await clientFor(owner, email!);
      const [thread, all] = await Promise.all([client.thread(threadId, "metadata"), client.labels()]).catch((error: unknown) => { throw gmailError(email!, error); });
      const names = new Map(all.map((label) => [label.id, label.name]));
      const rows = await repository.listActions(owner, { accountEmail: email, threadId, actions: ["MOVE", "LABEL", "UNLABEL"] });
      return { labels: userLabelsOf(all, ((thread.messages as GmailJson[] | undefined) ?? []).flatMap((message) => (message.labelIds as string[] | undefined) ?? [])),
        history: rows.map((row) => ({ ...row, labelNames: row.labelIds.map((label) => names.get(label) ?? label) })) };
    },
    /** Sends a new message, a reply or a forward from one of the pane's accounts; replies carry the threading headers. The agent is held to the pane's autonomy and the hourly cap. */
    async send(owner: string, pane: Pane | null, input: MailComposeInput, by: "operator" | "agent" | "review" = "operator", ruleId?: string,
      /** A review's files: copied from that message, refused when they are no longer the ones the operator approved. */
      attach?: { from: string; approved: Array<{ filename: string; size: number }> }): Promise<{ messageId: string; threadId: string }> {
      await mailAccounts(owner, pane, input.account);
      const client = await clientFor(owner, input.account, "MAIL_ORGANIZE");
      const original = input.inReplyToMessageId ? await client.message(input.inReplyToMessageId, "metadata").catch((error) => { throw gmailError(input.account, error); }) : null;
      if (by === "agent") {
        // shortcut: only a reply knows its sender's headers; a new mail to a no-reply address is held by autonomy and review, not here.
        if (original && automatedMail(original)) throw new SpaceConflictError("That mail is automated (its headers say so); the copilot never replies to it.");
        await authorize(owner, pane, "send", ruleId, async () => original ? ruleSubject(original) : null, { paneId: pane?.id ?? null, accountEmail: input.account, threadId: input.threadId ?? null, messageId: input.inReplyToMessageId ?? null });
        const cap = paneSettings(pane).sendsPerHour;
        const sentLastHour = await repository.listEvents(owner, { types: ["SENT"], since: new Date(Date.parse(now()) - 3_600_000).toISOString() });
        if (sentLastHour.length >= cap) throw new SpaceConflictError(`The pane's cap of ${cap} sends per hour is reached; ask the operator or wait.`);
      }
      const headers = (original?.payload as { headers?: unknown } | undefined)?.headers;
      const inReplyTo = header(headers, "Message-ID") || null;
      const references = header(headers, "References") || null;
      const paired = by === "review" && pane === null && !attach ? reviewedReply(owner, input) : null;
      const { sender, unsendable } = paired?.route === "gmail" ? { sender: { from: input.account }, unsendable: null }
        : await replySender(owner, client, input, original);
      if (unsendable && (by !== "operator" || "company" in unsendable)) throw new SpaceConflictError(`${unsendable.why} Nothing was sent: ${unsendable.remedy}`);
      if (by !== "operator") await refuseMixedCompanies(owner, `${input.subject}\n${input.text}`, "Nothing was sent.");
      if (by === "agent") await refuseThirdPartyIssue(client, input, typeof original?.snippet === "string" ? decodeHtmlEntities(original.snippet) : null, "Nothing was sent.");
      // Operator 1/12 e39715ba, 4/12 ce8cce07: example.invalid customer mail and payment/refund mail go through the operator's review, whatever the autonomy or rule.
      const shop = by === "agent" ? (operatorReadsAccount([input.account, sender.from]) ? OPERATOR_READS_ACCOUNT_REASON : shopMailForOperator(input)) : null;
      if (shop) throw new SpaceConflictError(`MAIL_NEEDS_REVIEW: ${shop}; nothing was sent. Ask with space_mail_review_request.`);
      let files: MimeAttachment[] = [];
      if (attach) {
        const parts = await attachmentsOf(client, input.account, attach.from);
        const names = (list: Array<{ filename: string; size: number }>) => list.map((file) => `${file.filename} (${file.size})`).sort().join(", ");
        if (names(parts) !== names(attach.approved)) {
          throw new SpaceConflictError(`The attachments of ${attach.from} changed since the review (${names(attach.approved)} approved, ${names(parts) || "none"} now); nothing was sent. Ask for a new review.`);
        }
        // shortcut: the files ride in the JSON raw body of messages.send (fine for CVs and letters); above ~5 MB in all use Gmail's media upload.
        files = await Promise.all(parts.map(async (part) => ({ filename: part.filename, mimeType: part.mimeType,
          data: await client.attachment(attach.from, part.attachmentId).catch((error) => { throw gmailError(input.account, error); }) })));
      }
      // A tracked mail goes to each To address alone, with that recipient's own pixel and links (operator 22/11: who opened it).
      if (input.track && (input.cc.length || input.bcc.length)) throw new SpaceConflictError("A tracked mail goes to each To address alone; move Cc and Bcc into To. Nothing was sent.");
      let sent: { id: string; threadId: string } | null = null;
      for (const to of input.track ? input.to.map((address) => [address]) : [input.to]) {
        // Each recipient's token is stored right before its own send (a failed send leaves at most that one unsent record).
        const html = input.track ? await options.track?.(owner, { recipient: to[0]!, recipientName: input.track.names[to[0]!.toLowerCase()] ?? "", subject: input.subject, text: input.text, from: sender.from }) : undefined;
        if (input.track && !html) throw new SpaceConflictError(`Open tracking is off on this instance (Mail Campaigns is off, or no public relay: SPACE_MAIL_TRACKING_RELAY); ${sent ? "only the mails before " + to[0] + " were" : "nothing was"} sent.`);
        const raw = buildMime({ ...sender, to, cc: input.cc, bcc: input.bcc, subject: input.subject, text: input.text, html: html ?? undefined, inReplyTo, references, attachments: files });
        let one: { id: string; threadId: string };
        if (paired?.route === "gmail") {
          const thread = await client.thread(input.threadId!, "metadata", ["Message-ID"]);
          if (!inReplyTo || original?.threadId !== input.threadId || !(original?.labelIds as string[] | undefined)?.includes("SENT")
              || !Array.isArray(thread.messages) || thread.messages.length !== 1 || thread.messages[0]?.id !== input.inReplyToMessageId) {
            throw new SpaceConflictError("The original sent message could not be verified. Nothing was sent.");
          }
          await reserveReply(paired);
        }
        try {
          one = await client.send(raw, input.threadId, paired?.route === "gmail");
        } catch (error) {
          throw gmailError(input.account, error);
        }
        sent ??= one;
        await record(owner, { paneId: pane?.id ?? null, type: "SENT", accountEmail: input.account, threadId: one.threadId, messageId: one.id,
          message: `${by === "agent" ? "The copilot sent" : "You sent"}: ${input.subject || "(no subject)"} → ${to.join(", ")}${html ? " (tracked)" : ""}`, payload: { by, from: sender.from, to, cc: input.cc, reply: Boolean(input.inReplyToMessageId), ...(html ? { tracked: true } : {}), ...(files.length ? { attachments: files.map((file) => file.filename) } : {}) } });
      }
      if (!sent) throw new SpaceConflictError("Nothing was sent."); // unreachable: To holds at least one address
      // Replies and forwards join the action log (a forward names no correspondent: the forwarded mail is in its body).
      const kind: MailOperatorAction | null = !original ? null : forwards([input.to, input.cc], [original], await mine(owner, input.account)) ? "FORWARD" : "REPLY";
      if (kind) await logAction(owner, { accountEmail: input.account, threadId: sent.threadId, messageId: sent.id, action: kind, facts: original ? ruleSubject(original) : { from: "", subject: input.subject },
        actor: by === "agent" ? "AGENT" : "OPERATOR", source: "PANE", ruleId });
      if (kind === "REPLY" && by !== "agent") await closeHandledItems(owner, input.account, sent.threadId).catch(() => undefined);
      // A reply the operator wrote themselves teaches the copilot how they answer: a learn item for the next run.
      if (by === "operator" && pane && original) {
        await record(owner, { paneId: pane.id, type: "USER_ACTION", status: "PENDING", accountEmail: input.account, threadId: sent.threadId, messageId: input.inReplyToMessageId ?? null,
          message: `You replied: ${input.subject || "(no subject)"} → ${input.to.join(", ")}`, payload: { action: "reply", to: input.to, subject: input.subject, text: input.text.slice(0, 4000), from: header(headers, "From"), originalSubject: header(headers, "Subject") } });
      }
      return { messageId: sent.id, threadId: sent.threadId };
    },
    /** Saves a Gmail draft (full access) so the operator can finish it in the pane or in Gmail. */
    /** Queue.md 4/12: the sender resolveSender picks for these recipients, named when Nous's From is refused. */
    knownSender: (owner: string, input: MailComposeInput) => establishedSender(owner, input, input.threadId),
    async draft(owner: string, pane: Pane | null, input: MailComposeInput, attachments: MimeAttachment[] = [], by: "operator" | "agent" = "operator"): Promise<{ draftId: string; messageId: string; threadId: string | null }> {
      await mailAccounts(owner, pane, input.account);
      const client = await clientFor(owner, input.account, "MAIL_ORGANIZE");
      // A reply draft carries the threading headers too, or Gmail starts a new thread despite the threadId.
      const original = input.inReplyToMessageId ? await client.message(input.inReplyToMessageId, "metadata").catch((error) => { throw gmailError(input.account, error); }) : null;
      const headers = (original?.payload as { headers?: unknown } | undefined)?.headers;
      if (by === "agent") await refuseMixedCompanies(owner, `${input.subject}\n${input.text}`, "Nothing was saved.");
      if (by === "agent") await refuseThirdPartyIssue(client, input, typeof original?.snippet === "string" ? decodeHtmlEntities(original.snippet) : null, "Nothing was saved.");
      const { sender, unsendable } = await replySender(owner, client, input, original);
      if (unsendable && "company" in unsendable) throw new SpaceConflictError(`${unsendable.why} Nothing was saved: ${unsendable.remedy}`);
      if (by === "agent" && sharedMail(sender.from.toLowerCase()) && await fundingKind(`${input.subject}\n${input.text}`, options.classify) === "PROGRAM") {
        throw new SpaceConflictError(`Not drafted: a credits or startup-program mail would go from ${sender.from}. Operator rule 12/11 (Space memory 966252e2): the operator reads every such mail `
          + "before it goes out, and it goes from a company address; write it as a file from the company address and report its path. Nothing was saved.");
      }
      const raw = buildMime({ ...sender, to: input.to, cc: input.cc, bcc: input.bcc, subject: input.subject, text: input.text,
        inReplyTo: header(headers, "Message-ID") || null, references: header(headers, "References") || null, attachments });
      try {
        // shortcut: the files ride in the JSON raw body of drafts.create, like messages.send above; above ~5 MB in all use Gmail's media upload.
        const draft = await client.createDraft(raw, input.threadId);
        return { draftId: draft.id, messageId: draft.messageId, threadId: draft.threadId || null };
      } catch (error) {
        throw gmailError(input.account, error);
      }
    },
    /** Deletes a draft the copilot saved itself (its DRAFTED event names it) and nobody changed since; every other draft is the operator's. */
    async deleteDraft(owner: string, pane: Pane, account: string, draftId: string): Promise<void> {
      await mailAccounts(owner, pane, account);
      // shortcut: only the newest 500 copilot drafts of the account are found; page the events if older ones must go.
      const drafted = (await repository.listEvents(owner, { accountEmail: account, types: ["DRAFTED"] })).find((event) => event.payload.draftId === draftId);
      if (!drafted) throw new SpaceConflictError("The copilot did not save that draft; only the operator deletes it.");
      const client = await clientFor(owner, account, "MAIL_ORGANIZE");
      const current = await client.draftMessageId(draftId).catch((error) => { throw gmailError(account, error); });
      // Drafts saved before 2026-10-26 carry no message id: those are deleted as saved.
      if (typeof drafted.payload.draftMessageId === "string" && current !== drafted.payload.draftMessageId) throw new SpaceConflictError("That draft changed after the copilot saved it (the operator may have edited it); only the operator deletes it now.");
      await client.deleteDraft(draftId).catch((error) => { throw gmailError(account, error); });
      await record(owner, { paneId: pane.id, type: "NOTE", accountEmail: account, threadId: drafted.threadId, message: `The copilot deleted its draft: ${draftSummary(drafted)}`, payload: { draftId, deleted: true } });
    },
    /** Gmail's Delete for any mail or draft, allowed at every autonomy (operator decision 2026-10-26): a message goes to the Trash (30 days), a draft is discarded. */
    async deleteMail(owner: string, pane: Pane, input: { account: string; messageId?: string; draftId?: string }): Promise<void> {
      await mailAccounts(owner, pane, input.account);
      const client = await clientFor(owner, input.account, "MAIL_ORGANIZE");
      if (input.draftId) {
        await client.deleteDraft(input.draftId).catch((error) => { throw gmailError(input.account, error); });
        await record(owner, { paneId: pane.id, type: "NOTE", accountEmail: input.account, message: "The copilot discarded a draft", payload: { draftId: input.draftId, deleted: true } });
        return;
      }
      const message = await client.message(input.messageId!, "metadata").catch((error) => { throw gmailError(input.account, error); });
      await client.trashMessage(input.messageId!).catch((error) => { throw gmailError(input.account, error); });
      const facts = ruleSubject(message);
      await record(owner, { paneId: pane.id, type: "TRASHED", accountEmail: input.account, threadId: String(message.threadId ?? "") || null, messageId: input.messageId!,
        message: `The copilot deleted: ${facts.subject || "(no subject)"} from ${facts.from || "?"}`, payload: { action: "delete", from: facts.from, subject: facts.subject } });
    },
    /** One attachment's bytes and type, for download or inline display. */
    async attachment(owner: string, pane: Pane | null, account: string, messageId: string, attachmentId: string, filename?: string): Promise<{ data: Buffer; filename: string; mimeType: string }> {
      const [email] = await mailAccounts(owner, pane, account);
      const client = await clientFor(owner, email!);
      try {
        const message = await client.message(messageId, "full");
        const files = parsePayload(message.payload as Record<string, unknown> | undefined).attachments;
        // R25-2 (7 days to 1/11: 9 "Attachment was not found"): Gmail gives an attachment a new id on every fetch, so an id from an
        // earlier read may be missing here; the caller's file name finds it when exactly one attachment has it, read by this fetch's id.
        const named = filename ? files.filter((entry) => entry.filename === filename) : [];
        const meta = files.find((entry) => entry.attachmentId === attachmentId) ?? (named.length === 1 ? named[0] : undefined);
        if (!meta) throw new SpaceNotFoundError("Attachment was not found.");
        return { data: await client.attachment(messageId, meta.attachmentId), filename: meta.filename, mimeType: meta.mimeType };
      } catch (error) {
        throw gmailError(email!, error);
      }
    },
    record,
    // ---- memory -------------------------------------------------------------------------------
    listMemory: (owner: string, query: MailCopilotMemoryQuery) => repository.listMemory(owner, query),
    /** Recall before drafting: the memories about the sender, their domain and the subject, counted as used. */
    async recallMemory(owner: string, input: { query?: string; contactEmail?: string; domain?: string; kinds?: MailCopilotMemory["kind"][]; limit?: number }): Promise<MailCopilotMemory[]> {
      // Every memory that matches, best first, and every pinned one (until 31/10 20 and 20), unless the agent asks for fewer.
      const scoped = await repository.listMemory(owner, { query: input.query, kinds: input.kinds, contactEmail: input.contactEmail, domain: input.domain, ...(input.limit ? { limit: input.limit } : {}) });
      // Audit 19/12: a pinned memory scoped to a sender or domain is read only for that mail, never for every mail.
      const pinned = await repository.listMemory(owner, { pinnedOnly: true, kinds: input.kinds, contactEmail: input.contactEmail, domain: input.domain });
      const merged = [...new Map([...pinned, ...scoped].map((memory) => [memory.id, memory])).values()];
      await repository.touchMemories(owner, merged.map((memory) => memory.id));
      return merged;
    },
    rememberMemory: (owner: string, input: MailCopilotMemoryCreate) => repository.upsertMemory({ ownerUserId: owner, kind: input.kind, key: input.key ?? null, text: input.text, contactEmail: input.contactEmail ?? null,
      domain: input.domain ?? null, accountEmail: input.accountEmail ?? null, tags: input.tags, source: input.source, confidence: input.confidence, pinned: input.pinned }),
    updateMemory: (owner: string, id: string, patch: MailCopilotMemoryUpdate) => repository.updateMemory(owner, id, patch),
    forgetMemory: (owner: string, id: string) => repository.deleteMemory(owner, id),
    listEvents: (owner: string, filter: { paneId?: string; accountEmail?: string; threadId?: string; types?: string[]; since?: string; limit?: number }) => repository.listEvents(owner, filter),
    // ---- runs and the work loop ---------------------------------------------------------------
    async pendingItems(owner: string, paneId: string | null): Promise<MailCopilotPendingItem[]> {
      return (await repository.listOpenPrompts(owner, paneId)).map((event) => ({ id: String(event.type === "QUESTION" ? event.payload.questionId : event.payload.reviewId), kind: event.type === "QUESTION" ? "QUESTION" as const : "REVIEW" as const, eventId: event.id, paneId: event.paneId,
          accountEmail: event.accountEmail, threadId: event.threadId, message: event.message, payload: event.payload, createdAt: event.createdAt }));
    },
    /** The next daily organize run (dailyRun), as long as today's is not already due. Its mark means today's is over: it is written once the CLI is ready and never retried; a stopped CLI is started at this hour. */
    async nextStart(owner: string, pane: Pane, timeZone: string): Promise<CopilotNextStart | null> {
      const { paused, dailyRunHour } = paneSettings(pane);
      if (paused || !options.kickoff) return null;
      const at = new Date(now());
      const today = dayAndHour(at, timeZone);
      const ran = (await repository.listEvents(owner, { paneId: pane.id, types: ["NOTE"], since: new Date(at.getTime() - 48 * 3_600_000).toISOString() })).some((event) => event.payload.dailyRun === today.day);
      if (!ran && Number(today.hour) >= dailyRunHour) return null;
      // shortcut: on the one day a year whose clock skips this hour the pill names the day after (dailyRun starts an hour later), upgrade if a 02:00-03:00 sort is common.
      const next = nextScheduledRun(at, dailyRunHour, timeZone);
      return { reason: "DAILY_SORT", at: (ran && dayAndHour(next, timeZone).day === today.day ? nextScheduledRun(next, dailyRunHour, timeZone) : next).toISOString() };
    },
    /** `daily`: the pane and its owner's time zone, for the header's next start. */
    async runView(owner: string, paneId: string, daily?: { pane: Pane; timeZone: string }): Promise<MailCopilotRunView> {
      const run = await repository.getActiveRun(paneId);
      // Every Mail pane of the owner takes from one queue: mail waiting on another pane starts this one before its daily sort.
      const backlog = await repository.countPendingItems(owner);
      return { run: run && run.ownerUserId === owner ? run : null, status: run && run.ownerUserId === owner ? run.status : "IDLE", pending: await this.pendingItems(owner, paneId), backlog,
        next: daily && !run && !backlog ? await this.nextStart(owner, daily.pane, daily.timeZone) : null,
        last24h: sumRunCounters(mailCopilotRunCountersSchema.shape, (await repository.listRunsSince(paneId, runTotalsSince())).filter((entry) => entry.ownerUserId === owner)),
        started: await latestRunStart(run && run.ownerUserId === owner ? run.id : null, () => repository.listEvents(owner, { paneId, types: ["RUN_STARTED", "RUN_RESUMED"], limit: 1 })) };
    },
    async startRun(owner: string, paneId: string, startedBy: CopilotRunStarter = "NEW_MAIL"): Promise<{ run: MailCopilotRun; kickoff: boolean; resumed: boolean }> {
      // Only dailyRun sends SCHEDULE, and it stays an automatic start as when it was recorded as NEW_MAIL; a route sends OPERATOR, SPACE_CONTROL or AGENT (`requestRunStarter`).
      const byOperator = startedBy !== "NEW_MAIL" && startedBy !== "SCHEDULE";
      const active = await repository.getActiveRun(paneId);
      if (active && active.ownerUserId !== owner) throw new SpaceConflictError("Another user's run is active in this pane.");
      if (active?.status === "RUNNING") return { run: active, kickoff: !active.kickoffSentAt, resumed: false };
      if (active?.status === "PAUSED") {
        const resumed = (await repository.updateRun(owner, active.id, { status: "RUNNING", pausedAt: null, lastActivityAt: now() }))!;
        await record(owner, { paneId, runId: resumed.id, type: "RUN_RESUMED", message: "Run resumed", payload: { startedBy, ...(byOperator ? { byOperator } : {}) } });
        return { run: resumed, kickoff: !resumed.kickoffSentAt, resumed: true };
      }
      const run = await repository.createRun({ ownerUserId: owner, paneId, status: "RUNNING" });
      await record(owner, { paneId, runId: run.id, type: "RUN_STARTED", message: "Run started: the copilot works through new mail and the backlog", payload: { startedBy, ...(byOperator ? { byOperator } : {}) } });
      return { run, kickoff: true, resumed: false };
    },
    async markKickoff(owner: string, runId: string): Promise<void> { await repository.updateRun(owner, runId, { kickoffSentAt: now(), lastActivityAt: now() }); },
    async pauseRun(owner: string, paneId: string): Promise<MailCopilotRun> {
      const run = await repository.getActiveRun(paneId);
      if (!run || run.ownerUserId !== owner) throw new SpaceConflictError("No run is active in this pane.");
      if (run.status === "PAUSED") return run;
      const paused = (await repository.updateRun(owner, run.id, { status: "PAUSED", pausedAt: now(), lastActivityAt: now() }))!;
      await record(owner, { paneId, runId: run.id, type: "RUN_PAUSED", message: "Run paused" });
      return paused;
    },
    async stopRun(owner: string, paneId: string): Promise<MailCopilotRun> {
      const run = await repository.getActiveRun(paneId);
      if (!run || run.ownerUserId !== owner) throw new SpaceConflictError("No run is active in this pane.");
      const stopped = (await repository.updateRun(owner, run.id, { status: "STOPPED", stoppedAt: now(), lastActivityAt: now(), currentEventId: null }))!;
      await record(owner, { paneId, runId: run.id, type: "RUN_STOPPED", message: `Run stopped: ${summarize(run.counters)}` });
      return stopped;
    },
    /**
     * The agent's loop: waits (up to `waitMs`) until the run is RUNNING and a work item exists. Work items are
     * PENDING events (new mail, learn items) and, when none wait, untriaged inbox conversations of the pane's
     * accounts newer than `backlogHours`, each made into a TRIAGE item once. Hands out one item with its context.
     */
    async nextItem(owner: string, pane: Pane, input: { waitMs: number }) {
      const deadline = Date.now() + Math.min(input.waitMs, NEXT_MAX_WAIT_MS);
      let scanned = false;
      const pages = new Map<string, MailThreadsPage>();
      let scan: Awaited<ReturnType<typeof this.scanBacklog>> | null = null;
      for (;;) {
        const run = await repository.getActiveRun(pane.id);
        if (!run || run.ownerUserId !== owner) return { done: true as const, reason: "NO_RUN" as const, item: null };
        const settings = paneSettings(pane);
        if (run.status === "RUNNING" && !settings.paused) {
          let item = await repository.takeNextItem(owner, pane.id, TAKEN_STALE_MS);
          if (!item && !scanned) {
            scanned = true;
            await this.scanBacklog(owner, pane, run.id, false, true, undefined, pages).catch((error: unknown) => record(owner, { paneId: pane.id, runId: run.id, type: "NOTE", message: `Backlog scan failed: ${error instanceof Error ? error.message : String(error)}` }));
            item = await repository.takeNextItem(owner, pane.id, TAKEN_STALE_MS);
            // 5/12 nous_msg:ef603fae: before a run says done, the whole inbox is checked, not only the backlog window. Unhandled threads earlier runs
            // left come again (11/12): all of them in a run the operator started, in a run new mail started only those decided over an hour ago.
            if (!item) {
              const [start] = await repository.listEvents(owner, { paneId: pane.id, types: ["RUN_STARTED", "RUN_RESUMED"], limit: 1 });
              const byOperator = start?.runId === run.id && start.payload.byOperator === true;
              scan = await this.scanBacklog(owner, pane, run.id, true, { keepAfter: byOperator ? Infinity : Date.parse(now()) - RECHECK_UNHANDLED_MS }, undefined, pages).catch((error: unknown) => ({ created: 0, failed: [{ account: "all", message: error instanceof Error ? error.message : String(error) }], listed: {}, kept: {} }));
              item = await repository.takeNextItem(owner, pane.id, TAKEN_STALE_MS);
            }
          }
          if (item) {
            // 13/12 report audit (mailrun:nxsE8Ei0_9se): an item this run took and let go stale is taken again, not counted twice.
            const again = item.payload.prevTakenByPaneId === pane.id && String(item.payload.prevTakenAt ?? "") >= run.startedAt;
            const counters = { ...run.counters, taken: run.counters.taken + (again ? 0 : 1) };
            await repository.updateRun(owner, run.id, { currentEventId: item.id, counters, lastActivityAt: now() });
            return { done: false as const, item, run: { ...run, counters }, autonomy: settings.autonomy, context: await this.itemContext(owner, pane, item) };
          }
          // 11/12 report audit: a run finished while its agent still held an item lost that item's outcome from its counters and its done report.
          // 12/12: every item the pane holds, not only the current one (reporting an earlier item clears currentEventId; mailrun:rI0imFvCXbkR).
          const held = (await repository.listEvents(owner, { status: ["TAKEN"] }))
            .some((event) => event.payload.takenByPaneId === pane.id && Date.parse(now()) - Date.parse(String(event.payload.takenAt)) < TAKEN_STALE_MS);
          if (scan && !held && (await repository.countPendingItems(owner)) === 0) {
            const finished = (await repository.updateRun(owner, run.id, { status: "STOPPED", stoppedAt: now(), lastActivityAt: now(), currentEventId: null }))!;
            const inbox = inboxReport(await this.inboxCounts(owner, pane), scan);
            await record(owner, { paneId: pane.id, runId: run.id, type: "RUN_FINISHED", message: `Run finished: ${summarize(run.counters)}. ${inbox.text}`.slice(0, 2000),
              payload: { inbox: inbox.accounts, kept: scan.kept, ...(inbox.needsAction.length ? { needsAction: true } : {}) } });
            // A run is never "done" over an inbox it could not see or left unhandled: Nous hears it and the agent's answer says so.
            const needsAction = inbox.needsAction.join("; ");
            const repeat = lastNeedsAction.get(pane.id) === needsAction;
            lastNeedsAction.set(pane.id, needsAction);
            if (needsAction && !repeat) await Promise.resolve(options.notice?.(owner, `mail-copilot-inbox:${pane.id}`, `Mail Copilot ${pane.paneName ?? pane.title} (${pane.id}) finished a run `
              + `${inbox.unchecked.length ? "WITHOUT checking the whole inbox" : "with INBOX threads nobody handles"}: ${needsAction}. ${inbox.text}`)).catch(() => undefined);
            return { done: true as const, reason: "QUEUE_EMPTY" as const, item: null, run: finished, inbox: inbox.accounts, report: inbox.text, ...(inbox.needsAction.length ? { needsAction: inbox.needsAction } : {}) };
          }
        }
        if (Date.now() >= deadline) return { done: false as const, waiting: true as const, reason: run.status === "PAUSED" ? "PAUSED" as const : settings.paused ? "SETTINGS_PAUSED" as const : "EMPTY" as const, item: null, run };
        await sleep(Math.min(NEXT_POLL_MS, Math.max(0, deadline - Date.now())));
      }
    },
    /**
     * A done report's typed inboxLeft against Gmail's INBOX count (the run that just finished, else read now): the WRONG_REPORT line
     * with both numbers when they differ, else null (nous_msg:66a235d1; Φ3 (13): never read from the words). An INBOX Gmail did not count is not judged.
     */
    async wrongReport(owner: string, pane: Pane, claimed: number | undefined): Promise<string | null> {
      const [finished] = await repository.listEvents(owner, { paneId: pane.id, types: ["RUN_FINISHED"], limit: 1 });
      const counts = finished && Array.isArray(finished.payload.inbox) && Date.parse(now()) - Date.parse(finished.createdAt) < REPORT_COUNT_FRESH_MS
        ? finished.payload.inbox as Array<{ account: string; threads: number | null }> : await this.inboxCounts(owner, pane);
      if (!counts.length || counts.some((count) => typeof count.threads !== "number")) return null;
      const real = counts.reduce((sum, count) => sum + count.threads!, 0);
      if (claimed === undefined) return "A Mail Copilot done names the INBOX threads it leaves to you with --inbox-left N (inboxLeft), Gmail's total in your run's report line";
      return real === claimed ? null : `Mail Copilot said ${claimed} left for you; Gmail INBOX holds ${real} (${counts.map((count) => `${count.account} ${count.threads}`).join(", ")})`;
    },
    /**
     * Untriaged inbox conversations of the pane's accounts within the backlog window become TRIAGE items, once per thread.
     * The daily run's scan (`wholeInbox`) takes every inbox conversation, automated senders included, that no item decided
     * yet and none waits for; the hourly pass (`offerSkipped` false) leaves out the ones the copilot already skipped.
     */
    async scanBacklog(owner: string, pane: Pane, runId: string | null, wholeInbox = false, offerSkipped: boolean | { keepAfter: number } = true, only?: string[], pages?: Map<string, MailThreadsPage>): Promise<{ created: number; failed: MailThreadsPage["errors"]; listed: Record<string, number>; kept: Record<string, number> }> {
      const settings = paneSettings(pane);
      const since = Date.parse(now()) - settings.backlogHours * 3_600_000;
      const threads: MailThreadSummary[] = [];
      const failed: MailThreadsPage["errors"] = [];
      // Per account, page by page (the unified view keeps only `max` threads of a page while every account's cursor moves on): the
      // backlog scan every inbox conversation of the backlog window (until 31/10 the newest 25 of all accounts), the daily scan every one
      // (until 31/10 the first 1,000 an account).
      const imap = new Set((await imapRecords(owner)).map((record) => record.accountEmail));
      for (const account of (only ?? await mailAccounts(owner, pane, "all")).filter((email) => !imap.has(email))) {
        let pageToken: string | undefined;
        do {
          // 13/12 goal e803: `pages` lets next()'s backlog and whole-inbox passes share one read (stable 14:03Z: 102 threads.get in the refused minute).
          const key = `${account}\n${pageToken ?? ""}`;
          const page = pages?.get(key) ?? await this.threads(owner, pane, { account, labelId: "INBOX", max: 50, ...(pageToken ? { pageToken } : {}) });
          if (!page.errors?.length) pages?.set(key, page);
          // 5/12: a page Gmail refused (info@example.invalid's rate limit) came back empty with no cursor and the pass counted the account as read.
          if (page.errors?.length) { failed.push(...page.errors); break; }
          threads.push(...page.threads);
          pageToken = page.nextPageToken ?? undefined;
          // Newest first: past the window's start the rest is older still.
          if (!wholeInbox && page.threads.some((thread) => thread.receivedAt && Date.parse(thread.receivedAt) < since)) break;
        } while (pageToken);
      }
      let created = 0;
      // The run's report (5/12 nous_msg:ef603fae): inbox threads listed per account and why each one made no item.
      const listed: Record<string, number> = {};
      const kept: Record<string, number> = {};
      const needsUser: Array<{ event: MailCopilotEvent; receivedAt: string | null; from?: string; subject?: string }> = [];
      const offer = async (thread: MailThreadSummary, previously?: MailCopilotEvent) => {
        await record(owner, { paneId: pane.id, runId, type: "TRIAGE", status: "PENDING", accountEmail: thread.account, threadId: thread.threadId, messageId: thread.messageId,
          message: `Triage: ${thread.subject || "(no subject)"} from ${thread.from.name || thread.from.address}`, payload: { from: thread.from, subject: thread.subject, snippet: thread.snippet, labelIds: thread.labelIds, receivedAt: thread.receivedAt,
            // Still in the inbox after this: the copilot sees what it decided before, so a settled conversation is not raised twice.
            ...(previously ? { previously: { type: previously.type, at: previously.createdAt, message: previously.message } } : {}) } });
        created += 1;
      };
      for (const thread of threads) {
        listed[thread.account] = (listed[thread.account] ?? 0) + 1;
        // 23/12 report audit: Gmail's INBOX list held a thread with no INBOX message (listed 35, counted 34); it was offered, archived and called NOT HANDLED.
        if (!thread.labelIds.includes("INBOX")) continue;
        if (!wholeInbox && (!thread.receivedAt || Date.parse(thread.receivedAt) < since || thread.automated)) continue;
        // Our own reply or draft at the end is no new mail: it never reopens a decided conversation (REV1127-006).
        const newestInbound = !thread.newestLabelIds?.some((label) => label === "SENT" || label === "DRAFT");
        const history = wholeInbox ? await repository.listEvents(owner, { accountEmail: thread.account, threadId: thread.threadId,
          types: ["TRIAGE", "MAIL_RECEIVED", "FIX_REQUESTED", "SKIPPED", "REVIEW_REQUESTED", "REVIEW_DECIDED", ...DECIDED_TYPES] }) : [];
        const decided = history.filter((event) => DECIDED_TYPES.includes(event.type) || event.type === "SKIPPED");
        const reviewsDecided = new Set(history.filter((event) => event.type === "REVIEW_DECIDED").map((event) => event.payload.reviewId));
        const seen = wholeInbox
          ? history
            // 5/12 nous_msg:b1206293: the daily pass checks every conversation still in the inbox again, whatever an earlier decision said (Regiocom,
            // Streamo, Proxmox waited from 3/12 behind one NEEDS_USER); the hourly pass keeps decisions, and one older than the newest mail no longer counts (26/11).
            .filter((event) => (offerSkipped !== true && decided.includes(event) && !(newestInbound && Date.parse(event.createdAt) < Date.parse(thread.receivedAt ?? ""))
              // 11/12 operator («γιατί παραβλέπει τα email»): an operator-started run's closing check re-offers threads whose LATEST decision (an older NEEDS_USER no longer hides a later skip) came from an earlier run, unless it waits on the operator.
              && (offerSkipped === false || event.runId === runId
                || (event === decided[0] && (KEPT_FOR_A_REASON.has(keptAs(event)) || Date.parse(event.createdAt) > offerSkipped.keepAfter))))
              || event.status === "PENDING" || event.status === "TAKEN"
              // A review the operator has not decided yet already waits on them: checking again would only make a second card.
              || (event.type === "REVIEW_REQUESTED" && !reviewsDecided.has(event.payload.reviewId)))
          : await repository.listEvents(owner, { accountEmail: thread.account, threadId: thread.threadId, types: ["TRIAGE", "MAIL_RECEIVED", "TRIAGED", "REPLIED", "DRAFTED", "ARCHIVED", "TRASHED", "LABELED", "SKIPPED", "NEEDS_USER"], limit: 1 });
        if (seen.length) {
          const why = seen.some((event) => event.status === "PENDING" || event.status === "TAKEN" || event.type === "REVIEW_REQUESTED") ? "waiting" : keptAs(seen[0]!);
          kept[why] = (kept[why] ?? 0) + 1;
          // 22/12 (NomadWing: answered 15:18, his own reply of 15:20 read as new mail and asked again): our newest message is no mail that waits, and one sent since the decision handled it.
          const replied = thread.newestLabelIds?.includes("SENT") && Date.parse(thread.receivedAt ?? "") > Date.parse(seen[0]!.createdAt);
          if (why === "NEEDS_USER" && !replied) needsUser.push({ event: seen[0]!, subject: thread.subject,
            ...(newestInbound ? { receivedAt: thread.receivedAt ?? null, from: thread.from.name || thread.from.address } : { receivedAt: null }) });
          continue;
        }
        await offer(thread, decided[0]);
      }
      // Operator 22/12 («θέλω να τρέχει όλα τα email»): the hourly and daily passes (`only`) also offer every IMAP mail no decision or waiting item names; ids first, so only those are read.
      for (const account of (only ?? []).filter((email) => imap.has(email))) {
        try {
          const client = await clientFor(owner, account);
          const events = (await repository.listEvents(owner, { accountEmail: account, types: ["TRIAGE", "MAIL_RECEIVED", "FIX_REQUESTED", "SKIPPED", ...DECIDED_TYPES] }))
            .filter((event) => event.type === "SKIPPED" || DECIDED_TYPES.includes(event.type) || event.status === "PENDING" || event.status === "TAKEN" || event.payload.restored);
          const known = new Map([...events].reverse().map((event) => [event.threadId, event])); // each mail's newest event
          const { ids } = await client.listThreads({ labelIds: ["INBOX"], maxResults: Number.MAX_SAFE_INTEGER });
          // Each mail is offered as it is read: a read that fails later leaves only the rest to the retry.
          await mapLimited(ids.filter((id) => !known.has(id)), 6, async (id) => {
            const thread = await threadSummary(account, await client.thread(id, "metadata"));
            if (thread) await offer(thread);
          });
          // Not awaited: the first sweep is hundreds of moves, and the sync of new mail waits for this pass.
          void this.archiveSettled(owner, pane, account, ids.filter((id) => { const last = known.get(id); return last && IMAP_SETTLED.has(keptAs(last)); })).catch(() => undefined);
        } catch (error) {
          failed.push({ account, message: gmailError(account, error).message.slice(0, 300) });
        }
      }
      if (needsUser.length && options.reaskNeedsUser) await options.reaskNeedsUser(owner, pane, needsUser).catch((error: unknown) => record(owner, { paneId: pane.id, runId,
        type: "NOTE", message: `Needs you re-ask failed: ${error instanceof Error ? error.message : String(error)}` }));
      return { created, failed, listed, kept };
    },
    /** IMAP mail the copilot settled with nothing left for anyone goes to the Archive folder, with no copilot turn; one sweep an account at a time. */
    async archiveSettled(owner: string, pane: Pane, account: string, ids: string[]): Promise<void> {
      const key = `${owner}|${account}`;
      if (sweeping.has(key)) return;
      sweeping.add(key);
      let archived = 0;
      const failure = await mapLimited(ids, 3, async (id) => {
        await this.modify(owner, pane, id, { account, action: "archive" }, "agent").then(() => { archived += 1; }, (error: Error) => {
          // A guard's refusal (a day old, an offer, a restored shape) or a mail already gone leaves it; a server error ends the sweep.
          if (!(error instanceof SpaceConflictError) || (error.cause instanceof GmailMailboxError && error.cause.status !== 404)) throw error;
        });
      }).then(() => null, (error: Error) => error).finally(() => sweeping.delete(key));
      if (archived || failure) await record(owner, { paneId: pane.id, type: "NOTE", accountEmail: account, payload: { archived },
        message: `Archived ${archived} settled mail(s) of ${account}${failure ? `; stopped: ${failure.message}` : ""}` });
    },
    /** Every pane account's INBOX thread count as Gmail itself counts it (one call each, no paging), or why Gmail did not answer. */
    async inboxCounts(owner: string, pane: Pane | null): Promise<Array<{ account: string; threads: number | null; error: string | null }>> {
      // An IMAP inbox keeps its last day (IMAP_ARCHIVE_AFTER_MS); "left for you" counts Gmail inboxes only.
      const imap = new Set((await imapRecords(owner)).map((record) => record.accountEmail));
      return mapLimited((await mailAccounts(owner, pane, "all")).filter((email) => !imap.has(email)), 4, async (account) => {
        try {
          return { account, threads: await (await clientFor(owner, account)).labelThreads("INBOX"), error: null };
        } catch (error) {
          return { account, threads: null, error: gmailError(account, error).message.slice(0, 300) };
        }
      });
    },
    /** What the agent needs for one item: the conversation as text and the memories about its sender. */
    async itemContext(owner: string, pane: Pane, item: MailCopilotEvent) {
      if (!item.accountEmail || !item.threadId) return { thread: null, memories: [] as MailCopilotMemory[], habits: null };
      const thread = await this.thread(owner, pane, item.accountEmail, item.threadId).catch(() => null);
      // The correspondent, never the operator's own reply at the end of the thread.
      const newest = thread ? [...thread.messages].reverse().find((message) => message.from.address.toLowerCase() !== item.accountEmail) ?? thread.messages.at(-1) ?? null : null;
      const memories = newest ? await this.recallMemory(owner, { query: newest.subject, contactEmail: newest.from.address, domain: senderDomain(newest.from.address) }) : [];
      // How the operator handled this sender and this kind of mail before, on this account: the copilot's main guide.
      const habits = newest ? await habitsFor(owner, item.accountEmail, { from: newest.from.address, subject: newest.subject }).catch(() => null) : null;
      // 53 refused archives a day (17/12): the agent learns the restore guard before it tries, not from the refusal.
      const keepInInbox = thread ? await restoredShape(owner, await clientFor(owner, item.accountEmail), item.accountEmail, item.threadId).catch(() => null) : null;
      return { thread: thread ? fitThreadText(agentThread(thread)) : null, memories, habits,
        ...(keepInInbox ? { keepInInbox: `Leave it in the inbox (archive, trash and move are refused): ${keepInInbox}. Report needs_user if it waits on the operator, else skipped.` } : {}) };
    },
    async reportItem(owner: string, pane: Pane, input: { eventId: string; outcome: "replied" | "drafted" | "archived" | "labeled" | "skipped" | "needs_user" | "learned" | "fixed"; summary: string; memoryIds: string[]; ask?: string; stated?: NeedsYouStated; afterRules?: boolean; askedIn?: string; alert?: "SECURITY_ALERT" | "PAYMENT_FAILED" }) {
      const item = await repository.getEvent(owner, input.eventId);
      if (!item || item.status === null) throw new SpaceNotFoundError(`Work item ${input.eventId} was not found.`);
      if (item.status === "DONE") throw new SpaceConflictError("That item was already reported.");
      if (input.outcome === "needs_user" && !input.afterRules) await refuseCoveredAsk(owner, item, input.ask ?? input.summary);
      if (input.outcome === "archived" && item.accountEmail && item.threadId) await this.refuseOfferArchive(owner, pane, item.accountEmail, item.threadId);
      // C (2/11): "replied" only with a message Space sent in the thread since the item came; a draft is "drafted" (DRAFT, not sent).
      const sent = input.outcome === "replied" && item.threadId ? (await repository.listEvents(owner, { types: ["SENT"], threadId: item.threadId })).find((event) => event.createdAt >= item.createdAt) : undefined;
      if (input.outcome === "replied" && !sent?.messageId) throw new SpaceConflictError(`Not recorded: Space sent no message in this thread since ${item.createdAt.slice(0, 16)} UTC, so it is not replied. `
        + "Report it as drafted (DRAFT, not sent) or raise a review; nothing was recorded.");
      // Gmail only: Space itself archives an IMAP mailbox's settled mail a day later.
      const gmail = (input.outcome === "archived" || input.outcome === "skipped") && item.accountEmail && item.threadId && !(await imapRecords(owner)).some((record) => record.accountEmail === item.accountEmail)
        ? await clientFor(owner, item.accountEmail).catch(() => null) : null;
      // 22/12 report audit: 4 threads reported archived were still in the INBOX, with no archive ever made.
      if (gmail && input.outcome === "archived" && ((await gmail.thread(item.threadId!, "metadata").catch(() => null))?.messages as GmailJson[] | undefined)?.some((message) => (message.labelIds as string[] | undefined)?.includes("INBOX")))
        throw new SpaceConflictError("Not recorded: Gmail still has this thread in the INBOX, so it is not archived. Archive it first; when the archive is refused, report needs_user if it waits on the operator, else skipped.");
      const restored = gmail && input.outcome === "skipped" ? await restoredShape(owner, gmail, item.accountEmail!, item.threadId!).catch(() => null) : null;
      const offerKept = gmail && input.outcome === "skipped" ? await this.refuseOfferArchive(owner, pane, item.accountEmail!, item.threadId!).then(() => false, (error) => error instanceof SpaceConflictError) : false;
      await repository.setItemStatus(owner, item.id, "DONE");
      // Operator 7/12 nous_msg:3ba3b416: a Skroutz order goes to Nous for a read-only runner check, never an operator question nor a "need you" count.
      const skroutz = input.outcome === "needs_user" && skroutzOrder(`${(item.payload.from as { address?: string } | undefined)?.address ?? ""}\n${String(item.payload.subject ?? "")}\n${input.ask ?? ""}\n${input.summary}`);
      const skippedOrder = input.outcome === "skipped" && skroutzOrder(`${(item.payload.from as { address?: string } | undefined)?.address ?? ""}\n${String(item.payload.subject ?? "")}`);
      const run = await repository.getActiveRun(pane.id);
      const counterKey = skroutz ? "toNous" : { replied: "replied", drafted: "drafted", archived: "archived", labeled: "labeled", skipped: "skipped", needs_user: "needsUser", learned: "skipped", fixed: "fixed" }[input.outcome] as keyof MailCopilotRun["counters"];
      if (run && run.ownerUserId === owner) await repository.updateRun(owner, run.id, { counters: { ...run.counters, [counterKey]: run.counters[counterKey] + 1 }, currentEventId: null, lastActivityAt: now() });
      const type: MailCopilotEventType = skroutz ? "TRIAGED" : { replied: "REPLIED", drafted: "DRAFTED", archived: "ARCHIVED", labeled: "LABELED", skipped: "SKIPPED", needs_user: "NEEDS_USER", learned: "TRIAGED", fixed: "FIXED" }[input.outcome] as MailCopilotEventType;
      await repository.touchMemories(owner, input.memoryIds);
      // Operator rule 28/11 (card 4016c8f8; «Ignore it» on 4751542c, 35ba4ba8, 9839406f, 41d680f8): a job test or interview invite is the Job Copilot's, never a Mail Copilot card.
      const forJobCopilot = input.outcome === "needs_user" && (await this.threadAsks(owner, pane, item.accountEmail ?? undefined, item.threadId)).jobInvite;
      if (skroutz) await Promise.resolve(options.notice?.(owner, `skroutz-order:${item.accountEmail}:${item.threadId ?? item.id}`, `${pane.title} handed you a Skroutz order `
        + `(${item.accountEmail}, thread ${item.threadId}): ${input.ask ?? input.summary} ${SKROUTZ_ORDER_NOTE}`, true)).catch(() => undefined);
      // A fixed hand-off teaches the copilot how this kind of mail is fixed, with what the operator asked and decided.
      const lesson = item.type === "FIX_REQUESTED" && input.outcome === "fixed" ? await rememberFix(owner, item, input.summary).catch(() => null) : null;
      const message = sent ? `${input.summary} (sent: ${sent.messageId})` : input.outcome === "drafted" ? `DRAFT, not sent: ${input.summary}` : input.summary;
      return record(owner, { paneId: pane.id, runId: run?.id ?? null, type, accountEmail: item.accountEmail, threadId: item.threadId, messageId: item.messageId, message,
        payload: { itemId: item.id, outcome: input.outcome, memoryIds: input.memoryIds, ...(input.outcome === "needs_user" && input.ask ? { ask: input.ask } : {}), ...(input.outcome === "needs_user" && input.stated ? { stated: input.stated } : {}), ...(input.outcome === "needs_user" && !input.ask && input.askedIn ? { askedIn: input.askedIn } : {}), ...(input.outcome === "needs_user" && input.alert ? { alert: input.alert } : {}), ...(lesson ? { lessonMemoryId: lesson.id } : {}), ...(forJobCopilot ? { forJobCopilot: true } : {}), ...(skroutz || skippedOrder ? { skroutzOrder: true } : {}), ...(restored ? { operatorRestored: true } : {}), ...(offerKept ? { offerKept: true } : {}) } });
    },
    // ---- questions and reviews ---------------------------------------------------------------
    async askQuestion(owner: string, pane: Pane, input: { question: string; options?: string[]; recommended?: string; accountEmail?: string; threadId?: string; afterMemory?: boolean; stated?: NeedsYouStated }) {
      // The same question still open in this pane (an agent's retry) is the same card, never a second one.
      const open = (await this.pendingItems(owner, pane.id)).find((item) => item.kind === "QUESTION" && item.payload.question === input.question && item.threadId === (input.threadId ?? null));
      if (open) return { questionId: open.id, answered: false as const };
      const asked = await this.threadAsks(owner, pane, input.accountEmail, input.threadId);
      await refuseForbidden(owner, input.question, undefined, undefined, asked.asks, undefined, false, undefined, input.threadId, asked.inboundText);
      // R13-5 (Job's item 34 for Mail): the copilot's own memories that may answer it come back first, nothing asked.
      // Every memory a question word finds, up to the memory list's page of 200 (until 31/10 five a word).
      const memoryHits = input.afterMemory ? [] : await questionMemoryHits((query) => repository.listMemory(owner, { query, kinds: ["CONTACT", "FACT", "LESSON", "PREFERENCE"] }), input.question);
      if (memoryHits.length) return { questionId: null, answered: false as const, memoryHits, note: MEMORY_HITS_NOTE };
      const questionId = `mailq:${randomBytes(9).toString("base64url")}`;
      await record(owner, { paneId: pane.id, type: "QUESTION", accountEmail: input.accountEmail ?? null, threadId: input.threadId ?? null, message: `Needs you: ${input.question}`,
        payload: { questionId, question: input.question, options: input.options ?? [], ...(input.recommended ? { recommended: input.recommended } : {}), ...(input.stated ? { stated: input.stated } : {}) } });
      return { questionId, answered: false as const };
    },
    /** by NOUS: Nous, the mind of SpaceApp, answered for the operator (its answer is the agent's memory, not the operator's voice). */
    async answerQuestion(owner: string, pane: Pane, input: { questionId: string; answer: string }, by: "USER" | "NOUS" = "USER", railBy?: RailAnswerBy) {
      const events = await repository.listEvents(owner, { types: ["QUESTION"] });
      const question = events.find((event) => event.payload.questionId === input.questionId);
      if (!question) throw withHoldCode(new SpaceNotFoundError("The question was not found."), "QUESTION_GONE");
      // Audit 19/12: an answer about one thread was saved for every mail; it keeps the thread's sender (recall reads contact and domain).
      const [received] = question.threadId ? await repository.listEvents(owner, { threadId: question.threadId, types: ["MAIL_RECEIVED"], limit: 1 }) : [];
      const sender = (received?.payload.from as { address?: string } | null | undefined)?.address?.toLowerCase() || null;
      const memory = await repository.upsertMemory({ ownerUserId: owner, kind: "FACT", key: String(question.payload.question).toLowerCase().slice(0, 300), text: input.answer, contactEmail: sender,
        domain: sender ? senderDomain(sender) || null : null, accountEmail: question.accountEmail, tags: ["question"], source: by === "NOUS" ? "AGENT" : "USER", confidence: 0.9, pinned: false });
      await record(owner, { paneId: pane.id, type: "ANSWERED", accountEmail: question.accountEmail, threadId: question.threadId, message: `${by === "NOUS" ? "Nous" : "You"} answered: ${input.answer.slice(0, 200)}`, payload: { questionId: input.questionId, answer: input.answer, memoryId: memory.id, answeredBy: by, ...(railBy ? { by: railBy } : {}) } });
      return { memory };
    },
    async waitForAnswer(owner: string, input: { questionId: string; waitMs: number }) {
      const deadline = Date.now() + Math.min(input.waitMs, NEXT_MAX_WAIT_MS);
      for (;;) {
        const answered = (await repository.listEvents(owner, { types: ["ANSWERED"] })).find((event) => event.payload.questionId === input.questionId);
        if (answered) return { answered: true as const, answer: String(answered.payload.answer ?? ""), answeredAt: answered.createdAt };
        if (Date.now() >= deadline) return { answered: false as const, answer: null };
        await sleep(Math.min(NEXT_POLL_MS, Math.max(0, deadline - Date.now())));
      }
    },
    /**
     * A (2/11): whether the thread's newest mail from the other side asks to schedule a call, interview or meeting, (3/11) asks the candidate
     * to write or confirm, or (5/11) is about a test or assessment to act on (`asks`; false when unread). `ownOnly` (5/11 GrowMind, thread
     * 1a1a6dd84e85adcd: our own application with the CV, refused by a rejection memory): the thread was read and holds only the account's own
     * mail (drafts, sent), so it answers no rejection, closing or receipt. `inboundText`: that mail's own words, quoted history stripped (`replySays`).
     */
    async threadAsks(owner: string, pane: Pane, account?: string, threadId?: string | null): Promise<{ asks: boolean; ownOnly: boolean; jobInvite: boolean; inboundText?: string; inboundSubject?: string }> {
      if (!account || !threadId) return { asks: false, ownOnly: false, jobInvite: false };
      const thread = await this.thread(owner, pane, account, threadId).catch(() => null);
      const inbound = thread ? [...thread.messages].reverse().find((message) => message.from.address.toLowerCase() !== thread.account.toLowerCase()) : undefined;
      const text = inbound ? `${inbound.subject}\n${inbound.text}` : "";
      // Φ3 (16): the classifier's typed kind of that mail; REV1130-005: a job invite only in a thread Job Copilot filed.
      const kind = inbound ? await threadAskKind(text, options.classify) : null;
      const invite = kind === "JOB_INVITE";
      // 23/12: 9 of 10 hirelo1 invites got no answer and became cards; unread, only "Action needed" (test and interview invites) says so.
      const jobInvite = (invite || (Boolean(inbound) && kind === null)) && await clientFor(owner, thread!.account).then((client) => client.labels()).then((labels) => {
        const jobIds = new Set(invite ? jobLabelIdsOf(labels) : labels.filter((label) => label.name === JOB_APPLY_MAIL_LABELS.ACTION_NEEDED).map((label) => label.id));
        return thread!.messages.some((message) => message.labelIds.some((id) => jobIds.has(id)));
      }, () => false);
      return { asks: invite || kind === "ASKS", ownOnly: Boolean(thread && !inbound), jobInvite,
        inboundText: inbound ? mailQuoteSplit(inbound.text).text : undefined, inboundSubject: inbound?.subject };
    },
    /**
     * Operator 2/12 (nous_msg:bf44f2bd, STACKIT thread 1a232183470b41f1): funding, program, credits or investor mail whose newest inbound
     * mail offers a next step (a call, a partnership, an alternative, a contact) and that no review, question or needs-you item took up yet
     * may not leave the inbox (mailmem:SLvZ9IZgCRc4: a draft and the operator's review). Throws on an offer (stepKind), also when the classifier is unsure or silent on it; a thread Gmail does not return passes.
     */
    async refuseOfferArchive(owner: string, pane: Pane | null, account: string, threadId: string): Promise<void> {
      const thread = await this.thread(owner, pane, account, threadId).catch(() => null);
      const inbound = thread ? [...thread.messages].reverse().find((message) => message.from.address.toLowerCase() !== thread.account.toLowerCase()) : undefined;
      if (!inbound) return;
      const text = `${inbound.subject}\n${inbound.text}`;
      const funding = await fundingKind(text, options.classify);
      if (funding !== "PROGRAM" && funding !== "FUNDING") return;
      if (await stepKind(text, options.classify) === "NONE") return;
      const since = inbound.receivedAt ? new Date(Date.parse(inbound.receivedAt) - 60_000).toISOString() : undefined;
      if ((await repository.listEvents(owner, { accountEmail: account, threadId, types: HANDED_OVER, ...(since ? { since } : {}) })).length) return;
      throw new SpaceConflictError(`Not archived: "${inbound.subject}" is funding or program mail that offers, or may offer, a next step. Read it again. `
        + "If it offers one, it is never closed as a plain rejection or \"no answer\" (operator rule mailmem:SLvZ9IZgCRc4): draft the reply that takes the offer up "
        + "and raise it with space_mail_review_request, or report needs_user with the offer as the ask. If it offers none, leave it in the inbox and report skipped. Nothing was changed.");
    },
    /** The agent's reply waits for the operator: approve (the server sends it), edit (sends the edit, learns the difference) or reject. */
    async requestReview(owner: string, pane: Pane, input: { draft: MailComposeInput; summary: string; reasoning?: string; operatorOrder?: string; attachmentsFrom?: string; paymentCheck?: PaymentCheck; stockCheck?: StockCheck; courtesy?: true; askerPaneId?: string; replaces?: string[] }) {
      await mailAccounts(owner, pane, input.draft.account);
      const placeholder = placeholderDraft(input.draft, input.summary);
      if (placeholder) throw new SpaceConflictError(`Not a review: ${placeholder}. Raise a review only for the real mail you mean to send, with its real recipient, text and a summary of what it is. No review was raised.`);
      if (needsPaymentCheck(input.draft) && !input.paymentCheck) throw new SpaceConflictError(`${PAYMENT_CHECK_MISSING} No review was raised.`);
      if (paidClaimWithoutPayment(input.draft, input.paymentCheck)) throw new SpaceConflictError(PAID_CLAIM_NOT_FOUND);
      // GrowMind 5/11 (thread 1a1a6dd84e85adcd: a Gmail draft with the CV attached): the files of that message go out with the approved reply.
      const files = input.attachmentsFrom ? (await attachmentsOf(await clientFor(owner, input.draft.account), input.draft.account, input.attachmentsFrom))
        .map((file) => ({ filename: file.filename, mimeType: file.mimeType, size: file.size })) : [];
      if (input.attachmentsFrom && !files.length) throw new SpaceConflictError(`${input.attachmentsFrom} holds no attachments; nothing was recorded.`);
      const order = await operatorOrder(options.operatorMessages, owner, input.operatorOrder);
      const { asks: scheduling, ownOnly, inboundText, inboundSubject } = await this.threadAsks(owner, pane, input.draft.account, input.draft.threadId);
      let overrides: string | undefined;
      let from: string | undefined;
      try {
        // 16/11 Fluence (jobapp:u_oEYfHfSnZ_): a new mail (no thread) answers no rejection or receipt, so the rejection rule does not refuse it.
        overrides = await refuseForbidden(owner, `${input.draft.subject} ${input.summary}`, input.draft.to[0], input.draft.account, scheduling || ownOnly || !input.draft.threadId, order, true,
          { text: `${input.draft.subject}\n${input.draft.text}`, files: files.length }, input.draft.threadId, inboundText);
        await refuseCommitment(owner, input.draft, scheduling);
        await refuseMixedCompanies(owner, `${input.draft.subject}\n${input.draft.text}\n${input.summary}`, "No review was raised.");
        // The operator's order lets a language the check misreads through (a Greek company on a .com domain); a test mail never.
        const client = await clientFor(owner, input.draft.account);
        await refuseThirdPartyIssue(client, input.draft, inboundText, "No review was raised.", !order);
        await refuseWorkingSigninSupport(owner, input.draft, order);
        // 23/11 Banggood, 26/11 Affinera (decisions e9aea0da, 7763df63): approved reviews the send then refused; the same check now runs before the card.
        const original = input.draft.inReplyToMessageId ? await client.message(input.draft.inReplyToMessageId, "metadata").catch((error) => { throw gmailError(input.draft.account, error); }) : null;
        const { sender, unsendable, reason } = await replySender(owner, client, input.draft, original);
        if (unsendable) throw new SpaceConflictError(`${unsendable.why} No review was raised: ${unsendable.remedy}`);
        from = sender.from;
        // The card says why this From (operator 3/12, nous_msg:b8dd0b77).
        if (reason) input = { ...input, reasoning: [`From ${sender.from}: ${reason}`, input.reasoning].filter(Boolean).join("\n") };
      } catch (error) { await tellBlocked(owner, input.draft, error); throw error; }
      // After every gate. Operator 3/12 (Pharos, mailrev:exampleRev37 approved in the Mail pane, then mailrev:exampleRev29 sent the same mail again 81 s later): the same mail is one review.
      const same = await sameReview(owner, input.draft);
      if (same?.sentAt) throw new SpaceConflictError(`This mail already went out at ${same.sentAt} (${same.reviewId}, approved). No new review was raised and nothing was sent again.`);
      if (same) return { reviewId: same.reviewId, ...(same.operatorReads ? { operatorReads: same.operatorReads } : {}) };
      // R12-4: a reply an approved REPLY rule covers (the recipient as its sender, the thread's inbound subject) recommends Approve on the card.
      const facts = { from: input.draft.to[0] ?? "", subject: inboundSubject ?? input.draft.subject, labelIds: [], hasAttachment: false };
      const vouched = (await repository.listRules(owner, { status: ["APPROVED"], accountEmail: input.draft.account }))
        .some((rule) => rule.action.type === "REPLY" && mailRuleMatches(rule.condition, facts)) ? "RULE" : null;
      const reviewId = `mailrev:${randomBytes(9).toString("base64url")}`;
      const message = `Review: ${input.summary}${overrides ? ` (${overrides})` : ""}${files.length ? ` [attachments: ${files.map((file) => file.filename).join(", ")}]` : ""}`;
      // Nous 13/11 (mailrev:exampleRev33, Akamai credits, held for Nous under "May send" against mailmem:SLvZ9IZgCRc4): a review a rule memory
      // says the operator reads first goes to the operator's Needs you, never held for Nous (isNousApproval reads `operatorReads`).
      // Operator 3/12 (nous_msg:d2349e51): an example.invalid customer reply is the operator's card too, never held for Nous.
      // Operator 5/12 nous_msg:0b844c99: a courtesy reply the copilot flags and whose text commits nothing is Nous's under "May send" like any review.
      const courtesy = input.courtesy === true && courtesyReply(input.draft);
      const operatorReads = operatorReadsAccount([input.draft.account, from]) && !courtesy ? "example.invalid"
        : (await requiredMemory(owner, input.draft, message, input.draft.account, input.reasoning, courtesy).catch(() => null))?.id;
      await record(owner, { paneId: pane.id, type: "REVIEW_REQUESTED", accountEmail: input.draft.account, threadId: input.draft.threadId ?? null, messageId: input.draft.inReplyToMessageId ?? null,
        message, payload: { reviewId, draft: input.draft, ...(input.askerPaneId ? { askerPaneId: input.askerPaneId } : {}), ...(operatorReads ? { operatorReads } : {}), ...(courtesy ? { courtesy } : {}), ...(from ? { from } : {}),
          ...(files.length ? { attachmentsFrom: input.attachmentsFrom, attachments: files } : {}),
          reasoning: [paymentLine(input.paymentCheck), stockLine(input.stockCheck), overrides, input.reasoning].filter(Boolean).join("\n") || null,
          ...(input.paymentCheck ? { paymentCheck: input.paymentCheck } : {}), ...(input.stockCheck ? { stockCheck: input.stockCheck } : {}), ...(order ? { operatorOrder: order } : {}), ...(vouched ? { vouched } : {}) } });
      await supersedeReplaced(owner, pane, input.draft, input.replaces ?? [], reviewId);
      return { reviewId, ...(overrides ? { overrides } : {}), ...(operatorReads ? { operatorReads } : {}) };
    },
    /** An answer to a calendar invitation waits for the operator like a reply (Nous 12/11): the server answers only once it is approved. */
    async requestRsvp(owner: string, pane: Pane, input: MailCopilotRsvpRequest) {
      const { account, summary, threadId, ...rsvp } = input;
      await mailAccounts(owner, pane, account);
      // 15/11 (decision f4996c2b: an invitation to crew@spaceapp.dev was in no connected calendar; the approved "Yes" failed 404): found before the ask.
      const found = await (await calendarAccess(owner, account)).tool(owner, "calendar.respond", { ...rsvp, account, check: true });
      if (found.status === "BLOCKED") throw new SpaceConflictError(`${found.statusReason} No review was raised: the invitation must be in ${account}'s calendar to be answered.`);
      const reviewId = `mailrev:${randomBytes(9).toString("base64url")}`;
      await record(owner, { paneId: pane.id, type: "REVIEW_REQUESTED", accountEmail: account, threadId: threadId ?? null,
        message: `Review: answer "${RSVP_LABEL[rsvp.response]}" to the invitation: ${summary}`, payload: { reviewId, rsvp, reasoning: null } });
      return { reviewId };
    },
    /**
     * Nous 13/11 (mailrev:exampleRev38 went out under maySend): the rule memory that requires this review (funding mail: "the operator reads
     * it before it goes out"), read with the words and addresses it was raised with; null when none does or the review is unknown.
     */
    /** The draft a review sends, for a Nous decision's "What it sends" (operator 13/11 21:43 WIB: "show everything" showed nothing); null when unknown or an RSVP. */
    async reviewDraft(owner: string, reviewId: string) {
      const review = (await repository.listEvents(owner, { types: ["REVIEW_REQUESTED"] })).find((event) => event.payload.reviewId === reviewId);
      const draft = review?.payload.draft as MailComposeInput | undefined;
      if (!draft) return null;
      const files = (review!.payload.attachments as Array<{ filename: string }> | undefined) ?? [];
      // Daily Nous errors 27/11 (decision e561e184, E2B thanks): the card said "From: space_mailbox_2@gmail.com", the mailbox, while a reply goes from the
      // Send-as address the thread was written to; the operator declined over it. Show the sender the send uses (replySender), the mailbox only if Gmail is unreachable.
      // The sender and the answered thread are separate Gmail reads, read together: the decision card waited for both in turn (13/12: 57 opens ≥1 s a week, p50 2.3 s).
      const [from, thread] = await Promise.all([shownFrom(owner, reviewId, draft),
      // Operator 5/12 nous_msg:0b844c99: the decision shows the mail the reply answers too; without it when Gmail cannot be read.
      draft.threadId ? this.thread(owner, null, draft.account, draft.threadId).catch(() => null) : null]);
      const incoming = thread ? answeredMail(thread, draft.inReplyToMessageId) : undefined;
      const answers = incoming ? [`From: ${incoming.from.name ? `${incoming.from.name} <${incoming.from.address}>` : incoming.from.address}`, ...(incoming.receivedAt ? [`Date: ${incoming.receivedAt}`] : []),
        `Subject: ${incoming.subject}`, "", mailQuoteSplit(incoming.text).text].join("\n") : undefined;
      return { headers: [["From", from],["To", draft.to.join(", ")], ["Cc", (draft.cc ?? []).join(", ")], ["Bcc", (draft.bcc ?? []).join(", ")], ["Subject", draft.subject],
        ["Attachments", files.map((file) => file.filename).join(", ")]] as Array<[string, string]>, body: draft.text, ...(answers ? { answers } : {}) };
    },
    /** Queue.md 1219 (decision 7763df63 26/11): why approving this review would fail at the send (its thread's corporate address has no "Send mail as" route), null when it would go. */
    async reviewUnsendable(owner: string, reviewId: string): Promise<{ why: string; replacedBy?: string } | null> {
      // Daily Nous errors 05/12 (nous_decision:df5fd93b): an ask on a review replaced 13 s before was approved at once and failed at the send.
      const replaced = (await repository.listEvents(owner, { types: ["REVIEW_DECIDED"] })).find((event) => event.payload.reviewId === reviewId && event.payload.decision === "superseded");
      if (replaced) return { why: `${reviewId} was replaced by ${String(replaced.payload.replacedBy)}; nothing was sent.`, replacedBy: String(replaced.payload.replacedBy) };
      const review = (await repository.listEvents(owner, { types: ["REVIEW_REQUESTED"] })).find((event) => event.payload.reviewId === reviewId);
      const draft = review?.payload.draft as MailComposeInput | undefined;
      const why = draft ? await draftUnsendable(owner, draft) : null;
      return why ? { why } : null;
    },
    draftUnsendable,
    draftSender,
    /** The mailbox and From a review sends with, from its record (Nous's example.invalid hold, allowances.ts operatorReadsAccount); [] when unknown. */
    async reviewSenders(owner: string, reviewId: string, editText?: string) {
      const review = (await repository.listEvents(owner, { types: ["REVIEW_REQUESTED"] })).find((event) => event.payload.reviewId === reviewId);
      const draft = review?.payload.draft as MailComposeInput | undefined;
      // Operator 5/12 nous_msg:0b844c99: a courtesy review holds nothing while the text it sends (an edit's too) still commits nothing.
      if (review?.payload.courtesy === true && draft && courtesyReply({ ...draft, text: editText ?? draft.text })) return [];
      // Operator 4/12 nous_msg:ce8cce07: payment or refund mail from any mailbox holds as example.invalid mail does: no allowance, "Always approve" or Away grant sends it.
      return [review?.accountEmail, draft?.account, review?.payload.from, shopMailForOperator(draft) ? LUMORA_MAILBOX : null].filter((value): value is string => typeof value === "string" && Boolean(value));
    },
    async reviewRequiredBy(owner: string, reviewId: string) {
      const review = (await repository.listEvents(owner, { types: ["REVIEW_REQUESTED"] })).find((event) => event.payload.reviewId === reviewId);
      const draft = review?.payload.draft as MailComposeInput | undefined;
      return review ? requiredMemory(owner, draft, review.message, review.accountEmail, typeof review.payload.reasoning === "string" ? review.payload.reasoning : null,
        review.payload.courtesy === true && Boolean(draft && courtesyReply(draft))) : null;
    },
    /**
     * One decision and one Gmail send per review (stable 2026-10-17: one approval went to Hetzner twice, 9 s apart): a decided
     * review answers its recorded decision, and a decision already running is shared by the calls that arrive meanwhile.
     * shortcut: the in-flight guard is per process; the API runs one, a second process would need a database claim.
     */
    async decideReview(owner: string, pane: Pane, input: MailCopilotReviewDecision, by?: RailAnswerBy) {
      const key = `${owner}\u0000${input.reviewId}`;
      const running = deciding.get(key);
      if (running) return running;
      const decision = this.decideReviewOnce(owner, pane, input, by).finally(() => deciding.delete(key));
      deciding.set(key, decision);
      return decision;
    },
    /** `by`: who ran it when not the rail itself (RailAnswerBy), so the decision ledger never scores it as the operator's rail answer (goal 7365014c). */
    async decideReviewOnce(owner: string, pane: Pane, input: MailCopilotReviewDecision, by?: RailAnswerBy) {
      const decided = (await repository.listEvents(owner, { types: ["REVIEW_DECIDED"] })).find((event) => event.payload.reviewId === input.reviewId);
      if (decided?.payload.decision === "superseded") throw new SpaceConflictError(`${input.reviewId} was replaced by ${String(decided.payload.replacedBy)}; nothing was sent. Decide that review.`);
      if (decided) return { decision: decided.payload.decision as MailCopilotReviewDecision["decision"], sent: (decided.payload.sent ?? null) as { messageId: string; threadId: string } | null };
      const review = (await repository.listEvents(owner, { types: ["REVIEW_REQUESTED"] })).find((event) => event.payload.reviewId === input.reviewId);
      if (!review) throw new SpaceNotFoundError("The review was not found.");
      const rsvp = review.payload.rsvp as MailCopilotRsvp | undefined;
      if (rsvp && review.accountEmail) {
        let answered: unknown = null;
        if (input.decision !== "reject") {
          const comment = input.decision === "edit" && input.text?.trim() ? input.text.trim() : rsvp.comment;
          const outcome = await (await calendarAccess(owner, review.accountEmail)).tool(owner, "calendar.respond", { ...rsvp, ...(comment ? { comment } : {}), account: review.accountEmail });
          if (outcome.status === "BLOCKED") throw new SpaceConflictError(outcome.statusReason);
          answered = outcome.result;
        }
        await record(owner, { paneId: pane.id, type: "REVIEW_DECIDED", accountEmail: review.accountEmail, threadId: review.threadId,
          message: answered ? `You approved the calendar answer; "${RSVP_LABEL[rsvp.response]}" was sent` : `You rejected the calendar answer${input.note ? `: ${input.note}` : ""}`,
          payload: { reviewId: input.reviewId, decision: input.decision, note: input.note ?? null, sent: null, answered, ...(by ? { by } : {}) } });
        if (answered && review.threadId) await closeHandledItems(owner, review.accountEmail, review.threadId).catch(() => undefined);
        return { decision: input.decision, sent: null };
      }
      const draft = review.payload.draft as MailComposeInput;
      let sent: { messageId: string; threadId: string } | null = null;
      if (input.decision !== "reject") {
        const text = input.decision === "edit" && input.text !== undefined ? input.text : draft.text;
        if (!review.payload.paymentCheck && needsPaymentCheck({ ...draft, text })) throw new SpaceConflictError(`Approval refused. ${PAYMENT_CHECK_MISSING} Reject this review instead.`);
        // Aurora 13/12 (nous_decision:fa0a12bf sent this mail as MAIL_SEND on 10/12; approving the still-open mailrev:TldzidMe0pr0 sent it again): Gmail's SENT is read first.
        const thread = draft.threadId ? await this.thread(owner, pane, draft.account, draft.threadId).catch(() => null) : null;
        const earlier = thread ? sentAlready(thread, { ...draft, text }) : null;
        if (earlier) {
          sent = { messageId: earlier.messageId, threadId: earlier.threadId };
          await record(owner, { paneId: pane.id, type: "REVIEW_DECIDED", accountEmail: review.accountEmail, threadId: review.threadId, messageId: earlier.messageId,
            message: `Not sent again: this reply already went out at ${earlier.receivedAt ?? "an earlier time"} (${earlier.messageId})`,
            payload: { reviewId: input.reviewId, decision: input.decision, note: input.note ?? null, sent, alreadySent: true, ...(by ? { by } : {}) } });
          if (review.accountEmail && review.threadId) await closeHandledItems(owner, review.accountEmail, review.threadId).catch(() => undefined);
          return { decision: input.decision, sent, alreadySent: true as const };
        }
        const files = review.payload.attachments as Array<{ filename: string; size: number }> | undefined;
        sent = await this.send(owner, pane, { ...draft, text }, "review", undefined,
          typeof review.payload.attachmentsFrom === "string" && files ? { from: review.payload.attachmentsFrom, approved: files } : undefined);
        if (input.decision === "edit" && text !== draft.text) {
          await repository.upsertMemory({ ownerUserId: owner, kind: "LESSON", key: null, text: reviewEditMemoryText(`For "${draft.subject.slice(0, 120)}" to ${draft.to.join(", ")} the operator changed the reply`, draft.text.slice(0, 1200), text.slice(0, 1200)),
            contactEmail: draft.to[0] ?? null, domain: draft.to[0] ? senderDomain(draft.to[0]) : null, accountEmail: draft.account, tags: ["review-edit"], source: "LEARNED", confidence: 0.7, pinned: false });
        }
      }
      await record(owner, { paneId: pane.id, type: "REVIEW_DECIDED", accountEmail: review.accountEmail, threadId: review.threadId, messageId: sent?.messageId ?? null,
        message: input.decision === "approve" ? "You approved the reply; it was sent" : input.decision === "edit" ? "You edited the reply; your version was sent" : `You rejected the reply${input.note ? `: ${input.note}` : ""}`,
        payload: { reviewId: input.reviewId, decision: input.decision, note: input.note ?? null, sent, ...(by ? { by } : {}) } });
      // 2/11 (Orbfusion: a NEEDS_USER card stayed in Needs you after its review was sent): a sent review settles its thread's waiting items and cards.
      if (sent && review.accountEmail && review.threadId) await closeHandledItems(owner, review.accountEmail, review.threadId).catch(() => undefined);
      return { decision: input.decision, sent };
    },
    // ---- rules --------------------------------------------------------------------------------
    listRules: (owner: string, filter?: { status?: MailRule["status"][]; accountEmail?: string | null }) => repository.listRules(owner, filter),
    /** The agent proposes a rule after seeing the operator act the same way on the same kind of mail; the operator decides it in the rail. */
    async proposeRule(owner: string, pane: Pane, proposal: MailRuleProposal): Promise<MailRule> {
      if (proposal.accountEmail) await mailAccounts(owner, pane, proposal.accountEmail);
      const rule = await repository.createRule({ ownerUserId: owner, accountEmail: proposal.accountEmail ?? null, name: proposal.name, condition: proposal.condition, action: proposal.action, status: "PROPOSED",
        confidence: proposal.confidence, evidence: proposal.evidence, proposedBy: "AGENT" });
      await record(owner, { paneId: pane.id, type: "RULE_PROPOSED", accountEmail: rule.accountEmail, message: `Rule proposed: ${rule.name}`, payload: { ruleId: rule.id, name: rule.name, condition: rule.condition, action: rule.action } });
      return rule;
    },
    /** The operator writes a rule directly: approved at once. */
    async createRule(owner: string, pane: Pane | null, proposal: MailRuleProposal): Promise<MailRule> {
      const rule = await repository.createRule({ ownerUserId: owner, accountEmail: proposal.accountEmail ?? null, name: proposal.name, condition: proposal.condition, action: proposal.action, status: "APPROVED",
        confidence: 1, evidence: proposal.evidence, proposedBy: "USER" });
      await record(owner, { paneId: pane?.id ?? null, type: "RULE_DECIDED", accountEmail: rule.accountEmail, message: `You added the rule: ${rule.name}`, payload: { ruleId: rule.id, decision: "approve" } });
      return rule;
    },
    async decideRule(owner: string, pane: Pane | null, id: string, input: MailRuleDecision, by?: RailAnswerBy): Promise<MailRule> {
      const rule = await repository.getRule(owner, id);
      if (!rule) throw new SpaceNotFoundError("The rule was not found.");
      const status = ({ approve: "APPROVED", reject: "REJECTED", retire: "RETIRED" } as const)[input.decision];
      const updated = (await repository.updateRule(owner, id, { status, decidedAt: now() }))!;
      // The decision lands in the pane that proposed the rule (that is where the notification and the Activity live).
      const proposal = (await repository.listEvents(owner, { types: ["RULE_PROPOSED"] })).find((event) => event.payload.ruleId === id);
      await record(owner, { paneId: pane?.id ?? proposal?.paneId ?? null, type: "RULE_DECIDED", accountEmail: rule.accountEmail, message: `You ${input.decision === "approve" ? "approved" : input.decision === "reject" ? "rejected" : "retired"} the rule: ${rule.name}`, payload: { ruleId: rule.id, decision: input.decision, ...(by ? { by } : {}) } });
      return updated;
    },
    // ---- new-mail sync ------------------------------------------------------------------------
    /**
     * Reads what arrived in one account's inbox since the last history id: every new message becomes a MAIL_RECEIVED
     * event (a work item unless the sender is automated). The first sync only records where to start; an expired
     * history id (Gmail keeps about a week: a restore from an older backup, a long outage) restarts from now with a
     * SYNC_RESET note after reading the inbox mail dated since the last sync, so the gap gets its items and notices (DATA-001).
     */
    async syncAccount(owner: string, pane: Pane, email: string): Promise<{ created: number; reset: boolean; learned: number }> {
      const state = await repository.getSyncState(owner, email);
      const client = await clientFor(owner, email);
      // An IMAP mailbox has no Drafts/Spam labels, operator label history or 30-day habit backfill: only its new INBOX mail is read.
      const imap = (await imapRecords(owner)).some((record) => record.accountEmail === email);
      const restart = async () => repository.setSyncState(owner, email, { historyId: (await client.profile()).historyId || null, lastSyncedAt: now(), lastError: null, consecutiveFailures: 0 });
      // The first look at the mailbox runs alongside the sync until it read the last 30 days; a failed step is retried next tick.
      const backfill = async () => imap || state?.backfillDoneAt ? 0 : backfillStep(owner, email, client, state?.backfillPageToken ?? null).catch(() => 0);
      /** Every new inbox message once: its MAIL_RECEIVED event (an item unless automated), FIX rule and important-mail notice. */
      const ingest = async (added: Map<string, { id: string; threadId: string }>): Promise<number> => {
        let created = 0;
        // New mail like the mail the operator keeps sending to the copilot to fix goes to the copilot on its own (a learned or written FIX rule).
        const approved = added.size ? (await repository.listRules(owner, { status: ["APPROVED"], accountEmail: email })).filter((rule) => rule.accountEmail === null || rule.accountEmail === email) : [];
        const fixRules = approved.filter((rule) => rule.action.type === "FIX");
        // 5/12 (plan 7CXNVWatGSsd C1): an approved archive/trash/move/label rule acts on arrival, not at the copilot's next round (the operator cleared ~180 such mails by hand in 30 days).
        // A rule naming several Job Applications labels leaves the copilot to choose one; on arrival the last won, so every rejection went under Action needed (report audit 8/12).
        const jobIds = approved.some((rule) => (rule.action.labels?.length ?? 0) > 1) ? new Set((await client.labels()).filter((label) => jobLabelIdsOf([label]).length).flatMap((label) => [label.id, label.name])) : new Set<string>();
        const organizeRules = approved.filter((rule) => RULE_THREAD_ACTION[rule.action.type] && (rule.action.labels ?? []).filter((id) => jobIds.has(id)).length <= 1);
        // C15 (plan 7CXNVWatGSsd): our own send copied to another of our accounts (space_owner@spaceapp.example Bcc space_mailbox_2, ~68/week) is no news.
        const own = added.size ? await mine(owner, email) : new Set<string>();
        const campaign = added.size ? await campaignSenders(owner) : new Set<string>();
        for (const { id, threadId } of added.values()) {
          const seen = await repository.listEvents(owner, { accountEmail: email, threadId, types: ["MAIL_RECEIVED"] });
          if (seen.some((event) => event.messageId === id)) continue;
          const message = await client.message(id, "metadata");
          const facts = ruleSubject(message);
          const from = parseParticipants(facts.from)[0] ?? { name: "", address: "" };
          const automated = automatedMail(message);
          const bounce = deliveryReport(message);
          const fixRule = fixRules.find((rule) => mailRuleMatches(rule.condition, facts));
          const snippet = decodeHtmlEntities(String(message.snippet ?? "")).slice(0, 500);
          const arrival = await arrivalSignal({ from: from.address, subject: facts.subject, snippet }, options.classify);
          const surface = arrival.surface;
          // Our own campaign mail is seed evidence: no rule moves it and it is no work item (Nous 11/12); a must-surface alert from that sender is no campaign.
          const campaignMail = !surface && campaign.has(from.address.toLowerCase()) && campaignHeader(message);
          // A must-surface or example.invalid mail is never moved out of sight on arrival; a rule that fails leaves the mail queued for the copilot.
          const organizeRule = fixRule || surface || campaignMail || operatorReadsAccount([email, from.address]) ? undefined : organizeRules.find((rule) => mailRuleMatches(rule.condition, facts));
          const organized = organizeRule ? await this.modify(owner, pane, threadId, { account: email, action: RULE_THREAD_ACTION[organizeRule.action.type]!,
            ...(organizeRule.action.labels?.length ? { labelIds: organizeRule.action.labels } : {}) }, "agent", organizeRule.id).then(() => true, () => false) : false;
          if (organized && organizeRule) await repository.updateRule(owner, organizeRule.id, { appliedCount: (organizeRule.appliedCount += 1), lastAppliedAt: now() });
          // Score 6/11: `to` lets sentTo read a Bcc copy of our own SMTP send (crew@ via public-host Exim, Bcc space_mailbox_2) as that send.
          const to = parseParticipants([header(headersOf(message), "To"), header(headersOf(message), "Cc")].filter(Boolean).join(", ")).map((entry) => entry.address.toLowerCase());
          // C15: our own send copied to another of our accounts is no news and no work item (308 in 30 days, each cost a copilot run only to be skipped).
          const ownCopy = !surface && from.address.toLowerCase() !== email.toLowerCase() && own.has(from.address.toLowerCase());
          const address = from.address.toLowerCase();
          const system = arrival.system;
          // A must-surface mail counts even from the operator's own address (Proxmox writes from info@example.invalid).
          const important = !address ? null : (system || surface) || (address !== email.toLowerCase() && system !== false ? importantMailSignal(address, arrival.deadline, automated)
            ?? (automated ? null : await knownCorrespondent(owner, address).catch(() => null)) : null);
          // No rule id: the operator's restores and the offer guard still refuse it, and a refused one stays the copilot's item.
          const settled = !paneSettings(pane).paused && !organized && !fixRule && !important && !campaignMail && !ownCopy && !imap && !operatorReadsAccount([email, address])
            && await settledArchive(owner, email, address, facts.subject).catch(() => false)
            && await this.modify(owner, pane, threadId, { account: email, action: "archive" }, "agent").then(() => true, () => false);
          await record(owner, { paneId: pane.id, type: "MAIL_RECEIVED", status: fixRule || organized || settled || ownCopy || campaignMail || (automated && !surface) ? null : "PENDING", accountEmail: email, threadId, messageId: id,
            message: `New mail: ${facts.subject || "(no subject)"} from ${from.name || from.address}`,
            payload: { from, to, subject: facts.subject, snippet, labelIds: facts.labelIds, receivedAt: iso(message.internalDate), automated, ...(bounce ? { bounce } : {}), ...(surface ? { mustSurface: surface } : {}), ...(important ? { important } : {}), ...(organized || settled ? { organizedBy: organized ? organizeRule!.id : "settled" } : {}),
              ...(ownCopy ? { ownCopy: true } : {}), ...(campaignMail ? { campaignMail: true } : {}) } });
          // The card does not wait for the copilot's CLI (2/12: 14 h at a usage limit); an archive later does not close it. A Skroutz order goes to Nous only.
          const skroutz = Boolean(surface) && skroutzOrder(`${from.address}\n${facts.subject}\n${snippet}`);
          if (surface && !skroutz && !(await repository.listEvents(owner, { accountEmail: email, threadId, types: ["NEEDS_USER"], since: new Date(Date.parse(now()) - SURFACE_REPEAT_MS).toISOString() }))
            .some((event) => event.payload.mustSurface === surface)) {
            await record(owner, { paneId: pane.id, type: "NEEDS_USER", accountEmail: email, threadId, messageId: id,
              // Stage 10 (plan clipboard:wPbwNNNHg2q7, stable 16/12): Space's own ask states its why, and no English "Needs you:" sits before a Greek subject.
              message: `${facts.subject || "(no subject)"} from ${from.name || from.address} (${surface}, ${email})`,
              payload: { mustSurface: surface, stated: { why: `Space brings ${surface} to you at once from any sender (operator 2/12); only you decide what happens with it.` }, ask: `"${facts.subject || "(no subject)"}" from ${from.name || from.address} in ${email} is ${surface}. Will you handle it, or tell the copilot what to do?` } });
          }
          if (important && options.notice) await Promise.resolve(options.notice(owner, `important-mail:${email}:${id}`, `Important mail to ${email} (${important}) from ${from.name ? `${from.name} ` : ""}<${address}>, `
            + `${(iso(message.internalDate) ?? now()).slice(11, 16)} UTC: "${facts.subject || "(no subject)"}"${snippet ? `: ${snippet}` : ""}. Mail Copilot ${pane.paneName ?? pane.title} (${pane.id}) `
            + `${automated && !surface ? "skips automated senders" : "has it queued"}; the operator may be asleep: read it now (space_mail_read ${email} thread ${threadId}) and act, or see that the copilot does.`
            + (skroutz ? ` ${SKROUTZ_ORDER_NOTE}` : ""), true)).catch(() => undefined);
          if (fixRule) {
            await this.requestFix(owner, pane, { account: email, threadId, messageId: id, by: "rule", ruleId: fixRule.id, ruleName: fixRule.name, facts });
            fixRule.appliedCount += 1;
            await repository.updateRule(owner, fixRule.id, { appliedCount: fixRule.appliedCount, lastAppliedAt: now() });
          }
          created += 1;
        }
        return created;
      };
      /** Drafts and Spam on every path (2/12: skipped after a restart or a reset); a failure is shown as a NOTE once per error, never swallowed. */
      const folders = async () => imap ? 0 : scanFolders(owner, pane, email, client).then((created) => { folderErrors.delete(`${owner}:${email}`); return created; }, async (error: unknown) => {
        const why = (error instanceof Error ? error.message : String(error)).slice(0, 500);
        if (folderErrors.get(`${owner}:${email}`) === why) return 0;
        folderErrors.set(`${owner}:${email}`, why);
        await record(owner, { paneId: pane.id, type: "NOTE", accountEmail: email, message: `${email}: the Drafts and Spam check failed: ${why}`, payload: { folderScanError: why } });
        return 0;
      });
      if (!state?.historyId) { await restart(); return { created: await folders(), reset: false, learned: await backfill() }; }
      try {
        const added = new Map<string, { id: string; threadId: string }>();
        const entries: GmailHistoryEntry[] = [];
        const touched = new Set<string>();
        let latest = state.historyId;
        let pageToken: string | undefined;
        let pages = 0;
        do {
          const page = await client.history({ startHistoryId: state.historyId, historyTypes: HISTORY_TYPES, pageToken });
          const records = (page.history as GmailHistoryEntry[] | undefined) ?? [];
          for (const entry of records) {
            entries.push(entry);
            for (const { message } of entry.messagesAdded ?? []) if (message?.id && message.threadId && (message.labelIds ?? []).includes("INBOX")) added.set(message.id, { id: message.id, threadId: message.threadId });
            for (const { message } of [...entry.labelsAdded ?? [], ...entry.labelsRemoved ?? [], ...entry.messagesDeleted ?? []]) if (message?.threadId) touched.add(message.threadId);
          }
          pageToken = typeof page.nextPageToken === "string" ? page.nextPageToken : undefined;
          pages += 1;
          // The mailbox's history id is the cursor once every page was read; a long history goes on next tick from the last record read.
          if (!pageToken && page.historyId) latest = String(page.historyId);
          if (pageToken && (pages >= SYNC_MAX_PAGES || touched.size >= SYNC_MAX_THREADS)) {
            latest = String(records.at(-1)?.id ?? latest);
            break;
          }
        } while (pageToken);
        const created = await ingest(added) + await folders();
        const learned = imap ? 0 : await learnFromHistory(owner, email, client, entries, pane.id) + await backfill();
        await repository.setSyncState(owner, email, { historyId: latest, lastSyncedAt: now(), lastError: null, consecutiveFailures: 0 });
        return { created, reset: false, learned };
      } catch (error) {
        if (error instanceof GmailMailboxError && error.status === 404) {
          const cursor = (await client.profile()).historyId || null;
          const read = state.lastSyncedAt ? await ingest(await inboxSince(client, state.lastSyncedAt)) : 0;
          await repository.setSyncState(owner, email, { historyId: cursor, lastSyncedAt: now(), lastError: null, consecutiveFailures: 0 });
          await record(owner, { paneId: pane.id, type: "SYNC_RESET", accountEmail: email,
            message: `${email}: Gmail's history expired; new mail is followed from now on${state.lastSyncedAt ? `, and ${read} message${read === 1 ? "" : "s"} since ${state.lastSyncedAt.slice(0, 16)} UTC were read from the inbox` : ""}` });
          return { created: read + await folders(), reset: true, learned: 0 };
        }
        await repository.setSyncState(owner, email, { lastError: (error instanceof Error ? error.message : String(error)).slice(0, 1000), consecutiveFailures: state.consecutiveFailures + 1 });
        throw gmailError(email, error);
      }
    },
    /**
     * "Send to AI": one conversation goes to the copilot to check and fix what it needs. The hand-off is an action of
     * the log (the operator's, so the copilot learns it; a learned FIX rule's own hand-offs are the copilot's) and a
     * FIX_REQUESTED work item; the run starts on its own when the pane can take it.
     */
    async requestFix(owner: string, pane: Pane, input: MailCopilotFixRequest & { by?: "operator" | "rule"; ruleId?: string; ruleName?: string; facts?: MailRuleSubject | null; messageId?: string }): Promise<{ event: MailCopilotEvent; runStarted: boolean }> {
      await mailAccounts(owner, pane, input.account);
      const by = input.by ?? "operator";
      const facts = input.facts !== undefined ? input.facts : await clientFor(owner, input.account).then((client) => client.thread(input.threadId, "metadata")).then(async (thread) => {
        const message = correspondent((thread.messages as GmailJson[] | undefined) ?? [], await mine(owner, input.account));
        return message ? ruleSubject(message) : null;
      }, (error: unknown) => { throw gmailError(input.account, error); });
      const row = await logAction(owner, { accountEmail: input.account, threadId: input.threadId, messageId: input.messageId ?? null, action: "FIX", facts,
        actor: by === "operator" ? "OPERATOR" : "AGENT", source: by === "operator" ? "PANE" : "SPACE", ruleId: input.ruleId ?? null });
      if (row && by === "operator") await learnRules(owner, row, pane.id).catch(() => undefined);
      await closeHandledItems(owner, input.account, input.threadId).catch(() => undefined);
      const from = facts ? parseParticipants(facts.from)[0] ?? null : null;
      const subject = facts?.subject || "(no subject)";
      const event = await record(owner, { paneId: pane.id, type: "FIX_REQUESTED", status: "PENDING", accountEmail: input.account, threadId: input.threadId, messageId: input.messageId ?? null,
        message: by === "operator" ? `You sent to the copilot to check and fix: ${subject}` : `Sent to the copilot to check and fix (rule "${input.ruleName ?? input.ruleId}"): ${subject}`,
        payload: { by, ruleId: input.ruleId ?? null, note: input.note ?? null, from, subject } });
      return { event, runStarted: await this.autostart(owner, pane).catch(() => false) };
    },
    /** Starts the pane's run for work nobody pressed Start for, when the pane is not paused, no run is paused and its CLI can take the kickoff. */
    async autostart(owner: string, pane: Pane, force = false, startedBy: CopilotRunStarter = "NEW_MAIL"): Promise<boolean> {
      // Hand-offs sent back to back share one start: a second kickoff would type the run's prompt into the CLI twice.
      const pending = starting.get(pane.id);
      if (pending) return pending;
      const start = this.startOnce(owner, pane, force, startedBy).finally(() => starting.delete(pane.id));
      starting.set(pane.id, start);
      return start;
    },
    /** `force`: the kickoff goes in even when the run had it recently (a new CLI session never saw it). */
    async startOnce(owner: string, pane: Pane, force = false, startedBy: CopilotRunStarter = "NEW_MAIL"): Promise<boolean> {
      if (!options.kickoff || paneSettings(pane).paused) return false;
      const active = await repository.getActiveRun(pane.id);
      if (active?.status === "PAUSED" || (active && active.ownerUserId !== owner) || !(await options.kickoff.ready(pane))) return false;
      const started = await this.startRun(owner, pane.id, startedBy);
      if (force || started.kickoff || Date.parse(now()) - Date.parse(started.run.lastActivityAt) >= RUN_IDLE_MS) {
        await options.kickoff.send(pane, started.run);
        await this.markKickoff(owner, started.run.id);
      }
      return true;
    },
    /**
     * The daily organize run (operator 2026-10-27): once a day from the pane's `dailyRunHour` in the owner's time zone,
     * when the pane is not paused and its CLI can take the kickoff, the whole inbox is scanned and the run starts.
     */
    async dailyRun(owner: string, pane: Pane, timeZone: string): Promise<boolean> {
      const local = dayAndHour(new Date(now()), timeZone);
      const { day } = local;
      const hour = `${day}T${local.hour}`;
      if (paneSettings(pane).paused || !options.kickoff) return false;
      // The accounts this pass still owes (one pass per owner and account, whichever pane): whole-inbox scans, the daily one with SKIPPED threads.
      const pass = async (daily: boolean, runId: string | null) => {
        const key = (email: string) => `${owner}|${email}`;
        const at = Date.parse(now());
        const due = (await mailAccounts(owner, pane, "all")).filter((email) => (passRetry.get(key(email))?.at ?? 0) <= at);
        const withSkipped = due.filter((email) => dailyPasses.get(key(email)) !== day && (daily || passRetry.get(key(email))?.daily === day));
        const plain = daily ? [] : due.filter((email) => !withSkipped.includes(email) && hourlyPasses.get(key(email)) !== hour);
        let created = 0;
        const failed: MailThreadsPage["errors"] = [];
        for (const [accounts, offerSkipped] of [[withSkipped, true], [plain, false]] as const) {
          if (!accounts.length) continue;
          const result = await this.scanBacklog(owner, pane, runId, true, offerSkipped, accounts);
          created += result.created;
          failed.push(...result.failed);
          for (const email of accounts) {
            if (result.failed.some((error) => error.account === email)) { passRetry.set(key(email), { at: at + PASS_RETRY_MS, daily: offerSkipped ? day : null }); continue; }
            passRetry.delete(key(email));
            hourlyPasses.set(key(email), hour);
            if (offerSkipped) dailyPasses.set(key(email), day);
          }
        }
        return { created, failed };
      };
      const marks = await repository.listEvents(owner, { paneId: pane.id, types: ["NOTE"], since: new Date(Date.parse(now()) - 48 * 3_600_000).toISOString() });
      if (Number(local.hour) < paneSettings(pane).dailyRunHour || marks.some((event) => event.payload.dailyRun === day)) {
        // Hourly organize pass (operator 26/11): every inbox conversation not decided yet, automated senders included, so what is for
        // archiving goes within the hour; the ones the copilot skipped come again only with the daily pass (or its retry).
        const { created } = await pass(false, (await repository.getActiveRun(pane.id))?.id ?? null);
        return created > 0 && this.startForNewMail(owner, pane);
      }
      const active = await repository.getActiveRun(pane.id);
      if (active?.status === "PAUSED") return false;
      // The pane always runs (operator 2026-10-27): a stopped CLI is started first and the pass waits for its prompt.
      if (options.kickoff.startCli && options.kickoff.cliRunning && !(await options.kickoff.cliRunning(pane))) { await options.kickoff.startCli(pane); return false; }
      if (!(await options.kickoff.ready(pane))) return false;
      // The mark goes first: a failed scan is not retried every minute, and the run still takes the usual backlog.
      const mark = await record(owner, { paneId: pane.id, type: "NOTE", message: `Daily organize run ${day}: the whole inbox`, payload: { dailyRun: day } });
      const daily = await pass(true, active?.id ?? null).catch((error: unknown) => ({ created: 0, failed: [{ account: "all", message: error instanceof Error ? error.message : String(error) }] }));
      if (daily.failed.length) await record(owner, { paneId: pane.id, type: "NOTE", payload: { dailyRunOf: mark.id },
        message: `Daily inbox scan failed for ${daily.failed.map((error) => `${error.account} (${error.message})`).join("; ")}; it is tried again in ${PASS_RETRY_MS / 60_000} minutes.` });
      return this.autostart(owner, pane, false, "SCHEDULE");
    },
    /**
     * The always-on copilot's minute check (operator P0 1/11: on 31/10 Cleo/Andy's run idled from 07:06 UTC and its CLI exited at 14:58;
     * nothing noticed for hours). A CLI that is not running starts again (Nous hears it once per start). Mail waiting with the run idle
     * 15 minutes gets the kickoff again; when two kicks bring nothing (or cannot go in), Nous gets ONE urgent line naming the pane and the mail.
     */
    async keepAlive(owner: string, pane: Pane, roomName: string): Promise<void> {
      await watchDrafts(owner).catch(() => undefined);
      const kickoff = options.kickoff;
      const active = await repository.getActiveRun(pane.id);
      if (!kickoff || paneSettings(pane).paused || active?.status === "PAUSED") { stalls.delete(pane.id); return; }
      const label = `Mail Copilot ${pane.paneName ?? pane.title} (${pane.id}) in room ${roomName}`;
      const waiting = await repository.listEvents(owner, { status: ["PENDING"] });
      if (kickoff.cliRunning && kickoff.startCli && !(await kickoff.cliRunning(pane))) {
        if (await kickoff.startCli(pane)) await Promise.resolve(options.notice?.(owner, `mail-copilot-cli:${pane.id}`, `Space started ${label} again: its CLI was not running`
          + ` (${waiting.length} mail item${waiting.length === 1 ? "" : "s"} waiting). The run's kickoff follows at its first empty prompt; if it does not come up, restart it (space_restart_pane).`)).catch(() => undefined);
        return;
      }
      if (heldForCompany(waiting)) { stalls.delete(pane.id); return; }
      // A CLI session that never got this run's kickoff (restarted by Space, Nous or the operator) gets it at its first empty prompt.
      if (waiting.length && await kickoff.newSession?.(pane).catch(() => false) && await this.autostart(owner, pane, true).catch(() => false)) { stalls.delete(pane.id); return; }
      // The run's status says nothing (31/10: RUNNING 13 hours, counters 0): only its last activity and what it took count.
      const at = Date.parse(now());
      const lastWork = active ? Date.parse(active.lastActivityAt) : 0;
      const stall = stalls.get(pane.id);
      if (!waiting.length || (stall && lastWork > stall.at)) stalls.delete(pane.id);
      const oldest = waiting.at(-1);
      if (!oldest || at - Date.parse(oldest.createdAt) < STALL_MS || at - lastWork < (stalls.has(pane.id) ? RUN_IDLE_MS : STALL_MS)) return;
      const state = stalls.get(pane.id) ?? { attempts: 0, at: 0, told: false };
      stalls.set(pane.id, state);
      // Nous 2/12: one kick that brought nothing is enough to restart and tell.
      if (state.attempts >= 1 && !state.told) {
        state.told = true;
        const why = await kickoff.stuck?.(pane).catch(() => null);
        // 2/12: an empty prompt that kicks do not start is restarted (a new session gets the kickoff); a draft is never thrown away, and a usage
        // limit moves the pane to a provider with room (nous/quota-handover.ts).
        const restarted = Boolean(kickoff.restartCli && why === EMPTY_PROMPT_WHY && await kickoff.restartCli(pane).then(() => true, () => false));
        await Promise.resolve(options.notice?.(owner, `mail-copilot-stalled:${pane.id}`, `URGENT: ${label} does not take the mail: ${state.attempts} kick${state.attempts === 1 ? "" : "s"} brought nothing`
          + `${why ? ` (${why})` : ""}; ${active ? `its run ${active.id} is ${active.status} but its last activity was ${active.lastActivityAt.slice(11, 16)} UTC and it took ${active.counters.taken} item${active.counters.taken === 1 ? "" : "s"}` : "it has no run"}. ${waiting.length} mail item${waiting.length === 1 ? "" : "s"} waiting: `
          + waiting.map((item) => { const from = item.payload.from as { address?: string } | undefined; return `${item.createdAt.slice(11, 16)} ${from?.address ?? item.accountEmail ?? ""} "${item.payload.subject ?? item.message}"`; }).join("; ")
          + (restarted ? ". Space restarted its CLI; the run's kickoff follows at the new prompt. If it still takes nothing, handle the important mail yourself (space_mail_read)."
            : ". Read the pane (space_read_pane) and get it going (space_restart_pane), or handle the important mail yourself (space_mail_read)."), true)).catch(() => undefined);
      }
      if (await this.autostart(owner, pane).catch(() => false)) { state.attempts += 1; state.at = Date.parse(now()); return; }
      // A CLI busy with a turn is not stuck; a refused kick (a draft, a usage limit, a menu) is a failed one.
      if ((await kickoff.stuck?.(pane).catch(() => null)) ?? null) { state.attempts += 1; state.at = at; }
    },
    /** New mail that made work items starts the pane's run on its own (operator 2026-10-27: the pane always runs); ordinary mail waits NEW_MAIL_HOLD_MS (keepAlive starts it then). */
    async startForNewMail(owner: string, pane: Pane): Promise<boolean> {
      const waiting = await repository.listEvents(owner, { status: ["PENDING"] });
      return waiting.length > 0 && !heldForCompany(waiting) && this.autostart(owner, pane);
    },
    syncState: (owner: string, email: string) => repository.getSyncState(owner, email),
    /** Every mail sent to the copilot to fix (Activity → Sent to AI), newest first: the request, the questions and answers, and the result. */
    async fixRequests(owner: string, pane: Pane | null, limit?: number): Promise<MailFixRequestView[]> {
      const accounts = await mailAccounts(owner, pane, "all");
      const requests = (await repository.listEvents(owner, { types: ["FIX_REQUESTED"] })).filter((event) => !event.accountEmail || accounts.includes(event.accountEmail)).slice(0, limit);
      if (!requests.length) return [];
      const since = requests.at(-1)!.createdAt;
      const [reports, questions, answers] = await Promise.all([
        repository.listEvents(owner, { types: ["FIXED", "NEEDS_USER", "SKIPPED", "REPLIED", "DRAFTED", "ARCHIVED", "LABELED", "TRIAGED"], since }),
        repository.listEvents(owner, { types: ["QUESTION"], since }),
        repository.listEvents(owner, { types: ["ANSWERED"], since })
      ]);
      return requests.map((request) => {
        const report = reports.find((event) => event.payload.itemId === request.id) ?? null;
        const from = request.payload.from as { address?: string } | null | undefined;
        return {
          id: request.id, account: request.accountEmail, threadId: request.threadId, subject: String(request.payload.subject ?? "(no subject)"), from: from?.address ?? null,
          note: typeof request.payload.note === "string" ? request.payload.note : null, by: request.payload.by === "rule" ? "rule" as const : "operator" as const,
          status: (request.status ?? "DONE") as MailFixRequestView["status"], requestedAt: request.createdAt,
          exchanges: exchangesFor(request, report?.createdAt ?? null, questions, answers),
          outcome: report ? { type: report.type, summary: report.message, at: report.createdAt } : null,
          memoryId: typeof report?.payload.lessonMemoryId === "string" ? report.payload.lessonMemoryId : null
        };
      });
    },
    /** The action log as the operator reads it back (Activity → Your actions), newest first, for the pane's accounts. */
    /** Replies and forwards logged on one thread since a time (Nous's double-send guard, queue item 27). */
    threadReplies: (owner: string, account: string, threadId: string, since: string) =>
      repository.listActions(owner, { accountEmail: account.toLowerCase(), threadId, actions: ["REPLY", "FORWARD"], since, limit: 5 }),
    /**
     * Nous Score's «sent means seen» from the store, no Gmail read: our newest send on a thread since a time (a logged reply or forward, our SENT
     * event, or a review the operator decided whose send went out: REVIEW_DECIDED with payload.sent; a review draft with no in-reply-to logs no
     * REPLY, 13/11 3fac478d), BOUNCED when a mailer-daemon mail came after it; null: none.
     */
    async threadSend(owner: string, account: string, threadId: string, since: string, recipients: string[] = []): Promise<"SENT" | "BOUNCED" | null> {
      return (await this.sendsReader(owner, account, since)).threadSend(account, threadId, since, recipients);
    },
    /**
     * Score's mail rule (goal 84ba917a, audit 6/11): our send since a time, in ANY thread of any account (null) or of `account`, to one of
     * `recipients` or, outside the shared mail providers, to their domain; from the store (our SENT events by their to/cc, replies and
     * forwards logged from Gmail by correspondent, and the copy of a send made outside Space (an SMTP script's Bcc) that reached a connected
     * account from one of the owner's addresses: an account, a send-as alias or their own domain). SENT names the first that no bounce for its
     * addresses followed, BOUNCED when every one bounced; null: none logged (a send outside Space with no copy in a connected account).
     */
    async sentTo(owner: string, account: string | null, recipients: string[], since: string) {
      return (await this.sendsReader(owner, account, since)).sentTo(recipients, since);
    },
    /**
     * `sentTo`, `threadSend` and a decided review for many asks of one window (the Score asks once per approved decision): the store is read
     * once since `from`, and each ask filters that by its own `since`, strictly after it in whole milliseconds as the store's `since` (stable
     * 14/11: 156 asks read 240,000 rows in 600 statements; then the thread and review asks ~290 statements and 21,000 rows per compute).
     */
    async sendsReader(owner: string, account: string | null, from: string) {
      const scope = account ? { accountEmail: account.toLowerCase() } : {};
      const [logged, replies, received, own] = await Promise.all([repository.listEvents(owner, { ...scope, types: ["SENT", "REVIEW_DECIDED"], since: from }),
        repository.listActions(owner, { ...scope, actions: ["REPLY", "FORWARD"], since: from }), repository.listEvents(owner, { ...scope, types: ["MAIL_RECEIVED"], since: from }), ownAddresses(owner)]);
      const ownDomains = [...own].filter((address) => !sharedMail(address)).map((address) => address.slice(address.indexOf("@")));
      const fromUs = (event: MailCopilotEvent) => {
        const address = String((event.payload.from as { address?: string } | undefined)?.address ?? "").toLowerCase();
        return own.has(address) || ownDomains.some((domain) => address.endsWith(domain));
      };
      const events = logged.filter((event) => event.type === "SENT");
      const isAfter = (time: string, since: string) => Date.parse(time) > Date.parse(since);
      // `gmailAt`: a copy Space synced late still dates its send by Gmail's receipt time.
      const sends = [...events.concat(received.filter(fromUs)).filter((event) => event.accountEmail && event.threadId)
        .map((event) => ({ send: { account: event.accountEmail!, threadId: event.threadId!, messageId: event.messageId }, at: Date.parse(event.createdAt), to: addressesIn([event.payload.to, event.payload.cc]),
          gmailAt: event.type === "MAIL_RECEIVED" ? Date.parse(String(event.payload.receivedAt ?? "")) : Number.NaN })),
        ...replies.filter((row) => row.fromAddress).map((row) => ({ send: { account: row.accountEmail, threadId: row.threadId, messageId: row.messageId }, at: Date.parse(row.occurredAt), to: [row.fromAddress!.toLowerCase()], gmailAt: Number.NaN }))];
      const receivedIn = new Map<string, MailCopilotEvent[]>();
      for (const event of received) {
        const thread = `${event.accountEmail}\n${event.threadId}`;
        const list = receivedIn.get(thread);
        if (list) list.push(event); else receivedIn.set(thread, [event]);
      }
      const sentTo = (recipients: string[], since: string): { state: "SENT" | "BOUNCED"; account: string; threadId: string; messageId: string | null } | null => {
        const wanted = recipients.map((address) => address.toLowerCase());
        const domains = wanted.filter((address) => !sharedMail(address)).map((address) => address.slice(address.indexOf("@")));
        const ours = (address: string) => wanted.includes(address) || domains.some((domain) => address.endsWith(domain));
        // As the store's `since`: strictly after it, in whole milliseconds.
        const after = Date.parse(since);
        const asked = sends.filter((entry) => entry.at > after && !(entry.gmailAt < after) && entry.to.some(ours));
        for (const { send, at, to } of asked) {
          const later = (receivedIn.get(`${send.account}\n${send.threadId}`) ?? []).filter((event) => Date.parse(event.createdAt) > at);
          if (!bouncedFor(later, [...to, ...wanted])) return { state: "SENT", ...send };
        }
        return asked[0] ? { state: "BOUNCED", ...asked[0].send } : null;
      };
      // As `threadSend` above, from this one read.
      const threadSend = (account: string, threadId: string, since: string, recipients: string[] = []): "SENT" | "BOUNCED" | null => {
        const inThread = (row: { accountEmail: string | null; threadId: string | null }) => row.accountEmail === account.toLowerCase() && row.threadId === threadId;
        const reply = replies.find((row) => inThread(row) && isAfter(row.occurredAt, since));
        const threadSends = logged.filter((event) => inThread(event) && isAfter(event.createdAt, since)
          && (event.type === "SENT" || (event.payload.sent as { messageId?: unknown } | null)?.messageId));
        const at = [reply?.occurredAt, ...threadSends.map((event) => event.createdAt)].filter((time): time is string => !!time).sort().at(-1);
        if (!at) return null;
        const later = (receivedIn.get(`${account.toLowerCase()}\n${threadId}`) ?? []).filter((event) => isAfter(event.createdAt, at));
        return bouncedFor(later, addressesIn([recipients, reply?.fromAddress, threadSends.map((event) => [event.payload.to, event.payload.cc])])) ? "BOUNCED" : "SENT";
      };
      /** The newest REVIEW_DECIDED of a review since a time. */
      const decided = (reviewId: string, since: string) => logged.find((event) => event.type === "REVIEW_DECIDED" && event.payload.reviewId === reviewId && isAfter(event.createdAt, since));
      return { sentTo, threadSend, decided };
    },
    async actionLog(owner: string, pane: Pane | null, input: { account?: string; source?: MailActionRecord["source"]; limit: number }): Promise<MailActionLogEntry[]> {
      const accounts = await mailAccounts(owner, pane, input.account ?? "all");
      const rows = (await repository.listActions(owner, { accountEmail: input.account, sources: input.source ? [input.source] : undefined, ...(input.account ? { limit: input.limit } : {}) }))
        .filter((row) => accounts.includes(row.accountEmail)).slice(0, input.limit);
      const names = new Map(await Promise.all([...new Set(rows.map((row) => row.accountEmail))].map(async (account) => [account, await labelNames(owner, account, rows.filter((row) => row.accountEmail === account))] as const)));
      return rows.map((row) => ({ ...row, labelNames: row.labelIds.map((label) => names.get(row.accountEmail)?.get(label) ?? label) }));
    },
    /** The Memory tab's "Learned habits": per account of the pane, the senders whose mail the operator handled themselves first (most, then newest), then the inferred ones. */
    async habitList(owner: string, pane: Pane | null): Promise<MailHabitSender[]> {
      const accounts = await mailAccounts(owner, pane, "all");
      const since = new Date(Date.parse(now()) - HABIT_WINDOW_MS).toISOString();
      const perAccount = await mapLimited(accounts, 3, async (account) => {
        const rows = (await repository.listActions(owner, { accountEmail: account, actors: ["OPERATOR"], since })).filter((row) => row.fromAddress);
        const names = await labelNames(owner, account, rows);
        const bySender = new Map<string, MailActionRecord[]>();
        for (const row of rows) bySender.set(row.fromAddress!, [...bySender.get(row.fromAddress!) ?? [], row]);
        return [...bySender].map(([sender, senderRows]): MailHabitSender => {
          const level = habitLevel("sender", sender, senderRows, names)!;
          return { account, sender, summary: habitWords(level, Infinity), level, lastAt: senderRows[0]!.occurredAt };
        }).sort((left, right) => observedOf(right) - observedOf(left) || right.lastAt.localeCompare(left.lastAt));
      });
      return perAccount.flat();
    },
    /** Forget a sender on one account: their rows leave the log and the rules learned from them are retired. */
    async forgetHabits(owner: string, pane: Pane | null, input: { account: string; sender: string }): Promise<{ forgotten: number; retired: number }> {
      await mailAccounts(owner, pane, input.account);
      const sender = input.sender.trim().toLowerCase();
      // Every row of the sender (until 31/10 the newest 5,000: "forget" left the older ones).
      const rows = await repository.listActions(owner, { accountEmail: input.account, fromAddress: sender });
      const forgotten = await repository.deleteActions(owner, rows.map((row) => row.id));
      const rules = (await repository.listRules(owner, { status: ["APPROVED"], accountEmail: input.account }))
        .filter((rule) => rule.proposedBy === "LEARNED" && rule.accountEmail === input.account && rule.condition.fromAddress === sender);
      for (const rule of rules) {
        await repository.updateRule(owner, rule.id, { status: "RETIRED", decidedAt: now() });
        await record(owner, { paneId: pane?.id ?? null, type: "RULE_RETIRED", accountEmail: input.account, message: `Rule retired: ${rule.name} (you asked the copilot to forget ${sender})`, payload: { ruleId: rule.id, name: rule.name, reason: "FORGOTTEN" } });
      }
      return { forgotten, retired: rules.length };
    },
    /** How the operator handled mail from this sender (and of this subject's shape) on one of the pane's accounts. */
    async habits(owner: string, pane: Pane | null, input: { account: string; from: string; subject?: string | null }): Promise<MailHabits> {
      await mailAccounts(owner, pane, input.account);
      return habitsFor(owner, input.account, input);
    },
    /** Drops action log rows older than a year (every owner). */
    pruneActions: () => repository.pruneActions(new Date(Date.parse(now()) - ACTION_RETENTION_MS).toISOString()),
    async waitForReview(owner: string, input: { reviewId: string; waitMs: number }) {
      const deadline = Date.now() + Math.min(input.waitMs, NEXT_MAX_WAIT_MS);
      for (;;) {
        const decided = (await repository.listEvents(owner, { types: ["REVIEW_DECIDED"] })).find((event) => event.payload.reviewId === input.reviewId);
        if (decided) return { decided: true as const, decision: String(decided.payload.decision), note: decided.payload.note ?? null, sent: decided.payload.sent ?? null,
          ...(decided.payload.answered ? { answered: decided.payload.answered } : {}) };
        if (Date.now() >= deadline) return { decided: false as const, decision: null };
        await sleep(Math.min(NEXT_POLL_MS, Math.max(0, deadline - Date.now())));
      }
    },
    now
  };
}
/** The run's closing line on the real inbox: Gmail's count per account, what the scan listed, why listed threads made no item, and the accounts not fully checked. */
// Kept reasons that leave a thread in the inbox on purpose: an open item or review, a thread handed to the operator, an unsent draft.
// 20/12 engproj:Aers78y8m9lA: FIXED closes the operator's own hand-off, which may keep the mail in the inbox on their word (every run ended needsAction on it).
const KEPT_FOR_A_REASON = new Set(["waiting", "NEEDS_USER", "DRAFTED", "skroutzOrder", "operatorRestored", "offerKept", "FIXED"]);
// 14/12 engproj:tNCLYpX2kzvV: a Skroutz hand-off is recorded TRIAGED (12/12) yet stays in the inbox by operator rule; 51/51 runs a day failed on it and re-triaged it hourly.
// 22/12 report audit: the same order reported "skipped" is kept by the same rule; 9 of 47 runs called two such threads NOT HANDLED.
const keptAs = (event: MailCopilotEvent) => (event.type === "TRIAGED" || event.type === "SKIPPED") && event.payload.skroutzOrder === true ? "skroutzOrder"
  // 22/12 report audit: the restore guard tells the agent to leave such mail and report skipped; the run then called it NOT HANDLED.
  : event.type === "SKIPPED" && event.payload.operatorRestored === true ? "operatorRestored"
  // 23/12 report audit: the offer guard gives the same order; 26 of 32 runs called such a thread NOT HANDLED and re-triaged it hourly.
  : event.type === "SKIPPED" && event.payload.offerKept === true ? "offerKept" : event.type;
export function inboxReport(counts: Array<{ account: string; threads: number | null; error: string | null }>, scan: { failed: MailThreadsPage["errors"]; listed: Record<string, number>; kept: Record<string, number> }) {
  const unchecked: string[] = [];
  const accounts = counts.map(({ account, threads, error }) => {
    const failed = scan.failed.find((entry) => entry.account === account || entry.account === "all");
    const listed = scan.listed[account] ?? 0;
    if (error) unchecked.push(`${account}: Gmail gave no INBOX count (${error})`);
    else if (failed) unchecked.push(`${account}: the inbox list failed (${failed.message})`);
    else if (threads !== null && listed < threads) unchecked.push(`${account}: Gmail counts ${threads} INBOX threads, the scan listed ${listed}`);
    return { account, threads, listed };
  });
  const counted = accounts.filter((entry) => entry.threads !== null);
  const total = counted.reduce((sum, entry) => sum + entry.threads!, 0);
  // 6/12 audit: an account Gmail did not count makes "in all" false; say the total is unknown instead.
  // 8/12 engproj:1eQejTWdGtt4: the judged "N left for you" is Gmail's total, so a report that starts with this line states the real number first.
  const totalText = counted.length === accounts.length ? `${total} in all, ${total} left for you` : `${total}+ across ${counted.length}/${accounts.length} counted; total unknown`;
  const keptSum = Object.values(scan.kept).reduce((sum, count) => sum + count, 0);
  // Kept is the scan's snapshot, the count is read after it; another pane can move mail in between (audit: kept 42 vs 41 in all).
  const delta = counted.length === accounts.length && keptSum > total ? `; the inbox changed after the scan (it kept ${keptSum}, Gmail counts ${total} now)` : "";
  const label = (type: string) => type === "waiting" ? "waiting on an open item or review" : type === "skroutzOrder" ? "Skroutz order for the API runner" : type === "operatorRestored" ? "brought back by the operator" : type === "offerKept" ? "skipped but kept by the offer guard" : type.toLowerCase().replace("_", " ");
  const why = Object.entries(scan.kept).sort((a, b) => b[1] - a[1]).map(([type, count]) => `${count} ${label(type)}`);
  // 7/12 engproj:Zpf7yDain9Ld: 53 INBOX threads kept by old decisions (18 skipped, archived, labeled...) passed as done; only these keep a thread for a reason.
  const loose = Object.entries(scan.kept).filter(([type]) => !KEPT_FOR_A_REASON.has(type)).sort((a, b) => b[1] - a[1]);
  const looseSum = loose.reduce((sum, [, count]) => sum + count, 0);
  const notHandled = looseSum ? `${looseSum} INBOX threads no open item, review or decision accounts for (${loose.map(([type, count]) => `${count} ${label(type)}`).join(", ")})` : null;
  const text = `INBOX now (Gmail): ${accounts.map((entry) => `${entry.account} ${entry.threads ?? "?"}`).join(", ")} (${totalText})`
    + `${why.length ? `; kept in the inbox by an earlier decision: ${why.join(", ")}` : ""}${delta}${notHandled ? `; NOT HANDLED: ${notHandled}` : ""}${unchecked.length ? `; NOT CHECKED: ${unchecked.join("; ")}` : ""}.`;
  return { accounts, text, unchecked, needsAction: notHandled ? [...unchecked, notHandled] : unchecked };
}
export function summarize(counters: MailCopilotRun["counters"]): string {
  return `${counters.taken} taken, ${counters.replied} replied, ${counters.drafted} drafted, ${counters.archived} archived, ${counters.labeled} labeled, ${counters.fixed} fixed, ${counters.skipped} skipped, ${counters.toNous} to Nous, ${counters.needsUser} need you`;
}
export type MailCopilotService = ReturnType<typeof createMailCopilotService>;
