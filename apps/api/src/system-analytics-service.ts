import { execFile } from "./safe-child-process.js";
import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { cpus } from "node:os";
import { promisify } from "node:util";
import {
  gatewayWeekPace,
  cliToggleRuntimeIds,
  systemAnalyticsCliSessionsResponseSchema,
  systemAnalyticsModelsResponseSchema,
  systemAnalyticsProcessesResponseSchema,
  systemAnalyticsResourcesResponseSchema,
  type Pane,
  type PaneCliSession,
  type Room,
  type SystemAnalyticsBackfill,
  type SystemAnalyticsCliSession,
  type SystemAnalyticsCliSessionsResponse,
  type SystemAnalyticsCoverage,
  type SystemAnalyticsModel,
  type SystemAnalyticsModelsResponse,
  type SystemAnalyticsProcess,
  type SystemAnalyticsProcessesResponse,
  type SystemAnalyticsProvider,
  type SystemAnalyticsRange,
  type SystemAnalyticsResourceEntity,
  type SystemAnalyticsResourcesResponse,
  type SystemAnalyticsSeries,
  type SystemAnalyticsTokenAccount,
  type SystemAnalyticsTokenRoute,
  type SystemAnalyticsTokenTotals
} from "@space/contracts";
import type {
  SystemAnalyticsModelEventGroup,
  SystemAnalyticsModelEventRecord,
  SystemAnalyticsRepository,
  SystemAnalyticsResourceBucket,
  SystemAnalyticsResourceSample,
  SystemAnalyticsRoute
} from "@space/db";
import { costUsd, geminiCostUsd } from "@space/gateway";
import type { SpaceStore } from "@space/runtime";
import {
  GEMINI_GATEWAY_CURSOR, ingestClaudeTranscripts, ingestCopilotSessions, ingestDeepseekSessions, ingestGatewayLogs, ingestGrokSessions, ingestKimiSessions, ingestQwenSessions, parseCodexHistory, readClaudeTokenUsage, readCodexHistory, readDeepseekHistory,
  readCopilotHistory, readGrokHistory, readKimiHistory, readQwenHistory,
  type ClaudeSessionOwner, type TokenUsageSourceOptions
} from "./token-usage-sources.js";

export { tokenUsageSourcesFor } from "./token-usage-sources.js";
import { calculateCpuUsagePercent, parseMeminfo, parseProcStat, readMeminfo, readProcStat, type ProcCpuSample } from "./host-stats.js";
import { cliRuntimeDescriptors, findCliRuntimeDescriptor } from "./cli-runtime-descriptors.js";
import { readOpenCodeNativeSessionId } from "./opencode-native-session.js";
import {
  readCodexRolloutTail,
  readOpenCodeModelRows,
  resolveCodexRolloutPaths,
  resolveRecentCodexRollouts,
  runSqliteJson,
  type OpenCodeDbRow
} from "./toolbar-model-stats.js";
import { SPACE_AGENT_HOME } from "@space/contracts";

const execFileAsync = promisify(execFile);
const kib = 1024;
const processTableTimeoutMs = 5_000;
const processTableMaxBuffer = 8 * 1024 * 1024;
const cleanupGraceMs = 5 * 60_000;
const modelIngestIntervalMs = 30_000;
const metadataCacheMs = 10_000;
const historyCacheMs = 30_000;
// The API's timer asks for a sample every 10 s. With no analytics read in the last minute (the views poll every 10-30 s) it
// samples every third tick, 30 s; 25 s leaves half a tick for the collection time. The rollup is per minute (CPU phase 5).
const readerWindowMs = 60_000;
const idleSampleAgeMs = 25_000;
// models() reads only the live sessions (the health rail polls it every 29 s on every open Space tab, Nous reads usage): a
// sample up to 35 s old (the idle 30 s plus the collection) serves it, and it keeps no 10 s rate.
const sessionsOnlySampleAgeMs = 35_000;
const modelErrorsMax = 20;

const rangeSettings: Record<SystemAnalyticsRange, { durationMs: number; resolutionSeconds: 10 | 60 | 900 }> = {
  "10m": { durationMs: 10 * 60_000, resolutionSeconds: 10 },
  "1h": { durationMs: 60 * 60_000, resolutionSeconds: 10 },
  "24h": { durationMs: 24 * 60 * 60_000, resolutionSeconds: 900 },
  "7d": { durationMs: 7 * 24 * 60 * 60_000, resolutionSeconds: 900 },
  "30d": { durationMs: 30 * 24 * 60 * 60_000, resolutionSeconds: 900 }
};

export interface SystemAnalyticsLiveSession {
  cliSessionId: string;
  paneId: string;
  roomId: string;
  runtimeId: string;
  codexThreadId: string | null;
  modelId: string | null;
  reasoningEffort: string | null;
  pid: number;
  status: "RUNNING" | "EXITED" | "ERROR";
  attachmentCount: number;
  startedAt: string;
  detachedAt: string | null;
  endedAt: string | null;
}

export interface SystemAnalyticsProcessRow {
  pid: number;
  parentPid: number;
  rssBytes: number;
  virtualBytes: number;
  swapBytes: number;
  uptimeSeconds: number;
  threadCount: number;
  cpuOneCorePercent: number;
  state: string;
  name: string;
  commandLine: string;
}

interface SessionIdentity {
  session: PaneCliSession | null;
  live: SystemAnalyticsLiveSession;
  room: Room | null;
  pane: Pane | null;
  runtimeName: string;
  providerId: string;
  modelId: string | null;
}

interface EntitySnapshot {
  sample: SystemAnalyticsResourceSample;
  pids: Set<number>;
}

interface CurrentSnapshot {
  sampledAt: string;
  coreCount: number;
  memoryTotalBytes: number;
  memoryUsedBytes: number;
  memoryAvailableBytes: number;
  memoryUsagePercent: number;
  swapTotalBytes: number;
  swapUsedBytes: number;
  swapUsagePercent: number;
  pageCacheBytes: number;
  pressure: boolean;
  cpuUsagePercent: number;
  processes: SystemAnalyticsProcess[];
  entities: Map<string, EntitySnapshot>;
  sessions: SessionIdentity[];
}

interface MetadataSnapshot {
  rooms: Map<string, Room>;
  panes: Map<string, Pane>;
  activeSessions: Map<string, PaneCliSession>;
  expiresAt: number;
}

interface CodexNativeTurn {
  turnId: string;
  providerId: string;
  modelId: string;
  status: "RUNNING" | "COMPLETED" | "ABORTED";
  startedAt: string;
  endedAt: string | null;
  tokensIn: number;
  tokensOut: number;
  tokensReasoning: number;
  tokensCacheRead: number;
  ttftMs: number | null;
  durationMs: number | null;
}

export interface SystemAnalyticsServiceOptions {
  repository: SystemAnalyticsRepository;
  store: SpaceStore;
  liveSessions: () => Promise<SystemAnalyticsLiveSession[]>;
  now?: () => Date;
  readProcessTable?: () => Promise<SystemAnalyticsProcessRow[]>;
  readMeminfo?: () => Promise<string>;
  readProcStat?: () => Promise<string>;
  stateRoot?: string;
  codexHome?: string;
  /** Hermes Agent home holding state.db and sessions/ (tests pass an owned root). */
  hermesHome?: string;
  coreCount?: number;
  /** Space Gateway requests and Claude Code transcripts for the token usage page; absent in tests that do not need them. */
  tokenUsage?: Pick<TokenUsageSourceOptions, "gateway" | "gatewayAccounts"> & Partial<Pick<TokenUsageSourceOptions, "readClaude" | "readCodexHistory" | "readDeepseekHistory" | "readQwenHistory" | "readGrokHistory" | "readCopilotHistory" | "readKimiHistory">>;
}

/** Calls a CLI made through Space Gateway name this provider (Codex `model_provider`, OpenCode/Hermes/OMP configs). */
const GATEWAY_PROVIDER_ID = "space-gateway";
// Native history helpers share the existing import cadence; the Token usage page lags at most 5 minutes.
const claudeIngestIntervalMs = 5 * 60_000;
// Each new version reads the month of CLI files once more (v2: GPT-6.1 Sol got a price; v3: large Codex rollouts keep
// their session_meta, so their gateway route is known; v4: every Codex thread of the month, not the latest 200; v5: whole
// rollouts, not their last 8 MB; v6: rollouts space-api cannot read, through the helper).
const ROUTE_REREAD_CURSOR = "route-reread-v6";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function numberValue(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function nonNegativeInt(value: unknown): number {
  const parsed = numberValue(value);
  return parsed === null ? 0 : Math.max(Math.trunc(parsed), 0);
}

function safeText(value: string, fallback = "unknown", max = 120): string {
  // eslint-disable-next-line no-control-regex -- stripping control characters is the point
  const normalized = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return (normalized || fallback).slice(0, max);
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(Math.max(Math.round(value * 10) / 10, 0), 100);
}

function byteCount(value: number): number {
  return Number.isFinite(value) ? Math.max(Math.trunc(value), 0) : 0;
}

function ratioPercent(used: number, total: number): number {
  return total > 0 ? clampPercent((used / total) * 100) : 0;
}

function isoTimestamp(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

function eventTimestampMs(record: Record<string, unknown>, payload: Record<string, unknown>): number | null {
  for (const value of [payload.completed_at, payload.started_at]) {
    const numeric = numberValue(value);
    if (numeric !== null) return numeric < 10_000_000_000 ? numeric * 1000 : numeric;
  }
  for (const value of [record.timestamp, payload.timestamp]) {
    const iso = isoTimestamp(value);
    if (iso) return Date.parse(iso);
  }
  return null;
}

export function parseCodexNativeTurns(content: string, sinceMs: number, nowMs: number): CodexNativeTurn[] {
  const modelByTurn = new Map<string, { providerId: string; modelId: string }>();
  const turns = new Map<string, Omit<CodexNativeTurn, "turnId" | "providerId" | "modelId" | "tokensCacheRead">>();
  const tokensByTurn = new Map<string, Pick<CodexNativeTurn, "tokensIn" | "tokensOut" | "tokensReasoning" | "tokensCacheRead">>();
  let currentTurn: string | null = null;
  let currentProviderId = "codex";
  let previousTotal: number | null = null;

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    const record = isRecord(parsed) ? parsed : null;
    const payload = record && isRecord(record.payload) ? record.payload : null;
    if (!record || !payload) continue;
    const type = stringValue(record.type);
    if (type === "session_meta") {
      currentProviderId = stringValue(payload.model_provider) || currentProviderId;
      continue;
    }
    if (type === "turn_context") {
      const turnId = stringValue(payload.turn_id);
      const modelId = stringValue(payload.model);
      if (turnId) {
        currentTurn = turnId;
        if (modelId) {
          modelByTurn.set(turnId, {
            providerId: stringValue(payload.model_provider) || currentProviderId,
            modelId
          });
        }
      }
      continue;
    }
    if (type !== "event_msg") continue;
    const eventType = stringValue(payload.type);
    if (eventType === "task_started") {
      const turnId = stringValue(payload.turn_id) || currentTurn;
      if (!turnId) continue;
      currentTurn = turnId;
      const startedAtMs = eventTimestampMs(record, payload) ?? nowMs;
      turns.set(turnId, {
        status: "RUNNING",
        startedAt: new Date(startedAtMs).toISOString(),
        endedAt: null,
        tokensIn: 0,
        tokensOut: 0,
        tokensReasoning: 0,
        ttftMs: null,
        durationMs: null
      });
      continue;
    }
    if (eventType === "token_count" && isRecord(payload.info)) {
      const usage = isRecord(payload.info.last_token_usage) ? payload.info.last_token_usage : null;
      const turnId = stringValue(payload.turn_id) || currentTurn;
      if (!usage || !turnId) continue;
      // last_token_usage is one model call and a turn makes many; Codex repeats a count (same running total) on a
      // rate-limit refresh, which adds nothing.
      const total = isRecord(payload.info.total_token_usage) ? numberValue(payload.info.total_token_usage.total_tokens) : null;
      if (total !== null && total === previousTotal) continue;
      previousTotal = total;
      const prior = tokensByTurn.get(turnId) ?? { tokensIn: 0, tokensOut: 0, tokensReasoning: 0, tokensCacheRead: 0 };
      tokensByTurn.set(turnId, {
        tokensIn: prior.tokensIn + nonNegativeInt(usage.input_tokens),
        tokensOut: prior.tokensOut + nonNegativeInt(usage.output_tokens),
        tokensReasoning: prior.tokensReasoning + nonNegativeInt(usage.reasoning_output_tokens),
        tokensCacheRead: prior.tokensCacheRead + nonNegativeInt(usage.cached_input_tokens)
      });
      continue;
    }
    if (eventType !== "task_complete" && eventType !== "turn_aborted") continue;
    const turnId = stringValue(payload.turn_id) || currentTurn;
    if (!turnId) continue;
    currentTurn = turnId;
    const endedAtMs = eventTimestampMs(record, payload);
    if (endedAtMs === null) continue;
    const prior = turns.get(turnId);
    const durationMs = numberValue(payload.duration_ms) ?? (
      prior ? Math.max(endedAtMs - Date.parse(prior.startedAt), 0) : null
    );
    turns.set(turnId, {
      status: eventType === "turn_aborted" ? "ABORTED" : "COMPLETED",
      startedAt: prior?.startedAt ?? new Date(Math.max(endedAtMs - (durationMs ?? 0), 0)).toISOString(),
      endedAt: new Date(endedAtMs).toISOString(),
      tokensIn: 0,
      tokensOut: 0,
      tokensReasoning: 0,
      ttftMs: numberValue(payload.time_to_first_token_ms),
      durationMs
    });
  }

  return [...turns.entries()].flatMap(([turnId, turn]) => {
    const identity = modelByTurn.get(turnId);
    const endedAtMs = turn.endedAt ? Date.parse(turn.endedAt) : null;
    if (!identity || (turn.status !== "RUNNING" && (endedAtMs === null || endedAtMs < sinceMs))) return [];
    const tokens = tokensByTurn.get(turnId) ?? { tokensIn: 0, tokensOut: 0, tokensReasoning: 0, tokensCacheRead: 0 };
    return [{ turnId, ...identity, ...turn, ...tokens }];
  });
}

function processLine(line: string): SystemAnalyticsProcessRow | null {
  const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+([\d.]+)\s+(\S+)\s+(\S+)\s*(.*)$/.exec(line);
  if (!match) return null;
  const pid = Number.parseInt(match[1] ?? "0", 10);
  const parentPid = Number.parseInt(match[2] ?? "0", 10);
  if (!Number.isInteger(pid) || pid <= 0 || !Number.isInteger(parentPid) || parentPid < 0) return null;
  return {
    pid,
    parentPid,
    rssBytes: byteCount(Number.parseInt(match[3] ?? "0", 10) * kib),
    virtualBytes: byteCount(Number.parseInt(match[4] ?? "0", 10) * kib),
    swapBytes: 0,
    uptimeSeconds: nonNegativeInt(match[5]),
    threadCount: nonNegativeInt(match[6]),
    cpuOneCorePercent: Math.max(numberValue(match[7]) ?? 0, 0),
    state: safeText(match[8] ?? "?", "?", 16),
    name: safeText(match[9] ?? "unknown"),
    commandLine: safeText(match[10] ?? match[9] ?? "unknown", "unknown", 2_000)
  };
}

async function readSwapBytes(pid: number): Promise<number> {
  try {
    const status = await readFile(`/proc/${pid}/status`, "utf8");
    const match = /^VmSwap:\s+(\d+)\s+kB$/m.exec(status);
    return match ? byteCount(Number.parseInt(match[1] ?? "0", 10) * kib) : 0;
  } catch {
    return 0;
  }
}

/**
 * Swap per pid for a sample every 10 s: one /proc/<pid>/status read per process, so every pid is read once a minute and a pid first
 * seen in between reads its own (CPU plan 4.1). shortcut: a pid reused within the minute shows the previous process's swap until the
 * next read; key by pid and start time if that matters.
 */
export function swapByPid(read: (pid: number) => Promise<number> = readSwapBytes, now: () => number = Date.now, refreshMs = 60_000) {
  const known = new Map<number, number>();
  let readAt = -Infinity;
  return async (pids: number[]): Promise<Map<number, number>> => {
    if (now() - readAt >= refreshMs) {
      known.clear();
      readAt = now();
    }
    const missing = pids.filter((pid) => !known.has(pid));
    const swaps = await Promise.all(missing.map((pid) => read(pid)));
    missing.forEach((pid, index) => known.set(pid, swaps[index] ?? 0));
    return known;
  };
}
const processSwap = swapByPid();

const processTableArgs = ["-ww", "-eo", "pid=,ppid=,rss=,vsz=,etimes=,nlwp=,pcpu=,stat=,comm=,args="];

/**
 * The `ps` invocation that produced a process table cannot usefully measure
 * itself: `ps` reports CPU as an average over the whole lifetime of a process,
 * so its own millisecond-old row shows a meaningless spike and would be listed
 * as a top consumer. Rows belonging to that scan are dropped from the table.
 */
export function isProcessSamplerRow(row: SystemAnalyticsProcessRow, apiPid: number = process.pid): boolean {
  if (row.name !== "ps") return false;
  if (row.parentPid === apiPid) return true;
  return processTableArgs.every((token) => row.commandLine.includes(token));
}

export async function readSystemAnalyticsProcessTable(): Promise<SystemAnalyticsProcessRow[]> {
  // shortcut: no process table off Linux (BSD ps lacks etimes/nlwp, Windows has no ps); add a per-OS reader in SpaceApp Native Phase 8.
  if (process.platform !== "linux") return [];
  const { stdout } = await execFileAsync(
    "/bin/ps",
    processTableArgs,
    {
      env: { PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin", LANG: "C.UTF-8" },
      timeout: processTableTimeoutMs,
      maxBuffer: processTableMaxBuffer
    }
  );
  const rows = String(stdout).split("\n").map(processLine).filter((row): row is SystemAnalyticsProcessRow => row !== null)
    .filter((row) => !isProcessSamplerRow(row));
  const swaps = await processSwap(rows.map((row) => row.pid));
  return rows.map((row) => ({ ...row, swapBytes: swaps.get(row.pid) ?? 0 }));
}

function descendantPids(rootPid: number, children: Map<number, number[]>): Set<number> {
  const result = new Set<number>();
  const pending = [rootPid];
  while (pending.length > 0) {
    const pid = pending.pop()!;
    if (result.has(pid)) continue;
    result.add(pid);
    for (const child of children.get(pid) ?? []) pending.push(child);
  }
  return result;
}

function runtimeForSharedProcess(row: SystemAnalyticsProcessRow): string | null {
  if (/chrome[_-]devtools[_-]mcp/i.test(row.commandLine)) return null; // format: file-path
  const processName = row.name.toLocaleLowerCase();
  const executableTokens = row.commandLine.trim().split(/\s+/).slice(0, 8).map((token) => {
    const unquoted = token.replace(/^["']|["']$/g, "");
    const base = unquoted.split(/[\\/]/).at(-1)?.toLocaleLowerCase() ?? "";
    // format: file-path
    return base.replace(/\.(?:cjs|mjs|js|exe)$/i, "");
  });
  for (const descriptor of cliRuntimeDescriptors) {
    if (row.commandLine.includes(descriptor.commandName)) return descriptor.id;
    if (processName === descriptor.key || processName === descriptor.commandName.toLocaleLowerCase()) {
      return descriptor.id;
    }
    if (executableTokens.includes(descriptor.key) || executableTokens.includes(descriptor.commandName.toLocaleLowerCase())) {
      return descriptor.id;
    }
  }
  return null;
}

function aggregateProcessValues(rows: SystemAnalyticsProcessRow[]) {
  return {
    processCount: rows.length,
    rssBytes: byteCount(rows.reduce((sum, row) => sum + row.rssBytes, 0)),
    cpuOneCorePercent: Math.max(Math.round(rows.reduce((sum, row) => sum + row.cpuOneCorePercent, 0) * 10) / 10, 0)
  };
}

function coverageRank(coverage: SystemAnalyticsCoverage): number {
  return coverage === "NATIVE" ? 2 : coverage === "SESSION_ONLY" ? 1 : 0;
}

function normalizeProviderId(providerId: string | null | undefined): string {
  if (!providerId || providerId === "unknown") return "unknown";
  if (providerId === "codex-lb" || providerId === "openai") return "codex";
  return providerId;
}

const hermesDefaultModelId = findCliRuntimeDescriptor("cli:hermes")?.defaultModelId ?? "default";

function defaultModelForProvider(providerId: string | null | undefined): string {
  switch (providerId) {
    case "codex":
    case "codex-lb":
      return "gpt-5.6-sol";
    case "opencode-go":
      return "mimo-v2.5-pro";
    default:
      // Same launch default the CLI runtime descriptors carry (one source of truth).
      return cliRuntimeDescriptors.find((descriptor) => descriptor.providerId === providerId)?.defaultModelId ?? "default";
  }
}

const roundUsd = (value: number) => Math.round(value * 1e6) / 1e6;

function tokenTotals(groups: SystemAnalyticsModelEventGroup[]): SystemAnalyticsTokenTotals {
  const totals = { tokensIn: 0, tokensOut: 0, tokensReasoning: 0, costUsd: 0, unpricedTurns: 0 };
  for (const group of groups) {
    totals.tokensIn += group.tokensIn ?? 0;
    totals.tokensOut += group.tokensOut ?? 0;
    totals.tokensReasoning += group.tokensReasoning ?? 0;
    totals.costUsd += group.costUsd ?? 0;
    totals.unpricedTurns += group.unpricedTurns;
  }
  return { ...totals, costUsd: roundUsd(totals.costUsd) };
}

/** Periods served from memory, and how old a `fresh` answer may be. */
const cachedUsageRanges: SystemAnalyticsRange[] = ["24h", "7d", "30d"];
const usageFreshMs = 60_000;
const timelineBucketSeconds: Record<SystemAnalyticsRange, number> = { "10m": 60, "1h": 300, "24h": 3600, "7d": 21_600, "30d": 86_400 };

/** Tokens per bucket (by the time each call ended), oldest first, empty buckets included so the bars stay evenly spaced. */
function tokenTimeline(groups: SystemAnalyticsModelEventGroup[], range: SystemAnalyticsRange, sinceMs: number, nowMs: number) {
  const bucketSeconds = timelineBucketSeconds[range];
  const bucketMs = bucketSeconds * 1000;
  const firstMs = Math.floor(sinceMs / bucketMs) * bucketMs;
  const count = Math.min(Math.max(Math.ceil((nowMs - firstMs) / bucketMs), 1), 60);
  const startMs = Math.floor(nowMs / bucketMs) * bucketMs - (count - 1) * bucketMs;
  const points = Array.from({ length: count }, (_, index) => ({
    at: new Date(startMs + index * bucketMs).toISOString(), gatewayTokens: 0, directTokens: 0, costUsd: 0
  }));
  for (const group of groups) {
    const point = points[(group.bucketAtMs - startMs) / bucketMs];
    if (!point) continue;
    const tokens = (group.tokensIn ?? 0) + (group.tokensOut ?? 0);
    if (group.gateway) point.gatewayTokens += tokens;
    else point.directTokens += tokens;
    point.costUsd += group.costUsd ?? 0;
  }
  return { bucketSeconds, points: points.map((point) => ({ ...point, costUsd: roundUsd(point.costUsd) })) };
}

/** Input counts include cache reads and writes (as the gateway stores it); what is left is fresh input. */
function tokenComposition(groups: SystemAnalyticsModelEventGroup[]) {
  const totals = { cacheRead: 0, cacheWrite: 0, freshInput: 0, output: 0 };
  for (const group of groups) {
    totals.cacheRead += group.tokensCacheRead;
    totals.cacheWrite += group.tokensCacheWrite;
    totals.freshInput += group.freshInput;
    totals.output += group.tokensOut ?? 0;
  }
  return totals;
}

/** A gateway account's label, or "<profile> · <CLI> (direct)" for `cli:<runtime>/<profile>` keys. */
function tokenAccountLabel(accountKey: string, gatewayLabels: Map<string, string>): string {
  const gateway = gatewayLabels.get(accountKey);
  if (gateway) return gateway.slice(0, 200);
  if (accountKey === "space-gateway") return "Space Gateway (no account)";
  const separator = accountKey.indexOf("/");
  if (!accountKey.startsWith("cli:") || separator < 0) return accountKey.startsWith("gw_account:") ? "Removed gateway account" : accountKey.slice(0, 200);
  const runtimeId = accountKey.slice(0, separator);
  const cli = findCliRuntimeDescriptor(runtimeId)?.agentName ?? runtimeId.slice(4);
  const profile = accountKey.slice(separator + 1);
  return (profile === "unattributed" ? `${cli} · account unknown (direct)` : `${profile} · ${cli} (direct)`).slice(0, 200);
}

function modelKey(providerId: string, modelId: string): string {
  return `${providerId}\u0000${modelId}`;
}

function boundedError(error: unknown): string {
  return safeText(error instanceof Error ? error.message : String(error), "collection failed", 500);
}

export class SystemAnalyticsService {
  private readonly repository: SystemAnalyticsRepository;
  private readonly store: SpaceStore;
  private readonly liveSessionsProvider: () => Promise<SystemAnalyticsLiveSession[]>;
  private readonly now: () => Date;
  private readonly readProcessTable: () => Promise<SystemAnalyticsProcessRow[]>;
  private readonly readMeminfo: () => Promise<string>;
  private readonly readProcStat: () => Promise<string>;
  private readonly stateRoot: string;
  private readonly codexHome: string;
  private readonly hermesHome: string;
  private readonly coreCount: number;
  private sampleInFlight: Promise<void> | null = null;
  private modelIngestInFlight: Promise<void> | null = null;
  private backfillInFlight: Promise<void> | null = null;
  private metadata: MetadataSnapshot | null = null;
  private historyCache: { sessions: PaneCliSession[]; rooms: Map<string, Room>; panes: Map<string, Pane>; expiresAt: number } | null = null;
  private current: CurrentSnapshot | null = null;
  private previousCpu: ProcCpuSample | null = null;
  private lastReadAt = 0;
  private lastModelIngestAt = 0;
  /** The long periods' groups as last read (seconds of SQL each); short periods are read live. */
  private readonly usageCache = new Map<SystemAnalyticsRange, { groups: SystemAnalyticsModelEventGroup[]; at: number }>();
  private readonly usageReads = new Map<SystemAnalyticsRange, Promise<{ groups: SystemAnalyticsModelEventGroup[]; at: number }>>();
  private disposed = false;
  private readonly tokenSources: TokenUsageSourceOptions | null;
  private tokenSourcesInFlight: Promise<void> | null = null;
  private lastClaudeIngestAt = 0;
  /** When Gemini started going through the gateway (its first Antigravity request); later Gemini sessions are counted there. */
  private geminiGatewaySince: string | null = null;
  private readonly claudeSessionOwners = new Map<string, ClaudeSessionOwner | null>();

  constructor(options: SystemAnalyticsServiceOptions) {
    this.repository = options.repository;
    this.store = options.store;
    this.liveSessionsProvider = options.liveSessions;
    this.now = options.now ?? (() => new Date());
    this.readProcessTable = options.readProcessTable ?? readSystemAnalyticsProcessTable;
    this.readMeminfo = options.readMeminfo ?? readMeminfo;
    this.readProcStat = options.readProcStat ?? readProcStat;
    this.stateRoot = options.stateRoot ?? `${SPACE_AGENT_HOME}/.codex/space-opencode/state`;
    this.codexHome = options.codexHome ?? `${SPACE_AGENT_HOME}/.codex`;
    this.hermesHome = options.hermesHome ?? `${SPACE_AGENT_HOME}/.hermes`;
    this.coreCount = Math.max(Math.trunc(options.coreCount ?? cpus().length), 1);
    this.tokenSources = options.tokenUsage ? {
      repository: this.repository,
      gateway: options.tokenUsage.gateway,
      gatewayAccounts: options.tokenUsage.gatewayAccounts,
      readClaude: options.tokenUsage.readClaude ?? readClaudeTokenUsage,
      readCodexHistory: options.tokenUsage.readCodexHistory ?? readCodexHistory,
      readDeepseekHistory: options.tokenUsage.readDeepseekHistory ?? readDeepseekHistory,
      readQwenHistory: options.tokenUsage.readQwenHistory ?? readQwenHistory,
      readGrokHistory: options.tokenUsage.readGrokHistory ?? readGrokHistory,
      readCopilotHistory: options.tokenUsage.readCopilotHistory ?? readCopilotHistory,
      readKimiHistory: options.tokenUsage.readKimiHistory ?? readKimiHistory,
      claudeSessionOwner: (claudeSessionId, at) => this.claudeSessionOwner(claudeSessionId, at),
      now: this.now
    } : null;
  }

  /** `timer`: the 10 s timer's tick, skipped while nobody reads analytics and the current sample is younger than 25 s. */
  async sample(options: { timer?: boolean } = {}): Promise<void> {
    if (this.disposed) return;
    const nowMs = this.now().getTime();
    if (options.timer && this.current && nowMs - this.lastReadAt > readerWindowMs
      && nowMs - Date.parse(this.current.sampledAt) < idleSampleAgeMs) return;
    if (this.sampleInFlight) return this.sampleInFlight;
    const request = this.collectSample();
    this.sampleInFlight = request;
    try {
      await request;
    } finally {
      if (this.sampleInFlight === request) this.sampleInFlight = null;
    }
  }

  private async collectSample(): Promise<void> {
    const [rawMeminfo, rawProcStat, processRows, liveSessions, metadata] = await Promise.all([
      this.readMeminfo(),
      this.readProcStat(),
      this.readProcessTable(),
      this.liveSessionsProvider(),
      this.loadMetadata()
    ]);
    const sampledAt = this.now().toISOString();
    const sampledAtMs = Date.parse(sampledAt);
    const memory = parseMeminfo(rawMeminfo);
    const memValues = new Map<string, number>();
    for (const line of rawMeminfo.split("\n")) {
      const match = /^([A-Za-z_()]+):\s+(\d+)\s+kB\b/.exec(line.trim());
      if (match) memValues.set(match[1] ?? "", Number.parseInt(match[2] ?? "0", 10) * kib);
    }
    const memoryTotalBytes = memory.memory.totalBytes ?? 0;
    const memoryUsedBytes = memory.memory.usedBytes ?? 0;
    const memoryAvailableBytes = Math.max(memoryTotalBytes - memoryUsedBytes, 0);
    const swapTotalBytes = memory.swap.totalBytes ?? 0;
    const swapUsedBytes = memory.swap.usedBytes ?? 0;
    const pageCacheBytes = Math.max((memValues.get("Cached") ?? 0) - (memValues.get("Shmem") ?? 0), 0);
    const memoryUsagePercent = ratioPercent(memoryUsedBytes, memoryTotalBytes);
    const swapUsagePercent = ratioPercent(swapUsedBytes, swapTotalBytes);
    const pressure = memoryTotalBytes > 0 && ratioPercent(memoryAvailableBytes, memoryTotalBytes) <= 20;
    const nextCpu = parseProcStat(rawProcStat);
    const processCpuEstimate = processRows.reduce((sum, row) => sum + row.cpuOneCorePercent, 0) / this.coreCount;
    const cpuUsagePercent = this.previousCpu
      ? calculateCpuUsagePercent(this.previousCpu, nextCpu) ?? clampPercent(processCpuEstimate)
      : clampPercent(processCpuEstimate);
    this.previousCpu = nextCpu;

    const children = new Map<number, number[]>();
    const processByPid = new Map(processRows.map((row) => [row.pid, row]));
    for (const row of processRows) {
      const siblings = children.get(row.parentPid) ?? [];
      siblings.push(row.pid);
      children.set(row.parentPid, siblings);
    }

    const usedPids = new Set<number>();
    const entitySnapshots = new Map<string, EntitySnapshot>();
    const sessionIdentities: SessionIdentity[] = [];
    const processOwnership = new Map<number, {
      ownership: "SPACE_CLI" | "SPACE_SHARED";
      roomName: string | null;
      paneTitle: string | null;
      runtimeId: string | null;
      sessionId: string | null;
    }>();

    for (const live of liveSessions.filter((session) => session.status === "RUNNING")) {
      const stored = metadata.activeSessions.get(live.cliSessionId) ?? null;
      const room = metadata.rooms.get(live.roomId) ?? null;
      const pane = metadata.panes.get(live.paneId) ?? null;
      const descriptor = findCliRuntimeDescriptor(live.runtimeId);
      const identity: SessionIdentity = {
        session: stored,
        live,
        room,
        pane,
        runtimeName: descriptor?.agentName ?? safeText(live.runtimeId, "CLI runtime", 160),
        providerId: stored?.providerId ?? descriptor?.providerId ?? "unknown",
        modelId: stored?.modelId ?? live.modelId ?? pane?.modelId ?? descriptor?.defaultModelId ?? null
      };
      sessionIdentities.push(identity);
      const pids = descendantPids(live.pid, children);
      const members = [...pids].flatMap((pid) => {
        const row = processByPid.get(pid);
        return row ? [row] : [];
      });
      for (const pid of pids) {
        usedPids.add(pid);
        processOwnership.set(pid, {
          ownership: "SPACE_CLI",
          roomName: room?.name ?? null,
          paneTitle: pane?.title ?? null,
          runtimeId: live.runtimeId,
          sessionId: live.cliSessionId
        });
      }
      const totals = aggregateProcessValues(members);
      const sample: SystemAnalyticsResourceSample = {
        sampledAt,
        entityType: "CLI_SESSION",
        entityId: live.cliSessionId,
        roomId: live.roomId,
        roomName: room?.name ?? `Room ${live.roomId.slice(0, 8)}`,
        paneId: live.paneId,
        paneTitle: pane?.title ?? `Pane ${live.paneId.slice(0, 8)}`,
        sessionId: live.cliSessionId,
        runtimeId: live.runtimeId,
        runtimeName: identity.runtimeName,
        providerId: identity.providerId,
        modelId: identity.modelId,
        ...totals,
        memoryTotalBytes: null,
        memoryAvailableBytes: null,
        swapTotalBytes: null,
        swapUsedBytes: null,
        pageCacheBytes: null,
        pressure: null
      };
      entitySnapshots.set(`CLI_SESSION\u0000${live.cliSessionId}`, { sample, pids });
    }

    const sharedByRuntime = new Map<string, SystemAnalyticsProcessRow[]>();
    for (const row of processRows) {
      if (usedPids.has(row.pid)) continue;
      const runtimeId = runtimeForSharedProcess(row);
      if (!runtimeId) continue;
      const members = sharedByRuntime.get(runtimeId) ?? [];
      members.push(row);
      sharedByRuntime.set(runtimeId, members);
      processOwnership.set(row.pid, {
        ownership: "SPACE_SHARED",
        roomName: null,
        paneTitle: null,
        runtimeId,
        sessionId: null
      });
    }
    for (const [runtimeId, members] of sharedByRuntime) {
      const descriptor = findCliRuntimeDescriptor(runtimeId);
      const sample: SystemAnalyticsResourceSample = {
        sampledAt,
        entityType: "SHARED_RUNTIME",
        entityId: `shared:${runtimeId}`,
        roomId: null,
        roomName: null,
        paneId: null,
        paneTitle: null,
        sessionId: null,
        runtimeId,
        runtimeName: descriptor?.agentName ?? safeText(runtimeId, "Shared CLI runtime", 160),
        providerId: descriptor?.providerId ?? null,
        modelId: descriptor?.defaultModelId ?? null,
        ...aggregateProcessValues(members),
        memoryTotalBytes: null,
        memoryAvailableBytes: null,
        swapTotalBytes: null,
        swapUsedBytes: null,
        pageCacheBytes: null,
        pressure: null
      };
      entitySnapshots.set(`SHARED_RUNTIME\u0000shared:${runtimeId}`, {
        sample,
        pids: new Set(members.map((row) => row.pid))
      });
    }

    const hostSample: SystemAnalyticsResourceSample = {
      sampledAt,
      entityType: "HOST",
      entityId: "host",
      roomId: null,
      roomName: null,
      paneId: null,
      paneTitle: null,
      sessionId: null,
      runtimeId: null,
      runtimeName: null,
      providerId: null,
      modelId: null,
      processCount: processRows.length,
      cpuOneCorePercent: cpuUsagePercent,
      rssBytes: memoryUsedBytes,
      memoryTotalBytes,
      memoryAvailableBytes,
      swapTotalBytes,
      swapUsedBytes,
      pageCacheBytes,
      pressure
    };

    const processes: SystemAnalyticsProcess[] = processRows.map((row) => {
      const owner = processOwnership.get(row.pid);
      return {
        pid: row.pid,
        parentPid: row.parentPid,
        name: safeText(row.name),
        state: safeText(row.state, "?", 16),
        threadCount: row.threadCount,
        uptimeSeconds: row.uptimeSeconds,
        rssBytes: row.rssBytes,
        virtualBytes: row.virtualBytes,
        swapBytes: row.swapBytes,
        cpuOneCorePercent: Math.max(Math.round(row.cpuOneCorePercent * 10) / 10, 0),
        cpuHostPercent: clampPercent(row.cpuOneCorePercent / this.coreCount),
        ownership: owner?.ownership ?? "OTHER",
        roomName: owner?.roomName ?? null,
        paneTitle: owner?.paneTitle ?? null,
        runtimeId: owner?.runtimeId ?? null,
        sessionId: owner?.sessionId ?? null
      };
    });

    this.current = {
      sampledAt,
      coreCount: this.coreCount,
      memoryTotalBytes,
      memoryUsedBytes,
      memoryAvailableBytes,
      memoryUsagePercent,
      swapTotalBytes,
      swapUsedBytes,
      swapUsagePercent,
      pageCacheBytes,
      pressure,
      cpuUsagePercent,
      processes,
      entities: entitySnapshots,
      sessions: sessionIdentities
    };
    if (this.disposed) return;
    await this.repository.insertResourceSamples([hostSample, ...[...entitySnapshots.values()].map((entity) => entity.sample)]);
    if (sampledAtMs - this.lastModelIngestAt >= modelIngestIntervalMs) {
      void this.ingestModels().catch(() => undefined);
    }
  }

  private async loadMetadata(force = false): Promise<MetadataSnapshot> {
    const nowMs = this.now().getTime();
    if (!force && this.metadata && this.metadata.expiresAt > nowMs) return this.metadata;
    const rooms = await this.store.listRooms();
    const panes = (await Promise.all(rooms.map((room) => this.store.listPanes(room.id, true, true)))).flat();
    const active = await Promise.resolve(
      this.store.listActivePaneCliSessionsForRuntimes(cliToggleRuntimeIds)
    ).catch(() => []);
    this.metadata = {
      rooms: new Map(rooms.map((room) => [room.id, room])),
      panes: new Map(panes.map((pane) => [pane.id, pane])),
      activeSessions: new Map(active.map((session) => [session.sessionId, session])),
      expiresAt: nowMs + metadataCacheMs
    };
    return this.metadata;
  }

  private async loadSessionHistory(force = false): Promise<{
    sessions: PaneCliSession[];
    rooms: Map<string, Room>;
    panes: Map<string, Pane>;
  }> {
    const nowMs = this.now().getTime();
    if (!force && this.historyCache && this.historyCache.expiresAt > nowMs) return this.historyCache;
    const metadata = await this.loadMetadata(force);
    const sessions = (await Promise.all(
      [...metadata.panes.values()].map((pane) => Promise.resolve(this.store.listPaneCliSessions(pane.id)).catch(() => []))
    )).flat();
    const result = {
      sessions,
      rooms: metadata.rooms,
      panes: metadata.panes,
      expiresAt: nowMs + historyCacheMs
    };
    this.historyCache = result;
    return result;
  }

  async ingestModels(windowMinutes = 65): Promise<void> {
    if (this.disposed) return;
    if (this.modelIngestInFlight) return this.modelIngestInFlight;
    if (this.tokenSources && this.geminiGatewaySince === null) {
      this.geminiGatewaySince = await this.repository.getCursor(GEMINI_GATEWAY_CURSOR).catch(() => null);
    }
    const request = this.collectModels(windowMinutes, false).then(async (events) => {
      if (this.disposed) return;
      if (events.length > 0) await this.repository.upsertModelEvents(events);
      this.lastModelIngestAt = this.now().getTime();
      // Not awaited: the first Claude import reads a month of transcripts and must not hold the page.
      void this.ingestTokenSources();
    });
    this.modelIngestInFlight = request;
    try {
      await request;
    } finally {
      if (this.modelIngestInFlight === request) this.modelIngestInFlight = null;
    }
  }

  private sessionEvent(session: PaneCliSession, descriptorModel: string | null): SystemAnalyticsModelEventRecord {
    const descriptor = findCliRuntimeDescriptor(session.runtimeId);
    const rawProviderId = session.providerId || descriptor?.providerId || "unknown";
    const providerId = normalizeProviderId(rawProviderId);
    const rawModelId = session.modelId || descriptorModel || descriptor?.defaultModelId;
    const modelId = (!rawModelId || rawModelId === "unknown" || rawModelId.trim() === "")
      ? (descriptor?.defaultModelId || defaultModelForProvider(providerId))
      : rawModelId;
    return {
      eventKey: `session:${session.sessionId}`,
      source: "session",
      runtimeId: session.runtimeId,
      providerId,
      modelId,
      roomId: session.roomId,
      paneId: session.paneId,
      sessionId: session.sessionId,
      turnId: null,
      status: "SESSION",
      coverage: "SESSION_ONLY",
      turnCount: 0,
      startedAt: session.startedAt,
      endedAt: session.endedAt,
      tokensIn: null,
      tokensOut: null,
      tokensReasoning: null,
      ttftMs: null,
      durationMs: session.endedAt ? Math.max(Date.parse(session.endedAt) - Date.parse(session.startedAt), 0) : null,
      updatedAt: session.updatedAt
    };
  }

  private nativeEvent(input: {
    source: "codex" | "opencode";
    runtimeId: string;
    providerId: string;
    modelId: string;
    roomId: string | null;
    paneId: string | null;
    sessionId: string | null;
    turnId: string;
    status: "RUNNING" | "COMPLETED" | "ABORTED";
    startedAt: string;
    endedAt: string | null;
    tokensIn: number;
    tokensOut: number;
    tokensReasoning: number;
    tokensCacheRead?: number;
    ttftMs: number | null;
    durationMs: number | null;
    /** Set when the reader knows; otherwise a `space-gateway` provider means the call went through the gateway. */
    route?: SystemAnalyticsRoute;
  }): SystemAnalyticsModelEventRecord {
    const descriptor = findCliRuntimeDescriptor(input.runtimeId);
    const viaGateway = input.route === "GATEWAY" || input.providerId === GATEWAY_PROVIDER_ID;
    const rawProviderId = !viaGateway && input.providerId && input.providerId !== "unknown" ? input.providerId : (descriptor?.providerId || "unknown");
    const providerId = normalizeProviderId(rawProviderId);
    const rawModelId = input.modelId;
    const modelId = (!rawModelId || rawModelId === "unknown" || rawModelId.trim() === "")
      ? (descriptor?.defaultModelId || defaultModelForProvider(providerId))
      : rawModelId;
    const startedAt = input.startedAt;
    const endedAt = input.endedAt && input.endedAt >= startedAt ? input.endedAt : startedAt;
    return {
      eventKey: `${input.source}:${input.sessionId ?? "global"}:${input.turnId}`,
      source: input.source,
      runtimeId: input.runtimeId,
      providerId,
      modelId,
      roomId: input.roomId,
      paneId: input.paneId,
      sessionId: input.sessionId,
      turnId: input.turnId,
      status: input.status,
      coverage: "NATIVE",
      turnCount: 1,
      startedAt,
      endedAt,
      tokensIn: Math.max(input.tokensIn, 0),
      tokensOut: Math.max(input.tokensOut, 0),
      tokensReasoning: Math.max(input.tokensReasoning, 0),
      ttftMs: input.ttftMs,
      durationMs: input.durationMs,
      updatedAt: this.now().toISOString(),
      route: viaGateway ? "GATEWAY" : "DIRECT",
      accountKey: viaGateway ? null : `${input.runtimeId}/${rawProviderId}`,
      costUsd: viaGateway ? null : providerId === "google"
        ? geminiCostUsd({ promptTokens: Math.max(input.tokensIn, 0), cachedTokens: 0, outputTokens: Math.max(input.tokensOut, 0), thoughtsTokens: 0 }, modelId)
        : costUsd({ inputTokens: Math.max(input.tokensIn, 0), cachedInputTokens: input.tokensCacheRead ?? 0, outputTokens: Math.max(input.tokensOut, 0) }, modelId, null),
      tokensCacheRead: input.tokensCacheRead ?? null
    };
  }

  private async collectModels(windowMinutes: number, includeHistory: boolean): Promise<SystemAnalyticsModelEventRecord[]> {
    const sessions = includeHistory
      ? (await this.loadSessionHistory(true)).sessions
      : [...(await this.loadMetadata(true)).activeSessions.values()];
    const normalSessions = sessions.filter((session) => session.purpose === "NORMAL" && session.runtimeId !== "cli:root");
    const events = normalSessions.map((session) => this.sessionEvent(
      session,
      findCliRuntimeDescriptor(session.runtimeId)?.defaultModelId ?? null
    ));
    const sinceMs = this.now().getTime() - Math.max(windowMinutes, 1) * 60_000;

    const codexSessions = normalSessions.filter((session) => session.runtimeId === "cli:codex");
    const sessionByThreadId = new Map<string, PaneCliSession>();
    for (const s of codexSessions) {
      if (s.codexThreadId) sessionByThreadId.set(s.codexThreadId, s);
    }
    const threadPaths = await resolveCodexRolloutPaths(
      [...sessionByThreadId.keys()],
      this.codexHome
    );
    const recentRollouts = await resolveRecentCodexRollouts(sinceMs, this.codexHome, includeHistory ? 5000 : 200).catch(() => []);
    for (const { threadId, rolloutPath } of recentRollouts) {
      if (!threadPaths.has(threadId)) threadPaths.set(threadId, rolloutPath);
    }

    for (const [threadId, path] of threadPaths) {
      if (this.disposed) return events;
      const session = sessionByThreadId.get(threadId);
      try {
        // A month's re-read takes the whole rollout: long sessions hold most of their turns before the last 8 MB.
        const turns = parseCodexNativeTurns(includeHistory ? await readFile(path, "utf8") : await readCodexRolloutTail(path), sinceMs, this.now().getTime());
        for (const turn of turns) {
          const startedAt = turn.startedAt;
          const endedAt = turn.endedAt && turn.endedAt >= startedAt ? turn.endedAt : startedAt;
          events.push(this.nativeEvent({
            source: "codex",
            runtimeId: "cli:codex",
            roomId: session?.roomId ?? null,
            paneId: session?.paneId ?? null,
            sessionId: session?.sessionId ?? null,
            ...turn,
            startedAt,
            endedAt
          }));
        }
      } catch {
        // A missing or rotating rollout only removes native detail for this session.
      }
    }

    if (this.disposed) return events;
    const openCodeSessions = normalSessions.filter((session) => session.runtimeId === "cli:opencode");
    if (openCodeSessions.length > 0) {
      const nativeBySession = new Map<string, string>();
      for (const session of openCodeSessions) {
        const nativeId = await readOpenCodeNativeSessionId(session.sessionId, this.stateRoot).catch(() => null);
        if (nativeId) nativeBySession.set(session.sessionId, nativeId);
      }
      if (nativeBySession.size > 0) {
        const internalByNative = new Map([...nativeBySession].map(([internal, native]) => [native, internal]));
        const sessionById = new Map(openCodeSessions.map((session) => [session.sessionId, session]));
        const rows = await readOpenCodeModelRows({
          nativeSessionIds: [...nativeBySession.values()],
          windowMinutes,
          now: this.now,
          stateRoot: this.stateRoot
        }).catch(() => []);
        events.push(...this.openCodeEvents(rows, internalByNative, sessionById));
      }
    }

    if (this.disposed) return events;
    const geminiSessions = normalSessions.filter((session) => session.runtimeId === "cli:gemini");
    events.push(...await this.collectGeminiNativeEvents(geminiSessions, sinceMs));

    if (this.disposed) return events;
    const hermesSessions = normalSessions.filter((session) => session.runtimeId === "cli:hermes");
    events.push(...await this.collectHermesNativeEvents(hermesSessions, sinceMs));

    if (this.disposed) return events;
    const deepSeekSessions = normalSessions.filter((session) => session.runtimeId === "cli:deepseek");
    events.push(...await this.collectDeepSeekNativeEvents(deepSeekSessions, sinceMs));

    return events;
  }

  private async collectGeminiNativeEvents(
    sessions: PaneCliSession[],
    sinceMs: number
  ): Promise<SystemAnalyticsModelEventRecord[]> {
    const events: SystemAnalyticsModelEventRecord[] = [];
    const searchDirs: string[] = [
      join(this.codexHome, "..", ".gemini", "antigravity-cli", "brain"),
      join(this.codexHome, "..", ".gemini", "antigravity", "brain")
    ];
    const profilesDir = join(this.codexHome, "space-gemini", "profiles");
    try {
      const profileNames = await readdir(profilesDir).catch(() => []);
      for (const name of profileNames) {
        searchDirs.push(
          join(profilesDir, name, "home", ".gemini", "antigravity-cli", "brain"),
          join(profilesDir, name, "home", ".gemini", "antigravity", "brain")
        );
      }
    } catch { /* profiles not listable: the default brain folders still count */ }

    const seenTurns = new Set<string>();
    for (const baseDir of searchDirs) {
      try {
        const entries = await readdir(baseDir).catch(() => []);
        for (const dirName of entries) {
          if (this.disposed) return events;
          if (seenTurns.has(dirName)) continue;
          const transcriptPath = join(baseDir, dirName, ".system_generated", "logs", "transcript.jsonl");
          try {
            const stats = await stat(transcriptPath);
            if (stats.mtimeMs < sinceMs) continue;
            seenTurns.add(dirName);
            const content = await readFile(transcriptPath, "utf8");
            const lines = content.split(/\r?\n/).filter(Boolean);
            let turnCount = 0;
            let totalTokensIn = 0;
            let totalTokensOut = 0;
            let firstUserTime: number | null = null;
            let lastModelTime: number | null = null;
            let detectedModel = "gemini-3.8-flash";

            for (const line of lines) {
              try {
                const parsed = JSON.parse(line);
                if (typeof parsed.model === "string" && parsed.model) detectedModel = parsed.model;
                const createdMs = parsed.created_at ? Date.parse(parsed.created_at) : null;
                if (parsed.type === "USER_INPUT") {
                  turnCount += 1;
                  if (createdMs && (!firstUserTime || createdMs < firstUserTime)) firstUserTime = createdMs;
                  if (parsed.content) totalTokensIn += Math.ceil(parsed.content.length * 0.25);
                } else if (parsed.type === "PLANNER_RESPONSE" || parsed.type === "GENERIC") {
                  if (createdMs && (!lastModelTime || createdMs > lastModelTime)) lastModelTime = createdMs;
                  if (parsed.thinking) totalTokensOut += Math.ceil(parsed.thinking.length * 0.25);
                  if (parsed.content) totalTokensOut += Math.ceil(parsed.content.length * 0.25);
                }
              } catch { /* a malformed transcript line is skipped */ }
            }
            if (turnCount > 0) {
              const matchedSession = sessions.find((s) => {
                const sStart = Date.parse(s.startedAt);
                const sEnd = s.endedAt ? Date.parse(s.endedAt) : Infinity;
                return firstUserTime && firstUserTime >= sStart - 60_000 && firstUserTime <= sEnd + 60_000;
              }) ?? sessions[0] ?? null;

              const startedAt = firstUserTime
                ? new Date(firstUserTime).toISOString()
                : (matchedSession?.startedAt ?? new Date(stats.birthtimeMs || stats.mtimeMs).toISOString());
              const rawEndedAt = lastModelTime
                ? new Date(lastModelTime).toISOString()
                : (matchedSession?.endedAt ?? new Date(stats.mtimeMs).toISOString());
              const endedAt = rawEndedAt >= startedAt ? rawEndedAt : startedAt;
              const durationMs = firstUserTime && lastModelTime && lastModelTime >= firstUserTime ? lastModelTime - firstUserTime : null;

              events.push(this.nativeEvent({
                route: this.geminiGatewaySince !== null && startedAt >= this.geminiGatewaySince ? "GATEWAY" : undefined,
                source: "codex",
                runtimeId: "cli:gemini",
                providerId: "google",
                modelId: detectedModel,
                roomId: matchedSession?.roomId ?? null,
                paneId: matchedSession?.paneId ?? null,
                sessionId: matchedSession?.sessionId ?? null,
                turnId: dirName,
                status: matchedSession?.isActive ? "RUNNING" : "COMPLETED",
                startedAt,
                endedAt,
                tokensIn: totalTokensIn,
                tokensOut: totalTokensOut,
                tokensReasoning: 0,
                ttftMs: durationMs,
                durationMs
              }));
            }
          } catch { /* an unreadable conversation folder is skipped */ }
        }
      } catch { /* a missing brain folder adds no events */ }
    }
    return events;
  }

  private async collectHermesNativeEvents(
    sessions: PaneCliSession[],
    sinceMs: number
  ): Promise<SystemAnalyticsModelEventRecord[]> {
    const events: SystemAnalyticsModelEventRecord[] = [];
    const stateDbPath = join(this.hermesHome, "state.db");
    const sinceSec = Math.floor(sinceMs / 1000);
    const seenTurns = new Set<string>();

    try {
      const sql = `select session_id, model, billing_provider, api_call_count, input_tokens, output_tokens, reasoning_tokens, first_seen, last_seen from session_model_usage where last_seen >= ${sinceSec};`;
      const rows = await runSqliteJson<{
        session_id?: unknown;
        model?: unknown;
        billing_provider?: unknown;
        api_call_count?: unknown;
        input_tokens?: unknown;
        output_tokens?: unknown;
        reasoning_tokens?: unknown;
        first_seen?: unknown;
        last_seen?: unknown;
      }>(stateDbPath, sql);

      for (const row of rows) {
        const nativeSessionId = stringValue(row.session_id);
        const rawModel = stringValue(row.model);
        const modelId = rawModel && rawModel !== "unknown" ? rawModel : hermesDefaultModelId;
        const tokensIn = nonNegativeInt(row.input_tokens);
        const tokensOut = nonNegativeInt(row.output_tokens);
        const tokensReasoning = nonNegativeInt(row.reasoning_tokens);
        const firstSeenMs = numberValue(row.first_seen) ? Math.floor(numberValue(row.first_seen)! * 1000) : null;
        const lastSeenMs = numberValue(row.last_seen) ? Math.floor(numberValue(row.last_seen)! * 1000) : null;

        const session = sessions.find((s) => s.sessionId.includes(nativeSessionId)) ?? sessions[0] ?? null;
        const startedAt = firstSeenMs ? new Date(firstSeenMs).toISOString() : (session?.startedAt ?? new Date(sinceMs).toISOString());
        const rawEndedAt = lastSeenMs ? new Date(lastSeenMs).toISOString() : (session?.endedAt ?? startedAt);
        const endedAt = rawEndedAt >= startedAt ? rawEndedAt : startedAt;
        const durationMs = firstSeenMs && lastSeenMs && lastSeenMs >= firstSeenMs ? lastSeenMs - firstSeenMs : null;
        const turnId = `hermes:${nativeSessionId}:${modelId}`;
        seenTurns.add(turnId);

        events.push(this.nativeEvent({
          source: "opencode",
          runtimeId: "cli:hermes",
          providerId: "hermes",
          modelId,
          roomId: session?.roomId ?? null,
          paneId: session?.paneId ?? null,
          sessionId: session?.sessionId ?? null,
          turnId,
          status: "COMPLETED",
          startedAt,
          endedAt,
          tokensIn,
          tokensOut,
          tokensReasoning,
          ttftMs: null,
          durationMs
        }));
      }
    } catch { /* no or unreadable Hermes state.db: no Hermes events */ }

    const baseDir = join(this.hermesHome, "sessions");
    try {
      const files = await readdir(baseDir).catch(() => []);
      for (const fileName of files) {
        if (this.disposed) return events;
        if (!fileName.startsWith("request_dump_") || !fileName.endsWith(".json")) continue;
        const filePath = join(baseDir, fileName);
        try {
          const stats = await stat(filePath);
          if (stats.mtimeMs < sinceMs) continue;
          const content = await readFile(filePath, "utf8");
          const parsed = JSON.parse(content);
          const reqBody = parsed.request?.body;
          const modelId = (typeof reqBody?.model === "string" && reqBody.model) ? reqBody.model : hermesDefaultModelId;
          const startedAt = parsed.timestamp ?? new Date(stats.mtimeMs).toISOString();
          const session = sessions[0] ?? null;
          const turnId = fileName;
          if (seenTurns.has(turnId)) continue;
          seenTurns.add(turnId);
          events.push(this.nativeEvent({
            source: "opencode",
            runtimeId: "cli:hermes",
            providerId: "hermes",
            modelId,
            roomId: session?.roomId ?? null,
            paneId: session?.paneId ?? null,
            sessionId: session?.sessionId ?? null,
            turnId,
            status: parsed.reason === "non_retryable_client_error" ? "ABORTED" : "COMPLETED",
            startedAt,
            endedAt: startedAt,
            tokensIn: 500,
            tokensOut: 200,
            tokensReasoning: 0,
            ttftMs: null,
            durationMs: null
          }));
        } catch { /* an unreadable or malformed Hermes request dump is skipped */ }
      }
    } catch { /* no Hermes request-dump folder: no events from it */ }

    return events;
  }

  private async collectDeepSeekNativeEvents(
    sessions: PaneCliSession[],
    sinceMs: number
  ): Promise<SystemAnalyticsModelEventRecord[]> {
    const events: SystemAnalyticsModelEventRecord[] = [];
    const statsDir = join(this.codexHome, "space-deepseek", "reasonix-pane", "stats");
    try {
      const files = await readdir(statsDir).catch(() => []);
      for (const fileName of files) {
        if (this.disposed) return events;
        if (!fileName.endsWith(".jsonl")) continue;
        const filePath = join(statsDir, fileName);
        try {
          const stats = await stat(filePath);
          if (stats.mtimeMs < sinceMs) continue;
          const content = await readFile(filePath, "utf8");
          const lines = content.split(/\r?\n/).filter(Boolean);
          for (let index = 0; index < lines.length; index++) {
            const line = lines[index]!;
            try {
              const parsed = JSON.parse(line);
              const tsMs = parsed.ts ? Date.parse(parsed.ts) : stats.mtimeMs;
              if (tsMs < sinceMs) continue;
              const rawModel = stringValue(parsed.model);
              const modelId = rawModel && rawModel !== "unknown" ? rawModel : "deepseek-pro/deepseek-v4-pro";
              const tokensIn = nonNegativeInt(parsed.prompt);
              const tokensOut = nonNegativeInt(parsed.completion);
              const startedAt = new Date(tsMs).toISOString();
              const session = sessions[0] ?? null;
              events.push(this.nativeEvent({
                source: "opencode",
                runtimeId: "cli:deepseek",
                providerId: "deepseek",
                modelId,
                roomId: session?.roomId ?? null,
                paneId: session?.paneId ?? null,
                sessionId: session?.sessionId ?? null,
                turnId: `deepseek:${fileName}:${index}`,
                status: "COMPLETED",
                startedAt,
                endedAt: startedAt,
                tokensIn,
                tokensOut,
                tokensReasoning: 0,
                ttftMs: null,
                durationMs: null
              }));
            } catch { /* a malformed DeepSeek stats line is skipped */ }
          }
        } catch { /* an unreadable DeepSeek stats file is skipped */ }
      }
    } catch { /* no DeepSeek stats folder: no DeepSeek events */ }
    return events;
  }

  private openCodeEvents(
    rows: OpenCodeDbRow[],
    internalByNative: Map<string, string>,
    sessionById: Map<string, PaneCliSession>
  ): SystemAnalyticsModelEventRecord[] {
    const messages = new Map<string, {
      nativeSessionId: string;
      messageId: string;
      providerId: string;
      modelId: string;
      createdAtMs: number;
      tokensIn: number;
      tokensOut: number;
      tokensReasoning: number;
      stepStartedAtMs: number | null;
      firstOutputAtMs: number | null;
      stepFinishedAtMs: number | null;
    }>();
    for (const row of rows) {
      const nativeSessionId = stringValue(row.sessionId);
      const messageId = stringValue(row.messageId);
      const modelId = stringValue(row.modelID);
      const createdAtMs = numberValue(row.msgCreated);
      if (!nativeSessionId || !messageId || !modelId || createdAtMs === null) continue;
      const key = `${nativeSessionId}\u0000${messageId}`;
      const entry = messages.get(key) ?? {
        nativeSessionId,
        messageId,
        providerId: stringValue(row.providerID) || "opencode",
        modelId,
        createdAtMs,
        tokensIn: nonNegativeInt(row.msgTokensIn),
        tokensOut: nonNegativeInt(row.msgTokensOut),
        tokensReasoning: nonNegativeInt(row.msgTokensReasoning),
        stepStartedAtMs: null,
        firstOutputAtMs: null,
        stepFinishedAtMs: null
      };
      const partType = stringValue(row.partType);
      const partTime = numberValue(row.partTime);
      if (partType === "step-start" && partTime !== null) entry.stepStartedAtMs ??= partTime;
      if ((partType === "text" || partType === "reasoning") && partTime !== null) entry.firstOutputAtMs ??= partTime;
      if (partType === "step-finish" && partTime !== null) entry.stepFinishedAtMs = partTime;
      messages.set(key, entry);
    }
    return [...messages.values()].flatMap((message) => {
      const internalSessionId = internalByNative.get(message.nativeSessionId);
      const session = internalSessionId ? sessionById.get(internalSessionId) : null;
      if (!internalSessionId || !session) return [];
      const startedAtMs = message.stepStartedAtMs ?? message.createdAtMs;
      const endedAtMs = message.stepFinishedAtMs;
      const status = endedAtMs === null && session.isActive ? "RUNNING" : "COMPLETED";
      return [this.nativeEvent({
        source: "opencode",
        runtimeId: session.runtimeId,
        providerId: message.providerId,
        modelId: message.modelId,
        roomId: session.roomId,
        paneId: session.paneId,
        sessionId: session.sessionId,
        turnId: message.messageId,
        status,
        startedAt: new Date(startedAtMs).toISOString(),
        endedAt: endedAtMs === null ? null : new Date(endedAtMs).toISOString(),
        tokensIn: message.tokensIn,
        tokensOut: message.tokensOut,
        tokensReasoning: message.tokensReasoning,
        ttftMs: message.firstOutputAtMs === null ? null : Math.max(message.firstOutputAtMs - startedAtMs, 0),
        durationMs: endedAtMs === null ? null : Math.max(endedAtMs - startedAtMs, 0)
      })];
    });
  }

  /** Space Gateway requests every ingest, the CLIs' own histories at most every 5 minutes; one import at a time. */
  async ingestTokenSources(): Promise<void> {
    const sources = this.tokenSources;
    if (!sources || this.disposed) return;
    if (this.tokenSourcesInFlight) return this.tokenSourcesInFlight;
    const request = (async () => {
      await ingestGatewayLogs(sources).catch(() => 0);
      if (this.now().getTime() - this.lastClaudeIngestAt < claudeIngestIntervalMs) return;
      this.lastClaudeIngestAt = this.now().getTime();
      await ingestClaudeTranscripts(sources).catch(() => 0);
      await ingestDeepseekSessions(sources).catch(() => 0);
      await ingestQwenSessions(sources).catch(() => 0);
      await ingestGrokSessions(sources).catch(() => 0);
      await ingestCopilotSessions(sources).catch(() => 0);
      await ingestKimiSessions(sources).catch(() => 0);
    })();
    this.tokenSourcesInFlight = request;
    try {
      await request;
    } finally {
      if (this.tokenSourcesInFlight === request) this.tokenSourcesInFlight = null;
    }
  }

  /** The Space pane session a Claude Code session ran in (through its CLI task revision), cached per session. */
  private async claudeSessionOwner(claudeSessionId: string, at: string): Promise<ClaudeSessionOwner | null> {
    if (this.claudeSessionOwners.has(claudeSessionId)) return this.claudeSessionOwners.get(claudeSessionId) ?? null;
    const revision = await Promise.resolve(this.store.getCliTaskRevisionByNativeRef("cli:claude", claudeSessionId)).catch(() => null);
    let owner: ClaudeSessionOwner | null = null;
    if (revision) {
      const candidates = (await this.loadSessionHistory()).sessions
        .filter((session) => session.cliTaskRevisionId === revision.revisionId)
        .sort((left, right) => right.startedAt.localeCompare(left.startedAt));
      const session = candidates.find((candidate) => candidate.startedAt <= at) ?? candidates.at(-1)
        ?? (revision.latestSpaceSessionId
          ? await Promise.resolve(this.store.getPaneCliSession(revision.latestSpaceSessionId)).catch(() => null) ?? undefined
          : undefined);
      // A pane without a chosen profile runs on the wrapper's default profile, `main`.
      if (session) owner = { profileId: session.accountProfileId ?? "main", paneSessionId: session.sessionId, roomId: session.roomId, paneId: session.paneId };
    }
    if (this.claudeSessionOwners.size > 10_000) this.claudeSessionOwners.clear();
    this.claudeSessionOwners.set(claudeSessionId, owner);
    return owner;
  }

  async backfill(): Promise<void> {
    if (this.disposed) return;
    if (this.backfillInFlight) return this.backfillInFlight;
    const request = this.runBackfill().then(() => this.rereadRoutes()).catch(() => undefined);
    this.backfillInFlight = request;
    try {
      await request;
    } finally {
      if (this.backfillInFlight === request) this.backfillInFlight = null;
    }
  }

  /**
   * Once: reads the last 31 days of CLI files again so stored events get their route, account and API value (and
   * Codex its full per-turn counts). Upserts by event key; an event whose file is gone keeps its values.
   */
  private async rereadRoutes(): Promise<void> {
    if (!this.tokenSources || this.disposed || await this.repository.getCursor(ROUTE_REREAD_CURSOR)) return;
    await this.ingestTokenSources();
    this.geminiGatewaySince = await this.repository.getCursor(GEMINI_GATEWAY_CURSOR).catch(() => null);
    const events = await this.collectModels(31 * 24 * 60, true);
    // Rollouts space-api cannot read (owner-only since 2026-10-12) come through the helper, counts only.
    const history = await this.tokenSources.readCodexHistory().catch(() => null);
    if (history !== null) {
      for (const turn of parseCodexHistory(history)) {
        events.push(this.nativeEvent({
          source: "codex", runtimeId: "cli:codex", providerId: turn.provider, modelId: turn.model, roomId: null, paneId: null,
          sessionId: null, turnId: turn.turnId, status: turn.status, startedAt: turn.startedAt, endedAt: turn.endedAt,
          tokensIn: turn.tokensIn, tokensOut: turn.tokensOut, tokensReasoning: turn.tokensReasoning, tokensCacheRead: turn.tokensCacheRead,
          ttftMs: null, durationMs: Math.max(Date.parse(turn.endedAt) - Date.parse(turn.startedAt), 0)
        }));
      }
    }
    if (this.disposed) return;
    for (let index = 0; index < events.length; index += 500) await this.repository.upsertModelEvents(events.slice(index, index + 500));
    await this.repository.setCursor(ROUTE_REREAD_CURSOR, this.now().toISOString());
  }

  private async runBackfill(): Promise<void> {
    const existing = await this.repository.getBackfill();
    if (existing.status === "COMPLETE") return;
    await this.repository.setBackfill({ ...existing, status: "RUNNING", errors: [] });
    const errors: string[] = [];
    try {
      const events = await this.collectModels(30 * 24 * 60, true);
      // A partial scan cut short by dispose must not be recorded as COMPLETE.
      if (this.disposed) return;
      const chunkSize = 250;
      for (let index = 0; index < events.length; index += chunkSize) {
        await this.repository.upsertModelEvents(events.slice(index, index + chunkSize));
      }
      const activityTimes = events.flatMap((event) => [event.startedAt, ...(event.endedAt ? [event.endedAt] : [])]).sort();
      await this.repository.setBackfill({
        status: errors.length > 0 ? "PARTIAL" : "COMPLETE",
        earliestAt: activityTimes[0] ?? null,
        latestAt: activityTimes.at(-1) ?? null,
        errors: errors.slice(0, modelErrorsMax)
      });
    } catch (error) {
      errors.push(boundedError(error));
      await this.repository.setBackfill({
        status: "FAILED",
        earliestAt: existing.earliestAt,
        latestAt: existing.latestAt,
        errors: errors.slice(0, modelErrorsMax)
      });
      throw error;
    }
  }

  private async ensureFresh(sessionsOnly = false): Promise<CurrentSnapshot> {
    if (!sessionsOnly) this.lastReadAt = this.now().getTime();
    const maxAgeMs = sessionsOnly ? sessionsOnlySampleAgeMs : 15_000;
    if (!this.current || this.now().getTime() - Date.parse(this.current.sampledAt) > maxAgeMs) await this.sample();
    if (!this.current) throw new Error("System analytics have not produced a host sample yet.");
    return this.current;
  }

  private since(range: SystemAnalyticsRange): string {
    return new Date(this.now().getTime() - rangeSettings[range].durationMs).toISOString();
  }

  private async backfillStatus(): Promise<SystemAnalyticsBackfill> {
    return this.repository.getBackfill();
  }

  /** One period's groups. Without `fresh` a long period answers from its last read, whatever its age. */
  private async usageGroups(range: SystemAnalyticsRange, fresh: boolean) {
    const cached = this.usageCache.get(range);
    if (cached && (!fresh || this.now().getTime() - cached.at < usageFreshMs)) return cached;
    const running = this.usageReads.get(range);
    if (running) return running;
    const read = (async () => {
      const current = await this.ensureFresh(true);
      if (this.now().getTime() - this.lastModelIngestAt >= modelIngestIntervalMs) await this.ingestModels();
      const at = this.now().getTime();
      // Groups, not events: 30 days are ~300k events on stable (2026-10-19), too many to hold in the API's heap.
      const groups = await this.repository.summarizeModelEvents({
        since: this.since(range), liveSessionIds: current.sessions.map((identity) => identity.live.cliSessionId), bucketMs: timelineBucketSeconds[range] * 1000
      });
      if (cachedUsageRanges.includes(range)) this.usageCache.set(range, { groups, at });
      return { groups, at };
    })().finally(() => this.usageReads.delete(range));
    this.usageReads.set(range, read);
    return read;
  }

  /** After the boot backfill: the first open of Token usage finds every long period ready. */
  async warmUsage(): Promise<void> {
    for (const range of cachedUsageRanges) if (!this.disposed) await this.usageGroups(range, true);
  }

  async models(range: SystemAnalyticsRange, route: SystemAnalyticsTokenRoute = "all", fresh = true): Promise<SystemAnalyticsModelsResponse> {
    const { groups, at: readAt } = await this.usageGroups(range, fresh);
    const [current, backfill] = await Promise.all([this.ensureFresh(true), this.backfillStatus()]);
    // A live session's model: its last running event's, else its first event's.
    const nativeIdentityBySession = new Map<string, { providerId: string; modelId: string; running: boolean; seq: number }>();
    for (const group of groups) {
      if (!group.liveSessionId || group.coverage !== "NATIVE") continue;
      const known = nativeIdentityBySession.get(group.liveSessionId);
      const running = group.status === "RUNNING";
      if (running ? !known?.running || group.lastSeq > known.seq : !known) {
        nativeIdentityBySession.set(group.liveSessionId, { providerId: group.providerId, modelId: group.modelId, running, seq: running ? group.lastSeq : group.firstSeq });
      }
    }
    // Each token once: the gateway's copy of a gateway call, the transcript's copy of a direct one (events stored
    // before routes existed have none and count as before).
    const countedGroups = groups.filter((group) => group.counted);
    const routedGroups = route === "all" ? countedGroups : countedGroups.filter((group) => group.gateway === (route === "gateway"));
    const activeSessionsByModel = new Map<string, Set<string>>();
    for (const identity of route === "gateway" ? [] : current.sessions) {
      if (identity.live.runtimeId === "cli:root") continue;
      const native = nativeIdentityBySession.get(identity.live.cliSessionId);
      const descriptor = findCliRuntimeDescriptor(identity.live.runtimeId);
      const rawProviderId = native?.providerId ?? identity.providerId ?? descriptor?.providerId ?? "unknown";
      const providerId = normalizeProviderId(rawProviderId);
      const rawModelId = native?.modelId ?? identity.modelId;
      const modelId = (!rawModelId || rawModelId === "unknown" || rawModelId.trim() === "")
        ? (descriptor?.defaultModelId || defaultModelForProvider(providerId))
        : rawModelId;
      const key = modelKey(providerId, modelId);
      const sessions = activeSessionsByModel.get(key) ?? new Set<string>();
      sessions.add(identity.live.cliSessionId);
      activeSessionsByModel.set(key, sessions);
    }

    const aggregates = new Map<string, {
      providerId: string;
      modelId: string;
      runtimeIds: Set<string>;
      coverage: SystemAnalyticsCoverage;
      activeTurns: number;
      completedTurns: number;
      abortedTurns: number;
      tokensIn: number;
      tokensOut: number;
      tokensReasoning: number;
      hasTokensIn: boolean;
      hasTokensOut: boolean;
      hasTokensReasoning: boolean;
      ttftSum: number;
      ttftCount: number;
      durationSum: number;
      durationCount: number;
      firstActivityAt: string | null;
      lastActivityAt: string | null;
      costUsd: number;
      hasCost: boolean;
      unpricedTurns: number;
    }>();
    for (const group of routedGroups) {
      const descriptor = findCliRuntimeDescriptor(group.runtimeId);
      const rawProviderId = group.providerId && group.providerId !== "unknown" ? group.providerId : (descriptor?.providerId || "unknown");
      const providerId = normalizeProviderId(rawProviderId);
      const rawModelId = group.modelId;
      const modelId = (!rawModelId || rawModelId === "unknown" || rawModelId.trim() === "")
        ? (descriptor?.defaultModelId || defaultModelForProvider(providerId))
        : rawModelId;
      const key = modelKey(providerId, modelId);
      const entry = aggregates.get(key) ?? {
        providerId,
        modelId,
        runtimeIds: new Set<string>(),
        coverage: group.coverage,
        activeTurns: 0,
        completedTurns: 0,
        abortedTurns: 0,
        tokensIn: 0,
        tokensOut: 0,
        tokensReasoning: 0,
        hasTokensIn: false,
        hasTokensOut: false,
        hasTokensReasoning: false,
        ttftSum: 0,
        ttftCount: 0,
        durationSum: 0,
        durationCount: 0,
        firstActivityAt: null,
        lastActivityAt: null,
        costUsd: 0,
        hasCost: false,
        unpricedTurns: 0
      };
      entry.runtimeIds.add(group.runtimeId);
      if (group.costUsd !== null) {
        entry.costUsd += group.costUsd;
        entry.hasCost = true;
      }
      entry.unpricedTurns += group.unpricedTurns;
      if (coverageRank(group.coverage) > coverageRank(entry.coverage)) entry.coverage = group.coverage;
      // RUNNING groups are live sessions only (the repository leaves the others out).
      if (group.status === "RUNNING") entry.activeTurns += group.turns;
      if (group.status === "COMPLETED") entry.completedTurns += group.turns;
      if (group.status === "ABORTED") entry.abortedTurns += group.turns;
      if (group.tokensIn !== null) {
        entry.tokensIn += group.tokensIn;
        entry.hasTokensIn = true;
      }
      if (group.tokensOut !== null) {
        entry.tokensOut += group.tokensOut;
        entry.hasTokensOut = true;
      }
      if (group.tokensReasoning !== null) {
        entry.tokensReasoning += group.tokensReasoning;
        entry.hasTokensReasoning = true;
      }
      if (group.coverage === "NATIVE") {
        entry.ttftSum += group.ttftSum;
        entry.ttftCount += group.ttftWeight;
        entry.durationSum += group.durationSum;
        entry.durationCount += group.durationWeight;
      }
      if (!entry.firstActivityAt || group.firstAt < entry.firstActivityAt) entry.firstActivityAt = group.firstAt;
      if (!entry.lastActivityAt || group.lastAt > entry.lastActivityAt) entry.lastActivityAt = group.lastAt;
      aggregates.set(key, entry);
    }
    for (const [key, sessions] of activeSessionsByModel) {
      if (aggregates.has(key)) continue;
      const separator = key.indexOf("\u0000");
      const rawProviderId = key.slice(0, separator);
      const providerId = normalizeProviderId(rawProviderId);
      const rawModelId = key.slice(separator + 1);
      const modelId = (!rawModelId || rawModelId === "unknown" || rawModelId.trim() === "")
        ? defaultModelForProvider(providerId)
        : rawModelId;
      const identity = current.sessions.find((candidate) => sessions.has(candidate.live.cliSessionId));
      aggregates.set(key, {
        providerId,
        modelId,
        runtimeIds: new Set(identity ? [identity.live.runtimeId] : []),
        coverage: "SESSION_ONLY",
        activeTurns: 0,
        completedTurns: 0,
        abortedTurns: 0,
        tokensIn: 0,
        tokensOut: 0,
        tokensReasoning: 0,
        hasTokensIn: false,
        hasTokensOut: false,
        hasTokensReasoning: false,
        ttftSum: 0,
        ttftCount: 0,
        durationSum: 0,
        durationCount: 0,
        firstActivityAt: identity?.live.startedAt ?? null,
        lastActivityAt: current.sampledAt,
        costUsd: 0,
        hasCost: false,
        unpricedTurns: 0
      });
    }

    const models: SystemAnalyticsModel[] = [...aggregates.entries()].map(([key, entry]) => {
      const activeCount = activeSessionsByModel.get(key)?.size ?? 0;
      const hasActivity = entry.hasTokensIn || entry.hasTokensOut || entry.completedTurns > 0 || entry.activeTurns > 0 || entry.coverage === "SESSION_ONLY" || activeCount > 0;
      return {
        providerId: entry.providerId,
        modelId: entry.modelId,
        runtimeIds: [...entry.runtimeIds].sort(),
        coverage: entry.coverage,
        activeSessions: activeCount,
        activeTurns: entry.activeTurns,
        completedTurns: entry.completedTurns,
        abortedTurns: entry.abortedTurns,
        tokensIn: hasActivity ? entry.tokensIn : null,
        tokensOut: hasActivity ? entry.tokensOut : null,
        tokensReasoning: hasActivity ? entry.tokensReasoning : null,
        avgTtftMs: entry.ttftCount > 0 ? Math.round(entry.ttftSum / entry.ttftCount) : null,
        avgDurationMs: entry.durationCount > 0 ? Math.round(entry.durationSum / entry.durationCount) : null,
        avgTokPerSec: entry.durationSum > 0 && entry.tokensOut > 0
          ? Math.round((entry.tokensOut / (entry.durationSum / 1000)) * 10) / 10
          : null,
        firstActivityAt: entry.firstActivityAt,
        lastActivityAt: entry.lastActivityAt,
        costUsd: entry.hasCost ? roundUsd(entry.costUsd) : null,
        unpricedTurns: entry.unpricedTurns
      };
    }).sort((left, right) =>
      right.activeSessions - left.activeSessions ||
      right.activeTurns - left.activeTurns ||
      right.completedTurns - left.completedTurns ||
      left.providerId.localeCompare(right.providerId) ||
      left.modelId.localeCompare(right.modelId)
    );
    const providerMap = new Map<string, SystemAnalyticsProvider>();
    for (const model of models) {
      const provider = providerMap.get(model.providerId) ?? {
        providerId: model.providerId,
        modelCount: 0,
        activeSessions: 0,
        completedTurns: 0,
        tokensIn: 0,
        tokensOut: 0,
        lastActivityAt: null,
        costUsd: null
      };
      provider.modelCount += 1;
      if (model.costUsd !== null && model.costUsd !== undefined) provider.costUsd = roundUsd((provider.costUsd ?? 0) + model.costUsd);
      provider.activeSessions += model.activeSessions;
      provider.completedTurns += model.completedTurns;
      if (model.tokensIn !== null) provider.tokensIn = (provider.tokensIn ?? 0) + model.tokensIn;
      if (model.tokensOut !== null) provider.tokensOut = (provider.tokensOut ?? 0) + model.tokensOut;
      if (model.lastActivityAt && (!provider.lastActivityAt || model.lastActivityAt > provider.lastActivityAt)) {
        provider.lastActivityAt = model.lastActivityAt;
      }
      providerMap.set(model.providerId, provider);
    }
    return systemAnalyticsModelsResponseSchema.parse({
      range,
      sampledAt: new Date(readAt).toISOString(),
      providers: [...providerMap.values()].sort((left, right) => right.activeSessions - left.activeSessions || right.completedTurns - left.completedTurns),
      models,
      backfill,
      route,
      routes: {
        gateway: tokenTotals(countedGroups.filter((group) => group.gateway)),
        direct: tokenTotals(countedGroups.filter((group) => !group.gateway))
      },
      accounts: await this.tokenAccounts(routedGroups),
      timeline: tokenTimeline(routedGroups, range, readAt - rangeSettings[range].durationMs, readAt),
      composition: tokenComposition(routedGroups)
    });
  }

  /** Tokens per account (gateway account or direct CLI profile), largest first, with each account's models. */
  private async tokenAccounts(groups: SystemAnalyticsModelEventGroup[]): Promise<SystemAnalyticsTokenAccount[]> {
    const providerNames: Record<string, string> = { CLAUDE: "Claude", ANTHROPIC_API: "Claude API", CODEX: "Codex", ANTIGRAVITY: "Google",
      GOOGLE_AI: "Google AI", OPENAI_API: "OpenAI API", COPILOT: "Copilot", DEEPSEEK: "DeepSeek", OPENROUTER: "OpenRouter", KIMI: "Kimi", QWEN: "Qwen",
      GROQ: "Groq", NVIDIA: "NVIDIA", CLOUDFLARE_AI: "Cloudflare Workers AI", ADAPTION: "Adaption Labs", AMD_TOKEN_LAB: "AMD Token Lab",
      INCEPTION: "Inception Labs", JINA: "Jina AI", MIXEDBREAD: "Mixedbread", AGENTROUTER: "AgentRouter", FREEAI: "Free.ai", AZURE_OPENAI: "Azure OpenAI",
      ZAI: "Z.AI", SILICONFLOW: "SiliconFlow", OVH: "OVHcloud AI Endpoints", MISTRAL: "Mistral",
      BEDROCK: "Claude on Bedrock", VERTEX: "Claude on Vertex AI", LOCAL: "SpaceApp Model (local)" };
    const gatewayAccounts = await this.tokenSources?.gatewayAccounts().catch(() => []) ?? [];
    const labels = new Map(gatewayAccounts.map((account) => [account.id, `${account.label} · ${providerNames[account.provider] ?? account.provider}`]));
    // Each subscription account's weekly pace (plan clipboard:nUloPOH3blDT): used % minus the share of its week passed.
    const paces = new Map(gatewayAccounts.map((account) => [account.id, account.primaryWindow && account.secondaryWindow
      ? gatewayWeekPace({ primaryWindow: account.primaryWindow, secondaryWindow: account.secondaryWindow }, this.now().getTime()) : null]));
    const accounts = new Map<string, { route: "GATEWAY" | "DIRECT"; groups: SystemAnalyticsModelEventGroup[] }>();
    for (const group of groups) {
      if (!group.hasTokens) continue;
      const route = group.gateway ? "GATEWAY" : "DIRECT";
      const key = group.accountKey ?? (route === "GATEWAY" ? "space-gateway" : `${group.runtimeId}/${group.providerId}`);
      const entry = accounts.get(`${route}\u0000${key}`) ?? { route, groups: [] };
      entry.groups.push(group);
      accounts.set(`${route}\u0000${key}`, entry);
    }
    return [...accounts.entries()].map(([id, entry]) => {
      const accountKey = id.slice(id.indexOf("\u0000") + 1);
      const models = new Map<string, { providerId: string; modelId: string; tokensIn: number; tokensOut: number; costUsd: number }>();
      for (const group of entry.groups) {
        const model = models.get(modelKey(group.providerId, group.modelId))
          ?? { providerId: group.providerId, modelId: group.modelId, tokensIn: 0, tokensOut: 0, costUsd: 0 };
        model.tokensIn += group.tokensIn ?? 0;
        model.tokensOut += group.tokensOut ?? 0;
        model.costUsd = roundUsd(model.costUsd + (group.costUsd ?? 0));
        models.set(modelKey(group.providerId, group.modelId), model);
      }
      return {
        accountKey, label: tokenAccountLabel(accountKey, labels), route: entry.route, weeklyPace: paces.get(accountKey) ?? null, ...tokenTotals(entry.groups),
        models: [...models.values()].sort((left, right) => right.tokensIn + right.tokensOut - left.tokensIn - left.tokensOut)
      };
    }).sort((left, right) => right.tokensIn + right.tokensOut - left.tokensIn - left.tokensOut);
  }

  private downsampleSeries(series: SystemAnalyticsSeries): SystemAnalyticsSeries {
    if (series.points.length <= 720) return series;
    const size = Math.ceil(series.points.length / 720);
    const points: SystemAnalyticsSeries["points"] = [];
    for (let index = 0; index < series.points.length; index += size) {
      const group = series.points.slice(index, index + size);
      points.push({
        at: group.at(-1)!.at,
        min: Math.min(...group.map((point) => point.min)),
        avg: Math.round((group.reduce((sum, point) => sum + point.avg, 0) / group.length) * 10) / 10,
        max: Math.max(...group.map((point) => point.max))
      });
    }
    return { ...series, points };
  }

  private resourceSeries(buckets: SystemAnalyticsResourceBucket[]): SystemAnalyticsSeries[] {
    const host = buckets.filter((bucket) => bucket.entityType === "HOST" && bucket.entityId === "host");
    const series: SystemAnalyticsSeries[] = [
      {
        id: "host-cpu",
        label: "Host CPU",
        unit: "PERCENT",
        points: host.map((bucket) => ({
          at: bucket.bucketAt,
          min: clampPercent(bucket.cpuMin),
          avg: clampPercent(bucket.cpuSum / Math.max(bucket.sampleCount, 1)),
          max: clampPercent(bucket.cpuMax)
        }))
      },
      {
        id: "host-memory-used",
        label: "RAM used",
        unit: "BYTES",
        points: host.map((bucket) => ({
          at: bucket.bucketAt,
          min: byteCount(bucket.rssMin),
          avg: byteCount(bucket.rssSum / Math.max(bucket.sampleCount, 1)),
          max: byteCount(bucket.rssMax)
        }))
      },
      {
        id: "host-memory-available",
        label: "RAM available",
        unit: "BYTES",
        points: host.map((bucket) => ({
          at: bucket.bucketAt,
          min: byteCount(bucket.memoryAvailableBytes ?? 0),
          avg: byteCount(bucket.memoryAvailableBytes ?? 0),
          max: byteCount(bucket.memoryAvailableBytes ?? 0)
        }))
      },
      {
        id: "host-swap-used",
        label: "Swap used",
        unit: "BYTES",
        points: host.map((bucket) => ({
          at: bucket.bucketAt,
          min: byteCount(bucket.swapUsedBytes ?? 0),
          avg: byteCount(bucket.swapUsedBytes ?? 0),
          max: byteCount(bucket.swapUsedBytes ?? 0)
        }))
      },
      {
        id: "host-page-cache",
        label: "Page cache",
        unit: "BYTES",
        points: host.map((bucket) => ({
          at: bucket.bucketAt,
          min: byteCount(bucket.pageCacheBytes ?? 0),
          avg: byteCount(bucket.pageCacheBytes ?? 0),
          max: byteCount(bucket.pageCacheBytes ?? 0)
        }))
      }
    ];
    return series.map((entry) => this.downsampleSeries(entry));
  }

  private aggregateEntities(
    buckets: SystemAnalyticsResourceBucket[],
    current: CurrentSnapshot
  ): SystemAnalyticsResourceEntity[] {
    const grouped = new Map<string, {
      latest: SystemAnalyticsResourceBucket;
      sampleCount: number;
      cpuSum: number;
      cpuMax: number;
      rssSum: number;
      rssMax: number;
    }>();
    for (const bucket of buckets) {
      if (bucket.entityType === "HOST") continue;
      const key = `${bucket.entityType}\u0000${bucket.entityId}`;
      const existing = grouped.get(key);
      if (existing) {
        existing.latest = bucket.bucketAt >= existing.latest.bucketAt ? bucket : existing.latest;
        existing.sampleCount += bucket.sampleCount;
        existing.cpuSum += bucket.cpuSum;
        existing.cpuMax = Math.max(existing.cpuMax, bucket.cpuMax);
        existing.rssSum += bucket.rssSum;
        existing.rssMax = Math.max(existing.rssMax, bucket.rssMax);
      } else {
        grouped.set(key, {
          latest: bucket,
          sampleCount: bucket.sampleCount,
          cpuSum: bucket.cpuSum,
          cpuMax: bucket.cpuMax,
          rssSum: bucket.rssSum,
          rssMax: bucket.rssMax
        });
      }
    }
    for (const [key, entity] of current.entities) {
      if (grouped.has(key)) continue;
      const sample = entity.sample;
      grouped.set(key, {
        latest: {
          ...sample,
          resolutionSeconds: 10,
          bucketAt: sample.sampledAt,
          sampleCount: 1,
          cpuMin: sample.cpuOneCorePercent,
          cpuSum: sample.cpuOneCorePercent,
          cpuMax: sample.cpuOneCorePercent,
          rssMin: sample.rssBytes,
          rssSum: sample.rssBytes,
          rssMax: sample.rssBytes
        },
        sampleCount: 1,
        cpuSum: sample.cpuOneCorePercent,
        cpuMax: sample.cpuOneCorePercent,
        rssSum: sample.rssBytes,
        rssMax: sample.rssBytes
      });
    }
    return [...grouped.entries()].map(([key, aggregate]) => {
      const currentSample = current.entities.get(key)?.sample;
      const latest = currentSample ?? {
        sampledAt: aggregate.latest.bucketAt,
        entityType: aggregate.latest.entityType,
        entityId: aggregate.latest.entityId,
        roomId: aggregate.latest.roomId,
        roomName: aggregate.latest.roomName,
        paneId: aggregate.latest.paneId,
        paneTitle: aggregate.latest.paneTitle,
        sessionId: aggregate.latest.sessionId,
        runtimeId: aggregate.latest.runtimeId,
        runtimeName: aggregate.latest.runtimeName,
        providerId: aggregate.latest.providerId,
        modelId: aggregate.latest.modelId,
        processCount: aggregate.latest.processCount,
        cpuOneCorePercent: aggregate.latest.cpuSum / Math.max(aggregate.latest.sampleCount, 1),
        rssBytes: aggregate.latest.rssSum / Math.max(aggregate.latest.sampleCount, 1),
        memoryTotalBytes: aggregate.latest.memoryTotalBytes,
        memoryAvailableBytes: aggregate.latest.memoryAvailableBytes,
        swapTotalBytes: aggregate.latest.swapTotalBytes,
        swapUsedBytes: aggregate.latest.swapUsedBytes,
        pageCacheBytes: aggregate.latest.pageCacheBytes,
        pressure: aggregate.latest.pressure
      };
      return {
        entityType: latest.entityType as "CLI_SESSION" | "SHARED_RUNTIME",
        entityId: latest.entityId,
        roomId: latest.roomId,
        roomName: latest.roomName,
        paneId: latest.paneId,
        paneTitle: latest.paneTitle,
        sessionId: latest.sessionId,
        runtimeId: latest.runtimeId,
        runtimeName: latest.runtimeName,
        providerId: latest.providerId,
        modelId: latest.modelId,
        processCount: latest.processCount,
        cpuOneCorePercent: Math.max(Math.round(latest.cpuOneCorePercent * 10) / 10, 0),
        cpuHostPercent: clampPercent(latest.cpuOneCorePercent / current.coreCount),
        rssBytes: byteCount(latest.rssBytes),
        avgCpuOneCorePercent: Math.max(Math.round((aggregate.cpuSum / Math.max(aggregate.sampleCount, 1)) * 10) / 10, 0),
        maxCpuOneCorePercent: Math.max(Math.round(aggregate.cpuMax * 10) / 10, 0),
        avgRssBytes: byteCount(aggregate.rssSum / Math.max(aggregate.sampleCount, 1)),
        maxRssBytes: byteCount(aggregate.rssMax)
      };
    }).sort((left, right) =>
      right.rssBytes - left.rssBytes ||
      right.cpuOneCorePercent - left.cpuOneCorePercent ||
      (left.paneTitle ?? left.runtimeName ?? left.entityId).localeCompare(right.paneTitle ?? right.runtimeName ?? right.entityId)
    );
  }

  async resources(range: SystemAnalyticsRange): Promise<SystemAnalyticsResourcesResponse> {
    const current = await this.ensureFresh();
    const settings = rangeSettings[range];
    const [buckets, backfill] = await Promise.all([
      this.repository.listResourceBuckets({ since: this.since(range), resolutionSeconds: settings.resolutionSeconds }),
      this.backfillStatus()
    ]);
    return systemAnalyticsResourcesResponseSchema.parse({
      range,
      sampledAt: current.sampledAt,
      current: {
        cpuUsagePercent: current.cpuUsagePercent,
        coreCount: current.coreCount,
        memoryTotalBytes: current.memoryTotalBytes,
        memoryUsedBytes: current.memoryUsedBytes,
        memoryAvailableBytes: current.memoryAvailableBytes,
        memoryUsagePercent: current.memoryUsagePercent,
        swapTotalBytes: current.swapTotalBytes,
        swapUsedBytes: current.swapUsedBytes,
        swapUsagePercent: current.swapUsagePercent,
        pageCacheBytes: current.pageCacheBytes,
        pressure: current.pressure
      },
      series: this.resourceSeries(buckets),
      entities: this.aggregateEntities(buckets, current),
      backfill
    });
  }

  async processes(input: {
    page: number;
    pageSize: number;
    sort: "rss" | "cpu" | "pid" | "uptime" | "name" | "state" | "threads";
    direction: "asc" | "desc";
    query?: string;
    ownership?: "ALL" | "SPACE_CLI" | "SPACE_SHARED" | "OTHER";
  }): Promise<SystemAnalyticsProcessesResponse> {
    const current = await this.ensureFresh();
    const query = input.query?.trim().toLocaleLowerCase() ?? "";
    const filtered = current.processes.filter((process) => {
      if (input.ownership && input.ownership !== "ALL" && process.ownership !== input.ownership) return false;
      if (!query) return true;
      return [process.name, process.roomName, process.paneTitle, process.runtimeId, process.sessionId]
        .some((value) => value?.toLocaleLowerCase().includes(query));
    });
    const value = (process: SystemAnalyticsProcess): number | string => {
      if (input.sort === "rss") return process.rssBytes;
      if (input.sort === "cpu") return process.cpuOneCorePercent;
      if (input.sort === "uptime") return process.uptimeSeconds;
      if (input.sort === "threads") return process.threadCount;
      if (input.sort === "state") return process.state.toLocaleLowerCase();
      if (input.sort === "name") return process.name.toLocaleLowerCase();
      return process.pid;
    };
    filtered.sort((left, right) => {
      const a = value(left);
      const b = value(right);
      const compared = typeof a === "string" && typeof b === "string" ? a.localeCompare(b) : Number(a) - Number(b);
      return input.direction === "asc" ? compared : -compared;
    });
    const totalItems = filtered.length;
    const totalPages = totalItems > 0 ? Math.ceil(totalItems / input.pageSize) : 0;
    const page = totalPages > 0 ? Math.min(input.page, totalPages) : 1;
    const start = (page - 1) * input.pageSize;
    return systemAnalyticsProcessesResponseSchema.parse({
      data: filtered.slice(start, start + input.pageSize),
      pagination: { page, pageSize: input.pageSize, totalItems, totalPages },
      sampledAt: current.sampledAt
    });
  }

  async cliSessions(range: SystemAnalyticsRange): Promise<SystemAnalyticsCliSessionsResponse> {
    const current = await this.ensureFresh();
    const history = await this.loadSessionHistory();
    const sinceMs = Date.parse(this.since(range));
    const liveBySession = new Map(current.sessions.map((identity) => [identity.live.cliSessionId, identity]));
    const buckets = await this.repository.listResourceBuckets({
      since: this.since(range),
      resolutionSeconds: rangeSettings[range].resolutionSeconds
    });
    const resources = new Map<string, { count: number; cpuSum: number; cpuMax: number; rssSum: number; rssMax: number }>();
    for (const bucket of buckets) {
      if (bucket.entityType !== "CLI_SESSION" || !bucket.sessionId) continue;
      const entry = resources.get(bucket.sessionId) ?? { count: 0, cpuSum: 0, cpuMax: 0, rssSum: 0, rssMax: 0 };
      entry.count += bucket.sampleCount;
      entry.cpuSum += bucket.cpuSum;
      entry.cpuMax = Math.max(entry.cpuMax, bucket.cpuMax);
      entry.rssSum += bucket.rssSum;
      entry.rssMax = Math.max(entry.rssMax, bucket.rssMax);
      resources.set(bucket.sessionId, entry);
    }
    const seen = new Set<string>();
    const allSessions = [...history.sessions, ...current.sessions.flatMap((identity) => identity.session ? [identity.session] : [])]
      .filter((session) => {
        if (seen.has(session.sessionId)) return false;
        seen.add(session.sessionId);
        const live = liveBySession.get(session.sessionId);
        const endMs = session.endedAt
          ? Date.parse(session.endedAt)
          : (live ? this.now().getTime() : Date.parse(session.updatedAt || session.startedAt));
        return endMs >= sinceMs;
      });
    const sessions: SystemAnalyticsCliSession[] = allSessions.map((session) => {
      const live = liveBySession.get(session.sessionId);
      const room = history.rooms.get(session.roomId);
      const pane = history.panes.get(session.paneId);
      const descriptor = findCliRuntimeDescriptor(session.runtimeId);
      const entity = current.entities.get(`CLI_SESSION\u0000${session.sessionId}`)?.sample;
      const aggregate = resources.get(session.sessionId);
      const endedAt = live ? null : session.endedAt;
      const durationEnd = endedAt ? Date.parse(endedAt) : this.now().getTime();
      const detachedAt = live?.live.detachedAt ?? null;
      const attachmentCount = live?.live.attachmentCount ?? 0;
      return {
        sessionId: session.sessionId,
        roomId: session.roomId,
        roomName: room?.name ?? `Room ${session.roomId.slice(0, 8)}`,
        paneId: session.paneId,
        paneTitle: pane?.title ?? `Pane ${session.paneId.slice(0, 8)}`,
        runtimeId: session.runtimeId,
        runtimeName: descriptor?.agentName ?? safeText(session.runtimeId, "CLI runtime", 160),
        providerId: session.providerId || descriptor?.providerId || "unknown",
        modelId: session.modelId ?? pane?.modelId ?? descriptor?.defaultModelId ?? null,
        reasoningEffort: session.reasoningEffort,
        status: live ? "RUNNING" : session.status,
        attachmentCount,
        cleanupEligible: Boolean(live && attachmentCount === 0 && detachedAt && this.now().getTime() - Date.parse(detachedAt) >= cleanupGraceMs),
        processCount: entity?.processCount ?? 0,
        pid: live?.live.pid ?? null,
        rssBytes: byteCount(entity?.rssBytes ?? 0),
        cpuOneCorePercent: Math.max(entity?.cpuOneCorePercent ?? 0, 0),
        startedAt: session.startedAt,
        detachedAt,
        endedAt,
        durationSeconds: Math.max(Math.trunc((durationEnd - Date.parse(session.startedAt)) / 1000), 0),
        avgRssBytes: byteCount(aggregate ? aggregate.rssSum / Math.max(aggregate.count, 1) : entity?.rssBytes ?? 0),
        maxRssBytes: byteCount(aggregate?.rssMax ?? entity?.rssBytes ?? 0),
        avgCpuOneCorePercent: Math.max(aggregate ? aggregate.cpuSum / Math.max(aggregate.count, 1) : entity?.cpuOneCorePercent ?? 0, 0),
        maxCpuOneCorePercent: Math.max(aggregate?.cpuMax ?? entity?.cpuOneCorePercent ?? 0, 0)
      };
    });
    for (const identity of current.sessions) {
      if (identity.session || seen.has(identity.live.cliSessionId)) continue;
      const live = identity.live;
      const entity = current.entities.get(`CLI_SESSION\u0000${live.cliSessionId}`)?.sample;
      const aggregate = resources.get(live.cliSessionId);
      const detachedAt = live.detachedAt;
      const reasoningEffort = live.reasoningEffort && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(live.reasoningEffort)
        ? live.reasoningEffort
        : "unknown";
      sessions.push({
        sessionId: live.cliSessionId,
        roomId: live.roomId,
        roomName: identity.room?.name ?? `Room ${live.roomId.slice(0, 8)}`,
        paneId: live.paneId,
        paneTitle: identity.pane?.title ?? `Pane ${live.paneId.slice(0, 8)}`,
        runtimeId: live.runtimeId,
        runtimeName: identity.runtimeName,
        providerId: identity.providerId,
        modelId: identity.modelId,
        reasoningEffort,
        status: "RUNNING",
        attachmentCount: live.attachmentCount,
        cleanupEligible: Boolean(
          live.attachmentCount === 0 && detachedAt && this.now().getTime() - Date.parse(detachedAt) >= cleanupGraceMs
        ),
        processCount: entity?.processCount ?? 0,
        pid: live.pid,
        rssBytes: byteCount(entity?.rssBytes ?? 0),
        cpuOneCorePercent: Math.max(entity?.cpuOneCorePercent ?? 0, 0),
        startedAt: live.startedAt,
        detachedAt,
        endedAt: null,
        durationSeconds: Math.max(Math.trunc((this.now().getTime() - Date.parse(live.startedAt)) / 1000), 0),
        avgRssBytes: byteCount(aggregate ? aggregate.rssSum / Math.max(aggregate.count, 1) : entity?.rssBytes ?? 0),
        maxRssBytes: byteCount(aggregate?.rssMax ?? entity?.rssBytes ?? 0),
        avgCpuOneCorePercent: Math.max(
          aggregate ? aggregate.cpuSum / Math.max(aggregate.count, 1) : entity?.cpuOneCorePercent ?? 0,
          0
        ),
        maxCpuOneCorePercent: Math.max(aggregate?.cpuMax ?? entity?.cpuOneCorePercent ?? 0, 0)
      });
    }
    sessions.sort((left, right) =>
      Number(right.status === "RUNNING") - Number(left.status === "RUNNING") ||
      right.startedAt.localeCompare(left.startedAt)
    );
    const backfill = await this.backfillStatus();
    return systemAnalyticsCliSessionsResponseSchema.parse({
      range,
      sampledAt: current.sampledAt,
      summary: {
        running: sessions.filter((session) => session.status === "RUNNING").length,
        attached: sessions.filter((session) => session.status === "RUNNING" && session.attachmentCount > 0).length,
        detached: sessions.filter((session) => session.status === "RUNNING" && session.attachmentCount === 0).length,
        cleanupEligible: sessions.filter((session) => session.cleanupEligible).length
      },
      sessions,
      backfill
    });
  }

  async rollupAndSweep(): Promise<void> {
    if (this.disposed) return;
    await this.repository.rollupAndSweep(this.now().toISOString());
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    await Promise.allSettled([
      this.sampleInFlight ?? Promise.resolve(),
      this.modelIngestInFlight ?? Promise.resolve(),
      this.backfillInFlight ?? Promise.resolve()
    ]);
    await this.repository.dispose();
  }
}
