import { useEffect, useRef, useState } from "react";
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
import { PAGE_BLOCKS, pageBuilderKey, pageDocument } from "./page-builder-page.js";

/**
 * The Design pane's page builder (GrapesJS, plan clipboard:uY7PO19Wt0Ke): build a landing page from daisyUI, UnoCSS, Swiper and
 * Phosphor blocks. The kits load only inside the builder's canvas frame, never into Space itself. Kept per pane in this browser.
 */
export default function PageBuilderTab({ paneId }: { paneId: string }) {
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
    const next = grapesjs.init({
      container: canvasRef.current,
      height: "100%",
      fromElement: false,
      telemetry: false, // GrapesJS would report each editor load to app.grapesjs.com.
      cssIcons: "", // GrapesJS would add Font Awesome from cdnjs to Space itself; its panels use their own SVG icons.
      storageManager: { type: "local", autosave: true, stepsBeforeSave: 1, options: { local: { key: pageBuilderKey(paneId) } } },
      blockManager: { blocks: PAGE_BLOCKS },
      canvas: { styles: [daisyCss], scripts: [unoRuntime, swiperElement] },
    });
    // A full localStorage (base64 images) fails the save; say so instead of claiming the page is kept.
    next.on("storage:error:store", () => setKept(false));
    next.on("storage:store", () => setKept(true));
    setEditor(next);
    return () => { setEditor(null); next.destroy(); };
  }, [paneId]);

  const page = () => (editor ? pageDocument(editor.getHtml(), editor.getCss() ?? "") : "");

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
    <div className="dz-pagebuilder" role="region" aria-label="Page builder">
      <div className="dz-whiteboard-bar">
        <span className="jc-muted">{clipboard.error ? "This browser would not copy the page." : clipboard.copied ? "Page copied." : kept ? "Kept in this browser for this pane." : "This browser would not keep the page; export it before you leave."}</span>
        <div className="dz-page-menu-host" ref={menuRef}>
          <Menu.Root>
            <Menu.Trigger className="jc-button" disabled={!editor}>Page</Menu.Trigger>
            <Menu.Portal container={menuRef}>
              <Menu.Positioner className="dz-page-menu-layer" sideOffset={4} align="end">
                <Menu.Popup className="dz-page-menu">
                  <Menu.Item className="dz-page-menu-item" onClick={exportHtml}>Export HTML</Menu.Item>
                  <Menu.Item className="dz-page-menu-item" onClick={() => clipboard.copy(page())}>Copy HTML</Menu.Item>
                  <Menu.Item className="dz-page-menu-item" onClick={confirmClear.onOpen}>Clear page…</Menu.Item>
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        </div>
      </div>
      {confirmClear.open ? (
        <animated.div className="dz-whiteboard-bar" role="alert" style={confirmStyle}>
          <span>Clear the whole page?</span>
          <span>
            <button type="button" className="jc-button" onClick={clearPage}>Clear</button>{" "}
            <button type="button" className="jc-button" onClick={confirmClear.onClose}>Keep</button>
          </span>
        </animated.div>
      ) : null}
      <div className="dz-whiteboard-canvas" ref={canvasRef} />
    </div>
  );
}
