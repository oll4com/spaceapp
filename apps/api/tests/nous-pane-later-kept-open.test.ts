import { describe, expect, it } from "vitest";
import type { Pane } from "@space/contracts";
import { paneLaterHold } from "../src/nous/pane-later-holds.js";
import type { CloseoutSkip } from "../src/nous/save-request.js";
import type { RoomCloseout } from "../src/nous/tool-deps.js";

// 5/12 REVIEW: "need not stay open" refused ~12 times an hour on panes whose save Space itself refuses (operator panes, a due bound task).
const pane = { id: "pane:kate0001", roomId: "room:alex0001", mode: "TERMINAL", isClosed: false } as unknown as Pane;
const args = { verdict: "KEEP_OPEN", note: "Waits for the promote to stable; nothing to do until then." };
const run = (skip: CloseoutSkip | null) => paneLaterHold(args, pane, async () => [], async () => "Send it exactly \"save to memory\"", Date.now(),
  { owner: "user:o", deps: { closeouts: { roomCloseouts: async () => [{ pane, skip } as unknown as RoomCloseout] } } });

describe("space_pane_checked on a pane kept for a later wait", () => {
  it("records the wait when Space itself keeps the pane open, still refuses a pane that can save and close", async () => {
    expect(await run("operator-pane")).toBeNull();
    expect(await run("task")).toBeNull();
    expect((await run(null))?.display).toBe("need not stay open");
    expect((await run("fresh"))?.display).toBe("need not stay open");
  });

  // Audit r2 brief 8: the save step itself refused (last report PROGRESS, no done/failed) must not tell Nous to save and close.
  const held = (saveRefused: boolean, saved: boolean, a: { verdict: string; note: string }) => paneLaterHold(a, pane, async () => [], async () => "Send it exactly \"save to memory\"", Date.now(),
    { owner: "user:o", saveRefused: async () => saveRefused, deps: { closeouts: { roomCloseouts: async () => [], savedUnprompted: async () => new Set(saved ? [pane.id] : []) } } });
  it("records the wait when the pane's own save is refused, still says close when the save is allowed or verified", async () => {
    const promote = { verdict: "WAITING_DATE", note: "Waits on promote to stable." }, task = { verdict: "KEEP_OPEN", note: "Its task is due tomorrow." };
    expect(await held(true, false, promote)).toBeNull();
    expect(await held(true, false, task)).toBeNull();
    expect((await held(false, false, promote))?.display).toBe("need not stay open");
    expect((await held(false, false, task))?.display).toBe("need not stay open for its task");
    expect((await held(true, true, promote))?.result).toContain("close it now");
  });
});

// Findings 9/12 (Bruno/Leo, Bruno/Paul): space_close_pane kept the pane open for its due task, then every KEEP_OPEN wording was refused.
describe("space_pane_checked on a pane close_pane keeps for its due task", () => {
  const dueTask = { id: "task:abc", title: "Daily report", status: "OPEN", paneId: pane.id, schedule: { nextRunAt: new Date(Date.now() + 3_600_000).toISOString() } };
  const check = (tasks: unknown[], note: string) => paneLaterHold({ verdict: "KEEP_OPEN", note, nextCheckInMinutes: 600 }, pane, async () => tasks as never, async () => "save", Date.now(),
    { owner: "user:o", deps: { closeouts: { roomCloseouts: async () => [] } } });
  it("records a later-time note when a task bound to the pane is due, refuses it when none is", async () => {
    expect(await check([dueTask], "Space refused the close for its bound task task:abc.")).toBeNull();
    expect(await check([dueTask], "Space refused the close.")).toBeNull();
    expect((await check([], "Space refused the close."))?.display).toBe("need not stay open");
  });
});

// Operator 15/12 nous_msg:7e13ef86: Felix/Bob and Hugo, their plans' steps still open, were told to save and close after a WAITING_DATE note.
describe("space_pane_checked on a pane whose plan has an open step", () => {
  it("names its next step, never a save or close", async () => {
    const hint = await paneLaterHold({ verdict: "WAITING_DATE", note: "Step 2 waits on ticket ef46 and the promote." }, pane, async () => [], async () => "Send it exactly \"save to memory\"", Date.now(),
      { owner: "user:o", deps: { closeouts: { roomCloseouts: async () => [{ pane, skip: "plan-open" } as unknown as RoomCloseout], savedUnprompted: async () => new Set([pane.id]) } } });
    expect(hint?.display).toBe("has unfinished work");
    expect(hint?.result).toContain("next runnable step");
    expect(hint?.result).not.toMatch(/close it now|and close it once|Send it exactly/);
    expect(await run("plan-open")).toMatchObject({ display: "has unfinished work" });
  });
});
