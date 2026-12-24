import type { ReactNode } from "react";
import type { CopilotNextStart, CopilotRunStart, CopilotRunStarter } from "@space/contracts";
import { relativeTime } from "../job-apply-pane/QueueTab.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";
import { PanelRight, Play, Square } from "../ui-theme/app-icons.js";

export type CopilotRunState = "IDLE" | "RUNNING" | "PAUSED" | "STOPPED";
export type CopilotRunAction = "start" | "pause" | "stop";

export interface CopilotRunProps {
  state: CopilotRunState;
  busy?: boolean;
  startDisabled?: boolean;
  /** Translated tooltips; the defaults name the action. */
  titles?: { start?: string; resume?: string; stop?: string };
  /** Copilots without a run loop: Start and Stop flip their Paused flag (Stop sends "pause"). */
  noStop?: boolean;
  onRun(action: CopilotRunAction): void;
}

export interface CopilotStatusProps {
  tone: "idle" | "running" | "paused" | "stopped";
  label: string;
  /** Shown before the label (the Job Copilot's progress ring). */
  lead?: ReactNode;
  /** Extra .jc-run-queue spans after the label. */
  details?: ReactNode;
  needsYou?: number;
  needsTitle?: string;
  /** Makes the needs-you badge a button (the Engineer Copilot's list). */
  onNeedsYou?(): void;
  needsExpanded?: boolean;
  needsControls?: string;
  /** Operator 19/12: who started or resumed the active run, and when. */
  started?: CopilotRunStart | null;
  /** When the idle copilot starts next on its own, and for what. */
  next?: CopilotNextStart | null;
  /** The newest activity: what the copilot does now, or did last. */
  now?: { message: string; createdAt: string } | null;
}

const STARTED_BY: Record<CopilotRunStarter, string> = { OPERATOR: "by you {time}", SPACE_CONTROL: "by Space Control {time}", AGENT: "by an agent {time}",
  SCHEDULE: "by the schedule {time}", NEW_MAIL: "by new mail {time}", BRIEF: "by a brief {time}" };

const NEXT_START: Record<CopilotNextStart["reason"], string> = { FOLLOW_UP: "next: follow-ups {time}", JOB_HUNT: "next: job hunt {time}",
  SCHEDULED_POST: "next: scheduled post {time}", DAILY_SORT: "next: daily sort {time}" };
/** The time, with its date when it is not today. */
const nextTime = (at: Date) => at.toLocaleString([], { hour: "2-digit", minute: "2-digit", ...(at.toDateString() === new Date().toDateString() ? {} : { day: "numeric", month: "short" }) });

/** What starts each copilot besides its run route, which takes the operator, Space Control and agents alike (`requestRunStarter`). */
export const OWN_STARTERS = {
  FREELANCE: ["SCHEDULE"], JOB: ["SCHEDULE"], MARKETING: ["SCHEDULE"],
  // New mail and hand-offs (`autostart`), and the daily sort (`dailyRun`).
  MAIL: ["NEW_MAIL", "SCHEDULE"],
  // Its watch pass types a kickoff only for briefs and the answers to its own questions and reviews.
  MONITORING: ["BRIEF"],
  // Its watch pass also starts an idle agent for new findings and hosts due a check.
  SECURITY: ["BRIEF", "SCHEDULE"]
} satisfies Record<string, CopilotRunStarter[]>;

/** Setup's line on who can start the copilot, in the pill's words. */
export function CopilotStarters({ copilot }: { copilot: keyof typeof OWN_STARTERS }) {
  const language = useUiLanguage();
  const starters: CopilotRunStarter[] = ["OPERATOR", "SPACE_CONTROL", "AGENT", ...OWN_STARTERS[copilot]];
  return <p className="jc-muted">{uiText(language, "It can be started:")} {starters.map((by) => uiText(language, STARTED_BY[by], { time: "" }).trim()).join(" · ")}</p>;
}

/** The copilot's Paused flag: the operator's Stop sets it, Start clears it (nothing starts the copilot by itself while it is set). */
export interface CopilotPausedProps { checked: boolean; disabled?: boolean; onChange(checked: boolean): unknown }

/**
 * Operator 19/12 («μπερδεύουν όλα αυτά τα κουμπιά, εγώ χρησιμοποιώ μόνο Start/Stop»): one Start or Stop button in every copilot.
 * Stop ends the run and sets Paused, so no scheduler, mail, brief or Nous starts it again; Start clears Paused first (a paused pane
 * refuses its kickoff), then starts. A run Nous paused shows Resume.
 */
export function CopilotRunControls({ state, busy = false, startDisabled = false, titles = {}, noStop = false, paused, onRun }: CopilotRunProps & { paused?: CopilotPausedProps }) {
  const language = useUiLanguage();
  const t = (text: string) => uiText(language, text);
  const off = paused?.checked ?? false;
  const resumable = state === "PAUSED" && !noStop && !off;
  const locked = busy || Boolean(paused?.disabled);
  const start = async () => {
    if (off) await paused!.onChange(false);
    onRun("start");
  };
  const stop = () => {
    onRun(noStop ? "pause" : "stop");
    void paused?.onChange(true);
  };
  return (
    <div className="jc-run-controls" role="group" aria-label={t("Run controls")} data-state={off ? "stopped" : state.toLowerCase()}>
      {state === "RUNNING" && !off ? (
        <button type="button" className="jc-button jc-run-button ghost danger" data-action="stop" disabled={locked} onClick={stop}
          title={titles.stop ?? t("Stop: nothing starts the copilot again until you press Start")}>
          <Square aria-hidden="true" /> <span>{t("Stop")}</span>
        </button>
      ) : (
        <button type="button" className="jc-button jc-run-button primary" data-action="start" disabled={locked || startDisabled} onClick={() => void start()}
          title={resumable ? titles.resume ?? t("Resume the run") : titles.start ?? t("Start")}>
          <Play aria-hidden="true" /> <span>{resumable ? t("Resume") : t("Start")}</span>
        </button>
      )}
    </div>
  );
}

/** The shared copilot header: agent chip, status pill, run control, counters and rail toggle, in that order in every copilot. */
export function CopilotCommandBar({ ariaLabel, layout, agent, status, run, paused, counters, rail, children }: {
  ariaLabel: string;
  layout: "split" | "stacked";
  agent: ReactNode;
  status: CopilotStatusProps;
  run: CopilotRunProps;
  /** The copilot's Paused flag, for copilots whose run is separate from it: Start and Stop set it, the pill reads Stopped while set. */
  paused?: CopilotPausedProps;
  /** The pane's own .jc-counters element. */
  counters?: ReactNode;
  rail: { open: boolean; collapseLabel: string; expandLabel: string; onToggle(): void };
  /** Under the status (the Engineer Copilot's needs-you list). */
  children?: ReactNode;
}) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const needs = status.needsYou ?? 0;
  const needsText = t(needs === 1 ? "{count} needs you" : "{count} need you", { count: needs });
  const off = paused?.checked ?? false;
  return (
    <header className="jc-bar" aria-label={ariaLabel} data-layout={layout}>
      <div className="jc-bar-row primary">
        {agent}
        <div className={`jc-run-pill state-${off ? "stopped" : status.tone}`} role="status" aria-live="polite">
          {status.lead}
          <span className="jc-run-label">{off ? t("Stopped") : status.label}</span>
          {status.started && !off ? <span className="jc-run-queue" data-started-by={status.started.by} title={t("Who started this run, and when")}>
            {t(STARTED_BY[status.started.by], { time: new Date(status.started.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) })}</span> : null}
          {status.next && !off && run.state === "IDLE" && Date.parse(status.next.at) > Date.now() ? <span className="jc-run-queue" data-next-start={status.next.reason} title={t("When its schedule starts the copilot next")}>
            {t(NEXT_START[status.next.reason], { time: nextTime(new Date(status.next.at)) })}</span> : null}
          {status.details}
          {needs ? (status.onNeedsYou
            ? <button type="button" className="jc-run-needs" aria-expanded={status.needsExpanded} aria-controls={status.needsControls} title={status.needsTitle} onClick={status.onNeedsYou}>{needsText}</button>
            : <span className="jc-run-needs" title={status.needsTitle}>{needsText}</span>) : null}
        </div>
        {children}
      </div>
      <div className="jc-bar-row secondary">
        <CopilotRunControls {...run} paused={paused} />
        {counters}
        <div className="jc-bar-toggles">
          {layout === "split" ? (
            <button type="button" className={`jc-icon-button${rail.open ? " selected" : ""}`} aria-pressed={rail.open} aria-label={rail.open ? rail.collapseLabel : rail.expandLabel} title={rail.open ? t("Collapse rail") : t("Expand rail")} onClick={rail.onToggle}>
              <PanelRight aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>
      {status.now ? <p className="jc-bar-now" title={status.now.message}><time dateTime={status.now.createdAt}>{relativeTime(status.now.createdAt, Date.now(), language)}</time> {status.now.message}</p> : null}
    </header>
  );
}
