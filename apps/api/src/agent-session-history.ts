import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import {
  agentSessionHistoryResponseSchema,
  type AgentSessionHistoryItem,
  type AgentSessionInterval,
  type AgentSessionOpener,
  type AgentSessionStatusFilter,
  type CodexHistoryItem
} from "@space/contracts";
import type { CodexParityService } from "./codex-parity.js";
import type { UnifiedCliTask } from "./unified-cli-task-registry.js";
import type { UnifiedCliTaskRegistry } from "./unified-cli-task-registry.js";
import { SPACE_AGENT_HOME } from "@space/contracts";

export interface AgentSessionHistoryListInput {
  page?: number;
  pageSize?: number;
  includeArchived?: boolean;
  q?: string;
  runtimeIds?: string[];
  interval?: AgentSessionInterval;
  status?: AgentSessionStatusFilter;
  /** Only Space CLI sessions in this room (Codex threads carry no room). */
  roomId?: string;
  openedBy?: AgentSessionOpener;
  maxAgeDays?: number | null;
  now?: () => number;
}

export interface AgentSessionHistoryServiceOptions {
  codexParity: CodexParityService;
  unifiedCliTaskRegistry: UnifiedCliTaskRegistry;
  codexHome?: string;
  maxAgeDays?: number | null;
  verifyRolloutExistence?: boolean;
  now?: () => number;
}

function recencyTimestamp(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function rolloutExists(rawPath: string | null | undefined, codexHome: string): boolean {
  if (!rawPath) return false;
  const candidate = isAbsolute(rawPath) ? rawPath : join(codexHome, rawPath);
  try {
    return existsSync(candidate);
  } catch {
    return false;
  }
}

function computeIntervalCutoff(
  interval: AgentSessionInterval | undefined,
  maxAgeDays: number | null | undefined,
  nowMs: number
): number | null {
  const maxRetentionCutoff =
    maxAgeDays !== null && maxAgeDays !== undefined ? nowMs - maxAgeDays * 86_400_000 : null;
  if (!interval || interval === "all") {
    return maxRetentionCutoff;
  }
  if (interval === "today") {
    const startOfToday = new Date(nowMs);
    startOfToday.setHours(0, 0, 0, 0);
    const todayMs = startOfToday.getTime();
    return maxRetentionCutoff !== null ? Math.max(todayMs, maxRetentionCutoff) : todayMs;
  }
  if (interval === "24h") {
    const dayMs = nowMs - 86_400_000;
    return maxRetentionCutoff !== null ? Math.max(dayMs, maxRetentionCutoff) : dayMs;
  }
  if (interval === "3d") {
    const threeDaysMs = nowMs - 3 * 86_400_000;
    return maxRetentionCutoff !== null ? Math.max(threeDaysMs, maxRetentionCutoff) : threeDaysMs;
  }
  return Math.max(nowMs - 7 * 86_400_000, maxRetentionCutoff ?? 0);
}

function mapCodexItem(item: CodexHistoryItem, activeThreadIds: Set<string>): AgentSessionHistoryItem {
  const isActive = Boolean(item.id && activeThreadIds.has(item.id));
  return {
    id: `codex:${item.id}`,
    kind: "codex",
    threadId: item.id,
    taskId: null,
    title: item.title,
    preview: item.preview,
    providerLabel: "Codex",
    model: item.model,
    modelProvider: item.modelProvider,
    cwd: item.cwd,
    source: item.source,
    threadSource: item.threadSource,
    firstUserMessage: item.firstUserMessage,
    archived: item.archived,
    updatedAt: item.updatedAt,
    recencyAt: item.recencyAt,
    status: isActive ? "active" : "completed",
    isCompleted: !isActive,
    roomId: null,
    paneClosed: false,
    openedBy: null
  };
}

function mapCliItem(task: UnifiedCliTask): AgentSessionHistoryItem {
  const isCompleted = task.isCompleted ?? (task.status !== "active");
  return {
    id: `cli:${task.taskId}`,
    kind: "cli",
    threadId: null,
    taskId: task.taskId,
    title: task.title,
    preview: task.preview,
    providerLabel: task.providerLabel,
    model: task.model,
    modelProvider: task.modelProvider,
    cwd: task.cwd,
    source: task.source,
    threadSource: task.threadSource,
    firstUserMessage: task.firstUserMessage,
    archived: task.archived,
    updatedAt: task.updatedAt,
    recencyAt: task.recencyAt,
    status: isCompleted ? "completed" : "active",
    isCompleted,
    roomId: task.roomId ?? null,
    paneClosed: task.paneClosed ?? false,
    openedBy: task.openedBy ?? null
  };
}

export class AgentSessionHistoryService {
  constructor(private readonly options: AgentSessionHistoryServiceOptions) {}

  async list(input: AgentSessionHistoryListInput = {}) {
    const page = input.page ?? 1;
    const pageSize = input.pageSize ?? 50;
    const includeArchived = input.includeArchived ?? false;
    const q = input.q?.trim() || undefined;
    const fetchSize = 100; // both sources page at most 100 rows; the loop below reads every page in the period
    const start = (page - 1) * pageSize;

    const codexHome = this.options.codexHome ?? `${SPACE_AGENT_HOME}/.codex`;
    const nowFn = input.now ?? this.options.now ?? (() => Date.now());
    const nowMs = nowFn();
    const maxAgeDays = input.maxAgeDays !== undefined ? input.maxAgeDays : this.options.maxAgeDays;
    const cutoffMs = computeIntervalCutoff(input.interval, maxAgeDays, nowMs);

    const activeCodexThreadIds =
      typeof this.options.unifiedCliTaskRegistry.listActiveCodexThreadIds === "function"
        ? await this.options.unifiedCliTaskRegistry.listActiveCodexThreadIds()
        : new Set<string>();

    // Filters apply after the merge, so every session in the period is read: stopping at a count hid matches (operator 19/12: 7 of
    // "Closed + Me" in 7 days). Both sources come newest first, so a source stops when it runs out or passes the period's start.
    const passedCutoff = (rows: Array<{ recencyAt?: string | null; updatedAt?: string | null }>) =>
      cutoffMs !== null && rows.length > 0 && recencyTimestamp(rows.at(-1)!.recencyAt ?? rows.at(-1)!.updatedAt) < cutoffMs;
    let codexDone = false;
    let cliDone = false;
    const resumableItems: AgentSessionHistoryItem[] = [];
    for (let round = 1; !codexDone || !cliDone; round += 1) {
      const [codexResponse, cliResponse]: [{ data: CodexHistoryItem[] }, { tasks: UnifiedCliTask[] }] = await Promise.all([
        codexDone ? { data: [] } : this.options.codexParity.listHistory({
          page: round,
          pageSize: fetchSize,
          limit: fetchSize,
          includeArchived,
          dedupeTitles: true,
          q
        }),
        cliDone ? { tasks: [] } : this.options.unifiedCliTaskRegistry.listAllTasks({
          page: round,
          pageSize: fetchSize,
          includeArchived,
          q,
          runtimeIds: input.runtimeIds
        })
      ]);

      const codexCandidateItems = codexResponse.data
        .filter((item) => {
          if (!item.id) return false;
          if (this.options.verifyRolloutExistence && item.rolloutPath) {
            return rolloutExists(item.rolloutPath, codexHome);
          }
          return true;
        })
        .map((item) => mapCodexItem(item, activeCodexThreadIds));

      const claimedThreadIds = await this.options.unifiedCliTaskRegistry.listResumableCodexThreadIds(
        codexCandidateItems
          .map((item) => item.threadId)
          .filter((threadId): threadId is string => Boolean(threadId))
      );

      const validCodexItems = codexCandidateItems.filter(
        (item) => item.threadId && claimedThreadIds.has(item.threadId)
      );

      const validCliItems = cliResponse.tasks
        .filter((task) => Boolean(task.firstUserMessage?.trim() || task.nativeTaskRef))
        .map(mapCliItem);

      resumableItems.push(...validCodexItems, ...validCliItems);

      codexDone ||= codexResponse.data.length < fetchSize || passedCutoff(codexResponse.data);
      cliDone ||= cliResponse.tasks.length < fetchSize || passedCutoff(cliResponse.tasks);
    }

    let filtered = resumableItems;

    // Filter by time cutoff (e.g. max 7 days and interval filter)
    if (cutoffMs !== null) {
      filtered = filtered.filter((item) => {
        const timestamp = recencyTimestamp(item.recencyAt ?? item.updatedAt);
        return timestamp >= cutoffMs;
      });
    }

    // Filter by completion status
    if (input.status && input.status !== "all") {
      filtered = filtered.filter((item) => {
        if (input.status === "completed") return item.isCompleted;
        if (input.status === "active") return !item.isCompleted;
        if (input.status === "closed") return item.paneClosed;
        return true;
      });
    }
    if (input.roomId) filtered = filtered.filter((item) => item.roomId === input.roomId);
    if (input.openedBy) filtered = filtered.filter((item) => item.openedBy === input.openedBy);

    const merged = filtered.sort(
      (left, right) => recencyTimestamp(right.recencyAt) - recencyTimestamp(left.recencyAt)
    );

    return agentSessionHistoryResponseSchema.parse({
      data: merged.slice(start, start + pageSize),
      totalItems: merged.length,
      visibleItems: merged.length,
      checkedAt: new Date(nowMs).toISOString()
    });
  }
}
