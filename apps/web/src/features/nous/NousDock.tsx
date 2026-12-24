import { QueryClient, QueryClientProvider, skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { scoreQuery, scoreHistoryQuery } from "./nous-score-query.js";
import { NOUS_TEXT_CHANGED_LINE, nousRootCommandText, withoutAccountFacts, nousDecisionOptions, nousModelLabel, planShownStatus, planStepSettled, withoutNothingNew, type NousDecisionOptionId, type NousRefusalScope } from "@space/contracts";
import { pressedBackdrop } from "../ui-controls/backdrop.js";
import { openSettingsSection } from "../settings/settings-section-request.js";
import { NousRemoteMark } from "./NousRemoteMark.js";
import { cardIdsIn, NousCardRef } from "./NousCardRef.js";
import { StepUpConfirm } from "../auth/StepUpConfirm.js";
import { markStepUpResume, type StepUpResume } from "../auth/step-up-resume.js";
import { memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type ClipboardEvent, type ComponentProps, type DragEvent, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { NEEDS_YOU_CHECKED_HEADER, nousDecisionKind, parseNousGoalCommand, type ClipboardItem, type InboxTab, type NousAttachment, type NousDecision, type NousMessage, type NousOverview, type NousPlanHold, type NousState,
  type NousProgramPage, type SpaceNotification, type UiLanguage } from "@space/contracts";
import { useKeptState } from "../copilot-kit/kept-answers.js";
import { api, SpaceApiError } from "../../api.js";
import { nousTabOnThisInstall, serverModuleOn } from "../pane-visibility/server-modules.js";
import { ChatMarkdown } from "../agent-pane/ChatMarkdown.js";
import { AgentFileMentions } from "../terminal-pane/AgentFileLinks.js";
import { formatUserTime } from "../date-time-settings/date-time-settings.js";
import { DockButton, DockChips, DockFullscreenButton, DockIconButton, DockNotice, DockSearch, DockState, useDockConfirm, type DockChipOption } from "../dock-kit/DockKit.js";
import { useIsDockActive } from "../docks/dock-active-context.js";
import { NOUS_UPDATED_EVENT, requestNousFocus, useLeaveDuringNousFocus } from "../nous-focus/nous-focus-events.js";
import { NousAppointments } from "./NousAppointments.js";
import { clearConversationMatches, findConversationText, paintConversationMatches, searchPlans } from "./nous-search.js";
import { Activity, ArrowLeft, Bell, CalendarCheck, ChartColumn, ChartSpline, Check, ChevronDown, ChevronRight, ChevronUp, ChevronsDown, ChevronsUp, CircleStop, ClipboardList, Cpu, CreditCard, EyeOff, FileSymlink, Gauge, Gavel, Briefcase, Handshake, TrendingUp, LayoutGrid, ListChecks, Mail, Maximize2, Megaphone, MessageSquare, Nous, Package, PanelRight, Paperclip, Power, Rocket, Route, ScrollText, Search, Send, Star, Target, Trash2, Users, X, Zap } from "../ui-theme/app-icons.js";
import { NousBrain3D, type NousBrainSignals } from "./NousBrain3D.js";
import { applyCorrection, autocorrect, desktopSpell, undoCorrection, type Correction } from "./nous-autocorrect.js";
import { NousLiveStats } from "./NousLiveStats.js";
import { openAgentsDashboard, type AgentsDashboardPreset } from "../agents-dashboard/dashboard-model.js";
import { useDoneView } from "./NousDone.js";
import { useUpdatesView } from "./NousUpdates.js";
import { INBOX_TAB_KEY, InboxThreadCard, type InboxTabChoice, isInboxTabChoice, NousInbox as InboxView, useInboxView } from "./NousInbox.js";
import { NousInboxQueue } from "./NousInboxQueue.js";
import { NousShared, useSharedFiles } from "./NousShared.js";
import { NousRules } from "./NousRules.js";
import { NousLanes } from "./NousLanes.js";
import { NousModels } from "./NousModels.js";
import { NousCredits } from "./NousCredits.js";
import { needsYouMarkdown, PlanNeedsYou, useNeedsYouRequests } from "./NousNeedsYou.js";
import { NeedsYouFiles } from "../needs-you/NeedsYouFiles.js";
import { useNeedsYouView } from "../needs-you/needs-you-view.js";
import { consumePlanView, NOUS_COMPOSE_EVENT, NOUS_DONE_OPEN_EVENT } from "./nous-done-events.js";
import { scrollWithin } from "./nous-scroll.js";
import { nextReadMark, readRows } from "./nous-read-mark.js";
import { goToNeedsYouPane, inboxBadge, peekNotificationStore, refreshNotifications, useNotificationStore } from "../notifications/notification-store.js";
import { NousPaneBoard } from "./NousPaneBoard.js";
import { NousPlanMap } from "./NousPlanMap.js";
import { NousGoals } from "./NousGoals.js";
import { NousPrograms, type NousProgramFocus } from "./NousPrograms.js";
import { NousJobs } from "./NousJobs.js";
import { NousCrypto } from "./NousCrypto.js";
import { NousContacts } from "./NousContacts.js";
import { NousMarketing } from "./NousMarketing.js";
import { NousExampleStore } from "./NousExampleStore.js";
import { useNousHistory } from "./nous-history.js";
import { keepSame } from "./keep-same.js";
import { NousTokenUsage } from "./NousTokenUsage.js";
import { NousQuotas } from "./NousQuotas.js";
import { NousLoad } from "./NousLoad.js";
import { NousScore } from "./NousScore.js";
import { NousTaskRuns } from "./NousTaskRuns.js";
import { SPACE_NOUS_OPEN_TRACE_EVENT } from "./nous-open-trace.js";
import { lazyWithPreload } from "../../lazy-with-preload.js";
const NousTurnTrace = lazyWithPreload(() => import("./NousTurnTrace.js"));
import { useOptionalVoiceInput } from "../voice-input/VoiceInputProvider.js";
import { VoiceInputButton } from "../voice-input/VoiceInputButton.js";
import { useMediaQuery } from "../file-info/use-phone-width.js";
import { isFlag, isIdOrNull, useNousUiIds, useNousUiState } from "./nous-ui-state.js";
import { useAgentLanguage, useUiLanguage, uiText, useUiText } from "../ui-language/ui-language.js";
import { NousDecisionFileCard } from "./NousDecisionFileCard.js";
import { clipboardFiles, NousMessageFiles, NousPendingFiles, operatorText, usePendingFiles } from "./NousFiles.js";
import "./nous.css";
import "./nous-lanes.css";
import "./NousTurnTrace.css";
import "./nous-pages.css";
import { setClientView } from "../../client-context.js";
import { PlanScheduledTasks } from "../terminal-pane/PlanScheduledTasks.js";
import { startVisiblePoll } from "../../use-pane-polling.js";

type Tab = "conversation" | "shared" | "overview" | "panes" | "plans" | "goals" | "startup" | "investors" | "contacts" | "affiliate" | "jobs" | "crypto" | "marketing" | "examplestore" | "tokens" | "quotas" | "load" | "score" | "taskRuns" | "trace" | "inbox" | "rules" | "lanes" | "credits" | "models";
const FAST_POLL_MS = 3_000;
const NOUS_VOICE_OWNER = "nous-dock";
const SLOW_POLL_MS = 20_000;
/** While Nous writes (a streamed draft exists) the dock reads it more often; back to the thinking cadence otherwise. */
const DRAFT_POLL_MS = 500;
/** The draft's text lives beside the dock's state, so a growing draft re-renders only what shows it, never the conversation. */
const DRAFT_KEY = ["nous", "draft"];
const useDraftText = () => useQuery<string>({ queryKey: DRAFT_KEY, queryFn: skipToken }).data ?? "";
const NO_FILES: NousAttachment[] = [];
const NO_QUOTES: NousMessage[] = [];
const STATUS_LABELS: Record<NousState["status"], string> = {
  OFF: "Off: answers you only", IDLE: "On: watching every room", THINKING: "Thinking…", PAUSED_MODEL: "Paused: its model is not available",
  WAITING_QUOTA: "Waiting for quota: background work is paused",
  UNAVAILABLE: "Unavailable: it cannot run here now"
};
const REASON_LABELS: Record<NonNullable<NousState["running"]>["reason"], string> = {
  OPERATOR: "Answering you", INBOX: "Reading news from the rooms", DECISION: "Acting on your answer", HEARTBEAT: "Checking every room", STANDING: "Standing orders: finished panes and stalled plans",
  REVIEW: "Daily self-review", GOAL: "Working on your goals", LANE: "A lane at work"
};
const VIEW_TITLES: Record<Tab, string> = { conversation: "Conversation", shared: "Shared", overview: "Overview", panes: "Pane board", plans: "Plans", goals: "Goals", startup: "Startup programs", investors: "Investors", contacts: "Contacts", affiliate: "Affiliate", jobs: "Job applications", crypto: "Crypto", marketing: "Marketing", examplestore: "ExampleStore", tokens: "Token costs", quotas: "Quotas", load: "Load", score: "Score", taskRuns: "Task runs", trace: "Turn trace", inbox: "Inbox", rules: "Rules", lanes: "Lanes", credits: "Credits", models: "Models" };
// The maximized rail groups the views (operator 3/11, after the Nous app's grouped tabs): what is his, the work, the system.
const RAIL_SECTIONS: Array<[string, Tab[]]> = [["Me", ["conversation", "inbox", "shared", "rules"]],
  ["Work", ["overview", "panes", "plans", "goals", "startup", "investors", "contacts", "affiliate", "jobs", "crypto", "marketing", "examplestore"]], ["System", ["lanes", "credits", "models", "quotas", "tokens", "load", "score", "taskRuns", "trace"]]];
const isTab = (value: unknown): value is Tab => typeof value === "string" && Object.hasOwn(VIEW_TITLES, value);
// A tab stored on the removed oll4.com funding page (operator 7/11, nous_msg:e9c06cd838de45f4bccda467) opens Startup programs, where its programs went.
// Needs you, Done, Updates, Requests and Decisions went into the one Inbox (plan clipboard:aE7U1J_gU9OV): a tab stored on one of them opens it.
const LEGACY_INBOX_TABS = ["needs", "done", "updates", "requests", "decisions"] as const;
type StoredTab = Tab | "funding" | typeof LEGACY_INBOX_TABS[number];
const isStoredTab = (value: unknown): value is StoredTab => value === "funding" || (LEGACY_INBOX_TABS as readonly unknown[]).includes(value) || isTab(value);
const CATEGORY_LABELS: Record<NousDecision["category"], string> = { RELEASE: "Release", DESTRUCTIVE: "Irreversible", EXTERNAL: "Third parties or money", DIRECTION: "Direction" };
const messageOf = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);
const planIdsIn = (text: string) => [...new Set(text.match(/clipboard:[A-Za-z0-9_-]+/g) ?? [])];
const statusText = (status: string) => status.replace(/_/g, " ").toLowerCase();
const clock = (iso: string) => formatUserTime(iso);

// There is no single-record clipboard route, so the PLAN list is paged until every id is found (every page since 31/10; until then
// at most 1,000 plans). Missing ids come back as null.
async function findPlans(ids: string[]): Promise<Record<string, ClipboardItem | null>> {
  const found: Record<string, ClipboardItem | null> = Object.fromEntries(ids.map((id) => [id, null]));
  for (let page = 1, left = ids.length; left > 0; page += 1) {
    const result = await api.clipboardItems({ source: "PLAN", pageSize: 100, page });
    for (const item of result.data) if (found[item.id] === null) { found[item.id] = item; left -= 1; }
    if (page >= result.pagination.totalPages) break;
  }
  return found;
}

/** Nous, the mind of SpaceApp: the one conversation over every room, the critical decisions it brings you and the plans it drives. */
export function NousDock(props: { canRun?: boolean; isAdmin?: boolean }) {
  // Scoped to this dock's authenticated lifetime: another account never inherits its score from browser storage.
  const [queries] = useState(() => new QueryClient());
  useEffect(() => {
    if (!props.canRun) return;
    void queries.prefetchQuery(scoreQuery());
    void queries.prefetchQuery(scoreHistoryQuery("24h"));
    return () => queries.clear();
  }, [queries, props.canRun]);
  return <QueryClientProvider client={queries}><NousDockContent {...props} /></QueryClientProvider>;
}

function NousDockContent({ canRun = false, isAdmin = false }: { canRun?: boolean; isAdmin?: boolean }) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const isActive = useIsDockActive();
  const { confirm, confirmDialog } = useDockConfirm();
  // The view, fullscreen and the open plan stay as the operator left them on this device (plan clipboard:d8nCNBw2mzDK).
  const [isFullscreen, setIsFullscreen] = useNousUiState("fullscreen", false, isFlag);
  // shortcut: kept by the shown title, so changing the UI language opens every group again; key by id if that matters.
  const closedSections = useNousUiIds("rail.closed");
  const [planView, setPlanView] = useNousUiState("plan", null, isIdOrNull);
  const restoredPlanRef = useRef(planView);
  // Operator 23/12: only the dialogue, without steps, room news, model names and trace links.
  const [compact, setCompact] = useNousUiState("compact", false, isFlag);
  // Operator 24/12: one click opens or closes the right column. A wide window remembers it; a small one (nous.css: 1279px) starts closed.
  const smallWindow = useMediaQuery("(max-width: 1279px)");
  const [boardBeside, setBoardBeside] = useNousUiState("board", true, isFlag);
  const [boardOver, setBoardOver] = useState(false);
  const [boardOpen, setBoardOpen] = smallWindow ? [boardOver, setBoardOver] : [boardBeside, setBoardBeside];
  const [plans, setPlans] = useState<Record<string, ClipboardItem | null>>({});
  const [state, setState] = useState<NousState | null>(null);
  const history = useNousHistory();
  const { messages, files: messageFiles } = history;
  /** The operator's messages still in Nous's queue (no answer yet), from the server. */
  const [waiting, setWaiting] = useState<string[]>([]);
  const [decisions, setDecisions] = useState<NousDecision[]>([]);
  const [overview, setOverview] = useKeptState<NousOverview>("overview");
  const [orbit, setOrbit] = useState({ working: 0, waiting: 0 });
  const [storedTab, setTab] = useNousUiState<StoredTab>("tab", "conversation", isStoredTab);
  const tab: Tab = storedTab === "funding" ? "startup" : isTab(storedTab) ? storedTab : "inbox";
  // The turn the Turn trace tab shows (null: the day's list); a conversation row opens it for an ADMIN.
  const [traceTurn, setTraceTurn] = useState<string | null>(null);
  const showTrace = useCallback((turnId: string) => { setTraceTurn(turnId); setPlanView(null); setTab("trace"); }, [setPlanView, setTab]);
  const openTrace = isAdmin ? showTrace : undefined;
  const [programFocus, setProgramFocus] = useState<NousProgramFocus | null>(null);
  const [everything, setEverything] = useNousUiState("everything", null, isIdOrNull);
  // The typed text lives in the field and this ref: a key re-renders the dock (every message row) only when Send turns on or off
  // (Debug ON 30/11: ~62 ms a key while the operator wrote to Nous).
  const draftRef = useRef("");
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  const [hasDraft, setHasDraft] = useState(false);
  const setDraft = (text: string) => {
    const had = Boolean(draftRef.current.trim());
    draftRef.current = text;
    if (fieldRef.current && fieldRef.current.value !== text) fieldRef.current.value = text;
    if (had !== Boolean(text.trim())) setHasDraft(!had);
  };
  const lastFix = useRef<Correction | null>(null);
  const keptWords = useRef(new Set<string>());
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [dragging, setDragging] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const [listEl, setListEl] = useState<HTMLDivElement | null>(null);
  const setList = useCallback((element: HTMLDivElement | null) => { listRef.current = element; setListEl(element); }, []);
  /** Where the last jump left the list: its own scroll event is not the operator scrolling. */
  const jumpTopRef = useRef<number | null>(null);
  /** At the end of the conversation it follows new messages; reading further up it stays put. */
  const stickRef = useRef(true);
  /** "Go to my last message" waits for the page that brings its target; "Load earlier" keeps the row that was on top in place. */
  const pendingJumpRef = useRef<string | null>(null);
  const anchorRef = useRef<{ row: Element; top: number } | null>(null);
  /** The last-read band on the scrollbar (nous-read-mark.ts): the server's mark, the rows' newest times, the rows after them. */
  const { readUpTo, markRead } = history;
  const readRef = useRef(readUpTo);
  readRef.current = readUpTo;
  const readAtsRef = useRef<string[]>([]);
  const readTrailRef = useRef(0);
  const readSeenRef = useRef(new Set<string>());
  const readSweptRef = useRef<{ at: string | null }>({ at: null });
  const bandRef = useRef<HTMLDivElement | null>(null);
  const readFrameRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  /** Find in the conversation (operator nous_msg:a44eacc4): the query (null while closed), how many matches back from the newest, how many there are. */
  const [search, setSearch] = useState<string | null>(null);
  const [searchBack, setSearchBack] = useState(0);
  const [searchFound, setSearchFound] = useState(0);
  const searchShownRef = useRef("");
  const pending = usePendingFiles(useCallback((message: string) => setError(message), []));
  // The snip tool's Ctrl+V hands held snips to the composer (SnipToolOverlay attachToNous).
  const addPending = pending.add;
  useEffect(() => {
    const attach = (event: Event) => addPending((event as CustomEvent<File[]>).detail ?? []);
    window.addEventListener("space:nous-attach-files", attach);
    return () => window.removeEventListener("space:nous-attach-files", attach);
  }, [addPending]);
  // An appointment's Send to Nous: its reference goes after any text already typed, the field is focused and nothing is sent.
  useEffect(() => {
    const compose = (event: Event) => {
      const typed = draftRef.current.trimEnd();
      const text = `${typed ? `${typed}\n` : ""}${(event as CustomEvent<string>).detail ?? ""}`;
      setPlanView(null);
      setTab("conversation");
      setDraft(text);
      window.setTimeout(() => { const field = fieldRef.current; if (!field) return; field.focus(); field.setSelectionRange(text.length, text.length); });
    };
    window.addEventListener(NOUS_COMPOSE_EVENT, compose);
    return () => window.removeEventListener(NOUS_COMPOSE_EVENT, compose);
  });
  // A task's run history opens the Turn trace (ADMIN only, as the tab).
  useEffect(() => {
    if (!isAdmin) return;
    void NousTurnTrace.preload().catch(() => undefined); // so the tab opens without waiting for its code
    const open = () => { setTraceTurn(null); setPlanView(null); setTab("trace"); };
    window.addEventListener(SPACE_NOUS_OPEN_TRACE_EVENT, open);
    return () => window.removeEventListener(SPACE_NOUS_OPEN_TRACE_EVENT, open);
  }, [isAdmin, setPlanView, setTab]);
  const voiceInput = useOptionalVoiceInput();
  const voiceOwned = voiceInput?.ownerId === NOUS_VOICE_OWNER;
  const cancelVoice = voiceInput?.cancel;
  useEffect(() => () => cancelVoice?.(NOUS_VOICE_OWNER), [cancelVoice]);
  // The tab the operator writes from reaches Nous with each message (plan clipboard:4TXfIZzj8ITW).
  useEffect(() => { setClientView(`nous:${tab}`); return () => setClientView(undefined); }, [tab]);
  const needs = useNeedsYouRequests(isActive && canRun);
  const shared = useSharedFiles(isActive && canRun);
  const notificationStore = useNotificationStore();
  // A decision answered or opened here sends no notification event: the Inbox badge (the server's count) reads again when they change.
  const openDecisionIds = decisions.filter((decision) => decision.status === "OPEN" && !decision.runsWhen).map((decision) => decision.id).join();
  useEffect(() => { if (canRun) void refreshNotifications({ ifChanged: true }); }, [canRun, openDecisionIds]);
  // Plan clipboard:JD8EbQgQdRls: a toast, pop-up or push opens its own Inbox tab; the bell opens the first tab with something (null).
  const [, setInboxTab] = useNousUiState<InboxTabChoice | null>(INBOX_TAB_KEY, null, isInboxTabChoice);
  const openInbox = (inboxTab: InboxTab | null = null) => { setPlanView(null); setTab("inbox"); setInboxTab(inboxTab); };
  useInboxView(() => openInbox());
  useDoneView(() => openInbox("DONE"));
  useUpdatesView(() => openInbox("UPDATES"));
  // A click on a needs-you toast, the small window or a pop-up opens its card here (plan clipboard:ytwWl09xNH0Z): never the pane.
  const [needsFocus, setNeedsFocus] = useState<{ id: string | null } | null>(null);
  const clickedCard = useRef<string | null>(null);
  useNeedsYouView((cardId) => { clickedCard.current = cardId; openInbox("NEEDS"); setNeedsFocus({ id: cardId }); });
  // No Inbox to open it in (an account Nous does not serve): that click takes him to its pane, as before.
  const needsHidden = !canRun;
  useEffect(() => {
    const id = clickedCard.current;
    if (!id) return;
    clickedCard.current = null;
    const card = needsHidden ? peekNotificationStore().items.find((item) => item.id === id) : undefined;
    if (card) goToNeedsYouPane(card);
  }, [needsFocus, needsHidden]);
  // Re-checked when the state loads: settings without dockTabs left a non-ADMIN on a remembered Task runs tab.
  const dockTabs = state?.settings.dockTabs;
  const stateLoaded = state !== null;
  useEffect(() => {
    if (tab !== "conversation" && tab !== "inbox" && (tab === "trace" || tab === "tokens" || tab === "credits" ? stateLoaded && !isAdmin : dockTabs?.[tab] === false || (tab === "taskRuns" && stateLoaded && !isAdmin))) {
      setPlanView(null);
      setTab("conversation");
    }
  }, [tab, dockTabs, stateLoaded, isAdmin, setPlanView, setTab]);

  const latestHistory = history.latest;
  const queries = useQueryClient();
  const takeState = useCallback((next: NousState) => {
    const draft = next.running?.draft ?? "";
    queries.setQueryData(DRAFT_KEY, draft);
    setDraftLive(draft !== "");
    setState(keepSame<NousState | null>(next.running ? { ...next, running: { ...next.running, draft: null } } : next));
  }, [queries]);
  const refresh = useCallback(async () => {
    const [next, list, open] = await Promise.all([api.nous(), latestHistory(), api.nousDecisions()]);
    takeState(next.state);
    setWaiting(keepSame(list.waiting ?? []));
    setDecisions(keepSame(open.decisions));
  }, [latestHistory, takeState]);

  const thinking = state?.status === "THINKING" || sending;
  // The answer as Nous writes it (streamed from its turn, operator request 2026-10-24); the final ANSWER message replaces it.
  // The poll cadence depends on whether a draft exists, never on its text: a growing draft must not restart the timer each read.
  const [draftLive, setDraftLive] = useState(false);
  const fullscreen = isFullscreen || planView !== null;
  const lastFullRead = useRef(0);
  useEffect(() => {
    if (!isActive || !canRun) return;
    let cancelled = false;
    let timer: number | null = null;
    let reading = false;
    let again = false;
    // PROBLEMS Π2 18/12: between full reads a draft tick reads only the draft's text; a hidden page reads at the slow cadence.
    // No text left: the full read brings the answer and takes the draft away together.
    const readDraft = async () => { const { draft } = await api.nousDraft(); if (draft) queries.setQueryData(DRAFT_KEY, draft); else await refresh(); };
    const tick = async () => {
      const draftOnly = draftLive && Date.now() - lastFullRead.current < FAST_POLL_MS;
      if (!draftOnly) lastFullRead.current = Date.now();
      reading = true;
      try { await (draftOnly ? readDraft() : refresh()); } catch (err) { if (!cancelled) setError(messageOf(err, "Nous could not be reached.")); }
      reading = false;
      if (again && !cancelled) { again = false; void tick(); return; }
      if (!cancelled) timer = window.setTimeout(() => void tick(), document.hidden ? SLOW_POLL_MS : draftLive ? DRAFT_POLL_MS : thinking ? FAST_POLL_MS : SLOW_POLL_MS);
    };
    const onVisible = () => { if (document.hidden || cancelled || reading) return; if (timer !== null) window.clearTimeout(timer); void tick(); };
    // The server says something changed (operator 23/12); the timer stays for a broken stream. A change during a read is read right after it.
    const onUpdated = (event: Event) => {
      if (document.hidden || (event as CustomEvent<{ ownerUserId?: unknown }>).detail.ownerUserId !== peekNotificationStore().userId) return;
      lastFullRead.current = 0;
      if (reading) { again = true; return; }
      if (timer !== null) window.clearTimeout(timer);
      void tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(NOUS_UPDATED_EVENT, onUpdated);
    void tick();
    return () => { cancelled = true; document.removeEventListener("visibilitychange", onVisible); window.removeEventListener(NOUS_UPDATED_EVENT, onUpdated); if (timer !== null) window.clearTimeout(timer); };
  }, [isActive, canRun, refresh, queries, thinking, draftLive]);

  useEffect(() => {
    // Every view feeds the emblem's orbit, the panes at work (operator 19/12); the views that show it and, maximized, the board take the overview.
    if (!isActive || !canRun) return;
    const shows = tab === "overview" || tab === "panes" || tab === "plans" || tab === "goals" || tab === "inbox" || fullscreen;
    let cancelled = false;
    // Only a changed count re-renders the dock in the other views (postD 4/12: a poll re-rendered every row).
    const load = () => api.nousOverview().then((result) => { if (cancelled) return; setOrbit(keepSame({ working: result.overview.live?.agents.running ?? 0, waiting: result.overview.live?.agents.waiting ?? 0 })); if (shows) setOverview(result.overview); })
      .catch((err: unknown) => { if (!cancelled) setError(messageOf(err, "The overview could not be loaded.")); });
    void load();
    const stopPoll = startVisiblePoll(() => void load(), 30_000);
    return () => { cancelled = true; stopPoll(); };
  }, [isActive, canRun, tab, fullscreen, setOverview]);

  useEffect(() => setBoardOver(false), [tab, planView, smallWindow]);

  // One Escape closes the open plan first, then fullscreen (useDockFullscreen would leave both at once).
  useEffect(() => {
    if (!isFullscreen && !planView) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") { if (planView) setPlanView(null); else setIsFullscreen(false); }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isFullscreen, planView, setIsFullscreen, setPlanView]);

  // While Nous takes the operator to a pane the dock leaves fullscreen (it would cover the pane) and returns to it after.
  useLeaveDuringNousFocus({ fullscreen: isFullscreen, plan: planView }, () => { setIsFullscreen(false); setPlanView(null); },
    (saved) => { setIsFullscreen(saved.fullscreen); setPlanView(saved.plan); });

  // An answer quotes the operator's messages it answers, as in a chat (meta.replyTo). Operator 29/10 22:13 BKK «γιατι αναπαραγετε 3 φορες το
  // μηνυμα μου?»: a turn's interim replies and its final answer all name the same message, so each message is quoted once, above the first.
  const quotesById = useMemo(() => {
    const byId = new Map((messages ?? []).map((entry) => [entry.id, entry]));
    const quoted = new Set<string>();
    return new Map([...(messages ?? [])].filter((entry) => entry.kind === "ANSWER").sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((entry) => {
      const fresh = (Array.isArray(entry.meta.replyTo) ? entry.meta.replyTo : []).map(String).filter((id) => !quoted.has(id) && byId.has(id));
      fresh.forEach((id) => quoted.add(id));
      return [entry.id, fresh.map((id) => byId.get(id)!)] as const;
    }));
  }, [messages]);

  // Plans Nous asks about (refs.planId) or names in a reply.
  const planIds = useMemo(() => [...new Set([
    ...decisions.flatMap((decision) => decision.refs.planId ? [decision.refs.planId] : []),
    ...(messages ?? []).flatMap((entry) => entry.kind === "ANSWER" ? planIdsIn(entry.content) : [])
  ])].sort().join(" "), [decisions, messages]);
  const loadPlans = useCallback((ids: string[]) => findPlans(ids).then((found) => setPlans((current) => ({ ...current, ...found })))
    .catch((err: unknown) => setError(messageOf(err, "The plan could not be loaded."))), []);
  useEffect(() => {
    const missing = [...(planIds ? planIds.split(" ") : []), ...(planView ? [planView] : [])].filter((id) => !(id in plans));
    if (missing.length) void loadPlans(missing);
  }, [planIds, planView, plans, loadPlans]);
  // A plan restored from the last visit that the clipboard no longer has closes; one opened now still says "Plan not found".
  useEffect(() => {
    const restored = restoredPlanRef.current;
    if (!restored || !(restored in plans)) return;
    restoredPlanRef.current = null;
    if (plans[restored] === null) setPlanView((current) => current === restored ? null : current);
  }, [plans, setPlanView]);
  // "Show everything" stays open only on a decision still waiting for an answer.
  useEffect(() => {
    if (state && everything && !decisions.some((decision) => decision.id === everything && decision.status === "OPEN")) setEverything(null);
  }, [state, everything, decisions, setEverything]);
  const openPlan = (id: string) => { setPlanView(id); if (id in plans) void loadPlans([id]); };
  // Operator nous_msg:fc0a97db: delete a plan from the Plans tab; the same owner-scoped delete as the Clipboard dock.
  const deletePlan = async (id: string) => {
    if (!(await confirm({ title: t("Delete this plan?"), message: t("The plan and its steps are removed. This cannot be undone."), confirmLabel: t("Delete") }))) return;
    try {
      await api.deleteClipboardItem(id);
      setPlanView(null);
      setPlans((current) => ({ ...current, [id]: null }));
      void refresh().catch(() => undefined);
    } catch (err) { setError(messageOf(err, "The plan could not be deleted.")); }
  };
  // Go on a needs-you card about a plan with no open pane (notification-store.ts) opens that plan here, once the dock is mounted.
  const openPlanRef = useRef(openPlan);
  openPlanRef.current = openPlan;
  useEffect(() => {
    const open = () => { const id = consumePlanView(); if (id) openPlanRef.current(id); };
    window.addEventListener(NOUS_DONE_OPEN_EVENT, open);
    open();
    return () => window.removeEventListener(NOUS_DONE_OPEN_EVENT, open);
  }, []);
  // An open plan is a history entry (operator 31/10 16:15 BKK): Android's back and the browser's Back close it instead of leaving
  // SpaceApp; closing it any other way takes that entry back. Only an entry this dock pushed is ever taken back.
  const pushedPlanRef = useRef(false);
  useEffect(() => {
    if (!planView) {
      if (pushedPlanRef.current && (window.history.state as { nousPlan?: string } | null)?.nousPlan !== undefined) window.history.back();
      pushedPlanRef.current = false;
      return;
    }
    const current = window.history.state as { nousPlan?: string } | null;
    if (current?.nousPlan === undefined) { window.history.pushState({ ...current, nousPlan: planView }, ""); pushedPlanRef.current = true; }
    else if (current.nousPlan !== planView) window.history.replaceState({ ...current, nousPlan: planView }, "");
    const onPop = (event: PopStateEvent) => {
      if ((event.state as { nousPlan?: string } | null)?.nousPlan === undefined) { pushedPlanRef.current = false; setPlanView(null); }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [planView, setPlanView]);
  const planCard = useCallback((id: string, key: string) => <NousPlanCard key={key} plan={plans[id]} open={false} onToggle={() => openPlanRef.current(id)} />, [plans]);

  const count = messages?.length ?? 0;
  const measureRead = useCallback(() => {
    readFrameRef.current = 0;
    const list = listRef.current, band = bandRef.current, ats = readAtsRef.current;
    const first = (list?.children.length ?? 0) - readTrailRef.current - ats.length;
    // Before the server's mark arrives nothing is marked: a guess would move the shared mark for every client.
    if (!list || !band || !list.clientHeight || first < 0 || readRef.current === undefined) return;
    // Only painted content can advance the read band.
    const box = (index: number) => { const row = list.children[first + index]!, { top, bottom } = row.getBoundingClientRect();
      return { top, bottom, skipped: row.children.length > 0 && ![...row.children].some((child) => child.checkVisibility?.({ contentVisibilityAuto: true }) ?? true) }; };
    const view = list.getBoundingClientRect();
    const mark = nextReadMark(ats, box, readRef.current, view, readSeenRef.current, readSweptRef.current);
    if (mark !== null && mark !== readRef.current) { readRef.current = mark; markRead(mark); }
    const read = readRows(ats, mark);
    const bottom = read ? box(read - 1).bottom - view.top + list.scrollTop : 0;
    band.style.top = `${list.offsetTop}px`;
    band.style.left = `${list.offsetLeft + list.offsetWidth}px`;
    band.style.height = `${Math.min(1, bottom / list.scrollHeight) * list.clientHeight}px`;
  }, [markRead]);
  const scheduleRead = useCallback(() => { if (!readFrameRef.current) readFrameRef.current = window.requestAnimationFrame(measureRead); }, [measureRead]);
  // Not after every render: each read forces a whole-page layout (~51 ms with 200+ panes, vm_lab_j 4/12); scroll and row sizes reschedule it themselves.
  useEffect(() => scheduleRead(), [scheduleRead, readUpTo, count, tab, fullscreen, isActive]);
  useEffect(() => () => window.cancelAnimationFrame(readFrameRef.current), []);
  const toLatest = useCallback(() => { const list = listRef.current; readSweptRef.current.at = null; if (list) list.scrollTop = list.scrollHeight; }, []);
  useEffect(() => { stickRef.current = true; toLatest(); }, [tab, fullscreen, isActive, toLatest]);
  // The rail scrolls on a laptop screen: the open view's row stays in sight, also once its tab settings arrive.
  useEffect(() => { document.querySelector(".nous-rail .nous-views [aria-pressed='true']")?.scrollIntoView?.({ block: "nearest" }); }, [tab, fullscreen, dockTabs]);
  useEffect(() => { if (stickRef.current) toLatest(); }, [count, toLatest]);
  // Every open lands on the newest message (operator nous_msg:ad2b3a6a): rows, images, step groups and history pages settle after the
  // first scroll and a hidden dock measures nothing, so while the list sticks to the end it follows each size change.
  useEffect(() => {
    if (!listEl) return;
    stickRef.current = true;
    toLatest();
    if (typeof ResizeObserver === "undefined") return;
    let shown = listEl.clientHeight > 0;
    const resize = new ResizeObserver(() => {
      const visible = listEl.clientHeight > 0;
      if (visible && !shown) stickRef.current = true;
      shown = visible;
      if (stickRef.current) toLatest();
      // Keep the jump target aligned if content above it resizes, for example when an image loads.
      const held = !stickRef.current && jumpTopRef.current !== null ? listEl.querySelector("[data-jumped]") : null;
      const shift = held ? held.getBoundingClientRect().top - listEl.getBoundingClientRect().top : 0;
      if (Math.abs(shift) >= 1) { listEl.scrollTop += shift; jumpTopRef.current = listEl.scrollTop; }
      scheduleRead();
    });
    const watch = () => { resize.observe(listEl); for (const row of listEl.children) resize.observe(row); };
    watch();
    const rows = new MutationObserver(watch);
    rows.observe(listEl, { childList: true });
    return () => { resize.disconnect(); rows.disconnect(); };
  }, [listEl, toLatest, scheduleRead]);
  const onScroll = () => {
    scheduleRead();
    const list = listRef.current;
    if (!list || (jumpTopRef.current !== null && Math.abs(list.scrollTop - jumpTopRef.current) < 2)) return;
    jumpTopRef.current = null;
    stickRef.current = list.scrollHeight - list.scrollTop - list.clientHeight < 24;
    if (stickRef.current) list.querySelector("[data-jumped]")?.removeAttribute("data-jumped");
  };
  const jumpTo = (target: HTMLElement) => {
    const list = listRef.current;
    if (!list) return;
    list.querySelector("[data-jumped]")?.removeAttribute("data-jumped");
    target.setAttribute("data-jumped", "");
    readSweptRef.current.at = null;
    // Only the list scrolls: scrollIntoView also moved the dock around it, and the button with it.
    list.scrollTop += target.getBoundingClientRect().top - list.getBoundingClientRect().top;
    jumpTopRef.current = list.scrollTop;
    stickRef.current = false;
  };
  const jumpPending = () => {
    const row = pendingJumpRef.current ? listRef.current?.querySelector<HTMLElement>(`[data-message-id="${pendingJumpRef.current}"]`) : null;
    if (row) { pendingJumpRef.current = null; jumpTo(row); }
  };
  useLayoutEffect(() => {
    const list = listRef.current, anchor = anchorRef.current;
    anchorRef.current = null;
    if (list && anchor?.row.isConnected) list.scrollTop += anchor.row.getBoundingClientRect().top - list.getBoundingClientRect().top - anchor.top;
    jumpPending();
  });
  // Operator request 2026-10-21, fixed 2026-10-27: each press goes one of the operator's messages further back, from where the list is.
  const jumpToMine = () => {
    const list = listRef.current;
    if (!list) return;
    const mine = [...list.querySelectorAll<HTMLElement>(".nous-message.is-operator")];
    const jumped = list.querySelector<HTMLElement>("[data-jumped]");
    const listTop = list.getBoundingClientRect().top;
    const chain = jumped !== null && jumpTopRef.current !== null;
    // Operator 27/11: a first press goes where the yellow read band ends (the first unread row), the next ones to their messages above it.
    const ats = readAtsRef.current, read = readRows(ats, readRef.current ?? null);
    const unread = read > 0 && read < ats.length ? list.children[list.children.length - readTrailRef.current - ats.length + read] as HTMLElement | undefined : undefined;
    if (!chain && unread && Math.abs(unread.getBoundingClientRect().top - listTop) > 4) { readSeenRef.current.add(ats[read]!); jumpTo(unread); return; }
    // Not scrolled since the last press: the one before it; at the end: the newest; scrolled by hand or from the read band: the nearest one above the view.
    const index = !mine.length ? -1 : chain && mine.includes(jumped!) ? mine.indexOf(jumped!) - 1
      : stickRef.current ? mine.length - 1
      : mine.findLastIndex((row) => row.getBoundingClientRect().top - listTop < -4);
    if (index >= 0) { jumpTo(mine[index]!); return; }
    // Operator 31/10: older than every loaded one, so the server's list of the operator's messages says which; pages load until it is here.
    // After the oldest the newest comes again.
    void (async () => {
      const { messages: refs } = await api.nousOperatorIndex();
      const at = refs.findIndex((ref) => ref.id === mine[0]?.dataset.messageId);
      const target = at > 0 ? refs[at - 1] : refs.at(-1);
      if (!target) return;
      pendingJumpRef.current = target.id;
      await history.earlier(target.id);
      jumpPending();
    })().catch((err: unknown) => setError(messageOf(err, "Your earlier messages could not be loaded.")));
  };
  const loadEarlier = () => {
    const list = listRef.current, row = list?.querySelector(".nous-load-earlier")?.nextElementSibling;
    if (list && row) anchorRef.current = { row, top: row.getBoundingClientRect().top - list.getBoundingClientRect().top };
    stickRef.current = false;
    void history.earlier().catch((err: unknown) => setError(messageOf(err, "Earlier messages could not be loaded.")));
  };
  const jumpToLatest = () => { stickRef.current = true; toLatest(); };
  // shortcut: finds in the loaded messages only, "Load earlier messages" brings older ones in; a server search when the operator asks for one.
  useEffect(() => {
    const list = listRef.current;
    const ranges = search !== null && list ? findConversationText(list, search) : [];
    const current = Math.max(0, ranges.length - 1 - searchBack);
    setSearchFound(ranges.length);
    paintConversationMatches(ranges, current);
    // A new query or step scrolls to its match; a message arriving while searching leaves the list where it is.
    const range = ranges[current], key = `${search}|${searchBack}`;
    if (!range || !list) searchShownRef.current = "";
    else if (searchShownRef.current !== key) {
      searchShownRef.current = key;
      const box = typeof range.getBoundingClientRect === "function" ? range.getBoundingClientRect() : range.startContainer.parentElement!.getBoundingClientRect();
      readSweptRef.current.at = null;
      list.scrollTop += box.top - list.getBoundingClientRect().top - list.clientHeight / 3;
    }
    return clearConversationMatches;
  }, [search, searchBack, messages, decisions, tab, planView, fullscreen]);
  const stepSearch = (by: number) => setSearchBack((back) => searchFound ? (back + by + searchFound) % searchFound : 0);
  const closeSearch = () => { setSearch(null); setSearchBack(0); };
  const showMessage = useCallback((id: string) => {
    const row = listRef.current?.querySelector<HTMLElement>(`[data-message-id="${id}"]`);
    if (row) scrollWithin(row, "center", "smooth", listRef.current);
  }, []);

  const canSend = (hasDraft || pending.readyIds.length > 0) && !pending.uploading && !sending;
  const send = async (event?: FormEvent, spoken?: string) => {
    event?.preventDefault();
    const content = (spoken ?? draftRef.current).trim();
    if ((!content && !pending.readyIds.length) || pending.uploading || sending) return;
    // /goal alone or /goals opens the Goals view here (operator request 2026-10-27); /goal <text> goes to the server, which records the goal.
    const command = pending.readyIds.length ? null : parseNousGoalCommand(content);
    if (command?.kind === "LIST") { setDraft(""); setPlanView(null); setTab("goals"); return; }
    setSending(true);
    setError(null);
    try {
      await api.sendNousMessage(content, pending.readyIds);
      setDraft("");
      pending.clear();
      stickRef.current = true;
      await refresh();
      if (command?.kind === "CREATE") { setPlanView(null); setTab("goals"); }
    } catch (err) {
      setError(messageOf(err, "Your message could not be sent."));
    } finally {
      setSending(false);
    }
  };
  // Desktop app only: Gboard-style autocorrect on space/punctuation; Backspace right after brings the typed word back and keeps it.
  const onDraftChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    const el = event.target;
    const input = event.nativeEvent as InputEvent;
    const spell = input.inputType === "insertText" && input.data?.length === 1 ? desktopSpell() : undefined;
    const fix = spell ? autocorrect(el.value, el.selectionStart, spell, keptWords.current) : null;
    lastFix.current = null;
    if (fix) {
      const next = applyCorrection(el.value, fix);
      if (next.text.length <= el.maxLength) { el.value = next.text; el.setSelectionRange(next.caret, next.caret); lastFix.current = fix; }
    }
    setDraft(el.value);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const fix = lastFix.current;
    lastFix.current = null;
    const el = event.currentTarget;
    const undone = fix && event.key === "Backspace" && el.selectionStart === el.selectionEnd ? undoCorrection(el.value, el.selectionStart, fix) : null;
    if (fix && undone) { event.preventDefault(); keptWords.current.add(fix.original); el.value = undone.text; el.setSelectionRange(undone.caret, undone.caret); setDraft(undone.text); return; }
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); voiceInput?.cancel(NOUS_VOICE_OWNER); void send(); }
  };
  // Dictation fills the box as words come and sends when the speech ends, like every other composer.
  const toggleVoice = () => {
    if (!voiceInput) return;
    if (voiceOwned && voiceInput.status === "recording") { voiceInput.stop(NOUS_VOICE_OWNER); return; }
    const base = draftRef.current.trim();
    const compose = (text: string) => voiceInput.settings.insertMode === "replace" ? text : [base, text.trim()].filter(Boolean).join("\n");
    void voiceInput.start({
      id: NOUS_VOICE_OWNER,
      onTranscriptDelta: (text) => setDraft(compose(text)),
      onTranscriptComplete: async (text) => { setDraft(compose(text)); await send(undefined, compose(text)); },
      onError: setError
    });
  };
  // A pasted screenshot (or copied file) attaches; pasted text stays text.
  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = clipboardFiles(event.clipboardData);
    if (!files.length) return;
    if (!event.clipboardData.getData("text/plain")) event.preventDefault();
    pending.add(files);
  };
  const carriesFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes("Files");
  const onDragOver = (event: DragEvent) => { if (!carriesFiles(event)) return; event.preventDefault(); setDragging(true); };
  const onDrop = (event: DragEvent) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    setDragging(false);
    pending.add(Array.from(event.dataTransfer.files));
  };
  const act = async (work: () => Promise<unknown>, fallback: string) => {
    setError(null);
    try { await work(); await refresh(); } catch (err) { setError(messageOf(err, fallback)); }
  };

  const answerDecision = (decision: NousDecision, onSend?: (work: Promise<unknown>) => void) => (input: { answer: "APPROVE" | "DECLINE" | "ANSWER"; text?: string; optionId?: NousDecisionOptionId; always?: boolean; scope?: NousRefusalScope }) =>
    act(() => { const work = api.answerNousDecision(decision.id, input); onSend?.(work); return work; }, "Your answer could not be saved.");
  const inboxSources = { decisions, needs, plans: overview?.plans ?? [], onOpenPlan: openPlan,
    // The same card as in the conversation (E5): short, and a plan decision carries its plan card.
    renderDecision: (decision: NousDecision, onSend?: (work: Promise<unknown>) => void) => <NousDecisionCard inline decision={decision} onAnswer={answerDecision(decision, onSend)} plan={decision.refs.planId ? planCard(decision.refs.planId, "plan") : null} /> };

  if (!canRun) {
    return (
      <section className="dock-panel nous-dock" aria-label="Nous">
        <DockState kind="empty" icon={Nous} title="Nous is available to administrators and operators" />
      </section>
    );
  }

  // "Queued" only while another turn runs (not an operator turn begun after it); with no turn read yet it is answered next, so "Queued" no
  // longer flashes for the ms before the read brings the turn (operator 30/11 nous_msg:ef621b08).
  const queueOf = (entry: NousMessage) => !waiting.includes(entry.id) ? null
    : state?.running && (state.running.reason !== "OPERATOR" || entry.createdAt > state.running.startedAt) ? "queued" : "answering";
  const oldestLoaded = messages?.[0]?.createdAt;
  const shownFrom = history.clearedAt && oldestLoaded && oldestLoaded < history.clearedAt ? oldestLoaded : history.clearedAt;
  const entries = messages === null ? [] : [
    // An answer that was only Space's NOTHING_NEW token says nothing to the operator (stable 2/11, rows stored before the server dropped it).
    ...messages.filter((entry) => entry.kind !== "ANSWER" || withoutNothingNew(entry.content) || (messageFiles[entry.id]?.length ?? 0) > 0).map((entry) => ({ at: entry.createdAt, fold: entry.kind === "TOOL" || entry.kind === "INBOX" ? entry : null, node: (
      <NousMessageRow key={entry.id} message={entry} files={messageFiles[entry.id] ?? NO_FILES} planCard={planCard} onTrace={openTrace} compact={compact}
        queue={entry.kind === "OPERATOR" ? queueOf(entry) : null} quotes={quotesById.get(entry.id) ?? NO_QUOTES} onShowMessage={showMessage} />
    ) })),
    // Every decision sits where Nous asked it; one about a plan carries the plan card that opens it. Clear conversation hides the ones asked
    // before it (operator 2/11: they stay in the Inbox); "Load earlier messages" brings back those of the window it loads. One still asked
    // shows its Inbox Thread's card, the same as in the Inbox (E5).
    ...decisions.filter((decision) => !shownFrom || decision.createdAt >= shownFrom).map((decision) => {
      const thread = decision.status === "OPEN" ? notificationStore.inbox?.open.find((item) => item.openAsks.some((event) => event.ref === decision.id)) : undefined;
      return { at: decision.createdAt, fold: null, node: thread ? <InboxThreadCard key={decision.id} thread={thread} sources={inboxSources} onChanged={() => void refresh().catch(() => undefined)} />
        : <NousDecisionCard key={decision.id} inline decision={decision} onAnswer={answerDecision(decision)} plan={decision.refs.planId ? planCard(decision.refs.planId, "plan") : null} /> };
    })
  ].sort((a, b) => a.at.localeCompare(b.at));
  const shown = compact ? entries.filter((entry) => !entry.fold) : entries;
  // Model first: the narrow dock cuts the line's end (stable 29/10 read "Claude (Ar…" with the provider first).
  const served = state?.execution && !state.execution.model.startsWith("auto") ? state.execution : null;
  const modelLabel = served ? `${nousModelLabel(served.model)}${served.effort && served.effort !== "none" ? ` · ${served.effort}` : ""}${served.phase === "starting" ? ` · ${t("Connecting…")}` : ""}`
    : t("Waiting for the first model response");
  // The provider and model live in Settings → Assistants & AI → Nous; the model's icon is the way there, its name the tooltip (operator 29/10, 19/12).
  const modelButton = <DockIconButton label={`${t("Model")}: ${modelLabel}`} icon={Cpu} className="nous-control"
    title={`${modelLabel}\n${t("Change the provider and model in Settings → Assistants & AI → Nous")}`} onClick={() => openSettingsSection("nous")} />;
  // Away mode (plan clipboard:B7eTUHTJYg3X): "Away since 23:29 ICT" in the operator's working time zone.
  const statusLine = <p className={`nous-status is-${(state?.status ?? "OFF").toLowerCase()}`} role="status">
    {t(state ? STATUS_LABELS[state.status] : "Loading…")}{state?.away ? <span className="nous-away-line"> · {t("Away since {time}", { time: clock(state.away.startedAt) })}</span> : null}</p>;
  // Operator request 2026-10-17: the dock keeps only Nous's power switch ("Work on my behalf"); every other switch is in Settings.
  const enabled = Boolean(state?.settings.enabled);
  const power = (
    <label className={`dock-kit-icon-button nous-control nous-power${enabled ? " is-on" : ""}`}
      title={t("Work on my behalf: Nous answers panes and copilots in every room. Its other switches are in Settings → Assistants & AI → Nous.")}>
      <input type="checkbox" role="switch" className="sr-only" aria-label={t("Nous works on my behalf")} checked={enabled} disabled={!state}
        onChange={(event) => { const on = event.currentTarget.checked; void act(() => api.updateNousSettings({ enabled: on }), "The setting could not be saved.")
          // Turning it on starts a first review at once: look again shortly so the dock shows it thinking.
          .then(() => { if (on) window.setTimeout(() => void refresh().catch(() => undefined), 1_500); }); }} />
      <Power aria-hidden="true" />
    </label>
  );
  // Turbo (operator 18/12, plan clipboard:CvoNv3ZFQFZC) beside the power switch: on, Nous pushes the load to the maximum over every spend rule.
  const turboOn = Boolean(state?.settings.turboMode);
  const turbo = (
    <DockIconButton label={t(turboOn ? "Turbo on" : "Turbo off")} icon={Zap} className={`nous-control nous-turbo${turboOn ? " is-on" : ""}`} aria-pressed={turboOn} disabled={!state}
      title={t("Turbo: Nous pushes the load to the maximum over the spend, pace and quiet-hour rules; never past the Vault, sign-ins or the release gates.")}
      onClick={() => void act(() => api.updateNousSettings({ turboMode: !turboOn }), "The setting could not be saved.")} />
  );
  // What the emblem lives with (operator 19/12): Nous's state and Turbo, its steps and answers, the Inbox and the panes at work.
  const newest = (kind: NousMessage["kind"]) => messages?.findLast((entry) => entry.kind === kind)?.createdAt ?? "";
  const brainSignals: NousBrainSignals | undefined = state && messages ? {
    tone: state.status === "OFF" ? "off" : thinking ? "thinking" : state.status === "IDLE" ? "idle" : state.status === "UNAVAILABLE" ? "error" : "warn",
    turbo: turboOn, steps: newest("TOOL"), answers: newest("ANSWER"), inbox: inboxBadge(notificationStore), writing: 0,
    ...orbit
  } : undefined;
  // Why it cannot run (dev, or Claude Code not connected on a self-hosted install) takes the last problem's place.
  const lastError = state?.unavailable ? <p className="nous-muted nous-last-error">{state.unavailable}</p>
    // Operator 8/12 (nous_msg:4ef125f0): the per-provider dump stays behind a click.
    : state?.lastError ? <details className="nous-muted nous-last-error"><summary>{t("Last problem")}</summary><p>{state.lastError}</p></details> : null;
  // Operator 15/12 (nous_msg:f6b97aa9): only the Inbox tab shows a count; Shared, Panes and Goals none.
  // Icon tabs (operator request 2026-10-27), wrapping to a second row in a narrow dock (31/10); the chosen view shows its name, a wide dock every name (nous.css).
  // The one «Εισερχόμενα» (plan clipboard:aE7U1J_gU9OV): Needs you, Done, Updates, Requests and the bell's alerts; its count is the server's badge.
  const badge = inboxBadge(notificationStore);
  const tabs: DockChipOption<Tab>[] = [
    { id: "conversation", label: "Conversation", icon: MessageSquare },
    { id: "inbox", label: "Inbox", icon: Bell, ...(notificationStore.inbox?.attention ? { tone: "attention" as const } : {}), ...(badge ? { count: badge } : {}) },
    { id: "shared", label: "Shared", icon: FileSymlink },
    // Operator 17/12: the rules they gave in the chat and the rule review's findings.
    { id: "rules", label: "Rules", icon: ListChecks },
    { id: "overview", label: "Overview", icon: Activity },
    { id: "panes", label: "Panes", icon: LayoutGrid },
    { id: "plans", label: "Plans", icon: ClipboardList }, { id: "goals", label: "Goals", icon: Target },
    // Operator 3/11 20:09 BKK (plan clipboard:17yLAnH5ZpyF): every startup program, the oll4.com projects' ones included (7/11).
    { id: "startup", label: "Startup programs", icon: Rocket },
    // Operator 1/12: VC funds, accelerators, angels and pre-seed funds, linked to the startup programs their backing unlocks (Vercel for Startups).
    { id: "investors", label: "Investors", icon: Users },
    // Operator 3/12 (plan clipboard:D-VJNPQKyV41): the companies we had mail with, their addresses and the mail exchanged, from the connected Gmail.
    { id: "contacts", label: "Contacts", icon: Mail },
    // Operator 14/11 00:07 BKK (nous_msg:de448bc711204fdb832cf926): every affiliate application and what each approval gives.
    { id: "affiliate", label: "Affiliate", icon: Handshake },
    // Operator 3/11 22:33 BKK (nous_msg:e734994004dd): every job applied to and every crypto method tested, each as one picture.
    { id: "jobs", label: "Job applications", icon: Briefcase }, { id: "crypto", label: "Crypto", icon: TrendingUp },
    // Operator 5/11 10:42 BKK (plan clipboard:netzt-nNvtBL): every marketing post, platform and stats source, scored.
    // Mac rc6f: without the marketing-copilot module its routes do not exist and the tab said only HTTP_ERROR.
    ...(serverModuleOn("marketing-copilot") ? [{ id: "marketing" as const, label: "Marketing", icon: Megaphone }] : []),
    { id: "examplestore", label: "ExampleStore", icon: Package },
    ...(isAdmin ? [{ id: "tokens" as const, label: "Token costs", icon: ChartColumn }] : []),
    // Nous Lanes (plan clipboard:CHtRG1NBudx_ 8): each lane, on or off, its turn and the lines it holds.
    { id: "lanes", label: "Lanes", icon: Route },
    // Operator 20/12: each approved program's credits, their pace and expiry, and what to pause; ADMIN only, as Token costs.
    ...(isAdmin ? [{ id: "credits" as const, label: "Credits", icon: CreditCard }] : []),
    // Operator 20/12: every SpaceApp model, its scores by category and its kind (text, voice, multimodal).
    { id: "models", label: "Models", icon: Cpu }, { id: "quotas", label: "Quotas", icon: Gauge }, { id: "load", label: "Load", icon: ChartSpline },
    // Operator 3/11 23:11 BKK (plan clipboard:1NF6u6gcCwtj): Nous's performance score, which open plans and requests pull down.
    { id: "score", label: "Score", icon: Star },
    // Every run of the scheduled tasks (plan clipboard:GA__W4qBxSPR): ADMIN only, as its route.
    ...(isAdmin ? [{ id: "taskRuns" as const, label: "Task runs", icon: CalendarCheck }] : []),
    // Plan clipboard:coWUp-NOwDb6 step 4: a turn's steps from the step log, ADMIN only as its route.
    ...(isAdmin ? [{ id: "trace" as const, label: "Turn trace", icon: ScrollText }] : [])
  ];
  const shownTabs = tabs.filter(({ id }) => nousTabOnThisInstall(id)).filter(({ id }) => id === "conversation" || id === "inbox" || id === "trace" || id === "tokens" || id === "credits" || state?.settings.dockTabs?.[id] !== false).map((option) => ({ ...option, label: t(option.label) }));
  const goTo = (next: Tab) => { setPlanView(null); setTab(next); };
  // The hero's Lanes icon (operator 19/12): how many lanes run at once; it opens the Lanes tab.
  const lanesMark = state?.lanes?.on && dockTabs?.lanes !== false ? (
    <button type="button" className={`dock-kit-icon-button nous-control nous-lanes-mark${state.lanes.running ? " is-running" : ""}`} onClick={() => goTo("lanes")}
      aria-label={t("Lanes: {running} of {on} running", state.lanes)} title={t("Lanes: {running} of {on} running", state.lanes)}>
      <Route aria-hidden="true" />{state.lanes.running ? <span className="nous-control-badge" aria-hidden="true">{state.lanes.running}</span> : null}
    </button>
  ) : null;
  const openLinkedProgram = (page: NousProgramPage, id: string) => { setProgramFocus({ id, at: Date.now() }); if (isTab(page)) goTo(page); };
  const openLoad = shownTabs.some((option) => option.id === "load") ? () => goTo("load") : undefined;
  // The Agents Dashboard is an ADMIN's only (App.tsx mounts it for them).
  const openAgents = isAdmin ? openAgentsDashboard : undefined;
  const views = <DockChips label={t("Nous views")} className="nous-views" value={tab} onChange={goTo} options={shownTabs} />;
  const railViews = <DockChips label={t("Nous views")} className="nous-views" value={tab} onChange={goTo} closed={closedSections}
    options={RAIL_SECTIONS.flatMap(([section, ids]) => ids.flatMap((id) => shownTabs.filter((option) => option.id === id)).map((option) => ({ ...option, section: t(section) })))} />;
  const controls = (
    <div className="nous-controls" role="group" aria-label={t("Nous controls")}>
      {power}{turbo}{modelButton}
      <NousRemoteMark active={isActive && canRun} />
      {lanesMark}
      {tab === "conversation" && !planView ? (
        <DockIconButton className="nous-clear" label={t("Clear the conversation")} icon={Trash2} disabled={thinking || !entries.length} onClick={async () => {
          if (!(await confirm({ title: t("Clear the conversation?"), message: t("Nous keeps its notes and decisions; the messages and decisions leave the conversation (decisions stay in the Inbox) and \"Load earlier messages\" still shows them."), confirmLabel: t("Clear") }))) return;
          await act(async () => { await api.clearNousMessages(); history.cleared(); }, "The conversation could not be cleared.");
        }} />
      ) : null}
    </div>
  );
  const fullscreenButton = <DockFullscreenButton name="Nous" active={fullscreen} onToggle={() => { setPlanView(null); setIsFullscreen(!fullscreen); }} />;
  const notice = error ? <DockNotice onDismiss={() => setError(null)}>{error}</DockNotice> : null;
  const draftNode = draftLive ? <NousDraft /> : null;
  const view = (items: ReactNode[], trailing: ReactNode) => planView ? (
    <NousPlanView plan={plans[planView]} decisions={decisions} needs={needs} hold={overview?.plans.find((row) => row.id === planView)?.hold}
      onClose={() => setPlanView(null)} answerDecision={answerDecision} onDelete={deletePlan} />
  ) : tab === "conversation" ? (
    <div className={`nous-conversation${dragging ? " is-dropping" : ""}`} onDragOver={onDragOver} onDragLeave={() => setDragging(false)} onDrop={onDrop}>
      <div className="nous-messages" ref={setList} aria-live="polite" onScroll={onScroll}>
        {history.hasMore ? <DockButton className="nous-load-earlier" onClick={loadEarlier}>{t("Load earlier messages")}</DockButton> : null}
        {messages === null ? <DockState kind="loading" title={t("Loading the conversation")} /> : null}
        {messages && (!messages.length || !shown.length) ? <DockState kind="empty" icon={Nous} title={t("Talk to Nous")} detail={t("Ask what is happening in every room, give it a goal, or switch it on to work on your behalf.")} /> : null}
        {items}
        {trailing}
      </div>
      <div className="nous-read-band" ref={bandRef} aria-hidden="true" />
      {search !== null ? (
        <div className="nous-search" role="search">
          <input type="search" value={search} autoFocus aria-label={t("Search the conversation")} placeholder={t("Search the conversation")}
            onChange={(event) => { setSearch(event.target.value); setSearchBack(0); }}
            onKeyDown={(event) => {
              // Escape closes the search only, not fullscreen or the plan behind it; Enter goes to the older match, Shift+Enter the newer.
              if (event.key === "Escape") {
                event.preventDefault(); event.stopPropagation(); closeSearch();
                event.currentTarget.closest(".nous-conversation")?.querySelector<HTMLButtonElement>("[data-nous-search-toggle]")?.focus();
              } else if (event.key === "Enter") { event.preventDefault(); stepSearch(event.shiftKey ? -1 : 1); }
            }} />
          <span className="nous-search-count" aria-live="polite">
            {!search.trim() ? null : searchFound ? t("{at} of {count}", { at: searchFound - Math.min(searchBack, searchFound - 1), count: searchFound }) : t("No matches")}
          </span>
          <DockIconButton label={t("Older match")} icon={ChevronUp} disabled={searchFound < 2} onClick={() => stepSearch(1)} />
          <DockIconButton label={t("Newer match")} icon={ChevronDown} disabled={searchFound < 2} onClick={() => stepSearch(-1)} />
          <DockIconButton label={t("Close search")} icon={X} onClick={closeSearch} />
        </div>
      ) : null}
      <NousPendingFiles files={pending.files} onRemove={pending.remove} />
      <form className="nous-composer" onSubmit={(event) => void send(event)}>
        {/* Operator request 2026-10-21: the message field takes the whole width with Send beside it; the other controls sit above it. */}
        <div className="nous-composer-tools">
          <DockIconButton label={t("Attach files")} icon={Paperclip} onClick={() => fileInputRef.current?.click()} />
          {voiceInput?.settings.enabled ? (
            <VoiceInputButton label="Nous" active={voiceOwned && voiceInput.status === "recording"} onClick={toggleVoice} onPrewarm={voiceInput.prewarm}
              disabled={!voiceInput.serverSettings?.enabled || voiceInput.settingsLoading || Boolean(voiceInput.ownerId && !voiceOwned) || (voiceOwned && voiceInput.status !== "recording")} />
          ) : null}
          <input ref={fileInputRef} type="file" multiple hidden aria-hidden="true" tabIndex={-1}
            onChange={(event) => { pending.add(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = ""; }} />
          {state?.status === "THINKING" ? (
            <DockIconButton label={t("Stop")} icon={CircleStop} onClick={() => void act(() => api.stopNous(), "Nous could not be stopped.")} />
          ) : null}
          <span className="nous-composer-jump">
            <DockIconButton label={t("Go to where I stopped reading (press again for my messages before it)")} icon={ChevronsUp} disabled={!count} onClick={jumpToMine} />
            <DockIconButton label={t("Go to the latest message")} icon={ChevronsDown} disabled={!count} onClick={jumpToLatest} />
            <DockIconButton label={t("Compact chat")} title={t("Compact chat: only the messages, without steps, room news, plan cards and model details")} icon={EyeOff} aria-pressed={compact}
              onClick={() => setCompact(!compact)} />
            <DockIconButton label={t("Search the conversation")} icon={Search} aria-pressed={search !== null} data-nous-search-toggle
              onClick={() => search === null ? setSearch("") : closeSearch()} />
          </span>
        </div>
        <textarea ref={fieldRef} defaultValue={draftRef.current} onChange={onDraftChange} onKeyDown={onKeyDown} spellCheck onPaste={onPaste} rows={2} maxLength={8_000} data-nous-composer
          placeholder={t("Message Nous, or paste a screenshot")} aria-label={t("Message Nous")} />
        <DockIconButton label={t("Send")} icon={Send} tone="primary" type="submit" disabled={!canSend} busy={sending} />
      </form>
      {dragging ? <div className="nous-drop-hint" aria-hidden="true">{t("Drop files to send them to Nous")}</div> : null}
    </div>
  ) : tab === "inbox" ? (
    <InboxView active={isActive && canRun} sources={inboxSources} focus={needsFocus} trailing={<LinkedNousDecisions />} queue={<NousInboxQueue items={state?.inboxItems ?? []} />} />
  ) : tab === "shared" ? (
    <NousShared files={shared.files} error={shared.error} onRetry={() => void shared.retry()} onRemoved={shared.removed} />
  ) : tab === "rules" ? (
    <NousRules active={isActive && canRun} />
  ) : tab === "lanes" ? (
    <NousLanes active={isActive && canRun} />
  ) : tab === "startup" ? (
    <NousPrograms page="startup" active={isActive && canRun} focus={programFocus} onOpenLinked={openLinkedProgram} />
  ) : tab === "investors" ? (
    <NousPrograms page="investors" active={isActive && canRun} focus={programFocus} onOpenLinked={openLinkedProgram} />
  ) : tab === "contacts" ? (
    <NousContacts active={isActive && canRun} />
  ) : tab === "affiliate" ? (
    <NousPrograms page="affiliate" active={isActive && canRun} />
  ) : tab === "jobs" ? (
    <NousJobs active={isActive && canRun} />
  ) : tab === "crypto" ? (
    <NousCrypto active={isActive && canRun} />
  ) : tab === "marketing" ? (
    <NousMarketing active={isActive && canRun} />
  ) : tab === "examplestore" ? (
    <NousExampleStore active={isActive && canRun} />
  ) : tab === "goals" ? (
    <NousGoals active={isActive && canRun} overview={overview} onChanged={() => void refresh().catch(() => undefined)} onOpenPlan={openPlan} />
  ) : tab === "tokens" && isAdmin ? (
    <NousTokenUsage active={isActive} />
  ) : tab === "credits" && isAdmin ? (
    <NousCredits active={isActive} />
  ) : tab === "quotas" ? (
    <NousQuotas active={isActive} isAdmin={isAdmin} />
  ) : tab === "load" ? (
    <NousLoad active={isActive} />
  ) : tab === "score" ? (
    <NousScore active={isActive} />
  ) : tab === "models" ? (
    <NousModels active={isActive} />
  ) : tab === "taskRuns" && isAdmin ? (
    <NousTaskRuns active={isActive} />
  ) : tab === "trace" && isAdmin ? (
    <Suspense fallback={<DockState kind="loading" title={t("Loading the trace…")} />}><NousTurnTrace turnId={traceTurn} onOpen={setTraceTurn} active={isActive} /></Suspense>
  ) : tab === "plans" ? (
    // Operator request 2026-10-25: the plan map (holds, unblock first, dates, dependencies) in any dock size; a row opens the plan.
    <section className="nous-overview" aria-label="Plans">
      <NousPlanMap overview={overview} onOpen={openPlan} />
    </section>
  ) : (
    tab === "panes" ? <NousPaneBoard active={isActive} decisions={decisions} overview={overview} onSent={() => void refresh().catch(() => undefined)}
      renderDecision={(decision) => <NousDecisionCard inline decision={decision} onAnswer={answerDecision(decision)} />} />
      : <NousOverviewView overview={overview} active={isActive} openPlan={openPlan} onOpenLoad={openLoad} onOpenAgents={openAgents} />
  );

  // Only the dialogue stays open (operator request 2026-10-21, every dock size): each run of tool steps, its helpers' included,
  // folds into one line that opens to the whole list; so does each run of news from the rooms (operator 16/11 05:24Z: 25 rows in a row).
  const folded: ReactNode[] = [];
  const foldedAts: string[] = [];
  for (let index = 0; index < shown.length;) {
    const kind = shown[index]!.fold?.kind;
    if (!kind) { foldedAts.push(shown[index]!.at); folded.push(shown[index++]!.node); continue; }
    const run: NousMessage[] = [];
    while (shown[index]?.fold?.kind === kind) run.push(shown[index++]!.fold!);
    foldedAts.push(shown[index - 1]!.at);
    folded.push(kind === "TOOL" ? <NousSteps key={run[0]!.id} steps={run} onTrace={openTrace} /> : <NousInbox key={run[0]!.id} messages={run} />);
  }
  // Each folded item is one row of the list, after "Load earlier" and before the draft answer (measureRead maps them from the end).
  readAtsRef.current = foldedAts;
  readTrailRef.current = draftNode ? 1 : 0;

  if (fullscreen) {
    // Maximized (operator request 2026-10-17): a command center for the whole day. Nous on the left, the work in the middle,
    // what waits for the operator on the right.
    const turns = state?.turnsThisHour ?? 0;
    const TitleIcon = tabs.find((option) => option.id === (planView ? "plans" : tab))?.icon;
    return (
      <section className={`dock-panel nous-dock is-fullscreen nous-workspace${thinking ? " is-thinking" : ""}${tab === "panes" && !planView ? " is-pane-board" : ""}${planView ? " has-plan" : ""}${boardOpen ? " is-board-open" : ""}`} aria-label="Nous">
        <AgentFileMentions>
        <aside className="nous-rail" aria-label="Nous status">
          <div className="nous-rail-identity">
            <div className="nous-rail-brain"><NousDockBrain size={96} animate={isActive} thinking={thinking} signals={brainSignals} /></div>
            <div className="nous-rail-name"><h2>Nous</h2><p className="nous-tagline">{t("The mind of SpaceApp")}</p></div>
            {controls}
            <div className="nous-rail-state">
              {statusLine}
              {state?.running ? <p className="nous-running">{t(REASON_LABELS[state.running.reason])} · <NousElapsed since={state.running.startedAt} /></p> : null}
            </div>
          </div>
          {lastError}
          {railViews}
          {/* Each count opens the view that explains it (operator 3/11): the open decisions, the inbox lines themselves (nous_msg:eb36261e), the load. */}
          <div className="nous-gauges" role="group" aria-label={t("Live counts")}>
            {([["Inbox", badge, "inbox", Boolean(notificationStore.inbox?.attention)], ["Turns this hour", turns, "load", false]] as const)
              .map(([label, value, target, attention]) => target === "inbox" || shownTabs.some((option) => option.id === target) ? (
                <button key={label} type="button" className={attention ? "is-attention" : undefined} title={t(VIEW_TITLES[target])}
                  onClick={() => goTo(target)}>
                  <span className="nous-gauge-value">{value}</span> <span className="nous-gauge-label">{t(label)}</span>
                </button>
              ) : (
                <div key={label} className={attention ? "is-attention" : undefined}><span className="nous-gauge-value">{value}</span> <span className="nous-gauge-label">{t(label)}</span></div>
              ))}
          </div>
        </aside>
        <div className="nous-stage">
          <header className="nous-stage-head">
            {planView ? <DockButton icon={ArrowLeft} className="nous-plan-back" data-nous-plan-back onClick={() => setPlanView(null)}>{t("Back to {where}", { where: t(VIEW_TITLES[tab]) })}</DockButton> : null}
            <h3>{TitleIcon ? <TitleIcon aria-hidden="true" /> : null}{t(planView ? "Plan" : VIEW_TITLES[tab])}</h3>
          </header>
          {notice}
          {view(folded, draftNode)}
        </div>
        <div className="nous-workspace-tools">
          <DockIconButton label={t("Side board")} icon={PanelRight} className="nous-board-toggle" aria-expanded={boardOpen} onClick={() => setBoardOpen(!boardOpen)} />
          {fullscreenButton}
        </div>
        {boardOpen ? <NousBoard overview={overview} openPlan={openPlan} live={isActive} onOpenLoad={openLoad} onOpenAgents={openAgents} /> : null}
        {confirmDialog}
        </AgentFileMentions>
      </section>
    );
  }

  return (
    <section className="dock-panel nous-dock" aria-label="Nous">
      <AgentFileMentions>
      <header className={`nous-hero${turboOn ? " is-turbo" : ""}`}>
        <div className={`nous-hero-orb is-${brainSignals?.tone ?? "off"}`}><NousDockBrain size={104} animate={isActive} thinking={thinking} signals={brainSignals} /></div>
        <div className="nous-hero-text">
          <h2>Nous</h2>
          {statusLine}
        </div>
        {fullscreenButton}
        {controls}
      </header>
      {lastError}
      {/* Under 21rem no tab has room for its name (nous.css): the open view is named under the bar; the pressed tab already says it to a screen reader. */}
      <div className="nous-toolbar">{views}<p className="nous-view-name" aria-hidden="true">{t(VIEW_TITLES[tab])}</p></div>
      {notice}
      {/* Operator request 2026-10-17: Nous's questions are answered in the conversation too; the entries place every decision where it was asked. */}
      {view(folded, draftNode)}
      {confirmDialog}
      </AgentFileMentions>
    </section>
  );
}

/** A step as Nous's tool wrote it (English), or in the agents' language once the server translated it (nous/step-translations.ts). */
const stepText = (step: NousMessage, language: UiLanguage): string => {
  const translation = step.meta.translation as { language?: unknown; text?: unknown } | undefined;
  return translation?.language === language && typeof translation.text === "string" ? translation.text : step.content;
};

/**
 * One run of tool steps as a single line (count, helpers and the latest step) that opens to every step; in the agents' language, like
 * everything Nous writes to the operator (operator 2/11 09:51 BKK: «6 steps Checked Cody in Alex: ok working» read English).
 */
function NousSteps({ steps, onTrace }: { steps: NousMessage[]; onTrace?(turnId: string): void }) {
  const opened = useNousUiIds("steps");
  const agents = useAgentLanguage();
  const t = (text: string, count?: number) => uiText(agents, text, count === undefined ? undefined : { count });
  const id = steps[0]!.id;
  const running = steps.some((step) => step.status === "RUNNING");
  const failed = steps.filter((step) => step.status === "FAILED").length;
  // A gate that held a step for the operator worked as meant (stable 2026-10-22: holds read as failures).
  const held = steps.filter((step) => step.status === "REFUSED").length;
  // Helpers (space_subagents) record their calls under the turn with their own id.
  const helpers = new Set(steps.flatMap((step) => typeof step.meta.subagentId === "string" ? [step.meta.subagentId] : [])).size;
  const usedHelpers = helpers > 0 || steps.some((step) => step.meta.name === "space_subagents");
  return (
    <details className={`nous-steps${running ? " is-running" : ""}`} open={opened.has(id)} onToggle={(event) => opened.setOpen(id, event.currentTarget.open)}>
      <summary>
        <ChevronRight className="nous-steps-chevron" aria-hidden="true" />
        <span className="nous-steps-count">{steps.length === 1 ? t("1 step") : t("{count} steps", steps.length)}</span>
        {usedHelpers ? <span className="nous-steps-helpers">{helpers === 0 ? t("Helpers") : helpers === 1 ? t("1 helper") : t("{count} helpers", helpers)}</span> : null}
        <span className="nous-steps-last">{stepText(steps[steps.length - 1]!, agents)}</span>
        {/* "steps failed", never just "failed": next to the helpers it read as if every helper had failed (operator 2026-10-21). */}
        {failed ? <span className="nous-steps-failed">{failed === 1 ? t("1 step failed") : t("{count} steps failed", failed)}</span> : null}
        {held ? <span className="nous-steps-held">{held === 1 ? t("1 step held back") : t("{count} steps held back", held)}</span> : null}
      </summary>
      <ol>{steps.map((step) => <li key={step.id} className={`nous-tool is-${step.status.toLowerCase()}${step.meta.subagentId ? " is-helper" : ""}`}>{stepText(step, agents)}</li>)}</ol>
      {onTrace && steps[0]!.turnId ? <button type="button" className="nous-trace-link" onClick={() => onTrace(steps[0]!.turnId!)}><ScrollText aria-hidden="true" />{t("Turn trace")}</button> : null}
    </details>
  );
}

/** How long the running turn has taken, counted every second. */
function NousElapsed({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1_000); return () => window.clearInterval(timer); }, []);
  const seconds = Math.max(0, Math.round((now - Date.parse(since)) / 1_000));
  return <>{seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`}</>;
}

/** A plan's card, in the side board and in Overview; a click opens the plan. */
function NousPlanButton({ plan, openPlan }: { plan: NousOverview["plans"][number]; openPlan(id: string): void }) {
  const t = useUiText();
  return (
    <button type="button" className={`nous-board-plan is-${plan.status.toLowerCase()}`} onClick={() => openPlan(plan.id)}
      aria-label={`Open the plan ${plan.title}, ${plan.progress}%`}>
      <span className="nous-plan-head"><strong>{plan.title}</strong><span>{plan.progress}%</span></span>
      <span className="nous-progress" aria-hidden="true"><span style={{ width: `${plan.progress}%` }} /></span>
      <span className="nous-muted">{t(statusText(planShownStatus(plan).status))}{plan.pane ? ` · ${plan.pane}` : ` · ${t(plan.paneClosed ? "pane closed" : "no pane yet")}`}{plan.room ? ` ${t("in {room}", { room: plan.room })}` : ""}</span>
      {plan.nextStep ? <span className="nous-muted">{t("Next: {step}", { step: plan.nextStep })}</span> : null}
    </button>
  );
}

/**
 * The maximized view's right column: live stats and where every plan stands. What waits for the operator is in the Inbox
 * only (plan clipboard:aE7U1J_gU9OV G.3, nous_msg:9019890f): the rail's Inbox count opens it, no second list here.
 */
function NousBoard({ overview, openPlan, live, onOpenLoad, onOpenAgents }: {
  overview: NousOverview | null; openPlan(id: string): void; live: boolean; onOpenLoad?(): void; onOpenAgents?(preset: AgentsDashboardPreset): void;
}) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const [query, setQuery] = useState("");
  const plans = searchPlans(overview?.plans ?? [], query);
  // Operator nous_msg:8076f33e: plans closed with work left (closed under 100%, operator 22/11) stay in sight, after the open ones.
  const closed = searchPlans(overview?.closedPlans ?? [], query);
  const anyPlan = Boolean(overview?.plans.length || overview?.closedPlans?.length);
  const planButton = (plan: NousOverview["plans"][number]) => <NousPlanButton key={plan.id} plan={plan} openPlan={openPlan} />;
  return (
    <aside className="nous-board" aria-label={t("Live and the plans")}>
      {/* Appointments at the very top (operator 2/11 15:22 BKK), then Live stats, in sight without scrolling; they replace the raw release-train text (releases reach the operator as RELEASE decisions). */}
      <NousAppointments />
      <NousLiveStats overview={overview} active={live} onOpenLoad={onOpenLoad} onOpenAgents={onOpenAgents} />
      <section aria-label={t("Plans")}>
        <h3>{t("Plans")}{overview?.plans.length ? <span className="nous-board-count">{plans.length}</span> : null}</h3>
        {anyPlan ? (
          <div className="nous-board-search" onKeyDown={(event) => { if (event.key === "Escape" && query) { event.stopPropagation(); setQuery(""); } }}>
            <DockSearch value={query} onChange={setQuery} label={t("Search plans")} name="nous-plans-search" />
          </div>
        ) : null}
        {!overview ? <p className="nous-muted">{t("Loading the plans…")}</p> : overview.plans.length === 0 ? <p className="nous-muted">{t("No open plans.")}</p>
          : plans.length === 0 ? <p className="nous-muted">{t("No plan matches.")}</p> : null}
        {plans.map(planButton)}
        {closed.length ? <h4 className="nous-board-subhead">{t("Closed with work left")}<span className="nous-board-count">{closed.length}</span></h4> : null}
        {closed.map(planButton)}
      </section>
    </aside>
  );
}

/** The answer as Nous writes it. */
function NousDraft() {
  const language = useUiLanguage();
  return (
    <div className="nous-message is-answer is-draft" aria-live="polite">
      <ChatMarkdown content={useDraftText()} />
      <p className="nous-queue is-answering">{uiText(language, "Nous is writing…")}</p>
    </div>
  );
}

/** The emblem, which lights up as the draft grows. */
function NousDockBrain({ signals, ...props }: ComponentProps<typeof NousBrain3D>) {
  const writing = useDraftText().length;
  return <NousBrain3D {...props} signals={signals && { ...signals, writing }} />;
}

const NousMessageRow = memo(function NousMessageRow({ message, files, planCard, queue, quotes, onShowMessage, onTrace, compact }: {
  message: NousMessage; compact: boolean; files: NousAttachment[]; planCard(id: string, key: string): ReactNode; onTrace?(turnId: string): void;
  queue: "queued" | "answering" | null; quotes: NousMessage[]; onShowMessage(id: string): void;
}) {
  const language = useUiLanguage();
  switch (message.kind) {
    case "OPERATOR": {
      const text = operatorText(message.content);
      return (
        <div className="nous-message is-operator" data-message-id={message.id}>
          {text ? <p>{text}</p> : null}<NousMessageFiles files={files} />
          {/* Operator 30/11: an agent's proof (admin nous-ask) or Make posts as the operator; a box's mobile message is the operator's own. */}
          {message.meta.person === false && !message.meta.mobile ? <small className="nous-muted nous-message-model">Sent by an agent or automation, not by you</small> : null}
          {queue ? <p className={`nous-queue is-${queue}`}>{queue === "answering" ? "Nous is answering…" : "Queued: Nous answers it next"}</p> : null}
        </div>
      );
    }
    case "ANSWER": return (
      <div className="nous-message is-answer">
        {quotes.map((quote) => (
          <button key={quote.id} type="button" className="nous-quote" title="Show your message" onClick={() => onShowMessage(quote.id)}>
            {operatorText(quote.content) || "Your files"}
          </button>
        ))}
        <ChatMarkdown content={withoutNothingNew(message.content)} />
        <NousMessageFiles files={files} />
        {compact ? null : planIdsIn(message.content).map((id) => planCard(id, id))}
        {cardIdsIn(message.content).map((id) => <NousCardRef key={id} id={id} />)}
        {!compact && typeof message.meta.model === "string" && !message.meta.model.startsWith("auto") && <small className="nous-muted nous-message-model"
          title={`${nousModelLabel(message.meta.model)}${typeof message.meta.effort === "string" && message.meta.effort !== "none" ? ` · ${message.meta.effort}` : ""}`}>
          {nousModelLabel(message.meta.model)}</small>}
        {!compact && onTrace && message.turnId ? <button type="button" className="nous-trace-link" onClick={() => onTrace(message.turnId!)}><ScrollText aria-hidden="true" />{uiText(language, "Turn trace")}</button> : null}
      </div>
    );
    case "TOOL": return <div className={`nous-tool is-${message.status.toLowerCase()}`}>{message.content}</div>;
    case "DECISION": return <div className="nous-message is-decision"><p>{message.content}</p></div>;
    default: return <div className="nous-message is-error" role="alert"><ProblemText text={message.content} /></div>;
  }
});

/** A run of news Nous read, folded into one line; open ones stay open on this device (keyed on the run's first message). */
function NousInbox({ messages }: { messages: NousMessage[] }) {
  const opened = useNousUiIds("inbox");
  const agents = useAgentLanguage();
  const id = messages[0]!.id;
  return (
    <details className="nous-inbox" open={opened.has(id)} onToggle={(event) => opened.setOpen(id, event.currentTarget.open)}>
      <summary>{uiText(agents, "From the rooms and the notifications")}{messages.length > 1 ? ` · ${messages.length}` : null}</summary>
      {messages.map((message) => <pre key={message.id}><time dateTime={message.createdAt}>{clock(message.createdAt)}</time> {message.content}</pre>)}
    </details>
  );
}

/** Space Link v2 step 9c: the open decisions of SpaceApps whose Nous answers to this one; an answer goes signed by this SpaceApp, and their own person may answer first. */
function LinkedNousDecisions() {
  const language = useUiLanguage();
  const [items, setItems] = useState<Awaited<ReturnType<typeof api.linkedNousDecisions>>["decisions"]>([]);
  const [error, setError] = useState<string | null>(null);
  // Approving or answering from above asks to confirm it is you first (STEP_UP_REQUIRED, plan step 9): Google (its return sends the answer,
  // step-up-resume.ts) or a mailed link (StepUpConfirm; the password stays behind a link); the same answer is sent once confirmed.
  const [held, setHeld] = useState<{ work: () => Promise<void>; resume: StepUpResume } | null>(null);
  const load = useCallback(() => api.linkedNousDecisions().then((answer) => setItems(answer.decisions ?? []), () => setItems([])), []);
  useEffect(() => { void load(); }, [load]);
  const confirmed = async () => {
    const work = held?.work;
    setHeld(null);
    try { await work?.(); } catch (err) { setError(messageOf(err, "Your answer could not be saved.")); await load(); }
  };
  if (!items.length && !error) return null;
  return (
    <section className="nous-decisions-linked" aria-label={uiText(language, "From linked SpaceApps")}>
      <h3>{uiText(language, "From linked SpaceApps")}</h3>
      {error ? <DockNotice onDismiss={() => setError(null)}>{error}</DockNotice> : null}
      {held ? (
        <StepUpConfirm dock reason={uiText(language, "Confirm it is you; then your answer is sent.")} google={!("spaceDesktop" in window)}
          beforeGoogle={() => markStepUpResume(held.resume)} onConfirmed={confirmed} onCancel={() => setHeld(null)} />
      ) : null}
      {items.map(({ linkId, label, decision }) => (
        <NousDecisionCard key={`${linkId} ${decision.id}`} remote={label} decision={{ ...decision, ownerUserId: linkId, answer: null, outcome: null, answeredAt: null }}
          onAnswer={async (input) => {
            setError(null);
            const work = async () => { await api.answerLinkedNousDecision(linkId, decision.id, { answer: input.answer, ...(input.text ? { text: input.text } : {}) }); await load(); };
            try { await work(); }
            catch (err) {
              if (err instanceof SpaceApiError && err.code === "STEP_UP_REQUIRED") {
                setHeld({ work, resume: { purpose: "linked-decision", linkId, decisionId: decision.id, answer: input.answer, ...(input.text ? { text: input.text } : {}) } });
              }
              else { setError(messageOf(err, "Your answer could not be saved.")); await load(); }
            }
          }} />
      ))}
    </section>
  );
}

/** The Decisions tab's card; inline (in the conversation) it keeps the body short. */
function NousDecisionCard({ decision, onAnswer, inline = false, plan = null, remote }: {
  decision: NousDecision; onAnswer(input: { answer: "APPROVE" | "DECLINE" | "ANSWER"; text?: string; optionId?: NousDecisionOptionId; always?: boolean; scope?: NousRefusalScope }): Promise<void>; inline?: boolean; plan?: ReactNode;
  /** A linked SpaceApp's decision (its label): no Always approve, Never ask again (the signed answer carries no scope) or Show everything here; its files stay there. */
  remote?: string;
}) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useNousUiState("everything", null, isIdOrNull);
  const everything = openId === decision.id;
  const setEverything = (open: boolean) => setOpenId((current) => open ? decision.id : current === decision.id ? null : current);
  const answer = async (input: { answer: "APPROVE" | "DECLINE" | "ANSWER"; text?: string; optionId?: NousDecisionOptionId; always?: boolean; scope?: NousRefusalScope }) => {
    setBusy(true);
    try { await onAnswer(input); setText(""); setEverything(false); } finally { setBusy(false); }
  };
  const open = decision.status === "OPEN" && !decision.runsWhen;
  const kind = open && !remote ? nousDecisionKind(decision) : null;
  // As on a Needs you card, what Nous checked before asking (pane-notices.ts) folds away under the question; "Show everything" keeps it in place.
  const checkedOpen = useNousUiIds("decision.checkedOpen");
  const split = decision.body.lastIndexOf(NEEDS_YOU_CHECKED_HEADER);
  const own = (split < 0 ? decision.body : decision.body.slice(0, split)).trim();
  const checked = split < 0 ? "" : decision.body.slice(split + NEEDS_YOU_CHECKED_HEADER.length).trim();
  const yesNo = Boolean(decision.action) || decision.options.length === 0;
  // The same answers on the card and at the end of "Show everything".
  const answers = (
    <div className="nous-decision-actions">
      {decision.refs.roomId && decision.refs.paneId ? (
        <DockButton onClick={() => requestNousFocus({ roomId: decision.refs.roomId!, paneId: decision.refs.paneId!, immediate: true })}>{t("Take me there")}</DockButton>
      ) : null}
      {/* With an action, Approve runs it; an option button would only answer in words and leave the action unrun (stable 2026-10-17). */}
      {(decision.action ? [] : nousDecisionOptions(decision).filter((option) => option.effect === "CUSTOM")).map((option) => (
        <DockButton key={option.id} disabled={busy} onClick={() => void answer({ answer: "ANSWER", optionId: option.id })}>{t(option.label)}</DockButton>
      ))}
      {/* Operator 8/12: next to its own options Approve said nothing (no action runs; which option?): it shows only with an action or no options, and Decline says "None of these". */}
      {yesNo ? <>
      {/* Plan eGnPLOrIPPAU Φ1.3: words never decide on the server; with an action they reach Nous, which records the answer they give (space_record_operator_answer). Approve takes a note. */}
      <DockButton tone="primary" icon={Check} disabled={busy} onClick={() => void answer({ answer: "APPROVE", ...(text.trim() ? { text: text.trim() } : {}) })}>{t("Approve")}</DockButton>
      {/* Operator request 2026-10-18: this kind never asks again; Settings → Assistants & AI → Nous removes it. */}
      {kind ? (
        <DockButton disabled={busy} title={t("Approve now and every time Nous asks to {kind}", { kind: kind.label })} onClick={() => void answer({ answer: "APPROVE", always: true })}>{t("Always approve")}</DockButton>
      ) : null}
      </> : null}
      {/* 29/11 17:07Z (e32de309): inline "Not now" sent DECLINE, so a "later" was recorded and charged as a no; the button says what it does. */}
      <DockButton icon={X} disabled={busy} onClick={() => void answer({ answer: "DECLINE" })}>{t(yesNo ? "Decline" : "None of these")}</DockButton>
      {/* Plan eGnPLOrIPPAU Φ1.3 (4): the reach of a no is its button, never read from words. */}
      {remote ? null : <DockButton disabled={busy} title={t("Decline, and Nous does not ask about this again until you raise it")} onClick={() => void answer({ answer: "DECLINE", scope: { until: "ALWAYS", subject: "TOPIC" } })}>{t("Never ask again")}</DockButton>}
      <form className="nous-decision-answer" onSubmit={(event) => { event.preventDefault(); if (text.trim()) void answer({ answer: "ANSWER", text: text.trim() }); }}>
        <input value={text} onChange={(event) => setText(event.target.value)} maxLength={2_000} placeholder={t("Or answer in your words")} aria-label={t("Your answer")} />
        <DockIconButton label={t("Send answer")} icon={Send} type="submit" disabled={busy || !text.trim()} />
      </form>
    </div>
  );
  return (
    <article className={`nous-decision is-${decision.status.toLowerCase()}${inline ? " is-inline" : ""}`} aria-label={decision.title} data-decision-id={decision.id}>
      <header>
        <span className={`nous-category is-${decision.category.toLowerCase()}`}>{t(CATEGORY_LABELS[decision.category])}</span>
        <h3>{decision.title}</h3>
        {remote ? <small className="nous-muted">{t("From {label}", { label: remote })}</small> : null}
      </header>
      {own ? <ChatMarkdown content={withoutAccountFacts(own)} /> : null}
      {open && !remote && decision.action?.type === "COPILOT" ? <NousDecisionDraft id={decision.id} /> : null}
      <NeedsYouFiles refs={decision.refs.files} />
      {checked ? <details className="nous-needs-checked" open={checkedOpen.has(decision.id)} onToggle={(event) => checkedOpen.setOpen(decision.id, event.currentTarget.open)}>
        <summary>{t("What Nous checked")}</summary><ChatMarkdown content={needsYouMarkdown(checked)} /></details> : null}
      {plan}
      {decision.recommendation ? <p className="nous-recommendation"><strong>{t("Nous recommends:")}</strong> {decision.recommendation}</p> : null}
      {decision.action ? <p className="nous-muted">{t(decision.runsWhen ? "Then Space runs" : "On approval Space runs")}: {describeAction(language, decision.action)}</p> : null}
      {decision.runsWhen ? <p className="nous-muted" role="status">{t("Runs by itself when this clears: {what}", { what: decision.runsWhen })}</p>
        : open && decision.outcome?.startsWith(NOUS_TEXT_CHANGED_LINE) ? <p className="nous-muted" role="status">{decision.outcome}</p> : open ? (
        <>
          {/* Operator request 2026-10-21: the whole decision and every text it sends, read before Approve. */}
          {remote ? null : <DockButton className="nous-decision-everything" onClick={() => setEverything(true)}>{t("Show everything")}</DockButton>}
          {everything ? null : answers}
          {everything ? <NousDecisionEverything decision={decision} answers={answers} onClose={() => setEverything(false)} /> : null}
        </>
      ) : (
        <p className="nous-muted">{t(decision.status === "APPROVED" ? "Approved" : decision.status === "DECLINED" ? "Declined" : decision.status === "ANSWERED" ? "Answered" : "Cancelled")}
          {decision.answeredAt ? ` ${formatUserTime(decision.answeredAt, { withDate: true })}` : ""}
          {decision.status === "ANSWERED" || (decision.status === "APPROVED" && decision.answer) ? `: ${decision.answer ?? ""}` : ""}{decision.outcome ? ` · ${decision.outcome}` : ""}</p>
      )}
      {decision.status !== "OPEN" && decision.status !== "CANCELLED" ? <NousDecisionFeedback decision={decision} /> : null}
    </article>
  );
}

type NousDecisionFile = Awaited<ReturnType<typeof api.nousDecisionFiles>>["files"][number];

/** Operator 7/12 (two Mail Copilot reviews: the draft sat in a server file): what a copilot decision sends, read on the card itself. */
function NousDecisionDraft({ id }: { id: string }) {
  const language = useUiLanguage();
  const t = (text: string) => uiText(language, text);
  const [files, setFiles] = useState<NousDecisionFile[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    api.nousDecisionFiles(id).then((result) => { if (!cancelled) setFiles(result.files); }).catch(() => { if (!cancelled) setFiles([]); });
    return () => { cancelled = true; };
  }, [id]);
  const shown = files?.filter((file) => file.text) ?? [];
  return shown.length ? (
    <section className="nous-decision-draft" aria-label={t("What it sends")}>
      <h4>{t("What it sends")}</h4>
      {shown.map((file) => <pre key={file.ref}>{file.text}</pre>)}
    </section>
  ) : null;
}

/** "Show everything" (operator request 2026-10-21): the whole body, the whole action, every file it sends, and the answers at the end. */
function NousDecisionEverything({ decision, answers, onClose }: { decision: NousDecision; answers: ReactNode; onClose(): void }) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const ref = useRef<HTMLDialogElement>(null);
  const [files, setFiles] = useState<NousDecisionFile[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const named = decision.refs.files ?? [];
  // A Mail, Freelance or Marketing review sends its own draft: the server reads it with the files (operator 13/11 21:43 BKK).
  const review = decision.action?.type === "COPILOT" && decision.action.item === "REVIEW" && ["MAIL", "FREELANCE", "MARKETING"].includes(decision.action.copilot);
  const namedKey = named.join("\n");
  // A modal like the dock's confirm: above every dock and pane, Escape closes only this.
  useEffect(() => {
    const dialog = ref.current;
    try { if (dialog && !dialog.open) { if (typeof dialog.showModal === "function") dialog.showModal(); else dialog.setAttribute("open", ""); } } catch { dialog?.setAttribute("open", ""); }
    dialog?.querySelector<HTMLElement>("button")?.focus();
  }, []);
  useEffect(() => {
    if (!namedKey && !review) return;
    let cancelled = false;
    api.nousDecisionFiles(decision.id).then((result) => { if (!cancelled) setFiles(result.files); })
      .catch((err: unknown) => { if (!cancelled) setFailed(messageOf(err, "The files could not be read.")); });
    return () => { cancelled = true; };
  }, [decision.id, namedKey, review]);
  return (
    <dialog ref={ref} className="nous-everything" aria-modal="true" aria-label={`Everything about: ${decision.title}`}
      onCancel={(event) => { event.preventDefault(); onClose(); }} onMouseDown={event => { if (pressedBackdrop(event)) onClose(); }}
      onKeyDown={(event) => { if (event.key !== "Escape") return; event.preventDefault(); event.stopPropagation(); onClose(); }}>
      <AgentFileMentions>
      <header className="nous-everything-head">
        <span className={`nous-category is-${decision.category.toLowerCase()}`}>{t(CATEGORY_LABELS[decision.category])}</span>
        <h3>{decision.title}</h3>
        <DockIconButton label={t("Close")} icon={X} onClick={onClose} />
      </header>
      <div className="nous-everything-body">
        {decision.body ? <ChatMarkdown content={withoutAccountFacts(decision.body)} /> : null}
        {decision.recommendation ? <p className="nous-recommendation"><strong>{t("Nous recommends:")}</strong> {decision.recommendation}</p> : null}
        {decision.action ? <section><h4>{t("On approval Space runs")}</h4><p className="nous-everything-action">{describeAction(language, decision.action, Infinity)}</p></section> : null}
        <section aria-label={t("What it sends")}>
          <h4>{t("What it sends")}</h4>
          {(files ? files.length === 0 : named.length === 0 && !review) ? <p className="nous-muted">{t("Nous named no files with the texts this sends. Ask it in the conversation to attach them before you approve.")}</p> : null}
          {failed ? <p className="nous-muted" role="alert">{failed}</p> : (named.length > 0 || review) && files === null ? <DockState kind="loading" title={t("Reading the files")} /> : null}
          {files?.map((file) => (
            <article key={file.ref} className="nous-everything-file" aria-label={file.ref}>
              {file.file ? null : <h5>{file.ref}{file.truncated ? ` · the first ${file.text?.length.toLocaleString()} of ${file.total?.toLocaleString()} characters` : ""}</h5>}
              {file.text === null ? <p className="nous-muted" role="alert">{file.error ?? "The file could not be read."}</p>
                : file.file ? <NousDecisionFileCard fileRef={file.ref} file={file.file} /> : <pre>{file.text}</pre>}
            </article>
          ))}
        </section>
      </div>
      {answers}
      </AgentFileMentions>
    </dialog>
  );
}

/** A plan in the conversation; undefined while it loads, null when the clipboard has no such plan. The same button opens and closes it. */
function NousPlanCard({ plan, open, onToggle }: { plan: ClipboardItem | null | undefined; open: boolean; onToggle(): void }) {
  const language = useUiLanguage();
  const title = plan ? plan.title ?? plan.text.split("\n")[0]!.replace(/^#+\s*/, "").slice(0, 120) : plan === null ? "Plan not found" : "Loading the plan…";
  const next = plan ? [...plan.steps].sort((a, b) => a.order - b.order).find((step) => !planStepSettled(step)) : undefined;
  const shown = plan ? planShownStatus({ status: plan.isCompleted ? "COMPLETED" : plan.executionStatus, progress: plan.progressPercentage, steps: plan.steps, parked: plan.parked }) : null;
  return (
    <article className="nous-plan nous-plan-card" aria-label={`Plan: ${title}`}>
      <div className="nous-plan-head"><strong>{title}</strong>{plan ? <span>{plan.progressPercentage}%</span> : null}</div>
      {plan ? (
        <>
          <div className="nous-progress" role="progressbar" aria-valuenow={plan.progressPercentage} aria-valuemin={0} aria-valuemax={100} aria-label={`${title} progress`}>
            <span style={{ width: `${plan.progressPercentage}%` }} />
          </div>
          {shown?.status === "PARKED" ? (
            <p className="nous-muted"><span className="dock-kit-badge is-warning">{uiText(language, "Parked")}</span>
              {shown.waitsOn ? ` ${uiText(language, "waits on: {what}", { what: shown.waitsOn })}` : ""}{shown.reason ? ` · ${uiText(language, "Why: {reason}", { reason: shown.reason })}` : ""}</p>
          ) : <p className="nous-muted">{shown?.status === "COMPLETED" ? "completed" : statusText(plan.executionStatus)}{next ? ` · next: ${next.order}. ${next.title}` : ""}</p>}
        </>
      ) : null}
      {/* Open, the header's "Back to …" leaves the plan view: a second close button here read as closing the plan itself (operator 23/11). */}
      {open ? null : <DockButton icon={Maximize2} disabled={plan === null} onClick={onToggle}>Open the plan</DockButton>}
    </article>
  );
}

/** The plan fullscreen inside the dock: what it needs from the operator, its steps, its full text and the decisions Nous asked about it. */
function NousPlanView({ plan, decisions, needs, hold, onClose, answerDecision, onDelete }: {
  plan: ClipboardItem | null | undefined; decisions: NousDecision[]; needs: SpaceNotification[] | null; hold: NousPlanHold | null | undefined; onClose(): void; onDelete(id: string): Promise<void>;
  answerDecision(decision: NousDecision): (input: { answer: "APPROVE" | "DECLINE" | "ANSWER"; text?: string; optionId?: NousDecisionOptionId; always?: boolean; scope?: NousRefusalScope }) => Promise<void>;
}) {
  const language = useUiLanguage();
  return (
    <div className="nous-plan-view" role="region" aria-label="Plan">
      <NousPlanCard plan={plan} open onToggle={onClose} />
      {plan ? <PlanNeedsYou plan={plan} hold={hold} needs={needs} decisions={decisions}
        renderDecision={(decision) => <NousDecisionCard inline decision={decision} onAnswer={answerDecision(decision)} />} /> : null}
      {plan?.steps.length ? (
        <ol className="nous-plan-steps" aria-label="Steps">
          {[...plan.steps].sort((a, b) => a.order - b.order).map((step) => (
            <li key={step.id} className={`is-${step.status.toLowerCase()}`}><span>{step.title}</span> <span className="nous-step-status">{statusText(step.status)}</span></li>
          ))}
        </ol>
      ) : null}
      {plan ? <PlanScheduledTasks planId={plan.id} /> : null}
      {plan ? <div className="nous-plan-text"><ChatMarkdown content={plan.text} /></div> : null}
      {/* Its open decisions are under "What it needs from you"; the answered ones stay here. */}
      {decisions.filter((decision) => decision.refs.planId === plan?.id && decision.status !== "OPEN").map((decision) => (
        <NousDecisionCard key={decision.id} inline decision={decision} onAnswer={answerDecision(decision)} />))}
      {plan ? <DockButton icon={Trash2} className="nous-plan-delete" onClick={() => void onDelete(plan.id)}>{uiText(language, "Delete plan")}</DockButton> : null}
    </div>
  );
}

/** The operator tells Nous it could have decided this itself (plan clipboard:L7RgHsveHbcR step 5); it counts in Nous's escalation score. */
function NousDecisionFeedback({ decision }: { decision: NousDecision }) {
  const [could, setCould] = useState(Boolean(decision.couldHaveDecided));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => setCould(Boolean(decision.couldHaveDecided)), [decision.couldHaveDecided]);
  const toggle = async () => {
    setBusy(true);
    setFailed(false);
    try { setCould(Boolean((await api.nousDecisionFeedback(decision.id, !could)).decision.couldHaveDecided)); } catch { setFailed(true); } finally { setBusy(false); }
  };
  return (
    <div className="nous-decision-feedback">
      <DockButton icon={Gavel} aria-pressed={could} disabled={busy} onClick={() => void toggle()}>You could have decided this</DockButton>
      {failed ? <span className="nous-muted" role="alert">Your feedback could not be saved.</span> : null}
    </div>
  );
}

/** What an approved decision runs, in the operator's language; the text it sends stays as written (it goes to the pane as is). */
function describeAction(language: UiLanguage, action: NonNullable<NousDecision["action"]>, textLimit = 160): string {
  const t = (text: string, vars: Record<string, string>) => uiText(language, text, vars);
  if (action.type === "PANE_TEXT") return action.mode === "ANSWER" ? t("answer “{text}” to the pane's prompt", { text: action.text }) : t("send “{text}” to the pane", { text: action.text.slice(0, textLimit) });
  if (action.type === "RELEASE_APPROVE") return t("approve the {product} release at its candidate commit", { product: action.product });
  if (action.type === "SPACE_CONTROL") return t("run in Space Control: {actions}", { actions: action.actions.map((entry) => [entry.kind, entry.operation].filter(Boolean).join(" ")).join(", ") });
  if (action.type === "VAULT_BROKER_REINSTALL") return t("rebuild the Vault broker from stable's code and restart it, as root", {});
  if (action.type === "ROOT_COMMAND") return t(action.host ? "run as root on {host}: {command}" : "run as root on this server: {command}", { host: action.host ?? "", command: nousRootCommandText(action).slice(0, textLimit) });
  if (action.type === "PUBLIC_SITE") return t("publish the staged site on its public address", {});
  if (action.type === "MAIL_SEND") return t("send this mail from {account} to {to}: “{subject}” {text}", { account: action.mail.account, to: action.mail.to.join(", "), subject: action.mail.subject, text: action.mail.text });
  return t("{decision} the {copilot} copilot's {item}", { decision: action.decision, copilot: action.copilot.toLowerCase(), item: action.item.toLowerCase() });
}

function NousOverviewView({ overview, active, openPlan, onOpenLoad, onOpenAgents }: {
  overview: NousOverview | null; active: boolean; openPlan(id: string): void; onOpenLoad?(): void; onOpenAgents?(preset: AgentsDashboardPreset): void;
}) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const [liveStats, setLiveStats] = useNousUiState("overview.liveStats", true, isFlag);
  if (!overview) return <DockState kind="loading" title={t("Loading the overview")} />;
  return (
    <div className="nous-overview">
      <details className="nous-live-collapsible" open={liveStats} onToggle={(event) => setLiveStats(event.currentTarget.open)}>
        <summary>{t("Live stats")}</summary>
        <NousLiveStats overview={overview} active={active} onOpenLoad={onOpenLoad} onOpenAgents={onOpenAgents} />
      </details>
      <section aria-label={t("Needs your hands")}>
        <h3>{t("Needs your hands")}</h3>
        {overview.needsHands.length === 0 ? <p className="nous-muted">{t("Nothing: no sign-in, CAPTCHA or handoff waits for you.")}</p> : (
          <ul className="nous-needs-hands">{overview.needsHands.map((item) => <li key={item.id}>{item.title}{item.room ? ` · ${item.room}` : ""}</li>)}</ul>
        )}
      </section>
      <section aria-label={t("Open plans")}>
        <h3>{t("Open plans")}</h3>
        {overview.plans.length === 0 ? <p className="nous-muted">{t("No open plans.")}</p> : null}
        <div className="nous-plan-cards">{overview.plans.map((plan) => <NousPlanButton key={plan.id} plan={plan} openPlan={openPlan} />)}</div>
      </section>
      <section aria-label={t("Plan map")}>
        <h3>{t("Plan map")}</h3>
        {overview.planMap ? <ChatMarkdown content={overview.planMap} /> : <p className="nous-muted">{t("Nous writes here which plans depend on or collide with which.")}</p>}
      </section>
    </div>
  );
}

/** A failed turn reads as one line ("The turn failed"); the provider detail after the first ": " opens on click (operator 8/12, nous_msg:4ef125f0). */
export function ProblemText({ text }: { text: string }) {
  const cut = text.indexOf(": ");
  if (cut <= 0 || cut > 80) return <p>{text}</p>;
  return <details className="nous-problem"><summary>{text.slice(0, cut)}</summary><p>{text.slice(cut + 2)}</p></details>;
}
