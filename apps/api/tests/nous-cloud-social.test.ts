import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { expect, it } from "vitest";
import { hashGatewayApiKey } from "@space/gateway";
import { NOUS_CLOUD_SOCIAL_REDIRECT, registerNousCloudSocialRoutes } from "../src/nous-cloud-social.js";

// Plan clipboard:pYBMqb_11b-v step 2: stable builds the consent URL, takes the redirect and exchanges the code only for the box that started it.
const BOX = "sk-sgw-boxkeyboxkeyboxkeyboxkeyboxkey01";
const OTHER_BOX = "sk-sgw-otherboxotherboxotherboxother001";
const keys = new Map([
  [hashGatewayApiKey(BOX), { name: "Nous Cloud f91d383f650fc052", isActive: true, expiresAt: null, allowedProviders: ["codex"] }],
  [hashGatewayApiKey(OTHER_BOX), { name: "Nous Cloud 0000000000000001", isActive: true, expiresAt: null, allowedProviders: ["codex"] }],
  [hashGatewayApiKey("sk-sgw-operatorkeyoperatorkeyoperator01"), { name: "Operator laptop", isActive: true, expiresAt: null, allowedProviders: ["codex"] }]
]);
const verifier = "v".repeat(43);
const challenge = createHash("sha256").update(verifier).digest("base64url");

function setup(answers: Array<[number, unknown]>, clientsDir = join(tmpdir(), "social-clients-missing-dir")) {
  const dir = mkdtempSync(join(tmpdir(), "social-clients-"));
  const clientsFile = join(dir, "clients.json");
  writeFileSync(clientsFile, JSON.stringify({ X: { clientId: "x-id", clientSecret: "x-secret" }, META: { clientId: "m-id", clientSecret: "m-secret" },
    THREADS: { clientId: "t-id", clientSecret: "t-secret" } }));
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const [status, body] = answers.shift() ?? [500, { error: "unexpected call" }];
    return Response.json(body, { status });
  }) as unknown as typeof fetch;
  const app = Fastify();
  const resolver = async (hostname: string) => [{ address: hostname.startsWith("rebind.") ? "10.0.0.7" : "93.184.216.34", family: 4 }];
  registerNousCloudSocialRoutes(app, { routeOptions: {}, fetchImpl, resolver, clientsFile, clientsDir, google: { clientId: "g-id", clientSecret: "g-secret" },
    gateway: { url: "http://127.0.0.1:4920/", keyByHash: async (hash) => keys.get(hash) ?? null } });
  const as = (key: string | null) => (key ? { authorization: `Bearer ${key}` } : {});
  const start = async (network: string, extra: Record<string, unknown> = {}) =>
    app.inject({ method: "POST", url: "/api/nous-cloud/gateway/social/start", headers: as(BOX), payload: { network, codeChallenge: challenge, ...extra } });
  const token = (payload: unknown, key: string | null = BOX) => app.inject({ method: "POST", url: "/api/nous-cloud/gateway/social/token", headers: as(key), payload });
  return { app, calls, start, token, as };
}

it("lists configured networks only to a Nous Cloud key", async () => {
  const { app, as } = setup([]);
  for (const key of [null, "sk-sgw-operatorkeyoperatorkeyoperator01"]) {
    expect((await app.inject({ url: "/api/nous-cloud/gateway/social/networks", headers: as(key) })).statusCode).toBe(401);
  }
  const listed = (await app.inject({ url: "/api/nous-cloud/gateway/social/networks", headers: as(BOX) })).json().networks as Array<{ network: string; configured: boolean }>;
  expect(listed.filter((n) => n.configured).map((n) => n.network).sort()).toEqual(["BLUESKY", "MASTODON", "META", "THREADS", "X", "YOUTUBE"]);
  await app.close();
});

it("reads one <NETWORK>.json per key from the clients dir, over the legacy file; a missing dir keeps the legacy file", async () => {
  const clientsDir = mkdtempSync(join(tmpdir(), "social-dir-"));
  writeFileSync(join(clientsDir, "X.json"), JSON.stringify({ clientId: "x-dir-id", clientSecret: "x-dir-secret" }));
  writeFileSync(join(clientsDir, "LINKEDIN.json"), JSON.stringify({ clientId: "li-id", clientSecret: "li-secret" }));
  writeFileSync(join(clientsDir, "TIKTOK.json"), "not json");
  const withDir = setup([], clientsDir);
  const configured = async (app: typeof withDir.app) => ((await app.inject({ url: "/api/nous-cloud/gateway/social/networks", headers: withDir.as(BOX) })).json()
    .networks as Array<{ network: string; configured: boolean }>).filter((n) => n.configured).map((n) => n.network).sort();
  expect(await configured(withDir.app)).toEqual(["BLUESKY", "LINKEDIN", "MASTODON", "META", "THREADS", "X", "YOUTUBE"]);
  expect(new URL((await withDir.start("X")).json().url).searchParams.get("client_id")).toBe("x-dir-id");
  await withDir.app.close();
  const legacy = setup([]);
  expect(await configured(legacy.app)).toEqual(["BLUESKY", "MASTODON", "META", "THREADS", "X", "YOUTUBE"]);
  expect(new URL((await legacy.start("X")).json().url).searchParams.get("client_id")).toBe("x-id");
  await legacy.app.close();
});

it("X: PKCE consent, callback back to the app, pending until then, then one exchange bound to the starting box", async () => {
  const { app, calls, start, token } = setup([[200, { access_token: "xa", refresh_token: "xr", expires_in: 7200, scope: "tweet.read" }]]);
  const started = await start("X");
  expect(started.statusCode).toBe(200);
  const { url, state } = started.json() as { url: string; state: string };
  const consent = new URL(url);
  expect(consent.origin + consent.pathname).toBe("https://x.com/i/oauth2/authorize");
  expect(Object.fromEntries(consent.searchParams)).toMatchObject({ client_id: "x-id", redirect_uri: NOUS_CLOUD_SOCIAL_REDIRECT, state, code_challenge: challenge, code_challenge_method: "S256" });
  expect(url).not.toContain("x-secret");

  expect((await token({ grant_type: "authorization_code", state, code_verifier: verifier })).statusCode).toBe(409);
  const back = await app.inject({ url: `/api/nous-cloud/gateway/social/callback?state=${state}&code=abc` });
  expect([back.statusCode, back.headers.location]).toEqual([302, "nouscloud://social?network=X&result=connected"]);
  // Another box, or the right box with another verifier, gets the same refusal and does not spend the code.
  expect((await token({ grant_type: "authorization_code", state, code_verifier: verifier }, OTHER_BOX)).json().error).toBe("invalid_grant");
  expect((await token({ grant_type: "authorization_code", state, code_verifier: "w".repeat(43) })).json().error).toBe("invalid_grant");
  expect(calls).toHaveLength(0);

  const done = await token({ grant_type: "authorization_code", state, code_verifier: verifier });
  expect([done.statusCode, done.json().access_token]).toEqual([200, "xa"]);
  expect(calls[0]!.url).toBe("https://api.x.com/2/oauth2/token");
  expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe(`Basic ${Buffer.from("x-id:x-secret").toString("base64")}`);
  expect(Object.fromEntries(new URLSearchParams(String(calls[0]!.init.body)))).toEqual({ grant_type: "authorization_code", code: "abc", redirect_uri: NOUS_CLOUD_SOCIAL_REDIRECT, code_verifier: verifier });
  // The code is spent once.
  expect((await token({ grant_type: "authorization_code", state, code_verifier: verifier })).json().error).toBe("invalid_grant");
  expect((await app.inject({ url: "/api/nous-cloud/gateway/social/callback?state=unknown&code=abc" })).statusCode).toBe(400);
  await app.close();
});

it("Meta: secret in the body, then the long-lived token; a refusal at consent comes back as access_denied", async () => {
  const { app, calls, start, token } = setup([[200, { access_token: "short", expires_in: 3600 }], [200, { access_token: "long", expires_in: 5184000 }]]);
  const { state } = (await start("META")).json() as { state: string };
  await app.inject({ url: `/api/nous-cloud/gateway/social/callback?state=${state}&code=mc` });
  const done = await token({ grant_type: "authorization_code", state, code_verifier: verifier });
  expect(done.json()).toEqual({ access_token: "long", expires_in: 5184000 });
  expect(Object.fromEntries(new URLSearchParams(String(calls[0]!.init.body)))).toMatchObject({ client_id: "m-id", client_secret: "m-secret", code: "mc" });
  expect(new URL(calls[1]!.url).searchParams.get("grant_type")).toBe("fb_exchange_token");

  const denied = (await start("META")).json() as { state: string };
  const back = await app.inject({ url: `/api/nous-cloud/gateway/social/callback?state=${denied.state}&error=access_denied` });
  expect(back.headers.location).toBe("nouscloud://social?network=META&result=denied");
  expect((await token({ grant_type: "authorization_code", state: denied.state, code_verifier: verifier })).json().error).toBe("access_denied");
  await app.close();
});

it("refreshes through the network's own way and refuses networks without a developer app", async () => {
  const { app, calls, start, token } = setup([[200, { access_token: "t2", expires_in: 5184000 }], [400, { error: "invalid_grant" }]]);
  expect((await token({ grant_type: "refresh_token", network: "THREADS", refresh_token: "threads-long-token" })).json().access_token).toBe("t2");
  expect(new URL(calls[0]!.url).pathname).toBe("/refresh_access_token");
  // The provider's refusal goes back as it is, so the box asks for a new sign-in.
  const refused = await token({ grant_type: "refresh_token", network: "X", refresh_token: "x-refresh-token" });
  expect([refused.statusCode, refused.json().error]).toEqual([400, "invalid_grant"]);
  expect((await token({ grant_type: "refresh_token", network: "LINKEDIN", refresh_token: "li-refresh-token" })).statusCode).toBe(503);
  expect((await start("LINKEDIN")).statusCode).toBe(503);
  expect((await start("X", { instance: "mastodon.social" })).statusCode).toBe(400);
  expect((await token({ grant_type: "refresh_token", network: "X", refresh_token: "x-refresh-token" }, null)).statusCode).toBe(401);
  await app.close();
});

it("Mastodon: registers Nous Cloud once per instance and refuses non-public hosts", async () => {
  const { app, calls, start } = setup([[200, { client_id: "md-id", client_secret: "md-secret" }]]);
  const first = await start("MASTODON", { instance: "Mastodon.Social" });
  expect(new URL(first.json().url).origin).toBe("https://mastodon.social");
  await start("MASTODON", { instance: "mastodon.social" });
  expect(calls.map((c) => c.url)).toEqual(["https://mastodon.social/api/v1/apps"]);
  for (const instance of ["127.0.0.1", "box.internal", "evil.test:8080"]) expect((await start("MASTODON", { instance })).statusCode, instance).toBe(400);
  // A public-looking name that resolves to a private address is refused before any call to it (CodeQL 1376).
  expect((await start("MASTODON", { instance: "rebind.example.com" })).statusCode).toBe(400);
  expect(calls).toHaveLength(1);
  await app.close();
});
