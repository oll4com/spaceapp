import { afterEach, describe, expect, it, vi } from "vitest";
import { InMemorySpaceStore } from "@space/runtime";
import { createApp } from "../src/app.js";
import * as auth from "../src/auth.js";
import { createCliBrowserCdpTargetFilter } from "../src/cli-browser-cdp.js";
import { getApiConfig } from "../src/config.js";

// Regressions for the external review of v1.2.1 (2026-11-14), findings that still held on 2026-12-23.
const sessionSecret = "review-121-secret-0123456789abcdef";
let close: (() => Promise<void>) | null = null;
afterEach(async () => { await close?.(); close = null; });

describe("GET /logout", () => {
  it("ignores a link from another site and signs out the person's own request", async () => {
    const store = new InMemorySpaceStore();
    const user = store.upsertUser({ id: "user:operator", email: "operator@space.local", role: "ADMIN" });
    const app = await createApp({ store, config: getApiConfig({ SPACE_LOG_LEVEL: "silent" }), auth: { sessionSecret, devLogin: false, secureCookies: false } });
    close = () => app.close();
    const cookie = `${auth.cookieName}=${auth.signSession(user, sessionSecret)}`;
    const signedIn = async () => (await app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } })).json().isAuthenticated;
    for (const url of ["/logout", "/api/auth/logout"]) {
      const crossSite = await app.inject({ method: "GET", url, headers: { cookie, "sec-fetch-site": "cross-site" } });
      expect([crossSite.statusCode, crossSite.headers.location, crossSite.cookies]).toEqual([302, "/", []]);
    }
    expect(await signedIn()).toBe(true);
    expect((await app.inject({ method: "GET", url: "/logout", headers: { cookie, "sec-fetch-site": "none" } })).headers.location).toBe("/?login");
    expect(await signedIn()).toBe(false);
  });
});

describe("authenticateLogin (.env operator)", () => {
  it("hashes the password for an unknown address too, so the time does not name the operator's", async () => {
    const config = { sessionSecret, devLogin: false, secureCookies: false, operatorEmail: "operator@example.test", operatorPasswordHash: await auth.hashPassword("right horse battery") };
    const timed = async (email: string) => {
      const start = process.cpuUsage();
      const user = await auth.authenticateLogin({ email, password: "right horse battery" }, config);
      const used = process.cpuUsage(start);
      return { user, cpu: used.user + used.system };
    };
    expect((await timed("OPERATOR@example.test")).user).toMatchObject({ id: "user:operator" });
    const unknown = await timed("someone@example.test");
    expect(unknown.user).toBeNull();
    // One scrypt (N=32768) costs tens of milliseconds of CPU; the early return cost microseconds.
    expect(unknown.cpu).toBeGreaterThan(5_000);
  });
});

describe("CDP filter", () => {
  it("reads Chrome's frames by field, whatever their key order", () => {
    const filter = createCliBrowserCdpTargetFilter(vi.fn(), { paneId: "pane:x" });
    filter.setOwnPages(["mine"]);
    filter.setForeignPages(new Set(["foreign"]));
    const info = { targetInfo: { targetId: "foreign", type: "page", url: "https://private.example/" } };
    expect(filter.fromChrome(JSON.stringify({ method: "Target.targetCreated", params: info }))).toBeNull();
    expect(filter.fromChrome(JSON.stringify({ params: info, method: "Target.targetCreated" }))).toBeNull();
  });
});

describe("timeouts from the environment", () => {
  it("fall back to the default instead of NaN", () => {
    const config = getApiConfig({ SPACE_MCP_TOOL_EXECUTION_TIMEOUT_MS: "soon", SPACE_BROWSER_EVIDENCE_TIMEOUT_MS: "" });
    expect([config.mcpToolExecutionTimeoutMs, config.browserEvidenceTimeoutMs]).toEqual([10_000, 20_000]);
  });
});
