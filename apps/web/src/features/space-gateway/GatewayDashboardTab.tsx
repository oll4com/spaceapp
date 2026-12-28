import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type {
  GatewayAccount, GatewayDashboard, GatewayDashboardRange, GatewayHealth, GatewayLatencyRow, GatewayPoolWindow, GatewayRequestLogFilter, GatewaySettings, GatewayStatus
} from "@space/contracts";
import { AnimatedNumber } from "../ui-controls/AnimatedNumber.js";
import { AlertTriangle, CheckCircle2, CircleAlert, RefreshCw } from "../ui-theme/app-icons.js";
import { errorText, type SpaceGatewayClient } from "./gateway-client.js";
import { MagnitudeBars, RemainingBar, Sparkline, StatusChip, TrendChart, type TrendSeries } from "./gateway-charts.js";
import {
  accountName, accountStatusLabel, accountStatusTone, chipStatus, formatAgo, formatCost, formatCostPrecise, formatCountdown, formatDateTime, formatMs,
  formatPercent, formatTokens, gatewayAttention, gatewayProviderRows, planLabel, providerLabel, serviceStateLabel, statusTone, type GatewayAttention, type GatewayProviderRow, formatRequestsCost
} from "./space-gateway-model.js";
import { startVisiblePoll } from "../../use-pane-polling.js";

const ranges: { id: GatewayDashboardRange; label: string }[] = [
  { id: "24h", label: "24 hours" }, { id: "7d", label: "7 days" }, { id: "28d", label: "28 days" }
];
type Measure = "requests" | "tokens" | "costUsd";
const measures: { id: Measure; label: string }[] = [{ id: "requests", label: "Requests" }, { id: "tokens", label: "Tokens" }, { id: "costUsd", label: "API value" }];
/** Rows a ranked list shows before "Show all". */
const RANKED_ROWS = 6;

type OpenLogs = (filter: GatewayRequestLogFilter, range: GatewayDashboardRange) => void;

/** A key figure; small counts roll to their new value. */
function Kpi({ label, value, detail, numeric, values }: { label: string; value: string; detail?: ReactNode; numeric?: number; values?: number[] }) {
  return (
    <div className="space-gateway-stat gw-kpi">
      <dt>{label}</dt>
      <dd>{numeric !== undefined && numeric < 10_000 ? <AnimatedNumber className="gw-kpi-number" value={numeric} /> : value}</dd>
      {detail ? <span>{detail}</span> : null}
      {values ? <Sparkline values={values} /> : null}
    </div>
  );
}

const remaining = (window: GatewayAccount["primaryWindow"]) => (window.usedPercent === null ? null : Math.max(0, 100 - window.usedPercent));
const rate = (value: number | null) => (value === null ? "—" : `${(value * 100).toFixed(1)}%`);

function Attention({ items, onOpenAccount, onOpenLogs }: { items: GatewayAttention[]; onOpenAccount: (accountId: string) => void; onOpenLogs: (filter: GatewayRequestLogFilter) => void }) {
  if (items.length === 0) return <p className="gw-allclear"><CheckCircle2 aria-hidden="true" size={16} />Nothing needs your attention.</p>;
  return (
    <section className="gw-card gw-attention" aria-label="Needs attention">
      <header><h3>Needs attention</h3><span className="space-gateway-note">{items.length}</span></header>
      <ul>
        {items.map((item) => {
          const action = item.action;
          return (
            <li key={item.key} className={`tone-${item.tone}`}>
              {item.tone === "critical" ? <CircleAlert aria-label="Urgent" size={16} /> : <AlertTriangle aria-label="Warning" size={16} />}
              <span><strong>{item.title}</strong><span className="space-gateway-note">{item.detail}</span></span>
              {action ? <button type="button" className="space-gateway-button" onClick={() => ("accountId" in action ? onOpenAccount(action.accountId) : onOpenLogs(action.logs))}>{action.label}</button> : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ProviderTable({ rows, windows, showBurn, now, onOpenLogs }: {
  rows: GatewayProviderRow[]; windows: GatewaySettings["displayAccountWindows"]; showBurn: boolean; now: number; onOpenLogs: (filter: GatewayRequestLogFilter) => void;
}) {
  const left = (window: GatewayPoolWindow | undefined, label: string) => (
    <td className="gw-provider-window">{window && window.remainingPercent !== null
      ? <><RemainingBar compact label={label} remaining={window.remainingPercent} resetAt={window.resetAt} now={now} />
        {showBurn && window.burnAccounts !== null ? <small>Pace: {window.burnAccounts.toFixed(1)} accounts</small> : null}</> : "—"}</td>
  );
  return (
    <div className="space-gateway-table-wrap"><table className="space-gateway-table gw-providers" aria-label="Providers">
      <thead><tr><th>Provider</th><th>Accounts ready</th>{windows !== "SECONDARY" ? <th>5-hour limit left</th> : null}{windows !== "PRIMARY" ? <th>Weekly limit left</th> : null}
        <th className="is-number">Requests</th><th className="is-number">Tokens</th><th className="is-number">API value</th><th className="is-number">Failed</th><th className="is-number">At a limit</th></tr></thead>
      <tbody>{rows.map((row) => {
        const provider = row.provider as NonNullable<GatewayRequestLogFilter["providers"]>[number];
        return (
          <tr key={row.provider}>
            <td><button type="button" className="gw-link" title={`Requests of ${providerLabel(row.provider)}`} onClick={() => onOpenLogs({ providers: [provider] })}>{providerLabel(row.provider)}</button></td>
            <td>{row.accounts === 0 ? "—" : <><span className={`gw-status gw-status-${row.ready > 0 ? "ok" : "degraded"}`}><span aria-hidden="true">{row.ready > 0 ? "●" : "▲"}</span>{row.ready} of {row.accounts}</span>
              {row.ready === 0 && row.backAt ? <small>{formatCountdown(row.backAt, now)}</small> : null}</>}</td>
            {windows !== "SECONDARY" ? left(row.pool?.primary, "5h") : null}
            {windows !== "PRIMARY" ? left(row.pool?.secondary, "Week") : null}
            <td className="is-number">{formatTokens(row.usage?.requests ?? 0)}</td>
            <td className="is-number">{row.usage ? formatTokens(row.usage.inputTokens + row.usage.outputTokens) : "0"}</td>
            <td className="is-number">{formatRequestsCost(row.usage?.costUsd ?? 0, row.usage?.requests ?? 0)}</td>
            <td className="is-number">{row.usage?.errors ? <button type="button" className="gw-link" onClick={() => onOpenLogs({ providers: [provider], statuses: ["ERROR", "QUOTA", "CLIENT_CLOSED"] })}>{formatTokens(row.usage.errors)}</button> : "0"}</td>
            <td className="is-number">{row.usage?.rateLimited ? <button type="button" className="gw-link" onClick={() => onOpenLogs({ providers: [provider], statuses: ["RATE_LIMITED"] })}>{formatTokens(row.usage.rateLimited)}</button> : "0"}</td>
          </tr>
        );
      })}</tbody>
    </table></div>
  );
}

function LatencyTable({ rows, label, routes = false }: { rows: GatewayLatencyRow[]; label: string; routes?: boolean }) {
  if (rows.length === 0) return <p className="space-gateway-empty">No requests in this period.</p>;
  return (
    <div className="space-gateway-table-wrap gw-scroll">
      <table className="space-gateway-table" aria-label={label}>
        <thead><tr><th>{routes ? "Route" : "Model"}</th><th className="is-number">First token, 95%</th>{routes ? null : <th className="is-number">Typical answer</th>}<th className="is-number">Answer, 95%</th>
          <th className="is-number">Requests</th><th className="is-number">Failed</th><th>Status</th></tr></thead>
        <tbody>{rows.map((row) => (
          <tr key={row.key}>
            <td title={row.label}>{row.label}</td>
            <td className="is-number">{formatMs(row.ttftP95Ms)}</td>
            {routes ? null : <td className="is-number">{formatMs(row.p50Ms)}</td>}
            <td className="is-number">{formatMs(row.p95Ms)}</td>
            <td className="is-number">{row.samples.toLocaleString("en-US")}</td>
            <td className="is-number">{row.errors > 0 ? `${row.errors.toLocaleString("en-US")} (${rate(row.errorRate)})` : "0"}</td>
            <td title={row.detail}><StatusChip status={row.status} /></td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

function HealthSignals({ health, timeFormat }: { health: GatewayHealth | null; timeFormat: GatewaySettings["displayTimeFormat"] }) {
  if (!health) return <p className="space-gateway-empty">Checking signals…</p>;
  return (
    <ul className="gw-signals" aria-label="Health signals">
      {health.signals.map((signal) => (
        <li key={signal.key} className="gw-signal" title={`${signal.detail} · 50% ${formatMs(signal.p50Ms)} · 95% ${formatMs(signal.p95Ms)} · ${signal.samples} samples · updated ${signal.updatedAt ? formatDateTime(signal.updatedAt, timeFormat, { date: false, seconds: true }) : "never"}`}>
          <div className="gw-signal-head"><strong>{signal.label}</strong><StatusChip status={signal.status} /></div>
          <div className="gw-signal-now">{formatMs(signal.nowMs)}<Sparkline values={signal.sparkline} max={signal.criticalMs ?? undefined} /></div>
          <span className="space-gateway-note">{signal.detail}</span>
        </li>
      ))}
    </ul>
  );
}

function AccountCard({ account, windows, now, onOpen }: { account: GatewayAccount; windows: GatewaySettings["displayAccountWindows"]; now: number; onOpen: () => void }) {
  const status = chipStatus(account);
  const limits = [...(windows !== "SECONDARY" ? [["5h", account.primaryWindow] as const] : []), ...(windows !== "PRIMARY" ? [["Weekly", account.secondaryWindow] as const] : [])]
    .filter(([, window]) => window.usedPercent !== null);
  return (
    <li className={`gw-account-card status-${account.status.toLowerCase()}`}>
      <div className="gw-account-card-head">
        <strong title={accountName(account)}>{accountName(account)}</strong>
        <span className={`space-gateway-chip tone-${accountStatusTone(status)}`}>{accountStatusLabel(status)}</span>
      </div>
      <span className="space-gateway-note">{providerLabel(account.provider)} · {planLabel(account.planType)}
        {account.resetCreditsAvailable ? ` · ${account.resetCreditsAvailable} reset credit${account.resetCreditsAvailable === 1 ? "" : "s"}` : ""}
        {account.warmupEnabled ? " · Warm-up on" : ""}</span>
      {limits.map(([label, window]) => <RemainingBar key={label} label={label} remaining={remaining(window)} resetAt={window.resetAt} now={now} />)}
      <button type="button" className="gw-link" aria-label={`Details of ${accountName(account)}`} onClick={onOpen}>Details</button>
    </li>
  );
}

/** The whole gateway on one page: what needs attention, key figures, traffic, providers and their limits, leaders, failures, live work, health, accounts. */
export function GatewayDashboardTab({ client, status, onOpenAccount, onOpenLogs }: {
  client: SpaceGatewayClient;
  status: GatewayStatus | null;
  onOpenAccount: (accountId: string) => void;
  onOpenLogs: OpenLogs;
}) {
  const [range, setRange] = useState<GatewayDashboardRange>("24h");
  const [measure, setMeasure] = useState<Measure>("requests");
  const [dashboard, setDashboard] = useState<GatewayDashboard | null>(null);
  const [health, setHealth] = useState<GatewayHealth | null>(null);
  const [accounts, setAccounts] = useState<GatewayAccount[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const settings = status?.settings;
  const timeFormat = settings?.displayTimeFormat ?? "24H";
  const windows = settings?.displayAccountWindows ?? "BOTH";

  useEffect(() => {
    // A slow answer for the previous range must not replace the selected one.
    let stale = false;
    const load = async () => {
      setLoading(true);
      client.health().then((next) => { if (!stale) setHealth(next); }, () => undefined);
      try {
        const [next, nextAccounts] = await Promise.all([client.dashboard(range), client.accounts()]);
        if (stale) return;
        setDashboard(next);
        setAccounts(nextAccounts.data);
        setError(null);
      } catch (reason) {
        if (!stale) setError(errorText(reason, "Could not load the dashboard."));
      } finally {
        if (!stale) { setLoading(false); setNow(Date.now()); }
      }
    };
    void load();
    const stopPoll = startVisiblePoll(() => void load(), 30_000);
    return () => { stale = true; stopPoll(); };
  }, [client, range, refresh]);

  const openLogs = useCallback((filter: GatewayRequestLogFilter) => onOpenLogs(filter, range), [onOpenLogs, range]);
  const providers = useMemo(() => (dashboard ? gatewayProviderRows(dashboard, accounts, now) : []), [dashboard, accounts, now]);
  const attention = useMemo(() => (dashboard ? gatewayAttention({ dashboard, accounts, health, clock: now }) : []), [dashboard, accounts, health, now]);

  const service = status?.service;
  const totals = dashboard?.totals;
  const serving = service?.state === "RUNNING" || service?.state === "DRAINING";
  const per = dashboard?.perPeriod.unit === "hour" ? "hour" : "day";
  const formatMeasure = (value: number) => (measure === "costUsd" ? formatCost(value) : formatTokens(Math.round(value)));
  const series = (key: Measure | "errors" | "rateLimited", label: string, color?: string): TrendSeries =>
    ({ id: key, label, color, points: (dashboard?.trend ?? []).map((point) => ({ t: point.t, value: point[key] })) });

  return (
    <div className="space-gateway-panel gw-dashboard" aria-busy={loading}>
      <div className="gw-dashboard-head">
        {service ? (
          <div className={`gw-service tone-${statusTone(service.state)}`} role="status">
            <strong>{serviceStateLabel(service.state)}</strong>
            <span>{serving ? `Version ${service.version ?? "unknown"} · ${service.listen ?? "unknown address"} · ${service.inFlightRequests ?? 0} in flight`
              : service.error ?? "The gateway service did not report its state."}</span>
          </div>
        ) : null}
        <div className="space-gateway-toolbar">
          {dashboard ? <span className="space-gateway-note">Updated {formatDateTime(dashboard.generatedAt, timeFormat, { date: false, seconds: true })}</span> : null}
          <div className="filter-tabs" role="tablist" aria-label="Dashboard range">
            {ranges.map((item) => (
              <button key={item.id} type="button" role="tab" aria-selected={range === item.id} className={`filter-tab${range === item.id ? " active" : ""}`}
                onClick={() => setRange(item.id)}>{item.label}</button>
            ))}
          </div>
          <button type="button" className="space-gateway-button gw-icon-button" aria-label="Refresh" title="Refresh" disabled={loading} onClick={() => setRefresh((value) => value + 1)}><RefreshCw aria-hidden="true" size={15} /></button>
        </div>
      </div>

      {error ? <p className="space-gateway-alert" role="alert">{error}</p> : null}
      {!dashboard || !totals ? (error ? null : <p className="space-gateway-empty">Loading the dashboard…</p>) : (
        <>
          <Attention items={attention} onOpenAccount={onOpenAccount} onOpenLogs={openLogs} />

          <dl className="space-gateway-stats gw-kpis" aria-label="Key figures">
            <Kpi label="Requests" value={formatTokens(totals.requests)} numeric={totals.requests} values={dashboard.trend.map((point) => point.requests)}
              detail={`${dashboard.perPeriod.requests.toLocaleString("en-US", { maximumFractionDigits: 1 })} per ${per}`} />
            <Kpi label="Tokens" value={formatTokens(totals.inputTokens + totals.outputTokens)} values={dashboard.trend.map((point) => point.tokens)}
              detail={`${formatPercent(totals.inputTokens > 0 ? (totals.cachedInputTokens / totals.inputTokens) * 100 : 0)} of input from cache`} />
            <Kpi label="API value" value={formatCost(totals.costUsd)} values={dashboard.trend.map((point) => point.costUsd)}
              detail={<>{formatCost(dashboard.perPeriod.costUsd)} per {per}{totals.unpriced > 0
                ? <span title="Free models, and models without a known price">{` · ${formatTokens(totals.unpriced)} requests without a price`}</span> : null}</>} />
            <Kpi label="Failed" value={rate(dashboard.errorRate.errorRate)} values={dashboard.trend.map((point) => point.errors)}
              detail={`${formatTokens(totals.errors)} failed · last 5 min ${rate(dashboard.errorRate5m.errorRate)}`} />
            <Kpi label="At a limit" value={formatTokens(totals.rateLimited)} values={dashboard.trend.map((point) => point.rateLimited)} detail="Met a provider or pace limit" />
            <Kpi label="First token" value={formatMs(totals.ttft.p50Ms)} detail={`95% within ${formatMs(totals.ttft.p95Ms)}`} />
            <Kpi label="Accounts ready" value={`${providers.reduce((sum, row) => sum + row.ready, 0)} of ${accounts.length}`}
              detail={`${providers.filter((row) => row.ready > 0).length} of ${providers.filter((row) => row.accounts > 0).length} providers can answer`} />
          </dl>

          <div className="gw-main">
            <section className="gw-card gw-traffic" aria-label="Traffic">
              <header>
                <h3>Traffic</h3>
                <div className="filter-tabs" role="tablist" aria-label="Traffic measure">
                  {measures.map((item) => <button key={item.id} type="button" role="tab" aria-selected={measure === item.id} className={`filter-tab${measure === item.id ? " active" : ""}`}
                    onClick={() => setMeasure(item.id)}>{item.label}</button>)}
                </div>
              </header>
              <TrendChart label={`${measures.find((item) => item.id === measure)!.label} over time`} timeFormat={timeFormat} showDate={range !== "24h"} legendValue="sum" formatValue={formatMeasure}
                series={measure === "requests"
                  ? [series("requests", "Requests"), series("rateLimited", "At a limit", "var(--gw-warning)"), series("errors", "Failed", "var(--gw-critical)")]
                  : [series(measure, measures.find((item) => item.id === measure)!.label)]} />
            </section>
            <section className="gw-card" aria-label="Live now">
              <header><h3>Live now</h3><span className="space-gateway-note">Last minute</span></header>
              {dashboard.live.length === 0 ? <p className="space-gateway-empty">No account served a request in the last minute.</p> : (
                <ul className="gw-live">
                  {dashboard.live.map((row) => (
                    <li key={row.accountId}>
                      <span className={`gw-status gw-status-${row.state === "LIVE" ? "ok" : "unavailable"}`} title={row.state === "LIVE" ? "Working now" : "Used in the last minute"}>
                        <span aria-hidden="true">{row.state === "LIVE" ? "●" : "○"}</span><span className="sr-only">{row.state === "LIVE" ? "Live" : "Recent"}</span></span>
                      <span><strong>{row.label}</strong>
                        <span className="space-gateway-note">{row.activeRequests ?? 0} in flight · {row.requests} request{row.requests === 1 ? "" : "s"} · {formatTokens(row.tokens)} tokens
                          {row.model ? ` · ${row.model}` : ""}{row.lastAt ? ` · ${formatAgo(row.lastAt, now, timeFormat)}` : ""}</span></span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <section className="gw-card" aria-label="Providers and limits">
            <header><h3>Providers and limits</h3><span className="space-gateway-note">Select a provider or a count to see its requests</span></header>
            <ProviderTable rows={providers} windows={windows} showBurn={settings?.displayBurnProjection ?? true} now={now} onOpenLogs={openLogs} />
          </section>

          <div className="gw-three">
            <section className="gw-card" aria-label="Top models">
              <header><h3>Top models</h3><span className="space-gateway-note">By API value</span></header>
              <MagnitudeBars label="API value by model" format={formatCost} initial={RANKED_ROWS} empty="No requests in this period."
                rows={dashboard.topModels.map((row) => ({ key: row.model, label: row.model, value: row.costUsd, detail: `${formatTokens(row.requests)} requests · ${formatTokens(row.tokens)} tokens`, onOpen: () => openLogs({ models: [row.model] }) }))} />
            </section>
            <section className="gw-card" aria-label="Top API keys">
              <header><h3>Top API keys</h3><span className="space-gateway-note">By API value</span></header>
              <MagnitudeBars label="API value by API key" format={formatCost} initial={RANKED_ROWS} empty="No requests in this period."
                rows={dashboard.topKeys.map((row) => ({ key: row.apiKeyId, label: row.name, value: row.costUsd, detail: `${formatTokens(row.requests)} requests · ${formatTokens(row.tokens)} tokens`,
                  ...(row.apiKeyId ? { onOpen: () => openLogs({ apiKeyIds: [row.apiKeyId] }) } : {}) }))} />
            </section>
            <section className="gw-card" aria-label="What failed">
              <header><h3>What failed</h3><span className="space-gateway-note">Limits not included</span></header>
              <MagnitudeBars label="Failures" format={formatTokens} initial={RANKED_ROWS} empty="Nothing failed in this period."
                rows={dashboard.failures.map((row) => ({ key: `${row.provider}|${row.model}|${row.code}`, label: row.code, value: row.count,
                  detail: `${providerLabel(row.provider)} · ${row.model}${row.lastAt ? ` · ${formatAgo(row.lastAt, now, timeFormat)}` : ""}`,
                  onOpen: () => openLogs({ q: row.code, models: [row.model], statuses: ["ERROR", "QUOTA", "CLIENT_CLOSED"] }) }))} />
            </section>
          </div>

          <section className="gw-card" aria-label="Health and speed">
            <header><h3>Health and speed</h3></header>
            <HealthSignals health={health} timeFormat={timeFormat} />
            <details className="gw-more-detail"><summary>Speed by model</summary><LatencyTable rows={dashboard.latencyByModel} label="Speed by model" /></details>
            <details className="gw-more-detail"><summary>Speed by provider route</summary><LatencyTable rows={dashboard.routes} label="Speed by provider route" routes /></details>
          </section>

          {accounts.length > 0 ? (
            <section className="gw-card" aria-label="Accounts">
              <header><h3>Accounts</h3><span className="space-gateway-note">What is left of each limit</span></header>
              <ul className="gw-account-cards">
                {providers.flatMap((row) => accounts.filter((account) => account.provider === row.provider)).map((account) => (
                  <AccountCard key={account.id} account={account} windows={windows} now={now} onOpen={() => onOpenAccount(account.id)} />
                ))}
              </ul>
            </section>
          ) : null}

          <section className="gw-card" aria-label="Latest requests">
            <header><h3>Latest requests</h3><button type="button" className="space-gateway-button" onClick={() => openLogs({})}>All request logs</button></header>
            {dashboard.recent.length === 0 ? <p className="space-gateway-empty">No requests yet.</p> : (
              <div className="space-gateway-table-wrap"><table className="space-gateway-table" aria-label="Latest requests">
                <thead><tr><th>Time</th><th>Model</th><th>Status</th><th className="is-number">Answered in</th><th className="is-number">Tokens in / out</th><th className="is-number">API value</th></tr></thead>
                <tbody>{dashboard.recent.map((row) => (
                  <tr key={row.id}>
                    <td>{formatDateTime(row.requestedAt, timeFormat, { seconds: true })}</td>
                    <td>{row.model}{row.source === "limit_warmup" ? " · warm-up" : ""}</td>
                    <td className={row.status === "success" ? "tone-ok" : "tone-warn"}>{row.status === "success" ? "Success" : row.errorCode ?? row.status}</td>
                    <td className="is-number">{formatMs(row.latencyMs)}</td>
                    <td className="is-number">{row.inputTokens === null ? "—" : formatTokens(row.inputTokens)} / {row.outputTokens === null ? "—" : formatTokens(row.outputTokens)}</td>
                    <td className="is-number">{row.costUsd === null ? "—" : formatCostPrecise(row.costUsd)}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
