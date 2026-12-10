import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** Plan clipboard:coWUp-NOwDb6 step 1: a signed request older or newer than this is refused (Standard Webhooks and Stripe sign a timestamp). */
export const WEBHOOK_TIMESTAMP_TOLERANCE_S = 300;

export type WebhookSigning = "STANDARD" | "GITHUB" | "STRIPE";
type Headers = Record<string, string | string[] | undefined>;
/** ok: the sender's delivery id (null: the sender gave none, so no dedupe). */
export type WebhookCheck = { ok: true; deliveryId: string | null } | { ok: false };

const header = (headers: Headers, name: string) => { const value = headers[name]; return typeof value === "string" ? value : undefined; };
const sameBytes = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);
const fresh = (ts: string, nowSeconds: number) => /^\d{1,12}$/.test(ts) && Math.abs(nowSeconds - Number(ts)) <= WEBHOOK_TIMESTAMP_TOLERANCE_S;
const deliveryIdOf = (value: unknown) => typeof value === "string" && /^[\x21-\x7e]{1,200}$/.test(value) ? value : null;

/** A new secret, shown once: `whsec_` and 32 random bytes in base64 (the Standard Webhooks form; GitHub and Stripe use it as text). */
export const generateWebhookSecret = () => `whsec_${randomBytes(32).toString("base64")}`;

/** Standard Webhooks' key is the base64 after an optional `whsec_`; null when it is not base64. */
export function standardWebhookKey(secret: string): Buffer | null {
  const body = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  return /^[A-Za-z0-9+/]+={0,2}$/.test(body) && body.length % 4 === 0 ? Buffer.from(body, "base64") : null;
}

/** Standard Webhooks (Svix, Composio): `webhook-signature: v1,<base64> [v1,<base64>...]` is an HMAC-SHA256 of `<id>.<ts>.<body>`. */
export function verifyStandardWebhook(body: string, headers: Headers, secret: string, nowSeconds: number): WebhookCheck {
  const id = deliveryIdOf(header(headers, "webhook-id")), ts = header(headers, "webhook-timestamp") ?? "", key = standardWebhookKey(secret);
  if (!id || !key || !fresh(ts, nowSeconds)) return { ok: false };
  const expected = createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest();
  const ok = (header(headers, "webhook-signature") ?? "").split(" ").some((entry) => {
    const [version, signature] = entry.split(",");
    return version === "v1" && Boolean(signature) && sameBytes(Buffer.from(signature!, "base64"), expected);
  });
  return ok ? { ok: true, deliveryId: id } : { ok: false };
}

/** GitHub: `X-Hub-Signature-256: sha256=<hex>` of the body; GitHub signs no timestamp, so `X-GitHub-Delivery` dedupe is its replay guard. */
export function verifyGithubSignature(body: string, headers: Headers, secret: string): WebhookCheck {
  const signature = /^sha256=([0-9a-f]{64})$/.exec(header(headers, "x-hub-signature-256") ?? "")?.[1];
  if (!signature || !sameBytes(Buffer.from(signature, "hex"), createHmac("sha256", secret).update(body).digest())) return { ok: false };
  return { ok: true, deliveryId: deliveryIdOf(header(headers, "x-github-delivery")) };
}

/** Stripe: `Stripe-Signature: t=<unix>,v1=<hex>[,v1=...]` of `<t>.<body>` (as the gateway's verifyStripeSignature); the event id dedupes. */
export function verifyStripeWebhook(body: string, headers: Headers, secret: string, nowSeconds: number): WebhookCheck {
  const pairs = (header(headers, "stripe-signature") ?? "").split(",").map((part) => [part.slice(0, part.indexOf("=")).trim(), part.slice(part.indexOf("=") + 1).trim()]);
  const t = pairs.find(([name]) => name === "t")?.[1] ?? "";
  if (!fresh(t, nowSeconds)) return { ok: false };
  const expected = createHmac("sha256", secret).update(`${t}.${body}`).digest();
  if (!pairs.some(([name, value]) => name === "v1" && /^[0-9a-f]{64}$/.test(value!) && sameBytes(Buffer.from(value!, "hex"), expected))) return { ok: false };
  let id: unknown = null;
  try { id = (JSON.parse(body) as { id?: unknown } | null)?.id; } catch { /* a signed non-JSON body has no event id */ }
  return { ok: true, deliveryId: deliveryIdOf(id) };
}

export function verifyTaskWebhook(signing: WebhookSigning, body: string, headers: Headers, secret: string, nowSeconds: number): WebhookCheck {
  if (signing === "STANDARD") return verifyStandardWebhook(body, headers, secret, nowSeconds);
  if (signing === "GITHUB") return verifyGithubSignature(body, headers, secret);
  return verifyStripeWebhook(body, headers, secret, nowSeconds);
}
