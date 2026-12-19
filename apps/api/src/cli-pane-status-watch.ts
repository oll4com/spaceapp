import { eventSchema, type Event } from "@space/contracts";
import { makeSpaceId } from "@space/runtime";

/** The cadence each browser pane used to poll an active turn at; the server now reads at it and pushes changes (operator 18/12). */
export const CLI_PANE_STATUS_WATCH_MS = 900;

export interface CliPaneStatusReading {
  /** Equal fingerprints mean nothing the pane shows has changed. */
  fingerprint: string;
  /** A settled reading (turn finished, no turn running, session gone) ends the watch. */
  settled: boolean;
}

type PaneRef = { id: string; roomId: string };

/**
 * Turn activity and model settings status are computed on read, so the server watches an active turn itself and
 * publishes CLI_PANE_STATUS_CHANGED (ids only, never stored) when a reading differs from the last one for that key.
 */
export function createCliPaneStatusWatch(options: { publish: (event: Event) => void; intervalMs?: number }) {
  const intervalMs = options.intervalMs ?? CLI_PANE_STATUS_WATCH_MS;
  const last = new Map<string, string>();
  const watching = new Set<string>();

  function observe(key: string, pane: PaneRef, reading: CliPaneStatusReading): void {
    const previous = last.get(key);
    if (reading.settled) last.delete(key);
    else last.set(key, reading.fingerprint);
    if (previous === undefined || previous === reading.fingerprint) return;
    options.publish(eventSchema.parse({
      id: makeSpaceId("event"), roomId: pane.roomId, paneId: pane.id, turnId: null, workflowId: null, traceId: makeSpaceId("trace"),
      type: "CLI_PANE_STATUS_CHANGED", message: "CLI pane status changed", payload: { paneId: pane.id }, createdAt: new Date().toISOString()
    }));
  }

  /** Re-reads every intervalMs until a reading is settled or the read fails; one watch per key. */
  function watch(key: string, pane: PaneRef, read: () => Promise<CliPaneStatusReading>): void {
    if (watching.has(key)) return;
    watching.add(key);
    const tick = async () => {
      const reading = await read().catch(() => null);
      if (reading) observe(key, pane, reading);
      if (!reading || reading.settled) {
        watching.delete(key);
        if (!reading) last.delete(key);
        return;
      }
      setTimeout(() => void tick(), intervalMs).unref?.();
    };
    setTimeout(() => void tick(), intervalMs).unref?.();
  }

  return { observe, watch };
}

export type CliPaneStatusWatch = ReturnType<typeof createCliPaneStatusWatch>;
