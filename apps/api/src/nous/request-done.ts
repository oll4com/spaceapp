import { createHash } from "node:crypto";
import { z } from "zod";
import { holdCodeOf, nousClientContextSchema, nousMessageIdSchema, requestDonePayloadSchema, withHoldCode, type ClipboardItem, type NousRequestOutcome, type NousRequestStatus, type RequestDonePayload, type SpaceNotification } from "@space/contracts";
import type { NousRepository } from "@space/db";
import type { NotificationService } from "../notifications/service.js";
import { TICKET_IN_WORDS } from "./followups.js";
import { allNotifications, titleWords } from "./pane-notices.js";
import { LAB_TEST_RULE, phoneTestWaitClaim, waitsOnOperatorClaim } from "./pane-watch.js";
import type { TextRead } from "../text-classifier.js";
import type { NousTurnItem } from "./turn-items.js";
import { emitMakeEvent } from "../make-webhooks.js";
import { compareSemver } from "../app-version.js";
import { byShortId } from "./short-id.js";
import { sameQuestions, type OpenQuestion } from "./open-questions.js";
import { type RequestStatus, type RequestStatusCode, type RequestTransition, requestStatusOf, withRequestStatus } from "./request-status.js";
import { CLOSED_QUIETLY } from "../space-lines.js";

/** Internal provenance and delivery receipts survive conversation clearing, notification pruning and API restarts. */
export const REQUEST_DONE_NOTE_PREFIX = "request-done:";
// format: url (also an artifact id or an image's file path)
const LOOK = /^(?:https?:\/\/\S+|artifact:[\w-]{6,}|\S+\.(?:png|jpe?g|webp))$/i;
/** What kind of work a Done is, each with the proof that kind needs: Space asks for it by this field, never by the words of the request (Φ6 (40)). */
const doneProofSchema = z.array(z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("SCREEN").describe("Work the operator sees: a page, a view, a site or an app screen"),
    look: z.string().trim().regex(LOOK).describe("The real page you looked at this turn: the space_look or page URL, or the screenshot's artifact:… or image path") }),
  z.object({ kind: z.literal("BOX_ROUTES").describe("A Nous Cloud, box or app feature that needs server routes"),
    image: z.string().trim().regex(/^[\w.-]*\d[\w.-]*$/).describe("The live box image that carries them: its fast.N bundle or sandbox.version (space_ops_nous_cloud rollout.line); stable or the emulator is not their box") }),
  z.object({ kind: z.literal("APP_RELEASE").describe("A feature shipped in an app version (APK, iOS) that you did not see on its screen"),
    commit: z.string().trim().regex(/^[0-9a-f]{7,40}$/i).describe("The feature's commit the released tag contains (git tag --contains); a version, tag or APK hash proves only a release") }),
  z.object({ kind: z.literal("OTHER").describe("None of these kinds") })
])).min(1).optional().describe("Required on stable or dev: every kind of work in it, each with its proof");
export const requestDoneArgsSchema = requestDonePayloadSchema.omit({ planId: true }).extend({
  proof: doneProofSchema,
  plan: z.string().max(160).regex(/^clipboard:[A-Za-z0-9_-]+$/).optional(),
  id: z.string().trim().min(1).max(160).regex(/^[A-Za-z0-9:_-]+$/).optional().describe("Without a plan: the id of the operator message it answers (the [nous_msg:…] before it in \"Operator messages to answer\"). Keep it on retries in later turns; separate requests get separate ids.")
});
type Args = z.infer<typeof requestDoneArgsSchema>;
/** `messages`: the operator messages the plan names (nous_msg:…); only those of its turn are its requests (W51: Canislog's plan closed the Apify message of the same turn). */
type PlanMark = { planId: string; title: string; operatorTurn: string; messages?: string[]; reminded?: boolean };
/** How far back a Done record counts for the outcome check and the duplicate refusal (operator 31/10 00:07 BKK). */
const DONE_WINDOW_MS = 24 * 60 * 60 * 1000;
/** The share of `words` (at least two) found in `other`. */
export const overlap = (words: Set<string>, other: string | Set<string>) => {
  if (words.size < 2) return 0;
  const found = typeof other === "string" ? titleWords(other) : other;
  let shared = 0;
  for (const word of words) if (found.has(word)) shared += 1;
  return shared / words.size;
};
/** A stored message id (newId: 24 hex), maybe with its "-N" part: it needs no lookup. */
const FULL_MESSAGE_ID = /^nous_msg:[0-9a-f]{24}(?:-\d+)?$/;
/** What a short message id may look like: "nous_msg:99930fb0", the bare "99930fb0" (22/12 14:04Z), either with "-N". */
const SHORT_MESSAGE_ID = /^(nous_msg:[A-Za-z0-9_-]{6,}?|[0-9a-f]{6,24})(-\d+)?$/;
const payloadOf = (record: SpaceNotification) => record.payload as Partial<RequestDonePayload>;
/** The durable note that a request (its plan, id or turn) reached Done: it outlives the record's 30-day retention after Got it. */
export const requestDoneReceiptKey = (identity: string) => `${REQUEST_DONE_NOTE_PREFIX}sent:${createHash("sha256").update(identity).digest("hex")}`;

/**
 * An operator request Nous reported PENDING, open until a Done record or its later real outcome closes it (operator 31/10 10:17 BKK:
 * about 80 PENDING requests in 30 hours, most without an id or plan, and nothing brought them back, so finished ones never reached Done).
 */
export interface NousOpenRequest {
  /** `messageId` opened it; `messageIds` is set once another message merged into it, that one first, and stays when only one is left (`settle`). Read them with `requestMessageIds`: older notes have only `messageId`. */
  key: string; messageId: string | null; messageIds?: string[]; requestId?: string; summary: string; plan?: string; pane?: string; tickets?: string[];
  /** W47 step 2: the app release it waits on ("NOUS_ANDROID 0.5.0"); it looks finished once the operator writes from that version or newer. */
  release?: string;
  turnId: string; openedAt: string; reportedAt: string;
  /** The evidence of the last "looks finished" line Nous handled (its text, or the app release the operator wrote from): the same evidence comes once. */
  evidence?: string;
  /** When Nous handled that line: still open with no report, act or send since, it comes back after FINISHED_AGAIN_MS. */
  evidenceAt?: string;
  /** The last turn that acted on it (hold A, plan clipboard:ZWJJdBgHm64Z): a step sent naming it, its wait recorded. */
  actedAt?: string;
  /** R21-5: the closed or gone pane whose line Nous handled, and when: with no report, act or send since, it comes back after GONE_AGAIN_MS. */
  paneGone?: string; paneGoneAt?: string;
  /** The silence start (newest pane report or send) whose "pane silent" line Nous handled: the same silence comes once. */
  silentFrom?: string;
  /** Closed requests keep their note (nous_notes is class A): when and why it closed. */
  closedAt?: string; closedReason?: string;
  /** space_open_requests reopen: this close no longer counts; the note stays as the audit line. */
  /** Decision 38050 (13/11 1ff7a8b3): the latest work send naming the request; only its pane's done report after it counts. */
  sentAt?: string;
  reopenedAt?: string; reopenNote?: string;
  /** The fresh request a reopen opened: its message's older closes, receipts and Done records no longer count (requests.ts). */
  reopens?: boolean;
  /** Opened by a correction (20/11): a later complaint while it is open names it in repeats (space_nous_outcome's hold). */
  correction?: boolean;
  /** 27/11 (nous_msg:583c7629): a SELF/HELPER outcome reported with no Done record ("SELF at <iso>"): it stays open and comes back to Nous. */
  reportedDone?: string;
  /** Φ1.4: the status field and its changes (request-status.ts); notes before 21/12 have neither. */
  status?: RequestStatus; transitions?: RequestTransition[];
}
/** space_open_requests' close: one request a call (operator 9/11 nous_msg:a45dfd55: 35 closed in one call, 7 of the 20 "done" were not). */
export interface NousOpenRequestClose { key?: string; messageId?: string; outcome: "SELF" | "HELPER" | "OPERATOR" | "DROPPED"; note: string; byMessageId?: string; done?: boolean; where?: RequestDonePayload["where"]; verified?: string }
/** Per close item: closed (one or more open requests, or a message with none), already done or closed the same way, no open request, or refused. */
export interface NousCloseCounts { closed: number; alreadyDone: number; notOpen: number; errors: string[] }
/** An outcome as space_nous_outcome reports it, with the operator message it answers. */
export type NousReportedOutcome = NousRequestOutcome & { id?: string; plan?: string; pane?: string; tickets?: string[]; release?: string; answerOnly?: boolean; messageIds?: string[] };
export const OPEN_REQUEST_PREFIX = `${REQUEST_DONE_NOTE_PREFIX}open:`;
export const requestMessageIds = (entry: Pick<NousOpenRequest, "messageId" | "messageIds">): string[] => entry.messageIds ?? (entry.messageId ? [entry.messageId] : []);
/** One message's share of a request as its own note, and the request without it (null when it is the only one). What the opening message brought (its id, reopen, correction) stays with that message. */
function detach(entry: NousOpenRequest, messageId: string, at: string): { part: NousOpenRequest; rest: NousOpenRequest | null } {
  const others = requestMessageIds(entry).filter((id) => id !== messageId);
  if (!others.length) return { part: entry, rest: null };
  const of = (ids: string[]): NousOpenRequest => ({ ...entry, messageId: ids[0]!, messageIds: ids, ...(ids[0] === entry.messageId ? {} : { requestId: undefined, reopens: undefined, correction: undefined }) });
  return { part: { ...of([messageId]), key: `${OPEN_REQUEST_PREFIX}${createHash("sha256").update(`${messageId}|${entry.key}|${at}`).digest("hex").slice(0, 24)}` }, rest: of(others) };
}
/** Goal e803a663: a PENDING request with no pane, plan, ticket or release has no owner, so nothing brings its end back. */
export const ownerlessPending = (request: Pick<NousReportedOutcome, "outcome" | "pane" | "plan" | "tickets" | "release">): boolean =>
  request.outcome === "PENDING" && !request.pane && !request.plan && !request.tickets?.length && !request.release;
/**
 * The hold for an operator turn's PENDING requests that would open (bound to a message) with no owner; null when every one names one.
 * Held once per `once` key (the turn), so a request truly waiting on someone outside still records; its listing then names the next act.
 */
export function ownerlessPendingHold(requests: ReadonlyArray<NousReportedOutcome>, once: string, shown: Map<string, number>): { display: string; result: string } | null {
  const ownerless = shown.has(once) ? [] : requests.filter((request) => request.messageIds?.length && ownerlessPending(request));
  if (!ownerless.length) return null;
  shown.set(once, Date.now());
  return { display: `Held once: ${ownerless.length} PENDING request${ownerless.length === 1 ? "" : "s"} with no owner`,
    result: `${ownerless.map((request) => `- "${clipWords(request.summary, 160)}"`).join("\n")}\nA PENDING request names who moves it next: the pane doing it (pane), its plan, `
      + "its merge-queue tickets or the app release it waits on, so its end comes back to you. If no pane has it yet, send it to one now (space_send_to_pane) and name that pane; "
      + "if it waits on the operator's decision, it is OPERATOR. Only if none of these exists, report again unchanged (in this turn it passes). Nothing was recorded." };
}
/** A plan's pane silent this long is stalled (stalled-plans.ts NOUS_STALLED_SILENT_HOURS); an open request's is the same. */
export const PANE_SILENT_MS = 2 * 3_600_000;
/** Pane report statuses that wait on someone or end the work: such a pane is not silent. */
const PANE_HOLDS = new Set(["BLOCKED", "NEEDS_DECISION", "NEEDS_YOU", "WAITING", "QUESTION", "DONE", "FAILED"]);
const OPEN_DAILY_KEY = `${REQUEST_DONE_NOTE_PREFIX}open-daily`;
const OPEN_BACKFILL_KEY = `${REQUEST_DONE_NOTE_PREFIX}open-backfill`;
const OPEN_CLEANUP_KEY = `${REQUEST_DONE_NOTE_PREFIX}open-cleanup`;
const UNFINISHED_SWEEP_KEY = `${REQUEST_DONE_NOTE_PREFIX}unfinished-sweep`;
/** An open request with nothing new for this long comes back in the day's one batched line (and counts as "no act" in the REVIEW). */
export const OPEN_QUIET_MS = 6 * 3_600_000;
/** Response time 30/11 (nous_msg:912d62ca: its ticket live on stable 19:05Z, the line handled with no Done, Done 03:09Z): a spent "looks finished" line comes back hourly. */
const FINISHED_AGAIN_MS = 3_600_000;
/** 22/12: 18 of 38 requests told "lost its pane" since 8/12 stayed open over a day (up to 234 h); daily, since 8-hourly was too costly (21/11). */
const GONE_AGAIN_MS = 24 * 3_600_000;
const BACKFILL_MS = 7 * 86_400_000;
/** What shows a request looks finished; `client`: the app release the operator wrote from ("NOUS_ANDROID 0.6.7"). */
interface FinishEvidence { text: string; client?: string }
/** B2 (plan clipboard:ctLH0WLP19Wf, 30/11: 4e9fee56 pushed 3 times for one NOUS_ANDROID 0.6.7): another message from the same release is the same evidence. */
const evidenceFact = (evidence: FinishEvidence) => evidence.client ?? evidence.text;
/** Operator 19/12 (APK 0.7.4): a request waiting on an app release is not finished by its candidate, a pane's done or a ticket; only the operator writing from it. */
const awaitsRelease = (entry: Pick<NousOpenRequest, "release">, evidence: FinishEvidence) => Boolean(entry.release) && !evidence.client;
const RELEASE_NEXT = "if the candidate is built and proven, ask ONE RELEASE decision now (space_ask_operator action RELEASE_APPROVE, or the train's own when it carries it) unless one is open; if not, send its next step to the pane or project building it.";
const clipWords = (text: string, max: number) => text.length > max ? `${text.slice(0, max - 1)}…` : text;
/** A close's evidence: done's verified, DROPPED's reason, a reopen's note (operator 9/11 nous_msg:a45dfd55: closes judged from records only). */
export const CLOSE_EVIDENCE_MIN = 20;
/**
 * Operator rule 31/10 (STRICT) and ~8 of the 59 corrections 11-14/11 (bulk DROPPED, "already done" unchecked): a done close names something
 * checkable: a merge-queue ticket, a Space id (artifact:, nous_msg:, pane:, clipboard:, notification:...), a commit or message hash, a URL, route or path, or an image file.
 */
export function checkableEvidence(text: string): boolean {
  // format: id-prefix (also a ticket id, URL, route or file path, git hash and image file)
  return /\bq-\d{8}-\d{6}-[0-9a-f]{4}\b|https?:\/\/\S+|(?:^|\s)\/[A-Za-z][\w/.?=&%-]+|\b[a-z][a-z_]{1,24}:[A-Za-z0-9][A-Za-z0-9_-]{5,}|\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b|\.(png|jpe?g|webp)\b/i.test(text);
}
export const CHECKABLE_HINT = "Name what you checked so anyone can check it again: the ticket (q-…) live on stable, the artifact or message id, the commit, the URL or route, or the screenshot's file or artifact id, and what it showed.";
/**
 * Three Dones the operator found not done: a product page never looked at (14/11 nous_msg:53161b99), routes their box image did not carry (30/11),
 * and an APK release without its feature (7/12 nous_msg:04acac63).
 */
export const PROOF_HINT = "proof names every kind of work in this request: SCREEN with look (the page you took this turn with space_look, or the screenshot of the browser pane that did the work: its artifactId), "
  + "BOX_ROUTES with image, APP_RELEASE with commit, else OTHER.";
/** Slice 35 (×19 REFUSED in 7 days, e.g. "AWS sign-in shows a white page" closed as no longer needed): a request no page work finished is not Done; its close needs no screenshot. */
export const uiDropHint = (messageId?: string) => "No page was fixed or built (it is no longer wanted, or it ended another way)? Then it is not Done: "
  + `space_open_requests {close: [{messageId: "${messageId ?? "nous_msg:…"}", outcome: "DROPPED", note: "why it is no longer wanted"}]} closes it with no screenshot.`;

// Operator 26/11 (nous_msg:3055345176be403e8e2b169f): notification:91b298a0 reached Done at 05:39 UTC while its draft held "[CONFIRM month/year]" and
// its summary said «Μένει να συμπληρώσεις … και να τη στείλεις από το Upwork»; the operator found it only by chance. Unfinished work is a Needs you, never Done.
const UNFINISHED_QUESTION = "The text is a note that a request is done: what was done and what was verified, in English or Greek. Is something of the request still unfinished? Answer with the one sentence, word for word, "
  + "that names a placeholder nobody filled ([CONFIRM month/year], [name], TODO, TBD) or a step of this request the reader must still do before it is complete (\"send it yourself from the site\", «μένει να το στείλεις»); null when there is none. "
  + "Only these two count. Not unfinished: a placeholder that was filled or removed, a step that another person, an agent, a schedule or a separate task will do, waiting for a third party's reply, an optional suggestion, "
  + "how to use what was made, a question that was only answered, a value hidden on purpose (<number>, ***).";
const PLACEHOLDER_QUESTION = "The text is a file: a draft about to be sent, or a document. Answer with the first line, word for word, that holds a placeholder nobody filled ([CONFIRM month/year], [client name], TODO, TBD); null when there is none. "
  + "Not one: a link or footnote in brackets, a checkbox, a template's merge field ({{first_name}}), code, a word like \"todo\" in Spanish, a list of future work.";
/** Files a Done names: Agent Files, Mail reviews and absolute or ~/agent-workspace text paths (files.ts decisionFiles reads them inside its allowed roots only). */
// format: file-path
export const LINKED_FILE = /\b(?:artifact|mailrev):[A-Za-z0-9_-]{6,}|(?<![\w/.-])(?:\/(?:home|srv)\/|~\/agent-workspace\/)[\w./-]+\.(?:md|txt|html?|eml)\b/g;
/** The sentence of `text` with an unfilled placeholder or, outside a file, a step left to the operator; null when it has none, undefined when the model did not read it. */
export async function unfinishedLine(read: TextRead | undefined, text: string, file = false): Promise<string | null | undefined> {
  const answer = await read?.({ name: "unfinished_line", question: file ? PLACEHOLDER_QUESTION : UNFINISHED_QUESTION, text, parse: z.object({ line: z.string().nullable() }),
    schema: { type: "object", additionalProperties: false, required: ["line"], properties: { line: { type: ["string", "null"] } } } }).catch(() => null);
  return answer ? answer.line?.trim() || null : undefined;
}

/**
 * The operator message an outcome answers: the one Nous named (a "-N" suffix is one of several requests in it), else the oldest the turn answers.
 * Operator 31/10 10:17 BKK: each request is bound to the operator message it answers; a PENDING one stays open until something closes it.
 */
export function outcomeMessageIds(id: string | undefined, replyTo: readonly string[]): string[] {
  const named = id?.replace(/-\d+$/, "");
  return named && nousMessageIdSchema.safeParse(named).success ? [named] : replyTo.slice(0, 1);
}
/** The text a send, a brief, an execute prompt or a new plan gives its pane or plan; null for every other act. */
function dispatchText(act: { name: string; args: Record<string, unknown> }): string | null {
  const { name, args } = act;
  if (name === "space_send_to_pane" || name === "space_copilot_brief") return String(args.text ?? "");
  if (name === "space_plan_create") return `${String(args.title ?? "")}\n${String(args.text ?? "")}`;
  if (name !== "space_execute" || !Array.isArray(args.actions)) return null;
  const prompts = (args.actions as Array<Record<string, unknown>>).filter((action) => action.kind === "pane" && action.operation === "prompt");
  return prompts.length ? prompts.map((action) => String(action.text ?? "")).join("\n") : null;
}
/**
 * Operator 6/11 nous_msg:2c610048 (a spaceship background answered as a question and never done): the answerOnly outcomes whose message this
 * turn sent work for, i.e. a successful send, brief, execute prompt or new plan naming the message (its id or its first 8 characters), or any
 * of them in a turn answering only that message. Their summaries; a dispatched task is PENDING, never an answered question.
 */
// shortcut: with several messages a dispatch counts only when its text names the message id (first 8 hex), upgrade when dispatch tools carry messageId.
export function dispatchedAnswerOnly(requests: ReadonlyArray<{ summary: string; id?: string; answerOnly?: boolean }>,
  acts: ReadonlyArray<{ name: string; args: Record<string, unknown>; ok: boolean }>, replyTo: readonly string[]): string[] {
  const texts = acts.flatMap((act) => { const text = act.ok ? dispatchText(act) : null; return text === null ? [] : [text]; });
  if (!texts.length) return [];
  return requests.filter((request) => request.answerOnly && outcomeMessageIds(request.id, replyTo).some((id) =>
    replyTo.length === 1 && replyTo[0] === id || texts.some((text) => text.includes(id.slice(0, "nous_msg:".length + 8)))))
    .map((request) => request.summary);
}
/** 23/12 (nous_msg:f357dc15, lost 8 days): the answerOnly outcomes of a turn that saved a new clipboard note, maybe a proposal for work nobody started. */
export const savedAnswerOnly = (requests: ReadonlyArray<{ summary: string; answerOnly?: boolean }>, acts: ReadonlyArray<{ name: string; args: Record<string, unknown>; ok: boolean }>): string[] =>
  acts.some((act) => act.ok && act.name === "space_clipboard_note" && !act.args.item) ? requests.filter((request) => request.answerOnly).map((request) => request.summary) : [];
// Each note parsed once per text (CPU report 12/11: a Requests derive parsed every open-request note six times, ~60 ms a call). Callers get
// shallow copies, so a nested value (tickets) is shared with the cache and must not be changed in place.
const parsedRequests = new Map<string, { text: string; entry: NousOpenRequest | null }>();
function requestsOf(notes: Array<{ key: string; text: string }>, closed: boolean | "REOPENED"): NousOpenRequest[] {
  return notes.flatMap((note) => {
    if (!note.key.startsWith(OPEN_REQUEST_PREFIX)) return [];
    let parsed = parsedRequests.get(note.key);
    if (parsed?.text !== note.text) {
      let entry: NousOpenRequest | null = null;
      try { entry = JSON.parse(note.text) as NousOpenRequest; } catch { /* a note that does not parse is no request */ }
      parsed = { text: note.text, entry: typeof entry?.summary === "string" ? entry : null };
      parsedRequests.set(note.key, parsed);
    }
    const entry = parsed.entry;
    const status = entry ? requestStatusOf(entry) : null;
    return entry && (closed === "REOPENED" ? status === closed : closed ? status === "CLOSED" || status === "DONE" : status === "OPEN") ? [{ ...entry, key: note.key }] : [];
  });
}
export const openRequestsOf = (notes: Array<{ key: string; text: string }>) => requestsOf(notes, false);
/** 22/12: the sweep's requests: the open ones and, past OPEN_QUIET_MS, every Not done message, which has no open request (nous_msg:fe056c6f, 9 days with no act). */
export const sweptRequestsOf = (notes: Array<{ key: string; text: string }>, notDone: ReadonlyArray<{ messageId: string; text: string; createdAt: string }>, now: number): NousOpenRequest[] => [...openRequestsOf(notes),
  ...notDone.filter(({ createdAt }) => now - Date.parse(createdAt) >= OPEN_QUIET_MS).map(({ messageId, text, createdAt }) => ({ key: messageId, messageId, summary: text || "Files only", turnId: "", openedAt: createdAt, reportedAt: createdAt }))];
/** The panes that work on an open operator request: Space Gateway never holds their requests (operator rule 31/10, plan clipboard:DotwYXVD2N3n). */
export const priorityPanesOf = (notes: Array<{ key: string; text: string }>) =>
  [...new Set(openRequestsOf(notes).flatMap((entry) => entry.pane && /^pane:[A-Za-z0-9_-]{1,64}$/.test(entry.pane) ? [entry.pane] : []))];
export const closedRequestsOf = (notes: Array<{ key: string; text: string }>) => requestsOf(notes, true);
/** Each operator message's latest reopen (its fresh request's openedAt): what closed or recorded it before then no longer counts. */
export function reopenedAtOf(notes: Array<{ key: string; text: string }>): Map<string, string> {
  const at = new Map<string, string>();
  for (const entry of [...requestsOf(notes, false), ...requestsOf(notes, true)]) {
    if (entry.reopens && entry.messageId && entry.openedAt > (at.get(entry.messageId) ?? "")) at.set(entry.messageId, entry.openedAt);
  }
  return at;
}
/** D: the open requests with no outcome and no act for OPEN_QUIET_MS (the REVIEW's "no act for 6 h"). */
export const quietRequestsOf = (notes: Array<{ key: string; text: string }>, now: number) =>
  openRequestsOf(notes).filter((entry) => now - Date.parse([entry.reportedAt, entry.actedAt ?? ""].sort().at(-1)!) >= OPEN_QUIET_MS);
/** The q-… tickets of a pane's reports since `since`: their --ticket and those their text names. */
export const reportedTickets = (reports: ReadonlyArray<{ at: string; ticket?: string | null; summary: string; body?: string | null }>, since: string): string[] =>
  reports.filter((report) => report.at >= since).flatMap((report) => [...(report.ticket ? [report.ticket] : []), ...`${report.summary} ${report.body ?? ""}`.match(new RegExp(TICKET_IN_WORDS.source, "g")) ?? []]);
/** The same request: its plan, a shared ticket, its exact id (in a merged request not with another plan: a message may ask for two works), or 60 % of its words. */
function sameRequest(entry: NousOpenRequest, ref: { summary: string; id?: string; plan?: string; tickets?: string[] }, text = ref.summary): boolean {
  return (ref.plan !== undefined && entry.plan === ref.plan) || (ref.tickets ?? []).some((ticket) => entry.tickets?.includes(ticket))
    || (ref.id !== undefined && (ref.id === entry.requestId || requestMessageIds(entry).includes(ref.id)) && !(requestMessageIds(entry).length > 1 && entry.plan && ref.plan)) || overlap(titleWords(entry.summary), text) >= 0.6;
}
const recordLine = (record: SpaceNotification) => `notification ${record.id} (${record.createdAt.slice(0, 16).replace("T", " ")} UTC, "${String(payloadOf(record).request ?? record.body).slice(0, 120)}")`;

/**
 * W47 step 2 (Open requests −90: six waited on a Nous app release with no link): the operator message since `since` written from `release`'s
 * app ("NOUS_ANDROID 0.5.0") at that version or newer. Each check reads only what came since the last one, less 10 minutes (created_at is
 * the insert's transaction start, requests.ts); a found one is kept.
 */
export function createReleaseShipped(repository: Pick<NousRepository, "listOperatorMessages">) {
  const checks = new Map<string, { from: string; shipped: Required<FinishEvidence> | null }>();
  return async (owner: string, release: string, since: string): Promise<Required<FinishEvidence> | null> => {
    const key = `${owner}|${release}|${since}`;
    const known = checks.get(key) ?? { from: since, shipped: null };
    if (known.shipped) return known.shipped;
    const [app, version] = release.split(" ") as [string, string];
    const rows = [];
    for (let before: string | undefined; ;) {
      const page = await repository.listOperatorMessages(owner, { since: known.from, ...(before ? { before } : {}), limit: 500 });
      rows.push(...page);
      if (page.length < 500) break;
      before = page.at(-1)!.id;
    }
    const hit = rows.map((message) => ({ message, client: nousClientContextSchema.safeParse(message.meta?.client).data }))
      .find(({ client }) => client?.app === app && client.version !== undefined && compareSemver(client.version, version) >= 0);
    const client = `${app} ${hit?.client!.version}`;
    const shipped = hit ? { client, text: `the operator wrote from ${client} at ${hit.message.createdAt.slice(0, 16).replace("T", " ")} UTC (${hit.message.id})` } : null;
    checks.set(key, { from: rows[0] ? new Date(Math.max(Date.parse(since), Date.parse(rows[0].createdAt) - 600_000)).toISOString() : known.from, shipped });
    return shipped;
  };
}

export function createNousRequestDone(deps: {
  notes: Pick<NousRepository, "listNotes" | "setNote" | "listTurnFacts" | "listAnswerLinks" | "getNote" | "getMessage">;
  notifications: Pick<NotificationService, "list" | "raise"> & Partial<Pick<NotificationService, "setStatus">>;
  plan(owner: string, id: string): Promise<ClipboardItem | null>;
  /** Reads whether a Done's note, or a file it names, is unfinished. */
  read?: TextRead | undefined;
  /** The text of files a Done names (artifact:, mailrev:, paths; files.ts decisionFiles), null for an unreadable or binary one. */
  fileTexts?(owner: string, refs: string[]): Promise<Array<string | null>>;
  /** One Needs you question with no plan (a Nous decision: an open one with the same title is that one); its id. */
  askOperator?(owner: string, ask: { title: string; body: string; recommendation: string; refs: { files?: string[]; notificationId?: string } }): Promise<string>;
  /** Every question that waits for the operator now (open-questions.ts). */
  openQuestions?(owner: string): Promise<OpenQuestion[]>;
  /** A plan whose Done was refused because it waits on the operator: open, under 100 %, waitsOn OPERATOR, so its Needs you item rises (plan-needs-you.ts). */
  holdForOperator?(owner: string, plan: ClipboardItem, what: string): Promise<void>;
  notice(owner: string, key: string, line: string, onDone?: () => Promise<void>, options?: { onDiscard?: () => Promise<void>; items?: NousTurnItem[] }): Promise<void>;
  /** The pane's done or failed report since `since` ("Andy reported done: …"), null when it has none. */
  paneFinished?(owner: string, paneId: string, since: string): Promise<string | null>;
  /** R21-5: false when the pane is closed or gone, null when it cannot be read now. */
  paneOpen?(paneId: string): Promise<boolean | null>;
  /** The pane's newest report (any source, heartbeats too), null when it has none. */
  paneLastReport?(owner: string, paneId: string): Promise<{ at: string; status: string } | null>;
  /** The real pane of a CLI session whose id was bound as "pane:<session id>" (15/11 false "lost its pane"), else null. */
  sessionPane?(paneId: string): Promise<string | null>;
  /** The q-… tickets the pane's reports since `since` name (their --ticket or their text). */
  paneTickets?(owner: string, paneId: string, since: string): Promise<string[]>;
  /** DONE Engineer Copilot projects: their sourceRef (nous_msg:<id>, maybe "#part") and the tickets they shipped. */
  doneProjects?(owner: string): Promise<Array<{ id?: string; sourceRef: string | null; tickets: string[] }>>;
  /** The ticket deployed and its commit is on stable's main. */
  ticketOnStable?(ticketId: string): Promise<boolean>;
  /** The operator message since `since` written from `release`'s app at that version or newer (`client` "NOUS_ANDROID 0.5.1"), else null. */
  releaseShipped?(owner: string, release: string, since: string): Promise<Required<FinishEvidence> | null>;
  /** A merge-queue ticket's summary ("Promote dev …"), null when it is not found. */
  isPromotion?(ticketId: string): Promise<boolean>;
  /** The Requests tab's status of these operator messages, judged without their open requests (requests.ts). */
  requestStatus?(owner: string, messageIds: string[]): Promise<Map<string, NousRequestStatus>>;
  /** The operator messages a superior Nous sent over Space Link (v2 step 9b): Nous never drops them. */
  superiorCommands?(owner: string): Promise<Set<string>>;
  now?: () => number;
}) {
  // Calls in concurrent Nous turns cannot both produce a receipt or overwrite a plan's reminder mark.
  const locks = new Map<string, Promise<unknown>>();
  async function serial<T>(owner: string, work: () => Promise<T>): Promise<T> {
    const next = (locks.get(owner) ?? Promise.resolve()).catch(() => undefined).then(work);
    locks.set(owner, next);
    try { return await next; } finally { if (locks.get(owner) === next) locks.delete(owner); }
  }
  const receiptKey = requestDoneReceiptKey;
  /** The operator's own words of an open request: its `summary` is Nous's latest state line, which any later turn rewrites. */
  async function words(owner: string, entry: Pick<NousOpenRequest, "messageId" | "messageIds">): Promise<string> {
    const messages = await Promise.all(requestMessageIds(entry).map((id) => deps.notes.getMessage(owner, id)));
    return messages.flatMap((message) => message ? [message.content] : []).join("\n");
  }
  /** A short id as its message's full id ("-N" kept), as given when it names no message; one that names several is refused (AMBIGUOUS_REF). */
  // Concurrent lookups share one derive (requests.ts), so callers need no batch.
  async function fullId(owner: string, id: string): Promise<string> {
    const short = FULL_MESSAGE_ID.test(id) ? null : SHORT_MESSAGE_ID.exec(id);
    if (!short || !deps.requestStatus) return id;
    const ref = short[1]!.startsWith("nous_msg:") ? short[1]! : `nous_msg:${short[1]}`;
    const found = [...(await deps.requestStatus(owner, [ref])).keys()];
    const messageId = found.includes(ref) ? ref : byShortId(found.map((item) => ({ id: item })), ref)?.id;
    if (messageId) return `${messageId}${short[2] ?? ""}`;
    if (found.length > 1) throw withHoldCode(new Error(`${id} names ${found.length} operator messages (${found.join(", ")}): give the full id. Nothing was recorded or closed.`), "AMBIGUOUS_REF");
    return id;
  }
  const marks = async (owner: string) => new Map((await deps.notes.listNotes(owner)).map((note) => [note.key, note.text]));
  const now = () => deps.now?.() ?? Date.now();
  const recent = async (owner: string, windowMs = DONE_WINDOW_MS) => {
    const since = now() - windowMs;
    const records: SpaceNotification[] = [];
    for (let before: string | undefined, page = 0; page < 10; page += 1) {
      const batch = await deps.notifications.list(owner, { status: "ALL", source: "NOUS", kind: "REQUEST_DONE", limit: 200, ...(before ? { before } : {}) });
      records.push(...batch.filter((record) => Date.parse(record.createdAt) >= since));
      if (batch.length < 200 || Date.parse(batch.at(-1)!.createdAt) < since) break;
      before = batch.at(-1)!.createdAt;
    }
    return records;
  };
  const doneMatches = (record: SpaceNotification, request: { summary: string; id?: string; plan?: string }) => {
    const earlier = payloadOf(record);
    return (request.plan !== undefined && (earlier.planId === request.plan || record.dedupeKey === `nous:done:${request.plan}`))
      || (request.id !== undefined && record.dedupeKey === `nous:done:${request.id}`)
      || overlap(titleWords(request.summary), `${earlier.request ?? ""} ${earlier.summary ?? ""}`) >= 0.6;
  };
  // The stored note, not the caller's copy, is the status a change starts from (a held Done saves the copy it read before its close).
  const save = async (owner: string, entry: NousOpenRequest, code: RequestStatusCode = "OPENED") => {
    const { key, ...rest } = entry;
    // Without getNote (a repository stub) the copy's own status stands in for the stored one.
    const stored = deps.notes.getNote ? await deps.notes.getNote(owner, key) : undefined;
    let prior: NousOpenRequest | null = stored === undefined && entry.status ? entry : null;
    try { if (stored) prior = JSON.parse(stored.text) as NousOpenRequest; } catch { /* a note that does not parse is no request */ }
    return deps.notes.setNote(owner, key, JSON.stringify(withRequestStatus(prior, rest, code, new Date(now()).toISOString())));
  };
  /** Never a delete: the note stays with its data, marked closed. */
  const close = (owner: string, entry: NousOpenRequest, reason: string, code: RequestStatusCode) => save(owner, { ...entry, closedAt: new Date(now()).toISOString(), closedReason: clipWords(reason, 300) }, code);
  /**
   * One reported outcome against the open requests: a PENDING one opens (or refreshes the same open request); only a SELF/HELPER that is not
   * answerOnly removes it (reported() then closes it only with a Done record); OPERATOR and answerOnly refresh it. An operator turn's PENDING bound
   * to an operator message opens one, another turn's only when it names that message's id (31/10: the backfill opened 478 from bare inbox turns).
   */
  function apply(open: NousOpenRequest[], item: NousReportedOutcome, turnId: string, at: string, operatorTurn: boolean): { write?: NousOpenRequest; remove?: NousOpenRequest } {
    const messageId = item.messageIds?.[0] ?? null;
    const match = open.find((entry) => (messageId === null || entry.messageId === null || requestMessageIds(entry).includes(messageId) || entry.plan === item.plan) && sameRequest(entry, item));
    if (item.outcome !== "PENDING") {
      if (!match) return {};
      // Operator 7/12 (nous_msg:04acac63, 46 requests gone): "waits on you" (OPERATOR) and an answer (answerOnly) are not an end; the request stays open.
      if (item.outcome === "OPERATOR" || item.answerOnly) {
        const kept = { ...match, reportedAt: at };
        open[open.indexOf(match)] = kept;
        return { write: kept };
      }
      open.splice(open.indexOf(match), 1);
      return { remove: match };
    }
    // Operator 7/12 (80 PENDING operator messages with no request): a PENDING that names its operator message opens in any turn (an Inbox or goal batch too).
    const binds = messageId !== null && (operatorTurn || item.id?.startsWith("nous_msg:"));
    if (!match && !binds) return {};
    const ids = match ? requestMessageIds(match) : [];
    const merged = binds && !ids.includes(messageId) ? [...ids, messageId] : ids;
    const tickets = [...new Set([...(match?.tickets ?? []), ...(item.tickets ?? [])])];
    const entry: NousOpenRequest = match
      ? { ...match, ...(merged.length > ids.length ? { messageId: merged[0]!, messageIds: merged } : {}), summary: item.summary, reportedAt: at, ...(item.plan ? { plan: item.plan } : {}), ...(item.pane ? { pane: item.pane } : {}), ...(tickets.length ? { tickets } : {}),
        ...(item.release ? { release: item.release } : {}) }
      : { key: `${OPEN_REQUEST_PREFIX}${createHash("sha256").update(`${messageId ?? turnId}|${item.summary}|${at}`).digest("hex").slice(0, 24)}`, messageId,
        ...(item.id ? { requestId: item.id } : {}), summary: item.summary, ...(item.plan ? { plan: item.plan } : {}), ...(item.pane ? { pane: item.pane } : {}),
        ...(tickets.length ? { tickets } : {}), ...(item.release ? { release: item.release } : {}), ...(item.correction ? { correction: true } : {}), turnId, openedAt: at, reportedAt: at };
    if (match) open[open.indexOf(match)] = entry; else open.push(entry);
    return { write: entry };
  }
  // A line waiting in Nous's inbox is not sent again each minute (a re-sent line restarts the inbox's batch window).
  const inFlight = new Set<string>();
  async function nudge(owner: string, key: string, line: string, onDone: () => Promise<void>, items?: NousTurnItem[]) {
    if (inFlight.has(key)) return;
    inFlight.add(key);
    await deps.notice(owner, key, line, async () => { inFlight.delete(key); await onDone(); }, { onDiscard: async () => { inFlight.delete(key); }, ...(items ? { items } : {}) });
  }
  async function evidenceOf(owner: string, entry: NousOpenRequest, projects?: Array<{ id?: string; sourceRef: string | null }>): Promise<FinishEvidence | null> {
    const plan = entry.plan ? await deps.plan(owner, entry.plan).catch(() => null) : null;
    if (plan && (plan.progressPercentage >= 100 || plan.executionStatus === "COMPLETED")) return { text: `plan ${plan.id} is ${plan.progressPercentage}% (${plan.executionStatus.toLowerCase()})` };
    const pane = entry.pane && deps.paneFinished ? await deps.paneFinished(owner, entry.pane, entry.sentAt ?? entry.openedAt).catch(() => null) : null;
    // 15/11 (plan OH_RK32of0w4): a pane's done is on dev; the request comes back when its ticket, or one the pane's report names (no plan), reaches stable.
    const named = pane && !entry.plan ? pane.match(new RegExp(TICKET_IN_WORDS.source, "g")) ?? [] : [];
    for (const ticket of new Set([...(entry.tickets ?? []), ...named])) if (await deps.ticketOnStable?.(ticket).catch(() => false)) return { text: `ticket ${ticket} is live on stable` };
    const shipped = entry.release ? await deps.releaseShipped?.(owner, entry.release, entry.openedAt).catch(() => null) : null;
    if (shipped) return shipped;
    // Operator 19/12 (APK 0.7.4 built 15:49Z, released the next day): the worker's DONE project is the candidate; the lead's triage "done" came first.
    const ids = requestMessageIds(entry);
    const project = ids.length ? (projects ?? await deps.doneProjects?.(owner).catch(() => []) ?? []).find((item) => ids.includes(item.sourceRef?.split("#")[0] ?? "")) : undefined;
    const others = ids.filter((id) => id !== project?.sourceRef?.split("#")[0]);
    if (project) return { text: `Engineer Copilot project ${project.id ?? `for ${project.sourceRef}`} is DONE${others.length ? ` for ${project.sourceRef} only: close it by that messageId, not by key; ${others.join(", ")} may still be open work` : ""}` };
    const text = pane ?? (entry.reportedDone ? `you reported it ${entry.reportedDone} but no Done record names it: check it and record its Done` : null);
    return text ? { text } : null;
  }
  /** Response time 30/11 (6 Dones >6 h): tickets the request's pane reported since it got the work are bound to it, so the first promote carrying one says it looks finished; a plan's proof stays the plan. */
  // Response time 7/12 (Dones >6 h: ab87439e 12.3 h, c8392818 7.8 h): work briefed to the Engineer Copilot shipped from its worker, not the request's
  // pane, so a DONE project citing the request's message binds its tickets too.
  async function bindTickets(owner: string, entry: NousOpenRequest, projects: Array<{ sourceRef: string | null; tickets: string[] }>): Promise<NousOpenRequest> {
    if (entry.plan) return entry;
    // One message's shipped tickets prove nothing for the others merged with it.
    const ids = requestMessageIds(entry);
    const shipped = projects.filter((project) => ids.length === 1 && project.sourceRef?.split("#")[0] === ids[0]).flatMap((project) => project.tickets);
    const reported = [...shipped, ...entry.pane && deps.paneTickets ? await deps.paneTickets(owner, entry.pane, entry.sentAt ?? entry.openedAt).catch(() => []) : []];
    const fresh = [...new Set(reported)].filter((ticket) => !entry.tickets?.includes(ticket));
    if (!fresh.length) return entry;
    const bound = { ...entry, tickets: [...(entry.tickets ?? []), ...fresh] };
    await save(owner, bound);
    return bound;
  }
  /** Once: every operator turn's PENDING outcome of the last 7 days with no Done record opens, bound to its turn's operator message; later outcomes close as today. */
  async function backfill(owner: string): Promise<void> {
    const since = new Date(now() - BACKFILL_MS).toISOString();
    const [turns, answers, done, notes] = await Promise.all([deps.notes.listTurnFacts(owner, since), deps.notes.listAnswerLinks(owner, since), recent(owner, BACKFILL_MS), deps.notes.listNotes(owner)]);
    const turnMessages = new Map(answers.filter((answer) => answer.turnId && answer.replyTo.length && !answer.interim).map((answer) => [answer.turnId!, answer.replyTo]));
    const open = openRequestsOf(notes);
    const writes = new Map<string, NousOpenRequest>();
    const removes = new Map<string, NousOpenRequest>();
    for (const turn of turns) for (const item of turn.outcomes) {
      const bound = { ...item, messageIds: item.messageIds ?? (turnMessages.get(turn.turnId) ?? []).slice(0, 1) };
      if (item.outcome === "PENDING" && done.some((record) => doneMatches(record, item))) continue;
      const change = apply(open, bound, turn.turnId, turn.endedAt, turn.reason === "OPERATOR");
      // Operator 7/12: a SELF/HELPER with no Done record does not close (as reported()).
      if (change.remove && !done.some((record) => doneMatches(record, item) || doneMatches(record, change.remove!))) { open.push(change.remove); change.write = change.remove; delete change.remove; }
      if (change.remove) {
        const { part, rest } = await settle(owner, change.remove, bound.messageIds[0], item.plan, turn.endedAt);
        if (rest) { open.push(rest); change.write = rest; }
        if (part) change.remove = part; else delete change.remove;
      }
      if (change.write) { writes.set(change.write.key, change.write); removes.delete(change.write.key); }
      if (change.remove) { const opened = writes.delete(change.remove.key); if (!opened) removes.set(change.remove.key, change.remove); }
    }
    for (const entry of writes.values()) await save(owner, entry);
    for (const entry of removes.values()) await close(owner, entry, `outcome reported in the backfill`, "OUTCOME_REPORTED");
    await deps.notes.setNote(owner, OPEN_BACKFILL_KEY, new Date(now()).toISOString());
  }
  /**
   * Once, after the first backfill (31/10: 478 opened, most of them decision, inbox and standing turns' long finished): closes, silently,
   * every open request with no operator message or opened by another turn kind, and every backfilled one whose message the Requests tab
   * reads as done or answered.
   */
  async function cleanup(owner: string, backfilledAt: string | undefined): Promise<void> {
    const open = openRequestsOf(await deps.notes.listNotes(owner));
    const since = open.reduce((first, entry) => entry.openedAt < first ? entry.openedAt : first, new Date(now()).toISOString());
    const reasons = new Map((await deps.notes.listTurnFacts(owner, new Date(Date.parse(since) - 86_400_000).toISOString())).map((turn) => [turn.turnId, turn.reason]));
    const kept: NousOpenRequest[] = [];
    for (const entry of open) {
      const reason = reasons.get(entry.turnId);
      if (entry.messageId === null || (reason !== undefined && reason !== "OPERATOR")) await close(owner, entry, "backfill: not an operator request", "NOT_OPERATOR");
      else if (backfilledAt && entry.openedAt <= backfilledAt) kept.push(entry);
    }
    const statuses = kept.length && deps.requestStatus ? await deps.requestStatus(owner, [...new Set(kept.flatMap(requestMessageIds))]) : new Map<string, NousRequestStatus>();
    for (const entry of kept) {
      const states = requestMessageIds(entry).map((id) => statuses.get(id));
      if (states.every((status) => status === "DONE" || status === "ANSWERED")) await close(owner, entry, "already done", states.includes("ANSWERED") ? "ALREADY_ANSWERED" : "ALREADY_DONE");
    }
    await deps.notes.setNote(owner, OPEN_CLEANUP_KEY, new Date(now()).toISOString());
  }

  /**
   * What a finished work ends of a request: all of it, unless several messages were merged into it (22/12: 13 in a week, all by a shared plan, often for
   * other work). Then only its completed plan ends it whole; else the named message's part (`part`), and `rest` stays open for the others.
   */
  async function settle(owner: string, entry: NousOpenRequest, messageId: string | undefined, planId: string | undefined, at: string): Promise<{ part: NousOpenRequest | null; rest: NousOpenRequest | null }> {
    if (!entry.messageIds) return { part: entry, rest: null };
    const plan = planId && planId === entry.plan ? await deps.plan(owner, planId).catch(() => null) : null;
    if (plan && (plan.progressPercentage >= 100 || plan.executionStatus === "COMPLETED")) return { part: entry, rest: null };
    const named = messageId === entry.requestId ? entry.messageId : messageId;
    return named && entry.messageIds.includes(named) ? detach(entry, named, at) : { part: null, rest: entry };
  }

  const openPlan = async (owner: string, id: string | undefined): Promise<ClipboardItem | null> => {
    const plan = id ? await deps.plan(owner, id).catch(() => null) : null;
    return plan && plan.progressPercentage < 100 && plan.executionStatus !== "COMPLETED" ? plan : null;
  };
  const namedBy = (args: Args, origin?: string) => (args.id ?? origin)?.replace(/-\d+$/, "");
  /** Whether a Done ENDS an open request, only SHARES its ticket with it, or is not about it. */
  function doneReach(entry: NousOpenRequest, args: Args, origin?: string): "ENDS" | "SHARES" | null {
    const text = `${args.request} ${args.summary}`, named = namedBy(args, origin), ids = requestMessageIds(entry);
    const own = { summary: args.summary, ...(args.id ? { id: args.id } : {}), ...(args.plan ? { plan: args.plan } : {}) };
    if (!sameRequest(entry, { ...own, ...(args.tickets ? { tickets: args.tickets } : {}) }, text)) return null;
    return (args.id || args.plan) && ids.length && !(named && ids.includes(named)) && !sameRequest(entry, own, text) ? "SHARES" : "ENDS";
  }

  /**
   * A Done record closes the open requests it matches: id, plan, a shared ticket, or 60 % of the open request's words in its request and summary.
   * 23/12 (nous_msg:e5dcac0f, lost 13 days): a ticket carries several requests, so a Done naming its id or plan never closes another message's by ticket alone.
   * Returns a line naming the other messages of merged requests: those that stay open, and those a completed plan closed too.
   */
  async function closeOpen(owner: string, args: Args, origin?: string): Promise<string> {
    const left: string[] = [], ended: string[] = [];
    const named = namedBy(args, origin);
    for (const entry of openRequestsOf(await deps.notes.listNotes(owner))) {
      const reach = doneReach(entry, args, origin);
      if (reach) {
        const ids = requestMessageIds(entry);
        // State lines repeat ("Step sent to Mira/Cody"), so alike words never end another message's request on an open plan.
        if (reach === "SHARES" || (ids.length && !(named && ids.includes(named)) && await openPlan(owner, entry.plan))) { left.push(...ids); continue; }
        const { part, rest } = await settle(owner, entry, named, args.plan, new Date(now()).toISOString());
        if (part) await close(owner, part, "recorded in Done", "RECORDED_IN_DONE");
        if (rest) left.push(...requestMessageIds(rest));
        else if (part && requestMessageIds(part).length > 1) ended.push(...requestMessageIds(part).filter((id) => id !== named));
        if (part && rest) await save(owner, rest);
      }
    }
    return (ended.length ? ` Its completed plan also closed: ${ended.join(", ")}. Reopen any whose own words are not done (space_open_requests).` : "")
      + (left.length ? ` Still open, asked in the same request or sharing its ticket: ${left.join(", ")}. Check each one's own words; close it by its messageId (space_open_requests) once it is done too.` : "");
  }

  /** The unfinished line of a Done's summary or verified text, else of a file they name ("artifact:…: [CONFIRM …]"), and the files named. */
  async function unfinishedOf(owner: string, texts: Array<string | undefined>): Promise<{ line: string; files: string[] } | null> {
    const text = texts.filter(Boolean).join("\n");
    const files = [...new Set(text.match(LINKED_FILE) ?? [])];
    // An unread note is recorded: a Done can be reopened.
    const own = await unfinishedLine(deps.read, text);
    if (own) return { line: own, files };
    const bodies = files.length && deps.fileTexts ? await deps.fileTexts(owner, files).catch(() => []) : [];
    const lines = await Promise.all(bodies.map((body) => body ? unfinishedLine(deps.read, body, true) : null));
    const index = lines.findIndex(Boolean);
    return index < 0 ? null : { line: `${files[index]}: ${lines[index]}`, files };
  }
  /** A refused Done's ONE Needs you item when it has no plan: a decision whose title is the request, so a retry finds the open one. */
  const askInstead = (owner: string, request: string, summary: string, what: string, files: string[], notificationId?: string) => deps.askOperator?.(owner, {
    title: clipWords(`Not finished: ${request.replace(/\s+/g, " ")}`, 200),
    body: `Nous was about to record this request as Done, but it is not finished:\n\n${clipWords(what, 600)}\n\nWhat was done: ${clipWords(summary, 600)}`,
    recommendation: "Answer with what is missing (a date, a fact, your go-ahead); Approve has Nous finish it as it stands. Nous records Done once it is really finished.",
    // decision refs.files holds at most 10 (nousDecisionRefsSchema); the summary names every file.
    refs: { ...(files.length ? { files: files.slice(0, 10) } : {}), ...(notificationId ? { notificationId } : {}) }
  }).catch(() => undefined);

  /** Operator 23/12 (004a5f08 rose beside f3f58c86, 14944066 beside its own card): the open decision or Needs you card a refused Done, or the message it answers, names by id, else one that asks the same. */
  async function openAskOf(owner: string, args: Args, what: string, origin?: string): Promise<string | undefined> {
    const messageId = namedBy(args, origin);
    const message = messageId ? await deps.notes.getMessage(owner, messageId).catch(() => null) : null;
    const text = [args.request, args.summary, args.verified, message?.content].join("\n");
    const open = await deps.openQuestions?.(owner).catch(() => []) ?? [];
    // Nous also writes an id by its first 8 characters, without the prefix ("2afae7c6").
    const named = open.find(({ id }) => text.includes(id.slice(id.indexOf(":") + 1).slice(0, 8)));
    if (named || !deps.read) return named?.id;
    return (await sameQuestions(deps.read, { title: args.request, text: `Still missing: ${what}\nDone so far: ${args.summary}` }, open))?.[0]?.id;
  }

  /** space_request_done's record, unlocked: callers hold the owner's lock. */
  async function writeDone(owner: string, args: Args, origin?: string): Promise<{ ok: boolean; display: string; result: string; refused?: boolean; held?: boolean }> {
    const identity = args.plan ?? args.id ?? origin;
    if (!identity) return { ok: false, display: "The request needs an identity", result: "Give the original request id for a request without a plan." };
    const labTest = phoneTestWaitClaim([args.request, args.summary, args.verified].filter(Boolean).join("\n"));
    if (labTest) return { ok: false, refused: true, held: true, display: "Not Done: its test has not run",
      result: `Not recorded in Done: "${clipWords(labTest, 160)}". ${LAB_TEST_RULE} Record Done once it passed.` };
    // Operator 13/11 14:39 BKK: six decisions left to them reached Done, where Got it buries them. What waits on them is a Needs you, never Done.
    const held = args.plan ? await deps.plan(owner, args.plan).catch(() => null) : null;
    const claim = waitsOnOperatorClaim([args.request, args.summary, args.verified].filter(Boolean).join("\n"));
    const unfinished = claim || held?.waitsOn?.kind === "OPERATOR" ? null : await unfinishedOf(owner, [args.summary, args.verified]);
    if (claim || held?.waitsOn?.kind === "OPERATOR" || unfinished) {
      const what = held?.waitsOn?.kind === "OPERATOR" ? held.waitsOn.what : claim ?? unfinished!.line;
      if (held) await deps.holdForOperator?.(owner, held, what);
      const asked = held ? undefined : await openAskOf(owner, args, what, origin) ?? await askInstead(owner, args.request, args.summary, what, unfinished?.files ?? []);
      return { ok: false, refused: true, held: true, display: unfinished ? "Not finished: not Done" : "Waits on the operator: not Done",
        result: `Not recorded in Done: ${unfinished ? "it is not finished" : "it leaves decisions or answers to the operator"} ("${clipWords(what, 160)}"). `
          + (held ? `${held.id} stays open under 100 % waiting on the operator. Ask them now with space_notify_operator with plan ${held.id} (a question, its options `
              + `and your recommendation; Approve / Reject for a yes/no); record Done once they have answered and the work is finished.`
            : asked ? `It waits for the operator in Needs you (${asked}): do not ask that again (only another question is its own space_ask_operator); finish the work after their answer, then record Done.`
            : "Ask them with space_notify_operator (with the plan if there is one); record Done once they have answered and the work is finished.") };
    }
    const notes = await deps.notes.listNotes(owner);
    // Operator 19/12 (APK 0.7.4): release-bound work waits for the operator's version, including the request `origin` just closed.
    const ref = { summary: args.summary, ...(args.id ? { id: args.id } : {}), ...(args.plan ? { plan: args.plan } : {}), ...(args.tickets ? { tickets: args.tickets } : {}) };
    for (const entry of [...openRequestsOf(notes), ...closedRequestsOf(notes).filter((item) => item.key === origin)]) {
      if (!entry.release || !deps.releaseShipped || (entry.key !== origin && !sameRequest(entry, ref, `${args.request} ${args.summary}`))) continue;
      if (await deps.releaseShipped(owner, entry.release, entry.openedAt).catch(() => null)) continue;
      return { ok: false, refused: true, held: true, display: `Not Done: ${entry.release} has not reached the operator`,
        result: `Not recorded in Done: ${entry.requestId ?? entry.messageId ?? "this request"} waits on ${entry.release}, and the operator has not written from it yet. ${RELEASE_NEXT} `
          + `Keep it PENDING with its release (space_nous_outcome release); Space tells you once the operator writes from ${entry.release}.` };
    }
    // Operator 23/12 (nous_msg:cdd308c5 read Done at 68 % by its step 2's ticket): a step's Done never ends a request whose plan is open; closing that one message (closeMany) does.
    if (!origin?.startsWith(OPEN_REQUEST_PREFIX)) for (const entry of openRequestsOf(notes)) {
      const open = entry.messageId && doneReach(entry, args, origin) === "ENDS" ? await openPlan(owner, entry.plan) : null;
      if (!open || !(await settle(owner, entry, namedBy(args, origin), args.plan, new Date(now()).toISOString())).part) continue;
      return { ok: false, refused: true, held: true, display: "Not Done: its plan is still open",
        result: `Not recorded in Done: ${requestMessageIds(entry).join(", ")} is on ${open.id}, open at ${open.progressPercentage}%, and the operator wrote «${clipWords(await words(owner, entry), 300)}». `
          + "A finished step goes to the plan (space_plan_update), and Done comes when the plan ends. If those words are all done though the plan goes on, close that message alone by its messageId "
          + "(space_open_requests close, SELF or HELPER, with where and verified). If this Done is for another message, close that one the same way." };
    }
    const key = receiptKey(identity);
    const saved = notes.find((note) => note.key === key)?.text;
    if (saved) return { ok: true, display: "This request is already in Done", result: `Already recorded: ${saved}. The operator was not alerted again.` };
    const dedupeKey = `nous:done:${identity}`;
    // A reopened message (an Inbox follow-up, plan g4ym6_9tFv5J): what recorded it before then is not its Done, so the new Done reaches the operator.
    const reopenedAt = reopenedAtOf(notes).get(identity.replace(/-\d+$/, ""));
    const current = (record: SpaceNotification) => !reopenedAt || record.createdAt > reopenedAt;
    // Covers a restart between raising the record and writing its delivery receipt, including an already ACKED record.
    const existing = (await deps.notifications.list(owner, { status: "ALL", source: "NOUS", kind: "REQUEST_DONE", dedupeKey, limit: 1 })).filter(current)[0];
    const { plan, ...rest } = args;
    delete rest.id;
    delete rest.proof;
    // 30/10: three turns recorded one Needs-you fix at 16:17, 16:27:16 and 16:27:32 UTC. A record of the last 24 h with the same
    // plan, a shared ticket or a summary sharing 60 % of its words is the same request: it is already in Done.
    if (!existing) {
      const words = titleWords(args.summary);
      // 31/10 00:33 BKK: a promote carries many requests; only a feature ticket makes two records one request.
      const tickets: string[] = [];
      for (const ticket of args.tickets ?? []) if (!await deps.isPromotion?.(ticket).catch(() => false)) tickets.push(ticket);
      const twin = (await recent(owner)).filter(current).find((record) => {
        const earlier = payloadOf(record);
        return (plan !== undefined && earlier.planId === plan) || tickets.some((ticket) => earlier.tickets?.includes(ticket))
          || overlap(words, String(earlier.summary ?? "")) >= 0.6;
      });
      if (twin) {
        const left = await closeOpen(owner, args, origin);
        // Open requests 30/11 (81dbd065, 3903b4b3, d0f2137f): the twin closed the request but named another message, so this one read Not done forever.
        await deps.notes.setNote(owner, key, `closed ${new Date(now()).toISOString()} ${CLOSED_QUIETLY}${clipWords(String(payloadOf(twin).summary ?? twin.title), 300)}`);
        return { ok: false, refused: true, display: "Already in Done", result: `Already in Done: ${recordLine(twin)} records this request; nothing was recorded again.${left}` };
      }
    }
    const payload = requestDonePayloadSchema.parse({ ...rest, ...(plan ? { planId: plan } : {}) });
    const left = await closeOpen(owner, args, origin);
    const record = existing ?? await deps.notifications.raise({ ownerUserId: owner, roomId: null, paneId: null, source: "NOUS", kind: "REQUEST_DONE",
      severity: "ATTENTION", title: "Your request is done", body: args.verified ? `${args.summary}\nChecked: ${args.verified}` : args.summary, link: { surface: "nous", target: "done" }, dedupeKey, payload, telegram: null });
    if (!existing) emitMakeEvent(owner, "done", record.id, { id: record.id, summary: args.summary, planId: plan ?? null, tickets: args.tickets ?? [], verified: args.verified ?? null });
    await deps.notes.setNote(owner, key, record.id);
    return { ok: true, display: "Recorded the completed request in Done", result: `Notification ${record.id}. The operator can acknowledge it with Got it.${left}` };
  }

  /** space_open_requests reopen, unlocked: callers hold the owner's lock. */
  async function reopenMessage(owner: string, ref: string, note: string, operator = false, summary?: string): Promise<{ ok: boolean; line: string; held?: boolean; open?: boolean }> {
    // Daily Nous errors 28/11 06:34Z: "nous_msg:01b4bfae", the short id requests go by, read as no such message; one match is that message.
    const statuses = deps.requestStatus ? await deps.requestStatus(owner, [ref]) : null;
    const found = statuses ? [...statuses.keys()] : [ref];
    const messageId = found.includes(ref) ? ref : byShortId(found.map((id) => ({ id })), ref)?.id;
    if (!messageId) return { ok: false, line: `${ref}: no such operator message, nothing reopened` };
    const notes = await deps.notes.listNotes(owner);
    // 15/12 04:10Z (reopen of an open request, ×1): the answer says since when and names the call that moves it instead.
    const open = openRequestsOf(notes).filter((entry) => requestMessageIds(entry).includes(messageId)).at(-1);
    if (open) return { ok: false, open: true, line: `${messageId}: already open since ${open.openedAt.slice(0, 16).replace("T", " ")} UTC («${clipWords(open.summary, 200)}»), so it reads In progress; nothing reopened. `
      + `Move it instead: send its next step to the pane doing it (space_send_to_pane naming ${messageId}), record what it waits on (space_nous_followup naming it), or record it in Done once checked (space_request_done).` };
    // Daily Nous errors 28/11 (nous_msg:e1cf06a2, 230fce7c): a 26/11 plan delivered with its Done record was reopened and told "never delivered".
    // The operator's own follow-up in the Inbox (plan g4ym6_9tFv5J) reopens a Done request: he read the Done and asks for more.
    const record = !operator && statuses?.get(messageId) === "DONE" ? (await allNotifications(deps.notifications.list, owner, { status: "ALL", source: "NOUS", kind: "REQUEST_DONE" }))
      .find((item) => item.status !== "RESOLVED" && (item.dedupeKey === `nous:done:${messageId}` || item.dedupeKey?.startsWith(`nous:done:${messageId}-`))) : undefined;
    if (record && !note.includes(record.id)) {
      const done = payloadOf(record);
      return { ok: false, held: true, line: `${messageId} reads Done: ${record.id} (${record.createdAt.slice(0, 16).replace("T", " ")} UTC) «${clipWords(done.summary ?? record.body, 300)}»`
        + `${done.where ? ` · where: ${done.where}` : ""}${done.verified ? ` · verified: ${clipWords(done.verified, 200)}` : ""}. Tell the operator what it delivered and where; `
        + `reopen only for what it missed, with a note naming ${record.id} and what it missed. Nothing reopened.` };
    }
    const at = new Date(now()).toISOString();
    const reason = clipWords(note, 300);
    const closes = closedRequestsOf(notes).filter((entry) => requestMessageIds(entry).includes(messageId));
    for (const entry of closes) {
      const { part, rest } = detach(entry, messageId, at);
      // The other messages' close still counts.
      if (rest) { await save(owner, part, entry.status === "DONE" ? "RECORDED_IN_DONE" : "CLOSED_BY_NOUS"); await save(owner, rest); }
      await save(owner, { ...part, reopenedAt: at, reopenNote: reason }, "REOPENED_BY_NOUS");
    }
    await deps.notes.setNote(owner, receiptKey(messageId), null);
    // 23/12: six reopened requests lost their open plan here, so a step's Done closed them again within 40 minutes.
    let plan: ClipboardItem | null = null;
    const past = [...closes, ...requestsOf(notes, "REOPENED").filter((entry) => requestMessageIds(entry).includes(messageId))];
    for (const entry of past.sort((a, b) => (b.closedAt ?? "").localeCompare(a.closedAt ?? ""))) if ((plan = await openPlan(owner, entry.plan))) break;
    await save(owner, { key: `${OPEN_REQUEST_PREFIX}${createHash("sha256").update(`${messageId}|reopen|${at}`).digest("hex").slice(0, 24)}`, messageId,
      summary: summary ? clipWords(summary, 300) : reason, turnId: "space_open_requests:reopen", openedAt: at, reportedAt: at, reopens: true, ...(plan ? { plan: plan.id } : {}) }, "REOPENED_BY_NOUS");
    return { ok: true, line: `${messageId}: reopened (${closes.length} close${closes.length === 1 ? "" : "s"} kept as reopened); it reads In progress until it is really done` };
  }

  /**
   * Once (operator 26/11 nous_msg:3055345176be403e8e2b169f): every Done record not yet resolved whose summary, verified text or named file holds a
   * placeholder or a step left to the operator goes back to open: the record is resolved, its receipt goes, its message reopens, and its ONE Needs you rises.
   */
  async function sweepUnfinished(owner: string): Promise<void> {
    if (!deps.notifications.setStatus) return;
    for (const record of await allNotifications(deps.notifications.list, owner, { status: "ALL", source: "NOUS", kind: "REQUEST_DONE" })) {
      if (record.status === "RESOLVED") continue;
      const earlier = payloadOf(record);
      const found = await unfinishedOf(owner, [earlier.summary ?? record.body, earlier.verified]);
      if (!found) continue;
      await deps.notifications.setStatus(owner, record.id, "RESOLVED", { resolvedReason: clipWords(`Not finished: ${found.line}. Back to open; it waits in Needs you.`, 300), resolvedBy: "nous" },
        "Nous: a Done record that was not finished went back to open");
      const identity = record.dedupeKey?.startsWith("nous:done:") ? record.dedupeKey.slice("nous:done:".length) : null;
      if (identity) await deps.notes.setNote(owner, receiptKey(identity), null);
      const messageId = identity?.replace(/-\d+$/, "");
      if (messageId && nousMessageIdSchema.safeParse(messageId).success) await reopenMessage(owner, messageId, `Done ${record.id} was not finished: ${found.line}`);
      const plan = earlier.planId ? await deps.plan(owner, earlier.planId).catch(() => null) : null;
      if (plan) await deps.holdForOperator?.(owner, plan, found.line);
      else await askInstead(owner, String(earlier.request ?? record.title), String(earlier.summary ?? record.body), found.line, found.files, record.id);
    }
    await deps.notes.setNote(owner, UNFINISHED_SWEEP_KEY, new Date(now()).toISOString());
  }

  return {
    fullId,
    words,

    /** space_nous_outcome's requests (bound to their operator message): an operator turn's PENDING ones open, other outcomes of an open request close it. */
    async reported(owner: string, turnId: string, outcomes: NousReportedOutcome[], reason?: string): Promise<void> {
      // named() already expanded the others; an ambiguous id refuses the whole report before anything is written.
      await Promise.all(outcomes.map((item) => item.id && fullId(owner, item.id)));
      await serial(owner, async () => {
        const open = openRequestsOf(await deps.notes.listNotes(owner));
        const at = new Date(now()).toISOString();
        let records: SpaceNotification[] | undefined;
        for (const item of outcomes) {
          const change = apply(open, item, turnId, at, reason === "OPERATOR");
          if (change.write) await save(owner, change.write);
          const entry = change.remove;
          if (!entry) continue;
          // 27/11 (nous_msg:583c7629): a SELF/HELPER outcome closed its request with no Done, so its message read Not done forever.
          // Only a SELF/HELPER that is not answerOnly gets here (apply): with a matching Done record its message gets a receipt (reads Done); without one the request stays open and comes back.
          records ??= await recent(owner);
          const { part, rest } = await settle(owner, entry, item.messageIds?.[0], item.plan, at);
          // Another message's outcome (the same plan) is no end of this one.
          if (!part) { open.push(entry); continue; }
          const own = { summary: part.summary, ...(part.requestId ?? part.messageId ? { id: (part.requestId ?? part.messageId)! } : {}), ...(part.plan ? { plan: part.plan } : {}) };
          const record = records.find((candidate) => doneMatches(candidate, item) || doneMatches(candidate, own));
          if (!record) {
            const kept = { ...entry, reportedAt: at, reportedDone: `${item.outcome} at ${at}` };
            open.push(kept);
            await save(owner, kept);
            continue;
          }
          for (const id of requestMessageIds(part)) await deps.notes.setNote(owner, receiptKey(id), `recorded in Done ${record.id} (outcome ${item.outcome} at ${at})`);
          await close(owner, part, "recorded in Done", "RECORDED_IN_DONE");
          if (rest) { open.push(rest); await save(owner, rest); }
        }
      });
    },

    /** space_open_requests: every open request, newest first. */
    async openList(owner: string): Promise<NousOpenRequest[]> {
      return openRequestsOf(await deps.notes.listNotes(owner)).sort((left, right) => right.openedAt.localeCompare(left.openedAt));
    },

    /**
     * space_open_requests' close (the tool passes one item a call), by key or operator message, with no Done notification; a SELF or
     * HELPER close with `done` and this turn's `verified` writes one Done record per request (the note is its summary); DROPPED names why.
     */
    async closeMany(owner: string, items: NousOpenRequestClose[]): Promise<{ closed: number; done: number; lines: string[]; counts: NousCloseCounts }> {
      return serial(owner, async () => {
        const notes = await deps.notes.listNotes(owner);
        let open = openRequestsOf(notes);
        let closed = 0, done = 0;
        const lines: string[] = [];
        const counts: NousCloseCounts = { closed: 0, alreadyDone: 0, notOpen: 0, errors: [] };
        const refused = (line: string) => { lines.push(line); counts.errors.push(line); };
        // closeFile 6/11 (nous_msg:72999c27): a repeat of the same close answers already done instead of writing a second closed note.
        const closedBefore = new Set(closedRequestsOf(notes).flatMap((entry) => requestMessageIds(entry).map((id) => `${id}|${entry.closedReason?.split(":")[0]}`)));
        const receipts = new Set(notes.filter((note) => note.key.startsWith(`${REQUEST_DONE_NOTE_PREFIX}sent:`)).map((note) => note.key));
        // Nous 6/11 (801 Not done rows, nous_msg:1ac34ccd): a message with no open request is closed by its own closed note, its Done a receipt with no alert.
        const unopened = items.flatMap((item) => item.messageId && !open.some((entry) => entry.closedAt === undefined && requestMessageIds(entry).includes(item.messageId!)) ? [item.messageId] : []);
        const statuses = unopened.length && deps.requestStatus ? await deps.requestStatus(owner, [...new Set(unopened)]) : new Map<string, NousRequestStatus>();
        const superiors = deps.superiorCommands && items.some((item) => item.outcome === "DROPPED") ? await deps.superiorCommands(owner) : new Set<string>();
        for (const given of items) {
          // 27/11 (nous_msg:583c7629): a SELF/HELPER close without done left its message Not done forever; it always records its Done now.
          const item = given.outcome === "SELF" || given.outcome === "HELPER" ? { ...given, done: true } : given;
          const ref = item.key ?? item.messageId ?? "?";
          if (Boolean(item.key) === Boolean(item.messageId)) { refused(`${ref}: give its key or its messageId (one of them)`); continue; }
          if (item.done && (item.outcome === "OPERATOR" || item.outcome === "DROPPED")) { refused(`${ref}: done takes SELF or HELPER`); continue; }
          // Operator 7/12 (nous_msg:04acac63): waiting on the operator is not an end; it stays open and reads Waits for you.
          if (item.outcome === "OPERATOR") { refused(`${ref}: OPERATOR does not close; it stays open as Waits for you (ask them with space_notify_operator); nothing was closed`); continue; }
          if (item.done && !item.where) { refused(`${ref}: done (every SELF or HELPER close records its Done) needs where (stable, dev or no code); nothing was closed`); continue; }
          if (item.done && (item.verified?.trim().length ?? 0) < CLOSE_EVIDENCE_MIN) { refused(`${ref}: done needs verified: what you checked in this turn on the real surface and what it showed (${CLOSE_EVIDENCE_MIN}+ characters); nothing was closed`); continue; }
          if (item.outcome === "DROPPED" && item.note.trim().length < CLOSE_EVIDENCE_MIN) { refused(`${ref}: DROPPED needs a note naming why it is no longer wanted (${CLOSE_EVIDENCE_MIN}+ characters); nothing was closed`); continue; }
          const short = item.key?.replace(OPEN_REQUEST_PREFIX, "");
          const targets = open.filter((entry) => entry.closedAt === undefined && (short ? entry.key === `${OPEN_REQUEST_PREFIX}${short}` : requestMessageIds(entry).includes(item.messageId!)));
          if (item.outcome === "DROPPED" && (item.messageId ? [item.messageId] : targets.flatMap(requestMessageIds)).some((id) => superiors.has(id))) {
            refused(`${ref}: a superior Nous's order (Space Link): only this SpaceApp's person or that Nous drops it; nothing was closed`); continue;
          }
          // Operator 23/12 (nous_msg:129d9673 and 5 more dropped as "not a request" on Nous's own summary): work on an open plan ends only by another message of theirs.
          if (item.outcome === "DROPPED") {
            const plans = await Promise.all(targets.map((entry) => entry.messageId ? openPlan(owner, entry.plan) : null));
            const at = plans.findIndex(Boolean);
            const byId = at >= 0 && item.byMessageId ? await fullId(owner, item.byMessageId) : null;
            const by = byId && !requestMessageIds(targets[at]!).includes(byId) ? await deps.notes.getMessage(owner, byId) : null;
            if (at >= 0 && by?.kind !== "OPERATOR") {
              refused(`${ref}: its plan ${plans[at]!.id} is open (${plans[at]!.progressPercentage}%) and the operator wrote «${clipWords(await words(owner, targets[at]!), 300)}»: it stays open until the plan ends, `
                + "or give byMessageId, the other operator message that withdrew it or carries the same work; nothing was closed"); continue;
            }
          }
          if (!targets.length && item.messageId && statuses.has(item.messageId)) {
            if (statuses.get(item.messageId) === "DONE" || (item.done && receipts.has(receiptKey(item.messageId)))) { lines.push(`${ref}: already done`); counts.alreadyDone += 1; continue; }
            if (!item.done && closedBefore.has(`${item.messageId}|${item.outcome}`)) { lines.push(`${ref}: already closed ${item.outcome}`); counts.alreadyDone += 1; continue; }
            const at = new Date(now()).toISOString();
            await save(owner, { key: `${OPEN_REQUEST_PREFIX}${createHash("sha256").update(`${item.messageId}|close|${at}`).digest("hex").slice(0, 24)}`, messageId: item.messageId,
              summary: clipWords(item.note, 300), turnId: "space_open_requests", openedAt: at, reportedAt: at, closedAt: at, closedReason: clipWords(`${item.outcome}: ${item.note}`, 300) }, item.done ? "DONE_NO_ALERT" : "CLOSED_BY_NOUS");
            closed += 1; counts.closed += 1;
            closedBefore.add(`${item.messageId}|${item.outcome}`);
            if (item.done) { await deps.notes.setNote(owner, receiptKey(item.messageId), `closed ${at} ${CLOSED_QUIETLY}${clipWords(item.note, 300)}`); receipts.add(receiptKey(item.messageId)); done += 1; }
            lines.push(`${ref}: closed (no open request)${item.done ? ", recorded as done with no alert" : ""}`);
            continue;
          }
          if (!targets.length) { lines.push(`${ref}: no open request`); counts.notOpen += 1; continue; }
          counts.closed += 1;
          for (const target of targets) {
            const reason = `${item.outcome}: ${item.note}`;
            // By message only that message's part closes; by key all of it.
            const { part: entry, rest } = item.messageId ? detach(target, item.messageId, new Date(now()).toISOString()) : { part: target, rest: null };
            await close(owner, entry, reason, "CLOSED_BY_NOUS");
            entry.closedAt = new Date(now()).toISOString();
            if (rest) {
              await save(owner, rest);
              open[open.indexOf(target)] = rest;
              lines.push(`${ref}: its request stays open for ${requestMessageIds(rest).join(", ")}`);
            } else if (requestMessageIds(entry).length > 1) lines.push(`${ref}: closed for every message in it: ${requestMessageIds(entry).join(", ")}`);
            for (const id of requestMessageIds(entry)) closedBefore.add(`${id}|${item.outcome}`);
            closed += 1;
            if (!item.done) continue;
            const id = entry.requestId ?? entry.messageId ?? undefined;
            // On an open plan the Done is this message's alone: named by the plan, it closed every other message of that plan too.
            const going = id ? await openPlan(owner, entry.plan) : null;
            const result = await writeDone(owner, { request: clipWords(entry.summary, 300), summary: clipWords(item.note, 600), where: item.where!, ...(item.verified ? { verified: item.verified } : {}),
              ...(entry.plan && (!going || going.waitsOn?.kind === "OPERATOR") ? { plan: entry.plan } : id ? { id } : {}), ...(entry.tickets?.length ? { tickets: entry.tickets } : {}) }, entry.key);
            if (result.ok) {
              done += 1;
              await save(owner, { ...entry, closedReason: clipWords(reason, 300) }, "RECORDED_IN_DONE");
            } else if (result.held) {
              // Unfinished or waiting on the operator: the request stays open beside its Needs you item.
              await save(owner, { ...entry, closedAt: undefined, closedReason: undefined }, "DONE_HELD");
              entry.closedAt = undefined;
              counts.closed -= 1; closed -= 1;
              counts.errors.push(`${ref}: not closed, Done not recorded: ${clipWords(result.result, 200)}`);
            } else counts.errors.push(`${ref}: closed, Done not recorded: ${clipWords(result.result, 200)}`);
            lines.push(`${ref}: ${result.result}`);
          }
          // A Done record also closes the open requests it matches.
          if (item.done) open = openRequestsOf(await deps.notes.listNotes(owner));
        }
        return { closed, done, lines, counts };
      });
    },

    /**
     * space_open_requests reopen (operator 6/11 nous_msg:2c610048, 9/11 nous_msg:a45dfd55): a message closed but not done goes back to work.
     * Its closes stay as notes marked reopened (the audit line), its own Done receipt goes, and a fresh open request carries the note;
     * no Done record and no other message's note is touched. `operator`: the operator asked (an Inbox follow-up), so a Done record does not hold it.
     */
    async reopen(owner: string, messageId: string, note: string, options: { operator?: boolean } = {}): Promise<{ ok: boolean; line: string; held?: boolean; open?: boolean }> {
      return serial(owner, () => reopenMessage(owner, messageId, note, options.operator === true));
    },

    /** Called only after a successful space_plan_create, with the server's turn reason, never a model-supplied flag. */
    async created(owner: string, plan: ClipboardItem, turnId: string, reason?: string): Promise<void> {
      if (reason !== "OPERATOR") return;
      await serial(owner, async () => {
        const key = `${REQUEST_DONE_NOTE_PREFIX}plan:${plan.id}`;
        if ((await marks(owner)).has(key)) return;
        const messages = [...new Set(`${plan.title ?? ""}\n${plan.text}`.match(/nous_msg:[0-9a-f]{8,}/g) ?? [])];
        await deps.notes.setNote(owner, key, JSON.stringify({ planId: plan.id, title: plan.title ?? "Your request", operatorTurn: turnId, ...(messages.length ? { messages } : {}) } satisfies PlanMark));
      });
    },

    async run(owner: string, args: Args, origin?: string): Promise<{ ok: boolean; display: string; result: string; refused?: boolean }> {
      const named = args.id ? { ...args, id: await fullId(owner, args.id) } : args;
      return serial(owner, () => writeDone(owner, named, origin));
    },

    /** Whether this request's Done receipt is saved (writeDone's own "already in Done" check); nothing is written. */
    async recorded(owner: string, args: Pick<Args, "plan" | "id">, origin?: string): Promise<boolean> {
      const identity = args.plan ?? (args.id ? await fullId(owner, args.id) : origin);
      return Boolean(identity && (await marks(owner)).get(receiptKey(identity)));
    },

    /**
     * The completed requests of an operator turn that have no Done record of the last 24 h: none with their id or plan, and none
     * whose request and summary hold 60 % of their words (operator 31/10 00:07 BKK: everything completed goes to Done).
     */
    async unrecorded<T extends { summary: string; id?: string; plan?: string }>(owner: string, requests: T[], origin?: string): Promise<T[]> {
      if (!requests.length) return [];
      const records = await recent(owner);
      const missing = requests.filter((request) => !records.some((record) => {
        const earlier = payloadOf(record);
        return (request.plan !== undefined && (earlier.planId === request.plan || record.dedupeKey === `nous:done:${request.plan}`))
          || (request.id !== undefined && record.dedupeKey === `nous:done:${request.id}`)
          || overlap(titleWords(request.summary), `${earlier.request ?? ""} ${earlier.summary ?? ""}`) >= 0.6;
      }));
      // 18/12 16:23Z loop: a receipt with no record (space_open_requests "done with no alert") is writeDone's "already in Done"; same identity as the hint's call.
      const notes = missing.length ? await marks(owner) : new Map<string, string>();
      return missing.filter((request, index) => {
        const identity = request.plan ?? request.id ?? (origin && (missing.length > 1 ? `${origin}-${index + 1}` : origin));
        return !(identity && notes.get(receiptKey(identity)));
      });
    },

    /**
     * Corrections 13/11 (nous_msg:4258ef8d read Done with LiveKit's work, 04ced2b1 with the public-host disk's, 1b58b47e with Settings ⓘ's): a request
     * reported with no id or plan takes the id of the open request it matches (one this turn answers first, else the newest), or of one its
     * Done record closed in Done's 24 h window (the outcome reported again after that record), never simply the message this turn answers.
     * A short id becomes the full one here, before the outcome binds, opens or closes anything by it. One that names several messages stays as
     * given (service.ts calls this outside the tool's own error handling); reported() refuses it.
     */
    async named<T extends { summary: string; id?: string; plan?: string; tickets?: string[] }>(owner: string, given: T[], replyTo: readonly string[]): Promise<T[]> {
      // 1/12 (3 crashes on stable): service.ts passes the model's raw arguments; an item with no summary is left as it is, for the tool's own validation to answer.
      const matchable = (request: T) => Boolean(request) && typeof request === "object" && !request.id && !request.plan && typeof request.summary === "string";
      const requests = await Promise.all(given.map(async (request) => typeof request?.id === "string"
        ? { ...request, id: await fullId(owner, request.id).catch((error: unknown) => { if (holdCodeOf(error) !== "AMBIGUOUS_REF") throw error; return request.id; }) } : request));
      if (!requests.some(matchable)) return requests;
      const notes = await deps.notes.listNotes(owner);
      const since = new Date(now() - DONE_WINDOW_MS).toISOString();
      const answered = (entry: NousOpenRequest) => Number(requestMessageIds(entry).some((id) => replyTo.includes(id)));
      const ordered = (entries: NousOpenRequest[]) => entries.filter((entry) => entry.messageId)
        .sort((left, right) => answered(right) - answered(left) || right.openedAt.localeCompare(left.openedAt));
      const known = [...ordered(openRequestsOf(notes)), ...ordered(closedRequestsOf(notes).filter((entry) => entry.closedReason === "recorded in Done" && entry.closedAt! >= since))];
      return requests.map((request) => {
        const entry = matchable(request) ? known.find((candidate) => sameRequest(candidate, request)) : undefined;
        if (!entry) return request;
        // Of a merged request, the message this turn answers.
        const { part } = detach(entry, requestMessageIds(entry).find((id) => replyTo.includes(id)) ?? entry.messageId!, "");
        return { ...request, id: part.requestId ?? part.messageId! };
      });
    },

    /**
     * The stable minute tick: one inbox key per completed operator plan, closed durably after Nous handles the line; then the open
     * requests: one line per request that looks finished (its plan at 100 %, its pane's done or failed report, its ticket live on
     * stable), and once a day one line for those with nothing new for 6 hours.
     */
    /** C: the evidence that an open request looks finished (its plan at 100 %, its pane's done report, its ticket on stable, its release in the operator's hands), or null. */
    evidence: async (owner: string, entry: NousOpenRequest) => (await evidenceOf(owner, entry))?.text ?? null,
    /**
     * Queue 1002 (8/11: requests sat 6+ hours bound to panes of a closed room): an open request whose pane is closed or gone follows the pane a
     * successful send naming its message (first 8 hex), request id or plan gave the work to, so its later lines read that pane.
     * 22/12 (nous_msg:ff74db6e, briefed to three panes): a Not done message with no open request opens again, so its brief is followed.
     */
    async rebound(owner: string, sends: ReadonlyArray<{ paneId: string; text: string }>): Promise<void> {
      await serial(owner, async () => {
        const followed = openRequestsOf(await deps.notes.listNotes(owner));
        const lost = [...new Set(sends.flatMap((send) => send.text.match(/nous_msg:[0-9a-f]{8,}/g) ?? []))].filter((ref) => !followed.some((entry) => requestMessageIds(entry).some((id) => id.startsWith(ref))));
        // IN_PROGRESS here is a PENDING never tracked: these statuses are read without the open requests, and the tab shows it Not done.
        for (const [id, status] of lost.length && deps.requestStatus ? await deps.requestStatus(owner, lost).catch(() => []) : []) {
          if (status !== "NOT_DONE" && status !== "IN_PROGRESS") continue;
          // 22/12 (nous_msg:0045070c): this note as the summary was quoted to a pane as the operator's own words.
          await reopenMessage(owner, id, "Read Not done with nothing following it; a send named it again.", false, (await deps.notes.getMessage(owner, id))?.content);
        }
        for (const entry of openRequestsOf(await deps.notes.listNotes(owner))) {
          const refs = [...requestMessageIds(entry).map((id) => id.slice(0, "nous_msg:".length + 8)), entry.requestId, entry.plan].filter((ref): ref is string => Boolean(ref));
          const named = sends.filter((send) => refs.some((ref) => send.text.includes(ref)));
          if (!named.length) continue;
          // Operator 28/11 (nous_msg:ed0d7106, 6522fbcf sat "no pane" after a send named them): a request with no pane follows the first pane a send reached.
          const to = entry.pane ? named.find((send) => send.paneId !== entry.pane) : named[0];
          const moved = to && (!entry.pane || await deps.paneOpen?.(entry.pane).catch(() => null) === false);
          await save(owner, { ...entry, sentAt: new Date(now()).toISOString(), ...(moved ? { pane: to.paneId, paneGone: undefined } : {}) });
        }
      });
    },
    /** Hold A: the turn acted on these open requests (their keys); the REVIEW's "no act for 6 h" counts from then. */
    async acted(owner: string, keys: string[]): Promise<void> {
      await serial(owner, async () => {
        const at = new Date(now()).toISOString();
        for (const entry of openRequestsOf(await deps.notes.listNotes(owner)).filter((item) => keys.includes(item.key))) await save(owner, { ...entry, actedAt: at });
      });
    },

    async tick(owner: string): Promise<void> {
      await serial(owner, async () => {
        if (!(await marks(owner)).has(OPEN_BACKFILL_KEY)) await backfill(owner);
        const before = await marks(owner);
        if (!before.has(OPEN_CLEANUP_KEY)) await cleanup(owner, before.get(OPEN_BACKFILL_KEY));
        if (!before.has(UNFINISHED_SWEEP_KEY)) await sweepUnfinished(owner);
        const notes = await marks(owner);
        for (const [key, text] of notes) {
          if (!key.startsWith(`${REQUEST_DONE_NOTE_PREFIX}plan:`)) continue;
          const mark = JSON.parse(text) as PlanMark;
          if (mark.reminded || notes.has(receiptKey(mark.planId))) continue;
          const plan = await deps.plan(owner, mark.planId);
          if (!plan || (plan.progressPercentage < 100 && plan.executionStatus !== "COMPLETED")) continue;
          const existing = await deps.notifications.list(owner, { status: "ALL", source: "NOUS", kind: "REQUEST_DONE", dedupeKey: `nous:done:${mark.planId}`, limit: 1 });
          if (existing.length) continue;
          await deps.notice(owner, `request-done:${mark.planId}`, `The operator's request "${mark.title.slice(0, 160)}" (${mark.planId}) is done: write its summary with space_request_done when it is live where they use it.`,
            async () => { await deps.notes.setNote(owner, key, JSON.stringify({ ...mark, reminded: true })); });
        }
        const open: NousOpenRequest[] = [];
        const projects = await deps.doneProjects?.(owner).catch(() => []) ?? [];
        for (const entry of openRequestsOf([...notes].map(([key, text]) => ({ key, text })))) open.push(await bindTickets(owner, entry, projects));
        const quiet: NousOpenRequest[] = [];
        // A binding to a session id (written before tools.ts resolved it) moves to that session's pane instead of reading "lost its pane".
        const healed = async (owner: string, entry: NousOpenRequest) => {
          const real = await deps.sessionPane?.(entry.pane!).catch(() => null);
          if (real) await save(owner, { ...entry, pane: real });
          return Boolean(real);
        };
        // R22-4 (1/11: nous_msg:cc96… read "lost its pane" while its plan 93WlxXgZhOkv was COMPLETED and "looks finished" was said): a request
        // that looks finished, or shares its message or plan with one said to look finished in this tick, never also reads "lost its pane".
        const evidences = new Map<string, FinishEvidence | null>();
        for (const entry of open) evidences.set(entry.key, await evidenceOf(owner, entry, projects));
        const refsOf = (entry: NousOpenRequest) => [...requestMessageIds(entry), entry.plan].filter((ref): ref is string => Boolean(ref));
        const toldFinished = new Set(open.flatMap((entry) => { const evidence = evidences.get(entry.key); return evidence && evidenceFact(evidence) !== entry.evidence ? refsOf(entry) : []; }));
        // 27/11 Response time (nous_msg:c2f90bd0, bank orders): Kate's Gemini stopped after 18:25 UTC with its session still RUNNING, and the request
        // waited 8 h for the 6 h daily quiet line; a request's pane silent 2 h since its last send or report, not waiting or finished, is an item.
        const silentSince = async (entry: NousOpenRequest) => {
          if (!entry.pane || !deps.paneLastReport || await deps.paneOpen?.(entry.pane).catch(() => null) === false) return null;
          const report = await deps.paneLastReport(owner, entry.pane).catch(() => null);
          // A pane that never reported (a browser pane makes no reports) is not judged by its silence.
          if (!report) return null;
          const sent = entry.sentAt ?? entry.openedAt;
          if (report.at >= sent && PANE_HOLDS.has(report.status)) return null;
          const from = report.at > sent ? report.at : sent;
          return from !== entry.silentFrom && now() - Date.parse(from) >= PANE_SILENT_MS ? { from, report } : null;
        };
        for (const entry of open) {
          const evidence = evidences.get(entry.key) ?? null;
          const ref = entry.requestId ?? entry.messageId;
          let silent: Awaited<ReturnType<typeof silentSince>>;
          // A line handled before evidenceAt existed (30/11) counts from its report: else it never comes back.
          const handledAt = evidence && evidenceFact(evidence) === entry.evidence ? entry.evidenceAt ?? entry.reportedAt : undefined;
          const again = handledAt !== undefined && now() - Date.parse(handledAt) >= FINISHED_AGAIN_MS
            && ![entry.reportedAt, entry.actedAt, entry.sentAt].some((at) => at !== undefined && at > handledAt);
          if (evidence && (handledAt === undefined || again)) {
            const candidate = awaitsRelease(entry, evidence);
            const line = `Request "${clipWords(entry.summary, 140)}"${ref ? ` (${ref})` : ""} ${candidate ? `waits on ${entry.release}, whose candidate looks ready` : "looks finished"}: ${clipWords(evidence.text, 140)}; `
              + (again ? `still open with no Done, step or report since ${entry.evidenceAt ? "you handled this at " : ""}${handledAt!.slice(11, 16)} UTC; ` : "")
              + (candidate ? `${RELEASE_NEXT} Keep it PENDING with its release (space_nous_outcome release); it is Done once the operator writes from ${entry.release}.`
                : "record it with space_request_done; if a step remains, send it to a pane naming it, or keep it PENDING naming the pane or tickets it waits on (space_nous_outcome pane, tickets). A Done record needs no pane: low mode or a follow-up never holds it.");
            // Hold A: the turn that carries this line acts on it before it may answer NOTHING_NEW (31/10 11:18 UTC: consumed with nothing done).
            // `always`: or before it may end in words (27/11 be63e69c, 850b9678: turns answered about other work, or their Done was refused, and the line was spent).
            // 1/12 (0bfce178 pushed hourly): seen when pushed, not when its turn ended, so a PENDING report in that turn counts as Nous's answer.
            const seenAt = new Date(now()).toISOString();
            await nudge(owner, `request-open:${entry.key.slice(OPEN_REQUEST_PREFIX.length)}`, line, async () => {
              const current = openRequestsOf(await deps.notes.listNotes(owner)).find((item) => item.key === entry.key);
              if (current) await save(owner, { ...current, evidence: evidenceFact(evidence), evidenceAt: seenAt });
            // A candidate's act is its RELEASE decision and a PENDING with its release, which `finished` would not count.
            }, [{ key: `request:${entry.key}`, kind: "REQUEST", line, requestKey: entry.key, finished: !candidate, always: true, ...(entry.messageId ? { messageId: entry.messageId } : {}),
              ...(entry.plan ? { plan: entry.plan } : {}), ...(entry.pane ? { pane: entry.pane } : {}) }]);
          } else if (!evidence && !refsOf(entry).some((item) => toldFinished.has(item)) && entry.pane
            && (entry.paneGone !== entry.pane || [entry.paneGoneAt, entry.reportedAt, entry.actedAt, entry.sentAt].every((at) => !at || now() - Date.parse(at) >= GONE_AGAIN_MS))
            && await deps.paneOpen?.(entry.pane).catch(() => null) === false && !await healed(owner, entry)) {
            // R21-5 (REVIEW 1/11: a725f601 sat 6+ hours on a closed pane): a request whose pane closed or went is an item at once.
            const pane = entry.pane, seenAt = new Date(now()).toISOString();
            const line = `Request "${clipWords(entry.summary, 140)}"${ref ? ` (${ref})` : ""} lost its pane: ${pane} is closed or gone. Reopen it `
              + `(space_execute {"kind":"pane","operation":"reopen","target":{"paneIds":["${pane}"]}}) or reassign the request to another pane naming ${ref ?? "it"} `
              + "(space_open_panes, space_send_to_pane), or record it done or what it waits on (space_request_done, space_nous_outcome).";
            await nudge(owner, `request-pane:${entry.key.slice(OPEN_REQUEST_PREFIX.length)}`, line, async () => {
              const current = openRequestsOf(await deps.notes.listNotes(owner)).find((item) => item.key === entry.key);
              if (current) await save(owner, { ...current, paneGone: pane, paneGoneAt: seenAt });
            }, [{ key: `request:${entry.key}`, kind: "REQUEST", line, requestKey: entry.key, ...(entry.messageId ? { messageId: entry.messageId } : {}),
              ...(entry.plan ? { plan: entry.plan } : {}), pane }]);
          } else if (!evidence && entry.pane && (silent = await silentSince(entry))) {
            const pane = entry.pane, from = silent.from;
            const last = `its last report ${silent.report.at.slice(11, 16)} UTC (${silent.report.status})`;
            const line = `Request "${clipWords(entry.summary, 140)}"${ref ? ` (${ref})` : ""}: ${pane} has been silent since ${from.slice(0, 16).replace("T", " ")} UTC (${last}); `
              + "its CLI may have stopped. Read the pane (space_read_pane) and resend its step naming the request (space_send_to_pane), "
              + "or record it done or what it waits on (space_request_done, space_nous_outcome).";
            await nudge(owner, `request-silent:${entry.key.slice(OPEN_REQUEST_PREFIX.length)}`, line, async () => {
              const current = openRequestsOf(await deps.notes.listNotes(owner)).find((item) => item.key === entry.key);
              if (current) await save(owner, { ...current, silentFrom: from });
            }, [{ key: `request:${entry.key}`, kind: "REQUEST", line, requestKey: entry.key, ...(entry.messageId ? { messageId: entry.messageId } : {}),
              ...(entry.plan ? { plan: entry.plan } : {}), pane }]);
          } else if (now() - Date.parse(entry.reportedAt) >= OPEN_QUIET_MS) quiet.push(entry);
        }
        const today = new Date(now()).toISOString().slice(0, 10);
        if (quiet.length && notes.get(OPEN_DAILY_KEY) !== today) {
          const oldest = quiet.reduce((first, entry) => entry.openedAt < first.openedAt ? entry : first);
          await nudge(owner, "request-open:daily", `${quiet.length} open request${quiet.length === 1 ? "" : "s"} of the operator's had nothing new for 6 hours (oldest ${oldest.openedAt.slice(0, 16).replace("T", " ")} UTC: `
            + `"${clipWords(oldest.summary, 100)}"). Read them with space_open_requests; record each finished one with space_request_done, re-report the rest PENDING with what they wait on, `
            + "or close one with its real outcome in space_nous_outcome.", async () => { await deps.notes.setNote(owner, OPEN_DAILY_KEY, today); });
        }
      });
    }
  };
}
export type NousRequestDone = ReturnType<typeof createNousRequestDone>;
