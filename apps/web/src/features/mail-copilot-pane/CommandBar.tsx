import type { CopilotRunStart } from "@space/contracts";
import type { MailCopilotAutonomy, Pane } from "@space/contracts";
import { AgentChip } from "../copilot-kit/AgentChip.js";
import { MAIL_COPILOT_KIND } from "../copilot-kit/copilot-kind.js";
import type { CopilotRuntimeOption } from "../copilot-kit/copilot-runtimes.js";
import { CopilotCommandBar, type CopilotStatusProps } from "../copilot-kit/CopilotCommandBar.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";

const AUTONOMY_LABEL: Record<MailCopilotAutonomy, string> = { ASSIST: "Assist", RULES: "Rules", FULL: "Full" };

export interface MailCommandBarProps {
  pane: Pane;
  runtimeOptions: CopilotRuntimeOption[];
  autonomy: MailCopilotAutonomy;
  /** Google accounts this pane works with / allowed for Space. */
  accountCount: { used: number; total: number };
  paused: boolean;
  runState: "IDLE" | "RUNNING" | "PAUSED" | "STOPPED";
  started?: CopilotRunStart | null;
  next?: CopilotStatusProps["next"];
  now?: CopilotStatusProps["now"];
  counters: { taken: number; replied: number; drafted: number; archived: number; needsUser: number } | null;
  /** Reviews and questions waiting for the operator. */
  needsYou: number;
  runBusy: boolean;
  onRun(action: "start" | "pause" | "stop"): void;
  railOpen: boolean;
  /** Stacked (phone) layout: two rows, no rail toggle; the rail tabs live at the bottom of the pane. */
  layout?: "split" | "stacked";
  switching: boolean;
  onSwitchRuntime(runtimeId: string): void;
  onSetDefault(): void;
  onTogglePaused(checked: boolean): unknown;
  onToggleRail(): void;
}

/** Agent chip with runtime picker, the autonomy level, the accounts in use and the compact toggles. */
const RUN_LABEL = { IDLE: "Idle", RUNNING: "Running", PAUSED: "Paused", STOPPED: "Stopped" } as const;

export function MailCommandBar({ pane, runtimeOptions, autonomy, started, next, now, accountCount, paused, runState, counters, needsYou, runBusy, onRun, railOpen, layout = "split", switching, onSwitchRuntime, onSetDefault, onTogglePaused, onToggleRail }: MailCommandBarProps) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  return (
    <CopilotCommandBar ariaLabel={t("Mail Copilot command bar")} layout={layout}
      agent={<AgentChip kind={MAIL_COPILOT_KIND} pane={pane} runtimeOptions={runtimeOptions} switching={switching} onSwitchRuntime={onSwitchRuntime} onSetDefault={onSetDefault} />}
      status={{ tone: runState === "RUNNING" ? "running" : runState === "PAUSED" ? "paused" : "idle", label: `${t(RUN_LABEL[runState])} · ${t(AUTONOMY_LABEL[autonomy])}`,
        details: <span className="jc-run-queue" title={t("Google accounts this pane works with")}>{t(accountCount.total === 1 ? "{used}/{total} account" : "{used}/{total} accounts", accountCount)}</span>,
        needsYou, needsTitle: t("Reviews or questions waiting for you"), started, next, now }}
      run={{ state: runState, busy: runBusy, startDisabled: accountCount.used === 0, onRun,
        titles: { start: t("Start working through new mail and the backlog") } }}
      counters={counters ? (
        <div className="jc-counters" aria-label={t("Last 24 hours, every run")} title={t("Last 24 hours, every run")}>
          <span className="jc-counter" title={t("Items taken")}><strong>{counters.taken}</strong> {t("taken")}</span>
          <span className="jc-counter ok" title={t("Replies sent")}><strong>{counters.replied}</strong> {t("replied")}</span>
          <span className="jc-counter" title={t("Drafts saved")}><strong>{counters.drafted}</strong> {t("drafted")}</span>
          <span className="jc-counter" title={t("Archived")}><strong>{counters.archived}</strong> {t("archived")}</span>
          {counters.needsUser ? <span className="jc-counter warn" title={t("Waiting for you")}><strong>{counters.needsUser}</strong> {t("need you")}</span> : null}
        </div>
      ) : null}
      paused={{ checked: paused, onChange: onTogglePaused }}
      rail={{ open: railOpen, collapseLabel: t("Collapse the copilot rail"), expandLabel: t("Expand the copilot rail"), onToggle: onToggleRail }} />
  );
}
