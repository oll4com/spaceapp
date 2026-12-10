// A task's workflow graph (plan clipboard:coWUp-NOwDb6 step 6): edit and link steps, save only a valid graph, Run now / Run step, run history.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState, type ComponentType } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TaskItem, TaskRun } from "@space/contracts";

const mocks = vi.hoisted(() => ({ taskRuns: vi.fn(), rooms: vi.fn(), panes: vi.fn(), setTaskWorkflow: vi.fn(), runTask: vi.fn(), runTaskStep: vi.fn() }));
vi.mock("../src/api.js", () => ({ api: mocks }));
// React Flow needs layout jsdom lacks; this stand-in renders the step cards and hands out the same callbacks.
vi.mock("@xyflow/react", () => {
  const changes = (list: unknown[]) => ({ toArray: () => list });
  return {
    ReactFlow: ({ nodes, nodeTypes, onConnect, onSelectionChange }: { nodes: Array<{ id: string; data: unknown }>; nodeTypes: Record<string, ComponentType<{ data: unknown }>>;
      onConnect(connection: { source: string; target: string }): void; onSelectionChange(selection: { nodes: Array<{ id: string }> }): void }) => (
      <div>
        {nodes.map((node) => { const Card = nodeTypes.step!; return <div key={node.id} data-testid={`node-${node.id}`} onClick={() => onSelectionChange({ nodes: [node] })}><Card data={node.data} /></div>; })}
        <button type="button" onClick={() => { const [from, to] = (window.prompt("link") ?? "").split(">"); onConnect({ source: from!, target: to! }); }}>link</button>
      </div>
    ),
    useNodesState: <T,>(initial: T[]) => { const [value, set] = useState(initial); return [value, set, (list: unknown) => changes(list as unknown[])]; },
    useEdgesState: <T,>(initial: T[]) => { const [value, set] = useState(initial); return [value, set, () => undefined]; },
    addEdge: (edge: { source: string; target: string }, edges: unknown[]) => [...edges, { id: `${edge.source}>${edge.target}`, ...edge }],
    Handle: () => null, Background: () => null, Controls: () => null, Position: { Left: "left", Right: "right" }
  };
});

import TaskWorkflowGraph from "../src/features/task-dock/TaskWorkflowGraph.js";
import { TASK_WORKFLOW_TEMPLATES } from "../src/features/task-dock/task-workflow-templates.js";
import { taskWorkflowSchema } from "@space/contracts";

const workflow = { nodes: [{ id: "trigger", kind: "TRIGGER" as const, config: {} },
  { id: "news", kind: "PANE_PROMPT" as const, config: { prompt: "3 news headlines with links", paneId: "pane:news0001", roomId: "room:news0001", runtime: null } }],
edges: [{ from: "trigger", to: "news" }] };
const item = { id: "task:brief", title: "Morning brief", workflow } as unknown as TaskItem;
const step = (stepId: string, status: TaskRun["status"], output: string | null) =>
  ({ id: `${stepId}-run`, stepId, status, output, detail: `${stepId} detail` }) as unknown as TaskRun["steps"][number];
const run = { id: "41", status: "SUCCEEDED", at: "2026-12-08T07:00:05.000Z", detail: "Run now.", steps: [step("trigger", "SUCCEEDED", null), step("news", "FAILED", "1. A https://a")] } as unknown as TaskRun;

beforeEach(() => {
  mocks.taskRuns.mockResolvedValue({ runs: [run] });
  mocks.rooms.mockResolvedValue({ data: [{ id: "room:news0001", name: "News", kind: "WORKSPACE" }, { id: "room:proof001", name: "Proof", kind: "AGENT_PROOF" }] });
  mocks.panes.mockResolvedValue({ data: [{ id: "pane:news0001", title: "OpenCode", paneName: "Olive", mode: "TERMINAL", isClosed: false }] });
  mocks.setTaskWorkflow.mockImplementation(async (_id: string, saved: unknown) => ({ ...item, workflow: saved }));
  mocks.runTask.mockResolvedValue({ runId: "42" });
  mocks.runTaskStep.mockResolvedValue({ runId: "43" });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks(); });

describe("TaskWorkflowGraph", () => {
  it("adds and links a step, saves only a valid graph, and colours steps by the last run", async () => {
    const onSaved = vi.fn();
    render(<TaskWorkflowGraph item={item} onSaved={onSaved} onOpenTrace={() => undefined} />);
    await waitFor(() => expect(screen.getByTestId("node-news").firstElementChild!.className).toContain("is-failed"));
    const save = screen.getByRole("button", { name: "Save workflow" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "+ Notify" }));
    expect(screen.getByRole("list", { name: "Problems" }).textContent).toContain("Not reached from the trigger: notify-1.");
    expect(save.disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Run now" }) as HTMLButtonElement).disabled).toBe(true);
    vi.spyOn(window, "prompt").mockReturnValue("news>notify-1");
    fireEvent.click(screen.getByRole("button", { name: "link" }));
    expect(screen.queryByRole("list", { name: "Problems" })).toBeNull();
    fireEvent.change(screen.getByRole("combobox", { name: "Channel" }), { target: { value: "NOUS" } });
    fireEvent.click(save);
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const saved = mocks.setTaskWorkflow.mock.calls[0]![1] as typeof workflow;
    expect(saved.edges).toEqual([{ from: "trigger", to: "news" }, { from: "news", to: "notify-1" }]);
    expect(saved.nodes.at(-1)).toMatchObject({ id: "notify-1", kind: "NOTIFY", config: { channel: "NOUS", text: "" } });
  });

  it("picks the pane step's room and pane, runs one step alone, runs the whole task, and opens a run's steps", async () => {
    const onOpenTrace = vi.fn();
    render(<TaskWorkflowGraph item={item} onSaved={() => undefined} onOpenTrace={onOpenTrace} />);
    fireEvent.click(await screen.findByTestId("node-news"));
    const settings = screen.getByLabelText("Settings of step news");
    await waitFor(() => expect(within(settings).getByRole("option", { name: "Olive" })).toBeTruthy());
    expect(within(settings).queryByRole("option", { name: "Proof" })).toBeNull();
    fireEvent.click(within(settings).getByRole("button", { name: "Run step" }));
    await waitFor(() => expect(mocks.runTaskStep).toHaveBeenCalledWith("task:brief", "news"));
    fireEvent.click(screen.getByRole("button", { name: "Run now" }));
    await waitFor(() => expect(mocks.runTask).toHaveBeenCalledWith("task:brief"));

    const history = screen.getByRole("region", { name: "Run history" });
    fireEvent.click(within(history).getByRole("button", { expanded: false }));
    expect(within(history).getByText("1. A https://a")).toBeTruthy();
    fireEvent.click(within(history).getByRole("button", { name: "Turn trace" }));
    expect(onOpenTrace).toHaveBeenCalledOnce();
  });

  it("starts an empty workflow from a template; each template is valid once its room and addresses are filled in", async () => {
    expect(TASK_WORKFLOW_TEMPLATES.map((template) => template.label)).toEqual(["Morning brief", "Webhook → agent → mail for review", "Daily check → approve → notify"]);
    for (const { workflow: template } of TASK_WORKFLOW_TEMPLATES) {
      const filled = { ...template, nodes: template.nodes.map((node) => node.kind === "PANE_PROMPT" ? { ...node, config: { ...node.config, roomId: "room:news0001" } }
        : node.kind === "MAIL" ? { ...node, config: { ...node.config, account: "me@example.com", to: ["you@example.com"] } } : node) };
      expect(taskWorkflowSchema.safeParse(filled).success).toBe(true);
    }
    render(<TaskWorkflowGraph item={{ ...item, workflow: null }} onSaved={() => undefined} onOpenTrace={() => undefined} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Start from a template" }), { target: { value: "morning-brief" } });
    expect(screen.getByTestId("node-news").textContent).toContain("Find 3 news headlines");
    expect(screen.getByTestId("node-tell").textContent).toContain("Telegram");
    expect(screen.getByRole("list", { name: "Problems" }).textContent).toContain("news: A pane step needs a pane, or a room");
    expect(screen.queryByRole("combobox", { name: "Start from a template" })).toBeNull();
    fireEvent.click(screen.getByTestId("node-news"));
    expect((screen.getByRole("combobox", { name: "CLI of the new pane" }) as HTMLSelectElement).value).toBe("opencode");
  });
});
