import type { FastifyInstance, FastifyRequest } from "fastify";
import type { z } from "zod";
import {
  inboxActInputSchema, inboxBadge, needsYou, inboxDeadlinePriority, inboxDoneAllInputSchema, inboxPlainLine, inboxQuerySchema, inboxRequestNews, inboxTabOf, inboxThreadCounts, inboxThreadState, type InboxActInput, type InboxActResult, type InboxAskLive, type InboxEvent, type InboxPage,
  type InboxThread, type InboxThreadView, type NotificationAnswerResult, type NotificationStatus, type NousDecision, type NousDecisionAnswerInput, type NousDecisionOptionId, needsYouOptionIdSchema, type NeedsYouOptionId, type SpaceNotification
} from "@space/contracts";
import type { InboxRepository } from "@space/db";
import { SpaceConflictError, SpaceNotFoundError } from "@space/runtime";
import { rankByWords } from "../nous/retrieval.js";
import type { RequestWork } from "./request-workers.js";
import type { InboxService } from "./service.js";

/**
 * «Εισερχόμενα» v2 step 2 (spec v2 §10, plan clipboard:aE7U1J_gU9OV): the Threads read, and the verbs on them. Every verb writes through the
 * source's own guarded path (the needs-you answer, Nous's decision answer or dismiss, the notification store); the Thread follows its records.
 */
export interface InboxRoutesDeps {
  routeOptions: Record<string, unknown>;
  owner(request: FastifyRequest): Promise<string>;
  assertPerson(request: FastifyRequest): void;
  parseBody<TSchema extends z.ZodTypeAny>(schema: TSchema, body: unknown): z.infer<TSchema>;
  parseQuery<TSchema extends z.ZodTypeAny>(schema: TSchema, query: unknown): z.infer<TSchema>;
  repository: InboxRepository;
  inbox: Pick<InboxService, "syncRef" | "closeByOperator" | "seenProgress" | "badge" | "rebuild" | "rebuildCard">;
  notifications: {
    get(owner: string, id: string): Promise<SpaceNotification | null>;
    setStatus(owner: string, id: string, status: Exclude<NotificationStatus, "OPEN">, payload?: Record<string, unknown>, reason?: string): Promise<SpaceNotification | null>;
  };
  answerNeedsYou(request: FastifyRequest, id: string, input: { option?: string; optionId?: NeedsYouOptionId; text?: string; always?: boolean; back?: "UNCLEAR" | "PROBLEM" }): Promise<NotificationAnswerResult>;
  answerDecision(request: FastifyRequest, owner: string, id: string, input: NousDecisionAnswerInput): Promise<NousDecision>;
  dismissDecision(owner: string, id: string): Promise<NousDecision | null>;
  /** ask-live.ts: the live state of the open hands cards among these notification ids. */
  askLive?(owner: string, refs: string[]): Promise<Map<string, InboxAskLive>>;
  /**
   * request-follow-up.ts (plan g4ym6_9tFv5J): FOLLOW_UP's prompt to Nous, tied to the Thread's request, which reopens; the Thread shows the prompt
   * at once. Without it the verb is refused.
   */
  followUp?(request: FastifyRequest, owner: string, thread: InboxThread, events: InboxEvent[], input: { prompt: string; clientId?: string }): Promise<{ messageId: string; reopened: boolean }>;
  /** request-workers.ts: each open request's panes, steps, % and what holds it; `detail` (one opened Thread) adds its history. */
  workers?(owner: string, threads: readonly InboxThreadView[], detail?: boolean): Promise<Map<string, RequestWork>>;
  /** The operator's time zone: a date in the search is his day (UTC without it). */
  timeZone?(owner: string): Promise<string>;
}

// A date in the search is a day, not words (operator 27/11): d/m[/yyyy], d.m.yyyy, d-m-yyyy or yyyy-mm-dd, day first as the Inbox shows it.
const DATE = /\b(?:(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}|\d{2}))?)\b/g;
export const dayIn = (at: string | Date, timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
export function searchDays(q: string, now: Date, timeZone: string): { days: Set<string>; words: string } {
  const days = new Set<string>();
  const words = q.replace(DATE, (match, isoYear?: string, isoMonth?: string, isoDay?: string, day?: string, month?: string, year?: string) => {
    const y = Number(isoYear ?? (year ? (year.length === 2 ? `20${year}` : year) : dayIn(now, timeZone).slice(0, 4)));
    const [m, d] = [Number(isoMonth ?? month), Number(isoDay ?? day)];
    if (m < 1 || m > 12 || d < 1 || d > 31) return match;
    days.add(`${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
    return " ";
  }).replace(/\s+/g, " ").trim();
  return { days, words };
}

const RANK = { URGENT: 2, ATTENTION: 1, INFO: 0 } as const;
const SEEN = new Set(["REPORT", "UPDATE", "ALERT"]);
const newest = (left: InboxThread, right: InboxThread) => right.lastEventAt.localeCompare(left.lastEventAt) || right.id.localeCompare(left.id);
const waits = (record: SpaceNotification) => record.status === "OPEN" || record.status === "READ";
const isDecision = (ref: string) => ref.startsWith("nous_decision:");
const isRequest = (ref: string) => ref.startsWith("nous_msg:");
const ALREADY = "Already answered.";

/**
 * The rows a Thread shows. A request a follow-up reopened (plan g4ym6_9tFv5J) is said by the follow-up's own row: the request's opener the
 * requests sync appends again (it keeps the request open) would repeat the original request under the prompt (lab 2/12), so it is not shown.
 */
export function shownEvents(events: readonly InboxEvent[]): InboxEvent[] {
  return events.filter((event, index) => {
    if (event.type !== "REQUEST" || !event.ref) return true;
    const before = events.slice(0, index);
    const settled = before.findLastIndex((row) => row.ref === event.ref && (row.type === "CLOSED" || row.type === "ANSWER"));
    if (settled < 0 || !before.some((row) => row.type === "REQUEST" && row.ref === event.ref)) return true;
    return !before.slice(settled + 1).some((row) => row.type === "REQUEST" && row.ref !== event.ref);
  });
}

export function registerInboxRoutes(app: FastifyInstance, deps: InboxRoutesDeps): void {
  const { routeOptions, repository, inbox } = deps;

  function viewFrom(thread: InboxThread, events: InboxEvent[]) {
    const state = inboxThreadState(events, thread.title);
    // Plan LkwKdOOh2mXK step 1: what waits only on Nous or an agent is held (a folded line), never the operator's card or count.
    // 12/12 (plan clipboard:wPbwNNNHg2q7 stage 4): one whose asker owes the operator a reply to his question back is shown, with whom it waits on.
    const held = !thread.closedAt && state.waitingFor === "NOUS" && !state.unseen && !state.openRequest && !state.openAsks.some((event) => event.ask?.back);
    const openRequest = !thread.closedAt && state.openRequest;
    // Plan clipboard:JD8EbQgQdRls: the Thread's tab and the kind of its news, said once here for every client.
    const tabbed = { ...thread, openRequest, news: state.news };
    // A request's plan done: its newest progress line's text is the answer (only a done report has one), read on the card first.
    const answer = events.findLast((event) => event.type === "PROGRESS")?.body;
    const tabs = thread.closedAt ? {} : { tab: inboxTabOf(tabbed), ...(state.news ? { news: state.news } : {}), ...(inboxRequestNews(tabbed) && inboxTabOf(tabbed) === "REQUESTS" ? { requestNews: true } : {}),
      // The Done card's text (summary and its Checked line), so no client reads the Thread's events for it.
      ...(state.news === "REPORT" ? { report: events.findLast((event) => event.type === "REPORT")!.body } : answer ? { report: answer } : {}) };
    return { events, state, view: (asks: InboxEvent[]): InboxThreadView => ({ ...thread, priority: inboxDeadlinePriority(thread.priority, asks), now: inboxPlainLine(thread.now), openAsks: asks, ...(held ? { held } : {}), ...(openRequest ? { openRequest } : {}), ...tabs }) };
  }
  async function load(owner: string, thread: InboxThread) {
    return viewFrom(thread, await repository.events(owner, thread.id));
  }
  /** Plan clipboard:va__qa_eBMYr §3: each open hands ask of the operator's says what its place looks like now (read here, never stored). */
  async function withLive(owner: string, list: InboxThreadView[], detail = false): Promise<InboxThreadView[]> {
    const hands = (event: InboxEvent) => Boolean(event.ask?.forOperator && event.ask.kind === "HANDS" && event.ref?.startsWith("notification:"));
    const refs = list.flatMap((thread) => thread.openAsks.filter(hands).map((event) => event.ref!));
    const [live, workers] = await Promise.all([deps.askLive && refs.length ? deps.askLive(owner, refs).catch(() => null) : null, deps.workers?.(owner, list, detail).catch(() => null)]);
    if (workers?.size) list = list.map((thread) => ({ ...thread, ...workers.get(thread.id) }));
    if (!live?.size) return list;
    return list.map((thread) => ({ ...thread, openAsks: thread.openAsks.map((event) => event.ask && live.has(event.ref ?? "") ? { ...event, ask: { ...event.ask, live: live.get(event.ref!)! } } : event) }));
  }
  const view = async (owner: string, thread: InboxThread) => { const loaded = await load(owner, thread); return (await withLive(owner, [loaded.view(loaded.state.openAsks)]))[0]!; };
  async function views(owner: string, threads: readonly InboxThread[]): Promise<InboxThreadView[]> {
    if (!threads.length) return [];
    const byThread = await repository.eventsOfThreads(owner, threads.map((thread) => thread.id));
    return withLive(owner, threads.map((thread) => { const loaded = viewFrom(thread, byThread.get(thread.id) ?? []); return loaded.view(loaded.state.openAsks); }));
  }
  async function found(owner: string, id: string) {
    const thread = await repository.thread(owner, id);
    if (!thread) throw new SpaceNotFoundError("That thread does not exist.");
    return thread;
  }

  app.get("/api/inbox", routeOptions, async (request): Promise<InboxPage> => {
    const owner = await deps.owner(request);
    const { cursor, limit, q, since, tab } = deps.parseQuery(inboxQuerySchema, request.query);
    const open = await views(owner, await repository.threads(owner, { open: true }));
    const badge = inboxBadge(open);
    const operator = open.filter((thread) => thread.waitingFor === "OPERATOR");
    // Operator 16/11 12:41: every open request of his is In progress, news or not (its news is seen with «All new OK»).
    const unseen = open.filter((thread) => thread.waitingFor !== "OPERATOR" && thread.unseen && !thread.openRequest).sort(newest);
    const working = open.filter((thread) => thread.waitingFor !== "OPERATOR" && (!thread.unseen || thread.openRequest) && !thread.held).sort(newest);
    const held = open.filter((thread) => thread.waitingFor !== "OPERATOR" && !thread.unseen && thread.held).sort(newest);
    const counted = (name: InboxThreadView["tab"]) => open.filter((thread) => thread.tab === name && inboxThreadCounts(thread)).length;
    const summary = { operator: operator.length, unseen: unseen.length, working: working.length, held: held.length,
      tabs: { needs: operator.length, done: counted("DONE"), updates: counted("UPDATES") + open.filter((thread) => thread.requestNews).length, requests: working.length } };
    if (q?.trim()) {
      // Every Thread's words, ranked; no count cuts it (closed Threads inside the History period). A date keeps that day's Threads.
      const zone = await deps.timeZone?.(owner) ?? "UTC";
      const { days, words } = searchDays(q, new Date(), zone);
      const texts = await repository.threadTexts(owner, since);
      const found = words ? rankByWords(texts, (entry) => entry.text, words).map(({ doc }) => doc.thread) : texts.map((entry) => entry.thread).sort(newest);
      // shortcut: a Thread's day is when it began or last moved, not each event's; read event times if a day in between is asked for.
      const onDay = (thread: InboxThread) => !days.size || [thread.createdAt, thread.lastEventAt].some((at) => days.has(dayIn(at, zone)));
      return { ...badge, summary, cursor: null, threads: await views(owner, found.filter(onDay)) };
    }
    const firstAsk = (thread: InboxThreadView) => thread.openAsks.find((ask) => ask.ask?.forOperator)?.at ?? thread.lastEventAt;
    operator.sort((left, right) => RANK[right.priority] - RANK[left.priority] || firstAsk(left).localeCompare(firstAsk(right)));
    const [at, id] = cursor?.split("|") ?? [];
    const closed = await repository.closedThreads(owner, { limit, ...(at && id ? { after: { at, id } } : {}), ...(since ? { since } : {}), ...(tab === "UPDATES" ? { holding: "UPDATE" as const } : {}) });
    const last = closed.at(-1);
    return { ...badge, summary, cursor: closed.length === limit && last ? `${last.lastEventAt}|${last.id}` : null,
      // The open Threads come with the first page; the next pages carry closed ones only.
      threads: [...(cursor ? [] : [...operator, ...unseen, ...working, ...held]), ...closed.map((thread) => ({ ...thread, now: inboxPlainLine(thread.now), openAsks: [] }))] };
  });

  app.get("/api/inbox/threads/:id", routeOptions, async (request) => {
    const owner = await deps.owner(request);
    const { events, state, view: of } = await load(owner, await found(owner, String((request.params as { id?: unknown }).id ?? "")));
    return { thread: (await withLive(owner, [of(state.openAsks)], true))[0]!, events: shownEvents(events) };
  });

  /** One verb on one Thread; the refs it wrote to, to sync. */
  async function act(request: FastifyRequest, owner: string, thread: InboxThread, input: InboxActInput): Promise<{ refs: string[]; display: string | null; close: boolean; seen?: boolean }> {
    const { events, state } = await load(owner, thread);
    if (input.verb === "APPROVE" || input.verb === "DECLINE" || input.verb === "ANSWER") {
      const ask = state.openAsks.find((event) => event.ref === input.askId);
      // An ask this Thread once held but no longer waits on was answered elsewhere: the client's tap still lands as done.
      if (!ask?.ref && input.askId && events.some((event) => event.ref === input.askId)) {
        // Words for a card that closed meanwhile still go to Nous (answerNeedsYou forwards them); a tap is just done.
        if (input.text?.trim() && !isDecision(input.askId)) return { refs: [input.askId], display: (await deps.answerNeedsYou(request, input.askId, { ...(input.option ? { option: input.option } : {}), text: input.text })).display, close: false };
        return { refs: [input.askId], display: ALREADY, close: false };
      }
      if (!ask?.ref) throw new SpaceConflictError("That ask no longer waits for an answer.");
      try {
        if (isDecision(ask.ref)) {
          deps.assertPerson(request);
          // Φ1.3: an option goes by its id (an older client's label names it exactly); words alone reach Nous through service.answer.
          const index = input.option ? ask.ask?.options.indexOf(input.option) ?? -1 : -1;
          const picked = input.optionId ?? (index >= 0 ? `o${index}` as NousDecisionOptionId : null);
          if (input.verb === "ANSWER" && input.option && !picked) throw new SpaceConflictError("That is not one of this question's answers.");
          const answer: NousDecisionAnswerInput = input.verb === "ANSWER" ? { answer: "ANSWER", ...(picked ? { optionId: picked } : {}), ...(input.text ? { text: input.text } : {}) }
            : { answer: input.verb, ...(input.text ? { text: input.text } : {}), ...(input.always && input.verb === "APPROVE" ? { always: true } : {}) };
          await deps.answerDecision(request, owner, ask.ref, answer);
          return { refs: [ask.ref], display: null, close: false };
        }
        // A card's answers are its own options, by id; Approve and Decline pick the option of exactly that name (Space's own labels), never a word match.
        const option = input.option ?? (input.verb === "ANSWER" ? undefined : ask.ask?.options.find((entry) => entry === (input.verb === "APPROVE" ? "Approve" : "Decline")));
        const optionId = input.optionId ? needsYouOptionIdSchema.safeParse(input.optionId).data : undefined;
        if (input.optionId && !optionId) throw new SpaceConflictError("That is not one of this question's answers.");
        if (!option && !optionId && !input.text) throw new SpaceConflictError("Pick one of this question's answers or write one.");
        const result = await deps.answerNeedsYou(request, ask.ref, { ...(option ? { option } : {}), ...(optionId ? { optionId } : {}), ...(input.text ? { text: input.text } : {}), ...(input.always ? { always: true } : {}),
          ...(input.back ? { back: input.back } : {}) });
        return { refs: [ask.ref], display: result.display, close: false };
      } catch (error) {
        // The source says it was answered already (a stale Thread still held the ask): catch the Thread up; any other refusal stands.
        if (!(error instanceof SpaceConflictError)) throw error;
        await inbox.syncRef(owner, ask.ref);
        if ((await load(owner, thread)).state.openAsks.some((event) => event.ref === ask.ref)) throw error;
        return { refs: [], display: ALREADY, close: false };
      }
    }
    if (input.verb === "DONE" && state.openAsks.some((event) => event.ask?.forOperator)) throw new SpaceConflictError("Something on this thread still waits for your answer.");
    const refs: string[] = [];
    const dismissed = input.verb === "DISMISS" ? { dismissed: { at: new Date().toISOString() } } : undefined;
    // DISMISS (E3, confirmed in the client) cancels every open ask: a decision closes unanswered, a card is acknowledged as dismissed.
    for (const ask of input.verb === "DISMISS" ? state.openAsks : []) {
      if (!ask.ref || isRequest(ask.ref)) continue;
      if (isDecision(ask.ref)) { deps.assertPerson(request); await deps.dismissDecision(owner, ask.ref); }
      else await ackIfWaiting(owner, ask.ref, dismissed, "dismissed in the inbox");
      refs.push(ask.ref);
    }
    // What the Thread reported (Done, updates, alerts) and still waits on the operator's eyes is acknowledged.
    for (const ref of new Set(events.filter((event) => SEEN.has(event.type) && event.ref && !isDecision(event.ref) && !isRequest(event.ref)).map((event) => event.ref!))) {
      if (await ackIfWaiting(owner, ref, dismissed, input.verb === "DONE" ? "done in the inbox" : "dismissed in the inbox")) refs.push(ref);
    }
    // «All new OK» or Done on a request Nous still works on (16/11): its news is seen, the request stays in progress.
    return { refs, display: null, close: input.verb === "DISMISS" || !state.openRequest, seen: true };
  }
  async function ackIfWaiting(owner: string, id: string, payload: Record<string, unknown> | undefined, reason: string) {
    const record = await deps.notifications.get(owner, id);
    return record && waits(record) ? Boolean(await deps.notifications.setStatus(owner, id, "ACKED", payload, reason)) : false;
  }
  async function settle(owner: string, threadId: string, done: { refs: string[]; close: boolean; seen?: boolean }, notRelevant = false) {
    for (const ref of done.refs) await inbox.syncRef(owner, ref);
    if (done.close) await inbox.closeByOperator(owner, threadId, notRelevant);
    // Seen on a request still in progress: its progress lines are seen too, the request stays under Requests.
    else if (done.seen) await inbox.seenProgress(owner, threadId);
  }

  app.post("/api/inbox/threads/:id/act", routeOptions, async (request): Promise<InboxActResult> => {
    const owner = await deps.owner(request);
    const thread = await found(owner, String((request.params as { id?: unknown }).id ?? ""));
    const input = deps.parseBody(inboxActInputSchema, request.body);
    if (input.verb === "FOLLOW_UP") return followUp(request, owner, thread, input);
    const done = await act(request, owner, thread, input);
    await settle(owner, thread.id, done, input.verb === "DISMISS");
    const after = await repository.thread(owner, thread.id);
    return { ...await inbox.badge(owner), thread: after ? await view(owner, after) : null, display: done.display };
  });

  /** One more prompt in a request's Thread: it goes to Nous as a follow-up of that request; what the Thread reported is seen. */
  async function followUp(request: FastifyRequest, owner: string, thread: InboxThread, input: InboxActInput): Promise<InboxActResult> {
    if (!deps.followUp) throw new SpaceConflictError("Follow-ups cannot be sent from here.");
    if (!thread.refs.requestId) throw new SpaceConflictError("Only a request's thread takes a follow-up.");
    const { events } = await load(owner, thread);
    // He read the Done (and the updates) he writes under: they are acknowledged, so the reopened request is no longer a Done to see. First, so
    // their closing rows come before his prompt (lab 2/12: acked after, "Nous · closed · Your request is done" read under the prompt as if it closed again).
    for (const ref of new Set(events.filter((event) => SEEN.has(event.type) && event.ref && !isDecision(event.ref) && !isRequest(event.ref)).map((event) => event.ref!))) {
      if (await ackIfWaiting(owner, ref, undefined, "followed up in the inbox")) await inbox.syncRef(owner, ref);
    }
    const sent = await deps.followUp(request, owner, thread, events, { prompt: input.prompt!, ...(input.clientId ? { clientId: input.clientId } : {}) });
    await inbox.seenProgress(owner, thread.id);
    const after = await repository.thread(owner, thread.id);
    return { ...await inbox.badge(owner), thread: after ? await view(owner, after) : null, display: null, messageId: sent.messageId, reopened: sent.reopened };
  }

  /** Operator 7/12: rebuilds every open Needs you card with today's code (after a change to how cards are made); deletes nothing. */
  app.post("/api/inbox/rebuild", routeOptions, async (request) => {
    const owner = await deps.owner(request);
    return { ...await inbox.rebuild(owner), ...await inbox.badge(owner) };
  });

  /** Needs you plan step 11 (operator 12/12): one waiting card made again as today's producers write it, with its Thread; another user's card is 404. */
  app.post("/api/notifications/:id/rebuild", routeOptions, async (request) => {
    const owner = await deps.owner(request);
    const id = String((request.params as { id?: unknown }).id ?? "");
    const card = await deps.notifications.get(owner, id);
    if (!card) throw new SpaceNotFoundError(`Notification ${id} was not found.`);
    if (!needsYou(card) || (card.status !== "OPEN" && card.status !== "READ")) throw new SpaceConflictError("Only a Needs you card that still waits can be rebuilt.");
    const { card: notification, remade, gaps } = await inbox.rebuildCard(owner, card);
    return { notification, remade, gaps };
  });

  /** «Όλα Done» on a selection: what still waits for an answer is skipped, not closed. */
  app.post("/api/inbox/done-all", routeOptions, async (request) => {
    const owner = await deps.owner(request);
    const { ids } = deps.parseBody(inboxDoneAllInputSchema, request.body);
    const done: string[] = [];
    const skipped: string[] = [];
    for (const id of ids) {
      const thread = await repository.thread(owner, id);
      if (!thread || thread.closedAt) { skipped.push(id); continue; }
      try {
        await settle(owner, id, await act(request, owner, thread, { verb: "DONE" }));
        done.push(id);
      } catch (error) {
        if (!(error instanceof SpaceConflictError)) throw error;
        skipped.push(id);
      }
    }
    return { ...await inbox.badge(owner), done, skipped };
  });
}
