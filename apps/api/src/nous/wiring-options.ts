import type { SocialConnections } from "../social-connections.js";
import type { MailCampaignsService } from "../mail-campaigns/service.js";
import { type CellTurnDeps } from "../computer/cell-turn.js";
import { type NotificationService } from "../notifications/service.js";
import { type BrowserControlActivity } from "../browser-control-activity.js";
import { z } from "zod";
import { type ApiProviderAccountList, type ClaudeUsageAccountList, type PaneCliSession, type DeployQueueReport, type Pane, type MonitoringCollectorConfig } from "@space/contracts";
import type { LiveHistoryRepository } from "@space/db";
import { type ControlRepository, type NousRepository, type RoomAgentMonitorRepository } from "@space/db";
import type { PaneBrowserAccountControl } from "../pane-browser-routes.js";
import type { NousOpsDeps } from "./ops-views.js";
import type { VaultModule } from "../vault/wiring.js";
import { type CanonicalMemoryBridge, type SpaceEventBus, type SpaceStore } from "@space/runtime";
import type { FreelanceCopilotService } from "../freelance-copilot/service.js";
import type { DesignService } from "../design/service.js";
import type { VideoService } from "../video/service.js";
import type { AppStudioService } from "../app-studio/service.js";
import type { SecurityCopilotService } from "../security-copilot/service.js";
import type { MonitoringCopilotService } from "../monitoring-copilot/service.js";
import type { EngineerCopilotService } from "../engineer-copilot/service.js";
import type { JobApplyService } from "../job-apply/service.js";
import type { MailCopilotService } from "../mail-copilot/service.js";
import type { MarketingCopilotService } from "../marketing-copilot/service.js";
import { type ReleaseTrainActor, type ReleaseTrainInput } from "../release-trains.js";
import type { RoomAgentTools } from "../room-agent-tools.js";
import type { RoomPaneObservation } from "../room-pane-control.js";
import type { DashboardAgentsSample } from "../room-routes.js";
import { type HostSwapReader, type ServerLoadDeps } from "./server-load.js";
import { type PaneLastAnswerDeps } from "./last-answer.js";
import { type NousRunner } from "./service.js";
import { type NousSubagentDeps } from "./subagents.js";
import type { HealthCollectorSample } from "../system-health-collector.js";
import { type NousToolDeps } from "./tools.js";
import type { CliUpdateAllRunner } from "../cli-maintenance.js";
import { type CopilotInvoke, type PaneCliStartDeps } from "./copilot-control.js";
import { type NousTelegramDeps } from "./telegram.js";
import { type PaneSummaryRunner } from "./pane-board.js";
import { type NousLiveVoiceRuntime } from "./live/relay.js";

export interface NousWiringOptions {
  poolRecovery?: import("./provider-recovery.js").RecoveryCheck;
  /** Space Memory's embeddings (bge-m3 through Space Gateway): Nous's lessons are recalled with them (31/10); absent, by keywords alone. */
  memoryEmbedding?: ((texts: string[], purpose: "document" | "query") => Promise<number[][]>) | undefined;
  config: { databaseUrl?: string | null; installRoot?: string; instance: string; port?: number; spaceMemoryIndexPath?: string; spaceMemoryMonthlyPath?: string; spaceMemoryLockPath?: string; browserEvidenceArtifactRoot?: string; browserEvidenceEnabled?: boolean; browserEvidenceChromePath?: string; browserSessionsEnabled?: boolean;
    /** A public install (plan clipboard:1NF6u6gcCwtj): turns run in its CLI container, whose MCP calls come back to cliApiBaseUrl. */
    publicDistribution?: boolean; multiUserEnabled?: boolean; cliEnabled?: boolean; cliHostSocketPath?: string; cliApiBaseUrl?: string | null; cliWorkspaceRoot?: string; instanceJobs?: Partial<Record<string, boolean>>;
    /** A Nous Cloud box's Space Gateway entry and its per-account key file (plan clipboard:yw_pvUb_616N): set, Nous runs on Auto with no provider text. */
    nousCloudGatewayUrl?: string | null; nousCloudGatewayKeyFile?: string | null;
    /** R11-1: Space Gateway's address, whose /health the gateway hold's minute probe reads (stable and dev only). */
    gatewayUrl?: string;
    /** Where the link library reads a YouTube video's captions (link-library/wiring.ts). */
    videoWorkRoot?: string; videoToolsDir?: string;
    /** The monitoring collector, whose Prometheus gives the physical host's swap (server-load.ts); none: this machine's. */
    monitoringCollector?: MonitoringCollectorConfig;
    /** The physical host's matchers in that collector (SPACE_LOAD_HOST_SELECTOR); none: this machine's swap. */
    loadHostSelector?: string | null;
    /** Space Gateway and the API's own key: the conversation's steps are translated into the operator's agent language on them (step-translations.ts). */
    codexLbBaseUrl?: string | null; codexLbKeyFile?: string | null;
    /** Nous Live's server-held Gateway key (plan clipboard:f5TgJ4IIJF1m), the four free pools only. */
    nousLiveGatewayKeyFile?: string; designGatewayKeyFile?: string };
  /** The API as the CLIs reach it (cliAgentFilesApiBaseUrl), for the turn's MCP endpoint. */
  apiBaseUrl: string;
  /** The instance job: the inbox, the heartbeat, holding notifications and taking over auto-answer (stable only by default). */
  autonomous: boolean;
  /** The managed-plan controller job runs on this instance (plan map, 2026-10-25: off, managed executions never advance). */
  planControllerRunning?: boolean;
  /** The merge queues' reports (space_queue_status and the plan map's holds); by default the stable and dev queue roots. */
  queues?: () => Promise<Array<{ name: string; report: DeployQueueReport | null }>>;
  auth: { sessionSecret: string };
  /** Nous Computer's headless hub (server.ts, nousComputerFromEnv): every turn runs in the owner's tenant cell (computer/cell-turn.ts). */
  computer?: { deps: CellTurnDeps; cellProven(tenantId: string, proof: string | string[] | undefined): boolean } | undefined;
  store: SpaceStore;
  routeOptions: Record<string, unknown>;
  parseBody<TSchema extends z.ZodTypeAny>(schema: TSchema, body: unknown): z.infer<TSchema>;
  parseQuery<TSchema extends z.ZodTypeAny>(schema: TSchema, query: unknown): z.infer<TSchema>;
  readActivity(roomId: string): Promise<DashboardAgentsSample>;
  roomTools: Pick<RoomAgentTools, "execute">;
  inspectPane(pane: Pane): Promise<RoomPaneObservation>;
  answerCli(pane: Pane, input: { sessionId: string; answer: string; fingerprint?: string }, traceId: string): Promise<unknown>;
  /** Keys into a CLI session's terminal, serialized with other typing (space_clear_pane_draft). */
  pressKeys?(sessionId: string, keys: string, traceId: string): Promise<unknown>;
  releaseTrain(input: ReleaseTrainInput, by: ReleaseTrainActor & { operatorApproved?: boolean }): Promise<string>;
  notifications: Pick<NotificationService, "raise" | "resolve" | "list" | "setStatus" | "get" | "addPayload" | "unresolvedBySource" | "releaseHeldForNous"> & Partial<Pick<NotificationService, "dropCarriedDuplicates" | "backNoReply" | "move">>
    & Partial<Pick<NotificationService, "setThreadOf" | "setBriefLookups" | "setDossierReaders" | "remake" | "clearThreadPush" | "telegramMessageIds">>
    & Partial<Pick<NotificationService, "releaseQuietHeld" | "listPushDevices">>;
  /** Which CLI pane drives each pane browser (the browser routes' control activity): a card's browser page prefers that CLI's browser. */
  browserAgents?: Pick<BrowserControlActivity, "agentFor" | "usedAt" | "teleportedAt">;
  copilots: { mail?: MailCopilotService; marketing?: MarketingCopilotService; freelance?: FreelanceCopilotService; job?: JobApplyService; design?: DesignService; appStudio?: AppStudioService; video?: VideoService; security?: SecurityCopilotService; monitoring?: MonitoringCopilotService; mailCampaigns?: MailCampaignsService; engineer?: EngineerCopilotService; social?: SocialConnections | null };
  /** The SYSTEM_HEALTH sampler and the CLI sessions' root processes, for the server's load state (server-load.ts). */
  health?: ServerLoadDeps["health"] & { onSample?(listener: (sample: HealthCollectorSample) => void): () => void };
  /** Test seam: the physical host's swap; otherwise read from config.monitoringCollector. */
  hostSwap?: HostSwapReader;
  /** Read-only ops views for Nous's tools (services, token usage, Space Gateway; plan clipboard:8s0ZNiO3q5ZT S5). */
  ops?: NousOpsDeps;
  vault?: VaultModule;
  /** A pane's live browser for space_look (eyes, operator request 2026-10-24); absent on an instance without a browser host. */
  browser?: NousToolDeps["browser"];
  /** Settings' guarded CLI update-all (space_cli_update: CLI upgrades are never the operator's, plan clipboard:-RDH4NlHBL8L). */
  cliUpdateAllRunner?: CliUpdateAllRunner;
  /** The pane browsers' account and network route control (plan clipboard:iLvBs5eOMZjF: space_browser_set_route). */
  paneBrowserAccounts?: { current: PaneBrowserAccountControl | null };
  /** The resident Browser Host's health (its start time), for the stale-host line (round 9 item 4). */
  browserHostHealth?: () => Promise<{ startedAt: string; buildCommit?: string | null; tolerantPaneRows?: boolean } | null>;
  /** The CLI pane host's health (its start and build): a guarded restart decision it already had is withdrawn (W45 step 3). */
  paneHostHealth?: () => Promise<{ startedAt: string; buildCommit?: string | null } | null>;
  /** Telegram two-way (2026-10-24): the paired chat's persistence and bot secrets; the poller runs with the `nous` job (stable only). */
  telegram?: Pick<NousTelegramDeps, "persistence" | "secrets" | "clientFactory">;
  sessionPids?(sessions: readonly PaneCliSession[]): Promise<ReadonlyMap<string, number>>;
  /** Space Control's records, for the texts held for a calm server (held-dispatch.ts). */
  controlRepository?: ControlRepository;
  /** The owner's own API as Space Control calls it, for space_copilot_control. */
  invoke?: CopilotInvoke;
  /** A rail-tab CLI pane's headless start and host check (app.ts railCli): start_agent then never leaves a record without a process. */
  railCli?: Pick<PaneCliStartDeps, "start" | "hostRunning" | "gatewayAccount">;
  /** The CLI runtimes signed in and ready now: a goal waiting on the operator wakes when one turns ready (goals.ts readyRuntimes). */
  readyCliRuntimes?: () => Promise<string[]>;
  /** The app's event stream (the pane board's ids-only updates). */
  eventBus?: Pick<SpaceEventBus, "publish"> & Partial<Pick<SpaceEventBus, "subscribe">>;
  /** The room monitor's events, for Nous's scorecard (how fast waiting panes get unblocked). */
  monitorEvents?: Pick<RoomAgentMonitorRepository, "listEvents" | "listOwnerEvents" | "getEvent">;
  /** The CLI host's process per session, to read a Claude pane's last answer (space_read_pane reply "last"). */
  activeSessionPids?: PaneLastAnswerDeps["activeSessionPids"];
  /** The instance job "nous-pane-board": refresh the pane board's lines on Nous's interval (stable only by default). */
  paneBoardJob?: boolean;
  /** The instance job "gateway-priority-panes": send Space Gateway the panes of open operator requests every minute (stable only by default). */
  priorityPanesJob?: boolean;
  /** The Research Council's service (council/wiring.ts), driven by Nous as the operator. */
  council?: NousToolDeps["council"];
  /** The operator's Live voice dialogue (live-history-routes.ts), read only. */
  liveHistory?: Pick<LiveHistoryRepository, "read" | "write">;
  /** The owner's Live voice connections (setup-owner-voice-runtime.ts): Nous Live relays Vercel AI Gateway and the Local PC through them. */
  liveVoice?: { runtime: NousLiveVoiceRuntime & { status(owner: string): Promise<{ providers: Array<{ id: string; configured: boolean; missingReason?: string }> }> };
    websocketRouteOptions: Record<string, unknown> & { websocket: true } };
  /** The agent workspace Nous reads files from (tests); default <agent home>/agent-workspace. */
  filesRoot?: string;
  /** Nous's own folder (tests); default <var>/nous-workspace, linked as ~/agent-workspace/nous. */
  ownRoot?: string;
  /** The pane board's summary model; by default a headless Claude Code run without tools in stable's worker (chess-cli.ts). */
  paneBoardRunner?: PaneSummaryRunner;
  /** Cached Claude usage for token monitoring and conservation only; every run routes through Space Gateway. */
  claudeUsageProvider?: (() => Promise<{ data: ClaudeUsageAccountList["data"] }>) & { peek?: () => ClaudeUsageAccountList | null };
  /** The API keys' balances (Nous reads only the last sample, `peek`) and the gemini pane open check (app.ts), both for its provider advice. */
  apiProviderAccountsProvider?: (() => Promise<ApiProviderAccountList>) & { peek?: () => ApiProviderAccountList | null }; checkGeminiQuota?: () => Promise<{ allowed: boolean }>;
  repository?: NousRepository;
  runner?: NousRunner;
  /** A helper turn of space_subagents (tests); default: the worker, like `runner`. */
  helperRunner?: NousSubagentDeps["run"];
  /** Space Memory; by default the canonical files the config names. */
  canonicalMemory?: CanonicalMemoryBridge;
  /** The Vault broker's root reinstall (tests); default the oneshot unit (service-restarts.ts). */
  vaultBrokerReinstall?: () => Promise<string>;
  /** Agent sites: the PUBLIC_SITE decision action makes the staged site live (public-sites-service.ts). */
  publicSites?: { approve(owner: string, siteId: string): Promise<string> };
  /** A YouTube pane's saved playback (its updatedAt, ms, moves while a video plays): the standing orders never close a video being watched. */
  youtubePlayback?(paneId: string): Promise<{ updatedAt: number } | null>; youtubeToken?: NousToolDeps["youtubeToken"];
}
