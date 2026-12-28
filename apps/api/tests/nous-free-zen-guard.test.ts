import { describe, expect, it, vi } from "vitest";
import type { Pane, Room } from "@space/contracts";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";
import { freeZenPane, openCodeLimitStranded } from "../src/nous/free-zen-guard.js";
import { GLM_HELPER_MODEL } from "../src/nous/glm-helper.js";
import { isFreeZenModel } from "../src/opencode-free-model.js";
import { findCliRuntimeDescriptor } from "../src/cli-runtime-descriptors.js";

/** Operator 3/12 14:58 BKK (nous_msg:711db3e3): «never use big pickle»: Bruno/Bob, Cody, Dana, Emma ran goal pieces on opencode/big-pickle until "Free usage limit reached". */

const owner = "user:operator";
const ctx = { owner, turnId: "nous_turn:t1", callId: "toolu_1", traceId: "trace:1" };
const bruno = { id: "room:bruno001", name: "Bruno", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null } as unknown as Room;
const pane = (id: string, paneName: string, runtime: string, modelId: string | null) =>
  ({ id, roomId: bruno.id, paneName, title: paneName, mode: "TERMINAL", terminalRuntimeId: runtime, modelId, isClosed: false, createdAt: new Date(Date.now() - 3_600_000).toISOString() } as unknown as Pane);
const bob = pane("pane:bob00001", "Bob", "cli:opencode", "opencode/big-pickle");
const finn = pane("pane:finn0001", "Finn", "cli:opencode", "space-gateway-claude/claude-opus-5-5");
const andy = pane("pane:andy0001", "Andy", "cli:claude", "claude-opus-5-5");

function tools(panes: Pane[], overrides: Partial<NousToolDeps> = {}) {
  const roomTool = vi.fn(async (name: string) => ({ ok: true, display: `ran ${name}`, result: `ran ${name}` }));
  const deps: NousToolDeps = {
    world: async () => "world", rooms: async () => [bruno], listPanes: async () => panes,
    inspectPane: async () => ({ text: "", state: "IDLE", sessionId: "session:1", tasks: [] } as never),
    roomTool,
    plans: { list: async () => [], get: async () => null, update: vi.fn() as never },
    tasks: { list: async () => [], add: vi.fn() as never, update: vi.fn() as never, rebind: vi.fn() as never },
    clipboard: { list: async () => [], save: vi.fn() as never, complete: vi.fn() as never, remove: vi.fn(async () => {}) },
    memory: null, notifications: { list: async () => [], resolve: async () => true }, releaseTrain: vi.fn(async () => ""), setNote: vi.fn(async () => {}),
    ask: vi.fn() as never, withdraw: vi.fn(async () => false), allowances: async () => ({ promote: false, warm: false }), answerPrompt: vi.fn(async () => ({})),
    paneNotices: {} as never, quotaWaits: async () => [],
    ...overrides
  };
  return { tools: createNousTools(deps), roomTool };
}

describe("free Zen models (never big-pickle)", () => {
  it("knows the free Zen models, and the OpenCode descriptor gives no pane big-pickle", () => {
    for (const id of ["big-pickle", "opencode/big-pickle", "opencode/deepseek-v4-flash-free", "minimax-m3-free"]) expect(isFreeZenModel(id)).toBe(true);
    for (const id of ["space-gateway-claude/claude-opus-5-5", "space-gateway-free/x-free", "opencode/claude-opus-5-5", "claude-opus-5-5", null, ""]) expect(isFreeZenModel(id)).toBe(false);
    expect(freeZenPane(bob)).toBe(true);
    expect(freeZenPane({ terminalRuntimeId: "cli:opencode", modelId: null })).toBe(true);
    expect(freeZenPane(finn)).toBe(false);
    expect(freeZenPane(andy)).toBe(false);
    expect(findCliRuntimeDescriptor("cli:opencode")?.defaultModelId).toBeNull();
  });

  it("opens no OpenCode pane (space_open_panes and Space Control panes.open), and Claude Code or Antigravity panes as before", async () => {
    const f = tools([]);
    expect(await f.tools.execute("space_open_panes", { room: "Bruno", panes: [{ type: "opencode", count: 4 }] }, ctx))
      .toMatchObject({ ok: false, refused: true, result: expect.stringMatching(/OpenCode.*big-pickle.*type claude.*type gemini.*Nothing was opened/) });
    // A mixed batch is not atomic: the OpenCode type stays refused, the Claude Code type still opens.
    const mixed = await f.tools.execute("space_open_panes", { room: "Bruno", panes: [{ type: "opencode", count: 4 }, { type: "claude", count: 1 }] }, ctx);
    expect(mixed).toMatchObject({ ok: false, display: "Pane batch partly completed", result: expect.stringMatching(/opencode ×4: not completed .*big-pickle[\s\S]*claude ×1: succeeded/) });
    expect(f.roomTool).toHaveBeenCalledExactlyOnceWith("open_panes", { panes: [{ type: "claude", count: 1 }] }, expect.anything());
    f.roomTool.mockClear();
    expect(await f.tools.execute("space_execute", { room: "Bruno", actions: [{ kind: "resource", operation: "panes.open", input: { counts: { opencode: 1 } } }] }, ctx))
      .toMatchObject({ refused: true, result: expect.stringContaining("A new OpenCode pane starts") });
    expect(f.roomTool).not.toHaveBeenCalled();
    // Operator 11/12 (reasoning on Auto): a Claude Code pane opened carries the note to choose its model and effort; a Gemini-only open does not.
    expect(await f.tools.execute("space_open_panes", { room: "Bruno", panes: [{ type: "claude", count: 1 }, { type: "gemini", count: 1 }] }, ctx))
      .toMatchObject({ ok: true, result: expect.stringContaining("you choose it): a new Claude Code pane starts on Opus at high effort") });
    expect((await f.tools.execute("space_open_panes", { room: "Bruno", panes: [{ type: "gemini", count: 1 }] }, ctx)).result).not.toContain("space_set_pane_model {modelId, reasoningEffort}");
  });

  it("hands no work to an OpenCode pane on a free Zen model; the rest of the send goes, and its save request still goes", async () => {
    const f = tools([bob, finn, andy]);
    const goal = "Work on the operator's ACTIVE Nous goal nous_goal:401b115b: «improve SpaceApp»";
    expect(await f.tools.execute("space_send_to_pane", { room: "Bruno", panes: ["Bob"], text: goal }, ctx))
      .toMatchObject({ ok: false, refused: true, result: expect.stringContaining("Not sent to Bob (OpenCode on opencode/big-pickle)") });
    expect(await f.tools.execute("space_execute", { room: "Bruno", actions: [{ kind: "pane", operation: "prompt", target: { paneIds: [bob.id] }, text: goal }] }, ctx))
      .toMatchObject({ refused: true, result: expect.stringContaining("free Zen") });
    expect(f.roomTool).not.toHaveBeenCalled();
    const mixed = await f.tools.execute("space_send_to_pane", { room: "Bruno", panes: ["Bob", "Finn", "Andy"], text: goal }, ctx);
    expect(mixed.result).toContain("Not sent to Bob");
    expect(JSON.stringify(f.roomTool.mock.calls)).not.toContain(bob.id);
    expect(JSON.stringify(f.roomTool.mock.calls)).toContain(finn.id);
  });

  it("counts an OpenCode pane stopped on its provider limit as stranded: close with moved saves its newest report and closes it", async () => {
    const failed = { status: "BLOCKED", source: "AUTO", at: "2026-12-03T07:40:00.000Z", summary: "Run failed 30 min ago: Free usage limit reached; switch its model or restart it." };
    expect(openCodeLimitStranded(bob, null, failed)).toBe(true);
    expect(openCodeLimitStranded(bob, { usageLimited: true }, null)).toBe(true);
    expect(openCodeLimitStranded(bob, null, { summary: "Run failed 30 min ago: tool call failed; restart it." })).toBe(false);
    expect(openCodeLimitStranded(andy, null, failed)).toBe(false);
    // 18/12 Hugo (Ops): Space's Gateway no_accounts block on an idle pane is stranded too, so moved closes it.
    expect(openCodeLimitStranded(bob, null, { summary: "Space Gateway no_accounts for space-gateway-bedrock/claude-opus-4-6. This pane cannot take work on that model until the route recovers. Use another available pane." })).toBe(true);
    const save = vi.fn(async () => ({ id: "memory:1" }));
    const closeouts = { saveRequested: vi.fn(async () => {}), closed: vi.fn(async () => {}),
      roomCloseouts: async () => [{ pane: bob, state: "waiting", since: failed.at, idleMinutes: 20, save: "save not asked", closable: false, skip: "busy" }] };
    const f = tools([bob], { closeouts: closeouts as never, memory: { recall: async () => [], save } as never,
      paneLastReport: async () => failed as never, paneLastWorkReport: async () => ({ status: "PROGRESS", at: failed.at, summary: "Goal piece half done" }) as never });
    // Without moved the busy hold stays; with it the pane closes on its saved newest report.
    expect(await f.tools.execute("space_close_pane", { room: "Bruno", panes: ["Bob"] }, ctx)).toMatchObject({ refused: true });
    expect(await f.tools.execute("space_close_pane", { room: "Bruno", panes: ["Bob"], moved: "Andy (pane:andy0001) on Claude Opus 5.5" }, ctx)).toMatchObject({ ok: true });
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ body: expect.stringContaining("Goal piece half done") }), expect.any(String));
    expect(f.roomTool).toHaveBeenCalledWith("close_pane", { panes: [bob.id] }, expect.anything());
  });

  it("18/12 Hugo: an idle pane blocked on Gateway no_accounts, its finish time unknown, closes with moved", async () => {
    const blocked = { status: "BLOCKED", source: "AUTO", at: "2026-12-17T16:40:42.290Z", summary: "Space Gateway no_accounts for space-gateway-bedrock/claude-opus-4-6. This pane cannot take work on that model until the route recovers. Use another available pane." };
    const save = vi.fn(async () => ({ id: "memory:1" }));
    const closeouts = { saveRequested: vi.fn(async () => {}), closed: vi.fn(async () => {}),
      roomCloseouts: async () => [{ pane: bob, state: "idle", since: null, idleMinutes: 600, save: "save not asked", closable: false, skip: "unknown" }] };
    const f = tools([bob], { closeouts: closeouts as never, memory: { recall: async () => [], save } as never, paneLastReport: async () => blocked as never, paneLastWorkReport: async () => blocked as never });
    expect(await f.tools.execute("space_close_pane", { room: "Bruno", panes: ["Bob"] }, ctx)).toMatchObject({ refused: true });
    expect(await f.tools.execute("space_close_pane", { room: "Bruno", panes: ["Bob"], moved: "Andy (pane:andy0001)" }, ctx)).toMatchObject({ ok: true });
    expect(f.roomTool).toHaveBeenCalledWith("close_pane", { panes: [bob.id] }, expect.anything());
  });

  // Operator 7/12 (nous_msg:09ea03ad): while the Z.ai $300 grant serves, an OpenCode pane opens on GLM for non-code work, never code.
  it("opens an OpenCode pane on the GLM helper model while the Z.ai grant serves, and sends it no code work", async () => {
    const zai = { key: "gateway-zai", name: "Z.AI", provider: null, accounts: 1, nowLeft: null, atReset: null, pace: null, points: null, api: { balance: null, percent: null, exhausted: false, pool: "x" } };
    const f = tools([pane("pane:gus00001", "Gus", "cli:opencode", null)], { providerRooms: async () => [zai] as never });
    f.roomTool.mockImplementation(async (name: string) => ({ ok: true, display: name, result: name === "open_panes" ? "Opened 1 pane: Gus (pane:gus00001). They connect in a few seconds." : `ran ${name}` }));
    const opened = await f.tools.execute("space_open_panes", { room: "Bruno", panes: [{ type: "opencode", count: 1 }] }, ctx);
    expect(opened).toMatchObject({ ok: true, result: expect.stringContaining(`GLM helper model ${GLM_HELPER_MODEL}`) });
    expect(f.roomTool).toHaveBeenCalledWith("set_pane_model", expect.objectContaining({ pane: "pane:gus00001", modelId: GLM_HELPER_MODEL }), expect.anything());
    // A spent grant opens none, as before.
    const spent = tools([], { providerRooms: async () => [{ ...zai, api: { ...zai.api, exhausted: true } }] as never });
    expect(await spent.tools.execute("space_open_panes", { room: "Bruno", panes: [{ type: "opencode", count: 1 }] }, ctx)).toMatchObject({ refused: true });
    const gus = pane("pane:gus00001", "Gus", "cli:opencode", GLM_HELPER_MODEL);
    const g = tools([gus]);
    expect(await g.tools.execute("space_send_to_pane", { room: "Bruno", panes: ["Gus"], text: "Fix the login bug in apps/web and open a worktree" }, ctx))
      .toMatchObject({ refused: true, result: expect.stringContaining("non-code work only") });
    expect(await g.tools.execute("space_send_to_pane", { room: "Bruno", panes: ["Gus"], text: "Summarize today's Hacker News posts on AI agents in 5 lines" }, ctx)).toMatchObject({ ok: true });
  });

  it("opens an OpenCode pane straight on a paid Azure/Bedrock modelId (operator 15/12), never on a free Zen or other model", async () => {
    const felix = pane("pane:felix001", "Felix", "cli:opencode", null);
    const f = tools([felix]);
    f.roomTool.mockImplementation(async (name: string) => ({ ok: true, display: name, result: name === "open_panes" ? "Opened 1 pane: Felix (pane:felix001). They connect in a few seconds." : `ran ${name}` }));
    for (const modelId of ["space-gateway-azure/gpt-6.2-astra", "space-gateway-bedrock/claude-opus-4-6"]) {
      f.roomTool.mockClear();
      expect(await f.tools.execute("space_open_panes", { room: "Bruno", panes: [{ type: "opencode", count: 1 }], modelId }, ctx))
        .toMatchObject({ ok: true, result: expect.stringContaining(`Model ${modelId}`) });
      expect(f.roomTool).toHaveBeenCalledWith("set_pane_model", expect.objectContaining({ pane: "pane:felix001", modelId }), expect.anything());
    }
    // Space Control panes.open with input.modelId takes the same path.
    f.roomTool.mockClear();
    expect(await f.tools.execute("space_execute", { room: "Bruno", actions: [{ kind: "resource", operation: "panes.open", input: { counts: { opencode: 1 }, modelId: "space-gateway-azure/gpt-6.2-astra" } }] }, ctx))
      .toMatchObject({ ok: true });
    expect(f.roomTool).toHaveBeenCalledWith("set_pane_model", expect.objectContaining({ modelId: "space-gateway-azure/gpt-6.2-astra" }), expect.anything());
    f.roomTool.mockClear();
    for (const modelId of ["opencode/big-pickle", "big-pickle", "space-gateway-free/x-free", "space-gateway-claude/claude-opus-5-5"]) {
      expect(await f.tools.execute("space_open_panes", { room: "Bruno", panes: [{ type: "opencode", count: 1 }], modelId }, ctx))
        .toMatchObject({ ok: false, refused: true, result: expect.stringContaining("not a paid Space Gateway model") });
      expect(await f.tools.execute("space_execute", { room: "Bruno", actions: [{ kind: "resource", operation: "panes.open", input: { counts: { opencode: 1 }, modelId } }] }, ctx))
        .toMatchObject({ refused: true });
    }
    expect(f.roomTool).not.toHaveBeenCalled();
    // The refusal without a model names the paid route for code.
    expect((await f.tools.execute("space_open_panes", { room: "Bruno", panes: [{ type: "opencode", count: 1 }] }, ctx)).result)
      .toMatch(/space-gateway-azure\/gpt-6\.2-astra.*space-gateway-bedrock\/claude-opus-4-6.*space-gateway-zai\/glm-5\.4/);
  });

  it("operator 21/12: opens no OpenCode pane and sends one no work while the Gateway does not serve its model, and names only the routes that serve", async () => {
    const azure = "space-gateway-azure/gpt-6.2-astra", bedrock = "space-gateway-bedrock/claude-opus-4-6";
    const gatewayAdmin = { listApiKeys: async () => ({ data: [{ id: "gw_key:oc", name: "opencode-free-pools" }] }),
      listRequestLogs: async ({ filter }: { filter: { providers: string[] } }) => ({ data: [filter.providers[0] === "AZURE_OPENAI" ? { status: "success" } : { status: "error", errorCode: "no_accounts", accountId: null }] }) };
    const zoe = pane("pane:zoe00001", "Zoe", "cli:opencode", bedrock), max = pane("pane:max00001", "Max", "cli:opencode", azure);
    const f = tools([zoe, max], { ops: { gatewayAdmin } as never });
    const open = { room: "Bruno", panes: [{ type: "opencode", count: 1 }] };
    const refused = await f.tools.execute("space_open_panes", { ...open, modelId: bedrock }, ctx);
    expect(refused).toMatchObject({ ok: false, refused: true, result: expect.stringContaining(`does not serve ${bedrock}`) });
    expect(refused.result).toContain(`modelId ${azure})`);
    expect(refused.result).not.toContain("glm");
    expect(await f.tools.execute("space_execute", { room: "Bruno", actions: [{ kind: "resource", operation: "panes.open", input: { counts: { opencode: 1 }, modelId: bedrock } }] }, ctx)).toMatchObject({ refused: true });
    expect(await f.tools.execute("space_send_to_pane", { room: "Bruno", panes: ["Zoe"], text: "Summarize today's news" }, ctx)).toMatchObject({ refused: true, result: expect.stringContaining(`does not serve ${bedrock}`) });
    expect(f.roomTool).not.toHaveBeenCalled();
    expect(await f.tools.execute("space_send_to_pane", { room: "Bruno", panes: ["Max"], text: "Summarize today's news" }, ctx)).toMatchObject({ ok: true });
    expect(await f.tools.execute("space_open_panes", { ...open, modelId: azure }, ctx)).toMatchObject({ ok: true });
  });
});
