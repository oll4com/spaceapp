import { AsyncLocalStorage } from "node:async_hooks";
import { GmailMailboxError, retryAfterMs } from "../job-apply/gmail-mailbox.js";
import { gmailCallKind as callKind, gmailErrorMessage, gmailRefusal, logGmailRateLimit, noteGmailCall } from "../job-apply/gmail-organize.js";
import { maskPasswordResetJson } from "../password-reset-mask.js";
import { cachedGmailLabels } from "./gmail-labels-cache.js";
import { AUTOMATED_MAIL_HEADERS } from "./automated-mail.js";
export { mapLimited } from "../map-limited.js";

// The Gmail REST calls the mailbox needs, one client per (owner, account) access token. Every call is one
// HTTPS request with a 20 s timeout; rate limits (429, or 403 with a rate-limit reason) and 5xx answers are retried a few times with backoff.
const gmailApi = "https://gmail.googleapis.com/gmail/v1/users/me";
const RETRIES = 3;

export type GmailJson = Record<string, unknown>;

export interface GmailClient {
  profile(): Promise<{ emailAddress: string; historyId: string }>;
  labels(): Promise<Array<{ id: string; name: string; type: string }>>;
  labelCounts(id: string): Promise<{ unread: number; total: number } | null>;
  /** Gmail's own count of the label's threads (exact, no paging); throws when Gmail does not answer. */
  labelThreads(id: string): Promise<number>;
  /** `historyIds`: each listed thread's historyId, which changes with any change to the thread. */
  listThreads(input: { labelIds?: string[]; q?: string; pageToken?: string; maxResults: number }): Promise<{ ids: string[]; nextPageToken: string | null; historyIds?: Map<string, string> }>;
  /** Message ids matching `q` (one page): no thread read needed when only the matching messages matter. */
  listMessages(input: { q: string; pageToken?: string; maxResults: number }): Promise<{ ids: string[]; nextPageToken: string | null }>;
  /** `headers`: the metadata headers to answer (default From, To, Subject, Date). */
  thread(id: string, format: "metadata" | "full", headers?: readonly string[]): Promise<GmailJson>;
  message(id: string, format: "metadata" | "full" | "raw"): Promise<GmailJson>;
  /** The account's verified "Send mail as" addresses (the primary one included), lower-case. */
  sendAs(): Promise<Array<{ email: string; name: string; isDefault: boolean }>>;
  /** Answers the thread's new id when the change moved it (IMAP renumbers a moved mail; Gmail never does). */
  modifyThread(id: string, change: { addLabelIds: string[]; removeLabelIds: string[] }): Promise<string | void>;
  modifyMessage(id: string, change: { addLabelIds: string[]; removeLabelIds: string[] }): Promise<void>;
  trashThread(id: string, restore: boolean): Promise<void>;
  send(raw: string, threadId?: string, once?: boolean): Promise<{ id: string; threadId: string }>;
  createDraft(raw: string, threadId?: string): Promise<{ id: string; messageId: string; threadId: string }>;
  /** The id of the draft's current message: Gmail gives an edited draft a new one. */
  draftMessageId(id: string): Promise<string>;
  deleteDraft(id: string): Promise<void>;
  /** One page of the account's drafts: each draft's id with its current message's id and thread. */
  listDrafts(pageToken?: string): Promise<{ drafts: Array<{ id: string; messageId: string; threadId: string }>; nextPageToken: string | null }>;
  trashMessage(id: string): Promise<void>;
  attachment(messageId: string, attachmentId: string): Promise<Buffer>;
  history(input: { startHistoryId: string; historyTypes?: readonly string[]; labelId?: string; pageToken?: string }): Promise<GmailJson>;
}

/** A mailbox's metadata reads only (Nous › Contacts): no call that sends, labels, archives, trashes or reads a body. */
export interface GmailMetadataReader {
  profile: GmailClient["profile"];
  sendAs: GmailClient["sendAs"];
  listThreads: GmailClient["listThreads"];
  thread(id: string, headers?: readonly string[]): Promise<GmailJson>;
  message(id: string): Promise<GmailJson>;
  history: GmailClient["history"];
}

/** The request a Gmail call serves (route, accounts it touched so far), for the slow-call log; set per Mail Copilot request in agent-routes.ts. */
export const gmailCallScope = new AsyncLocalStorage<{ route: string; accounts: Set<string> }>();
/** A Gmail call slower than this is logged (5/12: Mail Copilot routes took ~3.7 s; 2.5 s since PROBLEMS Π10 18/12: 78 a day at 1 s, p50 1.08 s, Gmail's normal pace). */
export const GMAIL_SLOW_CALL_MS = 2_500;
/** A background call (no Mail Copilot route) is logged only past this: at 1 s it was 2,490 of ~3,600 stable warnings a day (6/12, median 1.04 s). */
export const GMAIL_SLOW_BACKGROUND_CALL_MS = 5_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// One per-user Gmail quota serves every reader of an account (Contacts, the copilot's runs, syncs): while the operator's own read
// of an account is in flight, the other reads of it wait, so the mail they opened gets the units (operator 3/12, nous_msg:5825a338).
const operatorReads = new Map<string, number>();
/** An operator read waits out a rate limit this long (Retry-After or 1, 2, 4 … s) before the page shows "Gmail is busy". */
export const GMAIL_FOREGROUND_RETRY_MS = 30_000;

// 12/12: ~130 Mail Copilot calls a day ran all 4 tries into a limited account (up to 15 in one minute), each retry spending the same quota.
// Background calls share an account cooldown so later reads do not spend quota Gmail already refused.
const limitedUntil = new Map<string, number>();
/** How long background calls of an account wait after their retries ran out on a rate limit, when Gmail named no time. */
export const GMAIL_RATE_LIMIT_HOLD_MS = 30_000;

// 14/12 (goal e803a663): 3 stable refusals in 20 h, 150-275 threads.get a minute, mostly re-reading threads a list had just shown unchanged.
// A metadata read of a thread listed within GMAIL_LISTED_FRESH_MS with the historyId of the copy kept here answers that copy, without a call.
const listedHistory = new Map<string, { historyId: string; at: number }>();
const metadataThreads = new Map<string, GmailJson>();
// An account's own write (labels, trash, send) changes threads after their listing: listings older than its last write do not count.
const lastWrite = new Map<string, number>();
const countReads = new Map<string, Promise<GmailJson | null>>();
/** A listed thread's historyId counts this long: any change to a thread changes its historyId, so an older listing may be stale. */
export const GMAIL_LISTED_FRESH_MS = 60_000;
/** Technical bound on kept metadata copies (and listed historyIds): the oldest go first, and a dropped one is read from Gmail again. */
export const GMAIL_THREAD_CACHE_ENTRIES = 5_000;
const keep = <T>(map: Map<string, T>, key: string, value: T) => {
  map.delete(key);
  map.set(key, value);
  if (map.size > GMAIL_THREAD_CACHE_ENTRIES) map.delete(map.keys().next().value!);
};


/** `account` + `foreground`: the operator's read, which every other client of the account waits for; without `account` nothing waits. */
export function createGmailClient(input: { accessToken: string; fetchImpl?: typeof fetch; retryDelayMs?: number; account?: string; foreground?: boolean; caller?: string }): GmailClient {
  const fetchImpl = input.fetchImpl ?? fetch;
  const retryDelay = input.retryDelayMs ?? 400;
  const key = input.account?.toLowerCase();
  type RequestOptions = { method?: string; body?: unknown; retryRateLimit?: boolean; once?: boolean };
  async function call(path: string, init: RequestOptions = {}): Promise<GmailJson> {
    const scope = gmailCallScope.getStore();
    if (key) scope?.accounts.add(key);
    const started = Date.now();
    const tries = { attempts: 0, status: 0 };
    try { return await held(path, init, tries); } finally {
      if (key && (init.method ?? "GET") !== "GET") lastWrite.set(key, Date.now());
      const ms = Date.now() - started;
      if (ms > (scope ? GMAIL_SLOW_CALL_MS : GMAIL_SLOW_BACKGROUND_CALL_MS)) console.warn(JSON.stringify({ level: 40, time: Date.now(), event: "mail_gmail.slow_call", route: scope?.route ?? null, accounts: scope?.accounts.size ?? null,
        kind: callKind(init.method, path), ms, attempts: tries.attempts, status: tries.status, foreground: Boolean(input.foreground) }));
    }
  }
  type Tries = { attempts: number; status: number };
  async function held(path: string, init: RequestOptions, tries: Tries): Promise<GmailJson> {
    if (!key) return send(path, init, tries);
    if (!input.foreground) {
      // Only reads wait (writes are few and may be the operator's own Archive); at most one operator window, so a sync round keeps its budget.
      const until = Date.now() + GMAIL_FOREGROUND_RETRY_MS;
      while ((init.method ?? "GET") === "GET" && (operatorReads.get(key) ?? 0) > 0 && Date.now() < until) await sleep(250);
      return send(path, init, tries);
    }
    operatorReads.set(key, (operatorReads.get(key) ?? 0) + 1);
    try { return await send(path, init, tries); } finally {
      const left = (operatorReads.get(key) ?? 1) - 1;
      if (left > 0) operatorReads.set(key, left); else operatorReads.delete(key);
    }
  }
  async function send(path: string, init: RequestOptions, tries: Tries): Promise<GmailJson> {
    const deadline = Date.now() + GMAIL_FOREGROUND_RETRY_MS;
    const holdLeft = key && !input.foreground ? (limitedUntil.get(key) ?? 0) - Date.now() : 0;
    if (holdLeft > 0) throw new GmailMailboxError(429, `Gmail rate limit reached (this account's background calls wait ${Math.ceil(holdLeft / 1000)} s); try again in a minute.`, true, holdLeft);
    for (let attempt = 0; ; attempt += 1) {
      if (key) noteGmailCall(key, `${gmailCallScope.getStore()?.route ?? input.caller ?? "background"} | ${callKind(init.method, path)}`);
      const response = await fetchImpl(`${gmailApi}${path}`, {
        method: init.method ?? "GET",
        headers: { authorization: `Bearer ${input.accessToken}`, accept: "application/json", ...(init.body === undefined ? {} : { "content-type": "application/json" }) },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        signal: AbortSignal.timeout(20_000)
      });
      Object.assign(tries, { attempts: attempt + 1, status: response.status });
      const text = await response.text();
      let parsed: GmailJson = {};
      // A front end may answer an error as HTML (a 502 page): it is still retried and reported by status, not thrown as a JSON SyntaxError.
      try { parsed = text ? JSON.parse(text) as GmailJson : {}; } catch (error) { if (response.ok) throw error; }
      const body = maskPasswordResetJson(parsed);
      if (response.ok) return body;
      const refusal = gmailRefusal(response.status, body);
      // Gmail names the time in Retry-After or in its message ("… Retry after 2026-12-03T10:00:00.000Z").
      const retryAfter = refusal !== "RATE_LIMIT" ? null : retryAfterMs(response.headers?.get("retry-after") ?? null, Date.now())
        // format: iso-date
        ?? retryAfterMs(/Retry after (\d{4}-\d\d-\d\dT[\d:.]+Z)/i.exec(String((body.error as { message?: unknown } | undefined)?.message ?? ""))?.[1] ?? null, Date.now());
      const waits = refusal === "RATE_LIMIT" && init.retryRateLimit !== false;
      if (refusal === "RATE_LIMIT" && key) logGmailRateLimit(key);
      // A future Retry-After defers background work; only an operator read waits within its window.
      if (!init.once && waits && input.foreground) {
        // A Retry-After of 0 or already past (clock skew) still backs off: no tight loop on a spent quota.
        const wait = Math.max(retryAfter ?? 0, retryDelay * 2.5 * 2 ** attempt);
        if (Date.now() + wait <= deadline) { await sleep(wait); continue; }
      } else if (!init.once && (waits || response.status >= 500) && attempt < RETRIES && !(waits && (retryAfter ?? 0) > 0)) { await sleep(retryDelay * 2 ** attempt); continue; }
      if (waits && key && !input.foreground) limitedUntil.set(key, Date.now() + Math.max(retryAfter ?? 0, GMAIL_RATE_LIMIT_HOLD_MS));
      // Only a scope refusal is a missing grant: Gmail answers its per-user rate limits with 403 too.
      throw new GmailMailboxError(response.status, refusal === "SCOPE" ? "Gmail refused the request: the mailbox needs full Gmail access (Allow full Gmail access in Setup → Accounts)."
        : response.status === 404 ? "Gmail no longer has that message or thread." : gmailErrorMessage(response.status, body), refusal === "RATE_LIMIT", retryAfter);
    }
  }
  const labelIds = (change: { addLabelIds: string[]; removeLabelIds: string[] }) => ({ addLabelIds: change.addLabelIds, removeLabelIds: change.removeLabelIds });
  return {
    async profile() {
      const body = await call("/profile");
      return { emailAddress: String(body.emailAddress ?? ""), historyId: String(body.historyId ?? "") };
    },
    async labels() {
      const read = async () => ((await call("/labels")).labels as Array<{ id?: string; name?: string; type?: string }> | undefined ?? [])
        .filter((label) => label.id && label.name).map((label) => ({ id: label.id!, name: label.name!, type: label.type ?? "user" }));
      return key ? cachedGmailLabels(key, read) : read();
    },
    async labelCounts(id) {
      // A badge never waits out a rate limit: the 0.4 + 0.8 + 1.6 s ladder rarely clears Gmail's per-minute quota and held /state ~3.7 s (5/12).
      const read = () => call(`/labels/${encodeURIComponent(id)}`, { retryRateLimit: false }).catch(() => null);
      // The pane's accounts and labels ask for the same counts at once: they share the call, never one from before a write.
      const flight = `${key} ${id} ${lastWrite.get(key ?? "") ?? 0}`;
      let shared = key ? countReads.get(flight) : undefined;
      if (!shared) {
        shared = read();
        if (key) countReads.set(flight, shared.finally(() => countReads.delete(flight)));
      }
      const body = await shared;
      const unread = Number(body?.threadsUnread ?? body?.messagesUnread);
      const total = Number(body?.threadsTotal ?? body?.messagesTotal);
      return body && Number.isFinite(unread) && Number.isFinite(total) ? { unread, total } : null;
    },
    async labelThreads(id) {
      const total = Number((await call(`/labels/${encodeURIComponent(id)}`)).threadsTotal);
      if (!Number.isFinite(total)) throw new Error(`Gmail gave no thread count for label ${id}`);
      return total;
    },
    async listThreads({ labelIds: labels, q, pageToken, maxResults }) {
      const params = new URLSearchParams({ maxResults: String(maxResults) });
      for (const label of labels ?? []) params.append("labelIds", label);
      if (q) params.set("q", q);
      if (pageToken) params.set("pageToken", pageToken);
      const body = await call(`/threads?${params}`);
      const threads = (body.threads as Array<{ id?: unknown; historyId?: unknown }> | undefined) ?? [];
      const historyIds = new Map<string, string>();
      for (const thread of threads) if (typeof thread.id === "string" && typeof thread.historyId === "string") {
        historyIds.set(thread.id, thread.historyId);
        if (key) keep(listedHistory, `${key}\n${thread.id}`, { historyId: thread.historyId, at: Date.now() });
      }
      return { ids: threads.map((thread) => thread.id).filter((id): id is string => typeof id === "string"), historyIds,
        nextPageToken: typeof body.nextPageToken === "string" ? body.nextPageToken : null };
    },
    async listMessages({ q, pageToken, maxResults }) {
      const body = await call(`/messages?${new URLSearchParams({ q, maxResults: String(maxResults), ...(pageToken ? { pageToken } : {}) })}`);
      return { ids: ((body.messages as Array<{ id?: unknown }> | undefined) ?? []).flatMap((message) => typeof message.id === "string" ? [message.id] : []),
        nextPageToken: typeof body.nextPageToken === "string" ? body.nextPageToken : null };
    },
    async thread(id, format, headers = ["From", "To", "Subject", "Date", ...AUTOMATED_MAIL_HEADERS]) {
      const path = `/threads/${encodeURIComponent(id)}?format=${format}${format === "metadata" ? headers.map((name) => `&metadataHeaders=${encodeURIComponent(name)}`).join("") : ""}`;
      if (format !== "metadata" || !key) return call(path);
      const listed = listedHistory.get(`${key}\n${id}`);
      const kept = metadataThreads.get(`${key}\n${path}`);
      if (listed && kept && kept.historyId === listed.historyId && Date.now() - listed.at <= GMAIL_LISTED_FRESH_MS
        && listed.at > (lastWrite.get(key) ?? 0)) return structuredClone(kept);
      const body = await call(path);
      if (typeof body.historyId === "string") keep(metadataThreads, `${key}\n${path}`, structuredClone(body));
      return body;
    },
    // A reply needs Cc for its sender and the threading headers: metadata answers only the headers named.
    message: (id, format) => call(`/messages/${encodeURIComponent(id)}?format=${format}${format === "metadata" ? ["From", "To", "Cc", "Subject", "Date", "Message-ID", "References", ...AUTOMATED_MAIL_HEADERS].map((name) => `&metadataHeaders=${name}`).join("") : ""}`),
    async sendAs() {
      return ((await call("/settings/sendAs")).sendAs as Array<{ sendAsEmail?: string; displayName?: string; isDefault?: boolean; isPrimary?: boolean; verificationStatus?: string }> | undefined ?? [])
        .filter((entry) => entry.sendAsEmail && (entry.isPrimary || entry.verificationStatus === "accepted"))
        .map((entry) => ({ email: entry.sendAsEmail!.toLowerCase(), name: entry.displayName ?? "", isDefault: Boolean(entry.isDefault) }));
    },
    async modifyThread(id, change) { await call(`/threads/${encodeURIComponent(id)}/modify`, { method: "POST", body: labelIds(change) }); },
    async modifyMessage(id, change) { await call(`/messages/${encodeURIComponent(id)}/modify`, { method: "POST", body: labelIds(change) }); },
    async trashThread(id, restore) { await call(`/threads/${encodeURIComponent(id)}/${restore ? "untrash" : "trash"}`, { method: "POST" }); },
    async send(raw, threadId, once) {
      const body = await call("/messages/send", { once, method: "POST", body: { raw, ...(threadId ? { threadId } : {}) } });
      return { id: String(body.id ?? ""), threadId: String(body.threadId ?? threadId ?? "") };
    },
    async createDraft(raw, threadId) {
      const body = await call("/drafts", { method: "POST", body: { message: { raw, ...(threadId ? { threadId } : {}) } } });
      const message = body.message as { id?: string; threadId?: string } | undefined;
      return { id: String(body.id ?? ""), messageId: String(message?.id ?? ""), threadId: String(message?.threadId ?? "") };
    },
    async draftMessageId(id) {
      return String(((await call(`/drafts/${encodeURIComponent(id)}?format=minimal`)).message as { id?: string } | undefined)?.id ?? "");
    },
    async listDrafts(pageToken) {
      const body = await call(`/drafts?maxResults=100${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`);
      const drafts = (body.drafts as Array<{ id?: string; message?: { id?: string; threadId?: string } }> | undefined) ?? [];
      return { drafts: drafts.filter((draft) => draft.id && draft.message?.id).map((draft) => ({ id: draft.id!, messageId: draft.message!.id!, threadId: draft.message!.threadId ?? "" })),
        nextPageToken: typeof body.nextPageToken === "string" ? body.nextPageToken : null };
    },
    async deleteDraft(id) { await call(`/drafts/${encodeURIComponent(id)}`, { method: "DELETE" }); },
    async trashMessage(id) { await call(`/messages/${encodeURIComponent(id)}/trash`, { method: "POST" }); },
    async attachment(messageId, attachmentId) {
      const body = await call(`/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`);
      return Buffer.from(typeof body.data === "string" ? body.data : "", "base64url");
    },
    history({ startHistoryId, historyTypes = ["messageAdded"], labelId, pageToken }) {
      const params = new URLSearchParams({ startHistoryId, maxResults: "500" });
      for (const type of historyTypes) params.append("historyTypes", type);
      if (labelId) params.set("labelId", labelId);
      if (pageToken) params.set("pageToken", pageToken);
      return call(`/history?${params}`);
    }
  };
}
