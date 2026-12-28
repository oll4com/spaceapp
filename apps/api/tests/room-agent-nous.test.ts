import Fastify from "fastify";
import { expect, it, vi } from "vitest";
import { registerNousMcpRoute, signNousToken } from "../src/nous/mcp.js";
import type { NousRunner } from "../src/nous/service.js";
import { createRoomAgentNous } from "../src/room-agent-nous.js";
import { roomAgentToolDefinitions } from "../src/room-agent-tools.js";

// Operator 23/12: the Room Agent's autopilot decides with exactly Nous's models, reading the room and nothing else.
const secret = "test-secret-with-enough-length";

it("decides through Nous's runner with one read-only tool, over Nous's MCP address, only while the turn runs", async () => {
  const app = Fastify();
  let list!: () => Promise<number>;
  const runner = vi.fn<NousRunner>(async (input) => {
    const headers = { authorization: `Bearer ${signNousToken(secret, { owner: input.owner, turnId: input.turnId, expiresAt: Date.now() + 60_000, deferred: true })}` };
    const rpc = (method: string, params?: unknown) => app.inject({ method: "POST", url: "/api/cli/nous/mcp", headers, payload: { jsonrpc: "2.0", id: 1, method, params } });
    list = async () => (await rpc("tools/list")).statusCode;
    const call = async (name: string) => (await rpc("tools/call", { name, arguments: {} })).json().result.content[0].text;
    expect((await rpc("tools/list")).json().result.tools.map((tool: { name: string }) => tool.name)).toEqual(["space_room_status"]);
    expect(await call("space_room_status")).toBe("Bob waits.");
    expect(await call("space_send_to_pane")).toBe("There is no tool named space_send_to_pane.");
    expect(nous.running("user:other", input.turnId)).toBeNull();
    return { text: "{\"action\":\"ESCALATE\"}", isError: false };
  });
  const nous = createRoomAgentNous(runner, async () => null);
  registerNousMcpRoute(app, { secret, service: { turnRunning: () => false }, tools: [], routeOptions: {}, roomAgent: nous } as never);
  expect(await (await nous.forRoom("user:operator"))!.decide("s", "p", roomAgentToolDefinitions, async () => "Bob waits.")).toContain("ESCALATE");
  expect(runner.mock.calls[0]![0].reason).toBe("DECISION");
  expect(await list()).toBe(403);
  await app.close();
});

it("fails plainly when Nous's models refuse, and is absent where Nous runs no models or the room has no owner", async () => {
  const refused = createRoomAgentNous(async () => ({ text: "No Space route has room.", isError: true }), async () => null);
  await expect((await refused.forRoom("user:operator"))!.decide("s", "p", roomAgentToolDefinitions, async () => "room")).rejects.toThrow("No Space route has room.");
  expect(await refused.forRoom(null)).toBeNull();
  expect(await createRoomAgentNous(vi.fn(), async () => "Nous runs only on the stable instance.").forRoom("user:operator")).toBeNull();
});
