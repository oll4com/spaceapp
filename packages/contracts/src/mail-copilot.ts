import { z } from "zod";
import { copilotNextStartSchema, copilotRunStartSchema } from "./copilot.js";
import { needsYouAboutWhy } from "./notifications.js";
import { atLeastOneField } from "./update-rules.js";

// Mail Copilot pane: a native Gmail client over the operator's Google connector accounts and a CLI
// agent session that sees the same mailboxes. Pane metadata holds pane-level settings and the operator's
// current view (the CLI account lives in the pane's CLI session, like Job Copilot); memory, events, rules,
// reviews and sync cursors are per-owner records.
export const MAIL_COPILOT_PANE_MODE = "MAIL_COPILOT" as const;

/**
 * How far the agent acts alone. ASSIST: drafts and review requests only, the operator sends.
 * RULES: sends and triages alone only under rules the operator approved. FULL: acts on its own judgement.
 */
export const MAIL_COPILOT_AUTONOMY_LEVELS = ["ASSIST", "RULES", "FULL"] as const;
export const mailCopilotAutonomySchema = z.enum(MAIL_COPILOT_AUTONOMY_LEVELS);
export type MailCopilotAutonomy = z.infer<typeof mailCopilotAutonomySchema>;

const emailSchema = z.string().trim().min(3).max(320);

export const mailCopilotPaneSettingsSchema = z.object({
  autonomy: mailCopilotAutonomySchema.default("ASSIST"),
  /** The copilot opens no new work item while paused; the mail client keeps working. */
  paused: z.boolean().default(false),
  /** Google accounts this pane works with; empty means every account allowed for Space. */
  accounts: z.array(emailSchema).default([]),
  /** How far back a fresh run looks for untriaged inbox mail. */
  backlogHours: z.number().int().min(1).max(24 * 14).default(24),
  /** The hour (owner's working time zone) of the daily organize run over the whole inbox. */
  dailyRunHour: z.number().int().min(0).max(23).default(9),
  /** Hard cap on messages the agent may send per hour, whatever the autonomy level. */
  sendsPerHour: z.number().int().min(0).max(200).default(20),
  /** Appended to replies the agent drafts; null keeps Gmail's own signature out of the draft text. */
  signature: z.string().max(2000).nullable().default(null),
  /** Which moments raise notifications for this pane. */
  notifications: z.object({
    newMail: z.boolean().default(true),
    needsYou: z.boolean().default(true),
    telegram: z.boolean().default(false),
    /** Accounts whose new mail raises no notification (the copilot still sees it). */
    mutedAccounts: z.array(emailSchema).default([])
  }).strict().default({ newMail: true, needsYou: true, telegram: false, mutedAccounts: [] })
}).strict();
export type MailCopilotPaneSettings = z.infer<typeof mailCopilotPaneSettingsSchema>;

/** What the operator looks at in the pane; the agent reads it to act on "this email". */
export const mailCopilotViewSchema = z.object({
  account: z.union([z.literal("all"), emailSchema]).default("all"),
  labelId: z.string().min(1).max(200).default("INBOX"),
  threadId: z.string().min(1).max(200).nullable().default(null),
  messageId: z.string().min(1).max(200).nullable().default(null),
  query: z.string().max(500).nullable().default(null),
  updatedAt: z.string().datetime({ offset: true })
}).strict();
export type MailCopilotView = z.infer<typeof mailCopilotViewSchema>;

export const mailCopilotPaneMetadataSchema = z.object({
  version: z.literal(1),
  settings: mailCopilotPaneSettingsSchema,
  view: mailCopilotViewSchema.optional()
}).strict();
export type MailCopilotPaneMetadata = z.infer<typeof mailCopilotPaneMetadataSchema>;

export function defaultMailCopilotPaneMetadata(): MailCopilotPaneMetadata {
  return mailCopilotPaneMetadataSchema.parse({ version: 1, settings: {} });
}

/** Panes created before the column existed, or never configured, read as defaults. */
export function resolveMailCopilotPaneMetadata(metadata: MailCopilotPaneMetadata | null | undefined): MailCopilotPaneMetadata {
  return metadata ? mailCopilotPaneMetadataSchema.parse(metadata) : defaultMailCopilotPaneMetadata();
}

// Memory kinds the copilot learns from the operator: who people are, how the operator writes,
// reusable replies, facts, lessons from edits and rejections, and standing preferences.
export const MAIL_COPILOT_MEMORY_KINDS = ["CONTACT", "STYLE", "TEMPLATE", "FACT", "LESSON", "PREFERENCE"] as const;
export const mailCopilotMemoryKindSchema = z.enum(MAIL_COPILOT_MEMORY_KINDS);
export type MailCopilotMemoryKind = z.infer<typeof mailCopilotMemoryKindSchema>;

// Activity events: what arrived, what the operator did, what the agent did, asked and proposed.
export const MAIL_COPILOT_EVENT_TYPES = [
  "MAIL_RECEIVED", "USER_ACTION", "TRIAGED", "DRAFTED", "REPLIED", "SENT", "ARCHIVED", "TRASHED", "LABELED", "STARRED", "SKIPPED",
  "NEEDS_USER", "QUESTION", "ANSWERED", "REVIEW_REQUESTED", "REVIEW_DECIDED", "RULE_PROPOSED", "RULE_DECIDED", "RULE_APPLIED",
  "SYNC_RESET", "NOTE", "RUN_STARTED", "RUN_PAUSED", "RUN_RESUMED", "RUN_STOPPED", "RUN_FINISHED",
  /** A work item the run loop made from an untriaged inbox conversation (the backlog scan). */
  "TRIAGE",
  /** A rule the server learned from consistent operator actions, and one it retired when the operator acted otherwise. */
  "RULE_LEARNED", "RULE_RETIRED",
  /** The operator (or a learned FIX rule) handed a mail to the copilot to check and fix what it needs; and its outcome. */
  "FIX_REQUESTED", "FIXED"
] as const;
export const mailCopilotEventTypeSchema = z.enum(MAIL_COPILOT_EVENT_TYPES);
export type MailCopilotEventType = z.infer<typeof mailCopilotEventTypeSchema>;

export const MAIL_COPILOT_RUN_STATUSES = ["IDLE", "RUNNING", "PAUSED", "STOPPED"] as const;
export const mailCopilotRunStatusSchema = z.enum(MAIL_COPILOT_RUN_STATUSES);
export type MailCopilotRunStatus = z.infer<typeof mailCopilotRunStatusSchema>;

// Rules: a condition on a message and the action the agent may take alone once the operator approved the rule.
export const mailRuleConditionSchema = z.object({
  /** The sender's exact address (case-insensitive). */
  fromAddress: z.string().trim().min(3).max(320).optional(),
  /** Case-insensitive substring of the From header (address or display name). */
  fromContains: z.string().trim().min(1).max(200).optional(),
  /** Sender domain, e.g. "example.com" (subdomains match). */
  domain: z.string().trim().min(1).max(200).optional(),
  /** Any of these Gmail label ids on the message. */
  labelAny: z.array(z.string().min(1).max(200)).min(1).max(20).optional(),
  /** Case-insensitive regular expression tested against the subject. */
  subjectPattern: z.string().min(1).max(300).optional(),
  hasAttachment: z.boolean().optional()
}).strict().refine(...atLeastOneField("A rule needs at least one condition."));
export type MailRuleCondition = z.infer<typeof mailRuleConditionSchema>;

export const MAIL_RULE_ACTION_TYPES = ["REPLY", "ARCHIVE", "LABEL", "MOVE", "STAR", "TRASH", "MARK_READ", "FIX"] as const;
export const mailRuleActionSchema = z.object({
  type: z.enum(MAIL_RULE_ACTION_TYPES),
  /** REPLY: the TEMPLATE memory the reply follows. */
  templateMemoryId: z.string().regex(/^mailmem:[A-Za-z0-9_-]{6,80}$/).optional(),
  /** LABEL / MOVE: the Gmail label ids to add (MOVE also leaves the inbox); the copilot may add only these. */
  labels: z.array(z.string().min(1).max(200)).max(10).optional()
}).strict();
export type MailRuleAction = z.infer<typeof mailRuleActionSchema>;

export const MAIL_RULE_STATUSES = ["PROPOSED", "APPROVED", "REJECTED", "RETIRED"] as const;
export const mailRuleStatusSchema = z.enum(MAIL_RULE_STATUSES);
export const mailRuleIdSchema = z.string().regex(/^mailrule:[A-Za-z0-9_-]{6,80}$/);
export const mailRuleSchema = z.object({
  id: mailRuleIdSchema,
  ownerUserId: z.string().min(1),
  /** The account the rule applies to; null means every account of the owner. */
  accountEmail: z.string().max(320).nullable(),
  name: z.string().min(1).max(200),
  condition: mailRuleConditionSchema,
  action: mailRuleActionSchema,
  status: mailRuleStatusSchema,
  confidence: z.number().min(0).max(1),
  /** What the proposal rests on: short lines (an operator action, a thread) the operator reads before approving. */
  evidence: z.array(z.string().max(300)).max(20),
  /** LEARNED: the server made it from consistent operator actions on one account. */
  proposedBy: z.enum(["AGENT", "USER", "LEARNED"]),
  decidedAt: z.string().datetime({ offset: true }).nullable(),
  appliedCount: z.number().int().min(0),
  lastAppliedAt: z.string().datetime({ offset: true }).nullable(),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true })
}).strict();
export type MailRule = z.infer<typeof mailRuleSchema>;
/** The agent proposes after seeing the same operator action on the same kind of mail; the operator creates one directly (APPROVED). */
export const mailRuleProposalSchema = z.object({
  name: z.string().trim().min(1).max(200),
  accountEmail: z.string().trim().toLowerCase().email().max(320).nullable().optional(),
  condition: mailRuleConditionSchema,
  action: mailRuleActionSchema,
  confidence: z.number().min(0).max(1).default(0.7),
  evidence: z.array(z.string().trim().min(1).max(300)).max(20).default([])
}).strict();
export type MailRuleProposal = z.infer<typeof mailRuleProposalSchema>;
export const mailRuleDecisionSchema = z.object({ decision: z.enum(["approve", "reject", "retire"]) }).strict();
export type MailRuleDecision = z.infer<typeof mailRuleDecisionSchema>;
/** Sync state of one Gmail account: the last history id Space saw, so new mail is read incrementally. */
export const mailCopilotSyncStateSchema = z.object({
  ownerUserId: z.string().min(1),
  accountEmail: z.string().max(320),
  historyId: z.string().max(40).nullable(),
  lastSyncedAt: z.string().datetime({ offset: true }).nullable(),
  lastError: z.string().max(1000).nullable(),
  consecutiveFailures: z.number().int().min(0),
  /** The first look at the mailbox (the last 30 days, inferred habits) runs in steps: where it continues, and when it finished. */
  backfillPageToken: z.string().max(4000).nullable(),
  backfillDoneAt: z.string().datetime({ offset: true }).nullable(),
  updatedAt: z.string().datetime({ offset: true })
}).strict();
export type MailCopilotSyncState = z.infer<typeof mailCopilotSyncStateSchema>;

/** The message facts a rule is checked against; the server builds them from Gmail metadata, the UI from a thread row. */
export interface MailRuleSubject {
  from: string;
  subject: string;
  labelIds: readonly string[];
  hasAttachment: boolean;
}

function senderAddress(from: string): string {
  return (/<([^<>]+)>/.exec(from)?.[1] ?? from).trim().toLowerCase();
}
function senderDomain(from: string): string {
  return senderAddress(from).split("@").at(-1)?.trim() ?? "";
}

/** Whether every condition of the rule holds for the message (pure; shared by the server gate and the UI preview). */
export function mailRuleMatches(condition: MailRuleCondition, message: MailRuleSubject): boolean {
  const from = message.from.toLowerCase();
  if (condition.fromAddress !== undefined && senderAddress(message.from) !== condition.fromAddress.toLowerCase()) return false;
  if (condition.fromContains !== undefined && !from.includes(condition.fromContains.toLowerCase())) return false;
  if (condition.domain !== undefined) {
    const domain = condition.domain.toLowerCase().replace(/^@/, "");
    const actual = senderDomain(message.from);
    if (actual !== domain && !actual.endsWith(`.${domain}`)) return false;
  }
  if (condition.labelAny !== undefined && !condition.labelAny.some((label) => message.labelIds.includes(label))) return false;
  if (condition.subjectPattern !== undefined) {
    let pattern: RegExp;
    try {
      pattern = new RegExp(condition.subjectPattern, "i");
    } catch {
      return false;
    }
    if (!pattern.test(message.subject)) return false;
  }
  if (condition.hasAttachment !== undefined && condition.hasAttachment !== message.hasAttachment) return false;
  return true;
}

/** The pane reports what the operator looks at; the server stamps `updatedAt`. */
export const mailCopilotViewInputSchema = mailCopilotViewSchema.omit({ updatedAt: true });
export type MailCopilotViewInput = z.infer<typeof mailCopilotViewInputSchema>;

/** Where Mail Copilot asks Google for an account's mail: full Gmail access on top of what Space already has. */
export const MAIL_COPILOT_CONSENT_CAPABILITIES = ["MAIL_READ", "MAIL_COMPOSE", "CALENDAR", "MAIL_ORGANIZE"] as const;
export function mailCopilotConsentUrl(loginHint?: string | null): string {
  const params = new URLSearchParams({ capabilities: MAIL_COPILOT_CONSENT_CAPABILITIES.join(","), source: "mail-copilot" });
  if (loginHint) params.set("loginHint", loginHint);
  return `/api/connectors/google/start?${params.toString()}`;
}

// ---- The mailbox as the pane and the agent see it (one shape for every account) -----------------

export const mailAccountSummarySchema = z.object({
  email: emailSchema,
  /** What Space may do with the account's Gmail; "full" (gmail.modify) is what the mailbox needs. */
  access: z.enum(["full", "read", "none"]),
  /** Whether this pane works with the account (Setup → Accounts). */
  inPane: z.boolean(),
  /** INBOX unread count when the account answered; null when it did not. */
  unread: z.number().int().min(0).nullable(),
  /** Every INBOX conversation, read or not; absent when the account did not answer. */
  total: z.number().int().min(0).optional(),
  error: z.string().max(300).nullable(),
  /** An IMAP mailbox: read and archive only (no Gmail labels, trash, drafts or sending). */
  imap: z.literal(true).optional()
}).strict();
export type MailAccountSummary = z.infer<typeof mailAccountSummarySchema>;

/** Connect an IMAP mailbox, read and archive only (plan clipboard:c9d6Ld3lwEvJ); the password is sealed and never returned. */
export const mailImapAccountInputSchema = z.object({
  email: emailSchema,
  host: z.string().trim().min(1).max(253).regex(/^[A-Za-z0-9.-]+$/),
  port: z.number().int().min(1).max(65535).default(993),
  secure: z.boolean().default(true),
  user: z.string().trim().min(1).max(200),
  password: z.string().min(1).max(500)
}).strict();
export type MailImapAccountInput = z.infer<typeof mailImapAccountInputSchema>;

export const mailLabelSchema = z.object({
  id: z.string().min(1).max(200),
  name: z.string().min(1).max(300),
  type: z.enum(["system", "user"]),
  unread: z.number().int().min(0).nullable(),
  /** INBOX only: every conversation in it, read or not. */
  total: z.number().int().min(0).optional()
}).strict();
export type MailLabel = z.infer<typeof mailLabelSchema>;

export const mailParticipantSchema = z.object({ name: z.string().max(300), address: z.string().max(320) }).strict();
export type MailParticipant = z.infer<typeof mailParticipantSchema>;

/** A user label a thread carries: Gmail's id on that account and the label's name. */
export const mailThreadLabelSchema = z.object({ id: z.string().min(1).max(200), name: z.string().max(300) }).strict();
export type MailThreadLabel = z.infer<typeof mailThreadLabelSchema>;

export const mailThreadSummarySchema = z.object({
  account: emailSchema,
  threadId: z.string().min(1).max(200),
  /** The newest message of the thread. */
  messageId: z.string().min(1).max(200),
  from: mailParticipantSchema,
  subject: z.string().max(1000),
  snippet: z.string().max(500),
  receivedAt: z.string().datetime({ offset: true }).nullable(),
  unread: z.boolean(),
  starred: z.boolean(),
  hasAttachment: z.boolean(),
  messageCount: z.number().int().min(1),
  labelIds: z.array(z.string()),
  /** The newest message's own labels (labelIds is the whole thread's): whether it is a DRAFT or SENT. */
  newestLabelIds: z.array(z.string()).optional(),
  /** Φ3.1: the newest message's headers say no person wrote it (apps/api mail-copilot/automated-mail.ts). */
  automated: z.boolean().optional(),
  /** The thread's own (user) labels by name, for the list's chips. */
  labels: z.array(mailThreadLabelSchema).optional()
}).strict();
export type MailThreadSummary = z.infer<typeof mailThreadSummarySchema>;

export const mailThreadsQuerySchema = z.object({
  /** One account, or "all" for the unified view over the pane's accounts. */
  account: z.union([z.literal("all"), emailSchema]).default("all"),
  labelId: z.string().min(1).max(200).default("INBOX"),
  /** Gmail search syntax; with a query the label still scopes the search unless it is ALL. */
  q: z.string().trim().max(500).optional(),
  pageToken: z.string().max(4000).optional(),
  max: z.number().int().min(1).max(50).default(25)
}).strict();
export type MailThreadsQuery = z.infer<typeof mailThreadsQuerySchema>;

export const mailThreadsPageSchema = z.object({
  threads: z.array(mailThreadSummarySchema),
  nextPageToken: z.string().nullable(),
  /** Accounts that did not answer, with why; the page still holds the others. */
  errors: z.array(z.object({ account: emailSchema, message: z.string().max(300) }).strict())
}).strict();
export type MailThreadsPage = z.infer<typeof mailThreadsPageSchema>;

export const mailAttachmentSchema = z.object({
  // Gmail ids run to several hundred characters; the API router takes the same length (routerOptions.maxParamLength in app.ts).
  attachmentId: z.string().min(1).max(2000),
  filename: z.string().max(300),
  mimeType: z.string().max(200),
  size: z.number().int().min(0),
  /** Content-ID of an inline image, so the reader can map `cid:` references. */
  contentId: z.string().max(300).nullable()
}).strict();
export type MailAttachment = z.infer<typeof mailAttachmentSchema>;

export const mailMessageSchema = z.object({
  account: emailSchema,
  messageId: z.string().min(1).max(200),
  threadId: z.string().min(1).max(200),
  from: mailParticipantSchema,
  // Every recipient, label, attachment and the whole text (until 31/10 100 recipients, 20 reply-to, 50 labels, 100 attachments,
  // 200,000 characters, 20,000 of References); the subject and Message-ID keep a mail header line's 1,000 (RFC 5322: 998).
  to: z.array(mailParticipantSchema),
  cc: z.array(mailParticipantSchema),
  replyTo: z.array(mailParticipantSchema),
  subject: z.string().max(1000),
  receivedAt: z.string().datetime({ offset: true }).nullable(),
  /** RFC 2822 Message-ID header, for threading replies. */
  rfcMessageId: z.string().max(1000).nullable(),
  references: z.string().nullable(),
  labelIds: z.array(z.string()),
  unread: z.boolean(),
  starred: z.boolean(),
  /** Plain text (the text/plain part, or the HTML as text); what the agent reads. */
  text: z.string(),
  /** Sanitized HTML for the reader, null when the message has no HTML part (2,000,000: what the reader renders; the text is whole). */
  html: z.string().max(2_000_000).nullable(),
  /** The sanitized HTML references remote images that were not loaded. */
  blockedImages: z.boolean(),
  attachments: z.array(mailAttachmentSchema),
  /** Φ3: a delivery failure report by its structure (apps/api mail-copilot/automated-mail.ts deliveryReport); failed = its X-Failed-Recipients. */
  bounce: z.object({ failed: z.array(z.string().max(320)) }).strict().optional()
}).strict();
export type MailMessage = z.infer<typeof mailMessageSchema>;

export const mailThreadSchema = z.object({
  account: emailSchema,
  threadId: z.string().min(1).max(200),
  subject: z.string().max(1000),
  messages: z.array(mailMessageSchema)
}).strict();
export type MailThread = z.infer<typeof mailThreadSchema>;

/** A mail to more people is a bulk mail: Mail Campaigns sends those, once the operator approves the campaign. */
export const MAIL_RECIPIENTS_MAX = 50;
const addressListSchema = z.array(z.string().trim().email().max(320)).max(MAIL_RECIPIENTS_MAX);
export const mailComposeInputSchema = z.object({
  account: emailSchema,
  to: addressListSchema.min(1),
  cc: addressListSchema.default([]),
  bcc: addressListSchema.default([]),
  subject: z.string().max(1000),
  text: z.string().max(100_000),
  /** Reply or forward: the thread the message joins and the message it answers (threading headers come from it). */
  threadId: z.string().min(1).max(200).optional(),
  inReplyToMessageId: z.string().min(1).max(200).optional(),
  /** Open tracking (operator 22/11): one mail per To address, each with its own pixel and tracked links; names are the recipients' display names. */
  track: z.object({ names: z.record(z.string().trim().toLowerCase().email().max(320), z.string().trim().max(200)).default({}) }).strict().optional()
}).strict();
export type MailComposeInput = z.infer<typeof mailComposeInputSchema>;

export const mailThreadActionSchema = z.object({
  account: emailSchema,
  action: z.enum(["archive", "unarchive", "trash", "untrash", "star", "unstar", "read", "unread", "label", "unlabel", "move", "not_spam"]),
  /** label / unlabel / move: the Gmail label ids (or a label's name, resolved per account). */
  labelIds: z.array(z.string().min(1).max(200)).optional()
}).strict();
export type MailThreadAction = z.infer<typeof mailThreadActionSchema>;

/** The Gmail label changes behind one action; archive leaves the inbox, read clears UNREAD, and so on. */
export function mailThreadActionLabels(input: Pick<MailThreadAction, "action" | "labelIds">): { addLabelIds: string[]; removeLabelIds: string[] } {
  switch (input.action) {
    case "archive": return { addLabelIds: [], removeLabelIds: ["INBOX"] };
    case "unarchive": return { addLabelIds: ["INBOX"], removeLabelIds: [] };
    case "star": return { addLabelIds: ["STARRED"], removeLabelIds: [] };
    case "unstar": return { addLabelIds: [], removeLabelIds: ["STARRED"] };
    case "read": return { addLabelIds: [], removeLabelIds: ["UNREAD"] };
    case "unread": return { addLabelIds: ["UNREAD"], removeLabelIds: [] };
    case "label": return { addLabelIds: input.labelIds ?? [], removeLabelIds: [] };
    case "unlabel": return { addLabelIds: [], removeLabelIds: input.labelIds ?? [] };
    case "move": return { addLabelIds: input.labelIds ?? [], removeLabelIds: ["INBOX"] };
    case "not_spam": return { addLabelIds: ["INBOX"], removeLabelIds: ["SPAM"] };
    default: return { addLabelIds: [], removeLabelIds: [] };
  }
}

/** Gmail's fixed labels in the order the rail shows them; everything else is a user label. */
export const MAIL_SYSTEM_LABELS: ReadonlyArray<{ id: string; name: string }> = [
  { id: "INBOX", name: "Inbox" }, { id: "STARRED", name: "Starred" }, { id: "IMPORTANT", name: "Important" }, { id: "SENT", name: "Sent" },
  { id: "DRAFT", name: "Drafts" }, { id: "ALL", name: "All mail" }, { id: "SPAM", name: "Spam" }, { id: "TRASH", name: "Trash" }
];

// ---- What the operator does to mail, per account: the copilot learns its habits from this log -------------

/** One thing done to a conversation: archive, trash, a move to a label (folder), a star, spam, a reply… */
/** FIX: handed to the copilot to check and fix what the mail needs ("Send to AI"). */
export const MAIL_OPERATOR_ACTIONS = ["ARCHIVE", "UNARCHIVE", "TRASH", "UNTRASH", "DELETE", "MOVE", "LABEL", "UNLABEL", "STAR", "UNSTAR", "SPAM", "NOT_SPAM", "REPLY", "FORWARD", "FIX"] as const;
export const mailOperatorActionSchema = z.enum(MAIL_OPERATOR_ACTIONS);
export type MailOperatorAction = z.infer<typeof mailOperatorActionSchema>;
export const mailActionRecordSchema = z.object({
  id: z.string().regex(/^mailact:[A-Za-z0-9_-]{6,80}$/),
  ownerUserId: z.string().min(1).max(200),
  accountEmail: z.string().max(320),
  threadId: z.string().min(1).max(200),
  messageId: z.string().max(200).nullable(),
  action: mailOperatorActionSchema,
  labelIds: z.array(z.string().min(1).max(200)),
  /** The correspondent: who sent the mail acted on (for a reply, whom it answers). */
  fromAddress: z.string().max(320).nullable(),
  fromDomain: z.string().max(200).nullable(),
  subject: z.string().max(1000).nullable(),
  subjectKey: z.string().max(200).nullable(),
  /** Who did it: the operator, the copilot, or another part of Space (Job Copilot's triage). */
  actor: z.enum(["OPERATOR", "AGENT", "SPACE"]),
  /** How Space knows: a pane action, Gmail's history (web, phone) or the initial look at the mailbox (inferred). */
  source: z.enum(["PANE", "GMAIL", "BACKFILL", "SPACE"]),
  ruleId: z.string().max(100).nullable(),
  occurredAt: z.string().datetime({ offset: true })
}).strict();
export type MailActionRecord = z.infer<typeof mailActionRecordSchema>;

/** A mail sent to the copilot to check and fix, as the pane follows it: the request, the copilot's questions with the operator's answers, and the result. */
export interface MailFixRequestView {
  id: string;
  account: string | null;
  threadId: string | null;
  subject: string;
  from: string | null;
  /** What the operator asked (the note of "Send to AI"), if anything. */
  note: string | null;
  /** operator: the operator's click; rule: a FIX rule sent it on its own. */
  by: "operator" | "rule";
  status: "PENDING" | "TAKEN" | "DONE";
  requestedAt: string;
  exchanges: Array<{ question: string; askedAt: string; answer: string | null; answeredAt: string | null }>;
  /** The copilot's report: FIXED, NEEDS_USER, SKIPPED…, with its summary. */
  outcome: { type: MailCopilotEventType; summary: string; at: string } | null;
  /** The memory the fix taught the copilot (how this kind of mail is fixed), when it was fixed. */
  memoryId: string | null;
}
/** One row of the action log as the pane shows it, with the account's label names. */
export type MailActionLogEntry = MailActionRecord & { labelNames: string[] };
/** An open thread's labels now and every recorded add or removal (MOVE, LABEL, UNLABEL), newest first. */
export interface MailThreadLabels { labels: MailThreadLabel[]; history: MailActionLogEntry[] }
/** How the operator handled one kind of mail on one account: per action (and labels) how often, and when last. */
export interface MailHabitLevel {
  level: "sender" | "subject" | "domain";
  key: string;
  /** Decisions counted (where mail went: archive, trash, move, label, spam); observed ones only. */
  decisions: number;
  actions: Array<{ action: MailOperatorAction; labels: Array<{ id: string; name: string }>; observed: number; inferred: number; share: number | null; lastAt: string }>;
}
/** What the copilot gets with each mail: the operator's habits with its sender, subject shape and domain on that account. */
export interface MailHabits {
  account: string;
  sender: string;
  domain: string;
  subjectKey: string | null;
  /** One line per level for a quick read, e.g. "anna@acme.com on info@example.invalid: moved to Clients 4 of 5 (80%); replied to once". */
  summary: string[];
  levels: MailHabitLevel[];
  examples: Array<{ action: MailOperatorAction; subject: string | null; source: MailActionRecord["source"]; at: string }>;
}
/** One sender's habit on one account, as the Memory tab lists it. */
export interface MailHabitSender {
  account: string;
  sender: string;
  summary: string;
  level: MailHabitLevel;
  lastAt: string;
}

// format: mail-header
const REPLY_PREFIX = /^\s*(re|fwd?|aw|wg|απ|σχετ|πρθ)(?:\s*\[\d+\])?\s*:\s*/iu;
/**
 * The shape of a subject, so mail of one kind groups together: lowercase, reply prefixes dropped, every run of
 * digits as "0" ("[Lumora] [Ticket - #34470872]" → "[lumora] [ticket - #0]").
 */
export function mailSubjectKey(subject: string): string {
  let text = subject.normalize("NFC").trim();
  for (let next = text.replace(REPLY_PREFIX, ""); next !== text; next = text.replace(REPLY_PREFIX, "")) text = next;
  return text.toLowerCase().replace(/\d+/g, "0").replace(/\s+/g, " ").trim().slice(0, 200);
}
/** A rule's subject pattern for a subject key: the start of the subject, any digits where the key has "0" (fits the 300-character limit). */
export function mailSubjectKeyPattern(key: string): string {
  const words = key.split(" ").filter(Boolean);
  const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/0/g, "\\d+");
  let pattern = "^(?:(?:re|fwd?|aw|wg|απ|σχετ)\\s*:\\s*)*";
  for (const [index, word] of words.entries()) {
    const next = `${pattern}${index ? "\\s+" : ""}${escape(word)}`;
    if (next.length > 300) break;
    pattern = next;
  }
  return pattern;
}

// ---- The agent's side: memory, activity, runs, questions and reviews ---------------------------------

const mailMemoryIdSchema = z.string().regex(/^mailmem:[A-Za-z0-9_-]{6,80}$/);
const mailEventIdSchema = z.string().regex(/^mailevt:[A-Za-z0-9_-]{6,80}$/);
const mailRunIdSchema = z.string().regex(/^mailrun:[A-Za-z0-9_-]{6,80}$/);
const paneIdSchema = z.string().regex(/^pane:[A-Za-z0-9_-]{6,80}$/);
const isoDateTime = z.string().datetime({ offset: true });

export const MAIL_COPILOT_MEMORY_SOURCES = ["USER", "AGENT", "LEARNED"] as const;
export const mailCopilotMemorySourceSchema = z.enum(MAIL_COPILOT_MEMORY_SOURCES);
export const mailCopilotMemorySchema = z.object({
  id: mailMemoryIdSchema,
  ownerUserId: z.string().min(1).max(200),
  kind: mailCopilotMemoryKindSchema,
  /** One memory per key and scope (a contact's address, a template name, a style facet). */
  key: z.string().min(1).max(300).nullable(),
  text: z.string().min(1).max(4000),
  contactEmail: z.string().max(320).nullable(),
  domain: z.string().max(200).nullable(),
  accountEmail: z.string().max(320).nullable(),
  tags: z.array(z.string().min(1).max(40)).max(20),
  source: mailCopilotMemorySourceSchema,
  confidence: z.number().min(0).max(1),
  uses: z.number().int().min(0),
  pinned: z.boolean(),
  lastUsedAt: isoDateTime.nullable(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime
}).strict();
export type MailCopilotMemory = z.infer<typeof mailCopilotMemorySchema>;

export const mailCopilotMemoryCreateSchema = z.object({
  kind: mailCopilotMemoryKindSchema,
  key: z.string().trim().min(1).max(300).nullable().optional(),
  text: z.string().trim().min(1).max(4000),
  contactEmail: z.string().trim().toLowerCase().email().max(320).nullable().optional(),
  domain: z.string().trim().toLowerCase().min(1).max(200).nullable().optional(),
  accountEmail: z.string().trim().toLowerCase().email().max(320).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  source: mailCopilotMemorySourceSchema.default("AGENT"),
  confidence: z.number().min(0).max(1).default(0.8),
  pinned: z.boolean().default(false)
}).strict();
export type MailCopilotMemoryCreate = z.infer<typeof mailCopilotMemoryCreateSchema>;

export const mailCopilotMemoryUpdateSchema = z.object({
  kind: mailCopilotMemoryKindSchema.optional(),
  key: z.string().trim().min(1).max(300).nullable().optional(),
  text: z.string().trim().min(1).max(4000).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  confidence: z.number().min(0).max(1).optional(),
  pinned: z.boolean().optional()
}).strict();
export type MailCopilotMemoryUpdate = z.infer<typeof mailCopilotMemoryUpdateSchema>;

export const mailCopilotMemoryQuerySchema = z.object({
  query: z.string().trim().max(500).optional(),
  kinds: z.array(mailCopilotMemoryKindSchema).max(6).optional(),
  contactEmail: z.string().trim().toLowerCase().max(320).optional(),
  domain: z.string().trim().toLowerCase().max(200).optional(),
  pinnedOnly: z.boolean().optional(),
  // Every match when omitted (until 1/11 the best 50, at most 200).
  limit: z.number().int().min(1).optional()
}).strict();
export type MailCopilotMemoryQuery = z.infer<typeof mailCopilotMemoryQuerySchema>;

/** Work-item state of an event: a MAIL_RECEIVED, TRIAGE or USER_ACTION row the agent still has to handle. */
export const MAIL_COPILOT_ITEM_STATUSES = ["PENDING", "TAKEN", "DONE"] as const;
export const mailCopilotItemStatusSchema = z.enum(MAIL_COPILOT_ITEM_STATUSES);

export const mailCopilotEventSchema = z.object({
  id: mailEventIdSchema,
  ownerUserId: z.string().min(1).max(200),
  paneId: paneIdSchema.nullable(),
  runId: mailRunIdSchema.nullable(),
  accountEmail: z.string().max(320).nullable(),
  threadId: z.string().max(200).nullable(),
  messageId: z.string().max(200).nullable(),
  type: mailCopilotEventTypeSchema,
  status: mailCopilotItemStatusSchema.nullable(),
  message: z.string().trim().min(1),
  payload: z.record(z.string(), z.unknown()).default({}),
  createdAt: isoDateTime
}).strict();
export type MailCopilotEvent = z.infer<typeof mailCopilotEventSchema>;

export const mailCopilotEventInputSchema = z.object({
  type: mailCopilotEventTypeSchema.default("NOTE"),
  message: z.string().trim().min(1),
  accountEmail: z.string().trim().toLowerCase().email().max(320).nullable().optional(),
  threadId: z.string().trim().min(1).max(200).nullable().optional(),
  messageId: z.string().trim().min(1).max(200).nullable().optional(),
  payload: z.record(z.string(), z.unknown()).optional()
}).strict();
export type MailCopilotEventInput = z.infer<typeof mailCopilotEventInputSchema>;

/** "Send to AI": the operator hands one conversation to the copilot to check and fix what it needs. */
export const mailCopilotFixRequestSchema = z.object({
  account: emailSchema,
  threadId: z.string().min(1).max(200),
  /** What the copilot should look at or fix (optional). */
  note: z.string().trim().max(2000).optional()
}).strict();
export type MailCopilotFixRequest = z.infer<typeof mailCopilotFixRequestSchema>;

/** The action log as the operator reads it back (Activity → Your actions). */
export const mailActionListQuerySchema = z.object({
  paneId: paneIdSchema.optional(),
  account: emailSchema.optional(),
  source: z.enum(["PANE", "GMAIL", "BACKFILL", "SPACE"]).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100)
}).strict();

export const mailCopilotEventListQuerySchema = z.object({
  paneId: paneIdSchema.optional(),
  threadId: z.string().min(1).max(200).optional(),
  /** One review's request (a Needs you card shows the reply it approves). */
  reviewId: z.string().regex(/^mailrev:[A-Za-z0-9_-]{6,80}$/).optional(),
  since: isoDateTime.optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100)
}).strict();

export const mailCopilotRunCountersSchema = z.object({
  taken: z.number().int().min(0).default(0),
  replied: z.number().int().min(0).default(0),
  drafted: z.number().int().min(0).default(0),
  archived: z.number().int().min(0).default(0),
  labeled: z.number().int().min(0).default(0),
  skipped: z.number().int().min(0).default(0),
  needsUser: z.number().int().min(0).default(0),
  fixed: z.number().int().min(0).default(0),
  /** Recognised marketplace orders handed to Nous for a read-only check, never the operator's. */
  toNous: z.number().int().min(0).default(0)
}).strict();
export type MailCopilotRunCounters = z.infer<typeof mailCopilotRunCountersSchema>;

export const mailCopilotRunSchema = z.object({
  id: mailRunIdSchema,
  ownerUserId: z.string().min(1).max(200),
  paneId: paneIdSchema,
  status: z.enum(["RUNNING", "PAUSED", "STOPPED"]),
  counters: mailCopilotRunCountersSchema,
  currentEventId: mailEventIdSchema.nullable(),
  kickoffSentAt: isoDateTime.nullable(),
  startedAt: isoDateTime,
  pausedAt: isoDateTime.nullable(),
  stoppedAt: isoDateTime.nullable(),
  lastActivityAt: isoDateTime,
  createdAt: isoDateTime,
  updatedAt: isoDateTime
}).strict();
export type MailCopilotRun = z.infer<typeof mailCopilotRunSchema>;

/** Something waiting for the operator in the rail: a question or a review the agent asked for. */
export const mailCopilotPendingItemSchema = z.object({
  id: z.string().min(1).max(200),
  kind: z.enum(["QUESTION", "REVIEW"]),
  eventId: mailEventIdSchema,
  /** The pane that asked (null: none). */
  paneId: z.string().max(200).nullable().optional(),
  accountEmail: z.string().max(320).nullable(),
  threadId: z.string().max(200).nullable(),
  message: z.string(),
  payload: z.record(z.string(), z.unknown()),
  createdAt: isoDateTime
}).strict();
export type MailCopilotPendingItem = z.infer<typeof mailCopilotPendingItemSchema>;

export const mailCopilotRunViewSchema = z.object({
  run: mailCopilotRunSchema.nullable(),
  status: mailCopilotRunStatusSchema,
  pending: z.array(mailCopilotPendingItemSchema),
  /** Work items still waiting for the agent (not yet taken). */
  backlog: z.number().int().min(0),
  /** Operator 19/12: every run of this pane active in the last 24 hours, summed, so the header does not drop to 0 on each new run. */
  last24h: mailCopilotRunCountersSchema.optional(),
  started: copilotRunStartSchema.nullable().optional(),
  next: copilotNextStartSchema.nullable().optional()
}).strict();
export type MailCopilotRunView = z.infer<typeof mailCopilotRunViewSchema>;

export const MAIL_COPILOT_REPORT_ALERTS = ["SECURITY_ALERT", "PAYMENT_FAILED"] as const;
export const MAIL_COPILOT_REPORT_OUTCOMES = ["replied", "drafted", "archived", "labeled", "skipped", "needs_user", "learned", "fixed"] as const;
export const mailCopilotReportOutcomeSchema = z.enum(MAIL_COPILOT_REPORT_OUTCOMES);
export const mailCopilotNextRequestSchema = z.object({ waitMs: z.number().int().min(0).max(120_000).default(60_000) }).strict();
export const mailCopilotReportRequestSchema = z.object({
  eventId: mailEventIdSchema,
  outcome: mailCopilotReportOutcomeSchema,
  summary: z.string().trim().min(1).max(1000),
  memoryIds: z.array(mailMemoryIdSchema).default([]),
  // Operator 30/11 (nous_msg:0e4208da): needs_user's question card asks this alone; without it the summary is an INFO report only.
  ask: z.string().trim().min(1).max(300).optional(),
  // Plan clipboard:CHtRG1NBudx_ 3.3: needs_user again after the matching rules and memories came back, saying in why they do not fit.
  afterRules: z.boolean().optional(),
  // 21/12 (8b7c85b4): needs_user without ask whose question another thread's card of the same account already asks: that thread's id, so it is not asked again.
  askedIn: z.string().trim().min(1).max(200).optional(),
  // Φ3 (11): needs_user without ask about a security alert or a failed payment: Space asks its own question (mailMustAsk), typed, never read from the summary.
  alert: z.enum(MAIL_COPILOT_REPORT_ALERTS).optional(),
  ...needsYouAboutWhy
}).strict();

export const mailCopilotQuestionAskSchema = z.object({
  question: z.string().trim().min(1).max(1000),
  /** Technical: the Needs you card shows 6 buttons (`makeNeedsYouAsk`); a seventh is refused, never left out silently. */
  options: z.array(z.string().trim().min(1).max(200)).max(6).optional(),
  /** R20-asks-3 parity with Marketing/Freelance: the option the copilot recommends, so the operator's answer can be scored. */
  recommended: z.string().trim().min(1).max(200).optional(),
  accountEmail: z.string().trim().toLowerCase().email().max(320).optional(),
  threadId: z.string().trim().min(1).max(200).optional(),
  /** R13-5: ask even though the copilot's memory showed hits (memoryHits came back first). */
  afterMemory: z.boolean().optional(),
  ...needsYouAboutWhy
}).strict().refine((input) => !input.recommended || (input.options ?? []).includes(input.recommended), { message: "recommended must be one of the options", path: ["recommended"] });
export const mailCopilotQuestionWaitSchema = z.object({ questionId: z.string().regex(/^mailq:[A-Za-z0-9_-]{6,80}$/), waitMs: z.number().int().min(0).max(120_000).default(60_000) }).strict();
export const mailCopilotQuestionAnswerSchema = z.object({ questionId: z.string().regex(/^mailq:[A-Za-z0-9_-]{6,80}$/), answer: z.string().trim().min(1).max(4000) }).strict();

/** A reply the agent wants to send: the operator approves, edits (the edit is learned) or rejects it in the rail. */
export const mailCopilotReviewRequestSchema = z.object({
  draft: mailComposeInputSchema,
  summary: z.string().trim().min(1).max(1000),
  /** Why the agent answers this way (what it recalled), shown with the draft. */
  reasoning: z.string().max(2000).optional(),
  /** nous_msg:8f84e7e6: the operator's own message to Nous (under 48 hours old) ordering this reply; a memory that forbids it no longer blocks the review. */
  operatorOrder: z.string().regex(/^nous_msg:[A-Za-z0-9_-]{6,80}$/).optional(),
  /** Open reviews of the same mail this one replaces: they close as superseded (Sproutcamp 1/12). */
  replaces: z.array(z.string().regex(/^mailrev:[\w-]{1,80}$/)).max(50).optional(),
  /** The Gmail message (of the same account) whose attachments go out with the reply, such as the thread's draft holding a CV. */
  attachmentsFrom: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/).optional(),
  /** Operator 3/12 nous_msg:ce8cce07: a shop customer's payment, deposit, delivery or refund reply names the bank check (FOUND: bank, date, amount). */
  paymentCheck: z.object({
    status: z.enum(["FOUND", "NOT_FOUND"]),
    bank: z.string().trim().min(1).max(200).optional(),
    date: z.string().trim().min(1).max(100).optional(),
    amount: z.string().trim().min(1).max(100).optional(),
    source: z.string().trim().min(1).max(500)
  }).strict().refine((check) => check.status === "NOT_FOUND" || (check.bank && check.date && check.amount), "A FOUND payment names its bank, date and amount.").optional(),
  /** Operator 19/12: the live example.invalid stock of the products a customer asks about, shown on the card (lumora-shop.ts stockLine). */
  stockCheck: z.object({
    products: z.array(z.object({ productCode: z.string().trim().min(1).max(64), amount: z.number().int() }).strict()).min(1).max(50),
    source: z.string().trim().min(1).max(500)
  }).strict().optional(),
  /** Operator 5/12 nous_msg:0b844c99: a thank-you, wishes or courtesy reply that commits nothing; the server checks the text (lumora-shop.ts courtesyReply). */
  courtesy: z.literal(true).optional()
}).strict();
/** An answer to a calendar invitation (12/11): reviewed like a reply, sent by the server only after the operator approves it. */
export const mailCopilotRsvpRequestSchema = z.object({
  account: z.string().trim().toLowerCase().email().max(320),
  /** The provider's event id (a Google invite link's eid is base64 of "<eventId> <email>") or the invite's iCalendar UID. */
  eventId: z.string().trim().min(1).max(1024).optional(),
  iCalUID: z.string().trim().min(1).max(1024).optional(),
  response: z.enum(["accepted", "declined", "tentative"]),
  comment: z.string().trim().max(2000).optional(),
  summary: z.string().trim().min(1).max(1000),
  threadId: z.string().trim().min(1).max(200).optional()
}).strict().refine((value) => value.eventId || value.iCalUID, "Give the invitation's eventId or iCalUID.");
export type MailCopilotRsvpRequest = z.infer<typeof mailCopilotRsvpRequestSchema>;
export const mailCopilotReviewWaitSchema = z.object({ reviewId: z.string().regex(/^mailrev:[A-Za-z0-9_-]{6,80}$/), waitMs: z.number().int().min(0).max(120_000).default(60_000) }).strict();
export const MAIL_COPILOT_REVIEW_DECISIONS = ["approve", "edit", "reject"] as const;
export const mailCopilotReviewDecideSchema = z.object({
  reviewId: z.string().regex(/^mailrev:[A-Za-z0-9_-]{6,80}$/),
  decision: z.enum(MAIL_COPILOT_REVIEW_DECISIONS),
  /** edit: the text the operator sends instead; the difference becomes a lesson. */
  text: z.string().max(100_000).optional(),
  note: z.string().max(1000).optional()
}).strict();
export type MailCopilotReviewDecision = z.infer<typeof mailCopilotReviewDecideSchema>;

/** The mail a review's reply answers (operator 5/12 nous_msg:0b844c99 «θέλω να βλέπω τα δεδομένα»): its inReplyTo message, else the newest not from the mailbox. */
export function answeredMail(thread: MailThread, inReplyTo?: string | null): MailThread["messages"][number] | undefined {
  const account = thread.account.toLowerCase();
  return thread.messages.find((message) => inReplyTo && message.messageId === inReplyTo)
    ?? [...thread.messages].reverse().find((message) => message.from.address.toLowerCase() !== account);
}

// format: mail-header (the mark or attribution line a mail program writes above a quote)
const QUOTED_FROM = /^(?:>|-{2,}\s*Original Message\s*-{2,}|_{10,}$)|(?:wrote|έγραψε|a écrit|schrieb|escribió|ha scritto):$/i;
// format: mail-header (how an attribution line starts)
const QUOTE_INTRO = /^(?:On|Στις|Le|Am|El|Il)\s/;
/** A mail's own words and its quoted history ("On … wrote:", "> ", Outlook's Original Message), so a card shows the words and folds the rest. */
export function mailQuoteSplit(text: string): { text: string; quoted: string } {
  const lines = text.split("\n");
  let at = lines.findIndex((line) => QUOTED_FROM.test(line.trim()));
  // "On <date>, <name>" wrapped onto the line above "wrote:".
  if (at > 0 && !QUOTE_INTRO.test(lines[at]!) && QUOTE_INTRO.test(lines[at - 1]!)) at -= 1;
  return at > 0 ? { text: lines.slice(0, at).join("\n").trimEnd(), quoted: lines.slice(at).join("\n") } : { text, quoted: "" };
}
