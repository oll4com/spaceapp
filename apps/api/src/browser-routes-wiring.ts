import type { readCodexProviderCatalog } from "./codex-provider-model.js";
import { dirname, join } from "node:path";
import type { JobApplyEvent, Pane } from "@space/contracts";
import type { SpaceEventBus, SpaceStore } from "@space/runtime";
import type { FastifyInstance } from "fastify";
import { browserCensus, registerBrowserCensusRoutes } from "./browser-census-routes.js";
import { browserAgentOf, type BrowserControlActivity } from "./browser-control-activity.js";
import { submitCliPrompt } from "./cli-prompt-submit.js";
import { pageHasTypedText } from "./browser-page-readout.js";
import { BROWSER_START_GRACE_MS, heldPanes, idleRoomBrowser, operatorFirstBrowsers, startBrowserReaper, type NeedsYouCards, type ReleaseDeps } from "./browser-reaper.js";
import { registerCliBrowserBridgeRoutes } from "./cli-browser-bridge-routes.js";
import { browserHandoffPendingReason, createCliBrowserCdpProxy, createCliBrowserDocumentMarks } from "./cli-browser-cdp.js";
import type { SpaceApiConfig } from "./config.js";
import { claudeTextRead } from "./claude-text-read.js";
import { createTextClassifier } from "./text-classifier.js";
import { CliVpnBrokerClient, type CliVpnBroker } from "./cli-vpn.js";
import { registerInternalAgentActionRoutes } from "./internal-agent-action-routes.js";
import { createNeedsYouPageWatch } from "./needs-you-page-watch.js";
import { allNotifications } from "./nous/pane-notices.js";
import { settleBrowserHandoffNotifications } from "./notifications/browser-handoff.js";
import type { NotificationService } from "./notifications/service.js";
import { registerPaneBrowserRoutes } from "./pane-browser-routes.js";
import { registerPaneBrowserTeleportRoutes } from "./pane-browser-teleport.js";
import { registerBrowserWebAuthnBridgeRoutes } from "./browser-webauthn-bridge-routes.js";
import { registerPaneCliSessionRoutes } from "./pane-cli-session-routes.js";
import { getLatestRoomEvent, isBrowserPane } from "./pane-guards.js";
import { registerPaneBrowserFrameRoutes } from "./pane-stream-routes.js";
import { recordAudit } from "./request-audit.js";
import { auditPaneClose } from "./pane-end-log.js";
import { CHALLENGE_ATTEMPT_ACTION, CHALLENGE_FENCED, pageAddress } from "./browser-challenge-attempt.js";
import { defaultReleasesOptions } from "./instance-releases.js";
import { registerServerOpsRoutes } from "./server-ops-routes.js";
import type { registerCliRoutes } from "./cli-routes-wiring.js";
import { registerVault } from "./vault/wiring.js";

type D<F extends (app: FastifyInstance, deps: never) => unknown> = Parameters<F>[1];
type Bridge = D<typeof registerCliBrowserBridgeRoutes>; type PaneBrowser = D<typeof registerPaneBrowserRoutes>; type CliSessions = D<typeof registerPaneCliSessionRoutes>;
type Vault = D<typeof registerVault>; type Census = D<typeof registerBrowserCensusRoutes>; type AgentActions = D<typeof registerInternalAgentActionRoutes>;
type BrowserRoutesDeps = Pick<Bridge, "paneBrowserAccounts" | "publicSites" | "marketingCopilotService" | "freelanceCopilotService" | "designService" | "videoService" | "appStudioService"
    | "securityCopilotService" | "monitoringCopilotService" | "engineerCopilotService" | "mailCampaignsService">
  & Pick<PaneBrowser, "readGeminiAccountProfileDetails" | "youtubePlaybackStore" | "youtubeAccountStore" | "browserAccountStore" | "youtubeSessionStarts"
    | "youtubeAccountOperations" | "withYouTubeAccountLock" | "youtubeAccountOwner" | "selectedGoogleBrowserAccount" | "paneGoogleAccountSelection"
    | "resolvePaneBrowserAccount" | "adoptPaneSignIn" | "effectivePaneProfileId" | "browserAccountChoices" | "previousCopilotPane">
  & Pick<CliSessions, "deletingCliAccountProfileKeys" | "cliAccountProfileKey" | "codexCliModeDefaultsService" | "spaceAgentAdapter" | "cliRuntimeRegistryCache"
    | "cliTerminalManager" | "assertCliHttpMutationControl" | "resolveOpenCodeServerControl" | "resumePaneCliTask" | "spaceControl" | "assertRootAdmin"
    | "assertPaneCliRuntimeEnabled" | "cliAccountBalancer" | "cliPaneReopener" | "claudeDirectPins" | "resolveCliSessionAccountProfile" | "loadNativeCliModels">
  & {
    config: SpaceApiConfig; store: SpaceStore; eventBus: SpaceEventBus; auth: Vault["auth"];
    options: Bridge["options"] & { browserPageClassify?: Bridge["classifyPage"]; vault?: Vault["overrides"]; videoEngine?: PaneBrowser["videoEngine"]; readCodexProviderCatalog?: typeof readCodexProviderCatalog; cliVpnBroker?: Pick<CliVpnBroker, "inspectRuntimes"> } & Pick<Parameters<typeof registerCliRoutes>[1]["options"], "releasesOptions" | "serverOpsRunner">;
    browserSessionManager: Bridge["browserSessionManager"] & PaneBrowser["browserSessionManager"] & Vault["browser"] & Census["browserSessionManager"];
    cliRuntimeVisibility: Bridge["cliRuntimeVisibility"] & CliSessions["cliRuntimeVisibility"] & AgentActions["cliRuntimeVisibility"];
    browserControlActivity: NonNullable<Bridge["controlActivity"]> & PaneBrowser["controlActivity"] & Census["controlActivity"] & Pick<BrowserControlActivity, "onUse" | "agentFor">;
    nousRef: NonNullable<Bridge["nous"]> & D<typeof registerPaneBrowserTeleportRoutes>["nous"]; connectorCrypto: Vault["crypto"]; geminiAccountEmails: Census["geminiEmails"];
    jobApplyService: NonNullable<Bridge["jobApplyService"]>; mailCopilotService: NonNullable<Bridge["mailCopilotService"]>;
    notificationService: Parameters<typeof settleBrowserHandoffNotifications>[0]["notifications"] & Pick<NotificationService, "list" | "addPayload">; roomActionExecutor: AgentActions["roomActionExecutor"];
    cliUserHosting: { onUserCliHost: CliSessions["onUserCliHost"] };
    vaultKeySaved?: Vault["keySaved"];
    vaultKeysReconcile?: Vault["reconcileKeys"];
    defaultRouteRateLimitOptions: Bridge["routeOptions"] & PaneBrowser["routeOptions"] & CliSessions["routeOptions"] & Vault["routeOptions"] & Census["routeOptions"]
      & AgentActions["routeOptions"] & D<typeof registerPaneBrowserFrameRoutes>["routeOptions"] & Parameters<ReturnType<typeof createCliBrowserCdpProxy>["register"]>[1];
  };

/** The browser routes (moved verbatim from app.ts, ARCH-001 step 78): the Vault, the CLI browser bridge, the CLI CDP proxy with its Vault fence,
 * the browser census, the pane browser routes, the internal agent actions, the pane browser frames and the pane CLI session routes, in the order
 * app.ts registered them. Returns the Vault, which later routes and Nous read. */
export function registerBrowserRoutes(app: FastifyInstance, deps: BrowserRoutesDeps) {
  const { config, auth, store, eventBus, options, browserSessionManager, cliRuntimeVisibility, browserControlActivity, nousRef, defaultRouteRateLimitOptions, publicSites,
    connectorCrypto, effectivePaneProfileId, paneBrowserAccounts, marketingCopilotService, freelanceCopilotService, designService, videoService, appStudioService,
    securityCopilotService, monitoringCopilotService, engineerCopilotService, mailCampaignsService, jobApplyService, mailCopilotService, geminiAccountEmails, readGeminiAccountProfileDetails,
    youtubePlaybackStore, youtubeAccountStore, browserAccountStore, youtubeSessionStarts, youtubeAccountOperations, withYouTubeAccountLock, youtubeAccountOwner,
    selectedGoogleBrowserAccount, paneGoogleAccountSelection, resolvePaneBrowserAccount, adoptPaneSignIn, browserAccountChoices, previousCopilotPane,
    notificationService, roomActionExecutor, deletingCliAccountProfileKeys, cliAccountProfileKey, codexCliModeDefaultsService, spaceAgentAdapter,
    cliRuntimeRegistryCache, cliTerminalManager, assertCliHttpMutationControl, resolveOpenCodeServerControl, resumePaneCliTask, spaceControl, assertRootAdmin,
    assertPaneCliRuntimeEnabled, cliAccountBalancer, cliPaneReopener, claudeDirectPins, resolveCliSessionAccountProfile, cliUserHosting, loadNativeCliModels } = deps;
  const vault = registerVault(app, { config, auth, store, browser: browserSessionManager, routeOptions: defaultRouteRateLimitOptions, overrides: options.vault, paneAccount: effectivePaneProfileId, crypto: connectorCrypto, controlActivity: browserControlActivity, keySaved: deps.vaultKeySaved, reconcileKeys: deps.vaultKeysReconcile,
    // The CDP proxy is made below; it is asked only per fill, long after start.
    documentDirty: (paneId, targetId, document) => cliBrowserCdpProxy.documentDirty(paneId, targetId, document), documentDirtiedBy: (paneId, targetId, document) => cliBrowserCdpProxy.documentDirtiedBy(paneId, targetId, document),
    paneLatchedBy: (paneId) => cliBrowserCdpProxy.paneLatchedBy(paneId),
    openerDirtiedBy: (pane, targetId, closeTabs) => cliBrowserCdpProxy.openerDirtiedBy(pane, targetId, closeTabs),
    // focus-need.ts: a solver the fence refused counts as a run that could not pass, so Nous can raise the CAPTCHA card.
    solverFenced: async (request, solver, cliPaneId, browserPaneId) => {
      const session = await store.getActivePaneBrowserSession(browserPaneId);
      for (const paneId of new Set([cliPaneId, browserPaneId])) {
        await recordAudit(store, request, { action: CHALLENGE_ATTEMPT_ACTION, targetType: "pane", targetId: paneId,
          metadata: { solver, status: CHALLENGE_FENCED, pageId: session?.activePageId ?? null, url: pageAddress(session?.currentUrl) } });
      }
    } });
  // Operator 5/11 14:47 WIB: unused browsers close by themselves, and an agent browser never refuses the operator's (browser-reaper.ts).
  // The CDP proxy is made below; these read it only per sweep or request, long after start.
  const census = () => browserCensus({ store, capacity: () => browserSessionManager.status().capacity ?? null, agentOf: (paneId) => browserAgentOf(store, browserControlActivity, paneId, cliBrowserCdpProxy.connectionCount(paneId) > 0) });
  const usedAt = (paneId: string) => browserControlActivity.usedAt(paneId);
  // Hidden on public installs, like cli-update: no route, so the web hides the Operations block on 404. Here for the census (10/12 nous_msg:c28f0c5d).
  if (!config.publicDistribution) registerServerOpsRoutes(app, { store, managedHere: config.instance === "stable", routeOptions: defaultRouteRateLimitOptions,
    queueRoot: options.releasesOptions?.stableQueueRoot ?? defaultReleasesOptions.stableQueueRoot, runner: options.serverOpsRunner, browserCensus: census });
  const release: ReleaseDeps = {
    agentFor: (paneId) => browserControlActivity.agentFor(paneId, cliBrowserCdpProxy.connectionCount(paneId) > 0),
    reports: async (driver) => {
      const reports = nousRef.current?.paneReports;
      return reports ? reports.list((await store.getRoom(driver.roomId)).ownerUserId ?? "user:operator", driver.id) : null;
    },
    typedForm: async (paneId) => {
      const [pane, session] = await Promise.all([store.getPane(paneId), store.getLatestPaneBrowserSession(paneId)]);
      // Like an agent's first command (onActivity below): the read brings an idle window back and thaws its frozen pages first.
      await browserSessionManager.diagnostics?.(pane, false, 1).catch(() => undefined);
      return !session || pageHasTypedText({ config, pane, session });
    }
  };
  const needsYou: NeedsYouCards = (owner) => allNotifications(notificationService.list, owner, { status: "NEEDS_YOU" });
  registerCliBrowserBridgeRoutes(app, {
    classifyPage: options.browserPageClassify ?? createTextClassifier({ baseUrl: config.codexLbBaseUrl, keyFile: config.codexLbKeyFile, fallback: claudeTextRead(config) }),
    idleBrowser: async (roomId) => idleRoomBrowser((await census()).sessions, roomId, { store, usedAt, scheduled: await heldPanes(store, needsYou), release }),
    // The reaper is made below; a report reads it long after start.
    releaseOwnBrowsers: (paneId) => reaper.releaseFor(paneId),
    options, config, connectorCrypto, store, eventBus, browserSessionManager, cliRuntimeVisibility, controlActivity: browserControlActivity, vault, nous: nousRef, publicSites,
    dropOtherAgents: (paneId, keep) => { cliBrowserCdpProxy.closeForPane(paneId, "BROWSER_HANDOFF_PENDING", browserHandoffPendingReason, keep); },
    routeOptions: defaultRouteRateLimitOptions, paneBrowserAccounts, marketingCopilotService, freelanceCopilotService, designService, videoService, appStudioService, securityCopilotService, monitoringCopilotService, engineerCopilotService, mailCampaignsService, jobApplyService: config.optionalModules.has("job-copilot") ? jobApplyService : undefined, mailCopilotService: config.optionalModules.has("mail-copilot") ? mailCopilotService : undefined
  });

  const documentMarks = createCliBrowserDocumentMarks(process.env.SPACE_CDP_DOCUMENT_MARKS_FILE || join(dirname(config.browserSessionsProfileRoot), "cdp-document-marks", "marks.jsonl"));
  if (!documentMarks.persistent) app.log.warn("Vault document marks live in memory only: their folder is not this process's own 0700 folder.");
  // CLI agents attach element-level automation to a pane browser through this proxy; operator control drops it.
  const cliBrowserCdpProxy = createCliBrowserCdpProxy({
    store,
    config,
    isBrowserPane,
    controlActivity: browserControlActivity,
    assertRuntimeEnabled: (runtimeId) => cliRuntimeVisibility.assertEnabled(runtimeId),
    vaultProtection: vault.protection,
    vaultFlowBrowser: browserSessionManager,
    documentMarks,
    log: app.log,
    onConnected: (request, resolution) => {
      browserControlActivity.noteAgent(resolution.pane.id, resolution.claims.paneId);
      return recordAudit(store, request, {
        action: "pane.cli.browser_cdp_attach",
        targetType: "pane",
        targetId: resolution.pane.id,
        metadata: { roomId: resolution.claims.roomId, cliPaneId: resolution.claims.paneId, cliSessionId: resolution.claims.cliSessionId, sessionId: resolution.session.sessionId }
      });
    },
    // A diagnostics read is a use of the pane browser in the Browser Host: an idle window comes back on the display and its
    // frozen pages thaw; the proxy holds the agent's frames until it answers.
    onActivity: (resolution) => browserSessionManager.diagnostics?.(resolution.pane, false, 1).catch(() => undefined)
  });
  cliBrowserCdpProxy.register(app, defaultRouteRateLimitOptions); vault.protection.onProtected((paneId) => cliBrowserCdpProxy.closeForPane(paneId, "VAULT_PROTECTED", "This browser is protected for the Vault."));

  registerBrowserWebAuthnBridgeRoutes(app, { store, browserSessionManager, routeOptions: defaultRouteRateLimitOptions });
  registerBrowserCensusRoutes(app, { store, browserSessionManager, controlActivity: browserControlActivity, cdpConnectionCount: (paneId) => cliBrowserCdpProxy.connectionCount(paneId), geminiEmails: geminiAccountEmails, routeOptions: defaultRouteRateLimitOptions });
  const operatorBrowsers = operatorFirstBrowsers(browserSessionManager, { store, census, usedAt, noteUse: (paneId) => browserControlActivity.noteUse(paneId),
    warn: (error) => app.log.warn({ err: error }, "A browser could not yield to the operator.") });
  // usedAt lives in memory: after a restart the reaper counts the restart as the operator's last use, so a click just before a deploy is not lost.
  const reaperFloor = Date.now();
  // A running Job Copilot run's last event per pane: its search and mail steps between drives keep its own browser (W52 plan step 2).
  const jobWorkAt = new Map<string, number>();
  const reaper = startBrowserReaper({ store, census, usedAt: (paneId) => usedAt(paneId) ?? reaperFloor, workedAt: (paneId) => jobWorkAt.get(paneId) ?? null, needsYou, stopPane: (paneId, traceId) => browserSessionManager.stopPane(paneId, traceId),
    warn: (error, paneId) => app.log.warn({ err: error, paneId }, "Browser reaper failed."),
    // Dev runs no browser host: its panes' browsers all read as stopped, so it closes none.
    ...(config.browserSessionsEnabled ? { closePane: async (paneId: string, traceId: string) => {
      const pane = await store.updatePane(paneId, { isClosed: true, status: "CLOSED" }, traceId);
      await auditPaneClose(store, pane, "BROWSER_REAPER", traceId);
      const closed = await getLatestRoomEvent(store, pane.roomId);
      if (closed) eventBus.publish(closed);
    } } : {}),
    ...(config.browserSessionsEnabled && browserSessionManager.closePage ? { closeTab: async (pane: Pane, pageId: string, traceId: string) => {
      await browserSessionManager.closePage!(pane, pageId, traceId);
    } } : {}),
    release });
  app.addHook("onClose", async () => reaper.stop());
  // Score lever Idle open browsers 30/11: 35 of 55 reaps in 7 days were Job Copilots' own browsers left 15-40 min after a run ended; release it
  // BROWSER_START_GRACE_MS after the end (a stopped run often starts again within the minute) unless a run is going again.
  // 4/12 Marketing Copilot 13 (8 reaps), 6/12 Freelance Copilot 13 & 4 (12 reaps in 7 d): RUN_STOPPED releases their own browser the same way.
  const stopRunEnds = eventBus.subscribe((event) => {
    const job = event.type === "JOB_APPLY_UPDATED" ? (event.payload as { event?: JobApplyEvent }).event : undefined;
    if (job?.paneId) {
      if (job.type === "RUN_FINISHED" || job.type === "RUN_STOPPED" || job.type === "RUN_PAUSED") jobWorkAt.delete(job.paneId);
      else jobWorkAt.set(job.paneId, Date.parse(job.createdAt));
    }
    const copilot = (event.payload as { type?: string } | null)?.type === "RUN_STOPPED" && event.paneId
      ? (event.type === "MARKETING_COPILOT_UPDATED" ? "Marketing" as const : event.type === "FREELANCE_COPILOT_UPDATED" ? "Freelance" as const : null)
      : null;
    const ended = job?.paneId && (job.type === "RUN_FINISHED" || job.type === "RUN_STOPPED")
      ? { paneId: job.paneId, at: job.createdAt, copilot: "Job", running: async () => (await jobApplyService.runView(job.ownerUserId, job.paneId!)).status === "RUNNING" }
      : copilot ? { paneId: event.paneId!, at: event.createdAt, copilot,
        running: async () => (await (copilot === "Marketing" ? marketingCopilotService : freelanceCopilotService)?.activeRun(event.paneId!))?.status === "RUNNING" }
      : null;
    if (!ended) return;
    const { paneId } = ended;
    setTimeout(() => void (async () => {
      if (await ended.running()) return;
      await reaper.releaseOwn(paneId, Date.parse(ended.at), `its ${ended.copilot} Copilot run ended`);
    })().catch((error: unknown) => app.log.warn({ err: error, paneId }, `A ${ended.copilot} Copilot browser could not be released.`)), BROWSER_START_GRACE_MS).unref();
  });
  app.addHook("onClose", async () => stopRunEnds());
  // Browser module (SpaceApp Native Phase 6.5): its pane surfaces; the session manager stays for the Vault and agents, starting nothing until used.
  if (config.optionalModules.has("browser")) paneBrowserAccounts.current = registerPaneBrowserRoutes(app, {
    config, readGeminiAccountProfileDetails, store, browserSessionManager: operatorBrowsers, routeOptions: defaultRouteRateLimitOptions, cliBrowserCdpProxy,
    readBrowserRouteAvailability: () => (options.cliVpnBroker ?? new CliVpnBrokerClient()).inspectRuntimes([]),
    controlActivity: browserControlActivity, youtubePlaybackStore, youtubeAccountStore, browserAccountStore, youtubeSessionStarts, youtubeAccountOperations,
    withYouTubeAccountLock, youtubeAccountOwner, selectedGoogleBrowserAccount, paneGoogleAccountSelection,
    resolvePaneBrowserAccount, adoptPaneSignIn, effectivePaneProfileId, browserAccountChoices, previousCopilotPane, videoEngine: options.videoEngine,
    onJobCopilotAccountSelected: async (userId, email) => { await jobApplyService.setGoogleAccount(userId, email); },
    onControlReleased: (paneId) => void settleBrowserHandoffNotifications({ store, notifications: notificationService }, paneId)
      .catch((error: unknown) => app.log.warn({ err: error, paneId }, "Browser handoff notifications could not be settled after a release."))
  });
  // A card answered in the page itself (Teleport, the dock) wakes the agent that asked (operator 20/11 18:25 WIB, needs-you-page-watch.ts).
  if (browserSessionManager.listPages) {
    const listPages = browserSessionManager.listPages.bind(browserSessionManager);
    const pageWatch = createNeedsYouPageWatch({ store, pages: listPages, notifications: notificationService, agents: browserControlActivity,
      tell: async (cliPaneId, text) => {
        const session = await store.getActivePaneCliSession(cliPaneId);
        // 6/12 10:28Z card b48bc440 stayed open 17 min, its asker's CLI gone (13 warns): no CLI to wake is like no agent, so the card still closes.
        if (!session) return;
        await submitCliPrompt(cliTerminalManager, session.sessionId, text, `trace:needs-you-page:${cliPaneId}`, `needs-you-page:${cliPaneId}:${Date.now()}`,
          { onlyWhenReady: true, paneId: cliPaneId });
      },
      log: (error, paneId) => app.log.warn({ err: error, paneId }, "A card answered in its page could not reach its agent yet.") });
    const stopPageWatch = browserControlActivity.onUse((paneId) => pageWatch.use(paneId));
    app.addHook("onClose", async () => { stopPageWatch(); pageWatch.close(); });
  }

  registerInternalAgentActionRoutes(app, {
    config, store, browserSessionManager, cliRuntimeVisibility, roomActionExecutor, vaultProtection: vault.protection,
    routeOptions: defaultRouteRateLimitOptions
  });

  if (config.optionalModules.has("browser")) registerPaneBrowserFrameRoutes(app, {
    store, browserSessionManager: operatorBrowsers, routeOptions: defaultRouteRateLimitOptions, youtubeSessionStarts,
    youtubeAccountOperations
  });
  if (config.optionalModules.has("browser")) registerPaneBrowserTeleportRoutes(app, { config, store, browserSessionManager: operatorBrowsers, controlActivity: browserControlActivity, nous: nousRef,
    routeOptions: defaultRouteRateLimitOptions });

  registerPaneCliSessionRoutes(app, {
    config, deletingCliAccountProfileKeys, cliAccountProfileKey, store, eventBus, codexCliModeDefaultsService,
    spaceAgentAdapter, cliRuntimeRegistryCache, cliTerminalManager, assertCliHttpMutationControl,
    cliRuntimeVisibility, resolveOpenCodeServerControl, resumePaneCliTask, spaceControl, assertRootAdmin,
    assertPaneCliRuntimeEnabled, routeOptions: defaultRouteRateLimitOptions, cliAccountBalancer, cliPaneReopener, claudeDirectPins, resolveCliSessionAccountProfile,
    loadNativeCliModels, onUserCliHost: cliUserHosting.onUserCliHost, readCodexProviderCatalog: options.readCodexProviderCatalog
  });
  return { vault };
}
