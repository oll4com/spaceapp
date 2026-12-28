import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { nousTestTargetSchema, type Pane } from "@space/contracts";
import { makeSpaceId, SpaceConflictError, type SpaceStore } from "@space/runtime";
import { TEST_RESOURCE_CREATED } from "./nous/allowances.js";
import type { CliBridgeClaims } from "./mail-copilot/agent-routes.js";
import { paneProgressSchema, type PaneReports } from "./pane-reports.js";

// A pane CLI's own progress report to Nous (scripts/space-progress.mjs, space_progress_report on the space_progress MCP
// server), with its pane-scoped bridge token: a token reports only for its own pane, in its pane's current room.
export const cliProgressPath = "/api/cli/progress";
/** R27-1: a pane records a test VM/CT or snapshot it created (scripts/space-test-resource.mjs), so Nous may delete it later under "May delete what Nous created". */
export const cliTestResourcePath = "/api/cli/test-resources";
const testResourceSchema = nousTestTargetSchema.extend({
  kind: z.enum(["VM", "CT", "SNAPSHOT"]),
  note: z.string().trim().min(3).max(500)
}).strict().refine((input) => (input.kind === "SNAPSHOT") === Boolean(input.snapshot), { message: "A SNAPSHOT names its snapshot; a VM or CT names none.", path: ["snapshot"] });

export interface PaneReportRouteDependencies {
  store: Pick<SpaceStore, "getRoom" | "getPane" | "recordAuditEvent" | "getClipboardItem" | "updateClipboardItemProgress">;
  routeOptions: Record<string, unknown>;
  requireBridge(request: FastifyRequest, reply: FastifyReply): Promise<{ claims: CliBridgeClaims } | null>;
  parseBody<TSchema extends z.ZodTypeAny>(schema: TSchema, body: unknown): z.infer<TSchema>;
  /** Nous's pane reports, once Nous is registered. */
  reports(): PaneReports | null;
  /** The pane reported done or failed: its own CLI browsers are released (browser-reaper.ts releaseFor). */
  workEnded?(paneId: string): Promise<void>;
}

/** Binds an open plan to the pane reporting work on it and records the reported step and percent on it; a closed, missing or managed plan stays as it is. */
export async function bindReportedPlan(store: PaneReportRouteDependencies["store"], owner: string, planId: string, pane: Pane, report: { status: string; step?: number; percent?: number; left?: string[] } = { status: "progress" }): Promise<void> {
  const plan = await store.getClipboardItem(owner, planId);
  if (!plan || plan.source !== "PLAN" || plan.isCompleted || plan.executionStatus === "COMPLETED") return;
  // Operator 15/12: a pane's --step/--percent reached Nous only, the plan stayed PLANNED at 0% while its steps were done.
  const steps = plan.steps ?? [], step = steps.find((entry) => entry.order === report.step);
  // 22/12: a progress at 40% closed step 4 of g8S69Tp0HRwg twice. Only a done with nothing left and no lower percent, or a progress at 100%, closes a step (23/12, operator: what is left keeps it open, at 100% too; a done at 40% closed step 38 of G4TViMv5ia8q, a daily count with days left step 7 of USQ6ktIIN_1D); other progress only starts a pending one (an explicit started may reopen a closed one).
  const stepStatus = (report.status === "done" && !report.left?.length && (report.percent ?? 100) === 100) || (report.status === "progress" && report.percent === 100) ? "COMPLETED" as const
    : report.status === "started" || step?.status === "PENDING" ? "IN_PROGRESS" as const : undefined;
  const update = {
    ...(plan.paneId !== pane.id ? { paneId: pane.id, roomId: pane.roomId, paneTitle: pane.paneName ?? pane.title } : {}),
    // A report never closes a plan: closing stays an explicit plan-progress 100 or the operator's act.
    ...(report.percent !== undefined && !steps.length && report.percent !== plan.progressPercentage ? { progressPercentage: Math.min(report.percent, 99) } : {}),
    ...(step && stepStatus ? { stepUpdate: { stepIdOrOrder: step.order, status: stepStatus } } : {}),
    ...(plan.executionStatus === "PLANNED" ? { executionStatus: "IN_PROGRESS" as const } : {})
  };
  if (!Object.keys(update).length) return;
  try {
    await store.updateClipboardItemProgress(owner, planId, update);
  } catch (error) {
    if (!(error instanceof SpaceConflictError)) throw error; // a managed plan keeps its execution's pane and progress
  }
}

export function registerPaneReportRoutes(app: FastifyInstance, deps: PaneReportRouteDependencies): void {
  app.post(cliProgressPath, deps.routeOptions, async (request, reply) => {
    const bridge = await deps.requireBridge(request, reply);
    if (!bridge) return reply;
    const reports = deps.reports();
    if (!reports) throw Object.assign(new Error("Pane reports are not available yet."), { statusCode: 503 });
    const input = deps.parseBody(paneProgressSchema, request.body ?? {});
    const [room, pane] = await Promise.all([deps.store.getRoom(bridge.claims.roomId), deps.store.getPane(bridge.claims.paneId)]);
    const report = await reports.report(room, pane, input);
    // A pane shows the plan it works on (operator 1/12: Jack ran plan lIJvTm_bz0ck's steps while its badge showed a parked plan at 0%).
    if (input.plan && room.ownerUserId && ["started", "progress", "done"].includes(input.status)) {
      void bindReportedPlan(deps.store, room.ownerUserId, input.plan, pane, input).catch((error: unknown) => request.log.warn({ err: error, paneId: pane.id }, "Reported plan could not be bound to its pane."));
    }
    // W47 step 3 (Idle open browsers): not awaited, the agent's report never waits on a Browser Host stop.
    if (input.status === "done" || input.status === "failed") void deps.workEnded?.(pane.id).catch((error: unknown) => request.log.warn({ err: error, paneId: pane.id }, "Own browsers could not be released."));
    // The stored summary, redacted: what Nous will read.
    // 22/12: two panes of a Keep Nous out room read "Reported to Nous" and waited for a Nous that never saw their ask (wiring.ts reportNotice).
    return reply.code(201).send({ id: report.id, at: report.at, status: report.status, summary: report.summary,
      ...(room.nousExcluded ? { notDelivered: `Nous did not get it: room ${room.name} has "Keep Nous out" on, so Nous never answers here. Do not wait for it; tell the operator in your reply what you need from Nous.` } : {}) });
  });
  // The record is the server's: stamped with the token's own pane and session, under the room's owner; never written by Nous.
  app.post(cliTestResourcePath, deps.routeOptions, async (request, reply) => {
    const bridge = await deps.requireBridge(request, reply);
    if (!bridge) return reply;
    const input = deps.parseBody(testResourceSchema, request.body ?? {});
    const room = await deps.store.getRoom(bridge.claims.roomId);
    const event = await deps.store.recordAuditEvent({ actorUserId: room.ownerUserId ?? "user:operator", traceId: makeSpaceId("trace"), action: TEST_RESOURCE_CREATED,
      targetType: "pane", targetId: bridge.claims.paneId, metadata: { ...input, snapshot: input.snapshot ?? null, paneId: bridge.claims.paneId, roomId: room.id, cliSessionId: bridge.claims.cliSessionId } });
    return reply.code(201).send({ id: event.id, at: event.createdAt });
  });
}
