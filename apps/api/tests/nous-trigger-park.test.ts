import { describe, expect, it, vi } from "vitest";
import { nousSettingsSchema, type ClipboardItem, type Pane, type Room, type TaskItem } from "@space/contracts";
import { InMemoryNousPaneCloseoutsRepository, InMemoryNousPlanMarksRepository } from "@space/db";
import { REOPENS_ON_TRIGGER, triggerParked, withReopenTasks } from "../src/nous/date-park-reopen.js";
import { lateTriggers } from "../src/nous/pane-timeline.js";
import { createStandingOrders } from "../src/nous/standing-orders.js";
import { createToolKit } from "../src/nous/tool-kit.js";

// Operator 24/12 («Ναι σε ολα!!»): a pane with no step of its own that waits for an event saves, closes and goes on when its trigger fires; with no trigger it stays open.
const now = Date.parse("2026-12-24T03:00:00.000Z"), H = 3_600_000;
const ago = (ms: number) => new Date(now - ms).toISOString();
const owner = "user:operator";
const room = { id: "room:bruno0001", name: "Bruno", kind: "WORKSPACE", ownerUserId: owner, order: 1 } as unknown as Room;
const bob = { id: "pane:bob00001", roomId: room.id, paneName: "Bob", title: "Bob", mode: "TERMINAL", terminalRuntimeId: "cli:claude", isClosed: false, createdAt: ago(9 * H), updatedAt: ago(3 * H) } as unknown as Pane;
const plan = (statuses: string[], extra: object = {}) => ({ id: "clipboard:planbob00001", source: "PLAN", title: "Bob's plan", text: "p", paneId: bob.id, executionStatus: "IN_PROGRESS", progressPercentage: 50,
  steps: statuses.map((status, index) => ({ order: index + 1, title: `Step ${index + 1}`, status })), ...extra }) as unknown as ClipboardItem;
const task = (extra: object = {}) => ({ id: "task:event001", title: "After the promote", paneId: bob.id, paneTitle: "Bob", roomId: room.id, planId: null, status: "OPEN", source: "AGENT", trigger: "WEBHOOK", schedule: null, ...extra }) as unknown as TaskItem;
const rearmed = { schedule: { recurrence: { kind: "ONCE", at: ago(2 * H) }, nextRunAt: null, lastRunAt: ago(2 * H) } };
const waits = ["COMPLETED", "BLOCKED"];

describe("a pane that waits for an event its own trigger task watches", () => {
  it("parks only with an armed task of the pane or its plan, no step that can run, no wait on the operator and a waiting or blocked last report", async () => {
    const parked = async (own: ClipboardItem | null, tasks: TaskItem[], status = "WAITING", pane = bob, next: string | null = "task:event001") => (await triggerParked([{ pane, plan: own }], tasks, own ? [own] : [], async () => ({ status, next }))).has(bob.id);
    expect(await parked(plan(waits), [task()])).toBe(true);
    expect(await parked(null, [task()], "BLOCKED")).toBe(true);
    expect(await parked(plan(waits), [task({ paneId: null, planId: "clipboard:planbob00001" })])).toBe(true);
    expect(await parked(plan(waits), [])).toBe(false);
    expect(await parked(plan(waits), [task({ paneId: "pane:other001" })])).toBe(false);
    for (const other of [{ status: "DONE" }, { trigger: "SCHEDULE" }, { schedule: { recurrence: { kind: "ONCE", at: ago(H) }, nextRunAt: ago(0), lastRunAt: null } }]) expect(await parked(plan(waits), [task(other)])).toBe(false);
    expect(await parked(plan(["BLOCKED", "PENDING"]), [task()])).toBe(false);
    expect(await parked(plan(waits, { waitsOn: { kind: "OPERATOR", what: "the code" } }), [task()])).toBe(false);
    for (const status of ["PROGRESS", "DONE", "NEEDS_YOU"]) expect(await parked(plan(waits), [task()], status)).toBe(false);
    expect(await parked(plan(waits), [task()], "WAITING", { ...bob, mode: "MARKETING_COPILOT" } as Pane)).toBe(false);
    // Fired once and waiting again: its ONCE recurrence stays. Only the task the report names counts.
    expect(await parked(plan(waits), [task(rearmed)])).toBe(true);
    for (const next of [null, "after the promote", "task:event002"]) expect(await parked(plan(waits), [task()], "WAITING", bob, next)).toBe(false);
  });

  const closeout = async (tasks: TaskItem[], own: ClipboardItem | null = plan(waits, { waitsOn: { kind: "PROMOTE", what: "the promote", until: null } })) => {
    const report = { id: "r", paneId: bob.id, roomId: room.id, source: "AGENT", status: "WAITING", at: ago(3 * H), summary: "waits for the promote", next: "task:event001", needs: null };
    const orders = createStandingOrders({ closeouts: new InMemoryNousPaneCloseoutsRepository(), marks: new InMemoryNousPlanMarksRepository(), settings: async () => nousSettingsSchema.parse({ enabled: true }), owners: async () => [owner],
      collect: async () => ({ rooms: [{ room, sample: { data: [bob], activity: { [bob.id]: "idle" }, details: { [bob.id]: { since: ago(3 * H) } } } as never }], reports: [report as never], notifications: [], decisions: [], copilotItems: [],
        plans: own ? [own] : [], checks: [{ paneId: bob.id, roomId: room.id, checkedAt: ago(H), verdict: "WAITING_OTHER", note: "promote", nextCheckAt: ago(-H) }], tasks, executions: [], summaries: [] }),
      reportsSince: async () => [], lowToken: async () => false, standing: async () => "STARTED", notice: vi.fn(async () => {}), now: () => now, lastWorkReport: async () => report as never, log: { warn: vi.fn(), info: vi.fn() } as never });
    return (await orders.roomCloseouts(owner))[0]!;
  };

  it("the close guard asks its save and close past Nous's WAITING_OTHER mark, and holds the same pane without the trigger", async () => {
    expect(await closeout([task()])).toMatchObject({ skip: null, reopenAt: REOPENS_ON_TRIGGER });
    expect(await closeout([task()], null)).toMatchObject({ skip: null, reopenAt: REOPENS_ON_TRIGGER });
    expect(await closeout([task(rearmed)])).toMatchObject({ skip: null, reopenAt: REOPENS_ON_TRIGGER });
    expect(await closeout([])).toMatchObject({ skip: "plan-open", reopenAt: null, closable: false });
  });

  it("the save guard passes it, holds it once a plan step can run, and its close adds no second task", async () => {
    const held = async (own: ClipboardItem) => {
      const entry = await closeout([task()]);
      const kit = createToolKit({ paneLastWorkReport: async () => ({ status: "WAITING", at: ago(60_000), summary: "waits" }), paneLastReport: async () => ({ status: "WAITING", at: ago(60_000), summary: "waits" }),
        closeouts: { roomCloseouts: async () => [entry] }, inspectPane: async () => ({ text: "", state: "IDLE", sessionId: "s", tasks: [] }), queuedPrompts: async () => new Map(), plans: { list: async () => [own] } } as never);
      return kit.saveToMemoryGuard(owner, room.id, [bob]);
    };
    expect(await held(plan(waits))).toBeNull();
    const add = vi.fn();
    const closed = await withReopenTasks({ ok: true, display: "Closed", result: "Closed" }, { tasks: { list: async () => [task()], add } } as never, owner, room, [bob], new Map([[bob.id, REOPENS_ON_TRIGGER]]));
    expect(add).not.toHaveBeenCalled();
    expect(closed.result).toContain("goes on with the work when it fires");
  });

  it("names a closed pane whose trigger has not fired a day after Nous closed it and then weekly; never an open one, a fired task or the operator's close", async () => {
    const line = (closedMs: number, extra: { by?: string; open?: boolean; task?: object } = {}) => lateTriggers({ findLatestAuditEvent: async () => ({ createdAt: ago(closedMs), metadata: { closedBy: extra.by ?? "SPACE_CONTROL" } }) } as never,
      [{ room, sample: { data: extra.open ? [bob] : [] } as never }], [task(extra.task)], now);
    expect(await line(25 * H)).toContain('Bob (pane:bob00001) in Bruno: "After the promote" [task:event001], closed 1 d');
    expect(await line(7 * 24 * H + H)).toContain("closed 7 d");
    for (const silent of [line(5 * H), line(27 * H), line(49 * H), line(25 * H, { by: "OPERATOR_UI" }), line(25 * H, { open: true }), line(25 * H, { task: { schedule: { nextRunAt: ago(0) } } })]) expect(await silent).toBeNull();
  });
});
