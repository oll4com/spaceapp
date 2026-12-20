import { randomBytes, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest, RouteShorthandOptions } from "fastify";
import { z } from "zod";
import { cliAccountProfileIdSchema, type BrowserRuntimeInput } from "@space/contracts";
import { SpaceFeatureDisabledError, type SpaceStore } from "@space/runtime";
import { createBrowserLiveSender } from "../browser-live-sender.js";
import type { BrowserSessionManager } from "../browser-sessions.js";
import { sendApiError } from "../http-errors.js";
import type { AuditRecorder } from "../request-audit.js";
import { parseQuery } from "../route-parsing.js";
import { youtubeAccountProfileKey } from "../youtube-accounts.js";
import type { GatewayAdminService } from "./gateway-service.js";

const verifyIdSchema = z.string().regex(/^gw_verify_[a-f0-9]{24}$/);
const verifyParamsSchema = z.object({ verifyId: verifyIdSchema }).strict();
const streamQuerySchema = z.object({ token: z.string().min(16).max(200) }).strict();

const verifyInputBodySchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("KEY"),
    eventType: z.enum(["keyDown", "keyUp", "rawKeyDown", "char"]),
    key: z.string().min(1).max(120),
    code: z.string().max(120).optional(),
    text: z.string().max(4000).optional(),
    modifiers: z.number().int().min(0).max(15).optional()
  }).strict(),
  z.object({
    type: z.literal("POINTER"),
    eventType: z.enum(["mouseMoved", "mousePressed", "mouseReleased", "mouseWheel"]),
    x: z.number().min(0).max(10000),
    y: z.number().min(0).max(10000),
    button: z.enum(["none", "left", "middle", "right", "back", "forward"]).optional(),
    clickCount: z.number().int().min(0).max(4).optional(),
    deltaX: z.number().min(-10000).max(10000).optional(),
    deltaY: z.number().min(-10000).max(10000).optional(),
    modifiers: z.number().int().min(0).max(15).optional()
  }).strict(),
  z.object({
    type: z.literal("TOUCH"),
    eventType: z.enum(["touchStart", "touchMove", "touchEnd", "touchCancel"]),
    touchPoints: z.array(z.object({
      x: z.number().min(0).max(10000),
      y: z.number().min(0).max(10000),
      id: z.number().int().min(0).max(64).optional(),
      force: z.number().min(0).max(1).optional()
    }).strict()).min(1).max(10),
    modifiers: z.number().int().min(0).max(15).optional()
  }).strict()
]);

interface VerifyFlow {
  verifyId: string;
  accountId: string;
  sessionId: string;
  userId: string;
  token: string;
  expiresAt: number;
  refreshed: boolean;
}

const FLOW_TTL_MS = 15 * 60_000;

function sameSecret(presented: string, expected: string): boolean {
  const a = Buffer.from(presented);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Interactive browser verification for Antigravity gateway accounts (`VALIDATION_REQUIRED`).
 * Runs an isolated Browser Host tab using the account's persistent Google/CLI profile and
 * streams it into Space Gateway until verification completes.
 */
export function registerGatewayVerifyRoutes(app: FastifyInstance, options: {
  service: Pick<GatewayAdminService, "gatewayAdmin" | "accountProfileHint">;
  browserSessionManager?: Pick<BrowserSessionManager, "verifyStart" | "verifyStatus" | "verifyInput" | "verifyStop" | "startFrameStream">;
  store?: Pick<SpaceStore, "listGoogleAccounts" | "getCliAccountProfile">;
  accountIdSchema: z.ZodString;
  requireAdmin: (request: FastifyRequest, reply: FastifyReply) => boolean;
  relay: (reply: FastifyReply, result: { status: number; body: unknown }) => Promise<FastifyReply> | FastifyReply;
  accountsChanged: () => void;
  recordAudit: AuditRecorder;
  routeOptions: Pick<RouteShorthandOptions, "config">;
  writeOptions: Pick<RouteShorthandOptions, "config">;
  websocketRouteOptions?: Pick<RouteShorthandOptions, "config"> & { websocket: true };
}) {
  const { service, browserSessionManager, store, accountIdSchema, requireAdmin, relay, accountsChanged, recordAudit, routeOptions, writeOptions } = options;
  const accountParamsSchema = z.object({ accountId: accountIdSchema }).strict();
  const flows = new Map<string, VerifyFlow>();

  const prune = () => {
    const now = Date.now();
    for (const [id, flow] of flows) {
      if (flow.expiresAt <= now) flows.delete(id);
    }
  };

  const ownedFlow = (verifyId: string, userId: string | undefined) => {
    prune();
    const flow = flows.get(verifyId);
    if (!flow || !userId || flow.userId !== userId) return null;
    return flow;
  };

  async function resolveBrowserProfile(userId: string, accountId: string, email: string | null) {
    if (email && store?.listGoogleAccounts) {
      const normalized = email.trim().toLowerCase();
      const matched = (await Promise.resolve().then(() => store.listGoogleAccounts(userId)).catch(() => []))
        .find((item) => item.email.trim().toLowerCase() === normalized);
      if (matched) return { googleAccount: { ownerUserId: userId, accountId: matched.id } };
    }
    const hint = await service.accountProfileHint?.(accountId).catch(() => null);
    const sourceRef = hint?.sourceRef ?? null;
    if (sourceRef && cliAccountProfileIdSchema.safeParse(sourceRef).success && store?.getCliAccountProfile) {
      const exists = await Promise.resolve().then(() => store.getCliAccountProfile("cli:gemini", sourceRef)).catch(() => null);
      const key = exists ? youtubeAccountProfileKey(userId, sourceRef) : undefined;
      if (key) return { sharedProfileKey: key };
    }
    return { gatewayAccountId: accountId };
  }

  async function finalizeVerifiedAccount(flow: VerifyFlow): Promise<void> {
    if (!flow.refreshed) {
      flow.refreshed = true;
      await service.gatewayAdmin(`/__space-gateway/admin/accounts/${flow.accountId}/usage`).catch(() => undefined);
      await service.gatewayAdmin(`/__space-gateway/admin/accounts/${flow.accountId}/test`, {}).catch(() => undefined);
      accountsChanged();
    }
    await browserSessionManager?.verifyStop?.(flow.sessionId, `gw-verify-done:${flow.verifyId}`).catch(() => undefined);
    flows.delete(flow.verifyId);
  }

  app.post("/api/admin/gateway/accounts/:accountId/verify/start", writeOptions, async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;
    const { accountId } = accountParamsSchema.parse(request.params);
    const userId = request.user?.id;
    if (!userId) return sendApiError(reply, 401, "UNAUTHENTICATED", "Sign in required.");

    const urlResult = await service.gatewayAdmin(`/__space-gateway/admin/accounts/${accountId}/verify-url`);
    if (urlResult.status >= 400) return relay(reply, urlResult);

    const payload = urlResult.body as { verifyRequired?: boolean; validationUrl?: string | null; message?: string | null; email?: string | null } | null;
    if (!payload?.verifyRequired) {
      accountsChanged();
      return { status: "ALREADY_VERIFIED" as const };
    }
    if (!payload.validationUrl) {
      return { status: "NO_VALIDATION_URL" as const, message: payload.message ?? null };
    }
    if (!browserSessionManager?.verifyStart) {
      return { status: "BROWSER_UNAVAILABLE" as const, validationUrl: payload.validationUrl, message: payload.message ?? null };
    }

    const profile = await resolveBrowserProfile(userId, accountId, payload.email ?? null);
    let started;
    try {
      started = await browserSessionManager.verifyStart(
        { profile, targetUrl: payload.validationUrl, traceId: request.requestIdForSpace },
        { holderType: "OPERATOR", holderId: userId }
      );
    } catch (error) {
      if (error instanceof SpaceFeatureDisabledError) {
        return { status: "BROWSER_UNAVAILABLE" as const, validationUrl: payload.validationUrl, message: error.message };
      }
      throw error;
    }
    const verifyId = `gw_verify_${randomBytes(12).toString("hex")}`;
    const token = randomBytes(24).toString("base64url");
    flows.set(verifyId, {
      verifyId,
      accountId,
      sessionId: started.sessionId,
      userId,
      token,
      expiresAt: Date.now() + FLOW_TTL_MS,
      refreshed: false
    });
    await recordAudit(request, {
      action: "admin.gateway.account.verify_start",
      targetType: "gateway_account",
      targetId: accountId,
      metadata: { verifyId }
    });
    return {
      status: "STARTED" as const,
      verifyId,
      sessionId: started.sessionId,
      token,
      viewport: started.viewport,
      currentUrl: started.currentUrl,
      validationUrl: payload.validationUrl,
      message: payload.message ?? null
    };
  });

  app.get("/api/admin/gateway/verify/:verifyId/status", routeOptions, async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;
    const { verifyId } = verifyParamsSchema.parse(request.params);
    const flow = ownedFlow(verifyId, request.user?.id);
    if (!flow) return sendApiError(reply, 404, "VERIFY_SESSION_NOT_FOUND", "Verification session not found.");
    if (!browserSessionManager?.verifyStatus) return sendApiError(reply, 503, "BROWSER_HOST_UNAVAILABLE", "Browser verification is unavailable.");

    const status = await browserSessionManager.verifyStatus(flow.sessionId).catch(() => null);
    if (!status) {
      flows.delete(verifyId);
      return { verifyId, accountId: flow.accountId, active: false, currentUrl: null, completed: flow.refreshed, refreshed: flow.refreshed };
    }
    if (status.completed) await finalizeVerifiedAccount(flow);
    return {
      verifyId,
      accountId: flow.accountId,
      active: !status.completed && status.active,
      currentUrl: status.currentUrl,
      completed: status.completed,
      refreshed: flow.refreshed
    };
  });

  app.post("/api/admin/gateway/verify/:verifyId/input", routeOptions, async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;
    const { verifyId } = verifyParamsSchema.parse(request.params);
    const flow = ownedFlow(verifyId, request.user?.id);
    if (!flow) return sendApiError(reply, 404, "VERIFY_SESSION_NOT_FOUND", "Verification session not found.");
    if (!browserSessionManager?.verifyInput) return sendApiError(reply, 503, "BROWSER_HOST_UNAVAILABLE", "Browser verification is unavailable.");
    const parsed = verifyInputBodySchema.parse(request.body);
    const input = { ...parsed, leaseId: verifyId } as BrowserRuntimeInput;
    await browserSessionManager.verifyInput(flow.sessionId, input, request.requestIdForSpace, { holderType: "OPERATOR", holderId: flow.userId });
    return { ok: true };
  });

  app.post("/api/admin/gateway/verify/:verifyId/stop", writeOptions, async (request, reply) => {
    if (!requireAdmin(request, reply)) return reply;
    const { verifyId } = verifyParamsSchema.parse(request.params);
    const flow = ownedFlow(verifyId, request.user?.id);
    if (!flow) return { stopped: true };
    const body = z.object({ refresh: z.boolean().optional() }).strict().parse(request.body ?? {});
    flows.delete(verifyId);
    await browserSessionManager?.verifyStop?.(flow.sessionId, request.requestIdForSpace, { holderType: "OPERATOR", holderId: flow.userId }).catch(() => undefined);
    if (body.refresh && !flow.refreshed) {
      await service.gatewayAdmin(`/__space-gateway/admin/accounts/${flow.accountId}/usage`).catch(() => undefined);
      await service.gatewayAdmin(`/__space-gateway/admin/accounts/${flow.accountId}/test`, {}).catch(() => undefined);
      accountsChanged();
    }
    return { stopped: true };
  });

  if (options.websocketRouteOptions) {
    // A plain GET (no upgrade) gets a coded 426 instead of the websocket plugin's bare 404.
    app.route({
      method: "GET",
      url: "/api/admin/gateway/verify/:verifyId/stream",
      config: options.websocketRouteOptions.config,
      handler: (_request, reply) => sendApiError(reply, 426, "WEBSOCKET_REQUIRED", "This stream needs a websocket connection."),
      wsHandler: (socket, request) => {
      void (async () => {
        if (request.user?.role !== "ADMIN") {
          socket.close(1008, "Administrator permissions are required.");
          return;
        }
        const { verifyId } = verifyParamsSchema.parse(request.params);
        const { token } = parseQuery(streamQuerySchema, request.query);
        const flow = ownedFlow(verifyId, request.user.id);
        if (!flow || !sameSecret(token, flow.token)) {
          socket.close(1008, "Verification stream token is invalid.");
          return;
        }
        if (!browserSessionManager?.startFrameStream) {
          socket.close(1011, "Browser streaming is unavailable.");
          return;
        }
        const sender = createBrowserLiveSender(socket, false);
        const stream = await browserSessionManager.startFrameStream(flow.sessionId, "REALTIME", (frame) => {
          sender.present(frame.data, frame.metadata.viewportDimensions as { width: number; height: number } | undefined);
        }, { focused: true });

        if (socket.readyState !== 1) {
          sender.stop();
          await stream.stop().catch(() => undefined);
          return;
        }
        socket.send(JSON.stringify({ type: "ready", viewport: { width: 1024, height: 768 } }));

        const poll = setInterval(() => {
          void (async () => {
            if (!browserSessionManager.verifyStatus || socket.readyState !== 1) return;
            const status = await browserSessionManager.verifyStatus(flow.sessionId).catch(() => null);
            if (!status) return;
            if (status.completed) {
              clearInterval(poll);
              await finalizeVerifiedAccount(flow);
              if (socket.readyState === 1) {
                socket.send(JSON.stringify({ type: "completed", currentUrl: status.currentUrl }));
              }
            } else if (socket.readyState === 1) {
              socket.send(JSON.stringify({ type: "status", currentUrl: status.currentUrl }));
            }
          })();
        }, 1500);
        poll.unref();

        let inputQueue = Promise.resolve();
        socket.on("message", (raw, isBinary) => {
          if (isBinary || !browserSessionManager.verifyInput) return;
          const text = Buffer.isBuffer(raw) ? raw.toString("utf8") : String(raw);
          if (Buffer.byteLength(text, "utf8") > 32 * 1024) return;
          let decoded: { type?: unknown; requestId?: unknown; input?: unknown };
          try {
            decoded = JSON.parse(text) as { type?: unknown; requestId?: unknown; input?: unknown };
          } catch {
            return;
          }
          if (decoded.type !== "input") return;
          const parsedInput = verifyInputBodySchema.safeParse(decoded.input);
          if (!parsedInput.success) return;
          const requestId = typeof decoded.requestId === "string" ? decoded.requestId.slice(0, 80) : null;
          inputQueue = inputQueue.then(async () => {
            try {
              await browserSessionManager.verifyInput!(
                flow.sessionId,
                { ...parsedInput.data, leaseId: verifyId } as BrowserRuntimeInput,
                "gateway-verify-ws",
                { holderType: "OPERATOR", holderId: flow.userId }
              );
              if (requestId && socket.readyState === 1) {
                socket.send(JSON.stringify({ type: "inputAck", requestId, ok: true }));
              }
            } catch (error) {
              if (requestId && socket.readyState === 1) {
                socket.send(JSON.stringify({ type: "inputAck", requestId, ok: false, message: error instanceof Error ? error.message : "Input failed." }));
              }
            }
          });
        });

        socket.once("close", () => {
          clearInterval(poll);
          sender.stop();
          void stream.stop().catch(() => undefined);
        });
      })().catch(() => {
        if (socket.readyState === 1) socket.close(1011, "Verification stream failed.");
      });
      }
    });
  }

  app.addHook("onClose", async () => {
    await Promise.all([...flows.values()].map((flow) => browserSessionManager?.verifyStop?.(flow.sessionId).catch(() => undefined)));
    flows.clear();
  });
}
