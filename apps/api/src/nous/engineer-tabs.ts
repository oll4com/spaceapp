import { ENGINEER_COPILOT_PANE_MODE, isEngineerTab, type ClipboardItem, type Pane, type Room } from "@space/contracts";
import { SpaceNotFoundError, type SpaceStore } from "@space/runtime";

/** The open CLI tabs of the Engineer Copilot in these rooms. Every ordinary pane list leaves them out, so on 23/12 Nous took three at work for closed and opened others for their work. */
export async function openEngineerTabs(store: Pick<SpaceStore, "listPanes">, rooms: Array<Pick<Room, "id">>): Promise<Pane[]> {
  return (await Promise.all(rooms.map(async (room) => {
    try {
      return await store.listPanes(room.id, false, true);
    } catch (error) {
      // A room deleted after the caller listed it has no tabs; any other error must not make open tabs look closed.
      if (error instanceof SpaceNotFoundError) return [];
      throw error;
    }
  }))).flat().filter(isEngineerTab);
}

const label = (tab: Pane) => tab.paneName ?? tab.title;
const projectOf = (tab: Pane) => tab.engineerCopilotMetadata?.projectId ?? "no project";
export const ENGINEER_TABS_RULE = "Their work has its pane: never open or brief another for it. Words for one: space_copilot_answer {copilot: \"ENGINEER\", question: its engproj: id}.";

/** The tabs as lines for a world or a room read; "" with none. */
export function renderEngineerTabs(tabs: Pane[], plans: ClipboardItem[] = [], report?: (paneId: string) => string | null): string {
  if (!tabs.length) return "";
  return ["### Engineer Copilot CLI tabs (open inside its pane; no room list shows them)", ENGINEER_TABS_RULE, ...tabs.map((tab) => {
    const plan = plans.find((item) => item.paneId === tab.id), said = report?.(tab.id);
    return `- ${label(tab)} · ${tab.id} · ${projectOf(tab)}${plan ? ` · plan "${plan.title ?? plan.id}" ${plan.progressPercentage}%` : ""}${said ? ` · ${said}` : ""}`;
  })].join("\n");
}

/** The lead pane for a room that was not found (23/12: Nous named "Engineer Copilot" as a room, then briefed a worker instead of the lead); "" with none. */
export function engineerLeadNote(rooms: Array<{ room: Room; panes: Pane[] }>): string {
  const lead = rooms.filter(({ room }) => room.kind !== "AGENT_PROOF").flatMap(({ room, panes }) => panes.filter((pane) => pane.mode === ENGINEER_COPILOT_PANE_MODE).map((pane) => ({ room, pane })))[0];
  return lead ? ` The Engineer Copilot is a pane, not a room: its lead, which takes the briefs, is ${label(lead.pane)} (${lead.pane.id}) in ${lead.room.name} (${lead.room.id}). Its CLI tabs: ${ENGINEER_TABS_RULE}` : "";
}

/** Why a pane tool cannot take a tab. */
export const engineerTabProblem = (tab: Pane) => `${label(tab)} (${tab.id}) is open: a CLI tab of the Engineer Copilot on ${projectOf(tab)}. ${ENGINEER_TABS_RULE}`;
