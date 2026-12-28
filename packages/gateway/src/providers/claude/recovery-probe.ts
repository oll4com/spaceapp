import { CLAUDE_POOL_AT_LIMIT } from "./claude-proxy.js";
import type { FastifyInstance } from "fastify";
import type { GatewayRepository, GatewayApiKeyRecord, GatewayAccountRecord, GatewayRequestLogQuery } from "@space/db";
import { createAdminGuard } from "../../admin/codex-sign-in.js";
import { assertModelAllowed, checkKeyLimits, PolicyRejection } from "../../policy.js";

export const CLAUDE_RECOVERY_PATH = "/__space-gateway/admin/claude/quota-recovery";
export type RecoveryRepository = Pick<GatewayRepository, "listRequestLogs" | "listApiKeys" | "usageHistory">;

/** A native pool refusal plus a newer provider measurement, not just the balancer's elapsed reset clock. */
export function registerClaudeRecoveryProbe(app: FastifyInstance, input: { repository: RecoveryRepository; internalToken: string | null; now(): number; pollMs: number;
  pick(key: GatewayApiKeyRecord, paneId: string): Promise<GatewayAccountRecord | undefined> }) {
  const guard = createAdminGuard(input.internalToken);
  app.post(CLAUDE_RECOVERY_PATH, async (request, reply) => {
    if (!await guard(request, reply)) return reply;
    const args = request.body as { paneId?: unknown; startedAt?: unknown; stoppedAt?: unknown } | null;
    const pane = args?.paneId, start = args?.startedAt, stop = args?.stoppedAt;
    if (typeof pane !== "string" || !/^pane:[\w-]+$/.test(pane) || typeof start !== "string" || typeof stop !== "string" ||
      !(Date.parse(start) <= Date.parse(stop) && Date.parse(stop) <= input.now())) return reply.code(400).send({ ready: false });
    const latest: GatewayRequestLogQuery & { project: string } = { project: pane, limit: 1, filter: { from: new Date(Date.parse(start)).toISOString(), providers: ["CLAUDE"] } };
    const [log] = await input.repository.listRequestLogs(latest);
    if (!log?.apiKeyId || log.project !== pane || log.errorCode !== "usage_limit_reached" || Date.parse(log.requestedAt) > Date.parse(stop)
      || !CLAUDE_POOL_AT_LIMIT.some((said) => log.errorMessage?.includes(said))) return { ready: false };
    const key = (await input.repository.listApiKeys()).find(k => k.id === log.apiKeyId);
    if (!key?.isActive || (key.enforcedModel && key.enforcedModel !== log.model) || (key.expiresAt && Date.parse(key.expiresAt) <= input.now()) || (key.allowedProviders?.length && !key.allowedProviders.includes("claude"))) return { ready: false };
    try { const model = key.enforcedModel ?? log.model; assertModelAllowed(key, model); checkKeyLimits(key, model, new Date(input.now()).toISOString()); }
    catch (error) { if (error instanceof PolicyRejection) return { ready: false }; throw error; }
    const account = await input.pick(key, pane);
    if (!account || account.status !== "ACTIVE" || account.source === "API_KEY") return { ready: false };
    // Two poll intervals allow for poll jitter; a stalled quota poller cannot wake a pane from stale telemetry.
    const since = new Date(Math.max(Date.parse(stop) + 1, input.now() - 2 * input.pollMs)).toISOString();
    const points = await input.repository.usageHistory(account.id, since);
    const clear = (["PRIMARY", "SECONDARY"] as const).every(window => { const p = points.filter(p => !p.quotaKey && p.window === window).at(-1); return p && p.usedPercent < 100; });
    return { ready: clear };
  });
}
