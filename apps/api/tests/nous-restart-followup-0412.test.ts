import { describe, expect, it, vi } from "vitest";
import type { Pane, Room } from "@space/contracts";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";

/** Daily Nous errors 3-4/12 (goal e803a663): space_restart_pane on a CLI that would not stop (Dana 4/12 06:56Z), space_nous_followup with a lone pane (3/12 15:57Z). */
const owner = "user:operator";
const ctx = { owner, turnId: "nous_turn:t0412", callId: "toolu_0412", traceId: "trace:0412" };
const room = (id: string, name: string) => ({ id, name, kind: "WORKSPACE", ownerUserId: owner, archivedAt: null } as unknown as Room);
const pane = (id: string, paneName: string, roomId: string, mode = "TERMINAL") => ({ id, roomId, paneName, title: paneName, mode, terminalRuntimeId: "cli:claude", isClosed: false, cwd: process.cwd() } as unknown as Pane);
const dino = room("room:dino0001", "Dino");
const work = room("room:work0001", "Work");
const dana = pane("pane:dana0001", "Dana", dino.id, "DESIGN");
const tools = (overrides: Partial<NousToolDeps>) => createNousTools({
  world: async () => "world", rooms: async () => [dino, work], listPanes: async (roomId: string) => roomId === dino.id ? [dana] : [],
  inspectPane: async () => ({ text: "", state: "UNKNOWN", sessionId: "session:1", tasks: [] }), allowances: async () => ({ promote: false, warm: false }),
  notifications: { list: async () => [], resolve: async () => true }, paneNotices: {}, ...overrides
} as unknown as NousToolDeps);
const receipt = (detail: string, code?: string) => ({ ok: false, display: "Could not restart Dana", result: JSON.stringify({ status: "UNKNOWN", operationId: "op1",
  results: [{ index: 0, paneId: dana.id, status: "UNKNOWN", detail, evidence: { code } }] }) });

describe("space_restart_pane: a CLI that a forced restart did not replace", () => {
  it("is refused with the next step, never a failed tool", async () => {
    const roomTool = vi.fn(async () => receipt("The CLI still runs.", "CLI_NOT_REPLACED"));
    const out = await tools({ roomTool }).execute("space_restart_pane", { room: "Dino", panes: ["Dana"] }, ctx);
    expect(out).toMatchObject({ ok: false, refused: true });
    expect(out.result).toMatch(/^Restart tried twice \(stop, then forced\).*Dana \(pane:dana0001\): The CLI still runs\..*Do not restart it again\..*space_close_pane.*space_open_panes/);
  });

  it("leaves other incomplete restarts as they were (read, retry once, then close)", async () => {
    const roomTool = vi.fn(async () => receipt("CLI session cli_session:x closed before input could be sent."));
    const out = await tools({ roomTool }).execute("space_restart_pane", { room: "Dino", panes: ["Dana"] }, ctx);
    expect(out.refused).toBeFalsy();
    expect(out.result).toMatch(/^UNKNOWN Dana: CLI session [^\n]*\nRead the pane \(space_read_pane\)/);
  });
});

describe("space_nous_followup: a lone pane name", () => {
  const run = vi.fn(async () => ({ ok: true, display: "done", result: "done" }));
  it("takes the room of the one room holding it", async () => {
    await tools({ followups: { run } } as never).execute("space_nous_followup", { op: "add", note: "Read Dana", pane: "Dana" }, ctx);
    expect(run).toHaveBeenLastCalledWith(owner, expect.objectContaining({ op: "add" }), expect.objectContaining({ paneId: dana.id }));
  });

  it("refuses when several rooms hold it, listing them", async () => {
    run.mockClear();
    const both = async (roomId: string) => [pane(roomId === dino.id ? dana.id : "pane:dana0002", "Dana", roomId)];
    const out = await tools({ followups: { run }, listPanes: both } as never).execute("space_nous_followup", { op: "add", note: "Read Dana", pane: "Dana" }, ctx);
    expect(out).toMatchObject({ ok: false, refused: true, result: expect.stringMatching(/Dana is open in Dino \(room:dino0001\), Work \(room:work0001\)\..*with room/) });
    expect(run).not.toHaveBeenCalled();
  });
});
