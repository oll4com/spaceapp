import { describe, expect, it, vi } from "vitest";
import type { Pane, Room, TaskItem } from "@space/contracts";
import { addReopenTasks, noteWait, onlyDated, reopenObjective, withReopenTasks } from "../src/nous/date-park-reopen.js";
import { createToolKit } from "../src/nous/tool-kit.js";
import { datePark, NOUS_SAVE_REQUEST, nousMemoryOnly } from "../src/nous/save-request.js";

const T0 = Date.parse("2026-12-18T16:00:00.000Z");
const pane = (id: string, title: string) => ({ id, title }) as Pane;

describe("operator 18/12: a pane waiting for a date closes and a task reopens it", () => {
  it("reads the date from Nous's WAITING_DATE check or the plan's waitsOn DATE, only when it is still ahead", () => {
    const at = "2026-12-19T09:00:00.000Z";
    expect(datePark({ verdict: "WAITING_DATE", nextCheckAt: at }, T0)).toBe(at);
    expect(datePark({ verdict: "WAITING_DATE", nextCheckAt: "2026-12-18T15:00:00.000Z" }, T0)).toBeNull();
    expect(datePark({ verdict: "WAITING_OTHER", nextCheckAt: at }, T0)).toBeNull();
    expect(datePark(null, T0, { waitsOn: { kind: "DATE", until: at } })).toBe(at);
    expect(datePark({ verdict: "WAITING_OPERATOR", nextCheckAt: at }, T0, { waitsOn: { kind: "THIRD_PARTY", until: null } })).toBeNull();
  });

  it("adds one ONCE task bound to each closed date-parked pane, none where a scheduled task already reopens it", async () => {
    const added: Array<Record<string, unknown>> = [];
    const existing = { id: "task:old", title: "Daily run", paneId: "pane:kate", status: "OPEN", schedule: { nextRunAt: "2026-12-19T08:00:00.000Z" } } as unknown as TaskItem;
    const tasks = {
      list: async () => [existing],
      add: async (_owner: string, input: Record<string, unknown>) => { added.push(input); return { id: "task:new", title: input.title, schedule: { nextRunAt: (input.schedule as { recurrence: { at: string } }).recurrence.at } } as unknown as TaskItem; },
      update: async () => { throw new Error("unused"); }
    } as never;
    const reopenAt = new Map([["pane:jack", "2026-12-29T00:00:00.000Z"], ["pane:kate", "2026-12-19T09:00:00.000Z"]]);
    const lines = await addReopenTasks(tasks, "user:o", "room:a", [pane("pane:jack", "Jack"), pane("pane:kate", "Kate"), pane("pane:bob", "Bob")], reopenAt);
    expect(added).toEqual([expect.objectContaining({ paneId: "pane:jack", roomId: "room:a", schedule: { recurrence: { kind: "ONCE", at: "2026-12-29T00:00:00.000Z" } } })]);
    expect(lines).toEqual(["Jack: task task:new reopens it at 2026-12-29T00:00:00.000Z.", "Kate: its task \"Daily run\" reopens it at 2026-12-19T08:00:00.000Z."]);
  });

  it("operator 23/12: a pane whose own open task waits on a trigger gets no timed reopen; a finished trigger task does not count", async () => {
    const add = vi.fn(async () => ({ id: "task:new", title: "Reopen" }) as unknown as TaskItem);
    const trigger = (paneId: string, status: string) => ({ id: `task:${paneId}`, title: "Ticket result", paneId, status, trigger: "WEBHOOK", schedule: null }) as unknown as TaskItem;
    const at = "2026-12-29T00:00:00.000Z";
    const lines = await addReopenTasks({ list: async () => [trigger("pane:jack", "OPEN"), trigger("pane:kate", "DONE")], add } as never, "user:o", "room:a",
      [pane("pane:jack", "Jack"), pane("pane:kate", "Kate")], new Map([["pane:jack", at], ["pane:kate", at]]));
    expect(add.mock.calls).toEqual([["user:o", expect.objectContaining({ paneId: "pane:kate" })]]);
    expect(lines[0]).toBe("Jack: its task \"Ticket result\" reopens it when its trigger fires.");
  });

  it("operator 22/12: two panes waiting for the same minute get two tasks (a task is keyed by its objective), each naming its own save", async () => {
    const add = vi.fn(async (_owner: string, input: { objective: string }) => ({ id: "task:new", title: input.objective }));
    const at = "2026-12-29T00:00:00.000Z", panes = [pane("pane:jack", "Jack"), pane("pane:bob", "Bob")];
    await withReopenTasks({ ok: true, display: "Closed", result: "Closed" }, { tasks: { list: async () => [], add }, closeouts: { saveIds: async () => new Map([["pane:jack", "space_memory:1"]]) } } as never,
      "user:o", { id: "room:a" } as Room, panes, new Map(panes.map(({ id }) => [id, at])));
    const [jack, bob] = add.mock.calls.map(([, input]) => input.objective);
    expect(jack).toContain("(space-memory-recall --id space_memory:1) from pane:jack");
    expect(bob).toContain("from pane:bob");
    expect(bob).not.toContain("--id");
  });

  it("recount 23/12: the reopened pane saves by itself after its last report, and the text still counts as a work prompt, not as a save request", () => {
    const text = reopenObjective("2026-12-29T00:00:00.000Z", "pane:jack", "space_memory:1");
    expect(text).toMatch(/report your progress.*After that last report.*space-memory-save/);
    expect([NOUS_SAVE_REQUEST.test(text), nousMemoryOnly(text)]).toEqual([false, false]);
  });

  it("recount 22/12: a done report leaving nothing, newer than the wait, gets no reopen task; an older one, one with work left or an unknown wait does", async () => {
    const waitSet = Date.now(), at = new Date(waitSet + 3_600_000).toISOString();
    const report = (ms: number, left: string[]) => ({ status: "DONE", at: new Date(waitSet + ms).toISOString(), summary: "s", left });
    const reports: Record<string, unknown> = { "pane:ended": report(60_000, []), "pane:rewaits": report(-60_000, []), "pane:left": report(60_000, ["step 3"]), "pane:unknown": report(60_000, []) };
    for (const id of ["pane:ended", "pane:rewaits", "pane:left"]) noteWait(id);
    const add = vi.fn(async (_owner: string, input: { paneId: string }) => ({ id: `task:${input.paneId}` }));
    const checked = vi.fn(async () => ({}));
    const panes = Object.keys(reports).map((id) => pane(id, id));
    const closed = await withReopenTasks({ ok: true, display: "Closed", result: "Closed" }, { tasks: { list: async () => [], add }, paneLastWorkReport: async (_owner: string, id: string) => reports[id], paneWatch: { checked } } as never,
      "user:o", { id: "room:a" } as Room, panes, new Map(panes.map(({ id }) => [id, at])));
    expect(add.mock.calls.map(([, input]) => input.paneId)).toEqual(["pane:rewaits", "pane:left", "pane:unknown"]);
    expect(closed.result).toContain("pane:ended: no reopen task added");
    // Else parkedPastDate lists the finished pane as parked past its date.
    expect(checked).toHaveBeenCalledExactlyOnceWith("user:o", { id: "room:a" }, panes[0], expect.objectContaining({ verdict: "NEEDS_ACTION" }));
  });

  it("operator 23/12: a pane whose own open plan task goes on with the work gets no reopen task; another pane's task, another plan's or a later one does not count", async () => {
    const at = "2026-12-29T00:00:00.000Z", panes = ["cody", "bob", "other", "late", "unread"].map((id) => pane(`pane:${id}`, id));
    const task = (id: string, planId: string, over: object = { trigger: "WEBHOOK" }) => ({ id: `task:${id}`, title: id, planId, paneId: null, status: "OPEN", schedule: null, ...over });
    const makers: Record<string, string[]> = { "task:cody": ["pane:cody"], "task:elsewhere": ["pane:other"], "task:late": ["pane:late"] };
    const add = vi.fn(async (_owner: string, input: { paneId: string }) => ({ id: `task:${input.paneId}` })), checked = vi.fn(async () => ({}));
    const closed = await withReopenTasks({ ok: true, display: "Closed", result: "Closed" }, { paneWatch: { checked }, paneLastWorkReport: async (_owner: string, id: string) => ({ status: "WAITING", at, summary: "s", planId: id === "pane:unread" ? "clipboard:u" : "clipboard:p" }),
      tasks: { add, list: async () => [task("cody", "clipboard:p"), task("elsewhere", "clipboard:q"), task("late", "clipboard:p", { trigger: "SCHEDULE", schedule: { nextRunAt: "2026-12-30T00:00:00.000Z" } }), task("broken", "clipboard:u")] },
      taskMakers: async (id: string) => { if (id === "task:broken") throw new Error("down"); return makers[id] ?? []; } } as never, "user:o", { id: "room:a" } as Room, panes, new Map(panes.map(({ id }) => [id, at])));
    expect(add.mock.calls.map(([, input]) => input.paneId)).toEqual(["pane:bob", "pane:other", "pane:late", "pane:unread"]);
    expect(closed.result).toContain("its own open task task:cody");
    expect(checked).toHaveBeenCalledExactlyOnceWith("user:o", { id: "room:a" }, panes[0], expect.objectContaining({ verdict: "NEEDS_ACTION" }));
  });

  describe("a pane that waits for a date with an unfinished last report", () => {
    const at = new Date(Date.now() + 7_200_000).toISOString(), bob = pane("pane:bob", "Bob");
    const step = { order: 2, title: "Next", status: "PENDING" };
    const plan = (waitsOn: unknown) => ({ id: "clipboard:p", paneId: "pane:bob", source: "PLAN", isCompleted: false, executionStatus: "IN_PROGRESS", steps: [step], waitsOn });
    const deps = (over: { state?: string; queued?: number; plans?: unknown[] } = {}) => ({
      inspectPane: async () => ({ state: over.state ?? "IDLE" }), queuedPrompts: async () => new Map(over.queued ? [["pane:bob", over.queued]] : []), plans: { list: async () => over.plans ?? [] },
      paneLastWorkReport: async () => ({ status: "PROGRESS", at: new Date().toISOString(), summary: "Building" }), paneLastReport: async () => ({ status: "PROGRESS", at: new Date().toISOString(), summary: "Building" }),
      closeouts: { roomCloseouts: async () => [{ pane: bob, state: "idle", since: null, idleMinutes: 5, save: "save not asked", closable: true, skip: null, reopenAt: at }] } }) as never;
    const refused = async (over?: Parameters<typeof deps>[0]) => {
      const kit = createToolKit(deps(over));
      return [Boolean(await kit.openWorkGuard("user:o", "room:a", [bob])), Boolean(await kit.saveToMemoryGuard("user:o", "room:a", [bob]))];
    };
    it("saves and closes when only the date is left, its plan waiting for it too", async () => {
      expect(await refused()).toEqual([false, false]);
      expect(await refused({ plans: [plan({ kind: "DATE", until: at })] })).toEqual([false, false]);
    });
    it("stays open while a turn runs, a prompt is queued or a plan step could run before the date", async () => {
      expect(await refused({ state: "RUNNING" })).toEqual([true, true]);
      expect(await refused({ queued: 1 })).toEqual([true, true]);
      expect(await refused({ plans: [plan(null)] })).toEqual([true, true]);
      expect(await refused({ plans: [plan({ kind: "DATE", until: new Date(Date.now() + 3_600_000).toISOString() })] })).toEqual([true, true]);
    });
    it("stays open when its queue cannot be read", async () => {
      expect((await onlyDated({ ...(deps() as object), queuedPrompts: async () => { throw new Error("down"); } } as never, "user:o", "room:a", [bob], new Map([["pane:bob", at]]))).size).toBe(0);
    });
  });
});
