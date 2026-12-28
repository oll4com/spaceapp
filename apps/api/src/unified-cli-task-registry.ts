import {
  SpaceNotFoundError,
  redactMemoryText,
  type CliTaskRevisionRecord,
  type PaneCliTaskHistoryRecord,
  type SpaceStore
} from "@space/runtime";
import { CLI_PANE_TYPES, type PaneCliSession, type PaneCliTranscriptChunk } from "@space/contracts";
import { isCopilotPaneMode } from "./room-pane-commands.js";

/** A pane's CLI task with nothing to resume (it never ran a command): Space Control's restart and reopen start a fresh session instead. */
export class CliTaskNotResumableError extends SpaceNotFoundError {}

export interface UnifiedCliTask {
  id: string;
  taskId: string;
  revisionId: string;
  title: string;
  runtimeId: string;
  providerId: string;
  providerLabel: string;
  modelProvider: string;
  preview: string;
  firstUserMessage: string;
  cwd: string | null;
  model: string | null;
  reasoningEffort: string | null;
  updatedAt: string;
  recencyAt: string;
  archived: false;
  source: "space";
  threadSource: string;
  rolloutPath: null;
  status?: "active" | "completed";
  isCompleted?: boolean;
  nativeTaskRef?: string | null;
  roomId?: string;
  paneClosed?: boolean;
  openedBy?: "operator" | "nous" | "copilot";
}

export interface UnifiedCliTaskListResponse {
  tasks: UnifiedCliTask[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ResolvedSpaceCliTask extends UnifiedCliTask {
  revision: CliTaskRevisionRecord;
  session: PaneCliSession;
  transcript: PaneCliTranscriptChunk[];
}

export interface UnifiedCliTaskRegistryOptions {
  resolveNativeTaskRef?: (session: PaneCliSession) => Promise<string | null>;
}

const runtimeProviderLabels: Record<string, string> = {
  "cli:codex": "Codex",
  "cli:claude": "Claude Code",
  "cli:gemini": "Gemini",
  "cli:opencode": "OpenCode",
  "cli:qwen": "Qwen Code",
  "cli:kimi": "Kimi Code",
  "cli:grok": "Grok Build",
  "cli:deepseek": "DeepSeek",
  "cli:cursor": "Cursor",
  "cli:copilot": "GitHub Copilot",
  "cli:hermes": "Hermes Agent"
};

// eslint-disable-next-line no-control-regex -- strips terminal escape sequences, which start with ESC
const ansiEscapePattern = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\|$)|[@-_])/g;

function cleanTaskText(value: string, maxLength: number): string {
  return redactMemoryText(value)
    .replace(ansiEscapePattern, "")
    // eslint-disable-next-line no-control-regex -- replaces control characters on purpose
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")
    .replace(/\r/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, maxLength);
}

function providerLabel(runtimeId: string, providerId: string): string {
  return runtimeProviderLabels[runtimeId] ?? CLI_PANE_TYPES.find((type) => type.id === runtimeId)?.shortLabel ?? providerId;
}

function normalizeTask(record: PaneCliTaskHistoryRecord): UnifiedCliTask {
  const firstUserMessage = cleanTaskText(record.revision.firstUserMessage || record.firstUserMessage, 2_000);
  const preview = cleanTaskText(record.revision.preview || record.preview, 2_000) || firstUserMessage;
  const title = cleanTaskText(record.revision.displayTitle || record.paneTitle, 300) ||
    firstUserMessage.slice(0, 120) ||
    "Space CLI task";
  const isActive = Boolean(record.session?.isActive && record.session?.status === "RUNNING");
  return {
    id: record.taskId,
    taskId: record.taskId,
    revisionId: record.revision.revisionId,
    title,
    runtimeId: record.revision.runtimeId,
    providerId: record.revision.providerId,
    providerLabel: providerLabel(record.revision.runtimeId, record.revision.providerId),
    modelProvider: record.revision.providerId,
    preview,
    firstUserMessage,
    cwd: record.revision.cwd ?? record.session.cwd,
    model: record.revision.modelId,
    reasoningEffort: record.revision.reasoningEffort,
    updatedAt: record.revision.updatedAt,
    recencyAt: record.recencyAt,
    archived: false,
    source: "space",
    threadSource: record.revision.runtimeId,
    rolloutPath: null,
    nativeTaskRef: record.revision.nativeTaskRef ?? null,
    status: isActive ? "active" : "completed",
    isCompleted: !isActive,
    roomId: record.session.roomId,
    paneClosed: record.paneClosed,
    // shortcut: anything not opened by Nous or a copilot counts as the operator's (scheduled-task and MCP opens too); record the opener at pane creation if that matters.
    openedBy: record.openedByNous ? "nous" : isCopilotPaneMode(record.paneMode) || record.engineerWorker ? "copilot" : "operator"
  };
}

export class UnifiedCliTaskRegistry {
  constructor(
    private readonly store: SpaceStore,
    private readonly options: UnifiedCliTaskRegistryOptions = {}
  ) {}

  async findLatestTaskForPane(paneId: string, runtimeIds?: string[]): Promise<UnifiedCliTask | null> {
    const sessions = await this.store.listPaneCliSessions(paneId);
    for (const session of sessions) {
      if (session.purpose !== "NORMAL") continue;
      try {
        const task = await this.getTask(session.cliTaskId ?? session.sessionId, runtimeIds);
        if (task.session.paneId === paneId) return task;
      } catch (error) {
        if (!(error instanceof SpaceNotFoundError)) throw error;
      }
    }
    return null;
  }

  async listAllTasks(options?: {
    page?: number;
    pageSize?: number;
    includeArchived?: boolean;
    q?: string;
    runtimeIds?: string[];
  }): Promise<UnifiedCliTaskListResponse> {
    const page = options?.page ?? 1;
    const pageSize = options?.pageSize ?? 50;
    const result = await this.store.listPaneCliTaskHistory({
      page,
      pageSize,
      query: options?.q,
      runtimeIds: options?.runtimeIds
    });
    const tasks = result.items
      .map(normalizeTask)
      .filter((task) => Boolean(task.firstUserMessage.trim() || task.nativeTaskRef));
    return {
      tasks,
      total: result.total,
      page,
      pageSize
    };
  }

  async listResumableCodexThreadIds(codexThreadIds: string[]): Promise<Set<string>> {
    return this.store.listResumablePaneCliCodexThreadIds(codexThreadIds);
  }

  async listActiveCodexThreadIds(): Promise<Set<string>> {
    const ids = await this.store.listActiveManagedCodexThreadIds();
    return new Set(ids);
  }

  async getTask(taskIdOrLegacyThreadId: string, runtimeIds?: string[]): Promise<ResolvedSpaceCliTask> {
    const legacySession =
      (await this.store.getPaneCliSession(taskIdOrLegacyThreadId)) ??
      (await this.store.getLatestPaneCliSessionByCodexThreadId(taskIdOrLegacyThreadId));
    const logicalTask =
      (await this.store.getCliTask(taskIdOrLegacyThreadId)) ??
      (legacySession?.cliTaskId ? await this.store.getCliTask(legacySession.cliTaskId) : null);
    let revision = logicalTask?.currentRevisionId
      ? await this.store.getCliTaskRevision(logicalTask.currentRevisionId)
      : null;
    const session = revision?.latestSpaceSessionId
      ? await this.store.getPaneCliSession(revision.latestSpaceSessionId)
      : legacySession;
    if (!session || (runtimeIds && !runtimeIds.includes(revision?.runtimeId ?? session.runtimeId))) {
      throw new SpaceNotFoundError(`Space CLI task ${taskIdOrLegacyThreadId} was not found.`);
    }
    if (session.purpose !== "NORMAL") {
      throw new SpaceNotFoundError(`Space CLI task ${taskIdOrLegacyThreadId} was not found.`);
    }
    let nativeTaskRef = revision?.nativeTaskRef ?? session.codexThreadId;
    if (!nativeTaskRef && this.options.resolveNativeTaskRef) {
      nativeTaskRef = await this.options.resolveNativeTaskRef(session);
      if (nativeTaskRef && revision) {
        revision = await this.store.updateCliTaskRevision(
          revision.revisionId,
          { nativeTaskRef },
          "trace:cli-task-native-ref-recovery"
        );
      }
    }
    const [pane, transcript] = await Promise.all([
      this.store.getPane(session.paneId),
      this.store.listPaneCliTranscriptChunks(session.sessionId)
    ]);
    // The revision keeps the task's first input for good; the transcript keeps a session's newest 200 chunks only, whose
    // first input after a long turn is the stop's Escape or /quit (ADAPTER-013, OMP's retry spinner on dev 4/11).
    const firstUserMessage = [revision?.firstUserMessage, ...transcript.filter((chunk) => chunk.stream === "stdin").map((chunk) => chunk.content)]
      .map((text) => cleanTaskText(text ?? "", 2_000)).find(Boolean) ?? "";
    if (!firstUserMessage && !nativeTaskRef) {
      throw new CliTaskNotResumableError(`Space CLI task ${taskIdOrLegacyThreadId} has no resumable transcript.`);
    }
    const preview = [...transcript]
      .reverse()
      .find((chunk) => (chunk.stream === "stdout" || chunk.stream === "stderr") && chunk.content.trim())
      ?.content ?? revision?.preview ?? firstUserMessage;
    const resolvedRevision: CliTaskRevisionRecord = revision ?? {
      revisionId: session.cliTaskRevisionId ?? session.sessionId,
      taskId: session.cliTaskId ?? session.sessionId,
      runtimeId: session.runtimeId,
      providerId: session.providerId,
      agentId: session.agentId,
      nativeTaskRef,
      sourceRevisionId: null,
      latestSpaceSessionId: session.sessionId,
      displayTitle: pane.title,
      firstUserMessage,
      preview,
      cwd: session.cwd,
      modelId: session.modelId,
      reasoningEffort: session.reasoningEffort,
      createdAt: session.startedAt,
      updatedAt: session.updatedAt
    };
    const record: PaneCliTaskHistoryRecord = {
      taskId: logicalTask?.taskId ?? session.cliTaskId ?? session.sessionId,
      revision: resolvedRevision,
      session,
      paneTitle: pane.title,
      paneMode: pane.mode,
      paneClosed: pane.isClosed,
      engineerWorker: pane.engineerCopilotMetadata?.role === "WORKER",
      openedByNous: false, // one-task lookup for resume; only the history list reads the opener
      firstUserMessage,
      preview,
      recencyAt: transcript.at(-1)?.createdAt ?? session.updatedAt
    };
    return { ...normalizeTask(record), revision: resolvedRevision, session, transcript };
  }
}
