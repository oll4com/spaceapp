import type {} from "./request-context.js";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { FastifyInstance, FastifyRequest, RouteShorthandOptions } from "fastify";
import { z } from "zod";
import type { BrowserHostActorContext, BrowserHostPageList } from "@space/browser-host";
import { withHoldCode,
  acquireBrowserControlInputSchema, browserBookmarkImportResponseSchema, browserBookmarkListResponseSchema, type BrowserControlLease,
  browserCaptureJobResponseSchema, browserCaptureSegmentListResponseSchema, browserCaptureTimelineResponseSchema,
  browserControlLeaseActionInputSchema, browserControlLeaseResponseSchema, browserDiagnosticsResponseSchema,
  browserHandoffRequestResponseSchema, browserNavigateInputSchema, type BrowserRecordingFrameSummary,
  browserRecordingFrameSummarySchema, browserRuntimeInputSchema, browserSetViewportInputSchema,
  type BrowserTimelineEventSummary, browserToolActionInputSchema, createBrowserBookmarkInputSchema,
  createBrowserCaptureJobRequestSchema, createBrowserPageInputSchema, createPaneBrowserSessionRequestSchema, type FreelanceEgressRoute,
  FREELANCE_EGRESS_ROUTES, freelanceEgressRouteSchema, idSchema, openBrowserBookmarkInputSchema, type Pane, type PaneBrowserSessionResponse, resolveFreelanceCopilotPaneMetadata,
  updatePaneBrowserSessionRequestSchema
} from "@space/contracts";
import {
  type GoogleAccount, SpaceConflictError, SpaceFeatureDisabledError, SpaceNotFoundError, type SpaceStore
} from "@space/runtime";
import { safeBrowserEvidenceSegment, safeStorageSegment } from "./artifact-storage.js";
import { operatorBrowserActor } from "./browser-actors.js";
import {
  addManagedBrowserBookmark, type BrowserBookmarkImportCandidate, exportManagedBrowserBookmarks,
  importManagedBrowserBookmarks, listManagedBrowserBookmarks, parseChromeBookmarksImport
} from "./browser-bookmarks.js";
import type { BrowserSessionManagerWithHostHealth } from "./browser-host-proxy.js";
import { assertBrowserHostPressKey, assertSafeBrowserTargetUrl, BrowserRequestGuard, browserSessionRestoreUrls } from "./browser-sessions.js";
import { executeBrowserSelectAction } from "./browser-select-action.js";
import { assertBrowserRouteAvailable, type BrowserRouteAvailability } from "./browser-route-availability.js";
import { revealBrowserNeed } from "./browser-reveal.js";
import { pickElement } from "./browser-pick.js";
import { closedNightHandoff } from "./notifications/browser-handoff.js";
import type { SpaceApiConfig } from "./config.js";
import { sendApiError } from "./http-errors.js";
import { readStagedUpload, withStagedUploads } from "./multipart-upload.js";
import type { PaneBrowserAccount } from "./pane-browser-account.js";
import { assertBrowserPaneCompatible, getActiveBrowserSessionForPane, getPaneById } from "./pane-guards.js";
import { assertBrowserTabRoom } from "./browser-tab-limit.js";
import { recordAudit } from "./request-audit.js";
import { BrowserControlHeldError } from "./browser-errors.js";
import { BROWSER_CONTROL_IDLE_RELEASE_MS, BROWSER_CONTROL_PRESENCE_HOLD_MAX_MS, SIGN_IN_HANDOFF_REASON, browserAgentOf, countsAsOperatorInput, createBrowserControlActivity, releaseBrowserControlLease, startBrowserControlIdleRelease, type BrowserControlActivity } from "./browser-control-activity.js";
import { idParamSchema, parseBody, parseQuery } from "./route-parsing.js";
import {
  googleAccountSignInUrl, privatePaneProfileId, selectYouTubeAccountSchema, youtubeAccountSignInUrl,
  type YouTubeAccountStore
} from "./youtube-accounts.js";
import { youtubePlaybackSchema, type YouTubePlaybackStore } from "./youtube-playback-state.js";
import { youtubeCaptions, youtubeVideoText } from "./youtube-summary.js";
import type { VideoEngineRun } from "./video/engine.js";
import { seedYouTubeSignIn } from "./youtube-shared-signin.js";

// Technical bound: the host's stop of a hung Chrome waits its CDP bound (CDP_SEND_TIMEOUT_MS, 60 s) and Chrome's exit; past this the start runs anyway.
const RELAUNCH_STOP_WAIT_MS = 3 * 60_000;
const browserPageParamSchema = z.object({ id: idSchema, pageId: z.string().min(1).max(200) });

const browserCaptureParamSchema = z.object({ id: idSchema, jobId: idSchema });

const browserDiagnosticsQuerySchema = z.object({
  includeNetwork: z
    .union([z.boolean(), z.enum(["true", "false"])])
    .default(true)
    .transform((value) => value === true || value === "true"),
  limit: z.coerce.number().int().min(1).max(1000).default(200)
});

const browserCaptureTimelineManifestSchema = z.object({
  durationMs: z.number().int().min(0).max(1_800_000).optional(),
  frameCount: z.number().int().min(0).optional(),
  segmentCount: z.number().int().min(0).max(10_000).optional(),
  frames: z.array(browserRecordingFrameSummarySchema).max(100_000).default([]),
  events: browserDiagnosticsResponseSchema.shape.events.default([])
});

/** Panes whose browser has the Google account menu; YouTube panes have their own routes. */
const googleAccountPaneModes = new Set<Pane["mode"]>(["BROWSER", "JOB_APPLY", "MARKETING_COPILOT", "FREELANCE_COPILOT"]);
const browserBookmarkImportMaxBytes = 2 * 1024 * 1024;

const browserBookmarkImportMimeTypes = new Set(["application/json", "text/plain", "application/octet-stream", ""]);

function safeAuditHostname(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    return new URL(raw).hostname;
  } catch {
    return null;
  }
}

function safeAuditHostnames(urls: string[]): string[] {
  return Array.from(new Set(urls.map((url) => safeAuditHostname(url)).filter((hostname): hostname is string => Boolean(hostname)))).slice(0, 20);
}

async function readBrowserCaptureTimelineManifest(
  artifactRoot: string,
  jobId: string
): Promise<z.infer<typeof browserCaptureTimelineManifestSchema> | null> {
  const recordingDir = join(artifactRoot, "browser-evidence", safeBrowserEvidenceSegment(jobId));
  for (const filename of ["manifest.json", "timeline.json"]) {
    try {
      return browserCaptureTimelineManifestSchema.parse(JSON.parse(await readFile(join(recordingDir, filename), "utf8")));
    } catch (error) {
      if (error instanceof Error && (error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
  }
  return null;
}

function correlateBrowserTimelineEvents(
  events: BrowserTimelineEventSummary[],
  frames: BrowserRecordingFrameSummary[]
): BrowserTimelineEventSummary[] {
  if (!frames.length) return events;
  const frameTimes = frames.map((frame) => Date.parse(frame.capturedAt));
  return events.map((event) => {
    if (event.frameIndex !== null) return event;
    const eventTime = Date.parse(event.occurredAt);
    let nearest = 0;
    let nearestDistance = Math.abs(frameTimes[0]! - eventTime);
    for (let index = 1; index < frameTimes.length; index += 1) {
      const distance = Math.abs(frameTimes[index]! - eventTime);
      if (distance < nearestDistance) {
        nearest = index;
        nearestDistance = distance;
      }
    }
    return { ...event, frameIndex: frames[nearest]!.index };
  });
}

/**
 * Browser and YouTube pane routes: accounts, YouTube search/playback, browser sessions, pages, control, input,
 * captures, diagnostics, bookmarks, viewport and actions; the parent retains authentication, CSRF, errors and rate
 * limits.
 */
/** Choosing and opening a Browser pane's saved Google sign-in; the pane routes and the CLI browser bridge share it. */
/** One saved Google sign-in a pane can open: its email and browser sign-in state when known (proof rooms show neither). */
export interface BrowserAccountChoice { profileId: string; displayName: string; label?: string; email?: string | null; browserStatus?: string }
/**
 * DEV3D-019: stops every entry, then starts each one it stopped. A refused stop (an operator holds one pane's control) or one failed start never
 * leaves the panes already stopped closed; the first error is thrown after every stopped pane had its start. Answers how many started.
 */
export async function stopAllThenStart<T>(entries: T[], stop: (entry: T) => Promise<unknown>, start: (entry: T) => Promise<unknown>): Promise<number> {
  const stopped: T[] = [];
  let failure: { error: unknown } | undefined;
  for (const entry of entries) {
    try { await stop(entry); stopped.push(entry); } catch (error) { failure = { error }; break; }
  }
  let started = 0;
  for (const entry of stopped) {
    try { await start(entry); started += 1; } catch (error) { failure ??= { error }; }
  }
  if (failure) throw failure.error;
  return started;
}

export interface PaneBrowserAccountControl {
  list(userId: string, pane: Pane): Promise<{ selectedProfileId: string | null; effectiveProfileId: string | null; profiles: BrowserAccountChoice[] }>;
  /** `email` is the chosen account's address when known (null for the private pane profile). */
  select(userId: string, pane: Pane, profileId: string | null, signIn: boolean | undefined, traceId: string, actor: BrowserHostActorContext): Promise<{ selectedProfileId: string | null; targetUrl: string; email: string | null }>;
  /** Moves one tab of the running browser into another Google account (null: back to the pane's account). */
  switchTab(userId: string, pane: Pane, pageId: string, profileId: string | null, signIn: boolean | undefined, traceId: string, actor: BrowserHostActorContext, url?: string): Promise<BrowserHostPageList>;
  /** Opens a URL in a new, active tab of the running browser in one Google account (null: the pane's own). */
  openTab(userId: string, pane: Pane, url: string, profileId: string | null, traceId: string, actor: BrowserHostActorContext): Promise<BrowserHostPageList>;
  start(userId: string, pane: Pane, input: z.infer<typeof createPaneBrowserSessionRequestSchema>, traceId: string, actor: BrowserHostActorContext): Promise<PaneBrowserSessionResponse>;
  /** The pane browser's network route (plan clipboard:iLvBs5eOMZjF); a Freelance Copilot's is its Setup route, never chosen is "direct". */
  route(pane: Pane): Promise<FreelanceEgressRoute>;
  /** Saves the route; a running browser restarts on it (same account and page; panes sharing that Chrome come back on it). */
  setRoute(userId: string, pane: Pane, route: FreelanceEgressRoute, traceId: string, actor: BrowserHostActorContext): Promise<{ route: FreelanceEgressRoute; restarted: boolean }>;
  /**
   * Closes the panes' running browsers, then starts each again on its page, viewport and tabs; an open handoff is asked again on the new session.
   * `actor` null is Space's own relaunch of a Chrome that stopped answering, which no control lease holds back. Answers how many restarted.
   */
  relaunch(userId: string, panes: Pane[], traceId: string, actor: BrowserHostActorContext | null): Promise<number>;
}

const browserRouteInputSchema = z.object({ route: freelanceEgressRouteSchema }).strict();

export function registerPaneBrowserRoutes(app: FastifyInstance, options: {
  config: SpaceApiConfig;
  readBrowserRouteAvailability: () => Promise<BrowserRouteAvailability>;
  readGeminiAccountProfileDetails: (profileId: string) => Promise<{ authStatus: "CONNECTED" | "NOT_CONNECTED" | "UNAVAILABLE"; email: string | null; }>;
  store: SpaceStore;
  browserSessionManager: BrowserSessionManagerWithHostHealth;
  routeOptions: Pick<RouteShorthandOptions, "config">;
  youtubePlaybackStore: YouTubePlaybackStore;
  youtubeAccountStore: YouTubeAccountStore;
  browserAccountStore: YouTubeAccountStore;
  youtubeSessionStarts: Map<string, Promise<PaneBrowserSessionResponse>>;
  youtubeAccountOperations: Map<string, Promise<unknown>>;
  withYouTubeAccountLock: <T>(paneId: string, operation: () => Promise<T>) => Promise<T>;
  youtubeAccountOwner: (userId: string, pane: Pane) => Promise<string>;
  selectedGoogleBrowserAccount: (userId: string, pane: Pane, profileId: string | null) => Promise<GoogleAccount | undefined>;
  paneGoogleAccountSelection: (userId: string, pane: Pane) => Promise<string | null>;
  resolvePaneBrowserAccount: (userId: string, pane: Pane, choice?: string | null) => Promise<PaneBrowserAccount>;
  adoptPaneSignIn: (userId: string, pane: Pane, resolved: PaneBrowserAccount, actor: BrowserHostActorContext) => Promise<PaneBrowserAccount>;
  effectivePaneProfileId: (userId: string, pane: Pane) => Promise<string | null>;
  browserAccountChoices: (userId: string, pane: Pane) => Promise<BrowserAccountChoice[]>;
  /** The operator chose a Google account in a Job Copilot pane; the copilot reads mail and calendar through it. */
  onJobCopilotAccountSelected?: (userId: string, email: string) => Promise<void>;
  /** The Job Copilot pane a new one continues (its tabs and view); null when there is none. */
  previousCopilotPane?: (pane: Pane) => Promise<Pane | null>;
  /** The Video engine Full text reads the video's captions with (tests pass a fake; default the real one). */
  videoEngine?: VideoEngineRun;
  /** Drops CLI automation sockets of a pane when an operator takes control. */
  cliBrowserCdpProxy?: { closeForPane(paneId: string, refusal: "BROWSER_CONTROL_HELD" | "ACTIVE_TAB_MOVED", reason: string): number; connectionCount(paneId: string): number };
  /** Operator input per control lease, shared with the stream socket and the CLI bridge (idle release, agent reclaim). */
  controlActivity?: BrowserControlActivity;
  /** The operator gave a pane's browser back: the handoff's notification settles at once (Needs you, operator request 2026-10-24). */
  onControlReleased?: (paneId: string) => void;
}) {
  const controlActivity = options.controlActivity ?? createBrowserControlActivity();
  // An idle operator lease goes back to the agent even when no heartbeat or agent call comes (operator 2026-10-15).
  const stopIdleRelease = startBrowserControlIdleRelease({ store: options.store, browserSessionManager: options.browserSessionManager, activity: controlActivity });
  app.addHook("onClose", async () => stopIdleRelease());
  const { config, readGeminiAccountProfileDetails, store, browserSessionManager,
    routeOptions: defaultRouteRateLimitOptions, youtubePlaybackStore, youtubeAccountStore, browserAccountStore,
    youtubeSessionStarts, youtubeAccountOperations, withYouTubeAccountLock, youtubeAccountOwner,
    selectedGoogleBrowserAccount, paneGoogleAccountSelection, resolvePaneBrowserAccount, adoptPaneSignIn,
    effectivePaneProfileId, browserAccountChoices } = options;
  // An agent may ask for a handoff while the operator already holds the browser. Taking control again or the
  // lease heartbeat (every 15 s) then accepts it; before, the copilot's card stayed until the lease ran out.
  // `pane` (taking control): a night handoff left on its closed browser moves to the browser it reopened as (Take control restarts it).
  async function acceptHandoffForOperatorLease(user: FastifyRequest["user"], lease: BrowserControlLease, pane?: Pane): Promise<void> {
    if (!user || lease.holderType !== "OPERATOR" || lease.status !== "ACTIVE") return;
    let handoff = await store.getActiveBrowserHandoffRequest(lease.sessionId);
    const night = !handoff && pane ? await closedNightHandoff(store, pane, lease.sessionId) : null;
    if (night) {
      // Created before the old one ends, so its card never settles in between.
      handoff = await store.createBrowserHandoffRequest({ sessionId: lease.sessionId, paneId: night.paneId, roomId: night.roomId,
        requestedByType: night.requestedByType, requestedById: night.requestedById, reason: night.reason, ttlSeconds: 1800 });
      await store.updateBrowserHandoffRequest(night.handoffRequestId, { status: "CANCELLED" });
    }
    if (handoff?.status !== "REQUESTED") return;
    await store.updateBrowserHandoffRequest(handoff.handoffRequestId, {
      status: "ACCEPTED",
      operatorUserId: user.id,
      operatorEmail: user.email,
      operatorRole: user.role === "USER" ? undefined : user.role,
      controlLeaseId: lease.leaseId
    });
  }
  const accountControl: PaneBrowserAccountControl = {
    async list(userId, pane) {
      return { selectedProfileId: await paneGoogleAccountSelection(userId, pane), effectiveProfileId: await effectivePaneProfileId(userId, pane),
        profiles: await browserAccountChoices(userId, pane) };
    },
    /** Saves the pane's account and stops its browser, so the next start opens that account. */
    async select(userId, pane, profileId, signIn, traceId, actor) {
      const account = await selectedGoogleBrowserAccount(userId, pane, profileId);
      const privateProfile = profileId === privatePaneProfileId;
      if (profileId !== null && !privateProfile && !account && !await store.getCliAccountProfile("cli:gemini", profileId)) throw new SpaceNotFoundError("The selected Google account is no longer available.");
      // Use metadata from the existing broker; Google credentials never leave Chrome.
      const details = account ?? (profileId === null || privateProfile ? null : await readGeminiAccountProfileDetails(profileId).catch(() => null));
      return withYouTubeAccountLock(pane.id, async () => {
        await youtubeSessionStarts.get(pane.id)?.catch(() => undefined);
        await browserSessionManager.stopPane(pane.id, traceId, actor);
        await browserAccountStore.save(await youtubeAccountOwner(userId, pane), pane.id, profileId);
        const openSignIn = profileId !== null && (signIn === true || (!account && !privateProfile));
        return { selectedProfileId: profileId, targetUrl: openSignIn ? googleAccountSignInUrl(details?.email ?? null) : config.browserSessionsDefaultUrl, email: details?.email ?? null };
      });
    },
    async switchTab(userId, pane, pageId, profileId, signIn, traceId, actor, url) {
      // Freelance Copilot tabs leave through the platform's egress route, which another account's Chrome does not use.
      if (pane.mode === "FREELANCE_COPILOT") throw new SpaceConflictError("Freelance Copilot tabs keep the pane's Google account.");
      if (!browserSessionManager.listPages) throw new SpaceFeatureDisabledError("BROWSER_PAGES_UNAVAILABLE", "Browser page management is unavailable on this runtime.");
      // A Browser Host from before per-tab accounts would switch the whole pane instead of the tab.
      if ((await browserSessionManager.listPages(pane)).pages.some((page) => page.account === undefined)) {
        throw new SpaceConflictError("BROWSER_HOST_RESTART_REQUIRED: Tabs in another Google account need the Browser Host restart that ships them.");
      }
      const resolved = profileId === null ? null : await resolvePaneBrowserAccount(userId, pane, profileId);
      const email = resolved?.account?.email ?? (profileId === null || profileId === privatePaneProfileId || resolved?.account ? null
        : (await readGeminiAccountProfileDetails(profileId).catch(() => null))?.email ?? null);
      await withYouTubeAccountLock(pane.id, () => browserSessionManager.startOrRestore({
        pane,
        ...(resolved?.account ? { googleAccount: { ownerUserId: userId, accountId: resolved.account.id } }
          : resolved?.sharedProfileKey ? { sharedProfileKey: resolved.sharedProfileKey } : resolved ? { profileKey: resolved.profileKey } : {}),
        accountTab: { pageId, profileId, label: email, ...(signIn && profileId !== null ? { url: googleAccountSignInUrl(email) } : url ? { url } : {}) },
        traceId
      }, actor));
      // Agent automation (space_playwright_pane) reconnects to the Chrome the tab now lives in on its next command.
      options.cliBrowserCdpProxy?.closeForPane(pane.id, "ACTIVE_TAB_MOVED", "The tab moved into another Google account's browser.");
      return browserSessionManager.listPages(pane);
    },
    async openTab(userId, pane, url, profileId, traceId, actor) {
      if (!browserSessionManager.createPage) throw new SpaceFeatureDisabledError("BROWSER_PAGES_UNAVAILABLE", "Browser page management is unavailable on this runtime.");
      if (profileId === null || profileId === await effectivePaneProfileId(userId, pane)) return browserSessionManager.createPage(pane, url, true, traceId, actor);
      // Freelance Copilot: a tab moved into another account's Chrome would leave without the platform routes the Browser Host
      // starts a Freelance pane's Chrome with, so the whole pane reopens in that account with the address.
      if (pane.mode === "FREELANCE_COPILOT") {
        if (!browserSessionManager.listPages) throw new SpaceFeatureDisabledError("BROWSER_PAGES_UNAVAILABLE", "Browser page management is unavailable on this runtime.");
        const current = await store.getActivePaneBrowserSession(pane.id);
        await accountControl.select(userId, pane, profileId, false, traceId, actor);
        await accountControl.start(userId, pane, { viewport: current?.viewport ?? "desktop", targetUrl: url, streamMode: current?.streamMode ?? "AUTO",
          includeInitialFrame: false, ownerAgentId: actor.holderType === "AGENT" ? actor.holderId : null }, traceId, actor);
        return browserSessionManager.listPages(pane);
      }
      // The host opens the URL straight in the other account's Chrome and closes the blank tab, so it never loads in the pane's account.
      const blank = (await browserSessionManager.createPage(pane, undefined, true, traceId, actor)).activePageId;
      if (!blank) throw new SpaceConflictError("The browser did not open a new tab.");
      try {
        return await accountControl.switchTab(userId, pane, blank, profileId, false, traceId, actor, url);
      } catch (error) {
        await browserSessionManager.closePage?.(pane, blank, traceId, actor).catch(() => undefined);
        throw error;
      }
    },
    /** Starts the pane's browser in the Google account chosen for it. */
    start(userId, pane, input, traceId, actor) {
      const startSession = async () => {
        const priorYouTube = pane.mode === "YOUTUBE" ? await store.getLatestPaneBrowserSession(pane.id) : null;
        // A new Job, Marketing or Freelance Copilot pane opens where the previous one left off: its view and its tabs (only before its own first session).
        const previous = await options.previousCopilotPane?.(pane) ?? null;
        const previousPane = previous && !await store.getLatestPaneBrowserSession(pane.id) ? previous : null;
        const inherited = previousPane ? await store.getLatestPaneBrowserSession(previousPane.id) : null;
        const restore = inherited ? browserSessionRestoreUrls(inherited) : null;
        const resolved = await adoptPaneSignIn(userId, pane, await resolvePaneBrowserAccount(userId, pane), actor);
        const { selectedProfileId, account } = resolved;
        const sharedProfileKey = account ? undefined : resolved.sharedProfileKey;
        const profileKey = account ? undefined : resolved.profileKey ?? undefined;
        if (pane.mode === "YOUTUBE" && selectedProfileId && profileKey && !sharedProfileKey && !await store.getActivePaneBrowserSession(pane.id)) {
          const owner = await youtubeAccountOwner(userId, pane);
          const peerIds = await youtubeAccountStore.knownPanes(owner);
          const peers = await Promise.all(peerIds.filter(id => id !== pane.id).map(async (id) => {
            const peer = await getPaneById(store, id).catch(() => null);
            return peer?.mode === "YOUTUBE" && await youtubeAccountOwner(userId, peer) === owner
              ? { roomId: peer.roomId, paneId: peer.id } : null;
          }));
          try {
            await seedYouTubeSignIn({
              profileRoot: config.browserSessionsProfileRoot, profileKey,
              destination: { roomId: pane.roomId, paneId: pane.id },
              peers: peers.filter((peer): peer is { roomId: string; paneId: string } => peer !== null)
            });
          } catch {
            throw new SpaceConflictError("Saved Google sign-in could not be loaded. Retry opening this YouTube pane.");
          }
        }
        const matchesPriorProfile = account ? priorYouTube?.profileId === `google-account:${account.id}`
          : sharedProfileKey ? priorYouTube?.profileId === `cli-account:${sharedProfileKey}`
            : profileKey ? priorYouTube?.profilePath.endsWith(`/accounts/${profileKey}`) : !priorYouTube?.profilePath.includes("/accounts/");
        const starting = youtubeSessionStarts.get(pane.id) ?? browserSessionManager.startOrRestore({
          pane,
          viewport: inherited?.viewport ?? input.viewport,
          targetUrl: restore?.activeUrl ?? (priorYouTube && matchesPriorProfile && !priorYouTube.isActive && (!input.targetUrl || input.targetUrl === "https://www.youtube.com/") ? (priorYouTube.currentUrl ?? priorYouTube.targetUrl) : input.targetUrl),
          profileKey: profileKey ?? null,
          ...(sharedProfileKey ? { sharedProfileKey } : {}),
          ...(account ? { googleAccount: { ownerUserId: userId, accountId: account.id } } : {}),
          streamMode: input.streamMode,
          includeInitialFrame: input.includeInitialFrame,
          ownerAgentId: input.ownerAgentId ?? null,
          traceId
        }, actor);
        youtubeSessionStarts.set(pane.id, starting);
        try {
          const session = await starting;
          // shortcut: at most 20 inherited tabs (each opening refreshes the tab list); raise it if operators keep more open.
          const background = restore?.backgroundUrls.slice(0, restore.activeUrl ? 19 : 20) ?? [];
          // Opened one by one after the start answers, so the pane shows at once; a tab that fails to open is skipped.
          if (background.length > 0 && browserSessionManager.createPage) {
            void background.reduce<Promise<void>>((chain, url) => chain.then(() =>
              browserSessionManager.createPage!(pane, url, false, traceId, actor).then(() => undefined, () => undefined)), Promise.resolve());
          }
          return session;
        }
        finally { if (youtubeSessionStarts.get(pane.id) === starting) youtubeSessionStarts.delete(pane.id); }
      };
      return withYouTubeAccountLock(pane.id, startSession);
    },
    async route(pane) {
      return pane.mode === "FREELANCE_COPILOT" ? resolveFreelanceCopilotPaneMetadata(pane.freelanceCopilotMetadata).settings.browserEgress
        : await store.getPaneBrowserRoute(pane.id) ?? "direct";
    },
    async setRoute(userId, pane, route, traceId, actor) {
      assertBrowserPaneCompatible(pane);
      // The VPN routes (space-browser-egress@) exist only on the SpaceApp developer server; a self-hosted install has none.
      if (options.config.publicDistribution && route !== "direct") throw new SpaceConflictError("A self-hosted install has no VPN routes: its browsers leave from this server.");
      // Reject unavailable exits before changing the saved route or stopping a working Chrome.
      await assertBrowserRouteAvailable(route, options.readBrowserRouteAvailability);
      if (pane.mode === "FREELANCE_COPILOT") {
        // The existing Setup key: no new pane metadata for the running Browser Host to refuse (R9 item 4).
        const metadata = resolveFreelanceCopilotPaneMetadata(pane.freelanceCopilotMetadata);
        await store.updateFreelanceCopilotMetadata(pane.id, { ...metadata, settings: { ...metadata.settings, browserEgress: route } });
      } else await store.setPaneBrowserRoute(pane.id, route);
      // Operator 21/12 (Indonesia twice moved back to Greece): the chosen route wins; a Freelance Copilot on this pane's Chrome takes it as its
      // Setup route, else the Browser Host moves this pane back onto the Freelance route (browser.route_adopted).
      const profilePath = (await store.getActivePaneBrowserSession(pane.id))?.profilePath;
      const sharing = profilePath ? await Promise.all((await store.listActivePaneBrowserSessions())
        .filter(session => session.profilePath === profilePath && session.paneId !== pane.id).map(session => getPaneById(store, session.paneId).catch(() => null))) : [];
      const freelance = sharing.filter((other): other is Pane => other?.mode === "FREELANCE_COPILOT"
        && resolveFreelanceCopilotPaneMetadata(other.freelanceCopilotMetadata).settings.browserEgress !== route);
      for (const other of freelance) {
        const metadata = resolveFreelanceCopilotPaneMetadata(other.freelanceCopilotMetadata);
        await store.updateFreelanceCopilotMetadata(other.id, { ...metadata, settings: { ...metadata.settings, browserEgress: route } });
      }
      return { route, restarted: await accountControl.relaunch(userId, [pane, ...freelance], traceId, actor) > 0 };
    },
    async relaunch(userId, panes, traceId, actor) {
      const running = [];
      for (const pane of panes) {
        const current = await store.getActivePaneBrowserSession(pane.id);
        if (current) running.push({ pane, current, handoff: await store.getActiveBrowserHandoffRequest(current.sessionId) });
      }
      // Every pane stops before any starts: a Chrome that panes share closes only once none is left on it.
      return stopAllThenStart(running, ({ pane, current }) => withYouTubeAccountLock(pane.id, async () => {
        await youtubeSessionStarts.get(pane.id)?.catch(() => undefined);
        await browserSessionManager.stopPane(pane.id, traceId, actor ?? undefined).catch(async (error: unknown) => {
          // A refusal (an operator holds control) is an answer, not the hung stop below: waiting would restart nothing and report it restarted.
          if (error instanceof BrowserControlHeldError || error instanceof SpaceConflictError) throw error;
          // 21/11 (Job Copilot Andy): the host answers a stop at 30 s while a hung Chrome's stop runs on to its CDP bound and kill (60 s and up),
          // so the relaunch threw and left Chrome closed. It waits for that stop to close the session instead, then starts.
          for (const until = Date.now() + RELAUNCH_STOP_WAIT_MS; Date.now() < until; await delay(2_000)) {
            if ((await store.getActivePaneBrowserSession(pane.id))?.sessionId !== current.sessionId) return;
          }
          throw error;
        });
      }), async ({ pane, current, handoff }) => {
        const { activeUrl, backgroundUrls } = browserSessionRestoreUrls(current);
        const shown = activeUrl ?? current.currentUrl ?? current.targetUrl;
        const { session } = await accountControl.start(userId, pane, { viewport: current.viewport, ...(shown && /^https?:/.test(shown) ? { targetUrl: shown } : {}),
          streamMode: current.streamMode, includeInitialFrame: false, ownerAgentId: actor ? (actor.holderType === "AGENT" ? actor.holderId : null) : current.ownerAgentId },
        traceId, actor ?? { holderType: "AGENT", holderId: current.ownerAgentId ?? "space" });
        // The other tabs reopen one by one after the start answers, as a copilot's inherited tabs do; a tab that fails to open is skipped.
        void backgroundUrls.reduce<Promise<void>>((chain, url) => chain.then(() =>
          browserSessionManager.createPage?.(pane, url, false, traceId, actor ?? undefined).then(() => undefined, () => undefined)), Promise.resolve());
        if (!handoff) return;
        // Asked again on the new tab by the same asker for the same reason until the same expiry; created before the old one ends, so its card never settles.
        await store.createBrowserHandoffRequest({ sessionId: session.sessionId, paneId: pane.id, roomId: pane.roomId, requestedByType: handoff.requestedByType,
          requestedById: handoff.requestedById, reason: handoff.reason, ttlSeconds: Math.min(57_600, Math.max(30, Math.round((Date.parse(handoff.expiresAt) - Date.now()) / 1000))) });
        await store.updateBrowserHandoffRequest(handoff.handoffRequestId, { status: "CANCELLED" });
      });
    }
  };
  // Network route (operator 31/10 01:00 WIB, plan clipboard:iLvBs5eOMZjF): where a pane browser's traffic leaves from, through the CLI VPN
  // routes; ADMIN only, like the routes themselves. The Browser Host applies it from its next start of the pane's Chrome.
  app.get("/api/panes/:id/browser/route", defaultRouteRateLimitOptions, async (request, reply) => {
    if (request.user?.role !== "ADMIN") return sendApiError(reply, 403, "ADMIN_REQUIRED", "The browser's network route requires the ADMIN role.");
    const pane = await getPaneById(store, parseQuery(idParamSchema, request.params).id);
    assertBrowserPaneCompatible(pane);
    return { route: await accountControl.route(pane), routes: options.config.publicDistribution ? ["direct"] : FREELANCE_EGRESS_ROUTES };
  });
  app.put("/api/panes/:id/browser/route", defaultRouteRateLimitOptions, async (request, reply) => {
    if (request.user?.role !== "ADMIN") return sendApiError(reply, 403, "ADMIN_REQUIRED", "The browser's network route requires the ADMIN role.");
    const pane = await getPaneById(store, parseQuery(idParamSchema, request.params).id);
    const { route } = parseBody(browserRouteInputSchema, request.body);
    return accountControl.setRoute(request.user.id, pane, route, request.requestIdForSpace, operatorBrowserActor(request));
  });
  app.get("/api/panes/:id/browser/accounts", defaultRouteRateLimitOptions, async (request, reply) => {
    if (request.user?.role !== "ADMIN") return sendApiError(reply, 403, "ADMIN_REQUIRED", "Google account selection requires the ADMIN role.");
    const { id } = parseQuery(idParamSchema, request.params);
    const pane = await getPaneById(store, id);
    if (!googleAccountPaneModes.has(pane.mode)) throw new SpaceConflictError("Google account selection requires a Browser or Job Copilot pane.");
    return accountControl.list(request.user.id, pane);
  });
  app.put("/api/panes/:id/browser/accounts", defaultRouteRateLimitOptions, async (request, reply) => {
    if (request.user?.role !== "ADMIN") return sendApiError(reply, 403, "ADMIN_REQUIRED", "Google account selection requires the ADMIN role.");
    const { id } = parseQuery(idParamSchema, request.params);
    const { profileId, signIn } = parseBody(selectYouTubeAccountSchema, request.body);
    const pane = await getPaneById(store, id);
    if (!googleAccountPaneModes.has(pane.mode)) throw new SpaceConflictError("Google account selection requires a Browser or Job Copilot pane.");
    const { email, ...selected } = await accountControl.select(request.user.id, pane, profileId, signIn, request.requestIdForSpace, operatorBrowserActor(request));
    // A Job Copilot pane's account is also the copilot's Google account for mail and calendar.
    if (pane.mode === "JOB_APPLY" && email) await options.onJobCopilotAccountSelected?.(request.user.id, email);
    return selected;
  });
  app.post("/api/panes/:id/browser/pages/:pageId/account", defaultRouteRateLimitOptions, async (request, reply) => {
    if (request.user?.role !== "ADMIN") return sendApiError(reply, 403, "ADMIN_REQUIRED", "Google account selection requires the ADMIN role.");
    const { id, pageId } = parseQuery(browserPageParamSchema, request.params);
    const { profileId, signIn } = parseBody(selectYouTubeAccountSchema, request.body);
    const pane = await getPaneById(store, id);
    if (!googleAccountPaneModes.has(pane.mode)) throw new SpaceConflictError("Google account selection requires a Browser or Job Copilot pane.");
    return accountControl.switchTab(request.user.id, pane, pageId, profileId, signIn, request.requestIdForSpace, operatorBrowserActor(request));
  });
  app.get("/api/panes/:id/youtube/accounts", defaultRouteRateLimitOptions, async (request, reply) => {
    if (request.user?.role !== "ADMIN") return sendApiError(reply, 403, "ADMIN_REQUIRED", "Google account selection requires the ADMIN role.");
    const { id } = parseQuery(idParamSchema, request.params);
    const pane = await getPaneById(store, id);
    if (pane.mode !== "YOUTUBE") throw new SpaceConflictError("Google account selection requires a YouTube pane.");
    const profiles = await browserAccountChoices(request.user.id, pane);
    const selectedProfileId = await paneGoogleAccountSelection(request.user.id, pane);
    return { selectedProfileId, effectiveProfileId: await effectivePaneProfileId(request.user.id, pane), profiles };
  });
  app.put("/api/panes/:id/youtube/accounts", defaultRouteRateLimitOptions, async (request, reply) => {
    if (request.user?.role !== "ADMIN") return sendApiError(reply, 403, "ADMIN_REQUIRED", "Google account selection requires the ADMIN role.");
    const { id } = parseQuery(idParamSchema, request.params);
    const { profileId, signIn } = parseBody(selectYouTubeAccountSchema, request.body);
    const pane = await getPaneById(store, id);
    if (pane.mode !== "YOUTUBE") throw new SpaceConflictError("Google account selection requires a YouTube pane.");
    const account = await selectedGoogleBrowserAccount(request.user.id, pane, profileId);
    const privateProfile = profileId === privatePaneProfileId;
    if (profileId !== null && !privateProfile && !account && !await store.getCliAccountProfile("cli:gemini", profileId)) throw new SpaceNotFoundError("The selected Google account is no longer available.");
    // The native helper returns only account metadata, never OAuth credentials.
    const details = account ?? (profileId === null || privateProfile ? null : await readGeminiAccountProfileDetails(profileId).catch(() => null));
    return withYouTubeAccountLock(pane.id, async () => {
      await youtubeSessionStarts.get(pane.id)?.catch(() => undefined);
      await browserSessionManager.stopPane(pane.id, request.requestIdForSpace, operatorBrowserActor(request));
      await youtubeAccountStore.save(await youtubeAccountOwner(request.user!.id, pane), pane.id, profileId);
      const openSignIn = profileId !== null && (signIn === true || (!account && !privateProfile));
      return { selectedProfileId: profileId, targetUrl: openSignIn ? youtubeAccountSignInUrl(details?.email ?? null) : "https://www.youtube.com/" };
    });
  });
  app.get("/api/youtube/search", defaultRouteRateLimitOptions, async (request, reply) => {
    const q = (request.query as { q?: unknown } | undefined)?.q;
    if (!q || typeof q !== "string" || !q.trim()) {
      return sendApiError(reply, 400, "BAD_REQUEST", "Search query 'q' is required.");
    }
    const query = q.trim();
    try {
      const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
      const res = await fetch(url, {
        signal: AbortSignal.timeout(10_000),
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          "Accept-Language": "en-US,en;q=0.9"
        }
      });
      const html = await res.text();
      const match = html.match(/var ytInitialData = ({.*?});<\/script>/s) || html.match(/ytInitialData = ({.*?});<\/script>/s); // format: html
      if (!match || !match[1]) {
        return { items: [] };
      }
      const data = JSON.parse(match[1]);
      const contents = data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents;
      const items: Array<{ videoId: string; title: string; channel: string; url: string }> = [];
      if (Array.isArray(contents)) {
        for (const section of contents) {
          const vSection = section?.itemSectionRenderer?.contents;
          if (Array.isArray(vSection)) {
            for (const it of vSection) {
              const vr = it?.videoRenderer;
              if (vr?.videoId) {
                const title = vr.title?.runs?.map((r: { text?: string }) => r.text).join("") || vr.title?.simpleText || "";
                const channel = vr.ownerText?.runs?.map((r: { text?: string }) => r.text).join("") || "";
                items.push({ videoId: vr.videoId, title, channel, url: `https://www.youtube.com/watch?v=${vr.videoId}` });
                if (items.length >= 5) break;
              }
            }
          }
          if (items.length >= 5) break;
        }
      }
      return { items };
    } catch (err) {
      request.log.warn({ err, event: "YOUTUBE_SEARCH_FAILED" }, "YouTube search failed.");
      return sendApiError(reply, 502, "YOUTUBE_SEARCH_FAILED", "YouTube search is unavailable right now.");
    }
  });
  app.get("/api/panes/:id/youtube/playback", defaultRouteRateLimitOptions, async (request) => {
    const { id } = parseQuery(idParamSchema, request.params);
    const pane = await getPaneById(store, id);
    if (pane.mode !== "YOUTUBE") throw new SpaceConflictError("Playback requires a YouTube pane.");
    return { playback: await youtubePlaybackStore.get((await store.getRoom(pane.roomId)).kind === "AGENT_PROOF" ? `${request.user!.id}:proof:${pane.roomId}` : request.user!.id, pane.id) };
  });
  app.put("/api/panes/:id/youtube/playback", defaultRouteRateLimitOptions, async (request) => {
    const { id } = parseQuery(idParamSchema, request.params);
    const pane = await getPaneById(store, id);
    if (pane.mode !== "YOUTUBE") throw new SpaceConflictError("Playback requires a YouTube pane.");
    const playback = parseBody(youtubePlaybackSchema, request.body);
    await youtubePlaybackStore.save((await store.getRoom(pane.roomId)).kind === "AGENT_PROOF" ? `${request.user!.id}:proof:${pane.roomId}` : request.user!.id, pane.id, playback);
    return { ok: true };
  });
  app.post("/api/panes/:id/youtube/summary", defaultRouteRateLimitOptions, async (request) => {
    const { id } = parseQuery(idParamSchema, request.params);
    const { videoId, kind } = parseBody(z.object({ videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/), kind: z.enum(["summary", "transcript"]).default("summary") }).strict(),
      request.body);
    const pane = await getPaneById(store, id);
    if (pane.mode !== "YOUTUBE") throw new SpaceConflictError("A video summary or full text requires a YouTube pane.");
    const { youtubeSummaryModel } = await store.getUserSettings(request.user!.id);
    return youtubeVideoText({ gatewayUrl: config.gatewayUrl, keyFile: config.codexLbKeyFile, model: youtubeSummaryModel, videoId, kind, traceId: request.id,
      captions: (id) => youtubeCaptions({ workRoot: config.videoWorkRoot, toolsDir: config.videoToolsDir, videoId: id, engine: options.videoEngine }) });
  });
  app.post("/api/panes/:id/youtube/watch", defaultRouteRateLimitOptions, async (request) => {
    const { id } = parseQuery(idParamSchema, request.params);
    const pane = await getPaneById(store, id);
    assertBrowserPaneCompatible(pane);
    if (pane.mode !== "YOUTUBE") throw new SpaceConflictError("Playback requires a YouTube pane.");
    await youtubeAccountOperations.get(pane.id)?.catch(() => undefined);
    await youtubeSessionStarts.get(pane.id)?.catch(() => undefined);
    // Stop captures the current video time and flushes the persistent Chrome profile.
    await browserSessionManager.stopPane(pane.id, request.requestIdForSpace, operatorBrowserActor(request));
    const prior = await store.getLatestPaneBrowserSession(pane.id);
    return { currentUrl: prior?.currentUrl ?? prior?.targetUrl ?? null };
  });
  app.get("/api/panes/:id/browser/session", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(idParamSchema, request.params);
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    // A stopped browser (including closing its last tab) stays empty across
    // reloads and viewers. Starting Chrome requires an explicit +/navigation.
    if (pane.mode === "BROWSER" || pane.mode === "JOB_APPLY" || pane.mode === "MARKETING_COPILOT" || pane.mode === "FREELANCE_COPILOT") {
      const prior = await store.getLatestPaneBrowserSession(pane.id);
      if (prior?.status === "CLOSED" && !prior.isActive) {
        return { session: { ...prior, pages: [], activePageId: null }, frame: null, websocket: null };
      }
    }
    const session = await browserSessionManager.getActive(pane);
    if (!session) {
      throw withHoldCode(new SpaceNotFoundError(`Active browser session for pane ${pane.id} was not found.`), "NO_BROWSER", { paneId: pane.id });
    }
    // `?frame=0`: pollers that only read the state; the frame is up to 1 MB (lag report 24/12).
    return (request.query as { frame?: unknown }).frame === "0" ? { ...session, frame: null } : session;
  });
  app.get("/api/panes/:id/browser/handoff", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(idParamSchema, request.params);
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    // Copilot panes poll this: no browser or no handoff is their normal state, so it answers null instead of a logged 404.
    const session = await getActiveBrowserSessionForPane(store, pane).catch((error: unknown) => {
      if (error instanceof SpaceNotFoundError) return null;
      throw error;
    });
    if (!session) return browserHandoffRequestResponseSchema.parse({ handoff: null });
    const active = await store.getActiveBrowserHandoffRequest(session.sessionId);
    const handoff = active ?? (await store.listBrowserHandoffRequests(pane.roomId)).find((candidate) => candidate.sessionId === session.sessionId);
    return browserHandoffRequestResponseSchema.parse({ handoff: handoff ?? null });
  });
  app.post("/api/panes/:id/browser/session", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(idParamSchema, request.params);
    const input = parseBody(createPaneBrowserSessionRequestSchema, request.body ?? {});
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    const session = await accountControl.start(request.user!.id, pane, input, request.requestIdForSpace, operatorBrowserActor(request));
    // Closing while Chrome starts must not leave an orphan browser behind.
    if ((await getPaneById(store, pane.id)).isClosed) {
      await browserSessionManager.stopPane(pane.id, request.requestIdForSpace, operatorBrowserActor(request));
      throw new SpaceConflictError("The pane was closed while its browser was starting.");
    }
    await recordAudit(store, request, {
      action: "pane.browser.session",
      targetType: "pane",
      targetId: pane.id,
      metadata: {
        roomId: pane.roomId,
        sessionId: session.session.sessionId,
        viewport: session.session.viewport,
        currentUrl: session.session.currentUrl
      }
    });
    return session;
  });
  app.patch("/api/panes/:id/browser/session", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(idParamSchema, request.params);
    const input = parseBody(updatePaneBrowserSessionRequestSchema, request.body ?? {});
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    let response = input.viewport ? await browserSessionManager.setViewport(pane, input.viewport, request.requestIdForSpace, operatorBrowserActor(request)) : null;
    if (input.targetUrl) {
      response = await browserSessionManager.navigate(pane, input.targetUrl, request.requestIdForSpace, operatorBrowserActor(request));
    }
    if (input.streamMode) {
      if (!browserSessionManager.setStreamMode) {
        throw new SpaceFeatureDisabledError("BROWSER_STREAM_MODE_UNAVAILABLE", "Adaptive browser stream modes are unavailable on this runtime.");
      }
      response = await browserSessionManager.setStreamMode(pane, input.streamMode, request.requestIdForSpace, operatorBrowserActor(request));
    }
    if (!response) {
      throw withHoldCode(new SpaceNotFoundError(`Active browser session for pane ${pane.id} was not found.`), "NO_BROWSER", { paneId: pane.id });
    }
    await recordAudit(store, request, {
      action: "pane.browser.update",
      targetType: "pane",
      targetId: pane.id,
      metadata: {
        roomId: pane.roomId,
        sessionId: response.session.sessionId,
        viewport: response.session.viewport,
        currentUrl: response.session.currentUrl
      }
    });
    return response;
  });
  app.post("/api/panes/:id/browser/navigate", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(idParamSchema, request.params);
    const input = parseBody(browserNavigateInputSchema, request.body ?? {});
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    const response = await browserSessionManager.navigate(pane, input.url, request.requestIdForSpace, operatorBrowserActor(request));
    await recordAudit(store, request, {
      action: "pane.browser.navigate",
      targetType: "pane",
      targetId: pane.id,
      metadata: { roomId: pane.roomId, sessionId: response.session.sessionId, currentUrl: response.session.currentUrl }
    });
    return response;
  });
  app.get("/api/panes/:id/browser/pages", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(idParamSchema, request.params);
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    if (!browserSessionManager.listPages) {
      throw new SpaceFeatureDisabledError("BROWSER_PAGES_UNAVAILABLE", "Browser page management is unavailable on this runtime.");
    }
    const pages = await browserSessionManager.listPages(pane);
    // The frame's corner label names the CLI pane driving this browser and its room (operator request 2026-10-20).
    return { ...pages, agent: await browserAgentOf(store, controlActivity, pane.id, (options.cliBrowserCdpProxy?.connectionCount(pane.id) ?? 0) > 0) };
  });
  app.post("/api/panes/:id/browser/pages", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(idParamSchema, request.params);
    const input = parseBody(createBrowserPageInputSchema, request.body ?? {});
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    if (!browserSessionManager.createPage) {
      throw new SpaceFeatureDisabledError("BROWSER_PAGES_UNAVAILABLE", "Browser page management is unavailable on this runtime.");
    }
    await assertBrowserTabRoom({ store, listPages: browserSessionManager.listPages?.bind(browserSessionManager) }, pane);
    return browserSessionManager.createPage(pane, input.url, input.activate, request.requestIdForSpace, operatorBrowserActor(request));
  });
  app.post("/api/panes/:id/browser/pages/:pageId/activate", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(browserPageParamSchema, request.params);
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    if (!browserSessionManager.activatePage) {
      throw new SpaceFeatureDisabledError("BROWSER_PAGES_UNAVAILABLE", "Browser page management is unavailable on this runtime.");
    }
    return browserSessionManager.activatePage(pane, params.pageId, request.requestIdForSpace, operatorBrowserActor(request));
  });
  // Go now lands on the spot (operator 3/11 12:40 WIB): what waits for the operator on that tab (a reCAPTCHA, a code, an empty required field) is scrolled into view.
  app.post("/api/panes/:id/browser/pages/:pageId/reveal", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(browserPageParamSchema, request.params);
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    return revealBrowserNeed({ config, pane, session: await getActiveBrowserSessionForPane(store, pane), pageId: params.pageId });
  });
  // Design Mode (goal e803 gap #4): the element under the operator's click, as selector, HTML and computed styles.
  app.post("/api/panes/:id/browser/pick", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(idParamSchema, request.params);
    const input = parseBody(z.object({ x: z.number().finite().min(0).max(20_000), y: z.number().finite().min(0).max(20_000) }), request.body ?? {});
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    return pickElement({ config, pane, session: await getActiveBrowserSessionForPane(store, pane) }, input.x, input.y);
  });
  app.post("/api/panes/:id/browser/pages/:pageId/close", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(browserPageParamSchema, request.params);
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    if (!browserSessionManager.closePage) {
      throw new SpaceFeatureDisabledError("BROWSER_PAGES_UNAVAILABLE", "Browser page management is unavailable on this runtime.");
    }
    return browserSessionManager.closePage(pane, params.pageId, request.requestIdForSpace, operatorBrowserActor(request));
  });
  app.post("/api/panes/:id/browser/control/acquire", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(idParamSchema, request.params);
    const input = parseBody(acquireBrowserControlInputSchema, request.body ?? {});
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    if (!browserSessionManager.acquireControl) {
      throw new SpaceFeatureDisabledError("BROWSER_CONTROL_UNAVAILABLE", "Browser control handoff is unavailable on this runtime.");
    }
    const holderId = input.holderType === "OPERATOR" ? request.user?.id ?? input.holderId : input.holderId;
    const lease = await browserSessionManager.acquireControl(
      pane,
      { ...input, holderId },
      request.requestIdForSpace,
      operatorBrowserActor(request)
    );
    // Agent automation attached over CDP must not fight the operator for the page.
    if (lease.holderType === "OPERATOR") options.cliBrowserCdpProxy?.closeForPane(pane.id, "BROWSER_CONTROL_HELD", "An operator took browser control.");
    controlActivity.noteInput(lease.leaseId);
    controlActivity.watch(lease);
    await acceptHandoffForOperatorLease(request.user, lease, pane);
    await recordAudit(store, request, {
      action: "pane.browser.control.acquire",
      targetType: "pane",
      targetId: pane.id,
      metadata: { sessionId: lease.sessionId, leaseId: lease.leaseId, holderType: lease.holderType, holderId: lease.holderId }
    });
    return browserControlLeaseResponseSchema.parse({ lease });
  });
  app.post("/api/panes/:id/browser/control/heartbeat", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(idParamSchema, request.params);
    const input = parseBody(browserControlLeaseActionInputSchema, request.body ?? {});
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    if (!browserSessionManager.heartbeatControl) {
      throw new SpaceFeatureDisabledError("BROWSER_CONTROL_UNAVAILABLE", "Browser control handoff is unavailable on this runtime.");
    }
    const { present, ...hostInput } = input;
    const current = await store.getBrowserControlLease(input.leaseId);
    const handoff = current?.status === "ACTIVE" && current.holderType === "OPERATOR" ? await store.getActiveBrowserHandoffRequest(current.sessionId) : null;
    const presenceHold = current?.paneId === pane.id && handoff?.status === "ACCEPTED" && handoff.controlLeaseId === current.leaseId
      && SIGN_IN_HANDOFF_REASON.test(handoff.reason) && controlActivity.inputIdleMs(current) < BROWSER_CONTROL_PRESENCE_HOLD_MAX_MS;
    if (presenceHold && present) controlActivity.notePresence(current.leaseId);
    // A heartbeat alone (an open tab, an old web bundle) does not keep an operator lease nobody has touched.
    if (current?.status === "ACTIVE" && current.holderType === "OPERATOR" && current.paneId === pane.id
      && controlActivity.idleMs(current) >= BROWSER_CONTROL_IDLE_RELEASE_MS) {
      const released = await releaseBrowserControlLease({ store, browserSessionManager, activity: controlActivity },
        { pane, lease: current, request, auditAction: "pane.browser.control.idle_release", auditMetadata: { idleSeconds: Math.floor(controlActivity.idleMs(current) / 1000) } });
      return browserControlLeaseResponseSchema.parse({ lease: released });
    }
    const lease = await browserSessionManager.heartbeatControl(pane, hostInput, request.requestIdForSpace, operatorBrowserActor(request));
    controlActivity.watch(lease);
    await acceptHandoffForOperatorLease(request.user, lease);
    return browserControlLeaseResponseSchema.parse({ lease, ...(presenceHold ? { presenceHold } : {}) });
  });
  app.post("/api/panes/:id/browser/control/release", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(idParamSchema, request.params);
    const input = parseBody(browserControlLeaseActionInputSchema, request.body ?? {});
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    if (!browserSessionManager.releaseControl) {
      throw new SpaceFeatureDisabledError("BROWSER_CONTROL_UNAVAILABLE", "Browser control handoff is unavailable on this runtime.");
    }
    const current = await store.getBrowserControlLease(input.leaseId);
    if (!current || current.paneId !== pane.id) throw new SpaceNotFoundError("Browser control lease was not found.");
    // The same path as the idle release and the agent's reclaim: the completed handoff fences the page before the agent gets the browser back.
    const lease = await releaseBrowserControlLease({ store, browserSessionManager, activity: controlActivity },
      { pane, lease: current, request, auditAction: "pane.browser.control.release" });
    options.onControlReleased?.(pane.id);
    return browserControlLeaseResponseSchema.parse({ lease });
  });
  app.post("/api/panes/:id/browser/input", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(idParamSchema, request.params);
    const input = parseBody(browserRuntimeInputSchema, request.body ?? {});
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    if (!browserSessionManager.input) {
      throw new SpaceFeatureDisabledError("BROWSER_INPUT_UNAVAILABLE", "High fidelity browser input is unavailable on this runtime.");
    }
    if ("leaseId" in input && typeof input.leaseId === "string" && countsAsOperatorInput(input)) controlActivity.noteInput(input.leaseId);
    return browserSessionManager.input(pane, input, request.requestIdForSpace, operatorBrowserActor(request));
  });
  app.post("/api/panes/:id/browser/captures", defaultRouteRateLimitOptions, async (request, reply) => {
    const params = parseQuery(idParamSchema, request.params);
    const input = parseBody(createBrowserCaptureJobRequestSchema, request.body ?? {});
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    if (!browserSessionManager.createCapture) {
      throw new SpaceFeatureDisabledError("BROWSER_CAPTURE_UNAVAILABLE", "Browser capture jobs are unavailable on this runtime.");
    }
    const job = await browserSessionManager.createCapture(pane, input.options, {
      requestedByType: "OPERATOR",
      requestedById: request.user?.id ?? "operator:unknown",
      traceId: request.requestIdForSpace
    });
    await recordAudit(store, request, {
      action: "pane.browser.capture.queued",
      targetType: "pane",
      targetId: pane.id,
      metadata: { sessionId: job.sessionId, jobId: job.jobId, kind: job.options.kind }
    });
    return reply.code(202).send(browserCaptureJobResponseSchema.parse({ job }));
  });
  app.get("/api/panes/:id/browser/captures/:jobId", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(browserCaptureParamSchema, request.params);
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    if (!browserSessionManager.getCapture) {
      throw new SpaceFeatureDisabledError("BROWSER_CAPTURE_UNAVAILABLE", "Browser capture jobs are unavailable on this runtime.");
    }
    return browserCaptureJobResponseSchema.parse({ job: await browserSessionManager.getCapture(pane, params.jobId) });
  });
  app.get("/api/panes/:id/browser/captures/:jobId/segments", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(browserCaptureParamSchema, request.params);
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    const job = await store.getBrowserCaptureJob(params.jobId);
    if (!job || job.paneId !== pane.id) throw new SpaceNotFoundError(`Browser capture job ${params.jobId} was not found.`);
    return browserCaptureSegmentListResponseSchema.parse({
      jobId: job.jobId,
      segments: await store.listBrowserCaptureSegments(job.jobId)
    });
  });
  app.get("/api/panes/:id/browser/captures/:jobId/timeline", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(browserCaptureParamSchema, request.params);
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    const job = await store.getBrowserCaptureJob(params.jobId);
    if (!job || job.paneId !== pane.id) throw new SpaceNotFoundError(`Browser capture job ${params.jobId} was not found.`);
    const segments = await store.listBrowserCaptureSegments(job.jobId);
    const manifest = await readBrowserCaptureTimelineManifest(config.browserEvidenceArtifactRoot, job.jobId);
    let liveEvents: BrowserTimelineEventSummary[] = [];
    if (browserSessionManager.diagnostics) {
      const diagnostics = await browserSessionManager.diagnostics(pane, true, 1000).catch(() => null);
      if (diagnostics?.sessionId === job.sessionId) {
        liveEvents = browserDiagnosticsResponseSchema.parse(diagnostics).events;
      }
    }
    const frames = manifest?.frames ?? [];
    const events = [...new Map([...(manifest?.events ?? []), ...liveEvents].map((event) => [event.eventId, event])).values()]
      .sort((left, right) => left.occurredAt.localeCompare(right.occurredAt))
      .slice(-1000);
    return browserCaptureTimelineResponseSchema.parse({
      jobId: job.jobId,
      sessionId: job.sessionId,
      durationMs: manifest?.durationMs ?? segments.reduce((sum, segment) => sum + segment.durationMs, 0),
      frameCount: manifest?.frameCount ?? segments.reduce((sum, segment) => sum + segment.frameCount, 0),
      segmentCount: manifest?.segmentCount ?? segments.length,
      frames,
      events: correlateBrowserTimelineEvents(events, frames)
    });
  });
  app.post("/api/panes/:id/browser/captures/:jobId/stop", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(browserCaptureParamSchema, request.params);
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    if (!browserSessionManager.stopCapture) {
      throw new SpaceFeatureDisabledError("BROWSER_CAPTURE_CONTROL_UNAVAILABLE", "Stopping browser captures is unavailable on this runtime.");
    }
    const job = await browserSessionManager.stopCapture(
      pane,
      params.jobId,
      request.requestIdForSpace,
      operatorBrowserActor(request)
    );
    await recordAudit(store, request, {
      action: "pane.browser.capture.stop",
      targetType: "pane",
      targetId: pane.id,
      metadata: { sessionId: job.sessionId, jobId: job.jobId, status: job.status }
    });
    return browserCaptureJobResponseSchema.parse({ job });
  });
  app.post("/api/panes/:id/browser/captures/:jobId/cancel", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(browserCaptureParamSchema, request.params);
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    if (!browserSessionManager.cancelCapture) {
      throw new SpaceFeatureDisabledError("BROWSER_CAPTURE_CONTROL_UNAVAILABLE", "Cancelling browser captures is unavailable on this runtime.");
    }
    const job = await browserSessionManager.cancelCapture(
      pane,
      params.jobId,
      request.requestIdForSpace,
      operatorBrowserActor(request)
    );
    await recordAudit(store, request, {
      action: "pane.browser.capture.cancel",
      targetType: "pane",
      targetId: pane.id,
      metadata: { sessionId: job.sessionId, jobId: job.jobId, status: job.status }
    });
    return browserCaptureJobResponseSchema.parse({ job });
  });
  app.get("/api/panes/:id/browser/diagnostics", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(idParamSchema, request.params);
    const query = parseQuery(browserDiagnosticsQuerySchema, request.query);
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    if (!browserSessionManager.diagnostics) {
      throw new SpaceFeatureDisabledError("BROWSER_DIAGNOSTICS_UNAVAILABLE", "Browser diagnostics are unavailable on this runtime.");
    }
    return browserDiagnosticsResponseSchema.parse(await browserSessionManager.diagnostics(pane, query.includeNetwork, query.limit));
  });
  app.get("/api/panes/:id/browser/bookmarks", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(idParamSchema, request.params);
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    const session = await getActiveBrowserSessionForPane(store, pane);
    return listManagedBrowserBookmarks(session);
  });
  app.post("/api/panes/:id/browser/bookmarks", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(idParamSchema, request.params);
    const input = parseBody(createBrowserBookmarkInputSchema, request.body ?? {});
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    const session = await getActiveBrowserSessionForPane(store, pane);
    const requestedUrl = input.url ?? session.currentUrl ?? session.targetUrl;
    if (!requestedUrl) {
      throw new SpaceConflictError("Browser session has no current URL to bookmark.");
    }
    const url = await assertSafeBrowserTargetUrl(requestedUrl, config);
    const bookmark = await addManagedBrowserBookmark(session, {
      title: input.title ?? session.title ?? undefined,
      url
    });
    const bookmarks = await listManagedBrowserBookmarks(session);
    await recordAudit(store, request, {
      action: "pane.browser.bookmark.add",
      targetType: "pane",
      targetId: pane.id,
      metadata: { roomId: pane.roomId, sessionId: session.sessionId, bookmarkId: bookmark.id, hostname: safeAuditHostname(bookmark.url) }
    });
    return browserBookmarkListResponseSchema.parse(bookmarks);
  });
  app.post("/api/panes/:id/browser/bookmarks/import", defaultRouteRateLimitOptions, async (request, reply) => {
    const params = parseQuery(idParamSchema, request.params);
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    const session = await getActiveBrowserSessionForPane(store, pane);
    if (!request.isMultipart()) {
      return sendApiError(reply, 400, "BAD_REQUEST", "Bookmark import must use multipart/form-data.");
    }

    return withStagedUploads(request, config.browserEvidenceArtifactRoot,
      { maxFiles: 1, fileBytes: browserBookmarkImportMaxBytes }, async uploads => {
      const upload = uploads[0]!;
      if (!browserBookmarkImportMimeTypes.has(upload.declaredMimeType)) {
        return sendApiError(reply, 422, "UNSUPPORTED_MEDIA_TYPE", "Bookmark import accepts Chrome/Chromium Bookmarks JSON files.");
      }
      const uploadBuffer = await readStagedUpload(config.browserEvidenceArtifactRoot, upload);
      let parsedImport: ReturnType<typeof parseChromeBookmarksImport>;
      try {
        parsedImport = parseChromeBookmarksImport(uploadBuffer);
      } catch {
        return sendApiError(reply, 422, "INVALID_BOOKMARKS_FILE", "Bookmark import must be a valid Chrome/Chromium Bookmarks JSON file.");
      }

      const safeBookmarks: BrowserBookmarkImportCandidate[] = [];
      let skippedCount = parsedImport.skippedCount;
      const guard = new BrowserRequestGuard([config.browserEvidenceTargetOrigin, config.harnessOrigin]); // one for the file: it looks each host up once
      for (const candidate of parsedImport.bookmarks) {
        try {
          safeBookmarks.push({
            title: candidate.title,
            url: await guard.assertAllowed(candidate.url)
          });
        } catch {
          skippedCount += 1;
        }
      }
      const imported = await importManagedBrowserBookmarks(session, { bookmarks: safeBookmarks, skippedCount });
      await recordAudit(store, request, {
        action: "pane.browser.bookmark.import",
        targetType: "pane",
        targetId: pane.id,
        metadata: {
          roomId: pane.roomId,
          sessionId: session.sessionId,
          importedCount: imported.importedCount,
          skippedCount: imported.skippedCount,
          hostnames: safeAuditHostnames(safeBookmarks.map((bookmark) => bookmark.url))
        }
      });
      return browserBookmarkImportResponseSchema.parse(imported);
    });
  });
  app.get("/api/panes/:id/browser/bookmarks/export", defaultRouteRateLimitOptions, async (request, reply) => {
    const params = parseQuery(idParamSchema, request.params);
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    const session = await getActiveBrowserSessionForPane(store, pane);
    const data = await exportManagedBrowserBookmarks(session);
    await recordAudit(store, request, {
      action: "pane.browser.bookmark.export",
      targetType: "pane",
      targetId: pane.id,
      metadata: { roomId: pane.roomId, sessionId: session.sessionId }
    });
    return reply
      .header("content-type", "application/json; charset=utf-8")
      .header("content-disposition", `attachment; filename="space-browser-bookmarks-${safeStorageSegment(pane.id)}.json"`)
      .send(`${JSON.stringify(data, null, 2)}\n`);
  });
  app.post("/api/panes/:id/browser/bookmarks/open", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(idParamSchema, request.params);
    const input = parseBody(openBrowserBookmarkInputSchema, request.body ?? {});
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    const session = await getActiveBrowserSessionForPane(store, pane);
    const bookmarks = await listManagedBrowserBookmarks(session);
    const bookmark = bookmarks.bookmarks.find((candidate) => candidate.id === input.bookmarkId);
    if (!bookmark) {
      throw new SpaceNotFoundError(`Browser bookmark ${input.bookmarkId} was not found.`);
    }
    const response = await browserSessionManager.navigate(pane, bookmark.url, request.requestIdForSpace, operatorBrowserActor(request));
    await recordAudit(store, request, {
      action: "pane.browser.bookmark.open",
      targetType: "pane",
      targetId: pane.id,
      metadata: { roomId: pane.roomId, sessionId: session.sessionId, bookmarkId: bookmark.id, hostname: safeAuditHostname(bookmark.url) }
    });
    return response;
  });
  app.post("/api/panes/:id/browser/viewport", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(idParamSchema, request.params);
    const input = parseBody(browserSetViewportInputSchema, request.body ?? {});
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    const response = await browserSessionManager.setViewport(pane, input.viewport, request.requestIdForSpace, operatorBrowserActor(request), input.dimensions);
    await recordAudit(store, request, {
      action: "pane.browser.viewport",
      targetType: "pane",
      targetId: pane.id,
      metadata: { roomId: pane.roomId, sessionId: response.session.sessionId, viewport: response.session.viewport }
    });
    return response;
  });
  app.post("/api/panes/:id/browser/action", defaultRouteRateLimitOptions, async (request) => {
    const params = parseQuery(idParamSchema, request.params);
    const input = parseBody(browserToolActionInputSchema, request.body ?? {});
    const pane = await getPaneById(store, params.id);
    assertBrowserPaneCompatible(pane);
    await assertBrowserHostPressKey(browserSessionManager, input);
    const result = input.type === "select_state" || input.type === "select_choose"
      ? await executeBrowserSelectAction({ manager: browserSessionManager, config, pane, input, traceId: request.requestIdForSpace, context: operatorBrowserActor(request) })
      : await browserSessionManager.action(pane, input, request.requestIdForSpace, operatorBrowserActor(request));
    await recordAudit(store, request, {
      action: "pane.browser.action",
      targetType: "pane",
      targetId: pane.id,
      metadata: { roomId: pane.roomId, sessionId: result.session.sessionId, actionType: input.type }
    });
    return result;
  });
  return accountControl;
}
