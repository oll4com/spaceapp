import { eventSchema, resolveJobApplyPaneMetadata, type AuthUser, type JobApplyRun, type Pane } from "@space/contracts";
import { PostgresJobApplyRepository } from "@space/db";
import { SpaceConflictError, makeSpaceId, type SpaceEventBus, type SpaceStore, type TelegramIntegrationManager } from "@space/runtime";
import type { FastifyInstance } from "fastify";
import { cookieName, verifySession, type AuthConfig } from "./auth.js";
import { clearIdleClaudeSession, submitCliPrompt } from "./cli-prompt-submit.js";
import { copilotKickWaitReason } from "./copilot-run-kick.js";
import type { CliTerminalManager } from "./cli-terminal.js";
import type { SpaceApiConfig } from "./config.js";
import { claudeTextRead } from "./claude-text-read.js";
import { createTextClassifier, createTextReader } from "./text-classifier.js";
import type { ConnectorCrypto, createConnectorService } from "./dot-connectors.js";
import { createImapMailboxFactory, type MailboxFactory } from "./job-apply/mailbox.js";
import { createMailTriageTrigger } from "./job-apply/mail-triage-trigger.js";
import { InMemoryJobApplyRepository } from "./job-apply/memory-repository.js";
import { createPostingPrecheck } from "./job-apply/posting-precheck.js";
import { askHoldsRunKick, registerJobApplyRoutes } from "./job-apply/routes.js";
import { createJobApplyService, jobApplyNeedsYouAsk, type JobApplyGoogleAccess, type JobApplyService, type JobApplyServiceOptions } from "./job-apply/service.js";
import { browserHandoffFocus, browserHandoffTitle } from "./notifications/browser-handoff.js";
import { withStated } from "./notifications/needs-you-gate.js";
import { NOUS_PANE_NOTICE_PREFIX } from "./nous/pane-notices.js";
import { agentNeedsYouKey } from "./pane-reports.js";
import type { NotificationService } from "./notifications/service.js";
import { recordAudit } from "./request-audit.js";
import type { createRoomPaneCliController } from "./room-pane-cli-controller.js";
import { parseBody, parseQuery } from "./route-parsing.js";
import { GitControlError } from "./source-control/errors.js";
import { afterWrite, emitMakeEvent } from "./make-webhooks.js";

type JobApplyWiringDeps = {
  store: SpaceStore;
  /** Plan clipboard:7L5KyWp3kQsP step 3: the operator's pinned Space Memory entries sharing a question's words. */
  operatorMemory?: JobApplyServiceOptions["operatorMemory"];
  ruleRead?: JobApplyServiceOptions["ruleRead"];
  config: Pick<SpaceApiConfig, "databaseUrl" | "browserEvidenceArtifactRoot" | "jobApplyRoot" | "instanceJobs" | "optionalModules" | "codexLbBaseUrl" | "codexLbKeyFile" | "instance" | "publicDistribution">;
  options: {
    jobApplyService?: JobApplyService;
    jobApplyMailboxes?: MailboxFactory;
    jobApplyGoogle?: JobApplyGoogleAccess;
    jobApplyGmailFetch?: typeof fetch;
    jobApplyMailClassify?: import("./text-classifier.js").TextClassify;
    jobApplyMailRead?: import("./text-classifier.js").TextRead;
    jobApplyMailTriage?: boolean;
    jobApplyKickoff?: (pane: Pane, run: JobApplyRun, discover: boolean) => Promise<void>;
  };
  auth: Pick<AuthConfig, "sessionSecret">;
  eventBus: Pick<SpaceEventBus, "publish">;
  defaultRouteRateLimitOptions: Record<string, unknown>;
  connectorCrypto: ConnectorCrypto;
  connectorServiceRef: { current: ReturnType<typeof createConnectorService> | null };
  notificationService: Pick<NotificationService, "raise" | "resolve" | "list">;
  roomOwner: (roomId: string) => Promise<string | null>;
  telegramIntegrationManager: Pick<TelegramIntegrationManager, "notify">;
  roomPaneController: Pick<ReturnType<typeof createRoomPaneCliController>, "inspect">;
  cliTerminalManager: Pick<CliTerminalManager, "runSerializedTerminalMutation" | "sendInput" | "observeRoomScreenUndimmed">;
  assertRoomAccess: (roomId: string, user: AuthUser | null | undefined) => Promise<unknown>;
};

/**
 * Job Copilot pane wiring (moved verbatim from app.ts, ARCH-001 step 70): the per-owner repository, the service whose
 * activity events reach the pane's room stream, "needs you" notifications and Telegram, the stable-only mail triage timer,
 * and the routes with the run kickoff typed into the pane's CLI. Returns the repository and service other wiring uses.
 */
export function registerJobApply(app: FastifyInstance, deps: JobApplyWiringDeps): { jobApplyRepository: PostgresJobApplyRepository | InMemoryJobApplyRepository; jobApplyService: JobApplyService; onNewMail: (owner: string) => void } {
  const { store, config, options, auth, eventBus, defaultRouteRateLimitOptions, connectorCrypto, connectorServiceRef, notificationService, roomOwner,
    telegramIntegrationManager, roomPaneController, cliTerminalManager, assertRoomAccess } = deps;
  // Job Copilot pane: per-owner candidate profile, sealed mailbox credential, tracker, memory, fields, events and runs.
  const jobApplyRepository = config.databaseUrl ? PostgresJobApplyRepository.fromConnectionString(config.databaseUrl) : new InMemoryJobApplyRepository();
  app.addHook("onClose", () => jobApplyRepository.dispose());
  // Every status change (the service, a run's own writes, the mailbox) goes through this one repository method.
  afterWrite(jobApplyRepository, "updateApplication", (row, [owner, , patch]) => {
    if (row && patch.status) emitMakeEvent(owner, "job_application.status", `${row.id}:${row.status}`, { id: row.id, company: row.company, role: row.role, ats: row.ats,
      url: row.url, status: row.status, appliedAt: row.appliedAt, externalConfirmation: row.externalConfirmation, updatedAt: row.updatedAt });
  });
  const haiku = claudeTextRead(config);
  const jobApplyPaneRooms = new Map<string, string>();
  const jobApplyService = options.jobApplyService ?? createJobApplyService({
    repository: jobApplyRepository,
    crypto: connectorCrypto,
    store,
    artifactRoot: config.browserEvidenceArtifactRoot,
    jobApplyRoot: config.jobApplyRoot,
    mailboxes: options.jobApplyMailboxes ?? createImapMailboxFactory(),
    // Gmail and Calendar of the Google account chosen in the pane, through the owner's Google connector.
    google: () => options.jobApplyGoogle ?? connectorServiceRef.current,
    gmailFetch: options.jobApplyGmailFetch, notifications: () => notificationService,
    classify: options.jobApplyMailClassify ?? createTextClassifier({ baseUrl: config.codexLbBaseUrl, keyFile: config.codexLbKeyFile, fallback: haiku }),
    read: options.jobApplyMailRead ?? createTextReader({ baseUrl: config.codexLbBaseUrl, keyFile: config.codexLbKeyFile, fallback: haiku }),
    precheck: haiku ? createPostingPrecheck(haiku)
      : config.codexLbKeyFile ? createPostingPrecheck(createTextReader({ baseUrl: config.codexLbBaseUrl, keyFile: config.codexLbKeyFile, model: "gpt-5.6-luna" })) : undefined,
    operatorMemory: deps.operatorMemory, ruleRead: deps.ruleRead,
    // Every activity event reaches the pane's room over the event stream; "needs you" moments and run
    // summaries also go to Telegram when the pane settings ask for it.
    onEvent: (event) => {
      void (async () => {
        if (!event.paneId) return;
        let roomId = jobApplyPaneRooms.get(event.paneId) ?? null;
        let pane: Pane | null = null;
        if (!roomId) {
          pane = await Promise.resolve(store.getPane(event.paneId)).catch(() => null);
          roomId = pane?.roomId ?? null;
          if (roomId) jobApplyPaneRooms.set(event.paneId, roomId);
        }
        if (!roomId) return;
        eventBus.publish(eventSchema.parse({
          id: makeSpaceId("event"), roomId, paneId: event.paneId, turnId: null, workflowId: null, traceId: `job-apply:${event.id}`,
          type: "JOB_APPLY_UPDATED", message: event.message, payload: { event }, createdAt: event.createdAt
        }));
        // A question answered, a review decided or a handoff resolved closes its "needs you" notification.
        const needsYouKey = (kind: string, id: unknown) => `job-apply:${kind}:${String(id ?? event.id)}`;
        const resolves = event.type === "ANSWERED" ? needsYouKey("question", event.payload.questionId) : event.type === "REVIEW_DECIDED" ? needsYouKey("review", event.payload.reviewId)
          : event.type === "HANDOFF_RESOLVED" ? needsYouKey("handoff", event.paneId) : null;
        if (resolves) {
          const owner = await roomOwner(roomId);
          if (owner) await notificationService.resolve(owner, resolves, `Job Applications reported ${event.type.toLowerCase().replaceAll("_", " ")}`);
          return;
        }
        // Mail triage reaches Telegram only when an application email asks for something.
        const mailNeedsYou = event.type === "MAIL" && event.payload.category === "ACTION_NEEDED";
        // A posting parked as NEEDS_USER logs a QUESTION without a questionId: nothing to answer, nothing resolves it (its real question notifies).
        if (!mailNeedsYou && (!["HANDOFF_REQUESTED", "QUESTION", "REVIEW_REQUESTED", "RUN_FINISHED", "RUN_STOPPED"].includes(event.type) || (event.type === "QUESTION" && typeof event.payload.questionId !== "string"))) return;
        pane ??= await Promise.resolve(store.getPane(event.paneId)).catch(() => null);
        if (!pane || pane.mode !== "JOB_APPLY") return;
        // "Needs you" moments and run summaries are notifications; the pane's own toggles decide in-app and Telegram.
        const notifications = resolveJobApplyPaneMetadata(pane.jobApplyMetadata).settings.notifications;
        if (!notifications.inApp && !notifications.telegram) return;
        const owner = await roomOwner(roomId);
        if (!owner) return;
        const needsYou = mailNeedsYou || event.type === "HANDOFF_REQUESTED" || event.type === "QUESTION" || event.type === "REVIEW_REQUESTED";
        // A sign-in, code or CAPTCHA the agent logs is a focus card like the browser handoff's: Go now to its tab, one question, steps behind Details.
        const focus = event.type === "HANDOFF_REQUESTED"
          ? browserHandoffFocus(await Promise.resolve(store.getActivePaneBrowserSession(pane.id)).catch(() => null), event.message) : null;
        const raised = await notificationService.raise(withStated({ ownerUserId: owner, roomId, paneId: event.paneId, source: "JOB_COPILOT", kind: event.type, severity: needsYou ? "ATTENTION" : "INFO",
          // 12/12 (plan clipboard:wPbwNNNHg2q7 stage 5): a sign-in or check is titled by what the agent asks, like the browser handoff's card.
          title: focus ? browserHandoffTitle(event.message) : needsYou ? `${pane.title} needs you` : `${pane.title}: ${event.type === "RUN_FINISHED" ? "run finished" : "run stopped"}`,
          // A question's card asks it under its own heading: its body is the question alone ("Needs you: <question>" repeated it, operator 1/11 23:09 BKK).
          body: focus?.body ?? (event.type === "QUESTION" && typeof event.payload.question === "string" ? event.payload.question : event.message),
          link: { roomId, paneId: event.paneId, target: focus ? focus.target ?? "browser" : `job-apply-event:${event.id}` },
          // One card per mail and one run summary per pane and kind, refreshed in place (operator 4/12: the same update 12 times in Updates).
          dedupeKey: !needsYou ? `job-apply:${event.type}:${event.paneId}` : mailNeedsYou && typeof event.payload.messageId === "string"
            ? `job-apply:mail:${String(event.payload.account ?? "")}:${event.payload.messageId}` : event.type === "QUESTION" ? needsYouKey("question", event.payload.questionId) : event.type === "REVIEW_REQUESTED" ? needsYouKey("review", event.payload.reviewId)
            : event.type === "HANDOFF_REQUESTED" ? needsYouKey("handoff", event.paneId) : `job-apply:${event.type}:${event.id}`, payload: { eventId: event.id, ...jobApplyNeedsYouAsk(event), ...(focus ? { ask: focus.ask } : needsYou ? { asker: pane.title } : {}) }, telegram: false }, event));
        if (!notifications.telegram || raised.payload.heldForNous || raised.payload.heldUntil) return; // held for Nous (Ask Last step 7) or the night: no direct line
        await telegramIntegrationManager.notify(`Job Copilot (${pane.title}): ${event.message}`).catch((error: unknown) => {
          app.log.warn({ err: error, paneId: event.paneId }, "Job Copilot Telegram notification failed");
        });
      })().catch((error: unknown) => app.log.warn({ err: error }, "Job Copilot event listener failed"));
    }
  });
  // Job Copilot mail triage, started by the Mail Copilot pane's new mail (stable only; a dev copy would act on real Gmail).
  const onNewMail = createMailTriageTrigger(app, { enabled: config.instanceJobs["job-apply-mail-triage"] && options.jobApplyMailTriage !== false && config.optionalModules.has("job-copilot"), triage: (owner) => jobApplyService.triageNewMail(owner) });
  if (config.optionalModules.has("job-copilot")) registerJobApplyRoutes(app, jobApplyService, {
    store, ...(config.instanceJobs["job-apply-mail-triage"] ? { inspect: (pane: Pane) => roomPaneController.inspect(pane, { fresh: true }), log: app.log } : {}),
    // A side task's open ask (13/11: Bob's Alignerr 2FA code) holds the run kick: typing over it would break its browser step.
    holds: async (owner, pane) => {
      const keys = [agentNeedsYouKey(pane.id), `${NOUS_PANE_NOTICE_PREFIX}${pane.id}`];
      const open = await Promise.all(keys.map((dedupeKey) => notificationService.list(owner, { status: "WAITING", dedupeKey, limit: 200 })));
      return open.flat().some((item) => keys.includes(item.dedupeKey ?? "") && askHoldsRunKick(item));
    },
    waited: async (owner, pane, reason) => {
      await notificationService.raise({ ownerUserId: owner, roomId: pane.roomId, paneId: pane.id, source: "JOB_COPILOT", kind: "RUN_WAITING", severity: "INFO",
        title: `${pane.title}: applications wait`, body: `Job Copilot could not start or continue its run for 30 minutes: ${copilotKickWaitReason(reason)}.`,
        link: { roomId: pane.roomId, paneId: pane.id }, dedupeKey: `job-apply:run-wait:${pane.id}`, payload: { reason }, telegram: false });
    },
    routeOptions: defaultRouteRateLimitOptions,
    // The run's kickoff goes through the pane CLI input path Room Agent uses (typed line + Enter).
    kickoff: options.jobApplyKickoff ?? (async (pane, run, discover) => {
      const session = await store.getActivePaneCliSession(pane.id);
      if (!session || session.purpose !== "NORMAL" || !session.isActive || session.status === "EXITED" || session.status === "ERROR") {
        throw new SpaceConflictError("Open the copilot's terminal first: the pane has no running CLI session to receive the run.");
      }
      // Operator 8/12 («find 200 postings today, LinkedIn too»): runs queued 2-6 postings each, so discovery is sized to the day's shortfall.
      const pace = discover ? await jobApplyService.targetPace(run.ownerUserId) : null;
      const shortfall = pace?.target ? Math.max(pace.target - pace.applied, 0) : 0;
      const prompt = `Job Copilot run ${run.id} started in this pane. Read the space-job-applications skill (SKILL.md), then ${discover ? `first find new postings, because nothing queued can be taken now (the queue is empty or every posting waits for an employer's own limit), so today's application target cannot be reached: follow references/discovery.md (space_job_discover_search with the operator's PREFERENCE filters, sites whose daily limit still has room first, score each against the CV) and queue each one scoring 3 or more that passes the CV's region, work-authorization, seniority and stack rules with space_job_application_start status QUEUED${shortfall ? ` (today ${pace!.applied} of the ${pace!.target} target are applied: keep searching with more queries and pages on every site, linkedin and workable included, until ${shortfall} are queued or every site has no more; a LinkedIn authwall or another LinkedIn account is no stop: sign in as the LinkedIn rule memory says, only a CAPTCHA or phone code goes to the operator)` : ""}; then ` : ""}call space_jobapply space_job_next (again while it answers waiting=true) until it hands you one application or returns done=true (without MCP tools in this session, call them on demand: JSON {"serverId","toolName","arguments"} on stdin to space-capability call --compact); follow the skill's steps for that one application (space_job_memory_recall before asking, space_job_fields_record on every step, evidence before VERIFIED), close it with space_job_report and end your turn: Space starts a fresh session for the next one.`;
      const traceId = `job-apply:${run.id}`;
      await cliTerminalManager.runSerializedTerminalMutation(session.sessionId, async () => {
        // A run with no application in progress starts a fresh Claude session (plan clipboard:qH5emwVaV6yO step 4); one application a turn (step 6:
        // one turn looping over every application re-sent ~200k tokens a request), so each application starts fresh (`forget`: /clear, not the runs' /compact; the profile hash needs its own session).
        if (!run.currentApplicationId) await clearIdleClaudeSession(cliTerminalManager, session, traceId, traceId, { forget: true, required: true });
        // Daily Nous errors F (13/11 19:10, space_copilot_control 500): the host keeps an input key until the CLI exits, so one key per run made a
        // re-kick with the other prompt CLI_HOST_IDEMPOTENCY_CONFLICT and the same prompt a silent no-op; each kickoff gets its own key.
        await submitCliPrompt(cliTerminalManager, session.sessionId, prompt, traceId, `${traceId}:${makeSpaceId("kickoff")}`, { paneId: pane.id });
      });
    }),
    authenticatedOwner: async (request) => {
      if (!request.user || !verifySession(request.cookies[cookieName], auth.sessionSecret)) {
        throw new GitControlError("UNAUTHENTICATED", "Sign in to use Job Copilot.", 401);
      }
      return (await store.upsertUser(request.user)).id;
    },
    assertPaneAccess: async (request, pane) => { await assertRoomAccess(pane.roomId, request.user); },
    parseBody,
    parseQuery,
    audit: (request, action, targetId, metadata) => recordAudit(store, request, { action, targetType: "job_apply", targetId, metadata })
  });
  return { jobApplyRepository, jobApplyService, onNewMail };
}
