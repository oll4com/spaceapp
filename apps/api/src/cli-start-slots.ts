import { setTimeout as delay } from "node:timers/promises";
import { CLI_PANE_TYPES, type Pane } from "@space/contracts";
import { SpaceFeatureDisabledError, type SpaceStore } from "@space/runtime";

const CLI_RUNTIME_IDS = CLI_PANE_TYPES.map((type) => type.id);
/** Technical: under the 10 s after which the terminal pane gives up on its POST; it retries a 503 by itself. */
const WAIT_MS = 8_000;

/**
 * Settings → Workspace → Rooms → CLI panes at once (operator 23/12, clipboard:h1Gkm3AUkEMV step 9): POST cli/session of a pane with no CLI waits here
 * for a free slot. 0 = No limit.
 */
export function createCliStartSlots(
  store: Pick<SpaceStore, "getRoom" | "getUserSettings" | "getActivePaneCliSession" | "listActivePaneCliSessionsForRuntimes">,
  waitMs = WAIT_MS
) {
  const held = new Map<string, { owner: string; starting: boolean }>();

  async function runningPanes(owner: string): Promise<string[]> {
    // The POST leaves its session IDLE until the terminal attaches, so the slot stays held until then.
    for (const [paneId, slot] of held) {
      if (!slot.starting && (await store.getActivePaneCliSession(paneId))?.status !== "IDLE" && held.get(paneId) === slot) held.delete(paneId);
    }
    const sessions = await store.listActivePaneCliSessionsForRuntimes(CLI_RUNTIME_IDS);
    const owners = new Map(await Promise.all([...new Set(sessions.map((session) => session.roomId))]
      .map(async (roomId) => [roomId, (await store.getRoom(roomId)).ownerUserId] as const)));
    return sessions.filter((session) => owners.get(session.roomId) === owner).map((session) => session.paneId);
  }

  return {
    // shortcut: a free slot goes to whichever pane asks next, not first in line; keep an order if panes are seen starving.
    async take(pane: Pick<Pane, "id" | "roomId">): Promise<void> {
      const owner = (await store.getRoom(pane.roomId)).ownerUserId;
      if (!owner) return;
      const deadline = Date.now() + waitMs;
      for (;;) {
        const limit = (await store.getUserSettings(owner)).cliPanesAtOnce;
        if (limit === 0) return;
        const own = await store.getActivePaneCliSession(pane.id);
        if (own && own.status !== "EXITED" && own.status !== "ERROR") return;
        const running = await runningPanes(owner);
        // No await from reading `held` to the set: two panes never take the same slot.
        const busy = new Set([...running, ...[...held].filter(([, slot]) => slot.owner === owner).map(([paneId]) => paneId)]);
        if (busy.size < limit) {
          held.set(pane.id, { owner, starting: true });
          return;
        }
        if (Date.now() >= deadline) {
          throw new SpaceFeatureDisabledError("CLI_PANES_AT_ONCE",
            `CLI panes running: ${busy.size}, your limit: ${limit} (Settings → Workspace → Rooms → CLI panes at once). Stop one or raise the limit; a new pane keeps trying by itself.`,
            { running: busy.size, limit });
        }
        await delay(Math.min(1_000, waitMs));
      }
    },
    /** The start ended: a failed one frees its slot, a good one keeps it until its CLI runs. */
    settle(paneId: string): void {
      const slot = held.get(paneId);
      if (slot) slot.starting = false;
    }
  };
}
