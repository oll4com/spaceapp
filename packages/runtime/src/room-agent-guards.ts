import { isDeepStrictEqual } from "node:util";
import type { RoomAgentMissionRecord } from "@space/contracts";

export const ROOM_AGENT_PANE_HIDDEN = "This pane holds the Room Agent's conversation. Open it from the Room Agent dock.";

export type RoomAgentMissionUpdateGuard = {
  expectedRunId: string;
  expectedStatus: RoomAgentMissionRecord["status"];
} | {
  expectedStatus: RoomAgentMissionRecord["status"];
  expectedUpdatedAt: string;
  expectedOwnerId: string | null;
  expectedExecutionState: Record<string, unknown>;
  rejectOnConflict: true;
};

export function roomAgentMissionGuardMatches(
  current: Pick<RoomAgentMissionRecord, "status" | "updatedAt" | "executionState">,
  guard: RoomAgentMissionUpdateGuard,
  currentRunId?: string
): boolean {
  if (current.status !== guard.expectedStatus) return false;
  if ("expectedRunId" in guard) return currentRunId === guard.expectedRunId;
  return current.updatedAt === guard.expectedUpdatedAt &&
    (current.executionState.ownerId ?? null) === guard.expectedOwnerId &&
    isDeepStrictEqual(current.executionState, guard.expectedExecutionState);
}
