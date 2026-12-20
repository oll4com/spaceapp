import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { MailComposeInput } from "@space/contracts";
import { approvedMailUnsendable, mailToolHandlers, sendApprovedMail } from "../src/nous/mail-tools.js";
import type { NousToolContext } from "../src/nous/tool-deps.js";
import * as reviewed from "../src/mail-copilot/reviewed-reply-pair.js";
import { createGmailClient } from "../src/mail-copilot/gmail-client.js";
import { decisionMailRoute, reviewedReply, reserveReply } from "../src/mail-copilot/reviewed-reply-pair.js";

const owner = "user:example";
const first: MailComposeInput = { account: "one@example.invalid", to: ["recipient@example.invalid"], cc: [], bcc: [],
  subject: "Re: Request", text: "Checking in.", threadId: "t1", inReplyToMessageId: "m1" };
const copy = { ...first, account: "two@example.invalid", threadId: "t2", inReplyToMessageId: "m2" };
const hash = (values: unknown[]) => createHash("sha256").update(JSON.stringify(values)).digest("hex");
const binding = (mail: MailComposeInput) => hash([owner, mail.account, mail.threadId, mail.inReplyToMessageId]);
const pair = { gmail: binding(first), company: binding(copy), content: hash([first.to, first.subject, first.text]) };

describe("operator-reviewed reply pair", () => {
  it("binds both copies to the same content, each to its own sender, original and owner", () => {
    expect(reviewedReply(owner, first, pair)?.route).toBe("gmail");
    expect(reviewedReply(owner, copy, pair)?.route).toBe("company");
    for (const mail of [first, copy]) {
      expect(reviewedReply(owner, mail)).toBeNull();
      expect(reviewedReply("user:other", mail, pair)).toBeNull();
      for (const patch of [{ account: "other@example.invalid" }, { threadId: "new" }, { inReplyToMessageId: "new" },
        { text: "changed" }, { subject: "changed" }, { to: ["other@example.invalid"] }, { to: [...mail.to, ...mail.to] },
        { cc: mail.to }, { bcc: mail.to }, { track: { names: {} } }]) expect(reviewedReply(owner, { ...mail, ...patch }, pair)).toBeNull();
    }
  });
  it("keeps only the pinned company copy on its reviewed transport after its IMAP inbox connects", () => {
    const accounts = [first.account, copy.account];
    expect(decisionMailRoute(owner, copy, [first.account], pair)).toBe("reviewed-company");
    expect(decisionMailRoute(owner, copy, accounts, pair)).toBe("reviewed-company");
    expect(decisionMailRoute(owner, first, accounts, pair)).toBe("mailbox");
    expect(decisionMailRoute(owner, { ...copy, text: "Edited." }, accounts, pair)).toBe("mailbox");
    expect(decisionMailRoute("user:other", copy, accounts, pair)).toBe("mailbox");
    expect(decisionMailRoute(owner, { ...copy, account: "other@example.invalid" }, accounts, pair)).toBe("lookup-company");
  });
  it("uses the company registry for preview, approval validation and delivery even when the inbox is readable", async () => {
    const dir = await mkdtemp(join(tmpdir(), "space-pair-transport-"));
    const file = join(dir, "identities.json");
    const routeFor = reviewed.decisionMailRoute;
    const routeSpy = vi.spyOn(reviewed, "decisionMailRoute").mockImplementation((who, draft, accounts) => routeFor(who, draft, accounts, pair));
    try {
      const accounts = async () => [first.account, copy.account];
      const gmail = vi.fn(async () => "IMAP cannot send");
      const api = { readableAccounts: accounts, draftUnsendable: gmail };
      const mail = { accounts, search: vi.fn(), read: vi.fn(), sendsFrom: vi.fn() };
      const tools = mailToolHandlers({ mail, rooms: async () => [] }, file);
      await writeFile(file, JSON.stringify({ addresses: [{ address: copy.account, vm_lab_f: { forwardsTo: [first.account] } }] }));
      const preview = await tools.space_mail_compose({ ...copy, saveDraft: false }, { owner } as NousToolContext);
      expect(preview).toMatchObject({ ok: true, result: expect.stringContaining(`From: ${copy.account} (public-host Exim`) });
      expect(mail.sendsFrom).not.toHaveBeenCalled();
      expect(await approvedMailUnsendable(api, owner, copy, file)).toBeNull();
      expect(gmail).not.toHaveBeenCalled();
      expect(await approvedMailUnsendable(api, owner, { ...copy, text: "Edited" }, file)).toBe("IMAP cannot send");
      await writeFile(file, JSON.stringify({ addresses: [] }));
      expect(await approvedMailUnsendable(api, owner, copy, file)).toContain("no company identity");
      const send = vi.fn(), deliver = vi.fn();
      await expect(sendApprovedMail({ readableAccounts: accounts, send, thread: vi.fn(), threads: vi.fn(), readMailbox: vi.fn() }, owner,
        { type: "MAIL_SEND", mail: copy }, "test-decision", { identitiesFile: file, deliver, pause: async () => {} })).rejects.toThrow("company identity");
      expect(send).not.toHaveBeenCalled();
      expect(deliver).not.toHaveBeenCalled();
    } finally { routeSpy.mockRestore(); await rm(dir, { recursive: true, force: true }); }
  });
  it("reserves once across concurrent approvals and retries, independently per sender", async () => {
    const dir = await mkdtemp(join(tmpdir(), "space-reviewed-pair-"));
    try {
      const claim = (mail: MailComposeInput) => reserveReply(reviewedReply(owner, mail, pair)!, dir);
      const done = await Promise.allSettled([claim(first), claim(first), claim(copy)]);
      expect(done.filter((result) => result.status === "fulfilled")).toHaveLength(2);
      await expect(claim(copy)).rejects.toThrow("already reserved");
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
  it("does not retry a one-time delivery when Gmail gives an ambiguous response", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 503 }));
    const client = createGmailClient({ accessToken: "test", fetchImpl });
    await expect(client.send("test", first.threadId, true)).rejects.toThrow();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
