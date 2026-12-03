import { useEffect, useMemo, useRef, useState } from "react";
import { Excalidraw, exportToBlob } from "@excalidraw/excalidraw";
import type { AppState, BinaryFiles, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import "@excalidraw/excalidraw/index.css";
import { readWhiteboard, writeWhiteboard } from "./whiteboard-store.js";

/**
 * The Design pane's whiteboard (Excalidraw, plan clipboard:uY7PO19Wt0Ke): sketch wireframes and layouts beside the Studio. The board
 * is kept per pane in this browser and exports as PNG. Lazy: Excalidraw loads only when the tab opens.
 */
export default function WhiteboardTab({ paneId }: { paneId: string }) {
  const initial = useMemo(() => readWhiteboard(paneId), [paneId]);
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const timer = useRef<number | null>(null);
  const [kept, setKept] = useState(true);
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);

  async function exportPng() {
    const api = apiRef.current;
    if (!api) return;
    const blob = await exportToBlob({ elements: api.getSceneElements(), appState: { ...api.getAppState(), exportBackground: true }, files: api.getFiles(), mimeType: "image/png" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "whiteboard.png";
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="dz-whiteboard" role="region" aria-label="Whiteboard">
      <div className="dz-whiteboard-bar">
        <span className="jc-muted">{kept ? "Kept in this browser for this pane." : "This browser would not keep the board; export it before you leave."}</span>
        <button type="button" className="jc-button" onClick={() => void exportPng()}>Export PNG</button>
      </div>
      <div className="dz-whiteboard-canvas">
        <Excalidraw
          excalidrawAPI={(api: ExcalidrawImperativeAPI) => { apiRef.current = api; }}
          initialData={initial ? { elements: initial.elements as never, files: initial.files as never } : undefined}
          theme="dark"
          onChange={(elements: readonly unknown[], _appState: AppState, files: BinaryFiles) => {
            if (timer.current) window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => setKept(writeWhiteboard(paneId, { elements: [...elements], files })), 600);
          }}
        />
      </div>
    </div>
  );
}
