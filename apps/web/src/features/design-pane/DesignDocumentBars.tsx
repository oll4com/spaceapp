import { useState, type FormEvent } from "react";
import { DESIGN_BRIEF_MAX } from "@space/contracts";
import { useUiText } from "../ui-language/ui-language.js";
import type { DesignDocumentSync } from "./whiteboard-store.js";

type T = ReturnType<typeof useUiText>;

/** The Whiteboard's and Page builder's save line (plan clipboard:eomyn4R-tqpn stage 9); `kept` is false when this browser refused its copy. */
export function documentStatusText(t: T, sync: Pick<DesignDocumentSync, "status" | "error">, kind: "board" | "page", kept: boolean): string {
  const board = kind === "board";
  const status = sync.status === "opening" ? t(board ? "Opening the board from Space…" : "Opening the page from Space…")
    : sync.status === "saving" ? t("Saving to Space…")
    : sync.status === "conflict" ? t(board ? "Not saved: this board changed in another window." : "Not saved: this page changed in another window.")
    : sync.status === "too-large" ? t(board ? "Not saved in Space: the board is over 20 MB, the most Space keeps. Put large images in Media and remove them here." : "Not saved in Space: the page is over 20 MB, the most Space keeps. Put large images in Media and remove them here.")
    : sync.status === "error" ? t("Not saved in Space: {reason}", { reason: sync.error ?? t("Space could not be reached.") })
    : t("Saved in Space.");
  return kept ? status : `${status} ${t("This browser would not keep its own copy.")}`;
}

/** Another window saved first: show its version, or save this one over it. */
export function DocumentConflictBar({ kind, onReload, onKeepMine }: { kind: "board" | "page"; onReload(): void; onKeepMine(): void }) {
  const t = useUiText();
  return (
    <div className="dz-whiteboard-bar" role="alert">
      <span>{t(kind === "board" ? "This board changed in another window." : "This page changed in another window.")}</span>
      <span>
        <button type="button" className="jc-button" onClick={onReload}>{t("Reload")}</button>{" "}
        <button type="button" className="jc-button" onClick={onKeepMine}>{t("Keep mine")}</button>
      </span>
    </div>
  );
}

/** The small brief form of "Send to designer". */
export function SendToDesignerForm({ prompt, reserve = 0, onSend, onCancel }: { prompt: string; reserve?: number; onSend(brief: string): Promise<void>; onCancel(): void }) {
  const t = useUiText();
  const [brief, setBrief] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try { await onSend(brief.trim()); } catch (caught) { setError(caught instanceof Error ? caught.message : t("The request could not be sent.")); setBusy(false); }
  }
  return (
    <form className="dz-document-send" onSubmit={(event) => void submit(event)}>
      <label className="jc-field"><span>{prompt}</span>
        <textarea rows={3} value={brief} maxLength={DESIGN_BRIEF_MAX - reserve} autoFocus onChange={(event) => setBrief(event.target.value)} /></label>
      {error ? <p className="jc-muted" role="alert">{error}</p> : null}
      <span>
        <button type="submit" className="jc-button" disabled={busy || !brief.trim()}>{busy ? t("Sending…") : t("Send")}</button>{" "}
        <button type="button" className="jc-button" onClick={onCancel}>{t("Cancel")}</button>
      </span>
    </form>
  );
}
