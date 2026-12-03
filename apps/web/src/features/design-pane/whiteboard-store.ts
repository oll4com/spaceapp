/** The Design pane whiteboard's scene, kept per pane in this browser (plan clipboard:uY7PO19Wt0Ke). */
export const whiteboardKey = (paneId: string) => `space:design:whiteboard:${paneId}`;

export interface WhiteboardScene { elements: unknown[]; files: Record<string, unknown> }

export function readWhiteboard(paneId: string): WhiteboardScene | null {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(whiteboardKey(paneId)) ?? "null") as Partial<WhiteboardScene> | null;
    return parsed && Array.isArray(parsed.elements) ? { elements: parsed.elements, files: parsed.files && typeof parsed.files === "object" ? parsed.files : {} } : null;
  } catch { return null; }
}

/** False when the browser refused (storage off or full): the board still works, it is just not kept. */
export function writeWhiteboard(paneId: string, scene: WhiteboardScene): boolean {
  try {
    window.localStorage.setItem(whiteboardKey(paneId), JSON.stringify(scene));
    return true;
  } catch { return false; }
}
