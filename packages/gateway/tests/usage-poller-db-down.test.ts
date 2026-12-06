import { afterEach, describe, expect, it, vi } from "vitest";
import type { AccountPool } from "../src/accounts/account-pool.js";
import { startAccountUsagePoller } from "../src/accounts/usage-poller.js";

// SPACEAPP-HOSTS-3: with Postgres down the first poll's account read rejected unhandled and killed the gateway worker.
describe("account usage poller with the database down", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("reports the failed account read and never leaves an unhandled rejection from its timers", async () => {
    vi.useFakeTimers();
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on("unhandledRejection", onUnhandled);
    const down = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:54329"), { code: "ECONNREFUSED" });
    const pool = { accounts: vi.fn(async () => { throw down; }) } as unknown as AccountPool;
    const errors: Array<[string, unknown]> = [];
    const poller = startAccountUsagePoller({ pool, intervalMs: 60_000, refresh: vi.fn(), onError: (id, error) => errors.push([id, error]) });
    try {
      await vi.advanceTimersByTimeAsync(15_000);
      await vi.advanceTimersByTimeAsync(60_000);
      vi.useRealTimers();
      await new Promise((resolve) => setImmediate(resolve));
      expect(await poller.runOnce()).toBe(0);
    } finally {
      poller.stop();
      process.off("unhandledRejection", onUnhandled);
    }
    expect(unhandled).toEqual([]);
    expect(errors.length).toBeGreaterThanOrEqual(2);
    expect(errors[0]).toEqual(["account list", down]);
  });
});
