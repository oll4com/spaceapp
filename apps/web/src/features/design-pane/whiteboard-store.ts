import { api } from "../../api.js";
import { pageBuilderKey } from "./page-builder-page.js";

/** The Design pane whiteboard's scene, kept per pane in this browser (plan clipboard:uY7PO19Wt0Ke) as the local copy of the one in Space. */
export const whiteboardKey = (paneId: string) => `space:design:whiteboard:${paneId}`;

export interface WhiteboardScene { elements: unknown[]; files: Record<string, unknown> }

export function readWhiteboard(paneId: string): WhiteboardScene | null {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(whiteboardKey(paneId)) ?? "null") as Partial<WhiteboardScene> | null;
    return parsed && Array.isArray(parsed.elements) ? { elements: parsed.elements, files: parsed.files && typeof parsed.files === "object" ? parsed.files : {} } : null;
  } catch { return null; }
}

/** False when the browser refused (storage off or full): the board still works, it is just not kept here. */
export function writeWhiteboard(paneId: string, scene: WhiteboardScene): boolean {
  try {
    window.localStorage.setItem(whiteboardKey(paneId), JSON.stringify(scene));
    return true;
  } catch { return false; }
}

/** Told to the designer with every page sent (agent text, so English). */
export const PAGE_REQUEST_NOTE = "The page is in this Design pane's Page builder: read it with space_design_document (kind page).";

/** GrapesJS's own copy of the page in this browser (its local storage writes the project JSON under the key). */
export function readLocalPage(paneId: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(pageBuilderKey(paneId)) ?? "null") as Record<string, unknown> | null;
    return parsed && typeof parsed === "object" && Array.isArray(parsed.pages) ? parsed : null;
  } catch { return null; }
}

// ---- the Whiteboard and Page builder kept in Space (plan clipboard:eomyn4R-tqpn, stage 9) -----------------------------------------

/** Same bound as DESIGN_DOCUMENT_MAX_BYTES in apps/api/src/design/routes.ts: checked here first so the operator reads why. */
export const DESIGN_DOCUMENT_MAX_BYTES = 20 * 1024 * 1024;
export type DesignDocumentKind = "whiteboard" | "page";
type DocumentData = Record<string, unknown>;
export type DocumentSyncStatus = "opening" | "saving" | "saved" | "conflict" | "too-large" | "error";
export interface DocumentSyncApi {
  get(paneId: string, kind: DesignDocumentKind): Promise<{ document: { data: DocumentData; updatedAt: string } | null }>;
  put(paneId: string, kind: DesignDocumentKind, data: DocumentData, baseUpdatedAt: string | null): Promise<{ document: { data: DocumentData; updatedAt: string }; conflict: boolean }>;
}
const liveApi: DocumentSyncApi = { get: (paneId, kind) => api.designDocument(paneId, kind), put: (paneId, kind, data, base) => api.saveDesignDocument(paneId, kind, data, base) };

/**
 * One tab's document in Space: read Space first, upload the browser's copy on the first open, then save edits (debounced) only over
 * the version this window read. Another window's newer save stops saving here until the operator picks Reload or Keep mine.
 * The caller keeps writing the browser's copy on every edit; nothing here ever removes it.
 */
export class DesignDocumentSync {
  status: DocumentSyncStatus = "opening";
  /** Why the last save failed (the API's message), for `error`. */
  error: string | null = null;
  /** The other window's version, while `conflict`. */
  remote: { data: DocumentData; updatedAt: string } | null = null;
  private base: string | null = null;
  private savedJson: string | null = null;
  private latest: DocumentData | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private chain: Promise<void> = Promise.resolve();

  constructor(private paneId: string, private kind: DesignDocumentKind, private onChange: () => void, private client: DocumentSyncApi = liveApi, private delayMs = 1500) {}

  private set(status: DocumentSyncStatus, error: string | null = null) { this.status = status; this.error = error; this.onChange(); }

  /** What the tab shows: Space's document, else the browser's copy (sent up to Space now), else nothing. */
  async open(local: DocumentData | null): Promise<DocumentData | null> {
    try {
      const { document } = await this.client.get(this.paneId, this.kind);
      if (document) {
        this.base = document.updatedAt;
        this.savedJson = JSON.stringify(document.data);
        this.set("saved");
        return document.data;
      }
    } catch (caught) {
      // Space is out of reach: the browser's copy opens; a later save meets any newer Space version as a conflict.
      this.set("error", caught instanceof Error ? caught.message : null);
      return local;
    }
    if (!local) { this.set("saved"); return null; }
    this.latest = local;
    await this.flush();
    return local;
  }

  /** An edit: saved after a pause in editing. */
  schedule(data: DocumentData) {
    this.latest = data;
    if (this.status === "conflict") return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; void this.flush(); }, this.delayMs);
  }

  /** Saves the latest edit now (Send to designer; leaving the tab). */
  flush(): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.chain = this.chain.then(() => this.saveLatest());
    return this.chain;
  }

  private async saveLatest() {
    if (!this.latest || this.status === "conflict") return;
    const json = JSON.stringify(this.latest);
    if (json === this.savedJson) return;
    if (new TextEncoder().encode(json).length > DESIGN_DOCUMENT_MAX_BYTES) { this.set("too-large"); return; }
    this.set("saving");
    try {
      const saved = await this.client.put(this.paneId, this.kind, this.latest, this.base);
      if (saved.conflict) { this.remote = saved.document; this.set("conflict"); return; }
      this.base = saved.document.updatedAt;
      this.savedJson = json;
      this.set("saved");
    } catch (caught) {
      this.set("error", caught instanceof Error ? caught.message : null);
    }
  }

  /** Reload: the other window's version replaces this one (the caller shows it and writes the browser's copy). */
  reload(): DocumentData | null {
    const remote = this.remote;
    if (!remote) return null;
    this.remote = null;
    this.base = remote.updatedAt;
    this.savedJson = JSON.stringify(remote.data);
    this.latest = null;
    this.set("saved");
    return remote.data;
  }

  /** Keep mine: this window's version is saved over the other one. */
  keepMine(): Promise<void> {
    if (this.remote) this.base = this.remote.updatedAt;
    this.remote = null;
    this.savedJson = null;
    this.set("saving");
    return this.flush();
  }

  dispose() { void this.flush(); }
}
