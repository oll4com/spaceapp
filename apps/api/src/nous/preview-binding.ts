import type { Pane } from "@space/contracts";
import type { BrowserControlActivity } from "../browser-control-activity.js";
import { paneLabel } from "./digest.js";

/** A follow-up this soon after the app's live preview of a browser closed still means its page (nous_msg:1de46ceb C). */
export const PREVIEW_FOLLOWUP_MS = 10 * 60_000;

/** Of these panes, the browser the operator watches in the Nous app's live preview, or did within PREVIEW_FOLLOWUP_MS; the latest. */
export function watchedBrowser(panes: Pane[], agents: Pick<BrowserControlActivity, "teleportedAt"> | undefined, now = Date.now()): Pane | undefined {
  const at = (pane: Pane) => agents?.teleportedAt(pane.id) ?? Number.NEGATIVE_INFINITY;
  return panes.filter((pane) => pane.mode === "BROWSER" && !pane.isClosed && now - at(pane) <= PREVIEW_FOLLOWUP_MS).sort((a, b) => at(b) - at(a))[0];
}

/** Added to work sent to a CLI pane of that browser's room (ih1th2 4/12: a follow-up search reopened the site's home page instead of using the watched one). */
export const samePageNote = (browser: Pane) => `\n\n(Space: the operator is watching ${paneLabel(browser)}'s browser live in the Nous app. For web work, use space_browser with `
  + `targetPaneId ${browser.id} in the tab open there now: start from the page it shows and use the site's own search box, filters and sorting, so they see each step. `
  + "Do not reload the site's home page or open a new tab unless they ask for another site.)";
