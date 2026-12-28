import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TaskItem } from "@space/contracts";

const mocks = vi.hoisted(() => ({ taskItems: vi.fn() }));
vi.mock("../src/api.js", () => ({ api: mocks }));
vi.mock("../src/features/source-control/client.js", () => ({
  SOURCE_CONTROL_CONNECTION_EVENT: "space:source-control-connection",
  sourceControlClient: { connections: vi.fn() }
}));
vi.mock("../src/features/task-dock/TaskWorkflowGraph.js", () => ({ default: () => null }));

import { liveRuntime } from "../src/live/live-runtime.js";
import { installSpaceRuntime } from "../src/runtime/SpaceRuntime.js";
import { useSideSurfaces } from "../src/features/docks/useSideSurfaces.js";
import { TaskDock } from "../src/features/task-dock/TaskDock.js";
import { PlanScheduledTasks } from "../src/features/terminal-pane/PlanScheduledTasks.js";

const task = (id: string, title: string, planId: string | null, status: TaskItem["status"]): TaskItem => ({
  id, title, planId, status,
  objective: title, source: "MANUAL", roomId: "room:one", paneId: "pane:one", paneTitle: "CLI",
  occurrenceCount: 1, characterCount: title.length, createdAt: "2026-12-20T10:00:00.000Z", lastUsedAt: "2026-12-20T10:00:00.000Z",
  schedule: null, trigger: "SCHEDULE", approval: "NONE", webhookSigning: "BEARER", triggerPayload: null, workflow: null
});
const tasks = [
  task("task:other", "Other plan task", "clipboard:other", "OPEN"),
  task("task:plan", "Plan check", "clipboard:plan", "DONE")
];

// Mounts the Tasks dock only while it is the open surface, as the shell does with its lazy docks.
function Shell() {
  const [desktopOpen, setDesktopOpen] = useState(false);
  const sides = useSideSurfaces({
    shellMode: "desktop", restoredDock: null, runtimeKind: "demo", isAuthenticated: true, role: "USER", isDockHidden: () => false,
    isDesktopSideSurfaceOpen: desktopOpen, setIsDesktopSideSurfaceOpen: setDesktopOpen
  });
  return (
    <>
      <PlanScheduledTasks planId="clipboard:plan" />
      {desktopOpen && sides.activeSideSurface === "tasks" ? <TaskDock canInsert={false} activePaneLabel="CLI" onInsert={vi.fn()} /> : null}
    </>
  );
}

describe("Plan Progress scheduled tasks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    installSpaceRuntime(liveRuntime);
    mocks.taskItems.mockResolvedValue({ data: tasks, pagination: { page: 1, pageSize: 100, totalItems: 2, totalPages: 1 } });
    Element.prototype.scrollIntoView = vi.fn();
    // jsdom has no CSS.escape; the ids here need none inside the quoted attribute selector.
    vi.stubGlobal("CSS", { escape: (value: string) => value });
  });

  it("a click opens the Tasks dock on that task, even a done one", async () => {
    render(<Shell />);
    const list = await screen.findByRole("list", { name: "Scheduled tasks" });
    expect(within(list).queryByText("Other plan task")).toBeNull();
    expect(screen.queryByRole("list", { name: "Completed" })).toBeNull();

    fireEvent.click(within(list).getByText("Plan check"));

    const completed = await screen.findByRole("list", { name: "Completed" });
    await waitFor(() => expect(completed.querySelector('[data-task-id="task:plan"]')?.className).toContain("is-focused"));
    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalled());
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts[0]).toBe(completed.querySelector('[data-task-id="task:plan"]'));
  });
});
