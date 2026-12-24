import { describe, expect, it } from "vitest";
import { InMemorySpaceStore, PANE_CLI_TRANSCRIPT_CHUNK_CAP, foldTerminalModes } from "@space/runtime";
import { agentRuntimeRegistrySchema, type PaneCliWebSocketServerMessage } from "@space/contracts";
import { CliTerminalManager } from "../src/cli-terminal.js";

// Guard for operator nous_msg:8cc047a3abc64287982d92d5 («γενικό για όλα τα CLI»): a replay restores the DEC modes a CLI opened
// in output that is no longer in the replayed tail (OpenCode's mouse ?1003h and alt screen ?1049h, sent once at start).
async function replayAfter(startOutput: string, frame = (sequence: number) => `frame ${sequence}\r\n`, lastSequence = PANE_CLI_TRANSCRIPT_CHUNK_CAP + 5): Promise<string> {
  const store = new InMemorySpaceStore();
  const room = store.createRoom({ name: "modes room", initialPaneCount: 0 });
  const pane = store.createPane({ roomId: room.id, title: "CLI", mode: "TERMINAL", terminalRuntimeId: "cli:opencode", cwd: "/etc" });
  const session = store.createPaneCliSession({
    paneId: pane.id, roomId: room.id, runtimeId: "cli:opencode", providerId: "opencode", agentId: "opencode", modelId: null,
    reasoningEffort: "medium", launchMode: "FRESH", cwd: "/etc", status: "RUNNING", isActive: true
  });
  const append = (sequence: number, content: string) =>
    store.appendPaneCliTranscriptChunk({ sessionId: session.sessionId, paneId: pane.id, roomId: room.id, sequence, stream: "stdout", content });
  append(0, startOutput);
  for (let sequence = 1; sequence <= lastSequence; sequence += 1) append(sequence, frame(sequence));
  expect((store.listPaneCliTranscriptChunks(session.sessionId)[0]?.sequence ?? 0) > 0).toBe(lastSequence >= PANE_CLI_TRANSCRIPT_CHUNK_CAP);

  const manager = new CliTerminalManager({
    store: store as never,
    config: {} as never,
    discoverRuntimes: async () => agentRuntimeRegistrySchema.parse({ data: [] })
  });
  const sent: PaneCliWebSocketServerMessage[] = [];
  const socket = { readyState: 1, send: (data: string) => sent.push(JSON.parse(data) as PaneCliWebSocketServerMessage) };
  const managed = {
    sessionId: session.sessionId, paneId: pane.id, roomId: room.id, sockets: new Set([socket]),
    socketReplayBuffers: new Map([[socket, []]]), persistQueue: Promise.resolve(), pendingHostOutput: null, hostOutputQueue: [],
    hostOutputFlushTimer: null, nextTranscriptSequence: PANE_CLI_TRANSCRIPT_CHUNK_CAP + 6
  };
  await (manager as unknown as { replayTranscript(session: unknown, target: unknown): Promise<void> }).replayTranscript(managed, socket);
  return sent.flatMap((message) => (message.type === "output" ? [message.data] : [])).join("");
}

describe("CLI transcript replay restores open DEC private modes", () => {
  it("replays a mode opened in a chunk outside the retained tail before the tail", async () => {
    const replayed = await replayAfter("\x1b[?1049h\x1b[?1000;1006h\x1b[?1003h\x1b[?2004h\x1b[?25l");
    expect(replayed.startsWith("\x1b[?1049h\x1b[?25l\x1b[?1000h\x1b[?1003h\x1b[?1006h\x1b[?2004h")).toBe(true);
    expect(replayed).not.toContain("frame 1\r\n");
  });

  it("does not replay a mode that was opened and then closed", async () => {
    const replayed = await replayAfter("\x1b[?1003h\x1b[?1049h\x1b[?25l\x1b[?1003l\x1b[?1049l\x1b[?25h");
    // eslint-disable-next-line no-control-regex -- the escape is the assertion
    expect(replayed).not.toMatch(/\x1b\[\?(1003|1049|25)[hl]/);
    expect(replayed.startsWith("frame")).toBe(true);
  });

  it("starts a trimmed tail at its first escape, so a cut sequence never shows as text, and cuts only the first chunk", async () => {
    const replayed = await replayAfter("start", (sequence) => `;255;255m${sequence}\x1b[0m`);
    expect(replayed.startsWith("\x1b[0m;255;255m7\x1b[0m")).toBe(true);
  });

  it("replays a complete transcript unchanged", async () => {
    expect(await replayAfter("start\x1b[0m", (sequence) => `;1m${sequence}\x1b[0m`, 2)).toBe("start\x1b[0m;1m1\x1b[0m;1m2\x1b[0m");
  });

  it("folds from its own prefix, ignores unrelated modes and resets on RIS", () => {
    expect(foldTerminalModes(foldTerminalModes("", "\x1b[?1003h\x1b[?2026h"), "\x1b[?2004h")).toBe("\x1b[?1003h\x1b[?2004h");
    expect(foldTerminalModes("\x1b[?1049h\x1b[?1003h", "\x1bc\x1b[?1h")).toBe("\x1b[?1h");
  });
});
