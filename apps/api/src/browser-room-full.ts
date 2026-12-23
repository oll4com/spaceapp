import { holdCodeOf } from "@space/contracts";
import { SpaceConflictError, type SpaceStore } from "@space/runtime";

/** The store's refusals for a full room: its pane cap, or its owner's Browser panes per room (roomBrowserPaneRefusal). */
export const isRoomFullRefusal = (error: unknown): error is SpaceConflictError =>
  error instanceof SpaceConflictError && ["ROOM_FULL", "BROWSER_PANES_FULL"].includes(holdCodeOf(error) ?? "");

/**
 * Operator goal 17/12 (Alex 16/16: agents and copilots got no browser): a browser a full room refused tells the agent what it can do and
 * Nous to free a slot, one inbox line per CLI pane. A browser pane stays in its agent's room: the bridge never drives another room's pane.
 */
export async function roomFullBrowserError(error: SpaceConflictError, deps: { store: Pick<SpaceStore, "getRoom">; notice?: (owner: string, key: string, line: string) => Promise<unknown> },
  claims: { roomId: string; paneId: string }) {
  const room = await Promise.resolve().then(() => deps.store.getRoom(claims.roomId)).catch(() => null);
  if (room?.ownerUserId && deps.notice) {
    await deps.notice(room.ownerUserId, `browser-room-full:${claims.paneId}`, `pane ${claims.paneId} in ${room.name} could not open a browser: ${error.message} `
      + `Free a slot there (close a Browser pane no agent drives with space_close_pane), then tell pane ${claims.paneId} to call space_browser_start again.`).catch(() => undefined);
  }
  return new SpaceConflictError(`${error.message} No browser pane was opened. Use an open Browser pane no other agent drives (space_browser_context lists them; `
    + "space_browser_start with its targetPaneId), or space_browser_start with slot to share a Subagent Browser tab. Nous was told to free a slot: try again after a pane closes.");
}
