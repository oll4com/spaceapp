import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { GatewaySettings } from "@space/contracts";
import type { GatewayApiKeyRecord } from "@space/db";
import { checkKeyLimits, PolicyRejection } from "../../policy.js";
import { gatewayError } from "../../errors.js";
import { withoutEncryptedReasoning } from "../foreign-reasoning.js";

export const CODEX_PILOT_BASE = "/pools/space/codex/v1";
export const pilotCatalog = (request: FastifyRequest) => (request.query as { space_pilot_catalog?: unknown } | null)?.space_pilot_catalog === "1";
export const exactRequest = (request: FastifyRequest) => (request.query as { space_exact?: unknown } | null)?.space_exact === "1";
export const hasPrivateContext = (body: Record<string, unknown>) => Boolean(body.previous_response_id || body.conversation || withoutEncryptedReasoning(body) ||
  (Array.isArray(body.input) && body.input.some(item => item?.type === "item_reference" || item?.type === "compaction" || item?.encrypted_content)));
export function keyHasRoomForModel(key: GatewayApiKeyRecord | undefined, model: string, at: number) {
  try { checkKeyLimits(key ?? null, model, new Date(at).toISOString()); return true; }
  catch (e) { if (e instanceof PolicyRejection) return false; throw e; }
}
type Route = "CODEX" | "AZURE_OPENAI";
// A versioned Codex catalog uses native slugs and reasoning controls, not Space's route-prefixed OpenAI model rows.
export function registerPilotCatalog(app: FastifyInstance, settings: () => Promise<GatewaySettings>, get: (request: FastifyRequest, route: Route, query: string) => Promise<Response>) {
  const catalog = async (request: FastifyRequest, reply: FastifyReply, negotiated?: string) => {
    const version = negotiated ?? (request.query as { client_version?: unknown }).client_version;
    if (version !== undefined && (typeof version !== "string" || !/^[0-9A-Za-z.+-]{1,40}$/.test(version))) return reply.code(400).send(gatewayError("invalid_request", "Invalid client version."));
    const models = new Map<string, Record<string, unknown>>();
    let listed = false, forbidden = false;
    for (const { enabled, route } of (await settings()).providerOrder) {
      if (!enabled || (route !== "CODEX" && route !== "AZURE_OPENAI")) continue;
      const response = await get(request, route, `?space_pilot_catalog=1${version ? `&client_version=${encodeURIComponent(version)}` : ""}`).catch(() => null);
      if (!response) continue;
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        if (body?.error?.code === "provider_not_allowed") { forbidden = true; continue; }
        if (response.status >= 500) continue;
        return reply.code(response.status).send(body);
      }
      const rows = version ? body?.models : body?.data;
      if (!Array.isArray(rows)) continue;
      listed = true;
      for (const row of rows) {
        const id = version ? row?.slug : row?.id;
        if (typeof id === "string" && !models.has(id)) models.set(id, row);
      }
    }
    if (!listed && forbidden) return reply.code(403).send(gatewayError("provider_not_allowed", "No Responses catalog is available in this key’s provider scope."));
    if (!listed) return reply.code(503).send(gatewayError("models_unavailable", "No enabled Responses route could list models for this key."));
    reply.header("cache-control", "no-store");
    return version ? { models: [...models.values()] } : { object: "list", data: [...models.values()] };
  };
  app.get(`${CODEX_PILOT_BASE}/models`, (request, reply) => catalog(request, reply));
  return catalog;
}
