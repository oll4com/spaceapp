import { z } from "zod";
import { getDomain, parse } from "tldts";
import { webUrlWithoutCredentials } from "./link-rules.js";

/** Registrable domain, including private suffixes: tenant sites must not collapse into their hosting provider. */
export function siteSigninDomain(value: string): string {
  const url = new URL(value.includes("://") ? value : `https://${value}`);
  if (!webUrlWithoutCredentials(url, true)) throw new Error("A public site domain is required");
  const domain = getDomain(url.hostname, { allowPrivateDomains: true });
  if (!domain) throw new Error("A public site domain is required");
  return domain.toLowerCase();
}
/** A host whose suffix is a real public suffix (ICANN or private list), lower-case without "www."; null for unit, file and local names. */
export function publicSiteHost(host: string): string | null {
  const parsed = parse(host.toLowerCase(), { allowPrivateDomains: true });
  return parsed.domain && !parsed.isIp && (parsed.isIcann || parsed.isPrivate) ? parsed.hostname!.replace(/^www\./, "") : null;
}
/**
 * The key of a site's sign-in record: its registrable domain, or host:port for a service on its own port. 12/11: Space
 * (spaceapp.example:4911) and the Hestia panel (example.invalid) shared one "oll4.com" recipe and each overwrote the other's.
 */
export function siteSigninKey(value: string): string {
  const domain = siteSigninDomain(value);
  const url = new URL(value.includes("://") ? value : `https://${value}`);
  return url.port ? `${url.hostname.toLowerCase().replace(/^www\./, "")}:${url.port}` : domain;
}
/** SAP SuccessFactors: every company's candidate accounts live on the same few hosts; only `?company=` in the address tells them apart. */
export const SHARED_COMPANY_SITES = new Set(["successfactors.com", "successfactors.eu", "sapsf.com", "sapsf.eu"]);
/** The company a shared-host page belongs to (its own accounts, so its own sign-in record), or null for any other page or address. */
export function siteSigninCompany(value: string): string | null {
  try {
    const company = SHARED_COMPANY_SITES.has(siteSigninDomain(value)) ? new URL(value.includes("://") ? value : `https://${value}`).searchParams.get("company") : null;
    // format: id-prefix
    return company && /^[\w-]{1,100}$/.test(company) ? company.toUpperCase() : null;
  } catch { return null; }
}
export const siteSigninKeySchema = z.object({
  site: z.string().trim().min(1).max(2000).transform((value, ctx) => {
    try { return siteSigninKey(value); } catch { ctx.addIssue({ code: "custom", message: "Use a public site domain or http(s) URL without credentials" }); return z.NEVER; }
  }), accountLabel: z.string().trim().min(1).max(100).default("main")
}).strict();
const text = (max: number) => z.string().trim().max(max).nullable().optional();
export const siteSigninFieldsSchema = z.object({
  method: z.enum(["GOOGLE", "APPLE", "LINKEDIN", "GITHUB", "MICROSOFT", "VAULT_LOGIN", "EMAIL_CODE", "OTHER"]).optional(),
  googleAccountEmail: z.email().max(320).nullable().optional(), browserProfileId: text(200), siteAccountEmail: z.email().max(320).nullable().optional(),
  // format: id-prefix
  username: text(320), vaultHandle: z.string().regex(/^vault_(?:item|pending|key):[a-zA-Z0-9_-]+$/).max(200).nullable().optional(),
  mailbox: text(500), mfa: text(200), notes: text(500)
}).strict();
export const siteSigninRecordSchema = siteSigninKeySchema.extend(siteSigninFieldsSchema.shape).extend({
  outcome: z.enum(["SUCCESS", "FAILURE", "CHANGED", "PENDING", "CODE_REQUESTED", "COOLDOWN"]), reason: text(500),
  retryAfter: z.iso.datetime({offset: true}).nullable().optional()
}).strict();
export type SiteSigninInput = z.infer<typeof siteSigninRecordSchema>;
export interface SiteSigninEvent { at: string; by: string; outcome: SiteSigninInput["outcome"]; changes: Partial<z.infer<typeof siteSigninFieldsSchema>>; reason: string | null }
export interface SiteSignin extends z.infer<typeof siteSigninFieldsSchema> {
  site: string; accountLabel: string; method: NonNullable<SiteSigninInput["method"]>;
  lastSuccessAt: string | null; lastSuccessBy: string | null; successCount: number;
  lastFailureAt: string | null; lastFailureReason: string | null;
  pendingAttempt: { at: string; by: string; method?: NonNullable<SiteSigninInput["method"]>; vaultHandle: string | null; browserProfileId: string | null; usernameLabel: string | null } | null;
  codeRequest?: { at: string; by: string } | null; cooldownUntil?: string | null;
  updatedAt: string; history: SiteSigninEvent[];
}
/** Whether a record is this company's: by its label, or, for one from before companies had their own, by the company id in its notes. */
export const signinOfCompany = (row: Pick<SiteSignin, "accountLabel" | "notes">, company: string): boolean =>
  [row.accountLabel, ...(row.notes ?? "").split(/[^\w-]+/)].some((word) => word.toUpperCase() === company.toUpperCase());
/** Operator 18/12 (EXAMPLECO Azure): one mailed code per site and account at a time, for every pane: a resend waits this long unless the code was used or failed. */
export const SIGNIN_CODE_COOLDOWN_MS = 10 * 60_000;
/** Until when a new sign-in code is refused (a code in flight or the provider's limit), or null when one may be requested now. */
export function signinCodeBlockedUntil(signin: Pick<SiteSignin, "codeRequest" | "cooldownUntil"> | null, now: string): string | null {
  const ends = [signin?.cooldownUntil, signin?.codeRequest && new Date(Date.parse(signin.codeRequest.at) + SIGNIN_CODE_COOLDOWN_MS).toISOString()]
    .filter((end): end is string => Boolean(end) && Date.parse(end!) > Date.parse(now));
  return ends.sort((left, right) => Date.parse(left) - Date.parse(right)).at(-1) ?? null;
}
