import { createHash, randomBytes } from "node:crypto";
import { join } from "node:path";
import type { BrowserRuntimeInput, BrowserStreamMode } from "@space/contracts";
import { SpaceConflictError, SpaceNotFoundError, makeSpaceId } from "@space/runtime";

export interface BrowserStreamProfile {
  requestedMode: BrowserStreamMode;
  resolvedMode: Exclude<BrowserStreamMode, "AUTO">;
  framesPerSecond: number;
  format: "jpeg";
  quality: number;
}

export interface BrowserStreamHints {
  visible?: boolean;
  focused?: boolean;
  resourcePressure?: boolean;
}

export interface BrowserBinaryFrame {
  sessionId: string;
  sequence: number;
  data: Buffer;
  mimeType: "image/jpeg";
  capturedAt: string;
  metadata: Record<string, unknown>;
}

export interface BrowserFrameStreamHandle {
  id: string;
  profile: BrowserStreamProfile;
  ended?: Promise<void>;
  stop(): Promise<void>;
}

function googleBrowserProfilePathFor(profileRoot: string, ownerUserId: string, accountId: string): string {
  if (!ownerUserId || !/^google_account:[A-Za-z0-9_-]+$/.test(accountId)) throw new SpaceConflictError("Invalid Google account profile identity.");
  const hash = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, process.platform === "win32" ? 16 : 64);
  return join(profileRoot, "google-accounts", hash(ownerUserId), hash(accountId));
}

export interface BrowserHostVerifyProfile {
  googleAccount?: { ownerUserId: string; accountId: string };
  sharedProfileKey?: string;
  gatewayAccountId?: string;
}

export interface BrowserHostVerifyStartInput {
  profile: BrowserHostVerifyProfile;
  targetUrl: string;
  traceId: string;
}

export interface BrowserHostVerifySession {
  sessionId: string;
  viewport: { width: number; height: number };
  currentUrl: string;
  completed: boolean;
  active: boolean;
}

const VERIFY_VIEWPORT = { width: 1024, height: 768 };
const VERIFY_TTL_MS = 10 * 60_000;

export interface VerifyCdpClient {
  send<T = Record<string, unknown>>(method: string, params?: Record<string, unknown>, sessionId?: string): Promise<T>;
  onEvent(listener: (event: { method: string; params?: Record<string, unknown>; sessionId?: string }) => void): () => void;
}

export interface VerifyProfileRuntime {
  client: VerifyCdpClient;
  attachments: Map<string, string>;
  members: Set<unknown>;
  process: { exitCode: number | null; signalCode: NodeJS.Signals | null };
}

interface ActiveVerifySession {
  sessionId: string;
  profilePath: string;
  profile: VerifyProfileRuntime;
  targetId: string;
  cdpSessionId: string;
  currentUrl: string;
  completed: boolean;
  active: boolean;
  screencastActive: boolean;
  sequence: number;
  latestFrame: Buffer | null;
  subscribers: Map<string, (frame: BrowserBinaryFrame) => void | Promise<void>>;
  detach: () => void;
  timer: NodeJS.Timeout;
}

export function isAntigravityVerifyCompleteUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.hostname === "developers.google.com" && parsed.pathname.startsWith("/gemini-code-assist/auth/auth_success");
  } catch {
    return false;
  }
}

export function assertGoogleVerifyUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new SpaceConflictError("Verification URL is invalid.");
  }
  if (parsed.protocol !== "https:" || parsed.hostname !== "accounts.google.com") {
    throw new SpaceConflictError("Verification URL must point to accounts.google.com.");
  }
  return parsed.href;
}

export function createBrowserVerifyManager<TProfile extends VerifyProfileRuntime>(deps: {
  profileRoot: string;
  googleProfilePath?: (ownerUserId: string, accountId: string) => string;
  assertEnabled: () => void;
  assertAllowedUrl: (url: string) => Promise<string>;
  prepareSharedCliProfile: (sharedProfileKey: string) => Promise<string>;
  withProfileLock: <T>(path: string, operation: () => Promise<T>) => Promise<T>;
  getProfile: (path: string) => TProfile | undefined;
  launchProfile: (path: string) => Promise<TProfile>;
  closeProfile: (profile: TProfile, path: string) => Promise<void>;
  dispatchInput: (client: TProfile["client"], cdpSessionId: string, input: BrowserRuntimeInput) => Promise<void>;
  resolveStreamProfile: (mode: BrowserStreamMode, hints?: BrowserStreamHints) => BrowserStreamProfile;
}) {
  const sessions = new Map<string, ActiveVerifySession>();

  async function resolveProfilePath(spec: BrowserHostVerifyProfile): Promise<string> {
    if (spec.googleAccount) {
      return deps.googleProfilePath
        ? deps.googleProfilePath(spec.googleAccount.ownerUserId, spec.googleAccount.accountId)
        : googleBrowserProfilePathFor(deps.profileRoot, spec.googleAccount.ownerUserId, spec.googleAccount.accountId);
    }
    if (spec.sharedProfileKey) {
      return deps.prepareSharedCliProfile(spec.sharedProfileKey);
    }
    if (spec.gatewayAccountId && /^gw_account:[a-f0-9]{32}$/.test(spec.gatewayAccountId)) {
      return join(deps.profileRoot, "gateway-accounts", spec.gatewayAccountId.replace(":", "_"));
    }
    throw new SpaceConflictError("Verification profile identity is invalid.");
  }

  function toSummary(session: ActiveVerifySession): BrowserHostVerifySession {
    return {
      sessionId: session.sessionId,
      viewport: { ...VERIFY_VIEWPORT },
      currentUrl: session.currentUrl,
      completed: session.completed,
      active: session.active
    };
  }

  function hasProfile(profile: VerifyProfileRuntime): boolean {
    for (const session of sessions.values()) {
      if (session.active && session.profile === profile) return true;
    }
    return false;
  }

  async function stop(sessionId: string): Promise<void> {
    const session = sessions.get(sessionId);
    if (!session) return;
    sessions.delete(sessionId);
    session.active = false;
    clearTimeout(session.timer);
    session.detach();
    session.subscribers.clear();
    await deps.withProfileLock(session.profilePath, async () => {
      if (session.screencastActive) {
        await session.profile.client.send("Page.stopScreencast", {}, session.cdpSessionId).catch(() => undefined);
      }
      await session.profile.client.send("Target.closeTarget", { targetId: session.targetId }).catch(() => undefined);
      if (
        !session.profile.members.size &&
        !hasProfile(session.profile) &&
        deps.getProfile(session.profilePath) === session.profile
      ) {
        await deps.closeProfile(session.profile as TProfile, session.profilePath).catch(() => undefined);
      }
    });
  }

  async function start(input: BrowserHostVerifyStartInput): Promise<BrowserHostVerifySession> {
    deps.assertEnabled();
    const targetUrl = await deps.assertAllowedUrl(assertGoogleVerifyUrl(input.targetUrl));
    const profilePath = await resolveProfilePath(input.profile);
    const sessionId = `gw_verify:${randomBytes(12).toString("hex")}`;

    return deps.withProfileLock(profilePath, async () => {
      let profile = deps.getProfile(profilePath);
      if (profile && (profile.process.exitCode !== null || profile.process.signalCode !== null)) {
        await deps.closeProfile(profile, profilePath).catch(() => undefined);
        profile = undefined;
      }
      profile ??= await deps.launchProfile(profilePath);

      const { targetId } = await profile.client.send<{ targetId: string }>("Target.createTarget", { url: "about:blank" });
      const cdpSessionId = profile.attachments.get(targetId) ??
        (await profile.client.send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true })).sessionId;

      await Promise.all([
        profile.client.send("Page.enable", {}, cdpSessionId),
        profile.client.send("WebAuthn.enable", { enableUI: false }, cdpSessionId).catch(() => undefined),
        profile.client.send("Fetch.enable", {
          patterns: [{ urlPattern: "http://*/*", requestStage: "Request" }, { urlPattern: "https://*/*", requestStage: "Request" }]
        }, cdpSessionId),
        profile.client.send("Runtime.runIfWaitingForDebugger", {}, cdpSessionId).catch(() => undefined)
      ]);
      await profile.client.send("Emulation.setDeviceMetricsOverride", {
        width: VERIFY_VIEWPORT.width, height: VERIFY_VIEWPORT.height, deviceScaleFactor: 1, mobile: false
      }, cdpSessionId);

      const session: ActiveVerifySession = {
        sessionId,
        profilePath,
        profile,
        targetId,
        cdpSessionId,
        currentUrl: targetUrl,
        completed: false,
        active: true,
        screencastActive: false,
        sequence: 0,
        latestFrame: null,
        subscribers: new Map(),
        detach: () => undefined,
        timer: setTimeout(() => { void stop(sessionId); }, VERIFY_TTL_MS)
      };
      session.timer.unref();

      session.detach = profile.client.onEvent((event) => {
        if (event.method === "Target.detachedFromTarget" && event.params?.sessionId === cdpSessionId) {
          void stop(sessionId);
          return;
        }
        if (event.sessionId !== cdpSessionId) return;
        if (event.method === "Fetch.requestPaused") {
          const requestId = event.params?.requestId;
          const req = event.params?.request as { url?: unknown } | undefined;
          if (typeof requestId !== "string" || typeof req?.url !== "string") return;
          void deps.assertAllowedUrl(req.url).then(
            () => profile!.client.send("Fetch.continueRequest", { requestId }, cdpSessionId).catch(() => undefined),
            () => profile!.client.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }, cdpSessionId).catch(() => undefined)
          );
          return;
        }
        if (event.method === "Page.frameNavigated") {
          const frame = event.params?.frame as { parentId?: string; url?: string } | undefined;
          if (frame && !frame.parentId && typeof frame.url === "string") {
            session.currentUrl = frame.url;
            if (isAntigravityVerifyCompleteUrl(frame.url)) session.completed = true;
          }
          return;
        }
        if (event.method === "Page.screencastFrame") {
          const frameData = typeof event.params?.data === "string" ? event.params.data : null;
          const ackId = event.params?.sessionId;
          if (typeof ackId === "number") {
            void profile!.client.send("Page.screencastFrameAck", { sessionId: ackId }, cdpSessionId).catch(() => undefined);
          }
          if (!frameData) return;
          const data = Buffer.from(frameData, "base64");
          session.latestFrame = data;
          session.sequence += 1;
          const frame: BrowserBinaryFrame = {
            sessionId,
            sequence: session.sequence,
            data,
            mimeType: "image/jpeg",
            capturedAt: new Date().toISOString(),
            metadata: { viewportDimensions: VERIFY_VIEWPORT }
          };
          for (const send of session.subscribers.values()) void Promise.resolve(send(frame)).catch(() => undefined);
        }
      });

      sessions.set(sessionId, session);
      await profile.client.send("Page.navigate", { url: targetUrl }, cdpSessionId).catch(() => undefined);
      return toSummary(session);
    });
  }

  function status(sessionId: string): BrowserHostVerifySession {
    const session = sessions.get(sessionId);
    if (!session || !session.active) throw new SpaceNotFoundError("Verification browser session has ended.");
    return toSummary(session);
  }

  async function dispatchInput(sessionId: string, input: BrowserRuntimeInput): Promise<void> {
    const session = sessions.get(sessionId);
    if (!session || !session.active) throw new SpaceNotFoundError("Verification browser session has ended.");
    await deps.dispatchInput(session.profile.client as TProfile["client"], session.cdpSessionId, input);
  }

  async function startFrameStream(
    sessionId: string,
    mode: BrowserStreamMode,
    onFrame: (frame: BrowserBinaryFrame) => void | Promise<void>,
    hints: BrowserStreamHints = {}
  ): Promise<BrowserFrameStreamHandle> {
    const session = sessions.get(sessionId);
    if (!session || !session.active) throw new SpaceNotFoundError("Verification browser session has ended.");
    const profile = deps.resolveStreamProfile(mode === "AUTO" ? "REALTIME" : mode, hints);
    const id = makeSpaceId("browser_stream");
    session.subscribers.set(id, onFrame);
    if (!session.screencastActive) {
      session.screencastActive = true;
      await session.profile.client.send("Page.startScreencast", {
        format: "jpeg", quality: 80, maxWidth: VERIFY_VIEWPORT.width, maxHeight: VERIFY_VIEWPORT.height
      }, session.cdpSessionId);
    }
    if (session.latestFrame) {
      void Promise.resolve(onFrame({
        sessionId,
        sequence: Math.max(1, session.sequence),
        data: session.latestFrame,
        mimeType: "image/jpeg",
        capturedAt: new Date().toISOString(),
        metadata: { viewportDimensions: VERIFY_VIEWPORT }
      })).catch(() => undefined);
    } else {
      void session.profile.client.send<{ data?: string }>("Page.captureScreenshot", {
        format: "jpeg", quality: 80, captureBeyondViewport: false
      }, session.cdpSessionId).then((shot) => {
        if (!shot?.data || !session.subscribers.has(id)) return;
        const data = Buffer.from(shot.data, "base64");
        session.latestFrame = data;
        session.sequence += 1;
        void Promise.resolve(onFrame({
          sessionId, sequence: session.sequence, data, mimeType: "image/jpeg",
          capturedAt: new Date().toISOString(), metadata: { viewportDimensions: VERIFY_VIEWPORT }
        })).catch(() => undefined);
      }).catch(() => undefined);
    }
    return {
      id,
      profile,
      async stop() {
        session.subscribers.delete(id);
        if (session.subscribers.size === 0 && session.screencastActive && session.active) {
          session.screencastActive = false;
          await session.profile.client.send("Page.stopScreencast", {}, session.cdpSessionId).catch(() => undefined);
        }
      }
    };
  }

  async function closeAll(): Promise<void> {
    await Promise.all([...sessions.keys()].map((id) => stop(id)));
  }

  return { start, status, dispatchInput, stop, startFrameStream, hasProfile, closeAll };
}
