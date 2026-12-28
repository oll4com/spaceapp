import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AgentRuntimeRegistry, DesignAsset, DesignBrandKit, DesignEvent, DesignPaneMetadata, DesignRequest, Pane } from "@space/contracts";
import { api } from "../../api.js";
import { usePanePolling } from "../../use-pane-polling.js";
import { useKeptAnswer } from "../copilot-kit/kept-answers.js";
import { subscribeDesignLiveEvents } from "./live-events.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";

export interface DesignData {
  settings: DesignPaneMetadata | null;
  requests: DesignRequest[];
  assets: DesignAsset[];
  brandKits: DesignBrandKit[];
  events: DesignEvent[];
  runtimes: AgentRuntimeRegistry | null;
  /** Older requests or library designs wait past the loaded pages. */
  moreRequests: boolean;
  moreAssets: boolean;
  loading: boolean;
  error: string | null;
  refresh(): Promise<void>;
  /** Reads one more page of requests or of the library, then keeps it on every refresh. */
  showMore(kind: "requests" | "assets"): void;
  setSettings(settings: DesignPaneMetadata): void;
}

const LIVE_REFRESH_DEBOUNCE_MS = 400;
// An unchanged answer keeps the current object, so a 20 s poll with nothing new renders nothing.
const unlessSame = <T>(next: T) => (current: T) => JSON.stringify(current) === JSON.stringify(next) ? current : next;

/** Pane settings, requests, the library, brand kits and activity, refreshed while the pane is visible and on live events. */
export function useDesignData(pane: Pane, enabled: boolean): DesignData {
  const [settings, setSettings] = useState<DesignPaneMetadata | null>(null);
  const [requestsPage, setRequestsPage] = useState<{ requests: DesignRequest[]; hasMore?: boolean }>({ requests: [] });
  const [assetsPage, setAssetsPage] = useState<{ assets: DesignAsset[]; hasMore?: boolean }>({ assets: [] });
  const [brandKits, setBrandKits] = useState<DesignBrandKit[]>([]);
  const [events, setEvents] = useState<DesignEvent[]>([]);
  const [runtimes, setRuntimes] = useState<AgentRuntimeRegistry | null>(() => api.cliRuntimesSnapshot());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef<Promise<void> | null>(null);
  const pages = useRef({ requests: 1, assets: 1 });
  // A ref, so a language change never makes `refresh` a new function (its effects and polling would start over).
  const language = useUiLanguage();
  const languageRef = useRef(language);
  languageRef.current = language;

  // The settings are not shown from the kept copy: an edit would save old ones back.
  const show = useCallback((kept: { requests: typeof requestsPage; assets: typeof assetsPage; brandKits: DesignBrandKit[]; events: DesignEvent[] }) => {
    setRequestsPage(kept.requests); setAssetsPage(kept.assets); setBrandKits(kept.brandKits); setEvents(kept.events);
  }, []);
  const { keep } = useKeptAnswer(`design:${pane.id}`, enabled, show);

  const refresh = useCallback(async () => {
    if (inFlight.current) return inFlight.current;
    inFlight.current = (async () => {
      try {
        const [settingsResponse, requestsResponse, assetsResponse, kitsResponse, eventsResponse] = await Promise.all([
          api.designSettings(pane.id),
          api.designRequests(pane.id, pages.current.requests).catch(() => null),
          api.designAssets(pane.id, { pages: pages.current.assets }).catch(() => null),
          api.designBrandKits().catch(() => null),
          api.designEvents(pane.id, 100).catch(() => null)
        ]);
        setSettings(unlessSame<DesignPaneMetadata | null>(settingsResponse.metadata));
        if (requestsResponse) setRequestsPage(unlessSame(requestsResponse));
        if (assetsResponse) setAssetsPage(unlessSame(assetsResponse));
        if (kitsResponse) setBrandKits(unlessSame(kitsResponse.brandKits));
        if (eventsResponse) setEvents(unlessSame(eventsResponse.events));
        if (requestsResponse && assetsResponse && kitsResponse && eventsResponse) keep({ requests: requestsResponse, assets: assetsResponse, brandKits: kitsResponse.brandKits, events: eventsResponse.events });
        setError(null);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : uiText(languageRef.current, "Design data could not be loaded."));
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
    const unsubscribe = subscribeDesignLiveEvents(pane.id, () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void refresh(), LIVE_REFRESH_DEBOUNCE_MS);
    });
    return () => { unsubscribe(); window.clearTimeout(timer); };
  }, [enabled, pane.id, refresh]);

  usePanePolling(() => refresh(), 20_000, enabled, true, pane.id);

  const showMore = useCallback((kind: "requests" | "assets") => {
    pages.current = { ...pages.current, [kind]: pages.current[kind] + 1 };
    void Promise.resolve(inFlight.current).then(refresh);
  }, [refresh]);
  return useMemo(() => ({ settings, requests: requestsPage.requests, assets: assetsPage.assets, brandKits, events, runtimes, moreRequests: Boolean(requestsPage.hasMore),
    moreAssets: Boolean(assetsPage.hasMore), loading, error, refresh, showMore, setSettings }), [settings, requestsPage, assetsPage, brandKits, events, runtimes, loading, error, refresh, showMore]);
}
