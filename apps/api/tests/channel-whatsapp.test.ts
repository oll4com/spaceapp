import { createHmac } from "node:crypto";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createWhatsAppClient, parseWhatsAppWebhook, verifyWhatsAppSignature, whatsAppChallenge } from "../src/channel-whatsapp.js";
import { registerDotChannelRoutes, type DotChannelService } from "../src/dot-channels.js";

const appSecret = "whatsapp-app-secret";
const sign = (body: string, key = appSecret) => `sha256=${createHmac("sha256", key).update(body).digest("hex")}`;
const payload = (messages: unknown[], extra: Record<string, unknown> = {}) => JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "waba-1", changes: [{ field: "messages",
  value: { messaging_product: "whatsapp", metadata: { display_phone_number: "15550001111", phone_number_id: "pn-1" }, contacts: [{ wa_id: "306900000000", profile: { name: "Maria" } }],
    messages, ...extra } }] }] });
const text = (body: string, id = "wamid.1") => ({ from: "306900000000", id, timestamp: "1760000000", type: "text", text: { body } });

describe("WhatsApp requests", () => {
  it("accepts only the app secret's signature over the exact body", () => {
    const body = payload([text("hi")]);
    expect(verifyWhatsAppSignature({ rawBody: body, signature: sign(body), appSecret })).toBe(true);
    expect(verifyWhatsAppSignature({ rawBody: `${body} `, signature: sign(body), appSecret })).toBe(false);
    expect(verifyWhatsAppSignature({ rawBody: body, signature: sign(body, "other"), appSecret })).toBe(false);
    expect(verifyWhatsAppSignature({ rawBody: body, signature: undefined, appSecret })).toBe(false);
    expect(verifyWhatsAppSignature({ rawBody: body, signature: "sha256=short", appSecret })).toBe(false);
  });

  it("answers the subscription only with the right verify token", () => {
    const query = { "hub.mode": "subscribe", "hub.verify_token": "token-1", "hub.challenge": "1158201444" };
    expect(whatsAppChallenge(query, "token-1")).toBe("1158201444");
    expect(whatsAppChallenge({ ...query, "hub.verify_token": "token-2" }, "token-1")).toBeNull();
    expect(whatsAppChallenge({ ...query, "hub.verify_token": "tok" }, "token-1")).toBeNull();
    expect(whatsAppChallenge({ ...query, "hub.mode": "unsubscribe" }, "token-1")).toBeNull();
    expect(whatsAppChallenge({ "hub.mode": "subscribe", "hub.challenge": "1" }, "token-1")).toBeNull();
    expect(whatsAppChallenge({ ...query, "hub.challenge": "<script>alert(1)</script>" }, "token-1")).toBeNull();
  });

  it("reads text messages as direct conversations and ignores statuses, media and other objects", () => {
    expect(parseWhatsAppWebhook(payload([text("  Orbit: hello ")]))).toEqual([{ provider: "WHATSAPP", tenantId: "pn-1", eventId: "wamid.1", conversationId: "306900000000",
      threadKey: "direct", conversationKind: "DIRECT", externalUserId: "306900000000", replyAddress: "306900000000", displayName: "Maria", text: "Orbit: hello", serviceUrl: null }]);
    expect(parseWhatsAppWebhook(payload([text("a", "wamid.1"), text("b", "wamid.2")])).map((item) => item.eventId)).toEqual(["wamid.1", "wamid.2"]);
    expect(parseWhatsAppWebhook(payload([{ from: "306900000000", id: "wamid.3", type: "image", image: { id: "m1" } }]))).toEqual([]);
    expect(parseWhatsAppWebhook(payload([text("   ")]))).toEqual([]);
    expect(parseWhatsAppWebhook(payload([{ ...text("x"), from: "not-a-number" }]))).toEqual([]);
    expect(parseWhatsAppWebhook(JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages",
      value: { metadata: { phone_number_id: "pn-1" }, statuses: [{ id: "wamid.1", status: "read" }] } }] }] }))).toEqual([]);
    expect(parseWhatsAppWebhook(JSON.stringify({ object: "page", entry: [] }))).toEqual([]);
    expect(parseWhatsAppWebhook("not json")).toEqual([]);
  });

  it("sends text through the Cloud API, split at 4,096 characters, and reports Meta's error", async () => {
    const fetchImpl = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => new Response("{}"));
    await createWhatsAppClient({ accessToken: "tok", phoneNumberId: "pn-1", fetchImpl: fetchImpl as unknown as typeof fetch }).post({ to: "306900000000", text: "x".repeat(5000) });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("https://graph.facebook.com/v21.0/pn-1/messages");
    expect(init?.headers).toMatchObject({ authorization: "Bearer tok" });
    expect(JSON.parse(String(init?.body))).toMatchObject({ messaging_product: "whatsapp", to: "306900000000", type: "text", text: { body: "x".repeat(4096), preview_url: false } });
    const failing = vi.fn(async () => new Response(JSON.stringify({ error: { message: "Re-engagement message" } }), { status: 400 }));
    await expect(createWhatsAppClient({ accessToken: "tok", phoneNumberId: "pn-1", fetchImpl: failing as unknown as typeof fetch }).post({ to: "1", text: "hi" }))
      .rejects.toThrow("WhatsApp send failed: Re-engagement message");
  });
});

describe("WhatsApp webhook route", () => {
  const apps: ReturnType<typeof Fastify>[] = [];
  afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())); });
  const base = { routeOptions: {}, authenticatedOwner: async () => "user:1", verifySlack: null, parseSlack: () => ({ kind: "ignored" as const, reason: "" }),
    verifyTeams: null, parseTeams: () => null, log: vi.fn() };

  it("stays off until configured", async () => {
    const app = Fastify(); apps.push(app);
    registerDotChannelRoutes(app, { handleInbound: vi.fn() } as unknown as DotChannelService, base);
    expect((await app.inject({ method: "GET", url: "/api/channels/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=t&hub.challenge=1" })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: "/api/channels/whatsapp/webhook", payload: "{}", headers: { "content-type": "application/json" } })).statusCode).toBe(404);
  });

  it("verifies the subscription and the raw body, then hands each message to the Dots", async () => {
    const app = Fastify(); apps.push(app);
    const handleInbound = vi.fn(async () => undefined);
    registerDotChannelRoutes(app, { handleInbound } as unknown as DotChannelService, { ...base, whatsapp: { parse: parseWhatsAppWebhook,
      verify: (rawBody, signature) => verifyWhatsAppSignature({ rawBody, signature, appSecret }), challenge: (query) => whatsAppChallenge(query, "token-1") } });
    const get = (token: string) => app.inject({ method: "GET", url: `/api/channels/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=987` });
    const ok = await get("token-1");
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toBe("987");
    expect((await get("wrong-1")).statusCode).toBe(403);
    const body = payload([text("link ABCD-EFGH")]);
    const post = (signature: string) => app.inject({ method: "POST", url: "/api/channels/whatsapp/webhook", payload: body,
      headers: { "content-type": "application/json", "x-hub-signature-256": signature } });
    expect((await post(sign(body, "wrong"))).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/api/channels/whatsapp/webhook", payload: body, headers: { "content-type": "application/json" } })).statusCode).toBe(401);
    expect(handleInbound).not.toHaveBeenCalled();
    expect((await post(sign(body))).statusCode).toBe(200);
    expect(handleInbound).toHaveBeenCalledWith(expect.objectContaining({ provider: "WHATSAPP", eventId: "wamid.1", text: "link ABCD-EFGH" }));
  });
});
