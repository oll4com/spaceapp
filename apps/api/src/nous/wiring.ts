import { wireExampleStore } from "./examplestore-wiring.js";
import { jsonFileStore } from "./json-file-store.js";
import { sentryReleaseLines, sentryReleasesDeployedSince, sentryToken } from "../sentry-api.js"; import { assertTaskPlan } from "../task-plan-link.js";
import { managedBox } from "../app-version.js";
import { approvedMailUnsendable, nousMailDeps, sendApprovedMail } from "./mail-tools.js"; import { ownAddressesOf } from "./tool-kit.js";
import { marketingStaleHeld } from "./copilot-actions.js"; import { raisedWaitEnded } from "./unanswered-waits.js";
import { renderTokenReview } from "./token-review.js"; import { createWorkUnits, turboWorkLine, workUnitsWorldLine } from "./work-units.js";
import { turnCallsCost } from "./turn-trace.js";
import { siteSigninsFor } from "../site-signins.js";
import { otpSwapDoneHold } from "../signin-readback.js";
import { linkLease } from "../instance-link/lease.js";
import { instanceLinksFor } from "../instance-link/routes.js";
import { jobApplyBacklog } from "../job-apply/routes.js";
import { renderPeers } from "../instance-link/peers.js";
import { NOUS_TURBO_LOAD_TARGET, nousTurboText } from "./turbo.js";
import { createNousRequestDone, createReleaseShipped, openRequestsOf, reportedTickets, priorityPanesOf, quietRequestsOf, REQUEST_DONE_NOTE_PREFIX } from "./request-done.js";
import { activePaceCapEmergency, createPaceCapEmergency, emergencyReleases, PACE_CAP_EMERGENCY_NOTE, paceCapEmergencyText, parsePaceCapEmergency } from "./pace-cap-emergency.js";
import { createNousRequests } from "./requests.js";
import { createApprovedPaneDelivery } from "./approved-pane-delivery.js";
import { appendFile, copyFile, mkdir, readFile } from "node:fs/promises";
import { browserHostStaleToldStore, createBrowserHostStaleWatch, onBrowserHostInternalError, paneSchemasChangedAt } from "../browser-host-errors.js";
import { createUrlLook } from "./url-look.js";
import { onCodexTurnInterrupted } from "../codex-rollout-diagnostics.js";
import { logDecisions, onNeedsYouEnded, storeBriefLookups, type NotificationService } from "../notifications/service.js";
import { createCodePageOpen, createNeedsYouBrowserPages, createPageFor, createNeedsYouPlaceReads, createNeedsYouPlaces, needsYouPageOnly } from "../needs-you-browser-page.js";
import { browserAgentOf } from "../browser-control-activity.js";
import { BROWSER_REAPED_ACTION, browserInUse, ownerIdleMs, browserLastUse, scheduledPanes, unusedBrowsers } from "../browser-reaper.js";
import { dirname, join } from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { sendBytes } from "../artifact-read-routes.js";
import { browserIdleMinutes, eventSchema, inboxThreadState, needsYouBack, type InboxEvent, reasoningEffortSchema, notificationIdSchema, freelanceLeadDecisionSchema, listMemoryQuerySchema, freelanceMessageReviewDecisionSchema, jobApplyReviewDecideSchema, mailCopilotReviewDecideSchema, COPILOT_QUESTION_SOURCES, NOUS_FIRST_SOURCES, mergeNousSettings, copilotQuestionItemId, heldForNous, heldUnderAllowance, isCopilotQuestion, isNousApproval, isNousFirstCard, mailRuleDecisionSchema, marketingPostReviewDecisionSchema, needsYou, waitsOnOperator, nousDecisionRunsWhen, nousProvider, nousModelMatchesProvider, nousSettingsWithProvider, nousSettingsSchema, ownerWorkingTimeZone, ownerChosenTimeZone, withNousPublicDefaults, NOUS_SPACE_ROUTES, type Artifact, type AuditEvent, type AuthUser, type ClipboardItem, type ManagedPlanExecution, type NousGlobalHold, type NousDecision, type NousOverview, type NousSettings, historySince, planIsParked, nousTestTargetSchema, agentLanguageOf, agentWritingLanguageOf, chosenAgentLanguageOf, type GatewayAccount, type DeployQueueTicket, type FreelanceEgressRoute, type NousTurnReason, type Pane, type TokenUsagePeriod, type RoomAgentEvent, type SpaceNotification, type NeedsYouApprovalRate, NOUS_LEARNED_APPROVE_PERCENT, type NeedsYouBrowserPage, type NotificationRaiseInput, appointmentHoursRule, ownerAppointmentHours, type Room } from "@space/contracts";
import type { NousNote, RailAnswerBy } from "@space/db";
import { InMemoryNousGoalsRepository, PostgresNousGoalsRepository, InMemoryNousProgramsRepository, PostgresNousProgramsRepository, InMemoryNousPaneSummariesRepository, PostgresNousPaneSummariesRepository, InMemoryNousAwayRepository, InMemoryPaneReportsRepository, PostgresNousAwayRepository, PostgresPaneReportsRepository, InMemoryNousFollowupsRepository, InMemoryNousPaneChecksRepository, InMemoryNousPaneWatchRepository, PostgresNousPaneWatchRepository, InMemoryNousPaneCloseoutsRepository, InMemoryNousPlanMarksRepository, InMemoryNousRepository, PostgresNousFollowupsRepository, PostgresNousPaneChecksRepository, PostgresNousPaneCloseoutsRepository, PostgresNousPlanMarksRepository, PostgresNousRepository, PostgresSpaceStore, InMemoryNousChangesRepository, PostgresNousChangesRepository, InMemoryNousEvalCasesRepository, PostgresNousEvalCasesRepository, InMemoryNousLessonStatsRepository, PostgresNousLessonStatsRepository, type PaneReport, InMemoryNousSharedMemoryRepository, PostgresNousSharedMemoryRepository, InMemoryInboxRepository, PostgresInboxRepository } from "@space/db";
import { createNousFollowups, readTicket, ticketMergedOnMain } from "./followups.js";
import { localDayHour, operatorAsksByDay, type NousDeferral } from "./daily-review.js";
import { createNousGoals, goalScorePoints } from "./goals.js";
import { createGoalHistory } from "./goal-history.js"; import { laneModel, NOUS_LANE_IDS } from "./lanes.js"; import { PANES_SHORT } from "./lanes-light.js";
import { allNotifications, baseRateRecommendation, cardMemoryEntries, createNousPaneNotices, principleAgainst, principlePick, reportNoticeKey } from "./pane-notices.js";
import { closePlanWaitOnAnswer, createPlanNeedsYou, operatorWait, planOpen, titleOf as planTitleOf, unblockPlanWait } from "./plan-needs-you.js";
import { CHALLENGE_ATTEMPT_ACTION, focusNeedHold, openCaptchaHandoff, type ChallengeAttempt } from "./focus-need.js";
import { briefSources, copilotPaneKept, copilotPanesWithWork, copilotRunWorks } from "./copilot-queue.js";
import { COPILOT_SOURCE_OF, heldCardLine, heldQuestionItem, heldQuestionRecall, sweepCopilotQuestions } from "./copilot-questions.js"; import { copilotWindowed, createCopilotWindows } from "./copilot-window.js";
import { createWaitLineGate, gaveUpWaitItem, roomAgentGaveUp } from "./wait-lines.js";
import { predictionAccuracy } from "./predictions.js";
import { browserCensus } from "../browser-census-routes.js";
import { browserLimitsLine } from "../browser-tab-limit.js";
import { LEFT_ITEMS_NOTE } from "./left-items.js";
import { NOUS_TOKEN_NOTE_PREFIX, nousLosingWeeks, type NousLostRow } from "./lost-tokens.js";
import { createNousTokenMonitor, type NousHeldMode, type NousProviderRoom, nousIdlePools, nousPoolUtilization, nousProviderRooms, nousProviderRoomText, nousTokenModel, poolBackAt, readNousTokens, renderNousTokens, renderNousTokenSummary } from "./tokens.js";
import { hiddenRoomPlans, nousPlanActivity, renderNousPlanActivity } from "./stalled-plans.js";
import { buildPlanMap, createPlanHoldsMonitor, HARD_HOLDS, planMapParts, renderClosedWithWork, renderParkedPlans, renderPlanMap, planHoldText, stalledHold, type PlanMap } from "./plan-map.js";
import { createParkedPlans, parkedSince } from "./parked-plans.js";
import { createStandingOrders, createSweepGit, panePendingWorktreePaths, panePendingWorktrees, type CleanSweepMark, type CloseoutBrowser, type NousStandingOrders } from "./standing-orders.js"; import { copilotRoundFileStore } from "./copilot-round.js";
import { vaultFencedTargets } from "../vault/fence-hooks.js";
import { createCanonicalSpaceMemoryBridge, makeSpaceId, SpaceNotFoundError, type SpaceEventBus } from "@space/runtime"; import { wireSaveSecondCheck } from "./save-second-check.js"; import { createLeftWorkHold } from "./left-work-hold.js";
import { cookieName, verifySession } from "../auth.js";
import { isLiveTrain, listReleaseTrains, spaceRepoContains, type ReleaseTrainInput } from "../release-trains.js";
import type { DashboardAgentsSample } from "../room-routes.js";
import { waitsForQuota } from "../agents-dashboard.js";
import { controlQuotaHandovers, createQuotaHandover, gatewayStopLine, HANDOVER_TURN, handoverCovers, noBalancePools, noRoomPools, paneHandoverSummary, quotaPool } from "./quota-handover.js";
import { CLAUDE_GATEWAY_PROFILE } from "../claude-limit-move.js";
import { createWorkerCliMoveRunner } from "../chess/chess-cli.js";
import { registerNousMcpRoute } from "./mcp.js";
import { nextPlanStep, paneLabel, renderNousWorldSections } from "./digest.js";
import { placementLine } from "./pane-placement.js";
import { promptSection, retrievedSectionChars, type PromptPart } from "./retrieval.js";
import { createRequestWaitAlerts, operatorWaitOf, operatorWaitsFrom, promptsComing, queuedTexts, renderRequestsWaiting, waitingRequestsOf, type QueuedText, type RequestWaits, type WaitingPane, type WaitingRequest } from "./requests-waiting.js";
import { createStuckPanes } from "./stuck-panes.js";
import { createHostSwap, createServerLoad, paneRootsFrom, renderServerLoad, type NousLoadState } from "./server-load.js";
import { watch429 } from "./watched-429.js";
import { confirmedOpenCodeModel } from "./held-opencode.js";
import { createHeldDispatch, heldModelRunning, type HeldModel } from "./held-dispatch.js";
import { deliverHeldPane } from "./unavailable-send-target.js";
import { gatewayNoAccounts } from "./gateway-no-accounts.js";
import { createNousMailContext } from "./mail-context.js"; import { refuseLeavingMailPane } from "../mail-copilot/mail-pane-tasks.js";
import { OPERATOR_READS_ACCOUNT_HELD, operatorReadsAccount, stableQueueIdle, TEST_RESOURCE_CREATED } from "./allowances.js";
import { overtakenEvidence, type OvertakenFacts } from "./overtaken.js";
import { mirrorLedger, syncRailLedger } from "./rail-ledger.js";
import { onModelUnavailable } from "../model-unavailable.js";
import { createMcpStaleWatch, mcpServersChangedAt, type McpStalePane } from "./mcp-stale.js";
import { createNousLessons, within } from "./lessons.js";
import { createMemoryEmbeddings } from "../memory-embedding-smoke.js";
import type { SpaceApiConfig } from "../config.js";
import { createNousAppParityWatch } from "./app-parity.js";
import { createNousResetCredits } from "./reset-credits.js";
import { briefsWaitingText, createCopilotBriefWatch } from "../copilot-brief-watch.js";
import { isBrowserPane, isCliPane } from "../pane-guards.js";
import { signinCardRefusal } from "../site-signin-account.js";
import { registerNousRoutes } from "./routes.js";
import { createStepTranslations } from "./step-translations.js";
import { createCardTranslator } from "../notifications/translate.js";
import { registerNousAttachments, type NousAttachments } from "./attachment-routes.js"; import { createNousImageEdit } from "./image-edit.js";
import { noteOperatorActive, ownerClockLine, ownerQuietNow, ownerTimeHeader, setOperatorActivityReader } from "../owner-clock.js";
import { operatorLanguageRule } from "../agent-bootstrap.js";
import { createNousPaneWatch, paneCheckedText, paneRoundLine, paneWatchEntries, paneVerdictHint, paneWatchOverview, renderPanesNotChecked } from "./pane-watch.js";
import { createPaneChangeLog } from "./pane-change-log.js"; import { PANE_WATCH_REVIEW_ACTIONS, paneTimeline, paneTimelineLines, paneWatchChanges, paneWatchReviewLines, parkedByNous, parkedPastDate, parkedPastDateLine } from "./pane-timeline.js";
import { nousScorecard, NOUS_SCORECARD_WINDOW_DAYS } from "./progress.js";
import { createPaneLastAnswer, createPaneSaves, createPaneSaveTurn } from "./last-answer.js";
import { alwaysApproveCounts, createNousService, type NousService } from "./service.js"; import { wireMemoryReview } from "./memory-review.js"; import type { NousSelectedModel } from "./model-choice.js";
import { createNousProviderRouting } from "./provider-routing.js";
import { createNousSubagents, NOUS_HELPER_SLOTS_SCALE } from "./subagents.js";
import { createNousChanges } from "./rsi/changes.js";
import { createNousEvalCases, splitCounts } from "./rsi/eval-cases.js";
import { rsiPieces } from "./rsi/optimise.js";
import { registerNousRsiRoutes } from "./rsi/routes.js";
import { NOUS_PROMPT_MODULES } from "./rsi/prompt-modules.js";
import { livePredictionMisses } from "./rsi/replay.js";
import { countLessonsShown, countStepLog, renderRsiReview, stepLogReview } from "./rsi/review.js";
import { createNousLoad, goalPieces, readSweepSignals, pushIntake, withoutEngineerTickets, tickSnapshot, registerNousLoadRoute, registryOpen, renderNousUtilization, quotaLimit, renderUtilizationLow, upgradeQueueOpen, upgradeQueueOpenLines, utilizationPushOn } from "./utilization.js";
import { cachedTokenUsage, registerTokenUsageRoute, tokenUsageBreakdown, tokenUsageWorldLines } from "./token-usage.js";
import { createNousScore, nousScoreErrors, goalProgressDays, nousScoreLine, NOUS_SCORE_RESET_NOTE, NOUS_SCORE_PERIOD_DAYS, parseScoreReset, registerNousScoreRoutes } from "./score.js";
import { scoreRequests } from "./score-requests.js";
import { approvalStates } from "./approvals.js";
import { accountHold, asksOperator, handsKind, heldNeedsHands, botCheckHold, cardEntryStepsHold, FAILED_ANSWER, failedRepeatHold, vpnRouteHold, phoneSliderHold, physicalAskHold, vaultReadBackHold, workingSigninHold, confirmedControlBatch, createNousTools, failedFirst, NOUS_MEMORY_PAGE, nousToolDefinitions, queuedPromptsReader, type BrowserTabsRow } from "./tools.js";
import { createNousFiles, NOUS_FILES_ROOT, NOUS_OWN_LINK, reviewDraftFile } from "./files.js";
import { createFileMentions, type FileMentions } from "./file-mentions.js";
import { namedRefChecks } from "./card-claims.js";
import { createNousSharedFiles, registerNousSharedFileRoutes } from "./shared-files.js";
import { createNousPrograms, NOUS_PROGRAMS_IMPORT_DIR, NOUS_PROGRAMS_IMPORT_OWNER, registerNousProgramRoutes } from "./programs.js";
import { createProgramMeters } from "./program-meters.js";
import { createOperatorUpdates } from "./operator-updates.js"; import { previewCardsOf } from "./preview-binding.js"; import { createProgramRound, PROGRAM_DUE_NOTE } from "./program-round.js"; import { reportOfferItem } from "./offered-step.js"; import { wireNousContacts } from "./contacts-wiring.js";
import { cryptoProject, NOUS_CRYPTO_DIR, readCryptoReport, registerNousReportRoutes } from "./reports.js";
import { createNousMarketing } from "./marketing.js";
import { ga4ConfigFromEnv } from "../marketing-copilot/stats.js";
import { createNousCliUpdate } from "./cli-update.js";
import { createTransferService } from "../transfer-service.js";
import { createNousWeb, readThroughSharpSearch } from "./web.js";
import { createNousGit, git as nousGitRead } from "./git.js";
import { createNousDb, NOUS_DB_READER, nousDbArgsSchema, nousDbPool } from "./db.js";
import { vaultBrokerReport } from "../vault/broker-report.js";
import { persistAgentFile } from "../cli-agent-files.js";
import { localArtifactFilePath } from "../artifact-storage.js";
import { readDeployQueue } from "../deploy-queue.js";
import { defaultReleasesOptions } from "../instance-releases.js";
import { searchWebThroughGateway, searchWebThroughPool } from "../council/web-search.js";
import { switchPaneRuntime } from "./copilot-control.js";
import { createNousMutes } from "./mutes.js";
import { operatorRules, readMemoryEntries, readOperatorFacts, recallEntries, renderOperatorFacts, warmRecall, type MemoryEntryLite, type OperatorFact } from "./operator-facts.js";
import { createNousTelegram } from "./telegram.js";
import { wireRuleReviews } from "../mail-copilot/rule-review.js";
import { createNotesArchive } from "./notes-archive.js";
import { createNousAway } from "./away.js";
import { createPaneBoard, renderPaneBoard, type PaneBoardSnapshot, type PaneSummaryRunner } from "./pane-board.js";
import { taskRunPanes } from "./pane-later-holds.js";
import { createNousLive } from "./live/service.js";
import { registerNousLiveRoutes } from "./live/routes.js";
import { NousLiveRelayTickets, nousCloudLiveUpstream, relayUpstream } from "./live/relay.js";
import { createOperatorPaneChanges, type OperatorPaneChange } from "./pane-moves.js";
import { registerNousPaneBoardRoutes } from "./pane-board-routes.js";
import { typeCodeNow } from "./code-delivery.js";
import { allowPaneQueueCommand, onOperatorLine, operatorCloseHold, operatorTurnPanes } from "../queue-operator-grants.js";
import { reinstallVaultBroker } from "../service-restarts.js";
import { askedReportFiles, createPaneReports, endAlreadyReported, PANE_HEARTBEAT_MS, paneReportLine, paneReportsText, planReportLine, WRONG_REPORT, type PaneReports } from "../pane-reports.js";
/** Rooms and CLI panes by state for the dock's live stats; a room whose panes could not be read counts as a room only. */
/** R20-tok-4: what a goal turn's lean world tells Nous it left out. */
export const NOUS_GOAL_WORLD_NOTE = "This goal turn sees its goal, the operator's rules, the rooms and panes and the plan map only. Notifications, decisions, tasks, release trains and your notes: call space_world when the goal needs them.";
/** DEV3D-007: the one room filter of Nous's reads (archived, CLI recovery and "Keep Nous out" rooms stay out); every list goes through it. */
/** Starts `job` unless one for `key` still runs, and never waits for it: a read never stalls on a write it only triggers. */
export function backgroundOnce(running: Map<string, Promise<void>>, key: string, job: () => unknown, onError: (error: unknown) => void): void {
  if (running.has(key)) return;
  running.set(key, Promise.resolve().then(job).then(() => undefined, onError).finally(() => running.delete(key)));
}
export const nousSeesRoom = (room: Pick<Room, "archivedAt" | "kind" | "nousExcluded">) => !room.archivedAt && room.kind !== "CLI_RECOVERY" && !room.nousExcluded;
export function nousLiveCounts(entries: Array<{ sample: DashboardAgentsSample | null; room?: { kind?: string } }>): NonNullable<NousOverview["live"]> {
  const agents = { running: 0, waiting: 0, idle: 0, total: 0 };
  // Agent Proof rooms are agents' test fixtures (21/11: six warm-capacity rooms of 16 idle Codex panes read Load ~13 % with 15 of 18 working).
  const samples = entries.filter(({ room }) => room?.kind !== "AGENT_PROOF");
  for (const { sample } of samples) for (const pane of sample?.data ?? []) {
    if (pane.isClosed || pane.mode !== "TERMINAL") continue;
    const status = sample!.activity[pane.id];
    agents.total += 1;
    if (status === "working") agents.running += 1;
    else if (status === "waiting") agents.waiting += 1;
    else agents.idle += 1;
  }
  return { rooms: samples.length, agents };
}

const SETTINGS_CACHE_MS = 15_000;
/** An operator turn waits at most this long for a room's panes, then shows the room as unread, so one stuck room read never holds the first answer. */
const NOUS_OPERATOR_ACTIVITY_WAIT_MS = 10_000;
/** R65: a lesson about asking the operator what Space already held. */
const NOUS_ASK_LAST_LESSON = /predict-from-known|prerequisite|could have (?:found|decided|known)|ask[- ]last|ee5a573e|already (?:held|had|knew|answered)|before (?:you )?ask|θα μπορούσες να το βρεις|ρωτ[άα]ς πριν/i;
/** Standing orders (standing-orders.ts): the first tick soon after the API starts, then every minute (each owner on its own interval). */
const STANDING_FIRST_TICK_MS = 2 * 60_000;

/** Space Memory's own embeddings (bge-m3 through Space Gateway) for Nous's lessons, when the instance has them configured. */
export const nousLessonEmbedder = (config: SpaceApiConfig) => config.memoryEmbeddingProvider && config.memoryEmbeddingModel && config.memoryEmbeddingKeyFile
  ? (texts: string[], purpose: "document" | "query") => createMemoryEmbeddings(config, texts, { taskType: purpose === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT" })
  : undefined;


export interface NousWiring {
  service: NousService; /** The owner's notes (mail-triggers.ts reads the mail rules). */ notes(owner: string): Promise<NousNote[]>;
  /** Workspace files named in Space's texts, filed in Agent Files (nous_msg:8e7e6c25). */
  fileMentions: FileMentions; /** The program registry: Mail Copilot sends from the address each program was applied with. */ programs: { list(owner: string): Promise<import("@space/contracts").NousProgram[]> };
  providerRecovered(owner: string, room: Room, delivery: string, pool: string): Promise<void>;
  active(owner: string): Promise<boolean>;
  /** Ask Last step 7: new copilot questions wait for Nous (its switch, Nous on, its model working). */
  holdsCopilotQuestions(owner: string): Promise<boolean>;
  /** Nous on (autonomous here) and "May send to third parties" on: copilot reviews and Mail campaigns are Nous's, never the operator's. */
  coversApproval(owner: string): Promise<boolean>;
  /** A room monitor event (every kind, every room); a new FINISHED or WAITING event also stores the pane's report (every instance). */
  monitorEvent(event: RoomAgentEvent): void;
  /** The operator's own pane move or close: one inbox line per minute names each pane by id, old room/name → new (R10-2). */
  paneChanged(change: OperatorPaneChange): void;
  /** Goal 7365014c-d: a new needs-you card of a kind the operator always answers the same way, answered with its recommended option. */
  autoAnswer(record: SpaceNotification): Promise<SpaceNotification | null>; /** Operator 14/12: a review card kind's acceptance rate, or null. */ approvalRate(card: Pick<SpaceNotification, "ownerUserId" | "source" | "kind" | "title" | "body" | "payload">): Promise<NeedsYouApprovalRate | null>;
  /** R16-9: a needs-you card's recommended option from the operator's base rate of its kind (30 days of the ledger). */
  recommend(card: { ownerUserId: string; source: string; kind: string; options: string[] }): Promise<{ option: string; answers: number } | null>;
  /** 23/11 REVIEW: another producer's card pick against the operator's principle rule gets the option that follows it (`principlePick`), or null. */
  principlePick(card: { recommended: string; context: string; options: string[] }): Promise<{ option: string; rule: { id: string; title: string } } | null>;
  /** Each CLI pane's progress reports (plan clipboard:ot6-jLKOWDNC). */
  paneReports: PaneReports;
  /** Space Gateway's pace cap does not hold this pane now: an open operator request names it, or Nous's pace cap emergency covers it. */
  paceExempt(paneId: string, heldAt: string): Promise<boolean>;
  /** A new notification from any source but the Room Agent's monitor and Nous itself. */
  notification(notification: SpaceNotification): void;
  /** The Room Agent's auto-answer leaves this event to Nous (all but the mechanical "continue" after an API error). */
  handles(event: RoomAgentEvent): Promise<boolean>;
  standingOrders: NousStandingOrders;
  /** Teleport upload (13/11): the stored file of the requester's own attachment, for the pane browser's file input. */
  attachmentPath(request: FastifyRequest, id: string): Promise<string>;
  /** A prompt to a pane whose model change or configure is still held waits behind it (held-dispatch.ts); null: nothing held, send now. */
  holdPanePrompt(pane: Pane, text: string, keepRelease?: boolean): Promise<{ id: string; waiting: number } | null>;
  /** A Thread's open asks, or null when the owner has no such Thread (the phone's inbox act signs what they ask, mobile/checks.ts). */
  inboxAsks(owner: string, threadId: string): Promise<InboxEvent[] | null>;
  /** The owner's provider pools and their room now (the scheduler hands a run whose pane's provider has none to one with room); the server's load level (Engineer pool). */
  providerRooms(owner: string): Promise<NousProviderRoom[]>; serverLoadLevel(): Promise<NousLoadState["level"] | null>;
}

/** Every page of a paged store list (operator 31/10 «Βγάλε όλα τα όρια»: no "the first 100"); 100 a page is the store's page size. */
async function allPages<T>(read: (page: number) => Promise<{ items: T[]; total: number }> | { items: T[]; total: number }): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; ; page += 1) {
    const result = await Promise.resolve(read(page));
    out.push(...result.items);
    if (!result.items.length || out.length >= result.total) return out;
  }
}

/** Every notification of a query, newest first, 200 a page (the list route's page size), paging on the oldest row's time. */

const ownerOf = (room: { ownerUserId?: string | null }) => room.ownerUserId ?? "user:operator";


/** Nous's file-tool root and own folder: a single-user self-hosted install mounts the panes' workspace (SPACE_CLI_WORKSPACE_ROOT) in core too; with accounts on, core does not mount it, so the defaults stay. */
export function nousFilesRoots(config: NousWiringOptions["config"], artifactRoot: string): { root: string | null; ownRoot: string } {
  const shared = config.publicDistribution === true && !config.multiUserEnabled ? config.cliWorkspaceRoot ?? null : null;
  return { root: shared, ownRoot: shared ? join(shared, NOUS_OWN_LINK) : join(dirname(artifactRoot), "nous-workspace") };
}

/** The signed-in ADMIN or OPERATOR; a personal API token reaches only the Nous routes its scope names (the Chrome extension's send). */
async function nousOwner(options: NousWiringOptions, request: FastifyRequest): Promise<string> {
  if (!request.user || (!verifySession(request.cookies[cookieName], options.auth.sessionSecret) && !request.sessionPrincipal?.startsWith("api-token:"))) {
    throw Object.assign(new Error("Sign in to use Nous."), { statusCode: 401 });
  }
  if (request.user.role !== "ADMIN" && request.user.role !== "OPERATOR") {
    throw Object.assign(new Error("Nous is available to administrators and operators."), { statusCode: 403 });
  }
  return (await options.store.upsertUser(request.user as AuthUser)).id;
}

/** Proof and automation sessions (the agents' broker sessions) never answer Nous's critical decisions. */
function assertPerson(options: NousWiringOptions, request: FastifyRequest): void {
  const session = verifySession(request.cookies[cookieName], options.auth.sessionSecret);
  if (!session || session.id.startsWith("user:operator-proof") || session.id.startsWith("user:proof") || session.proofScope || session.automationScope
    || request.user?.proofScope || request.user?.automationScope || (request.user?.mobile && !request.user.mobile.person)) {
    throw Object.assign(new Error("Only the operator answers Nous's decisions, in the Nous dock."), { statusCode: 403 });
  }
}

/** Builds Nous, registers its routes and returns the hooks the monitor, the notifications and the auto-answer call. */
/** Every brief-taking copilot's waiting briefs (Design and Video: their requests) and what holds its kickoff, for the brief watch (31/10). */

export function registerNous(app: FastifyInstance, options: NousWiringOptions): NousWiring {
  const { store } = options;
  const mutes = createNousMutes();
  const databaseUrl = store instanceof PostgresSpaceStore && options.config.databaseUrl ? options.config.databaseUrl : null;
  const sharedRepository = databaseUrl ? PostgresNousSharedMemoryRepository.fromConnectionString(databaseUrl) : new InMemoryNousSharedMemoryRepository();
  const sharedMemory = createSharedMemory({ repository: sharedRepository, multiUser: options.config.multiUserEnabled === true,
    notice: (owner, key, text, done, discarded) => late.service!.notice(owner, key, text, done, { onDiscard: discarded }) });
  const repository = options.repository ?? (databaseUrl ? PostgresNousRepository.fromConnectionString(databaseUrl) : new InMemoryNousRepository());
  logDecisions(repository); closePlanWaitOnAnswer(repository, store, options.notifications);
  // Quiet hours pause while the operator talks to Nous (operator 1/11 23:08 WIB): their newest own message, read once after a start.
  setOperatorActivityReader(async (owner) => (await repository.listOperatorMessages(owner, { limit: 20 })).find((message) => message.meta.person === true)?.createdAt ?? null);
  // When each open plan's percentage last changed (plan clipboard:8s0ZNiO3q5ZT S4).
  const planMarks = databaseUrl ? PostgresNousPlanMarksRepository.fromConnectionString(databaseUrl) : new InMemoryNousPlanMarksRepository();
  const changesRepository = databaseUrl ? PostgresNousChangesRepository.fromConnectionString(databaseUrl) : new InMemoryNousChangesRepository();
  const evalCasesRepository = databaseUrl ? PostgresNousEvalCasesRepository.fromConnectionString(databaseUrl) : new InMemoryNousEvalCasesRepository();
  const rsiCaseCounts = async (owner: string) => splitCounts(await evalCasesRepository.list(owner, "PREDICT"), new Date().toISOString());
  const lessonStatsRepository = databaseUrl ? PostgresNousLessonStatsRepository.fromConnectionString(databaseUrl) : new InMemoryNousLessonStatsRepository();
  // Pane watch (plan clipboard:MAongwnxq9Ro): when Nous last checked each pane, so it never forgets one.
  const paneChecks = databaseUrl ? PostgresNousPaneChecksRepository.fromConnectionString(databaseUrl) : new InMemoryNousPaneChecksRepository();
  const paneWatch = createNousPaneWatch({ repository: paneChecks });
  const paneWatchRows = databaseUrl ? PostgresNousPaneWatchRepository.fromConnectionString(databaseUrl) : new InMemoryNousPaneWatchRepository();
  const parkedLines = new Map<string, string | null>(); const parkedCloses = new Map<string, Map<string, AuditEvent | null>>();
  const paneChanges = createPaneChangeLog({ repository: paneWatchRows, log: { warn: (details, message) => app.log.warn(details, message) },
    audit: async (owner, row, input) => {
      app.log.info({ paneId: row.paneId, version: row.version, changed: row.changed }, "Pane Watch: pane changed.");
      await Promise.resolve(store.recordAuditEvent({ actorUserId: null, traceId: makeSpaceId("trace"), action: "pane.watch.change", targetType: "pane", targetId: row.paneId,
        metadata: { ownerUserId: owner, roomId: row.roomId, version: row.version, changed: row.changed, state: input.state, report: input.report?.status ?? null } }));
    } });
  // Goals (operator request 2026-10-27, plan clipboard:DR51jZJEB0j1): the operator's standing objectives and Nous's work on them.
  const goalsRepository = databaseUrl ? PostgresNousGoalsRepository.fromConnectionString(databaseUrl) : new InMemoryNousGoalsRepository();
  const goals = createNousGoals({ repository: goalsRepository,
    plans: async (owner) => allPages((page) => store.listClipboardItems(owner, { source: "PLAN", includeCompleted: false, page, pageSize: 100 })),
    turnFacts: (owner, since) => repository.listTurnFacts(owner, since),
    timeZone: async (owner) => ownerWorkingTimeZone(await store.getUserSettings(owner)), ...(options.readyCliRuntimes ? { readyRuntimes: options.readyCliRuntimes } : {}),
    // Score first (operator 5/11 12:32 WIB): the newest Score's points per plan and goal, so the goal costing the most goes first.
    scorePoints: (owner) => { const latest = score.cached(owner); return latest ? goalScorePoints(latest) : null; },
    ticketOnStable: async (id) => { const ticket = await readTicket(id); return ticket ? ticketOnStable(ticket) : ticketMergedOnMain(id, SPACE_INSTALL_ROOT); } });
  // Away mode (plan clipboard:B7eTUHTJYg3X): the operator's away sessions and what Nous did meanwhile.
  const awayRepository = databaseUrl ? PostgresNousAwayRepository.fromConnectionString(databaseUrl) : new InMemoryNousAwayRepository();
  // Operator 2/11 13:15 WIB: a card a CLI pane raises about a page opens the browser pane holding it (needs-you-browser-page.ts).
  const withBrowserPage = createNeedsYouBrowserPages({ store, ...(options.browserAgents ? { agents: options.browserAgents } : {}),
    log: (error) => app.log.warn({ err: error }, "A needs-you card's browser page could not be found.") });
  // Operator nous_msg:05e5af9f81ec45caa1f50f1b: a sign-in card naming a Google account the tab does not run in moves the tab, or is refused.
  const signinCard = async (input: NotificationRaiseInput): Promise<string | null> => {
    const card = { text: `${input.kind}\n${input.title}\n${input.body}`, target: input.link?.target ?? null,
      checked: Array.isArray(input.payload?.checked) ? input.payload.checked as string[] : [],
      code: Array.isArray(input.payload?.items) && (input.payload.items as Array<{ code?: unknown }>).some((item) => item?.code === true) };
    // A sign-in, bot-check or handoff card waits until something shows the site's account; null means no list (no Vault or agent access off), which cannot be told apart (plan clipboard:1NF6u6gcCwtj).
    const vaultItems = async (owner: string, site: string) => {
      if (!options.vault) return null;
      const listed = await options.vault.agent.call({ owner, paneId: "nous", roomId: "", path: "list", body: { site }, traceId: "account-hold" }) as { items?: Array<{ fields?: string[]; card?: string }> };
      return Array.isArray(listed.items) ? listed.items : null;
    };
    // A card is listed for every site: it is no login there.
    const vaultLogins = async (owner: string, site: string) => (await vaultItems(owner, site))?.filter((item) => !item.card).length ?? null;
    const noAccount = await accountHold({ ...(mailContext ? { mail: (owner: string, site: string) => mailContext.site(owner, site) } : {}), signins: siteSigninsFor(store),
      ...(options.vault ? { vaultLogins: async (owner: string, site: string) => await vaultLogins(owner, site) ?? 1 } : {}) }, input.ownerUserId, card); // cannot be told: the card passes
    if (noAccount) return noAccount;
    // 7/11 REVIEW item 1: a bot check comes last, once every field is filled.
    const formFirst = botCheckHold(card);
    if (formFirst) return formFirst;
    const physical = physicalAskHold(card);
    if (physical) return physical;
    // A card answer's device is on the card (`payload.answer.form`, or `payload.back` since a "Failed" keeps it open; the ledger row's ref); read only for the "Failed" rows.
    let answered: ReturnType<typeof weekAnswers> | undefined;
    const weekAnswers = async () => Promise.all((await repository.listLedger(input.ownerUserId, new Date(Date.now() - 7 * 86_400_000).toISOString()))
      .map(async (row) => !row.ref || !row.source.startsWith("NEEDS_YOU:") || !FAILED_ANSWER.test(row.answer.trim()) ? row : { ...row,
        form: await Promise.resolve(options.notifications.get(input.ownerUserId, row.ref)).then((found) => (found?.payload.answer as { form?: string } | undefined)?.form ?? (found ? needsYouBack(found).at(-1)?.form : null) ?? null).catch(() => null) }));
    const fetchFirst = await phoneSliderHold(card, () => answered ??= weekAnswers());
    if (fetchFirst) return fetchFirst;
    const failedBefore = await failedRepeatHold(card, () => answered ??= weekAnswers());
    if (failedBefore) return failedBefore;
    const vpnFirst = vpnRouteHold(card);
    if (vpnFirst) return vpnFirst;
    // The card carries the agent's report file too (13/11: Jack's Cartesia steps were in it).
    const cardSteps = cardEntryStepsHold({ text: card.text, ...(typeof input.payload?.report === "string" ? { report: input.payload.report } : {}) });
    if (cardSteps) return cardSteps;
    // Operator rule 13/11 nous_msg:83c0acb8: focus only for a CAPTCHA the solver could not pass or data the agent cannot know (focus-need.ts).
    const notNeeded = await focusNeedHold({
      latestAttempt: async (paneId) => {
        const event = await store.findLatestAuditEvent?.({ action: CHALLENGE_ATTEMPT_ACTION, targetType: "pane", targetId: paneId });
        return event ? { ...event.metadata as Omit<ChallengeAttempt, "at">, at: event.createdAt } : null;
      },
      agentCards: (owner, paneId) => allNotifications(options.notifications.list, owner, { status: "ALL", source: "AGENT", kind: "NEEDS_YOU", paneId }), captchaHandoff: async (paneId) => openCaptchaHandoff(await store.listBrowserHandoffRequests(input.roomId ?? undefined), paneId),
      vaultCards: async (owner) => (await vaultItems(owner, ""))?.filter((item) => item.card).length ?? null }, input);
    if (notNeeded) return notNeeded;
    // A sign-in the Vault holds waits for the agent's fill and masked readout; no reset or recovery card while the stored sign-in works, unless the operator's order in `checked` overrides (nous_msg:fe72e061).
    const working = await workingSigninHold(siteSigninsFor(store), input.ownerUserId, card,
      async (site) => (await vaultItems(input.ownerUserId, site))?.some((item) => item.fields?.includes("OTP")) ?? null);
    if (working) return working;
    const readBack = await vaultReadBackHold({ signins: siteSigninsFor(store), vaultLogins }, input.ownerUserId, card);
    if (readBack) return readBack;
    const accounts = options.paneBrowserAccounts?.current; const listPages = options.browser?.listPages;
    if (!accounts || !listPages || !input.roomId || !input.paneId) return null;
    if ((await store.getControlActor(input.ownerUserId))?.role !== "ADMIN") return null;
    const page = (await withBrowserPage(input)).payload?.browserPage as NeedsYouBrowserPage | undefined;
    const pane = await Promise.resolve().then(() => store.getPane(page?.paneId ?? input.paneId!)).catch(() => null);
    if (!pane || !isBrowserPane(pane)) return null;
    // shortcut: a url: target is checked against the browser's active tab, not the tab showing that url; match by url if cards go wrong.
    const target = page ? page.target : input.link?.target;
    const session = await store.getActivePaneBrowserSession(pane.id);
    const held = Boolean(session && (await store.getActiveBrowserControlLease(session.sessionId) || await store.getActiveBrowserHandoffRequest(session.sessionId)));
    return signinCardRefusal({ accounts, listPages: (target) => listPages(target) }, input.ownerUserId, pane, target?.startsWith("tab:") ? target.slice(4) : null,
      `${input.title}\n${input.body}`, !held, makeSpaceId("trace"), { holderType: "AGENT", holderId: input.source === "NOUS" ? "nous" : `pane:${input.paneId}` });
  };
  const pageNotifications = { ...options.notifications, raise: async (input: Parameters<NotificationService["raise"]>[0], opts?: Parameters<NotificationService["raise"]>[1]) =>
    options.notifications.raise(await withBrowserPage(input), opts) };
  const away = createNousAway({ repository: awayRepository, notifications: pageNotifications,
    // Only plans carry a title: the note's first line is its name.
    saveNote: async (owner, title, text) => store.upsertClipboardItem({ ownerUserId: owner, source: "AGENT_NOTE", text: `${title}\n\n${text}` }),
    log: { warn: (details, message) => app.log.warn(details, message) } });
  // Pane reports (plan clipboard:ot6-jLKOWDNC): a turn's last answer is stored when the monitor sees the turn end, on every instance.
  const paneReportsRepository = databaseUrl ? PostgresPaneReportsRepository.fromConnectionString(databaseUrl) : new InMemoryPaneReportsRepository();
  const workUnits = createWorkUnits({ plans: (owner) => allPages((page) => store.listClipboardItems(owner, { source: "PLAN", includeCompleted: true, page, pageSize: 100 })), outcomes: (owner, since) => paneReportsRepository.outcomesSince(owner, since), ...(options.ops?.gatewayAdmin?.tokenReview ? { costs: async (from: string) => (await options.ops!.gatewayAdmin!.tokenReview!(from, new Date().toISOString())).projects } : {}), warn: (error) => app.log.warn({ err: error }, "Nous work units: read failed.") });
  const lastAnswer = options.activeSessionPids ? createPaneLastAnswer({ store, activeSessionPids: options.activeSessionPids }) : null;
  const reportRelaunch = paneBrowserRelaunch({ store, accounts: options.paneBrowserAccounts ?? { current: null }, log: (details, message) => app.log.warn(details, message),
    roomOwner: async (roomId) => ownerOf(await Promise.resolve(store.getRoom(roomId))) });
  // The newest report the pane's agent wrote about its work (not a turn end, todo or heartbeat): open work unless done or failed.
  const lastWorkReport = async (owner: string, paneId: string) => (await paneReportsRepository.list(owner, paneId))
    .find((report) => report.source === "AGENT" && !["TURN_END", "TODO", "HEARTBEAT"].includes(report.status)) ?? null;
  const codePageOpen = createCodePageOpen({ store, ...(options.browserAgents ? { agents: options.browserAgents } : {}) });
  const paneActivity = async (pane: Pane) => (await options.readActivity(pane.roomId)).details[pane.id];
  const paneReports = createPaneReports({ repository: paneReportsRepository, store, paneActivity, lastAnswer: async (pane) => lastAnswer ? lastAnswer(pane) : null,
    screen: async (pane) => (await options.inspectPane(pane)).text ?? null, log: { warn: (details, message) => app.log.warn(details, message) },
    notifications: pageNotifications, signinCard, asksOperator, pageLive: codePageOpen,
    planDone: async (owner, planId) => { const plan = await store.getClipboardItem(owner, planId); return Boolean(plan && !planOpen(plan)); },
    doneHold: async (owner, paneId) => otpSwapDoneHold(await siteSigninsFor(store)?.list(owner) ?? [], paneId), wrongReport: async (owner, pane, text) => pane.mode === "MAIL_COPILOT" && options.copilots.mail ? options.copilots.mail.wrongReport(owner, pane, text) : null,
    openCard: async (owner, dedupeKey) => (await options.notifications.list(owner, { status: "WAITING", source: "AGENT", dedupeKey, limit: 1 }))[0] ?? null,
    // The pane's copilot questions that no longer wait (RESOLVED or ACKED), each by its item id and the words it asked.
    answeredQuestions: async (owner, paneId) => (await allNotifications(options.notifications.list, owner, { status: "ALL", paneId }))
      .filter((item) => isCopilotQuestion(item) && (item.status === "RESOLVED" || item.status === "ACKED"))
      .flatMap((item) => { const id = copilotQuestionItemId(item); const ask = item.payload.ask as { question?: unknown } | undefined;
        return id ? [{ id, question: typeof ask?.question === "string" ? ask.question : item.body || item.title }] : []; }),
    onReport: (owner, report) => {
      // The pane's own report decides the scheduled task typed into it (task runs, plan clipboard:GA__W4qBxSPR).
      void Promise.resolve(store.noteTaskRunReport(owner, report)).catch((error) => app.log.warn({ err: error }, "A task run could not take a pane report."));
      // Pane watch (plan clipboard:MAongwnxq9Ro): a working report counts as a check; a done report ends an OK_WORKING verdict (pane-watch.ts).
      void paneWatch.reported(owner, report.roomId, report.paneId, report.status).catch(() => undefined);
      // A pane that finished comes to Nous at once (standing orders run within a minute).
      if (report.status === "DONE" || report.status === "FAILED" || report.status === "TURN_END") late.standing?.soon(owner);
      if (report.source === "AGENT") void reportNotice(owner, report).catch((error) => app.log.warn({ err: error }, "Nous could not take a pane report."));
      // Operator 21/11 18:05 WIB: a copilot's "relaunch Chrome" ask is done at once, not left as a needs-decision (browser-unresponsive.ts).
      if (options.paneBrowserAccounts) void relaunchOnReport({ store, relaunch: reportRelaunch }, report).catch((error) => app.log.warn({ err: error }, "A reported Chrome relaunch failed."));
      // Plan clipboard:JD8EbQgQdRls §3: a report on a request's plan is a progress line on that request's Thread (the Inbox's Updates and Requests tabs).
      if (report.planId) void Promise.resolve(store.getPane(report.paneId)).then((pane) => inbox.progress(owner, report, paneLabel(pane))).catch((error) => app.log.warn({ err: error }, "A pane report did not reach its request's thread."));
      publishBoard(report.roomId, report.paneId);
    } });
  // Nous's own alerts go through Away, which holds the ATTENTION ones while the operator is away.
  const nousNotifications = { ...options.notifications, raise: away.raise };
  // Billing is a local monthly report, cached a minute rather than re-aggregated on every world re-read.
  let tokenBudget: { expires: number; value: Awaited<ReturnType<typeof readNousTokens>>["budget"] } | null = null;
  const tokenHours = new Map<string, { expires: number; value: Awaited<ReturnType<typeof readNousTokens>>["lastHour"] }>();
  // What each subscription week left unused at its reset in the last `days`: one Gateway read of the Score's longest range every 10 minutes serves the Tokens line, the REVIEW and the Score.
  let lostRows: { expires: number; value: Promise<NousLostRow[] | null> } | null = null;
  const readLost = (days = 7): Promise<NousLostRow[] | null> => {
    const lostTokens = options.config.publicDistribution ? undefined : options.ops?.gatewayAdmin?.lostTokens;
    if (!lostTokens) return Promise.resolve(null);
    if (!lostRows || lostRows.expires <= Date.now()) {
      const since = Date.now() - NOUS_SCORE_PERIOD_DAYS["30d"] * 86_400_000;
      const day = (at: number) => new Date(at).toISOString().slice(0, 10);
      lostRows = { expires: Date.now() + 600_000, value: lostTokens(day(since), day(Date.now())).then((lost) => lost.windows.filter((row) => Date.parse(row.resetAt) >= since)).catch((error) => {
        app.log.warn({ err: error }, "Nous could not read the weeks lost at resets."); return null;
      }) };
    }
    return lostRows.value.then((rows) => rows && rows.filter((row) => Date.parse(row.resetAt) >= Date.now() - days * 86_400_000));
  };
  // The mode in force with its hysteresis and the losing weeks Nous was told of, kept in Nous's own notes (out of its world) so they survive API restarts.
  const heldNote = `${NOUS_TOKEN_NOTE_PREFIX}held`;
  const toldNote = `${NOUS_TOKEN_NOTE_PREFIX}told`;
  const noteJson = async (owner: string, key: string): Promise<unknown> => {
    try {
      const note = repository.getNote ? await repository.getNote(owner, key) : (await repository.listNotes(owner)).find((entry) => entry.key === key);
      return note?.text ? JSON.parse(note.text) : null;
    } catch { return null; }
  };
  const toldWeeks = new Map<string, string[]>();
  // Operator 5/11: a week that resets within a day with more than 15% free is told to Nous once, so its room gets work before it is lost.
  const tellLosingWeeks = async (owner: string, accounts: GatewayAccount[] | null) => {
    const losing = nousLosingWeeks(accounts, Date.now());
    if (!losing.length || !options.autonomous || !(await settings(owner)).enabled) return;
    const stored = toldWeeks.get(owner) ?? await noteJson(owner, toldNote);
    const told = Array.isArray(stored) ? stored.filter((key): key is string => typeof key === "string") : [];
    const fresh = losing.filter((week) => !told.includes(week.key));
    if (!fresh.length) return;
    const zone = ownerWorkingTimeZone(await store.getUserSettings(owner));
    const when = new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
    for (const week of fresh) {
      await late.service?.notice(owner, `losing-week:${week.key}`, `Use it or lose it: ${week.provider} ${week.name} has ${week.freePercent}% of its week free and resets ${when.format(new Date(week.resetAt))} ${zone}`
        + ` (in ${Math.max(1, Math.round((Date.parse(week.resetAt) - Date.now()) / 3_600_000))} h). Give that provider work now (panes on it, helpers, goal work); what is left at the reset is lost.`);
    }
    // A key ends in its reset hour: the ones past their reset are never asked again.
    const kept = [...told.filter((key) => Number(key.split(":").at(-1)) * 3_600_000 > Date.now()), ...fresh.map((week) => week.key)];
    toldWeeks.set(owner, kept);
    await repository.setNote(owner, toldNote, JSON.stringify(kept)).catch((error) => app.log.warn({ err: error }, "Nous could not keep the losing weeks it told."));
  };
  // Never awaited inside the token read: notice() reads the token mode, which waits for that same read. One at a time, so a week is told once.
  let telling: Promise<void> = Promise.resolve();
  const tellLosingWeeksAfter = (owner: string, accounts: GatewayAccount[] | null) => {
    telling = telling.then(() => tellLosingWeeks(owner, accounts)).catch((error) => app.log.warn({ err: error, owner }, "Nous could not tell the losing weeks."));
  };
  const tokenMonitor = createNousTokenMonitor({
    held: {
      load: async (owner) => {
        const held = await noteJson(owner, heldNote) as NousHeldMode | null;
        return held && ["NORMAL", "LOW", "CRITICAL"].includes(held.mode) && typeof held.since === "string" ? held : null;
      },
      save: (owner, held) => repository.setNote(owner, heldNote, JSON.stringify(held))
    },
    async read(owner) {
      const saved = await settings(owner);
      const config = saved.turboMode ? { ...saved.lowSpend, mode: "OFF" as const } : saved.lowSpend; // Turbo reads as Off: NORMAL, no inbox or helper cap, configured models
      const provider = nousProvider(saved);
      const refreshBudget = !tokenBudget || tokenBudget.expires <= Date.now();
      let hour = tokenHours.get(owner);
      if (!hour || hour.expires <= Date.now()) {
        const facts = await repository.listTurnFacts(owner, new Date(Date.now() - 3_600_000).toISOString()).catch(() => null);
        hour = { expires: Date.now() + 60_000, value: facts ? { costUsd: facts.reduce((sum, fact) => sum + (fact.costUsd ?? 0), 0), turns: facts.length, unpricedTurns: facts.filter((fact) => fact.costUsd === null).length } : null };
        tokenHours.set(owner, hour);
      }
      // A self-hosted install has no Space Gateway: its empty account list must read unknown (NORMAL), never "no room" (CRITICAL).
      const state = await readNousTokens({ admin: options.config.publicDistribution ? undefined : options.ops?.gatewayAdmin, profiles: options.claudeUsageProvider?.peek?.(),
        provider, settings: config, includeBudget: refreshBudget, budget: tokenBudget?.value, lastHour: hour.value, api: options.apiProviderAccountsProvider?.peek?.(),
        ...(provider === "space" ? { spaceProviders: (await readGatewayStatus())?.settings.providerOrder.filter((entry) => entry.enabled).flatMap((entry) => NOUS_SPACE_ROUTES[entry.route].provider ?? []) } : {}) });
      if (refreshBudget) tokenBudget = { expires: Date.now() + 60_000, value: state.budget };
      tellLosingWeeksAfter(owner, state.accounts);
      // Cached profile usage still informs conservation, but it no longer identifies the account that serves a turn.
      return { ...state, lost: await readLost(), geminiPanes: (await options.checkGeminiQuota?.().catch(() => null))?.allowed ?? null, serving: provider === "space" ? state.serving : provider === "claude" ? "Space Gateway pool (Claude subscription accounts only)" : `Space Gateway ${provider} pool`, servingAccountId: null };
    },
    async transition(owner, previous, state) {
      if (!options.autonomous || !(await settings(owner)).enabled) return;
      const line = `Low-spend mode changed ${previous} → ${state.mode}. ${renderNousTokenSummary(state, ownerWorkingTimeZone(await store.getUserSettings(owner)), Date.now(), { settings: await settings(owner) })}`;
      await late.service?.notice(owner, `token-mode:${state.since}`, line);
      // The goal loop stops in CRITICAL and resumes on the reset (plan clipboard:DR51jZJEB0j1).
      await late.service?.goalTick(owner).catch((error) => app.log.warn({ err: error, owner }, "Nous goal loop failed."));
      if (state.mode === "CRITICAL") await nousNotifications.raise({ ownerUserId: owner, roomId: null, paneId: null, source: "NOUS", kind: "LOW_SPEND_CRITICAL", severity: "INFO",
        title: "Nous is conserving tokens: CRITICAL", body: line, dedupeKey: "nous:low-spend:critical", link: { surface: "nous" }, payload: {}, telegram: false });
    }
  });
  const tokens = (owner: string) => tokenMonitor.read(owner);
  // Pace cap emergency: Nous opens Space Gateway's pace cap for some panes or all background work; only the instance that sends the gateway its list (stable) tells it, dev keeps the note to itself.
  const paceCapEmergency = createPaceCapEmergency({ notes: repository, push: () => options.priorityPanesJob ? pushPriorityPanes() : Promise.resolve() });
  const { providerCatalog, spaceRouter, readGatewayStatus } = createNousProviderRouting(options, () => [...settingsCache.values()].map((entry) => entry.value.bedrockDailyTokens));
  // The fallback (Settings, "none" by default) never names the turn's own model.
  const pickModel: ModelPicker = async (owner, reason, escalate, lane) => {
    const saved = await settings(owner);
    const state = await tokens(owner);
    const provider = nousProvider(saved);
    const choice = (lane && laneModel(saved, lane, provider)) || nousTokenModel(saved, reason, state.mode, escalate);
    // The Space provider checks its routes as it runs them, so an exhausted explicit route reaches the turn as a structured refusal.
    if (!options.runner && !options.config.publicDistribution && provider !== "space") await providerCatalog.validate({ provider, ...choice });
    const fallback = provider === "claude" && saved?.fallbackModel && saved.fallbackModel !== "none" && saved.fallbackModel !== choice.model ? saved.fallbackModel : null;
    return { ...choice, provider, fallbackModel: fallback, ...(provider === "space" && state.noRoom?.length ? { noRoom: state.noRoom } : {}) };
  };
  const backend = nousTurnBackend({ ...options, log: (details, message) => app.log.warn(details, message) });
  const runner = options.runner ?? turnRunner(options, backend, pickModel, async (owner) => (await settings(owner)).shell, async (owner) => (await settings(owner)).neverRefuse, spaceRouter);
  // Standing orders (operator orders 2026-10-21): where each finished pane's close-out stands.
  const nousDb = databaseUrl ? createNousDb({ pool: nousDbPool(databaseUrl) }) : null;
  nousDb?.grantReader().catch((error: Error) => console.error(`[nous-db] ${NOUS_DB_READER} grants: ${error.message}`));
  const closeouts = databaseUrl ? PostgresNousPaneCloseoutsRepository.fromConnectionString(databaseUrl) : new InMemoryNousPaneCloseoutsRepository();

  const settingsCache = new Map<string, { value: NousSettings; expires: number }>();
  // The oll4.com funding tab is gone (operator 7/11, nous_msg:e9c06cd838de45f4bccda467): installed Nous apps hide it only when told it is off.
  const withoutFunding = (value: NousSettings): NousSettings => ({ ...value, dockTabs: { ...value.dockTabs, funding: false } });
  async function settings(owner: string): Promise<NousSettings> {
    const cached = settingsCache.get(owner);
    if (cached && cached.expires > Date.now()) return cached.value;
    const stored = (await store.getUserSettings(owner)).nous ?? {};
    const value = withoutFunding(nousSettingsWithProvider(nousSettingsSchema.parse(options.config.publicDistribution ? withNousPublicDefaults(stored as Record<string, unknown>) : stored)));
    settingsCache.set(owner, { value, expires: Date.now() + SETTINGS_CACHE_MS });
    return value;
  }

  const hostSwap = options.hostSwap ?? createHostSwap({ collectorConfig: options.config.monitoringCollector, hostSelector: options.config.loadHostSelector });
  const serverLoad = options.health ? createServerLoad({ health: options.health, hostSwap, paneRoots: paneRootsFrom(store, options.sessionPids ?? (async () => new Map())) }) : null;
  // Rooms the operator switched "Nous off" (rooms dock, 22/11) stay out of everything Nous reads and every tool it acts with.
  const liveRooms = async (owner: string) => (await store.listRooms(owner)).filter(nousSeesRoom);
  const hiddenPlans = (owner: string, latest: PaneReport[]) => hiddenRoomPlans({ rooms: async () => await store.listRooms(owner), panes: async (roomId) => await store.listPanes(roomId), planReports: () => paneReports.latestPlans(owner) }, latest);
  // The owner's rooms' monitor events since `since`, deleted rooms included (a deleted room takes its waits with it); rooms Nous does not see (nousSeesRoom) stay out.
  const ownerWaitEvents = async (owner: string, since: string) => {
    const hidden = new Set((await store.listRooms(owner)).filter((room) => !nousSeesRoom(room)).map((room) => room.id));
    return (await options.monitorEvents!.listOwnerEvents(owner, since)).filter((event) => !hidden.has(event.roomId));
  };
  // Token usage by process and provider for the dock's Quotas view, Nous's world and space_token_usage (plan clipboard:qH5emwVaV6yO).
  const projectUsage = options.config.publicDistribution ? undefined : options.ops?.gatewayAdmin?.projectUsage;
  // The workbench's web (plan clipboard:GZNzxm7FNwjM); a quota refusal waits for the Codex pool's return, and the world names it meanwhile.
  const web = createNousWeb({ search: searchWebThroughGateway, fallbackSearch: searchWebThroughPool, readBlocked: readThroughSharpSearch, self: { selfPort: options.config.port, instance: options.config.instance, publicDistribution: options.config.publicDistribution }, ...(options.ops?.gatewayAdmin
    ? { searchBackAt: async () => poolBackAt((await options.ops!.gatewayAdmin!.listAccounts()).data, "CODEX", Date.now()) } : {}) });
  const tokenUsageRead = projectUsage ? async (owner: string, period: TokenUsagePeriod, provider?: string) => tokenUsageBreakdown({ projectUsage,
    turns: (who, since) => repository.listTurnFacts(who, since),
    pane: async (paneId) => {
      const pane = await Promise.resolve(store.getPane(paneId)).catch(() => null);
      if (!pane) return null;
      const room = await Promise.resolve(store.getRoom(pane.roomId)).catch(() => null);
      return { room: room?.name ?? null, title: pane.paneName ?? pane.title, mode: pane.mode };
    }, apiKeys: async () => (await options.ops!.gatewayAdmin!.listApiKeys()).data }, owner, period, ownerWorkingTimeZone(await store.getUserSettings(owner)), Date.now(), provider) : undefined;
  const tokenUsage = tokenUsageRead ? cachedTokenUsage(tokenUsageRead) : undefined;
  // The world reads it every turn: refreshed once five minutes old while the turn takes the last answer, so only the first turn waits on two weeks of request logs.
  const tokenUsageForWorld = tokenUsageRead ? cachedTokenUsage(tokenUsageRead, 300_000, undefined, true) : undefined;
  const tokenUsageWorld = tokenUsageForWorld ? async (owner: string) => {
    const [day, week] = await Promise.all([tokenUsageForWorld(owner, "day"), tokenUsageForWorld(owner, "week")]);
    return tokenUsageWorldLines(day, week);
  } : undefined;
  const queues = options.queues ?? (async () => Promise.all(([["stable", defaultReleasesOptions.stableQueueRoot], ["dev", defaultReleasesOptions.devQueueRoot]] as const)
    .map(async ([name, root]) => ({ name, report: await readDeployQueue(root).catch(() => null) }))));
  const holdsMonitor = createPlanHoldsMonitor();
  /** Server-wide holds (plan map, operator request 2026-10-25): what stops every plan now, from what Nous already reads. */
  async function collectGlobalHolds(owner: string, executions: ManagedPlanExecution[], server: NousLoadState | null): Promise<NousGlobalHold[]> {
    const holds: NousGlobalHold[] = [];
    const [allowed, running, token, reports] = await Promise.all([settings(owner).catch(() => null),
      late.service ? late.service.active(owner).catch(() => true) : true, tokens(owner).catch(() => null), queues().catch(() => [])]);
    if (allowed && !allowed.enabled) holds.push({ kind: "NOUS_OFF", text: "Nous is off (\"Work on my behalf\"): no plan is driven, nudged or answered.", since: null });
    else if (allowed && !running) holds.push({ kind: "MODEL_PAUSED", text: "Nous's model is paused after a failure: its inbox and standing turns wait.", since: null });
    if (token && token.mode !== "NORMAL") holds.push({ kind: "LOW_SPEND", text: token.mode === "LOW"
      // 13/11 (15:42 UTC Nous read the old "stalled plans are not nudged" as "LOW forbids looking at stalled plans"): LOW holds only the avoided pools.
      ? "Low-spend mode LOW: plans on an avoided pool wait, helpers are limited to one; every other pool keeps its work moving."
      : `Low-spend mode ${token.mode}: stalled plans are not nudged and helpers are limited.`, since: token.since });
    for (const { name, report } of reports) {
      if (!report?.available) continue;
      if (report.paused) holds.push({ kind: "QUEUE_PAUSED", text: `The ${name} merge queue is paused (${report.paused.reason}): nothing deploys.`, since: report.paused.at });
      else if (!report.daemonRunning) holds.push({ kind: "QUEUE_DOWN", text: `The ${name} merge queue's daemon is not running: tickets wait.`, since: null });
    }
    if (options.planControllerRunning === false && executions.length) holds.push({ kind: "PLAN_CONTROLLER_OFF", text: "The managed-plan controller is off on this instance: managed plan executions do not advance.", since: null });
    if (server?.level === "OVERLOADED") holds.push({ kind: "OVERLOADED", text: `The server is OVERLOADED (${server.reasons.join(", ")}, past 90%): new work waits until the host's swap is back under it.`, since: null });
    return holds;
  }
  const worldWrites = new Map<string, Promise<void>>();
  /** The plan map of the owner's open plans; one inbox line per hold or overdue transition while Nous runs here. */
  async function planMapOf(owner: string, plans: ClipboardItem[], given: { executions?: ManagedPlanExecution[]; server?: NousLoadState | null } = {}): Promise<PlanMap> {
    const executions = given.executions ?? await Promise.resolve(store.planExecutions.listActive()).catch(() => []);
    const server = given.server !== undefined ? given.server : serverLoad ? await serverLoad.read().catch(() => null) : null;
    const [holds, latest, planReports] = await Promise.all([collectGlobalHolds(owner, executions, server), summaries.latest(owner).catch(() => ({ any: [] })), paneReports.latestPlans(owner).catch(() => [])]);
    const map = buildPlanMap({ plans, executions, summaries: latest.any, reports: planReports, holds, now: new Date() });
    // Turns reading the plans and the Score find each plan waiting on the operator with its Needs you item; the world never waits on these writes (the minutely sync catches up), one sync per owner at a time.
    backgroundOnce(worldWrites, owner, () => planNeedsYou.sync(owner), (error) => warn(error, "Plan Needs you sync failed."));
    if (options.autonomous && (await settings(owner).catch(() => null))?.enabled) {
      const zone = ownerWorkingTimeZone(await Promise.resolve(store.getUserSettings(owner)).catch(() => null));
      const items = holdsMonitor.observe(owner, map, zone);
      void (async () => { for (const item of items) await late.service?.notice(owner, item.key, item.line).catch(() => undefined); })();
    }
    return map;
  }
  async function ownerPanes(owner: string, mode: Pane["mode"]): Promise<Pane[]> {
    const panes = await Promise.all((await liveRooms(owner)).map((room) => Promise.resolve(store.listPanes(room.id))));
    return panes.flat().filter((pane) => pane.mode === mode && !pane.isClosed);
  }

  /** HH:MM in the owner's working time zone. */
  async function ownerClock(owner: string): Promise<(iso: string) => string> {
    const zone = ownerWorkingTimeZone(await Promise.resolve(store.getUserSettings(owner)).catch(() => null));
    const hhmm = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    return (iso: string) => hhmm.format(new Date(iso));
  }

  // Space Memory is shared by every owner and read by the app's one bridge (a 2nd reader held ~100 MB, Π12): pinned facts every 5 min at most.
  let factsCache: { at: number; facts: OperatorFact[] } | null = null;
  const memoryMonthly = options.config.spaceMemoryMonthlyPath ?? null;
  let monthlyCache: { at: number; entries: MemoryEntryLite[] } | null = null;
  const copilotWindow = createCopilotWindows(); const monthlyEntries = async () => {
    if (!monthlyCache || monthlyCache.at < Date.now() - 60_000) monthlyCache = { at: Date.now(), entries: await readMemoryEntries(memoryMonthly!).catch(() => monthlyCache?.entries ?? []) };
    return monthlyCache.entries;
  };
  // CPU report 12/11: the memory parsed and folded in slices at startup, not inside the first turn's recall. Its own read leaves monthlyCache unset.
  if (memoryMonthly) void readMemoryEntries(memoryMonthly).then(warmRecall).catch(() => {});
  // R65: the entries with their card stems, stemmed again only when the memory changed (a card's check reads every entry).
  let cardMemoryCache: { memory: MemoryEntryLite[]; entries: ReturnType<typeof cardMemoryEntries> } | null = null;
  const cardMemory = async () => {
    const memory = await monthlyEntries();
    if (cardMemoryCache?.memory !== memory) cardMemoryCache = { memory, entries: cardMemoryEntries(memory) };
    return cardMemoryCache.entries;
  };
  // Notes housekeeping (plan clipboard:bTm-5PGrt9po U5): old turn logs move into daily archive files before they leave the notes.
  const notesArchive = createNotesArchive({ root: join(dirname(options.config.browserEvidenceArtifactRoot ?? `${SPACE_INSTALL_ROOT}/var/artifacts`), "nous-notes-archive"),
    remove: (owner, key) => repository.setNote(owner, key, null), warn: (error) => app.log.warn({ err: error }, "Nous notes archive write failed."),
    clipboard: {
      list: async (owner) => {
        const records = [];
        for (let page = 1; ; page += 1) {
          const result = await store.listClipboardItems(owner, { source: "AGENT_NOTE", q: "Nous: notes archive", page, pageSize: 100 });
          records.push(...result.items);
          if (!result.items.length || records.length >= result.total) return records;
        }
      },
      remove: (owner, id) => Promise.resolve(store.deleteClipboardItem(owner, id))
    } });

  /** D (plan clipboard:ZWJJdBgHm64Z): the Requests tab's In progress count kept at the operator's 09:00 and 21:00 (one note). */
  const SWEEP_PROGRESS_NOTE = `${REQUEST_DONE_NOTE_PREFIX}sweep-progress`;
  const sweepProgress = (notes: NousNote[]): Array<{ day: string; slot: string; count: number; at: string }> => {
    try { const value = JSON.parse(notes.find((note) => note.key === SWEEP_PROGRESS_NOTE)?.text ?? "[]") as unknown; return Array.isArray(value) ? value : []; } catch { return []; }
  };
  /** The oldest text waiting for each of the owner's panes: Nous's held queue and Space Control's after-turn prompts. */
  const queueRecords = async (owner: string) => {
    const control = options.controlRepository;
    return control ? (await Promise.all([["schedule", ["SCHEDULED", "RUNNING"]], ["nous_held", ["HELD"]]].map(([kind, statuses]) =>
      control.listActive ? control.listActive(kind as "schedule", statuses as string[]) : control.list(kind as "schedule", owner)))).flat() : [];
  };
  async function queuedOf(owner: string): Promise<Map<string, QueuedText>> {
    return queuedTexts(await queueRecords(owner), owner);
  }
  /** R35-1: CLI panes whose screen and CLI state stood still 30 minutes on a spinner or with a text waiting (paneHeartbeats samples them). */
  const stuckPanes = createStuckPanes();
  /** The open operator requests (request-done.ts's notes), the operator's words, each request pane's state and the oldest text waiting for it. */
  async function requestWaits(owner: string, notes: NousNote[]): Promise<RequestWaits & { requests: WaitingRequest[]; now: number }> {
    const now = Date.now();
    const requests = waitingRequestsOf(notes);
    const paneIds = [...new Set(requests.flatMap((request) => request.pane ? [request.pane] : []))];
    const words = new Map(requests.some((request) => request.messageId) ? (await repository.listMessages(owner, 200, 0).catch(() => []))
      .filter((message) => message.kind === "OPERATOR").map((message) => [message.id, message.content] as const) : []);
    const panes = new Map<string, WaitingPane>();
    for (const paneId of paneIds) {
      const pane = await Promise.resolve().then(() => store.getPane(paneId)).catch(() => null);
      if (!pane || pane.isClosed) continue;
      const [room, sample, [report]] = await Promise.all([Promise.resolve().then(() => store.getRoom(pane.roomId)).catch(() => null), options.readActivity(pane.roomId).catch(() => null), paneReports.list(owner, paneId, 1).catch(() => [])]);
      panes.set(paneId, { label: `${room?.name ?? pane.roomId}/${paneLabel(pane)}`, status: sample?.activity[paneId] ?? "unknown", since: sample?.details[paneId]?.since ?? null, work: report ?? null });
    }
    const queued = panes.size ? await queuedOf(owner) : new Map<string, QueuedText>();
    return { requests, now, words: (id) => words.get(id) ?? null, pane: (id) => panes.get(id) ?? null, queued: (id) => queued.get(id) ?? null };
  }
  // One urgent line per request whose text waits behind a busy pane; Nous judges where it goes (operator 15/12: Space moves no work itself).
  const requestWaitAlerts = createRequestWaitAlerts({ notice: (owner, key, line, items) => service.notice(owner, key, line, undefined, { soonMs: 5_000, items }),
    waits: async (owner) => { const notes = await repository.listNotes(owner); return openRequestsOf(notes).length ? requestWaits(owner, notes) : null; } });

  async function world(owner: string, reason?: NousTurnReason | "HELPER", modelChoice?: NousSelectedModel, lean = false, query = "", budget?: number): Promise<{ text: string; overview: NousOverview; sections: PromptPart[] }> {
    // Every turn keeps the lesson index current in the background (a new or changed lesson gets its vector; nothing to do is cheap).
    void lessons.sync(owner);
    // Milliseconds from the start at which each read or step ended, logged when the world takes 1 s or more (`nous_world.steps`, like the pane board's `nous_board.steps`).
    const startedAt = performance.now();
    const steps: Record<string, number> = {};
    const mark = (name: string) => { steps[name] = Math.round(performance.now() - startedAt); };
    const timed = <T>(name: string, read: Promise<T>) => read.finally(() => mark(name));
    const logSteps = () => {
      const totalMs = Math.round(performance.now() - startedAt);
      if (totalMs >= 1_000) app.log.info({ event: "nous_world.steps", reason: reason ?? null, lean, totalMs, steps }, "Slow Nous world steps");
    };
    const rooms = await timed("rooms", liveRooms(owner));
    const userSettingsPromise = Promise.resolve(store.getUserSettings(owner));
    const [samples, notifications, unfinished, open, running, trains, decisions, notes, server, userSettings, clock, heldLine, reports, planReports, allowed, tokenState, goalsText, utilization, executions, parkedItems, watchRows, clockOf, notDonePage, tokenUsageLine] = await Promise.all([
      timed("activity", Promise.all(rooms.map(async (room) => {
        const read = options.readActivity(room.id);
        return { room, sample: await (reason === "OPERATOR" ? within(read, NOUS_OPERATOR_ACTIVITY_WAIT_MS) : read).catch(() => null) };
      }))),
      // A needs-you card the operator opened (READ) still waits on them; aboveInfo and excludeSource filter in SQL so thousands of INFO mail rows stay unread.
      timed("notifications", allNotifications(options.notifications.list, owner, { status: "WAITING", aboveInfo: true, excludeSource: "NOUS" }).then((items) => items.filter(waitsOnOperator))),
      timed("plans", allPages((page) => store.listClipboardItems(owner, { source: "PLAN", unfinished: true, page, pageSize: 100 }))),
      timed("tasksOpen", allPages((page) => store.listTaskItems(owner, { status: "OPEN", page, pageSize: 100 }))),
      timed("tasksRunning", allPages((page) => store.listTaskItems(owner, { status: "RUNNING", page, pageSize: 100 }))),
      timed("trains", options.releaseTrain({ op: "status", product: "run-spaceapp" }, { roomId: "", pane: null, paneSelf: false }).catch(() => "The release trains could not be read now.")),
      timed("decisions", repository.listDecisions(owner, { statuses: ["OPEN"] })),
      timed("notes", repository.listNotes(owner)),
      serverLoad ? timed("server", serverLoad.read().catch(() => null)) : null,
      userSettingsPromise.catch(() => null),
      // First line: the operator's local time and whether it is their night (plan clipboard:9XSwTPyxXP1W).
      timed("clock", userSettingsPromise.then(async (user) => [ownerTimeHeader(await ownerQuietNow(user, owner)), await ownerClockLine(store, owner), appointmentHoursRule(ownerAppointmentHours(user)),
        operatorLanguageRule(chosenAgentLanguageOf(user))].filter(Boolean).join("\n")).catch(() => null)),
      held ? timed("held", held.summary(owner).catch(() => null)) : null,
      timed("reports", paneReports.latest(owner).catch(() => [])),
      timed("planReports", paneReports.latestPlans(owner).catch(() => [])),
      timed("settings", settings(owner).catch(() => null)), timed("tokens", tokens(owner)),
      timed("goals", goals.worldText(owner).catch(() => "")),
      timed("load", load.summary(owner).catch(() => null)),
      Promise.resolve(store.planExecutions.listActive()).catch(() => []),
      timed("parked", allPages((page) => store.listClipboardItems(owner, { source: "PLAN", parked: true, page, pageSize: 100 })).catch(() => [])),
      timed("watch", paneWatch.list(owner).catch(() => [])),
      ownerClock(owner),
      timed("requests", nousRequests.page(owner, { status: "NOT_DONE", limit: 0 }).catch(() => null)),
      tokenUsageWorld ? timed("tokenUsage", tokenUsageWorld(owner).catch(() => null)) : null
    ]);
    // The world reads open plans; closed ones with work left go to the dock's Plans view (nous_msg:8076f33e) and, counted, to their own section (nous_msg:3e844b3c).
    const plans = unfinished.filter((plan) => !plan.isCompleted);
    // Operator 22/11 («δεν εχουν φυγει»): a plan closed at 100% is not work left, whatever its steps or park say.
    const closedPlans = unfinished.filter((plan) => plan.isCompleted && plan.progressPercentage < 100);
    const zone = ownerWorkingTimeZone(userSettings);
    const parkedText = renderParkedPlans(parkedItems, zone) ?? "", closedText = renderClosedWithWork(closedPlans);
    const paneNames = new Map(samples.flatMap(({ sample }) => (sample?.data ?? []).filter((pane) => !pane.isClosed).map((pane) => [pane.id, paneLabel(pane)] as const)));
    const claudePanes = samples.flatMap(({ sample }) => sample?.data ?? []).filter((pane) => !pane.isClosed && pane.terminalRuntimeId === "cli:claude");
    const [mapAndActivity, archived, factsList, cards, accountPairs, waits] = await Promise.all([
      timed("planMap", planMapOf(owner, plans, { executions, server })).then(async (map) => {
        const activity = renderNousPlanActivity(await timed("planActivity", nousPlanActivity({ owner, plans, samples, marks: planMarks, reports, stalledHours: allowed?.standingOrders.stalledAfterHours,
          elsewhere: await hiddenPlans(owner, reports), executions, held: (planId) => stalledHold(map, planId), hardHold: map.holds.some((hold) => HARD_HOLDS.has(hold.kind)) }).catch(() => [])));
        return { map, activity };
      }),
      notesArchive.run(owner, notes).catch((error) => { app.log.warn({ err: error }, "Nous notes archive failed."); return new Set<string>(); }),
      // The operator's facts and rules from Space Memory, every turn without a recall (plan clipboard:bTm-5PGrt9po U2).
      timed("facts", (async () => {
        if (memoryMonthly && (!factsCache || factsCache.at < Date.now() - 300_000)) {
          factsCache = { at: Date.now(), facts: await readOperatorFacts(memoryMonthly).catch(() => factsCache?.facts ?? []) };
        }
        return factsCache?.facts ?? [];
      })()),
      // The operator's cards (plan clipboard:8FfXWclYUfOH): a card whose pane is gone is resolved, only when every room could be read.
      timed("cards", (async () => {
        if (samples.every(({ sample }) => sample)) await paneNotices.reconcile(owner, new Set(paneNames.keys())).catch(() => 0);
        return paneNotices.summary(owner, { room: (id) => rooms.find((room) => room.id === id)?.name ?? null, pane: (id) => (id && paneNames.get(id)) || null }).catch(() => "");
      })()),
      // R13-13 (operator 29/10 13:23 WIB: 9 Claude panes ran on the direct account and Nous never saw it): each Claude pane's account, when direct.
      timed("accounts", Promise.all(claudePanes.map(async (pane) => {
        const account = await claudeAccount(pane.id);
        return account && account !== CLAUDE_GATEWAY_PROFILE ? [pane.id, `${account} (direct)`] as const : null;
      }))),
      // Operator 31/10 «Αργείς»: the requests reported PENDING, with the pane doing each and its state, right under the goals.
      requestWaits(owner, notes)
    ]);
    const { map, activity } = mapAndActivity;
    const keptBy = new Map([...running, ...open].filter((task) => task.schedule && task.paneId).map((task) => [task.paneId!, task.title]));
    const operatorFacts = renderOperatorFacts(factsList, query, retrievedSectionChars(reason, budget));
    const muted = mutes.list(owner).map(([roomId, mute]) => `- ${rooms.find((room) => room.id === roomId)?.name ?? roomId} until ${mute.until.slice(0, 16)} UTC: ${mute.reason}`);
    const reportByPane = new Map(reports.map((report) => [report.paneId, report]));
    const reportByPlan = new Map(planReports.map((report) => [report.planId, report]));
    const working = new Map(samples.flatMap(({ sample }) => (sample?.data ?? []).filter((pane) => pane.mode === "TERMINAL" && sample!.activity[pane.id] === "working")
      .map((pane) => [pane.id, { since: sample!.details[pane.id]?.since ?? null }] as const)));
    const watch = paneWatchEntries(samples, watchRows, Date.now());
    const changedAt = new Map((await paneWatchRows.list(owner).catch(() => [])).map((row) => [row.paneId, row.changedAt]));
    const watchByPane = new Map(watch.map((entry) => [entry.pane.id, entry]));
    const accounts = new Map<string, string>();
    for (const pair of accountPairs) if (pair) accounts.set(pair[0], pair[1]);
    // Slice 22: the panes on a pool the provider advice marks "avoid (no room now)", the pool space_send_to_pane reads (livePools), before the call.
    const empty = tokenState ? noRoomPools(nousProviderRooms(tokenState.accounts, tokenState.api ?? null, Date.now(), tokenState.geminiPanes)) : [];
    const noRoom = new Map(empty.length ? samples.flatMap(({ sample }) => (sample?.data ?? []).flatMap((pane) => {
      const pool = empty.find((room) => room.key === quotaPool(pane.terminalRuntimeId, (pane.terminalRuntimeId === "cli:gemini" ? sample!.details[pane.id]?.modelId : null) ?? pane.modelId));
      return pool ? [[pane.id, `${pool.name} has no room now: Space refuses prompts to it`] as const] : [];
    })) : []);
    const notDone = notDonePage?.counts.NOT_DONE ?? 0;
    const requestsWaiting = renderRequestsWaiting(waits.requests, waits, waits.now, notDone);
    const worldSections = renderNousWorldSections({ rooms: samples, notifications, plans, tasks: [...running, ...open], trains, decisions, query, notes: notes.filter((note) => !archived.has(note.key) && !note.key.startsWith(REQUEST_DONE_NOTE_PREFIX) && !note.key.startsWith(NOUS_TOKEN_NOTE_PREFIX) && note.key !== NOUS_SCORE_RESET_NOTE && note.key !== LEFT_ITEMS_NOTE && note.key !== PROGRAM_DUE_NOTE),
      notesMatchedOnly: reason === "INBOX" || reason === "STANDING" || reason === "DECISION" || reason === "HEARTBEAT", notesByReference: reason === "INBOX", sectionChars: retrievedSectionChars(reason, budget),
      now: new Date().toISOString(), server, utilization: [utilization ? renderNousUtilization(utilization, tokenState ? quotaLimit(nousProviderRooms(tokenState.accounts, tokenState.api ?? null, Date.now())) : null, ((view) => view && workUnitsWorldLine(view))(workUnits.view(owner))) : null, scoreText(owner), score.leversText(owner), marketing?.line(owner),
        tokenUsageLine].filter(Boolean).join("\n") || null, held: heldLine, operatorFacts, goals: goalsText, requestsWaiting, placement: placementLine(allowed?.panePlacement, samples.flatMap(({ room, sample }) => sample ? [{ room, open: sample.data.length }] : [])),
      ...(allowed ? { allowances: { promote: allowed.mayPromote, warm: allowed.mayApproveWarm, securityHotfix: allowed.maySecurityHotfix, send: allowed.maySend, deleteOwn: allowed.mayDeleteOwn, publish: allowed.mayPublish, restartHosts: allowed.mayRestartHosts, cleanSystem: allowed.mayCleanSystem } } : {}),
      paneChecked: (paneId) => paneCheckedText(watchByPane.get(paneId), clockOf), panesNotChecked: renderPanesNotChecked(watch, clockOf),
      paneReport: (paneId) => { const entry = watchByPane.get(paneId), report = reportByPane.get(paneId); return [paneReportLine(report, clockOf, working.get(paneId)), entry && paneVerdictHint(entry.pane, entry.state ?? undefined, report, Date.now(), operatorCloseHold(entry.pane, allowed?.standingOrders.closeOperatorPanes ?? false, false, samples.find((item) => item.room.id === entry.room.id)?.sample?.details[paneId]?.since ?? null, Date.now(), browserIdleMinutes(userSettings) * 60_000))].filter(Boolean).join(" · ") || null; },
      planReport: (planId) => planReportLine(reportByPlan.get(planId), clockOf), planActivity: activity, planMap: renderPlanMap(map, zone),
      keptOpenForTask: (paneId) => keptBy.get(paneId) ?? null, paneAccount: (paneId) => accounts.get(paneId) ?? null, paneNoRoom: (paneId) => noRoom.get(paneId) ?? null,
      paneBriefs: (paneId) => { const waiting = briefWatch.waiting(paneId); return waiting ? `${briefsWaitingText(waiting)}, idle at its prompt` : null; },
      paneStuck: (paneId) => stuckPanes.get(paneId)?.line ?? null });
    mark("sections");
    const mutedText = muted.length ? ["## Muted rooms (their finished and waiting panes do not wake you)", ...muted].join("\n") : "";
    const text = [worldSections.filter((part) => part.name !== PANES_SHORT).map((part) => part.text).join("\n"), parkedText, closedText, cards, mutedText].filter(Boolean).join("\n\n");
    const roomName = new Map(rooms.map((room) => [room.id, room.name]));
    const unreadRooms = new Set(samples.filter(({ sample }) => !sample).map(({ room }) => room.id));
    const planRow = (plan: ClipboardItem) => {
      const node = map.nodes.get(plan.id);
      // A plan keeps its pane's old name after the pane closes or is deleted: name only an open pane, by its name now.
      const pane = (plan.paneId && paneNames.get(plan.paneId)) || (plan.roomId && unreadRooms.has(plan.roomId) ? plan.paneTitle : null);
      return { id: plan.id, title: plan.title ?? oneLine(plan.text, 80), progress: plan.progressPercentage, status: plan.executionStatus,
        room: plan.roomId ? roomName.get(plan.roomId) ?? null : null, pane, paneId: pane ? plan.paneId ?? null : null, paneClosed: !pane && Boolean(plan.paneId || plan.paneTitle), nextStep: nextPlanStep(plan),
        active: Boolean(plan.paneId && working.has(plan.paneId)),
        ...(node ? { level: node.level, dependsOn: node.dependsOn, dueAt: node.dueAt, overdue: node.overdue, hold: node.hold } : {}),
        ...(planIsParked(plan) ? { parked: { reason: plan.parked.reason, met: plan.parked.conditions.filter((entry) => entry.state === "MET").length, total: plan.parked.conditions.length,
          conditions: plan.parked.conditions.map((entry) => ({ who: entry.who, what: entry.what, at: entry.check.kind === "DATE" ? entry.check.at : null, state: entry.state, metAt: entry.metAt })) } } : {}) };
    };
    const overview: NousOverview = {
      plans: plans.map(planRow), closedPlans: closedPlans.map(planRow),
      planHolds: { holds: map.holds, unblockFirst: map.unblockFirst, dates: map.dates },
      needsHands: notifications.filter(needsYou)
        .map((item) => ({ id: item.id, source: item.source, title: item.title, room: item.roomId ? roomName.get(item.roomId) ?? null : null })),
      trains,
      planMap: notes.find((note) => note.key === "plan-map")?.text ?? null,
      live: nousLiveCounts(samples),
      panes: paneWatchOverview(watch).map((card) => {
        const report = reportByPane.get(card.paneId);
        return { ...card, changedAt: changedAt.get(card.paneId) ?? null, report: report ? { at: report.at, status: report.status, source: report.source, summary: report.summary } : null };
      })
    };
    // Token policy leads; the operator's working time and zone still precede the rest of the world.
    const emergency = await paceCapEmergency.active(owner).catch(() => null);
    const tokenText = (allowed?.turboMode ? `${nousTurboText(allowed.turboSince, zone, turboWorkLine(workUnits.cached(owner) ?? [], allowed.turboSince))}\n` : "") + renderNousTokenSummary(tokenState, zone, Date.now(), allowed ? { settings: allowed, reason, choice: modelChoice } : undefined)
      + (emergency ? `\n${paceCapEmergencyText(emergency, zone)}` : "");
    // R20-tok-4: a goal turn reads its goal, the operator's rules and the plan map, not the whole world; space_world brings the rest when the goal needs it.
    const lead: PromptPart[] = [{ name: "Tokens", text: tokenText, rank: null }, { name: "Operator's time", text: clock ?? "", rank: null }];
    if (lean) {
      const sections: PromptPart[] = [...lead, { name: "Operator facts and rules", text: operatorFacts, rank: null, readWith: "space_memory_recall {\"query\": …} finds any of them by its words" },
        // Token audit 30/11 (goal 5acd171d): parked plans about its goal only. Operator 17/12: it sees who does what before it sends or opens a pane.
        ...worldSections.filter((part) => part.name === "Rooms and panes"), ...planMapParts(renderPlanMap(map, zone), 6), { name: "Parked plans", text: parkedText, rank: 6, entries: true }, { name: "What this goal turn sees", text: NOUS_GOAL_WORLD_NOTE, rank: null }];
      logSteps();
      return { text: sections.map((part) => part.text).filter(Boolean).join("\n\n"), overview, sections };
    }
    const sharedText = await sharedMemory.world(owner, query, retrievedSectionChars(reason, budget)).catch(() => "# Shared Nous memory\nShared memory is unavailable now.");
    mark("shared");
    const peersText = renderPeers(await instanceLinksFor(store)?.peers(owner).catch(() => []) ?? []);
    logSteps();
    const sections: PromptPart[] = [...lead, { name: "Shared Nous memory", text: sharedText, rank: 7, entries: true, readWith: "space_shared_memory_read" }, ...worldSections,
      // Parked plans are Standing orders work; an inbox turn keeps only those about its lines, which rarely match (goal 5acd171d).
      { name: "Parked plans", text: parkedText, rank: 6, entries: reason === "INBOX" }, { name: "Closed plans with work left", text: closedText, rank: 6 }, { name: "Your cards for the operator", text: cards, rank: 8 }, { name: "Muted rooms", text: mutedText, rank: 4 },
      { name: "Linked SpaceApps", text: peersText, rank: 5, entries: true, readWith: "space_instances lists them; space_remote reads one now" }];
    return { text: [tokenText, clock, sharedText, text, peersText].filter(Boolean).join("\n\n"), overview, sections };
  }

  /** The action of a decision the operator approved; the server runs exactly this, as the operator. `retry`: re-run on that approval (approved-pane-delivery.ts). */
  async function executeAction(decision: NousDecision, retry = false): Promise<string> {
    const action = decision.action!;
    const owner = decision.ownerUserId;
    // An approved send answering a mail thread holds itself when a reply went out there after it was asked; a Needs you card's copilot decision (decideCopilot) carries no refs (queue item 27).
    const thread = decision.refs?.mailThread;
    if (decision.category === "EXTERNAL" && thread && options.copilots.mail) {
      const [reply] = await options.copilots.mail.threadReplies(owner, thread.account, thread.threadId, decision.createdAt).catch(() => []);
      if (reply) return `Held, nothing sent: a ${reply.action.toLowerCase()} went out in that ${thread.account} thread at ${reply.occurredAt.slice(0, 16).replace("T", " ")} UTC `
        + `(${reply.actor === "OPERATOR" ? "by the operator" : reply.actor === "AGENT" ? "by an agent" : "by Space"}) after this was asked. Read the thread before asking again.`;
    }
    if (action.type === "PANE_TEXT") {
      const pane = await store.getPane(action.paneId);
      const room = await store.getRoom(pane.roomId);
      if (ownerOf(room) !== owner) throw new Error("That pane is not in one of your rooms."); // 5/12 (0ee08543): a pane moved to another of the owner's rooms after the ask keeps its id
      if (action.mode === "PROMPT") {
        // A promote or hotfix approval the operator approved: the pane gets that one operator grant (queue-operator-grants.ts).
        if (decision.category === "RELEASE") allowPaneQueueCommand(pane.id, action.text, `nous-decision:${decision.id}`);
        const ctx = { roomId: room.id, agentPaneId: "", actorId: owner, requestId: `nous:${decision.id}`, traceId: `nous:${decision.id}`, confirmed: true };
        // R10-16: a pane closed since the ask (or asked closed) reopens first, its CLI started, and gets the text at its prompt.
        let reopened = "";
        if (pane.isClosed) {
          const actions = [{ kind: "pane", operation: pane.mode === "TERMINAL" ? "reopen" : "start", target: { paneIds: [pane.id], state: "ALL" }, when: "NOW" }];
          const opened = await options.roomTools.execute("space_control", { tool: "space_execute", arguments: { actions } }, ctx);
          // Slice 19: the failed action's reason, not the Space Control receipt JSON.
          if (!opened.ok) throw new Error(`${paneLabel(pane)} is closed and did not reopen: ${opened.refused ?? (failedFirst(opened, actions).result.split("\n")[0] || opened.display)}`);
          reopened = `Reopened ${paneLabel(pane)}; `;
        }
        const outcome = await options.roomTools.execute("send_to_pane", { panes: [pane.id], text: action.text }, ctx);
        // R11-2: a pane mid-turn or just reopened gets the approved text at its next empty prompt through the held queue, never a failed decision; the queue writes its outcome.
        const busy = reopened !== "" || /active turn|not (?:confirmed )?ready for input|is (?:busy|running|working)|still running/i.test(`${outcome.result ?? ""} ${outcome.display ?? ""}`);
        if (!outcome.ok && busy && held) {
          await held.hold(owner, { roomId: room.id, roomName: room.name, paneId: pane.id, paneName: paneLabel(pane) }, action.text, "normal", undefined, undefined, decision.id);
          return `${reopened}Held for ${paneLabel(pane)}'s prompt: typed after its turn (3 tries), the decision stays approved.`;
        }
        if (!outcome.ok) throw new Error(outcome.result || outcome.display);
        return `${reopened}Sent to ${paneLabel(pane)} in ${room.name}.`;
      }
      // Operator nous_msg:1d430271: an approved answer reaches its pane, as its prompt when the question is gone; only an ended or other CLI fails it, loudly.
      return approvedPane.answer(decision, room, pane, retry);
    }
    if (action.type === "SPACE_CONTROL") {
      const room = await store.getRoom(action.roomId);
      if (ownerOf(room) !== owner) throw new Error("That room is not one of your rooms.");
      // On the operator's yes the batch runs confirmed; a deploy stays refused by the Room Agent's own check.
      const outcome = await options.roomTools.execute("space_control", { tool: "space_execute", arguments: { actions: confirmedControlBatch(action.actions, decision.id) } }, {
        roomId: room.id, agentPaneId: "", actorId: owner, requestId: `nous:${decision.id}`, traceId: `nous:${decision.id}`, confirmed: true });
      if (!outcome.ok) throw new Error(outcome.refused ?? (outcome.result || outcome.display));
      return `${outcome.display} in ${room.name}.`;
    }
    if (action.type === "VAULT_BROKER_REINSTALL") return (options.vaultBrokerReinstall ?? reinstallVaultBroker)(); if (action.type === "PUBLIC_SITE") return options.publicSites ? options.publicSites.approve(owner, action.siteId) : Promise.reject(new Error("Public sites are not available."));
    if (action.type === "MAIL_SEND") return sendApprovedMail(options.copilots.mail, owner, action, decision.id);
    if (action.type === "RELEASE_APPROVE") {
      await options.releaseTrain({ op: "approve" as ReleaseTrainInput["op"], product: action.product }, { roomId: "", pane: null, paneSelf: false, operatorApproved: true });
      return `Approved the ${action.product} release train at its candidate commit.`;
    }
    const { mail, marketing, freelance, job, security, monitoring } = options.copilots;
    const pane = action.paneId ? await Promise.resolve().then(() => store.getPane(action.paneId!)).catch(() => null) : null;
    if (pane && ownerOf(await store.getRoom(pane.roomId)) !== owner) throw new Error("That pane is not in one of your rooms.");
    const note = action.note ? { note: action.note } : {};
    // A Needs you click is the operator's answer, already its own NEEDS_YOU ledger row; a Nous decision (approved or by allowance) is in the ledger as Nous's.
    const by: RailAnswerBy = decision.id.startsWith("needs-you:") ? "card" : "nous";
    switch (`${action.copilot}:${action.item}`) {
      case "MAIL:REVIEW": {
        const mailPane = pane ?? (await ownerPanes(owner, "MAIL_COPILOT"))[0];
        if (!mail || !mailPane) throw new Error("No Mail Copilot pane is open.");
        if (/^Approved by /.test(decision.answer ?? "") && /^(?:approve|edit)$/i.test(action.decision) && operatorReadsAccount(await mail.reviewSenders(owner, action.itemId, /^edit$/i.test(action.decision) ? action.text : undefined))) throw new Error(OPERATOR_READS_ACCOUNT_HELD);
        await mail.decideReview(owner, mailPane, mailCopilotReviewDecideSchema.parse({ reviewId: action.itemId, decision: action.decision, ...(action.text ? { text: action.text } : {}), ...note }), by);
        break;
      }
      case "MAIL:CAMPAIGN": {
        // Only on the operator's yes: a Needs you click (decideCopilot, id needs-you:) or an approved Nous decision.
        if (!options.copilots.mailCampaigns || (action.decision !== "approve" && action.decision !== "cancel")) throw new Error("Unknown mail campaign decision.");
        const byNeedsYou = decision.id.startsWith("needs-you:");
        return options.copilots.mailCampaigns.decide(owner, action.itemId, action.decision, { who: owner, via: byNeedsYou ? "RAIL" : "NOUS", decisionId: byNeedsYou ? null : decision.id,
          ...(action.note ? { note: action.note } : {}) });
      }
      case "MAIL:RULE":
        if (!mail) throw new Error("Mail Copilot is not available.");
        await mail.decideRule(owner, pane, action.itemId, mailRuleDecisionSchema.parse({ decision: action.decision }), by);
        break;
      case "MARKETING:REVIEW":
        if (!marketing) throw new Error("Marketing Copilot is not available.");
        try {
          await marketing.decideReview(owner, pane, action.itemId, marketingPostReviewDecisionSchema.parse({ decision: action.decision, ...(action.text ? { body: action.text } : {}), ...(action.scheduledAt ? { scheduledAt: action.scheduledAt } : {}), ...note }), by);
        } catch (error) {
          // A Needs you click keeps its 409 with the reason; a Nous decision answered after the post went stale is held (marketingStaleHeld).
          const held = by === "nous" ? marketingStaleHeld(error) : null;
          if (held) return held;
          throw error;
        }
        break;
      case "MARKETING:CAMPAIGN":
        if (!marketing || !["approve", "complete", "cancel"].includes(action.decision)) throw new Error("Unknown campaign decision.");
        await marketing.decideCampaign(owner, pane, action.itemId, action.decision as "approve" | "complete" | "cancel", by);
        break;
      case "MARKETING:RULE":
      case "FREELANCE:RULE": {
        const service = action.copilot === "MARKETING" ? marketing : freelance;
        if (!service || !["approve", "reject", "retire"].includes(action.decision)) throw new Error("Unknown rule decision.");
        await service.decideRule(owner, pane, action.itemId, action.decision as "approve" | "reject" | "retire", by);
        break;
      }
      case "FREELANCE:REVIEW":
        if (!freelance) throw new Error("Freelance Copilot is not available.");
        await freelance.decideReview(owner, pane, action.itemId, freelanceMessageReviewDecisionSchema.parse({ decision: action.decision, ...(action.text ? { body: action.text } : {}), ...note }), by);
        break;
      case "FREELANCE:LEAD":
        if (!freelance) throw new Error("Freelance Copilot is not available.");
        await freelance.decideLead(owner, pane, action.itemId, freelanceLeadDecisionSchema.parse({ decision: action.decision, ...note }), by);
        break;
      case "SECURITY:REVIEW": {
        // Runs only after a person's yes (the decision route): the held change starts when the copilot's agent takes it.
        let reviewPane = pane;
        if (!reviewPane) for (const candidate of await ownerPanes(owner, "SECURITY_COPILOT")) if (security && (await security.items(owner, candidate)).reviews.some((review) => review.id === action.itemId)) { reviewPane = candidate; break; }
        if (!security || !reviewPane || !["approve", "decline"].includes(action.decision)) throw new Error("That Security Copilot change is not waiting any more, or the decision is not approve or decline.");
        await security.decideReview(owner, reviewPane, action.itemId, { approve: action.decision === "approve", ...(action.note ? { note: action.note } : {}) }, by);
        break;
      }
      case "MONITORING:REVIEW": {
        // Runs only after a person's yes (the decision route): the held change starts when the copilot's agent takes it.
        let reviewPane = pane;
        if (!reviewPane) for (const candidate of await ownerPanes(owner, "MONITORING_COPILOT")) if (monitoring && (await monitoring.items(owner, candidate)).reviews.some((review) => review.id === action.itemId)) { reviewPane = candidate; break; }
        if (!monitoring || !reviewPane || !["approve", "decline"].includes(action.decision)) throw new Error("That Monitoring Copilot change is not waiting any more, or the decision is not approve or decline.");
        await monitoring.decideReview(owner, reviewPane, action.itemId, { approve: action.decision === "approve", ...(action.note ? { note: action.note } : {}) });
        break;
      }
      case "JOB:REVIEW": {
        const item = job ? (await job.pendingItems(owner, null)).find((entry) => entry.kind === "REVIEW" && entry.id === action.itemId) : null;
        if (!job || !item?.applicationId) throw new Error("That Job Copilot review is not waiting any more.");
        await job.decideReview(owner, item.applicationId, jobApplyReviewDecideSchema.parse({ reviewId: action.itemId, decision: action.decision, ...note }), {}, by);
        break;
      }
      default:
        throw new Error(`Nous cannot decide a ${action.copilot.toLowerCase()} ${action.item.toLowerCase()}.`);
    }
    return `The ${action.copilot.toLowerCase()} copilot's ${action.item.toLowerCase()} was ${action.decision === "approve" ? "approved" : action.decision}.`;
  }

  const { spaceMemoryIndexPath: indexPath, spaceMemoryMonthlyPath: monthlyPath, spaceMemoryLockPath: lockPath } = options.config;
  const memory = options.canonicalMemory ?? (indexPath && monthlyPath && lockPath ? createCanonicalSpaceMemoryBridge({ indexPath, monthlyPath, lockPath }) : null);

  // The tools ask through the service, which needs the tools: the service is set right below (the standing orders after both).
  const late: { service?: NousService; standing?: NousStandingOrders; attachments?: NousAttachments; followUp?: RequestFollowUp } = {};
  // Operator 31/10 08:31 WIB: a brief-taking pane idle at its prompt with briefs waiting reaches Nous, the pane board and the world.
  const briefWatch = createCopilotBriefWatch({ store, sources: briefSources(options.copilots), inspect: options.inspectPane, label: paneLabel,
    check: async (owner, paneId) => (await paneWatch.list(owner)).find((check) => check.paneId === paneId) ?? null,
    notice: (owner, key, line) => late.service?.notice(owner, key, line), log: { warn: (details, message) => app.log.warn(details, message) } });
  const questionsMissingSince = new Map<string, number>();
  const waitLineGate = createWaitLineGate();
  /** A DEPLOYED ticket's commit is on stable's main. */
  const ticketOnStable = async (ticket: DeployQueueTicket) => {
    const commit = ticket.status === "DEPLOYED" ? ticket.deployedCommit ?? ticket.sha : null;
    // Cached per main position (Slice 8 21/11: the request sweeps asked git ~30-50 times per 5 minutes on stable).
    return commit ? (await spaceRepoContains(commit, "main").catch(() => null)) === true : false;
  };
  const nousRequests = createNousRequests({ repository, notifications: options.notifications, plan: (owner, id) => Promise.resolve(store.getClipboardItem(owner, id)), cloudBox: managedBox(options.config) });
  const examplestore = wireExampleStore(app, options, repository, goalsRepository, nousRequests, (request) => nousOwner(options, request));
  // «Εισερχόμενα» v2 step 1 (plan clipboard:aE7U1J_gU9OV): Threads mirrored from the records in shadow mode; a failure only warns.
  const inboxRepository = databaseUrl ? PostgresInboxRepository.fromConnectionString(databaseUrl) : new InMemoryInboxRepository();
  const inbox = createInboxService({ repository: inboxRepository, notifications: options.notifications, requests: nousRequests,
    decisions: { list: (owner, query) => repository.listDecisions(owner, query), get: (owner, id) => repository.getDecision(owner, id) },
    paneKept: (id) => Promise.resolve().then(() => store.getPane(id)).then(() => true, () => false),
    panePlans: async (owner) => new Map((await paneReportsRepository.latest(owner)).flatMap((report) => report.planId ? [[report.paneId, report.planId] as const] : [])),
    planTitle: async (owner, id) => { const plan = await store.getClipboardItem(owner, id); return plan ? planTitleOf(plan).replace(/^#+\s*/, "") : null; }, ownAddresses: (owner) => ownAddressesOf({ ...(options.copilots.mail ? { mail: nousMailDeps(options.copilots.mail) } : {}), siteSignins: siteSigninsFor(store), ...(options.vault ? { vault: options.vault } : {}) }, owner),
    // Ids only: the stream is shared; the owner's clients read the Thread and the badge from /api/inbox.
    onChange: (ownerUserId, threadId) => options.eventBus?.publish(eventSchema.parse({ id: makeSpaceId("event"), roomId: null, paneId: null, turnId: null, workflowId: null,
      traceId: makeSpaceId("trace"), type: "INBOX_UPDATED", message: "Inbox updated", payload: { threadId, ownerUserId }, createdAt: new Date().toISOString() })),
    onCleared: (ownerUserId, threadId, answered) => {
      void options.notifications.clearThreadPush?.(ownerUserId, threadId).catch((error) => warn(error, "Inbox clear push failed."));
      // Step 4b: the Thread's Telegram messages read "✓ Answered"; `telegram` is set further down, before any Thread can clear.
      if (answered && telegram) void (async () => {
        const [thread, events] = await Promise.all([inboxRepository.thread(ownerUserId, threadId), inboxRepository.events(ownerUserId, threadId)]);
        const ids = await options.notifications.telegramMessageIds?.(ownerUserId, [...new Set(events.flatMap((event) => event.ref ? [event.ref] : []))]) ?? [];
        await telegram.markAnswered(ids, thread?.title ?? "");
      })().catch((error) => warn(error, "Inbox Telegram edit failed."));
    } });
  // Spec v2 §7 (step 4): a push names its Thread; the sync is keyed, so running it here and from the stream records each event once.
  options.notifications.setBriefLookups?.(storeBriefLookups(store, { handsKind, lastReport: lastWorkReport, request: async (owner, id) => (await repository.getMessage(owner, id))?.content ?? null }));
  options.notifications.setThreadOf?.(async (owner, notificationId) => {
    await inbox.syncNotification(owner, notificationId);
    return (await inboxRepository.threadOfRef(owner, notificationId))?.id ?? null;
  });
  options.notifications.setDossierReaders?.({ thread: async (owner, ref) => { const thread = await inboxRepository.threadOfRef(owner, ref); return thread ? inboxRepository.events(owner, thread.id) : null; }, reports: (owner, paneId) => paneReportsRepository.list(owner, paneId) });
  const offInboxEvents = options.eventBus?.subscribe?.((event) => {
    if (event.type !== "NOTIFICATION_CREATED" && event.type !== "NOTIFICATION_UPDATED") return;
    const { notificationId, ownerUserId } = event.payload as { notificationId?: unknown; ownerUserId?: unknown };
    if (typeof notificationId === "string" && typeof ownerUserId === "string") void inbox.syncNotification(ownerUserId, notificationId).catch((error) => warn(error, "Inbox sync failed."));
  });
  const requestDone = createNousRequestDone({ releaseShipped: createReleaseShipped(repository), notes: repository, notifications: options.notifications, requestStatus: (owner, ids) => nousRequests.statuses(owner, ids),
    superiorCommands: async (owner) => new Set((await repository.listOperatorMessageRefs(owner)).flatMap((ref) => ref.superior ? [ref.id] : [])),
    plan: (owner, id) => Promise.resolve(store.getClipboardItem(owner, id)),
    // Operator 26/11 (nous_msg:3055345176be403e8e2b169f): a Done whose summary or named draft is unfinished asks once in Needs you instead.
    fileTexts: async (owner, refs) => (await files.decisionFiles(owner, refs)).map((file) => file.error || file.binary ? null : file.text),
    askOperator: async (owner, ask) => (await late.service!.ask({ ownerUserId: owner, category: "DIRECTION", options: [], action: null, ...ask })).id,
    // Operator 13/11 14:39 WIB: a refused Done keeps (or reopens) its plan waiting on the operator, and its Needs you item rises now.
    holdForOperator: async (owner, plan, what) => {
      const waitsOn = { kind: "OPERATOR" as const, what, until: null };
      const closed = plan.isCompleted || plan.executionStatus === "COMPLETED" || plan.progressPercentage >= 100;
      // A new open step keeps a plan whose steps were all completed from closing again.
      await Promise.resolve().then(() => store.updateClipboardItemProgress(owner, plan.id, closed ? { waitsOn, executionStatus: "IN_PROGRESS", progressPercentage: 99,
        ...(plan.steps.length ? { steps: [...plan.steps, planStepSchema.parse({ title: "Waits on the operator", order: Math.max(...plan.steps.map((step) => step.order)) + 1, notes: `Waits on the operator: ${what}` })] } : {}) } : { waitsOn }))
        // A managed plan's progress belongs to its execution: it still gets the wait.
        .catch(() => store.updateClipboardItemProgress(owner, plan.id, { waitsOn }));
      // A wait set again after the operator answered it is asked again.
      await planNeedsYou.sync(owner, operatorWait(plan) ? [] : [plan.id]);
    },
    notice: (owner, key, line, onDone, noticeOptions) => late.service!.notice(owner, key, line, onDone, noticeOptions ?? {}), ticketSummary: async (id) => (await readTicket(id))?.summary ?? null, paneTickets: async (owner, paneId, since) => reportedTickets(await paneReports.list(owner, paneId), since), doneProjects: async (owner) => await options.copilots.engineer?.projects(owner, ["DONE"]) ?? [],
    // An open PENDING request comes back when its pane reports done or failed or its ticket is live on stable; `since` is the latest send naming it (else its opening), so a reused pane's unrelated done won't re-nudge it.
    paneFinished: async (owner, paneId, since) => {
      const report = (await paneReports.list(owner, paneId, 10)).find((entry) => entry.at >= since && (entry.status === "DONE" || entry.status === "FAILED"));
      return report ? `${paneId} reported ${report.status.toLowerCase()} ${report.at.slice(11, 16)} UTC: ${report.summary}` : null;
    },
    paneLastReport: async (owner, paneId) => { const [report] = await paneReports.list(owner, paneId, 1); return report ? { at: report.at, status: report.status } : null; },
    paneOpen: async (paneId) => { try { return !(await store.getPane(paneId)).isClosed; } catch (error) { return error instanceof SpaceNotFoundError ? false : null; } },
    sessionPane: async (paneId) => (await store.getPaneCliSession(paneId.replace(/^pane:/, "cli_session:")))?.paneId ?? null,
    ticketOnStable: async (id) => { const ticket = await readTicket(id); return ticket ? ticketOnStable(ticket) : ticketMergedOnMain(id, SPACE_INSTALL_ROOT); } });
  // A goal's work history (plan clipboard:jNDx8l-vMEl9): its turns, what they did, its plans' pane reports and their tickets.
  const goalHistory = createGoalHistory({ goal: (owner, id) => goalsRepository.get(owner, id),
    events: (owner, goalId) => goalsRepository.listEvents(owner, [goalId], Number.MAX_SAFE_INTEGER),
    turnFacts: (owner, since) => repository.listTurnFacts(owner, since), toolRows: (owner, turnIds, names, since) => repository.listTurnTools(owner, turnIds, names, since),
    decision: (owner, id) => repository.getDecision(owner, id), planReports: (owner, planIds) => paneReportsRepository.listForPlans(owner, planIds),
    ticket: (id) => readTicket(id), onStable: ticketOnStable, since: async (owner) => historySince(await store.getUserSettings(owner)),
    pane: async (paneId) => { const pane = await Promise.resolve().then(() => store.getPane(paneId)).catch(() => null); return pane ? { roomId: pane.roomId, name: paneLabel(pane) } : null; } });
  // Operator 13/11: every plan waiting on the operator has a Needs you item; a closed pane's cards move to their plan's (plan-needs-you.ts).
  const planNeedsYou = createPlanNeedsYou({ notifications: nousNotifications, lostDecisions: { decide: (owner, action) => executeAction({ id: `needs-you:${action.itemId}`, ownerUserId: owner, action } as NousDecision), rulePending: async (owner, copilot, itemId) => copilot === "MAIL" && (await options.copilots.mail?.listRules(owner, { status: ["PROPOSED"] }) ?? []).some((rule) => rule.id === itemId) },
    // Open plans, and closed ones still parked (their OPERATOR conditions wait on the operator too).
    plans: async (owner) => [...new Map([...await allPages((page) => store.listClipboardItems(owner, { source: "PLAN", includeCompleted: false, page, pageSize: 100 })),
      ...await allPages((page) => store.listClipboardItems(owner, { source: "PLAN", parked: true, page, pageSize: 100 }))].map((plan) => [plan.id, plan])).values()],
    decisions: async (owner) => (await repository.listDecisions(owner, { statuses: ["OPEN"] })).filter((decision) => !nousDecisionRunsWhen(decision)), page: createPageFor({ store, ...(options.browserAgents ? { agents: options.browserAgents } : {}) }) });
  const paneNotices = createNousPaneNotices({ notifications: nousNotifications, signinCard,
    codePageOpen,
    paneReportAt: async (owner, paneId) => (await paneReportsRepository.list(owner, paneId, 1))[0]?.at ?? null, paneReportFiles: async (owner, paneId) => askedReportFiles(await paneReportsRepository.list(owner, paneId)), carry: (owner, paneId) => planNeedsYou.carry(owner, paneId), ledger: (owner, since) => repository.listLedger(owner, since),
    planPane: async (owner, planId) => {
      const plan = await store.getClipboardItem(owner, planId);
      const pane = plan?.paneId ? await Promise.resolve(store.getPane(plan.paneId)).catch(() => null) : null;
      return pane && !pane.isClosed ? { roomId: pane.roomId, paneId: pane.id } : null;
    },
    quiet: async (owner) => (await ownerQuietNow(await store.getUserSettings(owner), owner)).quiet,
    artifactOpens: async (owner, id) => {
      const artifact = await Promise.resolve().then(() => store.getArtifact(id)).catch(() => null);
      return Boolean(artifact && !artifact.deletedAt && artifact.roomId && (await liveRooms(owner)).some((room) => room.id === artifact.roomId));
    },
    ...(memoryMonthly ? { operatorRules: async () => operatorRules(await monthlyEntries()) } : {}) });
  // Follow-ups (plan clipboard:8s0ZNiO3q5ZT S3): reminders back into the inbox; checked every minute while Nous runs here.
  const followupsRepository = databaseUrl ? PostgresNousFollowupsRepository.fromConnectionString(databaseUrl) : new InMemoryNousFollowupsRepository();
  const followups = createNousFollowups({ repository: followupsRepository, notice: (owner, key, line, onDone, onDiscard, items) => late.service!.notice(owner, key, line, onDone, { ...(onDiscard ? { onDiscard } : {}), ...(items ? { items } : {}) }),
    paneOpen: async (paneId) => { try { return !(await store.getPane(paneId)).isClosed; } catch (error) { return error instanceof SpaceNotFoundError ? false : null; } },
    paneWhere: async (paneId) => {
      const pane = await Promise.resolve().then(() => store.getPane(paneId)).catch(() => null);
      const room = pane && !pane.isClosed ? await Promise.resolve().then(() => store.getRoom(pane.roomId)).catch(() => null) : null;
      return pane && room ? `${paneLabel(pane)} (${pane.id}) in room ${room.name} (${room.id})` : null;
    } });
  // R10-17: the recipients' domains' mail of 14 days on EXTERNAL cards (read only, cached 2 minutes).
  /** R13-13: the account profile of a pane's live Claude session ("main" when it names none), or null without one. */
  async function claudeAccount(paneId: string): Promise<string | null> {
    // R13-13 asks Nous to move a direct pane to space-gateway, a profile a self-hosted install has not (1.2.0 lab vm_lab_m 2/11: a goal waited on it).
    if (options.config.publicDistribution) return null;
    const session = await Promise.resolve(store.getActivePaneCliSession(paneId)).catch(() => null);
    return session && session.runtimeId === "cli:claude" && session.isActive ? session.accountProfileId ?? "main" : null;
  }
  const mailContext = options.copilots.mail ? createNousMailContext({ threads: (owner, query) => options.copilots.mail!.threads(owner, null, query),
    thread: (owner, account, threadId) => options.copilots.mail!.thread(owner, null, account, threadId),
    accounts: async (owner) => (await options.copilots.mail!.accounts(owner, null)).map((account) => account.email) }) : null;
  // A held model change to a busy pane waits for real delivery (PENDING is not delivered); one already in force is dropped and the stored effort set to the real one, instead of waiting forever.
  const heldModelReady = async (paneId: string, model: HeldModel) => {
    try {
      const pane = await store.getPane(paneId), seen = await options.inspectPane(pane);
      if (pane.terminalRuntimeId === "cli:opencode") return confirmedOpenCodeModel(seen, model) ? "RUNNING_IT" : seen.state === "RUNNING" ? "BUSY" : "READY";
      const running = heldModelRunning(model, seen), effort = reasoningEffortSchema.safeParse(running?.reasoningEffort);
      if (running && effort.success && pane.reasoningEffort !== effort.data) {
        const traceId = makeSpaceId("trace");
        await store.updatePane(paneId, { reasoningEffort: effort.data }, traceId);
        const session = await Promise.resolve(store.getActivePaneCliSession(paneId)).catch(() => null);
        if (session?.isActive) await store.updatePaneCliSession(session.sessionId, { reasoningEffort: effort.data }, traceId);
      }
      return running ? "RUNNING_IT" : seen.state === "RUNNING" ? "BUSY" : "READY";
    } catch { return "READY"; }
  };
  const leftWork = createLeftWorkHold(); const sendChecks = { inspectPane: options.inspectPane, paneActivity, ...(options.ops ? { ops: options.ops } : {}),
    paneLastReport: async (owner: string, paneId: string) => (await paneReportsRepository.list(owner, paneId, 1))[0] ?? null, saveSecondCheck: wireSaveSecondCheck({ runner: () => paneBoardRunner, reports: paneReportsRepository, audit: async (row) => { leftWork.note(row.targetId, row.metadata); return store.recordAuditEvent({ ...row, traceId: makeSpaceId("trace") }); }, log: (metadata, message) => app.log.info(metadata, message) }) };
  const held = options.controlRepository && serverLoad ? createHeldDispatch({ repository: options.controlRepository, level: async () => (await serverLoad.read()).level,
    deliver: async (item) => {
      const ready = item.model ? await heldModelReady(item.paneId, item.model) : "READY";
      if (ready === "RUNNING_IT") return { ok: true, result: `${item.paneName} already runs ${item.model!.modelId}.` };
      if (ready === "BUSY") return { ok: false, result: "Wait for this CLI turn to finish before changing models.", holdCode: "PANE_BUSY" as const };
      const check = item.approved ? await approvedPane.heldCheck(item.owner, item.approved, item.paneId) : null; if (check) return check;
      return deliverHeldPane(item, store, options.roomTools, sendChecks, tools.execute);
    },
    notice: async (owner, key, line) => { await late.service?.notice(owner, key, line); }, settled: (owner, id, outcome) => approvedPane.heldSettled(owner, id, outcome) }) : null;
  const copilots = copilotDeps(options, ownerPanes, async (owner) => { const state = await tokens(owner); return nousProviderRooms(state.accounts, state.api ?? null, Date.now(), state.geminiPanes); });
  const artifactRoot = options.config.browserEvidenceArtifactRoot ?? `${SPACE_INSTALL_ROOT}/var/artifacts`;
  const roots = nousFilesRoots(options.config, artifactRoot);
  const ownRoot = options.ownRoot ?? roots.ownRoot;
  const subagents = createNousSubagents({ run: options.helperRunner ?? helperRunner(options, backend, pickModel, spaceRouter), ...(options.config.publicDistribution ? { maxLive: 1 } : {}),
    selectModel: (owner) => pickModel(owner, "HELPER"),
    parent: (owner, turnId) => late.service?.turnContext(owner, turnId) ?? null,
    tokenMode: async (owner) => (await tokens(owner)).mode,
    ...(serverLoad ? { load: async () => (await serverLoad.read()).level } : {}), runsDir: join(ownRoot, "helper-runs") });
  // The quality registry's unfixed findings are runnable code work, read from the checkout (the API's cwd is the repo root), so an install without docs/ has none.
  const openFindings = async () => registryOpen(await readFile(join(process.cwd(), "docs", "quality", "review-findings.json"), "utf8").catch(() => ""));
  const filesRoot = options.filesRoot ?? roots.root;
  const files = createNousFiles({ ...(filesRoot ? { root: filesRoot } : {}), artifactRoot, ownRoot, rooms: liveRooms,
    // One page; the reader pages (P0 1/11: reading every page of every room at once ran the API out of heap).
    listArtifacts: async (collection, roomId, page, pageSize) => (await store.listArtifactsPage({ roomId, collection, page, pageSize, sortOrder: "desc" })).data,
    getArtifact: async (id) => Promise.resolve(store.getArtifact(id)),
    ...(options.copilots.mail ? { reviewDraft: (owner: string, id: string) => options.copilots.mail!.reviewDraft(owner, id) } : {}),
    // The event is written right after its screenshot, so the owner's events since the artifact was made name it.
    ...(options.copilots.job ? { jobEvidence: async (owner: string, artifact: Artifact) => (await options.copilots.job!.listEvents(owner, { since: new Date(Date.parse(artifact.createdAt) - 1).toISOString() }))
      .some((event) => event.artifactId === artifact.id) } : {}) });
  async function addAgentFile(owner: string, input: { roomId: string; sourceRoot?: string; sourcePath?: string; buffer?: Buffer; filename: string; folder: string; copiedFrom?: string | null }) {
    const record = await persistAgentFile({ store, artifactRoot, sourceRoot: input.sourceRoot, sourcePath: input.sourcePath, buffer: input.buffer, roomId: input.roomId, paneId: null, cliSessionId: null,
      runtimeId: "nous", originalFilename: input.filename, declaredMimeType: "application/octet-stream", traceId: makeSpaceId("trace"), folder: input.folder });
    options.eventBus?.publish(record.event);
    await Promise.resolve(store.recordAuditEvent({ actorUserId: owner, traceId: makeSpaceId("trace"), action: "agent_file.publish", targetType: "room", targetId: input.roomId,
      metadata: { by: "nous", folder: input.folder, artifactIds: [record.artifact.id], totalBytes: record.artifact.byteSize, ...(input.copiedFrom ? { copiedFrom: input.copiedFrom } : {}) } })).catch(() => undefined);
    return record.artifact;
  }
  // nous_msg:8e7e6c25: workspace files texts name are filed in Agent Files (appointments, cards, decisions, Done) and open from a click.
  const fileMentions = createFileMentions({ publishable: (path) => files.publishable(path), add: addAgentFile, rooms: liveRooms,
    agentFiles: async (roomId) => Promise.resolve(store.listArtifacts({ roomId, collection: "AGENT_FILES", page: 1, pageSize: 100, sortOrder: "desc" })),
    allowed: async (owner) => ["ADMIN", "OPERATOR"].includes((await Promise.resolve(store.getControlActor(owner)).catch(() => null))?.role ?? "") });
  // The Load tab (plan clipboard:f4SH36t3fJ6c): it rides on the health sampler's 10 s read; the owner's parts are read once a minute.
  const load = createNousLoad({ repository, hostSwap, work: (owner) => workUnits.view(owner), owners: async () => [...new Set((await store.listRooms()).map(ownerOf))],
    zone: async (owner) => ownerWorkingTimeZone(await store.getUserSettings(owner)),
    async ownerParts(owner) {
      const [token, rooms, saved] = await Promise.all([tokens(owner), liveRooms(owner), settings(owner)]);
      const samples = await Promise.all(rooms.map(async (room) => ({ room, sample: await options.readActivity(room.id).catch(() => null) })));
      const live = nousLiveCounts(samples);
      // Operator 28/11: the parked panes (standing-orders.ts parkedPane) counted the same way; those not working leave Load's denominator.
      const held = late.standing?.parked(owner);
      const parked = held?.size ? nousLiveCounts(samples.map(({ room, sample }) => ({ room, sample: sample && { ...sample, data: sample.data.filter((pane) => held.has(pane.id)) } }))).agents : null;
      const noRoom = token.max && token.max.total > 0 && token.max.withRoom === 0 ? `no ${token.provider ?? "claude"} account of Nous has room` : null;
      return { target: { percent: saved.turboMode ? NOUS_TURBO_LOAD_TARGET : saved.lowSpend.loadTargets[token.mode], mode: token.mode },
        tokens: token.accounts === null ? null : { ...nousPoolUtilization(token.accounts, Date.now()), noRoom, idle: nousIdlePools(new Set(samples.filter(({ room }) => room.kind !== "AGENT_PROOF")
          .flatMap(({ sample }) => (sample?.data ?? []).filter((pane) => !pane.isClosed && pane.mode === "TERMINAL").map((pane) => pane.terminalRuntimeId ?? ""))), token.accounts, Date.now()) },
        panes: { working: live.agents.running, open: live.agents.total, parked: parked ? parked.total - parked.running : 0 }, helpers: { live: subagents.liveCount(owner), max: options.config.publicDistribution ? 1 : NOUS_HELPER_SLOTS_SCALE } };
    },
    liveHelpers: (owner) => subagents.liveCount(owner),
    warn: (error) => app.log.warn({ err: error }, "Nous load sample failed.") });
  if (options.health?.onSample) load.start((listener) => options.health!.onSample!(listener));
  // Score (operator 3/11 23:11 WIB, plan clipboard:1NF6u6gcCwtj): open plans and operator requests cost points while they stay open.
  /** Score's "Idle open browsers" (operator 5/11 14:47 WIB): the owner's live browsers the reaper's rule finds unused, and those it closed. */
  const idleBrowsersOf = async (owner: string, roomIds: Set<string>, now: number, since: number) => {
    const agents = options.browserAgents;
    const census = await browserCensus({ store, ...(agents ? { agentOf: (paneId: string) => browserAgentOf(store, agents, paneId, false) } : {}) }).catch(() => null);
    const idleMs = await ownerIdleMs(store, owner);
    const idle = census ? unusedBrowsers(census.sessions.filter((row) => roomIds.has(row.roomId)), { now, usedAt: (paneId) => agents?.usedAt(paneId) ?? null,
      scheduled: await scheduledPanes(store).catch(() => new Set<string>()),
      idleMs: () => idleMs }) : [];
    const reaped = await Promise.resolve(store.listAuditEventsSince?.({ actions: [BROWSER_REAPED_ACTION], since: new Date(since).toISOString() }) ?? []).catch(() => []);
    return { idle: idle.map((browser) => ({ id: browser.paneId, title: browser.title, idleSince: browser.idleSince })),
      // Each open pane's live browser: null while in use (an agent, a lease), else its last use; one kept for a task, handoff or sign-in still makes its pane idle from that use: waiting gives no exemption.
      live: new Map(census?.sessions.filter((row) => row.paneClosed === false).map((row) => [row.paneId,
        browserInUse(row) ? null : new Date(browserLastUse(row, (paneId) => agents?.usedAt(paneId) ?? null)).toISOString()] as const) ?? []),
      reaped: reaped.filter((event) => event.metadata.ownerUserId === owner).map((event) => ({ id: event.targetId, title: String(event.metadata.title ?? event.targetId), at: event.createdAt })) };
  };
  /** Score's "Approved but not done": copilot items and the mail store, only when the snapshot runs, with no tokens and no Gmail reads (goal 84ba917a). */
  const approvalsOf = async (owner: string, decisions: NousDecision[], since: number) => approvalStates(owner, decisions, since, options.copilots,
    ownerWorkingTimeZone(await store.getUserSettings(owner)));
  const score = createNousScore({ repository, owners: async () => {
    const [users, rooms] = await Promise.all([store.listUsersWithRoomCounts?.() ?? [], store.listRooms()]);
    return [...new Set([...users.map((user) => user.id), ...rooms.map(ownerOf)])];
  },
    warn: (error) => app.log.warn({ err: error }, "Nous score snapshot failed."),
    events: options.eventBus?.subscribe ? options.eventBus as Pick<SpaceEventBus, "subscribe"> : undefined,
    roomOwner: async (roomId) => ownerOf(await store.getRoom(roomId)),
    // Score push (score-push.ts): each unworked variable over 5 % of a negative Score is a hold A item until a pane is opened or briefed on it; never on a box (3/12 ih1th2: 8 code-fix pane turns).
    push: managedBox(options.config) ? undefined : (owner, { line, items }) => late.service?.notice(owner, "score-push", line, undefined, { items }) ?? Promise.resolve(),
    async saveReset(owner, reset) {
      await repository.setNote(owner, NOUS_SCORE_RESET_NOTE, JSON.stringify(reset));
      await Promise.resolve(store.recordAuditEvent({ actorUserId: owner, traceId: makeSpaceId("trace"), action: "nous.score_reset", targetType: "nous_score", targetId: owner,
        metadata: { ...reset } })).catch((error) => app.log.warn({ err: error }, "Nous score reset audit failed."));
    },
    async input(owner, now) {
      const ownedRooms = await store.listRooms(owner);
      const rooms = ownedRooms.filter(nousSeesRoom);
      // The longest range's reads; each range takes its own window from them (score.ts NOUS_SCORE_PERIOD_DAYS).
      const since = now - NOUS_SCORE_PERIOD_DAYS["30d"] * 86_400_000;
      const [samples, plans, server, allowed, reports, executions, notes, utilization, card, done, panes, facts, decisions, activeGoals, zone, tasks, messages, projects, jobs, crypto, freelance] = await Promise.all([
        Promise.all(rooms.map(async (room) => ({ room, sample: await options.readActivity(room.id).catch(() => null) }))),
        allPages((page) => store.listClipboardItems(owner, { source: "PLAN", includeCompleted: true, page, pageSize: 100 })),
        serverLoad ? serverLoad.read().catch(() => null) : null,
        settings(owner).catch(() => null),
        paneReports.latest(owner).catch(() => []),
        Promise.resolve(store.planExecutions.listActive()).catch(() => []),
        repository.listNotes(owner),
        load.summary(owner).catch(() => null),
        progress(owner).catch(() => null),
        (async () => {
          const records = [];
          for (let before: string | undefined; ;) {
            const page = await options.notifications.list(owner, { status: "ALL", source: "NOUS", kind: "REQUEST_DONE", limit: 200, ...(before ? { before } : {}) });
            records.push(...page.filter((record) => Date.parse(record.createdAt) >= since));
            if (page.length < 200 || Date.parse(page.at(-1)!.createdAt) < since) return records;
            before = page.at(-1)!.createdAt;
          }
        })(),
        Promise.all(ownedRooms.map((room) => store.listPanes(room.id))).then((lists) => lists.flat().filter((pane) => !pane.isClosed)),
        repository.listTurnFacts(owner, new Date(since).toISOString()),
        repository.listDecisions(owner, {}),
        goalsRepository.list(owner, { statuses: ["ACTIVE"] }),
        Promise.resolve(store.getUserSettings(owner)).then(ownerWorkingTimeZone),
        // Daily tasks typed into a pane (a paneless one is the operator's reminder), the week's messages with their answer and Done times, the big projects.
        allPages((page) => store.listTaskItems(owner, { status: "OPEN", page, pageSize: 100 }))
          .then((items) => items.filter((task) => task.paneId && task.schedule?.recurrence.kind === "DAILY")),
        nousRequests.since(owner, new Date(since).toISOString()),
        programs.list(owner),
        // The other big projects: the Job applications and Crypto pages' own reads, and the Freelance Copilot's wins and proposals (nous_msg:c9ec2d1a).
        options.copilots.job ? options.copilots.job.report(owner).catch(() => null) : null,
        readCryptoReport(owner === NOUS_PROGRAMS_IMPORT_OWNER ? NOUS_CRYPTO_DIR : null).catch(() => null),
        options.copilots.freelance ? Promise.all([options.copilots.freelance.listLeads(owner, { status: ["WON"] }), options.copilots.freelance.listMessages(owner, { status: ["SENT"] })])
          .then(([won, sent]) => ({ won: won.length, proposals: sent.filter((message) => message.direction === "OUT" && ["PROPOSAL", "APPLICATION"].includes(message.kind)) }))
          .catch(() => null) : null
      ]);
      const firstDay = (values: Array<string | null | undefined>) => values.filter((value): value is string => !!value).sort()[0] ?? null;
      const open = plans.filter((plan) => !plan.isCompleted);
      const [runs, mapAndActivity, goalEvents, goalPlanReports, browserState, marketingReport, copilotKept] = await Promise.all([
        Promise.all(tasks.map((task) => store.listTaskRuns(owner, { taskId: task.id, limit: 500, since: new Date(since - 86_400_000).toISOString() }))).then((lists) => lists.flatMap((list) => list.runs)),
        planMapOf(owner, open, { executions, server }).then(async (map) => ({
          map,
          activity: new Map((await nousPlanActivity({ owner, plans: open, samples, marks: planMarks, reports, stalledHours: allowed?.standingOrders.stalledAfterHours,
            executions, held: (planId) => stalledHold(map, planId) })).map((item) => [item.planId, item]))
        })),
        goalsRepository.listEvents(owner, activeGoals.map((goal) => goal.id), Number.MAX_SAFE_INTEGER),
        // shortcut: pane reports are kept 14 days, so a 30-day range counts plan moves of the last 14 only; keep reports longer if that range matters.
        paneReportsRepository.listForPlans(owner, [...new Set(activeGoals.flatMap((goal) => goal.planIds))]).catch(() => []),
        idleBrowsersOf(owner, new Set(rooms.map((room) => room.id)), now, since),
        // Marketing (operator 5/11 10:42 WIB, plan clipboard:netzt-nNvtBL): under-performing marketing costs points, more each day.
        marketing ? marketing.report(owner).catch(() => null) : null, copilotPanesWithWork(owner, panes, options.copilots)
      ]);
      const { map, activity } = mapAndActivity;
      const average = utilization?.averages.today.value ?? utilization?.averages.hour.value ?? utilization?.overall ?? null;
      const reset = parseScoreReset(notes.find((note) => note.key === NOUS_SCORE_RESET_NOTE)?.text);
      const { live, ...browsers } = browserState;
      // Each range's errors cut at its own first hour; scoreMessages is built once and windows yield, so computing every range never stalls the event loop.
      const scoreMessages = messages.map((message) => ({ id: message.messageId, text: message.text, at: message.createdAt }));
      const resetAt = reset ? Date.parse(reset.at) : undefined;
      const errorsOf = (windowDays: number) => nousScoreErrors({ now, timeZone: zone, facts, decisions, lessons: notes, messages: scoreMessages, windowDays, ...(resetAt !== undefined ? { resetAt } : {}) });
      const yieldTick = () => new Promise<void>((resolve) => setImmediate(resolve));
      const dailyErrors7d = errorsOf(NOUS_SCORE_PERIOD_DAYS["7d"]);
      await yieldTick();
      const dailyErrors24h = errorsOf(NOUS_SCORE_PERIOD_DAYS["24h"]);
      await yieldTick();
      const dailyErrors30d = errorsOf(NOUS_SCORE_PERIOD_DAYS["30d"]);
      return { now, timeZone: zone, reset,
        dailyTasks: tasks.flatMap((task) => task.schedule?.recurrence.kind === "DAILY"
          ? [{ id: task.id, title: task.title, createdAt: task.createdAt, time: task.schedule.recurrence.time, timeZone: task.schedule.timeZone,
            nextRunAt: task.schedule.nextRunAt }] : []),
        taskRuns: runs.map((run) => ({ taskId: run.taskId, dueAt: run.dueAt, typed: run.typed })),
        messages: messages.map((message) => ({ id: message.messageId, at: message.createdAt, answeredAt: message.repliedAt ?? message.answeredAt ?? null, doneAt: message.doneAt ?? null, doneId: message.doneId ?? null, waitedMs: message.operatorWaitMs ?? 0 })),
        programs: projects,
        marketing: marketingReport,
        projects: [
          ...(jobs?.funnel.applied ? [{ name: "Job applications", succeeded: jobs.funnel.offers, tried: jobs.funnel.applied, what: "sent got an offer",
            since: firstDay(jobs.applications.map((row) => row.week ? row.appliedAt : null)) }] : []),
          ...[cryptoProject(crypto, now)].filter((entry) => entry !== null),
          ...(freelance?.proposals.length ? [{ name: "Freelance", succeeded: freelance.won, tried: freelance.proposals.length, what: "proposals won a contract",
            since: firstDay(freelance.proposals.map((message) => message.sentAt ?? message.createdAt)) }] : [])],
        // Idle: every pane not in a turn with no browser in use (done, idle, waiting, CLI not running, non-CLI); a CLI pane whose state could not be read counts only from a finished report, as it may be in a turn.
        panes: panes.map((pane) => {
          const sample = samples.find(({ room }) => room.id === pane.roomId)?.sample;
          const state = sample?.activity[pane.id];
          const report = reports.find((entry) => entry.paneId === pane.id);
          const finished = report && (report.status === "DONE" || report.status === "FAILED") ? report.at : null;
          const browserUse = live.get(pane.id);
          // Not idle: waiting on its provider's quota (operator 14/11), or a copilot pane Standing orders may not close (4/12 Finn: scheduled posts).
          const working = state === "working" || browserUse === null || waitsForQuota(sample?.details[pane.id]) || copilotPaneKept(pane, copilotKept);
          // shortcut: with no status time (a CLI not running, a non-CLI pane) it is idle since its last report or update; read the session's end if this charges early.
          const idleFrom = state ? sample?.details[pane.id]?.since ?? report?.at ?? pane.updatedAt : isCliPane(pane) ? finished : report?.at ?? pane.updatedAt;
          // A browser used after the pane went idle moves its idle start to that use.
          const since = idleFrom && browserUse && Date.parse(browserUse) > Date.parse(idleFrom) ? browserUse : idleFrom;
          return { id: pane.id, title: pane.paneName ?? pane.title, mode: pane.mode, idleSince: working ? null : since };
        }),
        dailyErrors: dailyErrors7d,
        periods: { "24h": { dailyErrors: dailyErrors24h }, "30d": { dailyErrors: dailyErrors30d } },
        goals: activeGoals.map((goal) => ({ ...goal, progressDays: goalProgressDays(goal, goalEvents, goalPlanReports, zone) })),
        plans: open.filter((plan) => !planIsParked(plan)).map((plan) => ({ id: plan.id, title: plan.title ?? plan.text.slice(0, 80), createdAt: plan.parked?.resumedAt ?? plan.createdAt, // a reopened plan's age starts at its reopen (operator 4/12)
          working: activity.get(plan.id)?.pane?.state === "working", stalled: activity.get(plan.id)?.reason ?? null,
          progress: plan.progressPercentage, pane: activity.get(plan.id)?.pane?.label ?? null,
          waits: activity.get(plan.id) && !activity.get(plan.id)!.openStep ? activity.get(plan.id)!.nextStep ?? "no open step" : null, parkable: [map.nodes.get(plan.id)?.hold].some((hold) => hold && hold.kind !== "NOUS" && ["PLAN", "DEPENDENCY"].includes(hold.source)), held: [planHoldText(map, plan.id, zone),
            planNeedsYou.missing(owner, plan.id) ? `has no Needs you item (${planNeedsYou.missing(owner, plan.id)}): raise its Needs you with about, its pane and the page's tab as target (space_notify_operator, plan ${plan.id})` : null].filter(Boolean).join("; ") || null })),
        // What the working panes are on, so a costly variable no pane works on is named first (score.ts covered).
        working: [...open.filter((plan) => activity.get(plan.id)?.pane?.state === "working").map((plan) => plan.title ?? plan.text.slice(0, 200)),
          // Stored upper case (pane-reports.ts): the lower-case "started"/"progress" here before 14/11 matched nothing, so only a HEARTBEAT covered a variable.
          ...reports.filter((report) => report.status === "STARTED" || report.status === "PROGRESS" || report.status === "HEARTBEAT").map((report) => `${report.summary} ${report.next ?? ""}`)],
        waits: (await followupsRepository.list(owner, 0)).filter((item) => item.status === "OPEN").map((item) => item.note), operatorAsks: await paneReports.operatorAsksSince(owner, new Date(now - NOUS_SCORE_PERIOD_DAYS["30d"] * 86_400_000).toISOString()),
        // 23/11 (lessons ×6 briefed to a third pane): each pane's latest report lost the review the moment its pane took the next task; read them by time.
        finished: (await paneReports.finishedSince(owner, new Date(now - NOUS_SCORE_PERIOD_DAYS["7d"] * 86_400_000).toISOString()).catch(() => []))
          .map((report) => ({ at: report.at, text: `${report.summary} ${report.next ?? ""}` })),
        // A parked plan, open (operator 18/12) or closed, is not finished: it costs under Parked plans (from its last move) instead of Open plans or Plans completed.
        parked: plans.filter(planIsParked).map((plan) => {
          const open = plan.parked.conditions.filter((entry) => entry.state === "OPEN");
          const named = (entry: (typeof open)[number]) => `${entry.id} ${entry.who}: ${entry.what}`;
          return { id: plan.id, title: plan.title ?? plan.text.slice(0, 80), progress: plan.progressPercentage, since: new Date(parkedSince(plan)).toISOString(),
            met: plan.parked.conditions.length - open.length, total: plan.parked.conditions.length,
            own: open.filter((entry) => entry.who === "NOUS" || entry.who === "AGENT").map(named), waits: open.filter((entry) => entry.who !== "NOUS" && entry.who !== "AGENT").map(named) };
        }),
        completedPlans: plans.filter((plan) => plan.isCompleted && !planIsParked(plan)).map((plan) => ({ id: plan.id, title: plan.title ?? plan.text.slice(0, 80), at: plan.lastProgressAt ?? plan.lastUsedAt })),
        // Not done counts as open (operator 6/11 nous_msg:2c610048), once per message.
        requests: scoreRequests(openRequestsOf(notes),
          (await nousRequests.page(owner, { status: "IN_PROGRESS", limit: Number.MAX_SAFE_INTEGER })).requests,
          // Every Not done whatever its age, since a stuck one costs more each day, in every range: the Requests tab's whole Not done list (one cached derive), not the 30-day messages read (nous_msg:583c7629).
          (await nousRequests.page(owner, { status: "NOT_DONE", limit: Number.MAX_SAFE_INTEGER })).requests),
        done: done.map((record) => ({ id: record.id, title: record.title, at: record.createdAt })),
        utilization: average === null ? null : { value: average, target: utilization!.target, what: utilization!.averages.today.value !== null ? "Today's average" : "Now" },
        lostAtResets: (await readLost(NOUS_SCORE_PERIOD_DAYS["30d"])) ?? [], work: await workUnits.days(owner),
        browsers,
        approvals: await approvalsOf(owner, decisions, since),
        scorecard: card };
    } });
  const sharedFiles = createNousSharedFiles({ repository, getArtifact: async (id) => Promise.resolve(store.getArtifact(id)), rooms: async (owner) => Promise.resolve(store.listRooms(owner)) });
  // Startup programs (plan clipboard:17yLAnH5ZpyF): the Nous page's registry, kept current by space_programs.
  const programsRepository = databaseUrl ? PostgresNousProgramsRepository.fromConnectionString(databaseUrl) : new InMemoryNousProgramsRepository();
  // R73 (operator 4/11 15:04 WIB): approvals, rejections and amounts reach the operator's Updates from the registry itself.
  const operatorUpdates = createOperatorUpdates({ notifications: options.notifications, language: async (owner) => agentLanguageOf(await store.getUserSettings(owner)),
    notice: async (owner, key, line, items) => { await late.service?.notice(owner, key, line, undefined, items ? { items } : {}); } }); const programRound = createProgramRound({ notes: repository, notice: async (owner, key, line, items, alone) => { await late.service?.notice(owner, key, line, undefined, { items, alone }); } });
  const programs = createNousPrograms({ repository: programsRepository, updates: operatorUpdates, warn: (error, message) => app.log.warn({ err: error }, message),
    // The journal and the file's last revision live next to the file; dev cannot write there (ReadWritePaths) and keeps them in memory.
    ...(options.config.instance === "stable" ? { journalDir: process.env.SPACE_NOUS_PROGRAMS_DIR || NOUS_PROGRAMS_IMPORT_DIR } : {}),
    kept: async (owner, key, text) => {
      await options.notifications.raise({ ownerUserId: owner, roomId: null, paneId: null, source: "NOUS", kind: "PROGRAMS_FILE_KEPT", severity: "ATTENTION",
        title: "Startup programs: a file rewrite was kept from undoing the registry", body: text, link: { surface: "nous", target: "updates" }, dedupeKey: `nous:${key}`,
        payload: {}, telegram: null });
      await late.service?.notice(owner, key, text);
    } });
  // Nous's lessons as a memory (operator 31/10 16:25 WIB): every lesson recalled by relevance with Space Memory's own embeddings.
  // RSI step 5: every lesson a recall returns is counted (nous_lesson_stats), so the review can name the ones no turn recalls.
  const lessons = countLessonsShown(createNousLessons({ notes: (owner) => repository.listNotes(owner), setNote: (owner, key, text) => repository.setNote(owner, key, text),
    ...(options.memoryEmbedding ? { embed: options.memoryEmbedding } : {}), warn: (error, message) => app.log.warn({ err: error }, message) }), (owner, keys) => lessonStatsRepository.shown(owner, keys));
  // Marketing (operator 5/11 10:42 WIB, plan clipboard:netzt-nNvtBL): every post, platform and stats source, read when the page or Nous asks.
  const marketing = options.copilots.marketing ? createNousMarketing({ read: async (owner) => {
    const service = options.copilots.marketing!;
    const mailCampaigns = options.copilots.mailCampaigns;
    const since = historySince(await store.getUserSettings(owner));
    const [posts, metrics, mail, site, installs] = await Promise.all([service.listPosts(owner, {}),
      // technical: 70 days covers the 30-day trend's own 30-day window and its snapshot lookback
      service.listMetrics(owner, new Date(Date.now() - 70 * 86_400_000).toISOString().slice(0, 10)),
      mailCampaigns ? mailCampaigns.campaigns(owner).then((campaigns) => Promise.all(campaigns.filter((campaign) => campaign.status !== "DRAFT").map(async (campaign) => {
        const stats = await mailCampaigns.stats(owner, campaign.id);
        return { name: campaign.name, status: campaign.status, sent: stats.byStatus.SENT ?? 0, replied: stats.replied, bounced: stats.bounced.hard + stats.bounced.soft, unsubscribed: stats.unsubscribed };
      }))) : null,
      readSiteVisits(since),
      readFile(INSTALL_PINGS_PATH, "utf8").then((log) => summarizeInstallPings(log).installs.filter((row) => row.firstSeenAt >= since), () => null)]);
    return { posts, metrics, mail, site, installs, ga4Configured: Boolean(ga4ConfigFromEnv()), trafficConfigured: Boolean(process.env.SPACE_GITHUB_TRAFFIC_TOKEN), devtoConfigured: Boolean(process.env.SPACE_DEVTO_API_KEY), now: Date.now() };
  } }) : null;
  /** space_settle_decision and POST /api/nous/decisions/:id/settle (audit 6/11): an approved decision's outcome marked done with proof, or void. */
  const settleDecision = async (owner: string, id: string, { state, proof, reason }: { state: "DONE" | "VOID"; proof: string | null; reason: string }) => {
    const decision = await repository.getDecision(owner, id);
    if (decision?.status !== "APPROVED") return decision;
    await repository.setDecisionOutcome(owner, id, state === "DONE" ? `Done (marked by Nous): ${proof} — ${reason}` : `Void (marked by Nous): ${reason}`);
    await Promise.resolve(store.recordAuditEvent({ actorUserId: owner, traceId: makeSpaceId("trace"), action: "nous.decision_settle", targetType: "nous_decision", targetId: id,
      metadata: { state, proof, reason, previousOutcome: decision.outcome } })).catch((error) => app.log.warn({ err: error }, "Nous decision settle audit failed."));
    return decision;
  };
  const approvedPane = createApprovedPaneDelivery({ store, repository, inspectPane: options.inspectPane, answerCli: options.answerCli, held, executeAction, warn: (err, message) => app.log.warn({ err }, message) });
  const handoverRecords = options.controlRepository ? controlQuotaHandovers(options.controlRepository) : null;
  const tools = createNousTools({
    lessons, examplestore,
    ...(marketing ? { marketing } : {}), ...(options.copilots.social ? { social: options.copilots.social } : {}),
    // R53 (goal 7365014c): the operator's saved rules answer a decision before it is asked; R65: and a card's item.
    ...(memoryMonthly ? { operatorRules: async () => operatorRules(await monthlyEntries()), cardMemory } : {}),
    // R66: the device records answer an app-version question, and Space Memory's embeddings tell a card's subject.
    ...(options.notifications.listPushDevices ? { appDevices: (owner: string) => options.notifications.listPushDevices!(owner, null) } : {}),
    ownerQuiet: async (owner: string) => ownerQuietNow(await store.getUserSettings(owner), owner),
    ...(options.memoryEmbedding ? { embed: options.memoryEmbedding } : {}),
    sharedFiles,
    programs, contacts: wireNousContacts(app, { databaseUrl, job: options.config.instanceJobs?.["nous-contacts-sync"], mail: options.copilots.mail, programs, routeOptions: options.routeOptions, owner: (request) => nousOwner(options, request), assertPerson: (request) => assertPerson(options, request), parseQuery: options.parseQuery }),
    operatorUpdates,
    ...(options.config.installRoot ? { transfer: createTransferService({ installRoot: options.config.installRoot, databaseUrl: options.config.databaseUrl ?? null }) } : {}),
    ...(options.cliUpdateAllRunner ? { cliUpdate: createNousCliUpdate({ runner: options.cliUpdateAllRunner, runtimeSettings: async () => store.listCliRuntimeSettings(),
      notice: (owner, key, line) => late.service?.notice(owner, key, line),
      audit: async (owner, scope, ended) => { await store.recordAuditEvent({ actorUserId: owner, traceId: makeSpaceId("trace"), action: "nous.cli_update", targetType: "cli_update_all",
        targetId: scope, metadata: ended.result ? { overallStatus: ended.result.overallStatus, runtimeCount: ended.result.runtimes.length,
          updated: ended.result.runtimes.filter((runtime) => runtime.code.startsWith("UPDATED")).length } : { error: ended.error } }); } }) } : {}),
    // Read only: only the operator spends a reset credit, with the Resources button (operator 14/11 «Τα reset τα κανω μονο εγω!!!»).
    ...(options.ops?.gatewayAdmin ? { resetCredits: createNousResetCredits({
      accounts: async () => (await options.ops!.gatewayAdmin!.listAccounts()).data, zone: async (owner) => ownerWorkingTimeZone(await store.getUserSettings(owner)) }) } : {}),
    sharedMemory,
    siteSignins: siteSigninsFor(store),
    calendarStore: store, ...(options.youtubeToken ? { youtubeToken: options.youtubeToken } : {}), youtubeGateway: () => nousCloudGateway(options.config),
    instanceLinks: () => instanceLinksFor(store),
    claudeAccount,
    ...(mailContext ? { mailContext: (owner: string, refs: NousDecision["refs"], named?: string[]) => mailContext.lines(owner, refs, named) } : {}),
    ...(options.controlRepository ? { liveTrains: async () => (await listReleaseTrains(options.controlRepository!)).filter(isLiveTrain) } : {}),
    publicInstall: options.config.publicDistribution === true,
    subagents,
    ...(tokenUsage ? { tokenUsage } : {}),
    providerRooms: async (owner) => { const state = await tokens(owner); return nousProviderRooms(state.accounts, state.api ?? null, Date.now(), state.geminiPanes); }, ...(options.invoke ? { switchRuntime: switchPaneRuntime(options.invoke) } : {}),
    paceCapEmergency: { ...paceCapEmergency, sends: Boolean(options.priorityPanesJob && options.ops?.gatewayAdmin?.gatewayAdmin) },
    tokenState: async (owner, reason, modelChoice) => {
      const [text, utilization, emergency, zone] = await Promise.all([tokens(owner).then(async (state) => renderNousTokens(state, ownerWorkingTimeZone(await store.getUserSettings(owner)), Date.now(), { settings: await settings(owner), reason, choice: modelChoice })),
        load.summary(owner).catch(() => null), paceCapEmergency.active(owner).catch(() => null), Promise.resolve(store.getUserSettings(owner)).then(ownerWorkingTimeZone)]);
      return [emergency ? paceCapEmergencyText(emergency, zone) : null, text, utilization ? renderNousUtilization(utilization) : null, web.searchOutLine()].filter(Boolean).join("\n");
    },
    followups,
    mutes,
    paneNotices,
    requestDone,
    requests: nousRequests,
    paneWatch,
    ...sendChecks,
    findReport: async (owner: string, reportId: string, where: { paneId: string | null; planId: string | null }) => (where.paneId ? await paneReportsRepository.list(owner, where.paneId)
      : where.planId ? await paneReportsRepository.listForPlans(owner, [where.planId]) : []).find((report) => report.id === reportId) ?? null,
    handoffOpen: (paneId: string) => handoffActive(store, paneId),
    codePageOpen: createCodePageOpen({ store, ...(options.browserAgents ? { agents: options.browserAgents } : {}) }), browserAgents: options.browserAgents,
    paneLastWorkReport: lastWorkReport, queuedPrompts: options.controlRepository ? queuedPromptsReader(options.controlRepository) : undefined,
    pendingWorktreePaths: (panes) => panePendingWorktreePaths(panes),
    paneSince: async (roomId: string, paneId: string) => (await options.readActivity(roomId)).details[paneId]?.since ?? null,
    briefsWaiting: (paneId: string) => { const waiting = briefWatch.waiting(paneId); return waiting ? briefsWaitingText(waiting) : null; },
    copilotRunOn: (owner: string, pane: Pane) => copilotRunWorks(briefSources(options.copilots)[pane.mode], owner, pane),
    stuckPane: (paneId: string) => stuckPanes.get(paneId)?.line ?? null, paneChangedAt: async (owner: string, paneId: string) => (await paneWatchRows.list(owner)).find((row) => row.paneId === paneId)?.changedAt ?? null,
    cliSessionPane: async (sessionId: string) => (await Promise.resolve(store.getPaneCliSession(sessionId)))?.paneId ?? null,
    paneMovedFrom: async (roomId: string, name: string) => {
      const moves = await Promise.resolve(store.listAuditEventsSince?.({ actions: ["pane.move"], since: new Date(Date.now() - 7 * 86_400_000).toISOString() }) ?? []);
      const key = name.trim().toLowerCase();
      return moves.find((move) => move.metadata.sourceRoomId === roomId && String(move.metadata.sourcePaneName ?? "").trim().toLowerCase() === key)?.targetId ?? null;
    },
    closeOperatorPanes: async (owner) => (await settings(owner)).standingOrders.closeOperatorPanes, paneIdleMs: (owner) => ownerIdleMs(store, owner),
    closeouts: { saveRequested: (owner, roomId, paneIds) => late.standing!.saveRequested(owner, roomId, paneIds), closed: (owner, paneIds) => late.standing!.closed(owner, paneIds), gave: (owner, key, paneId) => late.standing!.gave(owner, key, paneId),
      roomCloseouts: (owner, roomId) => late.standing!.roomCloseouts(owner, roomId), saveRepeats: (owner, paneIds) => late.standing!.saveRepeats(owner, paneIds),
      savedUnprompted: (owner, paneIds) => late.standing!.savedUnprompted(owner, paneIds) },
    paneReports: async (owner, pane, limit) => {
      const clock = await ownerClock(owner), timeline = (await (async () => paneTimeline(store, pane.id, historySince(await store.getUserSettings(owner))))().catch(() => [])).slice(0, limit);
      // Pane Watch step 4: the pane's own history beside its reports; `limit` bounds both, a higher limit reads more.
      return paneReportsText(paneLabel(pane), await paneReports.list(owner, pane.id, limit), clock) + (timeline.length ? `\n\nIts Pane Watch timeline, newest first (${timeline.length} shown; a higher limit reads more):\n${paneTimelineLines(timeline, clock).join("\n")}` : "");
    },
    quotaWaits: async (roomId) => { const sample = await options.readActivity(roomId);
      return Promise.all(sample.data.filter((pane) => waitsForQuota(sample.details[pane.id])).map(async (pane) => { const detail = sample.details[pane.id]!;
        const handed = await handoverRecords?.get(pane.id).catch(() => null);
        return { paneId: pane.id, label: paneLabel(pane), since: detail.since ?? null, resetsAt: detail.resetsAt ?? null,
          handedOver: handed?.value.status === "HANDED_OVER" && handoverCovers(handed.value, pane.id, detail.since ?? null) }; })); },
    paneDoneSince: async (owner, paneId, since) => (await paneReports.list(owner, paneId, 50)).some((report) => (report.status === "DONE" || report.status === "FAILED") && Date.parse(report.at) > since),
    paneDoneReport: async (owner, paneId, since) => { const done = (await paneReports.list(owner, paneId, 50)).find((entry) => entry.status === "DONE" && entry.at >= since); return done ? `${paneId} reported done ${done.at.slice(11, 16)} UTC: ${done.summary}` : null; },
    ...(options.vault ? { vault: options.vault, vaultProtection: options.vault.protection } : {}),
    ...(options.browser ? { browser: options.browser } : {}),
    ...(options.config.browserEvidenceEnabled && options.config.browserEvidenceChromePath ? { urlLook: createUrlLook({ chromePath: options.config.browserEvidenceChromePath }) } : {}),
    lastScreenshot: async (paneId) => (await store.listArtifactsPage({ paneId, kind: "SCREENSHOT", page: 1, pageSize: 1, sortOrder: "desc" })).data[0] ?? null,
    world: async (owner, reason, modelChoice, section) => { const read = await world(owner, reason, modelChoice); return section ? promptSection(read.sections, section) : read.text; },
    rooms: liveRooms, operatorRooms: async (owner) => (await store.listRooms(owner)).filter((room) => nousSeesRoom({ ...room, nousExcluded: false })),
    createRoom: async (owner, name, traceId) => store.createRoom({ name, initialPaneCount: 0 }, traceId, owner),
    // R10-7: closed panes too (the tools filter them); the store's default left them out, so no closed-pane path ever ran on stable.
    listPanes: async (roomId) => store.listPanes(roomId, true),
    roomTool: (name, args, ctx) => options.roomTools.execute(name, args, ctx),
    ...(held && serverLoad ? { held: { level: async () => (await serverLoad.read()).level, hold: held.hold, holdPaidBrief: held.holdPaidBrief } } : {}),
    plans: {
      list: async (owner, includeCompleted) => allPages((page) => store.listClipboardItems(owner, { source: "PLAN", includeCompleted, page, pageSize: 100 })),
      get: async (owner, id) => store.getClipboardItem(owner, id),
      update: async (owner, id, input) => {
        const map = input.waitsOn !== undefined || input.parked !== undefined;
        const before = map ? await Promise.resolve().then(() => store.getClipboardItem(owner, id)).catch(() => null) : null;
        const plan = await store.updateClipboardItemProgress(owner, id, input);
        // A plan set to wait on the operator gets its Needs you item in the same call; a newly started wait is asked again even if the operator answered the same words before.
        if (map) await planNeedsYou.sync(owner, before && !operatorWait(before) ? [id] : []).catch((error) => warn(error, "Plan Needs you sync failed."));
        return plan;
      }
    },
    tasks: {
      list: async (owner) => [
        ...await allPages((page) => store.listTaskItems(owner, { status: "RUNNING", page, pageSize: 100 })),
        ...await allPages((page) => store.listTaskItems(owner, { status: "OPEN", page, pageSize: 100 }))
      ],
      add: async (owner, input) => assertTaskPlan(store, owner, input.planId).then(() => store.upsertTaskItem({ ownerUserId: owner, title: input.title, objective: input.objective, status: "OPEN",
        source: "AGENT", roomId: input.roomId, paneId: input.paneId, paneTitle: input.paneTitle, schedule: input.schedule, ...(input.runtimeId ? { runtimeId: input.runtimeId } : {}), ...(input.planId ? { planId: input.planId } : {}) })),
      async update(owner, id, input) {
        const task = await assertTaskPlan(store, owner, input.planId).then(() => store.updateTaskItem(owner, id, input));
        // The same record a pane's PATCH writes (task-agent-routes.ts): 0326 found no clear for Nous's 9/11 pause of Temporal rustls without it.
        await Promise.resolve(store.recordAuditEvent({ actorUserId: owner, traceId: makeSpaceId("trace"), action: "task.agent.update", targetType: "task_item", targetId: id,
          metadata: { status: input.status, schedule: input.schedule === undefined ? undefined : Boolean(input.schedule), by: "nous" } }))
          .catch((error) => app.log.warn({ err: error }, "Nous task update audit failed."));
        return task;
      },
      // By id: saving the objective again (13/11 Grants) hit a stale hash and left an unscheduled copy on the new pane, the task on its closed one.
      rebind: async (owner, id, binding) => { await refuseLeavingMailPane(store, owner, id, binding.paneId); return store.bindTaskItem(owner, id, binding); }
    },
    clipboard: {
      list: async (owner, query) => allPages((page) => store.listClipboardItems(owner, { ...query, page, pageSize: 100 })),
      save: async (input) => store.upsertClipboardItem(input),
      complete: async (owner, id, completed) => store.setClipboardItemCompleted(owner, id, completed),
      remove: async (owner, id) => { await store.deleteClipboardItem(owner, id); }
    },
    memory: memory && {
      // The canonical reader answers every match (it does not page): the page is cut here.
      recall: async (query, offset) => (await memory.list(listMemoryQuerySchema.parse({ q: query.slice(0, 200) })))
        .slice(offset, offset + NOUS_MEMORY_PAGE),
      save: (input, traceId) => memory.save(input, traceId)
    },
    paneNeeds: (owner) => allNotifications(options.notifications.list, owner, { status: "NEEDS_YOU" }),
    askOwnHosts: async (owner) => (await settings(owner)).askOwnHostChanges,
    notifications: {
      list: async (owner) => (await allNotifications(options.notifications.list, owner, { status: "WAITING", excludeSource: "NOUS" })).filter(waitsOnOperator),
      resolve: async (owner, id, reason) => Boolean(reason
        ? await options.notifications.setStatus(owner, id, "RESOLVED", { resolvedReason: reason, resolvedBy: "nous" }, `Nous: ${reason}`)
        : await options.notifications.setStatus(owner, id, "RESOLVED", { resolvedReason: "Nous closed it without giving a reason", resolvedBy: "nous" })),
      get: (owner, id) => options.notifications.get(owner, id),
      releaseHeldForNous: (owner, id) => options.notifications.releaseHeldForNous(owner, id),
      closedQuestions: async (owner, source) => (await allNotifications(options.notifications.list, owner, { status: "ALL", source }))
        .filter((item) => isCopilotQuestion(item) && (item.status === "RESOLVED" || item.status === "ACKED")),
      ...(nousDb ? { elsewhere: nousDb.notificationElsewhere } : {})
    },
    releaseTrain: (input, by) => options.releaseTrain(input, by),
    setNote: (owner, key, text) => repository.setNote(owner, key, text),
    listNotes: (owner) => repository.listNotes(owner),
    // The newest 500 dialogue rows, as the turn history reads them (no tool rows).
    listConversation: (owner) => repository.listMessages(owner, 500, 0), previewHold: (owner, ask) => previewHold(() => loadPreviewRequests(repository, owner), ask),
    answerPrompt: (pane, input, traceId) => options.answerCli(pane, input, traceId),
    ...(options.pressKeys ? { pressKeys: options.pressKeys } : {}),
    allowances: async (owner) => { const value = await settings(owner); return { promote: value.mayPromote, warm: value.mayApproveWarm, neverBuy: value.neverBuy, turbo: value.turboMode }; }, coversApproval: (owner) => coversApproval(owner),
    ask: (input, askOptions) => late.service!.ask(input, askOptions),
    withdraw: async (owner, id, reason, answeredInChat, replacedBy) => {
      const withdrawn = await late.service!.withdraw(owner, id, reason, answeredInChat, replacedBy);
      return withdrawn?.answer?.startsWith("Answered in the chat") ? "IN_CHAT" : Boolean(withdrawn);
    },
    decision: (owner, id) => repository.getDecision(owner, id),
    settleDecision, approvedRerun: approvedPane.rerun,
    replyNow: (owner, turnId, text) => late.service!.replyNow(owner, turnId, text), laneReport: (owner, turnId, report) => late.service!.laneReport(owner, turnId, report), laneAssign: (owner, task) => late.service!.laneAssign(owner, task), operatorTurnMessages: (owner) => late.service?.operatorTurnMessages(owner) ?? [],
    copilots,
    paneBoard: async (owner) => renderPaneBoard(await paneBoard.board(owner)),
    // Access everywhere (operator order 2026-10-19, plan clipboard:ajcJqa3IW6Eh): the Council, files and mail, all as the operator.
    ...(options.council ? { council: options.council } : {}),
    ...(options.liveHistory ? { liveHistory: options.liveHistory } : {}),
    ...(options.copilots.design ? { design: options.copilots.design } : {}),
    ...(options.copilots.mailCampaigns ? { mailCampaigns: options.copilots.mailCampaigns } : {}),
    ...(options.copilots.video ? { video: options.copilots.video } : {}),
    files,
    // The workbench (plan clipboard:GZNzxm7FNwjM): Agent Files from its own folder, the web, network checks, git, queues, decisions and costs.
    agentFiles: { add: addAgentFile },
    web,
    git: createNousGit(),
    ...(nousDb ? { db: nousDb, copilotMemory: (owner: string, query: string) => nousDb.memories(owner, query), railDecisions: nousDb.railDecisions } : {}),
    ledger: (owner: string, since: string) => repository.listLedger(owner, since),
    // Queue 28/10 01:03 (goal ab5f85bd): Nous lists its rooms' pane browser tabs and closes finished ones no fence, handoff or lease holds.
    ...(options.browser ? { browserTabs: async (owner: string) => {
      const rooms = new Set((await liveRooms(owner)).map((room) => room.id));
      const control = options.paneBrowserAccounts?.current;
      return Promise.all((await browserCensus({ store })).sessions.filter((row) => rooms.has(row.roomId)).map(async (row) => {
        const pane = control ? await Promise.resolve(store.getPane(row.paneId)).catch(() => null) : null;
        return { ...row, route: pane ? await control!.route(pane).catch(() => null) : null } as BrowserTabsRow;
      }));
    } } : {}),
    browserLimits: async (owner: string) => browserLimitsLine(await store.getUserSettings(owner)),
    ...(options.browser ? { browserSessionActive: async (paneId: string) => Boolean(await store.getActivePaneBrowserSession(paneId)) } : {}),
    ownerTimeZone: async (owner: string) => ownerWorkingTimeZone(await store.getUserSettings(owner)), ownerChosenTimeZone: async (owner: string) => ownerChosenTimeZone(await store.getUserSettings(owner)),
    ...(options.browser?.closePage ? { closeBrowserTab: async (pane: Pane, tabId: string, traceId: string) => {
      const session = await store.getActivePaneBrowserSession(pane.id);
      if (!session?.pages.some((page) => page.pageId === tabId)) throw new Error(`No open tab ${tabId} in that browser: read space_browser_tabs again.`);
      if (await store.getActiveBrowserHandoffRequest(session.sessionId)) throw new Error("A handoff is open on this browser: its tabs stay until it ends.");
      if (await store.getActiveBrowserControlLease(session.sessionId)) throw new Error("The operator or an agent holds this browser: its tabs stay until they let go.");
      if ((await vaultFencedTargets(store, pane.id)).includes(tabId)) throw new Error("A Vault fill or a finished handoff fences this tab: it stays.");
      await options.browser!.closePage!(pane, tabId, traceId);
    } } : {}),
    ...(options.browser && options.paneBrowserAccounts ? { setBrowserRoute: async (owner: string, pane: Pane, route: FreelanceEgressRoute, traceId: string) => {
      // The CLI VPN routes are the server's: like the pane's toolbar choice and the CLI bridge, only an ADMIN's panes take one.
      if ((await store.getControlActor(owner))?.role !== "ADMIN") throw new Error("The browser's network route needs an ADMIN owner.");
      const control = options.paneBrowserAccounts!.current;
      if (!control) throw new Error("The browser's network route is unavailable on this runtime.");
      return control.setRoute(owner, pane, route, traceId, { holderType: "AGENT", holderId: "nous" });
    } } : {}),
    queues,
    decisions: (owner, limit, statuses) => repository.listDecisions(owner, { limit, ...(statuses ? { statuses } : {}) }),
    turnCosts: (owner, days) => late.service!.turnCosts(owner, days),
    goals: { list: (owner, listOptions) => goals.list(owner, listOptions), recordUpdate: (owner, args, turnId) => goals.recordUpdate(owner, args, turnId) },
    ...(options.copilots.mail ? { mail: nousMailDeps(options.copilots.mail) } : {}),
    progress: (owner) => progress(owner),
    ...(lastAnswer ? { lastAnswer } : {}),
    away, imageEdit: createNousImageEdit({ attachments: () => late.attachments ?? null, config: options.config }), showImage: async (owner, input) => { if (!late.attachments) throw new Error("Chat attachments are not ready."); return (await late.attachments.storeImage(owner, input)).attachment.id; }
  });
  // Telegram two-way (2026-10-24): one owner per paired chat, the one whose "Talk to Nous from Telegram" is on; several → none.
  const telegramOwner = async (): Promise<string | null> => {
    const owners = [...new Set([...(await store.listRooms()).map(ownerOf), "user:operator"])];
    const on: string[] = [];
    for (const owner of owners) if ((await settings(owner).catch(() => null))?.telegramInbound) on.push(owner);
    if (on.length > 1) app.log.warn({ owners: on.length }, "Nous Telegram: more than one owner wants the paired chat; none takes it.");
    return on.length === 1 ? on[0]! : null;
  };
  const telegram = options.telegram ? createNousTelegram({ ...options.telegram, owner: telegramOwner, service: { send: (owner, text, sendOptions) => late.service!.send(owner, text, sendOptions),
    answer: (owner, id, input, answerOptions) => late.service!.answer(owner, id, input, answerOptions) }, decision: (owner, id) => repository.getDecision(owner, id), appOnly: managedBox(options.config), log: app.log }) : null;
  const ruleReviews = wireRuleReviews(app, { repository, store, ownRoot, late, routeOptions: options.routeOptions, owner: (request) => nousOwner(options, request), assertPerson: (request) => assertPerson(options, request), memoryMonthly, memory }, options.copilots.mail); const ruleReview = ruleReviews.decisions; const service = late.service = createNousService({ ...(ruleReview ? { ruleReview } : {}), // rule review: operator 17/12
    gatewayCost: options.ops?.gatewayAdmin?.turnRequestLogs ? async (turnId, since, until) => turnCallsCost(await options.ops!.gatewayAdmin!.turnRequestLogs!(turnId, since, until)) : undefined,
    repository, runner, tools, world, settings, cloudBox: managedBox(options.config), cloudBrowser: options.config.browserSessionsEnabled === true, welcomeLanguage: async (owner, browserLanguages) => agentWritingLanguageOf(await store.getUserSettings(owner), browserLanguages), annotate: (owner, text) => fileMentions.annotate(owner, text), linkAttachments: (owner, messageId, ids) => late.attachments?.link(owner, messageId, ids) ?? Promise.resolve(),
    ...namedRefChecks((owner, id) => options.notifications.get(owner, id)),
    onOperatorMessage: (owner, at) => { noteOperatorActive(owner, at); void options.notifications.releaseQuietHeld?.(owner).catch(() => {}); score.changed(owner); }, onAnswer: (owner, message) => late.followUp?.answered(owner, message),
    requestActed: (owner, keys) => requestDone.acted(owner, keys),
    requestsNamed: (owner, requests, replyTo) => requestDone.named(owner, requests, replyTo),
    // shortcut: only Mail reviews have requiresReview memories (Marketing, Freelance and Job pass no review flag yet); add theirs when they do.
    reviewRequiredBy: async (owner, action) => action.copilot === "MAIL" && options.copilots.mail ? options.copilots.mail.reviewRequiredBy(owner, action.itemId) : null, reviewSenders: async (owner, action) => action.copilot === "MAIL" && options.copilots.mail ? options.copilots.mail.reviewSenders(owner, action.itemId, /^edit$/i.test(action.decision) ? action.text : undefined) : [],
    reviewUnsendable: async (owner, action, mail = options.copilots.mail) => !mail ? null : action.type === "MAIL_SEND" ? approvedMailUnsendable(mail, owner, action.mail) : action.copilot === "MAIL" ? mail.reviewUnsendable(owner, action.itemId) : null,
    planTitle: async (owner, id) => { const plan = await store.getClipboardItem(owner, id); return plan ? planTitleOf(plan) : null; }, planBlockedSteps: async (owner, id) => ((await store.getClipboardItem(owner, id))?.steps ?? []).filter((step) => step.status === "BLOCKED").map(({ order, title }) => ({ order, title })),
    selectModel: pickModel,
    // Transitions enqueue a notice while monitor.read is still completing: use its freshly stored state here.
    tokenMode: async (owner) => {
      const current = tokenMonitor.current(owner);
      return current?.provider === nousProvider(await settings(owner)) ? current.mode : (await tokens(owner)).mode;
    },
    ...(telegram ? { telegram: { answer: telegram.answer, decisionCard: telegram.decisionCard } } : {}),
    goals, lanes: { on: async (owner) => { const saved = await settings(owner); return new Set(NOUS_LANE_IDS.filter((id) => saved.lanes?.[id]?.enabled !== false)); }, ...(serverLoad ? { load: async () => (await serverLoad.read()).level } : {}), checked: async (owner, paneId) => (await paneWatch.list(owner)).find((check) => check.paneId === paneId) ?? null },
    async saveSettings(owner, value) {
      const saved = withoutFunding(nousSettingsWithProvider(nousSettingsSchema.parse((await store.updateUserSettings(owner, { nous: value })).nous ?? value)));
      settingsCache.set(owner, { value: saved, expires: Date.now() + SETTINGS_CACHE_MS });
      return saved;
    },
    notifications: nousNotifications,
    executeAction,
    // "May delete what Nous created": a copy of each file goes to Nous's own folder (nous/deleted/<day>) before the delete, then one audit row.
    deleteOwn: {
      artifacts: (ids) => Promise.all(ids.map((id) => Promise.resolve().then(() => store.getArtifact(id)).catch(() => null))),
      async keep(_owner, ids) {
        const day = new Date().toISOString().slice(0, 10);
        await mkdir(join(ownRoot, "deleted", day), { recursive: true });
        for (const id of ids) {
          const artifact = await store.getArtifact(id);
          const name = String(artifact.metadata.originalFilename ?? "file").replace(/[^\w.-]+/g, "_").slice(0, 120);
          await copyFile(localArtifactFilePath({ artifactRoot, artifact }), join(ownRoot, "deleted", day, `${id.replace(/[^\w-]+/g, "_")}-${name}`));
        }
        return `nous/deleted/${day}`;
      },
      audit: async (owner, decisionId, ids, keptIn) => { await store.recordAuditEvent({ actorUserId: owner, traceId: makeSpaceId("trace"), action: "nous.allowance.delete_own",
        targetType: "nous_decision", targetId: decisionId, metadata: { [ids.every((id) => id.startsWith("artifact:")) ? "artifactIds" : "testTargets"]: ids, keptIn } }); },
      // R27-1: every creation record an agent pane wrote with scripts/space-test-resource.mjs (the audit log is never pruned).
      async testResources(owner) {
        const rows = await Promise.resolve(store.listAuditEventsSince?.({ actions: [TEST_RESOURCE_CREATED], since: "1970-01-01T00:00:00.000Z" }) ?? []);
        return rows.filter((row) => row.actorUserId === owner).flatMap((row) => {
          const { host, vmid, snapshot, paneId } = row.metadata as { host?: unknown; vmid?: unknown; snapshot?: unknown; paneId?: unknown };
          const target = nousTestTargetSchema.safeParse({ host, vmid, ...(typeof snapshot === "string" ? { snapshot } : {}) });
          return target.success ? [{ id: row.id, host: target.data.host, vmid: target.data.vmid, snapshot: target.data.snapshot ?? null, paneId: typeof paneId === "string" ? paneId : null }] : [];
        });
      }
    },
    // "May publish after a green lab proof" reads the live train and its lab proof; "May run guarded host restarts" (R16-1) reads a restart's preconditions from the queues, browser census and panes.
    mayRestartHosts: {
      async facts(owner: string, host: "BROWSER_HOST" | "PANE_HOST") {
        const stableIdle = stableQueueIdle(await queues().catch(() => null));
        const census = await browserCensus({ store }).catch(() => null);
        const browsersHeld = census ? census.sessions.filter((row) => row.control || row.handoff || row.fencedTabs > 0).length : null;
        let panesMidTurn: number | null = 0;
        if (host === "PANE_HOST") for (const room of await liveRooms(owner)) for (const pane of await Promise.resolve(store.listPanes(room.id))) {
          if (pane.isClosed || !pane.terminalRuntimeId || panesMidTurn === null) continue;
          const state = await options.inspectPane(pane).then((observed) => observed.state).catch(() => null);
          panesMidTurn = state === null ? null : panesMidTurn + (state === "RUNNING" ? 1 : 0);
        }
        return { stableQueueIdle: stableIdle, browsersHeld, panesMidTurn };
      },
      audit: async (owner: string, decisionId: string, host: string, commit: string | null) => { await store.recordAuditEvent({ actorUserId: owner, traceId: makeSpaceId("trace"),
        action: "nous.allowance.restart_host", targetType: "nous_decision", targetId: decisionId, metadata: { host, commit } }); }
    },
    ...(options.controlRepository ? { mayPublish: {
      async facts(_owner: string, product: string) {
        return { train: (await listReleaseTrains(options.controlRepository!)).find((entry) => entry.product === product && isLiveTrain(entry)) ?? null };
      },
      approve: async (product: string, sourceSha: string) => { await options.releaseTrain({ op: "approve" as ReleaseTrainInput["op"], product, sourceSha }, { roomId: "", pane: null, paneSelf: false, operatorApproved: true }); },
      // R13-15b: a candidate approved on the operator's earlier release OK of its version leaves one audit row.
      audit: async (owner: string, decisionId: string, product: string, sourceSha: string, earlierId: string | null) => { await store.recordAuditEvent({ actorUserId: owner,
        traceId: makeSpaceId("trace"), action: "nous.release_ok", targetType: "nous_decision", targetId: decisionId, metadata: { product, sourceSha, earlierDecisionId: earlierId } }); }
    } } : {}),
    // The texts a send names whole, for the prices line on its card; a refused or cut file reads as null.
    ...(mailContext ? { mailContext: (owner: string, refs: NousDecision["refs"], named?: string[]) => mailContext.lines(owner, refs, named) } : {}),
    fileHashes: (owner, refs) => files.fileHashes(owner, refs),
    ...(options.config.gatewayUrl && !options.config.publicDistribution ? { gatewayUp: async () => (await fetch(`${options.config.gatewayUrl}/health`, { signal: AbortSignal.timeout(5_000) })).ok } : {}),
    sendTexts: async (owner, refs) => (await files.decisionFiles(owner, refs)).map((file) => file.error || file.truncated || file.binary ? null : file.text),
    timeZone: async (owner) => ownerWorkingTimeZone(await store.getUserSettings(owner)),
    language: async (owner) => agentLanguageOf(await store.getUserSettings(owner)),
    chosenLanguage: async (owner) => chosenAgentLanguageOf(await store.getUserSettings(owner)),
    // The operator's message recalls what Space Memory holds via a light scan of the two newest monthly files (cached a minute), never the full reader, whose cold parse blocks the event loop.
    ...(memoryMonthly ? { recall: async (query: string) => recallEntries(await monthlyEntries(), query) } : {}),
    lessons,
    // Plan clipboard:7L5KyWp3kQsP step 1: every card held for Nous and not yet answered, pinned in each turn (one Nous put on its own card is forwarded).
    heldQuestions: async (owner) => (await Promise.all(NOUS_FIRST_SOURCES.map((source) => allNotifications(options.notifications.list, owner, { status: "WAITING", source, payloadHas: "heldForNous" }))))
      .flat().filter((card) => (isNousFirstCard(card) || isNousApproval(card)) && card.payload.heldForNous && typeof (card.payload.heldForNous as { card?: unknown }).card !== "string")
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((card) => ({ card })),
    autonomous: options.autonomous,
    unavailable: () => backend.unavailable(),
    // Space Link (lease.ts): the operator's and decision turns run; Nous's own wait while another SpaceApp's Nous manages this one.
    managed(owner) {
      const held = linkLease(store).holder(owner);
      return held ? `${held.name} (a linked SpaceApp's Nous) manages this SpaceApp since ${held.since.slice(0, 16).replace("T", " ")} UTC: Nous's own turns wait; Take back under Nous's status ends it.` : null;
    },
    // The one switch on a self-hosted install: "Work on my behalf" turns on once Nous can run (Claude Code, or the free OpenCode model on a CLI container from 1.2.0).
    enableNeedsRunner: options.config.publicDistribution === true,
    away, ...(process.env.VITEST === "true" ? {} : { stepLogRoot: join(dirname(artifactRoot), "nous-step-log") }),
    log: { warn: (details, message) => app.log.warn(details, message) }
  });
  // R13-14: a held Security or Monitoring change the copilot superseded withdraws Nous's open decision for it at once.
  for (const copilot of [options.copilots.security, options.copilots.monitoring]) {
    copilot?.onSuperseded((owner, reviewId, evidence) => { void service.withdrawSuperseded(owner, reviewId, evidence).catch(() => 0); });
  }

  // Pane board (plan clipboard:Y9cgKVHFaHrr): one line per pane from a cheap Claude model, only for panes whose data changed.
  const summaries = databaseUrl ? PostgresNousPaneSummariesRepository.fromConnectionString(databaseUrl) : new InMemoryNousPaneSummariesRepository();
  // Where Nous's turns run (dev must never use stable's worker socket): headless Claude Code with no tools at all (agent-chat).
  const runCliMove = createWorkerCliMoveRunner();
  const boardHost = publicHost(options.config);
  const paneBoardRunner: PaneSummaryRunner | null = options.paneBoardRunner ?? (boardHost ? async ({ model, prompt }, signal) => boardHost.claudeAgentChat({ model, effort: "low", prompt }, signal)
    : options.config.publicDistribution || options.config.instance !== "stable" ? null : async ({ model, prompt, traceId }, signal) => runCliMove({
      runtimeId: "cli:claude", model, effort: null, claudeProfile: CLAUDE_GATEWAY_PROFILE, prompt, signal, traceId }));
  async function boardSnapshot(owner: string): Promise<PaneBoardSnapshot> {
    // Milliseconds each read took, logged when the snapshot takes 1 s or more (`nous_board.steps`), to find which read waits while the main thread is free.
    const startedAt = performance.now();
    const steps: Record<string, number> = {};
    const timed = <T>(name: string, read: Promise<T>) => read.finally(() => { steps[name] = Math.round(performance.now() - startedAt); });
    const rooms = await timed("rooms", liveRooms(owner));
    const [samples, reports, notifications, decisions, copilotItems, plans, checks, tasks] = await Promise.all([
      timed("activity", Promise.all(rooms.map(async (room) => ({ room, sample: await options.readActivity(room.id).catch(() => null) })))),
      timed("reports", paneReports.latest(owner).catch(() => [])),
      // READ cards still wait for the operator: only the OPEN and READ cards a pane's line shows (on a pane, above INFO) are read, never every waiting record.
      timed("notifications", allNotifications(options.notifications.list, owner, { status: "WAITING", onPane: true, aboveInfo: true }).catch(() => [])),
      // A decision an allowance holds runs by itself: it waits on no pane's operator (31/10 17:00 WIB).
      timed("decisions", repository.listDecisions(owner, { statuses: ["OPEN"] }).then((open) => open.filter((decision) => !nousDecisionRunsWhen(decision)))),
      timed("copilotItems", Promise.resolve(copilots ? copilots.items(owner).catch(() => []) : [])),
      timed("plans", allPages((page) => store.listClipboardItems(owner, { source: "PLAN", includeCompleted: false, page, pageSize: 100 }))),
      timed("checks", paneWatch.list(owner).catch(() => [])),
      timed("tasks", Promise.all([allPages((page) => store.listTaskItems(owner, { status: "RUNNING", page, pageSize: 100 })), allPages((page) => store.listTaskItems(owner, { status: "OPEN", page, pageSize: 100 }))])
        .then((results) => results.flat()).catch(() => []))
    ]);
    const panes = samples.flatMap(({ sample }) => sample?.data ?? []);
    const work = await timed("copilotWork", copilotWork(owner, panes));
    const nousApprovals = await timed("approvals", coversApproval(owner).catch(() => false));
    const totalMs = Math.round(performance.now() - startedAt);
    if (totalMs >= 1_000) app.log.info({ event: "nous_board.steps", totalMs, steps }, "Slow pane board snapshot steps");
    return { rooms: samples, reports, notifications, decisions, copilotItems, plans, checks, tasks, copilotWork: work, nousApprovals,
      briefsWaiting: Object.fromEntries(panes.flatMap((pane) => { const waiting = briefWatch.waiting(pane.id); return waiting ? [[pane.id, briefsWaitingText(waiting)] as const] : []; })) };
  }
  /** Ask Last step 8: per open copilot pane, the work waiting on the copilot itself (a read that fails counts nothing). */
  async function copilotWork(owner: string, panes: Pane[]): Promise<Record<string, number>> {
    const { marketing, freelance, mail, job } = options.copilots;
    const count = async (pane: Pane): Promise<number> => {
      if (pane.mode === "MARKETING_COPILOT" && marketing) return (await marketing.runView(owner, pane)).backlog;
      if (pane.mode === "FREELANCE_COPILOT" && freelance) return (await freelance.runView(owner, pane)).backlog;
      if (pane.mode === "MAIL_COPILOT" && mail) return (await mail.runView(owner, pane.id)).backlog;
      if (pane.mode === "JOB_APPLY" && job) return jobApplyBacklog(job, owner, pane, (await job.runView(owner, pane.id)).queue);
      return 0;
    };
    return Object.fromEntries(await Promise.all(panes.filter((pane) => !pane.isClosed).map(async (pane) => [pane.id, await count(pane).catch(() => 0)] as const)));
  }
  const paneBoard = createPaneBoard({
    repository: summaries,
    settings: async (owner) => (await settings(owner)).paneBoard,
    active: (owner) => service.active(owner),
    collect: boardSnapshot,
    closeouts: (owner) => late.standing?.roomCloseouts(owner) ?? Promise.resolve([]),
    ...(paneBoardRunner ? { run: paneBoardRunner } : {}),
    publish: (_owner, roomId, paneId) => publishBoard(roomId, paneId),
    log: { warn: (details, message) => app.log.warn(details, message) }
  });
  /** These panes' live browsers for the standing orders (every pane type closes once finished): tabs, holder and last move from the API's own records, no Browser Host call; a failed holder read counts as held. */
  const closeoutFloor = Date.now(); // usedAt lives in memory: after a restart the restart stands for the operator's last Mouse use.
  async function closeoutBrowsers(paneIds: ReadonlySet<string>): Promise<Map<string, CloseoutBrowser> | null> {
    const sessions = await Promise.resolve(store.listActivePaneBrowserSessions()).then((list) => list.filter((session) => paneIds.has(session.paneId))).catch(() => null);
    if (!sessions) return null;
    const read = async <T>(work: () => T | Promise<T>): Promise<{ value: T } | null> => { try { return { value: await work() }; } catch { return null; } };
    return new Map(await Promise.all(sessions.map(async (session) => {
      const [lease, handoff] = await Promise.all([read(() => store.getActiveBrowserControlLease(session.sessionId)),
        read(() => store.getActiveBrowserHandoffRequest(session.sessionId))]);
      const held: CloseoutBrowser["held"] = !lease || !handoff ? "unknown" : handoff.value ? "handoff" : lease.value ? "control" : null; // a fence holds nothing (13/12)
      // Operator 13/12: a browser only on screen is no use; its start, an agent's drive or the operator's Mouse input is (browser-reaper.ts).
      const agents = options.browserAgents, used = Math.max(Date.parse(session.startedAt) || 0, agents?.agentFor(session.paneId)?.at ?? 0,
        agents?.usedAt(session.paneId) ?? closeoutFloor);
      const activeAt = used ? new Date(used).toISOString() : null;
      return [session.paneId, { tabs: session.pages.length, held, activeAt }] as const;
    })));
  }
  /** A YouTube pane's newest playback save; a read that fails counts as now (the pane stays open this tick). */
  async function closeoutUsedAt(panes: Pane[]): Promise<Map<string, string>> {
    const used = new Map<string, string>();
    if (!options.youtubePlayback) return used;
    for (const pane of panes.filter((entry) => entry.mode === "YOUTUBE")) {
      const at = await options.youtubePlayback(pane.id).then((playback) => playback ? new Date(playback.updatedAt).toISOString() : null).catch(() => new Date().toISOString());
      if (at) used.set(pane.id, at);
    }
    return used;
  }
  const standing = late.standing = createStandingOrders({
    afterWatch: watch429({ store, admin: options.ops?.gatewayAdmin, inspect: options.inspectPane, queued: async owner => promptsComing(await queueRecords(owner), owner),
      latest: sendChecks.paneLastReport, resume: async (...args) => quotaHandover?.watched429(...args), warn: error => app.log.warn({ err: error }, "Pane Watch recovery skipped.") }),
    closeouts, watch: paneChanges, marks: planMarks, leftWork: leftWork.get, settings, needsHands: (text) => Boolean(handsKind(text)), raiseCard: async (card) => (await options.notifications.list(card.ownerUserId, notificationListQuerySchema.parse({ dedupeKey: card.dedupeKey, limit: 1 })))[0]?.payload.spaceRaisedWait === card.payload.spaceRaisedWait ? false : options.notifications.raise(card, { realert: true }),
    datedHolds: (owner) => followups.held(owner), lowToken: async (owner) => (await tokens(owner)).mode !== "NORMAL",
    // B (plan clipboard:ZWJJdBgHm64Z): LOW keeps nudging stalled plans on the pools the Provider advice does not avoid.
    spend: async (owner) => {
      const state = await tokens(owner);
      const rooms = nousProviderRooms(state.accounts, state.api ?? null, Date.now(), state.geminiPanes);
      // refused: pools where noRoomGuard (tools.ts) refuses new work in any mode, so a free pane there gets no push item; avoided under LOW: never a week ahead of its pace (nous_msg:eedece6d).
      const refused = [...noRoomPools(rooms), ...noBalancePools(rooms)].map((room) => room.key);
      return { mode: state.mode, avoid: state.mode === "NORMAL" ? [] : refused, refused };
    },
    // C and D (plan clipboard:ZWJJdBgHm64Z): the open requests for the 30-minute sweep, and the In progress counts for the REVIEW.
    requests: {
      zone: async (owner) => ownerWorkingTimeZone(await store.getUserSettings(owner)), seenAt: async (owner, key) => await repository.latestMessageMetaAt?.(owner, key) ?? null,
      async open(owner) {
        const notes = await repository.listNotes(owner);
        const open = openRequestsOf(notes);
        if (!open.length) return [];
        const [waits, operatorWaits] = await Promise.all([requestWaits(owner, notes), Promise.all([allNotifications(options.notifications.list, owner, { status: "NEEDS_YOU" }).catch(() => []), repository.listDecisions(owner, { statuses: ["OPEN"] }).catch(() => [])]).then(([cards, decisions]) => operatorWaitsFrom(cards, decisions))]);
        return Promise.all(open.sort((left, right) => left.openedAt.localeCompare(right.openedAt)).map(async (entry) => {
          const pane = entry.pane ? waits.pane(entry.pane) : null;
          const report = entry.pane ? (await paneReports.list(owner, entry.pane, 1).catch(() => []))[0] : undefined;
          return { key: entry.key, messageId: entry.messageId, words: (entry.messageId && waits.words(entry.messageId)) || entry.summary, openedAt: entry.openedAt,
            ...(entry.plan ? { plan: entry.plan } : {}), ...(entry.pane ? { pane: entry.pane } : {}), ...(pane ? { paneName: pane.label, paneState: pane.status, paneSince: pane.since } : {}),
            report: report ? `${report.at.slice(11, 16)} UTC ${report.status.toLowerCase()}: ${report.summary}` : null, evidence: await requestDone.evidence(owner, entry).catch(() => null),
            ...(entry.pane && entry.paneGone === entry.pane ? { goneTold: true } : {}), waitsOn: operatorWaitOf(entry.summary, operatorWaits) };
        }));
      },
      async progress(owner, day, slot) {
        const kept = sweepProgress(await repository.listNotes(owner));
        if (kept.some((entry) => entry.day === day && entry.slot === slot)) return;
        const count = (await nousRequests.page(owner, { limit: 1 })).counts.IN_PROGRESS;
        const at = new Date().toISOString();
        // A rolling measurement for the REVIEW (it reads the last 24 hours), not a record: entries older than 30 days drop.
        const recent = kept.filter((entry) => Date.parse(entry.at) >= Date.now() - 30 * 86_400_000);
        await repository.setNote(owner, SWEEP_PROGRESS_NOTE, JSON.stringify([...recent, { day, slot, count, at }]));
      }
    },
    owners: async () => [...new Set((await store.listRooms()).map(ownerOf))],
    collect: async (owner) => {
      const snapshot = await boardSnapshot(owner);
      const panes = snapshot.rooms.flatMap(({ sample }) => sample?.data ?? []);
      return { ...snapshot, elsewhere: await hiddenPlans(owner, snapshot.reports), tasks: snapshot.tasks ?? [], executions: await Promise.resolve(store.planExecutions.listActive()).catch(() => []), summaries: (await summaries.latest(owner).catch(() => ({ any: [] }))).any,
        browsers: await closeoutBrowsers(new Set(panes.map((pane) => pane.id))), usedAt: await closeoutUsedAt(panes),
        // Copilot panes with work still queued (a Marketing post scheduled, job applications queued) are never finished; a failed read keeps them all.
        scheduled: await copilotPanesWithWork(owner, panes, options.copilots),
        // A pane with a prompt held or scheduled for it is not finished (13/11 Eva/Andy); a failed read closes no pane this tick.
        prompts: await queueRecords(owner).then((records) => promptsComing(records, owner)).catch(() => null),
        // 2026-11-25 REVIEW: protect panes whose worktree holds uncommitted edits or unmerged commits; a failed read keeps CLI panes open.
        pendingWorktrees: await panePendingWorktrees(panes).catch(() => null), paneIdleMs: await ownerIdleMs(store, owner),
        // Operator 13/12: a pane a task's run prompted last closes once that run finished (markKeepsAfterTaskRun); a day of runs covers a run in place of its own pane.
        taskRunAt: await taskRunPanes(snapshot.tasks ?? [], async (page) => await store.listTaskRuns(owner, { ...page, since: new Date(Date.now() - 86_400_000).toISOString() })).catch(() => null) };
    },
    reportsSince: async (owner, paneId, since) => (await paneReports.list(owner, paneId, 10)).filter((report) => report.at >= since),
    planMap: (owner, plans) => planMapOf(owner, plans),
    parked: (owner) => allPages((page) => store.listClipboardItems(owner, { source: "PLAN", parked: true, page, pageSize: 100 })), openDecisions: (owner) => repository.listDecisions(owner, { statuses: ["OPEN"] }),
    ...(lastAnswer ? { lastAnswer } : {}),
    // Plan clipboard:u78xLyqRp6kD: space-memory-save stamps SPACE_PANE_ID into the provenance line of the canonical entry's body.
    ...(memory ? { paneSaves: createPaneSaves({ store, entries: async () => await memory.list(listMemoryQuerySchema.parse({})) }) } : {}),
    ...(options.activeSessionPids ? { saveTurn: createPaneSaveTurn({ store, activeSessionPids: options.activeSessionPids }) } : {}),
    lastWorkReport,
    paneWorking: async (pane) => (await options.inspectPane(pane)).state === "RUNNING",
    // Operator 15/12 («πρεπει να κρινονται οι εργασιες απο το nous»): no closePane, saveMemory, dispatch or openSweepPane here; Space lists, Nous judges and acts.
    standing: (...args) => service.standing(...args),
    // The daily self-review's sources (2026-10-24): the owner's turn facts, their decisions and their working time zone.
    review: { facts: (owner, since) => repository.listTurnFacts(owner, since), decisions: (owner) => repository.listDecisions(owner, {}),
      paneWatch: async (owner, since) => paneWatchReviewLines({ events: await Promise.resolve(store.listAuditEventsSince?.({ actions: PANE_WATCH_REVIEW_ACTIONS, since }) ?? []),
        roomIds: new Set((await store.listRooms(owner)).map((room) => room.id)), parked: parkedLines.get(owner) ?? null,
        checks: (await repository.listTurnTools(owner, (await repository.listTurnFacts(owner, since)).map((turn) => turn.turnId), ["space_pane_checked"], since)).length }),
      rsi: async (owner) => renderRsiReview({ changes: await changesRepository.list(owner), notes: await repository.listNotes(owner), stats: await lessonStatsRepository.list(owner),
        cases: { PREDICT: await rsiCaseCounts(owner) }, now: Date.now() }).concat(await stepLogReview(join(dirname(artifactRoot), "nous-step-log"), owner, Date.now())),
      load: (owner) => load.reviewLine(owner),
      ...(options.ops?.gatewayAdmin?.tokenReview ? { tokens: async (owner: string, since: string) => {
        const day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
        const [facts, review, rooms, ownGoals, work] = await Promise.all([repository.listTurnFacts(owner, new Date(Date.parse(since) - 86_400_000).toISOString()), options.ops!.gatewayAdmin!.tokenReview!(new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10), since), liveRooms(owner), goalsRepository.list(owner), workUnits.days(owner)]);
        const names = new Map<string, string>(ownGoals.map((goal) => [goal.id, goal.text.replace(/\s+/g, " ").slice(0, 80)]));
        for (const room of rooms) for (const pane of await Promise.resolve(store.listPanes(room.id, true))) names.set(pane.id, `${room.name}/${pane.paneName ?? pane.title}`);
        return renderTokenReview({ facts, ...review, names, since, day, work, ...(await readLost().then((lost) => lost ? { lost } : {})) });
      } } : {}),
      requests: async (owner, since) => {
        const notes = await repository.listNotes(owner);
        return { progress: sweepProgress(notes).filter((entry) => entry.at >= since).map(({ day, slot, count }) => ({ day, slot, count })),
          open: openRequestsOf(notes).length, quiet: quietRequestsOf(notes, Date.now()).length };
      },
      cards: (owner) => allNotifications(options.notifications.list, owner, { status: "ALL", source: "NOUS" }), ...(nousDb ? { rails: nousDb.railDecisions } : {}),
      handoffs: (owner) => allNotifications(options.notifications.list, owner, { status: "ALL", source: "BROWSER_HANDOFF" }),
      needsYou: windowNotifications,
      asks: async (owner) => (await Promise.all([...COPILOT_QUESTION_SOURCES, "AGENT" as const].map((source) => allNotifications(options.notifications.list, owner, { status: "ALL", source })))).flat(),
      ledger: (owner, since) => repository.listLedger(owner, since),
      ...(options.monitorEvents ? { waits: ownerWaitEvents } : {}),
      timeZone: async (owner) => ownerWorkingTimeZone(await store.getUserSettings(owner)), busy: (owner) => service.standingBusy(owner, "REVIEW"),
      turnWrote: async (owner, turnId) => (await repository.listMessages(owner, 3_000, 3_000)).some((message) => message.turnId === turnId && message.kind === "TOOL" && message.status === "DONE"
        && (message.meta.name === "space_note" || (message.meta.name === "space_files_write" && /upgrades\/queue\.md/.test(`${message.content} ${String(message.meta.result ?? "")}`)))),
      dbFailures: async (owner, since) => (await repository.listMessages(owner, 3_000, 3_000)).filter((message) => message.kind === "TOOL" && message.status === "FAILED"
        && message.meta.name === "space_db_query" && message.createdAt >= since && typeof message.meta.dbCode === "string")
        .map((message) => ({ dbCode: String(message.meta.dbCode), dbGuess: typeof message.meta.dbGuess === "string" ? message.meta.dbGuess : null })),
      // R22-5: the reviewed turns' deferrals, whole (their DONE tool rows carry meta.deferral), including turns begun up to 2 h before that still wrote rows after it.
      deferrals: async (owner, since) => (await repository.listTurnTools(owner, (await repository.listTurnFacts(owner, new Date(Date.parse(since) - 2 * 3_600_000).toISOString())).map((turn) => turn.turnId),
        ["space_plan_update", "space_goal_update", "space_nous_followup"], since)).flatMap((message) => message.meta.deferral && typeof message.meta.deferral === "object"
        ? [{ ...(message.meta.deferral as Omit<NousDeferral, "at">), at: message.createdAt }] : []),
      // R65 (goal ee5a573e β): cards Space held because it had the answer (the holds' displays), and the day's lessons about asking what Space held.
      cardHolds: async (owner, since) => {
        const turns = (await repository.listTurnFacts(owner, new Date(Date.parse(since) - 2 * 3_600_000).toISOString())).map((turn) => turn.turnId);
        const held = (await repository.listTurnTools(owner, turns, ["space_notify_operator", "space_focus_pane"], since)).filter((message) => message.status === "REFUSED");
        const lessons = (await repository.listNotes(owner)).filter((note) => /^lessons-/.test(note.key) && note.updatedAt >= since && NOUS_ASK_LAST_LESSON.test(`${note.key} ${note.text}`));
        return { rule: held.filter((message) => message.content.includes("Your rule already answers this")).length,
          memory: held.filter((message) => message.content.includes("Space already holds this")).length, lessons: lessons.map((note) => note.key),
          signin: held.filter((message) => message.content.includes("Space holds a sign-in for this site")).length,
          records: held.filter((message) => message.content.includes("Space's records answer this")).length,
          duplicate: held.filter((message) => message.content.includes("An open card already asks this")).length };
      },
      sentry: async (since) => {
        const token = sentryToken("SPACE_SENTRY_TOKEN_FILE");
        return sentryReleaseLines(token ? await sentryReleasesDeployedSince(token, since).catch((error: unknown) => error instanceof Error ? error : new Error(String(error))) : null);
      },
      mailFailures: async (owner, since) => (await repository.listMessages(owner, 3_000, 3_000)).filter((message) => message.kind === "TOOL" && message.status === "FAILED"
        && message.meta.name === "space_mail_read" && message.createdAt >= since && typeof message.meta.mailCode === "string").map((message) => String(message.meta.mailCode)) },
    paneRound: async (owner, rooms) => {
      const checks = await paneWatch.list(owner).catch(() => []);
      const parked = parkedPastDateLine(await parkedByNous(store, parkedPastDate(rooms, checks, Date.now()), parkedCloses.get(owner) ?? parkedCloses.set(owner, new Map()).get(owner)!), (id) => rooms.find(({ room }) => room.id === id)?.room.name ?? id);
      parkedLines.set(owner, parked); // Pane Watch step 9: the daily review repeats the last one.
      return [paneRoundLine(paneWatchEntries(rooms, checks, Date.now())), parked].filter(Boolean).join(" ") || null;
    },
    notice: (owner, key, line, items, soon) => service.notice(owner, key, line, undefined, { ...(items ? { items } : {}), ...(soon ? { soonMs: 5_000 } : {}) }),
    // R13-9: what waits for the operator at their pendings times (open decisions, needs-you cards, held copilot questions past their hour).
    pendings: {
      async waiting(owner) {
        // R21-asklast-pendings: each item carries Space's account facts about it, so the list never puts an agent's sign-in on the operator.
        const facts = (texts: string[]) => tools.accountFactLines(owner, texts).catch(() => [] as string[]);
        const decisions = await Promise.all((await repository.listDecisions(owner, { statuses: ["OPEN"] })).filter((decision) => !nousDecisionRunsWhen(decision))
          .map(async (decision) => ({ id: decision.id, title: `decision "${decision.title}"`, since: decision.createdAt, where: null, facts: await facts([decision.title, decision.body]) })));
        const needs = await Promise.all((await allNotifications(options.notifications.list, owner, { status: "NEEDS_YOU" }))
          .map(async (card) => ({ id: card.id, title: card.title, since: card.createdAt, where: null, facts: await facts([card.title, card.body]) })));
        const held = (await allNotifications(options.notifications.list, owner, { status: "WAITING", payloadHas: "heldForNous" })).filter((card) => (card.status === "OPEN" || card.status === "READ")
          && Boolean(card.payload.heldForNous) && !heldForNous(card, Date.now()))
          .map((card) => ({ id: card.id, title: `held copilot question "${card.title}"`, since: card.createdAt, where: null }));
        return [...decisions, ...needs, ...held];
      },
      async clock(owner) {
        const user = await store.getUserSettings(owner);
        return { zone: ownerWorkingTimeZone(user), quiet: (await ownerQuietNow(user, owner)).quiet };
      },
      lastAt: async (owner) => repository.latestMessageMetaAt
        ? repository.latestMessageMetaAt(owner, "pendingsList")
        : (await repository.listMessages(owner, 3_000, 0)).filter((message) => typeof message.meta.pendingsList === "string").at(-1)?.createdAt ?? null
    },
    away: async (owner) => (await away.current(owner).catch(() => null)) !== null,
    ...(serverLoad ? { serverLine: async () => renderServerLoad(await serverLoad.read()).split("\n")[0] ?? null } : {}),
    async utilizationLow(owner, plans, freed) { // Load: idle capacity for 10 minutes while work waits, on a CALM server with tokens to spare (plan clipboard:f4SH36t3fJ6c).
      if (managedBox(options.config)) return null; // never on a box (3/12 ih1th2: 8 "Fill the idle capacity" turns): no pane fleet there
      const [summary, state, saved] = await Promise.all([load.summary(owner), tokens(owner), settings(owner)]); // B9: no push while quotas, not panes, are the limit
      if (!summary || !utilizationPushOn(summary, state.mode, freed, saved.turboMode) || quotaLimit(nousProviderRooms(state.accounts, state.api ?? null, Date.now()))) return null;
      const requests = openRequestsOf(await repository.listNotes(owner)).length;
      // 21/11: with every plan parked the push had no work to hand out; the daily review's OPEN fixes are runnable work.
      const improvements = upgradeQueueOpen(await readFile(join(ownRoot, "upgrades", "queue.md"), "utf8").catch(() => ""));
      const findings = await openFindings();
      const goals = (await goalsRepository.list(owner, { statuses: ["ACTIVE"] }).catch(() => [])).length;
      return plans || requests || improvements.length || findings.length || goals ? renderUtilizationLow(summary, { plans, requests, improvements, findings, goals }) : null;
    },
    givenStore: jsonFileStore<string>(join(ownRoot, "upgrades"), "handed-out.json"), parkedStore: jsonFileStore<number>(join(ownRoot, "upgrades"), "parked-listed.json"),
    cleanSweepStore: jsonFileStore<CleanSweepMark>(join(ownRoot, "upgrades"), "clean-sweeps.json"),
    sweepGit: createSweepGit(process.cwd()), copilotRoundStore: copilotRoundFileStore(join(ownRoot, "upgrades")),
    backlog: async (owner) => upgradeQueueOpenLines(await readFile(join(ownRoot, "upgrades", "queue.md"), "utf8").catch(() => "")).reverse()
      .map((line) => ({ key: `upgrade:${line.slice(7).split("; evidence:")[0]!.trim()}`, text: "Daily-improvement fix from Nous's queue (nous/upgrades/queue.md, OPEN; newest first). "
        + `Check on dev whether it is still open; if so fix the root cause in your own worktree from dev with a test, submit to the dev merge queue and report the ticket with space-progress done; when done, or when it is already fixed or not a code change, mark the line yourself by adding " [DONE <date> <ticket or commit>]" at its end in nous/upgrades/queue.md and report with space-progress done. A metric:steplog: line is a step-log check: read its evidence first (node scripts/space-nous-step-log.mjs --coverage, --cost or --turn <id> --day <UTC day>) and add the fix and the step-log line that proves it to docs/agents/nous-step-log.md. The line: ${line.slice(2)}` }))
      // Idle panes also get the registry's unfixed findings, each named without the ledger's path so `given` keeps each finding to one pane rather than one send-guard key for all (nous_msg:0e499daa).
      .concat((await openFindings()).map(({ id, severity }) => ({ key: `registry:${id}`, text: `Quality-registry finding ${id} (${severity}) in the quality registry (review-findings.json under docs/quality) `
        + `(resolution open or partial). Read its observation and disposition, re-check it on origin/dev; if code can finish it, fix it in your own worktree from dev with a test, `
        + `set its resolution to "fixed" with the commit as evidence, submit to the dev merge queue and report the ticket with space-progress done; if it waits on an operator `
        + `decision, a release or protected code (Warm, terminal resize), change nothing and report that with space-progress done.` })))
      .concat(goalPieces(await goalsRepository.list(owner, { statuses: ["ACTIVE"] }).catch(() => [])))
      // RSI weekly search (plan steps 6, 8, 12): the operator's cases, so the operator's panes; paused outside NORMAL spend.
      .concat(owner === "user:operator" ? await rsiPieces({ enabled: Boolean(paneBoardRunner) && (await settings(owner)).standingOrders.rsi && (await tokens(owner)).mode === "NORMAL",
        modules: NOUS_PROMPT_MODULES, cases: await rsiCaseCounts(owner), now: Date.now() }) : []),
    sweep: async (owner) => withoutEngineerTickets(await readSweepSignals(), await options.copilots.engineer?.projects(owner).catch(() => []) ?? []), engineer: async (owner) => options.copilots.engineer ? pushIntake(options.copilots.engineer, store, owner) : null,
    stuck: async (owner) => stuckPanes.list(owner), idleScored: (owner) => score.cached(owner)?.tiles.find((tile) => tile.key === "idlePanes")?.items.flatMap((item) => item.id ? [{ id: item.id, label: item.label, detail: item.detail }] : []) ?? null,
    log: { warn: (details, message) => app.log.warn(details, message), info: (details, message) => app.log.info(details, message) }
  });
  /** NOUS_PANE_BOARD_UPDATED carries ids only (the stream is shared); a USER's stream gets it only for their rooms. */
  function publishBoard(roomId: string | null, paneId: string | null): void {
    options.eventBus?.publish(eventSchema.parse({ id: makeSpaceId("event"), roomId, paneId, turnId: null, workflowId: null, traceId: makeSpaceId("trace"),
      type: "NOUS_PANE_BOARD_UPDATED", message: "Nous pane board updated", payload: { paneId }, createdAt: new Date().toISOString() }));
  }

  const active = async (owner: string) => options.autonomous && await service.active(owner).catch(() => false);
  /** Ask Last step 7: a new copilot question waits for Nous while it is on, its model works and the operator's switch is on. */
  const holdsCopilotQuestions = async (owner: string) => await active(owner) && (await settings(owner)).copilotQuestionsNousFirst;
  // On here: events queue in the inbox also while the model is paused (the flush waits the pause out); until 2026-10-21 they were dropped.
  const enabled = async (owner: string) => options.autonomous && (await settings(owner).catch(() => null))?.enabled === true;
  /** The one predicate every surface reads: while Nous is on (a paused model included) with "May send to third parties", the approvals that allowance covers (isNousApproval) are Nous's alone; else the operator's. */
  const coversApproval = async (owner: string) => await enabled(owner) && (await settings(owner).catch(() => null))?.maySend === true;
  /** An agent's report that changes the picture (not plain progress) is one inbox line per pane; agents' test rooms stay out. */
  /** A start, or a done report with no plan or ticket, rides with the next real turn, as standing orders and open requests already act on a finished pane; FAILED, waits, plan steps and tickets still wake Nous. */
  const routineReport = (report: PaneReport) => report.status === "STARTED" || (report.status === "DONE" && !report.planId && !report.ticket && !report.summary.startsWith(WRONG_REPORT));
  async function reportNotice(owner: string, report: PaneReport): Promise<void> {
    const offer = reportOfferItem(report, report.paneId, report.paneId); // Operator 2/12 (STACKIT): a report naming an offered step is never plain progress or routine.
    if (!options.autonomous || (report.status === "PROGRESS" && !report.ticket && !offer)) return;
    const [room, pane] = await Promise.all([store.getRoom(report.roomId), store.getPane(report.paneId)]);
    if (room.kind === "AGENT_PROOF" || room.nousExcluded) return;
    const kind = report.status === "FAILED" ? "ERROR" : ["BLOCKED", "NEEDS_DECISION", "NEEDS_YOU", "WAITING"].includes(report.status) ? "WAITING" : "FINISHED";
    if (!(await enabled(owner)) || mutes.silences(owner, room.id, kind)) return;
    await service.notice(owner, reportNoticeKey(pane.id, kind), `Room "${room.name}" pane ${paneLabel(pane)} (${pane.id}) reported ${report.status.toLowerCase().replace(/_/g, " ")} (pane data): "${oneLine(report.summary)}"`
      + `${report.needs ? ` · needs: ${oneLine(report.needs)}` : ""}${report.ticket ? ` · ticket ${report.ticket}` : ""}${offer ? ` · ${offer.line}` : ""}`, undefined, offer ? { items: [{ ...offer, paneName: paneLabel(pane) }] } : routineReport(report) ? { routine: true } : {});
  }
  const roomOwner = async (roomId: string) => ownerOf(await Promise.resolve(store.getRoom(roomId)));

  /** Pane reports' heartbeat (every instance): working panes silent for 10 minutes; agents' test rooms are left out. R35-1: stuck CLI panes too. */
  async function paneHeartbeats(): Promise<void> {
    const now = Date.now();
    const open = new Set<string>();
    let unread = false;
    for (const owner of new Set((await store.listRooms()).map(ownerOf))) {
      const newest = new Map((await paneReports.latest(owner)).map((report) => [report.paneId, report]));
      let queued: Map<string, QueuedText> | null = null;
      for (const room of (await liveRooms(owner)).filter((entry) => entry.kind !== "AGENT_PROOF")) {
        const sample = await options.readActivity(room.id).catch(() => null);
        if (!sample) unread = true;
        for (const pane of sample?.data ?? []) {
          const detail = sample!.details[pane.id];
          const since = detail?.since;
          const last = newest.get(pane.id) ?? null;
          const state = `${sample!.activity[pane.id] ?? ""}|${detail?.status ?? ""}|${detail?.since ?? ""}|${detail?.sessionId ?? ""}`;
          if (!pane.isClosed && detail?.sessionId) {
            open.add(pane.id);
            if (stuckPanes.due(pane.id, state, now)) {
              const observed = await options.inspectPane(pane).catch(() => null);
              queued ??= await queuedOf(owner).catch(() => new Map<string, QueuedText>());
              if (observed?.text != null) stuckPanes.observe({ owner, paneId: pane.id, label: `${room.name}/${paneLabel(pane)}`, screen: observed.text, state, queuedAt: queued.get(pane.id)?.at ?? null,
                waiting: observed.state === "WAITING_FOR_INPUT" || Boolean(observed.usageLimited) || sample!.activity[pane.id] === "waiting",
                working: sample!.activity[pane.id] === "working" }, now);
            }
          }
          if (!pane.isClosed && detail?.reason === "Run failed" && since) {
            const failed = await paneReports.runFailed(room, pane, { ...detail, since }, last).catch((error) => { warn(error, "Pane run-failed report failed."); return null; });
            if (failed && gatewayNoAccounts(detail.error)) { await reportNotice(owner, failed).catch(error => warn(error, "Gateway failure notice failed.")); continue; }
            const stop = failed && gatewayStopLine(room.name, paneLabel(pane), detail.error,
              await tokens(owner).then((state) => nousProviderRooms(state.accounts, state.api ?? null, now, state.geminiPanes)).catch(() => []));
            if (stop) await late.service?.notice(owner, `gateway-stop:${pane.id}:${since}`, stop).catch((error) => warn(error, "Gateway-stop notice failed."));
          }
          if (pane.isClosed || pane.mode !== "TERMINAL" || sample!.activity[pane.id] !== "working" || (since && now - Date.parse(since) < PANE_HEARTBEAT_MS)
            || (last && now - Date.parse(last.at) < PANE_HEARTBEAT_MS)) continue;
          await paneReports.heartbeat(room, pane, last).catch((error) => warn(error, "Pane heartbeat failed."));
        }
      }
    }
    // A room that could not be read keeps its panes' samples.
    if (!unread) stuckPanes.retain(open);
  }

  /** nous_msg:f0d48b42 (operator 14/11 19:56 WIB): a CLI pane stopped on a pool with no room hands its task to a provider with room, then closes. */
  const quotaHandover = handoverRecords ? createQuotaHandover({ poolRecovery: options.poolRecovery,
    owners: async () => { const owners = [...new Set((await store.listRooms()).map(ownerOf))]; const on = await Promise.all(owners.map(enabled)); return owners.filter((_, index) => on[index]); },
    rooms: async (owner) => (await liveRooms(owner)).filter((room) => room.kind !== "AGENT_PROOF"),
    readActivity: options.readActivity, providerRooms: async (owner) => { const state = await tokens(owner); return nousProviderRooms(state.accounts, state.api ?? null, Date.now(), state.geminiPanes); },
    listPanes: async (roomId) => store.listPanes(roomId, true), execute: async (owner, tool, args) => { const done = await tools.execute(tool, args, { owner, turnId: HANDOVER_TURN, callId: makeSpaceId("call"), traceId: makeSpaceId("trace") });
      return { ok: done.ok, result: done.result, ...(done.holdCode ? { holdCode: done.holdCode } : {}) }; },
    reports: async (owner, pane) => paneReportsText(paneLabel(pane), await paneReports.list(owner, pane.id), await ownerClock(owner)),
    record: handoverRecords, ...(options.activeSessionPids ? { summary: paneHandoverSummary(options.config, { store, activeSessionPids: options.activeSessionPids }) } : {}),
    notice: (owner, key, text) => service.notice(owner, key, text), ...(options.invoke ? { switchRuntime: switchPaneRuntime(options.invoke) } : {}),
    busy: async (owner, roomId, pane, text) => Boolean(await tools.busyPane(pane, text, { owner, turnId: HANDOVER_TURN, callId: makeSpaceId("call"), traceId: makeSpaceId("trace") }, roomId)), engineerHandover: async (owner, id, from, to) => options.copilots.engineer?.handOver(owner, id, from, to)
  }) : null;
  let quotaHandoverTimer: ReturnType<typeof setInterval> | null = null;
  let standingTimer: ReturnType<typeof setInterval> | null = null;
  let standingFirst: ReturnType<typeof setTimeout> | null = null;
  let paneBeat: ReturnType<typeof setInterval> | null = null;
  let programsImport: ReturnType<typeof setInterval> | null = null;
  let planNeedsYouTimer: ReturnType<typeof setInterval> | null = null;
  let inboxTimer: ReturnType<typeof setInterval> | null = null;
  let followupTick: ReturnType<typeof setInterval> | null = null; const memoryReview = wireMemoryReview({ repository, memory, settings, tools, service }); // plan coWUp-NOwDb6 step 3
  let heldTimer: ReturnType<typeof setInterval> | null = null;
  let parkedTimer: ReturnType<typeof setInterval> | null = null;
  let changesTimer: ReturnType<typeof setInterval> | null = null;
  let evalCasesTimer: ReturnType<typeof setInterval> | null = null;
  let boardTimer: ReturnType<typeof setInterval> | null = null;
  let priorityPanesTimer: ReturnType<typeof setInterval> | null = null;
  let offOperatorLine: (() => void) | null = null;
  /** Operator requests never wait: Space Gateway's pace cap never holds a pane on an open operator request (the gateway lets a list lapse after 5 minutes). */
  /** The panes Space Gateway's pace cap must not hold now: those of open operator requests, and Nous's pace cap emergency in force. */
  const operatorTurnsAlive = new Map<string, number>();
  /** The panes among `paneIds` working now (their rooms' activity samples). */
  async function workingPanes(paneIds: string[]): Promise<Set<string>> {
    const rooms = new Set((await Promise.all(paneIds.map((id) => Promise.resolve().then(() => store.getPane(id)).then((pane) => pane.roomId, () => null)))).filter((id) => id !== null));
    const samples = await Promise.all([...rooms].map((roomId) => options.readActivity(roomId).catch(() => null)));
    return new Set(samples.flatMap((sample) => Object.entries(sample?.activity ?? {}).flatMap(([id, state]) => state === "working" ? [id] : [])));
  }
  async function paceExemptions() {
    const owners = [...new Set([...(await store.listRooms()).map(ownerOf), "user:operator"])];
    const notes = await Promise.all(owners.map((owner) => repository.listNotes(owner)));
    // Open operator requests' panes, and panes on a prompt the operator typed or sent themselves (7/11 01:08 WIB: those were held as background work).
    const paneIds = [...new Set([...notes.flatMap((list) => priorityPanesOf(list)), ...await operatorTurnPanes(operatorTurnsAlive, workingPanes)])];
    // The owners' pace cap emergencies in force, as one window (in practice one operator): all if any covers all, until the latest end.
    const emergencies = notes.flatMap((list) => activePaceCapEmergency(parsePaceCapEmergency(list.find((note) => note.key === PACE_CAP_EMERGENCY_NOTE)?.text), Date.now()) ?? []);
    const emergency = emergencies.length ? { all: emergencies.some((entry) => entry.all), paneIds: [...new Set(emergencies.flatMap((entry) => entry.panes))],
      until: emergencies.map((entry) => entry.until).sort().at(-1)! } : null;
    return { paneIds, emergency, emergencies };
  }
  async function pushPriorityPanes(): Promise<void> {
    const admin = options.ops?.gatewayAdmin?.gatewayAdmin;
    if (!admin) return;
    const { paneIds, emergency } = await paceExemptions();
    const sent = await admin("/__space-gateway/admin/priority-panes", { paneIds, emergency });
    if (sent.status !== 200) warn(new Error(`Space Gateway answered ${sent.status}`), "Priority panes push failed.");
  }
  let briefTimer: ReturnType<typeof setInterval> | null = null;
  let goalsPrunedAt = 0;
  let railLedgerAt = 0;
  const boardTicks = new Map<string, number>();
  /** The pane board's round per owner every intervalMinutes (the job, stable only); a round with no changed pane calls no model. */
  async function paneBoardRound(): Promise<void> {
    for (const owner of new Set((await store.listRooms()).map(ownerOf))) {
      const interval = (await settings(owner)).paneBoard.intervalMinutes * 60_000;
      if (Date.now() - (boardTicks.get(owner) ?? 0) < interval - 5_000) continue;
      boardTicks.set(owner, Date.now());
      await paneBoard.tick(owner);
    }
  }
  app.addHook("onReady", async () => {
    for (const user of await store.listUsersWithRoomCounts?.() ?? []) await sharedMemory.ready(user.id);
    (paneBeat = setInterval(() => void paneHeartbeats().catch((error) => warn(error, "Pane heartbeats failed.")), 60_000)).unref?.();
    // Data panes' program files are imported on change (dev too), then program-meters.ts lays on the measured Used of programs spent outside the Gateway's logs; SPACE_PROGRAM_METERS=off keeps tests off providers.
    const layMeters = process.env.SPACE_PROGRAM_METERS === "off" ? async () => undefined
      : createProgramMeters({ importUsage: (document) => programs.importUsage(NOUS_PROGRAMS_IMPORT_OWNER, document), warn });
    const importPrograms = () => void programs.importFiles(NOUS_PROGRAMS_IMPORT_OWNER).then(layMeters).then(async () => programRound(NOUS_PROGRAMS_IMPORT_OWNER, await programs.list(NOUS_PROGRAMS_IMPORT_OWNER))).catch((error) => warn(error, "Programs import failed."));
    // The first import, then the decisions of the last 7 days the operator has no update for yet (R73 backfill).
    void programs.importFiles(NOUS_PROGRAMS_IMPORT_OWNER).then(layMeters).then(async () => operatorUpdates.sweep(NOUS_PROGRAMS_IMPORT_OWNER, await programs.list(NOUS_PROGRAMS_IMPORT_OWNER)))
      .catch((error) => warn(error, "Programs import failed."));
    (programsImport = setInterval(importPrograms, 60_000)).unref?.();
    // Plans waiting on the operator get their Needs you item within a minute (dev too: its own plans and cards).
    (planNeedsYouTimer = setInterval(() => void (async () => {
      for (const owner of new Set([...(await store.listRooms()).map(ownerOf), "user:operator"])) await planNeedsYou.sync(owner);
    })().catch((error) => warn(error, "Plan Needs you sync failed.")), 60_000)).unref?.();
    // The inbox's Threads: every record once (idempotent), then the shadow check in the log; what changes without an event every minute.
    const inboxOwners = async () => new Set([...(await store.listRooms()).map(ownerOf), "user:operator"]);
    void (async () => {
      for (const owner of await inboxOwners()) {
        await options.notifications.dropCarriedDuplicates?.(owner).catch((error) => warn(error, "Carried card dedupe failed."));
        const orphans = await planNeedsYou.carryOrphans(owner).catch((error) => (warn(error, "Deleted rooms' needs-you cards could not move."), null)); // plan-needs-you.ts
        app.log.info({ owner, orphans, appended: (await inbox.backfill(owner)).appended, check: await inbox.check(owner) }, "Inbox backfill and shadow check.");
      }
    })().catch((error) => warn(error, "Inbox backfill failed."));
    (inboxTimer = setInterval(() => void (async () => { for (const owner of await inboxOwners()) { await options.notifications.backNoReply?.(owner).catch((error) => warn(error, "Needs-you no-reply sweep failed.")); await inbox.tick(owner); } })()
      .catch((error) => warn(error, "Inbox tick failed.")), 60_000)).unref?.();
    score.start();
    if (options.paneBoardJob) (boardTimer = setInterval(() => void paneBoardRound().catch((error) => warn(error, "Pane board round failed.")), 60_000)).unref?.();
    if (options.priorityPanesJob) {
      const push = () => void pushPriorityPanes().catch((error) => warn(error, "Priority panes push failed."));
      push();
      (priorityPanesTimer = setInterval(push, 60_000)).unref?.();
      offOperatorLine = onOperatorLine(push);
    }
    const failed = await service.recover().catch(() => 0);
    if (failed > 0) app.log.info({ failed }, "Nous turns interrupted by the restart were closed.");
    if (!options.autonomous) return;
    if (quotaHandover) (quotaHandoverTimer = setInterval(() => void quotaHandover.tick().catch((error) => warn(error, "Quota handover failed.")), 60_000)).unref?.();
    (briefTimer = setInterval(() => void briefWatch.tick().catch((error) => warn(error, "Copilot brief watch failed.")), 60_000)).unref?.();
    for (const owner of new Set((await store.listRooms()).map(ownerOf))) await service.resume(owner).catch(() => false);
    // Standing orders replace the 30-minute heartbeat: a first tick soon after start, then every minute, each owner on its own interval; the pane round and the Away round keep their 30 minutes.
    telegram?.start();
    const standingTick = () => void standing.tick(async (owner, result) => service.stepLog(owner, "tick", { ...result, ...tickSnapshot(await load.summary(owner).catch(() => null), score.cached(owner), await tokens(owner).catch(() => null), await goalsRepository.list(owner, { statuses: ["ACTIVE"] }).catch(() => null), await programs.list(owner).catch(() => null)) })).catch((error) => app.log.warn({ err: error }, "Nous standing orders failed."));
    // The goal loop (2026-10-27) resumes with the first standing tick after a restart: a due goal starts its turn then.
    const goalsResume = () => void (async () => {
      for (const owner of new Set([...(await store.listRooms()).map(ownerOf), "user:operator"])) await service.goalTick(owner).catch((error) => app.log.warn({ err: error, owner }, "Nous goal loop failed."));
    })();
    standingFirst = setTimeout(() => { standingTick(); goalsResume(); (standingTimer = setInterval(standingTick, 60_000)).unref?.(); }, STANDING_FIRST_TICK_MS);
    standingFirst.unref?.();
    followupTick = setInterval(() => {
      void followups.tick().catch((error) => app.log.warn({ err: error }, "Nous follow-ups failed."));
      void away.tick().catch((error) => app.log.warn({ err: error }, "Nous away check failed."));
      // A copilot item the operator decided in its rail closes Nous's decision on it (daily upgrade 2026-10-27).
      if (copilots) void (async () => {
        for (const owner of new Set([...(await store.listRooms()).map(ownerOf), "user:operator"])) {
          await service.withdrawDecidedCopilotDecisions(owner, async () => new Set((await copilots.items(owner)).map((item) => item.id)));
        }
      })().catch((error) => app.log.warn({ err: error }, "Nous copilot decision check failed."));
      // "May send": a send held before 31/10 goes out (or back to the operator's card); a restart held for its preconditions runs once they clear.
      void (async () => {
        for (const owner of new Set([...(await store.listRooms()).map(ownerOf), "user:operator"])) {
          // W45 step 3: a moot ask closes first, so a held restart the host already had never runs again.
          await service.withdrawOvertakenDecisions(owner, (decision) => overtakenEvidence(decision, overtakenFacts(owner)));
          await service.releaseAllowanceSends(owner); await service.recheckRestarts(owner);
        }
      })().catch((error) => app.log.warn({ err: error }, "Nous allowance sends failed."));
      // Copilot questions no longer waiting are resolved; ones held for Nous go to the operator after their hour or when Nous stops holding.
      if (copilots) void sweepCopilotQuestions({ notifications: options.notifications, holds: holdsCopilotQuestions, covers: coversApproval, missingSince: questionsMissingSince,
        // Step 1: an hour that ran out before two turns showed the card wakes Nous for it again (its line carries the hold A item).
        shown: (owner, id) => service.questionShown(owner, id),
        needsHands: heldNeedsHands, rewake: (item) => service.notice(item.ownerUserId, `notification:${item.dedupeKey ?? item.id}`,
          `${heldUnderAllowance(item) ? "Woken again: this approval still waits for your decision (\"May send\" is on, so it never goes to the operator)."
            : "Woken again: this copilot question's hour for you ran out before you acted on it; it reaches the operator only after this turn."} ${heldCardLine(item)}`,
          // Operator yes 28/11 (audit needs-decision 62392): folds into the inbox batch, no 5 s run of its own.
          undefined, { items: [heldQuestionItem(item)] }),
        // 2/11: an agent's needs-you held for Nous goes on after its hour like a copilot's card.
        sources: [...Object.entries(COPILOT_SOURCE_OF).filter(([key]) => options.copilots[key as keyof typeof COPILOT_SOURCE_OF]).map(([, source]) => source), "AGENT"],
        openItemIds: async (owner) => new Set((await copilots.items(owner)).map((item) => item.id)),
        paneKept: async (paneId) => Boolean(await Promise.resolve().then(() => store.getPane(paneId)).then(() => true, () => false)),
        // R10-13: a Freelance or Marketing NEEDS_USER card a Nous brief to that pane answered (the copilot took the brief after the card).
        answeredByNousBrief: async (item) => {
          const copilot = item.source === "FREELANCE_COPILOT" ? options.copilots.freelance : item.source === "MARKETING_COPILOT" ? options.copilots.marketing : undefined;
          if (!copilot || !item.paneId) return false;
          const events = await copilot.listEvents(item.ownerUserId, { paneId: item.paneId, types: ["BRIEF"] }) as Array<{ type: string; status?: string | null; createdAt: string; payload: Record<string, unknown> }>;
          return events.some((event) => event.type === "BRIEF" && event.payload.from === "NOUS" && (event.status === "TAKEN" || event.status === "DONE") && event.createdAt >= item.createdAt);
        } })
        .catch((error) => app.log.warn({ err: error }, "Nous copilot question sweep failed."));
      void (async () => {
        for (const owner of new Set([...(await store.listRooms()).map(ownerOf), "user:operator"])) {
          if ((await settings(owner)).enabled) { void memoryReview.tick(owner).catch((error) => warn(error, "Nous memory review failed.")); ruleReviews.tick(owner, warn); await requestDone.tick(owner); await requestWaitAlerts(owner).catch((error) => warn(error, "Nous request wait check failed.")); await tokens(owner); await service.goalTick(owner); await service.lanesTick(owner); }
        }
        // One shared-memory curation task per team/day, addressed only to an enabled team administrator's Nous.
        for (const admin of (await store.listUsersWithRoomCounts?.() ?? []).filter((user) => user.role === "ADMIN" && !user.disabled).sort((a, b) => a.id.localeCompare(b.id))) {
          if ((await settings(admin.id)).enabled && !await backend.unavailable()) {
            const day = new Intl.DateTimeFormat("en-CA", { timeZone: ownerWorkingTimeZone(await store.getUserSettings(admin.id)), year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
            await sharedMemory.daily(admin.id, day);
            if (options.config.multiUserEnabled) break;
          }
        }
        // The goal log is class B: rows older than 30 days go, once an hour.
        if (Date.now() - goalsPrunedAt >= 3_600_000) { goalsPrunedAt = Date.now(); await goals.prune(new Date(Date.now() - 30 * 86_400_000).toISOString()); }
        // R11-3: the operator's own answers in the copilot rails join the decision ledger every 10 minutes, keyed by the rail event's id so none is appended twice.
        if (nousDb && Date.now() - railLedgerAt >= 10 * 60_000) {
          railLedgerAt = Date.now();
          for (const owner of new Set([...(await store.listRooms()).map(ownerOf), "user:operator"])) {
            await syncRailLedger(owner, nousDb.railAnswers, repository).catch((error) => app.log.warn({ err: error, owner }, "Nous rail ledger sync failed."));
            // Plan clipboard:USQ6ktIIN_1D: every new ledger row reaches nous/decisions/ledger.md, the kinds answered alike the decision-rules note.
            await mirrorLedger(owner, repository, { file: join(ownRoot, "decisions", "ledger.md"), timeZone: ownerWorkingTimeZone(await store.getUserSettings(owner)) })
              .catch((error) => app.log.warn({ err: error, owner }, "Nous ledger mirror failed."));
          }
        }
      })().catch((error) => app.log.warn({ err: error }, "Nous token-state check failed."));
    }, 60_000);
    followupTick.unref?.();
    // Parked plans (operator 13/11): their machine conditions are checked every 10 minutes; a plan whose conditions are all met reopens.
    const parkedPlans = createParkedPlans({
      plans: (owner) => allPages((page) => store.listClipboardItems(owner, { source: "PLAN", includeCompleted: true, page, pageSize: 100 })),
      parked: (owner) => allPages((page) => store.listClipboardItems(owner, { source: "PLAN", parked: true, page, pageSize: 100 })),
      get: async (owner, id) => store.getClipboardItem(owner, id),
      update: async (owner, id, input) => store.updateClipboardItemProgress(owner, id, input),
      ticketStatus: async (id) => (await readTicket(id))?.status ?? null,
      onStable: async (id) => { const ticket = await readTicket(id); return ticket ? ticketOnStable(ticket) : ticketMergedOnMain(id, SPACE_INSTALL_ROOT); },
      decision: (owner, id) => repository.getDecision(owner, id),
      notice: async (owner, key, line) => service.notice(owner, key, line)
    });
    const parkedTick = () => void (async () => {
      for (const owner of new Set([...(await store.listRooms()).map(ownerOf), "user:operator"])) await parkedPlans.check(owner).catch((error) => app.log.warn({ err: error, owner }, "Nous parked plan check failed."));
    })().catch((error) => app.log.warn({ err: error }, "Nous parked plan check failed."));
    (parkedTimer = setInterval(parkedTick, 10 * 60_000)).unref?.();
    // RSI change ledger (plan clipboard:CCIzkVBIbPpG step 1): queue.md is the operator's, so its rows are too; never on a box or a public install (no user:operator: FK error hourly, 4/12 ih1th2, public-host rc2 17/12).
    const changes = createNousChanges({ repository: changesRepository, queueText: () => readFile(join(ownRoot, "upgrades", "queue.md"), "utf8").catch(() => ""),
      onStable: async (id) => { const ticket = await readTicket(id); return ticket ? ticketOnStable(ticket) : ticketMergedOnMain(id, SPACE_INSTALL_ROOT); },
      turnFacts: (owner, since) => repository.listTurnFacts(owner, since), notes: (owner) => repository.listNotes(owner),
      modules: () => NOUS_PROMPT_MODULES, predictions: async (owner, from, to) => livePredictionMisses(await evalCasesRepository.list(owner, "PREDICT"), from, to), stepLog: (owner, metric, from, to) => countStepLog(join(dirname(artifactRoot), "nous-step-log"), owner, metric, from, to),
      // The switch off (plan step 12): the ledger still measures, nothing goes back to the panes by itself.
      reopen: async (line) => { if ((await settings("user:operator")).standingOrders.rsi) await appendFile(join(ownRoot, "upgrades", "queue.md"), `\n${line}\n`); } });
    const changesTick = () => void (managedBox(options.config) || options.config.publicDistribution ? Promise.resolve() : changes.tick("user:operator")).catch((error) => app.log.warn({ err: error }, "Nous change ledger failed."));
    changesTick();
    (changesTimer = setInterval(changesTick, 3_600_000)).unref?.();
    // RSI evaluation set (plan step 2): the operator's answered decisions and cards and their corrections become cases, at start and four times a day.
    const evalCases = createNousEvalCases({ repository: evalCasesRepository, decisions: (owner) => repository.listDecisions(owner, {}),
      cards: (owner) => allNotifications(options.notifications.list, owner, { status: "ALL", source: "NOUS" }), turnFacts: (owner, since) => repository.listTurnFacts(owner, since) });
    const evalCasesSync = () => void evalCases.sync("user:operator").then(async (added) => { if (added) app.log.info({ added, cases: await evalCases.counts("user:operator") }, "Nous eval cases added."); })
      .catch((error) => app.log.warn({ err: error }, "Nous eval cases sync failed."));
    evalCasesSync();
    (evalCasesTimer = setInterval(evalCasesSync, 6 * 3_600_000)).unref?.();
    if (held) (heldTimer = setInterval(() => void held.tick().catch((error) => app.log.warn({ err: error }, "Nous held dispatch failed.")), 60_000)).unref?.();
  });
  // A pane whose browser the Browser Host failed says so on its board line (AUTO BLOCKED, once per pane per 30 min); a host older than the pane contracts is named once per host start; one inbox line per model outage.
  const stopModelUnavailable = onModelUnavailable((owner, line) => void service.notice(owner, "model-unavailable", line).catch(() => undefined));
  app.addHook("onClose", async () => stopModelUnavailable());
  const hostErrorNoted = new Map<string, number>();
  // R16-5: a Codex turn Codex never finished, ended by Space after 2 idle minutes, leaves one AUTO report on its pane.
  const stopCodexStale = onCodexTurnInterrupted((event) => void (async () => {
    const pane = await store.getPane(event.paneId);
    await paneReports.note(await store.getRoom(pane.roomId), pane, "PROGRESS", "Codex: the turn ended without Codex's own finish (the app-server reports no turn, or "
      + "\"Conversation interrupted\" at an idle composer for 2 minutes); Space reads the pane idle again, so held texts and tasks type.");
  })().catch((error) => app.log.warn({ err: error, paneId: event.paneId }, "Nous could not note an interrupted Codex turn.")));
  const stopHostErrors = onBrowserHostInternalError((event) => void (async () => {
    if (Date.now() - (hostErrorNoted.get(event.paneId) ?? 0) < 30 * 60_000) return;
    hostErrorNoted.set(event.paneId, Date.now());
    const [room, pane] = await Promise.all([store.getRoom(event.roomId), store.getPane(event.paneId)]);
    await paneReports.note(room, pane, "BLOCKED", `Browser: the Browser Host failed this pane's browser (${event.code}${event.issue ? `: ${event.issue}` : ""}); `
      + (event.stale ? "a resident host older than the pane contracts needs the operator's guarded restart." : "the host is not older than the pane contracts, so a restart will not help; the message names the cause."));
  })().catch((error) => app.log.warn({ err: error, paneId: event.paneId }, "Nous could not note a Browser Host error.")));
  // R9-12: an agent's needs-you or Nous's pane card that ends without the operator's answer or acknowledgement comes back to Nous at once, so a lost ask is raised again in the same turn.
  const stopAskEnded = onNeedsYouEnded(({ record, reason }) => void (async () => {
    const ask = record.payload?.ask as { question?: unknown } | undefined;
    const question = typeof ask?.question === "string" ? ask.question : record.body.split("\n").find((line) => line.trim()) ?? ""; const ended = await raisedWaitEnded(record, reason, (paneId) => paneReportsRepository.list(record.ownerUserId, paneId)).catch(() => null); if (ended) await paneReportsRepository.add(record.ownerUserId, ended).catch((error) => app.log.warn({ err: error, paneId: ended.paneId }, "The ended ask could not settle its pane."));
    const roomName = record.roomId ? (await Promise.resolve(store.getRoom(record.roomId)).catch(() => null))?.name ?? record.roomId : "no room";
    await late.service?.notice(record.ownerUserId, `ask-ended:${record.id}`, `A needs-you ask ended WITHOUT the operator's answer: "${record.title}" [${record.id}] in ${roomName}`
      + `${question ? `: "${question}"` : ""} (${reason}). If the operator still has to answer it, raise it again in this turn (space_notify_operator for that `
      + "pane with the question, or have the pane report needs-you again); if it no longer needs them, nothing to do.");
  })().catch((error) => app.log.warn({ err: error, notificationId: record.id }, "Nous could not take an ended needs-you.")));
  const overtakenFacts = (owner: string): OvertakenFacts => ({
    ...(options.copilots.mail ? { threadReplies: (account: string, threadId: string, since: string) => options.copilots.mail!.threadReplies(owner, account, threadId, since).catch(() => []) } : {}),
    host: async (host) => (host === "BROWSER_HOST" ? options.browserHostHealth : options.paneHostHealth)?.().catch(() => null) ?? null,
    contains: spaceRepoContains,
    roomExists: async (roomId) => { try { await store.getRoom(roomId); return true; } catch (error) { return error instanceof SpaceNotFoundError ? false : null; } },
    paneReports: (paneId) => paneReports.list(owner, paneId, 50),
    planOpen: async (planId) => { try { const plan = await store.getClipboardItem(owner, planId); return plan ? planOpen(plan) : false; } catch { return null; } }
  });
  const hostStale = createBrowserHostStaleWatch({ health: options.browserHostHealth ?? (async () => null), changedAt: () => paneSchemasChangedAt(), told: browserHostStaleToldStore() });
  // R11-6 (a): open CLI panes whose MCP servers started before stable's newest MCP script change (stable only: dev's own checkout differs).
  const mcpStale = createMcpStaleWatch({ changedAt: () => mcpServersChangedAt(), panes: async () => {
    const found: McpStalePane[] = [];
    for (const room of await store.listRooms()) {
      if (room.archivedAt || !room.ownerUserId || room.nousExcluded) continue;
      for (const pane of await Promise.resolve(store.listPanes(room.id)).catch(() => [] as Pane[])) {
        // A plain shell has no MCP servers.
        if (pane.isClosed || !isCliPane(pane) || (pane.mode === "TERMINAL" && !pane.terminalRuntimeId?.startsWith("cli:"))) continue;
        const session = await Promise.resolve(store.getActivePaneCliSession(pane.id)).catch(() => null);
        if (session?.startedAt) found.push({ owner: room.ownerUserId, room, pane, startedAt: session.startedAt });
      }
    }
    return found;
  } });
  // RCA 31/10 (E): a Nous dock change on dev tells Nous to port it to the Nous app (stable's checkout holds the dev branch).
  const appParity = createNousAppParityWatch({ git: (args) => nousGitRead(SPACE_INSTALL_ROOT, args) });
  const hostStaleTick = setInterval(() => void (async () => {
    const line = await hostStale.check();
    if (line) for (const owner of new Set([...(await store.listRooms()).map(ownerOf), "user:operator"])) await service.notice(owner, "browser-host-stale", line);
    if (options.config.instance === "stable") for (const [owner, mcpLine] of await mcpStale.check()) await service.notice(owner, "mcp-tools-stale", mcpLine);
    const parityLine = options.config.instance === "stable" ? await appParity.check().catch(() => null) : null;
    if (parityLine) for (const owner of new Set([...(await store.listRooms()).map(ownerOf), "user:operator"])) await service.notice(owner, "nous-app-parity", parityLine);
  })().catch((error) => app.log.warn({ err: error }, "Nous Browser Host age check failed.")), 60_000);
  hostStaleTick.unref?.();
  app.addHook("onClose", async () => {
    stopHostErrors();
    stopCodexStale();
    stopAskEnded();
    clearInterval(hostStaleTick);
    if (standingFirst) clearTimeout(standingFirst);
    if (standingTimer) clearInterval(standingTimer);
    if (paneBeat) clearInterval(paneBeat);
    if (programsImport) clearInterval(programsImport);
    if (planNeedsYouTimer) clearInterval(planNeedsYouTimer);
    if (inboxTimer) clearInterval(inboxTimer);
    offInboxEvents?.();
    score.stop();
    if (followupTick) clearInterval(followupTick);
    if (heldTimer) clearInterval(heldTimer);
    if (parkedTimer) clearInterval(parkedTimer);
    if (changesTimer) clearInterval(changesTimer);
    if (evalCasesTimer) clearInterval(evalCasesTimer);
    if (boardTimer) clearInterval(boardTimer);
    if (priorityPanesTimer) clearInterval(priorityPanesTimer);
    offOperatorLine?.();
    if (briefTimer) clearInterval(briefTimer);
    if (quotaHandoverTimer) clearInterval(quotaHandoverTimer);
    telegram?.stop();
    service.stopAll();
    await repository.dispose();
    await followupsRepository.dispose();
    await closeouts.dispose();
    await nousDb?.dispose();
    await planMarks.dispose();
    await changesRepository.dispose();
    await evalCasesRepository.dispose();
    await lessonStatsRepository.dispose();
    await paneChecks.dispose();
    await paneWatchRows.dispose();
    await awayRepository.dispose();
    await paneReportsRepository.dispose();
    await inboxRepository.dispose();
    await summaries.dispose();
    await goalsRepository.dispose();
    await programsRepository.dispose();
    await sharedRepository.dispose();
  });

  const definitions = nousToolDefinitions({ copilots: Boolean(copilotDeps(options, ownerPanes)), publicInstall: options.config.publicDistribution === true });
  async function progress(owner: string) {
    const now = Date.now();
    const from = new Date(now - NOUS_SCORECARD_WINDOW_DAYS * 86_400_000).toISOString();
    // Every monitor event of the window (kept 30 days), rooms deleted since included (W46).
    const [facts, decisions, events] = await Promise.all([repository.listTurnFacts(owner, from), repository.listDecisions(owner, {}),
      options.monitorEvents ? ownerWaitEvents(owner, from) : []]);
    const [cards, recent, zone] = await Promise.all([allNotifications(options.notifications.list, owner, { status: "ALL", source: "NOUS" }).catch(() => []),
      windowNotifications(owner, from).catch(() => []), Promise.resolve(store.getUserSettings(owner)).then(ownerWorkingTimeZone)]);
    const line = scoreText(owner);
    return { ...nousScorecard({ now, facts, decisions, events, tools: definitions }), predictions: predictionAccuracy(decisions, cards, from),
      operatorAsks: operatorAsksByDay([...recent, ...cards], decisions, from, (at) => localDayHour(Date.parse(at), zone).day), ...(line ? { score: line } : {}) };
  }
  // 2/11 rule 6: every notification since `since`, newest first, paged until one is older.
  async function windowNotifications(owner: string, since: string) {
    const out: SpaceNotification[] = [];
    for (let before: string | undefined; ;) {
      const page = await options.notifications.list(owner, { status: "ALL", limit: 200, ...(before ? { before } : {}) });
      out.push(...page.filter((item) => item.createdAt >= since));
      if (page.length < 200 || page.at(-1)!.createdAt < since) return out;
      before = page.at(-1)!.createdAt;
    }
  }
  /** The newest Score as one line (the world's and space_nous_progress's); null before the first is computed. */
  function scoreText(owner: string): string | null {
    const latest = score.cached(owner);
    return latest ? nousScoreLine(latest) : null;
  }
  // A chat file a pane needs (a ZIP to unzip) goes to Nous's own folder, which panes read at <files root>/nous.
  const attachments = late.attachments = registerNousAttachments(app, { config: options.config, routeOptions: options.routeOptions, owner: (request) => nousOwner(options, request), parseQuery: options.parseQuery,
    share: { dir: join(ownRoot, "attachments"), shown: `${filesRoot ?? NOUS_FILES_ROOT}/${NOUS_OWN_LINK}/attachments` } });
  // space_db_query's description carries the live columns of the tables Nous reads most, so its first query names them right.
  const listTools = async () => {
    const columns = await nousDb?.columns() ?? "";
    return columns ? definitions.map((tool) => tool.name === "space_db_query" ? { ...tool, description: `${tool.description} ${columns}` } : tool) : definitions;
  };
  registerNousMcpRoute(app, { secret: options.auth.sessionSecret, service, tools: listTools, routeOptions: options.routeOptions, attachments, subagents, cloudBrowser: options.config.browserSessionsEnabled === true, ...(options.computer ? { cellProven: options.computer.cellProven } : {}) });
  registerNousLoadRoute(app, { load, routeOptions: options.routeOptions, owner: (request) => nousOwner(options, request), parseQuery: options.parseQuery });
  registerTokenUsageRoute(app, { read: tokenUsage, routeOptions: options.routeOptions, owner: (request) => nousOwner(options, request), parseQuery: options.parseQuery });
  registerNousScoreRoutes(app, { score, routeOptions: options.routeOptions, owner: (request) => nousOwner(options, request), parseQuery: options.parseQuery });
  registerNousSharedFileRoutes(app, { files: sharedFiles, routeOptions: options.routeOptions, owner: (request) => nousOwner(options, request),
    assertPerson: (request) => assertPerson(options, request), parseQuery: options.parseQuery });
  registerNousProgramRoutes(app, { programs, routeOptions: options.routeOptions, owner: (request) => nousOwner(options, request),
    assertPerson: (request) => assertPerson(options, request), parseQuery: options.parseQuery });
  // Job applications and Crypto (operator 3/11 22:33 WIB, nous_msg:e734994004dd): read when the pages ask.
  registerNousReportRoutes(app, { routeOptions: options.routeOptions, owner: (request) => nousOwner(options, request),
    jobReport: options.copilots.job ? (owner) => options.copilots.job!.report(owner) : null, marketingReport: marketing ? (owner) => marketing.report(owner) : null });
  registerSharedMemoryRoutes(app, { shared: sharedMemory, routeOptions: options.routeOptions, parseBody: options.parseBody,
    assertPerson: (request) => assertPerson(options, request),
    audit: async (owner, action, id) => { await store.recordAuditEvent({ actorUserId: owner, traceId: makeSpaceId("trace"), action: `nous.shared_memory.${action}`,
      targetType: "nous_shared_memory", targetId: id ?? sharedMemory.scope(owner), metadata: {} }); } });
  // Nous Live (plan clipboard:f5TgJ4IIJF1m): the Nous app's voice button, one short call to the free pools per spoken turn; real work goes to Nous.
  const liveVoice = options.liveVoice;
  const liveRelay = liveVoice ? new NousLiveRelayTickets() : null;
  registerNousLiveRoutes(app, createNousLive({ gatewayUrl: options.config.gatewayUrl, keyFile: options.config.nousLiveGatewayKeyFile,
    timeZone: async (owner) => ownerWorkingTimeZone(await store.getUserSettings(owner)), language: async (owner) => agentLanguageOf(await store.getUserSettings(owner)),
    board: async (owner) => renderPaneBoard(await paneBoard.board(owner)), openDecisions: (owner) => repository.listDecisions(owner, { statuses: ["OPEN"] }),
    needsYou: (owner) => allNotifications(options.notifications.list, owner, { status: "NEEDS_YOU" }),
    inbox: async (owner) => { const threads = await inboxRepository.threads(owner, { open: true }); return { badge: (await inbox.badge(owner)).badge, threads }; },
    ...(memoryMonthly ? { recall: async (query: string) => recallEntries(await monthlyEntries(), query) } : {}),
    recentMessages: (owner) => repository.listMessages(owner, 12), addMessage: (message) => repository.addMessage(message),
    send: (owner, content, sendOptions) => service.send(owner, content, sendOptions),
    saveNote: (owner, text) => store.upsertClipboardItem({ ownerUserId: owner, source: "AGENT_NOTE", text }),
    ...(options.liveHistory ? { liveHistory: options.liveHistory } : {}),
    voiceChoice: async (owner) => (await store.getUserSettings(owner)).nous?.liveVoice,
    saveVoiceChoice: async (owner, choice) => { await service.saveSettings(owner, { liveVoice: choice }); },
    ...(options.ops?.gatewayAdmin ? { gatewayAccounts: async () => (await options.ops!.gatewayAdmin!.listAccounts()).data } : {}),
    apiAccounts: () => options.apiProviderAccountsProvider?.peek?.()?.data ?? null,
    ...(liveVoice && liveRelay ? {
      cloudLive: managedBox(options.config), relayProviders: async (owner: string) => (await liveVoice.runtime.status(owner)).providers,
      relay: async (owner: string, plan: Parameters<typeof relayUpstream>[2]) => {
        const { ticket, expiresAt } = liveRelay.create(plan, plan.provider === "livekit" ? await nousCloudLiveUpstream(await nousCloudGateway(options.config), plan) : await relayUpstream(liveVoice.runtime, owner, plan));
        // Relative: the app resolves it against the Space it is connected to (the mobile channel's request carries no public host).
        return { websocketUrl: `/api/nous/live/relay/${ticket}`, expiresAt: new Date(expiresAt).toISOString() };
      } } : {}),
    audit: async (owner, sessionId, metadata) => { await store.recordAuditEvent({ actorUserId: owner, traceId: makeSpaceId("trace"), action: "nous.live.turn",
      targetType: "nous_live_session", targetId: sessionId, metadata }); },
    warn: (error, message) => app.log.warn({ err: error }, message) }),
  { routeOptions: options.routeOptions, owner: (request) => nousOwner(options, request), assertPerson: (request) => assertPerson(options, request), parseBody: options.parseBody,
    ...(liveVoice && liveRelay ? { relay: { tickets: liveRelay, websocketRouteOptions: liveVoice.websocketRouteOptions,
      audit: (provider: string, code: number) => app.log.info({ provider, code, event: "nous_live_relay_closed" }, "Nous Live relay closed") } } : {}) });
  registerNousRoutes(app, service, { routeOptions: options.routeOptions, coversApproval, settleDecision, turnTrace: { root: join(dirname(artifactRoot), "nous-step-log"), facts: (owner, since) => repository.listTurnFacts(owner, since), calls: options.ops?.gatewayAdmin?.turnRequestLogs }, setNote: (owner, key, text) => repository.setNote(owner, key, text), selftest: { secret: options.auth.sessionSecret, owner: async () => (await store.getOwnerUser?.())?.id ?? null, runner, selectModel: pickModel },
    previewCards: previewCardsOf(store, paneReportsRepository), stepTranslations: createStepTranslations({ translate: createCardTranslator({ baseUrl: options.config.codexLbBaseUrl ?? null, keyFile: options.config.codexLbKeyFile ?? null }),
      language: async (owner) => agentLanguageOf(await store.getUserSettings(owner)), warn: (error) => app.log.warn({ err: error }, "Nous step translation failed.") }),
    // Each provider names what it has left, as Nous's world does (plan clipboard:mjpENip0ilmC).
    providers: async () => {
      const [list, accounts, gemini] = await Promise.all([providerCatalog.list(), options.ops?.gatewayAdmin?.listAccounts().catch(() => null), options.checkGeminiQuota?.().catch(() => null)]);
      if (!accounts) return list;
      const rooms = nousProviderRooms(accounts.data, options.apiProviderAccountsProvider?.peek?.()?.data ?? null, Date.now(), gemini?.allowed ?? null);
      return list.map((item) => {
        // Space has no pool of its own: its room is how many of the routes in the Gateway order are ready.
        if (item.routes) return { ...item, room: `${item.routes.filter((route) => route.enabled && route.available).length} of ${item.routes.filter((route) => route.enabled).length} routes ready` };
        const room = rooms.find((entry) => entry.provider === item.id);
        return { ...item, room: nousProviderRoomText(room), ...(room && room.api === undefined
          ? { atReset: room.atReset && room.resetCredits ? { ...room.atReset, resetCredits: room.resetCredits } : room.atReset } : {}) };
      });
    },
    async validateModels(owner, patch) {
      if (!patch.provider && !patch.models && !patch.lowSpend?.models && !patch.lowSpend?.criticalModels && !patch.fallbackModel) return;
      const value = mergeNousSettings(await settings(owner), patch);
      const provider = nousProvider(value);
      const choices = [
        ...(patch.provider || patch.models ? Object.values(value.models) : []),
        ...(patch.provider || patch.lowSpend?.models ? Object.values(value.lowSpend.models) : []),
        ...(patch.provider || patch.lowSpend?.criticalModels ? Object.values(value.lowSpend.criticalModels) : [])
      ];
      const selected = (await providerCatalog.list()).find((item) => item.id === provider);
      for (const choice of choices) {
        if (!nousModelMatchesProvider(choice.model, provider)) throw Object.assign(new Error("Choose a model from the selected provider."), { statusCode: 400 });
        // Keep configurable models when a connected provider is temporarily unavailable. Execution always checks live availability.
        if (selected?.available) await providerCatalog.validate({ provider, ...choice });
      }
      if (value.fallbackModel !== "none" && (provider !== "claude" || !value.fallbackModel.startsWith("claude-"))) throw Object.assign(new Error("Fallback models are available only with Anthropic (Claude Code)."), { statusCode: 400 });
    }, owner: (request) => nousOwner(options, request),
    assertPerson: (request) => assertPerson(options, request), parseBody: options.parseBody, parseQuery: options.parseQuery, progress, attachments, away,
    vaultBrokerReport: () => vaultBrokerReport(),
    requests: nousRequests, goalHistory,
    alwaysApproveCounts: async (owner) => alwaysApproveCounts((await settings(owner)).alwaysApprove ?? [],
      await repository.listDecisions(owner, { statuses: ["APPROVED"] }), await allNotifications(options.notifications.list, owner, { status: "ALL" }), Date.now()),
    decisionFiles: async (owner, id) => {
      const decision = await repository.getDecision(owner, id);
      if (!decision) throw new SpaceNotFoundError("This decision does not exist.");
      const { mail, freelance, marketing } = options.copilots;
      return [...await reviewDraftFile(owner, decision.action, { MAIL: mail, FREELANCE: freelance, MARKETING: marketing }), ...await files.decisionFiles(owner, decision.refs.files ?? [])];
    },
    // Hardening step 5: an agent's session turning "May promote" on would let Nous promote; dev runs no Nous (its settings proof).
    assertAllowanceChange: async (request, owner, input) => {
      // The goal loop's policy (2026-10-27) is the operator's too: only a person changes it on stable.
      if (options.config.instance === "stable" && (input.lowSpend !== undefined || input.lowTokenAutomatic !== undefined || input.goals !== undefined
        || input.copilotQuestionsNousFirst !== undefined || input.askOwnHostChanges !== undefined || input.autoResetCredits !== undefined || input.dockTabs !== undefined)) assertPerson(options, request);
      if (!options.autonomous) return;
      const current = await settings(owner);
      if ((input.mayPromote && !current.mayPromote) || (input.mayApproveWarm && !current.mayApproveWarm) || (input.maySecurityHotfix && !current.maySecurityHotfix) || (input.maySend && !current.maySend) || (input.learnedApprovePercent !== undefined && input.learnedApprovePercent < (current.learnedApprovePercent ?? NOUS_LEARNED_APPROVE_PERCENT)) || (input.mayDeleteOwn && !current.mayDeleteOwn) || (input.mayPublish && !current.mayPublish) || (input.mayRestartHosts && !current.mayRestartHosts) || (input.neverBuy && !current.neverBuy) || (input.mayCleanSystem && !current.mayCleanSystem) || (input.shell && !current.shell)
        || (input.telegramInbound && !current.telegramInbound) || (input.neverRefuse && !current.neverRefuse) || input.lowSpend !== undefined || input.lowTokenAutomatic !== undefined || input.goals !== undefined
        || input.askOwnHostChanges !== undefined || nousAutonomyRank(input.autonomy ?? current.autonomy) > nousAutonomyRank(current.autonomy)) assertPerson(options, request);
    } });

  const needsYouAnswers = registerNousPaneBoardRoutes(app, { routeOptions: options.routeOptions, owner: (request) => nousOwner(options, request),
    rememberAlways: (owner, kind) => service.rememberAlways(owner, kind), alwaysKinds: async (owner) => ((await settings(owner)).alwaysApprove ?? []).map((rule) => rule.key),
    neverBuy: async (owner) => (await settings(owner)).neverBuy, learnedApprovePercent: async (owner) => (await settings(owner)).learnedApprovePercent ?? NOUS_LEARNED_APPROVE_PERCENT,
    quiet: async (owner) => (await ownerQuietNow(await store.getUserSettings(owner), owner)).quiet,
    ledger: (owner, row) => repository.appendLedger({ ...row, ownerUserId: owner }), ledgerAnswers: (owner, source, kinds, since) => repository.ledgerAnswers(owner, source, kinds, since),
    assertPerson: (request) => assertPerson(options, request), parseBody: options.parseBody, parseQuery: options.parseQuery, board: paneBoard,
    async pane(owner, paneId) {
      const pane = await Promise.resolve().then(() => store.getPane(paneId)).catch(() => null);
      if (!pane || pane.isClosed) return null;
      const room = await store.getRoom(pane.roomId);
      return ownerOf(room) === owner && !room.archivedAt ? { room, pane } : null;
    },
    answerPrompt: (owner, room, pane, answer, submit) => tools.execute("space_answer_pane", { room: room.id, pane: pane.id, answer, ...(submit === undefined ? {} : { submit }) },
      { owner, turnId: "pane-board", callId: makeSpaceId("call"), traceId: makeSpaceId("trace"), operator: true }), ...(options.monitorEvents ? { roomEventOpen: async (eventId: string) => ["OPEN", "ESCALATED"].includes((await options.monitorEvents!.getEvent(eventId))?.status ?? "") } : {}),
    async answerCopilot(owner, input) {
      if (!copilots) throw new Error("The copilots are not available here.");
      return copilots.answerQuestion(owner, { ...input, by: "USER" });
    },
    send: (owner, content, sendOptions) => service.send(owner, content, sendOptions),
    notifications: options.notifications, nousOn: enabled,
    inbox: (owner, key, line) => service.notice(owner, key, line),
    unblockPlan: (owner, planId) => unblockPlanWait(store, owner, planId),
    planWait: (owner, record) => planNeedsYou.waitOf(owner, record),
    // The operator's answer on a pane's card answers its open question, so the open-question guard lets it through.
    sendToPane: (owner, room, pane, text) => tools.execute("space_send_to_pane", { room: room.id, panes: [pane.id], text },
      { owner, turnId: "needs-you", callId: makeSpaceId("call"), traceId: makeSpaceId("trace"), answering: true, operator: true }),
    typeCode: async (_owner, _room, pane, text) => options.pressKeys
      ? typeCodeNow({ inspect: options.inspectPane, pressKeys: options.pressKeys }, pane, text, makeSpaceId("trace")) : "typing into panes is unavailable here",
    decideCopilot: (owner, action) => executeAction({ id: `needs-you:${action.itemId}`, ownerUserId: owner, action } as NousDecision),
    ...(options.copilots.mail ? { requestMailFix: async (owner: string, pane: Pane, input: { account: string; threadId: string; note: string }) => {
      await options.copilots.mail!.requestFix(owner, pane, input);
    } } : {}),
    ...(copilots ? { briefCopilot: (owner: string, pane: Pane, text: string) => copilots.brief(owner, pane, text) } : {}) });

  const warn = (error: unknown, message: string) => app.log.warn({ err: error }, message);
  const operatorPanes = createOperatorPaneChanges({ notice: (owner, key, line) => service.notice(owner, key, line), roomName: async (roomId) => (await store.getRoom(roomId)).name });
  // Operator 9/11 13:31 WIB: Go now finds the card's page again at the click (the web app, the Nous app's ?needsYou= link and the banner).
  const needsYouPlace = createNeedsYouPlaces({ store, ...(options.browserAgents ? { agents: options.browserAgents } : {}), notifications: options.notifications,
    log: (error) => app.log.warn({ err: error }, "A needs-you card's page could not be found again.") });
  app.post("/api/notifications/:id/place", options.routeOptions, async (request) => {
    const owner = await nousOwner(options, request);
    const { id } = options.parseQuery(z.object({ id: notificationIdSchema }).strict(), request.params);
    const card = await options.notifications.get(owner, id);
    if (!card) throw new SpaceNotFoundError("That notification does not exist.");
    const found = await needsYouPlace(card);
    // A page card whose page is gone stops offering Go and closes (nous_msg:c2e18abc); any other ask stays open without its dead page (goal 7365014c).
    if (found.page && !found.place && (card.status === "OPEN" || card.status === "READ")) {
      await (needsYouPageOnly(card) ? options.notifications.setStatus(owner, card.id, "RESOLVED", { resolvedReason: "its page is no longer open" }, "its page is no longer open")
        : options.notifications.addPayload(owner, card.id, { browserPage: null })).catch((error: unknown) => app.log.warn({ err: error }, "A needs-you card whose page is gone could not be updated."));
    }
    return found;
  });
  // The unified «Εισερχόμενα» (plan clipboard:aE7U1J_gU9OV): one view of needs-you, decisions, done, updates, alerts, Nous's queue and requests.
  registerUnifiedInboxRoutes(app, { routeOptions: options.routeOptions, owner: (request) => nousOwner(options, request), assertPerson: (request) => assertPerson(options, request),
    parseBody: options.parseBody, parseQuery: options.parseQuery, notifications: options.notifications, decisions: (owner) => service.decisions(owner),
    answerDecision: (owner, id, input) => service.answer(owner, id, input), inbox: async (owner) => (await service.state(owner)).inboxItems ?? [],
    requests: nousRequests, answerNeedsYou: (request, id, input) => needsYouAnswers.operatorAnswer(request, id, input) });
  const followUp = late.followUp = createRequestFollowUp({ reopen: (owner, id, note) => requestDone.reopen(owner, id, note, { operator: true }), send: (owner, content, sendOptions) => service.send(owner, content, sendOptions), byClientId: (owner, id) => service.operatorMessageByClientId(owner, id), getMessage: (owner, id) => repository.getMessage(owner, id), inbox, assertPerson: (request) => assertPerson(options, request), warn: (details, message) => app.log.warn(details, message) });
  registerInboxRoutes(app, { routeOptions: options.routeOptions, owner: (request) => nousOwner(options, request), assertPerson: (request) => assertPerson(options, request),
    parseBody: options.parseBody, parseQuery: options.parseQuery, repository: inboxRepository, inbox, notifications: options.notifications, followUp: followUp.route,
    answerNeedsYou: (request, id, input) => needsYouAnswers.operatorAnswer(request, id, input), answerDecision: (owner, id, input) => service.answer(owner, id, input),
    dismissDecision: (owner, id) => service.dismiss(owner, id), timeZone: async (owner) => ownerWorkingTimeZone(await store.getUserSettings(owner)),
    askLive: createAskLive({ notifications: options.notifications, paneOpen: async (paneId) => { try { return !(await store.getPane(paneId)).isClosed; } catch (error) { if (error instanceof SpaceNotFoundError) return null; throw error; } },
      places: createNeedsYouPlaceReads({ store, ...(options.browserAgents ? { agents: options.browserAgents } : {}) }),
      handoffs: async (roomId) => store.listBrowserHandoffRequests(roomId), reports: (owner) => paneReports.latest(owner) }) });
  // A click on a workspace path in any of Space's texts: its Agent File (the one with its content, or filed now), opened as the preview.
  app.post("/api/nous/files/agent-file", options.routeOptions, async (request) => {
    const owner = await nousOwner(options, request);
    const { path } = options.parseBody(z.object({ path: z.string().trim().min(1).max(2000) }).strict(), request.body ?? {});
    return { artifact: await fileMentions.publish(owner, path) };
  });
  // Every agent reads the database through Nous's read-only space_db_query (`space-admin-action db-query`), never with credentials; ADMIN only, since it reads every account's rows.
  app.post("/api/nous/db/query", options.routeOptions, async (request) => {
    await nousOwner(options, request);
    if (request.user?.role !== "ADMIN") throw Object.assign(new Error("Database reads are for administrators."), { statusCode: 403 });
    if (!nousDb) throw Object.assign(new Error("This instance has no PostgreSQL database."), { statusCode: 503 });
    const args = options.parseBody(nousDbArgsSchema.strict(), request.body ?? {});
    // The refusal or PostgreSQL's (redacted) answer reaches the agent, not a bare 500.
    try { return { text: await nousDb.query(args) }; } catch (error) { throw Object.assign(new Error(error instanceof Error ? error.message : String(error)), { statusCode: 400 }); }
  });
  registerNousRsiRoutes(app, { cases: evalCasesRepository, changes: changesRepository, run: paneBoardRunner, routeOptions: options.routeOptions,
    owner: (request) => nousOwner(options, request), parseBody: options.parseBody, parseQuery: options.parseQuery });
  // Pane Watch step 4 (plan clipboard:JDehxybeEgwv), read only: every pane's last change beside Nous's last check, and one pane's timeline.
  app.get("/api/nous/pane-watch", options.routeOptions, async (request) => {
    const owner = await nousOwner(options, request);
    return { panes: await paneWatchChanges(paneWatchRows, await paneWatch.list(owner), owner, Date.now()) };
  });
  app.get("/api/nous/pane-watch/:paneId", options.routeOptions, async (request) => {
    const owner = await nousOwner(options, request);
    const { paneId } = options.parseQuery(z.object({ paneId: z.string().trim().regex(/^pane:[A-Za-z0-9_-]{4,80}$/) }).strict(), request.params);
    const pane = await Promise.resolve(store.getPane(paneId)).catch(() => null);
    const room = pane ? await Promise.resolve(store.getRoom(pane.roomId)).catch(() => null) : null;
    if (!pane || room?.ownerUserId !== owner) throw Object.assign(new Error(`Pane ${paneId} was not found.`), { statusCode: 404 });
    const watch = (await paneWatchRows.list(owner)).find((row) => row.paneId === paneId) ?? null;
    return { paneId, roomId: pane.roomId, watch, check: (await paneWatch.list(owner)).find((check) => check.paneId === paneId) ?? null,
      entries: await paneTimeline(store, paneId, historySince(await store.getUserSettings(owner))) };
  });
  // Space Link files (plan step 5): a linked SpaceApp's manage scope reads the agent workspace through the same guards as Nous's reads.
  const filePath = z.object({ path: z.string().trim().min(1).max(2000) }).strict();
  app.get("/api/nous/files/stat", options.routeOptions, async (request) => {
    await nousOwner(options, request);
    return await files.stat(options.parseQuery(filePath, request.query).path);
  });
  app.get("/api/nous/files/content", { ...options.routeOptions, compress: false }, async (request, reply) => {
    await nousOwner(options, request);
    const opened = await files.open(options.parseQuery(filePath, request.query).path);
    reply.header("content-type", "application/octet-stream");
    return sendBytes(request, reply, opened.handle, opened.size);
  });
  return {
    service, notes: (owner) => repository.listNotes(owner),
    fileMentions, programs, serverLoadLevel: async () => serverLoad ? (await serverLoad.read().catch(() => null))?.level ?? null : null,
    providerRooms: async (owner) => { const state = await tokens(owner); return nousProviderRooms(state.accounts, state.api ?? null, Date.now(), state.geminiPanes); },
    attachmentPath: async (request, id) => (await attachments.file(await nousOwner(options, request), id)).path,
    holdPanePrompt: async (pane, text, keepRelease) => {
      if (!held) return null;
      const room = await store.getRoom(pane.roomId);
      return held.holdPromptBehindModel(ownerOf(room), { roomId: room.id, roomName: room.name, paneId: pane.id, paneName: paneLabel(pane) }, text, keepRelease);
    },
    paneChanged: (change) => operatorPanes.note(change),
    inboxAsks: async (owner, threadId) => (await inboxRepository.thread(owner, threadId)) ? inboxThreadState(await inboxRepository.events(owner, threadId)).openAsks : null,
    active, providerRecovered: async (owner, room, delivery, pool) => { if (room.kind === "AGENT_PROOF" || !nousSeesRoom(room) || !await enabled(owner)) return;
      await service.notice(owner, `provider-recovered:${pool}:${delivery}`, `Space Gateway: ${pool} has capacity again. Reconcile matching quota stops; do not duplicate continuation of the same turn.`, undefined, { routine: true }); void quotaHandover?.wake(owner, pool).catch(error => warn(error, "Quota recovery check failed.")); },
    holdsCopilotQuestions,
    coversApproval,
    autoAnswer: async (record) => (await needsYouAnswers.autoAnswer(record))?.notification ?? null, approvalRate: (card) => needsYouAnswers.approvalRate(card),
    recommend: async (card) => baseRateRecommendation(await repository.listLedger(card.ownerUserId, new Date(Date.now() - 30 * 86_400_000).toISOString()), card),
    principlePick: async (card) => memoryMonthly && principleAgainst(card.recommended, card.context) ? principlePick(card.recommended, card.context, card.options, operatorRules(await monthlyEntries())) : null,
    paneReports,
    async paceExempt(paneId, heldAt) {
      const { paneIds, emergencies } = await paceExemptions();
      return paneIds.includes(paneId) || emergencyReleases(emergencies, paneId, heldAt);
    },
    monitorEvent(event) {
      // Goal 5acd171d: the turn end right after the pane's own done or failed report says nothing new (a failed read keeps it a real line).
      const endTold = async (owner: string, paneId: string | null) => Boolean(paneId) && endAlreadyReported(await paneReports.list(owner, paneId!).catch(() => []), Date.now());
      // A pane that starts waiting or finishes changes its row on the board (the dock refetches it).
      if (event.paneId) publishBoard(event.roomId, event.paneId);
      const report = (event.kind === "FINISHED" || event.kind === "WAITING" || event.kind === "ERROR") && event.status === "OPEN" && event.paneId
        ? paneReports.fromEvent(event).catch((error: unknown) => { warn(error, "Pane report failed."); return null; }) : null;
      if (!options.autonomous || (event.kind !== "FINISHED" && event.status !== "OPEN" && event.status !== "ESCALATED")) return;
      void (async () => {
        if (event.kind === "FINISHED" && event.paneId) await followups.paneFinished(event.paneId);
        const owner = await roomOwner(event.roomId);
        if (!(await enabled(owner)) || mutes.silences(owner, event.roomId, event.kind)) return;
        const room = await store.getRoom(event.roomId);
        if (room.nousExcluded) return;
        const pane = event.paneId ? await Promise.resolve().then(() => store.getPane(event.paneId!)).catch(() => null) : null;
        // The turn's report or the waiting question (pane-reports.ts) says what the pane did or asks; agents' test rooms keep the bare line.
        const said = room.kind === "AGENT_PROOF" ? null : await report;
        // Item 29c (26-27/10): every real Claude permission wait ended 2 minutes after it asked, denied by Claude Code's built-in removal check.
        const expires = event.kind === "WAITING" && event.status === "OPEN" && pane?.terminalRuntimeId === "cli:claude" && event.title.endsWith("Permission prompt");
        // Queue item 39: the same wait on the same pane with the same question reaches the inbox once an hour (an expiring prompt always does).
        if ((event.kind === "WAITING" || event.kind === "STUCK") && event.paneId && !expires
          && !waitLineGate(event.paneId, event.kind, `${event.title}\n${event.detail ?? ""}\n${said?.summary ?? ""}${roomAgentGaveUp(event)}`)) return;
        // W45 step 1 (97 OVERLAP notices in 27/10-3/11, none answered by an agent): each overlap is its own urgent line with what to do.
        const overlap = event.kind === "OVERLAP";
        const line = `Room "${room.name}"${pane ? ` pane ${paneLabel(pane)}` : ""}: ${event.kind} — ${event.title}${event.detail ? ` (${oneLine(event.detail)})` : ""}`
          + `${said ? `; its ${said.status === "QUESTION" ? "question" : "report"} (pane data): "${oneLine(said.summary)}"` : ""}`
          + (expires ? ". Claude Code denies this prompt by itself 2 minutes after it asked (its built-in removal check): answer it now with space_answer_pane (decline:true if unsure), never only read it." : "") + roomAgentGaveUp(event)
          // Goal ee5a573e (plan clipboard:6HB4dTuxRUyr): a CLI's question is Nous's first; room-agent-event-routing.ts gives it to the operator after 10 minutes.
          + (event.kind === "QUESTION" ? ". Yours first: answer it in the pane (space_answer_pane), or raise your own card with `checked`; still waiting after 10 minutes, it goes to the operator." : "")
          + (overlap ? ". Coordinate it now: send ONE text with space_send_to_pane to the pane that should yield, naming who owns which shared file and the merge order"
            + " (the first submits; the other runs `git merge dev` after that ticket deploys, then submits). That send records this notice as answered." : ""), gaveUp = pane ? gaveUpWaitItem(event, `${room.name}/${paneLabel(pane)}`, line) : null;
        await service.notice(owner, overlap ? `monitor:${event.eventId}` : `monitor:${event.paneId ?? event.roomId}:${event.kind}`, line,
          // R20-tok-3: a turn end with nothing new to say (its report repeats the last one, or none) is routine.
          undefined, expires ? { soonMs: 5_000, asap: true } : gaveUp ? { soonMs: 5_000, items: [gaveUp] } : overlap || said?.status === "BLOCKED" ? { soonMs: 5_000 } : event.kind === "FINISHED" && (!said || await endTold(owner, event.paneId)) ? { routine: true } : {});
      })().catch((error) => warn(error, "Nous could not take a monitor event."));
    },
    notification(item) {
      if (!options.autonomous || item.source === "ROOM_AGENT" || item.source === "NOUS" || item.severity === "INFO") return;
      void (async () => {
        // A held card carries what its copilot's memory and Space Memory hold about it, kept for later turns, and its line carries its hold A item and runs at once (plan clipboard:7L5KyWp3kQsP).
        if (item.payload?.heldForNous) {
          const memory = await heldQuestionRecall(item, { ...(nousDb ? { copilot: (query: string) => nousDb.memories(item.ownerUserId, query) } : {}),
            ...(memoryMonthly ? { space: monthlyEntries } : {}) });
          if (memory.length) await options.notifications.addPayload(item.ownerUserId, item.id, { recall: memory }).catch((error: unknown) => warn(error, "Nous could not keep a question's recall."));
          const line = heldCardLine(item, memory);
          await service.notice(item.ownerUserId, `notification:${item.dedupeKey ?? item.id}`, line, undefined, { soonMs: 5_000, items: [heldQuestionItem(item, line)] });
          return;
        }
        const line = `${item.source} ${item.kind}: ${item.title}${item.body ? ` — ${oneLine(item.body)}` : ""} [${item.id}]${typeof item.payload?.heldUntil === "string" ? " (held for the morning)" : ""}`;
        const window = copilotWindowed(item) ? copilotWindow(item, line) : null; await service.notice(item.ownerUserId, window?.key ?? `notification:${item.dedupeKey ?? item.id}`, window?.line ?? line, window?.onDone);
      })().catch((error) => warn(error, "Nous could not take a notification."));
    },
    async handles(event) {
      // A CLI's "Question for you" (kind QUESTION): the autopilot escalates it; Nous answers from its inbox line within 10 minutes, then it is the operator's.
      return event.kind !== "STUCK" && event.kind !== "QUESTION" && await active(await roomOwner(event.roomId)).catch(() => false);
    },
    standingOrders: standing
  };
}
import { createSharedMemory } from "./shared-memory.js";
import { registerSharedMemoryRoutes } from "./shared-memory-routes.js";
import { registerUnifiedInboxRoutes } from "./unified-inbox-routes.js";
import { createInboxService } from "../inbox/service.js";
import { createRequestFollowUp, type RequestFollowUp } from "./request-follow-up.js";
import { loadPreviewRequests, previewHold } from "./preview-first.js";
import { registerInboxRoutes } from "../inbox/routes.js";
import { createAskLive } from "../inbox/ask-live.js";
import { SPACE_INSTALL_ROOT, nousAutonomyRank, notificationListQuerySchema, planStepSchema } from "@space/contracts";
import { readSiteVisits } from "../site-visits.js";
import { INSTALL_PINGS_PATH, summarizeInstallPings } from "../install-telemetry-routes.js";
import { handoffActive } from "../notifications/browser-handoff.js";
import { paneBrowserRelaunch, relaunchOnReport } from "../browser-unresponsive.js";
import { type ModelPicker, nousCloudGateway, publicHost, nousTurnBackend, turnRunner, helperRunner } from "./turn-runner.js";
import { oneLine, copilotDeps } from "./copilot-deps.js";
import { type NousWiringOptions } from "./wiring-options.js";
export { type NousWiringOptions } from "./wiring-options.js";
export { copilotDeps } from "./copilot-deps.js";
export { runOnWorker, NOUS_SHELL_NOTE, NOUS_GEMINI_BATCH_NOTE, NOUS_PUBLIC_NOTE, NOUS_MANAGED_NOTE, NOUS_NEVER_REFUSE_NOTE, NOUS_CONNECT_CLAUDE, NOUS_UPDATE_CLI, NOUS_FREE_MODEL_NOTE, NOUS_CLOUD_BUSY, nousTurnBackend, withEarlierAttempts, NOUS_STEP_LIMIT, NOUS_BROKER_TRANSIENT, NOUS_BROKER_RETRY_MS, turnRunner, helperRunner } from "./turn-runner.js";
