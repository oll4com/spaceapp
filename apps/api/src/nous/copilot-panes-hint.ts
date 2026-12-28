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
  if (!["space_copilot_state", "space_copilot_control", "space_copilot_brief"].includes(tool)) return "";
  const lines = (await openCopilotPanes(rooms, listPanes)).map(({ room, pane }) => `{room: "${room.name}", pane: "${paneLabel(pane)}"} (${pane.mode})`);
  return lines.length ? ` Copilot panes: ${lines.join(", ")}.` : "";
}

// 6-7/12 Engineer briefs sent priority "HIGH"; the schema takes 0 live regression .. 3 improvement.
const PRIORITY_WORDS: Record<string, number> = { CRITICAL: 0, URGENT: 0, P0: 0, HIGH: 1, P1: 1, NORMAL: 2, MEDIUM: 2, DEFAULT: 2, P2: 2, LOW: 3, P3: 3 };
function briefProject(raw: Record<string, unknown>): Record<string, unknown> {
  const project = raw.project as Record<string, unknown> | undefined;
  const priority = typeof project?.priority === "string" ? PRIORITY_WORDS[project.priority.trim().toUpperCase()] : undefined;
  return priority === undefined ? raw : { ...raw, project: { ...project, priority } };
}

/** 6-7/12: 4 reads named only the kind ({copilot: "JOB"}); with exactly one open copilot pane of that kind it is that pane. 6-7/12: 2 Engineer
 * briefs too (a `project` is only the Engineer Copilot's); a brief gets no other guess. */
export async function copilotKindPane(tool: string, input: Record<string, unknown>, rooms: Rooms, listPanes: ListPanes): Promise<Record<string, unknown>> {
  const raw = tool === "space_copilot_brief" ? briefProject(input) : input;
  const named = typeof raw.copilot === "string" ? raw.copilot : tool === "space_copilot_brief" && raw.project && typeof raw.project === "object" ? "ENGINEER" : null;
  if ((tool !== "space_copilot_state" && tool !== "space_copilot_brief") || named === null || raw.room !== undefined || raw.pane !== undefined) return raw;
  const kind = named.trim().toUpperCase().replace(/[\s-]+/g, "_").replace(/_?COPILOT$/, "");
  const hits = kind ? (await openCopilotPanes(rooms, listPanes)).filter(({ pane }) => pane.mode === kind || String(pane.mode).startsWith(`${kind}_`)) : [];
  if (hits.length !== 1) return raw;
  const { copilot: _kind, ...rest } = raw;
  return { ...rest, room: hits[0]!.room.id, pane: hits[0]!.pane.id };
}
