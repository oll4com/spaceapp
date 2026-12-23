import { useState, type FormEvent } from "react";
import { memoryEntryText, type MemoryEntry } from "@space/contracts";
import { api } from "../../api.js";
import { memoryErrorText } from "./memory-errors.js";

/** Writes a memory. Files are append-only: a correction is a new entry that names the one it replaces, which recall then hides. */
export function MemoryComposer({ replaces, onCancel, onSaved }: {
  replaces: MemoryEntry | null;
  onCancel: () => void;
  onSaved: (entry: MemoryEntry) => void;
}) {
  const [previous] = useState(() => replaces ? memoryEntryText(replaces.body) : { text: "", tags: [] });
  const [title, setTitle] = useState(replaces?.title ?? "");
  const [body, setBody] = useState(previous.text);
  const [tags, setTags] = useState(previous.tags.join(", "));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    void api.createMemory({
      scope: replaces?.scope ?? "SYSTEM",
      roomId: replaces?.roomId ?? null,
      title: title.trim(),
      body: replaces ? `${body.trim()}\n\nsupersedes=${replaces.id}` : body.trim(),
      provenance: "operator:memory-workspace",
      tags: tags.split(",").map((tag) => tag.trim()).filter(Boolean)
    })
      .then(onSaved)
      .catch((caught) => { setError(memoryErrorText(caught, "The memory could not be saved.")); setSaving(false); });
  };

  return <form className="memory-node-detail memory-composer" aria-label={replaces ? "Replace memory" : "New memory"} onSubmit={save}>
    <span className="memory-atlas-eyebrow">{replaces ? "REPLACE MEMORY" : "NEW MEMORY"}</span>
    {replaces ? <p>The new version is saved now. The old one stays in its file, but searches and agents stop seeing it.</p> : null}
    <label>Title<input autoFocus required maxLength={160} value={title} onChange={(event) => setTitle(event.currentTarget.value)} /></label>
    <label className="memory-composer-body">What to remember<textarea required value={body} onChange={(event) => setBody(event.currentTarget.value)} /></label>
    <label>Tags<input placeholder="release, docker" value={tags} onChange={(event) => setTags(event.currentTarget.value)} /></label>
    {error ? <div className="memory-calendar-error" role="alert"><span>{error}</span></div> : null}
    <div className="memory-entry-actions">
      <button type="button" className="memory-node-detail-back" disabled={saving} onClick={onCancel}>Cancel</button>
      <button type="submit" className="card-inspect-btn" disabled={saving || !title.trim() || !body.trim()}>{saving ? "Saving…" : replaces ? "Save new version" : "Save memory"}</button>
    </div>
  </form>;
}
