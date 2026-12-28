import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AgentRuntimeRegistry, ConnectorAccountSummary, MailCopilotEvent, MailCopilotPaneMetadata, MailCopilotRunView, Pane } from "@space/contracts";
import { api } from "../../api.js";
import { usePanePolling } from "../../use-pane-polling.js";
import { useKeptAnswer } from "../copilot-kit/kept-answers.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";
import { subscribeMailCopilotLiveEvents } from "./live-events.js";

export interface MailCopilotData {
  settings: MailCopilotPaneMetadata | null;
  /** The owner's Google connector accounts (every account allowed for Space, with what each grants). */
  accounts: ConnectorAccountSummary[];
  runtimes: AgentRuntimeRegistry | null;
  run: MailCopilotRunView | null;
  events: MailCopilotEvent[];
  loading: boolean;
  error: string | null;
  refresh(): Promise<void>;
  setSettings(settings: MailCopilotPaneMetadata): void;
  setRun(run: MailCopilotRunView): void;
}

const LIVE_REFRESH_DEBOUNCE_MS = 400;

/** Pane settings, Google accounts and CLI runtimes, refreshed while the pane is visible and on live events. */
export function useMailCopilotData(pane: Pane, enabled: boolean): MailCopilotData {
  const [settings, setSettings] = useState<MailCopilotPaneMetadata | null>(null);
  const [accounts, setAccounts] = useState<ConnectorAccountSummary[]>([]);
  const [runtimes, setRuntimes] = useState<AgentRuntimeRegistry | null>(() => api.cliRuntimesSnapshot());
  const [run, setRun] = useState<MailCopilotRunView | null>(null);
  const [events, setEvents] = useState<MailCopilotEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const language = useUiLanguage();
  const languageRef = useRef(language);
  languageRef.current = language; // read at error time, so a language change never refetches
  const inFlight = useRef<Promise<void> | null>(null);
  const lastJson = useRef("");

  // Not shown from the kept copy: the settings (an edit would save old ones back) and what waits for the operator (it may be decided).
  const show = useCallback(({ accounts, run, events }: Pick<MailCopilotData, "accounts" | "run" | "events">) => { setAccounts(accounts); setRun(run && { ...run, pending: [] }); setEvents(events); }, []);
  const { keep } = useKeptAnswer(`mail:${pane.id}`, enabled, show);

  const refresh = useCallback(async () => {
    if (inFlight.current) return inFlight.current;
    inFlight.current = (async () => {
      try {
        const [settingsResponse, connectors, runResponse, eventsResponse] = await Promise.all([
          api.mailCopilotSettings(pane.id),
          api.connectors().catch(() => null),
          api.mailCopilotRun(pane.id).catch(() => null),
          api.mailCopilotEvents({ paneId: pane.id, limit: 150 }).catch(() => null)
        ]);
        // The poll and every live event refetch everything; an unchanged answer keeps the old objects, so the pane does not redraw.
        const json = JSON.stringify([settingsResponse, connectors, runResponse, eventsResponse]);
        if (json !== lastJson.current) {
          lastJson.current = json;
          setSettings(settingsResponse.metadata);
          const accounts = connectors?.accounts.filter((account) => account.provider === "GOOGLE");
          if (accounts) setAccounts(accounts);
          if (runResponse) setRun(runResponse);
          if (eventsResponse) setEvents(eventsResponse.events);
          if (accounts && runResponse && eventsResponse) keep({ accounts, run: runResponse, events: eventsResponse.events });
        }
        setError(null);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : uiText(languageRef.current, "Mail Copilot data could not be loaded."));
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
    const unsubscribe = subscribeMailCopilotLiveEvents(pane.id, () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void refresh(), LIVE_REFRESH_DEBOUNCE_MS);
    });
    return () => { unsubscribe(); window.clearTimeout(timer); };
  }, [enabled, pane.id, refresh]);

  usePanePolling(() => refresh(), 20_000, enabled, true, pane.id);

  // Local edits bypass the poll, so the next answer must apply even if it equals the previous one.
  const setLocalSettings = useCallback((next: MailCopilotPaneMetadata) => { lastJson.current = ""; setSettings(next); }, []);
  const setLocalRun = useCallback((next: MailCopilotRunView) => { lastJson.current = ""; setRun(next); }, []);
  return useMemo(() => ({ settings, accounts, runtimes, run, events, loading, error, refresh, setSettings: setLocalSettings, setRun: setLocalRun }),
    [settings, accounts, runtimes, run, events, loading, error, refresh, setLocalSettings, setLocalRun]);
}
