import { taskRunIsAhead, type TaskItem } from "@space/contracts";
import { SpaceConflictError, SpaceNotFoundError, type SpaceStore } from "@space/runtime";

/** A task opens only its owner's own clipboard PLAN (operator 20/12). */
export async function assertTaskPlan(store: Pick<SpaceStore, "getClipboardItem">, ownerUserId: string, planId: string | null | undefined): Promise<void> {
  if (!planId) return;
  const plan = await store.getClipboardItem(ownerUserId, planId);
  if (plan?.source !== "PLAN") throw new SpaceNotFoundError("Plan was not found.");
}

/** Operator 23/12: a check ahead added to a closed plan opens it again; the store writes the task into the plan (holdPlanForChecks). */
export async function openPlanOfTask(store: Pick<SpaceStore, "getClipboardItem" | "updateClipboardItemProgress">, ownerUserId: string, task: TaskItem): Promise<TaskItem> {
  if (!task.planId || !taskRunIsAhead(task)) return task;
  const plan = await store.getClipboardItem(ownerUserId, task.planId);
  if (plan?.isCompleted) {
    try {
      await store.updateClipboardItemProgress(ownerUserId, plan.id, { executionStatus: "IN_PROGRESS" });
    } catch (error) {
      if (!(error instanceof SpaceConflictError)) throw error; // a managed plan's progress belongs to its execution
    }
  }
  return task;
}

/** Operator 23/12: two panes added the same step's task and each opened a CLI pane; the agent now sees the plan's open tasks first. The same objective only updates its task. */
export async function assertNoOpenPlanTask(store: Pick<SpaceStore, "listTaskItems">, ownerUserId: string, planId: string, objective: string): Promise<void> {
  const open: TaskItem[] = [];
  for (let page = 1, read = 0; ; page += 1) {
    const { items, total } = await store.listTaskItems(ownerUserId, { status: "OPEN", page, pageSize: 100 });
    open.push(...items.filter((item) => item.planId === planId));
    read += items.length;
    if (!items.length || read >= total) break;
  }
  if (!open.length || open.some((item) => item.objective === objective)) return;
  throw new SpaceConflictError(`Not added: this plan already has open tasks, and each opens its own CLI pane:\n${open.map((item) => `${item.id}  ${item.title}`).join("\n")}\n`
    + "If one covers this work, use it (space-task show|edit <task:id>). If yours is different work, add it again with --another.");
}
