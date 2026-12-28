import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { InMemorySpaceStore } from "@space/runtime";
import { InMemoryMailCopilotRepository } from "@space/db";
import type { ImapFlow } from "imapflow";
import { createImapMailClient, type ImapPool, decodeWords, headerList, imapQuery } from "../src/mail-copilot/imap-client.js";
import { createMailCopilotService } from "../src/mail-copilot/service.js";

type Message = { uid: number; from: string; subject: string; plain: string; seen?: boolean; at?: string };

/** An INBOX and an Archive folder in memory with the few ImapFlow calls the reader makes. */
function fakeImap(password: string) {
  const inbox: Message[] = [];
  const folders = new Map([["INBOX", inbox]]);
  const capabilities = new Set(["MOVE"]);
  let uidNext = 1;
  const logins: string[] = [];
  const clients: Array<{ usable: boolean; closed: boolean; silent: boolean }> = [];
  const open = async (_config: unknown, pass: string) => {
    if (pass !== password) throw new Error("Authentication failed");
    logins.push(pass);
    // Like a real session: what a SELECT or NOOP last saw, not the server's current state.
    let seen = uidNext;
    let messages = inbox;
    const client = {
      capabilities,
      usable: true,
      closed: false,
      silent: false,
      get mailbox() { return { uidValidity: messages === inbox ? 7n : 9n, uidNext: seen, exists: messages.length }; },
      mailboxOpen: async () => { if (client.silent) return new Promise(() => undefined); seen = uidNext; return client.mailbox; },
      noop: async () => { seen = uidNext; },
      close: () => { client.closed = true; client.usable = false; },
      getMailboxLock: async (path: string) => {
        const folder = folders.get(path);
        if (!folder) throw Object.assign(new Error("Mailbox doesn't exist"), { mailboxMissing: true });
        if (messages !== folder) { messages = folder; seen = uidNext; }
        return { release: () => undefined };
      },
      mailboxCreate: async (path: string) => { const created = !folders.has(path); if (created) folders.set(path, []); return { path, created }; },
      mailboxSubscribe: async () => true,
      messageMove: async (uid: string, path: string) => {
        const [message] = messages.splice(messages.findIndex((entry) => entry.uid === Number(uid)), 1);
        folders.get(path)!.push({ ...message!, uid: uidNext });
        return { path, destination: path, uidValidity: path === "INBOX" ? 7n : 9n, uidMap: new Map([[Number(uid), uidNext++]]) };
      },
      status: async () => ({ messages: inbox.length, unseen: inbox.filter((message) => !message.seen).length }),
      search: async (query: { uid?: string; from?: string }) => messages.filter((message) => {
        if (query.uid) return message.uid >= Number(query.uid.split(":")[0]);
        return !query.from || message.from.includes(query.from);
      }).map((message) => message.uid),
      fetchOne: async (uid: string) => {
        const message = messages.find((entry) => entry.uid === Number(uid) && entry.uid < seen);
        if (!message) return false;
        return { uid: message.uid, flags: new Set(message.seen ? ["\\Seen"] : []), internalDate: new Date(message.at ?? "2026-12-14T06:00:00Z"), size: message.plain.length,
          headers: Buffer.from(`From: ${message.from}\r\nTo: work@example.invalid\r\nSubject: ${message.subject}\r\nDate: Mon, 14 Dec 2026 06:00:00 +0000\r\n\r\n`),
          bodyStructure: { type: "text/plain", size: message.plain.length } };
      },
      download: async (uid: string) => ({ meta: {}, content: Readable.from([Buffer.from(messages.find((entry) => entry.uid === Number(uid))!.plain)]) }),
      messageFlagsAdd: async (uid: string) => { messages.find((entry) => entry.uid === Number(uid))!.seen = true; return true; },
      messageFlagsRemove: async (uid: string) => { messages.find((entry) => entry.uid === Number(uid))!.seen = false; return true; },
      logout: async () => { client.closed = true; }
    };
    clients.push(client);
    return client as unknown as ImapFlow;
  };
  return { open, logins, clients, folders, capabilities, receive: (message: Omit<Message, "uid">) => { inbox.push({ ...message, uid: uidNext }); uidNext += 1; } };
}

const crypto = {
  seal: (plain: string, context: string) => `${context}::${Buffer.from(plain).toString("base64")}`,
  open: (sealed: string, context: string) => {
    if (!sealed.startsWith(`${context}::`)) throw new Error("wrong context");
    return Buffer.from(sealed.slice(context.length + 2), "base64").toString("utf8");
  }
};

describe("Mail Copilot IMAP mailboxes (plan clipboard:c9d6Ld3lwEvJ)", () => {
  it("turns a Gmail search into an IMAP SEARCH and decodes headers", () => {
    const now = Date.parse("2026-12-14T00:00:00Z");
    expect(imapQuery("from:billing@example.invalid newer_than:2d invoice -in:spam is:unread", now))
      .toEqual({ from: "billing@example.invalid", since: new Date(now - 2 * 86_400_000), seen: false, body: "invoice" });
    const since = new Date(now - 86_400_000);
    expect(imapQuery("(from:a@example.invalid OR from:b@example.invalid) newer_than:1d", now))
      .toEqual({ or: [{ from: "a@example.invalid", since }, { from: "b@example.invalid", since }] });
    // 22/12: historyEvidence's searches were read as words in the bodies, so no IMAP mailbox ever answered.
    expect(imapQuery("{to:vendor.example cc:vendor.example bcc:vendor.example}")).toEqual({ or: [{ to: "vendor.example" }, { cc: "vendor.example" }, { bcc: "vendor.example" }] });
    expect(imapQuery("{from:vendor.example} subject:(verify OR confirm)")).toEqual({ or: [{ from: "vendor.example", subject: "verify" }, { from: "vendor.example", subject: "confirm" }] });
    expect(imapQuery("from:a@example.invalid (price list) -{from:b@example.invalid is:unread}")).toEqual({ from: "a@example.invalid", body: "price list" });
    expect(imapQuery("in:anywhere has:attachment")).toEqual({});
    expect(imapQuery("{from:a@example.invalid category:promotions}")).toEqual({});
    expect(imapQuery(undefined)).toEqual({});
    expect(decodeWords("=?UTF-8?B?zprOsc67zrfOvM6tz4HOsQ==?= =?ISO-8859-7?Q?=EA=EF=F3=EC=E5?=")).toBe("Καλημέρακοσμε");
    expect(headerList("Subject: one\r\n two\r\nFrom: A <a@example.invalid>\r\n")).toEqual([{ name: "Subject", value: "one two" }, { name: "From", value: "A <a@example.invalid>" }]);
  });

  it("connects a mailbox only after a login works, keeps the password sealed, syncs new INBOX mail into the copilot and refuses writes", async () => {
    const owner = "user:owner";
    const imap = fakeImap("right");
    const repository = new InMemoryMailCopilotRepository(() => "2026-12-14T06:00:00.000Z");
    const service = createMailCopilotService({ google: () => null, repository, crypto, imapOpen: imap.open, now: () => "2026-12-14T06:00:00.000Z",
      kickoff: { ready: async () => true, send: async () => undefined } });
    const input = { email: "Work@Example.invalid", host: "mail.example.invalid", port: 993, secure: true, user: "work@example.invalid" };
    await expect(service.connectImap(owner, { ...input, password: "wrong" })).rejects.toThrow(/IMAP login or INBOX read failed/);
    expect(await repository.listImapAccounts(owner)).toEqual([]);
    await service.connectImap(owner, { ...input, password: "right" });
    const [stored] = await repository.listImapAccounts(owner);
    expect(stored!.accountEmail).toBe("work@example.invalid");
    expect(JSON.stringify(stored)).not.toContain("right\"");
    expect(await service.imapAccounts(owner)).toEqual([{ email: "work@example.invalid", host: "mail.example.invalid", port: 993, user: "work@example.invalid" }]);

    const store = new InMemorySpaceStore();
    const room = store.createRoom({ name: "Mail", initialPaneCount: 0 });
    const pane = store.createPane({ roomId: room.id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
    const [account] = await service.accounts(owner, pane);
    expect(account).toMatchObject({ email: "work@example.invalid", access: "read", inPane: true, unread: 0, total: 0, imap: true });

    expect((await service.syncAccount(owner, pane, "work@example.invalid")).created).toBe(0); // the first look only sets the cursor
    imap.receive({ from: "Client <client@example.invalid>", subject: "Question about the offer", plain: "Can you send the price list?" });
    expect((await service.syncAccount(owner, pane, "work@example.invalid")).created).toBe(1);
    expect((await service.syncAccount(owner, pane, "work@example.invalid")).created).toBe(0);
    const [event] = await repository.listEvents(owner, { types: ["MAIL_RECEIVED"] });
    expect(event).toMatchObject({ accountEmail: "work@example.invalid", threadId: "7-1", messageId: "7-1", status: "PENDING", message: "New mail: Question about the offer from Client" });
    expect(event!.payload.snippet).toBe("Can you send the price list?");

    // Operator 22/12 («θέλω να τρέχει όλα τα email»): the hourly pass offers every IMAP mail without a decision, once; the inbox never empties.
    const accounts = ["work@example.invalid"];
    imap.receive({ from: "Reports <reports@example.invalid>", subject: "An old report", plain: "Nothing to do" });
    const pass = async (offerSkipped = false) => (await service.scanBacklog(owner, pane, null, true, offerSkipped, accounts)).created;
    expect(await pass()).toBe(1); // 7-1 already waits as new mail
    expect(await pass()).toBe(0);
    const [old] = await repository.listEvents(owner, { types: ["TRIAGE"], status: ["PENDING"] });
    expect(old).toMatchObject({ accountEmail: "work@example.invalid", threadId: "7-2", message: "Triage: An old report from Reports" });
    await service.syncAccount(owner, pane, "work@example.invalid");
    expect((await repository.getEvent(owner, old!.id))!.status).toBe("PENDING");
    // New mail goes before the backlog, and a decided mail never comes again, not even with the daily pass.
    expect((await repository.takeNextItem(owner, pane.id, 60_000))!.type).toBe("MAIL_RECEIVED");
    for (const item of await repository.listEvents(owner, { types: ["TRIAGE", "MAIL_RECEIVED"] })) if (item.status !== "DONE") await service.reportItem(owner, pane, { eventId: item.id, outcome: "skipped", summary: "Nothing to do", memoryIds: [] });
    expect(await pass(true)).toBe(0);
    expect(await service.inboxCounts(owner, pane)).toEqual([]);

    const client = createImapMailClient({ account: "work@example.invalid", config: stored!.config, password: "right", open: imap.open });
    expect(JSON.stringify(await client.thread("7-1", "full"))).toContain(Buffer.from("Can you send the price list?").toString("base64url"));
    expect((await client.listThreads({ q: "from:client@example.invalid", maxResults: 10 })).ids).toEqual(["7-1"]);
    await expect(client.modifyThread("7-1", { addLabelIds: [], removeLabelIds: ["INBOX", "UNREAD"] })).rejects.toThrow(/only reads/);
    // 17/12: read state is the one write, so opening IMAP mail lowers the inbox count (708 of 776 unread were IMAP).
    await expect(client.modifyThread("7-1", { addLabelIds: ["STARRED"], removeLabelIds: ["UNREAD"] })).rejects.toThrow(/only reads/);
    expect((await service.accounts(owner, pane))[0]).toMatchObject({ unread: 2, total: 2 });
    await service.modify(owner, pane, "7-1", { account: "work@example.invalid", action: "read" });
    expect((await service.accounts(owner, pane))[0]).toMatchObject({ unread: 1, total: 2 });
    await service.modify(owner, pane, "7-1", { account: "work@example.invalid", action: "unread" });
    expect((await service.accounts(owner, pane))[0]).toMatchObject({ unread: 2, total: 2 });
    await expect(client.message("6-1", "metadata")).rejects.toThrow(/no longer in the mailbox/);
    expect(await service.disconnectImap(owner, "WORK@example.invalid")).toBe(true);
    expect(await service.accounts(owner, pane)).toEqual([]);
  });

  it("moves settled mail to the Archive folder once it is a day old, finds it by its old id, and keeps what the operator moves back (22/12)", async () => {
    const owner = "user:owner", account = "work@example.invalid";
    let clock = "2026-12-14T06:00:00.000Z";
    const imap = fakeImap("right");
    const repository = new InMemoryMailCopilotRepository(() => clock);
    const service = createMailCopilotService({ google: () => null, repository, crypto, imapOpen: imap.open, now: () => clock, kickoff: { ready: async () => true, send: async () => undefined } });
    await service.connectImap(owner, { email: account, host: "mail.example.invalid", port: 993, secure: true, user: "work", password: "right" });
    const store = new InMemorySpaceStore();
    const pane = store.createPane({ roomId: store.createRoom({ name: "Mail", initialPaneCount: 0 }).id, title: "Mail Copilot", mode: "MAIL_COPILOT", terminalRuntimeId: "cli:claude" });
    await service.syncAccount(owner, pane, account);
    imap.receive({ from: "Reports <reports@example.invalid>", subject: "An old report", plain: "Nothing to do" });
    imap.receive({ from: "Client <client@example.invalid>", subject: "Please decide", plain: "Yes or no?" });
    imap.receive({ from: "Later <later@example.invalid>", subject: "A newer report", plain: "Nothing to do", at: "2026-12-15T05:00:00Z" });
    const pass = async () => { const result = await service.scanBacklog(owner, pane, null, true, false, [account]); expect(result.failed).toEqual([]); return result.created; };
    const inbox = () => imap.folders.get("INBOX")!.map((message) => message.subject);
    expect((await service.syncAccount(owner, pane, account)).created).toBe(3);
    for (const item of await repository.listEvents(owner, { types: ["MAIL_RECEIVED"] })) {
      if (item.threadId === "7-2") {
        await repository.createEvent({ ownerUserId: owner, paneId: pane.id, runId: null, accountEmail: account, threadId: "7-2", messageId: null, type: "NEEDS_USER", status: "PENDING", message: "Decide", payload: {} });
      } else await service.reportItem(owner, pane, { eventId: item.id, outcome: "skipped", summary: "Nothing to do", memoryIds: [] });
    }
    // Under a day old nothing moves: other copilots read the same inbox.
    await expect(service.modify(owner, pane, "7-1", { account, action: "archive" }, "agent")).rejects.toThrow(/stays in its inbox for a day/);
    expect(inbox()).toHaveLength(3);
    clock = "2026-12-15T07:00:00.000Z";
    // A server that cannot move changes nothing and says so.
    imap.capabilities.clear();
    await pass();
    const notes = async () => (await repository.listEvents(owner, { types: ["NOTE"] })).map((event) => event.message);
    await vi.waitFor(async () => expect(await notes()).toEqual([expect.stringContaining("cannot move mail")]));
    expect(inbox()).toHaveLength(3);
    imap.capabilities.add("MOVE");
    expect(await pass()).toBe(0);
    await vi.waitFor(async () => expect(await notes()).toContain(`Archived 1 settled mail(s) of ${account}`));
    expect(inbox()).toEqual(["Please decide", "A newer report"]);
    expect(imap.folders.get("Archive")!.map((message) => message.subject)).toEqual(["An old report"]);
    expect((await service.accounts(owner, pane))[0]).toMatchObject({ total: 2 });
    // The copilot's old links open it, and a search finds it.
    const opened = await service.thread(owner, pane, account, "7-1");
    expect(opened.messages[0]!.subject).toBe("An old report");
    const client = createImapMailClient({ account, config: { host: "mail.example.invalid", port: 993, secure: true, user: "work" }, password: "right", open: imap.open });
    expect((await client.listThreads({ q: "from:reports@example.invalid", maxResults: 10 })).ids).toEqual(["9-4-archive"]);
    expect((await client.listThreads({ labelIds: ["INBOX"], q: "from:reports@example.invalid", maxResults: 10 })).ids).toEqual([]);
    expect((await client.message("9-4-archive", "metadata")).labelIds).toEqual(["UNREAD"]);
    clock = "2026-12-15T08:00:00.000Z";
    // Moved back by the operator: no new item, no second archive, and the old id still opens it.
    await service.modify(owner, pane, "7-1", { account, action: "unarchive" });
    expect(inbox()).toContain("An old report");
    expect((await service.syncAccount(owner, pane, account)).created).toBe(0);
    clock = "2026-12-20T07:00:00.000Z";
    expect(await pass()).toBe(0);
    await vi.waitFor(async () => expect((await notes()).filter((note) => note.startsWith("Archived 1 "))).toHaveLength(2));
    expect(inbox()).toEqual(["Please decide", "An old report"]);
    expect((await service.thread(owner, pane, account, "7-1")).messages[0]!.subject).toBe("An old report");
  });

  it("reuses a client's logins, one for each parallel call, and replaces a dropped one (22/12: 3.5 s a login, one per call)", async () => {
    vi.useFakeTimers();
    try {
      const imap = fakeImap("right");
      imap.receive({ from: "Client <client@example.invalid>", subject: "Price list", plain: "Hello" });
      const client = createImapMailClient({ account: "work@example.invalid", config: { host: "mail.example.invalid", port: 993, secure: true, user: "work" }, password: "right", open: imap.open });
      await client.profile();
      await client.listThreads({ q: "from:client@example.invalid", maxResults: 10 });
      expect(imap.clients).toHaveLength(1);
      const parallel = () => Promise.all([client.profile(), client.profile()]);
      await parallel();
      await parallel();
      expect(imap.clients).toHaveLength(2);
      imap.clients[1]!.usable = false;
      await parallel();
      expect(imap.clients).toHaveLength(3);
      expect(imap.clients.filter((one) => one.closed)).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(imap.clients.map((one) => one.closed)).toEqual([true, false, true]);
    } finally { vi.useRealTimers(); }
  });

  it("keeps a mailbox's login open between operations without missing new mail or trusting a dead connection", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      const imap = fakeImap("right");
      const pool: ImapPool = new Map();
      const config = { host: "mail.example.invalid", port: 993, secure: true, user: "work" };
      const client = (password = "right") => createImapMailClient({ account: "work@example.invalid", config, password, open: imap.open, pool });
      const mail = { from: "Client <client@example.invalid>", subject: "Price list", plain: "Hello" };
      const { historyId } = await client().profile();
      // Every minute a sync, each a new client: one login, and the mail that came in between is found.
      for (let minute = 1; minute <= 10; minute += 1) {
        await vi.advanceTimersByTimeAsync(60_000);
        imap.receive(mail);
        expect((await client().history({ startHistoryId: String(historyId) })).history?.[0]?.messagesAdded).toHaveLength(minute);
      }
      expect(imap.clients).toHaveLength(1);
      // A mail listed by another login after this one's SELECT is read, not reported as deleted.
      const same = client();
      await same.profile();
      imap.receive(mail);
      expect((await same.thread("7-11", "metadata")).id).toBe("7-11");
      // Another password never gets the open login.
      await expect(client("wrong").profile()).rejects.toThrow(/Authentication failed/);
    } finally { vi.useRealTimers(); }
  });

  it("logs in again when a kept login no longer answers", async () => {
    const imap = fakeImap("right");
    const pool: ImapPool = new Map();
    const client = () => createImapMailClient({ account: "work@example.invalid", config: { host: "mail.example.invalid", port: 993, secure: true, user: "work" }, password: "right", open: imap.open, pool });
    await client().profile();
    imap.clients[0]!.silent = true;
    await new Promise((resolve) => setTimeout(resolve, 5));
    await client().profile();
    expect(imap.clients.map((one) => one.closed)).toEqual([true, false]);
  }, 10_000);
});
