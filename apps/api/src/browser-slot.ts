import type { Pane, UserSettings } from "@space/contracts";
import type { BrowserHostActorContext } from "@space/browser-host";
import { SpaceConflictError, SpaceFeatureDisabledError, type SpaceStore } from "@space/runtime";
import type { BrowserSessionManager, StartBrowserSessionInput } from "./browser-sessions.js";

/**
 * Tabs a Subagent Browser takes before the next slot opens another browser. 14/12 measurement, 6 agents × 20 actions: one browser
 * with 6 tabs used 0.6–0.8 GB and 1 core but ran 4× slower (tabs take turns: 13.4 s against 2.6–3.4 s); six browsers used
 * 1.9–2.0 GB and 3 cores. Three is the middle; tune it from the pane.cli.browser_slot and turnWaitMs rows (space-browser-usage-report).
 */
export const TABS_BEFORE_NEW_BROWSER = 3;
/** Browsers opened for slots carry this title, so they survive an API restart and a plain space_browser_start never takes one. */
export const SLOT_BROWSER_TITLE = "Subagent Browser";
export const isSlotBrowser = (pane: Pick<Pane, "mode" | "title">) => pane.mode === "BROWSER" && pane.title === SLOT_BROWSER_TITLE;

export type SlotChoice =
  | { placement: "tab"; paneId: string; reason: string }
  | { placement: "browser"; reason: string; fallbackPaneId: string | null }
  | { placement: "full"; reason: string };

export function chooseBrowserSlot(input: {
  browsers: Array<{ paneId: string; tabs: number }>;
  roomBrowsers: number;
  limits: Pick<UserSettings, "browserPanesPerRoom" | "tabsPerBrowser">;
  isolate: boolean;
}): SlotChoice {
  const { browserPanesPerRoom, tabsPerBrowser } = input.limits;
  const roomForBrowser = input.roomBrowsers < browserPanesPerRoom;
  const best = input.browsers.filter((browser) => browser.tabs < tabsPerBrowser).sort((a, b) => a.tabs - b.tabs)[0];
  if (input.isolate) {
    return roomForBrowser
      ? { placement: "browser", reason: "isolate: an own browser with its own cookies and sign-ins", fallbackPaneId: null }
      : { placement: "full", reason: `isolate asked, but the room already has ${input.roomBrowsers} of its ${browserPanesPerRoom} Browser panes: close one, or ask without isolate to share a browser's cookies.` };
  }
  if (best && best.tabs < TABS_BEFORE_NEW_BROWSER) {
    return { placement: "tab", paneId: best.paneId, reason: `a new tab beside ${best.tabs} in a Subagent Browser (shares its cookies, saves a browser's memory)` };
  }
  if (roomForBrowser) {
    return { placement: "browser", fallbackPaneId: best?.paneId ?? null,
      reason: best ? `every Subagent Browser holds ${TABS_BEFORE_NEW_BROWSER}+ tabs: a new browser keeps the tabs from waiting on each other` : "no Subagent Browser with room for a tab: a new browser" };
  }
  if (best) return { placement: "tab", paneId: best.paneId, reason: `the room has its ${browserPanesPerRoom} Browser panes: a new tab beside ${best.tabs}` };
  return { placement: "full", reason: `every Subagent Browser has its ${tabsPerBrowser} tabs and the room its ${browserPanesPerRoom} Browser panes: close a tab you are done with (space_browser_tab_close) and ask again.` };
}

type PageList = Awaited<ReturnType<NonNullable<BrowserSessionManager["listPages"]>>>;
export type SlotDeps = {
  store: Pick<SpaceStore, "listPanes" | "getRoom" | "getUserSettings" | "createPane" | "getActivePaneBrowserSession">;
  manager: Pick<BrowserSessionManager, "startOrRestore" | "listPages" | "createPage">;
  /** The CLI pane that last drove a browser pane (browser-control-activity). */
  driverOf(paneId: string): string | null;
  /** Holder of a Vault sign-in flow on a browser pane, if any. */
  flowHolder(paneId: string): string | null;
};

// One slot at a time per room: subagents starting together each see the tabs and browsers the previous slot added.
const roomTails = new Map<string, Promise<void>>();

export async function startBrowserSlot(deps: SlotDeps, input: {
  roomId: string; cliPaneId: string; actor: BrowserHostActorContext; isolate: boolean; targetUrl?: string | null;
  viewport?: StartBrowserSessionInput["viewport"]; streamMode?: StartBrowserSessionInput["streamMode"]; traceId: string;
}) {
  const before = roomTails.get(input.roomId) ?? Promise.resolve();
  let done!: () => void;
  const tail = new Promise<void>((resolve) => { done = resolve; });
  roomTails.set(input.roomId, before.then(() => tail));
  await before;
  try {
    return await placeSlot(deps, input);
  } finally {
    done();
    if (roomTails.get(input.roomId) === tail) roomTails.delete(input.roomId);
  }
}

async function placeSlot(deps: SlotDeps, input: Parameters<typeof startBrowserSlot>[1]) {
  const { manager, store } = deps;
  if (!manager.listPages || !manager.createPage) throw new SpaceFeatureDisabledError("BROWSER_PAGES_UNAVAILABLE", "Browser page management is unavailable on this runtime.");
  const startedAt = Date.now();
  const panes = await store.listPanes(input.roomId, false);
  const open = new Set(panes.filter((pane) => !pane.isClosed).map((pane) => pane.id));
  const roomBrowsers = panes.filter((pane) => pane.mode === "BROWSER" && !pane.isClosed).length;
  const owner = (await store.getRoom(input.roomId)).ownerUserId;
  const limits = owner ? await store.getUserSettings(owner) : { browserPanesPerRoom: Infinity, tabsPerBrowser: Infinity };
  // Candidates: this CLI pane's Subagent Browsers (or ones whose driver closed), not held by the operator or by another holder's Vault flow.
  const candidates: Array<{ pane: Pane; tabs: number; pages: PageList }> = [];
  for (const pane of panes) {
    if (pane.isClosed || !isSlotBrowser(pane)) continue;
    const driver = deps.driverOf(pane.id);
    if (driver && driver !== input.cliPaneId && open.has(driver)) continue;
    const holder = deps.flowHolder(pane.id);
    if (holder && holder !== input.actor.holderId) continue;
    if ((await store.getActivePaneBrowserSession(pane.id))?.controlState === "OPERATOR") continue;
    const pages = await manager.listPages(pane).catch(() => null);
    if (pages) candidates.push({ pane, tabs: pages.pages.length, pages });
  }
  let choice = chooseBrowserSlot({ browsers: candidates.map((c) => ({ paneId: c.pane.id, tabs: c.tabs })), roomBrowsers, limits, isolate: input.isolate });
  if (choice.placement === "full") throw new SpaceConflictError(choice.reason);
  let browserPane: Pane | null = null;
  if (choice.placement === "browser") {
    const fallback = choice.fallbackPaneId;
    browserPane = await Promise.resolve().then(() => store.createPane({ roomId: input.roomId, title: SLOT_BROWSER_TITLE, mode: "BROWSER" }, input.traceId)).catch((error: unknown) => {
      // The room's total pane cap can refuse a browser the Browser-pane count allowed: share a browser instead.
      if (!(error instanceof SpaceConflictError) || !fallback) throw error;
      choice = { placement: "tab", paneId: fallback, reason: `a new browser was refused (${error.message.slice(0, 160)}): a new tab instead` };
      return null;
    });
  }
  const chosen = browserPane ?? candidates.find((c) => c.pane.id === (choice as { paneId: string }).paneId)!.pane;
  const tabsBefore = candidates.find((c) => c.pane.id === chosen.id)?.tabs ?? 0;
  const response = await manager.startOrRestore({ pane: chosen, viewport: input.viewport, targetUrl: browserPane ? input.targetUrl ?? null : null,
    streamMode: input.streamMode, ownerAgentId: input.actor.holderId, traceId: input.traceId }, input.actor);
  let pageId: string | null;
  if (browserPane) {
    const pages = await manager.listPages(chosen);
    pageId = pages.activePageId ?? pages.pages[0]?.pageId ?? null;
  } else {
    const known = new Set(candidates.find((c) => c.pane.id === chosen.id)!.pages.pages.map((page) => page.pageId));
    // Not activated: the other subagents' active tabs stay where they are; this tab is reached by its pageId.
    const pages = await manager.createPage(chosen, input.targetUrl ?? undefined, false, input.traceId, input.actor);
    pageId = pages.pages.find((page) => !known.has(page.pageId))?.pageId ?? null;
  }
  if (!pageId) throw new SpaceConflictError(`The tab in Browser pane ${chosen.id} could not be found after it opened; list them with space_browser_tabs.`);
  return { session: response.session, paneId: chosen.id, pageId, placement: choice.placement as "tab" | "browser", reason: choice.reason,
    tabsBefore, roomBrowsers, limits: { browserPanesPerRoom: limits.browserPanesPerRoom, tabsPerBrowser: limits.tabsPerBrowser }, ms: Date.now() - startedAt };
}
