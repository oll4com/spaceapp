// Mail Campaigns deliverability lab (plan clipboard:IJ2ovfLg1Lbw step 6): DNS authentication for the route, blocklists (Spamhaus's
// refusal of public resolvers is UNKNOWN, not clean), content lint, SpamAssassin scores accepted only for the exact MIME handed out,
// seed placement, and a FAIL that keeps a campaign from review.
import { hostname } from "node:os";
import { describe, expect, it } from "vitest";
import { mailCampaignCreateSchema, mailSenderCreateSchema, mailTemplateCreateSchema } from "@space/contracts";
import { InMemoryMailCampaignsRepository } from "@space/db";
import { dnsblCheck, dnsCheck, lintCheck, mimeText, type LabDns } from "../src/mail-campaigns/lab.js";
import { buildCampaignMime } from "../src/mail-campaigns/mime.js";
import { createMailCampaignsService } from "../src/mail-campaigns/service.js";
import type { MailTransports } from "../src/mail-campaigns/transports.js";
import { mailSite } from "../src/mail-campaigns/site.js";
import { kindRead } from "./support/text-read-fake.js";
import { MAIL_SITE, passingDns, stubMailSite } from "./fixtures/mail-campaigns-dns.js";

stubMailSite();

const smtp = { domain: "brand.example", config: { route: "SMTP" as const, host: "smtp.brand.example", port: 465 as const, username: "x@brand.example", vaultKeyId: "vault_key:abcdef12" } };
const gmail = { domain: "example.invalid", config: { route: "GMAIL_DELEGATED" as const, subject: "info@example.invalid", vaultKeyId: "vault_key:abcdef12" } };
const dns = (records: Partial<Record<"txt" | "mx" | "a" | "ptr", Record<string, string[]>>>): LabDns => ({
  txt: async (name) => records.txt?.[name] ?? [], mx: async (name) => records.mx?.[name] ?? [], a: async (name) => records.a?.[name] ?? [], ptr: async (name) => records.ptr?.[name] ?? [] });

describe("lab checks", () => {
  it("passes an authenticated SMTP sender and names every gap of an unauthenticated one", async () => {
    expect(await dnsCheck(passingDns, smtp)).toMatchObject({ kind: "DNS", status: "PASS", score: 100 });
    const bad = await dnsCheck(dns({ txt: { "example.invalid": ["v=spf1 +a +mx ~all"], "_dmarc.example.invalid": ["v=DMARC1; p=quarantine"] }, mx: { "example.invalid": ["aspmx.l.google.com"] } }), gmail);
    expect(bad.status).toBe("FAIL");
    expect(bad.details.findings).toEqual(["SPF does not allow this route (include:_spf.google.com)", "no DKIM key at google._domainkey.example.invalid", "DMARC has no rua (no reports)"]);
    expect(bad.details.fixes[0]).toContain("include:_spf.google.com");
  });
  it("forward-confirms the egress name in public DNS, not a local /etc/hosts override (4/12, nous_msg:fad7f3dc)", async () => {
    const records = { txt: { "brand.example": [`v=spf1 ip4:${MAIL_SITE.egressIp} ~all`], "default._domainkey.brand.example": ["v=DKIM1; p=MIIB"], "_dmarc.brand.example": ["v=DMARC1; p=reject; rua=mailto:d@brand.example"] },
      mx: { "brand.example": ["mx.brand.example"] }, ptr: { [MAIL_SITE.egressIp]: ["mail.brand.example"] }, a: { "mail.brand.example": ["192.0.2.110"] } };
    expect((await dnsCheck(dns(records), smtp)).details.findings).toEqual([`${MAIL_SITE.egressIp} has no forward-confirmed reverse name`]);
    expect(await dnsCheck({ ...dns(records), publicA: async () => [MAIL_SITE.egressIp] }, smtp)).toMatchObject({ status: "PASS" });
  });
  it("fails an SPF record that lets anyone send: +all, or a bare all (RFC 7208: no qualifier is a pass)", async () => {
    const findings = async (end: string) => (await dnsCheck(dns({ txt: { "example.invalid": [`v=spf1 include:_spf.google.com ${end}`] } }), gmail)).details.findings;
    for (const open of ["+all", "+ALL", "all"]) expect(await findings(open)).toContain("SPF ends in +all (anyone may send)");
    for (const closed of ["~all", "-all"]) expect(await findings(closed)).not.toContain("SPF ends in +all (anyone may send)");
  });
  it("reads a listing, and Spamhaus's refusal of public resolvers as unknown", async () => {
    const reversed = MAIL_SITE.egressIp.split(".").reverse().join(".");
    const listed = await dnsblCheck(dns({ a: { [`${reversed}.bl.spamcop.net`]: ["127.0.0.2"], [`${reversed}.zen.spamhaus.org`]: ["127.255.255.254"], "brand.example.dbl.spamhaus.org": ["127.255.255.254"] } }), smtp, ["brand.example"]);
    expect(listed).toMatchObject({ status: "FAIL", details: { unknown: ["zen.spamhaus.org", "dbl.spamhaus.org"] } });
    expect(listed.details.findings[0]).toBe(`${MAIL_SITE.egressIp} is listed on bl.spamcop.net`);
    expect((await dnsblCheck(dns({}), gmail, ["example.invalid"])).status).toBe("PASS");
    const many = [...Array.from({ length: 12 }, (_, index) => `link${index}.example`), "listed.example"];
    expect((await dnsblCheck(dns({ a: { "listed.example.dbl.spamhaus.org": ["127.0.1.2"] } }), gmail, many)).details.findings).toEqual(["listed.example is listed on dbl.spamhaus.org"]);
  });
  it("with no own mail site set, the SMTP route has no egress address and no own server (review EXT-C-F18 R2)", async () => {
    const site = mailSite({});
    expect([site.egressIp, [...site.smtpHosts], site.heloName]).toEqual(["", [], hostname()]);
    expect([...mailSite({ SPACE_MAIL_SMTP_HOSTS: " a.example , b.example" }).smtpHosts]).toEqual(["a.example", "b.example"]);
    const unset = await dnsCheck(passingDns, smtp, "");
    expect(unset).toMatchObject({ status: "FAIL", details: { findings: ["no egress address is set, so its reverse name is unchecked"] } });
    expect(unset.details.fixes).toEqual(["set SPACE_MAIL_EGRESS_IP to the public address SMTP mail leaves from"]);
    expect((await dnsblCheck(dns({}), smtp, [], "")).status).toBe("PASS");
  });
  it("lints content: hidden text, shorteners and image-only mail fail or warn with fixes", async () => {
    const bait = kindRead("BAIT", "ΔΩΡΕΑΝ ΠΡΟΣΦΟΡΑ");
    const good = await lintCheck({ subject: "Κιτ επισκευής 10 σε 1 για τη βιτρίνα σας", preheader: "Τιμή χονδρικής", html: `<p>${"Περιγραφή του προϊόντος. ".repeat(20)}</p><a href="https://example.invalid/p">Δείτε</a>`, text: "Περιγραφή του προϊόντος. ".repeat(20) }, "example.invalid", undefined, bait);
    expect(good).toMatchObject({ status: "PASS", details: { linkDomains: ["example.invalid"] } });
    const bad = await lintCheck({ subject: "ΔΩΡΕΑΝ ΠΡΟΣΦΟΡΑ ΤΩΡΑ!!!", preheader: "", html: '<img src="https://example.invalid/a.jpg"><a href="https://bit.ly/x">x</a><span style="display:none">hidden</span>', text: "x" }, "example.invalid", undefined, bait);
    expect(bad.status).toBe("FAIL");
    expect(bad.details.findings).toEqual(expect.arrayContaining(["link shorteners: bit.ly", "hidden text in the template", "the subject is in capitals", "images without alt text", "the wording reads as spam bait", "1 image(s) with only 8 characters of text"]));
    expect(good.details.findings).toEqual([]);
  });
  it("checks the built message (plan vxtgxdSGE586 step 7b): one-click unsubscribe, and no shared host in a domain's own mail", async () => {
    const content = { subject: "Νέα κιτ", preheader: "Τιμή χονδρικής", html: `<p>${"Περιγραφή του προϊόντος. ".repeat(20)}</p>`, text: "Περιγραφή του προϊόντος. ".repeat(20) };
    const mime = (footerAddress: string, unsubscribeUrl: string | null) => mimeText(buildCampaignMime({ from: "partners@examplestore.example", fromName: "ExampleStore", to: "a@shop.example",
      replyTo: null, ...content, language: "el", campaignId: "mcamp:abcdefgh", contactId: "mcontact:ijklmnop", senderDomain: "examplestore.example", footerAddress,
      listId: "mlist:news1234", senderId: "msender:partners", unsubscribeUrl: unsubscribeUrl }).raw);
    const clean = mime("ExampleStore, Αθήνα", "https://examplestore.example/u/?t=tok");
    expect(clean).toContain("Τιμή χονδρικής");   // the base64 HTML part is decoded
    expect(await lintCheck(content, "examplestore.example", { text: clean, foreignHosts: ["oll4.com"] })).toMatchObject({ status: "PASS" });
    const leak = await lintCheck(content, "examplestore.example", { text: mime("oll4.com, Αθήνα", null), foreignHosts: ["oll4.com"] });
    expect(leak.status).toBe("FAIL");
    expect(leak.details.findings).toEqual(expect.arrayContaining(["the message names oll4.com", "no one-click unsubscribe (mailto only)"]));
  });
});

describe("the lab on a campaign", () => {
  async function setup(labDns: LabDns, labels: string[] | null = ["INBOX"]) {
    const transports = { for: () => ({ check: async () => "ok", send: async () => ({ providerId: "p" }) }) } as unknown as MailTransports;
    const service = createMailCampaignsService({ repository: new InMemoryMailCampaignsRepository(), transports, campaigns: { unsubscribeKey: Buffer.alloc(32, 3), unsubscribeBase: null, dns: labDns,
      ownMailboxes: async () => ["operator@gmail.com"], seedMessage: async () => labels && { labels, headers: [] } } });
    const owner = "user:o";
    const sender = await service.createSender(owner, mailSenderCreateSchema.parse({ address: "offers@brand.example", displayName: "oll4", footerAddress: "oll4.com, Athens",
      config: { route: "SMTP", host: "smtp.brand.example", port: 465, username: "offers@brand.example", vaultKeyId: "vault_key:abcdef12" } }), "t");
    await service.checkSender(owner, sender.id);
    const { template } = await service.createTemplate(owner, mailTemplateCreateSchema.parse({ name: "T", language: "en", subject: "Hello", preheader: "Hi", html: `<p>${"Real text. ".repeat(30)}</p>`, text: "Real text. ".repeat(30) }), { by: "OPERATOR" }, null);
    const list = await service.createList(owner, { name: "L", description: "", source: "MANUAL", consentBasis: "CONSENT" });
    await service.importContacts(owner, list.id, { text: "a@shop.example" }, "t");
    const campaign = await service.createCampaign(owner, mailCampaignCreateSchema.parse({ name: "C", templateId: template.id, senderId: sender.id, listIds: [list.id], testSeeds: ["operator@gmail.com"] }), "t", null);
    return { service, owner, campaign };
  }
  it("keeps a campaign whose sender is not authenticated out of review, with the fixes", async () => {
    const { service, owner, campaign } = await setup(dns({}));
    await expect(service.submit(owner, campaign.id)).rejects.toThrow(/Fix the failed checks first: DNS/);
    const results = await service.labResults(owner, campaign.id);
    expect(results.current.map((check) => `${check.kind}:${check.status}`).sort()).toEqual(["DNS:FAIL", "DNSBL:PASS", "LINT:WARN"]);
  });
  it("lets a re-run that passes supersede an earlier failed check of the same fingerprint", async () => {
    let live = dns({});
    const switching: LabDns = { txt: (name) => live.txt(name), mx: (name) => live.mx(name), a: (name) => live.a(name), ptr: (ip) => live.ptr(ip), publicA: (name) => (live.publicA ?? live.a)(name) };
    const { service, owner, campaign } = await setup(switching);
    await expect(service.submit(owner, campaign.id)).rejects.toThrow(/Fix the failed checks first: DNS/);
    await service.runLab(owner, campaign.id);
    await expect(service.submit(owner, campaign.id)).rejects.toThrow(/Fix the failed checks first: DNS\./);
    live = passingDns;
    await service.runLab(owner, campaign.id);
    expect((await service.submit(owner, campaign.id)).status).toBe("IN_REVIEW");
  });
  it("lists a check written in the same millisecond as an earlier one first (random ids made this flaky, public #468 CI 7/12)", async () => {
    const repository = new InMemoryMailCampaignsRepository(() => "2026-12-07T15:00:00.000Z");
    for (let run = 0; run < 20; run += 1) {
      for (const status of ["FAIL", "PASS"] as const) await repository.addCheck({ ownerUserId: "u", campaignId: "c", senderId: null, kind: "DNS", status, score: run, details: {}, fingerprint: "f" });
      const [latest] = await repository.listChecks("u", { campaignId: "c" });
      expect([latest!.status, latest!.score]).toEqual(["PASS", run]);
    }
  });
  it("accepts a SpamAssassin score only for the MIME it handed out, and reads seed placement", async () => {
    const { service, owner, campaign } = await setup(passingDns, ["INBOX", "CATEGORY_PROMOTIONS"]);
    const { sha256, mime } = await service.labMime(owner, campaign.id);
    expect(Buffer.from(mime, "base64").toString()).toContain("To: a@shop.example");
    await expect(service.recordLab(owner, campaign.id, { kind: "SPAMASSASSIN", sha256: "0".repeat(64), score: 0, rules: [] })).rejects.toThrow(/handed out/);
    expect(await service.recordLab(owner, campaign.id, { kind: "SPAMASSASSIN", sha256, score: 5.2, rules: ["HTML_IMAGE_ONLY_08"] })).toMatchObject({ kind: "SPAMASSASSIN", status: "FAIL", score: 5.2 });
    await expect(service.submit(owner, campaign.id)).rejects.toThrow(/SPAMASSASSIN/);
    // A changed campaign has a new fingerprint: the old score no longer counts, and a MIME handed out before the change is refused.
    await service.updateCampaign(owner, campaign.id, { pacing: { perMinute: 1, perDay: 200 } });
    await expect(service.recordLab(owner, campaign.id, { kind: "SPAMASSASSIN", sha256, score: 0, rules: [] })).rejects.toThrow(/changed/);
    await service.testCampaign(owner, campaign.id);
    expect(await service.seedPlacement(owner, campaign.id)).toMatchObject({ kind: "SEED", status: "PASS", details: { placements: [{ seed: "operator@gmail.com", where: "PROMOTIONS" }] } });
    expect((await service.submit(owner, campaign.id)).status).toBe("IN_REVIEW");
  });
  it("lets a minority-Spam SEED FAIL reach review only with Nous's allowance for that fingerprint; half Spam or any other FAIL still blocks", async () => {
    const seeds = ["a@gmail.com", "b@gmail.com", "c@gmail.com"];
    let spam = new Set(["c@gmail.com"]);
    let labDns: LabDns = passingDns;
    // Each seed check reads a fresh send (Nous 11/12): a moving clock keeps the newest test copies first.
    let clock = Date.parse("2026-12-11T21:00:00Z");
    const transports = { for: () => ({ check: async () => "ok", send: async () => ({ providerId: "p" }) }) } as unknown as MailTransports;
    const switching: LabDns = { txt: (n) => labDns.txt(n), mx: (n) => labDns.mx(n), a: (n) => labDns.a(n), ptr: (ip) => labDns.ptr(ip), publicA: (n) => (labDns.publicA ?? labDns.a)(n) };
    const service = createMailCampaignsService({ repository: new InMemoryMailCampaignsRepository(() => new Date(clock += 1000).toISOString()), transports, campaigns: { unsubscribeKey: Buffer.alloc(32, 3), unsubscribeBase: null, dns: switching,
      ownMailboxes: async () => seeds, seedMessage: async (_owner, mailbox) => ({ labels: spam.has(mailbox) ? ["SPAM"] : ["INBOX"], headers: [] }) } });
    const owner = "user:o";
    const sender = await service.createSender(owner, mailSenderCreateSchema.parse({ address: "offers@brand.example", displayName: "oll4", footerAddress: "oll4.com, Athens",
      config: { route: "SMTP", host: "smtp.brand.example", port: 465, username: "offers@brand.example", vaultKeyId: "vault_key:abcdef12" } }), "t");
    await service.checkSender(owner, sender.id);
    const { template } = await service.createTemplate(owner, mailTemplateCreateSchema.parse({ name: "T", language: "en", subject: "Hello", preheader: "Hi", html: `<p>${"Real text. ".repeat(30)}</p>`, text: "Real text. ".repeat(30) }), { by: "OPERATOR" }, null);
    const list = await service.createList(owner, { name: "L", description: "", source: "MANUAL", consentBasis: "CONSENT" });
    await service.importContacts(owner, list.id, { text: "a@shop.example" }, "t");
    const campaign = await service.createCampaign(owner, mailCampaignCreateSchema.parse({ name: "C", templateId: template.id, senderId: sender.id, listIds: [list.id], testSeeds: seeds }), "t", null);
    await service.testCampaign(owner, campaign.id);
    expect((await service.seedPlacement(owner, campaign.id)).status).toBe("FAIL");
    await expect(service.submit(owner, campaign.id)).rejects.toMatchObject({ holdCode: "CHECKS_FAILED", message: expect.stringContaining("SEED.") });
    await service.allowSeed(owner, campaign.id, "Nous", "Gmail recovery send to past clickers");
    // An edit gives a new fingerprint: the allowance (and the seed result) no longer count.
    await service.updateCampaign(owner, campaign.id, { pacing: { perMinute: 1, perDay: 200 } });
    await service.testCampaign(owner, campaign.id);
    await service.seedPlacement(owner, campaign.id);
    await expect(service.submit(owner, campaign.id)).rejects.toThrow(/SEED/);
    // Half the copies in Spam is no minority: allowed or not, it stays out.
    spam = new Set(["b@gmail.com", "c@gmail.com"]);
    await service.testCampaign(owner, campaign.id);
    await service.seedPlacement(owner, campaign.id);
    await service.allowSeed(owner, campaign.id, "Nous", "Gmail recovery send to past clickers");
    await expect(service.submit(owner, campaign.id)).rejects.toThrow(/SEED/);
    // Another failed check still blocks even with the allowance.
    spam = new Set(["c@gmail.com"]);
    await service.testCampaign(owner, campaign.id);
    await service.seedPlacement(owner, campaign.id);
    labDns = dns({});
    await service.runLab(owner, campaign.id);
    await expect(service.submit(owner, campaign.id)).rejects.toThrow(/DNS/);
    labDns = passingDns;
    await service.runLab(owner, campaign.id);
    const asked = await service.submit(owner, campaign.id);
    expect(asked.status).toBe("IN_REVIEW");
    const events = await service.events(owner, { campaignId: campaign.id });
    expect(events.find((event) => event.type === "REVIEW_REQUESTED")).toMatchObject({ payload: { seedAllowance: { by: "Nous", reason: "Gmail recovery send to past clickers" } } });
  });
  it("fails the seed check when a copy lands in spam", async () => {
    const { service, owner, campaign } = await setup(passingDns, ["SPAM"]);
    await service.testCampaign(owner, campaign.id);
    expect((await service.seedPlacement(owner, campaign.id)).status).toBe("FAIL");
  });
});
