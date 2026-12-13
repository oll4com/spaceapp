import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Excalidraw, exportToBlob } from "@excalidraw/excalidraw";
import type { AppState, BinaryFileData, BinaryFiles, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import "@excalidraw/excalidraw/index.css";
import { api } from "../../api.js";
import { useUiText } from "../ui-language/ui-language.js";
import { DocumentConflictBar, documentStatusText, SendToDesignerForm } from "./DesignDocumentBars.js";
import { DesignDocumentSync, readWhiteboard, writeWhiteboard, type WhiteboardScene } from "./whiteboard-store.js";

const sketchSide = (px: number) => Math.min(4096, Math.max(64, Math.round(px)));

/**
 * The Design pane's whiteboard (Excalidraw, plan clipboard:uY7PO19Wt0Ke): sketch wireframes and layouts beside the Studio. The board
 * is kept in Space (plan clipboard:eomyn4R-tqpn stage 9) with this browser's copy as a backup, exports as PNG and goes to the
 * designer as a request's reference image. Lazy: Excalidraw loads only when the tab opens.
 */
export default function WhiteboardTab({ paneId }: { paneId: string }) {
  const t = useUiText();
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  const sync = useMemo(() => new DesignDocumentSync(paneId, "whiteboard", rerender), [paneId]);
  // Elements the opened scene has: until Excalidraw shows them, an empty onChange must not replace the browser's copy.
  const opened = useRef<number | null>(null);
  const initial = useMemo(() => sync.open(readWhiteboard(paneId) as unknown as Record<string, unknown> | null).then((data) => {
    const scene = data as unknown as WhiteboardScene | null;
    opened.current = scene?.elements.length ?? 0;
    return scene ? { elements: scene.elements as never, files: scene.files as never } : null;
  }), [sync, paneId]);
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const timer = useRef<number | null>(null);
  const [kept, setKept] = useState(true);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); sync.dispose(); }, [sync]);

  function png(maxWidthOrHeight?: number) {
    const excalidraw = apiRef.current!;
    return exportToBlob({ elements: excalidraw.getSceneElements(), appState: { ...excalidraw.getAppState(), exportBackground: true }, files: excalidraw.getFiles(), mimeType: "image/png", maxWidthOrHeight });
  }

  async function exportPng() {
    if (!apiRef.current) return;
    const url = URL.createObjectURL(await png());
    const link = document.createElement("a");
    link.href = url;
    link.download = "whiteboard.png";
    link.click();
    URL.revokeObjectURL(url);
  }

  // The sketch goes to the room's Media (a library asset of this pane) and rides the request as its reference image.
  async function sendToDesigner(brief: string) {
    if (!apiRef.current) return;
    const blob = await png(2048);
    const bitmap = await createImageBitmap(blob);
    const formatId = `custom-${sketchSide(bitmap.width)}x${sketchSide(bitmap.height)}`;
    bitmap.close();
    const { asset } = await api.uploadDesignAsset(paneId, blob, { formatId, label: t("Whiteboard sketch") });
    await api.createDesignRequest(paneId, { brief, referenceArtifactIds: [asset.artifactId] });
    setSending(false);
    setSent(t("Sent to the designer with the sketch. Follow it in Requests."));
  }

  function reload() {
    const scene = sync.reload() as unknown as WhiteboardScene | null;
    const excalidraw = apiRef.current;
    if (!scene || !excalidraw) return;
    excalidraw.addFiles(Object.values(scene.files ?? {}) as BinaryFileData[]);
    excalidraw.updateScene({ elements: scene.elements as never });
    setKept(writeWhiteboard(paneId, scene));
  }

  return (
    <div className="dz-whiteboard" role="region" aria-label={t("Whiteboard")}>
      <div className="dz-whiteboard-bar">
        <span className="jc-muted" role="status">{sent ?? documentStatusText(t, sync, "board", kept)}</span>
        <span>
          <button type="button" className="jc-button" disabled={sending || sync.status === "opening"} onClick={() => { setSent(null); setSending(true); }}>{t("Send to designer")}</button>{" "}
          <button type="button" className="jc-button" onClick={() => void exportPng()}>{t("Export PNG")}</button>
        </span>
      </div>
      {sync.status === "conflict" ? <DocumentConflictBar kind="board" onReload={reload} onKeepMine={() => void sync.keepMine()} /> : null}
      {sending ? <SendToDesignerForm prompt={t("What should the designer make from this sketch?")} onCancel={() => setSending(false)} onSend={sendToDesigner} /> : null}
      <div className="dz-whiteboard-canvas">
        <Excalidraw
          excalidrawAPI={(excalidrawApi: ExcalidrawImperativeAPI) => { apiRef.current = excalidrawApi; }}
          initialData={initial}
          theme="dark"
          onChange={(elements: readonly unknown[], _appState: AppState, files: BinaryFiles) => {
            if (opened.current === null || (opened.current > 0 && elements.length === 0)) return;
            opened.current = 0;
            if (timer.current) window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => {
              const scene = { elements: [...elements], files: files as Record<string, unknown> };
              setKept(writeWhiteboard(paneId, scene));
              sync.schedule(scene as unknown as Record<string, unknown>);
            }, 600);
          }}
        />
      </div>
    </div>
  );
}
