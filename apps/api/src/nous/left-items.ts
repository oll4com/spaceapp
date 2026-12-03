import type { NousRepository } from "@space/db";

/**
 * The items a turn left after NOUS_ITEM_HOLDS reminders (service.ts holdItems), kept across API restarts. Step log 3/12: 7 restarts each
 * brought back every left item (3 due programs, up to 39 items a turn) for 2-3 more held turns: 23 turns, $4.86, no act.
 * Internal: the world leaves this note out (wiring.ts).
 */
export const LEFT_ITEMS_NOTE = "turn-items:left";
/** Technical bound: an item stays left 24 h, then it is raised once more (its holds), so an item no one moves comes back daily. */
export const LEFT_ITEMS_TTL_MS = 24 * 3_600_000;
export type LeftItems = Map<string, { shape: string; at: number }>;
type Notes = Pick<NousRepository, "listNotes" | "setNote" | "getNote">;

export const isLeft = (left: LeftItems, key: string, shape: string, now: number) => {
  const entry = left.get(key);
  return Boolean(entry && entry.shape === shape && now - entry.at < LEFT_ITEMS_TTL_MS);
};

export async function loadLeftItems(notes: Notes, owner: string, now: number): Promise<LeftItems> {
  const note = notes.getNote ? await notes.getNote(owner, LEFT_ITEMS_NOTE) : (await notes.listNotes(owner)).find((entry) => entry.key === LEFT_ITEMS_NOTE);
  let stored: unknown;
  try { stored = JSON.parse(note?.text ?? "{}"); } catch { stored = {}; }
  const left: LeftItems = new Map();
  for (const [key, value] of Object.entries(stored && typeof stored === "object" ? stored : {})) {
    const [shape, at] = Array.isArray(value) ? value : [];
    if (typeof shape === "string" && typeof at === "number" && now - at < LEFT_ITEMS_TTL_MS) left.set(key, { shape, at });
  }
  return left;
}

export async function saveLeftItems(notes: Pick<Notes, "setNote">, owner: string, left: LeftItems, now: number): Promise<void> {
  const live = [...left].filter(([, entry]) => now - entry.at < LEFT_ITEMS_TTL_MS);
  await notes.setNote(owner, LEFT_ITEMS_NOTE, live.length ? JSON.stringify(Object.fromEntries(live.map(([key, entry]) => [key, [entry.shape, entry.at]]))) : null);
}
