import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AgentRuntimeRegistry, Artifact, Pane, VideoAsset, VideoEvent, VideoPaneMetadata, VideoRequest } from "@space/contracts";
import { api } from "../../api.js";
import { usePanePolling } from "../../use-pane-polling.js";
import { useKeptAnswer } from "../copilot-kit/kept-answers.js";
import { subscribeVideoLiveEvents } from "./live-events.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";

export interface VideoData {
  settings: VideoPaneMetadata | null;
  requests: VideoRequest[];
  assets: VideoAsset[];
  events: VideoEvent[];
  /** The room's Media videos and audio tracks: sources the Studio can cut without an upload. */
  media: Artifact[];
  runtimes: AgentRuntimeRegistry | null;
  /** Older requests wait past the loaded pages. */
  moreRequests: boolean;
  loading: boolean;
  error: string | null;
  refresh(): Promise<void>;
  /** Reads one more page of requests, then keeps it on every refresh. */
  showMoreRequests(): void;
  setSettings(settings: VideoPaneMetadata): void;
}

const LIVE_REFRESH_DEBOUNCE_MS = 400;
// An unchanged answer keeps the current object, so a 20 s poll with nothing new renders nothing.
const unlessSame = <T>(next: T) => (current: T) => JSON.stringify(current) === JSON.stringify(next) ? current : next;
export const isMediaSource = (artifact: Artifact) => artifact.kind === "VIDEO" || artifact.kind === "AUDIO" || artifact.mimeType.startsWith("video/") || artifact.mimeType.startsWith("audio/");

/** Pane settings, requests, the library, the room's media and activity, refreshed while the pane is visible and on live events. */
export function useVideoData(pane: Pane, enabled: boolean): VideoData {
  const [settings, setSettings] = useState<VideoPaneMetadata | null>(null);
  const [requestsPage, setRequestsPage] = useState<{ requests: VideoRequest[]; hasMore?: boolean }>({ requests: [] });
  const [assets, setAssets] = useState<VideoAsset[]>([]);
  const [events, setEvents] = useState<VideoEvent[]>([]);
  const [media, setMedia] = useState<Artifact[]>([]);
  const [runtimes, setRuntimes] = useState<AgentRuntimeRegistry | null>(() => api.cliRuntimesSnapshot());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef<Promise<void> | null>(null);
  const requestPages = useRef(1);
  // A ref, so a language change never makes `refresh` a new function (its effects and polling would start over).
  const language = useUiLanguage();
  const languageRef = useRef(language);
  languageRef.current = language;

  // The settings are not shown from the kept copy: an edit would save old ones back.
  const show = useCallback((kept: { requests: typeof requestsPage; assets: VideoAsset[]; events: VideoEvent[]; media: Artifact[] }) => {
    setRequestsPage(kept.requests); setAssets(kept.assets); setEvents(kept.events); setMedia(kept.media);
  }, []);
  const { keep } = useKeptAnswer(`video:${pane.id}`, enabled, show);

  const refresh = useCallback(async () => {
    if (inFlight.current) return inFlight.current;
    inFlight.current = (async () => {
      try {
        const [settingsResponse, requestsResponse, assetsResponse, eventsResponse, mediaResponse] = await Promise.all([
          api.videoSettings(pane.id),
          api.videoRequests(pane.id, { pages: requestPages.current }).catch(() => null),
          api.videoAssets(pane.id, { limit: 200 }).catch(() => null),
          api.videoEvents(pane.id, 100).catch(() => null),
          api.artifacts({ roomId: pane.roomId, collection: "ROOM_MEDIA", pageSize: 100, sortOrder: "desc" }).catch(() => null)
        ]);
        setSettings(unlessSame<VideoPaneMetadata | null>(settingsResponse.metadata));
        if (requestsResponse) setRequestsPage(unlessSame(requestsResponse));
        if (assetsResponse) setAssets(unlessSame(assetsResponse.assets));
        if (eventsResponse) setEvents(unlessSame(eventsResponse.events));
        const media = mediaResponse?.data.filter(isMediaSource);
        if (media) setMedia(unlessSame(media));
        if (requestsResponse && assetsResponse && eventsResponse && media) keep({ requests: requestsResponse, assets: assetsResponse.assets, events: eventsResponse.events, media });
        setError(null);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : uiText(languageRef.current, "Video data could not be loaded."));
      } finally {
        setLoading(false);
        inFlight.current = null;
      }
    })();
    return inFlight.current;
  }, [keep, pane.id, pane.roomId]);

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
    const unsubscribe = subscribeVideoLiveEvents(pane.id, () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void refresh(), LIVE_REFRESH_DEBOUNCE_MS);
    });
    return () => { unsubscribe(); window.clearTimeout(timer); };
  }, [enabled, pane.id, refresh]);

  usePanePolling(() => refresh(), 20_000, enabled, true, pane.id);

  const showMoreRequests = useCallback(() => {
    requestPages.current += 1;
    void Promise.resolve(inFlight.current).then(refresh);
  }, [refresh]);
  return useMemo(() => ({ settings, requests: requestsPage.requests, assets, events, media, runtimes, moreRequests: Boolean(requestsPage.hasMore), loading, error, refresh, showMoreRequests, setSettings }),
    [settings, requestsPage, assets, events, media, runtimes, loading, error, refresh, showMoreRequests]);
}
