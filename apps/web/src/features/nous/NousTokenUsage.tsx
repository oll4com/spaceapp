import { useEffect, useMemo, useState } from "react";
import { tokenUsageTotal, type NousWorkUnits, type TokenUsageBreakdown, type TokenUsageFigures, type TokenUsagePeriod } from "@space/contracts";
import { SpaceApiError, api } from "../../api.js";
import { signedInUserId } from "../../auth-bootstrap-cache.js";
import { formatUserTime } from "../date-time-settings/date-time-settings.js";
import { DockChips } from "../dock-kit/DockKit.js";
import { rangeFits, useHistoryPeriodDays } from "../history-period/use-history-period.js";
import { LoadWave, WorkCost, WorkCostWave } from "./NousLoad.js";
import { useNousUiState } from "./nous-ui-state.js";
import "./nous-load.css";

/**
 * Token costs (operator 5/11 17:26 BKK, plan clipboard:qH5emwVaV6yO; one page since 23/12, no longer in Quotas): every token of the day, week or month,
 * split into Nous and everything else, then each process, each provider (never per account: operator 6/11), the days and what grew against the span before.
 * GET /api/nous/token-usage reads Space Gateway's request logs (a minute's cache); Nous reads the same through space_token_usage.
 */
const PERIODS: Array<{ id: TokenUsagePeriod; label: string; days: string }> = [
  { id: "day", label: "Today", days: "1d" }, { id: "week", label: "7 days", days: "7d" }, { id: "month", label: "30 days", days: "30d" }];
const isPeriod = (value: unknown): value is TokenUsagePeriod => PERIODS.some((option) => option.id === value);
const SPAN: Record<TokenUsagePeriod, string> = { day: "today so far", week: "the last 7 days", month: "the last 30 days" };
const fmt = (value: number) => value >= 1e9 ? `${(value / 1e9).toFixed(2)}B` : value >= 1e6 ? `${(value / 1e6).toFixed(1)}M` : value >= 1e3 ? `${Math.round(value / 1e3)}k` : String(Math.round(value));
const usd = (value: number) => `$${value >= 100 ? value.toFixed(0) : value.toFixed(2)}`;

type Costs = { usage: TokenUsageBreakdown; work: NousWorkUnits | null };
// The last read of each period stays on this device per user, so the view opens at once after a reload too (operator 24/12). A changed shape needs a new v.
const lastRead = new Map<string, Costs>();
const costsKey = (period: TokenUsagePeriod) => `space.nous.token-costs.v1:${signedInUserId()}:${period}`;
function lastCosts(period: TokenUsagePeriod): Costs | null {
  const key = costsKey(period);
  try { return lastRead.get(key) ?? JSON.parse(localStorage.getItem(key) ?? "null") as Costs | null; } catch { return null; }
}
function keepCosts(period: TokenUsagePeriod, costs: Costs) {
  lastRead.set(costsKey(period), costs);
  try { localStorage.setItem(costsKey(period), JSON.stringify(costs)); } catch { /* storage full or off */ }
}

export function NousTokenUsage({ active }: { active: boolean }) {
  const [chosen, setPeriod] = useNousUiState<TokenUsagePeriod>("tokenCosts.period", "day", isPeriod);
  const historyDays = useHistoryPeriodDays();
  const period = rangeFits(PERIODS.find((option) => option.id === chosen)!.days, historyDays) ? chosen : "day";
  const [, setReadAt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!active) return;
    let stopped = false;
    // Work per token (plan clipboard:TSRt6U3FDZof step 14): the Load view's figures (served from memory), shown together with the costs so nothing jumps.
    const read = () => void Promise.all([api.nousTokenUsage(period), api.nousLoad("1h").then((load) => load.work ?? null, () => lastCosts(period)?.work ?? null)]).then(
      ([usage, work]) => { keepCosts(period, { usage, work }); if (!stopped) { setReadAt(Date.now()); setError(null); } },
      (failure: unknown) => { if (!stopped) setError(failure instanceof SpaceApiError && failure.status === 404
        // Mac rc6f: a public install has no Space Gateway request logs, and the dock said only NOT_FOUND.
        ? "Token costs come from Space Gateway's request logs, and this installation does not run Space Gateway."
        : failure instanceof Error && failure.message ? failure.message : "Token usage could not be read."); });
    read();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") read(); }, 60_000);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [active, period]);
  const shown = lastCosts(period);

  return (
    <section className="nous-load nous-token-usage" aria-label="Token costs">
      <DockChips label="Token costs period" value={period} onChange={setPeriod} options={PERIODS.filter((option) => rangeFits(option.days, historyDays))} />
      {shown ? <TokenCosts data={shown.usage} work={shown.work} animate={active} /> : <p className="nous-muted">{error ?? "Reading token usage…"}</p>}
    </section>
  );
}

type BarRow = TokenUsageFigures & { key: string; name: string; note: string | null; parts?: Array<TokenUsageFigures & { label: string }> };

function Bars({ title, total, rows, tone }: { title: string; total: number; rows: BarRow[]; tone?: "is-nous" | "is-other" }) {
  return <>
    <h4>{title}</h4>
    {rows.length ? <BarList label={title} total={total} rows={rows} tone={tone} /> : <p className="nous-muted">No requests recorded for this period.</p>}
  </>;
}

/** A category's parts (each CLI outside panes, CLI panes without a pane tag...) show as a nested list under its row. */
function BarList({ label, total, rows, tone }: { label: string; total: number; rows: BarRow[]; tone?: string }) {
  return (
    <ul className={`nous-load-parts ${tone ?? ""}`} aria-label={label}>
      {rows.map((row) => {
        const tokens = tokenUsageTotal(row);
        const share = total ? tokens / total * 100 : 0;
        return (
          <li key={row.key} title={`${row.requests.toLocaleString("en-US")} requests · input ${fmt(row.inputTokens)} (cache re-read ${fmt(row.cachedInputTokens)}, cache write ${fmt(row.cacheCreationTokens)}) · output ${fmt(row.outputTokens)} · ${fmt(row.requests ? row.inputTokens / row.requests : 0)} a request · ${usd(row.costUsd)}`}>
            <span className="nous-load-part-label">{row.name}</span>
            <span className="nous-load-part-value">{fmt(tokens)}</span>
            <span className="nous-load-bar" aria-hidden="true"><span style={{ width: `${share}%` }} /></span>
            <span className="nous-load-part-detail">{share.toFixed(1)}% · {row.requests.toLocaleString("en-US")} req · {fmt(row.requests ? row.inputTokens / row.requests : 0)}/req · {usd(row.costUsd)}{row.note ? ` · ${row.note}` : ""}</span>
            {row.parts?.length ? <BarList label={`${row.name} by part`} total={total}
              rows={row.parts.map((part) => ({ ...part, key: part.label, name: part.label, note: null }))} /> : null}
          </li>
        );
      })}
    </ul>
  );
}

function TokenCosts({ data, work, animate }: { data: TokenUsageBreakdown; work: NousWorkUnits | null; animate: boolean }) {
  const daily = useMemo(() => data.days.map((day) => Object.values(day.providers).reduce((sum, value) => sum + value, 0)), [data]);
  const total = tokenUsageTotal(data.totals);
  const before = tokenUsageTotal(data.previousTotals);
  const change = before ? Math.round((total / before - 1) * 100) : null;
  const top = Math.max(1, ...daily);
  const groups = ([["Nous", "is-nous", true], ["Everything else", "is-other", false]] as const).map(([title, tone, nous]) => {
    const rows = data.processes.filter((row) => (row.kind === "nous") === nous).map((row) => ({ ...row, name: row.label, note: row.detail }));
    const sum = (value: (row: BarRow) => number) => rows.reduce((n, row) => n + value(row), 0);
    const tokens = sum(tokenUsageTotal);
    return { title, tone, rows, tokens, share: total ? 100 * tokens / total : 0, costUsd: sum((row) => row.costUsd), requests: sum((row) => row.requests) };
  });
  return <>
    <div className="nous-cost-summary">
      <div className="nous-cost-ring" aria-hidden="true" style={{ background: total ? `conic-gradient(var(--nous-cost-nous) 0 ${groups[0]!.share}%, var(--nous-cost-other) 0)` : undefined }} />
      <div><strong className="nous-load-percent">{fmt(total)}</strong><p>total tokens · {SPAN[data.period]}</p>
        <small>{usd(data.totals.costUsd)} recorded cost · {data.totals.requests.toLocaleString("en-US")} requests</small>
        {change !== null ? <p className="nous-muted">{change >= 0 ? "▲" : "▼"} {Math.abs(change)}% against the same span before ({fmt(before)})</p> : null}
        <p className="nous-muted">Input {fmt(data.totals.inputTokens)}, of it cache re-read {fmt(data.totals.cachedInputTokens)} · output {fmt(data.totals.outputTokens)}</p></div>
    </div>
    <dl className="nous-load-averages nous-cost-split" aria-label="Nous and everything else">
      {groups.map((group) => <div key={group.title} className={`nous-load-average ${group.tone}`}>
        <dt>{group.title}</dt>
        <dd><strong>{fmt(group.tokens)}</strong><span>{group.share.toFixed(1)}%</span></dd>
        <dd className="nous-muted">{usd(group.costUsd)} · {group.requests.toLocaleString("en-US")} requests</dd>
      </div>)}
    </dl>
    {work ? <>
      {/* Every process's $ (UTC days), not only Nous's: a unit of work is a plan step, a ticket or another DONE, whoever finished it. */}
      <h4>Work per token</h4>
      <WorkCostWave work={work} />
      <dl className="nous-load-averages nous-load-work" aria-label="Work per token">
        <WorkCost label={({ day: "Today so far", week: "7 days", month: "30 days" })[data.period]} versus={({ day: "yesterday", week: "the 7 days before", month: "the 30 days before" })[data.period]}
          period={({ day: work.today, week: work.week, month: work.month })[data.period]} />
      </dl>
    </> : null}
    {/* One day is one value: a flat block, not a graph. */}
    {daily.length > 1 ? <figure className="nous-load-work-wave">
      <figcaption className="nous-muted">Tokens a day · highest {fmt(top)}</figcaption>
      <div className="nous-load-graph">
        <LoadWave values={daily} target={top} bounds={[0, top]} animate={animate} label={`Tokens per day over ${SPAN[data.period]}: ${daily.map(fmt).join(", ")}`} />
      </div>
    </figure> : null}
    {groups.map((group) => <Bars key={group.title} title={group.title} total={total} rows={group.rows} tone={group.tone} />)}
    <Bars title="By provider" total={total} rows={data.providers.map((row) => ({ ...row, name: row.key, note: null }))} />
    {data.risers.length ? <details className="nous-report-section">
      <summary>Grew most against the span before <span>{data.risers.length}</span></summary>
      <ul className="nous-token-risers">
        {data.risers.map((row) => <li key={row.key}><span>{row.label}</span><span>{fmt(row.before)} → {fmt(row.tokens)}</span></li>)}
      </ul>
    </details> : <p className="nous-muted">Nothing grew against the span before.</p>}
    {data.efficiency?.length ? <>
      {/* Plan clipboard:TSRt6U3FDZof step 10: the daily review's background turn figures, per period. */}
      <h4>Nous efficiency</h4>
      <ul className="nous-token-risers" aria-label="Nous efficiency">
        {data.efficiency.map((row) => <li key={row.reason}>
          <span>{row.reason === "INBOX" ? "Inbox turns" : "Standing orders"}</span>
          <span>{row.turns.toLocaleString("en-US")} turns · {usd(row.costUsd / row.turns)} a turn · {Math.round(100 * row.chained / row.turns)}% started under 60 s after the last turn · {(row.toolCalls / row.turns).toFixed(1)} tool calls a turn · {row.overTen} over 10</span>
        </li>)}
      </ul>
    </> : null}
    <footer className="nous-load-footer">Space Gateway request logs · days in {data.timeZone} · Updated {formatUserTime(data.until)}</footer>
  </>;
}
