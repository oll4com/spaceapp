import type { Pane, Room } from "@space/contracts";
import { isCopilotPaneMode } from "../room-pane-commands.js";
import { paneLabel } from "./digest.js";
import { isClosedPane } from "./tool-guards.js";

type Rooms = () => Promise<Room[]>;
type ListPanes = (roomId: string) => Promise<Pane[]>;

async function openCopilotPanes(rooms: Rooms, listPanes: ListPanes): Promise<Array<{ room: Room; pane: Pane }>> {
  return (await Promise.all((await rooms().catch(() => [] as Room[])).map(async (room) => (await listPanes(room.id).catch(() => [] as Pane[]))
    .filter((pane) => isCopilotPaneMode(pane.mode) && !isClosedPane(pane)).map((pane) => ({ room, pane }))))).flat();
}

/** 6-7/12: 4 GOAL turns called space_copilot_state bare after space_copilot_items (Mail/Marketing/Job items carry no pane): the refusal names the copilot panes. */
export async function copilotPanesHint(tool: string, rooms: Rooms, listPanes: ListPanes): Promise<string> {
  if (!/^space_copilot_(state|control|brief)$/.test(tool)) return "";
  const lines = (await openCopilotPanes(rooms, listPanes)).map(({ room, pane }) => `{room: "${room.name}", pane: "${paneLabel(pane)}"} (${pane.mode})`);
  return lines.length ? ` Copilot panes: ${lines.join(", ")}.` : "";
}

/** 6-7/12: 4 reads named only the kind ({copilot: "JOB"}); with exactly one open copilot pane of that kind it is that pane (reads only). */
export async function copilotKindPane(tool: string, raw: Record<string, unknown>, rooms: Rooms, listPanes: ListPanes): Promise<Record<string, unknown>> {
  if (tool !== "space_copilot_state" || typeof raw.copilot !== "string" || raw.room !== undefined || raw.pane !== undefined) return raw;
  const kind = raw.copilot.trim().toUpperCase().replace(/[\s-]+/g, "_").replace(/_?COPILOT$/, "");
  const hits = kind ? (await openCopilotPanes(rooms, listPanes)).filter(({ pane }) => pane.mode === kind || String(pane.mode).startsWith(`${kind}_`)) : [];
  if (hits.length !== 1) return raw;
  const { copilot: _kind, ...rest } = raw;
  return { ...rest, room: hits[0]!.room.id, pane: hits[0]!.pane.id };
}
