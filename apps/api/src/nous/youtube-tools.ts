import type { z } from "zod";
import type { schemas } from "./tool-definitions.js";
import type { NousToolContext, NousToolDeps, NousToolOutcome } from "./tool-deps.js";

type Runs = { runs?: Array<{ text?: string }> };
type ApiItem = { id?: string | { videoId?: string }; snippet?: { title?: string; channelTitle?: string }; contentDetails?: { duration?: string } };
type PageVideo = { videoId?: string; title?: Runs; ownerText?: Runs; lengthText?: { simpleText?: string } };
type LockupText = { content?: string };
type Lockup = { contentId?: string; contentType?: string;
  contentImage?: { thumbnailViewModel?: { overlays?: Array<{ thumbnailBottomOverlayViewModel?: { badges?: Array<{ thumbnailBadgeViewModel?: { text?: string } }> } }> } };
  metadata?: { lockupMetadataViewModel?: { title?: LockupText; metadata?: { contentMetadataViewModel?: { metadataRows?: Array<{ metadataParts?: Array<{
    text?: LockupText; avatarStack?: { avatarStackViewModel?: { text?: LockupText } } }> }> } } } } };

type Args<K extends keyof typeof schemas> = z.infer<(typeof schemas)[K]>;
export interface YouTubeHit { url: string; title: string; channel: string; minutes: number | null }

/** One page of results: the Data API's default page and about what YouTube's own results page shows first; other words search again. */
const PAGE = 10;
const TIMEOUT_MS = 10_000;
const BROWSER_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36";
const watchUrl = (id: string) => `https://www.youtube.com/watch?v=${id}`;

/** "PT1H2M3S" (Data API) or "1:02:03" (results page) as whole minutes. */
export function durationMinutes(text: string | undefined): number | null {
  const iso = text?.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (iso) return Math.round(Number(iso[1] ?? 0) * 1440 + Number(iso[2] ?? 0) * 60 + Number(iso[3] ?? 0) + Number(iso[4] ?? 0) / 60);
  const clock = text?.match(/^(?:(\d+):)?(\d+):(\d{2})$/);
  return clock ? Math.round(Number(clock[1] ?? 0) * 60 + Number(clock[2]) + Number(clock[3]) / 60) : null;
}

/** The operator's own YouTube grant (YouTube Data API v3 search + durations). */
async function apiSearch(query: string, long: boolean, token: string, fetchImpl: typeof fetch): Promise<YouTubeHit[]> {
  const get = async (path: string, params: Record<string, string>) => {
    const response = await fetchImpl(`https://www.googleapis.com/youtube/v3/${path}?${new URLSearchParams(params)}`,
      { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) throw new Error(`YouTube Data API ${path} answered ${response.status}`);
    return await response.json() as { items?: ApiItem[] };
  };
  const found = await get("search", { part: "snippet", type: "video", maxResults: String(PAGE), q: query, ...(long ? { videoDuration: "long" } : {}) });
  const items = (found.items ?? []).flatMap((item) => typeof item.id === "object" && item.id.videoId ? [{ ...item, videoId: item.id.videoId }] : []);
  if (!items.length) return [];
  const details = await get("videos", { part: "contentDetails", id: items.map((item) => item.videoId).join(",") });
  const length = new Map((details.items ?? []).map((item) => [item.id, durationMinutes(item.contentDetails?.duration)]));
  return items.map((item) => ({ url: watchUrl(item.videoId), title: item.snippet?.title ?? "", channel: item.snippet?.channelTitle ?? "",
    minutes: length.get(item.videoId) ?? null }));
}

/** No grant (or the API refused): YouTube's public results page, read like a browser; `sp` EgIYAg== is its "over 20 minutes" filter. */
async function pageSearch(query: string, long: boolean, fetchImpl: typeof fetch): Promise<YouTubeHit[]> {
  const response = await fetchImpl(`https://www.youtube.com/results?${new URLSearchParams({ search_query: query, ...(long ? { sp: "EgIYAg==" } : {}) })}`,
    { headers: { "user-agent": BROWSER_UA, "accept-language": "en" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`YouTube search page answered ${response.status}`);
  const data = (await response.text()).match(/var ytInitialData = (\{.*?\});<\/script>/s)?.[1]; // format: html
  if (!data) throw new Error("YouTube search page had no results data");
  const hits: YouTubeHit[] = [];
  const walk = (node: unknown): void => {
    if (hits.length >= PAGE || !node || typeof node !== "object") return;
    const video = (node as { videoRenderer?: PageVideo }).videoRenderer;
    if (video?.videoId) {
      hits.push({ url: watchUrl(video.videoId), title: video.title?.runs?.[0]?.text ?? "", channel: video.ownerText?.runs?.[0]?.text ?? "",
        minutes: durationMinutes(video.lengthText?.simpleText) });
      return;
    }
    // YouTube serves some results pages (about 1 in 8, seen live 6/12) with lockupViewModel only; playlists use it too.
    const lockup = (node as { lockupViewModel?: Lockup }).lockupViewModel;
    if (lockup) {
      if (lockup.contentType !== "LOCKUP_CONTENT_TYPE_VIDEO" || !lockup.contentId) return;
      const meta = lockup.metadata?.lockupMetadataViewModel;
      const owner = meta?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts?.[0];
      const badges = (lockup.contentImage?.thumbnailViewModel?.overlays ?? []).flatMap((overlay) => overlay.thumbnailBottomOverlayViewModel?.badges ?? []);
      hits.push({ url: watchUrl(lockup.contentId), title: meta?.title?.content ?? "", channel: (owner?.text ?? owner?.avatarStack?.avatarStackViewModel?.text)?.content ?? "",
        minutes: badges.map((badge) => durationMinutes(badge.thumbnailBadgeViewModel?.text)).find((minutes) => minutes !== null) ?? null });
      return;
    }
    Object.values(node).forEach(walk);
  };
  walk(JSON.parse(data));
  return hits;
}

/** A Nous Cloud box: its SpaceApp reads the results page for it (NOUS_CLOUD_YOUTUBE_PATH), since YouTube walls E2B egress off with google.com/sorry. */
async function gatewaySearch(query: string, long: boolean, gateway: { baseUrl: string; apiKey: string }, fetchImpl: typeof fetch): Promise<YouTubeHit[]> {
  const response = await fetchImpl(`${gateway.baseUrl.replace(/\/$/, "")}/youtube/search`, { method: "POST", signal: AbortSignal.timeout(TIMEOUT_MS * 2),
    headers: { "content-type": "application/json", authorization: `Bearer ${gateway.apiKey}` }, body: JSON.stringify({ query, long }) });
  if (!response.ok) throw new Error(`Space Gateway YouTube search answered ${response.status}`);
  return ((await response.json()) as { hits: YouTubeHit[] }).hits;
}

/** Grant first; a missing grant or an API failure (not enabled, quota) falls back to the box's SpaceApp, then the public page, so the search still works. */
export async function searchYouTube(query: string, long: boolean, token: string | null, fetchImpl: typeof fetch = (...a) => fetch(...a),
  gateway: { baseUrl: string; apiKey: string } | null = null): Promise<{ hits: YouTubeHit[]; via: string }> {
  if (token) {
    const hits = await apiSearch(query, long, token, fetchImpl).catch(() => null);
    if (hits) return { hits, via: "your YouTube account" };
  }
  if (gateway) {
    const hits = await gatewaySearch(query, long, gateway, fetchImpl).catch(() => null);
    if (hits) return { hits, via: "YouTube search" };
  }
  return { hits: await pageSearch(query, long, fetchImpl), via: "YouTube search" };
}

/** Operator 1/12 (nous_msg:4cf7e1db): Nous finds a YouTube video and starts it in the Nous app's Media player, no tap needed. */
export function youtubeToolHandlers(deps: Pick<NousToolDeps, "youtubeToken" | "youtubeGateway">, fetchImpl?: typeof fetch) {
  return {
    async space_youtube_search(args: Args<"space_youtube_search">, ctx: NousToolContext): Promise<NousToolOutcome> {
      const token = await deps.youtubeToken?.(ctx.owner).catch(() => null) ?? null;
      const gateway = await deps.youtubeGateway?.().catch(() => null) ?? null;
      const { hits, via } = await searchYouTube(args.query, args.long ?? false, token, fetchImpl, gateway);
      if (!hits.length) return { ok: true, display: "No YouTube videos found", result: `No videos for "${args.query}" (${via}); try other words.` };
      return { ok: true, display: `${hits.length} YouTube videos`, result: [`YouTube videos for "${args.query}" (${via}; ask again with other words for more):`,
        ...hits.map((hit) => `- ${hit.title} | ${hit.channel} | ${hit.minutes === null ? "live or unknown length" : `${hit.minutes} min`} | ${hit.url}`)].join("\n") };
    },
    async space_media_play(args: Args<"space_media_play">): Promise<NousToolOutcome> {
      return { ok: true, display: `Playing ${args.title.slice(0, 60)}`, play: { url: args.url, title: args.title },
        result: "The Nous app starts it in its Media tab when your answer arrives (in-app player, full screen and background play). Say in one short line what plays." };
    }
  };
}
