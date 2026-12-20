import type { ManagedPlanExecution, StartPlanExecutionRequest, PlanExecutionControlRequest, PlanStageOverrideRequest } from "@space/contracts";
import type { AppDeviceSession, Appointment, AppointmentInput, AppointmentList, AppointmentUpdate } from "@space/contracts";
import type { SavedSignature, SignatureField, SignaturePlacement, SignatureRequest, SignerDetails } from "@space/contracts";
/** Settings › Modules (SpaceApp Native Phase 6): module-registry.ts's view. */
export interface ModulesView {
  changeable: boolean;
  modules: Array<{ id: string; title: string; description: string; dependsOn: string[]; services: string[]; entitlement: string; platforms: string[];
    serverOnly: boolean; enabled: boolean; available: boolean; downloadBytes: number; downloadedBytes: number }>;
}
/** Settings > Mobile app (Nous Pro 1b, apps/api/src/mobile/routes.ts). */
export interface MobileInstanceStatus { configured: boolean; fingerprint?: string; createdAt?: string; retiring?: Array<{ fingerprint: string; until: string }> }
export interface MobilePairingOffer { offerId: string; qr: string; fingerprint: string; scopes: string[]; expiresAt: string }
/** Space Link (ADR-014): another SpaceApp this one manages, as GET /api/instance-links lists it (never its sealed key). */
/** A session open on this SpaceApp now (Space Link's Remote mark): a linked SpaceApp's Nous (app spaceapp-link) or a phone. */
export interface LiveDeviceSession { deviceId: string; app: string; name: string; ip: string; since: string; scopes: string[];
  last: { method: string; path: string; at: string } | null; rttMs: number | null }
/** Who manages this SpaceApp now (Space Link lease) and whether its person took management back. */
export interface LiveDevices { sessions: LiveDeviceSession[]; lease: { deviceId: string; name: string; since: string } | null; takenBackAt: string | null;
  /** Space Link v2 step 9: the linked SpaceApp whose Nous this Nous answers to (absent on an older SpaceApp). */
  superior?: { deviceId: string; label: string; host: string; since: string; scopes: string[] } | null }
/** A personal API token (Settings > Account > API tokens); the token itself is shown once, at creation. */
export interface UserApiToken { id: string; name: string; scopes: string[]; createdAt: string; expiresAt: string; lastUsedAt: string | null }
export interface InstanceLink { id: string; label: string; origins: string[]; deviceId: string; scopes: string[]; access: InstanceLinkAccess | null; createdAt: string; lastSeenAt: string | null; connected: boolean;
  /** Plan step 6: this SpaceApp lends it its Claude accounts, and why that last failed (absent where this SpaceApp has no Gateway). */
  ai?: boolean; aiError?: string | null;
  /** Space Link v2 step 9: why its Nous last refused to answer to this one (absent without the hierarchy). */
  nousError?: string | null;
  /** Step 9b: its Nous's last report on this Nous's commands (the Requests tab's status and the command's words), null before any. */
  nousReport?: { status: NousRequestStatus; text: string; at: string } | null;
  /** Plan clipboard:TcX66vjNuZDv step 2: this Vault syncs to its Vault over the link (null while off; absent without a Vault broker). */
  vault?: { syncedAt: string | null; error: string | null } | null;
  /** Plan clipboard:TcX66vjNuZDv steps 3-6: settings, Space Memory and site sign-ins, each with whether both sides match (null: not compared yet). */
  sync?: { syncedAt: string | null; error: string | null; waiting: boolean; settings?: InstanceLinkSyncCategory; memory?: InstanceLinkSyncCategory; signins?: InstanceLinkSyncCategory } | null }
export interface InstanceLinkSyncCategory { at: string | null; same: boolean | null; error: string | null }
/** The Vault key ids (never the values) of a Cloudflare Access service token in front of a linked SpaceApp's channel. */
export interface InstanceLinkAccess { clientId: string; clientSecret: string }
/** One row of a link's history (Space Link Λ4): its pairing, or an act through it with the trace id both SpaceApps audit it under. */
/** Space Link version sync: what a linked SpaceApp runs and how its last update to this SpaceApp's commit went. */
export interface InstanceLinkVersion { commit: string | null; version: string | null; error: string | null; checkedAt: string;
  last: { state: "running" | "ok" | "refused" | "failed" | "rolled-back"; from: string | null; target: string; startedAt: string; finishedAt: string | null; reason: string | null } | null }
export interface InstanceLinkEvent { id: string; action: string; requestId: string; createdAt: string; metadata: { method?: string; path?: string; status?: number | null } | null }
import type { FreelanceEgressRoute, NousLinkDecision } from "@space/contracts";
import type { ClientErrorReport } from "./client-error-reporter.js";
import type { LiveHistorySnapshot, PersistedLiveTurn } from "./features/live-pane/live-history-sync.js";
import type { SetupVoiceProvider } from "./features/setup-connections/SetupVoiceConnection.js";
import type { SetupDraft, SetupPlan, SetupRun, SetupTask, SetupReadinessReceipt, SetupExecutionEvent, SetupFeature, SetupFeatureId, SetupAvailability } from "@space/contracts";
import type { ControlWatch, LiveRoomContext } from "@space/contracts";
import type { DesignAsset, DesignBrandKit, DesignBrandKitInput, DesignEvent, DesignFormat, DesignNetwork, DesignPaneMetadata, DesignRequest, DesignRequestCreate, DesignTemplateId, DesignView } from "@space/contracts";
import type { AppStudioEvent, AppStudioPaneMetadata, AppStudioPreview, AppStudioRunStatus } from "@space/contracts";
import type { SecurityCopilotPaneMetadata, SecurityEvent, SecurityMemory } from "@space/contracts";
import type { SecurityCopilotState, SecurityFindingView, SecurityRunView } from "./features/security-copilot-pane/types.js";
import type { MonitoringChartWindow, MonitoringCopilotPaneMetadata, MonitoringEvent, MonitoringMemory } from "@space/contracts";
import type { EngineerCopilotPaneMetadata, EngineerCopilotPaneSettings, EngineerEvent, EngineerMemory, EngineerProject } from "@space/contracts";
import type { MonitoringCharts, MonitoringCopilotState, MonitoringRunView, MonitoringTargetView } from "./features/monitoring-copilot-pane/types.js";
import type { VideoAsset, VideoAssetKind, VideoEvent, VideoJob, VideoPaneMetadata, VideoRequest, VideoRequestCreateInput, VideoRequestStatus, VideoTwinCreate, VideoView } from "@space/contracts";
import type { SetupClientRuntimeFeatureId, SetupClientRuntimeChallenge, SetupClientRuntimeObservation } from "@space/contracts";
import type { MaintenancePlanRequest, MaintenanceApplyRequest, MaintenanceAutopilotStatus, MaintenanceAutopilotScheduleUpdate } from "@space/contracts";
import { singleFlightRequest } from "./single-flight-request.js";
import type { TaskTitleSettings, TaskTitleCandidateStatus } from "@space/contracts";
import type { VaultHandoffKey, VaultPendingSecret, VaultSignupGrant, VaultSignupGrantRequest, VaultAuditRecord, VaultItemMetadata, VaultItemRecord, VaultItemRecordInput, VaultKdfParams, VaultRecovery, VaultSymmetricEnvelope, VaultTransportEnvelope } from "@space/contracts";
import type {
  DemoAccountsResponse,
  DemoConnection,
  DemoConnectionProvider,
  DemoOperation,
  DemoOperationListResponse,
  DemoRun,
  DemoSelection,
  DemoSelectionInput,
  DemoSheetsTarget,
  DemoStartRunInput,
  DemoStateResponse,
  DemoTestRun,
  DemoTestRunListResponse,
  DemoVariantFileContent,
  DemoVariantFilesResponse,
  DemoLogsResponse,
  CliProviderSettingsResponse,
  T3CodeAdminResult,
  T3CodeBindingUpdate,
  T3CodePaneMetadata,
  T3CodeServiceStatus,
  RestartT3CodeInput,
  UpdateT3CodeEnabledInput
} from "@space/contracts";
import type { SystemHealthSnapshot, SystemHealthHistory, SystemHealthRange, SystemTopologySnapshot, SpaceConfigBundle, ImportConfigResult, ImportConfigMode } from "@space/contracts";
import type {
  DatabaseCatalog,
  DatabaseConnection,
  DatabaseDiscoveryItem,
  DatabaseExecuteSqlRequest,
  DatabaseExecuteSqlResponse,
  DatabaseTableDataQuery,
  DatabaseTableDataResponse,
  CreateDatabaseConnectionInput,
  UpdateDatabaseConnectionInput
} from "@space/contracts";
import type { YouTubeAccounts, YouTubeAccountSelection } from "./features/browser-pane/youtube-accounts.js";
export interface GoogleAccountSummary {
  id: string;
  email: string;
  displayName: string | null;
  avatarUrl: string | null;
  isPrimary: boolean;
  browserStatus: GoogleBrowserStatus;
  /** Why the browser state is what it is; only a Google check yields CONNECTED. */
  browserStatusReason?: string;
  browserCheckedAt?: string | null;
  browserConnectedAt?: string | null;
}
/** An Agent File Nous shared to the operator for a while (plan clipboard:RQSrp1EczBbV); the Nous app reads the same rows. */
/** GET /api/admin/server-ops (Nous Settings → Operations, nous_msg:5249d11d); times are ISO. */
export interface ServerOpsUnit { state: "idle" | "running" | "unknown"; result: "success" | "failed" | null; startedAt: string | null; finishedAt: string | null }
export type ServerOpsService = "browser-host" | "pane-hosts";
export interface ServerOpsStatus { managedHere: boolean; queueActive: boolean; cleanDisk: ServerOpsUnit; deployRemotes: ServerOpsUnit & { lines: string[] }; services: Array<{ id: ServerOpsService; state: string }> }
export interface NousSharedFile { shareId: string; artifactId: string; name: string; folder: string | null; mime: string; size: number; note: string | null; sharedAt: string; expiresAt: string }
export type GoogleBrowserStatus = "NOT_CONNECTED" | "CONNECTED" | "REAUTHENTICATION_REQUIRED" | "UNKNOWN";
export interface GoogleBrowserCheckSummary {
  status: GoogleBrowserStatus;
  reason: string;
  checkedAt: string | null;
  connectedAt: string | null;
}
import type { YouTubePlayback } from "./features/browser-pane/youtube-playback.js";
import { learnServerClock } from "./server-clock.js";
import { reportMissingPane } from "./pane-not-found.js";
import type {
  Artifact,
  AgentPaneHistoryItem,
  AgentPaneSession,
  ActivityLogEvent,
  ActivityLogSettings,
  AppDiagnosticsSegmentListQuery,
  AppDiagnosticsSegmentMetadata,
  AppDiagnosticsStatus,
  DeployQueueReport,
  ReleasesReport,
  ReleaseActionResponse,
  AppDiagnosticsVideoLease,
  CollaborationMode,
  AgentRuntimeRegistry,
  AdminOperationRun,
  AdminUserItem,
  AdminUserListResponse,
  UserInvite,
  UserInviteRole,
  RoomShare,
  RoomShareListResponse,
  RoomSharePermission,
  AuditEvent,
  AuthMe,
  AuthUser,
  BrowserEvidenceCapture,
  BrowserEvidenceViewport,
  BrowserBookmarkImportResponse,
  BrowserBookmarkListResponse,
  AcquireBrowserControlInput,
  BrowserCaptureJob,
  BrowserCaptureMetrics,
  BrowserCaptureJobResponse,
  BrowserCaptureSegmentListResponse,
  BrowserCaptureTimelineResponse,
  BrowserControlLease,
  BrowserControlLeaseActionInput,
  BrowserControlLeaseResponse,
  BrowserDiagnosticsResponse,
  BrowserFrame,
  BrowserFrameToken,
  BrowserRuntimeInput,
  BrowserViewportDimensions,
  BrowserHandoffRequestResponse,
  JobApplication,
  JobApplicationCreate,
  JobApplicationStatus,
  JobApplicationUpdate,
  JobApplicationField,
  JobApplyEvent,
  JobApplyMemory,
  JobApplyMemoryCreate,
  JobApplyMemoryQuery,
  JobApplyMemoryUpdate,
  JobApplyReviewDecision,
  JobApplyRunView,
  JobApplyDiscoverRequest,
  JobApplyDiscoverResult,
  JobApplyMailboxInput,
  JobApplyMailCheckResult,
  JobApplyPaneMetadata,
  MailAccountSummary,
  MailComposeInput,
  MailCopilotEvent,
  MailCopilotMemory,
  MailCopilotMemoryCreate,
  MailCopilotMemoryQuery,
  MailCopilotMemoryUpdate,
  MailCopilotPaneMetadata,
  MarketingBookmark,
  MarketingCopilotPaneMetadata,
  MarketingCampaign,
  MarketingEvent,
  MarketingMemory,
  MarketingMetric,
  MarketingPost,
  MarketingRule,
  MarketingRunView,
  FreelanceAccount,
  FreelanceAccountUpdate,
  FreelanceCopilotPaneMetadata,
  FreelanceEvent,
  FreelanceFunnel,
  FreelanceLead,
  FreelanceLeadDecision,
  FreelanceMemory,
  FreelanceMessage,
  FreelanceMessageReviewDecision,
  FreelanceRule,
  FreelanceRunView,
  MailCopilotReviewDecision,
  MailCopilotRunView,
  MailRule,
  MailHabitSender,
  MailActionLogEntry,
  MailCopilotFixRequest,
  MailFixRequestView,
  MailRuleDecision,
  MailCampaign, MailCampaignCheck, MailCampaignPreview, MailCampaignPreviewMail, MailCampaignSend, MailCampaignStats, MailContact, MailList, MailListHealth, MailSender, MailSuppression, MailTrackedMessage,
  MailTemplate, MailTemplateVersion,
  MailRuleProposal,
  MailCopilotView,
  MailCopilotViewInput,
  MailLabel,
  MailThread,
  MailThreadAction,
  MailThreadLabel,
  MailThreadLabels,
  MailThreadsPage,
  JobApplyProfile,
  JobApplyResetResult,
  JobApplyStats,
  JobApplyProfileUpdate,
  BrowserPageListResponse,
  BrowserPageSummary,
  BrowserSessionViewport,
  BrowserStreamMode as ContractBrowserStreamMode,
  BrowserStreamTicketResponse,
  BrowserToolActionResult,
  Capability,
  ClipboardItem,
  ClipboardSource,
  SharedChatMessage,
  SendSharedChatMessageInput,
  CouncilModelsResponse,
  CouncilRun,
  CouncilRunSummary,
  CreateCouncilRunInput,
  NousDecision,
  NousDecisionAnswerInput,
  NousMessage,
  NousTurnFacts,
  NousOperatorRequest,
  NousRequestStatus,
  TaskRunListResponse,
  TaskRunReason,
  TaskRunStatus,
  NousLinkedLoad,
  NousLoad,
  NousLoadRange,
  TokenUsageBreakdown,
  TokenUsagePeriod,
  NousScore,
  NousScoreHistory,
  NousScoreRange,
  NousAttachment,
  NousOverview,
  NousPaneBoard,
  NousPaneBoardAnswerInput,
  NousPaneBoardAnswerResult,
  NousAway,
  NousAwayGrant,
  NousGoal,
  NousGoalEditInput,
  NousGoalsView,
  NousGoalHistoryKind,
  NousProgram,
  NousProgramPage,
  NousContactAddress,
  NousContactCategory,
  NousContactCompany,
  NousContactCompanyView,
  NousContactMessagesPage,
  NousContactsListing,
  NousJobReport,
  NousCryptoReport,
  NousRuleAnswer,
  NousRuleFinding,
  NousRulesView,
  NousLaneLogPage,
  NousLaneStats,
  NousLaneView,
  NousMarketingReport,
  ExampleStoreReport,
  NousGoalHistoryPage,
  NousStandingApproval,
  NousSettings,
  NousProviderOption,
  NousState,
  AuditChainEntry,
  AuditVerifyResponse,
  CreateClipboardItemRequest,
  UpdatePlanProgressRequest,
  CreateTaskItemRequest,
  CreateRoomPanesRequest,
  DeleteRoomAgentFilesResponse,
  DeleteRoomMediaResponse,
  CliSessionCleanupExecuteRequest,
  CliSessionCleanupPreviewResponse,
  CliSessionCleanupResponse,
  CliSessionReapResponse,
  CliLoginResponse,
  CliMaintenanceAuthHandoff,
  CliMaintenanceEvent,
  CliTerminalClientEventInput,
  CliTerminalClientEventResponse,
  CliRuntimeDisablePreview,
  CliVpnConnection,
  CliGlobalEgressStatus,
  CliEgressRouteId,
  CliVpnProfileId,
  CliVpnRoutingStatus,
  CliMaintenanceRequest,
  CliUpdateAllDetection,
  CliUpdateAllRequest,
  CliUpdateAllResult,
  CliRuntimeSettingsResponse,
  AgentToolsCatalogResponse,
  AgentToolAssignment,
  AgentToolLaunchTaskInput,
  AgentToolLaunchTaskResponse,
  ApplyAgentToolsInput,
  ApplyAgentToolsResult,
  UpdateAgentToolAssignmentInput,
  RestartCliRuntimeVpnSessionsResult,
  CliRuntimeRestartSessionsResult,
  CliRuntimeRestartAllResult,
  HarnessMaintenanceRestartResult,
  UpdateHarnessEnabledInput,
  UpdateHarnessEnabledResult,
  CreateCliAccountProfileInput,
  CreateCliAccountProfileResponse,
  CliAccountProfileDetailsResponse,
  CliAccountIdentitiesResponse,
  ListCliAccountProfilesResponse,
  RemoveCliAccountProfileResponse,
  UpdateCliAccountProfileInput,
  UpdateCliAccountProfileResponse,
  CliSessionStats,
  ToolbarModelStats,
  CliTaskHistoryResponse,
  CodexEnvironment,
  AgentSessionHistoryResponse,
  SystemServicesResponse,
  SystemAnalyticsCliSessionsResponse,
  SystemAnalyticsInstallsResponse,
  SystemAnalyticsModelsResponse,
  SystemAnalyticsOverviewResponse,
  SystemAnalyticsProcessesResponse,
  SystemAnalyticsRange,
  SystemAnalyticsTokenRoute,
  SystemAnalyticsResourcesResponse,
  OpencodeBenchResponse,
  CodexHistoryPurgeExecuteRequest,
  CodexHistoryPurgePreviewResponse,
  CodexHistoryPurgeResponse,
  CodexResetCreditAvailability,
  CodexResetCreditRedemptionResponse,
  CodexLbSpeedDefaultsResponse,
  CodexLbSpeedTier,
  GatewayAccount,
  GatewayAccountList,
  GatewayApiKey,
  GatewayApiKeyCreateRequest,
  GatewayApiKeyCreatedResponse,
  GatewayApiKeyList,
  GatewayApiKeyUpdateRequest,
  GatewayRequestLogList,
  GatewayRequestLog,
  GatewayRequestLogFacets,
  GatewayRequestLogFilter,
  GatewayDashboard,
  GatewayDashboardRange,
  GatewayHealth,
  GatewayAccountDetail,
  GatewayAccountUpdateRequest,
  GatewayApiKeyDetail,
  GatewayHeadroomHistory,
  GatewayHeadroomLifetime,
  GatewayHeadroomSession,
  GatewayReport,
  GatewayCompressionStats,
  GatewaySettings,
  GatewaySettingsUpdateRequest,
  GatewayStatus,
  GatewayClaudeApiKeyUse,
  GatewayAnthropicAdminStatus,
  GatewayAnthropicBillingReport,
  NousCloudReport,
  GatewayPoolModels,
  GatewayAzureLimits,
  GatewayFreeLedger,
  CodexUsageAccountList,
  AntigravityUsageAccountList,
  ClaudeUsageAccountList,
  ApiProviderAccountList,
  CodexAppServerHandshakeCheck,
  CodexAppServerStatus,
  CodexAppServerTurnSmokeCheck,
  CodexHistoryResponse,
  CodexHistoryItem,
  CodexThreadResponse,
  CreateMemoryConsolidationInput,
  CreateReleasePreviewInput,
  CreateReleaseRequest,
  CreateMemoryChangeSetInput,
  CreateMemoryNodeChangeSetInput,
  CreateMemoryRollbackInput,
  Event,
  ImportCandidate,
  ImportCandidateDecisionResult,
  ImportSourceKind,
  ImportTargetKind,
  HostMemoryDetails,
  LaunchReadiness,
  McpDiscoverySmokeCheck,
  McpGatewayStatus,
  McpServer,
  McpTool,
  McpToolExecutionResult,
  MemoryEmbeddingSmokeCheck,
  MemoryEntry,
  MemoryChangeKind,
  MemoryChangeSet,
  MemoryChangeSetSummary,
  MemoryCalendarQuery,
  MemoryCalendarRecord,
  MemoryCalendarResponse,
  MemoryChangeStatus,
  MemoryConsolidationCommandResponse,
  MemoryConsolidationDetail,
  MemoryGraphIssue,
  MemoryGraphNode,
  MemoryGraphNodeDetail,
  MemoryGraphNodeType,
  MemoryGraphOverviewPayload,
  MemoryGraphPayload,
  MemoryIssueSeverity,
  MemoryIssueStatus,
  MemoryIssueType,
  PatchMemoryIssueInput,
  MemoryLifecycleStatus,
  MemoryReclaimResponse,
  MemorySearchMode,
  MemorySearchStatus,
  MemoryVectorReadiness,
  Model,
  MovePaneResult,
  ObservabilitySnapshot,
  Pane,
  PermissionMode,
  PaneBrowserSessionResponse,
  PaneCapabilityMatrix,
  PaneCliSessionResponse,
  PaneCliModelSettings,
  PaneCliModelSettingsStatus,
  PaneCliTurnActivityResponse,
  VncPresetListResponse,
  VncTarget,
  PaneCliUploadSource,
  PaneCliUploadResponse,
  PaneCliWebSocketToken,
  Provider,
  ProviderSettings,
  UserSettings,
  ProviderValidationResult,
  CreateProviderInput,
  CreateBrowserCaptureJobRequest,
  CreateBrowserPageInput,
  ResumePaneCliSessionResponse,
  ReleasePreview,
  Room,
  UpdatePaneCliModelSettingsResult,
  UpdateCliRuntimeSettingInput,
  UpdateCliRuntimeSettingResult,
  UpdateCliRuntimeVpnInput,
  UpdateCliRuntimeVpnResult,
  UpdateHarnessVpnResult,
  UpdateCliGlobalEgressResult,
  ReviewCheck,
  ReviewDecision,
  ReviewDiffSummary,
  ReviewRoomState,
  RoomCliActivityResponse,
  RoomPanesResult,
  RoomPaneLayoutResult,
  RoomAgentEvent,
  RoomAgentSession,
  Skill,
  SetupClaimInput,
  SetupClaimResponse,
  SetupConnection,
  SetupConnectionCheckReplay,
  SetupConnectionCheckRun,
  SetupOverview,
  SetupStarterRoomResponse,
  SetupStatus,
  StorageReadiness,
  StreamingCatalogResponse,
  StreamingDisconnectAuthorizationResponse,
  StreamingOAuthProvider,
  StreamingOAuthStartResponse,
  StreamingOverlaySettings,
  StreamingOverlaySnapshot,
  StreamingPlatformAccount,
  StreamingVerifyAccountResponse,
  StreamingBotActivity,
  StreamingBotReviewedMemory,
  StreamingModerationAction,
  CreateStreamingBotMemoryInput,
  UpdateStreamingBotMemoryInput,
  StreamingBotSettings,
  StreamingBotStatus,
  StreamingBotTestInput,
  UpdateStreamingBotSettingsInput,
  SourceControlConnection,
  SourceControlProvider,
  SwarmLock,
  SwarmMessage,
  SwarmReconcile,
  SwarmReconcileDecision,
  SwarmState,
  SwarmTask,
  SwarmTaskRole,
  SwarmTaskStatus,
  TaskItem,
  TaskWorkflow,
  TaskStatus,
  TaskSource,
  TelegramIntegrationStatus,
  TelegramPairingResponse,
  Turn,
  TurnRuntime,
  TurnStartResult,
  UpdateRoomInput,
  UpdatePaneLayoutInput,
  UpdateTelegramIntegrationInput,
  UserLink,
  UserLinkCategory,
  InspectUserLinkResponse,
  CreateUserLinkRequest,
  UpdateUserLinkRequest,
  UpdateProviderInput,
  UpdateProviderSettingsInput,
  UpdateUserSettingsInput,
  UpdateStreamingOverlaySettingsInput,
  VoiceRealtimeSessionRequest,
  VoiceRealtimeSessionResponse,
  VoiceRealtimeHistoryItem,
  VoiceTranscriptionSettings,
  VoiceTranscriptionLanguage,
  VoiceTranscriptionModel,
  VoiceTranscriptionResponse,
  OpenAiModelsResponse,
  WorkerReadiness,
  FileListResponse,
  FileReadResponse,
  FileSearchResponse,
  FileDiskUsageResponse
} from "@space/contracts";
/** A binary file a decision sends (nous/files.ts decisionFiles): the card shows it, its type and size. */
export interface DecisionBinaryFile { name: string; mimeType: string; size: number; preview: "IMAGE" | "VIDEO" | "AUDIO" | "PDF" | "TEXT" | "DOCX" | "NONE" }
/** Which signature goes on each spot: a saved one's id or "drawn" (the `png` drawn now, kept under `label` when `remember`). */
type SignatureChoice = { png?: string; remember?: boolean; label?: string; signatureId?: string; spotSignatures?: string[] };
import { SpaceApiError } from "./runtime/SpaceRuntime.js";
import { reportCoreApiFailure, reportCoreApiSuccess } from "./core-api-state.js";
import { consumeAuthBootstrap, noteSignedInUser } from "./auth-bootstrap-cache.js";
import { noteChatPaneReady, noteServerModules } from "./features/pane-visibility/server-modules.js";
import {
  CLI_RUNTIME_VISIBILITY_EVENT,
  readCliRuntimeVisibilityChange
} from "./cli-runtime-visibility-events.js";

import { gatewayLogFilterParams } from "./features/space-gateway/gateway-log-query.js";
import { clientHeader } from "./client-context.js";

export { SpaceApiError } from "./runtime/SpaceRuntime.js";

export type CodexThreadPresentation = "raw" | "chat";

export interface LivePersonalMemoryItem {
  id: string;
  key: string;
  value: string;
  category?: "core" | "profile" | "preference" | "fact" | "instruction" | "note";
  createdAt: string;
  updatedAt: string;
}

export interface CliMaintenanceReplayPayload {
  run: AdminOperationRun;
  events: CliMaintenanceEvent[];
  authHandoffs: CliMaintenanceAuthHandoff[];
}

export interface CliMaintenanceRecoveryPayload {
  status: "NOOP" | "OPENED" | "FAILED";
  room: Room | null;
  handoffs: CliMaintenanceAuthHandoff[];
  loginPanes: Array<{
    handoffId: string;
    runtimeId: string;
    paneId: string | null;
    status: "OPENED" | "FAILED";
    safeErrorCode: string | null;
  }>;
}

const cliTerminalBrowserClientIdStorageKey = "space.cliTerminal.browserClientId.v1";
const cliTerminalTabLineageIdStorageKey = "space.cliTerminal.tabLineageId.v1";
const cliTerminalControlLeaseHeaderName = "x-space-cli-control-lease-id";
const cliTerminalBrowserClientHeaderName = "x-space-cli-browser-client-id";
const cliTerminalTabLineageHeaderName = "x-space-cli-tab-lineage-id";
const cliTerminalPageClientHeaderName = "x-space-cli-page-client-id";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
let volatileCliTerminalBrowserClientId: string | null = null;
let volatileCliTerminalTabLineageId: string | null = null;
let volatileCliTerminalPageClientId: string | null = null;
const cliTerminalControlLeaseByPane = new Map<string, string>();

function cliTerminalBrowserClientId(): string {
  try {
    const stored = window.localStorage.getItem(cliTerminalBrowserClientIdStorageKey);
    if (stored && uuidPattern.test(stored)) return stored;
    const created = window.crypto.randomUUID();
    window.localStorage.setItem(cliTerminalBrowserClientIdStorageKey, created);
    return created;
  } catch {
    volatileCliTerminalBrowserClientId ??= window.crypto.randomUUID();
    return volatileCliTerminalBrowserClientId;
  }
}

function cliTerminalTabLineageId(): string {
  try {
    const stored = window.sessionStorage.getItem(cliTerminalTabLineageIdStorageKey);
    if (stored && uuidPattern.test(stored)) return stored;
    const created = window.crypto.randomUUID();
    window.sessionStorage.setItem(cliTerminalTabLineageIdStorageKey, created);
    return created;
  } catch {
    volatileCliTerminalTabLineageId ??= window.crypto.randomUUID();
    return volatileCliTerminalTabLineageId;
  }
}

function cliTerminalPageClientId(): string {
  volatileCliTerminalPageClientId ??= window.crypto.randomUUID();
  return volatileCliTerminalPageClientId;
}

function cliTerminalControlHeaders(paneId: string): Record<string, string> | undefined {
  const leaseId = cliTerminalControlLeaseByPane.get(paneId);
  if (!leaseId) return undefined;
  return {
    [cliTerminalControlLeaseHeaderName]: leaseId,
    [cliTerminalBrowserClientHeaderName]: cliTerminalBrowserClientId(),
    [cliTerminalTabLineageHeaderName]: cliTerminalTabLineageId(),
    [cliTerminalPageClientHeaderName]: cliTerminalPageClientId()
  };
}

/** `GET /api/video/tools`: what `space-video-tools-setup.mjs --status` reports (ok, the missing tools, an error). */
export interface VideoToolsStatus { ok?: boolean; missing?: string[]; error?: string; [key: string]: unknown }
/** A CC BY track `POST .../video/music/search` found: the attribution line is what the licence asks for. */
export interface VideoMusicResult { title: string; artist: string | null; url: string; license: string | null; attribution: string }
/** A request with its result assets as the API views them (the asset ids, poster, size, description, credits). */
export interface VideoRequestView {
  request: VideoRequest;
  assets: Array<Pick<VideoAsset, "artifactId" | "thumbnailArtifactId" | "label" | "formatId" | "width" | "height" | "durationSec" | "mimeType" | "kind" | "description" | "madeBy" | "credits" | "parentAssetId" | "createdAt"> & { assetId: string; replacedBy: string | null }>;
}
interface Paginated<T> {
  data: T[];
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
}

interface CsrfPayload {
  csrfToken: string;
  headerName: string;
}

export interface ReadyzPayload {
  ok: boolean;
  apiStartedAt?: string;
  dependencies: {
    store: string;
    runtimeStore: string;
    eventBus: string;
    temporal: string;
    worker: string;
    cliHost: string;
    cliAdminHost: string;
    browserHost: string;
    browserHostBuildCommit: string | null;
    browserHostCaptureMetrics: BrowserCaptureMetrics | null;
    codexTurns: string;
    codexLb: string;
  };
}

export interface HarnessHealth {
  ok: boolean;
  status: number;
  checkedAt: string;
  durationMs: number;
}

export interface AppVersionStatus {
  appRelease: string;
  currentCommit: string | null;
  shortCommit: string | null;
  currentBranch: string | null;
  dirty: boolean;
  athensTag: string | null;
  githubLatest: string | null;
  githubTagUrl: string | null;
  updateAvailable: boolean;
  behindCount: number;
  checkedAt: string | null;
  /** Present only on public installations (run-spaceapp). */
  updateCommand?: string | null;
  /** A Nous Cloud box: its provisioner upgrades it, so no update is ever offered. */
  managed?: boolean;
}

export interface ServiceRestartResponse {
  status: "ACCEPTED";
  scope: "CORE";
  services: ["space-worker.service", "space-api.service", "space-web.service"];
  requestedAt: string;
  cooldownUntil: string;
  apiStartedAt: string;
}

export interface McpPayload {
  data: Capability[];
  gateway: McpGatewayStatus;
  servers: McpServer[];
  tools: McpTool[];
  /** CLI agents' MCP dispatcher backends, from the inventory job; null until it has run. */
  dispatcher?: { backendCount: number; staleIds: string[]; checkedAt: string | null } | null;
  pagination: Paginated<Capability>["pagination"];
}

export interface MemoryPayload extends Paginated<MemoryEntry> {
  search: MemorySearchStatus;
}

export interface MemoryGraphResponse {
  data: MemoryGraphPayload;
  pagination: Paginated<MemoryGraphNode>["pagination"];
}

export interface MemoryGraphOverviewResponse {
  data: MemoryGraphOverviewPayload;
}

export interface MemoryCalendarResponseEnvelope {
  data: MemoryCalendarResponse;
}

export type { MemoryCalendarQuery, MemoryCalendarRecord, MemoryCalendarResponse };

export type MemoryGraphIssuesResponse = Paginated<MemoryGraphIssue>;

export interface MemoryChangeSetListResponse {
  data: MemoryChangeSetSummary[];
  pagination: { page: number; pageSize: number; hasNext: boolean };
  mutationsEnabled: boolean;
}

export type CreateMemoryChangeSetRequest = Omit<CreateMemoryChangeSetInput, "actorUserId">;
export type ReviewMemoryChangeSetRequest =
  | { status: "APPROVED" }
  | { status: "REJECTED"; statusReason: string };

export interface MemoryMutationCommandResponse {
  status: "SCHEDULED" | "ALREADY_SCHEDULED";
  workflowId: string;
  runId: string | null;
}

export interface BrowserStatusPayload {
  enabled: boolean;
  statusReason: string;
  defaultUrl: string;
  checkedAt: string;
}

export type BrowserStreamMode = ContractBrowserStreamMode;
export type BrowserPageSummaryPayload = BrowserPageSummary;
export type BrowserPageListPayload = BrowserPageListResponse;
export type BrowserControlLeasePayload = BrowserControlLease;
export type BrowserControlPayload = BrowserControlLeaseResponse;
export type BrowserCaptureJobPayload = BrowserCaptureJob;
export type BrowserCaptureSegmentListPayload = BrowserCaptureSegmentListResponse;
export type BrowserCaptureTimelinePayload = BrowserCaptureTimelineResponse;
export type BrowserDiagnosticsPayload = BrowserDiagnosticsResponse;

/** `GET /api/artifacts/:id/metadata`: `embedded` holds a PNG's text chunks, `design` its parsed `spaceapp:design` JSON. */
export interface ArtifactMetadataPayload {
  artifact: { id: string; filename: string; mimeType: string; byteSize: number; sha256: string; createdAt: string; roomId: string | null; paneId: string | null; metadata: Record<string, unknown> };
  image: { width: number; height: number } | null;
  embedded: Record<string, string>;
  design: Record<string, unknown> | null;
}

export interface BrowserRecordingManifestPayload {
  durationMs: number;
  intervalMs?: number;
  fps: number;
  frameCount: number;
  startedAt: string;
  finishedAt: string;
}

export interface ConfigurationInspectResult {
  valid: boolean;
  version: string;
  exportedAt: string;
  source: {
    instance: string;
    exportedBy: string;
    appVersion?: string;
  };
  summary: {
    roomsCount: number;
    panesCount: number;
    hasUserSettings: boolean;
    userLinksCount: number;
    clipboardItemsCount: number;
    taskItemsCount: number;
    cliRuntimeSettingsCount: number;
    hasCodexCliModeDefaults: boolean;
    providersCount: number;
    apiKeysCount?: number;
    credentialsCount?: number;
  };
  secrets: {
    encrypted: boolean;
    plaintextApiKeys: boolean;
    cliAuthRuntimes: string[];
  };
  /** What this host lacks for the backup (folders, CLIs, account profiles, provider endpoints). */
  warnings: string[];
  missingProjectRoots: string[];
  rooms: Array<{
    id: string;
    name: string;
    order: number;
    panesCount: number;
  }>;
}

export interface ConfigurationCliLogin {
  runtimeId: string;
  displayName: string;
  exportable: boolean;
  loggedIn: boolean;
  rotatesRefreshToken: boolean;
}

export type BrowserInputPayload = BrowserRuntimeInput;

export interface CliClipboardDebugReportInput {
  paneId: string;
  severity: "info" | "good" | "bad";
  title: string;
  detail: string;
  trace: Array<{
    severity: "info" | "good" | "bad";
    title: string;
    detail: string;
    at: string;
  }>;
  sessionId?: string | null;
  url?: string | null;
  userAgent?: string | null;
  activeElement?: string | null;
  documentHasFocus?: boolean;
  visibilityState?: string | null;
  clipboardApi?: {
    read: boolean;
    readText: boolean;
    write: boolean;
    writeText: boolean;
  };
}

let csrfToken: string | null = null;
let csrfHeaderName = "x-space-csrf-token";

export function eventStreamUrl(query?: { roomId?: string; replayLimit?: number; afterId?: string }): string {
  const params = new URLSearchParams();
  if (query?.roomId) params.set("roomId", query.roomId);
  if (query?.replayLimit !== undefined) params.set("replayLimit", String(query.replayLimit));
  if (query?.afterId) params.set("afterId", query.afterId);
  const suffix = params.toString();
  return `/api/events/stream${suffix ? `?${suffix}` : ""}`;
}

interface ApiErrorPayload {
  error: {
    code?: string;
    message: string;
    requestId?: string;
    details?: unknown;
  };
}

function isApiErrorPayload(payload: unknown): payload is ApiErrorPayload {
  return (
    typeof payload === "object" &&
    payload !== null &&
    "error" in payload &&
    typeof (payload as { error?: { message?: unknown } }).error?.message === "string"
  );
}

function formatApiError(payload: unknown, fallback: string): string {
  if (!isApiErrorPayload(payload)) {
    return fallback;
  }
  return payload.error.code ? `${payload.error.code}: ${payload.error.message}` : payload.error.message;
}

function isUnsafeRequest(url: string, init?: RequestInit): boolean {
  const method = (init?.method ?? "GET").toUpperCase();
  return !["GET", "HEAD", "OPTIONS"].includes(method) &&
    url !== "/api/auth/login" &&
    url !== "/api/auth/password-reset/request" && url !== "/api/auth/password-reset/complete" &&
    url !== "/api/auth/google/credential" &&
    url !== "/api/setup/claim";
}

function isFormDataBody(body: BodyInit | null | undefined): body is FormData {
  return typeof FormData !== "undefined" && body instanceof FormData;
}

function looksLikeJsonPayload(raw: string): boolean {
  const trimmed = raw.trim();
  return trimmed.startsWith("{") || trimmed.startsWith("[");
}

async function readResponsePayload(response: Response): Promise<unknown> {
  if (typeof response.text !== "function") {
    if (typeof response.json === "function") {
      return response.json();
    }
    return null;
  }
  const raw = await response.text();
  if (!raw) return null;
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (contentType.includes("application/json") || looksLikeJsonPayload(raw)) {
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      return raw;
    }
  }
  return raw;
}

function formatHttpFailure(status: number, payload: unknown): string {
  if (isApiErrorPayload(payload)) {
    return formatApiError(payload, `Request failed: ${status}`);
  }
  if (status === 413) {
    return "UPLOAD_TOO_LARGE: Request exceeded the live proxy or API upload size limit.";
  }
  if (typeof payload === "object" && payload !== null) {
    if ("error" in payload && typeof (payload as { error: unknown }).error === "string") {
      return (payload as { error: string }).error;
    }
    if ("message" in payload && typeof (payload as { message: unknown }).message === "string") {
      return (payload as { message: string }).message;
    }
  }
  if (typeof payload === "string") {
    const compact = payload.replace(/\s+/g, " ").trim();
    if (compact.startsWith("<!doctype html") || compact.startsWith("<html")) {
      return `Request failed: ${status} (received HTML error page from the proxy or web server).`;
    }
    if (compact.length > 0) {
      return `Request failed: ${status} (${compact.slice(0, 180)})`;
    }
  }
  return `Request failed: ${status}`;
}

function isAbortError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "name" in error && error.name === "AbortError";
}

function upstreamTransportError(error: unknown): SpaceApiError | unknown {
  if (isAbortError(error)) return error;
  return new SpaceApiError("UPSTREAM_UNAVAILABLE: Space API request failed before a response.", {
    code: "UPSTREAM_UNAVAILABLE",
    status: 0
  });
}

async function fetchCsrfToken(): Promise<string> {
  const requestStartedAt = Date.now();
  let response: Response;
  try {
    response = await fetch("/api/auth/csrf", { credentials: "include" });
  } catch (error) {
    // An abort (client timeout, caller cancel) says nothing about Space: a route still working for 40 s is no restart (nous_msg:ea2ef8e2).
    if (!isAbortError(error)) reportCoreApiFailure(requestStartedAt);
    throw upstreamTransportError(error);
  }
  const payload = await readResponsePayload(response);
  reportCoreApiResponse(response, payload, requestStartedAt);
  if (!response.ok) {
    throw new SpaceApiError(formatHttpFailure(response.status, payload), { status: response.status });
  }
  const parsed = payload as CsrfPayload;
  csrfHeaderName = parsed.headerName;
  csrfToken = parsed.csrfToken;
  return parsed.csrfToken;
}

function reportCoreApiResponse(response: Response, payload: unknown, requestStartedAt: number) {
  // Any answer under 500 (a 404 for a gone room, a 429) came from the API itself: Space is up, so the notice goes (nous_msg:ea2ef8e2).
  // The API's own JSON error at 5xx (a 502 for Google, the VPN broker or a file search timing out) is an answer too: only the web
  // proxy's UPSTREAM_UNAVAILABLE or a front proxy's non-API 502 page means Space is away (goal 401b115b, desktop 0.1.29).
  const apiAnswered = isApiErrorPayload(payload) && payload.error.code !== "UPSTREAM_UNAVAILABLE";
  if (response.status < 500 || apiAnswered) {
    reportCoreApiSuccess();
    return;
  }
  if (response.status === 502 || isApiErrorPayload(payload)) {
    reportCoreApiFailure(requestStartedAt);
  }
}

/** Per item: when it was added and last changed, and how many successful fills used it. */
export interface VaultItemStats { addedAt: string; changedAt: string; uses: number; lastUsedAt: string | null }

export interface VaultStateResponse {
  ownerUserId: string;
  enrolled: boolean;
  brokerAvailable: boolean;
  /** The dock's switch: agents and Nous may use the Vault. */
  agentAccess: boolean;
  /** Items the current delegation hands to them. */
  delegatedItems: number;
  /** Logins waiting in the inbox until this dock is unlocked. */
  pendingItems?: number;
  vault: { vaultId: string; epoch: number; delegationGeneration: number; kdf: VaultKdfParams; unlockKeyVersion: number; hasRecovery: boolean; auditSeq: number } | null;
}

/** The CSRF and client headers a write needs, for uploads sent outside request() (Uppy in the Files pane). */
async function writeRequestHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { [csrfHeaderName]: csrfToken ?? (await singleFlightRequest("csrf", fetchCsrfToken)) };
  const client = clientHeader();
  if (client) headers["X-Space-Client"] = client;
  return headers;
}

/** An agent made from one prompt, as GET /api/custom-agents returns it (apps/api/src/custom-agents/repository.ts). */
export interface CustomAgentView {
  id: string; prompt: string; status: "QUESTIONS" | "DRAFT" | "APPROVED"; questions: string[]; paneIds: string[]; updatedAt: string;
  spec: { name: string; persona: string; runtime: string; model: string | null; skills: string[]; tools: string[]; autonomy: "ASSIST" | "RULES" };
}

export interface PublicSiteView { id: string; slug: string; url: string; title: string; status: "PENDING" | "LIVE" | "EXPIRED" | "DELETED"; fileCount: number; byteSize: number;
  expiresAt: string; createdAt: string; publishedAt: string | null }

export const SESSION_COOKIE_REFUSED_MESSAGE = "Signed in, but this browser did not keep the session cookie, so the next page would ask you to sign in again. Allow cookies for this site (Safari: Settings > Privacy), open Space at the exact address the installer printed, or use another browser.";

/** A sign-in the browser did not store (cookie refused) would silently reload the login form; say why instead. */
async function confirmSessionKept<T>(result: T): Promise<T> {
  const me = await request<AuthMe>("/api/auth/me");
  if (!me.isAuthenticated) throw new Error(SESSION_COOKIE_REFUSED_MESSAGE);
  return result;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    ...((init?.headers as Record<string, string> | undefined) ?? {})
  };
  const hasContentType = Object.keys(headers).some((header) => header.toLowerCase() === "content-type");
  if (init?.body !== undefined && !hasContentType && !isFormDataBody(init.body as BodyInit)) {
    headers["Content-Type"] = "application/json";
  }
  if (isUnsafeRequest(url, init)) {
    // Start-up's first writes arrive together: one token read serves them all (10/11: three reads in one start-up).
    headers[csrfHeaderName] = csrfToken ?? (await singleFlightRequest("csrf", fetchCsrfToken));
    // Where the operator writes from (plan clipboard:4TXfIZzj8ITW): it only describes, the server decides from the session and UA first.
    const client = clientHeader();
    if (client) headers["X-Space-Client"] = client;
  }

  const requestStartedAt = Date.now();
  let response: Response;
  try {
    response = await fetch(url, {
      credentials: "include",
      ...init,
      headers,
    });
  } catch (error) {
    // An abort (client timeout, caller cancel) says nothing about Space: a route still working for 40 s is no restart (nous_msg:ea2ef8e2).
    if (!isAbortError(error)) reportCoreApiFailure(requestStartedAt);
    throw upstreamTransportError(error);
  }
  learnServerClock(response);

  const payload = await readResponsePayload(response);
  reportCoreApiResponse(response, payload, requestStartedAt);
  if (response.status === 401 || response.status === 403) {
    csrfToken = null;
    resetCliRuntimeSettingsCache();
  }
  if (!response.ok) {
    if (isApiErrorPayload(payload)) {
      reportMissingPane(url, response.status, payload.error.message);
      throw new SpaceApiError(formatApiError(payload, `Request failed: ${response.status}`), {
        code: payload.error.code,
        status: response.status,
        requestId: payload.error.requestId,
        details: payload.error.details
      });
    }
    throw new SpaceApiError(formatHttpFailure(response.status, payload), { status: response.status });
  }
  return payload as T;
}

async function requestWithTimeout<T>(url: string, timeoutMs: number, timeoutMessage: string): Promise<T> {
  const controller = new AbortController();
  const timeoutId = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await request<T>(url, { signal: controller.signal });
  } catch (error) {
    if (isAbortError(error)) {
      throw new SpaceApiError(timeoutMessage, { code: "REQUEST_TIMEOUT", status: 0 });
    }
    throw error;
  } finally {
    globalThis.clearTimeout(timeoutId);
  }
}

/** A Control MCP JSON-RPC reply: its result shape differs per tool and live-session.ts reads it dynamically. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- one named escape hatch instead of four inline `any`s
export type ControlMcpReply = any;

/** Control MCP calls retry once after 1 s while the upstream is briefly unavailable. */
async function retryOnceIfUpstreamUnavailable<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    const err = error as { code?: unknown; status?: unknown; message?: unknown } | null | undefined;
    if (err?.code === "UPSTREAM_UNAVAILABLE" || err?.status === 502 || err?.status === 503 || String(err?.message).includes("UPSTREAM_UNAVAILABLE")) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return await call();
    }
    throw error;
  }
}

const cliRuntimeRegistryStorageKey = "space.cliRuntimeRegistry.cache.v1";
const cliRuntimeRegistryCacheTtlMs = 10_000;
const cliRuntimeRegistryStaleTtlMs = 120 * 60_000;
const cliRuntimeRegistryRequestTimeoutMs = 8_000;

function readStoredCliRuntimeRegistry(): AgentRuntimeRegistry | null {
  try {
    if (typeof window === "undefined") return null;
    const raw = window.localStorage?.getItem(cliRuntimeRegistryStorageKey)
      ?? window.sessionStorage?.getItem(cliRuntimeRegistryStorageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AgentRuntimeRegistry;
    if (parsed && Array.isArray(parsed.data) && parsed.data.length > 0) {
      return parsed;
    }
  } catch {
    // Ignore storage parse error
  }
  return null;
}

function writeStoredCliRuntimeRegistry(registry: AgentRuntimeRegistry): void {
  try {
    if (typeof window === "undefined") return;
    const payload = JSON.stringify(registry);
    window.localStorage?.setItem(cliRuntimeRegistryStorageKey, payload);
  } catch {
    // Session or private mode storage quota fallback.
  }
}

const initialStoredCliRegistry = readStoredCliRuntimeRegistry();
let cliRuntimeRegistryCache: { value: AgentRuntimeRegistry; expiresAt: number; staleUntil: number } | null =
  initialStoredCliRegistry
    ? {
        value: initialStoredCliRegistry,
        // Already expired: the first read still answers from storage but refreshes it, so a login or key added
        // since the last visit shows up (a fresh window here kept the stored state on every reload).
        expiresAt: 0,
        staleUntil: Date.now() + cliRuntimeRegistryStaleTtlMs
      }
    : null;
let cliRuntimeRegistryFlight: Promise<AgentRuntimeRegistry> | null = null;

function startCliRuntimeRegistryFlight(): Promise<AgentRuntimeRegistry> {
  if (cliRuntimeRegistryFlight) return cliRuntimeRegistryFlight;
  cliRuntimeRegistryFlight = requestWithTimeout<AgentRuntimeRegistry>(
    "/api/cli/runtimes",
    cliRuntimeRegistryRequestTimeoutMs,
    "CLI runtimes request timed out. Please retry."
  )
    .then((value) => {
      const fetchedAt = Date.now();
      cliRuntimeRegistryCache = {
        value,
        expiresAt: fetchedAt + cliRuntimeRegistryCacheTtlMs,
        staleUntil: fetchedAt + cliRuntimeRegistryStaleTtlMs
      };
      writeStoredCliRuntimeRegistry(value);
      return value;
    })
    .finally(() => {
      cliRuntimeRegistryFlight = null;
    });
  return cliRuntimeRegistryFlight;
}

function loadCliRuntimes(options: { allowStale?: boolean } = {}): Promise<AgentRuntimeRegistry> {
  const now = Date.now();
  if (cliRuntimeRegistryCache && now < cliRuntimeRegistryCache.expiresAt) {
    return Promise.resolve(cliRuntimeRegistryCache.value);
  }
  const flight = startCliRuntimeRegistryFlight();
  if (options.allowStale && cliRuntimeRegistryCache && now < cliRuntimeRegistryCache.staleUntil) {
    void flight.catch(() => undefined);
    return Promise.resolve(cliRuntimeRegistryCache.value);
  }
  return flight;
}

function warmCliRuntimes(): void {
  if (cliRuntimeRegistryCache || cliRuntimeRegistryFlight) return;
  void startCliRuntimeRegistryFlight().catch(() => undefined);
}

function cliRuntimesSnapshot(): AgentRuntimeRegistry | null {
  return cliRuntimeRegistryCache?.value ?? null;
}

function applyCliRuntimeVisibility(detail?: { runtimeId?: string; enabled?: boolean }): void {
  if (cliRuntimeRegistryCache) {
    cliRuntimeRegistryCache.expiresAt = 0;
    cliRuntimeRegistryCache.staleUntil = 0;
    if (detail?.runtimeId && detail.enabled === false && Array.isArray(cliRuntimeRegistryCache.value?.data)) {
      cliRuntimeRegistryCache.value = {
        ...cliRuntimeRegistryCache.value,
        data: cliRuntimeRegistryCache.value.data.filter((runtime) => runtime.id !== detail.runtimeId)
      };
      writeStoredCliRuntimeRegistry(cliRuntimeRegistryCache.value);
    }
  }
  if (!detail || detail.enabled !== false) {
    try {
      if (typeof window !== "undefined") {
        window.localStorage?.removeItem(cliRuntimeRegistryStorageKey);
        window.sessionStorage?.removeItem(cliRuntimeRegistryStorageKey);
      }
    } catch {
      // Ignore storage errors
    }
  }
  void startCliRuntimeRegistryFlight().catch(() => undefined);
}

function invalidateCliRuntimes(change?: { runtimeId?: string; enabled?: boolean }): void {
  if (change?.runtimeId && change.enabled !== undefined) {
    applyCliRuntimeVisibility(change);
    return;
  }
  if (cliRuntimeRegistryCache) {
    cliRuntimeRegistryCache.expiresAt = 0;
    cliRuntimeRegistryCache.staleUntil = 0;
  }
  try {
    if (typeof window !== "undefined") {
      window.localStorage?.removeItem(cliRuntimeRegistryStorageKey);
      window.sessionStorage?.removeItem(cliRuntimeRegistryStorageKey);
    }
  } catch {
    // Ignore storage errors
  }
}

if (typeof window !== "undefined") {
  window.addEventListener(CLI_RUNTIME_VISIBILITY_EVENT, (event: globalThis.Event) => {
    const change = readCliRuntimeVisibilityChange(event);
    if (!change) return;
    applyCliRuntimeVisibility(change);
  });
}

const cliRuntimeSettingsCacheTtlMs = 10_000;
const cliRuntimeSettingsRequestTimeoutMs = 8_000;
let cliRuntimeSettingsCache: { value: CliRuntimeSettingsResponse; expiresAt: number } | null = null;
let cliRuntimeSettingsFlight: Promise<CliRuntimeSettingsResponse> | null = null;
let cliRuntimeSettingsCacheGeneration = 0;

function startCliRuntimeSettingsFlight(): Promise<CliRuntimeSettingsResponse> {
  if (cliRuntimeSettingsFlight) return cliRuntimeSettingsFlight;
  const generation = cliRuntimeSettingsCacheGeneration;
  const flight = requestWithTimeout<CliRuntimeSettingsResponse>(
    "/api/cli/runtime-settings",
    cliRuntimeSettingsRequestTimeoutMs,
    "CLI runtime settings request timed out. Please retry."
  )
    .then((value) => {
      if (generation === cliRuntimeSettingsCacheGeneration) {
        cliRuntimeSettingsCache = {
          value,
          expiresAt: Date.now() + cliRuntimeSettingsCacheTtlMs
        };
      }
      return value;
    })
    .finally(() => {
      if (cliRuntimeSettingsFlight === flight) cliRuntimeSettingsFlight = null;
    });
  cliRuntimeSettingsFlight = flight;
  return flight;
}

function loadCliRuntimeSettings(options: { forceRefresh?: boolean } = {}): Promise<CliRuntimeSettingsResponse> {
  if (
    !options.forceRefresh
    && cliRuntimeSettingsCache
    && Date.now() < cliRuntimeSettingsCache.expiresAt
  ) {
    return Promise.resolve(cliRuntimeSettingsCache.value);
  }
  return startCliRuntimeSettingsFlight();
}

function warmCliRuntimeSettings(): void {
  if (
    cliRuntimeSettingsFlight
    || (cliRuntimeSettingsCache && Date.now() < cliRuntimeSettingsCache.expiresAt)
  ) return;
  void startCliRuntimeSettingsFlight().catch(() => undefined);
}

function cliRuntimeSettingsSnapshot(): CliRuntimeSettingsResponse | null {
  return cliRuntimeSettingsCache?.value ?? null;
}

function invalidateCliRuntimeSettings(): void {
  cliRuntimeSettingsCacheGeneration += 1;
  if (cliRuntimeSettingsCache) cliRuntimeSettingsCache.expiresAt = 0;
  cliRuntimeSettingsFlight = null;
}

function resetCliRuntimeSettingsCache(): void {
  cliRuntimeSettingsCacheGeneration += 1;
  cliRuntimeSettingsCache = null;
  cliRuntimeSettingsFlight = null;
}

const activeCliSessionFlights = new Map<string, Promise<PaneCliSessionResponse | null>>();

function activeCliSessionFlightKey(
  paneId: string,
  includeTranscript: boolean,
  compactTranscript: boolean
): string {
  return `${paneId}\u0000${includeTranscript ? "1" : "0"}\u0000${compactTranscript ? "c" : "f"}`;
}

function loadActiveCliSession(
  paneId: string,
  options: { includeTranscript?: boolean; compactTranscript?: boolean } = {}
): Promise<PaneCliSessionResponse | null> {
  // Optimistic panes exist only in the client until createRoomPanes returns.
  if (paneId.startsWith("pane:optimistic-")) return Promise.resolve(null);
  const includeTranscript = options.includeTranscript !== false;
  const compactTranscript = options.compactTranscript === true;
  const key = activeCliSessionFlightKey(paneId, includeTranscript, compactTranscript);
  const existing = activeCliSessionFlights.get(key);
  if (existing) return existing;
  const params = new URLSearchParams();
  if (!includeTranscript) params.set("includeTranscript", "false");
  if (compactTranscript) params.set("compactTranscript", "true");
  const query = params.toString();
  const flight = requestWithTimeout<PaneCliSessionResponse | null>(
    `/api/panes/${encodeURIComponent(paneId)}/cli/session${query ? `?${query}` : ""}`,
    8_000,
    "Active CLI session request timed out."
  ).finally(() => {
    if (activeCliSessionFlights.get(key) === flight) activeCliSessionFlights.delete(key);
  });
  activeCliSessionFlights.set(key, flight);
  return flight;
}

function clearActiveCliSessionFlight(paneId: string): void {
  for (const key of activeCliSessionFlights.keys()) {
    if (key.startsWith(`${paneId}\u0000`)) {
      activeCliSessionFlights.delete(key);
    }
  }
}

function createDeduplicatedFlight<T>(fetcher: () => Promise<T>, ttlMs = 15_000) {
  let cache: { value: T; expiresAt: number } | null = null;
  let flight: Promise<T> | null = null;

  return (force = false): Promise<T> => {
    if (!force && cache && Date.now() < cache.expiresAt) {
      return Promise.resolve(cache.value);
    }
    if (flight) return flight;
    flight = fetcher()
      .then((val) => {
        cache = { value: val, expiresAt: Date.now() + ttlMs };
        return val;
      })
      .finally(() => {
        flight = null;
      });
    return flight;
  };
}

// UTC day of the last active report; the API sends at most one active event per UTC day anyway.
let installActivityDay = "";

function createKeyedDeduplicatedFlight<T>(fetcher: (key: string) => Promise<T>, ttlMs = 15_000) {
  const caches = new Map<string, { value: T; expiresAt: number }>();
  const flights = new Map<string, Promise<T>>();

  return {
    load(key: string, force = false): Promise<T> {
      if (!force) {
        const cached = caches.get(key);
        if (cached && Date.now() < cached.expiresAt) return Promise.resolve(cached.value);
      }
      const active = flights.get(key);
      if (active) return active;
      const flight = fetcher(key)
        .then((value) => {
          caches.set(key, { value, expiresAt: Date.now() + ttlMs });
          return value;
        })
        .finally(() => {
          if (flights.get(key) === flight) flights.delete(key);
        });
      flights.set(key, flight);
      return flight;
    },
    invalidate(key?: string): void {
      if (key === undefined) caches.clear();
      else caches.delete(key);
    }
  };
}

const fetchCodexEnvironment = createDeduplicatedFlight(() => request<CodexEnvironment>("/api/codex/environment").then(noteChatPaneReady), 15_000);
const fetchToolbarUsageAccounts = createDeduplicatedFlight(() => request<CodexUsageAccountList>("/api/admin/codex-usage-accounts"), 15_000);
const fetchToolbarAntigravityUsageAccounts = createDeduplicatedFlight(() => request<AntigravityUsageAccountList>("/api/admin/antigravity-usage-accounts"), 15_000);
const fetchToolbarClaudeUsageAccounts = createDeduplicatedFlight(() => request<ClaudeUsageAccountList>("/api/admin/claude-usage-accounts"), 15_000);
const fetchToolbarApiProviderAccounts = createDeduplicatedFlight(() => request<ApiProviderAccountList>("/api/admin/api-provider-accounts"), 15_000);
const fetchToolbarCliSessions = createDeduplicatedFlight(() => request<CliSessionStats>("/api/admin/cli-sessions"), 10_000);
/** `/api/toolbar/status` (toolbar-status-routes.ts): the toolbar's ADMIN reads in one call, a part its route failed is null. */
export type ToolbarStatus = {
  health: SystemHealthSnapshot | null; sessions: CliSessionStats | null; models: SystemAnalyticsModelsResponse | null;
  accounts: CodexUsageAccountList | null; claudeAccounts: ClaudeUsageAccountList | null; antigravityAccounts: AntigravityUsageAccountList | null;
  apiProviderAccounts: ApiProviderAccountList | null; environment: CodexEnvironment | null; runtimeSettings: CliRuntimeSettingsResponse | null;
};
// PROBLEMS Π3 18/12: App and System Health each read it every 30 s; within 25 s they share one call. The query names the tags of the
// parts held; the answer leaves those out when unchanged, and the held copy fills them in.
let toolbarStatusHeld: { status: Partial<ToolbarStatus>; tags: Record<string, string> } = { status: {}, tags: {} };
const fetchToolbarStatus = createDeduplicatedFlight(() => {
  const query = new URLSearchParams(toolbarStatusHeld.tags).toString();
  return request<Partial<ToolbarStatus> & { tags?: Record<string, string> }>(`/api/toolbar/status${query ? `?${query}` : ""}`).then(({ tags, ...fresh }) => {
    const status = { ...toolbarStatusHeld.status, ...fresh } as ToolbarStatus;
    toolbarStatusHeld = { status, tags: tags ?? {} };
    if (status.environment) noteChatPaneReady(status.environment);
    return status;
  });
}, 25_000);
const fetchCliAccountProfiles = createKeyedDeduplicatedFlight(
  (runtimeId) => request<ListCliAccountProfilesResponse>(`/api/cli/runtimes/${encodeURIComponent(runtimeId)}/account-profiles`),
  15_000
);

if (typeof window !== "undefined") {
  window.addEventListener("space:cli-account-profiles-change", () => fetchCliAccountProfiles.invalidate());
}

/** Settings → Transfer (apps/api/src/transfer-service.ts): codes, counts and times, never a key or a command. */
export type TransferAction = "keys" | "manifest" | "sync" | "cutover" | "rollback";
export type TransferJob = { action: TransferAction; dryRun: boolean; startedAt: string; endedAt: string | null; result: unknown; error: string | null };
export type TransferStatus = {
  pairingCode: string | null;
  target: { pairingCode: string; pairedAt: string | null } | null;
  commands: { apply: boolean; switch: boolean };
  state: { head: string | null; tables: number; files: number; cutoverAt: string | null; rollbackDryRun: string | null } | null;
  job: TransferJob | null;
};

export const api = {
  healthPing: (path = "/healthz") => request<{ ok: boolean }>(path, { cache: "no-store" }),
  systemHealth: (userView = false) => request<SystemHealthSnapshot>(userView ? "/api/system-health" : "/api/admin/system-analytics/health", { cache: "no-cache" }),
  systemHealthHistory: (range: SystemHealthRange) => request<SystemHealthHistory>(`/api/admin/system-analytics/health/history?range=${encodeURIComponent(range)}`),
  systemTopology: () => request<SystemTopologySnapshot>("/api/admin/system-analytics/topology", { cache: "no-store" }),
  readyz: () => request<ReadyzPayload>("/readyz"),
  ensureProject: (input: { name?: string; path?: string }) =>
    request<{ ok: boolean; path: string; name: string }>("/api/projects/ensure", { method: "POST", body: JSON.stringify(input) }),
  appVersion: () => request<AppVersionStatus>("/api/app/version"),
  reportClientError: (report: ClientErrorReport) =>
    request<null>("/api/client-errors", { method: "POST", body: JSON.stringify(report) }),
  // The API forwards this only in public installations whose owner turned telemetry on, at most once a day.
  // A tab left open overnight reports again when the owner comes back to it on a new UTC day (Day-2 retention).
  reportInstallActivity: (): Promise<null> => {
    const day = new Date().toISOString().slice(0, 10);
    if (installActivityDay === day) return Promise.resolve(null);
    if (!installActivityDay) document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") void api.reportInstallActivity();
    });
    installActivityDay = day;
    return request<null>("/api/telemetry/active", { method: "POST", body: JSON.stringify({
      screen: `${window.screen.width}x${window.screen.height}`,
      dpr: String(Math.round(window.devicePixelRatio * 100) / 100),
      lang: navigator.language.split("-").slice(0, 2).join("-")
    }) }).catch(() => null);
  },
  harnessHealth: () => singleFlightRequest("harness-health", () => request<HarnessHealth>("/api/harness/healthz")),
  harnessUrl: "/api/harness/",
  eventStreamUrl,
  me: () => Promise.resolve(consumeAuthBootstrap() ?? request<AuthMe>("/api/auth/me")).then(noteServerModules).then(noteSignedInUser),
  setupStatus: () => request<SetupStatus>("/api/setup/status"),
  claimSetup: (input: SetupClaimInput) =>
    request<SetupClaimResponse>("/api/setup/claim", {
      method: "POST",
      body: JSON.stringify(input)
    }).then(confirmSessionKept).then(noteServerModules).then(noteSignedInUser),
  setupOverview: () => request<SetupOverview>("/api/setup/overview"),
  askSetupAssistant: (question: string, signal?: AbortSignal) => request<{ available: boolean; modelId: string | null; message: string }>("/api/setup/assistant", { method: "POST", body: JSON.stringify({ question }), signal }),
  beginSetupCaptureCheck: (draftRevision: number) => request<{ checkId: string; colors: string[] }>("/api/setup/capture/checks", { method: "POST", body: JSON.stringify({ draftRevision }) }),
  beginSetupClientRuntimeCheck: (featureId: SetupClientRuntimeFeatureId, draftRevision: number, signal?: AbortSignal) => request<SetupClientRuntimeChallenge>("/api/setup/client-runtime/checks", { method: "POST", signal, body: JSON.stringify({ featureId, draftRevision }) }),
  completeSetupClientRuntimeCheck: (checkId: string, observation: SetupClientRuntimeObservation, signal?: AbortSignal) => request<{ verified: boolean }>(`/api/setup/client-runtime/checks/${encodeURIComponent(checkId)}/complete`, { method: "POST", signal, body: JSON.stringify(observation) }),
  cancelSetupClientRuntimeCheck: async (checkId: string) => { await request(`/api/setup/client-runtime/checks/${encodeURIComponent(checkId)}`, { method: "DELETE" }); },
  completeSetupCaptureCheck: (checkId: string, rgba: string) => request<{ verified: boolean }>(`/api/setup/capture/checks/${encodeURIComponent(checkId)}/complete`, { method: "POST", body: JSON.stringify({ rgba }) }),
  cancelSetupCaptureCheck: async (checkId: string) => { await request(`/api/setup/capture/checks/${encodeURIComponent(checkId)}`, { method: "DELETE" }); },
  getSetupServiceChoices: (featureId: SetupFeatureId) => request<{ choices: Array<{ id: string; label: string }> }>(`/api/setup/services/${encodeURIComponent(featureId)}/choices`),
  checkSetupService: (featureId: SetupFeatureId, draftRevision: number, choiceId: string) => request<{ verified: boolean }>(`/api/setup/services/${encodeURIComponent(featureId)}/check`, { method: "POST", body: JSON.stringify({ draftRevision, choiceId }) }),
  getSetupVoiceProviders: () => request<{ providers: SetupVoiceProvider[] }>("/api/setup/voice/providers"),
  saveSetupVoiceCredential: (input: Record<string, string>) => request<{ configured: boolean; credentialRef: string }>("/api/setup/voice/credentials", { method: "POST", body: JSON.stringify(input) }),
  startSetupVoiceCheck: (draftRevision: number) => request<{ checkId: string; websocketUrl: string; sampleRate: 16000 }>("/api/setup/voice/checks", { method: "POST", body: JSON.stringify({ draftRevision }) }),
  getSetupCatalog: () => request<{ protocolVersion: 2; catalogVersion: string; features: Array<SetupFeature & { availability: SetupAvailability; reasonCode: string | null }> }>("/api/setup/catalog"),
  getSetupFreeModels: () => request<{ selectedModelId: string | null; checkedAt: string | null; models: Array<{ id: string; anonymousAvailable: boolean; setupPassed: number; latencyMs: number }>; selectable?: boolean }>("/api/setup/free-models"),
  selectSetupFreeModel: (modelId: string | null) => request<{ modelId: string | null; verified: boolean }>("/api/setup/free-model", { method: "POST", body: JSON.stringify({ modelId }) }),
  getSetupFreeModel: () => request<{ choice: "AUTO_BEST_FREE"; modelId: string | null; verified: boolean }>("/api/setup/free-model"),
  getSetupDraft: () => request<SetupDraft | (Pick<SetupDraft, "ownerId" | "protocolVersion" | "persona" | "level" | "requestedFeatureIds" | "connectionChoices" | "catalogVersion"> & { id: null; revision: null })>("/api/setup/draft"),
  saveSetupDraft: (input: Pick<SetupDraft, "persona" | "level" | "requestedFeatureIds" | "connectionChoices"> & { expectedRevision: number | null }) =>
    request<SetupDraft>("/api/setup/draft", { method: "PUT", body: JSON.stringify(input) }),
  createSetupPlan: (draftRevision: number) =>
    request<SetupPlan>("/api/setup/plan", { method: "POST", body: JSON.stringify({ draftRevision }) }),
  startSetupRun: (plan: Pick<SetupPlan, "id" | "planDigest">, idempotencyKey: string) =>
    request<SetupRun>("/api/setup/runs", { method: "POST", body: JSON.stringify({ planId: plan.id, planDigest: plan.planDigest, idempotencyKey }) }),
  getSetupRun: (runId: string) => request<{ run: SetupRun; plan: SetupPlan; tasks: SetupTask[]; receipts: SetupReadinessReceipt[] }>(`/api/setup/runs/${encodeURIComponent(runId)}`),
  getCurrentSetup: () => request<{ run: SetupRun | null; plan: SetupPlan | null; completedRunId: string | null; tasks: SetupTask[]; receipts: SetupReadinessReceipt[] }>("/api/setup/current"),
  getSetupRunEvents: (runId: string, after = 0) => request<{ events: SetupExecutionEvent[] }>(`/api/setup/runs/${encodeURIComponent(runId)}/events?after=${after}`),
  retrySetupRun: (runId: string, taskIds: string[], expectedRunRevision: number) =>
    request<{ run: SetupRun }>(`/api/setup/runs/${encodeURIComponent(runId)}/retry`, { method: "POST", body: JSON.stringify({ taskIds, expectedRunRevision }) }),
  pauseSetupRun: (runId: string) =>
    request<{ run: SetupRun }>(`/api/setup/runs/${encodeURIComponent(runId)}/pause`, { method: "POST", body: "{}" }),
  resumeSetupRun: (runId: string) =>
    request<{ run: SetupRun }>(`/api/setup/runs/${encodeURIComponent(runId)}/resume`, { method: "POST", body: "{}" }),
  reconcileSetupTask: (runId: string, taskId: string) =>
    request<{ run: SetupRun; plan: SetupPlan; tasks: SetupTask[]; receipts: SetupReadinessReceipt[] }>(
      `/api/setup/runs/${encodeURIComponent(runId)}/reconcile`, { method: "POST", body: JSON.stringify({ taskId }) }),
  finishSetupRun: (run: Pick<SetupRun, "id">, plan: Pick<SetupPlan, "draftRevision" | "planDigest">) =>
    // The CLI list cached during setup still shows OpenCode not ready, so the first pane never attached (plan RSGA3 step 6).
    request<SetupOverview>("/api/setup/finish", { method: "POST", body: JSON.stringify({ runId: run.id, draftRevision: plan.draftRevision, planDigest: plan.planDigest }) })
      .then((overview) => { invalidateCliRuntimes(); return overview; }),
  setupStarterRoom: () =>
    request<SetupStarterRoomResponse>("/api/setup/starter-room", { method: "POST" })
      .then((room) => { invalidateCliRuntimes(); return room; }),
  startSetupConnectionChecks: () =>
    request<SetupConnectionCheckRun>("/api/setup/connection-check-runs", { method: "POST" }),
  startSetupConnectionCheck: (connectionId: string) =>
    request<SetupConnectionCheckRun>(
      `/api/setup/connections/${encodeURIComponent(connectionId)}/check-runs`,
      { method: "POST" }
    ),
  getSetupConnectionCheckReplay: (runId: string, afterSequence = 0) =>
    request<SetupConnectionCheckReplay>(
      `/api/setup/connection-check-runs/${encodeURIComponent(runId)}/replay?afterSequence=${Math.max(0, Math.trunc(afterSequence))}`
    ),
  openSetupConnectionCheckStream: (runId: string, afterSequence = 0) => {
    if (typeof window.EventSource === "undefined") return null;
    return new window.EventSource(
      `/api/setup/connection-check-runs/${encodeURIComponent(runId)}/stream?afterSequence=${Math.max(0, Math.trunc(afterSequence))}`,
      { withCredentials: true }
    );
  },
  verifySetupConnection: (connectionId: string) =>
    request<SetupConnection>(
      `/api/setup/connections/${encodeURIComponent(connectionId)}/verify`,
      { method: "POST" }
    ),
  verifyAllSetupConnections: () =>
    request<SetupOverview>("/api/setup/connections/verify-all", { method: "POST" }),
  finishSetup: () => request<SetupOverview>("/api/setup/finish", { method: "POST" }),
  login: (email: string, password: string) => {
    resetCliRuntimeSettingsCache();
    return request<AuthMe>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password })
    }).then(confirmSessionKept).then(noteServerModules).then(noteSignedInUser);
  },
  /** inApp: the desktop app's sign-in, where the mailed link is pasted back (its links open in another browser). */
  requestPasswordReset: (email: string, inApp = false) =>
    request<{ ok: true }>("/api/auth/password-reset/request", { method: "POST", body: JSON.stringify(inApp ? { email, inApp } : { email }) }),
  /** Whether this server can mail reset links at all (a trusted origin and a sender); says nothing about any account. */
  passwordResetAvailable: () => request<{ available: boolean }>("/api/auth/password-reset/available"),
  completePasswordReset: (token: string, newPassword: string) =>
    request<{ ok: true }>("/api/auth/password-reset/complete", { method: "POST", body: JSON.stringify({ token, newPassword }) }),
  /** Signed in (Settings › Login password): mails the reset link for this account; the pasted link completes it in this session. */
  requestOwnPasswordReset: () => request<{ ok: true }>("/api/auth/password-reset/mine/request", { method: "POST", body: "{}" }),
  completeOwnPasswordReset: (token: string, newPassword: string) =>
    request<{ ok: true }>("/api/auth/password-reset/mine/complete", { method: "POST", body: JSON.stringify({ token, newPassword }) }),
  logout: async () => {
    const result = await request<{ ok: true }>("/api/auth/logout", { method: "POST" });
    csrfToken = null;
    resetCliRuntimeSettingsCache();
    return result;
  },
  googleLoginWithCredential: (credential: string) => {
    resetCliRuntimeSettingsCache();
    return request<AuthMe>("/api/auth/google/credential", {
      method: "POST",
      body: JSON.stringify({ credential })
    }).then(noteServerModules).then(noteSignedInUser);
  },
  configureGoogleOAuth: (input: { clientId: string; clientSecret: string }) =>
    request<{ ok: true; googleAuthEnabled: boolean }>("/api/auth/google/configure", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  unlinkGoogleAccount: () =>
    request<{ ok: true }>("/api/auth/google/unlink", {
      method: "POST"
    }),
  listGoogleAccounts: () => request<{ accounts: GoogleAccountSummary[] }>("/api/auth/google/accounts"),
  setPrimaryGoogleAccount: (id: string) => request<{ account: GoogleAccountSummary }>(`/api/auth/google/accounts/${encodeURIComponent(id)}`, {
    method: "PATCH", body: JSON.stringify({ isPrimary: true })
  }),
  removeGoogleAccount: (id: string) => request<{ ok: true }>(`/api/auth/google/accounts/${encodeURIComponent(id)}`, { method: "DELETE" }),
  listAppDevices: () => request<{ devices: AppDeviceSession[] }>("/api/auth/devices"),
  revokeAppDevice: (id: string) => request<{ device: AppDeviceSession }>(`/api/auth/devices/${encodeURIComponent(id)}/revoke`, { method: "POST", body: JSON.stringify({}) }),
  allowAppDevice: (id: string) => request<{ device: AppDeviceSession }>(`/api/auth/devices/${encodeURIComponent(id)}/allow`, { method: "POST", body: JSON.stringify({}) }),
  /** Space Link v2: what an allowed link may do beyond read and act (manage, upgrade, nous); widening answers STEP_UP_REQUIRED first. */
  setLinkScopes: (id: string, scopes: string[]) => request<{ device: AppDeviceSession }>(`/api/auth/devices/${encodeURIComponent(id)}/scopes`, { method: "POST", body: JSON.stringify({ scopes }) }),
  mobileInstance: () => request<MobileInstanceStatus>("/api/mobile/instance"),
  /** Settings › Login password: whether this account has a password, and until when this session's step-up spares the current one. */
  passwordStatus: () => request<{ hasPassword: boolean; stepUpUntil: string | null; canMail?: boolean }>("/api/auth/password"),
  changePassword: async (newPassword: string, currentPassword?: string) => {
    const result = await request<{ ok: true }>("/api/auth/password", { method: "POST", body: JSON.stringify({ newPassword, ...(currentPassword ? { currentPassword } : {}) }) });
    csrfToken = null; // the answer carries a new session cookie, whose CSRF token differs
    return result;
  },
  stepUpWithPassword: (password: string) => request<{ steppedUp: true; until: string }>("/api/auth/step-up/password", { method: "POST", body: JSON.stringify({ password }) }),
  /** Mails a one-time link that confirms it is you in this session (no password, no Google); sentTo is the account's address. */
  requestStepUpMail: () => request<{ ok: true; sentTo: string }>("/api/auth/step-up/mail/request", { method: "POST", body: "{}" }),
  /** The link from that mail, opened or pasted in the session that asked. */
  stepUpWithMail: (token: string) => request<{ steppedUp: true; until: string }>("/api/auth/step-up/mail", { method: "POST", body: JSON.stringify({ token }) }),
  setUpMobileInstance: () => request<MobileInstanceStatus>("/api/mobile/instance", { method: "POST", body: JSON.stringify({}) }),
  rotateMobileInstance: (compromised: boolean) => request<MobileInstanceStatus>("/api/mobile/rotate", { method: "POST", body: JSON.stringify({ compromised }) }),
  createMobilePairing: () => request<MobilePairingOffer>("/api/mobile/pairing", { method: "POST", body: JSON.stringify({}) }),
  cancelMobilePairing: (offerId: string) => request<{ cancelled: boolean }>(`/api/mobile/pairing/${encodeURIComponent(offerId)}`, { method: "DELETE" }),
  listInstanceLinks: () => request<{ links: InstanceLink[] }>("/api/instance-links"),
  listApiTokens: () => request<{ tokens: UserApiToken[] }>("/api/auth/api-tokens"),
  createApiToken: (input: { name: string; sendPrompt: boolean; expiresInDays: 30 | 90 | 365 }) => request<{ token: string; apiToken: UserApiToken }>("/api/auth/api-tokens", { method: "POST", body: JSON.stringify(input) }),
  revokeApiToken: (id: string) => request<{ revoked: true }>(`/api/auth/api-tokens/${encodeURIComponent(id)}`, { method: "DELETE" }),
  linkedLoads: (range: NousLoadRange) => request<{ instances: Array<{ link: InstanceLink; load: NousLoad | null; error: string | null; row: NousLinkedLoad }> }>(`/api/instance-links/load?range=${range}`),
  liveDeviceSessions: () => request<LiveDevices>("/api/auth/devices/live"),
  linkManagement: (action: "take-back" | "give-back") => request<LiveDevices>(`/api/auth/devices/live/${action}`, { method: "POST", body: "{}" }),
  linkInstance: (code: string, access?: InstanceLinkAccess) => request<{ link: InstanceLink; pending: string[] }>("/api/instance-links", { method: "POST", body: JSON.stringify({ code, access }) }),
  checkInstanceLink: (id: string) => request<{ link: InstanceLink; scopes: string[]; status: number; rttMs: number }>(`/api/instance-links/${encodeURIComponent(id)}/check`, { method: "POST", body: JSON.stringify({}) }),
  removeInstanceLink: (id: string) => request<{ ok: true }>(`/api/instance-links/${encodeURIComponent(id)}`, { method: "DELETE" }),
  instanceLinkVersions: () => request<{ local: { commit: string | null; version: string; syncing: boolean }; links: Record<string, InstanceLinkVersion> }>("/api/instance-links/versions"),
  upgradeInstanceLink: (id: string) => request<InstanceLinkVersion>(`/api/instance-links/${encodeURIComponent(id)}/upgrade`, { method: "POST", body: JSON.stringify({}) }),
  /** Space Link v2 step 9c: linked SpaceApps' open decisions this SpaceApp's person answers as their superior, signed by this SpaceApp. */
  linkedNousDecisions: () => request<{ decisions: Array<{ linkId: string; label: string; decision: NousLinkDecision }> }>("/api/instance-links/decisions"),
  answerLinkedNousDecision: (linkId: string, id: string, input: { answer: "APPROVE" | "DECLINE" | "ANSWER"; text?: string }) =>
    request<{ decision: unknown }>(`/api/instance-links/${encodeURIComponent(linkId)}/decisions/${encodeURIComponent(id)}/answer`, { method: "POST", body: JSON.stringify(input) }),
  syncInstanceLink: (id: string) => request<{ link: InstanceLink }>(`/api/instance-links/${encodeURIComponent(id)}/sync`, { method: "POST", body: JSON.stringify({}) }),
  setInstanceLinkAi: (id: string, on: boolean) => request<{ ai: boolean; aiError: string | null }>(`/api/instance-links/${encodeURIComponent(id)}/ai`, { method: "POST", body: JSON.stringify({ on }) }),
  instanceLinkVault: (id: string) => request<{ on: boolean; syncedAt: string | null; error: string | null; peer: { ownerUserId: string; vaultId: string | null; transportKey: string } | null;
    peerError: string | null; signingKey: string | null; pinned?: boolean }>(`/api/instance-links/${encodeURIComponent(id)}/vault`),
  setInstanceLinkVault: (id: string, body: { on: false } | { on: true } | { on: true; consent: { linkId: string; transportKey: string; signingKey: string; issuedAt: string; operatorSignature: string } }) =>
    request<{ on: boolean; error: string | null }>(`/api/instance-links/${encodeURIComponent(id)}/vault`, { method: "POST", body: JSON.stringify(body) }),
  instanceLinkHistory: (id: string) => request<{ events: InstanceLinkEvent[] }>(`/api/instance-links/${encodeURIComponent(id)}/history`),
  checkGoogleAccountBrowser: (id: string) => request<{ account: GoogleAccountSummary; check: GoogleBrowserCheckSummary }>(`/api/auth/google/accounts/${encodeURIComponent(id)}/browser-check`, {
    method: "POST", body: JSON.stringify({})
  }),
  listAdminUsers: () =>
    request<AdminUserListResponse>("/api/admin/users"),
  updateUserRole: (userId: string, role: AuthUser["role"]) =>
    request<{ user: AdminUserItem }>(`/api/admin/users/${encodeURIComponent(userId)}/role`, {
      method: "PATCH",
      body: JSON.stringify({ role })
    }),
  // Multi-user accounts: these answer 404 MULTI_USER_DISABLED unless SPACE_MULTI_USER_ENABLED=true.
  listUserInvites: () => request<{ invites: UserInvite[] }>("/api/admin/users/invites"),
  createUserInvite: (input: { email: string; role: UserInviteRole }) =>
    request<{ invite: UserInvite; token: string }>("/api/admin/users/invites", { method: "POST", body: JSON.stringify(input) }),
  revokeUserInvite: (inviteId: string) =>
    request<{ id: string; revoked: true }>(`/api/admin/users/invites/${encodeURIComponent(inviteId)}`, { method: "DELETE" }),
  setUserDisabled: (userId: string, disabled: boolean) =>
    request<{ id: string; disabled: boolean }>(`/api/admin/users/${encodeURIComponent(userId)}/disabled`, {
      method: "PATCH",
      body: JSON.stringify({ disabled })
    }),
  // Room sharing, also behind SPACE_MULTI_USER_ENABLED; only the room's owner gets an answer.
  roomShares: (roomId: string) => request<RoomShareListResponse>(`/api/rooms/${encodeURIComponent(roomId)}/shares`),
  addRoomShare: (roomId: string, email: string, permission: RoomSharePermission) =>
    request<RoomShare>(`/api/rooms/${encodeURIComponent(roomId)}/shares`, { method: "PUT", body: JSON.stringify({ email, permission }) }),
  setRoomShare: (roomId: string, userId: string, permission: RoomSharePermission) =>
    request<RoomShare>(`/api/rooms/${encodeURIComponent(roomId)}/shares/${encodeURIComponent(userId)}`, { method: "PUT", body: JSON.stringify({ permission }) }),
  removeRoomShare: (roomId: string, userId: string) =>
    request<{ removed: true }>(`/api/rooms/${encodeURIComponent(roomId)}/shares/${encodeURIComponent(userId)}`, { method: "DELETE" }),
  acceptUserInvite: (token: string, password: string) => {
    resetCliRuntimeSettingsCache();
    return request<AuthMe>("/api/auth/invites/accept", {
      method: "POST",
      body: JSON.stringify({ token, password })
    }).then(noteServerModules).then(noteSignedInUser);
  },
  clipboardItems: (query: { q?: string; source?: ClipboardSource; includeCompleted?: boolean; unfinished?: boolean; paneId?: string; page?: number; pageSize?: number } = {}) => {
    const params = new URLSearchParams();
    if (query.q) params.set("q", query.q);
    if (query.source) params.set("source", query.source);
    if (query.includeCompleted !== undefined) params.set("includeCompleted", String(query.includeCompleted));
    if (query.unfinished !== undefined) params.set("unfinished", String(query.unfinished));
    if (query.paneId) params.set("paneId", query.paneId);
    if (query.page !== undefined) params.set("page", String(query.page));
    if (query.pageSize !== undefined) params.set("pageSize", String(query.pageSize));
    const suffix = params.toString();
    return request<Paginated<ClipboardItem>>(`/api/clipboard-items${suffix ? `?${suffix}` : ""}`);
  },
  createClipboardItem: (input: CreateClipboardItemRequest) =>
    request<ClipboardItem>("/api/clipboard-items", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  setClipboardItemCompleted: (clipboardItemId: string, completed: boolean) =>
    request<ClipboardItem>(`/api/clipboard-items/${encodeURIComponent(clipboardItemId)}`, {
      method: "PATCH",
      body: JSON.stringify({ completed })
    }),
  panePlanExecution: (paneId: string) =>
    request<ManagedPlanExecution | null>(`/api/panes/${encodeURIComponent(paneId)}/plan-executions`),
  planExecution: (executionId: string) =>
    request<ManagedPlanExecution>(`/api/plan-executions/${encodeURIComponent(executionId)}`),
  startPlanExecution: (paneId: string, input: StartPlanExecutionRequest) =>
    request<ManagedPlanExecution>(`/api/panes/${encodeURIComponent(paneId)}/plan-executions`, {
      method: "POST", headers: cliTerminalControlHeaders(paneId), body: JSON.stringify(input)
    }),
  controlPlanExecution: (executionId: string, input: PlanExecutionControlRequest, paneId: string) =>
    request<ManagedPlanExecution>(`/api/plan-executions/${encodeURIComponent(executionId)}/control`, {
      method: "POST", headers: cliTerminalControlHeaders(paneId), body: JSON.stringify(input)
    }),
  overridePlanExecutionStage: (executionId: string, stageId: string, input: PlanStageOverrideRequest, paneId: string) =>
    request<ManagedPlanExecution>(`/api/plan-executions/${encodeURIComponent(executionId)}/stages/${encodeURIComponent(stageId)}/override`, {
      method: "PATCH", headers: cliTerminalControlHeaders(paneId), body: JSON.stringify(input)
    }),
  updatePlanProgress: (clipboardItemId: string, input: UpdatePlanProgressRequest) =>
    request<ClipboardItem>(`/api/clipboard-items/${encodeURIComponent(clipboardItemId)}/progress`, {
      method: "PATCH",
      body: JSON.stringify(input)
    }),
  updateClipboardNoteText: (clipboardItemId: string, text: string) =>
    request<ClipboardItem>(`/api/clipboard-items/${encodeURIComponent(clipboardItemId)}/text`, {
      method: "PATCH",
      body: JSON.stringify({ text })
    }),
  deleteClipboardItem: (clipboardItemId: string) =>
    request<{ id: string; deleted: true }>(`/api/clipboard-items/${encodeURIComponent(clipboardItemId)}`, {
      method: "DELETE"
    }),
  clearClipboardItems: () =>
    request<{ deletedCount: number }>("/api/clipboard-items", { method: "DELETE" }),
  sharedChatMessages: (
    query: { limit?: number; before?: string; senderType?: "user" | "agent" | "system"; roomId?: string } = {}
  ) => {
    const params = new URLSearchParams();
    if (query.limit !== undefined) params.set("limit", String(query.limit));
    if (query.before) params.set("before", query.before);
    if (query.senderType) params.set("senderType", query.senderType);
    if (query.roomId) params.set("roomId", query.roomId);
    const suffix = params.toString();
    return request<{ data: SharedChatMessage[]; nextCursor: string | null }>(
      `/api/shared-chat/messages${suffix ? `?${suffix}` : ""}`
    );
  },
  sendSharedChatMessage: (input: SendSharedChatMessageInput) =>
    request<SharedChatMessage>("/api/shared-chat/messages", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  auditChainEntries: (query: { limit?: number; beforeSeq?: number } = {}) => {
    const params = new URLSearchParams();
    if (query.limit !== undefined) params.set("limit", String(query.limit));
    if (query.beforeSeq !== undefined) params.set("beforeSeq", String(query.beforeSeq));
    const suffix = params.toString();
    return request<{ data: AuditChainEntry[]; nextCursor: string | null }>(
      `/api/audit/entries${suffix ? `?${suffix}` : ""}`
    );
  },
  auditVerify: () => request<AuditVerifyResponse>("/api/audit/verify"),
  clearSharedChat: () =>
    request<{ deletedCount: number }>("/api/shared-chat/messages", { method: "DELETE" }),
  // Vault (plan clipboard:vEYtT6-bEN0J): ciphertext, public keys and metadata only; the dock decrypts locally.
  vaultState: () => request<VaultStateResponse>("/api/space-vault/state"),
  vaultBroker: () => request<{ publicKey: string; keyVersion: number }>("/api/space-vault/broker"),
  vaultEnroll: (body: unknown) => request<{ vaultId: string; epoch: number }>("/api/space-vault/enroll", { method: "POST", body: JSON.stringify(body) }),
  vaultUnlockChallenge: () => request<{ challenge: string; epoch: number; expiresAt: string; vaultId: string; passwordEnvelope: VaultSymmetricEnvelope; kdf: VaultKdfParams; unlockKeyVersion: number }>(
    "/api/space-vault/unlock/challenge", { method: "POST", body: "{}" }),
  vaultUnlock: (body: { challenge: string; replyPublicKey: string; signature: string }) =>
    request<{ sealedServerShare: VaultTransportEnvelope; epoch: number }>("/api/space-vault/unlock", { method: "POST", body: JSON.stringify(body) }),
  vaultLock: () => request<{ epoch: number }>("/api/space-vault/lock", { method: "POST", body: "{}" }),
  vaultItems: () => request<{ items: VaultItemMetadata[]; stats?: Record<string, VaultItemStats> }>("/api/space-vault/items"),
  vaultItem: (id: string) => request<{ item: VaultItemRecord }>(`/api/space-vault/items/${encodeURIComponent(id)}`),
  vaultItemRecords: () => request<{ items: VaultItemRecord[] }>("/api/space-vault/item-records"),
  vaultSaveItems: (items: VaultItemRecordInput[]) => request<{ saved: number; refused: number }>("/api/space-vault/items", { method: "PUT", body: JSON.stringify({ items }) }),
  // Deletes, the recovery envelope, the password envelope and the inbox key carry the unlocked dock's signature (vault-client.ts signVaultOperatorRequest).
  vaultDeleteItems: (body: { ids: string[]; epoch: number; operatorSignature: string }) => request<{ deleted: number }>("/api/space-vault/items/delete", { method: "POST", body: JSON.stringify(body) }),
  vaultSiteCheck: (origins: string[]) => request<{ results: Array<{ origin: string; status: "OK" | "NO_DNS" | "UNREACHABLE" | "LOCAL"; detail: string | null }> }>(
    "/api/space-vault/site-check", { method: "POST", body: JSON.stringify({ origins }) }),
  vaultSaveItem: (item: VaultItemRecordInput) => request<{ item: VaultItemRecord }>(`/api/space-vault/items/${encodeURIComponent(item.metadata.id)}`, { method: "PUT", body: JSON.stringify(item) }),
  vaultRotatePassword: (body: unknown) => request<{ epoch: number }>("/api/space-vault/password", { method: "POST", body: JSON.stringify(body) }),
  vaultSetRecovery: (body: VaultRecovery & { epoch: number; operatorSignature: string }) => request<{ recovery: true }>("/api/space-vault/recovery", { method: "PUT", body: JSON.stringify(body) }),
  vaultRecovery: () => request<{ recovery: VaultRecovery | null }>("/api/space-vault/recovery"),
  vaultInbox: () => request<{ inbox: { publicKey: string; privateKeyEnvelope: VaultSymmetricEnvelope } | null }>("/api/space-vault/inbox"),
  vaultSetInbox: (body: { publicKey: string; privateKeyEnvelope: VaultSymmetricEnvelope; epoch: number; operatorSignature: string }) =>
    request<{ inbox: true }>("/api/space-vault/inbox", { method: "PUT", body: JSON.stringify(body) }),
  vaultPending: () => request<{ pending: VaultPendingSecret[] }>("/api/space-vault/pending"),
  /** The waiting rows without their sealed values, for the dock's list (shown locked or unlocked). */
  vaultPendingRows: () => request<{ pending: VaultPendingSecret[] }>("/api/space-vault/pending?sealed=0"),
  vaultDeletePending: (id: string) => request<{ deleted: true }>(`/api/space-vault/pending/${encodeURIComponent(id)}`, { method: "DELETE" }),
  /** Off revokes: the answer then carries the new generation and epoch. */
  vaultSetAgentAccess: (enabled: boolean) => request<{ agentAccess: boolean; generation?: number; epoch?: number }>("/api/space-vault/agent-access", { method: "PUT", body: JSON.stringify({ enabled }) }),
  vaultRevoke: () => request<{ generation: number; epoch: number }>("/api/space-vault/revoke", { method: "POST", body: "{}" }),
  vaultDelegate: (body: unknown) => request<{ generation: number }>("/api/space-vault/delegations", { method: "POST", body: JSON.stringify(body) }),
  vaultSignupGrants: () => request<{ grants: VaultSignupGrant[] }>("/api/space-vault/signup-grants"),
  vaultCreateSignupGrant: (body: VaultSignupGrantRequest) => request<{ grant: VaultSignupGrant }>("/api/space-vault/signup-grants", { method: "POST", body: JSON.stringify(body) }),
  vaultRevokeSignupGrant: (id: string) => request<{ revoked: true }>(`/api/space-vault/signup-grants/${encodeURIComponent(id)}`, { method: "DELETE" }),
  // API keys handed to agents (plan clipboard:-qvpC_Q0rAVg): the value goes in once and never comes back out here.
  vaultHandoffKeys: () => request<{ keys: VaultHandoffKey[] }>("/api/space-vault/keys"),
  vaultCreateHandoffKey: (body: { label: string; value: string; expiresInHours: number | null; kept: boolean }) => request<{ key: VaultHandoffKey }>("/api/space-vault/keys", { method: "POST", body: JSON.stringify(body) }),
  vaultDeleteHandoffKey: (id: string) => request<{ deleted: true }>(`/api/space-vault/keys/${encodeURIComponent(id)}`, { method: "DELETE" }),
  vaultRevealHandoffKey: (body: { id: string; epoch: number; operatorSignature: string }) => request<{ value: string }>("/api/space-vault/keys/reveal", { method: "POST", body: JSON.stringify(body) }),
  vaultUpdateHandoffKey: (id: string, body: { label: string; value: string; kept: boolean }) => request<{ updated: true }>(`/api/space-vault/keys/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(body) }),
  vaultAudit: (beforeSeq?: number) => request<{ entries: Array<{ id: string; seq: number; event: VaultAuditRecord; createdAt: string }>; nextBeforeSeq: number | null }>(
    `/api/space-vault/audit?limit=50${beforeSeq ? `&beforeSeq=${beforeSeq}` : ""}`),
  councilModels: () => request<CouncilModelsResponse>("/api/council/models"),
  councilRuns: () => request<{ runs: CouncilRunSummary[] }>("/api/council/runs"),
  councilRun: (id: string) => request<{ run: CouncilRun }>(`/api/council/runs/${encodeURIComponent(id)}`),
  createCouncilRun: (input: CreateCouncilRunInput) =>
    request<{ run: CouncilRun }>("/api/council/runs", { method: "POST", body: JSON.stringify(input) }),
  councilRunAction: (id: string, action: "answers" | "changes" | "approve" | "stop" | "cancel" | "resume" | "another-round" | "clipboard-plan", body?: unknown) =>
    request<{ run: CouncilRun }>(`/api/council/runs/${encodeURIComponent(id)}/${action}`, {
      method: "POST",
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    }),
  deleteCouncilRun: (id: string) => request<void>(`/api/council/runs/${encodeURIComponent(id)}`, { method: "DELETE" }),
  nousProviders: () => request<{ providers: NousProviderOption[] }>("/api/nous/providers"),
  nous: () => request<{ state: NousState }>("/api/nous"),
  nousSharedMemory: () => request<{ entries: SharedMemoryEntry[]; policy: SharedMemoryPolicy }>("/api/nous/shared-memory"),
  createNousSharedMemory: (input: SharedMemoryContent) => request<{ entry: SharedMemoryEntry }>("/api/nous/shared-memory", { method: "POST", body: JSON.stringify(input) }),
  updateNousSharedMemory: (id: string, input: Partial<SharedMemoryContent> & { revision: number; status?: SharedMemoryEntry["status"] }) =>
    request<{ entry: SharedMemoryEntry }>(`/api/nous/shared-memory/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(input) }),
  deleteNousSharedMemory: (id: string, revision: number) => request<{ deleted: boolean }>(`/api/nous/shared-memory/${encodeURIComponent(id)}`, { method: "DELETE", body: JSON.stringify({ revision }) }),
  updateNousSharedMemoryPolicy: (input: Partial<Pick<SharedMemoryPolicy, "autoApprove" | "dailyUpgrade">>) => request<{ policy: SharedMemoryPolicy }>("/api/nous/shared-memory/policy", { method: "PATCH", body: JSON.stringify(input) }),
  /** The latest page since the last Clear (`since` its last `cursor`: only the rows changed since), or a page further back (`before` a message id; `cleared` the newest rows Clear hid). */
  nousMessages: (page: { before?: string; cleared?: boolean; since?: string } = {}) => request<{ messages: NousMessage[]; hasMore?: boolean; clearedAt?: string | null; readUpTo?: string | null; cursor?: string; waiting?: string[]; attachments?: Record<string, NousAttachment[]> }>(
    `/api/nous/messages${page.before ? `?before=${encodeURIComponent(page.before)}` : page.cleared ? "?cleared=1" : page.since ? `?since=${encodeURIComponent(page.since)}` : ""}`),
  /** Moves the Conversation's shared last-read mark forward (nous_msg:443bb5d5); answers the mark now. */
  nousReadMark: (at: string) => request<{ readUpTo: string }>("/api/nous/read-mark", { method: "PUT", body: JSON.stringify({ at }) }),
  /** The Requests tab: every operator message, newest first, with how it ended; `before` a message id pages further back, `status` filters; `q` keeps those holding any of its words; `counts` cover every message `q` keeps. */
  nousRequests: (before?: string, status?: NousRequestStatus, limit?: number, q?: string) => {
    const query = new URLSearchParams({ ...(before ? { before } : {}), ...(status ? { status } : {}), ...(limit ? { limit: String(limit) } : {}), ...(q ? { q } : {}) }).toString();
    return request<{ requests: NousOperatorRequest[]; hasMore: boolean; counts: Record<NousRequestStatus, number> }>(`/api/nous/requests${query ? `?${query}` : ""}`, { cache: "no-cache" });
  },
  /** Signature from the phone (plan clipboard:2qSLIT_csvPm): the owner's saved signatures and phone, agents' requests, signing a PDF of Agent Files. */
  signatures: () => request<{ signatures: SavedSignature[] }>("/api/signatures"),
  savedSignatureImageUrl: (id: string) => `/api/signatures/${encodeURIComponent(id)}/image`,
  saveSignature: (body: { png: string; label?: string; isDefault?: boolean }) =>
    request<{ signature: SavedSignature }>("/api/signatures", { method: "POST", body: JSON.stringify(body) }),
  updateSignature: (id: string, body: { label?: string; isDefault?: true }) =>
    request<{ signature: SavedSignature }>(`/api/signatures/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteSavedSignature: (id: string) => request<{ deleted: boolean }>(`/api/signatures/${encodeURIComponent(id)}`, { method: "DELETE" }),
  signatureDetails: () => request<{ details: SignerDetails }>("/api/signature/details"),
  saveSignatureDetails: (details: SignerDetails) => request<{ details: SignerDetails }>("/api/signature/details", { method: "PUT", body: JSON.stringify(details) }),
  signatureRequests: (status?: SignatureRequest["status"]) =>
    request<{ requests: Array<SignatureRequest & { document: { filename: string; folder: string | null } | null }> }>(`/api/signature-requests${status ? `?status=${status}` : ""}`),
  signSignatureRequest: (id: string, body: SignatureChoice & { fieldValues?: string[] }) =>
    request<{ request: SignatureRequest; artifact: Artifact }>(`/api/signature-requests/${encodeURIComponent(id)}/sign`, { method: "POST", body: JSON.stringify(body) }),
  cancelSignatureRequest: (id: string) => request<{ request: SignatureRequest }>(`/api/signature-requests/${encodeURIComponent(id)}/cancel`, { method: "POST", body: "{}" }),
  signAgentFile: (artifactId: string, body: SignatureChoice & { placements: SignaturePlacement[]; fields?: SignatureField[]; fieldValues?: string[] }) =>
    request<{ artifact: Artifact }>(`/api/artifacts/${encodeURIComponent(artifactId)}/sign`, { method: "POST", body: JSON.stringify(body) }),
  /** Agent-published static sites (plan coWUp-NOwDb6 step 10): newest first; Take down answers 410 at once, Extend adds 30 days. */
  publicSites: () => request<{ sites: PublicSiteView[] }>("/api/public-sites"),
  takeDownPublicSite: (id: string) => request<{ site: PublicSiteView }>(`/api/public-sites/${encodeURIComponent(id)}`, { method: "DELETE" }),
  extendPublicSite: (id: string) => request<{ site: PublicSiteView }>(`/api/public-sites/${encodeURIComponent(id)}/extend`, { method: "POST", body: "{}" }),
  /** The operator's appointments (2/11): upcoming soonest first, past newest first, with their working zone and their Appointments pane. */
  appointments: (when: "upcoming" | "past" | "all" = "upcoming") => request<AppointmentList>(`/api/appointments?when=${when}`),
  addAppointment: (input: AppointmentInput) => request<Appointment>("/api/appointments", { method: "POST", body: JSON.stringify(input) }),
  updateAppointment: (id: string, patch: AppointmentUpdate) => request<Appointment>(`/api/appointments/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) }),
  /** Task runs (ADMIN, plan clipboard:GA__W4qBxSPR): every run of the scheduled tasks, newest first; `before` a run id pages back; `counts` cover the chosen task's runs. */
  taskRuns: (query: { before?: string; status?: TaskRunStatus; reason?: TaskRunReason; taskId?: string } = {}) => {
    const search = new URLSearchParams(Object.entries(query).filter((entry): entry is [string, string] => Boolean(entry[1]))).toString();
    return request<TaskRunListResponse>(`/api/tasks/runs${search ? `?${search}` : ""}`);
  },
  /** Turn trace (ADMIN, plan clipboard:coWUp-NOwDb6 step 4): one UTC day's turns, newest first, and one turn's steps from the step log. */
  nousTurns: (day?: string) => request<{ day: string; turns: NousTurnFacts[] }>(`/api/nous/turns${day ? `?day=${encodeURIComponent(day)}` : ""}`),
  nousTurnTrace: (turnId: string) => request<NousTurnTrace>(`/api/nous/turns/${encodeURIComponent(turnId)}/trace`),
  /** Every operator message, oldest first: "Go to my last message" walks them past the loaded page. */
  nousOperatorIndex: () => request<{ messages: Array<{ id: string; createdAt: string }> }>("/api/nous/messages/operator-index"),
  sendNousMessage: (content: string, attachmentIds: string[] = []) => request<{ message: NousMessage; attachments?: NousAttachment[] }>("/api/nous/messages",
    { method: "POST", body: JSON.stringify(attachmentIds.length ? { content, attachmentIds } : { content }) }),
  uploadNousAttachments: (files: File[]) => {
    const form = new FormData();
    files.forEach((file) => form.append("file", file, file.name || "upload"));
    return request<{ attachments: NousAttachment[] }>("/api/nous/attachments", { method: "POST", body: form });
  },
  deleteNousAttachment: (id: string) => request<{ removed: boolean }>(`/api/nous/attachments/${encodeURIComponent(id)}`, { method: "DELETE" }),
  nousAttachmentUrl: (id: string, mode?: "preview" | "download" | "text") => `/api/nous/attachments/${encodeURIComponent(id)}${mode ? `?${mode}=1` : ""}`,
  clearNousMessages: () => request<{ cleared: number }>("/api/nous/messages", { method: "DELETE" }),
  stopNous: () => request<{ stopped: boolean }>("/api/nous/stop", { method: "POST" }),
  updateNousSettings: (input: Partial<NousSettings>) => request<{ settings: NousSettings }>("/api/nous/settings", { method: "PATCH", body: JSON.stringify(input) }),
  /** Away mode's Settings switch (plan clipboard:B7eTUHTJYg3X): start or end it, or change its grant. */
  setNousAway: (input: { away: boolean; grant?: NousAwayGrant[] }) => request<{ away: NousAway | null }>("/api/nous/away", { method: "POST", body: JSON.stringify(input) }),
  nousOverview: () => request<{ overview: NousOverview }>("/api/nous/overview", { cache: "no-cache" }),
  nousDecisions: () => request<{ decisions: NousDecision[] }>("/api/nous/decisions", { cache: "no-cache" }),
  nousEarlierDecisions: (before: string) => request<{ decisions: NousDecision[]; hasMore: boolean }>(`/api/nous/decisions?${new URLSearchParams({ before })}`),
  /** Nous's pane board (plan clipboard:Y9cgKVHFaHrr): every open pane by room with its live line, items and reply box. */
  nousPaneBoard: () => request<{ board: NousPaneBoard }>("/api/nous/pane-board", { cache: "no-cache" }),
  refreshNousPaneBoard: (paneId?: string) => request<{ started: boolean }>("/api/nous/pane-board/refresh", { method: "POST", body: JSON.stringify(paneId ? { paneId } : {}) }),
  answerNousPane: (paneId: string, input: NousPaneBoardAnswerInput) =>
    request<NousPaneBoardAnswerResult>(`/api/nous/pane-board/${encodeURIComponent(paneId)}/answer`, { method: "POST", body: JSON.stringify(input) }),
  answerNousDecision: (id: string, input: NousDecisionAnswerInput) =>
    request<{ decision: NousDecision }>(`/api/nous/decisions/${encodeURIComponent(id)}/answer`, { method: "POST", body: JSON.stringify(input) }),
  /** "Show everything": the texts a decision sends, read whole from the files Nous named (operator request 2026-10-21). */
  nousDecisionFiles: (id: string) =>
    request<{ files: Array<{ ref: string; text: string | null; total: number | null; truncated: boolean; error?: string; file?: DecisionBinaryFile }> }>(`/api/nous/decisions/${encodeURIComponent(id)}/files`),
  nousDecisionFeedback: (id: string, couldHaveDecided: boolean) =>
    request<{ decision: NousDecision }>(`/api/nous/decisions/${encodeURIComponent(id)}/feedback`, { method: "POST", body: JSON.stringify({ couldHaveDecided }) }),
  /** Nous Goals (plan clipboard:DR51jZJEB0j1): the operator's standing objectives; every write from a person only. */
  nousGoals: () => request<{ view: NousGoalsView }>("/api/nous/goals"),
  nousAlwaysApprove: () => request<{ rules: Array<NousStandingApproval & { count: number }> }>("/api/nous/always-approve"),
  createNousGoal: (text: string) => request<{ goal: NousGoal }>("/api/nous/goals", { method: "POST", body: JSON.stringify({ text }) }),
  updateNousGoal: (id: string, input: NousGoalEditInput) => request<{ goal: NousGoal }>(`/api/nous/goals/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(input) }),
  reorderNousGoals: (ids: string[]) => request<{ goals: NousGoal[] }>("/api/nous/goals/reorder", { method: "POST", body: JSON.stringify({ ids }) }),
  /** A goal's work history (plan clipboard:jNDx8l-vMEl9), newest first; `before` is the oldest `at` held. */
  nousGoalHistory: (id: string, query: { before?: string; kind?: NousGoalHistoryKind }) =>
    request<NousGoalHistoryPage>(`/api/nous/goals/${encodeURIComponent(id)}/history?${new URLSearchParams(Object.entries(query).filter((entry): entry is [string, string] => Boolean(entry[1])))}`),
  deleteNousGoal: (id: string) => request<{ removed: boolean }>(`/api/nous/goals/${encodeURIComponent(id)}`, { method: "DELETE" }),
  /** The Load tab (plan clipboard:f4SH36t3fJ6c): the share of the server and token capacity in use, its series over the range and its averages. */
  nousLoad: (range: NousLoadRange) => request<NousLoad>(`/api/nous/load?range=${range}`),
  nousTokenUsage: (period: TokenUsagePeriod) => request<TokenUsageBreakdown>(`/api/nous/token-usage?period=${period}`),
  nousScore: () => request<NousScore>("/api/nous/score"),
  nousScoreHistory: (range: NousScoreRange) => request<NousScoreHistory>(`/api/nous/score/history?range=${range}`),
  nousSharedFiles: () => request<NousSharedFile[]>("/api/nous/shared-files"),
  /** Startup programs (plan clipboard:17yLAnH5ZpyF): the page's programs. */
  nousPrograms: (page: NousProgramPage) => request<{ programs: NousProgram[] }>(`/api/nous/programs?page=${page}`),
  /** Contacts (plan clipboard:D-VJNPQKyV41): companies, one company's addresses and one address's mail, read from the connected Gmail; edits are a person's. */
  nousContacts: (query: { q?: string; category?: NousContactCategory } = {}) =>
    request<NousContactsListing>(`/api/nous/contacts?${new URLSearchParams(Object.entries(query).filter((entry): entry is [string, string] => Boolean(entry[1])))}`, { cache: "no-store" }),
  nousContactCompany: (id: string) => request<NousContactCompanyView>(`/api/nous/contacts/companies/${encodeURIComponent(id)}`, { cache: "no-store" }),
  nousContactMessages: (address: string, before?: string) =>
    request<NousContactMessagesPage>(`/api/nous/contacts/messages?${new URLSearchParams({ address, ...(before ? { before } : {}) })}`, { cache: "no-store" }),
  syncNousContacts: () => request<{ sync: NousContactsListing["sync"] }>("/api/nous/contacts/sync", { method: "POST", body: "{}" }),
  createNousContactCompany: (input: { name: string; domains: string[]; category: NousContactCategory; note?: string | null }) =>
    request<{ company: NousContactCompany }>("/api/nous/contacts/companies", { method: "POST", body: JSON.stringify(input) }),
  patchNousContactCompany: (id: string, patch: { name?: string; category?: NousContactCategory; pinned?: boolean; note?: string | null }) =>
    request<{ company: NousContactCompany }>(`/api/nous/contacts/companies/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) }),
  addNousContactDomain: (id: string, domain: string) =>
    request<{ company: NousContactCompany }>(`/api/nous/contacts/companies/${encodeURIComponent(id)}/domains`, { method: "POST", body: JSON.stringify({ domain }) }),
  mergeNousContactCompany: (id: string, from: string) =>
    request<{ company: NousContactCompany }>(`/api/nous/contacts/companies/${encodeURIComponent(id)}/merge`, { method: "POST", body: JSON.stringify({ from }) }),
  addNousContactAddress: (input: { address: string; name?: string | null; role?: string | null; companyId?: string | null; note?: string | null }) =>
    request<{ address: NousContactAddress }>("/api/nous/contacts/addresses", { method: "POST", body: JSON.stringify(input) }),
  patchNousContactAddress: (input: { address: string; name?: string | null; role?: string | null; note?: string | null }) =>
    request<{ address: NousContactAddress }>("/api/nous/contacts/addresses", { method: "PATCH", body: JSON.stringify(input) }),
  /** Job applications and Crypto (operator 3/11 22:33 WIB): every application with its company's mails; the crypto team's final table. */
  nousJobReport: () => request<{ report: NousJobReport }>("/api/nous/job-report", { cache: "no-store" }),
  nousCryptoReport: () => request<{ report: NousCryptoReport }>("/api/nous/crypto-report", { cache: "no-store" }),
  nousRules: (base = "/api/nous/rules") => request<NousRulesView>(base, { cache: "no-cache" }),
  nousLanes: () => request<{ lanes: NousLaneView[] }>("/api/nous/lanes", { cache: "no-cache" }),
  nousLaneLog: (query: { since: string; before?: string; lane?: string; problems?: boolean }) => request<NousLaneLogPage>(`/api/nous/lanes/log?${new URLSearchParams({ since: query.since, ...(query.before ? { before: query.before } : {}), ...(query.lane ? { lane: query.lane } : {}), ...(query.problems ? { problems: "true" } : {}) })}`, { cache: "no-cache" }),
  nousLaneStats: (since: string, bucket: "hour" | "day") => request<{ stats: NousLaneStats }>(`/api/nous/lanes/stats?since=${encodeURIComponent(since)}&bucket=${bucket}`, { cache: "no-cache" }),
  nousRuleReview: (base = "/api/nous/rules") => request<{ started: boolean }>(`${base}/review`, { method: "POST", body: "{}" }),
  answerNousRuleFinding: (id: string, input: NousRuleAnswer, base = "/api/nous/rules") => request<{ finding: NousRuleFinding }>(`${base}/findings/${encodeURIComponent(id)}`, { method: "POST", body: JSON.stringify(input) }),
  /** Marketing (operator 5/11 10:42 WIB): every post, platform and stats source with their scores. */
  nousExampleStore: () => request<{ report: ExampleStoreReport }>("/api/nous/examplestore", { cache: "no-store" }),
  nousMarketingReport: () => request<{ report: NousMarketingReport }>("/api/nous/marketing-report", { cache: "no-store" }),
  /** Operator 2/11 15:08 WIB: Nous is on with "May send", so the copilots' reviews and Mail campaigns are Nous's (panes show "Nous reviewing"). */
  nousApprovals: () => request<{ nousReviewing: boolean }>("/api/nous/approvals"),
  /** Removes only the share; the Agent File stays. */
  removeNousSharedFile: (shareId: string) => request<{ removed: boolean }>(`/api/nous/shared-files/${encodeURIComponent(shareId)}`, { method: "DELETE" }),
  taskItems: (query: { q?: string; status?: TaskStatus; source?: TaskSource; page?: number; pageSize?: number } = {}) => {
    const params = new URLSearchParams();
    if (query.q) params.set("q", query.q);
    if (query.status) params.set("status", query.status);
    if (query.source) params.set("source", query.source);
    if (query.page !== undefined) params.set("page", String(query.page));
    if (query.pageSize !== undefined) params.set("pageSize", String(query.pageSize));
    const suffix = params.toString();
    return request<Paginated<TaskItem>>(`/api/task-items${suffix ? `?${suffix}` : ""}`);
  },
  createTaskItem: (input: CreateTaskItemRequest) =>
    request<TaskItem>("/api/task-items", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  /** A new webhook token for the task (shown once; plan clipboard:ProxdWUf5jYV step 3). */
  createTaskWebhookToken: (taskItemId: string) =>
    request<{ token: string; path: string; item: TaskItem }>(`/api/task-items/${encodeURIComponent(taskItemId)}/webhook-token`, { method: "POST" }),
  /** A signed webhook (plan clipboard:coWUp-NOwDb6 step 1): no secret makes one, shown once (`secret`); a sender's secret is kept and never returned. */
  setTaskWebhookSecret: (taskItemId: string, input: { mode: Exclude<TaskItem["webhookSigning"], "BEARER">; secret?: string }) =>
    request<{ secret: string | null; path: string; item: TaskItem }>(`/api/task-items/${encodeURIComponent(taskItemId)}/webhook-secret`, { method: "POST", body: JSON.stringify(input) }),
  /** A task's workflow graph (plan clipboard:coWUp-NOwDb6 step 6); null makes it a one-step task again. */
  setTaskWorkflow: (taskItemId: string, workflow: TaskWorkflow | null) =>
    request<TaskItem>(`/api/task-items/${encodeURIComponent(taskItemId)}/workflow`, { method: "PUT", body: JSON.stringify({ workflow }) }),
  runTask: (taskItemId: string) => request<{ runId: string }>(`/api/task-items/${encodeURIComponent(taskItemId)}/run`, { method: "POST" }),
  /** One step alone; no input: the last output of the steps before it. */
  runTaskStep: (taskItemId: string, stepId: string, input?: string) =>
    request<{ runId: string }>(`/api/task-items/${encodeURIComponent(taskItemId)}/steps/${encodeURIComponent(stepId)}/run`, { method: "POST", body: JSON.stringify(input === undefined ? {} : { input }) }),
  updateTaskItem: (taskItemId: string, input: { title?: string; objective?: string; status?: TaskStatus }) =>
    request<TaskItem>(`/api/task-items/${encodeURIComponent(taskItemId)}`, {
      method: "PATCH",
      body: JSON.stringify(input)
    }),
  deleteTaskItem: (taskItemId: string) =>
    request<{ id: string; deleted: true }>(`/api/task-items/${encodeURIComponent(taskItemId)}`, {
      method: "DELETE"
    }),
  clearTaskItems: () =>
    request<{ deletedCount: number }>("/api/task-items", { method: "DELETE" }),
  links: (query: { q?: string; category?: UserLinkCategory; isQuick?: boolean; page?: number; pageSize?: number } = {}) => {
    const params = new URLSearchParams();
    if (query.q) params.set("q", query.q);
    if (query.category) params.set("category", query.category);
    if (query.isQuick !== undefined) params.set("isQuick", String(query.isQuick));
    if (query.page !== undefined) params.set("page", String(query.page));
    if (query.pageSize !== undefined) params.set("pageSize", String(query.pageSize));
    const suffix = params.toString();
    return request<Paginated<UserLink>>(`/api/links${suffix ? `?${suffix}` : ""}`);
  },
  inspectLink: (url: string) => request<InspectUserLinkResponse>(`/api/links/inspect?url=${encodeURIComponent(url)}`),
  createLink: (input: CreateUserLinkRequest) => request<UserLink>("/api/links", { method: "POST", body: JSON.stringify(input) }),
  updateLink: (linkId: string, input: UpdateUserLinkRequest) => request<UserLink>(`/api/links/${encodeURIComponent(linkId)}`, { method: "PATCH", body: JSON.stringify(input) }),
  deleteLink: (linkId: string) => request<{ id: string; deleted: true }>(`/api/links/${encodeURIComponent(linkId)}`, { method: "DELETE" }),
  telegramIntegration: () => request<TelegramIntegrationStatus>("/api/integrations/telegram"),
  createTelegramPairing: (botToken: string) =>
    request<TelegramPairingResponse>("/api/integrations/telegram/pairings", {
      method: "POST",
      body: JSON.stringify({ botToken })
    }),
  checkTelegramPairing: (pairingId: string) =>
    request<TelegramIntegrationStatus>(
      `/api/integrations/telegram/pairings/${encodeURIComponent(pairingId)}/check`,
      { method: "POST" }
    ),
  sendTelegramTestDelivery: () =>
    request<TelegramIntegrationStatus>("/api/integrations/telegram/test-deliveries", { method: "POST" }),
  updateTelegramIntegration: (input: UpdateTelegramIntegrationInput) =>
    request<TelegramIntegrationStatus>("/api/integrations/telegram", {
      method: "PATCH",
      body: JSON.stringify(input)
    }),
  disconnectTelegramIntegration: () =>
    request<TelegramIntegrationStatus>("/api/integrations/telegram", { method: "DELETE" }),
  rooms: (query: { page?: number; pageSize?: number; all?: boolean; ownerUserId?: string } = {}) => {
    const params = new URLSearchParams();
    if (query.page !== undefined) params.set("page", String(query.page));
    if (query.pageSize !== undefined) params.set("pageSize", String(query.pageSize));
    if (query.all !== undefined) params.set("all", String(query.all));
    if (query.ownerUserId !== undefined) params.set("ownerUserId", query.ownerUserId);
    const suffix = params.toString();
    return singleFlightRequest(`rooms:${suffix}`, () =>
      request<Paginated<Room>>(`/api/rooms${suffix ? `?${suffix}` : ""}`, { cache: "no-cache" })
    );
  },
  dashboardAgents: (roomId: string) => requestWithTimeout<{
    data: Pane[];
    activity: Record<string, "working" | "waiting" | "done" | "idle">;
    details?: Record<string, { status: "working" | "waiting" | "done" | "idle"; reason?: string | null; since?: string | null; modelId?: string | null; source?: "native" | "screen" | "session" | "run" }>;
  }>(`/api/rooms/${encodeURIComponent(roomId)}/dashboard-agents`, 15_000, "Agent activity refresh timed out."),
  roomCliActivity: (query: { all?: boolean; ownerUserId?: string } = {}) => {
    const params = new URLSearchParams();
    if (query.all !== undefined) params.set("all", String(query.all));
    if (query.ownerUserId !== undefined) params.set("ownerUserId", query.ownerUserId);
    const suffix = params.toString();
    return request<RoomCliActivityResponse>(`/api/rooms/cli-activity${suffix ? `?${suffix}` : ""}`);
  },
  createRoom: (name: string, initialPaneCount: number, reason?: string, projectPath?: string | null) =>
    request<Room>("/api/rooms", {
      method: "POST",
      body: JSON.stringify({
        name,
        initialPaneCount,
        reason: reason?.trim() || undefined,
        projectPath: projectPath ?? SPACE_INSTALL_ROOT
      })
    }),
  reorderRooms: (roomIds: string[]) =>
    request<Room[]>("/api/rooms/reorder", {
      method: "POST",
      body: JSON.stringify({ roomIds })
    }),
  reorderPanes: (roomId: string, paneIds: string[]) =>
    request<Pane[]>(`/api/rooms/${encodeURIComponent(roomId)}/panes/reorder`, {
      method: "POST",
      body: JSON.stringify({ paneIds })
    }),
  updateRoom: (roomId: string, input: UpdateRoomInput) =>
    request<Room>(`/api/rooms/${encodeURIComponent(roomId)}`, {
      method: "PATCH",
      body: JSON.stringify(input)
    }),
  updateRoomPaneLayout: (roomId: string, input: UpdatePaneLayoutInput) =>
    request<RoomPaneLayoutResult>(`/api/rooms/${encodeURIComponent(roomId)}/pane-layout`, {
      method: "PUT",
      body: JSON.stringify(input)
    }),
  /** `force`: the operator's own close of a room whose Marketing Copilot still has posts scheduled (close-or-confirm.ts). */
  deleteRoom: (roomId: string, force = false) =>
    request<{ ok: true; roomId: string }>(`/api/rooms/${encodeURIComponent(roomId)}${force ? "?force=true" : ""}`, {
      method: "DELETE"
    }).catch((error: unknown) => {
      // 30/11 03:25: seven test rooms an agent had already removed answered 404 and came back into the list, twice.
      if (error instanceof SpaceApiError && error.status === 404) return { ok: true as const, roomId };
      throw error;
    }),
  roomAgentHistory: (roomId: string) =>
    request<Paginated<AgentPaneHistoryItem>>(`/api/rooms/${encodeURIComponent(roomId)}/agent-history`),
  roomAgent: (roomId: string) =>
    request<RoomAgentSession>(`/api/rooms/${encodeURIComponent(roomId)}/room-agent`),
  inspectRoomMission: (roomId: string) =>
    request<{ roomId: string; snapshot: RoomAgentSession["missionSnapshot"] }>(`/api/rooms/${encodeURIComponent(roomId)}/room-agent/missions`),
  startRoomAgentMission: (roomId: string, objective: string, clientRequestId: string) =>
    request<RoomAgentSession>(`/api/rooms/${encodeURIComponent(roomId)}/room-agent/missions`, {
      method: "POST", body: JSON.stringify({ objective, clientRequestId })
    }),
  sendRoomAgentMessage: (roomId: string, content: string, clientRequestId: string, selectedBrowserPaneId?: string) =>
    request<RoomAgentSession>(`/api/rooms/${encodeURIComponent(roomId)}/room-agent/messages`, {
      method: "POST",
      body: JSON.stringify({ content, clientRequestId, selectedBrowserPaneId })
    }),
  acknowledgeRoomAgentCommand: (roomId: string, clientRequestId: string, ok: boolean) =>
    request<RoomAgentSession>(`/api/rooms/${encodeURIComponent(roomId)}/room-agent/commands/${encodeURIComponent(clientRequestId)}/ack`, {
      method: "POST", body: JSON.stringify({ ok })
    }),
  stopRoomAgent: (roomId: string, reason: string, expectedMissionId?: string) =>
    request<RoomAgentSession>(`/api/rooms/${encodeURIComponent(roomId)}/room-agent/stop`, {
      method: "POST",
      body: JSON.stringify({ reason, expectedMissionId })
    }),
  controlRoomAgent: (roomId: string, input: ({ action: "PAUSE"; reason: string } | { action: "RESUME" }) & { expectedMissionId?: string }) =>
    request<RoomAgentSession>(`/api/rooms/${encodeURIComponent(roomId)}/room-agent/control`, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  clearRoomAgentTranscript: (roomId: string) =>
    request<RoomAgentSession>(`/api/rooms/${encodeURIComponent(roomId)}/room-agent/transcript`, {
      method: "DELETE"
    }),
  setRoomAgentMonitor: (roomId: string, settings: { enabled?: boolean; autopilot?: boolean }) =>
    request<RoomAgentSession>(`/api/rooms/${encodeURIComponent(roomId)}/room-agent/monitor`, {
      method: "PATCH", body: JSON.stringify(settings)
    }),
  acknowledgeRoomAgentEvent: (roomId: string, eventId: string) =>
    request<RoomAgentSession>(`/api/rooms/${encodeURIComponent(roomId)}/room-agent/events/${encodeURIComponent(eventId)}/ack`, {
      method: "POST", body: JSON.stringify({})
    }),
  answerRoomAgentEvent: (roomId: string, eventId: string, input: { answer?: string; submit?: boolean; decline?: boolean }) =>
    request<RoomAgentSession>(`/api/rooms/${encodeURIComponent(roomId)}/room-agent/events/${encodeURIComponent(eventId)}/answer`, {
      method: "POST", body: JSON.stringify(input)
    }),
  roomAgentPending: () => request<{ rooms: Record<string, number>; latest: RoomAgentEvent[]; roomNames?: Record<string, string> }>("/api/room-agent/pending"),
  // Space notifications: what waits for the user, the newest records, read / acknowledge, and a test.
  /** nous_msg:8e7e6c25: a workspace path's Agent File (the one with its content, or filed now). */
  workspaceAgentFile: (path: string) => request<{ artifact: Artifact }>("/api/nous/files/agent-file", { method: "POST", body: JSON.stringify({ path }) }),
  // no-cache: the browser revalidates with the ETag, so an unchanged poll is a 304 without a body.
  notificationsPending: () => request<import("@space/contracts").NotificationsPending>("/api/notifications/pending", { cache: "no-cache" }),
  notifications: (query: { status?: "OPEN" | "ALL" | "NEEDS_YOU"; source?: string; kind?: string; limit?: number; before?: string; updatedSince?: string } = {}) =>
    request<{ notifications: import("@space/contracts").SpaceNotification[] }>(`/api/notifications?${new URLSearchParams({ ...(query.status ? { status: query.status } : {}),
      ...(query.source ? { source: query.source } : {}), ...(query.kind ? { kind: query.kind } : {}), ...(query.limit ? { limit: String(query.limit) } : {}), ...(query.before ? { before: query.before } : {}),
      ...(query.updatedSince ? { updatedSince: query.updatedSince } : {}) })}`, { cache: "no-cache" }),
  notification: (id: string) => request<{ notification: import("@space/contracts").SpaceNotification }>(`/api/notifications/${encodeURIComponent(id)}`, { cache: "no-store" }),
  // Show everything on a needs-you card (plan clipboard:wPbwNNNHg2q7 stage 3); `cursor` reads the history's next page.
  needsYouDossier: (id: string, cursor?: string) => request<{ dossier: import("@space/contracts").NeedsYouDossier }>(`/api/notifications/${encodeURIComponent(id)}/dossier${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`, { cache: "no-store" }),
  markNotificationRead: (id: string) => request<{ notification: import("@space/contracts").SpaceNotification }>(`/api/notifications/${encodeURIComponent(id)}/read`, { method: "POST" }),
  ackNotification: (id: string) => request<{ notification: import("@space/contracts").SpaceNotification }>(`/api/notifications/${encodeURIComponent(id)}/ack`, { method: "POST" }),
  /** A needs-you card closed without an answer: acknowledged and marked dismissed (the unified inbox's DISMISS). */
  dismissNotification: (id: string) => request<import("@space/contracts").UnifiedInboxActResult>(`/api/nous/unified-inbox/${encodeURIComponent(`notification:${id}`)}/act`,
    { method: "POST", body: JSON.stringify({ action: "DISMISS" }) }),
  /** Needs you as questions (plan clipboard:5AQvaoSR-IZa): the operator's answer from the card goes where the record's ask says. */
  answerNotification: (id: string, input: import("@space/contracts").NotificationAnswerInput) => request<import("@space/contracts").NotificationAnswerResult>(`/api/notifications/${encodeURIComponent(id)}/answer`,
    { method: "POST", body: JSON.stringify(input) }),
  /** Operator 9/11 13:31 WIB: where Go now lands, found again on the server against the live browsers (the card is rebound to it). */
  needsYouPlace: (id: string) => request<{ page: boolean; place: import("@space/contracts").NeedsYouBrowserPage | null; url: string | null }>(
    `/api/notifications/${encodeURIComponent(id)}/place`, { method: "POST" }),
  /** «Εισερχόμενα» v2 (plan clipboard:aE7U1J_gU9OV, spec §10): the Threads (what waits read whole, then closed pages), one Thread, one verb. */
  inbox: (query: { cursor?: string; limit?: number; q?: string; tab?: "UPDATES" } = {}) =>
    request<import("@space/contracts").InboxPage>(`/api/inbox?${new URLSearchParams(Object.entries(query).filter((entry) => entry[1] !== undefined && entry[1] !== "").map(([key, value]) => [key, String(value)]))}`, { cache: "no-cache" }),
  inboxThread: (id: string) => request<{ thread: import("@space/contracts").InboxThreadView; events: import("@space/contracts").InboxEvent[] }>(`/api/inbox/threads/${encodeURIComponent(id)}`, { cache: "no-cache" }),
  actInbox: (id: string, input: import("@space/contracts").InboxActInput) =>
    request<import("@space/contracts").InboxActResult>(`/api/inbox/threads/${encodeURIComponent(id)}/act`, { method: "POST", body: JSON.stringify(input) }),
  inboxDoneAll: (ids: string[]) => request<import("@space/contracts").InboxBadge & { done: string[]; skipped: string[] }>("/api/inbox/done-all", { method: "POST", body: JSON.stringify({ ids }) }),
  /** Needs you plan step 11 (12/12): every waiting card written again as today's producers write it, quietly; or one card. */
  inboxRebuild: () => request<{ rebuilt: number; threads: number; cards: number; remade: number; incomplete: number }>("/api/inbox/rebuild", { method: "POST" }),
  rebuildNotification: (id: string) => request<{ notification: import("@space/contracts").SpaceNotification; remade: boolean; gaps: string[] }>(`/api/notifications/${encodeURIComponent(id)}/rebuild`, { method: "POST" }),
  readAllNotifications: (id?: string) => request<{ read: number }>("/api/notifications/read-all", { method: "POST", ...(id ? { body: JSON.stringify({ id }) } : {}) }),
  testNotification: () => request<{ notification: import("@space/contracts").SpaceNotification }>("/api/notifications/test", { method: "POST" }),
  /** The visit bar's showings, clicks and outcomes, one BAR_* line each in the Needs you log (operator 13/12). */
  focusLog: (input: { event: "SHOWN" | "CLICK" | "ANSWERED" | "BACK" | "ENDED" | "GO" | "ERROR"; notificationId: string | null; fields: Record<string, string | number | boolean | null | string[]> }) =>
    request<{ logged: boolean }>("/api/notifications/focus-log", { method: "POST", body: JSON.stringify(input) }),
  // The Android app's FCM token while "Push notifications on this device" is on; `available` says whether the server can push.
  registerPushDevice: (device: import("@space/contracts").PushDeviceRegistration) => request<{ registered: true; available: boolean }>("/api/notifications/push-devices", { method: "POST", body: JSON.stringify(device) }),
  removePushDevice: (token: string) => request<{ removed: boolean }>("/api/notifications/push-devices", { method: "DELETE", body: JSON.stringify({ token }) }),
  codexHistory: (
    input:
      | number
      | {
          page?: number;
          pageSize?: number;
          limit?: number;
          includeArchived?: boolean;
          dedupeTitles?: boolean;
          q?: string;
        } = 50,
    includeArchived = false
  ) => {
    const params = new URLSearchParams();
    if (typeof input === "number") {
      params.set("limit", String(input));
      if (includeArchived) params.set("includeArchived", "true");
    } else {
      if (input.page !== undefined) params.set("page", String(input.page));
      if (input.pageSize !== undefined) params.set("pageSize", String(input.pageSize));
      if (input.limit !== undefined) params.set("limit", String(input.limit));
      if (input.includeArchived) params.set("includeArchived", "true");
      if (input.dedupeTitles) params.set("dedupeTitles", "true");
      if (input.q) params.set("q", input.q);
    }
    return request<CodexHistoryResponse>(`/api/codex/history?${params.toString()}`);
  },
  unifiedCliTasks: (input?: {
    page?: number;
    pageSize?: number;
    includeArchived?: boolean;
    q?: string;
  }) => {
    const params = new URLSearchParams();
    if (input) {
      if (input.page !== undefined) params.set("page", String(input.page));
      if (input.pageSize !== undefined) params.set("pageSize", String(input.pageSize));
      if (input.includeArchived) params.set("includeArchived", "true");
      if (input.q) params.set("q", input.q);
    }
    return request<CliTaskHistoryResponse>(`/api/cli/tasks?${params.toString()}`);
  },
  agentSessions: (input?: {
    page?: number;
    pageSize?: number;
    includeArchived?: boolean;
    q?: string;
    interval?: "all" | "today" | "24h" | "3d" | "7d";
    status?: "all" | "active" | "completed" | "closed";
    roomId?: string;
    openedBy?: "operator" | "nous" | "copilot";
  }) => {
    const params = new URLSearchParams();
    if (input) {
      if (input.page !== undefined) params.set("page", String(input.page));
      if (input.pageSize !== undefined) params.set("pageSize", String(input.pageSize));
      if (input.includeArchived) params.set("includeArchived", "true");
      if (input.q) params.set("q", input.q);
      if (input.interval && input.interval !== "all") params.set("interval", input.interval);
      if (input.status && input.status !== "all") params.set("status", input.status);
      if (input.roomId) params.set("roomId", input.roomId);
      if (input.openedBy) params.set("openedBy", input.openedBy);
    }
    return request<AgentSessionHistoryResponse>(`/api/agent/sessions?${params.toString()}`);
  },
  agentSessionRename: (threadId: string, title: string) =>
    request<CodexHistoryItem>(`/api/agent/sessions/codex/${encodeURIComponent(threadId)}/rename`, {
      method: "POST",
      body: JSON.stringify({ title })
    }),
  agentSessionArchive: (threadId: string) =>
    request<CodexHistoryItem>(`/api/agent/sessions/codex/${encodeURIComponent(threadId)}/archive`, {
      method: "POST"
    }),
  listSystemServices: () => request<SystemServicesResponse>(`/api/system/services`),
  resetFailedSystemServices: (unit?: string) =>
    request<{ success: boolean; reset: string }>("/api/system/services/reset-failed", {
      method: "POST",
      body: JSON.stringify(unit ? { unit } : {})
    }),
  recoveryCliTask: (paneId: string) =>
    requestWithTimeout<CliTaskHistoryResponse>(
      `/api/panes/${encodeURIComponent(paneId)}/cli/recovery-task`,
      8_000,
      "Recovery CLI task request timed out."
    ),
  codexThread: (threadId: string, presentation?: CodexThreadPresentation) =>
    request<CodexThreadResponse>(
      `/api/codex/threads/${encodeURIComponent(threadId)}${presentation ? `?presentation=${encodeURIComponent(presentation)}` : ""}`
    ),
  codexEnvironment: (force?: boolean) => fetchCodexEnvironment(force),
  toolbarUsageAccounts: (force?: boolean) => fetchToolbarUsageAccounts(force),
  toolbarAntigravityUsageAccounts: (force?: boolean) => fetchToolbarAntigravityUsageAccounts(force),
  toolbarClaudeUsageAccounts: (force?: boolean) => fetchToolbarClaudeUsageAccounts(force),
  toolbarApiProviderAccounts: (force?: boolean) => fetchToolbarApiProviderAccounts(force),
  toolbarResetCredits: () => request<CodexResetCreditAvailability>("/api/admin/codex-reset-credits"),
  redeemToolbarResetCredit: (accountId: string, idempotencyKey: string) =>
    request<CodexResetCreditRedemptionResponse>(
      `/api/admin/codex-reset-credits/${encodeURIComponent(accountId)}/redemptions`,
      {
        method: "POST",
        body: JSON.stringify({ idempotencyKey }),
      }
    ),
  toolbarCliSessions: (force?: boolean) => fetchToolbarCliSessions(force),
  toolbarStatus: () => fetchToolbarStatus(),
  toolbarModelStats: (_roomId: string, windowMinutes: number) =>
    request<ToolbarModelStats>(
      `/api/admin/toolbar-model-stats?windowMinutes=${encodeURIComponent(String(windowMinutes))}`
    ),
  systemAnalyticsOverview: (range: SystemAnalyticsRange) =>
    request<SystemAnalyticsOverviewResponse>(`/api/admin/system-analytics/overview?range=${encodeURIComponent(range)}`),
  systemAnalyticsModels: (range: SystemAnalyticsRange, route: SystemAnalyticsTokenRoute = "all") =>
    request<SystemAnalyticsModelsResponse>(`/api/admin/system-analytics/models?range=${encodeURIComponent(range)}${route === "all" ? "" : `&route=${route}`}`),
  systemAnalyticsResources: (range: SystemAnalyticsRange) =>
    request<SystemAnalyticsResourcesResponse>(`/api/admin/system-analytics/resources?range=${encodeURIComponent(range)}`),
  systemAnalyticsProcesses: (input: {
    page?: number;
    pageSize?: number;
    sort?: "rss" | "cpu" | "pid" | "uptime" | "name" | "state" | "threads";
    direction?: "asc" | "desc";
    query?: string;
    ownership?: "ALL" | "SPACE_CLI" | "SPACE_SHARED" | "OTHER";
  } = {}) => {
    const params = new URLSearchParams();
    if (input.page !== undefined) params.set("page", String(input.page));
    if (input.pageSize !== undefined) params.set("pageSize", String(input.pageSize));
    if (input.sort) params.set("sort", input.sort);
    if (input.direction) params.set("direction", input.direction);
    if (input.query) params.set("query", input.query);
    if (input.ownership) params.set("ownership", input.ownership);
    return request<SystemAnalyticsProcessesResponse>(`/api/admin/system-analytics/processes?${params.toString()}`);
  },
  systemAnalyticsCliSessions: (range: SystemAnalyticsRange) =>
    request<SystemAnalyticsCliSessionsResponse>(`/api/admin/system-analytics/cli-sessions?range=${encodeURIComponent(range)}`),
  systemAnalyticsInstalls: () => request<SystemAnalyticsInstallsResponse>("/api/admin/system-analytics/installs"),
  opencodeBench: (range: SystemAnalyticsRange = "7d", refresh = false) =>
    request<OpencodeBenchResponse>(`/api/admin/system-analytics/opencode-bench?range=${encodeURIComponent(range)}${refresh ? "&refresh=true" : ""}`),
  opencodeBenchProbe: (provider: string, model: string) =>
    request<unknown>(`/api/admin/system-analytics/opencode-bench/probe/${encodeURIComponent(provider)}/${encodeURIComponent(model)}`),
  reapToolbarCliSessions: () => request<CliSessionReapResponse>("/api/admin/cli-session-reaps", {
    method: "POST",
    body: JSON.stringify({})
  }),
  toolbarHostMemory: () => request<HostMemoryDetails>("/api/admin/host-memory"),
  reclaimToolbarMemory: () => request<MemoryReclaimResponse>("/api/admin/memory-reclaims", {
    method: "POST",
    body: JSON.stringify({})
  }),
  gatewayStatus: () => request<GatewayStatus>("/api/admin/gateway/status"),
  gatewayClaudeApiKeyUse: () => request<GatewayClaudeApiKeyUse>("/api/admin/gateway/claude-api-key"),
  gatewayAnthropicAdmin: () => request<GatewayAnthropicAdminStatus>("/api/admin/gateway/anthropic-admin"),
  saveGatewayAnthropicAdminKey: (adminKey: string) =>
    request<GatewayAnthropicAdminStatus>("/api/admin/gateway/anthropic-admin", { method: "PUT", body: JSON.stringify({ adminKey }) }),
  removeGatewayAnthropicAdminKey: () => request<{ removed: boolean }>("/api/admin/gateway/anthropic-admin", { method: "DELETE" }),
  syncGatewayAnthropicBilling: () => request<GatewayAnthropicAdminStatus>("/api/admin/gateway/anthropic-admin/sync", { method: "POST", body: JSON.stringify({}) }),
  gatewayAnthropicBilling: (days: number) => request<GatewayAnthropicBillingReport>(`/api/admin/gateway/anthropic-billing?days=${days}`),
  nousCloud: (days: number) => request<NousCloudReport>(`/api/admin/nous-cloud?days=${days}`),
  gatewayPoolModels: () => request<GatewayPoolModels>("/api/admin/gateway/pool-models"),
  gatewayAzureLimits: () => request<GatewayAzureLimits>("/api/admin/gateway/azure-limits"),
  gatewayFreeLedger: () => request<GatewayFreeLedger>("/api/admin/gateway/free-ledger"),
  gatewayAccounts: () => request<GatewayAccountList>("/api/admin/gateway/accounts"),
  setGatewayAccountPaused: (accountId: string, paused: boolean) =>
    request<GatewayAccount>(`/api/admin/gateway/accounts/${encodeURIComponent(accountId)}`, { method: "PATCH", body: JSON.stringify({ paused }) }),
  gatewayApiKeys: () => request<GatewayApiKeyList>("/api/admin/gateway/keys"),
  createGatewayApiKey: (input: Partial<GatewayApiKeyCreateRequest> & { name: string }) =>
    request<GatewayApiKeyCreatedResponse>("/api/admin/gateway/keys", { method: "POST", body: JSON.stringify(input) }),
  updateGatewayApiKey: (keyId: string, patch: GatewayApiKeyUpdateRequest) =>
    request<GatewayApiKey>(`/api/admin/gateway/keys/${encodeURIComponent(keyId)}`, { method: "PATCH", body: JSON.stringify(patch) }),
  deleteGatewayApiKey: (keyId: string) =>
    request<{ id: string; deleted: true }>(`/api/admin/gateway/keys/${encodeURIComponent(keyId)}`, { method: "DELETE" }),
  gatewayRequestLogs: (query: { limit?: number; cursor?: string | null; filter?: GatewayRequestLogFilter } = {}) => {
    const params = gatewayLogFilterParams(query.filter);
    if (query.limit) params.set("limit", String(query.limit));
    if (query.cursor) params.set("cursor", query.cursor);
    const suffix = params.toString();
    return request<GatewayRequestLogList>(`/api/admin/gateway/logs${suffix ? `?${suffix}` : ""}`);
  },
  gatewayRequestLog: (logId: string) => request<GatewayRequestLog>(`/api/admin/gateway/logs/${encodeURIComponent(logId)}`),
  gatewayRequestLogFacets: (range: { from?: string; to?: string } = {}) => {
    const params = gatewayLogFilterParams(range);
    const suffix = params.toString();
    return request<GatewayRequestLogFacets>(`/api/admin/gateway/logs/facets${suffix ? `?${suffix}` : ""}`);
  },
  gatewayDashboard: (range: GatewayDashboardRange) => request<GatewayDashboard>(`/api/admin/gateway/dashboard?range=${encodeURIComponent(range)}`),
  gatewayHealth: () => request<GatewayHealth>("/api/admin/gateway/health"),
  gatewayAccountDetail: (accountId: string) => request<GatewayAccountDetail>(`/api/admin/gateway/accounts/${encodeURIComponent(accountId)}`),
  updateGatewayAccount: (accountId: string, patch: GatewayAccountUpdateRequest) =>
    request<GatewayAccount>(`/api/admin/gateway/accounts/${encodeURIComponent(accountId)}`, { method: "PATCH", body: JSON.stringify(patch) }),
  exportGatewayAccount: (accountId: string) => request<{ accountId: string; email: string | null; planType: string | null; status: string; authJson: string }>(
    `/api/admin/gateway/accounts/${encodeURIComponent(accountId)}/export`, { method: "POST", body: JSON.stringify({ confirm: true }) }),
  gatewayApiKeyDetail: (keyId: string) => request<GatewayApiKeyDetail>(`/api/admin/gateway/keys/${encodeURIComponent(keyId)}`),
  regenerateGatewayApiKey: (keyId: string) =>
    request<GatewayApiKeyCreatedResponse>(`/api/admin/gateway/keys/${encodeURIComponent(keyId)}/regenerate`, { method: "POST", body: JSON.stringify({}) }),
  gatewaySettings: () => request<GatewaySettings>("/api/admin/gateway/settings"),
  gatewayCompressionStats: (hours = 24) => request<GatewayCompressionStats>(`/api/admin/gateway/compression-stats?hours=${hours}`),
  gatewayCompressionSession: () => request<GatewayHeadroomSession>("/api/admin/gateway/compression/session"),
  gatewayCompressionLifetime: () => request<GatewayHeadroomLifetime>("/api/admin/gateway/compression/lifetime"),
  gatewayCompressionHistory: () => request<GatewayHeadroomHistory>("/api/admin/gateway/compression/history"),
  gatewayReport: (from: string, to: string) =>
    request<GatewayReport>(`/api/admin/gateway/reports?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
  startGatewayCodexDeviceSignIn: () => request<{ flowId: string; verificationUrl: string; userCode: string; intervalSeconds: number; expiresInSeconds: number }>(
    "/api/admin/gateway/codex/device", { method: "POST", body: JSON.stringify({}) }),
  pollGatewayCodexDeviceSignIn: (flowId: string) => request<{ status: "PENDING" | "EXPIRED" | "CONNECTED"; account?: { id: string; label: string } }>(
    `/api/admin/gateway/codex/device/${encodeURIComponent(flowId)}/poll`, { method: "POST", body: JSON.stringify({}) }),
  startGatewayCodexBrowserSignIn: () => request<{ flowId: string; authorizationUrl: string }>(
    "/api/admin/gateway/codex/browser", { method: "POST", body: JSON.stringify({}) }),
  completeGatewayCodexBrowserSignIn: (flowId: string, callbackUrl: string) => request<{ status: "CONNECTED"; account: { id: string; label: string } }>(
    `/api/admin/gateway/codex/browser/${encodeURIComponent(flowId)}/complete`, { method: "POST", body: JSON.stringify({ callbackUrl }) }),
  startGatewayClaudeSignIn: () => request<{ flowId: string; authorizationUrl: string }>(
    "/api/admin/gateway/claude/browser", { method: "POST", body: JSON.stringify({}) }),
  completeGatewayClaudeSignIn: (flowId: string, code: string) => request<{ status: "CONNECTED"; account: { id: string; label: string } }>(
    `/api/admin/gateway/claude/browser/${encodeURIComponent(flowId)}/complete`, { method: "POST", body: JSON.stringify({ code }) }),
  gatewayAntigravityProfiles: () => request<{ data: Array<{ profileId: string; email: string | null; inGateway: boolean }> }>(
    "/api/admin/gateway/antigravity/profiles"),
  importGatewayAntigravityProfile: (profileId: string) => request<{ status: "CONNECTED"; account: { id: string; label: string } }>(
    "/api/admin/gateway/antigravity/import", { method: "POST", body: JSON.stringify({ profileId }) }),
  addGatewayOpenAiApiKey: (input: { provider?: import("@space/contracts").GatewayApiKeyProvider; apiKey?: string; useSpaceKey?: boolean; label?: string }) =>
    request<{ status: "CONNECTED"; account: { id: string; label: string } }>(
      "/api/admin/gateway/api-key/add", { method: "POST", body: JSON.stringify({ provider: "OPENAI_API", ...input }) }),
  importGatewayCodexAuthJson: (authJson: string) => request<{ status: "CONNECTED"; account: { id: string; label: string } }>(
    "/api/admin/gateway/codex/import", { method: "POST", body: JSON.stringify({ authJson }) }),
  refreshGatewayAccountUsage: (accountId: string) => request<{ status: string }>(
    `/api/admin/gateway/accounts/${encodeURIComponent(accountId)}/usage`, { method: "POST", body: JSON.stringify({}) }),
  startGatewayAccountVerify: (accountId: string) => request<{
    status: "STARTED" | "ALREADY_VERIFIED" | "NO_VALIDATION_URL" | "BROWSER_UNAVAILABLE";
    verifyId?: string;
    sessionId?: string;
    token?: string;
    viewport?: { width: number; height: number };
    currentUrl?: string;
    validationUrl?: string | null;
    message?: string | null;
  }>(`/api/admin/gateway/accounts/${encodeURIComponent(accountId)}/verify/start`, { method: "POST", body: JSON.stringify({}) }),
  gatewayAccountVerifyStatus: (verifyId: string) => request<{
    verifyId: string;
    accountId: string;
    active: boolean;
    currentUrl: string | null;
    completed: boolean;
    refreshed: boolean;
  }>(`/api/admin/gateway/verify/${encodeURIComponent(verifyId)}/status`),
  stopGatewayAccountVerify: (verifyId: string, refresh = false) => request<{ stopped: boolean }>(
    `/api/admin/gateway/verify/${encodeURIComponent(verifyId)}/stop`, { method: "POST", body: JSON.stringify(refresh ? { refresh: true } : {}) }),
  gatewayAccountVerifyStreamUrl: (verifyId: string, token: string): string | null => {
    if (typeof window === "undefined") return null;
    const path = `/api/admin/gateway/verify/${encodeURIComponent(verifyId)}/stream?token=${encodeURIComponent(token)}`;
    if (!window.location.host) return path;
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${protocol}//${window.location.host}${path}`;
  },
  gatewayAccountVerifyInput: (verifyId: string, input: Record<string, unknown>) => request<{ ok: boolean }>(
    `/api/admin/gateway/verify/${encodeURIComponent(verifyId)}/input`, { method: "POST", body: JSON.stringify(input) }),
  testGatewayAccount: (accountId: string, model?: string) => request<{ ok: boolean; model: string; status: number; latencyMs: number; error: string | null }>(
    `/api/admin/gateway/accounts/${encodeURIComponent(accountId)}/test`, { method: "POST", body: JSON.stringify(model ? { model } : {}) }),
  useGatewayResetCredit: (accountId: string, idempotencyKey: string) => request<{ outcome: string; windowsReset: number | string[] }>(
    `/api/admin/gateway/accounts/${encodeURIComponent(accountId)}/reset-credit`, { method: "POST", body: JSON.stringify({ idempotencyKey }) }),
  deleteGatewayAccount: (accountId: string) => request<{ id: string; deleted: true }>(
    `/api/admin/gateway/accounts/${encodeURIComponent(accountId)}`, { method: "DELETE" }),
  updateGatewaySettings: (patch: GatewaySettingsUpdateRequest) =>
    request<GatewaySettings>("/api/admin/gateway/settings", { method: "PATCH", body: JSON.stringify(patch) }),
  reloadGateway: () => request<{ status: string }>("/api/admin/gateway/reload", { method: "POST", body: JSON.stringify({}) }),
  codexLbSpeedDefaults: () => request<CodexLbSpeedDefaultsResponse>("/api/admin/codex-lb-speed-defaults"),
  updateCodexLbSpeedDefault: (
    modelId: CodexLbSpeedDefaultsResponse["models"][number]["modelId"],
    tier: CodexLbSpeedTier
  ) => request<CodexLbSpeedDefaultsResponse>(`/api/admin/codex-lb-speed-defaults/${encodeURIComponent(modelId)}`, {
    method: "PATCH",
    body: JSON.stringify({ tier })
  }),
  previewCodexHistoryPurge: () => request<CodexHistoryPurgePreviewResponse>("/api/admin/codex-history-purge-previews", {
    method: "POST",
    body: JSON.stringify({})
  }),
  executeCodexHistoryPurge: (
    previewId: string,
    confirmation: CodexHistoryPurgeExecuteRequest["confirmation"]
  ) => request<CodexHistoryPurgeResponse>("/api/admin/codex-history-purges", {
    method: "POST",
    body: JSON.stringify({ previewId, confirmation })
  }),
  previewCliSessionCleanup: () => request<CliSessionCleanupPreviewResponse>("/api/admin/cli-session-cleanup-previews", {
    method: "POST",
    body: JSON.stringify({})
  }),
  executeCliSessionCleanup: (
    previewId: string,
    confirmation: CliSessionCleanupExecuteRequest["confirmation"]
  ) => request<CliSessionCleanupResponse>("/api/admin/cli-session-cleanups", {
    method: "POST",
    body: JSON.stringify({ previewId, confirmation })
  }),
  restartCoreServices: () =>
    request<ServiceRestartResponse>("/api/admin/service-restarts", {
      method: "POST",
      body: JSON.stringify({ scope: "CORE" })
    }),
  streamingCatalog: () =>
    request<StreamingCatalogResponse>("/api/admin/streaming/catalog"),
  startStreamingOAuth: (provider: StreamingOAuthProvider) =>
    request<StreamingOAuthStartResponse>(
      `/api/admin/streaming/providers/${encodeURIComponent(provider)}/oauth/start`,
      { method: "POST", body: JSON.stringify({}) }
    ),
  verifyStreamingAccount: (accountId: string) =>
    request<StreamingVerifyAccountResponse>(
      `/api/admin/streaming/accounts/${encodeURIComponent(accountId)}/verify`,
      { method: "POST", body: JSON.stringify({}) }
    ),
  removeStreamingAccount: (accountId: string) =>
    request<{ account: StreamingPlatformAccount }>(
      `/api/admin/streaming/accounts/${encodeURIComponent(accountId)}`,
      { method: "DELETE" }
    ),
  disconnectStreamingAuthorization: (authorizationId: string) =>
    request<StreamingDisconnectAuthorizationResponse>(
      `/api/admin/streaming/authorizations/${encodeURIComponent(authorizationId)}`,
      { method: "DELETE" }
    ),
  updateStreamingOverlaySettings: (input: UpdateStreamingOverlaySettingsInput) =>
    request<StreamingOverlaySettings>("/api/admin/streaming/overlay-settings", {
      method: "PATCH",
      body: JSON.stringify(input)
    }),
  streamingOverlaySnapshot: () =>
    request<StreamingOverlaySnapshot>("/api/admin/streaming/overlay-snapshot"),
  streamingBotSettings: () =>
    request<{ settings: StreamingBotSettings; memoryCount: number }>("/api/admin/streaming/bot/settings"),
  streamingBotModels: () =>
    request<{ models: Array<{ kind: "API" | "CLI"; providerId: string; modelId: string; label: string; available: boolean; reason: string | null }> }>("/api/admin/streaming/bot/models"),
  updateStreamingBotSettings: (input: UpdateStreamingBotSettingsInput) =>
    request<StreamingBotSettings>("/api/admin/streaming/bot/settings", {
      method: "PATCH",
      body: JSON.stringify(input)
    }),
  pauseStreamingBot: () =>
    request<StreamingBotSettings>("/api/admin/streaming/bot/pause", { method: "POST", body: JSON.stringify({}) }),
  resumeStreamingBot: () =>
    request<StreamingBotSettings>("/api/admin/streaming/bot/resume", { method: "POST", body: JSON.stringify({}) }),
  streamingBotStatus: () =>
    request<StreamingBotStatus>("/api/admin/streaming/bot/status"),
  streamingBotActivity: (limit = 50) =>
    request<{ data: StreamingBotActivity[]; pagination: { page: number; pageSize: number; totalItems: number; totalPages: number } }>(
      `/api/admin/streaming/bot/activity?limit=${Math.max(1, Math.min(limit, 200))}`
    ),
  testStreamingBot: (input: StreamingBotTestInput) =>
    request<{ reply: string | null; errorCode: string | null; model: string | null }>("/api/admin/streaming/bot/test", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  clearStreamingBotMemory: () =>
    request<{ removed: number }>("/api/admin/streaming/bot/memory/clear", {
      method: "POST",
      body: JSON.stringify({})
    }),
  searchStreamingBotMemory: (query: string, limit = 20) =>
    request<{ entries: Array<{ id: string; title: string; body: string; createdAt: string }> }>(
      `/api/admin/streaming/bot/memory/search?q=${encodeURIComponent(query)}&limit=${Math.max(1, Math.min(limit, 50))}`
    ),
  streamingBotMemory: (status: "PENDING" | "APPROVED", query = "") =>
    request<{ entries: StreamingBotReviewedMemory[] }>(`/api/admin/streaming/bot/memory?status=${status}&q=${encodeURIComponent(query)}`),
  createStreamingBotMemory: (input: CreateStreamingBotMemoryInput) =>
    request<StreamingBotReviewedMemory>("/api/admin/streaming/bot/memory", { method: "POST", body: JSON.stringify(input) }),
  updateStreamingBotMemory: (id: string, input: UpdateStreamingBotMemoryInput) =>
    request<StreamingBotReviewedMemory>(`/api/admin/streaming/bot/memory/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(input) }),
  deleteStreamingBotMemory: (id: string) =>
    request<{ deleted: boolean }>(`/api/admin/streaming/bot/memory/${encodeURIComponent(id)}`, { method: "DELETE" }),
  streamingModerationActions: () =>
    request<{ actions: StreamingModerationAction[] }>("/api/admin/streaming/bot/moderation"),
  streamingLiveContext: () =>
    request<{ generatedAt: string; bot: unknown; metrics: unknown[]; messages: unknown[]; targets: unknown[]; moderation: unknown[]; memory: unknown[]; knowledge: unknown[] }>("/api/admin/streaming/live-context"),
  streamingLiveAction: (input: { action: "REPLY"; platform: "YOUTUBE" | "TWITCH"; message: string } |
    { action: "PAUSE" } | { action: "TIMEOUT"; activityId: string; durationSeconds: 300 | 1800 } |
    { action: "UNDO"; moderationActionId: string }) =>
    request<{ ok: boolean; result: unknown }>("/api/admin/streaming/live-action", { method: "POST", body: JSON.stringify(input) }),
  timeoutStreamingModerationReview: (id: string, durationSeconds: 300 | 1800) =>
    request<StreamingModerationAction>(`/api/admin/streaming/bot/moderation/${encodeURIComponent(id)}/timeout`, { method: "POST", body: JSON.stringify({ durationSeconds }) }),
  undoStreamingModerationAction: (id: string) =>
    request<StreamingModerationAction>(`/api/admin/streaming/bot/moderation/${encodeURIComponent(id)}/undo`, { method: "POST", body: "{}" }),
  listCliMaintenanceRuns: () =>
    request<{ data: AdminOperationRun[] }>("/api/admin/cli-maintenance/runs"),
  getCliMaintenanceReplay: (runId: string, afterSequence = 0) =>
    request<CliMaintenanceReplayPayload>(
      `/api/admin/cli-maintenance/runs/${encodeURIComponent(runId)}/replay?afterSequence=${Math.max(0, Math.trunc(afterSequence))}`
    ),
  openCliMaintenanceStream: (runId: string, afterSequence = 0) => {
    if (typeof window.EventSource === "undefined") return null;
    return new window.EventSource(
      `/api/admin/cli-maintenance/runs/${encodeURIComponent(runId)}/stream?afterSequence=${Math.max(0, Math.trunc(afterSequence))}`,
      { withCredentials: true }
    );
  },
  cliMaintenanceExportUrl: (runId: string) =>
    `/api/admin/cli-maintenance/runs/${encodeURIComponent(runId)}/export`,
  openCliMaintenanceRecovery: () =>
    request<CliMaintenanceRecoveryPayload>("/api/admin/cli-maintenance/auth-handoffs/open", {
      method: "POST",
      body: JSON.stringify({})
    }),
  startCliMaintenance: (input: CliMaintenanceRequest) =>
    request<AdminOperationRun>("/api/admin/cli-maintenance/runs", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  maintenanceAutopilotStatus: () => request<MaintenanceAutopilotStatus>("/api/admin/maintenance-autopilot"),
  startMaintenanceAutopilot: () => request<MaintenanceAutopilotStatus>("/api/admin/maintenance-autopilot/runs", { method: "POST", body: JSON.stringify({}) }),
  updateMaintenanceAutopilotSchedule: (input: MaintenanceAutopilotScheduleUpdate) =>
    request<MaintenanceAutopilotStatus>("/api/admin/maintenance-autopilot/schedule", { method: "PUT", body: JSON.stringify(input) }),
  createMaintenancePlan: (input: MaintenancePlanRequest) => request<AdminOperationRun>("/api/admin/cli-maintenance/plans", { method: "POST", body: JSON.stringify(input) }),
  applyMaintenancePlan: (planId: string, input: MaintenanceApplyRequest) => request<AdminOperationRun>(`/api/admin/cli-maintenance/plans/${encodeURIComponent(planId)}/apply`, { method: "POST", body: JSON.stringify(input) }),
  detectCliUpdateAll: () =>
    request<CliUpdateAllDetection>("/api/admin/cli-maintenance/update-all/detect"),
  runCliUpdateAll: (input: CliUpdateAllRequest) =>
    request<CliUpdateAllResult>("/api/admin/cli-maintenance/update-all/run", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  createReleasePreview: (input: CreateReleasePreviewInput) =>
    request<ReleasePreview>("/api/admin/releases/previews", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  publishRelease: (input: CreateReleaseRequest) =>
    request<AdminOperationRun>("/api/admin/releases", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  listReleaseRuns: () =>
    request<{ data: AdminOperationRun[] }>("/api/admin/releases/runs"),
  listSourceControlConnections: () =>
    request<{ data: SourceControlConnection[] }>("/api/admin/source-control/connections"),
  replaceSourceControlConnection: (provider: SourceControlProvider, token: string) =>
    request<SourceControlConnection>(
      `/api/admin/source-control/connections/${encodeURIComponent(provider)}`,
      { method: "PUT", body: JSON.stringify({ token }) }
    ),
  verifySourceControlConnection: (provider: SourceControlProvider) =>
    request<SourceControlConnection>(
      `/api/admin/source-control/connections/${encodeURIComponent(provider)}/verifications`,
      { method: "POST", body: JSON.stringify({}) }
    ),
  disconnectSourceControlConnection: (provider: SourceControlProvider) =>
    request<SourceControlConnection>(
      `/api/admin/source-control/connections/${encodeURIComponent(provider)}`,
      { method: "DELETE" }
    ),
  panes: (roomId: string, options: { includeClosed?: boolean } = {}) =>
    singleFlightRequest(
      `panes:${roomId}:${options.includeClosed ? "closed" : "open"}`,
      () => request<Paginated<Pane>>(
        `/api/panes?roomId=${encodeURIComponent(roomId)}${options.includeClosed ? "&includeClosed=true" : ""}`
      )
    ),
  createPane: (
    roomId: string,
    title: string,
    mode: Pane["mode"],
    options: {
      providerId?: string | null;
      modelId?: string | null;
      cwd?: string | null;
      terminalRuntimeId?: string | null;
      vncTarget?: VncTarget | null;
      split?: Pane["split"];
    } = {}
  ) =>
    request<Pane>("/api/panes", {
      method: "POST",
      body: JSON.stringify({ roomId, title, mode, ...options })
    }),
  createRoomPanes: (roomId: string, input: CreateRoomPanesRequest) =>
    request<RoomPanesResult>(`/api/rooms/${encodeURIComponent(roomId)}/panes`, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  updatePane: (paneId: string, input: Partial<Pane>) =>
    request<Pane>(`/api/panes/${encodeURIComponent(paneId)}`, {
      method: "PATCH",
      body: JSON.stringify(input)
    }),
  movePane: (paneId: string, targetRoomId: string) =>
    request<MovePaneResult>(`/api/panes/${encodeURIComponent(paneId)}/move`, {
      method: "POST",
      body: JSON.stringify({ targetRoomId })
    }),
  taskTitleSettings: () => request<TaskTitleSettings>("/api/settings/task-titles"),
  updateTaskTitleSettings: (settings: TaskTitleSettings) => request<TaskTitleSettings>("/api/settings/task-titles", {method:"PATCH",body:JSON.stringify(settings)}),
  taskTitleAvailability: () => request<{candidates:TaskTitleCandidateStatus[];localModelAvailable?:boolean}>("/api/settings/task-titles/availability"),
  bindHarnessTitleSession:(paneId:string,sessionId:string)=>request<Pane>(`/api/panes/${encodeURIComponent(paneId)}/title/harness-session`,{method:"POST",body:JSON.stringify({sessionId})}),
  setPaneTitlePreference: (paneId:string,candidateId:string|null) => request<Pane>(`/api/panes/${encodeURIComponent(paneId)}/title/preference`,{method:"PATCH",body:JSON.stringify({candidateId})}),
  generatePaneTitle: (paneId: string) =>
    request<Pane>(`/api/panes/${encodeURIComponent(paneId)}/title/generate`, {
      method: "POST"
    }),
  paneCapabilities: (paneId: string) =>
    request<PaneCapabilityMatrix>(`/api/panes/${encodeURIComponent(paneId)}/capabilities`),
  /** `force`: the operator's own close of a Marketing Copilot pane with posts still scheduled (close-or-confirm.ts). */
  closePane: (paneId: string, force = false) =>
    request<Pane>(`/api/panes/${encodeURIComponent(paneId)}${force ? "?force=true" : ""}`, {
      method: "DELETE"
    }),
  agentSession: (paneId: string) => request<AgentPaneSession>(`/api/panes/${encodeURIComponent(paneId)}/agent-session`),
  dots: () => request<{ dots: import("@space/contracts").DotProfile[] }>("/api/dots"),
  dotCollection: (dotId: string, resource: import("@space/contracts").DotResource) =>
    request<import("@space/contracts").DotCollection>(`/api/dots/${encodeURIComponent(dotId)}/collections/${resource}`),
  dotTools: (dotId: string, roomId?: string | null) =>
    request<{ dotId: string; tools: import("@space/contracts").DotToolSummary[]; total: number; available: number }>(
      `/api/dots/${encodeURIComponent(dotId)}/tools${roomId ? `?roomId=${encodeURIComponent(roomId)}` : ""}`),
  dotApprovals: (dotId: string, sessionId: string) =>
    request<{ dotId: string; items: import("@space/contracts").DotToolInvocation[] }>(
      `/api/dots/${encodeURIComponent(dotId)}/approvals?sessionId=${encodeURIComponent(sessionId)}`),
  decideDotApproval: (dotId: string, invocationId: string, decision: "APPROVE" | "DECLINE") =>
    request<{ invocation: import("@space/contracts").DotToolInvocation; continued: boolean }>(
      `/api/dots/${encodeURIComponent(dotId)}/approvals/${encodeURIComponent(invocationId)}`, { method: "POST", body: JSON.stringify({ decision }) }),
  dotGoals: (dotId: string, sessionId?: string | null) =>
    request<{ dotId: string; items: import("@space/contracts").DotGoal[] }>(
      `/api/dots/${encodeURIComponent(dotId)}/goals${sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : ""}`),
  createDotGoal: (dotId: string, input: { sessionId: string; objective: string; milestones: string[]; criteria: string[]; budget: { maxSteps: number; maxMinutes: number } }) =>
    request<{ goal: import("@space/contracts").DotGoal }>(`/api/dots/${encodeURIComponent(dotId)}/goals`, { method: "POST", body: JSON.stringify(input) }),
  controlDotGoal: (dotId: string, goalId: string, action: "PAUSE" | "RESUME" | "CANCEL") =>
    request<{ goal: import("@space/contracts").DotGoal }>(`/api/dots/${encodeURIComponent(dotId)}/goals/${encodeURIComponent(goalId)}/control`,
      { method: "POST", body: JSON.stringify({ action }) }),
  steerDotGoal: (dotId: string, goalId: string, text: string) =>
    request<{ goal: import("@space/contracts").DotGoal }>(`/api/dots/${encodeURIComponent(dotId)}/goals/${encodeURIComponent(goalId)}/steer`,
      { method: "POST", body: JSON.stringify({ text }) }),
  dotSchedules: (dotId: string) =>
    request<{ dotId: string; items: import("@space/contracts").DotSchedule[] }>(`/api/dots/${encodeURIComponent(dotId)}/schedules`),
  createDotSchedule: (dotId: string, input: import("@space/contracts").CreateDotScheduleInput) =>
    request<{ schedule: import("@space/contracts").DotSchedule }>(`/api/dots/${encodeURIComponent(dotId)}/schedules`, { method: "POST", body: JSON.stringify(input) }),
  controlDotSchedule: (dotId: string, scheduleId: string, action: "CONFIRM" | "PAUSE" | "RESUME" | "CANCEL") =>
    request<{ schedule: import("@space/contracts").DotSchedule }>(`/api/dots/${encodeURIComponent(dotId)}/schedules/${encodeURIComponent(scheduleId)}/control`,
      { method: "POST", body: JSON.stringify({ action }) }),
  updateDot: (dotId: string, input: import("@space/contracts").UpdateDotProfile) =>
    request<{ dot: import("@space/contracts").DotProfile }>(`/api/dots/${encodeURIComponent(dotId)}`, { method: "PATCH", body: JSON.stringify(input) }),
  dotFeed: (dotId: string, page: { before?: string; after?: string; limit?: number; roomId?: string | null } = {}) => {
    const params = new URLSearchParams();
    if (page.before) params.set("before", page.before);
    if (page.after) params.set("after", page.after);
    if (page.limit) params.set("limit", String(page.limit));
    if (page.roomId) params.set("roomId", page.roomId);
    const query = params.toString();
    return request<import("@space/contracts").DotFeed>(`/api/dots/${encodeURIComponent(dotId)}/feed${query ? `?${query}` : ""}`);
  },
  markDotFeedRead: (dotId: string, cursor: string, roomId?: string | null) =>
    request<{ unread: number }>(`/api/dots/${encodeURIComponent(dotId)}/feed/read`, { method: "POST", body: JSON.stringify({ cursor, ...(roomId ? { roomId } : {}) }) }),
  dotSettings: () => request<{ settings: import("@space/contracts").DotUserSettings }>("/api/dots/settings"),
  updateDotSettings: (input: import("@space/contracts").UpdateDotUserSettings) =>
    request<{ settings: import("@space/contracts").DotUserSettings }>("/api/dots/settings", { method: "PUT", body: JSON.stringify(input) }),
  dotModels: () => request<import("@space/contracts").DotModelChoices>("/api/dots/models"),
  dotProactiveUsage: (days = 7) => request<import("@space/contracts").DotProactiveUsage>(`/api/dots/proactive/usage?days=${days}`),
  dotMemories: (dotId: string, query: { scope?: import("@space/contracts").DotMemoryScope; q?: string } = {}) => {
    const params = new URLSearchParams();
    if (query.scope) params.set("scope", query.scope);
    if (query.q?.trim()) params.set("q", query.q.trim());
    return request<{ dotId: string; items: import("@space/contracts").DotMemory[] }>(
      `/api/dots/${encodeURIComponent(dotId)}/memories${params.size ? `?${params}` : ""}`);
  },
  createDotMemory: (dotId: string, input: { text: string; scope: import("@space/contracts").DotMemoryScope; roomId?: string }) =>
    request<{ memory: import("@space/contracts").DotMemory }>(`/api/dots/${encodeURIComponent(dotId)}/memories`, { method: "POST", body: JSON.stringify(input) }),
  updateDotMemory: (dotId: string, memoryId: string, text: string) =>
    request<{ memory: import("@space/contracts").DotMemory }>(`/api/dots/${encodeURIComponent(dotId)}/memories/${encodeURIComponent(memoryId)}`,
      { method: "PATCH", body: JSON.stringify({ text }) }),
  deleteDotMemory: (dotId: string, memoryId: string) =>
    request<{ memoryId: string; deleted: boolean }>(`/api/dots/${encodeURIComponent(dotId)}/memories/${encodeURIComponent(memoryId)}`, { method: "DELETE" }),
  connectors: () => request<import("@space/contracts").ConnectorsStatus>("/api/connectors"),
  channels: () => request<import("@space/contracts").ChannelsStatus>("/api/channels"),
  askDotFromLive: (input: { roomId: string; dot: string; text: string; liveSessionId: string; requestId: string }) =>
    request<{ status: string; dot?: string; paneId?: string; watchId?: string | null; message: string }>("/api/dots/live/requests",
      { method: "POST", body: JSON.stringify(input) }),
  dotLiveStatus: (roomId: string, dot: string) =>
    request<{ status: string; dot?: string; message: string }>(`/api/dots/live/status?roomId=${encodeURIComponent(roomId)}&dot=${encodeURIComponent(dot)}`),
  createChannelLinkCode: () => request<{ code: string; expiresAt: string }>("/api/channels/link-codes", { method: "POST", body: "{}" }),
  unlinkChannelIdentity: (identityId: string) =>
    request<{ identityId: string; unlinked: boolean }>(`/api/channels/identities/${encodeURIComponent(identityId)}`, { method: "DELETE" }),
  /** Plan coWUp step 9α: the user's own Telegram bot; the token is sent once and never read back. */
  connectTelegramBot: (token: string) => request<import("@space/contracts").ChannelBotSummary>("/api/channels/telegram/bot", { method: "POST", body: JSON.stringify({ token }) }),
  testTelegramBot: () => request<{ ok: boolean; username: string | null; error: string | null }>("/api/channels/telegram/bot/test", { method: "POST", body: "{}" }),
  setTelegramSenderMode: (senderMode: import("@space/contracts").ChannelSenderMode) =>
    request<import("@space/contracts").ChannelBotSummary>("/api/channels/telegram/bot", { method: "PATCH", body: JSON.stringify({ senderMode }) }),
  disconnectTelegramBot: () => request<{ disconnected: boolean }>("/api/channels/telegram/bot", { method: "DELETE" }),
  /** Plan coWUp step 9β: the user's own Discord bot, the same way. */
  connectDiscordBot: (token: string) => request<import("@space/contracts").ChannelBotSummary>("/api/channels/discord/bot", { method: "POST", body: JSON.stringify({ token }) }),
  testDiscordBot: () => request<{ ok: boolean; username: string | null; error: string | null }>("/api/channels/discord/bot/test", { method: "POST", body: "{}" }),
  setDiscordSenderMode: (senderMode: import("@space/contracts").ChannelSenderMode) =>
    request<import("@space/contracts").ChannelBotSummary>("/api/channels/discord/bot", { method: "PATCH", body: JSON.stringify({ senderMode }) }),
  disconnectDiscordBot: () => request<{ disconnected: boolean }>("/api/channels/discord/bot", { method: "DELETE" }),
  /** A one-use consent URL (10 minutes) for another browser, from a `/api/connectors/:provider/start` URL with a login hint. */
  connectorConsentLink: (startUrl: string) => request<{ url: string; expiresAt: string }>(`${startUrl}&link=1`, { cache: "no-store" }),
  disconnectConnector: (accountId: string) =>
    request<{ accountId: string; disconnected: boolean }>(`/api/connectors/${encodeURIComponent(accountId)}`, { method: "DELETE" }),
  dotWorkspace: (dotId: string, folder = "") =>
    request<import("@space/contracts").DotWorkspaceFolder>(`/api/dots/${encodeURIComponent(dotId)}/workspace${folder ? `?folder=${encodeURIComponent(folder)}` : ""}`),
  dotDeliverables: (dotId: string) =>
    request<{ dotId: string; items: import("@space/contracts").DotDeliverable[] }>(`/api/dots/${encodeURIComponent(dotId)}/deliverables`),
  publishDotDeliverable: (dotId: string, input: { path: string; roomId: string }) =>
    request<{ deliverable: import("@space/contracts").DotDeliverable; unchanged: boolean }>(`/api/dots/${encodeURIComponent(dotId)}/deliverables`,
      { method: "POST", body: JSON.stringify(input) }),
  dotComputer: (dotId: string) => request<import("@space/contracts").DotComputer>(`/api/dots/${encodeURIComponent(dotId)}/computer`),
  stopDotComputer: (dotId: string, sessionId?: string | null) =>
    request<import("@space/contracts").DotComputerStopResult>(`/api/dots/${encodeURIComponent(dotId)}/computer/stop`,
      { method: "POST", body: JSON.stringify(sessionId ? { sessionId } : {}) }),
  dotEvalRuns: (dotId: string) => request<{ runs: import("@space/contracts").DotEvalRunSummary[] }>(`/api/dots/${encodeURIComponent(dotId)}/evals`),
  startDotEval: (dotId: string, input: { dataset: "dots-v1"; split: "tuning" | "holdout" | "all"; roomId: string; modelConfigId?: string }) =>
    request<{ evalRunId: string; paneId: string; cases: number; skipped: number }>(`/api/dots/${encodeURIComponent(dotId)}/evals`,
      { method: "POST", body: JSON.stringify(input) }),
  dotEvalReport: (dotId: string, evalRunId: string) =>
    request<import("@space/contracts").DotEvalReport>(`/api/dots/${encodeURIComponent(dotId)}/evals/${encodeURIComponent(evalRunId)}`),
  stopDotEval: (dotId: string, evalRunId: string) =>
    request<{ stopped: boolean }>(`/api/dots/${encodeURIComponent(dotId)}/evals/${encodeURIComponent(evalRunId)}/stop`, { method: "POST", body: "{}" }),
  dotToolInvocations: (dotId: string) =>
    request<{ dotId: string; items: import("@space/contracts").DotToolInvocation[]; limit: number; offset: number }>(
      `/api/dots/${encodeURIComponent(dotId)}/tool-invocations?limit=20`),
  createAgentSession: (
    paneId: string,
    input: {
      dotId?: string;
      title?: string;
      sessionId?: string | null;
      threadId?: string | null;
      selectedModelConfigId?: string | null;
      selectedToolIds?: string[] | null;
    } = {}
  ) =>
    request<AgentPaneSession>(`/api/panes/${encodeURIComponent(paneId)}/agent-session`, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  sendAgentMessage: (paneId: string, content: string, selectedModelConfigId?: string | null, selectedToolIds?: string[], artifactIds?: string[], clientRequestId?: string, acceptance?: import("@space/contracts").TaskAcceptance, context?: { sessionId?: string; dotId?: string }) =>
    request<AgentPaneSession>(`/api/panes/${encodeURIComponent(paneId)}/agent/messages`, {
      method: "POST",
      body: JSON.stringify({
        content,
        ...context,
        ...(clientRequestId ? { clientRequestId } : {}),
        ...(acceptance ? { acceptance } : {}),
        ...(selectedModelConfigId ? { selectedModelConfigId } : {}),
        ...(selectedToolIds ? { selectedToolIds } : {}),
        ...(artifactIds?.length ? { artifactIds } : {})
      })
    }),
  prepareAgentRetry: (paneId: string) => request<{ content: string; artifacts: Artifact[]; acceptance?: import("@space/contracts").TaskAcceptance }>(
    `/api/panes/${encodeURIComponent(paneId)}/agent/prepare-retry`, { method: "POST", body: "{}" }
  ),
  interruptAgent: (paneId: string) =>
    request<AgentPaneSession>(`/api/panes/${encodeURIComponent(paneId)}/agent/interrupt`, {
      method: "POST",
      body: JSON.stringify({})
    }),
  updateAgentSettings: (
    paneId: string,
    input: {
      title?: string;
      selectedModelConfigId?: string | null;
      selectedToolIds?: string[] | null;
      permissionMode?: PermissionMode | null;
      collaborationMode?: CollaborationMode;
      fullAccessConfirmed?: boolean;
    }
  ) =>
    request<AgentPaneSession>(`/api/panes/${encodeURIComponent(paneId)}/agent/settings`, {
      method: "PATCH",
      body: JSON.stringify(input)
    }),
  updateAgentGoal: (paneId: string, objective: string) =>
    request<AgentPaneSession>(`/api/panes/${encodeURIComponent(paneId)}/agent/goal`, {
      method: "PUT",
      body: JSON.stringify({ objective })
    }),
  clearAgentGoal: (paneId: string) =>
    request<AgentPaneSession>(`/api/panes/${encodeURIComponent(paneId)}/agent/goal`, {
      method: "DELETE"
    }),
  cliRuntimes: (options?: { allowStale?: boolean }) => loadCliRuntimes(options),
  cliRuntimesSnapshot,
  warmCliRuntimes,
  invalidateCliRuntimes,
  cliRuntimeSettings: (options?: { forceRefresh?: boolean }) => loadCliRuntimeSettings(options),
  cliRuntimeSettingsSnapshot,
  warmCliRuntimeSettings,
  invalidateCliRuntimeSettings,
  resetCliRuntimeSettingsCache,
  cliProviderSettings: () => request<CliProviderSettingsResponse>("/api/cli/providers"),
  updateCliProviderSetting: (providerId: string, enabled: boolean) =>
    request<CliProviderSettingsResponse>(`/api/cli/providers/${encodeURIComponent(providerId)}`, {
      method: "PATCH",
      body: JSON.stringify({ enabled })
    }),
  updateAllCliProviders: (enabled: boolean) =>
    request<CliProviderSettingsResponse>("/api/cli/providers/toggle-all", {
      method: "POST",
      body: JSON.stringify({ enabled })
    }),
  cliRuntimeRestart: async (runtimeId: string) => {
    const result = await request<CliRuntimeRestartSessionsResult>(`/api/admin/cli/runtime/${encodeURIComponent(runtimeId)}/restart`, {
      method: "POST"
    });
    invalidateCliRuntimeSettings();
    return result;
  },
  cliRuntimeRestartAll: async () => {
    const result = await request<CliRuntimeRestartAllResult>("/api/admin/cli/runtime/restart-all", {
      method: "POST"
    });
    invalidateCliRuntimeSettings();
    return result;
  },
  restartHarness: async () => {
    const result = await request<HarnessMaintenanceRestartResult>("/api/admin/harness/restart", { method: "POST" });
    invalidateCliRuntimeSettings();
    return result;
  },
  updateHarnessEnabled: async (input: UpdateHarnessEnabledInput) => {
    const result = await request<UpdateHarnessEnabledResult>("/api/admin/harness/enabled", {
      method: "PATCH",
      body: JSON.stringify(input)
    });
    invalidateCliRuntimeSettings();
    return result;
  },
  listCliAccountProfiles: (runtimeId: string, options: { forceRefresh?: boolean } = {}) =>
    fetchCliAccountProfiles.load(runtimeId, options.forceRefresh),
  createCliAccountProfile: async (input: CreateCliAccountProfileInput) => {
    const result = await request<CreateCliAccountProfileResponse>(
      `/api/cli/runtimes/${encodeURIComponent(input.runtimeId)}/account-profiles`,
      {
        method: "POST",
        body: JSON.stringify(input)
      }
    );
    invalidateCliRuntimeSettings();
    fetchCliAccountProfiles.invalidate(input.runtimeId);
    return result;
  },
  updateCliAccountProfile: async (runtimeId: string, profileId: string, input: UpdateCliAccountProfileInput) => {
    const result = await request<UpdateCliAccountProfileResponse>(
      `/api/cli/runtimes/${encodeURIComponent(runtimeId)}/account-profiles/${encodeURIComponent(profileId)}`,
      { method: "PATCH", body: JSON.stringify(input) }
    );
    invalidateCliRuntimeSettings();
    fetchCliAccountProfiles.invalidate(runtimeId);
    return result;
  },
  cliAccountIdentities: (refresh = false) =>
    request<CliAccountIdentitiesResponse>(`/api/cli/account-identities${refresh ? "?refresh=1" : ""}`),
  cliAccountBalance: (runtimeId: string) =>
    request<import("@space/contracts").CliAccountBalance>(`/api/cli/runtimes/${encodeURIComponent(runtimeId)}/account-balance`),
  getCliAccountProfileDetails: (runtimeId: string, profileId: string) =>
    request<CliAccountProfileDetailsResponse>(
      `/api/cli/runtimes/${encodeURIComponent(runtimeId)}/account-profiles/${encodeURIComponent(profileId)}/details`
    ),
  removeCliAccountProfile: async (runtimeId: string, profileId: string) => {
    const result = await request<RemoveCliAccountProfileResponse>(
      `/api/cli/runtimes/${encodeURIComponent(runtimeId)}/account-profiles/${encodeURIComponent(profileId)}`,
      { method: "DELETE" }
    );
    invalidateCliRuntimeSettings();
    fetchCliAccountProfiles.invalidate(runtimeId);
    return result;
  },
  modelCapabilities: () => request<{ profiles: import("@space/contracts").ModelCapabilityProfileV1[]; state: import("@space/contracts").ToolRoutingStateV1 }>("/api/model-capabilities"),
  effectiveToolRouting: (runtimeId: string, modelId: string) => request<import("@space/contracts").EffectiveToolPlanV1>(
    "/api/agent-tools/effective?" + new URLSearchParams({ runtimeId, modelId })),
  saveToolRouting: (input: { expectedRevision: number; enabledRuntimeIds: string[]; overrides: import("@space/contracts").ToolRoutingOverride[] }) =>
    request<import("@space/contracts").ToolRoutingStateV1>("/api/agent-tools/policies", { method: "PUT", body: JSON.stringify(input) }),
  agentToolsCatalog: () => request<AgentToolsCatalogResponse>("/api/agent-tools/catalog"),
  agentToolsUsage: () => request<import("./features/agent-tools/agent-tools-usage.js").AgentToolsUsage>("/api/agent-tools/usage"),
  updateAgentToolAssignment: (toolId: string, input: UpdateAgentToolAssignmentInput) =>
    request<AgentToolAssignment>(`/api/agent-tools/assignments/${encodeURIComponent(toolId)}`, {
      method: "PATCH",
      body: JSON.stringify(input)
    }),
  deleteAgentToolAssignment: (toolId: string) =>
    request<{ toolId: string; deleted: true }>(`/api/agent-tools/assignments/${encodeURIComponent(toolId)}`, {
      method: "DELETE"
    }),
  applyAgentTools: (assignments: ApplyAgentToolsInput["assignments"]) =>
    request<ApplyAgentToolsResult>("/api/agent-tools/apply", {
      method: "POST",
      body: JSON.stringify({ assignments })
    }),
  agentToolLaunchTask: (input: AgentToolLaunchTaskInput) =>
    request<AgentToolLaunchTaskResponse>("/api/agent-tools/launch", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  cliGlobalEgress: () => request<CliGlobalEgressStatus>("/api/cli/egress"),
  updateCliGlobalEgress: async (routeId: CliEgressRouteId) => {
    const result = await request<UpdateCliGlobalEgressResult>("/api/cli/egress/route", {
      method: "PUT",
      body: JSON.stringify({ routeId })
    });
    invalidateCliRuntimeSettings();
    return result;
  },
  replaceCliEgressProfile: async (profileId: CliVpnProfileId, config: string) => {
    const result = await request<CliVpnConnection>(`/api/cli/egress/profiles/${encodeURIComponent(profileId)}`, {
      method: "PUT",
      body: JSON.stringify({ config })
    });
    invalidateCliRuntimeSettings();
    return result;
  },
  verifyCliEgressProfile: async (profileId: CliVpnProfileId) => {
    const result = await request<CliVpnConnection>(`/api/cli/egress/profiles/${encodeURIComponent(profileId)}/verify`, {
      method: "POST",
      body: JSON.stringify({})
    });
    invalidateCliRuntimeSettings();
    return result;
  },
  removeCliEgressProfile: async (profileId: CliVpnProfileId) => {
    const result = await request<CliVpnConnection>(`/api/cli/egress/profiles/${encodeURIComponent(profileId)}`, { method: "DELETE" });
    invalidateCliRuntimeSettings();
    return result;
  },
  rotateCliMullvadCity: async () => {
    const result = await request<CliVpnConnection>("/api/cli/egress/profiles/mullvad/random-city", { method: "POST", body: JSON.stringify({}) });
    invalidateCliRuntimeSettings();
    return result;
  },
  rotateCliNordCity: async () => {
    const result = await request<CliVpnConnection>("/api/cli/egress/profiles/nord/random-city", { method: "POST", body: JSON.stringify({}) });
    invalidateCliRuntimeSettings();
    return result;
  },
  cliVpnRoutingStatus: () => request<CliVpnRoutingStatus>("/api/cli/vpn/routing-status"),
  cliVpnStatus: () => request<CliVpnConnection>("/api/cli/vpn"),
  replaceCliVpnProfile: async (config: string) => {
    const result = await request<CliVpnConnection>("/api/cli/vpn/profile", {
      method: "PUT",
      body: JSON.stringify({ config })
    });
    invalidateCliRuntimeSettings();
    return result;
  },
  verifyCliVpnProfile: async () => {
    const result = await request<CliVpnConnection>("/api/cli/vpn/verify", {
      method: "POST",
      body: JSON.stringify({})
    });
    invalidateCliRuntimeSettings();
    return result;
  },
  removeCliVpnProfile: async () => {
    const result = await request<CliVpnConnection>("/api/cli/vpn/profile", { method: "DELETE" });
    invalidateCliRuntimeSettings();
    return result;
  },
  appDiagnosticsStatus: () => request<AppDiagnosticsStatus>("/api/app-diagnostics"),
  transferStatus: () => request<TransferStatus>("/api/transfer", { cache: "no-store" }),
  transferPair: (card: string, code: string) => request<{ pairingCode: string }>("/api/transfer/pair", { method: "POST", body: JSON.stringify({ card, code }) }),
  transferRun: (action: TransferAction, dryRun = false) => request<{ job: TransferJob }>("/api/transfer/run", { method: "POST", body: JSON.stringify({ action, dryRun }) }),
  deployQueueTicket: (id: string) => request<{ ticket: import("@space/contracts").DeployQueueTicket }>(`/api/admin/deploy-queue/tickets/${encodeURIComponent(id)}`, { cache: "no-store" }),
  deployQueue: () => request<DeployQueueReport>("/api/admin/deploy-queue", { cache: "no-store" }),
  releases: () => request<ReleasesReport>("/api/admin/releases", { cache: "no-store" }),
  promoteRelease: () => request<ReleaseActionResponse>("/api/admin/releases/promote", { method: "POST" }),
  serverOps: () => request<ServerOpsStatus>("/api/admin/server-ops", { cache: "no-store" }),
  runServerOp: (op: "clean-disk" | "deploy-remotes" | "clean-worktrees" | "restart", service?: ServerOpsService) =>
    request<{ status: string; message: string }>(`/api/admin/server-ops/${op}`, { method: "POST", body: JSON.stringify(service ? { service } : {}) }),
  approveHotfix: (ticketId: string) =>
    request<ReleaseActionResponse>(`/api/admin/releases/hotfixes/${encodeURIComponent(ticketId)}/approve`, { method: "POST" }),
  updateAppDiagnosticsStatus: (isEnabled: boolean) =>
    request<AppDiagnosticsStatus>("/api/admin/app-diagnostics", {
      method: "PATCH",
      body: JSON.stringify({ isEnabled })
    }),
  activityLog: (query?: {
    roomId?: string;
    action?: string;
    actorUserId?: string;
    hasReason?: boolean;
    page?: number;
    pageSize?: number;
  }) => {
    const params = new URLSearchParams();
    if (query?.roomId) params.set("roomId", query.roomId);
    if (query?.action) params.set("action", query.action);
    if (query?.actorUserId) params.set("actorUserId", query.actorUserId);
    if (query?.hasReason !== undefined) params.set("hasReason", String(query.hasReason));
    if (query?.page) params.set("page", String(query.page));
    if (query?.pageSize) params.set("pageSize", String(query.pageSize));
    const suffix = params.toString();
    return request<Paginated<ActivityLogEvent>>(`/api/activity-log${suffix ? `?${suffix}` : ""}`);
  },
  modules: () => request<ModulesView>("/api/admin/modules"),
  setModule: (id: string, enabled: boolean) =>
    request<{ restarting: boolean; modules: string[] }>(`/api/admin/modules/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify({ enabled }) }),
  removeModuleFiles: (id: string) => request<{ removedBytes: number }>(`/api/admin/modules/${encodeURIComponent(id)}/files`, { method: "DELETE" }),
  activityLogSettings: () => request<ActivityLogSettings>("/api/activity-log/settings"),
  updateActivityLogSettings: (enabled: boolean) =>
    request<ActivityLogSettings>("/api/admin/activity-log/settings", {
      method: "PATCH",
      body: JSON.stringify({ enabled })
    }),
  acquireAppDiagnosticsVideoLease: (input: { clientId: string; pageClientId: string }) =>
    request<AppDiagnosticsVideoLease>("/api/admin/app-diagnostics/video-leases", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  heartbeatAppDiagnosticsVideoLease: (leaseId: string, captureId: string) =>
    request<AppDiagnosticsVideoLease>(
      `/api/admin/app-diagnostics/video-leases/${encodeURIComponent(leaseId)}/heartbeats`,
      {
        method: "POST",
        body: JSON.stringify({ captureId })
      }
    ),
  releaseAppDiagnosticsVideoLease: (leaseId: string) =>
    request<AppDiagnosticsVideoLease>(
      `/api/admin/app-diagnostics/video-leases/${encodeURIComponent(leaseId)}`,
      { method: "DELETE" }
    ),
  uploadAppDiagnosticsVideoSegment: (
    input: {
      leaseId: string;
      sequence: number;
      startedAt: string;
      endedAt: string;
      firstEventSequence: number;
      lastEventSequence: number;
      mimeType: string;
    },
    bytes: Uint8Array
  ) => {
    const query = new URLSearchParams({
      startedAt: input.startedAt,
      endedAt: input.endedAt,
      firstEventSequence: String(input.firstEventSequence),
      lastEventSequence: String(input.lastEventSequence)
    });
    const body = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(body).set(bytes);
    return request<AppDiagnosticsSegmentMetadata>(
      `/api/admin/app-diagnostics/video-segments/${encodeURIComponent(input.leaseId)}/${input.sequence}?${query}`,
      {
        method: "POST",
        headers: { "Content-Type": "video/webm" },
        body
      }
    );
  },
  appDiagnosticsSegments: (query: AppDiagnosticsSegmentListQuery = { page: 1, pageSize: 25 }) => {
    const params = new URLSearchParams({
      page: String(query.page),
      pageSize: String(query.pageSize),
      ...(query.captureId ? { captureId: query.captureId } : {}),
      ...(query.kind ? { kind: query.kind } : {})
    });
    return request<{
      data: AppDiagnosticsSegmentMetadata[];
      pagination: { page: number; pageSize: number; totalItems: number; totalPages: number };
    }>(`/api/admin/app-diagnostics/segments?${params}`);
  },
  cliRuntimeDisablePreview: (runtimeId: string) =>
    request<CliRuntimeDisablePreview>(
      `/api/cli/runtime-settings/${encodeURIComponent(runtimeId)}/disable-preview`,
      { method: "POST", body: JSON.stringify({}) }
    ),
  updateCliRuntimeSetting: async (runtimeId: string, input: UpdateCliRuntimeSettingInput) => {
    const result = await request<UpdateCliRuntimeSettingResult>(
      `/api/cli/runtime-settings/${encodeURIComponent(runtimeId)}`,
      { method: "PATCH", body: JSON.stringify(input) }
    );
    invalidateCliRuntimes({ runtimeId, enabled: result.setting.enabled });
    invalidateCliRuntimeSettings();
    return result;
  },
  updateCliRuntimeVpn: async (runtimeId: string, input: UpdateCliRuntimeVpnInput) => {
    const result = await request<UpdateCliRuntimeVpnResult>(
      `/api/cli/runtime-settings/${encodeURIComponent(runtimeId)}/vpn`,
      { method: "PATCH", body: JSON.stringify(input) }
    );
    invalidateCliRuntimeSettings();
    return result;
  },
  updateHarnessVpn: async (input: UpdateCliRuntimeVpnInput) => {
    const result = await request<UpdateHarnessVpnResult>("/api/admin/harness/vpn", {
      method: "PATCH",
      body: JSON.stringify(input)
    });
    invalidateCliRuntimeSettings();
    return result;
  },
  restartCliRuntimeVpnSessions: async (runtimeId: string) => {
    const result = await request<RestartCliRuntimeVpnSessionsResult>(
      `/api/cli/runtime-settings/${encodeURIComponent(runtimeId)}/vpn/restart-required`,
      { method: "POST", body: JSON.stringify({}) }
    );
    invalidateCliRuntimeSettings();
    return result;
  },
  cliLogin: async (roomId: string, runtimeId: string) => {
    const result = await request<CliLoginResponse>(`/api/rooms/${encodeURIComponent(roomId)}/cli-login`, {
      method: "POST",
      body: JSON.stringify({ runtimeId })
    });
    invalidateCliRuntimes();
    invalidateCliRuntimeSettings();
    return result;
  },
  reportCliClientEvent: (input: CliTerminalClientEventInput) =>
    request<CliTerminalClientEventResponse>("/api/cli/client-events", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  activeCliSession: (
    paneId: string,
    options: { includeTranscript?: boolean; compactTranscript?: boolean } = {}
  ) => loadActiveCliSession(paneId, options),
  clearActiveCliSessionFlight: (paneId: string) => clearActiveCliSessionFlight(paneId),
  cliModelSettings: (paneId: string) =>
    request<PaneCliModelSettings>(`/api/panes/${encodeURIComponent(paneId)}/cli/model-settings`),
  cliModelSettingsStatus: (paneId: string) =>
    requestWithTimeout<PaneCliModelSettingsStatus>(
      `/api/panes/${encodeURIComponent(paneId)}/cli/model-settings/status`,
      8_000,
      "CLI model settings status request timed out."
    ),
  setCliTerminalControlLease: (paneId: string, leaseId: string | null) => {
    if (leaseId) cliTerminalControlLeaseByPane.set(paneId, leaseId);
    else cliTerminalControlLeaseByPane.delete(paneId);
  },
  updateCliModelSettings: (
    paneId: string,
    input: {
      expectedSessionId: string;
      modelId: string;
      reasoningEffort: string;
      continueActiveTurn?: boolean;
    }
  ) =>
    request<UpdatePaneCliModelSettingsResult>(`/api/panes/${encodeURIComponent(paneId)}/cli/model-settings`, {
      method: "PATCH",
      headers: cliTerminalControlHeaders(paneId),
      body: JSON.stringify(input)
    }),
  cliTurnActivity: (paneId: string, marker: string) =>
    request<PaneCliTurnActivityResponse>(
      `/api/panes/${encodeURIComponent(paneId)}/cli/turn-activity?marker=${encodeURIComponent(marker)}`
    ),
  paneWorkingTime: (paneId: string) =>
    request<{ paneId: string; cumulativeWorkingMs: number; isWorking: boolean; state: string }>(
      `/api/panes/${encodeURIComponent(paneId)}/working-time`
    ),
  paneTimeline: (paneId: string) =>
    request<{ paneId: string; tasks: Array<{ title: string; status: string; startedAt: string | null; completedAt: string | null; durationMs: number | null }> }>(
      `/api/panes/${encodeURIComponent(paneId)}/timeline`
    ),
  createCliSession: (
    paneId: string,
    input: {
      runtimeId: string;
      accountProfileId?: string | null;
      modelId?: string | null;
      reasoningEffort?: Pane["reasoningEffort"];
      cwd?: string | null;
      forceRestart?: boolean;
      resume?: boolean;
      includeTranscript?: boolean;
    }
  ) =>
    request<PaneCliSessionResponse>(`/api/panes/${encodeURIComponent(paneId)}/cli/session`, {
      method: "POST",
      headers: cliTerminalControlHeaders(paneId),
      body: JSON.stringify(input)
    }),
  resumeCliSession: (paneId: string, input: { taskId: string } | { threadId: string }) =>
    request<ResumePaneCliSessionResponse>(`/api/panes/${encodeURIComponent(paneId)}/cli/resume`, {
      method: "POST",
      headers: cliTerminalControlHeaders(paneId),
      body: JSON.stringify(input)
    }),
  /** Resumes a pane the Sleeping-panes sweep stopped; false for any other pane (nothing starts). */
  wakeCliPane: (paneId: string) =>
    request<{ woke: boolean }>(`/api/panes/${encodeURIComponent(paneId)}/cli/wake`, { method: "POST", body: "{}" }),
  interruptCliSession: (paneId: string, reason?: string) =>
    request<PaneCliSessionResponse>(`/api/panes/${encodeURIComponent(paneId)}/cli/interrupt`, {
      method: "POST",
      headers: cliTerminalControlHeaders(paneId),
      body: JSON.stringify(reason ? { reason } : {})
    }),
  abortCliTurn: (paneId: string) =>
    request<{ ok: true; isTurnActive: boolean }>(`/api/panes/${encodeURIComponent(paneId)}/cli/turn-abort`, {
      method: "POST",
      headers: cliTerminalControlHeaders(paneId)
    }),
  /** Types a prompt into another pane's agent through Space Control's send (ADMIN/OPERATOR); a busy CLI refuses it. */
  sendPanePrompt: (paneId: string, text: string) =>
    request<{ submitted?: boolean; status?: string; detail?: string }>(`/api/panes/${encodeURIComponent(paneId)}/cli/prompt`, { method: "POST", body: JSON.stringify({ text }) }),
  submitLocalCliDraft: (paneId: string, input: { submissionId: string; expectedSessionId: string; text: string; imagePaths?: string[]; imageOffsets?: number[] }) =>
    request<{ submissionId: string; sessionId: string; status: "SENT" | "UNCERTAIN" | "REJECTED"; reason?: string }>(`/api/panes/${encodeURIComponent(paneId)}/cli/local-composer/submissions`, {
      method: "POST", headers: cliTerminalControlHeaders(paneId), body: JSON.stringify(input)
    }),
  localCliSubmission: (paneId: string, submissionId: string) =>
    request<{ submissionId: string; sessionId: string | null; status: "SENT" | "UNCERTAIN" | "REJECTED" | "NOT_FOUND"; reason?: string }>(`/api/panes/${encodeURIComponent(paneId)}/cli/local-composer/submissions/${encodeURIComponent(submissionId)}`),
  uploadCliFiles: (input: { paneId: string; source: PaneCliUploadSource; files: File[] }) => {
    const params = new URLSearchParams({ source: input.source });
    const form = new FormData();
    input.files.forEach((file) => form.append("file", file, file.name || "upload"));
    return request<PaneCliUploadResponse>(`/api/panes/${encodeURIComponent(input.paneId)}/cli/uploads?${params.toString()}`, {
      method: "POST",
      headers: cliTerminalControlHeaders(input.paneId),
      body: form
    });
  },
  reportCliClipboardDebug: ({ paneId, ...input }: CliClipboardDebugReportInput) =>
    request<{ ok: true; requestId: string }>(`/api/panes/${encodeURIComponent(paneId)}/cli/clipboard-debug`, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  cliTerminalWebSocketUrl: (
    ticket: PaneCliWebSocketToken,
    options: {
      clientMode?: "INTERACTIVE" | "OBSERVER";
      leaseId?: string | null;
      initialCols?: number;
      initialRows?: number;
    } = {}
  ) => {
    const params = new URLSearchParams({
      sessionId: ticket.sessionId,
      token: ticket.token
    });
    const hasInitialCols = options.initialCols !== undefined;
    const hasInitialRows = options.initialRows !== undefined;
    if (hasInitialCols !== hasInitialRows) {
      throw new RangeError("Initial terminal columns and rows must be provided together.");
    }
    if (hasInitialCols && hasInitialRows) {
      if (
        !Number.isInteger(options.initialCols) ||
        options.initialCols! < 2 ||
        options.initialCols! > 400 ||
        !Number.isInteger(options.initialRows) ||
        options.initialRows! < 2 ||
        options.initialRows! > 200
      ) {
        throw new RangeError("Initial terminal geometry is outside the supported bounds.");
      }
      params.set("initialCols", String(options.initialCols));
      params.set("initialRows", String(options.initialRows));
    }
    if (typeof window === "undefined") {
      return `/api/panes/${encodeURIComponent(ticket.paneId)}/cli/terminal?${params.toString()}`;
    }
    params.set("protocolVersion", "2");
    params.set("browserClientId", cliTerminalBrowserClientId());
    params.set("tabLineageId", cliTerminalTabLineageId());
    params.set("pageClientId", cliTerminalPageClientId());
    params.set("clientMode", options.clientMode ?? "INTERACTIVE");
    if (options.leaseId) params.set("leaseId", options.leaseId);
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${protocol}//${window.location.host}/api/panes/${encodeURIComponent(ticket.paneId)}/cli/terminal?${params.toString()}`;
  },
  browserStatus: () => request<BrowserStatusPayload>("/api/browser/status"),
  youtubeAccounts: (paneId: string) => request<YouTubeAccounts>(`/api/panes/${encodeURIComponent(paneId)}/youtube/accounts`),
  browserAccounts: (paneId: string) => request<YouTubeAccounts>(`/api/panes/${encodeURIComponent(paneId)}/browser/accounts`),
  selectBrowserAccount: (paneId: string, profileId: string | null, options: { signIn?: boolean } = {}) =>
    request<YouTubeAccountSelection>(`/api/panes/${encodeURIComponent(paneId)}/browser/accounts`, { method: "PUT", body: JSON.stringify(options.signIn ? { profileId, signIn: true } : { profileId }) }),
  selectYouTubeAccount: (paneId: string, profileId: string | null, options: { signIn?: boolean } = {}) =>
    request<YouTubeAccountSelection>(`/api/panes/${encodeURIComponent(paneId)}/youtube/accounts`, { method: "PUT", body: JSON.stringify(options.signIn ? { profileId, signIn: true } : { profileId }) }),
  youtubePlayback: (paneId: string) => request<{ playback: YouTubePlayback | null }>(`/api/panes/${encodeURIComponent(paneId)}/youtube/playback`),
  saveYouTubePlayback: (paneId: string, playback: YouTubePlayback) =>
    request<{ ok: true }>(`/api/panes/${encodeURIComponent(paneId)}/youtube/playback`, { method: "PUT", body: JSON.stringify(playback), keepalive: true }),
  watchYouTube: (paneId: string) => request<{ currentUrl: string | null }>(`/api/panes/${encodeURIComponent(paneId)}/youtube/watch`, { method: "POST", body: "{}" }),
  youtubeVideoText: (paneId: string, videoId: string, kind: "summary" | "transcript") =>
    request<{ text: string; model: string }>(`/api/panes/${encodeURIComponent(paneId)}/youtube/summary`, { method: "POST", body: JSON.stringify({ videoId, kind }) }),
  /** The YouTube pane's Download: the video at full resolution into the Video library; `rightsConfirmed` is the operator's click. */
  youtubeDownload: (paneId: string, videoId: string, title: string) =>
    request<{ job: VideoJob }>(`/api/panes/${encodeURIComponent(paneId)}/youtube/download`, { method: "POST", body: JSON.stringify({ videoId, title: title.slice(0, 200), rightsConfirmed: true }) }),
  /** The download's job; the server answers when it ends or after 20 s. */
  youtubeDownloadJob: (paneId: string, jobId: string) =>
    request<{ job: VideoJob }>(`/api/panes/${encodeURIComponent(paneId)}/youtube/download/${encodeURIComponent(jobId)}`, { cache: "no-store" }),
  browserSession: (paneId: string) => request<PaneBrowserSessionResponse>(`/api/panes/${encodeURIComponent(paneId)}/browser/session`),
  startBrowserSession: (
    paneId: string,
    input: { viewport?: BrowserSessionViewport; targetUrl?: string | null; ownerAgentId?: string | null; streamMode?: BrowserStreamMode; includeInitialFrame?: boolean } = {}
  ) =>
    request<PaneBrowserSessionResponse>(`/api/panes/${encodeURIComponent(paneId)}/browser/session`, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  updateBrowserSession: (paneId: string, input: { viewport?: BrowserSessionViewport; targetUrl?: string; streamMode?: BrowserStreamMode }) =>
    request<PaneBrowserSessionResponse>(`/api/panes/${encodeURIComponent(paneId)}/browser/session`, {
      method: "PATCH",
      body: JSON.stringify(input)
    }),
  navigateBrowser: (paneId: string, url: string) =>
    request<PaneBrowserSessionResponse>(`/api/panes/${encodeURIComponent(paneId)}/browser/navigate`, {
      method: "POST",
      body: JSON.stringify({ url })
    }),
  setBrowserViewport: (paneId: string, viewport: BrowserSessionViewport, dimensions?: { width: number; height: number }) =>
    request<PaneBrowserSessionResponse>(`/api/panes/${encodeURIComponent(paneId)}/browser/viewport`, {
      method: "POST",
      body: JSON.stringify({ viewport, dimensions })
    }),
  browserAction: (
    paneId: string,
    input:
      | { type: "screenshot" | "extract_text"; sessionId?: string }
      | { type: "click"; x: number; y: number; sessionId?: string }
      | { type: "type"; text: string; sessionId?: string }
      | { type: "scroll"; deltaX?: number; deltaY: number; sessionId?: string }
      | { type: "navigate"; url: string; sessionId?: string }
      | { type: "set_viewport"; viewport: BrowserSessionViewport; sessionId?: string }
      | { type: "diagnostics"; includeNetwork?: boolean; limit?: number; sessionId?: string }
      | { type: "record"; durationMs?: number; intervalMs?: number; format?: "frames" | "gif" | "webm" | "both"; sessionId?: string }
      | { type: "select_state"; sessionId?: string }
      | { type: "select_choose"; index: number; sessionId?: string }
  ) =>
    request<BrowserToolActionResult>(`/api/panes/${encodeURIComponent(paneId)}/browser/action`, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  browserFrame: (paneId: string, sessionId: string) => {
    const params = new URLSearchParams({ sessionId });
    return request<BrowserFrame>(`/api/panes/${encodeURIComponent(paneId)}/browser/frame?${params.toString()}`);
  },
  browserBookmarks: (paneId: string) => request<BrowserBookmarkListResponse>(`/api/panes/${encodeURIComponent(paneId)}/browser/bookmarks`),
  addBrowserBookmark: (paneId: string, input: { title?: string; url?: string } = {}) =>
    request<BrowserBookmarkListResponse>(`/api/panes/${encodeURIComponent(paneId)}/browser/bookmarks`, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  openBrowserBookmark: (paneId: string, bookmarkId: string) =>
    request<PaneBrowserSessionResponse>(`/api/panes/${encodeURIComponent(paneId)}/browser/bookmarks/open`, {
      method: "POST",
      body: JSON.stringify({ bookmarkId })
    }),
  importBrowserBookmarks: (paneId: string, file: File) => {
    const form = new FormData();
    form.append("file", file, file.name || "Bookmarks");
    return request<BrowserBookmarkImportResponse>(`/api/panes/${encodeURIComponent(paneId)}/browser/bookmarks/import`, {
      method: "POST",
      body: form
    });
  },
  browserBookmarksExportUrl: (paneId: string) => `/api/panes/${encodeURIComponent(paneId)}/browser/bookmarks/export`,
  stopBrowserSession: (paneId: string) =>
    request<{ ok: true; paneId: string }>(`/api/panes/${encodeURIComponent(paneId)}/browser/stop`, {
      method: "POST",
      body: JSON.stringify({})
    }),
  browserFrameWebSocketUrl: (ticket: BrowserFrameToken) => {
    const params = new URLSearchParams({
      sessionId: ticket.sessionId,
      token: ticket.token
    });
    if (typeof window === "undefined") {
      return `/api/panes/${encodeURIComponent(ticket.paneId)}/browser/frames?${params.toString()}`;
    }
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${protocol}//${window.location.host}/api/panes/${encodeURIComponent(ticket.paneId)}/browser/frames?${params.toString()}`;
  },
  browserStreamWebSocketUrl: (ticket: BrowserFrameToken, mode: BrowserStreamMode = "AUTO") => {
    const params = new URLSearchParams({ sessionId: ticket.sessionId, token: ticket.token, mode, frameAck: "1" });
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    if (!window.location.host) {
      return `/api/panes/${encodeURIComponent(ticket.paneId)}/browser/stream?${params.toString()}`;
    }
    return `${protocol}//${window.location.host}/api/panes/${encodeURIComponent(ticket.paneId)}/browser/stream?${params.toString()}`;
  },
  browserStreamTicket: (paneId: string) =>
    request<BrowserStreamTicketResponse>(`/api/panes/${encodeURIComponent(paneId)}/browser/stream-ticket`, {
      method: "POST",
      body: JSON.stringify({})
    }),
  browserAudioWebSocketUrl: (ticket: BrowserFrameToken) => {
    const params = new URLSearchParams({ sessionId: ticket.sessionId, token: ticket.token });
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    if (!window.location.host) {
      return `/api/panes/${encodeURIComponent(ticket.paneId)}/browser/audio?${params.toString()}`;
    }
    return `${protocol}//${window.location.host}/api/panes/${encodeURIComponent(ticket.paneId)}/browser/audio?${params.toString()}`;
  },
  browserAudioStreamTicket: (paneId: string) =>
    request<BrowserStreamTicketResponse>(`/api/panes/${encodeURIComponent(paneId)}/browser/audio-ticket`, {
      method: "POST",
      body: JSON.stringify({})
    }),
  vncPresets: () => request<VncPresetListResponse>("/api/vnc-presets"),
  vncStreamWebSocketUrl: (paneId: string, host: string, port: number) => {
    const params = new URLSearchParams({ host, port: String(port) });
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    if (!window.location.host) {
      return `/api/panes/${encodeURIComponent(paneId)}/vnc/stream?${params.toString()}`;
    }
    return `${protocol}//${window.location.host}/api/panes/${encodeURIComponent(paneId)}/vnc/stream?${params.toString()}`;
  },
  /** The pane browser's network route (plan clipboard:iLvBs5eOMZjF); PUT restarts a running browser on it. */
  browserRoute: (paneId: string) => request<{ route: FreelanceEgressRoute; routes?: FreelanceEgressRoute[] }>(`/api/panes/${encodeURIComponent(paneId)}/browser/route`),
  setBrowserRoute: (paneId: string, route: FreelanceEgressRoute) => request<{ route: FreelanceEgressRoute; restarted: boolean }>(
    `/api/panes/${encodeURIComponent(paneId)}/browser/route`, { method: "PUT", body: JSON.stringify({ route }) }),
  browserPages: (paneId: string) =>
    request<BrowserPageListPayload>(`/api/panes/${encodeURIComponent(paneId)}/browser/pages`),
  createBrowserPage: (paneId: string, input: CreateBrowserPageInput = { activate: true }) =>
    request<BrowserPageListPayload>(`/api/panes/${encodeURIComponent(paneId)}/browser/pages`, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  activateBrowserPage: (paneId: string, pageId: string) =>
    request<BrowserPageListPayload>(`/api/panes/${encodeURIComponent(paneId)}/browser/pages/${encodeURIComponent(pageId)}/activate`, {
      method: "POST"
    }),
  /** Scrolls what waits for the operator on that tab (a reCAPTCHA, a code, an empty required field, Submit) into view. */
  revealBrowserNeed: (paneId: string, pageId: string) =>
    request<{ revealed: string | null }>(`/api/panes/${encodeURIComponent(paneId)}/browser/pages/${encodeURIComponent(pageId)}/reveal`, { method: "POST" }),
  pickBrowserElement: (paneId: string, point: { x: number; y: number }) =>
    request<{ none: true } | { selector: string; html: string; htmlChars: number; text: string; prompt: string }>(`/api/panes/${encodeURIComponent(paneId)}/browser/pick`, {
      method: "POST", body: JSON.stringify(point) }),
  closeBrowserPage: (paneId: string, pageId: string) =>
    request<BrowserPageListPayload>(`/api/panes/${encodeURIComponent(paneId)}/browser/pages/${encodeURIComponent(pageId)}/close`, {
      method: "POST"
    }),
  setBrowserPageAccount: (paneId: string, pageId: string, profileId: string | null, options: { signIn?: boolean } = {}) =>
    request<BrowserPageListPayload>(`/api/panes/${encodeURIComponent(paneId)}/browser/pages/${encodeURIComponent(pageId)}/account`, {
      method: "POST",
      body: JSON.stringify(options.signIn ? { profileId, signIn: true } : { profileId })
    }),
  acquireBrowserControl: (paneId: string, input: AcquireBrowserControlInput) =>
    request<BrowserControlPayload>(`/api/panes/${encodeURIComponent(paneId)}/browser/control/acquire`, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  heartbeatBrowserControl: (paneId: string, input: BrowserControlLeaseActionInput) =>
    request<BrowserControlPayload>(`/api/panes/${encodeURIComponent(paneId)}/browser/control/heartbeat`, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  releaseBrowserControl: (paneId: string, input: BrowserControlLeaseActionInput) =>
    request<BrowserControlPayload>(`/api/panes/${encodeURIComponent(paneId)}/browser/control/release`, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  /** Passkey bridge (docs/plans/2026-12-07-pane-webauthn-bridge.md): the page's request, its options once, the device's answer. */
  browserPasskey: (paneId: string) =>
    request<{ request: { requestId: string; origin: string; kind: "get" | "create" } | null }>(`/api/panes/${encodeURIComponent(paneId)}/browser/passkey`),
  browserPasskeyOptions: (paneId: string, requestId: string) =>
    request<{ origin: string; kind: "get" | "create"; options: Record<string, unknown> }>(
      `/api/panes/${encodeURIComponent(paneId)}/browser/passkey/${encodeURIComponent(requestId)}/options`, { method: "POST", body: "{}" }),
  browserPasskeyAnswer: (paneId: string, requestId: string, answer: { credential?: unknown; error?: string }) =>
    request<{ answered: boolean }>(`/api/panes/${encodeURIComponent(paneId)}/browser/passkey/${encodeURIComponent(requestId)}/answer`, {
      method: "POST",
      body: JSON.stringify(answer)
    }),
  browserHandoff: (paneId: string) =>
    request<BrowserHandoffRequestResponse>(`/api/panes/${encodeURIComponent(paneId)}/browser/handoff`),
  /** Teleport (docs/agents/browser-teleport.md): the pane as a phone, its frames long-polled, its input under the operator's lease. */
  teleport: (paneId: string, input: { on: boolean; dimensions?: BrowserViewportDimensions; pageId?: string }) =>
    request<{ on: boolean; viewportDimensions: BrowserViewportDimensions | null }>(`/api/panes/${encodeURIComponent(paneId)}/browser/teleport`, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  teleportFrame: (paneId: string, after: number) =>
    request<{ frame: { sequence: number; data: string; mimeType: string; width: number; height: number; capturedAt: string } | null }>(
      `/api/panes/${encodeURIComponent(paneId)}/browser/teleport/frame?after=${after}`),
  /** `at`: each input's own time (ms), for the Teleport's timed replay (Live mode). */
  teleportInput: (paneId: string, inputs: BrowserRuntimeInput[], at?: number[]) =>
    request<{ ok: boolean; dispatched: number }>(`/api/panes/${encodeURIComponent(paneId)}/browser/teleport/input`, {
      method: "POST",
      body: JSON.stringify(at ? { inputs, at } : { inputs })
    }),
  createBrowserCapture: (paneId: string, input: CreateBrowserCaptureJobRequest) =>
    request<BrowserCaptureJobResponse>(`/api/panes/${encodeURIComponent(paneId)}/browser/captures`, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  browserCapture: (paneId: string, jobId: string) =>
    request<BrowserCaptureJobResponse>(`/api/panes/${encodeURIComponent(paneId)}/browser/captures/${encodeURIComponent(jobId)}`),
  browserCaptureSegments: (paneId: string, jobId: string) =>
    request<BrowserCaptureSegmentListPayload>(`/api/panes/${encodeURIComponent(paneId)}/browser/captures/${encodeURIComponent(jobId)}/segments`),
  browserCaptureTimeline: (paneId: string, jobId: string) =>
    request<BrowserCaptureTimelinePayload>(`/api/panes/${encodeURIComponent(paneId)}/browser/captures/${encodeURIComponent(jobId)}/timeline`),
  stopBrowserCapture: (paneId: string, jobId: string) =>
    request<BrowserCaptureJobResponse>(`/api/panes/${encodeURIComponent(paneId)}/browser/captures/${encodeURIComponent(jobId)}/stop`, {
      method: "POST"
    }),
  cancelBrowserCapture: (paneId: string, jobId: string) =>
    request<BrowserCaptureJobResponse>(`/api/panes/${encodeURIComponent(paneId)}/browser/captures/${encodeURIComponent(jobId)}/cancel`, {
      method: "POST"
    }),
  browserDiagnostics: (paneId: string, input: { includeNetwork?: boolean; limit?: number } = {}) => {
    const params = new URLSearchParams();
    params.set("includeNetwork", String(input.includeNetwork ?? true));
    params.set("limit", String(input.limit ?? 100));
    return request<BrowserDiagnosticsPayload>(`/api/panes/${encodeURIComponent(paneId)}/browser/diagnostics?${params.toString()}`);
  },
  browserInput: (paneId: string, input: BrowserInputPayload) =>
    request<PaneBrowserSessionResponse>(`/api/panes/${encodeURIComponent(paneId)}/browser/input`, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  turns: (query?: { roomId?: string }) => {
    const params = new URLSearchParams();
    if (query?.roomId) params.set("roomId", query.roomId);
    const suffix = params.toString();
    return singleFlightRequest(`turns:${suffix}`, () =>
      request<Paginated<Turn>>(`/api/turns${suffix ? `?${suffix}` : ""}`)
    );
  },
  events: (query?: { roomId?: string; page?: number; pageSize?: number; sortOrder?: "asc" | "desc" }) => {
    const params = new URLSearchParams();
    if (query?.roomId) params.set("roomId", query.roomId);
    if (query?.page) params.set("page", String(query.page));
    if (query?.pageSize) params.set("pageSize", String(query.pageSize));
    if (query?.sortOrder) params.set("sortOrder", query.sortOrder);
    const suffix = params.toString();
    return singleFlightRequest(`events:${suffix}`, () =>
      request<Paginated<Event>>(`/api/events${suffix ? `?${suffix}` : ""}`)
    );
  },
  audit: (query?: { page?: number; pageSize?: number }) => {
    const params = new URLSearchParams();
    if (query?.page) params.set("page", String(query.page));
    if (query?.pageSize) params.set("pageSize", String(query.pageSize));
    const suffix = params.toString();
    return request<Paginated<AuditEvent>>(`/api/admin/audit${suffix ? `?${suffix}` : ""}`);
  },
  createTurn: (input: { roomId: string; paneId: string; prompt: string; runtime?: TurnRuntime; artifactIds?: string[] }) =>
    request<TurnStartResult>("/api/turns", {
      method: "POST",
      body: JSON.stringify({
        roomId: input.roomId,
        paneId: input.paneId,
        prompt: input.prompt,
        artifactIds: input.artifactIds ?? [],
        runtime: input.runtime ?? "DUMMY_TEMPORAL"
      })
    }),
  memory: (query?: { roomId?: string; q?: string; scope?: MemoryEntry["scope"]; searchMode?: MemorySearchMode }) => {
    const params = new URLSearchParams();
    if (query?.roomId) params.set("roomId", query.roomId);
    if (query?.q) params.set("q", query.q);
    if (query?.scope) params.set("scope", query.scope);
    if (query?.searchMode && query.searchMode !== "keyword") params.set("searchMode", query.searchMode);
    const suffix = params.toString();
    return request<MemoryPayload>(`/api/memory${suffix ? `?${suffix}` : ""}`);
  },
  createMemory: (input: {
    scope: MemoryEntry["scope"];
    roomId?: string | null;
    title: string;
    body: string;
    provenance: string;
  }) =>
    request<MemoryEntry>("/api/memory", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  memoryGraph: (query: {
    q?: string;
    nodeType?: MemoryGraphNodeType;
    scope?: MemoryEntry["scope"];
    roomId?: string;
    sourcePath?: string;
    lifecycleStatus?: MemoryLifecycleStatus;
    month?: string;
    relationMode?: "CLUSTERED" | "RELATIONS";
    page?: number;
    pageSize?: number;
  } = {}) => {
    const params = new URLSearchParams();
    if (query.q) params.set("q", query.q);
    if (query.nodeType) params.set("nodeType", query.nodeType);
    if (query.scope) params.set("scope", query.scope);
    if (query.roomId) params.set("roomId", query.roomId);
    if (query.sourcePath) params.set("sourcePath", query.sourcePath);
    if (query.lifecycleStatus) params.set("lifecycleStatus", query.lifecycleStatus);
    if (query.month) params.set("month", query.month);
    if (query.relationMode) params.set("relationMode", query.relationMode);
    if (query.page) params.set("page", String(query.page));
    if (query.pageSize) params.set("pageSize", String(query.pageSize));
    const suffix = params.toString();
    return request<MemoryGraphResponse>(`/api/admin/memory/graph${suffix ? `?${suffix}` : ""}`);
  },
  memoryGraphOverview: (query: {
    q?: string;
    nodeType?: MemoryGraphNodeType;
    scope?: MemoryEntry["scope"];
    roomId?: string;
    sourcePath?: string;
    lifecycleStatus?: MemoryLifecycleStatus;
    month?: string;
    relationMode?: "CLUSTERED" | "RELATIONS";
  } = {}) => {
    const params = new URLSearchParams();
    if (query.q) params.set("q", query.q);
    if (query.nodeType) params.set("nodeType", query.nodeType);
    if (query.scope) params.set("scope", query.scope);
    if (query.roomId) params.set("roomId", query.roomId);
    if (query.sourcePath) params.set("sourcePath", query.sourcePath);
    if (query.lifecycleStatus) params.set("lifecycleStatus", query.lifecycleStatus);
    if (query.month) params.set("month", query.month);
    if (query.relationMode) params.set("relationMode", query.relationMode);
    const suffix = params.toString();
    return request<MemoryGraphOverviewResponse>(`/api/admin/memory/graph/overview${suffix ? `?${suffix}` : ""}`);
  },
  memoryCalendar: (query: MemoryCalendarQuery = {}) => {
    const params = new URLSearchParams();
    if (query.year) params.set("year", String(query.year));
    if (query.month) params.set("month", query.month);
    if (query.date) params.set("date", query.date);
    const suffix = params.toString();
    return request<MemoryCalendarResponseEnvelope>(`/api/admin/memory/calendar${suffix ? `?${suffix}` : ""}`);
  },
  memoryGraphNode: (nodeId: string) =>
    request<MemoryGraphNodeDetail>(`/api/admin/memory/nodes/${encodeURIComponent(nodeId)}`),
  createMemoryNodeChangeSet: (nodeId: string, input: CreateMemoryNodeChangeSetInput, idempotencyKey: string) =>
    request<MemoryChangeSetSummary>(`/api/admin/memory/nodes/${encodeURIComponent(nodeId)}/change-sets`, {
      method: "POST",
      headers: { "idempotency-key": idempotencyKey },
      body: JSON.stringify(input)
    }),
  memoryGraphIssues: (query: {
    type?: MemoryIssueType;
    severity?: MemoryIssueSeverity;
    status?: MemoryIssueStatus;
    recordId?: string;
    page?: number;
    pageSize?: number;
  } = {}) => {
    const params = new URLSearchParams();
    if (query.type) params.set("type", query.type);
    if (query.severity) params.set("severity", query.severity);
    if (query.status) params.set("status", query.status);
    if (query.recordId) params.set("recordId", query.recordId);
    if (query.page) params.set("page", String(query.page));
    if (query.pageSize) params.set("pageSize", String(query.pageSize));
    const suffix = params.toString();
    return request<MemoryGraphIssuesResponse>(`/api/admin/memory/issues${suffix ? `?${suffix}` : ""}`);
  },
  updateMemoryGraphIssue: (issueId: string, input: PatchMemoryIssueInput) =>
    request<MemoryGraphIssue>(`/api/admin/memory/issues/${encodeURIComponent(issueId)}`, {
      method: "PATCH",
      body: JSON.stringify(input)
    }),
  createMemoryConsolidation: (input: CreateMemoryConsolidationInput, idempotencyKey: string) =>
    request<MemoryConsolidationCommandResponse>("/api/admin/memory/consolidations", {
      method: "POST",
      headers: { "idempotency-key": idempotencyKey },
      body: JSON.stringify(input)
    }),
  memoryConsolidation: (runId: string) =>
    request<MemoryConsolidationDetail>(`/api/admin/memory/consolidations/${encodeURIComponent(runId)}`),
  memoryChangeSets: (query: {
    kind?: MemoryChangeKind;
    status?: MemoryChangeStatus;
    sourcePath?: string;
    recordId?: string;
    issueId?: string;
    rollbackOfChangeSetId?: string;
    page?: number;
    pageSize?: number;
  } = {}) => {
    const params = new URLSearchParams();
    if (query.kind) params.set("kind", query.kind);
    if (query.status) params.set("status", query.status);
    if (query.sourcePath) params.set("sourcePath", query.sourcePath);
    if (query.recordId) params.set("recordId", query.recordId);
    if (query.issueId) params.set("issueId", query.issueId);
    if (query.rollbackOfChangeSetId) params.set("rollbackOfChangeSetId", query.rollbackOfChangeSetId);
    if (query.page) params.set("page", String(query.page));
    if (query.pageSize) params.set("pageSize", String(query.pageSize));
    const suffix = params.toString();
    return request<MemoryChangeSetListResponse>(`/api/admin/memory/change-sets${suffix ? `?${suffix}` : ""}`);
  },
  memoryChangeSet: (changeSetId: string) =>
    request<MemoryChangeSet>(`/api/admin/memory/change-sets/${encodeURIComponent(changeSetId)}`),
  createMemoryChangeSet: (input: CreateMemoryChangeSetRequest, idempotencyKey: string) =>
    request<MemoryChangeSetSummary>("/api/admin/memory/change-sets", {
      method: "POST",
      headers: { "idempotency-key": idempotencyKey },
      body: JSON.stringify(input)
    }),
  reviewMemoryChangeSet: (changeSetId: string, input: ReviewMemoryChangeSetRequest) =>
    request<MemoryChangeSetSummary>(`/api/admin/memory/change-sets/${encodeURIComponent(changeSetId)}`, {
      method: "PATCH",
      body: JSON.stringify(input)
    }),
  createMemoryRollback: (changeSetId: string, input: CreateMemoryRollbackInput, idempotencyKey: string) =>
    request<MemoryChangeSetSummary>(`/api/admin/memory/change-sets/${encodeURIComponent(changeSetId)}/rollbacks`, {
      method: "POST",
      headers: { "idempotency-key": idempotencyKey },
      body: JSON.stringify(input)
    }),
  executeMemoryChangeSet: (changeSetId: string, idempotencyKey: string) =>
    request<MemoryMutationCommandResponse>(`/api/admin/memory/change-sets/${encodeURIComponent(changeSetId)}/executions`, {
      method: "POST",
      headers: { "idempotency-key": idempotencyKey },
      body: JSON.stringify({})
    }),
  reconcileMemoryChangeSet: (changeSetId: string, idempotencyKey: string) =>
    request<MemoryMutationCommandResponse>(`/api/admin/memory/change-sets/${encodeURIComponent(changeSetId)}/reconciliations`, {
      method: "POST",
      headers: { "idempotency-key": idempotencyKey },
      body: JSON.stringify({})
    }),
  createSkill: (input: {
    displayName: string;
    version?: string;
    triggerDescription: string;
    body: string;
    allowedTools: string[];
  }) =>
    request<Skill>("/api/skills", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  imports: () => request<Paginated<ImportCandidate>>("/api/imports"),
  createImportCandidate: (input: {
    sourceKind: ImportSourceKind;
    targetKind: ImportTargetKind;
    sourceRef: string;
    roomId?: string | null;
    memoryScope: MemoryEntry["scope"];
    title: string;
    body: string;
    provenance: string;
    skillVersion?: string;
    skillTriggerDescription?: string;
    allowedTools: string[];
  }) =>
    request<ImportCandidate>("/api/imports", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  decideImportCandidate: (candidateId: string, input: { decision: "IMPORT" | "REJECT"; reason?: string }) =>
    request<ImportCandidateDecisionResult>(`/api/imports/${encodeURIComponent(candidateId)}/decision`, {
      method: "POST",
      body: JSON.stringify(input)
    }),
  providers: () => request<Paginated<Provider>>("/api/providers"),
  providerSettings: () => request<ProviderSettings>("/api/provider-settings"),
  updateProviderSettings: (input: UpdateProviderSettingsInput) =>
    request<ProviderSettings>("/api/provider-settings", {
      method: "PATCH",
      body: JSON.stringify(input)
    }),
  userSettings: () => request<UserSettings>("/api/user-settings"),
  updateUserSettings: (input: UpdateUserSettingsInput) =>
    request<UserSettings>("/api/user-settings", {
      method: "PATCH",
      body: JSON.stringify(input)
    }),
  createProvider: (input: CreateProviderInput) =>
    request<Provider>("/api/providers", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  updateProvider: (providerId: string, input: UpdateProviderInput) =>
    request<Provider>(`/api/providers/${encodeURIComponent(providerId)}`, {
      method: "PATCH",
      body: JSON.stringify(input)
    }),
  voiceTranscriptionSettings: () => request<VoiceTranscriptionSettings>("/api/voice/transcription/settings"),
  openAiModels: () => request<OpenAiModelsResponse>("/api/voice/openai-models"),
  liveAudioProviders: () => request<{ providers: Array<{ id: string; configured?: boolean; missingReason?: string }> }>("/api/voice/providers"),
  createVoiceRealtimeCall: (input: VoiceRealtimeSessionRequest) =>
    request<VoiceRealtimeSessionResponse>("/api/voice/realtime/calls", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  getLiveHistory: () => request<LiveHistorySnapshot>("/api/live/history"),
  saveLiveHistory: (turns: Array<{ item: PersistedLiveTurn; epoch: number }>, expectedOwnerId: string) => request<{ receipts: Array<{ id: string; sessionId: string; accepted: boolean }> }>("/api/live/history/turns", { method: "POST", body: JSON.stringify({ turns, expectedOwnerId }) }),
  getLiveRoomContext: (roomId: string, signal?: AbortSignal) =>
    request<LiveRoomContext>(`/api/live/context/${encodeURIComponent(roomId)}`, { signal }),
  getLiveRoomActivity: (roomId: string) =>
    request<LiveRoomContext>(`/api/live/context/${encodeURIComponent(roomId)}?fresh=true`),
  triageVoiceIntent: (query: string, roomId?: string, explicitModel?: string) =>
    request<{ available: boolean; degraded?: boolean; reason?: string; route?: string | null; ambiguous?: number | null; model?: string | null; latencyMs?: number; intent?: string; complexity?: string; toolFamily?: string; cacheHit?: boolean }>("/api/voice/realtime/triage", {
      method: "POST", body: JSON.stringify({ query, roomId, explicitModel })
    }),
  getVoiceRealtimePolicy: () =>
    request<{ revision: string; source: "environment" | "empty"; mode: "economy" | "balanced" | "quality"; dailyBudgetUsd: number | null; models: Array<Record<string, unknown>> }>("/api/voice/realtime/policy"),
  localVoiceStatus: () => request<Record<string, unknown>>("/api/voice/local/status"),
  createLocalVoiceSession: (input: { paneId: string; language: string; opening?: string; prompt?: string }) =>
    request<Record<string, unknown>>("/api/voice/local/sessions", {
      method: "POST",
      body: JSON.stringify({ pane_id: input.paneId, user_id: "space-operator", language: input.language, opening: input.opening, prompt: input.prompt })
    }),
  transcribeVoiceAudio: (input: { audio: Blob; filename: string; model: VoiceTranscriptionModel; language: VoiceTranscriptionLanguage }) => {
    const form = new FormData();
    form.append("file", input.audio, input.filename);
    form.append("model", input.model);
    form.append("language", input.language);
    return request<VoiceTranscriptionResponse>("/api/voice/transcriptions", {
      method: "POST",
      body: form
    });
  },
  models: () => request<Paginated<Model>>("/api/models"),
  validateProvider: (providerId: string) =>
    request<ProviderValidationResult>(`/api/providers/${encodeURIComponent(providerId)}/validate`, {
      method: "POST"
    }),
  mcp: () => request<McpPayload>("/api/mcp"),
  latestMcpDiscoverySmoke: () => request<{ data: McpDiscoverySmokeCheck | null }>("/api/admin/mcp/discovery-smoke"),
  runMcpDiscoverySmoke: () =>
    request<McpDiscoverySmokeCheck>("/api/admin/mcp/discovery-smoke", {
      method: "POST"
    }),
  latestMemoryEmbeddingSmoke: () => request<{ data: MemoryEmbeddingSmokeCheck | null }>("/api/admin/memory/embedding-smoke"),
  memoryVectorReadiness: () => request<{ data: MemoryVectorReadiness }>("/api/admin/memory/vector-readiness"),
  runMemoryEmbeddingSmoke: () =>
    request<MemoryEmbeddingSmokeCheck>("/api/admin/memory/embedding-smoke", {
      method: "POST"
    }),
  codexAppServer: () => request<CodexAppServerStatus>("/api/admin/codex-app-server"),
  latestCodexAppServerHandshake: () => request<{ data: CodexAppServerHandshakeCheck | null }>("/api/admin/codex-app-server/handshake"),
  latestCodexAppServerTurnSmoke: () => request<{ data: CodexAppServerTurnSmokeCheck | null }>("/api/admin/codex-app-server/turn-smoke"),
  storage: () => request<StorageReadiness>("/api/admin/storage"),
  runCodexAppServerHandshake: () =>
    request<CodexAppServerHandshakeCheck>("/api/admin/codex-app-server/handshake", {
      method: "POST"
    }),
  runCodexAppServerTurnSmoke: (input?: { prompt?: string; model?: string }) =>
    request<CodexAppServerTurnSmokeCheck>("/api/admin/codex-app-server/turn-smoke", {
      method: "POST",
      body: JSON.stringify(input ?? {})
    }),
  executeMcpTool: (input: { toolId: string; arguments?: Record<string, unknown>; approvalReason?: string }) =>
    request<McpToolExecutionResult>("/api/mcp/tools/execute", {
      method: "POST",
      body: JSON.stringify({
        toolId: input.toolId,
        arguments: input.arguments ?? {},
        approvalReason: input.approvalReason
      })
    }),
  skills: () => request<Paginated<Skill>>("/api/skills"),
  artifacts: (query?: { roomId?: string; paneId?: string; kind?: Artifact["kind"]; collection?: "ROOM_MEDIA" | "AGENT_FILES"; page?: number; pageSize?: number; sortOrder?: "asc" | "desc" }) => {
    const params = new URLSearchParams();
    if (query?.roomId) params.set("roomId", query.roomId);
    if (query?.paneId) params.set("paneId", query.paneId);
    if (query?.kind) params.set("kind", query.kind);
    if (query?.collection) params.set("collection", query.collection);
    if (query?.page) params.set("page", String(query.page));
    if (query?.pageSize) params.set("pageSize", String(query.pageSize));
    if (query?.sortOrder) params.set("sortOrder", query.sortOrder);
    const suffix = params.toString();
    return request<Paginated<Artifact>>(`/api/artifacts${suffix ? `?${suffix}` : ""}`);
  },
  artifactFileUrl: (artifactId: string) => `/api/artifacts/${encodeURIComponent(artifactId)}/file`,
  /** The Details dialog: the record, an image's measured size and the metadata a PNG carries inside. */
  artifactMetadata: (artifactId: string) => request<ArtifactMetadataPayload>(`/api/artifacts/${encodeURIComponent(artifactId)}/metadata`),
  agentFilePreviewUrl: (artifactId: string) => `/api/artifacts/${encodeURIComponent(artifactId)}/preview`,
  agentFileDownloadUrl: (artifactId: string) => `/api/artifacts/${encodeURIComponent(artifactId)}/download`,
  browserRecordingManifest: (artifactId: string) =>
    request<BrowserRecordingManifestPayload>(`/api/artifacts/${encodeURIComponent(artifactId)}/file`),
  updateArtifactRetention: (artifactId: string, input: { expiresAt?: string | null; pinnedAt?: string | null }) =>
    request<Artifact>(`/api/artifacts/${encodeURIComponent(artifactId)}/retention`, {
      method: "PATCH",
      body: JSON.stringify(input)
    }),
  deleteArtifact: (artifactId: string) =>
    request<{ ok: true; artifactId: string }>(`/api/artifacts/${encodeURIComponent(artifactId)}`, {
      method: "DELETE"
    }),
  deleteRoomMedia: (roomId: string) =>
    request<DeleteRoomMediaResponse>(`/api/rooms/${encodeURIComponent(roomId)}/media`, {
      method: "DELETE"
    }),
  deleteRoomAgentFiles: (roomId: string) =>
    request<DeleteRoomAgentFilesResponse>(`/api/rooms/${encodeURIComponent(roomId)}/agent-files`, {
      method: "DELETE"
    }),
  createArtifact: (input: {
    roomId?: string | null;
    paneId?: string | null;
    turnId?: string | null;
    workflowId?: string | null;
    kind: Artifact["kind"];
    mimeType: string;
    storageUri: string;
    sha256: string;
    byteSize: number;
    metadata: Record<string, unknown>;
  }) =>
    request<Artifact>("/api/artifacts", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  uploadImages: (input: {
    roomId: string;
    paneId?: string | null;
    source: "USER_UPLOAD" | "CLIPBOARD" | "DROP" | "SCREEN_CAPTURE";
    files: File[];
  }) => {
    const params = new URLSearchParams({ roomId: input.roomId, source: input.source });
    if (input.paneId) params.set("paneId", input.paneId);
    const form = new FormData();
    input.files.forEach((file) => form.append("file", file, file.name || "image"));
    return request<{ artifacts: Artifact[] }>(`/api/artifacts/uploads?${params.toString()}`, {
      method: "POST",
      body: form
    });
  },
  uploadPaneFiles: (input: {
    roomId: string;
    paneId?: string | null;
    source: "USER_UPLOAD" | "CLIPBOARD" | "DROP" | "SCREEN_CAPTURE" | "LIVE_RECORDING";
    files: File[];
    signal?: AbortSignal;
  }) => {
    const params = new URLSearchParams({ roomId: input.roomId, source: input.source });
    if (input.paneId) params.set("paneId", input.paneId);
    const form = new FormData();
    input.files.forEach((file) => form.append("file", file, file.name || "upload"));
    return request<{ artifacts: Artifact[] }>(`/api/artifacts/file-uploads?${params.toString()}`, {
      method: "POST",
      body: form,
      signal: input.signal
    });
  },
  uploadAgentFiles: (input: { roomId: string; files: File[]; folder?: string }) => {
    const form = new FormData();
    if (input.folder) form.append("folder", input.folder);
    input.files.forEach((file) => form.append("file", file, file.name || "agent-file"));
    return request<{ artifacts: Artifact[] }>(`/api/rooms/${encodeURIComponent(input.roomId)}/agent-files/uploads`, {
      method: "POST",
      body: form
    });
  },
  liveSearch: (input: { query: string; limit?: number }) =>
    request<{ results: Array<{ title: string; snippet: string; url?: string }> }>("/api/live/search", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  liveFetchUrl: (input: { url: string; maxChars?: number }) =>
    request<{ url: string; title: string; text: string }>("/api/live/fetch-url", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  getLivePersonalMemory: () => request<{ items: LivePersonalMemoryItem[]; revision?: number }>("/api/live/personal-memory"),
  reviewLivePersonalMemory: () => request<{ revision: number; conflicts: Array<{ key: string; items: Array<{ id: string; key: string; value: string; category: string; updatedAt: string }> }> }>("/api/live/personal-memory/review"),
  saveLivePersonalMemory: (input: { key: string; value: string; category?: string; id?: string; expectedRevision?: number }) =>
    request<{ item: LivePersonalMemoryItem; revision?: number }>("/api/live/personal-memory", { method: "POST", body: JSON.stringify(input) }),
  deleteLivePersonalMemory: (id: string, expectedRevision?: number) =>
    request<{ ok: boolean; deletedCount?: number; revision?: number }>(`/api/live/personal-memory/${encodeURIComponent(id)}${expectedRevision === undefined ? "" : `?expectedRevision=${expectedRevision}`}`, { method: "DELETE" }),
  analyzeLiveAttachment: (input: { file: File; model: string; prompt?: string; provider?: string }) => {
    const form = new FormData();
    form.append("file", input.file, input.file.name || "attachment");
    form.append("model", input.model);
    if (input.prompt) form.append("prompt", input.prompt);
    if (input.provider) form.append("provider", input.provider);
    return request<{ text: string }>("/api/voice/realtime/attachments", { method: "POST", body: form });
  },
  delegateVoiceIntent: (input: { query: string; roomId?: string; tools?: Array<Record<string, unknown>> }) =>
    request<{ toolCall: { name: string; args: Record<string, unknown> } | null; message: string | null }>("/api/voice/realtime/delegate", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  captureScreen: (input: { roomId: string; paneId?: string | null; viewport?: BrowserEvidenceViewport }) =>
    request<BrowserEvidenceCapture & { artifact: Artifact }>(`/api/rooms/${encodeURIComponent(input.roomId)}/screen-capture`, {
      method: "POST",
      body: JSON.stringify({
        paneId: input.paneId ?? null,
        viewport: input.viewport ?? "desktop"
      })
    }),
  screenshotControlMcp: (roomId: string, options?: { format?: string; quality?: number; maxWidth?: number; maxHeight?: number; query?: string }) =>
    request<{ status: string; detail: string; evidence: Record<string, unknown> }>("/api/control/v1/screenshot", {
      method: "POST",
      body: JSON.stringify({ roomId, ...options })
    }),
  captureBrowserEvidence: (input: { roomId: string; paneId?: string | null; viewport: BrowserEvidenceViewport }) =>
    request<BrowserEvidenceCapture>("/api/browser/evidence-smoke", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  reviews: (query?: { roomId?: string }) => {
    const params = new URLSearchParams();
    if (query?.roomId) params.set("roomId", query.roomId);
    const suffix = params.toString();
    return request<Paginated<ReviewDecision>>(`/api/reviews${suffix ? `?${suffix}` : ""}`);
  },
  reviewState: (query?: { roomId?: string }) => {
    const params = new URLSearchParams();
    if (query?.roomId) params.set("roomId", query.roomId);
    const suffix = params.toString();
    return request<ReviewRoomState>(`/api/reviews/state${suffix ? `?${suffix}` : ""}`);
  },
  createReview: (input: {
    roomId: string;
    workflowId?: string | null;
    decision: ReviewDecision["decision"];
    summary: string;
    evidenceArtifactIds: string[];
    rollbackNote: string;
  }) =>
    request<ReviewDecision>("/api/reviews", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  createReviewCheck: (input: {
    roomId: string;
    reviewDecisionId?: string | null;
    name: string;
    status: ReviewCheck["status"];
    command?: string | null;
    summary: string;
    artifactIds: string[];
    metadata: Record<string, unknown>;
  }) =>
    request<ReviewCheck>("/api/review-checks", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  createReviewDiff: (input: {
    roomId: string;
    reviewDecisionId?: string | null;
    title: string;
    filePath: string;
    status: ReviewDiffSummary["status"];
    additions: number;
    deletions: number;
    patchArtifactId?: string | null;
    summary: string;
  }) =>
    request<ReviewDiffSummary>("/api/review-diffs", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  swarm: (roomId?: string | null) => {
    const params = new URLSearchParams();
    if (roomId) params.set("roomId", roomId);
    const suffix = params.toString();
    return request<SwarmState>(`/api/swarm${suffix ? `?${suffix}` : ""}`);
  },
  createSwarmTask: (input: {
    roomId: string;
    parentTaskId?: string | null;
    role: SwarmTaskRole;
    title: string;
    goal: string;
    assignee?: string | null;
    dependsOnTaskIds?: string[];
  }) =>
    request<SwarmTask>("/api/swarm/tasks", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  updateSwarmTask: (taskId: string, input: {
    status?: SwarmTaskStatus;
    assignee?: string | null;
    dependsOnTaskIds?: string[];
    lockIds?: string[];
    resultSummary?: string | null;
  }) =>
    request<SwarmTask>(`/api/swarm/tasks/${encodeURIComponent(taskId)}`, {
      method: "PATCH",
      body: JSON.stringify(input)
    }),
  claimSwarmLock: (input: {
    roomId: string;
    taskId?: string | null;
    resource: string;
    holder: string;
    reason: string;
  }) =>
    request<SwarmLock>("/api/swarm/locks", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  releaseSwarmLock: (lockId: string, reason: string) =>
    request<SwarmLock>(`/api/swarm/locks/${encodeURIComponent(lockId)}/release`, {
      method: "POST",
      body: JSON.stringify({ reason })
    }),
  postSwarmMessage: (input: {
    roomId: string;
    taskId?: string | null;
    fromRole: SwarmTaskRole;
    toRole?: SwarmTaskRole | null;
    body: string;
  }) =>
    request<SwarmMessage>("/api/swarm/messages", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  createSwarmReconcile: (input: {
    roomId: string;
    taskIds: string[];
    decision: SwarmReconcileDecision;
    summary: string;
    nextSteps: string;
  }) =>
    request<SwarmReconcile>("/api/swarm/reconciles", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  admin: () =>
    request<{
      status: string;
      mode: string;
      storageWarning: string;
    }>("/api/admin"),
  callControlMcp: async (method: string, params?: Record<string, unknown>, id?: string | number) => {
    const doCall = () =>
      request<ControlMcpReply>("/api/control/v1/mcp", {
        method: "POST",
        body: JSON.stringify({ jsonrpc: "2.0", id: id ?? Date.now(), method, params })
      });
    return retryOnceIfUpstreamUnavailable(doCall);
  },
  executeControlMcp: async (roomId: string, actions: unknown[], expectedRevision?: string, waitForCompletion: boolean = true, requestId: string = `voice_${crypto.randomUUID()}`) => {
    const doCall = () =>
      request<ControlMcpReply>("/api/control/v1/mcp", {
        method: "POST",
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: Date.now(),
          method: "tools/call",
          params: {
            name: "space_execute",
            arguments: {
              roomId,
              requestId,
              expectedRevision,
              waitForCompletion,
              actions
            }
          }
        })
      });
    return retryOnceIfUpstreamUnavailable(doCall);
  },
  inspectControlMcp: async (roomId: string, section: string = "STATE", paneId?: string) => {
    const args: Record<string, unknown> = {
      roomId,
      section: section || "STATE"
    };
    if (typeof paneId === "string" && paneId.trim().length > 0) {
      args.paneId = paneId.trim();
    }
    const doCall = () =>
      request<ControlMcpReply>("/api/control/v1/mcp", {
        method: "POST",
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: Date.now(),
          method: "tools/call",
          params: {
            name: "space_inspect",
            arguments: args
          }
        })
      });
    return retryOnceIfUpstreamUnavailable(doCall);
  },
  callControlMcpTool: async (name: string, args: Record<string, unknown> = {}) => {
    const doCall = () =>
      request<ControlMcpReply>("/api/control/v1/mcp", {
        method: "POST",
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: Date.now(),
          method: "tools/call",
          params: {
            name,
            arguments: args
          }
        })
      });
    return retryOnceIfUpstreamUnavailable(doCall);
  },
  reportLiveVoiceLog: (payload: { roomId?: string; event: string; role?: string; text?: string; toolCall?: unknown; detail?: unknown; timestamp?: string }) =>
    request<{ ok: boolean }>("/api/voice/realtime/logs", {
      method: "POST",
      body: JSON.stringify(payload)
    }).catch(() => ({ ok: false })),
  clearVoiceRealtimeLogs: (roomId: string) =>
    request<{ ok: boolean; clearedRoomId?: string; epoch?: number }>(
      `/api/voice/realtime/logs/${encodeURIComponent(roomId)}`,
      { method: "DELETE" }
    ).catch(() => ({ ok: false })),
  getVoiceRealtimeHistory: (roomId: string, limit = 50) =>
    request<{ ok: boolean; roomId: string; items: VoiceRealtimeHistoryItem[] }>(
      `/api/voice/realtime/history/${encodeURIComponent(roomId)}?limit=${limit}`
    ).catch(() => ({ ok: false, roomId, items: [] as VoiceRealtimeHistoryItem[] })),
  searchVoiceRealtimeHistory: (query: string, roomId?: string, limit = 10) =>
    request<{ ok: boolean; results: Array<Record<string, unknown>> }>(
      "/api/voice/realtime/history/search",
      {
        method: "POST",
        body: JSON.stringify({ query, roomId, limit })
      }
    ).catch(() => ({ ok: false, results: [] })),
  watchesControlMcp: async (roomId: string, operation: string = "list", params: Record<string, unknown> = {}) => {
    return request<unknown>("/api/control/v1/mcp", {
      method: "POST",
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: Date.now(),
        method: "tools/call",
        params: {
          name: "space_watches",
          arguments: {
            roomId,
            operation,
            ...params
          }
        }
      })
    });
  },
  getPendingWatches: async (roomId?: string) => {
    return request<ControlWatch[]>(`/api/control/v1/watches/pending${roomId ? `?roomId=${encodeURIComponent(roomId)}` : ""}`);
  },
  ackWatch: async (roomId: string, id: string) => {
    return request<unknown>("/api/control/v1/watches/ack", {
      method: "POST",
      body: JSON.stringify({ roomId, id })
    });
  },
  demoState: () => request<DemoStateResponse>("/api/demo-projects/state", { cache: "no-store" }),
  demoSaveSelection: (input: DemoSelectionInput) =>
    request<{ selection: DemoSelection }>("/api/demo-projects/selection", { method: "PUT", body: JSON.stringify(input) }),
  demoStartRun: (input: DemoStartRunInput) =>
    request<{ run: DemoRun }>("/api/demo-projects/runs", { method: "POST", body: JSON.stringify(input) }),
  demoStopRun: (runId: string) =>
    request<{ run: DemoRun }>(`/api/demo-projects/runs/${encodeURIComponent(runId)}/stop`, { method: "POST" }),
  demoRestartRun: (runId: string) =>
    request<{ run: DemoRun }>(`/api/demo-projects/runs/${encodeURIComponent(runId)}/restart`, { method: "POST" }),
  demoRunLogs: (runId: string, since = 0) =>
    request<DemoLogsResponse>(`/api/demo-projects/runs/${encodeURIComponent(runId)}/logs?since=${since}`, { cache: "no-store" }),
  demoVariantFiles: (variantId: string, projectId?: string) =>
    request<DemoVariantFilesResponse>(
      `/api/demo-projects/files?variantId=${encodeURIComponent(variantId)}${projectId ? `&projectId=${encodeURIComponent(projectId)}` : ""}`,
      { cache: "no-store" }
    ),
  demoVariantFile: (variantId: string, path: string, projectId?: string) =>
    request<DemoVariantFileContent>(
      `/api/demo-projects/files/content?variantId=${encodeURIComponent(variantId)}&path=${encodeURIComponent(path)}${projectId ? `&projectId=${encodeURIComponent(projectId)}` : ""}`,
      { cache: "no-store" }
    ),
  demoSaveConnectionSettings: (provider: DemoConnectionProvider, input: Record<string, unknown>) =>
    request<{ connections: DemoConnection[] }>(`/api/demo-projects/connections/${provider}/settings`, {
      method: "PUT",
      body: JSON.stringify(input)
    }),
  demoAuthorizeConnection: (provider: DemoConnectionProvider) =>
    request<{ authorizationUrl: string; expiresAt: string; redirectUri: string }>(
      `/api/demo-projects/connections/${provider}/authorize`,
      { method: "POST" }
    ),
  demoDisconnectConnection: (provider: DemoConnectionProvider) =>
    request<{ connections: DemoConnection[] }>(`/api/demo-projects/connections/${provider}`, { method: "DELETE" }),
  demoSelectSheet: (input: { spreadsheet: string; tab?: string | null }) =>
    request<{ sheets: DemoSheetsTarget }>("/api/demo-projects/sheets/target", { method: "PUT", body: JSON.stringify(input) }),
  demoCreateSheet: (input: { title?: string | null; tab?: string | null }) =>
    request<{ sheets: DemoSheetsTarget }>("/api/demo-projects/sheets/create", { method: "POST", body: JSON.stringify(input) }),
  demoVerifySheet: () => request<{ sheets: DemoSheetsTarget }>("/api/demo-projects/sheets/verify", { method: "POST" }),
  demoOperations: (projectId?: string) =>
    request<DemoOperationListResponse>(
      `/api/demo-projects/operations${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ""}`,
      { cache: "no-store" }
    ),
  demoRetryOperation: (id: string) =>
    request<{ operation: DemoOperation }>(`/api/demo-projects/operations/${encodeURIComponent(id)}/retry`, {
      method: "POST",
      body: JSON.stringify({ attemptNow: true })
    }),
  demoAccounts: (query: { projectId: string; variantId: string; mode: "SAMPLE" | "LIVE"; search?: string; page?: number; pageSize?: number }) => {
    const params = new URLSearchParams({
      projectId: query.projectId,
      variantId: query.variantId,
      mode: query.mode,
      page: String(query.page ?? 1),
      pageSize: String(query.pageSize ?? 10)
    });
    if (query.search) params.set("search", query.search);
    return request<DemoAccountsResponse>(`/api/demo-projects/accounts?${params.toString()}`, { cache: "no-store" });
  },
  demoRunTests: (input: { projectId?: string; variantId?: string }) =>
    request<{ testRun: DemoTestRun }>("/api/demo-projects/tests/run", { method: "POST", body: JSON.stringify(input) }),
  demoTests: (projectId?: string) =>
    request<DemoTestRunListResponse>(
      `/api/demo-projects/tests${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ""}`,
      { cache: "no-store" }
    ),
  // T3 Code pane: binding endpoints inside the authenticated pane namespace.
  t3CodeStatus: (paneId: string) =>
    request<T3CodeServiceStatus>(`/api/t3code/panes/${encodeURIComponent(paneId)}/app/__space/status`, { cache: "no-store" }),
  t3CodeBinding: (paneId: string) =>
    request<{ version: 1; paneId: string; metadata: T3CodePaneMetadata | null }>(
      `/api/t3code/panes/${encodeURIComponent(paneId)}/app/__space/binding`, { cache: "no-store" }),
  t3CodeSaveSelection: (paneId: string, input: T3CodeBindingUpdate) =>
    request<{ version: 1; paneId: string; metadata: T3CodePaneMetadata }>(
      `/api/t3code/panes/${encodeURIComponent(paneId)}/app/__space/binding/selection`, { method: "POST", body: JSON.stringify(input) }),
  t3CodeAdminStatus: () => request<T3CodeAdminResult>("/api/admin/t3code/service", { cache: "no-store" }),
  updateT3CodeEnabled: (input: UpdateT3CodeEnabledInput) =>
    request<T3CodeAdminResult>("/api/admin/t3code/enabled", { method: "PATCH", body: JSON.stringify(input) }),
  restartT3Code: (input: RestartT3CodeInput = {}) =>
    request<T3CodeAdminResult>("/api/admin/t3code/restart", { method: "POST", body: JSON.stringify(input) }),
  // Job Applications pane: per-owner profile, mailbox and tracker; per-pane settings.
  jobApplyProfile: () => request<{ profile: JobApplyProfile }>("/api/job-apply/profile", { cache: "no-store" }),
  updateJobApplyProfile: (input: JobApplyProfileUpdate) =>
    request<{ profile: JobApplyProfile }>("/api/job-apply/profile", { method: "PATCH", body: JSON.stringify(input) }),
  importJobApplyCv: (input: { artifactId: string }) =>
    request<{ profile: JobApplyProfile; coverage: string; textPreview: string }>("/api/job-apply/profile/cv", { method: "POST", body: JSON.stringify(input) }),
  setJobApplyMailbox: (input: JobApplyMailboxInput) =>
    request<{ profile: JobApplyProfile }>("/api/job-apply/mailbox", { method: "PUT", body: JSON.stringify(input) }),
  testJobApplyMailbox: () =>
    request<{ ok: true; verifiedAt: string; recent: Array<{ from: string; subject: string; receivedAt: string | null; snippet: string }> }>("/api/job-apply/mailbox/test", { method: "POST", body: "{}" }),
  clearJobApplyMailbox: () => request<{ profile: JobApplyProfile }>("/api/job-apply/mailbox", { method: "DELETE" }),
  resetJobApply: (expectedCampaignStartedAt: string | null) =>
    request<{ reset: JobApplyResetResult }>("/api/job-apply/reset", { method: "POST", body: JSON.stringify({ confirm: "RESET", expectedCampaignStartedAt }) }),
  jobApplyStats: (tz: string) => request<{ stats: JobApplyStats }>(`/api/job-apply/stats?tz=${encodeURIComponent(tz)}`, { cache: "no-store" }),
  /** `unless`: the version held; the answer's `applications` is null while the tracker is the same. */
  jobApplications: (status?: JobApplicationStatus, unless?: string) => {
    const text = new URLSearchParams({ ...(status ? { status } : {}), ...(unless ? { unless } : {}) }).toString();
    return request<{ applications: JobApplication[] | null; version?: string }>(`/api/job-apply/applications${text ? `?${text}` : ""}`, { cache: "no-store" });
  },
  createJobApplication: (input: JobApplicationCreate) =>
    request<{ application: JobApplication; created: boolean }>("/api/job-apply/applications", { method: "POST", body: JSON.stringify(input) }),
  updateJobApplication: (id: string, input: JobApplicationUpdate) =>
    request<{ application: JobApplication }>(`/api/job-apply/applications/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(input) }),
  checkJobApplyMail: (paneId: string) =>
    request<JobApplyMailCheckResult>("/api/job-apply/applications/check-mail", { method: "POST", body: JSON.stringify({ paneId }) }),
  importJobApplyCsv: (input: { csv: string; paneId?: string | null }) =>
    request<{ imported: number; skipped: number; duplicates: number }>("/api/job-apply/applications/import-csv", { method: "POST", body: JSON.stringify(input) }),
  jobApplySettings: (paneId: string) =>
    request<{ metadata: JobApplyPaneMetadata }>(`/api/panes/${encodeURIComponent(paneId)}/job-apply/settings`, { cache: "no-store" }),
  updateJobApplySettings: (paneId: string, metadata: JobApplyPaneMetadata) =>
    request<{ metadata: JobApplyPaneMetadata }>(`/api/panes/${encodeURIComponent(paneId)}/job-apply/settings`, { method: "PUT", body: JSON.stringify(metadata) }),
  // Mail Copilot: pane settings (autonomy, accounts, notifications, agent) and the operator's current view.
  mailCopilotSettings: (paneId: string) =>
    request<{ metadata: MailCopilotPaneMetadata }>(`/api/panes/${encodeURIComponent(paneId)}/mail-copilot/settings`, { cache: "no-store" }),
  updateMailCopilotSettings: (paneId: string, metadata: MailCopilotPaneMetadata) =>
    request<{ metadata: MailCopilotPaneMetadata }>(`/api/panes/${encodeURIComponent(paneId)}/mail-copilot/settings`, { method: "PUT", body: JSON.stringify(metadata) }),
  // Design pane: settings and view, the Studio's renders and generations, the library, requests and brand kits.
  designSettings: (paneId: string) =>
    request<{ metadata: DesignPaneMetadata }>(`/api/panes/${encodeURIComponent(paneId)}/design/settings`, { cache: "no-store" }),
  updateDesignSettings: (paneId: string, metadata: DesignPaneMetadata) =>
    request<{ metadata: DesignPaneMetadata }>(`/api/panes/${encodeURIComponent(paneId)}/design/settings`, { method: "PUT", body: JSON.stringify(metadata) }),
  updateDesignView: (paneId: string, view: Partial<Omit<DesignView, "updatedAt">>) =>
    request<{ view: DesignView }>(`/api/panes/${encodeURIComponent(paneId)}/design/view`, { method: "PUT", body: JSON.stringify(view) }),
  designFormats: () => request<{ formats: Array<DesignFormat & { networkLabel: string }> }>("/api/design/formats", { cache: "no-store" }),
  designRender: (paneId: string, input: { templateId: DesignTemplateId; slides?: Record<string, unknown>[]; formatId: string; params?: Record<string, unknown>; backgroundAssetId?: string | null; brandKitId?: string | null; requestId?: string | null; label?: string | null }) =>
    request<{ asset: DesignAsset; assets?: DesignAsset[] }>(`/api/panes/${encodeURIComponent(paneId)}/design/render`, { method: "POST", body: JSON.stringify(input) }),
  /** The Studio's live preview: the PUT keeps the pane's latest document, the URL is its sandboxed page for the frame. */
  designPreview: (paneId: string, input: { templateId: DesignTemplateId; formatId: string; params?: Record<string, unknown>; brandKitId?: string | null }) =>
    request<{ ok: true }>(`/api/panes/${encodeURIComponent(paneId)}/design/preview`, { method: "PUT", body: JSON.stringify(input) }),
  designPreviewUrl: (paneId: string) => `/api/panes/${encodeURIComponent(paneId)}/design/preview`,
  designGenerate: (paneId: string, input: { engine: "NANO_BANANA" | "NANO_BANANA_PRO" | "GPT_IMAGE"; prompt: string; formatId: string; requestId?: string | null; label?: string | null }) =>
    request<{ asset: DesignAsset; text: string | null }>(`/api/panes/${encodeURIComponent(paneId)}/design/generate`, { method: "POST", body: JSON.stringify(input) }),
  designAssets: (paneId: string, query: { network?: DesignNetwork; formatId?: string; brandKitId?: string; requestId?: string; q?: string; favorite?: boolean; limit?: number; pages?: number } = {}) =>
    request<{ assets: DesignAsset[]; hasMore?: boolean }>(`/api/panes/${encodeURIComponent(paneId)}/design/assets?${new URLSearchParams(Object.entries(query).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)]))}`, { cache: "no-store" }),
  uploadDesignAsset: (paneId: string, file: Blob, fields: { formatId: string; label?: string; parentAssetId?: string; requestId?: string }) => {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) if (value) form.append(key, value);
    form.append("file", file, "design.png");
    return request<{ asset: DesignAsset }>(`/api/panes/${encodeURIComponent(paneId)}/design/assets`, { method: "POST", body: form });
  },
  /** One image generation: `prompt` changes the design, `imageSize` makes the same picture bigger; a new version comes back. */
  designEdit: (paneId: string, assetId: string, input: { prompt?: string; imageSize?: "2K" | "4K"; removeBackground?: boolean }) =>
    request<{ asset: DesignAsset; text: string | null }>(`/api/panes/${encodeURIComponent(paneId)}/design/assets/${encodeURIComponent(assetId)}/edit`, { method: "POST", body: JSON.stringify(input) }),
  designExportUrl: (paneId: string, assetId: string, format: "pdf" | "png2x" | "transparent") =>
    `/api/panes/${encodeURIComponent(paneId)}/design/assets/${encodeURIComponent(assetId)}/export?format=${format}`,
  designVariants: (paneId: string, assetId: string, input: { formatIds?: string[]; params?: Record<string, unknown>; requestId?: string | null }) =>
    request<{ assets: DesignAsset[] }>(`/api/panes/${encodeURIComponent(paneId)}/design/assets/${encodeURIComponent(assetId)}/variants`, { method: "POST", body: JSON.stringify(input) }),
  setDesignAssetFavorite: (paneId: string, assetId: string, favorite: boolean) =>
    request<{ asset: DesignAsset }>(`/api/panes/${encodeURIComponent(paneId)}/design/assets/${encodeURIComponent(assetId)}`, { method: "PATCH", body: JSON.stringify({ favorite }) }),
  deleteDesignAsset: (paneId: string, assetId: string) =>
    request<{ deleted: true }>(`/api/panes/${encodeURIComponent(paneId)}/design/assets/${encodeURIComponent(assetId)}`, { method: "DELETE" }),
  designRequests: (paneId: string, pages?: number) =>
    request<{ requests: DesignRequest[]; hasMore?: boolean }>(`/api/panes/${encodeURIComponent(paneId)}/design/requests${pages ? `?pages=${pages}` : ""}`, { cache: "no-store" }),
  createDesignRequest: (paneId: string, input: Partial<DesignRequestCreate> & { brief: string }) =>
    request<{ request: DesignRequest }>(`/api/panes/${encodeURIComponent(paneId)}/design/requests`, { method: "POST", body: JSON.stringify(input) }),
  deliverDesignRequest: (paneId: string, requestId: string, input: { assetIds?: string[]; message?: string | null } = {}) =>
    request<{ request: DesignRequest }>(`/api/panes/${encodeURIComponent(paneId)}/design/requests/${encodeURIComponent(requestId)}/deliver`, { method: "POST", body: JSON.stringify(input) }),
  cancelDesignRequest: (paneId: string, requestId: string) =>
    request<{ request: DesignRequest }>(`/api/panes/${encodeURIComponent(paneId)}/design/requests/${encodeURIComponent(requestId)}/cancel`, { method: "POST", body: "{}" }),
  answerDesignRequest: (paneId: string, requestId: string, answer: string) =>
    request<{ request: DesignRequest }>(`/api/panes/${encodeURIComponent(paneId)}/design/requests/${encodeURIComponent(requestId)}/answer`, { method: "POST", body: JSON.stringify({ answer }) }),
  /** A design request from another pane (Marketing Copilot's "Make graphic"), routed to the owner's Design pane. */
  requestDesignFromPane: (fromPaneId: string, input: Partial<DesignRequestCreate> & { brief: string }) =>
    request<{ request: DesignRequest; designPaneId: string | null }>("/api/design/requests", { method: "POST", body: JSON.stringify({ ...input, fromPaneId }) }),
  designEvents: (paneId: string, limit = 100) =>
    request<{ events: DesignEvent[] }>(`/api/panes/${encodeURIComponent(paneId)}/design/events?limit=${limit}`, { cache: "no-store" }),
  designBrandKits: () => request<{ brandKits: DesignBrandKit[] }>("/api/design/brand-kits", { cache: "no-store" }),
  /** The pane's Whiteboard or Page builder document kept in Space (null before its first save). */
  designDocument: (paneId: string, kind: "whiteboard" | "page") =>
    request<{ document: { data: Record<string, unknown>; updatedAt: string } | null }>(`/api/panes/${encodeURIComponent(paneId)}/design/documents/${kind}`, { cache: "no-store" }),
  /** Saves only over `baseUpdatedAt` (the version this window read); otherwise `conflict` with the stored document. */
  saveDesignDocument: (paneId: string, kind: "whiteboard" | "page", data: Record<string, unknown>, baseUpdatedAt: string | null) =>
    request<{ document: { data: Record<string, unknown>; updatedAt: string }; conflict: boolean }>(`/api/panes/${encodeURIComponent(paneId)}/design/documents/${kind}`,
      { method: "PUT", body: JSON.stringify({ data, baseUpdatedAt }) }),
  // Video pane: settings and view, the Studio's sources, the library, music, jobs, requests and activity.
  videoFormats: () => request<{ formats: DesignFormat[] }>("/api/video/formats", { cache: "no-store" }),
  videoTools: () => request<{ tools: VideoToolsStatus }>("/api/video/tools", { cache: "no-store" }),
  videoSettings: (paneId: string) =>
    request<{ metadata: VideoPaneMetadata }>(`/api/panes/${encodeURIComponent(paneId)}/video/settings`, { cache: "no-store" }),
  updateVideoSettings: (paneId: string, metadata: VideoPaneMetadata) =>
    request<{ metadata: VideoPaneMetadata }>(`/api/panes/${encodeURIComponent(paneId)}/video/settings`, { method: "PUT", body: JSON.stringify(metadata) }),
  updateVideoView: (paneId: string, view: Partial<Omit<VideoView, "updatedAt">>) =>
    request<{ view: VideoView }>(`/api/panes/${encodeURIComponent(paneId)}/video/view`, { method: "PUT", body: JSON.stringify(view) }),
  uploadVideoSource: (paneId: string, file: File, fields: { label?: string; description?: string; requestId?: string } = {}) => {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) if (value) form.append(key, value);
    form.append("file", file, file.name || "source");
    return request<{ asset: VideoAsset; probe: Record<string, unknown> }>(`/api/panes/${encodeURIComponent(paneId)}/video/sources`, { method: "POST", body: form });
  },
  videoAssets: (paneId: string, query: { formatId?: string; kind?: VideoAssetKind; requestId?: string; limit?: number } = {}) =>
    request<{ assets: VideoAsset[] }>(`/api/panes/${encodeURIComponent(paneId)}/video/assets?${new URLSearchParams(Object.entries(query).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)]))}`, { cache: "no-store" }),
  deleteVideoAsset: (paneId: string, assetId: string) =>
    request<{ deleted: true }>(`/api/panes/${encodeURIComponent(paneId)}/video/assets/${encodeURIComponent(assetId)}`, { method: "DELETE" }),
  /** Deletes a video or audio file for good: out of the library and Media (an Agent File the library points at stays in Agent Files). */
  deleteVideoFile: (paneId: string, artifactId: string) =>
    request<{ deleted: true; removedAssets: number; keptInAgentFiles: boolean }>(`/api/panes/${encodeURIComponent(paneId)}/video/files/${encodeURIComponent(artifactId)}`, { method: "DELETE" }),
  /** Copies a video or audio file into Agent Files › Media / Video on the server. */
  saveVideoToAgentFiles: (paneId: string, artifactId: string) =>
    request<{ artifact: Artifact; folder: string; alreadyThere: boolean }>(`/api/panes/${encodeURIComponent(paneId)}/video/files/${encodeURIComponent(artifactId)}/agent-file`, { method: "POST", body: "{}" }),
  videoMusicSearch: (paneId: string, input: { query: string; limit?: number }) =>
    request<{ results: VideoMusicResult[] }>(`/api/panes/${encodeURIComponent(paneId)}/video/music/search`, { method: "POST", body: JSON.stringify(input) }),
  videoMusicFetch: (paneId: string, input: { url: string; title?: string; artist?: string; attribution: string }) =>
    request<{ asset: VideoAsset }>(`/api/panes/${encodeURIComponent(paneId)}/video/music/fetch`, { method: "POST", body: JSON.stringify(input) }),
  uploadVideoMusic: (paneId: string, file: File, fields: { label?: string; credits?: string } = {}) => {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) if (value) form.append(key, value);
    form.append("file", file, file.name || "music");
    return request<{ asset: VideoAsset }>(`/api/panes/${encodeURIComponent(paneId)}/video/music`, { method: "POST", body: form });
  },
  /** The AI twin: the owner's cloned voice and Digital Twin look speak the script (spends ElevenLabs and HeyGen credit). */
  videoTwin: (paneId: string, input: { text: string; aspect: VideoTwinCreate["aspect"]; heygenVideoId?: string }) =>
    request<{ job: VideoJob }>(`/api/panes/${encodeURIComponent(paneId)}/video/twin`, { method: "POST", body: JSON.stringify(input) }),
  videoJob: (paneId: string, jobId: string) => request<{ job: VideoJob }>(`/api/panes/${encodeURIComponent(paneId)}/video/jobs/${encodeURIComponent(jobId)}`, { cache: "no-store" }),
  videoRequests: (paneId: string, query: { status?: VideoRequestStatus; limit?: number; pages?: number } = {}) =>
    request<{ requests: VideoRequest[]; hasMore?: boolean }>(`/api/panes/${encodeURIComponent(paneId)}/video/requests?${new URLSearchParams(Object.entries(query).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)]))}`, { cache: "no-store" }),
  createVideoRequest: (paneId: string, input: VideoRequestCreateInput) =>
    request<VideoRequestView & { videoPaneId: string | null; runStarted: boolean }>(`/api/panes/${encodeURIComponent(paneId)}/video/requests`, { method: "POST", body: JSON.stringify(input) }),
  videoRequest: (paneId: string, requestId: string) =>
    request<VideoRequestView & { events: VideoEvent[] }>(`/api/panes/${encodeURIComponent(paneId)}/video/requests/${encodeURIComponent(requestId)}`, { cache: "no-store" }),
  approveVideoRequest: (paneId: string, requestId: string, input: { assetIds?: string[]; message?: string | null } = {}) =>
    request<VideoRequestView>(`/api/panes/${encodeURIComponent(paneId)}/video/requests/${encodeURIComponent(requestId)}/approve`, { method: "POST", body: JSON.stringify(input) }),
  cancelVideoRequest: (paneId: string, requestId: string) =>
    request<VideoRequestView>(`/api/panes/${encodeURIComponent(paneId)}/video/requests/${encodeURIComponent(requestId)}/cancel`, { method: "POST", body: "{}" }),
  answerVideoRequest: (paneId: string, requestId: string, answer: string) =>
    request<VideoRequestView>(`/api/panes/${encodeURIComponent(paneId)}/video/requests/${encodeURIComponent(requestId)}/answer`, { method: "POST", body: JSON.stringify({ answer }) }),
  videoEvents: (paneId: string, limit = 100) =>
    request<{ events: VideoEvent[] }>(`/api/panes/${encodeURIComponent(paneId)}/video/events?limit=${limit}`, { cache: "no-store" }),
  // Agents made from one prompt (plan clipboard:ProxdWUf5jYV step 5): list, create, answer, approve, open in a room, delete.
  customAgents: () => request<{ data: CustomAgentView[] }>("/api/custom-agents", { cache: "no-store" }),
  createCustomAgent: (prompt: string) => request<{ agent: CustomAgentView }>("/api/custom-agents", { method: "POST", body: JSON.stringify({ prompt }) }),
  answerCustomAgent: (id: string, answers: string) =>
    request<{ agent: CustomAgentView }>(`/api/custom-agents/${encodeURIComponent(id)}/answer`, { method: "POST", body: JSON.stringify({ answers }) }),
  approveCustomAgent: (id: string) => request<{ agent: CustomAgentView }>(`/api/custom-agents/${encodeURIComponent(id)}/approve`, { method: "POST", body: "{}" }),
  launchCustomAgent: (id: string, roomId: string) =>
    request<{ agent: CustomAgentView; paneId: string }>(`/api/custom-agents/${encodeURIComponent(id)}/launch`, { method: "POST", body: JSON.stringify({ roomId }) }),
  deleteCustomAgent: (id: string) => request<{ deleted: true }>(`/api/custom-agents/${encodeURIComponent(id)}`, { method: "DELETE" }),
  // App Studio pane: settings, everything the pane shows in one read, briefs, answers and the run.
  appStudioState: (paneId: string) =>
    request<{ metadata: AppStudioPaneMetadata; run: { status: AppStudioRunStatus; paused: boolean; openQuestions: number; pendingBriefs: number }; previews: AppStudioPreview[]; events: AppStudioEvent[] }>(
      `/api/panes/${encodeURIComponent(paneId)}/app-studio/state`, { cache: "no-store" }),
  updateAppStudioSettings: (paneId: string, metadata: AppStudioPaneMetadata) =>
    request<{ metadata: AppStudioPaneMetadata }>(`/api/panes/${encodeURIComponent(paneId)}/app-studio/settings`, { method: "PUT", body: JSON.stringify(metadata) }),
  createAppStudioBrief: (paneId: string, text: string) =>
    request<{ brief: AppStudioEvent; kickoffSent: boolean }>(`/api/panes/${encodeURIComponent(paneId)}/app-studio/briefs`, { method: "POST", body: JSON.stringify({ text }) }),
  answerAppStudioQuestion: (paneId: string, questionId: string, answer: string) =>
    request<{ question: AppStudioEvent }>(`/api/panes/${encodeURIComponent(paneId)}/app-studio/questions/${encodeURIComponent(questionId)}/answer`, { method: "POST", body: JSON.stringify({ answer }) }),
  // Security Copilot pane: everything the pane shows in one read, settings, briefs, answers, reviews, findings, memory and "Check now".
  securityCopilotState: (paneId: string) => request<SecurityCopilotState>(`/api/panes/${encodeURIComponent(paneId)}/security-copilot/state`, { cache: "no-cache" }),
  updateSecurityCopilotSettings: (paneId: string, metadata: SecurityCopilotPaneMetadata) =>
    request<{ metadata: SecurityCopilotPaneMetadata }>(`/api/panes/${encodeURIComponent(paneId)}/security-copilot/settings`, { method: "PUT", body: JSON.stringify(metadata) }),
  createSecurityCopilotBrief: (paneId: string, text: string) =>
    request<{ brief: SecurityEvent; kickoffSent: boolean }>(`/api/panes/${encodeURIComponent(paneId)}/security-copilot/briefs`, { method: "POST", body: JSON.stringify({ text }) }),
  answerSecurityCopilotQuestion: (paneId: string, questionId: string, answer: string) =>
    request<{ question: SecurityEvent }>(`/api/panes/${encodeURIComponent(paneId)}/security-copilot/questions/${encodeURIComponent(questionId)}/answer`, { method: "POST", body: JSON.stringify({ answer }) }),
  decideSecurityCopilotReview: (paneId: string, reviewId: string, approve: boolean, note?: string) =>
    request<{ review: SecurityEvent }>(`/api/panes/${encodeURIComponent(paneId)}/security-copilot/reviews/${encodeURIComponent(reviewId)}/decide`, { method: "POST", body: JSON.stringify({ approve, ...(note ? { note } : {}) }) }),
  updateSecurityCopilotFinding: (paneId: string, findingId: string, status: SecurityFindingView["status"], note: string) =>
    request<{ finding: SecurityFindingView }>(`/api/panes/${encodeURIComponent(paneId)}/security-copilot/findings/${encodeURIComponent(findingId)}`, { method: "PATCH", body: JSON.stringify({ status, note }) }),
  securityCopilotMemory: (paneId: string) => request<{ memories: SecurityMemory[] }>(`/api/panes/${encodeURIComponent(paneId)}/security-copilot/memory`, { cache: "no-store" }),
  createSecurityCopilotMemory: (paneId: string, input: { kind: SecurityMemory["kind"]; key?: string; text: string; pinned?: boolean }) =>
    request<{ memory: SecurityMemory }>(`/api/panes/${encodeURIComponent(paneId)}/security-copilot/memory`, { method: "POST", body: JSON.stringify(input) }),
  deleteSecurityCopilotMemory: (paneId: string, memoryId: string) =>
    request<{ deleted: true }>(`/api/panes/${encodeURIComponent(paneId)}/security-copilot/memory/${encodeURIComponent(memoryId)}`, { method: "DELETE" }),
  securityCopilotRun: (paneId: string, action: "start" | "pause" | "stop") =>
    request<SecurityRunView & { kickoffSent: boolean }>(`/api/panes/${encodeURIComponent(paneId)}/security-copilot/run/${action}`, { method: "POST", body: "{}" }),
  checkSecurityCopilotNow: (paneId: string) =>
    request<{ owners: number; newFindings: number; kicked: number }>(`/api/panes/${encodeURIComponent(paneId)}/security-copilot/watch`, { method: "POST", body: "{}" }),
  // Engineer Copilot lead pane (apps/api/src/engineer-copilot/routes.ts): one read of settings, projects and events, then settings, cancel/release, answers and memory.
  // Pages: the feed's and the finished projects' pages to read (1 each by default); open projects, questions and answers come whole.
  engineerCopilotState: (paneId: string, pages?: { eventPages: number; finishedPages: number }) =>
    request<{ metadata: EngineerCopilotPaneMetadata; projects: EngineerProject[]; events: EngineerEvent[]; more?: { events: boolean; finished: boolean } }>(
      `/api/panes/${encodeURIComponent(paneId)}/engineer-copilot/state${pages ? `?eventPages=${pages.eventPages}&finishedPages=${pages.finishedPages}` : ""}`, { cache: "no-cache" }),
  updateEngineerCopilotSettings: (paneId: string, settings: EngineerCopilotPaneSettings) =>
    request<{ metadata: EngineerCopilotPaneMetadata }>(`/api/panes/${encodeURIComponent(paneId)}/engineer-copilot/settings`, { method: "PUT", body: JSON.stringify(settings) }),
  setEngineerProjectStatus: (paneId: string, projectId: string, status: "READY" | "QUEUED" | "CANCELLED", reason: string) =>
    request<{ project: EngineerProject }>(`/api/panes/${encodeURIComponent(paneId)}/engineer-copilot/projects/${encodeURIComponent(projectId)}/status`, { method: "POST", body: JSON.stringify({ status, reason }) }),
  answerEngineerQuestion: (paneId: string, questionId: string, answer: string) =>
    request<unknown>(`/api/panes/${encodeURIComponent(paneId)}/engineer-copilot/questions/${encodeURIComponent(questionId)}/answer`, { method: "POST", body: JSON.stringify({ answer }) }),
  engineerCopilotMemory: (paneId: string) => request<{ memories: EngineerMemory[] }>(`/api/panes/${encodeURIComponent(paneId)}/engineer-copilot/memory`, { cache: "no-store" }),
  deleteEngineerCopilotMemory: (paneId: string, memoryId: string) =>
    request<unknown>(`/api/panes/${encodeURIComponent(paneId)}/engineer-copilot/memory/${encodeURIComponent(memoryId)}`, { method: "DELETE" }),
  // Monitoring Copilot pane: everything the pane shows in one read, the collector's targets, settings, briefs, answers, memory, the run and "Check now".
  monitoringCopilotState: (paneId: string) => request<MonitoringCopilotState>(`/api/panes/${encodeURIComponent(paneId)}/monitoring-copilot/state`, { cache: "no-cache" }),
  monitoringCopilotTargets: (paneId: string) => request<{ targets: MonitoringTargetView[] }>(`/api/panes/${encodeURIComponent(paneId)}/monitoring-copilot/targets`, { cache: "no-store" }),
  monitoringCopilotCharts: (paneId: string, window: MonitoringChartWindow) => request<MonitoringCharts>(`/api/panes/${encodeURIComponent(paneId)}/monitoring-copilot/charts?window=${window}`, { cache: "no-store" }),
  updateMonitoringCopilotSettings: (paneId: string, metadata: MonitoringCopilotPaneMetadata) =>
    request<{ metadata: MonitoringCopilotPaneMetadata }>(`/api/panes/${encodeURIComponent(paneId)}/monitoring-copilot/settings`, { method: "PUT", body: JSON.stringify(metadata) }),
  createMonitoringCopilotBrief: (paneId: string, text: string) =>
    request<{ brief: MonitoringEvent; kickoffSent: boolean }>(`/api/panes/${encodeURIComponent(paneId)}/monitoring-copilot/briefs`, { method: "POST", body: JSON.stringify({ text }) }),
  decideMonitoringCopilotReview: (paneId: string, reviewId: string, approve: boolean, note?: string) =>
    request<{ review: MonitoringEvent }>(`/api/panes/${encodeURIComponent(paneId)}/monitoring-copilot/reviews/${encodeURIComponent(reviewId)}/decide`, { method: "POST", body: JSON.stringify({ approve, ...(note ? { note } : {}) }) }),
  answerMonitoringCopilotQuestion: (paneId: string, questionId: string, answer: string) =>
    request<{ question: MonitoringEvent }>(`/api/panes/${encodeURIComponent(paneId)}/monitoring-copilot/questions/${encodeURIComponent(questionId)}/answer`, { method: "POST", body: JSON.stringify({ answer }) }),
  monitoringCopilotMemory: (paneId: string) => request<{ memories: MonitoringMemory[] }>(`/api/panes/${encodeURIComponent(paneId)}/monitoring-copilot/memory`, { cache: "no-store" }),
  createMonitoringCopilotMemory: (paneId: string, input: { kind: MonitoringMemory["kind"]; key?: string; text: string; pinned?: boolean }) =>
    request<{ memory: MonitoringMemory }>(`/api/panes/${encodeURIComponent(paneId)}/monitoring-copilot/memory`, { method: "POST", body: JSON.stringify(input) }),
  deleteMonitoringCopilotMemory: (paneId: string, memoryId: string) =>
    request<{ deleted: true }>(`/api/panes/${encodeURIComponent(paneId)}/monitoring-copilot/memory/${encodeURIComponent(memoryId)}`, { method: "DELETE" }),
  monitoringCopilotRun: (paneId: string, action: "start" | "pause" | "stop") =>
    request<MonitoringRunView & { kickoffSent: boolean }>(`/api/panes/${encodeURIComponent(paneId)}/monitoring-copilot/run/${action}`, { method: "POST", body: "{}" }),
  checkMonitoringCopilotNow: (paneId: string) =>
    request<{ owners: number; fired: number; resolved: number; guardian: number }>(`/api/panes/${encodeURIComponent(paneId)}/monitoring-copilot/watch`, { method: "POST", body: "{}" }),
  createDesignBrandKit: (input: DesignBrandKitInput) => request<{ brandKit: DesignBrandKit }>("/api/design/brand-kits", { method: "POST", body: JSON.stringify(input) }),
  updateDesignBrandKit: (id: string, input: Partial<DesignBrandKitInput>) =>
    request<{ brandKit: DesignBrandKit }>(`/api/design/brand-kits/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(input) }),
  deleteDesignBrandKit: (id: string) => request<{ deleted: true }>(`/api/design/brand-kits/${encodeURIComponent(id)}`, { method: "DELETE" }),
  marketingCopilotSettings: (paneId: string) =>
    request<{ metadata: MarketingCopilotPaneMetadata }>(`/api/panes/${encodeURIComponent(paneId)}/marketing-copilot/settings`, { cache: "no-store" }),
  updateMarketingCopilotSettings: (paneId: string, metadata: MarketingCopilotPaneMetadata) =>
    request<{ metadata: MarketingCopilotPaneMetadata }>(`/api/panes/${encodeURIComponent(paneId)}/marketing-copilot/settings`, { method: "PUT", body: JSON.stringify(metadata) }),
  marketingCopilotRun: (paneId: string) =>
    request<MarketingRunView>(`/api/panes/${encodeURIComponent(paneId)}/marketing-copilot/run`, { cache: "no-store" }),
  marketingCopilotRunAction: (paneId: string, action: "start" | "pause" | "stop") =>
    request<MarketingRunView & { kickoffSent?: boolean }>(`/api/panes/${encodeURIComponent(paneId)}/marketing-copilot/run/${action}`, { method: "POST", body: "{}" }),
  createMarketingBrief: (paneId: string, input: { text: string; campaignId?: string | null; channels?: string[] }) =>
    request<{ brief: MarketingEvent }>(`/api/panes/${encodeURIComponent(paneId)}/marketing-copilot/briefs`, { method: "POST", body: JSON.stringify(input) }),
  marketingEvents: (paneId: string, limit = 150) =>
    request<{ events: MarketingEvent[] }>(`/api/marketing-copilot/events?paneId=${encodeURIComponent(paneId)}&limit=${limit}`, { cache: "no-store" }),
  answerMarketingQuestion: (paneId: string, input: { questionId: string; answer: string }) =>
    request<{ memory: MarketingMemory }>(`/api/panes/${encodeURIComponent(paneId)}/marketing-copilot/answer`, { method: "POST", body: JSON.stringify(input) }),
  marketingPosts: () => request<{ posts: MarketingPost[] }>("/api/marketing-copilot/posts?limit=300", { cache: "no-store" }),
  decideMarketingPost: (paneId: string, postId: string, input: { decision: "approve" | "edit" | "revise" | "reject"; title?: string | null; body?: string; scheduledAt?: string | null; note?: string }) =>
    request<{ post: MarketingPost }>(`/api/panes/${encodeURIComponent(paneId)}/marketing-copilot/posts/${encodeURIComponent(postId)}/review`, { method: "POST", body: JSON.stringify(input) }),
  retryMarketingPost: (paneId: string, postId: string) =>
    request<{ post: MarketingPost }>(`/api/panes/${encodeURIComponent(paneId)}/marketing-copilot/posts/${encodeURIComponent(postId)}/retry`, { method: "POST", body: "{}" }),
  marketingCampaigns: () => request<{ campaigns: MarketingCampaign[] }>("/api/marketing-copilot/campaigns", { cache: "no-store" }),
  createMarketingCampaign: (paneId: string, input: { name: string; goal?: string | null; channels?: string[] }) =>
    request<{ campaign: MarketingCampaign }>(`/api/panes/${encodeURIComponent(paneId)}/marketing-copilot/campaigns`, { method: "POST", body: JSON.stringify(input) }),
  decideMarketingCampaign: (paneId: string, campaignId: string, decision: "approve" | "complete" | "cancel") =>
    request<{ campaign: MarketingCampaign }>(`/api/marketing-copilot/campaigns/${encodeURIComponent(campaignId)}/decide?paneId=${encodeURIComponent(paneId)}`, { method: "POST", body: JSON.stringify({ decision }) }),
  marketingRules: () => request<{ rules: MarketingRule[] }>("/api/marketing-copilot/rules", { cache: "no-store" }),
  decideMarketingRule: (ruleId: string, decision: "approve" | "reject" | "retire") =>
    request<{ rule: MarketingRule }>(`/api/marketing-copilot/rules/${encodeURIComponent(ruleId)}/decide`, { method: "POST", body: JSON.stringify({ decision }) }),
  marketingMemory: (query: { query?: string; limit?: number } = {}) =>
    request<{ memories: MarketingMemory[] }>(`/api/marketing-copilot/memory?limit=${query.limit ?? 100}${query.query ? `&query=${encodeURIComponent(query.query)}` : ""}`, { cache: "no-store" }),
  rememberMarketingMemory: (input: { kind: MarketingMemory["kind"]; text: string; key?: string | null; channel?: MarketingMemory["channel"]; pinned?: boolean }) =>
    request<{ memory: MarketingMemory }>("/api/marketing-copilot/memory", { method: "POST", body: JSON.stringify(input) }),
  updateMarketingMemory: (id: string, patch: { text?: string; pinned?: boolean }) =>
    request<{ memory: MarketingMemory }>(`/api/marketing-copilot/memory/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) }),
  marketingAnalytics: () => request<{ metrics: MarketingMetric[]; topPosts: MarketingPost[]; published: number }>("/api/marketing-copilot/analytics", { cache: "no-store" }),
  forgetMarketingMemory: (id: string) => request<{ forgotten: boolean }>(`/api/marketing-copilot/memory/${encodeURIComponent(id)}`, { method: "DELETE" }),
  marketingBookmarks: () => request<{ bookmarks: MarketingBookmark[] }>("/api/marketing-copilot/bookmarks", { cache: "no-store" }),
  createMarketingBookmark: (input: { url: string; title?: string; profileId: string | null; accountLabel: string | null }) =>
    request<{ bookmark: MarketingBookmark }>("/api/marketing-copilot/bookmarks", { method: "POST", body: JSON.stringify(input) }),
  deleteMarketingBookmark: (id: string) => request<{ deleted: boolean }>(`/api/marketing-copilot/bookmarks/${encodeURIComponent(id)}`, { method: "DELETE" }),
  openMarketingBookmark: (paneId: string, id: string) =>
    request<{ bookmark: MarketingBookmark }>(`/api/panes/${encodeURIComponent(paneId)}/marketing-copilot/bookmarks/${encodeURIComponent(id)}/open`, { method: "POST", body: "{}" }),
  freelanceCopilotSettings: (paneId: string) =>
    request<{ metadata: FreelanceCopilotPaneMetadata }>(`/api/panes/${encodeURIComponent(paneId)}/freelance-copilot/settings`, { cache: "no-store" }),
  updateFreelanceCopilotSettings: (paneId: string, metadata: FreelanceCopilotPaneMetadata) =>
    request<{ metadata: FreelanceCopilotPaneMetadata }>(`/api/panes/${encodeURIComponent(paneId)}/freelance-copilot/settings`, { method: "PUT", body: JSON.stringify(metadata) }),
  freelanceCopilotRun: (paneId: string) => request<FreelanceRunView>(`/api/panes/${encodeURIComponent(paneId)}/freelance-copilot/run`, { cache: "no-store" }),
  freelanceCopilotRunAction: (paneId: string, action: "start" | "pause" | "stop") =>
    request<FreelanceRunView & { kickoffSent?: boolean }>(`/api/panes/${encodeURIComponent(paneId)}/freelance-copilot/run/${action}`, { method: "POST", body: "{}" }),
  createFreelanceBrief: (paneId: string, input: { text: string; leadId?: string | null }) =>
    request<{ brief: FreelanceEvent }>(`/api/panes/${encodeURIComponent(paneId)}/freelance-copilot/briefs`, { method: "POST", body: JSON.stringify(input) }),
  freelanceEvents: (paneId: string, limit = 150) =>
    request<{ events: FreelanceEvent[] }>(`/api/freelance-copilot/events?paneId=${encodeURIComponent(paneId)}&limit=${limit}`, { cache: "no-store" }),
  answerFreelanceQuestion: (paneId: string, input: { questionId: string; answer: string }) =>
    request<{ memory: FreelanceMemory }>(`/api/panes/${encodeURIComponent(paneId)}/freelance-copilot/answer`, { method: "POST", body: JSON.stringify(input) }),
  freelanceLeads: () => request<{ leads: FreelanceLead[] }>("/api/freelance-copilot/leads?limit=300", { cache: "no-store" }),
  freelanceLead: (leadId: string) => request<{ lead: FreelanceLead; messages: FreelanceMessage[] }>(`/api/freelance-copilot/leads/${encodeURIComponent(leadId)}`, { cache: "no-store" }),
  decideFreelanceLead: (paneId: string, leadId: string, input: FreelanceLeadDecision) =>
    request<{ lead: FreelanceLead }>(`/api/freelance-copilot/leads/${encodeURIComponent(leadId)}/decide?paneId=${encodeURIComponent(paneId)}`, { method: "POST", body: JSON.stringify(input) }),
  decideFreelanceMessage: (paneId: string, messageId: string, input: FreelanceMessageReviewDecision) =>
    request<{ message: FreelanceMessage }>(`/api/freelance-copilot/messages/${encodeURIComponent(messageId)}/review?paneId=${encodeURIComponent(paneId)}`, { method: "POST", body: JSON.stringify(input) }),
  retryFreelanceMessage: (paneId: string, messageId: string) =>
    request<{ message: FreelanceMessage }>(`/api/freelance-copilot/messages/${encodeURIComponent(messageId)}/retry?paneId=${encodeURIComponent(paneId)}`, { method: "POST", body: "{}" }),
  freelanceAccounts: () => request<{ accounts: FreelanceAccount[] }>("/api/freelance-copilot/accounts", { cache: "no-store" }),
  updateFreelanceAccount: (paneId: string, input: FreelanceAccountUpdate) =>
    request<{ account: FreelanceAccount }>(`/api/freelance-copilot/accounts?paneId=${encodeURIComponent(paneId)}`, { method: "POST", body: JSON.stringify(input) }),
  freelanceMailbox: () => request<{ connected: boolean; config: { host: string; port: number; secure: boolean; user: string } | null; lastUid: number | null; updatedAt: string | null }>("/api/freelance-copilot/mailbox", { cache: "no-store" }),
  connectFreelanceMailbox: (input: { host: string; port: number; secure: boolean; user: string; password: string }) =>
    request<{ connected: boolean }>("/api/freelance-copilot/mailbox", { method: "PUT", body: JSON.stringify(input) }),
  disconnectFreelanceMailbox: () => request<{ removed: boolean }>("/api/freelance-copilot/mailbox", { method: "DELETE" }),
  freelanceFunnel: () => request<FreelanceFunnel>("/api/freelance-copilot/funnel", { cache: "no-store" }),
  decideFreelanceRule: (paneId: string, ruleId: string, decision: "approve" | "reject" | "retire") =>
    request<{ rule: FreelanceRule }>(`/api/freelance-copilot/rules/${encodeURIComponent(ruleId)}/decide?paneId=${encodeURIComponent(paneId)}`, { method: "POST", body: JSON.stringify({ decision }) }),
  freelanceMemory: (query: { query?: string; limit?: number } = {}) =>
    request<{ memories: FreelanceMemory[] }>(`/api/freelance-copilot/memory?limit=${query.limit ?? 100}${query.query ? `&query=${encodeURIComponent(query.query)}` : ""}`, { cache: "no-store" }),
  rememberFreelanceMemory: (input: { kind: FreelanceMemory["kind"]; text: string; key?: string | null; channel?: FreelanceMemory["channel"]; pinned?: boolean }) =>
    request<{ memory: FreelanceMemory }>("/api/freelance-copilot/memory", { method: "POST", body: JSON.stringify(input) }),
  updateFreelanceMemory: (id: string, patch: { text?: string; pinned?: boolean }) =>
    request<{ memory: FreelanceMemory }>(`/api/freelance-copilot/memory/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) }),
  forgetFreelanceMemory: (id: string) => request<{ forgotten: boolean }>(`/api/freelance-copilot/memory/${encodeURIComponent(id)}`, { method: "DELETE" }),
  updateMailCopilotView: (paneId: string, view: MailCopilotViewInput) =>
    request<{ view: MailCopilotView | null }>(`/api/panes/${encodeURIComponent(paneId)}/mail-copilot/view`, { method: "PUT", body: JSON.stringify(view) }),
  // The mailbox of the pane's Google accounts (owner-scoped; paneId narrows to the pane's chosen accounts).
  mailAccounts: (paneId?: string) =>
    request<{ accounts: MailAccountSummary[] }>(`/api/mail-copilot/accounts${paneId ? `?paneId=${encodeURIComponent(paneId)}` : ""}`, { cache: "no-store" }),
  mailLabels: (paneId: string | undefined, account: string) =>
    request<{ labels: MailLabel[] }>(`/api/mail-copilot/labels?${new URLSearchParams({ account, ...(paneId ? { paneId } : {}) })}`, { cache: "no-store" }),
  mailThreads: (paneId: string | undefined, query: { account: string; labelId: string; q?: string; pageToken?: string; max?: number }) =>
    request<MailThreadsPage>(`/api/mail-copilot/threads?${new URLSearchParams({ account: query.account, labelId: query.labelId, ...(query.q ? { q: query.q } : {}),
      ...(query.pageToken ? { pageToken: query.pageToken } : {}), ...(query.max ? { max: String(query.max) } : {}), ...(paneId ? { paneId } : {}) })}`, { cache: "no-store" }),
  mailThread: (paneId: string | undefined, account: string, threadId: string, images = false) =>
    request<{ thread: MailThread }>(`/api/mail-copilot/threads/${encodeURIComponent(threadId)}?${new URLSearchParams({ account, images: images ? "1" : "0", ...(paneId ? { paneId } : {}) })}`, { cache: "no-store" }),
  modifyMailThread: (paneId: string | undefined, threadId: string, input: MailThreadAction) =>
    request<{ ok: true; labels?: MailThreadLabel[] }>(`/api/mail-copilot/threads/${encodeURIComponent(threadId)}/modify`, { method: "POST", body: JSON.stringify({ ...input, ...(paneId ? { paneId } : {}) }) }),
  mailThreadLabels: (paneId: string | undefined, account: string, threadId: string) =>
    request<MailThreadLabels>(`/api/mail-copilot/threads/${encodeURIComponent(threadId)}/labels?${new URLSearchParams({ account, ...(paneId ? { paneId } : {}) })}`, { cache: "no-store" }),
  sendMail: (paneId: string | undefined, input: MailComposeInput) =>
    request<{ messageId: string; threadId: string }>("/api/mail-copilot/messages/send", { method: "POST", body: JSON.stringify({ ...input, ...(paneId ? { paneId } : {}) }) }),
  saveMailDraft: (paneId: string | undefined, input: MailComposeInput) =>
    request<{ draftId: string; messageId: string }>("/api/mail-copilot/drafts", { method: "POST", body: JSON.stringify({ ...input, ...(paneId ? { paneId } : {}) }) }),
  // The copilot's run, activity, questions, reviews and memory (the rail).
  mailCopilotRun: (paneId: string) => request<MailCopilotRunView>(`/api/panes/${encodeURIComponent(paneId)}/mail-copilot/run`, { cache: "no-store" }),
  startMailCopilotRun: (paneId: string) => request<MailCopilotRunView & { kickoffSent: boolean }>(`/api/panes/${encodeURIComponent(paneId)}/mail-copilot/run/start`, { method: "POST", body: "{}" }),
  pauseMailCopilotRun: (paneId: string) => request<MailCopilotRunView>(`/api/panes/${encodeURIComponent(paneId)}/mail-copilot/run/pause`, { method: "POST", body: "{}" }),
  stopMailCopilotRun: (paneId: string) => request<MailCopilotRunView>(`/api/panes/${encodeURIComponent(paneId)}/mail-copilot/run/stop`, { method: "POST", body: "{}" }),
  requestMailFix: (paneId: string, input: MailCopilotFixRequest) =>
    request<{ event: { id: string }; runStarted: boolean }>(`/api/panes/${encodeURIComponent(paneId)}/mail-copilot/fix`, { method: "POST", body: JSON.stringify(input) }),
  mailFixRequests: (paneId: string) => request<{ requests: MailFixRequestView[] }>(`/api/panes/${encodeURIComponent(paneId)}/mail-copilot/fix-requests`, { cache: "no-store" }),
  mailActions: (paneId: string, query: { account?: string; source?: MailActionLogEntry["source"]; limit?: number } = {}) =>
    request<{ actions: MailActionLogEntry[] }>(`/api/mail-copilot/actions?${new URLSearchParams({ paneId, ...(query.account ? { account: query.account } : {}), ...(query.source ? { source: query.source } : {}), ...(query.limit ? { limit: String(query.limit) } : {}) })}`, { cache: "no-store" }),
  syncMailCopilot: (paneId: string) => request<{ accounts: number; created: number }>(`/api/panes/${encodeURIComponent(paneId)}/mail-copilot/sync`, { method: "POST", body: "{}" }),
  mailCopilotEvents: (query: { paneId?: string; threadId?: string; reviewId?: string; since?: string; limit?: number } = {}) =>
    request<{ events: MailCopilotEvent[] }>(`/api/mail-copilot/events?${new URLSearchParams(Object.fromEntries(Object.entries(query).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)])))}`, { cache: "no-store" }),
  answerMailQuestion: (paneId: string, input: { questionId: string; answer: string }) =>
    request<{ memory: MailCopilotMemory }>(`/api/panes/${encodeURIComponent(paneId)}/mail-copilot/answer`, { method: "POST", body: JSON.stringify(input) }),
  decideMailReview: (paneId: string, input: MailCopilotReviewDecision) =>
    request<{ decision: string; sent: { messageId: string; threadId: string } | null }>(`/api/panes/${encodeURIComponent(paneId)}/mail-copilot/review`, { method: "POST", body: JSON.stringify(input) }),
  mailMemory: (query: Partial<MailCopilotMemoryQuery> = {}) =>
    request<{ memories: MailCopilotMemory[] }>(`/api/mail-copilot/memory?${new URLSearchParams({ ...(query.query ? { query: query.query } : {}), ...(query.kinds?.length ? { kinds: query.kinds.join(",") } : {}),
      ...(query.pinnedOnly ? { pinnedOnly: "true" } : {}), ...(query.limit ? { limit: String(query.limit) } : {}) })}`, { cache: "no-store" }),
  rememberMailMemory: (input: MailCopilotMemoryCreate) => request<{ memory: MailCopilotMemory }>("/api/mail-copilot/memory", { method: "POST", body: JSON.stringify(input) }),
  updateMailMemory: (id: string, input: MailCopilotMemoryUpdate) => request<{ memory: MailCopilotMemory }>(`/api/mail-copilot/memory/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(input) }),
  mailRules: (query: { status?: MailRule["status"][] } = {}) =>
    request<{ rules: MailRule[] }>(`/api/mail-copilot/rules${query.status?.length ? `?status=${query.status.join(",")}` : ""}`, { cache: "no-store" }),
  createMailRule: (input: MailRuleProposal) => request<{ rule: MailRule }>("/api/mail-copilot/rules", { method: "POST", body: JSON.stringify(input) }),
  decideMailRule: (id: string, input: MailRuleDecision) => request<{ rule: MailRule }>(`/api/mail-copilot/rules/${encodeURIComponent(id)}/decide`, { method: "POST", body: JSON.stringify(input) }),
  // Mail Campaigns (plan clipboard:IJ2ovfLg1Lbw): what the Mail Copilot pane's Campaigns tab reads and decides.
  mailCampaigns: () => request<{ campaigns: MailCampaign[] }>("/api/mail-campaigns/campaigns", { cache: "no-store" }),
  mailCampaign: (id: string) => request<{ campaign: MailCampaign; stats: MailCampaignStats; recent: MailCampaignSend[] }>(`/api/mail-campaigns/campaigns/${encodeURIComponent(id)}`, { cache: "no-store" }),
  mailCampaignPreview: (id: string, query: { q?: string; offset?: number; limit?: number } = {}) =>
    request<MailCampaignPreview>(`/api/mail-campaigns/campaigns/${encodeURIComponent(id)}/preview?${new URLSearchParams(Object.fromEntries(Object.entries(query).filter(([, value]) => value !== undefined && value !== "").map(([key, value]) => [key, String(value)])))}`, { cache: "no-store" }),
  mailCampaignPreviewMail: (id: string, contactId: string) => request<MailCampaignPreviewMail>(`/api/mail-campaigns/campaigns/${encodeURIComponent(id)}/preview/${encodeURIComponent(contactId)}`, { cache: "no-store" }),
  mailCampaignChecks: (id: string) => request<{ fingerprint: string; current: MailCampaignCheck[]; older: MailCampaignCheck[] }>(`/api/mail-campaigns/campaigns/${encodeURIComponent(id)}/lab`, { cache: "no-store" }),
  decideMailCampaign: (id: string, input: { decision: "approve" | "decline"; fingerprint?: string; note?: string }) =>
    request<{ display: string; campaign: MailCampaign }>(`/api/mail-campaigns/campaigns/${encodeURIComponent(id)}/decide`, { method: "POST", body: JSON.stringify(input) }),
  mailCampaignControl: (id: string, action: "pause" | "resume" | "stop") => request<{ campaign: MailCampaign }>(`/api/mail-campaigns/campaigns/${encodeURIComponent(id)}/${action}`, { method: "POST", body: "{}" }),
  mailCampaignTemplates: () => request<{ templates: Array<MailTemplate & { subject: string; fingerprint: string | null }> }>("/api/mail-campaigns/templates", { cache: "no-store" }),
  mailCampaignTemplate: (id: string) => request<{ template: MailTemplate; version: MailTemplateVersion; versions: Array<{ version: number; fingerprint: string; createdAt: string }> }>(`/api/mail-campaigns/templates/${encodeURIComponent(id)}`, { cache: "no-store" }),
  mailCampaignLists: () => request<{ lists: Array<MailList & { health: MailListHealth }> }>("/api/mail-campaigns/lists", { cache: "no-store" }),
  mailCampaignListContacts: (id: string, query: { q?: string; health?: string; offset?: number } = {}) =>
    request<{ contacts: MailContact[] }>(`/api/mail-campaigns/lists/${encodeURIComponent(id)}/contacts?${new URLSearchParams(Object.fromEntries(Object.entries({ limit: "100", ...query }).filter(([, value]) => value !== undefined && value !== "").map(([key, value]) => [key, String(value)])))}`, { cache: "no-store" }),
  setMailListConsent: (id: string, consentBasis: MailList["consentBasis"]) => request<{ list: MailList }>(`/api/mail-campaigns/lists/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ consentBasis }) }),
  mailCampaignSuppressions: (q?: string) => request<{ suppressions: MailSuppression[] }>(`/api/mail-campaigns/suppressions${q ? `?${new URLSearchParams({ q })}` : ""}`, { cache: "no-store" }),
  mailCampaignSenders: () => request<{ senders: MailSender[] }>("/api/mail-campaigns/senders", { cache: "no-store" }),
  mailOpens: () => request<{ messages: MailTrackedMessage[]; campaigns: Array<{ id: string; name: string; status: MailCampaign["status"]; stats: MailCampaignStats }> }>("/api/mail-campaigns/opens", { cache: "no-store" }),
  setMailSenderWarmup: (id: string, stage: number) => request<{ sender: MailSender }>(`/api/mail-campaigns/senders/${encodeURIComponent(id)}/warmup`, { method: "POST", body: JSON.stringify({ stage }) }),
  setMailSenderBulk: (id: string, bulk: boolean) => request<{ sender: MailSender }>(`/api/mail-campaigns/senders/${encodeURIComponent(id)}/bulk`, { method: "POST", body: JSON.stringify({ bulk }) }),
  forgetMailMemory: (id: string) => request<{ forgotten: boolean }>(`/api/mail-copilot/memory/${encodeURIComponent(id)}`, { method: "DELETE" }),
  mailHabits: (paneId: string) => request<{ habits: MailHabitSender[] }>(`/api/mail-copilot/habits?${new URLSearchParams({ paneId })}`, { cache: "no-store" }),
  forgetMailHabits: (paneId: string, account: string, sender: string) =>
    request<{ forgotten: number; retired: number }>(`/api/mail-copilot/habits?${new URLSearchParams({ paneId, account, sender })}`, { method: "DELETE" }),
  mailAttachmentUrl: (paneId: string | undefined, account: string, messageId: string, attachmentId: string) =>
    `/api/mail-copilot/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}?${new URLSearchParams({ account, ...(paneId ? { paneId } : {}) })}`,
  // Job Copilot v2: run supervisor, queue, memory, fields, activity, questions and reviews.
  jobApplyRun: (paneId: string) => request<JobApplyRunView>(`/api/panes/${encodeURIComponent(paneId)}/job-apply/run`, { cache: "no-store" }),
  startJobApplyRun: (paneId: string) =>
    request<JobApplyRunView & { kickoffSent: boolean }>(`/api/panes/${encodeURIComponent(paneId)}/job-apply/run/start`, { method: "POST", body: "{}" }),
  pauseJobApplyRun: (paneId: string) => request<JobApplyRunView>(`/api/panes/${encodeURIComponent(paneId)}/job-apply/run/pause`, { method: "POST", body: "{}" }),
  stopJobApplyRun: (paneId: string) => request<JobApplyRunView>(`/api/panes/${encodeURIComponent(paneId)}/job-apply/run/stop`, { method: "POST", body: "{}" }),
  addJobApplyQueue: (paneId: string, urls: string[]) =>
    request<{ queued: JobApplication[]; existing: number; rejected: string[] }>(`/api/panes/${encodeURIComponent(paneId)}/job-apply/queue`, { method: "POST", body: JSON.stringify({ urls }) }),
  discoverJobApplyPostings: (paneId: string, input: Partial<JobApplyDiscoverRequest>) =>
    request<JobApplyDiscoverResult>(`/api/panes/${encodeURIComponent(paneId)}/job-apply/discover`, { method: "POST", body: JSON.stringify(input) }),
  reorderJobApplyQueue: (paneId: string, applicationIds: string[]) =>
    request<{ queue: JobApplication[] }>(`/api/panes/${encodeURIComponent(paneId)}/job-apply/queue/order`, { method: "PUT", body: JSON.stringify({ applicationIds }) }),
  removeJobApplication: (id: string) => request<{ removed: true }>(`/api/job-apply/applications/${encodeURIComponent(id)}`, { method: "DELETE" }),
  jobApplyFields: (applicationId: string) =>
    request<{ fields: JobApplicationField[] }>(`/api/job-apply/applications/${encodeURIComponent(applicationId)}/fields`, { cache: "no-store" }),
  editJobApplyField: (id: string, value: string | null) =>
    request<{ field: JobApplicationField }>(`/api/job-apply/fields/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ value }) }),
  jobApplyMemory: (query: Partial<JobApplyMemoryQuery> = {}) => {
    const params = new URLSearchParams();
    if (query.query) params.set("query", query.query);
    if (query.site) params.set("site", query.site);
    if (query.company) params.set("company", query.company);
    if (query.kinds && query.kinds.length > 0) params.set("kinds", query.kinds.join(","));
    if (query.pinnedOnly) params.set("pinnedOnly", "true");
    if (query.limit) params.set("limit", String(query.limit));
    const text = params.toString();
    return request<{ memories: JobApplyMemory[]; total: number }>(`/api/job-apply/memory${text ? `?${text}` : ""}`, { cache: "no-store" });
  },
  rememberJobApplyMemory: (input: JobApplyMemoryCreate) =>
    request<{ memory: JobApplyMemory }>("/api/job-apply/memory", { method: "POST", body: JSON.stringify(input) }),
  updateJobApplyMemory: (id: string, input: JobApplyMemoryUpdate) =>
    request<{ memory: JobApplyMemory }>(`/api/job-apply/memory/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(input) }),
  forgetJobApplyMemory: (id: string) => request<{ forgotten: true }>(`/api/job-apply/memory/${encodeURIComponent(id)}`, { method: "DELETE" }),
  jobApplyEvents: (query: { paneId?: string; applicationId?: string; runId?: string; since?: string; limit?: number } = {}) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== null) params.set(key, String(value));
    const text = params.toString();
    return request<{ events: JobApplyEvent[] }>(`/api/job-apply/events${text ? `?${text}` : ""}`, { cache: "no-store" });
  },
  answerJobApplyQuestion: (applicationId: string, input: { questionId: string; answer: string }) =>
    request<{ memory: JobApplyMemory }>(`/api/job-apply/applications/${encodeURIComponent(applicationId)}/answer`, { method: "POST", body: JSON.stringify(input) }),
  decideJobApplyReview: (applicationId: string, input: JobApplyReviewDecision) =>
    request<{ decision: string }>(`/api/job-apply/applications/${encodeURIComponent(applicationId)}/review`, { method: "POST", body: JSON.stringify(input) }),
  launchReadiness: () => request<LaunchReadiness>("/api/admin/launch-readiness"),
  observability: () => request<ObservabilitySnapshot>("/api/admin/observability"),
  worker: () => request<WorkerReadiness>("/api/admin/worker"),

  // Native File Manager API
  filesList: (query: { path?: string; showHidden?: boolean; mode?: "user" | "admin" } = {}) => {
    const params = new URLSearchParams();
    if (query.path) params.set("path", query.path);
    if (query.showHidden !== undefined) params.set("showHidden", String(query.showHidden));
    if (query.mode) params.set("mode", query.mode);
    return request<FileListResponse>(`/api/files/list?${params.toString()}`, { cache: "no-store" });
  },
  filesDiskUsage: () =>
    request<FileDiskUsageResponse>("/api/files/disk-usage", { cache: "no-store" }),
  filesRead: (query: { path: string; mode?: "user" | "admin"; raw?: boolean }) => {
    const params = new URLSearchParams({ path: query.path });
    if (query.mode) params.set("mode", query.mode);
    if (query.raw) params.set("raw", "true");
    return request<FileReadResponse>(`/api/files/read?${params.toString()}`, { cache: "no-store" });
  },
  filesWrite: (input: { path: string; content: string; mode?: "user" | "admin" }) =>
    request<{ ok: boolean; path: string; size: number; mtime: string }>("/api/files/write", {
      method: "PUT",
      body: JSON.stringify(input)
    }),
  filesCreate: (input: { path: string; type: "file" | "directory"; mode?: "user" | "admin" }) =>
    request<{ ok: boolean; path: string; name: string; isDirectory: boolean; mtime: string }>("/api/files/create", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  filesRename: (input: { oldPath: string; newPath: string; mode?: "user" | "admin" }) =>
    request<{ ok: boolean; oldPath: string; newPath: string }>("/api/files/rename", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  filesChmod: (input: { path: string; octalPermissions: string; mode?: "user" | "admin" }) =>
    request<{ ok: boolean; path: string; mode: number; permissions: string; octalPermissions: string }>(
      "/api/files/chmod",
      {
        method: "POST",
        body: JSON.stringify(input)
      }
    ),
  filesDelete: (input: { path: string; recursive?: boolean; mode?: "user" | "admin" }) =>
    request<{ ok: boolean; path: string }>("/api/files/delete", {
      method: "DELETE",
      body: JSON.stringify(input)
    }),
  filesSearch: (query: { path?: string; query: string; mode?: "user" | "admin"; limit?: number }) => {
    const params = new URLSearchParams({ query: query.query });
    if (query.path) params.set("path", query.path);
    if (query.mode) params.set("mode", query.mode);
    if (query.limit) params.set("limit", String(query.limit));
    return request<FileSearchResponse>(`/api/files/search?${params.toString()}`, { cache: "no-store" });
  },
  /** The Files pane's upload with progress (Uppy, plan clipboard:uY7PO19Wt0Ke); Uppy loads on the first upload. */
  filesUploadWithProgress: async (files: File[], targetDir: string, mode: "user" | "admin", onProgress?: (percent: number) => void) => {
    const [{ uploadFilesWithUppy }, headers] = await Promise.all([import("./features/files-pane/uppy-upload.js"), writeRequestHeaders()]);
    return uploadFilesWithUppy({ files, targetDir, mode, headers, onProgress });
  },
  filesUpload: (formData: FormData) =>
    request<{ ok: boolean; uploadedCount: number; files: string[] }>("/api/files/upload", {
      method: "POST",
      body: formData
    }),
  exportConfigurationUrl: "/api/configuration/export",
  exportConfiguration: (options?: { includeClosedPanes?: boolean; includeApiKeys?: boolean; includeCredentials?: boolean; passphrase?: string; cliAuthRuntimes?: string[] }) =>
    options && (options.includeClosedPanes || options.includeApiKeys || options.includeCredentials)
      ? request<SpaceConfigBundle>("/api/configuration/export", {
          method: "POST",
          body: JSON.stringify(options)
        })
      : request<SpaceConfigBundle>("/api/configuration/export", { cache: "no-store" }),
  configurationCliLogins: () => request<{ items: ConfigurationCliLogin[] }>("/api/configuration/cli-logins", { cache: "no-store" }),
  inspectConfiguration: (bundle: unknown) =>
    request<ConfigurationInspectResult>("/api/configuration/inspect", {
      method: "POST",
      body: JSON.stringify({ bundle })
    }),
  importConfiguration: (input: {
    bundle: unknown;
    mode?: ImportConfigMode;
    confirmReplace?: boolean;
    targetUserId?: string;
    importApiKeys?: boolean;
    importCredentials?: boolean;
    passphrase?: string;
    cliAuthRuntimes?: string[];
    cliAuthConflict?: "backup-and-replace" | "skip-if-logged-in";
    pathRewrite?: { from: string; to: string };
  }) =>
    request<ImportConfigResult>("/api/configuration/import", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  // Database Manager API methods
  databasesListConnections: (options?: { projectPath?: string | null; mode?: "user" | "admin" }) => {
    const params = new URLSearchParams();
    if (options?.projectPath) params.set("projectPath", options.projectPath);
    if (options?.mode) params.set("mode", options.mode);
    return request<{ ok: boolean; connections: DatabaseConnection[] }>(`/api/databases/connections?${params.toString()}`);
  },
  databasesGetConnection: (id: string, mode?: "user" | "admin") =>
    request<{ ok: boolean; connection: DatabaseConnection }>(`/api/databases/connections/${encodeURIComponent(id)}${mode ? `?mode=${mode}` : ""}`),
  databasesCreateConnection: (input: CreateDatabaseConnectionInput) =>
    request<{ ok: boolean; connection: DatabaseConnection }>("/api/databases/connections", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  databasesUpdateConnection: (id: string, input: UpdateDatabaseConnectionInput, mode?: "user" | "admin") =>
    request<{ ok: boolean; connection: DatabaseConnection }>(`/api/databases/connections/${encodeURIComponent(id)}${mode ? `?mode=${mode}` : ""}`, {
      method: "PUT",
      body: JSON.stringify(input)
    }),
  databasesDeleteConnection: (id: string, mode?: "user" | "admin") =>
    request<{ ok: boolean }>(`/api/databases/connections/${encodeURIComponent(id)}${mode ? `?mode=${mode}` : ""}`, {
      method: "DELETE"
    }),
  databasesTestConnection: (input: CreateDatabaseConnectionInput) =>
    request<{ ok: boolean; version?: string; error?: string }>("/api/databases/connections/test", {
      method: "POST",
      body: JSON.stringify(input)
    }),
  databasesDiscover: (roomId?: string, projectPath?: string) => {
    const params = new URLSearchParams();
    if (projectPath) params.set("projectPath", projectPath);
    const url = roomId ? `/api/rooms/${encodeURIComponent(roomId)}/databases/discover?${params.toString()}` : `/api/rooms/any/databases/discover?${params.toString()}`;
    return request<{ ok: boolean; discovered: DatabaseDiscoveryItem[] }>(url);
  },
  databasesGetCatalog: (connectionId: string, database?: string, mode?: "user" | "admin") => {
    const params = new URLSearchParams();
    if (database) params.set("database", database);
    if (mode) params.set("mode", mode);
    return request<{ ok: boolean; catalog: DatabaseCatalog }>(`/api/databases/connections/${encodeURIComponent(connectionId)}/catalog?${params.toString()}`);
  },
  databasesGetTableData: (connectionId: string, tableName: string, query: DatabaseTableDataQuery & { mode?: "user" | "admin" }) => {
    const params = new URLSearchParams();
    if (query.schema) params.set("schema", query.schema);
    if (query.page) params.set("page", String(query.page));
    if (query.pageSize) params.set("pageSize", String(query.pageSize));
    if (query.sortColumn) params.set("sortColumn", query.sortColumn);
    if (query.sortDirection) params.set("sortDirection", query.sortDirection);
    if (query.search) params.set("search", query.search);
    if (query.filterColumn) params.set("filterColumn", query.filterColumn);
    if (query.filterValue) params.set("filterValue", query.filterValue);
    if (query.filterOp) params.set("filterOp", query.filterOp);
    if (query.mode) params.set("mode", query.mode);
    return request<{ ok: boolean } & DatabaseTableDataResponse>(
      `/api/databases/connections/${encodeURIComponent(connectionId)}/tables/${encodeURIComponent(tableName)}/data?${params.toString()}`
    );
  },
  databasesInsertRow: (connectionId: string, tableName: string, body: { schema?: string; values: Record<string, unknown>; mode?: "user" | "admin" }) =>
    request<{ ok: boolean; affectedRows: number; newRow?: Record<string, unknown> }>(
      `/api/databases/connections/${encodeURIComponent(connectionId)}/tables/${encodeURIComponent(tableName)}/rows${body.mode ? `?mode=${body.mode}` : ""}`,
      { method: "POST", body: JSON.stringify(body) }
    ),
  databasesUpdateRow: (connectionId: string, tableName: string, body: { schema?: string; keys: Record<string, unknown>; values: Record<string, unknown>; mode?: "user" | "admin" }) =>
    request<{ ok: boolean; affectedRows: number; newRow?: Record<string, unknown> }>(
      `/api/databases/connections/${encodeURIComponent(connectionId)}/tables/${encodeURIComponent(tableName)}/rows${body.mode ? `?mode=${body.mode}` : ""}`,
      { method: "PUT", body: JSON.stringify(body) }
    ),
  databasesDeleteRow: (connectionId: string, tableName: string, body: { schema?: string; keys: Record<string, unknown>; mode?: "user" | "admin" }) =>
    request<{ ok: boolean; affectedRows: number }>(
      `/api/databases/connections/${encodeURIComponent(connectionId)}/tables/${encodeURIComponent(tableName)}/rows${body.mode ? `?mode=${body.mode}` : ""}`,
      { method: "DELETE", body: JSON.stringify(body) }
    ),
  databasesCreateTable: (connectionId: string, body: { schema?: string; tableName: string; columns: Array<{ name: string; type: string; nullable?: boolean; defaultValue?: string; isPrimaryKey?: boolean }>; mode?: "user" | "admin" }) =>
    request<{ ok: boolean; message?: string }>(
      `/api/databases/connections/${encodeURIComponent(connectionId)}/tables${body.mode ? `?mode=${body.mode}` : ""}`,
      { method: "POST", body: JSON.stringify(body) }
    ),
  databasesAlterTable: (connectionId: string, tableName: string, body: { action: "ADD_COLUMN" | "DROP_COLUMN" | "ADD_INDEX" | "DROP_INDEX"; schema?: string; column?: { name: string; type: string; nullable?: boolean; defaultValue?: string }; columnName?: string; index?: { name: string; columns: string[]; unique?: boolean }; indexName?: string; mode?: "user" | "admin" }) =>
    request<{ ok: boolean; message?: string }>(
      `/api/databases/connections/${encodeURIComponent(connectionId)}/tables/${encodeURIComponent(tableName)}/structure${body.mode ? `?mode=${body.mode}` : ""}`,
      { method: "PUT", body: JSON.stringify(body) }
    ),
  databasesDropTable: (connectionId: string, tableName: string, schema?: string, mode?: "user" | "admin") => {
    const params = new URLSearchParams();
    if (schema) params.set("schema", schema);
    if (mode) params.set("mode", mode);
    return request<{ ok: boolean; message?: string }>(
      `/api/databases/connections/${encodeURIComponent(connectionId)}/tables/${encodeURIComponent(tableName)}?${params.toString()}`,
      { method: "DELETE" }
    );
  },
  databasesExecuteSql: (body: DatabaseExecuteSqlRequest & { mode?: "user" | "admin" }) =>
    request<DatabaseExecuteSqlResponse>(`/api/databases/sessions/execute${body.mode ? `?mode=${body.mode}` : ""}`, {
      method: "POST",
      body: JSON.stringify(body)
    }),
  databasesCancelSql: (sessionId: string, connectionId: string) =>
    request<{ ok: boolean }>(`/api/databases/sessions/${encodeURIComponent(sessionId)}/cancel?connectionId=${encodeURIComponent(connectionId)}`, {
      method: "POST"
    }),
  databasesImport: (connectionId: string, body: { format: "SQL" | "CSV"; table?: string; schema?: string; content: string; mode?: "user" | "admin" }) =>
    request<{ ok: boolean; importedRows: number; message?: string }>(
      `/api/databases/connections/${encodeURIComponent(connectionId)}/transfers/import${body.mode ? `?mode=${body.mode}` : ""}`,
      { method: "POST", body: JSON.stringify(body) }
    ),
  databasesExport: (connectionId: string, body: { format: "SQL" | "CSV"; table?: string; schema?: string; includeStructure?: boolean; includeData?: boolean; mode?: "user" | "admin" }) =>
    request<string>(
      `/api/databases/connections/${encodeURIComponent(connectionId)}/transfers/export${body.mode ? `?mode=${body.mode}` : ""}`,
      { method: "POST", body: JSON.stringify(body) }
    ),
  /** A video request from a pane the operator works in (the Live pane); the Video pane of the room delivers it as Media. */
  requestVideoFromPane: (paneId: string, input: import("@space/contracts").VideoRequestCreateInput) =>
    request<{ request: import("@space/contracts").VideoRequest; assets: unknown[]; videoPaneId: string | null; runStarted: boolean }>("/api/video/requests", {
      method: "POST",
      body: JSON.stringify({ fromPaneId: paneId, ...input })
    })
};
import type { SharedMemoryContent, SharedMemoryEntry, SharedMemoryPolicy } from "@space/contracts";
import { SPACE_INSTALL_ROOT } from "@space/contracts";

/** One Nous turn's steps from the step log (apps/api/src/nous/turn-trace.ts). */
export interface NousTurnTrace {
  turnId: string; turn: NousTurnFacts | null; steps: Array<{ at: string; step: string; ms?: number } & Record<string, unknown>>;
  text: string | null; external: string[]; totals: { tools: number; failed: number; ms: number | null; costUsd: number | null };
}
