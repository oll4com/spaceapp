// Task workflow graphs (plan clipboard:coWUp-NOwDb6 step 6): one trigger, no cycle, no orphan step.
import { describe, expect, it } from "vitest";
import { taskWorkflowOrder, taskWorkflowSchema } from "../src/task-workflow.js";

const t = { id: "t", kind: "TRIGGER" };
const notify = (id: string) => ({ id, kind: "NOTIFY", config: {} });
const problems = (workflow: unknown) => {
  const parsed = taskWorkflowSchema.safeParse(workflow);
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message);
};

describe("taskWorkflowSchema", () => {
  it("takes a chain and orders it", () => {
    const workflow = { nodes: [notify("b"), t, notify("a")], edges: [{ from: "t", to: "a" }, { from: "a", to: "b" }] };
    expect(problems(workflow)).toEqual([]);
    expect(taskWorkflowOrder(workflow)).toEqual(["t", "a", "b"]);
  });
  it("refuses a cycle", () => {
    expect(problems({ nodes: [t, notify("a"), notify("b")], edges: [{ from: "t", to: "a" }, { from: "a", to: "b" }, { from: "b", to: "a" }] }))
      .toEqual(["The workflow has a cycle: a step leads back to itself."]);
  });
  it("refuses a graph with no trigger or two", () => {
    expect(problems({ nodes: [notify("a")], edges: [] })[0]).toContain("exactly one trigger (this one has 0)");
    expect(problems({ nodes: [t, { id: "t2", kind: "TRIGGER" }], edges: [] })[0]).toContain("(this one has 2)");
  });
  it("refuses a step the trigger never reaches", () => {
    expect(problems({ nodes: [t, notify("a"), notify("lost")], edges: [{ from: "t", to: "a" }] })).toEqual(["Not reached from the trigger: lost."]);
  });
  it("refuses links to unknown steps, into the trigger, and a pane step with neither pane nor room", () => {
    expect(problems({ nodes: [t], edges: [{ from: "t", to: "x" }] })[0]).toContain("names a step that does not exist");
    expect(problems({ nodes: [t, notify("a")], edges: [{ from: "t", to: "a" }, { from: "a", to: "t" }] })).toContain("Nothing links into the trigger (a → t).");
    expect(problems({ nodes: [t, { id: "p", kind: "PANE_PROMPT", config: { prompt: "Hi" } }], edges: [{ from: "t", to: "p" }] }))
      .toContain("A pane step needs a pane, or a room to open a new pane in.");
  });
});
