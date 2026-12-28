// Mail Campaigns address health (plan clipboard:IJ2ovfLg1Lbw step 7): bounces, complaints and replies parsed from raw mail (only ones
// naming our Message-IDs, or a DSN by its failed recipient), their effect on the send, the contact's health and the suppressions, and the periodic DNS look.
import { describe, expect, it } from "vitest";
import { mailCampaignCreateSchema, mailSenderCreateSchema, mailTemplateCreateSchema } from "@space/contracts";
import { InMemoryMailCampaignsRepository } from "@space/db";
import { checkContactHealth, createDomainCheck } from "../src/mail-campaigns/health.js";
import { createMailCampaignsService } from "../src/mail-campaigns/service.js";
import { parseCampaignSignal } from "../src/mail-campaigns/signals.js";
import { createMailTransports, mailReturnPath, type MailTransports } from "../src/mail-campaigns/transports.js";
import type { TextClassify } from "../src/text-classifier.js";
import { parseMailVm, mailVmMaildirs, type MailVmRead } from "../src/mail-campaigns/vm_lab_f-signals.js";
import { passingDns, stubMailSite } from "./fixtures/mail-campaigns-dns.js";

stubMailSite();

const ours = "<mc.abcdefgh.ijklmnop.qrstuvwx@brand.example>";
const dsn = (status: string) => `From: Mail Delivery System <MAILER-DAEMON@mx.shop.gr>\r\nTo: offers@brand.example\r\nSubject: Undelivered Mail\r\nContent-Type: multipart/report; report-type=delivery-status; boundary="b"\r\n\r\n`
  + `This is a MIME report.\r\n--b\r\nContent-Type: text/plain\r\n\r\nSorry.\r\n--b\r\nContent-Type: message/delivery-status\r\n\r\nFinal-Recipient: rfc822; bob@shop.gr\r\nAction: failed\r\nStatus: ${status}\r\n`
  + `--b\r\nContent-Type: text/rfc822-headers\r\n\r\nMessage-ID: ${ours}\r\nSubject: Offer\r\n--b--\r\n`;
// Gmail's own DSN (stable 6/11, info@eco-led.gr): no Message-ID of ours, only the recipient; a delay first, then (maybe) the final failure.
const gmailDsn = (to: string, action: string, status: string) => `From: Mail Delivery Subsystem <mailer-daemon@googlemail.com>\r\nTo: info@example.invalid\r\nSubject: Delivery Status Notification (Delay)\r\n`
  + `Content-Type: multipart/report; boundary="g"; report-type=delivery-status\r\n\r\n--g\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\nDelivery incomplete\r\n`
  + `--g\r\nContent-Type: message/delivery-status\r\n\r\nReporting-MTA: dns; googlemail.com\r\nArrival-Date: Thu, 05 Nov 2026 01:02:03 -0800\r\n\r\n`
  + `Final-Recipient: rfc822; ${to}\r\nAction: ${action}\r\nStatus: ${status}\r\nDiagnostic-Code: smtp; 421 4.4.0 try again later\r\n\r\n--g--\r\n`;
const reply = (first: string) => `From: Bob <bob@shop.gr>\r\nTo: offers@brand.example\r\nSubject: Re: Offer\r\nIn-Reply-To: ${ours}\r\nContent-Type: multipart/alternative; boundary="r"\r\n\r\n`
  + `This is a multi-part message in MIME format.\r\n--r\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(`${first}\r\n\r\n> old offer text\r\n`).toString("base64")}\r\n--r\r\nContent-Type: text/html\r\n\r\n<p>${first}</p>\r\n--r--\r\n`;

describe("signals from our mail", () => {
  it("reads hard and soft bounces, complaints, opt-out replies (Greek too) and replies, and ignores mail that is not ours", () => {
    expect(parseCampaignSignal(dsn("5.1.1"))).toEqual({ kind: "HARD_BOUNCE", messageIds: [ours], recipient: "bob@shop.gr", status: "5.1.1", noticeId: expect.stringMatching(/^sha256:/) });
    // Action: failed is final even with a 4.x.x status (a delay that gave up): hard.
    expect(parseCampaignSignal(dsn("4.2.2"))).toMatchObject({ kind: "HARD_BOUNCE", status: "4.2.2" });
    expect(parseCampaignSignal(`From: fbl@isp.example\r\nContent-Type: multipart/report; report-type=feedback-report; boundary="f"\r\n\r\n--f\r\nContent-Type: message/feedback-report\r\n\r\nFeedback-Type: abuse\r\n--f\r\nContent-Type: message/rfc822\r\n\r\nMessage-ID: ${ours}\r\n--f--\r\n`))
      .toMatchObject({ kind: "COMPLAINT", messageIds: [ours] });
    // Φ3 (8): the parser never decides an opt-out from words; a reply carries its own first lines (not the quoted text) for the classifier.
    expect(parseCampaignSignal(reply("Όχι ευχαριστώ"))).toEqual({ kind: "REPLY", messageIds: [ours], from: "bob@shop.gr", text: "Όχι ευχαριστώ" });
    expect(parseCampaignSignal(reply("Unsubscribe."))).toMatchObject({ kind: "REPLY", text: "Unsubscribe." });
    expect(parseCampaignSignal(reply("Ναι, στείλτε μου τιμή για 20 τεμάχια"))).toMatchObject({ kind: "REPLY" });
    expect(parseCampaignSignal("From: someone@x.example\r\nSubject: hello\r\n\r\nNo\r\n")).toBeNull();
    expect(parseCampaignSignal("From: Dan <Dan@Shop.gr>\r\nSubject: unsubscribe\r\n\r\n")).toEqual({ kind: "UNSUBSCRIBE", messageIds: [], from: "dan@shop.gr" });
  });
  it("reads a DSN without our Message-ID by its failed recipient: a delay is soft, a 5.x.x or a final failure is hard", () => {
    expect(parseCampaignSignal(gmailDsn("Info@Eco-Led.gr", "delayed", "4.4.0"))).toEqual({ kind: "SOFT_BOUNCE", messageIds: [], recipient: "info@eco-led.gr", status: "4.4.0", noticeId: expect.stringMatching(/^sha256:/) });
    expect(parseCampaignSignal(`Message-ID: <d1@mx.google.com>\r\n${gmailDsn("info@eco-led.gr", "delayed", "4.4.0")}`)).toMatchObject({ noticeId: "<d1@mx.google.com>" });
    expect(parseCampaignSignal(gmailDsn("info@eco-led.gr", "failed", "4.4.0"))).toMatchObject({ kind: "HARD_BOUNCE", recipient: "info@eco-led.gr", status: "4.4.0" });
    expect(parseCampaignSignal(gmailDsn("nobody@shop.gr", "failed", "5.1.1"))).toMatchObject({ kind: "HARD_BOUNCE", status: "5.1.1" });
    expect(parseCampaignSignal(gmailDsn("bob@shop.gr", "delivered", "2.0.0"))).toBeNull();
    expect(parseCampaignSignal("Return-Path: <>\r\nFrom: MAILER-DAEMON@mx.example\r\nX-Failed-Recipients: gone@shop.gr\r\nSubject: Mail delivery failed\r\n\r\n550 5.1.1 User unknown\r\n"))
      .toMatchObject({ kind: "HARD_BOUNCE", messageIds: [], recipient: "gone@shop.gr", status: "5.1.1" });
    // Φ3 (5): a DSN by its structure, never by a mailer-daemon/postmaster address; a null sender needs failed recipients (RFC 3834 auto-replies use it too).
    expect(parseCampaignSignal("Return-Path: <x@mx.example>\r\nFrom: MAILER-DAEMON@mx.example\r\nX-Failed-Recipients: gone@shop.gr\r\nSubject: Mail delivery failed\r\n\r\n550 5.1.1 User unknown\r\n")).toBeNull();
    expect(parseCampaignSignal(`Return-Path: <>\r\nFrom: Bob <bob@shop.gr>\r\nAuto-Submitted: auto-replied\r\nIn-Reply-To: ${ours}\r\nSubject: Out of office\r\n\r\nBack on Monday.\r\n`))
      .toMatchObject({ kind: "REPLY", messageIds: [ours] });
    expect(parseCampaignSignal(gmailDsn("info@eco-led.gr", "failed", "5.1.1").replace("mailer-daemon@googlemail.com", "notices@relay.example"))).toMatchObject({ kind: "HARD_BOUNCE", recipient: "info@eco-led.gr" });
    expect(parseCampaignSignal("From: mailer-daemon@googlemail.com\r\nSubject: Your message was not delivered\r\n\r\nSomething happened\r\n")).toBeNull();
  });
});

describe("periodic health", () => {
  const dns = { txt: async () => [], mx: async (name: string) => (name === "shop.gr" || name === "gmial.com" || name === "mailinator.com" ? ["mx." + name] : name === "nullmx.example" ? ["."] : []),
    a: async (name: string) => name === "aonly.example" ? ["192.0.2.1"] : [], ptr: async () => [] };
  const receives = createDomainCheck(dns);
  const look = (address: string, extra: Partial<{ health: "BOUNCED" | "UNKNOWN"; softBounces: number }> = {}) =>
    checkContactHealth({ address, domain: address.split("@")[1]!, health: extra.health ?? "UNKNOWN", softBounces: extra.softBounces ?? 0, lastEngagedAt: null }, receives);
  it("marks what cannot receive INVALID and what is doubtful RISKY with the reason; what our mail proved stays", async () => {
    expect(await look("alice@shop.gr")).toMatchObject({ health: "VALID" });
    expect(await look("x@aonly.example")).toMatchObject({ health: "VALID" });
    expect(await look("x@nomail.example")).toMatchObject({ health: "INVALID", reasons: ["nomail.example takes no mail (no MX or A record)"] });
    expect(await look("x@nullmx.example")).toMatchObject({ health: "INVALID" });
    expect(await look("noreply@shop.gr")).toMatchObject({ health: "INVALID" });
    expect(await look("info@shop.gr")).toMatchObject({ health: "RISKY", reasons: ["a shared role mailbox (fine for B2B, not for consent lists)"] });
    expect(await look("bob@gmial.com")).toMatchObject({ health: "RISKY", reasons: ["did you mean @gmail.com?"] });
    expect(await look("bob@mailinator.com")).toMatchObject({ health: "RISKY" });
    expect(await look("bob@shop.gr", { softBounces: 1 })).toMatchObject({ health: "RISKY", reasons: ["one delivery delay on our mail"] });
    expect(await look("bob@shop.gr", { softBounces: 2 })).toMatchObject({ health: "INVALID" });
    expect(await look("bob@shop.gr", { health: "BOUNCED" })).toMatchObject({ health: "BOUNCED" });
  });
});

describe("signals applied to a sent campaign", () => {
  /** A sent campaign to alice, bob and carol (bob also on "Other"), with the classifier and cards given. */
  async function sentCampaign(classify?: TextClassify, notify?: { raise(input: unknown): Promise<unknown>; resolve(): Promise<unknown> }) {
    const transports = { for: () => ({ check: async () => "ok", send: async () => ({ providerId: "p" }) }) } as unknown as MailTransports;
    const clock = Date.parse("2026-10-27T08:00:00Z");
    const service = createMailCampaignsService({ repository: new InMemoryMailCampaignsRepository(() => new Date(clock).toISOString()), transports, now: () => new Date(clock).toISOString(),
      classify, campaigns: { unsubscribeKey: Buffer.alloc(32), unsubscribeBase: null, dns: passingDns, ownMailboxes: async () => [], notify: notify as never } });
    const owner = "user:o";
    const sender = await service.createSender(owner, mailSenderCreateSchema.parse({ address: "offers@brand.example", displayName: "oll4", footerAddress: "brand.example",
      config: { route: "SMTP", host: "smtp.brand.example", port: 465, username: "offers@brand.example", vaultKeyId: "vault_key:abcdef12" }, caps: { perMinute: 5, perDay: 500 } }), "t");
    await service.checkSender(owner, sender.id);
    const { template } = await service.createTemplate(owner, mailTemplateCreateSchema.parse({ name: "T", language: "en", subject: "Offer", preheader: "p", html: `<p>${"text ".repeat(60)}</p>`, text: "text ".repeat(60) }), { by: "OPERATOR" }, null);
    const list = await service.createList(owner, { name: "L", description: "", source: "MANUAL", consentBasis: "CONSENT" });
    const other = await service.createList(owner, { name: "Other", description: "", source: "MANUAL", consentBasis: "CONSENT" });
    await service.importContacts(owner, list.id, { text: "alice@shop.gr bob@shop.gr carol@shop.gr" }, "t");
    await service.importContacts(owner, other.id, { text: "bob@shop.gr" }, "t");
    const campaign = await service.createCampaign(owner, mailCampaignCreateSchema.parse({ name: "C", templateId: template.id, senderId: sender.id, listIds: [list.id], pacing: { perMinute: 5, perDay: 300 } }), "t", null);
    await service.submit(owner, campaign.id);
    await service.decide(owner, campaign.id, "approve", { who: owner, via: "RAIL", decisionId: null, fingerprint: (await service.campaign(owner, campaign.id)).fingerprint! });
    await service.tick();
    const sends = (await service.results(owner, campaign.id)).recent;
    const idOf = (address: string) => sends.find((send) => send.address === address)!.messageId!;
    const swap = (raw: string, address: string) => raw.split(ours).join(idOf(address));
    return { service, owner, campaign, list, other, swap };
  }
  it("bounces suppress and mark BOUNCED, an opt-out reply suppresses, a reply marks engagement, all lists see it", async () => {
    const asked: string[] = [];
    // The classifier's answer by the reply's text (Φ3 (8)): the service decides from the kind, never from the words.
    const classify = (async ({ kinds, text }: { kinds: readonly string[]; text: string }) => {
      if (kinds[0] === "BAIT") return null; // the lint's wording check on submit
      asked.push(text);
      return { kind: kinds[text === "Όχι" ? 0 : 1]!, confidence: 0.95 };
    }) as TextClassify;
    const { service, owner, campaign, other, swap } = await sentCampaign(classify);
    expect(await service.signals(owner, [Buffer.from(swap(dsn("5.1.1"), "bob@shop.gr")), Buffer.from(swap(reply("Όχι"), "alice@shop.gr")), Buffer.from(swap(reply("Ναι, ενδιαφέρομαι"), "carol@shop.gr")),
      Buffer.from("From: x@y.example\r\n\r\nhello\r\n")], "test")).toEqual({ read: 4, ours: 3, applied: 3 });
    expect(await service.contact(owner, "bob@shop.gr")).toMatchObject({ suppressed: true, contact: { health: "BOUNCED" } });
    expect(await service.contact(owner, "alice@shop.gr")).toMatchObject({ suppressed: true, contact: { health: "UNSUBSCRIBED" } });
    expect(asked).toEqual(["Όχι", "Ναι, ενδιαφέρομαι"]);
    expect(await service.contact(owner, "carol@shop.gr")).toMatchObject({ suppressed: false, contact: { health: "VALID" } });
    expect((await service.list(owner, other.id)).health).toMatchObject({ members: 1, byHealth: { BOUNCED: 1 }, sendable: 0 });
    expect((await service.results(owner, campaign.id)).stats).toMatchObject({ bounced: { hard: 1, soft: 0 }, unsubscribed: 1, replied: 2 });

    // Bounces naming none of our sends (mail sent outside a campaign) apply by recipient, to known contacts only, once.
    const third = await service.createList(owner, { name: "Third", description: "", source: "MANUAL", consentBasis: "CONSENT" });
    await service.importContacts(owner, third.id, { text: "dave@shop.gr erin@shop.gr fay@shop.gr" }, "t");
    const outside = [gmailDsn("dave@shop.gr", "failed", "5.1.1"), gmailDsn("erin@shop.gr", "delayed", "4.4.0"), gmailDsn("fay@shop.gr", "failed", "5.7.7"),
      gmailDsn("stranger@else.example", "failed", "5.1.1")].map((raw) => Buffer.from(raw));
    expect(await service.signals(owner, outside, "mailbox info@example.invalid")).toEqual({ read: 4, ours: 4, applied: 3 });
    expect(await service.signals(owner, outside, "mailbox info@example.invalid")).toMatchObject({ applied: 0 });
    expect(await service.contact(owner, "dave@shop.gr")).toMatchObject({ suppressed: true, contact: { health: "BOUNCED" } });
    expect(await service.contact(owner, "erin@shop.gr")).toMatchObject({ suppressed: false, contact: { health: "RISKY", healthReasons: ["delivery delayed 4.4.0"] } });
    expect(await service.contact(owner, "fay@shop.gr")).toMatchObject({ suppressed: false, contact: { health: "RISKY", healthReasons: ["rejected by policy 5.7.7"] } });
    await expect(service.contact(owner, "stranger@else.example")).rejects.toThrow(/not found/);
  });

  it("asks once, as data, whether a reply to our mail asks to stop; an unsure or missing answer suppresses nothing and raises a card (Φ3 (8), plan 3.2)", async () => {
    const asked: string[] = [];
    const answers: Record<string, { kind: string; confidence: number } | null> = { "Ίσως αργότερα": { kind: "OPT_OUT", confidence: 0.6 }, "Τι εννοείτε;": null };
    const classify = (async ({ kinds, text }: { kinds: readonly string[]; text: string }) => { if (kinds[0] === "BAIT") return null; asked.push(text); return answers[text] ?? null; }) as TextClassify;
    const raised: Array<{ kind: string; dedupeKey: string; payload: Record<string, unknown> }> = [];
    const notify = { raise: async (input: unknown) => { raised.push(input as never); return null; }, resolve: async () => null };
    const { service, owner, swap } = await sentCampaign(classify, notify);
    const notOurs = reply("Όχι").split(ours).join("<other@mail.example>");
    expect(await service.signals(owner, [Buffer.from(swap(reply("Ίσως αργότερα"), "alice@shop.gr")), Buffer.from(swap(reply("Τι εννοείτε;"), "bob@shop.gr")), Buffer.from(notOurs)], "test"))
      .toEqual({ read: 3, ours: 3, applied: 2 });
    // Only replies to our sends reach the classifier.
    expect(asked).toEqual(["Ίσως αργότερα", "Τι εννοείτε;"]);
    expect(await service.contact(owner, "alice@shop.gr")).toMatchObject({ suppressed: false, contact: { health: "VALID" } });
    expect(await service.contact(owner, "bob@shop.gr")).toMatchObject({ suppressed: false, contact: { health: "VALID" } });
    const cards = raised.filter((card) => card.kind === "CAMPAIGN_REPLY_UNSURE");
    expect(cards.map((card) => card.payload.address)).toEqual(["alice@shop.gr", "bob@shop.gr"]);
    expect(new Set(cards.map((card) => card.dedupeKey)).size).toBe(2);
  });

  it("matches a bounce and a reply to the Message-ID Gmail sent instead of ours, and a forward target's DSN to the address we mailed (info@example.invalid 12/11)", async () => {
    // A fake Gmail API that, like Gmail, sends every message under a Message-ID of its own.
    const gmailIds: string[] = [];
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    const fetchImpl = (async (url: string) => {
      const path = new URL(url).pathname;
      if (path.endsWith("/settings/sendAs")) return json({ sendAs: [{ sendAsEmail: "info@example.invalid", isPrimary: true }] });
      if (path.endsWith("/messages/send")) return json({ id: `g${gmailIds.push(`<CA+g${gmailIds.length}@mail.gmail.com>`) - 1}`, threadId: "t" });
      const sent = /\/messages\/g(\d+)$/.exec(path);
      return sent ? json({ id: `g${sent[1]}`, payload: { headers: [{ name: "Message-Id", value: gmailIds[Number(sent[1])] }] } }) : new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;
    const transports = createMailTransports({ google: () => ({ googleConfigured: true, googleAccessToken: async () => "tok" }) as never, keptKey: async () => null, heloName: "h", fetchImpl });
    const now = () => "2026-11-12T08:00:00.000Z";
    const gmailDns = { ...passingDns, mx: async () => ["aspmx.l.google.com"], txt: async (name: string) => ({ "example.invalid": ["v=spf1 include:_spf.google.com ~all"],
      "google._domainkey.example.invalid": ["v=DKIM1; k=rsa; p=MIIBIjAN"], "_dmarc.example.invalid": ["v=DMARC1; p=quarantine; rua=mailto:dmarc@example.invalid"] } as Record<string, string[]>)[name] ?? [] };
    const service = createMailCampaignsService({ repository: new InMemoryMailCampaignsRepository(now), transports, now,
      campaigns: { unsubscribeKey: Buffer.alloc(32), unsubscribeBase: null, dns: gmailDns, ownMailboxes: async () => [] } });
    const owner = "user:o";
    const sender = await service.createSender(owner, mailSenderCreateSchema.parse({ address: "info@example.invalid", displayName: "example.invalid", footerAddress: "example.invalid",
      config: { route: "GMAIL_CONNECTOR", account: "info@example.invalid" }, caps: { perMinute: 5, perDay: 500 } }), "t");
    await service.checkSender(owner, sender.id);
    const { template } = await service.createTemplate(owner, mailTemplateCreateSchema.parse({ name: "T", language: "en", subject: "Stock lot", preheader: "p", html: `<p>${"text ".repeat(60)}</p>`, text: "text ".repeat(60) }), { by: "OPERATOR" }, null);
    const list = await service.createList(owner, { name: "Buyers", description: "", source: "MANUAL", consentBasis: "CUSTOMER" });
    await service.importContacts(owner, list.id, { text: "alice@shop.gr bob@shop.gr carol@shop.gr" }, "t");
    const campaign = await service.createCampaign(owner, mailCampaignCreateSchema.parse({ name: "EN lot", templateId: template.id, senderId: sender.id, listIds: [list.id], pacing: { perMinute: 5, perDay: 300 } }), "t", null);
    await service.submit(owner, campaign.id);
    await service.decide(owner, campaign.id, "approve", { who: owner, via: "RAIL", decisionId: null, fingerprint: (await service.campaign(owner, campaign.id)).fingerprint! });
    await service.tick();
    const sends = (await service.results(owner, campaign.id)).recent;
    expect(sends.map((send) => send.messageId).sort()).toEqual([...gmailIds].sort());
    const idOf = (address: string) => sends.find((send) => send.address === address)!.messageId!;
    // Outlook's DSN for a mailbox the address forwards to: Final-Recipient is the full forward target, the returned original carries Gmail's id.
    const outlook = (to: string, messageId: string) => `From: postmaster@outlook.com\r\nTo: info@example.invalid\r\nSubject: Undeliverable: Stock lot\r\n`
      + `Content-Type: multipart/report; report-type=delivery-status; boundary="o"\r\n\r\n--o\r\nContent-Type: text/plain\r\n\r\nDelivery has failed.\r\n`
      + `--o\r\nContent-Type: message/delivery-status\r\n\r\nReporting-MTA: dns;outlook.com\r\n\r\nFinal-Recipient: rfc822;bounced@example.invalid\r\nAction: failed\r\nStatus: 5.2.2\r\n\r\n`
      + `--o\r\nContent-Type: message/rfc822\r\n\r\nFrom: example.invalid <info@example.invalid>\r\nTo: ${to}\r\nMessage-ID: ${messageId}\r\nSubject: Stock lot\r\n\r\nHi\r\n--o--\r\n`;
    const answer = `From: Carol <carol@shop.gr>\r\nTo: info@example.invalid\r\nSubject: Re: Stock lot\r\nIn-Reply-To: ${idOf("carol@shop.gr")}\r\nReferences: ${idOf("carol@shop.gr")}\r\n\r\nThanks, this is not for us.\r\n`;
    expect(await service.signals(owner, [outlook("bob@shop.gr", idOf("bob@shop.gr")), answer].map((raw) => Buffer.from(raw)), "mailbox info@example.invalid")).toMatchObject({ applied: 2 });
    expect(await service.contact(owner, "bob@shop.gr")).toMatchObject({ suppressed: true, contact: { health: "BOUNCED" } });
    expect((await service.results(owner, campaign.id)).stats).toMatchObject({ bounced: { hard: 1, soft: 0 }, replied: 1 });
    // A send logged before the fix (our id kept, Gmail's quoted): the forward target's DSN still reaches the address we mailed.
    expect(await service.signals(owner, [Buffer.from(outlook("alice@shop.gr", "<CA+before@mail.gmail.com>"))], "mailbox info@example.invalid")).toMatchObject({ applied: 1 });
    expect(await service.contact(owner, "alice@shop.gr")).toMatchObject({ suppressed: true, contact: { health: "BOUNCED" } });
    expect(await service.contact(owner, "bounced@example.invalid").catch(() => null)).toBeNull();
  });

  it("counts a delay once by the notice's own id, also after a restart, and a second distinct delay makes the contact INVALID", async () => {
    const repository = new InMemoryMailCampaignsRepository();
    const start = () => createMailCampaignsService({ repository, campaigns: { unsubscribeKey: Buffer.alloc(32), unsubscribeBase: null } });
    const owner = "user:o";
    const list = await start().createList(owner, { name: "Lots", description: "", source: "MANUAL", consentBasis: "CONSENT" });
    await start().importContacts(owner, list.id, { text: "info@eco-led.gr" }, "t");
    const notice = (id: string) => Buffer.from(`Message-ID: <${id}@mx.google.com>\r\n${gmailDsn("info@eco-led.gr", "delayed", "4.4.0")}`);
    expect(await start().signals(owner, [notice("d1")], "mailbox info@example.invalid")).toMatchObject({ applied: 1 });
    // A restart: a new service reads the whole mailbox again (the same notice), and nothing is counted twice.
    expect(await start().signals(owner, [notice("d1")], "mailbox info@example.invalid")).toMatchObject({ applied: 0 });
    expect(await start().contact(owner, "info@eco-led.gr")).toMatchObject({ contact: { health: "RISKY", softBounces: 1 } });
    expect(await start().signals(owner, [notice("d1"), notice("d2")], "mailbox info@example.invalid")).toMatchObject({ applied: 1 });
    expect(await start().contact(owner, "info@eco-led.gr")).toMatchObject({ contact: { health: "INVALID", softBounces: 2, healthReasons: ["2 delivery delays, last 4.4.0"] } });
  });
});

describe("mailbox correspondents", () => {
  it("go only into a CONTACT list, without our own addresses", async () => {
    const service = createMailCampaignsService({ repository: new InMemoryMailCampaignsRepository(), campaigns: { unsubscribeKey: Buffer.alloc(32), unsubscribeBase: null },
      mailboxCorrespondents: async () => [{ name: "Bob", address: "bob@shop.gr" }, { name: "Me", address: "info@example.invalid" }, { name: "", address: "not-mail" }] });
    const owner = "user:o";
    const contacts = await service.createList(owner, { name: "Correspondents", description: "", source: "MAILBOX", consentBasis: "CONTACT" });
    const consent = await service.createList(owner, { name: "Subscribers", description: "", source: "MANUAL", consentBasis: "CONSENT" });
    await expect(service.importMailbox(owner, consent.id, { account: "info@example.invalid", days: 30 }, "t")).rejects.toThrow(/only into a CONTACT list/);
    expect(await service.importMailbox(owner, contacts.id, { account: "info@example.invalid", days: 30 }, "t")).toMatchObject({ added: 1, invalid: 1 });
    expect((await service.contacts(owner, { listId: contacts.id, limit: 10 })).map((row) => row.address)).toEqual(["bob@shop.gr"]);
  });
});

describe("the health job's mailbox pass", () => {
  const owner = "user:o";
  async function serviceReading(gmail: object) {
    const transports = { for: () => ({ check: async () => "ok", send: async () => ({ providerId: "p" }) }), gmailFor: async () => gmail } as unknown as MailTransports;
    const service = createMailCampaignsService({ repository: new InMemoryMailCampaignsRepository(), transports, campaigns: { unsubscribeKey: Buffer.alloc(32), unsubscribeBase: null, dns: passingDns } });
    await service.createSender(owner, mailSenderCreateSchema.parse({ address: "offers@brand.example", displayName: "oll4", footerAddress: "brand.example",
      config: { route: "SMTP", host: "smtp.brand.example", port: 465, username: "offers@brand.example", vaultKeyId: "vault_key:abcdef12" }, caps: { perMinute: 5, perDay: 500 } }), "t");
    const list = await service.createList(owner, { name: "L", description: "", source: "MANUAL", consentBasis: "CONSENT" });
    await service.importContacts(owner, list.id, { text: "old@shop.gr" }, "t");
    return service;
  }
  it("reads a week of bounce notices on its first pass (13/12: the whole history at every start), then only the 3-day window; notices by message list, no thread read", async () => {
    const queries: string[] = [];
    const gmail = { listThreads: async ({ q }: { q: string }) => { queries.push(q); return { ids: [], nextPageToken: null }; },
      listMessages: async ({ q }: { q: string }) => { queries.push(q); return { ids: ["m1"], nextPageToken: null }; },
      thread: async () => { throw new Error("no thread read for notices"); }, message: async () => ({ raw: Buffer.from(gmailDsn("old@shop.gr", "failed", "5.1.1")).toString("base64url") }) };
    const service = await serviceReading(gmail);
    await service.healthTick();
    await service.healthTick();
    expect(queries).toEqual(["in:anywhere (from:mailer-daemon OR from:postmaster) newer_than:7d", "newer_than:3d -in:sent -in:drafts", "newer_than:3d -in:sent -in:drafts"]);
    expect(await service.contact(owner, "old@shop.gr")).toMatchObject({ suppressed: true, contact: { health: "BOUNCED" } });
  });
  it("reads an SMTP sender's bounce notices where its Return-Path forwards: the connected Gmail, a week first (13/12: every notice ever at each start hit Gmail's limit), then 3 days (operator 29/11)", async () => {
    const queries: string[] = [];
    // 13/12: a thread read per notice was half the boot-minute calls Gmail refused; notices come from the message list.
    const gmail = { listMessages: async ({ q }: { q: string }) => { queries.push(q); return { ids: ["m1"], nextPageToken: null }; },
      thread: async () => { throw new Error("no thread read for notices"); }, message: async () => ({ raw: Buffer.from(gmailDsn("old@shop.gr", "failed", "5.1.1")).toString("base64url") }) };
    const transports = { for: () => ({}), gmailFor: async () => null, returnPath: mailReturnPath, connectedGmails: async () => [{ address: "me@gmail.com", gmail }] } as unknown as MailTransports;
    const service = createMailCampaignsService({ repository: new InMemoryMailCampaignsRepository(), transports, campaigns: { unsubscribeKey: Buffer.alloc(32), unsubscribeBase: null, dns: passingDns } });
    await service.createSender(owner, mailSenderCreateSchema.parse({ address: "noreply@brand.example", displayName: "oll4", footerAddress: "brand.example",
      config: { route: "SMTP", host: "smtp.brand.example", port: 465, username: "info@brand.example", vaultKeyId: "vault_key:abcdef12" }, caps: { perMinute: 5, perDay: 500 } }), "t");
    const list = await service.createList(owner, { name: "L", description: "", source: "MANUAL", consentBasis: "CONSENT" });
    await service.importContacts(owner, list.id, { text: "old@shop.gr" }, "t");
    await service.healthTick();
    await service.healthTick();
    expect(queries).toEqual(["in:anywhere -in:sent -in:drafts {to:info@brand.example} newer_than:7d", "in:anywhere -in:sent -in:drafts {to:info@brand.example} newer_than:3d"]);
    expect(await service.contact(owner, "old@shop.gr")).toMatchObject({ suppressed: true, contact: { health: "BOUNCED" } });
  });
  it("reads the SMTP senders' notices before the Gmail senders' mailboxes, and a message whose read failed again on the next pass (4/12)", async () => {
    const queries: string[] = [];
    let failing = true;
    const connected = { listMessages: async ({ q }: { q: string }) => { queries.push(`connected ${q}`); return { ids: ["m1"], nextPageToken: null }; },
      message: async () => { if (failing) throw new Error("rateLimitExceeded"); return { raw: Buffer.from(gmailDsn("old@shop.gr", "failed", "5.2.2")).toString("base64url") }; } };
    const own = { listThreads: async ({ q }: { q: string }) => { queries.push(`own ${q}`); return { ids: [], nextPageToken: null }; },
      listMessages: async ({ q }: { q: string }) => { queries.push(`own ${q}`); return { ids: [], nextPageToken: null }; }, thread: async () => null, message: async () => null };
    const transports = { for: () => ({}), gmailFor: async () => own, returnPath: mailReturnPath, connectedGmails: async () => [{ address: "me@gmail.com", gmail: connected }] } as unknown as MailTransports;
    const reading = createMailCampaignsService({ repository: new InMemoryMailCampaignsRepository(), transports, campaigns: { unsubscribeKey: Buffer.alloc(32), unsubscribeBase: null, dns: passingDns } });
    await reading.createSender(owner, mailSenderCreateSchema.parse({ address: "offers@brand.example", displayName: "oll4", footerAddress: "brand.example",
      config: { route: "SMTP", host: "smtp.brand.example", port: 465, username: "offers@brand.example", vaultKeyId: "vault_key:abcdef12" }, caps: { perMinute: 5, perDay: 500 } }), "t");
    const list = await reading.createList(owner, { name: "L", description: "", source: "MANUAL", consentBasis: "CONSENT" });
    await reading.importContacts(owner, list.id, { text: "old@shop.gr" }, "t");
    await reading.healthTick();
    expect(queries[0]).toMatch(/^connected /);
    expect(queries.some((q) => q.startsWith("own "))).toBe(true);
    expect(await reading.contact(owner, "old@shop.gr")).toMatchObject({ suppressed: false });
    failing = false;
    await reading.healthTick();
    expect(await reading.contact(owner, "old@shop.gr")).toMatchObject({ suppressed: true, contact: { health: "BOUNCED" } });
  });
  it("reads public-host's catch-all and SMTP senders' Hestia mailboxes hourly, a week first, applies the one-click tokens once and acks only after (operator 13/12)", async () => {
    let clock = Date.parse("2026-12-13T14:00:00.000Z");
    const reads: Array<{ days: number; maildirs: string[] }> = [];
    const calls: string[] = [];
    const vm_lab_f = { read: async (days: number, maildirs: string[]): Promise<MailVmRead> => { reads.push({ days, maildirs }); calls.push("read");
      return { messages: [Buffer.from(dsn("5.1.1").replace(ours, "<other@x.example>").replace("bob@shop.gr", "old@shop.gr"))], tokens: new Map([["brand.example", ["bad.token.0123456789abcdef"]]]) }; },
    ack: async () => { calls.push("ack"); } };
    const transports = { for: () => ({}), gmailFor: async () => null } as unknown as MailTransports;
    const lines: Array<[unknown, string]> = [];
    const log = { info: (details: unknown, message: string) => { lines.push([details, message]); }, warn: (details: unknown, message: string) => { lines.push([details, message]); } };
    const service = createMailCampaignsService({ repository: new InMemoryMailCampaignsRepository(), transports, vm_lab_f, log, now: () => new Date(clock).toISOString(),
      campaigns: { unsubscribeKey: Buffer.alloc(32), unsubscribeBase: null, dns: passingDns } });
    await service.createSender(owner, mailSenderCreateSchema.parse({ address: "noreply@brand.example", displayName: "oll4", footerAddress: "brand.example",
      config: { route: "SMTP", host: "smtp.brand.example", port: 465, username: "info@brand.example", vaultKeyId: "vault_key:abcdef12" }, caps: { perMinute: 5, perDay: 500 } }), "t");
    const list = await service.createList(owner, { name: "L", description: "", source: "MANUAL", consentBasis: "CONSENT" });
    await service.importContacts(owner, list.id, { text: "old@shop.gr" }, "t");
    await service.healthTick();
    await service.healthTick();
    clock += 60 * 60_000;
    await service.healthTick();
    expect(reads).toEqual([{ days: 7, maildirs: ["/home/oll4com/mail/oll4.com/work", "/home/*/mail/brand.example/info"] }, { days: 1, maildirs: expect.any(Array) }]);
    expect(calls).toEqual(["read", "ack", "read", "ack"]);
    expect(lines).toEqual([[{ at: "2026-12-13T14:00:00.000Z", days: 7, messages: 1, tokens: 1 }, "public-host read done."],
      [{ at: "2026-12-13T15:00:00.000Z", days: 1, messages: 1, tokens: 1 }, "public-host read done."]]);
    expect(await service.contact(owner, "old@shop.gr")).toMatchObject({ suppressed: true, contact: { health: "BOUNCED" } });
    vm_lab_f.read = async () => { throw new Error("ssh: connect to host 192.0.2.110 port 22: Connection timed out"); };
    clock += 60 * 60_000;
    await expect(service.healthTick()).rejects.toThrow("Connection timed out");
    expect(lines.at(-1)).toEqual([{ at: "2026-12-13T16:00:00.000Z", days: 1, err: expect.any(Error) }, "public-host read failed."]);
    expect(calls.at(-1)).toBe("ack");
  });
  it("parses the public-host script's lines and maps only SMTP senders to Hestia mailboxes", () => {
    const read = parseMailVm(`M ${Buffer.from("raw mail").toString("base64")}\nU oll4.com abc.def.0123456789abcdef\nU oll4.com bad token; rm -rf /\ngarbage\n`);
    expect(read.messages.map(String)).toEqual(["raw mail"]);
    expect([...read.tokens]).toEqual([["oll4.com", ["abc.def.0123456789abcdef"]]]);
    expect(mailVmMaildirs([])).toEqual(["/home/oll4com/mail/oll4.com/work"]);
  });
  it("reads a 3-day thread again only when Gmail lists it with another historyId, each message raw once (CPU plan 4.4)", async () => {
    let historyId = "h1";
    let messages = ["m1"];
    const threadReads: string[] = [];
    const rawReads: string[] = [];
    const gmail = {
      listMessages: async () => ({ ids: [], nextPageToken: null }),
      listThreads: async () => ({ ids: ["t1"], historyIds: new Map([["t1", historyId]]), nextPageToken: null }),
      thread: async (id: string) => { threadReads.push(id); return { messages: messages.map((message) => ({ id: message })) }; },
      message: async (id: string) => { rawReads.push(id); return { raw: Buffer.from("From: someone@x.example\r\nSubject: hello\r\n\r\nHi\r\n").toString("base64url") }; },
    };
    const service = await serviceReading(gmail);
    await service.healthTick();
    await service.healthTick();
    expect(threadReads).toEqual(["t1"]);
    historyId = "h2";
    messages = ["m1", "m2"];
    await service.healthTick();
    await service.healthTick();
    expect(threadReads).toEqual(["t1", "t1"]);
    // m1 stays known through the passes that skipped its thread, so it is never read again.
    expect(rawReads).toEqual(["m1", "m2"]);
  });
});
