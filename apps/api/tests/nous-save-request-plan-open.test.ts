import { describe, expect, it, vi } from "vitest";
import type { Pane, Room } from "@space/contracts";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";
import { closeoutSkipReason } from "../src/nous/standing-orders.js";
import type { BoardPaneInput } from "../src/nous/pane-board.js";

// Operator 15/12 nous_msg:7e13ef86: no "save to memory" for a pane whose plan (Hugo: clipboard:DRPk21upxlq0, step 8 waiting on a ticket) still has open steps.
// Operator 18/12 16:45Z: a WAITING_DATE mark now closes it (its reopen task brings it back), so the held pane here carries Nous's KEEP_OPEN mark.
const owner = "user:operator";
const ctx = { owner, turnId: "nous_turn:t1", callId: "toolu_1", traceId: "trace:1" };
const room = { id: "room:felix001", name: "Felix", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null } as unknown as Room;
const hugo = { id: "pane:hugo0001", roomId: room.id, paneName: "Hugo", title: "Hugo", mode: "TERMINAL", terminalRuntimeId: "cli:codex", isClosed: false, updatedAt: "2026-12-15T01:00:00.000Z" } as unknown as Pane;
const now = Date.parse("2026-12-15T02:00:00.000Z");
const plan = { id: "clipboard:DRPk21upxlq0", source: "PLAN", title: "Hugo plan", paneId: hugo.id, executionStatus: "IN_PROGRESS", progressPercentage: 45,
  steps: ["COMPLETED", "BLOCKED", "IN_PROGRESS", "PENDING"].map((status, index) => ({ order: index + 1, title: `Step ${index + 1}`, status })) };
const input = { pane: hugo, room, state: "done", report: { status: "DONE", source: "AGENT", at: "2026-12-15T01:00:00.000Z", summary: "Step 7 done.", body: null },
  plan, decisions: [], copilotItems: [], notifications: [],
  check: { verdict: "KEEP_OPEN", nextCheckAt: "2026-12-15T03:00:00.000Z", note: "Step 8 waits on ticket ac56." } } as unknown as BoardPaneInput;

describe("the save guard on a pane whose plan has open steps", () => {
  it("reads it plan-open, even saved under Nous's KEEP_OPEN mark, and refuses its save", async () => {
    const skip = closeoutSkipReason(input, { since: () => "2026-12-15T01:00:00.000Z", tasks: [], executions: [], summaries: [], now, finishedAfterMs: 30 * 60_000, saved: () => true } as never);
    expect(skip).toBe("plan-open");
    const roomTool = vi.fn(async (name: string) => ({ ok: true, display: `ran ${name}`, result: `ran ${name}` }));
    const tools = createNousTools({ rooms: async () => [room], listPanes: async () => [hugo], roomTool, inspectPane: async () => ({ text: "", state: "IDLE", sessionId: "session:1", tasks: [] }),
      notifications: { list: async () => [], resolve: async () => true },
      closeouts: { saveRequested: vi.fn(async () => {}), closed: vi.fn(async () => {}), roomCloseouts: async () => [{ pane: hugo, state: "done", since: "2026-12-15T01:00:00.000Z", idleMinutes: 60, save: "save not asked", closable: false, skip }] } } as unknown as NousToolDeps);
    expect(await tools.execute("space_send_to_pane", { room: "Felix", panes: ["Hugo"], text: "save to memory" }, ctx)).toMatchObject({ refused: true, result: expect.stringContaining("Hugo is kept open (plan-open:") });
    expect(roomTool).not.toHaveBeenCalled();
  });
});
