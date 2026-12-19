import { needsYouBrowserPage, needsYouPlace, type BrowserPageSummary, type Pane, type SpaceNotification } from "@space/contracts";
import { SpaceNotFoundError, type SpaceStore } from "@space/runtime";
import { BROWSER_CONTROL_IDLE_RELEASE_MS, type BrowserControlActivity } from "./browser-control-activity.js";
import { safeBrowserObservationUrl } from "./browser-observation.js";
import type { NotificationService } from "./notifications/service.js";
import { allNotifications } from "./nous/pane-notices.js";

/** How often a pane browser is read while the operator acts in it (the address and title of its active tab, from the browser host). */
export const NEEDS_YOU_PAGE_WATCH_POLL_MS = 3_000;

type Page = { url: string | null; title: string | null };

/** A waiting card whose page is this pane browser: an agent's or Nous's needs-you card that names it, the browser's own handoff card, or a hands
 *  card raised on the browser itself (19/11 REVIEW, Braintrust LOGIN card 01fedf92 on Work/Bob: raise stamps no browserPage on a browser pane). */
export const boundToBrowser = (card: SpaceNotification, browserPaneId: string) => {
  const page = needsYouBrowserPage(card);
  if (page) return page.paneId === browserPaneId;
  return card.paneId === browserPaneId && (card.source === "BROWSER_HANDOFF" || needsYouPlace(card, "BROWSER") === "PANE");
};

/**
 * Operator 20/11 18:25 BKK (Braintrust 2FA): an agent raised a needs-you card and went idle; the operator typed the code in the page through
 * Live Teleport, the page moved on, and nothing woke the agent. Every operator input to a pane browser opens a watch on its active tab until
 * BROWSER_CONTROL_IDLE_RELEASE_MS after the last input (when his lease goes back to the agent); when the tab's address or title moves, every
 * waiting card bound to that browser goes to its CLI pane as a prompt and is noted (its status unchanged). Only the address (redacted) and
 * title are read, never what was typed. A CLI that is not at a free prompt is told at a later read.
 * 18/12 (stable 17/12 13:24Z: 24 refusals "its composer holds text" in 70 s, then the window closed and the prompt was lost): a prompt not yet
 * delivered keeps the watch past the idle window until it goes out, its card leaves the needs-you list, or the browser pane closes; warned once per card.
 * shortcut: a step that changes neither address nor title (some single-page apps) is not seen; upgrade to a masked DOM digest if one is missed.
 */
export function createNeedsYouPageWatch(deps: {
  store: Pick<SpaceStore, "getPane" | "getRoom">;
  pages(pane: Pane): Promise<{ pages: BrowserPageSummary[] }>;
  notifications: Pick<NotificationService, "list" | "addPayload">;
  agents?: Pick<BrowserControlActivity, "agentFor">;
  tell(cliPaneId: string, text: string): Promise<void>;
  log(error: unknown, paneId: string): void;
  now?: () => number;
  pollMs?: number;
}) {
  const now = deps.now ?? Date.now;
  type Watch = { input: number; before?: Page; told?: Set<string>; failing?: Set<string>; busy: boolean; timer?: ReturnType<typeof setInterval> };
  const watches = new Map<string, Watch>();

  /** One read of the browser; true once the watch is over. */
  async function read(paneId: string, watch: Omit<Watch, "busy" | "timer">): Promise<boolean> {
    if (now() - watch.input > BROWSER_CONTROL_IDLE_RELEASE_MS && !watch.failing?.size) return true;
    // A deleted pane or a browser session gone (reaper) ends the watch like a closed pane (dev 10/12 23:47Z and 13/12 05:14Z: warned every 3 s for 60 s).
    let pane: Pane;
    let pages: BrowserPageSummary[];
    try {
      pane = await deps.store.getPane(paneId);
      if (pane.isClosed) return true;
      pages = (await deps.pages(pane)).pages;
    } catch (error) { if (error instanceof SpaceNotFoundError) return true; throw error; }
    const active = pages.find((page) => page.isActive);
    const page = { url: active?.url ?? null, title: active?.title ?? null };
    if (!watch.before) { watch.before = page; return false; }
    if (!watch.failing?.size && page.url === watch.before.url && page.title === watch.before.title) return false;
    const owner = (await deps.store.getRoom(pane.roomId)).ownerUserId;
    if (!owner) return true;
    const cards = (await allNotifications(deps.notifications.list, owner, { status: "NEEDS_YOU" })).filter((card) => boundToBrowser(card, paneId));
    const shown = `${safeBrowserObservationUrl(page.url) ?? "a page with no address"}${page.title ? ` ("${page.title}")` : ""}`;
    const failing = new Set<string>();
    for (const card of cards) {
      const codePane = typeof card.payload?.codePane === "string" ? card.payload.codePane : null;
      const cliPaneId = (card.paneId && card.paneId !== paneId ? card.paneId : null) ?? codePane ?? deps.agents?.agentFor(paneId)?.paneId ?? null;
      try {
        // A card whose prompt went out but whose note failed is not told again at the next read (DEV3D-064).
        if (cliPaneId && !watch.told?.has(card.id)) await deps.tell(cliPaneId, `The operator acted in ${pane.paneName ?? pane.title} for your card "${card.title}"; the page now shows ${shown}. `
          + "Read it and continue.");
        (watch.told ??= new Set()).add(card.id);
        // Operator 7/12 (678b8059 closed after a 12 s take/return): acting in the page only notes it; the card waits until the step is done.
        await deps.notifications.addPayload(owner, card.id, { pageActed: { text: `The operator acted in the page: ${shown}`, at: new Date(now()).toISOString() } });
      } catch (error) {
        failing.add(card.id);
        if (!watch.failing?.has(card.id)) deps.log(error, paneId);
      }
    }
    watch.failing = failing;
    return failing.size === 0;
  }

  const stop = (paneId: string) => {
    clearInterval(watches.get(paneId)?.timer);
    watches.delete(paneId);
  };
  const tick = (paneId: string) => {
    const watch = watches.get(paneId);
    if (!watch || watch.busy) return;
    watch.busy = true;
    void read(paneId, watch).then((done) => { if (done) stop(paneId); }, (error: unknown) => { deps.log(error, paneId); })
      .finally(() => { watch.busy = false; });
  };

  return {
    /** Operator input to a pane browser (browserControlActivity.onUse). */
    use(paneId: string): void {
      const watch = watches.get(paneId);
      if (watch) { watch.input = now(); return; }
      const timer = setInterval(() => tick(paneId), deps.pollMs ?? NEEDS_YOU_PAGE_WATCH_POLL_MS);
      timer.unref?.();
      watches.set(paneId, { input: now(), busy: false, timer });
      // The page before this input, read at once.
      tick(paneId);
    },
    close(): void {
      for (const paneId of [...watches.keys()]) stop(paneId);
    }
  };
}
