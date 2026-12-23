import type { Pane } from "@space/contracts";
import { makeSpaceId, type SpaceStore } from "@space/runtime";
import type { RoomAgentTools } from "../room-agent-tools.js";
import { confirmedOpenCodeModel } from "./held-opencode.js";
import { PAID_OPEN_MODEL } from "./free-zen-guard.js";
import type { HeldDelivery } from "./held-dispatch.js";
import { modelUnavailable } from "../model-unavailable.js";
import { cliModelUnavailable } from "../cli-adapters/activity.js";
import { paneLabel } from "./digest.js";
import { openCodeNoAccountsScreen } from "../cli-adapters/opencode/no-accounts-screen.js";
import { failedGatewayModel, gatewayBlockSummary, gatewayModelRecovered, openCodeRouteServes, reportedGatewayModel, routeClosedText } from "./gateway-no-accounts.js";
import type { NousToolContext, NousToolDeps, NousToolOutcome } from "./tool-deps.js";

type SendChecks = Pick<NousToolDeps, "inspectPane" | "paneActivity" | "paneLastReport" | "ops">;

export function executePaneTargets(roomPanes: Pane[], matchPane: (panes: Pane[], name: string) => Pane | null) {
  return (action: Record<string, unknown>): Pane[] => {
    const target = action.target as { paneIds?: string[]; paneNames?: string[]; runtimeId?: string } | undefined;
    const named = [...(target?.paneIds ?? []).flatMap((id) => roomPanes.filter((pane) => pane.id === id || pane.id === `pane:${id}`)),
      ...(target?.paneNames ?? []).flatMap((name) => matchPane(roomPanes, name) ?? [])];
    return target?.paneIds?.length || target?.paneNames?.length ? named : roomPanes.filter((pane) => !target?.runtimeId || pane.terminalRuntimeId === target.runtimeId);
  };
}

export async function unavailableSendTarget(panes: Pane[], owner: string, deps: SendChecks): Promise<NousToolOutcome | null> {
  for (const pane of panes.filter(target => target.terminalRuntimeId === "cli:opencode")) {
    const observed = await deps.inspectPane(pane).catch(() => null);
    const screen = observed?.screenText || observed?.text || "";
    const unavailable = screen.trim() ? cliModelUnavailable(screen) : modelUnavailable(pane.id)?.model;
    if (unavailable) return { ok: false, refused: true, holdCode: "MODEL_UNAVAILABLE", display: "Model unavailable",
      result: `Nothing sent or queued. ${paneLabel(pane)} cannot run ${unavailable}. Keep the work pending until the model is available; do not switch models automatically.` };

    const detail = await deps.paneActivity?.(pane).catch(() => null);
    if (detail?.status === "working" || (detail?.status === "done" && detail.source === "native")) continue;
    const current = observed?.effectiveModelId ?? pane.modelId ?? observed?.modelId;
    let model = detail?.reason === "Run failed" ? failedGatewayModel(detail, current) : null;
    let since = detail?.since ?? null;
    if (!model) {
      // A sleeping or temporarily unreadable pane may have only its last AUTO report, including pre-upgrade failures.
      const report = await deps.paneLastReport?.(owner, pane.id).catch(() => null);
      if (report?.source === "AUTO" && report.status === "BLOCKED") {
        model = reportedGatewayModel(report.summary, current);
        since = report.at;
      }
      if (!model && openCodeNoAccountsScreen(screen)) {
        model = current ?? "OpenCode";
        since = observed?.tasks?.at(-1)?.timing?.completedAt ?? detail?.since ?? null;
      }
    }
    if (model && (!current || current === model || model.endsWith(`/${current}`)) && !await gatewayModelRecovered(deps.ops?.gatewayAdmin, model, since))
      return { ok: false, refused: true, holdCode: "MODEL_UNAVAILABLE", display: "Space Gateway unavailable",
        result: `Nothing sent or queued. ${paneLabel(pane)}: ${gatewayBlockSummary(model)}` };
    if (current && PAID_OPEN_MODEL.test(current) && !await openCodeRouteServes(deps.ops?.gatewayAdmin, current))
      return { ok: false, refused: true, holdCode: "MODEL_UNAVAILABLE", display: "Space Gateway unavailable", result: `Nothing sent or queued. ${paneLabel(pane)}: ${routeClosedText(current)}` };
  }
  return null;
}

export async function deliverHeldPane(item: HeldDelivery, store: Pick<SpaceStore, "getPane">, roomTools: Pick<RoomAgentTools, "execute">, checks: SendChecks,
  retry?: (name: string, args: unknown, ctx: NousToolContext) => Promise<NousToolOutcome>) {
  // A pane may have moved rooms or lost its provider after the prompt was queued.
  const pane = await Promise.resolve().then(() => store.getPane(item.paneId)).catch(() => null);
  const ctx = { roomId: pane?.roomId ?? item.roomId, agentPaneId: "", actorId: item.owner, requestId: makeSpaceId("nous_held"), traceId: makeSpaceId("trace") };
  if (item.model) {
    const paid = PAID_OPEN_MODEL.test(item.model.modelId);
    const set = await roomTools.execute("set_pane_model", { pane: item.paneId, ...item.model, when: paid ? "now" : "after_turn" }, ctx);
    if (paid && set.ok && (!pane || !confirmedOpenCodeModel(await checks.inspectPane(pane).catch(() => null), item.model)))
      return { ok: false, result: `OpenCode has not confirmed ${item.model.modelId} on its server.` };
    return set;
  }
  if (item.configure) return roomTools.execute("space_control", { tool: "space_execute", arguments: { actions: [{ ...item.configure, target: { paneIds: [item.paneId] } }] } }, ctx);
  if (pane && !item.paid?.retrySend) {
    const unavailable = await unavailableSendTarget([pane], item.owner, checks);
    if (unavailable) return unavailable;
  }
  if (item.paid) {
    const { model, retrySend } = item.paid;
    if (!pane || pane.isClosed || pane.terminalRuntimeId !== "cli:opencode") return { ok: false, result: "The OpenCode pane is no longer open." };
    const seen = await checks.inspectPane(pane).catch(() => null);
    if (!seen?.sessionId || !confirmedOpenCodeModel(seen, model)) return { ok: false, result: `OpenCode has not confirmed ${model.modelId}; nothing sent.` };
    if (seen.state !== "IDLE" || seen.usageLimited) return { ok: false, result: "Waits for an empty prompt on the requested OpenCode model.", holdCode: "AWAITS_PROMPT" as const };
    if (retrySend) {
      if (!retry) return { ok: false, result: "Nous send checks are unavailable." };
      return retry("space_send_to_pane", { room: pane.roomId, panes: [pane.id], text: item.text, when: "now", ...retrySend },
        { owner: item.owner, turnId: ctx.requestId, callId: makeSpaceId("call"), traceId: ctx.traceId, heldOpenCode: { paneId: pane.id, sessionId: seen.sessionId, model } });
    }
  }
  return roomTools.execute("send_to_pane", { panes: [item.paneId], text: item.text, when: item.paid ? "now" : "after_turn" }, ctx);
}
