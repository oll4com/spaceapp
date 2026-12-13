import type { Pane } from "@space/contracts";
import { operatorCloseHold, operatorPaneReason, operatorPromptReason } from "../queue-operator-grants.js";
import type { NousToolDeps } from "./tool-deps.js";

/** Why a close or its save leaves the pane to the operator (operatorCloseHold, nous_msg:d88f2456); state and since are read only for a pane they prompted. */
export async function operatorCloseReason(pane: Pane, owner: string, deps: Pick<NousToolDeps, "closeOperatorPanes" | "inspectPane" | "paneSince" | "paneIdleMs">): Promise<string | null> {
  if (!operatorPromptReason(pane.id) || !(await deps.closeOperatorPanes?.(owner).catch(() => false))) return operatorPaneReason(pane);
  const [seen, since, idleMs] = await Promise.all([deps.inspectPane(pane).catch(() => null), deps.paneSince?.(pane.roomId, pane.id).catch(() => null) ?? null, deps.paneIdleMs?.(owner).catch(() => undefined)]);
  return operatorCloseHold(pane, true, seen?.state === "RUNNING", since, Date.now(), idleMs);
}
