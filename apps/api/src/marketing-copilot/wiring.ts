import type { FastifyInstance } from "fastify";
import { eventSchema, makeNeedsYouAsk, MARKETING_CHANNEL_LABELS, type MarketingEvent, type MarketingRun, type Pane } from "@space/contracts";
import { InMemoryMarketingCopilotRepository, PostgresMarketingCopilotRepository, type MarketingCopilotRepository } from "@space/db";
import { makeSpaceId, SpaceConflictError, SpaceFeatureDisabledError, SpaceNotFoundError, type SpaceEventBus, type SpaceStore } from "@space/runtime";
import { localArtifactFilePath } from "../artifact-storage.js";
import { submitCliPrompt } from "../cli-prompt-submit.js";
import { copilotKickWaitReason, copilotRunEndReason, createCopilotRunKick, type CopilotKickWait } from "../copilot-run-kick.js";
import { atEmptyPrompt } from "../room-agent-autopilot.js";
import { startOnNewBrief } from "../pane-work-trigger.js";
import type { RoomPaneObservation } from "../room-pane-control.js";
import type { CliTerminalManager } from "../cli-terminal.js";
import { isClaudeDirectParityRuntime } from "../cli-parity.js";
import type { PaneBrowserAccountControl } from "../pane-browser-routes.js";
import { GitControlError } from "../source-control/errors.js";
import type { NotificationService } from "../notifications/service.js";
import { raiseNeedsUserSplit } from "../notifications/needs-user-split.js";
import { withStated } from "../notifications/needs-you-gate.js";
import { apiPackageVersion } from "../package-version.js";
import { registerMarketingCopilotRoutes, type MarketingCopilotRouteDependencies } from "./routes.js";
import { createMarketingCopilotMetrics, marketingPaneOwners } from "./metrics.js";
import { createMarketingStatsCollector, ga4ConfigFromEnv } from "./stats.js";
import { buildMarketingReport, marketingSnapshot } from "../nous/marketing.js";
import { createMarketingCopilotScheduler } from "./scheduler.js";
import { createMarketingCopilotService, type MarketingCopilotService, type MarketingCopilotServiceOptions } from "./service.js";

export interface MarketingCopilotWiring extends Omit<MarketingCopilotRouteDependencies, "store" | "kickoff"> {
  store: SpaceStore;
  eventBus: SpaceEventBus;
  databaseUrl: string | null | undefined;
  /** Tests pass an in-memory repository; otherwise Postgres when a database is configured. */
  repository?: MarketingCopilotRepository;
  /** Nous Cloud Connections: API publishing (publish/api) through the connected account. */
  social?: MarketingCopilotServiceOptions["social"];
  /** Tests replace the CLI kickoff of a run. */
  kickoff?: (pane: Pane, run: MarketingRun) => Promise<void>;
  terminal: Pick<CliTerminalManager, "runSerializedTerminalMutation" | "sendInput" | "observeRoomScreenUndimmed"> & Partial<Pick<CliTerminalManager, "claudeTurnStartedSince">>;
  notifications: Pick<NotificationService, "raise" | "resolve">;
  roomOwner(roomId: string): Promise<string | null>;
  /** Where room artifacts live (config.browserEvidenceArtifactRoot): captured post media are read from there. */
  artifactRoot: string;
  /** The browser routes' account control (set once they register): bookmarks open through its openTab. */
  paneBrowserAccounts: { current: PaneBrowserAccountControl | null };
  /** The instance jobs `marketing-copilot-scheduler` and `marketing-copilot-metrics` (stable; dev opts in). */
  scheduler: boolean;
  metrics: boolean;
  /** Nous's inbox, for the metrics job's GitHub issues watch. */
  notice?(owner: string, key: string, line: string, items?: Array<{ key: string; kind: "REVIEW"; line: string; review: string }>): Promise<void> | void;
  /** Reopens a closed pane as its owner (task-schedules' path); with it the scheduler reopens a closed pane whose posts are due (queue item 44). */
  reopen?(pane: Pane, owner: string): Promise<unknown>;
  log: { warn(details: unknown, message: string): void };
  /** The pane's CLI as the Room Agent sees it: a stalled RUNNING run is kicked only at an empty prompt. */
  inspect?(pane: Pane): Promise<RoomPaneObservation>;
  operatorMessages?: MarketingCopilotServiceOptions["operatorMessages"];
  read?: MarketingCopilotServiceOptions["read"];
}

const KICKOFF = (runId: string) => `Marketing Copilot run ${runId} started in this pane. Read the space-marketing-copilot skill (SKILL.md and references/channels.md), then loop: call space_marketingcopilot space_marketing_next until it returns done=true (without MCP tools in this session, call them on demand: JSON {"serverId","toolName","arguments"} on stdin to space-capability call --compact); ground every claim in space_marketing_facts, recall memory before drafting, ask for a review under Assist and on capped channels, publish only after space_marketing_publish_begin succeeds, and report the published URL with space_marketing_publish_done. For a post's graphic ask the Design pane with space_design space_design_request (callback {kind:"MARKETING_POST", postId}): the delivery attaches it to the post.`;

/** Which notification an event raises or resolves: the key pairs a request with the decision that ends it. */
/**
 * Every pane close and room delete asks this (operator rule 9/11): a Marketing Copilot pane closes only once nothing it owns is scheduled.
 * The service comes later in app.ts; no pane closes before the app is ready.
 */
export const marketingPaneCloseGuard = (service: () => MarketingCopilotService | undefined, roomOwner: (roomId: string) => Promise<string | null>) =>
  async (pane: Pane): Promise<void> => {
    const copilot = service();
    if (pane.mode !== "MARKETING_COPILOT" || !copilot) return;
    const owner = await roomOwner(pane.roomId);
    if (owner) await copilot.assertMayClose(owner, pane.id);
  };

export function marketingNotificationFor(event: MarketingEvent): { action: "raise" | "resolve" | "published"; key: string } | null {
  switch (event.type) {
    case "REVIEW_REQUESTED": return { action: "raise", key: `review:${event.postId}` };
    case "REVIEW_DECIDED": return { action: "resolve", key: `review:${event.postId}` };
    case "QUESTION": return { action: "raise", key: `question:${String(event.payload.questionId)}` };
    case "ANSWERED": return { action: "resolve", key: `question:${String(event.payload.questionId)}` };
    case "RULE_PROPOSED": return { action: "raise", key: `rule:${String(event.payload.ruleId)}` };
    case "RULE_DECIDED": return { action: "resolve", key: `rule:${String(event.payload.ruleId)}` };
    case "CAMPAIGN_PROPOSED": return { action: "raise", key: `campaign:${event.campaignId}` };
    case "CAMPAIGN_DECIDED": return { action: "resolve", key: `campaign:${event.campaignId}` };
    case "PUBLISH_FAILED": return { action: "raise", key: `failed:${event.postId}` };
    case "PUBLISHING": return { action: "resolve", key: `failed:${event.postId}` };
    case "NEEDS_USER": return { action: "raise", key: `event:${event.id}` };
    case "PUBLISHED": return { action: "published", key: `published:${event.postId}` };
    default: return null;
  }
}

/**
 * The Marketing Copilot pane's backend, kept out of the composition root: its repository, the service whose events
 * reach the room stream and (when the copilot needs the operator, or published) the notification system, the
 * operator routes, the run kickoff typed into the pane's CLI and the scheduler of due posts. Returns the service
 * for the agent bridge.
 */
export function registerMarketingCopilot(app: FastifyInstance, deps: MarketingCopilotWiring): MarketingCopilotService {
  const { store, eventBus, terminal, notifications } = deps;
  const repository = deps.repository ?? (deps.databaseUrl ? PostgresMarketingCopilotRepository.fromConnectionString(deps.databaseUrl) : new InMemoryMarketingCopilotRepository());
  app.addHook("onClose", () => repository.dispose());
  const paneOf = (paneId: string) => Promise.resolve(store.getPane(paneId)).catch(() => null);

  async function notify(event: MarketingEvent): Promise<void> {
    const plan = marketingNotificationFor(event);
    const pane = plan && event.paneId ? await paneOf(event.paneId) : null;
    if (!plan || !pane || pane.mode !== "MARKETING_COPILOT") return;
    const owner = await deps.roomOwner(pane.roomId);
    if (!owner) return;
    const dedupeKey = `marketing-copilot:${plan.key}`;
    if (plan.action === "resolve") { await notifications.resolve(owner, dedupeKey, `Marketing Copilot reported ${event.type.toLowerCase().replaceAll("_", " ")}`); return; }
    if (event.type === "PUBLISHED") await notifications.resolve(owner, `marketing-copilot:failed:${event.postId}`, "Marketing Copilot published it");
    const settings = service.settingsOf(pane).notifications;
    if (plan.action === "published" ? !settings.published : !settings.needsYou) return;
    if (event.type === "NEEDS_USER") {
      const question = typeof event.payload.ask === "string" && event.payload.ask.trim() ? event.payload.ask.trim() : null;
      await raiseNeedsUserSplit((raised) => notifications.raise(withStated(raised, event)), { ownerUserId: owner, roomId: pane.roomId, paneId: pane.id, source: "MARKETING_COPILOT",
        link: { roomId: pane.roomId, paneId: pane.id, target: event.postId ? `post:${event.postId}` : `event:${event.id}` }, paneTitle: pane.title, eventId: event.id, message: event.message, dedupeKey,
        ask: question ? makeNeedsYouAsk(question, { kind: "NOUS" }, Array.isArray(event.payload.options) ? event.payload.options.map(String) : [], typeof event.payload.recommended === "string" ? event.payload.recommended : null) : null,
        checked: [event.postId ? `Post: ${event.postId}, read by ${pane.title}` : `Plan: ${pane.title}'s posts and runs`, `Rules and settings: nothing ${pane.title} may do alone settles it`], telegram: settings.telegram });
      return;
    }
    // Needs you as questions (plan clipboard:5AQvaoSR-IZa): the operator answers or decides from the card.
    const decide = (item: "REVIEW" | "RULE" | "CAMPAIGN", itemId: unknown) => itemId ? makeNeedsYouAsk(event.message, { kind: "COPILOT_DECISION", copilot: "MARKETING", item, itemId: String(itemId) }, ["Approve", "Decline"],
      event.payload.vouched ? "Approve" : null) : null;
    const ask = event.type === "QUESTION" ? makeNeedsYouAsk(String(event.payload.question ?? event.message), { kind: "COPILOT_QUESTION", copilot: "MARKETING", questionId: String(event.payload.questionId) },
      Array.isArray(event.payload.options) ? event.payload.options.map(String) : [])
      : event.type === "REVIEW_REQUESTED" ? decide("REVIEW", event.postId) : event.type === "RULE_PROPOSED" ? decide("RULE", event.payload.ruleId) : event.type === "CAMPAIGN_PROPOSED" ? decide("CAMPAIGN", event.campaignId) : null;
    await notifications.raise(withStated({ ownerUserId: owner, roomId: pane.roomId, paneId: pane.id, source: "MARKETING_COPILOT", kind: event.type, severity: plan.action === "published" ? "INFO" : "ATTENTION",
      title: plan.action === "published" ? `Published by Marketing Copilot (${pane.title})` : `Marketing Copilot needs you (${pane.title})`, body: event.message,
      link: { roomId: pane.roomId, paneId: pane.id, target: event.postId ? `post:${event.postId}` : `event:${event.id}` }, dedupeKey, payload: { eventId: event.id, ...(plan.action === "published" ? {} : { asker: pane.title }), ...(ask ? { ask } : {}),
        // R24-2: a review goes to Nous first, and its inbox line carries the post's text; a reply names its person, so a connection note and DM share one Thread.
        ...(event.type === "REVIEW_REQUESTED" && event.postId ? await repository.getPost(owner, event.postId).then((post) => post ? { review: { id: post.id, channel: post.channel, text: post.body,
          ...(post.kind === "REPLY" && post.target ? { target: post.target } : {}) } } : {}, () => ({})) : {}) },
      telegram: settings.telegram ? true : null }, event));
  }

  const paneRooms = new Map<string, string>();
  const service = createMarketingCopilotService({
    repository, read: deps.read, operatorMessages: deps.operatorMessages, ...(deps.notice ? { notice: deps.notice } : {}), social: deps.social ?? null,
    onlyAgent: async (owner, pane) => {
      // Without the scheduler (dev, unless opted in) nothing starts the pane.
      if (!deps.scheduler || !await hasAgent(pane)) return false;
      const rooms = (await store.listRooms(owner)).filter((room) => room.ownerUserId === owner);
      // listPanes leaves closed panes out.
      const open = (await Promise.all(rooms.map((room) => store.listPanes(room.id)))).flat().filter((entry) => entry.mode === "MARKETING_COPILOT");
      return open.length === 1 && open[0]!.id === pane.id;
    },
    openInBrowser: async (owner, pane, bookmark, traceId, actor) => {
      // Tabs in another Google account are ADMIN-only, like the browser's account menu and the CLI bridge's SELECT_ACCOUNT.
      if (bookmark.profileId !== null && (await store.getControlActor(owner))?.role !== "ADMIN") throw new GitControlError("ADMIN_REQUIRED", "Google account selection requires a room owned by an ADMIN.", 403);
      const accounts = deps.paneBrowserAccounts.current;
      if (!accounts) throw new SpaceFeatureDisabledError("BROWSER_ACCOUNTS_UNAVAILABLE", "Google account selection is unavailable on this runtime.");
      return accounts.openTab(owner, pane, bookmark.url, bookmark.profileId, traceId, actor);
    },
    resolveArtifactAsset: async (owner, artifactId) => {
      const artifact = await Promise.resolve(store.getArtifact(artifactId)).catch(() => null);
      const roomOwner = artifact?.roomId ? await deps.roomOwner(artifact.roomId) : null;
      if (!artifact || artifact.deletedAt || !["IMAGE", "SCREENSHOT", "VIDEO"].includes(artifact.kind) || roomOwner !== owner) {
        throw new SpaceNotFoundError(`Captured media ${artifactId} was not found in your rooms.`);
      }
      // A post keeps its media: neither the 7-day sweep nor deleting the Studio room (room_id becomes null) removes a pinned file.
      await store.updateArtifactRetention(artifact.id, { pinnedAt: new Date().toISOString(), expiresAt: null });
      return { path: localArtifactFilePath({ artifactRoot: deps.artifactRoot, artifact }), kind: artifact.kind === "VIDEO" ? "VIDEO" : "IMAGE" };
    },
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
          id: makeSpaceId("event"), roomId, paneId: event.paneId, turnId: null, workflowId: null, traceId: `marketing-copilot:${event.id}`,
          type: "MARKETING_COPILOT_UPDATED", message: event.message, payload: { eventId: event.id, type: event.type, postId: event.postId, campaignId: event.campaignId }, createdAt: event.createdAt
        }));
        await notify(event);
      })().catch((error: unknown) => deps.log.warn({ err: error }, "Marketing Copilot event listener failed"));
    }
  });
  // The run's kickoff goes through the pane CLI input path Room Agent uses (typed line + Enter).
  const activeSession = async (pane: Pane) => {
    const session = await store.getActivePaneCliSession(pane.id);
    return session && session.purpose === "NORMAL" && session.isActive && session.status !== "EXITED" && session.status !== "ERROR" ? session : null;
  };
  const hasAgent = async (pane: Pane) => deps.kickoff !== undefined || Boolean(await activeSession(pane));
  const kickoff = deps.kickoff ?? (async (pane: Pane, run: MarketingRun) => {
    const session = await activeSession(pane);
    if (!session) throw new SpaceConflictError("Open the copilot's terminal first: the pane has no running CLI session to receive the run.");
    const traceId = `marketing-copilot:${run.id}`;
    await terminal.runSerializedTerminalMutation(session.sessionId, async () => {
      // The host keeps an input key until the CLI exits: createCopilotRunKick's re-kick under the first kick's key typed nothing.
      await submitCliPrompt(terminal, session.sessionId, KICKOFF(run.id), traceId, `${traceId}:${makeSpaceId("kickoff")}`, { paneId: session.paneId });
    });
  });
  // A Claude kickoff that started no turn in Claude's own transcript is typed again (createCopilotRunKick, 14/11 Dino/Emma).
  const started = async (pane: Pane, sinceMs: number) => {
    const session = await activeSession(pane);
    return !session || !isClaudeDirectParityRuntime(session.runtimeId) || !terminal.claudeTurnStartedSince || terminal.claudeTurnStartedSince(session.sessionId, sinceMs);
  };
  registerMarketingCopilotRoutes(app, service, { ...deps, kickoff });

  if (deps.scheduler) {
    const scheduler = createMarketingCopilotScheduler({
      service, store, log: deps.log, version: apiPackageVersion,
      ...(deps.reopen ? { reopen: { reopen: (owner: string, pane: Pane) => deps.reopen!(pane, owner), ...(deps.notice ? { notice: deps.notice } : {}) } } : {}),
      hasAgent,
      hasActiveRun: async (pane) => Boolean(await service.activeRun(pane.id)),
      ...(deps.inspect ? { ready: async (pane: Pane) => atEmptyPrompt(await deps.inspect!(pane)) } : {}),
      startRun: async (owner, pane) => {
        const started = await service.startRun(owner, pane.id, "SCHEDULE");
        if (!started.kickoff) return;
        await kickoff(pane, started.run);
        await service.markKickoff(owner, started.run.id);
      },
      notifyDue: async (owner, room, pane, due) => {
        await notifications.raise({ ownerUserId: owner, roomId: room.id, paneId: pane.id, source: "MARKETING_COPILOT", kind: "POSTS_DUE", severity: "ATTENTION",
          title: `${due.length} approved post${due.length === 1 ? " is" : "s are"} due (${pane.title})`,
          body: `Open the Marketing Copilot's terminal so it can publish: ${[...new Set(due.map((post) => MARKETING_CHANNEL_LABELS[post.channel]))].join(", ")}.`,
          link: { roomId: room.id, paneId: pane.id }, dedupeKey: `marketing-copilot:due:${pane.id}`, payload: { postIds: due.map((post) => post.id) }, telegram: null });
      }
    });
    scheduler.start();
    startOnNewBrief(app, { eventBus, updated: "MARKETING_COPILOT_UPDATED", run: scheduler.tick, warn: (error) => deps.log.warn({ err: error }, "Marketing Copilot could not start its new brief") });
    app.addHook("onClose", async () => scheduler.stop());
    if (deps.inspect) {
      const kick = createCopilotRunKick({ mode: "MARKETING_COPILOT", store, log: deps.log, inspect: deps.inspect, paused: (pane) => service.settingsOf(pane).paused,
        runView: (owner, pane) => service.runView(owner, pane), kickoff, ...(deps.kickoff ? {} : { started }),
        finish: async (owner, pane, run, reason) => { if ((await service.activeRun(pane.id))?.id === run.id) await service.stopRun(owner, pane.id, `Run ended: ${copilotRunEndReason(reason)}`); },
        waited: async (owner, pane, reason: CopilotKickWait) => {
          const why = copilotKickWaitReason(reason);
          await notifications.raise({ ownerUserId: owner, roomId: pane.roomId, paneId: pane.id, source: "MARKETING_COPILOT", kind: "RUN_WAITING", severity: "INFO",
            title: `${pane.title}: run stalled`, body: `Marketing Copilot could not start or continue its run for 30 minutes: ${why}.`,
            link: { roomId: pane.roomId, paneId: pane.id }, dedupeKey: `marketing-copilot:run-wait:${pane.id}`, payload: { reason }, telegram: false });
          await Promise.resolve(deps.notice?.(owner, `marketing-copilot:run-wait:${pane.id}`, `${pane.title} (${pane.id}) could not start or continue its run for 30 minutes: ${why}.`)).catch(() => undefined);
        } });
      kick.start();
      app.addHook("onClose", async () => kick.stop());
    }
  }
  if (deps.metrics) {
    const metrics = createMarketingCopilotMetrics({ service, store, log: deps.log, read: deps.read, githubTrafficToken: process.env.SPACE_GITHUB_TRAFFIC_TOKEN || undefined, notice: deps.notice });
    metrics.start();
    app.addHook("onClose", async () => metrics.stop());
    // The Nous Marketing page's numbers (plan clipboard:netzt-nNvtBL): public post stats, GA4 and the day's score snapshot every 3 hours.
    const ga4 = ga4ConfigFromEnv();
    const stats = createMarketingStatsCollector({ service, log: deps.log, ga4, devtoApiKey: process.env.SPACE_DEVTO_API_KEY || null, owners: async () => [...(await marketingPaneOwners(store)).keys()],
      snapshot: async (owner, day) => marketingSnapshot(buildMarketingReport({ posts: await service.listPosts(owner, {}), mail: null, ga4Configured: Boolean(ga4),
        metrics: await service.listMetrics(owner, new Date(Date.now() - 70 * 86_400_000).toISOString().slice(0, 10)), trafficConfigured: Boolean(process.env.SPACE_GITHUB_TRAFFIC_TOKEN), now: Date.now() }), day) });
    stats.start();
    app.addHook("onClose", async () => stats.stop());
  }
  return service;
}
