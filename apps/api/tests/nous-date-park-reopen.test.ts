import { describe, expect, it } from "vitest";
import type { Pane, TaskItem } from "@space/contracts";
import { addReopenTasks } from "../src/nous/date-park-reopen.js";
import { datePark } from "../src/nous/save-request.js";

const T0 = Date.parse("2026-12-18T16:00:00.000Z");
const pane = (id: string, title: string) => ({ id, title }) as Pane;

describe("operator 18/12: a pane waiting for a date closes and a task reopens it", () => {
  it("reads the date from Nous's WAITING_DATE check or the plan's waitsOn DATE, only when it is still ahead", () => {
    const at = "2026-12-19T09:00:00.000Z";
    expect(datePark({ verdict: "WAITING_DATE", nextCheckAt: at }, T0)).toBe(at);
    expect(datePark({ verdict: "WAITING_DATE", nextCheckAt: "2026-12-18T15:00:00.000Z" }, T0)).toBeNull();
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
});
