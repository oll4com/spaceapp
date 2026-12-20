import {
  BrowserHostError,
  createBrowserHostServer,
  readBrowserHostBuildCommit,
  type BrowserHostActorContext,
  type BrowserHostCaptureContext,
  type BrowserHostRequestHandler,
  type BrowserHostRuntimeInput,
  type BrowserHostStartInput,
  type BrowserHostStreamHints
} from "@space/browser-host";
import type {
  AcquireBrowserControlInput,
  BrowserCaptureOptions,
  BrowserControlLeaseActionInput,
  BrowserSessionViewport,
  BrowserViewportDimensions,
  BrowserStreamMode,
  BrowserToolActionInput,
  Pane
} from "@space/contracts";
import { PostgresSpaceStore } from "@space/db";
import { createBrowserSessionManager } from "./browser-sessions.js";
import { untilSchemaReady } from "./browser-host-schema-wait.js";
import { runAdbFill } from "./vault/adb-fill.js";
import { VAULT_BROKER_HOST_SOCKET_PATH, createSocketVaultBroker, sealedFillBroker } from "./vault/broker-client.js";
import { getApiConfig } from "./config.js";

const config = getApiConfig(process.env);
if (config.runtimeStore !== "postgres" || !config.databaseUrl) {
  throw new Error("Browser Host requires SPACE_RUNTIME_STORE=postgres and SPACE_DATABASE_URL.");
}

const store = PostgresSpaceStore.fromConnectionString(config.databaseUrl, {
  codexLbConfigured: config.codexLbConfigured,
  codexLbBaseUrl: config.codexLbBaseUrl,
  mcpServerConfigs: config.mcpServerConfigs ?? [],
  mcpConfigError: config.mcpConfigError ?? null,
  tolerantPaneRows: true
});
const manager = createBrowserSessionManager({ store, config });
// H2 Option A: the device fill talks to the broker over the Browser Host's own socket, like the sealed browser fill.
const adbBroker = sealedFillBroker(createSocketVaultBroker(VAULT_BROKER_HOST_SOCKET_PATH));
const startedAt = new Date().toISOString();
// Read once at start: a deploy moves HEAD under a running host, and /readyz must show the commit it actually runs.
const buildCommit = readBrowserHostBuildCommit();
const captureRecovery = await untilSchemaReady(async () => manager.recoverCaptureJobs?.());
if (captureRecovery && (captureRecovery.failedSegments > 0 || captureRecovery.requeuedJobs.length > 0)) {
  process.stderr.write(`Browser Host capture recovery: ${JSON.stringify(captureRecovery)}\n`);
}

function unavailable(method: string): never {
  throw new BrowserHostError("BROWSER_HOST_METHOD_UNAVAILABLE", `Browser Host method ${method} is unavailable.`);
}

const handler: BrowserHostRequestHandler = {
  async health() {
    const captureMetrics = await manager.captureMetrics?.() ?? {
      jobs: { QUEUED: 0, RUNNING: 0, COMPLETED: 0, FAILED: 0, CANCELLED: 0 },
      segments: { OPEN: 0, FINALIZED: 0, FAILED: 0, DISCARDED: 0 }
    };
    return {
      hostPid: process.pid,
      startedAt,
      buildCommit,
      status: manager.status(),
      capacity: manager.capacity?.() ?? null,
      captureMetrics,
      tolerantPaneRows: true
    };
  },
  async request(method, params) {
    switch (method as string) {
      case "startOrRestore":
        return manager.startOrRestore(params.input as unknown as BrowserHostStartInput, params.context as BrowserHostActorContext | undefined);
      case "getActive":
        return manager.getActive(params.pane as Pane);
      case "navigate":
        return manager.navigate(params.pane as Pane, String(params.url), String(params.traceId), params.context as BrowserHostActorContext | undefined);
      case "setViewport":
        return manager.setViewport(params.pane as Pane, params.viewport as BrowserSessionViewport, String(params.traceId), params.context as BrowserHostActorContext | undefined, params.dimensions as BrowserViewportDimensions | undefined);
      case "setStreamMode":
        return manager.setStreamMode?.(params.pane as Pane, params.mode as BrowserStreamMode, String(params.traceId), params.context as BrowserHostActorContext | undefined) ?? unavailable(method);
      case "action":
        return manager.action(
          params.pane as Pane,
          params.input as BrowserToolActionInput,
          String(params.traceId),
          params.context as BrowserHostActorContext | undefined
        );
      case "captureFrame":
        return manager.captureFrame(String(params.sessionId));
      case "stopPane":
        return manager.stopPane(String(params.paneId), params.traceId === undefined ? undefined : String(params.traceId), params.context as BrowserHostActorContext | undefined);
      case "stopRoom":
        return manager.stopRoom(String(params.roomId), params.traceId === undefined ? undefined : String(params.traceId), params.context as BrowserHostActorContext | undefined);
      case "listPages":
        return manager.listPages?.(params.pane as Pane) ?? unavailable(method);
      case "createPage":
        return manager.createPage?.(
          params.pane as Pane,
          params.url === undefined ? undefined : String(params.url),
          Boolean(params.activate),
          String(params.traceId),
          params.context as BrowserHostActorContext | undefined
        ) ?? unavailable(method);
      case "activatePage":
        return manager.activatePage?.(params.pane as Pane, String(params.pageId), String(params.traceId), params.context as BrowserHostActorContext | undefined) ?? unavailable(method);
      case "closePage":
        return manager.closePage?.(params.pane as Pane, String(params.pageId), String(params.traceId), params.context as BrowserHostActorContext | undefined) ?? unavailable(method);
      case "acquireControl":
        return manager.acquireControl?.(params.pane as Pane, params.input as AcquireBrowserControlInput, String(params.traceId), params.context as BrowserHostActorContext | undefined) ?? unavailable(method);
      case "heartbeatControl":
        return manager.heartbeatControl?.(params.pane as Pane, params.input as BrowserControlLeaseActionInput, String(params.traceId), params.context as BrowserHostActorContext | undefined) ?? unavailable(method);
      case "releaseControl":
        return manager.releaseControl?.(params.pane as Pane, params.input as BrowserControlLeaseActionInput, String(params.traceId), params.context as BrowserHostActorContext | undefined) ?? unavailable(method);
      case "dispatchInput":
        return manager.dispatchInput?.(params.pane as Pane, params.input as BrowserHostRuntimeInput, String(params.traceId), params.context as BrowserHostActorContext | undefined) ?? unavailable(method);
      case "input":
        return manager.input?.(params.pane as Pane, params.input as BrowserHostRuntimeInput, String(params.traceId), params.context as BrowserHostActorContext | undefined) ?? unavailable(method);
      case "createCapture":
        return manager.createCapture?.(
          params.pane as Pane,
          params.options as BrowserCaptureOptions,
          params.context as BrowserHostCaptureContext
        ) ?? unavailable(method);
      case "getCapture":
        return manager.getCapture?.(params.pane as Pane, String(params.jobId)) ?? unavailable(method);
      case "stopCapture":
        return manager.stopCapture?.(
          params.pane as Pane,
          String(params.jobId),
          String(params.traceId),
          params.context as BrowserHostActorContext | undefined
        ) ?? unavailable(method);
      case "cancelCapture":
        return manager.cancelCapture?.(
          params.pane as Pane,
          String(params.jobId),
          String(params.traceId),
          params.context as BrowserHostActorContext | undefined
        ) ?? unavailable(method);
      case "diagnostics":
        return manager.diagnostics?.(params.pane as Pane, Boolean(params.includeNetwork), Number(params.limit)) ?? unavailable(method);
      case "vaultTarget":
        return manager.vaultTarget?.(params.pane as Pane) ?? unavailable(method);
      case "passkey":
        return manager.passkey?.(params.pane as Pane, params.input as never) ?? unavailable(method);
      case "vaultFill":
        // A fill into the Android lab device (operator 15/12) needs no pane browser.
        if ((params.request as { mode?: unknown } | null)?.mode === "ADB") return runAdbFill(adbBroker, params.request);
        return manager.vaultFill?.(params.pane as Pane, params.request, String(params.traceId ?? "")) ?? unavailable(method);
      case "adoptPaneGoogleProfile": {
        const source = params.source as { ownerUserId?: unknown; roomId?: unknown; paneId?: unknown; profileKey?: unknown; accountId?: unknown } | undefined;
        if (typeof source?.ownerUserId !== "string" || typeof source.roomId !== "string" || typeof source.paneId !== "string" ||
          (source.profileKey !== null && typeof source.profileKey !== "string") || (source.accountId !== undefined && typeof source.accountId !== "string")) {
          throw new BrowserHostError("BROWSER_HOST_BAD_REQUEST", "Pane profile source is invalid.");
        }
        return manager.adoptPaneGoogleProfile?.({ ownerUserId: source.ownerUserId, roomId: source.roomId, paneId: source.paneId, profileKey: source.profileKey as string | null,
          ...(typeof source.accountId === "string" ? { accountId: source.accountId } : {}) },
          params.context as BrowserHostActorContext | undefined) ?? unavailable(method);
      }
      case "checkGoogleAccount": {
        const identity = params.identity as { ownerUserId?: unknown; accountId?: unknown } | undefined;
        if (typeof identity?.ownerUserId !== "string" || typeof identity.accountId !== "string") throw new BrowserHostError("BROWSER_HOST_BAD_REQUEST", "Google account identity is invalid.");
        return manager.checkGoogleAccount?.({ ownerUserId: identity.ownerUserId, accountId: identity.accountId }, params.launch === true, params.context as BrowserHostActorContext | undefined) ?? unavailable(method);
      }
      case "verifyStart":
        return manager.verifyStart?.(params.input as Parameters<NonNullable<typeof manager.verifyStart>>[0], params.context as BrowserHostActorContext | undefined) ?? unavailable(method);
      case "verifyStatus":
        return manager.verifyStatus?.(String(params.sessionId)) ?? unavailable(method);
      case "verifyInput":
        return manager.verifyInput?.(String(params.sessionId), params.input as BrowserHostRuntimeInput, String(params.traceId), params.context as BrowserHostActorContext | undefined) ?? unavailable(method);
      case "verifyStop":
        return manager.verifyStop?.(String(params.sessionId), params.traceId === undefined ? undefined : String(params.traceId), params.context as BrowserHostActorContext | undefined) ?? unavailable(method);
    }
  },
  async startFrameStream(params, onFrame) {
    if (!manager.startFrameStream) unavailable("startFrameStream");
    return manager.startFrameStream(
      String(params.sessionId),
      params.mode as BrowserStreamMode,
      onFrame,
      params.hints as BrowserHostStreamHints | undefined
    );
  },
  async startAudioStream(params, onChunk) {
    if (!manager.startAudioStream) unavailable("startAudioStream");
    return manager.startAudioStream(String(params.sessionId), onChunk);
  }
};

const server = await createBrowserHostServer({
  socketPath: config.browserHostSocketPath,
  handler
});

let shuttingDown = false;
async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  process.stderr.write(`Browser Host received ${signal}; shutting down.\n`);
  await server.close().catch(() => undefined);
  await manager.closeAll().catch(() => undefined);
  process.exit(0);
}

process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));
process.stdout.write(`Browser Host listening on ${server.socketPath}.\n`);
