import { createHash } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { SpaceConflictError } from "@space/runtime";
import type { FreelanceMailboxConfig } from "@space/contracts";
import type { FetchQueryObject, ImapFlow } from "imapflow";
import { GmailMailboxError } from "../job-apply/gmail-mailbox.js";
import { resolveImapHost } from "../job-apply/mailbox.js";
import type { GmailClient, GmailJson } from "./gmail-client.js";

// An IMAP mailbox (public-host's Hestia, operator 14/12, plan clipboard:c9d6Ld3lwEvJ) read through the GmailClient shape, so sync, threads,
// search and the agent's reads stay one path. INBOX, and the Archive folder it archives to (operator 22/12); every message is its own thread;
// ids are "<UIDVALIDITY>-<UID>" ("…-archive" in Archive) and the history cursor "<UIDVALIDITY>:<last UID>". Read state and archive are the only
// writes: every other organize or send call is refused.

export type ImapOpen = (config: FreelanceMailboxConfig, password: string) => Promise<ImapFlow>;

const openImap: ImapOpen = async (config, password) => {
  const { ImapFlow } = await import("imapflow");
  const client = new ImapFlow({ host: await resolveImapHost(config.host), port: config.port, secure: config.secure, auth: { user: config.user, pass: password },
    tls: { servername: config.host }, logger: false, connectionTimeout: 20_000, greetingTimeout: 20_000, socketTimeout: 60_000 });
  // A socket timeout after connect is emitted as 'error'; with no listener it would stop the API (API audit 12/11).
  client.on("error", () => undefined);
  await client.connect();
  return client;
};

type Node = { part?: string; type?: string; parameters?: Record<string, string>; disposition?: string; dispositionParameters?: Record<string, string>; size?: number; childNodes?: Node[] };

/** RFC 2047 encoded words (=?charset?B|Q?...?=) in a header value, decoded. */
export function decodeWords(value: string): string {
  return value.replace(/\?=\s+=\?/g, "?==?").replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (whole, charset: string, encoding: string, text: string) => {
    try {
      const bytes = encoding.toUpperCase() === "B" ? Buffer.from(text, "base64")
        : Buffer.from(text.replace(/_/g, " ").replace(/=([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))), "latin1");
      return new TextDecoder(charset.toLowerCase()).decode(bytes);
    } catch { return whole; }
  });
}

/** The raw header block as Gmail's payload.headers (unfolded, encoded words decoded). */
export function headerList(raw: string): Array<{ name: string; value: string }> {
  return raw.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/).map((line) => line.match(/^([!-9;-~]+):\s?(.*)$/)).filter((match): match is RegExpMatchArray => Boolean(match))
    .map((match) => ({ name: match[1]!, value: decodeWords(match[2]!) }));
}

type ImapTerms = Record<string, unknown>;
const bothTerms = (left: ImapTerms[], right: ImapTerms[]) => left.flatMap((one) => right.map((two) => ({ ...one, ...two, ...(one.body && two.body ? { body: `${one.body} ${two.body}` } : {}) })));

/** One Gmail term as IMAP SEARCH terms; {} (every mail) for an operator IMAP cannot answer: a wider match, never a narrower one. */
function imapTerm(token: string, now: number): ImapTerms {
  const [, name, raw] = token.match(/^([a-z_]+):(.+)$/i) ?? [];
  const key = name?.toLowerCase();
  const value = (raw ?? token).replace(/^"|"$/g, "");
  if (!key) return { body: value };
  if (["from", "to", "cc", "bcc", "subject"].includes(key)) return { [key]: value };
  const age = value.match(/^(\d+)([dmyh])$/i);
  if ((key === "newer_than" || key === "older_than") && age) {
    const unit = { h: 3_600_000, d: 86_400_000, m: 30 * 86_400_000, y: 365 * 86_400_000 }[age[2]!.toLowerCase() as "h" | "d" | "m" | "y"];
    return { [key === "newer_than" ? "since" : "before"]: new Date(now - Number(age[1]) * unit) };
  }
  const date = /^\d{9,11}$/.test(value) ? new Date(Number(value) * 1000) : new Date(value.replace(/\//g, "-"));
  if ((key === "after" || key === "before") && !Number.isNaN(date.getTime())) return { [key === "after" ? "since" : "before"]: date };
  if (key === "is" && value === "unread") return { seen: false };
  if (key === "is" && value === "starred") return { flagged: true };
  return {};
}

/**
 * A Gmail search string as an IMAP SEARCH: from/to/cc/bcc/subject/newer_than/older_than/after/before/is:unread|starred, free words, OR, {any of},
 * (all of) and subject:(…); other operators and negations match every mail. Until 22/12 a {from:x to:x} was searched as words in the bodies: nothing found.
 */
export function imapQuery(q: string | undefined, now = Date.now()): ImapTerms {
  const tokens = (q ?? "").match(/-?[a-z_]+:(?=[({])|-?[({]|[)}]|(?:"[^"]*"|[^\s"(){}])+/gi) ?? [];
  let at = 0;
  // Every group is read as the alternatives any of which may match; `prefix` is the operator before a group (subject:).
  function group(close: string | null, prefix: string): ImapTerms[] {
    const parts: ImapTerms[][] = [];
    let or = false;
    while (at < tokens.length) {
      const token = tokens[at++]!;
      if (token === ")" || token === "}") { if (close) break; continue; }
      if (token === "OR") { or = true; continue; }
      if (token === "AND") continue;
      const negated = token.startsWith("-");
      const word = negated ? token.slice(1) : token;
      const field = /^[a-z_]+:$/i.test(word) && /^[({]$/.test(tokens[at] ?? "") ? word : null;
      const opened = field ? tokens[at++]! : word;
      const read = opened === "(" || opened === "{" ? group(opened === "(" ? ")" : "}", field ?? prefix) : [imapTerm(/^[a-z_]+:/i.test(word) ? word : prefix + word, now)];
      const part = negated ? [{}] : read;
      if (or && parts.length) parts.push([...parts.pop()!, ...part]); else parts.push(part);
      or = false;
    }
    return close === "}" && parts.length ? parts.flat() : parts.reduce(bothTerms, [{}]);
  }
  const any = group(null, "");
  if (any.some((terms) => !Object.keys(terms).length)) return {};
  return any.length === 1 ? any[0]! : { or: any };
}

const ARCHIVE = "Archive";
const ARCHIVED_ID = "-archive";

/** How long an unused login stays open; the sync asks every minute, so each mailbox keeps one. */
const IMAP_IDLE_MS = 5 * 60_000;
/** A re-SELECT is one round trip; a login that has not answered by now was dropped without a word. */
const IMAP_RESELECT_MS = 5_000;

type IdleLogin = { client: ImapFlow; selectedAt: number; close: NodeJS.Timeout };
/** Open logins between calls, by mailbox and password; one shared by every client of the service. */
export type ImapPool = Map<string, IdleLogin[]>;

export function createImapMailClient(input: { account: string; config: FreelanceMailboxConfig; password: string; open?: ImapOpen; pool?: ImapPool;
  /** The id a mail got when Space last moved it. */ movedTo?: (id: string) => Promise<string | null> }): GmailClient {
  const { account } = input;
  const open = input.open ?? openImap;
  // 22/12: a login is ~14 round trips (3.5 s to public-host) and every call made its own, so the mail list took 15 s. Calls take an open
  // login from the pool, parallel ones each their own (one shared login made a page of threads slower).
  const key = createHash("sha256").update(JSON.stringify([input.config, input.password])).digest("hex");
  const pool: ImapPool = input.pool ?? new Map();
  const idle = pool.get(key) ?? [];
  pool.set(key, idle);
  const createdAt = Date.now();
  async function login(): Promise<{ client: ImapFlow; selectedAt: number }> {
    let one = idle.pop();
    for (; one; one = idle.pop()) {
      clearTimeout(one.close);
      if (one.client.usable !== false) break;
    }
    if (one && one.selectedAt > createdAt) return one;
    const selectedAt = Date.now();
    if (one) {
      // An older SELECT does not know the mail that came since (uidNext).
      const { client } = one;
      if (await Promise.race([client.mailboxOpen("INBOX").catch(() => null), wait(IMAP_RESELECT_MS, null, { ref: false })])) return { client, selectedAt };
      client.close();
    }
    return { client: await open(input.config, input.password), selectedAt };
  }
  async function inbox<T>(work: (client: ImapFlow, validity: string) => Promise<T>, folder = "INBOX"): Promise<T> {
    const { client, selectedAt } = await login();
    try {
      const lock = await client.getMailboxLock(folder);
      try {
        const mailbox = client.mailbox;
        return await work(client, String(mailbox && typeof mailbox === "object" ? mailbox.uidValidity : 0));
      } finally { lock.release(); }
    } finally {
      const one: IdleLogin = { client, selectedAt, close: setTimeout(() => {
        idle.splice(idle.indexOf(one), 1);
        void client.logout().catch(() => undefined);
      }, IMAP_IDLE_MS).unref() };
      idle.push(one);
    }
  }
  const uidOf = (id: string, validity: string): number => {
    const [v, uid] = id.split("-");
    if (v !== validity || !/^\d+$/.test(uid ?? "")) throw new GmailMailboxError(404, `${account}: the message ${id} is no longer in the mailbox.`);
    return Number(uid);
  };
  const lastUid = (client: ImapFlow) => { const mailbox = client.mailbox; return mailbox && typeof mailbox === "object" ? Math.max(0, Number(mailbox.uidNext) - 1) : 0; };
  const readOnly = async (): Promise<never> => { throw new SpaceConflictError(`${account} is an IMAP mailbox that Space only reads and archives; labels, trash, drafts and sending stay in its own webmail.`); };
  const missing = (error: unknown) => Boolean((error as { mailboxMissing?: boolean } | null)?.mailboxMissing);
  /** Work on one mail in the folder it is in: a mail Space moved is followed by its old id. */
  async function withMail<T>(id: string, work: (client: ImapFlow, validity: string, id: string) => Promise<T>): Promise<T> {
    try {
      return await inbox((client, validity) => work(client, validity, id), id.endsWith(ARCHIVED_ID) ? ARCHIVE : "INBOX");
    } catch (error) {
      const gone = error instanceof GmailMailboxError && error.status === 404;
      const moved = gone ? await input.movedTo?.(id) : null;
      if (moved && moved !== id) return withMail(moved, work);
      throw error;
    }
  }
  async function fetched(client: ImapFlow, uid: number, id: string, query: FetchQueryObject) {
    const read = () => client.fetchOne(String(uid), query, { uid: true });
    let found = await read();
    // Another login listed it after this one's SELECT: a NOOP shows it here, or the sync would skip it as deleted.
    if (!found) { await client.noop(); found = await read(); }
    if (!found) throw new GmailMailboxError(404, `${account}: the message ${id} is no longer in the mailbox.`);
    return found;
  }
  /** Moves a mail and answers its new id. Only with MOVE: imapflow's fallback deletes even when its copy failed. */
  async function move(id: string, folder: string, suffix: string): Promise<string> {
    return withMail(id, async (client, validity, id) => {
      const { uid } = await fetched(client, uidOf(id, validity), id, { uid: true });
      if (id.endsWith(ARCHIVED_ID) === (folder === ARCHIVE)) return id;
      if (!client.capabilities.has("MOVE")) throw new GmailMailboxError(501, `${account}: its server cannot move mail (no IMAP MOVE); nothing was changed.`);
      if ((await client.mailboxCreate(folder))?.created) await client.mailboxSubscribe(folder).catch(() => undefined);
      const moved = await client.messageMove(String(uid), folder, { uid: true });
      const to = moved ? moved.uidMap?.get(uid) : undefined;
      if (!moved || !to) throw new GmailMailboxError(502, `${account}: the server did not confirm the move of ${id} to ${folder}.`);
      return `${moved.uidValidity}-${to}${suffix}`;
    });
  }
  // Operator 17/12: read state is the one write (IMAP \Seen), so opening mail lowers the inbox count (708 of 776 unread were IMAP).
  const setSeen = async (id: string, change: { addLabelIds: string[]; removeLabelIds: string[] }): Promise<string | void> => {
    const labels = [...change.addLabelIds, ...change.removeLabelIds];
    // Operator 22/12 («ναι σε όλα»): archive moves the mail to the Archive folder and back, never deletes it.
    if (labels.length === 1 && labels[0] === "INBOX") return change.removeLabelIds.length ? move(id, ARCHIVE, ARCHIVED_ID) : move(id, "INBOX", "");
    if (!labels.length || labels.some((label) => label !== "UNREAD")) return readOnly();
    await withMail(id, async (client, validity, id) => {
      const uid = String((await fetched(client, uidOf(id, validity), id, { uid: true })).uid);
      if (change.removeLabelIds.includes("UNREAD")) await client.messageFlagsAdd(uid, ["\\Seen"], { uid: true });
      else await client.messageFlagsRemove(uid, ["\\Seen"], { uid: true });
    });
  };
  async function bytes(client: ImapFlow, uid: number, part: string, maxBytes?: number): Promise<Buffer> {
    const { content } = await client.download(String(uid), part, { uid: true, ...(maxBytes ? { maxBytes } : {}) });
    const chunks: Buffer[] = [];
    for await (const chunk of content) chunks.push(Buffer.from(chunk as Buffer));
    return Buffer.concat(chunks);
  }
  // imapflow decodes the transfer encoding and turns a text part's charset into UTF-8.
  const text = async (client: ImapFlow, uid: number, part: string, maxBytes?: number) => (await bytes(client, uid, part, maxBytes)).toString("utf8");
  async function message(client: ImapFlow, validity: string, id: string, format: "metadata" | "full" | "raw"): Promise<GmailJson> {
    const uid = uidOf(id, validity);
    const found = await fetched(client, uid, id, { uid: true, flags: true, internalDate: true, size: true, headers: true, bodyStructure: true, source: format === "raw" });
    const flags = found.flags ?? new Set<string>();
    const labelIds = [...(id.endsWith(ARCHIVED_ID) ? [] : ["INBOX"]), ...(flags.has("\\Seen") ? [] : ["UNREAD"]), ...(flags.has("\\Flagged") ? ["STARRED"] : [])];
    const internal = found.internalDate instanceof Date ? found.internalDate : new Date(String(found.internalDate ?? Date.now()));
    const base = { id, threadId: id, labelIds, internalDate: String(internal.getTime()), sizeEstimate: found.size ?? 0, historyId: `${validity}:${uid}` };
    if (format === "raw") return { ...base, raw: Buffer.from(found.source ?? "").toString("base64url") };
    const headers = headerList(found.headers?.toString("utf8") ?? "");
    const texts: Array<{ node: Node; part: string }> = [];
    const attachments: Node[] = [];
    const walk = (node: Node | undefined) => {
      if (!node) return;
      if (node.childNodes?.length) { node.childNodes.forEach(walk); return; }
      const type = (node.type ?? "text/plain").toLowerCase();
      if ((type === "text/plain" || type === "text/html") && node.disposition !== "attachment") texts.push({ node, part: node.part ?? "1" });
      else attachments.push(node);
    };
    walk(found.bodyStructure as Node | undefined);
    const plain = texts.find((entry) => entry.node.type?.toLowerCase() !== "text/html") ?? texts[0];
    const snippetSource = plain ? await text(client, uid, plain.part, 8_192).catch(() => "") : "";
    const snippet = snippetSource.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
    if (format === "metadata") return { ...base, snippet, payload: { mimeType: String((found.bodyStructure as Node | undefined)?.type ?? "text/plain"), headers } };
    const parts: GmailJson[] = [];
    for (const entry of texts) parts.push({ partId: entry.part, mimeType: entry.node.type?.toLowerCase(), filename: "", headers: [], body: { size: entry.node.size ?? 0, data: Buffer.from(await text(client, uid, entry.part), "utf8").toString("base64url") } });
    for (const node of attachments) {
      parts.push({ partId: node.part ?? "1", mimeType: node.type?.toLowerCase() ?? "application/octet-stream", filename: decodeWords(node.dispositionParameters?.filename ?? node.parameters?.name ?? ""), headers: [],
        body: { size: node.size ?? 0, attachmentId: node.part ?? "1" } });
    }
    return { ...base, snippet, payload: { mimeType: "multipart/mixed", headers, parts } };
  }
  /** INBOX only, or like Gmail without a label also what was archived, INBOX first. */
  async function search(q: string | undefined, pageToken: string | undefined, maxResults: number, inboxOnly: boolean) {
    const query = imapQuery(q);
    const inFolder = (folder: string, suffix: string) => inbox(async (client, validity) => {
      const found = await client.search(Object.keys(query).length ? query : { all: true }, { uid: true });
      return (Array.isArray(found) ? found : []).sort((left, right) => right - left).map((uid) => `${validity}-${uid}${suffix}`);
    }, folder);
    const all = await inFolder("INBOX", "");
    // No Archive folder until the first archive.
    if (!inboxOnly) all.push(...await inFolder(ARCHIVE, ARCHIVED_ID).catch((error: unknown) => { if (missing(error)) return []; throw error; }));
    const offset = Number(pageToken ?? 0) || 0;
    return { ids: all.slice(offset, offset + maxResults), nextPageToken: offset + maxResults < all.length ? String(offset + maxResults) : null };
  }
  return {
    profile: () => inbox(async (client, validity) => ({ emailAddress: account, historyId: `${validity}:${lastUid(client)}` })),
    labels: async () => [{ id: "INBOX", name: "INBOX", type: "system" }],
    labelCounts: async (id) => id !== "INBOX" ? null : inbox(async (client) => {
      const { unseen, messages } = await client.status("INBOX", { unseen: true, messages: true });
      return unseen === undefined || messages === undefined ? null : { unread: unseen, total: messages };
    }),
    labelThreads: async (id) => id !== "INBOX" ? 0 : inbox(async (client) => (await client.status("INBOX", { messages: true })).messages ?? 0),
    listThreads: async ({ labelIds, q, pageToken, maxResults }) => labelIds?.some((id) => id !== "INBOX") ? { ids: [], nextPageToken: null }
      : search(q, pageToken, maxResults, Boolean(labelIds?.length)),
    listMessages: ({ q, pageToken, maxResults }) => search(q, pageToken, maxResults, false),
    thread: (id, format) => withMail(id, async (client, validity, id) => {
      const only = await message(client, validity, id, format);
      return { id, historyId: only.historyId, messages: [only] };
    }),
    message: (id, format) => withMail(id, (client, validity, id) => message(client, validity, id, format)),
    sendAs: async () => [{ email: account.toLowerCase(), name: "", isDefault: true }],
    history: ({ startHistoryId }) => inbox(async (client, validity) => {
      const [v, from] = startHistoryId.split(":");
      const latest = lastUid(client);
      // A new UIDVALIDITY renumbered the mailbox: follow from now on (the ids of the old numbering are gone).
      if (v !== validity || !/^\d+$/.test(from ?? "")) return { history: [], historyId: `${validity}:${latest}` };
      const found = latest > Number(from) ? await client.search({ uid: `${Number(from) + 1}:*` }, { uid: true }) : [];
      const uids = (Array.isArray(found) ? found : []).filter((uid) => uid > Number(from)).sort((left, right) => left - right);
      return { history: uids.length ? [{ id: `${validity}:${uids.at(-1)}`, messagesAdded: uids.map((uid) => ({ message: { id: `${validity}-${uid}`, threadId: `${validity}-${uid}`, labelIds: ["INBOX"] } })) }] : [],
        historyId: `${validity}:${Math.max(latest, uids.at(-1) ?? 0)}` };
    }),
    attachment: (messageId, attachmentId) => withMail(messageId, (client, validity, id) => bytes(client, uidOf(id, validity), attachmentId)),
    listDrafts: async () => ({ drafts: [], nextPageToken: null }),
    modifyThread: setSeen, modifyMessage: async (id, change) => { await setSeen(id, change); }, trashThread: readOnly, trashMessage: readOnly, send: readOnly, createDraft: readOnly, draftMessageId: readOnly, deleteDraft: readOnly
  };
}
