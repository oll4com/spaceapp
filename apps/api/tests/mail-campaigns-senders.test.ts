// Mail Campaigns senders (plan clipboard:IJ2ovfLg1Lbw, step 4): the SMTP submission client against a fake server, the Workspace
// delegation token (a JWT whose signature the fake token endpoint checks), and the sender rules: consumer Gmail is never bulk by
// default, only our own SMTP host, a check (no mail) makes a sender ACTIVE, nothing reaches a third party.
import { createVerify, generateKeyPairSync } from "node:crypto";
import { createServer, type NetConnectOpts } from "node:net";
import type { ConnectionOptions } from "node:tls";
import { describe, expect, it, vi } from "vitest";
import { mailSenderCreateSchema } from "@space/contracts";
import { InMemoryMailCampaignsRepository } from "@space/db";
import { createMailCampaignsService } from "../src/mail-campaigns/service.js";
import { SmtpError, smtpCheck, smtpSubmit } from "../src/mail-campaigns/smtp.js";
import { createDelegatedTokens, type MailTransports } from "../src/mail-campaigns/transports.js";
import { stubMailSite } from "./fixtures/mail-campaigns-dns.js";
import { fakeSmtp } from "./fixtures/fake-smtp.js";

// The client only dials 465 and 587: a test points those at its local server.
const dial = vi.hoisted(() => ({ port: 0 }));
vi.mock("node:net", async (original) => { const net = await original<typeof import("node:net")>(); return { ...net, connect: (options: NetConnectOpts, done: () => void) => net.connect(dial.port ? { host: "127.0.0.1", port: dial.port } : options, done) }; });
vi.mock("node:tls", async (original) => { const tls = await original<typeof import("node:tls")>(); return { ...tls, connect: (options: ConnectionOptions, done: () => void) => tls.connect(options.socket ? options : { ...options, host: "127.0.0.1", port: dial.port }, done) }; });

stubMailSite();

const happy = (line: string) => line.startsWith("EHLO") ? "250-fake\r\n250-AUTH LOGIN PLAIN\r\n250 SIZE 10000000\r\n" : line.startsWith("QUIT") ? "221 bye\r\n" : line.startsWith("AUTH") ? "235 ok\r\n" : "250 ok\r\n";

describe("SMTP submission", () => {
  it("signs in, submits one dot-stuffed message and quits", async () => {
    const fake = await fakeSmtp(happy);
    try {
      const options = { host: "127.0.0.1", port: fake.port as 465, username: "news@brand.example", password: "pw", heloName: "smtp.brand.example", plainForTests: true };
      expect(await smtpCheck(options)).toContain("Signed in");
      const sent = await smtpSubmit(options, { from: "news@brand.example", to: "a@shop.example" }, Buffer.from("Subject: x\n\n.leading dot\nend\n"));
      expect(sent.providerId).toContain("queued as ABC123");
      expect(fake.lines).toContain(`AUTH PLAIN ${Buffer.from("\0news@brand.example\0pw").toString("base64")}`);
      expect(fake.lines).toContain("MAIL FROM:<news@brand.example>");
      expect(fake.lines).toContain("RCPT TO:<a@shop.example>");
      expect(fake.lines.find((line) => line.startsWith("DATA:"))).toBe("DATA:Subject: x\n\n..leading dot\nend\n");
      await expect(smtpSubmit(options, { from: "news@brand.example", to: "a@x.example>\r\nRCPT TO:<b@y.example" }, Buffer.from("x"))).rejects.toThrow(/envelope/i);
    } finally { await fake.close(); }
  });
  it("reuses one signed-in session for back-to-back mails (RSET between), and opens a fresh one when the server ended it (4/12)", async () => {
    let dropRset = false;
    const fake = await fakeSmtp((line) => line === "RSET" && dropRset ? (dropRset = false, "421 4.4.2 idle too long\r\n") : happy(line));
    try {
      const options = { host: "127.0.0.1", port: fake.port as 465, username: "reuse@brand.example", password: "pw", heloName: "h", plainForTests: true };
      for (const to of ["a@x.example", "b@x.example", "c@x.example"]) await smtpSubmit(options, { from: "reuse@brand.example", to }, Buffer.from("x"));
      expect(fake.lines.filter((line) => line.startsWith("AUTH"))).toHaveLength(1);
      expect(fake.lines.filter((line) => line === "RSET")).toHaveLength(2);
      expect(fake.lines.filter((line) => line.startsWith("DATA:"))).toHaveLength(3);
      dropRset = true;
      await smtpSubmit(options, { from: "reuse@brand.example", to: "d@x.example" }, Buffer.from("x"));
      expect(fake.lines.filter((line) => line.startsWith("AUTH"))).toHaveLength(2);
      expect(fake.lines.filter((line) => line === "RCPT TO:<d@x.example>")).toHaveLength(1);
      expect(fake.lines.filter((line) => line.startsWith("DATA:"))).toHaveLength(4);
    } finally { await fake.close(); }
  });
  it("gives up within timeoutMs on a server that goes silent in the TLS handshake, on 465 and after STARTTLS (23/12)", async () => {
    const options = { host: "smtp.brand.example", username: "u", password: "p", heloName: "h", timeoutMs: 200 };
    const silent = createServer((socket) => { socket.on("error", () => undefined).resume(); });
    await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
    const fake = await fakeSmtp((line) => line.startsWith("EHLO") ? "250-fake\r\n250 STARTTLS\r\n" : line === "STARTTLS" ? "220 go\r\n" : null);
    try {
      dial.port = (silent.address() as { port: number }).port;
      await expect(smtpCheck({ ...options, port: 465 })).rejects.toThrow("did not answer within 0.2 s");
      dial.port = fake.port;
      await expect(smtpCheck({ ...options, port: 587 })).rejects.toThrow("did not answer within 0.2 s");
      expect(fake.lines).toContain("STARTTLS");
    } finally { dial.port = 0; await fake.close(); await new Promise((resolve) => silent.close(resolve)); }
  });
  it("answers a refused recipient as permanent and a busy server as transient", async () => {
    for (const [code, permanent] of [[550, true], [451, false]] as const) {
      const fake = await fakeSmtp((line) => line.startsWith("RCPT") ? `${code} no\r\n` : happy(line));
      try {
        const error = await smtpSubmit({ host: "127.0.0.1", port: fake.port as 465, username: "u", password: "p", heloName: "h", plainForTests: true }, { from: "a@brand.example", to: "b@x.example" }, Buffer.from("x")).catch((caught) => caught);
        expect(error).toBeInstanceOf(SmtpError);
        expect([error.code, error.permanent, error.stage]).toEqual([code, permanent, "RCPT TO"]);
        for (let tries = 0; tries < 50 && fake.lines.at(-1) !== "QUIT"; tries += 1) await new Promise((resolve) => setTimeout(resolve, 10));
        expect(fake.lines.at(-1)).toBe("QUIT");
      } finally { await fake.close(); }
    }
  });
});

describe("Workspace delegation token", () => {
  it("signs an RS256 assertion for the subject with the send and read scopes, and caches the token", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const key = JSON.stringify({ type: "service_account", client_email: "robot@project.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }), token_uri: "https://oauth2.googleapis.com/token" });
    const calls: Array<Record<string, unknown>> = [];
    const fetchImpl = (async (_url: string, init: { body: URLSearchParams }) => {
      const assertion = init.body.get("assertion")!;
      const [header, claims, signature] = assertion.split(".");
      expect(createVerify("RSA-SHA256").update(`${header}.${claims}`).verify(publicKey, Buffer.from(signature!, "base64url"))).toBe(true);
      calls.push(JSON.parse(Buffer.from(claims!, "base64url").toString()));
      return new Response(JSON.stringify({ access_token: "tok", expires_in: 3600 }), { status: 200 });
    }) as unknown as typeof fetch;
    const tokens = createDelegatedTokens(fetchImpl, () => 1_800_000_000_000);
    expect(await tokens(key, "info@example.invalid")).toBe("tok");
    expect(await tokens(key, "info@example.invalid")).toBe("tok");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ iss: "robot@project.iam.gserviceaccount.com", sub: "info@example.invalid", aud: "https://oauth2.googleapis.com/token",
      scope: "https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly" });
    await expect(tokens(JSON.stringify({ type: "service_account", client_email: "x", private_key: "y", token_uri: "https://evil.example/token" }), "info@example.invalid")).rejects.toThrow(/not a Google service-account/);
  });
});

describe("senders", () => {
  const base = { displayName: "example.invalid", footerAddress: "example.invalid, Athens" };
  function setup(check: () => Promise<string>) {
    const sent: unknown[] = [];
    const transports = { for: () => ({ check, send: async (...args: unknown[]) => { sent.push(args); return { providerId: "x" }; } }) } as unknown as MailTransports;
    return { service: createMailCampaignsService({ repository: new InMemoryMailCampaignsRepository(), transports }), sent };
  }
  it("keeps consumer Gmail out of bulk, refuses foreign relays and other domains' mailboxes", async () => {
    const { service } = setup(async () => "ok");
    const gmail = await service.createSender("user:o", mailSenderCreateSchema.parse({ ...base, address: "someone@gmail.com", config: { route: "GMAIL_CONNECTOR", account: "someone@gmail.com" } }), "test");
    expect(gmail).toMatchObject({ status: "SETUP", bulk: false, warmup: { stage: 0 } });
    expect(gmail.bulkNote).toMatch(/500/);
    await expect(service.createSender("user:o", mailSenderCreateSchema.parse({ ...base, address: "news@brand.example", config: { route: "SMTP", host: "smtp.sendgrid.net", port: 465, username: "u", vaultKeyId: "vault_key:abcdef12" } }), "test"))
      .rejects.toThrow(/EXTERNAL decision/);
    await expect(service.createSender("user:o", mailSenderCreateSchema.parse({ ...base, address: "sales@example.invalid", config: { route: "GMAIL_DELEGATED", subject: "info@brand.example", vaultKeyId: "vault_key:abcdef12" } }), "test"))
      .rejects.toThrow(/own domain/);
    expect(await service.senders("user:o")).toHaveLength(1);
  });
  it("activates a sender only through a passing check, which sends nothing", async () => {
    let pass = false;
    const { service, sent } = setup(async () => { if (!pass) throw new Error("535 authentication failed"); return "Signed in."; });
    const sender = await service.createSender("user:o", mailSenderCreateSchema.parse({ ...base, address: "news@brand.example", config: { route: "SMTP", host: "smtp.brand.example", port: 465, username: "news@brand.example", vaultKeyId: "vault_key:abcdef12" } }), "test");
    expect(sender.bulk).toBe(true);
    await expect(service.updateSender("user:o", sender.id, { status: "ACTIVE" })).rejects.toThrow(/check/);
    await expect(service.checkSender("user:o", sender.id)).rejects.toThrow(/535/);
    expect((await service.senders("user:o"))[0]!.status).toBe("SETUP");
    pass = true;
    expect((await service.checkSender("user:o", sender.id)).sender.status).toBe("ACTIVE");
    expect((await service.updateSender("user:o", sender.id, { status: "PAUSED" }))!.status).toBe("PAUSED");
    expect(sent).toEqual([]);
  });
  it("nous_msg:832a500e: a new Vault key sets an ACTIVE sender back to SETUP (its campaigns pause) until its check passes", async () => {
    const { service } = setup(async () => "Signed in.");
    const smtp = await service.createSender("user:o", mailSenderCreateSchema.parse({ ...base, address: "news@brand.example", config: { route: "SMTP", host: "smtp.brand.example", port: 465, username: "news@brand.example", vaultKeyId: "vault_key:abcdef12", dkim: { selector: "space", vaultKeyId: "vault_key:dkim0001" } } }), "test");
    await service.checkSender("user:o", smtp.id);
    expect(await service.updateSender("user:o", smtp.id, { vaultKeyId: "vault_key:exampleVaultKey0000011" })).toMatchObject({ status: "SETUP", // gitleaks:allow
      config: { route: "SMTP", vaultKeyId: "vault_key:exampleVaultKey0000011", dkim: { vaultKeyId: "vault_key:dkim0001" } } }); // gitleaks:allow
    expect((await service.checkSender("user:o", smtp.id)).sender.status).toBe("ACTIVE");
    // The same key again is no change; a pause asked with a new key stays a pause.
    expect((await service.updateSender("user:o", smtp.id, { vaultKeyId: "vault_key:exampleVaultKey0000011" }))!.status).toBe("ACTIVE"); // gitleaks:allow
    expect((await service.updateSender("user:o", smtp.id, { status: "PAUSED", vaultKeyId: "vault_key:other001" }))!.status).toBe("PAUSED");
  });
  it("sends one transactional plain-text mail only through the owner's ACTIVE sender (Forgot password)", async () => {
    const { service, sent } = setup(async () => "Signed in.");
    const sender = await service.createSender("user:o", mailSenderCreateSchema.parse({ ...base, address: "news@brand.example", config: { route: "SMTP", host: "smtp.brand.example", port: 465, username: "news@brand.example", vaultKeyId: "vault_key:abcdef12" } }), "test");
    const mail = { to: "owner@brand.example", subject: "Reset your SpaceApp password", text: "Open https://space.example/#password-reset=abc\nonce." };
    await expect(service.sendTransactional("user:o", sender.id, mail)).rejects.toThrow(/cannot send/);
    await service.checkSender("user:o", sender.id);
    await expect(service.sendTransactional("user:other", sender.id, mail)).rejects.toThrow(/cannot send/);
    await expect(service.sendTransactional("user:o", sender.id, { ...mail, to: "a@b.example\r\nBcc: x@y.example" })).rejects.toThrow(/plain ASCII/);
    await service.sendTransactional("user:o", sender.id, mail);
    const [raw, envelope] = sent[0] as [Buffer, { from: string; to: string }];
    expect(envelope).toEqual({ from: "news@brand.example", to: "owner@brand.example" });
    expect(raw.toString("ascii")).toMatch(/Content-Transfer-Encoding: 7bit\r\n\r\nOpen https:\/\/space\.example\/#password-reset=abc\r\nonce\.$/);
  });
});
