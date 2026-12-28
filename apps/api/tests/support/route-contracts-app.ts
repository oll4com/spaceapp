import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { vi } from "vitest";
import { z } from "zod";
import { apiErrorSchema } from "@space/contracts";
import { createCsrfToken, csrfHeaderName, signSession } from "../../src/auth.js";

// ΦT5 (plan clipboard:eGnPLOrIPPAU): the route contract tests build one whole app on an in-memory store, its roots in a temp dir.
export const routeContractSecret = "route-contracts-session-secret";

export async function buildRouteContractApp(): Promise<FastifyInstance> {
  // The databases module reads its internal database from the process env: a closed port keeps its answers the same on every host.
  vi.stubEnv("SPACE_DATABASE_URL", "postgres://route-contracts@127.0.0.1:1/none");
  vi.stubEnv("DATABASE_URL", "postgres://route-contracts@127.0.0.1:1/none");
  const root = await mkdtemp(join(tmpdir(), "space-route-contracts-"));
  // A temp host (install root, docs, agent home): the lock held this server's /opt/spaceapp and /opt/spaceapp/docs answers, which the public
  // export rewrites to /opt/spaceapp (500s in rc6c's test:public). The host paths are read at import, so the app loads again after.
  await Promise.all(["host/var", "host/docs", "home"].map((dir) => mkdir(join(root, dir), { recursive: true })));
  vi.stubEnv("SPACE_HOST_INSTALL_ROOT", join(root, "host"));
  vi.stubEnv("SPACE_HOST_DOCS_ROOT", join(root, "host", "docs"));
  vi.stubEnv("SPACE_HOST_AGENT_HOME", join(root, "home"));
  vi.resetModules();
  const [{ createApp }, { getApiConfig }, { InMemorySpaceStore }] = await Promise.all([
    import("../../src/app.js"), import("../../src/config.js"), import("@space/runtime")
  ]);
  const config = getApiConfig({
    SPACE_LOG_LEVEL: "silent", SPACE_ARTIFACT_ROOT: join(root, "artifacts"), SPACE_APP_DIAGNOSTICS_ROOT: join(root, "diagnostics"),
    SPACE_MEMORY_GRAPH_ROOT: join(root, "memory-graph"), SPACE_MAINTENANCE_AUTOPILOT_STATE_FILE: join(root, "autopilot", "state.json"),
    // The CLI bridge on, so its routes answer their own token check instead of "disabled".
    SPACE_BROWSER_TOOL_BRIDGE_ENABLED: "true", SPACE_INTERNAL_API_TOKEN: "route-contracts-internal-token"
  });
  const app = await createApp({ store: new InMemorySpaceStore(), config, auth: { sessionSecret: routeContractSecret, devLogin: false, secureCookies: false },
    nousRunner: async () => ({ text: "Contract turn.", isError: false }) }); // no Nous turn ever reaches a model
  await app.ready();
  return app;
}

/** A fresh session per request (ADMIN unless named): a GET logout revokes the session it carries. */
export function sessionHeaders(role: "ADMIN" | "OPERATOR" | "USER" = "ADMIN") {
  const session = signSession({ id: `user:${role.toLowerCase()}`, email: `${role.toLowerCase()}@example.invalid`, role }, routeContractSecret);
  return { cookie: `space_session=${session}`, [csrfHeaderName]: createCsrfToken(session, routeContractSecret)! };
}

// The part of the contract's error body every route keeps today: `error.code` (many answers still lack `requestId`).
const errorCodeSchema = z.object({ error: apiErrorSchema.shape.error.pick({ code: true }) });

/** `{ error: { code } }` of a structured error body, or null. */
export function structuredError(response: LightMyRequestResponse) {
  try {
    const parsed = errorCodeSchema.safeParse(response.json());
    return parsed.success ? parsed.data.error : null;
  } catch {
    return null;
  }
}

/** One answer as "status code" (code only when the body is the structured error). */
export function answerOf(response: LightMyRequestResponse): string {
  const error = structuredError(response);
  return error ? `${response.statusCode} ${error.code}` : String(response.statusCode);
}
