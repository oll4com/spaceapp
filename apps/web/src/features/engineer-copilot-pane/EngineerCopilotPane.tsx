import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { Pane } from "@space/contracts";
import { api } from "../../api.js";
import { AgentChip } from "../copilot-kit/AgentChip.js";
import { CopilotNotice } from "../copilot-kit/CopilotNotice.js";
import { CopilotRail, type CopilotRailTabDefinition } from "../copilot-kit/CopilotRail.js";
import { ENGINEER_COPILOT_KIND } from "../copilot-kit/copilot-kind.js";
import { useCopilotLayout } from "../copilot-kit/copilot-layout.js";
import { copilotRuntimeOptions } from "../copilot-kit/copilot-runtimes.js";
import { RAIL_DEFAULT_WIDTH, RAIL_MAX_WIDTH, RAIL_MIN_WIDTH, readRailPreference, writeRailPreference, type RailPreference } from "../copilot-kit/rail-preference.js";
import { useCopilotAgent } from "../copilot-kit/useCopilotAgent.js";
import { onPaneTarget } from "../notifications/pane-target.js";
import { SpaceToggle } from "../ui-controls/SpaceToggle.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";
import { Activity, Brain, PanelRight, Settings, Terminal, Wrench } from "../ui-theme/app-icons.js";
import { ActivityTab } from "./ActivityTab.js";
import { MemoryTab } from "./MemoryTab.js";
import { ProjectsView } from "./ProjectsView.js";
import { SetupTab } from "./SetupTab.js";
import { engineerCounts, openQuestions } from "./types.js";
import { useEngineerCopilotData } from "./useEngineerCopilot.js";
import "../copilot-kit/copilot-pane.css";
import "./engineer-copilot-pane.css";

export interface EngineerCopilotPaneProps {
  pane: Pane;
  isVisible: boolean;
  /** The lead's agent terminal, rendered by PaneCard with its usual props. */
  terminal: ReactNode;
}

export type EngineerRailTab = "projects" | "activity" | "memory" | "setup" | "terminal";
const RAIL_TABS: readonly EngineerRailTab[] = ["activity", "memory", "setup", "terminal"];
const TAB_LABELS: Record<EngineerRailTab, string> = { projects: "Projects", activity: "Activity", memory: "Memory", setup: "Setup", terminal: "Terminal" };
const TAB_ICONS = { projects: Wrench, activity: Activity, memory: Brain, setup: Settings, terminal: Terminal } as const;

/** The tabs a layout offers: the projects board is a tab of its own only when stacked. */
export function tabsForLayout(layout: "split" | "stacked"): EngineerRailTab[] {
  return layout === "stacked" ? ["projects", ...RAIL_TABS] : [...RAIL_TABS];
}

/**
 * The Engineer Copilot lead pane: the projects board (needs you, running, backlog, finished), a command bar (agent, counts, Paused)
 * and the copilot kit's rail with Activity (workers' questions, events), Memory, Setup and the lead's terminal, which stays mounted.
 */
export function EngineerCopilotPane({ pane, isVisible, terminal }: EngineerCopilotPaneProps) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const data = useEngineerCopilotData(pane, isVisible);
  const state = data.state;
  const paneRef = useRef<HTMLDivElement | null>(null);
  const layout = useCopilotLayout(paneRef);
  const railKey = `space:engineer-copilot:rail:${pane.id}`;
  const [rail, setRail] = useState<RailPreference<EngineerRailTab>>(() => readRailPreference(railKey, ["projects", ...RAIL_TABS], "activity"));
  const [notice, setNotice] = useState<string | null>(null);
  const resizeRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const runtimeOptions = useMemo(() => copilotRuntimeOptions(data.runtimes, ENGINEER_COPILOT_KIND), [data.runtimes]);
  const onSwitched = useCallback(() => { setRail((current) => ({ ...current, collapsed: false, tab: "terminal" })); void data.refresh(); }, [data]);
  const agent = useCopilotAgent({ kind: ENGINEER_COPILOT_KIND, pane, runtimeOptions, onSwitched, onNotice: setNotice });

  useEffect(() => { writeRailPreference(railKey, rail); }, [railKey, rail]);
  useEffect(() => onPaneTarget(pane.id, (target) => {
    if (/^(question|event):/.test(target)) setRail((current) => ({ ...current, collapsed: false, tab: "activity" }));
    else if (target === "setup") setRail((current) => ({ ...current, collapsed: false, tab: "setup" }));
  }), [pane.id]);

  const togglePaused = useCallback(async (paused: boolean) => {
    if (!state) return;
    data.setMetadata({ ...state.metadata, settings: { ...state.metadata.settings, paused } });
    try { data.setMetadata((await api.updateEngineerCopilotSettings(pane.id, { ...state.metadata.settings, paused })).metadata); } catch { void data.refresh(); }
  }, [data, pane.id, state]);

  const selectTab = useCallback((tab: EngineerRailTab) => setRail((current) => ({ ...current, tab, collapsed: false })), []);
  const toggleRail = useCallback(() => setRail((current) => ({ ...current, collapsed: !current.collapsed })), []);
  const onResizeStart = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (rail.collapsed) return;
    resizeRef.current = { startX: event.clientX, startWidth: rail.width };
    event.currentTarget.setPointerCapture(event.pointerId);
  }, [rail.collapsed, rail.width]);
  const onResizeMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const start = resizeRef.current;
    if (!start) return;
    const width = Math.min(RAIL_MAX_WIDTH, Math.max(RAIL_MIN_WIDTH, start.startWidth + (start.startX - event.clientX)));
    setRail((current) => current.width === width ? current : { ...current, width });
  }, []);
  const onResizeEnd = useCallback(() => { resizeRef.current = null; }, []);

  const projects = state?.projects ?? [];
  const { running, waiting, held } = engineerCounts(projects);
  const needsYou = held + openQuestions(state?.events ?? []).length;
  const paused = state?.metadata.settings.paused ?? false;
  const tabs: CopilotRailTabDefinition<EngineerRailTab>[] = tabsForLayout(layout).map((id) => ({ id, label: TAB_LABELS[id], icon: TAB_ICONS[id],
    badge: id === "activity" ? needsYou || null : id === "projects" ? running || null : null, available: true }));
  const available = tabsForLayout(layout);
  const activeTab = available.includes(rail.tab as EngineerRailTab) ? rail.tab as EngineerRailTab : "activity";
  const railOpen = layout === "stacked" || !rail.collapsed;
  const boardShown = layout === "split" || activeTab === "projects" || rail.collapsed;

  return (
    <div ref={paneRef} className="jc-pane ec-pane" data-pane-id={pane.id} data-layout={layout} data-rail={railOpen ? "open" : "collapsed"}
      style={{ "--jc-rail-width": `${rail.width}px` } as React.CSSProperties}>
      <header className="jc-bar" aria-label={t("Engineer Copilot command bar")} data-layout={layout}>
        <div className="jc-bar-row primary">
          <AgentChip kind={ENGINEER_COPILOT_KIND} pane={pane} runtimeOptions={runtimeOptions} switching={agent.switching} onSwitchRuntime={(runtimeId) => void agent.switchAgent(runtimeId)} onSetDefault={() => void agent.setAsDefault()} />
          <div className={`jc-run-pill state-${paused ? "paused" : running ? "running" : "idle"}`} role="status" aria-live="polite">
            <span className="jc-run-label">{!state ? t("Loading") : paused ? t("Paused") : t("{running} running · {waiting} waiting", { running, waiting })}</span>
            {needsYou ? <span className="jc-run-needs" title={t("Questions and decisions waiting for you")}>{needsYou === 1 ? t("{count} needs you", { count: needsYou }) : t("{count} need you", { count: needsYou })}</span> : null}
          </div>
        </div>
        <div className="jc-bar-row secondary">
          <div className="jc-bar-toggles">
            <SpaceToggle compact className="jc-toggle" label={t("Paused")} checked={paused} disabled={!state} onChange={(checked) => void togglePaused(checked)} />
            {layout === "split" ? (
              <button type="button" className={`jc-icon-button${railOpen ? " selected" : ""}`} aria-pressed={railOpen} aria-label={railOpen ? t("Collapse the Engineer Copilot rail") : t("Expand the Engineer Copilot rail")} title={railOpen ? t("Collapse rail") : t("Expand rail")} onClick={toggleRail}>
                <PanelRight aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>
      </header>
      <CopilotNotice text={notice || data.error} loaded={Boolean(state)} />
      <div className="jc-body">
        <section className="jc-main ec-main" aria-label={t("Projects")} data-active={boardShown ? "true" : "false"} aria-hidden={boardShown ? undefined : "true"}>
          <ProjectsView paneId={pane.id} projects={projects} onChanged={() => void data.refresh()} />
        </section>
        <div className="jc-rail-handle" role="separator" aria-orientation="vertical" aria-label={t("Resize the Engineer Copilot rail")} aria-hidden={rail.collapsed ? "true" : undefined}
          onPointerDown={onResizeStart} onPointerMove={onResizeMove} onPointerUp={onResizeEnd} onPointerCancel={onResizeEnd} onDoubleClick={() => setRail((current) => ({ ...current, width: RAIL_DEFAULT_WIDTH }))} />
        <CopilotRail firstRead={{ text: notice || data.error, loaded: Boolean(state) }} tabs={tabs} active={activeTab} collapsed={rail.collapsed} layout={layout} onSelect={selectTab}>
          {railOpen && activeTab === "activity" ? <ActivityTab paneId={pane.id} events={state?.events ?? []} onChanged={() => void data.refresh()} /> : null}
          {railOpen && activeTab === "memory" ? <MemoryTab paneId={pane.id} /> : null}
          {railOpen && activeTab === "setup" && state ? <SetupTab paneId={pane.id} metadata={state.metadata} onChange={data.setMetadata} /> : null}
          <div key={agent.terminalKey} className="jc-panel-terminal" role="tabpanel" id="jc-panel-terminal" aria-labelledby="jc-tab-terminal" data-active={railOpen && activeTab === "terminal" ? "true" : "false"}>
            {terminal}
          </div>
        </CopilotRail>
      </div>
    </div>
  );
}
