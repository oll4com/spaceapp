import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AgentRuntimeRegistry, EngineerCopilotPaneMetadata, Pane } from "@space/contracts";
import { api } from "../../api.js";
import { usePanePolling } from "../../use-pane-polling.js";
import { useKeptAnswer } from "../copilot-kit/kept-answers.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";
import type { EngineerCopilotState } from "./types.js";

export interface EngineerCopilotData {
  state: EngineerCopilotState | null;
  /** False while `state` is only the kept copy of the last visit: settings and Start/Stop wait. */
  live: boolean;
  runtimes: AgentRuntimeRegistry | null;
  error: string | null;
  refresh(): Promise<void>;
  /** Reads one more page of the Activity feed or of finished projects, then keeps it on every refresh. */
  showMore(kind: "eventPages" | "finishedPages"): void;
  setMetadata(metadata: EngineerCopilotPaneMetadata): void;
}

// shortcut: polls the state route every 15 s while visible (no ENGINEER_COPILOT_UPDATED event yet); add the event when workers' reports should show at once.
const POLL_MS = 15_000;

/** The lead pane's settings, projects and events, refreshed while the pane is visible. */
export function useEngineerCopilotData(pane: Pane, enabled: boolean): EngineerCopilotData {
  const [state, setState] = useState<EngineerCopilotState | null>(null);
  const [runtimes, setRuntimes] = useState<AgentRuntimeRegistry | null>(() => api.cliRuntimesSnapshot());
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef<Promise<void> | null>(null);
  const pages = useRef({ eventPages: 1, finishedPages: 1 });
  const lastJson = useRef("");
  const language = useUiLanguage();
  const languageRef = useRef(language);
  languageRef.current = language;

  const { live, keep } = useKeptAnswer<EngineerCopilotState>(`engineer:${pane.id}`, enabled, setState);

  const refresh = useCallback(async () => {
    if (inFlight.current) return inFlight.current;
    inFlight.current = (async () => {
      try {
        const next = await api.engineerCopilotState(pane.id, pages.current);
        // An unchanged answer keeps the state object, so a 15 s poll with nothing new renders nothing.
        const json = JSON.stringify(next);
        if (json !== lastJson.current) { lastJson.current = json; setState(next); keep(next); }
        setError(null);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : uiText(languageRef.current, "The Engineer Copilot could not be loaded."));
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

  usePanePolling(() => refresh(), POLL_MS, enabled, true, pane.id);

  const showMore = useCallback((kind: "eventPages" | "finishedPages") => {
    pages.current = { ...pages.current, [kind]: pages.current[kind] + 1 };
    void Promise.resolve(inFlight.current).then(refresh);
  }, [refresh]);
  const setMetadata = useCallback((metadata: EngineerCopilotPaneMetadata) => setState((current) => current ? { ...current, metadata } : current), []);
  return useMemo(() => ({ state, live, runtimes, error, refresh, showMore, setMetadata }), [state, live, runtimes, error, refresh, showMore, setMetadata]);
}
