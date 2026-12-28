import type { TextClassify } from "../text-classifier.js";
import type { JobApplyMailCategory } from "@space/contracts";
import { companyKey } from "./gmail-mailbox.js";

// Which inbox mail belongs to job applications, and what it asks for. The rules are conservative: only plain
// receipts, stale security codes and clear rejections are archived; a request to take a test or an interview stays
// in the inbox as "Action needed", and everything else (questions, offers, surveys, anything unrecognized) stays in the inbox with no label.

/** Applicant tracking systems, job boards and assessment or scheduling services that write to applicants. */
export const APPLICATION_SENDER_DOMAINS = [
  "greenhouse-mail.io", "greenhouse.io", "ashbyhq.com", "lever.co", "hire.lever.co", "myworkday.com", "workday.com", "icims.com",
  "smartrecruiters.com", "workablemail.com", "workable.com", "jobvite.com", "bamboohr.com", "recruitee.com", "teamtailor.com", "teamtailor-mail.com",
  "rippling.com", "breezy.hr", "pinpointhq.com", "personio.com"
];
/** Assessment and interview-scheduling services: their mail always asks for something. */
export const ASSESSMENT_SENDER_DOMAINS = [
  "codesignal.com", "hackerrank.com", "hackerrankforwork.com", "coderpad.io", "karat.com", "testgorilla.com", "calendly.com", "goodtime.io",
  // 31/10 (Lendorra's "Your next step" from Criteria): the Criteria Corp test platform.
  "criteriacorp.com", "ondemandassessment.com",
  // 5/11 (Flonixa's one-way video interview "You're moving forward to the next step" was archived as a receipt): Hireflix.
  "hireflix.com"
];
/** LinkedIn writes about applications from these senders only (job alerts and newsletters are not application mail). */
const LINKEDIN_APPLICATION_SENDERS = ["jobs-noreply@linkedin.com", "hiring-noreply@linkedin.com"];

export function senderAddress(from: string): string {
  return (from.match(/<([^>]+)>/)?.[1] ?? from).trim().toLowerCase();
}
export function senderDomain(from: string): string {
  return senderAddress(from).split("@")[1] ?? "";
}
function domainIn(domain: string, list: readonly string[]): boolean {
  return list.some((entry) => domain === entry || domain.endsWith(`.${entry}`));
}

// Receipts and status mail companies send from their own domain (Canislog, Fencewell, QMG, Zeta AI: the space_mailbox_1 inbox,
// 2026-10-27): Gmail finds them by subject; whether one is about a job is the classifier's kind (Φ3 (25)).
const RECEIPT_SUBJECT_PHRASES = ["thank you for applying", "thanks for applying", "thank you for your application", "we've received your application",
  "we have received your application", "we've got it", "your application", "application received", "application status"];
// shortcut: Gmail documents no query length limit; 1,400 characters of terms per search stays well inside URL limits. Lower it if Gmail ever answers 400.
const MAX_QUERY_TERMS_LENGTH = 1400;

/**
 * Gmail searches for recent inbox mail: application senders and receipt subjects in the first (each hit is asked of the classifier), every
 * tracked company's name in the next ones (split to stay within the query length; `isApplicationMail` keeps the company's own).
 */
export function triageQueries(companies: readonly string[], days = 14): string[] {
  const groups = [[...APPLICATION_SENDER_DOMAINS, ...ASSESSMENT_SENDER_DOMAINS, ...LINKEDIN_APPLICATION_SENDERS].map((entry) => `from:${entry}`)
    .concat(RECEIPT_SUBJECT_PHRASES.map((phrase) => `subject:"${phrase}"`))];
  const known = new Set(groups[0]);
  for (const company of companies) {
    const word = company.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter((part) => part.length >= 3)[0];
    const term = `from:${word}`;
    if (!word || known.has(term)) continue;
    known.add(term);
    const last = groups.at(-1)!;
    if (groups.length === 1 || last.join(" ").length + term.length + 1 > MAX_QUERY_TERMS_LENGTH) groups.push([term]);
    else last.push(term);
  }
  return groups.map((terms) => `in:inbox newer_than:${days}d {${terms.join(" ")}}`);
}

/**
 * The tracked application a message is about: a company whose name appears in the sender (name or domain) or
 * the subject. Short names (under four letters) never match on their own.
 */
export function matchApplicationCompany<T extends { company: string }>(message: { from: string; subject: string }, applications: readonly T[]): T | null {
  const haystack = companyKey(`${message.from} ${senderDomain(message.from).replace(/\.[a-z]+$/, "")} ${message.subject}`);
  return applications.find((application) => {
    const key = companyKey(application.company);
    return key.length >= 4 && haystack.includes(key);
  }) ?? null;
}

// LinkedIn's alert and news senders write no application mail, whatever tracked company they name. jobs-noreply@linkedin.com sends both
// alerts and application mail, so its mail is asked of the classifier.
const LINKEDIN_ALERT_SENDERS = ["jobalerts-noreply@linkedin.com", "jobs-listings@linkedin.com"];
export function isDigestSender(message: { from: string }): boolean {
  return [...LINKEDIN_ALERT_SENDERS, "news@linkedin.com"].includes(senderAddress(message.from));
}

/** Gmail search for the job-alert digests still in the inbox (`isJobDigest` decides). */
export function digestQuery(days = 30): string {
  const subjects = ["job alert", "job alerts", "jobs similar to", "recommended jobs", "top job picks", "jobs for you"].map((phrase) => `subject:"${phrase}"`);
  return `in:inbox newer_than:${days}d {${[...LINKEDIN_ALERT_SENDERS, "jobs-noreply@linkedin.com"].map((sender) => `from:${sender}`).concat(subjects).join(" ")}}`;
}

/** Job alerts and recommendation digests ("Job alerts - Jakarta"): the triage archives them without a Job Applications label. `kind` is asked only when the sender does not say. */
export async function isJobDigest(message: { from: string }, kind: () => Promise<ApplicationMailKind | null>): Promise<boolean> {
  if (domainIn(senderDomain(message.from), ASSESSMENT_SENDER_DOMAINS)) return false;
  return LINKEDIN_ALERT_SENDERS.includes(senderAddress(message.from)) || await kind() === "JOB_ALERT";
}

/** Whether a message comes from an application sender, or names a tracked company (never a digest sender). */
export function isApplicationMail(message: { from: string; subject: string }, companies: readonly { company: string }[]): boolean {
  const domain = senderDomain(message.from);
  if (isDigestSender(message)) return false;
  return domainIn(domain, APPLICATION_SENDER_DOMAINS) || domainIn(domain, ASSESSMENT_SENDER_DOMAINS)
    || LINKEDIN_APPLICATION_SENDERS.includes(senderAddress(message.from)) || matchApplicationCompany(message, companies) !== null;
}

export const APPLICATION_MAIL_KINDS = ["REJECTION", "ACTION_NEEDED", "RECEIPT", "TEST_DONE", "SECURITY_CODE", "JOB_ALERT", "OFFER", "OTHER"] as const;
export type ApplicationMailKind = (typeof APPLICATION_MAIL_KINDS)[number];
const APPLICATION_MAIL_QUESTION = "What is this mail to a job applicant? REJECTION: it turns the application down and offers no call or meeting. "
  + "ACTION_NEEDED: it invites or asks the applicant to take a test, assessment, challenge or interview, or to book a time for one, or it turns them down and offers a call. "
  + "RECEIPT: it only confirms that a job application or a contest sign-up was received, and asks nothing. "
  + "TEST_DONE: it confirms that the applicant finished or submitted a test, assessment, challenge or exercise, and asks nothing. SECURITY_CODE: a verification or sign-in code. "
  + "JOB_ALERT: a job board's alert or digest of openings, whatever tests its roles name (it asks nothing of this applicant). "
  + "OFFER: it offers the applicant the job they applied for (an offer letter, employment terms to accept), not a job opening to apply to. "
  + "OTHER: anything else (an application that is not for a job, such as a bank's or a visa's, newsletters, questions, surveys, an ask to reply or write).";

/**
 * What an application email asks for. NONE: no Job Applications label, it stays in the inbox for the operator (job alerts, questions,
 * offers, surveys, anything unrecognized or unsure; until 3/11 "Other"). Null waits for the next pass: a security code under an hour old
 * (the copilot may still need it), or no classifier answer. Plan 3.2 (Φ3 (14)): the classifier's typed kind decides, never the mail's words.
 */
export async function classifyApplicationMail(message: { from: string; subject: string; text: string; receivedAt: string | null; listUnsubscribe?: boolean }, nowMs: number,
  classify?: TextClassify): Promise<JobApplyMailCategory | "NONE" | null> {
  const kind = await applicationMailKind(message, classify);
  return kind && applicationMailCategory(message, kind, nowMs);
}

/** The filing of a mail of a known kind (`classifyApplicationMail`); TEST_DONE also closes the thread's test task (Φ3 (16), until 22/12 `reportsCompletion`). */
export function applicationMailCategory(message: { from: string; receivedAt: string | null }, kind: ApplicationMailKind, nowMs: number): JobApplyMailCategory | "NONE" | null {
  // "Thank you for completing the assessment" (HackerRank too) is a receipt; any other mail of an assessment service is a request.
  if (kind === "RECEIPT" || kind === "TEST_DONE") return "CONFIRMATION";
  // An offer stays in the inbox with no label (operator 27/10: Action needed holds tests and interviews only); the report counts it.
  if (kind === "OFFER") return "NONE";
  if (domainIn(senderDomain(message.from), ASSESSMENT_SENDER_DOMAINS)) return "ACTION_NEEDED";
  if (kind === "SECURITY_CODE") {
    const received = message.receivedAt ? Date.parse(message.receivedAt) : Number.NaN;
    return Number.isFinite(received) && nowMs - received >= 3_600_000 ? "CONFIRMATION" : null;
  }
  return kind === "OTHER" || kind === "JOB_ALERT" ? "NONE" : kind;
}

/** The classifier's kind of an application mail (unsure is OTHER), or null with no answer. A job board's alert (OpenCoach 28/10) is JOB_ALERT:
 * no label, task or notice (operator rule 2026-10-27); Φ3 (15) replaced the sender-name, subject and alert-text regexes. List-Unsubscribe is given as a header fact. */
export async function applicationMailKind(message: { from: string; subject: string; text: string; listUnsubscribe?: boolean }, classify?: TextClassify): Promise<ApplicationMailKind | null> {
  const header = `From: ${message.from}\nSubject: ${message.subject}\n${message.listUnsubscribe ? "List-Unsubscribe: present\n" : ""}`;
  const verdict = await classify?.({ question: APPLICATION_MAIL_QUESTION, kinds: APPLICATION_MAIL_KINDS, text: `${header}\n${message.text}`.slice(0, 6000) });
  return verdict ? verdict.confidence >= 0.8 ? verdict.kind : "OTHER" : null;
}

/** "Name <address>" as a short display sender. */
export function displaySender(from: string): string {
  const name = from.replace(/<[^>]+>/, "").replace(/"/g, "").trim();
  return (name || senderAddress(from)).slice(0, 120);
}
