// Plan clipboard:eGnPLOrIPPAU step 21 (46): the claims a post or proposal makes, and the scam signs of a client's text, are one typed answer of the model.
import { createHash } from "node:crypto";
import { FREELANCE_SCAM_SIGNALS, MARKETING_CLAIMS } from "@space/contracts";
import { z } from "zod";
import type { TextRead } from "./text-classifier.js";

/** The issue of a text the model did not read: it goes out only with the operator's approval, or after a later read. */
export const WORDING_NOT_CHECKED = "not-checked";
export const SCAM_NOT_CHECKED = "scam-not-checked";

const readList = async <K extends string>(read: TextRead | undefined, name: string, kinds: readonly [K, ...K[]], question: string, text: string): Promise<K[] | null> => {
  const answer = await read?.({ name, question, text, parse: z.object({ found: z.array(z.enum(kinds)) }) as unknown as z.ZodType<{ found: K[] }>,
    schema: { type: "object", additionalProperties: false, required: ["found"], properties: { found: { type: "array", items: { type: "string", enum: [...kinds] } } } } }).catch(() => null);
  return answer ? kinds.filter((kind) => answer.found.includes(kind)) : null;
};

const CLAIMS_QUESTION = "The text is a post or message about to be published in our name. List every absolute product claim it makes without a qualifier; an empty list when it makes none. "
  + "zero-latency: no latency at all. crosstalk: no cross-talk between sessions. instant: something happens instantly. sub-millisecond-bound: faster than a stated number of milliseconds (sub-50 ms). "
  + "hundred-percent: 100 % parity, isolation, reliability, uptime, compatibility, security and the like. speed-superlative: ultra-fast, blazing fast, lightning fast. zero-downtime: no downtime. "
  + "guarantee: something is guaranteed. exactly-once: exactly-once delivery or execution. seamless: something is seamless. never-lose: work or data is never lost or dropped. "
  + "latency-number: a measured latency, switching, loading or response time in milliseconds stated as fact, with no link to a measurement. "
  + "The same claim in another language counts. Never list a claim the text denies (\"no guarantee\"), quotes from someone else, or calls a target, goal, budget, estimate or unverified.";
export const readWording = (read: TextRead | undefined, text: string) => readList(read, "wording_claims", MARKETING_CLAIMS, CLAIMS_QUESTION, text);

export const OFF_PLATFORM_PAYMENT = "off-platform-payment";
const PAYMENT_QUESTION = "The text is a message about to be sent to a client on a freelance marketplace. off-platform-payment: it asks for, offers or accepts payment for our work outside the marketplace "
  + "(directly, by bank transfer, PayPal, crypto and the like, or to avoid the fee). An empty list when it does not, also when a payment service is only what we build or have built.";
/** The payment outside the platform a marketplace message takes (one entry or none); null when it was not read. */
export const readOffPlatformPayment = (read: TextRead | undefined, text: string): Promise<string[] | null> => readList(read, "off_platform_payment", [OFF_PLATFORM_PAYMENT], PAYMENT_QUESTION, text);

const SCAM_QUESTION = "The text is a job post or a client's message on a freelance marketplace. List every sign of a scam it shows; an empty list when it shows none. "
  + "move-to-messenger: it asks to talk or send something on Telegram, WhatsApp, WeChat, Skype or another messenger outside the platform (a bot, API or integration for a messenger that is the work itself is no sign). "
  + "unpaid-test: it wants a test, trial or sample done without pay. cheque-or-equipment: payment by cheque, buying equipment first, or gift cards. crypto-only: it pays only in cryptocurrency. "
  + "account-use: it wants to use, rent, borrow or share the freelancer's account.";
export const readScamSignals = (read: TextRead | undefined, text: string) => readList(read, "scam_signals", FREELANCE_SCAM_SIGNALS, SCAM_QUESTION, text);

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
/** The claims kept in a draft's `evidence.wording` for exactly this text; null when it was never read or the text changed since. */
export function keptWording(evidence: Record<string, unknown>, text: string): string[] | null {
  const kept = evidence.wording as { of?: unknown; claims?: unknown } | undefined;
  return kept?.of === hash(text) && Array.isArray(kept.claims) ? kept.claims as string[] : null;
}
/** The claims of a draft's text (and what `also` finds in it): the kept ones, else a new reading, which `keep` stores; `not-checked` when the model gave no answer. */
export async function wordingClaims(read: TextRead | undefined, evidence: Record<string, unknown>, text: string, keep: (wording: { of: string; claims: string[] }) => Promise<unknown>,
  also: typeof readOffPlatformPayment = async () => []): Promise<string[]> {
  const kept = keptWording(evidence, text);
  if (kept) return kept;
  const [wording, more] = await Promise.all([readWording(read, text), also(read, text)]);
  if (!wording || !more) return [WORDING_NOT_CHECKED];
  const claims = [...wording, ...more];
  await keep({ of: hash(text), claims });
  return claims;
}
