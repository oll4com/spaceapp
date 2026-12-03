// `run-spaceapp selftest` (plan clipboard:wlUxcV7ZoUHe step 8): after an upgrade, one real Nous answer on the owner's model route,
// through the same runner as their messages, and nothing written to their conversation. The launcher holds this instance's session
// secret (secrets/session-secret), so it signs a token that lives minutes; nothing else opens the route.
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { NousSelectedModel } from "./model-choice.js";
import type { NousRunner } from "./service.js";

export const NOUS_SELFTEST_ROUTE = "/api/nous/selftest";
export const NOUS_SELFTEST_HEADER = "x-space-selftest-token";
const TOKEN_MAX_AHEAD_MS = 5 * 60_000;
const SELFTEST_MS = 3 * 60_000;
export const SELFTEST_REPLY = "SELFTEST-OK";
/** Its turn ids: the Nous MCP answers them with no tools (OpenCode, the free model, needs its MCP server up). */
export const NOUS_SELFTEST_TURN_PREFIX = "selftest-";
const SYSTEM = "You are Nous, checked by SpaceApp after an update. Call no tool and change nothing.";
const PROMPT = `Reply with exactly ${SELFTEST_REPLY} and nothing else.`;

/** `<expiresAt ms>.<HMAC-SHA256(secret, "nous-selftest:<expiresAt>") base64url>`; run-spaceapp makes the same. */
export const selftestToken = (secret: string, expiresAt: number) =>
  `${expiresAt}.${createHmac("sha256", secret).update(`nous-selftest:${expiresAt}`).digest("base64url")}`;

export function verifySelftestToken(secret: string, token: unknown, now = Date.now()): boolean {
  const match = typeof token === "string" ? /^(\d{13})\.[A-Za-z0-9_-]{43}$/.exec(token) : null;
  const expiresAt = Number(match?.[1]);
  if (!match || expiresAt <= now || expiresAt > now + TOKEN_MAX_AHEAD_MS) return false;
  const expected = Buffer.from(selftestToken(secret, expiresAt));
  const given = Buffer.from(token as string);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export interface NousSelftestDeps { secret: string; owner: () => Promise<string | null>; runner: NousRunner;
  selectModel?: (owner: string, reason: "OPERATOR") => Promise<NousSelectedModel>; timeoutMs?: number }

export function registerNousSelftest(app: FastifyInstance, deps: NousSelftestDeps & { routeOptions: Record<string, unknown> }): void {
  let running = false;
  app.post(NOUS_SELFTEST_ROUTE, deps.routeOptions, async (request, reply) => {
    if (!verifySelftestToken(deps.secret, request.headers[NOUS_SELFTEST_HEADER])) return reply.code(401).send({ ok: false, error: "SELFTEST_TOKEN_INVALID" });
    if (running) return reply.code(429).send({ ok: false, error: "SELFTEST_RUNNING" });
    const owner = await deps.owner();
    if (!owner) return reply.code(409).send({ ok: false, error: "NO_OWNER" });
    running = true;
    const started = Date.now();
    try {
      const modelChoice = await deps.selectModel?.(owner, "OPERATOR");
      // Never through service.send or runTurn: those write the conversation; the runner alone writes nothing of it.
      const result = await deps.runner({ owner, turnId: `${NOUS_SELFTEST_TURN_PREFIX}${randomUUID()}`, reason: "OPERATOR", modelChoice, system: SYSTEM, prompt: PROMPT, acted: () => false },
        AbortSignal.timeout(deps.timeoutMs ?? SELFTEST_MS));
      const ok = !result.isError && result.text.includes(SELFTEST_REPLY);
      return reply.code(ok ? 200 : 502).send({ ok, ms: Date.now() - started, model: result.model ?? modelChoice?.model ?? null, answer: result.text.slice(0, 200) });
    } catch (error) {
      return reply.code(502).send({ ok: false, ms: Date.now() - started, error: (error instanceof Error ? error.message : String(error)).slice(0, 300) });
    } finally {
      running = false;
    }
  });
}
