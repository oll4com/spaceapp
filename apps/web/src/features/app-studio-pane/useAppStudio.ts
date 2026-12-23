import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AgentRuntimeRegistry, AppStudioEvent, AppStudioPaneMetadata, AppStudioPreview, AppStudioRunStatus, CopilotRunStart, Pane } from "@space/contracts";
import { api } from "../../api.js";
import { usePanePolling } from "../../use-pane-polling.js";
import { useKeptAnswer } from "../copilot-kit/kept-answers.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";
import { subscribeAppStudioLiveEvents } from "./live-events.js";

export interface AppStudioRun { status: AppStudioRunStatus; paused: boolean; openQuestions: number; pendingBriefs: number;
  started?: CopilotRunStart | null; kickoffSentAt?: string | null; last24h?: { briefs: number; done: number; failed: number } }
export interface AppStudioData {
  settings: AppStudioPaneMetadata | null;
  run: AppStudioRun | null;
  previews: AppStudioPreview[];
  events: AppStudioEvent[];
  runtimes: AgentRuntimeRegistry | null;
  error: string | null;
  refresh(): Promise<void>;
  setSettings(settings: AppStudioPaneMetadata): void;
}

const LIVE_REFRESH_DEBOUNCE_MS = 400;

/** The pane's settings, run, latest previews and feed, refreshed while the pane is visible and on live events. */
export function useAppStudioData(pane: Pane, enabled: boolean): AppStudioData {
  const [settings, setSettings] = useState<AppStudioPaneMetadata | null>(null);
  const [run, setRun] = useState<AppStudioRun | null>(null);
  const [previews, setPreviews] = useState<AppStudioPreview[]>([]);
  const [events, setEvents] = useState<AppStudioEvent[]>([]);
  const [runtimes, setRuntimes] = useState<AgentRuntimeRegistry | null>(() => api.cliRuntimesSnapshot());
  const [error, setError] = useState<string | null>(null);
  const language = useUiLanguage();
  const languageRef = useRef(language);
  languageRef.current = language; // read at error time, so a language change never refetches
  const inFlight = useRef<Promise<void> | null>(null);
  const lastJson = useRef("");

  // The settings are not shown from the kept copy: an edit would save old ones back.
  const show = useCallback(({ run, previews, events }: Pick<AppStudioData, "run" | "previews" | "events">) => { setRun(run); setPreviews(previews); setEvents(events); }, []);
  const { keep } = useKeptAnswer(`app-studio:${pane.id}`, enabled, show);

  const refresh = useCallback(async () => {
    if (inFlight.current) return inFlight.current;
    inFlight.current = (async () => {
      try {
        const state = await api.appStudioState(pane.id);
        // The poll and every live event refetch everything; an unchanged answer keeps the old objects, so the pane does not redraw.
        const json = JSON.stringify(state);
        if (json !== lastJson.current) {
          lastJson.current = json;
          setSettings(state.metadata);
          setRun(state.run);
          setPreviews(state.previews);
          setEvents(state.events);
          keep({ run: state.run, previews: state.previews, events: state.events });
        }
        setError(null);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : uiText(languageRef.current, "App Studio could not be loaded."));
      } finally {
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

  // Live activity: one debounced refresh per burst of events for this pane (a preview uploads several captures at once).
  useEffect(() => {
    if (!enabled) return;
    let timer: number | undefined;
    const unsubscribe = subscribeAppStudioLiveEvents(pane.id, () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void refresh(), LIVE_REFRESH_DEBOUNCE_MS);
    });
    return () => { unsubscribe(); window.clearTimeout(timer); };
  }, [enabled, pane.id, refresh]);

  usePanePolling(() => refresh(), 20_000, enabled, true, pane.id);

  // Local edits bypass the poll, so the next answer must apply even if it equals the previous one.
  const setLocalSettings = useCallback((next: AppStudioPaneMetadata) => { lastJson.current = ""; setSettings(next); }, []);
  return useMemo(() => ({ settings, run, previews, events, runtimes, error, refresh, setSettings: setLocalSettings }), [settings, run, previews, events, runtimes, error, refresh, setLocalSettings]);
}
