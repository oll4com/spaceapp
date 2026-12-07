// ExampleStore double opt-in (plan clipboard:g8S69Tp0HRwg 5c part A): subscribe only mails a link; confirm alone adds the member.
import { hkdfSync } from "node:crypto";
import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { InMemoryMailCampaignsRepository } from "@space/db";
import { createMailCampaignsService } from "../src/mail-campaigns/service.js";
import { mailSiteFeedKey } from "../src/mail-campaigns/site-feed.js";
import { optinToken, registerMailSiteOptin } from "../src/mail-campaigns/site-optin.js";
import type { MailTransports } from "../src/mail-campaigns/transports.js";
import { passingDns } from "./fixtures/mail-campaigns-dns.js";

const secret = "connector-key-of-the-test-with-enough-length";
const owner = "user:operator";

async function setup() {
  const repository = new InMemoryMailCampaignsRepository();
  const sent: Buffer[] = [];
  const transports = { for: () => ({ check: async () => "ok", send: async (raw: Buffer) => { sent.push(raw); return { providerId: "x" }; } }) } as unknown as MailTransports;
  const service = createMailCampaignsService({ repository, transports });
  const list = await repository.createList({ ownerUserId: owner, name: "ExampleStore newsletter subscribers", description: "", source: "MANUAL", consentBasis: "CONSENT" });
  const sender = await repository.createSender({ ownerUserId: owner, address: "info@examplestore.example", displayName: "ExampleStore", domain: "examplestore.example",
    config: { route: "SMTP", host: "smtp.brand.example", port: 465, username: "info@examplestore.example", vaultKeyId: "vault_key:abcdef12" }, replyTo: null, footerAddress: "ExampleStore",
    status: "ACTIVE", warmup: { stage: 0, since: "2026-12-01T00:00:00.000Z" }, caps: { perMinute: 1, perDay: 500 }, bulk: true, bulkNote: null, createdBy: "test" });
  await repository.upsertContacts(owner, [{ address: "someone@brand.example", name: "", attributes: {} }]); // the owner is found through its contacts
  const app = Fastify();
  registerMailSiteOptin(app, service, repository, secret, { listId: list.id, senderId: sender.id, dns: passingDns });
  const headers = { "x-space-site-key": mailSiteFeedKey(secret) };
  let ip = 0;
  const subscribe = (address: string, extra: Record<string, unknown> = {}, h: Record<string, string> = headers, remoteAddress = "192.0.2.110") => app.inject({ method: "POST", url: "/api/public/mail/subscribe",
    remoteAddress, headers: h, payload: { address, source: "examplestore.example/el/newsletter", textVersion: "nl-1", locale: "el", ipHash: `${(ip++).toString(16).padStart(16, "0")}`, ...extra } });
  const confirm = (token: string) => app.inject({ method: "POST", url: "/api/public/mail/confirm", remoteAddress: "192.0.2.110", headers, payload: { token } });
  const members = () => [...(repository as unknown as { members: Map<string, { listId: string; contactId: string; source: string; addedAt: string }> }).members.values()].filter((row) => row.listId === list.id);
  const tokenOf = (raw: Buffer) => {
    const body = raw.toString("ascii").split("\r\n\r\n")[1]!;
    return /\?t=([A-Za-z0-9_.-]+)/.exec(Buffer.from(body.replace(/\r\n/g, ""), "base64").toString("utf8"))![1]!;
  };
  return { repository, service, sent, app, subscribe, confirm, members, tokenOf };
}

describe("ExampleStore double opt-in", () => {
  it("refuses other servers, mails one UTF-8 link without adding anyone, and adds exactly one member on confirm", async () => {
    const t = await setup();
    expect((await t.subscribe("new@brand.example", {}, { "x-space-site-key": "x" })).statusCode).toBe(401);
    expect((await t.subscribe("new@brand.example", {}, { "x-space-site-key": mailSiteFeedKey(secret) }, "192.0.2.111")).statusCode).toBe(403);
    expect((await t.subscribe("new@brand.example", { source: "elsewhere" })).statusCode).toBe(400);

    expect((await t.subscribe("New@Brand.example")).json()).toEqual({ ok: true });
    await vi.waitFor(() => expect(t.sent).toHaveLength(1));
    expect(t.members()).toHaveLength(0);
    const raw = t.sent[0]!.toString("ascii");
    expect(raw).toContain("From: \"ExampleStore\" <info@examplestore.example>\r\n");
    expect(raw).toMatch(/^Subject: =\?UTF-8\?B\?/m);
    expect(raw).toContain("Content-Type: text/plain; charset=utf-8");
    const text = Buffer.from(raw.split("\r\n\r\n")[1]!.replace(/\r\n/g, ""), "base64").toString("utf8");
    expect(text).toContain("Αν δεν το ζητήσατε εσείς, αγνοήστε αυτό το μήνυμα");
    expect(text).toContain("Οδός Παραδείγματος 1, 00000 Πάτρα");
    expect(text).toContain("https://examplestore.example/el/newsletter/confirm/?t=");

    const token = t.tokenOf(t.sent[0]!);
    expect((await t.confirm(`${token}x`)).statusCode).toBe(400);
    expect((await t.confirm(token)).json()).toEqual({ ok: true });
    expect((await t.confirm(token)).json()).toEqual({ ok: true, already: true });
    expect(t.members()).toHaveLength(1);
    expect(t.members()[0]).toMatchObject({ source: "double opt-in: examplestore.example/el/newsletter" });
    expect(t.members()[0]!.addedAt).toBeTruthy();
    expect((await t.repository.getContact(owner, "new@brand.example"))!.attributes).toMatchObject({ optin_source: "examplestore.example/el/newsletter", optin_text: "nl-1" });
  });

  it("answers the same for every address but mails only those that may get one, at most once a day, three per IP an hour", async () => {
    const t = await setup();
    await t.repository.addSuppressions(owner, [{ pattern: "bounced@brand.example", reason: "HARD_BOUNCE", source: "test", note: "" }]);
    for (const address of ["x@example.invalid", "x@nomail.example", "bounced@brand.example", "once@brand.example", "once@brand.example"]) expect((await t.subscribe(address)).json()).toEqual({ ok: true });
    await vi.waitFor(() => expect(t.sent).toHaveLength(1));
    const ipHash = "abcdef0123456789";
    for (let n = 0; n < 3; n++) expect((await t.subscribe(`ip${n}@brand.example`, { ipHash })).statusCode).toBe(200);
    expect((await t.subscribe("ip4@brand.example", { ipHash })).statusCode).toBe(429);
  });

  it("lifts the person's own UNSUBSCRIBE only on confirm; a hard bounce never; an expired link does nothing", async () => {
    const t = await setup();
    const [left] = await t.repository.upsertContacts(owner, [{ address: "left@brand.example", name: "", attributes: {} }]);
    await t.repository.updateContactHealth(owner, left!.id, { health: "UNSUBSCRIBED", reasons: ["unsubscribed"] });
    await t.repository.addSuppressions(owner, [{ pattern: "left@brand.example", reason: "UNSUBSCRIBE", source: "test", note: "" },
      { pattern: "bounced@brand.example", reason: "HARD_BOUNCE", source: "test", note: "" }]);
    await t.subscribe("left@brand.example");
    await vi.waitFor(() => expect(t.sent).toHaveLength(1));
    expect((await t.repository.suppressedAmong(owner, ["left@brand.example"])).size).toBe(1); // nothing lifted before the click
    expect((await t.confirm(t.tokenOf(t.sent[0]!))).json()).toEqual({ ok: true });
    expect((await t.repository.suppressedAmong(owner, ["left@brand.example"])).size).toBe(0);
    expect((await t.repository.getContact(owner, "left@brand.example"))!.health).toBe("UNKNOWN");

    const key = Buffer.from(hkdfSync("sha256", Buffer.from(secret, "utf8"), Buffer.from("space-mail-campaigns"), Buffer.from("optin-confirm"), 32));
    const forged = (a: string, e: number) => optinToken(key, { a, s: "examplestore.example/newsletter", v: "nl-1", l: "en", e });
    expect((await t.confirm(forged("bounced@brand.example", Date.now() + 60_000))).statusCode).toBe(409);
    expect((await t.confirm(forged("late@brand.example", Date.now() - 1))).statusCode).toBe(400);
    expect(t.members()).toHaveLength(1);
  });

  it("keeps the 7-bit password reset mail as it was", async () => {
    const t = await setup();
    const sender = (await t.repository.listSenders(owner))[0]!;
    await t.service.sendTransactional(owner, sender.id, { to: "a@brand.example", subject: "Reset", text: "Open\nnow" });
    expect(t.sent[0]!.toString("ascii")).toMatch(/^From: SpaceApp <info@examplestore.example>\r\n[\s\S]*Content-Transfer-Encoding: 7bit\r\n\r\nOpen\r\nnow$/);
    await expect(t.service.sendTransactional(owner, sender.id, { to: "a@brand.example", subject: "Γεια", text: "x" })).rejects.toThrow(/plain ASCII/);
  });
});
