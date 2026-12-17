import { SpaceConflictError } from "@space/runtime";
import type { FreelanceMailboxConfig } from "@space/contracts";
import type { ImapFlow } from "imapflow";
import { GmailMailboxError } from "../job-apply/gmail-mailbox.js";
import { resolveImapHost } from "../job-apply/mailbox.js";
import type { GmailClient, GmailJson } from "./gmail-client.js";

// An IMAP mailbox (public-host's Hestia, operator 14/12, plan clipboard:c9d6Ld3lwEvJ) read through the GmailClient shape, so sync, threads,
// search and the agent's reads stay one path. Only INBOX; every message is its own thread; ids are "<UIDVALIDITY>-<UID>" and the
// history cursor "<UIDVALIDITY>:<last UID>". Space never writes to it: every organize or send call is refused.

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

/** A Gmail search string as an IMAP SEARCH: from/to/subject/newer_than/older_than/after/before/is:unread|starred and free words; other operators and OR'd terms are ignored (a wider match). */
export function imapQuery(q: string | undefined, now = Date.now()): Record<string, unknown> {
  const query: Record<string, unknown> = {};
  const words: string[] = [];
  // IMAP SEARCH has no OR across our fields here: with an OR the from/to/subject terms are dropped (a wider match, never a narrower one).
  const or = /\bOR\b/.test(q ?? "");
  const date = (value: string) => /^\d{9,11}$/.test(value) ? new Date(Number(value) * 1000) : new Date(value.replace(/\//g, "-"));
  for (const token of (q ?? "").replace(/[()]/g, " ").match(/(?:[^\s"]+|"[^"]*")+/g) ?? []) {
    const [, key, raw] = token.match(/^([a-z_]+):(.+)$/i) ?? [];
    const value = raw?.replace(/^"|"$/g, "");
    const age = value?.match(/^(\d+)([dmyh])$/i);
    if (token.startsWith("-") || token === "OR" || token === "AND") continue;
    if (key === "from" || key === "to" || key === "subject") { if (!or) query[key] = value; }
    else if ((key === "newer_than" || key === "older_than") && age) {
      const unit = { h: 3_600_000, d: 86_400_000, m: 30 * 86_400_000, y: 365 * 86_400_000 }[age[2]!.toLowerCase() as "h" | "d" | "m" | "y"];
      query[key === "newer_than" ? "since" : "before"] = new Date(now - Number(age[1]) * unit);
    } else if ((key === "after" || key === "before") && value && !Number.isNaN(date(value).getTime())) query[key === "after" ? "since" : "before"] = date(value);
    else if (key === "is" && value === "unread") query.seen = false;
    else if (key === "is" && value === "starred") query.flagged = true;
    else if (!key) words.push(token.replace(/^"|"$/g, ""));
  }
  if (words.length) query.body = words.join(" ");
  return query;
}

export function createImapMailClient(input: { account: string; config: FreelanceMailboxConfig; password: string; open?: ImapOpen }): GmailClient {
  const { account } = input;
  const open = input.open ?? openImap;
  // shortcut: one IMAP login per call (a sync tick makes a few); keep a connection per account if Dovecot's login rate ever complains.
  async function inbox<T>(work: (client: ImapFlow, validity: string) => Promise<T>): Promise<T> {
    const client = await open(input.config, input.password);
    try {
      const lock = await client.getMailboxLock("INBOX");
      try {
        const mailbox = client.mailbox;
        return await work(client, String(mailbox && typeof mailbox === "object" ? mailbox.uidValidity : 0));
      } finally { lock.release(); }
    } finally { await client.logout().catch(() => undefined); }
  }
  const uidOf = (id: string, validity: string): number => {
    const [v, uid] = id.split("-");
    if (v !== validity || !/^\d+$/.test(uid ?? "")) throw new GmailMailboxError(404, `${account}: the message ${id} is no longer in the mailbox.`);
    return Number(uid);
  };
  const lastUid = (client: ImapFlow) => { const mailbox = client.mailbox; return mailbox && typeof mailbox === "object" ? Math.max(0, Number(mailbox.uidNext) - 1) : 0; };
  const readOnly = async (): Promise<never> => { throw new SpaceConflictError(`${account} is an IMAP mailbox that Space only reads; archive, label, trash, drafts and sending stay in its own webmail.`); };
  // Operator 17/12: read state is the one write (IMAP \Seen), so opening mail lowers the inbox count (708 of 776 unread were IMAP).
  const setSeen = async (id: string, change: { addLabelIds: string[]; removeLabelIds: string[] }): Promise<void> => {
    const labels = [...change.addLabelIds, ...change.removeLabelIds];
    if (!labels.length || labels.some((label) => label !== "UNREAD")) return readOnly();
    await inbox(async (client, validity) => {
      const uid = String(uidOf(id, validity));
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
    const found = await client.fetchOne(String(uid), { uid: true, flags: true, internalDate: true, size: true, headers: true, bodyStructure: true, source: format === "raw" }, { uid: true });
    if (!found) throw new GmailMailboxError(404, `${account}: the message ${id} is no longer in the mailbox.`);
    const flags = found.flags ?? new Set<string>();
    const labelIds = ["INBOX", ...(flags.has("\\Seen") ? [] : ["UNREAD"]), ...(flags.has("\\Flagged") ? ["STARRED"] : [])];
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
  async function search(q: string | undefined, pageToken: string | undefined, maxResults: number, validity: string, client: ImapFlow) {
    const found = await client.search(Object.keys(imapQuery(q)).length ? imapQuery(q) : { all: true }, { uid: true });
    const uids = (Array.isArray(found) ? found : []).sort((left, right) => right - left);
    const offset = Number(pageToken ?? 0) || 0;
    const ids = uids.slice(offset, offset + maxResults).map((uid) => `${validity}-${uid}`);
    return { ids, nextPageToken: offset + maxResults < uids.length ? String(offset + maxResults) : null };
  }
  return {
    profile: () => inbox(async (client, validity) => ({ emailAddress: account, historyId: `${validity}:${lastUid(client)}` })),
    labels: async () => [{ id: "INBOX", name: "INBOX", type: "system" }],
    labelUnread: async (id) => id !== "INBOX" ? null : inbox(async (client) => (await client.status("INBOX", { unseen: true })).unseen ?? null),
    labelThreads: async (id) => id !== "INBOX" ? 0 : inbox(async (client) => (await client.status("INBOX", { messages: true })).messages ?? 0),
    listThreads: async ({ labelIds, q, pageToken, maxResults }) => labelIds?.some((id) => id !== "INBOX") ? { ids: [], nextPageToken: null }
      : inbox((client, validity) => search(q, pageToken, maxResults, validity, client)),
    listMessages: ({ q, pageToken, maxResults }) => inbox((client, validity) => search(q, pageToken, maxResults, validity, client)),
    thread: (id) => inbox(async (client, validity) => {
      const only = await message(client, validity, id, "full");
      return { id, historyId: only.historyId, messages: [only] };
    }),
    message: (id, format) => inbox((client, validity) => message(client, validity, id, format)),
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
    attachment: (messageId, attachmentId) => inbox((client, validity) => bytes(client, uidOf(messageId, validity), attachmentId)),
    listDrafts: async () => ({ drafts: [], nextPageToken: null }),
    modifyThread: setSeen, modifyMessage: setSeen, trashThread: readOnly, trashMessage: readOnly, send: readOnly, createDraft: readOnly, draftMessageId: readOnly, deleteDraft: readOnly
  };
}
