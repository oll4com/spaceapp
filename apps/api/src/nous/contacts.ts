import { randomUUID } from "node:crypto";
import {
  nousContactAutomatic, nousContactCategoryGuess, nousContactDomainChain, nousContactDomainOf, nousContactFreeMail, nousContactNameFromDomain, nousContactRegistrable,
  type NousContactAddress, type NousContactCategory, type NousContactCompany, type NousContactCompanyView, type NousContactMessagesPage, type NousContactsListing, type NousContactSource, type NousProgram
} from "@space/contracts";
import { NOUS_CONTACT_MESSAGES_PAGE, nousContactCursor, type NousContactAddressRow, type NousContactCompanyRow, type NousContactMessageRow, type NousContactsRepository } from "@space/db";
import { GmailMailboxError } from "../job-apply/gmail-mailbox.js";
import type { GmailJson, GmailMetadataReader } from "../mail-copilot/gmail-client.js";
import { mapLimited } from "../mail-copilot/gmail-client.js";
import { header, parseParticipants } from "../mail-copilot/gmail-mime.js";
import { GmailBusy, pacedGmailReader } from "./contacts-gmail-pace.js";

// Nous «Επαφές» (operator 3/12, nous_msg:928678b24d964c59ac46a899, plan clipboard:D-VJNPQKyV41; design docs/agents/nous-contacts.md).
// Read only over mail: the sync uses GmailMetadataReader, which has no call that sends, labels, archives, trashes or reads a body.

/** Technical bounds of one sync round; the next round goes on from the stored cursors and page tokens. */
export const CONTACTS_ROUND_MS = { onDemand: 50_000, tick: 40_000 } as const;
const THREADS_PER_PAGE = 100;
const GMAIL_PARALLEL = 4;
/** A round starts on its own when the tab or Nous reads and the last one is older than this (or a backfill is still catching up). */
const STALE_MS = 2 * 60_000;
const FAILURE_PAUSE_MS = 15 * 60_000;
const HEADERS = ["From", "To", "Cc", "Subject", "Date", "Message-ID"] as const;
const SKIPPED_LABELS = new Set(["DRAFT", "SPAM", "TRASH", "CHAT"]);
/** Hosting, form, social and bug-bounty platforms: a program's page there says nothing about the company's own domain. */
const PLATFORM_HOSTS = new Set(["hackerone.com", "bugcrowd.com", "intigriti.com", "typeform.com", "forms.gle", "airtable.com", "notion.site", "notion.so", "f6s.com",
  "github.com", "github.io", "gitlab.com", "linkedin.com", "x.com", "twitter.com", "medium.com", "youtube.com", "substack.com", "devpost.com", "lu.ma", "eventbrite.com",
  "google.com/forms", "jotform.com", "tally.so", "calendly.com", "docsend.com", "wellfound.com", "angel.co", "crunchbase.com", "producthunt.com", "ycombinator.com"]);

export interface NousContactsMailAccess {
  readableAccounts(owner: string): Promise<string[]>;
  readMailbox(owner: string, account: string): Promise<GmailMetadataReader>;
}
export interface NousContactsDeps {
  repository: NousContactsRepository;
  mail?: NousContactsMailAccess | undefined;
  programs?: { list(owner: string, page?: NousProgram["page"]): Promise<NousProgram[]> } | undefined;
  now?: () => Date;
  warn?: (error: unknown, message: string) => void;
  /** Technical: Gmail units a second per account (default CONTACTS_GMAIL_UNITS_PER_SECOND); tests run unpaced. */
  gmailUnitsPerSecond?: number;
}

const fold = (value: string) => value.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
const slug = (value: string) => fold(value).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || randomUUID().slice(0, 8);
const isAddress = (value: string) => /^[^\s@]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(value.trim());
const hostOf = (url: string | null) => { try { return url ? new URL(url).hostname.toLowerCase().replace(/^www\./, "") : null; } catch { return null; } };
const later = (a: string | null, b: string | null) => !a ? b : !b ? a : a > b ? a : b;
const failMessage = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").slice(0, 300);

interface Directory {
  companies: Map<string, NousContactCompanyRow>;
  domains: Map<string, string>;
  addresses: Map<string, NousContactAddressRow>;
}
function companyOf(directory: Directory, address: string): string | null {
  const own = directory.addresses.get(address)?.companyId;
  if (own && directory.companies.has(own)) return own;
  for (const domain of nousContactDomainChain(nousContactDomainOf(address))) {
    const id = directory.domains.get(domain);
    if (id && directory.companies.has(id)) return id;
  }
  return null;
}
/** A Gmail target's listing: SENT, one company domain, one hand-added address, or a gap after an expired history. */
function targetQuery(target: string): { labelIds?: string[]; q?: string } {
  if (target === "sent") return { labelIds: ["SENT"] };
  const [kind, value] = [target.slice(0, target.indexOf(":")), target.slice(target.indexOf(":") + 1)];
  if (kind === "after") return { q: `after:${value}` };
  return { q: `{from:${value} to:${value} cc:${value}}` };
}

export function createNousContacts(deps: NousContactsDeps) {
  const { repository } = deps;
  const now = () => (deps.now?.() ?? new Date());
  const running = new Map<string, Promise<void>>();
  const pausedUntil = new Map<string, number>();
  /** Gmail rate-limited the account: its reads wait until then, without an error (not a failure either). */
  const busyUntil = new Map<string, number>();
  const caughtUp = new Map<string, boolean>();
  /** When the owner's last round started: a mailbox that keeps failing has no last sync, and must not start a round on every read. */
  const startedAt = new Map<string, number>();
  let closed = false;

  async function directoryOf(owner: string): Promise<Directory> {
    const [companies, domains, addresses] = await Promise.all([repository.companies(owner), repository.domains(owner), repository.addresses(owner)]);
    return { companies: new Map(companies.map((row) => [row.id, row])), domains: new Map(domains.map((row) => [row.domain, row.companyId])), addresses: new Map(addresses.map((row) => [row.address, row])) };
  }
  async function newCompany(owner: string, directory: Directory, id: string, name: string, domains: string[], source: NousContactSource, category?: NousContactCategory): Promise<NousContactCompanyRow> {
    const stamp = now().toISOString();
    const row: NousContactCompanyRow = { id, name, category: category ?? nousContactCategoryGuess(domains, source), pinned: false, note: null, source, createdAt: stamp, updatedAt: stamp };
    await repository.putCompany(owner, row);
    directory.companies.set(id, row);
    return row;
  }
  async function mapDomain(owner: string, directory: Directory, domain: string, companyId: string, replace: boolean) {
    if (await repository.putDomain(owner, domain, companyId, replace)) directory.domains.set(domain, companyId);
  }

  /**
   * Startup programs and Investors (pages startup, investors): one company per parent, its domains from the url host and contact addresses.
   * A domain several parents claim goes to the one claiming it most (a tie to none); a group whose domain is already a company's joins it.
   */
  async function seedRegistry(owner: string, directory: Directory, ownDomains: Set<string>) {
    if (!deps.programs) return;
    const programs = (await Promise.all((["startup", "investors"] as const).map((page) => deps.programs!.list(owner, page).catch(() => [])))).flat();
    const groups = new Map<string, { name: string; source: NousContactSource }>();
    const claims = new Map<string, Map<string, number>>();
    const claim = (group: string, domain: string | null) => {
      if (!domain || nousContactFreeMail(domain) || ownDomains.has(domain) || PLATFORM_HOSTS.has(domain)) return;
      const counts = claims.get(domain) ?? new Map<string, number>();
      counts.set(group, (counts.get(group) ?? 0) + 1);
      claims.set(domain, counts);
    };
    for (const program of programs) {
      const name = (program.parent || program.program).trim();
      if (!name) continue;
      const key = fold(name);
      if (!groups.has(key)) groups.set(key, { name, source: program.page === "investors" ? "INVESTORS" : "PROGRAMS" });
      const host = hostOf(program.url);
      claim(key, host ? nousContactRegistrable(host) : null);
      for (const contact of program.contacts) if (isAddress(contact)) claim(key, nousContactRegistrable(nousContactDomainOf(contact.trim())));
    }
    const owned = new Map<string, string[]>();
    for (const [domain, counts] of claims) {
      const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
      if (ranked.length > 1 && ranked[0]![1] === ranked[1]![1]) continue;
      owned.set(ranked[0]![0], [...(owned.get(ranked[0]![0]) ?? []), domain]);
    }
    for (const [key, domains] of owned) {
      const unmapped = domains.filter((domain) => !directory.domains.has(domain));
      if (!unmapped.length) continue;
      const group = groups.get(key)!;
      const existing = domains.map((domain) => directory.domains.get(domain)).find((id): id is string => Boolean(id && directory.companies.has(id)));
      const companyId = existing ?? directory.companies.get(`registry:${slug(group.name)}`)?.id ?? (await newCompany(owner, directory, `registry:${slug(group.name)}`, group.name, domains, group.source)).id;
      for (const domain of unmapped) await mapDomain(owner, directory, domain, companyId, false);
    }
  }

  interface Mailbox { account: string; ours: Set<string>; ownDomains: Set<string> }
  /** Links each Gmail message to its outside addresses whose company is known; `discover` makes a company of a new domain we wrote to. */
  async function record(owner: string, directory: Directory, box: Mailbox, messages: GmailJson[], discover: boolean): Promise<number> {
    const rows: NousContactMessageRow[] = [];
    const parsed = messages.map((message) => {
      const labels = Array.isArray(message.labelIds) ? message.labelIds.map(String) : [];
      const headers = (message.payload as { headers?: unknown } | undefined)?.headers;
      const from = parseParticipants(header(headers, "From"))[0] ?? { name: "", address: "" };
      const out = labels.includes("SENT") || box.ours.has(from.address);
      const people = [from, ...parseParticipants(header(headers, "To")), ...parseParticipants(header(headers, "Cc"))]
        .filter((person) => isAddress(person.address) && !box.ours.has(person.address));
      return { message, labels, headers, from, out, people };
    }).filter((entry) => !entry.labels.some((label) => SKIPPED_LABELS.has(label)));
    const wroteInThread = parsed.some((entry) => entry.out);
    for (const entry of parsed) {
      const internal = Number(entry.message.internalDate);
      const dated = Number.isFinite(internal) && internal > 0 ? new Date(internal) : new Date(header(entry.headers, "Date"));
      if (Number.isNaN(dated.getTime())) continue;
      for (const person of entry.people) {
        const domain = nousContactDomainOf(person.address);
        if (discover && wroteInThread && !companyOf(directory, person.address) && !nousContactFreeMail(domain) && !box.ownDomains.has(nousContactRegistrable(domain))) {
          const registrable = nousContactRegistrable(domain);
          const name = nousContactNameFromDomain(registrable);
          await newCompany(owner, directory, `domain:${registrable}`, name, [registrable], "MAIL");
          await mapDomain(owner, directory, registrable, `domain:${registrable}`, false);
        }
        if (!companyOf(directory, person.address)) continue;
        if (person.name && !directory.addresses.has(person.address)) {
          const stamp = now().toISOString();
          const row: NousContactAddressRow = { address: person.address, name: person.name.slice(0, 160), role: null, note: null, companyId: null, manual: false, createdAt: stamp, updatedAt: stamp };
          await repository.putAddress(owner, row);
          directory.addresses.set(person.address, row);
        }
        rows.push({ account: box.account, messageId: String(entry.message.id ?? ""), threadId: String(entry.message.threadId ?? ""), address: person.address,
          direction: entry.out ? "OUT" : "IN", subject: header(entry.headers, "Subject").slice(0, 500), from: entry.from.address,
          rfcMessageId: header(entry.headers, "Message-ID").trim() || null, sentAt: dated.toISOString() });
      }
    }
    return repository.addMessages(owner, rows.filter((row) => row.messageId && row.threadId));
  }

  /** The new mail since the stored history id; true when it reached the newest record. */
  async function readHistory(owner: string, directory: Directory, box: Mailbox, reader: GmailMetadataReader, state: { historyId: string | null }, deadline: number): Promise<boolean> {
    if (!state.historyId) { state.historyId = (await reader.profile()).historyId || null; return true; }
    let pageToken: string | undefined;
    for (;;) {
      if (Date.now() > deadline) return false;
      let page: GmailJson;
      try {
        page = await reader.history({ startHistoryId: state.historyId, historyTypes: ["messageAdded"], ...(pageToken ? { pageToken } : {}) });
      } catch (error) {
        if (!(error instanceof GmailMailboxError) || error.status !== 404) throw error;
        // The stored history id expired: start again from now and list the gap since the last good sync.
        const since = Math.floor((Date.parse((await repository.sync(owner, box.account))?.lastSyncedAt ?? "") || Date.now() - 7 * 86_400_000) / 1000) - 86_400;
        await repository.putBackfill(owner, box.account, { target: `after:${since}`, pageToken: null, done: false });
        state.historyId = (await reader.profile()).historyId || null;
        return true;
      }
      const records = (page.history as Array<{ id?: string; messagesAdded?: Array<{ message?: { id?: string; labelIds?: string[] } }> }> | undefined) ?? [];
      const ids = [...new Set(records.flatMap((item) => item.messagesAdded ?? []).map((added) => added.message)
        .filter((message) => message?.id && !(message.labelIds ?? []).some((label) => SKIPPED_LABELS.has(label))).map((message) => message!.id!))];
      const messages = (await mapLimited(ids, GMAIL_PARALLEL, (id) => reader.message(id).catch((error: unknown) => {
        if (error instanceof GmailMailboxError && error.status === 404) return null;
        throw error;
      }))).filter((message): message is GmailJson => Boolean(message));
      for (const message of messages) await record(owner, directory, box, [message], true);
      const next = typeof page.nextPageToken === "string" ? page.nextPageToken : undefined;
      if (!next) { if (typeof page.historyId === "string") state.historyId = page.historyId; return true; }
      // Stopped between pages, a later round starts after the last record read.
      const last = records.at(-1)?.id;
      if (last) state.historyId = last;
      pageToken = next;
    }
  }

  /** The listings still to read, in order: SENT (it finds companies), then the domains of companies found from mail or by hand, then the registry's. */
  function targetsOf(directory: Directory): string[] {
    const rank = (source: NousContactSource | undefined) => source === "MAIL" || source === "MANUAL" ? 0 : source === "PROGRAMS" ? 1 : 2;
    const domains = [...directory.domains.entries()].sort((a, b) => rank(directory.companies.get(a[1])?.source) - rank(directory.companies.get(b[1])?.source) || a[0].localeCompare(b[0]));
    const manual = [...directory.addresses.values()].filter((row) => row.manual && row.companyId).map((row) => `address:${row.address}`);
    return ["sent", ...domains.map(([domain]) => `domain:${domain}`), ...manual];
  }
  /** Pages the listings not done yet; true when every one is done. */
  async function backfill(owner: string, directory: Directory, box: Mailbox, reader: GmailMetadataReader, deadline: number): Promise<boolean> {
    const rows = new Map((await repository.backfills(owner, box.account)).map((row) => [row.target, row]));
    const gaps = [...rows.values()].filter((row) => row.target.startsWith("after:") && !row.done).map((row) => row.target);
    const visited = new Set<string>();
    // Companies found while paging have listings of their own: the loop goes on until none is left.
    for (let pending = [...gaps, ...targetsOf(directory)]; pending.length; pending = targetsOf(directory).filter((target) => !visited.has(target))) {
      for (const target of pending) {
        visited.add(target);
        let state = rows.get(target) ?? { target, pageToken: null, done: false };
        while (!state.done) {
          if (Date.now() > deadline) return false;
          const page = await reader.listThreads({ ...targetQuery(target), maxResults: THREADS_PER_PAGE, ...(state.pageToken ? { pageToken: state.pageToken } : {}) });
          const threads = await mapLimited(page.ids, GMAIL_PARALLEL, (id) => reader.thread(id, HEADERS).catch((error: unknown) => {
            if (error instanceof GmailMailboxError && error.status === 404) return null;
            throw error;
          }));
          for (const thread of threads) if (thread) await record(owner, directory, box, (thread.messages as GmailJson[] | undefined) ?? [], target === "sent" || target.startsWith("after:"));
          state = { target, pageToken: page.nextPageToken, done: !page.nextPageToken };
          await repository.putBackfill(owner, box.account, state);
          rows.set(target, state);
        }
      }
    }
    return true;
  }

  async function syncAccount(owner: string, directory: Directory, account: string, open: () => Promise<GmailMetadataReader>, ours: Set<string>, ownDomains: Set<string>, deadline: number): Promise<boolean> {
    const key = `${owner}\n${account}`;
    if ((pausedUntil.get(key) ?? 0) > Date.now()) return true;
    if ((busyUntil.get(key) ?? 0) > Date.now()) return false;
    const stored = await repository.sync(owner, account);
    const state = { historyId: stored?.historyId ?? null };
    try {
      const reader = pacedGmailReader(await open(), { deadline, ...(deps.gmailUnitsPerSecond ? { unitsPerSecond: deps.gmailUnitsPerSecond } : {}) });
      const box: Mailbox = { account, ours, ownDomains };
      const fresh = await readHistory(owner, directory, box, reader, state, deadline);
      const done = fresh && await backfill(owner, directory, box, reader, deadline);
      await repository.putSync(owner, { account, historyId: state.historyId, lastSyncedAt: now().toISOString(), lastError: null, failures: 0 });
      pausedUntil.delete(key);
      return done;
    } catch (error) {
      if (error instanceof GmailBusy) {
        // The backfill cursor is already stored page by page; the history id read so far is kept here.
        busyUntil.set(key, error.until);
        await repository.putSync(owner, { account, historyId: state.historyId, lastSyncedAt: stored?.lastSyncedAt ?? null, lastError: null, failures: stored?.failures ?? 0 });
        return false;
      }
      const failures = (stored?.failures ?? 0) + 1;
      if (failures >= 3) pausedUntil.set(key, Date.now() + FAILURE_PAUSE_MS);
      await repository.putSync(owner, { account, historyId: state.historyId, lastSyncedAt: stored?.lastSyncedAt ?? null, lastError: failMessage(error), failures });
      deps.warn?.(error, "Nous contacts: a mailbox sync failed.");
      return true;
    }
  }

  async function round(owner: string, budgetMs: number) {
    if (!deps.mail) return;
    const deadline = Date.now() + budgetMs;
    const accounts = await deps.mail.readableAccounts(owner);
    const readers = new Map<string, Promise<GmailMetadataReader>>();
    const open = (account: string) => () => {
      if (!readers.has(account)) readers.set(account, deps.mail!.readMailbox(owner, account));
      return readers.get(account)!;
    };
    const ours = new Set(accounts.map((account) => account.toLowerCase()));
    for (const account of accounts) {
      const aliases = await open(account)().then((reader) => reader.sendAs()).catch(() => []);
      for (const alias of aliases) ours.add(alias.email.toLowerCase());
    }
    const ownDomains = new Set([...ours].map((address) => nousContactRegistrable(nousContactDomainOf(address))).filter((domain) => domain && !nousContactFreeMail(domain)));
    const directory = await directoryOf(owner);
    await seedRegistry(owner, directory, ownDomains);
    let done = true;
    for (const account of accounts) done = (await syncAccount(owner, directory, account, open(account), ours, ownDomains, deadline)) && done;
    caughtUp.set(owner, done);
  }
  /** One sync round of the owner's mailboxes at a time; a second call joins the running one. */
  function sync(owner: string, budgetMs: number = CONTACTS_ROUND_MS.onDemand): Promise<void> {
    const current = running.get(owner);
    if (current) return current;
    if (closed) return Promise.resolve();
    startedAt.set(owner, now().getTime());
    const started = round(owner, budgetMs).catch((error: unknown) => deps.warn?.(error, "Nous contacts: a sync round failed.")).finally(() => running.delete(owner));
    running.set(owner, started);
    return started;
  }
  async function syncIfStale(owner: string) {
    if (!deps.mail || running.has(owner)) return;
    const rows = await repository.syncAll(owner);
    const newest = rows.reduce<string | null>((best, row) => later(best, row.lastSyncedAt), null);
    const recent = now().getTime() - (startedAt.get(owner) ?? 0) < STALE_MS;
    if (caughtUp.get(owner) === false || (!recent && (!rows.length || !newest || now().getTime() - Date.parse(newest) > STALE_MS))) void sync(owner);
  }

  /** The accounts the owner may read now: the mail of an account no longer readable stays out of every answer (the stored rows wait for it). */
  async function readable(owner: string): Promise<string[]> {
    if (!deps.mail) return [];
    return deps.mail.readableAccounts(owner).catch((error: unknown) => { deps.warn?.(error, "Nous contacts: could not read the mail accounts."); return []; });
  }
  async function view(owner: string) {
    const [directory, stats] = await Promise.all([directoryOf(owner), readable(owner).then((accounts) => repository.stats(owner, accounts))]);
    const addresses = new Map<string, NousContactAddress>();
    const add = (address: string) => {
      const companyId = companyOf(directory, address);
      if (!companyId) return null;
      const row = directory.addresses.get(address);
      const entry: NousContactAddress = addresses.get(address) ?? { address, name: row?.name ?? null, role: row?.role ?? null, note: row?.note ?? null, companyId,
        automatic: nousContactAutomatic(address), manual: row?.manual ?? false, messagesIn: 0, messagesOut: 0, firstAt: null, lastAt: null };
      addresses.set(address, entry);
      return entry;
    };
    for (const stat of stats) {
      const entry = add(stat.address);
      if (entry) Object.assign(entry, { messagesIn: stat.messagesIn, messagesOut: stat.messagesOut, firstAt: stat.firstAt, lastAt: stat.lastAt });
    }
    for (const row of directory.addresses.values()) if (row.manual) add(row.address);
    const domainsOf = new Map<string, string[]>();
    for (const [domain, id] of directory.domains) domainsOf.set(id, [...(domainsOf.get(id) ?? []), domain].sort());
    const companies = new Map<string, NousContactCompany>([...directory.companies.values()].map((row) => [row.id, {
      ...row, domains: domainsOf.get(row.id) ?? [], people: 0, automatic: 0, messagesIn: 0, messagesOut: 0, lastAt: null }]));
    for (const entry of addresses.values()) {
      const company = companies.get(entry.companyId!);
      if (!company) continue;
      if (entry.automatic) company.automatic += 1; else company.people += 1;
      company.messagesIn += entry.messagesIn;
      company.messagesOut += entry.messagesOut;
      company.lastAt = later(company.lastAt, entry.lastAt);
    }
    return { companies, addresses: [...addresses.values()] };
  }
  const byRecent = (a: { lastAt: string | null; name?: string | null; address?: string }, b: { lastAt: string | null; name?: string | null; address?: string }) =>
    (b.lastAt ?? "").localeCompare(a.lastAt ?? "") || (a.name ?? a.address ?? "").localeCompare(b.name ?? b.address ?? "");
  async function companyRow(owner: string, id: string): Promise<NousContactCompanyRow> {
    const row = (await repository.companies(owner)).find((company) => company.id === id);
    if (!row) throw Object.assign(new Error("No such company in Contacts."), { statusCode: 404 });
    return row;
  }
  async function syncStatus(owner: string): Promise<NousContactsListing["sync"]> {
    const [rows, accounts] = await Promise.all([repository.syncAll(owner), readable(owner)]);
    // Every readable account, read yet or not (before its first round it has no row and shows as not read yet).
    const byAccount = new Map(rows.map((row) => [row.account, row]));
    return { running: running.has(owner), accounts: accounts.map((account) => ({ account, lastSyncedAt: byAccount.get(account)?.lastSyncedAt ?? null, error: byAccount.get(account)?.lastError ?? null,
      catchingUp: caughtUp.get(owner) === false || !byAccount.has(account) })) };
  }

  return {
    sync, syncIfStale, syncStatus,
    /** No new round starts; settles when the running ones are done (the server waits for it before it closes the repository). */
    async close() { closed = true; await Promise.allSettled([...running.values()]); },
    /** Every owner who opened Contacts once, one round each (instance job nous-contacts-sync). */
    async tick() {
      for (const owner of await repository.syncOwners()) if (!closed) await sync(owner, CONTACTS_ROUND_MS.tick);
    },
    /**
     * Companies we had mail with, pinned ones and hand-added ones (pinned first, then the newest contact); a search reaches every company
     * by its name, domains, note or any of its addresses and names.
     */
    async list(owner: string, query: { q?: string | undefined; category?: NousContactCategory | undefined } = {}): Promise<NousContactsListing> {
      void syncIfStale(owner).catch((error: unknown) => deps.warn?.(error, "Nous contacts: could not start a sync."));
      const { companies, addresses } = await view(owner);
      const words = fold(query.q ?? "").split(" ").filter(Boolean);
      const haystack = new Map<string, string>();
      if (words.length) {
        for (const company of companies.values()) haystack.set(company.id, fold([company.name, ...company.domains, company.note ?? ""].join(" ")));
        for (const entry of addresses) haystack.set(entry.companyId!, `${haystack.get(entry.companyId!) ?? ""} ${fold(`${entry.address} ${entry.name ?? ""} ${entry.role ?? ""}`)}`);
      }
      const shown = [...companies.values()].filter((company) => (!query.category || company.category === query.category)
        && (words.length ? words.every((word) => haystack.get(company.id)?.includes(word)) : company.messagesIn + company.messagesOut > 0 || company.pinned || company.source === "MANUAL"));
      shown.sort((a, b) => Number(b.pinned) - Number(a.pinned) || byRecent(a, b));
      return { companies: shown, sync: await syncStatus(owner) };
    },
    /** One company and its addresses: people by their newest mail, then the automatic ones («Αυτόματα»). */
    async company(owner: string, id: string): Promise<NousContactCompanyView> {
      const { companies, addresses } = await view(owner);
      const company = companies.get(id);
      if (!company) throw Object.assign(new Error("No such company in Contacts."), { statusCode: 404 });
      return { company, addresses: addresses.filter((entry) => entry.companyId === id).sort((a, b) => Number(a.automatic) - Number(b.automatic) || byRecent(a, b)) };
    },
    /** One address's messages, both directions, newest first; `next` reads the following page. */
    async messages(owner: string, address: string, before?: string): Promise<NousContactMessagesPage> {
      const rows = await repository.messages(owner, address.toLowerCase(), await readable(owner), before, NOUS_CONTACT_MESSAGES_PAGE);
      return { messages: rows.map(({ address: _address, rfcMessageId: _rfc, ...message }) => message),
        next: rows.length === NOUS_CONTACT_MESSAGES_PAGE ? nousContactCursor(rows.at(-1)!) : null };
    },
    async createCompany(owner: string, input: { name: string; domains: string[]; category: NousContactCategory; note?: string | null | undefined }) {
      const directory = await directoryOf(owner);
      const row = await newCompany(owner, directory, `manual:${randomUUID().slice(0, 12)}`, input.name, input.domains, "MANUAL", input.category);
      if (input.note) await repository.putCompany(owner, { ...row, note: input.note });
      for (const domain of input.domains) await mapDomain(owner, directory, domain, row.id, true);
      return (await this.company(owner, row.id)).company;
    },
    async patchCompany(owner: string, id: string, input: { name?: string | undefined; category?: NousContactCategory | undefined; pinned?: boolean | undefined; note?: string | null | undefined }) {
      const row = await companyRow(owner, id);
      await repository.putCompany(owner, { ...row, ...(input.name !== undefined ? { name: input.name } : {}), ...(input.category !== undefined ? { category: input.category } : {}),
        ...(input.pinned !== undefined ? { pinned: input.pinned } : {}), ...(input.note !== undefined ? { note: input.note } : {}), updatedAt: now().toISOString() });
      return (await this.company(owner, id)).company;
    },
    /** A domain joins this company (anthropic.com + claude.com = Anthropic); a company left with no domain and no address of its own is merged in. */
    async addDomain(owner: string, id: string, domain: string) {
      await companyRow(owner, id);
      const directory = await directoryOf(owner);
      const previous = directory.domains.get(domain);
      await repository.putDomain(owner, domain, id, true);
      if (previous && previous !== id) {
        const after = await directoryOf(owner);
        const orphan = ![...after.domains.values()].includes(previous) && ![...after.addresses.values()].some((row) => row.companyId === previous);
        if (orphan) await this.merge(owner, id, previous);
      }
      if ((await readable(owner)).length) void sync(owner);
      return (await this.company(owner, id)).company;
    },
    /** Company `from` into `id`: its domains and addresses move, a pin stays, notes join; then `from` is gone. */
    async merge(owner: string, id: string, from: string) {
      if (id === from) throw Object.assign(new Error("A company cannot be merged into itself."), { statusCode: 400 });
      const [target, source] = [await companyRow(owner, id), await companyRow(owner, from)];
      const note = [target.note, source.note].filter(Boolean).join("\n\n") || null;
      await repository.putCompany(owner, { ...target, pinned: target.pinned || source.pinned, note, updatedAt: now().toISOString() });
      await repository.mergeCompany(owner, from, id);
      return (await this.company(owner, id)).company;
    },
    async addAddress(owner: string, input: { address: string; name?: string | null | undefined; role?: string | null | undefined; companyId?: string | null | undefined; note?: string | null | undefined }) {
      const directory = await directoryOf(owner);
      if (input.companyId && !directory.companies.has(input.companyId)) throw Object.assign(new Error("No such company in Contacts."), { statusCode: 404 });
      let companyId = input.companyId ?? companyOf(directory, input.address);
      if (!companyId) {
        const domain = nousContactDomainOf(input.address);
        if (nousContactFreeMail(domain)) throw Object.assign(new Error("Choose the company of an address at a mail provider (gmail.com and the like)."), { statusCode: 400 });
        const registrable = nousContactRegistrable(domain);
        companyId = (await newCompany(owner, directory, `manual:${randomUUID().slice(0, 12)}`, nousContactNameFromDomain(registrable), [registrable], "MANUAL")).id;
        await mapDomain(owner, directory, registrable, companyId, false);
      }
      const stamp = now().toISOString();
      const existing = directory.addresses.get(input.address);
      await repository.putAddress(owner, { address: input.address, name: input.name ?? existing?.name ?? null, role: input.role ?? existing?.role ?? null, note: input.note ?? existing?.note ?? null,
        companyId, manual: true, createdAt: existing?.createdAt ?? stamp, updatedAt: stamp });
      if (deps.mail) void sync(owner);
      return (await this.company(owner, companyId)).addresses.find((entry) => entry.address === input.address) ?? null;
    },
    async patchAddress(owner: string, input: { address: string; name?: string | null | undefined; role?: string | null | undefined; note?: string | null | undefined }) {
      const directory = await directoryOf(owner);
      const existing = directory.addresses.get(input.address);
      if (!existing && !companyOf(directory, input.address)) throw Object.assign(new Error("No such address in Contacts."), { statusCode: 404 });
      const stamp = now().toISOString();
      await repository.putAddress(owner, { address: input.address, name: input.name !== undefined ? input.name : existing?.name ?? null, role: input.role !== undefined ? input.role : existing?.role ?? null,
        note: input.note !== undefined ? input.note : existing?.note ?? null, companyId: existing?.companyId ?? null, manual: existing?.manual ?? false, createdAt: existing?.createdAt ?? stamp, updatedAt: stamp });
      const companyId = companyOf(await directoryOf(owner), input.address)!;
      return (await this.company(owner, companyId)).addresses.find((entry) => entry.address === input.address) ?? null;
    }
  };
}
export type NousContacts = ReturnType<typeof createNousContacts>;
