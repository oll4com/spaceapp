import Fastify from "fastify";
import { expect, it } from "vitest";
import type { SocialConnectionInput, SocialConnectionRecord, SocialConnectionsRepository } from "@space/db";
import { createConnectorCrypto } from "../src/dot-connectors.js";
import { socialToolHandlers } from "../src/nous/social-tools.js";
import { createSocialConnections, registerSocialConnectionRoutes, type SocialRelay } from "../src/social-connections.js";

// Plan clipboard:pYBMqb_11b-v steps 2 and 4: the box keeps the tokens sealed, refreshes through stable once at a time, reads and posts.
const crypto = createConnectorCrypto({ key: "social-connections-test-key-with-enough-length-01", legacySecrets: [] });
const verifier = /^[A-Za-z0-9_-]{43}$/;

function memoryRepository(): SocialConnectionsRepository & { rows: SocialConnectionRecord[] } {
  const rows: SocialConnectionRecord[] = [];
  let next = 0;
  return {
    rows,
    async upsert(input: SocialConnectionInput) {
      const now = new Date().toISOString();
      const found = rows.find((r) => r.ownerUserId === input.ownerUserId && r.network === input.network && r.externalId === input.externalId);
      if (found) { Object.assign(found, input, { updatedAt: now }); return { ...found }; }
      const row = { ...input, connectionId: `social:${String(++next).padStart(32, "0")}`, createdAt: now, updatedAt: now };
      rows.push(row);
      return { ...row };
    },
    async list(owner) { return rows.filter((r) => r.ownerUserId === owner).map((r) => ({ ...r })); },
    async saveTokens(id, input) {
      const row = rows.find((r) => r.connectionId === id)!;
      Object.assign(row, { accessTokenEncrypted: input.accessTokenEncrypted, accessExpiresAt: input.accessExpiresAt }, input.refreshSecretEncrypted ? { refreshSecretEncrypted: input.refreshSecretEncrypted } : {});
    },
    async delete(owner, id) { const i = rows.findIndex((r) => r.ownerUserId === owner && r.connectionId === id); if (i < 0) return false; rows.splice(i, 1); return true; },
    async dispose() {}
  };
}

function setup() {
  const repository = memoryRepository();
  const relayCalls: Array<Record<string, unknown>> = [];
  let tokenAnswer: () => Promise<Record<string, unknown>> = async () => ({ access_token: "x-access", refresh_token: "x-refresh-1", expires_in: 7200, scope: "tweet.read tweet.write" });
  const relay: SocialRelay = {
    networks: async () => [{ network: "X", configured: true }, { network: "LINKEDIN", configured: false }],
    start: async (input) => { relayCalls.push({ start: input }); return { url: "https://x.com/i/oauth2/authorize?state=s", state: "s".repeat(43) }; },
    token: async (body) => { relayCalls.push(body); return tokenAnswer(); }
  };
  const provider: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    provider.push({ url, init });
    if (url === "https://api.x.com/2/users/me") return Response.json({ data: { id: "42", username: "nous" } });
    if (url.startsWith("https://api.x.com/2/users/42/tweets")) return Response.json({ data: [{ id: "1", text: "hello", created_at: "2026-12-01T00:00:00Z" }], meta: {} });
    if (url === "https://api.x.com/2/tweets") return Response.json({ data: { id: "99" } }, { status: 201 });
    if (url.endsWith("com.atproto.server.createSession")) return JSON.parse(String(init.body)).password === "abcd-efgh-ijkl-mnop"
      ? Response.json({ did: "did:plc:abc", handle: "nous.bsky.social", accessJwt: "jwt" }) : Response.json({ error: "AuthenticationRequired" }, { status: 401 });
    return Response.json({ error: "unexpected" }, { status: 500 });
  }) as unknown as typeof fetch;
  const audits: string[] = [];
  const service = createSocialConnections({ repository, crypto, relay, fetchImpl, audit: async (_r, action) => { audits.push(action); } });
  return { service, repository, relayCalls, provider, audits, setTokenAnswer: (fn: typeof tokenAnswer) => { tokenAnswer = fn; } };
}

it("connects X through stable with PKCE, keeps the tokens sealed and reads one page", async () => {
  const { service, repository, relayCalls, audits } = setup();
  const status = await service.status("user:a");
  expect(status.networks.filter((n) => n.available).map((n) => n.network)).toEqual(["X", "BLUESKY"]);
  const started = await service.start("user:a", "X", null);
  expect((relayCalls[0]!.start as { codeChallenge: string }).codeChallenge).toMatch(verifier);
  // Another user cannot finish this user's sign-in.
  await expect(service.complete("user:b", started.state, null)).rejects.toMatchObject({ code: "SOCIAL_EXPIRED" });
  const connected = await service.complete("user:a", started.state, null);
  expect(connected).toMatchObject({ network: "X", handle: "@nous" });
  expect(relayCalls[1]).toMatchObject({ grant_type: "authorization_code", state: started.state });
  expect(String(relayCalls[1]!.code_verifier)).toMatch(verifier);
  const row = repository.rows[0]!;
  expect(JSON.stringify(row)).not.toContain("x-access");
  expect(JSON.stringify(row)).not.toContain("x-refresh-1");
  expect(audits).toEqual(["social.connect"]);
  // The state is spent.
  await expect(service.complete("user:a", started.state, null)).rejects.toMatchObject({ code: "SOCIAL_EXPIRED" });

  const read = await service.read("user:a", { network: "X", what: "posts" });
  expect(read).toMatchObject({ account: "@nous", items: [{ id: "1", text: "hello" }] });
  expect(String(read.untrusted)).toContain("third-party");
  await expect(service.read("user:a", { network: "REDDIT", what: "posts" })).rejects.toMatchObject({ code: "SOCIAL_NEEDS_CONNECTION" });
  const tool = socialToolHandlers({ social: service }).space_social_read;
  expect(await tool({ network: "REDDIT", what: "posts" }, { owner: "user:a" } as Parameters<typeof tool>[1])).toMatchObject({ ok: true, result: expect.stringContaining("not connected") });
});

it("refreshes an expiring token once for parallel calls and keeps the rotated refresh token", async () => {
  const { service, repository, relayCalls, provider, setTokenAnswer } = setup();
  await service.complete("user:a", (await service.start("user:a", "X", null)).state, null);
  repository.rows[0]!.accessExpiresAt = new Date(Date.now() + 30_000).toISOString();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  setTokenAnswer(async () => { await gate; return { access_token: "x-access-2", refresh_token: "x-refresh-2", expires_in: 7200 }; });
  const posts = [service.post("user:a", { network: "X", text: "one", title: null, target: null }), service.post("user:a", { network: "X", text: "two", title: null, target: null })];
  await new Promise((resolve) => setTimeout(resolve, 10));
  release();
  expect(await Promise.all(posts)).toEqual(["https://x.com/nous/status/99", "https://x.com/nous/status/99"]);
  expect(relayCalls.filter((c) => c.grant_type === "refresh_token")).toEqual([{ grant_type: "refresh_token", network: "X", refresh_token: "x-refresh-1" }]);
  expect(provider.filter((c) => c.url === "https://api.x.com/2/tweets").map((c) => (c.init.headers as Record<string, string>).authorization)).toEqual(["Bearer x-access-2", "Bearer x-access-2"]);
  // The next refresh spends the rotated one.
  repository.rows[0]!.accessExpiresAt = new Date(Date.now() + 30_000).toISOString();
  setTokenAnswer(async () => ({ access_token: "x-access-3", expires_in: 7200 }));
  await service.read("user:a", { network: "X", what: "posts" });
  expect(relayCalls.at(-1)).toMatchObject({ refresh_token: "x-refresh-2" });
});

it("asks for a new sign-in when the network refuses the refresh", async () => {
  const { service, repository, setTokenAnswer } = setup();
  await service.complete("user:a", (await service.start("user:a", "X", null)).state, null);
  repository.rows[0]!.accessExpiresAt = new Date(Date.now() - 1000).toISOString();
  const { ConnectorError } = await import("../src/dot-connectors.js");
  setTokenAnswer(async () => { throw new ConnectorError(400, "SOCIAL_INVALID_GRANT", "invalid_grant"); });
  await expect(service.read("user:a", { network: "X", what: "posts" })).rejects.toMatchObject({ code: "SOCIAL_RECONNECT" });
});

it("Bluesky signs in with an app password only, and the routes refuse automation sessions", async () => {
  const { service, repository } = setup();
  const app = Fastify();
  app.addHook("onRequest", async (request) => {
    const role = request.headers["x-test"];
    if (role) (request as unknown as { user: Record<string, unknown> }).user = { id: "user:a", ...(role === "automation" ? { automationScope: "x" } : {}) };
  });
  registerSocialConnectionRoutes(app, service, { routeOptions: {}, authenticatedOwner: async () => "user:a" });
  const login = (appPassword: string, role = "user") => app.inject({ method: "POST", url: "/api/social-connections/bluesky", headers: { "x-test": role }, payload: { handle: "@nous.bsky.social", appPassword } });
  expect((await login("my-real-password")).statusCode).toBe(400);
  expect((await login("abcd-efgh-ijkl-mnop", "automation")).statusCode).toBe(403);
  expect((await app.inject({ method: "GET", url: "/api/social-connections" })).statusCode).toBe(401);
  const done = await login("abcd-efgh-ijkl-mnop");
  expect([done.statusCode, done.json().handle]).toEqual([200, "@nous.bsky.social"]);
  expect(JSON.stringify(repository.rows)).not.toContain("abcd-efgh-ijkl-mnop");
  expect((await login("zzzz-zzzz-zzzz-zzzz")).json().error.code).toBe("SOCIAL_BLUESKY_LOGIN");
  const id = done.json().connectionId as string;
  expect((await app.inject({ method: "DELETE", url: `/api/social-connections/${id}`, headers: { "x-test": "user" } })).json()).toEqual({ connectionId: id, disconnected: true });
  expect(repository.rows).toHaveLength(0);
  await app.close();
});
