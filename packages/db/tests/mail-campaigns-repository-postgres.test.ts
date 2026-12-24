import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mailContactInputSchema, mailSuppressionInputSchema, mailTemplateContentSchema } from "@space/contracts";
import { InMemoryMailCampaignsRepository, PostgresMailCampaignsRepository, type MailCampaignsRepository } from "../src/mail-campaigns-repository.js";
import { applyPendingMigrations } from "../src/migration-runner.js";
import { loadMigrations } from "../src/migrations.js";
import { disposablePostgresUnavailableReason, startDisposablePostgres, type DisposablePostgres } from "./support/disposable-postgres.js";

const owner = "user:mailcamp";
const other = "user:mailcamp-other";
const contact = (address: string, name = "") => mailContactInputSchema.parse({ address, name });

async function exercise(repo: MailCampaignsRepository) {
  // Senders: one per owner and address.
  const sender = await repo.createSender({ ownerUserId: owner, address: "info@example.com", displayName: "Acme", domain: "example.com", config: { route: "GMAIL_DELEGATED", subject: "info@example.com", vaultKeyId: "vault_key:delegation1" },
    replyTo: null, footerAddress: "Acme, 1 Example Street", status: "SETUP", warmup: { stage: 0, since: "2026-10-29T00:00:00.000Z" }, caps: { perMinute: 1, perDay: 500 }, bulk: true, bulkNote: null, createdBy: "test" });
  await expect(repo.createSender({ ...sender, ownerUserId: owner })).rejects.toThrow();
  expect((await repo.updateSender(owner, sender.id, { status: "ACTIVE", caps: { perMinute: 2, perDay: 400 } }))).toMatchObject({ status: "ACTIVE", caps: { perMinute: 2, perDay: 400 } });
  expect(await repo.getSender(other, sender.id)).toBeNull();

  // Templates: versions are immutable and numbered.
  const content = mailTemplateContentSchema.parse({ subject: "Offer", html: "<p>Hi</p>", text: "Hi" });
  const { template, version } = await repo.createTemplate({ ownerUserId: owner, name: "Kits", language: "el", paneId: null, content, fingerprint: "a".repeat(64), madeBy: { by: "OPERATOR" } });
  expect(version).toMatchObject({ templateId: template.id, version: 1, text: "Hi", madeBy: { by: "OPERATOR" } });
  const second = await repo.addTemplateVersion(owner, template.id, { content: { ...content, text: "Hello" }, fingerprint: "b".repeat(64), madeBy: { by: "AGENT", runtime: "cli:claude", model: "opus", paneId: null } });
  expect(second?.template.currentVersion).toBe(2);
  expect((await repo.getTemplateVersion(owner, template.id, 1))?.text).toBe("Hi");
  expect((await repo.listTemplateVersions(owner, template.id)).map((row) => row.version)).toEqual([2, 1]);
  expect(await repo.addTemplateVersion(other, template.id, { content, fingerprint: "c".repeat(64), madeBy: { by: "OPERATOR" } })).toBeNull();
  await repo.updateTemplate(owner, template.id, { archivedAt: "2026-10-29T01:00:00.000Z" });
  expect(await repo.listTemplates(owner)).toEqual([]);
  expect((await repo.listTemplates(owner, true)).length).toBe(1);

  // Contacts: one per owner and address; a later import keeps health and known facts.
  const [alice, bob, carol, dave] = await repo.upsertContacts(owner, [contact("alice@shop.gr", "Alice"), contact("bob@shop.gr"), contact("carol@noreply.example"), contact("dave@blocked.gr")]);
  const [again] = await repo.upsertContacts(owner, [{ address: "alice@shop.gr", name: "Other", attributes: { city: "Athens" } }]);
  expect(again).toMatchObject({ id: alice!.id, name: "Alice", attributes: { city: "Athens" }, health: "UNKNOWN" });
  expect((await repo.upsertContacts(other, [contact("alice@shop.gr")]))[0]!.id).not.toBe(alice!.id);
  await repo.updateContactHealth(owner, carol!.id, { health: "BOUNCED", reasons: ["5.1.1 user unknown"] }, "2026-10-29T02:00:00.000Z");
  expect((await repo.getContact(owner, "carol@noreply.example"))).toMatchObject({ health: "BOUNCED", healthReasons: ["5.1.1 user unknown"] });
  // A delay notice counts once by its own id (owner-scoped); the soft bounce count is what health reads.
  expect([await repo.addDelayNotice(owner, carol!.id, "<d1@mx>"), await repo.addDelayNotice(owner, carol!.id, "<d1@mx>"), await repo.addDelayNotice(other, carol!.id, "<d2@mx>"),
    await repo.addDelayNotice(owner, carol!.id, "<d2@mx>")]).toEqual([1, null, null, 2]);
  expect((await repo.getContact(owner, "carol@noreply.example"))?.softBounces).toBe(2);
  expect((await repo.contactsDueForCheck(owner, "2026-10-29T03:00:00.000Z", 10)).map((row) => row.address)).toEqual(expect.arrayContaining(["alice@shop.gr", "carol@noreply.example"]));
  expect((await repo.contactsDueForCheck(owner, "2026-10-29T01:00:00.000Z", 10)).map((row) => row.address)).not.toContain("carol@noreply.example");

  // Lists, members and health; suppressions by address and by domain.
  const list = await repo.createList({ ownerUserId: owner, name: "Buyers", description: "", source: "CSV", consentBasis: "CUSTOMER" });
  await expect(repo.createList({ ownerUserId: owner, name: "buyers", description: "", source: "CSV", consentBasis: "CUSTOMER" })).rejects.toThrow();
  const second_list = await repo.createList({ ownerUserId: owner, name: "B2B", description: "", source: "MANUAL", consentBasis: "B2B", site: "shop.example" });
  expect([list.site, second_list.site, (await repo.updateList(owner, second_list.id, { site: null }))?.site]).toEqual([null, "shop.example", null]);
  expect(await repo.addMembers(owner, list.id, [alice!.id, bob!.id, carol!.id, dave!.id, alice!.id], "test")).toBe(4);
  expect(await repo.addMembers(owner, list.id, [alice!.id], "test")).toBe(0);
  expect(await repo.addMembers(owner, second_list.id, [bob!.id], "test")).toBe(1);
  expect(await repo.addSuppressions(owner, [mailSuppressionInputSchema.parse({ pattern: "@blocked.gr", reason: "DO_NOT_CONTACT", source: "acme exit" }),
    mailSuppressionInputSchema.parse({ pattern: "@blocked.gr", reason: "MANUAL", source: "again" })])).toBe(1);
  expect([...await repo.suppressedAmong(owner, ["dave@blocked.gr", "bob@shop.gr"])]).toEqual(["dave@blocked.gr"]);
  expect((await repo.suppressedAmong(other, ["dave@blocked.gr"])).size).toBe(0);
  expect(await repo.listHealth(owner, list.id)).toEqual({ listId: list.id, members: 4, byHealth: { UNKNOWN: 3, BOUNCED: 1 }, suppressed: 1, sendable: 2 });
  expect((await repo.listContacts(owner, { listId: list.id, health: ["UNKNOWN"], limit: 10 })).map((row) => row.address)).toEqual(["alice@shop.gr", "bob@shop.gr", "dave@blocked.gr"]);
  expect((await repo.listContacts(owner, { q: "ALI", limit: 10 })).map((row) => row.address)).toEqual(["alice@shop.gr"]);

  // Audience: distinct across lists, suppressed and unsendable left out with reasons.
  const audience = await repo.audience(owner, [list.id, second_list.id]);
  expect(audience.recipients.map((row) => row.address)).toEqual(["alice@shop.gr", "bob@shop.gr"]);
  expect(audience.skipped).toEqual({ suppressed: 1, "health:BOUNCED": 1 });

  // Campaigns: atomic transitions.
  const campaign = await repo.createCampaign({ ownerUserId: owner, paneId: null, name: "Kits", goal: "", templateId: template.id, templateVersion: 2, senderId: sender.id, listIds: [list.id],
    schedule: { startAt: null, timeZone: "Europe/Athens", days: [1, 2, 3, 4, 5], fromHour: 9, toHour: 18 }, pacing: { perMinute: 1, perDay: 300 }, testSeeds: [], track: true, createdBy: "test" });
  expect([campaign.status, campaign.track]).toEqual(["DRAFT", true]);
  expect(await repo.updateCampaign(owner, campaign.id, { status: "SENDING" }, ["APPROVED"])).toBeNull();
  const approved = await repo.updateCampaign(owner, campaign.id, { status: "APPROVED", fingerprint: "f".repeat(64),
    approval: { fingerprint: "f".repeat(64), at: "2026-10-29T04:00:00.000Z", by: "user:operator", via: "RAIL", decisionId: null }, audience: { eligible: 2, skipped: audience.skipped } }, ["DRAFT"]);
  expect(approved).toMatchObject({ status: "APPROVED", approval: { via: "RAIL" }, audience: { eligible: 2 } });
  expect(await repo.ownersWithCampaigns(["APPROVED"])).toEqual([owner]);

  // The send log: frozen once, never twice, journal before the send, lost answers never retried.
  expect(await repo.freezeAudience(owner, campaign.id, audience.recipients, "2026-10-29T05:00:00.000Z")).toBe(2);
  expect(await repo.freezeAudience(owner, campaign.id, audience.recipients, "2026-10-29T05:00:00.000Z")).toBe(2);
  const first = await repo.takeNextSend(owner, campaign.id, "2026-10-29T06:00:00.000Z");
  expect(first).toMatchObject({ address: "alice@shop.gr", status: "SENDING" });
  await repo.updateSend(owner, campaign.id, first!.contactId, { status: "SENT", sentAt: "2026-10-29T06:00:01.000Z", messageId: "<m1@example.com>" }, ["SENDING"]);
  expect(await repo.updateSend(owner, campaign.id, first!.contactId, { status: "PENDING" }, ["SENDING"])).toBeNull();
  // A re-approval with a smaller audience never re-queues a sent row; the one who left is skipped.
  expect(await repo.freezeAudience(owner, campaign.id, [audience.recipients[0]!])).toBe(0);
  expect((await repo.listSends(owner, campaign.id, { status: ["SKIPPED"], limit: 10 }))[0]).toMatchObject({ address: "bob@shop.gr", skipReason: "left the audience" });
  await repo.freezeAudience(owner, campaign.id, audience.recipients);
  expect(await repo.takeNextSend(owner, campaign.id)).toBeNull();
  expect((await repo.findSendByMessageId(owner, "<m1@example.com>"))?.contactId).toBe(alice!.id);
  expect(await repo.lastMailedAt(owner, alice!.id)).toBe("2026-10-29T06:00:01.000Z");
  expect(await repo.sentBySenderSince(owner, sender.id, "2026-10-29T00:00:00.000Z")).toBe(1);
  await repo.updateSend(owner, campaign.id, first!.contactId, { bounce: { at: "2026-10-29T07:00:00.000Z", kind: "HARD", code: "5.1.1" } });
  expect(await repo.campaignStats(owner, campaign.id)).toEqual({ byStatus: { SENT: 1, SKIPPED: 1 }, bounced: { hard: 1, soft: 0 }, complained: 0, replied: 0, unsubscribed: 0 });
  // Campaign IP routes (plan 1XhFY2UzckV2 step 4): one per owner and IP; a send records its route, whose day and bad signals count by it.
  const route = await repo.createEgressRoute({ ownerUserId: owner, label: "FRA1", ip: "198.51.100.73", heloName: "example.invalid", status: "ACTIVE",
    warmup: { stage: 0, since: "2026-10-29T00:00:00.000Z" }, caps: { perDay: 1000 }, pauseReason: null });
  await expect(repo.createEgressRoute({ ...route, ownerUserId: owner })).rejects.toThrow();
  expect(await repo.updateEgressRoute(other, route.id, { status: "PAUSED" })).toBeNull();
  expect(await repo.updateEgressRoute(owner, route.id, { status: "PAUSED", pauseReason: "test", warmup: { stage: 1, since: "2026-10-29T01:00:00.000Z" } }))
    .toMatchObject({ status: "PAUSED", pauseReason: "test", warmup: { stage: 1 }, caps: { perDay: 1000 } });
  expect((await repo.listEgressRoutes(owner)).map((row) => row.ip)).toEqual(["198.51.100.73"]);
  expect(await repo.listEgressRoutes(other)).toEqual([]);
  expect((await repo.updateSend(owner, campaign.id, first!.contactId, { egressRouteId: route.id, complainedAt: "2026-10-29T08:00:00.000Z" }))?.egressRouteId).toBe(route.id);
  expect(await repo.routeCounts(owner, route.id, "2026-10-29T00:00:00.000Z")).toEqual({ sent: 1, hard: 1, complained: 1 });
  expect(await repo.routeCounts(owner, route.id, "2026-10-29T07:00:00.000Z")).toEqual({ sent: 0, hard: 0, complained: 0 });

  // A second campaign: a stale SENDING row becomes UNKNOWN and is never taken again.
  const two = await repo.createCampaign({ ...campaign, name: "Two" });
  await repo.freezeAudience(owner, two.id, [audience.recipients[1]!]);
  const taken = await repo.takeNextSend(owner, two.id);
  expect(taken?.address).toBe("bob@shop.gr");
  expect(await repo.markStaleSending(new Date(Date.now() + 60_000).toISOString())).toBe(1);
  expect((await repo.listSends(owner, two.id, { limit: 10 }))[0]!.status).toBe("UNKNOWN");
  expect(await repo.takeNextSend(owner, two.id)).toBeNull();

  // Checks and the feed.
  await repo.addCheck({ ownerUserId: owner, campaignId: campaign.id, senderId: sender.id, kind: "LINT", status: "WARN", score: 80, details: { fixes: ["add a preheader"] }, fingerprint: "f".repeat(64) });
  expect((await repo.listChecks(owner, { campaignId: campaign.id, limit: 5 }))[0]).toMatchObject({ kind: "LINT", status: "WARN", score: 80 });
  await repo.addEvent({ ownerUserId: owner, campaignId: campaign.id, type: "APPROVED", message: "Approved", payload: {} });
  expect((await repo.listEvents(owner, { campaignId: campaign.id, limit: 5 })).map((row) => row.type)).toEqual(["APPROVED"]);
  expect(await repo.listEvents(other, { limit: 5 })).toEqual([]);

  expect(await repo.removeMembers(owner, list.id, [bob!.id])).toBe(1);
  expect(await repo.deleteSuppression(owner, "@blocked.gr")).toBe(true);
  expect(await repo.listSuppressions(owner, { limit: 5 })).toEqual([]);

  // Open tracking: each open and click of a known token is one row, oldest first; an unknown token or a link the mail lacks stores nothing.
  await repo.trackMessage({ token: "t".repeat(32), ownerUserId: owner, recipient: "alice@shop.gr", recipientName: "Alice", subject: "Offer", links: ["https://shop.gr/a?b=1&c=2"] });
  await repo.trackMessage({ token: "u".repeat(32), ownerUserId: owner, recipient: "bob@shop.gr", recipientName: "", subject: "Offer", links: [] });
  const hit = await repo.recordOpen("t".repeat(32), { kind: "OPEN", at: "2026-11-22T10:00:00.000Z", ip: "66.249.1.1", userAgent: "GoogleImageProxy" });
  expect(hit).toMatchObject({ id: expect.any(String), url: null });
  await repo.describeOpen(hit!.id, { client: "Gmail", device: null, proxy: "Google Image Proxy", rdns: "google-proxy-66-249-1-1.google.com", isp: "AS15169 Google LLC", geo: "US" });
  expect(await repo.recordOpen("t".repeat(32), { kind: "OPEN", at: "2026-11-22T09:00:00.000Z", ip: null, userAgent: null })).not.toBeNull();
  expect(await repo.recordOpen("t".repeat(32), { kind: "CLICK", at: "2026-11-22T11:00:00.000Z", ip: "1.2.3.4", userAgent: "Safari", link: 0 })).toMatchObject({ url: "https://shop.gr/a?b=1&c=2" });
  expect(await repo.recordOpen("t".repeat(32), { kind: "CLICK", at: "2026-11-22T11:00:00.000Z", ip: null, userAgent: null, link: 1 })).toBeNull();
  expect(await repo.recordOpen("x".repeat(32), { kind: "OPEN", at: "2026-11-22T10:00:00.000Z", ip: null, userAgent: null })).toBeNull();
  const none = { url: null, client: null, device: null, proxy: null, rdns: null, isp: null, geo: null };
  const opened = (await repo.trackedMessages(owner)).find((message) => message.recipient === "alice@shop.gr");
  expect(opened).toMatchObject({ recipientName: "Alice", subject: "Offer", links: ["https://shop.gr/a?b=1&c=2"], count: 2, firstOpenedAt: "2026-11-22T09:00:00.000Z", lastOpenedAt: "2026-11-22T10:00:00.000Z",
    opens: [{ kind: "OPEN", at: "2026-11-22T09:00:00.000Z", ip: null, userAgent: null, ...none },
      { kind: "OPEN", at: "2026-11-22T10:00:00.000Z", ip: "66.249.1.1", userAgent: "GoogleImageProxy", url: null, client: "Gmail", device: null, proxy: "Google Image Proxy",
        rdns: "google-proxy-66-249-1-1.google.com", isp: "AS15169 Google LLC", geo: "US" }],
    clicks: [{ kind: "CLICK", at: "2026-11-22T11:00:00.000Z", ip: "1.2.3.4", userAgent: "Safari", ...none, url: "https://shop.gr/a?b=1&c=2" }] });
  expect((await repo.trackedMessages(owner)).find((message) => message.recipient === "bob@shop.gr")).toMatchObject({ count: 0, firstOpenedAt: null, opens: [], clicks: [] });
  expect(await repo.trackedMessages(other)).toEqual([]);
  // A campaign's tracked mail names its campaign; a retry of the same token stores nothing new; the filter reads one campaign.
  const sent = { token: "c".repeat(32), ownerUserId: owner, recipient: "carol@shop.gr", recipientName: "Carol", subject: "Kits", links: [], campaignId: campaign.id, contactId: "mcontact:carol123" };
  await repo.trackMessage(sent);
  // REV1127-003: a retry sent after an edit and a new approval keeps the links and subject of the mail that went out; another owner changes nothing.
  await repo.trackMessage({ ...sent, subject: "Kits v2", links: ["https://shop.gr/v2"] });
  await repo.trackMessage({ ...sent, ownerUserId: other, subject: "Not mine" });
  expect((await repo.trackedMessages(owner, { campaignId: campaign.id })).map((message) => [message.recipient, message.campaignId, message.subject, message.links]))
    .toEqual([["carol@shop.gr", campaign.id, "Kits v2", ["https://shop.gr/v2"]]]);
  expect((await repo.trackedMessages(owner)).filter((message) => message.campaignId === null)).toHaveLength(2);

  // Gmail's delivery scan is no open, and the proxy's 2-3 fetches of one open (within 5 s) count once.
  const gmail = "Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)";
  const fetches: Array<[string, string, string]> = [["15:28:47.877", "Mozilla/5.0 (Windows NT 10.0) Chrome/42.0.2311.135 Safari/537.36 Edge/12.246", "rate-limited-proxy-74-125-151-168.google.com"],
    ["15:48:30.859", gmail, "google-proxy-66-249-84-169.google.com"], ["15:48:30.860", gmail, "google-proxy-66-249-84-169.google.com"], ["15:52:12.520", gmail, "google-proxy-66-249-84-171.google.com"]];
  for (const [at, userAgent, rdns] of fetches) {
    const row = await repo.recordOpen("u".repeat(32), { kind: "OPEN", at: `2026-11-22T${at}Z`, ip: "66.249.84.169", userAgent });
    await repo.describeOpen(row!.id, { client: null, device: null, proxy: "Google Image Proxy", rdns, isp: null, geo: null });
  }
  const scanned = (await repo.trackedMessages(owner)).find((message) => message.recipient === "bob@shop.gr")!;
  expect({ count: scanned.count, at: scanned.opens.map((open) => open.at), first: scanned.firstOpenedAt })
    .toEqual({ count: 2, at: ["2026-11-22T15:48:30.859Z", "2026-11-22T15:52:12.520Z"], first: "2026-11-22T15:48:30.859Z" });

  // Operator 29/11: Gmail/Chrome re-requests a clicked link from Google's network seconds later; stored, never counted as a click.
  await repo.trackMessage({ token: "k".repeat(32), ownerUserId: owner, recipient: "dora@shop.gr", recipientName: "", subject: "GTA", links: ["https://examplestore.example/el/p/x/"] });
  for (const [at, isp] of [["07:48:50", "AS17552 True Online"], ["07:48:58", "AS15169 Google LLC"]] as const) {
    const row = await repo.recordOpen("k".repeat(32), { kind: "CLICK", at: `2026-11-29T${at}.000Z`, ip: "192.0.2.1", userAgent: "Chrome", link: 0 });
    await repo.describeOpen(row!.id, { client: "Chrome", device: "Windows", proxy: null, rdns: null, isp, geo: null });
  }
  // Φ3 (6): the classifier's kind of each ISP (migration 0490) says the network is a data centre, never the words in its name; each value is asked once.
  expect(await repo.pendingHitValues()).toEqual(expect.arrayContaining([{ field: "isp", value: "AS15169 Google LLC" }, { field: "user_agent", value: "Chrome" }]));
  await repo.setHitKind({ field: "isp", value: "AS15169 Google LLC" }, "DATACENTRE");
  await repo.setHitKind({ field: "isp", value: "AS17552 True Online" }, "UNSURE");
  await repo.setHitKind({ field: "isp", value: "AS17552 True Online" }, "ACCESS");
  expect(await repo.pendingHitValues()).not.toContainEqual({ field: "isp", value: "AS15169 Google LLC" });
  const clicked = (await repo.trackedMessages(owner)).find((message) => message.recipient === "dora@shop.gr")!;
  expect(clicked.clicks.map((hit) => [hit.isp, hit.networkKind, hit.agentKind])).toEqual([["AS17552 True Online", "ACCESS", null]]);
  expect(clicked.scanned.map((hit) => [hit.isp, hit.scanner])).toEqual([["AS15169 Google LLC", "data-centre network"]]);
}

describe("mail campaigns in memory", () => { it("keeps one contact per address, a frozen never-twice send log and owner isolation", () => exercise(new InMemoryMailCampaignsRepository())); });

const unavailable = disposablePostgresUnavailableReason();
describe.skipIf(unavailable !== null)(`mail campaigns on PostgreSQL${unavailable ? ` (${unavailable})` : ""}`, () => {
  let server: DisposablePostgres, pool: pg.Pool, repo: PostgresMailCampaignsRepository;
  beforeAll(async () => {
    server = await startDisposablePostgres("mail-campaigns"); await server.createDatabase("space_mailcamp"); pool = server.pool("space_mailcamp", 6);
    const client = await pool.connect();
    try { await applyPendingMigrations(client, await loadMigrations()); } finally { client.release(); }
    for (const id of [owner, other]) await pool.query("INSERT INTO users(id,email,role) VALUES($1,$2,'OPERATOR')", [id, `${id.replace(/\W/g, "")}@space.local`]);
    repo = new PostgresMailCampaignsRepository(pool);
  }, 120_000);
  afterAll(async () => { await pool?.end(); await server?.stop(); });
  it("answers like the in-memory store", () => exercise(repo));
  it("hands each pending row to exactly one concurrent taker", async () => {
    const [x] = await repo.upsertContacts(owner, [contact("race@shop.gr")]);
    const template = (await repo.listTemplates(owner, true))[0]!;
    const sender = (await repo.listSenders(owner))[0]!;
    const list = await repo.createList({ ownerUserId: owner, name: "Race", description: "", source: "MANUAL", consentBasis: "CONSENT" });
    const campaign = await repo.createCampaign({ ownerUserId: owner, paneId: null, name: "Race", goal: "", templateId: template.id, templateVersion: 1, senderId: sender.id, listIds: [list.id],
      schedule: { startAt: null, timeZone: "Europe/Athens", days: [1], fromHour: 9, toHour: 18 }, pacing: { perMinute: 1, perDay: 1 }, testSeeds: [], track: false, createdBy: "test" });
    await repo.freezeAudience(owner, campaign.id, [{ contactId: x!.id, address: x!.address }]);
    const taken = await Promise.all(Array.from({ length: 6 }, () => repo.takeNextSend(owner, campaign.id)));
    expect(taken.filter(Boolean).length).toBe(1);
  });
});
