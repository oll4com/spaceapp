import type {} from "./request-context.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  systemAnalyticsCliSessionsResponseSchema, systemAnalyticsModelsResponseSchema,
  systemAnalyticsTokenRouteSchema,
  systemAnalyticsProcessesResponseSchema, systemAnalyticsRangeSchema,
  systemAnalyticsResourcesResponseSchema
} from "@space/contracts";
import { sendApiError } from "./http-errors.js";
import type { SystemAnalyticsService } from "./system-analytics-service.js";

/**
 * ADMIN system analytics: models, resources, processes and CLI sessions; the parent retains authentication, CSRF, errors and rate limits.
 */
export function registerSystemAnalyticsRoutes(app: FastifyInstance, options: {
  systemAnalyticsService: SystemAnalyticsService;
}) {
  const { systemAnalyticsService } = options;
  app.get(
    "/api/admin/system-analytics/models",
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (request, reply) => {
      if (request.user?.role !== "ADMIN") {
        return sendApiError(reply, 403, "ADMIN_REQUIRED", "System analytics require the ADMIN role.");
      }
      const { range, route, fresh } = z.object({
        range: systemAnalyticsRangeSchema.default("10m"),
        route: systemAnalyticsTokenRouteSchema.default("all"),
        /** Without it a long period answers at once from its last read; with it the answer is at most a minute old. */
        fresh: z.literal("1").optional()
      }).strict().parse(request.query);
      return systemAnalyticsModelsResponseSchema.parse(await systemAnalyticsService.models(range, route, fresh === "1"));
    }
  );
  app.get(
    "/api/admin/system-analytics/resources",
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (request, reply) => {
      if (request.user?.role !== "ADMIN") {
        return sendApiError(reply, 403, "ADMIN_REQUIRED", "System analytics require the ADMIN role.");
      }
      const { range } = z.object({ range: systemAnalyticsRangeSchema.default("10m") }).strict().parse(request.query);
      return systemAnalyticsResourcesResponseSchema.parse(await systemAnalyticsService.resources(range));
    }
  );
  app.get(
    "/api/admin/system-analytics/processes",
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (request, reply) => {
      if (request.user?.role !== "ADMIN") {
        return sendApiError(reply, 403, "ADMIN_REQUIRED", "System analytics require the ADMIN role.");
      }
      const input = z.object({
        page: z.coerce.number().int().min(1).default(1),
        pageSize: z.coerce.number().int().min(10).max(200).default(100),
        sort: z.enum(["rss", "cpu", "pid", "uptime", "name", "state", "threads"]).default("rss"),
        direction: z.enum(["asc", "desc"]).default("desc"),
        query: z.string().trim().max(160).optional(),
        ownership: z.enum(["ALL", "SPACE_CLI", "SPACE_SHARED", "OTHER"]).default("ALL")
      }).strict().parse(request.query);
      return systemAnalyticsProcessesResponseSchema.parse(await systemAnalyticsService.processes(input));
    }
  );
  app.get(
    "/api/admin/system-analytics/cli-sessions",
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (request, reply) => {
      if (request.user?.role !== "ADMIN") {
        return sendApiError(reply, 403, "ADMIN_REQUIRED", "System analytics require the ADMIN role.");
      }
      const { range } = z.object({ range: systemAnalyticsRangeSchema.default("10m") }).strict().parse(request.query);
      return systemAnalyticsCliSessionsResponseSchema.parse(await systemAnalyticsService.cliSessions(range));
    }
  );
}
