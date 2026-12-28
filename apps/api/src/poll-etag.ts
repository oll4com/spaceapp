import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";

/** The GETs the web polls every few seconds (desktop lag brief 11/11: 40-1400 KB a call even when nothing changed). */
export const POLLED_ROUTES = new Set([
  "/api/nous", "/api/nous/messages", "/api/nous/decisions", "/api/nous/overview", "/api/nous/pane-board", "/api/nous/requests",
  "/api/notifications", "/api/notifications/pending",
  "/api/inbox", "/api/inbox/threads/:id",
  "/api/rooms", "/api/system-health", "/api/admin/system-analytics/health",
  // The busiest polls on 21/11 whose body is a list that rarely changes (model catalog, panes, files, clipboard, plan runs).
  "/api/panes/:id/cli/model-settings/status", "/api/rooms/:id/dashboard-agents", "/api/artifacts", "/api/panes", "/api/clipboard-items",
  "/api/panes/:id/plan-executions",
  // PC traffic brief 18/12: nous/rules (484 KB a read), runtime settings, appointments and the toolbar's small status polls.
  "/api/nous/rules", "/api/cli/runtime-settings", "/api/appointments", "/api/room-agent/pending", "/api/cli/vpn/routing-status", "/api/codex/environment",
  // CHECK3 18/12: the Engineer Copilot's state (47 KB every 15 s) and the other copilot boards that re-read theirs.
  "/api/panes/:id/engineer-copilot/state", "/api/panes/:id/monitoring-copilot/state", "/api/panes/:id/security-copilot/state",
  "/api/app-diagnostics",
  // PROBLEMS Π4 18/12: the toolbar's CLI counts (1,748 reads, 0% 304) and the rooms' CLI activity (3,727, 0%).
  "/api/admin/cli-sessions", "/api/rooms/cli-activity",
  // PROBLEMS Π3 18/12: the toolbar's one read; it rarely matches whole (health changes every read), so its parts carry their own tags.
  "/api/toolbar/status"
]);

/**
 * Fields that change on every read without the data changing (PROBLEMS Π4 18/12: 0% 304). The tag leaves them out; a 304 keeps
 * the browser's copy, whose older stamp is still right: a `since` cursor only reads further back, and nothing ages its data by these stamps.
 * A dotted path reaches inside, `*` every item or value (runtime-settings: 3 of 30 reads 304 on 18/12, its VPN check and registry stamps).
 */
const VOLATILE_FIELDS: Readonly<Record<string, readonly string[]>> = {
  "/api/nous/messages": ["cursor"], "/api/app-diagnostics": ["checkedAt"],
  "/api/cli/runtime-settings": ["checkedAt", "egress.checkedAt", "runtimes.*.checkedAt", "vpnConnection.lastHandshakeAt", "egress.profiles.*.lastHandshakeAt"],
  "/api/admin/cli-sessions": ["sampledAt"], "/api/rooms/cli-activity": ["sampledAt"],
  // 18/12: its VPN check stamp made every toolbar poll a 200 (the web's cliVpnRoutingStatusKey already ignores it).
  "/api/cli/vpn/routing-status": ["checkedAt"]
};

function dropPath(value: unknown, [head = "", ...rest]: readonly string[]): void {
  if (!value || typeof value !== "object") return;
  if (!rest.length) delete (value as Record<string, unknown>)[head];
  else for (const child of head === "*" ? Object.values(value) : [(value as Record<string, unknown>)[head]]) dropPath(child, rest);
}

/** The text the tag is taken from: the body without the route's volatile fields. */
export function pollEtagSource(route: string, payload: string): string {
  const fields = VOLATILE_FIELDS[route];
  if (!fields) return payload;
  try {
    const body = JSON.parse(payload) as unknown;
    if (!body || typeof body !== "object" || Array.isArray(body)) return payload;
    for (const field of fields) dropPath(body, field.split("."));
    return JSON.stringify(body);
  } catch {
    return payload;
  }
}

/** The weak tag of a polled answer, also of each part of /api/toolbar/status. */
export function pollEtag(route: string, payload: string): string {
  return `W/"${createHash("sha256").update(pollEtagSource(route, payload)).digest("base64url")}"`;
}

/**
 * A polled answer carries a weak ETag of its JSON; a poll whose If-None-Match names it gets 304 and no body. Root onSend: it runs after the
 * history-period filter (preSerialization) and before compression (a per-route onSend), so the tag is the body the user may see.
 */
export function installPollEtag(app: FastifyInstance): void {
  app.addHook("onSend", async (request, reply, payload) => {
    if (request.method !== "GET" || reply.statusCode !== 200 || typeof payload !== "string" || !POLLED_ROUTES.has(request.routeOptions.url ?? "")) return payload;
    const etag = pollEtag(request.routeOptions.url ?? "", payload);
    reply.header("etag", etag).header("cache-control", "private, no-cache");
    if (request.headers["if-none-match"] !== etag) return payload;
    reply.code(304);
    return "";
  });
}
