import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { createSpacePgPool } from "@space/db";
import type { SpaceStore } from "@space/runtime";
import { sendApiError } from "./http-errors.js";

// Plan clipboard:coWUp-NOwDb6 step 5α: which pane, custom agent or room may use a third-party MCP app (a registry server
// marked "app"). The dispatcher asks /api/cli/mcp-app-grants with the pane's bridge token (deploy/space-tool-routing.mjs).
export const cliMcpAppGrantsPath = "/api/cli/mcp-app-grants";
export type McpAppGrantSubjectKind = "PANE" | "CUSTOM_AGENT" | "ROOM";
export interface McpAppGrant { appId: string; subjectKind: McpAppGrantSubjectKind; subjectId: string; grantedBy: string; createdAt: string }
export interface McpAppGrantRepository {
  list(owner: string): Promise<McpAppGrant[]>;
  grant(owner: string, grant: Omit<McpAppGrant, "createdAt">): Promise<void>;
  revoke(owner: string, appId: string, subjectKind: McpAppGrantSubjectKind, subjectId: string): Promise<boolean>;
  /** App ids granted to this pane directly, to its room, or to the custom agent that opened it. */
  grantedAppIds(owner: string, paneId: string, roomId: string): Promise<string[]>;
  dispose(): Promise<void>;
}

export class PostgresMcpAppGrantRepository implements McpAppGrantRepository {
  private readonly pool: ReturnType<typeof createSpacePgPool>;
  constructor(url: string) { this.pool = createSpacePgPool(url, { max: 2 }); }
  async list(owner: string) {
    return (await this.pool.query("SELECT * FROM mcp_app_grants WHERE owner_user_id = $1 ORDER BY app_id, subject_kind, subject_id", [owner])).rows.map((r) => ({
      appId: String(r.app_id), subjectKind: r.subject_kind as McpAppGrantSubjectKind, subjectId: String(r.subject_id), grantedBy: String(r.granted_by),
      createdAt: new Date(r.created_at as string).toISOString() }));
  }
  async grant(owner: string, g: Omit<McpAppGrant, "createdAt">) {
    await this.pool.query(`INSERT INTO mcp_app_grants (owner_user_id, app_id, subject_kind, subject_id, granted_by) VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT DO NOTHING`, [owner, g.appId, g.subjectKind, g.subjectId, g.grantedBy]);
  }
  async revoke(owner: string, appId: string, kind: McpAppGrantSubjectKind, subjectId: string) {
    return ((await this.pool.query("DELETE FROM mcp_app_grants WHERE owner_user_id = $1 AND app_id = $2 AND subject_kind = $3 AND subject_id = $4",
      [owner, appId, kind, subjectId])).rowCount ?? 0) > 0;
  }
  async grantedAppIds(owner: string, paneId: string, roomId: string) {
    return (await this.pool.query(`SELECT DISTINCT app_id FROM mcp_app_grants g WHERE g.owner_user_id = $1 AND (
        (g.subject_kind = 'PANE' AND g.subject_id = $2) OR (g.subject_kind = 'ROOM' AND g.subject_id = $3) OR
        (g.subject_kind = 'CUSTOM_AGENT' AND EXISTS (SELECT 1 FROM custom_agents a WHERE a.owner_user_id = $1 AND a.id = g.subject_id AND a.pane_ids @> ARRAY[$2::text])))
      ORDER BY app_id`, [owner, paneId, roomId])).rows.map((r) => String(r.app_id));
  }
  async dispose() { await this.pool.end(); }
}

/** Tests and installs without a database; custom agents resolve through `agentPanes`. */
export class InMemoryMcpAppGrantRepository implements McpAppGrantRepository {
  private readonly rows = new Map<string, McpAppGrant & { owner: string }>();
  constructor(private readonly agentPanes: (owner: string, agentId: string) => string[] = () => []) {}
  private key = (owner: string, appId: string, kind: string, subjectId: string) => JSON.stringify([owner, appId, kind, subjectId]);
  async list(owner: string) { return [...this.rows.values()].filter((r) => r.owner === owner).map(({ owner: _owner, ...grant }) => grant); }
  async grant(owner: string, g: Omit<McpAppGrant, "createdAt">) {
    const key = this.key(owner, g.appId, g.subjectKind, g.subjectId);
    if (!this.rows.has(key)) this.rows.set(key, { ...g, owner, createdAt: new Date().toISOString() });
  }
  async revoke(owner: string, appId: string, kind: McpAppGrantSubjectKind, subjectId: string) { return this.rows.delete(this.key(owner, appId, kind, subjectId)); }
  async grantedAppIds(owner: string, paneId: string, roomId: string) {
    const ids = (await this.list(owner)).filter((g) => (g.subjectKind === "PANE" && g.subjectId === paneId) || (g.subjectKind === "ROOM" && g.subjectId === roomId) ||
      (g.subjectKind === "CUSTOM_AGENT" && this.agentPanes(owner, g.subjectId).includes(paneId))).map((g) => g.appId);
    return [...new Set(ids)].sort();
  }
  async dispose() {}
}

const grantSchema = z.object({
  appId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/),
  subjectKind: z.enum(["PANE", "CUSTOM_AGENT", "ROOM"]),
  // format: id-prefix
  subjectId: z.string().regex(/^(pane|room|cagent):[A-Za-z0-9_-]{1,150}$/)
}).strict().refine((g) => g.subjectId.startsWith({ PANE: "pane:", ROOM: "room:", CUSTOM_AGENT: "cagent:" }[g.subjectKind]), "The subject id does not match its kind.");

export function registerMcpAppGrants(app: FastifyInstance, deps: {
  databaseUrl: string | null | undefined;
  repository?: McpAppGrantRepository;
  store: Pick<SpaceStore, "getRoom" | "getPane" | "getPaneOwner">;
  routeOptions: Record<string, unknown>;
  requireBridge(request: FastifyRequest, reply: FastifyReply): Promise<{ claims: { roomId: string; paneId: string } } | null>;
  audit(request: FastifyRequest, action: string, targetId: string | null, metadata?: Record<string, unknown>): Promise<void>;
}): McpAppGrantRepository {
  const repository = deps.repository ?? (deps.databaseUrl ? new PostgresMcpAppGrantRepository(deps.databaseUrl) : new InMemoryMcpAppGrantRepository());
  app.addHook("onClose", () => repository.dispose());
  // Access to an app is an installation decision (as Plugins): only an administrator grants or revokes.
  const admin = (request: FastifyRequest, reply: FastifyReply) => request.user?.role === "ADMIN" || request.user?.role === "OPERATOR"
    ? request.user.id : (void sendApiError(reply, 403, "ADMIN_REQUIRED", "Only an administrator can change MCP app access."), null);
  const paneOwner = async (paneId: string, roomId: string | null) => {
    const direct = await Promise.resolve(deps.store.getPaneOwner?.(paneId)).catch(() => null);
    if (direct) return direct;
    const room = roomId ?? (await Promise.resolve(deps.store.getPane(paneId)).catch(() => null))?.roomId;
    return room ? (await Promise.resolve(deps.store.getRoom(room)).catch(() => null))?.ownerUserId ?? null : null;
  };
  const parse = async (request: FastifyRequest, reply: FastifyReply, owner: string) => {
    const parsed = grantSchema.safeParse(request.body ?? {});
    if (!parsed.success) return void sendApiError(reply, 400, "INVALID_BODY", "Send appId, subjectKind (PANE, CUSTOM_AGENT or ROOM) and a matching subjectId."), null;
    const g = parsed.data;
    // A pane or room must be the administrator's own; a custom agent id is matched with the owner on read.
    const subjectOwner = g.subjectKind === "PANE" ? await paneOwner(g.subjectId, null)
      : g.subjectKind === "ROOM" ? (await Promise.resolve(deps.store.getRoom(g.subjectId)).catch(() => null))?.ownerUserId : owner;
    if (subjectOwner !== owner) return void sendApiError(reply, 404, "SUBJECT_NOT_FOUND", "No such pane or room in your account."), null;
    return g;
  };

  app.get("/api/mcp-app-grants", deps.routeOptions, async (request, reply) => {
    const owner = admin(request, reply);
    return owner ? { grants: await repository.list(owner) } : reply;
  });
  app.post("/api/mcp-app-grants", deps.routeOptions, async (request, reply) => {
    const owner = admin(request, reply);
    const g = owner ? await parse(request, reply, owner) : null;
    if (!owner || !g) return reply;
    await repository.grant(owner, { ...g, grantedBy: owner });
    await deps.audit(request, "mcp_app.grant", g.appId, { subjectKind: g.subjectKind, subjectId: g.subjectId });
    return { ok: true };
  });
  app.delete("/api/mcp-app-grants", deps.routeOptions, async (request, reply) => {
    const owner = admin(request, reply);
    const g = owner ? grantSchema.safeParse(request.query ?? {}) : null;
    if (!owner) return reply;
    if (!g?.success) return sendApiError(reply, 400, "INVALID_QUERY", "Send appId, subjectKind and subjectId.");
    const removed = await repository.revoke(owner, g.data.appId, g.data.subjectKind, g.data.subjectId);
    await deps.audit(request, "mcp_app.revoke", g.data.appId, { subjectKind: g.data.subjectKind, subjectId: g.data.subjectId, removed });
    return { ok: true, removed };
  });
  // The calling pane's own grants; the pane comes from its bridge token, never from the request.
  app.get(cliMcpAppGrantsPath, deps.routeOptions, async (request, reply) => {
    const bridge = await deps.requireBridge(request, reply);
    if (!bridge) return reply;
    const owner = await paneOwner(bridge.claims.paneId, bridge.claims.roomId);
    return { appIds: owner ? await repository.grantedAppIds(owner, bridge.claims.paneId, bridge.claims.roomId) : [] };
  });
  return repository;
}
