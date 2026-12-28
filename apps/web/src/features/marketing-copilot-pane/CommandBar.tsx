import type { CopilotRunStart } from "@space/contracts";
import type { MarketingCopilotAutonomy, MarketingRunCounters, MarketingRunView, Pane } from "@space/contracts";
import { AgentChip } from "../copilot-kit/AgentChip.js";
import { MARKETING_COPILOT_KIND } from "../copilot-kit/copilot-kind.js";
import type { CopilotRuntimeOption } from "../copilot-kit/copilot-runtimes.js";
import { CopilotCommandBar, type CopilotStatusProps } from "../copilot-kit/CopilotCommandBar.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";
import { AUTONOMY_TEXT } from "./SetupTab.js";

const RUN_LABEL = { IDLE: "Idle", RUNNING: "Running", PAUSED: "Paused", STOPPED: "Stopped" } as const;

/** Agent chip with runtime picker, run state and autonomy, the channels in use, run controls and the compact toggles. */
export function MarketingCommandBar({ pane, runtimeOptions, autonomy, started, next, now, channels, paused, runState, counters, needsYou, backlog, runBusy, onRun, railOpen, layout = "split", switching, onSwitchRuntime, onSetDefault, onTogglePaused, onToggleRail }: {
  pane: Pane;
  runtimeOptions: CopilotRuntimeOption[];
  autonomy: MarketingCopilotAutonomy;
  /** Channels switched on / all channels. */
  channels: { enabled: number; total: number };
  paused: boolean;
  runState: MarketingRunView["status"];
  started?: CopilotRunStart | null;
  next?: CopilotStatusProps["next"];
  now?: CopilotStatusProps["now"];
  counters: MarketingRunCounters | null;
  /** Reviews, questions and proposals waiting for the operator. */
  needsYou: number;
  /** Briefs and due posts waiting for the agent. */
  backlog: number;
  runBusy: boolean;
  onRun(action: "start" | "pause" | "stop"): void;
  railOpen: boolean;
  /** Stacked (phone) layout: no rail toggle; the rail tabs live at the bottom of the pane. */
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
    <CopilotCommandBar ariaLabel={t("Marketing Copilot command bar")} layout={layout}
      agent={<AgentChip kind={MARKETING_COPILOT_KIND} pane={pane} runtimeOptions={runtimeOptions} switching={switching} onSwitchRuntime={onSwitchRuntime} onSetDefault={onSetDefault} />}
      status={{ tone: runState === "RUNNING" ? "running" : runState === "PAUSED" ? "paused" : "idle", label: `${t(RUN_LABEL[runState])} · ${t(AUTONOMY_TEXT[autonomy].label)}`,
        details: <><span className="jc-run-queue" title={t("Channels the copilot may use")}>{t("{enabled}/{total} channels", { enabled: channels.enabled, total: channels.total })}</span>
          {backlog ? <span className="jc-run-queue" title={t("Briefs and due posts waiting for the copilot")}>{t("{count} queued", { count: backlog })}</span> : null}</>,
        needsYou, needsTitle: t("Reviews, questions or proposals waiting for you"), started, next, now }}
      run={{ state: runState, busy: runBusy, onRun, titles: { start: t("Work through your briefs and publish approved posts that are due") } }}
      counters={counters ? (
        <div className="jc-counters" aria-label={t("Last 24 hours, every run")} title={t("Last 24 hours, every run")}>
          <span className="jc-counter" title={t("Drafts written")}><strong>{counters.drafted}</strong> {t("drafted")}</span>
          <span className="jc-counter ok" title={t("Posts published")}><strong>{counters.published}</strong> {t("published")}</span>
          {counters.failed ? <span className="jc-counter warn" title={t("Publications that failed")}><strong>{counters.failed}</strong> {t("failed")}</span> : null}
        </div>
      ) : null}
      paused={{ checked: paused, onChange: onTogglePaused }}
      rail={{ open: railOpen, collapseLabel: t("Collapse the copilot rail"), expandLabel: t("Expand the copilot rail"), onToggle: onToggleRail }} />
  );
}
