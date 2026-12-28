import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { InboxEvent, InboxPage, InboxTab, InboxThreadView, InboxTrack, NousDecision, NousOverview, NousPaneBoard, SpaceNotification } from "@space/contracts";
import { inboxPlainLine, inboxRowTitle, inboxTabOf, inboxThreadCounts, NEEDS_YOU_OPTION_IDS } from "@space/contracts";
import { useKeptState } from "../copilot-kit/kept-answers.js";
import { api } from "../../api.js";
import { DockButton, DockChips, DockSearch, DockState, useDockConfirm } from "../dock-kit/DockKit.js";
import { Bell } from "../ui-theme/app-icons.js";
import { ChatMarkdown } from "../agent-pane/ChatMarkdown.js";
import { formatUserTime } from "../date-time-settings/date-time-settings.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";
import { AgentFileMentions, FileMentionText } from "../terminal-pane/AgentFileLinks.js";
import { refreshNotifications, useNotificationStore } from "../notifications/notification-store.js";
import { NeedsYouCard, type NeedsYouBoardPane } from "../needs-you/NeedsYouCard.js";
import { NeedsYouFiles } from "../needs-you/NeedsYouFiles.js";
import { NOUS_DONE_OPEN_EVENT, consumeInboxView } from "./nous-done-events.js";
import { planUnblocks } from "./NousNeedsYou.js";
import { DoneTickets } from "./NousDone.js";
import { STATUS_LABELS } from "./NousRequests.js";
import { RequestPlanSteps, RequestProgress, RequestReportRow } from "./RequestTrack.js";
import { useNousUiState } from "./nous-ui-state.js";
import { scrollWithin } from "./nous-scroll.js";
import "./nous-done.css";

const dropSettled = (current: ReadonlyMap<string, boolean>) => [...current.values()].some(Boolean) ? new Map([...current].filter(([, settled]) => !settled)) : current;
const followUpClientId = () => globalThis.crypto?.randomUUID?.() ?? `fu-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const messageOf = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);
type Group = "operator" | "new" | "working" | "closed";
/** Plan clipboard:JD8EbQgQdRls (operator 24/11): the Inbox's four tabs, in the order the first one with something opens. */
/** The server's four tabs and the Archive: every closed Thread whatever its tab (operator 27/11: read updates leave Updates). */
export type InboxTabChoice = InboxTab | "ARCHIVE";
export const INBOX_TABS = ["NEEDS", "DONE", "UPDATES", "REQUESTS", "ARCHIVE"] as const satisfies readonly InboxTabChoice[];
const TAB_LABELS: Record<InboxTabChoice, string> = { NEEDS: "Needs you", DONE: "Done", UPDATES: "Updates", REQUESTS: "Requests", ARCHIVE: "Archived" };
const TAB_EMPTY: Record<InboxTabChoice, string> = { NEEDS: "Nothing waits for you", DONE: "You’re up to date", UPDATES: "No updates yet", REQUESTS: "No request in progress", ARCHIVE: "Nothing archived yet" };
const WHERE_LABELS = { stable: "Stable", dev: "Dev", "no code": "No code" } as const;
/** The tab he chose, kept on this device (nous-ui-state); null: the first tab with something. NousDock writes it for a toast, pop-up or push. */
export const INBOX_TAB_KEY = "inbox.tab";
/** Operator 28/11: every tab's cards sort by when he sent them or by their last news; «No update longest» shows what is stuck. Kept per user (nous-ui-state). */
const INBOX_SORTS = { NEWEST: "Newest first", OLDEST: "Oldest first", UPDATED: "Latest update", QUIET: "No update longest" } as const;
type InboxSort = keyof typeof INBOX_SORTS;
const isInboxSort = (value: unknown): value is InboxSort => typeof value === "string" && value in INBOX_SORTS;
const byInboxSort: Record<InboxSort, (left: InboxThreadView, right: InboxThreadView) => number> = {
  NEWEST: (left, right) => right.createdAt.localeCompare(left.createdAt), OLDEST: (left, right) => left.createdAt.localeCompare(right.createdAt),
  UPDATED: (left, right) => right.lastEventAt.localeCompare(left.lastEventAt), QUIET: (left, right) => left.lastEventAt.localeCompare(right.lastEventAt)
};
export const isInboxTabChoice = (value: unknown): value is InboxTabChoice | null => value === null || INBOX_TABS.includes(value as InboxTabChoice);
export const inboxGroupOf = (thread: InboxThreadView): Group =>
  thread.closedAt ? "closed" : thread.waitingFor === "OPERATOR" ? "operator" : thread.unseen && !thread.openRequest ? "new" : "working";
const EVENT_LABELS: Record<InboxEvent["type"], string> = { REQUEST: "Request", ASK: "Asked", ANSWER: "Answered", PROGRESS: "Progress", REPORT: "Report",
  UPDATE: "Update", ALERT: "Alert", NOTE: "Nous note", CLOSED: "Closed", REOPENED: "Reopened" };

/** The bell, a toast or the phone's push asks for this view; the dock is lazy, so the request waits for its mount (nous-done-events.ts). */
export function useInboxView(onOpen: () => void): void {
  const callback = useRef(onOpen);
  callback.current = onOpen;
  useEffect(() => {
    const open = () => { if (consumeInboxView()) callback.current(); };
    window.addEventListener(NOUS_DONE_OPEN_EVENT, open);
    open();
    return () => window.removeEventListener(NOUS_DONE_OPEN_EVENT, open);
  }, []);
}

/** What one Thread card renders its asks with: the source's own card when the dock holds the record (spec §6), else the Thread's verbs. */
export interface InboxCardSources {
  decisions: NousDecision[];
  needs: SpaceNotification[] | null;
  panes?: Map<string, NeedsYouBoardPane>;
  plans?: NousOverview["plans"];
  /** `onSend` gets the answer's request when the card leaves the list with it (operator 14/12). */
  renderDecision(decision: NousDecision, onSend?: (work: Promise<unknown>) => void): ReactNode;
  onOpenPlan(id: string): void;
  /** The list keeps one needs-you card open (the one a toast or pop-up was clicked for, first); without it each card keeps its own. */
  openCard?: { id: string | null; set(id: string | null): void };
}

/**
 * One Thread (spec v2 §6): a strip by who it waits on, who and what, its line now, meta and progress; the current step's answer only; a click
 * opens its timeline (Nous's notes folded). The same card in Conversation (E5).
 */
export function InboxThreadCard({ thread, sources, onChanged, asUpdate, leave }: { thread: InboxThreadView; sources: InboxCardSources; onChanged(): void; asUpdate?: boolean;
  /** The list hides the card at once and brings it back with the error if `work` fails (operator 14/12). */
  leave?(work: Promise<unknown>): void }) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const { confirm, confirmDialog } = useDockConfirm();
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState("");
  const group = inboxGroupOf(thread);
  // An answered ask leaves the card at once (operator 13/11: every action reacts at once); a failure brings it back with the error.
  const [answered, setAnswered] = useState<string | null>(null);
  const asks = thread.openAsks.filter((event) => event.ask?.forOperator && event.ref !== answered);
  // Operator 14/12: what takes the card away (Done, Not relevant, its last ask's answer) leaves at once and runs in the background.
  const leaves = leave && asks.length <= 1 ? leave : undefined;
  const act = async (input: Parameters<typeof api.actInbox>[1]) => {
    setError(null);
    if (input.askId) setAnswered(input.askId);
    const work = api.actInbox(thread.id, input);
    if (leaves && (!input.askId || asks.length <= 1)) { leaves(work); return true; }
    setBusy(true);
    try { await work; setText(""); onChanged(); void refreshNotifications(); return true; }
    catch (failure) { setAnswered(null); setError(messageOf(failure, "That did not work. Try again.")); return false; }
    finally { setBusy(false); }
  };
  // Plan g4ym6_9tFv5J (operator 2/12): one more prompt under a request reopens it for Nous. It shows at once with In progress; a failure gives the text back.
  const [prompt, setPrompt] = useState("");
  const [followUp, setFollowUp] = useState<{ text: string; at: string; sent: boolean; seen: string } | null>(null);
  // Sent, it stays until the Thread holds it (its timeline, opened on send, shows it and Nous's answer).
  useEffect(() => { setFollowUp((current) => current?.sent && current.seen !== thread.lastEventAt ? null : current); }, [thread.lastEventAt, followUp?.sent]);
  const sendFollowUp = async () => {
    const value = prompt.trim();
    if (!value || (followUp && !followUp.sent)) return;
    setError(null);
    setPrompt("");
    setExpanded(true);
    setFollowUp({ text: value, at: new Date().toISOString(), sent: false, seen: thread.lastEventAt });
    try {
      await api.actInbox(thread.id, { verb: "FOLLOW_UP", prompt: value, clientId: followUpClientId() });
      setFollowUp((current) => current && { ...current, sent: true });
      onChanged();
      void refreshNotifications();
    } catch (failure) {
      setFollowUp(null);
      setPrompt((current) => current || value);
      setError(messageOf(failure, "The prompt was not sent. Try again."));
    }
  };
  const status = followUp ? "IN_PROGRESS" : thread.closedAt ? undefined : thread.refs.requestStatus;
  const dismiss = async () => {
    // E3: an ask still open is cancelled unanswered, so it is confirmed first.
    if (asks.length && !(await confirm({ title: t("Not relevant to you?"), message: t("What it still asks is cancelled without an answer and the thread closes."), confirmLabel: t("Not relevant") }))) return;
    await act({ verb: "DISMISS" });
  };
  const cardOf = (event: InboxEvent) => event.ref && !sources.decisions.some((item) => item.id === event.ref) ? sources.needs?.find((item) => item.id === event.ref) : undefined;
  // Plan clipboard:va__qa_eBMYr: a Thread whose one open ask is a needs-you card IS that card; its history and Close without answering live in it.
  const single = asks.length === 1 ? cardOf(asks[0]!) : undefined;
  const askNode = (event: InboxEvent) => {
    const decision = event.ref ? sources.decisions.find((item) => item.id === event.ref) : undefined;
    if (decision) return <div key={event.id} style={{ display: "contents" }}>{sources.renderDecision(decision, leaves)}</div>;
    const card = cardOf(event);
    if (card) return <NeedsYouCard key={event.id} variant="row" item={card} pane={card.paneId ? sources.panes?.get(card.paneId) : undefined} unblocks={planUnblocks(card, sources.plans ?? [])}
      {...(sources.openCard ? { open: sources.openCard.id === card.id, onOpenChange: (open: boolean) => sources.openCard!.set(open ? card.id : null) } : {})}
      onOpenPlan={sources.onOpenPlan} onAnswered={onChanged} onSend={leaves} panes={sources.panes} live={event.ask?.live}
      {...(single ? { onDismiss: () => act({ verb: "DISMISS" }), history: <InboxThreadHistory thread={thread} own={card.id} /> } : {})} />;
    // shortcut: a record the dock has not loaded answers through the Thread's verbs (no Go to pane); its source card covers that once loaded.
    // Its files show here though (operator nous_msg:acb1aa48, 23/11: an approval of two .md files reached the Nous app with no way to read them).
    const ask = event.ask!;
    const approval = ask.kind === "APPROVAL" && !ask.options.length;
    return (
      <div key={event.id} className="inbox-ask" data-ask-ref={event.ref}>
        {event.title !== thread.title && inboxRowTitle(event.title, event.body) ? <p className="inbox-ask-title">{event.title}</p> : null}
        {event.body ? <div className="inbox-ask-body">{expanded ? <ChatMarkdown content={event.body} /> : inboxPlainLine(event.body)}</div> : null}
        <NeedsYouFiles refs={ask.files} />
        <div className="inbox-ask-actions">
          {approval ? <>
            <DockButton tone="primary" disabled={busy} onClick={() => void act({ verb: "APPROVE", askId: event.ref })}>{t("Approve")}</DockButton>
            {ask.always ? <DockButton disabled={busy} onClick={() => void act({ verb: "APPROVE", askId: event.ref, always: true })}>{t("Always approve")}</DockButton> : null}
            <DockButton disabled={busy} onClick={() => void act({ verb: "DECLINE", askId: event.ref })}>{t("Decline")}</DockButton>
          </> : ask.options.map((option, index) => (
            <DockButton key={option} tone={option === ask.recommended ? "primary" : "default"} disabled={busy} onClick={() => void act({ verb: "ANSWER", askId: event.ref, optionId: NEEDS_YOU_OPTION_IDS[index]! })}>{option}</DockButton>
          ))}
        </div>
        <form className="inbox-ask-answer" onSubmit={(submit) => { submit.preventDefault(); if (text.trim()) void act({ verb: "ANSWER", askId: event.ref, text: text.trim() }); }}>
          <input className="dock-kit-field" value={text} onChange={(change) => setText(change.target.value)} maxLength={2_000} aria-label={t("Your answer")} placeholder={t("Answer…")} />
          <DockButton type="submit" disabled={busy || !text.trim()}>{t("Send")}</DockButton>
        </form>
      </div>
    );
  };
  // Operator 01/12: under Updates a request in progress leads with its new step, so it never reads as a finished request.
  const update = asUpdate && thread.requestNews && thread.now && !asks.length;
  const back = thread.openAsks.findLast((event) => event.ask?.back)?.ask?.back;
  if (single) return (
    <article className={`inbox-thread is-card is-${group}`} data-thread-id={thread.id} aria-label={thread.title}>
      {asks.map(askNode)}
      {error ? <p role="alert" className="inbox-thread-error">{t(error)}</p> : null}
    </article>
  );
  return (
    <article className={`inbox-thread is-${group}${update ? " is-update" : ""}${thread.priority === "URGENT" && !thread.closedAt ? " is-urgent" : ""}${expanded ? " is-open" : ""}`} data-thread-id={thread.id} aria-label={thread.title}>
      <button type="button" className="inbox-thread-head" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <span className="inbox-thread-top">
          <span className="inbox-thread-who">{update ? t("New step on a request in progress") : thread.originLabel}</span>
          <span className="inbox-thread-meta">
            {status ? <span className={`nous-request-status is-${status.toLowerCase()}`}>{t(STATUS_LABELS[status])}</span> : null}
            {thread.refs.where ? <span className="nous-request-status">{t(WHERE_LABELS[thread.refs.where])}</span> : null}
            {/* An open card shows its % in its bar. */}
            {thread.progress !== null && thread.closedAt ? <span>{thread.progress}%</span> : null}
            {/* Operator 28/11: when it was sent, then its latest news when later. */}
            <span><time dateTime={thread.createdAt}>{formatUserTime(thread.createdAt, { withDate: true })}</time>
              {thread.lastEventAt !== thread.createdAt ? <> · {t("updated")} <time dateTime={thread.lastEventAt}>{formatUserTime(thread.lastEventAt, { withDate: true })}</time></> : null}</span>
          </span>
        </span>
        {update ? <><span className="inbox-thread-update">{thread.now}</span><span className="inbox-thread-now">{t("Request: {title}", { title: thread.title })}</span></> : <>
          <span className="inbox-thread-title">{thread.title}</span>
          {/* `now` names the latest ask for the operator, which the card shows below it (plan LkwKdOOh2mXK step 7). */}
          {/* Operator 12/12 (plan clipboard:wPbwNNNHg2q7 stage 4): a card he asked back on says whom it waits on and since when. */}
          {back ? <span className="inbox-thread-now">{t(back.kind === "UNCLEAR" ? "You asked for more information · waiting on {who} since {time}" : "You reported a problem · waiting on {who} since {time}",
            { who: back.who, time: formatUserTime(back.since) })}</span>
            : thread.now && !asks.length && inboxRowTitle(thread.title, thread.now) ? <span className="inbox-thread-now">{thread.now}</span> : null}
        </>}
      </button>
      {!thread.closedAt ? <InboxWork thread={thread} t={t} onOpenPlan={sources.onOpenPlan} /> : null}
      {/* A Done report: its summary and what was checked, read without opening the timeline. */}
      {thread.report ? <p className="inbox-thread-report"><FileMentionText text={thread.report} /></p> : null}
      {thread.refs.ticketIds?.length ? <DoneTickets ids={thread.refs.ticketIds} /> : null}
      {asks.map(askNode)}
      {error ? <p role="alert" className="inbox-thread-error">{t(error)}</p> : null}
      <div className="inbox-thread-actions">
        {thread.refs.planId ? <DockButton onClick={() => sources.onOpenPlan(thread.refs.planId!)}>{t("Open plan")}</DockButton> : null}
        {/* Operator 16/11 12:41: work in progress has no Done; it leaves when Nous records it done (Not relevant still closes it). */}
        {/* A request with a plan and unread news is marked seen and stays in progress (plan JD8EbQgQdRls §3). */}
        {!thread.closedAt && !asks.length && (group !== "working" || thread.requestNews) ? <DockButton disabled={busy} onClick={() => void act({ verb: "DONE" })}>{t(thread.requestNews || thread.news === "REPORT" ? "Seen it" : "Done")}</DockButton> : null}
        <DockButton onClick={() => setExpanded(!expanded)}>{t(expanded ? "Less" : "Details")}</DockButton>
        {!thread.closedAt ? <DockButton disabled={busy} onClick={() => void dismiss()}>{t("Not relevant")}</DockButton> : null}
      </div>
      {followUp ? (
        <p className="inbox-follow-up-pending" role="status">
          <span className="inbox-event-meta">{t("You")} · <time dateTime={followUp.at}>{formatUserTime(followUp.at, { withDate: true })}</time> · {t(followUp.sent ? "Sent to Nous" : "Sending…")}</span>
          <span>{followUp.text}</span>
        </p>
      ) : null}
      {thread.refs.requestId && !asks.length ? (
        <form className="inbox-follow-up" onSubmit={(submit) => { submit.preventDefault(); void sendFollowUp(); }}>
          <input className="dock-kit-field" value={prompt} onChange={(change) => setPrompt(change.target.value)} aria-label={t("Follow-up for Nous")} placeholder={t("Add a prompt for Nous…")} />
          <DockButton type="submit" tone="primary" disabled={busy || Boolean(followUp && !followUp.sent) || !prompt.trim()}>{t("Send")}</DockButton>
        </form>
      ) : null}
      {expanded ? <InboxThreadHistory thread={thread} /> : null}
      {confirmDialog}
    </article>
  );
}

/** Operator 21/12: how far an open request is (its plan's %, else the mean of its panes') and which panes work on it, each with its own %. */
function InboxWork({ thread, t, onOpenPlan }: { thread: InboxThreadView; t: (text: string, vars?: Record<string, string | number>) => string; onOpenPlan: (id: string) => void }) {
  const workers = thread.workers ?? [];
  const known = workers.flatMap((worker) => worker.progress ?? []);
  const percent = thread.progress ?? (known.length ? Math.round(known.reduce((sum, value) => sum + value, 0) / known.length) : null);
  if (percent === null && !workers.length && !thread.track) return null;
  return (
    <div className="inbox-work">
      {thread.track ? <RequestProgress track={thread.track} t={t} /> : percent !== null ? <div className="inbox-work-total">
        <strong>{percent}%</strong>
        <progress className="inbox-thread-progress" max={100} value={percent} aria-label={t("Progress")} />
      </div> : null}
      {workers.length ? <ul className="inbox-work-panes" aria-label={t("Panes on it")}>
        {workers.map((worker) => (
          <li key={worker.paneId} className={worker.closed ? "is-closed" : `is-${(worker.status ?? "STARTED").toLowerCase()}`}>
            <span className="inbox-work-dot" aria-hidden="true" />
            <span className="inbox-work-pane" title={[worker.room, worker.pane, worker.plan].filter(Boolean).join(" · ")}>
              <b>{worker.pane}</b>{worker.room ? ` · ${worker.room}` : ""}{worker.closed ? ` · ${t("Pane closed")}` : ""}
              {worker.planId ? <button type="button" className="inbox-work-plan" onClick={() => onOpenPlan(worker.planId!)}>{worker.plan}</button> : null}
            </span>
            <b className="inbox-work-bar" aria-hidden="true"><i style={{ width: `${worker.progress ?? 0}%` }} /></b>
            <em>{worker.progress !== undefined ? `${worker.progress}%` : "—"}</em>
          </li>
        ))}
      </ul> : null}
    </div>
  );
}

/** A Thread's timeline, loaded when shown (Details, or More on a Thread that is its card); Nous's notes folded. */
function InboxThreadHistory({ thread, own }: { thread: InboxThreadView; own?: string }) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const [events, setEvents] = useState<InboxEvent[] | null>(null);
  const [track, setTrack] = useState<InboxTrack | undefined>();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    api.inboxThread(thread.id).then((answer) => { if (!cancelled) { setEvents(answer.events); setTrack(answer.thread.track); } }, (failure: unknown) => { if (!cancelled) setError(messageOf(failure, "The thread could not be loaded.")); });
    return () => { cancelled = true; };
  }, [thread.id, thread.lastEventAt, thread.track?.percent, thread.track?.hold?.since]);
  // The card's own ask and alert are the card itself: shown again here they said its heading and why twice (stable 30/11: aaa8621a, 596b98bc).
  const shown = events?.filter((event) => !(own && event.ref === own && (event.type === "ASK" || event.type === "ALERT"))) ?? null;
  const notes = shown?.filter((event) => event.type === "NOTE") ?? [];
  const eventRow = (event: InboxEvent) => (
    <li key={event.id} className={`inbox-event is-${event.type.toLowerCase()}`}>
      <span className="inbox-event-meta">{t(EVENT_LABELS[event.type])} · <time dateTime={event.at}>{formatUserTime(event.at, { withDate: true })}</time></span>
      {inboxRowTitle(event.title, event.body) ? <strong>{event.title}</strong> : null}
      {event.body ? <div><ChatMarkdown content={event.body} /></div> : null}
    </li>
  );
  // The panes' own reports and the request's records in one line of time, newest first; PROGRESS records only repeat those reports.
  const history = track?.history?.length ? [...track.history.map((entry) => ({ at: entry.at, row: <RequestReportRow key={entry.id} entry={entry} t={t} /> })),
    ...(shown ?? []).filter((event) => event.type !== "NOTE" && event.type !== "PROGRESS").map((event) => ({ at: event.at, row: eventRow(event) }))].sort((left, right) => right.at.localeCompare(left.at)) : null;
  if (!error && shown?.length === 0 && !history) return null;
  return (
    <div className="inbox-thread-timeline">
      {error ? <p role="alert" className="inbox-thread-error">{t(error)}</p> : shown === null ? <DockState kind="loading" title={t("Loading the thread")} /> : null}
      {track ? <RequestPlanSteps track={track} t={t} /> : null}
      {history ? <h4>{t("History")}</h4> : null}
      <ol>{history ? history.map((entry) => entry.row) : shown?.filter((event) => event.type !== "NOTE").map(eventRow)}</ol>
      {notes.length ? <details><summary>{t("Nous notes ({count})", { count: notes.length })}</summary><ol>{notes.map(eventRow)}</ol></details> : null}
    </div>
  );
}

/** The pane board's panes, for the needs-you cards' place lines; read once while a card is shown. */
export function useNeedsYouPanes(wanted: boolean): Map<string, NeedsYouBoardPane> | undefined {
  const [board, setBoard] = useKeptState<NousPaneBoard>("paneBoard");
  useEffect(() => {
    if (!wanted) return;
    let cancelled = false;
    void api.nousPaneBoard().then((result: { board: NousPaneBoard }) => { if (!cancelled) setBoard(result.board); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [wanted, setBoard]);
  return useMemo(() => board ? new Map<string, NeedsYouBoardPane>(board.rooms.flatMap((room) => room.panes.map((pane) => [pane.paneId, { ...pane, roomName: room.name, lineLanguage: board.settings.language }] as const))) : undefined, [board]);
}

/**
 * Nous › «Εισερχόμενα» v2 (spec §6, plan clipboard:aE7U1J_gU9OV) in four tabs (plan clipboard:JD8EbQgQdRls): Needs you, Done, Updates and
 * Requests over the same Threads, each with the server's counter; the search covers every Thread whatever the tab.
 */
export function NousInbox({ active, sources, focus, trailing, queue }: {
  active: boolean; sources: Omit<InboxCardSources, "panes" | "openCard">;
  /** The needs-you card a toast, the small window or a pop-up was clicked for (a new object each click). */
  focus: { id: string | null } | null;
  /** What waits on the operator from elsewhere (linked SpaceApps' decisions), at the end of Needs you. */
  trailing?: ReactNode;
  /** Nous's own round queue: it asks nothing of him, so it folds under Requests (operator 27/11), never in Needs you. */
  queue?: ReactNode;
}) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const store = useNotificationStore();
  const [query, setQuery] = useState("");
  const [asked, setAsked] = useState("");
  const [page, setPage] = useKeptState<InboxPage>(asked ? null : "inbox");
  const [older, setOlder] = useState<{ threads: InboxThreadView[]; cursor: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [loadingOlder, setLoadingOlder] = useState(false);
  // Operator 14/12: Threads an action took away, hidden at once; true once the server did it (dropped with the next page), removed on failure.
  const [leaving, setLeaving] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [failed, setFailed] = useState<string | null>(null);
  const [rebuilding, setRebuilding] = useState(false);
  const [rebuilt, setRebuilt] = useState<string | null>(null);
  const { confirm, confirmDialog } = useDockConfirm();
  const [chosen, setChosen] = useNousUiState<InboxTabChoice | null>(INBOX_TAB_KEY, null, isInboxTabChoice);
  const [sort, setSort] = useNousUiState<InboxSort>("inbox.sort", "NEWEST", isInboxSort);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const reload = useCallback(() => setRevision((value) => value + 1), []);
  useEffect(() => { const timer = window.setTimeout(() => setAsked(query.trim()), 250); return () => window.clearTimeout(timer); }, [query]);
  useEffect(() => setOlder(null), [asked]);
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    // What is open comes whole; the closed page is the Archive, every tab's (a search reads every Thread).
    api.inbox(asked ? { q: asked } : {}).then((next) => { if (!cancelled) { setPage(next); setError(null); setLeaving(dropSettled); } },
      (failure: unknown) => { if (!cancelled) setError(messageOf(failure, "The inbox could not be loaded. Try again.")); });
    return () => { cancelled = true; };
  }, [active, asked, store.inbox, revision, setPage]);
  const cursor = older ? older.cursor : page?.cursor ?? null;
  const loadOlder = async () => {
    if (!cursor) return;
    setLoadingOlder(true);
    try {
      const next = await api.inbox({ cursor });
      setOlder((current) => ({ threads: [...current?.threads ?? [], ...next.threads], cursor: next.cursor }));
    } catch (failure) { setError(messageOf(failure, "The inbox could not be loaded. Try again.")); } finally { setLoadingOlder(false); }
  };
  // shortcut: the Archive pages with a button, not on scroll; add an IntersectionObserver if the operator asks.
  const loadEarlier = cursor ? <DockButton className="nous-load-earlier" busy={loadingOlder} disabled={loadingOlder} onClick={() => void loadOlder()}>{t("Load earlier")}</DockButton> : null;
  const loaded = useMemo(() => {
    const first = page?.threads ?? [];
    const ids = new Set(first.map((thread) => thread.id));
    return [...first, ...(older?.threads ?? []).filter((thread) => !ids.has(thread.id))];
  }, [page, older]);
  const threads = useMemo(() => loaded.filter((thread) => !leaving.has(thread.id)), [loaded, leaving]);
  const leave = (ids: string[], title: string, work: Promise<unknown>) => {
    const mark = (settled: boolean | null) => setLeaving((current) => {
      const next = new Map(current);
      for (const id of ids) { if (settled === null) next.delete(id); else next.set(id, settled); }
      return next;
    });
    mark(false);
    setFailed(null);
    work.then(() => mark(true), (failure: unknown) => { mark(null); setFailed(t("Not done: {title} ({reason}). It is back in the Inbox.", { title, reason: messageOf(failure, t("That did not work. Try again.")) })); })
      .finally(() => { reload(); void refreshNotifications(); });
  };
  const panes = useNeedsYouPanes(active && threads.some((thread) => thread.openAsks.some((event) => event.ref?.startsWith("notification:"))));
  const counts = page?.summary.tabs;
  const countOf = (id: InboxTabChoice) => id === "ARCHIVE" ? 0 : Math.max(0, (counts?.[id.toLowerCase() as Lowercase<InboxTab>] ?? 0)
    - loaded.filter((thread) => leaving.has(thread.id) && !thread.closedAt && !thread.held && (thread.tab ?? inboxTabOf(thread)) === id).length);
  const tab = chosen ?? INBOX_TABS.find((id) => countOf(id) > 0) ?? "NEEDS";
  // A clicked needs-you card opens in its Thread, brought into view once the list holds it.
  const scrollTo = useRef<string | null>(focus?.id ?? null);
  const [openCard, setOpenCard] = useState<string | null>(focus?.id ?? null);
  useEffect(() => { if (focus?.id) { scrollTo.current = focus.id; setOpenCard(focus.id); } }, [focus]);
  useEffect(() => {
    const id = scrollTo.current;
    const card = id ? [...rootRef.current?.querySelectorAll<HTMLElement>("[data-thread-id]") ?? []].find((element) => element.querySelector(`[data-notification-id="${CSS.escape(id)}"]`)) : null;
    if (card) { scrollWithin(card, "nearest", "auto", rootRef.current); scrollTo.current = null; }
  }, [threads, focus, tab]);
  const open = threads.filter((thread) => !thread.closedAt);
  const inTab = (id: InboxTabChoice) => open.filter((thread) => !thread.held && (thread.tab ?? inboxTabOf(thread)) === id);
  // Updates: news on a request with a plan first (it stays under Requests too), then what counts; only what does not count (INFO alerts) folds at the end.
  // Operator 26/11 20:38 WIB (chip 6, one card: 5 ATTENTION alerts were folded): the cards on top are the server's tabs.updates, by its own inboxThreadCounts.
  const updates = [...open.filter((thread) => thread.requestNews), ...inTab("UPDATES").filter(inboxThreadCounts)];
  const alerts = inTab("UPDATES").filter((thread) => !inboxThreadCounts(thread));
  const read = threads.filter((thread) => thread.closedAt);
  const held = open.filter((thread) => thread.held);
  // «Seen all» marks only the active tab's list (Done or Updates); a request's news is seen and it stays in progress.
  const seenAll = (ids: string[]) => leave(ids, t("Seen all"), (async () => {
    // Technical: the route takes 500 ids a call (inboxDoneAllInputSchema), so more go in turns.
    for (let at = 0; at < ids.length; at += 500) await api.inboxDoneAll(ids.slice(at, at + 500));
  })());
  const seenAllButton = (list: InboxThreadView[]) => list.length ? <DockButton className="nous-inbox-done-all" onClick={() => seenAll(list.map((thread) => thread.id))}>{t("Seen all")}</DockButton> : null;
  // Needs you plan step 11 (12/12): every waiting card written again as today's producers write it; nothing is closed and nothing alerts.
  const rebuildCards = async () => {
    if (!(await confirm({ title: t("Rebuild every Needs you card?"), message: t("Each waiting card is written again with its subject, question and details. Nothing is closed and nothing alerts again."),
      confirmLabel: t("Rebuild cards"), tone: "primary" }))) return;
    setRebuilding(true);
    setRebuilt(null);
    try {
      const done = await api.inboxRebuild();
      setRebuilt(t("Rebuilt {remade} of {cards} cards. {incomplete} still do not say what they are about or why they need you.", { remade: done.remade, cards: done.cards, incomplete: done.incomplete }));
      reload(); void refreshNotifications();
    } catch (failure) { setError(messageOf(failure, "That did not work. Try again.")); } finally { setRebuilding(false); }
  };
  const cardSources: InboxCardSources = { ...sources, panes, openCard: { id: openCard, set: setOpenCard } };
  // A search keeps its relevance order; every tab sorts by the chosen order (the Archive over the pages loaded so far).
  const cards = (list: InboxThreadView[], asUpdate = false) => list.length ? <div className="nous-inbox-cards">{(asked ? list : [...list].sort(byInboxSort[sort])).map((thread) => <InboxThreadCard key={thread.id} thread={thread} sources={cardSources} onChanged={reload} asUpdate={asUpdate} leave={(work) => leave([thread.id], thread.title, work)} />)}</div> : null;
  const empty = (title: string) => <DockState kind="empty" icon={Bell} title={t(title)} />;
  const shown = inTab(tab);
  return (
    <AgentFileMentions>
    <div className="nous-decisions nous-inbox" ref={rootRef} data-inbox-tab={asked ? "search" : tab}>
      <div className="nous-inbox-bar">
        {!asked ? <DockChips className="nous-inbox-tabs" label={t("Inbox tabs")} value={tab} onChange={setChosen}
          options={INBOX_TABS.map((id) => ({ id, label: t(TAB_LABELS[id]), ...(countOf(id) ? { count: countOf(id) } : {}), ...(id === "NEEDS" ? { tone: "attention" as const } : {}) }))} /> : null}
        <DockSearch value={query} onChange={setQuery} label={t("Search the inbox")} placeholder={t("Search every thread")} />
        {!asked ? <select className="dock-kit-select nous-inbox-sort" aria-label={t("Sort")} value={sort} onChange={(event) => setSort(event.currentTarget.value as InboxSort)}>
          {Object.entries(INBOX_SORTS).map(([id, label]) => <option key={id} value={id}>{t(label)}</option>)}
        </select> : null}
        {!asked && page ? tab === "UPDATES" ? seenAllButton([...updates, ...alerts]) : tab === "DONE" ? seenAllButton(shown) : tab === "NEEDS"
          ? <DockButton className="nous-inbox-rebuild" disabled={rebuilding} busy={rebuilding} onClick={() => void rebuildCards()}>{t("Rebuild cards")}</DockButton> : null : null}
      </div>
      {rebuilt && tab === "NEEDS" && !asked ? <p role="status" className="inbox-track-note">{rebuilt}</p> : null}
      {confirmDialog}
      {error ? <div><p role="alert">{t(error)}</p><DockButton onClick={reload}>{t("Retry")}</DockButton></div> : null}
      {failed ? <p role="alert" className="inbox-thread-error">{failed}</p> : null}
      {!page && !error ? <DockState kind="loading" title={t("Loading the inbox")} /> : null}
      {/* shortcut: a tab's cards unmount when another tab shows, so an answer typed and not sent is lost on a tab switch; keep the tabs mounted if the operator asks. */}
      {!page ? null : asked ? <>{threads.length ? null : empty("No thread matches")}{cards(threads)}</>
        : tab === "UPDATES" ? <>
          {updates.length || alerts.length ? null : empty(TAB_EMPTY.UPDATES)}
          {cards(updates, true)}
          {alerts.length ? <details className="nous-inbox-alerts"><summary>{t("Alerts from copilots and the system ({count})", { count: alerts.length })}</summary>{cards(alerts)}</details> : null}
        </>
        : tab === "ARCHIVE" ? <>{read.length ? null : empty(TAB_EMPTY.ARCHIVE)}{cards(read)}{loadEarlier}</>
        : tab === "REQUESTS" ? <>
          {shown.length ? null : empty(TAB_EMPTY.REQUESTS)}{cards(shown)}
          {/* Plan LkwKdOOh2mXK step 1: what Nous or an agent decides (held for Nous) is one folded line each, never a card. */}
          {held.length ? <details className="nous-inbox-held"><summary>{t("Nous handles these ({count})", { count: held.length })}</summary>
            <ul>{held.map((thread) => <li key={thread.id} data-thread-id={thread.id} title={thread.now || thread.title}><span>{thread.originLabel}</span> {thread.now || thread.title}</li>)}</ul></details> : null}
          {queue}
        </>
        : <>{shown.length ? null : empty(TAB_EMPTY[tab])}{cards(shown)}{tab === "NEEDS" ? trailing : null}</>}
    </div>
    </AgentFileMentions>
  );
}
