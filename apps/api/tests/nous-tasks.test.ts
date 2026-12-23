// queue.md:1340: space_task_update without a field, or with another task's objective, is a refusal that names the next call.
import { withHoldCode } from "@space/contracts";
import { describe, expect, it, vi } from "vitest";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";

const owner = "user:operator";
const ctx = { owner, turnId: "turn:1", callId: "call:1", traceId: "trace:1" };
const open = [
  { id: "task:AbCdEf123456", title: "Daily backup check", objective: "Check the backups", status: "OPEN", paneTitle: "Bob",
    schedule: { recurrence: { kind: "DAILY" }, nextRunAt: "2026-12-07T02:00:00.000Z" } },
  { id: "task:Zz9xYy876543", title: "Weekly report", objective: "Write the report", status: "OPEN", paneTitle: null, schedule: null }
];
const setup = (update = vi.fn()) => ({ update, nous: createNousTools({ tasks: { list: async () => open, add: vi.fn(), update, rebind: vi.fn() } } as unknown as NousToolDeps) });

describe("space_task_update refusals (queue.md:1340)", () => {
  it("holds a call with no field to change, naming the allowed fields and the dropped keys", async () => {
    const { update, nous } = setup();
    const answer = await nous.execute("space_task_update", { task: "task:AbCdEf123456", state: "DONE" }, ctx);
    expect(answer).toMatchObject({ ok: false, refused: true });
    expect(answer.result).toContain("status (OPEN, DONE, ARCHIVED), schedule, title, objective or bind");
    expect(answer.result).toContain("Ignored state");
    expect(update).not.toHaveBeenCalled();
  });

  it("names the task that already has the objective, with its status, pane and schedule", async () => {
    const { nous } = setup(vi.fn(async () => { throw withHoldCode(new Error("Taken."), "OBJECTIVE_TAKEN"); }));
    const answer = await nous.execute("space_task_update", { task: "task:Zz9xYy876543", objective: "Check the backups" }, ctx);
    expect(answer).toMatchObject({ ok: false, refused: true });
    expect(answer.result).toContain('[task:AbCdEf123456] "Daily backup check" (OPEN, pane Bob, daily next 2026-12-07T02:00:00.000Z) already has it');
  });

  it("says a closed task holds the objective when no open task has it", async () => {
    const { nous } = setup(vi.fn(async () => { throw withHoldCode(new Error("Taken."), "OBJECTIVE_TAKEN"); }));
    const answer = await nous.execute("space_task_update", { task: "task:Zz9xYy876543", objective: "Something archived" }, ctx);
    expect(answer).toMatchObject({ ok: false, refused: true });
    expect(answer.result).toContain("a closed (DONE or ARCHIVED) task already has it");
  });
});
