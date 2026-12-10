import { createHmac, timingSafeEqual } from "node:crypto";
import type { ChannelInboundMessage } from "@space/contracts";

/**
 * Space Dots: WhatsApp Cloud API adapter (plan ProxdWUf5jYV step 4β).
 *
 * Meta subscribes the webhook with a GET carrying hub.verify_token, answered with hub.challenge only when the token matches.
 * Every POST is accepted only with X-Hub-Signature-256 (HMAC-SHA256 of the raw body with the app secret). WhatsApp chats
 * with a business number are one-to-one, so every message is a DIRECT conversation with its sender.
 */
export function verifyWhatsAppSignature(input: { rawBody: string; signature: string | undefined; appSecret: string }): boolean {
  if (!input.signature || !/^sha256=[a-f0-9]{64}$/.test(input.signature)) return false;
  const expected = `sha256=${createHmac("sha256", input.appSecret).update(input.rawBody).digest("hex")}`;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(input.signature));
}

/** The subscription handshake: the challenge to echo, or null when the mode or token is wrong. */
export function whatsAppChallenge(query: Record<string, unknown>, verifyToken: string): string | null {
  const token = typeof query["hub.verify_token"] === "string" ? query["hub.verify_token"] : "";
  const challenge = typeof query["hub.challenge"] === "string" ? query["hub.challenge"] : "";
  // Meta sends a number; anything else is refused, so the echo can never carry markup.
  if (query["hub.mode"] !== "subscribe" || !/^[\w-]{1,200}$/.test(challenge) || token.length !== verifyToken.length) return null;
  return timingSafeEqual(Buffer.from(token), Buffer.from(verifyToken)) ? challenge : null;
}

/** Text messages of a verified webhook payload; statuses, media and other types are ignored. One payload may carry several. */
export function parseWhatsAppWebhook(raw: string): ChannelInboundMessage[] {
  let body: Record<string, unknown>;
  try { body = JSON.parse(raw) as Record<string, unknown>; } catch { return []; }
  if (body.object !== "whatsapp_business_account" || !Array.isArray(body.entry)) return [];
  const messages: ChannelInboundMessage[] = [];
  for (const entry of body.entry as Array<Record<string, unknown>>) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes as Array<Record<string, unknown>> : []) {
      const value = (change?.field === "messages" ? change.value : null) as Record<string, unknown> | null;
      const phoneNumberId = (value?.metadata as { phone_number_id?: unknown } | undefined)?.phone_number_id;
      if (!value || typeof phoneNumberId !== "string" || !Array.isArray(value.messages)) continue;
      const contacts = Array.isArray(value.contacts) ? value.contacts as Array<{ wa_id?: unknown; profile?: { name?: unknown } }> : [];
      for (const item of value.messages as Array<Record<string, unknown>>) {
        const from = typeof item?.from === "string" && /^\d{5,20}$/.test(item.from) ? item.from : null;
        const id = typeof item?.id === "string" ? item.id.slice(0, 300) : null;
        const text = item?.type === "text" ? (item.text as { body?: unknown } | undefined)?.body : null;
        if (!from || !id || typeof text !== "string" || !text.trim()) continue;
        const name = contacts.find((contact) => contact.wa_id === from)?.profile?.name;
        messages.push({ provider: "WHATSAPP", tenantId: phoneNumberId.slice(0, 200), eventId: id, conversationId: from, threadKey: "direct",
          conversationKind: "DIRECT", externalUserId: from, replyAddress: from, displayName: typeof name === "string" ? name.slice(0, 200) : null,
          text: text.trim().slice(0, 8000), serviceUrl: null });
      }
    }
  }
  return messages;
}

export interface WhatsAppClient {
  /** Sends text to a WhatsApp number, split into WhatsApp's 4,096-character messages. */
  post(input: { to: string; text: string }): Promise<void>;
}

// shortcut: free-form text reaches a user only within 24 h of their last message (Meta's service window); proactive notices outside it need approved templates.
export function createWhatsAppClient(input: { accessToken: string; phoneNumberId: string; fetchImpl?: typeof fetch }): WhatsAppClient {
  const fetchImpl = input.fetchImpl ?? fetch;
  return {
    async post({ to, text }) {
      for (let start = 0; start < text.length; start += 4096) {
        const response = await fetchImpl(`https://graph.facebook.com/v21.0/${encodeURIComponent(input.phoneNumberId)}/messages`, {
          method: "POST", signal: AbortSignal.timeout(10_000),
          headers: { authorization: `Bearer ${input.accessToken}`, "content-type": "application/json" },
          body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to, type: "text", text: { body: text.slice(start, start + 4096), preview_url: false } })
        });
        if (!response.ok) {
          const body = await response.json().catch(() => ({})) as { error?: { message?: unknown } };
          throw new Error(`WhatsApp send failed: ${typeof body.error?.message === "string" ? body.error.message.slice(0, 120) : response.status}`);
        }
      }
    }
  };
}
