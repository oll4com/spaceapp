// Daily Nous errors 8/12 (engproj:tlGIKxlGtRw_): a short plan id or a notification's id given as a plan, and space_lessons with no form.
import { describe, expect, it, vi } from "vitest";
import type { ClipboardItem } from "@space/contracts";
import { noClipboardItem } from "@space/runtime";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";
import { createNousLessons } from "../src/nous/lessons.js";

const owner = "user:operator";
const ctx = { owner, turnId: "nous_turn:t1", callId: "toolu_1", traceId: "trace:1" };
const plan = (id: string) => ({ id, source: "PLAN", title: `Plan ${id}`, text: "", executionStatus: "IN_PROGRESS", progressPercentage: 0, steps: [] } as unknown as ClipboardItem);
const plans = [plan("clipboard:Gi_zzOto4H1X"), plan("clipboard:Ab12cdEFghIJ"), plan("clipboard:Ab12cdXYzzzz")];

function tools(overrides: Partial<NousToolDeps> = {}) {
  return createNousTools({
    plans: { list: async () => plans, get: async (_owner: string, id: string) => plans.find((item) => item.id === id) ?? null, update: vi.fn(async (_o: string, id: string) => { const found = plans.find((item) => item.id === id); return found ?? noClipboardItem(id); }) } as never,
    tasks: { list: async () => [{ id: "task:77aa88bb99cc", title: "Nightly backup" }] } as never,
    notifications: { list: async () => [{ id: "notification:1c084e1fc556494894e20bd5", title: "Approve the promote" }], resolve: async () => true } as never,
    lessons: createNousLessons({ notes: async () => [] }),
    ...overrides
  } as unknown as NousToolDeps);
}

describe("Daily Nous errors 8/12", () => {
  it("space_plan_read and space_plan_update take a unique start of a plan id", async () => {
    const f = tools();
    expect(await f.execute("space_plan_read", { plan: "Gi_zzOto" }, ctx)).toMatchObject({ ok: true, result: expect.stringMatching(/^\[clipboard:Gi_zzOto4H1X\]/) });
    expect(await f.execute("space_plan_update", { plan: "clipboard:Gi_zzO", progressPercentage: 10 }, ctx)).not.toMatchObject({ display: "No such plan" });
    expect(await f.execute("space_plan_read", { plan: "Ab12cd" }, ctx)).toMatchObject({ ok: false, display: "No such plan" });
  });

  it("an id that is no plan says what it is and which tool reads it", async () => {
    const f = tools();
    expect((await f.execute("space_plan_read", { plan: "clipboard:1c084e1f" }, ctx)).result).toContain("notification:1c084e1fc556494894e20bd5");
    expect((await f.execute("space_plan_update", { plan: "77aa88bb", progressPercentage: 5 }, ctx)).result).toMatch(/task:77aa88bb99cc.*space_task_update/);
  });

  it("space_lessons with no form reads the index and names the other forms", async () => {
    const outcome = await tools().execute("space_lessons", {}, ctx);
    expect(outcome).toMatchObject({ ok: true, display: "Listed 0 lessons" });
    expect(outcome.result).toContain("No lessons yet.");
    expect(outcome.result).toMatch(/"query".*"duplicates": true.*"merge": \{"into"/);
  });
});
