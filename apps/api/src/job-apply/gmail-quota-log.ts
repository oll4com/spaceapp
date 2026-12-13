import { AsyncLocalStorage } from "node:async_hooks";

// Own module so gmail-mailbox.ts and gmail-organize.ts both count calls without importing each other.
// 12/12: Gmail's refusal names only "Units per minute per user"; on a refusal the account's calls of that minute are logged by route and kind.
/** Gmail's per-user quota window: each account's calls of this long ago are kept for the refusal log, older ones are dropped. */
export const GMAIL_QUOTA_WINDOW_MS = 60_000;
const recentCalls = new Map<string, Array<{ at: number; call: string }>>();
const windowLoggedAt = new Map<string, number>();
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
