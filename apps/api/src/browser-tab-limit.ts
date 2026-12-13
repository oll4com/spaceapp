import type { Pane } from "@space/contracts";
import type { BrowserHostPageList } from "@space/browser-host";
import { SpaceConflictError, type SpaceStore } from "@space/runtime";

/** Settings → Workspace → Rooms → Tabs per browser (operator 13/12), checked before an agent or the operator opens a tab. */
export async function assertBrowserTabRoom(
  deps: { store: Pick<SpaceStore, "getRoom" | "getUserSettings">; listPages?: (pane: Pane) => Promise<BrowserHostPageList> },
  pane: Pane
): Promise<void> {
  const owner = (await deps.store.getRoom(pane.roomId)).ownerUserId;
  // A browser that is not running has no tabs to count; its start opens the first.
  const open = owner && deps.listPages ? await deps.listPages(pane).then((list) => list.pages.length, () => null) : null;
  if (open === null || !owner) return;
  const limit = (await deps.store.getUserSettings(owner)).tabsPerBrowser;
  if (open >= limit) {
    throw new SpaceConflictError(`Browser pane ${pane.id} already has ${open} of its ${limit} tabs (Settings → Workspace → Rooms → Tabs per browser). `
      + "Close a tab you are done with (space_browser_tab_close) or reuse one (space_browser_tab_activate), then open the new one.");
  }
}
