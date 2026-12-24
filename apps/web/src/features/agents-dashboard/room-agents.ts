import { api } from "../../api.js";

type RoomAgents = ReturnType<typeof api.dashboardAgents>;
/** Half of the 5 s polls that share it, so two polls of one room make one request; the server keeps its answer as long. */
const REUSE_MS = 2_500;
const reads = new Map<string, { at: number; read: RoomAgents }>();

/** dashboardAgents for the polls (the Agents dashboard, the pane filters): one request serves them all. */
export function readRoomAgents(roomId: string): RoomAgents {
  const held = reads.get(roomId);
  if (held && Date.now() - held.at < REUSE_MS) return held.read;
  const entry = { at: Date.now(), read: api.dashboardAgents(roomId) };
  reads.set(roomId, entry);
  entry.read.catch(() => { if (reads.get(roomId) === entry) reads.delete(roomId); });
  return entry.read;
}

/** A manual refresh: the next read asks the server. */
export const forgetRoomAgents = () => reads.clear();
