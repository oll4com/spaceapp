/**
 * Plan clipboard:CHtRG1NBudx_ 3.4 (baseline: ~460 copilot lines a week, 310 MAIL_COPILOT NEEDS_USER): a copilot's routine cards reach Nous (the
 * Copilot Desk while it is on) as one summary line per copilot per inbox window, not a line per card. Urgent kinds keep their own line at once:
 * a card held for Nous (its question or review, 5 s) and an URGENT card (docs/agents/nous-lanes.md).
 */
import type { SpaceNotification } from "@space/contracts";

/** Technical bound: a window no turn took in a day (Nous off) is dropped; its cards stay open in Needs you, where they are read. */
const WINDOW_STALE_MS = 24 * 60 * 60_000;

export const copilotWindowed = (card: SpaceNotification): boolean => card.source.endsWith("_COPILOT") && card.severity !== "URGENT" && !card.payload?.heldForNous;

export function createCopilotWindows(now: () => number = Date.now) {
  const open = new Map<string, Map<string, { line: string; at: number }>>();
  /** The card joins its copilot's window; the returned line names every card of the window, and onDone empties the cards it named. */
  return (card: SpaceNotification, line: string): { key: string; line: string; onDone: () => Promise<void> } => {
    const id = `${card.ownerUserId}\u0000${card.source}`, cards = open.get(id) ?? new Map<string, { line: string; at: number }>();
    for (const [key, entry] of cards) if (now() - entry.at > WINDOW_STALE_MS) cards.delete(key);
    cards.set(card.id, { line, at: now() });
    open.set(id, cards);
    const named = [...cards.keys()];
    return {
      key: `copilot-window:${card.source}`,
      line: `${card.source}: ${cards.size} card${cards.size === 1 ? "" : "s"} in this window (one summary, not a line each): ${[...cards.values()].map((entry) => entry.line).join(" | ")}`,
      // shortcut: a card that arrives while the turn holding this line runs shows again in the next window's line; key the window by turn if that repeats work.
      onDone: async () => { for (const key of named) cards.delete(key); if (!cards.size && open.get(id) === cards) open.delete(id); }
    };
  };
}
