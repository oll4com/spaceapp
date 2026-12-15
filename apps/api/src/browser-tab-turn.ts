import type { FastifyReply, FastifyRequest } from "fastify";
import type { Pane } from "@space/contracts";
import type { BrowserHostActorContext } from "@space/browser-host";
import { SpaceFeatureDisabledError, SpaceNotFoundError } from "@space/runtime";

/**
 * Operator 14/12: the subagents of one CLI pane share its browser token, so several of them drive their own tabs of one Browser pane.
 * Actions run on the active tab: a call naming its pageId takes the pane's turn, activates that tab, acts, then releases.
 */
// One queue per pane for every caller (browser bridge and Vault fills alike), so a fill and an action never interleave on a pane.
const tails = new Map<string, Promise<void>>();

type TabBrowser = {
  listPages?(pane: Pane): Promise<{ activePageId: string | null; pages: Array<{ pageId: string }> }>;
  activatePage?(pane: Pane, pageId: string, traceId: string, context?: BrowserHostActorContext): Promise<unknown>;
};

export function browserTabTurns(manager: TabBrowser) {
  return async function takeTab(pane: Pane, pageId: string | undefined, actor: BrowserHostActorContext, traceId: string): Promise<() => void> {
    if (!pageId) return () => undefined;
    let release!: () => void;
    const mine = new Promise<void>((resolve) => { release = resolve; });
    const before = tails.get(pane.id) ?? Promise.resolve();
    const tail = before.then(() => mine);
    tails.set(pane.id, tail);
    const done = () => { release(); if (tails.get(pane.id) === tail) tails.delete(pane.id); };
    await before;
    try {
      if (!manager.listPages || !manager.activatePage) throw new SpaceFeatureDisabledError("BROWSER_PAGES_UNAVAILABLE", "Browser page management is unavailable on this runtime.");
      const pages = await manager.listPages(pane);
      if (!pages.pages.some((page) => page.pageId === pageId)) throw new SpaceNotFoundError(`Browser page ${pageId} was not found in pane ${pane.id}; list them with space_browser_tabs.`);
      if (pages.activePageId !== pageId) await manager.activatePage(pane, pageId, traceId, actor);
    } catch (error) {
      done();
      throw error;
    }
    return done;
  };
}

/** A route handler's tab turn ends when its answer is sent, whichever of its many returns or throws it takes. */
export function tabTurnRelease() {
  const held = new WeakMap<FastifyRequest, () => void>();
  return {
    hold: (request: FastifyRequest, release: () => void) => { held.set(request, release); },
    releasing: <R>(handler: (request: FastifyRequest, reply: FastifyReply) => Promise<R>) => async (request: FastifyRequest, reply: FastifyReply) => {
      try { return await handler(request, reply); } finally {
        // The turn lasts until the answer is out, so the Vault fence's last check (onSend) still sees this request's tab in front.
        const release = held.get(request);
        if (release && reply.raw.writableEnded) release();
        else if (release) { reply.raw.once("finish", release); reply.raw.once("close", release); }
      }
    }
  };
}
