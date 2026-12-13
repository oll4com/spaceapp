import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { grapesjs, type Editor } from "grapesjs";
import "grapesjs/dist/css/grapes.min.css";
import { Menu } from "@base-ui/react/menu";
import { animated, useReducedMotion, useSpring } from "@react-spring/web";
import { useClipboard } from "@mantine/hooks";
// @ts-expect-error Chakra ships extensionless ESM re-exports in its .d.ts, which NodeNext cannot follow; the runtime import is fine.
import { useDisclosure } from "@chakra-ui/react/hooks";
import daisyCss from "daisyui/daisyui.css?url";
// Neither package exports its prebuilt browser script, so these resolve from the hoisted node_modules; both start themselves on load.
import unoRuntime from "../../../../../node_modules/@unocss/runtime/uno.global.js?url";
import swiperElement from "../../../../../node_modules/swiper/swiper-element-bundle.min.js?url";
import { api } from "../../api.js";
import { useUiText } from "../ui-language/ui-language.js";
import { DocumentConflictBar, documentStatusText, SendToDesignerForm } from "./DesignDocumentBars.js";
import { PAGE_BLOCKS, PANEL_ICONS, pageBuilderKey, pageDocument } from "./page-builder-page.js";
import { DesignDocumentSync, PAGE_REQUEST_NOTE, readLocalPage } from "./whiteboard-store.js";

// Space keeps the project and the standalone page, so the designer reads HTML.
const snapshot = (editor: Editor) => ({ ...editor.getProjectData(), html: pageDocument(editor.getHtml(), editor.getCss() ?? "") });

/**
 * The Design pane's page builder (GrapesJS, plan clipboard:uY7PO19Wt0Ke): build a landing page from daisyUI, UnoCSS, Swiper and
 * Phosphor blocks. The kits load only inside the builder's canvas frame, never into Space itself. Kept in Space (plan
 * clipboard:eomyn4R-tqpn stage 9) with this browser's copy as a backup; the designer reads it with space_design_document.
 */
export default function PageBuilderTab({ paneId, onSent }: { paneId: string; onSent(): void }) {
  const t = useUiText();
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  const sync = useMemo(() => new DesignDocumentSync(paneId, "page", rerender), [paneId]);
  const [sending, setSending] = useState(false);
  const canvasRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [kept, setKept] = useState(true);
  const clipboard = useClipboard({ timeout: 2000 });
  const confirmClear = useDisclosure();
  const reducedMotion = useReducedMotion();
  const confirmStyle = useSpring({ opacity: confirmClear.open ? 1 : 0, y: confirmClear.open ? 0 : -6, immediate: Boolean(reducedMotion) });

  useEffect(() => {
    if (!canvasRef.current) return;
    // Read before GrapesJS starts: the browser's copy goes up to Space if Space has none.
    const local = readLocalPage(paneId);
    let timer: number | undefined;
    const next = grapesjs.init({
      container: canvasRef.current,
      height: "100%",
      fromElement: false,
      telemetry: false, // GrapesJS would report each editor load to app.grapesjs.com.
      cssIcons: "", // GrapesJS would add Font Awesome from cdnjs to Space itself; PANEL_ICONS draws its panel buttons.
      // The browser's copy; it saves only once the page from Space (or this copy) is in the editor.
      storageManager: { type: "local", autoload: false, autosave: false, stepsBeforeSave: 1, options: { local: { key: pageBuilderKey(paneId) } } },
      blockManager: { blocks: PAGE_BLOCKS },
      canvas: { styles: [daisyCss], scripts: [unoRuntime, swiperElement] },
    });
    for (const [panel, icons] of Object.entries(PANEL_ICONS)) for (const [id, label] of Object.entries(icons)) next.Panels.getButton(panel, id)?.set({ className: "", label });
    // A full localStorage (base64 images) fails the save; say so instead of claiming the page is kept.
    next.on("storage:error:store", () => setKept(false));
    next.on("storage:store", () => setKept(true));
    let live = true;
    void sync.open(local).then((data) => {
      if (!live) return;
      if (data) next.loadProjectData(data);
      next.StorageManager.setAutosave(true);
      next.on("update", () => {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => sync.schedule(snapshot(next)), 600);
      });
      setEditor(next);
    });
    return () => { live = false; window.clearTimeout(timer); sync.dispose(); setEditor(null); next.destroy(); };
  }, [paneId, sync]);

  const page = () => (editor ? pageDocument(editor.getHtml(), editor.getCss() ?? "") : "");

  async function sendToDesigner(brief: string) {
    if (!editor) return;
    sync.schedule(snapshot(editor));
    await sync.flush();
    if (sync.status !== "saved") throw new Error(documentStatusText(t, sync, "page", kept));
    await api.createDesignRequest(paneId, { brief: `${brief}\n\n${PAGE_REQUEST_NOTE}` });
    setSending(false);
    onSent();
  }

  function reload() {
    const data = sync.reload();
    if (data && editor) editor.loadProjectData(data);
  }

  function exportHtml() {
    const url = URL.createObjectURL(new Blob([page()], { type: "text/html" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "page.html";
    link.click();
    URL.revokeObjectURL(url);
  }

  function clearPage() {
    editor?.setComponents("");
    editor?.setStyle("");
    confirmClear.onClose();
  }

  return (
    <div className="dz-pagebuilder" role="region" aria-label={t("Page builder")}>
      <div className="dz-whiteboard-bar">
        <span className="jc-muted" role="status">{clipboard.error ? t("This browser would not copy the page.") : clipboard.copied ? t("Page copied.") : documentStatusText(t, sync, "page", kept)}</span>
        <span className="dz-page-menu-host" ref={menuRef}>
          <button type="button" className="jc-button" disabled={!editor || sending} onClick={() => setSending(true)}>{t("Send to designer")}</button>{" "}
          <Menu.Root>
            <Menu.Trigger className="jc-button" disabled={!editor}>{t("Page")}</Menu.Trigger>
            <Menu.Portal container={menuRef}>
              <Menu.Positioner className="dz-page-menu-layer" sideOffset={4} align="end">
                <Menu.Popup className="dz-page-menu">
                  <Menu.Item className="dz-page-menu-item" onClick={exportHtml}>{t("Export HTML")}</Menu.Item>
                  <Menu.Item className="dz-page-menu-item" onClick={() => clipboard.copy(page())}>{t("Copy HTML")}</Menu.Item>
                  <Menu.Item className="dz-page-menu-item" onClick={confirmClear.onOpen}>{t("Clear page…")}</Menu.Item>
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        </span>
      </div>
      {sync.status === "conflict" ? <DocumentConflictBar kind="page" onReload={reload} onKeepMine={() => void sync.keepMine()} /> : null}
      {sending ? <SendToDesignerForm prompt={t("What should the designer make from this page?")} reserve={PAGE_REQUEST_NOTE.length + 2} onCancel={() => setSending(false)} onSend={sendToDesigner} /> : null}
      {confirmClear.open ? (
        <animated.div className="dz-whiteboard-bar" role="alert" style={confirmStyle}>
          <span>{t("Clear the whole page?")}</span>
          <span>
            <button type="button" className="jc-button" onClick={clearPage}>{t("Clear")}</button>{" "}
            <button type="button" className="jc-button" onClick={confirmClear.onClose}>{t("Keep")}</button>
          </span>
        </animated.div>
      ) : null}
      <div className="dz-whiteboard-canvas" ref={canvasRef} />
    </div>
  );
}
