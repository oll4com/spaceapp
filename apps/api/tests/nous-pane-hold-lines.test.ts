import { describe, expect, it, vi } from "vitest";
import type { Pane, Room } from "@space/contracts";
import { PANE_HOLDS_LEGEND, renderNousWorldSections, type NousWorld } from "../src/nous/digest.js";
import { PANES_SHORT } from "../src/nous/lanes-light.js";
import { paneHoldLines, readPaneHolds } from "../src/nous/pane-hold-lines.js";
import type { NousToolContext, NousToolDeps, RoomCloseout } from "../src/nous/tool-deps.js";
import { createNousTools } from "../src/nous/tools.js";

// Plan clipboard:y53qIzTT8fWv step 5: 22/12, 117 saves and closes refused as plan-open on panes whose line in the world said only "done".
const now = Date.parse("2026-12-22T12:00:00Z");
const room = { id: "room:bruno", name: "Bruno", isDefault: true, isArchived: false } as Room;
const zoe = { id: "pane:zoe00001", roomId: room.id, paneName: "Zoe", title: "Zoe", mode: "TERMINAL", terminalRuntimeId: "cli:claude", isClosed: false, createdAt: "2026-12-22T08:00:00Z" } as unknown as Pane;
const ctx = { owner: "user:o", turnId: "nous_turn:1", callId: "call:1", signal: new AbortController().signal } as unknown as NousToolContext;
const entry = (over: Partial<RoomCloseout>): RoomCloseout => ({ pane: zoe, state: "done", since: "2026-12-22T11:00:00Z", idleMinutes: 60, save: "save not asked", closable: false, skip: null, ...over });
const done = (left: string[] | null) => ({ status: "DONE", at: "2026-12-22T11:00:00Z", summary: "Βήμα έτοιμο", left });
const mark = async (row: RoomCloseout, last: unknown = done([])) => (await paneHoldLines([row], async () => last as never)).get(zoe.id) ?? null;

/** What the real save guard and close guard answer for the same reading. */
async function guards(row: RoomCloseout, last: unknown = done([])) {
  const tools = createNousTools({ rooms: async () => [room], listPanes: async () => [zoe], inspectPane: async () => ({ state: "IDLE", sessionId: "sess:1" }), paneLastWorkReport: async () => last, paneLastReport: async () => last,
    tasks: { list: async () => [] }, roomTool: vi.fn(async () => ({ ok: true, result: "sent" })), closeouts: { roomCloseouts: async () => [row], saveRequested: async () => undefined, closed: async () => undefined } } as unknown as NousToolDeps);
  const save = await tools.execute("space_send_to_pane", { room: "Bruno", panes: ["Zoe"], text: "save to memory" }, ctx);
  const close = await tools.execute("space_close_pane", { room: "Bruno", panes: ["Zoe"] }, ctx);
  return { save: Boolean(save.refused), close: Boolean(close.refused) };
}

describe("a pane's line says what the save and close guards refuse, before the call", () => {
  it.each([
    ["plan-open", entry({ skip: "plan-open" }), done([]), "save and close refused now (plan-open)"],
    ["its copilot's queue", entry({ skip: "scheduled" }), done([]), "save and close refused now (scheduled)"],
    ["a done that leaves work", entry({}), done(["promote"]), "save and close refused now (WORK_LEFT)"],
    ["a done that names no left", entry({ skip: "board-check" }), done(null), "save and close refused now (WORK_LEFT)"]
  ])("%s: the mark and both guards agree", async (_name, row, last, text) => {
    expect(await mark(row, last)).toBe(text);
    expect(await guards(row, last)).toEqual({ save: true, close: true });
  });
  it("a finished pane that lacks only its save has no mark, and its save goes out", async () => {
    expect(await mark(entry({}))).toBeNull();
    expect((await guards(entry({}))).save).toBe(false);
  });
  it("Nous's own keep-open mark holds the close, not the save", async () => {
    const row = entry({ skip: "keep-open" });
    expect(await mark(row)).toBe("close refused now (keep-open)");
    expect(await guards(row)).toEqual({ save: false, close: true });
  });
  it("a closable, a working and a date-parked pane have no mark; an unread report adds none", async () => {
    expect(await mark(entry({ closable: true, skip: "operator-park" }))).toBeNull();
    expect(await mark(entry({ state: "working", skip: "busy" }))).toBeNull();
    expect(await mark(entry({ reopenAt: "2026-12-24T09:00:00Z" }), done(["wait"]))).toBeNull();
    expect(await paneHoldLines([entry({})], async () => { throw new Error("db"); })).toEqual(new Map());
  });
  it("a closeout read that fails, never answers or is not there yet adds no mark and never holds the turn", async () => {
    const last = async () => null;
    expect(await readPaneHolds(Promise.reject(new Error("db")), last, null)).toEqual(new Map());
    expect(await readPaneHolds(new Promise(() => {}), last, 5)).toEqual(new Map());
    expect(await readPaneHolds(undefined, last, null)).toEqual(new Map());
    expect((await readPaneHolds(Promise.resolve([entry({ skip: "plan-open" })]), last, 1_000)).get(zoe.id)).toBe("save and close refused now (plan-open)");
  });
  it("stands on the pane's full line and on its one-liner, with the legend only when a pane has one", () => {
    const sections = (hold: string | null) => renderNousWorldSections({ rooms: [{ room, sample: { data: [zoe], activity: { [zoe.id]: "done" }, details: {}, sampledAt: "" } }], notifications: [], decisions: [], notes: [], trains: "",
      now: new Date(now).toISOString(), plans: [], tasks: [], paneHold: () => hold } as unknown as NousWorld).filter((part) => part.name === "Rooms and panes" || part.name === PANES_SHORT);
    const marked = sections("save and close refused now (plan-open)");
    expect(marked).toHaveLength(2);
    for (const part of marked) {
      expect(part.text).toMatch(/- Zoe · CLI claude · done · save and close refused now \(plan-open\)/);
      expect(part.text).toContain(PANE_HOLDS_LEGEND);
    }
    for (const part of sections(null)) expect(part.text).not.toContain("refused now");
  });
});
