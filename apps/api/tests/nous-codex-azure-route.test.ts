import { describe, expect, it, vi } from "vitest";
import type { GatewayAccount, Pane, Room } from "@space/contracts";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";
import { nousProviderRooms } from "../src/nous/tokens.js";
import { codexAzureOpen } from "../src/nous/codex-azure-route.js";

vi.mock("../src/gateway/managed-codex-catalog.js", async (original) => ({ ...await original<typeof import("../src/gateway/managed-codex-catalog.js")>(), readManagedCatalog: vi.fn() }));
const { readManagedCatalog } = await import("../src/gateway/managed-codex-catalog.js");

/** Operator 15/12 «ανοιξε codex με azure provider», 16/12 «γιατί ανοίγεις opencode και οχι codex»: Codex subscription at 0%, Azure serves. */
const owner = "user:operator";
const ctx = { owner, turnId: "nous_turn:t1", callId: "toolu_1", traceId: "trace:1" };
const room = { id: "room:bruno001", name: "Bruno", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null } as unknown as Room;
const now = Date.now(), at = (hours: number) => new Date(now + hours * 3_600_000).toISOString();
const win = (usedPercent: number, resetAt: string, windowMinutes: number) => ({ usedPercent, resetAt, windowMinutes });
const codexSpent = { id: "codex-a", provider: "CODEX", label: "a.example", alias: null, email: "a@example.invalid", planType: "pro", status: "ACTIVE", statusReason: null,
  priority: 0, warmupEnabled: false, resetCreditsAvailable: null, lastRefreshAt: at(-1), lastUsedAt: null, createdAt: at(-500),
  primaryWindow: win(100, at(4), 300), secondaryWindow: win(100, at(50), 10080) } as GatewayAccount;
const azure = (exhausted: boolean, accounts = 1) => ({ key: "gateway-azure_openai", name: "Azure OpenAI", provider: null, accounts, nowLeft: null, atReset: null, pace: null, points: null,
  api: { balance: null, percent: null, exhausted, pool: "x" } });
const catalog = { status: "managed" as const, models: [{ id: "gpt-6.2-astra", description: "Azure OpenAI deployment" }, { id: "gpt-6-codex", description: "ChatGPT" }] as never };
const cody = { id: "pane:cody0001", roomId: room.id, paneName: "Cody", title: "Cody", mode: "TERMINAL", terminalRuntimeId: "cli:codex", modelId: null, isClosed: false,
  createdAt: new Date(now - 3_600_000).toISOString() } as unknown as Pane;

function tools(azureRoom: ReturnType<typeof azure> | null, observed: Record<string, unknown> = {}) {
  const roomTool = vi.fn(async (name: string) => ({ ok: true, display: name, result: name === "open_panes" ? `Opened 1 pane: Cody (${cody.id}). They connect in a few seconds.` : `ran ${name}` }));
  const deps: NousToolDeps = {
    world: async () => "world", rooms: async () => [room], listPanes: async () => [cody],
    inspectPane: async () => ({ text: "", state: "IDLE", sessionId: "session:1", tasks: [], ...observed } as never),
    roomTool, providerRooms: async () => [...nousProviderRooms([codexSpent], null, now), ...azureRoom ? [azureRoom] : []] as never,
    plans: { list: async () => [], get: async () => null, update: vi.fn() as never },
    tasks: { list: async () => [], add: vi.fn() as never, update: vi.fn() as never, rebind: vi.fn() as never },
    clipboard: { list: async () => [], save: vi.fn() as never, complete: vi.fn() as never, remove: vi.fn(async () => {}) },
    memory: null, notifications: { list: async () => [], resolve: async () => true }, releaseTrain: vi.fn(async () => ""), setNote: vi.fn(async () => {}),
    ask: vi.fn() as never, withdraw: vi.fn(async () => false), allowances: async () => ({ promote: false, warm: false }), answerPrompt: vi.fn(async () => ({})),
    paneNotices: {} as never, quotaWaits: async () => []
  };
  return { tools: createNousTools(deps), roomTool };
}

describe("Codex on Azure OpenAI, asked explicitly", () => {
  it("opens a Codex pane on an Azure deployment while the Codex subscription is at 0%, and sends it work", async () => {
    vi.mocked(readManagedCatalog).mockResolvedValue(catalog);
    // Without a modelId the Codex subscription's 0% still refuses, as before.
    expect(await tools(azure(false)).tools.execute("space_open_panes", { room: "Bruno", panes: [{ type: "codex", count: 1 }] }, ctx)).toMatchObject({ refused: true });
    const f = tools(azure(false));
    const opened = await f.tools.execute("space_open_panes", { room: "Bruno", panes: [{ type: "codex", count: 1 }], modelId: "space-gateway-azure/gpt-6.2-astra" }, ctx);
    expect(opened).toMatchObject({ ok: true, result: expect.stringContaining("Model gpt-6.2-astra") });
    expect(f.roomTool).toHaveBeenCalledWith("open_panes", { panes: [{ type: "codex", count: 1 }] }, expect.anything());
    expect(f.roomTool).toHaveBeenCalledWith("set_pane_model", expect.objectContaining({ pane: cody.id, modelId: "gpt-6.2-astra" }), expect.anything());
    // The pane's own catalogue lists the Azure deployment: its prompts draw on Azure, a ChatGPT model on the spent subscription.
    const models = [{ id: "gpt-6.2-astra", description: "Azure OpenAI deployment ($4,210 credit left)", supportedReasoningEfforts: ["high"] }, { id: "gpt-6-codex", description: "ChatGPT", supportedReasoningEfforts: ["high"] }];
    expect(await tools(azure(false), { modelId: "gpt-6.2-astra", models }).tools.execute("space_send_to_pane", { room: "Bruno", panes: ["Cody"], text: "Summarize the open plan steps" }, ctx)).toMatchObject({ ok: true });
    expect(await tools(azure(false), { modelId: "gpt-6-codex", models }).tools.execute("space_send_to_pane", { room: "Bruno", panes: ["Cody"], text: "Summarize the open plan steps" }, ctx)).toMatchObject({ refused: true });
  });

  it("refuses with Azure's reason and opens nothing else when Azure is not available", async () => {
    vi.mocked(readManagedCatalog).mockResolvedValue(catalog);
    for (const [azureRoom, why] of [[null, "no serving account"], [azure(false, 0), "no serving account"], [azure(true), "credit is at its stop"]] as const) {
      const f = tools(azureRoom);
      expect(await f.tools.execute("space_open_panes", { room: "Bruno", panes: [{ type: "codex", count: 1 }], modelId: "gpt-6.2-astra" }, ctx))
        .toMatchObject({ refused: true, result: expect.stringContaining(why) });
      expect(f.roomTool).not.toHaveBeenCalled();
    }
    expect(await codexAzureOpen(["codex"], "gpt-6-codex", [azure(false)], async () => catalog)).toMatchObject({ refusal: expect.stringContaining("Azure models: gpt-6.2-astra") });
    expect(await codexAzureOpen(["codex"], "gpt-6.2-astra", [azure(false)], async () => ({ status: "unavailable", models: [] }))).toMatchObject({ refusal: expect.stringContaining("catalog is unavailable") });
    // 19/12: the subscription's row of the same slug hides the Azure one; the refusal says so instead of only "it lists none".
    const nativeOnly = { status: "managed" as const, models: [{ id: "gpt-6.2-astra", description: "Previous generation model for complex coding and professional work." }] as never };
    expect(await codexAzureOpen(["codex"], "gpt-6.2-astra", [azure(false)], async () => nativeOnly)).toMatchObject({ refusal: expect.stringContaining("only as a Codex subscription model") });
    expect(await codexAzureOpen(["codex", "opencode"], "gpt-6.2-astra", [azure(false)], async () => catalog)).toMatchObject({ refusal: expect.stringContaining("two space_open_panes calls") });
  });
});
