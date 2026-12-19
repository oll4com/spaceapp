import type {} from "./request-context.js";
import type { FastifyInstance, RouteShorthandOptions } from "fastify";
import { sendApiError } from "./http-errors.js";
import { pollEtag } from "./poll-etag.js";

/** The reads the toolbar and System Health polled on their own timers: ~1,160 calls an hour from one PC (PROBLEMS Π3, 18/12). */
export const TOOLBAR_STATUS_PARTS = {
  health: "/api/admin/system-analytics/health",
  sessions: "/api/admin/cli-sessions",
  models: "/api/admin/system-analytics/models?range=10m",
  accounts: "/api/admin/codex-usage-accounts",
  claudeAccounts: "/api/admin/claude-usage-accounts",
  antigravityAccounts: "/api/admin/antigravity-usage-accounts",
  apiProviderAccounts: "/api/admin/api-provider-accounts",
  environment: "/api/codex/environment",
  runtimeSettings: "/api/cli/runtime-settings"
} as const;

/**
 * One ADMIN read of every part; each part runs its own route (auth, validation, caches) in process, a failed part is null. `tags` holds each
 * part's poll tag; a part whose tag the query names (`?sessions=<tag>`) is left out: unchanged, the caller keeps its copy.
 */
export function registerToolbarStatusRoutes(app: FastifyInstance, routeOptions: RouteShorthandOptions) {
  app.get("/api/toolbar/status", routeOptions, async (request, reply) => {
    if (request.user?.role !== "ADMIN") return sendApiError(reply, 403, "ADMIN_REQUIRED", "Toolbar status requires the ADMIN role.");
    const headers = Object.fromEntries(Object.entries({ cookie: request.headers.cookie, authorization: request.headers.authorization })
      .filter((entry): entry is [string, string] => typeof entry[1] === "string"));
    const known = (request.query ?? {}) as Record<string, unknown>;
    const status: Record<string, unknown> = {};
    const tags: Record<string, string> = {};
    await Promise.all(Object.entries(TOOLBAR_STATUS_PARTS).map(async ([key, url]) => {
      const response = await app.inject({ method: "GET", url, headers, remoteAddress: request.ip });
      if (response.statusCode !== 200) return void (status[key] = null);
      tags[key] = pollEtag(new URL(url, "http://local").pathname, response.body);
      if (known[key] !== tags[key]) status[key] = response.json() as unknown;
    }));
    return { ...status, tags };
  });
}
