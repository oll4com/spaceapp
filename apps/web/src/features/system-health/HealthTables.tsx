import { useEffect, useState } from "react";
import type { SystemAnalyticsProcessesResponse } from "@space/contracts";
import { api } from "../../api.js";
import {
  formatHealthValue,
  numericHealthTone,
  type HealthThresholds,
} from "./health-model.js";
import { formatAppTime } from "../date-time-settings/date-time-settings.js";

export type ProcessSort =
  | "rss"
  | "cpu"
  | "pid"
  | "uptime"
  | "name"
  | "state"
  | "threads";
export type ProcessSortDirection = "asc" | "desc";
export const processSortColumns: ReadonlyArray<{
  key: ProcessSort;
  label: string;
}> = [
  { key: "name", label: "Name / workspace" },
  { key: "cpu", label: "CPU" },
  { key: "rss", label: "Memory" },
  { key: "pid", label: "PID" },
  { key: "state", label: "State" },
  { key: "threads", label: "Threads" },
  { key: "uptime", label: "Uptime" },
];
const ownershipLabels = { SPACE_CLI: "Space CLI", SPACE_SHARED: "Shared runtime", OTHER: "Other process" };
/** Linux process state codes. */
const stateLabels: Record<string, string> = { R: "Running", S: "Sleeping", D: "Waiting on disk", I: "Idle", T: "Stopped", t: "Traced", Z: "Zombie" };
function formatUptime(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h ${minutes % 60}m` : `${Math.floor(hours / 24)}d ${hours % 24}h`;
}
/** Text columns read naturally ascending, numeric columns descending. */
export function processSortDefaultDirection(
  key: ProcessSort,
): ProcessSortDirection {
  return key === "name" || key === "state" ? "asc" : "desc";
}

export function HealthProcessTable({
  thresholds,
}: {
  thresholds: HealthThresholds;
}) {
  const [data, setData] = useState<SystemAnalyticsProcessesResponse | null>(
    null,
  );
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<ProcessSort>("cpu");
  const [direction, setDirection] = useState<ProcessSortDirection>("desc");
  const toggleSort = (key: ProcessSort) => {
    setDirection(
      key === sort
        ? direction === "asc"
          ? "desc"
          : "asc"
        : processSortDefaultDirection(key),
    );
    setSort(key);
    setPage(1);
  };
  const [ownership, setOwnership] = useState<
    "ALL" | "SPACE_CLI" | "SPACE_SHARED" | "OTHER"
  >("ALL");
  const [page, setPage] = useState(1);
  const [error, setError] = useState(false);
  useEffect(() => {
    let disposed = false,
      inFlight = false;
    const load = async () => {
      if (disposed || inFlight || document.visibilityState === "hidden") return;
      inFlight = true;
      try {
        const result = await api.systemAnalyticsProcesses({
          page,
          pageSize: 100,
          sort,
          direction,
          query: query || undefined,
          ownership,
        });
        if (!disposed) {
          setData(result);
          setError(false);
        }
      } catch {
        if (!disposed) setError(true);
      } finally {
        inFlight = false;
      }
    };
    const debounce = window.setTimeout(() => void load(), 250);
    const timer = window.setInterval(() => void load(), 10_000);
    document.addEventListener("visibilitychange", load);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.clearTimeout(debounce);
      document.removeEventListener("visibilitychange", load);
    };
  }, [page, query, sort, direction, ownership]);
  return (
    <section className="health-panel">
      <header className="health-section-heading">
        <div>
          <h2>Processes</h2>
          <p>
            CPU is a share of the whole server
          </p>
        </div>
        <span className="health-nowrap">{data?.pagination.totalItems ?? "—"} processes</span>
      </header>
      <div className="health-table-controls">
        <input
          name="health-process-query"
          aria-label="Search processes"
          placeholder="Search processes…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(1);
          }}
        />
        <select
          name="health-process-sort"
          aria-label="Sort processes"
          value={sort}
          onChange={(e) => {
            const key = e.target.value as ProcessSort;
            setSort(key);
            setDirection(processSortDefaultDirection(key));
            setPage(1);
          }}
        >
          <option value="cpu">CPU usage</option>
          <option value="rss">Memory usage</option>
          <option value="name">Name</option>
          <option value="pid">PID</option>
          <option value="state">State</option>
          <option value="threads">Threads</option>
          <option value="uptime">Uptime</option>
        </select>
        <select
          name="health-process-ownership"
          aria-label="Process ownership"
          value={ownership}
          onChange={(e) => {
            setOwnership(e.target.value as typeof ownership);
            setPage(1);
          }}
        >
          <option value="ALL">All processes</option>
          <option value="SPACE_CLI">Space CLI</option>
          <option value="SPACE_SHARED">Shared runtimes</option>
          <option value="OTHER">Other processes</option>
        </select>
      </div>
      {error && (
        <p role="status" className="health-error">
          Process data could not be refreshed. The last snapshot is shown.
        </p>
      )}
      <div className="health-table-scroll health-process-table">
        <table>
          <thead>
            <tr>
              {processSortColumns.map((column) => {
                const active = sort === column.key;
                return (
                  <th
                    key={column.key}
                    aria-sort={
                      active
                        ? direction === "asc"
                          ? "ascending"
                          : "descending"
                        : "none"
                    }
                  >
                    <button
                      type="button"
                      className={`health-process-sort${active ? " is-active" : ""}`}
                      title={`Sort by ${column.label}`}
                      onClick={() => toggleSort(column.key)}
                    >
                      {column.label}
                      <span
                        aria-hidden="true"
                        className="health-process-sort-indicator"
                      >
                        {active ? (direction === "asc" ? "▲" : "▼") : "↕"}
                      </span>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {data?.data.map((p) => (
              <tr key={p.pid}>
                <td>
                  <strong>{p.name}</strong>
                  <small>
                    {[p.roomName, p.paneTitle].filter(Boolean).join(" / ") ||
                      ownershipLabels[p.ownership]}
                  </small>
                  {/* The columns a narrow panel hides (system-health.css). */}
                  <small className="health-process-more">
                    PID {p.pid} · {stateLabels[p.state] ?? p.state} · {p.threadCount} {p.threadCount === 1 ? "thread" : "threads"} · up {formatUptime(p.uptimeSeconds)}
                  </small>
                </td>
                <td
                  className={`health-table-value is-${numericHealthTone("cpu", p.cpuHostPercent, thresholds)}`}
                >
                  <span className="health-dot" /> {p.cpuHostPercent.toFixed(1)}%
                  <i className="health-cell-bar" aria-hidden="true" style={{ width: `${Math.min(100, p.cpuHostPercent)}%` }} />
                </td>
                <td className="health-table-value">
                  {formatHealthValue(p.rssBytes, "BYTES")}
                </td>
                <td>{p.pid}</td>
                <td>{stateLabels[p.state] ?? p.state}</td>
                <td>{p.threadCount}</td>
                <td>{formatUptime(p.uptimeSeconds)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!data && (
        <p className="health-empty" role="status">
          Loading processes…
        </p>
      )}
      {data?.data.length === 0 && (
        <p className="health-empty">No matching processes.</p>
      )}
      <footer className="health-pagination">
        <small>
          {data
            ? `Updated ${formatAppTime(data.sampledAt)}`
            : ""}
        </small>
        {(page > 1 || (data?.pagination.totalPages ?? 1) > 1) && <>
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
          >
            Previous
          </button>
          <span>Page {page} of {data?.pagination.totalPages ?? page}</span>
          <button
            type="button"
            disabled={!data || page >= data.pagination.totalPages}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </button>
        </>}
      </footer>
    </section>
  );
}
