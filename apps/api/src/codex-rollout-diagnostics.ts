import { constants } from "node:fs";
import { open, readdir, readFile, realpath, stat } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { IncrementalRolloutReader, type RolloutReducer } from "./codex-rollout-reader.js";
import { codexStateDbMissing, findCodexRolloutByThreadId } from "./codex-sessions.js";
import { codexTaskTimelineReducer, type NativeTaskExecution } from "./room-task-telemetry.js";
import { roomComposerEmpty, roomTerminalState } from "./room-terminal-screen.js";
import { readSqliteRows } from "./sqlite-read.js";

const currentTurnTailBytes = 2 * 1024 * 1024;
const currentTurnRolloutPathCache = new Map<string, string>();
const currentTurnRolloutPathCacheMax = 256;
const codexRolloutGoalStatuses = new Set([
  "active",
  "paused",
  "blocked",
  "usageLimited",
  "budgetLimited",
  "complete"
]);

export interface NullAgentMessageDiagnostic {
  rolloutPath: string;
  sessionId: string | null;
  turnId: string | null;
  cwd: string | null;
  completedAt: number | null;
  durationMs: number | null;
  message: string;
}

export interface FindRecentNullAgentMessageDiagnosticOptions {
  codexHome: string;
  threadId: string;
  cwd?: string | null;
  inputText?: string | null;
  sinceMs: number;
  maxFiles?: number;
}

export interface DetectNullAgentMessageRolloutOptions {
  sinceMs?: number;
}

export interface CodexCliTurnActivity {
  status: "PENDING" | "RUNNING" | "COMPLETED" | "ABORTED";
  turnId: string | null;
  lastActivityAtMs?: number;
  /** The COMPLETED turn ended on a transient server error (CODEX_TRANSIENT_ERRORS), not an answer. */
  apiError?: true;
  /** The COMPLETED turn ended on its provider's quota (codexQuotaError): WAITING_QUOTA, never a finished turn. */
  usageLimit?: true;
  /** The model Codex's last turn_context ran (what answered, not what the session row asked for). */
  modelId?: string;
}

/**
 * Codex ends a turn its model or connection broke like a finished one (task_complete with an error). These transient ones are an
 * API error the Room Agent continues after, like Claude's server_error (R9-7, 28/10: "Selected model is at capacity" twice in
 * Alex/Finn, codex_error_info server_overloaded). Policy, usage-limit, sign-in and context errors are not.
 */
const CODEX_TRANSIENT_ERRORS = new Set(["server_overloaded", "internal_server_error", "response_stream_disconnected", "response_stream_connection_failed", "http_connection_failed"]);

/**
 * Codex's own usage limit, or a 429 its retries did not pass (operator 14/11 nous_msg:5d3c312e: four panes ended on Space Gateway's empty pool
 * with {"response_too_many_failed_attempts":{"http_status_code":429}}, read as done, and Nous closed them).
 */
function codexQuotaError(error: Record<string, unknown> | null): boolean {
  const info = error?.codex_error_info;
  return info === "usage_limit_exceeded" || Object.values(asRecord(info) ?? {}).some((variant) => asRecord(variant)?.http_status_code === 429);
}

export interface CodexCliPlanState {
  status: "READY" | "PAUSED_BY_ROOM_AGENT" | "RUNNING" | "COMPLETED";
  title: string;
  text: string;
  threadTurnId: string | null;
  updatedAt: string | null;
}

export interface InspectCodexCliTurnActivityOptions {
  markerAtMs: number;
  turnId?: string | null;
  inputMarker?: string;
}

export interface FindRecentCodexCliTurnActivityOptions extends InspectCodexCliTurnActivityOptions {
  codexHome: string;
  threadId: string;
  maxFiles?: number;
}

export interface FindCurrentCodexCliTurnActivityOptions {
  codexHome: string;
  threadId: string;
}

export type FindCodexCliPlanStateOptions = FindCurrentCodexCliTurnActivityOptions;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function stringField(record: Record<string, unknown> | null, key: string): string | null {
  const value = record?.[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function numberField(record: Record<string, unknown> | null, key: string): number | null {
  const value = record?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function timestampToMs(timestamp: number | null): number | null {
  if (timestamp === null) return null;
  return timestamp > 1_000_000_000_000 ? timestamp : timestamp * 1000;
}

function sqliteQuote(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function rolloutEventAtMs(record: Record<string, unknown> | null, payload: Record<string, unknown> | null): number | null {
  const timestamp = record?.timestamp;
  if (typeof timestamp === "string") {
    const parsed = Date.parse(timestamp);
    if (Number.isFinite(parsed)) return parsed;
  }
  if (typeof timestamp === "number" && Number.isFinite(timestamp)) return timestampToMs(timestamp);
  return timestampToMs(numberField(payload, "completed_at"));
}

function recordTimestamp(record: Record<string, unknown> | null): string | null {
  const timestamp = record?.timestamp;
  if (typeof timestamp === "string" && Number.isFinite(Date.parse(timestamp))) return timestamp;
  if (typeof timestamp === "number" && Number.isFinite(timestamp)) {
    return new Date(timestampToMs(timestamp) ?? timestamp).toISOString();
  }
  return null;
}

function userMessageText(record: Record<string, unknown> | null, payload: Record<string, unknown> | null): string | null {
  const type = stringField(record, "type");
  if (type === "event_msg" && stringField(payload, "type") === "user_message") {
    return stringField(payload, "message") ?? stringField(payload, "text");
  }
  if (type !== "response_item" || stringField(payload, "type") !== "message" || stringField(payload, "role") !== "user") {
    return null;
  }
  const content = payload?.content;
  if (!Array.isArray(content)) return null;
  const text = content
    .map((item) => {
      const contentItem = asRecord(item);
      return stringField(contentItem, "text") ?? "";
    })
    .filter(Boolean)
    .join("\n");
  return text || null;
}

function planTitle(text: string): string {
  const heading = text.split(/\r?\n/).find((line) => /^#{1,6}\s+\S/.test(line.trim()));
  return heading?.trim().replace(/^#{1,6}\s+/, "") ?? text.trim().split(/\r?\n/, 1)[0]?.slice(0, 120) ?? "Untitled plan";
}

function isRoomAgentMessage(text: string): boolean {
  return /<space-room-action\b[^>]*\bmarker=/i.test(text) || /space-room-action:[0-9a-f-]{16,}/i.test(text);
}

function isImplementationRequest(text: string): boolean {
  return /\bimplement\s+the\s+plan\b/i.test(text);
}

export function inspectCodexCliPlanState(content: string, activity: CodexCliTurnActivity): CodexCliPlanState | null {
  let plan: CodexCliPlanState | null = null;
  let sawRoomAgentMessage = false;
  let sawImplementationRequest = false;

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    const record = asRecord(parsed);
    const payload = asRecord(record?.payload);
    const item = asRecord(payload?.item);
    if (
      stringField(record, "type") === "event_msg" &&
      stringField(payload, "type") === "item_completed" &&
      stringField(item, "type") === "Plan"
    ) {
      const text = stringField(item, "text");
      if (!text?.trim()) continue;
      plan = {
        status: "READY",
        title: planTitle(text),
        text,
        threadTurnId: stringField(item, "id"),
        updatedAt: recordTimestamp(record)
      };
      sawRoomAgentMessage = false;
      sawImplementationRequest = false;
      continue;
    }
    if (!plan) continue;
    const message = userMessageText(record, payload);
    if (!message) continue;
    plan.updatedAt = recordTimestamp(record) ?? plan.updatedAt;
    if (isRoomAgentMessage(message)) {
      sawRoomAgentMessage = true;
    } else if (isImplementationRequest(message)) {
      sawImplementationRequest = true;
    }
  }

  if (!plan) return null;
  if (sawImplementationRequest) {
    plan.status = activity.status === "RUNNING"
      ? "RUNNING"
      : activity.status === "COMPLETED"
        ? "COMPLETED"
        : activity.status === "ABORTED"
          ? "PAUSED_BY_ROOM_AGENT"
          : "READY";
  } else if (sawRoomAgentMessage) {
    plan.status = "PAUSED_BY_ROOM_AGENT";
  }
  return plan;
}

function diagnosticMessage(input: {
  rolloutPath: string;
  sessionId: string | null;
  turnId: string | null;
  completedAt: number | null;
  durationMs: number | null;
}): string {
  const parts = [
    "Codex completed a CLI turn with last_agent_message:null; Space surfaced this diagnostic instead of silent success.",
    input.sessionId ? `thread=${input.sessionId}` : null,
    input.turnId ? `turn=${input.turnId}` : null,
    input.completedAt ? `completed_at=${input.completedAt}` : null,
    input.durationMs ? `duration_ms=${input.durationMs}` : null,
    `rollout=${input.rolloutPath}`
  ].filter(Boolean);
  return parts.join(" ").slice(0, 500);
}

function nullDiagnosticReducer(rolloutPath: string, options: DetectNullAgentMessageRolloutOptions): RolloutReducer<NullAgentMessageDiagnostic | null> {
  let sessionId: string | null = null;
  let cwd: string | null = null;
  let turnId: string | null = null;
  let latestDiagnostic: NullAgentMessageDiagnostic | null = null;

  return {
    accept(content: string) {
      for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch {
          continue;
        }
        const record = asRecord(parsed);
        const type = stringField(record, "type");
        const payload = asRecord(record?.payload);
        if (type === "session_meta") {
          sessionId = stringField(payload, "session_id") ?? stringField(payload, "id") ?? sessionId;
          cwd = stringField(payload, "cwd") ?? cwd;
          continue;
        }
        if (type === "turn_context") {
          turnId = stringField(payload, "turn_id") ?? turnId;
          cwd = stringField(payload, "cwd") ?? cwd;
          continue;
        }
        if (type !== "event_msg") continue;
        if (stringField(payload, "type") !== "task_complete") continue;
        if (payload?.last_agent_message !== null) continue;
        const completedAt = numberField(payload, "completed_at");
        const completedAtMs = timestampToMs(completedAt);
        if (options.sinceMs && completedAtMs !== null && completedAtMs < options.sinceMs) continue;
        const durationMs = numberField(payload, "duration_ms");
        const completedTurnId = stringField(payload, "turn_id") ?? turnId;
        latestDiagnostic = {
          rolloutPath,
          sessionId,
          turnId: completedTurnId,
          cwd,
          completedAt,
          durationMs,
          message: diagnosticMessage({
            rolloutPath,
            sessionId,
            turnId: completedTurnId,
            completedAt,
            durationMs
          })
        };
      }
    },
    result() {
      return latestDiagnostic;
    },
    checkpoint() { return { sessionId, cwd, turnId, latestDiagnostic }; },
    restore(checkpoint: unknown) {
      const saved = checkpoint as { sessionId: string | null; cwd: string | null; turnId: string | null; latestDiagnostic: NullAgentMessageDiagnostic | null };
      sessionId = saved.sessionId;
      cwd = saved.cwd;
      turnId = saved.turnId;
      latestDiagnostic = saved.latestDiagnostic;
    }
  };
}

export function detectNullAgentMessageRollout(rolloutPath: string, content: string, options: DetectNullAgentMessageRolloutOptions = {}): NullAgentMessageDiagnostic | null {
  const reducer = nullDiagnosticReducer(rolloutPath, options);
  reducer.accept(content);
  return reducer.result();
}

function activityReducer(options: InspectCodexCliTurnActivityOptions): RolloutReducer<CodexCliTurnActivity> {
  let turnId = options.turnId ?? null;
  let contextualTurnId = turnId;
  let markerMatched = !options.inputMarker || Boolean(turnId);
  let goalStatus: string | null = null;
  let goalTurnId: string | null = null;
  let terminalStatus: "COMPLETED" | "ABORTED" | null = null;
  let terminalTurnId: string | null = turnId;

  return {
    accept(content: string) {
      for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch {
          continue;
        }
        const record = asRecord(parsed);
        const payload = asRecord(record?.payload);
        const eventAtMs = rolloutEventAtMs(record, payload);
        if (eventAtMs === null || eventAtMs < options.markerAtMs) continue;

        const type = stringField(record, "type");
        if (type === "turn_context") {
          const candidate = stringField(payload, "turn_id");
          if (candidate) contextualTurnId = candidate;
          if (!options.inputMarker && candidate && (!turnId || candidate === turnId)) turnId = candidate;
          if (markerMatched && goalStatus && candidate && candidate !== turnId) {
            goalTurnId = candidate;
            terminalStatus = null;
            terminalTurnId = candidate;
          }
          continue;
        }
        const eventTurnId = stringField(payload, "turn_id");
        const userText = userMessageText(record, payload);
        const eventType = stringField(payload, "type");
        const isUserMessage = userText !== null || (type === "event_msg" && eventType === "user_message");
        if (isUserMessage && (!turnId || !eventTurnId || eventTurnId === turnId)) {
          if (options.inputMarker && !(userText ?? "").includes(options.inputMarker)) continue;
          turnId = eventTurnId ?? contextualTurnId ?? turnId;
          markerMatched = true;
          continue;
        }
        if (type !== "event_msg") continue;
        if (!markerMatched) continue;
        if (eventType === "thread_goal_updated") {
          const status = stringField(asRecord(payload?.goal), "status");
          if (status && codexRolloutGoalStatuses.has(status)) {
            if (!goalStatus && !goalTurnId) {
              terminalStatus = null;
              terminalTurnId = null;
            }
            goalStatus = status;
          }
          continue;
        }
        if (eventType === "task_started" && goalStatus) {
          const candidate = eventTurnId ?? contextualTurnId;
          if (candidate && candidate !== turnId) {
            goalTurnId = candidate;
            terminalStatus = null;
            terminalTurnId = candidate;
          }
          continue;
        }
        if (eventType !== "task_complete" && eventType !== "turn_aborted") continue;
        const candidate = eventTurnId ?? contextualTurnId ?? turnId;
        if (goalStatus) {
          if (candidate && candidate !== turnId) goalTurnId = candidate;
          if (!goalTurnId || !candidate || candidate === goalTurnId) {
            terminalStatus = eventType === "turn_aborted" ? "ABORTED" : "COMPLETED";
            terminalTurnId = goalTurnId ?? candidate ?? turnId;
          }
          continue;
        }
        if (turnId && (!candidate || candidate === turnId)) {
          terminalStatus = eventType === "turn_aborted" ? "ABORTED" : "COMPLETED";
          terminalTurnId = turnId;
        }
      }
    },
    result() {
      const effectiveTurnId = goalTurnId ?? terminalTurnId ?? turnId;
      if (goalStatus === "active") {
        return effectiveTurnId ? { status: "RUNNING", turnId: effectiveTurnId } : { status: "PENDING", turnId: null };
      }
      if (terminalStatus) return { status: terminalStatus, turnId: effectiveTurnId };
      return markerMatched && effectiveTurnId
        ? { status: "RUNNING", turnId: effectiveTurnId }
        : { status: "PENDING", turnId: null };
    },
    checkpoint() { return { turnId, contextualTurnId, markerMatched, goalStatus, goalTurnId, terminalStatus, terminalTurnId }; },
    restore(checkpoint: unknown) {
      const saved = checkpoint as { turnId: string | null; contextualTurnId: string | null; markerMatched: boolean; goalStatus: string | null; goalTurnId: string | null; terminalStatus: "COMPLETED" | "ABORTED" | null; terminalTurnId: string | null };
      turnId = saved.turnId;
      contextualTurnId = saved.contextualTurnId;
      markerMatched = saved.markerMatched;
      goalStatus = saved.goalStatus;
      goalTurnId = saved.goalTurnId;
      terminalStatus = saved.terminalStatus;
      terminalTurnId = saved.terminalTurnId;
    }
  };
}

export function inspectCodexCliTurnActivity(content: string, options: InspectCodexCliTurnActivityOptions): CodexCliTurnActivity {
  const reducer = activityReducer(options);
  reducer.accept(content);
  return reducer.result();
}

export function inspectCurrentCodexCliTurnActivity(content: string): CodexCliTurnActivity {
  let turnId: string | null = null;
  let status: CodexCliTurnActivity["status"] = "PENDING";
  let goalStatus: string | null = null;
  let apiError = false;
  let usageLimit = false;
  let modelId: string | null = null;

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    const record = asRecord(parsed);
    const payload = asRecord(record?.payload);
    const type = stringField(record, "type");
    if (type === "turn_context") {
      const candidate = stringField(payload, "turn_id");
      modelId = stringField(payload, "model") ?? modelId;
      if (candidate) {
        turnId = candidate;
        status = "RUNNING";
        apiError = false;
        usageLimit = false;
      }
      continue;
    }
    if (type !== "event_msg") continue;
    const eventType = stringField(payload, "type");
    const eventTurnId = stringField(payload, "turn_id");
    if (eventType === "thread_goal_updated") {
      const candidate = stringField(asRecord(payload?.goal), "status");
      if (candidate && codexRolloutGoalStatuses.has(candidate)) goalStatus = candidate;
      continue;
    }
    if (eventType === "task_started" || eventType === "user_message") {
      if (eventTurnId) turnId = eventTurnId;
      if (turnId) status = "RUNNING";
      apiError = false;
      usageLimit = false;
      continue;
    }
    if (eventType === "task_complete" || eventType === "turn_aborted") {
      // 16/12 Alex/Max: Codex now writes the error as {"http_connection_failed":{"http_status_code":404}}, not the bare string; the key is the kind.
      const info = asRecord(payload?.error)?.codex_error_info;
      apiError = eventType === "task_complete" && CODEX_TRANSIENT_ERRORS.has(typeof info === "string" ? info : Object.keys(asRecord(info) ?? {})[0] ?? "");
      usageLimit = eventType === "task_complete" && codexQuotaError(asRecord(payload?.error));
    }
    if ((eventType === "task_complete" || eventType === "turn_aborted") && turnId && (!eventTurnId || eventTurnId === turnId)) {
      status = eventType === "turn_aborted" ? "ABORTED" : "COMPLETED";
    } else if ((eventType === "task_complete" || eventType === "turn_aborted") && eventTurnId) {
      turnId = eventTurnId;
      status = eventType === "turn_aborted" ? "ABORTED" : "COMPLETED";
    }
  }

  if (goalStatus === "active" && turnId) status = "RUNNING";
  return { status, turnId, ...(status === "COMPLETED" && apiError ? { apiError: true as const } : {}), ...(status === "COMPLETED" && usageLimit ? { usageLimit: true as const } : {}),
    ...(modelId ? { modelId } : {}) };
}

async function collectRecentRolloutFiles(root: string, sinceMs: number, depth = 0): Promise<Array<{ path: string; mtimeMs: number }>> {
  if (depth > 5) return [];
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const files: Array<{ path: string; mtimeMs: number }> = [];
  for (const entry of entries) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectRecentRolloutFiles(path, sinceMs, depth + 1)));
      continue;
    }
    if (!entry.isFile() || !entry.name.startsWith("rollout-") || !entry.name.endsWith(".jsonl")) continue;
    try {
      const fileStat = await stat(path);
      if (fileStat.mtimeMs >= sinceMs) {
        files.push({ path, mtimeMs: fileStat.mtimeMs });
      }
    } catch {
      continue;
    }
  }
  return files;
}

function rolloutThreadId(content: string): string | null {
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    try {
      const record = asRecord(JSON.parse(line));
      if (stringField(record, "type") !== "session_meta") continue;
      const payload = asRecord(record?.payload);
      return stringField(payload, "session_id") ?? stringField(payload, "id");
    } catch {
      continue;
    }
  }
  return null;
}


const incrementalRollouts = new IncrementalRolloutReader();

const missingTaskTimelines = new Map<string, number>();

export async function findCodexTaskTimeline(options: FindCurrentCodexCliTurnActivityOptions): Promise<NativeTaskExecution[]> {
  const cacheKey = JSON.stringify([options.codexHome, options.threadId]);
  if ((missingTaskTimelines.get(cacheKey) ?? 0) > Date.now()) return [];
  const path = await resolveDiagnosticRollout({ ...options, sinceMs: 0 });
  if (!path) {
    if (missingTaskTimelines.size >= 512) missingTaskTimelines.delete(missingTaskTimelines.keys().next().value!);
    missingTaskTimelines.set(cacheKey, Date.now() + 30_000); return [];
  }
  missingTaskTimelines.delete(cacheKey);
  try {
    const sample = await incrementalRollouts.read({ home: options.codexHome, path,
      key: JSON.stringify(["task-timeline", options.threadId]),
      create: () => scopedReducer(options.threadId, codexTaskTimelineReducer(), [] as NativeTaskExecution[]) });
    return sample.value;
  } catch { forgetDiagnosticRollout(options.codexHome, options.threadId); return []; }
}
const diagnosticRolloutPaths = new Map<string, { path: string; checkedAt: number }>();
const diagnosticPathFlights = new Map<string, Promise<string | null>>();
const diagnosticPathTtlMs = 60_000;

async function matchingRolloutPath(home: string, path: string, threadId: string, indexed = false): Promise<string | null> {
  let handle;
  try {
    const root = await realpath(home);
    const candidate = await realpath(path);
    if (!candidate.startsWith(`${root}${sep}`)) return null;
    handle = await open(candidate, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
    if (!(await handle.stat()).isFile()) return null;
    // An exact native DB mapping/filename selects the file; scopedReducer
    // verifies session_meta while streaming, even with a very large header.
    if (indexed || candidate.endsWith(`-${threadId}.jsonl`)) return candidate;
    // Identity lives in session_meta at the beginning of native JSONL. Never
    // read another thread's complete transcript just to find its identity.
    const header = Buffer.alloc(256 * 1024);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    return rolloutThreadId(header.toString("utf8", 0, bytesRead)) === threadId ? candidate : null;
  } catch { return null; }
  finally { await handle?.close().catch(() => undefined); }
}

async function resolveDiagnosticRollout(options: {
  codexHome: string; threadId: string; sinceMs: number; maxFiles?: number;
}): Promise<string | null> {
  const key = `${resolve(options.codexHome)}\0${options.threadId}`;
  const cached = diagnosticRolloutPaths.get(key);
  if (cached && Date.now() - cached.checkedAt < diagnosticPathTtlMs) {
    return cached.path;
  }
  const flight = diagnosticPathFlights.get(key);
  if (flight) return flight;
  const request = (async () => {
    let path: string | null = null;
    try {
      const rows = readSqliteRows<{ rollout_path?: unknown }>(join(options.codexHome, "state_5.sqlite"),
        `SELECT rollout_path FROM threads WHERE id = ${sqliteQuote(options.threadId)} LIMIT 2`);
      if (rows.length === 1 && typeof rows[0]?.rollout_path === "string") {
        path = await matchingRolloutPath(options.codexHome, rows[0].rollout_path, options.threadId, true);
      }
    } catch { /* New native threads can precede their state DB mapping. */ }
    if (!path) {
      const files = (await collectRecentRolloutFiles(join(options.codexHome, "sessions"), options.sinceMs))
        .sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, options.maxFiles ?? 12);
      for (const file of files) {
        path = await matchingRolloutPath(options.codexHome, file.path, options.threadId);
        if (path) break;
      }
    }
    if (path) {
      diagnosticRolloutPaths.delete(key);
      diagnosticRolloutPaths.set(key, { path, checkedAt: Date.now() });
      while (diagnosticRolloutPaths.size > currentTurnRolloutPathCacheMax) {
        const first = diagnosticRolloutPaths.keys().next().value;
        if (first !== undefined) diagnosticRolloutPaths.delete(first);
      }
    } else diagnosticRolloutPaths.delete(key);
    return path;
  })();
  diagnosticPathFlights.set(key, request);
  try { return await request; }
  finally { diagnosticPathFlights.delete(key); }
}

function forgetDiagnosticRollout(home: string, threadId: string): void {
  diagnosticRolloutPaths.delete(`${resolve(home)}\0${threadId}`);
}

export async function findRecentCodexCliTurnActivity(
  options: FindRecentCodexCliTurnActivityOptions
): Promise<CodexCliTurnActivity> {
  const pending = { status: "PENDING" as const, turnId: options.turnId ?? null };
  const path = await resolveDiagnosticRollout({ ...options, sinceMs: options.markerAtMs });
  if (!path) return pending;
  try {
    const sample = await incrementalRollouts.read({
      home: options.codexHome, path,
      key: JSON.stringify(["activity", options.threadId, options.markerAtMs, options.turnId, options.inputMarker]),
      create: () => scopedReducer(options.threadId, activityReducer(options), pending)
    });
    if (sample.mtimeMs < options.markerAtMs) return pending;
    return sample.value.status === "RUNNING"
      ? { ...sample.value, lastActivityAtMs: sample.mtimeMs }
      : sample.value;
  } catch {
    forgetDiagnosticRollout(options.codexHome, options.threadId);
    return pending;
  }
}

// Quality evaluation must consume the completed native turn, never terminal
// redraws or a neighbouring assistant message. Session scoping is verified by
// the same incremental reader used for completion, including after restart.
function finalResultReducer(turnId: string): RolloutReducer<string | null> {
  let result: string | null = null;
  return {
    accept(content) {
      for (const line of content.split(/\r?\n/)) {
        let record: Record<string, unknown> | null;
        try { record = asRecord(JSON.parse(line)); } catch { continue; }
        if (record?.type !== "event_msg") continue;
        const payload = asRecord(record.payload);
        if (payload?.turn_id !== turnId) continue;
        if (payload.type === "turn_aborted") result = null;
        if (payload.type === "task_complete") {
          const text = payload.last_agent_message;
          result = typeof text === "string" && text.trim() ? text.slice(-12_000) : null;
        }
      }
    },
    result: () => result,
    checkpoint: () => result,
    restore: checkpoint => { result = typeof checkpoint === "string" ? checkpoint : null; }
  };
}

export async function findCodexCliTurnFinalResult(
  options: FindCurrentCodexCliTurnActivityOptions & { turnId: string }
): Promise<string | null> {
  if (!options.turnId) return null;
  const path = await resolveDiagnosticRollout({ ...options, sinceMs: 0 });
  if (!path) return null;
  try {
    const sample = await incrementalRollouts.read({ home: options.codexHome, path,
      key: JSON.stringify(["final-result", options.threadId, options.turnId]),
      create: () => scopedReducer(options.threadId, finalResultReducer(options.turnId), null) });
    return sample.value;
  } catch { forgetDiagnosticRollout(options.codexHome, options.threadId); return null; }
}

// Verify session_meta again when a file is replaced/truncated between polls.
function scopedReducer<T>(threadId: string, inner: RolloutReducer<T>, empty: T): RolloutReducer<T> {
  let sessionId: string | null = null;
  return {
    accept(line) {
      if (sessionId === null) {
        sessionId = rolloutThreadId(line);
      }
      if (sessionId === threadId) inner.accept(line);
    },
    result: () => sessionId === threadId ? inner.result() : empty,
    checkpoint: () => ({ sessionId, inner: inner.checkpoint() }),
    restore(checkpoint) {
      const saved = checkpoint as { sessionId: string | null; inner: unknown };
      sessionId = saved.sessionId;
      inner.restore(saved.inner);
    }
  };
}

// A rollout is append-only JSONL: its size and mtime identify the content these readers parse. Stable's API parsed up to
// 2 MB per Codex pane on every activity poll (~1.2 s of its loop every 5 minutes, 2026-10-24).
const rolloutResults = new Map<string, { size: number; mtimeMs: number; value: unknown }>();
function rememberRolloutResult(key: string, size: number, mtimeMs: number, value: unknown): void {
  rolloutResults.delete(key);
  rolloutResults.set(key, { size, mtimeMs, value });
  if (rolloutResults.size > currentTurnRolloutPathCacheMax) rolloutResults.delete(rolloutResults.keys().next().value!);
}
function rolloutResult<T>(key: string, size: number, mtimeMs: number): T | undefined {
  const cached = rolloutResults.get(key);
  return cached && cached.size === size && cached.mtimeMs === mtimeMs ? cached.value as T : undefined;
}

/**
 * R16-5 (29/10: Alex/Dana's Codex lost its app-server link at 14:04 BKK; its native turn stayed RUNNING until a restart at 16:49, so the world
 * said "working 30 min", held texts and the 16:19 task never typed while the screen showed "Conversation interrupted" at an idle composer): a
 * turn the rollout still shows running is over (ABORTED) once the app-server reports no active turn, or the screen shows that notice at an
 * empty composer, for 2 minutes in a row; listeners hear it once per turn (one AUTO report). New rollout activity starts a new count.
 */
export const CODEX_STALE_TURN_MS = 120_000;
const staleSince = new Map<string, number>();
const staleEnded = new Set<string>();
const staleListeners = new Set<(event: { paneId: string; threadId: string }) => void>();
export function onCodexTurnInterrupted(listener: (event: { paneId: string; threadId: string }) => void): () => void {
  staleListeners.add(listener);
  return () => { staleListeners.delete(listener); };
}
export function codexStaleTurnActivity(paneId: string, threadId: string | null, activity: CodexCliTurnActivity, serverActive: boolean | null, screen: string | null,
  now = Date.now()): CodexCliTurnActivity {
  if (activity.status !== "RUNNING" || !threadId) return activity;
  const key = `${threadId}:${activity.turnId ?? ""}:${activity.lastActivityAtMs ?? ""}`;
  if (staleEnded.has(key)) return { ...activity, status: "ABORTED" };
  const stale = Boolean(screen) && roomTerminalState(screen!) !== "RUNNING" && (serverActive === false || (/Conversation interrupted/i.test(screen!) && roomComposerEmpty(screen!)));
  if (!stale) { staleSince.delete(key); return activity; }
  const since = staleSince.get(key) ?? now;
  staleSince.set(key, since);
  if (now - since < CODEX_STALE_TURN_MS) return activity;
  staleSince.delete(key);
  staleEnded.add(key);
  if (staleEnded.size > 500) staleEnded.delete(staleEnded.values().next().value!);
  for (const listener of staleListeners) { try { listener({ paneId, threadId }); } catch { /* never changes the answer */ } }
  return { ...activity, status: "ABORTED" };
}

export async function findCurrentCodexCliTurnActivity(
  options: FindCurrentCodexCliTurnActivityOptions
): Promise<CodexCliTurnActivity> {
  const stateDbPath = join(options.codexHome, "state_5.sqlite");
  const cacheKey = `${stateDbPath}\0${options.threadId}`;
  let rolloutPath = currentTurnRolloutPathCache.get(cacheKey);
  if (!rolloutPath) {
    const sql = `SELECT rollout_path FROM threads WHERE id = ${sqliteQuote(options.threadId)} LIMIT 2`;
    try {
      const rows = readSqliteRows<{ rollout_path?: unknown }>(stateDbPath, sql);
      if (rows.length !== 1 || typeof rows[0]?.rollout_path !== "string") return { status: "PENDING", turnId: null };
      rolloutPath = resolve(rows[0].rollout_path);
      currentTurnRolloutPathCache.set(cacheKey, rolloutPath);
      if (currentTurnRolloutPathCache.size > currentTurnRolloutPathCacheMax) {
        const oldestKey = currentTurnRolloutPathCache.keys().next().value;
        if (typeof oldestKey === "string") currentTurnRolloutPathCache.delete(oldestKey);
      }
    } catch {
      // A public install's API sees only Codex's sessions/: the rollout is found by its file name.
      const found = await codexStateDbMissing(options.codexHome) ? await findCodexRolloutByThreadId(options.codexHome, options.threadId) : null;
      if (!found) return { status: "PENDING", turnId: null };
      rolloutPath = resolve(found);
      currentTurnRolloutPathCache.set(cacheKey, rolloutPath);
    }
  }
  const codexHome = resolve(options.codexHome);
  if (rolloutPath !== codexHome && !rolloutPath.startsWith(`${codexHome}${sep}`)) {
    return { status: "PENDING", turnId: null };
  }
  let handle;
  try {
    handle = await open(rolloutPath, "r");
    const fileStat = await handle.stat();
    const byteLength = Math.min(fileStat.size, currentTurnTailBytes);
    if (byteLength < 1) return { status: "PENDING", turnId: null };
    const known = rolloutResult<CodexCliTurnActivity>(`turn\0${rolloutPath}`, fileStat.size, fileStat.mtimeMs);
    if (known) return known;
    const buffer = Buffer.allocUnsafe(byteLength);
    const { bytesRead } = await handle.read(buffer, 0, byteLength, fileStat.size - byteLength);
    const content = buffer.subarray(0, bytesRead).toString("utf8");
    const activity = inspectCurrentCodexCliTurnActivity(content);
    // A finished turn ended when its rollout was last written: the dashboard's Done since, which the hibernate sweep needs (plan step 2β).
    const result: CodexCliTurnActivity = activity.status === "PENDING" ? { status: "RUNNING", turnId: null }
      : activity.status === "RUNNING" ? activity : { ...activity, lastActivityAtMs: fileStat.mtimeMs };
    rememberRolloutResult(`turn\0${rolloutPath}`, fileStat.size, fileStat.mtimeMs, result);
    return result;
  } catch {
    currentTurnRolloutPathCache.delete(cacheKey);
    return { status: "PENDING", turnId: null };
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

export async function findCodexCliPlanState(
  options: FindCodexCliPlanStateOptions
): Promise<CodexCliPlanState | null> {
  const stateDbPath = join(options.codexHome, "state_5.sqlite");
  const cacheKey = `${stateDbPath}\0${options.threadId}`;
  let rolloutPath = currentTurnRolloutPathCache.get(cacheKey);
  if (!rolloutPath) {
    const sql = `SELECT rollout_path FROM threads WHERE id = ${sqliteQuote(options.threadId)} LIMIT 2`;
    try {
      const rows = readSqliteRows<{ rollout_path?: unknown }>(stateDbPath, sql);
      if (rows.length !== 1 || typeof rows[0]?.rollout_path !== "string") return null;
      rolloutPath = resolve(rows[0].rollout_path);
      currentTurnRolloutPathCache.set(cacheKey, rolloutPath);
      if (currentTurnRolloutPathCache.size > currentTurnRolloutPathCacheMax) currentTurnRolloutPathCache.delete(currentTurnRolloutPathCache.keys().next().value!);
    } catch {
      return null;
    }
  }
  const codexHome = resolve(options.codexHome);
  if (rolloutPath !== codexHome && !rolloutPath.startsWith(`${codexHome}${sep}`)) return null;
  try {
    const fileStat = await stat(rolloutPath);
    const known = rolloutResult<CodexCliPlanState | null>(`plan\0${rolloutPath}`, fileStat.size, fileStat.mtimeMs);
    if (known !== undefined) return known;
    const content = await readFile(rolloutPath, "utf8");
    const plan = inspectCodexCliPlanState(content, inspectCurrentCodexCliTurnActivity(content));
    rememberRolloutResult(`plan\0${rolloutPath}`, fileStat.size, fileStat.mtimeMs, plan);
    return plan;
  } catch {
    currentTurnRolloutPathCache.delete(cacheKey);
    return null;
  }
}

export async function findRecentNullAgentMessageDiagnostic(
  options: FindRecentNullAgentMessageDiagnosticOptions
): Promise<NullAgentMessageDiagnostic | null> {
  const path = await resolveDiagnosticRollout(options);
  if (!path) return null;
  try {
    const sample = await incrementalRollouts.read({
      home: options.codexHome, path, contains: options.inputText?.trim(),
      key: JSON.stringify(["null-message", options.threadId, options.sinceMs]),
      create: () => scopedReducer(options.threadId, nullDiagnosticReducer(path, options), null)
    });
    if (!sample.matched || sample.mtimeMs < options.sinceMs) return null;
    const diagnostic = sample.value;
    if (options.cwd && diagnostic?.cwd && diagnostic.cwd !== options.cwd) return null;
    return diagnostic;
  } catch {
    forgetDiagnosticRollout(options.codexHome, options.threadId);
    return null;
  }
}
