/**
 * Each Azure deployment's per-minute limits, per account, as Azure states them on every answer (x-ratelimit-limit-tokens / -requests),
 * and when it last answered 429. shortcut: kept in memory, so after a gateway restart a model shows once it answers again; persist if that gap matters.
 */
export type AzureLimit = { accountId: string; account: string; model: string; tokensPerMinute: number | null; requestsPerMinute: number | null; seenAt: string; throttledAt: string | null };

export function azureLimits(now: () => number = Date.now) {
  const rows = new Map<string, AzureLimit>();
  return {
    note(account: { id: string; label: string }, model: string, response: Pick<Response, "status" | "headers">) {
      const limit = (name: string) => { const value = Number(response.headers.get(name) ?? ""); return Number.isSafeInteger(value) && value > 0 ? value : null; };
      const key = `${account.id}\n${model}`, before = rows.get(key), at = new Date(now()).toISOString();
      rows.set(key, { accountId: account.id, account: account.label, model,
        tokensPerMinute: limit("x-ratelimit-limit-tokens") ?? before?.tokensPerMinute ?? null,
        requestsPerMinute: limit("x-ratelimit-limit-requests") ?? before?.requestsPerMinute ?? null,
        seenAt: at, throttledAt: response.status === 429 ? at : before?.throttledAt ?? null });
    },
    list: () => [...rows.values()]
  };
}
