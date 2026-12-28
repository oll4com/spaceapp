import type { FastifyInstance, FastifyRequest } from "fastify";
import { VAULT_PIN_GRANT_HEADER, vaultPinRequestTargets, type AuthUser } from "@space/contracts";
import type { SpaceStore } from "@space/runtime";
import { recordAudit } from "./request-audit.js";
import { GitControlError } from "./source-control/errors.js";
import { T3_OWNER_ACCOUNTS } from "./t3code/access.js";
import { VaultBrokerRefusedError, VaultBrokerUnavailableError } from "./vault/broker-client.js";
import type { VaultModule } from "./vault/wiring.js";

// Which requests need the protection PIN (docs/agents/protection-pin.md): the route and its typed fields decide, never words. Every
// other writing route is listed in tests/route-contracts/no-pin.json; a new route in neither list fails route-contracts.test.ts.

type Store = Pick<SpaceStore, "getRoom" | "getPane" | "getActivePaneCliSession" | "upsertUser" | "recordAuditEvent">;
type ProtectedRoute = { action: string; when?: (request: FastifyRequest, store: Store) => boolean | Promise<boolean> };

/** A field of a body its own route has not validated yet: only compared with constants. */
const field = (request: FastifyRequest, name: string) => (request.body as Record<string, unknown> | null | undefined)?.[name];

const paramId = (request: FastifyRequest) => (request.params as { id: string }).id;

/** A new or restarted root shell; joining the one that runs is no new shell. Trimmed, because the route's own schema trims it. */
async function startsRootShell(request: FastifyRequest, store: Store): Promise<boolean> {
  if (String(field(request, "runtimeId")).trim() !== "cli:root") return false;
  if (field(request, "forceRestart") === true) return true;
  const active = await store.getActivePaneCliSession(paramId(request));
  return !active || active.runtimeId !== "cli:root" || active.status === "EXITED" || active.status === "ERROR";
}

export const PROTECTED_ROUTES: Readonly<Record<string, ProtectedRoute>> = {
  "DELETE /api/rooms/:id": { action: "room.delete", when: async (request, store) => (await store.getRoom(paramId(request))).kind !== "AGENT_PROOF" },
  "POST /api/panes/:id/cli/session": { action: "terminal.open-root", when: startsRootShell },
  "POST /api/panes/:id/cli/resume": { action: "terminal.open-root", when: async (request, store) => (await store.getPane(paramId(request))).terminalRuntimeId === "cli:root" },
  "DELETE /api/rooms/:id/media": { action: "room.media-clear" },
  "DELETE /api/rooms/:id/agent-files": { action: "room.agent-files-clear" },
  "DELETE /api/clipboard-items": { action: "clipboard.clear" },
  "DELETE /api/task-items": { action: "tasks.clear" },
  "DELETE /api/nous/messages": { action: "nous.messages-clear" },
  "DELETE /api/shared-chat/messages": { action: "shared-chat.clear" },
  "POST /api/admin/streaming/bot/memory/clear": { action: "streaming.memory-clear" },
  "POST /api/admin/codex-history-purges": { action: "history.codex-purge" },
  "POST /api/admin/cli-session-cleanups": { action: "history.cli-sessions-purge" },
  "DELETE /api/files/delete": { action: "files.delete-recursive", when: (request) => field(request, "recursive") === true },
  "DELETE /api/public-sites/:id": { action: "site.take-down" },
  "DELETE /api/databases/connections/:id/tables/:tableName": { action: "database.drop-table" },
  "PUT /api/databases/connections/:id/tables/:tableName/structure": { action: "database.drop-column", when: (request) => field(request, "action") === "DROP_COLUMN" },
  "POST /api/databases/connections/:id/transfers/import": { action: "database.import-sql", when: (request) => field(request, "format") !== "CSV" },
  "POST /api/space-vault/items/delete": { action: "vault.items-delete" },
  "DELETE /api/space-vault/keys/:id": { action: "vault.key-delete" },
  "DELETE /api/admin/gateway/accounts/:accountId": { action: "gateway.account-delete" },
  "DELETE /api/account": { action: "account.delete" },
  "POST /api/configuration/import": { action: "configuration.import" },
  "POST /api/transfer/run": { action: "transfer.switch", when: (request) => ["cutover", "rollback"].includes(String(field(request, "action"))) && field(request, "dryRun") !== true }
};

/** The grant the browser sent, or 428: `targets` are what it then shows and seals, without them it seals the request itself. */
export function requestGrant(request: FastifyRequest, held: { action: string; target?: string; targets?: string[] }): unknown {
  const header = request.headers[VAULT_PIN_GRANT_HEADER];
  if (typeof header !== "string") throw new GitControlError("PIN_REQUIRED", "This needs the protection PIN, typed by a person in the SpaceApp window. Never ask for the PIN in chat.", 428, held);
  try { return JSON.parse(Buffer.from(header, "base64url").toString("utf8")); } catch { return null; /* whoever checks it refuses it */ }
}

export type PinVault = () => Pick<VaultModule, "repository" | "broker">;
/** `target`: what the dialog names when the request itself does not say it. */
export type PinCheck = (request: FastifyRequest, action: string, target?: string) => Promise<void>;

/**
 * The mode is the broker's (OFF, SHADOW, ON). An ADMIN is held by the install owner's PIN first: a second admin account, made by whoever
 * holds the owner's session, is no way around it. No Vault, or a broker from before the PIN: SHADOW. A Vault whose broker does not answer:
 * closed (503).
 */
export function createPinCheck(store: Store, vault: PinVault): PinCheck {
  const pinsOver = async (user: AuthUser) => {
    const { repository, broker } = vault();
    if (!repository || !broker.pin) return [];
    const pins = [];
    for (const ownerUserId of new Set([...(user.role === "ADMIN" ? T3_OWNER_ACCOUNTS : []), user.id])) {
      const enrolled = await repository.getVault(ownerUserId);
      if (!enrolled) continue;
      const scope = { ownerUserId, vaultId: enrolled.vaultId };
      const status = await broker.pin("challenge", scope).catch((error: unknown) => {
        if (error instanceof VaultBrokerUnavailableError && error.predates) return null;
        throw error;
      });
      if (status) pins.push({ scope, mode: status.mode });
    }
    return pins;
  };
  return async (request, action, target) => {
    const audit = (name: string) => recordAudit(store, request, { action: name, targetType: "protected_action", targetId: action, metadata: { params: request.params } });
    // A request with no user is the route's own 401.
    const pins = request.user ? await pinsOver(request.user) : [];
    const on = pins.find(({ mode }) => mode === "ON");
    if (!on) {
      if (pins[0]?.mode === "OFF") return;
      return void await audit("pin.would_ask").catch((error: unknown) => request.log.error({ err: error }, "Protection PIN shadow record failed."));
    }
    const grant = requestGrant(request, { action, ...(target ? { target } : {}) });
    try {
      await vault().broker.pin!("use", { ...on.scope, grant, action, targets: await vaultPinRequestTargets(request.method, request.url, request.body) });
    } catch (error) {
      if (error instanceof VaultBrokerRefusedError) throw new GitControlError(error.reason, "The protection PIN's permission does not fit this request or was already used. Try again.", 409);
      throw error;
    }
    await audit("pin.used");
  };
}

/** Registered after the sign-in hook, so request.user is known. */
export function registerPinGuard(app: FastifyInstance, store: Store, requirePin: PinCheck): void {
  app.addHook("preHandler", async (request) => {
    const route = PROTECTED_ROUTES[`${request.method} ${request.routeOptions.url}`];
    if (route && (!route.when || await route.when(request, store))) await requirePin(request, route.action);
  });
}
