import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { InMemoryMcpAppGrantRepository, registerMcpAppGrants } from "../src/mcp-app-grants.js";

// Plan clipboard:coWUp-NOwDb6 step 5α: administrators grant an MCP app to a pane, room or custom agent; a pane reads only its own grants.
const panes: Record<string, { roomId: string; owner: string }> = {
  "pane:alpha01": { roomId: "room:one001", owner: "user:admin" },
  "pane:beta001": { roomId: "room:one001", owner: "user:admin" },
  "pane:gamma01": { roomId: "room:two002", owner: "user:admin" },
  "pane:other01": { roomId: "room:else01", owner: "user:other" }
};
let app: FastifyInstance;
let audits: string[];

beforeEach(async () => {
  audits = [];
  app = Fastify();
  app.decorateRequest("user", null);
  app.addHook("onRequest", async (request) => {
    const role = request.headers["x-test-role"] as string | undefined;
    (request as unknown as { user: unknown }).user = role ? { id: `user:${role.toLowerCase()}`, email: "proof@example.invalid", role } : null;
  });
  registerMcpAppGrants(app, {
    databaseUrl: null,
    repository: new InMemoryMcpAppGrantRepository((owner, agentId) => owner === "user:admin" && agentId === "cagent:writer01" ? ["pane:gamma01"] : []),
    store: {
      getPaneOwner: (paneId: string) => panes[paneId]?.owner ?? null,
      getPane: async (paneId: string) => ({ id: paneId, roomId: panes[paneId]!.roomId }),
      getRoom: async (roomId: string) => ({ id: roomId, ownerUserId: Object.values(panes).find((p) => p.roomId === roomId)?.owner ?? null })
    } as never,
    routeOptions: {},
    // The test bridge: the header names the pane, as the signed bridge token does.
    requireBridge: async (request, reply) => {
      const paneId = request.headers["x-test-pane"] as string | undefined;
      if (!paneId || !panes[paneId]) { await reply.code(401).send({ error: "no" }); return null; }
      return { claims: { paneId, roomId: panes[paneId].roomId } };
    },
    audit: async (_request, action) => { audits.push(action); }
  });
  await app.ready();
});
afterEach(async () => { await app.close(); });

const grant = (role: string, payload: unknown) => app.inject({ method: "POST", url: "/api/mcp-app-grants", headers: { "x-test-role": role }, payload: payload as object });
const paneGrants = async (paneId: string) => (await app.inject({ url: "/api/cli/mcp-app-grants", headers: { "x-test-pane": paneId } })).json().appIds;

describe("MCP app grants", () => {
  it("two panes: only the granted pane holds the app; a room grant and a custom agent grant reach their panes", async () => {
    expect((await grant("ADMIN", { appId: "demoapp", subjectKind: "PANE", subjectId: "pane:alpha01" })).statusCode).toBe(200);
    expect(await paneGrants("pane:alpha01")).toEqual(["demoapp"]);
    expect(await paneGrants("pane:beta001")).toEqual([]);
    await grant("ADMIN", { appId: "roomapp", subjectKind: "ROOM", subjectId: "room:one001" });
    await grant("ADMIN", { appId: "agentapp", subjectKind: "CUSTOM_AGENT", subjectId: "cagent:writer01" });
    expect(await paneGrants("pane:beta001")).toEqual(["roomapp"]);
    expect(await paneGrants("pane:gamma01")).toEqual(["agentapp"]);
    // Another account's pane sees none of this administrator's grants.
    expect(await paneGrants("pane:other01")).toEqual([]);
    const revoked = await app.inject({ method: "DELETE", url: "/api/mcp-app-grants?appId=demoapp&subjectKind=PANE&subjectId=pane:alpha01", headers: { "x-test-role": "ADMIN" } });
    expect(revoked.json()).toEqual({ ok: true, removed: true });
    expect(await paneGrants("pane:alpha01")).toEqual(["roomapp"]);
    expect(audits).toEqual(["mcp_app.grant", "mcp_app.grant", "mcp_app.grant", "mcp_app.revoke"]);
  });

  it("refuses USER accounts, malformed or mismatched subjects, another account's pane, and a pane without its bridge token", async () => {
    expect((await grant("USER", { appId: "demoapp", subjectKind: "PANE", subjectId: "pane:alpha01" })).statusCode).toBe(403);
    expect((await app.inject({ url: "/api/mcp-app-grants", headers: { "x-test-role": "USER" } })).statusCode).toBe(403);
    expect((await grant("ADMIN", { appId: "demoapp", subjectKind: "ROOM", subjectId: "pane:alpha01" })).statusCode).toBe(400);
    expect((await grant("ADMIN", { appId: "demoapp", subjectKind: "PANE", subjectId: "pane:other01" })).statusCode).toBe(404);
    expect((await app.inject({ url: "/api/cli/mcp-app-grants" })).statusCode).toBe(401);
    expect(audits).toEqual([]);
  });
});
