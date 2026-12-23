import { z } from "zod";
import { nousDecisionOptionIdSchema, type NousRequestStatus } from "./nous.js";
import type { NeedsYouField } from "./notifications.js";

/**
 * «Εισερχόμενα» v2 (spec v2 §2-§4, plan clipboard:aE7U1J_gU9OV, operator approval 15/11 20:39 WIB): one Thread per request, plan or item, built
 * from append-only events that point at their source record (`ref`). The sources stay the ones that execute; a Thread keeps the one state.
 */
export type InboxWaitingFor = "OPERATOR" | "NOUS" | "AGENT" | "NOBODY";
export type InboxPriority = "URGENT" | "ATTENTION" | "INFO";
export type InboxOrigin = "OPERATOR" | "NOUS" | "AGENT" | "COPILOT" | "SYSTEM";
export const INBOX_EVENT_TYPES = ["REQUEST", "ASK", "ANSWER", "PROGRESS", "REPORT", "UPDATE", "ALERT", "NOTE", "CLOSED", "REOPENED"] as const;
export type InboxEventType = typeof INBOX_EVENT_TYPES[number];

/** Plan clipboard:JD8EbQgQdRls (operator 24/11): the Inbox's four tabs over the same Threads; a Thread's tab is `inboxTabOf`. */
export const INBOX_NEWS = ["REPORT", "UPDATE", "PROGRESS", "ALERT"] as const;
export type InboxNews = typeof INBOX_NEWS[number];
export type InboxTab = "NEEDS" | "DONE" | "UPDATES" | "REQUESTS";

/**
 * Operator 27/11 (plan clipboard:va__qa_eBMYr §3; an agent's sign-in card offered "Go now" for 69 minutes after its browser handoff ran out): what a
 * hands ask's place looks like at this read, from what Space already holds (the pane, the live browsers, the handoff, the pane's reports). Never stored.
 */
export type InboxAskLiveState = "READY" | "EXPIRED" | "PAGE_GONE" | "PANE_CLOSED" | "PANE_GONE" | "MOVED_ON";
export interface InboxAskLive {
  state: InboxAskLiveState;
  /** One plain English line; MOVED_ON: the agent's own later report. A client says the state in its own language. */
  line: string;
  /** When it became so, where Space knows (the handoff ran out, the agent reported). */
  at?: string;
  /** READY under a browser handoff: when that runs out. */
  until?: string;
  /** READY or EXPIRED: the agent's own later report, info only; it never closes a card whose page waits (nous_msg:2b5890bf). */
  report?: string;
}

export interface InboxAsk {
  /** As written; whether it is still open is derived (`inboxThreadState`): no later ANSWER or CLOSED for its ref. */
  open: boolean;
  /** false: held for Nous (heldForNous, an allowance, a card whose pane is closed); it neither counts nor pushes. */
  forOperator: boolean;
  kind: "APPROVAL" | "QUESTION" | "HANDS" | "OFF_SPACE";
  options: string[];
  recommended?: string;
  /** A value the operator types (needs-you `answerKind`): the card leads with a text field, sent as ANSWER text. */
  answerKind?: "text";
  /** With answerKind "text": one box per value (needs-you `fields`). */
  fields?: NeedsYouField[];
  /** needs-you `deadline`: under 12 h the Thread reads URGENT (`inboxDeadlinePriority`). */
  deadline?: string;
  action?: string;
  always?: { key: string; label: string };
  files?: string[];
  checked?: string;
  goToPane?: { roomId: string; paneId: string; target?: string };
  category?: "RELEASE" | "DESTRUCTIVE" | "EXTERNAL" | "DIRECTION";
  /** An open hands ask of the operator's, on the Threads read only. */
  live?: InboxAskLive;
  /** Stage 4 (12/12): the operator asked back on this card and `who` owes the reply since `since` (needs-you `payload.back`); the Thread waits on them, not on the operator. */
  back?: { kind: "UNCLEAR" | "PROBLEM"; to: "AGENT" | "NOUS"; who: string; since: string };
  /** Stage 7 (12/12): a needs-you card's question as asked, so a question that changes on an open card writes a NOTE in the Thread. */
  question?: string;
}

export interface InboxThreadRefs {
  requestId?: string; planId?: string; roomId?: string; paneId?: string; ticketIds?: string[]; requestStatus?: NousRequestStatus;
  /** A done request: where its work is live (the Done card's Stable / Dev / No code). */
  where?: "stable" | "dev" | "no code";
}

export interface InboxThread {
  id: string;
  ownerUserId: string;
  /** Grouping key (§2.2), unique per owner: plan:<planId>, dedupe:<dedupeKey>, else the first record's own id (nous_msg:, nous_decision:, notification:). */
  key: string;
  title: string;
  origin: InboxOrigin;
  originLabel: string;
  waitingFor: InboxWaitingFor;
  unseen: boolean;
  closedAt: string | null;
  closedBy: "OPERATOR" | "SOURCE" | null;
  priority: InboxPriority;
  now: string;
  progress: number | null;
  refs: InboxThreadRefs;
  createdAt: string;
  lastEventAt: string;
}

export interface InboxEvent {
  id: string;
  threadId: string;
  at: string;
  type: InboxEventType;
  actor: string;
  title: string;
  body: string;
  priority: InboxPriority;
  /** The source record: notification:<id> | nous_decision:<id> | nous_msg:<id>. None on a thread-level CLOSED or REOPENED. */
  ref?: string;
  ask?: InboxAsk;
}

export interface InboxThreadState {
  waitingFor: InboxWaitingFor;
  unseen: boolean;
  closedAt: string | null;
  closedBy: "OPERATOR" | "SOURCE" | null;
  priority: InboxPriority;
  now: string;
  /** Every ask still open, oldest first: a Thread's card shows each of them (§2.2 safety rule). */
  openAsks: InboxEvent[];
  /** An operator's request on it is still open (not done, not answered). */
  openRequest: boolean;
  /** What its unseen news is, the kind that decides its tab first (a Done report, then an update, a progress line, an alert). */
  news: InboxNews | null;
}

// An internal id (nous_msg:…, mktmem:…, artifact:…, "FACT <id>"): a Thread's line never shows one; its timeline (Details) keeps them.
const INTERNAL_ID = /(?<![\w./-])(?:[a-z][a-z_]{1,20}:[A-Za-z0-9][\w-]{5,}(?:\/[\w-]+)*|FACT\s+[\w-]{8,})/;
const INTERNAL_IDS = new RegExp(INTERNAL_ID.source, "g");
/**
 * Operator 16/11 12:05 WIB («τι ειναι ολα αυτα τα κατεβατα need you???», plan clipboard:LkwKdOOh2mXK step 1): a card's line is one plain line,
 * its first, without internal ids or the brackets holding them, cut at a word; the whole text stays in the Thread's timeline.
 */
export function inboxPlainLine(text: string, max = 160): string {
  const first = (text.split("\n").map((line) => line.trim()).find(Boolean) ?? "").replace(/^[•*-]\s+/, "");
  // (?<!\s): a whitespace run is tried from its start only, so a long run without "(" or a stop is linear (CodeQL polynomial-redos).
  const line = first.replace(/(?<!\s)\s*\([^()]*\)/g, (group) => INTERNAL_ID.test(group) ? "" : group).replace(INTERNAL_IDS, "")
    .replace(/(?<!\s)\s+([.,;:])/g, "$1").replace(/\s{2,}/g, " ").trim();
  if (line.length <= max) return line;
  const space = line.lastIndexOf(" ", max);
  return `${line.slice(0, space > max * 0.6 ? space : max).trimEnd()}…`;
}

/** A Thread row's title, or "" when its body already opens with it (whole or cut with "…"), so the row says it once (Nous app 0.6.8 report). */
export function inboxRowTitle(title: string, body: string): string {
  const head = title.replace(/\s+/g, " ").trim().replace(/(?:…|\.\.\.)$/, "").trimEnd();
  const first = (body.split("\n").map((line) => line.trim()).find(Boolean) ?? "").replace(/^(?:#+\s+|\*\*)/, "").replace(/\s+/g, " ");
  return head && first.startsWith(head) ? "" : title;
}

// Operator 7/12 (ExampleAds card's line read «Checked first:»): a heading line is never the card's one line.
const HEADER_LINE = /^[^\n]{1,40}:$/;
/** Operator 7/12: an open operator ask that runs out within 12 h makes its Thread URGENT, read at request time (the stored priority stays its source's). */
export const INBOX_DEADLINE_URGENT_MS = 12 * 3_600_000;
export function inboxDeadlinePriority(priority: InboxPriority, asks: readonly Pick<InboxEvent, "ask">[], now = Date.now()): InboxPriority {
  return asks.some((event) => event.ask?.forOperator && event.ask.deadline && Date.parse(event.ask.deadline) - now < INBOX_DEADLINE_URGENT_MS) ? "URGENT" : priority;
}

const RANK: Record<InboxPriority, number> = { INFO: 0, ATTENTION: 1, URGENT: 2 };
/** The operator's Not relevant close: it closes a Thread even over an open request, which his Done never does (operator 16/11 12:41). */
export const INBOX_NOT_RELEVANT = "Not relevant";
const OPENS = new Set<InboxEventType>(["REQUEST", "ASK", "REPORT", "UPDATE", "ALERT"]);
const SEEN = new Set<InboxEventType>(["REPORT", "UPDATE", "ALERT"]);

/**
 * The one state (§3) from a Thread's events in the order they were recorded (insertion order, not `at`: a late sync may carry an earlier
 * source time). A ref's ANSWER or CLOSED settles every earlier opener of that ref; a ref-less CLOSED is the operator closing the Thread,
 * which an open ask for the operator always overrides, and an open request too unless he closed it as Not relevant.
 */
export function inboxThreadState(events: readonly InboxEvent[], threadTitle?: string): InboxThreadState {
  const settled = new Map<string, number>();
  let threadClosed = -1;
  let lastOpening = -1;
  events.forEach((event, index) => {
    if (event.type === "ANSWER" || event.type === "CLOSED") {
      if (event.ref) settled.set(event.ref, index);
      else if (event.type === "CLOSED") threadClosed = index;
    }
    if (OPENS.has(event.type)) lastOpening = index;
  });
  const latest = new Map<string, number>();
  events.forEach((event, index) => { if (event.ref && (event.type === "ASK" || event.type === "REQUEST")) latest.set(`${event.type}|${event.ref}`, index); });
  const live = (event: InboxEvent, index: number) => !event.ref || (settled.get(event.ref) ?? -1) < index;
  const openAsks = events.filter((event, index) => event.type === "ASK" && event.ref && latest.get(`ASK|${event.ref}`) === index && live(event, index));
  const openRequest = events.some((event, index) => event.type === "REQUEST" && event.ref && latest.get(`REQUEST|${event.ref}`) === index && live(event, index));
  // A progress line is news only while its request is open: a finished request is not kept open by the steps that led to it.
  const unseenItems = events.filter((event, index) => (SEEN.has(event.type) || (event.type === "PROGRESS" && openRequest)) && live(event, index) && threadClosed < index);
  const forOperator = openAsks.filter((event) => event.ask?.forOperator);
  const waitingFor: InboxWaitingFor = forOperator.length ? "OPERATOR" : openAsks.some((event) => event.ask?.back?.to === "AGENT") ? "AGENT" : openAsks.length || openRequest ? "NOUS" : "NOBODY";
  const unseen = unseenItems.length > 0;
  const last = events.at(-1);
  let closedAt: string | null = null;
  let closedBy: InboxThreadState["closedBy"] = null;
  const operatorClosed = threadClosed > lastOpening && (!openRequest || events[threadClosed]!.title === INBOX_NOT_RELEVANT);
  if (waitingFor !== "OPERATOR" && operatorClosed) [closedAt, closedBy] = [events[threadClosed]!.at, "OPERATOR"];
  else if (waitingFor === "NOBODY" && !unseen && last) [closedAt, closedBy] = [events.reduce((max, event) => event.at > max ? event.at : max, last.at), "SOURCE"];
  const priority = [...openAsks, ...unseenItems].reduce<InboxPriority>((top, event) => RANK[event.priority] > RANK[top] ? event.priority : top, "INFO");
  // A request in progress says where its work stands (its last progress line), seen or not.
  const pick = forOperator.at(-1) ?? unseenItems.at(-1) ?? openAsks.at(-1) ?? (openRequest ? events.findLast((event) => event.type === "PROGRESS") : undefined) ?? last;
  // A record whose title is the Thread's own (a one-record Thread) says what is new in its body, so a card never shows the title twice.
  const now = inboxPlainLine(!pick ? "" : pick.title !== threadTitle ? pick.title : pick.body.split("\n").map((line) => line.trim()).find((line) => line && line !== threadTitle && !HEADER_LINE.test(line)) ?? "");
  const news = INBOX_NEWS.find((type) => unseenItems.some((event) => event.type === type)) ?? null;
  return { waitingFor, unseen, closedAt, closedBy, priority, now, openAsks, openRequest, news };
}

type InboxBadgeThread = Pick<InboxThread, "closedAt" | "waitingFor" | "unseen" | "priority"> & { openRequest?: boolean; news?: InboxNews | null; refs?: InboxThreadRefs };
/**
 * Plan clipboard:JD8EbQgQdRls §3: an open request with a plan (an "important" one) whose news is an update or a progress line. It shows under
 * Updates too and counts once, however many steps were reported; an alert on a request still does not count.
 */
export const inboxRequestNews = (thread: InboxBadgeThread) =>
  !thread.closedAt && Boolean(thread.openRequest && thread.refs?.planId) && (thread.news === "UPDATE" || thread.news === "PROGRESS");
/** Whether a Thread counts in the badge (§4; INFO never counts, E2); other news on an open request sits under Requests and does not (plan LkwKdOOh2mXK step 10). */
export const inboxThreadCounts = (thread: InboxBadgeThread) =>
  !thread.closedAt && (thread.waitingFor === "OPERATOR" || (thread.unseen && !thread.openRequest && thread.priority !== "INFO") || inboxRequestNews(thread));
/** An open Thread's one tab: what waits on the operator, a Done report to see, other news, else the work in progress (what Nous holds included). */
export const inboxTabOf = (thread: InboxBadgeThread): InboxTab =>
  thread.waitingFor === "OPERATOR" ? "NEEDS" : thread.unseen && !thread.openRequest ? (thread.news === "REPORT" ? "DONE" : "UPDATES") : "REQUESTS";

/** The one badge every client shows, counted by the server: attention when at least one Thread waits on the operator. */
export function inboxBadge(threads: ReadonlyArray<InboxBadgeThread>): { badge: number; attention: boolean } {
  return { badge: threads.filter(inboxThreadCounts).length, attention: threads.some((thread) => !thread.closedAt && thread.waitingFor === "OPERATOR") };
}

/** GET /api/inbox (§10): what waits, read whole, then a page of closed Threads; `q` searches every Thread's words (closed ones inside `since`). */
export const inboxQuerySchema = z.object({
  /** The last page's `cursor` (closed Threads only). */
  cursor: z.string().min(1).max(300).optional(),
  // Technical: one page of closed Threads per request; the next comes with the cursor.
  limit: z.coerce.number().int().min(1).max(200).default(50),
  q: z.string().max(200).optional(),
  /** The History period's floor (HISTORY_FLOORS): closed Threads only; an open Thread shows whatever its age. */
  since: z.string().datetime({ offset: true }).optional(),
  /** UPDATES: the closed page holds only the Threads with an update of Nous's (the Updates tab's read ones, newest first). */
  tab: z.enum(["UPDATES"]).optional()
}).strict();
export type InboxQuery = z.infer<typeof inboxQuerySchema>;

export const INBOX_VERBS = ["APPROVE", "DECLINE", "ANSWER", "DONE", "DISMISS", "FOLLOW_UP"] as const;
export type InboxVerb = typeof INBOX_VERBS[number];
/**
 * POST /api/inbox/threads/:id/act: an answer goes to one open ask (`askId`, its ref); DONE and DISMISS act on the Thread. FOLLOW_UP (operator 2/12,
 * plan g4ym6_9tFv5J): on a request's Thread, `prompt` goes to Nous as a new operator message tied to that request, which reopens; `clientId` makes a retry answer the first send.
 */
export const inboxActInputSchema = z.object({
  verb: z.enum(INBOX_VERBS),
  askId: z.string().min(1).max(200).optional(),
  option: z.string().trim().min(1).max(500).optional(),
  /** Φ1.3: the answer by its id: a decision's (nousDecisionOptions) or a card's o<n>; `option` stays for older clients. */
  optionId: nousDecisionOptionIdSchema.optional(),
  text: z.string().trim().min(1).max(2_000).optional(),
  always: z.boolean().optional(),
  /** Stage 4 (12/12): as the card's own answer route takes it (notificationAnswerInputSchema `back`). */
  back: z.enum(["UNCLEAR", "PROBLEM"]).optional(),
  // As unbounded as a Nous chat message (nousSendInputSchema); the request body limit bounds it.
  prompt: z.string().trim().min(1).optional(),
  clientId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).optional()
}).strict().refine((input) => !["APPROVE", "DECLINE", "ANSWER"].includes(input.verb) || Boolean(input.askId), { message: "An answer names its ask.", path: ["askId"] })
  .refine((input) => input.verb !== "ANSWER" || Boolean(input.option || input.optionId || input.text), { message: "An answer needs an option or text.", path: ["text"] })
  .refine((input) => input.verb !== "FOLLOW_UP" || Boolean(input.prompt), { message: "Write what Nous should do next.", path: ["prompt"] });
export type InboxActInput = z.infer<typeof inboxActInputSchema>;
// Technical: the ids a select-all sends at once (the list's own page size).
export const inboxDoneAllInputSchema = z.object({ ids: z.array(z.string().min(1).max(200)).min(1).max(500) }).strict();

/** `held`: it waits only on Nous or an agent (asks held for Nous, no open request of the operator's): never an operator card or count. */
/** `openRequest`: an operator's request on it is still open; it shows under In progress, news or not, and leaves only when the work is done. */
/** `tab`: an open Thread's tab, counted by the server; `requestNews`: a request under Requests that shows under Updates too until its news is seen. */
/** `report`: an unseen Done report's text (the summary, then its "Checked: …" line). */
export type InboxThreadView = InboxThread & { openAsks: InboxEvent[]; held?: boolean; openRequest?: boolean; tab?: InboxTab; news?: InboxNews; requestNews?: boolean; report?: string;
  /** An open request's panes (its open-request records and plans; read when listed, never stored): who works on it and how far (operator 21/12). */
  workers?: InboxWorker[];
  /** A request's steps, true % and what holds it (request-track.ts; read when listed, never stored; operator 22/12). */
  track?: InboxTrack };
/** `progress`: its plan's %, else the pane's latest report's about this request; `status`: that report's (STARTED, PROGRESS, BLOCKED, DONE…); `closed`: the pane is gone. */
export interface InboxWorker { paneId: string; pane: string; room?: string; planId?: string; plan?: string; progress?: number; status?: string; closed?: boolean }
/** A request's way to Done. LIVE only when it waits on tickets or an app release. */
export type InboxTrackStepCode = "SENT" | "TAKEN" | "ASSIGNED" | "WORK" | "LIVE" | "CONFIRMED";
export interface InboxTrackStep { code: InboxTrackStepCode; state: "DONE" | "NOW" | "TODO"; at?: string; percent?: number }
/** Where a request stands, most telling first: what it waits on, or WORKING. A client says it in its own language. */
export const INBOX_TRACK_HOLDS = ["OPERATOR", "FAILED", "DECISION", "BLOCKED", "PANE_CLOSED", "PANE_ELSEWHERE", "PANE_SILENT", "WAITING", "NOT_STARTED",
  "WORKING", "TICKET_FAILED", "TICKET_QUEUED", "PROMOTE", "RELEASE", "NOT_CONFIRMED", "NO_OWNER", "NOT_TRACKED", "NOT_TAKEN"] as const;
export type InboxTrackHold = typeof INBOX_TRACK_HOLDS[number];
/** One line of a request's history: a pane's own report. */
export interface InboxTrackEntry { id: string; at: string; pane: string; status: string; summary: string; percent?: number; step?: number; ticket?: string; needs?: string; next?: string }
export interface InboxTrack {
  /** Its work's % (plans, projects, panes), four fifths of the whole when it must also go live; 100 only once Nous recorded it done. */
  percent: number;
  /** Some of its work reported no %: that part counts as 0. */
  unreported?: boolean;
  steps: InboxTrackStep[];
  /** Null once done. `who`: the pane; `detail`: its own words, the plan's wait, the tickets or the release; `since`: from when. */
  hold: { code: InboxTrackHold; who?: string; detail?: string; since?: string } | null;
  /** Opened threads only: its plans' steps and every report of its panes about it, newest first. */
  plans?: Array<{ id: string; title: string; steps: Array<{ title: string; status: string; progress: number; at?: string }> }>;
  history?: InboxTrackEntry[];
}
export interface InboxBadge { badge: number; attention: boolean }
export interface InboxPage extends InboxBadge {
  /** Waiting on the operator (URGENT first, then the oldest ask), unseen, working, then the closed page (newest first). */
  threads: InboxThreadView[];
  cursor: string | null;
  /** `working` counts the operator's own work in progress; `held` what Nous or an agent decides (shown folded, never in the header). */
  /** `tabs`: the four tabs' counters; needs + done + updates is the badge (an INFO Thread shows in its tab and is not counted). */
  summary: { operator: number; unseen: number; working: number; held?: number; tabs?: Record<"needs" | "done" | "updates" | "requests", number> };
}
/** `messageId`: FOLLOW_UP's new operator message (nous_msg:…); `reopened`: whether the request went back to In progress (false: it already was). */
export interface InboxActResult extends InboxBadge { thread: InboxThreadView | null; display: string | null; messageId?: string; reopened?: boolean }
