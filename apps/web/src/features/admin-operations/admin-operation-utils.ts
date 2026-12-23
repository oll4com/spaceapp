import type { AdminOperationRun, MaintenanceAutopilotStatus } from "@space/contracts";
import { formatAppDateTime, formatAppTime, readDateTimeSettings } from "../date-time-settings/date-time-settings.js";

export const activeOperationStatuses = new Set<AdminOperationRun["status"]>(["QUEUED", "RUNNING"]);

export function errorMessage(reason: unknown, fallback: string): string {
  return reason instanceof Error && reason.message.trim() ? reason.message : fallback;
}

function sameReleaseIdentity(left: AdminOperationRun, right: AdminOperationRun): boolean {
  return left.result.previewId === right.result.previewId &&
    left.result.tag === right.result.tag &&
    left.result.sourceCommit === right.result.sourceCommit;
}

function releaseRequestFromPartialRun(run: AdminOperationRun | undefined): {
  previewId: string;
  tag: string;
  notes: string;
} | null {
  if (!run || run.operationType !== "SPACE_RELEASE" || run.status !== "PARTIAL") return null;
  const previewId = run.result.previewId;
  const tag = run.result.tag;
  const notes = run.result.notes;
  if (typeof previewId !== "string" || typeof tag !== "string" || typeof notes !== "string") return null;
  return { previewId, tag, notes };
}

export function releaseRequestFromRuns(runs: AdminOperationRun[]): {
  previewId: string;
  tag: string;
  notes: string;
} | null {
  const latest = runs.find((run) => run.operationType === "SPACE_RELEASE");
  if (!latest) return null;
  if (latest.status === "PARTIAL") return releaseRequestFromPartialRun(latest);
  if (latest.status !== "FAILED" || typeof latest.result.retryOfRunId !== "string") return null;
  const partial = runs.find((run) =>
    run.id === latest.result.retryOfRunId &&
    run.status === "PARTIAL" &&
    sameReleaseIdentity(run, latest)
  );
  return releaseRequestFromPartialRun(partial);
}

export function relativeTime(iso: string | null, now: number): string {
  if (!iso) return "";
  const elapsed = now - Date.parse(iso);
  if (!Number.isFinite(elapsed)) return "";
  const minutes = Math.round(elapsed / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return formatAppDateTime(iso);
}

/** In the schedule's own zone, as the chosen hour is; the zone is named when the rest of the page shows another one. */
export function nextRunLabel({ nextRunAt, timeZone }: MaintenanceAutopilotStatus["schedule"]): string {
  if (!nextRunAt) return "";
  const settings = readDateTimeSettings();
  const time = formatAppTime(nextRunAt, { weekday: "short", hour: "2-digit", minute: "2-digit" }, { ...settings, timeZone });
  return timeZone === settings.timeZone ? time : `${time} (${timeZone})`;
}

const lastRunWord = { RUNNING: "running", SUCCEEDED: "all good", PARTIAL: "needs attention", FAILED: "failed" } as const;

/** The Maintenance card of Manage: the last result and the next nightly run in one line. */
export function maintenanceStatusLine(status: MaintenanceAutopilotStatus): string {
  if (status.currentRun) return "Running now";
  const last = status.lastRun
    ? `Last run ${relativeTime(status.lastRun.finishedAt ?? status.lastRun.startedAt, Date.now())}: ${lastRunWord[status.lastRun.status]}`
    : "Not run yet";
  return `${last} · ${status.schedule.enabled ? `next ${nextRunLabel(status.schedule)}` : "nightly run off"}`;
}
