import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { UBX_REFRESH_MS, type ExampleStoreSource } from "@space/contracts";
import { useKeptData } from "../copilot-kit/kept-answers.js";
import { api } from "../../api.js";
import { DockButton, DockState } from "../dock-kit/DockKit.js";
import { formatAppDateTime } from "../date-time-settings/date-time-settings.js";
import { Donut, MagnitudeBars, TrendChart } from "../space-gateway/gateway-charts.js";
import "../space-gateway/space-gateway.css";
import "./nous-examplestore.css";

const STATES = { OK: "Read", STALE: "Delayed", UNREAD: "Not read", ERROR: "Read failed" } as const;
const TABLE_PAGE_SIZE = 50;
const BARS_SHOWN = 8; // MagnitudeBars opens the rest with "Show all"
const money = new Intl.NumberFormat("en", { style: "currency", currency: "EUR" });
const count = (value: number) => value.toLocaleString("en");
const OVERVIEW: Array<[string, Array<[source: string, metric: string]>]> = [
  ["Visitors", [["analytics", "users"], ["analytics", "views"], ["analytics", "bot_views"], ["analytics", "search_clicks"], ["analytics", "search_impressions"]]],
  ["Partner clicks", [["traffic", "today"], ["traffic", "d7"], ["traffic", "d30"], ["traffic", "page30"]]],
  ["Sales", [["sales", "orders"], ["sales", "pending"], ["sales", "approved"], ["sales", "paid"]]],
  ["Catalog", [["catalog", "items"], ["catalog", "viewed_share"], ["catalog", "viewed"], ["catalog", "categories"], ["catalog", "stores"], ["catalog", "coupons"]]],
  ["Accounts", [["accounts", "accounts"], ["accounts", "new30"], ["accounts", "favourites"], ["campaigns", "subscribers"], ["sales", "programmes"]]],
  ["Operations", [["site", "requests24"], ["site", "s5_24"], ["site", "disk_free"], ["queue", "failed"], ["work", "plans"]]]
];

export function NousExampleStore({ active }: { active: boolean }) {
  const query = useQuery({ queryKey: ["nous", "examplestore"], queryFn: () => api.nousExampleStore(), enabled: active,
    refetchInterval: active ? UBX_REFRESH_MS : false, retry: 1 });
  const report = useKeptData("examplestore", query.data?.report);
  return <div className="nous-decisions nous-programs nous-ubx" aria-label="ExampleStore dashboard">
    <div className="nous-ubx-heading"><p>Traffic, revenue and work in one place.</p>
      <DockButton disabled={query.isFetching || !active} onClick={() => void query.refetch()}>{query.isFetching ? "Refreshing…" : "Refresh"}</DockButton></div>
    {query.error ? <p role="alert">The dashboard could not be refreshed.{report ? " The last read remains visible." : " Use Refresh to try again."}</p> : null}
    {!report ? <DockState kind={query.error ? "empty" : "loading"} title={query.error ? "ExampleStore could not be read" : "Reading ExampleStore"} /> : <>
      <Overview sources={report.sources} />
      <Charts sources={report.sources} />
      <p className="nous-ubx-updated">Goal {money.format(report.monthlyTargetEur)} / month · Dashboard read {formatAppDateTime(report.generatedAt)} · refreshes every {report.refreshMs / 1000} seconds while open</p>
      {report.sources.map((source) => <Source key={source.id} source={source} refreshFailed={Boolean(query.error)} />)}
    </>}
  </div>;
}

function Overview({ sources }: { sources: ExampleStoreSource[] }) {
  return <div className="nous-ubx-overview">{OVERVIEW.map(([title, metrics]) => <section key={title} className="nous-ubx-source" aria-label={title}>
    <h4>{title}</h4>
    <dl className="nous-ubx-metrics">{metrics.map(([sourceId, metricId]) => {
      const source = sources.find((entry) => entry.id === sourceId);
      const metric = source?.metrics.find((entry) => entry.id === metricId);
      return metric ? <Metric key={metricId} metric={metric} state={source!.state} /> : null;
    })}</dl>
    {[...new Set(metrics.map(([id]) => id))].map((id) => sources.find((entry) => entry.id === id)).map((source) => source && source.state !== "OK" && !source.metrics.length
      ? <p key={source.id}>{source.label}: {STATES[source.state]}</p> : null)}
  </section>)}</div>;
}

function Charts({ sources }: { sources: ExampleStoreSource[] }) {
  const rows = (sourceId: string, tableId: string) => sources.find((entry) => entry.id === sourceId)?.tables.find((entry) => entry.id === tableId)?.rows ?? [];
  const series = (label: string, sourceId: string, tableId: string, cell: string) => ({ id: `${tableId}-${cell}`, label,
    points: rows(sourceId, tableId).flatMap((row) => { const value = row.cells[cell]; return typeof value === "number" ? [{ t: row.id, value }] : []; }) });
  const bars = (label: string, name: string, cell: string, sourceId: string, tableId: string, detail?: (cells: Record<string, string | number | null>) => string | undefined) => {
    const values = rows(sourceId, tableId).flatMap((row) => { const value = row.cells[cell];
      return typeof value === "number" ? [{ key: row.id, label: String(row.cells[name] ?? row.id), value, detail: detail?.(row.cells) }] : []; });
    return values.length ? <Chart title={label}><MagnitudeBars label={label} rows={values} format={count} initial={BARS_SHOWN} /></Chart> : null;
  };
  const metrics = sources.find((entry) => entry.id === "catalog")?.metrics;
  const items = metrics?.find((entry) => entry.id === "items")?.value;
  const viewed = metrics?.find((entry) => entry.id === "viewed")?.value;
  const share = metrics?.find((entry) => entry.id === "viewed_share")?.value;
  const trend = (label: string, lines: Array<ReturnType<typeof series>>) => lines.some((line) => line.points.length)
    ? <Chart title={label} wide><TrendChart label={label} series={lines} formatValue={count} dateOnly legendValue="sum" /></Chart> : null;
  const viewedShare = (cells: Record<string, string | number | null>) => cells.share === null ? undefined : `${cells.share}% with views`;
  return <div className="nous-ubx-charts">
    {trend("Views and partner clicks by day, people only", [series("Views", "analytics", "views_daily", "views"), series("Partner clicks", "traffic", "clicks_daily", "clicks")])}
    {trend("Admitad orders by day", [series("Orders", "sales", "orders_daily", "orders")])}
    {typeof items === "number" && typeof viewed === "number" ? <Chart title="Items with views, 30 days">
      <Donut label="Items with views, 30 days" centerValue={`${share ?? 0}%`} centerDetail="with views" formatValue={count}
        slices={[{ key: "viewed", label: "With views", value: viewed }, { key: "unseen", label: "No views", value: items - viewed, other: true }]} /></Chart> : null}
    {bars("Items by category", "name", "items", "catalog", "categories", viewedShare)}
    {bars("Items by subcategory", "name", "items", "catalog", "subcategories", viewedShare)}
    {bars("Most viewed items", "name", "views", "catalog", "items", (cells) => String(cells.store))}
    {bars("Orders by store", "store", "orders", "sales", "orders_by_store")}
    {bars("Products sold", "product", "orders", "sales", "sold")}
    {bars("Partner clicks by store", "store", "clicks", "traffic", "stores")}
    {bars("Views by country", "name", "views", "analytics", "countries")}
    {bars("Views by source", "name", "views", "analytics", "channels")}
    {bars("Views by device", "name", "views", "analytics", "devices")}
  </div>;
}

function Chart({ title, wide, children }: { title: string; wide?: boolean; children: ReactNode }) {
  return <section className={`nous-ubx-source${wide ? " is-wide" : ""}`} aria-label={title}><h4>{title}</h4>{children}</section>;
}

function Metric({ metric, state = "OK" }: { metric: ExampleStoreSource["metrics"][number]; state?: ExampleStoreSource["state"] }) {
  return <div><dt>{metric.label}</dt><dd>
    {metric.value === null ? <span title="Not measured">—</span> : metric.unit === "EUR" ? money.format(metric.value) : `${count(metric.value)}${metric.unit === "PERCENT" ? "%" : ""}`}
    {state === "OK" ? null : <small className={`is-${state.toLowerCase()}`}>{STATES[state]}</small>}
  </dd></div>;
}

function Source({ source, refreshFailed }: { source: ExampleStoreSource; refreshFailed: boolean }) {
  const state = refreshFailed && source.state === "OK" ? "STALE" : source.state;
  return <section className="nous-ubx-source" aria-label={source.label}>
    <header><h4>{source.label}</h4><span className={`nous-ubx-state is-${state.toLowerCase()}`}>{STATES[state]}</span></header>
    <p className="nous-ubx-date">{source.observedAt ? <>Source read <time dateTime={source.observedAt}>{formatAppDateTime(source.observedAt)}</time></> : "Source has not been read"}</p>
    {source.detail ? <p>{source.detail}</p> : null}
    {source.metrics.length ? <dl className="nous-ubx-metrics">{source.metrics.map((metric) => <Metric key={metric.id} metric={metric} />)}</dl> : null}
    {source.tables.map((table) => <ReportTable key={table.id} table={table} />)}
  </section>;
}

function ReportTable({ table }: { table: ExampleStoreSource["tables"][number] }) {
  const [expanded, setExpanded] = useState(false);
  const [page, setPage] = useState(0);
  const pageCount = Math.max(1, Math.ceil(table.rows.length / TABLE_PAGE_SIZE));
  const current = Math.min(page, pageCount - 1);
  const first = current * TABLE_PAGE_SIZE;
  return <details className="nous-ubx-table" onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary>{table.label} <span>({table.rows.length})</span></summary>
    {expanded ? table.rows.length ? <>
      <div className="nous-report-table"><table><caption className="sr-only">{table.label}</caption><thead><tr>{table.columns.map((column) => <th key={column.id} scope="col">{column.label}</th>)}</tr></thead>
        <tbody>{table.rows.slice(first, first + TABLE_PAGE_SIZE).map((row) => <tr key={row.id}>{table.columns.map((column) => <td key={column.id}>{row.cells[column.id] ?? "—"}</td>)}</tr>)}</tbody></table></div>
      {pageCount > 1 ? <div className="nous-ubx-pager"><DockButton disabled={current === 0} onClick={() => setPage(current - 1)}>Previous</DockButton>
        <span>Rows {first + 1}–{Math.min(first + TABLE_PAGE_SIZE, table.rows.length)} of {table.rows.length}</span>
        <DockButton disabled={current === pageCount - 1} onClick={() => setPage(current + 1)}>Next</DockButton></div> : null}
    </> : <p>No records in this read.</p> : null}
  </details>;
}
