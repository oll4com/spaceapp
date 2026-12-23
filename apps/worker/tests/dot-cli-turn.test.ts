import { describe, expect, it, vi } from "vitest";
import { dotCliRoute, dummyTurnInputSchema, type NousTurnResult } from "@space/contracts";
import { InMemorySpaceStore } from "@space/runtime";
import { cliModelUsage } from "../src/cli-turn-usage.js";
import { dotConversationPrompt, handleDotMcp, runDotCliTurn } from "../src/dot-cli-turn.js";
import type { DotToolCallContext } from "../src/dot-tool-gateway.js";
import type { NousTurnInput } from "../src/nous-turn.js";

const done: NousTurnResult = { text: "Done.", isError: false, turns: 2, costUsd: null, tokens: null };
const mcpUrl = "http://127.0.0.1:4910/api/cli/nous/mcp";

function setup(callDelayMs = 0) {
  const store = new InMemorySpaceStore();
  const room = store.createRoom({ name: "Dot on Claude", initialPaneCount: 1 });
  const pane = store.listPanes(room.id)[0]!;
  const session = store.createSpaceAgentSession({ paneId: pane.id, roomId: room.id, title: "Dot", selectedProviderId: "cli:claude", selectedProviderName: "Claude",
    selectedModelId: "sonnet", selectedModelName: "Sonnet", selectedModelConfigId: null, selectedReasoningKey: null, selectedToolIds: [] });
  const say = (role: "user" | "assistant", content: string, status?: "RUNNING") => store.createSpaceAgentMessage({ sessionId: session.sessionId, role, content, ...(status ? { status } : {}) });
  say("user", "Save a plan"); say("assistant", "Waiting for your approval.");
  const current = say("user", "Approved: save a plan");
  say("assistant", "", "RUNNING");
  const turnInput = dummyTurnInputSchema.parse({ roomId: room.id, paneId: pane.id, prompt: "Approved: save a plan", providerId: "cli:claude", modelId: "sonnet",
    agentSessionId: session.sessionId, agentUserMessageId: current.messageId, agentAssistantMessageId: "agent_msg:a", operatorUserId: "user:owner",
    dotId: `dot:${"c".repeat(32)}`, toolGateway: "space-dot-tools-v1", developerContext: "You are Orbit.", traceId: "trace:dot" });
  const repository = { startToolInvocation: vi.fn(async () => ({ created: true, running: true, invocation: { invocationId: "dot_tool:1" } })), finishToolInvocation: vi.fn(async () => null) };
  const fetchImpl = vi.fn(async (url: string) => {
    if (url.endsWith("/catalog")) return Response.json({ tool: { id: "nous.space_plans", source: "NOUS", risk: "READ", availability: "AVAILABLE", statusReason: null } });
    await new Promise((resolve) => { setTimeout(resolve, callDelayMs); });
    return Response.json({ status: "COMPLETED", statusReason: null, result: { plans: 1 } });
  });
  const context: DotToolCallContext = { turnInput, store, repository: repository as never, fetchImpl: fetchImpl as unknown as typeof fetch,
    config: { internalApiBaseUrl: "http://api.test", internalApiToken: "internal-token" } };
  return { context, repository, store, session };
}
const rpc = (method: string, params?: unknown) => ({ jsonrpc: "2.0", id: 1, method, params });
const call = rpc("tools/call", { name: "space_call_tool", arguments: { toolId: "nous.space_plans", arguments: {} }, _meta: { "claudecode/toolUseId": "toolu_1" } });

describe("a Dot's turn on Claude Code", () => {
  it("serves the three Space functions to the turn's own token, only while the turn runs", async () => {
    const { context, repository } = setup();
    let input!: NousTurnInput;
    await expect(runDotCliTurn(context, { mcpUrl, timeoutMs: 1_000 }, new AbortController().signal, async (turn) => {
      input = turn;
      const listed = await handleDotMcp({ token: turn.mcpToken, message: rpc("tools/list") });
      expect((listed.body as { result: { tools: { name: string }[] } }).result.tools.map((tool) => tool.name)).toEqual(["space_search_tools", "space_describe_tool", "space_call_tool"]);
      expect(await handleDotMcp({ token: turn.mcpToken, message: { jsonrpc: "2.0", method: "notifications/initialized" } })).toEqual({ status: 202 });
      const ran = await handleDotMcp({ token: turn.mcpToken, message: call });
      expect(ran.body).toMatchObject({ id: 1, result: { isError: false } });
      expect(JSON.stringify(ran.body)).toContain("COMPLETED");
      expect((await handleDotMcp({ token: `dot.${"x".repeat(43)}`, message: call })).status).toBe(403);
      return done;
    })).resolves.toEqual(done);
    expect(input).toMatchObject({ shell: false, mcpUrl, model: "sonnet", caller: "agent-chat" });
    expect(input.mcpToken).toMatch(/^dot\.[A-Za-z0-9_-]{43}$/);
    expect(input.system).toMatch(/^You are Orbit\.[\s\S]*mcp__space_nous__/);
    expect(input.system).not.toContain("space_dispatcher");
    expect(repository.startToolInvocation).toHaveBeenCalledWith(expect.objectContaining({ callId: "toolu_1", toolId: "nous.space_plans" }));
    expect((await handleDotMcp({ token: input.mcpToken, message: call })).status).toBe(403);
  });

  it.each([
    ["cli:gemini", "gemini-4-hydrogen-low", "xhigh", { provider: "gemini", model: "gemini-4-hydrogen-low", effort: "high" }],
    ["opencode", "space-gateway-claude/claude-opus-5-5", "none", { provider: "opencode", model: "claude-opus-5-5", effort: "low" }],
    ["opencode", "space-gateway-bedrock/claude-opus-5-5", "max", { provider: "opencode", model: "claude-opus-5-5", pool: "bedrock", effort: "max" }],
    ["opencode", "space-gateway-nvidia/z-ai/glm-5.3-flash", "low", { provider: "opencode", model: "nvidia:z-ai/glm-5.3-flash" }]
  ])("runs %s %s with the same tools", async (providerId, modelId, reasoningEffort, expected) => {
    const { context } = setup();
    Object.assign(context.turnInput, { providerId, modelId, reasoningEffort });
    let input!: NousTurnInput;
    await runDotCliTurn(context, { mcpUrl, timeoutMs: 1_000 }, new AbortController().signal, async (turn) => { input = turn; return done; });
    expect(input).toMatchObject({ ...expected, claudeProfile: null, shell: false });
    expect(input.system).not.toContain("mcp__space_nous__");
    expect(input.system).toContain("only tools");
  });

  it("has no isolated run for a model outside those endpoints", () => {
    for (const model of ["openrouter/x", "opencode/big-pickle", "auto", null]) expect(dotCliRoute("opencode", model)).toBeNull();
    expect([dotCliRoute("codex", "gpt-6"), dotCliRoute(null, null), dotCliRoute("cli:gemini", "auto")]).toEqual([null, null, null]);
  });

  it("ends the token when the turn fails, and reports an error result as a failure", async () => {
    const { context } = setup();
    let token = "";
    await expect(runDotCliTurn(context, { mcpUrl, timeoutMs: 1_000 }, new AbortController().signal, async (turn) => { token = turn.mcpToken; return { ...done, isError: true, text: "Stopped." }; }))
      .rejects.toThrow("Stopped.");
    expect((await handleDotMcp({ token, message: rpc("ping") })).status).toBe(403);
  });

  it("answers a slow call before Claude Code's own timeout, without calling it done", async () => {
    const { context } = setup(200);
    await runDotCliTurn(context, { mcpUrl, timeoutMs: 1_000 }, new AbortController().signal, async (turn) => {
      const slow = await handleDotMcp({ token: turn.mcpToken, message: call }, 20);
      expect(slow.body).toMatchObject({ result: { isError: true, content: [{ text: expect.stringContaining("Do not repeat the call") }] } });
      return done;
    });
  });

  it("gives the turn the conversation so far, newest messages first to stay", async () => {
    const { store, session, context } = setup();
    const { agentUserMessageId } = context.turnInput;
    const prompt = await dotConversationPrompt(store, session.sessionId, agentUserMessageId, "Approved: save a plan");
    expect(prompt).toMatch(/"Save a plan"[\s\S]*"Waiting for your approval\."[\s\S]*new message:\nApproved: save a plan$/);
    const long = [1, 2, 3].map((n) => ({ messageId: `m${n}`, role: "user", status: "COMPLETED", content: `${n}`.repeat(70_000) }));
    const cut = await dotConversationPrompt({ listSpaceAgentMessages: () => [...long, { messageId: "now", role: "user", status: "COMPLETED", content: "Hi" }] as never }, "s", "now", "Hi");
    expect(cut).toContain("1 older messages left out");
    expect(cut).not.toContain("111");
    expect(cut.length).toBeLessThan(150_000);
    expect(await dotConversationPrompt(store, session.sessionId, "agent_msg:unknown", "Hi")).toBe("Hi");
  });

  it("measures the turn's tokens over its models, or not at all", () => {
    const row = { inputTokens: 10, outputTokens: 5, cacheReadInputTokens: 100, cacheCreationInputTokens: 20 };
    expect(cliModelUsage({ sonnet: row, haiku: row }, "claude")).toMatchObject({ model: null, totals: { inputTokens: 260, cachedInputTokens: 200, outputTokens: 10, totalTokens: 270 } });
    expect(cliModelUsage({ sonnet: { inputTokens: 1 } }, "claude")).toBeNull();
    // Gemini counts cache reads inside its input and thinking outside its output; OpenCode reports no cache writes.
    expect(cliModelUsage({ g: { inputTokens: 100, outputTokens: 5, cacheReadInputTokens: 60, reasoningTokens: 7 } }, "gemini")).toMatchObject({ totals: { inputTokens: 100, cachedInputTokens: 60, outputTokens: 12 } });
    expect(cliModelUsage({ o: { inputTokens: 40, outputTokens: 5, cacheReadInputTokens: 60 } }, "opencode")).toMatchObject({ totals: { inputTokens: 100, cachedInputTokens: 60, outputTokens: 5 } });
    expect(cliModelUsage(null, "claude")).toBeNull();
  });
});
