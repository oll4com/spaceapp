import { describe, expect, it } from "vitest";
import { defaultFreelanceCopilotPaneMetadata, type FreelanceCopilotPaneMetadata, type Pane } from "@space/contracts";
import { InMemoryFreelanceCopilotRepository } from "@space/db";
import { createFreelanceCopilotService } from "../src/freelance-copilot/service.js";
import type { TextRead } from "../src/text-classifier.js";
import { findingRead } from "./support/text-read-fake.js";
import { isMailReport, type MailboxFactory, type MailboxMessageSummary } from "../src/job-apply/mailbox.js";

const owner = "user:operator";
const crypto = { seal: (plain: string) => `sealed:${plain}`, open: (sealed: string) => sealed.replace(/^sealed:/, "") };

function pane(settings: Partial<FreelanceCopilotPaneMetadata["settings"]> = {}): Pane {
  const metadata = defaultFreelanceCopilotPaneMetadata();
  return { id: "pane:fl0000001", roomId: "room:fl0000001", mode: "FREELANCE_COPILOT", title: "Freelance Copilot 1", freelanceCopilotMetadata: { ...metadata, settings: { ...metadata.settings, ...settings } } } as Pane;
}
function setup(mail: Array<MailboxMessageSummary & { text: string }> = [], start = "2026-10-14T10:00:00.000Z", read: TextRead = findingRead("unpaid-test")) {
  let clock = Date.parse(start);
  const now = () => new Date(clock).toISOString();
  const repository = new InMemoryFreelanceCopilotRepository(now);
  const events: string[] = [];
  const opened: string[] = [];
  const moved: Array<{ uids: number[]; folder: string }> = [];
  const mailboxes: MailboxFactory = {
    async open(_config, password) {
      opened.push(password);
      if (password === "wrong") throw new Error("Authentication failed");
      return { recent: async () => mail.map(({ text: _text, ...summary }) => summary), texts: async () => mail, close: async () => undefined,
        moveTo: async (uids, folder) => { moved.push({ uids, folder }); } };
    }
  };
  const service = createFreelanceCopilotService({ repository, read, crypto, mailboxes, now, onEvent: (event) => events.push(event.type) });
  return { service, repository, events, opened, moved, advance: (ms: number) => { clock += ms; } };
}
const job = { channel: "UPWORK" as const, url: "https://www.upwork.com/jobs/~021", externalId: "~021", title: "Build an MCP server for our Shopify store", budget: "$2,000 fixed", status: "QUALIFIED" as const, facts: { paymentVerified: true } };
const proposal = "You need your Shopify catalog reachable by an AI agent. I built SpaceApp, an MCP-based agent workspace. First milestone: read-only product tools, $800.";

describe("Freelance Copilot send gate", () => {
  it("sends a clean proposal under Full autonomy, demands the platform URL and starts the follow-up clock", async () => {
    const { service, repository, events } = setup();
    const target = pane();
    const { lead, duplicate } = await service.addLead(owner, target, { ...job, client: null, description: null, score: 80, notes: null }, "AGENT");
    expect(duplicate).toBe(false);
    expect((await service.addLead(owner, target, { ...job, client: null, description: null, score: null, notes: null }, "AGENT")).duplicate).toBe(true);
    const { message, wordingIssues } = await service.createMessage(owner, target, { leadId: lead.id, kind: "PROPOSAL", body: proposal, bid: { type: "FIXED", amount: 2000 }, connects: 16 });
    expect(wordingIssues).toEqual([]);
    expect((await service.beginSend(owner, target, message.id)).status).toBe("SENDING");
    await expect(service.finishSend(owner, target, { messageId: message.id, url: "https://evil.example/upwork.com" })).rejects.toThrow(/FREELANCE_EVIDENCE/);
    const sent = await service.finishSend(owner, target, { messageId: message.id, url: "https://www.upwork.com/nx/proposals/1" });
    expect(sent).toMatchObject({ status: "SENT", sentUrl: "https://www.upwork.com/nx/proposals/1" });
    const after = (await repository.getLead(owner, lead.id))!;
    expect(after.status).toBe("PROPOSED");
    expect(after.nextActionAt).toBe("2026-10-17T10:00:00.000Z");
    expect(events).toEqual(expect.arrayContaining(["LEAD_ADDED", "MESSAGE_DRAFTED", "SENDING", "SENT"]));
  });

  it("holds a message whose lead or text the model did not read, and reads the lead's texts whole before the next send (Φ6 (46))", async () => {
    let answers = false;
    const texts: string[] = [];
    const { service, repository } = setup(undefined, undefined, async (input) => { texts.push(input.text); return answers ? findingRead("unpaid-test")(input) : null; });
    const target = pane();
    const { lead, scamSignals } = await service.addLead(owner, target, { ...job, client: null, description: "A Shopify store.", score: null, notes: null }, "AGENT");
    expect(scamSignals).toEqual([]);
    const { message, wordingIssues } = await service.createMessage(owner, target, { leadId: lead.id, kind: "PROPOSAL", body: proposal, bid: null, connects: null });
    expect(wordingIssues).toEqual(["not-checked", "scam-not-checked"]);
    await expect(service.beginSend(owner, target, message.id)).rejects.toThrow(/FREELANCE_NEEDS_REVIEW: not-checked, scam-not-checked/);
    answers = true;
    expect((await service.beginSend(owner, target, message.id)).status).toBe("SENDING");
    expect((await repository.getLead(owner, lead.id))!.payload.scamSignals).toEqual([]);
    // A later message nobody read makes the lead unread again; the next send reads it with the rest.
    answers = false;
    await service.recordIncoming(owner, target, { leadId: lead.id, body: "Do an unpaid trial first." });
    answers = true;
    const reply = (await service.createMessage(owner, target, { leadId: lead.id, kind: "MESSAGE", body: "Happy to help.", bid: null, connects: null }));
    expect(texts.at(-1)).toContain("A Shopify store.\nDo an unpaid trial first.");
    expect(reply.wordingIssues).toEqual(["scam-signals"]);
  });

  it("never sends a message that takes payment outside the platform, approved or not", async () => {
    let found: TextRead = findingRead("off-platform-payment");
    const { service } = setup(undefined, undefined, (input) => found(input));
    const target = pane();
    const { lead } = await service.addLead(owner, target, { ...job, client: null, description: null, score: null, notes: null }, "AGENT");
    const draft = async (body: string) => {
      const created = await service.createMessage(owner, target, { leadId: lead.id, kind: "MESSAGE", body, bid: null, connects: null });
      await service.requestReview(owner, target, { messageId: created.message.id });
      await service.decideReview(owner, target, created.message.id, { decision: "approve" });
      return created;
    };
    const paid = await draft("Off the record: wire it to my bank.");
    expect(paid.wordingIssues).toEqual(["off-platform-payment"]);
    await expect(service.beginSend(owner, target, paid.message.id)).rejects.toThrow(/FREELANCE_OFF_PLATFORM: off-platform-payment; Upwork work is paid only through Upwork/);
    // Nobody read it: the operator's approval stands.
    found = async () => null;
    expect((await service.beginSend(owner, target, (await draft("Happy to help.")).message.id)).status).toBe("SENDING");
  });

  it("refuses off-platform contact, scam leads, Assist channels, caps and the Connects budget", async () => {
    const { service } = setup();
    const target = pane({ connectsBudget: { perDay: 20, perMonth: 2000 }, channels: { ...defaultFreelanceCopilotPaneMetadata().settings.channels, FIVERR: { enabled: true, autonomyCap: "ASSIST", dailyCap: 20 }, CONTRA: { enabled: true, autonomyCap: "FULL", dailyCap: 1 } } });
    const { lead } = await service.addLead(owner, target, { ...job, client: null, description: null, score: null, notes: null }, "AGENT");
    const contact = (await service.createMessage(owner, target, { leadId: lead.id, kind: "PROPOSAL", body: "Message me on WhatsApp", bid: null, connects: null })).message;
    await expect(service.beginSend(owner, target, contact.id)).rejects.toThrow(/FREELANCE_OFF_PLATFORM: messenger/);
    // Operator 26/11 (Upwork Policy Warning): an operator's approval or a contract never lets a link or contact detail out.
    const linked = (await service.createMessage(owner, target, { leadId: lead.id, kind: "MESSAGE", body: "My work: linkedin.com/in/x and github.com/oll4com/spaceapp", bid: null, connects: null })).message;
    await service.requestReview(owner, target, { messageId: linked.id });
    await service.decideReview(owner, target, linked.id, { decision: "approve" });
    await expect(service.beginSend(owner, target, linked.id)).rejects.toThrow(/FREELANCE_OFF_PLATFORM: outside-link; Upwork messages carry no link/);
    const first = (await service.createMessage(owner, target, { leadId: lead.id, kind: "PROPOSAL", body: proposal, bid: null, connects: 16 })).message;
    await service.beginSend(owner, target, first.id);
    const second = (await service.createMessage(owner, target, { leadId: lead.id, kind: "MESSAGE", body: proposal, bid: null, connects: 8 })).message;
    await expect(service.beginSend(owner, target, second.id)).rejects.toThrow(/FREELANCE_CONNECTS: the daily Connects budget \(20\)/);
    const scam = (await service.addLead(owner, target, { ...job, externalId: "~022", url: null, description: "Unpaid test task first, then Telegram.", client: null, score: null, notes: null }, "AGENT"));
    expect(scam.scamSignals).toEqual(["unpaid-test"]);
    const scamProposal = (await service.createMessage(owner, target, { leadId: scam.lead.id, kind: "PROPOSAL", body: proposal, bid: null, connects: null })).message;
    await expect(service.beginSend(owner, target, scamProposal.id)).rejects.toThrow(/scam-signals/);
    const fiverr = (await service.addLead(owner, target, { ...job, channel: "FIVERR", externalId: "f1", url: null, client: null, description: null, score: null, notes: null }, "AGENT")).lead;
    const fiverrMessage = (await service.createMessage(owner, target, { leadId: fiverr.id, kind: "MESSAGE", body: "Happy to help with the integration.", bid: null, connects: null })).message;
    await expect(service.beginSend(owner, target, fiverrMessage.id)).rejects.toThrow(/autonomy on Fiverr is Assist/);
    await service.requestReview(owner, target, { messageId: fiverrMessage.id });
    await service.decideReview(owner, target, fiverrMessage.id, { decision: "approve" });
    expect((await service.beginSend(owner, target, fiverrMessage.id)).status).toBe("SENDING");
    const contra = (await service.addLead(owner, target, { ...job, channel: "CONTRA", externalId: "c1", url: null, client: null, description: null, score: null, notes: null }, "AGENT")).lead;
    const c1 = (await service.createMessage(owner, target, { leadId: contra.id, kind: "PROPOSAL", body: proposal, bid: null, connects: null })).message;
    await service.beginSend(owner, target, c1.id);
    // Operator 14/11: the cap counts applications; a follow-up still goes out, a second proposal waits.
    const c2 = (await service.createMessage(owner, target, { leadId: contra.id, kind: "FOLLOW_UP", body: proposal, bid: null, connects: null })).message;
    expect((await service.beginSend(owner, target, c2.id)).status).toBe("SENDING");
    const c3 = (await service.createMessage(owner, target, { leadId: contra.id, kind: "PROPOSAL", body: proposal, bid: null, connects: null })).message;
    await expect(service.beginSend(owner, target, c3.id)).rejects.toThrow(/FREELANCE_LIMIT: Contra allows 1 proposal\(s\) and application\(s\)/);
    await expect(service.beginSend(owner, pane({ paused: true }), c3.id)).rejects.toThrow(/FREELANCE_PAUSED/);
  });

  it("hands a ready client to the operator, stops the agent's own sends there, and learns from the outcome", async () => {
    const { service, repository } = setup();
    const target = pane();
    const { lead } = await service.addLead(owner, target, { ...job, client: "Acme", description: null, score: null, notes: null }, "AGENT");
    await service.recordIncoming(owner, target, { leadId: lead.id, body: "Looks good, can we start next week? I will send an offer." });
    expect((await repository.getLead(owner, lead.id))!.status).toBe("TALKING");
    await service.clientReady(owner, target, { leadId: lead.id, summary: "Offer coming: MCP server, $2,000 fixed, start next week." });
    expect((await service.pendingItems(owner, target.id)).map((item) => item.kind)).toEqual(["CLIENT_READY"]);
    const reply = (await service.createMessage(owner, target, { leadId: lead.id, kind: "MESSAGE", body: "Great, thanks.", bid: null, connects: null })).message;
    await expect(service.beginSend(owner, target, reply.id)).rejects.toThrow(/operator has taken over/);
    await expect(service.updateLead(owner, target, lead.id, { status: "LOST" })).rejects.toThrow(/only the operator/);
    const won = await service.decideLead(owner, target, lead.id, { decision: "won", contractValue: 2000 });
    expect(won).toMatchObject({ status: "WON", contractValue: 2000 });
    expect((await service.funnel(owner)).revenue).toBe(2000);
    expect((await service.listMemory(owner, { kinds: ["LESSON"], limit: 10 })).map((memory) => memory.text)).toEqual([expect.stringContaining("Won on Upwork")]);
  });

  it("runs briefs and mails first, then approved messages, then due follow-ups, and stops when the queue is empty", async () => {
    const mail = [{ uid: 7, from: "donotreply@upwork.com", subject: "New job: MCP server", receivedAt: "2026-10-14T09:59:00.000Z", snippet: "A new job matches", text: "A new job matches your search" }];
    const { service, repository, advance, opened } = setup(mail);
    const target = pane();
    await expect(service.connectMailbox(owner, { host: "example.invalid", port: 993, secure: true, user: "work@example.invalid", password: "wrong" })).rejects.toThrow(/did not accept the sign-in/);
    await service.connectMailbox(owner, { host: "example.invalid", port: 993, secure: true, user: "work@example.invalid", password: "secret" });
    expect((await repository.getMailbox(owner))!.passwordSealed).toBe("sealed:secret");
    // The first poll only sets the cursor; a newer mail becomes a work item.
    expect(await service.pollMail(owner, target)).toBe(0);
    mail.push({ uid: 8, from: "donotreply@upwork.com", subject: "New message from Acme", receivedAt: "2026-10-14T10:01:00.000Z", snippet: "Hi", text: "Hi, are you available?" });
    expect(await service.pollMail(owner, target)).toBe(1);
    expect(opened.every((password) => password !== "sealed:secret")).toBe(true);
    await service.startRun(owner, target.id);
    const first = await service.nextItem(owner, target, { waitMs: 0 });
    expect(first).toMatchObject({ done: false, kind: "MAIL", item: { payload: { uid: 8, channel: "UPWORK" } } });
    await service.reportItem(owner, target, { eventId: (first as { item: { id: string } }).item.id, outcome: "done", summary: "Answered Acme" });
    const { lead } = await service.addLead(owner, target, { ...job, client: null, description: null, score: null, notes: null }, "AGENT");
    const draft = (await service.createMessage(owner, target, { leadId: lead.id, kind: "PROPOSAL", body: proposal, bid: null, connects: null })).message;
    await service.requestReview(owner, target, { messageId: draft.id });
    await service.decideReview(owner, target, draft.id, { decision: "approve" });
    expect(await service.nextItem(owner, target, { waitMs: 0 })).toMatchObject({ kind: "SEND", message: { id: draft.id } });
    await service.beginSend(owner, target, draft.id);
    await service.finishSend(owner, target, { messageId: draft.id, url: "https://www.upwork.com/nx/proposals/2" });
    advance(3 * 86_400_000 + 1000);
    expect(await service.nextItem(owner, target, { waitMs: 0 })).toMatchObject({ kind: "FOLLOW_UP", lead: { id: lead.id } });
    expect(await service.nextItem(owner, target, { waitMs: 0 })).toEqual({ done: true, reason: "QUEUE_EMPTY" });
    expect(await service.waitForCode(owner, { pattern: "available", timeoutMs: 0 })).toMatchObject({ code: "available", subject: "New message from Acme" });
  });

  it("gives back a follow-up taken with nothing written after 30 minutes, never one with a draft in review, and the next round after a send (12/11)", async () => {
    const { service, advance } = setup();
    const target = pane();
    const { lead } = await service.addLead(owner, target, { ...job, client: null, description: null, score: null, notes: null }, "AGENT");
    const sent = (await service.createMessage(owner, target, { leadId: lead.id, kind: "PROPOSAL", body: proposal, bid: null, connects: null })).message;
    await service.beginSend(owner, target, sent.id);
    await service.finishSend(owner, target, { messageId: sent.id, url: "https://www.upwork.com/nx/proposals/3" });
    advance(3 * 86_400_000 + 1000);
    const take = async () => { await service.startRun(owner, target.id); return service.nextItem(owner, target, { waitMs: 0 }); };
    // The Browser Host is down: the agent writes nothing, and the follow-up comes back instead of falling off the due list.
    expect(await take()).toMatchObject({ kind: "FOLLOW_UP", lead: { id: lead.id } });
    expect(await service.nextItem(owner, target, { waitMs: 0 })).toEqual({ done: true, reason: "QUEUE_EMPTY" });
    advance(30 * 60_000 + 1000);
    expect(await take()).toMatchObject({ kind: "FOLLOW_UP", lead: { id: lead.id } });
    // A draft waiting for review holds it, however long the review takes.
    const nudge = (await service.createMessage(owner, target, { leadId: lead.id, kind: "FOLLOW_UP", body: "One more idea for the catalog tools.", bid: null, connects: null })).message;
    await service.requestReview(owner, target, { messageId: nudge.id });
    advance(2 * 3_600_000);
    expect(await service.nextItem(owner, target, { waitMs: 0 })).toEqual({ done: true, reason: "QUEUE_EMPTY" });
    await service.decideReview(owner, target, nudge.id, { decision: "approve" });
    expect(await take()).toMatchObject({ kind: "SEND", message: { id: nudge.id } });
    await service.beginSend(owner, target, nudge.id);
    await service.finishSend(owner, target, { messageId: nudge.id, url: "https://www.upwork.com/nx/proposals/3" });
    advance(4 * 86_400_000 + 1000);
    expect(await take()).toMatchObject({ kind: "FOLLOW_UP", lead: { id: lead.id } });
  });

  it("ends a follow-up nobody can write after three takes (30 minutes, then a day), and a send starts the next round fresh (22/12: 60 empty runs a day)", async () => {
    const { service, repository, advance } = setup();
    const target = pane();
    const { lead } = await service.addLead(owner, target, { ...job, client: null, description: null, score: null, notes: null }, "AGENT");
    const send = async (kind: "PROPOSAL" | "FOLLOW_UP") => {
      const { id } = (await service.createMessage(owner, target, { leadId: lead.id, kind, body: proposal, bid: null, connects: null })).message;
      await service.beginSend(owner, target, id);
      await service.finishSend(owner, target, { messageId: id, url: "https://www.upwork.com/nx/proposals/3" });
    };
    const due = async () => (await service.followUpsDue(owner, target)).length;
    const take = async () => { await service.startRun(owner, target.id, "SCHEDULE"); return service.nextItem(owner, target, { waitMs: 0 }); };
    await send("PROPOSAL");
    advance(3 * 86_400_000 + 1000);
    expect(await take()).toMatchObject({ kind: "FOLLOW_UP" });
    advance(30 * 60_000 + 1000);
    expect(await take()).toMatchObject({ kind: "FOLLOW_UP" });
    advance(60 * 60_000);
    expect(await due()).toBe(0);
    advance(23 * 3_600_000 + 1000);
    expect(await take()).toMatchObject({ kind: "FOLLOW_UP" });
    expect((await repository.listEvents(owner, { types: ["NOTE"] }))[0]?.message).toContain("Last try of the follow-up");
    advance(30 * 86_400_000);
    expect(await due()).toBe(0);
    await send("FOLLOW_UP");
    expect((await service.getLead(owner, lead.id)).payload).not.toHaveProperty("followUpTakes");
    advance(4 * 86_400_000 + 1000);
    expect(await due()).toBe(1);
  });

  it("holds a follow-up approved for later until its lead's follow-up time: briefs first, the run ends meanwhile, SEND when due (13/11 Dino/Emma)", async () => {
    const { service, advance } = setup();
    const target = pane();
    const { lead } = await service.addLead(owner, target, { ...job, client: "Fares", description: null, score: null, notes: null }, "AGENT");
    await service.recordIncoming(owner, target, { leadId: lead.id, body: "Thanks, let us talk tomorrow." });
    await service.updateLead(owner, target, lead.id, { nextActionAt: "2026-10-15T12:00:00.000Z" });
    const nudge = (await service.createMessage(owner, target, { leadId: lead.id, kind: "FOLLOW_UP", body: "Following up on our call.", bid: null, connects: null })).message;
    await service.requestReview(owner, target, { messageId: nudge.id });
    await service.decideReview(owner, target, nudge.id, { decision: "approve", note: "Scheduled for 15/10 12:00Z" });
    await service.startRun(owner, target.id);
    await service.createBrief(owner, target, { text: "Answer the fiverr-2 question" });
    const brief = await service.nextItem(owner, target, { waitMs: 0 });
    expect(brief).toMatchObject({ kind: "BRIEF", item: { message: "Answer the fiverr-2 question" } });
    await service.reportItem(owner, target, { eventId: (brief as { item: { id: string } }).item.id, outcome: "done", summary: "Answered" });
    // Not due: never a SEND the agent cannot send, so the run ends and a later brief starts the next one.
    expect(await service.nextItem(owner, target, { waitMs: 0 })).toEqual({ done: true, reason: "QUEUE_EMPTY" });
    expect((await service.runView(owner, target)).backlog).toBe(0);
    advance(26 * 3_600_000);
    expect((await service.runView(owner, target)).backlog).toBe(1);
    await service.startRun(owner, target.id);
    expect(await service.nextItem(owner, target, { waitMs: 0 })).toMatchObject({ kind: "SEND", message: { id: nudge.id } });
  });

  // Marketing's twin (stable 2026-10-23): a brief given to one pane was taken by another pane of the same owner.
  it("gives a brief to the pane it names, and a brief without a pane to any", async () => {
    const { service } = setup();
    const mine = pane();
    const other = { ...pane(), id: "pane:fl0000002", title: "Freelance Copilot 2" } as Pane;
    for (const target of [mine, other]) await service.startRun(owner, target.id);
    await service.createBrief(owner, mine, { text: "For Freelance Copilot 1" });
    await service.createBrief(owner, null, { text: "For any pane" });
    expect((await service.runView(owner, other)).backlog).toBe(1);
    const taken = await service.nextItem(owner, other, { waitMs: 0 });
    expect(taken).toMatchObject({ kind: "BRIEF", item: { message: "For any pane" } });
    // 13/12 report audit: the run never finishes while its pane still holds an item, so the item's outcome lands in the run.
    expect(await service.nextItem(owner, other, { waitMs: 0 })).toEqual({ done: false, waiting: true, reason: "EMPTY" });
    expect((await service.runView(owner, other)).run).toMatchObject({ status: "RUNNING" });
    await service.reportItem(owner, other, { eventId: (taken as { item: { id: string } }).item.id, outcome: "skipped", summary: "Nothing new" });
    expect(await service.nextItem(owner, other, { waitMs: 0 })).toEqual({ done: true, reason: "QUEUE_EMPTY" });
    expect(await service.nextItem(owner, mine, { waitMs: 0 })).toMatchObject({ kind: "BRIEF", item: { message: "For Freelance Copilot 1", payload: { takenByPaneId: mine.id } } });
  });
});

describe("Freelance Copilot mail poll: DMARC reports", () => {
  const google = { from: "noreply-dmarc-support@google.com", subject: "Report domain: oll4.com Submitter: google.com Report-ID: 1234567890" };
  const reportSource = [`From: ${google.from}`, `Subject: ${google.subject}`, "Content-Type: application/zip;", "\tname=\"google.com!oll4.com!1793664000!1793750399.zip\"",
    "Content-Disposition: attachment; filename=\"google.com!oll4.com!1793664000!1793750399.zip\"", "Content-Transfer-Encoding: base64", "", "UEsDBBQAAAAIAA=="].join("\r\n");
  const clientSource = ["From: anna@acme.example", "Subject: Report domain: what we need for the new shop", "Content-Type: multipart/mixed; boundary=b1", "", "--b1",
    "Content-Type: text/plain", "", "Hi, can you quote the migration?", "--b1", "Content-Type: application/pdf; name=\"brief.pdf\"", "", "JVBERi0=", "--b1--"].join("\r\n");

  it("files reports in DMARC as no work item, closes the open report items and still turns a client's mail into one", async () => {
    expect(isMailReport(google, reportSource)).toBe(true);
    expect(isMailReport({ from: "anna@acme.example", subject: "Report domain: what we need for the new shop" }, clientSource)).toBe(false);
    const report = (uid: number) => ({ uid, ...google, receivedAt: "2026-10-14T09:00:00.000Z", snippet: "", text: "", report: true as const });
    const mail: Array<MailboxMessageSummary & { text: string }> = [report(5)];
    const { service, repository, moved } = setup(mail);
    const target = pane();
    await service.connectMailbox(owner, { host: "example.invalid", port: 993, secure: true, user: "work@example.invalid", password: "secret" });
    expect(await service.pollMail(owner, target)).toBe(0);
    // A report filed on its own is no line in the Activity.
    mail.push(report(6));
    expect(await service.pollMail(owner, target)).toBe(0);
    expect(await repository.listEvents(owner, { types: ["NOTE"] })).toEqual([]);
    // A report that became an item before the rule.
    const old = await repository.createEvent({ ownerUserId: owner, paneId: target.id, runId: null, leadId: null, messageId: null, type: "MAIL", status: "PENDING", message: "Mail: Report domain", payload: { uid: 5, ...google } });
    mail.push(report(8), { uid: 7, from: "anna@acme.example", subject: "Website migration", receivedAt: "2026-10-14T10:01:00.000Z", snippet: "Hi", text: "Hi" });
    expect(await service.pollMail(owner, target)).toBe(1);
    expect(moved).toEqual([{ uids: [6], folder: "DMARC" }, { uids: [8, 5], folder: "DMARC" }]);
    const open = await repository.listEvents(owner, { types: ["MAIL"], status: ["PENDING", "TAKEN"] });
    expect(open.map((item) => item.payload.uid)).toEqual([7]);
    expect(open.some((item) => item.id === old.id)).toBe(false);
    expect((await repository.listEvents(owner, { types: ["NOTE"] }))[0]?.message).toBe("Skipped 2 DMARC report mails (domain reports, not client mail): moved to the DMARC folder.");
  });
});
