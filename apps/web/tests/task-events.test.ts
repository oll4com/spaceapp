import { beforeEach, describe, expect, it, vi } from "vitest";

describe("Tasks dock open/update events", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("returns null when no task is pending", async () => {
    const { takeTaskToOpen } = await import("../src/features/task-dock/task-events.js");

    expect(takeTaskToOpen()).toBeNull();
  });

  it("dispatches the open event and hands the pending task out only once", async () => {
    const { SPACE_TASK_OPEN_EVENT, openTaskInDock, takeTaskToOpen } = await import(
      "../src/features/task-dock/task-events.js"
    );
    const onOpen = vi.fn();
    window.addEventListener(SPACE_TASK_OPEN_EVENT, onOpen);

    try {
      openTaskInDock("task-1");

      expect(onOpen).toHaveBeenCalledTimes(1);
      expect(takeTaskToOpen()).toBe("task-1");
      expect(takeTaskToOpen()).toBeNull();
    } finally {
      window.removeEventListener(SPACE_TASK_OPEN_EVENT, onOpen);
    }
  });

  it("keeps only the latest pending task", async () => {
    const { openTaskInDock, takeTaskToOpen } = await import("../src/features/task-dock/task-events.js");

    openTaskInDock("task-1");
    openTaskInDock("task-2");

    expect(takeTaskToOpen()).toBe("task-2");
    expect(takeTaskToOpen()).toBeNull();
  });

  it("dispatches the updated event without clearing the pending task", async () => {
    const { SPACE_TASK_UPDATED_EVENT, notifyTasksUpdated, openTaskInDock, takeTaskToOpen } = await import(
      "../src/features/task-dock/task-events.js"
    );
    const onUpdated = vi.fn();
    window.addEventListener(SPACE_TASK_UPDATED_EVENT, onUpdated);

    try {
      openTaskInDock("task-1");
      notifyTasksUpdated();

      expect(onUpdated).toHaveBeenCalledTimes(1);
      expect(takeTaskToOpen()).toBe("task-1");
    } finally {
      window.removeEventListener(SPACE_TASK_UPDATED_EVENT, onUpdated);
    }
  });
});
