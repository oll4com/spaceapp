import { holdCodeOf, type TaskItem } from "@space/contracts";
import { clipText } from "./tool-definitions.js";
import { nothingLeft } from "./done-left.js";
import { waitsForTrigger } from "./task-waits.js";
import type { NousToolContext, NousToolDeps } from "./tool-deps.js";

// queue.md:1340 (5/12 18:53Z): a call with no field to change is a refusal naming the fields; the dispatcher names any dropped keys.
export const taskNoFieldText = (task: string) => `Nothing changed: ${task} got no field to change. Give at least one of status (OPEN, DONE, ARCHIVED), schedule, title, objective or bind.`;

/** Operator 22/12 (task:n7ZMQ3GzJinG): unbound because its pane was closed, its work became a reminder nobody runs. */
export const unbindsWork = (args: { bind?: unknown; plan?: string | null; status?: string }) => args.bind === null && !args.plan && args.status !== "DONE" && args.status !== "ARCHIVED";
export const UNBINDS_WORK = "Nothing changed: without a pane the task only reminds and its work is lost. A closed or deleted pane needs no unbind: Space reopens it, or opens a new one, when the task runs. "
  + "To move it, bind it to a pane.";

/**
 * Operator 22/12 (task:Uuwd5rI3n93Y, marked done five times before its deploy): an agent's triggered task that ran once still waits for its event, so Nous
 * closes it only on the operator's word or after its pane's own done report with nothing left.
 */
export async function closesWaitingTrigger(args: { task: string; status?: string }, ctx: Pick<NousToolContext, "owner" | "turn">, deps: Pick<NousToolDeps, "tasks" | "paneLastWorkReport">): Promise<boolean> {
  if ((args.status !== "DONE" && args.status !== "ARCHIVED") || ctx.turn?.reason === "OPERATOR") return false;
  const task = (await deps.tasks.list(ctx.owner)).find((item) => item.id === args.task || item.id === `task:${args.task}` || item.title === args.task);
  if (!task || !waitsForTrigger(task)) return false;
  const last = task.paneId ? await deps.paneLastWorkReport?.(ctx.owner, task.paneId) : null;
  return !last || !nothingLeft(last) || Date.parse(last.at) <= Date.parse(task.schedule?.lastRunAt ?? task.createdAt);
}
export const WAITS_FOR_TRIGGER = "Nothing changed: this task waits for its trigger (a deploy, a reply, a result) and Space runs it when that comes; having run once does not finish it. "
  + "Its agent closes it (space-task done) once the work is done, or you do after its pane reports done with --left none.";

export const objectiveTaken = (error: unknown) => holdCodeOf(error) === "OBJECTIVE_TAKEN";

// The store keys tasks by objective: name the task holding it, so the next call updates or binds that one.
export function objectiveTakenText(open: TaskItem[], args: { task: string; objective?: string }): string {
  const same = open.find((item) => item.id !== args.task && item.objective.trim() === args.objective?.trim());
  if (!same) return "The objective did not change: a closed (DONE or ARCHIVED) task already has it. Reword the objective, or reopen that task.";
  const schedule = same.schedule ? `, ${same.schedule.recurrence.kind.toLowerCase()}${same.schedule.nextRunAt ? ` next ${same.schedule.nextRunAt}` : ""}` : ", unscheduled";
  return `The objective did not change: [${same.id}] "${clipText(same.title, 80)}" (${same.status}${same.paneTitle ? `, pane ${same.paneTitle}` : ", no pane"}${schedule}) already has it. `
    + `Update or bind [${same.id}] instead, or archive one of the two.`;
}
