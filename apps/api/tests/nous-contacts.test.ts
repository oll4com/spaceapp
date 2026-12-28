// Nous › Contacts (plan clipboard:D-VJNPQKyV41): companies from the mail we sent and the registry, their addresses («Αυτόματα» apart),
// and the mail exchanged with one address newest first, read through a metadata-only Gmail reader. The Anthropic seed of the operator's
// brief (20261203-nous-contacts-tab.md) is the acceptance case: pat@anthropic.com shows its three mails of 2-3/12 in order.
import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { InMemoryMailCopilotRepository, InMemoryNousContactsRepository, nousContactCursor } from "@space/db";
import type { ConnectorCapability, NousProgram } from "@space/contracts";
import { nousContactAutomatic, nousContactCategoryGuess, nousContactDomainChain, nousContactFreeMail, nousContactMessagesQuerySchema, nousContactRegistrable } from "@space/contracts";
import { createNousContacts } from "../src/nous/contacts.js";
import { contactToolHandlers } from "../src/nous/contacts-tools.js";
import { registerNousContactRoutes } from "../src/nous/contacts-routes.js";
import { GmailMailboxError } from "../src/job-apply/gmail-mailbox.js";
import type { GmailJson, GmailMetadataReader } from "../src/mail-copilot/gmail-client.js";
import { createMailCopilotService } from "../src/mail-copilot/service.js";

const owner = "user:operator";
interface Mail { id: string; thread: string; from: string; to: string; cc?: string; subject: string; at: string; labels: string[] }
const crew = "crew@spaceapp.dev";
const lab = "lab@nouscloud.example";

/** A mailbox that answers only the reader's calls; `added` mail arrives through history after the first round. */
function mailbox(account: string, mails: Mail[], aliases: string[] = []) {
  const calls: string[] = [];
  let historyId = 500;
  const added: Mail[] = [];
  let expire = false;
  const json = (mail: Mail): GmailJson => ({ id: mail.id, threadId: mail.thread, labelIds: mail.labels, internalDate: String(Date.parse(mail.at)),
    payload: { headers: [{ name: "From", value: mail.from }, { name: "To", value: mail.to }, ...(mail.cc ? [{ name: "Cc", value: mail.cc }] : []),
      { name: "Subject", value: mail.subject }, { name: "Message-ID", value: `<${mail.id}@mail.gmail.com>` }] } });
  const participants = (mail: Mail) => `${mail.from} ${mail.to} ${mail.cc ?? ""}`.toLowerCase();
  const threadIds = (filter: (mail: Mail) => boolean) => [...new Set(mails.filter(filter).map((mail) => mail.thread))];
  const reader: GmailMetadataReader = {
    async profile() { calls.push("profile"); return { emailAddress: account, historyId: String(historyId) }; },
    async sendAs() { calls.push("sendAs"); return [account, ...aliases].map((email, index) => ({ email, name: "", isDefault: index === 0 })); },
    async listThreads(input) {
      calls.push(`listThreads ${input.labelIds?.join(",") ?? input.q}`);
      const domain = /from:([^\s}]+)/.exec(input.q ?? "")?.[1];
      const ids = input.labelIds?.includes("SENT") ? threadIds((mail) => mail.labels.includes("SENT"))
        : domain ? threadIds((mail) => new RegExp(`[@.]${domain.replace(/\./g, "\\.")}\\b`).test(participants(mail)))
        : threadIds(() => true);
      // Pages of two, so a listing resumes from its token.
      const start = Number(input.pageToken ?? 0);
      return { ids: ids.slice(start, start + 2), nextPageToken: start + 2 < ids.length ? String(start + 2) : null };
    },
    async thread(id, headers) {
      calls.push(`thread ${id}`);
      expect(headers).toEqual(expect.arrayContaining(["From", "To", "Cc", "Message-ID"]));
      const found = mails.filter((mail) => mail.thread === id);
      if (!found.length) throw new GmailMailboxError(404, "gone");
      return { id, messages: found.map(json) };
    },
    async message(id) {
      calls.push(`message ${id}`);
      const found = mails.find((mail) => mail.id === id);
      if (!found) throw new GmailMailboxError(404, "gone");
      return json(found);
    },
    async history(input) {
      calls.push(`history ${input.startHistoryId}`);
      if (expire) { expire = false; throw new GmailMailboxError(404, "Requested entity was not found."); }
      const fresh = added.splice(0);
      mails.push(...fresh);
      historyId += fresh.length;
      return { historyId: String(historyId), history: fresh.map((mail, index) => ({ id: String(historyId - fresh.length + index + 1), messagesAdded: [{ message: { id: mail.id, labelIds: mail.labels } }] })) };
    }
  };
  return { reader, calls, receive: (mail: Mail) => added.push(mail), expire: () => { expire = true; } };
}

const anthropicMails: Mail[] = [
  { id: "m1", thread: "1a235f0a0e57ecf5", from: `Crew <${crew}>`, to: "startups@anthropic.com", subject: "OpenRouter credits for Claude for Startups", at: "2026-12-02T10:00:00Z", labels: ["SENT"] },
  { id: "m2", thread: "1a235f0a0e57ecf5", from: "Pat Example <pat@anthropic.com>", to: `Crew <${crew}>`, cc: "startups@anthropic.com", subject: "Re: OpenRouter credits for Claude for Startups", at: "2026-12-02T19:36:00Z", labels: ["INBOX"] },
  { id: "m3", thread: "1a235f0a0e57ecf5", from: `Crew <${crew}>`, to: "Pat Example <pat@anthropic.com>", cc: "startups@anthropic.com", subject: "Re: OpenRouter credits for Claude for Startups", at: "2026-12-03T04:55:00Z", labels: ["SENT"] },
  { id: "m4", thread: "1a23a7170f2538d4", from: `Crew <${crew}>`, to: "pat@anthropic.com", subject: "Update: SpaceApp on Claude", at: "2026-12-03T05:47:00Z", labels: ["SENT"] },
  { id: "m5", thread: "1a19a6aadce6f0e6", from: "Fin <support@mail.anthropic.com>", to: crew, subject: "Your support request", at: "2026-11-02T09:00:00Z", labels: ["INBOX"] },
  { id: "m6", thread: "t-signin", from: "Anthropic <no-reply-abc123@mail.anthropic.com>", to: crew, subject: "Your sign-in link", at: "2026-11-20T09:00:00Z", labels: ["INBOX"] },
  { id: "m7", thread: "1a1e735bff1992a1", from: "Claude Startups <claudestartups@mail.anthropic.com>", to: crew, subject: "Welcome to Claude for Startups", at: "2026-11-16T09:00:00Z", labels: ["INBOX"] },
  { id: "m8", thread: "1a1e735bff1992a1", from: `Crew <${crew}>`, to: "claudestartups@mail.anthropic.com", subject: "Re: Welcome to Claude for Startups", at: "2026-11-17T09:00:00Z", labels: ["SENT"] },
  { id: "m9", thread: "t-partner", from: "Partners <partners@claude.com>", to: crew, subject: "Marketplace partners", at: "2026-11-25T09:00:00Z", labels: ["INBOX"] },
  { id: "m10", thread: "t-acme", from: `Crew <${crew}>`, to: "Ana <ana@acme.io>", subject: "Pilot", at: "2026-11-10T09:00:00Z", labels: ["SENT"] },
  { id: "m11", thread: "t-news", from: "News <news@randomvendor.com>", to: crew, subject: "Weekly news", at: "2026-11-11T09:00:00Z", labels: ["INBOX"] },
  { id: "m12", thread: "t-friend", from: `Crew <${crew}>`, to: "friend@gmail.com", subject: "Dinner", at: "2026-11-12T09:00:00Z", labels: ["SENT"] },
  { id: "m13", thread: "t-draft", from: `Crew <${crew}>`, to: "ana@acme.io", subject: "Unsent", at: "2026-11-13T09:00:00Z", labels: ["DRAFT"] }
];
const labMails: Mail[] = [
  // The same reply seen from a second account (Cc): one message, counted once.
  { id: "lab-m2", thread: "lab-t1", from: "Pat Example <pat@anthropic.com>", to: crew, cc: lab, subject: "Re: OpenRouter credits for Claude for Startups", at: "2026-12-02T19:36:00Z", labels: ["INBOX"] }
];
// lab-m2 carries m2's RFC Message-ID, as Gmail shows one message in both mailboxes.
const program = (id: string, parent: string, url: string | null, contacts: string[] = [], page: NousProgram["page"] = "startup") =>
  ({ id, page, parent, program: `${parent} program`, url, contacts }) as unknown as NousProgram;
const programs: NousProgram[] = [
  program("claude-startups", "Anthropic", "https://www.anthropic.com/startups", ["startups@anthropic.com"]),
  program("claude-partners", "Anthropic", "https://claude.com/partners"),
  program("claude-marketplace", "Anthropic", "https://claude.com/marketplace-partners"),
  program("anthropic-bounty", "Anthropic", "https://hackerone.com/anthropic"),
  program("viktor", "Viktor", "https://platform.claude.com/viktor"),
  program("granola", "Granola", "https://platform.claude.com/granola"),
  program("a16z", "Andreessen Horowitz", "https://a16z.com", ["deals@a16z.com"], "investors")
];

function setup() {
  const errors: unknown[] = [];
  const repository = new InMemoryNousContactsRepository();
  const boxes = { [crew]: mailbox(crew, anthropicMails.map((mail) => ({ ...mail })), ["hello@spaceapp.example"]), [lab]: mailbox(lab, labMails.map((mail) => ({ ...mail }))) };
  const originalThread = boxes[lab].reader.thread;
  boxes[lab].reader.thread = async (id, headers) => {
    const thread = await originalThread(id, headers);
    for (const message of (thread.messages as Array<{ payload: { headers: Array<{ name: string; value: string }> } }>)) {
      for (const entry of message.payload.headers) if (entry.name === "Message-ID") entry.value = "<m2@mail.gmail.com>";
    }
    return thread;
  };
  const readable = [crew, lab];
  const contacts = createNousContacts({ repository, gmailUnitsPerSecond: Infinity,
    mail: { readableAccounts: async () => [...readable], readMailbox: async (_owner, account) => boxes[account as keyof typeof boxes].reader },
    programs: { list: async (_owner, page) => programs.filter((entry) => !page || entry.page === page) },
    warn: (error) => { errors.push(error); } });
  return { repository, contacts, boxes, errors, readable };
}

describe("Nous contacts helpers", () => {
  it("reads the registrable domain, the parent chain and the automatic senders", () => {
    expect(nousContactRegistrable("mail.anthropic.com")).toBe("anthropic.com");
    expect(nousContactRegistrable("platform.claude.com")).toBe("claude.com");
    expect(nousContactDomainChain("mail.anthropic.com")).toEqual(["mail.anthropic.com", "anthropic.com"]);
    expect(nousContactDomainChain("example.co.uk")).toEqual(["example.co.uk"]);
    for (const address of ["no-reply-abc123@mail.anthropic.com", "noreply@x.com", "do-not-reply@x.com", "mailer-daemon@x.com", "notifications@github.com", "bounce+123@x.com"]) {
      expect(nousContactAutomatic(address), address).toBe(true);
    }
    for (const address of ["pat@anthropic.com", "support@mail.anthropic.com", "invoice+statements@mail.anthropic.com", "noreen@x.com"]) expect(nousContactAutomatic(address), address).toBe(false);
    for (const domain of ["gmail.com", "yahoo.co.uk", "mail.ru"]) expect(nousContactFreeMail(domain), domain).toBe(true);
    // A company's own mail host is no mailbox provider.
    for (const domain of ["mail.anthropic.com", "web.example.com", "anthropic.com"]) expect(nousContactFreeMail(domain), domain).toBe(false);
  });

  it("guesses the category from the company's domains, never from its name", () => {
    expect(nousContactCategoryGuess(["mail.anthropic.com"], "MAIL")).toBe("AI_PROVIDER");
    expect(nousContactCategoryGuess(["example.com", "hetzner.com"], "PROGRAMS")).toBe("CLOUD");
    expect(nousContactCategoryGuess(["anthropic-fund.example"], "INVESTORS")).toBe("INVESTOR");
    expect(nousContactCategoryGuess([], "PROGRAMS")).toBe("PROGRAM");
    expect(nousContactCategoryGuess(["render.example"], "MAIL")).toBe("OTHER");
  });
});

describe("Nous contacts sync and views", () => {
  it("builds Anthropic from the registry and the mail, with pat's three mails of 2-3/12 newest first", async () => {
    const { contacts, errors } = setup();
    // Before the first round the readable accounts show as being read, not as no account.
    expect((await contacts.syncStatus(owner)).accounts).toEqual([crew, lab].map((account) => ({ account, lastSyncedAt: null, error: null, catchingUp: true })));
    await contacts.sync(owner);
    await contacts.sync(owner);
    const listing = await contacts.list(owner);
    const names = listing.companies.map((company) => company.name);
    expect(names).toContain("Anthropic");
    expect(names).toContain("Acme");
    // Mail we never answered, mail providers and our own domains are not companies; a registry company with no mail waits for a search.
    expect(names).not.toContain("Randomvendor");
    expect(names).not.toContain("Gmail");
    expect(names).not.toContain("Spaceapp");
    expect(names).not.toContain("Andreessen Horowitz");
    expect((await contacts.list(owner, { q: "a16z" })).companies.map((company) => company.name)).toEqual(["Andreessen Horowitz"]);
    expect(listing.companies.find((company) => company.name === "Viktor")).toBeUndefined();

    const anthropic = listing.companies.find((company) => company.name === "Anthropic")!;
    expect(anthropic.domains).toEqual(["anthropic.com", "claude.com"]);
    const { addresses } = await contacts.company(owner, anthropic.id);
    // People by their newest mail, then the automatic ones («Αυτόματα»).
    expect(addresses.map((entry) => entry.address)).toEqual(["pat@anthropic.com", "startups@anthropic.com", "partners@claude.com",
      "claudestartups@mail.anthropic.com", "support@mail.anthropic.com", "no-reply-abc123@mail.anthropic.com"]);
    const pat = addresses.find((entry) => entry.address === "pat@anthropic.com")!;
    expect(pat).toMatchObject({ name: "Pat Example", messagesIn: 1, messagesOut: 2, automatic: false, firstAt: "2026-12-02T19:36:00.000Z", lastAt: "2026-12-03T05:47:00.000Z" });
    expect(addresses.find((entry) => entry.address === "no-reply-abc123@mail.anthropic.com")).toMatchObject({ automatic: true });
    expect(anthropic.automatic).toBe(1);

    const page = await contacts.messages(owner, "pat@anthropic.com");
    expect(page.messages.map((message) => [message.sentAt, message.direction, message.threadId])).toEqual([
      ["2026-12-03T05:47:00.000Z", "OUT", "1a23a7170f2538d4"],
      ["2026-12-03T04:55:00.000Z", "OUT", "1a235f0a0e57ecf5"],
      ["2026-12-02T19:36:00.000Z", "IN", "1a235f0a0e57ecf5"]
    ]);
    expect(page.next).toBeNull();
    expect(errors).toEqual([]);
  });

  it("reads only metadata: no mailbox call writes, and new mail comes through history, not a rescan", async () => {
    const { contacts, boxes, errors } = setup();
    await contacts.sync(owner);
    await contacts.sync(owner);
    // SENT is listed once, by its three pages; the second round reads only the history.
    expect(boxes[crew].calls.filter((call) => call === "listThreads SENT").length).toBe(3);

    boxes[crew].calls.length = 0;
    boxes[crew].receive({ id: "m20", thread: "1a23a7170f2538d4", from: "Pat Example <pat@anthropic.com>", to: crew, subject: "Re: Update: SpaceApp on Claude", at: "2026-12-03T09:00:00Z", labels: ["INBOX"] });
    await contacts.sync(owner);
    expect(boxes[crew].calls.filter((call) => call.startsWith("listThreads"))).toEqual([]);
    expect(boxes[crew].calls).toContain("message m20");
    expect((await contacts.messages(owner, "pat@anthropic.com")).messages[0]).toMatchObject({ messageId: "m20", direction: "IN", sentAt: "2026-12-03T09:00:00.000Z" });

    // An expired history id lists the gap after the last sync instead of failing.
    boxes[crew].expire();
    await contacts.sync(owner);
    expect(boxes[crew].calls.some((call) => call.startsWith("listThreads after:"))).toBe(true);
    expect(errors).toEqual([]);
  });

  it("a Gmail rate limit in the middle of a backfill pauses quietly and the next round resumes from the cursor", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { contacts, boxes, errors, repository } = setup();
      const original = boxes[crew].reader.thread;
      let limited = true;
      // SENT's second page: Gmail answers its per-user per-minute quota with 403 and a time two minutes away.
      boxes[crew].reader.thread = async (id, headers) => {
        if (id === "1a1e735bff1992a1" && limited) { limited = false; boxes[crew].calls.push(`thread ${id}`); throw new GmailMailboxError(403, "Gmail rate limit reached (rateLimitExceeded: Quota exceeded); try again in a minute.", true, 120_000); }
        return original(id, headers);
      };
      await contacts.sync(owner);
      expect(errors).toEqual([]);
      expect(await repository.sync(owner, crew)).toMatchObject({ lastError: null, failures: 0 });
      expect((await repository.backfills(owner, crew)).find((row) => row.target === "sent")).toMatchObject({ pageToken: "2", done: false });
      const listing = await contacts.list(owner);
      expect(listing.sync.accounts.find((row) => row.account === crew)).toMatchObject({ error: null, catchingUp: true });

      // Still paused: no Gmail read; past the time Gmail named, SENT goes on from page two.
      boxes[crew].calls.length = 0;
      await contacts.sync(owner);
      expect(boxes[crew].calls.filter((call) => call.startsWith("thread"))).toEqual([]);
      vi.setSystemTime(Date.now() + 121_000);
      await contacts.sync(owner);
      expect(boxes[crew].calls).toContain("thread 1a1e735bff1992a1");
      // SENT has three pages: the resumed listing reads only pages two and three.
      expect(boxes[crew].calls.filter((call) => call === "listThreads SENT")).toHaveLength(2);
      expect((await repository.backfills(owner, crew)).find((row) => row.target === "sent")).toMatchObject({ done: true });
      expect((await contacts.messages(owner, "pat@anthropic.com")).messages).toHaveLength(3);
      expect(errors).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("pins, notes, merges a domain and a company, and adds a contact by hand", async () => {
    const { contacts, errors } = setup();
    await contacts.sync(owner);
    const acme = (await contacts.list(owner)).companies.find((company) => company.name === "Acme")!;
    await contacts.patchCompany(owner, acme.id, { pinned: true, note: "Pilot customer", category: "CUSTOMER" });
    expect((await contacts.list(owner)).companies[0]).toMatchObject({ id: acme.id, pinned: true, note: "Pilot customer", category: "CUSTOMER" });

    const other = await contacts.createCompany(owner, { name: "Acme Labs", domains: ["acmelabs.io"], category: "OTHER", note: "Sister company" });
    expect(other).toMatchObject({ source: "MANUAL", domains: ["acmelabs.io"] });
    await contacts.merge(owner, acme.id, other.id);
    const merged = await contacts.company(owner, acme.id);
    expect(merged.company).toMatchObject({ domains: ["acme.io", "acmelabs.io"], note: "Pilot customer\n\nSister company" });
    await expect(contacts.company(owner, other.id)).rejects.toMatchObject({ statusCode: 404 });

    const person = await contacts.addAddress(owner, { address: "cto@acme.io", name: "Maria", role: "CTO" });
    expect(person).toMatchObject({ address: "cto@acme.io", name: "Maria", role: "CTO", manual: true, companyId: acme.id });
    const renamed = await contacts.patchAddress(owner, { address: "ana@acme.io", role: "Head of ops" });
    expect(renamed).toMatchObject({ name: "Ana", role: "Head of ops" });
    await expect(contacts.addAddress(owner, { address: "someone@gmail.com" })).rejects.toMatchObject({ statusCode: 400 });

    // A domain moved to another company takes its mail with it; the company left empty is merged in.
    const startupStack = await contacts.createCompany(owner, { name: "Claude", domains: ["claude.ai"], category: "AI_PROVIDER" });
    const anthropic = (await contacts.list(owner, { q: "anthropic" })).companies[0]!;
    const after = await contacts.addDomain(owner, anthropic.id, "claude.ai");
    expect(after.domains).toContain("claude.ai");
    await expect(contacts.company(owner, startupStack.id)).rejects.toMatchObject({ statusCode: 404 });
    await contacts.sync(owner);
    expect(errors).toEqual([]);
  });

  it("shows only the mail of the accounts still readable: a revoked account's rows stay out of counts, mail and sync status", async () => {
    const { contacts, readable } = setup();
    await contacts.sync(owner);
    await contacts.sync(owner);
    readable.splice(readable.indexOf(crew), 1);
    const { addresses } = await contacts.company(owner, "registry:anthropic");
    expect(addresses.find((entry) => entry.address === "pat@anthropic.com")).toMatchObject({ messagesIn: 1, messagesOut: 0 });
    expect(addresses.find((entry) => entry.address === "partners@claude.com")).toBeUndefined();
    expect((await contacts.messages(owner, "pat@anthropic.com")).messages.map((message) => [message.account, message.messageId])).toEqual([[lab, "lab-m2"]]);
    expect((await contacts.syncStatus(owner)).accounts.map((row) => row.account)).toEqual([lab]);
    const tool = contactToolHandlers({ contacts }).space_contacts;
    expect((await tool({ address: "pat@anthropic.com" }, { owner } as Parameters<typeof tool>[1])).result).not.toContain("1a23a7170f2538d4");
    readable.length = 0;
    expect((await contacts.messages(owner, "pat@anthropic.com")).messages).toEqual([]);
    expect((await contacts.list(owner, { q: "anthropic" })).companies[0]).toMatchObject({ messagesIn: 0, messagesOut: 0 });
  });

  it("a mailbox that keeps failing starts one round per two minutes, not one per read, and is not shown as being read", async () => {
    let opened = 0;
    let clock = Date.parse("2026-12-03T08:00:00Z");
    const contacts = createNousContacts({ repository: new InMemoryNousContactsRepository(), now: () => new Date(clock), warn: () => undefined,
      mail: { readableAccounts: async () => [crew], readMailbox: async () => { opened += 1; throw new Error(`${crew} has not allowed reading its Gmail for Space.`); } } });
    await contacts.list(owner);
    await contacts.sync(owner);
    const afterFirst = opened;
    const listing = await contacts.list(owner);
    expect(opened).toBe(afterFirst);
    expect(listing.sync).toMatchObject({ running: false, accounts: [{ account: crew, lastSyncedAt: null, catchingUp: false }] });
    expect(listing.sync.accounts[0]!.error).toContain("has not allowed reading its Gmail");
    clock += 3 * 60_000;
    await contacts.list(owner);
    await contacts.sync(owner);
    expect(opened).toBeGreaterThan(afterFirst);
  });

  it("pages one address's mail by cursor: long account names and messages of the same millisecond lose nothing", async () => {
    const repository = new InMemoryNousContactsRepository();
    const account = `${"a".repeat(60)}@${"b".repeat(60)}.example.com`;
    const at = "2026-12-03T05:47:00.000Z";
    const rows = Array.from({ length: 5 }, (_, index) => ({ account: index % 2 ? account : crew, messageId: `m${index}`, threadId: `t${index}`, address: "pat@anthropic.com",
      direction: "IN" as const, subject: "Same time", from: "pat@anthropic.com", rfcMessageId: null, sentAt: at }));
    await repository.addMessages(owner, rows);
    const seen: string[] = [];
    let before: string | undefined;
    for (let page = 0; page < 10; page += 1) {
      const chunk = await repository.messages(owner, "pat@anthropic.com", [crew, account], before, 2);
      seen.push(...chunk.map((row) => row.messageId));
      if (chunk.length < 2) break;
      before = nousContactCursor(chunk.at(-1)!);
      expect(nousContactMessagesQuerySchema.safeParse({ address: "pat@anthropic.com", before }).success).toBe(true);
    }
    expect(seen.sort()).toEqual(["m0", "m1", "m2", "m3", "m4"]);
    expect(await repository.messages(owner, "pat@anthropic.com", [crew, account], "not a cursor")).toHaveLength(5);
  });

  it("answers Nous: companies, one company's addresses and one address's mail", async () => {
    const { contacts } = setup();
    await contacts.sync(owner);
    await contacts.sync(owner);
    const tool = contactToolHandlers({ contacts }).space_contacts;
    const ctx = { owner } as Parameters<typeof tool>[1];
    expect((await tool({}, ctx)).result).toContain("Anthropic [registry:anthropic]");
    const company = await tool({ company: "Anthropic" }, ctx);
    expect(company.result).toContain("Pat Example <pat@anthropic.com>");
    expect(company.result).toMatch(/Automatic \(«Αυτόματα»\):\n- Anthropic <no-reply-abc123@mail\.anthropic\.com>/);
    expect((await tool({ company: "registry:anthropic" }, ctx)).result).toContain("Pat Example <pat@anthropic.com>");
    expect(await tool({ company: "registry:nowhere" }, ctx)).toMatchObject({ ok: true, display: "No such company" });
    const first = (await contacts.list(owner)).companies[0]!;
    const many = contactToolHandlers({ contacts: { ...contacts, list: async () => ({ ...await contacts.list(owner), companies: Array.from({ length: 21 }, (_, index) => ({ ...first, id: `c${index}`, name: `Group ${index}` })) }) } }).space_contacts;
    expect((await many({ company: "Group" }, ctx)).result).toContain("Group 20");
    const mail = await tool({ address: "Pat@anthropic.com" }, ctx);
    expect(mail.ok).toBe(true);
    expect(mail.result.split("\n").slice(1).map((line) => line.slice(2, 19))).toEqual(["2026-12-03 05:47Z", "2026-12-03 04:55Z", "2026-12-02 19:36Z"]);
    expect(mail.result).toContain("thread 1a23a7170f2538d4");
    expect((await contactToolHandlers({}).space_contacts({}, ctx)).ok).toBe(false);
  });

  it("answers the tab's routes: reads for the owner, writes only from a person", async () => {
    const { contacts } = setup();
    await contacts.sync(owner);
    const app = Fastify();
    let person = true;
    registerNousContactRoutes(app, { contacts, routeOptions: {}, owner: async () => owner, parseQuery: (schema, value) => schema.parse(value),
      assertPerson: () => { if (!person) throw Object.assign(new Error("Only the operator."), { statusCode: 403 }); } });
    try {
      const listing = (await app.inject("/api/nous/contacts?q=anthropic")).json();
      expect(listing.companies[0]).toMatchObject({ id: "registry:anthropic", name: "Anthropic" });
      expect((await app.inject("/api/nous/contacts/companies/registry:anthropic")).json().addresses.map((row: { address: string }) => row.address)).toContain("pat@anthropic.com");
      expect((await app.inject("/api/nous/contacts/companies/missing")).statusCode).toBe(404);
      const mail = (await app.inject("/api/nous/contacts/messages?address=pat%40anthropic.com")).json();
      expect(mail.messages.map((row: { threadId: string }) => row.threadId)).toEqual(["1a23a7170f2538d4", "1a235f0a0e57ecf5", "1a235f0a0e57ecf5"]);
      person = false;
      expect((await app.inject({ method: "PATCH", url: "/api/nous/contacts/companies/registry:anthropic", payload: { pinned: true } })).statusCode).toBe(403);
      expect((await app.inject({ method: "POST", url: "/api/nous/contacts/companies", payload: { name: "Acme Labs", domains: ["acmelabs.io"] } })).statusCode).toBe(403);
      expect((await app.inject("/api/nous/contacts")).statusCode).toBe(200);
      person = true;
      expect((await app.inject({ method: "PATCH", url: "/api/nous/contacts/companies/registry:anthropic", payload: { pinned: true } })).json().company).toMatchObject({ pinned: true });
    } finally { await app.close(); }
  });
});

describe("MailCopilotService.readMailbox", () => {
  it("only GETs Gmail: the reader has no call that sends, labels, archives or trashes", async () => {
    const full: ConnectorCapability[] = ["MAIL_READ", "MAIL_ORGANIZE", "MAIL_SEND"] as ConnectorCapability[];
    const requests: Array<{ method: string; path: string }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      requests.push({ method: init?.method ?? "GET", path: `${url.pathname.replace("/gmail/v1/users/me", "")}${url.search}` });
      return Response.json(url.pathname.endsWith("/sendAs") ? { sendAs: [] } : url.pathname.endsWith("/threads") ? { threads: [] } : { historyId: "1" });
    });
    const service = createMailCopilotService({ repository: new InMemoryMailCopilotRepository(), gmailFetch: fetchImpl as unknown as typeof fetch,
      google: () => ({ googleConfigured: true, googleAccounts: async () => [{ email: crew, capabilities: full }, { email: "none@x.com", capabilities: [] }], googleAccessToken: async () => "token" }) });
    expect(await service.readableAccounts(owner)).toEqual([crew]);
    const reader = await service.readMailbox(owner, crew);
    expect(Object.keys(reader).sort()).toEqual(["history", "listThreads", "message", "profile", "sendAs", "thread"]);
    await reader.profile();
    await reader.sendAs();
    await reader.listThreads({ labelIds: ["SENT"], maxResults: 10 });
    await reader.thread("t1", ["From", "To", "Cc", "Message-ID"]);
    await reader.message("m1");
    await reader.history({ startHistoryId: "1", historyTypes: ["messageAdded"] });
    expect(requests.every((request) => request.method === "GET")).toBe(true);
    expect(requests.find((request) => request.path.startsWith("/threads/t1"))?.path).toContain("format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Message-ID");
    expect(requests.find((request) => request.path.startsWith("/messages/m1"))?.path).toContain("format=metadata");
  });
});
