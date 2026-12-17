import { describe, expect, it } from "vitest";
import type { ClipboardItem, Pane, Room, TaskItem } from "@space/contracts";
import { renderNousWorld, renderNousWorldSections, WHO_DOES_WHAT, type NousWorld } from "../src/nous/digest.js";
import { fitPrompt, relevantParts } from "../src/nous/retrieval.js";

// Operator 17/12 («ανοίγει συνεχόμενα παράθυρα και δίνει εντολές που μπορεί να τρέχουν σε άλλο pane»): "Open tasks" left 315 of 791 prompts
// 15-17/12, and with it which pane runs which task; the rooms and panes, now carrying each pane's tasks, never leave.
const pane = (id: string, name: string) => ({ id, roomId: "room:ops", mode: "TERMINAL", title: name, paneName: name, isClosed: false }) as Pane;
const task = (id: string, title: string, paneId: string | null, extra: Partial<TaskItem> = {}) =>
  ({ id, title, status: "OPEN", paneId, roomId: paneId ? "room:ops" : null, schedule: null, source: "OPERATOR", ...extra }) as TaskItem;
const plan = (id: string, title: string, paneId: string | null) =>
  ({ id, title, text: title, paneId, roomId: paneId ? "room:ops" : null, executionStatus: "RUNNING", progressPercentage: 40, steps: [] }) as unknown as ClipboardItem;

function world(over: Partial<NousWorld> = {}): NousWorld {
  return {
    rooms: [{ room: { id: "room:ops", name: "Ops" } as Room, sample: { data: [pane("pane:kate", "Kate"), pane("pane:iris", "Iris")],
      activity: { "pane:kate": "WORKING", "pane:iris": "IDLE" }, details: { "pane:kate": { since: "2026-12-17T02:40:00.000Z" } }, sampledAt: "" } }] as never,
    notifications: [], decisions: [], notes: [], trains: "", now: "2026-12-17T02:52:00.000Z",
    plans: [plan("clipboard:ovhdraft01", "OVH reply to the hosting quote", "pane:kate"), plan("clipboard:honeycomb1", "Honeycomb migration", null)],
    tasks: [task("task:dailyerr01", "Daily Nous errors", "pane:kate"), task("task:weekly0001", "Weekly report", "pane:kate", { status: "RUNNING" } as Partial<TaskItem>),
      task("task:loose00001", "Renew the domain", null)],
    ...over
  } as NousWorld;
}
const line = (text: string, name: string) => text.split("\n").find((entry) => entry.startsWith(`- ${name} ·`)) ?? "";

describe("who does what: a pane's line names its plan and every task bound to it", () => {
  it("lists the busy pane's plan and both its tasks with their ids, and no task on the idle pane", () => {
    const text = renderNousWorld(world());
    expect(line(text, "Kate")).toContain('plan "OVH reply to the hosting quote" 40%');
    expect(line(text, "Kate")).toContain('task [task:dailyerr01] "Daily Nous errors"');
    expect(line(text, "Kate")).toContain('task [task:weekly0001] "Weekly report"');
    expect(line(text, "Kate")).toMatch(/WORKING 12 min/);
    expect(line(text, "Iris")).not.toContain("task");
    expect(line(text, "Iris")).not.toContain("plan");
  });
  it("names a task with no pane, and a plan with no pane, only under their own lists", () => {
    const text = renderNousWorld(world());
    expect(text.split("## Rooms and panes")[1]!.split("## ")[0]).not.toContain("Renew the domain");
    expect(text).toMatch(/- \[clipboard:honeycomb1\] "Honeycomb migration" RUNNING 40% · no pane/);
    expect(text).toMatch(/- \[task:loose00001\] OPEN "Renew the domain"\n/);
  });
  it("does not repeat the task a pane is kept open for", () => {
    const text = renderNousWorld(world({ keptOpenForTask: (id) => id === "pane:kate" ? "Daily Nous errors" : null }));
    expect(line(text, "Kate").match(/Daily Nous errors/g)).toHaveLength(1);
    expect(line(text, "Kate")).toContain('task [task:weekly0001] "Weekly report"');
  });
  it("clips a long task title on the pane's line, never the task itself", () => {
    const long = `Apply to ${"the saved remote job listings ".repeat(6)}`;
    const text = renderNousWorld(world({ tasks: [task("task:longjob001", long, "pane:iris")] }));
    expect(line(text, "Iris")).toContain('task [task:longjob001] "Apply to the saved');
    expect(line(text, "Iris")).toContain("…");
    expect(text).toContain("## Open tasks");
  });
  it("tells Nous to look here before it opens a pane or sends work", () => {
    const text = renderNousWorld(world());
    expect(text).toContain(`## Rooms and panes\n${WHO_DOES_WHAT}`);
    expect(WHO_DOES_WHAT).toMatch(/before you open a pane or send work/);
    expect(WHO_DOES_WHAT).toMatch(/never two panes on one job/);
  });
});

describe("who does what never leaves the prompt", () => {
  const sections = () => renderNousWorldSections(world());
  it("is a section that never leaves by rank", () => {
    expect(sections().find((part) => part.name === "Rooms and panes")!.rank).toBeNull();
  });
  it("stays whole in a turn about another task, while the unrelated tasks leave Open tasks", () => {
    const kept = relevantParts(sections(), "Renew the domain before it lapses");
    expect(kept.find((part) => part.name === "Open tasks")!.text).toContain("Renew the domain");
    expect(kept.find((part) => part.name === "Rooms and panes")!.text).toContain('task [task:dailyerr01] "Daily Nous errors"');
    expect(kept.find((part) => part.name === "Open tasks")!.text).not.toContain("Daily Nous errors");
  });
  it("stays when the budget leaves every ranked section out, and Open tasks goes", () => {
    const parts = sections();
    const rooms = parts.find((part) => part.name === "Rooms and panes")!.text.length;
    const { text, left } = fitPrompt(parts, rooms + 400, 1_000_000);
    expect(left.map((part) => part.name)).toContain("Open tasks");
    expect(left.map((part) => part.name)).not.toContain("Rooms and panes");
    expect(text).toContain('task [task:weekly0001] "Weekly report"');
  });
});
