import { expect, it } from "vitest";
import { azureLimits } from "../src/providers/key-pools/azure-limits.js";

it("keeps each account's stated model limits and marks a 429 without losing them", () => {
  let at = Date.parse("2026-12-18T10:00:00Z");
  const rates = azureLimits(() => at), account = { id: "gw_account:a", label: "Azure 2" };
  const answer = (status: number, headers: Record<string, string> = {}) => ({ status, headers: new Headers(headers) });
  rates.note(account, "gpt-6.3-astra", answer(200, { "x-ratelimit-limit-tokens": "250000", "x-ratelimit-limit-requests": "250" }));
  at += 60_000;
  rates.note(account, "gpt-6.3-astra", answer(429, { "x-ratelimit-limit-tokens": "junk" }));
  rates.note({ ...account, id: "gw_account:b" }, "gpt-6.3-astra", answer(200));
  expect(rates.list()).toEqual([
    { accountId: "gw_account:a", account: "Azure 2", model: "gpt-6.3-astra", tokensPerMinute: 250000, requestsPerMinute: 250, seenAt: "2026-12-18T10:01:00.000Z", throttledAt: "2026-12-18T10:01:00.000Z" },
    { accountId: "gw_account:b", account: "Azure 2", model: "gpt-6.3-astra", tokensPerMinute: null, requestsPerMinute: null, seenAt: "2026-12-18T10:01:00.000Z", throttledAt: null }
  ]);
});
