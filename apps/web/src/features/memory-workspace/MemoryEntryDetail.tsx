import { useEffect, useRef } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { memoryEntryText, type MemoryEntry } from "@space/contracts";
import { ArrowLeft, Network, Pencil, X } from "../ui-theme/app-icons.js";
import { ChatCopyButton } from "../agent-pane/ChatMarkdown.js";

/** One memory as it was written, read from the canonical files. Its place in the graph is one click away. */
export function MemoryEntryDetail({ entry, backLabel, onClose, onReplace, onShowConnections }: {
  entry: MemoryEntry;
  backLabel: string;
  onClose: () => void;
  onReplace: () => void;
  onShowConnections: () => void;
}) {
  const panelRef = useRef<HTMLElement>(null);
  useEffect(() => { panelRef.current?.focus(); }, [entry.id]);
  const { text, tags } = memoryEntryText(entry.body);
  return <aside ref={panelRef} className="memory-node-detail" aria-label="Memory detail" tabIndex={-1}>
    <div className="memory-node-detail-header-actions">
      <button type="button" className="memory-node-detail-back" onClick={onClose}><ArrowLeft aria-hidden="true" /> <span>{backLabel}</span></button>
      <button type="button" className="memory-node-detail-close" aria-label="Close memory detail" onClick={onClose}><X aria-hidden="true" /></button>
    </div>
    <span className="memory-atlas-eyebrow">MEMORY</span>
    <h3>{entry.title}</h3>
    <div className="memory-atlas-record-meta"><time dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric" })}</time><span>{entry.scope.toLowerCase()}</span></div>
    {tags.length ? <ul className="memory-tag-list" aria-label="Tags">{tags.map((tag) => <li key={tag}>#{tag}</li>)}</ul> : null}
    <div className="memory-entry-actions">
      <ChatCopyButton text={text} label="Copy" />
      <button type="button" className="card-inspect-btn" title="Save a corrected version; this one stops being recalled" onClick={onReplace}><Pencil aria-hidden="true" /> Replace</button>
      <button type="button" className="card-inspect-btn" onClick={onShowConnections}><Network aria-hidden="true" /> Show connections</button>
    </div>
    <div className="memory-atlas-prose"><ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown></div>
    <details className="memory-atlas-source"><summary>Source & provenance</summary><p>{entry.provenance}</p><p>{entry.id}</p></details>
  </aside>;
}
