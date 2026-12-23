import type { AccountState } from "../../router/balancer.js";

/** Report a wait only when an account in the caller's scope can return from a known rate limit. */
export function rateLimitedPoolWait(scoped: readonly AccountState[], nowSeconds: number): number | null {
  let earliest = Infinity;
  for (const state of scoped) {
    if (state.status === "PAUSED" || state.status === "DEACTIVATED" || state.status === "REAUTH_REQUIRED") continue;
    if (state.status !== "RATE_LIMITED" || !state.resetAt) return null;
    earliest = Math.min(earliest, Math.max(state.resetAt, state.cooldownUntil ?? 0));
  }
  return Number.isFinite(earliest) && earliest > nowSeconds ? Math.ceil(earliest - nowSeconds) : null;
}
