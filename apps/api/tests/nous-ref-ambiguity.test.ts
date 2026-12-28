import { describe, expect, it, vi } from "vitest";
import type { Pane, Room } from "@space/contracts";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";
import { roomsByRef } from "../src/nous/tool-kit.js";

/** Φ1.2: a name that fits two rooms or two open panes is refused with their ids (AMBIGUOUS_REF), never guessed. */

const owner = "user:operator";
const ctx = { owner, turnId: "nous_turn:tamb", callId: "toolu_amb", traceId: "trace:amb" };
const room = (id: string, name: string) => ({ id, name, kind: "WORKSPACE", ownerUserId: owner, archivedAt: null }) as unknown as Room;
const pane = (id: string, roomId: string, paneName: string | null, title: string) =>
  ({ id, roomId, paneName, title, mode: "CLI", isClosed: false, status: "RUNNING", updatedAt: "2026-12-20T10:00:00Z" }) as unknown as Pane;
const tools = (rooms: Room[], panes: Pane[]) => createNousTools({
  world: async () => "world", rooms: async () => rooms, listPanes: async (roomId: string) => panes.filter((entry) => entry.roomId === roomId),
  roomTool: vi.fn(async () => ({ ok: true, display: "ran", result: "ran" })),
  inspectPane: async () => ({ text: "screen", state: "IDLE", sessionId: "session:1", tasks: [] }),
  allowances: async () => ({ promote: false, warm: false }), notifications: { list: async () => [], resolve: async () => true }, paneNotices: {}
} as unknown as NousToolDeps);

describe("Φ1.2 ambiguous refs", () => {
  it("roomsByRef: one room by id with or without its prefix, else every room of the name, with a heading note or a room: prefix", () => {
    const mail = room("room:mailAAAAAAAA", "Mail Operations"), felix = room("room:felixAAAAAAA", "Felix"), twin = room("room:felixBBBBBBB", "felix");
    const rooms = [mail, felix, twin];
    expect(roomsByRef(rooms, "room:mailAAAAAAAA")).toEqual([mail]);
    expect(roomsByRef(rooms, "mailAAAAAAAA")).toEqual([mail]);
    expect(roomsByRef(rooms, "Mail Operations (copilots only)")).toEqual([mail]);
    expect(roomsByRef(rooms, "room:Mail Operations")).toEqual([mail]);
    expect(roomsByRef(rooms, "Felix")).toEqual([felix, twin]);
    expect(roomsByRef(rooms, "gone")).toEqual([]);
  });

  it("refuses a room name two rooms share, naming both ids, and takes either by its id", async () => {
    const rooms = [room("room:felixAAAAAAA", "Felix"), room("room:felixBBBBBBB", "felix")];
    const panes = [pane("pane:andyAAAAAAAA", "room:felixAAAAAAA", "Andy", "Andy")];
    const result = await tools(rooms, panes).execute("space_read_pane", { room: "Felix", pane: "Andy" }, ctx);
    expect(result).toMatchObject({ ok: false, result: expect.stringContaining("room:felixBBBBBBB") });
    expect(result.result).toContain("room:felixAAAAAAA");
    expect((await tools(rooms, panes).execute("space_read_pane", { room: "room:felixAAAAAAA", pane: "Andy" }, ctx)).result).not.toContain("names 2 rooms");
  });

  it("takes an open pane's name over another pane's title, and refuses two open panes titled alike", async () => {
    const rooms = [room("room:mainAAAAAAAA", "Main")];
    const named = [pane("pane:titledAAAAAA", "room:mainAAAAAAAA", null, "Build"), pane("pane:namedAAAAAAA", "room:mainAAAAAAAA", "Build", "other work")];
    expect((await tools(rooms, named).execute("space_read_pane", { room: "Main", pane: "Build" }, ctx)).result).not.toContain("open panes:");
    const twins = [pane("pane:titledAAAAAA", "room:mainAAAAAAAA", null, "Build"), pane("pane:titledBBBBBB", "room:mainAAAAAAAA", null, "Build")];
    const result = await tools(rooms, twins).execute("space_read_pane", { room: "Main", pane: "Build" }, ctx);
    expect(result).toMatchObject({ ok: false, result: expect.stringContaining("names 2 open panes") });
    expect(result.result).toContain("pane:titledBBBBBB");
    // A send's checks before the tool leave the ambiguity to it, so it is refused, never thrown.
    expect(await tools(rooms, twins).execute("space_send_to_pane", { room: "Main", pane: "Build", text: "Run the tests for nous_msg:abc" }, ctx)).toMatchObject({ ok: false });
  });
});
