import { Bookmark, Clock3, ExternalLink, File } from "../ui-theme/app-icons.js";
import type { MemoryCalendarRecord } from "@space/contracts";

function formatTime(isoString: string, withDate: boolean): string {
  return new Date(isoString).toLocaleString("en-GB", {
    ...(withDate ? { day: "numeric", month: "short", year: "numeric" } : {}), hour: "2-digit", minute: "2-digit", timeZone: "UTC"
  }) + " UTC";
}

/** One memory in a list: the Calendar's day inspector and the search results. */
export function MemoryCard({ item, withDate = false, selected, onOpen }: {
  item: Omit<MemoryCalendarRecord, "charCount">;
  withDate?: boolean;
  selected: boolean;
  onOpen: (id: string) => void;
}) {
  return (
    <article className="memory-drawer-card">
      <div className="card-top">
        <span className="card-time">
          <Clock3 aria-hidden="true" />
          {formatTime(item.createdAt, withDate)}
        </span>
        {item.sourcePath ? (
          <span className="card-source" title={item.sourcePath}>
            <File aria-hidden="true" />
            {item.sourcePath.split("/").pop()}
          </span>
        ) : null}
      </div>
      <h4 className="card-title">{item.title}</h4>
      {item.excerpt ? <p className="card-excerpt">{item.excerpt}</p> : null}
      {item.tags.length || item.topics.length ? (
        <div className="card-tags">
          {item.tags.map((tag) => (
            <span key={tag} className="tag-pill">
              <Bookmark aria-hidden="true" />
              {tag}
            </span>
          ))}
          {item.topics.map((topic) => (
            <span key={topic} className="topic-pill">
              #{topic}
            </span>
          ))}
        </div>
      ) : null}
      <div className="card-actions">
        <button
          type="button"
          className={`card-inspect-btn ${selected ? "is-inspecting" : ""}`}
          onClick={() => onOpen(item.id)}
        >
          {selected ? "Viewing Details" : "Inspect Details"} <ExternalLink aria-hidden="true" />
        </button>
      </div>
    </article>
  );
}
