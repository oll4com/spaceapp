import type { NousLinkError, NousLinkPlatform, NousLinkSource } from "@space/contracts";
import { htmlToText } from "../../mail-html-text.js";
import { fetchPublicUrl, PublicUrlRefusedError } from "../../public-url-fetch.js";

/** What a link says, read once: public pages only, always through fetchPublicUrl. */
export interface LinkText { source: NousLinkSource; title: string | null; text: string }
export type LinkRead = LinkText | { error: NousLinkError; title?: string | null };

const HOST_PREFIX = /^(?:www|m|mobile|music)\./; // format: url
const TRACKING = /^(?:utm_.+|fbclid|gclid|igshid|mc_cid|mc_eid)$/; // format: url

/** The platform and the key two addresses of the same link share (youtu.be/x and watch?v=x, twitter.com and x.com, tracking parameters). */
export function linkIdentity(raw: string): { platform: NousLinkPlatform; key: string; id: string | null } {
  const url = new URL(raw);
  const host = url.hostname.toLowerCase().replace(HOST_PREFIX, "");
  const path = url.pathname.split("/").filter(Boolean);
  if (host === "youtube.com" || host === "youtu.be") {
    const id = host === "youtu.be" ? path[0] : url.searchParams.get("v") ?? (["shorts", "live", "embed", "v"].includes(path[0] ?? "") ? path[1] : undefined);
    if (id && /^[\w-]{11}$/.test(id)) return { platform: "YOUTUBE", key: `youtube:${id}`, id };
  }
  if (host === "x.com" || host === "twitter.com") {
    const id = path[path.indexOf("status") + 1];
    return path.includes("status") && id && /^\d+$/.test(id) ? { platform: "X", key: `x:${id}`, id } : { platform: "X", key: `x.com/${path.join("/")}`, id: null };
  }
  for (const name of [...url.searchParams.keys()]) if (TRACKING.test(name)) url.searchParams.delete(name);
  // A fragment is a place in the same page, except a single-page app's own route.
  if (!url.hash.startsWith("#/") && !url.hash.startsWith("#!")) url.hash = "";
  return { platform: "WEB", key: url.toString().replace(/^https?:\/\/(?:www\.)?/, ""), id: null };
}

export interface LinkSourceDeps {
  page(url: string): Promise<{ status: number; title: string; text: string; via?: string }>;
  captions(videoId: string): Promise<string | null>;
  /** A model watches a video without captions and writes what is said. */
  watch(videoId: string): Promise<string>;
  /** Tests only. */
  fetchUrl?: typeof fetchPublicUrl;
}

/** A platform's public oEmbed answer (no sign-in); null when it does not give one. */
async function oembed(address: string, fetchUrl: typeof fetchPublicUrl): Promise<{ title?: unknown; author_name?: unknown; html?: unknown } | null> {
  try {
    const answer = await fetchUrl(address, { timeoutMs: 20_000 });
    return answer.ok ? JSON.parse(answer.text) as Record<string, unknown> : null;
  } catch { return null; }
}
const string = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : null;

export async function readLink(raw: string, deps: LinkSourceDeps): Promise<LinkRead> {
  const { platform, id } = linkIdentity(raw);
  const fetchUrl = deps.fetchUrl ?? fetchPublicUrl;
  if (platform === "YOUTUBE" && id) {
    const title = string((await oembed(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`, fetchUrl))?.title);
    const captions = await deps.captions(id).catch(() => null);
    if (captions) return { source: "YOUTUBE_CAPTIONS", title, text: captions };
    const watched = await deps.watch(id).catch(() => null);
    return watched ? { source: "YOUTUBE_WATCHED", title, text: watched } : { error: "NO_TEXT", title };
  }
  if (platform === "X" && id) {
    // X shows threads only to signed-in readers, so this is the one post.
    const post = await oembed(`https://publish.x.com/oembed?omit_script=1&url=${encodeURIComponent(`https://x.com/i/status/${id}`)}`, fetchUrl);
    const text = string(post?.html);
    return text ? { source: "X_POST", title: string(post?.author_name), text: htmlToText(text) } : { error: "REFUSED" };
  }
  try {
    const page = await deps.page(raw);
    if (page.status >= 400 && !page.via) return { error: "REFUSED" };
    return page.text.trim() ? { source: "PAGE", title: page.title || null, text: page.text } : { error: "NO_TEXT", title: page.title || null };
  } catch (error) {
    return { error: error instanceof PublicUrlRefusedError ? "NOT_ALLOWED" : "UNREACHABLE" };
  }
}
