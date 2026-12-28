import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, rename, stat, writeFile } from "node:fs/promises";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { appointmentsFor } from "../appointments.js";
import { extractCvPhoto } from "./cv-photo.js";
import { buildJobReport } from "./report.js";
import {
  canTransitionJobApplication,
  jobApplicationCreateSchema,
  jobApplicationFieldSchema,
  jobApplicationQueueHolds,
  jobApplicationSchema,
  jobApplicationUpdateSchema,
  jobApplyCandidateSchema,
  jobApplyEventSchema,
  importedJobPostingUrl,
  isImportedJobApplication,
  jobApplyMailboxConfigSchema,
  jobApplyMailboxConnected,
  JOB_APPLY_IMPORTED_ID,
  JOB_APPLY_IMPORTED_URL_PREFIX,
  JOB_APPLY_MAIL_CATEGORIES,
  JOB_APPLY_MAIL_LABELS,
  JOB_APPLY_INTERVIEW_LABEL,
  JOB_APPLY_MAIL_ROOT_LABEL,
  JOB_APPLY_OLD_INTERVIEW_LABEL,
  JOB_APPLY_NO_CONFIRMATION_NOTE,
  JOB_APPLY_UNRECORDED_ROLE,
  jobApplyMemoryCreateSchema,
  jobApplyMemoryQuerySchema,
  jobApplyMemorySchema,
  jobApplyMemoryUpdateSchema,
  jobApplyProfileSchema,
  jobApplyProfileUpdateSchema,
  jobApplyQaEntrySchema,
  jobApplyRunSchema,
  jobApplySiteFromBoard,
  jobPostingFromUrl,
  normalizeJobApplyKey,
  resolveJobApplyPaneMetadata,
  type Artifact,
  type ConnectorCapability,
  type JobApplication,
  type JobApplicationCreate,
  type JobApplicationField,
  type JobApplicationFieldInput,
  type JobApplicationStatus,
  type JobApplicationUpdate,
  type JobApplyEvent,
  type NeedsYouAsk,
  makeNeedsYouAsk,
  type JobApplyDiscoverRequest,
  type JobApplyDiscoverySite,
  type JobApplyEventInput,
  type JobApplyMailDeadlineInput,
  type JobApplyEventType,
  type JobApplyGoogleAccount,
  type JobApplyGoogleMailAccount,
  type JobApplyMailboxInput,
  type JobApplyMailCategory,
  type JobApplyMailOrganizeInput,
  type JobApplyMailCheckResult,
  type JobApplyMailTriageResult,
  type JobApplyMemory,
  type JobApplyMemoryCreate,
  type JobApplyMemoryQuery,
  type JobApplyMemoryUpdate,
  type JobApplyPaneMetadata,
  type JobApplyPendingItem,
  type JobApplyProfile,
  type JobApplyProfileUpdate,
  type JobApplyReportOutcome,
  type JobApplyReviewDecision,
  type JobApplyRun,
  type JobApplyRunCounters,
  type JobApplyRunView,
  type JobApplyResetResult,
  type JobApplySite,
  type JobApplyStats,
  type JobApplyTargetMiss,
  ownerWorkingTimeZone,
  jobApplyRunCountersSchema,
  type NousJobReport,
  type TaskItem
} from "@space/contracts";
import { withHoldCode, type CopilotRunStarter, type NeedsYouStated } from "@space/contracts";
import { latestRunStart } from "../copilot-run-starter.js";
import { runTotalsSince, sumRunCounters } from "../copilot-run-totals.js";
import type { JobApplicationFieldRecord, JobApplicationRecord, JobApplyEventRecord, JobApplyMemoryRecord, JobApplyProfileRecord, JobApplyRepository, JobApplyRunRecord } from "@space/db";
import type { RailAnswerBy } from "@space/db";
import { forbiddenByMemoryText, forbiddingMemory, questionMemoryTerms, questionWordMatch } from "@space/db";
import type { PinnedMemoryHit } from "../nous/operator-facts.js";
import { SpaceConflictError, SpaceNotFoundError, type SpaceStore } from "@space/runtime";
import { localArtifactFilePath } from "../artifact-storage.js";
import { readAttachment, type AttachmentReaderOptions } from "../attachment-readers.js";
import { connectorSealContext, type ConnectorCrypto } from "../dot-connectors.js";
import { createDiscovery, type Discovery } from "./discovery.js";
import { createSalaryResearch, salaryResearchNote, type SalaryResearch, type SalaryResearchRequest, type SalaryResearchResult } from "./salary.js";
import { CONFIRMATION_SEARCH_TERMS, companyKey, GmailMailboxError, matchConfirmationEmail, mayConfirm, openGmailMailbox, readConfirmedCompanies, searchGmail } from "./gmail-mailbox.js";
import { ensureJobApplyLabels, fileGmailThreads, jobGmailAccount, gmailLabelThreads, gmailMessageText, gmailThreadIds, gmailThreadNewestAt, unlabelGmailMessages, listGmailTriageMessages } from "./gmail-organize.js";
import { cleanupJobMailLabels, cleanupNote } from "./mail-label-cleanup.js";
import { rememberReads } from "../claude-text-read.js";
import { ruleReader } from "../rule-memory-reading.js";
import { readsAs } from "../nous/held-once-reads.js";
import type { TextClassify, TextRead } from "../text-classifier.js";
import { classifierOf } from "../text-classifier.js";
import { bookInterview, lacksAppointment } from "./interview-appointment.js";
import { appointmentEndsAhead, closeInterviewTask, findThreadTask, interviewStage, JOB_REJECTION_FROM, recordInterviewTask, remindInterviews, setInterviewDeadline, taskDeadline, taskThread, threadAppointments, type InterviewNotifications, type InterviewRequest, type PassMail } from "./interview-tasks.js";
import { applicationMailCategory, applicationMailKind, digestQuery, displaySender, isApplicationMail, isDigestSender, isJobDigest, matchApplicationCompany, senderAddress, triageQueries, type ApplicationMailKind } from "./mail-triage.js";
import { answerBankFields } from "./answer-fields.js";
import { isPrecheckSample, type PostingPrecheck } from "./posting-precheck.js";
import { extractCode, extractLinksFromText, type MailboxFactory, type MailboxMessageSummary, type MailboxReader } from "./mailbox.js";
import { JOB_ACTION_NEEDED, JOB_NOTICE_TASK } from "../space-lines.js";

/** The owner's Google connector (Space Dots), used for the one Google account Job Copilot works with. */
export interface JobApplyGoogleAccess {
  /** Whether this server can ask Google for access (Google sign-in configured). */
  googleConfigured: boolean;
  /** Every Google account the owner allowed for Space, with what each allowed. */
  googleAccounts(owner: string): Promise<Array<{ email: string; capabilities: ConnectorCapability[] }>>;
  googleCapabilities(owner: string, email: string): Promise<ConnectorCapability[]>;
  googleAccessToken(owner: string, email: string, capability: ConnectorCapability): Promise<string>;
  /** Connector gateway tools (mail.search, mail.read, mail.draft, calendar.list, calendar.create). */
  tool(owner: string, toolId: string, args: Record<string, unknown>): Promise<{ status: "COMPLETED"; result: unknown } | { status: "BLOCKED"; statusReason: string; code?: string }>;
}

export interface JobApplyServiceOptions {
  repository: JobApplyRepository;
  crypto: ConnectorCrypto;
  /** Artifacts, and the owner's Tasks for test and interview reminders. */
  store: Pick<SpaceStore, "getArtifact" | "getPane" | "listTaskItems" | "upsertTaskItem" | "updateTaskItem" | "getUserSettings">;
  artifactRoot: string;
  /** Extracted CV text and read cache live here, outside any agent workspace. */
  jobApplyRoot: string;
  mailboxes: MailboxFactory;
  /** Reader worker and limits; tests point `workerPath` at the TypeScript worker. */
  readerOptions?: Pick<AttachmentReaderOptions, "workerPath" | "timeoutMs" | "memoryLimitBytes">;
  now?: () => string;
  /** Every recorded activity event, after it is stored (live broadcast, notifications). */
  onEvent?: (event: JobApplyEvent) => void;
  /** Public ATS board search; tests inject a fake fetch. */
  discovery?: Discovery;
  /** Salary research from public pages; tests inject a fake fetch. */
  salary?: SalaryResearch;
  /** Gmail and Calendar of the Google account chosen in the pane; resolved late because connectors start after this service. */
  google?: () => JobApplyGoogleAccess | null;
  /** Gmail API fetch; tests inject a fake. */
  gmailFetch?: typeof fetch;
  /** Plan 3.2 (Φ3 (14)): what an application mail says, as one typed kind (mail-triage.ts). */
  classify?: TextClassify;
  /** Φ3 (17): reads a test or interview mail's kind and deadline (`readMailRequest`). */
  read?: TextRead;
  /** What a rule memory forbids (rule-memory-reading.ts). */
  ruleRead?: TextRead | undefined;
  /** A cheap model's reading of a posting before the agent takes it; unset, every posting goes to the agent. */
  precheck?: PostingPrecheck | undefined;
  /** Space notifications for the daily test and interview reminder; resolved late like Google. */
  notifications?: () => InterviewNotifications | null;
  /** Plan clipboard:7L5KyWp3kQsP step 3: the operator's pinned Space Memory entries sharing a question's words (their rules answer it). */
  operatorMemory?: (question: string) => Promise<PinnedMemoryHit[]>;
}

export class JobApplyMailboxError extends SpaceConflictError {}

/** Where an application update came from: the pane and run the agent is working in. */
export interface JobApplyEventContext { paneId?: string | null; runId?: string | null }

const MAX_CV_TEXT = 200_000;
/** An application's mail-check notes: the import's claim nothing confirmed yet, and the confirmation found. */
const NOT_CHECKED_YET = "; no confirmation email checked yet";
const CONFIRMATION_NOTE = "confirmation email ";
const APPLIED_STATUSES: JobApplicationStatus[] = ["SUBMITTED", "VERIFIED"];
const RULE_ELSEWHERE_QUESTION = `The text is a rule from an assistant's memory and a question the assistant wants to ask its operator about a job application. ELSEWHERE: what the rule forbids to ask is another subject than what this question asks, also when both name the same role, company or site (a rule about salary answers and a question about a voice recording). OTHER: the rule forbids this question, or forbids asking the operator in general.`;
const STATUS_EVENT: Partial<Record<JobApplicationStatus, JobApplyEventType>> = {
  FILLING: "STARTED", NEEDS_USER: "QUESTION", SUBMITTED: "SUBMITTED", VERIFIED: "VERIFIED", FAILED: "FAILED", QUEUED: "NOTE"
};

function toProfile(record: JobApplyProfileRecord, google: JobApplyGoogleAccount | null, googleAccounts: JobApplyGoogleMailAccount[], googleAvailable: boolean): JobApplyProfile {
  return jobApplyProfileSchema.parse({
    ownerUserId: record.ownerUserId,
    candidate: jobApplyCandidateSchema.parse(record.candidate ?? {}),
    qaBank: (record.qaBank ?? []).flatMap((entry) => { const parsed = jobApplyQaEntrySchema.safeParse(entry); return parsed.success ? [parsed.data] : []; }),
    cvArtifactId: record.cvArtifactId,
    coverLetterArtifactId: record.coverLetterArtifactId,
    cvTextChars: record.cvText?.length ?? 0,
    mailbox: record.mailbox ? jobApplyMailboxConfigSchema.parse(record.mailbox) : null,
    mailboxVerifiedAt: record.mailboxVerifiedAt,
    google,
    googleAccounts,
    googleAvailable,
    campaignStartedAt: record.campaignStartedAt ?? null,
    dailyTarget: record.dailyTarget ?? 0,
    updatedAt: record.updatedAt
  });
}

/** YYYY-MM-DD of `at` in `tz`. */
const dayIn = (tz: string, at: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
/** How much of `at`'s day in `tz` has passed, 0 to 1. */
function dayElapsed(tz: string, at: Date): number {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const part = (type: string) => Number(parts.find((entry) => entry.type === type)?.value ?? 0);
  return (part("hour") * 60 + part("minute") + 1) / 1440;
}

function toApplication(record: JobApplicationRecord): JobApplication {
  return jobApplicationSchema.parse(record);
}
function toMemory(record: JobApplyMemoryRecord): JobApplyMemory {
  return jobApplyMemorySchema.parse(record);
}
function toField(record: JobApplicationFieldRecord): JobApplicationField {
  return jobApplicationFieldSchema.parse(record);
}
function toEvent(record: JobApplyEventRecord): JobApplyEvent {
  return jobApplyEventSchema.parse(record);
}
function toRun(record: JobApplyRunRecord): JobApplyRun {
  return jobApplyRunSchema.parse({ ...record, counters: { taken: 0, submitted: 0, verified: 0, failed: 0, needsUser: 0, ...record.counters } });
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** The Greenhouse or Ashby board a posting's URL names. Not Lever: the operator skips applications hosted there. */
function boardOfPosting(raw: string): Array<{ ats: JobApplyDiscoverySite; token: string }> {
  if (!URL.canParse(raw)) return [];
  const url = new URL(raw);
  const ats = url.hostname === "jobs.ashbyhq.com" ? "ashby" : url.hostname.endsWith(".greenhouse.io") ? "greenhouse" : null;
  const token = url.searchParams.get("for") ?? url.pathname.split("/")[1] ?? "";
  // format: id-prefix
  return ats && token !== "embed" && /^[a-z0-9][a-z0-9._-]{0,80}$/i.test(token) ? [{ ats, token }] : [];
}
/** Earlier-tracker outcomes: sent (a claim, SUBMITTED), queued, and not sent (FAILED, with what happened). */
const CSV_SENT_OUTCOMES = new Set(["applied", "submitted", "verified"]);
const CSV_QUEUED_OUTCOMES = new Set(["queued", "pending"]);
const CSV_NOT_SENT_OUTCOMES: Record<string, string> = {
  failed: "failed", rejected: "rejected", no_form: "no application form found", form_no_submit: "form filled, not submitted",
  form_done_no_submit: "form completed, not submitted", err: "the attempt ended in an error", error: "the attempt ended in an error"
};
const NEXT_JOB_POLL_MS = 2_000;
const NEXT_JOB_MAX_WAIT_MS = 120_000;

// Function words carry no topic: two questions match only through the words that are left.
const ANSWER_STOP_WORDS = new Set(("a an the is are am be been was were do does did you your yours have has had of in on at to for with by from as or and "
  + "if any this that these those what which who whom how many much please kindly will would can could shall should may might now currently").split(" "));
function answerTerms(text: string): Set<string> {
  return new Set(normalizeJobApplyKey(text).split(" ").filter((word) => word && !ANSWER_STOP_WORDS.has(word)));
}

/**
 * Exact normalized key first; otherwise a stored question about the same topic: nearly the same content words
 * (Jaccard >= 0.8), or every content word of the shorter question appears in the longer one (3+ words, or covering
 * 60% of it). "German proficiency" never answers "pronouns"; "...in the United States" never answers "...in Australia".
 */
export function matchAnswerMemory(memories: JobApplyMemory[], question: string): JobApplyMemory | null {
  const asked = normalizeJobApplyKey(question);
  if (!asked) return null;
  const exact = memories.find((memory) => memory.key === asked);
  if (exact) return exact;
  const askedTerms = answerTerms(asked);
  if (!askedTerms.size) return null;
  let best: JobApplyMemory | null = null;
  let bestScore = 0;
  for (const memory of memories) {
    if (!memory.key) continue;
    const keyTerms = answerTerms(memory.key);
    if (!keyTerms.size) continue;
    const shared = [...keyTerms].filter((term) => askedTerms.has(term)).length;
    const jaccard = shared / new Set([...keyTerms, ...askedTerms]).size;
    const [small, large] = keyTerms.size <= askedTerms.size ? [keyTerms, askedTerms] : [askedTerms, keyTerms];
    const contained = shared === small.size && (small.size >= 3 || small.size / large.size >= 0.6);
    if (jaccard < 0.8 && !contained) continue;
    const score = jaccard + shared / 1000;
    if (score > bestScore) { best = memory; bestScore = score; }
  }
  return best;
}

/** Minimal RFC 4180 reader: quoted fields, doubled quotes, CRLF or LF rows. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quoted) {
      if (char === "\"") {
        if (text[index + 1] === "\"") { field += "\""; index += 1; } else quoted = false;
      } else field += char;
      continue;
    }
    if (char === "\"") quoted = true;
    else if (char === ",") { row.push(field); field = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(field); field = "";
      if (row.some((value) => value.length > 0)) rows.push(row);
      row = [];
    } else field += char;
  }
  row.push(field);
  if (row.some((value) => value.length > 0)) rows.push(row);
  return rows;
}

const PHOTO_FILE = "photo.jpg";
const PHOTO_META_FILE = "photo.json";
const PHOTO_RULE = "Operator rule (2026-10-17): every form that asks for a photo gets the photo from the CV. Upload photo.path " +
  "(space_job_profile_get or the task packet) with browser_file_upload; never stop or ask for a photo while photo.path is set.";

/** Needs you as questions (plan clipboard:5AQvaoSR-IZa): the operator answers a Job Copilot question, or decides its review, from the card. */
export function jobApplyNeedsYouAsk(event: Pick<JobApplyEvent, "type" | "message" | "payload">): { ask?: NeedsYouAsk } {
  if (event.type === "QUESTION") {
    return { ask: makeNeedsYouAsk(String(event.payload.question ?? event.message), { kind: "COPILOT_QUESTION", copilot: "JOB", questionId: String(event.payload.questionId) },
      Array.isArray(event.payload.options) ? event.payload.options.map(String) : []) };
  }
  return event.type === "REVIEW_REQUESTED" ? { ask: makeNeedsYouAsk(event.message, { kind: "COPILOT_DECISION", copilot: "JOB", item: "REVIEW", itemId: String(event.payload.reviewId) }, ["Approve", "Decline"]) } : {};
}

export function createJobApplyService(options: JobApplyServiceOptions) {
  const now = options.now ?? (() => new Date().toISOString());
  const ownerDirOf = (owner: string) => join(options.jobApplyRoot, owner.replace(/[^A-Za-z0-9_-]/g, "_"));
  const { repository, crypto } = options;
  const discovery = options.discovery ?? createDiscovery({ read: options.read });
  // Remembered, as the backfill asks again every pass about a thread it could not book.
  const bookingRead = options.read && rememberReads(options.read, join(options.artifactRoot, "interview-reads.jsonl"));
  const salary = options.salary ?? createSalaryResearch({ cacheFile: join(options.jobApplyRoot, "salary-research-cache.json"), read: options.read });
  /** owner|day the test and interview reminder went out. */
  const remindersSent = new Set<string>();
  // shortcut: application mail no rule places carries no label now (3/11), so its ids are kept in memory and later passes skip it unread;
  // an API restart reads it once more. Cleared past 20,000 (memory), when the next passes read it once more.
  const unplaced = new Set<string>();
  // The classifier's answer per mail, so mail that stays in the inbox is asked once, not every pass.
  const mailKinds = new Map<string, ApplicationMailKind>();

  async function profileRecord(owner: string): Promise<JobApplyProfileRecord> {
    return (await repository.getProfile(owner)) ?? repository.upsertProfile(owner, {});
  }

  async function record(owner: string, input: JobApplyEventInput & JobApplyEventContext & { type: JobApplyEventType }): Promise<JobApplyEvent> {
    const event = toEvent(await repository.createEvent({
      ownerUserId: owner, paneId: input.paneId ?? null, applicationId: input.applicationId ?? null, runId: input.runId ?? null,
      type: input.type, message: input.message, payload: input.payload ?? {}, artifactId: input.artifactId ?? null
    }));
    try {
      options.onEvent?.(event);
    } catch {
      // Listeners never break the write.
    }
    return event;
  }

  /** The v1 Q&A bank becomes ANSWER memories once; the bank is then empty and memory is the only answer source. */
  const migratedQaOwners = new Set<string>();
  async function ensureQaBankMigrated(owner: string): Promise<void> {
    if (migratedQaOwners.has(owner)) return;
    migratedQaOwners.add(owner);
    const profile = await profileRecord(owner);
    const entries = (profile.qaBank ?? []).flatMap((entry) => { const parsed = jobApplyQaEntrySchema.safeParse(entry); return parsed.success ? [parsed.data] : []; });
    if (entries.length === 0) return;
    for (const entry of entries) {
      const key = normalizeJobApplyKey(entry.question);
      if (!key || !entry.answer.trim()) continue;
      await repository.upsertMemoryByKey({ ownerUserId: owner, kind: "ANSWER", key, text: entry.answer.trim(), site: null, company: null, tags: ["qa-bank"],
        source: entry.source, confidence: entry.source === "USER" || entry.source === "PROFILE" ? 0.95 : 0.75, pinned: false });
    }
    await repository.upsertProfile(owner, { qaBank: [] });
  }

  /** Active space_job_next pollers per pane: a Start with none waiting must send the kickoff prompt again. */
  const nextJobWaiters = new Map<string, number>();
  /** Pre-checks under way by posting, so two pollers of a pane share one reading. */
  const prechecks = new Map<string, Promise<boolean>>();
  function summarizeCounters(counters: Record<string, number>): string {
    return `${counters.submitted ?? 0} submitted, ${counters.verified ?? 0} verified, ${counters.failed ?? 0} failed, ${counters.needsUser ?? 0} need you${counters.skipped ? `, ${counters.skipped} skipped` : ""}`;
  }

  async function rememberAnswersFromFields(owner: string, application: JobApplicationRecord, fields: JobApplicationFieldInput[]): Promise<void> {
    for (const field of await answerBankFields(options.read, fields)) await repository.upsertMemoryByKey({ ownerUserId: owner, kind: "ANSWER", key: normalizeJobApplyKey(field.label), text: field.value.trim().slice(0, 4000),
      site: null, company: null, tags: ["form", application.ats], source: field.source,
      confidence: field.source === "USER" || field.source === "PROFILE" ? 0.95 : 0.7, pinned: false });
  }

  /** The note a question or review left on a parked application, so leaving NEEDS_USER gives the earlier note back. */
  const REVIEW_NOTE = "Review before submit";
  /** The copilot still works on a posting while its pane's active run has it as the current application. */
  async function copilotOn(owner: string, applicationId: string, paneId: string | null): Promise<boolean> {
    const run = paneId ? await repository.getActiveRun(paneId) : null;
    return run?.ownerUserId === owner && run.currentApplicationId === applicationId;
  }

  async function notesBeforeParking(owner: string, application: JobApplicationRecord): Promise<string | null | undefined> {
    if (application.status !== "NEEDS_USER" || !application.notes) return undefined;
    const events = await repository.listEvents(owner, { applicationId: application.id });
    const parking = events.find((event) => (event.type === "QUESTION" && String(event.payload.question ?? "").slice(0, 4000) === application.notes)
      || (event.type === "REVIEW_REQUESTED" && application.notes === REVIEW_NOTE));
    if (!parking) return undefined;
    return typeof parking.payload.previousNotes === "string" ? parking.payload.previousNotes : null;
  }

  async function googleAccount(owner: string, record: JobApplyProfileRecord): Promise<JobApplyGoogleAccount | null> {
    if (!record.googleEmail) return null;
    const google = options.google?.() ?? null;
    return { email: record.googleEmail, capabilities: google ? await google.googleCapabilities(owner, record.googleEmail).catch(() => []) : [], available: Boolean(google?.googleConfigured) };
  }
  /** Every Google account allowed for Space; Job Copilot reads mail from all that allowed it. */
  /** Every test or interview task (all pages). */
  async function threadTasks(owner: string): Promise<TaskItem[]> {
    const tasks: TaskItem[] = [];
    for (let page = 1; ; page += 1) {
      const { items } = await options.store.listTaskItems(owner, { q: "Gmail thread: ", page, pageSize: 100 });
      tasks.push(...items);
      if (items.length < 100) return tasks;
    }
  }

  async function googleMailAccounts(owner: string): Promise<JobApplyGoogleMailAccount[]> {
    const google = options.google?.() ?? null;
    return google ? await google.googleAccounts(owner).catch(() => []) : [];
  }
  async function profileOf(owner: string, record: JobApplyProfileRecord): Promise<JobApplyProfile> {
    const [google, accounts] = await Promise.all([googleAccount(owner, record), googleMailAccounts(owner)]);
    return toProfile(record, google, accounts, Boolean(options.google?.()?.googleConfigured));
  }
  /** A connector refusal in Job Copilot words: access is allowed again from the pane's Setup, not a Dot's Tools view. */
  /** A short code for an account the mail check could not read in full (`accountErrors`). */
  function mailCheckErrorCode(error: unknown): string {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === "CONNECTOR_RECONNECT" || code === "CONNECTOR_NEEDS_CONNECTION" || (error instanceof GmailMailboxError && error.status === 401)) return "ACCESS";
    if (error instanceof GmailMailboxError) return error.rateLimited ? "RATE_LIMITED" : error.status ? `HTTP_${error.status}` : "ERROR";
    return "ERROR";
  }
  function googleAccessError(email: string, error: unknown): JobApplyMailboxError {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === "CONNECTOR_RECONNECT" || code === "CONNECTOR_NEEDS_CONNECTION" || (error instanceof GmailMailboxError && error.status === 401)) {
      return new JobApplyMailboxError(`Google access for ${email} is missing or expired. Allow Gmail & Calendar again in Job Copilot Setup → Google account.`);
    }
    return new JobApplyMailboxError(`Gmail could not be read: ${error instanceof Error ? error.message.slice(0, 200) : "unknown error"}`);
  }
  /** Reads one Google account's Gmail, turning connector and Gmail failures into Job Copilot errors. */
  async function readGmail<T>(owner: string, email: string, read: (reader: MailboxReader) => Promise<T>): Promise<T> {
    const google = options.google?.() ?? null;
    if (!google) throw new JobApplyMailboxError("Google access is unavailable on this server.");
    try {
      const reader = openGmailMailbox({ accessToken: await google.googleAccessToken(owner, email, "MAIL_READ"), fetchImpl: options.gmailFetch });
      return await jobGmailAccount.run(email, () => read(reader));
    } catch (error) {
      throw googleAccessError(email, error);
    }
  }

  /**
   * Reads every mailbox the copilot may use: the Gmail of each Google account that allowed reading mail (the
   * chosen account first) and the IMAP mailbox. Messages carry their account and come newest first; one
   * lapsed account does not hide the others, and only when none answers is its error raised.
   */
  async function readMailboxes<T extends MailboxMessageSummary>(owner: string, read: (reader: MailboxReader) => Promise<T[]>, limit: number): Promise<Array<T & { account: string }>> {
    const record = await profileRecord(owner);
    const gmail = (await googleMailAccounts(owner)).filter((account) => account.capabilities.includes("MAIL_READ")).map((account) => account.email)
      .sort((left, right) => Number(right === record.googleEmail) - Number(left === record.googleEmail));
    const imap = Boolean(record.mailbox && record.mailboxPasswordEncrypted);
    if (!gmail.length && !imap) await openMailbox(owner);
    const reads: Array<Promise<Array<T & { account: string }>>> = gmail.map(async (email) => (await readGmail(owner, email, read)).map((message) => ({ ...message, account: email })));
    if (imap) {
      reads.push((async () => {
        const reader = await openMailbox(owner);
        try {
          const user = jobApplyMailboxConfigSchema.parse(record.mailbox).user;
          return (await read(reader)).map((message) => ({ ...message, account: user }));
        } finally {
          await reader.close().catch(() => undefined);
        }
      })());
    }
    const settled = await Promise.allSettled(reads);
    const answered = settled.filter((result): result is PromiseFulfilledResult<Array<T & { account: string }>> => result.status === "fulfilled");
    if (!answered.length) throw (settled[0] as PromiseRejectedResult).reason;
    const seen = new Set<string>();
    return answered.flatMap((result) => result.value)
      .sort((left, right) => (right.receivedAt ?? "").localeCompare(left.receivedAt ?? ""))
      // The same message read through Gmail and through IMAP of the same address counts once.
      .filter((message) => { const key = `${message.from}\u0000${message.subject}\u0000${message.receivedAt}`; if (seen.has(key)) return false; seen.add(key); return true; })
      .slice(0, limit);
  }

  async function openMailbox(owner: string): Promise<MailboxReader> {
    const record = await profileRecord(owner);
    if (!record.mailbox || !record.mailboxPasswordEncrypted) {
      throw new JobApplyMailboxError(record.googleEmail
        ? `Allow Gmail access for ${record.googleEmail} in Job Copilot Setup → Google account, or connect a mailbox there.`
        : "Allow Gmail for a Google account in Job Copilot Setup → Google account, or connect a mailbox there.");
    }
    const config = jobApplyMailboxConfigSchema.parse(record.mailbox);
    let password: string;
    try {
      password = crypto.open(record.mailboxPasswordEncrypted, connectorSealContext("job-apply-mailbox", owner));
    } catch {
      throw new JobApplyMailboxError("The saved mailbox password cannot be read any more. Reconnect the mailbox.");
    }
    // Sealed before the connector key (v1): sealed again as v2 once read; without the key it stays as it is.
    if (record.mailboxPasswordEncrypted.startsWith("v1.")) {
      try { await repository.upsertProfile(owner, { mailboxPasswordEncrypted: crypto.seal(password, connectorSealContext("job-apply-mailbox", owner)) }); } catch { /* stays v1 */ }
    }
    try {
      return await options.mailboxes.open(config, password);
    } catch (error) {
      throw new JobApplyMailboxError(`Mailbox connection failed: ${error instanceof Error ? error.message.slice(0, 200) : "unknown error"}`);
    }
  }

  async function assertTransition(owner: string, id: string, next: JobApplicationStatus | undefined, patch: JobApplicationUpdate) {
    const current = await repository.getApplication(owner, id);
    if (!current) throw new SpaceNotFoundError(`Application ${id} was not found.`);
    if (next && !canTransitionJobApplication(current.status as JobApplicationStatus, next)) {
      throw new SpaceConflictError(`Application ${id} cannot move from ${current.status} to ${next}.`);
    }
    if (current.status === "VERIFIED" && next === "FAILED" && !patch.notes?.trim()) {
      throw new SpaceConflictError("VERIFIED to FAILED needs notes: why the application was not sent.");
    }
    const touchesProof = patch.evidenceArtifactIds !== undefined || patch.externalConfirmation !== undefined;
    if (next === "VERIFIED" || (!next && current.status === "VERIFIED" && touchesProof)) {
      const evidence = patch.evidenceArtifactIds ?? current.evidenceArtifactIds;
      const confirmation = patch.externalConfirmation === undefined ? current.externalConfirmation : patch.externalConfirmation;
      if (evidence.length === 0 && !confirmation) {
        throw new SpaceConflictError("VERIFIED needs evidence: a confirmation screenshot artifact or a confirmation reference.");
      }
    }
    // It may have been sent. Reads the stored row, so clearing the proof is its own recorded update, never part of the requeue.
    // Without proof a SUBMITTED row that failed may be queued again: appliedAt proves nothing, importCsv writes it on unsent rows too.
    if (current.status === "FAILED" && next === "QUEUED" && (current.externalConfirmation || current.evidenceArtifactIds.length > 0)) {
      throw new SpaceConflictError("FAILED to QUEUED is refused while the application holds a confirmation or evidence: it may already have been sent. Only when it is certain that it was not, clear both in a separate update first.");
    }
    return current;
  }

  return {
    /** The construction options, so a caller can derive a service with extra listeners. */
    options,
    async getProfile(owner: string): Promise<JobApplyProfile> {
      return profileOf(owner, await profileRecord(owner));
    },
    async updateProfile(owner: string, input: JobApplyProfileUpdate): Promise<JobApplyProfile> {
      const update = jobApplyProfileUpdateSchema.parse(input);
      const patch: Parameters<JobApplyRepository["upsertProfile"]>[1] = {};
      if (update.candidate) patch.candidate = update.candidate;
      if (update.qaBank) patch.qaBank = update.qaBank;
      if (update.cvArtifactId !== undefined) patch.cvArtifactId = update.cvArtifactId;
      if (update.coverLetterArtifactId !== undefined) patch.coverLetterArtifactId = update.coverLetterArtifactId;
      if (update.dailyTarget !== undefined) patch.dailyTarget = update.dailyTarget;
      return profileOf(owner, await repository.upsertProfile(owner, patch));
    },
    /** Extracts the CV text (PDF, DOCX, text) from an Agent Files artifact and remembers both. */
    async importCv(owner: string, artifactId: string): Promise<{ profile: JobApplyProfile; coverage: string; textPreview: string }> {
      let artifact: Artifact;
      try {
        artifact = await options.store.getArtifact(artifactId);
      } catch {
        throw new SpaceNotFoundError(`Artifact ${artifactId} was not found.`);
      }
      if (artifact.deletedAt) throw new SpaceNotFoundError(`Artifact ${artifactId} was deleted.`);
      const sourcePath = localArtifactFilePath({ artifactRoot: options.artifactRoot, artifact });
      const ownerDir = ownerDirOf(owner);
      await mkdir(join(ownerDir, "reads"), { recursive: true, mode: 0o750 });
      const filename = typeof artifact.metadata.originalFilename === "string" ? artifact.metadata.originalFilename : artifact.id;
      const result = await readAttachment(
        { artifactId: artifact.id, sourcePath, filename, mimeType: artifact.mimeType, byteSize: artifact.byteSize, sha256: artifact.sha256 },
        { outputDir: join(ownerDir, "reads"), cacheDir: join(options.jobApplyRoot, "read-cache"), maxChars: MAX_CV_TEXT, ...options.readerOptions }
      );
      if (result.coverage.status === "UNAVAILABLE" || !result.outputPath) {
        throw new SpaceConflictError(`The CV could not be read (${result.coverage.reason ?? "no text"}). Use a PDF, DOCX or text file.`);
      }
      const text = (await readFile(result.outputPath, "utf8")).slice(0, MAX_CV_TEXT);
      const record = await repository.upsertProfile(owner, { cvArtifactId: artifact.id, cvText: text });
      return { profile: await profileOf(owner, record), coverage: result.coverage.status, textPreview: text.slice(0, 1200) };
    },
    async cvText(owner: string): Promise<{ artifactId: string | null; path: string | null; text: string | null }> {
      const record = await profileRecord(owner);
      let path: string | null = null;
      if (record.cvArtifactId) {
        try {
          path = localArtifactFilePath({ artifactRoot: options.artifactRoot, artifact: await options.store.getArtifact(record.cvArtifactId) });
        } catch {
          path = null;
        }
      }
      return { artifactId: record.cvArtifactId, path, text: record.cvText };
    },
    /**
     * Operator rule 2026-10-17: every form that asks for a photo gets the photo of the CV. The CV's JPEG is copied
     * byte for byte into the copilot's own files (never Agent Files), and a pinned FACT tells the agent not to ask.
     */
    async savePhotoFromCv(owner: string): Promise<{ path: string; width: number; height: number; bytes: number; sha256: string }> {
      const record = await profileRecord(owner);
      if (!record.cvArtifactId) throw new SpaceConflictError("Import a CV first: the photo is taken from the CV.");
      const cvPath = await this.artifactPath(record.cvArtifactId);
      if (!cvPath) throw new SpaceNotFoundError("The CV file is not available.");
      const photo = extractCvPhoto(await readFile(cvPath));
      if (!photo) throw new SpaceConflictError("The CV has no embedded JPEG photo.");
      const dir = ownerDirOf(owner);
      await mkdir(dir, { recursive: true, mode: 0o750 });
      const sha256 = createHash("sha256").update(photo.bytes).digest("hex");
      const meta = { source: "CV", cvArtifactId: record.cvArtifactId, width: photo.width, height: photo.height, bytes: photo.bytes.length, sha256, savedAt: now() };
      for (const [name, content] of [[PHOTO_FILE, photo.bytes], [PHOTO_META_FILE, `${JSON.stringify(meta)}\n`]] as const) {
        const temporary = join(dir, `${name}.${randomUUID()}`);
        await writeFile(temporary, content, { mode: 0o640, flag: "wx" });
        await rename(temporary, join(dir, name));
      }
      await repository.upsertMemoryByKey({ ownerUserId: owner, kind: "FACT", key: "photo", text: PHOTO_RULE, site: null, company: null,
        tags: ["photo", "operator-rule"], source: "USER", confidence: 1, pinned: true });
      return { path: join(dir, PHOTO_FILE), width: photo.width, height: photo.height, bytes: photo.bytes.length, sha256 };
    },
    /** The saved CV photo for photo upload fields, or null. */
    async photo(owner: string): Promise<{ path: string; width: number; height: number } | null> {
      const dir = ownerDirOf(owner);
      try {
        const meta = JSON.parse(await readFile(join(dir, PHOTO_META_FILE), "utf8")) as { width: number; height: number };
        await stat(join(dir, PHOTO_FILE));
        return { path: join(dir, PHOTO_FILE), width: meta.width, height: meta.height };
      } catch {
        return null;
      }
    },
    /** What the copilot may upload into a page, a Vault-fenced one too (31/10): its own folder (photo) and the CV and cover letter. */
    async uploadableFiles(owner: string): Promise<{ dir: string; files: string[] }> {
      const record = await repository.getProfile(owner);
      const files = await Promise.all([record?.cvArtifactId, record?.coverLetterArtifactId].map((id) => id ? this.artifactPath(id) : null));
      return { dir: ownerDirOf(owner), files: files.filter((path): path is string => Boolean(path)) };
    },
    async artifactPath(artifactId: string): Promise<string | null> {
      try {
        return localArtifactFilePath({ artifactRoot: options.artifactRoot, artifact: await options.store.getArtifact(artifactId) });
      } catch {
        return null;
      }
    },
    async setMailbox(owner: string, input: JobApplyMailboxInput): Promise<JobApplyProfile> {
      const { password, ...config } = input;
      let reader: MailboxReader;
      try {
        reader = await options.mailboxes.open(config, password);
      } catch (error) {
        throw new JobApplyMailboxError(`Mailbox connection failed: ${error instanceof Error ? error.message.slice(0, 200) : "unknown error"}`);
      }
      await reader.close().catch(() => undefined);
      let sealed: string;
      try { sealed = crypto.seal(password, connectorSealContext("job-apply-mailbox", owner)); } catch (error) {
        throw new JobApplyMailboxError(error instanceof Error ? error.message : "The mailbox password could not be stored.");
      }
      const record = await repository.upsertProfile(owner, { mailbox: config, mailboxPasswordEncrypted: sealed, mailboxVerifiedAt: now() });
      return profileOf(owner, record);
    },
    async testMailbox(owner: string): Promise<{ ok: true; verifiedAt: string; recent: MailboxMessageSummary[] }> {
      const recent = await readMailboxes(owner, (reader) => reader.recent({ limit: 3 }), 3);
      const verifiedAt = now();
      await repository.upsertProfile(owner, { mailboxVerifiedAt: verifiedAt });
      return { ok: true, verifiedAt, recent };
    },
    async clearMailbox(owner: string): Promise<JobApplyProfile> {
      return profileOf(owner, await repository.upsertProfile(owner, { mailbox: null, mailboxPasswordEncrypted: null, mailboxVerifiedAt: null }));
    },
    /** The Google account the copilot works with (mail and calendar through the owner's Google connector); null forgets it. */
    async setGoogleAccount(owner: string, email: string | null): Promise<JobApplyProfile> {
      return profileOf(owner, await repository.upsertProfile(owner, { googleEmail: email ? email.trim().toLowerCase() : null }));
    },
    /**
     * Gmail and Calendar of the copilot's Google account: mail.search, mail.read, mail.draft, calendar.list and
     * calendar.create through the connector gateway. Mail is never sent and events invite nobody from here.
     */
    async googleTool(owner: string, toolId: "mail.search" | "mail.read" | "mail.draft" | "calendar.list" | "calendar.create", args: Record<string, unknown>): Promise<unknown> {
      const record = await profileRecord(owner);
      const google = options.google?.() ?? null;
      if (!google) throw new SpaceConflictError("Google access is unavailable on this server.");
      const capability: ConnectorCapability = toolId.startsWith("calendar.") ? "CALENDAR" : toolId === "mail.draft" ? "MAIL_COMPOSE" : "MAIL_READ";
      const what = capability === "CALENDAR" ? "calendar" : capability === "MAIL_COMPOSE" ? "drafting email" : "reading email";
      const allowed = (await googleMailAccounts(owner)).filter((account) => account.capabilities.includes(capability)).map((account) => account.email);
      const { account: named, ...rest } = args;
      const requested = typeof named === "string" && named.trim() ? named.trim().toLowerCase() : null;
      if (requested && !allowed.includes(requested)) {
        throw new SpaceConflictError(`${requested} has not allowed ${what} for Space. Allow Gmail & Calendar for it in Job Copilot Setup → Google account.`);
      }
      if (!allowed.length) {
        throw new SpaceConflictError(record.googleEmail
          ? `${record.googleEmail} has not allowed ${what} for Space. Allow Gmail & Calendar in Job Copilot Setup → Google account.`
          : `No Google account has allowed ${what} for Space. Allow Gmail & Calendar for one in Job Copilot Setup → Google account.`);
      }
      const call = async (email: string) => {
        const outcome = await google.tool(owner, toolId, { ...rest, account: email });
        if (outcome.status === "COMPLETED") return outcome.result as Record<string, unknown>;
        // The connector words a lapsed grant for Dots ("Reconnect it in the Tools view").
        throw new SpaceConflictError(outcome.code === "CONNECTOR_RECONNECT"
          ? `Google access for ${email} expired or was revoked. Allow Gmail & Calendar again in Job Copilot Setup → Google account.`
          : outcome.statusReason);
      };
      // A search without a named account spans every account that allowed reading mail.
      if (toolId === "mail.search" && !requested && allowed.length > 1) {
        const settled = await Promise.allSettled(allowed.map(async (email) => ({ email, result: await call(email) })));
        const answered = settled.flatMap((entry) => entry.status === "fulfilled" ? [entry.value] : []);
        if (!answered.length) throw (settled[0] as PromiseRejectedResult).reason;
        const limit = typeof rest.limit === "number" ? rest.limit : 10;
        const messages = answered.flatMap(({ email, result }) => ((result.messages as Array<Record<string, unknown>> | undefined) ?? []).map((message): Record<string, unknown> => ({ account: email, ...message })))
          .sort((left, right) => String(right.receivedAt ?? "").localeCompare(String(left.receivedAt ?? ""))).slice(0, limit);
        const failed = settled.flatMap((entry, index) => entry.status === "rejected" ? [{ account: allowed[index]!, reason: entry.reason instanceof Error ? entry.reason.message : String(entry.reason) }] : []);
        return { accounts: answered.map(({ email }) => email), untrusted: answered[0]!.result.untrusted, messages, ...(failed.length ? { failed } : {}) };
      }
      // Otherwise the named account, else the chosen one when it allowed this, else the first that did.
      return call(requested ?? (record.googleEmail && allowed.includes(record.googleEmail) ? record.googleEmail : allowed[0]!));
    },
    /**
     * Check with Gmail: every SUBMITTED row without evidence is looked up among the confirmation emails in the Gmail
     * of each Google account that allowed reading mail. A matching email (company named, sent within days of the
     * application) makes the row VERIFIED with that email as its confirmation; the others stay SUBMITTED and say so.
     * When an account could not be read in full (a rate limit that outlasted the retries, expired access), the result
     * names it in `accountErrors` and the rows without a match stay unchecked: never "no confirmation email found".
     */
    async checkWithMail(owner: string, context: JobApplyEventContext = {}): Promise<JobApplyMailCheckResult> {
      const google = options.google?.() ?? null;
      const accounts = (await googleMailAccounts(owner)).filter((account) => account.capabilities.includes("MAIL_READ")).map((account) => account.email);
      if (!google || !accounts.length) throw new JobApplyMailboxError("Allow Gmail for a Google account in Job Copilot Setup → Google account first.");
      const candidates = (await repository.listApplications(owner, { status: "SUBMITTED" }))
        .filter((row) => row.appliedAt && !row.externalConfirmation && row.evidenceArtifactIds.length === 0);
      if (!candidates.length) return { checked: 0, confirmed: 0, unconfirmed: 0, unchecked: 0, accounts, accountErrors: [] };
      const sentTimes = candidates.map((row) => Date.parse(row.appliedAt!));
      const gmailDay = (ms: number) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, "/");
      const query = `after:${gmailDay(Math.min(...sentTimes) - 2 * 86_400_000)} before:${gmailDay(Math.max(...sentTimes) + 8 * 86_400_000)} {${CONFIRMATION_SEARCH_TERMS}}`;
      // Each account has its own Gmail quota: the accounts are searched side by side, each search paced on its own.
      const searches = await Promise.allSettled(accounts.map(async (email) => {
        const accessToken = await google.googleAccessToken(owner, email, "MAIL_READ");
        return jobGmailAccount.run(email, () => searchGmail({ accessToken, query, max: 1000, fetchImpl: options.gmailFetch }));
      }));
      const accountErrors: JobApplyMailCheckResult["accountErrors"] = [];
      const searched: string[] = [];
      const found = searches.flatMap((search, index) => {
        const account = accounts[index]!;
        if (search.status === "rejected") {
          accountErrors.push({ account, code: mailCheckErrorCode(search.reason), count: 1 });
          return [];
        }
        if (search.value.failed > 0) accountErrors.push({ account, code: mailCheckErrorCode(search.value.failedError), count: search.value.failed });
        else searched.push(account);
        return search.value.hits.map((hit) => ({ ...hit, account }));
      });
      const hits = await readConfirmedCompanies(found.filter((hit) => candidates.some((row) => mayConfirm(row, hit))), options.read);
      for (const account of new Set(hits.filter((hit) => hit.company === undefined).map((hit) => hit.account)))
        accountErrors.push({ account, code: "NOT_READ", count: hits.filter((hit) => hit.company === undefined && hit.account === account).length });
      const checkedOn = now().slice(0, 10);
      let confirmed = 0;
      let unchecked = 0;
      for (const row of candidates) {
        const hit = matchConfirmationEmail(row, hits);
        // A row with no match is only "not confirmed" when every account was read in full.
        if (!hit && accountErrors.length) { unchecked += 1; continue; }
        // One current mail-check note: earlier results and the import's "not checked yet" give way to this one.
        const notes = (row.notes ?? "").split(" | ").filter(Boolean).map((segment) => segment.endsWith(NOT_CHECKED_YET) ? segment.slice(0, -NOT_CHECKED_YET.length) : segment)
          .filter((segment) => !segment.startsWith(JOB_APPLY_NO_CONFIRMATION_NOTE) && !segment.startsWith(CONFIRMATION_NOTE));
        if (hit) {
          confirmed += 1;
          const day = hit.receivedAt?.slice(0, 10) ?? checkedOn;
          await repository.updateApplication(owner, row.id, { status: "VERIFIED", externalConfirmation: `Gmail ${hit.account}: "${hit.subject}" ${day}`.slice(0, 500),
            notes: [...notes, `${CONFIRMATION_NOTE}${day}`].join(" | ").slice(0, 4000) });
        } else {
          await repository.updateApplication(owner, row.id, { notes: [...notes, `${JOB_APPLY_NO_CONFIRMATION_NOTE} (checked ${checkedOn})`].join(" | ").slice(0, 4000) });
        }
      }
      const checked = candidates.length - unchecked;
      const result: JobApplyMailCheckResult = { checked, confirmed, unconfirmed: checked - confirmed, unchecked, accounts: searched, accountErrors };
      const failures = accountErrors.map((error) => `${error.account} ${error.code}${error.count > 1 ? ` ×${error.count}` : ""}`).join(", ");
      await record(owner, { ...context, type: "NOTE", payload: result,
        message: `Checked ${checked} sent applications against Gmail (${searched.join(", ") || "no account read in full"}): ${confirmed} confirmed by email, ${result.unconfirmed} without a confirmation email.`
          + (unchecked ? ` ${unchecked} left unchecked because the check failed for ${failures}; check again later.` : "") });
      return result;
    },
    /**
     * Files the threads of messages under a Job Applications label (MAIL_ORGANIZE), every other one off: confirmations and rejections
     * leave the inbox unless `archive` is false; action-needed and NONE (labels taken off) mail leave it only with `archive: true`.
     * The copilot uses this for mail the rules missed.
     */
    /** The copilot records a deadline Space did not read from a test or interview mail (the thread's reminder task). */
    async setMailDeadline(owner: string, input: JobApplyMailDeadlineInput, context: JobApplyEventContext = {}): Promise<{ taskId: string; title: string }> {
      const task = await setInterviewDeadline(options.store, owner, input.threadId, input.dueAt);
      if (!task) throw new SpaceNotFoundError(`No test or interview task for Gmail thread ${input.threadId}; it appears after the next mail triage pass.`);
      await record(owner, { ...context, type: "NOTE", payload: { taskId: task.id, threadId: input.threadId, dueAt: input.dueAt }, message: `Deadline recorded: ${task.title}` });
      return { taskId: task.id, title: task.title };
    },
    async organizeMail(owner: string, input: JobApplyMailOrganizeInput, context: JobApplyEventContext = {}): Promise<{ account: string; category: JobApplyMailOrganizeInput["category"]; label: string | null; organized: number; archived: boolean }> {
      const google = options.google?.() ?? null;
      if (!google) throw new SpaceConflictError("Google access is unavailable on this server.");
      const profile = await profileRecord(owner);
      const allowed = (await googleMailAccounts(owner)).filter((account) => account.capabilities.includes("MAIL_ORGANIZE")).map((account) => account.email);
      const account = input.account ?? (profile.googleEmail && allowed.includes(profile.googleEmail) ? profile.googleEmail : allowed[0]);
      if (!account || !allowed.includes(account)) {
        throw new SpaceConflictError(`${input.account ?? profile.googleEmail ?? "No Google account"} has not allowed organizing mail for Space. Allow Gmail & Calendar again in Job Copilot Setup → Google account.`);
      }
      const category = input.category;
      const archive = input.archive ?? (category === "CONFIRMATION" || category === "REJECTION");
      try {
        const accessToken = await google.googleAccessToken(owner, account, "MAIL_ORGANIZE");
        await jobGmailAccount.run(account, async () => {
          const labels = await ensureJobApplyLabels({ accessToken, fetchImpl: options.gmailFetch });
          const threadIds = await gmailThreadIds({ accessToken, fetchImpl: options.gmailFetch, messageIds: input.messageIds });
          await fileGmailThreads({ accessToken, fetchImpl: options.gmailFetch, threadIds, labelId: category === "NONE" ? null : labels.ids[category], archive, jobLabelIds: labels.all });
        });
      } catch (error) {
        throw googleAccessError(account, error);
      }
      const label = category === "NONE" ? null : JOB_APPLY_MAIL_LABELS[category];
      const count = `${input.messageIds.length} email${input.messageIds.length === 1 ? "" : "s"}`;
      await record(owner, { ...context, type: "MAIL", payload: { category, count: input.messageIds.length, account, archived: archive },
        message: label ? `${archive ? "Archived" : "Labeled"} ${count} under ${label}` : archive ? `Archived ${count} without the ${JOB_APPLY_MAIL_ROOT_LABEL} labels` : `Removed the ${JOB_APPLY_MAIL_ROOT_LABEL} labels from ${count}` });
      return { account, category, label, organized: input.messageIds.length, archived: archive };
    },
    /**
     * One triage pass over the inbox of every Google account that allowed reading and organizing mail: recent
     * application mail is classified, filed under the Job Applications labels and, for receipts, stale codes and
     * rejections, archived. Action-needed mail (a test or an interview) stays in the inbox and becomes a MAIL event
     * that the rail and Telegram show; other application mail stays in the inbox with no label, unannounced.
     * A thread is filed as its newest mail says, under one label. Messages already under a Job Applications label (or
     * placed nowhere on an earlier pass) are skipped, so passes are idempotent. While the legacy Other label exists the
     * pass first repairs the mail filed before 3/11 (`cleanupJobMailLabels`).
     * Job-alert digests leave the inbox without a Job Applications label.
     */
    async triageMail(owner: string, context: JobApplyEventContext = {}): Promise<JobApplyMailTriageResult> {
      const google = options.google?.() ?? null;
      const accounts = (await googleMailAccounts(owner)).filter((account) => account.capabilities.includes("MAIL_READ") && account.capabilities.includes("MAIL_ORGANIZE")).map((account) => account.email);
      const result: JobApplyMailTriageResult = { accounts: [], scanned: 0, confirmations: 0, rejections: 0, actionNeeded: 0, other: 0, skipped: 0, digests: 0 };
      if (!google || !accounts.length) return result;
      // Recent tracker rows name the companies whose own recruiters may write (imported history included).
      const applications = (await repository.listApplications(owner, {})).filter((row) => row.status !== "QUEUED")
        .sort((left, right) => (right.appliedAt ?? right.updatedAt).localeCompare(left.appliedAt ?? left.updatedAt));
      // The newest row per company (the list is newest first and a Map keeps its last write; before 2026-10-27 the oldest won,
      // so Agoda's test task named an imported August row "Title not recorded").
      const companies = [...new Map([...applications].reverse().map((row) => [companyKey(row.company), row])).values()].filter((row) => companyKey(row.company).length >= 4);
      const paneId = context.paneId ?? (await repository.listEvents(owner, { limit: 50 })).find((event) => event.paneId)?.paneId ?? null;
      const nowMs = Date.parse(now());
      for (const email of accounts) await jobGmailAccount.run(email, async () => {
        try {
          const accessToken = await google.googleAccessToken(owner, email, "MAIL_ORGANIZE");
          let labels = await ensureJobApplyLabels({ accessToken, fetchImpl: options.gmailFetch });
          const cleanup = await cleanupJobMailLabels({ accessToken, fetchImpl: options.gmailFetch, account: email, labels, nowMs, classify: options.classify });
          if (cleanup) {
            await record(owner, { paneId, type: "MAIL", payload: { category: "CLEANUP", ...cleanup }, message: cleanupNote(cleanup) });
            labels = await ensureJobApplyLabels({ accessToken, fetchImpl: options.gmailFetch });
          }
          // Interview and Old Interview are ours too: a booked thread moved there lost Action needed and was announced again every pass (operator 4/12, ScaleWiser x12).
          const ours = new Set(labels.all);
          if (unplaced.size > 20_000) unplaced.clear();
          if (mailKinds.size > 20_000) mailKinds.clear();
          const unplacedKey = (messageId: string) => `${owner}\n${email}\n${messageId}`;
          const kindOf = async (message: { messageId: string; from: string; subject: string; listUnsubscribe?: boolean }, text: () => Promise<string>) => {
            const key = unplacedKey(message.messageId), kind = mailKinds.get(key) ?? await applicationMailKind({ ...message, text: await text() }, options.classify);
            if (kind) mailKinds.set(key, kind);
            return kind;
          };
          const list = (query: string | string[]) => listGmailTriageMessages({ accessToken, fetchImpl: options.gmailFetch, query, max: 300 });
          const [known, ...named] = triageQueries(companies.map((row) => row.company));
          const found = [...await list(known!), ...(await list(named)).filter((message) => isApplicationMail(message, companies))];
          const messages = [...new Map(found.map((message) => [message.messageId, message])).values()]
            .filter((message) => !message.labelIds.some((label) => ours.has(label)) && !unplaced.has(unplacedKey(message.messageId)) && !isDigestSender(message));
          const filed: Record<JobApplyMailCategory, string[]> = { CONFIRMATION: [], REJECTION: [], ACTION_NEEDED: [] };
          // The newest placed mail of each thread decides its one label.
          const threadFiling = new Map<string, { category: JobApplyMailCategory; at: string }>();
          const notices: Array<JobApplyEventInput & JobApplyEventContext & { type: JobApplyEventType }> = [];
          // Tests and interviews become reminder tasks per thread; a rejection or a "completed" receipt closes the thread's task.
          const threadMail: Array<{ threadId: string; messageId: string; ask: InterviewRequest | null }> = [];
          const passMails: PassMail[] = [];
          // shortcut: 100 read a pass (with up to 300 listed, about 400 Gmail calls, far under its per-user rate); a larger backlog clears over the next passes.
          for (const message of messages.slice(0, 100)) {
            const text = await gmailMessageText({ accessToken, fetchImpl: options.gmailFetch, messageId: message.messageId, max: 6000 }).catch(() => message.snippet);
            result.scanned += 1;
            const kind = await kindOf(message, async () => text);
            const category = kind && applicationMailCategory(message, kind, nowMs);
            if (!category) { result.skipped += 1; continue; }
            const application = matchApplicationCompany(message, companies);
            const sender = displaySender(message.from);
            passMails.push({ threadId: message.threadId, company: application?.company ?? null, sentAt: message.receivedAt, from: message.from, subject: message.subject, text });
            // No label marks an offer as seen, so its own event does (`unplaced` is empty after a restart).
            if (kind === "OFFER" && !(await repository.listEvents(owner, { types: ["MAIL"], since: message.receivedAt ?? undefined })).some((event) => event.payload.messageId === message.messageId)) {
              await record(owner, { paneId, applicationId: application?.id ?? null, type: "MAIL", message: `Job offer from ${sender}: ${message.subject || "(no subject)"}`,
                payload: { category: "OFFER", account: email, messageId: message.messageId, threadId: message.threadId, from: message.from, sender, subject: message.subject.slice(0, 300), receivedAt: message.receivedAt } });
            }
            if (category === "NONE") { result.other += 1; unplaced.add(unplacedKey(message.messageId)); continue; }
            filed[category].push(message.messageId);
            const at = message.receivedAt ?? "";
            if ((threadFiling.get(message.threadId)?.at ?? "") <= at) threadFiling.set(message.threadId, { category, at });
            if (category === "REJECTION" || kind === "TEST_DONE") threadMail.push({ threadId: message.threadId, messageId: message.messageId, ask: null });
            if (category === "ACTION_NEEDED") {
              threadMail.push({ threadId: message.threadId, messageId: message.messageId, ask: { account: email, threadId: message.threadId, subject: message.subject, from: message.from, text, sentAt: message.receivedAt, application } });
              notices.push({ paneId, applicationId: application?.id ?? null, type: "MAIL",
                message: `${JOB_ACTION_NEEDED}${message.subject || "(no subject)"} from ${sender}`,
                payload: { category, account: email, messageId: message.messageId, threadId: message.threadId, from: senderAddress(message.from), sender, subject: message.subject.slice(0, 300), receivedAt: message.receivedAt } });
            } else if (category === "REJECTION" && application) {
              notices.push({ paneId, applicationId: application.id, type: "MAIL",
                message: `${JOB_REJECTION_FROM}${sender}: ${message.subject || "(no subject)"}`,
                payload: { category, account: email, messageId: message.messageId, from: senderAddress(message.from), sender, subject: message.subject.slice(0, 300), receivedAt: message.receivedAt } });
            }
          }
          // Labels first: a message is announced only once it carries its label, so a failed pass never repeats a notice.
          for (const category of JOB_APPLY_MAIL_CATEGORIES) {
            await fileGmailThreads({ accessToken, fetchImpl: options.gmailFetch, threadIds: [...threadFiling].filter(([, entry]) => entry.category === category).map(([threadId]) => threadId),
              labelId: labels.ids[category], archive: category === "CONFIRMATION" || category === "REJECTION", jobLabelIds: labels.all });
          }
          // Oldest first (Gmail lists newest first), so a thread ends as its newest mail says. Task writes never cost a notice:
          // the labels are on, so a lost notice would not come back.
          for (const mail of threadMail.reverse()) {
            if (!mail.ask) { await closeInterviewTask(options.store, owner, mail.threadId).catch(() => null); continue; }
            const task = await recordInterviewTask(options.store, owner, mail.ask, { read: options.read, passMails }).catch(() => null);
            const booked = task && await bookInterview(options.store, owner, task, mail.ask, bookingRead, nowMs).catch(() => null);
            // The notice names the task, so Nous reads "deadline not stated", what was searched, and goes to find it.
            const notice = notices.find((item) => item.payload?.messageId === mail.messageId && item.payload?.category === "ACTION_NEEDED");
            const searched = `this mail${mail.ask.application ? ` and ${mail.ask.application.company}'s other mail within the hour` : ""}`;
            if (notice && task) notice.message = `${notice.message}${JOB_NOTICE_TASK}${task.title}${taskDeadline(task) ? "" : ` (no date, time or "within/valid for N hours/days" in ${searched}: find the deadline in the thread and record it)`}${booked ? ` (already in Appointments, ${booked.id}: no card for the operator)` : ""}`;
          }
          for (const notice of notices) await record(owner, notice);
          const digests: string[] = [];
          for (const message of await listGmailTriageMessages({ accessToken, fetchImpl: options.gmailFetch, query: digestQuery(), max: 50 })) {
            const text = () => gmailMessageText({ accessToken, fetchImpl: options.gmailFetch, messageId: message.messageId, max: 6000 }).catch(() => message.snippet);
            if (await isJobDigest(message, () => kindOf(message, text))) digests.push(message.messageId);
          }
          await unlabelGmailMessages({ accessToken, fetchImpl: options.gmailFetch, messageIds: digests, labelIds: ["INBOX", ...labels.all] });
          result.digests += digests.length;
          // Backfill: mail filed as Action needed earlier (or by the copilot) whose thread has no task yet, or no appointment for its time; the next pass retries a failure.
          await (async () => {
            const filedEarlier = (await listGmailTriageMessages({ accessToken, fetchImpl: options.gmailFetch, query: "newer_than:60d", labelId: labels.ids.ACTION_NEEDED, max: 25 }))
              .filter((message) => message.labelIds.includes(labels.ids.ACTION_NEEDED));
            const threads = new Set(threadMail.map((mail) => mail.threadId));
            for (const message of filedEarlier) {
              if (threads.has(message.threadId)) continue;
              threads.add(message.threadId);
              const known = await findThreadTask(options.store, owner, message.threadId);
              if (known && !await lacksAppointment(options.store, owner, known, email, message.threadId, nowMs)) continue;
              const text = await gmailMessageText({ accessToken, fetchImpl: options.gmailFetch, messageId: message.messageId, max: 6000 }).catch(() => message.snippet);
              // A job alert filed as Action needed before 2026-10-28 (no task) loses the label (it stays in the inbox) and gets no task; Φ3 (15): the classifier's kind says so.
              if (!known && await applicationMailKind({ ...message, text }, options.classify) === "JOB_ALERT") {
                await fileGmailThreads({ accessToken, fetchImpl: options.gmailFetch, threadIds: [message.threadId], labelId: null, archive: false, jobLabelIds: labels.all });
                continue;
              }
              const mail = { account: email, threadId: message.threadId, subject: message.subject, from: message.from, text, sentAt: message.receivedAt, application: matchApplicationCompany(message, companies) };
              const task = known ?? await recordInterviewTask(options.store, owner, mail, { read: options.read });
              await bookInterview(options.store, owner, task, mail, bookingRead, nowMs).catch(() => null);
            }
          })().catch(() => undefined);
          // Interview stages (operator 27/11): Action needed keeps only a step we owe; a booked interview goes under Interview, a finished one or a closed process under Old Interview.
          await (async () => {
            const asked = await gmailLabelThreads({ accessToken, fetchImpl: options.gmailFetch, labelId: labels.ids.ACTION_NEEDED });
            const booked = await gmailLabelThreads({ accessToken, fetchImpl: options.gmailFetch, labelId: labels.interview });
            const tasks = await threadTasks(owner);
            const appointments = await appointmentsFor(options.store)?.repository.list(owner, new Date(0).toISOString()) ?? [];
            const taskOf = (threadId: string) => tasks.find((task) => taskThread(task)?.threadId === threadId) ?? null;
            const threadOf = (ref: string) => {
              const gmail = /^gmail:([^:\s]+):(\S+)$/.exec(ref);
              const task = gmail ? null : tasks.find((item) => ref === item.id || ref === `task:${item.id}`);
              const line = task ? taskThread(task) : null;
              return gmail ? (gmail[1] === email ? gmail[2]! : null) : line?.account === email ? line.threadId : null;
            };
            // A booked interview whose thread a later receipt filed elsewhere comes back under Interview.
            const ahead = appointments.filter((item) => item.kind === "INTERVIEW" && item.status === "UPCOMING" && appointmentEndsAhead(item, nowMs))
              .map((item) => threadOf((item.sourceRef ?? "").split("#")[0]!)).filter((threadId): threadId is string => Boolean(threadId));
            const moves = { INTERVIEW: [] as string[], OLD_INTERVIEW: [] as string[] };
            for (const threadId of new Set([...asked, ...booked, ...ahead])) {
              const filedAs = booked.includes(threadId) ? "INTERVIEW" : asked.includes(threadId) ? "ACTION_NEEDED" : null;
              const task = taskOf(threadId);
              const own = threadAppointments(appointments, email, threadId, task);
              const newestAt = task || own.length ? null : await gmailThreadNewestAt({ accessToken, fetchImpl: options.gmailFetch, threadId }).catch(() => null);
              const stage = interviewStage({ task, appointments: own, newestAt, nowMs, filed: filedAs ?? undefined });
              if (stage === "OLD_INTERVIEW" && filedAs) moves.OLD_INTERVIEW.push(threadId);
              if (stage === "INTERVIEW" && filedAs !== "INTERVIEW") moves.INTERVIEW.push(threadId);
            }
            await fileGmailThreads({ accessToken, fetchImpl: options.gmailFetch, threadIds: moves.INTERVIEW, labelId: labels.interview, archive: false, jobLabelIds: labels.all });
            await fileGmailThreads({ accessToken, fetchImpl: options.gmailFetch, threadIds: moves.OLD_INTERVIEW, labelId: labels.oldInterview, archive: true, jobLabelIds: labels.all });
            if (moves.INTERVIEW.length || moves.OLD_INTERVIEW.length) await record(owner, { paneId, type: "MAIL", payload: { category: "INTERVIEW_STAGES", account: email,
              interview: moves.INTERVIEW, oldInterview: moves.OLD_INTERVIEW },
              message: `Filed ${moves.INTERVIEW.length} thread${moves.INTERVIEW.length === 1 ? "" : "s"} under ${JOB_APPLY_INTERVIEW_LABEL} and ${moves.OLD_INTERVIEW.length} under ${JOB_APPLY_OLD_INTERVIEW_LABEL} from ${email}` });
          })().catch(() => undefined);
          result.confirmations += filed.CONFIRMATION.length;
          result.rejections += filed.REJECTION.length;
          result.actionNeeded += filed.ACTION_NEEDED.length;
          result.accounts.push(email);
          const archived = filed.CONFIRMATION.length + filed.REJECTION.length + digests.length;
          if (archived) {
            const parts = [filed.CONFIRMATION.length ? `${filed.CONFIRMATION.length} confirmation${filed.CONFIRMATION.length === 1 ? "" : "s"}` : "",
              filed.REJECTION.length ? `${filed.REJECTION.length} rejection${filed.REJECTION.length === 1 ? "" : "s"}` : "",
              digests.length ? `${digests.length} job alert${digests.length === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ");
            await record(owner, { paneId, type: "MAIL", payload: { category: "ARCHIVED", account: email, confirmations: filed.CONFIRMATION.length, rejections: filed.REJECTION.length, digests: digests.length },
              message: `Archived ${parts} from ${email}${filed.CONFIRMATION.length + filed.REJECTION.length ? ` under ${JOB_APPLY_MAIL_ROOT_LABEL}` : ""}` });
          }
        } catch (error) {
          // One lapsed account does not stop the others; the next pass tries again.
          if (accounts.length === 1) throw googleAccessError(email, error);
        }
      });
      return result;
    },
    /** The periodic pass: every owner whose Job Copilot works with a Google account. Errors stay per owner. */
    /** New mail reached the owner's Mail Copilot pane: one triage pass, when Job Copilot has a Google account of theirs. */
    async triageNewMail(owner: string): Promise<void> {
      if (!(await repository.listGoogleProfileOwners()).includes(owner)) return;
      try {
        await this.triageMail(owner);
      } finally {
        // The daily test and interview reminder rides on the first new mail after its hour, whatever the owner's Gmail answered.
        const notifications = options.notifications?.() ?? null;
        if (notifications) await remindInterviews({ store: options.store, notifications, sent: remindersSent }, owner, new Date(now()));
      }
    },
    /** Polls the mailbox for a code until `timeoutMs`; the agent only ever receives the code. */
    async waitForCode(owner: string, input: { fromContains?: string | null; subjectContains?: string | null; pattern: string; since?: string | null; timeoutMs: number; pollMs?: number }) {
      let regex: RegExp;
      try {
        regex = new RegExp(input.pattern, "i");
      } catch {
        throw new SpaceConflictError("pattern must be a valid regular expression.");
      }
      const deadline = Date.now() + Math.min(input.timeoutMs, 180_000);
      const pollMs = Math.max(2_000, input.pollMs ?? 8_000);
      for (;;) {
        const messages = await readMailboxes(owner, (reader) => reader.texts({ fromContains: input.fromContains, subjectContains: input.subjectContains, since: input.since, limit: 10 }), 30);
        for (const message of messages) {
          const code = extractCode(message.text, regex);
          if (code) return { code, from: message.from, subject: message.subject, receivedAt: message.receivedAt, account: message.account };
        }
        if (Date.now() >= deadline) return null;
        await new Promise((resolve) => setTimeout(resolve, Math.min(pollMs, Math.max(0, deadline - Date.now()))));
      }
    },
    async findLink(owner: string, input: { fromContains?: string | null; subjectContains?: string | null; urlContains?: string | null; since?: string | null; timeoutMs: number; pollMs?: number }) {
      const deadline = Date.now() + Math.min(input.timeoutMs, 180_000);
      const pollMs = Math.max(2_000, input.pollMs ?? 8_000);
      for (;;) {
        const messages = await readMailboxes(owner, (reader) => reader.texts({ fromContains: input.fromContains, subjectContains: input.subjectContains, since: input.since, limit: 10 }), 30);
        for (const message of messages) {
          const [link] = extractLinksFromText(message.text, input.urlContains);
          if (link) return { link, from: message.from, subject: message.subject, receivedAt: message.receivedAt, account: message.account };
        }
        if (Date.now() >= deadline) return null;
        await new Promise((resolve) => setTimeout(resolve, Math.min(pollMs, Math.max(0, deadline - Date.now()))));
      }
    },
    async recentMail(owner: string, input: { fromContains?: string | null; subjectContains?: string | null; since?: string | null; limit: number }) {
      const limit = Math.min(input.limit, 20);
      return readMailboxes(owner, (reader) => reader.recent({ ...input, limit }), limit);
    },
    async listApplications(owner: string, filter: { status?: JobApplicationStatus; limit?: number; since?: string }): Promise<JobApplication[]> {
      return (await repository.listApplications(owner, filter)).map(toApplication);
    },
    /** The tracker for a poll that names the version it holds: null while nothing changed (stable 14/11: the open pane read 5,133 applications every 8 s, 188 ms each). */
    async applicationsUnless(owner: string, filter: { status?: JobApplicationStatus; limit?: number }, unless?: string, since?: string) {
      // The version first: a write between the two reads leaves the caller an older version, so its next poll reads again.
      const version = await repository.applicationsVersion(owner);
      if (version === unless) return { applications: null, version };
      if (!since) return { applications: await this.listApplications(owner, filter), version };
      // shortcut: a write that commits over 60 s after its updated_at is missed until the pane reloads, add a change cursor if one ever does.
      const applications = await this.listApplications(owner, { ...filter, since: new Date(Date.parse(since) - 60_000).toISOString() });
      return { applications, version, total: Number(version.split(":")[0]) };
    },
    /** The Nous "Job applications" page (operator 3/11 22:33 BKK): every application, its company's mails and test/interview records, read now. */
    async report(owner: string): Promise<NousJobReport> {
      const [applications, events, settings] = await Promise.all([repository.listApplications(owner, {}), repository.listEvents(owner, { types: ["MAIL"] }),
        options.store.getUserSettings(owner)]);
      const tasks = await threadTasks(owner);
      const appointments = await appointmentsFor(options.store)?.repository.list(owner, new Date(0).toISOString()) ?? [];
      return buildJobReport({ applications, events, tasks, appointments, timeZone: ownerWorkingTimeZone(settings), now: new Date(now()) });
    },
    /**
     * "Reset and start over": counting starts again now. Nothing is deleted: open runs stop, queued and in-progress
     * postings close as FAILED with a note (they can be queued again), and earlier applications become archived history
     * that still guards against applying twice. The compare-and-set comes first, so a repeated click changes nothing.
     */
    async resetCampaign(owner: string, input: { expectedCampaignStartedAt: string | null }, context: JobApplyEventContext = {}): Promise<JobApplyResetResult> {
      const campaignStartedAt = await repository.resetCampaign(owner, input.expectedCampaignStartedAt);
      if (!campaignStartedAt) throw new SpaceConflictError("Job Copilot was already reset meanwhile; reload it and check before resetting again.");
      let runsStopped = 0;
      for (const run of await repository.listActiveRuns(owner)) {
        await repository.updateRun(owner, run.id, { status: "STOPPED", stoppedAt: now(), lastActivityAt: now(), currentApplicationId: null });
        await record(owner, { paneId: run.paneId, runId: run.id, type: "RUN_STOPPED", message: `Run stopped by reset: ${summarizeCounters(run.counters)}`, payload: { counters: run.counters, reset: true } });
        runsStopped += 1;
      }
      const closedNote = `Closed by reset on ${campaignStartedAt.slice(0, 10)}`;
      let closed = 0;
      for (const status of ["NEEDS_USER", "FILLING", "QUEUED"] as const) {
        for (const row of await repository.listApplications(owner, { status })) {
          await this.updateApplication(owner, row.id, { status: "FAILED", notes: (row.notes ? `${row.notes} | ${closedNote}` : closedNote).slice(0, 4000) }, context);
          closed += 1;
        }
      }
      await record(owner, { ...context, type: "NOTE", message: `Started over: counting from ${campaignStartedAt.slice(0, 10)}; ${closed} open posting${closed === 1 ? "" : "s"} closed, ${runsStopped} run${runsStopped === 1 ? "" : "s"} stopped. Nothing was deleted.`,
        payload: { campaignStartedAt, closed, runsStopped } });
      return { campaignStartedAt, closed, runsStopped };
    },
    /** Totals since the first day, per-day history in the operator's zone, and the earlier history kept apart. */
    async stats(owner: string, tz: string): Promise<JobApplyStats> {
      const profile = await repository.getProfile(owner);
      const campaignStartedAt = profile?.campaignStartedAt ?? null;
      const dailyTarget = profile?.dailyTarget ?? 0;
      let rows: Awaited<ReturnType<JobApplyRepository["applicationStats"]>>;
      try {
        rows = await repository.applicationStats(owner, { tz, since: campaignStartedAt, importedUrlPrefix: JOB_APPLY_IMPORTED_URL_PREFIX });
      } catch (error) {
        // Postgres names its zones after the same tz database, but a version skew can reject a zone Intl accepts.
        if ((error as { code?: string }).code === "22023") throw new SpaceConflictError(`The time zone ${tz} is not known to the database.`);
        throw error;
      }
      const dayOf = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
      const totals = { applied: 0, verified: 0, failed: 0, needsUser: 0 };
      const days = new Map<string, { day: string; applied: number; verified: number; failed: number; missed?: JobApplyTargetMiss[] }>();
      const earlier = { imported: { sent: 0, failed: 0 }, archived: { sent: 0, failed: 0 } };
      for (const row of rows) {
        const sent = row.status === "SUBMITTED" || row.status === "VERIFIED";
        if (row.scope !== "CURRENT") {
          const bucket = row.scope === "IMPORTED" ? earlier.imported : earlier.archived;
          if (sent) bucket.sent += row.count;
          if (row.status === "FAILED") bucket.failed += row.count;
          continue;
        }
        if (row.status === "NEEDS_USER") totals.needsUser += row.count;
        if (!sent && row.status !== "FAILED") continue;
        const day = days.get(row.day) ?? { day: row.day, applied: 0, verified: 0, failed: 0 };
        days.set(row.day, day);
        for (const target of [day, totals]) {
          if (sent) target.applied += row.count;
          if (row.status === "VERIFIED") target.verified += row.count;
          if (row.status === "FAILED") target.failed += row.count;
        }
      }
      const firstDay = campaignStartedAt ? dayOf.format(new Date(campaignStartedAt)) : [...days.keys()].sort()[0] ?? null;
      // A day behind the target names why (recorded in the owner's zone); a day with none sent still shows its reasons.
      for (const [day, codes] of Object.entries(dailyTarget ? profile?.targetMisses ?? {} : {})) {
        if (firstDay && day < firstDay) continue;
        const entry = days.get(day) ?? { day, applied: 0, verified: 0, failed: 0 };
        if (entry.applied < dailyTarget && codes.length) days.set(day, { ...entry, missed: codes as JobApplyTargetMiss[] });
      }
      const history = [...days.values()].sort((left, right) => right.day.localeCompare(left.day));
      const today = days.get(dayOf.format(new Date(now())));
      return {
        campaignStartedAt,
        firstDay,
        today: { applied: today?.applied ?? 0, verified: today?.verified ?? 0, failed: today?.failed ?? 0 },
        totals,
        days: history,
        target: dailyTarget,
        earlier
      };
    },
    /** Today in the owner's working zone (Settings → Date & time) against the daily target: `due` is the target's share of the day gone. */
    async targetPace(owner: string): Promise<{ target: number; applied: number; due: number }> {
      const target = (await repository.getProfile(owner))?.dailyTarget ?? 0;
      if (!target) return { target, applied: 0, due: 0 };
      const tz = ownerWorkingTimeZone(await options.store.getUserSettings(owner));
      const at = new Date(now());
      return { target, applied: (await this.stats(owner, tz)).today.applied, due: Math.ceil(target * dayElapsed(tz, at)) };
    },
    /** Why today falls behind the daily target, once per reason a day; nothing without a target. */
    async noteTargetMiss(owner: string, code: JobApplyTargetMiss): Promise<void> {
      if (!(await repository.getProfile(owner))?.dailyTarget) return;
      await repository.addTargetMiss(owner, dayIn(ownerWorkingTimeZone(await options.store.getUserSettings(owner)), new Date(now())), code);
    },
    async getApplication(owner: string, id: string): Promise<JobApplication> {
      const record = await repository.getApplication(owner, id);
      if (!record) throw new SpaceNotFoundError(`Application ${id} was not found.`);
      return toApplication(record);
    },
    /** Same URL twice is the same application: the existing row is returned instead of a duplicate. */
    async createApplication(owner: string, raw: JobApplicationCreate, context: JobApplyEventContext = {}): Promise<{ application: JobApplication; created: boolean }> {
      const input = jobApplicationCreateSchema.parse(raw);
      const existing = await repository.getApplicationByUrl(owner, input.url);
      if (existing) return { application: toApplication(existing), created: false };
      const created = await repository.createApplication({ ownerUserId: owner, paneId: input.paneId ?? null, company: input.company, role: input.role,
        ats: input.ats, url: input.url, status: input.status, notes: input.notes ?? null,
        queuePosition: input.status === "QUEUED" ? await repository.nextQueuePosition(owner) : null });
      if (input.status === "QUEUED") {
        await record(owner, { ...context, paneId: context.paneId ?? input.paneId ?? null, applicationId: created.id, type: "NOTE", message: `Queued ${created.company} · ${created.role}`, payload: { url: created.url, ats: created.ats } });
      }
      return { application: toApplication(created), created: true };
    },
    async updateApplication(owner: string, id: string, raw: JobApplicationUpdate, context: JobApplyEventContext = {}): Promise<JobApplication> {
      const update = jobApplicationUpdateSchema.parse(raw);
      const current = await assertTransition(owner, id, update.status, update);
      if (update.status === "SUBMITTED" && current.status !== "SUBMITTED" && await repository.countFields(owner, id) === 0) {
        throw new SpaceConflictError("SUBMITTED needs the form snapshot: record the filled fields of the final step with space_job_fields_record first.");
      }
      if (update.notBefore && (update.status ?? current.status) !== "QUEUED") {
        throw new SpaceConflictError("notBefore defers a queued posting: send it with status QUEUED.");
      }
      const patch: Parameters<JobApplyRepository["updateApplication"]>[2] = { ...update };
      // A deferral belongs to the queue: taking, sending or failing the posting clears it.
      if (update.status && update.status !== "QUEUED" && current.notBefore) patch.notBefore = null;
      // Stamped when the posting is sent, not again when the send is verified later (the day it counts for).
      if (update.status && APPLIED_STATUSES.includes(update.status) && !APPLIED_STATUSES.includes(current.status as JobApplicationStatus)
        && update.appliedAt === undefined) patch.appliedAt = now();
      if (update.status && update.status !== "QUEUED" && current.queuePosition !== null) patch.queuePosition = null;
      if (update.status === "QUEUED" && current.status !== "QUEUED") patch.queuePosition = await repository.nextQueuePosition(owner);
      if (update.status && update.status !== "NEEDS_USER" && update.notes === undefined) {
        const earlier = await notesBeforeParking(owner, current);
        if (earlier !== undefined) patch.notes = earlier;
      }
      const updated = await repository.updateApplication(owner, id, patch);
      if (!updated) throw new SpaceNotFoundError(`Application ${id} was not found.`);
      // The old proof of a possible send stays in the history.
      if ((current.externalConfirmation && updated.externalConfirmation !== current.externalConfirmation)
        || current.evidenceArtifactIds.some((artifactId) => !updated.evidenceArtifactIds.includes(artifactId))) {
        await record(owner, { ...context, paneId: context.paneId ?? updated.paneId ?? null, applicationId: id, type: "NOTE", message: `Changed the confirmation or evidence of ${updated.company} · ${updated.role}`,
          payload: { externalConfirmation: current.externalConfirmation, evidenceArtifactIds: current.evidenceArtifactIds } });
      }
      const changed = update.status && update.status !== current.status ? update.status : null;
      const eventType = changed ? STATUS_EVENT[changed] : null;
      if (changed && eventType) {
        const label = `${updated.company} · ${updated.role}`;
        const message = changed === "FILLING" ? `Filling ${label}`
          : changed === "NEEDS_USER" ? `Needs you: ${update.notes ?? updated.notes ?? label}`
          : changed === "SUBMITTED" ? `Submitted ${label}`
          : changed === "VERIFIED" ? `Verified ${label}${updated.externalConfirmation ? ` (${updated.externalConfirmation})` : ""}`
          : changed === "FAILED" ? `Failed ${label}: ${update.notes ?? updated.notes ?? "no reason recorded"}`
          : updated.notBefore ? `Deferred ${label} until ${updated.notBefore.slice(0, 10)}${updated.notes ? `: ${updated.notes}` : ""}`
          : `Re-queued ${label}`;
        await record(owner, { ...context, paneId: context.paneId ?? updated.paneId ?? null, applicationId: updated.id, type: eventType, message,
          payload: { status: changed, from: current.status }, artifactId: changed === "VERIFIED" ? updated.evidenceArtifactIds[0] ?? null : null });
      }
      return toApplication(updated);
    },
    /** Daily cap and spacing for one site from the pane settings and the tracker; with a company, its employer-limit hold too. */
    async pacing(owner: string, site: JobApplySite, metadata: JobApplyPaneMetadata | null | undefined, company?: string | null) {
      const settings = resolveJobApplyPaneMetadata(metadata).settings;
      const dayStart = new Date(now());
      dayStart.setUTCHours(0, 0, 0, 0);
      const todayCount = await repository.countApplications(owner, site, APPLIED_STATUSES, dayStart.toISOString());
      const latest = await repository.latestApplicationAt(owner, site, APPLIED_STATUSES);
      const cap = settings.dailyCaps[site];
      const spacingUntil = latest ? new Date(new Date(latest).getTime() + settings.minDelayMs).toISOString() : null;
      const companyHoldUntil = company ? jobApplicationQueueHolds((await repository.listQueue(owner, null)).map(toApplication), now()).holds.get(company.trim().toLowerCase()) ?? null : null;
      const allowed = !settings.paused && todayCount < cap && (!spacingUntil || spacingUntil <= now()) && !companyHoldUntil;
      return { site, allowed, paused: settings.paused, todayCount, dailyCap: cap,
        nextAllowedAt: settings.paused ? null : todayCount >= cap ? "tomorrow" : companyHoldUntil ?? (spacingUntil && spacingUntil > now() ? spacingUntil : null),
        ...(companyHoldUntil ? { companyHoldUntil, reason: `company limit until ${companyHoldUntil.slice(0, 10)}` } : {}),
        minDelayMs: settings.minDelayMs, maxDelayMs: settings.maxDelayMs, submitMode: settings.submitMode };
    },
    // ---- queue ------------------------------------------------------------
    async listQueue(owner: string, paneId: string | null): Promise<JobApplication[]> {
      return (await repository.listQueue(owner, paneId)).map(toApplication);
    },
    /** Pasted posting URLs become QUEUED rows; unknown or duplicate URLs are reported, never silently dropped. */
    async addToQueue(owner: string, paneId: string | null, urls: string[], context: JobApplyEventContext = {}) {
      const queued: JobApplication[] = [];
      let existing = 0;
      const rejected: string[] = [];
      for (const raw of urls) {
        const posting = jobPostingFromUrl(raw);
        if (!posting) { rejected.push(raw.slice(0, 200)); continue; }
        const result = await this.createApplication(owner, { ...posting, paneId, status: "QUEUED" }, context);
        if (result.created) queued.push(result.application); else existing += 1;
      }
      return { queued, existing, rejected };
    },
    async reorderQueue(owner: string, applicationIds: string[]): Promise<JobApplication[]> {
      await repository.setQueueOrder(owner, applicationIds);
      return (await repository.listQueue(owner, null)).map(toApplication);
    },
    async removeFromQueue(owner: string, id: string): Promise<void> {
      const existing = await repository.getApplication(owner, id);
      if (!existing) throw new SpaceNotFoundError(`Application ${id} was not found.`);
      if (existing.status !== "QUEUED") throw new SpaceConflictError("Only queued applications can be removed; others are history.");
      await repository.deleteQueuedApplication(owner, id);
    },

    // ---- memory -----------------------------------------------------------
    async listMemory(owner: string, raw: JobApplyMemoryQuery): Promise<JobApplyMemory[]> {
      await ensureQaBankMigrated(owner);
      const query = jobApplyMemoryQuerySchema.parse(raw);
      return (await repository.listMemory(owner, { query: query.query ?? null, site: query.site ?? null, company: query.company ?? null,
        kinds: query.kinds, keys: query.keys?.map(normalizeJobApplyKey).filter(Boolean), pinnedOnly: query.pinnedOnly, limit: query.limit })).map(toMemory);
    },
    /** A recall that asks for something counts as a use (ranks higher, shows "used" in the rail); listing everything does not. */
    async recallMemory(owner: string, raw: JobApplyMemoryQuery): Promise<JobApplyMemory[]> {
      const memories = await this.listMemory(owner, raw);
      if (raw.query || raw.keys?.length) await repository.touchMemory(owner, memories.map((memory) => memory.id), now());
      return memories;
    },
    async memoryCount(owner: string): Promise<number> {
      await ensureQaBankMigrated(owner);
      return repository.countMemory(owner);
    },
    /** Keyed memories (answers) refresh the existing row for the same key and scope; free facts are new rows. */
    async rememberMemory(owner: string, raw: JobApplyMemoryCreate): Promise<JobApplyMemory> {
      await ensureQaBankMigrated(owner);
      const input = jobApplyMemoryCreateSchema.parse(raw);
      const base = { ownerUserId: owner, kind: input.kind, text: input.text, site: input.site ?? null, company: input.company ?? null, tags: input.tags ?? [],
        source: input.source ?? "AGENT", confidence: input.confidence ?? (input.source === "USER" || input.source === "PROFILE" ? 0.95 : 0.8), pinned: input.pinned ?? false };
      const key = input.key ? normalizeJobApplyKey(input.key) : input.kind === "ANSWER" ? null : null;
      if (input.kind === "ANSWER" && !key) throw new SpaceConflictError("ANSWER memories need the question as key.");
      return toMemory(key ? await repository.upsertMemoryByKey({ ...base, key }) : await repository.createMemory({ ...base, key: null }));
    },
    async updateMemory(owner: string, id: string, raw: JobApplyMemoryUpdate): Promise<JobApplyMemory> {
      const patch = jobApplyMemoryUpdateSchema.parse(raw);
      const updated = await repository.updateMemory(owner, id, { ...patch, ...(patch.key !== undefined ? { key: patch.key ? normalizeJobApplyKey(patch.key) : null } : {}) });
      if (!updated) throw new SpaceNotFoundError(`Memory ${id} was not found.`);
      return toMemory(updated);
    },
    async forgetMemory(owner: string, id: string): Promise<void> {
      if (!await repository.deleteMemory(owner, id)) throw new SpaceNotFoundError(`Memory ${id} was not found.`);
    },
    /**
     * Answer-bank lookup for one form question: full-text search finds candidates, and only a candidate about the same
     * question (matchAnswerMemory) answers it. The top search hit alone is never an answer: it once answered
     * "German proficiency" with the saved answer to "pronouns".
     */
    async answerFor(owner: string, question: string, scope: { site?: JobApplySite | null; company?: string | null } = {}): Promise<JobApplyMemory | null> {
      const key = normalizeJobApplyKey(question);
      if (!key) return null;
      // The normalized key (300 characters) is the search text too: a question may be longer than the recall query allows.
      const candidates = await this.listMemory(owner, { kinds: ["ANSWER"], keys: [key], query: key, site: scope.site ?? undefined, company: scope.company ?? undefined });
      const match = matchAnswerMemory(candidates, question);
      if (match) await repository.touchMemory(owner, [match.id], now());
      return match;
    },

    // ---- fields -----------------------------------------------------------
    async listFields(owner: string, applicationId: string): Promise<JobApplicationField[]> {
      return (await repository.listFields(owner, applicationId)).map(toField);
    },
    /** Idempotent per step+label. Non-personal answers also refresh the answer bank for the next form. */
    async recordFields(owner: string, applicationId: string, fields: JobApplicationFieldInput[], context: JobApplyEventContext = {}): Promise<JobApplicationField[]> {
      const application = await repository.getApplication(owner, applicationId);
      if (!application) throw new SpaceNotFoundError(`Application ${applicationId} was not found.`);
      const filledAt = now();
      const records = await repository.upsertFields(owner, applicationId, fields.map((field) => ({
        stepIndex: field.stepIndex, stepTitle: field.stepTitle ?? null, label: field.label, fieldType: field.fieldType, refHint: field.refHint ?? null,
        value: field.fieldType === "file" ? (field.value ?? null)?.split("/").pop() ?? null : field.value ?? null, source: field.source, verifiedAt: field.verified ? filledAt : null
      })), filledAt);
      await rememberAnswersFromFields(owner, application, fields);
      const steps = [...new Set(fields.map((field) => field.stepTitle ?? `step ${field.stepIndex + 1}`))];
      const uploads = fields.filter((field) => field.fieldType === "file" && field.value);
      await record(owner, { ...context, paneId: context.paneId ?? application.paneId ?? null, applicationId, type: uploads.length === fields.length ? "UPLOAD" : "FIELD_FILLED",
        message: uploads.length === fields.length ? `Uploaded ${uploads.map((field) => field.value?.split("/").pop()).join(", ")}` : `Filled ${fields.length} field${fields.length === 1 ? "" : "s"} on ${steps.join(", ")}`,
        payload: { count: fields.length, steps, labels: fields.map((field) => field.label) } });
      return records.map(toField);
    },
    /** An operator edit is the truth: the field becomes USER-sourced and the answer bank learns it. */
    async editField(owner: string, id: string, value: string | null): Promise<JobApplicationField> {
      const updated = await repository.updateField(owner, id, { value, source: "USER" });
      if (!updated) throw new SpaceNotFoundError(`Field ${id} was not found.`);
      const application = await repository.getApplication(owner, updated.applicationId);
      if (application) await rememberAnswersFromFields(owner, application, [{ stepIndex: updated.stepIndex, label: updated.label, fieldType: updated.fieldType as JobApplicationFieldInput["fieldType"], value, source: "USER" }]);
      return toField(updated);
    },

    // ---- events -----------------------------------------------------------
    async logEvent(owner: string, input: JobApplyEventInput & JobApplyEventContext): Promise<JobApplyEvent> {
      if (input.applicationId && !await repository.getApplication(owner, input.applicationId)) throw new SpaceNotFoundError(`Application ${input.applicationId} was not found.`);
      return record(owner, { ...input, type: input.type });
    },
    async listEvents(owner: string, filter: { applicationId?: string; runId?: string; paneId?: string; types?: string[]; since?: string; limit?: number }): Promise<JobApplyEvent[]> {
      return (await repository.listEvents(owner, filter)).map(toEvent);
    },

    // ---- run supervisor -----------------------------------------------------
    /** Questions and reviews the operator has not answered yet, newest first. */
    async pendingItems(owner: string, paneId: string | null): Promise<JobApplyPendingItem[]> {
      // Answers from every pane (before 2026-10-16 an answer was filed under the posting's pane); a posting already sent or closed (for one, by a reset) has nothing left to answer for.
      const events = await repository.listPendingAsks(owner, paneId, ["SUBMITTED", "VERIFIED", "FAILED"]);
      return events.flatMap((event) => {
        const id = event.type === "QUESTION" ? event.payload.questionId : event.type === "REVIEW_REQUESTED" ? event.payload.reviewId : null;
        if (typeof id !== "string") return [];
        return [{ kind: event.type === "QUESTION" ? "QUESTION" as const : "REVIEW" as const, id, applicationId: event.applicationId, message: event.message, payload: event.payload, createdAt: event.createdAt }];
      });
    },
    async runView(owner: string, paneId: string): Promise<JobApplyRunView> {
      const active = await repository.getActiveRun(paneId);
      const run = active && active.ownerUserId === owner ? toRun(active) : null;
      const [queue, current, pending] = await Promise.all([
        this.listQueue(owner, paneId),
        run?.currentApplicationId ? repository.getApplication(owner, run.currentApplicationId) : Promise.resolve(null),
        this.pendingItems(owner, paneId)
      ]);
      return { run, status: run?.status ?? "IDLE", queue, current: current ? toApplication(current) : null, pending,
        // `skipped` is optional in the schema, so the generic infers a plain record; every schema key is summed.
        last24h: sumRunCounters(jobApplyRunCountersSchema.shape, (await repository.listRunsSince(paneId, runTotalsSince())).filter((entry) => entry.ownerUserId === owner)) as JobApplyRunCounters,
        started: await latestRunStart(run?.id, () => repository.listEvents(owner, { paneId, types: ["RUN_STARTED", "RUN_RESUMED"], limit: 1 })) };
    },
    /**
     * Start or resume the pane's run. `kickoff` is true when the agent is not polling space_job_next and needs the prompt;
     * `discover` when a new run has nothing to take (empty queue, or every posting deferred): the agent finds postings first.
     */
    async startRun(owner: string, paneId: string, startedBy: CopilotRunStarter): Promise<{ run: JobApplyRun; kickoff: boolean; resumed: boolean; discover: boolean }> {
      const active = await repository.getActiveRun(paneId);
      if (active && active.ownerUserId !== owner) throw new SpaceConflictError("Another owner's run is active in this pane.");
      const polling = (nextJobWaiters.get(paneId) ?? 0) > 0;
      if (active?.status === "RUNNING") {
        // Nous 19/12 (Finn): a Start on a running run still names its starter, else the header's "started by" stays empty.
        await record(owner, { paneId, runId: active.id, type: "RUN_RESUMED", message: "Start pressed while the run was running", payload: { counters: active.counters, startedBy } });
        return { run: toRun(active), kickoff: !polling, resumed: false, discover: false };
      }
      if (active?.status === "PAUSED") {
        const resumed = await repository.updateRun(owner, active.id, { status: "RUNNING", pausedAt: null, lastActivityAt: now() });
        await record(owner, { paneId, runId: active.id, type: "RUN_RESUMED", message: "Run resumed", payload: { counters: active.counters, startedBy } });
        return { run: toRun(resumed!), kickoff: !polling, resumed: true, discover: false };
      }
      const queue = await repository.listQueue(owner, paneId);
      const { eligible } = jobApplicationQueueHolds(queue.map(toApplication), now());
      const run = await repository.createRun({ ownerUserId: owner, paneId, status: "RUNNING" });
      const message = eligible.length ? `Run started: ${eligible.length} queued` : "Run started: nothing queued can be taken now, the copilot finds new postings first";
      await record(owner, { paneId, runId: run.id, type: "RUN_STARTED", message, payload: { queued: eligible.length, startedBy } });
      return { run: toRun(run), kickoff: true, resumed: false, discover: eligible.length === 0 };
    },
    async markKickoff(owner: string, runId: string): Promise<void> {
      await repository.updateRun(owner, runId, { kickoffSentAt: now() });
    },
    async pauseRun(owner: string, paneId: string): Promise<JobApplyRun> {
      const active = await repository.getActiveRun(paneId);
      if (!active || active.ownerUserId !== owner) throw new SpaceConflictError("No run is active in this pane.");
      if (active.status === "PAUSED") return toRun(active);
      const paused = await repository.updateRun(owner, active.id, { status: "PAUSED", pausedAt: now(), lastActivityAt: now() });
      await record(owner, { paneId, runId: active.id, type: "RUN_PAUSED", message: "Run paused: the copilot finishes the current application and waits", payload: { counters: active.counters } });
      return toRun(paused!);
    },
    /** `keeper`: the daily-target keeper undoes a run whose kickoff it could not type; only the operator's Stop holds the keeper. */
    async stopRun(owner: string, paneId: string, keeper = false): Promise<JobApplyRun> {
      const active = await repository.getActiveRun(paneId);
      if (!active || active.ownerUserId !== owner) throw new SpaceConflictError("No run is active in this pane.");
      const stopped = await repository.updateRun(owner, active.id, { status: "STOPPED", stoppedAt: now(), lastActivityAt: now(), currentApplicationId: null });
      await record(owner, { paneId, runId: active.id, type: "RUN_STOPPED", message: `Run stopped: ${summarizeCounters(active.counters)}`, payload: { counters: active.counters, ...(keeper ? { keeper: true } : {}) } });
      return toRun(stopped!);
    },
    /**
     * The agent's loop: waits (up to `waitMs`) until the run is RUNNING, the queue has a posting and
     * pacing allows its site, then takes it (FILLING) and returns the task packet. `done` ends the loop.
     */
    async nextJob(owner: string, paneId: string, input: { waitMs: number; metadata: JobApplyPaneMetadata | null | undefined; profileHash?: string | undefined }) {
      const deadline = Date.now() + Math.min(input.waitMs, NEXT_JOB_MAX_WAIT_MS);
      nextJobWaiters.set(paneId, (nextJobWaiters.get(paneId) ?? 0) + 1);
      try {
        for (;;) {
          const run = await repository.getActiveRun(paneId);
          if (!run || run.ownerUserId !== owner) {
            // 21/11 (goal 91e45be1): a discover run that space_job_next finished on an empty queue left the copilot no start tool for the
            // postings it then queued (NO_RUN until the keeper's next hourly start). A run Space finished (never the operator's Stop) restarts.
            const [latest] = run ? [] : await repository.listEvents(owner, { paneId, types: ["RUN_STARTED", "RUN_STOPPED", "RUN_FINISHED"], limit: 1 });
            if (latest?.type !== "RUN_FINISHED" || !jobApplicationQueueHolds((await repository.listQueue(owner, paneId)).map(toApplication), now()).eligible.length) {
              return { done: true as const, reason: "NO_RUN" as const, application: null };
            }
            // DEV3D-015: one run per owner, as the daily-target keeper holds it (a run in another open pane keeps this one off).
            for (const other of await repository.listActiveRuns(owner)) {
              if (other.paneId !== paneId && (await Promise.resolve(options.store.getPane(other.paneId)).catch(() => null))?.isClosed === false) {
                return { done: true as const, reason: "NO_RUN" as const, application: null };
              }
            }
            await this.startRun(owner, paneId, "AGENT");
            continue;
          }
          let waitReason: "PAUSED" | "PACING" | "SETTINGS_PAUSED" | "PRECHECK" = "PAUSED";
          let nextAllowedAt: string | null = null;
          if (run.status === "RUNNING") {
            const all = await repository.listQueue(owner, paneId);
            // Deferred postings (an employer limit) and the rest of their company wait for their date.
            const { eligible, holds } = jobApplicationQueueHolds(all.map(toApplication), now());
            const queue = all.filter((row) => eligible.some((entry) => entry.id === row.id));
            if (queue.length === 0) {
              const nextDeferredAt = [...holds.values()].sort()[0] ?? null;
              const finished = await repository.updateRun(owner, run.id, { status: "STOPPED", stoppedAt: now(), lastActivityAt: now(), currentApplicationId: null });
              const deferred = all.length > 0 && nextDeferredAt ? `; ${all.length} deferred, the next on ${nextDeferredAt.slice(0, 10)}` : "";
              await record(owner, { paneId, runId: run.id, type: "RUN_FINISHED", message: `Run finished: ${summarizeCounters(run.counters)}${deferred}`, payload: { counters: run.counters, deferred: all.length, nextDeferredAt } });
              await this.noteTargetMiss(owner, all.length > 0 ? "QUEUE_DEFERRED" : "QUEUE_EMPTY").catch(() => undefined);
              return all.length > 0
                ? { done: true as const, reason: "QUEUE_DEFERRED" as const, nextDeferredAt, application: null, run: toRun(finished!) }
                : { done: true as const, reason: "QUEUE_EMPTY" as const, application: null, run: toRun(finished!) };
            }
            const settings = resolveJobApplyPaneMetadata(input.metadata).settings;
            if (settings.paused) {
              waitReason = "SETTINGS_PAUSED";
            } else {
              const checked = new Map<JobApplySite, Awaited<ReturnType<typeof this.pacing>>>();
              let picked: JobApplicationRecord | null = null;
              for (const candidate of queue) {
                const site = candidate.ats as JobApplySite;
                const pacing = checked.get(site) ?? await this.pacing(owner, site, input.metadata);
                checked.set(site, pacing);
                if (pacing.allowed) { picked = candidate; break; }
                if (pacing.nextAllowedAt && pacing.nextAllowedAt !== "tomorrow" && (!nextAllowedAt || pacing.nextAllowedAt < nextAllowedAt)) nextAllowedAt = pacing.nextAllowedAt;
              }
              if (picked && await this.precheckPosting(owner, paneId, run.id, picked)) {
                // The check took seconds: the run, its pause and the queue are read again before anything is taken. A posting it passed is handed over
                // even past the deadline; one check overruns it by at most 70 s (page 10, model 60), inside the MCP client's 200 s.
                if (Date.now() < deadline || (await repository.getApplication(owner, picked.id))?.status === "QUEUED") continue;
                waitReason = "PRECHECK";
              } else if (picked) {
                const counters = { ...run.counters, taken: (run.counters.taken ?? 0) + 1 };
                await repository.updateRun(owner, run.id, { currentApplicationId: picked.id, counters, lastActivityAt: now() });
                const application = await this.updateApplication(owner, picked.id, { status: "FILLING" }, { paneId, runId: run.id });
                return { done: false as const, ...(await this.taskPacket(owner, application, settings, { ...run, counters }, queue.length - 1, input.profileHash)) };
              } else {
                waitReason = "PACING";
              }
            }
          }
          if (Date.now() >= deadline) return { done: false as const, waiting: true as const, reason: waitReason, nextAllowedAt, application: null, run: toRun(run) };
          await sleep(Math.min(NEXT_JOB_POLL_MS, Math.max(0, deadline - Date.now())));
        }
      } finally {
        const remaining = (nextJobWaiters.get(paneId) ?? 1) - 1;
        if (remaining > 0) nextJobWaiters.set(paneId, remaining); else nextJobWaiters.delete(paneId);
      }
    },
    /** Reads a queued posting with the cheap model, once per posting (one the operator queues again goes to the agent); true when it was read now. */
    async precheckPosting(owner: string, paneId: string, runId: string, posting: JobApplicationRecord): Promise<boolean> {
      const running = prechecks.get(posting.id) ?? this.readPosting(owner, paneId, runId, posting).finally(() => prechecks.delete(posting.id));
      prechecks.set(posting.id, running);
      return running;
    },
    async readPosting(owner: string, paneId: string, runId: string, posting: JobApplicationRecord): Promise<boolean> {
      const notes = await repository.listEvents(owner, { applicationId: posting.id, types: ["NOTE"] });
      if (notes.some((event) => event.payload.precheck || event.payload.duplicateOf)) return false;
      const close = async (note: string) => {
        const [run, current] = await Promise.all([repository.getRun(owner, runId), repository.getApplication(owner, posting.id)]);
        if (!run || current?.status !== "QUEUED") return;
        await this.updateApplication(owner, posting.id, { status: "FAILED", notes: note }, { paneId, runId });
        await repository.updateRun(owner, runId, { counters: { ...run.counters, skipped: (run.counters.skipped ?? 0) + 1 }, lastActivityAt: now() });
      };
      const twin = await this.appliedTwin(owner, posting);
      if (twin) {
        await record(owner, { paneId, runId, applicationId: posting.id, type: "NOTE", message: `Already applied on another site: ${twin.url}`, payload: { duplicateOf: twin.id } });
        await close(`already applied to ${twin.role} at ${twin.company} on another site (${twin.url}); queue it again if it is a different opening`);
        return true;
      }
      if (!options.precheck) return false;
      // Any failure here leaves the posting unread, so the agent takes it as before the check existed.
      const verdict = await (async () => {
        const [profile, cv, rules] = await Promise.all([this.getProfile(owner), this.cvText(owner),
          this.listMemory(owner, { kinds: ["FACT", "PREFERENCE", "LESSON", "COMPANY"], pinnedOnly: true, site: posting.ats as JobApplySite, company: posting.company })]);
        const { experience, education, ...facts } = profile.candidate;
        // The CV's text already tells the experience and education.
        return options.precheck!(posting, { facts: cv.text ? facts : profile.candidate, cvText: cv.text, rules: rules.map((memory) => memory.text) });
      })().catch(() => ({ verdict: "UNREAD" as const, reason: "the check failed" }));
      const refused = verdict.verdict === "NOT_ELIGIBLE", sample = refused && isPrecheckSample(posting.id);
      await record(owner, { paneId, runId, applicationId: posting.id, type: "NOTE", message: `Pre-check: ${verdict.reason}`,
        payload: { precheck: verdict.verdict, sample } });
      if (refused && !sample) await close(`not eligible (pre-check): ${verdict.reason}`);
      return true;
    },
    /**
     * The sent application for the same company and role on another site (22/12: 29 postings went out twice in 14 days).
     * Two postings on one site stay two openings (operator 23/11).
     * shortcut: a generic title may be another opening elsewhere; compare the posting texts if the operator queues such ones again.
     */
    async appliedTwin(owner: string, posting: JobApplicationRecord): Promise<JobApplicationRecord | null> {
      const site = (row: JobApplicationRecord) => URL.canParse(row.url) ? new URL(row.url).hostname.replace(/^www\./, "") : null;
      const role = (row: JobApplicationRecord) => row.role.trim().toLowerCase();
      if (posting.role === JOB_APPLY_UNRECORDED_ROLE || !companyKey(posting.company) || !site(posting)) return null;
      return (await repository.listApplications(owner, {})).find((row) => (row.status === "SUBMITTED" || row.status === "VERIFIED")
        && companyKey(row.company) === companyKey(posting.company) && role(row) === role(posting) && site(row) !== null && site(row) !== site(posting)) ?? null;
    },
    /** The profile facts space_job_profile_get and the task packet share, and their hash. */
    async profileFacts(owner: string) {
      const [profile, cv, photo] = await Promise.all([this.getProfile(owner), this.cvText(owner), this.photo(owner)]);
      const facts = {
        candidate: profile.candidate,
        cv: { artifactId: cv.artifactId, path: cv.path, chars: cv.text?.length ?? 0 },
        coverLetter: { artifactId: profile.coverLetterArtifactId, path: profile.coverLetterArtifactId ? await this.artifactPath(profile.coverLetterArtifactId) : null },
        photo,
        mailboxConnected: jobApplyMailboxConnected(profile),
        google: profile.google,
        googleAccounts: profile.googleAccounts
      };
      return { profile, facts, profileHash: createHash("sha256").update(JSON.stringify(facts)).digest("hex").slice(0, 16) };
    },
    /** Everything the agent needs for one posting: profile facts (unless `knownProfileHash` is current), CV path, scoped memories and the answer bank. */
    async taskPacket(owner: string, application: JobApplication, settings: JobApplyPaneMetadata["settings"], run: JobApplyRunRecord, remaining: number, knownProfileHash?: string) {
      const [{ facts, profileHash }, memories, answers] = await Promise.all([
        this.profileFacts(owner),
        this.listMemory(owner, { site: application.ats, company: application.company }),
        this.listMemory(owner, { kinds: ["ANSWER"], site: application.ats, company: application.company })
      ]);
      const { experience, education, extra, ...candidate } = facts.candidate;
      // Plan clipboard:nsWKwUFhUFWA slice 5: the session's space_job_profile_get already holds these facts; only a changed profile is sent again.
      const profile = knownProfileHash === profileHash
        ? { profileHash, profileUnchanged: "Same as this session's space_job_profile_get: candidate facts, CV, cover letter and photo paths, mailbox and Google accounts." }
        : { profileHash, ...facts, candidate: { ...candidate, experience, education, extra } };
      return {
        application,
        run: { id: run.id, counters: run.counters as JobApplyRunCounters, remaining },
        settings: { submitMode: settings.submitMode, minDelayMs: settings.minDelayMs, maxDelayMs: settings.maxDelayMs, dailyCap: settings.dailyCaps[application.ats as JobApplySite] },
        ...profile,
        memories: memories.filter((memory) => memory.kind !== "ANSWER"),
        answers: answers.map((memory) => ({ id: memory.id, question: memory.key, answer: memory.text, source: memory.source, confidence: memory.confidence, site: memory.site }))
      };
    },
    /** Closes one job: the outcome must match the tracker row the agent already updated. */
    async reportJob(owner: string, paneId: string, input: { runId?: string; applicationId: string; outcome: JobApplyReportOutcome; summary: string }) {
      const run = input.runId ? await repository.getRun(owner, input.runId) : await repository.getActiveRun(paneId);
      if (!run || run.ownerUserId !== owner) throw new SpaceNotFoundError("The run was not found.");
      const application = await repository.getApplication(owner, input.applicationId);
      if (!application) throw new SpaceNotFoundError(`Application ${input.applicationId} was not found.`);
      const expected: Record<JobApplyReportOutcome, JobApplicationStatus[]> = {
        submitted: ["SUBMITTED", "VERIFIED"], verified: ["VERIFIED"], failed: ["FAILED"], needs_user: ["NEEDS_USER"], skipped: ["FAILED", "QUEUED"]
      };
      if (!expected[input.outcome].includes(application.status as JobApplicationStatus)) {
        throw new SpaceConflictError(`Outcome ${input.outcome} does not match the tracker (${application.status}); call space_job_application_update first.`);
      }
      const counters: JobApplyRunCounters = { taken: 0, submitted: 0, verified: 0, failed: 0, needsUser: 0, ...run.counters };
      // A verified report corrected later (VERIFIED to FAILED) gives its counts back; events come newest first, so only once.
      const corrected = application.status === "FAILED" && (await repository.listEvents(owner, { runId: run.id, applicationId: application.id, types: ["NOTE"] }))
        .find((event) => event.payload.outcome)?.payload.outcome === "verified";
      if (corrected) { counters.verified -= 1; counters.submitted -= 1; }
      if (input.outcome === "verified") { counters.verified += 1; counters.submitted += 1; }
      else if (input.outcome === "submitted") counters.submitted += 1;
      else if (input.outcome === "failed") counters.failed += 1;
      else if (input.outcome === "needs_user") counters.needsUser += 1;
      else if (input.outcome === "skipped") counters.skipped = (counters.skipped ?? 0) + 1;
      const updated = await repository.updateRun(owner, run.id, { counters, currentApplicationId: run.currentApplicationId === application.id ? null : run.currentApplicationId, lastActivityAt: now() });
      await record(owner, { paneId, runId: run.id, applicationId: application.id, type: "NOTE", message: `Reported ${input.outcome.replace("_", " ")}: ${input.summary}`, payload: { outcome: input.outcome, ...(corrected ? { corrected: "verified" } : {}) } });
      const remaining = (await repository.listQueue(owner, paneId)).length;
      return { run: toRun(updated!), remaining, status: updated!.status };
    },

    // ---- questions and reviews ----------------------------------------------
    async askQuestion(owner: string, applicationId: string, input: { question: string; options?: string[]; label?: string; afterMemory?: boolean; stated?: NeedsYouStated }, context: JobApplyEventContext = {}) {
      const application = await repository.getApplication(owner, applicationId);
      if (!application) throw new SpaceNotFoundError(`Application ${applicationId} was not found.`);
      const known = await this.answerFor(owner, input.question, { site: application.ats as JobApplySite, company: application.company });
      if (known) {
        // Answers from memory leave a trace, so a wrong match can be found afterwards.
        await record(owner, { ...context, paneId: context.paneId ?? application.paneId ?? null, applicationId, type: "NOTE",
          message: `Answered from memory: ${input.question.slice(0, 200)}`,
          payload: { autoAnswered: true, question: input.question.slice(0, 1000), memoryId: known.id, memoryKey: known.key, answer: known.text.slice(0, 500) } });
        return { questionId: null, answered: true as const, answer: known.text, source: known.source, memoryId: known.id };
      }
      // R12-5: a question the copilot's own memory forbids (scoped to the company or site, or about the same words) is never asked.
      // Sur 16/11 (jobapp:80pB5y-0BPL-): salary rule jobmem:5LIIFGJWHYCL ("do NOT ask the operator ... Software Engineer") refused a voice-recording
      // link by the role's words; a rule about another subject than the question is passed over.
      const elsewhere = new Set<string>();
      const banning = () => forbiddingMemory(async (query) => (await this.listMemory(owner, { query, kinds: ["FACT", "LESSON", "PREFERENCE"], site: application.ats as JobApplySite, company: application.company }))
        .filter((memory) => !elsewhere.has(memory.id)), ruleReader(options.ruleRead), input.question, (memory) => Boolean(memory.site || memory.company));
      const read = options.ruleRead && classifierOf(options.ruleRead);
      let ban = await banning();
      while (ban && await readsAs("ELSEWHERE", RULE_ELSEWHERE_QUESTION, `Rule: ${ban.key ?? ""} ${ban.text}\n\nQuestion: ${input.question}`, read)) {
        elsewhere.add(ban.id);
        ban = await banning();
      }
      if (ban) throw new SpaceConflictError(forbiddenByMemoryText("Job Copilot", ban));
      // Plan clipboard:7L5KyWp3kQsP step 3: the operator's pinned Space Memory entries holding the question's words join the memories shown first.
      const pinned = !input.afterMemory && options.operatorMemory ? await options.operatorMemory(input.question).catch(() => []) : [];
      // Queue item 34 (28/10: on-call, Terraform and Go were asked while memory held all three): the question's words looked up first.
      if (!input.afterMemory) {
        const found = new Map<string, { memory: JobApplyMemory; hits: number }>();
        for (const term of questionMemoryTerms(input.question)) {
          // Every memory a word finds, up to the memory list's page of 200 (until 31/10 five a word, five in all, 300 characters each).
          for (const memory of await this.listMemory(owner, { query: term, site: application.ats as JobApplySite, company: application.company })) {
            found.set(memory.id, { memory, hits: (found.get(memory.id)?.hits ?? 0) + 1 });
          }
        }
        // Cause row 15 (nous_msg:adc1046a): an ANSWER fits a question through the question it answered, not its answer's words (Collabify's
        // "paying customers?" met the Z Fellows essay jobmem:OeeOW8HYoGcI by "SpaceApp … not proven yet", and Nous answered No).
        const memoryHits = [...[...found.values()].filter(({ memory }) => memory.kind !== "ANSWER" || questionWordMatch(input.question, memory.key ?? "").matched > 0)
          .sort((left, right) => right.hits - left.hits)
          .map(({ memory }) => ({ id: memory.id, key: memory.key, text: memory.text, source: memory.source as string })),
          ...pinned.map((entry) => ({ id: entry.id, key: entry.title, text: entry.body, source: entry.rule ? "SPACE_MEMORY_OPERATOR_RULE" : "SPACE_MEMORY_OPERATOR_FACT" }))];
        if (memoryHits.length) {
          return { questionId: null, answered: false as const, memoryHits,
            note: "Nothing was asked yet: your memory may already answer this. If one of these fits, answer from it (and space_job_memory_remember the answer under this question). If none does, ask again with afterMemory: true." };
        }
      }
      const questionId = `jobq:${randomBytes(9).toString("base64url")}`;
      const parks = application.status === "FILLING" || application.status === "QUEUED";
      if (parks) await repository.updateApplication(owner, applicationId, { status: "NEEDS_USER", notes: input.question.slice(0, 4000), queuePosition: null });
      await record(owner, { ...context, paneId: context.paneId ?? application.paneId ?? null, applicationId, type: "QUESTION", message: `Needs you: ${input.question}`,
        payload: { questionId, question: input.question, options: input.options ?? [], label: input.label ?? null, ...(input.stated ? { stated: input.stated } : {}), ...(parks ? { previousNotes: application.notes } : {}) } });
      return { questionId, answered: false as const };
    },
    /** by NOUS: Nous, the mind of SpaceApp, answered for the operator (its answer is the agent's memory, not the operator's voice). */
    async answerQuestion(owner: string, applicationId: string, input: { questionId: string; answer: string }, context: JobApplyEventContext = {}, by: "USER" | "NOUS" = "USER", railBy?: RailAnswerBy) {
      const events = await repository.listEvents(owner, { applicationId, types: ["QUESTION"] });
      const question = events.find((event) => event.type === "QUESTION" && event.payload.questionId === input.questionId);
      if (!question) throw withHoldCode(new SpaceNotFoundError("The question was not found."), "QUESTION_GONE");
      // A question may run to 1000 characters; the memory key is the normalized question, which keeps 300 (as answerFor looks it up).
      const memory = await this.rememberMemory(owner, { kind: "ANSWER", key: normalizeJobApplyKey(String(question.payload.question)), text: input.answer, source: by === "NOUS" ? "AGENT" : "USER", tags: ["question"] });
      const application = await repository.getApplication(owner, applicationId);
      // The copilot gives up waiting after a while and moves on: a later answer sends the posting back to the queue.
      if (application?.status === "NEEDS_USER" && !await copilotOn(owner, applicationId, question.paneId ?? application.paneId)) {
        await this.updateApplication(owner, applicationId, { status: "QUEUED" }, context);
      } else if (application?.status === "NEEDS_USER") {
        const earlier = await notesBeforeParking(owner, application);
        await repository.updateApplication(owner, applicationId, { status: "FILLING", ...(earlier !== undefined ? { notes: earlier } : {}) });
      }
      await record(owner, { ...context, paneId: context.paneId ?? question.paneId ?? application?.paneId ?? null, applicationId, type: "ANSWERED", message: `${by === "NOUS" ? "Nous" : "You"} answered: ${input.answer.slice(0, 200)}`,
        payload: { questionId: input.questionId, answer: input.answer, memoryId: memory.id, answeredBy: by, ...(railBy ? { by: railBy } : {}) } });
      return { memory };
    },
    async waitForAnswer(owner: string, applicationId: string, input: { questionId: string; waitMs: number }) {
      const deadline = Date.now() + Math.min(input.waitMs, NEXT_JOB_MAX_WAIT_MS);
      for (;;) {
        const events = await repository.listEvents(owner, { applicationId, types: ["ANSWERED"] });
        const answered = events.find((event) => event.type === "ANSWERED" && event.payload.questionId === input.questionId);
        if (answered) return { answered: true as const, answer: String(answered.payload.answer ?? ""), answeredAt: answered.createdAt };
        if (Date.now() >= deadline) return { answered: false as const, answer: null };
        await sleep(Math.min(NEXT_JOB_POLL_MS, Math.max(0, deadline - Date.now())));
      }
    },
    async requestReview(owner: string, applicationId: string, input: { fields: Array<{ label: string; value: string | null }>; note?: string }, context: JobApplyEventContext = {}) {
      const application = await repository.getApplication(owner, applicationId);
      if (!application) throw new SpaceNotFoundError(`Application ${applicationId} was not found.`);
      const reviewId = `jobrev:${randomBytes(9).toString("base64url")}`;
      const parks = application.status === "FILLING";
      if (parks) await repository.updateApplication(owner, applicationId, { status: "NEEDS_USER", notes: REVIEW_NOTE });
      await record(owner, { ...context, paneId: context.paneId ?? application.paneId ?? null, applicationId, type: "REVIEW_REQUESTED",
        message: `Review before submit: ${application.company} · ${application.role}${input.note ? ` (${input.note})` : ""}`,
        payload: { reviewId, fields: input.fields, note: input.note ?? null, ...(parks ? { previousNotes: application.notes } : {}) } });
      return { reviewId };
    },
    async decideReview(owner: string, applicationId: string, input: JobApplyReviewDecision, context: JobApplyEventContext = {}, by?: RailAnswerBy) {
      const events = await repository.listEvents(owner, { applicationId, types: ["REVIEW_REQUESTED"] });
      const review = events.find((event) => event.type === "REVIEW_REQUESTED" && event.payload.reviewId === input.reviewId);
      if (!review) throw new SpaceNotFoundError("The review was not found.");
      const application = await repository.getApplication(owner, applicationId);
      // As with answers: with no copilot on the posting, it goes back to the queue, or fails when the operator rejected it.
      if (application?.status === "NEEDS_USER" && !await copilotOn(owner, applicationId, review.paneId ?? application.paneId)) {
        await this.updateApplication(owner, applicationId, input.decision === "reject"
          ? { status: "FAILED", notes: `You rejected the submission${input.note ? `: ${input.note}` : ""}` } : { status: "QUEUED" }, context);
      } else if (application?.status === "NEEDS_USER") {
        const earlier = await notesBeforeParking(owner, application);
        await repository.updateApplication(owner, applicationId, { status: "FILLING", ...(earlier !== undefined ? { notes: earlier } : {}) });
      }
      if (application) await rememberAnswersFromFields(owner, application, (input.edits ?? []).map((edit) => ({ stepIndex: 0, label: edit.label, fieldType: "text", value: edit.value, source: "USER" })));
      await record(owner, { ...context, paneId: context.paneId ?? review.paneId ?? application?.paneId ?? null, applicationId, type: "REVIEW_DECIDED",
        message: input.decision === "approve" ? "You approved the submission" : input.decision === "edit" ? `You corrected ${input.edits?.length ?? 0} field(s)` : `You rejected the submission${input.note ? `: ${input.note}` : ""}`,
        payload: { reviewId: input.reviewId, decision: input.decision, edits: input.edits ?? [], note: input.note ?? null, ...(by ? { by } : {}) } });
      return { decision: input.decision };
    },
    async waitForReview(owner: string, applicationId: string, input: { reviewId: string; waitMs: number }) {
      const deadline = Date.now() + Math.min(input.waitMs, NEXT_JOB_MAX_WAIT_MS);
      for (;;) {
        const events = await repository.listEvents(owner, { applicationId, types: ["REVIEW_DECIDED"] });
        const decided = events.find((event) => event.type === "REVIEW_DECIDED" && event.payload.reviewId === input.reviewId);
        if (decided) return { decided: true as const, decision: String(decided.payload.decision), edits: Array.isArray(decided.payload.edits) ? decided.payload.edits : [], note: decided.payload.note ?? null };
        if (Date.now() >= deadline) return { decided: false as const, decision: null, edits: [], note: null };
        await sleep(Math.min(NEXT_JOB_POLL_MS, Math.max(0, deadline - Date.now())));
      }
    },

    // ---- salary research ----------------------------------------------------
    /** What the position pays and the figure to answer (below the market, per the profile's percentage); with an application, its Activity records why. */
    async salaryResearch(owner: string, input: SalaryResearchRequest, context: JobApplyEventContext = {}): Promise<SalaryResearchResult> {
      const application = input.applicationId ? await repository.getApplication(owner, input.applicationId) : null;
      if (input.applicationId && !application) throw new SpaceNotFoundError(`Application ${input.applicationId} was not found.`);
      const postingUrl = input.postingUrl ?? (application ? (isImportedJobApplication(application) ? importedJobPostingUrl(toApplication(application)) : application.url) : null);
      const { salaryBelowMarketPercent } = jobApplyCandidateSchema.parse((await profileRecord(owner)).candidate ?? {});
      const researched = await salary.research({ ...input, ...(postingUrl ? { postingUrl } : {}) }, salaryBelowMarketPercent);
      // Queue 29/10 (Tide Bulgaria and Lithuania asked the operator while jobmem:HtUENSKHFfWw set a EUR 50,000 floor): the operator's salary rules come with every answer.
      const rules = (await this.listMemory(owner, { query: "salary", kinds: ["FACT", "LESSON", "PREFERENCE"], site: (application?.ats as JobApplySite | undefined) ?? undefined,
        company: application?.company ?? undefined })).map((memory) => ({ id: memory.id, text: memory.text }));
      const result = rules.length ? { ...researched, askOperator: false, salaryRules: rules } : researched;
      if (application) {
        await record(owner, { ...context, paneId: context.paneId ?? application.paneId ?? null, applicationId: application.id, type: "NOTE", message: salaryResearchNote(result),
          payload: { salaryResearch: { recommended: result.recommended, confidence: result.confidence, postingRange: result.postingRange,
            market: result.market && { ...result.market, sources: result.market.sources.map(({ source, url, scope, matched, yearly }) => ({ source, url, scope, matched, yearly })) },
            skipped: result.skipped } } });
      }
      return result;
    },

    // ---- discovery ----------------------------------------------------------
    /** Scans the requested boards, every board token remembered as a SITE memory tagged board-token ("<ats>:<token>") and every
     *  Greenhouse and Ashby board of the tracker's postings (22/12: 1,156 boards, of which the memories named about half). */
    async discover(owner: string, input: JobApplyDiscoverRequest) {
      const [remembered, applications] = await Promise.all([repository.listMemory(owner, { kinds: ["SITE"] }), repository.listApplications(owner, {})]);
      const urls = new Set(applications.map((row) => row.url));
      const extra = remembered.flatMap((memory) => {
        if (!memory.tags.includes("board-token")) return [];
        // format: id-prefix
        const match = /^(greenhouse|lever|ashby):([a-z0-9][a-z0-9._-]{0,80})$/i.exec(memory.text.trim());
        return match ? [{ ats: match[1]!.toLowerCase() as JobApplyDiscoverySite, token: match[2]! }] : [];
      });
      return discovery.search(input, [...extra, ...[...urls].flatMap(boardOfPosting)], async (url) => urls.has(url));
    },

    /**
     * Imports the operator's earlier campaign tracker (id,company,board,role,geo,source,status,applied_date,notes,...).
     * What the earlier tracker says is a claim: a sent application becomes SUBMITTED, never VERIFIED (that needs a
     * confirmation page or email); attempts it recorded as not sent become FAILED; rows without a known outcome are skipped.
     */
    async importCsv(owner: string, csv: string, paneId: string | null): Promise<{ imported: number; skipped: number; duplicates: number }> {
      const rows = parseCsv(csv);
      const header = rows[0]?.map((cell) => cell.trim().toLowerCase()) ?? [];
      const column = (name: string) => header.indexOf(name);
      if (column("company") < 0 || column("status") < 0) throw new SpaceConflictError("CSV needs at least company and status columns.");
      let imported = 0, skipped = 0, duplicates = 0;
      for (const row of rows.slice(1)) {
        const cell = (name: string) => { const index = column(name); return index >= 0 ? (row[index] ?? "").trim() : ""; };
        const company = cell("company");
        const id = cell("id");
        const board = cell("board") || cell("source");
        const roleText = cell("role") || "Unknown role";
        if (!company) { skipped += 1; continue; }
        // Earlier campaigns recorded board + job id instead of a URL; this synthetic one is the row's identity on re-import
        // (built exactly as the first import did). The site also looks at shifted columns and the id ("linkedin_…").
        const identitySite = jobApplySiteFromBoard(`${board} ${cell("source")}`, cell("url"));
        const ats = identitySite !== "other" ? identitySite : jobApplySiteFromBoard(`${cell("status")} ${id}`, cell("url"));
        const url = cell("url") || `${JOB_APPLY_IMPORTED_URL_PREFIX}${encodeURIComponent(board || identitySite)}/${encodeURIComponent(id || `${company}-${roleText}`)}`;
        if (await repository.getApplicationByUrl(owner, url)) { duplicates += 1; continue; }
        // Some campaigns shifted columns: the outcome then sits in source, and status holds a board or the date.
        const outcome = [cell("status"), cell("source")].map((value) => value.toLowerCase())
          .find((value) => CSV_SENT_OUTCOMES.has(value) || CSV_QUEUED_OUTCOMES.has(value) || Object.hasOwn(CSV_NOT_SENT_OUTCOMES, value));
        if (!outcome) { skipped += 1; continue; }
        const sent = CSV_SENT_OUTCOMES.has(outcome);
        const mapped: JobApplicationStatus = sent ? "SUBMITTED" : CSV_QUEUED_OUTCOMES.has(outcome) ? "QUEUED" : "FAILED";
        const appliedDate = [cell("applied_date"), cell("status")].find((value) => /^\d{4}-\d{2}-\d{2}/.test(value) && !Number.isNaN(Date.parse(value)));
        const claim = sent ? `earlier tracker said ${outcome === "verified" ? "verified" : "applied"}${NOT_CHECKED_YET}`
          : mapped === "FAILED" ? `earlier tracker: ${CSV_NOT_SENT_OUTCOMES[outcome]}` : "";
        // The earlier tracker named a role it did not know by its job id: "databricks_8569390002" is "Job 8569390002".
        const role = cell("role") && cell("role") !== `Job ${id.split("_").at(-1)}` ? cell("role") : JOB_APPLY_UNRECORDED_ROLE;
        const record = await repository.createApplication({ ownerUserId: owner, paneId, company, role: role.slice(0, 300), ats, url: url.slice(0, 2000),
          status: "QUEUED", notes: [cell("notes"), cell("geo") ? `geo: ${cell("geo")}` : "", id ? `${JOB_APPLY_IMPORTED_ID}${id}` : "", claim].filter(Boolean).join(" | ").slice(0, 4000) || null });
        await repository.updateApplication(owner, record.id, { status: mapped,
          appliedAt: appliedDate ? new Date(appliedDate).toISOString() : mapped === "QUEUED" ? null : record.createdAt, externalConfirmation: null });
        imported += 1;
      }
      return { imported, skipped, duplicates };
    }
  };
}
export type JobApplyService = ReturnType<typeof createJobApplyService>;
