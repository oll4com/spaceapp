import type { ReactNode } from "react";
import { SpaceToggle } from "../ui-controls/SpaceToggle.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";
import { Pause, PanelRight, Play, Square } from "../ui-theme/app-icons.js";

export type CopilotRunState = "IDLE" | "RUNNING" | "PAUSED" | "STOPPED";
export type CopilotRunAction = "start" | "pause" | "stop";

export interface CopilotRunProps {
  state: CopilotRunState;
  busy?: boolean;
  startDisabled?: boolean;
  /** Translated tooltips; the defaults name the action. */
  titles?: { start?: string; resume?: string; pause?: string; stop?: string };
  /** Copilots without a run loop flip their Paused flag: Start and Pause only, no Stop. */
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
}

/** The one Start / Resume / Pause / Stop control every copilot shows: same shape, icon and label in every pane. */
export function CopilotRunControls({ state, busy = false, startDisabled = false, titles = {}, noStop = false, onRun }: CopilotRunProps) {
  const language = useUiLanguage();
  const t = (text: string) => uiText(language, text);
  const resumable = state === "PAUSED" && !noStop;
  return (
    <div className="jc-run-controls" role="group" aria-label={t("Run controls")} data-state={state.toLowerCase()}>
      {state === "RUNNING" ? (
        <button type="button" className="jc-button jc-run-button" data-action="pause" disabled={busy} onClick={() => onRun("pause")} title={titles.pause ?? t("Pause")}>
          <Pause aria-hidden="true" /> <span>{t("Pause")}</span>
        </button>
      ) : (
        <button type="button" className="jc-button jc-run-button primary" data-action="start" disabled={busy || startDisabled} onClick={() => onRun("start")}
          title={resumable ? titles.resume ?? t("Resume the run") : titles.start ?? t("Start")}>
          <Play aria-hidden="true" /> <span>{resumable ? t("Resume") : t("Start")}</span>
        </button>
      )}
      {!noStop && (state === "RUNNING" || state === "PAUSED") ? (
        <button type="button" className="jc-button jc-run-button ghost danger" data-action="stop" disabled={busy} onClick={() => onRun("stop")} title={titles.stop ?? t("Stop the run")}>
          <Square aria-hidden="true" /> <span>{t("Stop")}</span>
        </button>
      ) : null}
    </div>
  );
}

/** The shared copilot header: agent chip, status pill, run control, counters, Paused toggle and rail toggle, in that order in every copilot. */
export function CopilotCommandBar({ ariaLabel, layout, agent, status, run, paused, counters, rail, children }: {
  ariaLabel: string;
  layout: "split" | "stacked";
  agent: ReactNode;
  status: CopilotStatusProps;
  run: CopilotRunProps;
  /** The copilot's Paused switch, for copilots whose run is separate from it. */
  paused?: { checked: boolean; disabled?: boolean; title?: string; onChange(checked: boolean): void };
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
  return (
    <header className="jc-bar" aria-label={ariaLabel} data-layout={layout}>
      <div className="jc-bar-row primary">
        {agent}
        <div className={`jc-run-pill state-${status.tone}`} role="status" aria-live="polite">
          {status.lead}
          <span className="jc-run-label">{status.label}</span>
          {status.details}
          {needs ? (status.onNeedsYou
            ? <button type="button" className="jc-run-needs" aria-expanded={status.needsExpanded} aria-controls={status.needsControls} title={status.needsTitle} onClick={status.onNeedsYou}>{needsText}</button>
            : <span className="jc-run-needs" title={status.needsTitle}>{needsText}</span>) : null}
        </div>
        {children}
      </div>
      <div className="jc-bar-row secondary">
        <CopilotRunControls {...run} />
        {counters}
        <div className="jc-bar-toggles">
          {paused ? <SpaceToggle compact className="jc-toggle" label={t("Paused")} title={paused.title} checked={paused.checked} disabled={paused.disabled} onChange={paused.onChange} /> : null}
          {layout === "split" ? (
            <button type="button" className={`jc-icon-button${rail.open ? " selected" : ""}`} aria-pressed={rail.open} aria-label={rail.open ? rail.collapseLabel : rail.expandLabel} title={rail.open ? t("Collapse rail") : t("Expand rail")} onClick={rail.onToggle}>
              <PanelRight aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>
    </header>
  );
}
