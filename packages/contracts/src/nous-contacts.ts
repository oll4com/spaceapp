import { getDomain } from "tldts";
import { z } from "zod";

// Nous «Επαφές» (operator 3/12, nous_msg:928678b24d964c59ac46a899, plan clipboard:D-VJNPQKyV41): the companies we had mail with, their
// addresses and the mail exchanged, read from the connected Gmail accounts (read only) plus the Startup programs and Investors registry.
export const NOUS_CONTACT_CATEGORIES = ["AI_PROVIDER", "CLOUD", "INVESTOR", "PROGRAM", "CUSTOMER", "VENDOR", "OTHER"] as const;
export type NousContactCategory = (typeof NOUS_CONTACT_CATEGORIES)[number];
export const NOUS_CONTACT_SOURCES = ["MAIL", "PROGRAMS", "INVESTORS", "MANUAL"] as const;
export type NousContactSource = (typeof NOUS_CONTACT_SOURCES)[number];

export interface NousContactCompany {
  id: string; name: string; category: NousContactCategory; pinned: boolean; note: string | null; source: NousContactSource;
  domains: string[];
  /** Addresses of people, and automatic (no-reply) addresses, with mail or added by hand. */
  people: number; automatic: number;
  messagesIn: number; messagesOut: number; lastAt: string | null;
  createdAt: string; updatedAt: string;
}
export interface NousContactAddress {
  address: string; name: string | null; role: string | null; note: string | null; companyId: string | null;
  automatic: boolean; manual: boolean; messagesIn: number; messagesOut: number; firstAt: string | null; lastAt: string | null;
}
export interface NousContactMessage {
  account: string; threadId: string; messageId: string; direction: "IN" | "OUT"; subject: string; from: string; sentAt: string;
}
export interface NousContactSyncAccount { account: string; lastSyncedAt: string | null; error: string | null; catchingUp: boolean }
export interface NousContactsListing { companies: NousContactCompany[]; sync: { running: boolean; accounts: NousContactSyncAccount[] } }
export interface NousContactCompanyView { company: NousContactCompany; addresses: NousContactAddress[] }
export interface NousContactMessagesPage { messages: NousContactMessage[]; next: string | null }

const text = (max: number) => z.string().trim().min(1).max(max);
const note = z.string().trim().max(4000).nullable();
export const nousContactDomainSchema = z.string().trim().toLowerCase().max(253).transform((value) => value.replace(/^@/, "").replace(/^www\./, ""))
  .refine((value) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(value), "A domain like anthropic.com is required");
export const nousContactAddressSchema = z.string().trim().toLowerCase().max(320).refine((value) => /^[^\s@]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(value), "An e-mail address is required");
export const nousContactCompanyCreateSchema = z.object({
  name: text(160), domains: z.array(nousContactDomainSchema).max(50).default([]), category: z.enum(NOUS_CONTACT_CATEGORIES).default("OTHER"), note: note.optional()
}).strict();
export const nousContactCompanyPatchSchema = z.object({
  name: text(160).optional(), category: z.enum(NOUS_CONTACT_CATEGORIES).optional(), pinned: z.boolean().optional(), note: note.optional()
}).strict();
export const nousContactDomainAddSchema = z.object({ domain: nousContactDomainSchema }).strict();
export const nousContactMergeSchema = z.object({ from: text(80) }).strict();
export const nousContactAddressCreateSchema = z.object({
  address: nousContactAddressSchema, name: text(160).nullable().optional(), role: text(160).nullable().optional(), companyId: text(80).nullable().optional(), note: note.optional()
}).strict();
export const nousContactAddressPatchSchema = z.object({
  address: nousContactAddressSchema, name: text(160).nullable().optional(), role: text(160).nullable().optional(), note: note.optional()
}).strict();
export const nousContactsQuerySchema = z.object({ q: z.string().trim().max(200).optional(), category: z.enum(NOUS_CONTACT_CATEGORIES).optional() });
export const nousContactMessagesQuerySchema = z.object({ address: nousContactAddressSchema, before: z.string().max(400).optional() });

/** Mailbox providers: an address there is a person, never a company domain. */
const FREE_MAIL = new Set(["gmail", "googlemail", "yahoo", "ymail", "hotmail", "outlook", "live", "msn", "icloud", "me", "mac", "aol", "proton", "protonmail", "pm", "gmx", "web", "mail", "yandex", "zoho",
  "tutanota", "tuta", "fastmail", "hey", "qq", "163", "126", "naver", "libero", "virgilio", "otenet", "windowslive", "rocketmail", "inbox", "seznam", "wp", "o2", "t-online", "orange", "free", "laposte",
  "btinternet", "comcast", "verizon", "att", "sbcglobal"]);
/** By the registrable domain's own name: gmail.com and yahoo.co.uk, not mail.anthropic.com. */
export const nousContactFreeMail = (domain: string) => FREE_MAIL.has(nousContactRegistrable(domain).split(".")[0]!);
/** Automatic senders (sign-in links, receipts robots, bounces): listed per company under «Αυτόματα», apart from people. */
const AUTOMATIC = new Set(["noreply", "donotreply", "mailerdaemon", "postmaster", "bounce", "bounces", "notification", "notifications", "notify", "automated", "autoconfirm"]);
export const nousContactAutomatic = (address: string) => {
  const parts = (address.toLowerCase().split("@")[0] ?? "").split(/[-+_.]/);
  return parts.some((_, end) => AUTOMATIC.has(parts.slice(0, end + 1).join("")));
};
export const nousContactDomainOf = (address: string): string => address.toLowerCase().split("@")[1] ?? "";
/** The registrable domain (mail.anthropic.com → anthropic.com); the host itself when it has no public suffix. */
export function nousContactRegistrable(host: string): string {
  const clean = host.toLowerCase().replace(/^www\./, "");
  return getDomain(clean) ?? clean;
}
/** The domain and each parent domain down to the registrable one: the lookup order of an address's company. */
export function nousContactDomainChain(domain: string): string[] {
  const registrable = nousContactRegistrable(domain);
  const chain: string[] = [];
  let current = domain.toLowerCase();
  while (current && current.length >= registrable.length) {
    chain.push(current);
    if (current === registrable) break;
    current = current.slice(current.indexOf(".") + 1);
  }
  return chain.length ? chain : [registrable];
}
/** A first name for a company found from mail: anthropic.com → Anthropic. */
export function nousContactNameFromDomain(domain: string): string {
  const label = nousContactRegistrable(domain).split(".")[0] ?? domain;
  return label.split("-").map((part) => part ? part[0]!.toUpperCase() + part.slice(1) : part).join(" ");
}
const AI = new Set(["anthropic.com", "claude.com", "claude.ai", "openai.com", "deepmind.com", "mistral.ai", "cohere.com", "x.ai", "groq.com", "deepseek.com", "perplexity.ai", "huggingface.co", "together.ai",
  "fireworks.ai", "replicate.com", "openrouter.ai", "elevenlabs.io", "stability.ai", "moonshot.ai", "kimi.ai", "minimax.io", "cerebras.ai", "sambanova.ai", "ai21.com", "nvidia.com"]);
const CLOUD = new Set(["amazonaws.com", "azure.com", "digitalocean.com", "hetzner.com", "ovhcloud.com", "ovh.com", "ovh.net", "scaleway.com", "vultr.com", "linode.com", "akamai.com", "alibabacloud.com",
  "cloudflare.com", "upcloud.com", "vercel.com", "netlify.com", "render.com", "fly.io", "railway.com", "railway.app"]);
/** A first category for a company found by Space; the operator changes it. */
export function nousContactCategoryGuess(domains: string[], source: NousContactSource): NousContactCategory {
  const own = domains.map(nousContactRegistrable);
  if (own.some((domain) => AI.has(domain))) return "AI_PROVIDER";
  if (own.some((domain) => CLOUD.has(domain))) return "CLOUD";
  return source === "INVESTORS" ? "INVESTOR" : source === "PROGRAMS" ? "PROGRAM" : "OTHER";
}
