import type { NousContactCategory, NousContactMessage, NousContactSource } from "@space/contracts";
import { createSpacePgPool, type PgPoolLike } from "./space-store.js";

// Nous «Επαφές» (migration 0431, plan clipboard:D-VJNPQKyV41). Companies, domains and addresses are class A: a company row goes only when the
// operator merges it into another. Message links are Gmail metadata the sync writes once per (account, message, address).
export interface NousContactCompanyRow {
  id: string; name: string; category: NousContactCategory; pinned: boolean; note: string | null; source: NousContactSource; createdAt: string; updatedAt: string;
}
export interface NousContactAddressRow {
  address: string; name: string | null; role: string | null; note: string | null; companyId: string | null; manual: boolean; createdAt: string; updatedAt: string;
}
export interface NousContactMessageRow extends NousContactMessage { address: string; rfcMessageId: string | null }
export interface NousContactAddressStats { address: string; messagesIn: number; messagesOut: number; firstAt: string | null; lastAt: string | null }
export interface NousContactSyncRow {
  account: string; historyId: string | null; lastSyncedAt: string | null; lastError: string | null; failures: number;
}
export interface NousContactBackfillRow { target: string; pageToken: string | null; done: boolean }

/** Messages per page of one address (a technical bound): the next page is read with `before` (the last row's cursor). */
export const NOUS_CONTACT_MESSAGES_PAGE = 100;
export const nousContactCursor = (row: Pick<NousContactMessage, "sentAt" | "account" | "messageId">) => `${row.sentAt}|${row.account}|${row.messageId}`;
/** A cursor's parts (the account between the first and the last bar), null when it does not parse. */
export function nousContactParseCursor(cursor: string | undefined): { sentAt: string; account: string; messageId: string } | null {
  if (!cursor) return null;
  const [first, last] = [cursor.indexOf("|"), cursor.lastIndexOf("|")];
  const time = first > 0 ? Date.parse(cursor.slice(0, first)) : NaN;
  if (last <= first || Number.isNaN(time)) return null;
  return { sentAt: new Date(time).toISOString(), account: cursor.slice(first + 1, last), messageId: cursor.slice(last + 1) };
}

export interface NousContactsRepository {
  companies(owner: string): Promise<NousContactCompanyRow[]>;
  domains(owner: string): Promise<Array<{ domain: string; companyId: string }>>;
  addresses(owner: string): Promise<NousContactAddressRow[]>;
  /** Per outside address, over the mail of `accounts` only: messages in and out (a message seen in two of our accounts counts once), first and last. */
  stats(owner: string, accounts: string[]): Promise<NousContactAddressStats[]>;
  /**
   * One address's messages in `accounts` only, newest first, one row per message (the copy in one account), `before` a cursor from `nousContactCursor`
   * (a cursor that does not parse reads from the newest).
   */
  messages(owner: string, address: string, accounts: string[], before?: string, limit?: number): Promise<NousContactMessageRow[]>;
  putCompany(owner: string, row: NousContactCompanyRow): Promise<void>;
  /** Maps a domain to a company; `replace` false keeps a domain another company already holds. True when the domain now maps to it. */
  putDomain(owner: string, domain: string, companyId: string, replace: boolean): Promise<boolean>;
  /** A merge: every domain and address of `from` moves to `to`, then `from` is deleted. */
  mergeCompany(owner: string, from: string, to: string): Promise<void>;
  putAddress(owner: string, row: NousContactAddressRow): Promise<void>;
  addMessages(owner: string, rows: NousContactMessageRow[]): Promise<number>;
  sync(owner: string, account: string): Promise<NousContactSyncRow | null>;
  putSync(owner: string, row: NousContactSyncRow): Promise<void>;
  syncAll(owner: string): Promise<NousContactSyncRow[]>;
  /** Owners who opened Contacts once (their sync rows): the periodic sync reads only their mailboxes. */
  syncOwners(): Promise<string[]>;
  backfills(owner: string, account: string): Promise<NousContactBackfillRow[]>;
  putBackfill(owner: string, account: string, row: NousContactBackfillRow): Promise<void>;
  dispose(): Promise<void>;
}

const messageKey = (row: NousContactMessageRow) => row.rfcMessageId || `${row.account}:${row.messageId}`;
// Code-unit order, as COLLATE "C" in Postgres.
const codeOrder = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const byNewest = (a: Pick<NousContactMessageRow, "sentAt" | "account" | "messageId">, b: Pick<NousContactMessageRow, "sentAt" | "account" | "messageId">) =>
  Date.parse(b.sentAt) - Date.parse(a.sentAt) || codeOrder(b.account, a.account) || codeOrder(b.messageId, a.messageId);

export class InMemoryNousContactsRepository implements NousContactsRepository {
  private companyRows = new Map<string, NousContactCompanyRow>();
  private domainRows = new Map<string, string>();
  private addressRows = new Map<string, NousContactAddressRow>();
  private messageRows = new Map<string, NousContactMessageRow>();
  private syncRows = new Map<string, NousContactSyncRow>();
  private backfillRows = new Map<string, NousContactBackfillRow>();
  private of<T>(map: Map<string, T>, owner: string): T[] { return [...map.entries()].filter(([key]) => key.startsWith(`${owner}\n`)).map(([, row]) => structuredClone(row)); }
  async companies(owner: string) { return this.of(this.companyRows, owner); }
  async domains(owner: string) {
    return [...this.domainRows.entries()].filter(([key]) => key.startsWith(`${owner}\n`)).map(([key, companyId]) => ({ domain: key.slice(owner.length + 1), companyId }));
  }
  async addresses(owner: string) { return this.of(this.addressRows, owner); }
  async stats(owner: string, accounts: string[]) {
    const per = new Map<string, { in: Set<string>; out: Set<string>; first: string; last: string }>();
    for (const row of this.of(this.messageRows, owner).filter((message) => accounts.includes(message.account))) {
      const entry = per.get(row.address) ?? { in: new Set(), out: new Set(), first: row.sentAt, last: row.sentAt };
      (row.direction === "IN" ? entry.in : entry.out).add(messageKey(row));
      if (row.sentAt < entry.first) entry.first = row.sentAt;
      if (row.sentAt > entry.last) entry.last = row.sentAt;
      per.set(row.address, entry);
    }
    return [...per.entries()].map(([address, entry]) => ({ address, messagesIn: entry.in.size, messagesOut: entry.out.size, firstAt: entry.first, lastAt: entry.last }));
  }
  async messages(owner: string, address: string, accounts: string[], before?: string, limit = NOUS_CONTACT_MESSAGES_PAGE) {
    const seen = new Set<string>();
    const cursor = nousContactParseCursor(before);
    return this.of(this.messageRows, owner).filter((row) => row.address === address && accounts.includes(row.account)).sort((a, b) => codeOrder(a.account, b.account))
      .filter((row) => { const key = messageKey(row); if (seen.has(key)) return false; seen.add(key); return true; })
      .filter((row) => !cursor || byNewest(row, cursor) > 0).sort(byNewest).slice(0, limit);
  }
  async putCompany(owner: string, row: NousContactCompanyRow) { this.companyRows.set(`${owner}\n${row.id}`, structuredClone(row)); }
  async putDomain(owner: string, domain: string, companyId: string, replace: boolean) {
    const key = `${owner}\n${domain}`;
    if (!replace && this.domainRows.has(key)) return this.domainRows.get(key) === companyId;
    this.domainRows.set(key, companyId);
    return true;
  }
  async mergeCompany(owner: string, from: string, to: string) {
    for (const [key, companyId] of this.domainRows) if (key.startsWith(`${owner}\n`) && companyId === from) this.domainRows.set(key, to);
    for (const [key, row] of this.addressRows) if (key.startsWith(`${owner}\n`) && row.companyId === from) this.addressRows.set(key, { ...row, companyId: to });
    this.companyRows.delete(`${owner}\n${from}`);
  }
  async putAddress(owner: string, row: NousContactAddressRow) { this.addressRows.set(`${owner}\n${row.address}`, structuredClone(row)); }
  async addMessages(owner: string, rows: NousContactMessageRow[]) {
    let added = 0;
    for (const row of rows) {
      const key = `${owner}\n${row.account}\n${row.messageId}\n${row.address}`;
      if (this.messageRows.has(key)) continue;
      this.messageRows.set(key, structuredClone(row));
      added += 1;
    }
    return added;
  }
  async sync(owner: string, account: string) { const row = this.syncRows.get(`${owner}\n${account}`); return row ? structuredClone(row) : null; }
  async putSync(owner: string, row: NousContactSyncRow) { this.syncRows.set(`${owner}\n${row.account}`, structuredClone(row)); }
  async syncAll(owner: string) { return this.of(this.syncRows, owner); }
  async syncOwners() { return [...new Set([...this.syncRows.keys()].map((key) => key.split("\n")[0]!))]; }
  async backfills(owner: string, account: string) {
    return [...this.backfillRows.entries()].filter(([key]) => key.startsWith(`${owner}\n${account}\n`)).map(([, row]) => structuredClone(row));
  }
  async putBackfill(owner: string, account: string, row: NousContactBackfillRow) { this.backfillRows.set(`${owner}\n${account}\n${row.target}`, structuredClone(row)); }
  async dispose() {}
}

const iso = (value: Date | string | null) => value === null ? null : new Date(value).toISOString();
interface CompanyRow { id: string; name: string; category: string; pinned: boolean; note: string | null; source: string; created_at: Date | string; updated_at: Date | string }
interface AddressRow { address: string; name: string | null; role: string | null; note: string | null; company_id: string | null; manual: boolean; created_at: Date | string; updated_at: Date | string }
interface MessageRow { account: string; message_id: string; address: string; thread_id: string; direction: string; subject: string; from_address: string; rfc_message_id: string | null; sent_at: Date | string }
interface SyncRow { account: string; history_id: string | null; last_synced_at: Date | string | null; last_error: string | null; failures: number }
const MESSAGE_KEY_SQL = "COALESCE(rfc_message_id, account || ':' || message_id)";
const fromMessage = (row: MessageRow): NousContactMessageRow => ({
  account: row.account, messageId: row.message_id, address: row.address, threadId: row.thread_id, direction: row.direction === "OUT" ? "OUT" : "IN",
  subject: row.subject, from: row.from_address, rfcMessageId: row.rfc_message_id, sentAt: iso(row.sent_at)!
});

export class PostgresNousContactsRepository implements NousContactsRepository {
  constructor(private readonly pool: PgPoolLike) {}
  static fromConnectionString(url: string) { return new PostgresNousContactsRepository(createSpacePgPool(url, { max: 2 })); }
  async companies(owner: string) {
    const result = await this.pool.query<CompanyRow>("SELECT id, name, category, pinned, note, source, created_at, updated_at FROM nous_contact_companies WHERE owner_user_id = $1", [owner]);
    return result.rows.map((row) => ({ id: row.id, name: row.name, category: row.category as NousContactCategory, pinned: row.pinned, note: row.note,
      source: row.source as NousContactSource, createdAt: iso(row.created_at)!, updatedAt: iso(row.updated_at)! }));
  }
  async domains(owner: string) {
    const result = await this.pool.query<{ domain: string; company_id: string }>("SELECT domain, company_id FROM nous_contact_domains WHERE owner_user_id = $1", [owner]);
    return result.rows.map((row) => ({ domain: row.domain, companyId: row.company_id }));
  }
  async addresses(owner: string) {
    const result = await this.pool.query<AddressRow>("SELECT address, name, role, note, company_id, manual, created_at, updated_at FROM nous_contact_addresses WHERE owner_user_id = $1", [owner]);
    return result.rows.map((row) => ({ address: row.address, name: row.name, role: row.role, note: row.note, companyId: row.company_id, manual: row.manual,
      createdAt: iso(row.created_at)!, updatedAt: iso(row.updated_at)! }));
  }
  async stats(owner: string, accounts: string[]) {
    if (!accounts.length) return [];
    const result = await this.pool.query<{ address: string; messages_in: string; messages_out: string; first_at: Date | string; last_at: Date | string }>(
      `SELECT address, COUNT(DISTINCT ${MESSAGE_KEY_SQL}) FILTER (WHERE direction = 'IN') AS messages_in, COUNT(DISTINCT ${MESSAGE_KEY_SQL}) FILTER (WHERE direction = 'OUT') AS messages_out,
         MIN(sent_at) AS first_at, MAX(sent_at) AS last_at FROM nous_contact_messages WHERE owner_user_id = $1 AND account = ANY($2::text[]) GROUP BY address`, [owner, accounts]);
    return result.rows.map((row) => ({ address: row.address, messagesIn: Number(row.messages_in), messagesOut: Number(row.messages_out), firstAt: iso(row.first_at), lastAt: iso(row.last_at) }));
  }
  async messages(owner: string, address: string, accounts: string[], before?: string, limit = NOUS_CONTACT_MESSAGES_PAGE) {
    if (!accounts.length) return [];
    const cursor = nousContactParseCursor(before);
    const result = await this.pool.query<MessageRow>(
      `SELECT * FROM (SELECT DISTINCT ON (${MESSAGE_KEY_SQL}) account, message_id, address, thread_id, direction, subject, from_address, rfc_message_id, sent_at
         FROM nous_contact_messages WHERE owner_user_id = $1 AND address = $2 AND account = ANY($3::text[]) ORDER BY ${MESSAGE_KEY_SQL}, account COLLATE "C") AS one
       WHERE ($4::timestamptz IS NULL OR (sent_at, account COLLATE "C", message_id COLLATE "C") < ($4::timestamptz, $5::text COLLATE "C", $6::text COLLATE "C"))
       ORDER BY sent_at DESC, account COLLATE "C" DESC, message_id COLLATE "C" DESC LIMIT $7`,
      [owner, address, accounts, cursor?.sentAt ?? null, cursor?.account ?? null, cursor?.messageId ?? null, limit]);
    return result.rows.map(fromMessage);
  }
  async putCompany(owner: string, row: NousContactCompanyRow) {
    await this.pool.query(`INSERT INTO nous_contact_companies (owner_user_id, id, name, category, pinned, note, source, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      ON CONFLICT (owner_user_id, id) DO UPDATE SET name = EXCLUDED.name, category = EXCLUDED.category, pinned = EXCLUDED.pinned, note = EXCLUDED.note, source = EXCLUDED.source, updated_at = EXCLUDED.updated_at`,
    [owner, row.id, row.name, row.category, row.pinned, row.note, row.source, row.createdAt, row.updatedAt]);
  }
  async putDomain(owner: string, domain: string, companyId: string, replace: boolean) {
    const result = await this.pool.query<{ company_id: string }>(`INSERT INTO nous_contact_domains (owner_user_id, domain, company_id) VALUES ($1,$2,$3)
      ON CONFLICT (owner_user_id, domain) DO ${replace ? "UPDATE SET company_id = EXCLUDED.company_id" : "UPDATE SET company_id = nous_contact_domains.company_id"} RETURNING company_id`, [owner, domain, companyId]);
    return result.rows[0]?.company_id === companyId;
  }
  async mergeCompany(owner: string, from: string, to: string) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("UPDATE nous_contact_domains SET company_id = $3 WHERE owner_user_id = $1 AND company_id = $2", [owner, from, to]);
      await client.query("UPDATE nous_contact_addresses SET company_id = $3, updated_at = now() WHERE owner_user_id = $1 AND company_id = $2", [owner, from, to]);
      await client.query("DELETE FROM nous_contact_companies WHERE owner_user_id = $1 AND id = $2", [owner, from]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      (client as { release?: () => void }).release?.();
    }
  }
  async putAddress(owner: string, row: NousContactAddressRow) {
    await this.pool.query(`INSERT INTO nous_contact_addresses (owner_user_id, address, name, role, note, company_id, manual, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      ON CONFLICT (owner_user_id, address) DO UPDATE SET name = EXCLUDED.name, role = EXCLUDED.role, note = EXCLUDED.note, company_id = EXCLUDED.company_id, manual = EXCLUDED.manual, updated_at = EXCLUDED.updated_at`,
    [owner, row.address, row.name, row.role, row.note, row.companyId, row.manual, row.createdAt, row.updatedAt]);
  }
  async addMessages(owner: string, rows: NousContactMessageRow[]) {
    if (!rows.length) return 0;
    const result = await this.pool.query(`INSERT INTO nous_contact_messages (owner_user_id, account, message_id, address, thread_id, direction, subject, from_address, rfc_message_id, sent_at)
      SELECT $1, * FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[], $10::timestamptz[])
      ON CONFLICT (owner_user_id, account, message_id, address) DO NOTHING`,
    [owner, rows.map((row) => row.account), rows.map((row) => row.messageId), rows.map((row) => row.address), rows.map((row) => row.threadId), rows.map((row) => row.direction),
      rows.map((row) => row.subject), rows.map((row) => row.from), rows.map((row) => row.rfcMessageId), rows.map((row) => row.sentAt)]);
    return result.rowCount ?? 0;
  }
  private fromSync(row: SyncRow): NousContactSyncRow {
    return { account: row.account, historyId: row.history_id, lastSyncedAt: iso(row.last_synced_at), lastError: row.last_error, failures: row.failures };
  }
  async sync(owner: string, account: string) {
    const result = await this.pool.query<SyncRow>("SELECT account, history_id, last_synced_at, last_error, failures FROM nous_contact_sync WHERE owner_user_id = $1 AND account = $2", [owner, account]);
    return result.rows[0] ? this.fromSync(result.rows[0]) : null;
  }
  async putSync(owner: string, row: NousContactSyncRow) {
    await this.pool.query(`INSERT INTO nous_contact_sync (owner_user_id, account, history_id, last_synced_at, last_error, failures, updated_at) VALUES ($1,$2,$3,$4,$5,$6,now())
      ON CONFLICT (owner_user_id, account) DO UPDATE SET history_id = EXCLUDED.history_id, last_synced_at = EXCLUDED.last_synced_at, last_error = EXCLUDED.last_error, failures = EXCLUDED.failures, updated_at = now()`,
    [owner, row.account, row.historyId, row.lastSyncedAt, row.lastError?.slice(0, 1000) ?? null, row.failures]);
  }
  async syncAll(owner: string) {
    const result = await this.pool.query<SyncRow>("SELECT account, history_id, last_synced_at, last_error, failures FROM nous_contact_sync WHERE owner_user_id = $1", [owner]);
    return result.rows.map((row) => this.fromSync(row));
  }
  async syncOwners() {
    return (await this.pool.query<{ owner_user_id: string }>("SELECT DISTINCT owner_user_id FROM nous_contact_sync")).rows.map((row) => row.owner_user_id);
  }
  async backfills(owner: string, account: string) {
    const result = await this.pool.query<{ target: string; page_token: string | null; done: boolean }>("SELECT target, page_token, done FROM nous_contact_backfills WHERE owner_user_id = $1 AND account = $2", [owner, account]);
    return result.rows.map((row) => ({ target: row.target, pageToken: row.page_token, done: row.done }));
  }
  async putBackfill(owner: string, account: string, row: NousContactBackfillRow) {
    await this.pool.query(`INSERT INTO nous_contact_backfills (owner_user_id, account, target, page_token, done, updated_at) VALUES ($1,$2,$3,$4,$5,now())
      ON CONFLICT (owner_user_id, account, target) DO UPDATE SET page_token = EXCLUDED.page_token, done = EXCLUDED.done, updated_at = now()`, [owner, account, row.target, row.pageToken, row.done]);
  }
  async dispose() { await (this.pool as PgPoolLike & { end?: () => Promise<void> }).end?.(); }
}
