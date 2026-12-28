import { PANE_TYPES, panesTowardCap, type NousSettings, type Room } from "@space/contracts";
import type { SpaceStore } from "@space/runtime";

/** Operator 13/12: "Copilots only" rooms (room setting) and where Nous opens new panes (Nous setting `panePlacement`). */
export type PanePlacement = NonNullable<NousSettings["panePlacement"]>;
type PlacedRoom = Pick<Room, "id" | "name" | "paneCap" | "kind" | "copilotsOnly" | "nousExcluded">;
export interface RoomFill<R extends PlacedRoom = PlacedRoom> { room: R; open: number }

/** The copilot pane types (Mail, Security, Engineer … Copilot): the only panes Nous opens in a "Copilots only" room. */
export const COPILOT_PANE_TYPE_IDS: ReadonlySet<string> = new Set(PANE_TYPES.filter((type) => type.label.endsWith(" Copilot")).map((type) => type.typeId));

/** The refusal for opening non-copilot pane types in a "Copilots only" room, or null. */
export function copilotsOnlyRefusal(room: Pick<Room, "name" | "copilotsOnly">, types: string[]): string | null {
  const others = [...new Set(types.filter((type) => !COPILOT_PANE_TYPE_IDS.has(type)))];
  return room.copilotsOnly && others.length ? `${room.name} is kept for copilots only (the operator's room setting): no ${others.join(", ")} pane opens there. `
    + "Open it in another room (the Rooms and panes section names the next one); nothing was opened." : null;
}

/** The rooms with a free slot that take these pane types ("Copilots only" ones just for copilots), in the placement rule's order: fill fullest first, spread (unset) emptiest first. */
export function freeRooms<R extends PlacedRoom>(placement: PanePlacement | undefined, rooms: Array<RoomFill<R>>, types: string[] = []): Array<RoomFill<R>> {
  // Operator 19/12: a "Keep Nous out" room never takes a pane Space places by itself (live: Engineer workers filled one).
  const free = rooms.filter((entry) => (types.length ? !copilotsOnlyRefusal(entry.room, types) : !entry.room.copilotsOnly) && !entry.room.nousExcluded && entry.room.kind !== "AGENT_PROOF" && entry.open < entry.room.paneCap);
  return free.sort((left, right) => placement === "fill" ? right.open - left.open : left.open - right.open);
}

/** The room the next Nous pane goes to; null when every room is full. */
export function placeRoom<R extends PlacedRoom>(placement: PanePlacement | undefined, rooms: Array<RoomFill<R>>): RoomFill<R> | null {
  return freeRooms(placement, rooms)[0] ?? null;
}

/** What to do when no room has a free slot. */
export const noFreeRoomStep = (placement: PanePlacement | undefined) => placement === "fill" ? "create a new room (space_create_room)" : "close a finished pane first";

/**
 * The room a non-copilot pane Space opens by itself (Design, Video, Dot, a task's CLI) goes to: the asked room, or, when that one is
 * "Copilots only", the emptiest other room with a free slot; null when none has one.
 */
export async function autoPaneRoom(store: Pick<SpaceStore, "getRoom" | "listRooms" | "listPanes">, owner: string, roomId: string): Promise<string | null> {
  if (!(await Promise.resolve(store.getRoom(roomId))).copilotsOnly) return roomId;
  const rooms = (await Promise.resolve(store.listRooms(owner))).filter((room) => room.kind === "WORKSPACE" && !room.archivedAt);
  // shortcut: spread placement, not the owner's Nous panePlacement setting; read it here if fill is wanted for these panes too.
  return placeRoom(undefined, await Promise.all(rooms.map(async (room) => ({ room, open: panesTowardCap(await Promise.resolve(store.listPanes(room.id, false))) }))))?.room.id ?? null;
}

/** One line for Nous's world: the operator's placement rule and the room it names now. */
export function placementLine(placement: PanePlacement | undefined, rooms: RoomFill[]): string {
  const next = placeRoom(placement, rooms);
  const rule = placement === "fill"
    ? "fill each room first: open new panes in the fullest room that still has a free slot; when every room is full, create a new room (space_create_room) and open them there (a room the work's project needs still comes first)"
    : "spread new panes over the open rooms: open each in the room with the fewest open panes (a room the work's project needs still comes first)";
  return `Pane placement (operator setting): ${rule}. Rooms marked "copilots only" take copilot panes only. `
    + `Next pane: ${next ? `${next.room.name} (${next.open} of ${next.room.paneCap} open)` : `every room is full, ${noFreeRoomStep(placement)}`}.`;
}

/** The room a pane Space opens by itself goes to; with fill and every room full, a new room (`create` goes through Nous's tool, so the room limit holds). */
export async function nextPaneRoom<R extends PlacedRoom>(placement: PanePlacement | undefined, rooms: Array<RoomFill<R>>, create: (name: string) => Promise<R | null>): Promise<R | null> {
  const next = placeRoom(placement, rooms)?.room;
  return next ?? (placement === "fill" ? create(`Nous ${new Date().toISOString().slice(0, 16).replace("T", " ")}`) : null);
}
