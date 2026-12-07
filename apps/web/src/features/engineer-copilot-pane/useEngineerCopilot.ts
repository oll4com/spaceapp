import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AgentRuntimeRegistry, EngineerCopilotPaneMetadata, Pane } from "@space/contracts";
import { api } from "../../api.js";
import { usePanePolling } from "../../use-pane-polling.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";
import type { EngineerCopilotState } from "./types.js";

export interface EngineerCopilotData {
  state: EngineerCopilotState | null;
  runtimes: AgentRuntimeRegistry | null;
  error: string | null;
  refresh(): Promise<void>;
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
  const language = useUiLanguage();
  const languageRef = useRef(language);
  languageRef.current = language;

  const refresh = useCallback(async () => {
    if (inFlight.current) return inFlight.current;
    inFlight.current = (async () => {
      try {
        setState(await api.engineerCopilotState(pane.id));
        setError(null);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : uiText(languageRef.current, "The Engineer Copilot could not be loaded."));
      } finally {
        inFlight.current = null;
      }
    })();
    return inFlight.current;
  }, [pane.id]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    api.cliRuntimes({ allowStale: true }).then((registry) => { if (!cancelled) setRuntimes(registry); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [enabled]);

  usePanePolling(() => refresh(), POLL_MS, enabled, true, pane.id);

  const setMetadata = useCallback((metadata: EngineerCopilotPaneMetadata) => setState((current) => current ? { ...current, metadata } : current), []);
  return useMemo(() => ({ state, runtimes, error, refresh, setMetadata }), [state, runtimes, error, refresh, setMetadata]);
}
