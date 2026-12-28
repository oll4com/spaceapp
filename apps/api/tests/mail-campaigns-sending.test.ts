// Mail Campaigns step 5 (plan clipboard:IJ2ovfLg1Lbw): the message every recipient gets (RFC 8058 headers, footer, 76-column base64),
// unsubscribe tokens, and the gate: test copies only to own seeds, a review card a person answers, any change sends it back, approval
// freezes the audience, the sender job paces, never mails twice, re-checks suppression and health, treats a lost answer as UNKNOWN,
// retries transient errors, marks refused recipients INVALID, pauses on bounces, and an untouched approval goes stale.
import { describe, expect, it, vi } from "vitest";
import { mailCampaignCreateSchema, mailCampaignFingerprintInput, mailSenderCreateSchema, mailSuppressionInputSchema, mailTemplateCreateSchema, notificationRaiseInputSchema, nousDecisionKind, type NotificationRaiseInput } from "@space/contracts";
import { InMemoryMailCampaignsRepository } from "@space/db";
import { inSendWindow } from "../src/mail-campaigns/campaigns.js";
import { databaseDown } from "../src/error-cause.js";
import { buildCampaignMime, campaignOpenToken, readUnsubscribeToken, trackLinks, unsubscribeToken } from "../src/mail-campaigns/mime.js";
import { unsubscribeBases } from "../src/mail-campaigns/wiring.js";
import { createMailCampaignsService } from "../src/mail-campaigns/service.js";
import { parseCsv } from "../src/mail-campaigns/import.js";
import { buildBrief } from "../src/notifications/needs-you-brief.js";
import { SmtpError, smtpSubmit } from "../src/mail-campaigns/smtp.js";
import type { MailTransports } from "../src/mail-campaigns/transports.js";
import { finishSendOnSigterm } from "../src/mail-campaigns/wiring.js";
import { fakeSmtp } from "./fixtures/fake-smtp.js";
import { passingDns, stubMailSite } from "./fixtures/mail-campaigns-dns.js";
import type { TextClassify } from "../src/text-classifier.js";
import { kindRead } from "./support/text-read-fake.js";
import { COPILOT_ACTION_DECISIONS } from "../src/nous/copilot-actions.js";

stubMailSite();

const key = Buffer.alloc(32, 7);
const decode = (raw: Buffer) => raw.toString("utf8");
const part = (raw: Buffer, type: string) => {
  const text = decode(raw);
  const start = text.indexOf(`Content-Type: ${type}; charset=UTF-8`);
  const body = text.slice(text.indexOf("\r\n\r\n", start) + 4, text.indexOf("\r\n--", start));
  return Buffer.from(body.replace(/\r\n/g, ""), "base64").toString("utf8");
};

describe("campaign messages", () => {
  const base = { from: "offers@brand.example", fromName: "oll4", to: "a@shop.example", replyTo: null, subject: "Νέα προσφορά", preheader: "Only this week", html: "<html><body><p>Hi</p></body></html>",
    text: "Hi", language: "en" as const, campaignId: "mcamp:abcdefgh", contactId: "mcontact:ijklmnop", senderDomain: "brand.example", footerAddress: "oll4.com, Athens",
    listId: "mlist:news1234", senderId: "msender:offers12" };
  it("carries one-click unsubscribe, the sender's domain Message-ID, a footer and 76-column base64", () => {
    const { raw, messageId } = buildCampaignMime({ ...base, unsubscribeUrl: "https://oll4.com/u/tok" });
    const text = decode(raw);
    expect(messageId).toMatch(/^<mc\.abcdefgh\.ijklmnop\.[A-Za-z0-9_-]+@brand\.example>$/);
    expect(text).toContain("List-Unsubscribe: <https://oll4.com/u/tok>, <mailto:offers@brand.example?subject=unsubscribe>\r\n");
    expect(text).toContain("List-Unsubscribe-Post: List-Unsubscribe=One-Click\r\n");
    expect(text).toContain("Subject: =?UTF-8?B?");
    expect(text).toContain("Feedback-ID: abcdefgh:news1234:brand:offers12\r\n");
    expect(text).toContain("List-Id: <news1234.brand.example>\r\n");
    expect(text.split("\r\n").every((line) => line.length <= 998)).toBe(true);
    expect(text.split("\r\n").filter((line) => /^[A-Za-z0-9+/=]{60,}$/.test(line)).every((line) => line.length <= 76)).toBe(true);
    const html = part(raw, "text/html");
    expect(html).toMatch(/^<html><body><div style="display:none[^"]*">Only this week<\/div><p>Hi<\/p><div style="margin-top/);
    expect(html).toContain('<a href="https://oll4.com/u/tok" style="color:#666">Unsubscribe</a>');
    expect(part(raw, "text/plain")).toContain("Unsubscribe: https://oll4.com/u/tok");
  });
  it("puts attachments after the alternatives in a multipart/mixed, and leaves a mail without them as it was (20/11)", () => {
    const pdf = { filename: "oll4-sample-el.pdf", contentBase64: Buffer.from("%PDF-1.6 sample bytes").toString("base64") };
    const text = decode(buildCampaignMime({ ...base, unsubscribeUrl: null, attachments: [pdf] }).raw);
    expect(text).toMatch(/\r\nContent-Type: multipart\/mixed; boundary="mm-[^"]+"\r\n\r\n--mm-[^\r]+\r\nContent-Type: multipart\/alternative;/);
    expect(text).toContain('Content-Type: application/pdf; name="oll4-sample-el.pdf"\r\nContent-Disposition: attachment; filename="oll4-sample-el.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n' + pdf.contentBase64);
    expect(text.trimEnd()).toMatch(/--mm-[A-Za-z0-9_-]+--$/);
    expect(part(Buffer.from(text), "text/plain")).toContain("Hi");
    const plain = decode(buildCampaignMime({ ...base, unsubscribeUrl: null, attachments: [] }).raw);
    expect(plain).not.toContain("multipart/mixed");
    expect(plain).toMatch(/MIME-Version: 1\.0\r\nContent-Type: multipart\/alternative;/);
  });
  it("a no-reply From with the https page: no mailto, no 'reply No' line (operator 29/11)", () => {
    const { raw } = buildCampaignMime({ ...base, from: "noreply@brand.example", unsubscribeUrl: "https://oll4.com/u/tok" });
    expect(decode(raw)).toContain("List-Unsubscribe: <https://oll4.com/u/tok>\r\n");
    expect(part(raw, "text/html")).not.toMatch(/reply "No"|mailto/);
    expect(part(raw, "text/plain")).not.toMatch(/reply "No"|mailto/);
    expect(part(raw, "text/plain")).toContain("Unsubscribe: https://oll4.com/u/tok\n");
  });
  it("without a public endpoint offers mailto only and no one-click POST", () => {
    const text = decode(buildCampaignMime({ ...base, unsubscribeUrl: null, test: true }).raw);
    expect(text).not.toContain("List-Unsubscribe-Post");
    expect(text).toContain("List-Unsubscribe: <mailto:offers@brand.example?subject=unsubscribe>");
    expect(text).toContain(`Subject: =?UTF-8?B?${Buffer.from("[TEST] Νέα προσφορά").toString("base64")}?=`);
  });
  it("signs unsubscribe tokens; a changed one does nothing", () => {
    const token = unsubscribeToken(key, "mcamp:abcdefgh", "mcontact:ijklmnop");
    expect(readUnsubscribeToken(key, token)).toEqual({ campaignId: "mcamp:abcdefgh", contactId: "mcontact:ijklmnop" });
    expect(readUnsubscribeToken(Buffer.alloc(32, 8), token)).toBeNull();
    expect(readUnsubscribeToken(key, token.replace(/^./, (c) => c === "b" ? "c" : "b"))).toBeNull();
    expect(readUnsubscribeToken(key, "a.b")).toBeNull();
  });
  it("sends only in the campaign's hours and days", () => {
    const schedule = { startAt: null, timeZone: "Europe/Athens", days: [1, 2, 3, 4, 5], fromHour: 9, toHour: 18 };
    expect(inSendWindow(schedule, new Date("2026-10-27T08:00:00Z"))).toBe(true); // Tuesday 10:00 Athens
    expect(inSendWindow(schedule, new Date("2026-10-27T16:30:00Z"))).toBe(false); // 18:30
    expect(inSendWindow(schedule, new Date("2026-11-01T08:00:00Z"))).toBe(false); // Sunday
    expect(inSendWindow({ ...schedule, startAt: "2026-10-28T00:00:00Z" }, new Date("2026-10-27T08:00:00Z"))).toBe(false);
  });
  it("lets no decision kind 'Always approve' a mail campaign", () => {
    expect(nousDecisionKind({ type: "COPILOT", copilot: "MAIL", item: "CAMPAIGN", itemId: "mcamp:abcdefgh", decision: "approve" } as never)).toBeNull();
    expect(COPILOT_ACTION_DECISIONS["MAIL:CAMPAIGN"]).toEqual(["cancel"]); // approve only in the pane, with what the operator read
  });
});

async function fixture(options: { fail?: (to: string) => Error | null; csv?: string; perMinute?: number; send?: (raw: Buffer, envelope: { from: string; to: string }) => Promise<{ providerId: string }>; covers?: () => boolean; checkFails?: () => boolean; unsubscribeBases?: Record<string, string>; trackingRelay?: string; trackingRelays?: Record<string, string>; templateHtml?: string; classify?: TextClassify;
  seedMessage?: (owner: string, account: string, messageId: string) => Promise<{ labels: string[]; headers: Array<{ name: string; value: string }> } | null> } = {}) {
  let clock = Date.parse("2026-10-27T08:00:00Z");
  const now = () => new Date(clock).toISOString();
  const sent: Array<{ to: string; raw: string }> = [];
  const cards: NotificationRaiseInput[] = [];
  const resolved: string[] = [];
  const checks: string[] = [];
  const transports = { for: () => ({ check: async () => { checks.push(now()); if (options.checkFails?.()) throw new Error("connect ETIMEDOUT"); return "ok"; }, send: async (raw: Buffer, envelope: { to: string }) => {
    const failure = options.fail?.(envelope.to);
    if (failure) throw failure;
    const answer = await options.send?.(raw, envelope as { from: string; to: string });
    sent.push({ to: envelope.to, raw: raw.toString() });
    return answer ?? { providerId: `id-${sent.length}` };
  } }) } as unknown as MailTransports;
  const repository = new InMemoryMailCampaignsRepository(now);
  const service = createMailCampaignsService({ repository, transports, now, classify: options.classify ?? kindRead("SENDER_LIMIT", "sending too many"), campaigns: {
    notify: { raise: async (input) => { cards.push(input); }, resolve: async (_owner, keyName) => { resolved.push(keyName); } },
    mailPane: async () => ({ id: "pane:mailpane1", roomId: "room:mailroom1" }), ownMailboxes: async () => ["operator@gmail.com"], unsubscribeKey: key, dns: passingDns, seedMessage: options.seedMessage, trackingRelay: options.trackingRelay ?? null, trackingRelays: options.trackingRelays,
    ...(options.unsubscribeBases ? { unsubscribeBase: "https://oll4.com/u/?t=", unsubscribeBases: options.unsubscribeBases } : { unsubscribeBase: null }),
    ...(options.covers ? { coversApproval: async () => options.covers!() } : {}) } });
  const owner = "user:o";
  const sender = await service.createSender(owner, mailSenderCreateSchema.parse({ address: "offers@brand.example", displayName: "oll4", footerAddress: "Brand, Athens",
    config: { route: "SMTP", host: "smtp.brand.example", port: 465, username: "offers@brand.example", vaultKeyId: "vault_key:abcdef12" }, caps: { perMinute: options.perMinute ?? 2, perDay: 500 } }), "test");
  await service.checkSender(owner, sender.id);
  const { template } = await service.createTemplate(owner, mailTemplateCreateSchema.parse({ name: "Kits", language: "el", subject: "Γεια {{firstName}}", html: options.templateHtml ?? "<p>Γεια {{firstName}}</p>",
    text: "Γεια {{firstName}}", variables: [{ name: "firstName", default: "σας" }, ...(options.templateHtml?.includes("{{webVersionUrl}}") ? [{ name: "webVersionUrl", default: "https://brand.example/newsletter/" }] : [])] }), { by: "OPERATOR" }, null);
  const list = await service.createList(owner, { name: "Buyers", description: "", source: "CSV", consentBasis: "CUSTOMER" });
  const csv = options.csv ?? "email,name\nalice@shop.gr,Alice A\nbob@shop.gr,\ncarol@shop.gr,Carol\ndave@shop.gr,Dave\n";
  // Φ3 (10): the name column is named, typed (an address-only CSV has none).
  await service.importContacts(owner, list.id, { csv, ...(parseCsv(csv)[0]!.length > 1 ? { columns: { name: "name" } } : {}) }, "test");
  const campaign = await service.createCampaign(owner, mailCampaignCreateSchema.parse({ name: "Kits offer", templateId: template.id, senderId: sender.id, listIds: [list.id],
    pacing: { perMinute: options.perMinute ?? 2, perDay: 300 }, testSeeds: ["operator@gmail.com"] }), "test", null);
  return { service, repository, owner, sender, list, campaign, sent, cards, resolved, checks, tick: async (minutes = 1) => { clock += minutes * 60_000; await service.tick(); }, setClock: (iso: string) => { clock = Date.parse(iso); } };
}

describe("the campaign gate and the sender job", () => {
  it("12/12 unclear campaign card: explains the offer, audience and approval effect before asking", async () => {
    const { service, owner, campaign, list, cards, sent } = await fixture({ csv: "email,name\nsomeone@example.invalid,Someone\n" });
    const text = `${"Details for each offer. ".repeat(110)}\nController €29.90; headset €39.90`;
    await service.updateList(owner, list.id, { description: "Customers who bought a game and may want accessories" });
    await service.updateTemplate(owner, campaign.templateId, { subject: "Accessories for your game", html: "<p>Controller €29.90; headset €39.90</p>", text }, { by: "OPERATOR" });
    await service.updateCampaign(owner, campaign.id, { templateVersion: 2, goal: "Offer accessories to previous game buyers" });
    await service.submit(owner, campaign.id);
    const card = notificationRaiseInputSchema.parse(cards.at(-1));
    const brief = await buildBrief(card, { lastReport: async () => ({ summary: "Unrelated pane work" }) });
    expect(brief.subject).toContain("Accessories for your game");
    expect(brief.subject).toContain("1 recipient");
    expect(brief.why).toContain("Only you can approve");
    expect(card.body).toContain("Customers who bought a game and may want accessories");
    expect(card.body).toContain("Offer accessories to previous game buyers");
    expect(card.body).toContain("More → Draft");
    expect(card.payload).toMatchObject({ review: { text } });
    expect(card.body).toContain("Nothing is sent until you approve");
    expect(card.payload).toMatchObject({ ask: { options: ["Decline"] } });
    expect(sent).toEqual([]);
    expect((await service.campaign(owner, campaign.id)).status).toBe("IN_REVIEW");
  });

  it("sends a marked test copy to port25's automatic checker, and to no other outside address", async () => {
    const { service, owner, campaign, sent } = await fixture();
    expect((await service.testCampaign(owner, campaign.id, ["check-auth@verifier.port25.com"])).sent).toHaveLength(1);
    expect(sent.map((mail) => mail.to)).toEqual(["check-auth@verifier.port25.com"]);
    await expect(service.testCampaign(owner, campaign.id, ["check-auth@verifier.port25.example"])).rejects.toThrow(/own mailboxes/);
  });
  it("sends the template's attachment in tests and to recipients, shows it in the review and each mail, and serves no bytes back (20/11)", async () => {
    const { service, owner, campaign, sent, cards, tick } = await fixture();
    const templateId = (await service.campaign(owner, campaign.id)).templateId;
    const pdf = { filename: "sample-el.pdf", contentBase64: Buffer.from("%PDF-1.6 sample").toString("base64") };
    const view = await service.updateTemplate(owner, templateId, { attachments: [pdf] }, { by: "OPERATOR" });
    expect(view.version.attachments).toEqual([{ filename: "sample-el.pdf", contentType: "application/pdf", bytes: 15 }]);
    // A later change that leaves attachments out keeps them.
    expect((await service.updateTemplate(owner, templateId, { subject: "Γεια {{firstName}}!" }, { by: "OPERATOR" })).version.attachments).toHaveLength(1);
    await service.updateCampaign(owner, campaign.id, { templateVersion: 3 });
    await service.testCampaign(owner, campaign.id);
    expect(sent[0]!.raw).toContain(`filename="sample-el.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n${pdf.contentBase64}`);
    await service.submit(owner, campaign.id);
    expect(cards.at(-1)!.body).toContain("Attachments: sample-el.pdf (1 KB)");
    const preview = await service.preview(owner, campaign.id, { offset: 0, limit: 1 });
    expect((await service.previewMail(owner, campaign.id, preview.items[0]!.contactId)).attachments).toEqual([{ filename: "sample-el.pdf", contentType: "application/pdf", bytes: 15 }]);
    await service.decide(owner, campaign.id, "approve", { who: "user:o", via: "RAIL", decisionId: null, fingerprint: (await service.campaign(owner, campaign.id)).fingerprint! });
    await tick(0);
    expect(sent.find((mail) => mail.to === "alice@shop.gr")!.raw).toContain('Content-Type: application/pdf; name="sample-el.pdf"');
  });
  it("fills a test copy with the first recipient's list fields and sends it from the campaign's sender (step 11, 2/11)", async () => {
    const { service, owner, campaign, sent } = await fixture();
    const { sent: results } = await service.testCampaign(owner, campaign.id);
    expect(results[0]).toMatchObject({ seed: "operator@gmail.com", asRecipient: "alice@shop.gr" });
    const raw = Buffer.from(sent[0]!.raw);
    expect(sent[0]!.raw).toContain(`Subject: =?UTF-8?B?${Buffer.from("[ΔΟΚΙΜΗ] Γεια Alice").toString("base64")}?=`);
    expect(part(raw, "text/plain")).toContain("Γεια Alice");
    expect(part(raw, "text/plain")).not.toMatch(/\[firstName\]|Γεια σας/);
    expect(sent[0]!.raw).toMatch(/^From: .*<offers@brand\.example>\r$/m);
    expect(sent[0]!.raw).toMatch(/^To: operator@gmail\.com\r$/m);
  });
  it("reads where its own mail to the operator's Gmail landed, keeping only Gmail's verdict headers (step 11, 2/11)", async () => {
    const asked: Array<[string, string]> = [];
    const { service, owner, list, campaign, tick } = await fixture({ seedMessage: async (_owner, account, messageId) => {
      asked.push([account, messageId]);
      return { labels: ["UNREAD", "CATEGORY_PERSONAL", "SPAM"], headers: [
        { name: "Authentication-Results", value: "mx.google.com; dkim=pass header.i=@brand.example header.s=default; spf=pass (google.com: domain of offers@brand.example designates 192.0.2.1 as permitted sender) smtp.mailfrom=offers@brand.example; dmarc=pass (p=QUARANTINE sp=NONE dis=NONE) header.from=brand.example" },
        { name: "ARC-Authentication-Results", value: "i=1; mx.google.com; dkim=pass" }, { name: "Subject", value: "Γεια Alice" },
        { name: "DKIM-Signature", value: "v=1; a=rsa-sha256; d=brand.example" }, { name: "X-Spam-Flag", value: "NO" }] };
    } });
    await service.importContacts(owner, list.id, { text: "operator+seed@gmail.com" }, "test");
    await service.submit(owner, campaign.id);
    await service.decide(owner, campaign.id, "approve", { who: "user:o", via: "RAIL", decisionId: null, fingerprint: (await service.campaign(owner, campaign.id)).fingerprint! });
    for (let minute = 0; minute < 3; minute++) await tick(1);
    const check = await service.seedPlacement(owner, campaign.id);
    // Only the plus-address of an own mailbox is looked up, in that mailbox; the customers' mail never is.
    expect(asked).toEqual([["operator@gmail.com", expect.stringMatching(/^<mc\./)]]);
    expect(check).toMatchObject({ kind: "SEED", status: "FAIL", details: { findings: ["operator+seed@gmail.com: SPAM (spf=pass dkim=pass dmarc=pass)"],
      placements: [{ seed: "operator+seed@gmail.com", kind: "SENT", where: "SPAM", auth: { by: "mx.google.com", spf: "pass", dkim: "pass", dmarc: "pass" } }] } });
    expect((check.details.placements as Array<{ headers: Array<{ name: string }> }>)[0]!.headers.map((entry) => entry.name)).toEqual(["Authentication-Results", "ARC-Authentication-Results", "X-Spam-Flag"]);
  });
  it("reads each seed copy once and never counts a trashed copy as clean (Nous 11/12, plan gOeW-GAtCN5T)", async () => {
    let labels: string[] | null = null;
    const { service, owner, campaign, tick } = await fixture({ seedMessage: async () => labels ? { labels, headers: [] } : null });
    await service.testCampaign(owner, campaign.id);
    // Not delivered yet: NOT_FOUND may be read again.
    expect(await service.seedPlacement(owner, campaign.id)).toMatchObject({ status: "WARN", details: { findings: ["operator@gmail.com: NOT_FOUND"] } });
    labels = ["TRASH", "CATEGORY_UPDATES"];
    expect(await service.seedPlacement(owner, campaign.id)).toMatchObject({ status: "WARN", details: { findings: ["operator@gmail.com: UNKNOWN"] } });
    // The same send has a verdict now: a third read would count one send twice.
    await expect(service.seedPlacement(owner, campaign.id)).rejects.toThrow(/already read; send fresh test copies/);
    labels = ["INBOX"];
    await tick(1);
    await service.testCampaign(owner, campaign.id);
    expect(await service.seedPlacement(owner, campaign.id)).toMatchObject({ status: "PASS", details: { findings: ["operator@gmail.com: INBOX"] } });
  });
  it("tests only to own seeds, asks a person, goes back to review on any change and approves the exact fingerprint", async () => {
    const { service, owner, campaign, sent, cards, resolved } = await fixture();
    await expect(service.testCampaign(owner, campaign.id, ["customer@shop.gr"])).rejects.toThrow(/own mailboxes/);
    expect((await service.testCampaign(owner, campaign.id)).sent).toHaveLength(1);
    expect(sent[0]!.to).toBe("operator@gmail.com");
    expect((await service.campaign(owner, campaign.id)).status).toBe("TESTING");
    await expect(service.decide(owner, campaign.id, "approve", { who: "user:o", via: "RAIL", decisionId: null, fingerprint: (await service.campaign(owner, campaign.id)).fingerprint! })).rejects.toThrow(/not waiting/);
    const asked = await service.submit(owner, campaign.id);
    expect(asked.status).toBe("IN_REVIEW");
    expect(cards.at(-1)).toMatchObject({ source: "MAIL_COPILOT", kind: "CAMPAIGN_REVIEW", severity: "ATTENTION", paneId: "pane:mailpane1", dedupeKey: `mail-copilot:campaign:${campaign.id}`,
      payload: { ask: { answer: { kind: "COPILOT_DECISION", copilot: "MAIL", item: "CAMPAIGN", itemId: campaign.id }, options: ["Decline"] } } });
    expect((cards.at(-1)!.payload as { ask: { recommended?: string } }).ask.recommended).toBeUndefined();
    expect(cards.at(-1)!.body).toMatch(/Recipients: 4[\s\S]*Unsubscribe: mailto only/);
    // A change while asked: a new card with the new fingerprint.
    const changed = await service.updateCampaign(owner, campaign.id, { pacing: { perMinute: 1, perDay: 300 } });
    expect(changed.status).toBe("IN_REVIEW");
    expect(changed.fingerprint).not.toBe(asked.fingerprint);
    expect(resolved).toContain(`mail-copilot:campaign:${campaign.id}`);
    expect(await service.decide(owner, campaign.id, "approve", { who: "user:o", via: "RAIL", decisionId: null, fingerprint: (await service.campaign(owner, campaign.id)).fingerprint! })).toMatch(/4 recipients/);
    const approved = await service.campaign(owner, campaign.id);
    expect(approved).toMatchObject({ status: "APPROVED", approval: { fingerprint: changed.fingerprint, via: "RAIL" }, audience: { eligible: 4 } });
    // A change after approval: back to review, the approval gone.
    const again = await service.updateCampaign(owner, campaign.id, { pacing: { perMinute: 2, perDay: 300 } });
    expect(again).toMatchObject({ status: "IN_REVIEW", approval: null });
    expect(await service.decide(owner, campaign.id, "decline", { who: "user:o", via: "NOUS", decisionId: "nous_decision:x", note: "not now" })).toMatch(/draft/);
  });

  it("tracks a campaign with a per-recipient pixel added after approval, its unsubscribe link untouched (plan ES4AQEtVuDon step 2)", async () => {
    const relay = "https://brand.example/m/?i=dev";   // the shared relay on the brand's own host: the lab fails a domain with its own endpoints naming another (step 7b)
    const fp = { templateFingerprint: "t", sender: { id: "s", address: "a@b.example", displayName: "A", config: { route: "SMTP" } } as never, listIds: ["l"], eligible: 1,
      schedule: { startAt: null, timeZone: "Europe/Athens", days: [1], fromHour: 9, toHour: 18 }, pacing: { perMinute: 1, perDay: 1 } };
    // Untracked campaigns keep the fingerprint (and approvals) they had before the flag existed.
    expect(mailCampaignFingerprintInput({ ...fp, track: false })).toBe(mailCampaignFingerprintInput(fp));
    expect(mailCampaignFingerprintInput({ ...fp, track: true })).not.toBe(mailCampaignFingerprintInput(fp));
    const untracked = await fixture();
    await untracked.service.updateCampaign(untracked.owner, untracked.campaign.id, { track: true });
    await expect(untracked.service.submit(untracked.owner, untracked.campaign.id)).rejects.toThrow(/tracking relay/);

    const { service, repository, owner, campaign, sent, cards, tick } = await fixture({ trackingRelay: relay, unsubscribeBases: { "brand.example": "https://brand.example/u/?t=" } });
    await service.submit(owner, campaign.id);
    const plain = (await service.campaign(owner, campaign.id)).fingerprint;
    await service.updateCampaign(owner, campaign.id, { track: true }); // back to review with the new fingerprint
    const tracked = (await service.campaign(owner, campaign.id)).fingerprint!;
    expect(tracked).not.toBe(plain);
    expect(cards.at(-1)!.body).toContain("Tracking: on");
    // The mail the operator reads carries no pixel; the approval covers exactly it.
    const preview = await service.preview(owner, campaign.id, { offset: 0, limit: 1 });
    expect((await service.previewMail(owner, campaign.id, preview.items[0]!.contactId)).html).not.toContain("/m/?i=dev");
    await service.decide(owner, campaign.id, "approve", { who: "user:o", via: "RAIL", decisionId: null, fingerprint: tracked });
    await tick(0);
    const mail = sent.find((entry) => entry.to === "alice@shop.gr")!;
    const alice = (await service.contact(owner, "alice@shop.gr")).contact;
    const token = campaignOpenToken(key, campaign.id, alice.id);
    const html = part(Buffer.from(mail.raw), "text/html");
    expect(html).toContain(`<img src="${relay}&o=${token}" width="1"`);
    // The pixel follows the footer; the unsubscribe link stays the plain signed one (never through the relay).
    const unsubscribe = html.match(/<a href="(https:\/\/brand\.example\/u\/\?t=[^"]+)" style="color:#666">/)![1]!;
    expect(unsubscribeToken(key, campaign.id, alice.id)).toBe(unsubscribe.split("?t=")[1]);
    expect(html.indexOf(token)).toBeGreaterThan(html.lastIndexOf("</div>"));
    expect(part(Buffer.from(mail.raw), "text/plain")).not.toContain("oll4.com/m/");
    expect((await service.campaign(owner, campaign.id)).fingerprint).toBe(tracked);
    // One tracked message per recipient, named after its campaign; a retry of the same send keeps the token.
    await repository.trackMessage({ token, ownerUserId: owner, recipient: alice.address, recipientName: "", subject: "", links: [], campaignId: campaign.id, contactId: alice.id });
    const messages = await repository.trackedMessages(owner, { campaignId: campaign.id });
    expect(messages.filter((message) => message.recipient === "alice@shop.gr")).toMatchObject([{ token, campaignId: campaign.id }]);
    expect(await repository.trackedMessages(owner, { campaignId: "mcamp:otherxxx" })).toEqual([]);
  });
  it("a single-recipient campaign is tracked with personal links even with track off (operator 14/12)", async () => {
    const { service, repository, owner, campaign, sent, cards, tick } = await fixture({ trackingRelay: "https://oll4.com/m/?i=dev", csv: "email,name\nsomeone@example.invalid,Someone\n",
      templateHtml: `<p>Γεια {{firstName}} <a href="https://shop.example/p/1/?utm_source=m">p</a></p>` });
    expect(campaign.track).toBe(false);
    await service.submit(owner, campaign.id);
    expect(cards.at(-1)!.body).toContain("Tracking: on");
    await service.decide(owner, campaign.id, "approve", { who: "user:o", via: "RAIL", decisionId: null, fingerprint: (await service.campaign(owner, campaign.id)).fingerprint! });
    await tick(0);
    const contact = (await service.contact(owner, "someone@example.invalid")).contact;
    const token = campaignOpenToken(key, campaign.id, contact.id);
    expect(part(Buffer.from(sent[0]!.raw), "text/html")).toContain(`<a href="https://oll4.com/m/?i=dev&amp;c=${token}&amp;n=0" target="_blank">p</a>`);
    expect((await repository.trackedMessages(owner, { campaignId: campaign.id }))[0]).toMatchObject({ token, links: ["https://shop.example/p/1/?utm_source=m"] });
    // more than one recipient with track off stays untracked
    const many = await fixture({ trackingRelay: "https://oll4.com/m/?i=dev" });
    await many.service.submit(many.owner, many.campaign.id);
    expect(many.cards.at(-1)!.body).not.toContain("Tracking: on");
  });
  it("tracks a sender domain through its own relay, so its mail names no other site (plan 16ji8NSSApw0 step 2, examplestore.example/m/)", async () => {
    // No default relay at all: the domain's own relay is enough to submit and send a tracked campaign.
    const { service, repository, owner, campaign, sent, tick } = await fixture({ trackingRelays: { "brand.example": "https://brand.example/m/?i=dev" }, unsubscribeBases: { "brand.example": "https://brand.example/u/?t=" },
      templateHtml: `<p>Γεια {{firstName}} <a href="https://shop.example/p/1/">p</a> <a href="{{webVersionUrl}}">web</a></p>` });
    await service.updateCampaign(owner, campaign.id, { track: true });
    await service.submit(owner, campaign.id);
    await service.decide(owner, campaign.id, "approve", { who: "user:o", via: "RAIL", decisionId: null, fingerprint: (await service.campaign(owner, campaign.id)).fingerprint! });
    await tick(0);
    const mail = sent.find((entry) => entry.to === "alice@shop.gr")!;
    const alice = (await service.contact(owner, "alice@shop.gr")).contact;
    const html = part(Buffer.from(mail.raw), "text/html");
    expect(html).toContain(`<img src="https://brand.example/m/?i=dev&o=${campaignOpenToken(key, campaign.id, alice.id)}"`);
    for (const body of [mail.raw, html, part(Buffer.from(mail.raw), "text/plain")]) expect(body).not.toContain("oll4.com/");
    // "View in browser" on the same relay as /m/v/<token>, signed like the unsubscribe link and never wrapped (plan vxtgxdSGE586 step 4); the
    // template's {{webVersionUrl}} is the same link; product links go through /m/c/<token>/<n> (step 5).
    const web = `https://brand.example/m/v/${unsubscribeToken(key, campaign.id, alice.id)}?i=dev`;
    expect(html).toContain(`<a href="${web}" style="color:#666">Δείτε το στο browser</a>`);
    expect(html).toContain(`<a href="${web}" target="_blank">web</a>`);
    expect(html).toContain(`<a href="https://brand.example/m/c/${campaignOpenToken(key, campaign.id, alice.id)}/0?i=dev" target="_blank">p</a>`);
    expect((await repository.trackedMessages(owner, { campaignId: campaign.id })).find((message) => message.recipient === "alice@shop.gr")?.links).toEqual(["https://shop.example/p/1/"]);
    expect(part(Buffer.from(mail.raw), "text/plain").startsWith(`Δείτε το στο browser: ${web}\n`)).toBe(true);
    // The page is the mail that was sent, without its pixel; another instance's token or a mail never sent shows nothing.
    const page = html.replace(/<img src="https:\/\/brand\.example\/m\/\?i=dev&o=[^>]+>/, "");
    expect(await service.webVersion(unsubscribeToken(key, campaign.id, alice.id))).toBe(page);
    // Stored at the send: a contact's later change does not alter it.
    expect(await repository.webCopy(owner, campaign.id, alice.id)).toBe(page);
    await repository.saveWebCopy({ ownerUserId: owner, campaignId: campaign.id, contactId: alice.id, html: "<p>stored</p>" });
    expect(await service.webVersion(unsubscribeToken(key, campaign.id, alice.id))).toBe("<p>stored</p>");
    expect(await service.webVersion(unsubscribeToken(Buffer.alloc(32, 1), campaign.id, alice.id))).toBeNull();
    expect(await service.webVersion(unsubscribeToken(key, campaign.id, "mcontact:nobody00"))).toBeNull();
    // A send from before the stored copy, whose contact lacks a field the template needs now, has no page rather than an error (REV1127-005).
    const version = repository.getTemplateVersion.bind(repository);
    repository.webCopy = async () => null;
    repository.getTemplateVersion = async (...args) => { const found = await version(...args);
      return found && { ...found, variables: found.variables.map((variable) => variable.name === "firstName" ? { ...variable, default: null, required: true } : variable) }; };
    const bob = (await service.contact(owner, "bob@shop.gr")).contact; // imported with no name: no firstName
    expect(sent.some((entry) => entry.to === "bob@shop.gr")).toBe(true);
    expect(await service.webVersion(unsubscribeToken(key, campaign.id, bob.id))).toBeNull();
  });
  it("wraps a tracked mail's https links through the relay by position; head links, mailto and the footer stay as they are (plan 2wiBJQwRzN8X step 5)", () => {
    const { html, links } = trackLinks(`<head><link href="https://fonts.example/a.css"></head><a class="b" href="https://shop.example/p/1/?a=1&amp;b=2">x</a>`
      + `<a href='https://shop.example/p/2/'>y</a><a href="mailto:x@y.example">m</a>`, "https://brand.example/m/?i=dev", "T");
    expect(links).toEqual(["https://shop.example/p/1/?a=1&b=2", "https://shop.example/p/2/"]);
    expect(html).toContain(`<a class="b" href="https://brand.example/m/?i=dev&amp;c=T&amp;n=0">`);
    expect(html).toContain(`href='https://brand.example/m/?i=dev&amp;c=T&amp;n=1'`);
    expect(html).toContain(`<link href="https://fonts.example/a.css">`);
    expect(html).toContain(`href="mailto:x@y.example"`);
    // A site's own relay: path links, `?i=dev` only off stable; the skipped link (web version) stays as it is.
    const own = trackLinks(`<a href="https://shop.example/p/1/">x</a><a href="https://brand.example/m/v/W">w</a>`, "https://brand.example/m/?i=stable", "T", true, "https://brand.example/m/v/W");
    expect(own).toEqual({ html: `<a href="https://brand.example/m/c/T/0">x</a><a href="https://brand.example/m/v/W">w</a>`, links: ["https://shop.example/p/1/"] });
    // Never wrapped twice: a link already on the relay stays as it is.
    expect(trackLinks(own.html, "https://brand.example/m/?i=stable", "U", true)).toEqual({ html: own.html, links: [] });
  });
  it("a test copy links the sender's own unsubscribe page in its test mode, never a mailto (operator 29/11); other domains keep mailto", async () => {
    const own = await fixture({ unsubscribeBases: { "brand.example": "https://brand.example/u/?t=" } });
    await own.service.testCampaign(own.owner, own.campaign.id);
    expect(own.sent[0]!.raw).toContain("https://brand.example/u/?t=test");
    const other = await fixture();
    await other.service.testCampaign(other.owner, other.campaign.id);
    expect(other.sent[0]!.raw).not.toContain("/u/?t=test");
  });
  it("a tracked campaign's test copy carries its own pixel and wrapped links, a single mail outside the campaign's counts (operator 29/11)", async () => {
    const { service, repository, owner, campaign, sent } = await fixture({ trackingRelays: { "brand.example": "https://brand.example/m/?i=dev" },
      unsubscribeBases: { "brand.example": "https://brand.example/u/?t=" }, templateHtml: `<p>Γεια <a href="https://shop.example/p/1/">p</a></p>` });
    await service.updateCampaign(owner, campaign.id, { track: true });
    await service.testCampaign(owner, campaign.id);
    const html = part(Buffer.from(sent[0]!.raw), "text/html");
    const token = /<img src="https:\/\/brand\.example\/m\/\?i=dev&o=([A-Za-z0-9_-]+)"/.exec(html)![1]!;
    expect(html).toContain(`https://brand.example/m/c/${token}/0?i=dev`);
    expect(await repository.recordOpen(token, { at: "2026-10-27T08:01:00.000Z", ip: "192.0.2.9", userAgent: "t", link: 0 })).toMatchObject({ url: "https://shop.example/p/1/" });
  });
  it("links a sender domain with its own endpoint there, header and footer, never to the default (23/11 examplestore.example)", async () => {
    const { service, owner, campaign, sent, tick } = await fixture({ unsubscribeBases: { "brand.example": "https://brand.example/u/?t=" } });
    await service.submit(owner, campaign.id);
    await service.decide(owner, campaign.id, "approve", { who: "user:o", via: "RAIL", decisionId: null, fingerprint: (await service.campaign(owner, campaign.id)).fingerprint! });
    await tick(0);
    expect(sent[0]!.raw).toMatch(/^List-Unsubscribe: <https:\/\/brand\.example\/u\/\?t=[^>]+>, <mailto:/m);
    expect(sent[0]!.raw).not.toContain("oll4.com/u");
    const preview = await service.preview(owner, campaign.id, { offset: 0, limit: 1 });
    expect((await service.previewMail(owner, campaign.id, preview.items[0]!.contactId)).text).toContain("https://brand.example/u/?t=");
    expect(unsubscribeBases("a.example=https://a.example/u/?t=, b.example = https://b.example/u/")).toEqual({ "a.example": "https://a.example/u/?t=", "b.example": "https://b.example/u/" });
    expect(unsubscribeBases(undefined)).toEqual({ "examplestore.example": "https://examplestore.example/u/?t=" });
    expect(() => unsubscribeBases("a.example=http://a.example/u/")).toThrow(/https/);
  });
  it("paces, never mails twice, re-checks suppression at send time and finishes", async () => {
    const { service, repository, owner, campaign, list, sent, cards, tick } = await fixture();
    await service.submit(owner, campaign.id);
    await service.decide(owner, campaign.id, "approve", { who: "user:o", via: "RAIL", decisionId: null, fingerprint: (await service.campaign(owner, campaign.id)).fingerprint! });
    // A suppression after approval wins at send time; a list growing after approval adds nobody.
    await service.addSuppressions(owner, [mailSuppressionInputSchema.parse({ pattern: "dave@shop.gr", reason: "UNSUBSCRIBE", source: "reply" })]);
    await service.importContacts(owner, list.id, { text: "erin@shop.gr" }, "test");
    await tick(0);
    expect(sent.map((mail) => mail.to)).toEqual(["alice@shop.gr", "bob@shop.gr"]);
    expect((await service.campaign(owner, campaign.id)).status).toBe("SENDING");
    expect(sent[0]!.raw).toContain(`To: alice@shop.gr`);
    expect(Buffer.from(sent[0]!.raw.split("\r\n\r\n")[2]!.split("\r\n--")[0]!.replace(/\r\n/g, ""), "base64").toString()).toContain("Γεια Alice");
    await tick(0);
    expect(sent).toHaveLength(2); // two a minute
    for (let minute = 0; minute < 5; minute++) await tick(1);
    expect(sent.map((mail) => mail.to).sort()).toEqual(["alice@shop.gr", "bob@shop.gr", "carol@shop.gr"]);
    const result = await service.results(owner, campaign.id);
    expect(result.campaign.status).toBe("DONE");
    expect(result.stats.byStatus).toEqual({ SENT: 3, SKIPPED: 1 });
    expect((await repository.listSends(owner, campaign.id, { status: ["SKIPPED"], limit: 5 }))[0]!.skipReason).toBe("suppressed");
    expect(cards.at(-1)).toMatchObject({ kind: "CAMPAIGN_DONE", severity: "INFO" });
    // A second campaign to the same people within 72 h skips them.
    const second = await service.createCampaign(owner, { ...mailCampaignCreateSchema.parse({ name: "Again", templateId: campaign.templateId, senderId: campaign.senderId, listIds: campaign.listIds }) }, "test", null);
    await service.submit(owner, second.id);
    await service.decide(owner, second.id, "approve", { who: "user:o", via: "RAIL", decisionId: null, fingerprint: (await service.campaign(owner, second.id)).fingerprint! });
    for (let minute = 0; minute < 4; minute++) await tick(1);
    expect(sent.filter((mail) => mail.to === "alice@shop.gr")).toHaveLength(1);
    expect((await service.results(owner, second.id)).stats.byStatus.SENT).toBe(1); // erin only
  });

  it("waits outside its hours, retries a busy server, marks a refused address INVALID and never resends a lost answer", async () => {
    let busy = true;
    const { service, repository, owner, campaign, sent, setClock, tick } = await fixture({ fail: (to) => to === "bob@shop.gr" ? new SmtpError(550, "RCPT TO: 550 5.1.1 no such user", "RCPT TO")
      : to === "carol@shop.gr" && busy ? new SmtpError(451, "MESSAGE: 451 try later", "MESSAGE") : null });
    await service.submit(owner, campaign.id);
    await service.decide(owner, campaign.id, "approve", { who: "user:o", via: "RAIL", decisionId: null, fingerprint: (await service.campaign(owner, campaign.id)).fingerprint! });
    setClock("2026-11-01T08:00:00Z"); // Sunday
    await tick(0);
    expect(sent).toHaveLength(0);
    expect((await service.campaign(owner, campaign.id)).status).toBe("APPROVED");
    setClock("2026-11-02T08:00:00Z"); // Monday 10:00 Athens
    for (let minute = 0; minute < 3; minute++) await tick(1);
    expect((await service.contact(owner, "bob@shop.gr")).contact.health).toBe("INVALID");
    const carol = (await repository.listSends(owner, campaign.id, { limit: 10 })).find((send) => send.address === "carol@shop.gr")!;
    expect(carol).toMatchObject({ status: "PENDING", attempts: 1 });
    busy = false;
    for (let minute = 0; minute < 4; minute++) await tick(1);
    expect(sent.map((mail) => mail.to).sort()).toEqual(["alice@shop.gr", "carol@shop.gr", "dave@shop.gr"]);
    // A SENDING row whose answer was lost (a crash) becomes UNKNOWN and is never mailed again.
    const lost = await service.createCampaign(owner, mailCampaignCreateSchema.parse({ name: "Lost", templateId: campaign.templateId, senderId: campaign.senderId, listIds: campaign.listIds }), "test", null);
    await repository.freezeAudience(owner, lost.id, [{ contactId: (await service.contact(owner, "alice@shop.gr")).contact.id, address: "alice@shop.gr" }]);
    await repository.takeNextSend(owner, lost.id);
    await repository.markStaleSending("2027-01-01T00:00:00.000Z");
    expect((await repository.listSends(owner, lost.id, { limit: 1 }))[0]!.status).toBe("UNKNOWN");
    expect(await repository.takeNextSend(owner, lost.id)).toBeNull();
  });

  it("a refusal the model did not read, or read unsure, is tried again and never makes the contact INVALID (Φ6 (55))", async () => {
    for (const answer of [null, { kind: "OTHER", confidence: 0.6 }]) {
      const { service, repository, owner, campaign, setClock, tick } = await fixture({ classify: (async () => answer) as TextClassify,
        fail: (to) => to === "bob@shop.gr" ? new SmtpError(550, "RCPT TO: 550 5.1.1 no such user", "RCPT TO") : null });
      await service.submit(owner, campaign.id);
      await service.decide(owner, campaign.id, "approve", { who: "user:o", via: "RAIL", decisionId: null, fingerprint: (await service.campaign(owner, campaign.id)).fingerprint! });
      setClock("2026-11-02T08:00:00Z"); // Monday 10:00 Athens
      for (let minute = 0; minute < 3; minute++) await tick(1);
      expect((await repository.listSends(owner, campaign.id, { limit: 10 })).find((send) => send.address === "bob@shop.gr")!.attempts).toBeGreaterThan(0);
      expect((await service.contact(owner, "bob@shop.gr")).contact.health).not.toBe("INVALID");
    }
  });

  it("a mail host's own rate limit (550 at RCPT TO) pauses the campaign and keeps the send and the contact as they were (4/12)", async () => {
    const { service, repository, owner, campaign, setClock, tick } = await fixture({ fail: (to) => to === "bob@shop.gr"
      ? new SmtpError(550, "RCPT TO: 550 Email account info@brand.example is sending too many emails - rate\noverlimit", "RCPT TO") : null });
    await service.submit(owner, campaign.id);
    await service.decide(owner, campaign.id, "approve", { who: "user:o", via: "RAIL", decisionId: null, fingerprint: (await service.campaign(owner, campaign.id)).fingerprint! });
    setClock("2026-11-02T08:00:00Z"); // Monday 10:00 Athens
    for (let minute = 0; minute < 3; minute++) await tick(1);
    expect((await service.campaign(owner, campaign.id)).status).toBe("PAUSED");
    expect((await service.contact(owner, "bob@shop.gr")).contact.health).not.toBe("INVALID");
    expect((await repository.listSends(owner, campaign.id, { limit: 10 })).find((send) => send.address === "bob@shop.gr")).toMatchObject({ status: "PENDING" });
  });

  it("gives Gmail, Microsoft and Yahoo their own share of the minute and holds a provider after a 4xx (plan vxtgxdSGE586 step 8)", async () => {
    // In-process transport only: these addresses never leave the test.
    let busy = true;
    const gmail = Array.from({ length: 9 }, (_, index) => `g${index}@gmail.com`);
    const { service, repository, owner, campaign, sender, sent, tick } = await fixture({ perMinute: 10, csv: ["email", ...gmail, "h0@hotmail.com", "y0@yahoo.gr", "a@shop.gr", "b@shop.gr"].join("\n"),
      fail: (to) => to === "h0@hotmail.com" && busy ? new SmtpError(421, "RCPT TO: 421 4.7.0 try again later", "RCPT TO") : null });
    await repository.updateSender(owner, sender.id, { warmup: { stage: 7, since: "2026-10-27T00:00:00.000Z" } });
    await service.submit(owner, campaign.id);
    await service.decide(owner, campaign.id, "approve", { who: "user:o", via: "RAIL", decisionId: null, fingerprint: (await service.campaign(owner, campaign.id)).fingerprint! });
    await tick(0);
    expect(sent.filter((mail) => mail.to.endsWith("@gmail.com"))).toHaveLength(6);
    expect(sent.map((mail) => mail.to)).toEqual(expect.arrayContaining(["a@shop.gr", "b@shop.gr", "y0@yahoo.gr"]));
    busy = false;
    // hotmail.com answered 4xx: Microsoft waits 15 minutes while Gmail goes on.
    for (let minute = 0; minute < 3; minute++) await tick(1);
    expect(sent.filter((mail) => mail.to.endsWith("@gmail.com"))).toHaveLength(9);
    expect(sent.some((mail) => mail.to === "h0@hotmail.com")).toBe(false);
    for (let minute = 0; minute < 14; minute++) await tick(1);
    expect(sent.filter((mail) => mail.to === "h0@hotmail.com")).toHaveLength(1);
    expect((await service.campaign(owner, campaign.id)).status).toBe("DONE");
  });

  it("lets a sender raise a provider's share up to its caps.perMinute and keeps the 4xx hold (nous_msg:fad7f3dc, 4/12)", async () => {
    // In-process transport only: these addresses never leave the test.
    let busy = false;
    const first = new Set<string>();
    const gmail = Array.from({ length: 15 }, (_, index) => `g${index}@gmail.com`);
    const { service, repository, owner, campaign, sender, sent, tick } = await fixture({ perMinute: 10, csv: ["email", ...gmail].join("\n"),
      fail: (to) => busy && !first.has(to) ? new SmtpError(421, "RCPT TO: 421 4.7.0 try again later", "RCPT TO") : null });
    await repository.updateSender(owner, sender.id, { warmup: { stage: 7, since: "2026-10-27T00:00:00.000Z" } });
    await expect(service.updateSender(owner, sender.id, { caps: { perMinute: 10, perDay: 500, providerPerMinute: { gmail: 40 } } })).rejects.toThrow(/caps.perMinute/);
    await service.updateSender(owner, sender.id, { caps: { perMinute: 10, perDay: 500, providerPerMinute: { gmail: 10 } } });
    // A later caps change without providerPerMinute keeps it.
    expect((await service.updateSender(owner, sender.id, { caps: { perMinute: 10, perDay: 600 } }))!.caps).toEqual({ perMinute: 10, perDay: 600, providerPerMinute: { gmail: 10 } });
    await service.submit(owner, campaign.id);
    await service.decide(owner, campaign.id, "approve", { who: "user:o", via: "RAIL", decisionId: null, fingerprint: (await service.campaign(owner, campaign.id)).fingerprint! });
    await tick(0);
    expect(sent).toHaveLength(10); // the default share is 6; caps.perMinute still bounds it
    sent.forEach((mail) => first.add(mail.to));
    busy = true; // the next Gmail recipient answers 4xx
    await tick(1);
    busy = false;
    for (let minute = 0; minute < 13; minute++) await tick(1);
    expect(sent).toHaveLength(10); // Gmail held 15 minutes after the 4xx
    for (let minute = 0; minute < 3; minute++) await tick(1);
    expect(sent).toHaveLength(15);
    expect((await service.campaign(owner, campaign.id)).status).toBe("DONE");
  });

  it("SIGTERM mid-send: the current mail is stored as SENT, no second one starts, then the process ends (23/12)", async () => {
    const answer = Promise.withResolvers<{ providerId: string }>();
    const started = Promise.withResolvers<void>();
    const { service, repository, owner, campaign, sent, tick } = await fixture({ send: () => { started.resolve(); return answer.promise; } });
    await service.submit(owner, campaign.id);
    await service.decide(owner, campaign.id, "approve", { who: "user:o", via: "RAIL", decisionId: null, fingerprint: (await service.campaign(owner, campaign.id)).fingerprint! });
    const before = process.listeners("SIGTERM");
    const off = finishSendOnSigterm(() => service.stopSending());
    const onSigterm = process.listeners("SIGTERM").find((listener) => !before.includes(listener))!;
    const kill = vi.spyOn(process, "kill").mockReturnValue(true);
    try {
      const pass = tick(0);
      await started.promise;
      onSigterm("SIGTERM");
      expect(kill).not.toHaveBeenCalled();
      answer.resolve({ providerId: "late" });
      await pass;
      await vi.waitFor(() => expect(kill).toHaveBeenCalledWith(process.pid, "SIGTERM"));
      expect(sent).toHaveLength(1);
      expect((await service.results(owner, campaign.id)).stats.byStatus).toEqual({ SENT: 1, PENDING: 3 });
      expect((await repository.listSends(owner, campaign.id, { status: ["SENT"] }))[0]).toMatchObject({ providerId: "late" });
      // Nothing in flight: no wait at all.
      expect(service.stopSending()).toBeNull();
    } finally { kill.mockRestore(); off(); }
  });

  it("load: 300 recipients through the real SMTP client into a local sink at 10 a minute, each once, a 4xx retried (plan vxtgxdSGE586 step 8)", async () => {
    let refused = false;
    const sink = await fakeSmtp((line) => line.startsWith("EHLO") ? "250-sink\r\n250-AUTH LOGIN PLAIN\r\n250 SIZE 10000000\r\n" : line.startsWith("AUTH") ? "235 ok\r\n" : line.startsWith("QUIT") ? "221 bye\r\n"
      : line === "RCPT TO:<load-0007@sink.example>" && !refused ? (refused = true, "451 4.3.0 try later\r\n") : "250 ok\r\n");
    try {
      const recipients = Array.from({ length: 300 }, (_, index) => `load-${String(index).padStart(4, "0")}@sink.example`);
      const options = { host: "127.0.0.1", port: sink.port as 465, username: "offers@brand.example", password: "pw", heloName: "smtp.brand.example", plainForTests: true };
      const { service, repository, owner, campaign, sender, sent, tick } = await fixture({ perMinute: 10, csv: ["email", ...recipients].join("\n"), send: (raw, envelope) => smtpSubmit(options, envelope, raw) });
      await repository.updateSender(owner, sender.id, { warmup: { stage: 7, since: "2026-10-27T00:00:00.000Z" } });
      await service.submit(owner, campaign.id);
      await service.decide(owner, campaign.id, "approve", { who: "user:o", via: "RAIL", decisionId: null, fingerprint: (await service.campaign(owner, campaign.id)).fingerprint! });
      for (let minute = 0; minute < 40 && (await service.campaign(owner, campaign.id)).status !== "DONE"; minute++) {
        const before = sent.length;
        await tick(minute ? 1 : 0);
        expect(sent.length - before).toBeLessThanOrEqual(10);
      }
      expect((await service.campaign(owner, campaign.id)).status).toBe("DONE");
      expect(new Set(sent.map((mail) => mail.to)).size).toBe(300);
      expect(sent).toHaveLength(300);
      expect(sink.lines.filter((line) => line.startsWith("DATA:"))).toHaveLength(300);
      expect((await repository.listSends(owner, campaign.id, { limit: 400 })).find((send) => send.address === "load-0007@sink.example")).toMatchObject({ status: "SENT", attempts: 2 });
    } finally { await sink.close(); }
  }, 60_000);

  it("skips a pass the database cannot serve instead of pausing, and pauses on any other job error (stable 3/11 08:15 UTC)", async () => {
    const { service, repository, owner, campaign, sent, cards, tick } = await fixture();
    await service.submit(owner, campaign.id);
    await service.decide(owner, campaign.id, "approve", { who: "user:o", via: "RAIL", decisionId: null, fingerprint: (await service.campaign(owner, campaign.id)).fingerprint! });
    const take = repository.takeNextSend.bind(repository);
    // Φ3 (22): the pool layer's typed causeCode decides, whatever pg's words say.
    let failure: Error | null = databaseDown(new Error("the pool gave no connection"));
    repository.takeNextSend = async (...args) => { if (failure) throw failure; return take(...args); };
    await expect(tick(0)).rejects.toThrow(/the pool gave no connection/);
    expect((await service.campaign(owner, campaign.id)).status).toBe("SENDING");
    expect(cards.filter((card) => card.kind === "CAMPAIGN_PAUSED")).toHaveLength(0);
    failure = null;
    await tick(1);
    expect(sent.map((mail) => mail.to)).toEqual(["alice@shop.gr", "bob@shop.gr"]);
    failure = new Error("unexpected state");
    await tick(1);
    expect(await service.campaign(owner, campaign.id)).toMatchObject({ status: "PAUSED", pauseReason: "the sender job failed: unexpected state" });
  });

  it("resumes an outage's pause by itself once the cause is gone, only while \"May send\" covers it, never a bounce pause (operator 3/11 18:28 WIB)", async () => {
    let covers = false;
    let down = false;
    let refuse = true;
    const { service, repository, owner, campaign, sent, checks, resolved, tick } = await fixture({ covers: () => covers, checkFails: () => down,
      fail: () => refuse ? new SmtpError(421, "GREETING: 421 service not available", "GREETING") : null });
    down = true; // the mail server goes down after the sender's first check
    await service.submit(owner, campaign.id);
    await service.decide(owner, campaign.id, "approve", { who: "user:o", via: "RAIL", decisionId: null, fingerprint: (await service.campaign(owner, campaign.id)).fingerprint! });
    await tick(0);
    expect(await service.campaign(owner, campaign.id)).toMatchObject({ status: "PAUSED", pauseCode: "ROUTE", pauseReason: expect.stringMatching(/^the route of offers@brand\.example failed;/) });
    const checksBefore = checks.length;
    await tick(15);
    expect(checks).toHaveLength(checksBefore); // allowance off: the operator resumes, the server leaves it
    covers = true;
    await tick(1);
    expect(checks).toHaveLength(checksBefore + 1);
    expect((await service.campaign(owner, campaign.id)).status).toBe("PAUSED"); // the route still fails
    await tick(1);
    expect(checks).toHaveLength(checksBefore + 1); // one route check per sender every 10 minutes
    down = false;
    refuse = false;
    await tick(10);
    expect(sent.map((mail) => mail.to)).toEqual(["alice@shop.gr", "bob@shop.gr"]);
    expect(resolved).toContain(`mail-copilot:campaign-paused:${campaign.id}`);
    expect((await service.events(owner, { campaignId: campaign.id })).map((row) => row.message))
      .toContain("\"Kits offer\" resumed by the server, after its sender's route failure cleared.");
    // Φ3 (22): only the typed pauseCode resumes; a pause with a route failure's words but no code waits for a person, as a bad signal does.
    await repository.updateCampaign(owner, campaign.id, { status: "PAUSED", pauseReason: "the route of offers@brand.example failed; check the sender (space_mail_sender_check)" });
    await tick(30);
    expect((await service.campaign(owner, campaign.id)).status).toBe("PAUSED");
    await repository.updateCampaign(owner, campaign.id, { status: "PAUSED", pauseReason: "4 hard bounces and 0 complaints in 40 sent: check the list's health before resuming" });
    await tick(30);
    expect((await service.campaign(owner, campaign.id)).status).toBe("PAUSED");
  });

  it("climbs a warm-up stage only after two days of sending, not two days after the sender was made", async () => {
    const { service, owner, campaign, sent, setClock, tick } = await fixture(); // sender made Tue 27/10
    await service.updateCampaign(owner, campaign.id, { pacing: { perMinute: 2, perDay: 1 } });
    await service.submit(owner, campaign.id);
    await service.decide(owner, campaign.id, "approve", { who: "user:o", via: "RAIL", decisionId: null, fingerprint: (await service.campaign(owner, campaign.id)).fingerprint! });
    setClock("2026-10-30T08:00:00Z"); // Fri: its first mail, three days after it was made
    await tick(0);
    expect(sent).toHaveLength(1);
    expect((await service.senders(owner))[0]!.warmup.stage).toBe(0);
    setClock("2026-11-01T07:59:00Z"); // Sun, under two days of sending
    await tick(0);
    expect((await service.senders(owner))[0]!.warmup.stage).toBe(0);
    setClock("2026-11-02T08:00:00Z"); // Mon
    await tick(0);
    expect((await service.senders(owner))[0]!.warmup.stage).toBe(1);
  });

  // Plan clipboard:1XhFY2UzckV2 step 4: campaign-only IPs, each warmed up and paused on its own.
  const egress = (raw: string) => /^X-Space-Egress: (\S+)\r$/m.exec(raw)?.[1] ?? null;
  it("rotates SMTP campaign mail over the campaign IP routes by the share of their day, waits when all are full and climbs a route's stage", async () => {
    const csv = `email\n${Array.from({ length: 12 }, (_, index) => `r${index}@shop.gr`).join("\n")}\n`;
    const { service, repository, owner, campaign, sent, setClock, tick } = await fixture({ csv });
    const a = await service.createEgressRoute(owner, { label: "FRA1", ip: "198.51.100.73", heloName: "example.invalid", stage: 0, perDay: 2 }, "test");
    const b = await service.createEgressRoute(owner, { label: "JKT1", ip: "198.51.100.37", heloName: "example.invalid", stage: 0, perDay: 1 }, "test");
    await service.submit(owner, campaign.id);
    await service.decide(owner, campaign.id, "approve", { who: "user:o", via: "RAIL", decisionId: null, fingerprint: (await service.campaign(owner, campaign.id)).fingerprint! });
    for (let minute = 0; minute < 4; minute++) await tick(1);
    // b (lower IP) first, then a; then a again (b's 1 a day is used); then both are full and the rest waits, nothing fails.
    expect(sent.map((mail) => egress(mail.raw))).toEqual([b.id.slice(7), a.id.slice(7), a.id.slice(7)]);
    expect((await service.campaign(owner, campaign.id)).status).toBe("SENDING");
    expect((await repository.listSends(owner, campaign.id, { status: ["SENT"] })).map((send) => send.egressRouteId).sort()).toEqual([a.id, a.id, b.id].sort());
    expect(await repository.routeCounts(owner, a.id, "2026-10-27T00:00:00.000Z")).toEqual({ sent: 2, hard: 0, complained: 0 });
    setClock("2026-10-28T08:10:00Z");
    await tick(0); await tick(1);
    expect(sent).toHaveLength(6);
    setClock("2026-10-29T08:10:00Z"); // two days of sending at stage 0
    await tick(0);
    expect((await service.egressRoutes(owner)).map((route) => route.warmup.stage)).toEqual([1, 1]);
    // A Gmail or other non-SMTP sender and a pool of RETIRED routes leave the mail server's choice as before.
    for (const route of [a, b]) await service.updateEgressRoute(owner, route.id, { status: "RETIRED" }, "test");
    await tick(1);
    expect(egress(sent.at(-1)!.raw)).toBeNull();
  });
  it("pauses a route on a complaint (one stage down, a card) and sends by the other; every route paused pauses the campaign; a resumed route starts clean", async () => {
    const { service, repository, owner, campaign, sent, cards, resolved, tick } = await fixture({ perMinute: 1 });
    const a = await service.createEgressRoute(owner, { label: "FRA1", ip: "198.51.100.73", heloName: "example.invalid", stage: 3, perDay: 1000 }, "test");
    const b = await service.createEgressRoute(owner, { label: "JKT1", ip: "198.51.100.37", heloName: "example.invalid", stage: 3, perDay: 1000 }, "test");
    await service.submit(owner, campaign.id);
    await service.decide(owner, campaign.id, "approve", { who: "user:o", via: "RAIL", decisionId: null, fingerprint: (await service.campaign(owner, campaign.id)).fingerprint! });
    await tick(0);
    expect(egress(sent[0]!.raw)).toBe(b.id.slice(7));
    const first = (await repository.listSends(owner, campaign.id, { status: ["SENT"] }))[0]!;
    await repository.updateSend(owner, campaign.id, first.contactId, { complainedAt: "2026-10-27T08:00:30.000Z" });
    await tick(1);
    const paused = (await service.egressRoutes(owner)).find((route) => route.id === b.id)!;
    expect(paused).toMatchObject({ status: "PAUSED", pauseReason: "1 complaint in 1 sent", warmup: { stage: 2 } });
    expect(cards.at(-1)).toMatchObject({ kind: "ROUTE_PAUSED", severity: "ATTENTION", dedupeKey: `mail-copilot:route-paused:${b.id}` });
    expect(egress(sent[1]!.raw)).toBe(a.id.slice(7));
    expect((await service.campaign(owner, campaign.id)).status).toBe("SENDING");
    await service.updateEgressRoute(owner, a.id, { status: "PAUSED" }, "test");
    await tick(1);
    expect(await service.campaign(owner, campaign.id)).toMatchObject({ status: "PAUSED", pauseReason: expect.stringMatching(/every campaign IP route is paused/) });
    expect(sent).toHaveLength(2);
    await service.updateEgressRoute(owner, b.id, { status: "ACTIVE" }, "test");
    expect(resolved).toContain(`mail-copilot:route-paused:${b.id}`);
    await service.resume(owner, campaign.id, "test");
    await tick(1);
    expect(egress(sent[2]!.raw)).toBe(b.id.slice(7));
    expect((await service.egressRoutes(owner)).find((route) => route.id === b.id)!.status).toBe("ACTIVE");
  });

  it("pauses on the hard bounce past maxHardBounces that Postfix's DSNs bring back", async () => {
    const { service, owner, campaign, sent, cards, tick } = await fixture();
    await service.updateCampaign(owner, campaign.id, { pacing: { perMinute: 2, perDay: 300, maxHardBounces: 1 } });
    await service.submit(owner, campaign.id);
    await service.decide(owner, campaign.id, "approve", { who: "user:o", via: "RAIL", decisionId: null, fingerprint: (await service.campaign(owner, campaign.id)).fingerprint! });
    await tick(0);
    expect(sent).toHaveLength(2);
    // The layout of a real public-host Postfix DSN (stable 2/11): multipart/report with the original headers as text/rfc822-headers.
    const dsn = (to: string, messageId: string) => Buffer.from(`From: MAILER-DAEMON@plesk-host.local (Mail Delivery System)\r\nTo: offers@brand.example\r\n`
      + `Subject: Undelivered Mail Returned to Sender\r\nContent-Type: multipart/report; report-type=delivery-status;\r\n\tboundary="Q.1/plesk-host.local"\r\n\r\n`
      + `--Q.1/plesk-host.local\r\nContent-Type: text/plain; charset=us-ascii\r\n\r\nI'm sorry to have to inform you that your message could not be delivered.\r\n\r\n`
      + `--Q.1/plesk-host.local\r\nContent-Type: message/delivery-status\r\n\r\nReporting-MTA: dns; plesk-host.local\r\n\r\nFinal-Recipient: rfc822; ${to}\r\nAction: failed\r\nStatus: 5.1.1\r\n\r\n`
      + `--Q.1/plesk-host.local\r\nContent-Type: text/rfc822-headers\r\n\r\nFrom: oll4 <offers@brand.example>\r\nTo: ${to}\r\nMessage-ID: ${messageId}\r\n\r\n--Q.1/plesk-host.local--\r\n`);
    const sends = (await service.results(owner, campaign.id)).recent.filter((send) => send.status === "SENT");
    expect(await service.signals(owner, sends.map((send) => dsn(send.address, send.messageId!)), "public-host space_owner@example.invalid")).toEqual({ read: 2, ours: 2, applied: 2 });
    await tick(1);
    expect(await service.campaign(owner, campaign.id)).toMatchObject({ status: "PAUSED" });
    expect(cards.at(-1)).toMatchObject({ kind: "CAMPAIGN_PAUSED", severity: "ATTENTION" });
    expect(sent).toHaveLength(2);
  });

  // A set maxHardBounces replaces the 2 % rate (1/12: 3 dead addresses in 30 under a cap of 12 re-paused every resume).
  it.each([[1, 35, undefined, false], [3, 40, undefined, true], [3, 30, 12, false], [13, 30, 12, true]])("%i hard bounces in %i sent with maxHardBounces %s pause: %s (one bounce alone never re-pauses a resume)", async (hard, total, maxHardBounces, pauses) => {
    const { service, repository, owner, campaign, sender, tick } = await fixture();
    if (maxHardBounces !== undefined) await service.updateCampaign(owner, campaign.id, { pacing: { perMinute: 2, perDay: 300, maxHardBounces } });
    await service.submit(owner, campaign.id);
    await service.decide(owner, campaign.id, "approve", { who: "user:o", via: "RAIL", decisionId: null, fingerprint: (await service.campaign(owner, campaign.id)).fingerprint! });
    const sends = await repository.listSends(owner, campaign.id, { limit: 10 });
    for (const send of sends) await repository.updateSend(owner, campaign.id, send.contactId, { status: "SENT", sentAt: "2026-10-27T07:00:00.000Z" });
    const extra = await repository.upsertContacts(owner, Array.from({ length: total - sends.length }, (_, index) => ({ address: `x${index}@shop.gr`, name: "", attributes: {} })));
    await repository.freezeAudience(owner, campaign.id, [...sends.map((send) => ({ contactId: send.contactId, address: send.address })), ...extra.map((row) => ({ contactId: row.id, address: row.address }))]);
    for (const row of extra) { await repository.takeNextSend(owner, campaign.id); await repository.updateSend(owner, campaign.id, row.id, { status: "SENT", sentAt: "2026-10-27T07:00:00.000Z" }); }
    for (const row of extra.slice(0, hard)) await repository.updateSend(owner, campaign.id, row.id, { bounce: { at: "2026-10-27T07:30:00.000Z", kind: "HARD", code: "5.1.1" } });
    expect((await repository.campaignStats(owner, campaign.id)).byStatus.SENT).toBe(total);
    await repository.updateSender(owner, sender.id, { warmup: { stage: 2, since: "2026-10-27T00:00:00.000Z" } });
    await tick(0);
    expect((await service.campaign(owner, campaign.id)).status === "PAUSED").toBe(pauses);
    expect((await service.senders(owner))[0]!.warmup.stage).toBe(pauses ? 1 : 2);
  });

  it("pauses on hard bounces with a card and a lower warm-up stage, and an approval that never started goes stale", async () => {
    const { service, repository, owner, campaign, sender, cards, setClock, tick } = await fixture();
    await service.submit(owner, campaign.id);
    await service.decide(owner, campaign.id, "approve", { who: "user:o", via: "RAIL", decisionId: null, fingerprint: (await service.campaign(owner, campaign.id)).fingerprint! });
    // 34 sent with 2 hard bounces is over 2 %.
    const sends = await repository.listSends(owner, campaign.id, { limit: 10 });
    for (const send of sends) await repository.updateSend(owner, campaign.id, send.contactId, { status: "SENT", sentAt: "2026-10-27T07:00:00.000Z" });
    await repository.updateSend(owner, campaign.id, sends[0]!.contactId, { bounce: { at: "2026-10-27T07:30:00.000Z", kind: "HARD", code: "5.1.1" } });
    const statsBefore = await repository.campaignStats(owner, campaign.id);
    expect(statsBefore.byStatus.SENT).toBe(4);
    await repository.updateSender(owner, sender.id, { warmup: { stage: 2, since: "2026-10-27T00:00:00.000Z" } });
    // Below 30 sent nothing pauses; pretend 30 more went out through a bigger list.
    const many = Array.from({ length: 30 }, (_, index) => ({ address: `x${index}@shop.gr` }));
    const extra = await repository.upsertContacts(owner, many.map((row) => ({ ...row, name: "", attributes: {} })));
    await repository.freezeAudience(owner, campaign.id, [...sends.map((send) => ({ contactId: send.contactId, address: send.address })), ...extra.map((row) => ({ contactId: row.id, address: row.address }))]);
    for (const row of extra) { await repository.takeNextSend(owner, campaign.id); await repository.updateSend(owner, campaign.id, row.id, { status: "SENT", sentAt: "2026-10-27T07:00:00.000Z" }); }
    await repository.updateSend(owner, campaign.id, extra[0]!.id, { bounce: { at: "2026-10-27T07:30:00.000Z", kind: "HARD", code: "5.1.1" } });
    await tick(0);
    expect((await service.campaign(owner, campaign.id))).toMatchObject({ status: "PAUSED" });
    expect(cards.at(-1)).toMatchObject({ kind: "CAMPAIGN_PAUSED", severity: "ATTENTION" });
    expect((await service.senders(owner))[0]!.warmup.stage).toBe(1);
    // Goal e803a663 (4/12): a resume the same bounces would re-pause at once is refused, so no resume loop drains the warm-up stage.
    await expect(service.resume(owner, campaign.id, "Nous")).rejects.toThrow(/would pause again at once \(2 hard bounces/);
    await tick(1);
    expect((await service.campaign(owner, campaign.id)).status).toBe("PAUSED");
    expect((await service.senders(owner))[0]!.warmup.stage).toBe(1);
    // A fresh approval that never sends within 7 days goes back to review.
    const idle = await service.createCampaign(owner, mailCampaignCreateSchema.parse({ name: "Idle", templateId: campaign.templateId, senderId: campaign.senderId, listIds: campaign.listIds,
      schedule: { days: [6] } }), "test", null);
    await service.submit(owner, idle.id);
    await service.decide(owner, idle.id, "approve", { who: "user:o", via: "RAIL", decisionId: null, fingerprint: (await service.campaign(owner, idle.id)).fingerprint! });
    setClock("2026-11-05T08:00:00Z");
    await tick(0);
    expect((await service.campaign(owner, idle.id))).toMatchObject({ status: "IN_REVIEW", approval: null });
    expect((await service.events(owner, { campaignId: idle.id, limit: 5 })).map((event) => event.type)).toContain("BACK_TO_REVIEW");
  });

  it("an unsubscribe token suppresses the address everywhere; a forged one does nothing", async () => {
    const { service, owner, campaign } = await fixture();
    const alice = (await service.contact(owner, "alice@shop.gr")).contact;
    expect(await service.unsubscribe([unsubscribeToken(key, campaign.id, alice.id), "forged.token.value", unsubscribeToken(Buffer.alloc(32, 1), campaign.id, alice.id)], "oll4.com/u"))
      .toEqual({ unsubscribed: 1, ignored: 2, invalid: 2 });
    expect(await service.contact(owner, "alice@shop.gr")).toMatchObject({ suppressed: true, contact: { health: "UNSUBSCRIBED" } });
  });

  it("a deleted campaign's delivered unsubscribe link still suppresses the address (REV1130-001)", async () => {
    const { service, owner, campaign } = await fixture();
    const bob = (await service.contact(owner, "bob@shop.gr")).contact;
    await service.remove(owner, campaign.id, "test");
    expect(await service.unsubscribe([unsubscribeToken(key, campaign.id, bob.id)], "oll4.com/u")).toEqual({ unsubscribed: 1, ignored: 0, invalid: 0 });
    expect(await service.contact(owner, "bob@shop.gr")).toMatchObject({ suppressed: true, contact: { health: "UNSUBSCRIBED" } });
    expect((await service.events(owner, {})).find((event) => event.type === "SUPPRESSION")).toMatchObject({ campaignId: null });
  });
});
