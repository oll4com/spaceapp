import type { Pane, Room } from "@space/contracts";
import type { RoomPaneObservation } from "../room-pane-control.js";
import { paneLabel } from "./digest.js";
import { freeZenPane } from "./free-zen-guard.js";
import type { Effect } from "../effects.js";
import { paneTextVerdict } from "./pane-text-effects.js";
import type { HeldModel, HeldPriorityArg } from "./held-dispatch.js";
import type { NousToolContext, NousToolDeps, NousToolOutcome } from "./tool-deps.js";

export function confirmedOpenCodeModel(seen: Partial<Pick<RoomPaneObservation, "sessionId" | "openCodeServerModel">> | null, model: HeldModel): boolean {
  const current = seen?.openCodeServerModel;
  return Boolean(seen?.sessionId && current?.modelId === model.modelId && (!model.reasoningEffort || current.reasoningEffort === model.reasoningEffort));
}

/** Keep Iris's rejected brief, not permission to send it. A batch, answer or critical action stays with its caller. */
export async function deferOpenCodeBrief(deps: NousToolDeps, ctx: NousToolContext, room: Room, panes: Pane[],
  args: { text: string; effects?: readonly Effect[]; work?: string; when?: string; priority?: HeldPriorityArg }): Promise<NousToolOutcome | null> {
  const pane = panes[0];
  if (!deps.held?.holdPaidBrief || ctx.answering || panes.length !== 1 || !pane || pane.isClosed || pane.mode !== "TERMINAL" || !freeZenPane(pane)
    || paneTextVerdict(args.text, args.effects, await deps.allowances(ctx.owner))) return null;
  const target = { roomId: room.id, roomName: room.name, paneId: pane.id, paneName: paneLabel(pane) };
  const priority = args.when === "calm" && (args.priority ?? "normal") === "normal" ? "normal" : "light";
  const model = await deps.held.holdPaidBrief(ctx.owner, target, args.text, priority, args.work);
  return model ? { ok: true, display: `Held for ${target.paneName}'s model`,
    result: `Nothing sent. The prompt waits for OpenCode to confirm ${model} on ${target.paneName}. Space will check the send again then; do not resend it.` } : null;
}

export async function heldSendReady(expected: NonNullable<NousToolContext["heldOpenCode"]>, pane: Pane, deps: Pick<NousToolDeps, "inspectPane">) {
  if (pane.id !== expected.paneId || pane.isClosed || pane.terminalRuntimeId !== "cli:opencode") return false;
  const seen = await deps.inspectPane(pane).catch(() => null);
  return seen?.sessionId === expected.sessionId && seen.state === "IDLE" && !seen.usageLimited && confirmedOpenCodeModel(seen, expected.model);
}
