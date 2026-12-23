// Operator 28/11 09:40 BKK (nous_msg:57f3908d69dd4398a16e20fe «διορθωσε τον κώδικα σου!!»): 11 finished panes Nous tried to close were all
// refused because their last report said waiting / needs a decision or Nous had marked them keep-open itself.
import { describe, expect, it, vi } from "vitest";
import type { Pane, Room } from "@space/contracts";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";

const room = { id: "room:dev", name: "Dev", ownerUserId: "user:operator" } as Room;
const pane = { id: "pane:hugo", roomId: room.id, title: "Hugo", paneName: "Hugo", mode: "TERMINAL", terminalRuntimeId: "cli:claude", isClosed: false } as unknown as Pane;
const ctx = { owner: "user:operator", turnId: "turn:1", callId: "call:1", traceId: "trace:1", toolCalls: 0 };
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const closeouts = (...entries: Array<ReturnType<typeof entry>>) => ({ roomCloseouts: async () => entries, saveRequested: async () => undefined, closed: async () => undefined }) as never;
const entry = (patch: Record<string, unknown> = {}) => ({ pane, state: "idle", since: ago(45), idleMinutes: 45, save: "save not asked", closable: false, skip: null, ...patch });

function tools(report: { status: string; at: string; left?: string[] }, overrides: Partial<NousToolDeps> = {}) {
  const roomTool = vi.fn(async () => ({ ok: true, display: "done", result: "done" }));
  const deps: NousToolDeps = {
    rooms: async () => [room], listPanes: async () => [pane], allowances: async () => ({ promote: false, warm: false }),
    inspectPane: async () => ({ state: "IDLE", sessionId: "sess:1" } as never), roomTool: roomTool as never,
    paneLastWorkReport: async () => ({ ...report, summary: "Waiting for the operator's pick" } as never),
    paneLastReport: async () => ({ ...report, source: "AGENT", summary: "Waiting for the operator's pick", body: null }),
    closeouts: closeouts(entry()),
    ...overrides
  };
  return { run: createNousTools(deps), roomTool };
}
const save = (run: ReturnType<typeof createNousTools>) => run.execute("space_send_to_pane", { room: room.id, panes: ["Hugo"], text: "save to memory" }, ctx as never);
const close = (run: ReturnType<typeof createNousTools>) => run.execute("space_close_pane", { room: room.id, panes: ["Hugo"] }, ctx as never);

describe("a stale waiting / needs-decision / blocked pane is finished (operator 28/11 nous_msg:57f3908d)", () => {
  it.each(["WAITING", "NEEDS_DECISION", "BLOCKED"])("%s idle 10 min: save refused; 45 min with nothing open for the operator: save accepted", async (status) => {
    const fresh = tools({ status, at: ago(10) });
    expect((await save(fresh.run)).ok).toBe(false);
    expect(fresh.roomTool).not.toHaveBeenCalled();
    const stale = tools({ status, at: ago(45) });
    const res = await save(stale.run);
    expect(res.ok, res.result).toBe(true);
    expect(stale.roomTool).toHaveBeenCalled();
  });

  it("the close goes through after the verified save, and stays refused before it", async () => {
    const unsaved = tools({ status: "NEEDS_DECISION", at: ago(45) });
    // 7/12: before the save the close asks it ("save not asked" refused 46 closes 5-7/12) and closes nothing.
    const asked = await close(unsaved.run);
    expect(asked.result).toMatch(/Asked .* to "save to memory": close it \(space_close_pane\) once its save is verified/);
    expect(unsaved.roomTool).not.toHaveBeenCalledWith("close_pane", expect.anything(), expect.anything());
    const saved = tools({ status: "NEEDS_DECISION", at: ago(45) }, { closeouts: closeouts(entry({ save: "save verified mem:1", closable: true })) });
    const res = await close(saved.run);
    expect(res.ok, res.result).toBe(true);
    expect(saved.roomTool).toHaveBeenCalledWith("close_pane", { panes: [pane.id] }, expect.anything());
  });

  it("Nous's own keep-open mark does not hold its later save, and its close passes once the save is verified", async () => {
    const marked = tools({ status: "DONE", at: ago(5), left: [] }, { closeouts: closeouts(entry({ skip: "keep-open" })) });
    expect((await save(marked.run)).ok).toBe(true);
    const saved = tools({ status: "DONE", at: ago(5), left: [] }, { closeouts: closeouts(entry({ skip: "keep-open", save: "save verified mem:1", closable: true })) });
    expect((await close(saved.run)).ok).toBe(true);
  });

  it("a real open operator question, card or browser handoff still keeps it open", async () => {
    const needsYou = tools({ status: "WAITING", at: ago(45) }, { paneNeeds: async () => [{ id: "n1", paneId: pane.id, title: "Pick a route" }] as never,
      closeouts: closeouts(entry({ save: "save verified mem:1", closable: true })) });
    expect((await close(needsYou.run)).result).toMatch(/needs-you requests wait/);
    for (const skip of ["awaits-operator", "waiting-operator", "browser-held"]) {
      const held = tools({ status: "WAITING", at: ago(45) }, { closeouts: closeouts(entry({ skip })) });
      expect((await save(held.run)).result, skip).toMatch(/kept open/);
      expect(held.roomTool).not.toHaveBeenCalled();
    }
  });
});

// 4/12 09:05Z Bruno Nik/Hugo/Iris: one pane's due task refused the whole close, then each call named one more blocker.
describe("a pane with a task due skips only itself in a close", () => {
  it("closes the other panes and names the task that keeps one open", async () => {
    const iris = { ...pane, id: "pane:iris", title: "Iris", paneName: "Iris" } as unknown as Pane;
    const task = { id: "task:due1", title: "Daily check", status: "SCHEDULED", paneId: iris.id, schedule: { nextRunAt: new Date(Date.now() + 60_000).toISOString() } };
    const f = tools({ status: "DONE", at: ago(45) }, { listPanes: async () => [pane, iris], tasks: { list: async () => [task] } as never,
      closeouts: closeouts(entry({ save: "save verified mem:1", closable: true }), entry({ pane: iris, save: "save verified mem:2", closable: true })) });
    const res = await f.run.execute("space_close_pane", { room: room.id, panes: ["Hugo", "Iris"] }, ctx as never);
    expect(res.ok, res.result).toBe(true);
    expect(res.result).toContain("task:due1");
    expect(f.roomTool).toHaveBeenCalledTimes(1);
    expect(f.roomTool).toHaveBeenCalledWith("close_pane", { panes: [pane.id] }, expect.anything());
    const alone = await f.run.execute("space_close_pane", { room: room.id, panes: ["Iris"] }, ctx as never);
    expect(alone).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("task:due1") });
    expect(f.roomTool).toHaveBeenCalledTimes(1);
  });
});

// Process audit brief 4 (notification:5b4caa4b, Emma's GitHub 2FA card answered «Go now», 132 refusals in 48h): an answered ask or one whose pane closed waits on no one.
describe("space_resolve_notification closes an answered or closed-pane NEEDS_YOU", () => {
  const asked = ago(60);
  const card = (patch: Record<string, unknown> = {}) => ({ id: "notification:5b4caa4b", ownerUserId: ctx.owner, status: "READ", kind: "NEEDS_YOU", source: "AGENT", severity: "ATTENTION",
    title: "Emma needs you", body: "GitHub oll4com 2FA: handoff browser_handoff:rFSDblFD9KyL expired 14:11Z untaken", paneId: pane.id, roomId: room.id,
    dedupeKey: `agent:needs-you:${pane.id}`, payload: { ask: { question: "Approve the GitHub 2FA", answer: { kind: "PANE" } } }, link: {}, createdAt: asked, updatedAt: asked, ...patch });
  const run = (item: ReturnType<typeof card>, panes: Pane[] = [pane]) => {
    const resolve = vi.fn(async () => true);
    const t = createNousTools({ rooms: async () => [room], listPanes: async () => panes, listConversation: async () => [],
      paneLastReport: async () => ({ status: "NEEDS_YOU", at: asked, summary: "2FA" }), notifications: { list: async () => [item], get: async () => item, resolve } } as unknown as NousToolDeps);
    return { resolve, res: t.execute("space_resolve_notification", { notification: item.id, reason: "cause gone" }, ctx as never) };
  };

  it("stays while unanswered on an open pane; ask.answer's routing is no answer", async () => {
    const { res, resolve } = run(card());
    expect(await res).toMatchObject({ ok: false, refused: true });
    expect(resolve).not.toHaveBeenCalled();
  });

  it("closes once the operator answered it (payload.answer)", async () => {
    const { res, resolve } = run(card({ payload: { ask: { question: "Approve the GitHub 2FA", answer: { kind: "PANE" } }, answer: { text: "Go now", at: asked, routed: "PANE" } } }));
    expect(await res).toMatchObject({ ok: true, display: "Closed a notification" });
    expect(resolve).toHaveBeenCalled();
  });

  it("closes when its own pane is closed, but a carried card (no paneId, closed-pane key) stays", async () => {
    const closedPane = { ...pane, isClosed: true } as unknown as Pane;
    expect(await run(card(), [closedPane]).res).toMatchObject({ ok: true, display: "Closed a notification" });
    expect(await run(card({ paneId: null, dedupeKey: `nous:closed-pane:${pane.id}` }), [closedPane]).res).toMatchObject({ ok: false, refused: true });
  });
});
