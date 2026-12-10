import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { WEBHOOK_TIMESTAMP_TOLERANCE_S, generateWebhookSecret, verifyGithubSignature, verifyStandardWebhook, verifyStripeWebhook } from "../src/webhook-signatures.js";

// Plan clipboard:coWUp-NOwDb6 step 1: the signed task webhooks.
const now = 1_900_000_000, body = '{"id":"evt_1","type":"push"}';
const hmac = (key: string | Buffer, data: string) => createHmac("sha256", key).update(data);

describe("webhook signatures", () => {
  it("Standard Webhooks: v1 list over id.ts.body with the base64 key, inside the window only", () => {
    const secret = generateWebhookSecret();
    expect(secret).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/);
    const key = Buffer.from(secret.slice(6), "base64");
    const sign = (ts: number, data = body) => `v1,${hmac(key, `msg_1.${ts}.${data}`).digest("base64")}`;
    const headers = (ts: number, signature: string) => ({ "webhook-id": "msg_1", "webhook-timestamp": String(ts), "webhook-signature": signature });
    expect(verifyStandardWebhook(body, headers(now, sign(now)), secret, now)).toEqual({ ok: true, deliveryId: "msg_1" });
    // Several signatures (key rotation on the sender's side): one match is enough; the prefix is optional.
    expect(verifyStandardWebhook(body, headers(now, `v1,${Buffer.alloc(32).toString("base64")} ${sign(now)}`), secret.slice(6), now).ok).toBe(true);
    expect(verifyStandardWebhook(`${body} `, headers(now, sign(now)), secret, now).ok).toBe(false);
    expect(verifyStandardWebhook(body, headers(now, sign(now)), generateWebhookSecret(), now).ok).toBe(false);
    const old = now - WEBHOOK_TIMESTAMP_TOLERANCE_S - 1;
    expect(verifyStandardWebhook(body, headers(old, sign(old)), secret, now).ok).toBe(false);
    expect(verifyStandardWebhook(body, { ...headers(now, sign(now)), "webhook-id": undefined }, secret, now).ok).toBe(false);
    expect(verifyStandardWebhook(body, headers(now, "v1,short"), secret, now).ok).toBe(false);
    expect(verifyStandardWebhook(body, headers(now, sign(now).replace("v1,", "v2,")), secret, now).ok).toBe(false);
  });

  it("GitHub: sha256=<hex> of the body, the delivery header as the id", () => {
    const signature = `sha256=${hmac("gh-secret-123456", body).digest("hex")}`;
    expect(verifyGithubSignature(body, { "x-hub-signature-256": signature, "x-github-delivery": "d-1" }, "gh-secret-123456")).toEqual({ ok: true, deliveryId: "d-1" });
    expect(verifyGithubSignature(body, { "x-hub-signature-256": signature }, "gh-secret-123456")).toEqual({ ok: true, deliveryId: null });
    expect(verifyGithubSignature(body, { "x-hub-signature-256": signature }, "other-secret-123")).toEqual({ ok: false });
    expect(verifyGithubSignature(body, { "x-hub-signature-256": signature.toUpperCase() }, "gh-secret-123456")).toEqual({ ok: false });
    expect(verifyGithubSignature(body, {}, "gh-secret-123456")).toEqual({ ok: false });
  });

  it("Stripe: t=,v1= of t.body within the window, the event id as the delivery id", () => {
    const sign = (t: number) => `t=${t},v1=${hmac("whsec_stripe_abc", `${t}.${body}`).digest("hex")}`;
    expect(verifyStripeWebhook(body, { "stripe-signature": sign(now) }, "whsec_stripe_abc", now)).toEqual({ ok: true, deliveryId: "evt_1" });
    expect(verifyStripeWebhook(body, { "stripe-signature": `${sign(now)},v1=${"0".repeat(64)}` }, "whsec_stripe_abc", now).ok).toBe(true);
    expect(verifyStripeWebhook(body, { "stripe-signature": sign(now - 301) }, "whsec_stripe_abc", now).ok).toBe(false);
    expect(verifyStripeWebhook(body, { "stripe-signature": sign(now) }, "whsec_other", now).ok).toBe(false);
    expect(verifyStripeWebhook("not json", { "stripe-signature": `t=${now},v1=${hmac("whsec_stripe_abc", `${now}.not json`).digest("hex")}` }, "whsec_stripe_abc", now))
      .toEqual({ ok: true, deliveryId: null });
  });
});
