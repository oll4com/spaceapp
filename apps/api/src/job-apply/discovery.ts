import { jobApplyDiscoverRequestSchema, type JobApplyDiscoverRequest, type JobApplyDiscoveredPosting, type JobApplyDiscoverResult, type JobApplyDiscoverySite } from "@space/contracts";
import { z } from "zod";
import { decodeHtmlEntities } from "../mail-html-text.js";
import { mapLimited } from "../map-limited.js";
import type { TextRead } from "../text-classifier.js";

/**
 * Public ATS job-board APIs (JSON, no auth), scanned by board token. The API does the fetching so
 * the agent never needs network access of its own; results are deduped against the tracker by URL.
 */
export interface DiscoveryOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  concurrency?: number;
  userAgent?: string;
  /** Reads what a posting's title and location say about the workplace; without it only the boards' own typed fields count. */
  read?: TextRead;
}

type BoardSite = Exclude<JobApplyDiscoverySite, SearchSite>;
type SearchSite = "himalayas" | "linkedin" | "workable" | "remotive" | "jobicy" | "arbeitnow";
const SEARCH_SITES: readonly JobApplyDiscoverySite[] = ["himalayas", "linkedin", "workable", "remotive", "jobicy", "arbeitnow"];
type SearchInput = Pick<JobApplyDiscoverRequest, "location" | "remote"> & { query: string };

const BOARD_URL: Record<BoardSite, (token: string) => string> = {
  greenhouse: (token) => `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(token)}/jobs`,
  lever: (token) => `https://api.lever.co/v0/postings/${encodeURIComponent(token)}?mode=json`,
  ashby: (token) => `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(token)}`
};
/** Searches by query, page by page (1-based). Operator 8/12 («search the whole world, I relocate»): LinkedIn and Workable search worldwide
 *  unless the caller names a location; Himalayas (remote only) keeps country=Greece, the server-side half of the remote residency filter. */
const SEARCH_URL: Record<SearchSite, (input: SearchInput, page: number, cursor: string | null) => string> = {
  himalayas: (input, page) => `https://himalayas.app/jobs/api/search?q=${encodeURIComponent(input.query)}&country=Greece&page=${page}`,
  // Guest job search (HTML cards, 10 a page); f_WT=2 is remote, f_TPR=r2592000 the last 30 days (MAX_POSTING_AGE_MS).
  linkedin: (input, page) => `https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=${encodeURIComponent(input.query)}`
    + `&location=${input.location ? encodeURIComponent(input.location) : "Worldwide&geoId=92000000"}${input.remote === true ? "&f_WT=2" : ""}&f_TPR=r2592000&start=${(page - 1) * 10}`,
  workable: (input, _page, cursor) => `https://jobs.workable.com/api/v1/jobs?query=${encodeURIComponent(input.query)}`
    + `${input.location ? `&location=${encodeURIComponent(input.location)}` : ""}${input.remote === true ? "&workplace=remote" : ""}${cursor ? `&pageToken=${encodeURIComponent(cursor)}` : ""}`,
  // Remote-only boards: Remotive answers every match at once, Jobicy pages by cursor (100 a page).
  remotive: (input) => `https://remotive.com/api/remote-jobs?search=${encodeURIComponent(input.query)}`,
  jobicy: (input, _page, cursor) => `https://jobicy.com/api/jobs?count=100&tag=${encodeURIComponent(input.query)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
  // Europe, on-site/hybrid/remote with relocation; it ignores a search term, so every page is read and matchesQuery filters the titles.
  arbeitnow: (_input, page) => `https://www.arbeitnow.com/api/job-board-api?page=${page}`
};
/** Himalayas returns 20 jobs a page and LinkedIn 10 (no cursor): a short page is the last. Workable and Jobicy page by a cursor,
 *  Arbeitnow by its `links.next`, Remotive answers in one page. */
function nextPage(site: SearchSite, payload: unknown, parsed: number): { more: boolean; cursor: string | null } {
  const body = (payload ?? {}) as { jobs?: unknown; nextPageToken?: unknown; nextCursor?: unknown; hasMore?: unknown; links?: { next?: unknown } };
  if (site === "workable") { const cursor = text(body.nextPageToken); return { more: cursor !== null, cursor }; }
  if (site === "jobicy") { const cursor = body.hasMore === true ? text(body.nextCursor) : null; return { more: cursor !== null, cursor }; }
  if (site === "arbeitnow") return { more: text(body.links?.next) !== null, cursor: null };
  if (site === "himalayas") return { more: (Array.isArray(body.jobs) ? body.jobs.length : 0) >= 20, cursor: null };
  return { more: site === "linkedin" && parsed >= 10, cursor: null };
}

/** A remote board's own location text as the residency the role asks for ("Remote (USA)"); readWorkplaces() reads it. */
const remoteAt = (place: string | null) => place && !["anywhere", "worldwide", "remote"].includes(place.toLowerCase()) ? `Remote (${place})` : "Remote";

function titleCase(token: string): string {
  return token.split(/[-_.]+/).filter(Boolean).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}
function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
function iso(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return new Date(value).toISOString();
  if (typeof value === "string" && !Number.isNaN(Date.parse(value))) return new Date(value).toISOString();
  return null;
}
/** Lever's and Ashby's own workplace field; "unspecified" says nothing. */
const WORKPLACE_REMOTE = new Map([["remote", true], ["hybrid", false], ["onsite", false], ["on-site", false]]);
const typedRemote = (workplace: unknown) => typeof workplace === "string" ? WORKPLACE_REMOTE.get(workplace.toLowerCase()) ?? null : null;

type RawPosting = Omit<JobApplyDiscoveredPosting, "tracked">;

function htmlText(value: string | undefined): string | null {
  const decoded = value && decodeHtmlEntities(value).replace(/\s+/g, " ");
  return text(decoded);
}

/** LinkedIn's guest search answers HTML job cards; the canonical /jobs/view/<id> URL dedupes the same posting across searches. */
function parseLinkedInCards(html: string, remote: boolean | null): RawPosting[] {
  return html.split(/<li[\s>]/).flatMap((card) => {
    const id = card.match(/urn:li:jobPosting:(\d+)/)?.[1];
    const role = htmlText(card.match(/base-search-card__title[^>]*>([^<]+)</)?.[1]);
    if (!id || !role) return [];
    const company = htmlText(card.match(/base-search-card__subtitle[^>]*>\s*(?:<a[^>]*>)?([^<]+)</)?.[1]) ?? "LinkedIn";
    const slug = card.match(/linkedin\.com\/company\/([^?"/]+)/)?.[1];
    return [{ url: `https://www.linkedin.com/jobs/view/${id}`, ats: "linkedin" as const, board: (slug ?? company).slice(0, 120), company: company.slice(0, 200),
      role: role.slice(0, 300), location: htmlText(card.match(/job-search-card__location[^>]*>([^<]+)</)?.[1])?.slice(0, 200) ?? null,
      remote, postedAt: iso(card.match(/datetime="([^"]+)"/)?.[1]) }];
  });
}

/** Each ATS payload becomes the same shape; unknown fields are ignored, broken entries skipped. */
export function parseBoardPayload(ats: JobApplyDiscoverySite, board: string, payload: unknown, now = Date.now(), remoteSearch = true): RawPosting[] {
  const company = titleCase(board);
  if (ats === "linkedin") return typeof payload === "string" ? parseLinkedInCards(payload, remoteSearch ? true : null) : [];
  if (ats === "workable") {
    const jobs = payload && typeof payload === "object" && Array.isArray((payload as { jobs?: unknown }).jobs) ? (payload as { jobs: unknown[] }).jobs : [];
    return jobs.flatMap((job) => {
      const entry = job as { title?: unknown; url?: unknown; state?: unknown; workplace?: unknown; created?: unknown; company?: { title?: unknown }; location?: { city?: unknown; countryName?: unknown } };
      const url = text(entry.url); const role = text(entry.title);
      if (!url || !role || (entry.state !== undefined && entry.state !== "published")) return [];
      const name = text(entry.company?.title) ?? "Workable";
      const place = [text(entry.location?.city), text(entry.location?.countryName)].filter(Boolean).join(", ") || null;
      return [{ url, ats, board: name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 120) || "workable", company: name.slice(0, 200), role: role.slice(0, 300),
        location: place, remote: typeof entry.workplace === "string" ? entry.workplace === "remote" : null, postedAt: iso(entry.created) }];
    });
  }
  if (ats === "remotive" || ats === "jobicy") {
    const jobs = payload && typeof payload === "object" && Array.isArray((payload as { jobs?: unknown }).jobs) ? (payload as { jobs: unknown[] }).jobs : [];
    return jobs.flatMap((job) => {
      const entry = job as Record<string, unknown>;
      const url = text(entry.url); const role = text(ats === "jobicy" ? entry.jobTitle : entry.title);
      if (!url || !role) return [];
      const name = text(ats === "jobicy" ? entry.companyName : entry.company_name) ?? company;
      const published = text(ats === "jobicy" ? entry.pubDate : entry.publication_date);
      return [{ url, ats, board: name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 120) || ats, company: name.slice(0, 200), role: role.slice(0, 300),
        location: remoteAt(text(ats === "jobicy" ? entry.jobGeo : entry.candidate_required_location)), remote: true,
        // Remotive's publication_date has no zone: it is UTC.
        postedAt: iso(published && !/[zZ]|[+-]\d\d:?\d\d$/.test(published) ? `${published}Z` : published) }];
    });
  }
  if (ats === "arbeitnow") {
    const jobs = payload && typeof payload === "object" && Array.isArray((payload as { data?: unknown }).data) ? (payload as { data: unknown[] }).data : [];
    return jobs.flatMap((job) => {
      const entry = job as { url?: unknown; title?: unknown; company_name?: unknown; remote?: unknown; location?: unknown; created_at?: unknown };
      const url = text(entry.url); const role = text(entry.title);
      if (!url || !role) return [];
      const name = text(entry.company_name) ?? "Arbeitnow";
      return [{ url, ats, board: name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 120) || "arbeitnow", company: name.slice(0, 200), role: role.slice(0, 300),
        location: text(entry.location), remote: typeof entry.remote === "boolean" ? entry.remote : null, postedAt: typeof entry.created_at === "number" ? iso(entry.created_at * 1000) : null }];
    });
  }
  if (ats === "himalayas") {
    const jobs = payload && typeof payload === "object" && Array.isArray((payload as { jobs?: unknown }).jobs) ? (payload as { jobs: unknown[] }).jobs : [];
    return jobs.flatMap((job) => {
      const entry = job as { title?: unknown; guid?: unknown; applicationLink?: unknown; companyName?: unknown; companySlug?: unknown; locationRestrictions?: unknown; pubDate?: unknown; expiryDate?: unknown };
      const url = text(entry.guid) ?? text(entry.applicationLink); const role = text(entry.title);
      if (!url || !role) return [];
      if (typeof entry.expiryDate === "number" && entry.expiryDate * 1000 < now) return [];
      // Goal 91e45be1: 54 of 55 "Worldwide"-labelled jobs were closed to Greece, so only the country list decides: empty, or naming Greece/the EU.
      const places = Array.isArray(entry.locationRestrictions) ? entry.locationRestrictions.filter((place): place is string => typeof place === "string") : [];
      const eligible = places.find((place) => ["greece", "eu", "europe", "european union"].includes(place.trim().toLowerCase()));
      if (places.length > 0 && !eligible) return [];
      const slug = text(entry.companySlug) ?? board;
      return [{
        url, ats, board: slug.slice(0, 120), company: (text(entry.companyName) ?? titleCase(slug)).slice(0, 200), role: role.slice(0, 300),
        location: eligible ? `Remote (${eligible}${places.length > 1 ? ` and ${places.length - 1} more countries` : ""})` : "Remote",
        remote: true, postedAt: typeof entry.pubDate === "number" ? iso(entry.pubDate * 1000) : null
      }];
    });
  }
  if (ats === "greenhouse") {
    const jobs = payload && typeof payload === "object" && Array.isArray((payload as { jobs?: unknown }).jobs) ? (payload as { jobs: unknown[] }).jobs : [];
    return jobs.flatMap((job) => {
      const entry = job as { title?: unknown; absolute_url?: unknown; location?: { name?: unknown }; updated_at?: unknown; first_published?: unknown };
      const url = text(entry.absolute_url); const role = text(entry.title);
      if (!url || !role) return [];
      const location = text(entry.location?.name);
      return [{ url, ats, board, company, role: role.slice(0, 300), location, remote: null, postedAt: iso(entry.first_published ?? entry.updated_at) }];
    });
  }
  if (ats === "lever") {
    const jobs = Array.isArray(payload) ? payload : [];
    return jobs.flatMap((job) => {
      const entry = job as { text?: unknown; hostedUrl?: unknown; categories?: { location?: unknown }; workplaceType?: unknown; createdAt?: unknown };
      const url = text(entry.hostedUrl); const role = text(entry.text);
      if (!url || !role) return [];
      const location = text(entry.categories?.location);
      return [{ url, ats, board, company, role: role.slice(0, 300), location, remote: typedRemote(entry.workplaceType), postedAt: iso(entry.createdAt) }];
    });
  }
  const jobs = payload && typeof payload === "object" && Array.isArray((payload as { jobs?: unknown }).jobs) ? (payload as { jobs: unknown[] }).jobs : [];
  return jobs.flatMap((job) => {
    const entry = job as { title?: unknown; jobUrl?: unknown; location?: unknown; workplaceType?: unknown; isRemote?: unknown; publishedAt?: unknown };
    const url = text(entry.jobUrl); const role = text(entry.title);
    if (!url || !role) return [];
    const location = text(entry.location);
    return [{ url, ats, board, company, role: role.slice(0, 300), location, remote: typedRemote(entry.workplaceType) ?? (typeof entry.isRemote === "boolean" ? entry.isRemote : null), postedAt: iso(entry.publishedAt) }];
  });
}

/** `word` as a whole token: "go" drops "Backend (Go)" but not "Django"; an edge that is a symbol ("c#", ".net") needs no boundary. */
function hasWord(haystack: string, word: string): boolean {
  const letter = /[\p{L}\p{N}]/u;
  for (let at = haystack.indexOf(word); at !== -1; at = haystack.indexOf(word, at + 1)) {
    const end = at + word.length;
    if ((!letter.test(word[0]!) || !letter.test(haystack[at - 1] ?? " ")) && (!letter.test(word.at(-1)!) || !letter.test(haystack[end] ?? " "))) return true;
  }
  return false;
}

/** Postings older than this are mostly closed (goal 91e45be1: 15 queued postings from Dec 2025 to Apr 2026 answered 404/410). */
const MAX_POSTING_AGE_MS = 30 * 86_400_000;
// shortcut: Greece/EU is the operator's work authorization, hardcoded; read the candidate profile's country when another candidate uses discovery.
// Operator 8/12 (relocation): an EU citizen may live in any EU/EEA country or Switzerland, so a remote role open to residents of one is kept.
const WORKPLACE_QUESTION = "The text lists job postings, one per line: a number, the job title, \"|\" and the location the employer gave. Answer with three lists of those numbers. "
  + "remote: the title or location says the work is remote, distributed, from home or from anywhere. office: it says hybrid, on-site or in-office, also when it says remote too. "
  + "closed: its words limit the job to people who live in, are based in or are citizens of places that all lie outside the EU, the EEA and Switzerland (Remote (USA), US only, Remote - Colorado, UK remote, based in Brisbane, APAC Remote); "
  + "a time zone, a language, or a region or list with a European country in it does not close it. A line that only names a city, state or country, with no word about remote work or residence, is in none of the lists.";
const numbers = { type: "array", items: { type: "integer" } };
const workplaceLists = z.object({ remote: z.array(z.number().int()), office: z.array(z.number().int()), closed: z.array(z.number().int()) });
type Workplace = { remote: boolean | null; closed: boolean };
/** Postings per question: measured on 200 real ones (23/12), 100 at a time. */
const LINES_PER_READ = 100;

/** The postings with `remote` filled in where the board has no typed field, without those the request rules out by their workplace. An unread
 *  posting is kept with `remote: null`: the run still checks residency at the form. `known` keeps each line's answer. */
export async function readWorkplaces(postings: RawPosting[], input: Pick<JobApplyDiscoverRequest, "location" | "remote">, read: TextRead | undefined, known = new Map<string, Workplace>()): Promise<RawPosting[]> {
  const lineOf = (posting: RawPosting) => `${posting.role} | ${posting.location ?? ""}`.replace(/\s+/g, " ");
  const asked = read ? [...new Set(postings.filter((posting) => posting.remote !== false).map(lineOf))].filter((line) => !known.has(line)) : [];
  const batches = Array.from({ length: Math.ceil(asked.length / LINES_PER_READ) }, (_, index) => asked.slice(index * LINES_PER_READ, (index + 1) * LINES_PER_READ));
  await mapLimited(batches, 6, async (lines) => {
    const answer = await read!({ question: WORKPLACE_QUESTION, name: "posting_workplaces", parse: workplaceLists, text: lines.map((line, index) => `${index + 1}. ${line}`).join("\n"),
      schema: { type: "object", additionalProperties: false, required: ["remote", "office", "closed"], properties: { remote: numbers, office: numbers, closed: numbers } } });
    if (answer) lines.forEach((line, index) => known.set(line, { remote: answer.office.includes(index + 1) ? false : answer.remote.includes(index + 1) ? true : null, closed: answer.closed.includes(index + 1) }));
  });
  return postings.flatMap((posting) => {
    const said = known.get(lineOf(posting));
    const remote = posting.remote ?? said?.remote ?? null;
    const named = namesPlace(posting, input.location);
    if (input.remote === true && remote !== true && (said || remote === false)) return [];
    if (input.location && !named && !(remote === true && input.remote !== false)) return [];
    if (remote === true && said?.closed && !(input.location && named)) return [];
    return [{ ...posting, remote }];
  });
}
const namesPlace = (posting: RawPosting, wanted: string | undefined) => !wanted || `${posting.location ?? ""} ${posting.role}`.toLowerCase().includes(wanted.toLowerCase());

/** The part of the request the posting's own fields answer; readWorkplaces() does the rest. */
export function matchesQuery(posting: RawPosting, input: Pick<JobApplyDiscoverRequest, "query" | "exclude">, now = Date.now()): boolean {
  const words = (input.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const title = posting.role.toLowerCase();
  if (!words.every((word) => title.includes(word))) return false;
  // Goal 91e45be1 (jobrun:FxwhONTgsfU2): stacks off the CV and geofenced "remote" roles were queued, then failed as not eligible.
  const place = `${title} ${posting.location ?? ""}`.toLowerCase();
  if (input.exclude?.some((word) => hasWord(place, word.toLowerCase()))) return false;
  const posted = posting.postedAt ? Date.parse(posting.postedAt) : Number.NaN;
  return !(now - posted > MAX_POSTING_AGE_MS);
}

/** Two scans of ~1,150 boards in a row met 147 HTTP 429 (22/12): a board read for one query answers the discovery's next queries too. */
const BOARD_CACHE_MS = 15 * 60_000;
const NO_BOARD = "no board";

export function createDiscovery(options: DiscoveryOptions = {}) {
  const boards = new Map<string, { at: number; postings: RawPosting[]; error: string | null }>();
  const workplaces = new Map<string, Workplace>();
  // Operator 27/11: every workplace (remote, hybrid, on-site, relocation); remote ranks first in search, remote: true asks for remote only.
  const open = (postings: RawPosting[], input: Pick<JobApplyDiscoverRequest, "location" | "remote">) => readWorkplaces(postings, input, options.read, workplaces);
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 12_000;
  const concurrency = Math.max(1, Math.min(options.concurrency ?? 8, 8));
  const userAgent = options.userAgent ?? "SpaceJobCopilot/2.0 (+http://127.0.0.1:4911)";

  async function fetchBody(url: string, html = false): Promise<{ payload: unknown; error: string | null }> {
    try {
      const response = await fetchImpl(url, { headers: { accept: html ? "text/html" : "application/json", "user-agent": userAgent }, signal: AbortSignal.timeout(timeoutMs) });
      if (response.status === 404) return { payload: null, error: NO_BOARD };
      if (!response.ok) return { payload: null, error: `HTTP ${response.status}` };
      return { payload: html ? await response.text() : await response.json(), error: null };
    } catch (error) {
      return { payload: null, error: error instanceof Error ? error.name === "TimeoutError" ? "timeout" : error.message.slice(0, 120) : "fetch failed" };
    }
  }

  /** The postings of one board that `keep` holds, not yet read, or the open ones of a search paged until its last page, or until one more
   *  than `limit` shows the result is truncated. A failed page keeps what the earlier pages found (LinkedIn answers 429 after about 3 pages). */
  async function board(ats: JobApplyDiscoverySite, token: string, input: SearchInput, keep: (posting: RawPosting) => boolean, limit: number): Promise<{ postings: RawPosting[]; error: string | null }> {
    if (!SEARCH_SITES.includes(ats)) {
      const key = `${ats}:${token}`;
      let read = boards.get(key);
      if (!read || Date.now() - read.at > BOARD_CACHE_MS) {
        const { payload, error } = await fetchBody(BOARD_URL[ats as BoardSite](token));
        read = { at: Date.now(), postings: error ? [] : parseBoardPayload(ats, token, payload), error };
        if (!error || error === NO_BOARD) boards.set(key, read);
      }
      return { postings: read.postings.filter(keep), error: read.error };
    }
    const site = ats as SearchSite;
    const postings: RawPosting[] = [];
    let cursor: string | null = null;
    for (let page = 1; ; page++) {
      const { payload, error } = await fetchBody(SEARCH_URL[site](input, page, cursor), site === "linkedin");
      if (error) return { postings, error };
      const parsed = parseBoardPayload(ats, token, payload, Date.now(), input.remote === true);
      postings.push(...await open(parsed.filter(keep), input));
      const next = nextPage(site, payload, parsed.length);
      cursor = next.cursor;
      if (!next.more || postings.length > limit) return { postings, error: null };
    }
  }

  return {
    /** `extraTokens` are the boards the owner already knows, listed in `scanned` only with a match or a failure (over 1,000 of them);
     *  `isTracked` marks URLs already in the tracker. */
    async search(raw: JobApplyDiscoverRequest, extraTokens: Array<{ ats: JobApplyDiscoverySite; token: string }>, isTracked: (url: string) => Promise<boolean>): Promise<JobApplyDiscoverResult> {
      const input = jobApplyDiscoverRequestSchema.parse(raw);
      const targets = new Map<string, { ats: JobApplyDiscoverySite; token: string; known?: boolean }>();
      for (const ats of input.sites) if (!SEARCH_SITES.includes(ats)) for (const token of input.tokens) targets.set(`${ats}:${token.toLowerCase()}`, { ats, token: token.toLowerCase() });
      for (const extra of extraTokens) {
        const token = extra.token.toLowerCase(), key = `${extra.ats}:${token}`;
        if (input.sites.includes(extra.ats) && !targets.has(key)) targets.set(key, { ats: extra.ats, token, known: true });
      }
      const scanned: JobApplyDiscoverResult["scanned"] = [];
      // The search sites are one search by the query each, not a board per token.
      for (const ats of SEARCH_SITES) if (input.sites.includes(ats)) {
        if (input.query) targets.set(`${ats}:`, { ats, token: input.query });
        else scanned.push({ ats, board: "search", count: 0, error: "needs a query" });
      }
      const queue = [...targets.values()];
      const found: RawPosting[] = [], boardFound: RawPosting[] = [];
      let index = 0;
      await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
        for (;;) {
          const target = queue[index++];
          if (!target) return;
          const result = await board(target.ats, target.token, { query: target.token, location: input.location, remote: input.remote }, (posting) => matchesQuery(posting, input), input.limit);
          if (!target.known || result.postings.length || (result.error && result.error !== NO_BOARD)) scanned.push({ ats: target.ats, board: target.token, count: result.postings.length, error: result.error });
          (SEARCH_SITES.includes(target.ats) ? found : boardFound).push(...result.postings);
        }
      }));
      // The boards' postings are read together: a scan matches a few in each of ~1,150 boards.
      found.push(...await open(boardFound, input));
      const seen = new Set<string>();
      const unique = found.filter((posting) => { if (seen.has(posting.url)) return false; seen.add(posting.url); return true; })
        .sort((left, right) => Number(right.remote === true) - Number(left.remote === true) || (right.postedAt ?? "").localeCompare(left.postedAt ?? "") || left.company.localeCompare(right.company) || left.role.localeCompare(right.role));
      const postings: JobApplyDiscoveredPosting[] = [];
      for (const posting of unique.slice(0, input.limit)) postings.push({ ...posting, tracked: await isTracked(posting.url) });
      return { postings, scanned: scanned.sort((left, right) => left.ats.localeCompare(right.ats) || left.board.localeCompare(right.board)), truncated: unique.length > input.limit };
    }
  };
}
export type Discovery = ReturnType<typeof createDiscovery>;
