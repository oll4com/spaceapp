import type { SpaceStore } from "@space/runtime";

/**
 * Operator 13/12 (task:aAf9ejJEwBT3 moved from Mail Copilot Andy to plain panes Kate, then Nik, where archiving is refused):
 * mail work runs only inside a Mail Copilot pane, so a task bound to one is never rebound to another kind of pane or unbound.
 */
export async function refuseLeavingMailPane(store: Pick<SpaceStore, "getTaskItem" | "getPane">, owner: string, taskId: string, toPaneId: string | null): Promise<void> {
  const task = await store.getTaskItem(owner, taskId);
  const from = task?.paneId ? await Promise.resolve().then(() => store.getPane(task.paneId!)).catch(() => null) : null;
  if (from?.mode !== "MAIL_COPILOT") return;
  const to = toPaneId ? await Promise.resolve().then(() => store.getPane(toPaneId)).catch(() => null) : null;
  if (to?.mode === "MAIL_COPILOT") return;
  throw new Error(`Task ${taskId} belongs to Mail Copilot pane ${from.paneName ?? from.title}: mail work runs only inside a Mail Copilot pane (operator 13/12). `
    + "Leave it there or bind it to another Mail Copilot pane.");
}
