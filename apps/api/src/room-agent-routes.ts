import type {} from "./request-context.js";
import type { FastifyInstance, RouteShorthandOptions } from "fastify";
import { z } from "zod";
import type { RoomAgentEvent, RoomAgentSession } from "@space/contracts";
import type { RoomAgentMonitorRepository } from "@space/db";
import { SpaceConflictError, SpaceNotFoundError, type SpaceStore } from "@space/runtime";
import { recordAudit } from "./request-audit.js";
import type { RoomAgentService } from "./room-agent.js";
import { idParamSchema, parseBody, parseQuery } from "./route-parsing.js";
import { handsCountsIn, hasWaitingEvents, markSentToNous, roomsSentToNous, withoutNousRooms } from "./room-agent-event-routing.js";

/**
 * The Room Agent's feed: what the room monitor saw, its switches, answers and dismissals; the parent retains
 * authentication, CSRF, errors and rate limits.
 */
export function registerRoomAgentRoutes(app: FastifyInstance, options: {
  store: SpaceStore;
  roomAgentService: RoomAgentService;
  routeOptions: Pick<RouteShorthandOptions, "config">;
  /** Room monitor switch and feed acknowledgements. */
  monitor?: {
    repository: Pick<RoomAgentMonitorRepository, "listEvents" | "setMonitorEnabled" | "setAutopilotEnabled" | "monitorEnabled" | "getEvent" | "updateEvent" | "ackFinished" | "pendingCounts" | "latestPending">;
    forget(roomId: string): void;
    /** While the owner's Nous works on their behalf the monitor events are its own (room-agent-event-routing.ts). */
    sentToNous?(roomId: string): Promise<boolean>;
    changed(event: RoomAgentEvent): Promise<void>;
    /** Sends the operator's answer (or Escape to decline) to the question an event is about. */
    answer(event: RoomAgentEvent, input: { answer?: string; submit: boolean; decline: boolean }): Promise<void>;
  };
}) {
  const { store, roomAgentService, routeOptions: defaultRouteRateLimitOptions } = options;
  const withNous = async (session: RoomAgentSession): Promise<RoomAgentSession> =>
    hasWaitingEvents(session) && await options.monitor?.sentToNous?.(session.roomId) ? markSentToNous(session) : session;
  app.get("/api/rooms/:id/room-agent", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(idParamSchema, request.params);
    const query = parseQuery(z.object({ events: z.coerce.number().int().min(1).optional() }), request.query);
    return withNous(await roomAgentService.load(params.id, query.events));
  });
  app.patch("/api/rooms/:id/room-agent/monitor", defaultRouteRateLimitOptions, async (request) => {
    if (!options.monitor) throw new SpaceConflictError("The room monitor is unavailable.");
    if (!request.user || request.user.role !== "ADMIN" || request.user.automationScope) throw new SpaceConflictError("Only an authenticated operator may switch the room monitor.");
    const params = parseQuery(idParamSchema, request.params);
    const input = parseBody(z.object({ enabled: z.boolean().optional(), autopilot: z.boolean().optional() }).strict()
      .refine((value) => value.enabled !== undefined || value.autopilot !== undefined, "Provide enabled or autopilot."), request.body);
    await store.getRoom(params.id);
    if (input.enabled !== undefined) {
      await options.monitor.repository.setMonitorEnabled(params.id, input.enabled);
      options.monitor.forget(params.id);
    }
    if (input.autopilot !== undefined) await options.monitor.repository.setAutopilotEnabled(params.id, input.autopilot);
    await recordAudit(store, request, { action: "room.agent.monitor", targetType: "room", targetId: params.id, metadata: input });
    return withNous(await roomAgentService.load(params.id));
  });
  // Every event as stored, without the dock's paging: what the Room Agent saw and decided (read only, for agents too).
  app.get("/api/rooms/:id/room-agent/events", defaultRouteRateLimitOptions, async (request) => {
    if (!options.monitor) return { events: [] };
    const params = parseQuery(idParamSchema, request.params);
    // Every event the monitor keeps (30 days) unless a caller asks for fewer (until 31/10 50 by default, 200 at most).
    const query = parseQuery(z.object({ limit: z.coerce.number().int().min(1).optional() }), request.query);
    return { events: await options.monitor.repository.listEvents(params.id, query.limit ? { limit: query.limit } : {}) };
  });
  app.post("/api/rooms/:id/room-agent/events/:eventId/ack", defaultRouteRateLimitOptions, async (request) => {
    if (!options.monitor) throw new SpaceConflictError("The room monitor is unavailable.");
    const params = parseQuery(z.object({ id: z.string().min(1), eventId: z.string().min(1).max(200) }), request.params);
    const input = parseBody(z.object({ allFinished: z.boolean().default(false) }).strict(), request.body ?? {});
    const event = await options.monitor.repository.getEvent(params.eventId);
    if (!event || event.roomId !== params.id) throw new SpaceNotFoundError("Room Agent event was not found.");
    const updated = await options.monitor.repository.updateEvent(event.eventId, { status: "ACKED" }, ["OPEN", "ESCALATED", "HANDLED", "RESOLVED"]);
    // A "finished" card stands for its pane's earlier ones too, so they leave with it.
    if (event.kind === "FINISHED") await options.monitor.repository.ackFinished(event, input.allFinished);
    if (updated) await options.monitor.changed(updated);
    return withNous(await roomAgentService.load(params.id));
  });
  app.post("/api/rooms/:id/room-agent/events/:eventId/answer", defaultRouteRateLimitOptions, async (request) => {
    if (!options.monitor) throw new SpaceConflictError("The room monitor is unavailable.");
    if (!request.user || request.user.role !== "ADMIN" || request.user.automationScope) throw new SpaceConflictError("Only an authenticated operator may answer a pane.");
    const params = parseQuery(z.object({ id: z.string().min(1), eventId: z.string().min(1).max(200) }), request.params);
    const input = parseBody(z.object({
      // eslint-disable-next-line no-control-regex -- rejects control characters on purpose
      answer: z.string().max(2000).regex(/^[^\x00-\x08\x0b-\x1f\x7f]*$/).optional(),
      submit: z.boolean().default(true),
      decline: z.boolean().default(false)
    }).strict().refine((value) => value.decline || (value.answer !== undefined && value.answer.trim() !== ""), "Provide an answer or decline."), request.body);
    const event = await options.monitor.repository.getEvent(params.eventId);
    if (!event || event.roomId !== params.id) throw new SpaceNotFoundError("Room Agent event was not found.");
    if (!event.paneId) throw new SpaceConflictError("This event has no pane to answer.");
    if (event.status !== "OPEN" && event.status !== "ESCALATED") throw new SpaceConflictError("This question was already handled.");
    await options.monitor.answer(event, input);
    const decision = input.decline ? "You declined in the Room Agent." : `You answered "${input.answer!.trim().slice(0, 80)}" in the Room Agent.`;
    const updated = await options.monitor.repository.updateEvent(event.eventId, { status: "HANDLED", decision, outcome: "OPERATOR" }, ["OPEN", "ESCALATED"]);
    if (updated) await options.monitor.changed(updated);
    await recordAudit(store, request, { action: "room.agent.event.answer", targetType: "room", targetId: params.id,
      metadata: { eventId: event.eventId, paneId: event.paneId, decline: input.decline } });
    return withNous(await roomAgentService.load(params.id));
  });
  app.get("/api/room-agent/pending", defaultRouteRateLimitOptions, async (request) => {
    if (!options.monitor) return { rooms: {}, latest: [] };
    const listed = await store.listRooms(request.user?.role === "USER" ? request.user.id : undefined);
    const rooms = listed.map((room) => room.id);
    const [allCounts, allLatest] = await Promise.all([options.monitor.repository.pendingCounts(rooms), options.monitor.repository.latestPending(rooms, 10)]);
    const toNous = await roomsSentToNous(Object.keys(allCounts), options.monitor.sentToNous);
    const { counts, latest } = withoutNousRooms(allCounts, allLatest, toNous, await handsCountsIn(toNous, (roomId, query) => options.monitor!.repository.listEvents(roomId, query)));
    // Live says which room an announcement comes from; the operator may be in another one.
    const roomNames = Object.fromEntries(listed.filter((room) => latest.some((event) => event.roomId === room.id)).map((room) => [room.id, room.name]));
    return { rooms: counts, latest, roomNames };
  });
  app.delete("/api/rooms/:id/room-agent/transcript", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(idParamSchema, request.params);
    const session = await roomAgentService.clearTranscript(params.id, request.requestIdForSpace);
    await recordAudit(store, request, {
      action: "room.agent.transcript.clear",
      targetType: "room",
      targetId: params.id
    });
    return withNous(session);
  });
}
