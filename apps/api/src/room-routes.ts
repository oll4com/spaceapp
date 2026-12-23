import type {} from "./request-context.js";
import { execFile } from "./safe-child-process.js";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { isBrowserPane, isCliPane, operatorForce, operatorHands } from "./pane-guards.js";
import type { FastifyBaseLogger, FastifyInstance, RouteShorthandOptions } from "fastify";
import type { BrowserHostActorContext } from "@space/browser-host";
import {
  type AuthUser, createRoomInputSchema, MAX_ROOMS, paginationRequestSchema, roomLimitReached, type Pane, type PaneBrowserSession,
  type PaneCliSession, pickNextAvailableRoomName, reorderPanesInputSchema, reorderRoomsInputSchema, type Room,
  roomCliActivityResponseSchema, roomKindSchema, updatePaneLayoutInputSchema, updateRoomInputSchema, eventSchema, type Event
} from "@space/contracts";
import { makeSpaceId, nowIso, SpaceConflictError, type SpaceStore } from "@space/runtime";
import type { ActivityLogService } from "./activity-log.js";
import type { DashboardActivityDetail, DashboardStatus } from "./agents-dashboard.js";
import { operatorBrowserActor } from "./browser-actors.js";
import { isBrowserHostUnavailable } from "./browser-host-errors.js";
import type { BrowserSessionManagerWithHostHealth } from "./browser-host-proxy.js";
import {
  cleanupCliRenderAiRepository, cliRenderAiDescription, type createCliRenderAiController
} from "./cli-render-ai-proof.js";
import type { CliRuntimeVisibilityPolicy } from "./cli-runtime-visibility.js";
import type { CliTerminalManager } from "./cli-terminal.js";
import type { SpaceApiConfig } from "./config.js";
import { mayCreatePaneDirectory, resolveProjectEnsureTarget } from "./project-paths.js";
import { WORKTREES_ROOT } from "./worktrees/worktree-service.js";
import { recordAudit } from "./request-audit.js";
import { idParamSchema, parseBody, parseQuery } from "./route-parsing.js";
import type { YouTubeAccountStore } from "./youtube-accounts.js";
import type { YouTubePlaybackStore } from "./youtube-playback-state.js";

const execFileAsync = promisify(execFile);

export interface DashboardAgentsSample {
  data: Pane[];
  activity: Record<string, DashboardStatus>;
  details: Record<string, DashboardActivityDetail>;
  sampledAt: string;
}

/**
 * Room list, dashboard agents, CLI activity and room creation; the parent retains authentication, CSRF, errors and
 * rate limits.
 */
export function registerRoomListRoutes(app: FastifyInstance, options: {
  store: SpaceStore;
  activityLogService: ActivityLogService;
  cliRuntimeVisibility: CliRuntimeVisibilityPolicy;
  /** Open panes and their live activity, cached briefly and shared with the Room Agent. */
  readDashboardAgents: (roomId: string) => Promise<DashboardAgentsSample>;
  visibleCliRuntimeIds: () => Promise<string[]>;
  routeOptions: Pick<RouteShorthandOptions, "config">;
  assertRoomAccess: (roomId: string, user: AuthUser | null | undefined) => Promise<Room>;
  /** SPACE_AGENT_PANE_ENABLED: without agent panes a room created without initialPaneCount starts empty. */
  agentPaneEnabled: boolean;
  /** Rooms shared with a USER (multi-user), listed after their own. */
  sharedRooms?: (userId: string) => Promise<Room[]>;
}) {
  const { store, activityLogService, cliRuntimeVisibility, readDashboardAgents,
    visibleCliRuntimeIds, routeOptions: defaultRouteRateLimitOptions, assertRoomAccess, agentPaneEnabled, sharedRooms } = options;
  app.get("/api/rooms", defaultRouteRateLimitOptions, async (request) => {
    const page = parseQuery(paginationRequestSchema, request.query);
    const query = request.query as { all?: string; ownerUserId?: string } | undefined;
    const isUserRole = request.user?.role === "USER";
    const filterUserId = isUserRole
      ? request.user!.id
      : (query?.ownerUserId && query.ownerUserId !== "all"
          ? (query.ownerUserId === "me" ? request.user?.id ?? null : query.ownerUserId)
          : (query?.all === "false" ? request.user?.id ?? null : null));
    let rooms = await store.listRooms(filterUserId);
    if (rooms.length === 0 && request.user && (!filterUserId || filterUserId === request.user.id)) {
      if (store.ensureUserStarterRoom) {
        const starter = await store.ensureUserStarterRoom(request.user.id, request.user.email, request.requestIdForSpace);
        if (starter) {
          rooms = await store.listRooms(filterUserId);
        }
      }
    }
    if (isUserRole && sharedRooms) rooms = [...rooms, ...await sharedRooms(request.user!.id)];
    const start = (page.page - 1) * page.pageSize;
    return {
      data: rooms.slice(start, start + page.pageSize),
      pagination: {
        page: page.page,
        pageSize: page.pageSize,
        totalItems: rooms.length,
        totalPages: Math.ceil(rooms.length / page.pageSize)
      }
    };
  });
  app.get("/api/rooms/:id/dashboard-agents", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(idParamSchema, request.params);
    await assertRoomAccess(params.id, request.user);
    // sampledAt has no reader on the page and changed the body every 2.5 s, so a poll never got its 304 (poll-etag).
    const { sampledAt: _sampledAt, ...shown } = await readDashboardAgents(params.id);
    return shown;
  });
  app.get("/api/rooms/cli-activity", defaultRouteRateLimitOptions, async (request) => {
    const runtimeIds = await visibleCliRuntimeIds();
    const query = request.query as { all?: string; ownerUserId?: string } | undefined;
    const isUserRole = request.user?.role === "USER";
    const filterUserId = isUserRole
      ? request.user!.id
      : (query?.ownerUserId && query.ownerUserId !== "all"
          ? (query.ownerUserId === "me" ? request.user?.id ?? null : query.ownerUserId)
          : (query?.all === "false" ? request.user?.id ?? null : null));
    const [rooms, activity] = await Promise.all([
      store.listRooms(filterUserId),
      store.listRunningCliSessionCountsByRoom(runtimeIds)
    ]);
    const activityByRoomId = new Map(activity.map((item) => [
      item.roomId,
      item
    ]));
    return roomCliActivityResponseSchema.parse({
      data: rooms.map((room) => {
        const roomActivity = activityByRoomId.get(room.id);
        return {
          roomId: room.id,
          runningCliCount: roomActivity?.runningCliCount ?? 0,
          paneCount: roomActivity?.paneCount ?? 0,
          runtimeIds: roomActivity?.runtimeIds ?? [],
          paneModes: roomActivity?.paneModes ?? []
        };
      }),
      sampledAt: nowIso()
    });
  });
  app.post("/api/rooms", defaultRouteRateLimitOptions, async (request) => {
    const parsed = parseBody(createRoomInputSchema, request.body);
    // The contract default (4 agent panes) would open panes that cannot run on a public install (pilot F7).
    const omitted = (request.body as { initialPaneCount?: unknown } | null | undefined)?.initialPaneCount === undefined;
    const input = !agentPaneEnabled && omitted ? { ...parsed, initialPaneCount: 0 } : parsed;
    if (input.initialPaneCount > 0) await cliRuntimeVisibility.assertEnabled("cli:codex");
    const existingRooms = await store.listRooms(request.user?.id ?? null);
    const roomLimit = request.user ? (await store.getUserSettings(request.user.id)).roomLimit : MAX_ROOMS;
    if (roomLimitReached(existingRooms, roomLimit)) {
      throw new SpaceConflictError(`Maximum room limit of ${roomLimit} rooms reached. Test rooms do not count; change the limit in Settings → Workspace → Rooms.`);
    }
    const roomName = input.name?.trim() || pickNextAvailableRoomName(existingRooms.map((r) => r.name));
    const room = await store.createRoom({ ...input, name: roomName }, request.requestIdForSpace, request.user?.id ?? null);
    // Operator 19/12: the panes of a room the operator creates are theirs, so yellow (the store made them purple).
    if (input.initialPaneCount > 0 && operatorHands(request)) for (const pane of await store.listPanes(room.id)) await store.updatePane(pane.id, { categoryColor: "yellow" }, request.requestIdForSpace);
    await recordAudit(store, request, {
      action: "room.create",
      targetType: "room",
      targetId: room.id,
      metadata: { name: room.name, initialPaneCount: input.initialPaneCount }
    });
    await activityLogService.recordRoomCreate({
      roomId: room.id,
      actorUserId: request.user?.id ?? null,
      reason: input.reason,
      traceId: request.requestIdForSpace,
      metadata: { roomName: room.name, initialPaneCount: input.initialPaneCount }
    });
    return room;
  });
}

/** What deleting a room needs; the DELETE route and the proof-room sweep both pass it. */
export type RoomDeleteDeps = {
  config: SpaceApiConfig;
  store: SpaceStore;
  browserSessionManager: BrowserSessionManagerWithHostHealth;
  cliTerminalManager: Pick<CliTerminalManager, "detachSession">;
  cliRenderAi: Pick<ReturnType<typeof createCliRenderAiController>, "dispose">;
  youtubePlaybackStore: YouTubePlaybackStore;
  youtubeAccountStore: YouTubeAccountStore;
  browserAccountStore: YouTubeAccountStore;
  /** The pane close guard (pane-routes DELETE /api/panes/:id): a room whose pane may not close is not deleted, closed panes included (they reopen when due). */
  assertPaneMayClose?: (pane: Pane) => Promise<void>;
  publish?: (event: Event) => void;
  /** Φ1.4: each open pane's close chain runs before the room goes (its cards, plan steps and requests would be left behind otherwise). */
  closePaneWork?: { current: ((roomId: string, paneId: string) => Promise<void>) | null };
};

/** Deletes a room the one way: stop its browsers, delete it, drop proof state, audit room.delete, then detach its CLIs in the background. */
export async function deleteRoomWithTeardown(deps: RoomDeleteDeps, roomId: string, ctx: {
  traceId: string; actor: BrowserHostActorContext; proofStateUserId: string; log: FastifyBaseLogger; reason?: string; force?: boolean;
  audit: (input: { action: string; targetType: string; targetId: string; metadata: Record<string, unknown> }) => Promise<void>;
}): Promise<Room> {
  const { config, store, browserSessionManager, cliTerminalManager, cliRenderAi, youtubePlaybackStore, youtubeAccountStore, browserAccountStore } = deps;
  const panes = await store.listPanes(roomId, true, true);
  if (!ctx.force) for (const pane of panes) await deps.assertPaneMayClose?.(pane);
  const cliSessions: PaneCliSession[] = [];
  const browserSessions: PaneBrowserSession[] = [];
  for (const pane of panes) {
    if (isCliPane(pane)) {
      const active = await store.getActivePaneCliSession(pane.id);
      if (active) cliSessions.push(active);
    }
    if (isBrowserPane(pane)) {
      const active = await store.getActivePaneBrowserSession(pane.id);
      if (active) browserSessions.push(active);
    }
  }
  // The Unix host resolves stopPane against the stored active session. Stop
  // browsers before cascading room deletion removes that identity; otherwise
  // their Chrome processes keep consuming capacity until the host restarts.
  // A Browser Host that is down cannot stop them; the room still goes (operator 10/11 23:46 BKK) and the host's restart ends their Chrome.
  let browserStopSkippedHostDown = 0;
  await Promise.all(browserSessions.map((session) => browserSessionManager.stopPane(session.paneId, ctx.traceId, ctx.actor).catch((error: unknown) => {
    if (!isBrowserHostUnavailable(error)) throw error;
    browserStopSkippedHostDown += 1;
    ctx.log.warn({ err: error, roomId, paneId: session.paneId }, "browser session stop skipped during room delete: the Browser Host is unavailable");
  })));
  // Awaited, not published: the cascade deletes the panes, and the room's owner the chain reads, right after.
  for (const pane of panes.filter((entry) => !entry.isClosed)) {
    await deps.closePaneWork?.current?.(roomId, pane.id).catch((error: unknown) => ctx.log.warn({ err: error, roomId, paneId: pane.id }, "A deleted room's pane work could not end."));
  }
  const room = await store.deleteRoom(roomId);
  // Published, not stored: open room lists reload; a stored unknown type would break older code reading the events table.
  deps.publish?.(eventSchema.parse({ id: makeSpaceId("event"), roomId: null, paneId: null, turnId: null, workflowId: null,
    traceId: ctx.traceId, type: "ROOM_DELETED", message: "Room deleted.", payload: {}, createdAt: nowIso() }));
  if(room.description===cliRenderAiDescription)cliRenderAi.dispose(room.id);
  if (room.kind === "AGENT_PROOF") {
    await youtubePlaybackStore.removeProofState(`${ctx.proofStateUserId}:proof:${room.id}`);
    await youtubeAccountStore.removeProofState(`${ctx.proofStateUserId}:proof:${room.id}`);
    await browserAccountStore.removeProofState(`${ctx.proofStateUserId}:proof:${room.id}`);
  }
  await ctx.audit({
    action: "room.delete",
    targetType: "room",
    targetId: room.id,
    metadata: {
      name: room.name,
      paneCap: room.paneCap,
      interruptedCliSessions: cliSessions.length,
      closedBrowserSessions: browserSessions.length - browserStopSkippedHostDown,
      browserStopSkippedHostDown,
      deferredTeardown: cliSessions.length,
      ...(ctx.reason ? { reason: ctx.reason } : {})
    }
  });
  void (async () => {
    try {
      const settled = await Promise.allSettled(cliSessions.map((session) => cliTerminalManager.detachSession(session)));
      const failed = settled.filter((entry) => entry.status === "rejected").length;
      if(!failed&&room.description===cliRenderAiDescription)await cleanupCliRenderAiRepository(config.browserEvidenceArtifactRoot,room.id);
      ctx.log.info(
        { roomId: room.id, cliSessions: cliSessions.length, browserSessions: browserSessions.length, failedTeardown: failed },
        "room delete background teardown completed"
      );
    } catch (error) {
      ctx.log.error({ err: error, roomId: room.id }, "room delete background teardown failed");
    }
  })();
  return room;
}

/**
 * Room ordering, settings, project folders, pane layout, deletion and agent history; the parent retains
 * authentication, CSRF, errors and rate limits.
 */
export function registerRoomManagementRoutes(app: FastifyInstance, options: {
  config: SpaceApiConfig;
  store: SpaceStore;
  browserSessionManager: BrowserSessionManagerWithHostHealth;
  cliTerminalManager: CliTerminalManager;
  routeOptions: Pick<RouteShorthandOptions, "config">;
  assertRoomAccess: (roomId: string, user: AuthUser | null | undefined) => Promise<Room>;
  cliRenderAi: ReturnType<typeof createCliRenderAiController>;
  youtubePlaybackStore: YouTubePlaybackStore;
  youtubeAccountStore: YouTubeAccountStore;
  browserAccountStore: YouTubeAccountStore;
  assertPaneMayClose?: (pane: Pane) => Promise<void>;
  publish?: (event: Event) => void;
  closePaneWork?: { current: ((roomId: string, paneId: string) => Promise<void>) | null };
  /** An urgent line in the room owner's Nous inbox (its turn starts within seconds). */
  nousNotice?: (owner: string, key: string, line: string) => Promise<void>;
}) {
  const { config, store, routeOptions: defaultRouteRateLimitOptions, assertRoomAccess } = options;
  app.post("/api/rooms/reorder", defaultRouteRateLimitOptions, async (request) => {
    const input = parseBody(reorderRoomsInputSchema, request.body);
    return store.reorderRooms(input.roomIds, request.requestIdForSpace);
  });
  app.post("/api/rooms/:id/panes/reorder", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(idParamSchema, request.params);
    await assertRoomAccess(params.id, request.user);
    const input = parseBody(reorderPanesInputSchema, request.body);
    const panes = await store.reorderPanes(params.id, input.paneIds, request.requestIdForSpace);
    await recordAudit(store, request, {
      action: "room.panes.reorder",
      targetType: "room",
      targetId: params.id,
      metadata: { paneCount: panes.length }
    });
    return panes;
  });
  app.patch("/api/rooms/:id", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(idParamSchema, request.params);
    const before = await assertRoomAccess(params.id, request.user);
    const input = parseBody(updateRoomInputSchema, request.body);
    if (typeof input.projectPath === "string") {
      const trimmed = input.projectPath.trim();
      // A missing project directory is created only where pane creation may create one
      // (SEC-009 policy): never in system trees, shared parents or the live installation.
      if (trimmed && !existsSync(trimmed) && await mayCreatePaneDirectory({
        cwd: trimmed, role: request.user?.role, projectsRoot: config.projectsRoot, installRoot: config.installRoot, worktreesRoot: WORKTREES_ROOT
      })) {
        try {
          await mkdir(trimmed, { recursive: true, mode: 0o775 });
        } catch (err) {
          request.log.warn({ err, dir: trimmed }, "Failed to auto-create room project directory");
        }
      }
    }
    const room = await store.updateRoom(params.id, input, request.requestIdForSpace);
    await recordAudit(store, request, {
      action: "room.update",
      targetType: "room",
      targetId: room.id,
      metadata: { name: room.name }
    });
    // Operator 22/11: turning "Keep Nous out" off hands the room straight back to Nous, which reviews everything open there at once.
    if (before.nousExcluded && !room.nousExcluded && room.ownerUserId) {
      await options.nousNotice?.(room.ownerUserId, `room-nous-back:${room.id}`, `The operator just turned "Keep Nous out" off for room "${room.name}" (${room.id}): `
        + "it is yours again. Take it back now: read every pane there (working, waiting, finished, stuck), its open plans and steps, Needs you cards, "
        + "decisions, queue tickets and unfinished tasks; act on what needs doing and tell the operator in the chat what you found open and what you do about it.")
        .catch((error: unknown) => request.log.warn({ err: error, roomId: room.id }, "Nous room hand-back notice failed"));
    }
    return room;
  });
  app.post("/api/projects/ensure", defaultRouteRateLimitOptions, async (request, reply) => {
    const body = (request.body ?? {}) as { name?: unknown; path?: unknown };
    const target = await resolveProjectEnsureTarget({
      name: body.name,
      path: body.path,
      role: request.user?.role,
      projectsRoot: config.projectsRoot,
      installRoot: config.installRoot
    });
    if (!target.ok) {
      return reply.status(target.status).send({ ok: false, error: target.error, code: target.code });
    }
    const targetPath = target.path;
    try {
      await mkdir(targetPath, { recursive: true, mode: 0o775 });
      try {
        if (!existsSync(join(targetPath, ".git"))) {
          await execFileAsync("git", ["init", "-b", "main", targetPath]);
        }
      } catch (gitErr) {
        request.log.warn({ err: gitErr, targetPath }, "Failed to auto-init git in project directory");
      }
      return reply.send({ ok: true, path: targetPath, name: target.name });
    } catch (err) {
      request.log.error({ err, targetPath }, "Failed to ensure project directory");
      return reply.status(500).send({ ok: false, error: `Failed to create directory: ${(err as Error)?.message || String(err)}` });
    }
  });
  app.put("/api/rooms/:id/pane-layout", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(idParamSchema, request.params);
    await assertRoomAccess(params.id, request.user);
    const input = parseBody(updatePaneLayoutInputSchema, request.body);
    const result = await store.updateRoomPaneLayout(params.id, input, request.requestIdForSpace);
    await recordAudit(store, request, {
      action: "room.pane-layout.update",
      targetType: "room",
      targetId: result.room.id,
      metadata: {
        paneLayoutColumns: input.paneLayoutColumns,
        paneLayoutHeight: input.paneLayoutHeight,
        paneCount: result.panes.length
      }
    });
    return result;
  });
  app.delete("/api/rooms/:id", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(idParamSchema, request.params);
    await assertRoomAccess(params.id, request.user);
    // ?kind=AGENT_PROOF: agents delete only their proof rooms, never an operator room by a wrong id.
    const expected = (request.query as { kind?: unknown } | undefined)?.kind;
    if (expected !== undefined && (await store.getRoom(params.id)).kind !== roomKindSchema.parse(expected)) throw new SpaceConflictError("The room is not of the expected kind.");
    const room = await deleteRoomWithTeardown(options, params.id, {
      traceId: request.requestIdForSpace, actor: operatorBrowserActor(request), proofStateUserId: request.user!.id, log: request.log, force: operatorForce(request),
      audit: (input) => recordAudit(store, request, input)
    });
    return { ok: true, roomId: room.id };
  });
  app.get("/api/rooms/:id/agent-history", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(idParamSchema, request.params);
    const { page, pageSize } = parseQuery(paginationRequestSchema, { pageSize: 100, ...(request.query as Record<string, unknown> | undefined) });
    await store.getRoom(params.id);
    const history = [...(await store.listSpaceAgentHistory(params.id)), ...(await store.listAgentPaneHistory(params.id))]
      .sort((left, right) => String(right.updatedAt ?? "").localeCompare(String(left.updatedAt ?? "")));
    // Every session of the room, paged (until 31/10 only the newest 100).
    return {
      data: history.slice((page - 1) * pageSize, page * pageSize),
      pagination: {
        page,
        pageSize,
        totalItems: history.length,
        totalPages: Math.ceil(history.length / pageSize)
      }
    };
  });
}
