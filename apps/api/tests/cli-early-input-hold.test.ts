import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InMemorySpaceStore } from "@space/runtime";
import { agentRuntimeRegistrySchema } from "@space/contracts";
import { CliTerminalManager } from "../src/cli-terminal.js";

// Desktop app only: OpenCode drops what is typed before its input box is up (docs/agents/spaceapp-native.md, 23/12).
let folder = "";
// Only this test's fake OpenCode counts: the lookup also reads fixed folders, and hz has /usr/local/bin/opencode (census 23/12).
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  return { ...fs, accessSync: (file: string, mode?: number) => {
    if (basename(file).startsWith("opencode") && !file.startsWith(folder)) throw new Error("ENOENT");
    fs.accessSync(file, mode);
  } };
});
const generationId = "0f8fad5b-d9cb-469f-a165-70867728950e";
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), "early-input-")); vi.stubEnv("PATH", ""); vi.stubEnv("HOME", folder); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); rmSync(folder, { recursive: true, force: true }); });

function installOpenCode() {
  const bin = join(folder, "cli-tools/opencode/1.0.0/node_modules/.bin", process.platform === "win32" ? "opencode.cmd" : "opencode");
  mkdirSync(dirname(bin), { recursive: true });
  writeFileSync(bin, "", { mode: 0o755 });
  writeFileSync(join(folder, "cli-tools/opencode/current"), "1.0.0");
}

function startingPane(holdsEarlyInput: boolean) {
  const store = new InMemorySpaceStore();
  const room = store.createRoom({ name: "early", initialPaneCount: 0 });
  const pane = store.createPane({ roomId: room.id, title: "CLI", mode: "TERMINAL", terminalRuntimeId: "cli:opencode", cwd: "/etc" });
  const session = store.createPaneCliSession({
    paneId: pane.id, roomId: room.id, runtimeId: "cli:opencode", providerId: "opencode", agentId: "opencode", modelId: null,
    reasoningEffort: "medium", launchMode: "FRESH", cwd: "/etc", status: "RUNNING", isActive: true
  });
  const typed: string[] = [], errors: string[] = [];
  const manager = new CliTerminalManager({
    store: store as never,
    config: { cliCommandPath: join(folder, "cli-bin") } as never,
    discoverRuntimes: async () => agentRuntimeRegistrySchema.parse({ data: [] }),
    hostClient: { input: async (_identity: unknown, _attachment: unknown, data: string) => { typed.push(data); return { accepted: true }; } } as never
  });
  const socket = { readyState: 1, send: () => undefined, close: (_code: number, reason: string) => errors.push(reason) };
  const client = { protocolVersion: 1, clientMode: "INTERACTIVE", detached: false };
  const managed = {
    identity: {}, attachmentId: "a", sessionId: session.sessionId, paneId: pane.id, roomId: room.id, runtimeId: "cli:opencode", purpose: "NORMAL",
    sockets: new Set([socket]), socketClients: new Map(), socketReplayBuffers: new Map(), closed: false, pendingHostOutput: null, hostOutputQueue: [],
    hostOutputFlushTimer: null, nextTranscriptSequence: 0, persistQueue: Promise.resolve(), pendingInputPersistence: [], controlOutput: "",
    controlOutputRevision: 0, generationId, turnMarkers: new Map(), holdsEarlyInput
  };
  const inner = manager as unknown as {
    enqueueTerminalMutation(id: string, run: () => Promise<void>): Promise<void>;
    handleClientMessage(...input: unknown[]): Promise<void>;
    emitHostOutput(session: unknown, event: unknown, data: string): void;
  };
  const send = (message: object) => inner.enqueueTerminalMutation(session.sessionId, () =>
    inner.handleClientMessage(managed, socket, client, Buffer.from(JSON.stringify({ type: "input", ...message }))));
  let sequence = 0;
  const show = (data: string) => inner.emitHostOutput(managed, { type: "output", stream: "stdout", data, generationId, sequence: sequence++, emittedAt: new Date().toISOString() }, data);
  return { typed, errors, send, show, settled: () => inner.enqueueTerminalMutation(session.sessionId, async () => undefined) };
}

describe("typing while the desktop's OpenCode starts", () => {
  it("keeps the text, in order, until OpenCode shows its cursor on its own screen", async () => {
    installOpenCode();
    const pane = startingPane(true);
    await pane.send({ data: "hel" });
    pane.show("\x1b[?25h");
    pane.show("\x1b[?25h\x1b[?1049h\x1b[?25l\x1b[6n");
    await pane.send({ data: "\x1b[5;1R", display: "hidden" });
    await pane.send({ data: "lo" });
    pane.show("frame\x1b[?2");
    pane.show("5h");
    await pane.send({ data: " there\r" });
    expect(pane.typed).toEqual(["\x1b[5;1R", "hel", "lo", " there\r"]);
    expect(pane.errors).toEqual([]);
  });

  it("lets Ctrl+C and the answer to the install question through", async () => {
    const pane = startingPane(true);
    await pane.send({ data: "y" });
    installOpenCode();
    await pane.send({ data: "\x03" });
    await pane.send({ data: "z" });
    expect(pane.typed).toEqual(["y", "\x03"]);
  });

  it("sends the text anyway when the cursor never comes", async () => {
    installOpenCode();
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const pane = startingPane(true);
    await pane.send({ data: "a" });
    await vi.advanceTimersByTimeAsync(15_000);
    await pane.settled();
    expect(pane.typed).toEqual(["a"]);
  });

  it("holds nothing on the server", async () => {
    installOpenCode();
    const pane = startingPane(false);
    await pane.send({ data: "a" });
    expect(pane.typed).toEqual(["a"]);
  });
});
