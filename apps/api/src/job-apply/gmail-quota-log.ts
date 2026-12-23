import { AsyncLocalStorage } from "node:async_hooks";

// Own module so gmail-mailbox.ts and gmail-organize.ts both count calls without importing each other.
// 12/12: Gmail's refusal names only "Units per minute per user"; on a refusal the account's calls of that minute are logged by route and kind.
/** Gmail's per-user quota window: each account's calls of this long ago are kept for the refusal log, older ones are dropped. */
export const GMAIL_QUOTA_WINDOW_MS = 60_000;
const recentCalls = new Map<string, Array<{ at: number; call: string }>>();
const windowLoggedAt = new Map<string, number>();
// format: url
export const gmailCallKind = (method: string | undefined, path: string) => `${method ?? "GET"} ${path.split("?")[0]!.replace(/\/(threads|messages|labels|drafts|attachments)\/[^/]+/g, "/$1/:id")}`;

/** Counts one Gmail call of `account` (lower case) for its refusal log; the Mail and Job Copilots share the account's quota. */
export function noteGmailCall(account: string, call: string): void {
  const calls = recentCalls.get(account) ?? recentCalls.set(account, []).get(account)!;
  const at = Date.now();
  while (calls.length && calls[0]!.at < at - GMAIL_QUOTA_WINDOW_MS) calls.shift();
  calls.push({ at, call });
}

/** On a rate-limit refusal: logs `account`'s calls of the last minute by call, at most once a minute (mail_gmail.rate_limited). */
export function logGmailRateLimit(account: string): void {
  if (Date.now() - (windowLoggedAt.get(account) ?? 0) < GMAIL_QUOTA_WINDOW_MS) return;
  windowLoggedAt.set(account, Date.now());
  const calls = recentCalls.get(account) ?? [];
  const byCall: Record<string, number> = {};
  for (const entry of calls) byCall[entry.call] = (byCall[entry.call] ?? 0) + 1;
  console.warn(JSON.stringify({ level: 40, time: Date.now(), event: "mail_gmail.rate_limited", account, calls: calls.length, windowMs: GMAIL_QUOTA_WINDOW_MS, byCall }));
}

/** The account a Job Copilot pass works on: its Gmail calls then count, as "job-copilot", in that account's refusal log. */
export const jobGmailAccount = new AsyncLocalStorage<string>();

/** Counts one Job Copilot Gmail call in its account's refusal log (inside a `jobGmailAccount` scope); returns that account. */
export function noteJobGmailCall(method: string | undefined, path: string): string | undefined {
  const account = jobGmailAccount.getStore()?.toLowerCase();
  if (account) noteGmailCall(account, `job-copilot | ${gmailCallKind(method, path)}`);
  return account;
}

// Gmail answers per-user rate limits with 403 as well as 429; only these reasons mean a missing grant.
const scopeReasons = new Set(["insufficientPermissions", "ACCESS_TOKEN_SCOPE_INSUFFICIENT", "forbidden"]);
const rateLimitReasons = new Set(["userRateLimitExceeded", "rateLimitExceeded", "RATE_LIMIT_EXCEEDED", "dailyLimitExceeded", "quotaExceeded", "RESOURCE_EXHAUSTED"]);

/** Gmail's own reason and message from an error body (bounded; Gmail error bodies carry no tokens). */
export function gmailErrorDetail(body: Record<string, unknown>): { reason: string | null; message: string | null } {
  const error = body.error as { message?: unknown; status?: unknown; errors?: Array<{ reason?: unknown }> } | undefined;
  const reason = [error?.errors?.[0]?.reason, error?.status].find((value) => typeof value === "string" && value) as string | undefined;
  return { reason: reason ?? null, message: typeof error?.message === "string" ? error.message.slice(0, 200) : null };
}

/** A per-user rate limit (403 or 429) or a missing grant (403 with a scope reason or none); null for anything else. */
export function gmailRefusal(status: number, body: Record<string, unknown>): "RATE_LIMIT" | "SCOPE" | null {
  const { reason } = gmailErrorDetail(body);
  if (status === 429 || (status === 403 && reason && rateLimitReasons.has(reason))) return "RATE_LIMIT";
  return status === 403 && (!reason || scopeReasons.has(reason)) ? "SCOPE" : null;
}
