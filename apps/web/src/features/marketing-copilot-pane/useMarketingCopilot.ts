import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AgentRuntimeRegistry, BrowserHandoffRequest, MarketingCampaign, MarketingCopilotPaneMetadata, MarketingEvent, MarketingPost, MarketingRunView, Pane } from "@space/contracts";
import { api } from "../../api.js";
import { usePanePolling } from "../../use-pane-polling.js";
import { useKeptAnswer } from "../copilot-kit/kept-answers.js";
import { withRefreshTimeout } from "../copilot-kit/refresh-timeout.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";
import { subscribeMarketingCopilotLiveEvents } from "./live-events.js";

export interface MarketingCopilotData {
  settings: MarketingCopilotPaneMetadata | null;
  runtimes: AgentRuntimeRegistry | null;
  run: MarketingRunView | null;
  events: MarketingEvent[];
  posts: MarketingPost[];
  campaigns: MarketingCampaign[];
  /** The agent waits for the operator in the pane browser (login, two-step code, CAPTCHA). */
  handoff: BrowserHandoffRequest | null;
  loading: boolean;
  error: string | null;
  refresh(): Promise<void>;
  setSettings(settings: MarketingCopilotPaneMetadata): void;
  setRun(run: MarketingRunView): void;
}

const LIVE_REFRESH_DEBOUNCE_MS = 400;

/** Pane settings, run, activity, posts, campaigns and CLI runtimes, refreshed while the pane is visible and on live events. */
export function useMarketingCopilotData(pane: Pane, enabled: boolean): MarketingCopilotData {
  const [settings, setSettings] = useState<MarketingCopilotPaneMetadata | null>(null);
  const [runtimes, setRuntimes] = useState<AgentRuntimeRegistry | null>(() => api.cliRuntimesSnapshot());
  const [run, setRun] = useState<MarketingRunView | null>(null);
  const [events, setEvents] = useState<MarketingEvent[]>([]);
  const [posts, setPosts] = useState<MarketingPost[]>([]);
  const [campaigns, setCampaigns] = useState<MarketingCampaign[]>([]);
  const [handoff, setHandoff] = useState<BrowserHandoffRequest | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef<Promise<void> | null>(null);
  const lastJson = useRef("");
  // A ref, so a language change never rebuilds `refresh` (and restarts the polling that depends on it).
  const language = useUiLanguage();
  const languageRef = useRef(language);
  languageRef.current = language;

  // Not shown from the kept copy: the settings (an edit would save old ones back), a handoff and what waits for the operator (it may be over).
  const show = useCallback(({ run, events, posts, campaigns }: Pick<MarketingCopilotData, "run" | "events" | "posts" | "campaigns">) => { setRun(run && { ...run, pending: [] }); setEvents(events); setPosts(posts); setCampaigns(campaigns); }, []);
  const { keep } = useKeptAnswer(`marketing:${pane.id}`, enabled, show);

  const refresh = useCallback(async () => {
    if (inFlight.current) return inFlight.current;
    inFlight.current = (async () => {
      try {
        const [settingsResponse, runResponse, eventsResponse, postsResponse, campaignsResponse, handoffResponse] = await withRefreshTimeout(Promise.all([
          api.marketingCopilotSettings(pane.id),
          api.marketingCopilotRun(pane.id).catch(() => null),
          api.marketingEvents(pane.id).catch(() => null),
          api.marketingPosts().catch(() => null),
          api.marketingCampaigns().catch(() => null),
          api.browserHandoff(pane.id).catch(() => null)
        ]), "Marketing Copilot");
        // The poll and every live event refetch everything; an unchanged answer keeps the old objects, so the pane does not redraw.
        const json = JSON.stringify([settingsResponse, runResponse, eventsResponse, postsResponse, campaignsResponse, handoffResponse]);
        if (json !== lastJson.current) {
          lastJson.current = json;
          setSettings(settingsResponse.metadata);
          if (runResponse) setRun(runResponse);
          if (eventsResponse) setEvents(eventsResponse.events);
          if (postsResponse) setPosts(postsResponse.posts);
          if (campaignsResponse) setCampaigns(campaignsResponse.campaigns);
          setHandoff(handoffResponse?.handoff ?? null);
          if (runResponse && eventsResponse && postsResponse && campaignsResponse) keep({ run: runResponse, events: eventsResponse.events, posts: postsResponse.posts, campaigns: campaignsResponse.campaigns });
        }
        setError(null);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : uiText(languageRef.current, "Marketing Copilot data could not be loaded."));
      } finally {
        setLoading(false);
        inFlight.current = null;
      }
    })();
    return inFlight.current;
  }, [keep, pane.id]);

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
    const unsubscribe = subscribeMarketingCopilotLiveEvents(pane.id, () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void refresh(), LIVE_REFRESH_DEBOUNCE_MS);
    });
    return () => { unsubscribe(); window.clearTimeout(timer); };
  }, [enabled, pane.id, refresh]);

  usePanePolling(() => refresh(), 30_000, enabled, true, pane.id);

  // Local edits bypass the poll, so the next answer must apply even if it equals the previous one.
  const setLocalSettings = useCallback((next: MarketingCopilotPaneMetadata) => { lastJson.current = ""; setSettings(next); }, []);
  const setLocalRun = useCallback((next: MarketingRunView) => { lastJson.current = ""; setRun(next); }, []);
  return useMemo(() => ({ settings, runtimes, run, events, posts, campaigns, handoff, loading, error, refresh, setSettings: setLocalSettings, setRun: setLocalRun }),
    [settings, runtimes, run, events, posts, campaigns, handoff, loading, error, refresh, setLocalSettings, setLocalRun]);
}
