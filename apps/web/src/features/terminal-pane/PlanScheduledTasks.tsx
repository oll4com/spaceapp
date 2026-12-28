import { useEffect, useState } from "react";
import type { TaskItem } from "@space/contracts";
import { api } from "../../api.js";
import { fetchEveryPage } from "../../paged.js";
import { formatUserTime } from "../date-time-settings/date-time-settings.js";
import { SPACE_TASK_UPDATED_EVENT, openTaskInDock } from "../task-dock/task-events.js";
import { dueAt, repeatLabel } from "../task-dock/task-time.js";

/** Operator 20/12: the tasks that open this plan, with their times; a click shows the task in the Tasks dock. */
export function PlanScheduledTasks({ planId }: { planId: string }) {
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  useEffect(() => {
    let live = true;
    // shortcut: reads every task and keeps this plan's; add a planId filter to /api/task-items if the list grows slow.
    const load = () => void fetchEveryPage((page) => api.taskItems({ page, pageSize: 100 }))
      .then((payload) => { if (live) setTasks(payload.data.filter((task) => task.planId === planId)); })
      .catch(() => undefined);
    load();
    window.addEventListener(SPACE_TASK_UPDATED_EVENT, load);
    return () => { live = false; window.removeEventListener(SPACE_TASK_UPDATED_EVENT, load); };
  }, [planId]);
  if (!tasks.length) return null;
  return (
    <div className="terminal-plan-stepper-container plan-scheduled-tasks" role="list" aria-label="Scheduled tasks">
      <div className="terminal-plan-stepper-title">
        <span>Scheduled tasks</span>
        <span className="terminal-plan-stepper-badge">{tasks.length}</span>
      </div>
      {tasks.map((task) => {
        const due = dueAt(task);
        const done = task.status === "DONE" || task.status === "ARCHIVED";
        const when = [task.trigger === "WEBHOOK" ? "on a webhook call" : due === null ? "no time" : `${done ? "ran" : "next"} ${formatUserTime(due, { withDate: true })}`,
          repeatLabel(task)].filter(Boolean).join(" · ");
        return (
          <button type="button" role="listitem" key={task.id} className={`plan-scheduled-task${done ? " is-done" : ""}`}
            title={task.schedule?.lastOutcome ?? "Show it in Tasks"} onClick={() => openTaskInDock(task.id)}>
            <span className="plan-scheduled-task-title">{task.title}</span>
            <span className="plan-scheduled-task-when">{when}</span>
          </button>
        );
      })}
    </div>
  );
}
