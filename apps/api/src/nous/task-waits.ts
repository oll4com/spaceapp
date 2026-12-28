import type { TaskItem } from "@space/contracts";

/** An agent's task its trigger runs: having run once does not finish it. */
export const waitsForTrigger = (task: Pick<TaskItem, "trigger" | "source">) => task.trigger === "WEBHOOK" && task.source === "AGENT";
/** Such a task waiting for its event: a call sets nextRunAt until its run is claimed, then it waits again (its ONCE recurrence stays behind). */
export const armedTrigger = (task: Pick<TaskItem, "trigger" | "source" | "status" | "schedule">) => waitsForTrigger(task) && task.status === "OPEN" && !task.schedule?.nextRunAt;
