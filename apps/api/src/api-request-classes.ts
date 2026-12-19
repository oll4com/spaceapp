import type { FastifyRequest } from "fastify";
import { isCliBridgeRoutePath } from "./cli-bridge-paths.js";
import { isHarnessRootHttpPath } from "./harness-proxy.js";
import { requestPathname, requestRoutePath } from "./request-helpers.js";
import { MAKE_APP_PATHS } from "./make-app-routes.js";
import { NOUS_CLOUD_GATEWAY_PATHS } from "./nous-cloud-routes.js";
import { NOUS_CLOUD_SOCIAL_PATHS } from "./nous-cloud-social.js";
import { NOUS_CLOUD_ADMIN_PATHS } from "./nous-cloud-admin-routes.js";

// How the API's request hooks classify a request: routes that need no session, the internal API and its token header,
// the CLI bridge, the mutations app-diagnostics automation may make, and which requests need a CSRF token.
export const publicPaths = new Set([
  "/healthz",
  "/metrics", "/api/metrics/scrape", "/api/metrics/scrape/:target",
  "/readyz",
  "/version",
  "/api/auth/login",
  // SpaceApp Native's per-launch secret (local-auth.ts); registered only when SPACE_LOCAL_AUTH_SECRET is set.
  "/api/auth/local",
  "/api/auth/me",
  "/api/auth/google/start",
  "/api/auth/google/callback",
  "/api/auth/google/credential",
  "/api/auth/desktop-handoff", "/api/auth/app-handoff", "/api/mobile/channel", "/api/mobile/demo-offer",
  // Nous Live's voice relay: a WebSocket the Nous app opens with the one-use ticket POST /api/nous/live/realtime gave it (nous/live/relay.ts).
  "/api/nous/live/relay/:ticket",
  // run-spaceapp selftest after an upgrade (nous/selftest.ts): no session; a token signed with the instance's session secret.
  "/api/nous/selftest",
  "/api/auth/logout",
  "/api/auth/logout-all",
  "/logout",
  "/api/setup/status",
  "/api/setup/claim",
  "/api/auth/invites/accept",
  "/api/auth/password-reset/request", "/api/auth/password-reset/available", "/api/auth/password-reset/complete",
  "/api/public/waitlist",
  // Mail open tracking (mail-campaigns/open-tracking.ts): the pixel (the same gif for every token) and a tracked link's redirect.
  "/api/public/mail/hit",
  // The ExampleStore admin's read-only Mail Campaigns view (mail-campaigns/site-feed.ts): public-host only, with the site key.
  "/api/public/mail/site-feed",
  // One-click unsubscribes a site's /u/ page passes on (mail-campaigns/site-feed.ts): public-host only, the token signs itself.
  "/api/public/mail/unsubscribe",
  // A sent mail's "view in browser" page a site's /m/ relay asks for (mail-campaigns/site-feed.ts): public-host only, the token signs itself.
  "/api/public/mail/web",
  // The ExampleStore newsletter's double opt-in (mail-campaigns/site-optin.ts): public-host only, with the site key.
  "/api/public/mail/subscribe", "/api/public/mail/confirm",
  "/api/demo-projects/preview/:runId/:token",
  "/api/demo-projects/preview/:runId/:token/*",
  // Demo connector routes: authenticated via x-demo-run-token header inside the route handler
  "/api/demo-projects/runs/:runId/connector/status",
  "/api/demo-projects/runs/:runId/connector/accounts",
  "/api/demo-projects/runs/:runId/connector/accounts/:accountId",
  "/api/demo-projects/runs/:runId/connector/operations",
  "/api/demo-projects/runs/:runId/connector/operations/:id/retry",
  // Desktop client release and auto-update routes
  "/api/desktop/latest",
  "/api/desktop/sentry",
  "/api/mobile/sentry/:app",
  "/api/desktop/update.ps1",
  "/api/desktop/update.bat",
  "/api/desktop/install.sh",
  "/api/desktop/download/:filename",
  "/api/admin/streaming/providers/:provider/oauth/authorize",
  "/api/admin/streaming/providers/:provider/oauth/callback",
  // Slack, Teams and WhatsApp deliveries: verified by their signatures (WhatsApp's GET by its verify token) inside the routes.
  "/api/channels/slack/events",
  "/api/channels/teams/messages",
  // A task's webhook (task-item-routes.ts): its per-task token is checked inside the route.
  "/api/task-hooks/:id",
  "/api/channels/whatsapp/webhook",
  // Nous Cloud boxes' model calls (nous-cloud-routes.ts): a "Nous Cloud" Gateway key is checked inside the routes.
  ...NOUS_CLOUD_GATEWAY_PATHS,
  // Nous Cloud Connections (nous-cloud-social.ts): the key is checked inside; the provider's callback carries only a one-use state.
  ...NOUS_CLOUD_SOCIAL_PATHS,
  // The Nous Cloud admin (nouscloud.example, over the LAN): its own key is checked inside the routes (nous-cloud-admin-routes.ts).
  ...NOUS_CLOUD_ADMIN_PATHS,
  // The SpaceApp app in Make: its Bearer key is checked inside the routes (make-app-routes.ts).
  ...MAKE_APP_PATHS
]);
const internalApiPrefix = "/api/internal/";
export const internalTokenHeader = "x-space-internal-token";

export function isInternalApiRequest(request: FastifyRequest): boolean {
  return requestRoutePath(request).startsWith(internalApiPrefix);
}

export function isCliBrowserBridgeRequest(request: FastifyRequest): boolean {
  return isCliBridgeRoutePath(requestRoutePath(request));
}

const appDiagnosticsAutomationMutationRoutes = new Set([
  "PATCH /api/admin/app-diagnostics",
  "POST /api/app-diagnostics/event-batches",
  "POST /api/admin/app-diagnostics/video-leases",
  "POST /api/admin/app-diagnostics/video-leases/:leaseId/heartbeats",
  "DELETE /api/admin/app-diagnostics/video-leases/:leaseId",
  "POST /api/admin/app-diagnostics/video-segments/:leaseId/:sequence",
  "POST /api/cli/client-events"
]);

export function isAllowedAppDiagnosticsAutomationMutation(request: FastifyRequest): boolean {
  if (request.method === "GET") return true;
  const route = request.routeOptions.url ?? requestPathname(request);
  return appDiagnosticsAutomationMutationRoutes.has(`${request.method} ${route}`);
}


export function requiresCsrf(request: FastifyRequest): boolean {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return false;
  }
  const routeUrl = requestRoutePath(request);
  return (
    routeUrl.startsWith("/api/") &&
    routeUrl !== "/api/auth/login" && routeUrl !== "/api/auth/local" &&
    routeUrl !== "/api/auth/google/credential" && routeUrl !== "/api/auth/desktop-handoff" && routeUrl !== "/api/auth/app-handoff" &&
    routeUrl !== "/api/voice/realtime/history/search" &&
    routeUrl !== "/api/voice/realtime/logs" &&
    routeUrl !== "/api/voice/client-error" &&
    !routeUrl.startsWith("/api/asteroids/benchmark/")
  ) || isHarnessRootHttpPath(routeUrl);
}
