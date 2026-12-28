import type {} from "../request-context.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { engineerAreaSchema, engineerEventIdSchema, engineerMemoryIdSchema, engineerMemoryKindSchema, engineerProjectIdSchema, engineerProjectStatusSchema, type Pane } from "@space/contracts";
import { SpaceConflictError, type SpaceStore } from "@space/runtime";
import { engineerMemoryCreateSchema, engineerReportSchema, engineerReviewRequestSchema, engineerSpawnSchema, engineerTriageSchema, type EngineerCopilotService } from "./service.js";

// Agent-facing routes of the Engineer Copilot (space_engineercopilot), reached with the pane-scoped CLI bridge token: the lead pane
// (mode ENGINEER_COPILOT) triages, answers and submits; a worker pane (a TERMINAL pane tagged WORKER) runs, heartbeats and reports its own project.
export const cliEngineerCopilotPathPrefix = "/api/cli/engineer-copilot/";

interface CliBridgeClaims { roomId: string; paneId: string; cliSessionId: string }
export interface EngineerCopilotAgentRouteDependencies {
  store: Pick<SpaceStore, "getRoom" | "getPane">;
  routeOptions: Record<string, unknown>;
  requireBridge(request: FastifyRequest, reply: FastifyReply): Promise<{ claims: CliBridgeClaims } | null>;
  parseBody<TSchema extends z.ZodTypeAny>(schema: TSchema, body: unknown): z.infer<TSchema>;
  parseQuery<TSchema extends z.ZodTypeAny>(schema: TSchema, query: unknown): z.infer<TSchema>;
  audit(request: FastifyRequest, action: string, targetId: string | null, metadata?: Record<string, unknown>): Promise<void>;
}

type Role = "LEAD" | "WORKER";
const text = (max: number) => z.string().trim().min(1).max(max);

export function registerEngineerCopilotAgentRoutes(app: FastifyInstance, service: EngineerCopilotService, deps: EngineerCopilotAgentRouteDependencies): void {
  const { routeOptions, parseBody, parseQuery } = deps;
  type Bridge = { owner: string; pane: Pane; role: Role };

  function handle(method: "get" | "post" | "delete", path: string, roles: readonly Role[], handler: (bridge: Bridge, request: FastifyRequest) => Promise<unknown>) {
    app[method](`${cliEngineerCopilotPathPrefix}${path}`, routeOptions, async (request, reply) => {
      const bridge = await deps.requireBridge(request, reply);
      if (!bridge) return reply;
      const room = await deps.store.getRoom(bridge.claims.roomId);
      if (!room.ownerUserId) throw new SpaceConflictError("This room has no owner; the Engineer Copilot works in a signed-in operator's room.");
      const pane = await deps.store.getPane(bridge.claims.paneId);
      const role: Role | null = pane.mode === "ENGINEER_COPILOT" ? "LEAD" : pane.mode === "TERMINAL" && pane.engineerCopilotMetadata?.role === "WORKER" ? "WORKER" : null;
      if (!role) throw new SpaceConflictError("Engineer Copilot tools belong to its lead pane or one of its worker panes.");
      if (!roles.includes(role)) throw new SpaceConflictError(`This Engineer Copilot tool is for the ${roles.join(" or ").toLowerCase()} pane.`);
      return handler({ owner: room.ownerUserId, pane, role }, request);
    });
  }
  const id = (request: FastifyRequest, schema: z.ZodType<string>): string => parseQuery(z.object({ id: schema }).strict(), request.params).id;
  const BOTH = ["LEAD", "WORKER"] as const;

  // ---- read (both)
  handle("get", "projects", BOTH, async ({ owner }, request) => {
    const query = parseQuery(z.object({ status: engineerProjectStatusSchema.optional() }).strict(), request.query ?? {});
    return { projects: await service.projects(owner, query.status ? [query.status] : undefined) };
  });
  handle("get", "projects/:id", BOTH, async ({ owner, role }, request) => {
    const projectId = id(request, engineerProjectIdSchema);
    const project = await service.project(owner, projectId);
    return { project, events: await service.events(owner, { projectId }), ...(role === "LEAD" && project.status === "QUEUED" ? { similar: await service.similar(owner, project) } : {}) };
  });

  // ---- the lead
  handle("post", "projects", ["LEAD"], async ({ owner, pane }, request) => {
    const body = z.object({}).passthrough().parse(request.body ?? {});
    const result = await service.submit(owner, { source: "LEAD", ...body }, pane.id);
    await deps.audit(request, "engineer_copilot.project.submit", result.project.id, { paneId: pane.id, duplicateOf: result.duplicateOf });
    return result;
  });
  handle("post", "projects/:id/triage", ["LEAD"], async ({ owner, pane }, request) =>
    ({ project: await service.triage(owner, pane, id(request, engineerProjectIdSchema), parseBody(engineerTriageSchema, request.body ?? {})) }));
  handle("post", "projects/:id/status", ["LEAD"], async ({ owner, pane }, request) => {
    const projectId = id(request, engineerProjectIdSchema);
    const input = parseBody(z.object({ status: z.enum(["READY", "QUEUED", "CANCELLED"]), reason: text(500) }).strict(), request.body ?? {});
    const project = await service.setStatus(owner, projectId, input.status, { role: "LEAD", paneId: pane.id }, input.reason);
    await deps.audit(request, "engineer_copilot.project.status", projectId, { paneId: pane.id, status: input.status });
    return { project };
  });
  handle("post", "questions/:id/answer", ["LEAD"], async ({ owner, pane }, request) =>
    service.answer(owner, id(request, engineerEventIdSchema), parseBody(z.object({ answer: text(2000) }).strict(), request.body ?? {}).answer, { role: "LEAD", paneId: pane.id }));

  // ---- a worker's own project
  handle("post", "next", ["WORKER"], async ({ owner, pane }) => service.next(owner, pane));
  handle("post", "heartbeat", ["WORKER"], async ({ owner, pane }, request) =>
    service.heartbeat(owner, pane, parseBody(z.object({ step: text(500).optional() }).strict(), request.body ?? {}).step ?? null));
  handle("post", "report", ["WORKER"], async ({ owner, pane }, request) => {
    const input = parseBody(engineerReportSchema, request.body ?? {});
    const result = await service.report(owner, pane, input);
    await deps.audit(request, "engineer_copilot.project.report", result.project.id, { paneId: pane.id, status: result.project.status, ticket: input.ticket ?? null });
    return result;
  });
  handle("post", "spawn", ["WORKER"], async ({ owner, pane }, request) => {
    const result = await service.spawn(owner, pane, parseBody(engineerSpawnSchema, request.body ?? {}));
    await deps.audit(request, "engineer_copilot.project.spawn", result.project.id, { paneId: pane.id, duplicateOf: result.duplicateOf });
    return result;
  });
  handle("post", "review", ["WORKER"], async ({ owner, pane }, request) => {
    const result = await service.requestReview(owner, pane, parseBody(engineerReviewRequestSchema, request.body ?? {}));
    await deps.audit(request, "engineer_copilot.project.review", service.workerProject(pane), { paneId: pane.id, commit: result.commit, started: result.started });
    return result;
  });
  handle("post", "ask", ["WORKER"], async ({ owner, pane }, request) => service.ask(owner, pane, parseBody(z.object({ question: text(2000) }).strict(), request.body ?? {}).question));
  handle("post", "lock", ["WORKER"], async ({ owner, pane }, request) =>
    service.widenAreas(owner, pane, parseBody(z.object({ areas: z.array(engineerAreaSchema).min(1) }).strict(), request.body ?? {}).areas));

  // ---- memory (both)
  handle("post", "memory/recall", BOTH, async ({ owner }, request) => {
    const query = parseBody(z.object({ query: z.string().max(300).optional(), area: z.string().max(300).optional(), kinds: z.array(engineerMemoryKindSchema).optional() }).strict(), request.body ?? {});
    return { memories: await service.recall(owner, { query: query.query ?? null, area: query.area ?? null, kinds: query.kinds }) };
  });
  handle("post", "memory", BOTH, async ({ owner, pane, role }, request) =>
    ({ memory: await service.remember(owner, parseBody(engineerMemoryCreateSchema, request.body ?? {}), "AGENT", role === "WORKER" ? service.workerProject(pane) : null) }));
  handle("delete", "memory/:id", BOTH, async ({ owner }, request) => service.forget(owner, id(request, engineerMemoryIdSchema)));
}
