import { describe, expect, it, vi } from "vitest";
import type { Pane, Room } from "@space/contracts";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";
import { OWN_SAVE_NOTE, withOwnSave } from "../src/nous/work-own-save.js";

// Recount 23/12 (plan WDP2IqgD5Jck step 4): 25 of 48 repeated "save to memory" sends followed new work; the work send asks for the pane's own save.
const owner = "user:operator";
const pane = (id: string, paneName: string, extra: Partial<Pane> = {}): Pane =>
  ({ id, roomId: "room:main0001", paneName, title: paneName, mode: "TERMINAL", terminalRuntimeId: "cli:claude", isClosed: false, ...extra } as unknown as Pane);
const ctx = { owner, turnId: "nous_turn:INBOX", callId: "toolu_1", traceId: "trace:1", turn: { reason: "INBOX", operatorMessage: null, replyTo: [] } };

function tools() {
  const roomTool = vi.fn<NousToolDeps["roomTool"]>(async (name) => ({ ok: true, display: `ran ${name}`, result: `ran ${name}` }));
  const deps = {
    world: async () => "world",
    rooms: async () => [{ id: "room:main0001", name: "Main", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null } as unknown as Room],
    listPanes: async () => [pane("pane:andy0001", "Andy")],
    inspectPane: async () => ({ text: "", state: "UNKNOWN", sessionId: "session:1", tasks: [] } as never),
    roomTool,
    plans: { list: async () => [], get: async () => null, update: vi.fn() as never },
    tasks: { list: async () => [], add: vi.fn() as never, update: vi.fn() as never, rebind: vi.fn() as never },
    clipboard: { list: async () => [], save: vi.fn() as never, complete: vi.fn() as never, remove: vi.fn(async () => {}) },
    memory: null,
    notifications: { list: async () => [], resolve: async () => true },
    releaseTrain: vi.fn(async () => ""), setNote: vi.fn(async () => {}), ask: vi.fn() as never, withdraw: vi.fn(async () => false),
    allowances: async () => ({ promote: false, warm: false }), answerPrompt: vi.fn(async () => ({})),
    paneDoneSince: async () => false, listConversation: async () => []
  } as NousToolDeps;
  const created = createNousTools(deps);
  return { roomTool, send: (text: string) => created.execute("space_send_to_pane", { room: "Main", panes: ["Andy"], text }, ctx as never) };
}

describe("work sends ask for the pane's own save (recount 23/12)", () => {
  it("work typed into a CLI pane carries the own-save note once", async () => {
    const f = tools();
    expect((await f.send("Fix the build-stage bound in scripts/space-queue-verify.sh.")).ok).toBe(true);
    const typed = f.roomTool.mock.calls[0]![1] as { text: string };
    expect(typed.text).toBe(`Fix the build-stage bound in scripts/space-queue-verify.sh.${OWN_SAVE_NOTE}`);
  });

  it("no note on a save already asked, an answer relayed, a slash command, a copilot or a pane that saves nothing", () => {
    expect(withOwnSave("Then run space-memory-save.", [pane("pane:a", "A")])).toBe("Then run space-memory-save.");
    expect(withOwnSave("Open the page.", [pane("pane:b", "B", { mode: "BROWSER", terminalRuntimeId: null })])).toBe("Open the page.");
    expect(withOwnSave("ls", [pane("pane:c", "C", { terminalRuntimeId: null })])).toBe("ls");
    expect(withOwnSave("Go on.", [pane("pane:a", "A"), pane("pane:b", "B", { mode: "BROWSER", terminalRuntimeId: null })])).toBe("Go on.");
    expect(withOwnSave("Go on.", [])).toBe("Go on.");
    expect(withOwnSave("/clear", [pane("pane:a", "A")])).toBe("/clear");
    expect(withOwnSave("Yes, use the staging key.", [pane("pane:a", "A")], true)).toBe("Yes, use the staging key.");
    expect(withOwnSave("Brief: sort the inbox.", [pane("pane:m", "M", { mode: "MAIL_COPILOT" })])).toBe("Brief: sort the inbox.");
  });
});
