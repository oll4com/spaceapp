import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { UBX_REFRESH_MS, type ExampleStoreSource } from "@space/contracts";
import { api } from "../../api.js";
import { DockButton, DockState } from "../dock-kit/DockKit.js";
import { formatAppDateTime } from "../date-time-settings/date-time-settings.js";
import "./nous-examplestore.css";

const STATES = { OK: "Read", STALE: "Delayed", UNREAD: "Not read", ERROR: "Read failed" } as const;
const TABLE_PAGE_SIZE = 50;
const money = new Intl.NumberFormat("en", { style: "currency", currency: "EUR" });

export function NousExampleStore({ active }: { active: boolean }) {
  const query = useQuery({ queryKey: ["nous", "examplestore"], queryFn: () => api.nousExampleStore(), enabled: active,
    refetchInterval: active ? UBX_REFRESH_MS : false, retry: 1 });
  const report = query.data?.report;
  return <div className="nous-decisions nous-programs nous-ubx" aria-label="ExampleStore dashboard">
    <div className="nous-ubx-heading"><div><h3>ExampleStore</h3><p>Traffic, revenue and work in one place.</p></div>
      <DockButton disabled={query.isFetching || !active} onClick={() => void query.refetch()}>{query.isFetching ? "Refreshing…" : "Refresh"}</DockButton></div>
    {query.error ? <p role="alert">The dashboard could not be refreshed.{report ? " The last read remains visible." : " Use Refresh to try again."}</p> : null}
    {!report ? <DockState kind={query.error ? "empty" : "loading"} title={query.error ? "ExampleStore could not be read" : "Reading ExampleStore"} /> : <>
      <div className="nous-ubx-summary"><strong>{money.format(report.monthlyTargetEur)} / month</strong><span>Goal target</span>
        <p>Missing or delayed measurements keep their read status. Source periods appear beside the figures.</p></div>
      <p className="nous-ubx-updated">Dashboard read {formatAppDateTime(report.generatedAt)} · refreshes every {report.refreshMs / 1000} seconds while open</p>
      {report.sources.map((source) => <Source key={source.id} source={source} refreshFailed={Boolean(query.error)} />)}
    </>}
  </div>;
}

function Source({ source, refreshFailed }: { source: ExampleStoreSource; refreshFailed: boolean }) {
  const state = refreshFailed && source.state === "OK" ? "STALE" : source.state;
  return <section className="nous-ubx-source" aria-label={source.label}>
    <header><h4>{source.label}</h4><span className={`nous-ubx-state is-${state.toLowerCase()}`}>{STATES[state]}</span></header>
    <p className="nous-ubx-date">{source.observedAt ? <>Source read <time dateTime={source.observedAt}>{formatAppDateTime(source.observedAt)}</time></> : "Source has not been read"}</p>
    {source.detail ? <p>{source.detail}</p> : null}
    {source.metrics.length ? <dl className="nous-ubx-metrics">{source.metrics.map((metric) => <div key={metric.id}><dt>{metric.label}</dt><dd>
      {metric.value === null ? <span title="Not measured">—</span> : metric.unit === "EUR" ? money.format(metric.value) : `${metric.value.toLocaleString("en")}${metric.unit === "PERCENT" ? "%" : ""}`}
    </dd></div>)}</dl> : null}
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
