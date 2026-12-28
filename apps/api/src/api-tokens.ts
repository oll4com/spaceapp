// Personal API tokens (plan clipboard:DoAIw4vesYt7 step 2, operator decision 71936): spaceapp-mcp and scripts act for their owner with
// `Authorization: Bearer spaceapp_pat_...`. Only the sha256 is stored; the session is limited to the scope's routes (broker-scopes.ts).
import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyRequest, RouteShorthandOptions } from "fastify";
import { z } from "zod";
import { API_TOKEN_SCOPE_PREFIX, type AuthUser } from "@space/contracts";
import { makeSpaceId, type SpaceStore } from "@space/runtime";
import { cookieName, verifySession } from "./auth.js";
import { recordAudit } from "./request-audit.js";
import { idParamSchema, parseBody, parseQuery } from "./route-parsing.js";

export const API_TOKEN_PREFIX = "spaceapp_pat_";
type TokenStore = Pick<SpaceStore, "createUserApiToken" | "listUserApiTokens" | "deleteUserApiToken" | "useUserApiToken" | "upsertUser" | "recordAuditEvent">;

export const hashApiToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** The token's owner limited to its scopes, or null when the request carries no live personal API token. */
export async function apiTokenSessionUser(store: TokenStore, request: FastifyRequest): Promise<AuthUser | null> {
  // format: http-header
  const token = /^Bearer (spaceapp_pat_[A-Za-z0-9_-]{43})$/.exec(String(request.headers.authorization ?? ""))?.[1];
  const found = token ? await store.useUserApiToken?.(hashApiToken(token)) : null;
  if (!found) return null;
  request.sessionPrincipal = `api-token:${found.token.id}`;
  return { ...found.user, brokerScope: API_TOKEN_SCOPE_PREFIX + found.token.scopes.join("+") };
}

const createSchema = z.object({
  name: z.string().trim().min(1).max(80),
  sendPrompt: z.boolean().default(false),
  expiresInDays: z.union([z.literal(30), z.literal(90), z.literal(365)]).default(90)
}).strict();

export function registerApiTokenRoutes(app: FastifyInstance, deps: { store: TokenStore; sessionSecret: string; routeOptions: RouteShorthandOptions }) {
  const { store, routeOptions } = deps;
  // Only the person signed in with their own cookie: never a token, an agent's broker session, a proof session or a phone.
  const person = async (request: FastifyRequest) => {
    const user = request.user;
    if (!user || user.brokerScope || user.proofScope || user.automationScope || request.sessionPrincipal || request.mobileDevice
      || !verifySession(request.cookies[cookieName], deps.sessionSecret)) {
      throw Object.assign(new Error("Only you, signed in to SpaceApp, manage your API tokens (Settings > Account > API tokens)."), { statusCode: 403 });
    }
    return (await store.upsertUser(user)).id; // the owner's row id, the way recordAudit names the actor
  };
  // Every message a token sends to Nous is audited like its pane prompts (room-routes-wiring.ts); the text stays in the Nous thread.
  app.addHook("onResponse", async (request, reply) => {
    if (request.method !== "POST" || request.routeOptions.url !== "/api/nous/messages" || reply.statusCode >= 300 || !request.sessionPrincipal?.startsWith("api-token:")) return;
    const content = (request.body as { content?: unknown } | undefined)?.content;
    await recordAudit(store, request, { action: "api_token.send_nous", targetType: "nous", metadata: { chars: typeof content === "string" ? content.trim().length : 0 } })
      .catch((error: unknown) => request.log.warn({ err: error }, "api token nous audit failed"));
  });
  const unavailable = () => Object.assign(new Error("API tokens are not available on this store."), { statusCode: 501 });

  app.get("/api/auth/api-tokens", routeOptions, async (request) => {
    const ownerId = await person(request);
    if (!store.listUserApiTokens) throw unavailable();
    return { tokens: await store.listUserApiTokens(ownerId) };
  });
  app.post("/api/auth/api-tokens", routeOptions, async (request) => {
    const ownerId = await person(request);
    if (!store.createUserApiToken) throw unavailable();
    const body = parseBody(createSchema, request.body);
    const token = API_TOKEN_PREFIX + randomBytes(32).toString("base64url");
    const created = await store.createUserApiToken({
      id: makeSpaceId("apitoken"), userId: ownerId, name: body.name, tokenSha256: hashApiToken(token),
      scopes: body.sendPrompt ? ["read", "send_prompt"] : ["read"], expiresAt: new Date(Date.now() + body.expiresInDays * 86_400_000).toISOString()
    });
    await recordAudit(store, request, { action: "api_token.created", targetType: "api_token", targetId: created.id, metadata: { name: created.name, scopes: created.scopes, expiresAt: created.expiresAt } });
    // The only time the token is shown.
    return { token, apiToken: created };
  });
  app.delete("/api/auth/api-tokens/:id", routeOptions, async (request) => {
    const ownerId = await person(request);
    if (!store.deleteUserApiToken) throw unavailable();
    const { id } = parseQuery(idParamSchema, request.params);
    if (!await store.deleteUserApiToken(ownerId, id)) throw Object.assign(new Error("No such API token."), { statusCode: 404 });
    await recordAudit(store, request, { action: "api_token.revoked", targetType: "api_token", targetId: id });
    return { revoked: true };
  });
}
