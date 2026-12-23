import type { NousToolOutcome } from "./tool-deps.js";

type Target = { room: { id: string; name: string }; pane: { id: string } };

/** Daily Nous errors 22/12 (Finn open in Cleo and Bob closed in Bruno, by id in one send): no single room fits, so each room gets its own send; null when that would change nothing. */
export async function sendPerRoom(roomId: string, refs: string[], target: (ref: string) => Promise<Target | null>,
  send: (roomId: string, paneIds: string[]) => Promise<NousToolOutcome>): Promise<NousToolOutcome | null> {
  const rooms = new Map<string, { name: string; paneIds: string[] }>();
  for (const ref of refs) {
    const hit = await target(ref);
    if (!hit) return null;
    const group = rooms.get(hit.room.id) ?? { name: hit.room.name, paneIds: [] };
    group.paneIds.push(hit.pane.id);
    rooms.set(hit.room.id, group);
  }
  if (rooms.size === 1 && rooms.has(roomId)) return null;
  const sent: Array<{ name: string; outcome: NousToolOutcome }> = [];
  for (const [id, { name, paneIds }] of rooms) sent.push({ name, outcome: await send(id, paneIds) });
  const outcomes = sent.map(({ outcome }) => outcome);
  return { ...(outcomes.find(({ ok }) => ok) ?? outcomes.find(({ refused }) => !refused) ?? outcomes[0]!),
    display: outcomes.map(({ display }) => display).join("; "), result: sent.map(({ name, outcome }) => `${name}: ${outcome.result}`).join("\n") };
}
