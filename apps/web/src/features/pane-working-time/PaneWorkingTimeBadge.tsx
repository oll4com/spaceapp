import { memo, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { api } from "../../api.js";
import { formatWorkingTime, usePaneWorkingTime } from "./usePaneWorkingTime.js";
import "./pane-working-time.css";

export interface PaneWorkingTimeBadgeProps {
  paneId: string;
  paneCreatedAt?: string;
  categoryColor?: string | null;
  isWorking: boolean;
  screenWorkingMs?: number | null;
  isVisible?: boolean;
}

type TimelineTask = Awaited<ReturnType<typeof api.paneTimeline>>["tasks"][number];

const statusLabels: Record<string, string> = { RUNNING: "Running", INTERRUPTED: "Interrupted", WAITING_FOR_INPUT: "Waiting for input" };

function when(value: string | null | undefined): string {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime())
    ? new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(date)
    : "";
}

function duration(ms: number | null): string {
  if (ms === null) return "";
  return ms < 60_000 ? `${Math.round(ms / 1000)}s` : formatWorkingTime(ms);
}

export const PaneWorkingTimeBadge = memo(function PaneWorkingTimeBadge({
  paneId,
  paneCreatedAt,
  categoryColor,
  isWorking,
  screenWorkingMs,
  isVisible
}: PaneWorkingTimeBadgeProps) {
  const { isWorking: active, formattedTime } = usePaneWorkingTime({
    paneId,
    paneCreatedAt,
    isWorking,
    screenWorkingMs,
    isVisible
  });
  const popoverId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [tasks, setTasks] = useState<TimelineTask[] | "loading" | "error">("loading");

  const statusLabel = active ? "Actively working" : "Waiting for command";
  const tooltip = `Active working time: ${formattedTime} (${statusLabel})\nOnly counts execution time; idle wait time is excluded.\nClick for the pane's timeline.`;
  const ariaLabel = `Active working time: ${formattedTime}, ${statusLabel.toLowerCase()}. Show the pane's timeline`;

  useEffect(() => {
    const popover = popoverRef.current;
    const onToggle = (event: Event) => setOpen((event as ToggleEvent).newState === "open");
    popover?.addEventListener("toggle", onToggle);
    return () => popover?.removeEventListener("toggle", onToggle);
  }, []);

  // Top layer escapes the header's overflow; place it under the badge, inside the viewport.
  useLayoutEffect(() => {
    const popover = popoverRef.current;
    const anchor = buttonRef.current?.getBoundingClientRect();
    if (!open || !popover || !anchor) return;
    const width = popover.getBoundingClientRect().width;
    popover.style.left = `${Math.max(16, Math.min(anchor.right - width, window.innerWidth - width - 16))}px`;
    popover.style.top = `${anchor.bottom + 8}px`;
  }, [open, tasks]);

  const load = () => {
    setTasks((current) => (Array.isArray(current) ? current : "loading"));
    api.paneTimeline(paneId).then((response) => setTasks(response.tasks), () => setTasks("error"));
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`pane-working-time-badge ${active ? "is-active" : "is-idle"}`}
        data-category-color={categoryColor ?? undefined}
        aria-label={ariaLabel}
        aria-expanded={open}
        title={tooltip}
        popoverTarget={popoverId}
        onClick={(event) => {
          event.stopPropagation();
          if (!open) load();
        }}
      >
        <span className="pane-working-time-icon" aria-hidden="true">
          <svg
            viewBox="0 0 16 16"
            width="12"
            height="12"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="8" cy="8" r="6" />
            <polyline points="8 4.5 8 8 10.5 9.5" />
          </svg>
        </span>

        <span className="pane-working-time-digits">{formattedTime}</span>

        {active ? (
          <span className="pane-working-time-pulse" aria-hidden="true" />
        ) : null}
      </button>
      <div
        ref={popoverRef}
        id={popoverId}
        popover="auto"
        className="pane-title-detail-content task-title-popover pane-timeline-popover"
        role="region"
        aria-label="Pane timeline"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="task-title-body">
          <p className="task-title-heading">Timeline · {formattedTime} working</p>
          {paneCreatedAt ? <p className="task-title-status">Opened {when(paneCreatedAt)}</p> : null}
          {tasks === "loading" ? <p className="task-title-status">Loading…</p>
            : tasks === "error" ? <p className="task-title-status">Could not load the timeline.</p>
            : !tasks.length ? <p className="task-title-status">No turns recorded yet.</p>
            : (
              <ol className="task-title-lines pane-timeline-list" reversed aria-label={`${tasks.length} turns, newest first`}>
                {[...tasks].reverse().map((task, index) => (
                  <li key={index} className="task-title-line">
                    <span className="pane-timeline-meta">
                      {when(task.startedAt)}
                      {task.durationMs !== null ? ` · ${duration(task.durationMs)}` : ""}
                      {statusLabels[task.status] ? ` · ${statusLabels[task.status]}` : ""}
                    </span>
                    <span className="pane-timeline-title" title={task.title}>{task.title}</span>
                  </li>
                ))}
              </ol>
            )}
        </div>
      </div>
    </>
  );
});
