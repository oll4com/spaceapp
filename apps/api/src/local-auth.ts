import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, RouteShorthandOptions } from "fastify";
import { z } from "zod";
import type { AuthUser } from "@space/contracts";
import type { SpaceStore } from "@space/runtime";
import { cookieName, operatorSessionTtlSeconds, signSession, type AuthConfig } from "./auth.js";
import { sendApiError } from "./http-errors.js";
import { recordAudit } from "./request-audit.js";
import { parseBody } from "./route-parsing.js";

// SpaceApp Native (plan clipboard:h1Gkm3AUkEMV, Phase 1 sub-step 6): the desktop shell signs its one user in with a
// per-launch secret it passes in SPACE_LOCAL_AUTH_SECRET. Unset (every server install): nothing here is registered.

const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);
const digest = (value: string) => createHash("sha256").update(value).digest();

/** The per-launch secret, refused unless the API listens on loopback only. */
export function localAuthSecret(env: NodeJS.ProcessEnv): string | undefined {
  const secret = env.SPACE_LOCAL_AUTH_SECRET;
  if (!secret) return undefined;
  if (secret.length < 32) throw new Error("SPACE_LOCAL_AUTH_SECRET must be at least 32 characters.");
  if (!LOOPBACK.has(env.SPACE_API_HOST ?? "127.0.0.1")) throw new Error("SPACE_LOCAL_AUTH_SECRET needs SPACE_API_HOST on loopback.");
  return secret;
}

/** A Host header naming this machine: anything else is a DNS-rebinding page reaching the loopback API. */
export function isLoopbackHost(host: string | undefined): boolean {
  if (!host) return false;
  try {
    return LOOPBACK.has(new URL(`http://${host}`).hostname.replace(/^\[|\]$/g, ""));
  } catch {
    return false;
  }
}

/** An Origin header of a page served from this machine; "null" (sandboxed or file pages) is not. */
export function isLoopbackOrigin(origin: string): boolean {
  try {
    return isLoopbackHost(new URL(origin).host);
  } catch {
    return false;
  }
}

export function registerLocalAuth(app: FastifyInstance, options: {
  secret: string;
  auth: AuthConfig;
  store: SpaceStore;
  routeOptions: Pick<RouteShorthandOptions, "config">;
}) {
  const { auth, store } = options;
  const expected = digest(options.secret);
  // apps/web/server.mjs sends its own Host and the browser's in X-Forwarded-Host; a browser cannot set that header itself.
  app.addHook("onRequest", async (request, reply) => {
    const forwarded = request.headers["x-forwarded-host"];
    if (!isLoopbackHost(request.headers.host) || (forwarded !== undefined && !isLoopbackHost(String(forwarded)))) {
      return sendApiError(reply, 421, "MISDIRECTED_REQUEST", "This SpaceApp only answers on this computer.");
    }
    // A foreign page reaches loopback with a loopback Host; only its Origin (sent on WebSockets too, where CORS never applies) gives it away.
    const origin = request.headers.origin;
    if (origin !== undefined && !isLoopbackOrigin(origin)) {
      return sendApiError(reply, 403, "ORIGIN_REJECTED", "Requests from another site cannot reach this SpaceApp.");
    }
  });
  // POST, not a link: a secret in the URL would reach the request log.
  app.post("/api/auth/local", options.routeOptions, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const { secret } = parseBody(z.object({ secret: z.string().min(1).max(512) }), request.body);
    if (!timingSafeEqual(digest(secret), expected)) {
      await recordAudit(store, request, { action: "auth.local.failed", targetType: "auth", metadata: { result: "failed" } });
      return sendApiError(reply, 401, "INVALID_CREDENTIALS", "The local sign-in secret is not valid.");
    }
    const owner = (await store.getOwnerCredentials())?.user;
    const user: AuthUser | undefined = owner ?? (auth.operatorEmail ? { id: "user:operator", email: auth.operatorEmail, role: "ADMIN" } : undefined);
    if (!user) return sendApiError(reply, 409, "SETUP_REQUIRED", "Create the owner account first.");
    const persisted = await store.upsertUser(user);
    await recordAudit(store, request, { actorUserId: persisted.id, action: "auth.local.succeeded", targetType: "user", targetId: persisted.id, metadata: { role: persisted.role } });
    // Plain http on loopback: a Secure cookie would never come back.
    reply.setCookie(cookieName, signSession(persisted, auth.sessionSecret), { httpOnly: true, secure: false, sameSite: "strict", path: "/", maxAge: operatorSessionTtlSeconds });
    return { user: persisted, isAuthenticated: true };
  });
}
