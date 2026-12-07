import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { registerNousCloudAdminRoutes } from "../src/nous-cloud-admin-routes.js";

const ADMIN_KEY = "admin-key-0123456789abcdef";
const limit = { limitType: "COST_USD", limitWindow: "DAILY", maxValue: 5_000_000, currentValue: 1_200_000, modelFilter: null, resetAt: "2026-12-04T00:00:00.000Z" };
const key = (id: string, name: string) => ({ id, name, keyPrefix: "sgw_x", isActive: true, trafficClass: "BACKGROUND", allowedModels: [], allowedProviders: ["claude"],
  enforcedModel: null, allowedReasoningEfforts: [], enforcedReasoningEffort: null, accountScopeEnabled: false, accountIds: [], compressionOverride: null,
  outputPolicyOverride: null, limits: [limit], expiresAt: null, lastUsedAt: "2026-12-03T01:00:00.000Z", createdAt: "2026-11-27T00:00:00.000Z" });
const log = { id: "l1", requestId: "req-secret", requestedAt: "2026-12-03T01:00:00.000Z", provider: "CLAUDE", accountId: "acc-1", apiKeyId: "k1", model: "claude-sonnet-5-5",
  status: 429, errorCode: "rate_limit_exceeded", errorMessage: "provider text with a user's words", latencyMs: 12, inputTokens: 5, outputTokens: 0, costUsd: 0, stickyKeyHash: "h" };

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "ncadmin-"));
  const keyFile = join(dir, "admin.key");
  writeFileSync(keyFile, `${ADMIN_KEY}\n`);
  const asked: unknown[] = [];
  const patched: Array<{ id: string; patch: { limits?: unknown[] } }> = [];
  let defaults: unknown[] = [{ limitType: "COST_USD", limitWindow: "DAILY", maxValue: 5_000_000, modelFilter: null }];
  const service = () => ({
    updateApiKey: async (id: string, patch: { limits?: unknown[] }) => { patched.push({ id, patch }); return { limits: patch.limits }; },
    getSettings: async () => ({ nousCloudNewKeyLimits: defaults }),
    updateSettings: async (patch: { nousCloudNewKeyLimits: unknown[] }) => ({ nousCloudNewKeyLimits: defaults = patch.nousCloudNewKeyLimits }),
    listApiKeys: async () => ({ data: [key("k1", "Nous Cloud f91d383f650fc052"), key("k2", "Space pane key")] }),
    apiKeyDetail: async () => ({ last7d: { requests: 3 }, trend: [{ t: "2026-12-03T01:00:00.000Z", tokens: 5, costUsd: 0.1, requests: 1 }] }),
    listRequestLogs: async (query: unknown) => { asked.push(query); return { data: [log], nextCursor: "c2" }; }
  }) as never;
  const app = Fastify();
  // Live through stable (nous-cloud-live.ts): 1 min today and 2 more minutes 3 days ago on this account.
  const at = Date.parse("2026-12-05T10:00:00Z");
  const uses = new Map([[at - 10 * 3_600_000, { seconds: 60, characters: 100, usd: 0.0108 }], [0, { seconds: 180, characters: 100, usd: 0.0224 }]]);
  const meter = { byAccount: async (since: number) => new Map([["f91d383f650fc052", since > at - 86_400_000 ? uses.get(at - 10 * 3_600_000)! : uses.get(0)!]]) };
  registerNousCloudAdminRoutes(app, { routeOptions: {}, service, keyFile, meter, now: () => at });
  return { app, asked, patched };
}

describe("Nous Cloud admin routes", () => {
  it("refuses a missing or wrong admin key", async () => {
    const { app } = setup();
    for (const headers of [{}, { "x-space-nous-cloud-admin-key": "wrong" }]) {
      expect((await app.inject({ url: "/api/nous-cloud/admin/accounts", headers })).statusCode).toBe(401);
      expect((await app.inject({ url: "/api/nous-cloud/admin/accounts/f91d383f650fc052/logs", headers })).statusCode).toBe(401);
    }
  });

  it("lists only Nous Cloud keys with limits and usage, never a key or its prefix", async () => {
    const { app } = setup();
    const answer = await app.inject({ url: "/api/nous-cloud/admin/accounts", headers: { "x-space-nous-cloud-admin-key": ADMIN_KEY } });
    expect(answer.statusCode).toBe(200);
    const { accounts } = answer.json();
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({ account: "f91d383f650fc052", isActive: true, limits: [limit], last7d: { requests: 3 },
      live: { today: { minutes: 1, characters: 100, usd: 0.0108 }, last7d: { minutes: 3, characters: 100, usd: 0.0224 } } });
    expect(answer.body).not.toContain("sgw_x");
  });

  it("pages an account's problems without the provider's text or request ids", async () => {
    const { app, asked } = setup();
    const answer = await app.inject({ url: "/api/nous-cloud/admin/accounts/f91d383f650fc052/logs?problems=1", headers: { "x-space-nous-cloud-admin-key": ADMIN_KEY } });
    expect(answer.statusCode).toBe(200);
    expect(answer.json()).toEqual({ nextCursor: "c2", data: [{ requestedAt: log.requestedAt, provider: "CLAUDE", model: log.model, status: 429, errorCode: "rate_limit_exceeded",
      latencyMs: 12, inputTokens: 5, outputTokens: 0, costUsd: 0 }] });
    expect(asked[0]).toMatchObject({ apiKeyId: "k1", limit: 100, filter: { statuses: ["RATE_LIMITED", "QUOTA", "ERROR"] } });
    expect(answer.body).not.toMatch(/user's words|req-secret|acc-1/);
    expect((await app.inject({ url: "/api/nous-cloud/admin/accounts/0000000000000000/logs", headers: { "x-space-nous-cloud-admin-key": ADMIN_KEY } })).statusCode).toBe(404);
    // A malformed account is a validation error (400 behind the app's error handler) and never reaches the log query.
    expect((await app.inject({ url: "/api/nous-cloud/admin/accounts/..%2F/logs", headers: { "x-space-nous-cloud-admin-key": ADMIN_KEY } })).statusCode).toBeGreaterThanOrEqual(400);
    expect(asked).toHaveLength(1);
  });

  it("sets one account's limits, including a requests limit, and never another key's", async () => {
    const { app, patched } = setup();
    const url = "/api/nous-cloud/admin/accounts/f91d383f650fc052/limits";
    const limits = [{ limitType: "COST_USD", limitWindow: "DAILY", maxValue: 1_000_000, modelFilter: null }, { limitType: "REQUESTS", limitWindow: "DAILY", maxValue: 500, modelFilter: null }];
    expect((await app.inject({ method: "PATCH", url, payload: { limits } })).statusCode).toBe(401);
    const answer = await app.inject({ method: "PATCH", url, payload: { limits }, headers: { "x-space-nous-cloud-admin-key": ADMIN_KEY } });
    expect(answer.statusCode).toBe(200);
    expect(answer.json()).toEqual({ account: "f91d383f650fc052", limits });
    expect(patched).toEqual([{ id: "k1", patch: { limits, resetUsage: false } }]);
    expect((await app.inject({ method: "PATCH", url: "/api/nous-cloud/admin/accounts/0000000000000000/limits", payload: { limits },
      headers: { "x-space-nous-cloud-admin-key": ADMIN_KEY } })).statusCode).toBe(404);
    expect((await app.inject({ method: "PATCH", url, payload: { limits: [{ limitType: "SECONDS", limitWindow: "DAILY", maxValue: 1 }] },
      headers: { "x-space-nous-cloud-admin-key": ADMIN_KEY } })).statusCode).toBeGreaterThanOrEqual(400);
    expect(patched).toHaveLength(1);
  });

  it("keeps new accounts' default limits in settings and applies them to every Nous Cloud key only when asked", async () => {
    const { app, patched } = setup();
    const headers = { "x-space-nous-cloud-admin-key": ADMIN_KEY };
    expect((await app.inject({ url: "/api/nous-cloud/admin/defaults" })).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/nous-cloud/admin/defaults", headers })).json().limits[0]).toMatchObject({ limitType: "COST_USD", maxValue: 5_000_000 });
    const limits = [{ limitType: "REQUESTS", limitWindow: "DAILY", maxValue: 300, modelFilter: null }];
    expect((await app.inject({ method: "PUT", url: "/api/nous-cloud/admin/defaults", payload: { limits }, headers })).json()).toEqual({ limits, applied: 0 });
    expect(patched).toHaveLength(0);
    expect((await app.inject({ method: "PUT", url: "/api/nous-cloud/admin/defaults", payload: { limits, applyToAll: true }, headers })).json()).toEqual({ limits, applied: 1 });
    expect(patched.map((entry) => entry.id)).toEqual(["k1"]);
  });
});
