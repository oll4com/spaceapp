import { existsSync } from "node:fs";
import { apiPackageVersion } from "./package-version.js";
import { dirname, isAbsolute, join } from "node:path";
import {
  cliChatTurnDefaultRuntimeIds,
  DOT_WORKSPACE_ROOT,
  mcpServerConfigListSchema,
  voiceTranscriptionModelSchema,
  voiceModelVoiceSchema,
  instanceBackgroundJobEnabled,
  instanceBackgroundJobs,
  type InstanceBackgroundJob,
  type McpServerConfig,
  type SpaceInstance,
  type VoiceTranscriptionModel,
  type VoiceModelVoice,
  type VncPreset,
  vncPresetSchema,
  monitoringCollectorDefaults,
  monitoringCollectorUrlAllowed,
  parseMonitoringCollectorNetwork,
  type MonitoringCollectorConfig,
  FREELANCE_EGRESS_ROUTES,
  type FreelanceEgressProxies
} from "@space/contracts";
import { resolveCanonicalSpaceMemoryPaths } from "@space/runtime";
import {
  configuredCliCredentialSmoke,
  configuredCliLoginBootstrap,
  configuredCliRuntimeCommands,
  type CliRuntimeKey
} from "./cli-runtime-descriptors.js";
import { parseLiveModelPolicy, type LiveModelPolicy } from "./live-model-policy.js";
import { validateT3ApiEnv } from "./t3-env.js";
import { SPACE_AGENT_HOME, SPACE_INSTALL_ROOT } from "@space/contracts";
import { defaultPaneHostSocket } from "@space/cli-host";

export interface SpaceApiConfig {
  t3CodeEnabled: boolean;
  t3CodeSocketPath: string;
  t3CodeProxyTimeoutMs: number;
  t3CodeHealthTimeoutMs: number;
  instance: SpaceInstance;
  /** Jobs that would repeat copied stable work; a dev instance runs only those it opts into. */
  instanceJobs: Record<InstanceBackgroundJob, boolean>;
  host: string;
  port: number;
  version: string;
  runtimeStore: "memory" | "postgres";
  databaseUrl: string | null;
  databasePoolIdleTimeoutMs: number;
  databasePoolConnectionTimeoutMs: number;
  enableDbSweep: boolean;
  temporalAddress: string;
  temporalNamespace: string;
  temporalTaskQueue: string;
  workflowsEnabled?: boolean;
  /** The public SpaceApp installer (run-spaceapp) runs this API; CLIs there run as an unprivileged user. */
  publicDistribution?: boolean;
  /** Invites and per-user sign-in (plan clipboard:VrMJ14wJPmVs); off until each user gets an isolated CLI container. */
  multiUserEnabled?: boolean;
  /** Nous Computer control plane (K2, plan clipboard:ZGz1LnD51ELH): the Nous app is the only UI; off on every SpaceApp install. */
  headless?: boolean;
  /** Headless Google sign-up (K2 §4) is open to invited emails only while this terms version is set; the app sends it back as accepted. */
  signupTermsVersion?: string;
  enableDummyTurns: boolean;
  enableCodexTurns: boolean;
  agentPaneEnabled: boolean;
  codexLbConfigured: boolean;
  codexLbBaseUrl: string | null;
  codexLbKeyFile: string | null;
  codexLbKeyName: string | null;
  /** SpaceApp Model's own OpenAI-compatible `/v1` where no Space Gateway runs (a public install's model container); else the gateway's `/pools/local/v1`. */
  localModelUrl?: string | null;
  /** The pinned SpaceApp Model id it serves (local-chat-models.json). */
  localModel?: string;
  /** Space Gateway base URL (the native account load balancer service). */
  gatewayUrl: string;
  /** A Nous Cloud box: its SpaceApp's Nous Cloud Gateway entry and this account's key file (separate from SPACE_GATEWAY_*, which other features use). */
  nousCloudGatewayUrl: string | null;
  nousCloudGatewayKeyFile: string | null;
  nousCloudClaudeMax: boolean;
  codexAppServerEnabled: boolean;
  codexAppServerCommand: string;
  codexAppServerTransport: string;
  codexAppServerSocketPath: string | null;
  codexAppServerWebsocketUrl: string | null;
  codexAppServerSchemaDir: string | null;
  codexAppServerHome: string | null;
  /** Space Dots Stage 7: the operator's versioned model price list. */
  modelPriceCatalogPath?: string | null;
  codexAppServerKeyFile: string | null;
  codexAppServerKeyEnv: string;
  codexAppServerAllowStdioSpawn: boolean;
  codexAppServerAllowTurnExecution: boolean;
  codexAppServerAllowTurnSmoke: boolean;
  cliEnabled: boolean;
  cliCommandPath: string | null;
  cliWorkspaceRoot: string;
  cliTokenTtlMs: number;
  cliHostSocketPath: string;
  /** Unlimited when null; a dev instance caps its own pane host. */
  cliMaxRunningSessions: number | null;
  cliRootEnabled: boolean;
  cliAdminHostSocketPath: string;
  /** Multi-user: JSON map of user id to that user's pane host socket (cli-user-hosts.ts). */
  cliHostSocketsFile: string | null;
  cliCodexDefaultModel: string | null;
  cliCodexDefaultReasoningEffort: string | null;
  cliRuntimeCommands: Record<CliRuntimeKey, string>;
  cliVpnEnabled: boolean;
  cliVpnLauncherPath: string;
  cliCredentialSmoke: Record<CliRuntimeKey, boolean>;
  cliLoginBootstrap: Record<CliRuntimeKey, boolean>;
  cliMaintenanceRepairEnabled: boolean;
  cliKimiLoginBootstrapEnabled: boolean;
  cliGrokLoginBootstrapEnabled: boolean;
  cliClaudeLoginBootstrapEnabled: boolean;
  cliChatTurnsEnabled: boolean;
  cliChatTurnRuntimeIds: string[];
  mcpServerConfigs?: McpServerConfig[];
  mcpConfigError?: string | null;
  mcpDiscoverySmokeEnabled?: boolean;
  mcpToolExecutionEnabled: boolean;
  mcpToolBridgeEnabled: boolean;
  mcpAllowlistedSchemaHashes: string[];
  mcpToolExecutionTimeoutMs: number;
  memoryEmbeddingSmokeEnabled: boolean;
  memoryEmbeddingProvider: string | null;
  memoryEmbeddingModel: string | null;
  memoryEmbeddingDimensions: number;
  memoryEmbeddingBaseUrl: string;
  memoryEmbeddingKeyFile: string | null;
  /** The Design pane's Space Gateway key (`space-admin-action design-key`): image models only, a daily cost cap. */
  designGatewayKeyFile: string;
  /** Nous Live's Space Gateway key (`nous-live`, plan clipboard:f5TgJ4IIJF1m): only the four free Live pools (nous/space-provider.ts), held by the API alone. */
  nousLiveGatewayKeyFile: string;
  /** The monitoring collector's scrape token for GET /api/metrics/scrape (root-provisioned; missing: the scrape is refused). */
  metricsTokenFile: string;
  mailSignalsKeyFile: string;
  /** The Monitoring Copilot's collector network and the host its empty addresses read as; unset (public installs): any private address, none set. */
  monitoringCollector: MonitoringCollectorConfig;
  /** The physical host's PromQL matchers in the collector (SPACE_LOAD_HOST_SELECTOR); null: no hypervisor, this machine's swap. */
  loadHostSelector: string | null;
  /** The Video pane's engine files (one folder per pane; never /tmp) and its pinned tools (venv, models, auto-editor). */
  videoWorkRoot: string;
  videoToolsDir: string;
  /** The Studio's source upload cap; nginx allows 500 MB. */
  videoSourceMaxBytes: number;
  /** The dedicated key that seals connector tokens and copilot mailbox passwords (hardening plan step 9). */
  connectorKeyFile: string;
  memoryEmbeddingKeyName: string | null;
  memoryEmbeddingTimeoutMs: number;
  memoryGraphEnabled: boolean;
  memoryMaintenanceEnabled: boolean;
  memoryMutationsEnabled: boolean;
  memoryGraphRoot: string;
  voiceTranscriptionEnabled: boolean;
  voiceTranscriptionBaseUrl: string;
  voiceTranscriptionKeyFile: string | null;
  voiceTranscriptionModel: VoiceTranscriptionModel;
  voiceTranscriptionVoice: VoiceModelVoice;
  voiceTranscriptionDelay: "minimal" | "low" | "medium" | "high" | "xhigh";
  voiceTranscriptionTimeoutMs: number;
  voiceTranscriptionMaxDurationMs: number;
  googleVoiceKeyFile: string | null;
  /** Firebase service account key (JSON) for FCM pushes to the Android app; null keeps push off (dev). */
  fcmServiceAccountFile: string | null;
  /** Service account key (JSON) of the Cloud project linked to the Play Console app, for Play Integrity verdicts at pairing and decide; null: not checked. */
  playIntegrityServiceAccountFile: string | null;
  googleVoiceApiKey: string | null;
  googleVoiceBaseUrl: string;
  awsVoiceKeyFile: string | null;
  awsAccessKeyId: string | null;
  awsSecretAccessKey: string | null;
  awsRegion: string;
  localVoiceProviderUrl: string;
  localVoiceProviderToken: string | null;
  /** Local SenseVoice-Small daemon (deploy/space-local-voice-transcribe.service), reached only by the API's bridge. */
  localSenseVoiceUrl: string;
  vercelVoiceKeyFile: string | null;
  vercelVoiceApiKey: string | null;
  vercelVoiceBaseUrl: string;
  liveModelPolicy: LiveModelPolicy;
  liveJevAccelerationEnabled: boolean;
  spaceMemoryIndexPath: string;
  spaceMemoryMonthlyPath: string;
  spaceMemoryLockPath: string;
  codexGoalsDbPath: string;
  browserEvidenceEnabled: boolean;
  browserEvidenceChromePath: string;
  browserEvidenceArtifactRoot: string;
  browserEvidenceTargetOrigin: string;
  /** Where a CLI container reaches this API (SPACE_CLI_API_BASE_URL, public compose: http://spaceapp-core:4911); null: the local one. */
  cliApiBaseUrl: string | null;
  /** Nous Pro phase 2b: the SpaceApp relay for phones behind NAT (SPACE_MOBILE_RELAY_URL, wss) and the push service that wakes them (SPACE_MOBILE_PUSH_URL, https); null: off. */
  mobileRelayUrl: string | null;
  mobilePushUrl: string | null;
  /** The store-review demo instance's "Try the demo" (SPACE_MOBILE_DEMO=1): only on a public install, so stable and dev never run it. */
  mobileDemo: boolean;
  browserEvidenceTimeoutMs: number;
  appDiagnosticsRoot: string;
  maintenanceAutopilotStateFile: string;
  /** Auto (session-level balancing) panes and exhausted CLI accounts; beside the maintenance state by default. */
  cliAccountBalancerStateFile: string;
  browserSessionsEnabled: boolean;
  browserSessionsChromePath: string;
  browserSessionsXvfbPath: string;
  browserSessionsXvfbEnabled: boolean;
  /** SpaceApp Native: a headed Chrome opens a window on the user's own display (no Xvfb) and uses the real GPU. */
  browserSessionsDesktopWindow: boolean;
  browserSessionsProfileRoot: string;
  jobApplyRoot: string;
  browserSessionsDefaultUrl: string;
  browserSessionsTokenTtlMs: number;
  browserStreamHostWatchMs: number;
  browserSessionsAudioEnabled: boolean;
  browserSessionsPulseServer: string;
  browserSessionsPulseSink: string;
  browserSessionsYouTubeAdBlockEnabled: boolean;
  browserToolBridgeEnabled: boolean;
  /** Space Dots Stage 3 native tool gateway; SPACE_DOT_TOOL_GATEWAY=disabled is the kill switch. */
  dotToolGatewayEnabled: boolean;
  /** Root of every Dot's private workspace (Stage 4). */
  dotWorkspaceRoot: string;
  browserHostTransport: "in-process" | "unix";
  browserHostSocketPath: string;
  swarmExecutionEnabled: boolean;
  internalApiToken: string | null;
  /** Signs the agents' bridge, Agent Files and control tokens; falls back to the internal token until it is set. */
  agentTokenSecret?: string | null;
  /** Space Gateway's admin credential; falls back to the internal token until both sides set it. */
  gatewayAdminToken?: string | null;
  apiRateLimitMax: number;
  telegramSecretRoot: string;
  streamingSecretRoot: string;
  streamingYoutubeDailyQuotaBudget: number;
  demoProjectsEnabled: boolean;
  demoProjectsRoot: string;
  /** Default parent for named projects created from the UI. */
  projectsRoot: string;
  /** SPACE_FILES_HOST_MODE=disabled turns off file-manager Admin (host) Mode for every role. */
  filesHostModeEnabled: boolean;
  /** Live installation checkout; projects are never created inside it except under projectsRoot. */
  installRoot: string;
  demoProjectsVarRoot: string;
  demoProjectsPortStart: number;
  demoProjectsPortEnd: number;
  demoProjectsHealthTimeoutMs: number;
  demoProjectsPublicOrigin: string | null;
  agentToolsWriterCommand: string | null;
  roomPaneCommandsEnabled: boolean;
  /** Server-side Room Agent monitor of every room's panes (on unless SPACE_ROOM_AGENT_MONITOR_ENABLED=false). */
  roomAgentMonitorEnabled: boolean;
  /** The Room Agent answers its panes' prompts by itself (on unless SPACE_ROOM_AGENT_AUTOPILOT_ENABLED=false). */
  roomAgentAutopilotEnabled: boolean;
  harnessEnabled: boolean;
  harnessOrigin: string;
  /** Each VPN route's SOCKS5 proxy for browser panes, from SPACE_VPN_SOCKS_PROXIES; none by default, so a route without one fails closed. */
  vpnSocksProxies: FreelanceEgressProxies;
  /** VNC pane presets from SPACE_VNC_PRESETS (JSON array); none by default, so public installs list no operator hosts. */
  vncPresets: VncPreset[];
  trustedProxies: string[];
  optionalModules: ReadonlySet<OptionalModuleId>;
  harnessHealthTimeoutMs: number;
  harnessProxyTimeoutMs: number;
  /** Managed plan executions: native turns one stage may start before the execution fails (PLAN_STAGE_ATTEMPT_LIMIT). */
  planStageMaxAttempts: number;
}

function parseCsvList(raw: string | undefined): string[] {
  if (!raw) return [];
  return Array.from(new Set(raw.split(",").map((value) => value.trim()).filter(Boolean)));
}

/** SPACE_VPN_SOCKS_PROXIES="greece=host:port,nord=host:port": the route addresses live in the local env only (review 1.2.1). */
function parseVpnSocksProxies(raw: string | undefined): FreelanceEgressProxies {
  const proxies: FreelanceEgressProxies = {};
  for (const pair of parseCsvList(raw)) {
    const [route = "", proxy = ""] = pair.split("=").map((part) => part.trim());
    if (route === "direct" || !(FREELANCE_EGRESS_ROUTES as readonly string[]).includes(route) || !/^[\w.-]+:\d{1,5}$/.test(proxy)) {
      throw new Error(`SPACE_VPN_SOCKS_PROXIES: "${pair}" is not <vpn route>=<host>:<port>.`);
    }
    proxies[route as keyof FreelanceEgressProxies] = proxy;
  }
  return proxies;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(raw ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseVoiceTranscriptionDelay(raw: string | undefined): SpaceApiConfig["voiceTranscriptionDelay"] {
  return raw === "low" || raw === "medium" || raw === "high" || raw === "xhigh" ? raw : "minimal";
}

function parseMcpServerConfigs(raw: string | undefined): { configs: McpServerConfig[]; error: string | null } {
  if (!raw) {
    return { configs: [], error: null };
  }
  try {
    const parsed = mcpServerConfigListSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      return { configs: [], error: "SPACE_MCP_SERVERS_JSON failed schema validation; MCP discovery remains disabled." };
    }
    return { configs: parsed.data, error: null };
  } catch {
    return { configs: [], error: "SPACE_MCP_SERVERS_JSON is not valid JSON; MCP discovery remains disabled." };
  }
}

function parseVoiceTranscriptionModel(raw: string | undefined): VoiceTranscriptionModel {
  const parsed = voiceTranscriptionModelSchema.safeParse(raw);
  return parsed.success ? parsed.data : "gpt-live-1";
}

function parseVoiceTranscriptionVoice(raw: string | undefined): VoiceModelVoice {
  const parsed = voiceModelVoiceSchema.safeParse(raw);
  return parsed.success ? parsed.data : "alloy";
}

/** Space Gateway listens on loopback by default; an override must be a plain http(s) origin. */
function parseGatewayUrl(raw: string | undefined): string {
  const value = raw?.trim() || "http://127.0.0.1:4920";
  const url = new URL(value);
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password || url.search || url.hash) {
    throw new Error("SPACE_GATEWAY_URL must be an http(s) origin.");
  }
  return url.origin;
}

/** A public install's CLI container is another host on the compose network: Nous's MCP server is reached at this origin. */
function parseCliApiBaseUrl(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  const url = new URL(value);
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("SPACE_CLI_API_BASE_URL must be an http(s) origin.");
  }
  return url.origin;
}

/** The relay and push services: a secure origin; the plain scheme only on loopback (a local test service). */
function parseMobileServiceUrl(raw: string | undefined, name: string, secure: string, plain: string): string | null {
  const value = raw?.trim();
  if (!value) return null;
  const url = URL.canParse(value) ? new URL(value) : null;
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url?.hostname ?? "");
  if (!url || (url.protocol !== secure && !(url.protocol === plain && loopback)) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error(`${name} must be a ${secure}// origin.`);
  }
  return url.origin;
}

/**
 * SPACE_LOAD_HOST_SELECTOR: the physical host in the collector as label=value pairs (stable, deploy/space-api.service:
 * job=proxmox_host,instance=192.0.2.1:9100), returned as PromQL matchers; unset: the install has no hypervisor and reads its own swap
 * (server-load.ts). scripts/space-load-gate.mjs parses it the same way (space-load-gate-thresholds.test.ts).
 */
export function parseLoadHostSelector(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  const pairs = value.split(",").map((pair) => /^([A-Za-z_][A-Za-z0-9_]{0,63})=([A-Za-z0-9_.:-]{1,128})$/.exec(pair.trim()));
  if (pairs.some((match) => !match || match[1] === "__name__")) throw new Error("SPACE_LOAD_HOST_SELECTOR must be label=value pairs such as job=proxmox_host,instance=192.0.2.1:9100.");
  return pairs.map((match) => `${match![1]}="${match![2]}"`).join(",");
}

/** MON-001: the installation's collector, from its own configuration (stable: deploy/space-api.service), never from code. */
function parseMonitoringCollector(rawNetwork: string | undefined, rawHost: string | undefined): MonitoringCollectorConfig {
  const network = rawNetwork?.trim() || null, host = rawHost?.trim() || null;
  if (network && !parseMonitoringCollectorNetwork(network)) throw new Error("SPACE_MONITORING_COLLECTOR_NETWORK must be an IPv4 network such as 192.168.1.0/24.");
  const defaults = host ? monitoringCollectorDefaults(host) : null;
  if (defaults && !Object.values(defaults).every((url) => monitoringCollectorUrlAllowed(url, network))) {
    throw new Error("SPACE_MONITORING_COLLECTOR_HOST must be a private IPv4 address inside SPACE_MONITORING_COLLECTOR_NETWORK.");
  }
  return { network, defaults };
}

export const optionalModuleIds = [
  "games", "job-copilot", "mail-copilot", "marketing-copilot", "freelance-copilot", "design", "app-studio", "video", "security-copilot", "monitoring-copilot", "engineer-copilot", "mail-campaigns", "channels", "telegram", "waitlist", "desktop-updates", "browser"
] as const;
export type OptionalModuleId = (typeof optionalModuleIds)[number];
/** Split out of the core (SpaceApp Native Phase 6.5): always on from the environment; only the desktop owner turns one off. */
export const defaultOnModuleIds: readonly OptionalModuleId[] = ["browser"];

// Modules beyond the coding workspace. Public installs start with none of them (review F14,
// operator decision 2026-10-14); SPACE_OPTIONAL_MODULES=all, none or a comma list overrides.
export function parseOptionalModules(raw: string | undefined, publicDistribution: boolean): ReadonlySet<OptionalModuleId> {
  const value = raw?.trim().toLowerCase() || (publicDistribution ? "none" : "all");
  if (value === "all") return new Set(optionalModuleIds);
  if (value === "none") return new Set(defaultOnModuleIds);
  return new Set([...defaultOnModuleIds, ...optionalModuleIds.filter((id) => value.split(",").map((part) => part.trim()).includes(id))]);
}

// K2 design §2: SPACE_HEADLESS fixes its pairings at start; a contradicting setting refuses to start instead of being ignored.
function headlessMode(env: NodeJS.ProcessEnv, runtimeStore: string): boolean {
  if (env.SPACE_HEADLESS !== "true") return false;
  if (runtimeStore !== "postgres") throw new Error("SPACE_HEADLESS needs SPACE_RUNTIME_STORE=postgres (row-level security exists only in Postgres).");
  if (env.SPACE_PUBLIC_DISTRIBUTION === "true") throw new Error("SPACE_HEADLESS cannot run with SPACE_PUBLIC_DISTRIBUTION=true.");
  if (env.SPACE_MULTI_USER_ENABLED === "false") throw new Error("SPACE_HEADLESS needs multi-user; drop SPACE_MULTI_USER_ENABLED=false.");
  const modules = env.SPACE_OPTIONAL_MODULES?.trim().toLowerCase();
  if (modules && modules !== "none") throw new Error("SPACE_HEADLESS runs no optional modules; set SPACE_OPTIONAL_MODULES=none or leave it unset.");
  return true;
}

export function getApiConfig(env: NodeJS.ProcessEnv): SpaceApiConfig {
  // Variables in the T3 Env schema are read only from its normalized result.
  const valid = validateT3ApiEnv(env);
  const runtimeStore = valid.SPACE_RUNTIME_STORE;
  const mcpConfig = parseMcpServerConfigs(env.SPACE_MCP_SERVERS_JSON);
  const artifactRoot = env.SPACE_ARTIFACT_ROOT || `${SPACE_INSTALL_ROOT}/var/artifacts`;
  const spaceMemoryPaths = resolveCanonicalSpaceMemoryPaths(env);
  const headless = headlessMode(env, runtimeStore);
  return {
    t3CodeEnabled: valid.SPACE_T3CODE_ENABLED !== "false",
    t3CodeSocketPath: valid.SPACE_T3CODE_SOCKET,
    t3CodeProxyTimeoutMs: valid.SPACE_T3CODE_PROXY_TIMEOUT_MS,
    t3CodeHealthTimeoutMs: valid.SPACE_T3CODE_HEALTH_TIMEOUT_MS,
    instance: valid.SPACE_INSTANCE,
    instanceJobs: Object.fromEntries(instanceBackgroundJobs.map((job) => [job, instanceBackgroundJobEnabled(
      { SPACE_INSTANCE: valid.SPACE_INSTANCE, SPACE_INSTANCE_ENABLED_JOBS: env.SPACE_INSTANCE_ENABLED_JOBS,
        SPACE_INSTANCE_DISABLED_JOBS: env.SPACE_INSTANCE_DISABLED_JOBS,
        SPACE_PUBLIC_DISTRIBUTION: env.SPACE_PUBLIC_DISTRIBUTION }, job)])) as Record<InstanceBackgroundJob, boolean>,
    host: valid.SPACE_API_HOST,
    port: valid.SPACE_API_PORT,
    version: apiPackageVersion,
    runtimeStore,
    databaseUrl: valid.SPACE_DATABASE_URL ?? null,
    databasePoolIdleTimeoutMs: Math.min(valid.SPACE_DATABASE_POOL_IDLE_TIMEOUT_MS ?? 30000, 300000),
    databasePoolConnectionTimeoutMs: Math.min(valid.SPACE_DATABASE_POOL_CONNECTION_TIMEOUT_MS ?? 5000, 30000),
    enableDbSweep: valid.SPACE_ENABLE_DB_SWEEP !== "false" && valid.SPACE_ENABLE_DB_SWEEP !== "0",
    temporalAddress: valid.SPACE_TEMPORAL_ADDRESS ?? "127.0.0.1:7233",
    temporalNamespace: valid.SPACE_TEMPORAL_NAMESPACE ?? "default",
    temporalTaskQueue: valid.SPACE_TEMPORAL_TASK_QUEUE ?? "space-agent-turns",
    // Only the public small profile turns workflows off; private installations always require the worker.
    workflowsEnabled: !(env.SPACE_PUBLIC_DISTRIBUTION === "true" && env.SPACEAPP_WORKFLOWS_ENABLED === "false"),
    publicDistribution: env.SPACE_PUBLIC_DISTRIBUTION === "true",
    multiUserEnabled: headless || env.SPACE_MULTI_USER_ENABLED === "true",
    headless,
    signupTermsVersion: headless ? env.SPACE_SIGNUP_TERMS_VERSION?.trim() || undefined : undefined,
    enableDummyTurns: valid.SPACE_ENABLE_DUMMY_TURNS === "true",
    enableCodexTurns: valid.SPACE_ENABLE_CODEX_TURNS === "true",
    agentPaneEnabled: valid.SPACE_AGENT_PANE_ENABLED === "true",
    // Space Gateway's OpenAI-compatible endpoint and Space's key for it; SPACE_CODEX_LB_* are the names from
    // before codex-lb was retired and still work.
    codexLbConfigured: Boolean((env.SPACE_GATEWAY_BASE_URL || env.SPACE_CODEX_LB_BASE_URL) && (env.SPACE_GATEWAY_KEY_FILE || env.SPACE_CODEX_LB_KEY_FILE)),
    codexLbBaseUrl: env.SPACE_GATEWAY_BASE_URL || env.SPACE_CODEX_LB_BASE_URL || null,
    codexLbKeyFile: env.SPACE_GATEWAY_KEY_FILE || env.SPACE_CODEX_LB_KEY_FILE || null,
    codexLbKeyName: env.SPACE_GATEWAY_KEY_NAME || env.SPACE_CODEX_LB_KEY_NAME || null,
    localModelUrl: env.SPACE_LOCAL_MODEL_URL || null,
    localModel: env.SPACE_LOCAL_MODEL || "spaceapp-2b",
    gatewayUrl: parseGatewayUrl(env.SPACE_GATEWAY_URL),
    nousCloudGatewayUrl: env.SPACE_NOUS_CLOUD_GATEWAY_URL || null,
    nousCloudGatewayKeyFile: env.SPACE_NOUS_CLOUD_GATEWAY_KEY_FILE || null,
    nousCloudClaudeMax: env.SPACE_NOUS_CLOUD_CLAUDE_MAX !== "false",
    codexAppServerEnabled: env.SPACE_CODEX_APP_SERVER_ENABLED === "true",
    codexAppServerCommand: env.SPACE_CODEX_APP_SERVER_COMMAND || `${SPACE_INSTALL_ROOT}/bin/codex-vscode-parity`,
    codexAppServerTransport: env.SPACE_CODEX_APP_SERVER_TRANSPORT || "stdio",
    codexAppServerSocketPath: env.SPACE_CODEX_APP_SERVER_SOCKET || null,
    codexAppServerWebsocketUrl: env.SPACE_CODEX_APP_SERVER_WEBSOCKET_URL || null,
    codexAppServerSchemaDir: env.SPACE_CODEX_APP_SERVER_SCHEMA_DIR || null,
    codexAppServerHome: env.SPACE_CODEX_APP_SERVER_HOME || `${SPACE_AGENT_HOME}/.codex`,
    modelPriceCatalogPath: env.SPACE_MODEL_PRICE_CATALOG || null,
    codexAppServerKeyFile: env.SPACE_CODEX_APP_SERVER_KEY_FILE || null,
    codexAppServerKeyEnv: env.SPACE_CODEX_APP_SERVER_KEY_ENV || "OPENAI_API_KEY",
    codexAppServerAllowStdioSpawn: env.SPACE_CODEX_APP_SERVER_ALLOW_STDIO_SPAWN === "true",
    codexAppServerAllowTurnExecution: env.SPACE_CODEX_APP_SERVER_ALLOW_TURN_EXECUTION === "true",
    codexAppServerAllowTurnSmoke: env.SPACE_CODEX_APP_SERVER_ALLOW_TURN_SMOKE === "true",
    cliEnabled: valid.SPACE_CLI_ENABLED === "true",
    cliCommandPath: valid.SPACE_CLI_COMMAND_PATH ?? null,
    cliWorkspaceRoot: valid.SPACE_CLI_WORKSPACE_ROOT ?? join(artifactRoot, "cli-workspaces"),
    cliTokenTtlMs: Math.min(valid.SPACE_CLI_TOKEN_TTL_MS ?? 60000, 5 * 60 * 1000),
    cliHostSocketPath: valid.SPACE_CLI_HOST_SOCKET ?? defaultPaneHostSocket("codex"),
    cliMaxRunningSessions: valid.SPACE_CLI_MAX_RUNNING_SESSIONS ?? null,
    cliRootEnabled: valid.SPACE_CLI_ROOT_ENABLED === "true",
    cliAdminHostSocketPath: valid.SPACE_CLI_ADMIN_HOST_SOCKET ?? defaultPaneHostSocket("admin"),
    cliHostSocketsFile: env.SPACE_CLI_HOST_SOCKETS_FILE || null,
    cliCodexDefaultModel: env.SPACE_CLI_CODEX_DEFAULT_MODEL || null,
    cliCodexDefaultReasoningEffort: env.SPACE_CLI_CODEX_DEFAULT_REASONING_EFFORT || null,
    cliRuntimeCommands: configuredCliRuntimeCommands(env),
    cliVpnEnabled: valid.SPACE_CLI_VPN_ENABLED === "true",
    cliVpnLauncherPath: env.SPACE_CLI_VPN_LAUNCHER || `${SPACE_INSTALL_ROOT}/bin/space-cli-vpn-launcher`,
    cliCredentialSmoke: configuredCliCredentialSmoke(env),
    cliLoginBootstrap: configuredCliLoginBootstrap(env),
    cliMaintenanceRepairEnabled: valid.SPACE_CLI_MAINTENANCE_REPAIR_ENABLED === "true",
    cliKimiLoginBootstrapEnabled: env.SPACE_CLI_KIMI_LOGIN_BOOTSTRAP === "true",
    cliGrokLoginBootstrapEnabled: env.SPACE_CLI_GROK_LOGIN_BOOTSTRAP === "true",
    cliClaudeLoginBootstrapEnabled: env.SPACE_CLI_CLAUDE_LOGIN_BOOTSTRAP === "true",
    cliChatTurnsEnabled: env.SPACE_ENABLE_CLI_CHAT_TURNS === "true",
    cliChatTurnRuntimeIds: parseCsvList(
      env.SPACE_CLI_CHAT_TURN_RUNTIME_IDS ?? cliChatTurnDefaultRuntimeIds.join(",")
    ),
    mcpServerConfigs: mcpConfig.configs,
    mcpConfigError: mcpConfig.error,
    mcpDiscoverySmokeEnabled: env.SPACE_MCP_DISCOVERY_SMOKE_ENABLED === "true",
    mcpToolExecutionEnabled: env.SPACE_MCP_TOOL_EXECUTION_ENABLED === "true",
    mcpToolBridgeEnabled: env.SPACE_MCP_TOOL_BRIDGE_ENABLED === "true",
    mcpAllowlistedSchemaHashes: parseCsvList(env.SPACE_MCP_ALLOWLISTED_SCHEMA_HASHES),
    mcpToolExecutionTimeoutMs: Number.parseInt(env.SPACE_MCP_TOOL_EXECUTION_TIMEOUT_MS ?? "10000", 10),
    memoryEmbeddingSmokeEnabled: env.SPACE_MEMORY_EMBEDDING_SMOKE_ENABLED === "true",
    memoryEmbeddingProvider: env.SPACE_MEMORY_EMBEDDING_PROVIDER || null,
    // Space Gateway's default is the local bge-m3 (on this server's CPU: no key, nothing leaves it; plan clipboard:o7SATwaOHqca).
    // .env.example's text-embedding-3-small reads as that default there, so the switch needs no .env edit; other models override.
    // shortcut: text-embedding-3-small through Space Gateway cannot be picked in .env any more; add an explicit override if wanted.
    memoryEmbeddingModel: env.SPACE_MEMORY_EMBEDDING_PROVIDER === "codex-lb" && [undefined, "", "text-embedding-3-small"].includes(env.SPACE_MEMORY_EMBEDDING_MODEL)
      ? "bge-m3" : env.SPACE_MEMORY_EMBEDDING_MODEL || null,
    memoryEmbeddingDimensions: Math.min(parsePositiveInt(env.SPACE_MEMORY_EMBEDDING_DIMENSIONS, 1536), 4096),
    memoryEmbeddingBaseUrl: env.SPACE_MEMORY_EMBEDDING_BASE_URL || "https://api.openai.com/v1",
    memoryEmbeddingKeyFile: env.SPACE_MEMORY_EMBEDDING_KEY_FILE || null,
    designGatewayKeyFile: env.SPACE_DESIGN_GATEWAY_KEY_FILE || `${SPACE_INSTALL_ROOT}/secrets/space-design.key`,
    // Beside Space's own Gateway key: dev reads stable's (its install root has no secrets of its own).
    nousLiveGatewayKeyFile: env.SPACE_NOUS_LIVE_GATEWAY_KEY_FILE || join(dirname(env.SPACE_GATEWAY_KEY_FILE || env.SPACE_CODEX_LB_KEY_FILE || `${SPACE_INSTALL_ROOT}/secrets/x`), "space-nous-live.key"),
    metricsTokenFile: env.SPACE_METRICS_TOKEN_FILE || `${SPACE_INSTALL_ROOT}/secrets/space-metrics.token`,
    // Operator 13/12: the key the Mail Campaigns health job reads public-host with (its authorized_keys line forces deploy/vm_lab_f/space-mail-signals.sh).
    mailSignalsKeyFile: env.SPACE_MAIL_SIGNALS_KEY_FILE || `${SPACE_INSTALL_ROOT}/secrets/vm_lab_f-mail-signals`,
    monitoringCollector: parseMonitoringCollector(env.SPACE_MONITORING_COLLECTOR_NETWORK, env.SPACE_MONITORING_COLLECTOR_HOST),
    loadHostSelector: parseLoadHostSelector(env.SPACE_LOAD_HOST_SELECTOR),
    // Next to the artifact root (stable <install root>/var/video, dev <install root>-dev/var/video): the dev API may write only under its own var.
    videoWorkRoot: env.SPACE_VIDEO_WORK_ROOT || join(dirname(artifactRoot), "video"),
    videoToolsDir: env.SPACE_VIDEO_TOOLS_DIR || `${SPACE_INSTALL_ROOT}/var/models/video`,
    videoSourceMaxBytes: Number.parseInt(env.SPACE_VIDEO_SOURCE_MAX_BYTES || "", 10) || 480 * 1024 * 1024,
    // Dev never reads stable's key: it has its own under its var directory. A public install keeps it on its spaceapp-data volume.
    connectorKeyFile: env.SPACE_CONNECTOR_KEY_FILE || (env.SPACE_INSTANCE === "dev" ? `${SPACE_INSTALL_ROOT}-dev/var/connector/space-connector.key`
      : env.SPACE_PUBLIC_DISTRIBUTION === "true" ? "/var/lib/spaceapp/connector/space-connector.key" : `${SPACE_INSTALL_ROOT}/secrets/space-connector.key`),
    memoryEmbeddingKeyName: env.SPACE_MEMORY_EMBEDDING_KEY_NAME || null,
    memoryEmbeddingTimeoutMs: Math.min(parsePositiveInt(env.SPACE_MEMORY_EMBEDDING_TIMEOUT_MS, 10000), 30000),
    // Memory browsing is core, not an optional module: a public install has it on unless SPACE_MEMORY_GRAPH_ENABLED=false (plan RSGA3 step 5).
    memoryGraphEnabled: env.SPACE_MEMORY_GRAPH_ENABLED === "true" ||
      (env.SPACE_PUBLIC_DISTRIBUTION === "true" && env.SPACE_MEMORY_GRAPH_ENABLED !== "false"),
    memoryMaintenanceEnabled: env.SPACE_MEMORY_MAINTENANCE_ENABLED === "true",
    memoryMutationsEnabled: env.SPACE_MEMORY_MUTATIONS_ENABLED === "true",
    memoryGraphRoot: env.SPACE_MEMORY_GRAPH_ROOT ||
      (env.SPACE_PUBLIC_DISTRIBUTION === "true" ? "/var/lib/spaceapp/memory-graph" : `${SPACE_INSTALL_ROOT}/var/memory-graph`),
    voiceTranscriptionEnabled: env.SPACE_VOICE_TRANSCRIPTION_ENABLED === "true",
    voiceTranscriptionBaseUrl: env.SPACE_VOICE_TRANSCRIPTION_BASE_URL || "https://api.openai.com/v1",
    voiceTranscriptionKeyFile: env.SPACE_VOICE_TRANSCRIPTION_KEY_FILE || null,
    voiceTranscriptionModel: parseVoiceTranscriptionModel(env.SPACE_VOICE_TRANSCRIPTION_MODEL),
    voiceTranscriptionVoice: parseVoiceTranscriptionVoice(env.SPACE_VOICE_NAME),
    voiceTranscriptionDelay: parseVoiceTranscriptionDelay(env.SPACE_VOICE_TRANSCRIPTION_DELAY),
    voiceTranscriptionTimeoutMs: Math.min(parsePositiveInt(env.SPACE_VOICE_TRANSCRIPTION_TIMEOUT_MS, 15000), 60000),
    voiceTranscriptionMaxDurationMs: Math.min(parsePositiveInt(env.SPACE_VOICE_TRANSCRIPTION_MAX_DURATION_MS, 60000), 5 * 60 * 1000),
    googleVoiceKeyFile: env.SPACE_GOOGLE_VOICE_KEY_FILE || env.SPACE_GEMINI_VOICE_KEY_FILE || null,
    fcmServiceAccountFile: env.SPACE_FCM_SERVICE_ACCOUNT_FILE || null,
    playIntegrityServiceAccountFile: env.SPACE_PLAY_INTEGRITY_SERVICE_ACCOUNT_FILE || null,
    googleVoiceApiKey: env.GEMINI_API_KEY || env.GOOGLE_API_KEY || null,
    googleVoiceBaseUrl: env.SPACE_GOOGLE_VOICE_BASE_URL || "https://generativelanguage.googleapis.com",
    awsVoiceKeyFile: env.SPACE_AWS_VOICE_KEY_FILE || null,
    awsAccessKeyId: env.AWS_ACCESS_KEY_ID || null,
    awsSecretAccessKey: env.AWS_SECRET_ACCESS_KEY || null,
    awsRegion: env.AWS_REGION || env.AWS_DEFAULT_REGION || "us-east-1",
    localVoiceProviderUrl: env.SPACE_LOCAL_VOICE_PROVIDER_URL || "http://127.0.0.1:8765", // a LAN provider is set in the local env only
    localVoiceProviderToken: env.SPACE_LOCAL_VOICE_PROVIDER_TOKEN || null,
    localSenseVoiceUrl: env.SPACE_LOCAL_SENSEVOICE_URL || "ws://127.0.0.1:54330",
    vercelVoiceKeyFile: env.SPACE_VERCEL_VOICE_KEY_FILE || env.SPACE_VERCEL_AI_GATEWAY_KEY_FILE || null,
    vercelVoiceApiKey: env.AI_GATEWAY_API_KEY || env.VERCEL_AI_GATEWAY_API_KEY || null,
    vercelVoiceBaseUrl: env.SPACE_VERCEL_VOICE_BASE_URL || "https://ai-gateway.vercel.sh",
    liveModelPolicy: parseLiveModelPolicy(env.SPACE_LIVE_MODEL_POLICY_JSON, env.SPACE_LIVE_DAILY_BUDGET_USD, env.SPACE_LIVE_COST_MODE),
    liveJevAccelerationEnabled: env.SPACE_LIVE_JEV_ACCELERATION_ENABLED === "true",
    spaceMemoryIndexPath: spaceMemoryPaths.indexPath,
    spaceMemoryMonthlyPath: spaceMemoryPaths.monthlyPath,
    spaceMemoryLockPath: spaceMemoryPaths.lockPath,
    codexGoalsDbPath: env.SPACE_CODEX_GOALS_DB_PATH || `${SPACE_AGENT_HOME}/.codex/goals_1.sqlite`,
    browserEvidenceEnabled: env.SPACE_BROWSER_EVIDENCE_ENABLED !== "false",
    browserEvidenceChromePath: env.SPACE_BROWSER_CHROME_PATH || "/usr/bin/google-chrome",
    browserEvidenceArtifactRoot: artifactRoot,
    browserEvidenceTargetOrigin: env.SPACE_BROWSER_EVIDENCE_TARGET_ORIGIN || "http://127.0.0.1:4911",
    cliApiBaseUrl: parseCliApiBaseUrl(env.SPACE_CLI_API_BASE_URL),
    mobileRelayUrl: parseMobileServiceUrl(env.SPACE_MOBILE_RELAY_URL, "SPACE_MOBILE_RELAY_URL", "wss:", "ws:"),
    mobilePushUrl: parseMobileServiceUrl(env.SPACE_MOBILE_PUSH_URL, "SPACE_MOBILE_PUSH_URL", "https:", "http:"),
    mobileDemo: env.SPACE_MOBILE_DEMO === "1" && env.SPACE_PUBLIC_DISTRIBUTION === "true",
    browserEvidenceTimeoutMs: Number.parseInt(env.SPACE_BROWSER_EVIDENCE_TIMEOUT_MS ?? "20000", 10),
    appDiagnosticsRoot: env.SPACE_APP_DIAGNOSTICS_ROOT || `${SPACE_INSTALL_ROOT}/var/app-diagnostics`,
    maintenanceAutopilotStateFile: env.SPACE_MAINTENANCE_AUTOPILOT_STATE_FILE || `${SPACE_INSTALL_ROOT}/var/maintenance-autopilot/state.json`,
    cliAccountBalancerStateFile: env.SPACE_CLI_ACCOUNT_BALANCER_STATE_FILE
      || join(dirname(dirname(env.SPACE_MAINTENANCE_AUTOPILOT_STATE_FILE || `${SPACE_INSTALL_ROOT}/var/maintenance-autopilot/state.json`)), "cli-account-balancer", "state.json"),
    browserSessionsEnabled: env.SPACE_BROWSER_SESSIONS_ENABLED === "true",
    browserSessionsChromePath: env.SPACE_BROWSER_SESSIONS_CHROME_PATH || env.SPACE_BROWSER_CHROME_PATH || "/usr/bin/google-chrome",
    browserSessionsXvfbPath: env.SPACE_BROWSER_SESSIONS_XVFB_PATH || "/usr/bin/Xvfb",
    browserSessionsXvfbEnabled: env.SPACE_BROWSER_SESSIONS_XVFB_ENABLED !== "false",
    browserSessionsDesktopWindow: env.SPACE_BROWSER_SESSIONS_DESKTOP_WINDOW === "true",
    browserSessionsProfileRoot: env.SPACE_BROWSER_SESSIONS_PROFILE_ROOT || join(artifactRoot, "browser-profiles"),
    jobApplyRoot: env.SPACE_JOB_APPLY_ROOT || join(artifactRoot, "job-apply"),
    browserSessionsDefaultUrl: env.SPACE_BROWSER_SESSIONS_DEFAULT_URL || "https://www.google.com/",
    browserSessionsTokenTtlMs: Math.min(parsePositiveInt(env.SPACE_BROWSER_SESSIONS_TOKEN_TTL_MS, 60000), 5 * 60 * 1000),
    browserStreamHostWatchMs: Math.min(Math.max(parsePositiveInt(env.SPACE_BROWSER_STREAM_HOST_WATCH_MS, 5000), 50), 60_000),
    browserSessionsAudioEnabled: env.SPACE_BROWSER_SESSIONS_AUDIO_ENABLED !== "false",
    browserSessionsPulseServer: env.SPACE_BROWSER_SESSIONS_PULSE_SERVER || "unix:/run/pulse/native",
    browserSessionsPulseSink: env.SPACE_BROWSER_SESSIONS_PULSE_SINK || "space_audio",
    browserSessionsYouTubeAdBlockEnabled: env.SPACE_BROWSER_SESSIONS_YOUTUBE_AD_BLOCK_ENABLED !== "false",
    browserToolBridgeEnabled: env.SPACE_BROWSER_TOOL_BRIDGE_ENABLED === "true",
    dotToolGatewayEnabled: env.SPACE_DOT_TOOL_GATEWAY !== "disabled",
    dotWorkspaceRoot: env.SPACE_DOT_WORKSPACE_ROOT && isAbsolute(env.SPACE_DOT_WORKSPACE_ROOT) ? env.SPACE_DOT_WORKSPACE_ROOT : DOT_WORKSPACE_ROOT,
    browserHostTransport: env.SPACE_BROWSER_HOST_TRANSPORT === "unix" ? "unix" : "in-process",
    browserHostSocketPath: env.SPACE_BROWSER_HOST_SOCKET || "/run/space-browser-host/browser-host.sock",
    swarmExecutionEnabled: env.SPACE_SWARM_EXECUTION_ENABLED === "true",
    internalApiToken: env.SPACE_INTERNAL_API_TOKEN || null,
    // One secret per purpose (security addendum step 9); unset, each falls back to the internal token, so nothing changes.
    agentTokenSecret: env.SPACE_AGENT_TOKEN_SECRET || null,
    gatewayAdminToken: env.SPACE_GATEWAY_ADMIN_TOKEN || null,
    apiRateLimitMax: Math.min(parsePositiveInt(env.SPACE_API_RATE_LIMIT_MAX, 3000), 20000),
    telegramSecretRoot: env.SPACE_TELEGRAM_SECRET_ROOT || `${SPACE_INSTALL_ROOT}/secrets/telegram`,
    streamingSecretRoot: env.SPACE_STREAMING_SECRET_ROOT || `${SPACE_INSTALL_ROOT}/var/streaming-secrets`,
    streamingYoutubeDailyQuotaBudget: Math.min(parsePositiveInt(env.SPACE_STREAMING_YOUTUBE_DAILY_QUOTA_BUDGET, 8000), 10000),
    demoProjectsEnabled: valid.SPACE_DEMO_PROJECTS_ENABLED !== "false",
    demoProjectsRoot: valid.SPACE_DEMO_PROJECTS_ROOT ?? `${SPACE_INSTALL_ROOT}/demos`,
    projectsRoot: valid.SPACE_PROJECTS_ROOT ?? `${SPACE_INSTALL_ROOT}/projects`,
    filesHostModeEnabled: valid.SPACE_FILES_HOST_MODE !== "disabled",
    installRoot: valid.SPACE_INSTALL_ROOT ?? SPACE_INSTALL_ROOT,
    demoProjectsVarRoot: valid.SPACE_DEMO_PROJECTS_VAR_ROOT ?? `${SPACE_INSTALL_ROOT}/var/demo-projects`,
    demoProjectsPortStart: Math.min(valid.SPACE_DEMO_PROJECTS_PORT_START ?? 4930, 65000),
    demoProjectsPortEnd: Math.min(valid.SPACE_DEMO_PROJECTS_PORT_END ?? 4999, 65500),
    demoProjectsHealthTimeoutMs: Math.min(valid.SPACE_DEMO_PROJECTS_HEALTH_TIMEOUT_MS ?? 15000, 60000),
    demoProjectsPublicOrigin: valid.SPACE_DEMO_PROJECTS_PUBLIC_ORIGIN ?? null,
    agentToolsWriterCommand:
      env.SPACE_PUBLIC_DISTRIBUTION === "true" ||
      env.SPACE_AGENT_TOOLS_WRITER === "disabled" ||
      env.SPACE_AGENT_TOOLS_WRITER === "none"
        ? null
        : (env.SPACE_AGENT_TOOLS_WRITER || (existsSync(`${SPACE_INSTALL_ROOT}/bin/space-agent-tools-writer`) ? `${SPACE_INSTALL_ROOT}/bin/space-agent-tools-writer` : null)),
    roomAgentMonitorEnabled: env.SPACE_ROOM_AGENT_MONITOR_ENABLED !== "false",
    roomAgentAutopilotEnabled: env.SPACE_ROOM_AGENT_AUTOPILOT_ENABLED !== "false",
    roomPaneCommandsEnabled: env.SPACE_ROOM_PANE_COMMANDS_ENABLED === "true",
    // No default upstream address (review F11): without SPACE_HARNESS_ORIGIN the harness stays off.
    harnessEnabled: env.SPACE_HARNESS_ENABLED === "true" && Boolean(env.SPACE_HARNESS_ORIGIN),
    harnessOrigin: env.SPACE_HARNESS_ORIGIN || "",
    vpnSocksProxies: parseVpnSocksProxies(env.SPACE_VPN_SOCKS_PROXIES),
    vncPresets: env.SPACE_VNC_PRESETS?.trim() ? vncPresetSchema.array().max(32).parse(JSON.parse(env.SPACE_VNC_PRESETS)) : [],
    trustedProxies: (env.SPACE_TRUSTED_PROXIES ?? "").split(",").map((address) => address.trim()).filter(Boolean),
    optionalModules: headless ? new Set(defaultOnModuleIds) : parseOptionalModules(env.SPACE_OPTIONAL_MODULES, env.SPACE_PUBLIC_DISTRIBUTION === "true"),
    harnessHealthTimeoutMs: Math.min(parsePositiveInt(env.SPACE_HARNESS_HEALTH_TIMEOUT_MS, 3000), 15000),
    harnessProxyTimeoutMs: Math.min(parsePositiveInt(env.SPACE_HARNESS_PROXY_TIMEOUT_MS, 30000), 120000),
    planStageMaxAttempts: valid.SPACE_PLAN_STAGE_MAX_ATTEMPTS ?? 20
  };
}
