import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { hashGatewayApiKey } from "@space/gateway";
import { registerNousCloudRoutes } from "../src/nous-cloud-routes.js";
import { chatResponseOfMessages, messagesRequestOfChat } from "../src/nous-cloud-chat-claude.js";

// A 1.2.5 box's Chat Completions turn on Claude through the box entry (operator 29/11, plan clipboard:xYeM1YwxFLTd).
const BOX_KEY = "sk-sgw-boxkeyboxkeyboxkeyboxkeyboxkey01";
const CODEX_KEY = "sk-sgw-codexcodexcodexcodexcodexcodex01";
const keys = new Map([
  [hashGatewayApiKey(BOX_KEY), { name: "Nous Cloud f91d383f650fc052", isActive: true, expiresAt: null, allowedProviders: ["claude", "antigravity", "codex"] }],
  [hashGatewayApiKey(CODEX_KEY), { name: "Nous Cloud 0d4ab2689702d9f3", isActive: true, expiresAt: null, allowedProviders: ["codex"] }]
]);
const sse = (events: object[]) => events.map((event) => `event: ${(event as { type: string }).type}\ndata: ${JSON.stringify(event)}\n\n`).join("");
const CLAUDE_STREAM = sse([
  { type: "message_start", message: { id: "msg_1", model: "claude-opus-5-5", usage: { input_tokens: 10, cache_read_input_tokens: 90, cache_creation_input_tokens: 0, output_tokens: 1 } } },
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Looking" } },
  { type: "content_block_stop", index: 0 },
  { type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "toolu_1", name: "space_status", input: {} } },
  { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: "{\"room\":" } },
  { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: "\"a\"}" } },
  { type: "content_block_stop", index: 1 },
  { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 7 } },
  { type: "message_stop" }
]);

function setup(claude: () => Response) {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) });
    return url.endsWith("/messages") ? claude() : new Response("data: {\"codex\":1}\n\ndata: [DONE]\n\n", { status: 200, headers: { "content-type": "text/event-stream" } });
  }) as unknown as typeof fetch;
  const app = Fastify();
  registerNousCloudRoutes(app, { routeOptions: {}, fetchImpl, gateway: { url: "http://127.0.0.1:4920/", keyByHash: async (hash) => keys.get(hash) ?? null } });
  return { app, calls };
}
const turn = { model: "auto", stream: true, max_tokens: 16000, temperature: 1.5, tools: [{ type: "function", function: { name: "space_status", description: "d", parameters: { type: "object", properties: { room: { type: "string" } } } } }],
  messages: [{ role: "system", content: "You are Nous." }, { role: "user", content: "status?" },
    { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: "space_status", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "call_1", content: "ok" }, { role: "user", content: [{ type: "text", text: "and now?" }, { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }] }] };

describe("Nous Cloud box Chat Completions on Claude", () => {
  it("maps a Chat body to Messages: system, tool calls, tool results in the next user turn, images, tools, caching", () => {
    const body = messagesRequestOfChat(turn);
    expect(body).toMatchObject({ model: "auto", max_tokens: 16000, temperature: 1, stream: true, system: [{ type: "text", text: "You are Nous.", cache_control: { type: "ephemeral" } }],
      tools: [{ name: "space_status", description: "d", input_schema: turn.tools[0]!.function.parameters }] });
    expect(body.messages).toEqual([
      { role: "user", content: [{ type: "text", text: "status?" }] },
      { role: "assistant", content: [{ type: "tool_use", id: "call_1", name: "space_status", input: {} }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "call_1", content: "ok" }, { type: "text", text: "and now?" },
        { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" }, cache_control: { type: "ephemeral" } }] }
    ]);
  });

  it("answers a streamed box turn from Claude in Chat Completions chunks (text, tool call, finish, usage)", async () => {
    const { app, calls } = setup(() => new Response(CLAUDE_STREAM, { status: 200, headers: { "content-type": "text/event-stream" } }));
    const answer = await app.inject({ method: "POST", url: "/api/nous-cloud/gateway/v1/chat/completions", payload: turn, headers: { authorization: `Bearer ${BOX_KEY}` } });
    expect(answer.statusCode).toBe(200);
    expect(answer.headers["content-type"]).toBe("text/event-stream");
    expect(calls.map((call) => call.url)).toEqual(["http://127.0.0.1:4920/pools/space/v1/messages"]);
    const chunks = answer.body.split("\n\n").filter(Boolean).map((line) => line.slice(6));
    expect(chunks.at(-1)).toBe("[DONE]");
    const parsed = chunks.slice(0, -1).map((data) => JSON.parse(data));
    expect(parsed.map((chunk) => chunk.choices[0]?.delta ?? null)).toEqual([
      { role: "assistant", content: "" }, { content: "Looking" },
      { tool_calls: [{ index: 0, id: "toolu_1", type: "function", function: { name: "space_status", arguments: "" } }] },
      { tool_calls: [{ index: 0, function: { arguments: "{\"room\":" } }] }, { tool_calls: [{ index: 0, function: { arguments: "\"a\"}" } }] }, {}, null
    ]);
    expect(parsed.at(-2).choices[0].finish_reason).toBe("tool_calls");
    expect(parsed.at(-1).usage).toEqual({ prompt_tokens: 100, completion_tokens: 7, total_tokens: 107, prompt_tokens_details: { cached_tokens: 90 } });
    expect(parsed[0].model).toBe("claude-opus-5-5");
  });

  it("falls back to the key's Chat auto when Claude refuses, and never asks Claude for a key without claude", async () => {
    const refused = setup(() => new Response("{\"error\":{}}", { status: 429 }));
    const answer = await refused.app.inject({ method: "POST", url: "/api/nous-cloud/gateway/v1/chat/completions", payload: turn, headers: { authorization: `Bearer ${BOX_KEY}` } });
    expect(answer.body).toContain("codex");
    expect(refused.calls.map((call) => call.url.split("/v1/")[1])).toEqual(["messages", "chat/completions"]);
    expect(refused.calls[1]!.body).toEqual(turn);
    // Claude's API key QUOTA_EXCEEDED, every Claude route spent, or the Gateway's Messages call failing: the box still gets Codex, never a 5xx.
    for (const claude of [() => new Response("{\"error\":{\"code\":\"space_routes_exhausted\"}}", { status: 503 }), () => new Response("", { status: 500 }), () => { throw new Error("reset"); }]) {
      const failed = setup(claude);
      const reply = await failed.app.inject({ method: "POST", url: "/api/nous-cloud/gateway/v1/chat/completions", payload: turn, headers: { authorization: `Bearer ${BOX_KEY}` } });
      expect(reply.statusCode).toBe(200);
      expect(reply.body).toContain("codex");
      expect(failed.calls.map((call) => call.url.split("/v1/")[1])).toEqual(["messages", "chat/completions"]);
    }
    const codexOnly = setup(() => { throw new Error("no Claude for this key"); });
    await codexOnly.app.inject({ method: "POST", url: "/api/nous-cloud/gateway/v1/chat/completions", payload: turn, headers: { authorization: `Bearer ${CODEX_KEY}` } });
    await codexOnly.app.inject({ method: "POST", url: "/api/nous-cloud/gateway/v1/chat/completions", payload: { ...turn, model: "codex:gpt-6-astra" }, headers: { authorization: `Bearer ${BOX_KEY}` } });
    expect(codexOnly.calls.map((call) => call.url.split("/v1/")[1])).toEqual(["chat/completions", "chat/completions"]);
  });

  it("maps a non-streamed Messages answer to a Chat completion", () => {
    expect(chatResponseOfMessages({ id: "msg_2", model: "claude-opus-5-5", stop_reason: "end_turn", usage: { input_tokens: 5, output_tokens: 2 },
      content: [{ type: "thinking", thinking: "x" }, { type: "text", text: "Hi" }] })).toMatchObject({ object: "chat.completion", model: "claude-opus-5-5",
      choices: [{ index: 0, message: { role: "assistant", content: "Hi" }, finish_reason: "stop" }], usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 } });
  });
});
