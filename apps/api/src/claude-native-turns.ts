import { open, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { execFile } from "./safe-child-process.js";
import { promisify } from "node:util";
import type { PaneCliSession } from "@space/contracts";
import type { SpaceStore } from "@space/runtime";
import type { NativeTaskExecution } from "./room-task-telemetry.js";
import { createNativeReadCache } from "./native-read-cache.js";
import { createNativeReadServer, serveNativeReads } from "./native-read-server.js";
import { SPACE_AGENT_HOME, SPACE_INSTALL_ROOT } from "@space/contracts";

// Claude Code 2.1 transcript JSONL: a turn starts at a non-meta user prompt
// (typed or a background task notification) and ends at system/turn_duration.
// Local slash commands write user records that never reach the model.
export const CLAUDE_SPACE_CONFIG_DIR = `${SPACE_AGENT_HOME}/.codex/space-claude`;
const CLAUDE_TRANSCRIPT_TAIL_BYTES = 16 * 1024 * 1024;
/**
 * Claude's last answer and each turn's final answer are whole (until 31/10 the newest 6,000 and 24,000 characters: Nous read a cut
 * report); the reader's 8 MB output buffer is the technical bound. The newest turns whose end and answer a read returns:
 */
export const CLAUDE_TURN_RESULTS = 8;
export const claudeNativeSessionIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Claude Code's live per-process session status; `shell` is idle with background shells still running (2.1.303: `idle && shells ? "shell"`). */
export type ClaudeSessionStatus = "busy" | "shell" | "waiting" | "idle";

export interface ClaudeNativeTurns {
  nativeSessionId: string;
  /** A turn is running. A finished turn whose background shells run on ("shell") takes prompts, so it is not busy. */
  busy: boolean;
  status: ClaudeSessionStatus | null;
  /** What a waiting session needs from the user, e.g. "permission prompt". */
  waitingFor: string | null;
  statusUpdatedAt: string | null;
  modelId: string | null;
  reasoningEffort: string | null;
  /** Claude's saved session title: a /rename title, else its own AI title. */
  title: string | null;
  /** The title came from /rename rather than Claude's automatic AI title. */
  titleManual: boolean;
  /** The latest answer broke on a transient server or connection error ("API Error: Connection lost"). */
  apiError: boolean;
  /** The latest answer is the account's usage limit (429 rate_limit) and when it resets; absent from readers older than 2026-10-20. */
  rateLimit?: { at: string | null; resetsAt: string | null; paceHold?: boolean } | null;
  poolHold?: { taskId: string; startedAt: string; stoppedAt: string; resetsAt: string | null } | null;
  /** The latest turn ended on Space Gateway's pace hold (429 PACE_CAP): it did not run, and waits for the pace day's opening (plan clipboard:DotwYXVD2N3n). */
  paceHold?: { taskId: string; at: string | null; resumesAt: string } | null;
  /** Claude's last answer text from the transcript (its newest characters), null before the first one. */
  lastAnswer: string | null;
  tasks: NativeTaskExecution[];
  /** The newest turns' ends and final answers (managed plan stages read their results here); absent from readers older than 2026-10-21. */
  turnResults?: ClaudeTurnResult[];
  /** The newest /model pick after the last answer (`model` is the family, e.g. "haiku"; `effort` null when unknown); null once an
   * answer follows it; absent from readers older than 2026-10-21. */
  modelPick?: ClaudeModelPick | null;
  /** The newest answer's whole request input (fresh + cache read + cache write), null after a compaction; absent from readers older than 2026-11-30. */
  contextTokens?: number | null;
}

/** Space Gateway's pace hold answer (429 PACE_CAP) and the pace day's opening it names. */
export const CLAUDE_PACE_HOLD = /Space Gateway is holding background work[\s\S]*?resumes at (\d{4}-\d\d-\d\d) (\d\d:\d\d) UTC/;

export interface ClaudeModelPick { model: string | null; effort: string | null }

export interface ClaudeTurnResult {
  taskId: string;
  /** How the transcript closed the turn: turn_duration, an interrupt or the next prompt; null while open or when only the idle session closes it. */
  ended: "COMPLETED" | "INTERRUPTED" | null;
  /** The turn's last answer text (its newest characters). */
  answer: string | null;
  apiError: "rate_limit" | "server_error" | null;
  resetsAt: string | null;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function text(value: unknown): string | null { return typeof value === "string" && value ? value : null; }
function time(value: unknown): string | null {
  const ms = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function promptText(entry: Record<string, unknown>): string | null {
  const content = record(entry.message).content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return null;
  const parts = content.map(record);
  if (parts.some((part) => part.type === "tool_result")) return null;
  const textParts = parts.filter((part) => part.type === "text").map((part) => text(part.text) ?? "");
  return textParts.length ? textParts.join("\n") : null;
}

type ClaudeLiveStatus = "nativeSessionId" | "busy" | "status" | "waitingFor" | "statusUpdatedAt";

export function claudeTaskTimeline(lines: Iterable<string>, busy: boolean, observedAt: string): Omit<ClaudeNativeTurns, ClaudeLiveStatus> {
  const tasks: NativeTaskExecution[] = [];
  let open: NativeTaskExecution | null = null;
  let lastActivityAt: string | null = null;
  let modelId: string | null = null;
  let reasoningEffort: string | null = null;
  let modelPick: ClaudeModelPick | null = null;
  let aiTitle: string | null = null;
  let customTitle: string | null = null;
  let apiError = false;
  let rateLimit: ClaudeNativeTurns["rateLimit"] = null;
  // The open turn's latest answer is the gateway's pace hold; a turn it ends did not run, so it is not COMPLETED (operator 6/11, Cleo/Finn).
  let poolHold: ClaudeNativeTurns["poolHold"] = null;
  let openPaceHold: string | null = null;
  let paceHold: ClaudeNativeTurns["paceHold"] = null;
  let lastAnswer: string | null = null;
  let lastAnswerId: string | null = null;
  let contextTokens: number | null = null;
  const results: (ClaudeTurnResult & { answerId: string | null })[] = [];
  const close = (status: "COMPLETED" | "INTERRUPTED", completedAt: string | null, durationMs?: number, ended = true) => {
    if (!open) return;
    if (ended) results.at(-1)!.ended = status;
    // Held: closed by its turn end or only by the idle session (no turn_duration after the refusal); an operator's interrupt stays one.
    const held = openPaceHold && (status === "COMPLETED" || !ended) ? openPaceHold : null;
    open.status = held ? "WAITING_FOR_INPUT" : status;
    paceHold = held ? { taskId: open.taskId, at: completedAt, resumesAt: held } : null;
    openPaceHold = null;
    open.timing.completedAt = completedAt;
    open.timing.durationMs = typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs >= 0
      ? Math.round(durationMs)
      : open.timing.startedAt && completedAt ? Math.max(0, Date.parse(completedAt) - Date.parse(open.timing.startedAt)) : null;
    const lastModel = open.modelsUsed.at(-1);
    if (lastModel && !lastModel.completedAt) lastModel.completedAt = completedAt;
    open = null;
  };
  for (const line of lines) {
    if (!line.trim()) continue;
    let entry: Record<string, unknown>;
    try { entry = record(JSON.parse(line)); } catch { continue; }
    if (entry.isSidechain === true) continue;
    if (entry.type === "ai-title") { aiTitle = text(entry.aiTitle)?.slice(0, 160) ?? aiTitle; continue; }
    if (entry.type === "custom-title") { customTitle = text(entry.customTitle)?.slice(0, 160) ?? customTitle; continue; }
    const at = time(entry.timestamp);
    if (entry.type === "system" && entry.subtype === "turn_duration") {
      close("COMPLETED", at, typeof entry.durationMs === "number" ? entry.durationMs : undefined);
      if (at) lastActivityAt = at;
      continue;
    }
    if (entry.type === "system" && entry.subtype === "compact_boundary") { contextTokens = null; continue; }
    if (entry.type === "assistant") {
      if (at) lastActivityAt = at;
      // Only server errors are worth a retry; rate, session, sign-in and billing limits are not.
      apiError = entry.isApiErrorMessage === true && entry.error === "server_error";
      const resetsAt = record(entry.quotaLimits).resetsAt;
      rateLimit = entry.isApiErrorMessage === true && entry.error === "rate_limit"
        ? { at, resetsAt: typeof resetsAt === "number" && Number.isFinite(resetsAt) ? new Date(resetsAt * 1000).toISOString() : null } : null;
      // One answer may span several records of the same message id (text, tool use, more text).
      const message = record(entry.message);
      const usage = record(message.usage);
      const input = [usage.input_tokens, usage.cache_read_input_tokens, usage.cache_creation_input_tokens].reduce<number>((sum, value) => sum + (typeof value === "number" ? value : 0), 0);
      if (input > 0) contextTokens = input;
      const content = message.content;
      const said = typeof content === "string" ? content : Array.isArray(content)
        ? content.map((block) => record(block)).filter((block) => block.type === "text").map((block) => text(block.text) ?? "").join("\n") : "";
      // Space Gateway's pool 429 names its wait only in words: "… The first one is back in 2h 5m (at 11:10)."
      const wait = rateLimit && !rateLimit.resetsAt && at ? /\bback in (?:(\d+)h)? ?(?:(\d+)m)?/.exec(said) : null;
      if (rateLimit && wait && (wait[1] || wait[2])) rateLimit.resetsAt = new Date(Date.parse(at!) + (Number(wait[1] ?? 0) * 60 + Number(wait[2] ?? 0)) * 60_000).toISOString();
      // Its pace hold names the pace day's opening: "Space Gateway is holding background work … background work resumes at 2026-11-06 21:00 UTC."
      poolHold = rateLimit && at && open?.timing.startedAt && /\b(?:All \d+ Claude accounts in Space Gateway reached their|The Claude account in Space Gateway reached its) usage limit\./.test(said)
        ? { taskId: open.taskId, startedAt: open.timing.startedAt, stoppedAt: at, resetsAt: rateLimit.resetsAt } : null;
      const pace = rateLimit ? CLAUDE_PACE_HOLD.exec(said) : null;
      if (rateLimit && pace) Object.assign(rateLimit, { resetsAt: `${pace[1]}T${pace[2]}:00.000Z`, paceHold: true });
      if (open) openPaceHold = pace ? `${pace[1]}T${pace[2]}:00.000Z` : said.trim() || entry.isApiErrorMessage === true ? null : openPaceHold;
      if (said.trim() && entry.isApiErrorMessage !== true) {
        const id = text(message.id);
        lastAnswer = id && id === lastAnswerId && lastAnswer ? `${lastAnswer}\n${said}` : said;
        lastAnswerId = id;
        const turn = open ? results.at(-1)! : null;
        if (turn) {
          turn.answer = id && id === turn.answerId && turn.answer ? `${turn.answer}\n${said}` : said;
          turn.answerId = id;
        }
      }
      if (open) {
        const turn = results.at(-1)!;
        turn.apiError = entry.isApiErrorMessage === true && (entry.error === "rate_limit" || entry.error === "server_error") ? entry.error : null;
        turn.resetsAt = rateLimit?.resetsAt ?? null;
      }
      const model = text(message.model);
      if (!model || model === "<synthetic>") continue;
      const effort = text(entry.effort);
      modelId = model;
      reasoningEffort = effort;
      modelPick = null;
      if (!open) continue;
      const lastModel = open.modelsUsed.at(-1);
      if (lastModel?.modelId === model && lastModel.reasoningEffort === effort) continue;
      if (lastModel && !lastModel.completedAt) lastModel.completedAt = at;
      open.modelsUsed.push({ providerId: "anthropic", modelId: model, reasoningEffort: effort, turnId: open.taskId,
        startedAt: at, completedAt: null, source: "NATIVE" });
      continue;
    }
    if (entry.type !== "user" || entry.isMeta === true) continue;
    // Auto-compaction inside a turn writes its summary as a user record of that same turn (same turnPosition).
    if (entry.isCompactSummary === true && open) {
      if (at) lastActivityAt = at;
      continue;
    }
    const prompt = promptText(entry);
    if (prompt === null) {
      if (at && open) lastActivityAt = at;
      continue;
    }
    const trimmed = prompt.trimStart();
    if (trimmed.startsWith("[Request interrupted by user")) {
      poolHold = null;
      close("INTERRUPTED", at ?? lastActivityAt);
      continue;
    }
    if (/^<(?:command-|local-command-|bash-)/.test(trimmed)) {
      poolHold = null;
      // "Set model to `Haiku 5.5` for this session only with `low` effort"; picking the current model and effort again names no effort.
      if (trimmed.startsWith("<local-command-stdout>Set model to ")) {
        const family = (value: string | null | undefined) => value?.toLowerCase().match(/\b(opus|sonnet|haiku|fable)\b/)?.[1] ?? null;
        const before: ClaudeModelPick = modelPick ?? { model: family(modelId), effort: reasoningEffort };
        const model = family(trimmed.split("</local-command-stdout>")[0]);
        const effort = trimmed.match(/\bwith `?(low|medium|high|xhigh|max)`? effort\b/)?.[1] ?? null;
        modelPick = { model, effort: effort ?? (model !== null && model === before.model ? before.effort : null) };
      }
      continue;
    }
    // A prompt arriving while a turn is still open means that turn ended without
    // a turn_duration record (killed or crashed CLI).
    close("INTERRUPTED", lastActivityAt ?? at);
    apiError = false;
    rateLimit = null;
    poolHold = null;
    paceHold = null;
    open = {
      taskId: text(entry.promptId) ?? text(entry.uuid) ?? `claude-turn-${tasks.length + 1}`,
      title: (trimmed.startsWith("<task-notification>") ? "Background task notification" : prompt).slice(0, 2000),
      status: "RUNNING",
      timing: { startedAt: at, completedAt: null, durationMs: null, source: "NATIVE", observedAt },
      modelsUsed: []
    };
    tasks.push(open);
    results.push({ taskId: open.taskId, ended: null, answer: null, answerId: null, apiError: null, resetsAt: null });
    if (at) lastActivityAt = at;
  }
  if (open && !busy) close("INTERRUPTED", lastActivityAt, undefined, false);
  for (const task of tasks) task.timing.observedAt = observedAt;
  const turnResults = results.slice(-CLAUDE_TURN_RESULTS).map(turn => { const result: ClaudeTurnResult & { answerId?: string | null } = { ...turn }; delete result.answerId; return result; });
  return { tasks: tasks.slice(-256), modelId, reasoningEffort, title: customTitle ?? aiTitle, titleManual: customTitle !== null, apiError, rateLimit, poolHold, paceHold, lastAnswer, turnResults, modelPick, contextTokens };
}

/**
 * Each transcript's timeline with the size, mtime and busy flag it was read at: the `--serve` reader reads every Claude pane at least
 * every 30 s, and an unchanged transcript gives the same timeline, so it is not read and parsed again (CPU plan 4.5). Memory: a
 * transcript not read for 10 minutes is dropped (its pane closed or is no longer polled) and read whole again at its next read.
 */
const timelines = new Map<string, { key: string; readAt: number; timeline: Omit<ClaudeNativeTurns, ClaudeLiveStatus> }>();

async function readTimeline(path: string, busy: boolean, now: Date): Promise<Omit<ClaudeNativeTurns, ClaudeLiveStatus>> {
  for (const [known, entry] of timelines) if (now.getTime() - entry.readAt > 600_000) timelines.delete(known);
  const observedAt = now.toISOString();
  const handle = await open(path, "r");
  try {
    const { size, mtimeMs } = await handle.stat();
    const key = `${size}|${mtimeMs}|${busy}`;
    let cached = timelines.get(path);
    if (cached?.key !== key) {
      const start = Math.max(0, size - CLAUDE_TRANSCRIPT_TAIL_BYTES);
      const buffer = Buffer.alloc(size - start);
      await handle.read(buffer, 0, buffer.length, start);
      const lines = buffer.toString("utf8").split("\n");
      cached = { key, readAt: 0, timeline: claudeTaskTimeline(start > 0 ? lines.slice(1) : lines, busy, observedAt) };
      timelines.set(path, cached);
    }
    cached.readAt = now.getTime();
    // Only each task's observedAt differs from the read the timeline came from.
    return { ...cached.timeline, tasks: cached.timeline.tasks.map((task) => ({ ...task, timing: { ...task.timing, observedAt } })) };
  } finally {
    await handle.close();
  }
}

async function procStat(procRoot: string, pid: number): Promise<{ ppid: number; startTime: string } | null> {
  const stat = await readFile(join(procRoot, String(pid), "stat"), "utf8").catch(() => "");
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  const ppid = Number(fields[1]);
  return Number.isSafeInteger(ppid) && fields[19] ? { ppid, startTime: fields[19] } : null;
}

function claudeSessionStatus(value: unknown): ClaudeSessionStatus | null {
  return value === "busy" || value === "shell" || value === "waiting" || value === "idle" ? value : null;
}

export function claudeProjectDirName(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, "-");
}

/**
 * Bind a Space CLI session to its live Claude Code process: the per-process
 * session record names a PID; the PID must descend from the pane host's root
 * process, still have the recorded start time, and carry this pane/session's
 * Space identity in its environment. Only then is its transcript read.
 */
export async function readClaudeNativeTurns(
  input: { paneId: string; sessionId: string; rootPid: number | null },
  options: { procRoot?: string; configDir?: string; now?: () => Date } = {}
): Promise<ClaudeNativeTurns | null> {
  if (!input.rootPid) return null;
  const procRoot = options.procRoot ?? "/proc";
  const configDir = options.configDir ?? CLAUDE_SPACE_CONFIG_DIR;
  const names = (await readdir(join(configDir, "sessions")).catch(() => [] as string[]))
    .filter((name) => /^[1-9][0-9]{0,9}\.json$/.test(name)).slice(0, 512);
  for (const name of names) {
    const pid = Number(name.slice(0, -5));
    const session = record(JSON.parse(await readFile(join(configDir, "sessions", name), "utf8").catch(() => "null")));
    const nativeSessionId = text(session.sessionId);
    const cwd = text(session.cwd);
    if (session.pid !== pid || !nativeSessionId || !claudeNativeSessionIdPattern.test(nativeSessionId) || !cwd) continue;
    const stat = await procStat(procRoot, pid);
    if (!stat || String(session.procStart ?? "") !== stat.startTime) continue;
    let ancestor = stat.ppid;
    for (let depth = 0; ancestor !== input.rootPid && ancestor > 1 && depth < 8; depth++) {
      ancestor = (await procStat(procRoot, ancestor))?.ppid ?? 0;
    }
    if (pid !== input.rootPid && ancestor !== input.rootPid) continue;
    const environ = (await readFile(join(procRoot, String(pid), "environ"), "utf8").catch(() => "")).split("\0");
    if (!environ.includes(`SPACE_CLI_SESSION_ID=${input.sessionId}`) || !environ.includes(`SPACE_PANE_ID=${input.paneId}`)) continue;
    const status = claudeSessionStatus(session.status);
    const busy = status === "busy";
    const now = options.now?.() ?? new Date();
    const projects = join(configDir, "projects");
    let timeline = await readTimeline(join(projects, claudeProjectDirName(cwd), `${nativeSessionId}.jsonl`), busy, now).catch(() => null);
    if (!timeline) {
      for (const dir of (await readdir(projects).catch(() => [] as string[])).slice(0, 2048)) {
        timeline = await readTimeline(join(projects, dir, `${nativeSessionId}.jsonl`), busy, now).catch(() => null);
        if (timeline) break;
      }
    }
    timeline ??= claudeTaskTimeline([], busy, now.toISOString());
    const waitingFor = status === "waiting" ? text(session.waitingFor)?.replace(/\s+/g, " ").trim().slice(0, 80) || null : null;
    const statusUpdatedAt = typeof session.statusUpdatedAt === "number" && Number.isFinite(session.statusUpdatedAt) && session.statusUpdatedAt > 0
      ? new Date(session.statusUpdatedAt).toISOString() : null;
    return { nativeSessionId, busy, status, waitingFor, statusUpdatedAt, ...timeline };
  }
  return null;
}

export function validClaudeTurnReadIdentity(input: { paneId: string; sessionId: string; rootPid: number | null }): boolean {
  return /^pane:[A-Za-z0-9_-]{6,80}$/.test(input.paneId) && /^cli_session:[A-Za-z0-9_-]{6,80}$/.test(input.sessionId) &&
    Number.isSafeInteger(input.rootPid) && input.rootPid! > 1 && input.rootPid! < 2 ** 31;
}

// Reads go to Claude's private files through the sudo launcher; badge, dashboard and task-registry
// polls of the same pane share one read (see native-read-cache.ts). An idle pane is
// read every 30 s (6 s spawned ~11,700 launchers an hour for 34 panes, 2026-10-24);
// the operator's Enter expires it at once, and Space's own typing reads `fresh`.
const claudeNativeTurnsCache = createNativeReadCache<ClaudeNativeTurns>({
  busyTtlMs: 3_000,
  idleTtlMs: 30_000,
  isBusy: (turns) => turns.busy || turns.status === "waiting"
});

// One long-lived launcher reader serves the reads (34 Claude panes spawned ~6,600 sudo launchers an hour
// with the 30 s idle cache, 2026-10-24); the one-shot launcher read stays the fallback.
const claudeNativeTurnsServer = createNativeReadServer<ClaudeNativeTurns>({
  command: `${SPACE_INSTALL_ROOT}/bin/claude-vscode-parity`,
  args: ["native-turns", "--serve"]
});

/** The launcher's `native-turns --serve` (see `serveNativeReads`), with the one-shot read's validation and reader. */
export function serveClaudeNativeTurns(
  input: NodeJS.ReadableStream,
  output: NodeJS.WritableStream,
  read: typeof readClaudeNativeTurns = readClaudeNativeTurns
): Promise<void> {
  return serveNativeReads(input, output, validClaudeTurnReadIdentity, read);
}

/** A submitted prompt may start a turn: the pane's next read goes to the launcher. */
export function expireClaudeNativeTurns(paneId: string): void {
  claudeNativeTurnsCache.expire(`${paneId}|`);
}

/** Fixed launcher read adapter; Claude's private session and transcript files keep their permissions.
 * Pass `fresh` where a just-finished state matters (resume, delivery checks, Room Agent inspections). */
export async function loadClaudeNativeTurns(
  input: { paneId: string; sessionId: string; rootPid: number | null },
  { fresh = false }: { fresh?: boolean } = {}
): Promise<ClaudeNativeTurns | null> {
  if (!validClaudeTurnReadIdentity(input)) return null;
  return claudeNativeTurnsCache.read(`${input.paneId}|${input.sessionId}|${input.rootPid}`, async () => {
    const served = await claudeNativeTurnsServer.read({ paneId: input.paneId, sessionId: input.sessionId, rootPid: input.rootPid });
    if (served !== undefined) return served;
    try {
      const { stdout } = await promisify(execFile)(`${SPACE_INSTALL_ROOT}/bin/claude-vscode-parity`,
        ["native-turns", input.paneId, input.sessionId, String(input.rootPid)],
        { timeout: 3000, maxBuffer: 8_388_608, env: { PATH: "/usr/bin:/bin" } });
      return JSON.parse(stdout) as ClaudeNativeTurns | null;
    } catch { return null; }
  }, { fresh });
}

/**
 * Claude names its conversation only inside the live process. Record it on the task revision
 * so host-loss restore, reopen and task history resume it exactly after the process is gone.
 * Only a session with a written turn has a transcript that `claude --resume` can open.
 */
export function createClaudeNativeRefRecorder(store: Pick<SpaceStore, "getCliTaskRevision" | "updateCliTaskRevision">) {
  const recorded = new Set<string>();
  return async (session: Pick<PaneCliSession, "cliTaskRevisionId">, native: Pick<ClaudeNativeTurns, "nativeSessionId" | "tasks">): Promise<void> => {
    if (!native.tasks.length || !session.cliTaskRevisionId) return;
    const key = `${session.cliTaskRevisionId}|${native.nativeSessionId}`;
    if (recorded.has(key)) return;
    const revision = await store.getCliTaskRevision(session.cliTaskRevisionId);
    if (revision && revision.nativeTaskRef !== native.nativeSessionId) {
      await store.updateCliTaskRevision(revision.revisionId, { nativeTaskRef: native.nativeSessionId }, "trace:claude-native-ref");
    }
    if (recorded.size >= 4_096) recorded.clear();
    recorded.add(key);
  };
}
