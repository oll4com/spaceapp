import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  SystemAnalyticsModelsResponse,
  SystemAnalyticsRange,
  SystemAnalyticsTokenAccount,
  SystemAnalyticsTokenRoute
} from "@space/contracts";
import { api } from "../../api.js";
import {
  BrainCircuit,
  ChartColumn,
  Database,
  KeyRound,
  Layers,
  RefreshCw
} from "../ui-theme/app-icons.js";
import "./system-analytics.css";
import { modelColumns, sortModels, type ModelSortKey } from "./model-sort.js";
import { formatUsd, groupModelTokens, recordedTotal, sumCost, sumTokenCounts } from "./token-totals.js";
import { formatCompact, ShareBar, TokenCompositionBar, TokenTimelineChart } from "./TokenUsageCharts.js";
import { rangeFits, useHistoryPeriodDays } from "../history-period/use-history-period.js";
import { formatAppDateTime, formatAppTime } from "../date-time-settings/date-time-settings.js";
import { AnthropicBillingPanel } from "./AnthropicBillingPanel.js";

/** An account's week (plan clipboard:nUloPOH3blDT): used against the share passed, the pace in points; ahead runs out before the reset. */
function weeklyPaceText(pace: NonNullable<SystemAnalyticsTokenAccount["weeklyPace"]>): string {
  const points = pace.points === null ? "pace unknown" : `pace ${pace.points > 0 ? "+" : ""}${pace.points} (${pace.pace === "AHEAD" ? "ahead" : pace.pace === "UNDER" ? "under" : "on pace"})`;
  return `Week ${pace.usedPercent ?? "?"}% used · ${pace.passedPercent}% passed · ${points}`;
}

const tokenRoutes: Array<{ value: SystemAnalyticsTokenRoute; label: string }> = [
  { value: "all", label: "All" },
  { value: "gateway", label: "Space Gateway" },
  { value: "direct", label: "Direct" }
];

const ranges: Array<{ value: SystemAnalyticsRange; label: string }> = [
  { value: "10m", label: "10 min" },
  { value: "1h", label: "1 hour" },
  { value: "24h", label: "1 day" },
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" }
];

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return `${hours}h ${minutes}m`;
}

const formatDate = (value: string | null | undefined) => value ? formatAppDateTime(value) : "—";

const formatNumber = (value: number | null) => value === null ? "—" : value.toLocaleString();
/** Large counts in short form ("5.4B"); the exact figure is the element's title. */
const formatTokens = (value: number | null) => value !== null && value >= 10_000 ? formatCompact(value) : formatNumber(value);

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Token usage could not be loaded.";
}

function StatCard({ label, value, title, detail }: { label: string; value: string; title?: string; detail?: string }) {
  return <article className="system-analytics-stat"><span>{label}</span><strong title={title}>{value}</strong>{detail ? <small>{detail}</small> : null}</article>;
}

const plural = (count: number, noun: string) => `${count.toLocaleString()} ${noun}${count === 1 ? "" : "s"}`;

type RouteTotals = NonNullable<SystemAnalyticsModelsResponse["routes"]>["gateway"];

/** Space Gateway and direct side by side: one split bar in the chart's series colors, then each route's tokens and API value. */
function RouteSplitCard({ gateway, direct }: { gateway: RouteTotals; direct: RouteTotals }) {
  const parts = [{ key: "gateway", label: "Space Gateway", totals: gateway }, { key: "direct", label: "Direct", totals: direct }];
  return <article className="system-analytics-stat token-route-split">
    <span>Space Gateway · Direct</span>
    <div className="token-split-bar" aria-hidden="true">{parts.map(part => <i key={part.key} className={`is-${part.key}`} style={{ flexGrow: recordedTotal(part.totals) ?? 0 }} />)}</div>
    <dl>{parts.map(part => <div key={part.key}><dt><i className={`is-${part.key}`} />{part.label}</dt><dd title={formatNumber(recordedTotal(part.totals))}>{formatTokens(recordedTotal(part.totals))}</dd><dd>{formatUsd(part.totals.costUsd)}</dd></div>)}</dl>
  </article>;
}

function CoverageBadge({ value }: { value: "NATIVE" | "SESSION_ONLY" | "UNAVAILABLE" }) {
  return <span className={`system-analytics-coverage is-${value.toLocaleLowerCase().replace("_", "-")}`}>{value.replace("_", " ")}</span>;
}

function BackfillNote({ data }: { data: SystemAnalyticsModelsResponse["backfill"] | null }) {
  if (!data || data.status === "COMPLETE") return null;
  return <p className="system-analytics-coverage-note">
    30-day model/session backfill: <strong>{data.status.toLocaleLowerCase()}</strong>
    {data.earliestAt ? ` · coverage from ${formatDate(data.earliestAt)}` : ""}.
  </p>;
}

export function SystemAnalyticsWorkspace() {
  const [modelSort, setModelSort] = useState<{ key: ModelSortKey; direction: "asc" | "desc" }>({ key: "total", direction: "desc" });
  const [selectedModel, setSelectedModel] = useState<string | null>(null);
  const [tokenRoute, setTokenRoute] = useState<SystemAnalyticsTokenRoute>("all");
  const [selectedAccount, setSelectedAccount] = useState<string | null>(null);
  const [range, setRange] = useState<SystemAnalyticsRange>("24h");
  const historyDays = useHistoryPeriodDays();
  // Every period and route read once stays while the page is open, so choosing it again shows it at once.
  const answers = useRef(new Map<string, SystemAnalyticsModelsResponse>());
  const [, redraw] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const models = answers.current.get(`${range}:${tokenRoute}`) ?? null;

  const refresh = useCallback(() => setRefreshToken((value) => value + 1), []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    const read = async (period: SystemAnalyticsRange, fresh: boolean) => {
      const payload = await api.systemAnalyticsModels(period, tokenRoute, fresh);
      answers.current.set(`${period}:${tokenRoute}`, payload);
      redraw((value) => value + 1);
      return payload;
    };
    void (async () => {
      try {
        const held = answers.current.has(`${range}:${tokenRoute}`);
        // First the server's last answer, then a fresh one when that is over a minute old.
        const first = await read(range, held);
        if (!held && active && Date.now() - Date.parse(first.sampledAt) > 60_000) await read(range, true);
      } catch (caught) {
        if (active) setError(errorMessage(caught));
      }
      if (!active) return;
      setLoading(false);
      // The other periods, one at a time, so the next choice is ready too.
      for (const { value } of ranges) {
        if (!active) return;
        if (rangeFits(value, historyDays) && !answers.current.has(`${value}:${tokenRoute}`)) await read(value, false).catch(() => undefined);
      }
    })();
    return () => { active = false; };
  }, [range, refreshToken, tokenRoute, historyDays]);

  const modelGroups = useMemo(() => groupModelTokens(models?.models ?? []).filter(model => recordedTotal(model) !== 0), [models]);
  const periodTotals = useMemo(() => sumTokenCounts(models?.models ?? []), [models]);
  const periodCost = useMemo(() => sumCost(models?.models ?? []), [models]);
  const unpricedTurns = (models?.models ?? []).reduce((total, model) => total + (model.unpricedTurns ?? 0), 0);
  const accountDetail = models?.accounts?.find(account => `${account.route}:${account.accountKey}` === selectedAccount) ?? null;
  const maxModelTotal = Math.max(0, ...modelGroups.map(model => recordedTotal(model) ?? 0));
  const maxProviderTotal = Math.max(0, ...(models?.providers ?? []).map(provider => recordedTotal(provider) ?? 0));
  const maxAccountTotal = Math.max(0, ...(models?.accounts ?? []).map(account => account.tokensIn + account.tokensOut));
  const visibleModels = sortModels(models?.models.filter(model => recordedTotal(model) !== 0 && (selectedModel === null || model.modelId === selectedModel)) ?? [], modelSort.key, modelSort.direction);
  const usagePeriod = ranges.find(item => item.value === range)?.label ?? range;

  return <section className="system-analytics-workspace" aria-label="Token usage">
    <div className="system-analytics-controls">
      <div className="system-analytics-ranges" role="group" aria-label="Analytics range">
        {ranges.filter((item) => rangeFits(item.value, historyDays)).map((item) => <button key={item.value} data-range={item.value} type="button" aria-pressed={range === item.value} onClick={() => setRange(item.value)}>{item.label}</button>)}
      </div>
      <div className="system-analytics-ranges" role="group" aria-label="Token route">
        {tokenRoutes.map((item) => <button key={item.value} data-token-route={item.value} type="button" aria-pressed={tokenRoute === item.value} onClick={() => { setTokenRoute(item.value); setSelectedAccount(null); }}>{item.label}</button>)}
      </div>
    </div>

    {error ? <div className="system-analytics-error" role="alert"><span>{error}</span><button type="button" onClick={refresh}>Retry</button></div> : null}
    <div className="system-analytics-freshness">
      <span role="status">{loading ? models ? "Updating…" : "Loading token usage…" : models ? `Updated ${formatAppTime(models.sampledAt)}` : ""}</span>
      <button type="button" onClick={refresh} disabled={loading} title="Refresh token usage"><RefreshCw aria-hidden="true" /> Refresh</button>
    </div>

    <div className="system-analytics-body token-usage-body" data-loaded-range={models?.range}>
      {models ? <>
        {modelGroups.length === 0 ? <p>No recorded token usage for this period.</p> : null}
        <section className="token-usage-summary" aria-label="Period token totals">
          <div className="system-analytics-stats">
            <article className="system-analytics-stat" data-period-total={recordedTotal(periodTotals) ?? ""}><span>Total tokens</span><strong title={formatNumber(recordedTotal(periodTotals))}>{formatTokens(recordedTotal(periodTotals))}</strong><small>All models · Last {usagePeriod.toLowerCase()}</small></article>
            <StatCard label="Input tokens" value={formatTokens(periodTotals.tokensIn)} title={formatNumber(periodTotals.tokensIn)} />
            <StatCard label="Output tokens" value={formatTokens(periodTotals.tokensOut)} title={formatNumber(periodTotals.tokensOut)} />
            <StatCard label="Reasoning tokens" value={formatTokens(periodTotals.tokensReasoning)} title={formatNumber(periodTotals.tokensReasoning)} detail="Reported separately" />
            <StatCard label="API value" value={formatUsd(periodCost)} detail={unpricedTurns ? `${unpricedTurns.toLocaleString()} turns have no price` : "At the providers' API list prices"} />
            {models.routes && <RouteSplitCard gateway={models.routes.gateway} direct={models.routes.direct} />}
          </div>
          <details><summary>How tokens are counted</summary><p>Total tokens = recorded input + output (input includes cache reads and writes). Reasoning is shown separately and is not added again. Each token counts once: calls through Space Gateway are counted from the gateway, direct calls from the CLI's own files. API value is what the same tokens would cost on the provider's API. Unreported usage is excluded. Periods end now.</p></details>
        </section>
        <AnthropicBillingPanel range={range} refreshToken={refreshToken} />
        {models.timeline && <article className="system-analytics-panel" aria-label="Tokens over time">
          <header><ChartColumn aria-hidden="true" /><div><strong>Tokens over time</strong><small>Last {usagePeriod.toLowerCase()} · each token counted once</small></div></header>
          <TokenTimelineChart timeline={models.timeline} range={range} />
        </article>}
        {models.composition && <article className="system-analytics-panel" aria-label="What the tokens are">
          <header><Layers aria-hidden="true" /><div><strong>What the tokens are</strong><small>Input read from the prompt cache costs a fraction of fresh input</small></div></header>
          <TokenCompositionBar composition={models.composition} />
        </article>}
        <section className="system-analytics-panel" aria-label="Tokens by model">
          <header><BrainCircuit aria-hidden="true" /><div><strong>Tokens by model</strong><small>Last {usagePeriod.toLowerCase()} · All providers combined</small></div>{selectedModel !== null && <button type="button" onClick={() => setSelectedModel(null)}>All models</button>}</header>
          <div className="token-model-grid">
            {modelGroups.filter(model => selectedModel === null || model.modelId === selectedModel).map(model => <button type="button" className="token-model-card" key={model.modelId} data-model-id={model.modelId} data-model-total={recordedTotal(model) ?? ""} aria-label={`View token usage for ${model.modelId}`} aria-pressed={selectedModel === model.modelId} onClick={() => setSelectedModel(model.modelId)}>
              <span>{model.modelId}</span><strong title={formatNumber(recordedTotal(model))}>{formatTokens(recordedTotal(model))} tokens</strong><ShareBar value={recordedTotal(model) ?? 0} max={maxModelTotal} /><small>{plural(model.providerCount, "provider")} · {formatTokens(model.tokensIn)} in / {formatTokens(model.tokensOut)} out</small>{model.costUsd !== null && <small>API value {formatUsd(model.costUsd)}</small>}{model.incomplete && <small>Some usage is not reported</small>}
            </button>)}
          </div>
          {selectedModel !== null && !modelGroups.some(model => model.modelId === selectedModel) ? <p>No recorded usage for {selectedModel} in this period.</p> : null}
        </section>
        <div className="system-analytics-provider-grid" hidden={selectedModel !== null}>
          {models.providers.filter(provider => recordedTotal(provider) !== 0).sort((a, b) => (recordedTotal(b) ?? 0) - (recordedTotal(a) ?? 0)).map((provider) => <article key={provider.providerId} className="system-analytics-provider-card"><span>{provider.providerId}</span><strong title={formatNumber(recordedTotal(provider))}>{formatTokens(recordedTotal(provider))} tokens</strong><ShareBar value={recordedTotal(provider) ?? 0} max={maxProviderTotal} /><small>{plural(provider.modelCount, "model")} · {plural(provider.completedTurns, "completed turn")}</small><small>{formatTokens(provider.tokensIn)} in / {formatTokens(provider.tokensOut)} out</small>{provider.costUsd !== null && provider.costUsd !== undefined && <small>API value {formatUsd(provider.costUsd)}</small>}</article>)}
        </div>
        {models.accounts && models.accounts.length > 0 && <section className="system-analytics-panel" aria-label="Tokens by account" hidden={selectedModel !== null}>
          <header><KeyRound aria-hidden="true" /><div><strong>Tokens by account</strong><small>Last {usagePeriod.toLowerCase()} · Space Gateway accounts and CLI profiles on a direct account</small></div>{selectedAccount !== null && <button type="button" onClick={() => setSelectedAccount(null)}>All accounts</button>}</header>
          <div className="token-model-grid">
            {models.accounts.filter(account => selectedAccount === null || `${account.route}:${account.accountKey}` === selectedAccount).map(account => <button type="button" className="token-model-card" key={`${account.route}:${account.accountKey}`} data-account-key={account.accountKey} aria-pressed={selectedAccount === `${account.route}:${account.accountKey}`} aria-label={`View token usage for ${account.label}`} onClick={() => setSelectedAccount(`${account.route}:${account.accountKey}`)}>
              <span>{account.label}</span><strong title={formatNumber(account.tokensIn + account.tokensOut)}>{formatTokens(account.tokensIn + account.tokensOut)} tokens</strong><ShareBar value={account.tokensIn + account.tokensOut} max={maxAccountTotal} tone={account.route === "GATEWAY" ? "gateway" : "direct"} /><small>{account.route === "GATEWAY" ? "Space Gateway" : "Direct"} · {account.costUsd === 0 && account.unpricedTurns > 0 ? "No API price" : `API value ${formatUsd(account.costUsd)}`}</small>{account.models[0] && <small>Most used: {account.models[0].modelId}</small>}{account.weeklyPace && <small data-pace={account.weeklyPace.pace ?? "unknown"}>{weeklyPaceText(account.weeklyPace)}</small>}
            </button>)}
          </div>
          {accountDetail && <div className="system-analytics-table-scroll"><table aria-label={`Models of ${accountDetail.label}`}><thead><tr><th>Model</th><th>Provider</th><th>Tokens</th><th>Input / output</th><th>API value</th></tr></thead><tbody>
            {accountDetail.models.map(model => <tr key={`${model.providerId}:${model.modelId}`}><td><strong>{model.modelId}</strong></td><td>{model.providerId}</td><td>{formatTokens(model.tokensIn + model.tokensOut)}</td><td>{formatTokens(model.tokensIn)} / {formatTokens(model.tokensOut)}</td><td>{formatUsd(model.costUsd)}</td></tr>)}
          </tbody></table></div>}
        </section>}
        <article className="system-analytics-panel system-analytics-table-panel"><header><Database aria-hidden="true" /><div><strong>Provider and model detail</strong><small>Speed and turns where the CLI reports them</small></div></header><div className="system-analytics-table-scroll"><table><thead><tr>{modelColumns.map(([key, label]) => <th key={key} aria-sort={modelSort.key === key ? modelSort.direction === "asc" ? "ascending" : "descending" : "none"}><button type="button" className="model-sort-button" data-sort-key={key} onClick={() => setModelSort(current => ({ key, direction: current.key === key && current.direction === "asc" ? "desc" : "asc" }))}>{label}<span aria-hidden="true">{modelSort.key === key ? modelSort.direction === "asc" ? " ↑" : " ↓" : " ↕"}</span></button></th>)}</tr></thead><tbody>
          {visibleModels.map((model) => <tr key={`${model.providerId}:${model.modelId}`}><td><strong>{model.modelId}</strong><small>{model.providerId} · {model.runtimeIds.join(", ") || "runtime unknown"}</small></td><td><CoverageBadge value={model.coverage} /></td><td>{model.activeSessions} / {model.activeTurns}</td><td>{model.completedTurns} / {model.abortedTurns}</td><td>{formatTokens(recordedTotal(model))}</td><td>{formatTokens(model.tokensIn)} / {formatTokens(model.tokensOut)} / {formatTokens(model.tokensReasoning)}</td><td>{model.avgTtftMs === null ? "—" : `${Math.round(model.avgTtftMs)} ms`}</td><td>{model.avgDurationMs === null ? "—" : formatDuration(Math.round(model.avgDurationMs / 1000))}</td><td>{model.avgTokPerSec === null ? "—" : model.avgTokPerSec.toFixed(1)}</td><td>{formatDate(model.lastActivityAt)}</td></tr>)}
        </tbody></table></div></article>
        <BackfillNote data={models.backfill} />
      </> : null}
    </div>
  </section>;
}
