import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InMemorySpaceStore } from "@space/runtime";
import { reviewAgentTasks } from "../src/task-review.js";
import { createTaskScheduleRunner } from "../src/task-schedules.js";
import { itemActed } from "../src/nous/turn-items.js";

const owner = "user:owner";
const start = Date.parse("2026-12-14T08:00:00.000Z");

describe("daily agent task review (operator 14/12)", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(start); });
  afterEach(() => { vi.useRealTimers(); });

  it("closes fired one-off reminders and lists the rest for Nous with their week of runs", async () => {
    const store = new InMemorySpaceStore();
    const add = (title: string, recurrence: Record<string, unknown>, source: "AGENT" | "MANUAL" = "AGENT") =>
      store.upsertTaskItem({ ownerUserId: owner, title, objective: title, status: "OPEN", source, paneId: null, schedule: { recurrence, timeZone: "UTC" } as never });
    const at = (ms: number) => new Date(ms).toISOString();
    const once = (title: string, source?: "AGENT" | "MANUAL") => add(title, { kind: "ONCE", at: at(start + 60_000) }, source);
    const reminder = once("old reminder"), other = once("other reminder"), sent = once("sent one-off"), mine = once("operator's", "MANUAL");
    const daily = add("daily watch", { kind: "DAILY", time: "09:00" });
    vi.setSystemTime(start + 2 * 60_000);
    for (const task of [reminder, other, mine]) store.claimTaskSchedule(task.id, task.schedule!.nextRunAt!, { nextRunAt: null, outcome: "Reminder due at x.", status: "REMINDER", at: at(start + 60_000) });
    store.claimTaskSchedule(sent.id, sent.schedule!.nextRunAt!, { nextRunAt: null, outcome: "Sent to the CLI at x.", status: "RUNNING", at: at(start + 60_000), typed: true });
    store.claimTaskSchedule(daily.id, daily.schedule!.nextRunAt!, { nextRunAt: at(start + 86_400_000), outcome: "Sent to the CLI at x.", status: "RUNNING", at: at(start + 60_000), typed: true });
    const notice = vi.fn(async () => undefined);
    const now = start + 25 * 3_600_000;
    const result = await reviewAgentTasks({ store, notice } as never, owner, now);
    expect([reminder, other].map((task) => store.getTaskItem(owner, task.id)!.status)).toEqual(["DONE", "DONE"]);
    expect(store.getTaskItem(owner, mine.id)!.status).toBe("OPEN"); // the operator's own tasks are theirs
    expect(store.getTaskItem(owner, sent.id)!.status).toBe("OPEN"); // a typed one-off goes to Nous, never closed unread
    expect(result).toEqual({ closed: 2, listed: 2 });
    const [, key, text] = (notice.mock.calls[0] as unknown) as [string, string, string];
    expect(key).toBe("task-review:2026-12-15");
    expect(text).toContain("Space closed 2 one-off reminder(s)");
    expect(text).toMatch(new RegExp(`\\[${daily.id}\\] "daily watch" · .* · runs in 7 days: 1 RUNNING`));
    expect(text).toContain(`[${sent.id}] "sent one-off"`);
    expect(text).toContain("space-task trigger <task:id>");
    // 14/12 stable: a plain line got NOTHING_NEW; the item holds the turn until a task act names one of the listed tasks.
    expect((notice.mock.calls[0] as unknown[])[4]).toEqual([expect.objectContaining({ key, kind: "TASKS", refs: expect.arrayContaining([daily.id, sent.id]) })]);
    // Operator 15/12: its own Nous turn, never folded into an inbox batch.
    expect((notice.mock.calls[0] as unknown[])[5]).toBe(true);
  });

  it("leaves a reminder that fired less than a day ago and says nothing when nothing is listed", async () => {
    const store = new InMemorySpaceStore();
    const task = store.upsertTaskItem({ ownerUserId: owner, title: "r", objective: "r", status: "OPEN", source: "AGENT", paneId: null,
      schedule: { recurrence: { kind: "ONCE", at: new Date(start + 60_000).toISOString() }, timeZone: "UTC" } as never });
    vi.setSystemTime(start + 2 * 60_000);
    store.claimTaskSchedule(task.id, task.schedule!.nextRunAt!, { nextRunAt: null, outcome: "Reminder due at x.", status: "REMINDER", at: new Date(start + 60_000).toISOString() });
    const notice = vi.fn(async () => undefined);
    expect(await reviewAgentTasks({ store, notice } as never, owner, start + 3_600_000)).toEqual({ closed: 0, listed: 0 });
    expect(store.getTaskItem(owner, task.id)!.status).toBe("OPEN");
    expect(notice).not.toHaveBeenCalled();
  });

  it("moves only by a task change or a follow-up naming the review, not by a text to a pane naming a listed task (stable 14/12 08:01)", () => {
    const item = { key: "task-review:2026-12-14", kind: "TASKS" as const, line: "review", refs: ["task:KTlSN3gryv5K"] };
    const act = (name: string, args: Record<string, unknown>) => ({ name, args, ok: true, subjects: [] });
    expect(itemActed(item, [act("space_send_to_pane", { pane: "Dana", text: "task:KTlSN3gryv5K" })])).toBe(false);
    expect(itemActed(item, [act("space_task_update", { id: "task:KTlSN3gryv5K", status: "ARCHIVED" })])).toBe(true);
    expect(itemActed(item, [act("space_nous_followup", { op: "add", note: "task-review:2026-12-14 all kept" })])).toBe(true);
  });
  it("reviews an owner once a day, across API restarts too (16/12 stable: six reviews in one day, two Nous turns each)", async () => {
    const store = new InMemorySpaceStore();
    store.upsertTaskItem({ ownerUserId: owner, title: "daily watch", objective: "w", status: "OPEN", source: "AGENT", paneId: null,
      schedule: { recurrence: { kind: "DAILY", time: "07:00" }, timeZone: "UTC" } as never });
    let marks: Record<string, string> = {};
    const reviewMarks = { read: async () => ({ ...marks }), write: async (entries: Record<string, string>) => { marks = entries; } };
    const notice = vi.fn(async () => undefined);
    // The occurrence is never claimed, so the task stays due for every runner below.
    const deps = { store: { dueTaskSchedules: (at: string) => store.dueTaskSchedules(at), claimTaskSchedule: async () => null, getPane: async () => { throw new Error("no pane"); },
      getRoom: async () => { throw new Error("no room"); }, listTaskItems: (who: string, query: never) => store.listTaskItems(who, query), listTaskRuns: (who: string, query: never) => store.listTaskRuns(who, query),
      updateTaskItem: (who: string, id: string, patch: never) => store.updateTaskItem(who, id, patch) }, notice, reviewMarks, inspect: vi.fn(), answer: vi.fn(), now: () => Date.now() } as never;
    const reviews = () => notice.mock.calls.filter((call) => String((call as unknown[])[1]).startsWith("task-review:")).length;
    vi.setSystemTime(start + 86_400_000);
    await createTaskScheduleRunner(deps).tick();
    await createTaskScheduleRunner(deps).tick(); // the API restarted the same day
    expect(reviews()).toBe(1);
    vi.setSystemTime(start + 2 * 86_400_000);
    await createTaskScheduleRunner(deps).tick();
    expect(reviews()).toBe(2);
    expect(marks).toEqual({ [owner]: "2026-12-16" });
  });
});
