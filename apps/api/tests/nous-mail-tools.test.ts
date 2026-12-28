import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { MOBILE_ROUTE_SCOPES, mobileRouteAllows, nousDecisionActionSchema, type MailThread } from "@space/contracts";
import { InMemorySpaceStore } from "@space/runtime";
import { createApp } from "../src/app.js";
import { getApiConfig } from "../src/config.js";
import { registerMailCopilotRoutes } from "../src/mail-copilot/routes.js";
import { approvedMailUnsendable, mailToolHandlers, sendApprovedMail } from "../src/nous/mail-tools.js";
import { NOUS_CLOUD_OPERATOR_TOOLS } from "../src/nous/nous-cloud-operator.js";
import { schemas } from "../src/nous/tool-definitions.js";
import type { NousToolContext } from "../src/nous/tool-deps.js";

// Plan clipboard:pmNfryW0N_6D step 1 (operator 30/11: Nous Cloud only read mail): compose with a preview, send only on the operator's yes, organize, file attachments.
const ctx = { owner: "user:o" } as NousToolContext;
const thread: MailThread = { threadId: "t1", account: "me@gmail.com", subject: "Invoice", messages: [
  { messageId: "m1", attachments: [{ attachmentId: "inline", filename: "logo.png", mimeType: "image/png", size: 3, contentId: "logo" }, { attachmentId: "a1", filename: "Invoice 7.pdf", mimeType: "application/pdf", size: 4 }] }
] } as unknown as MailThread;
function deps() {
  const mail = {
    search: vi.fn(), read: vi.fn(async () => thread), accounts: vi.fn(async () => ["me@gmail.com"]),
    draft: vi.fn(async () => ({ draftId: "d1", messageId: "dm1" })), modify: vi.fn(async () => ({})),
    attachment: vi.fn(async () => ({ data: Buffer.from("%PDF"), filename: "Invoice 7.pdf", mimeType: "application/pdf" }))
  };
  const agentFiles = { add: vi.fn(async () => ({ id: "artifact:x", byteSize: 4 })) };
  return { mail, agentFiles, rooms: vi.fn(async () => [{ id: "room:a", name: "Main" }]) as never, tools: mailToolHandlers({ mail, agentFiles, rooms: async () => [{ id: "room:a", name: "Main" }] as never }) };
}

describe("Nous mail tools", () => {
  it("compose previews the mail, sends nothing, and hands the exact MAIL_SEND action; saveDraft also keeps a Gmail draft", async () => {
    const { mail, tools } = deps();
    const args = schemas.space_mail_compose.parse({ account: "ME@gmail.com", to: ["anna@acme.com"], subject: "Re: Invoice", text: "Paid today.", threadId: "t1", inReplyToMessageId: "m1" });
    const out = await tools.space_mail_compose(args, ctx);
    expect(out.ok).toBe(true);
    expect(out.result).toContain("NOT sent.");
    expect(out.result).toContain("From: me@gmail.com\nTo: anna@acme.com\nSubject: Re: Invoice\nIn thread t1, answering m1\n\nPaid today.");
    const action = JSON.parse(/"action": (\{.*?\}\}), \.\.\./.exec(out.result)![1]!);
    expect(nousDecisionActionSchema.parse(action)).toEqual({ type: "MAIL_SEND", mail: { account: "me@gmail.com", to: ["anna@acme.com"], cc: [], bcc: [], subject: "Re: Invoice", text: "Paid today.", threadId: "t1", inReplyToMessageId: "m1" } });
    expect(mail.draft).not.toHaveBeenCalled();
    expect((await tools.space_mail_compose({ ...args, saveDraft: true }, ctx)).result).toContain("Saved as Gmail draft d1");
    expect(mail.draft).toHaveBeenCalledTimes(1);
    expect(await tools.space_mail_compose({ ...args, account: "other@gmail.com" }, ctx)).toMatchObject({ ok: false, result: expect.stringContaining("Nothing written: no draft, no decision.") });
  });

  it("a From that is no connected mailbox is refused, never changed; a known company identity is composed for public-host Exim (queue.md 4/12; operator nous_msg:1d430271)", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "nous-sender-ids-")), "sender-identities.json");
    await writeFile(file, JSON.stringify({ addresses: [{ address: "founders@nouscloud.example", role: "nouscloud.example founders identity" }] }));
    const { mail } = deps();
    const tools = mailToolHandlers({ mail, rooms: async () => [] }, file);
    const compose = (account: string) => tools.space_mail_compose(schemas.space_mail_compose.parse({ account, to: ["supportmail@techsupport.microsoft.com"], subject: "Re: Case 1", text: "Hi.", threadId: "t1", saveDraft: true }), ctx);
    const known = await compose("founders@nouscloud.example");
    expect(known.ok).toBe(true);
    expect(known.result).toContain("From: founders@nouscloud.example (public-host Exim, copy to space_mailbox_2@gmail.com)\nTo: supportmail@techsupport.microsoft.com");
    expect(known.result).toContain("No Gmail draft: founders@nouscloud.example has no Gmail account.");
    expect(known.result).toContain('"action": {"type":"MAIL_SEND","mail":{"account":"founders@nouscloud.example"');
    const unknown = await compose("space_owner@spaceapp.example");
    expect(unknown.ok).toBe(false);
    expect(unknown.result).toContain("space_owner@spaceapp.example is not a connected Gmail account (Gmail sends only from me@gmail.com), and Nous never changes a From. Nothing written: no draft, no decision.");
    expect(unknown.result).toContain("space_owner@spaceapp.example is not in it) and send through the public-host Exim route");
    expect((await mailToolHandlers({ mail, rooms: async () => [] }, join(file, "missing")).space_mail_compose(schemas.space_mail_compose.parse({ account: "lab@example.invalid", to: ["a@b.co"], subject: "", text: "x" }), ctx)).result).toContain("(it could not be read)");
    expect(mail.draft).not.toHaveBeenCalled();
    expect(unknown.result).toContain("(resolveSender could not be asked.)");
  });

  it("the refusal names the sender resolveSender chose for that counterpart (queue.md 4/12: founders@nouscloud.example refused 3/12, 1 of 2 failed)", async () => {
    const { mail } = deps();
    const pick = vi.fn(async (): Promise<{ from: string | null; reason: string; candidates: string[] }> => ({ from: "ME@gmail.com", reason: "correspondence: Case 1 (2026-12-01)", candidates: ["ME@gmail.com"] }));
    const file = join(await mkdtemp(join(tmpdir(), "nous-sender-ids-")), "sender-identities.json");
    await writeFile(file, JSON.stringify({ addresses: [{ address: "space_owner@spaceapp.example", role: "SpaceApp founder identity" }] }));
    const tools = mailToolHandlers({ mail: { ...mail, sender: pick }, rooms: async () => [] }, file);
    const compose = () => tools.space_mail_compose(schemas.space_mail_compose.parse({ account: "founders@nouscloud.example", to: ["supportmail@techsupport.microsoft.com"], subject: "Re: Case 1", text: "Hi.", threadId: "t1" }), ctx);
    // Daily Nous errors 4/12 13:53Z: an answer naming the From that goes (connected or a known identity) is a gate, not a failed call.
    const connected = await compose();
    expect(connected).toMatchObject({ ok: false, refused: true });
    expect(connected.result).toContain('For supportmail@techsupport.microsoft.com resolveSender chose ME@gmail.com (correspondence: Case 1 (2026-12-01)): compose again with account "me@gmail.com".');
    pick.mockResolvedValueOnce({ from: "space_owner@spaceapp.example", reason: "application: program huawei-cloud-spark", candidates: ["space_owner@spaceapp.example"] });
    expect(await compose()).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("use space_owner@spaceapp.example, not founders@nouscloud.example.") });
    expect(pick).toHaveBeenCalledWith("user:o", expect.objectContaining({ account: "founders@nouscloud.example", to: ["supportmail@techsupport.microsoft.com"], threadId: "t1" }));
    pick.mockResolvedValueOnce({ from: "support@spaceapp.example", reason: "application: Program X", candidates: ["support@spaceapp.example"] });
    const unknown = await compose();
    expect(unknown.result).toContain("resolveSender chose support@spaceapp.example (application: Program X): use support@spaceapp.example, not founders@nouscloud.example.");
    expect(unknown.refused).toBeUndefined();
    pick.mockResolvedValueOnce({ from: null, reason: "Equally recent registration evidence names a@x.dev and b@x.dev: p; q.", candidates: ["a@x.dev", "b@x.dev"] });
    expect((await compose()).result).toContain("resolveSender chose no sender: Equally recent registration evidence names a@x.dev and b@x.dev: p; q. Candidates: a@x.dev, b@x.dev.");
    expect(mail.draft).not.toHaveBeenCalled();
  });

  it("a known alias refused for another pick names its own sending path in one line (8/12 scorecard: space_owner@nouscloud.example 4/12 13:52Z, civo.com 6/12 04:22Z)", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "nous-sender-ids-")), "sender-identities.json");
    await writeFile(file, JSON.stringify({ addresses: [{ address: "space_owner@spaceapp.example", role: "SpaceApp founder identity" }, { address: "space_owner@nouscloud.example", role: "nouscloud.example name address" }] }));
    const { mail } = deps();
    mail.accounts.mockResolvedValue(["info@example.invalid", "space_mailbox_1@gmail.com", "operator@example.invalid", "space_mailbox_2@gmail.com"]);
    const sender = vi.fn(async () => ({ from: "space_owner@spaceapp.example" as string | null, reason: "application: program huawei-cloud-spark", candidates: ["space_owner@spaceapp.example"] }));
    const why = "space_owner@spaceapp.example is the address this counterpart knows us by (registration: site sign-in civo.com (main) (2026-12-02)), and space_mailbox_1@gmail.com cannot send as it. Add the route: add space_owner@spaceapp.example under Gmail's \"Send mail as\" for space_mailbox_1@gmail.com, or send from space_owner@spaceapp.example's own account.";
    const sendsFrom = vi.fn(async () => ({ from: "space_mailbox_1@gmail.com", unsendable: why as string | null, need: "space_owner@spaceapp.example" as string | undefined }));
    const tools = mailToolHandlers({ mail: { ...mail, sender, sendsFrom }, rooms: async () => [] }, file);
    const alias = await tools.space_mail_compose(schemas.space_mail_compose.parse({ account: "space_owner@nouscloud.example", to: ["huawei@example.com"], subject: "Hi", text: "x" }), ctx);
    expect(alias).toMatchObject({ ok: false, refused: true });
    expect(alias.result).toContain("space_owner@nouscloud.example is not a connected Gmail account (Gmail sends only from info@example.invalid, space_mailbox_1@gmail.com, operator@example.invalid, space_mailbox_2@gmail.com), and Nous never changes a From. Nothing written: no draft, no decision.");
    expect(alias.result).toContain("use space_owner@spaceapp.example, not space_owner@nouscloud.example.");
    expect(alias.result).toContain("space_owner@nouscloud.example itself sends only through public-host Exim (nouscloud.example name address in sender-identities.json), to a counterpart that knows us by it.");
    const civo = await tools.space_mail_compose(schemas.space_mail_compose.parse({ account: "space_mailbox_1@gmail.com", to: ["support@civo.com"], subject: "Hi", text: "x" }), ctx);
    expect(civo).toMatchObject({ ok: false, refused: true });
    expect(civo.result).toContain(`${why} Nothing written: no draft, no decision. space_owner@spaceapp.example is a known identity`);
    expect(civo.result).toContain('Next step: compose it again with account "space_owner@spaceapp.example"; on the operator\'s yes Space sends it through public-host Exim.');
    expect(mail.draft).not.toHaveBeenCalled();
  });

  it("compose shows the From the send uses and refuses a mail it cannot send before any draft (queue.md 3/12, metric:tool:space_mail_compose)", async () => {
    const { mail } = deps();
    const sendsFrom = vi.fn(async () => ({ from: "partners@examplestore.example", unsendable: null as string | null }));
    const tools = mailToolHandlers({ mail: { ...mail, sendsFrom }, rooms: async () => [] });
    const args = schemas.space_mail_compose.parse({ account: "me@gmail.com", to: ["anna@acme.com"], subject: "Hi", text: "x", saveDraft: true });
    expect((await tools.space_mail_compose(args, ctx)).result).toContain("From: partners@examplestore.example (Send mail as of me@gmail.com)\n");
    sendsFrom.mockResolvedValueOnce({ from: "me@gmail.com", unsendable: "space_owner@spaceapp.example is the address this counterpart knows us by (application), and me@gmail.com cannot send as it. Add the route: add it." });
    const unsendable = await tools.space_mail_compose(args, ctx);
    expect(unsendable).toMatchObject({ ok: false, result: expect.stringMatching(/cannot send as it\. .*Nothing written: no draft, no decision\./) });
    expect(unsendable.refused).toBeUndefined();
    expect(mail.draft).toHaveBeenCalledTimes(1);
  });

  it("an unsendable company From names the connected account that is it, else its public-host Exim step (queue.md 3/12 REVIEW, metric:tool:space_mail_compose)", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "nous-sender-ids-")), "sender-identities.json");
    await writeFile(file, JSON.stringify({ addresses: [{ address: "space_owner@spaceapp.example", role: "spaceapp.dev founder" }] }));
    const { mail } = deps();
    mail.accounts.mockResolvedValue(["me@gmail.com", "Lab@example.invalid"]);
    const why = (need: string) => `${need} is the address this counterpart knows us by (application), and me@gmail.com cannot send as it. Add the route: add it.`;
    const sendsFrom = vi.fn(async () => ({ from: "me@gmail.com", unsendable: why("lab@example.invalid") as string | null, need: "lab@example.invalid" as string | undefined }));
    const tools = mailToolHandlers({ mail: { ...mail, sendsFrom }, rooms: async () => [] }, file);
    const args = schemas.space_mail_compose.parse({ account: "me@gmail.com", to: ["anna@acme.com"], subject: "Hi", text: "x", saveDraft: true });
    // Daily Nous errors 6/12: an answer that names a From able to send is a gate (refused), not a failed call.
    expect(await tools.space_mail_compose(args, ctx)).toMatchObject({ refused: true, result: expect.stringContaining('Nothing written: no draft, no decision. Lab@example.invalid is a connected account: compose again with account "Lab@example.invalid".') });
    sendsFrom.mockResolvedValueOnce({ from: "me@gmail.com", unsendable: why("space_owner@spaceapp.example"), need: "space_owner@spaceapp.example" });
    const outcome = await tools.space_mail_compose(args, ctx);
    expect(outcome.refused).toBe(true);
    const exim = outcome.result;
    expect(exim).toContain("space_owner@spaceapp.example is a known identity in ~/agent-workspace/nous/mail/sender-identities.json (spaceapp.dev founder)");
    expect(exim).toContain('Next step: compose it again with account "space_owner@spaceapp.example"; on the operator\'s yes Space sends it through public-host Exim.');
    expect(exim).not.toContain("MAIL_SEND");
    expect(mail.draft).not.toHaveBeenCalled();
  });

  it("an approved MAIL_SEND sends that mail as a reviewed one and says sent only when Gmail lists it under SENT (operator 30/11)", async () => {
    const send = vi.fn(async () => ({ messageId: "s1", threadId: "t1" }));
    const listed = (labelIds: string[]) => vi.fn(async () => ({ threadId: "t1", messages: [{ messageId: "s1", labelIds }] }));
    const action = { type: "MAIL_SEND" as const, mail: { account: "me@gmail.com", to: ["anna@acme.com"], cc: [], bcc: [], subject: "Hi", text: "Hello" } };
    const thread = listed(["SENT"]);
    const readableAccounts = vi.fn(async () => ["me@gmail.com"]);
    expect(await sendApprovedMail({ send, thread, readableAccounts } as never, "user:o", action, "nous_decision:d1")).toBe('Sent "Hi" from me@gmail.com to anna@acme.com (message s1, thread t1); Gmail lists it under SENT.');
    expect(send).toHaveBeenCalledWith("user:o", null, action.mail, "review");
    expect(thread).toHaveBeenCalledWith("user:o", null, "me@gmail.com", "t1");
    expect(await sendApprovedMail({ send, thread: listed(["DRAFT"]), readableAccounts } as never, "user:o", action, "nous_decision:d1")).toMatchObject({ outcomeCode: "UNCONFIRMED", outcome: expect.stringMatching(/^NOT verified as sent: .* does not list it under SENT\. Do not send it again/) });
    expect(await sendApprovedMail({ send, thread: vi.fn(async () => { throw new Error("rate limit"); }), readableAccounts } as never, "user:o", action, "nous_decision:d1")).toMatchObject({ outcome: expect.stringContaining("(the thread could not be read)") });
    await expect(sendApprovedMail(undefined, "user:o", action, "nous_decision:d1")).rejects.toThrow("Mail is unavailable");
  });

  it("an approved MAIL_SEND from a company identity with no Gmail account goes once through public-host Exim, verified by its Gmail copy (operator nous_msg:1d430271)", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "nous-exim-")), "sender-identities.json");
    await writeFile(file, JSON.stringify({ addresses: [{ address: "space_owner@spaceapp.example", role: "SpaceApp founder identity", vm_lab_f: { forwardsTo: ["space_mailbox_2@gmail.com"] } }] }));
    const deliver = vi.fn(async () => undefined);
    const route = { identitiesFile: file, deliver, pause: async () => undefined };
    const copies = vi.fn(async () => ({ threads: [] as Array<{ threadId: string; labelIds: string[] }>, nextPageToken: null }));
    const answered = { messageId: "g7", rfcMessageId: "<their-7@grainfund.example>", references: "<their-6@grainfund.example>", labelIds: ["INBOX"] };
    const mail = { send: vi.fn(), readableAccounts: vi.fn(async () => ["space_mailbox_2@gmail.com"]), threads: copies,
      thread: vi.fn(async (_o: string, _p: null, account: string) => ({ threadId: "t9", account, messages: [answered] })),
      readMailbox: vi.fn(async () => ({ sendAs: async () => [{ email: "space_owner@spaceapp.example", name: "Alex Example", isDefault: false }] })) };
    const action = { type: "MAIL_SEND" as const, mail: { account: "space_owner@spaceapp.example", to: ["hello@grainfund.example"], cc: ["cc@grainfund.example"], bcc: ["b@grainfund.example"], subject: "Re: Deck", text: "Hi Grain Fund team,\n\nThe new deck.", threadId: "t9", inReplyToMessageId: "g7" } };
    copies.mockResolvedValueOnce({ threads: [], nextPageToken: null }).mockResolvedValueOnce({ threads: [{ threadId: "c1", labelIds: ["SENT"] }], nextPageToken: null });
    const outcome = await sendApprovedMail(mail as never, "user:o", action, "nous_decision:9529ec6c", route);
    expect(outcome).toMatch(/^Sent "Re: Deck" from space_owner@spaceapp.example to hello@grainfund.example via public-host Exim \(Message-ID <[\w-]+@spaceapp.example>\); its copy in space_mailbox_2@gmail\.com is listed under SENT \(thread c1\)\.$/);
    expect(mail.send).not.toHaveBeenCalled();
    expect(deliver).toHaveBeenCalledTimes(1);
    const [from, recipients, raw] = deliver.mock.calls[0] as unknown as [string, string[], Buffer];
    expect(from).toBe("space_owner@spaceapp.example");
    expect(recipients).toEqual(["hello@grainfund.example", "cc@grainfund.example", "b@grainfund.example", "space_mailbox_2@gmail.com"]);
    const text = raw.toString("utf8");
    expect(text).toContain('From: "Alex Example" <space_owner@spaceapp.example>\r\nTo: hello@grainfund.example\r\nCc: cc@grainfund.example\r\nSubject: Re: Deck\r\n');
    expect(text).toContain("In-Reply-To: <their-7@grainfund.example>\r\nReferences: <their-6@grainfund.example> <their-7@grainfund.example>");
    expect(text).toMatch(/\r\nDate: \w{3}, \d{2} \w{3} \d{4} /);
    expect(text).not.toContain("Bcc:");
    expect(Buffer.from(/base64\r\n\r\n([^-]+)\r\n--/.exec(text)![1]!.replace(/\r\n/g, ""), "base64").toString("utf8")).toBe(action.mail.text);
    const messageId = /^Message-ID: <(.+)>$/m.exec(text)![1];
    expect(copies).toHaveBeenLastCalledWith("user:o", null, { account: "space_mailbox_2@gmail.com", labelId: "ALL", q: `rfc822msgid:${messageId}`, max: 1 });
    // A retry of the same decision delivers nothing.
    expect(await sendApprovedMail(mail as never, "user:o", action, "nous_decision:9529ec6c", route)).toMatchObject({ outcomeCode: "UNCONFIRMED", outcome: expect.stringMatching(/^Not sent again: decision nous_decision:9529ec6c already went to public-host Exim \(.*delivered\)/) });
    expect(deliver).toHaveBeenCalledTimes(1);
    // No copy under SENT: NOT verified, and still never a second delivery.
    const other = { ...action, mail: { ...action.mail, threadId: undefined, inReplyToMessageId: undefined } };
    expect(await sendApprovedMail(mail as never, "user:o", other, "nous_decision:other", route)).toMatchObject({ outcomeCode: "UNCONFIRMED", outcome: expect.stringMatching(/^NOT verified as sent: public-host Exim took .* Do not send it again/) });
    // Findings 9/12: the relayed copy filed under INBOX, with no bounce naming it, verifies the send; a bounce fails it; a retry verifies, never resends.
    const inbox = { ...other, mail: { ...other.mail, subject: "Inbox copy" } };
    copies.mockResolvedValueOnce({ threads: [{ threadId: "c2", labelIds: ["INBOX", "UNREAD"] }], nextPageToken: null }).mockResolvedValueOnce({ threads: [], nextPageToken: null });
    expect(await sendApprovedMail(mail as never, "user:o", inbox, "nous_decision:inbox", route)).toMatch(/^Sent "Inbox copy" .*; its copy reached space_mailbox_2@gmail\.com through the relay \(thread c2, filed under INBOX, UNREAD\), and no bounce names it\.$/);
    copies.mockResolvedValueOnce({ threads: [{ threadId: "c2", labelIds: ["INBOX"] }], nextPageToken: null }).mockResolvedValueOnce({ threads: [], nextPageToken: null });
    expect(await sendApprovedMail(mail as never, "user:o", inbox, "nous_decision:inbox", route)).toMatchObject({ outcomeCode: "UNCONFIRMED", outcome: expect.stringMatching(/^Not sent again: decision nous_decision:inbox already went to public-host Exim \(Message-ID <.+>\); its copy reached/) });
    copies.mockResolvedValueOnce({ threads: [{ threadId: "c3", labelIds: ["INBOX"] }], nextPageToken: null }).mockResolvedValueOnce({ threads: [{ threadId: "b1", labelIds: ["INBOX"] }], nextPageToken: null });
    await expect(sendApprovedMail(mail as never, "user:o", { ...inbox, mail: { ...inbox.mail, subject: "Bounced" } }, "nous_decision:bounce", route)).rejects.toThrow(/bounced: .*thread b1/);
    expect(deliver).toHaveBeenCalledTimes(4);
    // A failed delivery keeps the lock: the retry is refused, not resent.
    deliver.mockRejectedValueOnce(new Error("public-host Exim did not take it: ssh: connect to host"));
    await expect(sendApprovedMail(mail as never, "user:o", other, "nous_decision:failed", route)).rejects.toThrow(/did not take it.*It is not sent again \(lock /);
    expect(await sendApprovedMail(mail as never, "user:o", other, "nous_decision:failed", route)).toMatchObject({ outcomeCode: "UNCONFIRMED", outcome: expect.stringMatching(/^Not sent again: .*failed: public-host Exim did not take it/) });
    expect(deliver).toHaveBeenCalledTimes(5);
    // An unknown From with no Gmail account is never delivered.
    await expect(sendApprovedMail(mail as never, "user:o", { ...other, mail: { ...other.mail, account: "who@spaceapp.example" } }, "nous_decision:x", route)).rejects.toThrow("who@spaceapp.example is neither a connected Gmail account nor a company identity");
    expect(deliver).toHaveBeenCalledTimes(5);
  });

  it("asking a MAIL_SEND: an unknown From with no Gmail account is refused, a known company identity may be asked (operator nous_msg:1d430271)", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "nous-exim-")), "sender-identities.json");
    await writeFile(file, JSON.stringify({ addresses: [{ address: "space_owner@spaceapp.example" }] }));
    const mail = { readableAccounts: vi.fn(async () => ["me@gmail.com"]), draftUnsendable: vi.fn(async () => null) };
    const draft = (account: string) => ({ account, to: ["a@b.co"], cc: [], bcc: [], subject: "Hi", text: "x" });
    expect(await approvedMailUnsendable(mail as never, "user:o", draft("space_owner@spaceapp.example"), file)).toBeNull();
    expect(await approvedMailUnsendable(mail as never, "user:o", draft("who@spaceapp.example"), file)).toBe("who@spaceapp.example is no connected Gmail account and no company identity in ~/agent-workspace/nous/mail/sender-identities.json, so nothing could send it.");
    expect(await approvedMailUnsendable(mail as never, "user:o", draft("space_owner@spaceapp.example"), join(file, "missing"))).toContain("sender-identities.json could not be read");
    expect(mail.draftUnsendable).not.toHaveBeenCalled();
    expect(await approvedMailUnsendable(mail as never, "user:o", draft("Me@gmail.com"), file)).toBeNull();
    expect(mail.draftUnsendable).toHaveBeenCalledTimes(1);
  });

  it("modify needs labels for label actions; save_attachment files the numbered attachment in Agent Files", async () => {
    const { mail, agentFiles, tools } = deps();
    expect((await tools.space_mail_modify({ account: "me@gmail.com", threadId: "t1", action: "label" }, ctx)).ok).toBe(false);
    expect((await tools.space_mail_modify({ account: "me@gmail.com", threadId: "t1", action: "archive" }, ctx)).ok).toBe(true);
    expect(mail.modify).toHaveBeenCalledWith("user:o", "t1", { account: "me@gmail.com", action: "archive" }, false);
    // #1 is the first listed file: the inline logo is not listed, as in space_mail_read.
    const saved = await tools.space_mail_save_attachment({ account: "me@gmail.com", threadId: "t1", attachment: "#1" }, ctx);
    expect(saved).toMatchObject({ ok: true, display: "Saved Invoice 7.pdf to Agent Files › Documents/Mail" });
    expect(mail.attachment).toHaveBeenCalledWith("user:o", "me@gmail.com", "m1", "a1", "Invoice 7.pdf");
    expect(agentFiles.add).toHaveBeenCalledWith("user:o", { roomId: "room:a", buffer: Buffer.from("%PDF"), filename: "Invoice 7.pdf", folder: "Documents/Mail" });
    expect((await tools.space_mail_save_attachment({ account: "me@gmail.com", threadId: "t1", attachment: "nope.doc" }, ctx)).result).toContain('#1 "Invoice 7.pdf"');
  });

  it("a Nous Cloud turn lists the mail tools, and a phone reaches the mailbox (send as the person)", () => {
    for (const name of ["space_mail_compose", "space_mail_modify", "space_mail_save_attachment"]) expect(NOUS_CLOUD_OPERATOR_TOOLS.has(name)).toBe(true);
    expect(mobileRouteAllows(["read"], "GET", "/api/mail-copilot/threads/:threadId")).toBeTruthy();
    expect(mobileRouteAllows(["read"], "POST", "/api/mail-copilot/messages/send")).toBeNull();
    expect(MOBILE_ROUTE_SCOPES["POST /api/mail-copilot/messages/send"]).toEqual({ scope: "act", person: true });
  });

  it("an attachment's ?text=1 gives a Word, Excel or PowerPoint file's text to read in the app; other files and plain requests stay downloads (step 2)", async () => {
    const files: Record<string, { data: Buffer; filename: string; mimeType: string }> = {
      x: { data: Buffer.from("XLSX"), filename: "Prices.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
      p: { data: Buffer.from("%PDF"), filename: "Invoice.pdf", mimeType: "application/pdf" } };
    const readText = vi.fn(async () => ({ status: "FULL" as const, reason: null, text: "Item\tPrice\nTea\t4" }));
    const app = Fastify();
    registerMailCopilotRoutes(app, { attachment: vi.fn(async (_o: string, _p: unknown, _a: string, _m: string, id: string) => files[id]) } as never, {
      store: {} as never, routeOptions: {}, authenticatedOwner: async () => "user:o", assertPaneAccess: async () => {}, audit: async () => {}, readText: readText as never,
      parseBody: (schema, body) => schema.parse(body), parseQuery: (schema, query) => schema.parse(query) });
    const get = (id: string, query: string) => app.inject({ method: "GET", url: `/api/mail-copilot/messages/m1/attachments/${id}?account=me@gmail.com${query}` });
    const text = await get("x", "&text=1");
    expect([text.statusCode, text.headers["content-type"], text.body]).toEqual([200, "text/plain; charset=utf-8", "Item\tPrice\nTea\t4"]);
    expect(readText).toHaveBeenCalledWith(Buffer.from("XLSX"), "Prices.xlsx", files.x!.mimeType, { maxChars: 200_000 });
    for (const [id, query] of [["x", ""], ["p", "&text=1"]] as const) expect((await get(id, query)).headers["content-type"]).toBe("application/octet-stream");
    expect(readText).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it("a Nous Cloud box serves the mailbox routes with no optional modules; a plain public install does not", async () => {
    const route = async (env: Record<string, string>) => {
      const app = await createApp({ store: new InMemorySpaceStore(), config: getApiConfig({ SPACE_LOG_LEVEL: "silent", SPACE_OPTIONAL_MODULES: "none", ...env }),
        auth: { sessionSecret: "nous-mail-tools-secret-long-enough", devLogin: false, secureCookies: false } });
      try { await app.ready(); return app.hasRoute({ method: "GET", url: "/api/mail-copilot/threads" }); } finally { await app.close(); }
    };
    expect(await route({})).toBe(false);
    expect(await route({ SPACE_NOUS_CLOUD_GATEWAY_URL: "https://gateway.example", SPACE_NOUS_CLOUD_GATEWAY_KEY_FILE: "/nonexistent/box.key" })).toBe(true);
  }, 300_000);
});
