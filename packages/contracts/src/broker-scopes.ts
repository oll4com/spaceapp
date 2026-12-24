import { z } from "zod";

/**
 * The scope the root-owned auth broker (deploy/space-auth-broker) signs into an agent's short-lived operator session
 * (hardening plan clipboard:sFj1wGEY473i step 4): the broker refuses a request without one, and the API refuses every
 * route the scope does not cover. `ADMIN_ACTION:<name>` is one `scripts/space-admin-action.mjs` action and reaches only
 * that action's routes below; `UI_PROOF` (authenticated proofs and agent tooling that drives the app) is a full UI
 * session without the operator-only routes in `uiProofDeniedRoutes`.
 */
export const brokerScopeSchema = z.string().regex(/^(?:UI_PROOF|ADMIN_ACTION:[a-z0-9][a-z0-9-]{0,47})$/);
export type BrokerScope = z.infer<typeof brokerScopeSchema>;

// "METHOD /path": `:name` is one path segment; `?k=v` requires that query value; any other query is ignored.
const copilot = (name: string) => ({
  [`${name}-room-create`]: ["POST /api/rooms"],
  [`${name}-pane-open`]: ["POST /api/rooms/:room/panes"],
  [`${name}-cli-start`]: ["POST /api/panes/:pane/cli/session"],
  [`${name}-brief`]: [`POST /api/panes/:pane/${name}-copilot/briefs`],
  [`${name}-run`]: [`POST /api/panes/:pane/${name}-copilot/run/:action`],
  [`${name}-state`]: [`GET /api/panes/:pane/${name}-copilot/run`],
  [`${name}-read`]: [`GET /api/panes/:pane/${name}-copilot/settings`, `GET /api/${name}-copilot/:view`],
  [`${name}-events`]: [`GET /api/${name}-copilot/events`],
  [`${name}-memory`]: [`POST /api/${name}-copilot/memory`]
});
const gatewayKeyRotation = ["GET /api/admin/gateway/keys", "POST /api/admin/gateway/keys", "PATCH /api/admin/gateway/keys/:key", "POST /api/admin/gateway/keys/:key/regenerate"];

/** Every space-admin-action action and the only routes its session may call (plus GET /api/auth/csrf). */
export const adminActionRoutes: Readonly<Record<string, readonly string[]>> = {
  "shared-memory-list": ["GET /api/nous/shared-memory"],
  // Settings → Transfer (plan clipboard:HO2VBvn_aaPI): status, pair, run; a real cutover or rollback only on dev (the script refuses it on stable).
  "transfer": ["GET /api/transfer", "POST /api/transfer/pair", "POST /api/transfer/run"],
  "gateway-account-test": ["POST /api/admin/gateway/accounts/:account/test"],
  "gateway-settings": ["PATCH /api/admin/gateway/settings"],
  "gateway-key-models": ["PATCH /api/admin/gateway/keys/:key"],
  "gateway-key-providers": ["PATCH /api/admin/gateway/keys/:key"],
  "memory-embedding-smoke": ["POST /api/admin/memory/embedding-smoke"],
  "memory-embedding-status": ["GET /api/admin/memory/embedding-status"],
  "memory-search": ["GET /api/memory"],
  "gateway-picker-refresh": ["POST /api/admin/gateway/picker-refresh"],
  "gateway-status": ["GET /api/admin/gateway/status"],
  "gateway-keys": ["GET /api/admin/gateway/keys"],
  "gateway-accounts": ["GET /api/admin/gateway/accounts"],
  "gateway-api-key-add": ["POST /api/admin/gateway/api-key/add"],
  "gateway-account-switch": ["PATCH /api/admin/gateway/accounts/:account"],
  "gateway-logs": ["GET /api/admin/gateway/logs"],
  "harness-switch": ["PATCH /api/admin/harness/enabled"],
  "gateway-claude-api-key": ["GET /api/admin/gateway/claude-api-key"],
  "gateway-anthropic-billing": ["GET /api/admin/gateway/anthropic-billing"],
  "gateway-anthropic-admin-key": ["PUT /api/admin/gateway/anthropic-admin"],
  "claude-usage-accounts": ["GET /api/admin/claude-usage-accounts"],
  // Read-only (2026-12-10, plan clipboard:lHZi5JKlblPk): the API page's provider balance rows, so an agent can check a balance shown.
  "api-provider-accounts": ["GET /api/admin/api-provider-accounts"],
  "codex-reset-credits": ["GET /api/admin/gateway/accounts"],
  "token-usage": ["GET /api/admin/system-analytics/models"],
  "gateway-report": ["GET /api/admin/gateway/reports"],
  "live-history": ["GET /api/live/history"],
  "live-settings": ["GET /api/user-settings"],
  "live-personal-memory": ["GET /api/live/personal-memory"],
  "live-personal-memory-save": ["POST /api/live/personal-memory"],
  "live-personal-memory-delete": ["DELETE /api/live/personal-memory/:key"],
  "job-apply-run": ["GET /api/panes/:pane/job-apply/run"],
  "job-apply-photo-from-cv": ["POST /api/job-apply/profile/photo-from-cv"],
  "job-apply-target": ["PATCH /api/job-apply/profile"],
  "job-apply-events": ["GET /api/job-apply/events"],
  "job-apply-applications": ["GET /api/job-apply/applications"],
  "nous-job-report": ["GET /api/nous/job-report"],
  "nous-crypto-report": ["GET /api/nous/crypto-report"],
  "nous-marketing-report": ["GET /api/nous/marketing-report"],
  "job-apply-settings": ["GET /api/panes", "GET /api/panes/:pane", "GET /api/panes/:pane/job-apply/settings", "PUT /api/panes/:pane/job-apply/settings"],
  "mail-copilot-habits": ["GET /api/mail-copilot/habits"],
  "mail-copilot-actions": ["GET /api/mail-copilot/actions"],
  "mail-copilot-events": ["GET /api/mail-copilot/events"],
  "mail-copilot-rule-retire": ["POST /api/mail-copilot/rules/:rule/decide"],
  "plan-create": ["POST /api/clipboard-items"],
  "plan-list": ["GET /api/clipboard-items"],
  "plan-progress": ["PATCH /api/clipboard-items/:item/progress"],
  clipboard: ["GET /api/clipboard-items", "POST /api/clipboard-items", "PATCH /api/clipboard-items/:item", "PATCH /api/clipboard-items/:item/progress", "DELETE /api/clipboard-items/:item"],
  "push-device-register": ["POST /api/notifications/push-devices"],
  "push-device-remove": ["DELETE /api/notifications/push-devices"],
  "notification-test": ["POST /api/notifications/test"],
  "nous-focus-preview": ["POST /api/notifications/focus-preview"],
  control: ["POST /api/control/v1/mcp", "GET /api/rooms", "GET /api/panes/:pane"],
  "release-train": ["POST /api/release-trains", "GET /api/panes/:pane"],
  "pane-room": ["GET /api/panes/:pane"],
  "room-agent-events": ["GET /api/rooms/:room/room-agent/events", "GET /api/panes/:pane"],
  "nous-pane-board": ["GET /api/nous/pane-board"],
  "pane-watch": ["GET /api/nous/pane-watch", "GET /api/nous/pane-watch/:pane"],
  "nous-turn-costs": ["GET /api/nous/turn-costs"],
  "root-session": ["POST /api/nous/decisions/root-command"],
  "root-input": ["POST /api/nous/root-session"],
  "root-command": ["POST /api/nous/decisions/root-command"],
  "vault-broker-reinstall": ["POST /api/nous/decisions/vault-broker-reinstall"],
  "proof-room-create": ["POST /api/proof-rooms"],
  "proof-room-agent": ["GET /api/rooms", "GET /api/rooms/:room/room-agent"],
  "codex-provider": ["GET /api/rooms", "GET /api/panes", "GET /api/panes/:pane/cli/session", "POST /api/panes/:pane/cli/session"],
  "gateway-azure-limits": ["GET /api/admin/gateway/azure-limits"],
  "proof-room-delete": ["DELETE /api/rooms/:room?kind=AGENT_PROOF"],
  "cli-runtime-enable": ["PATCH /api/cli/runtime-settings/:runtime"],
  "cli-vpn-verify": ["POST /api/cli/egress/profiles/:profile/verify"],
  "cli-vpn-import": ["PUT /api/cli/egress/profiles/:profile"],
  "cli-vpn-remove": ["DELETE /api/cli/egress/profiles/:profile"],
  "cli-update": ["GET /api/admin/cli-maintenance/update-all/detect", "POST /api/admin/cli-maintenance/update-all/run"],
  "server-ops": ["GET /api/admin/server-ops", "POST /api/admin/server-ops/clean-disk", "POST /api/admin/server-ops/deploy-remotes",
    "POST /api/admin/server-ops/clean-worktrees", "POST /api/admin/server-ops/restart"],
  "cli-runtime-disable-preview": ["POST /api/cli/runtime-settings/:runtime/disable-preview"],
  "cli-runtime-disable": ["PATCH /api/cli/runtime-settings/:runtime"],
  "configuration-export": ["POST /api/configuration/export"],
  "council-models": ["GET /api/council/models"],
  "council-runs": ["GET /api/council/runs"],
  "council-run": ["GET /api/council/runs/:run"],
  "council-start": ["POST /api/council/runs"],
  "council-action": ["POST /api/council/runs/:run/:action"],
  "nous-state": ["GET /api/nous"],
  // Read only: the user this session's owner-scoped records land on (the access check's broker-identity item, 12/11).
  whoami: ["GET /api/auth/owner"],
  "nous-decisions": ["GET /api/nous/decisions"],
  "nous-messages": ["GET /api/nous/messages"],
  "nous-requests": ["GET /api/nous/requests"],
  "nous-progress": ["GET /api/nous/progress"],
  "nous-score": ["GET /api/nous/score"],
  "nous-score-reset": ["POST /api/nous/score/reset"],
  "nous-programs": ["GET /api/nous/programs"],
  "nous-failures": ["GET /api/nous/progress"],
  // Read only: one SELECT through Nous's space_db_query (operator 22/11: every agent reads the database, no credentials).
  "db-query": ["POST /api/nous/db/query"],
  "heap-snapshot": ["POST /api/admin/heap-snapshot"],
  "heap-snapshot-status": ["GET /api/admin/heap-snapshot"],
  // Nous RSI (plan clipboard:CCIzkVBIbPpG step 4): a candidate text replayed or judged by the API, the only reader of the labels.
  "rsi-replay": ["POST /api/nous/rsi/replay"],
  "rsi-gate": ["POST /api/nous/rsi/gate"],
  "rsi-pass": ["GET /api/nous/rsi/pass/:hash"],
  "nous-decision-settle": ["POST /api/nous/decisions/:id/settle"],
  "nous-attachment-check": ["POST /api/nous/attachments", "GET /api/nous/attachments/:attachment", "DELETE /api/nous/attachments/:attachment"],
  "nous-links": ["POST /api/nous/link-library", "GET /api/nous/link-library/:id", "POST /api/nous/link-library/:id/messages", "DELETE /api/nous/link-library/:id"],
  "nous-ask": ["POST /api/nous/messages"],
  "nous-character": ["PATCH /api/nous/settings"],
  "nous-pace": ["PATCH /api/nous/settings"],
  "streaming-bot-key-update": ["PATCH /api/admin/gateway/keys/:key"],
  "claude-api-cli-key": ["GET /api/admin/gateway/claude-api-key", "POST /api/admin/gateway/keys"],
  "summary-tools-key": ["GET /api/admin/gateway/accounts", ...gatewayKeyRotation],
  "memory-audit-key": ["GET /api/admin/gateway/accounts", ...gatewayKeyRotation],
  "nous-free-pools-key": ["GET /api/admin/gateway/accounts", ...gatewayKeyRotation],
  "design-key": gatewayKeyRotation,
  "gateway-pane-key": gatewayKeyRotation,
  "opencode-claude-provider-enable": ["PATCH /api/cli/providers/:provider"],
  "lab-gateway-key": ["POST /api/admin/gateway/keys"],
  "lab-codex-key": ["GET /api/admin/gateway/accounts", ...gatewayKeyRotation],
  "gateway-key-create": ["GET /api/admin/gateway/keys", "GET /api/admin/gateway/accounts", "POST /api/admin/gateway/keys"],
  "gateway-key-disable": ["PATCH /api/admin/gateway/keys/:key"],
  "lab-gateway-key-disable": ["GET /api/admin/gateway/keys", "PATCH /api/admin/gateway/keys/:key"],
  "gateway-free-pools-key-sync": ["GET /api/admin/gateway/keys", "GET /api/admin/gateway/accounts", "PATCH /api/admin/gateway/keys/:key"],
  "gateway-free-pools-key-cap": ["GET /api/admin/gateway/keys", "PATCH /api/admin/gateway/keys/:key"],
  "streaming-bot-status": ["GET /api/admin/streaming/bot/status"],
  "streaming-catalog": ["GET /api/admin/streaming/catalog"],
  "streaming-account-verify": ["POST /api/admin/streaming/accounts/:account/verify"],
  "streaming-oauth-start": ["POST /api/admin/streaming/providers/:provider/oauth/start"],
  "streaming-moderation": ["GET /api/admin/streaming/bot/moderation"],
  "streaming-bot-test": ["POST /api/admin/streaming/bot/test"],
  "streaming-bot-key": ["POST /api/admin/gateway/keys"],
  "freelance-mailbox-connect": ["PUT /api/freelance-copilot/mailbox"],
  "mail-imap-connect": ["PUT /api/mail-copilot/imap-accounts"],
  "mail-imap-list": ["GET /api/mail-copilot/imap-accounts"],
  "mail-imap-disconnect": ["DELETE /api/mail-copilot/imap-accounts/:email"],
  "rooms-list": ["GET /api/rooms", "GET /api/panes", "GET /api/rooms/cli-activity"],
  ...copilot("freelance"),
  ...copilot("marketing"),
  "marketing-campaign": ["POST /api/panes/:pane/marketing-copilot/campaigns"],
  "marketing-bookmark-delete": ["DELETE /api/marketing-copilot/bookmarks/:id"],
  "marketing-campaign-decide": ["POST /api/marketing-copilot/campaigns/:id/decide"],
  "marketing-campaign-metric": ["PATCH /api/marketing-copilot/campaigns/:id"],
  "marketing-post-topic": ["POST /api/marketing-copilot/posts/topic"],
  "freelance-account": ["POST /api/freelance-copilot/accounts"],
  "freelance-browser-private": ["PUT /api/panes/:pane/browser/accounts"],
  "user-appearance": ["PATCH /api/user-settings"],
  "user-appearance-get": ["GET /api/user-settings"],
  "notifications-pending": ["GET /api/notifications/pending"],
  "needs-you-rebuild": ["POST /api/inbox/rebuild"],
  "vault-broker-audit": ["GET /api/space-vault/broker-audit"],
  "notifications-list": ["GET /api/notifications"],
  "browser-handoff": ["GET /api/panes/:pane/browser/handoff"],
  "browser-teleport-check": ["GET /api/rooms", "GET /api/panes", "GET /api/panes/:pane/browser/session", "POST /api/panes/:pane/browser/session",
    "POST /api/panes/:pane/browser/control/acquire",
    "POST /api/panes/:pane/browser/control/release", "POST /api/panes/:pane/browser/teleport", "GET /api/panes/:pane/browser/teleport/frame",
    "POST /api/panes/:pane/browser/teleport/input"],
  "agent-file-chunks-check": ["GET /api/rooms", "POST /api/rooms/:id/agent-files/chunks", "GET /api/artifacts/:id/download", "DELETE /api/artifacts/:id"],
  "browser-census": ["GET /api/admin/browser-census"],
  "video-tools-status": ["GET /api/video/tools"]
};

/**
 * Operator-only routes a UI_PROOF session never reaches (prefix match, any method unless one is named): the Vault,
 * user accounts, configuration bundles with credentials, releases (promote, hotfix approval), release trains, gateway
 * keys and settings, Google sign-in configuration, signing out every session, and First Setup's Live provider keys.
 */
export const uiProofDeniedRoutes: readonly string[] = [
  // The app reads the user list on start (an ADMIN's Settings), so only user changes are refused.
  "* /api/space-vault", "POST /api/admin/users", "PATCH /api/admin/users", "DELETE /api/admin/users",
  "* /api/configuration/export", "POST /api/configuration/import", "POST /api/admin/releases", "* /api/release-trains",
  "POST /api/admin/gateway/keys", "PATCH /api/admin/gateway/keys", "DELETE /api/admin/gateway/keys", "PATCH /api/admin/gateway/settings",
  "PUT /api/admin/gateway", "POST /api/auth/google/configure", "POST /api/auth/logout-all", "POST /api/setup/voice/credentials",
  // Pairing a phone is the mobile channel's root of trust (Nous Pro security review P1-5): never a broker session.
  "* /api/mobile",
  // A personal API token outlives the session that made it: only the person mints one.
  "* /api/auth/api-tokens"
];

/**
 * Personal API tokens (operator decision 71936): a token's session is `API_TOKEN:<scope>[+<scope>]`, set only by the API's Bearer
 * lookup (never signed into a cookie: `brokerScopeSchema` refuses it). `read` is every token's; `send_prompt` is opt-in, never implied.
 */
export const apiTokenScopeRoutes: Readonly<Record<string, readonly string[]>> = {
  // The Chrome extension (apps/extension) reads Needs you only; it never answers or dismisses.
  read: ["GET /api/rooms", "GET /api/panes", "GET /api/panes/:pane", "GET /api/rooms/:room/dashboard-agents", "GET /api/notifications?status=NEEDS_YOU"],
  send_prompt: ["POST /api/panes/:pane/cli/prompt", "POST /api/nous/messages"]
};
export const API_TOKEN_SCOPE_PREFIX = "API_TOKEN:";

const alwaysAllowed = new Set(["GET /api/auth/csrf"]);

// A pattern's `:name` matches a route parameter or a concrete segment; its literal segments match only themselves, never a
// route parameter or wildcard.
function matches(pattern: string, method: string, path: string, query: URLSearchParams): boolean {
  const [patternMethod, target] = pattern.split(" ", 2) as [string, string];
  if (patternMethod !== method) return false;
  const [patternPath, required] = target.split("?", 2) as [string, string | undefined];
  const want = patternPath.split("/");
  const have = path.split("/");
  if (want.length !== have.length || want.some((part, index) => {
    const segment = have[index]!;
    if (!part.startsWith(":")) return part !== segment;
    return !segment || segment === "*" || /^(?:\.|%2e){1,2}$/i.test(segment);
  })) return false;
  return [...new URLSearchParams(required ?? "")].every(([key, value]) => query.get(key) === value);
}

/**
 * Whether a session signed with this broker scope may call `METHOD path?query`. The API passes the route the router
 * matched (`request.routeOptions.url`, e.g. /api/panes/:id/cli/session) and the parsed query, never the raw URL: the
 * router decodes %XX and stops at #, so a raw-URL check could be steered around (security review 2026-10-19).
 */
export function brokerScopeAllows(scope: string, method: string, url: string): boolean {
  const upper = method.toUpperCase();
  const [rawPath = "", search = ""] = url.split("?", 2);
  const path = rawPath.replace(/\/+$/, "") || "/";
  if (alwaysAllowed.has(`${upper} ${path}`)) return true;
  if (scope === "UI_PROOF") {
    return !uiProofDeniedRoutes.some((entry) => {
      const [deniedMethod, prefix] = entry.split(" ", 2) as [string, string];
      return (deniedMethod === "*" || deniedMethod === upper) && (path === prefix || path.startsWith(`${prefix}/`));
    });
  }
  const action = /^ADMIN_ACTION:([a-z0-9-]+)$/.exec(scope)?.[1];
  const routes = scope.startsWith(API_TOKEN_SCOPE_PREFIX)
    ? scope.slice(API_TOKEN_SCOPE_PREFIX.length).split("+").flatMap((name) => Object.hasOwn(apiTokenScopeRoutes, name) ? apiTokenScopeRoutes[name]! : [])
    : action && Object.hasOwn(adminActionRoutes, action) ? adminActionRoutes[action] : undefined;
  if (!routes) return false;
  const query = new URLSearchParams(search);
  return routes.some((pattern) => matches(pattern, upper, path, query));
}
