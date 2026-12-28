import type { CopilotRunStart } from "@space/contracts";
import type { FreelanceCopilotAutonomy, FreelanceRunCounters, FreelanceRunView, Pane } from "@space/contracts";
import { AgentChip } from "../copilot-kit/AgentChip.js";
import { FREELANCE_COPILOT_KIND } from "../copilot-kit/copilot-kind.js";
import type { CopilotRuntimeOption } from "../copilot-kit/copilot-runtimes.js";
import { CopilotCommandBar, type CopilotStatusProps } from "../copilot-kit/CopilotCommandBar.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";
import { AUTONOMY_TEXT } from "./SetupTab.js";

const RUN_LABEL = { IDLE: "Idle", RUNNING: "Running", PAUSED: "Paused", STOPPED: "Stopped" } as const;

/** Agent chip with runtime picker, run state and autonomy, the platforms in use, run controls and the compact toggles. */
export function FreelanceCommandBar({ pane, runtimeOptions, autonomy, started, next, now, channels, paused, runState, counters, needsYou, backlog, runBusy, onRun, railOpen, layout = "split", switching, onSwitchRuntime, onSetDefault, onTogglePaused, onToggleRail }: {
  pane: Pane;
  runtimeOptions: CopilotRuntimeOption[];
  autonomy: FreelanceCopilotAutonomy;
  /** Platforms switched on / all platforms. */
  channels: { enabled: number; total: number };
  paused: boolean;
  runState: FreelanceRunView["status"];
  started?: CopilotRunStart | null;
  next?: CopilotStatusProps["next"];
  now?: CopilotStatusProps["now"];
  counters: FreelanceRunCounters | null;
  /** Ready clients, reviews, questions and accounts waiting for the operator. */
  needsYou: number;
  /** Briefs, mails, approved messages and follow-ups waiting for the agent. */
  backlog: number;
  runBusy: boolean;
  onRun(action: "start" | "pause" | "stop"): void;
  railOpen: boolean;
  layout?: "split" | "stacked";
  switching: boolean;
  onSwitchRuntime(runtimeId: string): void;
  onSetDefault(): void;
  onTogglePaused(checked: boolean): unknown;
  onToggleRail(): void;
}) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  return (
    <CopilotCommandBar ariaLabel={t("Freelance Copilot command bar")} layout={layout}
      agent={<AgentChip kind={FREELANCE_COPILOT_KIND} pane={pane} runtimeOptions={runtimeOptions} switching={switching} onSwitchRuntime={onSwitchRuntime} onSetDefault={onSetDefault} />}
      status={{ tone: runState === "RUNNING" ? "running" : runState === "PAUSED" ? "paused" : "idle", label: `${t(RUN_LABEL[runState])} · ${t(AUTONOMY_TEXT[autonomy].label)}`,
        details: <><span className="jc-run-queue" title={t("Platforms the copilot may use")}>{t("{enabled}/{total} platforms", { enabled: channels.enabled, total: channels.total })}</span>
          {backlog ? <span className="jc-run-queue" title={t("Briefs, mails, approved messages and follow-ups waiting for the copilot")}>{t("{count} queued", { count: backlog })}</span> : null}</>,
        needsYou, needsTitle: t("Ready clients, reviews, questions or accounts waiting for you"), started, next, now }}
      run={{ state: runState, busy: runBusy, onRun, titles: { start: t("Work through briefs, new mail, approved messages and due follow-ups") } }}
      counters={counters ? (
        <div className="jc-counters" aria-label={t("Last 24 hours, every run")} title={t("Last 24 hours, every run")}>
          <span className="jc-counter" title={t("Proposals and messages written")}><strong>{counters.drafted}</strong> {t("drafted")}</span>
          <span className="jc-counter ok" title={t("Proposals and messages sent")}><strong>{counters.sent}</strong> {t("sent")}</span>
          {counters.failed ? <span className="jc-counter warn" title={t("Sends that failed")}><strong>{counters.failed}</strong> {t("failed")}</span> : null}
        </div>
      ) : null}
      paused={{ checked: paused, onChange: onTogglePaused }}
      rail={{ open: railOpen, collapseLabel: t("Collapse the copilot rail"), expandLabel: t("Expand the copilot rail"), onToggle: onToggleRail }} />
  );
}
