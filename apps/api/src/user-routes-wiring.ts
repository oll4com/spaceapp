import { autoPaneRoom } from "./nous/pane-placement.js";
import type { NotificationService } from "./notifications/service.js";
import { managedBox } from "./app-version.js";
import type { MailCampaignsService } from "./mail-campaigns/service.js";
import { loadClaudeNativeTurns } from "./claude-native-turns.js";
import { isClaudeDirectParityRuntime } from "./cli-parity.js";
import type { MailCopilotGoogleAccess } from "./mail-copilot/service.js";
import { chosenAgentLanguageOf, controlExecuteSchema, mailComposeInputSchema, SPACE_INSTALL_ROOT, type Pane } from "@space/contracts";
import { dirname, join } from "node:path";
import { openCodeRouteServes, routeClosedText } from "./nous/gateway-no-accounts.js";
import { runtimeOfType } from "./nous/quota-handover.js";
import { jsonFileStore } from "./nous/json-file-store.js";
import type { MailCopilotService } from "./mail-copilot/service.js";
import { PostgresSpaceStore } from "@space/db";
import { makeSpaceId, type GoogleAccount, type SpaceStore } from "@space/runtime";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import { registerNousCloudRoutes } from "./nous-cloud-routes.js";
import { registerNousCloudSocialRoutes } from "./nous-cloud-social.js";
import { registerNousCloudAdminRoutes } from "./nous-cloud-admin-routes.js";
import { registerNousCloudLiveRoutes } from "./nous-cloud-live.js";
import { registerAdminUserRoutes } from "./admin-user-routes.js";
import { registerAgentSessionHistoryRoutes, registerAgentSessionThreadRoutes } from "./agent-session-routes.js";
import { closedRuntimeGate } from "./space-agent.js";
import { registerAppSignIn } from "./app-signin.js";
import { cachedGitVersionMetadata } from "./health-routes.js";
import { cookieName, defaultSessionRevocationStore, googleRedirectUriFor, requestOrigin, signOAuthState, verifyOAuthState, verifySession } from "./auth.js";
import { registerAuthRoutes } from "./auth-routes.js";
import { googleBrowserProfilePathFor } from "./browser-sessions.js";
import { registerClientErrorRoutes } from "./client-error-routes.js";
import { registerClipboardRoutes } from "./clipboard-routes.js";
import { createCodexEnvironmentStats } from "./codex-environment-stats.js";
import type { SpaceApiConfig } from "./config.js";
import { startMakeWebhooks } from "./make-webhooks.js";
import type { createConnectorService } from "./dot-connectors.js";
import { registerAzureSponsorshipRoute } from "./gateway/azure-sponsorship-route.js";
import { registerGatewayAdminRoutes } from "./gateway/gateway-routes.js";
import { createGatewayAdminService, type GatewayAdminService } from "./gateway/gateway-service.js";
import { readGoogleBrowserCheck, summarizeGoogleBrowserStatus, type GoogleBrowserStatusSummary } from "./google-browser-session-check.js";
import type { createInstallTelemetry } from "./install-telemetry.js";
import { registerFirstAnswerWatch, registerInstallTelemetryRoutes } from "./install-telemetry-routes.js";
import { registerLinkInspectRoutes } from "./link-inspect-routes.js";
import type { NousWiring } from "./nous/wiring.js";
import { recordAudit } from "./request-audit.js";
import type { createRoomCliControl } from "./room-cli-control.js";
import type { createRoomPaneCliController } from "./room-pane-cli-controller.js";
import type { createSessionAccess } from "./session-access.js";
import { registerSharedChatRoutes } from "./shared-chat-routes.js";
import { GitControlError } from "./source-control/errors.js";
import type { createSpaceControl } from "./space-control.js";
import { registerSystemServicesRoutes } from "./system-services-routes.js";
import { registerTaskItemRoutes } from "./task-item-routes.js";
import type { TaskScheduleRunnerDeps } from "./task-schedules.js";
import { registerTraceRoutes } from "./trace-routes.js";
import { temporalWorkflowTaskFaults, type WorkflowTaskFault } from "./trace-workflow-faults.js";
import { registerUserLinkRoutes } from "./user-link-routes.js";
import { createPageTriggers, PAGE_TRIGGER_TICK_MS } from "./nous/page-triggers.js";
import { createNousWeb } from "./nous/web.js";
import { notePanePrompted } from "./room-agent-monitor.js";
import { OPEN_REPORTS } from "./nous/work-claims.js";

type Deps<F extends (app: FastifyInstance, deps: never) => unknown> = Parameters<F>[1];
type AppSignInDeps = Parameters<typeof registerAppSignIn>[1];
type SpaceControlExecute = ReturnType<typeof createSpaceControl>["execute"];
type SignInRoutesDeps = Pick<Deps<typeof registerAuthRoutes>, "auth" | "browserSessionManager" | "persistRevocation">
  & Pick<Deps<typeof registerAdminUserRoutes>, "userRoleCache">
  & {
    store: SpaceStore; config: SpaceApiConfig; nousRef: { current: NousWiring | null };
    connectorCrypto: AppSignInDeps["crypto"]; eventBus: AppSignInDeps["events"]; notificationService: AppSignInDeps["notifications"];
    sessionAccess: Pick<ReturnType<typeof createSessionAccess>, "forget">;
    defaultRouteRateLimitOptions: Deps<typeof registerAuthRoutes>["routeOptions"] & AppSignInDeps["routeOptions"];
    defaultWebsocketRateLimitOptions: Deps<typeof registerNousCloudLiveRoutes>["websocketRouteOptions"];
    /** Tests' Google access and Gmail fetch (createApp's mailCopilot* options), for the pairing e-mail. */
    mailCopilotGoogle?: MailCopilotGoogleAccess; mailCopilotGmailFetch?: typeof fetch;
    /** Tests: Forgot password's mail, instead of the owner's Mail Campaigns sender. */
    passwordResetMail?: (owner: string, to: string, subject: string, text: string) => Promise<void>;
    /** Mail Campaigns is created later, with the copilot panes; read per request. */
    mailCampaigns?: () => MailCampaignsService | undefined;
    /** A kept Vault key's value (vaultKeptKeyReader): a linked SpaceApp's Access service token (Space Link). */
    vaultKeptKey?: AppSignInDeps["linkVaultKey"];
    /** AI lending over Space Link (plan step 6): this SpaceApp's Gateway keys, created after these routes. */
    linkGateway?: Omit<NonNullable<AppSignInDeps["linkGateway"]>, "url">;
    linkVault?: AppSignInDeps["linkVault"];
  };
type UserToolRoutesDeps = Pick<Deps<typeof registerAgentSessionThreadRoutes>, "codexParity" | "unifiedCliTaskRegistry" | "cliRuntimeVisibility" | "visibleCliRuntimeIds">
  & Pick<Deps<typeof registerAgentSessionHistoryRoutes>, "agentSessionHistoryService">
  & Pick<Deps<typeof registerSharedChatRoutes>, "auth" | "cliTerminalManager">
  & Pick<Deps<typeof registerSystemServicesRoutes>, "systemServicesProvider">
  & Pick<Parameters<typeof createCodexEnvironmentStats>[1], "hostStatsProvider">
  & {
    store: SpaceStore; config: SpaceApiConfig; options: { gatewayAdminService?: GatewayAdminService; workflowTaskFaults?: (workflowIds: string[]) => Promise<WorkflowTaskFault[]> }; nousRef: { current: NousWiring | null };
    browserSessionManager?: Deps<typeof registerGatewayAdminRoutes>["browserSessionManager"];
    gatewayRepositoryFor: () => Parameters<typeof createGatewayAdminService>[0]["repository"];
    picker?: Deps<typeof registerGatewayAdminRoutes>["picker"];
    onGatewayAccountsChanged?: Deps<typeof registerGatewayAdminRoutes>["onAccountsChanged"];
    gatewayVaultKey?: Deps<typeof registerGatewayAdminRoutes>["vaultKey"];
    /** Ε10: a routine's turn that ended wakes the phone. */
    notificationService: Pick<NotificationService, "raise">;
    /** A workflow MAIL step's review request goes through Mail Copilot, which is created after these routes (undefined until then). */
    taskMail?: () => Pick<MailCopilotService, "requestReview"> | undefined;
    connectorCrypto: Deps<typeof registerTaskItemRoutes>["crypto"];
    installTelemetry: Pick<ReturnType<typeof createInstallTelemetry>, "active" | "firstAnswer">;
    readDashboardAgents: Deps<typeof registerFirstAnswerWatch>["readRoom"];
    roomPaneController: Pick<ReturnType<typeof createRoomPaneCliController>, "inspect">;
    commandRoomCli: ReturnType<typeof createRoomCliControl>["commandRoomCli"];
    spaceControl: { execute: SpaceControlExecute }; controlUser: (id: string) => Promise<Parameters<SpaceControlExecute>[0]>;
    defaultRouteRateLimitOptions: Deps<typeof registerClipboardRoutes>["routeOptions"] & Deps<typeof registerSharedChatRoutes>["routeOptions"];
    defaultWebsocketRateLimitOptions: Deps<typeof registerSharedChatRoutes>["websocketRouteOptions"];
  };

/** Sign-in support and the account routes (moved verbatim from app.ts, ARCH-001 step 75): Google accounts' browser statuses, the Dots
 * owner check, the OAuth state tools and redirect base, the auth routes with the Space apps' sign-in, and the admin user routes. Returns
 * what app.ts reads elsewhere. */
export function registerSignInRoutes(app: FastifyInstance, deps: SignInRoutesDeps) {
  const { store, config, auth, browserSessionManager, persistRevocation, userRoleCache, nousRef, connectorCrypto, eventBus, notificationService,
    sessionAccess, defaultRouteRateLimitOptions } = deps;
  async function googleAccountBrowserStatuses(accounts: GoogleAccount[]): Promise<Map<string, GoogleBrowserStatusSummary>> {
    const active = accounts.length ? await store.listActivePaneBrowserSessions() : [];
    return new Map(await Promise.all(accounts.map(async (account): Promise<[string, GoogleBrowserStatusSummary]> => {
      const path = googleBrowserProfilePathFor(config.browserSessionsProfileRoot, account.ownerUserId, account.id);
      // Only a definite ENOENT means "no profile"; other stat errors stay Unknown.
      const profileExists = await stat(path).then(() => true, (error: NodeJS.ErrnoException) => error.code !== "ENOENT");
      const check = profileExists ? await readGoogleBrowserCheck(path).catch(() => null) : null;
      const activeUrls = active.filter(candidate => candidate.profileId === `google-account:${account.id}`).map(candidate => candidate.currentUrl);
      return [account.id, summarizeGoogleBrowserStatus({ profileExists, check, activeUrls })];
    })));
  }
  const dotsAuthenticatedOwner = async (request: FastifyRequest) => {
    if (!request.user || !verifySession(request.cookies[cookieName], auth.sessionSecret)) {
      throw new GitControlError("UNAUTHENTICATED", "Sign in to use Dots.", 401);
    }
    return (await store.upsertUser(request.user)).id;
  };
  const connectorStateTools = {
    sign: (value: string) => signOAuthState(value, auth.sessionSecret),
    verify: (token: string | undefined) => verifyOAuthState(token, auth.sessionSecret),
    sessionHash: (request: FastifyRequest) => createHash("sha256").update(request.cookies[cookieName] ?? "").digest("hex"),
    redirectUri: (request: FastifyRequest, provider: "GOOGLE" | "MICROSOFT") => provider === "GOOGLE"
      ? googleRedirectUriFor(request, auth, config.port)
      : process.env.SPACE_MICROSOFT_REDIRECT_URI || `${requestOrigin(request, auth.secureCookies, config.port)}/api/connectors/microsoft/callback`,
    secureCookies: auth.secureCookies
  };
  // The connector service is created with the other Dot services; the sign-in callback reaches it through this reference.
  const connectorServiceRef: { current: ReturnType<typeof createConnectorService> | null } = { current: null };
  // Forgot password's mail (Nous 13/11): the owner's personal sender. shortcut: this install's sender id; a Settings choice if another install needs it.
  const RESET_SENDER = "msender:Yp9r40K3jQ46";
  const passwordResetMail = { get current() {
    const campaigns = deps.mailCampaigns?.();
    return deps.passwordResetMail ?? (campaigns ? (owner: string, to: string, subject: string, text: string) => campaigns.sendTransactional(owner, RESET_SENDER, { to, subject, text }) : null);
  }, async available(owner: string) {
    if (deps.passwordResetMail) return true;
    const campaigns = deps.mailCampaigns?.();
    return campaigns ? campaigns.canSendTransactional(owner, RESET_SENDER) : false;
  } };
  registerAuthRoutes(app, {
    config, auth, store, browserSessionManager, routeOptions: defaultRouteRateLimitOptions, passwordResetMail,
    googleAccountBrowserStatuses, dotsAuthenticatedOwner, connectorStateTools, connectorServiceRef, persistRevocation, appSignIn: registerAppSignIn(app, { store, crypto: connectorCrypto, version: config.version, linkVaultKey: deps.vaultKeptKey, linkVault: deps.linkVault, linkGateway: deps.linkGateway && { ...deps.linkGateway, url: config.gatewayUrl }, linkCommit: async () => (await cachedGitVersionMetadata())?.commit ?? null, versionSync: config.instance === "stable" && !config.publicDistribution, events: eventBus, notifications: notificationService, decision: async (owner, id) => (await nousRef.current?.service.decisions(owner))?.find((item) => item.id === id) ?? null, goal: async (owner, id) => (await nousRef.current?.service.goalsView(owner))?.goals.find((item) => item.id === id) ?? null, inboxAsks: async (owner, id) => (await nousRef.current?.inboxAsks(owner, id)) ?? null, sessionSecret: auth.sessionSecret, routeOptions: defaultRouteRateLimitOptions, persistRevocation, revocations: defaultSessionRevocationStore, databaseUrl: store instanceof PostgresSpaceStore ? config.databaseUrl : null, mobileRelayUrl: config.mobileRelayUrl, mobilePushUrl: config.mobilePushUrl, mobileDemo: config.mobileDemo, playIntegrityFile: config.playIntegrityServiceAccountFile,
      google: () => deps.mailCopilotGoogle ?? connectorServiceRef.current, gmailFetch: deps.mailCopilotGmailFetch })
  });

  registerNousCloudRoutes(app, { routeOptions: defaultRouteRateLimitOptions, claudeMax: config.nousCloudClaudeMax,
    google: auth.googleClientId && auth.googleClientSecret ? { clientId: auth.googleClientId, clientSecret: auth.googleClientSecret } : null, gateway: deps.linkGateway && { url: config.gatewayUrl, keyByHash: deps.linkGateway.keyByHash, service: deps.linkGateway.service } });
  registerNousCloudSocialRoutes(app, { routeOptions: defaultRouteRateLimitOptions,
    google: auth.googleClientId && auth.googleClientSecret ? { clientId: auth.googleClientId, clientSecret: auth.googleClientSecret } : null, gateway: deps.linkGateway && { url: config.gatewayUrl, keyByHash: deps.linkGateway.keyByHash } });
  if (deps.linkGateway) registerNousCloudAdminRoutes(app, { routeOptions: defaultRouteRateLimitOptions, service: deps.linkGateway.service });
  if (deps.linkGateway) registerNousCloudLiveRoutes(app, { routeOptions: defaultRouteRateLimitOptions, websocketRouteOptions: deps.defaultWebsocketRateLimitOptions,
    gateway: { url: config.gatewayUrl, keyByHash: deps.linkGateway.keyByHash, service: deps.linkGateway.service } });
  registerAdminUserRoutes(app, {
    store, userRoleCache, routeOptions: defaultRouteRateLimitOptions,
    recordAudit: (request, input) => recordAudit(store, request, input),
    multiUserEnabled: config.multiUserEnabled === true,
    revokeUserSessions: (userId) => persistRevocation(defaultSessionRevocationStore.revokeUser(userId)).finally(() => sessionAccess.forget(userId))
  });
  return { googleAccountBrowserStatuses, dotsAuthenticatedOwner, connectorStateTools, connectorServiceRef };
}

/** The user's own tool routes (moved verbatim from app.ts, ARCH-001 step 75): Space Gateway admin, clipboard, client errors and install
 * telemetry, trace, shared chat, tasks with their schedules, link inspection, user links, agent session history and threads, system
 * services. Returns the gateway admin service and the closed-pane reopener that app.ts reads elsewhere. */
export function registerUserToolRoutes(app: FastifyInstance, deps: UserToolRoutesDeps) {
  const { store, config, options, auth, nousRef, cliTerminalManager, cliRuntimeVisibility, codexParity, unifiedCliTaskRegistry, agentSessionHistoryService,
    visibleCliRuntimeIds, hostStatsProvider, systemServicesProvider, installTelemetry, readDashboardAgents, gatewayRepositoryFor, roomPaneController,
    commandRoomCli, spaceControl, controlUser, defaultRouteRateLimitOptions, defaultWebsocketRateLimitOptions, gatewayVaultKey, notificationService, connectorCrypto, taskMail } = deps;
  startMakeWebhooks(store, config.instance);
  /** Briefs a Marketing or Freelance Copilot pane (registerCopilotPaneRoutes sets it once those services exist): scheduled tasks reach them so. */
  const taskBrief: { current: TaskScheduleRunnerDeps["brief"] | null } = { current: null };
  let gatewayAdminService = options.gatewayAdminService;
  if (!gatewayAdminService) {
    gatewayAdminService = createGatewayAdminService({ repository: gatewayRepositoryFor(), gatewayUrl: config.gatewayUrl, internalToken: config.gatewayAdminToken || config.internalApiToken });
  }
  registerAzureSponsorshipRoute(app, gatewayRepositoryFor);
  registerGatewayAdminRoutes(app, {
    service: gatewayAdminService, picker: deps.picker, onAccountsChanged: deps.onGatewayAccountsChanged, routeOptions: defaultRouteRateLimitOptions, vaultKey: gatewayVaultKey,
    websocketRouteOptions: defaultWebsocketRateLimitOptions, browserSessionManager: deps.browserSessionManager, store,
    recordAudit: (request, input) => recordAudit(store, request, input)
  });

  registerClipboardRoutes(app, {
    store, routeOptions: defaultRouteRateLimitOptions, onDeleted: (owner) => nousRef.current?.service.forgetOverview(owner)
  });

  registerClientErrorRoutes(app);
  registerInstallTelemetryRoutes(app, { onActive: (fields) => installTelemetry.active.observe(fields) });
  registerFirstAnswerWatch(app, { reporter: installTelemetry.firstAnswer, rooms: async () => store.listRooms(), readRoom: readDashboardAgents });

  registerTraceRoutes(app, { store, routeOptions: defaultRouteRateLimitOptions, workflowTaskFaults: options.workflowTaskFaults ?? temporalWorkflowTaskFaults(config) });

  registerSharedChatRoutes(app, {
    auth, store, cliTerminalManager, routeOptions: defaultRouteRateLimitOptions,
    websocketRouteOptions: defaultWebsocketRateLimitOptions
  });
  const reopenClosedPane = async (pane: Pane, owner: string) => spaceControl.execute(await controlUser(owner), controlExecuteSchema.parse({ roomId: pane.roomId, requestId: makeSpaceId("task_reopen"), actions: [{ kind: "pane", operation: pane.mode === "TERMINAL" ? "reopen" : "start", target: { paneIds: [pane.id], state: "ALL" }, when: "NOW" }] }));
  // R44-3: a recurring agent task whose pane is gone gets a new Claude Code pane in its room (the pane Space Control's panes.open adds).
  const openCodeRoute = (modelId: string) => openCodeRouteServes(gatewayAdminService, modelId);
  const openTaskPane = async (asked: string, owner: string, type = "claude", modelId?: string | null) => {
    if (runtimeOfType(type) === "cli:opencode" && !(modelId && await openCodeRoute(modelId))) throw new Error(modelId ? routeClosedText(modelId) : "Space opens no OpenCode pane without a paid model");
    const roomId = await autoPaneRoom(store, owner, asked);
    if (!roomId) throw new Error("its room is Copilots only and every other room is full");
    const before = new Set((await store.listPanes(roomId, true)).map((pane) => pane.id));
    const receipt = await spaceControl.execute(await controlUser(owner), controlExecuteSchema.parse({ roomId, requestId: makeSpaceId("task_open"),
      actions: [{ kind: "resource", operation: "panes.open", input: { counts: { [type]: 1 } } }] }));
    const pane = (await store.listPanes(roomId, false)).find((entry) => !before.has(entry.id));
    if (!pane) throw new Error((receipt as { results?: Array<{ error?: string }> }).results?.find((result) => result.error)?.error ?? "Space Control opened no pane.");
    // A granted-credit route (task-grant-routes.ts) names its model; the scheduler types the run only once the pane is on it.
    if (modelId) await setTaskPaneModel(pane, owner, modelId).catch(() => undefined); // a booting CLI fails it; the scheduler sets it again
    return pane;
  };
  const setTaskPaneModel = async (pane: Pane, owner: string, modelId: string) => {
    const receipt = await spaceControl.execute(await controlUser(owner), controlExecuteSchema.parse({ roomId: pane.roomId, requestId: makeSpaceId("task_model"),
      actions: [{ kind: "configure", target: { paneIds: [pane.id], state: "OPEN" }, modelId, when: "AFTER_TURN" }] }));
    const failed = (receipt as { results?: Array<{ status?: string; error?: string; detail?: string }> }).results?.find((result) => result.status === "FAILED" || result.status === "CANCELLED");
    if (failed) throw new Error(failed.error ?? failed.detail ?? "Space Control did not set the model.");
  };
  registerTaskItemRoutes(app, { store, crypto: connectorCrypto, routeOptions: defaultRouteRateLimitOptions, recordAudit: (request, input) => recordAudit(store, request, input),
    schedules: config.instanceJobs["task-schedules"] ? { inspect: (pane) => roomPaneController.inspect(pane, { fresh: true }),
      // Operator 4/12 (Bruno/Nik: a 2-min scheduled turn left no turn end, so its pane never settled): the monitor reads the room at once, as for Space Control sends.
      answer: (pane, input, requestId) => (notePanePrompted(pane.roomId), commandRoomCli(pane, { type: "cli_command", paneId: pane.id, ...input, when: "NOW" }, requestId ?? makeSpaceId("trace"))), reopen: reopenClosedPane, openPane: openTaskPane, openCodeRouteServes: openCodeRoute, setModel: setTaskPaneModel,
      brief: async (pane, owner, text) => { if (!taskBrief.current) throw new Error("The copilots are not available here."); return taskBrief.current(pane, owner, text); }, notice: async (owner, key, line, onDone, items, alone) => { await nousRef.current?.service.notice(owner, key, line, onDone, ...(items || alone ? [{ ...(items ? { items } : {}), ...(alone ? { alone } : {}) }] : [])); }, routines: managedBox(config),
      // Plan clipboard:ProxdWUf5jYV step 3: an approval task's prepared action is a Nous decision; its approved PANE_TEXT types the go-ahead.
      reviewMarks: jsonFileStore<string>(join(dirname(config.browserEvidenceArtifactRoot ?? `${SPACE_INSTALL_ROOT}/var/artifacts`), "task-schedules"), "task-review.json"),
      ask: async (input) => { if (!nousRef.current) throw new Error("Nous is not running here."); return nousRef.current.service.ask(input); },
      decision: async (owner, id) => (await nousRef.current?.service.decisions(owner))?.find((item) => item.id === id) ?? null,
      // Plan clipboard:coWUp-NOwDb6 step 6: a workflow's NOTIFY step (Telegram too) and MAIL step (only ever a review in the owner's open Mail Copilot pane).
      notify: async (owner, input) => { await notificationService.raise({ ownerUserId: owner, roomId: null, paneId: null, source: "SYSTEM", kind: "TASK_WORKFLOW", severity: "ATTENTION",
        title: input.title, body: input.body, link: {}, dedupeKey: input.key, payload: {}, telegram: true }); },
      mailReview: async (owner, input) => {
        const mail = taskMail?.();
        if (!mail) throw new Error("Mail Copilot is not available here.");
        for (const room of (await store.listRooms(owner)).filter((item) => item.kind !== "AGENT_PROOF")) {
          const pane = (await store.listPanes(room.id)).find((item) => item.mode === "MAIL_COPILOT" && !item.isClosed);
          if (pane) return mail.requestReview(owner, pane, { draft: mailComposeInputSchema.parse(input.draft), summary: input.summary });
        }
        throw new Error("No Mail Copilot pane is open: open one (a Mail pane) to take the review.");
      },
      routineDone: async (owner, title, key) => { await notificationService.raise({ ownerUserId: owner, roomId: null, paneId: null, source: "NOUS", kind: "ROUTINE_DONE", severity: "ATTENTION",
        title: `${title}: done`, body: "Nous's answer is in the chat.", link: { surface: "nous" }, dedupeKey: key, payload: {}, telegram: null }); },
      // A Mail Copilot's task waits for its current turn (Space Control defers it), never typed into it.
      prompt: async (pane, owner, text) => {
        const receipt = await spaceControl.execute(await controlUser(owner), controlExecuteSchema.parse({ roomId: pane.roomId, requestId: makeSpaceId("task_prompt"),
          actions: [{ kind: "pane", operation: "prompt", target: { paneIds: [pane.id], state: "OPEN" }, text, when: "AFTER_TURN" }] }), true);
        const failed = (receipt as { results?: Array<{ status?: string; error?: string; detail?: string }> }).results?.find((result) => result.status === "FAILED" || result.status === "CANCELLED");
        if (failed) throw new Error(failed.error ?? failed.detail ?? "Space Control did not take the prompt.");
      },
      providerRooms: async (owner) => (await nousRef.current?.providerRooms(owner)) ?? [],
      language: async (owner) => chosenAgentLanguageOf(await store.getUserSettings(owner)),
      // Nous's lastWorkReport: the newest agent report that is not a turn end, todo or heartbeat.
      paneUnfinished: async (owner, pane) => {
        const report = (await nousRef.current?.paneReports.list(owner, pane.id) ?? []).find((entry) => entry.source === "AGENT" && !["TURN_END", "TODO", "HEARTBEAT"].includes(entry.status));
        return report && OPEN_REPORTS.has(report.status) ? `its last report is ${report.status}` : null;
      },
      contextTokens: async (pane) => {
        const session = await store.getActivePaneCliSession(pane.id);
        if (!session || !isClaudeDirectParityRuntime(session.runtimeId)) return null;
        const rootPid = (await cliTerminalManager.activeSessionPids([session]))?.get(session.sessionId) ?? null;
        return (await loadClaudeNativeTurns({ paneId: pane.id, sessionId: session.sessionId, rootPid }, { fresh: true }))?.contextTokens ?? null;
      } } : null });

  // Plan clipboard:lIJvTm_bz0ck step Ε11: on a Nous Cloud box, each watched page's price or stock change is a Nous inbox line (nous/page-triggers.ts).
  const web = createNousWeb();
  const pageTriggers = createPageTriggers({ rooms: () => store.listRooms(), notes: async (owner) => await nousRef.current?.notes(owner) ?? [],
    read: (url) => web.read({ url }), notice: (owner, key, line) => nousRef.current?.service.notice(owner, key, line, async (answer) => {
      // Operator 14/12 («ναι σε όλα», gate step 14): a change Nous told them about is an Inbox card too, as a routine's is; NOTHING_NEW stores no answer, so no card.
      if (answer) await notificationService.raise({ ownerUserId: owner, roomId: null, paneId: null, source: "NOUS", kind: "PAGE_CHANGED", severity: "ATTENTION",
        title: "A page you watch changed", body: answer, link: { surface: "nous" }, dedupeKey: `${key}:${new Date().toISOString()}`, payload: {}, telegram: null });
    }) });
  let pageTriggerTimer: ReturnType<typeof setInterval> | null = null;
  app.addHook("onReady", async () => {
    if (managedBox(config)) (pageTriggerTimer = setInterval(() => void pageTriggers().catch((error) => app.log.warn({ err: error }, "Nous page triggers failed.")), PAGE_TRIGGER_TICK_MS)).unref?.();
  });
  app.addHook("onClose", async () => { if (pageTriggerTimer) clearInterval(pageTriggerTimer); });

  registerLinkInspectRoutes(app, { routeOptions: defaultRouteRateLimitOptions });

  registerUserLinkRoutes(app, {
    store, routeOptions: defaultRouteRateLimitOptions,
    recordAudit: (request, input) => recordAudit(store, request, input)
  });

  registerAgentSessionHistoryRoutes(app, {
    store, codexParity, unifiedCliTaskRegistry, agentSessionHistoryService, visibleCliRuntimeIds,
    routeOptions: defaultRouteRateLimitOptions
  });

  registerSystemServicesRoutes(app, { systemServicesProvider, routeOptions: defaultRouteRateLimitOptions });

  const { readCodexEnvironmentSpaceStats, readCodexEnvironmentHostStats } =
    createCodexEnvironmentStats(app, { store, hostStatsProvider });
  registerAgentSessionThreadRoutes(app, {
    store, codexParity, unifiedCliTaskRegistry, cliRuntimeVisibility, visibleCliRuntimeIds,
    readCodexEnvironmentSpaceStats, readCodexEnvironmentHostStats, isChatPaneReady: closedRuntimeGate(config) === null,
    routeOptions: defaultRouteRateLimitOptions
  });
  return { gatewayAdminService, reopenClosedPane, taskBrief };
}
