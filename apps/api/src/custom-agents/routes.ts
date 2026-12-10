import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { SpaceConflictError } from "@space/runtime";
import { createGatewayFallback, FREE_POOLS, GRANTED_POOLS } from "../gateway-fallback.js";
import { codexServiceRoot } from "../room-agent-model-resolver.js";
import { InMemoryCustomAgentRepository, PostgresCustomAgentRepository, type CustomAgentRepository } from "./repository.js";
import { createCustomAgentService, type CustomAgentService } from "./service.js";
import { CUSTOM_AGENT_PROMPT_MAX, type CustomAgentCatalog } from "./spec.js";
import { readFile } from "node:fs/promises";

declare module "fastify" {
  interface FastifyInstance { customAgents?: CustomAgentService }
}

export interface CustomAgentsWiring {
  databaseUrl: string | null | undefined;
  /** Tests pass an in-memory repository and their own model answer. */
  repository?: CustomAgentRepository;
  ask?: (system: string, user: string) => Promise<unknown>;
  gateway: { baseUrl: string | null; keyFile: string | null };
  catalog(): Promise<CustomAgentCatalog>;
  routeOptions: Record<string, unknown>;
  authenticatedOwner(request: FastifyRequest): Promise<string>;
  parseBody<TSchema extends z.ZodTypeAny>(schema: TSchema, body: unknown): z.infer<TSchema>;
  parseQuery<TSchema extends z.ZodTypeAny>(schema: TSchema, query: unknown): z.infer<TSchema>;
  audit(request: FastifyRequest, action: string, targetId: string | null, metadata?: Record<string, unknown>): Promise<void>;
}

const idParams = z.object({ id: z.string().regex(/^cagent:[A-Za-z0-9_-]{6,80}$/) }).strict();
const promptBody = z.object({ prompt: z.string().trim().min(1).max(CUSTOM_AGENT_PROMPT_MAX) }).strict();
const answerBody = z.object({ answers: z.string().trim().min(1).max(CUSTOM_AGENT_PROMPT_MAX) }).strict();
const approveBody = z.object({ spec: z.unknown().optional() }).strict();
const launchBody = z.object({ roomId: z.string().trim().min(1).max(160) }).strict();

/** Agents made from one prompt: create, answer, approve, open in a room, list and delete (the signed-in owner's own). */
export function registerCustomAgents(app: FastifyInstance, deps: CustomAgentsWiring): CustomAgentService {
  const repository = deps.repository ?? (deps.databaseUrl ? new PostgresCustomAgentRepository(deps.databaseUrl) : new InMemoryCustomAgentRepository());
  app.addHook("onClose", () => repository.dispose());
  const askGateway = createGatewayFallback();
  const ask = deps.ask ?? (async (system: string, user: string) => {
    const key = deps.gateway.keyFile ? (await readFile(deps.gateway.keyFile, "utf8").catch(() => "")).trim() : "";
    if (!deps.gateway.baseUrl || !key) throw new SpaceConflictError("Space Gateway is not configured: the agent generator has no model.");
    const { content } = await askGateway({ root: codexServiceRoot(deps.gateway.baseUrl), headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      pools: [...GRANTED_POOLS, ...FREE_POOLS], timeoutMs: 60_000, body: { messages: [{ role: "system", content: system }, { role: "user", content: user }] } });
    return content;
  });
  const service = createCustomAgentService({ repository, catalog: deps.catalog, ask });
  app.decorate("customAgents", service);
  const { routeOptions, parseBody, parseQuery, authenticatedOwner } = deps;
  const idOf = (request: FastifyRequest) => parseQuery(idParams, request.params).id;

  app.get("/api/custom-agents", routeOptions, async (request) => ({ data: await service.list(await authenticatedOwner(request)) }));
  app.post("/api/custom-agents", routeOptions, async (request) => {
    const owner = await authenticatedOwner(request);
    const agent = await service.create(owner, parseBody(promptBody, request.body ?? {}).prompt);
    await deps.audit(request, "custom_agent.create", agent.id, { status: agent.status });
    return { agent };
  });
  app.post("/api/custom-agents/:id/answer", routeOptions, async (request) => {
    const owner = await authenticatedOwner(request);
    const agent = await service.answer(owner, idOf(request), parseBody(answerBody, request.body ?? {}).answers);
    await deps.audit(request, "custom_agent.answer", agent.id, { status: agent.status });
    return { agent };
  });
  app.post("/api/custom-agents/:id/approve", routeOptions, async (request) => {
    const owner = await authenticatedOwner(request);
    const agent = await service.approve(owner, idOf(request), parseBody(approveBody, request.body ?? {}).spec);
    await deps.audit(request, "custom_agent.approve", agent.id, { runtime: agent.spec.runtime, skills: agent.spec.skills, tools: agent.spec.tools, autonomy: agent.spec.autonomy });
    return { agent };
  });
  app.post("/api/custom-agents/:id/launch", routeOptions, async (request) => {
    const owner = await authenticatedOwner(request);
    const { roomId } = parseBody(launchBody, request.body ?? {});
    // The pane route itself, with the caller's own session: its room access, runtime checks, events and audit apply unchanged.
    const result = await service.launch(owner, idOf(request), async (runtime) => {
      const { "content-length": _length, ...headers } = request.headers;
      const response = await app.inject({ method: "POST", url: `/api/rooms/${encodeURIComponent(roomId)}/panes`, headers: { ...headers, "content-type": "application/json" },
        remoteAddress: request.ip, payload: { panes: [{ mode: "TERMINAL", terminalRuntimeId: runtime }] } });
      const body = response.json() as { data?: Array<{ id: string }>; message?: string; error?: { message?: string } };
      if (response.statusCode >= 400 || !body.data?.[0]) throw new SpaceConflictError(`The pane did not open: ${body.error?.message ?? body.message ?? response.statusCode}.`);
      return body.data[0].id;
    });
    await deps.audit(request, "custom_agent.launch", result.agent.id, { roomId, paneId: result.paneId });
    return result;
  });
  app.delete("/api/custom-agents/:id", routeOptions, async (request) => {
    const owner = await authenticatedOwner(request);
    const id = idOf(request);
    await service.delete(owner, id);
    await deps.audit(request, "custom_agent.delete", id);
    return { deleted: true };
  });
  return service;
}
