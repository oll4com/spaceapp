export const SPACE_TASK_ITEM_MIME = "application/x-space-task-item-id";
export const SPACE_TASK_UPDATED_EVENT = "space:tasks-updated";

export function notifyTasksUpdated(): void {
  window.dispatchEvent(new Event(SPACE_TASK_UPDATED_EVENT));
}
/** Operator 20/12: a plan's scheduled task opens the Tasks dock on that task; kept until the (lazy) dock mounts and takes it. */
export const SPACE_TASK_OPEN_EVENT = "space:task-open";
let pendingTaskId: string | null = null;

export function openTaskInDock(taskId: string): void {
  pendingTaskId = taskId;
  window.dispatchEvent(new Event(SPACE_TASK_OPEN_EVENT));
}

export function takeTaskToOpen(): string | null {
  const taskId = pendingTaskId;
  pendingTaskId = null;
  return taskId;
}
