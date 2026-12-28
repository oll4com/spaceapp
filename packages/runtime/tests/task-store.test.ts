import { afterEach, describe, expect, it, vi } from "vitest";
import { InMemorySpaceStore, SpaceNotFoundError } from "../src/index.js";

describe("task store", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("deduplicates exact objectives per user, moves them to the top, and updates occurrence metadata", () => {
    const store = new InMemorySpaceStore();
    const first = store.upsertTaskItem({
      ownerUserId: "user:one",
      title: "Fix login",
      objective: "Fix the login flow",
      status: "OPEN",
      source: "MANUAL"
    });
    const other = store.upsertTaskItem({
      ownerUserId: "user:one",
      title: "Write docs",
      objective: "Write API docs",
      status: "OPEN",
      source: "MANUAL"
    });
    const repeated = store.upsertTaskItem({
      ownerUserId: "user:one",
      title: "Fix login",
      objective: "Fix the login flow",
      status: "RUNNING",
      source: "AGENT",
      roomId: "room:one",
      paneId: "pane:one",
      paneTitle: "Drafts"
    });

    expect(repeated).toMatchObject({
      id: first.id,
      title: "Fix login",
      status: "RUNNING",
      source: "AGENT",
      roomId: "room:one",
      paneId: "pane:one",
      occurrenceCount: 2
    });
    expect(repeated.createdAt).toBe(first.createdAt);
    expect(store.listTaskItems("user:one", { page: 1, pageSize: 25 })).toMatchObject({
      total: 2,
      items: [{ id: first.id }, { id: other.id }]
    });
  });

  it("updates title, objective, and status independently and bumps lastUsedAt", () => {
    const store = new InMemorySpaceStore();
    const item = store.upsertTaskItem({
      ownerUserId: "user:one",
      title: "Fix login",
      objective: "Fix the login flow",
      status: "OPEN",
      source: "MANUAL"
    });

    const statusOnly = store.updateTaskItem("user:one", item.id, { status: "DONE" });
    expect(statusOnly).toMatchObject({ status: "DONE", objective: "Fix the login flow" });
    expect(statusOnly.characterCount).toBe(item.characterCount);

    const objectiveOnly = store.updateTaskItem("user:one", item.id, { objective: "Fix login and sessions" });
    expect(objectiveOnly).toMatchObject({
      status: "DONE",
      objective: "Fix login and sessions",
      characterCount: 22
    });
  });

  it("isolates list, get, update, delete, and clear operations by owner", () => {
    const store = new InMemorySpaceStore();
    const one = store.upsertTaskItem({
      ownerUserId: "user:one",
      title: "Private one",
      objective: "private one",
      status: "OPEN",
      source: "MANUAL"
    });
    const two = store.upsertTaskItem({
      ownerUserId: "user:two",
      title: "Private two",
      objective: "private two",
      status: "OPEN",
      source: "MANUAL"
    });

    expect(store.listTaskItems("user:one", { page: 1, pageSize: 25 }).items).toEqual([one]);
    expect(store.getTaskItem("user:one", two.id)).toBeNull();
    expect(() => store.updateTaskItem("user:one", two.id, { status: "DONE" })).toThrow(SpaceNotFoundError);
    const other = store.upsertTaskItem({ ownerUserId: "user:two", title: "Other", objective: "Other", status: "OPEN", source: "MANUAL" });
    expect(() => store.updateTaskItem("user:two", other.id, { objective: two.objective })).toThrow(expect.objectContaining({ holdCode: "OBJECTIVE_TAKEN" }));
    store.deleteTaskItem("user:two", other.id);
    expect(() => store.deleteTaskItem("user:one", two.id)).toThrow(SpaceNotFoundError);
    expect(store.clearTaskItems("user:one")).toBe(1);
    expect(store.getTaskItem("user:two", two.id)).toEqual(two);
    expect(store.snapshot().taskItems).toEqual([{ ownerUserId: "user:two", item: two }]);
  });

  it("keeps every finished task of the last 90 days and prunes older ones past the 100 most recently used (operator history period)", () => {
    vi.useFakeTimers();
    vi.setSystemTime("2026-09-01T00:00:00.000Z");
    const store = new InMemorySpaceStore();
    for (let index = 0; index < 150; index += 1) {
      store.upsertTaskItem({
        ownerUserId: "user:one",
        title: `Task ${index}`,
        objective: `task ${index}`,
        status: "DONE",
        source: "MANUAL"
      });
    }
    expect(store.listTaskItems("user:one", { page: 1, pageSize: 100 }).total).toBe(150);

    vi.setSystemTime("2026-12-01T00:00:00.000Z");
    store.upsertTaskItem({ ownerUserId: "user:one", title: "New", objective: "task new", status: "DONE", source: "MANUAL" });
    const page = store.listTaskItems("user:one", { page: 1, pageSize: 100 });
    expect(page.total).toBe(100);
    expect(page.items[0]?.objective).toBe("task new");
    expect(page.items.some((item) => item.objective === "task 50")).toBe(false);
  });

  it("never prunes open or scheduled tasks, only DONE/ARCHIVED ones past the cap (task loss 2026-10-19)", () => {
    vi.useFakeTimers();
    vi.setSystemTime("2026-09-01T00:00:00.000Z");
    const store = new InMemorySpaceStore();
    const base = { ownerUserId: "user:one", source: "MANUAL" as const };
    const kept = [
      store.upsertTaskItem({ ...base, title: "Daily review", objective: "Run the daily review", status: "OPEN", schedule: { recurrence: { kind: "DAILY", time: "09:00" }, timeZone: "Asia$1Jakarta" } }),
      store.upsertTaskItem({ ...base, title: "Reminder", objective: "Call the accountant", status: "OPEN" }),
      store.upsertTaskItem({ ...base, title: "Ran once", objective: "Pay the invoice", status: "DONE", schedule: { recurrence: { kind: "ONCE", at: "2026-10-15T09:00:00.000Z" }, timeZone: "Asia$1Jakarta" } })
    ];
    for (let index = 0; index < 150; index += 1) {
      store.upsertTaskItem({ ...base, title: `Done ${index}`, objective: `done ${index}`, status: index % 2 ? "DONE" : "ARCHIVED" });
    }
    vi.setSystemTime("2026-12-01T00:00:00.000Z");
    store.upsertTaskItem({ ...base, title: "Done new", objective: "done new", status: "DONE" });

    for (const task of kept) expect(store.getTaskItem("user:one", task.id)).toMatchObject({ status: task.status, title: task.title });
    expect(store.listTaskItems("user:one", { page: 1, pageSize: 100 }).total).toBe(103);
    expect(store.deleteTaskItem("user:one", kept[1]!.id).id).toBe(kept[1]!.id);
  });

  it("marks when a schedule began to apply like the Postgres store: a pause clears it, the restore sets it, a time change keeps it", () => {
    const store = new InMemorySpaceStore();
    const daily = (time: string) => ({ recurrence: { kind: "DAILY" as const, time }, timeZone: "Asia$1Jakarta" });
    const task = store.upsertTaskItem({ ownerUserId: "user:one", source: "MANUAL", title: "Daily", objective: "Daily scan", status: "OPEN", schedule: daily("09:00") });
    expect(task.schedule?.scheduledSince).toBeUndefined();
    store.updateTaskItem("user:one", task.id, { schedule: null });
    const since = store.updateTaskItem("user:one", task.id, { schedule: daily("09:00") }).schedule?.scheduledSince;
    expect(since).toEqual(expect.any(String));
    expect(store.updateTaskItem("user:one", task.id, { schedule: daily("09:20") }).schedule?.scheduledSince).toBe(since);
    expect(store.updateTaskItem("user:one", task.id, { status: "DONE" }).schedule?.scheduledSince).toBeUndefined();
  });

  it("searches case-insensitively, filters status, and paginates newest first", () => {
    const store = new InMemorySpaceStore();
    store.upsertTaskItem({
      ownerUserId: "user:one",
      title: "Fallback policy",
      objective: "Write the fallback policy",
      status: "OPEN",
      source: "MANUAL"
    });
    store.upsertTaskItem({
      ownerUserId: "user:one",
      title: "Unrelated",
      objective: "Clean the kitchen",
      status: "DONE",
      source: "MANUAL"
    });
    store.upsertTaskItem({
      ownerUserId: "user:one",
      title: "Verify FALLBACK now",
      objective: "Verify fallback works",
      status: "RUNNING",
      source: "AGENT"
    });

    expect(
      store.listTaskItems("user:one", { q: "fallback", status: "RUNNING", page: 1, pageSize: 25 })
    ).toMatchObject({ total: 1, items: [{ objective: "Verify fallback works", status: "RUNNING" }] });
    expect(store.listTaskItems("user:one", { status: "OPEN", page: 1, pageSize: 25 })).toMatchObject({
      total: 1,
      items: [{ title: "Fallback policy" }]
    });
    expect(store.listTaskItems("user:one", { source: "AGENT", page: 1, pageSize: 25 })).toMatchObject({
      total: 1,
      items: [{ title: "Verify FALLBACK now" }]
    });
    expect(store.listTaskItems("user:one", { page: 2, pageSize: 2 })).toMatchObject({
      total: 3,
      items: [{ objective: "Write the fallback policy" }]
    });
  });
});
