import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemorySpaceStore } from "@space/runtime";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { cookieName, createCsrfToken, hashPassword } from "../src/auth.js";
import { getApiConfig } from "../src/config.js";

// Personal API tokens (plan clipboard:DoAIw4vesYt7 step 2, operator decision 71936): read by default, send_prompt only when opted in.
const secret = "api-token-test-secret-1234567890abcd";
const dir = mkdtempSync(join(tmpdir(), "space-api-tokens-"));
const keyFile = join(dir, "connector.key");
writeFileSync(keyFile, "c".repeat(48));
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

async function ownerApp() {
  const store = new InMemorySpaceStore();
  store.initializeOwnerSetup({ tokenHash: "a".repeat(64), expiresAt: "2099-01-01T00:00:00.000Z" });
  const owner = store.claimOwnerSetup({ tokenHash: "a".repeat(64), email: "owner@example.test", passwordHash: await hashPassword("owner pass words"), now: new Date().toISOString() }).user;
  const app = await createApp({ store, config: getApiConfig({ SPACE_LOG_LEVEL: "silent", SPACE_CONNECTOR_KEY_FILE: keyFile }),
    auth: { sessionSecret: secret, devLogin: false, secureCookies: false } });
  const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: owner.email, password: "owner pass words" } });
  const session = login.cookies.find((entry) => entry.name === cookieName)!.value;
  const cookie = { cookie: `${cookieName}=${session}`, "x-space-csrf-token": createCsrfToken(session, secret)! };
  const create = async (sendPrompt: boolean) => (await app.inject({ method: "POST", url: "/api/auth/api-tokens", headers: cookie, payload: { name: sendPrompt ? "writer" : "reader", sendPrompt } })).json() as { token: string; apiToken: { id: string; scopes: string[] } };
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const room = store.createRoom({ name: "Agents", initialPaneCount: 0 }, undefined, owner.id);
  const pane = store.createPane({ roomId: room.id, title: "Claude", mode: "TERMINAL", terminalRuntimeId: "cli:claude" });
  return { store, app, cookie, create, bearer, room, pane };
}

describe("personal API tokens", () => {
  it("stores only the sha256, shows the token once and lists no secret", async () => {
    const { store, app, cookie, create } = await ownerApp();
    try {
      const { token, apiToken } = await create(false);
      expect(token).toMatch(/^spaceapp_pat_[A-Za-z0-9_-]{43}$/);
      expect(apiToken.scopes).toEqual(["read"]);
      const row = store.userApiTokens.get(apiToken.id)!;
      expect(row.tokenSha256).toBe(sha(token));
      expect(JSON.stringify([...store.userApiTokens.values()])).not.toContain(token.slice("spaceapp_pat_".length));
      const listed = await app.inject({ method: "GET", url: "/api/auth/api-tokens", headers: cookie });
      expect(listed.statusCode).toBe(200);
      expect(listed.body).not.toContain(token.slice("spaceapp_pat_".length));
      expect(listed.body).not.toContain(row.tokenSha256);
      expect((await store.listAuditEvents()).find((event) => event.action === "api_token.created")?.targetId).toBe(apiToken.id);
    } finally { await app.close(); }
  });

  it("a read token reads rooms, panes and status, and is refused on cli/prompt and every other route", async () => {
    const { app, create, bearer, room, pane } = await ownerApp();
    try {
      const { token } = await create(false);
      for (const url of ["/api/rooms", `/api/panes?roomId=${room.id}`, `/api/panes/${pane.id}`, `/api/rooms/${room.id}/dashboard-agents`]) {
        expect((await app.inject({ method: "GET", url, headers: bearer(token) })).statusCode, url).toBe(200);
      }
      const prompt = await app.inject({ method: "POST", url: `/api/panes/${pane.id}/cli/prompt`, headers: bearer(token), payload: { text: "hi" } });
      expect(prompt.statusCode).toBe(403);
      expect(prompt.json().error.code).toBe("BROKER_SCOPE_DENIED");
      for (const [method, url] of [["GET", "/api/user-settings"], ["GET", "/api/auth/api-tokens"], ["POST", "/api/auth/api-tokens"], ["DELETE", `/api/rooms/${room.id}`], ["GET", "/api/space-vault/status"]] as const) {
        expect((await app.inject({ method, url, headers: bearer(token), payload: method === "GET" ? undefined : {} })).statusCode, `${method} ${url}`).toBe(403);
      }
    } finally { await app.close(); }
  });

  it("a send_prompt token passes the gate without CSRF and every use is audited", async () => {
    const { store, app, create, bearer, pane } = await ownerApp();
    try {
      const { token, apiToken } = await create(true);
      expect(apiToken.scopes).toEqual(["read", "send_prompt"]);
      const prompt = await app.inject({ method: "POST", url: `/api/panes/${pane.id}/cli/prompt`, headers: bearer(token), payload: { text: "hello" } });
      expect([403, 401]).not.toContain(prompt.statusCode);
      const audit = (await store.listAuditEvents()).find((event) => event.action === "api_token.send_prompt");
      expect(audit?.targetId).toBe(pane.id);
      expect(audit?.metadata).toMatchObject({ sessionPrincipal: `api-token:${apiToken.id}`, brokerScope: "API_TOKEN:read+send_prompt", chars: 5 });
      expect((await app.inject({ method: "POST", url: "/api/rooms", headers: bearer(token), payload: { name: "x" } })).statusCode).toBe(403);
    } finally { await app.close(); }
  });

  it("a revoked or expired token stops at once; garbage tokens get no session", async () => {
    const { store, app, cookie, create, bearer } = await ownerApp();
    try {
      const one = await create(false);
      const two = await create(false);
      const revoked = await app.inject({ method: "DELETE", url: `/api/auth/api-tokens/${one.apiToken.id}`, headers: cookie });
      expect(revoked.statusCode).toBe(200);
      expect((await app.inject({ method: "GET", url: "/api/rooms", headers: bearer(one.token) })).statusCode).toBe(401);
      store.userApiTokens.get(two.apiToken.id)!.expiresAt = new Date(Date.now() - 1000).toISOString();
      expect((await app.inject({ method: "GET", url: "/api/rooms", headers: bearer(two.token) })).statusCode).toBe(401);
      expect((await app.inject({ method: "GET", url: "/api/rooms", headers: bearer("spaceapp_pat_" + "x".repeat(43)) })).statusCode).toBe(401);
      expect((await app.inject({ method: "DELETE", url: `/api/auth/api-tokens/${one.apiToken.id}`, headers: cookie })).statusCode).toBe(404);
      expect((await store.listAuditEvents()).find((event) => event.action === "api_token.revoked")?.targetId).toBe(one.apiToken.id);
    } finally { await app.close(); }
  });

  it("leaves the cookie session as it was: full access, CSRF still required", async () => {
    const { app, cookie, create, room } = await ownerApp();
    try {
      await create(true);
      expect((await app.inject({ method: "GET", url: "/api/user-settings", headers: cookie })).statusCode).toBe(200);
      const noCsrf = await app.inject({ method: "PATCH", url: `/api/rooms/${room.id}`, headers: { cookie: cookie.cookie }, payload: { name: "Renamed" } });
      expect(noCsrf.statusCode).toBe(403);
      expect(noCsrf.json().error.code).toBe("CSRF_INVALID");
    } finally { await app.close(); }
  });
});

describe("API token scopes in the route gate", () => {
  it("grants read routes to read, the prompt route only to send_prompt, and nothing to unknown names or signed cookies", async () => {
    const { brokerScopeAllows, brokerScopeSchema } = await import("@space/contracts");
    expect(brokerScopeAllows("API_TOKEN:read", "GET", "/api/panes/:id")).toBe(true);
    expect(brokerScopeAllows("API_TOKEN:read", "POST", "/api/panes/:id/cli/prompt")).toBe(false);
    expect(brokerScopeAllows("API_TOKEN:read+send_prompt", "POST", "/api/panes/:id/cli/prompt")).toBe(true);
    expect(brokerScopeAllows("API_TOKEN:read+send_prompt", "POST", "/api/panes/:id/cli/session")).toBe(false);
    expect(brokerScopeAllows("API_TOKEN:admin+read", "DELETE", "/api/rooms/:id")).toBe(false);
    expect(brokerScopeAllows("API_TOKEN:", "GET", "/api/rooms")).toBe(false);
    expect(brokerScopeAllows("UI_PROOF", "POST", "/api/auth/api-tokens")).toBe(false);
    expect(brokerScopeSchema.safeParse("API_TOKEN:read").success).toBe(false);
  });
});

describe("Chrome extension (plan clipboard:ProxdWUf5jYV step 4α)", () => {
  const extensionDir = join(__dirname, "../../extension");
  // The extension's own client, its fetch answered by the app with the headers Chrome puts on an extension's cross-site request.
  const extensionClient = async (app: Awaited<ReturnType<typeof ownerApp>>["app"], token: string) => {
    const { spaceClient } = await import("../../extension/space-api.js") as typeof import("../../extension/space-api.js");
    return spaceClient("http://localhost", token, async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
      const answer = await app.inject({ method: init.method as "GET", url: new URL(url).pathname + new URL(url).search, payload: init.body,
        headers: { ...init.headers, origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop", "sec-fetch-site": "cross-site" } });
      return new Response(answer.body, { status: answer.statusCode });
    });
  };

  it("a read token lists rooms, panes and Needs you, and cannot send to Nous or a pane or read other notifications", async () => {
    const { app, create, bearer, room, pane } = await ownerApp();
    try {
      const { token } = await create(false);
      const client = await extensionClient(app, token);
      expect((await client.rooms()).map((entry) => entry.id)).toContain(room.id);
      expect((await client.panes(room.id)).map((entry) => entry.id)).toEqual([pane.id]);
      expect(Array.isArray(await client.needsYou())).toBe(true);
      await expect(client.sendToNous("hi")).rejects.toThrow("This token cannot do that");
      await expect(client.sendToPane(pane.id, "hi")).rejects.toThrow("This token cannot do that");
      for (const url of ["/api/notifications", "/api/notifications?status=ALL", "/api/notifications/pending"]) {
        expect((await app.inject({ method: "GET", url, headers: bearer(token) })).statusCode, url).toBe(403);
      }
    } finally { await app.close(); }
  });

  it("a send_prompt token sends to Nous and a pane from chrome-extension://, and the Nous send is audited", async () => {
    const { store, app, create, pane } = await ownerApp();
    try {
      const { token, apiToken } = await create(true);
      const client = await extensionClient(app, token);
      await client.sendToNous("Read this page");
      // No CLI session runs in the test, so the pane answers 409 after the scope, origin and CSRF gates let the prompt through.
      await expect(client.sendToPane(pane.id, "hello")).rejects.toThrow("The target CLI session is unavailable or changed.");
      expect((await store.listAuditEvents()).find((event) => event.action === "api_token.send_prompt")?.targetId).toBe(pane.id);
      expect((await store.listAuditEvents()).find((event) => event.action === "api_token.send_nous")?.metadata)
        .toMatchObject({ sessionPrincipal: `api-token:${apiToken.id}`, chars: 14 });
    } finally { await app.close(); }
  });

  it("asks only activeTab, scripting and storage plus the one SpaceApp origin later; never cookies or every site", () => {
    const manifest = JSON.parse(readFileSync(join(extensionDir, "manifest.json"), "utf8")) as Record<string, unknown>;
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.permissions).toEqual(["activeTab", "scripting", "storage"]);
    expect(manifest.host_permissions).toBeUndefined();
    expect(JSON.stringify(manifest)).not.toMatch(/cookies|<all_urls>|webRequest|tabs"/);
  });

  it("quotes the selection and names the page", async () => {
    const { composeMessage } = await import("../../extension/space-api.js") as typeof import("../../extension/space-api.js");
    expect(composeMessage({ note: "Look", selection: "a\nb", title: "Page", url: "https://x.test/" })).toBe("Look\n\n> a\n> b\n\nPage\nhttps://x.test/");
    expect(composeMessage({ title: "Page", url: "https://x.test/" })).toBe("Page\nhttps://x.test/");
  });
});
