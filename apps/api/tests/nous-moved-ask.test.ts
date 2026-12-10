// engproj:TIychXEfxk_P (8/12 notification:eafd7da6): Dino's AWS MFA ask stayed open after Alex did the work, and its pane could not close.
import { describe, expect, it, vi } from "vitest";
import type { Pane, Room } from "@space/contracts";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";

const room = { id: "room:dev", name: "Dev", ownerUserId: "user:operator" } as Room;
const dino = { id: "pane:dino0001", roomId: room.id, title: "Dino", paneName: "Dino", mode: "TERMINAL", terminalRuntimeId: "cli:claude", isClosed: false } as unknown as Pane;
const ctx = { owner: "user:operator", turnId: "turn:1", callId: "call:1", traceId: "trace:1", toolCalls: 0 };
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const card = { id: "notification:eafd7da60aa94f3787b5936a", ownerUserId: ctx.owner, status: "OPEN", kind: "NEEDS_YOU", source: "AGENT", severity: "ATTENTION",
  title: "Dino needs you", body: "Send the AWS MFA code for the console sign-in", paneId: dino.id, roomId: room.id, dedupeKey: `agent:needs-you:${dino.id}`,
  payload: { ask: { question: "AWS MFA code", answer: { kind: "PANE" } } }, link: {}, createdAt: ago(10), updatedAt: ago(10) };
const alexReport = (status: string) => ({ id: "report:alex1", status, at: ago(20), summary: "Bedrock quota raised via CloudShell; AWS Support case 179674022400963" });

function setup(status = "DONE") {
  const resolve = vi.fn(async () => true), save = vi.fn(async () => ({ id: "mem:1" }));
  const roomTool = vi.fn(async () => ({ ok: true, display: "Closed", result: "Closed" }));
  const t = createNousTools({ rooms: async () => [room], listPanes: async () => [dino], listConversation: async () => [], inspectPane: async () => ({ state: "IDLE" }),
    roomTool, memory: { save }, allowances: async () => ({ promote: false, warm: false }),
    findReport: async (_o: string, id: string, where: { paneId: string | null }) => where.paneId === "pane:alex0001" && id === "report:alex1" ? alexReport(status) : null,
    paneLastReport: async (_o: string, paneId: string) => paneId === "pane:alex0001" ? { ...alexReport(status), source: "AGENT" } : { status: "NEEDS_YOU", at: ago(10), summary: "MFA", source: "AGENT" },
    notifications: { list: async () => [card], get: async () => card, resolve } } as unknown as NousToolDeps);
  const run = (args: Record<string, unknown>) => t.execute("space_resolve_notification", { notification: card.id, ...args }, ctx as never);
  return { run, resolve, roomTool, save, t };
}

describe("a needs-you card whose work moved to another pane", () => {
  it("a code ask still stays on a bare reason, and on a pane whose report does not carry the work", async () => {
    expect(await setup().run({ reason: "work moved elsewhere, no MFA needed" })).toMatchObject({ ok: false, refused: true });
    const failed = setup("FAILED");
    expect(await failed.run({ reason: "moved to pane:alex0001", report: "report:alex1" })).toMatchObject({ ok: false, refused: true });
    expect(failed.resolve).not.toHaveBeenCalled();
  });

  it("closes when the reason names the other pane and its done report", async () => {
    const f = setup();
    const res = await f.run({ reason: "moved to pane:alex0001: quota work done via CloudShell", report: "report:alex1" });
    expect(res).toMatchObject({ ok: true, display: "Closed a notification" });
    expect(res.result).toContain("pane:alex0001");
    expect(f.resolve).toHaveBeenCalled();
  });

  it("its own pane closes with moved naming the carrying pane, saving its report first", async () => {
    const f = setup("STARTED");
    const res = await f.t.execute("space_close_pane", { room: room.id, panes: ["Dino"], moved: "pane:alex0001 (Alex)" }, ctx as never);
    expect(res.ok, res.result).toBe(true);
    expect(f.save).toHaveBeenCalledWith(expect.objectContaining({ body: expect.stringContaining("its work moved to: pane:alex0001") }), expect.any(String));
    expect(f.roomTool).toHaveBeenCalledWith("close_pane", { panes: [dino.id] }, expect.anything());
  });
});
