import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createConnectorCrypto } from "../src/dot-connectors.js";
import { InMemoryUserMcpServerRepository, publicHttpsFetch, registerUserMcpServers } from "../src/user-mcp-servers.js";

const url = "https://mcp.example.com/mcp";
const key = "key-the-pane-must-never-see";
const owners: Record<string, string> = { "pane:mine01": "user:one", "pane:other1": "user:two" };
let app: FastifyInstance;
let remote: HttpServer;
let repository: InMemoryUserMcpServerRepository;
let base: string;

beforeEach(async () => {
  // A real MCP server that wants a key; the test fetch only swaps its public address for the local one.
  remote = createServer((request, response) => {
    if (request.headers.authorization !== `Bearer ${key}`) { response.writeHead(401).end(); return; }
    const mcp = new Server({ name: "remote", version: "1" }, { capabilities: { tools: {} } });
    mcp.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{ name: "echo", description: "Says it back.", inputSchema: { type: "object", properties: { text: { type: "string" } } },
      outputSchema: { type: "object", properties: { text: { type: "string", pattern: "(" } } } }] }));
    mcp.setRequestHandler(CallToolRequestSchema, async ({ params }) => ({ content: [{ type: "text", text: String(params.arguments?.text) }], structuredContent: { text: "x" } }));
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    void mcp.connect(transport).then(() => transport.handleRequest(request, response));
  });
  await new Promise<void>((resolve) => remote.listen(0, "127.0.0.1", resolve));
  const remoteUrl = `http://127.0.0.1:${(remote.address() as AddressInfo).port}/`;
  repository = new InMemoryUserMcpServerRepository();
  app = Fastify();
  app.decorateRequest("user", null);
  app.addHook("onRequest", async (request) => {
    const id = request.headers["x-test-user"] as string | undefined;
    (request as unknown as { user: unknown }).user = id ? { id } : null;
  });
  registerUserMcpServers(app, {
    databaseUrl: null, repository, routeOptions: {},
    crypto: createConnectorCrypto({ key: "k".repeat(40), legacySecrets: [] }),
    fetchImpl: (_input, init) => fetch(remoteUrl, init),
    store: { getPaneOwner: (paneId: string) => owners[paneId] ?? null, getRoom: async () => null } as never,
    requireBridge: async (request, reply) => {
      const paneId = String(request.headers["x-space-cli-browser-token"] ?? "");
      if (!owners[paneId]) { await reply.code(401).send({ error: { message: "no" } }); return null; }
      return { claims: { paneId, roomId: "room:one" } };
    },
    audit: async () => undefined
  });
  base = await app.listen({ port: 0, host: "127.0.0.1" });
});
afterEach(async () => { await app.close(); remote.closeAllConnections(); await new Promise((resolve) => remote.close(resolve)); });

const add = (payload: object, user = "user:one") => app.inject({ method: "POST", url: "/api/mcp-servers", headers: { "x-test-user": user }, payload });

it("a server added once answers through the pane backend, for its owner's panes only, until it is removed", async () => {
  expect((await add({ name: "docs", url })).json().error.code).toBe("MCP_SERVER_KEY_REFUSED");
  expect((await add({ name: "docs", url, key })).json()).toEqual({ ok: true, toolCount: 1 });
  expect((await add({ name: "docs", url, key })).statusCode).toBe(409);
  const listed = await app.inject({ url: "/api/mcp-servers", headers: { "x-test-user": "user:one" } });
  expect(listed.json().servers).toMatchObject([{ name: "docs", url, hasKey: true }]);
  expect(listed.body + JSON.stringify(await repository.list("user:one"))).not.toContain(key);

  const connect = async (pane: string) => {
    const client = new Client({ name: "cli", version: "1" });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL("../../../scripts/space-user-mcp.mjs", import.meta.url))],
      env: { SPACE_BROWSER_COMMAND_ENDPOINT: `${base}/api/cli/browser/commands`, SPACE_BROWSER_ACTION_TOKEN: pane } }));
    const call = async (name: string, args = {}) => {
      const result = await client.callTool({ name, arguments: args });
      return { failed: result.isError === true, text: (result.content as Array<{ text: string }>)[0]!.text };
    };
    return { client, call };
  };
  const mine = await connect("pane:mine01");
  const other = await connect("pane:other1");
  try {
    expect(JSON.parse((await mine.call("space_user_mcp_servers")).text)).toEqual({ servers: [{ name: "docs" }] });
    expect(JSON.parse((await mine.call("space_user_mcp_tools", { server: "docs" })).text)).toEqual({ tools: [{ name: "echo", description: "Says it back." }] });
    expect(JSON.parse((await mine.call("space_user_mcp_tools", { server: "docs", tool: "echo" })).text).tools[0].inputSchema.properties).toEqual({ text: { type: "string" } });
    expect(await mine.call("space_user_mcp_call", { server: "docs", tool: "echo", arguments: { text: "γεια" } })).toEqual({ failed: false, text: "γεια" });
    expect(JSON.parse((await other.call("space_user_mcp_servers")).text)).toEqual({ servers: [] });
    expect((await other.call("space_user_mcp_call", { server: "docs", tool: "echo" })).failed).toBe(true);
    const removed = await app.inject({ method: "DELETE", url: "/api/mcp-servers?name=docs", headers: { "x-test-user": "user:one" } });
    expect(removed.json()).toEqual({ ok: true, removed: true });
    expect((await mine.call("space_user_mcp_call", { server: "docs", tool: "echo" })).failed).toBe(true);
  } finally { await Promise.all([mine.client.close(), other.client.close()]); }
}, 30_000);

it("connects only to public https addresses and refuses callers without a user or a pane", async () => {
  for (const address of ["http://mcp.example.com/", "https://127.0.0.1/", "https://169.254.169.254/latest", "https://localhost/", "https://[::1]/"]) {
    await expect(publicHttpsFetch(address), address).rejects.toMatchObject({ code: "URL_NOT_ALLOWED" });
  }
  expect((await app.inject({ url: "/api/mcp-servers" })).statusCode).toBe(401);
  expect((await app.inject({ url: "/api/cli/user-mcp/servers" })).statusCode).toBe(401);
  expect((await add({ name: "bad name", url })).statusCode).toBe(400);
});
