import { promises as dns } from "node:dns";
import type { JobApplyMailboxConfig } from "@space/contracts";
import { decodeHtmlEntities } from "../mail-html-text.js";
import { maskPasswordResetLinks } from "../password-reset-mask.js";

// The agent never sees the mailbox credential: the API opens IMAP, searches the mailbox for the messages that match, and hands
// back codes, links or snippets.
export interface MailboxMessageSummary {
  /** IMAP message UID. */
  uid?: number;
  /** Gmail message id, readable in full with the copilot's mail read tool. */
  messageId?: string;
  from: string;
  subject: string;
  receivedAt: string | null;
  snippet: string;
  /** A DMARC aggregate or feedback report (`isMailReport`): mail about the domain, from no person. Set only by readers that see the source. */
  report?: true;
}
export interface MailboxSearchFilter {
  fromContains?: string | null;
  subjectContains?: string | null;
  since?: string | null;
  /** One message by its IMAP UID, any age. */
  uid?: number | null;
}
export interface MailboxReader {
  recent(filter: MailboxSearchFilter & { /** No limit: every match. */ limit?: number }): Promise<MailboxMessageSummary[]>;
  /** Decoded plain text of the matching messages, newest first (bounded). */
  texts(filter: MailboxSearchFilter & { /** No limit: every match. */ limit?: number }): Promise<Array<MailboxMessageSummary & { text: string }>>;
  /** Marks the INBOX messages \Seen and moves them to `folder` (created if missing); never deletes. Only the IMAP reader writes. */
  moveTo?(uids: number[], folder: string): Promise<void>;
  close(): Promise<void>;
}
export interface MailboxFactory {
  open(config: JobApplyMailboxConfig, password: string): Promise<MailboxReader>;
}

const softBreak = /=\r?\n/g;
const qpByte = /=([0-9A-Fa-f]{2})/g;

/** Quoted-printable decoding for the whole source; harmless on 7bit/8bit parts. */
export function decodeQuotedPrintable(text: string): string {
  return text.replace(softBreak, "").replace(qpByte, (_match, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
}

/** Base64 bodies (common for HTML parts) are decoded when a part declares that transfer encoding. */
export function decodeBase64Parts(source: string): string {
  return source.replace(/Content-Transfer-Encoding:\s*base64[\s\S]*?\r?\n\r?\n([A-Za-z0-9+/=\r\n]{40,})/gi, (match, body: string) => {
    try {
      const decoded = Buffer.from(body.replace(/\s+/g, ""), "base64").toString("utf8");
      return decoded.includes("�") ? match : `\n${decoded}\n`;
    } catch {
      return match;
    }
  });
}

export function sourceToText(source: string): string {
  const decoded = decodeQuotedPrintable(decodeBase64Parts(source));
  return decodeHtmlEntities(decoded
    .replace(/<style[\s\S]*?<\/style>/gi, " ") // format: html
    .replace(/<script[\s\S]*?<\/script>/gi, " ") // format: html
    .replace(/<[^>]+>/g, " "))
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

export function extractCode(text: string, pattern: RegExp): string | null {
  const match = text.match(pattern);
  return match ? (match[1] ?? match[0]) : null;
}

/** Links in already-decoded text; `extractLinks` decodes a raw message source first. */
export function extractLinksFromText(decoded: string, urlContains?: string | null): string[] {
  const links = new Set<string>();
  for (const match of decoded.matchAll(/https?:\/\/[^\s"'<>)\]]+/g)) {
    const url = match[0].replace(/[.,;]+$/, "");
    if (!urlContains || url.toLowerCase().includes(urlContains.toLowerCase())) links.add(url);
  }
  return [...links];
}

export function extractLinks(source: string, urlContains?: string | null): string[] {
  return extractLinksFromText(decodeQuotedPrintable(decodeBase64Parts(source)), urlContains);
}

export function matches(summary: { from: string; subject: string }, filter: MailboxSearchFilter): boolean {
  if (filter.fromContains && !summary.from.toLowerCase().includes(filter.fromContains.toLowerCase())) return false;
  if (filter.subjectContains && !summary.subject.toLowerCase().includes(filter.subjectContains.toLowerCase())) return false;
  return true;
}

/** Who and what a DMARC aggregate report looks like before its attachment is seen: Google's sender, or any "Report domain:" subject. */
export function isReportSender(summary: { from: string; subject: string }): boolean {
  // format: mail-header (the report subject of RFC 7489 7.2.1.1)
  return summary.from.trim().toLowerCase() === "noreply-dmarc-support@google.com" || /^\s*report domain:/i.test(summary.subject);
}

/** A DMARC aggregate report (that sender or subject with its .zip/.gz/.xml file) or a multipart/report feedback report (ARF). */
export function isMailReport(summary: { from: string; subject: string }, source: string): boolean {
  const head = (source.split(/\r?\n\r?\n/, 1)[0] ?? "").replace(/\r?\n[ \t]+/g, " ");
  if (/^content-type:\s*multipart\/report\b[^\n]*\breport-type="?feedback-report/im.test(head)) return true;
  // format: mime (the report file of RFC 7489 7.2.1.1)
  return isReportSender(summary) && /\bname\*?=\s*"?[^"\r\n;]*\.(?:zip|gz|xml)\b/i.test(source);
}

/** Gmail's IMAP host resolves to IPv6 first on this host and then times out; connect by A record with SNI. */
export async function resolveImapHost(host: string): Promise<string> {
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return host;
  try {
    const [address] = await dns.resolve4(host);
    return address ?? host;
  } catch {
    return host;
  }
}

export function createImapMailboxFactory(options: { connectTimeoutMs?: number; socketTimeoutMs?: number } = {}): MailboxFactory {
  return {
    async open(config, password) {
      const { ImapFlow } = await import("imapflow");
      const client = new ImapFlow({
        host: await resolveImapHost(config.host),
        port: config.port,
        secure: config.secure,
        auth: { user: config.user, pass: password },
        tls: { servername: config.host },
        logger: false,
        connectionTimeout: options.connectTimeoutMs ?? 20_000,
        greetingTimeout: options.connectTimeoutMs ?? 20_000,
        socketTimeout: options.socketTimeoutMs ?? 60_000
      });
      // API audit 12/11: imapflow emits a socket timeout after connect as 'error'; with no listener it shut the API down. The
      // connection closes and the pending or next command rejects with it.
      client.on("error", () => undefined);
      await client.connect();
      const lock = await client.getMailboxLock("INBOX");
      const scan = async <T>(filter: MailboxSearchFilter & { /** No limit: every match. */ limit?: number }, withSource: boolean,
        map: (summary: MailboxMessageSummary, source: string) => T): Promise<T[]> => {
        const mailbox = client.mailbox;
        const exists = mailbox && typeof mailbox === "object" ? mailbox.exists : 0;
        if (!exists) return [];
        // The server searches the whole mailbox (until 31/10 only its newest 80 messages were read); the newest `limit` matches are fetched.
        const since = filter.since ? new Date(filter.since) : null;
        const query = { ...(since ? { since } : {}), ...(filter.fromContains ? { from: filter.fromContains } : {}),
          ...(filter.subjectContains ? { subject: filter.subjectContains } : {}), ...(filter.uid ? { uid: String(filter.uid) } : {}) };
        const found = await client.search(Object.keys(query).length ? query : { all: true }, { uid: true });
        const uids = (Array.isArray(found) ? found : []).sort((left, right) => right - left).slice(0, filter.limit ?? undefined);
        if (!uids.length) return [];
        const results: Array<{ sortKey: number; value: T }> = [];
        for await (const message of client.fetch(uids.join(","), { uid: true, envelope: true, internalDate: true, source: withSource }, { uid: true })) {
          const envelope = message.envelope;
          const receivedAt = message.internalDate instanceof Date ? message.internalDate.toISOString() : null;
          if (since && receivedAt && new Date(receivedAt) < since) continue;
          const summary: MailboxMessageSummary = {
            uid: message.uid,
            from: envelope?.from?.[0]?.address ?? "",
            subject: envelope?.subject ?? "",
            receivedAt,
            snippet: ""
          };
          if (!matches(summary, filter)) continue;
          const source = withSource && message.source ? maskPasswordResetLinks(message.source.toString("utf8")) : "";
          if (source && isMailReport(summary, source)) summary.report = true;
          results.push({ sortKey: message.uid, value: map(summary, source) });
        }
        return results.sort((left, right) => right.sortKey - left.sortKey).slice(0, filter.limit).map((entry) => entry.value);
      };
      return {
        recent: (filter) => scan(filter, true, (summary, source) => ({ ...summary, snippet: maskPasswordResetLinks(sourceToText(source)).slice(0, 300) })),
        texts: (filter) => scan(filter, true, (summary, source) => ({ ...summary, snippet: maskPasswordResetLinks(sourceToText(source)).slice(0, 300), text: maskPasswordResetLinks(`${sourceToText(source)}\n${extractLinks(source).join("\n")}`) })),
        async moveTo(uids, folder) {
          if (!uids.length) return;
          const range = uids.join(",");
          // The namespace prefix is added by imapflow (Plesk's Dovecot: INBOX.DMARC, Maildir .DMARC); a new folder is subscribed so webmail lists it.
          if ((await client.mailboxCreate(folder))?.created) await client.mailboxSubscribe(folder).catch(() => undefined);
          await client.messageFlagsAdd(range, ["\\Seen"], { uid: true });
          if (client.capabilities.has("MOVE")) {
            if (!await client.messageMove(range, folder, { uid: true })) throw new Error(`IMAP MOVE to ${folder} failed.`);
            return;
          }
          // imapflow's own fallback deletes and expunges even when its COPY failed: copy, check, then only flag (never expunge).
          if (!await client.messageCopy(range, folder, { uid: true })) throw new Error(`IMAP COPY to ${folder} failed.`);
          await client.messageFlagsAdd(range, ["\\Deleted"], { uid: true });
        },
        async close() {
          lock.release();
          await client.logout().catch(() => undefined);
        }
      };
    }
  };
}
