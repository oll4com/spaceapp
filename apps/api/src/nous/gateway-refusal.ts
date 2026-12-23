import { setTimeout as delay } from "node:timers/promises";
import type { GatewayRequestLog } from "@space/contracts";

/** quota: the pool or its budget is used up; throttle: rate limited for now; unavailable: an outage; auth: a refused credential; other: the turn's own failure. */
export type SpaceFailureKind = "quota" | "throttle" | "unavailable" | "auth" | "other";

/** Codes that mean one thing on every route; "other" is only the turn's own stop (NousTurnStopCode), never the route's fault. A failure with no code, or one missing here, is "other". */
const CODE_KIND: Record<string, SpaceFailureKind> = {
  usage_limit_reached: "quota", insufficient_quota: "quota", DAILY_ALLOWANCE_REACHED: "quota", MONTHLY_BUDGET_REACHED: "quota", http_402: "quota",
  credit_spent: "quota", credit_expired: "quota", credit_not_recorded: "quota", PACE_CAP: "quota", POOL_RESERVED: "quota",
  rate_limit_exceeded: "throttle", rate_limit_error: "throttle", overloaded_error: "throttle", http_429: "throttle", http_529: "throttle",
  no_accounts: "unavailable", upstream_unavailable: "unavailable", model_unavailable: "unavailable", stream_incomplete: "unavailable",
  http_404: "unavailable", http_410: "unavailable", http_500: "unavailable", http_502: "unavailable", http_503: "unavailable", http_504: "unavailable",
  http_401: "auth", http_403: "auth",
  // The runners' own (NousRunnerFailureCode) and scripts/cli-vpn-broker.mjs's codes: the route's fault, which the next route does not share.
  NO_REPLY: "unavailable", GATEWAY_UNREACHABLE: "unavailable", CONNECTION_LOST: "unavailable", SIGN_IN_NEEDED: "unavailable", EMPTY_ANSWER: "unavailable",
  TOOL_REFUSED: "unavailable", CONTENT_BLOCKED: "unavailable", START_FAILED: "unavailable",
  BROKER_FAILED: "unavailable", BROKER_TIMEOUT: "unavailable", INVALID_CONFIG: "unavailable", NETWORK_UNAVAILABLE: "unavailable", NOT_CONFIGURED: "unavailable",
  VPN_NOT_READY: "unavailable", VPN_IN_USE: "unavailable", EGRESS_FAILED: "unavailable", DNS_FAILED: "unavailable", HANDSHAKE_FAILED: "unavailable",
  TOOLING_UNAVAILABLE: "unavailable", PROFILE_REMOVED: "unavailable",
  // The worker's own socket, down for a restart.
  ECONNREFUSED: "unavailable", ECONNRESET: "unavailable",
  INVALID_PROMPT: "other", TURN_LIMIT: "other", TURN_TIMEOUT: "other", TURN_STOPPED: "other"
};
/** Antigravity's own sign-in is refused, which no other route shares; its 400 and an OpenCode pool's are that route's own too. */
export const refusalKind = (code: string | null | undefined, provider: string): SpaceFailureKind | null => {
  if (code === "http_400") return provider === "gemini" || provider === "opencode" ? "unavailable" : null;
  const kind = code && Object.hasOwn(CODE_KIND, code) ? CODE_KIND[code]! : null;
  return kind === "auth" && provider === "gemini" ? "unavailable" : kind;
};

/** The runner's code says less than the Gateway's log: a bare 429, or anything Claude Code itself reported. */
const vague = (code: string, provider: string) => code === "http_429" || (provider === "claude" && (code.startsWith("http_") || code === "usage_limit_reached"));
/** A failed run's code: the runner's when it settles the kind, else the Gateway's for its last call, else the runner's as it is. */
export async function refusalCodeOf(code: string | undefined, provider: string, logged: () => Promise<string | null | undefined>): Promise<string | null> {
  if (code && refusalKind(code, provider) && !vague(code, provider)) return code;
  const own = await logged().catch(() => null) ?? null;
  return refusalKind(own, provider) || !code ? own : code;
}

// The Gateway writes its request log once a second (request-log-writer.ts), so a refusal just answered may not be there yet.
const LOG_LAG_MS = 1_500;
/** The Gateway's code for the turn's last model call since `since`, null when that call did not fail or never reached the Gateway. */
export const gatewayRefusalCode = (logs: (turnId: string, since: string, until: string) => Promise<Array<Pick<GatewayRequestLog, "status" | "errorCode">>>,
  sleep: (ms: number) => Promise<unknown> = delay) => async (turnId: string, since: number): Promise<string | null> => {
  const last = async () => (await logs(turnId, new Date(since).toISOString(), new Date(Date.now() + 60_000).toISOString())).at(-1);
  let call = await last();
  if (call?.status !== "error") {
    await sleep(LOG_LAG_MS);
    call = await last();
  }
  return call?.status === "error" ? call.errorCode ?? null : null;
};
