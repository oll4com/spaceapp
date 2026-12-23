import { useCallback, useEffect, useRef, useState } from "react";
import { memoryEntryText, type MemoryEntry, type MemorySearchMode } from "@space/contracts";
import { Clock3 } from "../ui-theme/app-icons.js";
import { api, type MemoryPayload } from "../../api.js";
import { MemoryCard } from "./MemoryCard.js";
import { memoryErrorText } from "./memory-errors.js";

const PAGE_SIZE = 20;

/** Search in every mode but the Atlas, whose map filters itself: best match first, by words or by meaning. */
export function MemorySearchResults({ query, selectedId, onOpen, refreshToken }: {
  query: string;
  selectedId: string | null;
  onOpen: (id: string) => void;
  refreshToken: number;
}) {
  const [searchMode, setSearchMode] = useState<MemorySearchMode>("keyword");
  const [entries, setEntries] = useState<MemoryEntry[]>([]);
  const [answer, setAnswer] = useState<MemoryPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  const load = useCallback((page: number) => {
    const request = ++latest.current;
    setLoading(true);
    setError(null);
    void api.memory({ q: query, searchMode, page, pageSize: PAGE_SIZE })
      .then((payload) => {
        if (request !== latest.current) return;
        setAnswer(payload);
        setEntries((current) => page === 1 ? payload.data : [...current, ...payload.data]);
      })
      .catch((caught) => { if (request === latest.current) setError(memoryErrorText(caught, "Memory could not be searched.")); })
      .finally(() => { if (request === latest.current) setLoading(false); });
  }, [query, searchMode]);

  useEffect(() => { load(1); }, [load, refreshToken]);

  const page = answer?.pagination.page ?? 0;
  const total = answer?.pagination.totalItems ?? 0;
  const semantic = answer?.search.semantic;
  const meaningOff = searchMode === "keyword" && semantic !== undefined && semantic.status !== "VERIFIED";
  return (
    <div className="memory-search-results" aria-label="Memory search results" aria-busy={loading}>
      <div className="memory-search-results-bar">
        <p role="status">{loading ? "Searching…" : error ? "" : `${total.toLocaleString("en")} ${total === 1 ? "memory" : "memories"} for “${query}”`}</p>
        <div className="memory-calendar-view-picker" role="group" aria-label="Search by">
          {(["keyword", "semantic"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              className={`memory-calendar-view-btn ${searchMode === mode ? "is-active" : ""}`}
              aria-pressed={searchMode === mode}
              disabled={mode === "semantic" && meaningOff}
              title={mode === "semantic" && meaningOff ? semantic.statusReason : undefined}
              onClick={() => { setEntries([]); setSearchMode(mode); }}
            >
              {mode === "keyword" ? "Words" : "Meaning"}
            </button>
          ))}
        </div>
      </div>
      {error ? <div className="memory-calendar-error" role="alert"><span>{error}</span><button type="button" onClick={() => load(1)}>Retry</button></div> : null}
      {!loading && !error && !entries.length ? (
        <div className="memory-drawer-empty"><Clock3 aria-hidden="true" /><h4>No memories found</h4><p>Try other words, or search by meaning.</p></div>
      ) : null}
      <div className="memory-search-results-grid">
        {entries.map((entry) => {
          const { text, tags } = memoryEntryText(entry.body);
          return <MemoryCard key={entry.id} withDate selected={selectedId === entry.id} onOpen={onOpen}
            item={{ id: entry.id, title: entry.title, createdAt: entry.createdAt, sourcePath: entry.provenance, excerpt: text.slice(0, 280), tags, topics: [] }} />;
        })}
      </div>
      {answer && page < answer.pagination.totalPages ? <button type="button" className="card-inspect-btn memory-search-more" disabled={loading} onClick={() => load(page + 1)}>
        {loading ? "Loading…" : `Load more (${(total - entries.length).toLocaleString("en")} left)`}
      </button> : null}
    </div>
  );
}
