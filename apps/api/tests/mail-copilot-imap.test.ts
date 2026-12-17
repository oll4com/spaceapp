import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { InMemorySpaceStore } from "@space/runtime";
import { InMemoryMailCopilotRepository } from "@space/db";
import type { ImapFlow } from "imapflow";
import { createImapMailClient, decodeWords, headerList, imapQuery } from "../src/mail-copilot/imap-client.js";
import { createMailCopilotService } from "../src/mail-copilot/service.js";

type Message = { uid: number; from: string; subject: string; plain: string; seen?: boolean };

/** An INBOX in memory with the few ImapFlow calls the reader makes. */
function fakeImap(password: string) {
  const messages: Message[] = [];
  let uidNext = 1;
  const logins: string[] = [];
  const open = async (_config: unknown, pass: string) => {
    if (pass !== password) throw new Error("Authentication failed");
    logins.push(pass);
    const client = {
      get mailbox() { return { uidValidity: 7n, uidNext, exists: messages.length }; },
      getMailboxLock: async () => ({ release: () => undefined }),
      status: async () => ({ messages: messages.length, unseen: messages.filter((message) => !message.seen).length }),
      search: async (query: { uid?: string; from?: string }) => messages.filter((message) => {
        if (query.uid) return message.uid >= Number(query.uid.split(":")[0]);
        return !query.from || message.from.includes(query.from);
      }).map((message) => message.uid),
      fetchOne: async (uid: string) => {
        const message = messages.find((entry) => entry.uid === Number(uid));
        if (!message) return false;
        return { uid: message.uid, flags: new Set(message.seen ? ["\\Seen"] : []), internalDate: new Date("2026-12-14T06:00:00Z"), size: message.plain.length,
          headers: Buffer.from(`From: ${message.from}\r\nTo: work@example.invalid\r\nSubject: ${message.subject}\r\nDate: Mon, 14 Dec 2026 06:00:00 +0000\r\n\r\n`),
          bodyStructure: { type: "text/plain", size: message.plain.length } };
      },
      download: async (uid: string) => ({ meta: {}, content: Readable.from([Buffer.from(messages.find((entry) => entry.uid === Number(uid))!.plain)]) }),
      messageFlagsAdd: async (uid: string) => { messages.find((entry) => entry.uid === Number(uid))!.seen = true; return true; },
      messageFlagsRemove: async (uid: string) => { messages.find((entry) => entry.uid === Number(uid))!.seen = false; return true; },
      logout: async () => undefined
    };
    return client as unknown as ImapFlow;
  };
  return { open, logins, receive: (message: Omit<Message, "uid">) => { messages.push({ ...message, uid: uidNext }); uidNext += 1; } };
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
    expect(imapQuery("(from:a@example.invalid OR from:b@example.invalid) newer_than:1d", Date.parse("2026-12-14T00:00:00Z"))).toEqual({ since: new Date("2026-12-13T00:00:00Z") });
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
    expect(account).toMatchObject({ email: "work@example.invalid", access: "read", inPane: true, unread: 0, imap: true });

    expect((await service.syncAccount(owner, pane, "work@example.invalid")).created).toBe(0); // the first look only sets the cursor
    imap.receive({ from: "Client <client@example.invalid>", subject: "Question about the offer", plain: "Can you send the price list?" });
    expect((await service.syncAccount(owner, pane, "work@example.invalid")).created).toBe(1);
    expect((await service.syncAccount(owner, pane, "work@example.invalid")).created).toBe(0);
    const [event] = await repository.listEvents(owner, { types: ["MAIL_RECEIVED"] });
    expect(event).toMatchObject({ accountEmail: "work@example.invalid", threadId: "7-1", messageId: "7-1", status: "PENDING", message: "New mail: Question about the offer from Client" });
    expect(event!.payload.snippet).toBe("Can you send the price list?");

    // 14/12 stable: inbox scans offered a read-only IMAP inbox's whole backlog (549 old mails, a card each); they skip it, and waiting items close on sync.
    const stale = await repository.createEvent({ ownerUserId: owner, paneId: pane.id, runId: null, accountEmail: "work@example.invalid", threadId: "7-1", messageId: "7-1",
      type: "TRIAGE", status: "PENDING", message: "Triage: an old mail", payload: {} });
    expect((await service.scanBacklog(owner, pane, null, true, false)).created).toBe(0);
    expect(await service.inboxCounts(owner, pane)).toEqual([]);
    await service.syncAccount(owner, pane, "work@example.invalid");
    expect((await repository.getEvent(owner, stale.id))!.status).toBe("DONE");

    const client = createImapMailClient({ account: "work@example.invalid", config: stored!.config, password: "right", open: imap.open });
    expect(JSON.stringify(await client.thread("7-1", "full"))).toContain(Buffer.from("Can you send the price list?").toString("base64url"));
    expect((await client.listThreads({ q: "from:client@example.invalid", maxResults: 10 })).ids).toEqual(["7-1"]);
    await expect(client.modifyThread("7-1", { addLabelIds: [], removeLabelIds: ["INBOX"] })).rejects.toThrow(/only reads/);
    // 17/12: read state is the one write, so opening IMAP mail lowers the inbox count (708 of 776 unread were IMAP).
    await expect(client.modifyThread("7-1", { addLabelIds: ["STARRED"], removeLabelIds: ["UNREAD"] })).rejects.toThrow(/only reads/);
    expect((await service.accounts(owner, pane))[0]!.unread).toBe(1);
    await service.modify(owner, pane, "7-1", { account: "work@example.invalid", action: "read" });
    expect((await service.accounts(owner, pane))[0]!.unread).toBe(0);
    await service.modify(owner, pane, "7-1", { account: "work@example.invalid", action: "unread" });
    expect((await service.accounts(owner, pane))[0]!.unread).toBe(1);
    await expect(client.message("6-1", "metadata")).rejects.toThrow(/no longer in the mailbox/);
    expect(await service.disconnectImap(owner, "WORK@example.invalid")).toBe(true);
    expect(await service.accounts(owner, pane)).toEqual([]);
  });
});
