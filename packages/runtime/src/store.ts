import { withHoldCode } from "@space/contracts";
import { t3CodePaneMetadataSchema, type FreelanceEgressRoute, type T3CodePaneMetadata, type TaskSchedule } from "@space/contracts";
import { jobApplyPaneMetadataSchema, mailCopilotPaneMetadataSchema, marketingCopilotPaneMetadataSchema, freelanceCopilotPaneMetadataSchema, designPaneMetadataSchema, appStudioPaneMetadataSchema, videoPaneMetadataSchema, securityCopilotPaneMetadataSchema, type SecurityCopilotPaneMetadata, monitoringCopilotPaneMetadataSchema, type MonitoringCopilotPaneMetadata, engineerCopilotPaneMetadataSchema, type EngineerCopilotPaneMetadata, type AppStudioPaneMetadata, type VideoPaneMetadata, type DesignPaneMetadata, type JobApplyPaneMetadata, type MailCopilotPaneMetadata, type MarketingCopilotPaneMetadata, type FreelanceCopilotPaneMetadata } from "@space/contracts";
import { type PlanExecutionEvent } from "./plan-execution-repository.js";
import { managedPlanProjection } from "./plan-execution-projection.js";
import { foldTerminalModes } from "./terminal-modes.js";
import { InMemoryPlanExecutionRepository, type PlanExecutionRepository } from "./plan-execution-repository.js";
import type { GoogleAccount, VerifiedGoogleIdentity } from "./google-accounts.js";
import { isEngineerTab, type EngineerTabMark, mergeDateTimeSettings, panesTowardCap, roomBrowserPaneRefusal, setupExecutionStateSchema, type SetupExecutionState } from "@space/contracts";
import { createSetupCompletion, type CompleteSetupExecutionInput } from "./setup-execution.js";
import { transitionAgentRunLedger, agentRunEvaluationSchema, pickNextAvailablePaneName } from "@space/contracts";
import { splitCliHostTranscriptContent, isLightCodexPane } from "@space/contracts";
import type { PaneBatchClaim } from "@space/contracts";
import type { TaskTitleState } from "@space/contracts";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { nanoid } from "nanoid";
import { z } from "zod";
import { defaultToolRoutingState, toolRoutingStateSchema, type ToolRoutingStateV1 } from "@space/contracts";
import {
  adminOperationRunSchema,
  agentPaneBindingSchema,
  agentPaneStoredSessionSchema,
  agentToolAssignmentSchema,
  artifactSchema,
  authUserSchema,
  browserCaptureJobSchema,
  browserCaptureSegmentSchema,
  browserControlLeaseSchema,
  browserHandoffRequestSchema,
  clipboardItemSchema,
  checkPlanDependencies,
  PLAN_MAP_KEYS,
  keepParkedClock,
  clampOpenPlanProgress,
  planStepsPercentage,
  closeOpenPlanSteps,
  holdPlanForChecks,
  planChecksProblem,
  taskRunIsAhead,
  planIsParked,
  cliMaintenanceAuthHandoffSchema,
  cliMaintenanceDiagnosticsSchema,
  cliMaintenanceEventSchema,
  cliRuntimeSettingSchema,
  cliToggleRuntimeIdSchema,
  cliAccountProfileSchema,
  cliAccountProfileIdSchema,
  createCliAccountProfileInputSchema,
  cliToggleRuntimeIds,
  codexCliModeDefaultsSchema,
  codexCliModeDefaultPairsSchema,
  createAdminOperationRunInputSchema,
  createCliMaintenanceAuthHandoffInputSchema,
  createCliMaintenanceEventInputSchema,
  createUserLinkRequestSchema,
  createBrowserCaptureJobInputSchema,
  createBrowserCaptureSegmentInputSchema,
  createBrowserControlLeaseInputSchema,
  createBrowserHandoffRequestInputSchema,
  createMemoryChangeSetInputSchema,
  claimMemoryCommandInputSchema,
  createMemoryConsolidationFindingInputSchema,
  createMemoryConsolidationOperationInputSchema,
  createMemoryConsolidationRunInputSchema,
  idSchema,
  isAgentFileArtifact,
  isRoomMediaArtifact,
  isoDateTimeSchema,
  createPaneBrowserSessionInputSchema,
  createPaneCliSessionInputSchema,
  createPaneCliHostOutputInputSchema,
  createPaneCliTerminalControlLeaseInputSchema,
  createPaneCliTranscriptChunkInputSchema,
  createRoomAgentActionInputSchema,
  createRoomAgentMissionInputSchema,
  createRoomAgentRequestInputSchema,
  movePaneInputSchema,
  createSpaceAgentMessageInputSchema,
  createSpaceAgentRunInputSchema,
  createSpaceAgentSessionInputSchema,
  createProviderInputSchema,
  modelSchema,
  memoryChangeSetSchema,
  memoryChangeSetSummarySchema,
  linkMemoryCacheInputSchema,
  listClipboardItemsQuerySchema,
  listSharedChatMessagesQuerySchema,
  listAuditChainQuerySchema,
  type SendSharedChatMessageInput,
  type ListSharedChatMessagesQuery,
  type SharedChatMessage,
  type ListAuditChainQuery,
  type AuditChainEntry,
  type AuditVerifyResponse,
  listTaskItemsQuerySchema,
  taskItemSchema,
  updateTaskItemInputSchema,
  upsertTaskItemInputSchema,
  taskScheduleNextRunAt,
  taskRunReasonOf,
  taskRunStatusOfReport,
  TASK_RUN_NO_REPORT_MS,
  TASK_RUN_STATUSES,
  historySince,
  ownerWorkingTimeZone,
  resolveTaskScheduleZone,
  listUserLinksQuerySchema,
  listMemoryCacheLinksQuerySchema,
  memoryCacheLinkSchema,
  memoryCommandIdempotencySchema,
  memoryConsolidationFindingSchema,
  memoryConsolidationOperationSchema,
  memoryConsolidationRunSchema,
  memoryIssueStateSchema,
  paneBrowserSessionSchema,
  paneSchema,
  paneCliSessionSchema,
  paneCliTerminalControlLeaseSchema,
  paneCliCodexThreadOwnershipSchema,
  paneCliTranscriptChunkSchema,
  providerSettingsSchema,
  providerSchema,
  releasePreviewSchema,
  roomAgentActionRecordSchema,
  roomAgentMissionRecordSchema,
  roomAgentRequestRecordSchema,
  roomAgentTaskRunRecordSchema,
  roomAgentSupervisorQueueItemSchema,
  redactPersistedTranscriptContent,
  setupConnectionCheckEventSchema,
  setupConnectionCheckRunSchema,
  spaceAgentMessageRecordSchema,
  spaceAgentRunRecordSchema,
  spaceAgentSessionRecordSchema,
  sourceControlConnectionSchema,
  spaceConfigBundleSchema,
  sanitizeConfigBundleData,
  configBundleVersion,
  sourceControlProviderSchema,
  updateProviderInputSchema,
  updateProviderSettingsInputSchema,
  updateCodexCliModeDefaultsInputSchema,
  updateCliRuntimeSettingInputSchema,
  updateCliRuntimeVpnInputSchema,
  updateAdminOperationRunInputSchema,
  updateCliMaintenanceAuthHandoffInputSchema,
  updatePaneCliSessionInputSchema,
  updatePaneCliTerminalControlLeaseInputSchema,
  updateRoomAgentActionInputSchema,
  updateRoomAgentMissionInputSchema,
  upsertRoomAgentTaskRunInputSchema,
  updatePaneBrowserSessionInputSchema,
  updateBrowserCaptureJobInputSchema,
  updateBrowserCaptureSegmentInputSchema,
  updateBrowserControlLeaseInputSchema,
  updateBrowserHandoffRequestInputSchema,
  updateMemoryChangeSetInputSchema,
  updateMemoryConsolidationFindingInputSchema,
  updateMemoryConsolidationOperationInputSchema,
  updateMemoryConsolidationRunInputSchema,
  upsertMemoryIssueStateInputSchema,
  updateArtifactRetentionInputSchema,
  updateSpaceAgentMessageInputSchema,
  updateSpaceAgentRunInputSchema,
  updateSpaceAgentSessionInputSchema,
  upsertAgentPaneStoredSessionInputSchema,
  updateAgentPaneBindingInputSchema,
  updateAgentToolAssignmentInputSchema,
  upsertAgentPaneBindingInputSchema,
  upsertClipboardItemInputSchema,
  updateUserLinkRequestSchema,
  userLinkSchema,
  defaultUserSettings,
  userSettingsSchema
} from "@space/contracts";
import { SPACE_AGENT_HOME, SPACE_INSTALL_ROOT } from "@space/contracts";
import type {
  AdminOperationRun,
  AdminUserItem,
  UserInvite,
  UserInviteRole,
  RoomShare,
  AgentPaneBinding,
  AgentPaneHistoryItem,
  AgentPaneStoredSession,
  AgentToolAssignment,
  Artifact,
  AuditEvent,
  BrowserCaptureJob,
  BrowserCaptureMetrics,
  BrowserCaptureSegment,
  BrowserControlLease,
  BrowserHandoffRequest,
  BrowserHandoffStatus,
  Capability,
  ClipboardItem,
  CliMaintenanceAuthHandoff,
  CliMaintenanceDiagnostics,
  CliMaintenanceEvent,
  CliRuntimeSetting,
  CliToggleRuntimeId,
  CliAccountProfile,
  CreateCliAccountProfileInput,
  CreateUserLinkRequest,
  CodexAppServerHandshakeCheck,
  CodexAppServerTurnSmokeCheck,
  CodexCliModeDefaultPairs,
  CodexCliModeDefaults,
  CreateAuditEventInput,
  CreateAdminOperationRunInput,
  CreateArtifactInput,
  CreateBrowserCaptureJobInput,
  CreateBrowserCaptureSegmentInput,
  CreateBrowserControlLeaseInput,
  CreateBrowserHandoffRequestInput,
  CreateCliMaintenanceAuthHandoffInput,
  CreateCliMaintenanceEventInput,
  CreateImportCandidateInput,
  CreateMemoryChangeSetInput,
  CreateMemoryEntryInput,
  CreatePaneInput,
  CreatePaneBrowserSessionInput,
  CreatePaneCliSessionInput,
  CreatePaneCliHostOutputInput,
  CreatePaneCliTerminalControlLeaseInput,
  CreatePaneCliTranscriptChunkInput,
  CreateProviderInput,
  CreateRoomAgentActionInput,
  CreateRoomAgentMissionInput,
  CreateRoomAgentRequestInput,
  CreateReviewCheckInput,
  CreateReviewDecisionInput,
  CreateReviewDiffSummaryInput,
  CreateRoomInput,
  CreateSpaceAgentMessageInput,
  CreateSpaceAgentRunInput,
  CreateSpaceAgentSessionInput,
  CreateSkillProposalInput,
  CreateSwarmReconcileInput,
  CreateSwarmTaskInput,
  Event,
  ImportCandidate,
  ImportCandidateDecisionInput,
  ClaimSwarmLockInput,
  ListArtifactsQuery,
  ListClipboardItemsQuery,
  ListTaskItemsQuery,
  ListTaskRunsQuery,
  TaskRun,
  TaskRunListResponse,
  TaskRunStatus,
  TaskStepRun,
  TaskWorkflow,
  ListUserLinksQuery,
  ListImportCandidatesQuery,
  ListMemoryChangeSetsQuery,
  ListMemoryCacheLinksQuery,
  ListMemoryIssueStatesQuery,
  ListReviewChecksQuery,
  ListReviewDecisionsQuery,
  ListReviewDiffSummariesQuery,
  ListMemoryQuery,
  ListSwarmTasksQuery,
  MemoryEmbeddingSmokeCheck,
  MemoryChangeSet,
  MemoryChangeSetSummary,
  MemoryCacheLink,
  MemoryCommandClaim,
  MemoryCommandIdempotency,
  MemoryConsolidationFinding,
  MemoryConsolidationOperation,
  MemoryConsolidationRun,
  MemoryIssueState,
  MemoryVectorReadiness,
  MovePaneInput,
  MovePaneResult,
  McpDiscoverySmokeCheck,
  McpGatewayStatus,
  McpServerConfig,
  McpServer,
  McpTool,
  MemoryEntry,
  Model,
  Pane,
  PaneBrowserSession,
  PaneCliSession,
  PaneCliTerminalControlLease,
  PaneCliCodexThreadOwnership,
  PaneCliCodexThreadOwnershipSource,
  PaneCliTranscriptChunk,
  Provider,
  ProviderSettings,
  ProviderValidationResult,
  PublicWaitlistSource,
  ReleasePreview,
  SetupConnectionCheckEvent,
  SetupConnectionCheckRun,
  SetupConnectionState,
  SetupOnboarding,
  PostSwarmMessageInput,
  ReleaseSwarmLockInput,
  ReviewDecision,
  ReviewCheck,
  ReviewDiffSummary,
  Room,
  RoomCliActivity,
  RoomPaneLayoutResult,
  RoomAgentActionRecord,
  RoomAgentMissionRecord,
  RoomAgentRequestRecord,
  RoomAgentTaskRunRecord,
  RoomAgentSupervisorQueueItem,
  Skill,
  SpaceAgentMessageRecord,
  SpaceAgentRunRecord,
  SpaceAgentSessionRecord,
  SpaceConfigBundle,
  SpaceConfigRoom,
  ExportConfigOptions,
  ImportConfigOptions,
  ConfigSection,
  ImportConfigResult,
  SourceControlConnection,
  SourceControlProvider,
  SourceControlVerificationCode,
  SwarmLock,
  SwarmMessage,
  SwarmReconcile,
  SwarmState,
  SwarmTask,
  Turn,
  TurnRuntime,
  UpdateAgentPaneBindingInput,
  UpdateAdminOperationRunInput,
  UpdateAgentToolAssignmentInput,
  UpdateCliMaintenanceAuthHandoffInput,
  UpdateArtifactRetentionInput,
  UpdateUserLinkRequest,
  UpdateBrowserCaptureJobInput,
  UpdateBrowserCaptureSegmentInput,
  UpdateBrowserControlLeaseInput,
  UpdateBrowserHandoffRequestInput,
  UpdateMemoryChangeSetInput,
  UpdateMemoryConsolidationFindingInput,
  UpdateMemoryConsolidationOperationInput,
  UpdateMemoryConsolidationRunInput,
  UpdatePaneBrowserSessionInput,
  UpdatePaneCliSessionInput,
  UpdatePaneCliTerminalControlLeaseInput,
  UpdatePaneLayoutInput,
  UpdatePlanProgressRequest,
  UpdateRoomInput,
  UpdateProviderInput,
  UpdateProviderSettingsInput,
  UpdateCodexCliModeDefaultsInput,
  UpdateCliRuntimeSettingInput,
  UpdateCliRuntimeVpnInput,
  UpdateRoomAgentActionInput,
  UpdateRoomAgentMissionInput,
  UpdateSpaceAgentMessageInput,
  UpdateSpaceAgentRunInput,
  UpdateSpaceAgentSessionInput,
  UpdateSwarmTaskInput,
  UpdatePaneInput,
  UpdateTaskItemInput,
  UpsertClipboardItemInput,
  UpsertTaskItemInput,
  UpsertAgentPaneStoredSessionInput,
  UpsertRoomAgentTaskRunInput,
  UpsertAgentPaneBindingInput,
  AuthUser,
  TaskItem,
  UserLink,
  WorkflowRun,
  UserSettings,
  UpdateUserSettingsInput
} from "@space/contracts";
import type {
  ClaimMemoryCommandInput,
  CreateMemoryConsolidationFindingInput,
  CreateMemoryConsolidationOperationInput,
  CreateMemoryConsolidationRunInput,
  LinkMemoryCacheInput,
  UpsertMemoryIssueStateInput
} from "@space/contracts";
import { hashMcpSchema } from "./mcp-policy.js";
import {
  collectExportableApiKeys,
  openConfigBundleSecrets,
  sealConfigBundle,
  writeImportedApiKeys,
  type CliAuthCapture,
  type ConfigImportHooks
} from "./configuration-secrets.js";
import { assertConfigReplaceConfirmed, configImportIncludes, mergeImportedUserSettings, prepareConfigImport, remapRoomKeyedSettings } from "./configuration-import.js";

export const ACTIVE_PANE_CAP = 16;
export const PANE_CLI_TRANSCRIPT_CHUNK_CAP = 200;
export type MaybePromise<T> = T | Promise<T>;
export type TaskItemBinding = { roomId: string | null; paneId: string | null; paneTitle: string | null };

export interface CreateMemoryChangeSetOptions {
  id?: string;
}

export interface CreateQueuedTurnInput {
  roomId: string;
  paneId: string;
  workflowId: string;
  runId: string | null;
  taskQueue: string;
  traceId: string;
  prompt: string;
  artifactIds?: string[];
  runtime?: TurnRuntime;
  providerId: string | null;
  modelId: string | null;
}

export interface QueuedTurnRecord {
  turn: Turn;
  workflow: WorkflowRun;
  event: Event;
}

export interface EnqueueRoomAgentMissionInput {
  requestId: string;
  requireNewMission?: boolean;
  initialExecutionState?: Record<string, unknown>;
  requestFingerprint?: string;
  clientRequestId: string;
  content: string;
  supervisorWorkflowId: string;
  childWorkflowId: string;
  promptMessageId: string;
  responseMessageId: string;
  runId: string;
  queueItem: RoomAgentSupervisorQueueItem;
}

export interface RoomAgentEnqueueRecord {
  created: boolean;
  signaledAt: string | null;
  request: RoomAgentRequestRecord;
  mission: RoomAgentMissionRecord;
  promptMessage: SpaceAgentMessageRecord;
  responseMessage: SpaceAgentMessageRecord;
  run: SpaceAgentRunRecord;
  queueItem: RoomAgentSupervisorQueueItem;
}

export interface RoomAgentTurnRecord {
  queueItem: RoomAgentSupervisorQueueItem;
  run: SpaceAgentRunRecord;
  roomAgentOutcome?: import("@space/contracts").RoomAgentTurnOutcome;
}

export type RoomAgentMissionUpdateGuard = {
  expectedRunId: string;
  expectedStatus: RoomAgentMissionRecord["status"];
} | {
  expectedStatus: RoomAgentMissionRecord["status"];
  expectedUpdatedAt: string;
  expectedOwnerId: string | null;
  expectedExecutionState: Record<string, unknown>;
  rejectOnConflict: true;
};

export function roomAgentMissionGuardMatches(
  current: Pick<RoomAgentMissionRecord, "status" | "updatedAt" | "executionState">,
  guard: RoomAgentMissionUpdateGuard,
  currentRunId?: string
): boolean {
  if (current.status !== guard.expectedStatus) return false;
  if ("expectedRunId" in guard) return currentRunId === guard.expectedRunId;
  return current.updatedAt === guard.expectedUpdatedAt &&
    (current.executionState.ownerId ?? null) === guard.expectedOwnerId &&
    isDeepStrictEqual(current.executionState, guard.expectedExecutionState);
}

export interface CompleteTurnInput {
  workflowId: string;
  traceId: string;
  message: string;
  metadata?: Record<string, unknown>;
}

export interface FailTurnInput extends CompleteTurnInput {
  reasonCode?: string;
}

export interface CompletedTurnRecord {
  turn: Turn;
  workflow: WorkflowRun;
  event: Event;
}

export interface CompleteSpaceAgentRunInput {
  evaluation?: import("@space/contracts").AgentRunEvaluation;
  runId: string;
  sessionId: string;
  responseMessageId: string;
  responseContent: string;
  finalResponse: string;
  codexThreadId: string | null;
  codexTurnId: string | null;
  sourceType: "CHAT" | "ROOM_AGENT";
  traceId: string;
  completedAt: string;
  roomAgentOutcome?: import("@space/contracts").RoomAgentTurnOutcome;
}

export interface CompletedSpaceAgentRunRecord {
  run: SpaceAgentRunRecord;
  session: SpaceAgentSessionRecord;
  responseMessage: SpaceAgentMessageRecord;
  event: Event;
}

export type CodexCliTurnMarkerStatus = "PENDING" | "PROCESSING" | "COMPLETED" | "IGNORED" | "FAILED";

export interface CodexCliTurnMarkerRecord {
  markerId: string;
  sessionId: string;
  roomId: string;
  paneId: string;
  clientTurnMarker: string;
  status: CodexCliTurnMarkerStatus;
  codexThreadId: string | null;
  rolloutPath: string | null;
  completionEventId: string | null;
  submittedAt: string;
  completedAt: string | null;
  nextCheckAt: string;
  checkAttemptCount: number;
  lockedAt: string | null;
  lockedBy: string | null;
  safeErrorCode: string | null;
  updatedAt: string;
}

export interface CreateCodexCliTurnMarkerInput {
  sessionId: string;
  roomId: string;
  paneId: string;
  clientTurnMarker: string;
  submittedAt: string;
}

export interface CompleteCodexCliTurnMarkerInput {
  markerId: string;
  workerId: string;
  codexThreadId: string;
  codexTurnId: string | null;
  rolloutPath: string;
  finalResponse: string;
  completedAt: string;
  traceId: string;
}

export type FailedTurnRecord = CompletedTurnRecord;

export type RecordCodexAppServerHandshakeInput = Omit<CodexAppServerHandshakeCheck, "checkId" | "checkedAt"> & {
  checkedAt?: string;
};

export type RecordCodexAppServerTurnSmokeInput = Omit<CodexAppServerTurnSmokeCheck, "checkId" | "checkedAt"> & {
  checkedAt?: string;
};

export type RecordMcpDiscoverySmokeInput = Omit<McpDiscoverySmokeCheck, "checkId" | "checkedAt"> & {
  checkedAt?: string;
};

export type RecordMemoryEmbeddingSmokeInput = Omit<MemoryEmbeddingSmokeCheck, "checkId" | "checkedAt"> & {
  checkedAt?: string;
};

export interface RecordMcpDiscoveryCatalogInput {
  servers: McpServer[];
  tools: McpTool[];
  discoveredAt?: string;
}

export interface McpDiscoveryCatalogRecord {
  gatewayStatus: McpGatewayStatus;
  servers: McpServer[];
  tools: McpTool[];
}

export interface MemoryEntryRecord {
  entry: MemoryEntry;
  event: Event;
}

export interface CreateMemoryEntryOptions {
  embedding?: number[];
  /** The model that made `embedding`; a row of another model is re-embedded by the backfill. */
  embeddingModel?: string;
}

export interface ListMemoryEntriesOptions {
  semanticReady?: boolean;
  queryEmbedding?: number[];
  /** Semantic search compares only vectors of this model. */
  embeddingModel?: string;
  limit?: number;
}

/** A memory_records row whose vector is missing or was made by another model. */
export interface MemoryRecordToEmbed { id: string; title: string; body: string }

export interface MemoryEmbeddingCounts {
  total: number;
  withoutEmbedding: number;
  byModel: Array<{ model: string; count: number }>;
}

export interface SkillProposalRecord {
  skill: Skill;
  event: Event;
}

export interface ImportCandidateRecord {
  candidate: ImportCandidate;
  event: Event;
}

export interface ImportCandidateDecisionRecord {
  candidate: ImportCandidate;
  events: Event[];
  memoryEntry: MemoryEntry | null;
  skill: Skill | null;
}

export interface ReviewDecisionRecord {
  decision: ReviewDecision;
  event: Event;
}

export interface ReviewCheckRecord {
  check: ReviewCheck;
  event: Event;
}

export interface ReviewDiffSummaryRecord {
  diff: ReviewDiffSummary;
  event: Event;
}

export interface SwarmTaskRecord {
  task: SwarmTask;
  event: Event;
}

export interface SwarmLockRecord {
  lock: SwarmLock;
  event: Event;
}

export interface SwarmMessageRecord {
  message: SwarmMessage;
  event: Event;
}

export interface SwarmReconcileRecord {
  reconcile: SwarmReconcile;
  event: Event;
}

export interface ArtifactRecord {
  artifact: Artifact;
  event: Event;
}

type StoreEventInput = Omit<Event, "id" | "createdAt" | "workflowId"> & { workflowId?: string | null };

export interface ClipboardItemListResult {
  items: ClipboardItem[];
  total: number;
}

export interface TaskItemListResult {
  items: TaskItem[];
  total: number;
}

/** One handled occurrence of a scheduled task (plan clipboard:GA__W4qBxSPR): advanced and logged together. RUNNING: typed into its pane. */
/** The Postgres store's scheduled_since: set when the next run goes from none to some on an existing task (undefined `previous`: a new one). */
function scheduledSince(nextRunAt: string | null, previous: TaskSchedule | null | undefined, now: string): string | undefined {
  return nextRunAt === null || previous === undefined ? undefined : previous?.nextRunAt ? previous.scheduledSince : now;
}

/** paneId/roomId: the pane a RUNNING run was typed into, when not the task's own (a rerouted run). */
/** typed: false for a workflow run (its steps are typed, plan clipboard:coWUp-NOwDb6 step 6); else a RUNNING run was typed. */
export interface TaskScheduleClaim { nextRunAt: string | null; outcome: string; status: Extract<TaskRunStatus, "RUNNING" | "SKIPPED" | "FAILED" | "REMINDER">; at: string; paneId?: string; roomId?: string; typed?: boolean;
  /** FAILED because its provider had no room (INFRA_QUOTA, retried), not because of its pane or route. */
  quota?: boolean;
  /** A sent run's log: the exact prompt (secrets redacted) and the CLI and model of the pane it went to. */
  input?: string | null; runtimeId?: string | null; modelId?: string | null }
/** A pane report as the task run log reads it (pane_reports); its summary and body are a workflow step's output. */
export interface TaskRunReport { paneId: string; at: string; status: string; summary: string; body?: string | null; source?: string; quota?: boolean | undefined }
/** Plan clipboard:coWUp-NOwDb6 step 6: a workflow run still RUNNING (stepId: it runs that step only, with `input`) and its steps' runs. */
export interface ActiveTaskWorkflowRun { id: string; ownerUserId: string; taskId: string; taskTitle: string; at: string; stepId: string | null; input: string | null; steps: TaskStepRun[] }
export interface NewTaskStepRun { stepId: string; at: string; status: TaskRunStatus; detail: string; typed?: boolean; paneId?: string | null; roomId?: string | null; input?: string | null; output?: string | null }
export interface TaskRunUpdate { status?: TaskRunStatus; typed?: boolean; at?: string; detail?: string; output?: string; decisionId?: string; paneId?: string; roomId?: string }
/** An approval task's run whose prepared action waits for the operator (plan clipboard:ProxdWUf5jYV step 3); decisionId null: not asked yet. */
export interface AwaitingApprovalTaskRun { id: string; ownerUserId: string; taskId: string; taskTitle: string; roomId: string | null; paneId: string | null; report: string | null; decisionId: string | null }
export interface AwaitingTaskRunUpdate { decisionId?: string; status?: "RUNNING" | "SKIPPED"; detail?: string }
/** A webhook call: UNAUTHORIZED (no open WEBHOOK task with this token), PENDING (its last call is not run yet), FIRED. */
export type TaskWebhookFire = "UNAUTHORIZED" | "PENDING" | "FIRED" | "DUPLICATE";
/** What a webhook call to an OPEN WEBHOOK task is checked against: its token's sha256 (BEARER) or its sealed secret (HMAC modes). */
export interface TaskWebhookAuth { ownerUserId: string; signing: TaskItem["webhookSigning"]; tokenHash: string | null; secretSealed: string | null }

export interface UserLinkListResult {
  items: UserLink[];
  total: number;
}

export type StoreSortOrder = "asc" | "desc";

export interface StorePageResult<T> {
  items: T[];
  total: number;
}

export interface ListStorePageInput {
  roomId?: string;
  page: number;
  pageSize: number;
  sortOrder: StoreSortOrder;
}

export interface ListPaneCliTaskHistoryInput {
  page: number;
  pageSize: number;
  query?: string;
  runtimeIds?: string[];
}

export interface PaneCliTaskHistoryRecord {
  taskId: string;
  revision: CliTaskRevisionRecord;
  session: PaneCliSession;
  paneTitle: string;
  paneMode: Pane["mode"];
  paneClosed: boolean;
  /** Engineer Copilot opened this pane as one of its workers. */
  engineerWorker: boolean;
  /** A Nous turn opened this pane (its `nous:` request id in the room's pane commands). */
  openedByNous: boolean;
  firstUserMessage: string;
  preview: string;
  recencyAt: string;
}

export interface CliTaskRecord {
  taskId: string;
  currentRevisionId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CliTaskRevisionRecord {
  revisionId: string;
  taskId: string;
  runtimeId: string;
  providerId: string;
  agentId: string;
  nativeTaskRef: string | null;
  sourceRevisionId: string | null;
  latestSpaceSessionId: string | null;
  displayTitle: string;
  firstUserMessage: string;
  preview: string;
  cwd: string | null;
  modelId: string | null;
  reasoningEffort: PaneCliSession["reasoningEffort"];
  createdAt: string;
  updatedAt: string;
}

export type CreateCliTaskRevisionInput = Omit<CliTaskRevisionRecord, "createdAt" | "updatedAt" | "latestSpaceSessionId"> & {
  latestSpaceSessionId?: string | null;
};

export interface UpdateCliTaskRevisionInput {
  nativeTaskRef?: string | null;
  latestSpaceSessionId?: string | null;
  displayTitle?: string;
  firstUserMessage?: string;
  preview?: string;
  cwd?: string | null;
  modelId?: string | null;
  reasoningEffort?: PaneCliSession["reasoningEffort"];
}

export interface EventChange {
  sequence: string;
  event: Event;
}

export interface ListEventChangesInput {
  afterSequence: string | null;
  sortOrder: StoreSortOrder;
  limit: number;
}

export type CreateUserLinkInput = CreateUserLinkRequest & { ownerUserId: string };
// API callers resolve an omitted name before creating the persisted room.
export type CreateRoomStoreInput = CreateRoomInput & { name: string; kind?: Room["kind"] };

export interface PublicWaitlistSignupInput {
  email: string;
  source: PublicWaitlistSource;
}

export interface SourceControlConnectionRecord extends SourceControlConnection {
  secretRef: string | null;
}

export interface UpsertSourceControlConnectionInput {
  provider: SourceControlProvider;
  accountLogin: string | null;
  connectionStatus: SourceControlConnection["status"];
  secretRef: string | null;
  lastVerifiedAt: string | null;
  lastVerificationCode: SourceControlVerificationCode;
}

export type CreateReleasePreviewStoreInput = Omit<ReleasePreview, "id" | "createdAt">;
export interface ReleasePreviewRecord extends ReleasePreview {
  actorUserId: string | null;
}

export type PublicWaitlistSignupOutcome = "CREATED" | "DUPLICATE";

export interface OwnerSetupStatus {
  setupRequired: boolean;
  expiresAt: string | null;
}

export const currentSetupOnboardingVersion = 2;

export interface InitializeOwnerSetupInput {
  tokenHash: string;
  expiresAt: string;
}

export interface ClaimOwnerSetupInput {
  tokenHash: string;
  email: string;
  passwordHash: string;
  now: string;
}

export interface OwnerCredentials {
  user: AuthUser;
  passwordHash: string;
  /** Set when the password came from Settings replacing a .env operator hash: SHA-256 of that SPACE_OPERATOR_PASSWORD_HASH. */
  envPasswordSha256?: string | null;
}

/** An extra phone slot of the owner (Nous Cloud second phone): its id goes into the session, its secret is stored as sha256 hex. */
export interface OwnerDeviceCredential {
  slot: number;
  id: string;
  secretSha256: string;
}

/** A personal API token (Settings > Account > API tokens); only the SHA-256 of the token is stored. */
export interface UserApiToken {
  id: string;
  name: string;
  scopes: string[];
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
}

/** A new invite; only the SHA-256 of its one-time token is kept. */
export interface CreateUserInviteRecord {
  tokenSha256: string;
  email: string;
  role: UserInviteRole;
  createdBy: string;
  createdAt: string;
  expiresAt: string;
}

export interface OwnerSetupClaimResult {
  user: AuthUser;
  onboarding: SetupOnboarding;
}

export type PersistedSetupConnectionState = Exclude<SetupConnectionState, "CHECKING">;

export interface SetupConnectionVerification {
  connectionId: string;
  state: PersistedSetupConnectionState;
  reasonCode: string | null;
  fingerprintHash: string | null;
  verifiedAt: string | null;
  updatedAt: string;
}

export type UpsertSetupConnectionVerificationInput = SetupConnectionVerification;

export const createSetupConnectionCheckRunInputSchema = z.object({
  scope: setupConnectionCheckRunSchema.shape.scope,
  connectionIds: setupConnectionCheckRunSchema.shape.connectionIds,
  actorUserId: idSchema
}).strict().superRefine((input, context) => {
  if (new Set(input.connectionIds).size !== input.connectionIds.length) {
    context.addIssue({
      code: "custom",
      path: ["connectionIds"],
      message: "Setup connection ids must be unique."
    });
  }
  if (input.scope === "SINGLE" && input.connectionIds.length !== 1) {
    context.addIssue({
      code: "custom",
      path: ["connectionIds"],
      message: "A single-connection check run must contain exactly one connection."
    });
  }
});
export type CreateSetupConnectionCheckRunInput = z.infer<typeof createSetupConnectionCheckRunInputSchema>;

export const updateSetupConnectionCheckRunInputSchema = z.object({
  status: setupConnectionCheckRunSchema.shape.status.optional(),
  completedCount: setupConnectionCheckRunSchema.shape.completedCount.optional(),
  finishedAt: isoDateTimeSchema.nullable().optional()
}).strict();
export type UpdateSetupConnectionCheckRunInput = z.infer<typeof updateSetupConnectionCheckRunInputSchema>;

export const createSetupConnectionCheckEventInputSchema = setupConnectionCheckEventSchema.omit({
  id: true,
  sequence: true,
  createdAt: true
});
export type CreateSetupConnectionCheckEventInput = z.infer<typeof createSetupConnectionCheckEventInputSchema>;

export function updateSetupConnectionCheckRunRecord(
  existing: SetupConnectionCheckRun,
  input: UpdateSetupConnectionCheckRunInput,
  updatedAt = nowIso()
): SetupConnectionCheckRun {
  const parsed = updateSetupConnectionCheckRunInputSchema.parse(input);
  const next = setupConnectionCheckRunSchema.parse({
    ...existing,
    ...parsed,
    updatedAt
  });
  if (next.completedCount < existing.completedCount || next.completedCount > next.totalCount) {
    throw new Error("Setup connection check progress is invalid.");
  }
  if (existing.status === "COMPLETED" && next.status !== "COMPLETED") {
    throw new Error("A completed setup connection check run cannot be reopened.");
  }
  if (next.status === "COMPLETED" && (next.completedCount !== next.totalCount || next.finishedAt === null)) {
    throw new Error("A completed setup connection check run requires complete progress and a finish time.");
  }
  if (next.status === "RUNNING" && next.finishedAt !== null) {
    throw new Error("A running setup connection check run cannot have a finish time.");
  }
  return next;
}

export interface SpaceStore {
  readonly planExecutions: PlanExecutionRepository;
  /** Cheap round trip to durable storage for readiness probes. In-memory stores omit it. */
  checkReadiness?(): Promise<void>;
  publishManagedPlanExecutionEvent(event: PlanExecutionEvent): Promise<Event>;
  projectManagedPlanExecution(ownerUserId: string, executionId: string, revision: number): Promise<ClipboardItem>;
  upsertUser(user: AuthUser): MaybePromise<AuthUser>;
  getUserSettings(userId: string): MaybePromise<UserSettings>;
  updateUserSettings(userId: string, input: UpdateUserSettingsInput): MaybePromise<UserSettings>;
  getControlActor(userId: string, verifiedEmail?: string): MaybePromise<AuthUser | null>;
  initializeOwnerSetup(input: InitializeOwnerSetupInput): MaybePromise<OwnerSetupStatus>;
  getOwnerSetupStatus(): MaybePromise<OwnerSetupStatus>;
  claimOwnerSetup(input: ClaimOwnerSetupInput): MaybePromise<OwnerSetupClaimResult>;
  getOwnerOnboarding(): MaybePromise<SetupOnboarding>;
  ensureOwnerStarterRoom(traceId?: string): MaybePromise<{ room: Room; onboarding: SetupOnboarding }>;
  completeOwnerOnboarding(completedAt: string): MaybePromise<SetupOnboarding>;
  getSetupExecutionState(ownerId: string): MaybePromise<SetupExecutionState | null>;
  compareAndSwapSetupExecutionState(
    ownerId: string, expectedRevision: number | null, next: SetupExecutionState
  ): MaybePromise<boolean>;
  completeSetupExecution(input: CompleteSetupExecutionInput): MaybePromise<SetupOnboarding>;
  listSetupConnectionVerifications(): MaybePromise<SetupConnectionVerification[]>;
  getSetupConnectionVerification(connectionId: string): MaybePromise<SetupConnectionVerification | null>;
  upsertSetupConnectionVerification(
    input: UpsertSetupConnectionVerificationInput
  ): MaybePromise<SetupConnectionVerification>;
  createSetupConnectionCheckRun(
    input: CreateSetupConnectionCheckRunInput
  ): MaybePromise<SetupConnectionCheckRun>;
  getSetupConnectionCheckRun(runId: string): MaybePromise<SetupConnectionCheckRun | null>;
  listSetupConnectionCheckRuns(): MaybePromise<SetupConnectionCheckRun[]>;
  updateSetupConnectionCheckRun(
    runId: string,
    input: UpdateSetupConnectionCheckRunInput
  ): MaybePromise<SetupConnectionCheckRun>;
  appendSetupConnectionCheckEvent(
    input: CreateSetupConnectionCheckEventInput
  ): MaybePromise<SetupConnectionCheckEvent>;
  listSetupConnectionCheckEvents(
    runId: string,
    afterSequence?: number,
    limit?: number
  ): MaybePromise<SetupConnectionCheckEvent[]>;
  getOwnerCredentials(): MaybePromise<OwnerCredentials | null>;
  listOwnerDeviceCredentials?(): MaybePromise<OwnerDeviceCredential[]>;
  createUserApiToken?(input: Omit<UserApiToken, "createdAt" | "lastUsedAt"> & { userId: string; tokenSha256: string }): MaybePromise<UserApiToken>;
  listUserApiTokens?(userId: string): MaybePromise<UserApiToken[]>;
  deleteUserApiToken?(userId: string, id: string): MaybePromise<boolean>;
  /** The unexpired token with this hash and its owner; marks it used (at most once a minute). */
  useUserApiToken?(tokenSha256: string): MaybePromise<{ token: UserApiToken; user: AuthUser } | null>;
  updateOwnerPassword(passwordHash: string): MaybePromise<AuthUser>;
  /** Makes userId the owner (if no one else is) with this password; false when another owner or a pending setup holds the row. */
  adoptOwnerPassword(userId: string, passwordHash: string, envPasswordSha256: string): MaybePromise<boolean>;
  upsertPublicWaitlistSignup(input: PublicWaitlistSignupInput): MaybePromise<PublicWaitlistSignupOutcome>;
  upsertClipboardItem(input: UpsertClipboardItemInput): MaybePromise<ClipboardItem>;
  getClipboardItem(ownerUserId: string, clipboardItemId: string): MaybePromise<ClipboardItem | null>;
  /** How far these plans are, in one read without their text and steps; an unknown id is left out. */
  listPlanProgress(ownerUserId: string, planIds: string[]): MaybePromise<Array<Pick<ClipboardItem, "id" | "progressPercentage" | "isCompleted" | "executionStatus">>>;
  listClipboardItems(ownerUserId: string, query?: ListClipboardItemsQuery): MaybePromise<ClipboardItemListResult>;
  appendSharedChatMessage(input: SendSharedChatMessageInput & { id: string }): MaybePromise<SharedChatMessage>;
  listSharedChatMessages(
    query?: ListSharedChatMessagesQuery
  ): MaybePromise<{ items: SharedChatMessage[]; nextCursor: string | null }>;
  appendAuditChainEntry(input: {
    action: string;
    actor: string;
    targetType?: string;
    targetId?: string | null;
    metadata?: Record<string, unknown>;
  }): MaybePromise<AuditChainEntry>;
  listAuditChainEntries(
    query?: ListAuditChainQuery
  ): MaybePromise<{ items: AuditChainEntry[]; nextCursor: string | null }>;
  verifyAuditChain(): MaybePromise<AuditVerifyResponse>;
  clearSharedChatMessages(): MaybePromise<{ deletedCount: number }>;
  setClipboardItemCompleted(
    ownerUserId: string,
    clipboardItemId: string,
    completed: boolean
  ): MaybePromise<ClipboardItem>;
  updateClipboardItemProgress(
    ownerUserId: string,
    clipboardItemId: string,
    input: UpdatePlanProgressRequest
  ): MaybePromise<ClipboardItem>;
  updateClipboardNoteText(ownerUserId: string, clipboardItemId: string, text: string): MaybePromise<ClipboardItem>;
  deleteClipboardItem(ownerUserId: string, clipboardItemId: string): MaybePromise<ClipboardItem>;
  clearClipboardItems(ownerUserId: string): MaybePromise<number>;
  upsertTaskItem(input: UpsertTaskItemInput): MaybePromise<TaskItem>;
  getTaskItem(ownerUserId: string, taskItemId: string): MaybePromise<TaskItem | null>;
  listTaskItems(ownerUserId: string, query?: ListTaskItemsQuery): MaybePromise<TaskItemListResult>;
  updateTaskItem(ownerUserId: string, taskItemId: string, input: UpdateTaskItemInput): MaybePromise<TaskItem>;
  /** Moves the task itself to a room and pane (by id, never by its objective: a stale hash made a rebind insert an unscheduled copy, Grants 13/11). */
  bindTaskItem(ownerUserId: string, taskItemId: string, binding: TaskItemBinding): MaybePromise<TaskItem>;
  deleteTaskItem(ownerUserId: string, taskItemId: string): MaybePromise<TaskItem>;
  clearTaskItems(ownerUserId: string): MaybePromise<number>;
  /** Every scheduled task due by `nowIso`, oldest first (`limit`: at most that many). */
  dueTaskSchedules(nowIso: string, limit?: number): MaybePromise<Array<TaskItem & { ownerUserId: string }>>;
  claimTaskSchedule(taskItemId: string, expectedNextRunAt: string, update: TaskScheduleClaim): MaybePromise<boolean>;
  /** Makes tasks whose newest run failed INFRA_QUOTA due again as that run's retry (Postgres only; the memory store keeps no retries). */
  retryQuotaTaskRuns?(nowIso: string): MaybePromise<number>;
  /** The owner's task runs since `since` (their history period), newest first, paged by id. */
  listTaskRuns(ownerUserId: string, query: ListTaskRunsQuery & { since?: string }): MaybePromise<TaskRunListResponse>;
  /** A pane report decides (or refreshes) the newest run typed into that pane before it; false when no open run took it. */
  noteTaskRunReport(ownerUserId: string, report: TaskRunReport): MaybePromise<boolean>;
  /** Typed runs undecided for TASK_RUN_NO_REPORT_MS end SUCCEEDED when their pane's last word was its turn end or a progress report, else NO_REPORT. */
  settleTaskRuns(nowIso: string): MaybePromise<number>;
  /** Task runs and webhook delivery ids are a class-B log: each owner's rows older than their history period (history.periodDays) go. */
  pruneTaskRuns(nowIso: string): MaybePromise<number>;
  /** Sets or clears (null) a task's workflow. */
  setTaskWorkflow(ownerUserId: string, taskItemId: string, workflow: TaskWorkflow | null): MaybePromise<TaskItem>;
  /** A workflow run started now ("Run now", or "Run step" with stepId and its input); its id. */
  startTaskWorkflowRun(ownerUserId: string, taskItemId: string, run: { at: string; detail: string; stepId?: string; input?: string | null }): MaybePromise<string>;
  /** Every workflow run still RUNNING, oldest first, with its steps' runs. */
  activeTaskWorkflowRuns(): MaybePromise<ActiveTaskWorkflowRun[]>;
  /** A step's run under a workflow run; its id. */
  insertTaskStepRun(parentRunId: string, step: NewTaskStepRun): MaybePromise<string>;
  /** Compare-and-set on the run's status, so a step or workflow run is moved once. */
  updateTaskRun(runId: string, expectedStatus: TaskRunStatus, update: TaskRunUpdate): MaybePromise<boolean>;
  /** The newest output of each of these steps of the task (any run), in the order given; a step with none is left out. */
  lastTaskStepOutputs(ownerUserId: string, taskItemId: string, stepIds: string[]): MaybePromise<string[]>;
  /** Every run in AWAITING_APPROVAL (a workflow's approval steps excluded: the workflow runner asks those), oldest first. */
  awaitingApprovalTaskRuns(): MaybePromise<AwaitingApprovalTaskRun[]>;
  /** Compare-and-set on a run still AWAITING_APPROVAL with this decision (null: none yet), so each run is asked and decided once. */
  updateAwaitingTaskRun(runId: string, expectedDecisionId: string | null, update: AwaitingTaskRunUpdate): MaybePromise<boolean>;
  /** Keeps only the sha256 of the task's new webhook token, and makes the task a BEARER WEBHOOK one (any sealed secret goes). */
  setTaskWebhookTokenHash(ownerUserId: string, taskItemId: string, tokenHash: string): MaybePromise<TaskItem>;
  /** Makes the task a WEBHOOK one signed with this sealed secret (any token goes). */
  setTaskWebhookSecret(ownerUserId: string, taskItemId: string, signing: Exclude<TaskItem["webhookSigning"], "BEARER">, secretSealed: string): MaybePromise<TaskItem>;
  /** null unless the task is an OPEN WEBHOOK one. */
  taskWebhookAuth(taskItemId: string): MaybePromise<TaskWebhookAuth | null>;
  /** A checked webhook call makes its task due now with the call's body as its payload; a delivery id the task already took is DUPLICATE. */
  fireTaskWebhook(taskItemId: string, payload: string, nowIso: string, deliveryId: string | null): MaybePromise<TaskWebhookFire>;
  listUserLinks(ownerUserId: string, query?: ListUserLinksQuery): MaybePromise<UserLinkListResult>;
  createUserLink(input: CreateUserLinkInput): MaybePromise<UserLink>;
  updateUserLink(ownerUserId: string, linkId: string, input: UpdateUserLinkRequest): MaybePromise<UserLink>;
  deleteUserLink(ownerUserId: string, linkId: string): MaybePromise<UserLink>;
  listRooms(ownerUserId?: string | null): MaybePromise<Room[]>;
  listUsersWithRoomCounts?(): MaybePromise<AdminUserItem[]>;
  updateUserRole?(userId: string, role: "ADMIN" | "USER"): MaybePromise<AuthUser>;
  ensureUserStarterRoom?(userId: string, email: string, traceId?: string): MaybePromise<Room | null>;
  // Multi-user accounts (SPACE_MULTI_USER_ENABLED): invites, per-user password sign-in and disabled users.
  createUserInvite?(input: CreateUserInviteRecord): MaybePromise<UserInvite>;
  listUserInvites?(): MaybePromise<UserInvite[]>;
  revokeUserInvite?(inviteId: string, revokedAt: string): MaybePromise<boolean>;
  /** Creates the invited user with this password once; null for an unknown, used, revoked or expired token. */
  acceptUserInvite?(input: { tokenSha256: string; passwordHash: string; now: string }): MaybePromise<AuthUser | null>;
  /** Headless Google sign-up (K2 §4): an open invite for the Google email gives a PERSONAL tenant, a USER in it and the Google link, in
   *  one transaction; null when no open invite matches or the email is taken. */
  signUpWithGoogleInvite?(input: { identity: VerifiedGoogleIdentity; termsVersion: string; region: string; now: string }): MaybePromise<AuthUser | null>;
  /** A user who may sign in with a password (not disabled). */
  getPasswordUser?(email: string): MaybePromise<OwnerCredentials | null>;
  /** A new password hash for a user who already signs in with one (Settings → Login password); false when there is none to replace.
   * first: the user may have none yet (a Google-only account after a fresh step-up). */
  updateUserPassword?(userId: string, passwordHash: string, options?: { first?: boolean }): MaybePromise<boolean>;
  /** The claimed owner (not disabled), with or without a password. */
  getOwnerUser?(): MaybePromise<AuthUser | null>;
  setUserDisabled?(userId: string, disabled: boolean, at: string): MaybePromise<boolean>;
  isUserDisabled?(userId: string): MaybePromise<boolean>;
  /** K1: the user's users.tenant_id, null without a row (Postgres only; read with SPACE_TENANCY_ENABLED=1). */
  getUserTenantId?(userId: string): MaybePromise<string | null>;
  // Room sharing (SPACE_MULTI_USER_ENABLED). A pane's owner is the user who opened it in a room they do not own;
  // null means the room's owner.
  setRoomShare?(share: RoomShare): MaybePromise<RoomShare>;
  deleteRoomShare?(roomId: string, userId: string): MaybePromise<boolean>;
  getRoomShare?(roomId: string, userId: string): MaybePromise<RoomShare | null>;
  listRoomShares?(roomId: string): MaybePromise<RoomShare[]>;
  listSharedRooms?(userId: string): MaybePromise<Room[]>;
  setPaneOwner?(paneId: string, userId: string): MaybePromise<void>;
  getPaneOwner?(paneId: string): MaybePromise<string | null>;
  listGoogleAccounts(userId: string): MaybePromise<GoogleAccount[]>;
  linkGoogleAccount(userId: string, identity: VerifiedGoogleIdentity): MaybePromise<GoogleAccount>;
  setPrimaryGoogleAccount(userId: string, accountId: string): MaybePromise<GoogleAccount>;
  removeGoogleAccount(userId: string, accountId: string, hasAlternativeLogin: boolean): MaybePromise<void>;
  updateUserGoogleInfo?(userId: string, googleId: string, avatarUrl?: string, email?: string): MaybePromise<void>;
  unlinkGoogleAccount?(userId: string): MaybePromise<void>;
  getUserByGoogleId?(googleId: string): MaybePromise<AuthUser | null>;
  listRunningCliSessionCountsByRoom(runtimeIds?: string[]): MaybePromise<RoomCliActivity[]>;
  listCliRuntimeSettings(): MaybePromise<CliRuntimeSetting[]>;
  getCliRuntimeSetting(runtimeId: CliToggleRuntimeId): MaybePromise<CliRuntimeSetting>;
  updateCliRuntimeSetting(
    runtimeId: CliToggleRuntimeId,
    input: UpdateCliRuntimeSettingInput,
    updatedBy: string
  ): MaybePromise<CliRuntimeSetting>;
  updateCliRuntimeVpnSetting(
    runtimeId: CliToggleRuntimeId,
    input: UpdateCliRuntimeVpnInput,
    updatedBy: string
  ): MaybePromise<CliRuntimeSetting>;
  getToolRoutingState(): MaybePromise<ToolRoutingStateV1>;
  updateToolRoutingState(state: ToolRoutingStateV1, expectedRevision: number, actorId: string): MaybePromise<ToolRoutingStateV1>;
  listAgentToolAssignments(): MaybePromise<AgentToolAssignment[]>;
  getAgentToolAssignment(toolId: string): MaybePromise<AgentToolAssignment | null>;
  updateAgentToolAssignment(
    toolId: string,
    input: UpdateAgentToolAssignmentInput,
    updatedBy: string
  ): MaybePromise<AgentToolAssignment>;
  deleteAgentToolAssignment(toolId: string): MaybePromise<AgentToolAssignment | null>;
  createAdminOperationRun(input: CreateAdminOperationRunInput): MaybePromise<AdminOperationRun>;
  getAdminOperationRun(runId: string): MaybePromise<AdminOperationRun | null>;
  listAdminOperationRuns(): MaybePromise<AdminOperationRun[]>;
  updateAdminOperationRun(runId: string, input: UpdateAdminOperationRunInput): MaybePromise<AdminOperationRun>;
  appendCliMaintenanceEvent(input: CreateCliMaintenanceEventInput): MaybePromise<CliMaintenanceEvent>;
  listCliMaintenanceEvents(
    runId: string,
    afterSequence?: number,
    limit?: number
  ): MaybePromise<CliMaintenanceEvent[]>;
  createCliMaintenanceAuthHandoff(
    input: CreateCliMaintenanceAuthHandoffInput
  ): MaybePromise<CliMaintenanceAuthHandoff>;
  updateCliMaintenanceAuthHandoff(
    handoffId: string,
    input: UpdateCliMaintenanceAuthHandoffInput
  ): MaybePromise<CliMaintenanceAuthHandoff>;
  listCliMaintenanceAuthHandoffs(runId: string): MaybePromise<CliMaintenanceAuthHandoff[]>;
  listSourceControlConnections(): MaybePromise<SourceControlConnectionRecord[]>;
  getSourceControlConnection(provider: SourceControlProvider): MaybePromise<SourceControlConnectionRecord>;
  upsertSourceControlConnection(input: UpsertSourceControlConnectionInput): MaybePromise<SourceControlConnectionRecord>;
  createReleasePreview(input: CreateReleasePreviewStoreInput, actorUserId: string | null): MaybePromise<ReleasePreviewRecord>;
  getReleasePreview(previewId: string): MaybePromise<ReleasePreviewRecord | null>;
  getRoom(roomId: string): MaybePromise<Room>;
  createRoom(input: CreateRoomStoreInput, traceId?: string, ownerUserId?: string | null): MaybePromise<Room>;
  updateRoom(roomId: string, input: UpdateRoomInput, traceId?: string): MaybePromise<Room>;
  updateRoomPaneLayout(
    roomId: string,
    input: UpdatePaneLayoutInput,
    traceId?: string
  ): MaybePromise<RoomPaneLayoutResult>;
  reorderRooms(roomIds: string[], traceId?: string): MaybePromise<Room[]>;
  reorderPanes(roomId: string, paneIds: string[], traceId?: string): MaybePromise<Pane[]>;
  deleteRoom(roomId: string): MaybePromise<Room>;
  getPane(paneId: string): MaybePromise<Pane>;
  compareAndSetT3CodeMetadata(paneId: string, expectedRevision: number, metadata: T3CodePaneMetadata): MaybePromise<Pane | null>;
  updateJobApplyMetadata(paneId: string, metadata: JobApplyPaneMetadata): MaybePromise<Pane>;
  updateMailCopilotMetadata(paneId: string, metadata: MailCopilotPaneMetadata): MaybePromise<Pane>;
  updateMarketingCopilotMetadata(paneId: string, metadata: MarketingCopilotPaneMetadata): MaybePromise<Pane>;
  updateFreelanceCopilotMetadata(paneId: string, metadata: FreelanceCopilotPaneMetadata): MaybePromise<Pane>;
  updateDesignMetadata(paneId: string, metadata: DesignPaneMetadata): MaybePromise<Pane>;
  updateAppStudioMetadata(paneId: string, metadata: AppStudioPaneMetadata): MaybePromise<Pane>;
  updateVideoMetadata(paneId: string, metadata: VideoPaneMetadata): MaybePromise<Pane>;
  updateSecurityCopilotMetadata(paneId: string, metadata: SecurityCopilotPaneMetadata): MaybePromise<Pane>;
  updateMonitoringCopilotMetadata(paneId: string, metadata: MonitoringCopilotPaneMetadata): MaybePromise<Pane>;
  updateEngineerCopilotMetadata(paneId: string, metadata: EngineerCopilotPaneMetadata): MaybePromise<Pane>;
  /** withTabs: also the Engineer Copilot's CLI tabs (isEngineerTab), which every ordinary list leaves out. */
  listPanes(roomId: string, includeClosed?: boolean, withTabs?: boolean): MaybePromise<Pane[]>;
  createPane(input: CreatePaneInput & EngineerTabMark, traceId?: string): MaybePromise<Pane>;
  createPanes(inputs: CreatePaneInput[], traceId?: string, claim?: PaneBatchClaim): MaybePromise<Pane[]>;
  getPaneBatchResult(roomId: string, claim: PaneBatchClaim): MaybePromise<Pane[] | null>;
  updatePane(paneId: string, input: UpdatePaneInput, traceId?: string): MaybePromise<Pane>;
  applyTaskTitle(state: TaskTitleState): MaybePromise<Pane | null>;
  movePane(paneId: string, input: MovePaneInput, traceId?: string): MaybePromise<MovePaneResult>;
  getOrCreateRoomAgentPane(roomId: string, traceId?: string): MaybePromise<Pane>;
  getRoomAgentTranscriptClearedAt(roomId: string): MaybePromise<string | null>;
  clearRoomAgentTranscript(roomId: string, clearedAt: string, traceId?: string): MaybePromise<string>;
  getRoomAgentRequest(roomId: string, clientRequestId: string): MaybePromise<RoomAgentRequestRecord | null>;
  /** Marks Room Agent chat answers left RUNNING by a stopped API process as INTERRUPTED, adding the note. */
  interruptRoomAgentChatTurns(note: string): MaybePromise<number>;
  createRoomAgentRequest(input: CreateRoomAgentRequestInput, traceId?: string): MaybePromise<RoomAgentRequestRecord>;
  enqueueRoomAgentMission(input: EnqueueRoomAgentMissionInput, traceId?: string): MaybePromise<RoomAgentEnqueueRecord>;
  getRoomAgentTurn(missionId: string, runId?: string): MaybePromise<RoomAgentTurnRecord | null>;
  listUnsignaledRoomAgentEnqueues(limit?: number): MaybePromise<RoomAgentEnqueueRecord[]>;
  markRoomAgentMissionSignaled(roomId: string, clientRequestId: string): MaybePromise<void>;
  createRoomAgentMission(input: CreateRoomAgentMissionInput, traceId?: string): MaybePromise<RoomAgentMissionRecord>;
  updateRoomAgentMission(
    missionId: string,
    input: UpdateRoomAgentMissionInput,
    traceId?: string,
    guard?: RoomAgentMissionUpdateGuard
  ): MaybePromise<RoomAgentMissionRecord>;
  getRoomAgentMission(roomId: string, missionId: string): MaybePromise<RoomAgentMissionRecord | null>;
  listRoomAgentMissions(roomId: string, limit?: number): MaybePromise<RoomAgentMissionRecord[]>;
  createRoomAgentAction(input: CreateRoomAgentActionInput, traceId?: string): MaybePromise<RoomAgentActionRecord>;
  updateRoomAgentAction(
    actionId: string,
    input: UpdateRoomAgentActionInput,
    traceId?: string
  ): MaybePromise<RoomAgentActionRecord>;
  getRoomAgentAction(missionId: string, actionId: string): MaybePromise<RoomAgentActionRecord | null>;
  listRoomAgentActions(missionId: string): MaybePromise<RoomAgentActionRecord[]>;
  upsertRoomAgentTaskRun(input: UpsertRoomAgentTaskRunInput, traceId?: string): MaybePromise<RoomAgentTaskRunRecord>;
  getRoomAgentTaskRun(missionId: string, stepId: string): MaybePromise<RoomAgentTaskRunRecord | null>;
  listRoomAgentTaskRuns(missionId: string): MaybePromise<RoomAgentTaskRunRecord[]>;
  getAgentPaneBinding(paneId: string): MaybePromise<AgentPaneBinding | null>;
  listAgentPaneHistory(roomId?: string): MaybePromise<AgentPaneHistoryItem[]>;
  upsertAgentPaneStoredSession(input: UpsertAgentPaneStoredSessionInput, traceId?: string): MaybePromise<AgentPaneStoredSession>;
  upsertAgentPaneBinding(input: UpsertAgentPaneBindingInput, traceId?: string): MaybePromise<AgentPaneBinding>;
  updateAgentPaneBinding(paneId: string, input: UpdateAgentPaneBindingInput, traceId?: string): MaybePromise<AgentPaneBinding>;
  getActiveSpaceAgentSession(paneId: string): MaybePromise<SpaceAgentSessionRecord | null>;
  getLatestSpaceAgentSessionForPane(paneId: string): MaybePromise<SpaceAgentSessionRecord | null>;
  countActiveSpaceAgentSessions(): MaybePromise<number>;
  reconcileStaleSpaceAgentSessions(): MaybePromise<number>;
  getSpaceAgentSession(sessionId: string): MaybePromise<SpaceAgentSessionRecord | null>;
  listSpaceAgentHistory(roomId?: string): MaybePromise<AgentPaneHistoryItem[]>;
  createSpaceAgentSession(input: CreateSpaceAgentSessionInput, traceId?: string): MaybePromise<SpaceAgentSessionRecord>;
  updateSpaceAgentSession(
    sessionId: string,
    input: UpdateSpaceAgentSessionInput,
    traceId?: string
  ): MaybePromise<SpaceAgentSessionRecord>;
  listSpaceAgentMessages(sessionId: string, limit?: number): MaybePromise<SpaceAgentMessageRecord[]>;
  countSpaceAgentMessages(sessionId: string): MaybePromise<number>;
  createSpaceAgentMessage(input: CreateSpaceAgentMessageInput, traceId?: string): MaybePromise<SpaceAgentMessageRecord>;
  updateSpaceAgentMessage(
    messageId: string,
    input: UpdateSpaceAgentMessageInput,
    traceId?: string,
    expectedStatus?: SpaceAgentMessageRecord["status"]
  ): MaybePromise<SpaceAgentMessageRecord>;
  createSpaceAgentRun(input: CreateSpaceAgentRunInput, traceId?: string): MaybePromise<SpaceAgentRunRecord>;
  getSpaceAgentSubmission(paneId: string, clientRequestId: string): MaybePromise<SpaceAgentRunRecord | null>;
  createSpaceAgentSubmission(input: { run: CreateSpaceAgentRunInput; content: string }, traceId?: string):
    MaybePromise<{ created: boolean; run: SpaceAgentRunRecord }>;
  updateSpaceAgentRun(runId: string, input: UpdateSpaceAgentRunInput, traceId?: string): MaybePromise<SpaceAgentRunRecord>;
  updateSpaceAgentRunByWorkflowId(
    workflowId: string,
    input: UpdateSpaceAgentRunInput,
    traceId?: string
  ): MaybePromise<SpaceAgentRunRecord>;
  completeSpaceAgentRun(input: CompleteSpaceAgentRunInput): MaybePromise<CompletedSpaceAgentRunRecord>;
  getLatestSpaceAgentRun(sessionId: string): MaybePromise<SpaceAgentRunRecord | null>;
  hasRunningSpaceAgentRun(sessionId: string): MaybePromise<boolean>;
  getActivePaneCliSession(paneId: string): MaybePromise<PaneCliSession | null>;
  getActivePaneCliSessionByCodexThreadId(codexThreadId: string): MaybePromise<PaneCliSession | null>;
  getLatestPaneCliSessionByCodexThreadId(codexThreadId: string): MaybePromise<PaneCliSession | null>;
  listPaneCliSessions(paneId: string, limit?: number): MaybePromise<PaneCliSession[]>;
  listActivePaneCliSessions(runtimeId: string): MaybePromise<PaneCliSession[]>;
  listActivePaneCliSessionsForRuntimes(runtimeIds: readonly string[]): MaybePromise<PaneCliSession[]>;
  isCliAccountProfileInUse(runtimeId: CliToggleRuntimeId, profileId: string): MaybePromise<boolean>;
  listCliAccountProfiles(runtimeId: CliToggleRuntimeId): MaybePromise<CliAccountProfile[]>;
  getCliAccountProfile(runtimeId: CliToggleRuntimeId, profileId: string): MaybePromise<CliAccountProfile | null>;
  createCliAccountProfile(
    runtimeId: CliToggleRuntimeId,
    input: CreateCliAccountProfileInput,
    updatedBy: string
  ): MaybePromise<CliAccountProfile>;
  removeCliAccountProfile(runtimeId: CliToggleRuntimeId, profileId: string): MaybePromise<boolean>;
  getCliTask(taskId: string): MaybePromise<CliTaskRecord | null>;
  getCliTaskRevision(revisionId: string): MaybePromise<CliTaskRevisionRecord | null>;
  getCliTaskRevisionByNativeRef(runtimeId: string, nativeTaskRef: string): MaybePromise<CliTaskRevisionRecord | null>;
  createCliTaskRevision(input: CreateCliTaskRevisionInput, traceId?: string): MaybePromise<CliTaskRevisionRecord>;
  updateCliTaskRevision(
    revisionId: string,
    input: UpdateCliTaskRevisionInput,
    traceId?: string
  ): MaybePromise<CliTaskRevisionRecord>;
  listPaneCliTaskHistory(input: ListPaneCliTaskHistoryInput): MaybePromise<StorePageResult<PaneCliTaskHistoryRecord>>;
  listInactivePaneCliTaskIds(): MaybePromise<string[]>;
  hideInactivePaneCliTasks(taskIds: string[]): MaybePromise<string[]>;
  restorePaneCliTasks(taskIds: string[]): MaybePromise<void>;
  getPaneTitlesByCodexThreadIds(codexThreadIds: string[]): MaybePromise<Map<string, string>>;
  listResumablePaneCliCodexThreadIds(codexThreadIds: string[]): MaybePromise<Set<string>>;
  getPaneCliSession(sessionId: string): MaybePromise<PaneCliSession | null>;
  getActivePaneCliTerminalControlLease(sessionId: string): MaybePromise<PaneCliTerminalControlLease | null>;
  getPaneCliTerminalControlLease(leaseId: string): MaybePromise<PaneCliTerminalControlLease | null>;
  createPaneCliTerminalControlLease(
    input: CreatePaneCliTerminalControlLeaseInput
  ): MaybePromise<PaneCliTerminalControlLease>;
  updatePaneCliTerminalControlLease(
    leaseId: string,
    input: UpdatePaneCliTerminalControlLeaseInput
  ): MaybePromise<PaneCliTerminalControlLease>;
  getPaneCliCodexThreadOwnership(codexThreadId: string): MaybePromise<PaneCliCodexThreadOwnership | null>;
  claimPaneCliCodexThread(
    sessionId: string,
    codexThreadId: string,
    source: Exclude<PaneCliCodexThreadOwnershipSource, "MIGRATION">,
    traceId?: string
  ): MaybePromise<PaneCliCodexThreadOwnership>;
  createPaneCliSession(input: CreatePaneCliSessionInput, traceId?: string): MaybePromise<PaneCliSession>;
  updatePaneCliSession(sessionId: string, input: UpdatePaneCliSessionInput, traceId?: string): MaybePromise<PaneCliSession>;
  updatePaneCliTerminalGeometry(sessionId: string, geometry: NonNullable<PaneCliSession["terminalGeometry"]>): MaybePromise<void>;
  touchPaneCliSessionActivity(sessionId: string, traceId?: string): MaybePromise<void>;
  appendPaneCliTranscriptChunk(
    input: CreatePaneCliTranscriptChunkInput,
    traceId?: string
  ): MaybePromise<PaneCliTranscriptChunk>;
  appendPaneCliTranscriptChunkAtNextSequence(
    input: Omit<CreatePaneCliTranscriptChunkInput, "sequence">,
    traceId?: string
  ): MaybePromise<PaneCliTranscriptChunk>;
  /** Writes one session's host-output batches in one transaction; `preview` becomes the CLI task's preview. Returns the highest
   * sequence of the batches' final rows, or -1 when there are none. */
  appendPaneCliHostOutputChunks(
    inputs: CreatePaneCliHostOutputInput[],
    preview?: CreatePaneCliHostOutputInput | null,
    traceId?: string
  ): MaybePromise<number>;
  getPaneCliHostOutputCursor(sessionId: string, generationId: string): MaybePromise<number>;
  listPaneCliTranscriptChunks(sessionId: string, limit?: number): MaybePromise<PaneCliTranscriptChunk[]>;
  /** The prefix (`foldTerminalModes`) that restores the DEC modes still open from the output before `beforeSequence`, trimmed rows included. */
  getPaneCliTerminalModes(sessionId: string, beforeSequence: number): MaybePromise<string>;
  listManagedCodexThreadIds(): MaybePromise<string[]>;
  listActiveManagedCodexThreadIds(): MaybePromise<string[]>;
  createCodexCliTurnMarker(input: CreateCodexCliTurnMarkerInput): MaybePromise<CodexCliTurnMarkerRecord>;
  claimCodexCliTurnMarkers(input: {
    workerId: string;
    limit: number;
    now: string;
    staleBefore: string;
  }): MaybePromise<CodexCliTurnMarkerRecord[]>;
  deferCodexCliTurnMarker(input: {
    markerId: string;
    workerId: string;
    codexThreadId?: string | null;
    rolloutPath?: string | null;
    nextCheckAt: string;
    safeErrorCode?: string | null;
    now: string;
  }): MaybePromise<void>;
  completeCodexCliTurnMarker(input: CompleteCodexCliTurnMarkerInput): MaybePromise<CodexCliTurnMarkerRecord>;
  finishCodexCliTurnMarker(input: {
    markerId: string;
    workerId: string;
    status: "IGNORED" | "FAILED";
    safeErrorCode: string;
    now: string;
  }): MaybePromise<void>;
  getActivePaneBrowserSession(paneId: string): MaybePromise<PaneBrowserSession | null>;
  getPaneBrowserSession(sessionId: string): MaybePromise<PaneBrowserSession | null>;
  /** The network route a pane browser leaves from (plan clipboard:iLvBs5eOMZjF); null: never chosen. */
  getPaneBrowserRoute(paneId: string): MaybePromise<FreelanceEgressRoute | null>;
  setPaneBrowserRoute(paneId: string, route: FreelanceEgressRoute): MaybePromise<void>;
  getLatestPaneBrowserSession(paneId: string): MaybePromise<PaneBrowserSession | null>;
  listActivePaneBrowserSessions(roomId?: string): MaybePromise<PaneBrowserSession[]>;
  createPaneBrowserSession(input: CreatePaneBrowserSessionInput, traceId?: string): MaybePromise<PaneBrowserSession>;
  updatePaneBrowserSession(
    sessionId: string,
    input: UpdatePaneBrowserSessionInput,
    traceId?: string
  ): MaybePromise<PaneBrowserSession>;
  getActiveBrowserControlLease(sessionId: string): MaybePromise<BrowserControlLease | null>;
  getBrowserControlLease(leaseId: string): MaybePromise<BrowserControlLease | null>;
  createBrowserControlLease(input: CreateBrowserControlLeaseInput): MaybePromise<BrowserControlLease>;
  updateBrowserControlLease(leaseId: string, input: UpdateBrowserControlLeaseInput): MaybePromise<BrowserControlLease>;
  getBrowserCaptureJob(jobId: string): MaybePromise<BrowserCaptureJob | null>;
  listBrowserCaptureJobs(sessionId: string): MaybePromise<BrowserCaptureJob[]>;
  getBrowserCaptureMetrics?(): MaybePromise<BrowserCaptureMetrics>;
  createBrowserCaptureJob(input: CreateBrowserCaptureJobInput): MaybePromise<BrowserCaptureJob>;
  updateBrowserCaptureJob(jobId: string, input: UpdateBrowserCaptureJobInput): MaybePromise<BrowserCaptureJob>;
  getBrowserCaptureSegment(segmentId: string): MaybePromise<BrowserCaptureSegment | null>;
  listBrowserCaptureSegments(jobId: string): MaybePromise<BrowserCaptureSegment[]>;
  createBrowserCaptureSegment(input: CreateBrowserCaptureSegmentInput): MaybePromise<BrowserCaptureSegment>;
  updateBrowserCaptureSegment(
    segmentId: string,
    input: UpdateBrowserCaptureSegmentInput
  ): MaybePromise<BrowserCaptureSegment>;
  getActiveBrowserHandoffRequest(sessionId: string): MaybePromise<BrowserHandoffRequest | null>;
  getBrowserHandoffRequest(handoffRequestId: string): MaybePromise<BrowserHandoffRequest | null>;
  listBrowserHandoffRequests(roomId?: string): MaybePromise<BrowserHandoffRequest[]>;
  createBrowserHandoffRequest(input: CreateBrowserHandoffRequestInput): MaybePromise<BrowserHandoffRequest>;
  updateBrowserHandoffRequest(
    handoffRequestId: string,
    input: UpdateBrowserHandoffRequestInput
  ): MaybePromise<BrowserHandoffRequest>;
  recordTurnQueued(input: CreateQueuedTurnInput): MaybePromise<QueuedTurnRecord>;
  recordWorkflowRunId(workflowId: string, runId: string | null): MaybePromise<WorkflowRun>;
  recordTurnCompleted(input: CompleteTurnInput): MaybePromise<CompletedTurnRecord>;
  recordTurnFailed(input: FailTurnInput): MaybePromise<FailedTurnRecord>;
  listTurns(roomId?: string): MaybePromise<Turn[]>;
  listTurnsPage(input: ListStorePageInput): MaybePromise<StorePageResult<Turn>>;
  listEvents(roomId?: string): MaybePromise<Event[]>;
  getLatestEvent(roomId: string): MaybePromise<Event | null>;
  listEventsPage(input: ListStorePageInput): MaybePromise<StorePageResult<Event>>;
  recordRoomEvent(input: Omit<Event, "id" | "createdAt" | "workflowId"> & { workflowId?: string | null }): MaybePromise<Event>;
  listEventChanges(input: ListEventChangesInput): MaybePromise<EventChange[]>;
  recordAuditEvent(input: CreateAuditEventInput): MaybePromise<AuditEvent>;
  listAuditEvents(): MaybePromise<AuditEvent[]>;
  /** One page of every audit event, newest first, and how many there are (the admin audit route; 31/10: it paged inside the newest 500). */
  listAuditEventsPage?(input: { offset: number; limit: number }): MaybePromise<{ items: AuditEvent[]; total: number }>;
  /** The newest audit event for one action on one target. Optional so partial test stores keep compiling. */
  findLatestAuditEvent?(input: { action: string; targetType: string; targetId: string }): MaybePromise<AuditEvent | null>;
  /** Audit events of these actions since a time, newest first (Nous reads the operator's pane moves, R10-2). Optional like the above. */
  /** No limit: every matching event of the window. */
  listAuditEventsSince?(input: { actions: string[]; since: string; limit?: number; targetId?: string }): MaybePromise<AuditEvent[]>;
  /**
   * Durable records that carry one Space trace id (the API request id):
   * events (for example TURN_QUEUED/TURN_FAILED with payload.reasonCode),
   * audit events and workflow rows. Newest first, bounded. Optional so
   * partial test stores keep compiling.
   */
  listTraceRecords?(traceId: string, options?: ListTraceRecordsOptions): MaybePromise<TraceRecords>;
  listProviders(): MaybePromise<Provider[]>;
  getProviderSettings(): MaybePromise<ProviderSettings>;
  updateProviderSettings(input: UpdateProviderSettingsInput): MaybePromise<ProviderSettings>;
  getCodexCliModeDefaults(): MaybePromise<CodexCliModeDefaults>;
  initializeCodexCliModeDefaults(input: CodexCliModeDefaultPairs): MaybePromise<CodexCliModeDefaults>;
  updateCodexCliModeDefaults(input: UpdateCodexCliModeDefaultsInput): MaybePromise<CodexCliModeDefaults>;
  createProvider(input: CreateProviderInput): MaybePromise<Provider>;
  updateProvider(providerId: string, input: UpdateProviderInput): MaybePromise<Provider>;
  recordProviderValidation(input: ProviderValidationResult): MaybePromise<ProviderValidationResult>;
  getLatestProviderValidation(providerId: string): MaybePromise<ProviderValidationResult | null>;
  replaceProviderModels(providerId: string, models: Model[]): MaybePromise<Model[]>;
  getMcpGatewayStatus(): MaybePromise<McpGatewayStatus>;
  listMcpServers(): MaybePromise<McpServer[]>;
  listMcpTools(): MaybePromise<McpTool[]>;
  recordMcpDiscoveryCatalog(input: RecordMcpDiscoveryCatalogInput): MaybePromise<McpDiscoveryCatalogRecord>;
  recordMcpDiscoverySmoke(input: RecordMcpDiscoverySmokeInput): MaybePromise<McpDiscoverySmokeCheck>;
  getLatestMcpDiscoverySmoke(): MaybePromise<McpDiscoverySmokeCheck | null>;
  recordMemoryEmbeddingSmoke(input: RecordMemoryEmbeddingSmokeInput): MaybePromise<MemoryEmbeddingSmokeCheck>;
  getLatestMemoryEmbeddingSmoke(): MaybePromise<MemoryEmbeddingSmokeCheck | null>;
  getMemoryVectorReadiness(expectedDimensions: number): MaybePromise<MemoryVectorReadiness>;
  recordCodexAppServerHandshake(input: RecordCodexAppServerHandshakeInput): MaybePromise<CodexAppServerHandshakeCheck>;
  getLatestCodexAppServerHandshake(): MaybePromise<CodexAppServerHandshakeCheck | null>;
  recordCodexAppServerTurnSmoke(input: RecordCodexAppServerTurnSmokeInput): MaybePromise<CodexAppServerTurnSmokeCheck>;
  getLatestCodexAppServerTurnSmoke(): MaybePromise<CodexAppServerTurnSmokeCheck | null>;
  listModels(): MaybePromise<Model[]>;
  listCapabilities(): MaybePromise<Capability[]>;
  listSkills(): MaybePromise<Skill[]>;
  createSkillProposal(input: CreateSkillProposalInput, traceId?: string): MaybePromise<SkillProposalRecord>;
  listImportCandidates(query?: ListImportCandidatesQuery): MaybePromise<ImportCandidate[]>;
  createImportCandidate(input: CreateImportCandidateInput, traceId?: string): MaybePromise<ImportCandidateRecord>;
  decideImportCandidate(
    candidateId: string,
    input: ImportCandidateDecisionInput,
    traceId?: string
  ): MaybePromise<ImportCandidateDecisionRecord>;
  createMemoryEntry(input: CreateMemoryEntryInput, traceId?: string, options?: CreateMemoryEntryOptions): MaybePromise<MemoryEntryRecord>;
  listMemoryEntries(query?: ListMemoryQuery, options?: ListMemoryEntriesOptions): MaybePromise<MemoryEntry[]>;
  /** Rows to (re-)embed for `model`: those without a vector first, then the newest. */
  listMemoryRecordsToEmbed(model: string, limit: number): MaybePromise<MemoryRecordToEmbed[]>;
  setMemoryRecordEmbedding(id: string, embedding: number[], model: string): MaybePromise<void>;
  countMemoryRecordEmbeddings(): MaybePromise<MemoryEmbeddingCounts>;
  linkMemoryCacheRecord(input: LinkMemoryCacheInput): MaybePromise<MemoryCacheLink>;
  getMemoryCacheLink(memoryRecordId: string): MaybePromise<MemoryCacheLink | null>;
  listMemoryCacheLinks(query?: ListMemoryCacheLinksQuery): MaybePromise<MemoryCacheLink[]>;
  upsertMemoryIssueState(input: UpsertMemoryIssueStateInput): MaybePromise<MemoryIssueState>;
  getMemoryIssueState(issueId: string): MaybePromise<MemoryIssueState | null>;
  listMemoryIssueStates(query?: ListMemoryIssueStatesQuery): MaybePromise<MemoryIssueState[]>;
  createMemoryConsolidationRun(input: CreateMemoryConsolidationRunInput): MaybePromise<MemoryConsolidationRun>;
  getMemoryConsolidationRun(runId: string): MaybePromise<MemoryConsolidationRun>;
  updateMemoryConsolidationRun(runId: string, input: UpdateMemoryConsolidationRunInput): MaybePromise<MemoryConsolidationRun>;
  createMemoryConsolidationFinding(input: CreateMemoryConsolidationFindingInput): MaybePromise<MemoryConsolidationFinding>;
  updateMemoryConsolidationFinding(
    findingId: string,
    input: UpdateMemoryConsolidationFindingInput
  ): MaybePromise<MemoryConsolidationFinding>;
  listMemoryConsolidationFindings(runId: string): MaybePromise<MemoryConsolidationFinding[]>;
  createMemoryConsolidationOperation(input: CreateMemoryConsolidationOperationInput): MaybePromise<MemoryConsolidationOperation>;
  updateMemoryConsolidationOperation(
    operationId: string,
    input: UpdateMemoryConsolidationOperationInput
  ): MaybePromise<MemoryConsolidationOperation>;
  listMemoryConsolidationOperations(runId: string): MaybePromise<MemoryConsolidationOperation[]>;
  claimMemoryCommand(input: ClaimMemoryCommandInput): MaybePromise<MemoryCommandClaim>;
  createMemoryChangeSet(
    input: CreateMemoryChangeSetInput,
    traceId?: string,
    options?: CreateMemoryChangeSetOptions
  ): MaybePromise<MemoryChangeSet>;
  getMemoryChangeSet(changeSetId: string): MaybePromise<MemoryChangeSet>;
  updateMemoryChangeSet(changeSetId: string, input: UpdateMemoryChangeSetInput): MaybePromise<MemoryChangeSet>;
  listMemoryChangeSets(query?: ListMemoryChangeSetsQuery): MaybePromise<MemoryChangeSetSummary[]>;
  createArtifact(input: CreateArtifactInput, traceId?: string): MaybePromise<ArtifactRecord>;
  getArtifact(artifactId: string): MaybePromise<Artifact>;
  listArtifacts(query?: ListArtifactsQuery): MaybePromise<Artifact[]>;
  /** One page of listArtifacts, optionally only of `roomIds`, with the total the query matches. */
  listArtifactsPage(query: ListArtifactsQuery, roomIds?: readonly string[]): MaybePromise<{ data: Artifact[]; totalItems: number }>;
  updateArtifactRetention(artifactId: string, input: UpdateArtifactRetentionInput): MaybePromise<Artifact>;
  deleteExpiredBrowserArtifacts(at?: string): MaybePromise<Artifact[]>;
  pruneExpiredCliTranscriptChunks(input?: {
    olderThanDays?: number;
    batchSize?: number;
  }): MaybePromise<{ deletedChunks: number }>;
  pruneClosedPanes(input?: {
    olderThanHours?: number;
    roomId?: string;
    batchSize?: number;
  }): MaybePromise<{ deletedPanes: number }>;
  probe?(): MaybePromise<void>;
  deleteArtifact(artifactId: string): MaybePromise<Artifact>;
  createReviewDecision(input: CreateReviewDecisionInput, traceId?: string): MaybePromise<ReviewDecisionRecord>;
  listReviewDecisions(query?: ListReviewDecisionsQuery): MaybePromise<ReviewDecision[]>;
  createReviewCheck(input: CreateReviewCheckInput, traceId?: string): MaybePromise<ReviewCheckRecord>;
  listReviewChecks(query?: ListReviewChecksQuery): MaybePromise<ReviewCheck[]>;
  createReviewDiffSummary(input: CreateReviewDiffSummaryInput, traceId?: string): MaybePromise<ReviewDiffSummaryRecord>;
  listReviewDiffSummaries(query?: ListReviewDiffSummariesQuery): MaybePromise<ReviewDiffSummary[]>;
  listSwarmTasks(query?: ListSwarmTasksQuery): MaybePromise<SwarmTask[]>;
  createSwarmTask(input: CreateSwarmTaskInput, traceId?: string): MaybePromise<SwarmTaskRecord>;
  updateSwarmTask(taskId: string, input: UpdateSwarmTaskInput, traceId?: string): MaybePromise<SwarmTaskRecord>;
  claimSwarmLock(input: ClaimSwarmLockInput, traceId?: string): MaybePromise<SwarmLockRecord>;
  releaseSwarmLock(lockId: string, input?: ReleaseSwarmLockInput, traceId?: string): MaybePromise<SwarmLockRecord>;
  postSwarmMessage(input: PostSwarmMessageInput, traceId?: string): MaybePromise<SwarmMessageRecord>;
  createSwarmReconcile(input: CreateSwarmReconcileInput, traceId?: string): MaybePromise<SwarmReconcileRecord>;
  getSwarmState(roomId?: string): MaybePromise<SwarmState>;
  /** Secrets (API keys, the given CLI logins) leave only inside the bundle's passphrase-encrypted blob. */
  exportConfigurationBundle(options: ExportConfigOptions, secrets?: { cliAuth?: Record<string, CliAuthCapture> }): MaybePromise<SpaceConfigBundle>;
  /** Decrypts before any write, so a wrong passphrase changes nothing; CLI logins go to the host's applyCliAuth. */
  importConfigurationBundle(bundle: SpaceConfigBundle, options: ImportConfigOptions, hooks?: ConfigImportHooks): MaybePromise<ImportConfigResult>;
}

export class SpaceConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SpaceConflictError";
  }
}

export class SpaceNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SpaceNotFoundError";
  }
}
/** A clipboard id the owner has no item for: coded so Nous names the real ids without reading the text. */
export function noClipboardItem(clipboardItemId: string): never {
  throw withHoldCode(new SpaceNotFoundError(`Clipboard item ${clipboardItemId} was not found.`), "NO_CLIPBOARD_ITEM", { itemId: clipboardItemId });
}

const browserHandoffTransitions: Record<BrowserHandoffStatus, readonly BrowserHandoffStatus[]> = {
  REQUESTED: ["REQUESTED", "ACCEPTED", "EXPIRED", "CANCELLED"],
  ACCEPTED: ["ACCEPTED", "COMPLETED", "EXPIRED", "CANCELLED"],
  COMPLETED: ["COMPLETED"],
  EXPIRED: ["EXPIRED"],
  CANCELLED: ["CANCELLED"]
};

export function assertBrowserHandoffTransition(
  current: BrowserHandoffStatus,
  next: BrowserHandoffStatus
): void {
  if (!browserHandoffTransitions[current].includes(next)) {
    throw new SpaceConflictError(`Browser handoff cannot transition from ${current} to ${next}.`);
  }
}

export class SpaceFeatureDisabledError extends Error {
  constructor(
    public readonly errorCode: string,
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = "SpaceFeatureDisabledError";
  }
}

export const nowIso = () => new Date().toISOString();
const without = <T extends object, K extends keyof T>(value: T, key: K): Omit<T, K> => {
  const copy: Partial<T> = { ...value };
  delete copy[key];
  return copy as Omit<T, K>;
};
export const makeSpaceId = (prefix: string) => `${prefix}:${nanoid(12)}`;
export const hashPrompt = (prompt: string) => createHash("sha256").update(prompt).digest("hex");

// Provider secrets that identify themselves by shape (security addendum step 1, 2026-10-19: a live Stripe key sat in a
// monthly memory file and recall returned it). OpenAI-style `sk-` keys are already caught by the transcript redaction.
const memorySecretPatterns: Array<[RegExp, string]> = [
  // format: secret-redaction
  [/\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}\b/g, "[REDACTED Stripe key]"],
  [/\bwhsec_[A-Za-z0-9+/=]{10,}/g, "[REDACTED webhook secret]"],
  [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, "[REDACTED AWS key]"],
  // format: secret-redaction
  [/\b(aws_?secret_?access_?key\s*[:=]\s*["']?)[A-Za-z0-9/+=]{40}\b/gi, "$1[REDACTED]"]
];

export function redactMemoryText(value: string): string {
  return memorySecretPatterns.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), redactPersistedTranscriptContent(value))
    // format: secret-redaction
    .replace(/\b((?:creds|credentials)\s*:\s*[^\s]+@[^\s]+\s*\/\s*)[^\s·;,]+/gi, "$1[REDACTED]")
    // format: secret-redaction
    .replace(/\b((?:Bearer|Basic)\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[REDACTED]")
    .replace(/\b(space_session(?:_dev)?=)[^;\s]+/gi, "$1[REDACTED]");
}

const cliMaintenanceSensitiveKeyPattern =
  // format: secret-redaction
  /(?:authorization|cookie|credential|password|refresh[_-]?token|access[_-]?token|session|secret|api[_-]?key)/i;
const cliMaintenanceSensitiveValuePatterns = [
  // format: secret-redaction
  /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi,
  /\bsk-[A-Za-z0-9_-]{8,}\b/g,
  /\bspace_session(?:_dev)?=[^;\s]+/gi
];

function redactCliMaintenanceString(value: string): string {
  let redacted = value;
  for (const pattern of cliMaintenanceSensitiveValuePatterns) {
    redacted = redacted.replace(pattern, "[REDACTED]");
  }
  return redacted.length <= 2_000 ? redacted : `${redacted.slice(0, 1_980)}…[TRUNCATED]`;
}

export function redactCliMaintenanceDiagnostics(
  value: Record<string, unknown>
): CliMaintenanceDiagnostics {
  const seen = new WeakSet<object>();
  let remainingEntries = 128;
  let remainingCharacters = 9_000;
  const sanitize = (candidate: unknown, depth: number): unknown => {
    if (candidate === null || typeof candidate === "boolean" || typeof candidate === "number") return candidate;
    if (typeof candidate === "string") {
      const safe = redactCliMaintenanceString(candidate);
      const bounded = safe.slice(0, Math.max(0, Math.min(2_000, remainingCharacters)));
      remainingCharacters -= bounded.length;
      return bounded;
    }
    if (typeof candidate === "bigint") return candidate.toString().slice(0, 80);
    if (depth >= 6 || remainingEntries <= 0 || remainingCharacters <= 0) return null;
    if (Array.isArray(candidate)) {
      if (seen.has(candidate)) return "[REDACTED_CIRCULAR]";
      seen.add(candidate);
      return candidate.slice(0, 64).map((entry) => {
        remainingEntries -= 1;
        return sanitize(entry, depth + 1);
      });
    }
    if (typeof candidate === "object") {
      if (seen.has(candidate)) return "[REDACTED_CIRCULAR]";
      seen.add(candidate);
      const result: Record<string, unknown> = {};
      for (const [key, entry] of Object.entries(candidate).slice(0, 64)) {
        if (remainingEntries <= 0 || remainingCharacters <= 0) break;
        remainingEntries -= 1;
        const safeKey = key.slice(0, Math.max(1, Math.min(80, remainingCharacters)));
        remainingCharacters -= safeKey.length;
        result[safeKey] = cliMaintenanceSensitiveKeyPattern.test(key)
          ? "[REDACTED]"
          : sanitize(entry, depth + 1);
      }
      return result;
    }
    return `[UNSUPPORTED_${typeof candidate}]`;
  };
  return cliMaintenanceDiagnosticsSchema.parse(sanitize(value, 0));
}

const memoryChangeStatusTransitions: Record<MemoryChangeSet["status"], readonly MemoryChangeSet["status"][]> = {
  PROPOSED: ["APPROVED", "REJECTED"],
  APPROVED: ["APPLYING", "REJECTED"],
  APPLYING: ["APPLIED", "FAILED"],
  APPLIED: [],
  FAILED: [],
  ROLLED_BACK: [],
  REJECTED: []
};

export function assertMemoryChangeStatusTransition(
  current: MemoryChangeSet["status"],
  next: MemoryChangeSet["status"]
): void {
  if (!memoryChangeStatusTransitions[current].includes(next)) {
    throw new SpaceConflictError(`Memory change set cannot transition from ${current} to ${next}.`);
  }
}

const memoryConsolidationRunTransitions: Record<MemoryConsolidationRun["status"], readonly MemoryConsolidationRun["status"][]> = {
  QUEUED: ["RUNNING", "FAILED", "CANCELLED"],
  RUNNING: ["SUCCEEDED", "FAILED", "CANCELLED"],
  SUCCEEDED: [],
  FAILED: [],
  CANCELLED: []
};

export function assertMemoryConsolidationRunTransition(
  current: MemoryConsolidationRun["status"],
  next: MemoryConsolidationRun["status"]
): void {
  if (!memoryConsolidationRunTransitions[current].includes(next)) {
    throw new SpaceConflictError(`Memory consolidation cannot transition from ${current} to ${next}.`);
  }
}

const memoryConsolidationFindingTransitions: Record<
  MemoryConsolidationFinding["status"],
  readonly MemoryConsolidationFinding["status"][]
> = {
  OPEN: ["APPLIED", "SKIPPED"],
  APPLIED: [],
  SKIPPED: []
};

export function assertMemoryConsolidationFindingTransition(
  current: MemoryConsolidationFinding["status"],
  next: MemoryConsolidationFinding["status"]
): void {
  if (!memoryConsolidationFindingTransitions[current].includes(next)) {
    throw new SpaceConflictError(`Memory consolidation finding cannot transition from ${current} to ${next}.`);
  }
}

const memoryConsolidationOperationTransitions: Record<
  MemoryConsolidationOperation["status"],
  readonly MemoryConsolidationOperation["status"][]
> = {
  PROPOSED: ["APPLYING", "SKIPPED"],
  APPLYING: ["APPLIED", "FAILED"],
  APPLIED: [],
  SKIPPED: [],
  FAILED: []
};

export function assertMemoryConsolidationOperationTransition(
  current: MemoryConsolidationOperation["status"],
  next: MemoryConsolidationOperation["status"]
): void {
  if (!memoryConsolidationOperationTransitions[current].includes(next)) {
    throw new SpaceConflictError(`Memory consolidation operation cannot transition from ${current} to ${next}.`);
  }
}

export function hashMemorySnapshot(snapshot: string): string {
  return createHash("sha256").update(snapshot).digest("hex");
}

export function normalizeMemoryChangeSetInput(input: CreateMemoryChangeSetInput): CreateMemoryChangeSetInput {
  const parsed = createMemoryChangeSetInputSchema.parse(input);
  if (hashMemorySnapshot(parsed.beforeSnapshot) !== parsed.beforeContentHash) {
    throw new SpaceConflictError("Memory change-set before snapshot does not match its content hash.");
  }
  if (hashMemorySnapshot(parsed.afterSnapshot) !== parsed.afterContentHash) {
    throw new SpaceConflictError("Memory change-set after snapshot does not match its content hash.");
  }
  return parsed;
}

export function memoryChangeSetMatchesInput(
  changeSet: MemoryChangeSet,
  input: CreateMemoryChangeSetInput
): boolean {
  const parsed = normalizeMemoryChangeSetInput(input);
  return changeSet.kind === parsed.kind &&
    changeSet.sourcePath === parsed.sourcePath &&
    JSON.stringify(changeSet.recordIds) === JSON.stringify(Array.from(new Set(parsed.recordIds))) &&
    JSON.stringify(changeSet.resolvesIssueIds) === JSON.stringify(Array.from(new Set(parsed.resolvesIssueIds))) &&
    changeSet.expectedSourceHash === parsed.expectedSourceHash &&
    changeSet.beforeContentHash === parsed.beforeContentHash &&
    changeSet.afterContentHash === parsed.afterContentHash &&
    changeSet.beforeSnapshot === parsed.beforeSnapshot &&
    changeSet.afterSnapshot === parsed.afterSnapshot &&
    changeSet.reason === redactMemoryText(parsed.reason) &&
    changeSet.actorUserId === parsed.actorUserId &&
    changeSet.rollbackOfChangeSetId === (parsed.rollbackOfChangeSetId ?? null);
}

export function assertMemoryRollbackTarget(input: CreateMemoryChangeSetInput, target: MemoryChangeSet): void {
  if (target.status !== "APPLIED" || target.rolledBackByChangeSetId) {
    throw new SpaceConflictError(`Memory change set ${target.id} is not eligible for rollback.`);
  }
  if (
    input.sourcePath !== target.sourcePath ||
    input.expectedSourceHash !== target.resultingSourceHash ||
    input.beforeContentHash !== target.afterContentHash ||
    input.afterContentHash !== target.beforeContentHash ||
    input.beforeSnapshot !== target.afterSnapshot ||
    input.afterSnapshot !== target.beforeSnapshot
  ) {
    throw new SpaceConflictError(`Memory rollback ${target.id} must exactly reverse its target snapshots and hashes.`);
  }
}

/** Only copy/paste history is capped; plans and notes are removed only by an explicit delete. */
function isPrunableClip(source: ClipboardItem["source"]): boolean {
  return source === "COPY" || source === "PASTE";
}

function isFiniteVector(value: unknown): value is number[] {
  return Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === "number" && Number.isFinite(item));
}

export function assertMemorySearchModeEnabled(query: ListMemoryQuery, options: ListMemoryEntriesOptions = {}): void {
  if (query.searchMode === "semantic" && !(options.semanticReady === true && isFiniteVector(options.queryEmbedding))) {
    throw new SpaceFeatureDisabledError(
      "MEMORY_SEMANTIC_DISABLED",
      "Semantic memory search is disabled until an embedding provider passes smoke validation.",
      {
        searchMode: "semantic",
        requiredSmoke: "embedding-provider"
      }
    );
  }
}

function normalizeAllowedTools(allowedTools: readonly string[] = []): string[] {
  return Array.from(new Set(allowedTools.map((tool) => redactMemoryText(tool.trim())).filter(Boolean))).sort();
}

export function normalizeSkillProposalInput(input: CreateSkillProposalInput): CreateSkillProposalInput {
  return {
    displayName: redactMemoryText(input.displayName.trim()),
    version: redactMemoryText(input.version.trim()),
    triggerDescription: redactMemoryText(input.triggerDescription.trim()),
    body: redactMemoryText(input.body.trim()),
    allowedTools: normalizeAllowedTools(input.allowedTools)
  };
}

export function hashSkillProposal(input: CreateSkillProposalInput): string {
  const normalized = normalizeSkillProposalInput(input);
  return `sha256:${createHash("sha256").update(JSON.stringify(normalized), "utf8").digest("hex")}`;
}

export function normalizeImportCandidateInput(input: CreateImportCandidateInput): CreateImportCandidateInput {
  const memoryScope = input.memoryScope ?? "ROOM";
  const provenance = input.provenance ?? "explicit-import-gate";
  const skillVersion = input.skillVersion ?? "0.1.0";
  const allowedTools = input.allowedTools ?? [];

  return {
    sourceKind: input.sourceKind,
    targetKind: input.targetKind,
    sourceRef: redactMemoryText(input.sourceRef.trim()),
    roomId: input.targetKind === "MEMORY" && memoryScope === "ROOM" ? input.roomId ?? null : null,
    memoryScope,
    title: redactMemoryText(input.title.trim()),
    body: redactMemoryText(input.body.trim()),
    provenance: redactMemoryText(provenance.trim()),
    skillVersion: redactMemoryText(skillVersion.trim()),
    skillTriggerDescription: input.skillTriggerDescription ? redactMemoryText(input.skillTriggerDescription.trim()) : undefined,
    allowedTools: normalizeAllowedTools(allowedTools)
  };
}

export function redactArtifactMetadata(value: unknown, depth = 0): unknown {
  if (depth > 6) {
    return "[REDACTED_DEPTH]";
  }
  if (typeof value === "string") {
    return redactMemoryText(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactArtifactMetadata(item, depth + 1));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        redactMemoryText(key),
        redactArtifactMetadata(item, depth + 1)
      ])
    );
  }
  return value;
}

export function normalizeArtifactInput(input: CreateArtifactInput): CreateArtifactInput {
  return {
    roomId: input.roomId ?? null,
    paneId: input.paneId ?? null,
    turnId: input.turnId ?? null,
    workflowId: input.workflowId ?? null,
    kind: input.kind,
    mimeType: redactMemoryText(input.mimeType.trim()),
    storageUri: redactMemoryText(input.storageUri.trim()),
    sha256: input.sha256.trim(),
    byteSize: input.byteSize,
    metadata: redactArtifactMetadata(input.metadata ?? {}) as Record<string, unknown>,
    expiresAt: input.expiresAt ?? null,
    pinnedAt: input.pinnedAt ?? null,
    deletedAt: input.deletedAt ?? null
  };
}

function uniqueSpaceIds(ids: readonly string[] = []): string[] {
  return Array.from(new Set(ids)).sort();
}

export function normalizeSwarmTaskInput(input: CreateSwarmTaskInput): CreateSwarmTaskInput {
  return {
    roomId: input.roomId,
    parentTaskId: input.parentTaskId ?? null,
    role: input.role ?? "WORKER",
    title: redactMemoryText(input.title.trim()),
    goal: redactMemoryText(input.goal.trim()),
    assignee: input.assignee ? redactMemoryText(input.assignee.trim()) : null,
    dependsOnTaskIds: uniqueSpaceIds(input.dependsOnTaskIds ?? [])
  };
}

export function normalizeSwarmTaskUpdate(input: UpdateSwarmTaskInput): UpdateSwarmTaskInput {
  return {
    status: input.status,
    assignee: input.assignee === undefined ? undefined : input.assignee === null ? null : redactMemoryText(input.assignee.trim()),
    dependsOnTaskIds: input.dependsOnTaskIds ? uniqueSpaceIds(input.dependsOnTaskIds) : undefined,
    lockIds: input.lockIds ? uniqueSpaceIds(input.lockIds) : undefined,
    resultSummary:
      input.resultSummary === undefined ? undefined : input.resultSummary === null ? null : redactMemoryText(input.resultSummary.trim())
  };
}

export function normalizeSwarmLockInput(input: ClaimSwarmLockInput): ClaimSwarmLockInput {
  return {
    roomId: input.roomId,
    taskId: input.taskId ?? null,
    resource: redactMemoryText(input.resource.trim()),
    holder: redactMemoryText(input.holder.trim()),
    reason: redactMemoryText(input.reason.trim())
  };
}

export function normalizeSwarmMessageInput(input: PostSwarmMessageInput): PostSwarmMessageInput {
  return {
    roomId: input.roomId,
    taskId: input.taskId ?? null,
    fromRole: input.fromRole,
    toRole: input.toRole ?? null,
    body: redactMemoryText(input.body.trim())
  };
}

export function normalizeSwarmReconcileInput(input: CreateSwarmReconcileInput): CreateSwarmReconcileInput {
  return {
    roomId: input.roomId,
    taskIds: uniqueSpaceIds(input.taskIds),
    decision: input.decision,
    summary: redactMemoryText(input.summary.trim()),
    nextSteps: redactMemoryText((input.nextSteps ?? "").trim())
  };
}

const swarmExecutionDisabled = {
  executionStatus: "DISABLED" as const,
  statusReason: "Swarm execution is control-plane only until worker/agent smoke is explicitly approved and verified."
};

export const defaultPaneTitles = [
  "Planner",
  "Builder",
  "Reviewer",
  "Ops",
  "Browser QA",
  "Verifier",
  "Memory",
  "Swarm"
];

export interface SpaceStoreSnapshot {
  rooms: Room[];
  panes: Pane[];
  managedPlanExecutions?: import("@space/contracts").ManagedPlanExecution[];
  clipboardItems: Array<{ ownerUserId: string; item: ClipboardItem }>;
  taskItems: Array<{ ownerUserId: string; item: TaskItem }>;
  userLinks: Array<{ ownerUserId: string; item: UserLink }>;
  roomAgentRequests: RoomAgentRequestRecord[];
  roomAgentMissions: RoomAgentMissionRecord[];
  roomAgentActions: RoomAgentActionRecord[];
  roomAgentTaskRuns: RoomAgentTaskRunRecord[];
  agentPaneBindings: AgentPaneBinding[];
  agentPaneSessions: AgentPaneStoredSession[];
  spaceAgentSessions: SpaceAgentSessionRecord[];
  spaceAgentMessages: SpaceAgentMessageRecord[];
  spaceAgentRuns: SpaceAgentRunRecord[];
  paneCliSessions: PaneCliSession[];
  paneCliTerminalControlLeases: PaneCliTerminalControlLease[];
  cliTasks: CliTaskRecord[];
  cliTaskRevisions: CliTaskRevisionRecord[];
  paneCliTranscriptChunks: PaneCliTranscriptChunk[];
  paneCliCodexThreadOwnerships: PaneCliCodexThreadOwnership[];
  workflows: WorkflowRun[];
  turns: Turn[];
  events: Event[];
  auditEvents: AuditEvent[];
  codexAppServerHandshakeChecks: CodexAppServerHandshakeCheck[];
  codexAppServerTurnSmokeChecks: CodexAppServerTurnSmokeCheck[];
  providers: Provider[];
  providerSettings: ProviderSettings;
  codexCliModeDefaults: CodexCliModeDefaults | null;
  cliRuntimeSettings: CliRuntimeSetting[];
  agentToolAssignments: AgentToolAssignment[];
  adminOperationRuns: AdminOperationRun[];
  cliMaintenanceEvents: CliMaintenanceEvent[];
  cliMaintenanceAuthHandoffs: CliMaintenanceAuthHandoff[];
  sourceControlConnections: SourceControlConnectionRecord[];
  releasePreviews: ReleasePreviewRecord[];
  models: Model[];
  capabilities: Capability[];
  mcpGatewayStatus: McpGatewayStatus;
  mcpServers: McpServer[];
  mcpTools: McpTool[];
  mcpDiscoverySmokeChecks: McpDiscoverySmokeCheck[];
  memoryEmbeddingSmokeChecks: MemoryEmbeddingSmokeCheck[];
  skills: Skill[];
  memoryEntries: MemoryEntry[];
  memoryCacheLinks: MemoryCacheLink[];
  memoryIssueStates: MemoryIssueState[];
  memoryConsolidationRuns: MemoryConsolidationRun[];
  memoryConsolidationFindings: MemoryConsolidationFinding[];
  memoryConsolidationOperations: MemoryConsolidationOperation[];
  memoryCommandIdempotency: MemoryCommandIdempotency[];
  memoryChangeSets: MemoryChangeSet[];
  artifacts: Artifact[];
  reviewDecisions: ReviewDecision[];
  reviewChecks: ReviewCheck[];
  reviewDiffs: ReviewDiffSummary[];
  swarmTasks: SwarmTask[];
  swarmLocks: SwarmLock[];
  swarmMessages: SwarmMessage[];
  swarmReconciles: SwarmReconcile[];
}

export interface StaticCatalogOptions {
  codexLbConfigured?: boolean;
  codexLbBaseUrl?: string | null;
  mcpServerConfigs?: readonly McpServerConfig[];
  mcpConfigError?: string | null;
  codexSkillRoots?: readonly string[];
  codexPluginSkillRoots?: readonly string[];
  /** A Nous Cloud box (managedBox in apps/api): no OpenCode, its owner skips first setup and starts on Claude Code (operator 29/11). */
  managedBox?: boolean;
  /** The desktop app: its local sign-in needs no owner claim, so first setup counts as done (PostgreSQL store only). */
  localOwner?: boolean;
}

/** The CLI a Nous Cloud box never shows: its answers run on Claude, then Antigravity, never OpenCode (operator 29/11, nous_msg:7600fd2e). */
export const BOX_HIDDEN_CLI_RUNTIME_ID = "cli:opencode";
/** The Getting Started pane: Claude Code on a box, the free OpenCode CLI elsewhere. */
export const starterPaneFor = (managedBox: boolean) => managedBox
  ? { title: "Claude Code CLI", terminalRuntimeId: "cli:claude" } : { title: "OpenCode CLI", terminalRuntimeId: BOX_HIDDEN_CLI_RUNTIME_ID };
/** A box reads its hidden CLI as disabled, whatever is stored, so every runtime list and pane picker leaves it out. */
export const boxCliRuntimeSetting = <T extends { runtimeId: string; enabled: boolean }>(managedBox: boolean, setting: T): T =>
  managedBox && setting.runtimeId === BOX_HIDDEN_CLI_RUNTIME_ID ? { ...setting, enabled: false } : setting;

const mcpTargetSpecVersion = "2025-11-25";
const defaultProviderId = "codex-lb";
const defaultSourceControlRepository = {
  repositoryOwner: "spaceapp-owner",
  repositoryName: "spaceapp"
} as const;
const defaultTitleGenerationReasoningEffort: ProviderSettings["titleGenerationReasoningEffort"] = "low";
const spaceDefaultMcpMetadata: Array<Pick<McpServer, "id" | "displayName" | "transport">> = [
  { id: "space_capturelab", displayName: "CaptureLab", transport: "stdio" },
  { id: "devtools", displayName: "DevTools", transport: "stdio" },
  { id: "olla", displayName: "Olla", transport: "stdio" },
  { id: "space_summary_tools", displayName: "Summary Tools", transport: "stdio" }
];

function maxIso(values: Array<string | null>): string | null {
  const filtered = values.filter((value): value is string => Boolean(value));
  return filtered.length ? filtered.sort().at(-1) ?? null : null;
}

export function buildMcpGatewayStatusFromCatalog(
  servers: readonly McpServer[],
  tools: readonly McpTool[],
  targetSpecVersion = mcpTargetSpecVersion
): McpGatewayStatus {
  const hasError = servers.some((server) => server.status === "ERROR") || tools.some((tool) => tool.status === "ERROR");
  const hasVerifiedMetadata =
    servers.some((server) => server.status === "VERIFIED") || tools.some((tool) => tool.status === "VERIFIED");
  const status = hasError ? "ERROR" : hasVerifiedMetadata ? "VERIFIED" : "DISABLED";
  return {
    id: "mcp-gateway",
    status,
    statusReason:
      status === "ERROR"
        ? "MCP discovery metadata contains an error; tool execution remains disabled."
        : status === "VERIFIED"
          ? "MCP discovery metadata is persisted; tool execution remains disabled until approvals and allowlists pass."
          : "MCP discovery metadata is not verified; tool execution is disabled.",
    targetSpecVersion,
    approvalMode: "DISABLED",
    serverCount: servers.length,
    toolCount: tools.length,
    lastDiscoveryAt: maxIso(servers.map((server) => server.lastDiscoveredAt))
  };
}

export function normalizeMcpDiscoveryCatalog(input: RecordMcpDiscoveryCatalogInput): McpDiscoveryCatalogRecord {
  const discoveredAt = input.discoveredAt ?? nowIso();
  const toolCounts = new Map<string, number>();
  for (const tool of input.tools) {
    toolCounts.set(tool.serverId, (toolCounts.get(tool.serverId) ?? 0) + 1);
  }
  const serverIds = new Set(input.servers.map((server) => server.id));
  const missingServer = input.tools.find((tool) => !serverIds.has(tool.serverId));
  if (missingServer) {
    throw new SpaceConflictError(`MCP tool ${missingServer.id} references unknown server ${missingServer.serverId}.`);
  }

  const servers = input.servers.map((server) => ({
    ...server,
    toolCount: toolCounts.get(server.id) ?? 0,
    lastDiscoveredAt: server.lastDiscoveredAt ?? discoveredAt
  }));
  const tools = [...input.tools];
  return {
    gatewayStatus: buildMcpGatewayStatusFromCatalog(servers, tools),
    servers,
    tools
  };
}

function buildMcpCapabilities(gatewayStatus: McpGatewayStatus, tools: readonly McpTool[]): Capability[] {
  return [
    {
      id: "mcp-gateway",
      kind: "MCP_SERVER" as const,
      displayName: "Space MCP Gateway",
      status: gatewayStatus.status,
      statusReason: gatewayStatus.statusReason,
      requiresApproval: true
    },
    ...tools.map((tool) => ({
      id: tool.id,
      kind: "MCP_TOOL" as const,
      displayName: tool.name,
      status: tool.status,
      statusReason: tool.statusReason,
      requiresApproval: tool.approvalRequired
    }))
  ];
}

export function replaceMcpCapabilities(
  capabilities: readonly Capability[],
  gatewayStatus: McpGatewayStatus,
  tools: readonly McpTool[]
): Capability[] {
  return [
    ...capabilities.filter((capability) => capability.kind !== "MCP_SERVER" && capability.kind !== "MCP_TOOL"),
    ...buildMcpCapabilities(gatewayStatus, tools)
  ];
}

function buildMcpConfigHash(config: McpServerConfig): string {
  return hashMcpSchema({
    id: config.id,
    displayName: config.displayName,
    transport: config.transport,
    command: config.command ?? null,
    args: config.args,
    url: config.url ?? null,
    enabled: config.enabled
  });
}

function buildMcpMetadataHash(id: string): string {
  return `sha256:${createHash("sha256").update(`space-mcp-metadata:${id}`).digest("hex")}`;
}

function withSpaceMcpMetadata(configuredServers: readonly McpServer[], configuredServerIds: ReadonlySet<string>): McpServer[] {
  if (!configuredServerIds.has("space-readonly")) {
    return [...configuredServers];
  }
  const serversById = new Map(configuredServers.map((server) => [server.id, server]));
  for (const metadata of spaceDefaultMcpMetadata) {
    if (serversById.has(metadata.id)) continue;
    serversById.set(metadata.id, {
      ...metadata,
      status: "DISABLED",
      statusReason: "Space Codex MCP metadata is visible for operator context only; execution requires discovery smoke, schema allowlist, and approval policy.",
      schemaVersion: mcpTargetSpecVersion,
      configHash: buildMcpMetadataHash(metadata.id),
      toolCount: 0,
      lastDiscoveredAt: null
    });
  }
  return [...serversById.values()];
}

function buildMcpCatalog(options: Pick<StaticCatalogOptions, "mcpServerConfigs" | "mcpConfigError">): {
  mcpGatewayStatus: McpGatewayStatus;
  mcpServers: McpServer[];
  mcpTools: McpTool[];
} {
  const configError = options.mcpConfigError?.trim();
  if (configError) {
    const mcpServers: McpServer[] = [
      {
        id: "mcp-gateway",
        displayName: "Space MCP Gateway",
        transport: "stdio",
        status: "ERROR",
        statusReason: "MCP server config is invalid; discovery and tool execution are disabled.",
        schemaVersion: mcpTargetSpecVersion,
        configHash: "invalid-config",
        toolCount: 0,
        lastDiscoveredAt: null
      }
    ];
    return {
      mcpServers,
      mcpTools: [],
      mcpGatewayStatus: {
        id: "mcp-gateway",
        status: "ERROR",
        statusReason: "MCP server config is invalid; discovery and tool execution are disabled.",
        targetSpecVersion: mcpTargetSpecVersion,
        approvalMode: "DISABLED",
        serverCount: mcpServers.length,
        toolCount: 0,
        lastDiscoveryAt: null
      }
    };
  }

  const configuredServers = options.mcpServerConfigs ?? [];
  if (configuredServers.length === 0) {
    const mcpServers: McpServer[] = [
      {
        id: "mcp-gateway",
        displayName: "Space MCP Gateway",
        transport: "stdio",
        status: "DISABLED",
        statusReason: "Gateway registry exists, but no MCP server has passed discovery smoke.",
        schemaVersion: mcpTargetSpecVersion,
        configHash: "unconfigured",
        toolCount: 0,
        lastDiscoveredAt: null
      }
    ];
    return {
      mcpServers,
      mcpTools: [],
      mcpGatewayStatus: {
        id: "mcp-gateway",
        status: "DISABLED",
        statusReason: "MCP discovery and tool execution are disabled until explicit server config, schema capture, and allowlist smoke pass.",
        targetSpecVersion: mcpTargetSpecVersion,
        approvalMode: "DISABLED",
        serverCount: mcpServers.length,
        toolCount: 0,
        lastDiscoveryAt: null
      }
    };
  }

  const configuredMcpServers: McpServer[] = configuredServers.map((config) => ({
    id: config.id,
    displayName: config.displayName,
    transport: config.transport,
    status: "DISABLED",
    statusReason: "MCP server config is loaded, but discovery smoke has not run.",
    schemaVersion: mcpTargetSpecVersion,
    configHash: buildMcpConfigHash(config),
    toolCount: 0,
    lastDiscoveredAt: null
  }));
  const mcpServers = withSpaceMcpMetadata(
    configuredMcpServers,
    new Set(configuredServers.map((config) => config.id))
  );
  return {
    mcpServers,
    mcpTools: [],
    mcpGatewayStatus: {
      id: "mcp-gateway",
      status: "DISABLED",
      statusReason: `${mcpServers.length} MCP server config(s) loaded, but discovery and tool execution are disabled until smoke and approvals pass.`,
      targetSpecVersion: mcpTargetSpecVersion,
      approvalMode: "DISABLED",
      serverCount: mcpServers.length,
      toolCount: 0,
      lastDiscoveryAt: null
    }
  };
}

const defaultCodexSkillRoots = [`${SPACE_AGENT_HOME}/.codex/skills`];
const defaultCodexPluginSkillRoots = [`${SPACE_AGENT_HOME}/.codex/plugins/cache/personal`];
const codexSkillBodyMaxLength = 18_000;
const codexSkillSearchMaxDepth = 8;
const legacySpaceHostNamePattern = new RegExp(`${"vm"}${"207"}`, "gi");
const legacySpaceHostAddressPattern = new RegExp(`192\\.0\\.2\\.${"207"}`, "g");

function redactSpaceHostReference(value: string): string {
  return value.replace(legacySpaceHostNamePattern, "Space host").replace(legacySpaceHostAddressPattern, "Space host");
}

function safeSkillId(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9:_-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^[-:]+|[-:]+$/g, "")
      .slice(0, 160) || "codex-skill"
  );
}

function titleFromSkillId(value: string): string {
  return value
    .split(/[-_:]+/)
    .filter(Boolean)
    .map((part) => `${part[0]?.toUpperCase() ?? ""}${part.slice(1)}`)
    .join(" ");
}

export function parseSkillFrontmatter(markdown: string): Record<string, string> {
  if (!markdown.startsWith("---")) return {};
  const end = markdown.indexOf("\n---", 3);
  if (end < 0) return {};
  const frontmatter = markdown.slice(3, end).split(/\r?\n/);
  const parsed: Record<string, string> = {};
  for (const line of frontmatter) {
    const separator = line.indexOf(":");
    if (separator <= 0) continue;
    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim().replace(/^["']|["']$/g, "");
    if (key) parsed[key] = value;
  }
  return parsed;
}

function collectSkillMarkdownFiles(root: string, depth = 0): string[] {
  if (depth > codexSkillSearchMaxDepth || !existsSync(root)) return [];
  let rootStat;
  try {
    rootStat = statSync(root);
  } catch {
    return [];
  }
  if (rootStat.isFile()) {
    return basename(root) === "SKILL.md" ? [root] : [];
  }
  if (!rootStat.isDirectory()) return [];

  const files: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(root);
  } catch {
    return [];
  }
  for (const entry of entries.sort()) {
    if (entry === "node_modules" || entry === ".git") continue;
    files.push(...collectSkillMarkdownFiles(join(root, entry), depth + 1));
  }
  return files;
}

function pluginPrefixForSkill(root: string, filePath: string): string | null {
  const relative = filePath.startsWith(root) ? filePath.slice(root.length).replace(/^\/+/, "") : filePath;
  const parts = relative.split("/").filter(Boolean);
  const skillsIndex = parts.indexOf("skills");
  if (skillsIndex > 0) {
    return safeSkillId(parts.slice(0, skillsIndex).filter((part) => !/^\d+\.\d+\.\d+/.test(part)).join(":"));
  }
  return null;
}

function buildCodexFilesystemSkill(filePath: string, idPrefix: string | null): Skill | null {
  let markdown: string;
  try {
    markdown = readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
  const metadata = parseSkillFrontmatter(markdown);
  const folderName = basename(filePath === "SKILL.md" ? filePath : filePath.split("/").slice(-2, -1)[0] ?? "codex-skill");
  const baseId = safeSkillId(metadata.name || folderName);
  const id = idPrefix ? safeSkillId(`${idPrefix}:${baseId}`) : baseId;
  const displayName = redactSpaceHostReference(
    redactMemoryText(metadata.name ? titleFromSkillId(metadata.name) : titleFromSkillId(baseId))
  ).slice(0, 160);
  const triggerDescription = redactSpaceHostReference(
    redactMemoryText(metadata.description || `Use the ${displayName} Codex skill when its trigger applies.`)
  ).slice(0, 500);
  const body = redactSpaceHostReference(redactMemoryText(markdown)).slice(0, codexSkillBodyMaxLength);
  const normalized = normalizeSkillProposalInput({
    displayName,
    version: "filesystem",
    triggerDescription,
    body,
    allowedTools: []
  });
  return {
    id,
    ...normalized,
    status: "VERIFIED",
    statusReason: "Read-only Codex skill discovered from the shared Space skill registry.",
    contentHash: hashSkillProposal(normalized),
    source: "CODEX_SKILL",
    createdAt: null,
    updatedAt: null
  };
}

function discoverCodexFilesystemSkills(options: StaticCatalogOptions): Skill[] {
  const skillsById = new Map<string, Skill>();
  const coreRoots = options.codexSkillRoots ?? defaultCodexSkillRoots;
  for (const root of coreRoots) {
    for (const filePath of collectSkillMarkdownFiles(root)) {
      const skill = buildCodexFilesystemSkill(filePath, null);
      if (skill && !skillsById.has(skill.id)) skillsById.set(skill.id, skill);
    }
  }

  const pluginRoots = options.codexPluginSkillRoots ?? defaultCodexPluginSkillRoots;
  for (const root of pluginRoots) {
    for (const filePath of collectSkillMarkdownFiles(root)) {
      const skill = buildCodexFilesystemSkill(filePath, pluginPrefixForSkill(root, filePath));
      if (skill && !skillsById.has(skill.id)) skillsById.set(skill.id, skill);
    }
  }
  return [...skillsById.values()].sort((left, right) => left.id.localeCompare(right.id));
}

export function createStaticCatalog(options: StaticCatalogOptions = {}) {
  const codexConfigured = options.codexLbConfigured === true;

  const providers: Provider[] = [
    {
      id: "codex-lb",
      displayName: "Space Gateway",
      type: "SPACE_GATEWAY",
      status: "DISABLED",
      statusReason: codexConfigured
        ? "Space Gateway config is present, but Space keeps the provider disabled until an explicit credential smoke passes."
        : "Dedicated Space Gateway key has not been verified yet.",
      healthCheckedAt: null,
      maskedKeyPrefix: null,
      // codex-lb (and its :2458 route proxy) is retired; the provider id stays for existing references.
      baseUrl: options.codexLbBaseUrl ?? "http://127.0.0.1:4920/v1",
      routeProfile: "custom",
      backingProviderId: null,
      credentialRef: null,
      isBuiltIn: true
    },
    {
      id: "openai",
      displayName: "OpenAI",
      type: "OPENAI",
      status: "DISABLED",
      statusReason: "OpenAI direct route remains disabled until an explicit Space credential/config smoke passes.",
      healthCheckedAt: null,
      maskedKeyPrefix: null,
      baseUrl: "https://api.openai.com/v1",
      routeProfile: "openai-direct",
      backingProviderId: "openai",
      credentialRef: null,
      isBuiltIn: true
    },
    {
      id: "anthropic",
      displayName: "Anthropic",
      type: "ANTHROPIC",
      status: "DISABLED",
      statusReason: "Provider adapter exists only as a fail-closed placeholder until credentials pass smoke.",
      healthCheckedAt: null,
      maskedKeyPrefix: null,
      baseUrl: null,
      routeProfile: "custom",
      backingProviderId: null,
      credentialRef: null,
      isBuiltIn: false
    },
    {
      id: "local",
      displayName: "Local Models",
      type: "LOCAL",
      status: "DISABLED",
      statusReason: "No local model runtime has been verified for Space.",
      healthCheckedAt: null,
      maskedKeyPrefix: null,
      baseUrl: null,
      routeProfile: "custom",
      backingProviderId: null,
      credentialRef: null,
      isBuiltIn: false
    }
  ];

  const models: Model[] = [];

  const mcpCatalog = buildMcpCatalog(options);

  const planningSkill = normalizeSkillProposalInput({
    displayName: "Planning",
    version: "0.1.0",
    triggerDescription: "Break large work into verifiable slices.",
    body: "Plan work as small, verifiable implementation slices with tests and rollback notes.",
    allowedTools: []
  });
  const browserProofSkill = normalizeSkillProposalInput({
    displayName: "Browser Proof",
    version: "0.1.0",
    triggerDescription: "Requires Playwright pool integration and browser artifacts.",
    body: "Collect screenshot, DOM, console and network evidence for browser-facing work after browser workers are enabled.",
    allowedTools: ["browser.captureScreenshot", "browser.collectConsole"]
  });

  const skills: Skill[] = [
    {
      id: "planning",
      ...planningSkill,
      status: "VERIFIED",
      statusReason: "Static Space bootstrap skill.",
      contentHash: hashSkillProposal(planningSkill),
      source: "STATIC",
      createdAt: null,
      updatedAt: null
    },
    {
      id: "browser-proof",
      ...browserProofSkill,
      status: "DISABLED",
      statusReason: "Requires Playwright pool integration and browser artifacts.",
      contentHash: hashSkillProposal(browserProofSkill),
      source: "STATIC",
      createdAt: null,
      updatedAt: null
    },
    ...discoverCodexFilesystemSkills(options)
  ];

  const capabilities: Capability[] = [
    ...providers.map((provider) => ({
      id: provider.id,
      kind: "PROVIDER" as const,
      displayName: provider.displayName,
      status: provider.status,
      statusReason: provider.statusReason,
      requiresApproval: false
    })),
    ...buildMcpCapabilities(mcpCatalog.mcpGatewayStatus, mcpCatalog.mcpTools),
    {
      id: "memory-registry",
      kind: "MEMORY_SCOPE",
      displayName: "Space Memory Registry",
      status: "VERIFIED",
      statusReason: "Explicit saves and keyword fallback search are enabled; embeddings are pending.",
      requiresApproval: false
    },
    {
      id: "browser-pool",
      kind: "BROWSER_POOL",
      displayName: "Playwright Browser Pool",
      status: "DISABLED",
      statusReason: "Browser workers are blocked until dedicated storage and browser install are complete.",
      requiresApproval: false
    }
  ];

  return { providers, models, capabilities, ...mcpCatalog, skills };
}

interface InMemoryClipboardRecord {
  ownerUserId: string;
  contentHash: string;
  sequence: number;
  item: ClipboardItem;
}

interface InMemoryTaskItemRecord {
  ownerUserId: string;
  contentHash: string;
  sequence: number;
  item: TaskItem;
  webhookTokenHash?: string;
  webhookSecretSealed?: string;
  /** Delivery id -> received at (class B, pruned with the runs). */
  webhookDeliveries?: Map<string, string>;
}

interface InMemoryUserLinkRecord {
  ownerUserId: string;
  item: UserLink;
}

export const defaultUserLinks: Array<Omit<UserLink, "id" | "sortOrder" | "createdAt" | "updatedAt">> = [];

const inMemoryAuditChainGenesisHash = "0".repeat(64);

function inMemoryAuditChainCanonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => inMemoryAuditChainCanonicalJson(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const body = keys
    .map((key) => `${JSON.stringify(key)}:${inMemoryAuditChainCanonicalJson(record[key])}`)
    .join(",");
  return `{${body}}`;
}

function inMemoryAuditChainHash(input: {
  seq: number;
  createdAt: string;
  action: string;
  actor: string;
  targetType: string;
  targetId: string | null;
  metadata: Record<string, unknown>;
  prevHash: string;
}): string {
  const serialized = [
    String(input.seq),
    input.createdAt,
    input.action,
    input.actor,
    input.targetType,
    input.targetId ?? "",
    inMemoryAuditChainCanonicalJson(input.metadata),
    input.prevHash
  ].join("\n");
  return createHash("sha256").update(serialized, "utf8").digest("hex");
}

export interface ListTraceRecordsOptions {
  /** Maximum rows per record kind (1-500, default 100). */
  limit?: number;
  /** Event lookback window in days (1-90, default 14). */
  sinceDays?: number;
}

export interface TraceRecords {
  events: Event[];
  auditEvents: AuditEvent[];
  workflows: WorkflowRun[];
  /** Space-native agent runs whose workflow appears in the trace's events or workflows, then the background
   * continuations of those runs (they keep their own trace; `continuationOf` names the run they continue). */
  agentRuns?: Array<Pick<SpaceAgentRunRecord, "runId" | "workflowId" | "status" | "errorCode" | "createdAt" | "completedAt"> &
    { continuationOf?: string | null }>;
  /** Room Agent missions and task runs created under the trace: ids, status and error code only. */
  roomAgentMissions?: TraceRoomAgentMission[];
  roomAgentTaskRuns?: TraceRoomAgentTaskRun[];
  /** CLI sessions allocated under the trace, with their logical task and revision. */
  cliSessions?: TraceCliSession[];
  /** Space Gateway request log rows whose request id is the trace (a Space caller's x-request-id). */
  gatewayRequests?: Array<{ provider: string; model: string; status: string; errorCode: string | null; latencyMs: number | null; requestedAt: string;
    cliSessionId?: string | null }>;
}

export interface TraceCliSession {
  sessionId: string; paneId: string; roomId: string; runtimeId: string; cliTaskId: string | null; cliTaskRevisionId: string | null;
  launchMode: string; status: string; startedAt: string; endedAt: string | null;
}

export interface TraceRoomAgentMission {
  missionId: string; roomId: string; status: string; errorCode: string | null; queuedAt: string; completedAt: string | null;
}
export interface TraceRoomAgentTaskRun extends TraceRoomAgentMission { runId: string }

/** Background continuation generations the trace lookup follows from one run. */
export const traceContinuationGenerations = 50;

/** Workflow ids a trace names, from its workflow rows and its events (column or payload). */
export function traceWorkflowIds(records: Pick<TraceRecords, "events" | "workflows">): string[] {
  const ids = new Set<string>(records.workflows.map((workflow) => workflow.workflowId));
  for (const event of records.events) {
    const fromPayload = (event.payload as Record<string, unknown> | null | undefined)?.workflowId;
    for (const id of [event.workflowId, fromPayload]) if (typeof id === "string" && id) ids.add(id);
  }
  return [...ids];
}

export function traceRecordLimits(options: ListTraceRecordsOptions = {}): { limit: number; sinceDays: number } {
  const bounded = (value: number | undefined, fallback: number, max: number) =>
    Number.isInteger(value) && value! >= 1 ? Math.min(value!, max) : fallback;
  return { limit: bounded(options.limit, 100, 500), sinceDays: bounded(options.sinceDays, 14, 90) };
}

export class InMemorySpaceStore implements SpaceStore {
  readonly planExecutions = new InMemoryPlanExecutionRepository([], execution => {
    const record = this.clipboardItems.get(execution.planId);
    if (!record || record.ownerUserId !== execution.ownerUserId || record.item.source !== "PLAN")
      throw new SpaceConflictError("Managed PLAN is unavailable.");
    record.item = { ...record.item, ...managedPlanProjection(execution) };
  });
  private rooms = new Map<string, Room>();
  private panes = new Map<string, Pane>();
  private roomAgentPaneIds = new Map<string, string>();
  private roomAgentTranscriptClearedAt = new Map<string, string>();
  private roomAgentRequests = new Map<string, RoomAgentRequestRecord>();
  private roomAgentMissions = new Map<string, RoomAgentMissionRecord>();
  private roomAgentActions = new Map<string, RoomAgentActionRecord>();
  private roomAgentTaskRuns = new Map<string, RoomAgentTaskRunRecord>();
  /** Trace and error code of missions (by mission id) and task runs (by mission:step), as Postgres stores them. */
  private roomAgentTraces = new Map<string, { traceId: string | null; errorCode: string | null }>();
  /** Request trace that allocated each CLI session (explicit traces only). */
  private cliSessionTraces = new Map<string, string>();
  private roomAgentEnqueues = new Map<string, RoomAgentEnqueueRecord>();
  private roomAgentTurnOutcomes = new Map<string, import("@space/contracts").RoomAgentTurnOutcome>();
  private agentPaneBindings = new Map<string, AgentPaneBinding>();
  private agentPaneSessions = new Map<string, AgentPaneStoredSession>();
  private spaceAgentSessions = new Map<string, SpaceAgentSessionRecord>();
  private spaceAgentMessages = new Map<string, SpaceAgentMessageRecord>();
  private spaceAgentRuns = new Map<string, SpaceAgentRunRecord>();
  private paneCliSessions = new Map<string, PaneCliSession>();
  private paneCliTerminalControlLeases = new Map<string, PaneCliTerminalControlLease>();
  private cliTasks = new Map<string, CliTaskRecord>();
  private cliTaskRevisions = new Map<string, CliTaskRevisionRecord>();
  private hiddenPaneCliTaskIds = new Set<string>();
  private paneCliTranscriptChunks = new Map<string, PaneCliTranscriptChunk>();
  private paneCliTrimmedTerminalModes = new Map<string, string>();
  private paneCliCodexThreadOwnerships = new Map<string, PaneCliCodexThreadOwnership>();
  private codexCliTurnMarkers = new Map<string, CodexCliTurnMarkerRecord>();
  private paneBrowserSessions = new Map<string, PaneBrowserSession>();
  private readonly paneBrowserRoutes = new Map<string, FreelanceEgressRoute>();
  private browserControlLeases = new Map<string, BrowserControlLease>();
  private browserCaptureJobs = new Map<string, BrowserCaptureJob>();
  private browserCaptureSegments = new Map<string, BrowserCaptureSegment>();
  private browserHandoffRequests = new Map<string, BrowserHandoffRequest>();
  private workflows = new Map<string, WorkflowRun>();
  private turns = new Map<string, Turn>();
  private events: Event[] = [];
  private eventRelaySequences = new Map<string, string>();
  private lastEventRelaySequence = 0n;
  private auditEvents: AuditEvent[] = [];
  private codexAppServerHandshakeChecks: CodexAppServerHandshakeCheck[] = [];
  private codexAppServerTurnSmokeChecks: CodexAppServerTurnSmokeCheck[] = [];
  private users = new Map<string, AuthUser>();
  private googleAccounts = new Map<string, GoogleAccount>();
  private userPasswordHashes = new Map<string, string>();
  private userInvites = new Map<string, UserInvite & { tokenSha256: string }>();
  private disabledUsers = new Set<string>();
  private roomShares = new Map<string, RoomShare>();
  private paneOwners = new Map<string, string>();
  private userSettings = new Map<string, UserSettings>();
  private ownerSetup: {
    tokenHash: string | null;
    expiresAt: string | null;
    ownerUserId: string | null;
    onboardingVersion: number;
    onboardingCompletedAt: string | null;
    starterRoomId: string | null;
    envPasswordSha256?: string;
  } | null = null;
  private setupExecutionStates = new Map<string, SetupExecutionState>();
  private setupConnectionVerifications = new Map<string, SetupConnectionVerification>();
  private setupConnectionCheckRuns = new Map<string, SetupConnectionCheckRun>();
  private setupConnectionCheckEvents = new Map<string, SetupConnectionCheckEvent>();
  private publicWaitlistSignups = new Map<string, PublicWaitlistSignupInput>();
  private clipboardItems = new Map<string, InMemoryClipboardRecord>();
  private sharedChatMessages = new Map<string, SharedChatMessage>();
  private auditChainEntries = new Map<number, AuditChainEntry>();
  private clipboardSequence = 0;
  private taskItems = new Map<string, InMemoryTaskItemRecord>();
  private taskRuns: Array<Omit<TaskRun, "roomName" | "paneName" | "steps"> & { ownerUserId: string }> = [];
  /** Runs whose last report was their pane's turn end or a progress report (settleTaskRuns: SUCCEEDED, not NO_REPORT). */
  private turnEndedRuns = new Set<string>();
  private taskSequence = 0;
  private userLinks = new Map<string, InMemoryUserLinkRecord>();
  private initializedUserLinkLibraries = new Set<string>();
  private userStarterRoomInitialized = new Set<string>();
  private providers: Provider[];
  private providerSettings: ProviderSettings;
  private codexCliModeDefaults: CodexCliModeDefaults | null = null;
  private cliRuntimeSettings = new Map<CliToggleRuntimeId, CliRuntimeSetting>();
  private cliAccountProfiles = new Map<CliToggleRuntimeId, Map<string, CliAccountProfile>>();
  private toolRoutingState = defaultToolRoutingState();
  private agentToolAssignments = new Map<string, AgentToolAssignment>();
  private adminOperationRuns = new Map<string, AdminOperationRun>();
  private cliMaintenanceEvents = new Map<string, CliMaintenanceEvent>();
  private cliMaintenanceAuthHandoffs = new Map<string, CliMaintenanceAuthHandoff>();
  private sourceControlConnections = new Map<SourceControlProvider, SourceControlConnectionRecord>();
  private releasePreviews = new Map<string, ReleasePreviewRecord>();
  private readonly cliRuntimeSettingsDefaultUpdatedAt = nowIso();
  private readonly managedBox: boolean;
  private codexCliModeDefaultsRuntimeInitialized = false;
  private providerValidations = new Map<string, ProviderValidationResult[]>();
  private models: Model[];
  private capabilities: Capability[];
  private mcpGatewayStatus: McpGatewayStatus;
  private mcpServers: McpServer[];
  private mcpTools: McpTool[];
  private mcpDiscoverySmokeChecks: McpDiscoverySmokeCheck[] = [];
  private memoryEmbeddingSmokeChecks: MemoryEmbeddingSmokeCheck[] = [];
  private skills: Skill[];
  private importCandidates: ImportCandidate[] = [];
  private memoryEntries: MemoryEntry[] = [];
  /** memory record id -> the model that embedded it (vectors themselves are not kept in memory). */
  private memoryEmbeddingModels = new Map<string, string>();
  private memoryCacheLinks = new Map<string, MemoryCacheLink>();
  private memoryIssueStates = new Map<string, MemoryIssueState>();
  private memoryConsolidationRuns = new Map<string, MemoryConsolidationRun>();
  private memoryConsolidationFindings = new Map<string, MemoryConsolidationFinding>();
  private memoryConsolidationOperations = new Map<string, MemoryConsolidationOperation>();
  private memoryCommandIdempotency = new Map<string, MemoryCommandIdempotency>();
  private memoryChangeSets: MemoryChangeSet[] = [];
  private artifacts: Artifact[] = [];
  private reviewDecisions: ReviewDecision[] = [];
  private reviewChecks: ReviewCheck[] = [];
  private reviewDiffs: ReviewDiffSummary[] = [];
  private swarmTasks: SwarmTask[] = [];
  private swarmLocks: SwarmLock[] = [];
  private swarmMessages: SwarmMessage[] = [];
  private swarmReconciles: SwarmReconcile[] = [];

  constructor(options: StaticCatalogOptions = {}) {
    this.managedBox = options.managedBox === true;
    const catalog = createStaticCatalog(options);
    this.providers = catalog.providers;
    this.models = catalog.models;
    this.mcpGatewayStatus = catalog.mcpGatewayStatus;
    this.mcpServers = catalog.mcpServers;
    this.mcpTools = catalog.mcpTools;
    this.skills = catalog.skills;
    this.capabilities = catalog.capabilities;
    this.providerSettings = providerSettingsSchema.parse({
      defaultProviderId,
      titleGenerationModelId: null,
      titleGenerationReasoningEffort: defaultTitleGenerationReasoningEffort,
      updatedAt: nowIso()
    });
  }

  snapshot(): SpaceStoreSnapshot {
    const snapshotTimestamp = nowIso();
    for (const [leaseId, lease] of this.paneCliTerminalControlLeases) {
      if (lease.status !== "ACTIVE" || lease.expiresAt > snapshotTimestamp) continue;
      this.paneCliTerminalControlLeases.set(leaseId, paneCliTerminalControlLeaseSchema.parse({
        ...lease,
        status: "EXPIRED",
        releasedAt: lease.releasedAt ?? snapshotTimestamp
      }));
    }
    return {
      rooms: this.listRooms(),
      panes: [...this.panes.values()],
      managedPlanExecutions: this.planExecutions.snapshot(),
      clipboardItems: [...this.clipboardItems.values()].map((record) => ({
        ownerUserId: record.ownerUserId,
        item: { ...record.item }
      })),
      taskItems: [...this.taskItems.values()].map((record) => ({
        ownerUserId: record.ownerUserId,
        item: { ...record.item }
      })),
      userLinks: [...this.userLinks.values()].map((record) => ({
        ownerUserId: record.ownerUserId,
        item: { ...record.item }
      })),
      roomAgentRequests: [...this.roomAgentRequests.values()],
      roomAgentMissions: [...this.roomAgentMissions.values()],
      roomAgentActions: [...this.roomAgentActions.values()],
      roomAgentTaskRuns: [...this.roomAgentTaskRuns.values()],
      agentPaneBindings: [...this.agentPaneBindings.values()],
      agentPaneSessions: [...this.agentPaneSessions.values()],
      spaceAgentSessions: [...this.spaceAgentSessions.values()],
      spaceAgentMessages: [...this.spaceAgentMessages.values()],
      spaceAgentRuns: [...this.spaceAgentRuns.values()],
      paneCliSessions: [...this.paneCliSessions.values()],
      paneCliTerminalControlLeases: [...this.paneCliTerminalControlLeases.values()],
      cliTasks: [...this.cliTasks.values()],
      cliTaskRevisions: [...this.cliTaskRevisions.values()],
      paneCliTranscriptChunks: [...this.paneCliTranscriptChunks.values()],
      paneCliCodexThreadOwnerships: [...this.paneCliCodexThreadOwnerships.values()],
      workflows: [...this.workflows.values()],
      turns: this.listTurns(),
      events: [...this.events],
      auditEvents: [...this.auditEvents],
      codexAppServerHandshakeChecks: [...this.codexAppServerHandshakeChecks],
      codexAppServerTurnSmokeChecks: [...this.codexAppServerTurnSmokeChecks],
      providers: [...this.providers],
      providerSettings: this.providerSettings,
      codexCliModeDefaults: this.codexCliModeDefaults,
      cliRuntimeSettings: this.listCliRuntimeSettings(),
      agentToolAssignments: this.listAgentToolAssignments(),
      adminOperationRuns: this.listAdminOperationRuns(),
      cliMaintenanceEvents: [...this.cliMaintenanceEvents.values()]
        .sort((left, right) => left.sequence - right.sequence || left.id.localeCompare(right.id)),
      cliMaintenanceAuthHandoffs: [...this.cliMaintenanceAuthHandoffs.values()]
        .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id)),
      sourceControlConnections: this.listSourceControlConnections(),
      releasePreviews: [...this.releasePreviews.values()],
      models: [...this.models],
      capabilities: [...this.capabilities],
      mcpGatewayStatus: this.mcpGatewayStatus,
      mcpServers: [...this.mcpServers],
      mcpTools: [...this.mcpTools],
      mcpDiscoverySmokeChecks: [...this.mcpDiscoverySmokeChecks],
      memoryEmbeddingSmokeChecks: [...this.memoryEmbeddingSmokeChecks],
      skills: [...this.skills],
      memoryEntries: [...this.memoryEntries],
      memoryCacheLinks: [...this.memoryCacheLinks.values()],
      memoryIssueStates: [...this.memoryIssueStates.values()],
      memoryConsolidationRuns: [...this.memoryConsolidationRuns.values()],
      memoryConsolidationFindings: [...this.memoryConsolidationFindings.values()],
      memoryConsolidationOperations: [...this.memoryConsolidationOperations.values()],
      memoryCommandIdempotency: [...this.memoryCommandIdempotency.values()],
      memoryChangeSets: [...this.memoryChangeSets],
      artifacts: [...this.artifacts],
      reviewDecisions: [...this.reviewDecisions],
      reviewChecks: [...this.reviewChecks],
      reviewDiffs: [...this.reviewDiffs],
      swarmTasks: [...this.swarmTasks],
      swarmLocks: [...this.swarmLocks],
      swarmMessages: [...this.swarmMessages],
      swarmReconciles: [...this.swarmReconciles]
    };
  }

  getControlActor(userId: string, verifiedEmail?: string): AuthUser | null { return this.users.get(userId) ?? (verifiedEmail ? [...this.users.values()].find(user => user.email.toLowerCase() === verifiedEmail.toLowerCase()) : null) ?? null; }

  upsertUser(user: AuthUser): AuthUser {
    const existing = [...this.users.values()].find((candidate) => candidate.email.toLowerCase() === user.email.toLowerCase());
    // Session upserts must not erase or overwrite the registry's primary mirror.
    const persisted = existing ? { ...user, id: existing.id, googleId: existing.googleId, avatarUrl: existing.avatarUrl } : user;
    this.users.set(persisted.id, persisted);
    return persisted;
  }

  listGoogleAccounts(userId: string): GoogleAccount[] {
    return [...this.googleAccounts.values()].filter(account => account.ownerUserId === userId)
      .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      .map(account => ({ ...account }));
  }

  linkGoogleAccount(userId: string, identity: VerifiedGoogleIdentity): GoogleAccount {
    const user = this.users.get(userId);
    if (!user) throw new SpaceNotFoundError("User not found.");
    const existing = [...this.googleAccounts.values()].find(account => account.googleSub === identity.sub);
    const legacyOwner = [...this.users.values()].find(candidate => candidate.googleId === identity.sub);
    if ((existing && existing.ownerUserId !== userId) || (legacyOwner && legacyOwner.id !== userId)) {
      throw new SpaceConflictError("This Google account is already linked to another Space user.");
    }
    // Match the database migration for legacy fixtures loaded into the memory store.
    if (user.googleId && !this.listGoogleAccounts(userId).some(account => account.googleSub === user.googleId)) {
      const now = new Date().toISOString();
      const legacy: GoogleAccount = { id: makeSpaceId("google_account"), ownerUserId: userId, googleSub: user.googleId,
        email: user.email, displayName: null, avatarUrl: user.avatarUrl ?? null, isPrimary: true, createdAt: now, updatedAt: now };
      this.googleAccounts.set(legacy.id, legacy);
    }
    const current = [...this.googleAccounts.values()].find(account => account.googleSub === identity.sub);
    const now = new Date().toISOString();
    const account: GoogleAccount = {
      id: current?.id ?? makeSpaceId("google_account"), ownerUserId: userId, googleSub: identity.sub,
      email: identity.email, displayName: identity.name ?? current?.displayName ?? null,
      avatarUrl: identity.picture ?? current?.avatarUrl ?? null,
      isPrimary: current?.isPrimary ?? this.listGoogleAccounts(userId).length === 0,
      createdAt: current?.createdAt ?? now, updatedAt: now
    };
    this.googleAccounts.set(account.id, account);
    if (account.isPrimary) this.users.set(userId, { ...user, googleId: account.googleSub, avatarUrl: account.avatarUrl ?? user.avatarUrl });
    return { ...account };
  }

  setPrimaryGoogleAccount(userId: string, accountId: string): GoogleAccount {
    const account = this.googleAccounts.get(accountId);
    if (!account || account.ownerUserId !== userId) throw new SpaceNotFoundError("Google account not found.");
    for (const current of this.googleAccounts.values()) if (current.ownerUserId === userId) current.isPrimary = current.id === accountId;
    account.updatedAt = new Date().toISOString();
    this.users.set(userId, { ...this.users.get(userId)!, googleId: account.googleSub, avatarUrl: account.avatarUrl });
    return { ...account };
  }

  removeGoogleAccount(userId: string, accountId: string, hasAlternativeLogin: boolean): void {
    const account = this.googleAccounts.get(accountId);
    if (!account || account.ownerUserId !== userId) throw new SpaceNotFoundError("Google account not found.");
    const remaining = this.listGoogleAccounts(userId).filter(current => current.id !== accountId);
    if (!remaining.length && !hasAlternativeLogin) throw new SpaceConflictError("Cannot remove the last usable login method. Set up another login first.");
    this.googleAccounts.delete(accountId);
    if (account.isPrimary) {
      if (remaining[0]) this.setPrimaryGoogleAccount(userId, remaining[0].id);
      else this.users.set(userId, { ...this.users.get(userId)!, googleId: null });
    }
  }

  getUserByGoogleId(googleId: string): AuthUser | null {
    const account = [...this.googleAccounts.values()].find(account => account.googleSub === googleId);
    return (account ? this.users.get(account.ownerUserId) : [...this.users.values()].find(user => user.googleId === googleId)) ?? null;
  }

  updateUserGoogleInfo(userId: string, googleId: string, avatarUrl?: string, email?: string): void {
    const user = this.users.get(userId);
    if (!user) throw new SpaceNotFoundError("User not found.");
    this.linkGoogleAccount(userId, { sub: googleId, email: email ?? user.email, picture: avatarUrl });
  }

  unlinkGoogleAccount(userId: string): void {
    const primary = this.listGoogleAccounts(userId).find(account => account.isPrimary);
    if (primary) this.removeGoogleAccount(userId, primary.id, this.getOwnerCredentials()?.user.id === userId);
  }

  getUserSettings(userId: string): UserSettings {
    return this.userSettings.get(userId) ?? defaultUserSettings;
  }

  updateUserSettings(userId: string, input: UpdateUserSettingsInput): UserSettings {
    const current = this.getUserSettings(userId);
    const updated: UserSettings = userSettingsSchema.parse({
      ...current,
      ...input,
      dateTime: mergeDateTimeSettings(current.dateTime, input.dateTime),
      voice: {
        ...current.voice,
        ...(input.voice ?? {})
      },
      keyboardAutocorrect: {
        ...current.keyboardAutocorrect,
        ...(input.keyboardAutocorrect ?? {})
      },
      livePane: {
        ...current.livePane,
        ...(input.livePane ?? {})
      },
      desktopWidgets: input.desktopWidgets !== undefined
        ? { ...(current.desktopWidgets ?? {}), ...input.desktopWidgets }
        : current.desktopWidgets,
      roomExtraEmptySlots: input.roomExtraEmptySlots !== undefined
        ? { ...(current.roomExtraEmptySlots ?? {}), ...input.roomExtraEmptySlots }
        : current.roomExtraEmptySlots,
      roomWorktreeOverrides: input.roomWorktreeOverrides !== undefined
        ? { ...(current.roomWorktreeOverrides ?? {}), ...input.roomWorktreeOverrides }
        : current.roomWorktreeOverrides,
      osk: input.osk !== undefined
        ? { ...(current.osk ?? {}), ...input.osk }
        : current.osk,
      accountFilters: input.accountFilters !== undefined
        ? { ...(current.accountFilters ?? {}), ...input.accountFilters }
        : current.accountFilters,
      railVisibility: input.railVisibility !== undefined
        ? { ...(current.railVisibility ?? {}), ...input.railVisibility }
        : current.railVisibility,
      updatedAt: nowIso()
    });
    this.userSettings.set(userId, updated);
    return updated;
  }

  initializeOwnerSetup(input: InitializeOwnerSetupInput): OwnerSetupStatus {
    if (!/^[a-f0-9]{64}$/.test(input.tokenHash)) {
      throw new Error("Owner setup token hash must be a SHA-256 hex digest.");
    }
    if (!Number.isFinite(Date.parse(input.expiresAt))) {
      throw new Error("Owner setup expiry must be an ISO timestamp.");
    }
    if (!this.ownerSetup) {
      this.ownerSetup = {
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
        ownerUserId: null,
        onboardingVersion: currentSetupOnboardingVersion,
        onboardingCompletedAt: null,
        starterRoomId: null
      };
    } else if (!this.ownerSetup.ownerUserId) {
      this.ownerSetup = { ...this.ownerSetup, tokenHash: input.tokenHash, expiresAt: input.expiresAt };
    }
    return this.getOwnerSetupStatus();
  }

  getOwnerSetupStatus(): OwnerSetupStatus {
    return {
      setupRequired: !this.ownerSetup?.ownerUserId,
      expiresAt: this.ownerSetup?.ownerUserId ? null : this.ownerSetup?.expiresAt ?? null
    };
  }

  claimOwnerSetup(input: ClaimOwnerSetupInput): OwnerSetupClaimResult {
    if (this.ownerSetup?.ownerUserId) {
      throw new SpaceConflictError("SpaceApp owner setup is already claimed.");
    }
    if (!this.ownerSetup || this.ownerSetup.tokenHash !== input.tokenHash) {
      throw new SpaceConflictError("The SpaceApp setup token is not valid.");
    }
    if (Date.parse(input.now) >= Date.parse(this.ownerSetup.expiresAt ?? "")) {
      throw new SpaceConflictError("The SpaceApp setup token has expired.");
    }
    const owner = authUserSchema.parse({
      id: "user:owner",
      email: input.email,
      role: "ADMIN"
    });
    const starterRoom = this.createRoom(
      {
        name: "Getting Started",
        description: "SpaceApp setup and connection workspace.",
        initialPaneCount: 0,
        projectPath: SPACE_INSTALL_ROOT
      },
      makeSpaceId("trace"),
      owner.id
    );
    this.userStarterRoomInitialized.add(owner.id);
    // The starter room opens with its CLI pane already in place so the owner's first visit lands on a working agent.
    this.createPanes(
      [
        {
          roomId: starterRoom.id,
          ...starterPaneFor(this.managedBox),
          mode: "TERMINAL",
          cwd: SPACE_INSTALL_ROOT
        }
      ],
      makeSpaceId("trace")
    );
    this.users.set(owner.id, owner);
    this.userPasswordHashes.set(owner.id, input.passwordHash);
    this.ownerSetup = {
      tokenHash: null,
      expiresAt: null,
      ownerUserId: owner.id,
      onboardingVersion: currentSetupOnboardingVersion,
      // A box's first setup is built on OpenCode's free model, which a box never runs: the provisioner's claim completes it.
      onboardingCompletedAt: this.managedBox ? isoDateTimeSchema.parse(input.now) : null,
      starterRoomId: starterRoom.id
    };
    return { user: owner, onboarding: this.getOwnerOnboarding() };
  }

  getOwnerOnboarding(): SetupOnboarding {
    if (!this.ownerSetup?.ownerUserId) {
      throw new SpaceConflictError("SpaceApp owner setup has not been claimed.");
    }
    return {
      onboardingVersion: this.ownerSetup.onboardingVersion,
      isComplete: this.ownerSetup.onboardingCompletedAt !== null || this.managedBox,
      completedAt: this.ownerSetup.onboardingCompletedAt,
      starterRoomId: this.ownerSetup.starterRoomId
    };
  }

  ensureOwnerStarterRoom(traceId = makeSpaceId("trace")): { room: Room; onboarding: SetupOnboarding } {
    if (!this.ownerSetup?.ownerUserId) {
      throw new SpaceConflictError("SpaceApp owner setup has not been claimed.");
    }
    const existing = this.ownerSetup.starterRoomId
      ? this.rooms.get(this.ownerSetup.starterRoomId)
      : null;
    const room = existing ?? this.createRoom(
      {
        name: "Getting Started",
        description: "SpaceApp setup and connection workspace.",
        initialPaneCount: 0,
        projectPath: SPACE_INSTALL_ROOT
      },
      traceId
    );
    if (!existing) {
      // The starter room opens with its CLI pane already in place so the owner's first visit lands on a working agent.
      this.createPanes(
        [
          {
            roomId: room.id,
            ...starterPaneFor(this.managedBox),
            mode: "TERMINAL",
            cwd: SPACE_INSTALL_ROOT
          }
        ],
        traceId
      );
    }
    this.ownerSetup.starterRoomId = room.id;
    return { room, onboarding: this.getOwnerOnboarding() };
  }

  completeOwnerOnboarding(completedAt: string): SetupOnboarding {
    if (!this.ownerSetup?.ownerUserId) {
      throw new SpaceConflictError("SpaceApp owner setup has not been claimed.");
    }
    this.ownerSetup.onboardingVersion = currentSetupOnboardingVersion;
    this.ownerSetup.onboardingCompletedAt = isoDateTimeSchema.parse(completedAt);
    return this.getOwnerOnboarding();
  }

  getSetupExecutionState(ownerId: string): SetupExecutionState | null {
    const saved = this.setupExecutionStates.get(idSchema.parse(ownerId));
    return saved ? structuredClone(saved) : null;
  }

  compareAndSwapSetupExecutionState(
    ownerId: string, expectedRevision: number | null, next: SetupExecutionState
  ): boolean {
    const key = idSchema.parse(ownerId);
    const parsed = setupExecutionStateSchema.parse(next);
    if (parsed.ownerId !== key || parsed.revision !== (expectedRevision === null ? 0 : expectedRevision + 1)) {
      throw new SpaceConflictError("Setup state owner or revision is invalid.");
    }
    const current = this.setupExecutionStates.get(key);
    if (expectedRevision === null ? current !== undefined : current?.revision !== expectedRevision) {
      return false;
    }
    this.setupExecutionStates.set(key, structuredClone(parsed));
    return true;
  }

  completeSetupExecution(input: CompleteSetupExecutionInput): SetupOnboarding {
    if (!this.ownerSetup?.ownerUserId || this.ownerSetup.ownerUserId !== input.ownerId || !this.ownerSetup.starterRoomId) {
      throw new SpaceConflictError("Setup owner or starter room is unavailable.");
    }
    if (this.ownerSetup.onboardingCompletedAt && !input.reconfigure) {
      throw new SpaceConflictError("Setup is already complete.");
    }
    const current = this.setupExecutionStates.get(input.ownerId);
    if (!current) throw new SpaceConflictError("Setup state revision changed before completion.");
    const completion = createSetupCompletion(current, input, this.ownerSetup.starterRoomId);
    const next = setupExecutionStateSchema.parse({
      ...current, revision: current.revision + 1, completion
    });
    this.setupExecutionStates.set(input.ownerId, structuredClone(next));
    this.ownerSetup.onboardingVersion = 2;
    this.ownerSetup.onboardingCompletedAt ??= input.completedAt;
    return this.getOwnerOnboarding();
  }

  listSetupConnectionVerifications(): SetupConnectionVerification[] {
    return [...this.setupConnectionVerifications.values()]
      .sort((left, right) => left.connectionId.localeCompare(right.connectionId));
  }

  getSetupConnectionVerification(connectionId: string): SetupConnectionVerification | null {
    return this.setupConnectionVerifications.get(connectionId) ?? null;
  }

  upsertSetupConnectionVerification(
    input: UpsertSetupConnectionVerificationInput
  ): SetupConnectionVerification {
    if (!/^[a-z0-9][a-z0-9:_-]{0,159}$/.test(input.connectionId)) {
      throw new Error("Setup connection id is invalid.");
    }
    if (!["CONNECTED", "NEEDS_SETUP", "UNAVAILABLE"].includes(input.state)) {
      throw new Error("Setup connection verification state is invalid.");
    }
    if (input.reasonCode !== null && !/^[A-Z0-9_]{1,80}$/.test(input.reasonCode)) {
      throw new Error("Setup connection reason code is invalid.");
    }
    if (input.fingerprintHash !== null && !/^[a-f0-9]{64}$/.test(input.fingerprintHash)) {
      throw new Error("Setup connection fingerprint must be a SHA-256 hex digest.");
    }
    const persisted = {
      ...input,
      verifiedAt: input.verifiedAt === null ? null : isoDateTimeSchema.parse(input.verifiedAt),
      updatedAt: isoDateTimeSchema.parse(input.updatedAt)
    };
    this.setupConnectionVerifications.set(persisted.connectionId, persisted);
    return persisted;
  }

  createSetupConnectionCheckRun(
    input: CreateSetupConnectionCheckRunInput
  ): SetupConnectionCheckRun {
    const parsed = createSetupConnectionCheckRunInputSchema.parse(input);
    const timestamp = nowIso();
    const run = setupConnectionCheckRunSchema.parse({
      id: makeSpaceId("setup_check_run"),
      scope: parsed.scope,
      connectionIds: parsed.connectionIds,
      status: "RUNNING",
      totalCount: parsed.connectionIds.length,
      completedCount: 0,
      createdAt: timestamp,
      updatedAt: timestamp,
      finishedAt: null
    });
    this.setupConnectionCheckRuns.set(run.id, run);
    return run;
  }

  getSetupConnectionCheckRun(runId: string): SetupConnectionCheckRun | null {
    return this.setupConnectionCheckRuns.get(idSchema.parse(runId)) ?? null;
  }

  listSetupConnectionCheckRuns(): SetupConnectionCheckRun[] {
    return [...this.setupConnectionCheckRuns.values()]
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id));
  }

  updateSetupConnectionCheckRun(
    runId: string,
    input: UpdateSetupConnectionCheckRunInput
  ): SetupConnectionCheckRun {
    const parsedRunId = idSchema.parse(runId);
    const existing = this.setupConnectionCheckRuns.get(parsedRunId);
    if (!existing) {
      throw new SpaceNotFoundError(`Setup connection check run ${parsedRunId} was not found.`);
    }
    const run = updateSetupConnectionCheckRunRecord(existing, input);
    this.setupConnectionCheckRuns.set(parsedRunId, run);
    return run;
  }

  appendSetupConnectionCheckEvent(
    input: CreateSetupConnectionCheckEventInput
  ): SetupConnectionCheckEvent {
    const parsed = createSetupConnectionCheckEventInputSchema.parse(input);
    const run = this.setupConnectionCheckRuns.get(parsed.runId);
    if (!run || !run.connectionIds.includes(parsed.connectionId)) {
      throw new SpaceNotFoundError(`Setup connection check run ${parsed.runId} was not found.`);
    }
    const sequence = [...this.setupConnectionCheckEvents.values()]
      .filter((event) => event.runId === parsed.runId)
      .reduce((highest, event) => Math.max(highest, event.sequence), 0) + 1;
    const event = setupConnectionCheckEventSchema.parse({
      ...parsed,
      id: makeSpaceId("setup_check_event"),
      sequence,
      createdAt: nowIso()
    });
    this.setupConnectionCheckEvents.set(event.id, event);
    return event;
  }

  listSetupConnectionCheckEvents(
    runId: string,
    afterSequence = 0,
    limit = 500
  ): SetupConnectionCheckEvent[] {
    const parsedRunId = idSchema.parse(runId);
    const parsedAfterSequence = z.number().int().min(0).parse(afterSequence);
    const boundedLimit = z.number().int().min(1).max(1_000).parse(Math.trunc(limit));
    return [...this.setupConnectionCheckEvents.values()]
      .filter((event) => event.runId === parsedRunId && event.sequence > parsedAfterSequence)
      .sort((left, right) => left.sequence - right.sequence || left.id.localeCompare(right.id))
      .slice(0, boundedLimit);
  }

  getOwnerCredentials(): OwnerCredentials | null {
    const ownerUserId = this.ownerSetup?.ownerUserId;
    if (!ownerUserId) return null;
    const user = this.users.get(ownerUserId);
    const passwordHash = this.userPasswordHashes.get(ownerUserId);
    const envPasswordSha256 = this.ownerSetup?.envPasswordSha256;
    return user && passwordHash ? { user, passwordHash, ...(envPasswordSha256 ? { envPasswordSha256 } : {}) } : null;
  }

  /** Tests put rows here; on a box the provisioner writes them. */
  ownerDeviceCredentials: OwnerDeviceCredential[] = [];

  listOwnerDeviceCredentials(): OwnerDeviceCredential[] {
    return [...this.ownerDeviceCredentials];
  }

  readonly userApiTokens = new Map<string, UserApiToken & { userId: string; tokenSha256: string }>();

  createUserApiToken(input: Omit<UserApiToken, "createdAt" | "lastUsedAt"> & { userId: string; tokenSha256: string }): UserApiToken {
    const row = { ...input, createdAt: nowIso(), lastUsedAt: null };
    this.userApiTokens.set(row.id, row);
    return { id: row.id, name: row.name, scopes: row.scopes, createdAt: row.createdAt, expiresAt: row.expiresAt, lastUsedAt: null };
  }

  listUserApiTokens(userId: string): UserApiToken[] {
    return [...this.userApiTokens.values()].filter((row) => row.userId === userId)
      .map(({ userId: _userId, tokenSha256: _hash, ...token }) => token).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  deleteUserApiToken(userId: string, id: string): boolean {
    return this.userApiTokens.get(id)?.userId === userId && this.userApiTokens.delete(id);
  }

  useUserApiToken(tokenSha256: string): { token: UserApiToken; user: AuthUser } | null {
    const row = [...this.userApiTokens.values()].find((entry) => entry.tokenSha256 === tokenSha256);
    const user = row && Date.parse(row.expiresAt) > Date.now() ? this.users.get(row.userId) : undefined;
    if (!row || !user) return null;
    row.lastUsedAt = nowIso();
    const { userId: _userId, tokenSha256: _hash, ...token } = row;
    return { token, user: { id: user.id, email: user.email, role: user.role } };
  }

  private hasUserWithEmail(email: string): boolean {
    return [...this.users.values()].some((user) => user.email.toLowerCase() === email.toLowerCase());
  }

  createUserInvite(input: CreateUserInviteRecord): UserInvite {
    if (this.hasUserWithEmail(input.email)) throw new SpaceConflictError("This email already has a SpaceApp account.");
    const invite: UserInvite = {
      id: makeSpaceId("user_invite"), email: input.email, role: input.role, createdBy: input.createdBy,
      createdAt: input.createdAt, expiresAt: input.expiresAt, acceptedAt: null, acceptedUserId: null, revokedAt: null
    };
    this.userInvites.set(invite.id, { ...invite, tokenSha256: input.tokenSha256 });
    return invite;
  }

  listUserInvites(): UserInvite[] {
    return [...this.userInvites.values()]
      .map((invite) => without(invite, "tokenSha256"))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  revokeUserInvite(inviteId: string, revokedAt: string): boolean {
    const invite = this.userInvites.get(inviteId);
    if (!invite || invite.acceptedAt || invite.revokedAt) return false;
    invite.revokedAt = revokedAt;
    return true;
  }

  acceptUserInvite(input: { tokenSha256: string; passwordHash: string; now: string }): AuthUser | null {
    const invite = [...this.userInvites.values()].find((candidate) => candidate.tokenSha256 === input.tokenSha256);
    if (!invite || invite.acceptedAt || invite.revokedAt || Date.parse(input.now) >= Date.parse(invite.expiresAt)) return null;
    if (this.hasUserWithEmail(invite.email)) return null;
    const user = authUserSchema.parse({ id: makeSpaceId("user"), email: invite.email, role: invite.role });
    this.users.set(user.id, user);
    this.userPasswordHashes.set(user.id, input.passwordHash);
    invite.acceptedAt = input.now;
    invite.acceptedUserId = user.id;
    return user;
  }

  getPasswordUser(email: string): OwnerCredentials | null {
    const user = [...this.users.values()].find((candidate) => candidate.email.toLowerCase() === email.toLowerCase());
    const passwordHash = user ? this.userPasswordHashes.get(user.id) : undefined;
    return user && passwordHash && !this.disabledUsers.has(user.id) ? { user, passwordHash } : null;
  }

  getOwnerUser(): AuthUser | null {
    const ownerUserId = this.ownerSetup?.ownerUserId;
    return ownerUserId && !this.disabledUsers.has(ownerUserId) ? this.users.get(ownerUserId) ?? null : null;
  }

  updateUserPassword(userId: string, passwordHash: string, options?: { first?: boolean }): boolean {
    if (!(options?.first ? this.users.has(userId) : this.userPasswordHashes.has(userId)) || this.disabledUsers.has(userId)) return false;
    this.userPasswordHashes.set(userId, passwordHash);
    return true;
  }

  setUserDisabled(userId: string, disabled: boolean): boolean {
    if (!this.users.has(userId)) return false;
    if (disabled) this.disabledUsers.add(userId);
    else this.disabledUsers.delete(userId);
    return true;
  }

  isUserDisabled(userId: string): boolean {
    return this.disabledUsers.has(userId);
  }

  setRoomShare(share: RoomShare): RoomShare {
    this.getRoom(share.roomId);
    if (!this.users.has(share.userId)) throw new SpaceNotFoundError(`User ${share.userId} was not found.`);
    const stored = { ...share, createdAt: this.roomShares.get(`${share.roomId} ${share.userId}`)?.createdAt ?? share.createdAt };
    this.roomShares.set(`${share.roomId} ${share.userId}`, stored);
    return stored;
  }

  deleteRoomShare(roomId: string, userId: string): boolean {
    return this.roomShares.delete(`${roomId} ${userId}`);
  }

  getRoomShare(roomId: string, userId: string): RoomShare | null {
    return this.rooms.has(roomId) ? this.roomShares.get(`${roomId} ${userId}`) ?? null : null;
  }

  listRoomShares(roomId: string): RoomShare[] {
    return [...this.roomShares.values()].filter((share) => share.roomId === roomId);
  }

  listSharedRooms(userId: string): Room[] {
    return [...this.roomShares.values()].filter((share) => share.userId === userId && this.rooms.has(share.roomId))
      .map((share) => this.getRoom(share.roomId));
  }

  setPaneOwner(paneId: string, userId: string): void {
    this.paneOwners.set(paneId, userId);
  }

  getPaneOwner(paneId: string): string | null {
    return this.paneOwners.get(paneId) ?? null;
  }

  updateOwnerPassword(passwordHash: string): AuthUser {
    const credentials = this.getOwnerCredentials();
    if (!credentials) {
      throw new SpaceConflictError("SpaceApp owner setup has not been claimed.");
    }
    this.userPasswordHashes.set(credentials.user.id, passwordHash);
    return credentials.user;
  }

  adoptOwnerPassword(userId: string, passwordHash: string, envPasswordSha256: string): boolean {
    if (!this.users.has(userId) || this.disabledUsers.has(userId)) return false;
    if (this.ownerSetup && this.ownerSetup.ownerUserId !== userId) return false;
    this.ownerSetup ??= { tokenHash: null, expiresAt: null, ownerUserId: userId, onboardingVersion: currentSetupOnboardingVersion, onboardingCompletedAt: nowIso(), starterRoomId: null };
    this.ownerSetup.envPasswordSha256 = envPasswordSha256;
    this.userPasswordHashes.set(userId, passwordHash);
    return true;
  }

  upsertPublicWaitlistSignup(input: PublicWaitlistSignupInput): PublicWaitlistSignupOutcome {
    const email = input.email.trim();
    const normalizedEmail = email.toLowerCase();
    if (this.publicWaitlistSignups.has(normalizedEmail)) return "DUPLICATE";
    this.publicWaitlistSignups.set(normalizedEmail, { email, source: input.source });
    return "CREATED";
  }

  upsertClipboardItem(input: UpsertClipboardItemInput): ClipboardItem {
    const parsed = upsertClipboardItemInputSchema.parse(input);
    const contentHash = createHash("sha256").update(parsed.text).digest("hex");
    const existing = [...this.clipboardItems.values()].find(
      (record) => record.ownerUserId === parsed.ownerUserId && record.contentHash === contentHash
    );
    const timestamp = nowIso();
    const keepsSource = existing !== undefined && isPrunableClip(parsed.source) && !isPrunableClip(existing.item.source);
    if (parsed.dependsOn?.length) {
      const checked = checkPlanDependencies(existing?.item.id ?? null, parsed.dependsOn, this.planDependencies(parsed.ownerUserId));
      if (checked.problem) throw withHoldCode(new SpaceConflictError(checked.problem), "PLAN_DEPENDENCY");
      parsed.dependsOn = checked.dependsOn;
    }
    const item = clipboardItemSchema.parse({
      id: existing?.item.id ?? makeSpaceId("clipboard"),
      text: parsed.text,
      // A copy or paste of a plan's or note's text keeps its source and title, so it never becomes prunable history.
      source: keepsSource ? existing.item.source : parsed.source,
      title: keepsSource ? existing.item.title : parsed.title ?? null,
      minimumModel: parsed.minimumModel ?? existing?.item.minimumModel ?? null,
      minimumReasoning: parsed.minimumReasoning ?? existing?.item.minimumReasoning ?? null,
      isCompleted: existing?.item.isCompleted ?? false,
      steps: existing && this.planExecutions.hasManagedPlan(parsed.ownerUserId, existing.item.id) ? existing.item.steps : parsed.steps ?? existing?.item.steps ?? [],
      executionStatus: existing?.item.executionStatus ?? "PLANNED",
      progressPercentage: existing?.item.progressPercentage ?? 0,
      roomId: parsed.roomId ?? null,
      paneId: parsed.paneId ?? null,
      paneTitle: parsed.paneTitle ?? null,
      dependsOn: parsed.dependsOn ?? existing?.item.dependsOn ?? [],
      dueAt: parsed.dueAt ?? existing?.item.dueAt ?? null,
      waitsOn: existing?.item.waitsOn ?? null,
      parked: existing?.item.parked ?? null,
      occurrenceCount: (existing?.item.occurrenceCount ?? 0) + 1,
      characterCount: Array.from(parsed.text).length,
      createdAt: existing?.item.createdAt ?? timestamp,
      lastUsedAt: timestamp
    });
    this.clipboardSequence += 1;
    this.clipboardItems.set(item.id, {
      ownerUserId: parsed.ownerUserId,
      contentHash,
      sequence: this.clipboardSequence,
      item
    });

    // Only COPY/PASTE history is capped (newest 100); plans and notes go only by an explicit delete.
    const stale = [...this.clipboardItems.values()]
      .filter((record) => record.ownerUserId === parsed.ownerUserId && isPrunableClip(record.item.source))
      .sort((left, right) => right.sequence - left.sequence)
      .slice(100);
    for (const record of stale) this.clipboardItems.delete(record.item.id);
    return item;
  }

  listPlanProgress(ownerUserId: string, planIds: string[]) {
    return planIds.flatMap((id) => this.getClipboardItem(ownerUserId, id) ?? []);
  }

  getClipboardItem(ownerUserId: string, clipboardItemId: string): ClipboardItem | null {
    const record = this.clipboardItems.get(clipboardItemId);
    return record?.ownerUserId === ownerUserId ? record.item : null;
  }

  private planDependencies(ownerUserId: string): Array<{ id: string; dependsOn: string[]; done: boolean }> {
    return [...this.clipboardItems.values()].filter((record) => record.ownerUserId === ownerUserId && record.item.source === "PLAN")
      .map((record) => ({ id: record.item.id, dependsOn: record.item.dependsOn, done: record.item.isCompleted }));
  }

  listClipboardItems(
    ownerUserId: string,
    query: ListClipboardItemsQuery = { page: 1, pageSize: 25 }
  ): ClipboardItemListResult {
    const parsed = listClipboardItemsQuerySchema.parse(query);
    const search = parsed.q?.toLocaleLowerCase() ?? null;
    const matching = [...this.clipboardItems.values()]
      .filter((record) => record.ownerUserId === ownerUserId)
      .filter((record) => !parsed.source || record.item.source === parsed.source)
      .filter((record) => parsed.includeCompleted !== false || !record.item.isCompleted)
      .filter((record) => !parsed.paneId || record.item.paneId === parsed.paneId)
      .filter((record) => !parsed.parked || planIsParked(record.item))
      // Same rule as the Postgres store: a step neither COMPLETED nor FAILED is work left (a133959c61).
      .filter((record) => !parsed.unfinished || !record.item.isCompleted || record.item.progressPercentage < 100 || planIsParked(record.item)
        || (record.item.steps ?? []).some((step) => step.status !== "COMPLETED" && step.status !== "FAILED"))
      .filter((record) => !search || record.item.text.toLocaleLowerCase().includes(search))
      .sort((left, right) => right.sequence - left.sequence);
    const offset = (parsed.page - 1) * parsed.pageSize;
    return {
      items: matching.slice(offset, offset + parsed.pageSize).map((record) => record.item),
      total: matching.length
    };
  }

  appendSharedChatMessage(input: SendSharedChatMessageInput & { id: string }): SharedChatMessage {
    const message: SharedChatMessage = {
      id: input.id,
      senderType: input.senderType ?? "system",
      senderId: input.senderId ?? null,
      senderLabel: input.senderLabel ?? input.senderType ?? "system",
      roomId: input.roomId ?? null,
      kind: input.kind ?? "message",
      content: input.content,
      replyToId: input.replyToId ?? null,
      metadata: input.metadata ?? {},
      createdAt: nowIso()
    };
    this.sharedChatMessages.set(message.id, message);
    return message;
  }

  listSharedChatMessages(
    query: ListSharedChatMessagesQuery = { limit: 100 }
  ): { items: SharedChatMessage[]; nextCursor: string | null } {
    const parsed = listSharedChatMessagesQuerySchema.parse(query);
    const matching = [...this.sharedChatMessages.values()]
      .filter((message) => !parsed.senderType || message.senderType === parsed.senderType)
      .filter((message) => !parsed.roomId || message.roomId === parsed.roomId)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
    const limit = parsed.limit ?? 100;
    const items = matching.slice(0, limit);
    return { items, nextCursor: matching.length > limit ? items[items.length - 1]?.id ?? null : null };
  }

  appendAuditChainEntry(input: {
    action: string;
    actor: string;
    targetType?: string;
    targetId?: string | null;
    metadata?: Record<string, unknown>;
  }): AuditChainEntry {
    const seq = this.auditChainEntries.size + 1;
    const prevHash =
      seq === 1
        ? inMemoryAuditChainGenesisHash
        : this.auditChainEntries.get(seq - 1)?.chainHash ?? inMemoryAuditChainGenesisHash;
    const createdAt = new Date().toISOString();
    const chainHash = inMemoryAuditChainHash({
      seq,
      createdAt,
      action: input.action,
      actor: input.actor,
      targetType: input.targetType ?? "",
      targetId: input.targetId ?? null,
      metadata: input.metadata ?? {},
      prevHash
    });
    const entry: AuditChainEntry = {
      seq,
      action: input.action,
      actor: input.actor,
      targetType: input.targetType ?? "",
      targetId: input.targetId ?? null,
      metadata: input.metadata ?? {},
      prevHash,
      chainHash,
      createdAt
    };
    this.auditChainEntries.set(seq, entry);
    return entry;
  }

  listAuditChainEntries(
    query: ListAuditChainQuery = { limit: 100 }
  ): { items: AuditChainEntry[]; nextCursor: string | null } {
    const parsed = listAuditChainQuerySchema.parse(query);
    const matching = [...this.auditChainEntries.values()]
      .filter((entry) => parsed.beforeSeq === undefined || entry.seq < parsed.beforeSeq)
      .sort((left, right) => right.seq - left.seq);
    const limit = parsed.limit ?? 100;
    const items = matching.slice(0, limit);
    return {
      items,
      nextCursor: matching.length > limit ? String(items[items.length - 1]?.seq ?? "") || null : null
    };
  }

  verifyAuditChain(): AuditVerifyResponse {
    const entries = [...this.auditChainEntries.values()].sort((left, right) => left.seq - right.seq);
    let expectedPrev = inMemoryAuditChainGenesisHash;
    let verifiedThrough = 0;
    for (const entry of entries) {
      const expectedHash = inMemoryAuditChainHash({
        seq: entry.seq,
        createdAt: entry.createdAt,
        action: entry.action,
        actor: entry.actor,
        targetType: entry.targetType,
        targetId: entry.targetId,
        metadata: entry.metadata,
        prevHash: expectedPrev
      });
      if (
        entry.seq !== verifiedThrough + 1 ||
        entry.prevHash !== expectedPrev ||
        entry.chainHash !== expectedHash
      ) {
        return {
          ok: false,
          entryCount: entries.length,
          verifiedThroughSeq: verifiedThrough,
          firstTamperedSeq: entry.seq,
          message: `Chain verification failed at seq ${entry.seq}.`
        };
      }
      expectedPrev = entry.chainHash;
      verifiedThrough = entry.seq;
    }
    return {
      ok: true,
      entryCount: entries.length,
      verifiedThroughSeq: verifiedThrough,
      firstTamperedSeq: null,
      message:
        entries.length === 0 ? "Audit chain is empty." : `Audit chain verified through seq ${verifiedThrough}.`
    };
  }

  clearSharedChatMessages(): { deletedCount: number } {
    const deletedCount = this.sharedChatMessages.size;
    this.sharedChatMessages.clear();
    return { deletedCount };
  }

  async publishManagedPlanExecutionEvent(event: PlanExecutionEvent): Promise<Event> {
    const record = await this.planExecutions.get(event.ownerUserId,event.executionId);
    const stored = record?.events.find(entry=>entry.revision===event.revision);
    if (!record || !stored) throw new SpaceConflictError("Execution event was not found.");
    const id = `plan_event:${record.id}:${stored.revision}`;
    const existing = this.events.find(entry=>entry.id===id);
    if (existing) return existing;
    const pane = this.getPane(record.paneId);
    const result: Event = {id,roomId:pane.roomId,paneId:pane.id,turnId:null,workflowId:null,traceId:record.id,
      type:"PLAN_EXECUTION_UPDATED",message:"Managed plan execution updated.",createdAt:stored.createdAt,
      payload:{executionId:record.id,planId:record.planId,ownerUserId:record.ownerUserId,...stored}};
    this.events.push(result);
    this.lastEventRelaySequence += 1n;
    this.eventRelaySequences.set(id,this.lastEventRelaySequence.toString());
    return result;
  }

  async projectManagedPlanExecution(owner: string, id: string, revision: number): Promise<ClipboardItem> {
    const execution = this.planExecutions.projectCurrent(owner, id, revision);
    return structuredClone(this.clipboardItems.get(execution.planId)!.item);
  }

  /** The plan's own tasks that still run on a date ahead, soonest first, as in the Postgres store. */
  private planChecks(ownerUserId: string, planId: string) {
    return [...this.taskItems.values()].flatMap(({ ownerUserId: owner, item }) =>
      owner === ownerUserId && item.planId === planId && item.status !== "DONE" && item.status !== "ARCHIVED" && taskRunIsAhead(item)
        ? [{ id: item.id, title: item.title, nextRunAt: item.schedule?.nextRunAt ?? null }] : [])
      .sort((left, right) => (left.nextRunAt ?? "~").localeCompare(right.nextRunAt ?? "~"));
  }

  setClipboardItemCompleted(
    ownerUserId: string,
    clipboardItemId: string,
    completed: boolean
  ): ClipboardItem {
    if (this.planExecutions.hasManagedPlan(ownerUserId, clipboardItemId)) throw new SpaceConflictError("Managed plan progress is controlled by its execution.");
    const record = this.clipboardItems.get(clipboardItemId);
    if (!record || record.ownerUserId !== ownerUserId) {
      noClipboardItem(clipboardItemId);
    }
    const checks = completed ? this.planChecks(ownerUserId, clipboardItemId) : [];
    if (checks.length) throw new SpaceConflictError(planChecksProblem(checks));
    record.item = { ...record.item, isCompleted: completed, ...(completed && record.item.steps && !planIsParked(record.item) ? { steps: closeOpenPlanSteps(record.item.steps) } : {}) };
    return record.item;
  }

  updateClipboardNoteText(ownerUserId: string, clipboardItemId: string, text: string): ClipboardItem {
    const record = this.clipboardItems.get(clipboardItemId);
    if (!record || record.ownerUserId !== ownerUserId || (record.item.source !== "MANUAL_NOTE" && record.item.source !== "AGENT_NOTE")) {
      throw new SpaceNotFoundError(`Clipboard note ${clipboardItemId} was not found.`);
    }
    const contentHash = createHash("sha256").update(text).digest("hex");
    const holder = [...this.clipboardItems.values()].find((other) => other.ownerUserId === ownerUserId && other.contentHash === contentHash);
    if (holder && holder !== record) throw new SpaceConflictError("Another clipboard record already has this exact text.");
    this.clipboardSequence += 1;
    record.contentHash = contentHash;
    record.sequence = this.clipboardSequence;
    record.item = clipboardItemSchema.parse({ ...record.item, text, characterCount: Array.from(text).length, lastUsedAt: nowIso() });
    return record.item;
  }

  updateClipboardItemProgress(
    ownerUserId: string,
    clipboardItemId: string,
    input: UpdatePlanProgressRequest
  ): ClipboardItem {
    // The plan map (dependencies, date, wait) belongs to the plan, not its execution: a managed plan takes it too (2026-10-25).
    const mapOnly = Object.keys(input).every((key) => (PLAN_MAP_KEYS as readonly string[]).includes(key));
    if (!mapOnly && this.planExecutions.hasManagedPlan(ownerUserId, clipboardItemId)) throw new SpaceConflictError("Managed plan progress is controlled by its execution.");
    const record = this.clipboardItems.get(clipboardItemId);
    if (!record || record.ownerUserId !== ownerUserId) {
      noClipboardItem(clipboardItemId);
    }
    let dependsOn = record.item.dependsOn;
    if (input.dependsOn) {
      const checked = checkPlanDependencies(clipboardItemId, input.dependsOn, this.planDependencies(ownerUserId));
      if (checked.problem) throw withHoldCode(new SpaceConflictError(checked.problem), "PLAN_DEPENDENCY");
      dependsOn = checked.dependsOn;
    }
    const map = { dependsOn, dueAt: input.dueAt !== undefined ? input.dueAt : record.item.dueAt, waitsOn: input.waitsOn !== undefined ? input.waitsOn : record.item.waitsOn,
      parked: input.parked !== undefined ? keepParkedClock(record.item.parked, input.parked) : record.item.parked,
      minimumModel: input.minimumModel ?? record.item.minimumModel, minimumReasoning: input.minimumReasoning ?? record.item.minimumReasoning };
    if (mapOnly) {
      record.item = { ...record.item, ...map, lastUsedAt: nowIso() };
      return record.item;
    }
    let steps = [...(record.item.steps ?? [])];
    if (input.steps) {
      steps = input.steps;
    } else if (input.stepUpdate) {
      const { stepIdOrOrder, status, progress, agent, notes, proof } = input.stepUpdate;
      const targetIndex = steps.findIndex(
        (s) => s.id === String(stepIdOrOrder) || s.order === Number(stepIdOrOrder)
      );
      if (targetIndex >= 0) {
        const current = steps[targetIndex]!;
        const updatedStatus = status ?? current.status;
        const updatedProgress = progress !== undefined ? progress : (updatedStatus === "COMPLETED" ? 100 : current.progress);
        steps[targetIndex] = {
          ...current,
          status: updatedStatus,
          progress: updatedProgress,
          agent: agent !== undefined ? agent : current.agent,
          notes: notes !== undefined ? notes : current.notes,
          proof: proof !== undefined ? proof : current.proof,
          startedAt: (updatedStatus === "IN_PROGRESS" && !current.startedAt) ? new Date().toISOString() : current.startedAt,
          completedAt: updatedStatus === "COMPLETED" ? new Date().toISOString() : (status && status !== "COMPLETED" ? null : current.completedAt)
        };
      } else {
        // An unknown reference used to append a junk "Step N" (plan clipboard:8KybGR6f9Ms5, 10/12): new steps go only through a full steps list (addSteps).
        const error = new SpaceConflictError(`The plan has no step ${JSON.stringify(stepIdOrOrder)}; its steps are ${steps.map((s) => `${s.order} (id ${s.id})`).join(", ") || "none"}. Add new steps with addSteps.`);
        throw steps.length ? error : withHoldCode(error, "PLAN_HAS_NO_STEPS");
      }
    }
    // Report audit 8/12: a plan with steps reports their percentage; only an explicit 100 (closing the plan) overrides them.
    const calculatedPercentage = steps.length > 0 && input.progressPercentage !== 100 ? planStepsPercentage(steps) : input.progressPercentage;
    let finalPercentage = Math.max(0, Math.min(100, calculatedPercentage ?? record.item.progressPercentage ?? 0));
    let executionStatus = input.executionStatus ?? record.item.executionStatus ?? "PLANNED";
    if (finalPercentage === 100 || (steps.length > 0 && steps.every((s) => s.status === "COMPLETED"))) {
      executionStatus = "COMPLETED";
    } else if (finalPercentage > 0 && executionStatus === "PLANNED") {
      executionStatus = "IN_PROGRESS";
    }
    let isCompleted = executionStatus === "COMPLETED" || finalPercentage === 100;
    // Checked when the plan closes, and when a closed one is written to again.
    const checks = isCompleted || record.item.isCompleted ? this.planChecks(ownerUserId, clipboardItemId) : [];
    if (checks.length) {
      const held = holdPlanForChecks(steps, checks);
      steps = held.steps;
      map.waitsOn = held.waitsOn;
      executionStatus = "IN_PROGRESS";
      finalPercentage = 99;
      isCompleted = false;
    }
    // A step reopened on a plan already closed stays open; only closing the plan (now, or explicitly) closes its steps.
    if (isCompleted && (!record.item.isCompleted || input.executionStatus === "COMPLETED" || input.progressPercentage === 100) && !planIsParked(map)) steps = closeOpenPlanSteps(steps);
    const persistedPercentage = clampOpenPlanProgress(steps.length > 0 && finalPercentage < 100 ? planStepsPercentage(steps) : finalPercentage, steps);
    const activeAgent = input.activeAgent !== undefined ? input.activeAgent : record.item.activeAgent;
    if (input.text !== undefined) {
      const contentHash = createHash("sha256").update(input.text).digest("hex");
      const holder = [...this.clipboardItems.values()].find((other) => other.ownerUserId === ownerUserId && other.contentHash === contentHash);
      if (holder && holder !== record) throw new SpaceConflictError("Another clipboard record already has this exact text.");
      record.contentHash = contentHash;
    }

    const inputExt = input as UpdatePlanProgressRequest & {
      roomId?: string | null;
      paneId?: string | null;
      paneTitle?: string | null;
    };

    record.item = {
      ...record.item,
      executionStatus,
      progressPercentage: persistedPercentage,
      activeAgent,
      steps,
      isCompleted,
      roomId: inputExt.roomId !== undefined ? inputExt.roomId : record.item.roomId,
      paneId: inputExt.paneId !== undefined ? inputExt.paneId : record.item.paneId,
      paneTitle: inputExt.paneTitle !== undefined ? inputExt.paneTitle : record.item.paneTitle,
      ...map,
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.text !== undefined ? { text: input.text, characterCount: Array.from(input.text).length } : {}),
      lastProgressAt: new Date().toISOString(),
      lastUsedAt: new Date().toISOString()
    };
    return record.item;
  }

  deleteClipboardItem(ownerUserId: string, clipboardItemId: string): ClipboardItem {
    const record = this.clipboardItems.get(clipboardItemId);
    if (!record || record.ownerUserId !== ownerUserId) {
      noClipboardItem(clipboardItemId);
    }
    this.clipboardItems.delete(clipboardItemId);
    return record.item;
  }

  clearClipboardItems(ownerUserId: string): number {
    let deleted = 0;
    for (const [clipboardItemId, record] of this.clipboardItems.entries()) {
      if (record.ownerUserId !== ownerUserId) continue;
      this.clipboardItems.delete(clipboardItemId);
      deleted += 1;
    }
    return deleted;
  }

  upsertTaskItem(input: UpsertTaskItemInput): TaskItem {
    const parsed = upsertTaskItemInputSchema.parse(input);
    const contentHash = createHash("sha256").update(parsed.objective).digest("hex");
    const existing = [...this.taskItems.values()].find(
      (record) => record.ownerUserId === parsed.ownerUserId && record.contentHash === contentHash
    );
    const timestamp = nowIso();
    const pending = existing?.item.schedule ?? null;
    const given = resolveTaskScheduleZone(parsed.schedule, ownerWorkingTimeZone(this.getUserSettings(parsed.ownerUserId)));
    const schedule = given !== undefined ? given : pending && { recurrence: pending.recurrence, timeZone: pending.timeZone };
    const nextRunAt = taskScheduleNextRunAt(schedule ?? null, parsed.status, Date.now(), pending,
      existing ? { createdAt: existing.item.createdAt, lastRunAt: pending?.lastRunAt ?? null } : null);
    const item = taskItemSchema.parse({
      id: existing?.item.id ?? makeSpaceId("task"),
      title: parsed.title,
      objective: parsed.objective,
      status: parsed.status,
      source: parsed.source,
      roomId: parsed.roomId ?? null,
      paneId: parsed.paneId ?? null,
      paneTitle: parsed.paneTitle ?? null,
      occurrenceCount: (existing?.item.occurrenceCount ?? 0) + 1,
      characterCount: Array.from(parsed.objective).length,
      createdAt: existing?.item.createdAt ?? timestamp,
      lastUsedAt: timestamp,
      schedule: schedule ? { ...schedule, nextRunAt, lastRunAt: pending?.lastRunAt ?? null, lastOutcome: pending?.lastOutcome ?? null,
        scheduledSince: scheduledSince(nextRunAt, existing ? pending : undefined, timestamp) } : null,
      trigger: parsed.trigger ?? existing?.item.trigger ?? "SCHEDULE",
      approval: parsed.approval ?? existing?.item.approval ?? "NONE",
      triggerPayload: existing?.item.triggerPayload ?? null,
      workflow: existing?.item.workflow ?? null,
      runtimeId: parsed.runtimeId ?? existing?.item.runtimeId ?? null,
      planId: parsed.planId !== undefined ? parsed.planId : existing?.item.planId ?? null
    });
    this.taskSequence += 1;
    this.taskItems.set(item.id, {
      ...existing,
      ownerUserId: parsed.ownerUserId,
      contentHash,
      sequence: this.taskSequence,
      item
    });

    // Only finished, unscheduled tasks are capped (newest 100); open and scheduled tasks go only by an explicit delete.
    const stale = [...this.taskItems.values()]
      .filter((record) => record.ownerUserId === parsed.ownerUserId && (record.item.status === "DONE" || record.item.status === "ARCHIVED") && !record.item.schedule)
      .sort((left, right) => right.sequence - left.sequence)
      .slice(100);
    for (const record of stale) this.taskItems.delete(record.item.id);
    return item;
  }

  getTaskItem(ownerUserId: string, taskItemId: string): TaskItem | null {
    const record = this.taskItems.get(taskItemId);
    return record?.ownerUserId === ownerUserId ? record.item : null;
  }

  listTaskItems(
    ownerUserId: string,
    query: ListTaskItemsQuery = { page: 1, pageSize: 25 }
  ): TaskItemListResult {
    const parsed = listTaskItemsQuerySchema.parse(query);
    const search = parsed.q?.toLocaleLowerCase() ?? null;
    const matching = [...this.taskItems.values()]
      .filter((record) => record.ownerUserId === ownerUserId)
      .filter((record) => !parsed.status || record.item.status === parsed.status)
      .filter((record) => !parsed.source || record.item.source === parsed.source)
      .filter(
        (record) =>
          !search ||
          record.item.title.toLocaleLowerCase().includes(search) ||
          record.item.objective.toLocaleLowerCase().includes(search)
      )
      .sort((left, right) => right.sequence - left.sequence);
    const offset = (parsed.page - 1) * parsed.pageSize;
    return {
      items: matching.slice(offset, offset + parsed.pageSize).map((record) => record.item),
      total: matching.length
    };
  }

  updateTaskItem(ownerUserId: string, taskItemId: string, input: UpdateTaskItemInput): TaskItem {
    const parsed = updateTaskItemInputSchema.parse(input);
    const record = this.taskItems.get(taskItemId);
    if (!record || record.ownerUserId !== ownerUserId) {
      throw new SpaceNotFoundError(`Task item ${taskItemId} was not found.`);
    }
    // Tasks are keyed by their objective (upsertTaskItem), as in the Postgres store.
    const contentHash = parsed.objective === undefined ? record.contentHash : createHash("sha256").update(parsed.objective).digest("hex");
    if ([...this.taskItems.values()].some((other) => other !== record && other.ownerUserId === ownerUserId && other.contentHash === contentHash)) {
      throw withHoldCode(new SpaceConflictError("Another task already has this exact objective."), "OBJECTIVE_TAKEN");
    }
    record.contentHash = contentHash;
    const pending = record.item.schedule;
    const given = resolveTaskScheduleZone(parsed.schedule, ownerWorkingTimeZone(this.getUserSettings(ownerUserId)));
    const schedule = given !== undefined ? given : pending && { recurrence: pending.recurrence, timeZone: pending.timeZone };
    const nextRunAt = taskScheduleNextRunAt(schedule, parsed.status ?? record.item.status, Date.now(), pending,
      { createdAt: record.item.createdAt, lastRunAt: pending?.lastRunAt ?? null });
    const updated = taskItemSchema.parse({
      ...record.item,
      ...(parsed.title !== undefined ? { title: parsed.title } : {}),
      ...(parsed.objective !== undefined ? { objective: parsed.objective } : {}),
      ...(parsed.status !== undefined ? { status: parsed.status } : {}),
      ...(parsed.trigger !== undefined ? { trigger: parsed.trigger } : {}),
      ...(parsed.approval !== undefined ? { approval: parsed.approval } : {}),
      ...(parsed.runtimeId !== undefined ? { runtimeId: parsed.runtimeId } : {}),
      ...(parsed.planId !== undefined ? { planId: parsed.planId } : {}),
      characterCount: parsed.objective !== undefined ? Array.from(parsed.objective).length : record.item.characterCount,
      lastUsedAt: nowIso(),
      schedule: schedule ? { ...schedule, nextRunAt, lastRunAt: pending?.lastRunAt ?? null, lastOutcome: pending?.lastOutcome ?? null,
        scheduledSince: scheduledSince(nextRunAt, pending, nowIso()) } : null
    });
    record.item = updated;
    return updated;
  }

  bindTaskItem(ownerUserId: string, taskItemId: string, binding: TaskItemBinding): TaskItem {
    const record = this.taskItems.get(taskItemId);
    if (!record || record.ownerUserId !== ownerUserId) throw new SpaceNotFoundError(`Task item ${taskItemId} was not found.`);
    record.item = taskItemSchema.parse({ ...record.item, ...binding, lastUsedAt: nowIso() });
    return record.item;
  }

  dueTaskSchedules(nowIso: string, limit?: number): Array<TaskItem & { ownerUserId: string }> {
    const now = Date.parse(nowIso);
    return [...this.taskItems.values()].map((record) => ({ ...record.item, ownerUserId: record.ownerUserId }))
      .filter((item) => item.schedule?.nextRunAt && Date.parse(item.schedule.nextRunAt) <= now)
      .sort((left, right) => Date.parse(left.schedule!.nextRunAt!) - Date.parse(right.schedule!.nextRunAt!))
      .slice(0, limit);
  }

  claimTaskSchedule(taskItemId: string, expectedNextRunAt: string, update: TaskScheduleClaim): boolean {
    const record = this.taskItems.get(taskItemId);
    const schedule = record?.item.schedule;
    if (!record || !schedule || schedule.nextRunAt !== expectedNextRunAt) return false;
    const typed = update.status === "RUNNING" && update.typed !== false;
    record.item = taskItemSchema.parse({ ...record.item, schedule: { ...schedule, nextRunAt: update.nextRunAt,
      lastOutcome: update.outcome.slice(0, 500), lastRunAt: update.status === "RUNNING" ? update.at : schedule.lastRunAt } });
    this.pushTaskRun({ ownerUserId: record.ownerUserId, taskId: record.item.id, taskTitle: record.item.title, roomId: update.roomId ?? record.item.roomId,
      paneId: update.paneId ?? record.item.paneId, dueAt: expectedNextRunAt, at: update.at, status: update.status, typed, detail: update.outcome.slice(0, 500),
      reason: taskRunReasonOf(update.status, update), input: update.input ?? null, runtimeId: update.runtimeId ?? null, modelId: update.modelId ?? null });
    return true;
  }

  private pushTaskRun(run: Pick<TaskRun, "taskId" | "taskTitle" | "roomId" | "paneId" | "dueAt" | "at" | "status" | "typed" | "detail"> & Partial<TaskStepRun> & { ownerUserId: string }): string {
    const id = String((Number(this.taskRuns.at(-1)?.id ?? 0)) + 1);
    // shortcut: the in-memory store keeps no events or ended time (the database's trigger writes them); add them here if a test needs them.
    this.taskRuns.push({ reportAt: null, report: null, decisionId: null, stepId: null, parentRunId: null, input: null, output: null, reason: null, runtimeId: null,
      modelId: null, endedAt: null, events: [], ...run, id });
    return id;
  }

  listTaskRuns(ownerUserId: string, query: ListTaskRunsQuery & { since?: string }): TaskRunListResponse {
    const mine = this.taskRuns.filter((run) => run.ownerUserId === ownerUserId && !run.parentRunId && (!query.since || run.at >= query.since)).reverse();
    const ofTask = mine.filter((run) => !query.taskId || run.taskId === query.taskId);
    const page = ofTask.filter((run) => (!query.before || Number(run.id) < Number(query.before)) && (!query.status || run.status === query.status)
      && (!query.reason || run.reason === query.reason));
    const counts = Object.fromEntries(TASK_RUN_STATUSES.map((status) => [status, ofTask.filter((run) => run.status === status).length])) as TaskRunListResponse["counts"];
    const tasks = new Map<string, { taskId: string; title: string; runs: number }>();
    for (const run of mine) {
      const task = tasks.get(run.taskId) ?? tasks.set(run.taskId, { taskId: run.taskId, title: run.taskTitle, runs: 0 }).get(run.taskId)!;
      task.runs += 1;
    }
    const named = (stored: (typeof this.taskRuns)[number]) => {
      const run = without(stored, "ownerUserId");
      const pane = run.paneId ? this.panes.get(run.paneId) : undefined;
      const room = this.rooms.get(pane?.roomId ?? run.roomId ?? "");
      return { ...run, roomId: room?.id ?? run.roomId, roomName: room?.name ?? null, paneName: pane ? pane.paneName ?? pane.title : null };
    };
    const runs = page.slice(0, query.limit).map((stored) => ({ ...named(stored), steps: this.taskRuns.filter((step) => step.parentRunId === stored.id).map(named) }));
    const reasonCounts: TaskRunListResponse["reasonCounts"] = {};
    for (const run of ofTask) if (run.reason) reasonCounts[run.reason] = (reasonCounts[run.reason] ?? 0) + 1;
    return { runs, hasMore: page.length > query.limit, counts, reasonCounts, tasks: [...tasks.values()] };
  }

  noteTaskRunReport(ownerUserId: string, report: TaskRunReport): boolean {
    const run = this.taskRuns.filter((entry) => entry.ownerUserId === ownerUserId && entry.typed && entry.paneId === report.paneId && entry.at <= report.at).at(-1);
    const decided = taskRunStatusOfReport(report.status);
    if (!run || !(decided ? ["RUNNING", "WAITING", "NO_REPORT"].includes(run.status) : run.status === "RUNNING")) return false;
    const prepared = decided === "WAITING" && run.status === "RUNNING" && run.decisionId === null && this.taskItems.get(run.taskId)?.item.approval === "BEFORE_ACTION";
    Object.assign(run, { status: prepared ? "AWAITING_APPROVAL" : decided ?? run.status, reportAt: report.at, report: report.summary.slice(0, 500),
      output: [report.summary, report.body].filter(Boolean).join("\n\n"), reason: decided ? taskRunReasonOf(decided, report) : run.reason });
    if (report.status === "TURN_END" || report.status === "PROGRESS") this.turnEndedRuns.add(run.id); else this.turnEndedRuns.delete(run.id);
    return true;
  }

  setTaskWorkflow(ownerUserId: string, taskItemId: string, workflow: TaskWorkflow | null): TaskItem {
    const record = this.taskItems.get(taskItemId);
    if (!record || record.ownerUserId !== ownerUserId) throw new SpaceNotFoundError(`Task item ${taskItemId} was not found.`);
    record.item = taskItemSchema.parse({ ...record.item, workflow, lastUsedAt: nowIso() });
    return record.item;
  }

  startTaskWorkflowRun(ownerUserId: string, taskItemId: string, run: { at: string; detail: string; stepId?: string; input?: string | null }): string {
    const record = this.taskItems.get(taskItemId);
    if (!record || record.ownerUserId !== ownerUserId) throw new SpaceNotFoundError(`Task item ${taskItemId} was not found.`);
    return this.pushTaskRun({ ownerUserId, taskId: taskItemId, taskTitle: record.item.title, roomId: record.item.roomId, paneId: null, dueAt: run.at, at: run.at,
      status: "RUNNING", typed: false, detail: run.detail.slice(0, 500), stepId: run.stepId ?? null, input: run.input ?? null });
  }

  activeTaskWorkflowRuns(): ActiveTaskWorkflowRun[] {
    return this.taskRuns.filter((run) => run.status === "RUNNING" && !run.typed && !run.parentRunId).map((run) => ({ id: run.id, ownerUserId: run.ownerUserId,
      taskId: run.taskId, taskTitle: run.taskTitle, at: run.at, stepId: run.stepId, input: run.input,
      steps: this.taskRuns.filter((step) => step.parentRunId === run.id).map((step) => ({ ...without(step, "ownerUserId"), roomName: null, paneName: null })) }));
  }

  insertTaskStepRun(parentRunId: string, step: NewTaskStepRun): string {
    const parent = this.taskRuns.find((run) => run.id === parentRunId);
    if (!parent) throw new SpaceNotFoundError(`Task run ${parentRunId} was not found.`);
    return this.pushTaskRun({ ownerUserId: parent.ownerUserId, taskId: parent.taskId, taskTitle: parent.taskTitle, roomId: step.roomId ?? null, paneId: step.paneId ?? null,
      dueAt: parent.dueAt, at: step.at, status: step.status, typed: step.typed ?? false, detail: step.detail.slice(0, 500), stepId: step.stepId, parentRunId,
      input: step.input ?? null, output: step.output ?? null });
  }

  updateTaskRun(runId: string, expectedStatus: TaskRunStatus, update: TaskRunUpdate): boolean {
    const run = this.taskRuns.find((entry) => entry.id === runId);
    if (!run || run.status !== expectedStatus) return false;
    Object.assign(run, Object.fromEntries(Object.entries({ ...update, detail: update.detail?.slice(0, 500) }).filter(([, value]) => value !== undefined)));
    return true;
  }

  lastTaskStepOutputs(ownerUserId: string, taskItemId: string, stepIds: string[]): string[] {
    return stepIds.flatMap((stepId) => this.taskRuns.filter((run) => run.ownerUserId === ownerUserId && run.taskId === taskItemId && run.stepId === stepId
      && run.status === "SUCCEEDED" && run.output !== null).at(-1)?.output ?? []);
  }

  awaitingApprovalTaskRuns(): AwaitingApprovalTaskRun[] {
    return this.taskRuns.filter((run) => run.status === "AWAITING_APPROVAL" && !run.stepId).map(({ id, ownerUserId, taskId, taskTitle, roomId, paneId, report, decisionId }) =>
      ({ id, ownerUserId, taskId, taskTitle, roomId, paneId, report, decisionId }));
  }

  updateAwaitingTaskRun(runId: string, expectedDecisionId: string | null, update: AwaitingTaskRunUpdate): boolean {
    const run = this.taskRuns.find((entry) => entry.id === runId);
    if (!run || run.status !== "AWAITING_APPROVAL" || run.decisionId !== expectedDecisionId) return false;
    Object.assign(run, { decisionId: update.decisionId ?? run.decisionId, status: update.status ?? run.status, detail: update.detail?.slice(0, 500) ?? run.detail });
    return true;
  }

  setTaskWebhookTokenHash(ownerUserId: string, taskItemId: string, tokenHash: string): TaskItem {
    const record = this.taskItems.get(taskItemId);
    if (!record || record.ownerUserId !== ownerUserId) throw new SpaceNotFoundError(`Task item ${taskItemId} was not found.`);
    record.webhookTokenHash = tokenHash;
    delete record.webhookSecretSealed;
    record.item = taskItemSchema.parse({ ...record.item, trigger: "WEBHOOK", webhookSigning: "BEARER" });
    return record.item;
  }

  setTaskWebhookSecret(ownerUserId: string, taskItemId: string, signing: Exclude<TaskItem["webhookSigning"], "BEARER">, secretSealed: string): TaskItem {
    const record = this.taskItems.get(taskItemId);
    if (!record || record.ownerUserId !== ownerUserId) throw new SpaceNotFoundError(`Task item ${taskItemId} was not found.`);
    delete record.webhookTokenHash;
    record.webhookSecretSealed = secretSealed;
    record.item = taskItemSchema.parse({ ...record.item, trigger: "WEBHOOK", webhookSigning: signing });
    return record.item;
  }

  taskWebhookAuth(taskItemId: string): TaskWebhookAuth | null {
    const record = this.taskItems.get(taskItemId);
    if (!record || record.item.trigger !== "WEBHOOK" || record.item.status !== "OPEN") return null;
    return { ownerUserId: record.ownerUserId, signing: record.item.webhookSigning, tokenHash: record.webhookTokenHash ?? null, secretSealed: record.webhookSecretSealed ?? null };
  }

  fireTaskWebhook(taskItemId: string, payload: string, nowIso: string, deliveryId: string | null): TaskWebhookFire {
    const record = this.taskItems.get(taskItemId);
    if (!record || record.item.trigger !== "WEBHOOK" || record.item.status !== "OPEN") return "UNAUTHORIZED";
    if (deliveryId && record.webhookDeliveries?.has(deliveryId)) return "DUPLICATE";
    if (record.item.schedule?.nextRunAt) return "PENDING";
    if (deliveryId) (record.webhookDeliveries ??= new Map()).set(deliveryId, nowIso);
    const schedule = record.item.schedule;
    record.item = taskItemSchema.parse({ ...record.item, triggerPayload: payload, lastUsedAt: nowIso, schedule: { recurrence: { kind: "ONCE", at: nowIso },
      timeZone: schedule?.timeZone ?? "UTC", nextRunAt: nowIso, lastRunAt: schedule?.lastRunAt ?? null, lastOutcome: schedule?.lastOutcome ?? null, scheduledSince: nowIso } });
    return "FIRED";
  }

  pruneTaskRuns(nowIso: string): number {
    const before = this.taskRuns.length;
    this.taskRuns = this.taskRuns.filter((run) => run.at >= historySince(this.getUserSettings(run.ownerUserId), Date.parse(nowIso)));
    for (const record of this.taskItems.values()) {
      const since = historySince(this.getUserSettings(record.ownerUserId), Date.parse(nowIso));
      for (const [id, at] of record.webhookDeliveries ?? []) if (at < since) record.webhookDeliveries!.delete(id);
    }
    return before - this.taskRuns.length;
  }

  settleTaskRuns(nowIso: string): number {
    const before = Date.parse(nowIso) - TASK_RUN_NO_REPORT_MS;
    const stale = this.taskRuns.filter((run) => run.status === "RUNNING" && run.typed && Date.parse(run.reportAt ?? run.at) < before);
    for (const run of stale) Object.assign(run, this.turnEndedRuns.has(run.id) ? { status: "SUCCEEDED", reason: null } : { status: "NO_REPORT", reason: "NO_REPORT_TIMEOUT" });
    return stale.length;
  }

  deleteTaskItem(ownerUserId: string, taskItemId: string): TaskItem {
    const record = this.taskItems.get(taskItemId);
    if (!record || record.ownerUserId !== ownerUserId) {
      throw new SpaceNotFoundError(`Task item ${taskItemId} was not found.`);
    }
    this.taskItems.delete(taskItemId);
    return record.item;
  }

  clearTaskItems(ownerUserId: string): number {
    let deleted = 0;
    for (const [taskItemId, record] of this.taskItems.entries()) {
      if (record.ownerUserId !== ownerUserId) continue;
      this.taskItems.delete(taskItemId);
      deleted += 1;
    }
    return deleted;
  }

  private initializeUserLinks(ownerUserId: string) {
    if (this.initializedUserLinkLibraries.has(ownerUserId)) return;
    this.initializedUserLinkLibraries.add(ownerUserId);
    const timestamp = nowIso();
    defaultUserLinks.forEach((seed, sortOrder) => {
      const item = userLinkSchema.parse({ id: makeSpaceId("link"), ...seed, sortOrder, createdAt: timestamp, updatedAt: timestamp });
      this.userLinks.set(item.id, { ownerUserId, item });
    });
  }

  listUserLinks(ownerUserId: string, query: ListUserLinksQuery = { isQuick: undefined, page: 1, pageSize: 25 }): UserLinkListResult {
    this.initializeUserLinks(ownerUserId);
    const parsed = listUserLinksQuerySchema.parse(query);
    const search = parsed.q?.toLocaleLowerCase();
    const matching = [...this.userLinks.values()]
      .filter((record) => record.ownerUserId === ownerUserId)
      .filter((record) => parsed.category === undefined || record.item.category === parsed.category)
      .filter((record) => parsed.isQuick === undefined || record.item.isQuick === parsed.isQuick)
      .filter((record) => !search || `${record.item.title}\n${record.item.description}`.toLocaleLowerCase().includes(search))
      .sort((left, right) => left.item.sortOrder - right.item.sortOrder || left.item.createdAt.localeCompare(right.item.createdAt));
    const offset = (parsed.page - 1) * parsed.pageSize;
    return { items: matching.slice(offset, offset + parsed.pageSize).map((record) => record.item), total: matching.length };
  }

  createUserLink(input: CreateUserLinkInput): UserLink {
    const { ownerUserId, ...request } = input;
    const parsed = createUserLinkRequestSchema.parse(request);
    const duplicate = [...this.userLinks.values()].some((record) => record.ownerUserId === ownerUserId && record.item.url === parsed.url);
    if (duplicate) throw new SpaceConflictError("A link with this URL already exists.");
    const sortOrder = Math.max(-1, ...[...this.userLinks.values()].filter((record) => record.ownerUserId === ownerUserId).map((record) => record.item.sortOrder)) + 1;
    const timestamp = nowIso();
    const item = userLinkSchema.parse({ id: makeSpaceId("link"), ...parsed, sortOrder, createdAt: timestamp, updatedAt: timestamp });
    this.userLinks.set(item.id, { ownerUserId, item });
    return item;
  }

  updateUserLink(ownerUserId: string, linkId: string, input: UpdateUserLinkRequest): UserLink {
    const record = this.userLinks.get(linkId);
    if (!record || record.ownerUserId !== ownerUserId) throw new SpaceNotFoundError(`Link ${linkId} was not found.`);
    const parsed = updateUserLinkRequestSchema.parse(input);
    const item = userLinkSchema.parse({ ...record.item, ...parsed, updatedAt: nowIso() });
    const duplicate = [...this.userLinks.values()].some((candidate) => candidate.ownerUserId === ownerUserId && candidate.item.id !== linkId && candidate.item.url === item.url);
    if (duplicate) throw new SpaceConflictError("A link with this URL already exists.");
    this.userLinks.set(linkId, { ownerUserId, item });
    return item;
  }

  deleteUserLink(ownerUserId: string, linkId: string): UserLink {
    const record = this.userLinks.get(linkId);
    if (!record || record.ownerUserId !== ownerUserId) throw new SpaceNotFoundError(`Link ${linkId} was not found.`);
    this.userLinks.delete(linkId);
    return record.item;
  }

  listRooms(ownerUserId?: string | null): Room[] {
    const all = [...this.rooms.values()].map((r) => {
      if (!r.projectPath) {
        r.projectPath = SPACE_INSTALL_ROOT;
      }
      return r;
    }).sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt));
    if (ownerUserId) {
      return all.filter((r) => r.ownerUserId === ownerUserId || (!r.ownerUserId && ownerUserId === "user:operator"));
    }
    return all;
  }

  listUsersWithRoomCounts(): AdminUserItem[] {
    const counts = new Map<string, number>();
    for (const r of this.rooms.values()) {
      if (r.ownerUserId) counts.set(r.ownerUserId, (counts.get(r.ownerUserId) ?? 0) + 1);
    }
    return [
      {
        id: "user:operator",
        email: "space@space.local",
        role: "ADMIN",
        roomCount: counts.get("user:operator") ?? this.rooms.size,
        createdAt: nowIso(),
        updatedAt: nowIso()
      }
    ];
  }

  updateUserRole(userId: string, role: "ADMIN" | "USER"): AuthUser {
    const existing = this.users.get(userId);
    const updated: AuthUser = {
      id: userId,
      email: existing?.email ?? "user@example.com",
      role,
      googleId: existing?.googleId,
      avatarUrl: existing?.avatarUrl
    };
    this.users.set(userId, updated);
    return updated;
  }

  ensureUserStarterRoom(userId: string, email: string, traceId = makeSpaceId("trace")): Room | null {
    if (this.userStarterRoomInitialized.has(userId)) {
      return null;
    }
    this.userStarterRoomInitialized.add(userId);
    const existing = [...this.rooms.values()].find((r) => (r.ownerUserId === userId || !r.ownerUserId) && r.name === "Getting Started")
      ?? [...this.rooms.values()].find((r) => r.ownerUserId === userId);
    if (existing) return existing;
    const room = this.createRoom({ name: "Getting Started", initialPaneCount: 0, projectPath: SPACE_INSTALL_ROOT }, traceId, userId);
    this.createPanes(
      [
        {
          roomId: room.id,
          ...starterPaneFor(this.managedBox),
          mode: "TERMINAL",
          cwd: SPACE_INSTALL_ROOT
        }
      ],
      traceId
    );
    return room;
  }

  listRunningCliSessionCountsByRoom(runtimeIds?: string[]): RoomCliActivity[] {
    const allowedRuntimeIds = runtimeIds ? new Set(runtimeIds) : null;
    const paneCounts = new Map<string, number>();
    const paneModes = new Map<string, Set<Pane["mode"]>>();
    for (const pane of this.panes.values()) {
      if (pane.isClosed || isEngineerTab(pane)) continue;
      paneCounts.set(pane.roomId, (paneCounts.get(pane.roomId) ?? 0) + 1);
      paneModes.set(pane.roomId, (paneModes.get(pane.roomId) ?? new Set()).add(pane.mode));
    }
    const runningCounts = new Map<string, number>();
    const runningRuntimeIds = new Map<string, Set<string>>();
    for (const session of this.paneCliSessions.values()) {
      if (session.status !== "RUNNING") continue;
      if (allowedRuntimeIds && !allowedRuntimeIds.has(session.runtimeId)) continue;
      const sessionPane = this.panes.get(session.paneId);
      if (!sessionPane || sessionPane.isClosed || sessionPane.mode !== "TERMINAL" || isEngineerTab(sessionPane)) continue;
      runningCounts.set(session.roomId, (runningCounts.get(session.roomId) ?? 0) + 1);
      const roomRuntimeIds = runningRuntimeIds.get(session.roomId) ?? new Set<string>();
      roomRuntimeIds.add(session.runtimeId);
      runningRuntimeIds.set(session.roomId, roomRuntimeIds);
    }
    return this.listRooms().map((room) => ({
      roomId: room.id,
      runningCliCount: runningCounts.get(room.id) ?? 0,
      paneCount: paneCounts.get(room.id) ?? 0,
      runtimeIds: [...(runningRuntimeIds.get(room.id) ?? [])].sort(),
      paneModes: [...(paneModes.get(room.id) ?? [])].sort()
    }));
  }

  listCliRuntimeSettings(): CliRuntimeSetting[] {
    return cliToggleRuntimeIds.map((runtimeId) => this.getCliRuntimeSetting(runtimeId));
  }

  getCliRuntimeSetting(runtimeId: CliToggleRuntimeId): CliRuntimeSetting {
    const parsedRuntimeId = cliToggleRuntimeIdSchema.parse(runtimeId);
    return boxCliRuntimeSetting(this.managedBox, this.cliRuntimeSettings.get(parsedRuntimeId) ?? cliRuntimeSettingSchema.parse({
      runtimeId: parsedRuntimeId,
      enabled: true,
      vpnEnabled: false,
      updatedAt: this.cliRuntimeSettingsDefaultUpdatedAt,
      updatedBy: null
    }));
  }

  updateCliRuntimeSetting(
    runtimeId: CliToggleRuntimeId,
    input: UpdateCliRuntimeSettingInput,
    updatedBy: string
  ): CliRuntimeSetting {
    const parsedRuntimeId = cliToggleRuntimeIdSchema.parse(runtimeId);
    const parsed = updateCliRuntimeSettingInputSchema.parse(input);
    const setting = cliRuntimeSettingSchema.parse({
      runtimeId: parsedRuntimeId,
      enabled: parsed.enabled,
      vpnEnabled: this.getCliRuntimeSetting(parsedRuntimeId).vpnEnabled,
      updatedAt: nowIso(),
      updatedBy: idSchema.parse(updatedBy)
    });
    this.cliRuntimeSettings.set(parsedRuntimeId, setting);
    return setting;
  }

  updateCliRuntimeVpnSetting(
    runtimeId: CliToggleRuntimeId,
    input: UpdateCliRuntimeVpnInput,
    updatedBy: string
  ): CliRuntimeSetting {
    const parsedRuntimeId = cliToggleRuntimeIdSchema.parse(runtimeId);
    const parsed = updateCliRuntimeVpnInputSchema.parse(input);
    const current = this.getCliRuntimeSetting(parsedRuntimeId);
    const setting = cliRuntimeSettingSchema.parse({
      ...current,
      vpnEnabled: parsed.enabled,
      updatedAt: nowIso(),
      updatedBy: idSchema.parse(updatedBy)
    });
    this.cliRuntimeSettings.set(parsedRuntimeId, setting);
    return setting;
  }

  getToolRoutingState(): ToolRoutingStateV1 {
    return structuredClone(this.toolRoutingState);
  }

  updateToolRoutingState(state: ToolRoutingStateV1, expectedRevision: number): ToolRoutingStateV1 {
    if (this.toolRoutingState.revision !== expectedRevision) throw new SpaceConflictError("Routing policy changed; reload before saving.");
    this.toolRoutingState = toolRoutingStateSchema.parse({ ...state, revision: expectedRevision + 1 });
    return this.getToolRoutingState();
  }

  listAgentToolAssignments(): AgentToolAssignment[] {
    return [...this.agentToolAssignments.values()].sort(
      (left, right) => left.toolId.localeCompare(right.toolId) || left.kind.localeCompare(right.kind)
    );
  }

  getAgentToolAssignment(toolId: string): AgentToolAssignment | null {
    return this.agentToolAssignments.get(idSchema.parse(toolId)) ?? null;
  }

  updateAgentToolAssignment(
    toolId: string,
    input: UpdateAgentToolAssignmentInput,
    updatedBy: string
  ): AgentToolAssignment {
    const parsedToolId = idSchema.parse(toolId);
    if (!parsedToolId) {
      throw new SpaceConflictError("Agent tool assignment requires a non-empty toolId.");
    }
    const parsed = updateAgentToolAssignmentInputSchema.parse(input);
    const existing = this.agentToolAssignments.get(parsedToolId);
    const assignment = agentToolAssignmentSchema.parse({
      toolId: parsedToolId,
      kind: existing?.kind ?? parsed.kind,
      scope: parsed.scope,
      runtimeIds: parsed.runtimeIds,
      updatedAt: nowIso(),
      updatedBy: idSchema.parse(updatedBy)
    });
    this.agentToolAssignments.set(parsedToolId, assignment);
    return assignment;
  }

  deleteAgentToolAssignment(toolId: string): AgentToolAssignment | null {
    const parsedToolId = idSchema.parse(toolId);
    const existing = this.agentToolAssignments.get(parsedToolId);
    if (!existing) return null;
    this.agentToolAssignments.delete(parsedToolId);
    return existing;
  }

  createAdminOperationRun(input: CreateAdminOperationRunInput): AdminOperationRun {
    const parsed = createAdminOperationRunInputSchema.parse(input);
    const timestamp = nowIso();
    const run = adminOperationRunSchema.parse({
      id: makeSpaceId("admin_run"),
      operationType: parsed.operationType,
      status: "QUEUED",
      actorUserId: parsed.actorUserId,
      summary: parsed.summary,
      result: parsed.result ?? {},
      createdAt: timestamp,
      startedAt: null,
      finishedAt: null,
      updatedAt: timestamp
    });
    this.adminOperationRuns.set(run.id, run);
    return run;
  }

  getAdminOperationRun(runId: string): AdminOperationRun | null {
    return this.adminOperationRuns.get(idSchema.parse(runId)) ?? null;
  }

  listAdminOperationRuns(): AdminOperationRun[] {
    return [...this.adminOperationRuns.values()]
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id));
  }

  updateAdminOperationRun(runId: string, input: UpdateAdminOperationRunInput): AdminOperationRun {
    const parsedRunId = idSchema.parse(runId);
    const existing = this.adminOperationRuns.get(parsedRunId);
    if (!existing) {
      throw new SpaceNotFoundError(`Admin operation ${parsedRunId} was not found.`);
    }
    const parsed = updateAdminOperationRunInputSchema.parse(input);
    const run = adminOperationRunSchema.parse({
      ...existing,
      ...parsed,
      updatedAt: nowIso()
    });
    this.adminOperationRuns.set(parsedRunId, run);
    return run;
  }

  appendCliMaintenanceEvent(input: CreateCliMaintenanceEventInput): CliMaintenanceEvent {
    const parsed = createCliMaintenanceEventInputSchema.parse({
      ...input,
      diagnostics: redactCliMaintenanceDiagnostics(input.diagnostics)
    });
    const run = this.adminOperationRuns.get(parsed.runId);
    if (!run || !run.operationType.startsWith("CLI_MAINTENANCE_")) {
      throw new SpaceNotFoundError(`CLI maintenance run ${parsed.runId} was not found.`);
    }
    const sequence = [...this.cliMaintenanceEvents.values()]
      .filter((event) => event.runId === parsed.runId)
      .reduce((highest, event) => Math.max(highest, event.sequence), 0) + 1;
    const event = cliMaintenanceEventSchema.parse({
      ...parsed,
      id: makeSpaceId("cli_maintenance_event"),
      sequence,
      createdAt: nowIso()
    });
    this.cliMaintenanceEvents.set(event.id, event);
    return event;
  }

  listCliMaintenanceEvents(runId: string, afterSequence = 0, limit = 500): CliMaintenanceEvent[] {
    const parsedRunId = idSchema.parse(runId);
    const parsedAfterSequence = z.number().int().min(0).parse(afterSequence);
    const boundedLimit = Math.max(1, Math.min(Math.trunc(limit), 1_000));
    return [...this.cliMaintenanceEvents.values()]
      .filter((event) => event.runId === parsedRunId && event.sequence > parsedAfterSequence)
      .sort((left, right) => left.sequence - right.sequence || left.id.localeCompare(right.id))
      .slice(0, boundedLimit);
  }

  createCliMaintenanceAuthHandoff(input: CreateCliMaintenanceAuthHandoffInput): CliMaintenanceAuthHandoff {
    const parsed = createCliMaintenanceAuthHandoffInputSchema.parse(input);
    const run = this.adminOperationRuns.get(parsed.runId);
    if (!run || !run.operationType.startsWith("CLI_MAINTENANCE_")) {
      throw new SpaceNotFoundError(`CLI maintenance run ${parsed.runId} was not found.`);
    }
    const duplicate = [...this.cliMaintenanceAuthHandoffs.values()].find(
      (handoff) => handoff.runId === parsed.runId && handoff.runtimeId === parsed.runtimeId
    );
    if (duplicate) {
      throw new SpaceConflictError(`CLI auth handoff for ${parsed.runtimeId} already exists in ${parsed.runId}.`);
    }
    const timestamp = nowIso();
    const handoff = cliMaintenanceAuthHandoffSchema.parse({
      ...parsed,
      id: makeSpaceId("cli_auth_handoff"),
      status: "PENDING",
      attemptCount: 0,
      safeErrorCode: null,
      createdAt: timestamp,
      updatedAt: timestamp,
      completedAt: null
    });
    this.cliMaintenanceAuthHandoffs.set(handoff.id, handoff);
    return handoff;
  }

  updateCliMaintenanceAuthHandoff(
    handoffId: string,
    input: UpdateCliMaintenanceAuthHandoffInput
  ): CliMaintenanceAuthHandoff {
    const parsedHandoffId = idSchema.parse(handoffId);
    const existing = this.cliMaintenanceAuthHandoffs.get(parsedHandoffId);
    if (!existing) {
      throw new SpaceNotFoundError(`CLI auth handoff ${parsedHandoffId} was not found.`);
    }
    const parsed = updateCliMaintenanceAuthHandoffInputSchema.parse(input);
    const timestamp = nowIso();
    const nextStatus = parsed.status ?? existing.status;
    const terminal = ["COMPLETED", "FAILED", "CANCELLED"].includes(nextStatus);
    const handoff = cliMaintenanceAuthHandoffSchema.parse({
      ...existing,
      ...parsed,
      status: nextStatus,
      updatedAt: timestamp,
      completedAt: terminal ? (existing.completedAt ?? timestamp) : null
    });
    this.cliMaintenanceAuthHandoffs.set(handoff.id, handoff);
    return handoff;
  }

  listCliMaintenanceAuthHandoffs(runId: string): CliMaintenanceAuthHandoff[] {
    const parsedRunId = idSchema.parse(runId);
    return [...this.cliMaintenanceAuthHandoffs.values()]
      .filter((handoff) => handoff.runId === parsedRunId)
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));
  }

  listSourceControlConnections(): SourceControlConnectionRecord[] {
    return (["gitea", "github"] as const).map((provider) => this.getSourceControlConnection(provider));
  }

  getSourceControlConnection(provider: SourceControlProvider): SourceControlConnectionRecord {
    const parsedProvider = sourceControlProviderSchema.parse(provider);
    const existing = this.sourceControlConnections.get(parsedProvider);
    if (existing) return existing;
    const { repositoryOwner, repositoryName } = defaultSourceControlRepository;
    return {
      ...sourceControlConnectionSchema.parse({
        provider: parsedProvider,
        repositoryOwner,
        repositoryName,
        accountLogin: null,
        status: "DISCONNECTED",
        secretConfigured: false,
        lastVerifiedAt: null,
        lastVerificationCode: "NOT_VERIFIED",
        updatedAt: "1970-01-01T00:00:00.000Z"
      }),
      secretRef: null
    };
  }

  upsertSourceControlConnection(input: UpsertSourceControlConnectionInput): SourceControlConnectionRecord {
    const provider = sourceControlProviderSchema.parse(input.provider);
    const secretRef = input.secretRef === null
      ? null
      // format: id-prefix
      : z.string().regex(/^source_control_(?:gitea|github)_[A-Za-z0-9_-]{8,96}$/).parse(input.secretRef);
    const connection = {
      ...sourceControlConnectionSchema.parse({
        provider,
        repositoryOwner: defaultSourceControlRepository.repositoryOwner,
        repositoryName: defaultSourceControlRepository.repositoryName,
        accountLogin: input.accountLogin,
        status: input.connectionStatus,
        secretConfigured: secretRef !== null,
        lastVerifiedAt: input.lastVerifiedAt,
        lastVerificationCode: input.lastVerificationCode,
        updatedAt: nowIso()
      }),
      secretRef
    };
    this.sourceControlConnections.set(provider, connection);
    return connection;
  }

  createReleasePreview(input: CreateReleasePreviewStoreInput, actorUserId: string | null): ReleasePreviewRecord {
    const preview = releasePreviewSchema.parse({
      ...input,
      id: makeSpaceId("release_preview"),
      createdAt: nowIso()
    });
    const record = {
      ...preview,
      actorUserId: actorUserId === null ? null : idSchema.parse(actorUserId)
    };
    this.releasePreviews.set(record.id, record);
    return record;
  }

  getReleasePreview(previewId: string): ReleasePreviewRecord | null {
    return this.releasePreviews.get(idSchema.parse(previewId)) ?? null;
  }

  getRoom(roomId: string): Room {
    const room = this.rooms.get(roomId);
    if (!room) {
      throw new SpaceNotFoundError(`Room ${roomId} was not found.`);
    }
    if (!room.projectPath) {
      room.projectPath = SPACE_INSTALL_ROOT;
    }
    return room;
  }

  createRoom(input: CreateRoomStoreInput, traceId = makeSpaceId("trace"), ownerUserId?: string | null): Room {
    const timestamp = nowIso();
    const room: Room = {
      id: makeSpaceId("room"),
      name: input.name,
      description: input.description ?? null,
      projectPath: input.projectPath ?? SPACE_INSTALL_ROOT,
      kind: input.kind ?? "WORKSPACE",
      order: this.rooms.size,
      paneLayoutColumns: null,
      paneLayoutHeight: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
      archivedAt: null,
      paneCap: ACTIVE_PANE_CAP,
      traceId,
      ownerUserId: ownerUserId ?? null
    };

    this.rooms.set(room.id, room);
    this.appendEvent({
      roomId: room.id,
      paneId: null,
      turnId: null,
      traceId,
      type: "ROOM_CREATED",
      message: `Room ${room.name} created.`,
      payload: { initialPaneCount: input.initialPaneCount }
    });

    for (let index = 0; index < input.initialPaneCount; index += 1) {
      this.createPane(
        {
          roomId: room.id,
          title: defaultPaneTitles[index] ?? `Agent ${index + 1}`,
          mode: index === 4 ? "BROWSER" : "CHAT"
        },
        traceId
      );
    }

    return room;
  }

  updateRoom(roomId: string, input: UpdateRoomInput, traceId = makeSpaceId("trace")): Room {
    const room = this.getRoom(roomId);
    const updated: Room = {
      ...room,
      name: input.name,
      description: input.description ?? room.description,
      projectPath: input.projectPath !== undefined ? input.projectPath : (room.projectPath ?? null),
      nousExcluded: input.nousExcluded ?? room.nousExcluded ?? false,
      copilotsOnly: input.copilotsOnly ?? room.copilotsOnly ?? false,
      updatedAt: nowIso(),
      traceId
    };
    this.rooms.set(roomId, updated);
    return updated;
  }

  updateRoomPaneLayout(
    roomId: string,
    input: UpdatePaneLayoutInput,
    traceId = makeSpaceId("trace")
  ): RoomPaneLayoutResult {
    const room = this.getRoom(roomId);
    const timestamp = nowIso();
    const updatedRoom: Room = {
      ...room,
      paneLayoutColumns: input.paneLayoutColumns !== undefined ? input.paneLayoutColumns : room.paneLayoutColumns,
      paneLayoutHeight: input.paneLayoutHeight !== undefined ? input.paneLayoutHeight : (room.paneLayoutHeight ?? 1),
      updatedAt: timestamp,
      traceId
    };
    const updatedPanes = this.listPanes(roomId).map((pane) => ({
      ...pane,
      columnSpan: 1 as const,
      isMaximized: false,
      updatedAt: timestamp
    }));

    this.rooms.set(roomId, updatedRoom);
    for (const pane of updatedPanes) this.panes.set(pane.id, pane);
    this.appendEvent({ roomId, paneId: null, turnId: null, traceId, type: "PANE_UPDATED",
      message: "Room pane layout updated.", payload: { roomPaneLayoutChanged: true } });
    return { room: updatedRoom, panes: updatedPanes };
  }

  reorderRooms(roomIds: string[], traceId = makeSpaceId("trace")): Room[] {
    const currentRooms = this.listRooms();
    const currentIds = currentRooms.map((room) => room.id);
    if (roomIds.length !== currentIds.length) {
      throw new SpaceConflictError("Room reorder payload must include every room exactly once.");
    }
    const nextIds = new Set(roomIds);
    if (nextIds.size !== roomIds.length || currentIds.some((roomId) => !nextIds.has(roomId))) {
      throw new SpaceConflictError("Room reorder payload must include every room exactly once.");
    }

    roomIds.forEach((roomId, index) => {
      const room = this.getRoom(roomId);
      this.rooms.set(roomId, {
        ...room,
        order: index,
        updatedAt: room.updatedAt,
        traceId
      });
    });

    return this.listRooms();
  }

  reorderPanes(roomId: string, paneIds: string[], traceId = makeSpaceId("trace")): Pane[] {
    this.getRoom(roomId);
    const currentActive = this.listPanes(roomId, false);
    const currentIds = currentActive.map((pane) => pane.id);
    if (paneIds.length !== currentIds.length) {
      throw new SpaceConflictError("Pane reorder payload must include every active pane of the room exactly once.");
    }
    const nextIds = new Set(paneIds);
    if (nextIds.size !== paneIds.length || currentIds.some((paneId) => !nextIds.has(paneId))) {
      throw new SpaceConflictError("Pane reorder payload must include every active pane of the room exactly once.");
    }
    const timestamp = nowIso();
    paneIds.forEach((paneId, index) => {
      const pane = this.getPane(paneId);
      this.panes.set(paneId, { ...pane, order: index, updatedAt: timestamp });
    });
    this.appendEvent({ roomId, paneId: null, turnId: null, traceId, type: "PANE_UPDATED",
      message: "Room panes reordered.", payload: { roomPaneLayoutChanged: true } });
    return this.listPanes(roomId, false);
  }

  deleteRoom(roomId: string): Room {
    const room = this.getRoom(roomId);
    const paneIds = new Set(
      [...this.panes.values()].filter((pane) => pane.roomId === roomId).map((pane) => pane.id)
    );
    const turnIds = new Set(
      [...this.turns.values()].filter((turn) => turn.roomId === roomId).map((turn) => turn.id)
    );

    this.rooms.delete(roomId);
    this.listRooms().forEach((remainingRoom, index) => {
      this.rooms.set(remainingRoom.id, { ...remainingRoom, order: index });
    });
    for (const paneId of paneIds) {
      this.panes.delete(paneId);
      this.agentPaneBindings.delete(paneId);
    }
    this.agentPaneSessions = new Map(
      [...this.agentPaneSessions.entries()].filter(([, session]) => session.roomId !== roomId && !paneIds.has(session.paneId))
    );
    const removedSpaceSessionIds = new Set(
      [...this.spaceAgentSessions.values()]
        .filter((session) => session.roomId === roomId || paneIds.has(session.paneId))
        .map((session) => session.sessionId)
    );
    this.spaceAgentSessions = new Map(
      [...this.spaceAgentSessions.entries()].filter(([, session]) => !removedSpaceSessionIds.has(session.sessionId))
    );
    this.spaceAgentMessages = new Map(
      [...this.spaceAgentMessages.entries()].filter(([, message]) => !removedSpaceSessionIds.has(message.sessionId))
    );
    this.spaceAgentRuns = new Map(
      [...this.spaceAgentRuns.entries()].filter(([, run]) => !removedSpaceSessionIds.has(run.sessionId))
    );
    const removedCliSessionIds = new Set(
      [...this.paneCliSessions.values()]
        .filter((session) => session.roomId === roomId || paneIds.has(session.paneId))
        .map((session) => session.sessionId)
    );
    this.paneCliSessions = new Map(
      [...this.paneCliSessions.entries()].filter(([, session]) => !removedCliSessionIds.has(session.sessionId))
    );
    this.paneCliTerminalControlLeases = new Map(
      [...this.paneCliTerminalControlLeases.entries()].filter(
        ([, lease]) => !removedCliSessionIds.has(lease.sessionId)
      )
    );
    this.paneCliTranscriptChunks = new Map(
      [...this.paneCliTranscriptChunks.entries()].filter(([, chunk]) => !removedCliSessionIds.has(chunk.sessionId))
    );
    this.paneCliCodexThreadOwnerships = new Map(
      [...this.paneCliCodexThreadOwnerships.entries()].filter(
        ([, ownership]) => !removedCliSessionIds.has(ownership.cliSessionId)
      )
    );
    const removedBrowserSessionIds = new Set(
      [...this.paneBrowserSessions.values()]
        .filter((session) => session.roomId === roomId || paneIds.has(session.paneId))
        .map((session) => session.sessionId)
    );
    this.paneBrowserSessions = new Map(
      [...this.paneBrowserSessions.entries()].filter(([, session]) => !removedBrowserSessionIds.has(session.sessionId))
    );
    this.browserControlLeases = new Map(
      [...this.browserControlLeases.entries()].filter(([, lease]) => lease.roomId !== roomId && !paneIds.has(lease.paneId))
    );
    this.browserCaptureJobs = new Map(
      [...this.browserCaptureJobs.entries()].filter(([, job]) => job.roomId !== roomId && !paneIds.has(job.paneId))
    );
    this.browserCaptureSegments = new Map(
      [...this.browserCaptureSegments.entries()].filter(([, segment]) => !removedBrowserSessionIds.has(segment.sessionId))
    );
    this.browserHandoffRequests = new Map(
      [...this.browserHandoffRequests.entries()].filter(
        ([, handoff]) => handoff.roomId !== roomId && !paneIds.has(handoff.paneId)
      )
    );
    for (const turnId of turnIds) {
      this.turns.delete(turnId);
    }
    this.workflows = new Map(
      [...this.workflows.entries()].map(([workflowId, workflow]) => [
        workflowId,
        workflow.roomId === roomId || (workflow.paneId && paneIds.has(workflow.paneId))
          ? { ...workflow, roomId: workflow.roomId === roomId ? null : workflow.roomId, paneId: workflow.paneId && paneIds.has(workflow.paneId) ? null : workflow.paneId }
          : workflow
      ])
    );
    this.events = this.events.filter((event) => event.roomId !== roomId);
    this.memoryEntries = this.memoryEntries.filter((entry) => entry.roomId !== roomId);
    this.artifacts = this.artifacts.map((artifact) =>
      artifact.roomId === roomId || (artifact.paneId && paneIds.has(artifact.paneId)) || (artifact.turnId && turnIds.has(artifact.turnId))
        ? {
            ...artifact,
            roomId: artifact.roomId === roomId ? null : artifact.roomId,
            paneId: artifact.paneId && paneIds.has(artifact.paneId) ? null : artifact.paneId,
            turnId: artifact.turnId && turnIds.has(artifact.turnId) ? null : artifact.turnId
          }
        : artifact
    );
    this.importCandidates = this.importCandidates.map((candidate) =>
      candidate.roomId === roomId ? { ...candidate, roomId: null } : candidate
    );
    this.reviewDecisions = this.reviewDecisions.filter((decision) => decision.roomId !== roomId);
    this.reviewChecks = this.reviewChecks.filter((check) => check.roomId !== roomId);
    this.reviewDiffs = this.reviewDiffs.filter((diff) => diff.roomId !== roomId);
    this.swarmTasks = this.swarmTasks.filter((task) => task.roomId !== roomId);
    this.swarmLocks = this.swarmLocks.filter((lock) => lock.roomId !== roomId);
    this.swarmMessages = this.swarmMessages.filter((message) => message.roomId !== roomId);
    this.swarmReconciles = this.swarmReconciles.filter((reconcile) => reconcile.roomId !== roomId);
    this.roomAgentPaneIds.delete(roomId);
    this.roomAgentTranscriptClearedAt.delete(roomId);
    this.roomAgentRequests = new Map(
      [...this.roomAgentRequests.entries()].filter(([, request]) => request.roomId !== roomId)
    );
    const removedMissionIds = new Set(
      [...this.roomAgentMissions.values()].filter((mission) => mission.roomId === roomId).map((mission) => mission.id)
    );
    this.roomAgentMissions = new Map(
      [...this.roomAgentMissions.entries()].filter(([, mission]) => mission.roomId !== roomId)
    );
    this.roomAgentActions = new Map(
      [...this.roomAgentActions.entries()].filter(([, action]) => !removedMissionIds.has(action.missionId))
    );
    this.roomAgentTaskRuns = new Map(
      [...this.roomAgentTaskRuns.entries()].filter(([, run]) => !removedMissionIds.has(run.missionId))
    );

    return room;
  }

  listPanes(roomId: string, includeClosed = false, withTabs = false): Pane[] {
    this.getRoom(roomId);
    return [...this.panes.values()]
      .filter((pane) => pane.roomId === roomId)
      .filter((pane) => (includeClosed || !pane.isClosed) && (withTabs || !isEngineerTab(pane)))
      .sort((a, b) => a.order - b.order);
  }

  getPane(paneId: string): Pane {
    const pane = this.panes.get(paneId);
    if (!pane) {
      throw new SpaceNotFoundError(`Pane ${paneId} was not found.`);
    }
    return pane;
  }

  /** The room's cap lowered by its owner's Settings → Workspace → Rooms (panes and Browser panes per room), as the Postgres store reads it. */
  private assertRoomTakes(room: Room, open: Pane[], adding: Parameters<typeof panesTowardCap>[0]): void {
    const settings = room.ownerUserId ? this.getUserSettings(room.ownerUserId) : null;
    const cap = Math.min(room.paneCap, settings?.panesPerRoom ?? room.paneCap);
    const counted = panesTowardCap(adding);
    if (counted && panesTowardCap(open) + counted > cap) throw withHoldCode(new SpaceConflictError(`Room ${room.id} is capped at ${cap} active panes.`), "ROOM_FULL", { paneCap: cap });
    const browsers = (panes: readonly { mode?: string }[]) => panes.filter((pane) => pane.mode === "BROWSER").length;
    const refusal = settings && roomBrowserPaneRefusal(room.id, browsers(open), browsers(adding), settings.browserPanesPerRoom);
    if (refusal) throw withHoldCode(new SpaceConflictError(refusal), "BROWSER_PANES_FULL");
  }

  private nextOpenPaneOrder(roomId: string): number {
    return this.listPanes(roomId, false).reduce((maxOrder, pane) => Math.max(maxOrder, pane.order), -1) + 1;
  }

  createPane(input: CreatePaneInput & EngineerTabMark, traceId = makeSpaceId("trace")): Pane {
    const room = this.getRoom(input.roomId);
    const existing = this.listPanes(input.roomId, false);
    this.assertRoomTakes(room, existing, [input]);

    const timestamp = nowIso();
    const usedNames = new Set(existing.map((p) => p.paneName?.toLowerCase()).filter(Boolean));
    const paneName = (input.paneName && !usedNames.has(input.paneName.toLowerCase()))
      ? input.paneName
      : pickNextAvailablePaneName(existing.map((p) => p.paneName));

    const pane: Pane = {
      id: makeSpaceId("pane"),
      roomId: input.roomId,
      title: input.title,
      titleSource: "auto",
      paneName,
      mode: input.mode,
      status: "IDLE",
      providerId: input.providerId ?? null,
      modelId: input.modelId ?? null,
      terminalRuntimeId: input.terminalRuntimeId ?? (input.mode === "TERMINAL" ? "cli:codex" : null),
      reasoningEffort: "medium",
      cwd: input.cwd ?? null,
      vncTarget: input.vncTarget ?? null,
      order: this.nextOpenPaneOrder(input.roomId),
      columnSpan: 1,
      isMaximized: false,
      isMinimized: false,
      isClosed: false,
      split: { parentId: null, direction: null, size: null },
      // Operator 19/12: every pane has its opener's color; one nobody colored was opened by a Task or an agent.
      categoryColor: input.categoryColor ?? "purple",
      ...(input.engineerCopilotMetadata ? { engineerCopilotMetadata: structuredClone(input.engineerCopilotMetadata) } : {}),
      createdAt: timestamp,
      updatedAt: timestamp
    };

    this.panes.set(pane.id, pane);
    this.touchRoom(input.roomId, timestamp);
    this.appendEvent({
      roomId: input.roomId,
      paneId: pane.id,
      turnId: null,
      traceId,
      type: "PANE_CREATED",
      message: `Pane ${pane.title} created.`,
      payload: { mode: pane.mode }
    });
    return pane;
  }

  private readonly paneBatchResults = new Map<string, { payloadHash: string; panes: Pane[] }>();

  getPaneBatchResult(roomId: string, claim: PaneBatchClaim): Pane[] | null {
    this.getRoom(roomId);
    const result = this.paneBatchResults.get(JSON.stringify([roomId, claim.actorId, claim.requestId]));
    if (!result) return null;
    if (result.payloadHash !== claim.payloadHash) throw new SpaceConflictError("Request ID was already used with a different payload.");
    return structuredClone(result.panes);
  }

  createPanes(inputs: CreatePaneInput[], traceId = makeSpaceId("trace"), claim?: PaneBatchClaim): Pane[] {
    if (inputs.length === 0) return [];
    const roomId = inputs[0]!.roomId;
    if (inputs.some((input) => input.roomId !== roomId)) {
      throw new SpaceConflictError("A pane batch must target one room.");
    }
    const previous = claim ? this.getPaneBatchResult(roomId, claim) : null;
    if (previous) return previous;
    const room = this.getRoom(roomId);
    const existing = this.listPanes(roomId, false);
    this.assertRoomTakes(room, existing, inputs);

    const timestamp = nowIso();
    const firstOrder = this.nextOpenPaneOrder(roomId);
    const allocatedNames = new Set(existing.map((p) => p.paneName?.toLowerCase()).filter(Boolean));
    const panes = inputs.map((input, index): Pane => {
      const paneName = (input.paneName && !allocatedNames.has(input.paneName.toLowerCase()))
        ? input.paneName
        : pickNextAvailablePaneName(allocatedNames);
      allocatedNames.add(paneName.toLowerCase());
      return {
        id: makeSpaceId("pane"),
        roomId,
        title: `${input.title} ${firstOrder + index + 1}`,
        titleSource: "auto",
        paneName,
        mode: input.mode,
        status: "IDLE",
        providerId: input.providerId ?? null,
        modelId: input.modelId ?? null,
        terminalRuntimeId: input.terminalRuntimeId ?? (input.mode === "TERMINAL" ? "cli:codex" : null),
        reasoningEffort: "medium",
        cwd: input.cwd ?? null,
        vncTarget: input.vncTarget ?? null,
        order: firstOrder + index,
        columnSpan: 1,
        isMaximized: false,
        isMinimized: false,
        isClosed: false,
        split: input.split ?? { parentId: null, direction: null, size: null },
        categoryColor: input.categoryColor ?? "purple",
        createdAt: timestamp,
        updatedAt: timestamp
      };
    });

    for (const pane of panes) {
      this.panes.set(pane.id, pane);
      this.appendEvent({
        roomId,
        paneId: pane.id,
        turnId: null,
        traceId,
        type: "PANE_CREATED",
        message: `Pane ${pane.title} created.`,
        payload: { mode: pane.mode }
      });
    }
    this.touchRoom(roomId, timestamp);
    if (claim) this.paneBatchResults.set(JSON.stringify([roomId, claim.actorId, claim.requestId]), { payloadHash: claim.payloadHash, panes: structuredClone(panes) });
    return panes;
  }

  getOrCreateRoomAgentPane(roomId: string): Pane {
    this.getRoom(roomId);
    const existingPaneId = this.roomAgentPaneIds.get(roomId);
    const existing = existingPaneId ? this.panes.get(existingPaneId) : null;
    if (existing) return existing;

    const timestamp = nowIso();
    const pane = paneSchema.parse({
      id: makeSpaceId("pane"),
      roomId,
      title: "Room Agent",
      mode: "CHAT",
      status: "CLOSED",
      providerId: null,
      modelId: "gpt-5.6-sol",
      terminalRuntimeId: null,
      reasoningEffort: "high",
      cwd: null,
      order: 0,
      columnSpan: 1,
      isMaximized: false,
      isMinimized: false,
      isClosed: true,
      split: { parentId: null, direction: null, size: null },
      createdAt: timestamp,
      updatedAt: timestamp
    });
    this.panes.set(pane.id, pane);
    this.roomAgentPaneIds.set(roomId, pane.id);
    return pane;
  }

  getRoomAgentTranscriptClearedAt(roomId: string): string | null {
    this.getRoom(roomId);
    return this.roomAgentTranscriptClearedAt.get(roomId) ?? null;
  }

  clearRoomAgentTranscript(roomId: string, clearedAt: string): string {
    this.getOrCreateRoomAgentPane(roomId);
    const normalized = new Date(clearedAt).toISOString();
    this.roomAgentTranscriptClearedAt.set(roomId, normalized);
    return normalized;
  }

  getRoomAgentRequest(roomId: string, clientRequestId: string): RoomAgentRequestRecord | null {
    return (
      [...this.roomAgentRequests.values()].find(
        (request) => request.roomId === roomId && request.clientRequestId === clientRequestId
      ) ?? null
    );
  }

  interruptRoomAgentChatTurns(note: string): number {
    let count = 0;
    for (const request of this.roomAgentRequests.values()) {
      if (request.directAction?.type !== "CHAT") continue;
      const message = this.spaceAgentMessages.get(request.responseMessageId);
      if (message?.status !== "RUNNING") continue;
      this.spaceAgentMessages.set(message.messageId, { ...message, status: "INTERRUPTED",
        content: `${message.content}${note}`.slice(0, 50_000), updatedAt: nowIso() });
      count += 1;
    }
    return count;
  }

  createRoomAgentRequest(input: CreateRoomAgentRequestInput): RoomAgentRequestRecord {
    const parsed = createRoomAgentRequestInputSchema.parse(input);
    if (this.getRoomAgentRequest(parsed.roomId, parsed.clientRequestId)) {
      throw new SpaceConflictError(`Room agent request ${parsed.clientRequestId} already exists in room ${parsed.roomId}.`);
    }
    const session = this.spaceAgentSessions.get(parsed.sessionId);
    if (!session || session.roomId !== parsed.roomId) {
      throw new SpaceNotFoundError(`Space agent session ${parsed.sessionId} was not found in room ${parsed.roomId}.`);
    }
    const request = roomAgentRequestRecordSchema.parse({ ...parsed, createdAt: nowIso() });
    this.roomAgentRequests.set(request.requestId, request);
    return request;
  }

  createRoomAgentMission(input: CreateRoomAgentMissionInput, traceId?: string): RoomAgentMissionRecord {
    const parsed = createRoomAgentMissionInputSchema.parse(input);
    const request = this.roomAgentRequests.get(parsed.requestId);
    if (!request || request.roomId !== parsed.roomId || request.sessionId !== parsed.sessionId) {
      throw new SpaceNotFoundError(`Room agent request ${parsed.requestId} was not found.`);
    }
    const timestamp = nowIso();
    const mission = roomAgentMissionRecordSchema.parse({
      ...parsed,
      queuedAt: timestamp,
      startedAt: null,
      completedAt: null,
      updatedAt: timestamp
    });
    this.roomAgentMissions.set(mission.id, mission);
    this.roomAgentTraces.set(mission.id, { traceId: traceId ?? null, errorCode: null });
    return mission;
  }

  enqueueRoomAgentMission(
    input: EnqueueRoomAgentMissionInput,
    traceId?: string
  ): RoomAgentEnqueueRecord {
    const queueItem = roomAgentSupervisorQueueItemSchema.parse(input.queueItem);
    const key = `${queueItem.turn.roomId}:${input.clientRequestId}`;
    const claimed = this.getRoomAgentRequest(queueItem.turn.roomId, input.clientRequestId);
    if (claimed && ((!claimed.missionId) || ((input.requestFingerprint || claimed.requestFingerprint) && claimed.requestFingerprint !== input.requestFingerprint)))
      throw new SpaceConflictError("Request ID was already used with a different actor or payload.");
    const existing = this.roomAgentEnqueues.get(key);
    if (existing) {
      return {
        ...existing,
        created: false,
        run: this.spaceAgentRuns.get(existing.run.runId) ?? existing.run,
        responseMessage: this.spaceAgentMessages.get(existing.responseMessage.messageId) ?? existing.responseMessage,
        mission: this.roomAgentMissions.get(existing.mission.id) ?? existing.mission
      };
    }
    if (input.requireNewMission && this.listRoomAgentMissions(queueItem.turn.roomId).some(mission =>
      ["QUEUED", "RUNNING", "PAUSED"].includes(mission.status))) {
      throw new SpaceConflictError("A mission is already active in this room. Inspect, resume or stop it before starting another goal.");
    }

    const sessionId = queueItem.turn.agentSessionId;
    const agentRunId = queueItem.turn.agentRunId;
    if (!sessionId || !agentRunId) throw new SpaceNotFoundError("Room agent enqueue requires a durable session and run.");
    if (
      queueItem.missionId !== queueItem.turn.roomAgentMissionId ||
      agentRunId !== input.runId ||
      queueItem.turn.agentUserMessageId !== input.promptMessageId ||
      queueItem.turn.agentAssistantMessageId !== input.responseMessageId
    ) {
      throw new SpaceConflictError("Room agent enqueue identifiers do not match the durable queue item.");
    }
    const session = this.spaceAgentSessions.get(sessionId);
    if (!session || session.roomId !== queueItem.turn.roomId || session.paneId !== queueItem.turn.paneId) {
      throw new SpaceNotFoundError(`Space agent session ${sessionId} was not found.`);
    }

    const timestamp = nowIso();
    const promptMessage = spaceAgentMessageRecordSchema.parse({
      messageId: input.promptMessageId,
      sessionId,
      runId: input.runId,
      role: queueItem.turn.roomAgentContinuation ? "tool" : "user",
      content: input.content,
      status: "COMPLETED",
      createdAt: timestamp,
      updatedAt: timestamp
    });
    let linkedMission = this.roomAgentMissions.get(queueItem.missionId) ?? null;
    const continuation = queueItem.turn.roomAgentContinuation;
    if (continuation && (linkedMission?.status !== "RUNNING" ||
        this.getRoomAgentTurn(queueItem.missionId)?.run.runId !== continuation.sourceRunId)) {
      throw new SpaceConflictError("Room Agent continuation was superseded or stopped.");
    }
    if (linkedMission && !["QUEUED", "RUNNING", "PAUSED"].includes(linkedMission.status)) {
      throw new SpaceConflictError(`Room agent mission ${linkedMission.id} no longer accepts follow-up requests.`);
    }
    if (linkedMission && "pendingCompletion" in linkedMission.executionState) {
      const executionState = without(linkedMission.executionState, "pendingCompletion");
      linkedMission = this.updateRoomAgentMission(linkedMission.id, {
        completedAt: null,
        executionState,
        statusReason: linkedMission.status === "PAUSED"
          ? "Follow-up queued for the paused Room Agent goal."
          : "Follow-up queued for the active Room Agent goal."
      });
    }
    const requestKind = linkedMission ? "FOLLOW_UP" as const : "MISSION" as const;
    const responseMessage = spaceAgentMessageRecordSchema.parse({
      messageId: input.responseMessageId,
      sessionId,
      runId: input.runId,
      role: "assistant",
      content: linkedMission
        ? "Follow-up received for the active Room Agent goal. I will continue with it in this conversation."
        : "Queued for the Room Agent supervisor.",
      status: "RUNNING",
      createdAt: timestamp,
      updatedAt: timestamp
    });
    const request = roomAgentRequestRecordSchema.parse({
      requestId: input.requestId,
      requestFingerprint: input.requestFingerprint,
      roomId: queueItem.turn.roomId,
      sessionId,
      missionId: queueItem.missionId,
      requestKind,
      clientRequestId: input.clientRequestId,
      promptMessageId: promptMessage.messageId,
      responseMessageId: responseMessage.messageId,
      createdAt: timestamp
    });
    const mission = linkedMission ?? roomAgentMissionRecordSchema.parse({
      id: queueItem.missionId,
      requestId: request.requestId,
      roomId: queueItem.turn.roomId,
      sessionId,
      workflowId: input.supervisorWorkflowId,
      status: "QUEUED",
      executionState: input.initialExecutionState ?? {},
      currentPaneId: null,
      statusReason: "Mission queued behind any active room work.",
      queuedAt: timestamp,
      startedAt: null,
      completedAt: null,
      updatedAt: timestamp
    });
    const run = spaceAgentRunRecordSchema.parse({
      ledger: transitionAgentRunLedger({ status: "QUEUED", at: timestamp }),
      runId: input.runId,
      sessionId,
      paneId: queueItem.turn.paneId,
      roomId: queueItem.turn.roomId,
      workflowId: input.childWorkflowId,
      temporalRunId: null,
      codexThreadId: queueItem.turn.agentThreadId ?? null,
      codexTurnId: null,
      status: "QUEUED",
      promptMessageId: promptMessage.messageId,
      responseMessageId: responseMessage.messageId,
      errorCode: null,
      errorMessage: null,
      createdAt: timestamp,
      updatedAt: timestamp,
      completedAt: null
    });
    const record: RoomAgentEnqueueRecord = {
      created: true,
      signaledAt: continuation ? timestamp : null,
      request,
      mission,
      promptMessage,
      responseMessage,
      run,
      queueItem
    };

    this.spaceAgentMessages.set(promptMessage.messageId, promptMessage);
    this.spaceAgentMessages.set(responseMessage.messageId, responseMessage);
    this.roomAgentRequests.set(request.requestId, request);
    if (!linkedMission) {
      this.roomAgentMissions.set(mission.id, mission);
      this.roomAgentTraces.set(mission.id, { traceId: traceId ?? null, errorCode: null });
    }
    this.spaceAgentRuns.set(run.runId, run);
    this.spaceAgentSessions.set(session.sessionId, {
      ...session,
      status: "RUNNING",
      lastSyncedAt: timestamp,
      updatedAt: timestamp
    });
    this.roomAgentEnqueues.set(key, record);
    return record;
  }

  markRoomAgentMissionSignaled(roomId: string, clientRequestId: string): void {
    const key = `${roomId}:${clientRequestId}`;
    const current = this.roomAgentEnqueues.get(key);
    if (!current) throw new SpaceNotFoundError(`Room agent request ${clientRequestId} was not found in room ${roomId}.`);
    this.roomAgentEnqueues.set(key, { ...current, signaledAt: nowIso() });
  }

  listUnsignaledRoomAgentEnqueues(limit = 20): RoomAgentEnqueueRecord[] {
    const boundedLimit = Math.max(1, Math.min(100, Math.trunc(limit)));
    return [...this.roomAgentEnqueues.values()]
      .map((record) => ({
        ...record,
        mission: this.roomAgentMissions.get(record.mission.id) ?? record.mission
      }))
      .filter((record) => record.signaledAt === null && ["QUEUED", "RUNNING", "PAUSED"].includes(record.mission.status))
      .sort((left, right) => left.mission.queuedAt.localeCompare(right.mission.queuedAt))
      .slice(0, boundedLimit);
  }

  getRoomAgentTurn(missionId: string, runId?: string): RoomAgentTurnRecord | null {
    const enqueue = [...this.roomAgentEnqueues.values()].reverse().find((record) =>
      record.queueItem.missionId === missionId && (!runId || record.run.runId === runId));
    if (!enqueue) return null;
    return { queueItem: enqueue.queueItem, run: this.spaceAgentRuns.get(enqueue.run.runId)!,
      roomAgentOutcome: this.roomAgentTurnOutcomes.get(enqueue.run.runId) };
  }

  updateRoomAgentMission(missionId: string, input: UpdateRoomAgentMissionInput, _traceId?: string,
    guard?: RoomAgentMissionUpdateGuard): RoomAgentMissionRecord {
    const current = this.roomAgentMissions.get(missionId);
    if (!current) throw new SpaceNotFoundError(`Room agent mission ${missionId} was not found.`);
    if (guard && !roomAgentMissionGuardMatches(current, guard,
      "expectedRunId" in guard ? this.getRoomAgentTurn(missionId)?.run.runId : undefined)) {
      if ("rejectOnConflict" in guard) throw new SpaceConflictError("Mission state or owner changed. Refresh before controlling it.");
      return current;
    }
    const parsed = updateRoomAgentMissionInputSchema.parse(input);
    const updated = roomAgentMissionRecordSchema.parse({ ...current, ...parsed, updatedAt: nowIso() });
    this.roomAgentMissions.set(missionId, updated);
    const trace = this.roomAgentTraces.get(missionId) ?? { traceId: null, errorCode: null };
    this.roomAgentTraces.set(missionId, { ...trace, errorCode: trace.errorCode ?? parsed.errorCode ?? null });
    return updated;
  }

  getRoomAgentMission(roomId: string, missionId: string): RoomAgentMissionRecord | null {
    this.getRoom(roomId);
    const mission = this.roomAgentMissions.get(missionId);
    return mission?.roomId === roomId ? mission : null;
  }

  listRoomAgentMissions(roomId: string, limit?: number): RoomAgentMissionRecord[] {
    this.getRoom(roomId);
    const missions = [...this.roomAgentMissions.values()]
      .filter((mission) => mission.roomId === roomId)
      .sort((left, right) => left.queuedAt.localeCompare(right.queuedAt));
    return limit === undefined ? missions : missions.slice(-Math.max(1, Math.min(500, Math.trunc(limit))));
  }

  createRoomAgentAction(input: CreateRoomAgentActionInput): RoomAgentActionRecord {
    const parsed = createRoomAgentActionInputSchema.parse(input);
    const mission = this.roomAgentMissions.get(parsed.missionId);
    if (!mission || mission.roomId !== parsed.roomId) {
      throw new SpaceNotFoundError(`Room agent mission ${parsed.missionId} was not found.`);
    }
    if ([...this.roomAgentActions.values()].some((action) => action.idempotencyKey === parsed.idempotencyKey)) {
      throw new SpaceConflictError(`Room agent action ${parsed.idempotencyKey} already exists.`);
    }
    const timestamp = nowIso();
    const action = roomAgentActionRecordSchema.parse({
      ...parsed,
      createdAt: timestamp,
      updatedAt: timestamp,
      completedAt: null
    });
    this.roomAgentActions.set(action.actionId, action);
    return action;
  }

  updateRoomAgentAction(actionId: string, input: UpdateRoomAgentActionInput): RoomAgentActionRecord {
    const current = this.roomAgentActions.get(actionId);
    if (!current) throw new SpaceNotFoundError(`Room agent action ${actionId} was not found.`);
    const parsed = updateRoomAgentActionInputSchema.parse(input);
    const updated = roomAgentActionRecordSchema.parse({ ...current, ...parsed, updatedAt: nowIso() });
    this.roomAgentActions.set(actionId, updated);
    return updated;
  }

  getRoomAgentAction(missionId: string, actionId: string): RoomAgentActionRecord | null {
    const action = this.roomAgentActions.get(actionId);
    return action?.missionId === missionId ? action : null;
  }

  listRoomAgentActions(missionId: string): RoomAgentActionRecord[] {
    if (!this.roomAgentMissions.has(missionId)) {
      throw new SpaceNotFoundError(`Room agent mission ${missionId} was not found.`);
    }
    return [...this.roomAgentActions.values()]
      .filter((action) => action.missionId === missionId)
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  }

  upsertRoomAgentTaskRun(input: UpsertRoomAgentTaskRunInput, traceId?: string): RoomAgentTaskRunRecord {
    const parsed = upsertRoomAgentTaskRunInputSchema.parse(input);
    const mission = this.roomAgentMissions.get(parsed.missionId);
    if (!mission || mission.roomId !== parsed.roomId) {
      throw new SpaceNotFoundError(`Room agent mission ${parsed.missionId} was not found.`);
    }
    const key = `${parsed.missionId}:${parsed.stepId}`;
    const current = this.roomAgentTaskRuns.get(key);
    const record = roomAgentTaskRunRecordSchema.parse({
      ...current,
      ...parsed,
      runId: current?.runId ?? parsed.runId,
      updatedAt: nowIso()
    });
    this.roomAgentTaskRuns.set(key, record);
    const trace = this.roomAgentTraces.get(key);
    this.roomAgentTraces.set(key, { traceId: trace?.traceId ?? traceId ?? null, errorCode: trace?.errorCode ?? parsed.errorCode ?? null });
    return record;
  }

  getRoomAgentTaskRun(missionId: string, stepId: string): RoomAgentTaskRunRecord | null {
    return this.roomAgentTaskRuns.get(`${missionId}:${stepId}`) ?? null;
  }

  listRoomAgentTaskRuns(missionId: string): RoomAgentTaskRunRecord[] {
    if (!this.roomAgentMissions.has(missionId)) throw new SpaceNotFoundError(`Room agent mission ${missionId} was not found.`);
    return [...this.roomAgentTaskRuns.values()]
      .filter((run) => run.missionId === missionId)
      .sort((left, right) => left.queuedAt.localeCompare(right.queuedAt) || left.stepId.localeCompare(right.stepId));
  }

  applyTaskTitle(state: TaskTitleState): Pane | null {
    const pane = this.panes.get(state.paneId);
    if (!pane || pane.isClosed) return null;
    const session = pane.mode === "HARNESS" ? {sessionId:pane.taskMetadata?.harnessSessionId??`space-pane-${pane.id.slice(5)}`} : pane.mode === "CHAT" ? this.getActiveSpaceAgentSession(pane.id) : this.getActivePaneCliSession(pane.id);
    if (!session || session.sessionId !== state.sessionId) return null;
    const title = pane.titleSource === "manual" ? pane.title : state.title;
    const updated = this.updatePane(pane.id, {title, taskMetadata: state.metadata, titleSource: pane.titleSource === "manual" ? "manual" : state.metadata.source === "ai" ? "ai" : "auto"});
    if(pane.mode==="CHAT")this.updateSpaceAgentSession(state.sessionId,{title});
    if (state.revisionId && this.cliTaskRevisions.has(state.revisionId)) this.updateCliTaskRevision(state.revisionId, {displayTitle:title});
    return updated;
  }

  compareAndSetT3CodeMetadata(paneId: string, expectedRevision: number, metadata: T3CodePaneMetadata): Pane | null {
    const current = this.getPane(paneId);
    if (current.mode !== "T3CODE" || current.isClosed) throw new SpaceConflictError("An open T3 Code pane is required.");
    const parsed = t3CodePaneMetadataSchema.parse(metadata);
    if (parsed.revision !== expectedRevision + 1) throw new SpaceConflictError("Invalid T3 metadata revision.");
    if ((current.t3CodeMetadata?.revision ?? 0) !== expectedRevision) return null;
    const updated = { ...current, t3CodeMetadata: structuredClone(parsed), updatedAt: nowIso() };
    this.panes.set(paneId, updated);
    return structuredClone(updated);
  }

  updateJobApplyMetadata(paneId: string, metadata: JobApplyPaneMetadata): Pane {
    const current = this.getPane(paneId);
    if (current.mode !== "JOB_APPLY" || current.isClosed) throw new SpaceConflictError("An open Job Applications pane is required.");
    const parsed = jobApplyPaneMetadataSchema.parse(metadata);
    const updated = { ...current, jobApplyMetadata: structuredClone(parsed), updatedAt: nowIso() };
    this.panes.set(paneId, updated);
    return structuredClone(updated);
  }

  updateMailCopilotMetadata(paneId: string, metadata: MailCopilotPaneMetadata): Pane {
    const current = this.getPane(paneId);
    if (current.mode !== "MAIL_COPILOT" || current.isClosed) throw new SpaceConflictError("An open Mail Copilot pane is required.");
    const parsed = mailCopilotPaneMetadataSchema.parse(metadata);
    const updated = { ...current, mailCopilotMetadata: structuredClone(parsed), updatedAt: nowIso() };
    this.panes.set(paneId, updated);
    return structuredClone(updated);
  }

  updateMarketingCopilotMetadata(paneId: string, metadata: MarketingCopilotPaneMetadata): Pane {
    const current = this.getPane(paneId);
    if (current.mode !== "MARKETING_COPILOT" || current.isClosed) throw new SpaceConflictError("An open Marketing Copilot pane is required.");
    const parsed = marketingCopilotPaneMetadataSchema.parse(metadata);
    const updated = { ...current, marketingCopilotMetadata: structuredClone(parsed), updatedAt: nowIso() };
    this.panes.set(paneId, updated);
    return structuredClone(updated);
  }

  updateFreelanceCopilotMetadata(paneId: string, metadata: FreelanceCopilotPaneMetadata): Pane {
    const current = this.getPane(paneId);
    if (current.mode !== "FREELANCE_COPILOT" || current.isClosed) throw new SpaceConflictError("An open Freelance Copilot pane is required.");
    const parsed = freelanceCopilotPaneMetadataSchema.parse(metadata);
    const updated = { ...current, freelanceCopilotMetadata: structuredClone(parsed), updatedAt: nowIso() };
    this.panes.set(paneId, updated);
    return structuredClone(updated);
  }

  updateDesignMetadata(paneId: string, metadata: DesignPaneMetadata): Pane {
    const current = this.getPane(paneId);
    if (current.mode !== "DESIGN" || current.isClosed) throw new SpaceConflictError("An open Design pane is required.");
    const parsed = designPaneMetadataSchema.parse(metadata);
    const updated = { ...current, designMetadata: structuredClone(parsed), updatedAt: nowIso() };
    this.panes.set(paneId, updated);
    return structuredClone(updated);
  }

  updateAppStudioMetadata(paneId: string, metadata: AppStudioPaneMetadata): Pane {
    const current = this.getPane(paneId);
    if (current.mode !== "APP_STUDIO" || current.isClosed) throw new SpaceConflictError("An open App Studio pane is required.");
    const parsed = appStudioPaneMetadataSchema.parse(metadata);
    const updated = { ...current, appStudioMetadata: structuredClone(parsed), updatedAt: nowIso() };
    this.panes.set(paneId, updated);
    return structuredClone(updated);
  }

  updateVideoMetadata(paneId: string, metadata: VideoPaneMetadata): Pane {
    const current = this.getPane(paneId);
    if (current.mode !== "VIDEO" || current.isClosed) throw new SpaceConflictError("An open Video pane is required.");
    const parsed = videoPaneMetadataSchema.parse(metadata);
    const updated = { ...current, videoMetadata: structuredClone(parsed), updatedAt: nowIso() };
    this.panes.set(paneId, updated);
    return structuredClone(updated);
  }

  updateSecurityCopilotMetadata(paneId: string, metadata: SecurityCopilotPaneMetadata): Pane {
    const current = this.getPane(paneId);
    if (current.mode !== "SECURITY_COPILOT" || current.isClosed) throw new SpaceConflictError("An open Security Copilot pane is required.");
    const parsed = securityCopilotPaneMetadataSchema.parse(metadata);
    const updated = { ...current, securityCopilotMetadata: structuredClone(parsed), updatedAt: nowIso() };
    this.panes.set(paneId, updated);
    return structuredClone(updated);
  }

  updateMonitoringCopilotMetadata(paneId: string, metadata: MonitoringCopilotPaneMetadata): Pane {
    const current = this.getPane(paneId);
    if (current.mode !== "MONITORING_COPILOT" || current.isClosed) throw new SpaceConflictError("An open Monitoring Copilot pane is required.");
    const parsed = monitoringCopilotPaneMetadataSchema.parse(metadata);
    const updated = { ...current, monitoringCopilotMetadata: structuredClone(parsed), updatedAt: nowIso() };
    this.panes.set(paneId, updated);
    return structuredClone(updated);
  }

  updateEngineerCopilotMetadata(paneId: string, metadata: EngineerCopilotPaneMetadata): Pane {
    const current = this.getPane(paneId);
    const parsed = engineerCopilotPaneMetadataSchema.parse(metadata);
    // The lead's settings live on the ENGINEER_COPILOT pane; a worker is a TERMINAL pane that names its project.
    if (current.isClosed || current.mode !== (parsed.role === "LEAD" ? "ENGINEER_COPILOT" : "TERMINAL")) throw new SpaceConflictError("An open Engineer Copilot pane (lead) or terminal pane (worker) is required.");
    const updated = { ...current, engineerCopilotMetadata: structuredClone(parsed), updatedAt: nowIso() };
    this.panes.set(paneId, updated);
    return structuredClone(updated);
  }

  updatePane(paneId: string, input: UpdatePaneInput, traceId = makeSpaceId("trace")): Pane {
    const current = this.panes.get(paneId);
    if (!current) {
      throw new SpaceNotFoundError(`Pane ${paneId} was not found.`);
    }

    if (input.isClosed === false && current.isClosed) {
      const active = this.listPanes(current.roomId, false);
      const room = this.getRoom(current.roomId);
      this.assertRoomTakes(room, active, [current]);
    }

    const timestamp = nowIso();
    const reopening = input.isClosed === false && current.isClosed;
    let paneName = input.paneName !== undefined ? (input.paneName?.trim() || null) : current.paneName;
    if (reopening) {
      const activePanes = this.listPanes(current.roomId, false).filter((p) => p.id !== paneId);
      const used = new Set(activePanes.map((p) => p.paneName?.toLowerCase()).filter(Boolean));
      if (!paneName || used.has(paneName.toLowerCase())) {
        paneName = pickNextAvailablePaneName(activePanes.map((p) => p.paneName));
      }
    }
    const isMinimized = reopening
      ? false
      : input.isMaximized === true
        ? false
        : input.isMinimized ?? current.isMinimized;
    const isMaximized = reopening
      ? false
      : input.isMinimized === true
        ? false
        : input.isMaximized ?? current.isMaximized;
    const updated: Pane = {
      ...current,
      ...input,
      paneName,
      providerId: input.providerId === undefined ? current.providerId : input.providerId,
      modelId: input.modelId === undefined ? current.modelId : input.modelId,
      // A Codex light pane keeps its runtime while it stays CHAT; an update never makes a pane light.
      terminalRuntimeId: (input.mode ?? current.mode) === "CHAT" && isLightCodexPane(current) ? current.terminalRuntimeId :
        ["TERMINAL", "JOB_APPLY", "MAIL_COPILOT", "MARKETING_COPILOT", "FREELANCE_COPILOT", "DESIGN", "APP_STUDIO", "VIDEO", "SECURITY_COPILOT", "MONITORING_COPILOT", "ENGINEER_COPILOT"].includes(input.mode ?? current.mode)
          ? input.terminalRuntimeId === undefined
            ? current.terminalRuntimeId
            : input.terminalRuntimeId
          : null,
      cwd: input.cwd === undefined ? current.cwd : input.cwd,
      order: reopening ? this.nextOpenPaneOrder(current.roomId) : current.order,
      isMaximized,
      isMinimized,
      updatedAt: timestamp
    };

    this.panes.set(paneId, updated);
    if (updated.isClosed && !current.isClosed) {
      for (const [sessionId, session] of this.paneCliSessions.entries()) {
        if (session.paneId !== paneId || session.status !== "RUNNING") continue;
        this.paneCliSessions.set(sessionId, {
          ...session,
          status: "EXITED",
          statusReason: "Pane closed by operator.",
          isActive: false,
          endedAt: session.endedAt ?? timestamp,
          updatedAt: timestamp
        });
      }
    }
    this.touchRoom(updated.roomId, timestamp);
    this.appendEvent({
      roomId: updated.roomId,
      paneId,
      turnId: null,
      traceId,
      type: updated.isClosed ? "PANE_CLOSED" : "PANE_UPDATED",
      message: `Pane ${updated.title} ${updated.isClosed ? "closed" : "updated"}.`,
      payload: { status: updated.status, mode: updated.mode }
    });

    return updated;
  }

  private reassignPaneRoomReferences(paneId: string, targetRoomId: string, timestamp: string): void {
    this.agentPaneSessions = new Map(
      [...this.agentPaneSessions.entries()].map(([key, session]) => [
        key,
        session.paneId === paneId ? { ...session, roomId: targetRoomId, updatedAt: timestamp } : session
      ])
    );
    this.spaceAgentSessions = new Map(
      [...this.spaceAgentSessions.entries()].map(([sessionId, session]) => [
        sessionId,
        session.paneId === paneId ? { ...session, roomId: targetRoomId, updatedAt: timestamp } : session
      ])
    );
    this.spaceAgentRuns = new Map(
      [...this.spaceAgentRuns.entries()].map(([runId, run]) => [
        runId,
        run.paneId === paneId ? { ...run, roomId: targetRoomId, updatedAt: timestamp } : run
      ])
    );
    this.paneCliSessions = new Map(
      [...this.paneCliSessions.entries()].map(([sessionId, session]) => [
        sessionId,
        session.paneId === paneId ? { ...session, roomId: targetRoomId, updatedAt: timestamp } : session
      ])
    );
    this.paneCliTerminalControlLeases = new Map(
      [...this.paneCliTerminalControlLeases.entries()].map(([leaseId, lease]) => [
        leaseId,
        lease.paneId === paneId ? { ...lease, roomId: targetRoomId } : lease
      ])
    );
    this.paneCliTranscriptChunks = new Map(
      [...this.paneCliTranscriptChunks.entries()].map(([chunkId, chunk]) => [
        chunkId,
        chunk.paneId === paneId ? { ...chunk, roomId: targetRoomId } : chunk
      ])
    );
    this.paneCliCodexThreadOwnerships = new Map(
      [...this.paneCliCodexThreadOwnerships.entries()].map(([threadId, ownership]) => [
        threadId,
        ownership.paneId === paneId ? { ...ownership, roomId: targetRoomId, updatedAt: timestamp } : ownership
      ])
    );
    this.paneBrowserSessions = new Map(
      [...this.paneBrowserSessions.entries()].map(([sessionId, session]) => [
        sessionId,
        session.paneId === paneId ? { ...session, roomId: targetRoomId, updatedAt: timestamp } : session
      ])
    );
    this.browserControlLeases = new Map(
      [...this.browserControlLeases.entries()].map(([leaseId, lease]) => [
        leaseId,
        lease.paneId === paneId ? { ...lease, roomId: targetRoomId } : lease
      ])
    );
    this.browserCaptureJobs = new Map(
      [...this.browserCaptureJobs.entries()].map(([jobId, job]) => [
        jobId,
        job.paneId === paneId ? { ...job, roomId: targetRoomId, updatedAt: timestamp } : job
      ])
    );
    this.browserHandoffRequests = new Map(
      [...this.browserHandoffRequests.entries()].map(([handoffRequestId, handoff]) => [
        handoffRequestId,
        handoff.paneId === paneId ? { ...handoff, roomId: targetRoomId, updatedAt: timestamp } : handoff
      ])
    );
    this.workflows = new Map(
      [...this.workflows.entries()].map(([workflowId, workflow]) => [
        workflowId,
        workflow.paneId === paneId ? { ...workflow, roomId: targetRoomId } : workflow
      ])
    );
    this.turns = new Map(
      [...this.turns.entries()].map(([turnId, turn]) => [
        turnId,
        turn.paneId === paneId ? { ...turn, roomId: targetRoomId, updatedAt: timestamp } : turn
      ])
    );
    this.events = this.events.map((event) => (event.paneId === paneId ? { ...event, roomId: targetRoomId } : event));
    this.artifacts = this.artifacts.map((artifact) =>
      artifact.paneId === paneId ? { ...artifact, roomId: targetRoomId } : artifact
    );
  }

  movePane(paneId: string, input: MovePaneInput, traceId = makeSpaceId("trace")): MovePaneResult {
    const current = this.panes.get(paneId);
    if (!current) {
      throw new SpaceNotFoundError(`Pane ${paneId} was not found.`);
    }
    if (current.isClosed) {
      throw withHoldCode(new SpaceConflictError(`Pane ${current.title} is already closed and cannot be moved. Reopen it first (space_execute {kind:"pane",operation:"reopen"}), then move it.`), "PANE_CLOSED");
    }

    const parsed = movePaneInputSchema.parse(input);
    if (parsed.targetRoomId === current.roomId) {
      throw new SpaceConflictError("Choose a different room before moving this pane.");
    }

    const targetRoom = this.getRoom(parsed.targetRoomId);
    const targetOpenPanes = this.listPanes(parsed.targetRoomId, false);
    this.assertRoomTakes(targetRoom, targetOpenPanes, [current]);

    const timestamp = nowIso();
    const sourcePane: Pane = { ...current };
    const targetUsed = new Set(targetOpenPanes.map((p) => p.paneName?.toLowerCase()).filter(Boolean));
    let targetPaneName = current.paneName;
    if (!targetPaneName || targetUsed.has(targetPaneName.toLowerCase())) {
      targetPaneName = pickNextAvailablePaneName(targetOpenPanes.map((p) => p.paneName));
    }
    const targetPane: Pane = {
      ...current,
      paneName: targetPaneName,
      roomId: parsed.targetRoomId,
      order: this.nextOpenPaneOrder(parsed.targetRoomId),
      columnSpan: 1,
      isMaximized: false,
      isMinimized: false,
      split: { parentId: null, direction: null, size: null },
      updatedAt: timestamp
    };

    this.panes.set(targetPane.id, targetPane);
    this.reassignPaneRoomReferences(targetPane.id, targetPane.roomId, timestamp);
    this.touchRoom(sourcePane.roomId, timestamp);
    this.touchRoom(targetPane.roomId, timestamp);

    this.appendEvent({
      roomId: sourcePane.roomId,
      paneId: null,
      turnId: null,
      traceId,
      type: "PANE_UPDATED",
      message: `Pane ${sourcePane.title} moved to another room.`,
      payload: {
        status: targetPane.status,
        mode: targetPane.mode,
        move: {
          action: "source_reassigned",
          sourcePaneId: sourcePane.id,
          sourceRoomId: sourcePane.roomId,
          targetPaneId: targetPane.id,
          targetRoomId: targetPane.roomId
        }
      }
    });
    this.appendEvent({
      roomId: targetPane.roomId,
      paneId: null,
      turnId: null,
      traceId,
      type: "PANE_UPDATED",
      message: `Pane ${targetPane.title} moved from another room.`,
      payload: {
        status: targetPane.status,
        mode: targetPane.mode,
        move: {
          action: "target_received",
          sourcePaneId: sourcePane.id,
          sourceRoomId: sourcePane.roomId,
          targetPaneId: targetPane.id,
          targetRoomId: targetPane.roomId
        }
      }
    });

    return {
      sourcePane,
      targetPane,
      sourceRoomId: sourcePane.roomId,
      targetRoomId: targetPane.roomId
    };
  }

  getAgentPaneBinding(paneId: string): AgentPaneBinding | null {
    return this.agentPaneBindings.get(paneId) ?? null;
  }

  private agentPaneSessionKey(paneId: string, coderChatId: string): string {
    return `${paneId}:${coderChatId}`;
  }

  private storedSessionFromBinding(binding: AgentPaneBinding, pane: Pane): UpsertAgentPaneStoredSessionInput | null {
    if (!binding.coderChatId) return null;
    return {
      paneId: binding.paneId,
      roomId: pane.roomId,
      source: binding.source,
      sessionId: null,
      coderChatId: binding.coderChatId,
      status: binding.status,
      title: binding.title,
      selectedModelConfigId: binding.selectedModelConfigId,
      selectedProviderName: binding.selectedProviderName,
      selectedModelName: binding.selectedModelName,
      selectedReasoningKey: binding.selectedReasoningKey,
      selectedToolIds: binding.selectedToolIds,
      lastSyncedAt: binding.lastSyncedAt
    };
  }

  listAgentPaneHistory(roomId?: string): AgentPaneHistoryItem[] {
    const activeByChatId = new Map<string, AgentPaneBinding>();
    for (const binding of this.agentPaneBindings.values()) {
      if (binding.coderChatId) activeByChatId.set(binding.coderChatId, binding);
    }
    return [...this.agentPaneSessions.values()]
      .filter((session) => !roomId || session.roomId === roomId)
      .map((session): AgentPaneHistoryItem => {
        const pane = this.panes.get(session.paneId);
        const active = activeByChatId.get(session.coderChatId);
        const status = active && active.paneId === session.paneId ? active.status : session.status;
        return {
          paneId: session.paneId,
          roomId: session.roomId,
          source: session.source,
          sessionId: session.sessionId,
          coderChatId: session.coderChatId,
          status,
          title: session.title,
          selectedModelConfigId: session.selectedModelConfigId,
          selectedProviderName: session.selectedProviderName,
          selectedModelName: session.selectedModelName,
          selectedReasoningKey: session.selectedReasoningKey,
          selectedToolIds: session.selectedToolIds,
          lastSyncedAt: session.lastSyncedAt,
          paneTitle: pane?.title ?? null,
          paneIsClosed: pane?.isClosed ?? true,
          updatedAt: session.updatedAt
        };
      })
      .sort((left, right) => String(right.updatedAt ?? "").localeCompare(String(left.updatedAt ?? "")));
  }

  upsertAgentPaneStoredSession(
    input: UpsertAgentPaneStoredSessionInput
  ): AgentPaneStoredSession {
    const parsed = upsertAgentPaneStoredSessionInputSchema.parse(input);
    const pane = this.panes.get(parsed.paneId);
    if (!pane || pane.roomId !== parsed.roomId) {
      throw new SpaceNotFoundError(`Pane ${parsed.paneId} was not found.`);
    }
    if (!this.rooms.has(parsed.roomId)) {
      throw new SpaceNotFoundError(`Room ${parsed.roomId} was not found.`);
    }
    const key = this.agentPaneSessionKey(parsed.paneId, parsed.coderChatId);
    const current = this.agentPaneSessions.get(key);
    const timestamp = nowIso();
    const stored = agentPaneStoredSessionSchema.parse({
      ...parsed,
      lastSyncedAt: parsed.lastSyncedAt ?? null,
      createdAt: current?.createdAt ?? timestamp,
      updatedAt: timestamp
    });
    this.agentPaneSessions.set(key, stored);
    return stored;
  }

  private persistStoredSessionForBinding(binding: AgentPaneBinding): void {
    const pane = this.panes.get(binding.paneId);
    if (!pane) return;
    const input = this.storedSessionFromBinding(binding, pane);
    if (!input) return;
    this.upsertAgentPaneStoredSession(input);
  }

  upsertAgentPaneBinding(input: UpsertAgentPaneBindingInput): AgentPaneBinding {
    const parsed = upsertAgentPaneBindingInputSchema.parse(input);
    if (!this.panes.has(parsed.paneId)) {
      throw new SpaceNotFoundError(`Pane ${parsed.paneId} was not found.`);
    }
    const binding = agentPaneBindingSchema.parse(parsed);
    this.agentPaneBindings.set(binding.paneId, binding);
    this.persistStoredSessionForBinding(binding);
    return binding;
  }

  updateAgentPaneBinding(
    paneId: string,
    input: UpdateAgentPaneBindingInput
  ): AgentPaneBinding {
    const current = this.agentPaneBindings.get(paneId);
    if (!current) {
      throw new SpaceNotFoundError(`Agent binding for pane ${paneId} was not found.`);
    }
    const parsed = updateAgentPaneBindingInputSchema.parse(input);
    const binding = agentPaneBindingSchema.parse({
      ...current,
      ...parsed,
      coderChatId: parsed.coderChatId === undefined ? current.coderChatId : parsed.coderChatId,
      selectedModelConfigId:
        parsed.selectedModelConfigId === undefined ? current.selectedModelConfigId : parsed.selectedModelConfigId,
      selectedProviderName:
        parsed.selectedProviderName === undefined ? current.selectedProviderName : parsed.selectedProviderName,
      selectedModelName: parsed.selectedModelName === undefined ? current.selectedModelName : parsed.selectedModelName,
      selectedReasoningKey:
        parsed.selectedReasoningKey === undefined ? current.selectedReasoningKey : parsed.selectedReasoningKey,
      selectedToolIds: parsed.selectedToolIds === undefined ? current.selectedToolIds : parsed.selectedToolIds,
      lastSyncedAt: parsed.lastSyncedAt === undefined ? current.lastSyncedAt : parsed.lastSyncedAt
    });
    this.agentPaneBindings.set(paneId, binding);
    this.persistStoredSessionForBinding(binding);
    return binding;
  }

  getActiveSpaceAgentSession(paneId: string): SpaceAgentSessionRecord | null {
    return [...this.spaceAgentSessions.values()].find((session) => session.paneId === paneId && session.isActive) ?? null;
  }

  getLatestSpaceAgentSessionForPane(paneId: string): SpaceAgentSessionRecord | null {
    return [...this.spaceAgentSessions.values()]
      .filter((session) => session.paneId === paneId)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0] ?? null;
  }

  countActiveSpaceAgentSessions(): number {
    const runningSessionIds = new Set(
      [...this.spaceAgentRuns.values()].filter((run) => run.status === "RUNNING").map((run) => run.sessionId)
    );
    return [...this.spaceAgentSessions.values()].filter((session) => session.isActive && runningSessionIds.has(session.sessionId)).length;
  }

  reconcileStaleSpaceAgentSessions(): number {
    let deactivated = 0;
    for (const session of this.spaceAgentSessions.values()) {
      if (!session.isActive) continue;
      if (this.roomAgentPaneIds.get(session.roomId) === session.paneId) continue;
      const hasRunningRun = [...this.spaceAgentRuns.values()].some(
        (run) => run.sessionId === session.sessionId && run.status === "RUNNING"
      );
      if (hasRunningRun) continue;
      const pane = session.paneId ? this.panes.get(session.paneId) : undefined;
      if (pane && !pane.isClosed) continue;
      this.spaceAgentSessions.set(session.sessionId, {
        ...session,
        status: "READY",
        isActive: false,
        updatedAt: nowIso()
      });
      deactivated += 1;
    }
    return deactivated;
  }

  getSpaceAgentSession(sessionId: string): SpaceAgentSessionRecord | null {
    return this.spaceAgentSessions.get(sessionId) ?? null;
  }

  listSpaceAgentHistory(roomId?: string): AgentPaneHistoryItem[] {
    return [...this.spaceAgentSessions.values()]
      .filter((session) => !roomId || session.roomId === roomId)
      .map((session): AgentPaneHistoryItem => {
        const pane = this.panes.get(session.paneId);
        return {
          paneId: session.paneId,
          roomId: session.roomId,
          source: "SPACE",
          sessionId: session.sessionId,
          coderChatId: null,
          status: session.status,
          title: session.title,
          selectedModelConfigId: session.selectedModelConfigId,
          selectedProviderName: session.selectedProviderName,
          selectedModelName: session.selectedModelName,
          selectedReasoningKey: session.selectedReasoningKey,
          selectedToolIds: session.selectedToolIds,
          lastSyncedAt: session.lastSyncedAt,
          paneTitle: pane?.title ?? null,
          paneIsClosed: pane?.isClosed ?? true,
          updatedAt: session.updatedAt
        };
      })
      .sort((left, right) => String(right.updatedAt ?? "").localeCompare(String(left.updatedAt ?? "")));
  }

  createSpaceAgentSession(
    input: CreateSpaceAgentSessionInput
  ): SpaceAgentSessionRecord {
    const parsed = createSpaceAgentSessionInputSchema.parse(input);
    const pane = this.panes.get(parsed.paneId);
    if (!pane || pane.roomId !== parsed.roomId) {
      throw new SpaceNotFoundError(`Pane ${parsed.paneId} was not found.`);
    }
    if (!this.rooms.has(parsed.roomId)) {
      throw new SpaceNotFoundError(`Room ${parsed.roomId} was not found.`);
    }
    if (parsed.isActive !== false && [...this.spaceAgentRuns.values()].some(run => run.paneId === parsed.paneId && (run.status === "QUEUED" || run.status === "RUNNING"))) {
      throw new SpaceConflictError("Finish or stop the current action before switching Dots.");
    }
    const timestamp = nowIso();
    const session = spaceAgentSessionRecordSchema.parse({
      ...parsed,
      sessionId: parsed.sessionId ?? makeSpaceId("agent_session"),
      source: "SPACE",
      status: parsed.status ?? "READY",
      threadId: parsed.threadId ?? null,
      selectedProviderId: parsed.selectedProviderId ?? null,
      selectedModelId: parsed.selectedModelId ?? null,
      selectedModelConfigId: parsed.selectedModelConfigId ?? parsed.selectedModelId ?? null,
      selectedProviderName: parsed.selectedProviderName ?? null,
      selectedModelName: parsed.selectedModelName ?? null,
      selectedReasoningKey: parsed.selectedReasoningKey ?? null,
      selectedToolIds: parsed.selectedToolIds ?? null,
      permissionMode: parsed.permissionMode ?? null,
      collaborationMode: parsed.collaborationMode ?? null,
      isActive: parsed.isActive ?? true,
      lastSyncedAt: parsed.lastSyncedAt ?? null,
      createdAt: timestamp,
      updatedAt: timestamp
    });
    if (session.isActive) {
      for (const [sessionId, existing] of this.spaceAgentSessions.entries()) {
        if (existing.paneId === session.paneId && existing.sessionId !== session.sessionId && existing.isActive) {
          this.spaceAgentSessions.set(sessionId, { ...existing, isActive: false, updatedAt: timestamp });
        }
      }
    }
    this.spaceAgentSessions.set(session.sessionId, session);
    return session;
  }

  updateSpaceAgentSession(
    sessionId: string,
    input: UpdateSpaceAgentSessionInput
  ): SpaceAgentSessionRecord {
    return this.writeSpaceAgentSession(sessionId, input, true);
  }

  /** Run completion records its own thread directly, like the Postgres store; client updates go through the busy-run guard. */
  private writeSpaceAgentSession(sessionId: string, input: UpdateSpaceAgentSessionInput, guardBusyRuns: boolean): SpaceAgentSessionRecord {
    const current = this.spaceAgentSessions.get(sessionId);
    if (!current) {
      throw new SpaceNotFoundError(`Space agent session ${sessionId} was not found.`);
    }
    const parsed = updateSpaceAgentSessionInputSchema.parse(input);
    const nextPaneId = parsed.paneId ?? current.paneId;
    const nextRoomId = parsed.roomId ?? current.roomId;
    const pane = this.panes.get(nextPaneId);
    if (!pane || pane.roomId !== nextRoomId) {
      throw new SpaceNotFoundError(`Pane ${nextPaneId} was not found.`);
    }
    if (!this.rooms.has(nextRoomId)) {
      throw new SpaceNotFoundError(`Room ${nextRoomId} was not found.`);
    }
    const isActive = parsed.isActive === undefined ? current.isActive : parsed.isActive;
    const switchingSession = !current.isActive || nextPaneId !== current.paneId;
    const changingThread = parsed.threadId !== undefined && parsed.threadId !== current.threadId;
    if (guardBusyRuns && isActive && (switchingSession || changingThread)) {
      const busy = [...this.spaceAgentRuns.values()].filter(run =>
        [current.paneId, nextPaneId].includes(run.paneId) && (run.status === "QUEUED" || run.status === "RUNNING")
      );
      // Match the worker's run-before-session checkpoint order without allowing
      // a different session or pane to claim the active run's thread.
      const runCheckpoint = !switchingSession && parsed.threadId != null && busy.every(run =>
        run.sessionId === current.sessionId && run.paneId === current.paneId && run.codexThreadId === parsed.threadId
      );
      // Reactivating a session in its own pane while its own run finishes claims nothing another session holds.
      const ownRunsOnly = !changingThread && nextPaneId === current.paneId && busy.every(run => run.sessionId === current.sessionId);
      if (busy.length && !runCheckpoint && !ownRunsOnly) throw new SpaceConflictError("Finish or stop the current action before switching Dots.");
    }
    const timestamp = nowIso();
    const updated = spaceAgentSessionRecordSchema.parse({
      ...current,
      ...parsed,
      paneId: nextPaneId,
      roomId: nextRoomId,
      threadId: parsed.threadId === undefined ? current.threadId : parsed.threadId,
      selectedProviderId: parsed.selectedProviderId === undefined ? current.selectedProviderId : parsed.selectedProviderId,
      selectedModelId: parsed.selectedModelId === undefined ? current.selectedModelId : parsed.selectedModelId,
      selectedModelConfigId:
        parsed.selectedModelConfigId === undefined ? current.selectedModelConfigId : parsed.selectedModelConfigId,
      selectedProviderName:
        parsed.selectedProviderName === undefined ? current.selectedProviderName : parsed.selectedProviderName,
      selectedModelName: parsed.selectedModelName === undefined ? current.selectedModelName : parsed.selectedModelName,
      selectedReasoningKey:
        parsed.selectedReasoningKey === undefined ? current.selectedReasoningKey : parsed.selectedReasoningKey,
      selectedToolIds: parsed.selectedToolIds === undefined ? current.selectedToolIds : parsed.selectedToolIds,
      permissionMode: parsed.permissionMode === undefined ? current.permissionMode : parsed.permissionMode,
      collaborationMode: parsed.collaborationMode === undefined ? current.collaborationMode : parsed.collaborationMode,
      isActive: parsed.isActive === undefined ? current.isActive : parsed.isActive,
      lastSyncedAt: parsed.lastSyncedAt === undefined ? current.lastSyncedAt : parsed.lastSyncedAt,
      updatedAt: timestamp
    });
    if (updated.isActive) {
      for (const [existingSessionId, existing] of this.spaceAgentSessions.entries()) {
        if (existing.paneId === updated.paneId && existing.sessionId !== updated.sessionId && existing.isActive) {
          this.spaceAgentSessions.set(existingSessionId, { ...existing, isActive: false, updatedAt: timestamp });
        }
      }
    }
    this.spaceAgentSessions.set(sessionId, updated);
    return updated;
  }

  listSpaceAgentMessages(sessionId: string, limit?: number): SpaceAgentMessageRecord[] {
    if (!this.spaceAgentSessions.has(sessionId)) {
      throw new SpaceNotFoundError(`Space agent session ${sessionId} was not found.`);
    }
    const messages = [...this.spaceAgentMessages.values()]
      .filter((message) => message.sessionId === sessionId)
      .map((message) => ({ ...message, clientRequestId: [...this.spaceAgentRuns.values()].find((run) => run.promptMessageId === message.messageId)?.clientRequestId }))
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt));
    return limit === undefined ? messages : messages.slice(-Math.max(1, Math.min(500, Math.trunc(limit))));
  }

  countSpaceAgentMessages(sessionId: string): number {
    if (!this.spaceAgentSessions.has(sessionId)) {
      throw new SpaceNotFoundError(`Space agent session ${sessionId} was not found.`);
    }
    return [...this.spaceAgentMessages.values()].filter((message) => message.sessionId === sessionId).length;
  }

  createSpaceAgentMessage(
    input: CreateSpaceAgentMessageInput
  ): SpaceAgentMessageRecord {
    const parsed = createSpaceAgentMessageInputSchema.parse(input);
    if (!this.spaceAgentSessions.has(parsed.sessionId)) {
      throw new SpaceNotFoundError(`Space agent session ${parsed.sessionId} was not found.`);
    }
    const timestamp = nowIso();
    const message = spaceAgentMessageRecordSchema.parse({
      ...parsed,
      messageId: parsed.messageId ?? makeSpaceId("agent_msg"),
      runId: parsed.runId ?? null,
      status: parsed.status ?? "COMPLETED",
      createdAt: timestamp,
      updatedAt: timestamp
    });
    this.spaceAgentMessages.set(message.messageId, message);
    return message;
  }

  updateSpaceAgentMessage(
    messageId: string,
    input: UpdateSpaceAgentMessageInput,
    _traceId?: string,
    expectedStatus?: SpaceAgentMessageRecord["status"]
  ): SpaceAgentMessageRecord {
    const current = this.spaceAgentMessages.get(messageId);
    if (!current) {
      throw new SpaceNotFoundError(`Space agent message ${messageId} was not found.`);
    }
    const parsed = updateSpaceAgentMessageInputSchema.parse(input);
    if (expectedStatus !== undefined && current.status !== expectedStatus) return current;
    const updated = spaceAgentMessageRecordSchema.parse({
      ...current,
      ...parsed,
      runId: parsed.runId === undefined ? current.runId : parsed.runId,
      updatedAt: nowIso()
    });
    this.spaceAgentMessages.set(messageId, updated);
    return updated;
  }

  getSpaceAgentSubmission(paneId: string, clientRequestId: string): SpaceAgentRunRecord | null {
    return [...this.spaceAgentRuns.values()].find(run => run.paneId === paneId && run.clientRequestId === clientRequestId) ?? null;
  }

  createSpaceAgentSubmission(input: { run: CreateSpaceAgentRunInput; content: string }, traceId = makeSpaceId("trace")) {
    const parsed = createSpaceAgentRunInputSchema.parse(input.run);
    if (Boolean(parsed.clientRequestId) !== Boolean(parsed.requestFingerprint)) {
      throw new SpaceConflictError("A submission key requires its request fingerprint.");
    }
    const existing = parsed.clientRequestId ? this.getSpaceAgentSubmission(parsed.paneId, parsed.clientRequestId) : null;
    if (existing) {
      if (existing.requestFingerprint !== parsed.requestFingerprint) throw new SpaceConflictError("This submission key was already used for a different request.");
      return { created: false, run: existing };
    }
    const session = this.spaceAgentSessions.get(parsed.sessionId);
    if (!session || session.paneId !== parsed.paneId || session.roomId !== parsed.roomId || !session.isActive) {
      throw new SpaceConflictError("The Chat session changed. Reload it before sending.");
    }
    if ([...this.spaceAgentRuns.values()].some(run => run.paneId === parsed.paneId && (run.status === "QUEUED" || run.status === "RUNNING"))) {
      throw new SpaceConflictError("This Chat pane already has an active task.");
    }
    const prompt = createSpaceAgentMessageInputSchema.parse({ messageId: parsed.promptMessageId, sessionId: parsed.sessionId,
      role: "user", content: input.content, status: "COMPLETED" });
    const response = createSpaceAgentMessageInputSchema.parse({ messageId: parsed.responseMessageId, sessionId: parsed.sessionId,
      role: "assistant", content: "", status: "RUNNING" });
    if ((parsed.runId && this.spaceAgentRuns.has(parsed.runId)) || prompt.messageId === response.messageId ||
        this.spaceAgentMessages.has(parsed.promptMessageId) || this.spaceAgentMessages.has(parsed.responseMessageId)) {
      throw new SpaceConflictError("Submission message IDs must be new and distinct.");
    }
    this.createSpaceAgentMessage(prompt);
    this.createSpaceAgentMessage(response);
    const run = this.createSpaceAgentRun(parsed, traceId);
    this.updateSpaceAgentSession(session.sessionId, { status: "RUNNING", lastSyncedAt: nowIso() });
    return { created: true, run };
  }

  createSpaceAgentRun(input: CreateSpaceAgentRunInput, traceId = makeSpaceId("trace")): SpaceAgentRunRecord {
    const parsed = createSpaceAgentRunInputSchema.parse(input);
    const session = this.spaceAgentSessions.get(parsed.sessionId);
    if (!session || session.paneId !== parsed.paneId || session.roomId !== parsed.roomId) {
      throw new SpaceNotFoundError(`Space agent session ${parsed.sessionId} was not found.`);
    }
    if (!this.spaceAgentMessages.has(parsed.promptMessageId) || !this.spaceAgentMessages.has(parsed.responseMessageId)) {
      throw new SpaceNotFoundError("Space agent run messages were not found.");
    }
    const timestamp = nowIso();
    const run = spaceAgentRunRecordSchema.parse({
      ...parsed,
      ledger: transitionAgentRunLedger({ status: parsed.status, at: timestamp }),
      runId: parsed.runId ?? makeSpaceId("agent_run"),
      temporalRunId: parsed.temporalRunId ?? null,
      codexThreadId: parsed.codexThreadId ?? null,
      codexTurnId: parsed.codexTurnId ?? null,
      errorCode: parsed.errorCode ?? null,
      errorMessage: parsed.errorMessage ?? null,
      startedAt: parsed.status === "RUNNING" ? timestamp : null,
      runtimeModelAtStart: null,
      createdAt: timestamp,
      updatedAt: timestamp,
      completedAt: parsed.completedAt ?? null
    });
    this.spaceAgentRuns.set(run.runId, run);
    this.updateSpaceAgentMessage(run.promptMessageId, { runId: run.runId });
    this.updateSpaceAgentMessage(run.responseMessageId, { runId: run.runId });
    if (run.status === "QUEUED" || run.status === "RUNNING") {
      this.appendEvent({
        roomId: run.roomId,
        paneId: run.paneId,
        turnId: null,
        workflowId: run.workflowId,
        traceId,
        type: "TURN_STARTED",
        message: "Pane agent run started.",
        payload: {
          status: run.status,
          sourceType: "CHAT",
          runId: run.runId,
          sessionId: run.sessionId
        }
      });
    }
    return run;
  }

  updateSpaceAgentRun(runId: string, input: UpdateSpaceAgentRunInput, traceId = makeSpaceId("trace")): SpaceAgentRunRecord {
    const current = this.spaceAgentRuns.get(runId);
    if (!current) {
      throw new SpaceNotFoundError(`Space agent run ${runId} was not found.`);
    }
    const { usage, cost, ...parsed } = updateSpaceAgentRunInputSchema.parse(input);
    const terminal = parsed.status === "COMPLETED" || parsed.status === "FAILED" || parsed.status === "INTERRUPTED";
    const updated = spaceAgentRunRecordSchema.parse({
      ...current,
      ...parsed,
      ledger: transitionAgentRunLedger({ current: current.ledger ?? transitionAgentRunLedger({ status: current.status, at: null,
          runtimeModelAtStart: current.runtimeModelAtStart }), status: parsed.status ?? current.status, at: nowIso(),
        runtimeModelAtStart: parsed.runtimeModelAtStart, evaluation: parsed.evaluation, usage, cost }),
      startedAt: current.startedAt ?? (parsed.status === "RUNNING" ? nowIso() : null),
      temporalRunId: parsed.temporalRunId === undefined ? current.temporalRunId : parsed.temporalRunId,
      codexThreadId: parsed.codexThreadId === undefined ? current.codexThreadId : parsed.codexThreadId,
      codexTurnId: parsed.codexTurnId === undefined ? current.codexTurnId : parsed.codexTurnId,
      errorCode: parsed.errorCode === undefined ? current.errorCode : parsed.errorCode,
      errorMessage: parsed.errorMessage === undefined ? current.errorMessage : parsed.errorMessage,
      updatedAt: nowIso(),
      completedAt: parsed.completedAt === undefined ? (terminal ? nowIso() : current.completedAt) : parsed.completedAt
    });
    this.spaceAgentRuns.set(runId, updated);
    if (
      (updated.status === "FAILED" || updated.status === "INTERRUPTED") &&
      current.status !== updated.status
    ) {
      this.appendEvent({
        roomId: updated.roomId,
        paneId: updated.paneId,
        turnId: null,
        workflowId: null,
        traceId,
        type: "TURN_FAILED",
        message: updated.status === "INTERRUPTED" ? "Pane agent run interrupted." : "Pane agent run failed.",
        payload: {
          status: updated.status,
          sourceType: "CHAT",
          runId: updated.runId,
          sessionId: updated.sessionId,
          reasonCode: updated.errorCode
        }
      });
    }
    return updated;
  }

  updateSpaceAgentRunByWorkflowId(
    workflowId: string,
    input: UpdateSpaceAgentRunInput,
    traceId = makeSpaceId("trace")
  ): SpaceAgentRunRecord {
    const run = [...this.spaceAgentRuns.values()].find((candidate) => candidate.workflowId === workflowId);
    if (!run) {
      throw new SpaceNotFoundError(`Space agent run for workflow ${workflowId} was not found.`);
    }
    return this.updateSpaceAgentRun(run.runId, input, traceId);
  }

  completeSpaceAgentRun(input: CompleteSpaceAgentRunInput): CompletedSpaceAgentRunRecord {
    if (input.evaluation) agentRunEvaluationSchema.parse(input.evaluation);
    const currentRun = this.spaceAgentRuns.get(input.runId);
    const currentSession = this.spaceAgentSessions.get(input.sessionId);
    const currentMessage = this.spaceAgentMessages.get(input.responseMessageId);
    if (!currentRun || currentRun.sessionId !== input.sessionId) {
      throw new SpaceNotFoundError(`Space agent run ${input.runId} was not found.`);
    }
    if (!currentSession || currentSession.sessionId !== currentRun.sessionId) {
      throw new SpaceNotFoundError(`Space agent session ${input.sessionId} was not found.`);
    }
    if (!currentMessage || currentMessage.sessionId !== input.sessionId || currentMessage.messageId !== currentRun.responseMessageId) {
      throw new SpaceNotFoundError(`Space agent response message ${input.responseMessageId} was not found.`);
    }
    // A replayed completion (unchanged response after a lost acknowledgement) still records
    // what it carries, but returns the run's original TURN_COMPLETED event instead of a second one.
    const replayedEvent = currentRun.status === "COMPLETED" && currentMessage.status === "COMPLETED" &&
      currentMessage.content === input.responseContent
      ? [...this.events].reverse().find((candidate) =>
          candidate.type === "TURN_COMPLETED" && candidate.paneId === currentRun.paneId &&
          (candidate.payload as { runId?: unknown } | null)?.runId === currentRun.runId)
      : undefined;
    const responseMessage = this.updateSpaceAgentMessage(input.responseMessageId, {
      content: input.responseContent,
      status: "COMPLETED"
    });
    if (input.roomAgentOutcome) this.roomAgentTurnOutcomes.set(input.runId, input.roomAgentOutcome);
    const run = this.updateSpaceAgentRun(input.runId, {
      evaluation: input.evaluation,
      status: "COMPLETED",
      codexThreadId: input.codexThreadId,
      codexTurnId: input.codexTurnId,
      errorCode: null,
      errorMessage: null,
      completedAt: input.completedAt
    });
    const pane = this.panes.get(currentRun.paneId);
    const paneClosed = pane?.isClosed ?? false;
    const hasOtherRunningRun = [...this.spaceAgentRuns.values()].some(
      (candidate) => candidate.sessionId === input.sessionId && candidate.status === "RUNNING" && candidate.runId !== input.runId
    );
    const session = this.writeSpaceAgentSession(input.sessionId, {
      status: "READY",
      threadId: input.codexThreadId,
      lastSyncedAt: input.completedAt,
      isActive: currentSession.isActive && (!paneClosed || this.roomAgentPaneIds.get(currentSession.roomId) === currentSession.paneId || hasOtherRunningRun)
    }, false);
    const event = replayedEvent ?? this.appendEvent({
      roomId: run.roomId,
      paneId: run.paneId,
      turnId: null,
      workflowId: null,
      traceId: input.traceId,
      type: "TURN_COMPLETED",
      message: "Codex turn completed.",
      payload: {
        status: run.status,
        runId: run.runId,
        sourceType: input.sourceType,
        codexThreadId: input.codexThreadId,
        codexTurnId: input.codexTurnId
      }
    });
    return { run, session, responseMessage, event };
  }

  getLatestSpaceAgentRun(sessionId: string): SpaceAgentRunRecord | null {
    if (!this.spaceAgentSessions.has(sessionId)) {
      throw new SpaceNotFoundError(`Space agent session ${sessionId} was not found.`);
    }
    return (
      [...this.spaceAgentRuns.values()]
        .filter((run) => run.sessionId === sessionId)
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0] ?? null
    );
  }

  hasRunningSpaceAgentRun(sessionId: string): boolean {
    if (!this.spaceAgentSessions.has(sessionId)) {
      throw new SpaceNotFoundError(`Space agent session ${sessionId} was not found.`);
    }
    return [...this.spaceAgentRuns.values()].some((run) => run.sessionId === sessionId && run.status === "RUNNING");
  }

  getActivePaneCliSession(paneId: string): PaneCliSession | null {
    return [...this.paneCliSessions.values()].find((session) => session.paneId === paneId && session.isActive) ?? null;
  }

  getActivePaneCliSessionByCodexThreadId(codexThreadId: string): PaneCliSession | null {
    return (
      [...this.paneCliSessions.values()]
        .filter((session) => session.isActive && session.codexThreadId === codexThreadId)
        .sort((left, right) => {
          if (left.startedAt !== right.startedAt) return left.startedAt.localeCompare(right.startedAt);
          if (left.updatedAt !== right.updatedAt) return left.updatedAt.localeCompare(right.updatedAt);
          return left.sessionId.localeCompare(right.sessionId);
        })[0] ?? null
    );
  }

  getLatestPaneCliSessionByCodexThreadId(codexThreadId: string): PaneCliSession | null {
    return (
      [...this.paneCliSessions.values()]
        .filter((session) => session.codexThreadId === codexThreadId)
        .sort((left, right) => {
          if (left.updatedAt !== right.updatedAt) return right.updatedAt.localeCompare(left.updatedAt);
          if (left.startedAt !== right.startedAt) return right.startedAt.localeCompare(left.startedAt);
          return right.sessionId.localeCompare(left.sessionId);
        })[0] ?? null
    );
  }

  getCliTask(taskId: string): CliTaskRecord | null {
    return this.cliTasks.get(taskId) ?? null;
  }

  getCliTaskRevision(revisionId: string): CliTaskRevisionRecord | null {
    return this.cliTaskRevisions.get(revisionId) ?? null;
  }

  getCliTaskRevisionByNativeRef(runtimeId: string, nativeTaskRef: string): CliTaskRevisionRecord | null {
    return [...this.cliTaskRevisions.values()].find(
      (revision) => revision.runtimeId === runtimeId && revision.nativeTaskRef === nativeTaskRef
    ) ?? null;
  }

  createCliTaskRevision(
    input: CreateCliTaskRevisionInput
  ): CliTaskRevisionRecord {
    const revisionId = idSchema.parse(input.revisionId);
    const taskId = idSchema.parse(input.taskId);
    if (this.cliTaskRevisions.has(revisionId)) {
      throw new SpaceConflictError(`CLI task revision ${revisionId} already exists.`);
    }
    const sourceRevision = input.sourceRevisionId ? this.cliTaskRevisions.get(input.sourceRevisionId) : null;
    if (input.sourceRevisionId && (!sourceRevision || sourceRevision.taskId !== taskId)) {
      throw new SpaceConflictError("CLI task revision source must belong to the same logical task.");
    }
    if (input.nativeTaskRef) {
      const nativeOwner = this.getCliTaskRevisionByNativeRef(input.runtimeId, input.nativeTaskRef);
      if (nativeOwner) {
        this.cliTaskRevisions.set(nativeOwner.revisionId, {
          ...nativeOwner,
          nativeTaskRef: null,
          updatedAt: nowIso()
        });
      }
    }
    const timestamp = nowIso();
    const currentTask = this.cliTasks.get(taskId);
    const task: CliTaskRecord = currentTask ?? {
      taskId,
      currentRevisionId: null,
      createdAt: timestamp,
      updatedAt: timestamp
    };
    const revision: CliTaskRevisionRecord = {
      ...input,
      revisionId,
      taskId,
      nativeTaskRef: input.nativeTaskRef ?? null,
      sourceRevisionId: input.sourceRevisionId ?? null,
      latestSpaceSessionId: input.latestSpaceSessionId ?? null,
      cwd: input.cwd ?? null,
      modelId: input.modelId ?? null,
      createdAt: timestamp,
      updatedAt: timestamp
    };
    this.cliTaskRevisions.set(revisionId, revision);
    this.cliTasks.set(taskId, { ...task, currentRevisionId: revisionId, updatedAt: timestamp });
    return revision;
  }

  updateCliTaskRevision(
    revisionId: string,
    input: UpdateCliTaskRevisionInput
  ): CliTaskRevisionRecord {
    const current = this.cliTaskRevisions.get(revisionId);
    if (!current) throw new SpaceNotFoundError(`CLI task revision ${revisionId} was not found.`);
    if (input.nativeTaskRef) {
      const owner = this.getCliTaskRevisionByNativeRef(current.runtimeId, input.nativeTaskRef);
      if (owner && owner.revisionId !== revisionId) {
        this.cliTaskRevisions.set(owner.revisionId, { ...owner, nativeTaskRef: null, updatedAt: nowIso() });
      }
    }
    const timestamp = nowIso();
    const updated: CliTaskRevisionRecord = {
      ...current,
      ...input,
      nativeTaskRef: input.nativeTaskRef === undefined ? current.nativeTaskRef : input.nativeTaskRef,
      latestSpaceSessionId:
        input.latestSpaceSessionId === undefined ? current.latestSpaceSessionId : input.latestSpaceSessionId,
      updatedAt: timestamp
    };
    this.cliTaskRevisions.set(revisionId, updated);
    const task = this.cliTasks.get(current.taskId);
    if (task) this.cliTasks.set(task.taskId, { ...task, updatedAt: timestamp });
    return updated;
  }

  listPaneCliSessions(paneId: string, limit?: number): PaneCliSession[] {
    // Every session of the pane unless a caller asks for fewer (until 31/10 20 by default, 100 at most).
    const boundedLimit = limit === undefined ? undefined : Math.max(1, Math.trunc(limit));
    return [...this.paneCliSessions.values()]
      .filter((session) => session.paneId === paneId)
      .sort((left, right) => {
        if (left.startedAt !== right.startedAt) return right.startedAt.localeCompare(left.startedAt);
        if (left.updatedAt !== right.updatedAt) return right.updatedAt.localeCompare(left.updatedAt);
        if (left.isActive !== right.isActive) return left.isActive ? -1 : 1;
        return right.sessionId.localeCompare(left.sessionId);
      })
      .slice(0, boundedLimit);
  }

  listActivePaneCliSessions(runtimeId: string): PaneCliSession[] {
    return [...this.paneCliSessions.values()]
      .filter((session) => session.runtimeId === runtimeId && session.isActive && session.status === "RUNNING")
      .sort((left, right) => left.startedAt.localeCompare(right.startedAt));
  }

  listActivePaneCliSessionsForRuntimes(runtimeIds: readonly string[]): PaneCliSession[] {
    const parsedRuntimeIds = new Set<string>(runtimeIds);
    return [...this.paneCliSessions.values()]
      .filter((session) => parsedRuntimeIds.has(session.runtimeId) && session.isActive && session.status === "RUNNING")
      .sort((left, right) => left.startedAt.localeCompare(right.startedAt));
  }

  isCliAccountProfileInUse(runtimeId: CliToggleRuntimeId, profileId: string): boolean {
    const parsedRuntimeId = cliToggleRuntimeIdSchema.parse(runtimeId);
    const parsedProfileId = cliAccountProfileIdSchema.parse(profileId);
    return [...this.paneCliSessions.values()].some((session) =>
      session.runtimeId === parsedRuntimeId &&
      session.accountProfileId === parsedProfileId &&
      session.isActive &&
      session.status !== "EXITED" &&
      session.status !== "ERROR"
    );
  }

  private cliAccountProfilesFor(runtimeId: CliToggleRuntimeId): Map<string, CliAccountProfile> {
    const parsedRuntimeId = cliToggleRuntimeIdSchema.parse(runtimeId);
    let profiles = this.cliAccountProfiles.get(parsedRuntimeId);
    if (!profiles) {
      profiles = new Map<string, CliAccountProfile>();
      this.cliAccountProfiles.set(parsedRuntimeId, profiles);
    }
    return profiles;
  }

  listCliAccountProfiles(runtimeId: CliToggleRuntimeId): CliAccountProfile[] {
    return [...this.cliAccountProfilesFor(runtimeId).values()]
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.profileId.localeCompare(right.profileId));
  }

  getCliAccountProfile(runtimeId: CliToggleRuntimeId, profileId: string): CliAccountProfile | null {
    return this.cliAccountProfilesFor(runtimeId).get(cliAccountProfileIdSchema.parse(profileId)) ?? null;
  }

  createCliAccountProfile(
    runtimeId: CliToggleRuntimeId,
    input: CreateCliAccountProfileInput,
    updatedBy: string
  ): CliAccountProfile {
    const parsed = createCliAccountProfileInputSchema.parse(input);
    const profiles = this.cliAccountProfilesFor(runtimeId);
    const timestamp = nowIso();
    const profile = cliAccountProfileSchema.parse({
      runtimeId: parsed.runtimeId,
      profileId: parsed.profileId,
      displayName: parsed.displayName,
      createdAt: profiles.get(parsed.profileId)?.createdAt ?? timestamp,
      updatedAt: timestamp,
      updatedBy
    });
    profiles.set(parsed.profileId, profile);
    return profile;
  }

  removeCliAccountProfile(runtimeId: CliToggleRuntimeId, profileId: string): boolean {
    const profiles = this.cliAccountProfilesFor(runtimeId);
    const parsedProfileId = cliAccountProfileIdSchema.parse(profileId);
    return profiles.delete(parsedProfileId);
  }

  listPaneCliTaskHistory(input: ListPaneCliTaskHistoryInput): StorePageResult<PaneCliTaskHistoryRecord> {
    const page = Math.max(1, Math.trunc(input.page));
    const pageSize = Math.min(100, Math.max(1, Math.trunc(input.pageSize)));
    const query = input.query?.trim().toLocaleLowerCase() ?? "";
    const allowedRuntimeIds = input.runtimeIds ? new Set(input.runtimeIds) : null;
    const nousPaneIds = new Set([...this.paneBatchResults].flatMap(([key, batch]) =>
      String(JSON.parse(key)[2]).startsWith("nous:") ? batch.panes.map((pane) => pane.id) : []));
    const records = [...this.cliTasks.values()].flatMap((task) => {
      if (this.hiddenPaneCliTaskIds.has(task.taskId)) return [];
      const revision = task.currentRevisionId ? this.cliTaskRevisions.get(task.currentRevisionId) : null;
      if (!revision?.latestSpaceSessionId) return [];
      const session = this.paneCliSessions.get(revision.latestSpaceSessionId);
      if (!session || session.purpose !== "NORMAL") return [];
      if (allowedRuntimeIds && !allowedRuntimeIds.has(revision.runtimeId)) return [];
      const pane = this.panes.get(session.paneId);
      if (!pane) return [];
      const transcript = this.listPaneCliTranscriptChunks(session.sessionId);
      const transcriptFirstUserMessage = transcript.find(
        (chunk) => chunk.stream === "stdin" && chunk.content.trim()
      )?.content.trim();
      const firstUserMessage = revision.firstUserMessage.trim() || transcriptFirstUserMessage || "";
      if (!firstUserMessage && !revision.nativeTaskRef) return [];
      const transcriptPreview = [...transcript]
        .reverse()
        .find((chunk) => (chunk.stream === "stdout" || chunk.stream === "stderr") && chunk.content.trim())
        ?.content.trim();
      const preview = revision.preview.trim() || transcriptPreview || firstUserMessage;
      const recencyAt = [revision.updatedAt, transcript.at(-1)?.createdAt, session.updatedAt]
        .filter((value): value is string => Boolean(value))
        .sort()
        .at(-1)!;
      return [{
        taskId: task.taskId,
        revision,
        session,
        paneTitle: revision.displayTitle.trim() || pane.title,
        paneMode: pane.mode,
        paneClosed: pane.isClosed,
        engineerWorker: pane.engineerCopilotMetadata?.role === "WORKER",
        openedByNous: nousPaneIds.has(pane.id),
        firstUserMessage,
        preview,
        recencyAt
      }];
    }).filter((record) => {
      if (!query) return true;
      return `${record.paneTitle}\n${record.firstUserMessage}\n${record.preview}`.toLocaleLowerCase().includes(query);
    }).sort((left, right) => {
      if (left.recencyAt !== right.recencyAt) return right.recencyAt.localeCompare(left.recencyAt);
      return right.taskId.localeCompare(left.taskId);
    });
    const start = (page - 1) * pageSize;
    return { items: records.slice(start, start + pageSize), total: records.length };
  }

  listInactivePaneCliTaskIds(): string[] {
    const taskIds: string[] = [];
    let page = 1;
    while (true) {
      const history = this.listPaneCliTaskHistory({ page, pageSize: 100 });
      for (const item of history.items) {
        const hasActiveSession = [...this.paneCliSessions.values()].some(
          (session) => session.cliTaskId === item.taskId && session.isActive
        );
        if (!hasActiveSession) taskIds.push(item.taskId);
      }
      if (page * 100 >= history.total) break;
      page += 1;
    }
    return [...new Set(taskIds)].sort();
  }

  hideInactivePaneCliTasks(taskIds: string[]): string[] {
    const hidden: string[] = [];
    for (const taskId of [...new Set(taskIds)].sort()) {
      if (!this.cliTasks.has(taskId) || this.hiddenPaneCliTaskIds.has(taskId)) continue;
      const hasActiveSession = [...this.paneCliSessions.values()].some(
        (session) => session.cliTaskId === taskId && session.isActive
      );
      if (hasActiveSession) continue;
      this.hiddenPaneCliTaskIds.add(taskId);
      hidden.push(taskId);
    }
    return hidden;
  }

  restorePaneCliTasks(taskIds: string[]): void {
    for (const taskId of taskIds) this.hiddenPaneCliTaskIds.delete(taskId);
  }

  getPaneTitlesByCodexThreadIds(codexThreadIds: string[]): Map<string, string> {
    const wanted = new Set(codexThreadIds.filter(Boolean));
    const selected = new Map<string, { title: string; session: PaneCliSession }>();
    for (const session of this.paneCliSessions.values()) {
      if (!session.codexThreadId || !wanted.has(session.codexThreadId)) continue;
      const pane = this.panes.get(session.paneId);
      if (!pane?.title.trim()) continue;
      const existing = selected.get(session.codexThreadId);
      if (
        !existing ||
        session.updatedAt.localeCompare(existing.session.updatedAt) > 0 ||
        (session.updatedAt === existing.session.updatedAt && session.startedAt.localeCompare(existing.session.startedAt) > 0) ||
        (session.updatedAt === existing.session.updatedAt &&
          session.startedAt === existing.session.startedAt &&
          session.sessionId.localeCompare(existing.session.sessionId) > 0)
      ) {
        selected.set(session.codexThreadId, { title: pane.title, session });
      }
    }
    return new Map([...selected.entries()].map(([threadId, entry]) => [threadId, entry.title]));
  }

  private assertActiveCodexThreadAvailable(sessionId: string, codexThreadId: string): void {
    const owner = this.getActivePaneCliSessionByCodexThreadId(codexThreadId);
    if (owner && owner.sessionId !== sessionId) {
      throw new SpaceConflictError(`Codex thread ${codexThreadId} is already owned by active CLI session ${owner.sessionId}.`);
    }
  }

  getPaneCliSession(sessionId: string): PaneCliSession | null {
    return this.paneCliSessions.get(sessionId) ?? null;
  }

  listResumablePaneCliCodexThreadIds(codexThreadIds: string[]): Set<string> {
    const requested = new Set(codexThreadIds.filter(Boolean));
    if (requested.size === 0) return new Set();
    const resumable = new Set<string>();
    for (const session of this.paneCliSessions.values()) {
      if (!session.codexThreadId || !requested.has(session.codexThreadId)) continue;
      if (session.purpose !== "NORMAL") continue;
      resumable.add(session.codexThreadId);
    }
    return resumable;
  }

  getActivePaneCliTerminalControlLease(sessionId: string): PaneCliTerminalControlLease | null {
    const active = [...this.paneCliTerminalControlLeases.values()].find(
      (lease) => lease.sessionId === sessionId && lease.status === "ACTIVE"
    );
    if (!active) return null;
    const timestamp = nowIso();
    if (active.expiresAt > timestamp) return active;
    const expired = paneCliTerminalControlLeaseSchema.parse({
      ...active,
      status: "EXPIRED",
      releasedAt: active.releasedAt ?? timestamp
    });
    this.paneCliTerminalControlLeases.set(expired.leaseId, expired);
    return null;
  }

  getPaneCliTerminalControlLease(leaseId: string): PaneCliTerminalControlLease | null {
    const lease = this.paneCliTerminalControlLeases.get(leaseId);
    if (!lease) return null;
    if (lease.status !== "ACTIVE" || lease.expiresAt > nowIso()) return lease;
    this.getActivePaneCliTerminalControlLease(lease.sessionId);
    return this.paneCliTerminalControlLeases.get(leaseId) ?? null;
  }

  createPaneCliTerminalControlLease(
    input: CreatePaneCliTerminalControlLeaseInput
  ): PaneCliTerminalControlLease {
    const parsed = createPaneCliTerminalControlLeaseInputSchema.parse(input);
    const session = this.paneCliSessions.get(parsed.sessionId);
    if (!session || session.paneId !== parsed.paneId || session.roomId !== parsed.roomId) {
      throw new SpaceNotFoundError(`CLI session ${parsed.sessionId} was not found.`);
    }
    const active = this.getActivePaneCliTerminalControlLease(parsed.sessionId);
    if (parsed.expectedActiveLeaseId === null ? active !== null : active?.leaseId !== parsed.expectedActiveLeaseId) {
      throw new SpaceConflictError(`CLI terminal control for session ${parsed.sessionId} changed before acquisition.`);
    }
    const leaseId = parsed.leaseId ?? makeSpaceId("cli_terminal_lease");
    if (this.paneCliTerminalControlLeases.has(leaseId)) {
      throw new SpaceConflictError(`CLI terminal control lease ${leaseId} already exists.`);
    }
    const timestamp = nowIso();
    if (active) {
      this.paneCliTerminalControlLeases.set(active.leaseId, paneCliTerminalControlLeaseSchema.parse({
        ...active,
        status: "REVOKED",
        releasedAt: active.releasedAt ?? timestamp
      }));
    }
    const lease = paneCliTerminalControlLeaseSchema.parse({
      leaseId,
      sessionId: parsed.sessionId,
      paneId: parsed.paneId,
      roomId: parsed.roomId,
      userId: parsed.userId,
      browserClientId: parsed.browserClientId,
      tabLineageId: parsed.tabLineageId,
      pageClientId: parsed.pageClientId,
      status: "ACTIVE",
      acquiredAt: timestamp,
      heartbeatAt: timestamp,
      expiresAt: new Date(Date.parse(timestamp) + parsed.ttlSeconds * 1_000).toISOString(),
      releasedAt: null
    });
    this.paneCliTerminalControlLeases.set(lease.leaseId, lease);
    return lease;
  }

  updatePaneCliTerminalControlLease(
    leaseId: string,
    input: UpdatePaneCliTerminalControlLeaseInput
  ): PaneCliTerminalControlLease {
    const parsed = updatePaneCliTerminalControlLeaseInputSchema.parse(input);
    const current = this.getPaneCliTerminalControlLease(leaseId);
    if (!current) throw new SpaceNotFoundError(`CLI terminal control lease ${leaseId} was not found.`);
    if (current.status !== parsed.expectedStatus) {
      throw new SpaceConflictError(`CLI terminal control lease ${leaseId} is no longer active.`);
    }
    const timestamp = nowIso();
    const status = parsed.status ?? current.status;
    const updated = paneCliTerminalControlLeaseSchema.parse({
      ...current,
      status,
      heartbeatAt: parsed.ttlSeconds === undefined ? current.heartbeatAt : timestamp,
      expiresAt: parsed.ttlSeconds === undefined
        ? current.expiresAt
        : new Date(Date.parse(timestamp) + parsed.ttlSeconds * 1_000).toISOString(),
      releasedAt: status === "ACTIVE" ? null : current.releasedAt ?? timestamp
    });
    this.paneCliTerminalControlLeases.set(leaseId, updated);
    return updated;
  }

  getPaneCliCodexThreadOwnership(codexThreadId: string): PaneCliCodexThreadOwnership | null {
    return this.paneCliCodexThreadOwnerships.get(codexThreadId) ?? null;
  }

  claimPaneCliCodexThread(
    sessionId: string,
    codexThreadId: string,
    source: Exclude<PaneCliCodexThreadOwnershipSource, "MIGRATION">
  ): PaneCliCodexThreadOwnership {
    const session = this.paneCliSessions.get(sessionId);
    if (!session) throw new SpaceNotFoundError(`CLI session ${sessionId} was not found.`);
    const current = this.paneCliCodexThreadOwnerships.get(codexThreadId);
    if (source === "AUTO" && current && current.cliSessionId !== sessionId) {
      throw new SpaceConflictError(
        `Codex thread ${codexThreadId} is permanently owned by CLI session ${current.cliSessionId}; use explicit history resume to transfer it.`
      );
    }
    const timestamp = nowIso();
    if (source === "HISTORY_TRANSFER" && session.cliTaskRevisionId) {
      const nativeOwner = this.getCliTaskRevisionByNativeRef(session.runtimeId, codexThreadId);
      if (nativeOwner && nativeOwner.revisionId !== session.cliTaskRevisionId) {
        this.updateCliTaskRevision(nativeOwner.revisionId, { nativeTaskRef: null });
      }
    }
    for (const [existingSessionId, existing] of this.paneCliSessions.entries()) {
      if (existingSessionId !== sessionId && existing.codexThreadId === codexThreadId) {
        this.paneCliSessions.set(existingSessionId, { ...existing, codexThreadId: null, updatedAt: timestamp });
      }
    }
    const updatedSession = this.updatePaneCliSession(sessionId, { codexThreadId });
    if (source === "AUTO" && session.codexThreadId && session.codexThreadId !== codexThreadId) {
      const replacedOwnership = this.paneCliCodexThreadOwnerships.get(session.codexThreadId);
      if (replacedOwnership?.source === "HISTORY_TRANSFER" && replacedOwnership.cliSessionId === sessionId) {
        this.paneCliCodexThreadOwnerships.delete(session.codexThreadId);
      }
    }
    const ownership = paneCliCodexThreadOwnershipSchema.parse({
      threadId: codexThreadId,
      roomId: updatedSession.roomId,
      paneId: updatedSession.paneId,
      cliSessionId: updatedSession.sessionId,
      source,
      createdAt: current?.createdAt ?? timestamp,
      updatedAt: timestamp
    });
    this.paneCliCodexThreadOwnerships.set(codexThreadId, ownership);
    return ownership;
  }

  createPaneCliSession(input: CreatePaneCliSessionInput, traceId?: string): PaneCliSession {
    const parsed = createPaneCliSessionInputSchema.parse(input);
    const pane = this.panes.get(parsed.paneId);
    if (!pane || pane.roomId !== parsed.roomId) {
      throw new SpaceNotFoundError(`Pane ${parsed.paneId} was not found.`);
    }
    if (pane.mode !== "TERMINAL" && pane.mode !== "JOB_APPLY" && pane.mode !== "MAIL_COPILOT" && pane.mode !== "MARKETING_COPILOT" && pane.mode !== "FREELANCE_COPILOT" && pane.mode !== "DESIGN" && pane.mode !== "APP_STUDIO" && pane.mode !== "VIDEO" && pane.mode !== "SECURITY_COPILOT" && pane.mode !== "MONITORING_COPILOT" && pane.mode !== "ENGINEER_COPILOT") {
      throw new SpaceConflictError(`Pane ${pane.id} is ${pane.mode}; CLI sessions require TERMINAL, JOB_APPLY, MAIL_COPILOT, MARKETING_COPILOT, FREELANCE_COPILOT, DESIGN, APP_STUDIO, VIDEO, SECURITY_COPILOT, MONITORING_COPILOT or ENGINEER_COPILOT panes.`);
    }
    if (pane.isClosed) {
      throw new SpaceConflictError(`Pane ${pane.id} is closed.`);
    }
    if (!this.rooms.has(parsed.roomId)) {
      throw new SpaceNotFoundError(`Room ${parsed.roomId} was not found.`);
    }
    const timestamp = nowIso();
    const sessionId = parsed.sessionId ?? makeSpaceId("cli_session");
    const cliTaskId = parsed.purpose === "NORMAL" ? parsed.cliTaskId ?? sessionId : null;
    const cliTaskRevisionId = parsed.purpose === "NORMAL" ? parsed.cliTaskRevisionId ?? sessionId : null;
    const sourceRevisionId = parsed.cliTaskId
      ? this.cliTasks.get(parsed.cliTaskId)?.currentRevisionId ?? null
      : null;
    if (cliTaskId && parsed.cliTaskId && !this.cliTasks.has(cliTaskId)) {
      throw new SpaceNotFoundError(`CLI task ${cliTaskId} was not found.`);
    }
    if (cliTaskRevisionId && parsed.cliTaskRevisionId) {
      const revision = this.cliTaskRevisions.get(cliTaskRevisionId);
      if (!revision || revision.taskId !== cliTaskId) {
        throw new SpaceConflictError("CLI task revision does not belong to the selected logical task.");
      }
    }
    const parsedSession = paneCliSessionSchema.parse({
      ...parsed,
      sessionId,
      modelId: parsed.modelId ?? null,
      cwd: parsed.cwd ?? null,
      codexThreadId: parsed.codexThreadId ?? null,
      cliTaskId,
      cliTaskRevisionId,
      status: parsed.status ?? "IDLE",
      statusReason: parsed.statusReason ?? null,
      exitCode: null,
      isActive: parsed.isActive ?? true,
      startedAt: parsed.startedAt ?? timestamp,
      updatedAt: parsed.updatedAt ?? timestamp,
      endedAt: null
    });
    // Like the Postgres upsert (GREATEST): replaying a session with an older
    // caller-supplied updatedAt must not move it back in time.
    const previous = this.paneCliSessions.get(parsedSession.sessionId);
    const session =
      previous && Date.parse(previous.updatedAt) > Date.parse(parsedSession.updatedAt)
        ? { ...parsedSession, updatedAt: previous.updatedAt }
        : parsedSession;
    if (session.isActive) {
      for (const [sessionId, existing] of this.paneCliSessions.entries()) {
        if (existing.paneId === session.paneId && existing.sessionId !== session.sessionId && existing.isActive) {
          this.paneCliSessions.set(sessionId, { ...existing, isActive: false, updatedAt: timestamp });
        }
      }
    }
    if (session.isActive && session.codexThreadId) {
      this.assertActiveCodexThreadAvailable(session.sessionId, session.codexThreadId);
    }
    this.paneCliSessions.set(session.sessionId, session);
    if (traceId && !this.cliSessionTraces.has(session.sessionId)) this.cliSessionTraces.set(session.sessionId, traceId);
    if (session.purpose === "NORMAL" && cliTaskId && cliTaskRevisionId) {
      this.hiddenPaneCliTaskIds.delete(cliTaskId);
      let revision = this.cliTaskRevisions.get(cliTaskRevisionId);
      if (!revision) {
        revision = this.createCliTaskRevision({
          revisionId: cliTaskRevisionId,
          taskId: cliTaskId,
          runtimeId: session.runtimeId,
          providerId: session.providerId,
          agentId: session.agentId,
          nativeTaskRef: session.codexThreadId,
          sourceRevisionId,
          displayTitle: pane.title,
          firstUserMessage: "",
          preview: "",
          cwd: session.cwd,
          modelId: session.modelId,
          reasoningEffort: session.reasoningEffort
        });
      }
      this.updateCliTaskRevision(revision.revisionId, {
        latestSpaceSessionId: session.sessionId,
        ...(session.codexThreadId ? { nativeTaskRef: session.codexThreadId } : {})
      });
    }
    return session;
  }

  updatePaneCliTerminalGeometry(sessionId: string, geometry: NonNullable<PaneCliSession["terminalGeometry"]>): void {
    const current = this.paneCliSessions.get(sessionId);
    if (!current) throw new SpaceNotFoundError(`CLI session ${sessionId} was not found.`);
    this.paneCliSessions.set(sessionId, { ...current, terminalGeometry: paneCliSessionSchema.shape.terminalGeometry.parse(geometry) });
  }

  updatePaneCliSession(
    sessionId: string,
    input: UpdatePaneCliSessionInput
  ): PaneCliSession {
    const current = this.paneCliSessions.get(sessionId);
    if (!current) {
      throw new SpaceNotFoundError(`CLI session ${sessionId} was not found.`);
    }
    const parsed = updatePaneCliSessionInputSchema.parse(input);
    const timestamp = nowIso();
    const terminal = parsed.status === "EXITED" || parsed.status === "ERROR";
    const updated = paneCliSessionSchema.parse({
      ...current,
      ...parsed,
      statusReason: parsed.statusReason === undefined ? current.statusReason : parsed.statusReason,
      exitCode: parsed.exitCode === undefined ? current.exitCode : parsed.exitCode,
      isActive: parsed.isActive === undefined ? current.isActive : parsed.isActive,
      codexThreadId: parsed.codexThreadId === undefined ? current.codexThreadId : parsed.codexThreadId,
      cliTaskId: parsed.cliTaskId === undefined ? current.cliTaskId : parsed.cliTaskId,
      cliTaskRevisionId:
        parsed.cliTaskRevisionId === undefined ? current.cliTaskRevisionId : parsed.cliTaskRevisionId,
      updatedAt: timestamp,
      endedAt: parsed.endedAt === undefined ? (terminal ? timestamp : current.endedAt) : parsed.endedAt
    });
    if (updated.isActive) {
      for (const [existingSessionId, existing] of this.paneCliSessions.entries()) {
        if (existing.paneId === updated.paneId && existing.sessionId !== updated.sessionId && existing.isActive) {
          this.paneCliSessions.set(existingSessionId, { ...existing, isActive: false, updatedAt: timestamp });
        }
      }
    }
    if (updated.isActive && updated.codexThreadId) {
      this.assertActiveCodexThreadAvailable(updated.sessionId, updated.codexThreadId);
    }
    this.paneCliSessions.set(sessionId, updated);
    if (
      updated.cliTaskId &&
      updated.cliTaskRevisionId &&
      this.cliTasks.get(updated.cliTaskId)?.currentRevisionId === updated.cliTaskRevisionId
    ) {
      this.updateCliTaskRevision(updated.cliTaskRevisionId, {
        latestSpaceSessionId: updated.sessionId,
        ...(updated.codexThreadId ? { nativeTaskRef: updated.codexThreadId } : {})
      });
    }
    return updated;
  }

  touchPaneCliSessionActivity(
    sessionId: string
  ): void {
    const current = this.paneCliSessions.get(sessionId);
    if (!current || current.status !== "RUNNING") return;
    this.paneCliSessions.set(sessionId, { ...current, updatedAt: nowIso() });
  }

  appendPaneCliTranscriptChunk(
    input: CreatePaneCliTranscriptChunkInput,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- kept for SpaceStore signature parity; the in-memory store has no trace log
    _traceId?: string
  ): PaneCliTranscriptChunk {
    const parsed = createPaneCliTranscriptChunkInputSchema.parse(input);
    const session = this.paneCliSessions.get(parsed.sessionId);
    const pane = this.panes.get(parsed.paneId);
    if (!session || session.paneId !== parsed.paneId || !pane) {
      throw new SpaceNotFoundError(`CLI session ${parsed.sessionId} was not found.`);
    }
    const byteLength = parsed.byteLength ?? Buffer.byteLength(parsed.content, "utf8");
    const chunk = paneCliTranscriptChunkSchema.parse({
      ...parsed,
      roomId: pane.roomId,
      chunkId: parsed.chunkId ?? makeSpaceId("cli_chunk"),
      byteLength,
      createdAt: nowIso()
    });
    this.paneCliTranscriptChunks.set(chunk.chunkId, chunk);
    if (session.cliTaskRevisionId && chunk.stream !== "system") {
      const revision = this.cliTaskRevisions.get(session.cliTaskRevisionId);
      if (revision) {
        this.updateCliTaskRevision(revision.revisionId, chunk.stream === "stdin"
          ? {
              firstUserMessage: revision.firstUserMessage || chunk.content.trim(),
              preview: revision.preview || chunk.content.trim()
            }
          : { preview: chunk.content.trim() || revision.preview });
      }
    }
    const chunks = [...this.paneCliTranscriptChunks.values()]
      .filter((candidate) => candidate.sessionId === chunk.sessionId)
      .sort((left, right) => left.sequence - right.sequence || left.createdAt.localeCompare(right.createdAt));
    const overflow = chunks.length - PANE_CLI_TRANSCRIPT_CHUNK_CAP;
    if (overflow > 0) {
      const stale = chunks.slice(0, overflow);
      for (const old of stale) this.paneCliTranscriptChunks.delete(old.chunkId);
      this.paneCliTrimmedTerminalModes.set(chunk.sessionId, foldTerminalModes(this.paneCliTrimmedTerminalModes.get(chunk.sessionId) ?? "",
        stale.filter((old) => old.stream === "stdout" || old.stream === "stderr").map((old) => old.content).join("")));
    }
    return chunk;
  }

  appendPaneCliTranscriptChunkAtNextSequence(
    input: Omit<CreatePaneCliTranscriptChunkInput, "sequence">,
    traceId = makeSpaceId("trace")
  ): PaneCliTranscriptChunk {
    const parsed = createPaneCliTranscriptChunkInputSchema.parse({ ...input, sequence: 0 });
    const sequence = this.listPaneCliTranscriptChunks(parsed.sessionId).reduce(
      (maximum, chunk) => Math.max(maximum, chunk.sequence),
      -1
    ) + 1;
    return this.appendPaneCliTranscriptChunk({ ...parsed, sequence }, traceId);
  }

  appendPaneCliHostOutputChunks(
    inputs: CreatePaneCliHostOutputInput[],
    // Every in-memory row already refreshes its task's preview (appendPaneCliTranscriptChunk).
    _preview?: CreatePaneCliHostOutputInput | null,
    traceId = makeSpaceId("trace")
  ): number {
    const batches = inputs.map((input) => createPaneCliHostOutputInputSchema.parse(input));
    return batches.reduce((last, batch) => Math.max(last, this.appendPaneCliHostOutputBatch(batch, traceId).sequence), -1);
  }

  private appendPaneCliHostOutputBatch(parsed: CreatePaneCliHostOutputInput, traceId: string): PaneCliTranscriptChunk {
    const existing = [...this.paneCliTranscriptChunks.values()].find(
      (chunk) =>
        chunk.sessionId === parsed.sessionId &&
        chunk.hostGenerationId === parsed.generationId &&
        chunk.hostOutputSequence === parsed.outputSequence
    );
    if (existing) return existing;
    const sequence = this.listPaneCliTranscriptChunks(parsed.sessionId).reduce(
      (maximum, chunk) => Math.max(maximum, chunk.sequence),
      -1
    ) + 1;
    const contents = splitCliHostTranscriptContent(parsed.content);
    let last!: PaneCliTranscriptChunk;
    for (const [index, content] of contents.entries()) {
      const final = index === contents.length - 1;
      last = this.appendPaneCliTranscriptChunk(
        {
          sessionId: parsed.sessionId,
          paneId: parsed.paneId,
          roomId: parsed.roomId,
          sequence: sequence + index,
          stream: parsed.stream,
          content,
          byteLength: new TextEncoder().encode(content).byteLength,
          hostGenerationId: final ? parsed.generationId : null,
          hostOutputSequence: final ? parsed.outputSequence : null
        },
        traceId
      );
    }
    return last;
  }

  getPaneCliHostOutputCursor(sessionId: string, generationId: string): number {
    if (!this.paneCliSessions.has(sessionId)) throw new SpaceNotFoundError(`CLI session ${sessionId} was not found.`);
    return [...this.paneCliTranscriptChunks.values()]
      .filter((chunk) => chunk.sessionId === sessionId && chunk.hostGenerationId === generationId)
      .reduce((maximum, chunk) => Math.max(maximum, chunk.hostOutputSequence ?? -1), -1);
  }

  listPaneCliTranscriptChunks(sessionId: string, limit = PANE_CLI_TRANSCRIPT_CHUNK_CAP): PaneCliTranscriptChunk[] {
    if (!this.paneCliSessions.has(sessionId)) {
      throw new SpaceNotFoundError(`CLI session ${sessionId} was not found.`);
    }
    const cappedLimit = Math.max(0, Math.min(Math.trunc(limit), PANE_CLI_TRANSCRIPT_CHUNK_CAP));
    const chunks = [...this.paneCliTranscriptChunks.values()]
      .filter((chunk) => chunk.sessionId === sessionId)
      .sort((left, right) => left.sequence - right.sequence || left.createdAt.localeCompare(right.createdAt));
    return cappedLimit === 0 ? [] : chunks.slice(-cappedLimit);
  }

  getPaneCliTerminalModes(sessionId: string, beforeSequence: number): string {
    const older = this.listPaneCliTranscriptChunks(sessionId, Number.MAX_SAFE_INTEGER)
      .filter((chunk) => chunk.sequence < beforeSequence && (chunk.stream === "stdout" || chunk.stream === "stderr"));
    return foldTerminalModes(this.paneCliTrimmedTerminalModes.get(sessionId) ?? "", older.map((chunk) => chunk.content).join(""));
  }

  pruneExpiredCliTranscriptChunks(input: {
    olderThanDays?: number;
    batchSize?: number;
  } = {}): { deletedChunks: number } {
    const olderThanDays = Math.max(1, input.olderThanDays ?? 7);
    const batchSize = Math.max(1, Math.min(input.batchSize ?? 500, 5000));
    const cutoff = Date.now() - olderThanDays * 86_400_000;
    const expiredSessionIds = new Set(
      [...this.paneCliSessions.values()]
        .filter((session) => session.status === "EXITED" && Date.parse(session.updatedAt) < cutoff)
        .map((session) => session.sessionId)
    );
    let deletedChunks = 0;
    for (const [chunkId, chunk] of this.paneCliTranscriptChunks) {
      if (expiredSessionIds.has(chunk.sessionId)) {
        this.paneCliTranscriptChunks.delete(chunkId);
        deletedChunks += 1;
        if (deletedChunks >= batchSize) break;
      }
    }
    return { deletedChunks };
  }

  pruneClosedPanes(input: {
    olderThanHours?: number;
    roomId?: string;
    batchSize?: number;
  } = {}): { deletedPanes: number } {
    const olderThanHours = Math.max(0, input.olderThanHours ?? 24);
    const batchSize = Math.max(1, Math.min(input.batchSize ?? 500, 5000));
    const cutoff = Date.now() - olderThanHours * 3_600_000;
    const roomAgentPaneIds = new Set(this.roomAgentPaneIds.values());
    // The newest closed Job, Marketing and Freelance Copilot pane of each room stays: a new one continues its browser tabs and account.
    const lastCopilot = new Map<string, Pane>();
    for (const pane of this.panes.values()) {
      if ((pane.mode !== "JOB_APPLY" && pane.mode !== "MARKETING_COPILOT" && pane.mode !== "FREELANCE_COPILOT") || !pane.isClosed) continue;
      const kept = lastCopilot.get(`${pane.roomId}:${pane.mode}`);
      if (!kept || pane.updatedAt > kept.updatedAt || (pane.updatedAt === kept.updatedAt && pane.id > kept.id)) lastCopilot.set(`${pane.roomId}:${pane.mode}`, pane);
    }
    const candidatePanes = [...this.panes.values()]
      .filter((pane) =>
        pane.isClosed &&
        Date.parse(pane.updatedAt) < cutoff &&
        (!input.roomId || pane.roomId === input.roomId) &&
        !roomAgentPaneIds.has(pane.id) &&
        lastCopilot.get(`${pane.roomId}:${pane.mode}`)?.id !== pane.id
      )
      .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
      .slice(0, batchSize);

    for (const pane of candidatePanes) {
      this.panes.delete(pane.id);
      this.agentPaneBindings.delete(pane.id);
      for (const [k, v] of this.paneCliSessions) {
        if (v.paneId === pane.id) this.paneCliSessions.delete(k);
      }
      for (const [k, v] of this.roomAgentTaskRuns) {
        if (v.paneId === pane.id) this.roomAgentTaskRuns.delete(k);
      }
    }
    return { deletedPanes: candidatePanes.length };
  }

  probe(): void {}

  listManagedCodexThreadIds(): string[] {
    return [...new Set([
      ...this.paneCliCodexThreadOwnerships.keys(),
      ...[...this.spaceAgentSessions.values()]
        .map((session) => session.threadId)
        .filter((threadId): threadId is string => Boolean(threadId))
    ])].sort();
  }

  listActiveManagedCodexThreadIds(): string[] {
    return [...new Set([
      ...[...this.paneCliSessions.values()]
        .filter((session) => session.isActive)
        .map((session) => session.codexThreadId)
        .filter((threadId): threadId is string => Boolean(threadId)),
      ...[...this.spaceAgentSessions.values()]
        .filter((session) => session.isActive)
        .map((session) => session.threadId)
        .filter((threadId): threadId is string => Boolean(threadId))
    ])].sort();
  }

  createCodexCliTurnMarker(input: CreateCodexCliTurnMarkerInput): CodexCliTurnMarkerRecord {
    const session = this.paneCliSessions.get(input.sessionId);
    if (!session || session.roomId !== input.roomId || session.paneId !== input.paneId) {
      throw new SpaceNotFoundError(`CLI session ${input.sessionId} was not found.`);
    }
    const existing = [...this.codexCliTurnMarkers.values()].find(
      (marker) => marker.sessionId === input.sessionId && marker.clientTurnMarker === input.clientTurnMarker
    );
    if (existing) return existing;
    const marker: CodexCliTurnMarkerRecord = {
      markerId: makeSpaceId("codex_cli_turn"),
      sessionId: input.sessionId,
      roomId: input.roomId,
      paneId: input.paneId,
      clientTurnMarker: input.clientTurnMarker,
      status: "PENDING",
      codexThreadId: session.codexThreadId,
      rolloutPath: null,
      completionEventId: null,
      submittedAt: input.submittedAt,
      completedAt: null,
      nextCheckAt: input.submittedAt,
      checkAttemptCount: 0,
      lockedAt: null,
      lockedBy: null,
      safeErrorCode: null,
      updatedAt: input.submittedAt
    };
    this.codexCliTurnMarkers.set(marker.markerId, marker);
    this.appendEvent({
      roomId: marker.roomId,
      paneId: marker.paneId,
      turnId: null,
      workflowId: null,
      traceId: `cli-turn:${marker.markerId}`,
      type: "TURN_STARTED",
      message: "Terminal turn started.",
      payload: {
        status: "RUNNING",
        sourceType: "TERMINAL",
        markerId: marker.markerId,
        clientTurnMarker: marker.clientTurnMarker,
        runtimeId: session.runtimeId
      }
    });
    return marker;
  }

  claimCodexCliTurnMarkers(input: {
    workerId: string;
    limit: number;
    now: string;
    staleBefore: string;
  }): CodexCliTurnMarkerRecord[] {
    for (const [markerId, marker] of this.codexCliTurnMarkers) {
      if (marker.status === "PROCESSING" && marker.lockedAt && marker.lockedAt < input.staleBefore) {
        this.codexCliTurnMarkers.set(markerId, {
          ...marker,
          status: "PENDING",
          lockedAt: null,
          lockedBy: null,
          safeErrorCode: "CODEX_CLI_MARKER_STALE_LOCK_RECOVERED",
          updatedAt: input.now
        });
      }
    }
    const markers = [...this.codexCliTurnMarkers.values()]
      .filter((marker) => marker.status === "PENDING" && marker.nextCheckAt <= input.now)
      .sort((left, right) => left.nextCheckAt.localeCompare(right.nextCheckAt) || left.submittedAt.localeCompare(right.submittedAt))
      .slice(0, Math.max(1, Math.min(input.limit, 50)));
    return markers.map((marker) => {
      const claimed = {
        ...marker,
        status: "PROCESSING" as const,
        checkAttemptCount: marker.checkAttemptCount + 1,
        lockedAt: input.now,
        lockedBy: input.workerId,
        updatedAt: input.now
      };
      this.codexCliTurnMarkers.set(marker.markerId, claimed);
      return claimed;
    });
  }

  deferCodexCliTurnMarker(input: {
    markerId: string;
    workerId: string;
    codexThreadId?: string | null;
    rolloutPath?: string | null;
    nextCheckAt: string;
    safeErrorCode?: string | null;
    now: string;
  }): void {
    const marker = this.codexCliTurnMarkers.get(input.markerId);
    if (!marker || marker.status !== "PROCESSING" || marker.lockedBy !== input.workerId) return;
    this.codexCliTurnMarkers.set(input.markerId, {
      ...marker,
      status: "PENDING",
      codexThreadId: input.codexThreadId === undefined ? marker.codexThreadId : input.codexThreadId,
      rolloutPath: input.rolloutPath === undefined ? marker.rolloutPath : input.rolloutPath,
      nextCheckAt: input.nextCheckAt,
      lockedAt: null,
      lockedBy: null,
      safeErrorCode: input.safeErrorCode ?? null,
      updatedAt: input.now
    });
  }

  completeCodexCliTurnMarker(input: CompleteCodexCliTurnMarkerInput): CodexCliTurnMarkerRecord {
    const marker = this.codexCliTurnMarkers.get(input.markerId);
    if (!marker || marker.status !== "PROCESSING" || marker.lockedBy !== input.workerId) {
      throw new SpaceConflictError(`Codex CLI turn marker ${input.markerId} is not claimed by this worker.`);
    }
    const event = this.appendEvent({
      roomId: marker.roomId,
      paneId: marker.paneId,
      turnId: null,
      workflowId: null,
      traceId: input.traceId,
      type: "TURN_COMPLETED",
      message: "Codex terminal turn completed.",
      payload: {
        status: "COMPLETED",
        sourceType: "TERMINAL",
        markerId: marker.markerId,
        clientTurnMarker: marker.clientTurnMarker,
        codexThreadId: input.codexThreadId,
        codexTurnId: input.codexTurnId
      }
    });
    const completed: CodexCliTurnMarkerRecord = {
      ...marker,
      status: "COMPLETED",
      codexThreadId: input.codexThreadId,
      rolloutPath: input.rolloutPath,
      completionEventId: event.id,
      completedAt: input.completedAt,
      lockedAt: null,
      lockedBy: null,
      safeErrorCode: null,
      updatedAt: input.completedAt
    };
    this.codexCliTurnMarkers.set(marker.markerId, completed);
    return completed;
  }

  finishCodexCliTurnMarker(input: {
    markerId: string;
    workerId: string;
    status: "IGNORED" | "FAILED";
    safeErrorCode: string;
    now: string;
  }): void {
    const marker = this.codexCliTurnMarkers.get(input.markerId);
    if (!marker || marker.status !== "PROCESSING" || marker.lockedBy !== input.workerId) return;
    this.codexCliTurnMarkers.set(input.markerId, {
      ...marker,
      status: input.status,
      lockedAt: null,
      lockedBy: null,
      safeErrorCode: input.safeErrorCode,
      updatedAt: input.now
    });
    this.appendEvent({
      roomId: marker.roomId,
      paneId: marker.paneId,
      turnId: null,
      workflowId: null,
      traceId: `cli-turn:${marker.markerId}`,
      type: "TURN_FAILED",
      message: input.safeErrorCode === "CODEX_CLI_TURN_ABORTED"
        ? "Codex terminal turn aborted."
        : "Terminal turn ended.",
      payload: {
        status: "FAILED",
        sourceType: "TERMINAL",
        markerId: marker.markerId,
        clientTurnMarker: marker.clientTurnMarker,
        safeErrorCode: input.safeErrorCode
      }
    });
  }

  getActivePaneBrowserSession(paneId: string): PaneBrowserSession | null {
    return [...this.paneBrowserSessions.values()].find((session) => session.paneId === paneId && session.isActive) ?? null;
  }

  getPaneBrowserRoute(paneId: string): FreelanceEgressRoute | null {
    return this.paneBrowserRoutes.get(paneId) ?? null;
  }

  setPaneBrowserRoute(paneId: string, route: FreelanceEgressRoute): void {
    this.getPane(paneId);
    this.paneBrowserRoutes.set(paneId, route);
  }

  getPaneBrowserSession(sessionId: string): PaneBrowserSession | null {
    return this.paneBrowserSessions.get(sessionId) ?? null;
  }

  getLatestPaneBrowserSession(paneId: string): PaneBrowserSession | null {
    return (
      [...this.paneBrowserSessions.values()]
        .filter((session) => session.paneId === paneId)
        .sort((a, b) => (a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0))[0] ?? null
    );
  }

  listActivePaneBrowserSessions(roomId?: string): PaneBrowserSession[] {
    return [...this.paneBrowserSessions.values()]
      .filter((session) => session.isActive && (!roomId || session.roomId === roomId))
      .sort((left, right) => left.startedAt.localeCompare(right.startedAt));
  }

  createPaneBrowserSession(input: CreatePaneBrowserSessionInput): PaneBrowserSession {
    const parsed = createPaneBrowserSessionInputSchema.parse(input);
    const pane = this.panes.get(parsed.paneId);
    if (!pane || pane.roomId !== parsed.roomId) {
      throw new SpaceNotFoundError(`Pane ${parsed.paneId} was not found.`);
    }
    if (pane.mode !== "BROWSER" && pane.mode !== "YOUTUBE" && pane.mode !== "JOB_APPLY" && pane.mode !== "MARKETING_COPILOT" && pane.mode !== "FREELANCE_COPILOT") {
      throw new SpaceConflictError(`Pane ${pane.id} is ${pane.mode}; browser sessions require BROWSER, YOUTUBE, JOB_APPLY, MARKETING_COPILOT or FREELANCE_COPILOT panes.`);
    }
    if (pane.isClosed) {
      throw new SpaceConflictError(`Pane ${pane.id} is closed.`);
    }
    if (!this.rooms.has(parsed.roomId)) {
      throw new SpaceNotFoundError(`Room ${parsed.roomId} was not found.`);
    }
    const timestamp = nowIso();
    const session = paneBrowserSessionSchema.parse({
      ...parsed,
      sessionId: parsed.sessionId ?? makeSpaceId("browser_session"),
      ownerAgentId: parsed.ownerAgentId ?? null,
      targetUrl: parsed.targetUrl ?? null,
      currentUrl: parsed.currentUrl ?? null,
      title: parsed.title ?? null,
      status: parsed.status ?? "STARTING",
      statusReason: parsed.statusReason ?? null,
      lastFrameAt: null,
      isActive: parsed.isActive ?? true,
      startedAt: timestamp,
      updatedAt: timestamp,
      endedAt: null
    });
    if (session.isActive) {
      for (const [sessionId, existing] of this.paneBrowserSessions.entries()) {
        if (existing.paneId === session.paneId && existing.sessionId !== session.sessionId && existing.isActive) {
          this.paneBrowserSessions.set(sessionId, { ...existing, isActive: false, status: "CLOSED", updatedAt: timestamp, endedAt: timestamp });
        }
      }
    }
    this.paneBrowserSessions.set(session.sessionId, session);
    return session;
  }

  updatePaneBrowserSession(
    sessionId: string,
    input: UpdatePaneBrowserSessionInput
  ): PaneBrowserSession {
    const current = this.paneBrowserSessions.get(sessionId);
    if (!current) {
      throw new SpaceNotFoundError(`Browser session ${sessionId} was not found.`);
    }
    const parsed = updatePaneBrowserSessionInputSchema.parse(input);
    const timestamp = nowIso();
    const terminal = parsed.status === "CLOSED" || parsed.status === "ERROR";
    const updated = paneBrowserSessionSchema.parse({
      ...current,
      ...parsed,
      targetUrl: parsed.targetUrl === undefined ? current.targetUrl : parsed.targetUrl,
      currentUrl: parsed.currentUrl === undefined ? current.currentUrl : parsed.currentUrl,
      title: parsed.title === undefined ? current.title : parsed.title,
      statusReason: parsed.statusReason === undefined ? current.statusReason : parsed.statusReason,
      lastFrameAt: parsed.lastFrameAt === undefined ? current.lastFrameAt : parsed.lastFrameAt,
      isActive: parsed.isActive === undefined ? current.isActive : parsed.isActive,
      updatedAt: timestamp,
      endedAt: parsed.endedAt === undefined ? (terminal ? timestamp : current.endedAt) : parsed.endedAt
    });
    if (updated.isActive) {
      for (const [existingSessionId, existing] of this.paneBrowserSessions.entries()) {
        if (existing.paneId === updated.paneId && existing.sessionId !== updated.sessionId && existing.isActive) {
          this.paneBrowserSessions.set(existingSessionId, {
            ...existing,
            isActive: false,
            status: "CLOSED",
            updatedAt: timestamp,
            endedAt: timestamp
          });
        }
      }
    }
    this.paneBrowserSessions.set(sessionId, updated);
    return updated;
  }

  getActiveBrowserControlLease(sessionId: string): BrowserControlLease | null {
    const timestamp = nowIso();
    const active = [...this.browserControlLeases.values()].find(
      (lease) => lease.sessionId === sessionId && lease.status === "ACTIVE"
    );
    if (!active) return null;
    if (active.expiresAt > timestamp) return active;
    this.updateBrowserControlLease(active.leaseId, { status: "EXPIRED" });
    return null;
  }

  getBrowserControlLease(leaseId: string): BrowserControlLease | null {
    return this.browserControlLeases.get(leaseId) ?? null;
  }

  createBrowserControlLease(input: CreateBrowserControlLeaseInput): BrowserControlLease {
    const parsed = createBrowserControlLeaseInputSchema.parse(input);
    const session = this.paneBrowserSessions.get(parsed.sessionId);
    if (!session || session.paneId !== parsed.paneId || session.roomId !== parsed.roomId) {
      throw new SpaceNotFoundError(`Browser session ${parsed.sessionId} was not found.`);
    }
    const timestamp = nowIso();
    for (const [leaseId, current] of this.browserControlLeases.entries()) {
      if (current.sessionId === parsed.sessionId && current.status === "ACTIVE") {
        this.browserControlLeases.set(leaseId, {
          ...current,
          status: current.expiresAt <= timestamp ? "EXPIRED" : "REVOKED",
          releasedAt: timestamp
        });
      }
    }
    const lease = browserControlLeaseSchema.parse({
      leaseId: parsed.leaseId ?? makeSpaceId("browser_lease"),
      sessionId: parsed.sessionId,
      paneId: parsed.paneId,
      roomId: parsed.roomId,
      holderType: parsed.holderType,
      holderId: parsed.holderId,
      status: "ACTIVE",
      reason: parsed.reason ?? null,
      acquiredAt: timestamp,
      heartbeatAt: timestamp,
      expiresAt: new Date(Date.parse(timestamp) + parsed.ttlSeconds * 1000).toISOString(),
      releasedAt: null
    });
    this.browserControlLeases.set(lease.leaseId, lease);
    this.updatePaneBrowserSession(session.sessionId, {
      controlState: lease.holderType === "OPERATOR" ? "OPERATOR" : "AGENT"
    });
    return lease;
  }

  updateBrowserControlLease(leaseId: string, input: UpdateBrowserControlLeaseInput): BrowserControlLease {
    const current = this.browserControlLeases.get(leaseId);
    if (!current) throw new SpaceNotFoundError(`Browser control lease ${leaseId} was not found.`);
    const parsed = updateBrowserControlLeaseInputSchema.parse(input);
    const timestamp = nowIso();
    const status = parsed.status ?? current.status;
    const isTerminal = status !== "ACTIVE";
    const updated = browserControlLeaseSchema.parse({
      ...current,
      status,
      reason: parsed.reason === undefined ? current.reason : parsed.reason,
      heartbeatAt: parsed.ttlSeconds === undefined ? current.heartbeatAt : timestamp,
      expiresAt:
        parsed.ttlSeconds === undefined
          ? current.expiresAt
          : new Date(Date.parse(timestamp) + parsed.ttlSeconds * 1000).toISOString(),
      releasedAt: isTerminal ? current.releasedAt ?? timestamp : null
    });
    this.browserControlLeases.set(leaseId, updated);
    if (isTerminal) {
      const session = this.paneBrowserSessions.get(updated.sessionId);
      if (session && ![...this.browserControlLeases.values()].some(
        (lease) => lease.sessionId === updated.sessionId && lease.leaseId !== leaseId && lease.status === "ACTIVE"
      )) {
        this.updatePaneBrowserSession(updated.sessionId, { controlState: "UNCONTROLLED" });
      }
    }
    return updated;
  }

  getBrowserCaptureJob(jobId: string): BrowserCaptureJob | null {
    return this.browserCaptureJobs.get(jobId) ?? null;
  }

  listBrowserCaptureJobs(sessionId: string): BrowserCaptureJob[] {
    return [...this.browserCaptureJobs.values()]
      .filter((job) => job.sessionId === sessionId)
      .sort((left, right) => right.queuedAt.localeCompare(left.queuedAt));
  }

  getBrowserCaptureMetrics(): BrowserCaptureMetrics {
    const metrics: BrowserCaptureMetrics = {
      jobs: { QUEUED: 0, RUNNING: 0, COMPLETED: 0, FAILED: 0, CANCELLED: 0 },
      segments: { OPEN: 0, FINALIZED: 0, FAILED: 0, DISCARDED: 0 }
    };
    const activeSessionIds = new Set(
      [...this.paneBrowserSessions.values()].filter((session) => session.isActive).map((session) => session.sessionId)
    );
    const activeJobs = [...this.browserCaptureJobs.values()].filter((job) => activeSessionIds.has(job.sessionId));
    const activeJobIds = new Set(activeJobs.map((job) => job.jobId));
    for (const job of activeJobs) metrics.jobs[job.status] += 1;
    for (const segment of this.browserCaptureSegments.values()) {
      if (activeJobIds.has(segment.jobId)) metrics.segments[segment.status] += 1;
    }
    return metrics;
  }

  createBrowserCaptureJob(input: CreateBrowserCaptureJobInput): BrowserCaptureJob {
    const parsed = createBrowserCaptureJobInputSchema.parse(input);
    const session = this.paneBrowserSessions.get(parsed.sessionId);
    if (!session || session.paneId !== parsed.paneId || session.roomId !== parsed.roomId) {
      throw new SpaceNotFoundError(`Browser session ${parsed.sessionId} was not found.`);
    }
    const timestamp = nowIso();
    const job = browserCaptureJobSchema.parse({
      ...parsed,
      jobId: parsed.jobId ?? makeSpaceId("browser_capture"),
      status: "QUEUED",
      progressPercent: 0,
      statusReason: null,
      artifactIds: [],
      queuedAt: timestamp,
      startedAt: null,
      updatedAt: timestamp,
      completedAt: null
    });
    this.browserCaptureJobs.set(job.jobId, job);
    return job;
  }

  updateBrowserCaptureJob(jobId: string, input: UpdateBrowserCaptureJobInput): BrowserCaptureJob {
    const current = this.browserCaptureJobs.get(jobId);
    if (!current) throw new SpaceNotFoundError(`Browser capture job ${jobId} was not found.`);
    const parsed = updateBrowserCaptureJobInputSchema.parse(input);
    const timestamp = nowIso();
    const status = parsed.status ?? current.status;
    const isTerminal = status === "COMPLETED" || status === "FAILED" || status === "CANCELLED";
    const updated = browserCaptureJobSchema.parse({
      ...current,
      ...parsed,
      status,
      progressPercent: parsed.progressPercent ?? (status === "COMPLETED" ? 100 : current.progressPercent),
      statusReason: parsed.statusReason === undefined ? current.statusReason : parsed.statusReason,
      artifactIds: parsed.artifactIds === undefined ? current.artifactIds : Array.from(new Set(parsed.artifactIds)),
      startedAt: parsed.startedAt === undefined ? (status === "RUNNING" ? current.startedAt ?? timestamp : current.startedAt) : parsed.startedAt,
      updatedAt: timestamp,
      completedAt: parsed.completedAt === undefined ? (isTerminal ? current.completedAt ?? timestamp : current.completedAt) : parsed.completedAt
    });
    this.browserCaptureJobs.set(jobId, updated);
    return updated;
  }

  getBrowserCaptureSegment(segmentId: string): BrowserCaptureSegment | null {
    return this.browserCaptureSegments.get(segmentId) ?? null;
  }

  listBrowserCaptureSegments(jobId: string): BrowserCaptureSegment[] {
    return [...this.browserCaptureSegments.values()]
      .filter((segment) => segment.jobId === jobId)
      .sort((left, right) => left.sequence - right.sequence);
  }

  createBrowserCaptureSegment(input: CreateBrowserCaptureSegmentInput): BrowserCaptureSegment {
    const parsed = createBrowserCaptureSegmentInputSchema.parse(input);
    const job = this.browserCaptureJobs.get(parsed.jobId);
    if (!job || job.sessionId !== parsed.sessionId) {
      throw new SpaceNotFoundError(`Browser capture job ${parsed.jobId} was not found.`);
    }
    if (job.options.kind !== "RECORDING") {
      throw new SpaceConflictError(`Browser capture job ${parsed.jobId} does not support recording segments.`);
    }
    const sequence = parsed.sequence ?? this.listBrowserCaptureSegments(parsed.jobId).reduce(
      (maximum, segment) => Math.max(maximum, segment.sequence),
      -1
    ) + 1;
    if (this.listBrowserCaptureSegments(parsed.jobId).some((segment) => segment.sequence === sequence)) {
      throw new SpaceConflictError(`Browser capture segment sequence ${sequence} already exists for job ${parsed.jobId}.`);
    }
    const timestamp = nowIso();
    const segment = browserCaptureSegmentSchema.parse({
      segmentId: parsed.segmentId ?? makeSpaceId("browser_segment"),
      jobId: parsed.jobId,
      sessionId: parsed.sessionId,
      sequence,
      status: "OPEN",
      artifactId: null,
      storageUri: null,
      sha256: null,
      byteSize: 0,
      durationMs: 0,
      frameCount: 0,
      lastFrameSequence: null,
      statusReason: null,
      startedAt: timestamp,
      updatedAt: timestamp,
      finalizedAt: null
    });
    this.browserCaptureSegments.set(segment.segmentId, segment);
    return segment;
  }

  updateBrowserCaptureSegment(
    segmentId: string,
    input: UpdateBrowserCaptureSegmentInput
  ): BrowserCaptureSegment {
    const current = this.browserCaptureSegments.get(segmentId);
    if (!current) throw new SpaceNotFoundError(`Browser capture segment ${segmentId} was not found.`);
    const parsed = updateBrowserCaptureSegmentInputSchema.parse(input);
    const status = parsed.status ?? current.status;
    if (current.status !== "OPEN" && status !== current.status && !(current.status === "FINALIZED" && status === "DISCARDED")) {
      throw new SpaceConflictError(`Browser capture segment cannot transition from ${current.status} to ${status}.`);
    }
    const timestamp = nowIso();
    const isTerminal = status !== "OPEN";
    const updated = browserCaptureSegmentSchema.parse({
      ...current,
      ...parsed,
      status,
      artifactId: parsed.artifactId === undefined ? current.artifactId : parsed.artifactId,
      storageUri: parsed.storageUri === undefined ? current.storageUri : parsed.storageUri,
      sha256: parsed.sha256 === undefined ? current.sha256 : parsed.sha256,
      lastFrameSequence: parsed.lastFrameSequence === undefined ? current.lastFrameSequence : parsed.lastFrameSequence,
      statusReason: parsed.statusReason === undefined ? current.statusReason : parsed.statusReason,
      updatedAt: timestamp,
      finalizedAt:
        parsed.finalizedAt === undefined ? (isTerminal ? current.finalizedAt ?? timestamp : null) : parsed.finalizedAt
    });
    this.browserCaptureSegments.set(segmentId, updated);
    return updated;
  }

  getActiveBrowserHandoffRequest(sessionId: string): BrowserHandoffRequest | null {
    const timestamp = nowIso();
    const active = [...this.browserHandoffRequests.values()].find(
      (handoff) => handoff.sessionId === sessionId && (handoff.status === "REQUESTED" || handoff.status === "ACCEPTED")
    );
    if (!active) return null;
    if (active.expiresAt > timestamp) return active;
    // An accepted handoff stays the operator's while their control lease is alive, past the request's own TTL.
    const lease = active.controlLeaseId ? this.browserControlLeases.get(active.controlLeaseId) : undefined;
    if (active.status === "ACCEPTED" && lease?.status === "ACTIVE" && lease.expiresAt > timestamp) return active;
    this.updateBrowserHandoffRequest(active.handoffRequestId, { status: "EXPIRED" });
    return null;
  }

  getBrowserHandoffRequest(handoffRequestId: string): BrowserHandoffRequest | null {
    return this.browserHandoffRequests.get(handoffRequestId) ?? null;
  }

  listBrowserHandoffRequests(roomId?: string): BrowserHandoffRequest[] {
    return [...this.browserHandoffRequests.values()]
      .filter((handoff) => !roomId || handoff.roomId === roomId)
      .sort((left, right) => right.requestedAt.localeCompare(left.requestedAt));
  }

  createBrowserHandoffRequest(input: CreateBrowserHandoffRequestInput): BrowserHandoffRequest {
    const parsed = createBrowserHandoffRequestInputSchema.parse(input);
    const session = this.paneBrowserSessions.get(parsed.sessionId);
    if (!session || session.paneId !== parsed.paneId || session.roomId !== parsed.roomId) {
      throw new SpaceNotFoundError(`Browser session ${parsed.sessionId} was not found.`);
    }
    if (this.getActiveBrowserHandoffRequest(parsed.sessionId)) {
      throw new SpaceConflictError(`Browser session ${parsed.sessionId} already has an active handoff request.`);
    }
    const timestamp = nowIso();
    const handoff = browserHandoffRequestSchema.parse({
      handoffRequestId: parsed.handoffRequestId ?? makeSpaceId("browser_handoff"),
      sessionId: parsed.sessionId,
      paneId: parsed.paneId,
      roomId: parsed.roomId,
      requestedByType: parsed.requestedByType,
      requestedById: parsed.requestedById,
      reason: parsed.reason,
      status: "REQUESTED",
      operatorUserId: null,
      operatorEmail: null,
      operatorRole: null,
      controlLeaseId: null,
      requestedAt: timestamp,
      expiresAt: new Date(Date.parse(timestamp) + parsed.ttlSeconds * 1000).toISOString(),
      acceptedAt: null,
      completedAt: null,
      expiredAt: null,
      cancelledAt: null,
      updatedAt: timestamp
    });
    this.browserHandoffRequests.set(handoff.handoffRequestId, handoff);
    this.appendEvent({
      roomId: handoff.roomId,
      paneId: handoff.paneId,
      turnId: null,
      traceId: handoff.handoffRequestId,
      type: "BROWSER_HANDOFF_REQUESTED",
      message: "Browser session requires operator control.",
      payload: {
        handoffRequestId: handoff.handoffRequestId,
        browserSessionId: handoff.sessionId,
        status: handoff.status
      }
    });
    return handoff;
  }

  updateBrowserHandoffRequest(
    handoffRequestId: string,
    input: UpdateBrowserHandoffRequestInput
  ): BrowserHandoffRequest {
    const current = this.browserHandoffRequests.get(handoffRequestId);
    if (!current) throw new SpaceNotFoundError(`Browser handoff request ${handoffRequestId} was not found.`);
    const parsed = updateBrowserHandoffRequestInputSchema.parse(input);
    assertBrowserHandoffTransition(current.status, parsed.status);
    if (parsed.status === "ACCEPTED") {
      const operator = parsed.operatorUserId ? this.users.get(parsed.operatorUserId) : null;
      if (!operator) {
        throw new SpaceNotFoundError(`Authenticated operator ${parsed.operatorUserId ?? "unknown"} was not found.`);
      }
      if (operator.email !== parsed.operatorEmail || operator.role !== parsed.operatorRole) {
        throw new SpaceConflictError("Browser handoff operator identity does not match the authenticated user.");
      }
    }
    if (parsed.controlLeaseId) {
      const lease = this.browserControlLeases.get(parsed.controlLeaseId);
      if (!lease || lease.sessionId !== current.sessionId) {
        throw new SpaceNotFoundError(`Browser control lease ${parsed.controlLeaseId} was not found.`);
      }
    }
    const timestamp = nowIso();
    const updated = browserHandoffRequestSchema.parse({
      ...current,
      status: parsed.status,
      reason: parsed.reason ?? current.reason,
      operatorUserId: parsed.operatorUserId ?? current.operatorUserId,
      operatorEmail: parsed.operatorEmail ?? current.operatorEmail,
      operatorRole: parsed.operatorRole ?? current.operatorRole,
      controlLeaseId: parsed.controlLeaseId === undefined ? current.controlLeaseId : parsed.controlLeaseId,
      acceptedAt: parsed.status === "ACCEPTED" ? current.acceptedAt ?? timestamp : current.acceptedAt,
      completedAt: parsed.status === "COMPLETED" ? current.completedAt ?? timestamp : current.completedAt,
      expiredAt: parsed.status === "EXPIRED" ? current.expiredAt ?? timestamp : current.expiredAt,
      cancelledAt: parsed.status === "CANCELLED" ? current.cancelledAt ?? timestamp : current.cancelledAt,
      updatedAt: timestamp
    });
    this.browserHandoffRequests.set(handoffRequestId, updated);
    return updated;
  }

  recordTurnQueued(input: CreateQueuedTurnInput): QueuedTurnRecord {
    this.getRoom(input.roomId);
    const pane = this.panes.get(input.paneId);
    if (!pane || pane.roomId !== input.roomId) {
      throw new SpaceNotFoundError(`Pane ${input.paneId} was not found.`);
    }

    const timestamp = nowIso();
    const artifactIds = Array.from(new Set(input.artifactIds ?? []));
    const missingArtifactId = artifactIds.find((artifactId) => !this.artifacts.some((artifact) => artifact.id === artifactId));
    if (missingArtifactId) {
      throw new SpaceNotFoundError(`Artifact ${missingArtifactId} was not found.`);
    }
    const workflow: WorkflowRun = {
      workflowId: input.workflowId,
      runId: input.runId,
      type: "AGENT_TURN",
      taskQueue: input.taskQueue,
      status: "PENDING",
      roomId: input.roomId,
      paneId: input.paneId,
      traceId: input.traceId,
      startedAt: timestamp,
      closedAt: null
    };
    const turn: Turn = {
      id: makeSpaceId("turn"),
      roomId: input.roomId,
      paneId: input.paneId,
      workflowId: input.workflowId,
      providerId: input.providerId,
      modelId: input.modelId,
      status: "QUEUED",
      prompt: input.prompt,
      promptHash: hashPrompt(input.prompt),
      artifactIds,
      createdAt: timestamp,
      updatedAt: timestamp
    };

    this.workflows.set(workflow.workflowId, workflow);
    this.turns.set(turn.id, turn);
    if (artifactIds.length) {
      this.artifacts = this.artifacts.map((artifact) =>
        artifactIds.includes(artifact.id) ? { ...artifact, turnId: turn.id, workflowId: workflow.workflowId } : artifact
      );
    }
    this.panes.set(pane.id, { ...pane, status: "QUEUED", updatedAt: timestamp });
    this.touchRoom(input.roomId, timestamp);
    const event = this.appendEvent({
      roomId: input.roomId,
      paneId: input.paneId,
      turnId: turn.id,
      workflowId: workflow.workflowId,
      traceId: input.traceId,
      type: "TURN_STARTED",
      message: "Turn queued for Temporal workflow.",
      payload: {
        status: turn.status,
        runtime: input.runtime ?? "DUMMY_TEMPORAL",
        workflowId: workflow.workflowId,
        runId: workflow.runId,
        providerId: turn.providerId,
        modelId: turn.modelId,
        artifactIds,
        artifactCount: artifactIds.length
      }
    });

    return { turn, workflow, event };
  }

  recordWorkflowRunId(workflowId: string, runId: string | null): WorkflowRun {
    const workflow = this.workflows.get(workflowId);
    if (!workflow) {
      throw new SpaceNotFoundError(`Workflow ${workflowId} was not found.`);
    }
    const updated: WorkflowRun = {
      ...workflow,
      runId
    };
    this.workflows.set(workflowId, updated);
    return updated;
  }

  listTurns(roomId?: string): Turn[] {
    return [...this.turns.values()]
      .filter((turn) => !roomId || turn.roomId === roomId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  }

  listTurnsPage(input: ListStorePageInput): StorePageResult<Turn> {
    const order = input.sortOrder === "desc" ? -1 : 1;
    const turns = [...this.turns.values()]
      .filter((turn) => !input.roomId || turn.roomId === input.roomId)
      .sort((left, right) =>
        order * (left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))
      );
    const start = (input.page - 1) * input.pageSize;
    return { items: turns.slice(start, start + input.pageSize), total: turns.length };
  }

  recordTurnCompleted(input: CompleteTurnInput): CompletedTurnRecord {
    const workflow = this.workflows.get(input.workflowId);
    if (!workflow) {
      throw new SpaceNotFoundError(`Workflow ${input.workflowId} was not found.`);
    }
    const currentTurn = [...this.turns.values()].find((turn) => turn.workflowId === input.workflowId);
    if (!currentTurn) {
      throw new SpaceNotFoundError(`Turn for workflow ${input.workflowId} was not found.`);
    }

    const timestamp = nowIso();
    const completedWorkflow: WorkflowRun = {
      ...workflow,
      status: "COMPLETED",
      closedAt: timestamp
    };
    const completedTurn: Turn = {
      ...currentTurn,
      status: "COMPLETED",
      updatedAt: timestamp
    };

    this.workflows.set(completedWorkflow.workflowId, completedWorkflow);
    this.turns.set(completedTurn.id, completedTurn);
    if (completedTurn.paneId) {
      const pane = this.panes.get(completedTurn.paneId);
      if (pane) {
        this.panes.set(pane.id, { ...pane, status: "COMPLETE", updatedAt: timestamp });
      }
    }
    this.touchRoom(completedTurn.roomId, timestamp);
    const event = this.appendEvent({
      roomId: completedTurn.roomId,
      paneId: completedTurn.paneId,
      turnId: completedTurn.id,
      workflowId: completedWorkflow.workflowId,
      traceId: input.traceId,
      type: "TURN_COMPLETED",
      message: input.message,
      payload: {
        status: completedTurn.status,
        workflowId: completedWorkflow.workflowId,
        runId: completedWorkflow.runId,
        metadata: input.metadata ?? {}
      }
    });

    return { turn: completedTurn, workflow: completedWorkflow, event };
  }

  recordTurnFailed(input: FailTurnInput): FailedTurnRecord {
    const workflow = this.workflows.get(input.workflowId);
    if (!workflow) {
      throw new SpaceNotFoundError(`Workflow ${input.workflowId} was not found.`);
    }
    const currentTurn = [...this.turns.values()].find((turn) => turn.workflowId === input.workflowId);
    if (!currentTurn) {
      throw new SpaceNotFoundError(`Turn for workflow ${input.workflowId} was not found.`);
    }

    const timestamp = nowIso();
    const failedWorkflow: WorkflowRun = {
      ...workflow,
      status: "FAILED",
      closedAt: timestamp
    };
    const failedTurn: Turn = {
      ...currentTurn,
      status: "FAILED",
      updatedAt: timestamp
    };

    this.workflows.set(failedWorkflow.workflowId, failedWorkflow);
    this.turns.set(failedTurn.id, failedTurn);
    if (failedTurn.paneId) {
      const pane = this.panes.get(failedTurn.paneId);
      if (pane) {
        this.panes.set(pane.id, { ...pane, status: "ERROR", updatedAt: timestamp });
      }
    }
    this.touchRoom(failedTurn.roomId, timestamp);
    const event = this.appendEvent({
      roomId: failedTurn.roomId,
      paneId: failedTurn.paneId,
      turnId: failedTurn.id,
      workflowId: failedWorkflow.workflowId,
      traceId: input.traceId,
      type: "TURN_FAILED",
      message: input.message,
      payload: {
        status: failedTurn.status,
        workflowId: failedWorkflow.workflowId,
        runId: failedWorkflow.runId,
        reasonCode: input.reasonCode ?? null,
        metadata: input.metadata ?? {}
      }
    });

    return { turn: failedTurn, workflow: failedWorkflow, event };
  }

  listEvents(roomId?: string): Event[] {
    return this.events.filter((event) => !roomId || event.roomId === roomId);
  }

  getLatestEvent(roomId: string): Event | null {
    let latest: Event | null = null;
    for (const event of this.events) {
      if (event.roomId !== roomId) continue;
      if (!latest || (event.createdAt.localeCompare(latest.createdAt) || event.id.localeCompare(latest.id)) > 0) {
        latest = event;
      }
    }
    return latest;
  }

  listEventsPage(input: ListStorePageInput): StorePageResult<Event> {
    const order = input.sortOrder === "desc" ? -1 : 1;
    const events = this.events
      .filter((event) => !input.roomId || event.roomId === input.roomId)
      .sort((left, right) =>
        order * (left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))
      );
    const start = (input.page - 1) * input.pageSize;
    return { items: events.slice(start, start + input.pageSize), total: events.length };
  }

  recordRoomEvent(input: Omit<Event, "id" | "createdAt" | "workflowId"> & { workflowId?: string | null }): Event {
    return this.appendEvent({ ...input, workflowId: input.workflowId ?? null });
  }

  listEventChanges(input: ListEventChangesInput): EventChange[] {
    const limit = Math.max(1, Math.min(input.limit, 500));
    const afterSequence = input.afterSequence === null ? null : BigInt(input.afterSequence);
    const direction = input.sortOrder === "desc" ? -1 : 1;
    return this.events
      .map((event): EventChange => ({ sequence: this.eventRelaySequences.get(event.id)!, event }))
      .filter((change) => afterSequence === null || BigInt(change.sequence) > afterSequence)
      .sort((left, right) => direction * (BigInt(left.sequence) < BigInt(right.sequence) ? -1 : 1))
      .slice(0, limit);
  }

  recordAuditEvent(input: CreateAuditEventInput): AuditEvent {
    const auditEvent: AuditEvent = {
      id: makeSpaceId("audit"),
      createdAt: nowIso(),
      ...input,
      targetId: input.targetId ?? null,
      metadata: input.metadata ?? {}
    };
    this.auditEvents.push(auditEvent);
    return auditEvent;
  }

  listAuditEvents(): AuditEvent[] {
    return [...this.auditEvents].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  findLatestAuditEvent(input: { action: string; targetType: string; targetId: string }): AuditEvent | null {
    return this.auditEvents.findLast((event) =>
      event.action === input.action && event.targetType === input.targetType && event.targetId === input.targetId
    ) ?? null;
  }

  listAuditEventsPage(input: { offset: number; limit: number }): { items: AuditEvent[]; total: number } {
    const all = this.listAuditEvents();
    return { items: all.slice(input.offset, input.offset + input.limit), total: all.length };
  }

  listAuditEventsSince(input: { actions: string[]; since: string; limit?: number; targetId?: string }): AuditEvent[] {
    if (!input.actions.length && !input.targetId) return [];
    return this.listAuditEvents().filter((event) => (!input.actions.length || input.actions.includes(event.action)) && event.createdAt > input.since
      && (!input.targetId || event.targetId === input.targetId)).slice(0, input.limit);
  }

  listTraceRecords(traceId: string, options: ListTraceRecordsOptions = {}): TraceRecords {
    const { limit, sinceDays } = traceRecordLimits(options);
    const since = new Date(Date.now() - sinceDays * 86_400_000).toISOString();
    const newestFirst = <T extends { createdAt: string; id: string }>(left: T, right: T) =>
      right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id);
    const records = {
      events: this.events.filter((event) => event.traceId === traceId && event.createdAt >= since).sort(newestFirst).slice(0, limit),
      auditEvents: this.auditEvents.filter((event) => event.traceId === traceId).sort(newestFirst).slice(0, limit),
      workflows: [...this.workflows.values()]
        .filter((workflow) => workflow.traceId === traceId)
        .sort((left, right) => right.startedAt.localeCompare(left.startedAt))
        .slice(0, limit)
    };
    const workflowIds = new Set(traceWorkflowIds(records));
    const project = ({ runId, workflowId, status, errorCode, createdAt, completedAt }: SpaceAgentRunRecord, continuationOf: string | null) =>
      ({ runId, workflowId, status, errorCode, createdAt, completedAt: completedAt ?? null, continuationOf });
    const agentRuns = [...this.spaceAgentRuns.values()]
      .filter((run) => workflowIds.has(run.workflowId))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, limit)
      .map((run) => project(run, null));
    // Background continuations keep their own trace (workflow ids embed it); follow them from the run they continue.
    const continued = new Map<string, string>();
    for (const enqueue of this.roomAgentEnqueues.values()) {
      const source = enqueue.queueItem.turn.roomAgentContinuation?.sourceRunId;
      if (source) continued.set(enqueue.run.runId, source);
    }
    let frontier = new Set(agentRuns.map((run) => run.runId));
    for (let generation = 0; generation < traceContinuationGenerations && frontier.size && agentRuns.length < limit; generation += 1) {
      const next = new Set<string>();
      for (const [runId, source] of continued) {
        const run = this.spaceAgentRuns.get(runId);
        if (!frontier.has(source) || !run || agentRuns.some((item) => item.runId === runId) || agentRuns.length >= limit) continue;
        agentRuns.push(project(run, source));
        next.add(runId);
      }
      frontier = next;
    }
    const traced = (key: string) => this.roomAgentTraces.get(key)?.traceId === traceId;
    const roomAgentMissions = [...this.roomAgentMissions.values()].filter((mission) => traced(mission.id))
      .sort((left, right) => right.queuedAt.localeCompare(left.queuedAt)).slice(0, limit)
      .map((mission) => ({ missionId: mission.id, roomId: mission.roomId, status: mission.status,
        errorCode: this.roomAgentTraces.get(mission.id)?.errorCode ?? null, queuedAt: mission.queuedAt, completedAt: mission.completedAt ?? null }));
    const roomAgentTaskRuns = [...this.roomAgentTaskRuns.entries()].filter(([key]) => traced(key))
      .sort(([, left], [, right]) => right.queuedAt.localeCompare(left.queuedAt)).slice(0, limit)
      .map(([key, run]) => ({ runId: run.runId, missionId: run.missionId, roomId: run.roomId, status: run.status,
        errorCode: this.roomAgentTraces.get(key)?.errorCode ?? null, queuedAt: run.queuedAt, completedAt: run.completedAt ?? null }));
    const cliSessions = [...this.paneCliSessions.values()].filter((session) => this.cliSessionTraces.get(session.sessionId) === traceId)
      .sort((left, right) => right.startedAt.localeCompare(left.startedAt)).slice(0, limit)
      .map((session) => ({ sessionId: session.sessionId, paneId: session.paneId, roomId: session.roomId, runtimeId: session.runtimeId,
        cliTaskId: session.cliTaskId ?? null, cliTaskRevisionId: session.cliTaskRevisionId ?? null, launchMode: session.launchMode,
        status: session.status, startedAt: session.startedAt, endedAt: session.endedAt ?? null }));
    return { ...records, agentRuns, roomAgentMissions, roomAgentTaskRuns, cliSessions };
  }

  listProviders(): Provider[] {
    return [...this.providers];
  }

  getProviderSettings(): ProviderSettings {
    return this.providerSettings;
  }

  updateProviderSettings(input: UpdateProviderSettingsInput): ProviderSettings {
    const parsed = updateProviderSettingsInputSchema.parse(input);
    const defaultProviderId = parsed.defaultProviderId ?? this.providerSettings.defaultProviderId;
    if (!this.providers.some((provider) => provider.id === defaultProviderId)) {
      throw new SpaceNotFoundError(`Provider ${defaultProviderId} was not found.`);
    }
    const titleGenerationModelId =
      parsed.titleGenerationModelId === undefined ? this.providerSettings.titleGenerationModelId : parsed.titleGenerationModelId;
    if (titleGenerationModelId && !this.models.some((model) => model.id === titleGenerationModelId)) {
      throw new SpaceNotFoundError(`Model ${titleGenerationModelId} was not found.`);
    }
    this.providerSettings = providerSettingsSchema.parse({
      defaultProviderId,
      titleGenerationModelId,
      titleGenerationReasoningEffort:
        parsed.titleGenerationReasoningEffort ?? this.providerSettings.titleGenerationReasoningEffort ?? defaultTitleGenerationReasoningEffort,
      updatedAt: nowIso()
    });
    return this.providerSettings;
  }

  getCodexCliModeDefaults(): CodexCliModeDefaults {
    if (!this.codexCliModeDefaults) {
      throw new SpaceNotFoundError("Codex CLI mode defaults were not initialized from a provider catalog.");
    }
    return this.codexCliModeDefaults;
  }

  initializeCodexCliModeDefaults(input: CodexCliModeDefaultPairs): CodexCliModeDefaults {
    const parsed = codexCliModeDefaultPairsSchema.parse(input);
    if (this.codexCliModeDefaultsRuntimeInitialized && this.codexCliModeDefaults) return this.codexCliModeDefaults;
    this.codexCliModeDefaultsRuntimeInitialized = true;
    this.codexCliModeDefaults = codexCliModeDefaultsSchema.parse({ ...parsed, updatedAt: nowIso() });
    return this.codexCliModeDefaults;
  }

  updateCodexCliModeDefaults(input: UpdateCodexCliModeDefaultsInput): CodexCliModeDefaults {
    const parsed = updateCodexCliModeDefaultsInputSchema.parse(input);
    if (!this.codexCliModeDefaults) {
      throw new SpaceNotFoundError("Codex CLI mode defaults were not initialized from a provider catalog.");
    }
    const pair = { modelId: parsed.modelId, reasoningEffort: parsed.reasoningEffort };
    this.codexCliModeDefaultsRuntimeInitialized = true;
    this.codexCliModeDefaults = codexCliModeDefaultsSchema.parse({
      ...this.codexCliModeDefaults,
      [parsed.mode]: pair,
      updatedAt: nowIso()
    });
    return this.codexCliModeDefaults;
  }

  createProvider(input: CreateProviderInput): Provider {
    const parsed = createProviderInputSchema.parse(input);
    if (this.providers.some((provider) => provider.id === parsed.id)) {
      throw new SpaceConflictError(`Provider ${parsed.id} already exists.`);
    }
    const provider = providerSchema.parse({
      id: parsed.id,
      displayName: parsed.displayName,
      type: parsed.type,
      status: "DISABLED",
      statusReason: "Custom provider metadata is saved. Run validation before using it for chat sends.",
      healthCheckedAt: null,
      maskedKeyPrefix: null,
      baseUrl: parsed.baseUrl ?? null,
      routeProfile: parsed.routeProfile ?? "custom",
      backingProviderId: parsed.backingProviderId ?? null,
      credentialRef: parsed.credentialRef ?? null,
      isBuiltIn: false
    });
    this.providers = [...this.providers, provider];
    return provider;
  }

  updateProvider(providerId: string, input: UpdateProviderInput): Provider {
    const parsed = updateProviderInputSchema.parse(input);
    const provider = this.providers.find((candidate) => candidate.id === providerId);
    if (!provider) {
      throw new SpaceNotFoundError(`Provider ${providerId} was not found.`);
    }
    if (provider.isBuiltIn) {
      throw new SpaceConflictError(`Provider ${providerId} is built-in and cannot be edited.`);
    }
    const updated = providerSchema.parse({
      ...provider,
      ...parsed,
      status: "DISABLED",
      statusReason: "Custom provider metadata changed. Run validation before using it for chat sends.",
      healthCheckedAt: null,
      maskedKeyPrefix: null,
      routeProfile: parsed.routeProfile === undefined ? provider.routeProfile : parsed.routeProfile,
      backingProviderId: parsed.backingProviderId === undefined ? provider.backingProviderId : parsed.backingProviderId,
      credentialRef: parsed.credentialRef === undefined ? provider.credentialRef : parsed.credentialRef,
      isBuiltIn: false
    });
    this.providers = this.providers.map((candidate) => (candidate.id === providerId ? updated : candidate));
    if (this.providerSettings.defaultProviderId === providerId && updated.status !== "VERIFIED") {
      this.providerSettings = providerSettingsSchema.parse({ ...this.providerSettings, updatedAt: nowIso() });
    }
    return updated;
  }

  recordProviderValidation(input: ProviderValidationResult): ProviderValidationResult {
    const checks = this.providerValidations.get(input.providerId) ?? [];
    this.providerValidations.set(input.providerId, [input, ...checks]);
    this.providers = this.providers.map((provider) =>
      provider.id === input.providerId
        ? {
            ...provider,
            status: input.status,
            statusReason: input.statusReason,
            healthCheckedAt: input.checkedAt,
            maskedKeyPrefix: input.maskedKeyPrefix
          }
        : provider
    );
    return input;
  }

  getLatestProviderValidation(providerId: string): ProviderValidationResult | null {
    return this.providerValidations.get(providerId)?.[0] ?? null;
  }

  replaceProviderModels(providerId: string, models: Model[]): Model[] {
    const nextModels: Model[] = [];
    const seenIds = new Set<string>();
    for (const model of models) {
      const parsed = modelSchema.parse({ ...model, providerId });
      if (seenIds.has(parsed.id)) continue;
      seenIds.add(parsed.id);
      nextModels.push(parsed);
    }
    this.models = [...this.models.filter((model) => model.providerId !== providerId), ...nextModels];
    return [...nextModels];
  }

  recordCodexAppServerHandshake(input: RecordCodexAppServerHandshakeInput): CodexAppServerHandshakeCheck {
    const check: CodexAppServerHandshakeCheck = {
      ...input,
      checkId: makeSpaceId("codex_handshake"),
      checkedAt: input.checkedAt ?? input.finishedAt
    };
    this.codexAppServerHandshakeChecks.unshift(check);
    return check;
  }

  getLatestCodexAppServerHandshake(): CodexAppServerHandshakeCheck | null {
    return this.codexAppServerHandshakeChecks[0] ?? null;
  }

  recordCodexAppServerTurnSmoke(input: RecordCodexAppServerTurnSmokeInput): CodexAppServerTurnSmokeCheck {
    const check: CodexAppServerTurnSmokeCheck = {
      ...input,
      checkId: makeSpaceId("codex_turn_smoke"),
      checkedAt: input.checkedAt ?? input.finishedAt
    };
    this.codexAppServerTurnSmokeChecks.unshift(check);
    return check;
  }

  getLatestCodexAppServerTurnSmoke(): CodexAppServerTurnSmokeCheck | null {
    return this.codexAppServerTurnSmokeChecks[0] ?? null;
  }

  recordMcpDiscoverySmoke(input: RecordMcpDiscoverySmokeInput): McpDiscoverySmokeCheck {
    const check: McpDiscoverySmokeCheck = {
      ...input,
      checkId: makeSpaceId("mcp_discovery_smoke"),
      checkedAt: input.checkedAt ?? input.finishedAt
    };
    this.mcpDiscoverySmokeChecks.unshift(check);
    return check;
  }

  getLatestMcpDiscoverySmoke(): McpDiscoverySmokeCheck | null {
    return this.mcpDiscoverySmokeChecks[0] ?? null;
  }

  recordMemoryEmbeddingSmoke(input: RecordMemoryEmbeddingSmokeInput): MemoryEmbeddingSmokeCheck {
    const check: MemoryEmbeddingSmokeCheck = {
      ...input,
      checkId: makeSpaceId("memory_embed_smoke"),
      checkedAt: input.checkedAt ?? input.finishedAt
    };
    this.memoryEmbeddingSmokeChecks.unshift(check);
    return check;
  }

  getLatestMemoryEmbeddingSmoke(): MemoryEmbeddingSmokeCheck | null {
    return this.memoryEmbeddingSmokeChecks[0] ?? null;
  }

  getMemoryVectorReadiness(expectedDimensions: number): MemoryVectorReadiness {
    return {
      id: "memory-vector-readiness",
      status: "DISABLED",
      code: "VECTOR_STORE_NOT_POSTGRES",
      message: "Memory vector readiness requires SPACE_RUNTIME_STORE=postgres.",
      runtimeStore: "memory",
      extensionInstalled: false,
      extensionVersion: null,
      embeddingColumnReady: false,
      embeddingDimensions: null,
      expectedDimensions,
      vectorIndexReady: false,
      checkedAt: nowIso()
    };
  }

  listModels(): Model[] {
    return [...this.models];
  }

  listCapabilities(): Capability[] {
    return [...this.capabilities];
  }

  getMcpGatewayStatus(): McpGatewayStatus {
    return this.mcpGatewayStatus;
  }

  listMcpServers(): McpServer[] {
    return [...this.mcpServers];
  }

  listMcpTools(): McpTool[] {
    return [...this.mcpTools];
  }

  recordMcpDiscoveryCatalog(input: RecordMcpDiscoveryCatalogInput): McpDiscoveryCatalogRecord {
    const record = normalizeMcpDiscoveryCatalog(input);
    this.mcpGatewayStatus = record.gatewayStatus;
    this.mcpServers = record.servers;
    this.mcpTools = record.tools;
    this.capabilities = replaceMcpCapabilities(this.capabilities, this.mcpGatewayStatus, this.mcpTools);
    return record;
  }

  listSkills(): Skill[] {
    return [...this.skills];
  }

  createSkillProposal(input: CreateSkillProposalInput, traceId = makeSpaceId("trace")): SkillProposalRecord {
    const timestamp = nowIso();
    const normalized = normalizeSkillProposalInput(input);
    const skill: Skill = {
      id: makeSpaceId("skill"),
      ...normalized,
      status: "DISABLED",
      statusReason: "Operator proposal recorded; execution remains disabled until review and allowlists pass.",
      contentHash: hashSkillProposal(normalized),
      source: "OPERATOR_PROPOSAL",
      createdAt: timestamp,
      updatedAt: timestamp
    };
    this.skills.unshift(skill);
    const event = this.appendEvent({
      roomId: null,
      paneId: null,
      turnId: null,
      traceId,
      type: "SKILL_PROPOSED",
      message: `Skill ${skill.displayName} proposed.`,
      payload: {
        skillId: skill.id,
        status: skill.status,
        contentHash: skill.contentHash,
        allowedToolCount: skill.allowedTools.length
      }
    });
    return { skill, event };
  }

  listImportCandidates(query: ListImportCandidatesQuery = { page: 1, pageSize: 25, sortOrder: "desc" }): ImportCandidate[] {
    return this.importCandidates
      .filter((candidate) => !query.status || candidate.status === query.status)
      .filter((candidate) => !query.targetKind || candidate.targetKind === query.targetKind)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  createImportCandidate(input: CreateImportCandidateInput, traceId = makeSpaceId("trace")): ImportCandidateRecord {
    const timestamp = nowIso();
    const normalized = normalizeImportCandidateInput(input);
    if (normalized.targetKind === "MEMORY" && normalized.memoryScope === "ROOM") {
      this.getRoom(normalized.roomId ?? "");
    }
    const candidate: ImportCandidate = {
      id: makeSpaceId("import"),
      sourceKind: normalized.sourceKind,
      targetKind: normalized.targetKind,
      status: "PENDING",
      statusReason: "Awaiting explicit operator import or reject decision. Source content is copied; Space does not follow live Codex paths.",
      sourceRef: normalized.sourceRef,
      roomId: normalized.targetKind === "MEMORY" && normalized.memoryScope === "ROOM" ? normalized.roomId ?? null : null,
      memoryScope: normalized.memoryScope,
      title: normalized.title,
      body: normalized.body,
      provenance: normalized.provenance,
      skillVersion: normalized.targetKind === "SKILL" ? normalized.skillVersion : null,
      skillTriggerDescription: normalized.targetKind === "SKILL" ? normalized.skillTriggerDescription ?? null : null,
      allowedTools: normalized.targetKind === "SKILL" ? normalized.allowedTools : [],
      importedMemoryId: null,
      importedSkillId: null,
      createdAt: timestamp,
      decidedAt: null
    };
    this.importCandidates.unshift(candidate);
    const event = this.appendEvent({
      roomId: candidate.roomId,
      paneId: null,
      turnId: null,
      traceId,
      type: "IMPORT_CANDIDATE_CREATED",
      message: `Import candidate ${candidate.title} staged.`,
      payload: {
        importCandidateId: candidate.id,
        sourceKind: candidate.sourceKind,
        targetKind: candidate.targetKind,
        status: candidate.status
      }
    });
    return { candidate, event };
  }

  decideImportCandidate(
    candidateId: string,
    input: ImportCandidateDecisionInput,
    traceId = makeSpaceId("trace")
  ): ImportCandidateDecisionRecord {
    const candidate = this.importCandidates.find((item) => item.id === candidateId);
    if (!candidate) {
      throw new SpaceNotFoundError(`Import candidate ${candidateId} was not found.`);
    }
    if (candidate.status !== "PENDING") {
      throw new SpaceConflictError(`Import candidate ${candidateId} is already ${candidate.status}.`);
    }
    const timestamp = nowIso();
    let memoryEntry: MemoryEntry | null = null;
    let skill: Skill | null = null;
    const events: Event[] = [];

    if (input.decision === "IMPORT") {
      if (candidate.targetKind === "MEMORY") {
        const record = this.createMemoryEntry(
          {
            scope: candidate.memoryScope,
            roomId: candidate.memoryScope === "ROOM" ? candidate.roomId : null,
            title: candidate.title,
            body: candidate.body,
            provenance: `${candidate.provenance}; imported from ${candidate.sourceKind}:${candidate.sourceRef}`
          },
          traceId
        );
        memoryEntry = record.entry;
        events.push(record.event);
      } else {
        const record = this.createSkillProposal(
          {
            displayName: candidate.title,
            version: candidate.skillVersion ?? "0.1.0",
            triggerDescription: candidate.skillTriggerDescription ?? "Imported through explicit Space gate.",
            body: candidate.body,
            allowedTools: candidate.allowedTools
          },
          traceId
        );
        skill = record.skill;
        events.push(record.event);
      }
    }

    const updated: ImportCandidate = {
      ...candidate,
      status: input.decision === "IMPORT" ? "IMPORTED" : "REJECTED",
      statusReason:
        input.decision === "IMPORT"
          ? "Imported through explicit Space gate; source content is now a native Space copy."
          : input.reason,
      importedMemoryId: memoryEntry?.id ?? null,
      importedSkillId: skill?.id ?? null,
      decidedAt: timestamp
    };
    this.importCandidates = this.importCandidates.map((item) => (item.id === candidateId ? updated : item));
    const event = this.appendEvent({
      roomId: updated.roomId,
      paneId: null,
      turnId: null,
      traceId,
      type: "IMPORT_CANDIDATE_DECIDED",
      message: `Import candidate ${updated.title} ${updated.status.toLowerCase()}.`,
      payload: {
        importCandidateId: updated.id,
        status: updated.status,
        importedMemoryId: updated.importedMemoryId,
        importedSkillId: updated.importedSkillId
      }
    });
    events.push(event);
    return { candidate: updated, events, memoryEntry, skill };
  }

  createMemoryEntry(input: CreateMemoryEntryInput, traceId = makeSpaceId("trace"), options: CreateMemoryEntryOptions = {}): MemoryEntryRecord {
    if (input.scope === "ROOM" && input.roomId) {
      this.getRoom(input.roomId);
    }
    const timestamp = nowIso();
    const entry: MemoryEntry = {
      id: makeSpaceId("memory"),
      scope: input.scope,
      roomId: input.scope === "ROOM" ? input.roomId ?? null : null,
      title: redactMemoryText(input.title),
      body: redactMemoryText(input.body),
      provenance: redactMemoryText(input.provenance),
      createdAt: timestamp
    };
    this.memoryEntries.unshift(entry);
    if (options.embedding && options.embeddingModel) this.memoryEmbeddingModels.set(entry.id, options.embeddingModel);
    if (entry.roomId) {
      this.touchRoom(entry.roomId, timestamp);
    }
    const event = this.appendEvent({
      roomId: entry.roomId,
      paneId: null,
      turnId: null,
      traceId,
      type: "MEMORY_SAVED",
      message: `Memory ${entry.title} saved.`,
      payload: { memoryId: entry.id, scope: entry.scope, provenance: entry.provenance }
    });
    return { entry, event };
  }

  listMemoryEntries(
    query: ListMemoryQuery = { page: 1, pageSize: 25, sortOrder: "desc" },
    options: ListMemoryEntriesOptions = {}
  ): MemoryEntry[] {
    assertMemorySearchModeEnabled(query, options);
    const needle = query.q?.toLowerCase();
    const entries = this.memoryEntries
      .filter((entry) => !query.scope || entry.scope === query.scope)
      .filter((entry) => !query.roomId || entry.roomId === query.roomId)
      .filter((entry) => {
        if (!needle) return true;
        return `${entry.title}\n${entry.body}\n${entry.provenance}`.toLowerCase().includes(needle);
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const limit = options.limit === undefined ? null : Math.max(1, Math.min(500, Math.trunc(options.limit)));
    return limit === null ? entries : entries.slice(0, limit);
  }

  listMemoryRecordsToEmbed(model: string, limit: number): MemoryRecordToEmbed[] {
    return this.memoryEntries
      .filter((entry) => this.memoryEmbeddingModels.get(entry.id) !== model)
      .sort((a, b) => Number(this.memoryEmbeddingModels.has(a.id)) - Number(this.memoryEmbeddingModels.has(b.id)) || b.createdAt.localeCompare(a.createdAt))
      .slice(0, Math.max(1, Math.min(500, Math.trunc(limit))))
      .map(({ id, title, body }) => ({ id, title, body }));
  }

  setMemoryRecordEmbedding(id: string, embedding: number[], model: string): void {
    if (!isFiniteVector(embedding)) throw new SpaceConflictError("A memory embedding must be a finite vector.");
    if (!this.memoryEntries.some((entry) => entry.id === id)) throw new SpaceNotFoundError(`Memory record ${id} was not found.`);
    this.memoryEmbeddingModels.set(id, model);
  }

  countMemoryRecordEmbeddings(): MemoryEmbeddingCounts {
    const byModel = new Map<string, number>();
    for (const entry of this.memoryEntries) {
      const model = this.memoryEmbeddingModels.get(entry.id);
      if (model) byModel.set(model, (byModel.get(model) ?? 0) + 1);
    }
    return { total: this.memoryEntries.length, withoutEmbedding: this.memoryEntries.filter((entry) => !this.memoryEmbeddingModels.has(entry.id)).length,
      byModel: [...byModel].map(([model, count]) => ({ model, count })).sort((a, b) => a.model.localeCompare(b.model)) };
  }

  linkMemoryCacheRecord(input: LinkMemoryCacheInput): MemoryCacheLink {
    const parsed = linkMemoryCacheInputSchema.parse(input);
    if (!this.memoryEntries.some((entry) => entry.id === parsed.memoryRecordId)) {
      throw new SpaceNotFoundError(`Memory cache record ${parsed.memoryRecordId} was not found.`);
    }
    const existing = this.memoryCacheLinks.get(parsed.memoryRecordId);
    if (existing) {
      if (existing.canonicalMemoryId === parsed.canonicalMemoryId) return existing;
      throw new SpaceConflictError(`Memory cache record ${parsed.memoryRecordId} is already linked.`);
    }
    const link = memoryCacheLinkSchema.parse({ ...parsed, linkedAt: nowIso() });
    this.memoryCacheLinks.set(link.memoryRecordId, link);
    return link;
  }

  getMemoryCacheLink(memoryRecordId: string): MemoryCacheLink | null {
    return this.memoryCacheLinks.get(memoryRecordId) ?? null;
  }

  listMemoryCacheLinks(query: ListMemoryCacheLinksQuery = { limit: 500 }): MemoryCacheLink[] {
    const parsed = listMemoryCacheLinksQuerySchema.parse(query);
    const selectedIds = parsed.memoryRecordIds ? new Set(parsed.memoryRecordIds) : null;
    return [...this.memoryCacheLinks.values()]
      .filter((link) => !selectedIds || selectedIds.has(link.memoryRecordId))
      .sort((left, right) => right.linkedAt.localeCompare(left.linkedAt) || left.memoryRecordId.localeCompare(right.memoryRecordId))
      .slice(0, parsed.limit);
  }

  upsertMemoryIssueState(input: UpsertMemoryIssueStateInput): MemoryIssueState {
    const parsed = upsertMemoryIssueStateInputSchema.parse(input);
    if (!this.users.has(parsed.actorUserId)) {
      throw new SpaceNotFoundError(`User ${parsed.actorUserId} was not found.`);
    }
    const existing = this.memoryIssueStates.get(parsed.issueId);
    if (existing && parsed.expectedVersion !== existing.version) {
      throw new SpaceConflictError(`Memory issue ${parsed.issueId} changed before this update.`);
    }
    if (!existing && parsed.expectedVersion !== undefined) {
      throw new SpaceConflictError(`Memory issue ${parsed.issueId} has no version ${parsed.expectedVersion}.`);
    }
    const timestamp = nowIso();
    const state = memoryIssueStateSchema.parse({
      issueId: parsed.issueId,
      issueType: parsed.issueType,
      recordId: parsed.recordId,
      sourceHash: parsed.sourceHash,
      status: parsed.status,
      reason: parsed.reason ? redactMemoryText(parsed.reason) : null,
      actorUserId: parsed.actorUserId,
      version: existing ? existing.version + 1 : 1,
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp
    });
    this.memoryIssueStates.set(state.issueId, state);
    return state;
  }

  getMemoryIssueState(issueId: string): MemoryIssueState | null {
    return this.memoryIssueStates.get(issueId) ?? null;
  }

  listMemoryIssueStates(
    query: ListMemoryIssueStatesQuery = { page: 1, pageSize: 25, sortOrder: "desc" }
  ): MemoryIssueState[] {
    const offset = (query.page - 1) * query.pageSize;
    const selectedIssueIds = query.issueIds ? new Set(query.issueIds) : null;
    return [...this.memoryIssueStates.values()]
      .filter((state) => !selectedIssueIds || selectedIssueIds.has(state.issueId))
      .filter((state) => !query.status || state.status === query.status)
      .filter((state) => !query.recordId || state.recordId === query.recordId)
      .sort((left, right) => {
        const updatedOrder = left.updatedAt.localeCompare(right.updatedAt) || left.issueId.localeCompare(right.issueId);
        return query.sortOrder === "asc" ? updatedOrder : -updatedOrder;
      })
      .slice(offset, offset + query.pageSize);
  }

  createMemoryConsolidationRun(input: CreateMemoryConsolidationRunInput): MemoryConsolidationRun {
    const parsed = createMemoryConsolidationRunInputSchema.parse(input);
    if (parsed.actorUserId && !this.users.has(parsed.actorUserId)) {
      throw new SpaceNotFoundError(`User ${parsed.actorUserId} was not found.`);
    }
    const existing = [...this.memoryConsolidationRuns.values()].find((run) => run.dedupeKey === parsed.dedupeKey);
    if (existing) {
      if (
        existing.mode === parsed.mode &&
        existing.triggerKind === parsed.triggerKind &&
        existing.workflowId === parsed.workflowId &&
        existing.sourceHash === parsed.sourceHash &&
        existing.actorUserId === parsed.actorUserId
      ) return existing;
      throw new SpaceConflictError("Memory consolidation dedupe key already exists.");
    }
    if ([...this.memoryConsolidationRuns.values()].some((run) => run.workflowId === parsed.workflowId)) {
      throw new SpaceConflictError(`Memory consolidation workflow ${parsed.workflowId} already exists.`);
    }
    const timestamp = nowIso();
    const run = memoryConsolidationRunSchema.parse({
      id: makeSpaceId("memory_consolidation"),
      ...parsed,
      status: "QUEUED",
      progressCompleted: 0,
      progressTotal: 0,
      findingCount: 0,
      appliedOperationCount: 0,
      skippedOperationCount: 0,
      failedOperationCount: 0,
      metrics: {},
      modelId: null,
      aiVerified: false,
      aiEvidence: {},
      statusReason: null,
      createdAt: timestamp,
      startedAt: null,
      completedAt: null,
      updatedAt: timestamp
    });
    this.memoryConsolidationRuns.set(run.id, run);
    return run;
  }

  getMemoryConsolidationRun(runId: string): MemoryConsolidationRun {
    const run = this.memoryConsolidationRuns.get(runId);
    if (!run) throw new SpaceNotFoundError(`Memory consolidation ${runId} was not found.`);
    return run;
  }

  updateMemoryConsolidationRun(runId: string, input: UpdateMemoryConsolidationRunInput): MemoryConsolidationRun {
    const parsed = updateMemoryConsolidationRunInputSchema.parse(input);
    const current = this.getMemoryConsolidationRun(runId);
    assertMemoryConsolidationRunTransition(current.status, parsed.status);
    const timestamp = nowIso();
    const terminal = ["SUCCEEDED", "FAILED", "CANCELLED"].includes(parsed.status);
    const updated = memoryConsolidationRunSchema.parse({
      ...current,
      ...parsed,
      statusReason: parsed.statusReason === undefined
        ? current.statusReason
        : parsed.statusReason === null ? null : redactMemoryText(parsed.statusReason),
      startedAt: parsed.status === "RUNNING" ? current.startedAt ?? timestamp : current.startedAt,
      completedAt: terminal ? current.completedAt ?? timestamp : current.completedAt,
      updatedAt: timestamp
    });
    this.memoryConsolidationRuns.set(runId, updated);
    return updated;
  }

  createMemoryConsolidationFinding(input: CreateMemoryConsolidationFindingInput): MemoryConsolidationFinding {
    const parsed = createMemoryConsolidationFindingInputSchema.parse(input);
    const run = this.getMemoryConsolidationRun(parsed.runId);
    if (run.status !== "RUNNING") {
      throw new SpaceConflictError(`Memory consolidation ${run.id} is not running.`);
    }
    const duplicate = parsed.issueId
      ? [...this.memoryConsolidationFindings.values()].find((finding) => finding.runId === run.id && finding.issueId === parsed.issueId)
      : null;
    if (duplicate) return duplicate;
    const timestamp = nowIso();
    const finding = memoryConsolidationFindingSchema.parse({
      ...parsed,
      id: makeSpaceId("memory_finding"),
      status: "OPEN",
      evidence: redactMemoryText(parsed.evidence),
      createdAt: timestamp,
      updatedAt: timestamp
    });
    this.memoryConsolidationFindings.set(finding.id, finding);
    return finding;
  }

  updateMemoryConsolidationFinding(
    findingId: string,
    input: UpdateMemoryConsolidationFindingInput
  ): MemoryConsolidationFinding {
    const parsed = updateMemoryConsolidationFindingInputSchema.parse(input);
    const current = this.memoryConsolidationFindings.get(findingId);
    if (!current) throw new SpaceNotFoundError(`Memory consolidation finding ${findingId} was not found.`);
    assertMemoryConsolidationFindingTransition(current.status, parsed.status);
    const updated = memoryConsolidationFindingSchema.parse({ ...current, status: parsed.status, updatedAt: nowIso() });
    this.memoryConsolidationFindings.set(findingId, updated);
    return updated;
  }

  listMemoryConsolidationFindings(runId: string): MemoryConsolidationFinding[] {
    this.getMemoryConsolidationRun(runId);
    return [...this.memoryConsolidationFindings.values()]
      .filter((finding) => finding.runId === runId)
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));
  }

  createMemoryConsolidationOperation(input: CreateMemoryConsolidationOperationInput): MemoryConsolidationOperation {
    const parsed = createMemoryConsolidationOperationInputSchema.parse(input);
    const run = this.getMemoryConsolidationRun(parsed.runId);
    if (run.status !== "RUNNING") {
      throw new SpaceConflictError(`Memory consolidation ${run.id} is not running.`);
    }
    if (parsed.findingId) {
      const finding = this.memoryConsolidationFindings.get(parsed.findingId);
      if (!finding || finding.runId !== run.id) {
        throw new SpaceNotFoundError(`Memory consolidation finding ${parsed.findingId} was not found.`);
      }
      // One operation per finding, as in the PostgreSQL store.
      const existing = [...this.memoryConsolidationOperations.values()]
        .filter((operation) => operation.runId === run.id && operation.findingId === parsed.findingId)
        .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))[0];
      if (existing) return existing;
    }
    const timestamp = nowIso();
    const operation = memoryConsolidationOperationSchema.parse({
      ...parsed,
      id: makeSpaceId("memory_operation"),
      status: "PROPOSED",
      changeSetId: null,
      reason: redactMemoryText(parsed.reason),
      statusReason: null,
      createdAt: timestamp,
      updatedAt: timestamp,
      appliedAt: null
    });
    this.memoryConsolidationOperations.set(operation.id, operation);
    return operation;
  }

  updateMemoryConsolidationOperation(
    operationId: string,
    input: UpdateMemoryConsolidationOperationInput
  ): MemoryConsolidationOperation {
    const parsed = updateMemoryConsolidationOperationInputSchema.parse(input);
    const current = this.memoryConsolidationOperations.get(operationId);
    if (!current) throw new SpaceNotFoundError(`Memory consolidation operation ${operationId} was not found.`);
    assertMemoryConsolidationOperationTransition(current.status, parsed.status);
    const changeSetId = parsed.changeSetId === undefined ? current.changeSetId : parsed.changeSetId;
    if (changeSetId) this.getMemoryChangeSet(changeSetId);
    if (
      parsed.status === "APPLIED" &&
      ["NORMALIZE_MARKER", "ARCHIVE_EXACT_DUPLICATE", "ARCHIVE_SUPERSEDED"].includes(current.operationKind) &&
      !changeSetId
    ) {
      throw new SpaceConflictError(`Memory consolidation operation ${operationId} requires an audited change set.`);
    }
    const timestamp = nowIso();
    const updated = memoryConsolidationOperationSchema.parse({
      ...current,
      status: parsed.status,
      changeSetId,
      statusReason: parsed.statusReason === undefined
        ? current.statusReason
        : parsed.statusReason === null ? null : redactMemoryText(parsed.statusReason),
      updatedAt: timestamp,
      appliedAt: parsed.status === "APPLIED" ? current.appliedAt ?? timestamp : current.appliedAt
    });
    this.memoryConsolidationOperations.set(operationId, updated);
    return updated;
  }

  listMemoryConsolidationOperations(runId: string): MemoryConsolidationOperation[] {
    this.getMemoryConsolidationRun(runId);
    return [...this.memoryConsolidationOperations.values()]
      .filter((operation) => operation.runId === runId)
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));
  }

  claimMemoryCommand(input: ClaimMemoryCommandInput): MemoryCommandClaim {
    const parsed = claimMemoryCommandInputSchema.parse(input);
    const key = `${parsed.commandScope}\u0000${parsed.actorKey}\u0000${parsed.idempotencyKeyHash}`;
    const existing = this.memoryCommandIdempotency.get(key);
    if (existing) {
      const matches = existing.requestHash === parsed.requestHash &&
        existing.resourceType === parsed.resourceType &&
        existing.resourceId === parsed.resourceId &&
        existing.workflowId === parsed.workflowId;
      if (!matches) throw new SpaceConflictError("Memory command idempotency key was reused with a different request.");
      return { record: existing, created: false };
    }
    const record = memoryCommandIdempotencySchema.parse({ ...parsed, createdAt: nowIso() });
    this.memoryCommandIdempotency.set(key, record);
    return { record, created: true };
  }

  createMemoryChangeSet(
    input: CreateMemoryChangeSetInput,
    traceId = makeSpaceId("trace"),
    options: CreateMemoryChangeSetOptions = {}
  ): MemoryChangeSet {
    const parsed = normalizeMemoryChangeSetInput(input);
    if (!this.users.has(parsed.actorUserId)) {
      throw new SpaceNotFoundError(`User ${parsed.actorUserId} was not found.`);
    }
    const changeSetId = options.id ? idSchema.parse(options.id) : makeSpaceId("memory_change");
    const existing = this.memoryChangeSets.find((candidate) => candidate.id === changeSetId);
    if (existing) {
      if (memoryChangeSetMatchesInput(existing, parsed)) return existing;
      throw new SpaceConflictError(`Memory change set ${changeSetId} already exists with different immutable input.`);
    }
    const rollbackTarget = parsed.rollbackOfChangeSetId ? this.getMemoryChangeSet(parsed.rollbackOfChangeSetId) : null;
    if (rollbackTarget) assertMemoryRollbackTarget(parsed, rollbackTarget);
    const timestamp = nowIso();
    const changeSet = memoryChangeSetSchema.parse({
      id: changeSetId,
      kind: parsed.kind,
      status: "PROPOSED",
      sourcePath: parsed.sourcePath,
      recordIds: Array.from(new Set(parsed.recordIds)),
      resolvesIssueIds: Array.from(new Set(parsed.resolvesIssueIds)),
      expectedSourceHash: parsed.expectedSourceHash,
      resultingSourceHash: null,
      beforeContentHash: parsed.beforeContentHash,
      afterContentHash: parsed.afterContentHash,
      beforeSnapshot: parsed.beforeSnapshot,
      afterSnapshot: parsed.afterSnapshot,
      reason: redactMemoryText(parsed.reason),
      statusReason: null,
      actorUserId: parsed.actorUserId,
      traceId,
      rollbackOfChangeSetId: parsed.rollbackOfChangeSetId ?? null,
      rolledBackByChangeSetId: null,
      createdAt: timestamp,
      updatedAt: timestamp,
      appliedAt: null,
      failedAt: null,
      rolledBackAt: null
    });
    this.memoryChangeSets.unshift(changeSet);
    return changeSet;
  }

  getMemoryChangeSet(changeSetId: string): MemoryChangeSet {
    const changeSet = this.memoryChangeSets.find((candidate) => candidate.id === changeSetId);
    if (!changeSet) {
      throw new SpaceNotFoundError(`Memory change set ${changeSetId} was not found.`);
    }
    return changeSet;
  }

  updateMemoryChangeSet(changeSetId: string, input: UpdateMemoryChangeSetInput): MemoryChangeSet {
    const parsed = updateMemoryChangeSetInputSchema.parse(input);
    const current = this.getMemoryChangeSet(changeSetId);
    assertMemoryChangeStatusTransition(current.status, parsed.status);
    const timestamp = nowIso();

    if (current.kind === "ROLLBACK" && parsed.status === "APPLIED") {
      const rollbackTarget = this.getMemoryChangeSet(current.rollbackOfChangeSetId!);
      if (rollbackTarget.status !== "APPLIED" || rollbackTarget.rolledBackByChangeSetId) {
        throw new SpaceConflictError(`Memory change set ${rollbackTarget.id} is not eligible for rollback.`);
      }
      if (parsed.resultingSourceHash !== rollbackTarget.expectedSourceHash) {
        throw new SpaceConflictError(`Memory rollback ${current.id} did not restore its target source hash.`);
      }
      const rolledBackTarget = memoryChangeSetSchema.parse({
        ...rollbackTarget,
        status: "ROLLED_BACK",
        rolledBackByChangeSetId: current.id,
        rolledBackAt: timestamp,
        updatedAt: timestamp
      });
      this.memoryChangeSets = this.memoryChangeSets.map((candidate) =>
        candidate.id === rollbackTarget.id ? rolledBackTarget : candidate
      );
    }

    const updated = memoryChangeSetSchema.parse({
      ...current,
      status: parsed.status,
      resultingSourceHash: parsed.resultingSourceHash ?? current.resultingSourceHash,
      statusReason: parsed.statusReason ? redactMemoryText(parsed.statusReason) : current.statusReason,
      updatedAt: timestamp,
      appliedAt: parsed.status === "APPLIED" ? timestamp : current.appliedAt,
      failedAt: parsed.status === "FAILED" ? timestamp : current.failedAt
    });
    this.memoryChangeSets = this.memoryChangeSets.map((candidate) => candidate.id === changeSetId ? updated : candidate);
    return updated;
  }

  listMemoryChangeSets(
    query: ListMemoryChangeSetsQuery = { page: 1, pageSize: 25, sortOrder: "desc" }
  ): MemoryChangeSetSummary[] {
    const offset = (query.page - 1) * query.pageSize;
    return this.memoryChangeSets
      .filter((changeSet) => !query.kind || changeSet.kind === query.kind)
      .filter((changeSet) => !query.status || changeSet.status === query.status)
      .filter((changeSet) => !query.sourcePath || changeSet.sourcePath === query.sourcePath)
      .filter((changeSet) => !query.recordId || changeSet.recordIds.includes(query.recordId))
      .filter((changeSet) => !query.issueId || changeSet.resolvesIssueIds.includes(query.issueId))
      .filter((changeSet) => !query.rollbackOfChangeSetId || changeSet.rollbackOfChangeSetId === query.rollbackOfChangeSetId)
      .sort((a, b) => {
        const createdOrder = a.createdAt.localeCompare(b.createdAt);
        const stableOrder = createdOrder || a.id.localeCompare(b.id);
        return query.sortOrder === "asc" ? stableOrder : -stableOrder;
      })
      .slice(offset, offset + query.pageSize)
      .map((changeSet) => memoryChangeSetSummarySchema.parse(changeSet));
  }

  createArtifact(input: CreateArtifactInput, traceId = makeSpaceId("trace")): ArtifactRecord {
    const normalized = normalizeArtifactInput(input);
    if (normalized.roomId) {
      this.getRoom(normalized.roomId);
    }
    const timestamp = nowIso();
    const artifact: Artifact = {
      id: makeSpaceId("artifact"),
      roomId: normalized.roomId ?? null,
      paneId: normalized.paneId ?? null,
      turnId: normalized.turnId ?? null,
      workflowId: normalized.workflowId ?? null,
      kind: normalized.kind,
      mimeType: normalized.mimeType,
      storageUri: normalized.storageUri,
      sha256: normalized.sha256,
      byteSize: normalized.byteSize,
      metadata: normalized.metadata,
      expiresAt: normalized.expiresAt ?? null,
      pinnedAt: normalized.pinnedAt ?? null,
      deletedAt: normalized.deletedAt ?? null,
      createdAt: timestamp
    };
    this.artifacts.unshift(artifact);
    if (artifact.roomId) {
      this.touchRoom(artifact.roomId, timestamp);
    }
    const event = this.appendEvent({
      roomId: artifact.roomId,
      paneId: artifact.paneId,
      turnId: artifact.turnId,
      workflowId: artifact.workflowId,
      traceId,
      type: "ARTIFACT_CREATED",
      message: `Artifact ${artifact.kind} registered.`,
      payload: {
        artifactId: artifact.id,
        kind: artifact.kind,
        storageUri: artifact.storageUri,
        byteSize: artifact.byteSize
      }
    });
    return { artifact, event };
  }

  listArtifacts(query: ListArtifactsQuery = { page: 1, pageSize: 25, sortOrder: "desc" }): Artifact[] {
    return this.artifacts
      .filter((artifact) => artifact.deletedAt === null)
      .filter((artifact) => !query.roomId || artifact.roomId === query.roomId)
      .filter((artifact) => !query.paneId || artifact.paneId === query.paneId)
      .filter((artifact) => !query.workflowId || artifact.workflowId === query.workflowId)
      .filter((artifact) => !query.kind || artifact.kind === query.kind)
      .filter((artifact) => {
        if (query.collection === "AGENT_FILES") return isAgentFileArtifact(artifact);
        if (query.collection === "ROOM_MEDIA") return isRoomMediaArtifact(artifact);
        return true;
      })
      .sort((a, b) =>
        query.sortOrder === "asc" ? a.createdAt.localeCompare(b.createdAt) : b.createdAt.localeCompare(a.createdAt)
      );
  }

  listArtifactsPage(query: ListArtifactsQuery, roomIds?: readonly string[]): { data: Artifact[]; totalItems: number } {
    const all = this.listArtifacts(query).filter((artifact) => !roomIds || (artifact.roomId !== null && roomIds.includes(artifact.roomId)));
    const start = (query.page - 1) * query.pageSize;
    return { data: all.slice(start, start + query.pageSize), totalItems: all.length };
  }

  getArtifact(artifactId: string): Artifact {
    const artifact = this.artifacts.find((item) => item.id === artifactId);
    if (!artifact) {
      throw new SpaceNotFoundError(`Artifact ${artifactId} was not found.`);
    }
    return artifact;
  }

  updateArtifactRetention(artifactId: string, input: UpdateArtifactRetentionInput): Artifact {
    const current = this.getArtifact(artifactId);
    const parsed = updateArtifactRetentionInputSchema.parse(input);
    const updated = artifactSchema.parse({
      ...current,
      expiresAt: parsed.expiresAt === undefined ? current.expiresAt : parsed.expiresAt,
      pinnedAt: parsed.pinnedAt === undefined ? current.pinnedAt : parsed.pinnedAt,
      deletedAt: parsed.deletedAt === undefined ? current.deletedAt : parsed.deletedAt
    });
    this.artifacts = this.artifacts.map((artifact) => artifact.id === artifactId ? updated : artifact);
    return updated;
  }

  deleteExpiredBrowserArtifacts(at = nowIso()): Artifact[] {
    const timestamp = isoDateTimeSchema.parse(at);
    const expired = this.artifacts.filter(
      (artifact) => artifact.expiresAt !== null && artifact.expiresAt <= timestamp && artifact.pinnedAt === null && artifact.deletedAt === null
    );
    this.artifacts = this.artifacts.map((artifact) =>
      expired.some((candidate) => candidate.id === artifact.id) ? { ...artifact, deletedAt: timestamp } : artifact
    );
    return expired.map((artifact) => ({ ...artifact, deletedAt: timestamp }));
  }

  deleteArtifact(artifactId: string): Artifact {
    const artifact = this.getArtifact(artifactId);
    this.artifacts = this.artifacts.filter((item) => item.id !== artifactId);
    if (artifact.roomId) {
      this.touchRoom(artifact.roomId, nowIso());
    }
    return artifact;
  }

  createReviewDecision(input: CreateReviewDecisionInput, traceId = makeSpaceId("trace")): ReviewDecisionRecord {
    this.getRoom(input.roomId);
    const timestamp = nowIso();
    const evidenceArtifactIds = Array.from(new Set(input.evidenceArtifactIds));
    const decision: ReviewDecision = {
      id: makeSpaceId("review"),
      roomId: input.roomId,
      workflowId: input.workflowId ?? null,
      decision: input.decision,
      summary: redactMemoryText(input.summary),
      evidenceArtifactIds,
      rollbackNote: redactMemoryText(input.rollbackNote),
      createdAt: timestamp
    };
    this.reviewDecisions.unshift(decision);
    this.touchRoom(decision.roomId, timestamp);
    const event = this.appendEvent({
      roomId: decision.roomId,
      paneId: null,
      turnId: null,
      workflowId: decision.workflowId,
      traceId,
      type: "REVIEW_DECISION_CREATED",
      message: `Review decision ${decision.decision} recorded.`,
      payload: {
        reviewDecisionId: decision.id,
        decision: decision.decision,
        evidenceArtifactCount: decision.evidenceArtifactIds.length
      }
    });
    return { decision, event };
  }

  listReviewDecisions(query: ListReviewDecisionsQuery = { page: 1, pageSize: 25, sortOrder: "desc" }): ReviewDecision[] {
    return this.reviewDecisions
      .filter((decision) => !query.roomId || decision.roomId === query.roomId)
      .sort((a, b) =>
        query.sortOrder === "asc" ? a.createdAt.localeCompare(b.createdAt) : b.createdAt.localeCompare(a.createdAt)
      );
  }

  createReviewCheck(input: CreateReviewCheckInput, traceId = makeSpaceId("trace")): ReviewCheckRecord {
    this.getRoom(input.roomId);
    const timestamp = nowIso();
    const artifactIds = Array.from(new Set(input.artifactIds));
    const check: ReviewCheck = {
      id: makeSpaceId("review_check"),
      roomId: input.roomId,
      reviewDecisionId: input.reviewDecisionId ?? null,
      name: redactMemoryText(input.name),
      status: input.status,
      command: input.command ? redactMemoryText(input.command) : null,
      summary: redactMemoryText(input.summary),
      artifactIds,
      metadata: redactArtifactMetadata(input.metadata ?? {}) as Record<string, unknown>,
      createdAt: timestamp
    };
    this.reviewChecks.unshift(check);
    this.touchRoom(check.roomId, timestamp);
    const event = this.appendEvent({
      roomId: check.roomId,
      paneId: null,
      turnId: null,
      workflowId: null,
      traceId,
      type: "REVIEW_CHECK_RECORDED",
      message: `Review check ${check.status} recorded.`,
      payload: {
        reviewCheckId: check.id,
        reviewDecisionId: check.reviewDecisionId,
        status: check.status,
        artifactCount: check.artifactIds.length
      }
    });
    return { check, event };
  }

  listReviewChecks(query: ListReviewChecksQuery = { page: 1, pageSize: 25, sortOrder: "desc" }): ReviewCheck[] {
    return this.reviewChecks
      .filter((check) => !query.roomId || check.roomId === query.roomId)
      .filter((check) => !query.reviewDecisionId || check.reviewDecisionId === query.reviewDecisionId)
      .filter((check) => !query.status || check.status === query.status)
      .sort((a, b) =>
        query.sortOrder === "asc" ? a.createdAt.localeCompare(b.createdAt) : b.createdAt.localeCompare(a.createdAt)
      );
  }

  createReviewDiffSummary(input: CreateReviewDiffSummaryInput, traceId = makeSpaceId("trace")): ReviewDiffSummaryRecord {
    this.getRoom(input.roomId);
    const timestamp = nowIso();
    const diff: ReviewDiffSummary = {
      id: makeSpaceId("review_diff"),
      roomId: input.roomId,
      reviewDecisionId: input.reviewDecisionId ?? null,
      title: redactMemoryText(input.title),
      filePath: input.filePath,
      status: input.status,
      additions: input.additions,
      deletions: input.deletions,
      patchArtifactId: input.patchArtifactId ?? null,
      summary: redactMemoryText(input.summary),
      createdAt: timestamp
    };
    this.reviewDiffs.unshift(diff);
    this.touchRoom(diff.roomId, timestamp);
    const event = this.appendEvent({
      roomId: diff.roomId,
      paneId: null,
      turnId: null,
      workflowId: null,
      traceId,
      type: "REVIEW_DIFF_RECORDED",
      message: `Review diff ${diff.status} recorded.`,
      payload: {
        reviewDiffId: diff.id,
        reviewDecisionId: diff.reviewDecisionId,
        status: diff.status,
        additions: diff.additions,
        deletions: diff.deletions,
        patchArtifactId: diff.patchArtifactId
      }
    });
    return { diff, event };
  }

  listReviewDiffSummaries(query: ListReviewDiffSummariesQuery = { page: 1, pageSize: 25, sortOrder: "desc" }): ReviewDiffSummary[] {
    return this.reviewDiffs
      .filter((diff) => !query.roomId || diff.roomId === query.roomId)
      .filter((diff) => !query.reviewDecisionId || diff.reviewDecisionId === query.reviewDecisionId)
      .filter((diff) => !query.status || diff.status === query.status)
      .sort((a, b) =>
        query.sortOrder === "asc" ? a.createdAt.localeCompare(b.createdAt) : b.createdAt.localeCompare(a.createdAt)
      );
  }

  listSwarmTasks(query: ListSwarmTasksQuery = { page: 1, pageSize: 25, sortOrder: "desc" }): SwarmTask[] {
    return this.swarmTasks
      .filter((task) => !query.roomId || task.roomId === query.roomId)
      .filter((task) => !query.status || task.status === query.status)
      .filter((task) => !query.role || task.role === query.role)
      .sort((a, b) =>
        query.sortOrder === "asc" ? a.createdAt.localeCompare(b.createdAt) : b.createdAt.localeCompare(a.createdAt)
      );
  }

  createSwarmTask(input: CreateSwarmTaskInput, traceId = makeSpaceId("trace")): SwarmTaskRecord {
    const normalized = normalizeSwarmTaskInput(input);
    this.getRoom(normalized.roomId);
    if (normalized.parentTaskId) {
      this.getSwarmTaskInRoom(normalized.parentTaskId, normalized.roomId);
    }
    for (const dependencyId of normalized.dependsOnTaskIds) {
      this.getSwarmTaskInRoom(dependencyId, normalized.roomId);
    }
    const timestamp = nowIso();
    const task: SwarmTask = {
      id: makeSpaceId("swarm_task"),
      roomId: normalized.roomId,
      parentTaskId: normalized.parentTaskId ?? null,
      role: normalized.role,
      title: normalized.title,
      goal: normalized.goal,
      status: "PLANNED",
      assignee: normalized.assignee ?? null,
      dependsOnTaskIds: normalized.dependsOnTaskIds,
      lockIds: [],
      resultSummary: null,
      createdAt: timestamp,
      updatedAt: timestamp,
      completedAt: null
    };
    this.swarmTasks.unshift(task);
    this.touchRoom(task.roomId, timestamp);
    const event = this.appendEvent({
      roomId: task.roomId,
      paneId: null,
      turnId: null,
      traceId,
      type: "SWARM_TASK_CREATED",
      message: `Swarm task ${task.title} created.`,
      payload: {
        taskId: task.id,
        role: task.role,
        status: task.status,
        parentTaskId: task.parentTaskId,
        dependencyCount: task.dependsOnTaskIds.length
      }
    });
    return { task, event };
  }

  updateSwarmTask(taskId: string, input: UpdateSwarmTaskInput, traceId = makeSpaceId("trace")): SwarmTaskRecord {
    const current = this.getSwarmTask(taskId);
    const normalized = normalizeSwarmTaskUpdate(input);
    if (normalized.dependsOnTaskIds) {
      for (const dependencyId of normalized.dependsOnTaskIds) {
        this.getSwarmTaskInRoom(dependencyId, current.roomId);
      }
    }
    if (normalized.lockIds) {
      for (const lockId of normalized.lockIds) {
        this.getSwarmLockInRoom(lockId, current.roomId);
      }
    }
    const timestamp = nowIso();
    const nextStatus = normalized.status ?? current.status;
    const updated: SwarmTask = {
      ...current,
      status: nextStatus,
      assignee: normalized.assignee === undefined ? current.assignee : normalized.assignee,
      dependsOnTaskIds: normalized.dependsOnTaskIds ?? current.dependsOnTaskIds,
      lockIds: normalized.lockIds ?? current.lockIds,
      resultSummary: normalized.resultSummary === undefined ? current.resultSummary : normalized.resultSummary,
      updatedAt: timestamp,
      completedAt: nextStatus === "DONE" ? current.completedAt ?? timestamp : normalized.status ? null : current.completedAt
    };
    this.swarmTasks = this.swarmTasks.map((task) => (task.id === taskId ? updated : task));
    this.touchRoom(updated.roomId, timestamp);
    const event = this.appendEvent({
      roomId: updated.roomId,
      paneId: null,
      turnId: null,
      traceId,
      type: "SWARM_TASK_UPDATED",
      message: `Swarm task ${updated.title} updated.`,
      payload: {
        taskId: updated.id,
        role: updated.role,
        status: updated.status,
        lockCount: updated.lockIds.length,
        dependencyCount: updated.dependsOnTaskIds.length
      }
    });
    return { task: updated, event };
  }

  claimSwarmLock(input: ClaimSwarmLockInput, traceId = makeSpaceId("trace")): SwarmLockRecord {
    const normalized = normalizeSwarmLockInput(input);
    this.getRoom(normalized.roomId);
    if (normalized.taskId) {
      this.getSwarmTaskInRoom(normalized.taskId, normalized.roomId);
    }
    const conflict = this.swarmLocks.find(
      (lock) => lock.roomId === normalized.roomId && lock.resource === normalized.resource && lock.status === "ACTIVE"
    );
    if (conflict) {
      throw new SpaceConflictError(`Swarm resource ${normalized.resource} is already locked by ${conflict.holder}.`);
    }
    const timestamp = nowIso();
    const lock: SwarmLock = {
      id: makeSpaceId("swarm_lock"),
      roomId: normalized.roomId,
      taskId: normalized.taskId ?? null,
      resource: normalized.resource,
      status: "ACTIVE",
      holder: normalized.holder,
      reason: normalized.reason,
      createdAt: timestamp,
      releasedAt: null
    };
    this.swarmLocks.unshift(lock);
    this.touchRoom(lock.roomId, timestamp);
    const event = this.appendEvent({
      roomId: lock.roomId,
      paneId: null,
      turnId: null,
      traceId,
      type: "SWARM_LOCK_CLAIMED",
      message: `Swarm lock claimed for ${lock.resource}.`,
      payload: { lockId: lock.id, taskId: lock.taskId, resource: lock.resource, holder: lock.holder }
    });
    return { lock, event };
  }

  releaseSwarmLock(lockId: string, input: ReleaseSwarmLockInput = { reason: "Released by operator." }, traceId = makeSpaceId("trace")): SwarmLockRecord {
    const current = this.getSwarmLock(lockId);
    if (current.status !== "ACTIVE") {
      throw new SpaceConflictError(`Swarm lock ${lockId} is already ${current.status}.`);
    }
    const timestamp = nowIso();
    const releaseReason = redactMemoryText(input.reason.trim());
    const updated: SwarmLock = {
      ...current,
      status: "RELEASED",
      releasedAt: timestamp
    };
    this.swarmLocks = this.swarmLocks.map((lock) => (lock.id === lockId ? updated : lock));
    this.touchRoom(updated.roomId, timestamp);
    const event = this.appendEvent({
      roomId: updated.roomId,
      paneId: null,
      turnId: null,
      traceId,
      type: "SWARM_LOCK_RELEASED",
      message: `Swarm lock released for ${updated.resource}.`,
      payload: { lockId: updated.id, resource: updated.resource, holder: updated.holder, releaseReason }
    });
    return { lock: updated, event };
  }

  postSwarmMessage(input: PostSwarmMessageInput, traceId = makeSpaceId("trace")): SwarmMessageRecord {
    const normalized = normalizeSwarmMessageInput(input);
    this.getRoom(normalized.roomId);
    if (normalized.taskId) {
      this.getSwarmTaskInRoom(normalized.taskId, normalized.roomId);
    }
    const timestamp = nowIso();
    const message: SwarmMessage = {
      id: makeSpaceId("swarm_msg"),
      roomId: normalized.roomId,
      taskId: normalized.taskId ?? null,
      fromRole: normalized.fromRole,
      toRole: normalized.toRole ?? null,
      body: normalized.body,
      createdAt: timestamp
    };
    this.swarmMessages.unshift(message);
    this.touchRoom(message.roomId, timestamp);
    const event = this.appendEvent({
      roomId: message.roomId,
      paneId: null,
      turnId: null,
      traceId,
      type: "SWARM_MESSAGE_POSTED",
      message: `Swarm message posted by ${message.fromRole}.`,
      payload: { messageId: message.id, taskId: message.taskId, fromRole: message.fromRole, toRole: message.toRole }
    });
    return { message, event };
  }

  createSwarmReconcile(input: CreateSwarmReconcileInput, traceId = makeSpaceId("trace")): SwarmReconcileRecord {
    const normalized = normalizeSwarmReconcileInput(input);
    this.getRoom(normalized.roomId);
    for (const taskId of normalized.taskIds) {
      this.getSwarmTaskInRoom(taskId, normalized.roomId);
    }
    const timestamp = nowIso();
    const reconcile: SwarmReconcile = {
      id: makeSpaceId("swarm_reconcile"),
      roomId: normalized.roomId,
      taskIds: normalized.taskIds,
      decision: normalized.decision,
      summary: normalized.summary,
      nextSteps: normalized.nextSteps,
      createdAt: timestamp
    };
    this.swarmReconciles.unshift(reconcile);
    this.touchRoom(reconcile.roomId, timestamp);
    const event = this.appendEvent({
      roomId: reconcile.roomId,
      paneId: null,
      turnId: null,
      traceId,
      type: "SWARM_RECONCILED",
      message: `Swarm reconcile ${reconcile.decision.toLowerCase()} recorded.`,
      payload: { reconcileId: reconcile.id, taskIds: reconcile.taskIds, decision: reconcile.decision }
    });
    return { reconcile, event };
  }

  getSwarmState(roomId?: string): SwarmState {
    if (roomId) {
      this.getRoom(roomId);
    }
    const tasks = this.listSwarmTasks({ page: 1, pageSize: 100, sortOrder: "desc", roomId });
    return {
      tasks,
      locks: this.swarmLocks
        .filter((lock) => !roomId || lock.roomId === roomId)
        .sort((a, b) => (a.status === b.status ? b.createdAt.localeCompare(a.createdAt) : a.status === "ACTIVE" ? -1 : 1)),
      messages: this.swarmMessages
        .filter((message) => !roomId || message.roomId === roomId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      reconciles: this.swarmReconciles
        .filter((reconcile) => !roomId || reconcile.roomId === roomId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      ...swarmExecutionDisabled
    };
  }

  appendEvent(input: StoreEventInput): Event {
    const event: Event = {
      id: makeSpaceId("event"),
      createdAt: nowIso(),
      ...input,
      workflowId: input.workflowId ?? null
    };
    this.events.push(event);
    this.lastEventRelaySequence += 1n;
    this.eventRelaySequences.set(event.id, this.lastEventRelaySequence.toString());
    return event;
  }

  private touchRoom(roomId: string, timestamp: string): void {
    const room = this.getRoom(roomId);
    this.rooms.set(roomId, { ...room, updatedAt: timestamp });
  }

  private getSwarmTask(taskId: string): SwarmTask {
    const task = this.swarmTasks.find((item) => item.id === taskId);
    if (!task) {
      throw new SpaceNotFoundError(`Swarm task ${taskId} was not found.`);
    }
    return task;
  }

  private getSwarmTaskInRoom(taskId: string, roomId: string): SwarmTask {
    const task = this.getSwarmTask(taskId);
    if (task.roomId !== roomId) {
      throw new SpaceNotFoundError(`Swarm task ${taskId} was not found in room ${roomId}.`);
    }
    return task;
  }

  private getSwarmLock(lockId: string): SwarmLock {
    const lock = this.swarmLocks.find((item) => item.id === lockId);
    if (!lock) {
      throw new SpaceNotFoundError(`Swarm lock ${lockId} was not found.`);
    }
    return lock;
  }

  private getSwarmLockInRoom(lockId: string, roomId: string): SwarmLock {
    const lock = this.getSwarmLock(lockId);
    if (lock.roomId !== roomId) {
      throw new SpaceNotFoundError(`Swarm lock ${lockId} was not found in room ${roomId}.`);
    }
    return lock;
  }

  async exportConfigurationBundle(options: ExportConfigOptions, secrets: { cliAuth?: Record<string, CliAuthCapture> } = {}): Promise<SpaceConfigBundle> {
    const userId = options.userId;
    const rooms = this.listRooms(userId ?? null);
    const configRooms: SpaceConfigRoom[] = [];
    let totalPanes = 0;
    for (const room of rooms) {
      const panes = this.listPanes(room.id, options.includeClosedPanes ?? true);
      totalPanes += panes.length;
      configRooms.push({
        ...room,
        panes
      });
    }

    let userSettings: UserSettings | undefined;
    if (userId) {
      try {
        userSettings = this.getUserSettings(userId);
      } catch { /* unreadable: leave it out of the exported bundle */ }
    }

    const userLinks: UserLink[] = [];
    if (userId) {
      let page = 1;
      while (true) {
        const res = this.listUserLinks(userId, { isQuick: undefined, page, pageSize: 100 });
        if (!res.items.length) break;
        userLinks.push(...res.items);
        if (userLinks.length >= res.total) break;
        page++;
      }
    }

    const clipboardItems: ClipboardItem[] = [];
    if (userId) {
      let page = 1;
      while (true) {
        const res = this.listClipboardItems(userId, { page, pageSize: 100 });
        if (!res.items.length) break;
        clipboardItems.push(...res.items);
        if (clipboardItems.length >= res.total) break;
        page++;
      }
    }

    const taskItems: TaskItem[] = [];
    if (userId) {
      let page = 1;
      while (true) {
        const res = this.listTaskItems(userId, { page, pageSize: 100 });
        if (!res.items.length) break;
        taskItems.push(...res.items);
        if (taskItems.length >= res.total) break;
        page++;
      }
    }

    const cliRuntimeSettings = this.listCliRuntimeSettings();
    let codexCliModeDefaults: CodexCliModeDefaults | undefined;
    try {
      codexCliModeDefaults = this.getCodexCliModeDefaults();
    } catch { /* unreadable: leave it out of the exported bundle */ }

    const providers = this.listProviders();
    let providerSettings: ProviderSettings | undefined;
    try {
      providerSettings = this.getProviderSettings();
    } catch { /* unreadable: leave it out of the exported bundle */ }

    const instance = process.env.SPACE_INSTANCE_NAME || "local";
    const data = sanitizeConfigBundleData({
      userSettings,
      rooms: configRooms,
      userLinks,
      clipboardItems,
      taskItems,
      cliRuntimeSettings,
      codexCliModeDefaults,
      providerSettings,
      providers
    }, instance);
    return sealConfigBundle({
      format: "spaceapp-configuration-bundle",
      version: configBundleVersion,
      exportedAt: nowIso(),
      source: {
        instance,
        exportedBy: userId ?? "operator",
        appVersion: process.env.SPACE_APP_VERSION || "v1.0.35"
      },
      metadata: {
        roomsCount: configRooms.length,
        panesCount: totalPanes,
        userLinksCount: userLinks.length,
        clipboardItemsCount: clipboardItems.length,
        taskItemsCount: taskItems.length,
        cliRuntimesCount: cliRuntimeSettings.length,
        providersCount: data.providers.length
      },
      data
    }, { apiKeys: options.includeApiKeys ? collectExportableApiKeys() : undefined, cliAuth: secrets.cliAuth }, options.passphrase);
  }

  async importConfigurationBundle(
    bundle: SpaceConfigBundle,
    options: ImportConfigOptions,
    hooks: ConfigImportHooks = {}
  ): Promise<ImportConfigResult> {
    const parsedBundle = spaceConfigBundleSchema.parse(bundle);
    const targetUserId = options.targetUserId || parsedBundle.source.exportedBy || "user:operator";
    const mode = options.mode || "merge";
    assertConfigReplaceConfirmed({ mode, confirmReplace: options.confirmReplace });
    const take = (section: ConfigSection) => configImportIncludes(options.sections, section);
    const { secrets, warnings } = await openConfigBundleSecrets(parsedBundle, options.passphrase);
    const prepared = await prepareConfigImport(parsedBundle, { pathRewrite: options.pathRewrite, sections: options.sections }, {
      profileExists: async (runtimeId, profileId) => {
        try { return Boolean(this.getCliAccountProfile(runtimeId as CliToggleRuntimeId, profileId)); } catch { return false; }
      }
    });
    warnings.push(...prepared.warnings);
    const data = prepared.data;

    // Replace clears only the sections this import brings.
    if (mode === "replace") {
      for (const [roomId, room] of this.rooms.entries()) {
        if (take("rooms") && room.ownerUserId === targetUserId) {
          this.rooms.delete(roomId);
          for (const [paneId, pane] of this.panes.entries()) {
            if (pane.roomId === roomId) {
              this.panes.delete(paneId);
            }
          }
        }
      }
      for (const [id, rec] of this.clipboardItems.entries()) {
        if (take("clipboardItems") && rec.ownerUserId === targetUserId) {
          this.clipboardItems.delete(id);
        }
      }
      for (const [id, rec] of this.userLinks.entries()) {
        if (take("userLinks") && rec.ownerUserId === targetUserId) {
          this.userLinks.delete(id);
        }
      }
      for (const [id, rec] of this.taskItems.entries()) {
        if (take("taskItems") && rec.ownerUserId === targetUserId) {
          this.taskItems.delete(id);
        }
      }
    }

    const roomIdMap = new Map<string, string>();
    const paneIdMap = new Map<string, string>();
    let roomsImported = 0;
    let panesImported = 0;

    let baseOrder = 0;
    if (mode === "merge") {
      let maxOrder = -1;
      for (const room of this.rooms.values()) {
        if (room.order > maxOrder) maxOrder = room.order;
      }
      baseOrder = maxOrder + 1;
    }

    for (let rIdx = 0; rIdx < data.rooms.length; rIdx++) {
      const room = data.rooms[rIdx]!;
      const newRoomId = mode === "merge" ? `room:${nanoid(12)}` : room.id;
      roomIdMap.set(room.id, newRoomId);
      const assignedOrder = mode === "merge" ? baseOrder + rIdx : room.order;

      this.rooms.set(newRoomId, {
        ...room,
        id: newRoomId,
        traceId: `trace:${nanoid(12)}`,
        ownerUserId: targetUserId,
        order: assignedOrder,
        updatedAt: nowIso()
      });
      roomsImported++;

      for (const pane of room.panes ?? []) {
        const newPaneId = mode === "merge" ? `pane:${nanoid(12)}` : pane.id;
        paneIdMap.set(pane.id, newPaneId);
        this.panes.set(newPaneId, {
          ...pane,
          id: newPaneId,
          roomId: newRoomId,
          updatedAt: nowIso()
        });
        panesImported++;
      }
    }

    let settingsUpdated = false;
    if (data.userSettings) {
      const imported = remapRoomKeyedSettings(data.userSettings, roomIdMap);
      this.userSettings.set(targetUserId, {
        ...(mode === "merge" ? mergeImportedUserSettings(this.userSettings.get(targetUserId), imported) : imported),
        updatedAt: nowIso()
      });
      settingsUpdated = true;
    }

    let linksImported = 0;
    for (const link of data.userLinks ?? []) {
      const linkId = mode === "merge" ? `link:${nanoid(12)}` : link.id;
      this.userLinks.set(linkId, {
        ownerUserId: targetUserId,
        item: {
          ...link,
          id: linkId
        }
      });
      linksImported++;
    }

    let clipboardImported = 0;
    for (const item of data.clipboardItems ?? []) {
      const clipId = mode === "merge" ? `clipboard:${nanoid(12)}` : item.id;
      const remappedRoomId = item.roomId ? roomIdMap.get(item.roomId) ?? null : null;
      const remappedPaneId = item.paneId ? paneIdMap.get(item.paneId) ?? null : null;
      const contentHash = createHash("sha256").update(item.text).digest("hex");
      this.clipboardSequence += 1;
      this.clipboardItems.set(clipId, {
        ownerUserId: targetUserId,
        contentHash,
        sequence: this.clipboardSequence,
        item: {
          ...item,
          id: clipId,
          roomId: remappedRoomId,
          paneId: remappedPaneId
        }
      });
      clipboardImported++;
    }

    let tasksImported = 0;
    for (const task of data.taskItems ?? []) {
      const taskId = mode === "merge" ? `task:${nanoid(12)}` : task.id;
      const remappedRoomId = task.roomId ? roomIdMap.get(task.roomId) ?? null : null;
      const remappedPaneId = task.paneId ? paneIdMap.get(task.paneId) ?? null : null;
      const taskContentHash = createHash("sha256").update(task.objective).digest("hex");
      this.taskSequence += 1;
      this.taskItems.set(taskId, {
        ownerUserId: targetUserId,
        contentHash: taskContentHash,
        sequence: this.taskSequence,
        item: {
          ...task,
          id: taskId,
          roomId: remappedRoomId,
          paneId: remappedPaneId
        }
      });
      tasksImported++;
    }

    let cliRuntimesImported = 0;
    for (const setting of data.cliRuntimeSettings ?? []) {
      this.cliRuntimeSettings.set(setting.runtimeId, {
        ...setting,
        updatedAt: nowIso(),
        updatedBy: targetUserId
      });
      cliRuntimesImported++;
    }

    if (data.codexCliModeDefaults) {
      this.codexCliModeDefaults = {
        ...data.codexCliModeDefaults,
        updatedAt: nowIso()
      };
    }

    let providersImported = 0;
    // A custom provider must never take a built-in's id on this host.
    const builtInIds = new Set(this.providers.filter((provider) => provider.isBuiltIn).map((provider) => provider.id));
    for (const prov of data.providers ?? []) {
      if (!prov.isBuiltIn && !builtInIds.has(prov.id)) {
        // Same endpoint as the provider already here: keep its validation result.
        const existing = this.providers.find((p) => p.id === prov.id);
        const next = existing && existing.baseUrl === prov.baseUrl
          ? { ...prov, status: existing.status, statusReason: existing.statusReason, healthCheckedAt: existing.healthCheckedAt, maskedKeyPrefix: existing.maskedKeyPrefix }
          : prov;
        this.providers = this.providers.filter((p) => p.id !== prov.id).concat(next);
        providersImported++;
      }
    }

    if (data.providerSettings) {
      this.providerSettings = {
        ...data.providerSettings,
        ...(prepared.keepTargetDefaultProvider ? { defaultProviderId: this.providerSettings.defaultProviderId } : {}),
        updatedAt: nowIso()
      };
    }

    let apiKeysImported = 0;
    if (options.importApiKeys !== false && take("apiKeys") && secrets.apiKeys && Object.keys(secrets.apiKeys).length > 0) {
      const res = writeImportedApiKeys(secrets.apiKeys, { secretsDir: options.secretsDir });
      apiKeysImported = res.imported;
      warnings.push(`Imported ${apiKeysImported} provider API key(s) to ${res.targetDir}`);
    }

    const cliAuth = options.importCredentials !== false && take("credentials") && secrets.cliAuth && hooks.applyCliAuth
      ? await hooks.applyCliAuth(secrets.cliAuth)
      : undefined;
    const credentialsImported = cliAuth?.filter((entry) => entry.result === "imported").length ?? 0;

    return {
      success: true,
      mode,
      targetUserId,
      stats: {
        roomsImported,
        panesImported,
        linksImported,
        clipboardImported,
        tasksImported,
        settingsUpdated,
        cliRuntimesImported,
        providersImported,
        apiKeysImported,
        credentialsImported
      },
      warnings,
      cliAuth
    };
  }
}
