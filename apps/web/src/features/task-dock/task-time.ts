import type { TaskItem } from "@space/contracts";
import { readDateTimeSettings } from "../date-time-settings/date-time-settings.js";

// Shared by the Tasks dock and a plan's scheduled tasks (CliPlansMenu), so the plan menu never loads the dock.
const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** The zone the dock shows and takes times in: the app's date-time setting, or the browser's. */
export function dockTimeZone(): string {
  const zone = readDateTimeSettings().timeZone;
  return zone && zone !== "system" ? zone : Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

/** When the task is next due; a one-time task that already ran keeps its time. */
export function dueAt(item: TaskItem): number | null {
  const schedule = item.schedule;
  const at = schedule?.nextRunAt ?? (schedule?.recurrence.kind === "ONCE" ? schedule.recurrence.at : null);
  return at ? Date.parse(at) : null;
}

export function repeatLabel(item: TaskItem): string | null {
  const recurrence = item.schedule?.recurrence;
  if (!recurrence || recurrence.kind === "ONCE") return null;
  if (recurrence.kind === "DAILY") return "daily";
  if (recurrence.kind === "WEEKLY") return `weekly · ${recurrence.days.map((day) => weekdays[day]).join(", ")}`;
  return recurrence.minutes % 60 === 0 ? `every ${recurrence.minutes / 60} h` : `every ${recurrence.minutes} min`;
}
