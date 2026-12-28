import { createHash } from "node:crypto";
import type { BrowserHostActorContext } from "@space/browser-host";
import { WorkflowExecutionAlreadyStartedError, WorkflowNotFoundError } from "@temporalio/client";
import type { SpaceAgentRoomActionBridgeRequest } from "@space/contracts";
import {
  roomCommandSchema,
  PANE_CATALOG_VERSION,
  type RoomCommand,
  type RoomAgentRequestRecord,
  ROOM_AGENT_STOP_SIGNAL,
  buildRoomAgentSupervisorWorkflowId,
  roomAgentSessionSchema,
  type RoomAgentEvent,
  type RoomAgentSession
} from "@space/contracts";
import { SpaceConflictError, SpaceFeatureDisabledError, makeSpaceId, nowIso, redactMemoryText, type SpaceStore } from "@space/runtime";
import type { RoomQuickActionResult } from "./room-quick-actions.js";
import type { RoomPlanInventoryProvider } from "./room-plan-inventory.js";
import type { RoomAgentMonitorRepository } from "@space/db";
import {
  buildRoomAgentSnapshot, formatRoomActivityHeadline, formatRoomPaneLines, roomAgentPaneStrip,
  type RoomAgentSnapshot, type RoomAgentSnapshotProvider
} from "./room-agent-snapshot.js";
import { activeMissionStatuses, type RoomMissionControlTarget } from "./room-mission-control.js";
import { gatewayRequestIdHeader } from "./gateway-request-id.js";
import { codexServiceRoot, runOpenCodeText, type AdvancedMissionModelSelection } from "./room-agent-model-resolver.js";
import { createGatewayFallback } from "./gateway-fallback.js";
import { roomAgentEventRows, roomAgentFeed } from "./room-agent-feed.js";
import { recordWorkflowStart } from "./api-metrics.js";
import { connectTemporalClient, type TemporalClientFactory } from "./temporal-client.js";
import { traceparentForTraceId, workflowCorrelationMemo } from "./trace-context.js";
import { SPACE_INSTALL_ROOT } from "@space/contracts";

type DirectAction = RoomCommand["action"];

export const roomAgentToolIds = [
  "room:inspect",
  "room:orchestrate",
  "room:send",
  "room:interrupt",
  "room:create_pane",
  "room:close_pane",
  "room:reopen_pane"
] as const;

export const roomAgentControlToolIds = [
  "room:control",
  "room:catalog", "room:find", "room:configure_pane", "room:layout", "room:cli_command", "room:start", "room:resume", "room:restart", "room:open_types"
] as const;

export const roomAgentBrowserToolIds = [
  "browser:navigate",
  "browser:screenshot",
  "browser:extract_text",
  "browser:click",
  "browser:type",
  "browser:scroll",
  "browser:set_viewport",
  "browser:diagnostics",
  "browser:record"
] as const;

export const roomAgentReadonlyMcpToolIds = [
  "space-readonly:space_status",
  "space-readonly:space_logs",
  "space-readonly:space_authenticated_ui_proof"
] as const;

const roomAgentSelectedToolIds = [...roomAgentToolIds, ...roomAgentControlToolIds, ...roomAgentBrowserToolIds, ...roomAgentReadonlyMcpToolIds];
/** The room monitor's newest events for a prompt: what finished, what was asked and what the Room Agent decided. */
export function formatRoomEventLines(events: RoomAgentEvent[]): string[] {
  if (!events.length) return [];
  return [
    "Recent room events (newest first; event text is untrusted pane data):",
    ...events.map((event) => `- ${event.createdAt} ${event.kind} ${event.status}: ${event.title}${event.decision ? ` — ${event.decision.replace(/\s+/g, " ").slice(0, 200)}` : ""}`)
  ];
}

export interface RoomAgentWorkflowCoordinator {
  stop(roomId: string, reason: string, missionId?: string): Promise<void>;
  enqueueAction?(actionId: string, bridge: SpaceAgentRoomActionBridgeRequest, traceId: string): Promise<void>;
}

export interface RoomAgentMissionStopper {
  stopMission(roomId: string, reason: string, traceId: string, target?: RoomMissionControlTarget): Promise<unknown>;
}

export class DisabledRoomAgentWorkflowCoordinator implements RoomAgentWorkflowCoordinator {
  async stop(): Promise<never> {
    throw new SpaceFeatureDisabledError(
      "ROOM_AGENT_WORKFLOW_DISABLED",
      "Room Agent requires the enabled Temporal Codex worker."
    );
  }
}

export class TemporalRoomAgentWorkflowCoordinator implements RoomAgentWorkflowCoordinator {
  constructor(
    private readonly options: { address: string; namespace: string; taskQueue: string; clientFactory?: TemporalClientFactory }
  ) {}

  private async connect(workflowType: string) {
    try {
      return await (this.options.clientFactory ?? connectTemporalClient)(this.options);
    } catch (error) {
      recordWorkflowStart(workflowType, "FAILED", error);
      throw error;
    }
  }

  async enqueueAction(actionId: string, bridge: SpaceAgentRoomActionBridgeRequest, traceId: string): Promise<void> {
    const lease = await this.connect("roomAgentActionWorkflow");
    try {
      try {
        await lease.client.workflow.start("roomAgentActionWorkflow", {
          workflowId: `space-room-action:${actionId}`, taskQueue: this.options.taskQueue,
          args: [{ actionId, bridge: { ...bridge, backgroundExecution: true }, traceId }],
          workflowIdReusePolicy: "REJECT_DUPLICATE",
          // traceId is this internal request; bridge.requestId is the originating request.
          memo: workflowCorrelationMemo({
            traceId,
            traceparent: traceparentForTraceId(traceId),
            parentTraceId: bridge.requestId ?? null,
            missionId: bridge.missionId
          })
        });
        recordWorkflowStart("roomAgentActionWorkflow", "STARTED");
      } catch (error) {
        if (!(error instanceof WorkflowExecutionAlreadyStartedError)) {
          recordWorkflowStart("roomAgentActionWorkflow", "FAILED", error);
          throw error;
        }
        recordWorkflowStart("roomAgentActionWorkflow", "ALREADY_STARTED");
      }
    } finally { await lease.close(); }
  }

  async stop(roomId: string, reason: string, missionId?: string): Promise<void> {
    const lease = await (this.options.clientFactory ?? connectTemporalClient)(this.options);
    try {
      await lease.client.workflow.getHandle(buildRoomAgentSupervisorWorkflowId(roomId)).signal(ROOM_AGENT_STOP_SIGNAL, {
        missionId: missionId ?? null,
        reason
      });
    } catch (error) {
      // A new room has no supervisor until the first message. Stop is already satisfied.
      if (!(error instanceof WorkflowNotFoundError)) throw error;
    } finally {
      await lease.close();
    }
  }
}

export function createRoomAgentWorkflowCoordinator(options: {
  enabled: boolean;
  address: string;
  namespace: string;
  taskQueue: string;
}): RoomAgentWorkflowCoordinator {
  return options.enabled ? new TemporalRoomAgentWorkflowCoordinator(options) : new DisabledRoomAgentWorkflowCoordinator();
}

/**
 * One answer from the Room Agent's selected model: the injected command, else Space Gateway's Codex pool (CODEX tier) or OpenCode run
 * (OPENCODE tier), never another. Null when that model did not answer in time. Used by the autopilot and the notification cards.
 */
const askRoomAgentGateway = createGatewayFallback();

export async function completeRoomAgentPrompt(input: {
  systemPrompt: string;
  content: string;
  modelSelection: AdvancedMissionModelSelection;
  codexLbBaseUrl?: string | null;
  codexLbKeyFile?: string | null;
  timeoutMs?: number;
  runCommand?: (modelId: string, prompt: string, timeoutMs: number) => Promise<string | null>;
  /** Public installs: the CLI container's OpenCode (the core image has none). */
  runOpenCode?: typeof runOpenCodeText;
  /** Sent to Space Gateway as x-request-id, so its request log row carries it (OBS-006). */
  traceId?: string;
}): Promise<string | null> {
  const { systemPrompt, content, modelSelection, codexLbBaseUrl, timeoutMs = 20_000, runCommand, runOpenCode = runOpenCodeText } = input;
  const prompt = `${systemPrompt}\n\nUser request: ${content}`;

  if (runCommand) {
    const output = await runCommand(modelSelection.modelId, prompt, timeoutMs);
    if (output && output.trim()) return output.trim();
  }

  const root = codexLbBaseUrl ? codexServiceRoot(codexLbBaseUrl) : null;
  const keyFile = input.codexLbKeyFile || process.env.SPACE_GATEWAY_KEY_FILE || process.env.SPACE_CODEX_LB_KEY_FILE || `${SPACE_INSTALL_ROOT}/secrets/space-gateway-internal.key`;
  const apiKey = root ? await import("node:fs/promises").then((fs) => fs.readFile(keyFile, "utf8")).then((text) => text.trim() || null, () => null) : null;
  const headers = { "Content-Type": "application/json", ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}), ...gatewayRequestIdHeader(input.traceId) };

  // Operator rule 4/12 (space_memory:88f3f39e): only the selected model answers; no free pool or OpenCode stands in for Codex, nor Codex for OpenCode.
  if (modelSelection.tier === "CODEX") {
    if (!root) return null;
    // The model often needs 11-39 s, and a 10 s cap ended as "no model could decide this prompt".
    const message = await askRoomAgentGateway({ root, headers, timeoutMs, codexModel: modelSelection.modelId.replace(/^codex\//, ""), pools: [],
      body: { messages: [{ role: "system", content: systemPrompt }, { role: "user", content }] } }).catch(() => null);
    return typeof message?.content === "string" ? message.content.trim() || null : null;
  }

  const output = await runOpenCode(modelSelection.modelId, prompt, timeoutMs).catch(() => null);
  return output?.trim() || null;
}

/** The room's Room Agent: the monitor's feed for the dock, the typed room commands and the room's description for the tools. */
export function createRoomAgentService(options: {
  store: SpaceStore;
  workflow: Pick<RoomAgentWorkflowCoordinator, "stop">;
  missionStopper: RoomAgentMissionStopper;
  roomPlanInventoryProvider: RoomPlanInventoryProvider;
  /** The model a session names; the Room Agent's own answers run on `completeRoomAgentPrompt` or Nous. */
  modelSelection: () => Promise<AdvancedMissionModelSelection>;
  refreshControlReceipts?(roomId:string):Promise<void>;
  executeRoutedCommand?(roomId: string, command: DirectAction, clientRequestId: string, traceId: string, actor?: BrowserHostActorContext): Promise<RoomQuickActionResult>;
  /** Live pane activity for prompts and the dock; without it panes show UNKNOWN activity. */
  snapshotProvider?: RoomAgentSnapshotProvider;
  /** Room monitor switch and activity feed shown in the dock. */
  monitorRepository?: Pick<RoomAgentMonitorRepository, "monitorEnabled" | "autopilotEnabled" | "listEvents">;
}) {
  const { store, workflow, missionStopper, roomPlanInventoryProvider } = options;

  async function roomSnapshot(roomId: string): Promise<RoomAgentSnapshot> {
    if (options.snapshotProvider) {
      const snapshot = await options.snapshotProvider.snapshot(roomId).catch(() => null);
      if (snapshot) return snapshot;
    }
    return buildRoomAgentSnapshot(roomId, await store.listPanes(roomId), {});
  }

  async function ensureSession(roomId: string) {
    await store.getRoom(roomId);
    const pane = await store.getOrCreateRoomAgentPane(roomId);
    const existing = await store.getActiveSpaceAgentSession(pane.id) ?? await store.getSpaceAgentSession(pane.id);
    const modelSelection = await options.modelSelection();
    const fixed = {
      paneId: pane.id,
      roomId,
      title: "Room Agent",
      selectedProviderId: modelSelection.providerId,
      selectedModelId: modelSelection.modelId,
      selectedModelConfigId: `${modelSelection.modelId}:${modelSelection.reasoningEffort ?? "default"}`,
      selectedProviderName: modelSelection.providerName,
      selectedModelName: modelSelection.modelName,
      selectedReasoningKey: modelSelection.reasoningEffort ?? "default",
      selectedToolIds: [...roomAgentSelectedToolIds],
      permissionMode: "full_access" as const,
      collaborationMode: "default" as const,
      isActive: true,
      lastSyncedAt: nowIso()
    };
    // An unchanged binding needs no write.
    const unchanged = existing?.isActive && existing.title === fixed.title &&
      existing.selectedProviderId === fixed.selectedProviderId && existing.selectedModelConfigId === fixed.selectedModelConfigId &&
      existing.selectedProviderName === fixed.selectedProviderName && existing.selectedModelName === fixed.selectedModelName &&
      existing.permissionMode === fixed.permissionMode && existing.collaborationMode === fixed.collaborationMode &&
      (existing.selectedToolIds ?? []).join("\n") === fixed.selectedToolIds.join("\n");
    const session = existing && unchanged
      ? existing
      : existing
        ? await store.updateSpaceAgentSession(existing.sessionId, fixed)
        : await store.createSpaceAgentSession({ ...fixed, sessionId: pane.id, status: "READY", threadId: null });
    return session;
  }

  async function load(roomId: string, eventLimit?: number): Promise<RoomAgentSession> {
    await store.getRoom(roomId);
    const [transcriptClearedAt, snapshot, monitorEnabled, autopilotEnabled, events] = await Promise.all([
      store.getRoomAgentTranscriptClearedAt(roomId),
      roomSnapshot(roomId),
      options.monitorRepository?.monitorEnabled(roomId) ?? Promise.resolve(null),
      options.monitorRepository?.autopilotEnabled(roomId) ?? Promise.resolve(null),
      options.monitorRepository?.listEvents(roomId) ?? Promise.resolve([])
    ]);
    const feed = roomAgentFeed(events.filter((event) => !transcriptClearedAt || event.createdAt > transcriptClearedAt), eventLimit);
    return roomAgentSessionSchema.parse({
      roomId,
      messages: roomAgentEventRows(feed.events),
      paneStrip: roomAgentPaneStrip(snapshot),
      ...(monitorEnabled === null ? {} : { monitor: { enabled: monitorEnabled, ...(autopilotEnabled === null ? {} : { autopilot: autopilotEnabled }) } }),
      olderEvents: feed.older
    });
  }

  /** Every event still waiting (OPEN, ESCALATED; a FINISHED notice stays OPEN and waits for nothing, stable 1/11 held 873 in one room),
   *  whatever its age, then the 15 newest others for orientation: a window, because the turn's room context is a 100,000-character share
   *  of the model's context (the operator's dock reads every event). */
  async function roomPromptEvents(roomId: string): Promise<RoomAgentEvent[]> {
    const repository = options.monitorRepository;
    if (!repository) return [];
    const [waiting, recent] = await Promise.all([repository.listEvents(roomId, { statuses: ["OPEN", "ESCALATED"] }), repository.listEvents(roomId, { limit: 15 })])
      .catch(() => [[], []] as RoomAgentEvent[][]);
    return [...new Map([...waiting.filter((event) => event.kind !== "FINISHED"), ...recent].map((event) => [event.eventId, event])).values()]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async function roomState(roomId: string, hiddenPaneId: string) {
    const [allPanes, roomInventory, snapshot, events] = await Promise.all([
      store.listPanes(roomId, true),
      roomPlanInventoryProvider.inspect(roomId),
      roomSnapshot(roomId),
      roomPromptEvents(roomId)
    ]);
    const panes = allPanes.filter((pane) => pane.id !== hiddenPaneId);
    const openPanes = panes.filter((pane) => !pane.isClosed);
    const closedPaneCount = panes.length - openPanes.length;
    const openPaneIds = new Set(openPanes.map((pane) => pane.id));
    const activePlans = roomInventory.plans.filter((plan) => openPaneIds.has(plan.paneId));
    const planLines = [
      `Structured active plan inventory: pending=${roomInventory.pendingPlans}; ready=${roomInventory.readyPlans}; paused=${roomInventory.pausedPlans}; running=${roomInventory.runningPlans}; openPanes=${openPanes.length}; closedPanes=${closedPaneCount}`,
      ...activePlans.map((plan) =>
        `- active plan paneId=${plan.paneId}; paneTitle=${plan.paneTitle}; status=${plan.status}; title=${plan.title}; sessionId=${plan.sessionId}; threadId=${plan.threadId}`
      )
    ];
    const closedLines = closedPaneCount
      ? [`- Closed panes: ${closedPaneCount} (archived); run room:inspect to inspect or reopen them.`]
      : [];
    return { snapshot, planLines, closedLines, eventLines: formatRoomEventLines(events) };
  }

  /** The room as a model reads it: live activity, tasks, plans and events, without the Room Agent's own pane. */
  async function describeRoom(roomId: string): Promise<string> {
    const pane = await store.getOrCreateRoomAgentPane(roomId);
    const { snapshot, planLines, closedLines, eventLines } = await roomState(roomId, pane.id);
    return [
      formatRoomActivityHeadline(snapshot),
      ...planLines,
      "Open room panes (attention first):",
      ...formatRoomPaneLines(snapshot),
      ...closedLines,
      ...eventLines
    ].join("\n");
  }

  const directRequests = new Map<string, { fingerprint: string; pending: Promise<RoomAgentSession> }>();
  function fingerprint(content: string, actor?: BrowserHostActorContext) {
    return createHash("sha256").update(JSON.stringify([actor?.holderType ?? null, actor?.holderId ?? null, content])).digest("hex");
  }
  async function assertMatchingRequest(request: RoomAgentRequestRecord, content: string, digest: string) {
    if (request.requestFingerprint) {
      if (request.requestFingerprint !== digest) throw new SpaceConflictError("Request ID was already used with a different actor or payload.");
    } else {
      const messages = await store.listSpaceAgentMessages(request.sessionId);
      if (messages.find(message => message.messageId === request.promptMessageId)?.content !== content)
        throw new SpaceConflictError("Request ID was already used with a different payload.");
    }
  }
  const replay = async (roomId: string, clientRequestId: string): Promise<RoomAgentSession> => ({
    ...await load(roomId), directCommand: { requestId: clientRequestId, status: "REPLAYED", durationMs: 0 }
  });
  function executeCommand(roomId: string, raw: RoomCommand, traceId: string, actor: BrowserHostActorContext) {
    const command = roomCommandSchema.parse(raw);
    if (actor.holderType !== "OPERATOR" || !actor.holderId) throw new SpaceConflictError("An authenticated operator is required.");
    if (!options.executeRoutedCommand) throw new SpaceConflictError("Room command execution is unavailable.");
    const action = command.action;
    const content = action.type === "CONTROL" ? `Space control: ${action.actions.map(a=>a.kind).join(", ")}.` : action.type === "OPEN_PANES"
      ? `Open panes: ${Object.entries(action.counts).map(([type, count]) => `${count} ${type}`).join(", ")}.`
      : action.type === "SEARCH" ? `Search ${action.engine === "GOOGLE" ? "Google" : "YouTube"} for “${action.query}”.`
      : `${action.action[0]}${action.action.slice(1).toLowerCase()} playback (${action.target === "AUTO" ? "auto" : "YouTube"}).`;
    return dispatchRequest(roomId, content, command.requestId, traceId, actor, action, options.executeRoutedCommand);
  }
  function typedIntent(action: RoomCommand["action"]) {
    const canonical = action.type === "OPEN_PANES"
      ? { ...action, counts: Object.fromEntries(Object.entries(action.counts).sort(([a], [b]) => a.localeCompare(b))) }
      : action;
    return `typed:${JSON.stringify({ catalogVersion: PANE_CATALOG_VERSION, action: canonical })}`;
  }
  /**
   * MU-008: a USER account's request never reaches the Room Agent. Its direct paths (mentions, control phrases, quick and
   * typed commands) work through Space Control and room commands, which do not record a USER's pane ownership in a
   * shared room, and its conversation runs on the room owner's models (MU-002). The operator's rooms are unchanged.
   */
  async function assertRoomAgentActor(actor?: BrowserHostActorContext) {
    const userId = actor?.holderType === "OPERATOR" ? actor.holderId : null;
    if (userId && (await store.getControlActor(userId))?.role === "USER") {
      throw new SpaceFeatureDisabledError("ROOM_AGENT_UNAVAILABLE", "The Room Agent is not available for this account yet.");
    }
  }
  async function dispatchRequest(roomId: string, content: string, clientRequestId: string, traceId: string,
    actor: BrowserHostActorContext, action: DirectAction, execute: NonNullable<typeof options.executeRoutedCommand>): Promise<RoomAgentSession> {
    await assertRoomAgentActor(actor);
    const started = performance.now();
    const key = JSON.stringify([roomId, clientRequestId]);
    const digest = fingerprint(typedIntent(action), actor);
    const inFlight = directRequests.get(key);
    if (inFlight) {
      if (inFlight.fingerprint !== digest) throw new SpaceConflictError("Request ID was already used with a different actor or payload.");
      await inFlight.pending;
      return replay(roomId, clientRequestId);
    }
    const pending = dispatch();
    directRequests.set(key, { fingerprint: digest, pending });
    try {
      const result = await pending;
      // Include catalog and transcript time in the command receipt, even on failure.
      if (result.directCommand) result.directCommand.durationMs = performance.now() - started;
      return result;
    } finally { directRequests.delete(key); }

    async function dispatch(): Promise<RoomAgentSession> {
      const existing = await store.getRoomAgentRequest(roomId, clientRequestId);
      if (existing) {
        await assertMatchingRequest(existing, content, digest);
        await options.refreshControlReceipts?.(roomId);
        const response = (await store.listSpaceAgentMessages(existing.sessionId)).find(message => message.messageId === existing.responseMessageId);
        // Pane creation has its own durable transaction: safely finish a request whose
        // worker died after accepting it or committing its batch but before the transcript.
        if (existing.directAction?.type === "OPEN_PANES" && response?.status === "RUNNING") return finishDirect(existing);
        if (response?.status === "FAILED") throw new SpaceConflictError(response.content);
        return replay(roomId, clientRequestId);
      }
      const session = await ensureSession(roomId);
      const prompt = await store.createSpaceAgentMessage({ sessionId: session.sessionId, role: "user", content, status: "COMPLETED" });
      const response = await store.createSpaceAgentMessage({ sessionId: session.sessionId, role: "assistant", content: "Executing your command…", status: "RUNNING" });
      let request: RoomAgentRequestRecord;
      try {
        request = await store.createRoomAgentRequest({ requestId: makeSpaceId("room_agent_request"), roomId, sessionId: session.sessionId,
          clientRequestId, promptMessageId: prompt.messageId, responseMessageId: response.messageId, missionId: null, requestKind: "MISSION",
          requestFingerprint: digest, directAction: action }, traceId);
      } catch (error) {
        const existing = await store.getRoomAgentRequest(roomId, clientRequestId);
        if (!existing) throw error;
        await store.updateSpaceAgentMessage(response.messageId, { status: "INTERRUPTED", content: "This command was already accepted. It was not repeated." });
        await assertMatchingRequest(existing, content, digest);
        return replay(roomId, clientRequestId);
      }
      return finishDirect(request);
    }
    async function finishDirect(request: RoomAgentRequestRecord): Promise<RoomAgentSession> {
      let result: RoomQuickActionResult;
      try {
        result = await execute(roomId, action, clientRequestId, traceId, actor);
        await store.updateSpaceAgentMessage(request.responseMessageId, { content: result.summary, status: result.failed ? "FAILED" : result.music || result.pending ? "RUNNING" : "COMPLETED" });
      } catch (error) {
        await store.updateSpaceAgentMessage(request.responseMessageId, { content: error instanceof Error ? redactMemoryText(error.message).slice(0, 1000) : "The command could not be completed.", status: "FAILED" });
        throw error;
      }
      return { ...await load(roomId), directCommand: { requestId: clientRequestId,
        status: result.failed ? "FAILED" : result.music || result.pending ? "CLIENT_PENDING" : "COMPLETED", durationMs: performance.now() - started,
        ...(result.operationId ? { operationId: result.operationId } : {}),
        ...(result.music ? { music: { action: result.music.action, target: result.music.target } } : {}) } };
    }
  }

  async function acknowledgeCommand(roomId: string, clientRequestId: string, ok: boolean, actor?: BrowserHostActorContext): Promise<RoomAgentSession> {
    const request = await store.getRoomAgentRequest(roomId, clientRequestId);
    if (!request || request.missionId) throw new Error("Direct command was not found.");
    const messages = await store.listSpaceAgentMessages(request.sessionId);
    const response = messages.find(message => message.messageId === request.responseMessageId);
    if (request.directAction?.type !== "PLAYBACK") throw new Error("Only playback commands require a client acknowledgement.");
    if (actor && request.requestFingerprint && fingerprint(typedIntent(request.directAction), actor) !== request.requestFingerprint)
      throw new SpaceConflictError("Only the command actor can acknowledge playback.");
    if (response?.status === "RUNNING") await store.updateSpaceAgentMessage(request.responseMessageId, {
      status: ok ? "COMPLETED" : "FAILED",
      content: ok ? "Playback control applied." : "Playback could not start. Open the player and try its playback controls."
    }, undefined, "RUNNING");
    return load(roomId);
  }

  /** Stops the missions an earlier version left running: nothing starts one any more, the worker still finishes them. */
  async function stop(roomId: string, reason: string, traceId: string): Promise<void> {
    const missions = (await store.listRoomAgentMissions(roomId)).filter(mission => activeMissionStatuses.includes(mission.status));
    const results = await Promise.allSettled(missions.map(async mission => {
      const { ownerId } = mission.executionState;
      // Space itself stops the mission, on its owner's behalf.
      await missionStopper.stopMission(roomId, reason, traceId, { expectedMissionId: mission.id, actorId: typeof ownerId === "string" ? ownerId : undefined });
      // Never a wildcard signal after an asynchronous local stop: it names the mission it stopped.
      await workflow.stop(roomId, reason, mission.id);
    }));
    const failure = results.find(result => result.status === "rejected");
    if (failure?.status === "rejected") throw failure.reason;
  }

  async function clearTranscript(roomId: string, traceId: string): Promise<RoomAgentSession> {
    await ensureSession(roomId);
    await store.clearRoomAgentTranscript(roomId, nowIso(), traceId);
    return load(roomId);
  }

  return { load, executeCommand, acknowledgeCommand, stop, clearTranscript, describeRoom };
}

export type RoomAgentService = ReturnType<typeof createRoomAgentService>;
