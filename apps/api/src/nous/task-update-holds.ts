import type { TaskItem } from "@space/contracts";
import { clipText } from "./tool-definitions.js";

// queue.md:1340 (5/12 18:53Z): a call with no field to change is a refusal naming the fields; the dispatcher names any dropped keys.
export const taskNoFieldText = (task: string) => `Nothing changed: ${task} got no field to change. Give at least one of status (OPEN, DONE, ARCHIVED), schedule, title, objective or bind.`;

export const objectiveTaken = (error: unknown) => error instanceof Error && /already has this exact objective/.test(error.message);

// The store keys tasks by objective: name the task holding it, so the next call updates or binds that one.
export function objectiveTakenText(open: TaskItem[], args: { task: string; objective?: string }): string {
  const same = open.find((item) => item.id !== args.task && item.objective.trim() === args.objective?.trim());
  if (!same) return "The objective did not change: a closed (DONE or ARCHIVED) task already has it. Reword the objective, or reopen that task.";
  const schedule = same.schedule ? `, ${same.schedule.recurrence.kind.toLowerCase()}${same.schedule.nextRunAt ? ` next ${same.schedule.nextRunAt}` : ""}` : ", unscheduled";
  return `The objective did not change: [${same.id}] "${clipText(same.title, 80)}" (${same.status}${same.paneTitle ? `, pane ${same.paneTitle}` : ", no pane"}${schedule}) already has it. `
    + `Update or bind [${same.id}] instead, or archive one of the two.`;
}
