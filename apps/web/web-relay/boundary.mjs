// What changes at the proxy for a browser that came through the web relay (docs/agents/web-relay.md, 7δ). The API stays as it is.

const HOST_PREFIX = "__Host-";

/**
 * Browser → API: only `__Host-` cookies count (a sibling `<id>.on.spaceapp.dev` cannot set those), sent on without the prefix.
 * Returns undefined when none is left.
 */
export function relayRequestCookie(header) {
  const text = Array.isArray(header) ? header.join("; ") : header ?? "";
  const kept = text.split(";").map((part) => part.trim()).filter((part) => part.startsWith(HOST_PREFIX))
    .map((part) => part.slice(HOST_PREFIX.length));
  return kept.length ? kept.join("; ") : undefined;
}

/** API → browser: every Set-Cookie becomes `__Host-<name>`, Secure, Path=/ and host-only (the browser refuses `__Host-` otherwise). */
export function relaySetCookie(value) {
  if (value === undefined) return undefined;
  return (Array.isArray(value) ? value : [value]).map((cookie) => {
    const [pair, ...attributes] = cookie.split(";").map((part) => part.trim());
    const kept = attributes.filter((attribute) => !/^(domain|path|secure)(=|$)/i.test(attribute));
    return [`${HOST_PREFIX}${pair}`, ...kept, "Path=/", "Secure"].join("; ");
  });
}

// Sign-in routes reachable from the internet: the API limits each address (5-10 per 15 minutes); this adds one ceiling for all relayed
// browsers together, high enough that a stranger with a few addresses cannot lock the owner out (security review B1, 14/12).
export const RELAY_SIGN_IN_PATHS = new Set(["/api/auth/login", "/api/setup/claim", "/api/auth/invites/accept", "/api/auth/password-reset/complete"]);
export const RELAY_SIGN_IN_LIMIT = { max: 300, windowMs: 15 * 60_000 };

/** A sliding-window counter over every relayed sign-in attempt; `take()` is false once the window is full. */
export function createSignInBudget({ max, windowMs } = RELAY_SIGN_IN_LIMIT, now = Date.now) {
  const times = [];
  return {
    take() {
      const cutoff = now() - windowMs;
      while (times.length && times[0] <= cutoff) times.shift();
      if (times.length >= max) return false;
      times.push(now());
      return true;
    },
    retryAfterSeconds: () => Math.max(1, Math.ceil(((times[0] ?? now()) + windowMs - now()) / 1000))
  };
}
