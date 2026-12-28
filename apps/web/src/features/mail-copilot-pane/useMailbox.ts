import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MailAccountSummary, MailLabel, MailThread, MailThreadSummary, MailThreadsPage } from "@space/contracts";
import { api } from "../../api.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";
import { keepAnswer, keptAnswer } from "../copilot-kit/kept-answers.js";
import { subscribeMailCopilotLiveEvents } from "./live-events.js";

export interface MailboxSelection { account: "all" | string; labelId: string; query: string }

export interface MailboxState {
  accounts: MailAccountSummary[];
  labels: MailLabel[];
  threads: MailThreadSummary[];
  nextPageToken: string | null;
  errors: MailThreadsPage["errors"];
  thread: MailThread | null;
  selectedThreadId: string | null;
  loading: boolean;
  loadingMore: boolean;
  loadingThread: boolean;
  error: string | null;
  selection: MailboxSelection;
  setSelection(update: Partial<MailboxSelection>): void;
  refresh(): Promise<void>;
  loadMore(): Promise<void>;
  openThread(thread: Pick<MailThreadSummary, "account" | "threadId"> | null, images?: boolean): Promise<MailThread | null>;
  /** Opens one conversation and narrows the list to it, as a search for its Message-ID. */
  showOnlyThread(thread: Pick<MailThreadSummary, "account" | "threadId">): Promise<void>;
  /** Replaces one thread row after an action (read, star, …) without a reload. */
  patchThread(threadId: string, update: Partial<MailThreadSummary>): void;
  /** Drops a conversation from the list; `keepOpen` leaves it open in the reader (a move shows where it went). */
  removeThread(threadId: string, keepOpen?: boolean, leftInbox?: boolean): void;
}

const LIVE_REFRESH_DEBOUNCE_MS = 600;
const VIEW_DEBOUNCE_MS = 500;

/** Accounts, labels, the thread list (paged) and the open thread of a Mail Copilot pane, refreshed on live events. */
export function useMailbox(paneId: string, enabled: boolean, initial: Partial<MailboxSelection> = {}): MailboxState {
  const [selection, setSelectionState] = useState<MailboxSelection>({ account: initial.account ?? "all", labelId: initial.labelId ?? "INBOX", query: initial.query ?? "" });
  const [accounts, setAccounts] = useState<MailAccountSummary[]>([]);
  const [labels, setLabels] = useState<MailLabel[]>([]);
  const [threads, setThreads] = useState<MailThreadSummary[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [errors, setErrors] = useState<MailThreadsPage["errors"]>([]);
  const [thread, setThread] = useState<MailThread | null>(null);
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadingThread, setLoadingThread] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const language = useUiLanguage();
  const languageRef = useRef(language);
  languageRef.current = language; // read at error time, so a language change never refetches
  const generation = useRef(0);
  const shownKey = useRef("");
  const selectionRef = useRef(selection);
  selectionRef.current = selection;

  const refresh = useCallback(async () => {
    if (!enabled) return;
    const current = ++generation.current;
    const { account, labelId, query } = selectionRef.current;
    setLoading(true);
    const show = (kept: Pick<MailboxState, "accounts" | "labels" | "threads">) => { shownKey.current = query ? "" : key; setAccounts(kept.accounts); setLabels(kept.labels); setThreads(kept.threads); };
    // The list this pane last read for the label shows at once; its "Load more" waits for the read (an old page token would skip mail).
    const key = `mailbox:${paneId}:${account}:${labelId}`;
    let answered = false;
    if (!query && shownKey.current !== key) void keptAnswer<Parameters<typeof show>[0]>(key).then((kept) => {
      if (!kept || answered || current !== generation.current) return;
      show(kept);
      setNextPageToken(null);
    });
    try {
      const [accountsResponse, labelsResponse, page] = await Promise.all([
        api.mailAccounts(paneId),
        api.mailLabels(paneId, account),
        api.mailThreads(paneId, { account, labelId, q: query || undefined })
      ]);
      if (current !== generation.current) return;
      answered = true;
      const read = { accounts: accountsResponse.accounts, labels: labelsResponse.labels, threads: page.threads };
      show(read);
      if (!query) void keepAnswer(key, read);
      setNextPageToken(page.nextPageToken);
      setErrors(page.errors);
      setError(null);
    } catch (caught) {
      if (current !== generation.current) return;
      setError(caught instanceof Error ? caught.message : uiText(languageRef.current, "The mailbox could not be loaded."));
    } finally {
      if (current === generation.current) setLoading(false);
    }
  }, [enabled, paneId]);

  const loadMore = useCallback(async () => {
    const token = nextPageToken;
    if (!token || loadingMore) return;
    const { account, labelId, query } = selectionRef.current;
    setLoadingMore(true);
    try {
      const page = await api.mailThreads(paneId, { account, labelId, q: query || undefined, pageToken: token });
      setThreads((current) => [...current, ...page.threads.filter((entry) => !current.some((row) => row.threadId === entry.threadId && row.account === entry.account))]);
      setNextPageToken(page.nextPageToken);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : uiText(languageRef.current, "More mail could not be loaded."));
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, nextPageToken, paneId]);

  // The inbox badge and account counts follow read, unread, archive and trash at once, not only on the next reload.
  const threadsRef = useRef(threads);
  const accountsRef = useRef(accounts);
  accountsRef.current = accounts;
  threadsRef.current = threads; // read at action time, so patch/remove stay stable callbacks
  // User labels are keyed by name in the label list; read state moves them too, archive and trash only the inbox.
  const countUnread = useCallback((row: MailThreadSummary | undefined, delta: number, withUserLabels: boolean, left = 0) => {
    if (!row) return;
    const inInbox = row.labelIds.includes("INBOX");
    const counted = new Set([...(inInbox ? ["INBOX"] : []), ...(withUserLabels ? (row.labels ?? []).map((label) => label.name) : [])]);
    setLabels((current) => current.map((label) => counted.has(label.id) && label.unread !== null ? { ...label, unread: Math.max(0, label.unread + delta), ...(label.total === undefined ? {} : { total: Math.max(0, label.total - left) }) } : label));
    if (inInbox) setAccounts((current) => current.map((account) => account.email === row.account && account.unread !== null ? { ...account, unread: Math.max(0, account.unread + delta), ...(account.total === undefined ? {} : { total: Math.max(0, account.total - left) }) } : account));
  }, []);
  const patchThread = useCallback((threadId: string, update: Partial<MailThreadSummary>) => {
    const row = threadsRef.current.find((entry) => entry.threadId === threadId);
    if (row && update.unread !== undefined && update.unread !== row.unread) countUnread(row, update.unread ? 1 : -1, true);
    setThreads((current) => current.map((entry) => entry.threadId === threadId ? { ...entry, ...update } : entry));
  }, [countUnread]);
  const removeThread = useCallback((threadId: string, keepOpen = false, leftInbox = true) => {
    const row = threadsRef.current.find((entry) => entry.threadId === threadId);
    if (leftInbox) countUnread(row, row?.unread ? -1 : 0, false, 1);
    setThreads((current) => current.filter((entry) => entry.threadId !== threadId));
    if (keepOpen) return;
    setSelectedThreadId((current) => current === threadId ? null : current);
    setThread((current) => current?.threadId === threadId ? null : current);
  }, [countUnread]);

  const openThread = useCallback(async (target: Pick<MailThreadSummary, "account" | "threadId"> | null, images = false) => {
    if (!target) { setThread(null); setSelectedThreadId(null); return null; }
    setSelectedThreadId(target.threadId);
    setLoadingThread(true);
    try {
      const response = await api.mailThread(paneId, target.account, target.threadId, images);
      // Every way in (the list, Activity's Open conversation, notification links) marks it read, like any mail client;
      // 17/12: only the list did, 4 reads in 4 days. A Gmail account needs full access, an IMAP mailbox allows read state.
      const account = accountsRef.current.find((entry) => entry.email === target.account);
      const writable = !account || account.access === "full" || account.imap === true;
      const unread = Boolean(threadsRef.current.find((row) => row.threadId === target.threadId)?.unread) || response.thread.messages.some((message) => message.unread);
      setThread(unread && writable ? { ...response.thread, messages: response.thread.messages.map((message) => ({ ...message, unread: false })) } : response.thread);
      setError(null);
      if (unread && writable) {
        patchThread(target.threadId, { unread: false });
        void api.modifyMailThread(paneId, target.threadId, { account: target.account, action: "read" }).catch((caught: unknown) => {
          const message = caught instanceof Error ? caught.message : String(caught);
          console.warn("[mail-pane] mark read failed", { account: target.account, threadId: target.threadId, message });
          patchThread(target.threadId, { unread: true });
          setError(uiText(languageRef.current, "The conversation could not be marked read: {message}", { message }));
        });
      }
      return response.thread;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : uiText(languageRef.current, "The conversation could not be loaded."));
      return null;
    } finally {
      setLoadingThread(false);
    }
  }, [paneId, patchThread]);

  // A Gmail search, so the search box shows the filter and clearing it lifts it; the open conversation stays.
  const showOnlyThread = useCallback(async (target: Pick<MailThreadSummary, "account" | "threadId">) => {
    const loaded = await openThread(target);
    if (!loaded) return;
    const messageId = loaded.messages.find((message) => message.rfcMessageId)?.rfcMessageId?.replace(/^<|>$/g, "");
    setSelectionState({ account: target.account, labelId: "ALL", query: messageId ? `rfc822msgid:${messageId}` : "" });
  }, [openThread]);

  const setSelection = useCallback((update: Partial<MailboxSelection>) => {
    setSelectionState((current) => ({ ...current, ...update }));
    setThread(null);
    setSelectedThreadId(null);
  }, []);

  // A changed selection reloads the list; the server learns what the operator looks at (debounced).
  useEffect(() => { void refresh(); }, [refresh, selection.account, selection.labelId, selection.query]);
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setTimeout(() => {
      void api.updateMailCopilotView(paneId, { account: selection.account, labelId: selection.labelId, threadId: selectedThreadId, messageId: null, query: selection.query || null }).catch(() => undefined);
    }, VIEW_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [enabled, paneId, selectedThreadId, selection.account, selection.labelId, selection.query]);

  useEffect(() => {
    if (!enabled) return;
    let timer: number | undefined;
    // One live refresh at a time: Gmail takes 1-3 s, so overlapping ones only slowed each other (lag report 24/12). Events meanwhile get one more.
    let running = false, again = false, stopped = false;
    const live = async () => {
      if (running) { again = true; return; }
      running = true;
      await refresh();
      running = false;
      if (again && !stopped) { again = false; schedule(); }
    };
    const schedule = () => { window.clearTimeout(timer); timer = window.setTimeout(() => void live(), LIVE_REFRESH_DEBOUNCE_MS); };
    const unsubscribe = subscribeMailCopilotLiveEvents(paneId, schedule);
    return () => { unsubscribe(); stopped = true; window.clearTimeout(timer); };
  }, [enabled, paneId, refresh]);


  return useMemo(() => ({ accounts, labels, threads, nextPageToken, errors, thread, selectedThreadId, loading, loadingMore, loadingThread, error, selection,
    setSelection, refresh, loadMore, openThread, showOnlyThread, patchThread, removeThread }),
    [accounts, labels, threads, nextPageToken, errors, thread, selectedThreadId, loading, loadingMore, loadingThread, error, selection, setSelection, refresh, loadMore, openThread, showOnlyThread, patchThread, removeThread]);
}
