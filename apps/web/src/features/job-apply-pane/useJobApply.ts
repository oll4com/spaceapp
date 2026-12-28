import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { jobApplicationQueueHolds, type AgentRuntimeRegistry, type BrowserHandoffRequest, type JobApplication, type JobApplyEvent, type JobApplyPaneMetadata, type JobApplyProfile, type JobApplyRunView, type JobApplyStats, type Pane, type PaneBrowserSession } from "@space/contracts";
import { api } from "../../api.js";
import { usePanePolling } from "../../use-pane-polling.js";
import { useKeptAnswer } from "../copilot-kit/kept-answers.js";
import { withRefreshTimeout } from "../copilot-kit/refresh-timeout.js";
import { subscribeJobApplyLiveEvents } from "./live-events.js";

export interface JobApplyData {
  profile: JobApplyProfile | null;
  applications: JobApplication[];
  settings: JobApplyPaneMetadata | null;
  handoff: BrowserHandoffRequest | null;
  browser: PaneBrowserSession | null;
  runtimes: AgentRuntimeRegistry | null;
  run: JobApplyRunView | null;
  /** Totals since the first day and the per-day history; null until loaded or when the request failed. */
  stats: JobApplyStats | null;
  events: JobApplyEvent[];
  loading: boolean;
  error: string | null;
  refresh(): Promise<void>;
  setProfile(profile: JobApplyProfile): void;
  setSettings(settings: JobApplyPaneMetadata): void;
  setApplications(update: (current: JobApplication[]) => JobApplication[]): void;
  setRun(run: JobApplyRunView): void;
}

/** `queued` counts what Start can take now; `deferred` waits for an employer limit until `nextFreeAt` (the server's rule). */
export interface JobApplyTodayCounts { applied: number; verified: number; failed: number; needsUser: number; queued: number; deferred: number; nextFreeAt: string | null }

function startOfTodayIso(): string {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return now.toISOString();
}

/** `paneQueue` is the server's queue for this pane (its own postings and unassigned ones); without it every queued posting counts. */
export function todayCounts(applications: JobApplication[], paneQueue?: JobApplication[]): JobApplyTodayCounts {
  const since = startOfTodayIso();
  const queue = paneQueue ?? applications.filter((application) => application.status === "QUEUED");
  const { eligible, holds } = jobApplicationQueueHolds(queue);
  const counts = { applied: 0, verified: 0, failed: 0, needsUser: 0, queued: eligible.length, deferred: queue.length - eligible.length, nextFreeAt: [...holds.values()].sort()[0] ?? null };
  for (const application of applications) {
    const stamp = application.appliedAt ?? application.updatedAt;
    if (application.status === "NEEDS_USER") counts.needsUser += 1;
    if (stamp < since) continue;
    if (application.status === "SUBMITTED" || application.status === "VERIFIED") counts.applied += 1;
    if (application.status === "VERIFIED") counts.verified += 1;
    if (application.status === "FAILED") counts.failed += 1;
  }
  return counts;
}

/**
 * The posting a handoff is about: the one its reason names (company, then role). Several agents can work at once,
 * so the run's current posting or any posting in progress is shown only when the reason names its company.
 */
export function handoffPostingFor(reason: string, applications: JobApplication[], current?: JobApplication | null): JobApplication | null {
  const text = reason.toLowerCase();
  const named = [...(current ? [current] : []), ...applications].filter((application) => {
    const company = application.company.trim().toLowerCase();
    return company.length >= 2 && text.includes(company);
  });
  return named.find((application) => text.includes(application.role.trim().toLowerCase()))
    ?? named.find((application) => application.status === "FILLING" || application.status === "NEEDS_USER")
    ?? named[0] ?? null;
}

/** Closed jobs of the run over everything it will touch; null while idle. */
export function runProgress(view: JobApplyRunView | null): { done: number; total: number } | null {
  if (!view?.run || (view.status !== "RUNNING" && view.status !== "PAUSED")) return null;
  const counters = view.run.counters;
  const done = counters.submitted + counters.failed + counters.needsUser + (counters.skipped ?? 0);
  return { done, total: done + view.queue.length + (view.current ? 1 : 0) };
}

/** State updater that keeps the current object when the poll answers the same JSON, so an unchanged 8 s poll renders nothing. */
function same<T>(next: T): (current: T) => T {
  return (current) => JSON.stringify(current) === JSON.stringify(next) ? current : next;
}

/** The browser pane starts its own session on mount; the copilot restarts it only once it has stopped. */
const BROWSER_RESTART_DELAY_MS = 6_000;
const LIVE_REFRESH_DEBOUNCE_MS = 400;

interface Tracker { rows: JobApplication[]; version?: string }

/** The tracker now, the same object while nothing changed. Only what was written since is sent: every application is ~870 KB. */
async function readTracker(held: Tracker): Promise<Tracker> {
  const { applications: written, version, total } = await api.jobApplications(undefined, held.version, held.version && held.rows[0]?.updatedAt);
  if (!written) return held;
  if (total === undefined) return { rows: written, version };
  const ids = new Set(written.map((row) => row.id));
  // Newest first, as the server sorts: every held row as new as the oldest written one is in `written` too.
  const rows = [...written, ...held.rows.filter((row) => !ids.has(row.id))];
  // Another count: one was removed from the queue, so every application is read again.
  return rows.length === total ? { rows, version } : readTracker({ rows: [] });
}

/** Profile, tracker, pane settings, browser session, handoff, CLI runtimes, run state and activity, refreshed while the pane is visible and on live events. */
export function useJobApplyData(pane: Pane, enabled: boolean): JobApplyData {
  const [profile, setProfile] = useState<JobApplyProfile | null>(null);
  const [applications, setApplicationsState] = useState<JobApplication[]>([]);
  const [settings, setSettings] = useState<JobApplyPaneMetadata | null>(null);
  const [handoff, setHandoff] = useState<BrowserHandoffRequest | null>(null);
  const [browser, setBrowser] = useState<PaneBrowserSession | null>(null);
  const [runtimes, setRuntimes] = useState<AgentRuntimeRegistry | null>(() => api.cliRuntimesSnapshot());
  const [run, setRun] = useState<JobApplyRunView | null>(null);
  const [events, setEvents] = useState<JobApplyEvent[]>([]);
  const [stats, setStats] = useState<JobApplyStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const mountedAt = useRef(Date.now());
  const browserStartRef = useRef<Promise<unknown> | null>(null);
  const inFlight = useRef<Promise<void> | null>(null);
  const tracker = useRef<Tracker>({ rows: [] });

  const ensureBrowser = useCallback(async (session: PaneBrowserSession | null) => {
    const stopped = !session || session.status === "CLOSED" || session.status === "ERROR";
    if (!stopped || browserStartRef.current || Date.now() - mountedAt.current < BROWSER_RESTART_DELAY_MS) return;
    browserStartRef.current = api.startBrowserSession(pane.id, { targetUrl: "about:blank" })
      .then((response) => setBrowser(response.session))
      .catch(() => undefined)
      .finally(() => { browserStartRef.current = null; });
    await browserStartRef.current;
  }, [pane.id]);

  // Not shown from the kept copy: the settings (an edit would save old ones back), the browser, a handoff and what waits for the operator
  // (it may be over). The tracker is kept apart, so its thousands of rows are written only when it changes.
  const show = useCallback(({ profile, run, events, stats }: Pick<JobApplyData, "profile" | "run" | "events" | "stats">) => { setProfile(profile); setRun(run && { ...run, pending: [] }); setEvents(events); setStats(stats); }, []);
  const { keep } = useKeptAnswer(`job:${pane.id}`, enabled, show);
  const { keep: keepTracker } = useKeptAnswer(`job-tracker:${pane.id}`, enabled, setApplicationsState);

  const refresh = useCallback(async () => {
    if (inFlight.current) return inFlight.current;
    inFlight.current = (async () => {
      try {
        const [profileResponse, trackerNow, settingsResponse, handoffResponse, browserResponse, runResponse, eventsResponse, statsResponse] = await withRefreshTimeout(Promise.all([
          api.jobApplyProfile(),
          readTracker(tracker.current),
          api.jobApplySettings(pane.id),
          api.browserHandoff(pane.id).catch(() => null),
          api.browserSession(pane.id, false).catch(() => null),
          api.jobApplyRun(pane.id).catch(() => null),
          api.jobApplyEvents({ paneId: pane.id, limit: 150 }).catch(() => null),
          api.jobApplyStats(Intl.DateTimeFormat().resolvedOptions().timeZone).catch(() => null)
        ]), "Job Copilot");
        setProfile(same<JobApplyProfile | null>(profileResponse.profile));
        if (trackerNow !== tracker.current) { setApplicationsState(trackerNow.rows); keepTracker(trackerNow.rows); }
        tracker.current = trackerNow;
        setSettings(same<JobApplyPaneMetadata | null>(settingsResponse.metadata));
        setHandoff(same(handoffResponse?.handoff ?? null));
        setBrowser(same(browserResponse?.session ?? null));
        if (runResponse) setRun(same<JobApplyRunView | null>(runResponse));
        if (eventsResponse) setEvents(same(eventsResponse.events));
        if (statsResponse) setStats(same<JobApplyStats | null>(statsResponse.stats));
        if (runResponse && eventsResponse && statsResponse) keep({ profile: profileResponse.profile, run: runResponse, events: eventsResponse.events, stats: statsResponse.stats });
        setError(null);
        void ensureBrowser(browserResponse?.session ?? null);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Job Copilot data could not be loaded.");
      } finally {
        setLoading(false);
        inFlight.current = null;
      }
    })();
    return inFlight.current;
  }, [ensureBrowser, keep, keepTracker, pane.id]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    api.cliRuntimes({ allowStale: true }).then((registry) => { if (!cancelled) setRuntimes(registry); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [enabled]);

  // Live activity: one debounced refresh per burst of events for this pane.
  useEffect(() => {
    if (!enabled) return;
    let timer: number | undefined;
    const unsubscribe = subscribeJobApplyLiveEvents(pane.id, () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void refresh(), LIVE_REFRESH_DEBOUNCE_MS);
    });
    return () => { unsubscribe(); window.clearTimeout(timer); };
  }, [enabled, pane.id, refresh]);

  usePanePolling(() => refresh(), 8_000, enabled, true, pane.id);

  const setApplications = useCallback((update: (current: JobApplication[]) => JobApplication[]) => setApplicationsState(update), []);

  return useMemo(() => ({ profile, applications, settings, handoff, browser, runtimes, run, stats, events, loading, error, refresh, setProfile, setSettings, setApplications, setRun }),
    [profile, applications, settings, handoff, browser, runtimes, run, stats, events, loading, error, refresh, setApplications]);
}
