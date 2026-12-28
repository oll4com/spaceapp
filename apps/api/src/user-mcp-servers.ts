import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { lookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { Readable } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import type { JsonSchemaValidator, jsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/types.js";
import { z } from "zod";
import { createSpacePgPool } from "@space/db";
import type { SpaceStore } from "@space/runtime";
import { connectorSealContext, type ConnectorCrypto } from "./dot-connectors.js";
import { sendApiError } from "./http-errors.js";
import { isPublicAddress, pinnedLookup, PublicUrlRefusedError, publicTarget } from "./public-url-fetch.js";

// Plan clipboard:gEZg3fshzVAj step 8: a user adds a remote MCP server once and every CLI of their panes reaches it through the
// dispatcher backend `space_user_mcp` (scripts/space-user-mcp.mjs). The API makes the call, so a pane never holds the key.
export const cliUserMcpPathPrefix = "/api/cli/user-mcp/";
export interface UserMcpServer { name: string; url: string; keySealed: string | null; createdAt: string }
export interface UserMcpServerRepository {
  list(owner: string): Promise<UserMcpServer[]>;
  /** False when the owner already has a server with this name. */
  add(owner: string, server: Omit<UserMcpServer, "createdAt">): Promise<boolean>;
  remove(owner: string, name: string): Promise<boolean>;
  dispose(): Promise<void>;
}

export class PostgresUserMcpServerRepository implements UserMcpServerRepository {
  private readonly pool: ReturnType<typeof createSpacePgPool>;
  constructor(url: string) { this.pool = createSpacePgPool(url, { max: 2 }); }
  async list(owner: string) {
    return (await this.pool.query("SELECT * FROM user_mcp_servers WHERE owner_user_id = $1 ORDER BY name", [owner])).rows.map((r) => ({
      name: String(r.name), url: String(r.url), keySealed: r.key_sealed as string | null, createdAt: new Date(r.created_at as string).toISOString() }));
  }
  async add(owner: string, s: Omit<UserMcpServer, "createdAt">) {
    return ((await this.pool.query("INSERT INTO user_mcp_servers (owner_user_id, name, url, key_sealed) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING",
      [owner, s.name, s.url, s.keySealed])).rowCount ?? 0) > 0;
  }
  async remove(owner: string, name: string) {
    return ((await this.pool.query("DELETE FROM user_mcp_servers WHERE owner_user_id = $1 AND name = $2", [owner, name])).rowCount ?? 0) > 0;
  }
  async dispose() { await this.pool.end(); }
}

/** Tests and installs without a database. */
export class InMemoryUserMcpServerRepository implements UserMcpServerRepository {
  private readonly rows = new Map<string, UserMcpServer[]>();
  async list(owner: string) { return this.rows.get(owner) ?? []; }
  async add(owner: string, s: Omit<UserMcpServer, "createdAt">) {
    const rows = await this.list(owner);
    if (rows.some(({ name }) => name === s.name)) return false;
    this.rows.set(owner, [...rows, { ...s, createdAt: new Date().toISOString() }]);
    return true;
  }
  async remove(owner: string, name: string) {
    const rows = await this.list(owner);
    this.rows.set(owner, rows.filter((row) => row.name !== name));
    return rows.some((row) => row.name === name);
  }
  async dispose() {}
}

// The same bound space-capability puts on a backend's answer.
const maxResponseBytes = 16 * 1024 * 1024;
const requestTimeoutMs = 90_000;

/** fetch for the MCP client: HTTPS to public addresses only, pinned to the checked address; a redirect is an answer, never followed. */
export async function publicHttpsFetch(input: string | URL, init: RequestInit = {}): Promise<Response> {
  const url = new URL(input);
  if (url.protocol !== "https:") throw new PublicUrlRefusedError("An MCP server needs an https:// address.");
  const target = await publicTarget(url, (hostname) => lookup(hostname, { all: true }), isPublicAddress);
  return new Promise((resolve, reject) => {
    const request = httpsRequest(url, { method: init.method ?? "GET", headers: Object.fromEntries(new Headers(init.headers)),
      signal: init.signal ?? undefined, family: target.family, lookup: pinnedLookup(target) }, (incoming) => {
      const status = incoming.statusCode ?? 502;
      const headers = new Headers();
      for (const [name, value] of Object.entries(incoming.headers)) if (value !== undefined) headers.set(name, String(value));
      if (status === 204 || status === 205 || status === 304) { incoming.resume(); return resolve(new Response(null, { status, headers })); }
      const bounded = async function* () {
        let size = 0;
        for await (const chunk of incoming as AsyncIterable<Buffer>) {
          size += chunk.length;
          if (size > maxResponseBytes) throw new Error("The MCP server's answer is larger than 16 MB.");
          yield chunk;
        }
      };
      resolve(new Response(Readable.toWeb(Readable.from(bounded())) as unknown as BodyInit, { status, headers }));
    });
    request.on("error", reject);
    request.end(init.body as string | undefined);
  });
}

// The server's output schemas are untrusted: compiling them would run its patterns in the API process.
const noSchemaCompile: jsonSchemaValidator = { getValidator: <T>(): JsonSchemaValidator<T> => (data) => ({ valid: true, data: data as T, errorMessage: undefined }) };

/** One connection per operation. shortcut: a server that keeps state between calls starts fresh each time, pool sessions when one needs it. */
async function withMcpServer<T>(url: string, key: string | null, fetchImpl: typeof publicHttpsFetch, run: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ name: "spaceapp", version: "1.0.0" }, { jsonSchemaValidator: noSchemaCompile });
  const transport = new StreamableHTTPClientTransport(new URL(url), { fetch: fetchImpl, requestInit: { headers: key ? { authorization: `Bearer ${key}` } : {} } });
  try {
    await client.connect(transport, { timeout: 30_000 });
    return await run(client);
  } finally {
    await transport.terminateSession().catch(() => undefined);
    await client.close().catch(() => undefined);
  }
}

async function listTools(client: Client): Promise<Tool[]> {
  const tools: Tool[] = [];
  const deadline = Date.now() + requestTimeoutMs;
  let cursor: string | undefined;
  do {
    const page = await client.listTools(cursor ? { cursor } : {}, { timeout: 30_000 });
    tools.push(...page.tools);
    cursor = page.nextCursor;
    if (cursor && Date.now() > deadline) throw new Error("The MCP server's tool list did not end in time.");
  } while (cursor);
  return tools;
}

// format: identifier
const serverName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/);
const addSchema = z.object({ name: serverName, url: z.string().trim().max(2000).url(), key: z.string().trim().min(1).max(8000).regex(/^\S+$/).optional() }).strict();
const removeSchema = z.object({ name: serverName }).strict();
const toolsSchema = z.object({ server: serverName, tool: z.string().min(1).max(200).optional() }).strict();
const callSchema = z.object({ server: serverName, tool: z.string().min(1).max(200), arguments: z.record(z.string(), z.unknown()).default({}) }).strict();

export function registerUserMcpServers(app: FastifyInstance, deps: {
  databaseUrl: string | null | undefined;
  repository?: UserMcpServerRepository;
  crypto: ConnectorCrypto;
  fetchImpl?: typeof publicHttpsFetch;
  store: Pick<SpaceStore, "getRoom" | "getPaneOwner">;
  routeOptions: Record<string, unknown>;
  requireBridge(request: FastifyRequest, reply: FastifyReply): Promise<{ claims: { roomId: string; paneId: string } } | null>;
  audit(request: FastifyRequest, action: string, targetId: string | null, metadata?: Record<string, unknown>): Promise<void>;
}): void {
  const repository = deps.repository ?? (deps.databaseUrl ? new PostgresUserMcpServerRepository(deps.databaseUrl) : new InMemoryUserMcpServerRepository());
  app.addHook("onClose", () => repository.dispose());
  const fetchImpl = deps.fetchImpl ?? publicHttpsFetch;
  const sealContext = (owner: string, name: string, url: string) => connectorSealContext("user-mcp", owner, name, url);
  const userOf = (request: FastifyRequest, reply: FastifyReply) =>
    request.user?.id ?? (void sendApiError(reply, 401, "UNAUTHENTICATED", "Authentication is required."), null);
  const failed = (reply: FastifyReply, error: unknown) => {
    const { code, message } = error as { code?: unknown; message?: string };
    if (error instanceof PublicUrlRefusedError) return sendApiError(reply, 400, error.code, error.message);
    if (code === 401 || code === 403) return sendApiError(reply, 502, "MCP_SERVER_KEY_REFUSED", "The MCP server refused the connection: it needs a valid key.");
    return sendApiError(reply, 502, "MCP_SERVER_FAILED", `The MCP server did not answer as expected: ${message ?? "unknown error"}`);
  };

  app.get("/api/mcp-servers", deps.routeOptions, async (request, reply) => {
    const owner = userOf(request, reply);
    return owner ? { servers: (await repository.list(owner)).map(({ name, url, keySealed, createdAt }) => ({ name, url, hasKey: keySealed !== null, createdAt })) } : reply;
  });
  // Connects before it saves, so a wrong address or key is refused here and not in the middle of an agent's task.
  app.post("/api/mcp-servers", deps.routeOptions, async (request, reply) => {
    const owner = userOf(request, reply);
    if (!owner) return reply;
    const parsed = addSchema.safeParse(request.body ?? {});
    if (!parsed.success) return sendApiError(reply, 400, "INVALID_BODY", "Send a name (letters, digits, dots, dashes), an https:// address and, when the server needs one, its key.");
    const { name, url, key = null } = parsed.data;
    const keySealed = key ? deps.crypto.seal(key, sealContext(owner, name, url)) : null;
    let toolCount: number;
    try { toolCount = (await withMcpServer(url, key, fetchImpl, listTools)).length; } catch (error) { return failed(reply, error); }
    if (!await repository.add(owner, { name, url, keySealed })) return sendApiError(reply, 409, "MCP_SERVER_EXISTS", "You already have an MCP server with this name.");
    await deps.audit(request, "user_mcp.add", name, { host: new URL(url).host, toolCount });
    return { ok: true, toolCount };
  });
  app.delete("/api/mcp-servers", deps.routeOptions, async (request, reply) => {
    const owner = userOf(request, reply);
    if (!owner) return reply;
    const parsed = removeSchema.safeParse(request.query ?? {});
    if (!parsed.success) return sendApiError(reply, 400, "INVALID_QUERY", "Send the server's name.");
    const removed = await repository.remove(owner, parsed.data.name);
    await deps.audit(request, "user_mcp.remove", parsed.data.name, { removed });
    return { ok: true, removed };
  });

  // The pane side: the owner comes from the bridge token's pane, never from the request.
  const paneServers = async (request: FastifyRequest, reply: FastifyReply) => {
    const bridge = await deps.requireBridge(request, reply);
    if (!bridge) return null;
    const owner = await Promise.resolve(deps.store.getPaneOwner?.(bridge.claims.paneId)).catch(() => null)
      ?? (await Promise.resolve(deps.store.getRoom(bridge.claims.roomId)).catch(() => null))?.ownerUserId;
    return owner ? { owner, servers: await repository.list(owner) } : { owner: "", servers: [] };
  };
  const paneServer = async (request: FastifyRequest, reply: FastifyReply, input: { server: string } | undefined) => {
    const pane = await paneServers(request, reply);
    if (!pane) return null;
    if (!input) return void sendApiError(reply, 400, "INVALID_BODY", "Send server, tool and an arguments object."), null;
    const server = pane.servers.find(({ name }) => name === input.server);
    if (!server) return void sendApiError(reply, 404, "MCP_SERVER_NOT_FOUND", "The user has no MCP server with this name; list them with space_user_mcp_servers."), null;
    return <T>(run: (client: Client) => Promise<T>) =>
      withMcpServer(server.url, server.keySealed && deps.crypto.open(server.keySealed, sealContext(pane.owner, server.name, server.url)), fetchImpl, run);
  };
  app.get(`${cliUserMcpPathPrefix}servers`, deps.routeOptions, async (request, reply) => {
    const pane = await paneServers(request, reply);
    return pane ? { servers: pane.servers.map(({ name }) => ({ name })) } : reply;
  });
  app.get(`${cliUserMcpPathPrefix}tools`, deps.routeOptions, async (request, reply) => {
    const { data } = toolsSchema.safeParse(request.query ?? {});
    const connect = await paneServer(request, reply, data);
    if (!connect) return reply;
    try {
      const tools = await connect(listTools);
      return { tools: data?.tool ? tools.filter(({ name }) => name === data.tool) : tools.map(({ name, description }) => ({ name, description })) };
    } catch (error) { return failed(reply, error); }
  });
  app.post(`${cliUserMcpPathPrefix}call`, deps.routeOptions, async (request, reply) => {
    const { data } = callSchema.safeParse(request.body ?? {});
    const connect = await paneServer(request, reply, data);
    if (!connect || !data) return reply;
    try { return await connect((client) => client.callTool({ name: data.tool, arguments: data.arguments }, undefined, { timeout: requestTimeoutMs })); }
    catch (error) { return failed(reply, error); }
  });
}
