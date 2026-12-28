import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { NousLaneStats, NousLaneView } from "@space/contracts";
import { useKeptState } from "../copilot-kit/kept-answers.js";
import { api } from "../../api.js";
import { formatUserTime } from "../date-time-settings/date-time-settings.js";
import { DockButton, DockChips, DockState } from "../dock-kit/DockKit.js";
import { rangeFits, useHistoryPeriodDays } from "../history-period/use-history-period.js";
import { AnimatedNumber } from "../ui-controls/AnimatedNumber.js";
import { Route } from "../ui-theme/app-icons.js";
import { uiText, useUiLanguage } from "../ui-language/ui-language.js";
import { keepSame } from "./keep-same.js";
import { NousLaneLog } from "./NousLaneLog.js";
import { useNousUiState } from "./nous-ui-state.js";
import { startVisiblePoll } from "../../use-pane-polling.js";
import "./nous-lanes.css";

/**
 * Lanes (plan clipboard:CHtRG1NBudx_; operator 19/12): each lane's state now, and its turns, cost, time, reports and tools over
 * today, 7 or 30 days (GET /api/nous/lanes/stats, bounded by the history period). The switches are in Settings › Nous › Lanes.
 */
const POLL_MS = 15_000;
const STATS_POLL_MS = 60_000;
type LaneRange = "today" | "7d" | "30d";
const RANGES: Array<{ id: LaneRange; label: string }> = [{ id: "today", label: "Today" }, { id: "7d", label: "7 days" }, { id: "30d", label: "30 days" }];
const isRange = (value: unknown): value is LaneRange => RANGES.some((option) => option.id === value);
/** Today from local midnight by the hour; 7 and 30 days by the day, today included. */
function rangeQuery(range: LaneRange): { since: string; bucket: "hour" | "day" } {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  if (range !== "today") start.setDate(start.getDate() - (range === "7d" ? 6 : 29));
  return { since: start.toISOString(), bucket: range === "today" ? "hour" : "day" };
}
const messageOf = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);
const money = (usd: number) => `$${usd.toFixed(usd >= 10 ? 0 : 2)}`;
const duration = (seconds: number) => seconds >= 60 ? `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s` : `${Math.round(seconds)}s`;

function bucketLabel(stats: NousLaneStats, index: number): string {
  const at = new Date(Date.parse(stats.since) + index * (stats.bucket === "hour" ? 3_600_000 : 86_400_000));
  return stats.bucket === "hour" ? `${String(at.getHours()).padStart(2, "0")}:00` : `${at.getDate()}/${at.getMonth() + 1}`;
}

/** Each bucket's lane turns, stacked by lane. */
function LaneChart({ stats, label }: { stats: NousLaneStats; label: string }) {
  const totals = Array.from({ length: stats.buckets }, (_, index) => stats.lanes.reduce((sum, lane) => sum + (lane.series[index] ?? 0), 0));
  const most = Math.max(1, ...totals);
  const width = 10;
  return (
    <svg className="nous-lanes-chart-svg" viewBox={`0 0 ${stats.buckets * width} 100`} preserveAspectRatio="none" role="img" aria-label={label}>
      {totals.map((_, index) => {
        let top = 100;
        return (
          <g key={index}>
            <title>{`${bucketLabel(stats, index)}: ${stats.lanes.map((lane) => `${lane.title} ${lane.series[index] ?? 0}`).join(", ")}`}</title>
            <rect className="nous-lanes-chart-slot" x={index * width + 1} y={0} width={width - 2} height={100} />
            {stats.lanes.map((lane) => {
              const height = ((lane.series[index] ?? 0) / most) * 96;
              top -= height;
              return height ? <rect key={lane.id} className={`nous-lanes-bar is-${lane.id}`} x={index * width + 1} y={top} width={width - 2} height={height} /> : null;
            })}
          </g>
        );
      })}
    </svg>
  );
}

export function NousLanes({ active }: { active: boolean }) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const [lanes, setLanes] = useKeptState<NousLaneView[]>("lanes");
  const [error, setError] = useState<string | null>(null);
  const [chosen, setRange] = useNousUiState<LaneRange>("lanes.range", "today", isRange);
  const historyDays = useHistoryPeriodDays();
  const range = rangeFits(chosen, historyDays) ? chosen : "today";
  const [stats, setStats] = useKeptState<NousLaneStats>(`lanes.stats.${range}`);
  // One start per range: the log reads from it; the stats read their own at each poll.
  const since = useMemo(() => rangeQuery(range).since, [range]);
  const load = useCallback(async () => {
    try { setLanes(keepSame<NousLaneView[] | null>((await api.nousLanes()).lanes)); setError(null); } catch (failure) { setError(messageOf(failure, "The lanes could not be loaded.")); }
  }, [setLanes]);
  useEffect(() => {
    if (!active) return;
    void load();
    return startVisiblePoll(() => void load(), POLL_MS);
  }, [active, load]);
  useEffect(() => {
    if (!active) return;
    let stopped = false;
    const read = () => {
      const { since, bucket } = rangeQuery(range);
      void api.nousLaneStats(since, bucket).then(({ stats: next }) => { if (!stopped) setStats(next); }, (failure: unknown) => { if (!stopped) setError(messageOf(failure, "The lane statistics could not be read.")); });
    };
    read();
    const stopPoll = startVisiblePoll(read, STATS_POLL_MS);
    return () => { stopped = true; stopPoll(); };
  }, [active, range, setStats]);

  if (error && !lanes) return <div className="nous-decisions nous-lanes"><p role="alert">{t(error)}</p><DockButton onClick={() => void load()}>{t("Retry")}</DockButton></div>;
  if (!lanes) return <div className="nous-decisions nous-lanes"><DockState kind="loading" icon={Route} title={t("Loading the lanes")} /></div>;
  const laneTurns = stats?.lanes.reduce((sum, lane) => sum + lane.turns, 0) ?? 0;
  const cost = stats?.lanes.reduce((sum, lane) => sum + lane.costUsd, 0) ?? 0;
  const failed = stats?.lanes.reduce((sum, lane) => sum + lane.failed, 0) ?? 0;
  const stopped = stats?.lanes.reduce((sum, lane) => sum + (lane.stopped ?? 0), 0) ?? 0;
  const avg = laneTurns && stats ? stats.lanes.reduce((sum, lane) => sum + lane.avgSeconds * lane.turns, 0) / laneTurns : 0;
  const share = stats?.nousTurns ? Math.round((laneTurns / stats.nousTurns) * 100) : 0;
  const running = lanes.filter((lane) => lane.running).length;
  const kpi = (label: string, value: ReactNode, tone?: string) => <div className={`nous-lanes-kpi${tone ? ` is-${tone}` : ""}`}><span>{t(label)}</span><strong>{value}</strong></div>;
  return (
    <div className="nous-decisions nous-lanes">
      {error ? <p role="alert">{t(error)}</p> : null}
      <header className="nous-lanes-head">
        <p className="nous-muted">{t("Lanes are small Nous turns beside Nous, each with its own lines and tools. Turn them on or off in Settings › Nous › Lanes.")}</p>
        <p className={`nous-lanes-now${running ? " is-running" : ""}`}><Route aria-hidden="true" />{t("{running} of {on} running now", { running, on: lanes.filter((lane) => lane.enabled).length })}</p>
      </header>
      <DockChips label={t("Lanes range")} value={range} onChange={setRange} options={RANGES.filter((option) => rangeFits(option.id, historyDays)).map((option) => ({ ...option, label: t(option.label) }))} />
      {stats ? (
        <>
          <section className="nous-lanes-kpis" aria-label={t("Lane statistics")}>
            {kpi("Lane turns", <AnimatedNumber value={laneTurns} />)}
            {kpi("Share of Nous's turns", <><AnimatedNumber value={share} />%</>)}
            {kpi("Cost", money(cost))}
            {kpi("Average turn", duration(avg))}
            {kpi("Most at once", <AnimatedNumber value={stats.peakConcurrent} />)}
            {stopped > 0 && kpi("Stopped", <AnimatedNumber value={stopped} />)}
            {kpi("Failed", <AnimatedNumber value={failed} />, failed ? "danger" : undefined)}
          </section>
          <figure className="nous-lanes-chart">
            <LaneChart stats={stats} label={t(stats.bucket === "hour" ? "Lane turns per hour" : "Lane turns per day")} />
            <div className="nous-lanes-axis" aria-hidden="true"><span>{bucketLabel(stats, 0)}</span><span>{bucketLabel(stats, stats.buckets - 1)}</span></div>
            <figcaption className="nous-lanes-legend">{stats.lanes.map((lane) => <span key={lane.id} className={`is-${lane.id}`}><i aria-hidden="true" />{lane.title}</span>)}</figcaption>
          </figure>
        </>
      ) : <DockState kind="loading" icon={Route} title={t("Reading the lane statistics")} />}
      <div className="nous-lanes-cards">
        {lanes.map((lane) => {
          const own = stats?.lanes.find((row) => row.id === lane.id);
          const state = lane.running ? "running" : !lane.enabled ? "off" : lane.held ? "waiting" : "idle";
          const most = Math.max(1, ...(own?.tools.map((tool) => tool.calls) ?? []));
          return (
            <section key={lane.id} className={`nous-lane-card is-${lane.id} is-${state}`} aria-label={lane.title}>
              <header><i className="nous-lane-dot" aria-hidden="true" /><h3>{lane.title}</h3>
                <span className="nous-lane-state">{lane.running ? t("Running since {when}", { when: formatUserTime(lane.running.startedAt) })
                  : lane.held ? t("Waiting: {why}", { why: lane.held }) : lane.enabled ? t("Idle") : t("Off")}</span></header>
              {own ? (
                <dl className="nous-lane-numbers">
                  <div><dt>{t("Turns")}</dt><dd>{own.turns}</dd></div><div><dt>{t("Reports")}</dt><dd>{own.reports}</dd></div>
                  <div><dt>{t("Cost")}</dt><dd>{money(own.costUsd)}</dd></div><div><dt>{t("Average turn")}</dt><dd>{duration(own.avgSeconds)}</dd></div>
                  <div><dt>{t("Output tokens")}</dt><dd>{own.outputTokens.toLocaleString()}</dd></div><div><dt>{t("Failed")}</dt><dd>{own.failed}</dd></div>
                  {own.stopped > 0 && <div><dt>{t("Stopped")}</dt><dd>{own.stopped}</dd></div>}
                </dl>
              ) : null}
              {own?.tools.length ? (
                <ul className="nous-lane-tools" aria-label={t("Tools used")}>
                  {own.tools.map((tool) => (
                    <li key={tool.name}><span>{tool.name}</span><b aria-hidden="true"><i style={{ width: `${(tool.calls / most) * 100}%` }} /></b><em>{tool.calls}{tool.held ? ` · ${t("{count} held by guards", { count: tool.held })}` : ""}{tool.failed ? <b className="is-failed">{` · ${t("{count} failed", { count: tool.failed })}`}</b> : ""}</em></li>
                  ))}
                </ul>
              ) : null}
              <p className="nous-lane-last">{lane.last ? `${t("Last report {when}", { when: formatUserTime(lane.last.at) })}${lane.last.done.length ? `: ${lane.last.done.join("; ")}` : ""}` : t("No report yet")}</p>
              {lane.holding.length ? <details><summary>{t("Holding {count} lines", { count: lane.holding.length })}</summary><ul>{lane.holding.map((line, index) => <li key={index}>{line}</li>)}</ul></details>
                : <p className="nous-muted">{t("Holds no lines")}</p>}
            </section>
          );
        })}
      </div>
      <NousLaneLog active={active} range={range} since={since} lanes={lanes} />
    </div>
  );
}
