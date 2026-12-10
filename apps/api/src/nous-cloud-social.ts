import { createHash, randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { FastifyInstance, RouteShorthandOptions } from "fastify";
import { z } from "zod";
import { SPACE_AGENT_HOME, SPACE_INSTALL_ROOT, socialInstanceSchema, socialNetworkSchema, type SocialNetwork } from "@space/contracts";
import { hashGatewayApiKey, readPresentedApiKey } from "@space/gateway";
import { activeNousCloudKey, type NousCloudGateway } from "./nous-cloud-routes.js";
import { isPublicAddress, publicTarget } from "./public-url-fetch.js";

/**
 * Nous Cloud Connections, stable's side (docs/agents/nous-cloud-social-connections.md): a box has no fixed origin and no client
 * secrets, so stable builds each network's consent URL, receives the provider's redirect, and exchanges or refreshes the code with
 * the client secret for the box that started it. Tokens go back to that box (it keeps them sealed); nothing is kept or logged here.
 */
const PREFIX = "/api/nous-cloud/gateway/social";
export const NOUS_CLOUD_SOCIAL_PATHS = ["networks", "start", "token", "callback"].map((path) => `${PREFIX}/${path}`);
/** The one redirect URI every network's developer app registers; oll4.com forwards it to stable (nginx allow-list). */
export const NOUS_CLOUD_SOCIAL_REDIRECT = `https://oll4.com${PREFIX}/callback`;
/** Legacy fallback `{ "X": {"clientId", "clientSecret"}, ... }`, 600; read per request so a network added there works without a restart. */
const CLIENTS_FILE = join(SPACE_INSTALL_ROOT, "secrets", "space-nous-cloud-social.json");
/** One `<NETWORK>.json` `{"clientId","clientSecret"}` per Vault key, outside the install root because space_vault_key_install refuses paths there; wins over CLIENTS_FILE. */
const CLIENTS_DIR = process.env.SPACE_NOUS_CLOUD_SOCIAL_DIR || join(SPACE_AGENT_HOME, ".local", "share", "space-nous-cloud-social");
/** Where the provider's redirect sends the phone back: the Nous Cloud app's auth session closes on it. */
const APP_RETURN = "nouscloud://social";
const GRAPH = "v21.0";
const PENDING_MS = 10 * 60_000;
const USER_AGENT = "web:nous-cloud:1.0 (by SpaceApp)";

type OAuthNetwork = Exclude<SocialNetwork, "BLUESKY">;
type Client = { clientId: string; clientSecret: string };
type Spec = { authorize: (instance: string | null) => string; token: (instance: string | null) => string; scopes: string;
  basicAuth?: boolean; clientIdParam?: string; pkce?: boolean; extra?: Record<string, string> };
const at = (url: string) => () => url;
// Read scopes everywhere; posting scopes only where a Marketing Copilot channel posts through them (X, LinkedIn, Reddit).
const NETWORKS: Record<OAuthNetwork, Spec> = {
  X: { authorize: at("https://x.com/i/oauth2/authorize"), token: at("https://api.x.com/2/oauth2/token"), scopes: "tweet.read tweet.write users.read offline.access", basicAuth: true, pkce: true },
  LINKEDIN: { authorize: at("https://www.linkedin.com/oauth/v2/authorization"), token: at("https://www.linkedin.com/oauth/v2/accessToken"), scopes: "openid profile w_member_social" },
  META: { authorize: at(`https://www.facebook.com/${GRAPH}/dialog/oauth`), token: at(`https://graph.facebook.com/${GRAPH}/oauth/access_token`),
    scopes: "public_profile,pages_show_list,pages_read_engagement,instagram_basic" },
  THREADS: { authorize: at("https://threads.net/oauth/authorize"), token: at("https://graph.threads.net/oauth/access_token"), scopes: "threads_basic" },
  YOUTUBE: { authorize: at("https://accounts.google.com/o/oauth2/v2/auth"), token: at("https://oauth2.googleapis.com/token"), scopes: "https://www.googleapis.com/auth/youtube.readonly",
    pkce: true, extra: { access_type: "offline", prompt: "consent" } },
  TIKTOK: { authorize: at("https://www.tiktok.com/v2/auth/authorize/"), token: at("https://open.tiktokapis.com/v2/oauth/token/"), scopes: "user.info.basic,video.list", clientIdParam: "client_key" },
  REDDIT: { authorize: at("https://www.reddit.com/api/v1/authorize"), token: at("https://www.reddit.com/api/v1/access_token"), scopes: "identity read submit", basicAuth: true,
    extra: { duration: "permanent" } },
  MASTODON: { authorize: (instance) => `https://${instance}/oauth/authorize`, token: (instance) => `https://${instance}/oauth/token`, scopes: "read" }
};
const oauthNetwork = socialNetworkSchema.exclude(["BLUESKY"]);
const startRequest = z.object({ network: oauthNetwork, codeChallenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/), instance: socialInstanceSchema.optional() }).strict()
  .refine((value) => (value.network === "MASTODON") === Boolean(value.instance), "A Mastodon sign-in names its instance; no other network does.");
const tokenRequest = z.discriminatedUnion("grant_type", [
  z.object({ grant_type: z.literal("authorization_code"), state: z.string().regex(/^[A-Za-z0-9_-]{43}$/), code_verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/) }).strict(),
  z.object({ grant_type: z.literal("refresh_token"), network: oauthNetwork.exclude(["MASTODON"]), refresh_token: z.string().min(10).max(4096) }).strict()
]);
type Pending = { keyHash: string; network: OAuthNetwork; challenge: string; instance: string | null; client: Client; code?: string; denied?: boolean; expiresAt: number };

export function registerNousCloudSocialRoutes(app: FastifyInstance, options: { routeOptions: Pick<RouteShorthandOptions, "config">; gateway?: NousCloudGateway;
  /** The sign-in web client: YouTube uses it when the clients file names none. */ google?: Client | null; fetchImpl?: typeof fetch; clientsFile?: string; clientsDir?: string;
  /** Tests only: DNS for Mastodon instance names. */ resolver?: (hostname: string) => Promise<Array<{ address: string; family: number }>> }) {
  const gateway = options.gateway;
  if (!gateway) return;
  const fetchImpl = options.fetchImpl ?? fetch;
  const resolver = options.resolver ?? ((hostname: string) => lookup(hostname, { all: true }));
  // CodeQL 1376: a box user names the instance, so a public-looking name that resolves to a private address must not be called.
  // shortcut: the address is checked, not pinned, so a DNS rebind between check and fetch stays open; pin it with an undici dispatcher if Mastodon use grows past a few boxes.
  const publicInstance = (instance: string) => publicTarget(new URL(`https://${instance}/`), resolver, isPublicAddress).then(() => true, () => false);
  // shortcut: pending sign-ins and Mastodon app registrations live in memory; an API restart means the user taps Connect again.
  const pending = new Map<string, Pending>();
  const mastodonApps = new Map<string, Client>();
  const keyHashOf = async (headers: Parameters<typeof readPresentedApiKey>[0]) => {
    const presented = readPresentedApiKey(headers);
    return presented && await activeNousCloudKey(gateway, presented) ? hashGatewayApiKey(presented) : null;
  };
  const clientSchema = z.object({ clientId: z.string().min(1), clientSecret: z.string().min(1) });
  const readJson = (path: string) => readFile(path, "utf8").then((text) => JSON.parse(text) as unknown).catch(() => null);
  const clients = async (): Promise<Partial<Record<OAuthNetwork, Client>>> => {
    const parsed = z.record(z.string(), clientSchema).safeParse(await readJson(options.clientsFile ?? CLIENTS_FILE));
    const file = (parsed.success ? parsed.data : {}) as Partial<Record<OAuthNetwork, Client>>;
    const dir = options.clientsDir ?? CLIENTS_DIR;
    const perNetwork = Object.fromEntries((await Promise.all(oauthNetwork.options.map(async (network) =>
      [network, clientSchema.safeParse(await readJson(join(dir, `${network}.json`))).data] as const))).filter(([, client]) => client));
    return { ...(options.google ? { YOUTUBE: options.google } : {}), ...file, ...perNetwork };
  };
  const json = async (response: Response) => ({ status: response.status, text: await response.text() });
  /** The network's token endpoint with the client's credentials in the place it wants them. */
  async function tokenCall(network: OAuthNetwork, client: Client, instance: string | null, params: Record<string, string>) {
    const spec = NETWORKS[network];
    if (instance && !await publicInstance(instance)) return { status: 400, text: JSON.stringify({ error: "invalid_request", error_description: "Give a public instance host name." }) };
    const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded", accept: "application/json", "user-agent": USER_AGENT };
    const body = new URLSearchParams(params);
    if (spec.basicAuth) headers.authorization = `Basic ${Buffer.from(`${client.clientId}:${client.clientSecret}`).toString("base64")}`;
    else { body.set(spec.clientIdParam ?? "client_id", client.clientId); body.set("client_secret", client.clientSecret); }
    return json(await fetchImpl(spec.token(instance), { method: "POST", headers, body, signal: AbortSignal.timeout(20_000) }));
  }
  /** Meta's and Threads' code gives a one-hour token; the 60-day one comes from a second call with the secret (and refreshes the same way for Meta). */
  async function longLived(network: "META" | "THREADS", client: Client, token: string) {
    const url = network === "META"
      ? `https://graph.facebook.com/${GRAPH}/oauth/access_token?${new URLSearchParams({ grant_type: "fb_exchange_token", client_id: client.clientId, client_secret: client.clientSecret, fb_exchange_token: token })}`
      : `https://graph.threads.net/access_token?${new URLSearchParams({ grant_type: "th_exchange_token", client_secret: client.clientSecret, access_token: token })}`;
    return json(await fetchImpl(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(20_000) }));
  }
  async function mastodonApp(instance: string): Promise<Client | null> {
    const known = mastodonApps.get(instance);
    if (known) return known;
    const answer = await fetchImpl(`https://${instance}/api/v1/apps`, { method: "POST", signal: AbortSignal.timeout(15_000), redirect: "error",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ client_name: "Nous Cloud", redirect_uris: NOUS_CLOUD_SOCIAL_REDIRECT, scopes: NETWORKS.MASTODON.scopes, website: "https://nouscloud.example" }) }).catch(() => null);
    const app = answer?.ok ? z.object({ client_id: z.string().min(1), client_secret: z.string().min(1) }).safeParse(await answer.json().catch(() => null)) : null;
    if (!app?.success) return null;
    const client = { clientId: app.data.client_id, clientSecret: app.data.client_secret };
    mastodonApps.set(instance, client);
    return client;
  }
  const refused = { error: "invalid_client", error_description: "Not an active Nous Cloud key of this SpaceApp." };

  app.get(`${PREFIX}/networks`, options.routeOptions, async (request, reply) => {
    if (!await keyHashOf(request.headers)) return reply.code(401).send(refused);
    const configured = await clients();
    // Bluesky signs in on the box itself and Mastodon registers per instance, so neither needs a client here.
    return { networks: socialNetworkSchema.options.map((network) => ({ network, configured: network === "BLUESKY" || network === "MASTODON" || Boolean(configured[network as OAuthNetwork]) })) };
  });

  app.post(`${PREFIX}/start`, options.routeOptions, async (request, reply) => {
    const keyHash = await keyHashOf(request.headers);
    if (!keyHash) return reply.code(401).send(refused);
    const asked = startRequest.safeParse(request.body);
    if (!asked.success) return reply.code(400).send({ error: "invalid_request", error_description: asked.error.issues[0]?.message ?? "invalid request" });
    const { network, codeChallenge } = asked.data;
    const instance = asked.data.instance ?? null;
    if (instance && !await publicInstance(instance)) return reply.code(400).send({ error: "invalid_request", error_description: "Give a public instance host name." });
    const client = network === "MASTODON" ? await mastodonApp(instance!) : (await clients())[network];
    if (!client) return reply.code(503).send({ error: "not_configured", error_description: network === "MASTODON"
      ? `${instance} did not accept Nous Cloud as an app; check the instance name.` : `${network} has no developer app on this SpaceApp yet.` });
    const now = Date.now();
    for (const [key, entry] of pending) if (entry.expiresAt <= now) pending.delete(key);
    const state = randomBytes(32).toString("base64url");
    pending.set(state, { keyHash, network, challenge: codeChallenge, instance, client, expiresAt: now + PENDING_MS });
    const spec = NETWORKS[network];
    const url = new URL(spec.authorize(instance));
    url.search = new URLSearchParams({ response_type: "code", [spec.clientIdParam ?? "client_id"]: client.clientId, redirect_uri: NOUS_CLOUD_SOCIAL_REDIRECT,
      scope: spec.scopes, state, ...(spec.pkce ? { code_challenge: codeChallenge, code_challenge_method: "S256" } : {}), ...spec.extra }).toString();
    return { url: url.toString(), state, expiresAt: new Date(now + PENDING_MS).toISOString() };
  });

  // The provider's redirect (no key: the phone's browser). It only records the code for the box that started the sign-in.
  app.get(`${PREFIX}/callback`, options.routeOptions, async (request, reply) => {
    const query = z.object({ state: z.string().max(100).optional(), code: z.string().min(1).max(4096).optional(), error: z.string().max(200).optional() }).passthrough().safeParse(request.query);
    const entry = query.success && query.data.state ? pending.get(query.data.state) : undefined;
    if (!query.success || !entry || entry.expiresAt <= Date.now()) {
      return reply.code(400).type("text/plain; charset=utf-8").send("This sign-in expired. Open Nous Cloud and tap Connect again.");
    }
    if (query.data.code && !query.data.error) entry.code = query.data.code; else entry.denied = true;
    return reply.redirect(`${APP_RETURN}?${new URLSearchParams({ network: entry.network, result: entry.denied ? "denied" : "connected" })}`);
  });

  app.post(`${PREFIX}/token`, options.routeOptions, async (request, reply) => {
    const keyHash = await keyHashOf(request.headers);
    if (!keyHash) return reply.code(401).send(refused);
    const asked = tokenRequest.safeParse(request.body);
    if (!asked.success) return reply.code(400).send({ error: "invalid_request" });
    try {
      if (asked.data.grant_type === "refresh_token") {
        const { network, refresh_token } = asked.data;
        const client = (await clients())[network];
        if (!client) return reply.code(503).send({ error: "not_configured" });
        const answer = network === "META" ? await longLived("META", client, refresh_token)
          : network === "THREADS" ? await json(await fetchImpl(`https://graph.threads.net/refresh_access_token?${new URLSearchParams({ grant_type: "th_refresh_token", access_token: refresh_token })}`,
            { headers: { accept: "application/json" }, signal: AbortSignal.timeout(20_000) }))
          : await tokenCall(network, client, null, { grant_type: "refresh_token", refresh_token });
        return reply.code(answer.status).type("application/json").send(answer.text);
      }
      const { state, code_verifier } = asked.data;
      const entry = pending.get(state);
      // Another box's sign-in, or a verifier that is not this sign-in's: the same answer as an unknown one.
      if (!entry || entry.keyHash !== keyHash || entry.expiresAt <= Date.now() || createHash("sha256").update(code_verifier).digest("base64url") !== entry.challenge) {
        return reply.code(400).send({ error: "invalid_grant", error_description: "This sign-in expired. Tap Connect again." });
      }
      if (entry.denied) { pending.delete(state); return reply.code(400).send({ error: "access_denied", error_description: "The sign-in was cancelled or not allowed." }); }
      if (!entry.code) return reply.code(409).send({ error: "authorization_pending", error_description: "The sign-in has not finished yet." });
      pending.delete(state);
      const params = { grant_type: "authorization_code", code: entry.code, redirect_uri: NOUS_CLOUD_SOCIAL_REDIRECT, ...(NETWORKS[entry.network].pkce ? { code_verifier } : {}) };
      const answer = await tokenCall(entry.network, entry.client, entry.instance, params);
      if (answer.status === 200 && (entry.network === "META" || entry.network === "THREADS")) {
        const short = z.object({ access_token: z.string().min(1) }).passthrough().safeParse(JSON.parse(answer.text));
        if (short.success) {
          const long = await longLived(entry.network, entry.client, short.data.access_token);
          return reply.code(long.status).type("application/json").send(long.text);
        }
      }
      return reply.code(answer.status).type("application/json").send(answer.text);
    } catch {
      return reply.code(502).send({ error: "temporarily_unavailable" });
    }
  });
}
