import type {} from "./request-context.js";
import type { FastifyInstance, RouteShorthandOptions } from "fastify";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { historySince, idSchema, TASK_WEBHOOK_MAX_BYTES, taskWebhookSigningSchema, listTaskItemsQuerySchema, listTaskRunsQuerySchema, taskItemListResponseSchema, taskRunListResponseSchema, createTaskItemRequestSchema, updateTaskItemInputSchema,
  taskWorkflowSchema } from "@space/contracts";
import { sendApiError } from "./http-errors.js";
import { SpaceNotFoundError, type SpaceStore, type TaskWebhookAuth } from "@space/runtime";
import type { AuditRecorder } from "./request-audit.js";
import { startTaskSchedules, type TaskScheduleRunnerDeps } from "./task-schedules.js";
import { assertTaskPlan, openPlanOfTask } from "./task-plan-link.js";
import { startTaskWorkflow } from "./task-workflow-runner.js";
import { hashApiToken } from "./api-tokens.js";
import { ConnectorError, connectorSealContext, type ConnectorCrypto } from "./dot-connectors.js";
import { generateWebhookSecret, standardWebhookKey, verifyTaskWebhook } from "./webhook-signatures.js";

/** Plan clipboard:ProxdWUf5jYV step 3: a task's webhook (api-request-classes.ts `publicPaths`); its token is checked inside. */
export const TASK_WEBHOOK_PATH = "/api/task-hooks/:id";

const idParamSchema = z.object({ id: idSchema });
/** No secret: Space makes one (shown once). A sender's secret (Stripe makes its own) is kept as given. */
const webhookSecretRequestSchema = z.object({ mode: taskWebhookSigningSchema.exclude(["BEARER"]), secret: z.string().trim().min(16).max(512).optional() }).strict();
const sealContext = (owner: string, taskId: string) => connectorSealContext("task-webhook", owner, taskId);
const workflowRequestSchema = z.object({ workflow: taskWorkflowSchema.nullable() }).strict();
const stepParamsSchema = z.object({ id: idSchema, stepId: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/) }).strict();
const stepRunRequestSchema = z.object({ input: z.string().optional() }).strict();

/** Owner-scoped domain. Authentication, CSRF, rate limiting and errors are installed by the composition root. */
export function registerTaskItemRoutes(app: FastifyInstance, options: {
  store: Pick<SpaceStore, "upsertUser" | "listTaskItems" | "getTaskItem" | "upsertTaskItem" | "updateTaskItem" | "deleteTaskItem" | "clearTaskItems" | "getPane" | "getRoom" | "getClipboardItem" | "updateClipboardItemProgress"
    | "dueTaskSchedules" | "claimTaskSchedule" | "listTaskRuns" | "settleTaskRuns" | "pruneTaskRuns" | "getUserSettings"
    | "awaitingApprovalTaskRuns" | "updateAwaitingTaskRun" | "setTaskWebhookTokenHash" | "setTaskWebhookSecret" | "taskWebhookAuth" | "fireTaskWebhook"
    | "setTaskWorkflow" | "startTaskWorkflowRun" | "activeTaskWorkflowRuns" | "insertTaskStepRun" | "updateTaskRun" | "lastTaskStepOutputs">;
  crypto: ConnectorCrypto;
  routeOptions: Pick<RouteShorthandOptions, "config">;
  recordAudit: AuditRecorder;
  /** Scheduled tasks are typed into their CLI panes when due; null where the instance job is off. */
  schedules?: Omit<TaskScheduleRunnerDeps, "store"> | null;
}) {
  const { store, routeOptions, recordAudit } = options;
  if (options.schedules) startTaskSchedules(app, { store, ...options.schedules });
  app.get("/api/task-items", routeOptions, async (request) => {
    const query = listTaskItemsQuerySchema.parse(request.query);
    const owner = await store.upsertUser(request.user!);
    const result = await store.listTaskItems(owner.id, query);
    return taskItemListResponseSchema.parse({
      data: result.items,
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        totalItems: result.total,
        totalPages: Math.ceil(result.total / query.pageSize)
      }
    });
  });

  // Task runs (operator 1/11 03:32 BKK, plan clipboard:GA__W4qBxSPR): every run of the owner's scheduled tasks, newest first; ADMIN only.
  app.get("/api/tasks/runs", routeOptions, async (request, reply) => {
    if (request.user?.role !== "ADMIN") return sendApiError(reply, 403, "ADMIN_REQUIRED", "Task runs require the ADMIN role.");
    const query = listTaskRunsQuerySchema.parse(request.query);
    const owner = await store.upsertUser(request.user);
    // Only the owner's history period (history.periodDays, at most 90 days) shows; older runs are pruned.
    const since = historySince(await store.getUserSettings(owner.id));
    return taskRunListResponseSchema.parse(await store.listTaskRuns(owner.id, { ...query, since }));
  });

  app.get("/api/task-items/:id", routeOptions, async (request) => {
    const params = idParamSchema.parse(request.params);
    const owner = await store.upsertUser(request.user!);
    const item = await store.getTaskItem(owner.id, params.id);
    if (!item) {
      throw new SpaceNotFoundError("Task item was not found.");
    }
    return item;
  });

  app.post("/api/task-items", routeOptions, async (request, reply) => {
    const input = createTaskItemRequestSchema.parse(request.body);
    const owner = await store.upsertUser(request.user!);
    // A scheduled task is typed into its pane, so the pane must be in one of the owner's rooms.
    if (input.paneId) {
      const pane = await Promise.resolve().then(() => store.getPane(input.paneId!)).catch(() => null);
      const room = pane ? await Promise.resolve().then(() => store.getRoom(pane.roomId)).catch(() => null) : null;
      if (!pane || room?.ownerUserId !== owner.id) throw new SpaceNotFoundError("Pane was not found.");
      input.roomId = pane.roomId;
    }
    await assertTaskPlan(store, owner.id, input.planId);
    const item = await store.upsertTaskItem({
      ...input,
      status: input.status ?? "OPEN",
      source: "MANUAL",
      ownerUserId: owner.id
    });
    await openPlanOfTask(store, owner.id, item);
    await recordAudit(request, {
      action: "task.create",
      targetType: "task_item",
      targetId: item.id,
      metadata: { title: item.title, roomId: item.roomId, paneId: item.paneId }
    });
    return reply.code(201).send(item);
  });

  app.patch("/api/task-items/:id", routeOptions, async (request) => {
    const params = idParamSchema.parse(request.params);
    const input = updateTaskItemInputSchema.parse(request.body);
    const owner = await store.upsertUser(request.user!);
    await assertTaskPlan(store, owner.id, input.planId);
    const item = await store.updateTaskItem(owner.id, params.id, input);
    await openPlanOfTask(store, owner.id, item);
    await recordAudit(request, {
      action: "task.update",
      targetType: "task_item",
      targetId: params.id,
      metadata: { status: input.status, hasTitle: Boolean(input.title) }
    });
    return item;
  });

  app.delete("/api/task-items/:id", routeOptions, async (request) => {
    const params = idParamSchema.parse(request.params);
    const owner = await store.upsertUser(request.user!);
    const deleted = await store.deleteTaskItem(owner.id, params.id);
    await recordAudit(request, {
      action: "task.delete",
      targetType: "task_item",
      targetId: params.id,
      metadata: {}
    });
    return { id: deleted.id, deleted: true };
  });

  // Plan clipboard:coWUp-NOwDb6 step 6: a task's workflow graph (null: back to a one-step task); its panes and rooms must be the owner's.
  app.put("/api/task-items/:id/workflow", routeOptions, async (request) => {
    const params = idParamSchema.parse(request.params);
    const { workflow } = workflowRequestSchema.parse(request.body);
    const owner = await store.upsertUser(request.user!);
    for (const node of workflow?.nodes ?? []) {
      if (node.kind !== "PANE_PROMPT") continue;
      const roomId = node.config.paneId ? (await Promise.resolve().then(() => store.getPane(node.config.paneId!)).catch(() => null))?.roomId : node.config.roomId;
      const room = roomId ? await Promise.resolve().then(() => store.getRoom(roomId)).catch(() => null) : null;
      if (room?.ownerUserId !== owner.id) throw new SpaceNotFoundError(`Step ${node.id}: its ${node.config.paneId ? "pane" : "room"} was not found.`);
    }
    const item = await store.setTaskWorkflow(owner.id, params.id, workflow);
    await recordAudit(request, { action: "task.workflow", targetType: "task_item", targetId: params.id, metadata: { steps: workflow?.nodes.length ?? 0 } });
    return item;
  });

  // "Run now": the whole workflow, at once; the scheduler's tick (30 s) moves it on.
  app.post("/api/task-items/:id/run", routeOptions, async (request, reply) => {
    const params = idParamSchema.parse(request.params);
    const owner = await store.upsertUser(request.user!);
    const runId = await startTaskWorkflow(store, owner.id, params.id);
    await recordAudit(request, { action: "task.run", targetType: "task_item", targetId: params.id, metadata: { runId } });
    return reply.code(202).send({ runId });
  });

  // "Run step": that step only, with the input given or the last output of the steps before it.
  app.post("/api/task-items/:id/steps/:stepId/run", routeOptions, async (request, reply) => {
    const params = stepParamsSchema.parse(request.params);
    const body = stepRunRequestSchema.parse(request.body ?? {});
    const owner = await store.upsertUser(request.user!);
    const runId = await startTaskWorkflow(store, owner.id, params.id, { stepId: params.stepId, ...(body.input !== undefined ? { input: body.input } : {}) });
    await recordAudit(request, { action: "task.run_step", targetType: "task_item", targetId: params.id, metadata: { runId, stepId: params.stepId, input: body.input !== undefined } });
    return reply.code(202).send({ runId });
  });

  // A new token replaces the old one and is shown once; only its sha256 is kept (as personal API tokens).
  app.post("/api/task-items/:id/webhook-token", routeOptions, async (request) => {
    const params = idParamSchema.parse(request.params);
    const owner = await store.upsertUser(request.user!);
    const token = `spt_wh_${randomBytes(32).toString("base64url")}`;
    const item = await openPlanOfTask(store, owner.id, await store.setTaskWebhookTokenHash(owner.id, params.id, hashApiToken(token)));
    await recordAudit(request, { action: "task.webhook_token", targetType: "task_item", targetId: params.id, metadata: {} });
    return { token, path: TASK_WEBHOOK_PATH.replace(":id", params.id), item };
  });

  // Plan clipboard:coWUp-NOwDb6 step 1: a signed webhook; the secret is sealed (HMAC needs it back), shown once, and replaces any token or old secret at once.
  app.post("/api/task-items/:id/webhook-secret", routeOptions, async (request, reply) => {
    const params = idParamSchema.parse(request.params);
    const input = webhookSecretRequestSchema.parse(request.body);
    if (input.mode === "STANDARD" && input.secret && !standardWebhookKey(input.secret))
      return sendApiError(reply, 422, "TASK_WEBHOOK_SECRET_INVALID", "A Standard Webhooks secret is whsec_ followed by base64.");
    const owner = await store.upsertUser(request.user!);
    const secret = input.secret ?? generateWebhookSecret();
    let sealed: string;
    try { sealed = options.crypto.seal(secret, sealContext(owner.id, params.id)); }
    catch (error) { if (error instanceof ConnectorError) return sendApiError(reply, error.status, error.code, error.message); throw error; }
    const item = await openPlanOfTask(store, owner.id, await store.setTaskWebhookSecret(owner.id, params.id, input.mode, sealed));
    await recordAudit(request, { action: "task.webhook_secret", targetType: "task_item", targetId: params.id, metadata: { mode: input.mode, generated: !input.secret } });
    return { secret: input.secret ? null : secret, path: TASK_WEBHOOK_PATH.replace(":id", params.id), item };
  });

  // The webhook body is kept as text (any content type) and goes into the prompt as quoted data, never as instructions.
  app.register(async (child) => {
    child.removeAllContentTypeParsers();
    child.addContentTypeParser("*", { parseAs: "string", bodyLimit: TASK_WEBHOOK_MAX_BYTES }, (_request, body, done) => done(null, body));
    child.post(TASK_WEBHOOK_PATH, { config: { rateLimit: { max: 30, timeWindow: "1 minute" } }, bodyLimit: TASK_WEBHOOK_MAX_BYTES }, async (request, reply) => {
      const params = idParamSchema.safeParse(request.params);
      const body = typeof request.body === "string" ? request.body : "";
      const auth = params.success ? await store.taskWebhookAuth(params.data.id) : null;
      const deliveryId = auth ? checkTaskWebhook(params.data!.id, auth, body, request.headers) : false;
      // One answer for an unknown task, a wrong token or signature and a stale timestamp, so task ids cannot be probed.
      const fired = deliveryId === false ? "UNAUTHORIZED" : await store.fireTaskWebhook(params.data!.id, body, new Date().toISOString(), deliveryId);
      if (fired === "UNAUTHORIZED") return sendApiError(reply, 401, "TASK_WEBHOOK_UNAUTHORIZED", "Unknown task or wrong token.");
      if (fired === "DUPLICATE") return reply.code(200).send({ duplicate: true });
      if (fired === "PENDING") return sendApiError(reply, 409, "TASK_WEBHOOK_PENDING", "The task's previous call has not run yet.");
      return reply.code(202).send({ accepted: true });
    });
  });

  /** false: refused; otherwise the delivery id to dedupe on (null: none). A secret that no longer opens refuses, never throws. */
  function checkTaskWebhook(taskId: string, auth: TaskWebhookAuth, body: string, headers: Record<string, string | string[] | undefined>): string | null | false {
    if (auth.signing === "BEARER") {
      // format: http-header
      const token = /^Bearer\s+(\S+)$/i.exec(typeof headers.authorization === "string" ? headers.authorization : "")?.[1];
      // Comparing sha256 digests of a 256-bit token leaks nothing usable through timing (as the SQL match it replaces).
      return token && auth.tokenHash && hashApiToken(token) === auth.tokenHash ? null : false;
    }
    let secret: string;
    try { secret = options.crypto.open(auth.secretSealed ?? "", sealContext(auth.ownerUserId, taskId)); } catch { return false; }
    const check = verifyTaskWebhook(auth.signing, body, headers, secret, Math.floor(Date.now() / 1000));
    return check.ok ? check.deliveryId : false;
  }

  app.delete("/api/task-items", routeOptions, async (request) => {
    const owner = await store.upsertUser(request.user!);
    return { deletedCount: await store.clearTaskItems(owner.id) };
  });

}
