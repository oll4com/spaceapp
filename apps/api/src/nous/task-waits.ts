import type { TaskItem } from "@space/contracts";

/** An agent's task its trigger runs: having run once does not finish it. */
export const waitsForTrigger = (task: Pick<TaskItem, "trigger" | "source">) => task.trigger === "WEBHOOK" && task.source === "AGENT";
