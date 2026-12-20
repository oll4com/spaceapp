import { afterEach, describe, expect, it, vi } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import websocket from "@fastify/websocket";
import { InMemorySpaceStore, SpaceFeatureDisabledError } from "@space/runtime";
import { InMemoryGatewayRepository } from "@space/db";
import { createGatewayAdminService } from "../src/gateway/gateway-service.js";
import { registerGatewayVerifyRoutes } from "../src/gateway/gateway-verify-routes.js";
import { assertGoogleVerifyUrl, createBrowserVerifyManager, isAntigravityVerifyCompleteUrl } from "../src/browser-verify-sessions.js";
import { z } from "zod";

const apps: FastifyInstance[] = [];
const accountId = `gw_account:${"a".repeat(32)}`;
const googleUrl = "https://accounts.google.com/v3/signin/continue?plt=abc123&continue=https%3A%2F%2Fdevelopers.google.com%2Fgemini-code-assist%2Fauth%2Fauth_success_gemini";

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

async function setup(options: {
  gatewayAnswer?: (path: string) => { status: number; body: unknown };
  withBrowser?: boolean;
  email?: string | null;
  sourceRef?: string | null;
} = {}) {
  const repository = new InMemoryGatewayRepository();
  repository.accounts.push({
    id: accountId,
    provider: "ANTIGRAVITY",
    label: "antigravity@example.test",
    alias: null,
    email: options.email === undefined ? "antigravity@example.test" : options.email,
    planType: "free",
    status: "ACTIVE",
    statusReason: "Google: Verify your account to continue.",
    priority: 100,
    warmupEnabled: false,
    resetCreditsAvailable: 0,
    primaryWindow: { usedPercent: null, resetAt: null, windowMinutes: 300 },
    secondaryWindow: { usedPercent: null, resetAt: null, windowMinutes: 10080 },
    lastRefreshAt: null,
    lastUsedAt: null,
    createdAt: "2026-12-20T00:00:00.000Z",
    externalAccountId: "sub-1",
    credentialsEncrypted: "v1.secret",
    credentialsExpiresAt: null,
    source: "PROFILE_ADOPTION",
    sourceRef: options.sourceRef ?? "main",
    blockedUntil: null
  });
  const store = new InMemorySpaceStore();
  const base = createGatewayAdminService({ repository, gatewayUrl: "http://127.0.0.1:4920" });
  const gatewayCalls: string[] = [];
  const service = {
    accountProfileHint: base.accountProfileHint,
    gatewayAdmin: vi.fn(async (path: string) => {
      gatewayCalls.push(path);
      return options.gatewayAnswer?.(path) ?? {
        status: 200,
        body: { verifyRequired: true, validationUrl: googleUrl, message: "Verify your account", email: "antigravity@example.test" }
      };
    })
  };
  let completed = false;
  const browserSessionManager = options.withBrowser === false ? undefined : {
    verifyStart: vi.fn(async () => ({
      sessionId: "gw_verify:112233445566",
      viewport: { width: 1024, height: 768 },
      currentUrl: googleUrl,
      completed: false,
      active: true
    })),
    verifyStatus: vi.fn(async () => ({
      sessionId: "gw_verify:112233445566",
      viewport: { width: 1024, height: 768 },
      currentUrl: completed
        ? "https://developers.google.com/gemini-code-assist/auth/auth_success_gemini"
        : "https://accounts.google.com/v3/signin/challenge/iap/qrcode?TL=1",
      completed,
      active: !completed
    })),
    verifyInput: vi.fn(async () => undefined),
    verifyStop: vi.fn(async () => undefined),
    startFrameStream: vi.fn()
  };

  const app = Fastify();
  await app.register(websocket);
  app.decorateRequest("user", null);
  app.decorateRequest("requestIdForSpace", "req:test");
  app.addHook("preHandler", async (request) => {
    const role = String(request.headers["x-test-role"] ?? "ADMIN") as "USER" | "OPERATOR" | "ADMIN";
    request.user = { id: "user:admin", email: "admin@space.local", role };
  });

  const accountsChanged = vi.fn();
  registerGatewayVerifyRoutes(app, {
    service,
    browserSessionManager,
    store,
    accountIdSchema: z.string().regex(/^gw_account:[a-f0-9]{32}$/),
    requireAdmin: (request, reply) => {
      if (request.user?.role === "ADMIN") return true;
      void reply.code(403).send({ error: "ADMIN_REQUIRED" });
      return false;
    },
    relay: (reply, res) => reply.code(res.status).send(res.body),
    accountsChanged,
    recordAudit: vi.fn(async () => undefined),
    routeOptions: { config: {} },
    writeOptions: { config: {} },
    websocketRouteOptions: { config: {}, websocket: true }
  });
  apps.push(app);
  return {
    app,
    store,
    gatewayCalls,
    browserSessionManager,
    accountsChanged,
    markCompleted: () => { completed = true; }
  };
}

describe("Gateway account browser verification routes", () => {
  it("requires ADMIN role", async () => {
    const { app } = await setup();
    const res = await app.inject({ method: "POST", url: `/api/admin/gateway/accounts/${accountId}/verify/start`, headers: { "x-test-role": "OPERATOR" } });
    expect(res.statusCode).toBe(403);
  });

  it("falls back to validationUrl when browser runtime is unavailable", async () => {
    const { app } = await setup({ withBrowser: false });
    const res = await app.inject({ method: "POST", url: `/api/admin/gateway/accounts/${accountId}/verify/start` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: "BROWSER_UNAVAILABLE", validationUrl: googleUrl });

    const disabled = await setup();
    disabled.browserSessionManager!.verifyStart.mockRejectedValueOnce(new SpaceFeatureDisabledError("BROWSER_SESSIONS_DISABLED", "Browser disabled in dev."));
    const disabledRes = await disabled.app.inject({ method: "POST", url: `/api/admin/gateway/accounts/${accountId}/verify/start` });
    expect(disabledRes.statusCode).toBe(200);
    expect(disabledRes.json()).toMatchObject({ status: "BROWSER_UNAVAILABLE", validationUrl: googleUrl });
  });

  it("starts verification browser, forwards input, and refreshes account once completed", async () => {
    const { app, browserSessionManager, gatewayCalls, accountsChanged, markCompleted } = await setup();
    const startRes = await app.inject({ method: "POST", url: `/api/admin/gateway/accounts/${accountId}/verify/start` });
    expect(startRes.statusCode, startRes.body).toBe(200);
    const started = startRes.json();
    expect(started).toMatchObject({ status: "STARTED", sessionId: "gw_verify:112233445566", viewport: { width: 1024, height: 768 } });
    expect(browserSessionManager?.verifyStart).toHaveBeenCalledWith(
      expect.objectContaining({ targetUrl: googleUrl, profile: { gatewayAccountId: accountId } }),
      { holderType: "OPERATOR", holderId: "user:admin" }
    );

    const inputRes = await app.inject({
      method: "POST",
      url: `/api/admin/gateway/verify/${started.verifyId}/input`,
      payload: { type: "POINTER", eventType: "mousePressed", x: 500, y: 300, button: "left", clickCount: 1 }
    });
    expect(inputRes.statusCode).toBe(200);
    expect(browserSessionManager?.verifyInput).toHaveBeenCalledTimes(1);

    const pendingRes = await app.inject({ method: "GET", url: `/api/admin/gateway/verify/${started.verifyId}/status` });
    expect(pendingRes.json()).toMatchObject({ active: true, completed: false, refreshed: false });

    markCompleted();
    const doneRes = await app.inject({ method: "GET", url: `/api/admin/gateway/verify/${started.verifyId}/status` });
    expect(doneRes.json()).toMatchObject({ active: false, completed: true, refreshed: true });
    expect(gatewayCalls).toContain(`/__space-gateway/admin/accounts/${accountId}/usage`);
    expect(gatewayCalls).toContain(`/__space-gateway/admin/accounts/${accountId}/test`);
    expect(accountsChanged).toHaveBeenCalledTimes(1);
    expect(browserSessionManager?.verifyStop).toHaveBeenCalledTimes(1);
  });
});

describe("browser verify session manager", () => {
  it("validates Google verification URLs and tracks completion redirect", async () => {
    expect(assertGoogleVerifyUrl(googleUrl)).toBe(googleUrl);
    expect(() => assertGoogleVerifyUrl("https://evil.example/verify")).toThrow();
    expect(isAntigravityVerifyCompleteUrl("https://developers.google.com/gemini-code-assist/auth/auth_success_gemini")).toBe(true);
    expect(isAntigravityVerifyCompleteUrl(googleUrl)).toBe(false);

    let emit: ((event: { method: string; params?: Record<string, unknown>; sessionId?: string }) => void) | undefined;
    const closeProfile = vi.fn(async () => undefined);
    const send = vi.fn(async (method: string) => {
      if (method === "Target.createTarget") return { targetId: "t1" };
      if (method === "Target.attachToTarget") return { sessionId: "cdp1" };
      return {};
    });
    const fakeProfile = { client: { send, onEvent: (fn: typeof emit) => { emit = fn; return () => { emit = undefined; }; } }, attachments: new Map(), members: new Set(), process: { exitCode: null, signalCode: null } };
    const manager = createBrowserVerifyManager({
      profileRoot: "/tmp/space-verify-test",
      assertEnabled: () => undefined,
      assertAllowedUrl: async (url) => url,
      prepareSharedCliProfile: async (key) => `/tmp/space-verify-test/cli-accounts/${key}`,
      withProfileLock: async (_path, fn) => fn(),
      getProfile: () => fakeProfile,
      launchProfile: async () => fakeProfile,
      closeProfile,
      dispatchInput: async () => undefined,
      resolveStreamProfile: (mode) => ({ requestedMode: mode, resolvedMode: "REALTIME", framesPerSecond: 35, format: "jpeg", quality: 72 })
    });

    const started = await manager.start({ profile: { gatewayAccountId: accountId }, targetUrl: googleUrl, traceId: "trace-1" });
    expect(started.completed).toBe(false);
    emit?.({ method: "Page.frameNavigated", sessionId: "cdp1", params: { frame: { url: "https://developers.google.com/gemini-code-assist/auth/auth_success_gemini" } } });
    expect(manager.status(started.sessionId).completed).toBe(true);
    await manager.stop(started.sessionId);
    expect(closeProfile).toHaveBeenCalledTimes(1);
    expect(() => manager.status(started.sessionId)).toThrow();
  });
});
