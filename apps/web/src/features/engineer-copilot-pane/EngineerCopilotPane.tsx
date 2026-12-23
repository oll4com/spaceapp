import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { Pane } from "@space/contracts";
import { api } from "../../api.js";
import { AgentChip } from "../copilot-kit/AgentChip.js";
import { CopilotCommandBar } from "../copilot-kit/CopilotCommandBar.js";
import { CopilotNotice } from "../copilot-kit/CopilotNotice.js";
import { CopilotRail, type CopilotRailTabDefinition } from "../copilot-kit/CopilotRail.js";
import { ENGINEER_COPILOT_KIND } from "../copilot-kit/copilot-kind.js";
import { useCopilotLayout } from "../copilot-kit/copilot-layout.js";
import { copilotRuntimeOptions } from "../copilot-kit/copilot-runtimes.js";
import { RAIL_DEFAULT_WIDTH, RAIL_MAX_WIDTH, RAIL_MIN_WIDTH, readRailPreference, writeRailPreference, type RailPreference } from "../copilot-kit/rail-preference.js";
import { useCopilotAgent } from "../copilot-kit/useCopilotAgent.js";
import { onPaneTarget } from "../notifications/pane-target.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";
import { Activity, Brain, Settings, Terminal, Wrench } from "../ui-theme/app-icons.js";
import { ActivityTab } from "./ActivityTab.js";
import { MemoryTab } from "./MemoryTab.js";
import { ProjectsView } from "./ProjectsView.js";
import { SetupTab } from "./SetupTab.js";
import { engineerCounts, engineerNeedsYou, type EngineerNeedsYouItem } from "./types.js";
import { useEngineerCopilotData } from "./useEngineerCopilot.js";
import "../copilot-kit/copilot-pane.css";
import "./engineer-copilot-pane.css";

export interface EngineerCopilotPaneProps {
  pane: Pane;
  isVisible: boolean;
  /** The lead's agent terminal, rendered by PaneCard with its usual props. */
  terminal: ReactNode;
  /** The CLI of one worker tab; only the selected one is mounted (operator 23/12). */
  renderTab?(tab: Pane): ReactNode;
}

export type EngineerRailTab = "projects" | "activity" | "memory" | "setup" | "terminal";
const RAIL_TABS: readonly EngineerRailTab[] = ["activity", "memory", "setup", "terminal"];
const TAB_LABELS: Record<EngineerRailTab, string> = { projects: "Projects", activity: "Activity", memory: "Memory", setup: "Setup", terminal: "Terminal" };
const NEEDS_KIND_LABEL: Record<EngineerNeedsYouItem["kind"], string> = { DECISION: "Decision", BLOCKED: "Blocked", QUESTION: "Question" };
const TAB_ICONS = { projects: Wrench, activity: Activity, memory: Brain, setup: Settings, terminal: Terminal } as const;

/** The tabs a layout offers: the projects board is a tab of its own only when stacked. */
export function tabsForLayout(layout: "split" | "stacked"): EngineerRailTab[] {
  return layout === "stacked" ? ["projects", ...RAIL_TABS] : [...RAIL_TABS];
}

/**
 * The Engineer Copilot lead pane: a strip with the board and one CLI tab per running project (operator 23/12), the projects board (needs you, running, backlog, finished), a command bar (agent, counts, Start/Stop, the needs-you list)
 * and the copilot kit's rail with Activity (workers' questions, events), Memory, Setup and the lead's terminal, which stays mounted.
 */
export function EngineerCopilotPane({ pane, isVisible, terminal, renderTab }: EngineerCopilotPaneProps) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const data = useEngineerCopilotData(pane, isVisible);
  const state = data.state;
  const paneRef = useRef<HTMLDivElement | null>(null);
  const layout = useCopilotLayout(paneRef);
  const railKey = `space:engineer-copilot:rail:${pane.id}`;
  const [rail, setRail] = useState<RailPreference<EngineerRailTab>>(() => readRailPreference(railKey, ["projects", ...RAIL_TABS], "activity"));
  const [cliTabId, setCliTabId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const resizeRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const runtimeOptions = useMemo(() => copilotRuntimeOptions(data.runtimes, ENGINEER_COPILOT_KIND), [data.runtimes]);
  const onSwitched = useCallback(() => { setRail((current) => ({ ...current, collapsed: false, tab: "terminal" })); void data.refresh(); }, [data]);
  const agent = useCopilotAgent({ kind: ENGINEER_COPILOT_KIND, pane, runtimeOptions, onSwitched, onNotice: setNotice });

  useEffect(() => { writeRailPreference(railKey, rail); }, [railKey, rail]);
  useEffect(() => onPaneTarget(pane.id, (target) => {
    // format: id-prefix
    if (target.startsWith("cli:")) { setCliTabId(target.slice(4)); setRail((current) => ({ ...current, tab: "projects" })); }
    // format: id-prefix
    else if (/^(question|event):/.test(target)) setRail((current) => ({ ...current, collapsed: false, tab: "activity" }));
    else if (target === "setup") setRail((current) => ({ ...current, collapsed: false, tab: "setup" }));
  }), [pane.id]);

  const togglePaused = useCallback(async (paused: boolean) => {
    if (!state || !data.live) return;
    data.setMetadata({ ...state.metadata, settings: { ...state.metadata.settings, paused } });
    try { data.setMetadata((await api.updateEngineerCopilotSettings(pane.id, { ...state.metadata.settings, paused })).metadata); } catch { void data.refresh(); }
  }, [data, pane.id, state]);

  const [needsOpen, setNeedsOpen] = useState(false);
  // A needs-you item opens where it is answered: a held project's card on the board, a worker's question in Activity.
  const goTo = useCallback((item: EngineerNeedsYouItem) => {
    setNeedsOpen(false);
    const question = item.kind === "QUESTION";
    if (!question) setCliTabId(null);
    setRail((current) => question ? { ...current, collapsed: false, tab: "activity" } : layout === "stacked" ? { ...current, tab: "projects" } : current);
    requestAnimationFrame(() => {
      const target = paneRef.current?.querySelector<HTMLElement>(question ? `[data-question-id="${item.id}"] textarea` : `[data-project-id="${item.id}"]`);
      target?.scrollIntoView?.({ block: "nearest" });
      target?.focus();
    });
  }, [layout]);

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
  const { running, waiting } = engineerCounts(projects);
  const needsItems = engineerNeedsYou(projects, state?.events ?? []);
  const needsYou = needsItems.length;
  const paused = state?.metadata.settings.paused ?? false;
  const off = state?.enabled === false;
  const tabs: CopilotRailTabDefinition<EngineerRailTab>[] = tabsForLayout(layout).map((id) => ({ id, label: TAB_LABELS[id], icon: TAB_ICONS[id],
    badge: id === "activity" ? needsYou || null : id === "projects" ? running || null : null, available: true }));
  const available = tabsForLayout(layout);
  const activeTab = available.includes(rail.tab as EngineerRailTab) ? rail.tab as EngineerRailTab : "activity";
  const railOpen = layout === "stacked" || !rail.collapsed;
  const boardShown = layout === "split" || activeTab === "projects";
  const cliTabs = state?.tabs ?? [];
  const projectOf = new Map(projects.map((project) => [project.id, project]));
  const cliTab = cliTabs.find((tab) => tab.id === cliTabId);

  return (
    <div ref={paneRef} className="jc-pane ec-pane" data-pane-id={pane.id} data-layout={layout} data-rail={railOpen ? "open" : "collapsed"}
      style={{ "--jc-rail-width": `${rail.width}px` } as React.CSSProperties}>
      <CopilotCommandBar ariaLabel={t("Engineer Copilot command bar")} layout={layout}
        agent={<AgentChip kind={ENGINEER_COPILOT_KIND} pane={pane} runtimeOptions={runtimeOptions} switching={agent.switching} onSwitchRuntime={(runtimeId) => void agent.switchAgent(runtimeId)} onSetDefault={() => void agent.setAsDefault()} />}
        status={{ tone: paused || off ? "paused" : running ? "running" : "idle", label: !state ? t("Loading") : off ? t("Switched off") : paused ? t("Paused") : t("{running} running · {waiting} waiting", { running, waiting }),
          needsYou, needsTitle: t("Show the questions and decisions waiting for you"), onNeedsYou: () => setNeedsOpen((open) => !open), needsExpanded: needsOpen, needsControls: `ec-needs-${pane.id}`, now: state?.events[0] }}
        /* Start/Stop flip Paused: the pool opens no new worker while paused; running projects go on. */
        run={{ state: paused ? "PAUSED" : "RUNNING", busy: !data.live, noStop: true, onRun: (action) => void togglePaused(action === "pause"),
          titles: { start: t("Start: workers open for ready projects again within a minute"), stop: t("Stop: no new worker opens and the lead is not asked to triage; running projects and their tickets go on") } }}
        rail={{ open: railOpen, collapseLabel: t("Collapse the Engineer Copilot rail"), expandLabel: t("Expand the Engineer Copilot rail"), onToggle: toggleRail }}>
        {needsOpen && needsYou ? (
          <ul id={`ec-needs-${pane.id}`} className="jc-list ec-needs-list" aria-label={t("Waiting for you")} onKeyDown={(event) => { if (event.key === "Escape") setNeedsOpen(false); }}>
            {needsItems.map((item) => (
              <li key={item.id}><button type="button" className="ec-needs-item" onClick={() => goTo(item)}>
                <span className="jc-pill" data-kind={item.kind.toLowerCase()}>{t(NEEDS_KIND_LABEL[item.kind])}</span> <span className="ec-title">{item.title}</span>
              </button></li>
            ))}
          </ul>
        ) : null}
      </CopilotCommandBar>
      <CopilotNotice text={notice || data.error || (off ? t("Off in Settings → Copilots: Nous gives SpaceApp work to ordinary panes. Running projects finish here.") : null)} loaded={Boolean(state)} />
      <div className="jc-body">
        <section className="jc-main ec-main" aria-label={t("Projects")} data-active={boardShown ? "true" : "false"} aria-hidden={boardShown ? undefined : "true"}>
          {cliTabs.length ? (
            <div className="ec-cli-tabs" role="tablist" aria-label={t("CLI tabs")}>
              <button type="button" role="tab" className="jc-chip" aria-selected={!cliTab} onClick={() => setCliTabId(null)}>{t("Board")}</button>
              {cliTabs.map((tab) => {
                const project = projectOf.get(tab.engineerCopilotMetadata!.projectId!);
                return <button key={tab.id} type="button" role="tab" className="jc-chip" data-status={project?.status.toLowerCase()} aria-selected={tab === cliTab} title={project?.title ?? tab.title} onClick={() => setCliTabId(tab.id)}>{project?.title ?? tab.title}</button>;
              })}
            </div>
          ) : null}
          {cliTab ? boardShown && <div key={cliTab.id} className="ec-cli" role="tabpanel" aria-label={cliTab.title}>{renderTab?.(cliTab)}</div>
            : <ProjectsView paneId={pane.id} projects={projects} events={state?.events ?? []} tabOf={new Map(cliTabs.map((tab) => [tab.engineerCopilotMetadata!.projectId!, tab.id]))} moreFinished={state?.more?.finished} onChanged={() => void data.refresh()} onOpenTab={setCliTabId} onMoreFinished={() => data.showMore("finishedPages")} />}
        </section>
        <div className="jc-rail-handle" role="separator" aria-orientation="vertical" aria-label={t("Resize the Engineer Copilot rail")} aria-hidden={rail.collapsed ? "true" : undefined}
          onPointerDown={onResizeStart} onPointerMove={onResizeMove} onPointerUp={onResizeEnd} onPointerCancel={onResizeEnd} onDoubleClick={() => setRail((current) => ({ ...current, width: RAIL_DEFAULT_WIDTH }))} />
        <CopilotRail firstRead={{ text: notice || data.error, loaded: Boolean(state) }} tabs={tabs} active={activeTab} collapsed={rail.collapsed} layout={layout} onSelect={selectTab}>
          {railOpen && activeTab === "activity" ? <ActivityTab paneId={pane.id} events={state?.events ?? []} projects={projects} more={state?.more?.events} onChanged={() => void data.refresh()} onMore={() => data.showMore("eventPages")} /> : null}
          {railOpen && activeTab === "memory" ? <MemoryTab paneId={pane.id} /> : null}
          {railOpen && activeTab === "setup" && state && data.live ? <SetupTab paneId={pane.id} metadata={state.metadata} onChange={data.setMetadata} /> : null}
          <div key={agent.terminalKey} className="jc-panel-terminal" role="tabpanel" id="jc-panel-terminal" aria-labelledby="jc-tab-terminal" data-active={railOpen && activeTab === "terminal" ? "true" : "false"}>
            {terminal}
          </div>
        </CopilotRail>
      </div>
    </div>
  );
}
