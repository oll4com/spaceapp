import { claudeTextRead, rememberReads } from "./claude-text-read.js";
import { join } from "node:path";
import { classifierOf, createTextClassifier, createTextReader } from "./text-classifier.js";
import { managedBox } from "./app-version.js";
import { siteSigninFor } from "./site-signins.js";
import { answeredMail, eventSchema, paneSchema, type AuthUser, type MailCopilotRun, type Pane } from "@space/contracts";
import { InMemoryMailCopilotRepository, PostgresMailCopilotRepository, type MailCopilotRepository, type SpaceNotificationsRepository } from "@space/db";
import { makeSpaceId, type SpaceEventBus, type SpaceStore } from "@space/runtime";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { registerAppStudio, type AppStudioWiring } from "./app-studio/wiring.js";
import { registerCustomAgents } from "./custom-agents/routes.js";
import { buildAgentToolsCatalog, type AgentToolsOptions } from "./agent-tools.js";
import { cookieName, verifySession, type AuthConfig } from "./auth.js";
import type { CliTerminalManager } from "./cli-terminal.js";
import type { SpaceApiConfig } from "./config.js";
import { createHostSwap } from "./nous/server-load.js";
import { registerDesign, type DesignWiring } from "./design/wiring.js";
import { readConnectorKey, type ConnectorCrypto } from "./dot-connectors.js";
import { registerFreelanceCopilot, type FreelanceCopilotWiring } from "./freelance-copilot/wiring.js";
import { registerCodexQuotaResetWatch } from "./gateway/gateway-codex-services.js";
import { registerNousCloudRolloutWatch } from "./nous-cloud-rollout-watch.js";
import { registerGatewayDownWatch } from "./gateway/gateway-down-watch.js";
import { createImapMailboxFactory } from "./job-apply/mailbox.js";
import { completeAppointment } from "./job-apply/interview-tasks.js";
import { registerJobApply } from "./job-apply-wiring.js";
import { registerMailCampaigns } from "./mail-campaigns/wiring.js"; import { mailVmSignals } from "./mail-campaigns/vm_lab_f-signals.js"; import { existsSync } from "node:fs";
import type { MailTransportDeps } from "./mail-campaigns/transports.js";
import { createMailCopilotKickoff } from "./mail-copilot/kickoff.js";
import { mailCopilotEventNotifies, notifyMailCopilotEvent, reaskLostNeedsUser } from "./mail-copilot/notify.js";
import { registerMailCopilotRoutes } from "./mail-copilot/routes.js";
import { createMailCopilotService, type MailCopilotGoogleAccess } from "./mail-copilot/service.js";
import { createMailCopilotSync } from "./mail-copilot/sync.js";
import { NOUS_SENDER_IDENTITIES_FILE } from "./nous/mail-tools.js";
import { registerMarketingCopilot, type MarketingCopilotWiring } from "./marketing-copilot/wiring.js";
import { registerMemoryMaintenanceFailureWatch } from "./memory-maintenance-watch.js";
import { registerMonitoringCopilot, type MonitoringCopilotWiring } from "./monitoring-copilot/wiring.js";
import type { QuotaHealthDeps } from "./monitoring-copilot/quota-health.js";
import { registerEngineerCopilot } from "./engineer-copilot/wiring.js";
import { createCouncilModelCaller } from "./council/wiring.js";
import { reportsEndTakenStep, startBrowserHandoffNotifications } from "./notifications/browser-handoff.js";
import { type ClosePaneWorkRef, createOnPaneClosed } from "./pane-closed.js";
import { ownerQuietNow } from "./owner-clock.js";
import { registerNotificationRoutes } from "./notifications/routes.js";
import type { NotificationService } from "./notifications/service.js";
import { startPaneCli } from "./nous/copilot-control.js";
import { appointmentRuleLine } from "./nous/appointment-triggers.js";
import { createMailTriggers } from "./nous/mail-triggers.js";
import type { NousWiring } from "./nous/wiring.js";
import type { PaneBrowserAccountControl } from "./pane-browser-routes.js";
import { recordAudit } from "./request-audit.js";
import { wireSocialConnections } from "./social-connections.js";
import type { createRoomPaneCliController } from "./room-pane-cli-controller.js";
import { parseBody, parseQuery } from "./route-parsing.js";
import { registerMakeAppRoutes } from "./make-app-routes.js";
import { registerSecurityCopilot, type SecurityCopilotWiring } from "./security-copilot/wiring.js";
import { GitControlError } from "./source-control/errors.js";
import type { registerUserToolRoutes } from "./user-routes-wiring.js";
import type { VaultModule } from "./vault/wiring.js";
import { registerVideo, type VideoWiring } from "./video/wiring.js";
import { pinnedMemoryFor } from "./nous/operator-facts.js";
import { appointmentPrepFiles, appointmentPrepRequest } from "./appointment-prep.js";
import { registerAppointments } from "./appointments.js";
import { registerAlarms } from "./alarms.js";
import { submitCliPrompt } from "./cli-prompt-submit.js";
import type { BrowserControlActivity } from "./browser-control-activity.js";
import { registerSignatures } from "./signatures.js";
import { trackingRelay, trackingRelays, type MailTracker } from "./mail-campaigns/open-tracking.js";

type CopilotPaneRoutesDeps = {
  store: SpaceStore; config: SpaceApiConfig; auth: Pick<AuthConfig, "sessionSecret" | "operatorEmail">; eventBus: SpaceEventBus;
  options: Parameters<typeof registerJobApply>[1]["options"] & {
    /** A test app's canonical memory: no Space Memory file to read. */
    canonicalMemory?: unknown;
    mailCopilotGoogle?: MailCopilotGoogleAccess; mailCopilotGmailFetch?: typeof fetch; mailCopilotRepository?: MailCopilotRepository; mailCopilotClassify?: import("./text-classifier.js").TextClassify;
    mailCopilotKickoff?: (pane: Pane, run: MailCopilotRun) => Promise<void>; mailCopilotSync?: boolean;
    copilotWordingRead?: MarketingCopilotWiring["read"]; marketingCopilotRepository?: MarketingCopilotWiring["repository"]; marketingCopilotKickoff?: MarketingCopilotWiring["kickoff"]; marketingCopilotScheduler?: boolean;
    marketingCopilotMetrics?: boolean; freelanceCopilotRepository?: FreelanceCopilotWiring["repository"]; freelanceCopilotKickoff?: FreelanceCopilotWiring["kickoff"];
    freelanceCopilotScheduler?: boolean; freelanceCopilotMailboxes?: FreelanceCopilotWiring["mailboxes"];
    agentToolsOptions?: AgentToolsOptions;
    designRepository?: DesignWiring["repository"]; designGenerate?: DesignWiring["generate"]; designRender?: DesignWiring["render"]; designKickoff?: DesignWiring["kickoff"];
    appStudioRepository?: AppStudioWiring["repository"]; appStudioKickoff?: AppStudioWiring["kickoff"]; securityCopilotRepository?: SecurityCopilotWiring["repository"];
    securityCopilotFeeds?: SecurityCopilotWiring["feeds"]; securityCopilotKickoff?: SecurityCopilotWiring["kickoff"]; securityCopilotWatch?: boolean;
    monitoringCopilotRepository?: MonitoringCopilotWiring["repository"]; monitoringCopilotCollector?: MonitoringCopilotWiring["collector"];
    monitoringCopilotKickoff?: MonitoringCopilotWiring["kickoff"]; monitoringCopilotWatch?: boolean; mailCampaignsRepository?: import("@space/db").MailCampaignsRepository; mailOpenLookup?: typeof import("./mail-campaigns/open-tracking.js").lookupIp; mailHitClassify?: import("./text-classifier.js").TextClassify;
    mailCampaignsSmtp?: MailTransportDeps["smtp"]; mailCampaignsSender?: boolean; videoRepository?: VideoWiring["repository"]; videoEngine?: VideoWiring["engine"];
    videoKickoff?: VideoWiring["kickoff"];
  };
  defaultRouteRateLimitOptions: Parameters<typeof registerJobApply>[1]["defaultRouteRateLimitOptions"] & Parameters<typeof registerMailCopilotRoutes>[2]["routeOptions"];
  connectorCrypto: ConnectorCrypto; connectorServiceRef: Parameters<typeof registerJobApply>[1]["connectorServiceRef"];
  notificationsRepository: Pick<SpaceNotificationsRepository, "dispose">; notificationService: NotificationService;
  notificationPrune: ReturnType<typeof setInterval>; stopMorningBatches: () => void; stopNotificationProducers: () => void;
  roomOwner: (roomId: string) => Promise<string | null>; telegramIntegrationManager: Parameters<typeof registerJobApply>[1]["telegramIntegrationManager"];
  roomPaneController: Pick<ReturnType<typeof createRoomPaneCliController>, "inspect" | "start">; cliTerminalManager: CliTerminalManager;
  assertRoomAccess: (roomId: string, user: AuthUser | null | undefined) => Promise<unknown>; nousRef: { current: NousWiring | null };
  railCli: Omit<Parameters<typeof startPaneCli>[0], "invoke" | "store">; controlInvoke: (owner: string, method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: unknown) => Promise<unknown>;
  toolbarUsageProvider: Parameters<typeof registerCodexQuotaResetWatch>[1]["usage"]; claudeUsageProvider: Parameters<typeof createCouncilModelCaller>[0]["claudeUsageProvider"] & QuotaHealthDeps["claude"]; gatewayAccounts: Parameters<typeof createCouncilModelCaller>[0]["gatewayAccounts"]; apiProviderAccountsProvider: QuotaHealthDeps["api"]; antigravityUsageProvider: QuotaHealthDeps["antigravity"]; cliRuntimeVisibility: { isEnabled: QuotaHealthDeps["enabled"] }; reopenClosedPane: ReturnType<typeof registerUserToolRoutes>["reopenClosedPane"]; closePaneWork?: ClosePaneWorkRef; taskBrief: ReturnType<typeof registerUserToolRoutes>["taskBrief"];
  // Registered after these routes; Mail Campaigns reads its repository per kept-key send, long after start.
  vault: Pick<VaultModule, "repository">;
  browserControlActivity: Pick<BrowserControlActivity, "agentFor">;
};

/** The notification and copilot pane routes (moved verbatim from app.ts, ARCH-001 step 77): the notification store's close and the browser
 * handoff notices, the Job Copilot, the Mail Copilot with its sync, the notification routes and the quota, gateway and memory watches, then
 * the copilot-style panes (Marketing, Freelance, Design, App Studio, Security, Monitoring, Mail Campaigns, Video), in the order app.ts
 * registered them. Returns the services and the pane browser account reference app.ts reads afterwards. */
export function registerCopilotPaneRoutes(app: FastifyInstance, deps: CopilotPaneRoutesDeps) {
  const { store, config, auth, eventBus, options, defaultRouteRateLimitOptions, connectorCrypto, connectorServiceRef, notificationsRepository, notificationService,
    notificationPrune, stopMorningBatches, stopNotificationProducers, roomOwner, telegramIntegrationManager, roomPaneController, cliTerminalManager, assertRoomAccess,
    nousRef, closePaneWork, railCli, controlInvoke, toolbarUsageProvider, claudeUsageProvider, gatewayAccounts, apiProviderAccountsProvider, antigravityUsageProvider, cliRuntimeVisibility, reopenClosedPane, taskBrief, vault, browserControlActivity } = deps;
  app.addHook("onClose", () => notificationsRepository.dispose());
  app.addHook("onClose", () => { clearInterval(notificationPrune); stopMorningBatches(); stopNotificationProducers(); });
  app.addHook("onClose", startBrowserHandoffNotifications({ store, notifications: notificationService, eventBus, roomOwner, log: app.log, closePaneWork,
    onPaneClosed: createOnPaneClosed({ store, notes: (owner) => nousRef.current?.notes(owner) ?? null, log: app.log, notice: (owner, key, line) => nousRef.current?.service.notice(owner, key, line),
      // Called on a pane close, after setup: mailCopilotService is created below.
      reviews: async (owner, paneId) => (await mailCopilotService.pendingItems(owner, null)).filter((item) => item.kind === "REVIEW" && item.payload.askerPaneId === paneId).map((item) => item.id) }),
    reportedDone: async (owner, paneId, since, returnedAt) => reportsEndTakenStep((await nousRef.current?.paneReports.list(owner, paneId)) ?? [], since, returnedAt), wake: {
    lastDriver: (browserPaneId) => browserControlActivity.agentFor(browserPaneId),
    quiet: async (owner) => (await ownerQuietNow(await store.getUserSettings(owner), owner)).quiet,
    tell: async (cliSessionId, text) => {
      const paneId = (await store.getPaneCliSession(cliSessionId))?.paneId;
      const session = paneId ? await store.getActivePaneCliSession(paneId) : null;
      // Only into a free prompt; a working CLI is told at a later pass. No CLI left: nobody to tell.
      if (session) await submitCliPrompt(cliTerminalManager, session.sessionId, text, `trace:browser-handoff:${session.paneId}`, `browser-handoff:${session.paneId}:${Date.now()}`, { onlyWhenReady: true, paneId: session.paneId });
    } } }));
  // Alarms the Nous app rings on the phone (operator 29/11, plan clipboard:oqnxOPjB5ppG); like the reminders, a dev copy of the database never rings.
  registerAlarms(app, { store, databaseUrl: config.databaseUrl, notifications: notificationService, routeOptions: defaultRouteRateLimitOptions,
    ring: config.instanceJobs["appointment-reminders"], log: app.log });
  // The operator's appointments and their reminders (operator 2/11 15:22 WIB); the store finds them for Nous, the CLI bridge and the Job Copilot.
  registerAppointments(app, { store, databaseUrl: config.databaseUrl, notifications: notificationService, routeOptions: defaultRouteRateLimitOptions,
    reminders: config.instanceJobs["appointment-reminders"], log: app.log,
    prep: appointmentPrepFiles({ store, artifactRoot: config.browserEvidenceArtifactRoot, publish: (event) => eventBus.publish(event as Parameters<typeof eventBus.publish>[0]) }),
    // Plan clipboard:wRch_ZXi5o9t Ε1: on a Nous Cloud box each reminder also meets the person's appointment rules; what Nous prepared wakes the phone.
    ...(managedBox(config) ? { onReminder: async (owner, item, later) => {
      const due = appointmentRuleLine(item, later, await nousRef.current?.notes(owner) ?? [], Date.now());
      if (due) await nousRef.current?.service.notice(owner, due.key, due.line, async (answer) => {
        if (answer) await notificationService.raise({ ownerUserId: owner, roomId: null, paneId: null, source: "NOUS", kind: "APPOINTMENT_RULE", severity: "ATTENTION",
          title: item.title, body: answer, link: { surface: "nous" }, dedupeKey: due.key, payload: {}, telegram: null });
      });
    } } : {}),
    writePrep: async (owner, item) => { await nousRef.current?.service.notice(owner, `appointment-prep:${item.id}`, appointmentPrepRequest(item)); },
    annotate: async (owner, text, hint) => await nousRef.current?.fileMentions.annotate(owner, text, hint) ?? text, onDone: async (owner, item) => {
      // The Job Copilot is registered below; DONE only comes once the app serves requests.
      const done = await completeAppointment({ store, notifications: notificationService,
        jobApply: { listEvents: (who, filter) => jobApplyRepository.listEvents(who, filter), logEvent: (who, input) => jobApplyService.logEvent(who, input) } }, owner, item);
      const what = [done.applicationId ? `application ${done.applicationId} has a NOTE` : "", done.taskId ? `task ${done.taskId} is done` : "", done.closed ? `${done.closed} card${done.closed === 1 ? "" : "s"} closed` : ""].filter(Boolean);
      await nousRef.current?.service.notice(owner, `appointment-done:${item.id}`, `Appointment completed: ${item.title}${what.length ? ` (${what.join("; ")})` : ""}. Update the goal notes and plans it touches.`);
    } });
  // Signature from the phone (plan clipboard:2qSLIT_csvPm): the owner's signature, agents' signature requests, signed copies in Agent Files.
  registerSignatures(app, { store, databaseUrl: config.databaseUrl, artifactRoot: config.browserEvidenceArtifactRoot, notifications: notificationService,
    routeOptions: defaultRouteRateLimitOptions, log: app.log, publish: (event) => eventBus.publish(event as Parameters<typeof eventBus.publish>[0]),
    notice: (owner, key, line) => nousRef.current?.service.notice(owner, key, line),
    tellPane: async (pane, text) => {
      const session = await store.getActivePaneCliSession(pane.id);
      if (!session) throw new Error("The pane has no CLI session.");
      // Only into a free prompt: a working CLI gets nothing typed (Nous's inbox has the line).
      await submitCliPrompt(cliTerminalManager, session.sessionId, text, `trace:signature:${pane.id}`, `signature:${pane.id}:${Date.now()}`, { onlyWhenReady: true, paneId: pane.id });
    } });
  // Job Copilot pane: per-owner candidate profile, sealed mailbox credential, tracker, memory, fields, events and runs.
  // Plan clipboard:7L5KyWp3kQsP step 3: Job and Freelance questions meet the operator's pinned Space Memory first (a test app's canonical memory has no file).
  const operatorMemory = options.canonicalMemory ? undefined : (question: string) => pinnedMemoryFor(config.spaceMemoryMonthlyPath, question);
  // One reader for the copilots' wording and rule memories: its answers are kept, so a rule is read once, also after a restart.
  const copilotRead = options.copilotWordingRead ?? rememberReads(createTextReader({ baseUrl: config.codexLbBaseUrl, keyFile: config.codexLbKeyFile, fallback: claudeTextRead(config) }),
    join(config.browserEvidenceArtifactRoot, "copilot-reads.jsonl"));
  const mailCardRead = options.mailCopilotClassify ?? classifierOf(copilotRead);
  const { jobApplyRepository, jobApplyService, onNewMail } = registerJobApply(app, { store, config, options, auth, eventBus, defaultRouteRateLimitOptions, connectorCrypto, connectorServiceRef,
    notificationService, roomOwner, telegramIntegrationManager, roomPaneController, cliTerminalManager, assertRoomAccess, operatorMemory, ruleRead: copilotRead });
  // Mail Copilot pane: settings and the operator's view live on the pane; the mailbox is the owner's Google accounts;
  // memory, activity (the agent's work queue) and runs are per owner. Events reach the room stream and, when the
  // copilot needs the operator, the notification system.
  const mailCopilotRepository = options.mailCopilotRepository ?? (config.databaseUrl ? PostgresMailCopilotRepository.fromConnectionString(config.databaseUrl) : new InMemoryMailCopilotRepository());
  app.addHook("onClose", () => mailCopilotRepository.dispose());
  const mailCopilotPaneRooms = new Map<string, string>();
  const mailCopilotKickoff = createMailCopilotKickoff({ store, terminal: cliTerminalManager, send: options.mailCopilotKickoff, inspect: (pane) => roomPaneController.inspect(pane, { fresh: true }), hostRunning: railCli.hostRunning,
    start: async (pane) => startPaneCli({ invoke: controlInvoke, store, ...railCli }, (await roomOwner(pane.roomId)) ?? "", pane),
    // The same restart as the pane's own CLI switch (web restartPaneCli), on the account its session runs.
    restart: async (pane) => { const account = (await store.getActivePaneCliSession(pane.id))?.accountProfileId;
      return controlInvoke((await roomOwner(pane.roomId)) ?? "", "POST", `/api/panes/${encodeURIComponent(pane.id)}/cli/session`, { runtimeId: pane.terminalRuntimeId, forceRestart: true, includeTranscript: false, ...(account ? { accountProfileId: account } : {}) }); } });
  // nous_msg:8f84e7e6: a copilot review naming the operator's order to Nous is checked against these.
  const operatorMessages = async (owner: string) => (await nousRef.current?.service.operatorMessageRefs(owner)) ?? [];
  // Open tracking: Mail Campaigns (registered below) owns the repository; a tracked Mail Copilot mail reaches it through this ref.
  const mailTracker: { current?: MailTracker; relay: string | null; relays: Record<string, string> } = { relay: trackingRelay(config), relays: trackingRelays(config) };
  const mailCopilotService = createMailCopilotService({ crypto: connectorCrypto,
    track: (owner, input) => mailTracker.current?.(owner, input) ?? null,
    campaignSenders: async (owner) => (await mailCampaignsService?.senders(owner) ?? []).map((sender) => sender.address),
    kickoff: mailCopilotKickoff, operatorMessages, read: copilotRead, classify: options.mailCopilotClassify ?? createTextClassifier({ baseUrl: config.codexLbBaseUrl, keyFile: config.codexLbKeyFile, fallback: claudeTextRead(config) }), siteSignin: (owner, domain) => siteSigninFor(store, owner, `https://${domain}/`), programs: async (owner) => (await nousRef.current?.programs.list(owner)) ?? [], notice: (owner, key, line, urgent) => nousRef.current?.service.notice(owner, key, line, undefined, urgent ? { soonMs: 5_000 } : {}),
    // The catalog records the real mailboxes' history; an injected (test) Gmail is another mailbox.
    senderHistory: options.mailCopilotGmailFetch ? undefined : async () => JSON.parse(await readFile(NOUS_SENDER_IDENTITIES_FILE, "utf8")),
    google: () => options.mailCopilotGoogle ?? connectorServiceRef.current,
    gmailFetch: options.mailCopilotGmailFetch,
    repository: mailCopilotRepository, resolveNotice: (owner, key, reason) => notificationService.resolve(owner, key, reason),
    reaskNeedsUser: async (owner, pane, kept) => pane.roomId ? reaskLostNeedsUser(kept, { roomId: pane.roomId, pane, owner, notifications: notificationService, classify: mailCardRead }) : 0,
    onEvent: (event) => {
      if (event.type === "MAIL_RECEIVED") onNewMail(event.ownerUserId);
      void (async () => {
        if (!event.paneId) return;
        let roomId = mailCopilotPaneRooms.get(event.paneId) ?? null;
        let pane: Pane | null = null;
        if (!roomId) {
          pane = await Promise.resolve(store.getPane(event.paneId)).catch(() => null);
          roomId = pane?.roomId ?? null;
          if (roomId) mailCopilotPaneRooms.set(event.paneId, roomId);
        }
        if (!roomId) return;
        eventBus.publish(eventSchema.parse({
          id: makeSpaceId("event"), roomId, paneId: event.paneId, turnId: null, workflowId: null, traceId: `mail-copilot:${event.id}`,
          type: "MAIL_COPILOT_UPDATED", message: event.message, payload: { eventId: event.id, type: event.type, threadId: event.threadId, accountEmail: event.accountEmail }, createdAt: event.createdAt
        }));
        if (!mailCopilotEventNotifies(event)) return;
        pane ??= await Promise.resolve(store.getPane(event.paneId)).catch(() => null);
        const owner = pane?.mode === "MAIL_COPILOT" ? await roomOwner(roomId) : null;
        if (pane && owner) await notifyMailCopilotEvent(event, { roomId, pane, owner, notifications: notificationService, classify: mailCardRead });
      })().catch((error: unknown) => app.log.warn({ err: error }, "Mail Copilot event listener failed"));
    }
  });
  // Needs you's Mail block as the web shows it (NeedsYouCard's useAbout): a review's reply, else the thread's newest message that is not our own.
  notificationService.setMail(async (owner, { reviewId, account, threadId }) => {
    const draft = reviewId ? (await mailCopilotService.listEvents(owner, { types: ["REVIEW_REQUESTED"] })).find((event) => event.payload.reviewId === reviewId)?.payload.draft as { subject?: unknown; text?: unknown } | undefined : undefined;
    if (typeof draft?.subject === "string" && typeof draft.text === "string") return { subject: draft.subject, text: draft.text, at: null };
    const thread = account && threadId ? await mailCopilotService.thread(owner, null, account, threadId) : null;
    const last = thread && (answeredMail(thread) ?? thread.messages.at(-1));
    return last ? { subject: last.subject || thread.subject, text: last.text, at: last.receivedAt ?? null, from: last.from.name || last.from.address } : null;
  });
  registerNotificationRoutes(app, notificationService, {
    routeOptions: defaultRouteRateLimitOptions,
    authenticatedOwner: async (request) => {
      // A personal API token reaches only the routes its scope names (the Chrome extension's read-only Needs you).
      if (!request.user || (!verifySession(request.cookies[cookieName], auth.sessionSecret) && !request.sessionPrincipal?.startsWith("api-token:"))) {
        throw new GitControlError("UNAUTHENTICATED", "Sign in to read notifications.", 401);
      }
      return (await store.upsertUser(request.user)).id;
    },
    parseBody,
    parseQuery
  });
  // New mail: Gmail history polling for every open Mail Copilot pane (stable only, like Job Copilot's mail triage).
  const mailCopilotSync = createMailCopilotSync({ service: mailCopilotService, store, log: app.log });
  const mailSyncs = config.instanceJobs["mail-copilot-sync"] && options.mailCopilotSync !== false && config.optionalModules.has("mail-copilot");
  app.addHook("onReady", async () => {
    if (mailSyncs) mailCopilotSync.start();
  });
  app.addHook("onClose", async () => mailCopilotSync.stop());
  // Plan clipboard:lIJvTm_bz0ck step Ε11: on a Nous Cloud box, new inbox mail meets the person's mail rules (nous/mail-triggers.ts).
  const mailTriggers = createMailTriggers({ rooms: () => store.listRooms(), notes: async (owner) => await nousRef.current?.notes(owner) ?? [],
    threads: (owner, query) => mailCopilotService.threads(owner, null, query), notice: (owner, key, line) => nousRef.current?.service.notice(owner, key, line) });
  let mailTriggerTimer: ReturnType<typeof setInterval> | null = null;
  app.addHook("onReady", async () => {
    if (managedBox(config)) (mailTriggerTimer = setInterval(() => void mailTriggers().catch((error) => app.log.warn({ err: error }, "Nous mail triggers failed.")), 2 * 60_000)).unref?.();
  });
  app.addHook("onClose", async () => { if (mailTriggerTimer) clearInterval(mailTriggerTimer); });
  registerCodexQuotaResetWatch(app, { enabled: config.instanceJobs["codex-quota-reset-notify"], usage: toolbarUsageProvider, store, notifications: notificationService });
  registerGatewayDownWatch(app, { enabled: config.instanceJobs["gateway-down-notify"], publicDistribution: config.publicDistribution, gatewayUrl: config.gatewayUrl, store, notifications: notificationService });
  registerNousCloudRolloutWatch(app, { enabled: config.instanceJobs["nous-cloud-rollout-notify"] && !config.publicDistribution, store, notifications: notificationService });
  registerMemoryMaintenanceFailureWatch(app, { enabled: config.instanceJobs["memory-maintenance-notify"] && config.memoryGraphEnabled && config.memoryMaintenanceEnabled,
    address: config.temporalAddress, namespace: config.temporalNamespace, store, notifications: notificationService });
  // Plan pmNfryW0N_6D: a Nous Cloud box (no optional modules) serves the mailbox routes its Nous app reads and writes.
  if (config.optionalModules.has("mail-copilot") || managedBox(config)) registerMailCopilotRoutes(app, mailCopilotService, {
    store,
    routeOptions: defaultRouteRateLimitOptions,
    kickoff: mailCopilotKickoff.send,
    // The sync skips Agent Proof rooms (mail-copilot/sync.ts).
    dailySorts: async (pane) => mailSyncs && (await store.getRoom(pane.roomId)).kind !== "AGENT_PROOF",
    authenticatedOwner: async (request) => {
      if (!request.user || !verifySession(request.cookies[cookieName], auth.sessionSecret)) {
        throw new GitControlError("UNAUTHENTICATED", "Sign in to use Mail Copilot.", 401);
      }
      return (await store.upsertUser(request.user)).id;
    },
    assertPaneAccess: async (request, pane) => { await assertRoomAccess(pane.roomId, request.user); },
    parseBody,
    parseQuery,
    audit: (request, action, targetId, metadata) => recordAudit(store, request, { action, targetType: "mail_copilot", targetId, metadata })
  });
  const paneBrowserAccounts: { current: PaneBrowserAccountControl | null } = { current: null };
  // The copilot-style panes (Marketing, Freelance, Design, App Studio, Video, Security Copilot) share one route auth: the room's access, the audit row's target type, the signed-in owner.
  const paneModuleAuth = (targetType: string, product: string) => ({ assertPaneAccess: async (request: FastifyRequest, pane: Pane) => { await assertRoomAccess(pane.roomId, request.user); },
    audit: (request: FastifyRequest, action: string, targetId: string | null, metadata?: Record<string, unknown>) => recordAudit(store, request, { action, targetType, targetId, metadata }),
    authenticatedOwner: async (request: FastifyRequest) => { if (!request.user || !verifySession(request.cookies[cookieName], auth.sessionSecret)) throw new GitControlError("UNAUTHENTICATED", `Sign in to use ${product}.`, 401); return (await store.upsertUser(request.user)).id; } });
  // Nous Cloud Connections (plan clipboard:pYBMqb_11b-v): the phone's social sign-ins; Marketing Copilot posts and Nous reads through them.
  const socialConnections = wireSocialConnections(app, { databaseUrl: config.databaseUrl ?? null, gatewayUrl: config.nousCloudGatewayUrl, gatewayKeyFile: config.nousCloudGatewayKeyFile, crypto: connectorCrypto,
    routeOptions: defaultRouteRateLimitOptions, authenticatedOwner: paneModuleAuth("social_connection", "Connections").authenticatedOwner,
    audit: async (request, action, metadata) => { if (request) await recordAudit(store, request, { action, targetType: "social_connection", targetId: String(metadata.connectionId ?? ""), metadata }); } });
  const marketingCopilotService = !config.optionalModules.has("marketing-copilot") ? undefined : registerMarketingCopilot(app, { store, read: copilotRead, social: socialConnections, operatorMessages, eventBus, inspect: (pane) => roomPaneController.inspect(pane, { fresh: true }), paneBrowserAccounts, artifactRoot: config.browserEvidenceArtifactRoot, terminal: cliTerminalManager, databaseUrl: config.databaseUrl, repository: options.marketingCopilotRepository, kickoff: options.marketingCopilotKickoff, routeOptions: defaultRouteRateLimitOptions, parseBody, parseQuery, log: app.log, notifications: notificationService, roomOwner, scheduler: config.instanceJobs["marketing-copilot-scheduler"] && options.marketingCopilotScheduler !== false, metrics: config.instanceJobs["marketing-copilot-metrics"] && options.marketingCopilotMetrics !== false, notice: (owner, key, line, items) => nousRef.current?.service.notice(owner, key, line, undefined, items ? { items } : {}), reopen: reopenClosedPane, ...paneModuleAuth("marketing_copilot", "Marketing Copilot") });
  const freelanceCopilotService = !config.optionalModules.has("freelance-copilot") ? undefined : registerFreelanceCopilot(app, { store, read: copilotRead, operatorMessages, eventBus, inspect: (pane) => roomPaneController.inspect(pane, { fresh: true }), terminal: cliTerminalManager, databaseUrl: config.databaseUrl, repository: options.freelanceCopilotRepository, kickoff: options.freelanceCopilotKickoff, crypto: connectorCrypto, mailboxes: options.freelanceCopilotMailboxes ?? createImapMailboxFactory(), routeOptions: defaultRouteRateLimitOptions, parseBody, parseQuery, log: app.log, notifications: notificationService, roomOwner, scheduler: config.instanceJobs["freelance-copilot-scheduler"] && options.freelanceCopilotScheduler !== false, reopen: reopenClosedPane, notice: (owner, key, line) => nousRef.current?.service.notice(owner, key, line), ...paneModuleAuth("freelance_copilot", "Freelance Copilot"),
    operatorMemory });

  const designService = !config.optionalModules.has("design") ? undefined : registerDesign(app, { store, eventBus, terminal: cliTerminalManager, databaseUrl: config.databaseUrl, repository: options.designRepository,
    generate: options.designGenerate, render: options.designRender, kickoff: options.designKickoff, notifications: notificationService, roomOwner, artifactRoot: config.browserEvidenceArtifactRoot,
    brandRoot: fileURLToPath(new URL("../../web/public/brand", import.meta.url)), gatewayUrl: config.gatewayUrl, gatewayKeyFile: config.designGatewayKeyFile,
    routeOptions: defaultRouteRateLimitOptions, parseBody, parseQuery, log: app.log,
    marketingPostExists: marketingCopilotService ? async (owner, postId) => Boolean(await marketingCopilotService.getPost(owner, postId).catch(() => null)) : undefined,
    attachToMarketingPost: marketingCopilotService ? async (owner, postId, assets) => { await marketingCopilotService.attachAssets(owner, postId, assets); } : undefined,
    invoke: controlInvoke, inspect: (pane) => roomPaneController.inspect(pane, { fresh: true }), start: (pane) => roomPaneController.start(pane, makeSpaceId("trace")), ...paneModuleAuth("design", "the Design pane") });
  // Agents made from one prompt (plan clipboard:ProxdWUf5jYV step 5); the allowlist is what Agent Tools knows of.
  registerCustomAgents(app, { databaseUrl: config.databaseUrl, 
    gateway: { baseUrl: config.codexLbBaseUrl, keyFile: config.codexLbKeyFile }, routeOptions: defaultRouteRateLimitOptions, parseBody, parseQuery,
    catalog: async () => { const catalog = await buildAgentToolsCatalog(store, options.agentToolsOptions);
      return { runtimes: catalog.writableRuntimeIds, skills: catalog.entries.filter((e) => e.kind === "SKILL").map((e) => e.name), tools: catalog.entries.filter((e) => e.kind === "MCP").map((e) => e.name) }; },
    ...paneModuleAuth("custom_agent", "custom agents") });
  const appStudioService = !config.optionalModules.has("app-studio") ? undefined : registerAppStudio(app, { store, eventBus, terminal: cliTerminalManager, databaseUrl: config.databaseUrl, repository: options.appStudioRepository, kickoff: options.appStudioKickoff, notifications: notificationService, artifactRoot: config.browserEvidenceArtifactRoot, routeOptions: defaultRouteRateLimitOptions, parseBody, parseQuery, log: app.log, inspect: (pane) => roomPaneController.inspect(pane, { fresh: true }), notice: (owner, key, line) => nousRef.current?.service.notice(owner, key, line), ...paneModuleAuth("app_studio", "App Studio") });
  const securityCopilotService = !config.optionalModules.has("security-copilot") ? undefined : registerSecurityCopilot(app, { store, eventBus, terminal: cliTerminalManager, databaseUrl: config.databaseUrl, repository: options.securityCopilotRepository, feeds: options.securityCopilotFeeds, classify: createTextClassifier({ baseUrl: config.codexLbBaseUrl, keyFile: config.codexLbKeyFile, fallback: claudeTextRead(config) }), kickoff: options.securityCopilotKickoff, notifications: notificationService, watch: config.instanceJobs["security-copilot-watch"] && options.securityCopilotWatch !== false, routeOptions: defaultRouteRateLimitOptions, parseBody, parseQuery, log: app.log, inspect: (pane) => roomPaneController.inspect(pane, { fresh: true }), ...paneModuleAuth("security_copilot", "the Security Copilot") }); const monitoringCopilotService = !config.optionalModules.has("monitoring-copilot") ? undefined : registerMonitoringCopilot(app, { store, eventBus, terminal: cliTerminalManager, databaseUrl: config.databaseUrl, repository: options.monitoringCopilotRepository, collector: options.monitoringCopilotCollector, collectorConfig: config.monitoringCollector, memoryHealth: config.instanceJobs["monitoring-copilot-watch"] && options.monitoringCopilotWatch !== false ? { indexPath: config.spaceMemoryIndexPath, writePath: config.spaceMemoryMonthlyPath, graphRoot: config.memoryGraphRoot } : undefined, quotaHealth: config.instanceJobs["monitoring-copilot-watch"] && options.monitoringCopilotWatch !== false ? { api: apiProviderAccountsProvider, codex: toolbarUsageProvider, claude: claudeUsageProvider, antigravity: antigravityUsageProvider, gatewayAccounts, enabled: (runtimeId) => cliRuntimeVisibility.isEnabled(runtimeId) } : undefined, artifactRoot: config.browserEvidenceArtifactRoot, kickoff: options.monitoringCopilotKickoff, notifications: notificationService, watch: config.instanceJobs["monitoring-copilot-watch"] && options.monitoringCopilotWatch !== false, routeOptions: defaultRouteRateLimitOptions, parseBody, parseQuery, log: app.log, inspect: (pane) => roomPaneController.inspect(pane, { fresh: true }), reopen: reopenClosedPane, notice: (owner, key, line) => nousRef.current?.service.notice(owner, key, line), ...paneModuleAuth("monitoring_copilot", "the Monitoring Copilot") }); const engineerCopilotService = !config.optionalModules.has("engineer-copilot") ? undefined : registerEngineerCopilot(app, { store, notifications: notificationService, databaseUrl: config.databaseUrl, callModel: config.instance === "stable" ? createCouncilModelCaller({ config, claudeUsageProvider, gatewayAccounts }) : undefined, routeOptions: defaultRouteRateLimitOptions, parseBody, parseQuery, ...paneModuleAuth("engineer_copilot", "the Engineer Copilot"),
    pool: !config.instanceJobs["engineer-copilot-pool"] ? undefined : { terminal: cliTerminalManager, inspect: (pane) => roomPaneController.inspect(pane, { fresh: true }), log: app.log,
      openTab: async (_owner, input) => store.createPane(input), reopenTab: async (owner, tab, model) => paneSchema.parse(await controlInvoke(owner, "PATCH", `/api/panes/${encodeURIComponent(tab.id)}`, { isClosed: false, ...model })),
      startCli: (owner, pane, restart) => startPaneCli({ invoke: controlInvoke, store, ...railCli }, owner, pane, restart),
      closePane: (owner, pane) => controlInvoke(owner, "DELETE", `/api/panes/${encodeURIComponent(pane.id)}`), providerRooms: async (owner) => await nousRef.current?.providerRooms(owner) ?? [],
      serverLoad: async () => await nousRef.current?.serverLoadLevel() ?? null, notice: (owner, key, line, onDone, options) => nousRef.current?.service.notice(owner, key, line, onDone, options) } }); const mailCampaignsService = !config.optionalModules.has("mail-campaigns") ? undefined : registerMailCampaigns(app, { store, databaseUrl: config.databaseUrl, repository: options.mailCampaignsRepository, google: () => options.mailCopilotGoogle ?? connectorServiceRef.current, vaultStore: () => vault.repository, crypto: connectorCrypto, smtp: options.mailCampaignsSmtp, notifications: notificationService, coversApproval: async (owner) => Boolean(await nousRef.current?.coversApproval(owner)), unsubscribeSecret: readConnectorKey(config.connectorKeyFile) ?? auth.sessionSecret, mailTracker, lookup: options.mailOpenLookup, classify: options.mailHitClassify ?? createTextClassifier({ baseUrl: config.codexLbBaseUrl, keyFile: config.codexLbKeyFile, fallback: claudeTextRead(config) }), senderJob: config.instanceJobs["mail-campaign-sender"] && options.mailCampaignsSender !== false, healthJob: config.instanceJobs["mail-campaign-health"] && options.mailCampaignsSender !== false, vm_lab_f: existsSync(config.mailSignalsKeyFile) ? mailVmSignals(config.mailSignalsKeyFile) : undefined, log: app.log, routeOptions: defaultRouteRateLimitOptions, parseBody, parseQuery, threadParticipants: async (owner, account, threadId) => (await mailCopilotService.thread(owner, null, account, threadId)).messages.flatMap((message) => [message.from, ...message.to, ...message.cc]), ...paneModuleAuth("mail_campaigns", "Mail Campaigns") });

  const videoService = !config.optionalModules.has("video") ? undefined : registerVideo(app, { store, eventBus, hostSwap: createHostSwap({ collectorConfig: config.monitoringCollector, hostSelector: config.loadHostSelector }), terminal: cliTerminalManager, databaseUrl: config.databaseUrl, repository: options.videoRepository,
    engine: options.videoEngine, kickoff: options.videoKickoff, notifications: notificationService, roomOwner, artifactRoot: config.browserEvidenceArtifactRoot, workRoot: config.videoWorkRoot, toolsDir: config.videoToolsDir,
    sourceMaxBytes: config.videoSourceMaxBytes, routeOptions: defaultRouteRateLimitOptions, parseBody, parseQuery, log: app.log, invoke: controlInvoke, inspect: (pane) => roomPaneController.inspect(pane, { fresh: true }), start: (pane) => roomPaneController.start(pane, makeSpaceId("trace")), marketingPostExists: marketingCopilotService ? async (owner, postId) => Boolean(await marketingCopilotService.getPost(owner, postId).catch(() => null)) : undefined,
    attachToMarketingPost: marketingCopilotService ? async (owner, postId, assets) => { await marketingCopilotService.attachAssets(owner, postId, assets); } : undefined, ...paneModuleAuth("video", "the Video pane") });
  // A scheduled task bound to a copilot that takes briefs goes to it as one (task-schedules.ts BRIEF_MODES; R58: all seven, as Nous's sends do).
  taskBrief.current = async (pane, owner, text) => {
    const off = (name: string) => new Error(`The ${name} is off on this instance.`);
    const requester = { kind: "OPERATOR" as const, roomId: pane.roomId, label: "Scheduled task" };
    switch (pane.mode) {
      case "MARKETING_COPILOT": if (!marketingCopilotService) throw off("Marketing Copilot"); return marketingCopilotService.createBrief(owner, pane, { text });
      case "FREELANCE_COPILOT": if (!freelanceCopilotService) throw off("Freelance Copilot"); return freelanceCopilotService.createBrief(owner, pane, { text });
      case "DESIGN": if (!designService) throw off("Design pane"); return designService.createRequest(owner, requester, { brief: text, formatIds: [], referenceArtifactIds: [], designPaneId: pane.id });
      case "VIDEO": if (!videoService) throw off("Video pane"); return videoService.createRequest(owner, requester, { brief: text, videoPaneId: pane.id });
      case "APP_STUDIO": if (!appStudioService) throw off("App Studio"); return appStudioService.addBrief(owner, pane, text, "OPERATOR");
      case "SECURITY_COPILOT": if (!securityCopilotService) throw off("Security Copilot"); return securityCopilotService.addBrief(owner, pane, text, "OPERATOR");
      case "MONITORING_COPILOT": if (!monitoringCopilotService) throw off("Monitoring Copilot"); return monitoringCopilotService.addBrief(owner, pane, text, "OPERATOR");
      default: throw new Error(`A ${pane.mode} pane takes no brief.`);
    }
  };
  registerMakeAppRoutes(app, { store, operatorEmail: auth.operatorEmail, nous: () => nousRef.current, notifications: notificationService, brief: () => taskBrief.current, roomOwner, routeOptions: defaultRouteRateLimitOptions });
  return { jobApplyRepository, jobApplyService, mailCopilotService, paneBrowserAccounts, marketingCopilotService, freelanceCopilotService, designService,
    appStudioService, securityCopilotService, monitoringCopilotService, engineerCopilotService, mailCampaignsService, videoService, socialConnections };
}
