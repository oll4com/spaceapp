import { createHash, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import type { FastifyInstance, FastifyReply, FastifyRequest, RouteShorthandOptions } from "fastify";
import { z } from "zod";
import { NOUS_FREE_POOLS, SPACE_INSTALL_ROOT, type NousCloudDay, type NousCloudInstall, type NousCloudModel, type NousCloudReport, type NousCloudRollout } from "@space/contracts";
import { hashGatewayApiKey, isClaudeCodeRequest, NOUS_CLOUD_KEY_PREFIX, readPresentedApiKey } from "@space/gateway";
import { sendApiError } from "./http-errors.js";
import { chatOnClaude } from "./nous-cloud-chat-claude.js";
import { searchYouTube } from "./nous/youtube-tools.js";
import type { GatewayAdminService } from "./gateway/gateway-service.js";

/**
 * Nous Cloud telemetry (docs/agents/nous-cloud-telemetry.md): oll4.com keeps each install's events, daily usage and the provisioner's
 * latest sandbox snapshot; this reads them with the shared read key and shapes one row per install. Never returns the invite or a key.
 */
const STATS_URL = "https://oll4.com/beta/api/cloud-stats";
const KEY_FILE = join(SPACE_INSTALL_ROOT, "secrets", "space-nous-cloud-stats.key");
// The provisioner snapshots a running sandbox and posts usage every 5 minutes; two missed ticks means it sleeps.
const RUNNING_WITHIN_MS = 11 * 60_000;

type Raw = Record<string, unknown>;
const obj = (value: unknown): Raw => (value && typeof value === "object" && !Array.isArray(value) ? value as Raw : {});
const list = (value: unknown): Raw[] => (Array.isArray(value) ? value.map(obj) : []);
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : typeof value === "string" && value.trim() && Number.isFinite(Number(value)) ? Number(value) : null);
const str = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
/** oll4.com sends epoch seconds; the sandbox's Postgres sends ISO text. */
const iso = (value: unknown): string | null => {
  const ms = typeof value === "number" ? value * 1000 : typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};
const pair = (value: unknown) => (Array.isArray(value) && value.length === 2 && value.every((item) => num(item) != null) ? value.map(Number) as [number, number] : null);
const latest = (...values: Array<string | null>) => values.filter((value): value is string => !!value).sort().at(-1) ?? null;

const STAGES = ["stage 0 (your boxes)", "stage 1 (5 %)", "stage 2 (25 %)", "stage 3 (everyone)"];

/** The provisioner's `rollout` line (oll4-cloud, plan clipboard:wlUxcV7ZoUHe step 12) → the fleet's rollout and its one sentence. */
export function nousCloudRollout(raw: unknown): NousCloudRollout | null {
  const r = obj(raw);
  const target = str(r.v), at = iso(r.at);
  if (!target || !at) return null;
  const mode = r.mode === "rollback" ? "rollback" as const : "upgrade" as const;
  const stage = Math.min(3, Math.max(0, num(r.stage) ?? 3));
  const n = (value: unknown) => num(value) ?? 0;
  const view = { at, target, mode, previous: str(r.prev), stage, stageAt: iso(r.stageAt), halted: str(r.halted),
    boxes: n(r.boxes), inStage: n(r.inStage), onTarget: n(r.onTarget), failed: n(r.failed), quarantine: n(r.quarantine) };
  const head = mode === "rollback" ? `Rollback to ${target}${view.previous ? ` from ${view.previous}` : ""}` : `Rollout ${target}${view.previous ? ` (from ${view.previous})` : ""}, ${STAGES[stage]}`;
  const line = `${head}: ${view.onTarget} of ${view.boxes} boxes on ${target} (${view.inStage} in the open stages), ${view.failed} failed, ${view.quarantine} in quarantine. `
    + (view.halted ? `Halted: ${view.halted}.` : "Running.");
  return { ...view, line };
}

/** Pure: oll4.com's cloud-stats answer → the admin view. `days` bounds the per-day rows (the sandbox reports 90 days). */
export function nousCloudView(raw: unknown, days: number, nowMs = Date.now()): NousCloudReport {
  const since = new Date(nowMs - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  const installs = list(obj(raw).installs).map((row): NousCloudInstall => {
    const box = obj(row.box);
    const db = obj(box.db);
    const boxAt = iso(box.at);
    const usdPerHour = num(box.usdPerHour);
    const byDay = new Map<string, NousCloudDay>();
    const day = (d: string) => byDay.get(d) ?? byDay.set(d, { d, sandboxSeconds: 0, sandboxCostUsd: null, requests: 0, errors: 0, tokens: 0, modelCostUsd: 0, events: {} }).get(d)!;
    for (const entry of list(row.days)) {
      const d = str(entry.d);
      if (!d || d < since) continue;
      const target = day(d);
      target.sandboxSeconds = num(entry.seconds) ?? 0;
      target.events = Object.fromEntries(Object.entries(obj(entry.events)).map(([name, n]) => [name, num(n) ?? 0]));
    }
    const models = new Map<string, NousCloudModel>();
    for (const [source, rows] of [["nous", list(db.turns)], ["cli", list(db.clis)]] as const) {
      for (const entry of rows) {
        const d = str(entry.d);
        const model = str(entry.m) ?? "unknown";
        const requests = num(entry.n) ?? 0, errors = num(entry.e) ?? 0, tokens = num(entry.tk) ?? 0, cost = num(entry.c) ?? 0;
        if (!d || d < since) continue;
        const target = day(d);
        target.requests += requests; target.errors += errors; target.tokens += tokens; target.modelCostUsd += cost;
        const key = `${source}:${model}`;
        const sum = models.get(key) ?? models.set(key, { model, source, requests: 0, errors: 0, tokens: 0, costUsd: 0, free: true }).get(key)!;
        sum.requests += requests; sum.errors += errors; sum.tokens += tokens; sum.costUsd += cost;
        // shortcut: "free" means no API value was charged (free model or a connected subscription); upgrade when the sandbox reports the account kind.
        sum.free = sum.costUsd === 0;
      }
    }
    const dayRows = [...byDay.values()].sort((left, right) => right.d.localeCompare(left.d));
    for (const entry of dayRows) entry.sandboxCostUsd = usdPerHour == null ? null : entry.sandboxSeconds / 3600 * usdPerHour;
    const total = (pick: (entry: NousCloudDay) => number) => dayRows.reduce((sum, entry) => sum + pick(entry), 0);
    const up = obj(row.lastUpgrade), upAt = iso(up.at), upVersion = str(up.v);
    const lastEvent = obj(row.lastEvent), lastApp = obj(row.lastAppEvent), appError = obj(row.lastError), boxError = obj(db.lastError);
    const usageAt = lastEvent.event === "usage" ? iso(lastEvent.at) : null;
    const activeAt = latest(boxAt, usageAt);
    const revokedAt = iso(row.revoked);
    const appErrorAt = iso(appError.at), boxErrorAt = iso(boxError.at);
    const lastError = boxErrorAt && (!appErrorAt || boxErrorAt >= appErrorAt)
      ? { at: boxErrorAt, text: str(boxError.text) ?? "", source: "sandbox" as const }
      : appErrorAt ? { at: appErrorAt, text: [str(appError.reason) ?? "error", str(appError.version) && `app ${str(appError.version)}`].filter(Boolean).join(" · "), source: "app" as const } : null;
    return {
      person: num(row.person) ?? 0,
      name: str(row.name) ?? "",
      email: str(row.email) ?? "",
      status: revokedAt ? "revoked" : activeAt && nowMs - Date.parse(activeAt) <= RUNNING_WITHIN_MS ? "running" : "asleep",
      revokedAt,
      lastSeen: latest(iso(lastEvent.at), boxAt),
      app: { version: str(lastApp.version), device: str(lastApp.device), at: iso(lastApp.at), build: num(row.appVersion) },
      sandbox: boxAt ? {
        at: boxAt,
        uptimeSeconds: num(box.uptime),
        version: str(box.version),
        usdPerHour,
        dbBytes: num(db.dbBytes),
        disk: pair(box.disk) && { size: pair(box.disk)![0], used: pair(box.disk)![1] },
        memory: pair(box.mem) && { total: pair(box.mem)![0], used: pair(box.mem)![1] }
      } : null,
      upgrade: upAt && upVersion ? { at: upAt, version: upVersion, tries: num(up.n) ?? 0, result: str(up.r) ?? "unknown", why: str(up.why) } : null,
      lastTurn: iso(db.lastTurn),
      lastError,
      logins: num(db.logins),
      lastLogin: iso(db.lastLogin),
      models: [...models.values()].sort((left, right) => right.requests - left.requests),
      days: dayRows,
      totals: {
        sandboxSeconds: total((entry) => entry.sandboxSeconds),
        sandboxCostUsd: usdPerHour == null ? null : total((entry) => entry.sandboxCostUsd ?? 0),
        requests: total((entry) => entry.requests),
        errors: total((entry) => entry.errors),
        tokens: total((entry) => entry.tokens),
        modelCostUsd: total((entry) => entry.modelCostUsd)
      }
    };
  });
  return { at: new Date(nowMs).toISOString(), days, installs, rollout: nousCloudRollout(obj(raw).rollout) };
}

export class NousCloudUnavailableError extends Error {}

/** Reads oll4.com with the shared key; the key file missing means this instance is not set up for it. */
export async function readNousCloud(days: number, fetchImpl: typeof fetch = fetch, keyFile = KEY_FILE, retryMs = 2_000): Promise<NousCloudReport> {
  const key = (await readFile(keyFile, "utf8").catch(() => "")).trim();
  if (!key) throw new NousCloudUnavailableError("Nous Cloud stats key is not configured on this instance.");
  const get = () => fetchImpl(`${STATS_URL}?days=${days}`, { headers: { "X-Oll4-Key": key }, signal: AbortSignal.timeout(15_000) });
  let response = await get();
  // 14/12 05:26Z: one passing 503 failed space_ops_nous_cloud while the calls before and after read fine, so a gateway error is tried once more.
  if ([502, 503, 504].includes(response.status)) response = await new Promise((done) => setTimeout(done, retryMs)).then(get);
  if (!response.ok) throw new NousCloudUnavailableError(`oll4.com cloud-stats answered ${response.status}.`);
  return nousCloudView(await response.json(), days);
}

/**
 * Nous Cloud boxes reach this SpaceApp's Space Gateway here (plan clipboard:yw_pvUb_616N step 2): only /pools/space's model routes, which
 * pick the model and route (auto) within the key's own lists. The Gateway itself stays on loopback; only keys named "Nous Cloud ..." with a
 * provider list pass, so no other key of this install answers from the internet.
 */
const GATEWAY_PREFIX = "/api/nous-cloud/gateway/v1";
const PROVISION_PREFIX = "/api/nous-cloud/accounts";
const GATEWAY_ROUTES = [["POST", "messages"], ["POST", "chat/completions"], ["POST", "responses"], ["GET", "models"]] as const;
/** The box's Gemini step (Antigravity) in the Gemini API's own shape, which OpenCode's google provider speaks (operator 28/11: Claude, then Antigravity). */
const GEMINI_PREFIX = "/api/nous-cloud/gateway/v1beta";
// format: url
const GEMINI_CALL = /^([a-z0-9][a-z0-9.-]{0,80}):(generateContent|streamGenerateContent)$/;
/** A box's Gmail token requests (its Nous Cloud app's phone accounts): the web client's secret stays on this server. */
export const NOUS_CLOUD_GOOGLE_TOKEN_PATH = "/api/nous-cloud/gateway/google/token";
/** A box's direct photo edit & image generation requests (plan clipboard:GtELBRIS29fa). */
export const NOUS_CLOUD_IMAGES_PATH = "/api/nous-cloud/gateway/images/v1/generate";
const googleTokenRequest = z.discriminatedUnion("grant_type", [z.object({ grant_type: z.literal("authorization_code"), code: z.string().min(10).max(1024) }),
  z.object({ grant_type: z.literal("refresh_token"), refresh_token: z.string().min(10).max(1024) })]);
/** A box's central policy (nouscloud.example admin, Phase 4): its Gateway step order per turn kind (nous/nous-cloud-policy.ts reads it). */
export const NOUS_CLOUD_POLICY_PATH = `${GATEWAY_PREFIX}/policy`;
/** A box's YouTube search (nous/youtube-tools.ts): YouTube answers E2B egress with google.com/sorry, so this SpaceApp reads the results page for it. */
export const NOUS_CLOUD_YOUTUBE_PATH = `${GATEWAY_PREFIX}/youtube/search`;
const youtubeSearchRequest = z.object({ query: z.string().trim().min(1).max(200), long: z.boolean().optional() }).strict();
/** A box's Live voice through this SpaceApp (nous-cloud-live.ts): the session with the box's key, then its one-use voice socket. */
export const NOUS_CLOUD_LIVE_SESSION_PATH = `${GATEWAY_PREFIX}/live/session`;
export const NOUS_CLOUD_LIVE_VOICE_PATH = `${GATEWAY_PREFIX}/live/voice/:ticket`;
// The account-key route checks the provisioner's key itself.
export const NOUS_CLOUD_GATEWAY_PATHS = [...GATEWAY_ROUTES.map(([, path]) => `${GATEWAY_PREFIX}/${path}`), `${GEMINI_PREFIX}/models/:call`, NOUS_CLOUD_GOOGLE_TOKEN_PATH, NOUS_CLOUD_IMAGES_PATH, NOUS_CLOUD_POLICY_PATH, NOUS_CLOUD_YOUTUBE_PATH,
  NOUS_CLOUD_LIVE_SESSION_PATH, NOUS_CLOUD_LIVE_VOICE_PATH, "/api/nous-cloud/accounts/:account/gateway-key"];
const FORWARD_HEADERS = ["content-type", "accept", "anthropic-version", "anthropic-beta", "openai-beta", "user-agent"];
export { NOUS_CLOUD_KEY_PREFIX };
export type NousCloudGateway = {
  url: string;
  keyByHash: (keyHash: string) => Promise<{ name: string; isActive: boolean; expiresAt: string | null; allowedProviders?: string[] } | null>;
  service?: () => Pick<GatewayAdminService, "listApiKeys" | "createApiKey" | "regenerateApiKey" | "updateApiKey" | "getSettings">;
};
/** The oll4-cloud provisioner's key (step 3): it alone creates, rotates and revokes an account's Gateway key. */
const PROVISION_KEY_FILE = join(SPACE_INSTALL_ROOT, "secrets", "space-nous-cloud-provision.key");
/**
 * A new account key's defaults; the admin changes each in Space Gateway > Keys. Operator 28/11: Claude (Messages through /pools/space),
 * then the Gemini model the box names (antigravity, the Gemini route); Codex stays for boxes on run-spaceapp 1.2.5, whose turns use the chat API only.
 * Never the paid Claude API key. Its limits come from Gateway settings `nousCloudNewKeyLimits` (default US$5 a day; the nouscloud.example admin sets them).
 * The free pools serve the key's Auto once every declared route refused (operator 8/12, space-pool.ts; migration 0450 adds them to the older keys).
 */
const NEW_KEY = { trafficClass: "BACKGROUND", allowedProviders: ["claude", "antigravity", "codex", ...Object.values(NOUS_FREE_POOLS).map((pool) => pool.slug)] } as const;
/** Code Assist wraps each Gemini answer as {response}; the Gemini API shape is the answer itself. */
const unwrapCodeAssist = (value: unknown) => (value && typeof value === "object" && "response" in value ? (value as { response: unknown }).response : value);
/** The same unwrapping per SSE `data:` line, across chunk boundaries. */
export function unwrapCodeAssistSse(body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let rest = "";
  const line = (text: string) => {
    if (!text.startsWith("data:")) return text;
    try { return `data: ${JSON.stringify(unwrapCodeAssist(JSON.parse(text.slice(5))))}`; } catch { return text; }
  };
  return body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
      rest = lines.pop() ?? "";
      if (lines.length) controller.enqueue(encoder.encode(`${lines.map(line).join("\n")}\n`));
    },
    flush(controller) {
      const tail = rest + decoder.decode();
      if (tail) controller.enqueue(encoder.encode(line(tail)));
    }
  }));
}
/**
 * Every Gateway refusal of a box reaches it as 403, which no client retries: as a 429 the box's OpenCode retried each step ~110 s before its next
 * model ran (28/11 a spent key budget; 29/11 12:48Z reset box: Claude for a non-Claude-Code caller and Antigravity no_accounts, 3.7 min to "what time is it").
 * A box turn always has a next step (Claude, then Antigravity, then the key's Auto, whose last steps are the ranked free pools; never OpenCode's free model), and an exhausted chain retries the turn itself (NOUS_CLOUD_BUSY).
 */
async function relayRefusal(reply: FastifyReply, answer: Response) {
  return reply.code(403).send(await answer.text().catch(() => ""));
}
// shortcut: box Claude on the operator's Max accounts, temporary (operator 29/11); replace with per-user sign-in before public boxes
/** A box's real Claude Code names a bare Claude model; the explicit Claude route serves Claude Code on the Max accounts only, never the API key (claude-proxy.ts). */
const onClaudeMax = (body: unknown) => {
  const model = (body as { model?: unknown } | null)?.model;
  return typeof model === "string" && /^claude-/.test(model) ? { ...(body as object), model: `claude:${model}` } : body;
};
export const sameSecret = (given: string, expected: string) => {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return expected.length > 0 && timingSafeEqual(digest(given), digest(expected));
};

/** The presented key's Gateway record when it is an active "Nous Cloud" key with a provider list, else null. */
export async function activeNousCloudKey(gateway: NousCloudGateway | undefined, presented: string | null) {
  const key = presented && gateway ? await gateway.keyByHash(hashGatewayApiKey(presented)) : null;
  return key?.isActive && !(key.expiresAt && Date.parse(key.expiresAt) <= Date.now()) && key.name.startsWith(NOUS_CLOUD_KEY_PREFIX) && key.allowedProviders?.length ? key : null;
}

export function registerNousCloudRoutes(app: FastifyInstance, options: { routeOptions: Pick<RouteShorthandOptions, "config">; read?: typeof readNousCloud; gateway?: NousCloudGateway; fetchImpl?: typeof fetch; provisionKeyFile?: string;
  /** SPACE_NOUS_CLOUD_CLAUDE_MAX: a box's Claude Code on the Max accounts (onClaudeMax). */ claudeMax?: boolean;
  /** The sign-in web client: a box's Gmail connector exchanges and refreshes through it (NOUS_CLOUD_GOOGLE_TOKEN_PATH). */ google?: { clientId: string; clientSecret: string } | null }) {
  const read = options.read ?? readNousCloud;
  const gateway = options.gateway;
  const fetchImpl = options.fetchImpl ?? fetch;
  /** The presented key when it is an active "Nous Cloud" key with a provider list, else null. */
  const nousCloudKey = async (presented: string | null) => (await activeNousCloudKey(gateway, presented) ? presented : null);
  const notAKey = { type: "error", error: { type: "authentication_error", message: "Not an active Nous Cloud key of this SpaceApp." } };
  /** A model the admin's policy leaves out (allowedModels set); "auto" is the key's own pick. Refused 403 like every Gateway refusal (relayRefusal). */
  const outsidePolicy = async (model: unknown) => {
    const allowed = typeof model === "string" && model !== "auto" && gateway?.service ? (await gateway.service().getSettings()).nousCloudPolicy.allowedModels : undefined;
    return Boolean(allowed?.length && !allowed.includes(model as string));
  };
  const notInPolicy = { type: "error", error: { type: "permission_error", message: "This model is not in the Nous Cloud policy." } };
  const aborter = (reply: FastifyReply) => {
    const abort = new AbortController();
    reply.raw.on("close", () => { if (!reply.raw.writableFinished) abort.abort(); });
    return abort;
  };
  if (gateway) for (const [method, path] of GATEWAY_ROUTES) {
    // The Gateway's own body limit; SSE must not be buffered by compression.
    app.route({ method, url: `${GATEWAY_PREFIX}/${path}`, ...options.routeOptions, bodyLimit: 32 * 1024 * 1024, compress: false, handler: async (request, reply) => {
      const presented = await nousCloudKey(readPresentedApiKey(request.headers));
      if (!presented) return reply.code(401).send(notAKey);
      if (await outsidePolicy((request.body as { model?: unknown } | null)?.model)) return reply.code(403).send(notInPolicy);
      const abort = aborter(reply);
      const headers = Object.fromEntries(FORWARD_HEADERS.flatMap((name) => typeof request.headers[name] === "string" ? [[name, request.headers[name] as string]] : []));
      // A 1.2.5 box asks Chat Completions auto; Claude first (operator 29/11), the key's Chat auto when Claude does not take it.
      const chat = request.body as Record<string, unknown> | null;
      if (path === "chat/completions" && chat?.model === "auto" && (await gateway.keyByHash(hashGatewayApiKey(presented)))?.allowedProviders?.includes("claude")) {
        const claude = await chatOnClaude(gateway.url, { ...headers, authorization: `Bearer ${presented}` }, chat, fetchImpl, abort.signal);
        if ("body" in claude) return reply.header("content-type", claude.type).send(claude.body);
        request.log.warn({ status: claude.refused }, "Nous Cloud: Claude did not take a box's Chat Completions turn; the key's Chat auto answers");
      }
      const claudeCode = path === "messages" && options.claudeMax === true && isClaudeCodeRequest(request.headers);
      const answer = await fetchImpl(`${gateway.url.replace(/\/$/, "")}/pools/space/v1/${path}`, {
        method, headers: { ...headers, authorization: `Bearer ${presented}` }, signal: abort.signal,
        body: method === "GET" ? undefined : JSON.stringify((claudeCode ? onClaudeMax(request.body) : request.body) ?? {})
      }).catch(() => null);
      if (!answer) return reply.code(502).send({ type: "error", error: { type: "api_error", message: "The Space Gateway is not reachable now." } });
      for (const name of ["content-type", "retry-after"]) { const value = answer.headers.get(name); if (value) reply.header(name, value); }
      // Full, refused or down: the box's client would retry for minutes; a 403 lets its next step answer at once (relayRefusal).
      if (answer.status === 429 || answer.status >= 500) return relayRefusal(reply, answer);
      reply.code(answer.status);
      return reply.send(answer.body ? Readable.fromWeb(answer.body as import("node:stream/web").ReadableStream) : "");
    } });
  }
  // Gemini API shape -> the Gateway's pooled Antigravity call (Code Assist envelope); the key must list antigravity (the Gateway checks).
  if (gateway) app.post(`${GEMINI_PREFIX}/models/:call`, { ...options.routeOptions, bodyLimit: 32 * 1024 * 1024, compress: false }, async (request, reply) => {
    // The key first: an unknown caller learns nothing about which call names exist (route-auth-inventory).
    const goog = request.headers["x-goog-api-key"];
    const presented = await nousCloudKey(readPresentedApiKey(request.headers) ?? (typeof goog === "string" ? goog.trim() || null : null));
    if (!presented) return reply.code(401).send({ error: { code: 401, message: notAKey.error.message, status: "UNAUTHENTICATED" } });
    const call = GEMINI_CALL.exec(String((request.params as { call?: string }).call ?? ""));
    if (!call) return reply.code(404).send({ error: { code: 404, message: "Unknown Gemini call.", status: "NOT_FOUND" } });
    const [, asked, verb] = call as unknown as [string, string, string];
    if (await outsidePolicy(asked)) return reply.code(403).send({ error: { code: 403, message: notInPolicy.error.message, status: "PERMISSION_DENIED" } });
    const stream = verb === "streamGenerateContent";
    // Operator rule 4/12 (space_memory:88f3f39e): only the model the box asked answers; a refusal reaches the box, no other model stands in.
    const answer = await fetchImpl(`${gateway.url.replace(/\/$/, "")}/v1internal:${verb}${stream ? "?alt=sse" : ""}`, {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${presented}` }, signal: aborter(reply).signal,
      body: JSON.stringify({ model: asked, project: "", request: request.body ?? {} })
    }).catch(() => null);
    if (!answer) return reply.code(502).send({ error: { code: 502, message: "The Space Gateway is not reachable now.", status: "UNAVAILABLE" } });
    for (const name of ["content-type", "retry-after"]) { const value = answer.headers.get(name); if (value) reply.header(name, value); }
    if (answer.status === 429 || answer.status >= 500) return relayRefusal(reply, answer);
    reply.code(answer.status);
    if (!answer.ok || !answer.body) return reply.send(answer.body ? Readable.fromWeb(answer.body as import("node:stream/web").ReadableStream) : "");
    if (!stream) return reply.send(unwrapCodeAssist(await answer.json()));
    return reply.send(Readable.fromWeb(unwrapCodeAssistSse(answer.body) as import("node:stream/web").ReadableStream));
  });
  if (gateway?.service) app.get(NOUS_CLOUD_POLICY_PATH, options.routeOptions, async (request, reply) => {
    if (!await nousCloudKey(readPresentedApiKey(request.headers))) return reply.code(401).send(notAKey);
    // The Live caps stay here (nous-cloud-live.ts enforces them); a 1.2.6-fast.28 box parses the policy strictly and would keep its last read.
    const { live: _live, ...policy } = (await gateway.service!().getSettings()).nousCloudPolicy;
    return { policy };
  });
  if (gateway) app.post(NOUS_CLOUD_YOUTUBE_PATH, options.routeOptions, async (request, reply) => {
    if (!await nousCloudKey(readPresentedApiKey(request.headers))) return reply.code(401).send(notAKey);
    const asked = youtubeSearchRequest.safeParse(request.body);
    if (!asked.success) return reply.code(400).send({ error: { code: "invalid_request", message: "query (1-200 characters) and an optional long flag." } });
    const found = await searchYouTube(asked.data.query, asked.data.long ?? false, null, fetchImpl).catch(() => null);
    return found ? { hits: found.hits } : reply.code(502).send({ error: { code: "upstream_unavailable", message: "YouTube search did not answer." } });
  });
  // Direct image editing/generation for Nous Cloud boxes (plan clipboard:GtELBRIS29fa): checked against the box's active key, forwarded to Gateway /images/v1/generate.
  if (gateway) app.post(NOUS_CLOUD_IMAGES_PATH, { ...options.routeOptions, bodyLimit: 48 * 1024 * 1024 }, async (request, reply) => {
    const presented = await nousCloudKey(readPresentedApiKey(request.headers));
    if (!presented) return reply.code(401).send(notAKey);
    const reqId = typeof request.headers["x-request-id"] === "string" ? request.headers["x-request-id"] : undefined;
    const answer = await fetchImpl(`${gateway.url.replace(/\/$/, "")}/images/v1/generate`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${presented}`, ...(reqId ? { "x-request-id": reqId } : {}) },
      signal: aborter(reply).signal,
      body: JSON.stringify(request.body ?? {})
    }).catch(() => null);
    if (!answer) return reply.code(502).send({ error: { code: "upstream_unavailable", message: "The Space Gateway is not reachable now." } });
    for (const name of ["content-type", "x-request-id"]) { const value = answer.headers.get(name); if (value) reply.header(name, value); }
    return reply.code(answer.status).send(await answer.text());
  });
  // Android server auth codes and refreshes only; Google's answer goes back as it is, nothing is kept or logged here.
  const google = options.google;
  if (gateway && google) app.post(NOUS_CLOUD_GOOGLE_TOKEN_PATH, options.routeOptions, async (request, reply) => {
    if (!await nousCloudKey(readPresentedApiKey(request.headers))) return reply.code(401).send({ error: "invalid_client", error_description: notAKey.error.message });
    const asked = googleTokenRequest.safeParse(request.body);
    if (!asked.success) return reply.code(400).send({ error: "invalid_request" });
    const answer = await fetchImpl("https://oauth2.googleapis.com/token", { method: "POST", signal: AbortSignal.timeout(20_000),
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({ ...asked.data, client_id: google.clientId, client_secret: google.clientSecret }) }).catch(() => null);
    if (!answer) return reply.code(502).send({ error: "temporarily_unavailable" });
    return reply.code(answer.status).type("application/json").send(await answer.text());
  });
  const service = gateway?.service;
  if (service) {
    const keyRoute = `${PROVISION_PREFIX}/:account/gateway-key`;
    const provisioner = async (request: FastifyRequest) => {
      const expected = (await readFile(options.provisionKeyFile ?? PROVISION_KEY_FILE, "utf8").catch(() => "")).trim();
      return sameSecret(String(request.headers["x-space-provision-key"] ?? ""), expected);
    };
    const accountKey = async (account: string) => (await service().listApiKeys()).data.find((key) => key.name === `${NOUS_CLOUD_KEY_PREFIX}${account}`) ?? null;
    const accountOf = (params: unknown) => z.object({ account: z.string().regex(/^[a-z0-9]{8,64}$/) }).strict().parse(params).account;
    // Create, or rotate an existing key (its lists and limits stay as the admin set them); the plain key is in this answer only.
    app.post(keyRoute, options.routeOptions, async (request, reply) => {
      if (!await provisioner(request)) return sendApiError(reply, 401, "PROVISIONER_REQUIRED", "Only the Nous Cloud provisioner may manage account keys.");
      const account = accountOf(request.params);
      const current = await accountKey(account);
      if (current && !current.isActive) await service().updateApiKey(current.id, { isActive: true });
      const created = current ? await service().regenerateApiKey(current.id)
        : await service().createApiKey({ name: `${NOUS_CLOUD_KEY_PREFIX}${account}`, ...NEW_KEY, allowedProviders: [...NEW_KEY.allowedProviders], limits: (await service().getSettings()).nousCloudNewKeyLimits,
          allowedModels: [], enforcedModel: null, allowedReasoningEfforts: [], enforcedReasoningEffort: null, accountIds: [], compressionOverride: null, outputPolicyOverride: null, expiresAt: null }, null);
      if (!created) return sendApiError(reply, 404, "KEY_NOT_FOUND", "The account's key could not be rotated.");
      return { keyId: created.key.id, plainKey: created.plainKey, path: GATEWAY_PREFIX, rotated: Boolean(current) };
    });
    // Revoke: the key stops at once and stays listed (never deleted) so its usage history remains.
    app.delete(keyRoute, options.routeOptions, async (request, reply) => {
      if (!await provisioner(request)) return sendApiError(reply, 401, "PROVISIONER_REQUIRED", "Only the Nous Cloud provisioner may manage account keys.");
      const current = await accountKey(accountOf(request.params));
      if (current?.isActive) await service().updateApiKey(current.id, { isActive: false });
      return { revoked: Boolean(current) };
    });
  }
  app.get("/api/admin/nous-cloud", options.routeOptions, async (request, reply) => {
    if (request.user?.role !== "ADMIN") return sendApiError(reply, 403, "ADMIN_REQUIRED", "Administrator permissions are required.");
    // Technical: the history period's maximum (history.periodDays, at most 90); the history floor lowers it to the owner's period.
    const { days } = z.object({ days: z.coerce.number().int().min(1).max(90).default(7) }).strict().parse(request.query);
    try {
      return await read(days);
    } catch (error) {
      return sendApiError(reply, 502, "NOUS_CLOUD_UNAVAILABLE", error instanceof NousCloudUnavailableError ? error.message : "oll4.com cloud-stats could not be read now.");
    }
  });
}
