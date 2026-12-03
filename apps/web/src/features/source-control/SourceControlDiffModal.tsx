import React, { useEffect, useMemo, useState } from "react";
import {
  X,
  Columns,
  AlignJustify,
  ChevronUp,
  ChevronDown,
  Maximize2,
  Minimize2,
  FileCode,
  Plus,
  Minus,
  Undo2,
  CircleAlert,
  Copy,
  Send
} from "../ui-theme/app-icons.js";
import type { GitFileDiff } from "@space/contracts";
import { DiffViewer, diffNoteKey, type DiffNoteLine } from "./DiffViewer.js";
import { writeClipboardText } from "../clipboard-dock/clipboard-events.js";

export interface DiffReviewNote extends DiffNoteLine {
  path: string;
  note: string;
}

/** The prompt an agent gets for review notes: each note names its file and line, quotes the code and keeps its own lines. */
export function formatReviewNotes(notes: readonly DiffReviewNote[]): string {
  const sorted = [...notes].sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line || Number(b.removed) - Number(a.removed));
  const items = sorted.map((n) => {
    const where = n.removed ? `${n.path}, removed line ${n.line}` : `${n.path}:${n.line}`;
    const code = n.code.trim() ? ` (\`${n.code.trim()}\`)` : "";
    return `- ${where}${code}: ${n.note.trim().replace(/\n/g, "\n  ")}`;
  });
  return [`Review notes on ${[...new Set(sorted.map((n) => n.path))].join(", ")}. Please address each one:`, ...items].join("\n");
}
const noteCount = (count: number) => (count === 1 ? "note" : `${count} notes`);

export interface SourceControlDiffModalProps {
  title: string;
  path: string;
  staged: boolean;
  isRemote?: boolean;
  /** Replaces the comparison badge, e.g. for a worktree reviewed against its base branch. */
  contextLabel?: string;
  status?: string;
  diff: GitFileDiff | null;
  diffError: string | null;
  busy: boolean;
  provider: string;
  snapshotVersion?: string;
  onClose: () => void;
  onStageHunk?: (hunkId: string, hunkIndex: number) => void;
  onStageFile?: () => void;
  onUnstageFile?: () => void;
  onDiscardFile?: () => void;
  /** Review notes on every file of this review; the dock keeps them while the shown file changes. */
  notes: DiffReviewNote[];
  onNotesChange: (notes: DiffReviewNote[]) => void;
  /** Agent panes the notes can be sent to, and the send itself (resolves once the pane took the prompt). */
  sendTargets?: { id: string; label: string }[];
  onSendNotes?: (paneId: string, text: string) => Promise<unknown>;
}

export function SourceControlDiffModal({
  title,
  path,
  staged,
  isRemote,
  contextLabel,
  status,
  diff,
  diffError,
  busy,
  provider,
  snapshotVersion,
  onClose,
  onStageHunk,
  onStageFile,
  onUnstageFile,
  onDiscardFile,
  notes: allNotes,
  onNotesChange,
  sendTargets = [],
  onSendNotes
}: SourceControlDiffModalProps) {
  const [viewMode, setViewMode] = useState<"split" | "inline">(() => {
    try {
      const saved = localStorage.getItem("space:git-diff-mode");
      return saved === "inline" ? "inline" : "split";
    } catch {
      return "split";
    }
  });

  const [isMaximized, setIsMaximized] = useState(false);
  const [activeHunkIndex, setActiveHunkIndex] = useState(0);
  // shortcut: notes live in the dock's memory until sent or the dock closes, keep them server-side if reviews need to outlast it.
  const notes = useMemo(() => allNotes.filter((n) => n.path === path), [allNotes, path]);
  const otherCount = allNotes.length - notes.length;
  const [draft, setDraft] = useState<DiffReviewNote | null>(null);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [target, setTarget] = useState("");
  const [sending, setSending] = useState(false);
  useEffect(() => { setDraft(null); setCopyStatus(null); }, [path]);
  const notedLines = useMemo(() => new Set(notes.map(diffNoteKey)), [notes]);

  const openNote = (line: DiffNoteLine) =>
    setDraft(notes.find((n) => diffNoteKey(n) === diffNoteKey(line)) ?? { ...line, path, note: "" });
  const saveDraft = () => {
    if (!draft) return;
    const rest = allNotes.filter((n) => n.path !== path || diffNoteKey(n) !== diffNoteKey(draft));
    onNotesChange(draft.note.trim() ? [...rest, draft] : rest);
    setDraft(null);
    setCopyStatus(null);
  };
  const copyNotes = async () => {
    try {
      await writeClipboardText(formatReviewNotes(allNotes));
      setCopyStatus("Copied. Paste it into the agent's pane.");
    } catch (error) {
      setCopyStatus(error instanceof Error ? error.message : "Copy failed.");
    }
  };
  const sendNotes = async () => {
    const pane = sendTargets.find((p) => p.id === target);
    if (!pane || !onSendNotes) return;
    setSending(true);
    setCopyStatus(null);
    try {
      await onSendNotes(pane.id, formatReviewNotes(allNotes));
      onNotesChange([]);
      setCopyStatus(`Sent to ${pane.label}.`);
    } catch (error) {
      setCopyStatus(error instanceof Error ? error.message : "Send failed.");
    } finally {
      setSending(false);
    }
  };

  const toggleViewMode = (mode: "split" | "inline") => {
    setViewMode(mode);
    try {
      localStorage.setItem("space:git-diff-mode", mode);
    } catch { /* storage unavailable: mode still applies this session */ }
  };

  const pathParts = useMemo(() => {
    const segments = path.split("/");
    const basename = segments.pop() || path;
    const dirname = segments.join("/");
    return { basename, dirname };
  }, [path]);

  const hunkCount = diff?.hunks.length || 0;

  const { totalAdded, totalRemoved } = useMemo(() => {
    if (!diff) return { totalAdded: 0, totalRemoved: 0 };
    let added = 0;
    let removed = 0;
    for (const h of diff.hunks) {
      for (const line of h.lines) {
        if (line.startsWith("+")) added++;
        else if (line.startsWith("-")) removed++;
      }
    }
    return { totalAdded: added, totalRemoved: removed };
  }, [diff]);

  const scrollToHunk = (index: number) => {
    if (index < 0 || index >= hunkCount) return;
    setActiveHunkIndex(index);
    const el = document.getElementById(`diff-hunk-${index}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const prevHunk = () => scrollToHunk(activeHunkIndex - 1);
  const nextHunk = () => scrollToHunk(activeHunkIndex + 1);

  // Keyboard shortcut listener
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (draft) setDraft(null);
        else onClose();
      } else if (e.altKey && e.key === "ArrowUp") {
        e.preventDefault();
        prevHunk();
      } else if (e.altKey && e.key === "ArrowDown") {
        e.preventDefault();
        nextHunk();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  });

  const normalizedStatus = (status || "").toUpperCase();
  const statusLabel =
    normalizedStatus === "A"
      ? "Added (New)"
      : normalizedStatus === "U"
      ? "Untracked"
      : normalizedStatus === "D"
      ? "Deleted"
      : normalizedStatus === "R"
      ? "Renamed"
      : "Modified";

  return (
    <div
      className={`source-control-modal-backdrop ${isMaximized ? "is-maximized" : ""}`}
      onClick={onClose}
      role="presentation"
    >
      <div
        className={`source-control-diff-card ${isMaximized ? "is-maximized" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Main Diff Header */}
        <header className="source-control-diff-header">
          <div className="diff-header-left">
            <span className="diff-header-icon" aria-hidden="true">
              <FileCode size={18} />
            </span>
            <span
              className={`diff-status-pill status-${
                normalizedStatus === "A" || normalizedStatus === "U"
                  ? "added"
                  : normalizedStatus === "D"
                  ? "deleted"
                  : normalizedStatus === "R"
                  ? "renamed"
                  : "modified"
              }`}
            >
              {statusLabel}
            </span>
            <div className="diff-header-title">
              <strong className="diff-header-basename">{pathParts.basename}</strong>
              {pathParts.dirname ? (
                <span className="diff-header-dir">{pathParts.dirname}</span>
              ) : null}
            </div>
            {totalAdded > 0 || totalRemoved > 0 ? (
              <div className="diff-header-stats">
                {totalAdded > 0 ? (
                  <span className="diff-stat-add">+{totalAdded}</span>
                ) : null}
                {totalRemoved > 0 ? (
                  <span className="diff-stat-del">-{totalRemoved}</span>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="diff-header-actions">
            {/* View Mode Toggle */}
            <div className="diff-mode-switcher" role="group" aria-label="View mode">
              <button
                type="button"
                className={`diff-mode-btn ${viewMode === "split" ? "is-active" : ""}`}
                onClick={() => toggleViewMode("split")}
                title="Side-by-Side (Split) View"
                aria-pressed={viewMode === "split"}
              >
                <Columns size={14} />
                <span>Split</span>
              </button>
              <button
                type="button"
                className={`diff-mode-btn ${viewMode === "inline" ? "is-active" : ""}`}
                onClick={() => toggleViewMode("inline")}
                title="Unified (Inline) View"
                aria-pressed={viewMode === "inline"}
              >
                <AlignJustify size={14} />
                <span>Inline</span>
              </button>
            </div>

            {/* Hunk Navigation */}
            {hunkCount > 0 ? (
              <div className="diff-nav-controls" role="group" aria-label="Change navigation">
                <button
                  type="button"
                  className="diff-nav-btn"
                  onClick={prevHunk}
                  disabled={activeHunkIndex <= 0}
                  title="Previous change (Alt+Up)"
                  aria-label="Previous change"
                >
                  <ChevronUp size={15} />
                </button>
                <span className="diff-nav-counter">
                  {activeHunkIndex + 1} / {hunkCount}
                </span>
                <button
                  type="button"
                  className="diff-nav-btn"
                  onClick={nextHunk}
                  disabled={activeHunkIndex >= hunkCount - 1}
                  title="Next change (Alt+Down)"
                  aria-label="Next change"
                >
                  <ChevronDown size={15} />
                </button>
              </div>
            ) : null}

            {/* Maximize / Restore Toggle */}
            <button
              type="button"
              className={`icon-action diff-maximize-btn${isMaximized ? " is-active" : ""}`}
              onClick={() => setIsMaximized((prev) => !prev)}
              aria-label={isMaximized ? "Exit diff fullscreen" : "Maximize diff"}
              title={isMaximized ? "Exit diff fullscreen" : "Maximize diff"}
            >
              {isMaximized ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </button>

            {/* Close Button */}
            <button
              type="button"
              className="icon-action diff-close-btn"
              aria-label={`Close ${title}`}
              title="Close diff (Esc)"
              onClick={onClose}
            >
              <X size={16} />
            </button>
          </div>
        </header>

        {/* Subheader / Status Bar */}
        <div className="source-control-diff-subbar">
          <span className="diff-context-badge">
            {contextLabel ?? (isRemote
              ? `${provider} branch → local commit`
              : staged
              ? "Staged Changes vs HEAD"
              : "Working Tree vs Staged / HEAD")}
          </span>

          {!isRemote ? (
            <div className="diff-file-actions">
              {staged && onUnstageFile ? (
                <button
                  type="button"
                  className="diff-subbar-action-btn"
                  disabled={busy}
                  onClick={onUnstageFile}
                  title={`Unstage ${path}`}
                >
                  <Minus size={13} />
                  <span>Unstage File</span>
                </button>
              ) : null}

              {!staged && onStageFile ? (
                <button
                  type="button"
                  className="diff-subbar-action-btn"
                  disabled={busy}
                  onClick={onStageFile}
                  title={`Stage ${path}`}
                >
                  <Plus size={13} />
                  <span>Stage File</span>
                </button>
              ) : null}

              {!staged && onDiscardFile ? (
                <button
                  type="button"
                  className="diff-subbar-action-btn is-danger"
                  disabled={busy}
                  onClick={onDiscardFile}
                  title={`Discard changes in ${path}`}
                >
                  <Undo2 size={13} />
                  <span>Discard Changes</span>
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* Body Content */}
        <div className="source-control-diff-body">
          {diffError ? (
            <div className="diff-alert-box bad" role="alert">
              <CircleAlert size={18} />
              <span>{diffError}</span>
            </div>
          ) : !diff ? (
            <div className="diff-loading-box" role="status">
              <span className="diff-spinner" />
              <span>Loading diff…</span>
            </div>
          ) : diff.binary ? (
            <div className="diff-binary-box" role="status">
              <FileCode size={36} />
              <p>
                {isRemote
                  ? "Binary file differs from the compared branch."
                  : "Binary file. Stage or unstage the entire file from the change list."}
              </p>
            </div>
          ) : diff.hunks.length > 0 ? (
            <DiffViewer
              diff={diff}
              viewMode={viewMode}
              onStageHunk={onStageHunk}
              staged={staged}
              isRemote={isRemote}
              busy={busy}
              statusEpochVersion={snapshotVersion}
              activeHunkIndex={activeHunkIndex}
              onLineNote={openNote}
              notedLines={notedLines}
            />
          ) : (
            <div className="diff-empty-box" role="status">
              <pre>
                {diff.text ||
                  (isRemote
                    ? "No textual changes."
                    : "No textual changes. Stage or unstage the entire file.")}
              </pre>
            </div>
          )}
        </div>

        {draft || allNotes.length || copyStatus ? (
          <footer className="diff-review-notes" aria-label="Review notes">
            {draft ? (
              <form
                className="diff-review-draft"
                onSubmit={(e) => {
                  e.preventDefault();
                  saveDraft();
                }}
              >
                <label htmlFor="diff-review-note-input">
                  Note on {draft.removed ? "removed " : ""}line {draft.line}
                </label>
                <textarea
                  id="diff-review-note-input"
                  autoFocus
                  rows={2}
                  value={draft.note}
                  onChange={(e) => setDraft({ ...draft, note: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      saveDraft();
                    }
                  }}
                />
                <div className="diff-file-actions">
                  <button type="submit" className="diff-subbar-action-btn">
                    {draft.note.trim() ? "Save note" : "Remove note"}
                  </button>
                  <button type="button" className="diff-subbar-action-btn" onClick={() => setDraft(null)}>
                    Cancel
                  </button>
                </div>
              </form>
            ) : null}
            {allNotes.length || copyStatus ? (
              <div className="diff-review-summary">
                <ul>
                  {[...notes].sort((a, b) => a.line - b.line).map((n) => (
                    <li key={diffNoteKey(n)}>
                      <button type="button" className="diff-review-note-link" onClick={() => setDraft(n)}>
                        {n.removed ? "Removed line" : "Line"} {n.line}
                      </button>
                      <span>{n.note}</span>
                    </li>
                  ))}
                  {otherCount ? <li className="diff-review-other">{otherCount} more {otherCount === 1 ? "note" : "notes"} on other files</li> : null}
                </ul>
                <div className="diff-file-actions">
                  {copyStatus ? <span role="status">{copyStatus}</span> : null}
                  {allNotes.length ? (
                    <button type="button" className="diff-subbar-action-btn" onClick={() => void copyNotes()}>
                      <Copy size={13} />
                      <span>Copy {noteCount(allNotes.length)} for the agent</span>
                    </button>
                  ) : null}
                  {allNotes.length && onSendNotes && sendTargets.length ? (
                    <>
                      <select aria-label="Agent pane" value={target} onChange={(e) => setTarget(e.target.value)} disabled={sending}>
                        <option value="">Choose an agent pane</option>
                        {sendTargets.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                      </select>
                      <button type="button" className="diff-subbar-action-btn" disabled={!target || sending} onClick={() => void sendNotes()}>
                        <Send size={13} />
                        <span>{sending ? "Sending…" : `Send ${noteCount(allNotes.length)}`}</span>
                      </button>
                    </>
                  ) : null}
                </div>
              </div>
            ) : null}
          </footer>
        ) : null}
      </div>
    </div>
  );
}
