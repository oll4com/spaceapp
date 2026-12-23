import type { CopilotRunStart } from "@space/contracts";
import type { JobApplyRunCounters, JobApplyStats, Pane, UiLanguage } from "@space/contracts";
import { AgentChip } from "../copilot-kit/AgentChip.js";
import { CopilotCommandBar, type CopilotStatusProps } from "../copilot-kit/CopilotCommandBar.js";
import { JOB_COPILOT_KIND } from "../copilot-kit/copilot-kind.js";
import { uiText, useUiLanguage } from "../ui-language/ui-language.js";
import type { JobCopilotRuntimeOption } from "./agent-runtimes.js";
import type { JobApplyTodayCounts } from "./useJobApply.js";

export type JobCopilotRunState = "IDLE" | "RUNNING" | "PAUSED" | "STOPPED";

export interface CommandBarProps {
  pane: Pane;
  runtimeOptions: JobCopilotRuntimeOption[];
  counts: JobApplyTodayCounts;
  /** Totals since the first day; the counters fall back to today's when missing. */
  stats?: JobApplyStats | null;
  runState: JobCopilotRunState;
  started?: CopilotRunStart | null;
  now?: CopilotStatusProps["now"];
  /** Every run of the last 24 hours summed (operator 19/12). */
  last24h?: JobApplyRunCounters | null;
  /** Completed / total of the current run; null when idle. */
  progress: { done: number; total: number } | null;
  paused: boolean;
  railOpen: boolean;
  /** Stacked (phone) layout: two rows, no rail toggle; the rail tabs live at the bottom of the pane. */
  layout?: "split" | "stacked";
  switching: boolean;
  /** Pending questions or reviews the operator owes the copilot. */
  needsYou: number;
  runBusy: boolean;
  onRun(action: "start" | "pause" | "stop"): void;
  onSwitchRuntime(runtimeId: string): void;
  /** A fresh conversation on the same agent; the current one stays in the task history. */
  onNewSession?(): void;
  /** New Job Copilot panes open with this pane's agent and account. */
  onSetDefault(): void;
  onTogglePaused(checked: boolean): unknown;
  onToggleRail(): void;
}

function ProgressRing({ progress, state }: { progress: { done: number; total: number } | null; state: JobCopilotRunState }) {
  const ratio = progress && progress.total > 0 ? Math.min(1, progress.done / progress.total) : 0;
  const radius = 7;
  const circumference = 2 * Math.PI * radius;
  return (
    <svg className="jc-run-ring" viewBox="0 0 18 18" aria-hidden="true" data-state={state.toLowerCase()}>
      <circle cx="9" cy="9" r={radius} className="jc-run-ring-track" />
      <circle cx="9" cy="9" r={radius} className="jc-run-ring-value" strokeDasharray={circumference} strokeDashoffset={circumference * (1 - ratio)} />
    </svg>
  );
}

const RUN_LABEL: Record<JobCopilotRunState, string> = { IDLE: "Idle", RUNNING: "Running", PAUSED: "Paused", STOPPED: "Stopped" };

/** "2026-10-13" → "Oct 13", read as a local calendar day. */
export function shortDay(day: string, language: UiLanguage = "en"): string {
  return new Date(`${day}T00:00:00`).toLocaleDateString(language === "el" ? "el" : "en", { month: "short", day: "numeric" });
}

type Translate = (text: string, vars?: Record<string, string | number>) => string;

/** A counter with its number in bold: the words are the translation of `text` (it holds a `{count}` slot), so a language puts the number where it belongs. */
export function Counted({ text, count, t }: { text: string; count: number; t: Translate }) {
  const [before = "", after = ""] = t(text, { count: "\u0000" }).split("\u0000");
  return <>{before}<strong>{count}</strong>{after}</>;
}

/** Agent chip with runtime picker, run state, the counters since the first day and the compact toggles. */
export function CommandBar({ pane, runtimeOptions, counts, stats = null, runState, started, now, last24h = null, progress, paused, railOpen, layout = "split", switching, needsYou, runBusy, onRun, onSwitchRuntime, onNewSession, onSetDefault, onTogglePaused, onToggleRail }: CommandBarProps) {
  const language = useUiLanguage();
  const t: Translate = (text, vars) => uiText(language, text, vars);
  const shown = stats?.totals ?? counts;
  const since = stats?.firstDay ? shortDay(stats.firstDay, language) : null;
  return (
    <CopilotCommandBar ariaLabel={t("Job Copilot command bar")} layout={layout}
      agent={<AgentChip kind={JOB_COPILOT_KIND} pane={pane} runtimeOptions={runtimeOptions} switching={switching} onSwitchRuntime={onSwitchRuntime} onNewSession={onNewSession} onSetDefault={onSetDefault} />}
      status={{ tone: runState === "RUNNING" ? "running" : runState === "PAUSED" ? "paused" : "idle", label: `${t(RUN_LABEL[runState])}${progress ? ` ${progress.done}/${progress.total}` : ""}`,
        lead: <ProgressRing progress={progress} state={runState} />,
        details: <>
          <span className="jc-run-queue" title={t("Queued postings")}>{t("{count} queued", { count: counts.queued })}</span>
          {counts.deferred ? <span className="jc-run-queue" title={t("Waiting for an employer limit; the next one is free on {date}", { date: counts.nextFreeAt?.slice(0, 10) ?? "" })}>{t("{count} deferred", { count: counts.deferred })}</span> : null}
        </>,
        needsYou, needsTitle: t("Questions or reviews waiting for you"), started, now }}
      run={{ state: runState, busy: runBusy, onRun, titles: {
        start: counts.queued > 0 ? t("Start working through the queue")
          : counts.deferred ? t("Find new postings, queue them and apply (every queued posting waits for an employer limit; the next one is free on {date})", { date: counts.nextFreeAt?.slice(0, 10) ?? "" })
            : t("Find new postings, queue them and apply"),
        stop: t("Stop the run; the current application keeps its state") } }}
      counters={
        <div className="jc-counters" aria-label={since ? t("Since {day}", { day: since }) : t("Today")}
          title={[stats ? (stats.today.failed
            ? t("Today: {applied} applied, {verified} verified, {failed} failed", { applied: stats.today.applied, verified: stats.today.verified, failed: stats.today.failed })
            : t("Today: {applied} applied, {verified} verified", { applied: stats.today.applied, verified: stats.today.verified })) : null,
          last24h ? t("Last 24 h: {submitted} submitted, {verified} verified, {failed} failed", { submitted: last24h.submitted, verified: last24h.verified, failed: last24h.failed }) : null]
            .filter(Boolean).join("\n") || undefined}>
          <span className="jc-counter" title={since ? t("Submitted since {day}", { day: since }) : t("Submitted today")}><Counted t={t} text="{count} applied" count={shown.applied} /></span>
          <span className="jc-counter ok" title={since ? t("Verified with evidence since {day}", { day: since }) : t("Verified with evidence today")}><Counted t={t} text="{count} verified" count={shown.verified} /></span>
          {shown.failed ? <span className="jc-counter bad" title={since ? t("Failed since {day}", { day: since }) : t("Failed today")}><Counted t={t} text="{count} failed" count={shown.failed} /></span> : null}
          {shown.needsUser ? <span className="jc-counter warn" title={t("Waiting for you")}><Counted t={t} text="{count} need you" count={shown.needsUser} /></span> : null}
        </div>
      }
      paused={{ checked: paused, onChange: onTogglePaused }}
      rail={{ open: railOpen, collapseLabel: t("Collapse the copilot rail"), expandLabel: t("Expand the copilot rail"), onToggle: onToggleRail }} />
  );
}
