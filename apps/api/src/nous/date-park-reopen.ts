/**
 * Operator 18/12 16:45Z («οτι pane περιμενει ημερομηνια να κλεινει και να μπαινει αμεσως task με την ημερομηνια και ώρα που πρεπει να ανοιξει ξανα»):
 * a CLI pane closed while it waits for a date gets a one-off task bound to it at that time; Space reopens the closed pane when the task runs.
 */
import type { Pane, TaskItem } from "@space/contracts";
import type { NousToolDeps, NousToolOutcome } from "./tool-deps.js";

/**
 * Pane id → the date it waits for (RoomCloseout.reopenAt). space_send_to_pane skips the save's second reading for these (the reading names the
 * wait as work left; the reopen task carries it), and space_close_pane adds their reopen tasks.
 */
export async function reopenDates(closeouts: NousToolDeps["closeouts"], owner: string, roomId: string): Promise<Map<string, string>> {
  const entries = await closeouts?.roomCloseouts?.(owner, roomId).catch(() => null) ?? [];
  return new Map(entries.flatMap((entry) => entry.reopenAt ? [[entry.pane.id, entry.reopenAt] as const] : []));
}

/** The close's outcome with one line per reopen task added. */
export async function withReopenTasks(closed: NousToolOutcome, tasks: NousToolDeps["tasks"], owner: string, roomId: string, panes: Pane[], reopenAt: ReadonlyMap<string, string>): Promise<NousToolOutcome> {
  const lines = await addReopenTasks(tasks, owner, roomId, panes, reopenAt);
  return lines.length ? { ...closed, result: `${closed.result}\n${lines.join("\n")}` } : closed;
}

export function reopenObjective(at: string): string {
  return `The date you waited for has come (${at.slice(0, 16).replace("T", " ")} UTC). Read your memory save of this work, check what you waited for, `
    + "then go on with the work; report your progress (space-progress), and if it still waits, say until when.";
}

/** Adds the reopen task of each closed pane in `reopenAt` that no open scheduled task already brings back; returns one line per pane. */
export async function addReopenTasks(tasks: NousToolDeps["tasks"], owner: string, roomId: string, panes: Pane[], reopenAt: ReadonlyMap<string, string>): Promise<string[]> {
  if (!panes.some((pane) => reopenAt.has(pane.id))) return [];
  const open = await tasks.list(owner);
  const lines: string[] = [];
  for (const pane of panes) {
    const at = reopenAt.get(pane.id);
    if (!at) continue;
    const has = open.find((task: TaskItem) => task.paneId === pane.id && task.status === "OPEN" && task.schedule?.nextRunAt);
    if (has) { lines.push(`${pane.title}: its task "${has.title}" reopens it at ${has.schedule!.nextRunAt}.`); continue; }
    try {
      const task = await tasks.add(owner, { title: `Reopen ${pane.title}: its wait ends`, objective: reopenObjective(at), roomId, paneId: pane.id, paneTitle: pane.title,
        schedule: { recurrence: { kind: "ONCE", at } } });
      lines.push(`${pane.title}: task ${task.id} reopens it at ${task.schedule?.nextRunAt ?? at}.`);
    } catch (error) {
      // The pane is closed already: the line tells Nous to add the task itself, so the work is not lost.
      lines.push(`${pane.title}: its reopen task failed (${error instanceof Error ? error.message : String(error)}); add it now with space_task_add (ONCE at ${at}, bound to this pane).`);
    }
  }
  return lines;
}
