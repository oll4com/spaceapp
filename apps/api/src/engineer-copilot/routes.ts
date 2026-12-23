import type {} from "../request-context.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { ENGINEER_CLOSED_STATUSES, ENGINEER_EVENT_TYPES, ENGINEER_PROJECT_STATUSES, engineerCopilotOn, engineerCopilotPaneSettingsSchema, engineerEventIdSchema, engineerMemoryIdSchema, engineerMemoryKindSchema, engineerProjectIdSchema, engineerProjectStatusSchema, isEngineerTab, type Pane } from "@space/contracts";
import { SpaceConflictError, type SpaceStore } from "@space/runtime";
import { assertMonitoringPerson } from "../monitoring-copilot/routes.js";
import { engineerMemoryCreateSchema, engineerTriageSchema, type EngineerCopilotService } from "./service.js";

export interface EngineerCopilotRouteDependencies {
  store: Pick<SpaceStore, "getPane" | "getUserSettings" | "listRooms" | "listPanes">;
  routeOptions: Record<string, unknown>;
  authenticatedOwner(request: FastifyRequest): Promise<string>;
  assertPaneAccess(request: FastifyRequest, pane: Pane): Promise<void>;
  parseBody<TSchema extends z.ZodTypeAny>(schema: TSchema, body: unknown): z.infer<TSchema>;
  parseQuery<TSchema extends z.ZodTypeAny>(schema: TSchema, query: unknown): z.infer<TSchema>;
  audit(request: FastifyRequest, action: string, targetId: string | null, metadata?: Record<string, unknown>): Promise<void>;
}

// A page of the Activity feed and of finished projects (18/12: 5,268 events and 447 projects every 15 s froze the app); the pane's "Load earlier" asks for more pages.
const ENGINEER_STATE_PAGE = 50;
const OPEN_STATUSES = ENGINEER_PROJECT_STATUSES.filter((status) => !ENGINEER_CLOSED_STATUSES.includes(status));
// HEARTBEAT renews a lease every 10 minutes and tells the operator nothing; a project's own events route still lists it.
const FEED_TYPES = ENGINEER_EVENT_TYPES.filter((type) => type !== "HEARTBEAT");
const statePagesSchema = z.object({ eventPages: z.coerce.number().int().min(0).optional(), finishedPages: z.coerce.number().int().min(0).optional() }).strict();
const paneIdSchema = z.string().regex(/^pane:[A-Za-z0-9_-]{6,80}$/);
const paneParamsSchema = z.object({ id: paneIdSchema });

/** Operator routes of the Engineer Copilot lead pane: state, settings, projects (submit, triage, cancel/retry), answers and memory. */
export function registerEngineerCopilotRoutes(app: FastifyInstance, service: EngineerCopilotService, deps: EngineerCopilotRouteDependencies): void {
  const { routeOptions, parseBody, parseQuery } = deps;
  const base = "/api/panes/:id/engineer-copilot";
  async function paneOf(request: FastifyRequest): Promise<{ owner: string; pane: Pane }> {
    const owner = await deps.authenticatedOwner(request);
    const pane = await deps.store.getPane(parseQuery(paneParamsSchema, request.params).id);
    await deps.assertPaneAccess(request, pane);
    if (pane.mode !== "ENGINEER_COPILOT") throw new SpaceConflictError("This belongs to the Engineer Copilot's lead pane.");
    return { owner, pane };
  }
  const param = (request: FastifyRequest, name: string, schema: z.ZodType<string>): string => (parseQuery(z.object({ id: paneIdSchema, [name]: schema }).strict(), request.params) as Record<string, string>)[name]!;

  app.get(`${base}/state`, routeOptions, async (request) => {
    const { owner, pane } = await paneOf(request);
    const metadata = service.metadata(pane);
    const query = parseQuery(statePagesSchema, request.query ?? {});
    const eventCount = (query.eventPages ?? 1) * ENGINEER_STATE_PAGE, finishedCount = (query.finishedPages ?? 1) * ENGINEER_STATE_PAGE;
    // Open projects come whole: the board, the counts and the open questions read them.
    const [open, finished, feed, talk] = await Promise.all([service.projects(owner, OPEN_STATUSES), service.projects(owner, [...ENGINEER_CLOSED_STATUSES], { limit: finishedCount + 1, recent: true }),
      service.events(owner, { types: FEED_TYPES, limit: eventCount + 1 }), service.events(owner, { types: ["QUESTION", "ANSWER"] })]);
    // Every room: a worker opened before 23/12 runs outside the lead's room, and this strip is the only place that shows it.
    const tabs = (await Promise.all((await deps.store.listRooms(owner)).map((room) => deps.store.listPanes(room.id, false, true)))).flat().filter(isEngineerTab);
    const page = feed.slice(0, eventCount), shown = new Set(page.map((event) => event.id)), openIds = new Set(open.map((project) => project.id));
    // Past the page only an open project's questions and answers can still wait on the operator; they are older than the page, so appending keeps newest first.
    const waiting = talk.filter((event) => !shown.has(event.id) && (!event.projectId || openIds.has(event.projectId)));
    return { metadata, enabled: engineerCopilotOn(await deps.store.getUserSettings(owner)), projects: [...open, ...finished.slice(0, finishedCount)], events: [...page, ...waiting], tabs,
      more: { events: feed.length > eventCount, finished: finished.length > finishedCount } };
  });
  app.put(`${base}/settings`, routeOptions, async (request) => {
    const { owner, pane } = await paneOf(request);
    const metadata = await service.updateSettings(owner, pane, parseBody(engineerCopilotPaneSettingsSchema, request.body ?? {}));
    await deps.audit(request, "engineer_copilot.settings.update", pane.id, { ...metadata.settings });
    return { metadata };
  });
  app.post(`${base}/projects`, routeOptions, async (request) => {
    const { owner, pane } = await paneOf(request);
    const body = z.object({}).passthrough().parse(request.body ?? {});
    const result = await service.submit(owner, { ...body, source: "OPERATOR" }, pane.id);
    await deps.audit(request, "engineer_copilot.project.submit", result.project.id, { paneId: pane.id, duplicateOf: result.duplicateOf });
    return result;
  });
  app.post(`${base}/projects/:projectId/triage`, routeOptions, async (request) => {
    const { owner, pane } = await paneOf(request);
    return { project: await service.triage(owner, pane, param(request, "projectId", engineerProjectIdSchema), parseBody(engineerTriageSchema, request.body ?? {})) };
  });
  // Releasing a project held for User-Protected Code is the operator's own act: never a proof, automation or agent session.
  app.post(`${base}/projects/:projectId/status`, routeOptions, async (request) => {
    const { owner, pane } = await paneOf(request);
    const projectId = param(request, "projectId", engineerProjectIdSchema);
    const input = parseBody(z.object({ status: z.enum(["READY", "QUEUED", "CANCELLED"]), reason: z.string().trim().min(1).max(500) }).strict(), request.body ?? {});
    if (input.status === "READY") assertMonitoringPerson(request, "Only the operator, signed in to Space, releases or retries an Engineer project.");
    const project = await service.setStatus(owner, projectId, input.status, { role: "OPERATOR", paneId: pane.id }, input.reason);
    await deps.audit(request, "engineer_copilot.project.status", projectId, { paneId: pane.id, status: input.status });
    return { project };
  });
  app.get(`${base}/projects/:projectId/events`, routeOptions, async (request) => {
    const { owner } = await paneOf(request);
    return { events: await service.events(owner, { projectId: param(request, "projectId", engineerProjectIdSchema) }) };
  });
  app.get(`${base}/projects`, routeOptions, async (request) => {
    const { owner } = await paneOf(request);
    const query = parseQuery(z.object({ status: engineerProjectStatusSchema.optional() }).strict(), request.query ?? {});
    return { projects: await service.projects(owner, query.status ? [query.status] : undefined) };
  });
  app.post(`${base}/questions/:questionId/answer`, routeOptions, async (request) => {
    const { owner, pane } = await paneOf(request);
    const questionId = param(request, "questionId", engineerEventIdSchema);
    const result = await service.answer(owner, questionId, parseBody(z.object({ answer: z.string().trim().min(1).max(2000) }).strict(), request.body ?? {}).answer, { role: "OPERATOR", paneId: pane.id });
    await deps.audit(request, "engineer_copilot.question.answer", questionId, { paneId: pane.id });
    return result;
  });
  app.get(`${base}/memory`, routeOptions, async (request) => {
    const { owner } = await paneOf(request);
    const query = parseQuery(z.object({ query: z.string().max(300).optional(), kind: engineerMemoryKindSchema.optional() }).strict(), request.query ?? {});
    return { memories: await service.recall(owner, { query: query.query ?? null, kinds: query.kind ? [query.kind] : undefined }) };
  });
  app.post(`${base}/memory`, routeOptions, async (request) => {
    const { owner, pane } = await paneOf(request);
    const memory = await service.remember(owner, parseBody(engineerMemoryCreateSchema, request.body ?? {}), "USER");
    await deps.audit(request, "engineer_copilot.memory.create", memory.id, { paneId: pane.id, kind: memory.kind });
    return { memory };
  });
  app.delete(`${base}/memory/:memoryId`, routeOptions, async (request) => {
    const { owner, pane } = await paneOf(request);
    const memoryId = param(request, "memoryId", engineerMemoryIdSchema);
    const result = await service.forget(owner, memoryId);
    await deps.audit(request, "engineer_copilot.memory.delete", memoryId, { paneId: pane.id });
    return result;
  });
}
