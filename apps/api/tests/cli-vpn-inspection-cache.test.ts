import { describe, expect, it, vi } from "vitest";
import {
  CLI_VPN_INSPECTION_CACHE_MS, CLI_VPN_INSPECTION_STALE_MS, CLI_VPN_STATUS_WAIT_MS, CliVpnBrokerClient, type CliVpnInspectionResult
} from "../src/cli-vpn.js";

const result = { selectedRoute: "direct", runtimes: [] } as unknown as CliVpnInspectionResult;
const harness = (pids: number[]) => [{ runtimeId: "cli:harness" as const, pids }];

function fixture() {
  let now = 1_000_000;
  const execute = vi.fn(async () => "{}");
  const client = new CliVpnBrokerClient(execute, () => now);
  const inspect = vi.spyOn(client, "inspectRuntimes").mockResolvedValue(result);
  return { client, inspect, execute, advance: (ms: number) => { now += ms; } };
}

describe("CLI VPN status inspection cache", () => {
  it("shares one broker inspection per runtime/pid set within the window", async () => {
    const { client, inspect, advance } = fixture();
    await Promise.all([client.inspectRuntimesCached(harness([2, 1])), client.inspectRuntimesCached(harness([1, 2]))]);
    advance(CLI_VPN_INSPECTION_CACHE_MS - 1);
    await client.inspectRuntimesCached(harness([1, 2]));
    expect(inspect).toHaveBeenCalledTimes(1);

    await client.inspectRuntimesCached(harness([3]));
    expect(inspect).toHaveBeenCalledTimes(2);

    advance(1);
    await client.inspectRuntimesCached(harness([1, 2]));
    expect(inspect).toHaveBeenCalledTimes(3);
  });

  it("drops cached inspections before any mutating broker action runs", async () => {
    const { client, inspect, execute } = fixture();
    await client.inspectRuntimesCached(harness([1]));
    await client.removeProfile("mullvad").catch(() => undefined);
    expect(execute).toHaveBeenCalledWith(expect.any(String), expect.arrayContaining(["remove-profile", "mullvad"]), "");
    await client.inspectRuntimesCached(harness([1]));
    expect(inspect).toHaveBeenCalledTimes(2);
  });

  it("keeps read-only status calls from invalidating and never caches failures", async () => {
    const { client, inspect } = fixture();
    await client.inspectRuntimesCached(harness([1]));
    await client.status().catch(() => undefined);
    await client.inspectRuntimesCached(harness([1]));
    expect(inspect).toHaveBeenCalledTimes(1);

    client.invalidateInspections();
    inspect.mockRejectedValueOnce(new Error("broker down"));
    await expect(client.inspectRuntimesCached(harness([1]))).rejects.toThrow("broker down");
    await expect(client.inspectRuntimesCached(harness([1]))).resolves.toBe(result);
    expect(inspect).toHaveBeenCalledTimes(3);
  });

  it("does not keep a result that was in flight when a mutation started", async () => {
    const { client, inspect } = fixture();
    let release!: (value: CliVpnInspectionResult) => void;
    inspect.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    const pending = client.inspectRuntimesCached(harness([1]));
    await Promise.resolve(); // the shared cache starts its load on the next microtask
    client.invalidateInspections();
    release(result);
    await pending;
    await client.inspectRuntimesCached(harness([1]));
    expect(inspect).toHaveBeenCalledTimes(2);
  });

  it("serves the last settled inspection while a slow broker refresh runs, and waits once it is too old", async () => {
    const { client, inspect, advance } = fixture();
    await client.inspectRuntimesCached(harness([1]));
    const fresh = { ...result } as CliVpnInspectionResult;
    let release!: (value: CliVpnInspectionResult) => void;
    inspect.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    advance(CLI_VPN_INSPECTION_CACHE_MS);
    // The broker waits behind a launch's lock: both readers get the previous answer at once and share one refresh.
    await expect(client.inspectRuntimesCached(harness([1]))).resolves.toBe(result);
    await expect(client.inspectRuntimesCached(harness([1]))).resolves.toBe(result);
    expect(inspect).toHaveBeenCalledTimes(2);

    advance(CLI_VPN_INSPECTION_STALE_MS - CLI_VPN_INSPECTION_CACHE_MS);
    const waiting = client.inspectRuntimesCached(harness([1]));
    release(fresh);
    await expect(waiting).resolves.toBe(fresh);
    expect(inspect).toHaveBeenCalledTimes(2);
  });

  it("keeps the last settled inspection when a background refresh fails, and never one from before a mutation", async () => {
    const { client, inspect, advance } = fixture();
    await client.inspectRuntimesCached(harness([1]));
    advance(CLI_VPN_INSPECTION_CACHE_MS);
    inspect.mockRejectedValueOnce(new Error("lock timeout"));
    await expect(client.inspectRuntimesCached(harness([1]))).resolves.toBe(result);
    await new Promise((resolve) => setImmediate(resolve));
    await expect(client.inspectRuntimesCached(harness([1]))).resolves.toBe(result);
    expect(inspect).toHaveBeenCalledTimes(3);

    advance(CLI_VPN_INSPECTION_CACHE_MS);
    await client.removeProfile("mullvad").catch(() => undefined);
    const after = { ...result } as CliVpnInspectionResult;
    inspect.mockResolvedValueOnce(after);
    await expect(client.inspectRuntimesCached(harness([1]))).resolves.toBe(after);
  });

  it("answers a status display from the last settled inspection of other pids while the broker is busy; a write still waits", async () => {
    vi.useFakeTimers();
    try {
      const { client, inspect, advance } = fixture();
      const settled = { ...result, checkedAt: "2026-11-30T08:37:24.000Z" } as CliVpnInspectionResult;
      inspect.mockResolvedValueOnce(settled);
      await client.inspectRuntimesCached(harness([1, 2]));
      let release!: (value: CliVpnInspectionResult) => void;
      inspect.mockImplementation(() => new Promise((resolve) => { release = resolve; }));
      advance(20_000);
      // 30/11 08:37: a pane closed (pid 2 left) while refresh-egress held the broker lock; the new pid set has no cached answer.
      const display = client.inspectRuntimesCached(harness([1]), { lastSettled: true });
      const secondDisplay = client.inspectRuntimesCached(harness([1]), { lastSettled: true });
      let writeAnswered = false;
      const write = client.inspectRuntimesCached(harness([1])).then((value) => { writeAnswered = true; return value; });
      await vi.advanceTimersByTimeAsync(CLI_VPN_STATUS_WAIT_MS);
      await expect(display).resolves.toBe(settled); // keeps its own checkedAt
      await expect(secondDisplay).resolves.toBe(settled);
      expect(writeAnswered).toBe(false);
      expect(inspect).toHaveBeenCalledTimes(2); // one shared broker call for the new pid set

      const fresh = { ...result, checkedAt: "2026-11-30T08:38:33.000Z" } as CliVpnInspectionResult;
      release(fresh);
      await expect(write).resolves.toBe(fresh);
      await expect(client.inspectRuntimesCached(harness([1]), { lastSettled: true })).resolves.toBe(fresh);
    } finally {
      vi.useRealTimers();
    }
  });

  it("answers a failed status read from the last settled inspection only inside the stale window and never across a mutation", async () => {
    const { client, inspect, advance } = fixture();
    await client.inspectRuntimesCached(harness([1, 2]));
    inspect.mockRejectedValueOnce(new Error("lock timeout"));
    await expect(client.inspectRuntimesCached(harness([1]), { lastSettled: true })).resolves.toBe(result);

    advance(CLI_VPN_INSPECTION_STALE_MS);
    inspect.mockRejectedValueOnce(new Error("lock timeout"));
    await expect(client.inspectRuntimesCached(harness([1]), { lastSettled: true })).rejects.toThrow("lock timeout");

    await client.inspectRuntimesCached(harness([3]));
    await client.removeProfile("mullvad").catch(() => undefined);
    inspect.mockRejectedValueOnce(new Error("lock timeout"));
    await expect(client.inspectRuntimesCached(harness([1]), { lastSettled: true })).rejects.toThrow("lock timeout");
  });

  it("keeps answering status displays from the last settled inspection while refresh-egress holds the broker (30/11 12:45: 10 s wait)", async () => {
    vi.useFakeTimers();
    try {
      const { client, inspect, execute } = fixture();
      await client.inspectRuntimesCached(harness([1]));
      execute.mockImplementationOnce(() => new Promise(() => undefined));
      void client.refreshEgress();
      inspect.mockImplementation(() => new Promise(() => undefined));
      const display = client.inspectRuntimesCached(harness([1]), { lastSettled: true });
      await vi.advanceTimersByTimeAsync(CLI_VPN_STATUS_WAIT_MS);
      await expect(display).resolves.toBe(result);
    } finally {
      vi.useRealTimers();
    }
  });
});
