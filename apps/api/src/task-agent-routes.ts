import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { createTaskItemRequestSchema, idSchema, listTaskItemsQuerySchema, ownerWorkingTimeZone, updateTaskItemInputSchema } from "@space/contracts";
import { SpaceConflictError, SpaceNotFoundError, type SpaceStore } from "@space/runtime";
import type { CliBridgeClaims } from "./mail-copilot/agent-routes.js";
import { startTaskWorkflow } from "./task-workflow-runner.js";
import { hashApiToken } from "./api-tokens.js";
import { TASK_WEBHOOK_PATH } from "./task-item-routes.js";
import { assertNoOpenPlanTask, assertTaskPlan, openPlanOfTask } from "./task-plan-link.js";

// The room owner's Tasks dock, reached by a pane CLI with its pane-scoped bridge token (scripts/space-task.mjs).
// A task an agent adds runs in the agent's own pane; the agent can change only its owner's tasks.
export const cliTaskItemsPathPrefix = "/api/cli/task-items";

const createSchema = createTaskItemRequestSchema.pick({ title: true, objective: true, schedule: true, planId: true }).extend({ another: z.boolean().optional() });

export interface TaskAgentRouteDependencies {
  store: Pick<SpaceStore, "getRoom" | "getPane" | "listTaskItems" | "getTaskItem" | "upsertTaskItem" | "updateTaskItem" | "getUserSettings" | "getClipboardItem" | "updateClipboardItemProgress"
    | "listTaskRuns" | "activeTaskWorkflowRuns" | "startTaskWorkflowRun" | "lastTaskStepOutputs" | "setTaskWebhookTokenHash">;
  routeOptions: Record<string, unknown>;
  requireBridge(request: FastifyRequest, reply: FastifyReply): Promise<{ claims: CliBridgeClaims } | null>;
  parseBody<TSchema extends z.ZodTypeAny>(schema: TSchema, body: unknown): z.infer<TSchema>;
  parseQuery<TSchema extends z.ZodTypeAny>(schema: TSchema, query: unknown): z.infer<TSchema>;
  audit(request: FastifyRequest, action: string, targetId: string | null, metadata?: Record<string, unknown>): Promise<void>;
  /** A trigger check's read-only mail token for this webhook token (task-mail-read-token.ts); null without an agent token secret. */
  mailReadToken?(taskId: string, webhookTokenHash: string): string | null;
  /** The pane a request's bridge token names (verified, no store read), null for a bad token: the rate-limit key and the source a refusal logs. */
  bridgePaneId?(request: FastifyRequest): string | null;
}

/** N1 (CHECK3 18/12): one pane's loop read the Tasks dock 1,800 times a minute; each pane token gets this many calls a minute. */
export const CLI_TASK_ITEMS_PER_PANE_PER_MINUTE = 60;

export function registerTaskAgentRoutes(app: FastifyInstance, deps: TaskAgentRouteDependencies): void {
  const { store, parseBody, parseQuery } = deps;
  const sourceOf = (request: FastifyRequest) => deps.bridgePaneId?.(request) ?? `ip:${request.ip}`;
  const routeOptions = { ...deps.routeOptions, config: { ...(deps.routeOptions.config as Record<string, unknown> | undefined), rateLimit: {
    max: CLI_TASK_ITEMS_PER_PANE_PER_MINUTE, timeWindow: "1 minute", keyGenerator: (request: FastifyRequest) => `cli-task-items:${sourceOf(request)}`,
    onExceeded: (request: FastifyRequest) => request.log.warn({ source: sourceOf(request), method: request.method, url: request.routeOptions.url }, "CLI task-items rate limit reached")
  } } };

  async function context(request: FastifyRequest, reply: FastifyReply) {
    const bridge = await deps.requireBridge(request, reply);
    if (!bridge) return null;
    const room = await store.getRoom(bridge.claims.roomId);
    if (!room.ownerUserId) throw new SpaceConflictError("This room has no owner; tasks belong to a signed-in operator account.");
    return { owner: room.ownerUserId, claims: bridge.claims };
  }

  app.get(cliTaskItemsPathPrefix, routeOptions, async (request, reply) => {
    const bridge = await context(request, reply);
    if (!bridge) return reply;
    const query = parseQuery(listTaskItemsQuerySchema, request.query ?? {});
    const result = await store.listTaskItems(bridge.owner, query);
    // The owner's working time zone: a schedule sent without one runs in it (space-task converts local --at times with it).
    return { items: result.items, total: result.total, timeZone: ownerWorkingTimeZone(await store.getUserSettings(bridge.owner)) };
  });

  app.post(cliTaskItemsPathPrefix, routeOptions, async (request, reply) => {
    const bridge = await context(request, reply);
    if (!bridge) return reply;
    const { another, ...input } = parseBody(createSchema, request.body ?? {});
    await assertTaskPlan(store, bridge.owner, input.planId);
    if (input.planId && !another) await assertNoOpenPlanTask(store, bridge.owner, input.planId, input.objective);
    const pane = await store.getPane(bridge.claims.paneId);
    // A plan task belongs to no pane: when due, Space opens the plan in a new CLI pane of this room.
    const item = await store.upsertTaskItem({ ...input, ownerUserId: bridge.owner, status: "OPEN", source: "AGENT", roomId: bridge.claims.roomId,
      ...(input.planId ? { paneId: null, paneTitle: null } : { paneId: pane.id, paneTitle: pane.title.slice(0, 160) || null }) });
    await openPlanOfTask(store, bridge.owner, item);
    await deps.audit(request, "task.agent.create", item.id, { paneId: pane.id, scheduled: Boolean(item.schedule) });
    // Operator 23/12 (Alex/Nik): the agent had told them "you will see it in this pane", in a room where its tasks no longer run (task-schedules.ts).
    const room = await store.getRoom(bridge.claims.roomId);
    return reply.code(201).send(room.nousExcluded && pane.mode === "TERMINAL"
      ? { ...item, runsElsewhere: `Room ${room.name} has "Keep Nous out" on, so this task will not run in this pane: when due, Space runs it in a new CLI pane of another room. Its prompt must stand on its own; tell the operator the result will not appear here.` } : item);
  });

  app.get(`${cliTaskItemsPathPrefix}/:id`, routeOptions, async (request, reply) => {
    const bridge = await context(request, reply);
    if (!bridge) return reply;
    const { id } = parseQuery(z.object({ id: idSchema }).strict(), request.params);
    const item = await store.getTaskItem(bridge.owner, id);
    if (!item) throw new SpaceNotFoundError("Task item was not found.");
    return item;
  });

  app.patch(`${cliTaskItemsPathPrefix}/:id`, routeOptions, async (request, reply) => {
    const bridge = await context(request, reply);
    if (!bridge) return reply;
    const { id } = parseQuery(z.object({ id: idSchema }).strict(), request.params);
    if (!await store.getTaskItem(bridge.owner, id)) throw new SpaceNotFoundError("Task item was not found.");
    const input = parseBody(updateTaskItemInputSchema, request.body ?? {});
    await assertTaskPlan(store, bridge.owner, input.planId);
    const item = await store.updateTaskItem(bridge.owner, id, input);
    await openPlanOfTask(store, bridge.owner, item);
    await deps.audit(request, "task.agent.update", id, { status: input.status, schedule: input.schedule === undefined ? undefined : Boolean(input.schedule) });
    return item;
  });

  // Plan clipboard:coWUp-NOwDb6 step 6: a task's last run with its steps' whole outputs (space-task show), and Run now / Run step (space-task run).
  app.get(`${cliTaskItemsPathPrefix}/:id/runs`, routeOptions, async (request, reply) => {
    const bridge = await context(request, reply);
    if (!bridge) return reply;
    const { id } = parseQuery(z.object({ id: idSchema }).strict(), request.params);
    if (!await store.getTaskItem(bridge.owner, id)) throw new SpaceNotFoundError("Task item was not found.");
    return { runs: (await store.listTaskRuns(bridge.owner, { taskId: id, limit: 1 })).runs };
  });

  app.post(`${cliTaskItemsPathPrefix}/:id/run`, routeOptions, async (request, reply) => {
    const bridge = await context(request, reply);
    if (!bridge) return reply;
    const { id } = parseQuery(z.object({ id: idSchema }).strict(), request.params);
    const { stepId } = parseBody(z.object({ stepId: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/).optional() }).strict(), request.body ?? {});
    const runId = await startTaskWorkflow(store, bridge.owner, id, stepId === undefined ? {} : { stepId });
    await deps.audit(request, stepId === undefined ? "task.agent.run" : "task.agent.run_step", id, { runId, paneId: bridge.claims.paneId, stepId });
    return reply.code(202).send({ runId });
  });

  // Operator 13/12 (timers spent tokens for nothing): the pane's own check (scripts/space-task-triggers.mjs) calls this webhook, so the
  // task runs only when the check finds a reason. The schedule goes, since a webhook fires only with no run due; the token is shown once.
  app.post(`${cliTaskItemsPathPrefix}/:id/webhook-token`, routeOptions, async (request, reply) => {
    const bridge = await context(request, reply);
    if (!bridge) return reply;
    const { id } = parseQuery(z.object({ id: idSchema }).strict(), request.params);
    if (!await store.getTaskItem(bridge.owner, id)) throw new SpaceNotFoundError("Task item was not found.");
    const token = `spt_wh_${randomBytes(32).toString("base64url")}`;
    await store.updateTaskItem(bridge.owner, id, { schedule: null });
    const tokenHash = hashApiToken(token);
    const item = await openPlanOfTask(store, bridge.owner, await store.setTaskWebhookTokenHash(bridge.owner, id, tokenHash));
    await deps.audit(request, "task.agent.webhook_token", id, { paneId: bridge.claims.paneId });
    return { token, mailToken: deps.mailReadToken?.(id, tokenHash) ?? null, path: TASK_WEBHOOK_PATH.replace(":id", id), item };
  });
}
