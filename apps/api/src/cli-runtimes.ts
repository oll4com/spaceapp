import { publicImageMissingReason } from "./cli-public-image.js";
import { execFile } from "./safe-child-process.js";
import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { basename, resolve, sep } from "node:path";
import { promisify } from "node:util";
import type { FastifyInstance } from "fastify";
import {
  agentRuntimeRegistrySchema,
  agentRuntimeSchema,
  isAgentRuntimeReady,
  type AgentRuntime,
  type AgentRuntimeRegistry
} from "@space/contracts";
import { nowIso } from "@space/runtime";
import type { SpaceApiConfig } from "./config.js";
import { cliRuntimeDescriptors, findCliRuntimeDescriptor, type CliRuntimeDescriptor } from "./cli-runtime-descriptors.js";
import { launcherHasCli } from "./desktop-cli-adapter.js";
import { describeCliAdapter } from "./cli-run-lifecycle-adapters.js";
import { createStaleWhileRevalidateCache } from "./stale-while-revalidate.js";
import { readVerifiedFreeModel } from "./verified-free-model.js";
import { SPACE_AGENT_HOME } from "@space/contracts";

const execFileAsync = promisify(execFile);
const credentialStatusTimeoutMs = 5_000;
const credentialObservationTimeoutMs = 5_000;
const longCredentialSmokeRuntimeIds = new Set([
  "cli:codex",
  "cli:kimi",
  "cli:grok",
  "cli:cursor",
  "cli:copilot"
]);

export type CliCredentialCheckOutcome =
  | "VERIFIED"
  | "QUOTA_LIMITED"
  | "PROVIDER_FAILED"
  | "TIMED_OUT";

export interface CliCredentialCheckResult {
  outcome: CliCredentialCheckOutcome;
}

export type CliCredentialCommandExecutor = (
  commandPath: string,
  args: readonly string[],
  options: {
    encoding: "utf8";
    env: NodeJS.ProcessEnv;
    timeout: number;
    maxBuffer: number;
  }
) => Promise<{ stdout: string }>;

export function credentialSmokeTimeoutForRuntime(runtimeId: string): number {
  return longCredentialSmokeRuntimeIds.has(runtimeId) ? 190_000 : 130_000;
}

function controlledCredentialEnvironment(
  environment: Readonly<Record<string, string>> = {}
): NodeJS.ProcessEnv {
  return {
    HOME: process.env.HOME ?? SPACE_AGENT_HOME,
    LANG: "C.UTF-8",
    LC_ALL: "C.UTF-8",
    PATH: process.env.PATH ?? "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
    TERM: "xterm-256color",
    ...environment
  };
}

export function isCliRuntimeTerminalLaunchable(
  runtime: Pick<AgentRuntime, "adapterStatus" | "authState" | "status">
): boolean {
  return isAgentRuntimeReady(runtime);
}

export function isCliRuntimeLoginLaunchable(
  runtime: Pick<AgentRuntime, "id" | "adapterStatus" | "detectedCommandPath">
): boolean {
  return runtime.adapterStatus === "ENABLED" && Boolean(runtime.detectedCommandPath) &&
    findCliRuntimeDescriptor(runtime.id)?.loginAction === "login";
}

function webChatRuntime(config: SpaceApiConfig, checkedAt: string): AgentRuntime {
  const enabled = config.agentPaneEnabled && config.enableCodexTurns && config.codexAppServerEnabled;
  return agentRuntimeSchema.parse({
    id: "web:codex-app-server",
    providerId: "codex",
    providerName: "Codex",
    agentId: "codex-app-server",
    agentName: "Codex Web Chat",
    displayName: "Codex Web Chat",
    capabilities: ["WEB_CHAT"],
    adapterStatus: enabled ? "ENABLED" : "DISABLED",
    authMode: "NONE",
    authState: enabled ? "READY" : "UNAVAILABLE",
    authReason: enabled
      ? "Codex App Server is configured for Space-native web chat."
      : "SPACE_AGENT_PANE_ENABLED=true, SPACE_ENABLE_CODEX_TURNS=true, and SPACE_CODEX_APP_SERVER_ENABLED=true are required.",
    canStartLogin: false,
    status: enabled ? "ENABLED" : "DISABLED",
    statusReason: enabled
      ? "Codex App Server is configured for Space-native web chat."
      : "SPACE_AGENT_PANE_ENABLED=true, SPACE_ENABLE_CODEX_TURNS=true, and SPACE_CODEX_APP_SERVER_ENABLED=true are required.",
    commandName: null,
    detectedCommandPath: null,
    defaultModelId: "codex-app-server-default",
    supportedReasoningEfforts: ["minimal", "low", "medium", "high", "xhigh"],
    checkedAt
  });
}

function rootRuntime(config: SpaceApiConfig, checkedAt: string): AgentRuntime {
  const statusReason = config.cliRootEnabled
    ? "Dedicated root shell host is enabled."
    : "SPACE_CLI_ROOT_ENABLED=true is required before root sessions can start.";
  return agentRuntimeSchema.parse({
    id: "cli:root",
    providerId: "root",
    providerName: "Root",
    agentId: "root",
    agentName: "Root Shell",
    displayName: "CLI ROOT",
    capabilities: ["CLI"],
    adapterStatus: config.cliRootEnabled ? "ENABLED" : "DISABLED",
    authMode: "NONE",
    authState: config.cliRootEnabled ? "READY" : "UNAVAILABLE",
    authReason: statusReason,
    canStartLogin: false,
    status: config.cliRootEnabled ? "ENABLED" : "DISABLED",
    statusReason,
    commandName: "/bin/bash",
    detectedCommandPath: config.cliRootEnabled ? "/bin/bash" : null,
    defaultModelId: null,
    supportedReasoningEfforts: [],
    checkedAt
  });
}

export function activeCliSessionObserverRuntime(
  config: SpaceApiConfig,
  runtimeId: string,
  checkedAt = nowIso()
): AgentRuntime | null {
  const observerReason =
    "An existing Space-managed CLI process is running; diagnostics observer metadata skips launch and credential probes.";
  if (runtimeId === "cli:root") {
    return agentRuntimeSchema.parse({
      id: "cli:root",
      providerId: "root",
      providerName: "Root",
      agentId: "root",
      agentName: "Root Shell",
      displayName: "CLI ROOT",
      capabilities: ["CLI"],
      adapterStatus: "ENABLED",
      authMode: "NONE",
      authState: "READY",
      authReason: observerReason,
      canStartLogin: false,
      status: "ENABLED",
      statusReason: observerReason,
      commandName: "/bin/bash",
      detectedCommandPath: "/bin/bash",
      defaultModelId: null,
      supportedReasoningEfforts: [],
      checkedAt
    });
  }

  const descriptor = cliRuntimeDescriptors.find((candidate) => candidate.id === runtimeId);
  if (!descriptor) return null;
  return agentRuntimeSchema.parse({
    id: descriptor.id,
    cliAdapter: describeCliAdapter(descriptor.id),
    providerId: descriptor.providerId,
    providerName: descriptor.providerName,
    agentId: descriptor.key,
    agentName: descriptor.agentName,
    displayName: descriptor.agentName,
    capabilities: ["CLI"],
    adapterStatus: "ENABLED",
    authMode: descriptor.authMode,
    authState: "READY",
    authReason: observerReason,
    canStartLogin: false,
    status: "ENABLED",
    statusReason: observerReason,
    commandName: config.cliRuntimeCommands[descriptor.key],
    detectedCommandPath: null,
    defaultModelId: descriptor.defaultModelId,
    supportedReasoningEfforts: [],
    checkedAt
  });
}

function commandNameIsSafe(commandName: string): boolean {
  return commandName === basename(commandName) && !commandName.includes("..") && commandName.trim().length > 0;
}

export async function detectCommand(commandPath: string, commandName: string, platform = process.platform): Promise<string | null> {
  if (!commandNameIsSafe(commandName)) return null;
  const root = resolve(commandPath);
  const candidate = resolve(root, commandName);
  if (candidate !== root && !candidate.startsWith(`${root}${sep}`)) return null;
  try {
    // SpaceApp Native on Windows: a `.cmd` launcher, named by its extensionless forward-slash path (windows-cli.ts).
    if (platform === "win32") return await access(`${candidate}.cmd`).then(() => candidate.replaceAll("\\", "/"));
    await access(candidate, constants.X_OK);
    return candidate;
  } catch {
    return null;
  }
}

/** NO_PLAN: signed in, but the plan has no access to this CLI (ADAPTER-011). */
export type CliCredentialStatus = "READY" | "READY_QUOTA_EXHAUSTED" | "NO_PLAN";
export type CliCredentialStatusReader = (commandPath: string) => Promise<CliCredentialStatus | null>;

/**
 * Each `credential-status` probe goes through sudo and can start the provider
 * CLI itself, so verified credentials are re-probed at most every five
 * minutes (in the background, serving the last result meanwhile). Missing or
 * failed probes are retried sooner so a login made outside Space shows up
 * within ten minutes (60 s spawned ~240 sudo probes an hour for four CLIs never
 * signed in, API audit 4/11). Login completion and setup verification invalidate
 * the registry, which drops every cached status before the next discovery.
 */
export const CLI_CREDENTIAL_STATUS_FRESH_MS = 5 * 60_000;
export const CLI_CREDENTIAL_STATUS_MISSING_FRESH_MS = 10 * 60_000;
export const CLI_CREDENTIAL_STATUS_MAX_AGE_MS = 30 * 60_000;

async function readCredentialStatus(commandPath: string): Promise<CliCredentialStatus | null> {
  try {
    const { stdout } = await execFileAsync(commandPath, ["credential-status"], {
      encoding: "utf8",
      timeout: credentialStatusTimeoutMs,
      maxBuffer: 128
    });
    return parseCredentialStatus(stdout);
  } catch {
    return null;
  }
}

/**
 * authMode NONE runtimes manage no credentials, but the CLI behind the wrapper can still be missing (public-host F1: Qoder showed
 * ready and every pane went to ERROR). READY when it answers --version; null only on the wrapper's own refusal (exit 64,
 * "... is unavailable"), so a probe that cannot run (no sudo in the dev API, a timeout) leaves the runtime as before.
 */
async function readInstalledStatus(commandPath: string): Promise<CliCredentialStatus | null> {
  try {
    await execFileAsync(commandPath, ["--version"], { encoding: "utf8", timeout: credentialStatusTimeoutMs, maxBuffer: 1_024 });
    return "READY";
  } catch (error) {
    return (error as { code?: unknown }).code === 64 ? null : "READY";
  }
}

/** A wrapper's `credential-status` answer. */
export function parseCredentialStatus(stdout: string): CliCredentialStatus | null {
  if (stdout === "READY\n" || stdout === "READY\r\n") return "READY";
  if (stdout === "READY_QUOTA_EXHAUSTED\n" || stdout === "READY_QUOTA_EXHAUSTED\r\n") return "READY_QUOTA_EXHAUSTED";
  if (stdout === "NO_PLAN\n" || stdout === "NO_PLAN\r\n") return "NO_PLAN";
  return null;
}

export async function observeCliRuntimeCredential(
  runtime: AgentRuntime,
  execute: CliCredentialCommandExecutor = execFileAsync as unknown as CliCredentialCommandExecutor
): Promise<string | null> {
  const definition = cliRuntimeDescriptors.find((candidate) => candidate.id === runtime.id);
  if (!definition?.credentialObservationAction || !runtime.detectedCommandPath) return null;
  try {
    const { stdout } = await execute(
      runtime.detectedCommandPath,
      [definition.credentialObservationAction],
      {
        encoding: "utf8",
        env: controlledCredentialEnvironment(definition.environment),
        timeout: credentialObservationTimeoutMs,
        maxBuffer: 256
      }
    );
    if (stdout === "OBSERVATION:MISSING\n" || stdout === "OBSERVATION:MISSING\r\n") return null;
    return stdout.match(/^OBSERVATION:([0-9a-f]{64})\r?\n$/)?.[1] ?? null;
  } catch {
    return null;
  }
}

function credentialQuotaMarker(smokeMarker: string): string {
  return smokeMarker.endsWith("_OK")
    ? `${smokeMarker.slice(0, -3)}_QUOTA_LIMITED`
    : `${smokeMarker}_QUOTA_LIMITED`;
}

function isCredentialCheckTimeout(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { code?: unknown; killed?: unknown; signal?: unknown };
  return candidate.code === "ETIMEDOUT" ||
    (candidate.killed === true && candidate.signal === "SIGTERM");
}

export async function checkCliRuntimeCredential(
  runtime: AgentRuntime,
  execute: CliCredentialCommandExecutor = execFileAsync as unknown as CliCredentialCommandExecutor
): Promise<CliCredentialCheckResult> {
  const definition = cliRuntimeDescriptors.find((candidate) => candidate.id === runtime.id);
  if (!definition?.credentialSmokeMarker || !runtime.detectedCommandPath) {
    return { outcome: "PROVIDER_FAILED" };
  }
  try {
    const { stdout } = await execute(runtime.detectedCommandPath, ["credential-smoke"], {
      encoding: "utf8",
      env: controlledCredentialEnvironment(definition.environment),
      timeout: credentialSmokeTimeoutForRuntime(runtime.id),
      maxBuffer: 1_024
    });
    if (
      stdout === `${definition.credentialSmokeMarker}\n` ||
      stdout === `${definition.credentialSmokeMarker}\r\n`
    ) {
      return { outcome: "VERIFIED" };
    }
    const quotaMarker = credentialQuotaMarker(definition.credentialSmokeMarker);
    if (stdout === `${quotaMarker}\n` || stdout === `${quotaMarker}\r\n`) {
      return { outcome: "QUOTA_LIMITED" };
    }
    return { outcome: "PROVIDER_FAILED" };
  } catch (error) {
    return { outcome: isCredentialCheckTimeout(error) ? "TIMED_OUT" : "PROVIDER_FAILED" };
  }
}

export async function smokeCliRuntimeCredential(runtime: AgentRuntime): Promise<boolean> {
  const result = await checkCliRuntimeCredential(runtime);
  return result.outcome === "VERIFIED" || result.outcome === "QUOTA_LIMITED";
}

async function cliRuntime(
  config: SpaceApiConfig,
  definition: CliRuntimeDescriptor,
  checkedAt: string,
  readStatus: CliCredentialStatusReader,
  readInstalled: CliCredentialStatusReader
): Promise<AgentRuntime> {
  const commandName = config.cliRuntimeCommands[definition.key];
  const commandRoot = config.cliCommandPath;
  const detectedCommandPath = config.cliEnabled && commandRoot ? await detectCommand(commandRoot, commandName) : null;
  const staticallyVerified = config.cliCredentialSmoke[definition.key];
  const publicOpenCode = process.env.SPACE_PUBLIC_DISTRIBUTION === "true" && definition.key === "opencode";
  const provenFreeModel = publicOpenCode ? await readVerifiedFreeModel() : null;
  const commandIsDirectParity = commandName === definition.commandName;
  const adapterEnabled = Boolean(config.cliEnabled && commandRoot && detectedCommandPath && commandIsDirectParity);
  const adapterStatus: AgentRuntime["adapterStatus"] = adapterEnabled
    ? "ENABLED"
    : config.cliEnabled && commandRoot && commandNameIsSafe(commandName) && commandIsDirectParity && !detectedCommandPath && !config.publicDistribution
      ? "ERROR"
      : "DISABLED";
  const credentialsNotManagedBySpace = definition.authMode === "NONE";
  const observedCredentialStatus = adapterEnabled && !staticallyVerified && definition.authMode !== "MANAGED" && !credentialsNotManagedBySpace
    ? await readStatus(detectedCommandPath as string)
    : null;
  const dynamicCredentialStatus = observedCredentialStatus;
  const noPlan = dynamicCredentialStatus === "NO_PLAN";
  // The public distribution runs its CLIs in the CLI container, where the API cannot run the wrapper.
  const cliMissing = adapterEnabled && credentialsNotManagedBySpace && !staticallyVerified && !config.publicDistribution &&
    await readInstalled(detectedCommandPath as string) === null;
  // The desktop app runs the user's own CLIs: a missing one stays openable (its pane offers the install), but is not called ready.
  const desktopMissing = Boolean(process.env.SPACE_LOCAL_AUTH_SECRET) && adapterEnabled &&
    await readInstalled(detectedCommandPath as string) === null;
  const credentialVerified = (credentialsNotManagedBySpace && !cliMissing) || staticallyVerified ||
    (dynamicCredentialStatus !== null && !noPlan);
  const notInstalled = Boolean(config.cliEnabled && commandRoot && config.publicDistribution && commandIsDirectParity && commandNameIsSafe(commandName) && !detectedCommandPath);
  const adapterReason = !config.cliEnabled
    ? "SPACE_CLI_ENABLED=true is required before CLI runtimes can start."
    : !commandRoot
      ? "SPACE_CLI_COMMAND_PATH must point to the controlled executable directory for the space service user."
      : !commandNameIsSafe(commandName)
        ? "Configured command must be a command name inside SPACE_CLI_COMMAND_PATH, not a path."
        : !commandIsDirectParity
          ? `${definition.commandEnv} must be ${definition.commandName} for direct ${definition.key === "codex" ? "VS Code/Codex" : "operator"} parity.`
        : notInstalled
          ? publicImageMissingReason(definition.key, definition.agentName)
        : !detectedCommandPath
          ? `Command ${commandName} was not executable inside SPACE_CLI_COMMAND_PATH for the space service user.`
          : definition.credentialVerifiedReason;
  const authState: AgentRuntime["authState"] = adapterStatus !== "ENABLED"
    ? "UNAVAILABLE"
    : credentialVerified
      ? "READY"
      : noPlan
        ? "UNAVAILABLE"
        : definition.missingAuthState;
  const quotaExhausted = authState === "READY" && dynamicCredentialStatus === "READY_QUOTA_EXHAUSTED";
  const desktopMissingReason = desktopMissing ? `${definition.agentName} is not installed on this computer yet. Open it for the next step.` : null;
  const authReason = authState === "READY"
    ? quotaExhausted
      ? `${definition.agentName} credentials are valid, but the current billing-cycle quota is exhausted (no available tokens). The CLI remains available and usage will resume when the provider refreshes the quota.`
      : desktopMissingReason ?? definition.credentialVerifiedReason
    : adapterStatus === "ENABLED"
      ? noPlan
        ? `${definition.agentName} is signed in, but the ${definition.providerName} plan has no access to it. Upgrade the plan with the provider, then check it again in Setup; signing in again will not help.`
        : desktopMissingReason ?? definition.missingAuthReason
      : adapterReason;
  const status: AgentRuntime["status"] = adapterStatus === "ERROR"
    ? "ERROR"
    : adapterStatus !== "ENABLED"
      ? "DISABLED"
      : authState === "READY"
        ? "ENABLED"
        : "NOT_CONNECTED";

  return agentRuntimeSchema.parse({
    id: definition.id,
    cliAdapter: describeCliAdapter(definition.id),
    providerId: definition.providerId,
    providerName: definition.providerName,
    agentId: definition.key,
    agentName: definition.agentName,
    displayName: definition.agentName,
    capabilities: ["CLI"],
    adapterStatus,
    ...(notInstalled ? { notInstalled } : {}),
    ...(quotaExhausted ? { quotaExhausted } : {}),
    authMode: definition.authMode,
    authState,
    authReason,
    canStartLogin: adapterStatus === "ENABLED" &&
      (authState === "LOGIN_REQUIRED" || authState === "SETUP_REQUIRED") &&
      definition.loginAction !== null,
    status,
    statusReason: authReason,
    commandName,
    detectedCommandPath,
    // The bare Zen id, like the descriptor's own default ("big-pickle").
    defaultModelId: publicOpenCode ? provenFreeModel?.replace(/^opencode\//, "") ?? null : definition.defaultModelId,
    supportedReasoningEfforts: [],
    checkedAt
  });
}

export async function discoverAgentRuntimes(
  config: SpaceApiConfig,
  options: { readCredentialStatus?: CliCredentialStatusReader; readInstalledStatus?: CliCredentialStatusReader } = {}
): Promise<AgentRuntimeRegistry> {
  const checkedAt = nowIso();
  const readStatus = options.readCredentialStatus ?? readCredentialStatus;
  const readInstalled = options.readInstalledStatus ?? readInstalledStatus;
  const cliRuntimes = await Promise.all(cliRuntimeDescriptors.map((definition) =>
    cliRuntime(config, definition, checkedAt, readStatus, readInstalled)
  ));
  return agentRuntimeRegistrySchema.parse({
    data: [webChatRuntime(config, checkedAt), ...cliRuntimes, rootRuntime(config, checkedAt)],
    checkedAt
  });
}

export function createAgentRuntimeRegistryCache(
  discover: () => Promise<AgentRuntimeRegistry>,
  options: { ttlMs?: number; now?: () => number; onInvalidate?: () => void } = {}
): {
  read: () => Promise<AgentRuntimeRegistry>;
  readStaleWhileRefreshing: () => Promise<AgentRuntimeRegistry>;
  invalidate: () => void;
  /** Drops both caches and reads again: a pane open about to refuse a runtime that is not ready (ADAPTER-014). */
  readFresh: () => Promise<AgentRuntimeRegistry>;
} {
  const ttlMs = options.ttlMs ?? 10_000;
  const now = options.now ?? Date.now;
  if (!Number.isFinite(ttlMs) || ttlMs < 0) throw new Error("Agent runtime cache TTL must be non-negative.");
  let revision = 0;
  let cached: { registry: AgentRuntimeRegistry; expiresAtMs: number } | null = null;
  let inFlight: Promise<AgentRuntimeRegistry> | null = null;

  const read = (): Promise<AgentRuntimeRegistry> => {
    const currentTimeMs = now();
    if (cached && currentTimeMs < cached.expiresAtMs) return Promise.resolve(cached.registry);
    if (inFlight) return inFlight;
    const loadRevision = revision;
    const load = discover().then((registry) => {
      if (revision === loadRevision) cached = { registry, expiresAtMs: now() + ttlMs };
      return registry;
    }).finally(() => {
      if (inFlight === load) inFlight = null;
    });
    inFlight = load;
    return load;
  };

  const cache = {
    read,
    readStaleWhileRefreshing() {
      if (!cached) return read();
      const snapshot = cached.registry;
      if (now() >= cached.expiresAtMs) void read().catch(() => undefined);
      return Promise.resolve(snapshot);
    },
    invalidate() {
      revision += 1;
      options.onInvalidate?.();
      // Fresh catalog callers must reload, while an existing CLI attachment
      // can still use the last validated descriptors during that refresh.
      if (cached) cached.expiresAtMs = Number.NEGATIVE_INFINITY;
      inFlight = null;
    },
    readFresh() {
      cache.invalidate();
      return read();
    }
  };
  return cache;
}

export function createCliCredentialStatusCache(
  options: { probe?: CliCredentialStatusReader; now?: () => number; generation?: () => string } = {}
): { read: CliCredentialStatusReader; invalidate: () => void } {
  const probe = options.probe ?? readCredentialStatus;
  const cache = createStaleWhileRevalidateCache<CliCredentialStatus | null>({
    freshMs: (status) => (status ? CLI_CREDENTIAL_STATUS_FRESH_MS : CLI_CREDENTIAL_STATUS_MISSING_FRESH_MS),
    maxAgeMs: CLI_CREDENTIAL_STATUS_MAX_AGE_MS,
    maxEntries: 64,
    now: options.now
  });
  return {
    // A new credential agent generation (its CLI container was recreated) misses the old entries, so a key just set reads at once.
    read: (commandPath) => cache.get(`${options.generation?.() ?? ""}\0${commandPath}`, () => probe(commandPath)),
    invalidate: () => cache.invalidate()
  };
}

/** Runtime registry whose invalidation also drops cached credential probes. */
export function createCliRuntimeRegistryCache(
  config: SpaceApiConfig,
  options: { ttlMs?: number; now?: () => number; probeCredentialStatus?: CliCredentialStatusReader; credentialGeneration?: () => string } = {}
): ReturnType<typeof createAgentRuntimeRegistryCache> {
  const credentials = createCliCredentialStatusCache({ probe: options.probeCredentialStatus, now: options.now, generation: options.credentialGeneration });
  // Same re-probe policy as credentials; a CLI installed through CLI maintenance invalidates it at once.
  const installed = createCliCredentialStatusCache({ probe: readInstalledStatus, now: options.now });
  // On the desktop a pane installs the CLI itself: a file check needs no cache, so the list is right at once.
  const readInstalled: CliCredentialStatusReader = process.env.SPACE_LOCAL_AUTH_SECRET
    ? async (commandPath) => launcherHasCli(commandPath) ? "READY" : null : installed.read;
  return createAgentRuntimeRegistryCache(
    () => discoverAgentRuntimes(config, { readCredentialStatus: credentials.read, readInstalledStatus: readInstalled }),
    { ttlMs: options.ttlMs, now: options.now, onInvalidate: () => { credentials.invalidate(); installed.invalidate(); } }
  );
}

// Route patterns whose successful or failed mutations can change CLI
// credentials, installed binaries or runtime settings.
const cliRuntimeCacheInvalidatingRoutePrefixes = [
  "/api/cli/runtime-settings/",
  "/api/cli/runtimes/:runtimeId/account-profiles",
  "/api/cli/providers",
  "/api/admin/cli-maintenance/",
  "/api/configuration/import"
] as const;

export function invalidatesCliRuntimeCache(method: string, routeUrl: string | undefined): boolean {
  if (!routeUrl || method === "GET" || method === "HEAD" || method === "OPTIONS") return false;
  return cliRuntimeCacheInvalidatingRoutePrefixes.some((prefix) => routeUrl.startsWith(prefix));
}

/** Invalidates before the response is sent, so a follow-up read sees fresh state. */
export function registerCliRuntimeCacheInvalidation(app: FastifyInstance, invalidate: () => void): void {
  app.addHook("onSend", (request, _reply, payload, done) => {
    if (invalidatesCliRuntimeCache(request.method, request.routeOptions.url)) invalidate();
    done(null, payload);
  });
}

export function findRuntime(registry: AgentRuntimeRegistry, runtimeId: string): AgentRuntime | null {
  return registry.data.find((runtime) => runtime.id === runtimeId) ?? null;
}
