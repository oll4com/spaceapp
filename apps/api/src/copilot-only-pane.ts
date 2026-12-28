import type { Pane, Room } from "@space/contracts";
import { SpaceNotFoundError } from "@space/runtime";

/** The pane is the owner's only open one of its copilot: due work is owner-wide, so with two the header cannot know which one starts. */
export async function isOnlyOpenPane(store: { listRooms(owner: string): Promise<Room[]> | Room[]; listPanes(roomId: string): Promise<Pane[]> | Pane[] }, owner: string, pane: Pane): Promise<boolean> {
  const rooms = (await store.listRooms(owner)).filter((room) => room.ownerUserId === owner);
  const open = (await Promise.all(rooms.map(async (room) => {
    try { return await store.listPanes(room.id); }
    // A temporary room may be deleted between the two reads.
    catch (error) { if (error instanceof SpaceNotFoundError) return []; throw error; }
  }))).flat().filter((entry) => entry.mode === pane.mode);
  return open.length === 1 && open[0]!.id === pane.id;
}
