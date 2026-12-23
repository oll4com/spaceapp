import { useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp, type Activity } from "../ui-theme/app-icons.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";
import { useCalmUpstreamError } from "./CopilotNotice.js";

export interface CopilotRailTabDefinition<TTab extends string = string> {
  id: TTab;
  label: string;
  icon: typeof Activity;
  badge?: number | null;
  /** Tabs that are not available yet are hidden; the terminal tab is always present. */
  available: boolean;
}

/** Reference tabs: two or more of them wait behind one More button, so the strip shows the work. */
const REFERENCE_TABS = new Set(["memory", "bookmarks", "rules", "analytics", "charts"]);
/** On a phone the tabs you set once wait there too: every label of the strip fits at the shared text size. */
const PHONE_REFERENCE_TABS = new Set([...REFERENCE_TABS, "setup", "fields"]);

/**
 * The copilot rail: a tab strip (icons only when collapsed) and one panel per tab. Panels are
 * rendered by the parent so the terminal element stays mounted while another tab is active.
 * In the stacked layout the strip sits at the bottom of the pane and the main surface is a tab too.
 * `firstRead` (the pane's notice text and whether its data loaded): while the first read failed in a restart, the tab panels are
 * hidden (the strip says Loading…) instead of showing empty states; the terminal stays (nous_msg:1be51d08).
 */
export function CopilotRail<TTab extends string>({ tabs, active, collapsed, layout = "split", onSelect, firstRead, children }: {
  tabs: CopilotRailTabDefinition<TTab>[];
  active: TTab;
  collapsed: boolean;
  layout?: "split" | "stacked";
  onSelect(tab: TTab): void;
  firstRead?: { text: string | null | undefined; loaded: boolean };
  children: ReactNode;
}) {
  const language = useUiLanguage();
  const pending = useCalmUpstreamError(firstRead?.text) && firstRead?.loaded === false;
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const stacked = layout === "stacked";
  const [more, setMore] = useState(false);
  const available = tabs.filter((tab) => tab.available);
  const reference = stacked ? PHONE_REFERENCE_TABS : REFERENCE_TABS;
  const grouped = available.filter((tab) => reference.has(tab.id)).length > 1;
  const shown = available.filter((tab) => !grouped || more || tab.id === active || tab.badge || !reference.has(tab.id));
  const MoreIcon = more ? ChevronUp : ChevronDown;
  return (
    <aside className="jc-rail" data-collapsed={!stacked && collapsed ? "true" : undefined} data-layout={layout} aria-label={t("Copilot rail")}>
      <div className="jc-rail-tabs">
        <nav role="tablist" aria-orientation={!stacked && collapsed ? "vertical" : "horizontal"}>
          {shown.map((tab) => {
            const Icon = tab.icon;
            const selected = tab.id === active;
            return (
              <button key={tab.id} type="button" role="tab" id={`jc-tab-${tab.id}`} aria-selected={selected} aria-controls={`jc-panel-${tab.id}`}
                className={`jc-rail-tab${selected ? " selected" : ""}`} title={t(tab.label)} onClick={() => { onSelect(tab.id); if (stacked) setMore(false); }}>
                <Icon aria-hidden="true" />
                <span className="jc-rail-tab-label">{t(tab.label)}</span>
                {tab.badge ? <span className="jc-rail-badge" aria-label={t("{count} items", { count: tab.badge })}>{tab.badge}</span> : null}
              </button>
            );
          })}
        </nav>
        {grouped ? (
          <button type="button" className="jc-rail-tab" aria-expanded={more} title={more ? t("Less") : t("More")} onClick={() => setMore(!more)}>
            <MoreIcon aria-hidden="true" />
            <span className="jc-rail-tab-label">{more ? t("Less") : t("More")}</span>
          </button>
        ) : null}
      </div>
      <div className="jc-rail-body" data-first-read={pending ? "pending" : undefined}>{children}</div>
    </aside>
  );
}
