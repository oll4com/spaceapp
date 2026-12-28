import type { FastifyInstance } from "fastify";
import { eventSchema, FREELANCE_CHANNEL_LABELS, makeNeedsYouAsk, type FreelanceChannel, type FreelanceEvent, type FreelanceRun, type Pane } from "@space/contracts";
import { InMemoryFreelanceCopilotRepository, PostgresFreelanceCopilotRepository, type FreelanceCopilotRepository } from "@space/db";
import { makeSpaceId, SpaceConflictError, type SpaceEventBus, type SpaceStore } from "@space/runtime";
import { submitCliPrompt } from "../cli-prompt-submit.js";
import { copilotKickWaitReason, copilotRunEndReason, createCopilotRunKick, type CopilotKickWait } from "../copilot-run-kick.js";
import { startOnNewBrief } from "../pane-work-trigger.js";
import type { RoomPaneObservation } from "../room-pane-control.js";
import type { CliTerminalManager } from "../cli-terminal.js";
import { isClaudeDirectParityRuntime } from "../cli-parity.js";
import type { ConnectorCrypto } from "../dot-connectors.js";
import type { MailboxFactory } from "../job-apply/mailbox.js";
import type { NotificationService } from "../notifications/service.js";
import { raiseNeedsUserSplit } from "../notifications/needs-user-split.js";
import { withStated } from "../notifications/needs-you-gate.js";
import { registerFreelanceCopilotRoutes, type FreelanceCopilotRouteDependencies } from "./routes.js";
import { createFreelanceCopilotScheduler } from "./scheduler.js";
import { isOnlyOpenPane } from "../copilot-only-pane.js";
import { createFreelanceCopilotService, type FreelanceCopilotService, type FreelanceCopilotServiceOptions } from "./service.js";

export interface FreelanceCopilotWiring extends Omit<FreelanceCopilotRouteDependencies, "store" | "kickoff"> {
  store: SpaceStore;
  eventBus: SpaceEventBus;
  databaseUrl: string | null | undefined;
  crypto: ConnectorCrypto;
  mailboxes: MailboxFactory;
  /** Tests pass an in-memory repository; otherwise Postgres when a database is configured. */
  repository?: FreelanceCopilotRepository;
  /** Tests replace the CLI kickoff of a run. */
  kickoff?: (pane: Pane, run: FreelanceRun) => Promise<void>;
  terminal: Pick<CliTerminalManager, "runSerializedTerminalMutation" | "sendInput" | "observeRoomScreenUndimmed" | "ensurePaneControlReady"> & Partial<Pick<CliTerminalManager, "claudeTurnStartedSince">>;
  notifications: Pick<NotificationService, "raise" | "resolve">;
  roomOwner(roomId: string): Promise<string | null>;
  /** The instance job `freelance-copilot-scheduler` (stable; dev opts in). */
  scheduler: boolean;
  /** Reopens a closed pane as its owner (task-schedules' path), so due follow-ups reopen a closed pane (queue item 44); Nous hears of it. */
  reopen?(pane: Pane, owner: string): Promise<unknown>;
  notice?(owner: string, key: string, line: string): Promise<void> | void;
  log: { warn(details: unknown, message: string): void };
  /** The pane's CLI as the Room Agent sees it: a stalled RUNNING run is kicked only at an empty prompt. */
  inspect?(pane: Pane): Promise<RoomPaneObservation>;
  /** Plan clipboard:7L5KyWp3kQsP step 3: the operator's pinned Space Memory entries sharing a question's words. */
  operatorMemory?: FreelanceCopilotServiceOptions["operatorMemory"];
  operatorMessages?: FreelanceCopilotServiceOptions["operatorMessages"];
  read?: FreelanceCopilotServiceOptions["read"];
}

const KICKOFF = (runId: string) => `Freelance Copilot run ${runId} started in this pane. Read the space-freelance-copilot skill (SKILL.md and its references), then loop: call space_freelancecopilot space_freelance_next until it returns done=true (without MCP tools in this session, call them on demand: JSON {"serverId","toolName","arguments"} on stdin to space-capability call --compact); recall memory before writing, ground every claim in PROFILE, CASE_STUDY and FACT memories, send only after space_freelance_send_begin succeeds, report the sent URL with space_freelance_send_done, and call space_freelance_client_ready as soon as a client wants to go ahead.`;

/** Which notification an event raises or resolves: the key pairs a request with the decision that ends it. */
export function freelanceNotificationFor(event: FreelanceEvent): { action: "raise" | "resolve" | "clientReady"; key: string } | null {
  switch (event.type) {
    case "CLIENT_READY": return { action: "clientReady", key: `client-ready:${event.leadId}` };
    case "LEAD_DECIDED": return { action: "resolve", key: `client-ready:${event.leadId}` };
    case "REVIEW_REQUESTED": return { action: "raise", key: `review:${event.messageId}` };
    case "REVIEW_DECIDED": return { action: "resolve", key: `review:${event.messageId}` };
    case "QUESTION": return { action: "raise", key: `question:${String(event.payload.questionId)}` };
    case "ANSWERED": return { action: "resolve", key: `question:${String(event.payload.questionId)}` };
    case "RULE_PROPOSED": return { action: "raise", key: `rule:${String(event.payload.ruleId)}` };
    case "RULE_DECIDED": return { action: "resolve", key: `rule:${String(event.payload.ruleId)}` };
    case "SEND_FAILED": return { action: "raise", key: `failed:${event.messageId}` };
    case "SENDING": return { action: "resolve", key: `failed:${event.messageId}` };
    case "NEEDS_USER": return { action: "raise", key: `event:${event.id}` };
    default: return null;
  }
}

/**
 * The Freelance Copilot pane's backend, kept out of the composition root: its repository, the service whose events
 * reach the room stream and (when a client is ready or the copilot needs the operator) the notification system, the
 * operator routes, the run kickoff typed into the pane's CLI and the scheduler. Returns the service for the bridge.
 */
export function registerFreelanceCopilot(app: FastifyInstance, deps: FreelanceCopilotWiring): FreelanceCopilotService {
  const { store, eventBus, terminal, notifications } = deps;
  const repository = deps.repository ?? (deps.databaseUrl ? PostgresFreelanceCopilotRepository.fromConnectionString(deps.databaseUrl) : new InMemoryFreelanceCopilotRepository());
  app.addHook("onClose", () => repository.dispose());
  const paneOf = (paneId: string) => Promise.resolve(store.getPane(paneId)).catch(() => null);

  async function notify(event: FreelanceEvent): Promise<void> {
    const plan = freelanceNotificationFor(event);
    const pane = plan && event.paneId ? await paneOf(event.paneId) : null;
    if (!plan || !pane || pane.mode !== "FREELANCE_COPILOT") return;
    const owner = await deps.roomOwner(pane.roomId);
    if (!owner) return;
    const dedupeKey = `freelance-copilot:${plan.key}`;
    if (plan.action === "resolve") { await notifications.resolve(owner, dedupeKey, `Freelance Copilot reported ${event.type.toLowerCase().replaceAll("_", " ")}`); return; }
    const settings = service.settingsOf(pane).notifications;
    const clientReady = plan.action === "clientReady";
    if (clientReady ? !settings.clientReady : !settings.needsYou) return;
    if (event.type === "NEEDS_USER") return needsUser(event, pane, owner, dedupeKey, settings.telegram);
    // Needs you as questions (plan clipboard:5AQvaoSR-IZa): the operator answers or decides from the card.
    const decide = (item: "REVIEW" | "RULE" | "CAMPAIGN", itemId: unknown) => itemId ? makeNeedsYouAsk(event.message, { kind: "COPILOT_DECISION", copilot: "FREELANCE", item, itemId: String(itemId) }, ["Approve", "Decline"],
      event.payload.vouched ? "Approve" : null) : null;
    const ask = event.type === "QUESTION" ? makeNeedsYouAsk(String(event.payload.question ?? event.message), { kind: "COPILOT_QUESTION", copilot: "FREELANCE", questionId: String(event.payload.questionId) },
      Array.isArray(event.payload.options) ? event.payload.options.map(String) : [])
      : event.type === "REVIEW_REQUESTED" ? decide("REVIEW", event.messageId) : event.type === "RULE_PROPOSED" ? decide("RULE", event.payload.ruleId) : null;
    await notifications.raise(withStated({ ownerUserId: owner, roomId: pane.roomId, paneId: pane.id, source: "FREELANCE_COPILOT", kind: event.type, severity: "ATTENTION",
      title: clientReady ? `A client wants to go ahead (${pane.title})` : `Freelance Copilot needs you (${pane.title})`,
      body: event.message,
      link: { roomId: pane.roomId, paneId: pane.id, target: event.leadId ? `lead:${event.leadId}` : `event:${event.id}` }, dedupeKey, payload: { eventId: event.id, ...(clientReady ? {} : { asker: pane.title }), ...(ask ? { ask } : {}),
        // R24-2: a review goes to Nous first, and its inbox line carries the message's text.
        ...(event.type === "REVIEW_REQUESTED" && event.messageId ? await repository.getMessage(owner, event.messageId).then((message) => message ? { review: { id: message.id, channel: message.channel, text: message.body } } : {}, () => ({})) : {}) },
      telegram: settings.telegram ? true : null }, event));
  }

  /**
   * Operator 30/11 (nous_msg:0e4208da, card aaa8621a: a weekly Fiverr stats report reached them as a question they could not answer): a NEEDS_USER
   * card asks only its ask, titled by it; the agent's details go beside it as an INFO report (no answer box), and without an ask only that report goes.
   */
  async function needsUser(event: FreelanceEvent, pane: Pane, owner: string, dedupeKey: string, telegram: boolean): Promise<void> {
    const ask = typeof event.payload.ask === "string" && event.payload.ask.trim() ? event.payload.ask.trim() : null;
    await raiseNeedsUserSplit((input) => notifications.raise(withStated(input, event)), { ownerUserId: owner, roomId: pane.roomId, paneId: pane.id, source: "FREELANCE_COPILOT",
      link: { roomId: pane.roomId, paneId: pane.id, target: event.leadId ? `lead:${event.leadId}` : `event:${event.id}` }, paneTitle: pane.title, eventId: event.id, message: event.message, dedupeKey, telegram,
      ask: ask ? makeNeedsYouAsk(ask, { kind: "NOUS" }, Array.isArray(event.payload.options) ? event.payload.options.map(String) : [], typeof event.payload.recommended === "string" ? event.payload.recommended : null) : null,
      checked: [typeof event.payload.channel === "string" ? `Account page: ${FREELANCE_CHANNEL_LABELS[event.payload.channel as FreelanceChannel] ?? event.payload.channel} (${String(event.payload.status ?? "checked")}), opened by ${pane.title}` : event.leadId ? `Lead: ${event.leadId}, read by ${pane.title}` : `Pipeline: ${pane.title}'s leads and runs`,
        `Rules and settings: nothing ${pane.title} may do alone settles it`] });
  }

  const paneRooms = new Map<string, string>();
  const service = createFreelanceCopilotService({
    repository, read: deps.read, crypto: deps.crypto, mailboxes: deps.mailboxes, operatorMemory: deps.operatorMemory, operatorMessages: deps.operatorMessages, notice: deps.notice,
    // Without the scheduler (dev, unless opted in) nothing starts the pane.
    onlyAgent: async (owner, pane) => deps.scheduler && await hasAgent(pane) && isOnlyOpenPane(store, owner, pane),
    onEvent: (event) => {
      void (async () => {
        if (!event.paneId) return;
        let roomId = paneRooms.get(event.paneId) ?? null;
        if (!roomId) {
          roomId = (await paneOf(event.paneId))?.roomId ?? null;
          if (roomId) paneRooms.set(event.paneId, roomId);
        }
        if (!roomId) return;
        eventBus.publish(eventSchema.parse({
          id: makeSpaceId("event"), roomId, paneId: event.paneId, turnId: null, workflowId: null, traceId: `freelance-copilot:${event.id}`,
          type: "FREELANCE_COPILOT_UPDATED", message: event.message, payload: { eventId: event.id, type: event.type, leadId: event.leadId, messageId: event.messageId }, createdAt: event.createdAt
        }));
        await notify(event);
      })().catch((error: unknown) => deps.log.warn({ err: error }, "Freelance Copilot event listener failed"));
    }
  });
  // The run's kickoff goes through the pane CLI input path Room Agent uses (typed line + Enter).
  const activeSession = async (pane: Pane) => {
    const session = await store.getActivePaneCliSession(pane.id);
    return session && session.purpose === "NORMAL" && session.isActive && session.status !== "EXITED" && session.status !== "ERROR" ? session : null;
  };
  const hasAgent = async (pane: Pane) => deps.kickoff !== undefined || Boolean(pane.terminalRuntimeId) || Boolean(await activeSession(pane));
  // The copilot works without anyone watching: the kickoff starts the pane's CLI when it is not running (the Room
  // Agent's headless start) and types the prompt once the CLI's composer is ready.
  const kickoff = deps.kickoff ?? (async (pane: Pane, run: FreelanceRun) => {
    const traceId = `freelance-copilot:${run.id}`;
    const session = await activeSession(pane) ?? await terminal.ensurePaneControlReady(pane, traceId);
    if (!session) throw new SpaceConflictError("The copilot's CLI could not start.");
    await terminal.runSerializedTerminalMutation(session.sessionId, async () => {
      // The host keeps an input key until the CLI exits: createCopilotRunKick's re-kick under the first kick's key typed nothing.
      await submitCliPrompt(terminal, session.sessionId, KICKOFF(run.id), traceId, `${traceId}:${makeSpaceId("kickoff")}`, { waitForComposer: true, paneId: session.paneId });
    });
  });
  // A Claude kickoff that started no turn in Claude's own transcript is typed again (createCopilotRunKick, 14/11 Dino/Emma).
  const started = async (pane: Pane, sinceMs: number) => {
    const session = await activeSession(pane);
    return !session || !isClaudeDirectParityRuntime(session.runtimeId) || !terminal.claudeTurnStartedSince || terminal.claudeTurnStartedSince(session.sessionId, sinceMs);
  };
  registerFreelanceCopilotRoutes(app, service, { ...deps, kickoff });

  if (deps.scheduler) {
    const scheduler = createFreelanceCopilotScheduler({
      service, store, log: deps.log, ...(deps.notice ? { notice: deps.notice } : {}),
      ...(deps.reopen ? { reopen: { reopen: (owner: string, pane: Pane) => deps.reopen!(pane, owner), ...(deps.notice ? { notice: deps.notice } : {}) } } : {}),
      // A pane with a CLI runtime always has an agent: the kickoff starts its CLI when needed.
      hasAgent,
      hasActiveRun: async (pane) => Boolean(await service.activeRun(pane.id)),
      startRun: async (owner, pane) => {
        const started = await service.startRun(owner, pane.id, "SCHEDULE");
        if (!started.kickoff) return;
        await kickoff(pane, started.run);
        await service.markKickoff(owner, started.run.id);
      },
      notifyBacklog: async (owner, room, pane, backlog) => {
        await notifications.raise({ ownerUserId: owner, roomId: room.id, paneId: pane.id, source: "FREELANCE_COPILOT", kind: "WORK_WAITING", severity: "ATTENTION",
          title: `${backlog} Freelance Copilot item${backlog === 1 ? " is" : "s are"} waiting (${pane.title})`,
          body: "Open the Freelance Copilot's terminal so it can answer clients, send approved messages and follow up.",
          link: { roomId: room.id, paneId: pane.id }, dedupeKey: `freelance-copilot:waiting:${pane.id}`, payload: { backlog }, telegram: null });
      }
    });
    scheduler.start();
    startOnNewBrief(app, { eventBus, updated: "FREELANCE_COPILOT_UPDATED", run: scheduler.tick, warn: (error) => deps.log.warn({ err: error }, "Freelance Copilot could not start its new brief") });
    app.addHook("onClose", async () => scheduler.stop());
    if (deps.inspect) {
      const kick = createCopilotRunKick({ mode: "FREELANCE_COPILOT", store, log: deps.log, inspect: deps.inspect, paused: (pane) => service.settingsOf(pane).paused,
        runView: (owner, pane) => service.runView(owner, pane), kickoff, ...(deps.kickoff ? {} : { started }),
        finish: async (owner, pane, run, reason) => { if ((await service.activeRun(pane.id))?.id === run.id) await service.stopRun(owner, pane.id, `Run ended: ${copilotRunEndReason(reason)}`); },
        waited: async (owner, pane, reason: CopilotKickWait) => {
          const why = copilotKickWaitReason(reason);
          await service.runWaited(owner, pane, why).catch((error: unknown) => deps.log.warn({ err: error, paneId: pane.id }, "Freelance Copilot could not note the run wait"));
          await notifications.raise({ ownerUserId: owner, roomId: pane.roomId, paneId: pane.id, source: "FREELANCE_COPILOT", kind: "RUN_WAITING", severity: "INFO",
            title: `${pane.title}: run stalled`, body: `Freelance Copilot could not start or continue its run for 30 minutes: ${why}.`,
            link: { roomId: pane.roomId, paneId: pane.id }, dedupeKey: `freelance-copilot:run-wait:${pane.id}`, payload: { reason }, telegram: false });
          await Promise.resolve(deps.notice?.(owner, `freelance-copilot:run-wait:${pane.id}`, `${pane.title} (${pane.id}) could not start or continue its run for 30 minutes: ${why}.`)).catch(() => undefined);
        } });
      kick.start();
      app.addHook("onClose", async () => kick.stop());
    }
  }
  return service;
}
