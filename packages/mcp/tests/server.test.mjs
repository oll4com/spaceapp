import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createSpaceAppServer, readConfig } from "../src/server.mjs";

async function connect(routes) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, ...init });
    const key = `${init.method} ${url.replace("https://spaceapp.test", "")}`;
    const [status, body] = routes[key] ?? [404, { error: { message: "no route" } }];
    return new Response(JSON.stringify(body), { status });
  };
  const server = createSpaceAppServer({ baseUrl: "https://spaceapp.test", token: "tok-secret", fetch });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1" });
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    return { ...result, value: result.isError ? result.content[0].text : JSON.parse(result.content[0].text) };
  };
  return { client, call, calls };
}

test("lists the five tools", async () => {
  const { client } = await connect({});
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ["space_list_panes", "space_list_rooms", "space_pane_status", "space_room_status", "space_send_prompt"]);
});

test("space_list_rooms reads every page with the bearer token", async () => {
  const room = (n) => ({ id: `room:${n}`, name: `R${n}`, description: null, paneCap: 8 });
  const { call, calls } = await connect({
    "GET /api/rooms?page=1&pageSize=100": [200, { data: [room(1)], pagination: { totalPages: 2 } }],
    "GET /api/rooms?page=2&pageSize=100": [200, { data: [room(2)], pagination: { totalPages: 2 } }]
  });
  const { value } = await call("space_list_rooms");
  assert.deepEqual(value, [{ id: "room:1", name: "R1", description: null }, { id: "room:2", name: "R2", description: null }]);
  assert.equal(calls[0].headers.authorization, "Bearer tok-secret");
});

test("space_list_panes keeps the status fields and escapes the room id", async () => {
  const { call } = await connect({
    "GET /api/panes?roomId=room%3Aa%2Fb": [200, { data: [{ id: "pane:1", title: "t", paneName: null, mode: "TERMINAL", terminalRuntimeId: "cli:claude", modelId: "m", status: "RUNNING", updatedAt: "x", taskMetadata: { big: 1 } }] }]
  });
  const { value } = await call("space_list_panes", { roomId: "room:a/b" });
  assert.deepEqual(value, [{ id: "pane:1", title: "t", mode: "TERMINAL", runtime: "cli:claude", modelId: "m", status: "RUNNING", updatedAt: "x" }]);
});

test("space_send_prompt posts the text and reports API refusals as tool errors", async () => {
  const { call, calls } = await connect({
    "POST /api/panes/pane%3A1/cli/prompt": [200, { ok: true }],
    "POST /api/panes/pane%3A2/cli/prompt": [409, { error: { code: "NOT_AN_AGENT_PANE", message: "Prompts go only to agent CLI or chat panes, never a shell." } }],
    "POST /api/panes/pane%3A3/cli/prompt": [403, { error: { code: "BROKER_SCOPE_DENIED", message: "This agent session may not call this route." } }]
  });
  assert.deepEqual((await call("space_send_prompt", { paneId: "pane:1", text: " hi " })).value, { ok: true });
  assert.equal(calls[0].body, JSON.stringify({ text: "hi" }));
  const refused = await call("space_send_prompt", { paneId: "pane:2", text: "ls" });
  assert.equal(refused.isError, true);
  assert.match(refused.value, /409: Prompts go only/);
  assert.doesNotMatch(refused.value, /tok-secret/);
  const scoped = await call("space_send_prompt", { paneId: "pane:3", text: "ls" });
  assert.equal(scoped.isError, true);
  assert.match(scoped.value, /token lacks the send_prompt scope/);
});

test("readConfig validates the environment", () => {
  assert.deepEqual(readConfig({ SPACEAPP_URL: "https://s.example:4911/x", SPACEAPP_TOKEN: " t " }), { baseUrl: "https://s.example:4911", token: "t" });
  assert.deepEqual(readConfig({ SPACEAPP_URL: "http://127.0.0.1:4911", SPACEAPP_TOKEN: "t" }).baseUrl, "http://127.0.0.1:4911");
  assert.throws(() => readConfig({ SPACEAPP_URL: "https://s.example" }), /SPACEAPP_TOKEN/);
  assert.throws(() => readConfig({ SPACEAPP_TOKEN: "t" }), /SPACEAPP_URL/);
  assert.throws(() => readConfig({ SPACEAPP_URL: "http://s.example", SPACEAPP_TOKEN: "t" }), /https/);
  assert.throws(() => readConfig({ SPACEAPP_URL: "file:///etc", SPACEAPP_TOKEN: "t" }), /https/);
});
