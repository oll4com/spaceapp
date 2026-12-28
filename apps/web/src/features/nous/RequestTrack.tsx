import type { InboxTrack, InboxTrackEntry, InboxTrackHold, InboxTrackStepCode } from "@space/contracts";
import { ChatMarkdown } from "../agent-pane/ChatMarkdown.js";
import { formatUserTime } from "../date-time-settings/date-time-settings.js";

/** Operator 22/12: a request's true %, its steps, what it is most likely stuck on and its history (the server's typed `track`, request-workers.ts). */
type Translate = (text: string, vars?: Record<string, string | number>) => string;
const STEP_LABELS: Record<InboxTrackStepCode, string> = { SENT: "Sent", TAKEN: "Nous took it", ASSIGNED: "Assigned", WORK: "Work", LIVE: "Goes live", CONFIRMED: "Done" };
const HOLD_LABELS: Record<InboxTrackHold, string> = {
  OPERATOR: "Waits for you", FAILED: "{who} reported that it failed", DECISION: "{who} waits for a decision", BLOCKED: "{who} is blocked", PANE_CLOSED: "{who} closed before the work was done",
  PANE_ELSEWHERE: "{who} is on other work now", PANE_SILENT: "{who} has gone quiet", WAITING: "{who} is waiting", NOT_STARTED: "No pane has started it yet", WORKING: "{who} is working on it",
  TICKET_FAILED: "Its ticket failed in the merge queue", TICKET_QUEUED: "In the merge queue", PROMOTE: "Not on stable yet: it waits for a promote", RELEASE: "Waits for the app release",
  NOT_CONFIRMED: "The work is done, Nous has not confirmed it yet", NO_OWNER: "Nous took it but gave it to no pane or plan", NOT_TRACKED: "Nous no longer follows it, and it is not done", NOT_TAKEN: "Nous has not taken it up yet"
};
const REPORT_LABELS: Record<string, string> = { STARTED: "Started", PROGRESS: "Progress", BLOCKED: "Blocked", NEEDS_DECISION: "Needs a decision", QUESTION: "Question", NEEDS_YOU: "Needs you", WAITING: "Waiting", DONE: "Done", FAILED: "Failed", TODO: "To do" };
const PLAN_STEP_LABELS: Record<string, string> = { PENDING: "To do", IN_PROGRESS: "In progress", BLOCKED: "Blocked", COMPLETED: "Done", FAILED: "Failed", CANCELLED: "Cancelled" };

export function RequestProgress({ track, t }: { track: InboxTrack; t: Translate }) {
  const { hold } = track;
  const tone = hold?.code === "WORKING" ? "is-working" : hold && ["FAILED", "BLOCKED", "PANE_CLOSED", "TICKET_FAILED"].includes(hold.code) ? "is-bad" : "is-waiting";
  return <>
    <div className="inbox-work-total">
      <strong>{track.percent}%</strong>
      <progress className="inbox-thread-progress" max={100} value={track.percent} aria-label={t("Progress")} />
    </div>
    <ol className="inbox-track-steps" aria-label={t("Steps")}>
      {track.steps.map((step) => (
        <li key={step.code} className={`is-${step.state.toLowerCase()}`} {...(step.state === "NOW" ? { "aria-current": "step" as const } : {})} title={step.at ? formatUserTime(step.at, { withDate: true }) : undefined}>
          {t(STEP_LABELS[step.code])}{step.state === "NOW" && step.percent !== undefined ? ` ${step.percent}%` : ""}
        </li>
      ))}
    </ol>
    {hold ? <p className={`inbox-track-hold ${tone}`} data-hold={hold.code}>
      <span>{t(hold.code === "WORKING" ? "Now" : "Most likely stuck on")}</span>
      <b>{t(HOLD_LABELS[hold.code], { who: hold.who ?? t("Its pane") })}</b>
      {hold.since ? <> · {t(hold.code === "WORKING" || hold.code === "PANE_SILENT" ? "last sign {time}" : "since {time}", { time: formatUserTime(hold.since, { withDate: true }) })}</> : null}
      {hold.detail ? <em>{hold.detail}</em> : null}
    </p> : null}
    {track.unreported ? <p className="inbox-track-note">{t("A pane on it has reported no %: its part counts as 0 until it does.")}</p> : null}
  </>;
}

export function RequestPlanSteps({ track, t }: { track: InboxTrack; t: Translate }) {
  return <>{track.plans?.filter((plan) => plan.steps.length).map((plan) => (
    <section key={plan.id} className="inbox-track-plan">
      <h4>{plan.title} <span>{t("{done} of {count} steps done", { done: plan.steps.filter((step) => step.status === "COMPLETED").length, count: plan.steps.filter((step) => step.status !== "CANCELLED").length })}</span></h4>
      <ol>{plan.steps.map((step, index) => (
        <li key={index} className={`is-${step.status.toLowerCase()}`}>
          <span>{step.title}</span>
          <em>{t(PLAN_STEP_LABELS[step.status] ?? step.status)}{step.status === "IN_PROGRESS" ? ` · ${step.progress}%` : ""}{step.at ? <> · <time dateTime={step.at}>{formatUserTime(step.at, { withDate: true })}</time></> : null}</em>
        </li>
      ))}</ol>
    </section>
  ))}</>;
}

/** One pane report in the request's timeline. */
export function RequestReportRow({ entry, t }: { entry: InboxTrackEntry; t: Translate }) {
  return (
    <li className={`inbox-event is-report is-${entry.status.toLowerCase()}`}>
      <span className="inbox-event-meta"><b>{entry.pane}</b> · {t(REPORT_LABELS[entry.status] ?? entry.status)}{entry.step !== undefined ? ` · ${t("Step {step}", { step: entry.step })}` : ""}{entry.percent !== undefined ? ` · ${entry.percent}%` : ""}
        {" · "}<time dateTime={entry.at}>{formatUserTime(entry.at, { withDate: true })}</time></span>
      <div><ChatMarkdown content={entry.summary} /></div>
      {entry.needs ? <p>{t("Needs: {what}", { what: entry.needs })}</p> : null}
      {entry.next ? <p>{t("Next: {what}", { what: entry.next })}</p> : null}
    </li>
  );
}
