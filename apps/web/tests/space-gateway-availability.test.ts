import { describe, expect, it } from "vitest";
import type { GatewayAccount, GatewayDashboard } from "@space/contracts";
import { formatCountdown, formatRequestsCost, gatewayAccountAvailability, gatewayAttention, maskEmails } from "../src/features/space-gateway/space-gateway-model.js";

const clock = Date.parse("2026-10-13T08:00:00.000Z");
const at = (minutes: number) => new Date(clock + minutes * 60_000).toISOString();
const base: GatewayAccount = {
  id: `gw_account:${"1".repeat(32)}`, provider: "CLAUDE", label: "crew", alias: null, email: "crew@spaceapp.dev", planType: "max5x", status: "ACTIVE",
  statusReason: null, priority: 100, warmupEnabled: false, resetCreditsAvailable: null, primaryWindow: { usedPercent: 27, resetAt: at(90), windowMinutes: 300 },
  secondaryWindow: { usedPercent: 29, resetAt: at(3 * 24 * 60), windowMinutes: 10080 }, lastRefreshAt: null, lastUsedAt: null, createdAt: "2026-10-11T10:00:00.000Z"
};
const account = (patch: Partial<GatewayAccount>): GatewayAccount => ({ ...base, ...patch });

describe("gatewayAccountAvailability", () => {
  it("reads availability from the windows as Resources does", () => {
    expect(gatewayAccountAvailability(base, clock)).toEqual({ state: "available", backAt: null });
    expect(gatewayAccountAvailability(account({ primaryWindow: { usedPercent: 100, resetAt: at(40), windowMinutes: 300 } }), clock)).toEqual({ state: "soon", backAt: at(40) });
    expect(gatewayAccountAvailability(account({ secondaryWindow: { usedPercent: 100, resetAt: at(3 * 24 * 60), windowMinutes: 10080 } }), clock)).toEqual({ state: "exhausted", backAt: at(3 * 24 * 60) });
    // A window whose reset passed is full again; an account without a limit reading serves requests.
    expect(gatewayAccountAvailability(account({ primaryWindow: { usedPercent: 100, resetAt: at(-5), windowMinutes: 300 } }), clock).state).toBe("available");
    expect(gatewayAccountAvailability(account({ primaryWindow: { usedPercent: null, resetAt: null, windowMinutes: null }, secondaryWindow: { usedPercent: null, resetAt: null, windowMinutes: null } }), clock).state).toBe("available");
  });

  it("counts a gateway block even when the last sample still shows room, and offline statuses as offline", () => {
    expect(gatewayAccountAvailability(account({ status: "RATE_LIMITED" }), clock)).toEqual({ state: "soon", backAt: at(90) });
    expect(gatewayAccountAvailability(account({ status: "QUOTA_EXCEEDED", primaryWindow: { usedPercent: 40, resetAt: null, windowMinutes: 300 } }), clock))
      .toEqual({ state: "exhausted", backAt: at(3 * 24 * 60) });
    expect(gatewayAccountAvailability(account({ status: "RATE_LIMITED", primaryWindow: { usedPercent: 40, resetAt: null, windowMinutes: 300 },
      secondaryWindow: { usedPercent: 10, resetAt: null, windowMinutes: 10080 } }), clock)).toEqual({ state: "soon", backAt: null });
    for (const status of ["PAUSED", "DEACTIVATED", "REAUTH_REQUIRED"] as const) {
      expect(gatewayAccountAvailability(account({ status }), clock)).toEqual({ state: "offline", backAt: null });
    }
  });

  it("judges an account with quota groups by its best group", () => {
    const antigravity = account({ provider: "ANTIGRAVITY", quotaGroups: [
      { key: "gemini", primaryWindow: { usedPercent: 100, resetAt: at(60), windowMinutes: 300 }, secondaryWindow: { usedPercent: 10, resetAt: null, windowMinutes: 10080 } },
      { key: "claude", primaryWindow: { usedPercent: 20, resetAt: at(60), windowMinutes: 300 }, secondaryWindow: { usedPercent: 10, resetAt: null, windowMinutes: 10080 } }
    ] });
    expect(gatewayAccountAvailability(antigravity, clock).state).toBe("available");
  });
});

describe("what the dashboard and the accounts list say", () => {
  const usage = { key: "CLAUDE", requests: 4, errors: 1, rateLimited: 3 };
  const attention = (accounts: GatewayAccount[], status: "IDLE" | "UNAVAILABLE") => gatewayAttention({
    dashboard: { providers: [usage], pools: [] } as unknown as GatewayDashboard, accounts, clock,
    health: { generatedAt: at(0), signals: [{ key: "compression", label: "Compression workers", status, detail: "d", nowMs: null, p50Ms: null, p95Ms: null, samples: 0, sparkline: [], warnMs: 1, criticalMs: 2, updatedAt: null }] }
  }).map((item) => item.key);

  it("lists a provider at its limit once, and no alarm for a check nothing uses", () => {
    expect(attention([account({ status: "RATE_LIMITED" })], "IDLE")).toEqual(["full"]);
    expect(attention([base], "UNAVAILABLE")).toEqual(["compression", "failed:CLAUDE"]);
  });

  it("hides the address inside a name, and nothing else", () => {
    expect(maskEmails("someone@example.invalid")).toBe("so•••e@•••");
    expect(maskEmails("Work (a@example.invalid)")).toBe("Work (a•••@•••");
    expect(maskEmails("Google AI")).toBe("Google AI");
  });

  it("tells a reset that just happened from an old reading, and an unknown price from zero", () => {
    expect(formatCountdown(at(-1), clock)).toBe("Resetting now");
    expect(formatCountdown(at(-600), clock)).toBe("Reset since the last reading");
    expect([formatRequestsCost(0, 5), formatRequestsCost(0, 0), formatRequestsCost(2, 5)]).toEqual(["—", "$0.00", "$2.00"]);
  });
});
