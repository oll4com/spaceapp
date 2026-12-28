import type { FastifyInstance } from "fastify";
import type { Event, Pane } from "@space/contracts";
import type { SpaceEventBus, SpaceStore } from "@space/runtime";

/** The request's own start goes first; events of one moment share a pass. */
const SOON_MS = 5_000;
/** Past the services' one-minute kickoff gap: a CLI that was starting, or was asked moments ago, gets the work now. */
const AGAIN_MS = 65_000;

/**
 * Hands waiting work to a pane's CLI because something happened, never on a clock (operator 23/12, docs/agents/triggers-not-timers.md): at
 * API start, on the copilot's own event, and when a pane of `mode` opens, changes, closes or changes activity (the room monitor's PANE_ACTIVITY).
 */
export function startPaneWorkTrigger(app: FastifyInstance, deps: {
  eventBus: SpaceEventBus; store: Pick<SpaceStore, "listPanes">; mode: Pane["mode"]; updated: Event["type"]; run(): Promise<unknown>; warn(error: unknown): void;
}): void {
  let soon: NodeJS.Timeout | null = null;
  let again: NodeJS.Timeout | null = null;
  let closed = false;
  const pass = () => void deps.run().catch(deps.warn);
  const trigger = () => {
    if (closed) return;
    soon ??= setTimeout(() => { soon = null; pass(); }, SOON_MS).unref();
    if (again) clearTimeout(again);
    again = setTimeout(pass, AGAIN_MS).unref();
  };
  const stop = deps.eventBus.subscribe((event) => {
    if (event.type === deps.updated || event.type === "PANE_CLOSED" || event.type === "ROOM_DELETED") return trigger();
    if (!event.roomId || (event.type !== "PANE_CREATED" && event.type !== "PANE_UPDATED" && !(event.type === "ROOM_AGENT_UPDATED" && event.payload.kind === "PANE_ACTIVITY"))) return;
    void Promise.resolve(deps.store.listPanes(event.roomId)).then((panes) => { if (panes.some((pane) => pane.mode === deps.mode)) trigger(); }, deps.warn);
  });
  app.addHook("onClose", async () => { closed = true; stop(); if (soon) clearTimeout(soon); if (again) clearTimeout(again); });
  trigger();
}

/** Runs a copilot's scheduler for a brief just added; its timer keeps only what has a time of its own (due posts, the mailbox). */
export function startOnNewBrief(app: FastifyInstance, deps: { eventBus: SpaceEventBus; updated: Event["type"]; run(): Promise<unknown>; warn(error: unknown): void }): void {
  let soon: NodeJS.Timeout | null = null;
  const stop = deps.eventBus.subscribe((event) => {
    if (event.type === deps.updated && event.payload.type === "BRIEF") soon ??= setTimeout(() => { soon = null; void deps.run().catch(deps.warn); }, SOON_MS).unref();
  });
  app.addHook("onClose", async () => { stop(); if (soon) clearTimeout(soon); });
}
