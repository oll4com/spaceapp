import { describeDotScheduleRecurrence, type TaskItem, type TaskRunStatus } from "@space/contracts";
import type { TaskScheduleRunnerDeps } from "./task-schedule-deps.js";

// Operator 14/12: agents' tasks piled up (84 scheduled, ~10 new a day, 61 runs a day, 2 on a trigger) and every run, and every Nous turn's task
// list, spends tokens. Once a day per owner: fired one-off reminders close here; Nous gets the rest with their week of runs to prune.
export const TASK_REVIEW_SETTLED_MS = 24 * 3_600_000; // a one-off that fired a day ago has had its reminder
export const TASK_REVIEW_RUNS_MS = 7 * 24 * 3_600_000; // the week of runs each listed task shows

type Deps = Pick<TaskScheduleRunnerDeps, "store" | "notice">;

export async function reviewAgentTasks(deps: Deps, owner: string, now: number): Promise<{ closed: number; listed: number }> {
  const { listTaskItems, listTaskRuns, updateTaskItem } = deps.store;
  if (!listTaskItems || !listTaskRuns || !updateTaskItem) return { closed: 0, listed: 0 };
  const tasks: TaskItem[] = [];
  for (let page = 1; ; page += 1) {
    const result = await listTaskItems.call(deps.store, owner, { status: "OPEN", source: "AGENT", page, pageSize: 100 });
    tasks.push(...result.items);
    if (!result.items.length || page * 100 >= result.total) break;
  }
  // A reminder leaves lastRunAt unset (only a typed run sets it), so a one-off's own time stands in.
  const fired = (task: TaskItem) => task.schedule?.recurrence.kind === "ONCE" && !task.schedule.nextRunAt
    && now - Date.parse(task.schedule.lastRunAt ?? task.schedule.recurrence.at) >= TASK_REVIEW_SETTLED_MS;
  let closed = 0;
  for (const task of tasks.filter((item) => fired(item) && item.schedule!.lastOutcome?.startsWith("Reminder"))) {
    await updateTaskItem.call(deps.store, owner, task.id, { status: "DONE" });
    closed += 1;
  }
  const listed = tasks.filter((task) => task.trigger === "WEBHOOK" || (task.schedule && (task.schedule.recurrence.kind !== "ONCE" || (fired(task) && !task.schedule.lastOutcome?.startsWith("Reminder")))));
  if (!listed.length || !deps.notice) return { closed, listed: 0 };
  const runs = new Map<string, Partial<Record<TaskRunStatus, number>>>();
  for (let before: string | undefined; ;) {
    const page = await listTaskRuns.call(deps.store, owner, { limit: 500, since: new Date(now - TASK_REVIEW_RUNS_MS).toISOString(), ...(before ? { before } : {}) });
    for (const run of page.runs) { const counts = runs.get(run.taskId) ?? {}; counts[run.status] = (counts[run.status] ?? 0) + 1; runs.set(run.taskId, counts); }
    if (!page.hasMore || !page.runs.length) break;
    before = page.runs.at(-1)!.id;
  }
  const line = (task: TaskItem) => {
    const counts = Object.entries(runs.get(task.id) ?? {}).map(([status, count]) => `${count} ${status}`).join(", ") || "none";
    const when = task.trigger === "WEBHOOK" ? "on a webhook" : `${describeDotScheduleRecurrence(task.schedule!.recurrence, task.schedule!.timeZone)}${task.schedule!.lastOutcome ? ` (last: ${task.schedule!.lastOutcome.slice(0, 120)})` : ""}`;
    return `- [${task.id}] "${task.title.replace(/\s+/g, " ")}" · ${when} · since ${task.createdAt.slice(0, 10)} · runs in 7 days: ${counts}`;
  };
  const key = `task-review:${new Date(now).toISOString().slice(0, 10)}`;
  const text = [
    `Daily task review (operator 14/12: every run spends tokens). ${closed ? `Space closed ${closed} one-off reminder(s) that had fired. ` : ""}`
      + "For each agent task below decide once: finished, past its end date or no longer needed → status DONE or ARCHIVED; the same goal as another → keep one "
      + "(objective merged in) and archive the rest; it polls for a change → ask its pane once to move it to `space-task trigger <task:id> --check \"<command>\"` "
      + "(a script decides, no AI turn) and unschedule it, else set the sparsest schedule the work allows; runs mostly NO_REPORT, SKIPPED or FAILED → fix or archive. "
      + `Change them with space_task_update; leave the rest (all kept: say why with space_nous_followup add naming ${key}). End with one line: how many archived, merged, made sparser, moved to a trigger, kept.`,
    ...listed.map(line)].join("\n");
  // 14/12 stable: as a plain line Nous answered NOTHING_NEW and changed nothing; as an item it holds the turn until a task act names one of them.
  // 15/12 stable: folded into inbox turns beside ~25 lines it was given up unmoved; alone it is its own turn with one re-run (operator 15/12).
  await deps.notice(owner, key, text, undefined, [{ key, kind: "TASKS", line: text, refs: listed.map((task) => task.id) }], true).catch(() => undefined);
  return { closed, listed: listed.length };
}
