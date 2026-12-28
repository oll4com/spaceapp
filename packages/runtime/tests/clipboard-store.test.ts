import { afterEach, describe, expect, it, vi } from "vitest";
import { InMemorySpaceStore, SpaceConflictError, SpaceNotFoundError } from "../src/index.js";

describe("clipboard store", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("deduplicates exact text per user, moves it to the top, and updates occurrence metadata", () => {
    const store = new InMemorySpaceStore();
    const first = store.upsertClipboardItem({ ownerUserId: "user:one", text: "same text", source: "COPY" });
    const other = store.upsertClipboardItem({ ownerUserId: "user:one", text: "other text", source: "COPY" });
    const repeated = store.upsertClipboardItem({
      ownerUserId: "user:one",
      text: "same text",
      source: "PASTE",
      roomId: "room:one",
      paneId: "pane:one",
      paneTitle: "Drafts"
    });

    expect(repeated).toMatchObject({
      id: first.id,
      text: "same text",
      source: "PASTE",
      roomId: "room:one",
      paneId: "pane:one",
      occurrenceCount: 2
    });
    expect(repeated.createdAt).toBe(first.createdAt);
    expect(store.listClipboardItems("user:one", { page: 1, pageSize: 25 })).toMatchObject({
      total: 2,
      items: [{ id: first.id }, { id: other.id }]
    });
  });

  it("treats whitespace and case differences as distinct exact clips", () => {
    const store = new InMemorySpaceStore();
    store.upsertClipboardItem({ ownerUserId: "user:one", text: "Alpha", source: "COPY" });
    store.upsertClipboardItem({ ownerUserId: "user:one", text: "alpha", source: "COPY" });
    store.upsertClipboardItem({ ownerUserId: "user:one", text: " Alpha ", source: "COPY" });

    expect(store.listClipboardItems("user:one", { page: 1, pageSize: 25 }).total).toBe(3);
  });

  it("isolates list, get, delete, and clear operations by owner", () => {
    const store = new InMemorySpaceStore();
    const one = store.upsertClipboardItem({ ownerUserId: "user:one", text: "private one", source: "MANUAL_NOTE" });
    const two = store.upsertClipboardItem({ ownerUserId: "user:two", text: "private two", source: "MANUAL_NOTE" });

    expect(store.listClipboardItems("user:one", { page: 1, pageSize: 25 }).items).toEqual([one]);
    expect(store.getClipboardItem("user:one", two.id)).toBeNull();
    expect(() => store.deleteClipboardItem("user:one", two.id)).toThrow(SpaceNotFoundError);
    expect(store.clearClipboardItems("user:one")).toBe(1);
    expect(store.getClipboardItem("user:two", two.id)).toEqual(two);
    expect(store.snapshot().clipboardItems).toEqual([
      { ownerUserId: "user:two", item: two }
    ]);
  });

  it("keeps every clip of the last 90 days and prunes older ones past the 100 most recently used (operator history period)", () => {
    vi.useFakeTimers();
    vi.setSystemTime("2026-09-01T00:00:00.000Z");
    const store = new InMemorySpaceStore();
    for (let index = 0; index < 150; index += 1) {
      store.upsertClipboardItem({ ownerUserId: "user:one", text: `clip ${index}`, source: "COPY" });
    }
    expect(store.listClipboardItems("user:one", { page: 1, pageSize: 100 }).total).toBe(150);

    vi.setSystemTime("2026-12-01T00:00:00.000Z");
    store.upsertClipboardItem({ ownerUserId: "user:one", text: "clip new", source: "COPY" });

    const page = store.listClipboardItems("user:one", { page: 1, pageSize: 100 });
    expect(page.total).toBe(100);
    expect(page.items[0]?.text).toBe("clip new");
    expect(page.items.some((item) => item.text === "clip 50")).toBe(false);
  });

  it("drops a clip with a credential as soon as it falls past the newest 100, never a plan or an ordinary clip", () => {
    const store = new InMemorySpaceStore();
    const plan = store.upsertClipboardItem({ ownerUserId: "user:one", text: "plan with sk-fake0000fake", source: "PLAN", title: "Plan", minimumModel: "claude-opus-5-5" });
    const secret = store.upsertClipboardItem({ ownerUserId: "user:one", text: "key sk-fake1111fake", source: "COPY" });
    for (let index = 0; index < 99; index += 1) store.upsertClipboardItem({ ownerUserId: "user:one", text: `clip ${index}`, source: "COPY" });
    expect(store.getClipboardItem("user:one", secret.id)).not.toBeNull();
    for (let index = 99; index < 110; index += 1) store.upsertClipboardItem({ ownerUserId: "user:one", text: `clip ${index}`, source: "COPY" });
    expect(store.getClipboardItem("user:one", secret.id)).toBeNull();
    expect(store.getClipboardItem("user:one", plan.id)).not.toBeNull();
    expect(store.listClipboardItems("user:one", { page: 1, pageSize: 100, source: "COPY" }).total).toBe(110);
  });

  it("prunes only COPY/PASTE: plans and notes survive the cap and a paste of their text (clipboard loss 2026-10-19)", () => {
    vi.useFakeTimers();
    vi.setSystemTime("2026-09-01T00:00:00.000Z");
    const store = new InMemorySpaceStore();
    const kept = [
      store.upsertClipboardItem({ ownerUserId: "user:one", text: "plan body", source: "PLAN", title: "Plan", minimumModel: "claude-opus-5-5" }),
      store.upsertClipboardItem({ ownerUserId: "user:one", text: "manual note", source: "MANUAL_NOTE" }),
      store.upsertClipboardItem({ ownerUserId: "user:one", text: "agent note", source: "AGENT_NOTE" })
    ];
    for (let index = 0; index < 150; index += 1) {
      store.upsertClipboardItem({ ownerUserId: "user:one", text: `clip ${index}`, source: index % 2 ? "COPY" : "PASTE" });
    }
    for (const item of kept) store.upsertClipboardItem({ ownerUserId: "user:one", text: item.text, source: "PASTE" });
    for (let index = 150; index < 300; index += 1) {
      store.upsertClipboardItem({ ownerUserId: "user:one", text: `clip ${index}`, source: "COPY" });
    }
    vi.setSystemTime("2026-12-01T00:00:00.000Z");
    store.upsertClipboardItem({ ownerUserId: "user:one", text: "clip new", source: "COPY" });

    for (const item of kept) {
      expect(store.getClipboardItem("user:one", item.id)).toMatchObject({ source: item.source, title: item.title });
    }
    expect(store.listClipboardItems("user:one", { page: 1, pageSize: 100, source: "COPY" }).total).toBe(100);
    expect(store.listClipboardItems("user:one", { page: 1, pageSize: 100 }).total).toBe(103);
    expect(store.deleteClipboardItem("user:one", kept[0]!.id).id).toBe(kept[0]!.id);
  });

  it("edits a note's text in place: id, source, room, pane and created time stay; plans and clips do not change here", () => {
    const store = new InMemorySpaceStore();
    const note = store.upsertClipboardItem({ ownerUserId: "user:one", text: "agent note", source: "AGENT_NOTE", roomId: "room:one", paneId: "pane:one", paneTitle: "Bob" });
    const copy = store.upsertClipboardItem({ ownerUserId: "user:one", text: "copied", source: "COPY" });
    const plan = store.upsertClipboardItem({ ownerUserId: "user:one", text: "plan body", source: "PLAN", title: "Plan", minimumModel: "claude-opus-5-5" });

    const edited = store.updateClipboardNoteText("user:one", note.id, "agent note, edited");
    expect(edited).toMatchObject({ id: note.id, source: "AGENT_NOTE", text: "agent note, edited", roomId: "room:one", paneId: "pane:one", paneTitle: "Bob", createdAt: note.createdAt });
    expect(store.upsertClipboardItem({ ownerUserId: "user:one", text: "agent note, edited", source: "PASTE" }).id).toBe(note.id);
    expect(() => store.updateClipboardNoteText("user:one", note.id, "copied")).toThrow(SpaceConflictError);
    expect(() => store.updateClipboardNoteText("user:one", plan.id, "x")).toThrow(SpaceNotFoundError);
    expect(() => store.updateClipboardNoteText("user:one", copy.id, "x")).toThrow(SpaceNotFoundError);
    expect(() => store.updateClipboardNoteText("user:two", note.id, "x")).toThrow(SpaceNotFoundError);
    expect(store.listClipboardItems("user:one", { page: 1, pageSize: 100 }).total).toBe(3);
  });

  it("searches case-insensitively, filters sources, and paginates newest first", () => {
    const store = new InMemorySpaceStore();
    store.upsertClipboardItem({ ownerUserId: "user:one", text: "Fallback policy", source: "COPY" });
    store.upsertClipboardItem({ ownerUserId: "user:one", text: "Unrelated", source: "PASTE" });
    store.upsertClipboardItem({ ownerUserId: "user:one", text: "Verify FALLBACK now", source: "AGENT_NOTE" });

    expect(
      store.listClipboardItems("user:one", { q: "fallback", source: "AGENT_NOTE", page: 1, pageSize: 25 })
    ).toMatchObject({ total: 1, items: [{ text: "Verify FALLBACK now", source: "AGENT_NOTE" }] });
    expect(store.listClipboardItems("user:one", { page: 2, pageSize: 2 })).toMatchObject({
      total: 3,
      items: [{ text: "Fallback policy" }]
    });
  });

  it("stores full-size plans with a title and lists them by the PLAN source", () => {
    const store = new InMemorySpaceStore();
    const planText = "x".repeat(100_000);
    const plan = store.upsertClipboardItem({
      ownerUserId: "user:one",
      text: planText,
      source: "PLAN",
      title: "Rollout plan",
      minimumModel: "gpt-5.6-sol"
    });

    expect(plan).toMatchObject({ source: "PLAN", title: "Rollout plan", characterCount: 100_000, minimumModel: "gpt-5.6-sol" });
    const listed = store.listClipboardItems("user:one", { source: "PLAN", page: 1, pageSize: 25 }).items;
    expect(listed).toEqual([plan]);
    expect(store.listClipboardItems("user:one", { source: "AGENT_NOTE", page: 1, pageSize: 25 }).items).toEqual([]);
  });

  it("lists only the plans bound to a pane when paneId is given", () => {
    const store = new InMemorySpaceStore();
    const bound = store.upsertClipboardItem({ ownerUserId: "user:one", text: "bound plan", source: "PLAN", title: "Bound", minimumModel: "gpt-5.6-sol", paneId: "pane:bob1234" });
    store.upsertClipboardItem({ ownerUserId: "user:one", text: "other plan", source: "PLAN", title: "Other", minimumModel: "gpt-5.6-sol", paneId: "pane:dana1234" });
    const completed = store.setClipboardItemCompleted("user:one", bound.id, true);
    expect(store.listClipboardItems("user:one", { source: "PLAN", includeCompleted: true, paneId: "pane:bob1234", page: 1, pageSize: 1 }).items).toEqual([completed]);
    expect(store.listClipboardItems("user:one", { source: "PLAN", includeCompleted: false, paneId: "pane:bob1234", page: 1, pageSize: 1 }).items).toEqual([]);
    expect(store.listClipboardItems("user:two", { source: "PLAN", includeCompleted: true, paneId: "pane:bob1234", page: 1, pageSize: 1 }).items).toEqual([]);
  });

  it("counts a plan closed at 100% with a step not completed or failed as unfinished, like the Postgres store", () => {
    const store = new InMemorySpaceStore();
    const plan = (text: string) => store.upsertClipboardItem({ ownerUserId: "user:one", text, source: "PLAN", title: text, minimumModel: "gpt-5.6-sol" });
    const step = (order: number, status: "COMPLETED" | "FAILED" | "PENDING") =>
      ({ id: `s${order}`, order, title: `Step ${order}`, status, progress: 0, agent: null, notes: null, proof: null, startedAt: null, completedAt: null });
    const left = plan("work left");
    store.updateClipboardItemProgress("user:one", left.id, { progressPercentage: 100, steps: [step(1, "COMPLETED"), step(2, "COMPLETED")] });
    // A step reopened on an already-closed plan stays open.
    store.updateClipboardItemProgress("user:one", left.id, { stepUpdate: { stepIdOrOrder: 2, status: "PENDING" } });
    const dropped = plan("only dropped steps");
    store.updateClipboardItemProgress("user:one", dropped.id, { progressPercentage: 100, steps: [step(1, "COMPLETED"), step(2, "FAILED")] });
    expect(store.listClipboardItems("user:one", { unfinished: true, page: 1, pageSize: 25 }).items.map((item) => item.id)).toEqual([left.id]);
  });

  it("closes a plan at 100% once its last open step is CANCELLED, and keeps that step cancelled", () => {
    const store = new InMemorySpaceStore();
    const step = (order: number, status: "COMPLETED" | "PENDING") =>
      ({ id: `s${order}`, order, title: `Step ${order}`, status, progress: 0, agent: null, notes: null, proof: null, startedAt: null, completedAt: null });
    const plan = store.upsertClipboardItem({ ownerUserId: "user:one", text: "dropped work", source: "PLAN", title: "dropped work", minimumModel: "gpt-5.6-sol" });
    store.updateClipboardItemProgress("user:one", plan.id, { steps: [step(1, "COMPLETED"), step(2, "PENDING")] });
    const closed = store.updateClipboardItemProgress("user:one", plan.id, { stepUpdate: { stepIdOrOrder: 2, status: "CANCELLED", notes: "superseded" } });
    expect(closed).toMatchObject({ isCompleted: true, progressPercentage: 100, executionStatus: "COMPLETED" });
    expect(closed.steps?.[1]).toMatchObject({ status: "CANCELLED", progress: 0, notes: "superseded", completedAt: null });
    expect(store.listClipboardItems("user:one", { unfinished: true, page: 1, pageSize: 25 }).items).toEqual([]);
  });

  it("refuses an unknown step reference instead of appending a junk step (plan clipboard:8KybGR6f9Ms5, 10/12)", () => {
    const store = new InMemorySpaceStore();
    const steps = [1, 2, 3, 4, 5].map((order) => ({ id: `s${order}`, order, title: `Step ${order}`, status: "PENDING" as const, progress: 0, agent: null, notes: null, proof: null, startedAt: null, completedAt: null }));
    const plan = store.upsertClipboardItem({ ownerUserId: "user:one", text: "five steps", source: "PLAN", title: "five steps", minimumModel: "gpt-5.6-sol" });
    store.updateClipboardItemProgress("user:one", plan.id, { steps });
    for (const ref of ['{"status": "COMPLETED", "step": "5"}', 9, "nope"]) {
      expect(() => store.updateClipboardItemProgress("user:one", plan.id, { stepUpdate: { stepIdOrOrder: ref, status: "COMPLETED" } }))
        .toThrow(/has no step .*its steps are 1 \(id s1\), .*5 \(id s5\)\. Add new steps with addSteps/);
    }
    expect(store.getClipboardItem("user:one", plan.id)?.steps?.map((step) => step.status)).toEqual(["PENDING", "PENDING", "PENDING", "PENDING", "PENDING"]);
    expect(store.updateClipboardItemProgress("user:one", plan.id, { stepUpdate: { stepIdOrOrder: "5", status: "COMPLETED" } }).steps?.[4]?.status).toBe("COMPLETED");
  });

  it("closes the open steps of a plan that closes, unless the plan is parked", () => {
    const store = new InMemorySpaceStore();
    const plan = (text: string) => store.upsertClipboardItem({ ownerUserId: "user:one", text, source: "PLAN", title: text, minimumModel: "gpt-5.6-sol" });
    const step = (order: number, status: "COMPLETED" | "FAILED" | "PENDING" | "IN_PROGRESS") =>
      ({ id: `s${order}`, order, title: `Step ${order}`, status, progress: 0, agent: null, notes: null, proof: null, startedAt: null, completedAt: null });
    const statuses = (id: string) => store.getClipboardItem("user:one", id)?.steps?.map((item) => item.status);
    const viaProgress = plan("closed by progress");
    store.updateClipboardItemProgress("user:one", viaProgress.id, { progressPercentage: 50, steps: [step(1, "COMPLETED"), step(2, "IN_PROGRESS"), step(3, "FAILED")] });
    store.updateClipboardItemProgress("user:one", viaProgress.id, { progressPercentage: 100 });
    expect(statuses(viaProgress.id)).toEqual(["COMPLETED", "COMPLETED", "FAILED"]);
    const viaCheckbox = plan("closed by checkbox");
    store.updateClipboardItemProgress("user:one", viaCheckbox.id, { progressPercentage: 40, steps: [step(1, "PENDING")] });
    expect(store.setClipboardItemCompleted("user:one", viaCheckbox.id, true).steps?.[0]).toMatchObject({ status: "COMPLETED", progress: 100 });
    const parked = plan("parked");
    store.updateClipboardItemProgress("user:one", parked.id, { progressPercentage: 40, steps: [step(1, "PENDING")] });
    store.updateClipboardItemProgress("user:one", parked.id, { parked: { reason: "Waits on the operator", since: "2026-11-22T00:00:00.000Z", conditions: [{ who: "OPERATOR", what: "Approve" }] } as never });
    expect(store.setClipboardItemCompleted("user:one", parked.id, true).steps?.[0]?.status).toBe("PENDING");
    const updatedParked = store.updateClipboardItemProgress("user:one", parked.id, { executionStatus: "COMPLETED", progressPercentage: 100 });
    expect(updatedParked.progressPercentage).toBe(0);
  });

  it("operator 23/12: a plan with a dated check ahead stays open and names its task, until the task is over", () => {
    const store = new InMemorySpaceStore(), owner = "user:one";
    const plan = store.upsertClipboardItem({ ownerUserId: owner, text: "the plan", source: "PLAN", title: "Plan", minimumModel: "gpt-5.6-sol" });
    const at = new Date(Date.now() + 86_400_000).toISOString();
    const task = store.upsertTaskItem({ ownerUserId: owner, title: "Check the refresh", objective: "check", status: "OPEN", source: "AGENT", planId: plan.id, schedule: { recurrence: { kind: "ONCE", at }, timeZone: "UTC" } });
    // Without a date, or of another plan: it holds nothing.
    store.upsertTaskItem({ ownerUserId: owner, title: "No date", objective: "no date", status: "OPEN", source: "AGENT", planId: plan.id });
    const step = { id: "s1", order: 1, title: "Build", status: "COMPLETED" as const, progress: 100, agent: null, notes: null, proof: null, startedAt: null, completedAt: null };
    const held = store.updateClipboardItemProgress(owner, plan.id, { steps: [step], progressPercentage: 100, executionStatus: "COMPLETED" });
    expect(held).toMatchObject({ isCompleted: false, executionStatus: "IN_PROGRESS", progressPercentage: 50, waitsOn: { kind: "DATE", until: at } });
    expect(held.steps).toMatchObject([{ id: "s1", status: "COMPLETED" }, { id: task.id, order: 2, status: "BLOCKED", title: expect.stringContaining(task.id) }]);
    // Closing its step early, or the plan's checkbox, does not get around the date; the step is not added twice.
    expect(store.updateClipboardItemProgress(owner, plan.id, { stepUpdate: { stepIdOrOrder: 2, status: "COMPLETED" } }).steps).toMatchObject([{ status: "COMPLETED" }, { status: "BLOCKED", progress: 0 }]);
    expect(() => store.setClipboardItemCompleted(owner, plan.id, true)).toThrow(task.id);
    // Space parks a plan that waits on a date: parked, it is held the same and stays parked.
    store.updateClipboardItemProgress(owner, plan.id, { parked: { reason: "Waits on date", since: at, resumedAt: null, conditions: [{ who: "DATE", what: "the check", check: { kind: "DATE", at } }] } as never });
    expect(store.updateClipboardItemProgress(owner, plan.id, { stepUpdate: { stepIdOrOrder: 2, status: "COMPLETED" } })).toMatchObject({ isCompleted: false, executionStatus: "IN_PROGRESS", parked: { reason: "Waits on date", resumedAt: null } });
    // The same task started by a trigger instead of a date: held until it has run.
    store.updateTaskItem(owner, task.id, { schedule: null });
    store.setTaskWebhookTokenHash(owner, task.id, "hash");
    expect(store.updateClipboardItemProgress(owner, plan.id, { executionStatus: "COMPLETED" })).toMatchObject({ isCompleted: false, waitsOn: { kind: "SERVER", what: expect.stringContaining(task.id), until: null } });
    store.updateTaskItem(owner, task.id, { status: "DONE" });
    expect(store.updateClipboardItemProgress(owner, plan.id, { stepUpdate: { stepIdOrOrder: 2, status: "COMPLETED" } })).toMatchObject({ isCompleted: true, progressPercentage: 100 });
  });

  it("marks plans completed, hides them by request, and keeps the flag on re-save", () => {
    const store = new InMemorySpaceStore();
    const plan = store.upsertClipboardItem({
      ownerUserId: "user:one",
      text: "plan text",
      source: "PLAN",
      title: "Plan",
      minimumModel: "gpt-5.6-sol"
    });
    expect(plan.isCompleted).toBe(false);

    const completed = store.setClipboardItemCompleted("user:one", plan.id, true);
    expect(completed.isCompleted).toBe(true);
    expect(store.listClipboardItems("user:one", { page: 1, pageSize: 25 }).items[0]?.isCompleted).toBe(true);
    expect(store.listClipboardItems("user:one", { includeCompleted: false, page: 1, pageSize: 25 }).items).toEqual([]);
    expect(store.listClipboardItems("user:one", { includeCompleted: true, page: 1, pageSize: 25 }).items).toEqual([
      completed
    ]);

    const reSaved = store.upsertClipboardItem({
      ownerUserId: "user:one",
      text: "plan text",
      source: "PLAN",
      title: "Rollout plan",
      minimumModel: "gpt-5.6-sol"
    });
    expect(reSaved.isCompleted).toBe(true);

    expect(() => store.setClipboardItemCompleted("user:two", plan.id, true)).toThrow(SpaceNotFoundError);
  });

  it("rejects PLAN upsert when minimumModel is omitted or invalid", () => {
    const store = new InMemorySpaceStore();
    expect(() =>
      store.upsertClipboardItem({
        ownerUserId: "user:one",
        text: "plan text",
        source: "PLAN",
        title: "Plan"
      })
    ).toThrow();

    expect(() =>
      store.upsertClipboardItem({
        ownerUserId: "user:one",
        text: "normal note",
        source: "COPY",
        minimumModel: "gpt-5.6-sol"
      })
    ).toThrow();
  });
});


it("persists plan reasoning and preserves it when the same plan is copied without recommendations", () => {
  const store = new InMemorySpaceStore();
  const plan = store.upsertClipboardItem({ ownerUserId: "user:one", text: "reasoning plan", source: "PLAN", minimumModel: "gpt-6.1-sol", minimumReasoning: "high" });
  expect(plan.minimumReasoning).toBe("high");
  const repeated = store.upsertClipboardItem({ ownerUserId: "user:one", text: "reasoning plan", source: "PLAN", minimumModel: "gpt-6.1-sol" });
  expect(repeated.id).toBe(plan.id);
  expect(store.getClipboardItem("user:one", plan.id)?.minimumReasoning).toBe("high");
  expect(store.getClipboardItem("user:two", plan.id)).toBeNull();
});
