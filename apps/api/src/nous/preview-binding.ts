import type { NousCard, NousMessage, Pane } from "@space/contracts";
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

type PreviewPanes = { pane(id: string): Promise<Pane | null>; roomPanes(roomId: string): Promise<Pane[]>; report(paneId: string): Promise<string | null> };

/**
 * A preview card whose browser closed since (nous_msg:eee1d730: the app opened a black «Pane … closed.» window) points at the room's live browser,
 * or says the pane closed with its last report (no paneId, so no preview or Take control). `meta.previewBound.at` (the close) lets a `since` poll resend it.
 */
export async function bindPreviewCards(messages: NousMessage[], panes: PreviewPanes): Promise<NousMessage[]> {
  const bound = new Map<string, Promise<{ card: Partial<NousCard>; at: string } | null>>();
  const bind = (paneId: string) => bound.get(paneId) ?? bound.set(paneId, (async () => {
    const pane = await panes.pane(paneId).catch(() => null);
    if (!pane?.isClosed) return null;
    const live = (await panes.roomPanes(pane.roomId).catch(() => [])).filter((other) => other.mode === "BROWSER" && !other.isClosed)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    if (live) return { card: { paneId: live.id }, at: pane.updatedAt };
    const report = await panes.report(paneId).catch(() => null);
    return { card: { paneId: undefined, preview: undefined, closed: true, ...(report ? { report } : {}) }, at: pane.updatedAt };
  })()).get(paneId)!;
  return Promise.all(messages.map(async (message) => {
    const cards = Array.isArray(message.meta.cards) ? message.meta.cards as NousCard[] : null;
    if (!cards?.some((card) => card.preview && card.paneId)) return message;
    let at = "";
    const next = await Promise.all(cards.map(async (card) => {
      const change = card.preview && card.paneId ? await bind(card.paneId) : null;
      if (!change) return card;
      at = change.at > at ? change.at : at;
      return JSON.parse(JSON.stringify({ ...card, ...change.card })) as NousCard; // drops the undefined fields
    }));
    return at ? { ...message, meta: { ...message.meta, cards: next, previewBound: { at } } } : message;
  }));
}

/** The messages route's binder over the store's panes and each pane's newest report. */
export const previewCardsOf = (store: { getPane(id: string): Pane | null | undefined | Promise<Pane | null | undefined>; listPanes(roomId: string): Pane[] | Promise<Pane[]> },
  reports: { list(owner: string, paneId: string, limit?: number): Promise<Array<{ summary: string }>> }) => (owner: string, messages: NousMessage[]) =>
  bindPreviewCards(messages, { pane: async (id) => (await store.getPane(id)) ?? null, roomPanes: async (roomId) => await store.listPanes(roomId),
    report: async (paneId) => (await reports.list(owner, paneId, 1))[0]?.summary ?? null });
