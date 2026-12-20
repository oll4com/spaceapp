import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { acceptLanguages, notificationIdSchema, notificationListQuerySchema, pushDeviceIdSchema, pushDeviceRegistrationSchema, pushDeviceRemovalSchema, pushDeviceTokenSchema } from "@space/contracts";
import { SpaceNotFoundError } from "@space/runtime";
import { logNeedsYou } from "./needs-you-log.js";
import type { NotificationService } from "./service.js";

export interface NotificationRouteDependencies {
  routeOptions: Record<string, unknown>;
  authenticatedOwner(request: FastifyRequest): Promise<string>;
  parseBody<TSchema extends z.ZodTypeAny>(schema: TSchema, body: unknown): z.infer<TSchema>;
  parseQuery<TSchema extends z.ZodTypeAny>(schema: TSchema, query: unknown): z.infer<TSchema>;
}

const idParams = z.object({ id: notificationIdSchema }).strict();
const dossierQuery = z.object({ cursor: z.string().regex(/^\d{1,9}$/).optional() }).strict();
const readAllBody = z.object({ id: notificationIdSchema.optional() }).strict();
const focusLogValue = z.union([z.string().max(2000), z.number(), z.boolean(), z.null(), z.array(z.string().max(500)).max(12)]);
const focusLogBody = z.object({
  event: z.enum(["SHOWN", "CLICK", "ANSWERED", "BACK", "ENDED", "GO", "ERROR"]),
  notificationId: notificationIdSchema.nullable(),
  // Technical bound: what one bar shows fits in 30 fields; a client sending more is refused, never cut.
  fields: z.record(z.string().regex(/^[A-Za-z]{1,40}$/), focusLogValue).refine((value) => Object.keys(value).length <= 30, "At most 30 fields.")
}).strict();

/** The owner's notifications: list, what waits, read / acknowledge, and a test notification for the settings card. */
export function registerNotificationRoutes(app: FastifyInstance, service: NotificationService, deps: NotificationRouteDependencies): void {
  const { routeOptions, parseBody, parseQuery } = deps;

  app.get("/api/notifications", routeOptions, async (request) => {
    const owner = await deps.authenticatedOwner(request);
    const raw = (request.query ?? {}) as Record<string, string | undefined>;
    const query = parseQuery(notificationListQuerySchema, { ...raw, ...(raw.limit !== undefined ? { limit: Number(raw.limit) } : {}) });
    return { notifications: await service.list(owner, query, acceptLanguages(request.headers["accept-language"])) };
  });

  app.get("/api/notifications/pending", routeOptions, async (request) => {
    const owner = await deps.authenticatedOwner(request);
    return service.pending(owner);
  });

  app.post("/api/notifications/read-all", routeOptions, async (request) => {
    const owner = await deps.authenticatedOwner(request);
    // `id`: one card's Mark read; a needs-you card leaves the unread counts and still waits, never acknowledged (operator 17/11 14:04 BKK).
    const { id } = parseBody(readAllBody, request.body ?? {});
    return { read: await service.readAll(owner, id) };
  });

  app.post("/api/notifications/test", routeOptions, async (request) => {
    const owner = await deps.authenticatedOwner(request);
    const notification = await service.raise({ ownerUserId: owner, roomId: null, paneId: null, source: "SYSTEM", kind: "TEST", severity: "ATTENTION",
      title: "Test notification", body: "This is how Space notifies you. You can turn each channel on or off in Settings → Notifications.", link: {}, dedupeKey: null, payload: {}, telegram: null });
    return { notification };
  });

  // The visit bar's test message (operator 13/12, `nous-focus-preview`): a sample card, or `id` (one of the owner's cards) as it would show there.
  app.post("/api/notifications/focus-preview", routeOptions, async (request) => {
    const owner = await deps.authenticatedOwner(request);
    const { id } = parseBody(readAllBody, request.body ?? {});
    if (id && !await service.get(owner, id)) throw new SpaceNotFoundError(`Notification ${id} was not found.`);
    service.previewFocusBar(owner, id ?? null);
    return { sent: true };
  });

  // Operator 13/12: the visit bar's every showing (with what it showed), click and outcome, one BAR_* line each in the Needs you log.
  app.post("/api/notifications/focus-log", routeOptions, async (request) => {
    const owner = await deps.authenticatedOwner(request);
    const { event, notificationId, fields } = parseBody(focusLogBody, request.body);
    await logNeedsYou(`BAR_${event}`, { ...fields, owner, notificationId });
    return { logged: true };
  });

  // The Android app's FCM token: registered while "Push notifications on this device" is on; `available` says whether this server can push.
  app.post("/api/notifications/push-devices", routeOptions, async (request) => {
    const owner = await deps.authenticatedOwner(request);
    await service.registerPushDevice(owner, parseBody(pushDeviceRegistrationSchema, request.body));
    return { registered: true, available: service.pushAvailable() };
  });
  app.delete("/api/notifications/push-devices", routeOptions, async (request) => {
    const owner = await deps.authenticatedOwner(request);
    return { removed: await service.removePushDevice(owner, parseBody(pushDeviceRemovalSchema, request.body).token) };
  });
  // The user's own push devices (Settings › Notifications); a phone sends its token in X-Space-Push-Token to be marked current.
  app.get("/api/notifications/push-devices", routeOptions, async (request) => {
    const owner = await deps.authenticatedOwner(request);
    const current = pushDeviceTokenSchema.safeParse(request.headers["x-space-push-token"]);
    return await service.listPushDevices(owner, current.success ? current.data : null);
  });
  app.delete("/api/notifications/push-devices/:id", routeOptions, async (request) => {
    const owner = await deps.authenticatedOwner(request);
    const { id } = parseQuery(z.object({ id: pushDeviceIdSchema }), request.params);
    if (!await service.removePushDeviceById(owner, id)) throw new SpaceNotFoundError(`Push device ${id} was not found.`);
    return { removed: true };
  });

  // One record by id: what a native notification tap carries back into the app.
  app.get("/api/notifications/:id", routeOptions, async (request) => {
    const owner = await deps.authenticatedOwner(request);
    const params = parseQuery(idParams, request.params);
    // Nous names cards by a short id (`notification:69323f1d`) in its answers; the card it names is read here too (NousCardRef).
    const notification = await service.get(owner, params.id) ?? await service.byShortId(owner, params.id);
    if (!notification) throw new SpaceNotFoundError(`Notification ${params.id} was not found.`);
    return { notification };
  });
  // Show everything on a needs-you card (plan clipboard:wPbwNNNHg2q7 stage 3): read now, the owner's card only; `cursor` pages its history.
  app.get("/api/notifications/:id/dossier", routeOptions, async (request) => {
    const owner = await deps.authenticatedOwner(request);
    const params = parseQuery(idParams, request.params);
    const { cursor } = parseQuery(dossierQuery, request.query ?? {});
    const dossier = await service.dossier(owner, params.id, cursor ?? null);
    if (!dossier) throw new SpaceNotFoundError(`Notification ${params.id} was not found.`);
    return { dossier };
  });
  for (const status of ["read", "ack"] as const) {
    app.post(`/api/notifications/:id/${status}`, routeOptions, async (request) => {
      const owner = await deps.authenticatedOwner(request);
      const params = parseQuery(idParams, request.params);
      const notification = await service.setStatus(owner, params.id, status === "read" ? "READ" : "ACKED");
      if (!notification) throw new SpaceNotFoundError(`Notification ${params.id} was not found.`);
      return { notification };
    });
  }
}
