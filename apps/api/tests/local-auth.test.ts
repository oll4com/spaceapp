import cookie from "@fastify/cookie";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import type { SpaceStore } from "@space/runtime";
import { cookieName, verifySession, type AuthConfig } from "../src/auth.js";
import { isLoopbackHost, isLoopbackOrigin, localAuthSecret, registerLocalAuth } from "../src/local-auth.js";

// SpaceApp Native Phase 1 sub-step 6: the per-launch local sign-in.
const secret = "s".repeat(40);
const auth: AuthConfig = { sessionSecret: "x".repeat(32), operatorEmail: "someone@example.invalid", devLogin: false, secureCookies: "auto" };

async function app(owner: boolean) {
  const audits: string[] = [];
  const store = {
    getOwnerCredentials: async () => owner ? { user: { id: "user:owner", email: "someone@example.invalid", role: "ADMIN" } } : null,
    upsertUser: async (user: unknown) => user,
    recordAuditEvent: async (entry: { action: string }) => { audits.push(entry.action); }
  } as unknown as SpaceStore;
  const server = Fastify();
  await server.register(cookie);
  registerLocalAuth(server, { secret, auth, store, routeOptions: {} });
  server.get("/api/other", async () => ({ ok: true }));
  return { server, audits };
}

describe("local auth", () => {
  it("is off without the secret and refuses a short one or a non-loopback API", () => {
    expect(localAuthSecret({})).toBeUndefined();
    expect(() => localAuthSecret({ SPACE_LOCAL_AUTH_SECRET: "short" })).toThrow(/32/);
    expect(() => localAuthSecret({ SPACE_LOCAL_AUTH_SECRET: secret, SPACE_API_HOST: "0.0.0.0" })).toThrow(/loopback/);
    expect(localAuthSecret({ SPACE_LOCAL_AUTH_SECRET: secret, SPACE_API_HOST: "127.0.0.1" })).toBe(secret);
  });

  it("knows loopback hosts", () => {
    expect(["127.0.0.1:4911", "localhost", "[::1]:80"].map(isLoopbackHost)).toEqual([true, true, true]);
    expect(["evil.example:4911", "127.0.0.1.evil.example", undefined].map(isLoopbackHost)).toEqual([false, false, false]);
  });

  it("signs the owner in with the secret, as a non-Secure strict cookie", async () => {
    const { server } = await app(true);
    const response = await server.inject({ method: "POST", url: "/api/auth/local", headers: { host: "127.0.0.1:4911" }, payload: { secret } });
    expect(response.statusCode).toBe(200);
    const set = String(response.headers["set-cookie"]);
    expect(set).toContain(`${cookieName}=`);
    expect(set).toContain("SameSite=Strict");
    expect(set).not.toContain("Secure");
    const token = response.cookies.find((c) => c.name === cookieName)!.value;
    expect(verifySession(token, auth.sessionSecret)?.id).toBe("user:owner");
  });

  it("refuses a wrong secret and any request with a foreign Host", async () => {
    const { server, audits } = await app(true);
    const wrong = await server.inject({ method: "POST", url: "/api/auth/local", headers: { host: "localhost" }, payload: { secret: "t".repeat(40) } });
    expect(wrong.statusCode).toBe(401);
    expect(audits).toContain("auth.local.failed");
    const rebinding = await server.inject({ method: "GET", url: "/api/other", headers: { host: "evil.example" } });
    expect(rebinding.statusCode).toBe(421);
    // Through apps/web/server.mjs: its own loopback Host, the browser's in X-Forwarded-Host.
    const proxied = await server.inject({ method: "GET", url: "/api/other", headers: { host: "127.0.0.1:4910", "x-forwarded-host": "evil.example" } });
    expect(proxied.statusCode).toBe(421);
    const viaWeb = await server.inject({ method: "GET", url: "/api/other", headers: { host: "127.0.0.1:4910", "x-forwarded-host": "127.0.0.1:4911" } });
    expect(viaWeb.statusCode).toBe(200);
  });

  it("refuses a foreign Origin, even with a loopback Host", async () => {
    expect(["http://127.0.0.1:4911", "http://localhost", "http://[::1]:4911"].map(isLoopbackOrigin)).toEqual([true, true, true]);
    expect(["https://evil.example", "null", "http://127.0.0.1.evil.example"].map(isLoopbackOrigin)).toEqual([false, false, false]);
    const { server } = await app(true);
    const foreign = await server.inject({ method: "GET", url: "/api/other", headers: { host: "127.0.0.1:4911", origin: "https://evil.example" } });
    expect(foreign.statusCode).toBe(403);
    const own = await server.inject({ method: "GET", url: "/api/other", headers: { host: "127.0.0.1:4911", origin: "http://127.0.0.1:4911" } });
    expect(own.statusCode).toBe(200);
  });
});
