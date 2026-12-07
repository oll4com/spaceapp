import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { FastifyInstance, FastifyRequest, RouteShorthandOptions } from "fastify";
import { z } from "zod";
import { gatewayApiKeyLimitInputSchema, nousCloudPolicySchema, SPACE_INSTALL_ROOT } from "@space/contracts";
import { sendApiError } from "./http-errors.js";
import type { GatewayAdminService } from "./gateway/gateway-service.js";
import { liveKitMeter, type LiveKitAccountUse, type LiveKitMeter } from "./livekit-meter.js";
import { NOUS_CLOUD_KEY_PREFIX, sameSecret } from "./nous-cloud-routes.js";

/**
 * The Nous Cloud admin on nouscloud.example (plan-v2-nouscloud-admin.md, operator decision 0e903381): its PHP on public-host reads each cloud account's
 * Gateway key, limits, usage and problems here over the LAN with its own key; oll4.com's public proxy never exposes these paths.
 */
export const NOUS_CLOUD_ADMIN_PREFIX = "/api/nous-cloud/admin";
export const NOUS_CLOUD_ADMIN_PATHS = [`${NOUS_CLOUD_ADMIN_PREFIX}/accounts`, `${NOUS_CLOUD_ADMIN_PREFIX}/accounts/:account/logs`,
  `${NOUS_CLOUD_ADMIN_PREFIX}/accounts/:account/limits`, `${NOUS_CLOUD_ADMIN_PREFIX}/defaults`, `${NOUS_CLOUD_ADMIN_PREFIX}/policy`];
const ADMIN_KEY_FILE = join(SPACE_INSTALL_ROOT, "secrets", "space-nous-cloud-admin.key");
/** Technical page size of the log view; nextCursor reads the rest. */
const LOG_PAGE = 100;

type Service = Pick<GatewayAdminService, "listApiKeys" | "apiKeyDetail" | "listRequestLogs" | "updateApiKey" | "getSettings" | "updateSettings">;
const limitsBody = z.array(gatewayApiKeyLimitInputSchema).max(20);
const accountParams = z.object({ account: z.string().regex(/^[a-z0-9]{8,64}$/) }).strict();

/** An account's Live voice through stable (nous-cloud-live.ts): minutes heard, characters spoken, US$ at LiveKit's list price. */
const liveView = (use: LiveKitAccountUse | undefined) => ({ minutes: Math.round((use?.seconds ?? 0) / 6) / 10, characters: use?.characters ?? 0, usd: Math.round((use?.usd ?? 0) * 10_000) / 10_000 });

export function registerNousCloudAdminRoutes(app: FastifyInstance, options: { routeOptions: Pick<RouteShorthandOptions, "config">; service: () => Service; keyFile?: string;
  meter?: Pick<LiveKitMeter, "byAccount">; now?: () => number }) {
  const allowed = async (request: FastifyRequest) =>
    sameSecret(String(request.headers["x-space-nous-cloud-admin-key"] ?? ""), (await readFile(options.keyFile ?? ADMIN_KEY_FILE, "utf8").catch(() => "")).trim());
  const refuse = "Only the Nous Cloud admin may read this.";
  const cloudKeys = async () => (await options.service().listApiKeys()).data.filter((key) => key.name.startsWith(NOUS_CLOUD_KEY_PREFIX));

  app.get(`${NOUS_CLOUD_ADMIN_PREFIX}/accounts`, options.routeOptions, async (request, reply) => {
    if (!await allowed(request)) return sendApiError(reply, 401, "NOUS_CLOUD_ADMIN_REQUIRED", refuse);
    const keys = await cloudKeys();
    const details = await Promise.all(keys.map((key) => options.service().apiKeyDetail(key.id).catch(() => null)));
    // Today (UTC, the day the Live cap counts) and the last 7 days, beside the key's last7d.
    const now = (options.now ?? Date.now)();
    const meter = options.meter ?? liveKitMeter;
    const [liveToday, live7d] = await Promise.all([Math.floor(now / 86_400_000) * 86_400_000, now - 7 * 86_400_000]
      .map((since) => meter.byAccount(since).catch(() => null)));
    return { accounts: keys.map((key, index) => ({
      account: key.name.slice(NOUS_CLOUD_KEY_PREFIX.length), isActive: key.isActive, expiresAt: key.expiresAt, lastUsedAt: key.lastUsedAt,
      trafficClass: key.trafficClass, allowedProviders: key.allowedProviders, allowedModels: key.allowedModels, limits: key.limits,
      last7d: details[index]?.last7d ?? null, trend: details[index]?.trend ?? [],
      live: liveToday && live7d ? { today: liveView(liveToday.get(key.name.slice(NOUS_CLOUD_KEY_PREFIX.length))), last7d: liveView(live7d.get(key.name.slice(NOUS_CLOUD_KEY_PREFIX.length))) } : null
    })) };
  });

  // An account's requests, newest first; problems=1 keeps the refused and failed ones. Never the provider's error text or request ids.
  app.get(`${NOUS_CLOUD_ADMIN_PREFIX}/accounts/:account/logs`, options.routeOptions, async (request, reply) => {
    if (!await allowed(request)) return sendApiError(reply, 401, "NOUS_CLOUD_ADMIN_REQUIRED", refuse);
    const { account } = accountParams.parse(request.params);
    const query = z.object({ cursor: z.string().max(200).optional(), problems: z.enum(["0", "1"]).default("0") }).strict().parse(request.query);
    const key = (await cloudKeys()).find((entry) => entry.name === `${NOUS_CLOUD_KEY_PREFIX}${account}`);
    if (!key) return sendApiError(reply, 404, "ACCOUNT_NOT_FOUND", "No Nous Cloud key for this account.");
    const page = await options.service().listRequestLogs({ limit: LOG_PAGE, cursor: query.cursor ?? null, apiKeyId: key.id,
      filter: query.problems === "1" ? { statuses: ["RATE_LIMITED", "QUOTA", "ERROR"] } : undefined });
    return { data: page.data.map((row) => ({ requestedAt: row.requestedAt, provider: row.provider, model: row.model, status: row.status, errorCode: row.errorCode,
      latencyMs: row.latencyMs, inputTokens: row.inputTokens, outputTokens: row.outputTokens, costUsd: row.costUsd })), nextCursor: page.nextCursor };
  });

  // Phase 2: an account's limits replace its set; a limit kept with the same type, window and model keeps its usage unless resetUsage.
  app.patch(`${NOUS_CLOUD_ADMIN_PREFIX}/accounts/:account/limits`, options.routeOptions, async (request, reply) => {
    if (!await allowed(request)) return sendApiError(reply, 401, "NOUS_CLOUD_ADMIN_REQUIRED", refuse);
    const { account } = accountParams.parse(request.params);
    const body = z.object({ limits: limitsBody, resetUsage: z.boolean().default(false) }).strict().parse(request.body);
    const key = (await cloudKeys()).find((entry) => entry.name === `${NOUS_CLOUD_KEY_PREFIX}${account}`);
    if (!key) return sendApiError(reply, 404, "ACCOUNT_NOT_FOUND", "No Nous Cloud key for this account.");
    const updated = await options.service().updateApiKey(key.id, { limits: body.limits, resetUsage: body.resetUsage });
    if (!updated) return sendApiError(reply, 404, "ACCOUNT_NOT_FOUND", "No Nous Cloud key for this account.");
    return { account, limits: updated.limits };
  });

  // New accounts' limits; applyToAll (confirmed in the admin) also gives every existing Nous Cloud key this set.
  app.get(`${NOUS_CLOUD_ADMIN_PREFIX}/defaults`, options.routeOptions, async (request, reply) => {
    if (!await allowed(request)) return sendApiError(reply, 401, "NOUS_CLOUD_ADMIN_REQUIRED", refuse);
    return { limits: (await options.service().getSettings()).nousCloudNewKeyLimits };
  });
  app.put(`${NOUS_CLOUD_ADMIN_PREFIX}/defaults`, options.routeOptions, async (request, reply) => {
    if (!await allowed(request)) return sendApiError(reply, 401, "NOUS_CLOUD_ADMIN_REQUIRED", refuse);
    const body = z.object({ limits: limitsBody, applyToAll: z.boolean().default(false) }).strict().parse(request.body);
    const saved = await options.service().updateSettings({ nousCloudNewKeyLimits: body.limits });
    let applied = 0;
    if (body.applyToAll) for (const key of await cloudKeys()) if (await options.service().updateApiKey(key.id, { limits: body.limits })) applied += 1;
    return { limits: saved.nousCloudNewKeyLimits, applied };
  });

  // Phase 4: the boxes' central policy (step order per turn kind, models a box may name); a PUT replaces it whole, {} = built-in.
  app.get(`${NOUS_CLOUD_ADMIN_PREFIX}/policy`, options.routeOptions, async (request, reply) => {
    if (!await allowed(request)) return sendApiError(reply, 401, "NOUS_CLOUD_ADMIN_REQUIRED", refuse);
    return { policy: (await options.service().getSettings()).nousCloudPolicy };
  });
  app.put(`${NOUS_CLOUD_ADMIN_PREFIX}/policy`, options.routeOptions, async (request, reply) => {
    if (!await allowed(request)) return sendApiError(reply, 401, "NOUS_CLOUD_ADMIN_REQUIRED", refuse);
    const body = z.object({ policy: nousCloudPolicySchema }).strict().parse(request.body);
    return { policy: (await options.service().updateSettings({ nousCloudPolicy: body.policy })).nousCloudPolicy };
  });
}
