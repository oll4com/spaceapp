import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createPaneCliModel } from "../src/pane-cli-model.js";

const pane = { id: "pane:one", roomId: "room:one", mode: "TERMINAL" } as never;
const droid = { sessionId: "cli:droid-one", runtimeId: "cli:droid", accountProfileId: "main", modelId: null, reasoningEffort: null, isActive: true, status: "RUNNING" };
const codex = { sessionId: "cli:codex-one", runtimeId: "cli:codex", cwd: "/tmp", modelId: null, reasoningEffort: null };
let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "pane-cli-model-"));
  // A wrapper that lists one model, in the TSV every native wrapper prints for `models`.
  await writeFile(join(dir, "droid-vscode-parity"), "#!/bin/sh\nprintf 'claude-fable-5.1\\tFable 5.1\\tlow,medium,high\\thigh\\n'\n");
  await chmod(join(dir, "droid-vscode-parity"), 0o755);
  await writeFile(join(dir, "claude-vscode-parity"), "#!/bin/sh\nprintf 'claude:opus\\tOpus 5.5\\tlow,medium,high\\thigh\\n'\n");
  await chmod(join(dir, "claude-vscode-parity"), 0o755);
  await mkdir(join(dir, "two"));
  await writeFile(join(dir, "two", "claude-vscode-parity"), "#!/bin/sh\nprintf 'claude:sonnet\\tSonnet\\tlow,medium,high\\thigh\\nclaude:opus\\tOpus\\tlow,medium,high\\thigh\\n'\n");
  await chmod(join(dir, "two", "claude-vscode-parity"), 0o755);
});
afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

function fixture(screen: string, runtimes: Array<{ id: string; detectedCommandPath?: string }>, codexModels: unknown[] = [], socket = true, readClaudeTurns?: () => Promise<unknown>) {
  const sent: string[] = [];
  const sendInput = vi.fn(async (_id: string, data: string) => { sent.push(data); });
  const model = createPaneCliModel({
    store: { getPaneCliSession: async () => codex, getActivePaneCliSession: async () => droid } as never,
    cliTerminalManager: {
      observeRoomScreen: async () => ({ text: screen, revision: 1 }),
      sendInput
    } as never,
    cliRuntimeRegistryCache: { readStaleWhileRefreshing: async () => ({ data: runtimes }) } as never,
    codexSessionSocketProbe: async () => socket,
    codexSocketControlFactory: () => ({ listModels: async () => codexModels }) as never,
    findCodexThreadRuntimeSettings: vi.fn(),
    readClaudeTurns: readClaudeTurns as never
  });
  return { model, sent, sendInput };
}

describe("pane CLI model", () => {
  it("reads a native CLI's catalog and refuses a CLI that has none", async () => {
    const { model } = fixture("> ", [{ id: "cli:droid", detectedCommandPath: join(dir, "droid-vscode-parity") }]);
    const settings = await model.readPaneNativeModelSettings(droid as never);
    expect(settings).toMatchObject({ controlMode: "NATIVE", current: null, isTurnActive: false });
    expect(settings.models.map((entry) => entry.id)).toEqual(["claude-fable-5.1"]);
    await expect(fixture("> ", [{ id: "cli:droid" }]).model.readPaneNativeModelSettings(droid as never)).rejects.toThrow("This CLI does not expose a model catalog.");
  });

  it("names a Claude pane's stored full model id once its banner has scrolled away (13/12, Kate showed no model)", async () => {
    const claude = { ...droid, sessionId: "cli:claude-one", runtimeId: "cli:claude", modelId: "claude-opus-5-5", reasoningEffort: "high" };
    const { model } = fixture("● Reading files\n> ", [{ id: "cli:claude", detectedCommandPath: join(dir, "claude-vscode-parity") }]);
    expect((await model.readPaneNativeModelSettings(claude as never)).current).toEqual({ modelId: "claude:opus", reasoningEffort: "high" });
  });

  it("names what a Claude pane ran, never its row's launch guess, once its banner has scrolled away (18/12, Leo ran Opus high, the chip read Sonnet MED)", async () => {
    const claude = { ...droid, sessionId: "cli:claude-two", runtimeId: "cli:claude", modelId: "sonnet", reasoningEffort: "medium" };
    const runtimes = [{ id: "cli:claude", detectedCommandPath: join(dir, "two", "claude-vscode-parity") }];
    const ran = async () => ({ modelId: "claude-opus-5-5", reasoningEffort: "high", modelPick: null });
    expect((await fixture("● Reading files\n> ", runtimes, [], true, ran).model.readPaneNativeModelSettings(claude as never)).current)
      .toEqual({ modelId: "claude:opus", reasoningEffort: "high" });
    const picked = async () => ({ modelId: "claude-opus-5-5", reasoningEffort: "high", modelPick: { model: "sonnet", effort: "low" } });
    expect((await fixture("> ", runtimes, [], true, picked).model.readPaneNativeModelSettings(claude as never)).current)
      .toEqual({ modelId: "claude:sonnet", reasoningEffort: "low" });
    // No answer yet and no banner: no model rather than the guess.
    expect((await fixture("> ", runtimes, [], true, async () => null).model.readPaneNativeModelSettings(claude as never)).current).toBeNull();
  });

  it("switches only to an advertised model and never during a turn", async () => {
    const input = { pane, active: droid as never, reasoningEffort: "high", traceId: "trace:one", assertControl: async () => undefined };
    const idle = fixture("> ", [{ id: "cli:droid", detectedCommandPath: join(dir, "droid-vscode-parity") }]);
    await expect(idle.model.applyNativePaneModel({ ...input, modelId: "gpt-nope" })).rejects.toThrow("The selected model settings are not advertised by this CLI.");
    const busy = fixture("✻ Working… (esc to interrupt)", [{ id: "cli:droid", detectedCommandPath: join(dir, "droid-vscode-parity") }]);
    await expect(busy.model.applyNativePaneModel({ ...input, modelId: "claude-fable-5.1" })).rejects.toThrow("Wait for this CLI turn to finish before changing models.");
    expect([...idle.sent, ...busy.sent]).toEqual([]);
  });

  it("types the model command only once a fresh pane's composer has settled", async () => {
    // A still-mounting Claude Code kept "/model" as early input and dropped its Enter (12/11): picker keys wait like a prompt.
    const fresh = fixture("> ", [{ id: "cli:droid", detectedCommandPath: join(dir, "droid-vscode-parity") }]);
    fresh.sendInput.mockRejectedValueOnce(new Error("stop"));
    await expect(fresh.model.applyNativePaneModel({ pane, active: droid as never, modelId: "claude-fable-5.1", reasoningEffort: "high",
      traceId: "trace:one", assertControl: async () => undefined })).rejects.toThrow("stop");
    expect(fresh.sendInput.mock.calls[0]?.slice(1)).toEqual(["/model claude-fable-5.1", "trace:one", null, "model-picker:trace:one:0", true]);
  });

  it("gives live model settings only for a Codex pane whose app-server answers with a catalog", async () => {
    await expect(fixture("", []).model.readPaneCliModelSettings(pane, droid as never, "trace:one")).rejects.toThrow("Model switching is available only for Codex CLI panes.");
    await expect(fixture("", [], [], false).model.readPaneCliModelSettings(pane, codex as never, "trace:one")).rejects.toThrow("Live Codex model control is unavailable");
    await expect(fixture("", []).model.readPaneCliModelSettings(pane, codex as never, "trace:one")).rejects.toThrow("Codex did not advertise any selectable models.");
  });
});
