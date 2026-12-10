import { describe, expect, it } from "vitest";
import { agentRuntimeRegistrySchema, type PaneCliWebSocketServerMessage } from "@space/contracts";
import { CliTerminalManager } from "../src/cli-terminal.js";
import { terminalModePreamble, trackTerminalModes } from "../src/terminal-mode-tracker.js";
import { decodeWsMessage } from "./support/cli-runtimes-harness.js";

describe("terminal mode tracker", () => {
  it("keeps the modes a CLI holds, across split chunks, resets and transient modes", () => {
    let state = trackTerminalModes(undefined, "\x1b[?1049h\x1b[?1000h\x1b[?1002h\x1b[?100");
    state = trackTerminalModes(state, "3h\x1b[?1006;2004h\x1b[?2026h\x1b[?25l frame \x1b[?1002l\x1b");
    expect(terminalModePreamble(state)).toBe("\x1b[?1000h\x1b[?1003h\x1b[?1006h\x1b[?1049h\x1b[?2004h");
    state = trackTerminalModes(state, "c");
    expect(terminalModePreamble(state)).toBe("");
  });

  it("re-enters the modes before a trimmed transcript tail, not before a complete one", async () => {
    const replay = async (firstSequence: number) => {
      const transcript = [{ sequence: firstSequence, stream: "stdout" as const, content: "frame" }];
      const manager = new CliTerminalManager({
        store: { listPaneCliTranscriptChunks: async () => transcript, getPaneCliTerminalModes: async () => "" } as never,
        config: {} as never,
        discoverRuntimes: async () => agentRuntimeRegistrySchema.parse({ data: [] })
      });
      const sent: PaneCliWebSocketServerMessage[] = [];
      const socket = { readyState: 1, send: (data: string) => sent.push(decodeWsMessage(data)) };
      const managed = {
        sessionId: "cli_session:mode-replay", paneId: "pane:mode-replay", roomId: "room:mode-replay",
        sockets: new Set([socket]), socketReplayBuffers: new Map([[socket, []]]), persistQueue: Promise.resolve(),
        pendingHostOutput: null, hostOutputQueue: [], hostOutputFlushTimer: null, nextTranscriptSequence: firstSequence + 1,
        terminalModes: trackTerminalModes(undefined, "\x1b[?1049h\x1b[?1003h\x1b[?1006h")
      };
      await (manager as unknown as { replayTranscript(session: unknown, target: unknown): Promise<void> }).replayTranscript(managed, socket);
      return sent.filter((message) => message.type === "output").map((message) => message.data).join("");
    };
    expect(await replay(4377)).toBe("\x1b[?1003h\x1b[?1006h\x1b[?1049hframe");
    expect(await replay(0)).toBe("frame");
  });
});
