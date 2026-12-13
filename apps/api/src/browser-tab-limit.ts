import type { Pane, UserSettings } from "@space/contracts";
import type { BrowserHostPageList } from "@space/browser-host";
import { SpaceConflictError, type SpaceStore } from "@space/runtime";

/** The owner's browser limits as one line for agents and Nous, read at each call so a Settings change shows at once. */
export const browserLimitsLine = (settings: Pick<UserSettings, "browserPanesPerRoom" | "tabsPerBrowser">) =>
  `Browser limits (Settings → Workspace → Rooms, read now): ${settings.browserPanesPerRoom} Browser pane${settings.browserPanesPerRoom === 1 ? "" : "s"} per room, `
  + `${settings.tabsPerBrowser} tab${settings.tabsPerBrowser === 1 ? "" : "s"} per Browser pane. Copilot browsers (Job, Marketing, Freelance, YouTube panes) count in neither.`;

/** Settings → Workspace → Rooms → Tabs per browser (operator 13/12), checked before an agent or the operator opens a tab in a Browser pane. */
export async function assertBrowserTabRoom(
  deps: { store: Pick<SpaceStore, "getRoom" | "getUserSettings">; listPages?: (pane: Pane) => Promise<BrowserHostPageList> },
  pane: Pane
): Promise<void> {
  // Operator 13/12: a copilot's own browser (Job, Marketing, Freelance, YouTube) is never limited.
  if (pane.mode !== "BROWSER") return;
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
