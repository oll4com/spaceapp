import { describe, expect, it, vi } from "vitest";
import type { Pane, Room } from "@space/contracts";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";
import { noRoomCloses } from "../src/nous/save-request.js";
import type { NousProviderRoom } from "../src/nous/tokens.js";

/** Queue 10/12 REVIEW (idle-panes): a finished pane whose save ask was typed on a pool with no room stayed "kept open (prompted)" past 60 min. */
const owner = "user:operator";
const ctx = { owner, turnId: "nous_turn:t1", callId: "toolu_1", traceId: "trace:1" };
const felix = { id: "room:felix001", name: "Felix", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null } as unknown as Room;
const bob = { id: "pane:bob00001", roomId: felix.id, paneName: "Bob", title: "Bob", mode: "TERMINAL", terminalRuntimeId: "cli:codex", isClosed: false } as unknown as Pane;
const since = "2026-12-09T19:00:00.000Z";

function tools(skip: string | null, left: number, overrides: Partial<NousToolDeps> = {}) {
  const roomTool = vi.fn(async (name: string) => ({ ok: true, display: `ran ${name}`, result: `ran ${name}` }));
  const save = vi.fn(async () => ({ id: "memory:1" }));
  const deps: NousToolDeps = {
    world: async () => "world", rooms: async () => [felix], listPanes: async () => [bob],
    inspectPane: async () => ({ text: "", state: "IDLE", sessionId: "session:1", tasks: [] } as never), roomTool,
    plans: { list: async () => [], get: async () => null, update: vi.fn() as never },
    tasks: { list: async () => [], add: vi.fn() as never, update: vi.fn() as never, rebind: vi.fn() as never },
    clipboard: { list: async () => [], save: vi.fn() as never, complete: vi.fn() as never, remove: vi.fn(async () => {}) },
    memory: { recall: async () => [], save } as never, notifications: { list: async () => [], resolve: async () => true },
    releaseTrain: vi.fn(async () => ""), setNote: vi.fn(async () => {}), ask: vi.fn() as never, withdraw: vi.fn(async () => false),
    allowances: async () => ({ promote: false, warm: false }), answerPrompt: vi.fn(async () => ({})), paneNotices: {} as never,
    quotaWaits: async () => [], queuedPrompts: async () => new Map(),
    providerRooms: async () => [{ key: "codex", name: "Codex", provider: null, accounts: 1, nowLeft: left, atReset: null, pace: null } as unknown as NousProviderRoom],
    paneLastWorkReport: async () => ({ status: "DONE", at: since, summary: "Fix shipped" }),
    closeouts: { saveRequested: vi.fn(async () => {}), closed: vi.fn(async () => {}),
      roomCloseouts: async () => [{ pane: bob, state: "idle", since, idleMinutes: 70, save: "save asked 19:05 UTC, not verified", closable: false, skip: skip as never }] },
    ...overrides
  };
  return { tools: createNousTools(deps), roomTool, save };
}

describe("an idle pane whose save cannot run on a pool with no room", () => {
  it("closes on its newest report, saved by Space, when only its typed save ask keeps it", async () => {
    const f = tools("prompted", 0);
    expect(await f.tools.execute("space_close_pane", { room: "Felix", panes: ["Bob"] }, ctx)).toMatchObject({ ok: true });
    expect(f.save).toHaveBeenCalledWith(expect.objectContaining({ provenance: `nous:pane-close:${bob.id}`, body: expect.stringContaining("Newest report (DONE, ") }), expect.any(String));
    expect(f.roomTool).toHaveBeenCalledWith("close_pane", { panes: [bob.id] }, expect.anything());
  });

  it("stays open with room in its pool, a prompt queued for it, open work, or Space Memory down", async () => {
    const held = [tools("prompted", 60), tools("prompted", 0, { queuedPrompts: async () => new Map([[bob.id, 1]]) }),
      tools("prompted", 0, { queuedPrompts: async () => { throw new Error("down"); } }),
      tools("prompted", 0, { paneLastWorkReport: async () => ({ status: "PROGRESS", at: new Date().toISOString(), summary: "half done" }) }),
      tools("prompted", 0, { memory: null }), tools("waiting-operator", 0)];
    for (const f of held) {
      expect(await f.tools.execute("space_close_pane", { room: "Felix", panes: ["Bob"] }, ctx)).toMatchObject({ refused: true });
      expect(f.roomTool).not.toHaveBeenCalled();
    }
  });

  it("noRoomCloses: only finished panes, and prompted only with nothing queued", () => {
    const entry = (state: string, skip: string | null) => ({ state, closable: false, skip: skip as never });
    expect([null, "fresh", "board-check", "prompted", "unknown"].map((skip) => noRoomCloses(entry("done", skip), false))).toEqual([true, true, true, true, true]);
    expect(noRoomCloses(entry("waiting", "unknown"), false)).toBe(false);
    expect(noRoomCloses(entry("idle", "prompted"), true)).toBe(false);
    expect(["busy", "keep-open", "pending-deliverables", "waiting-operator"].some((skip) => noRoomCloses(entry("idle", skip), false))).toBe(false);
    expect(noRoomCloses(entry("working", null), false)).toBe(false);
  });
});
