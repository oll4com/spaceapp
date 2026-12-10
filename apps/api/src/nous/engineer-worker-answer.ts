import type { Pane, Room } from "@space/contracts";
import { paneLabel } from "./digest.js";
import type { NousCopilotItem, NousToolOutcome } from "./tool-deps.js";
import { isClosedPane } from "./tool-guards.js";

/**
 * Step log 7/12 15:36-23:09Z (goal 401b115b): 8 space_copilot_answer calls to Engineer projects a worker had reported NEEDS_DECISION were refused
 * "not an open QUESTION"; Nous then briefed new or duplicate projects and the workers waited for hours. Such an answer goes to the project's open
 * worker pane through space_send_to_pane (all its guards apply). No open worker pane, or a hold for User-Protected Code: null, so the refusal stands.
 */
export async function engineerWorkerAnswer(item: NousCopilotItem, answer: string, target: (paneId: string) => Promise<{ room: Room; pane: Pane } | null>,
  send: (roomId: string, paneId: string, text: string) => Promise<NousToolOutcome>): Promise<NousToolOutcome | null> {
  if (item.copilot !== "ENGINEER" || !item.paneId || /User-Protected Code/.test(item.detail)) return null;
  const worker = await target(item.paneId);
  if (!worker || isClosedPane(worker.pane)) return null;
  const sent = await send(worker.room.id, worker.pane.id, `Nous answers your ${item.kind} on ${item.id}: ${answer}`);
  return sent.ok ? { ...sent, result: `[${item.id}] is ${item.kind}, not a question, so the answer went to its worker ${paneLabel(worker.pane)} as its next prompt. ${sent.result}` } : sent;
}
