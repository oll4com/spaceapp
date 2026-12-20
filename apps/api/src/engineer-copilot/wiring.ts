import type { FastifyInstance } from "fastify";
import { InMemoryEngineerCopilotRepository, PostgresEngineerCopilotRepository } from "@space/db";
import type { Pane } from "@space/contracts";
import { makeSpaceId, SpaceConflictError, type SpaceStore } from "@space/runtime";
import { submitCliPrompt } from "../cli-prompt-submit.js";
import { readDeployQueue } from "../deploy-queue.js";
import type { CliTerminalManager } from "../cli-terminal.js";
import { atEmptyPrompt } from "../room-agent-autopilot.js";
import type { RoomPaneObservation } from "../room-pane-control.js";
import { createEngineerPool, type EngineerPoolDeps } from "./pool.js";
import { checkEngineerEvidence, engineerWorktreeHead, readEngineerDiff, runEngineerReviewPanel, type EngineerModelCaller } from "./review-panel.js";
import { registerEngineerCopilotRoutes, type EngineerCopilotRouteDependencies } from "./routes.js";
import { createEngineerCopilotService, type EngineerCopilotService } from "./service.js";

export interface EngineerCopilotWiring extends Omit<EngineerCopilotRouteDependencies, "store"> {
  store: SpaceStore;
  databaseUrl: string | null | undefined;
  /** The council's model caller (stable only): turns on the cross-family review panel and its queue gate. */
  callModel?: EngineerModelCaller;
  /** Instance job engineer-copilot-pool (stable only): the one-minute worker pool tick. */
  pool?: Omit<EngineerPoolDeps, "service" | "store" | "kickoff"> & {
    terminal: Pick<CliTerminalManager, "runSerializedTerminalMutation" | "sendInput" | "observeRoomScreenUndimmed">;
    inspect(pane: Pane): Promise<RoomPaneObservation>;
  };
}

const REVIEW_TIMEOUT_MS = 20 * 60_000;

/** The Engineer Copilot's backend (plan clipboard:Gi_zzOto4H1X S3): its repository, the service and the operator routes, and (S4) the worker pool tick. */
export function registerEngineerCopilot(app: FastifyInstance, deps: EngineerCopilotWiring): EngineerCopilotService {
  const repository = deps.databaseUrl ? PostgresEngineerCopilotRepository.fromConnectionString(deps.databaseUrl) : new InMemoryEngineerCopilotRepository();
  app.addHook("onClose", () => repository.dispose());
  const { callModel } = deps;
  const reviewer = callModel && { head: engineerWorktreeHead, read: readEngineerDiff, checkEvidence: (evidence: Parameters<typeof checkEngineerEvidence>[0]) => checkEngineerEvidence(evidence),
    // A technical bound: a hung CLI turn would hold the panel forever; the worker requests a new review after REVIEW_FAILED.
    run: (project: Parameters<typeof runEngineerReviewPanel>[0]["project"], commit: string, diff: string) => runEngineerReviewPanel({ project, commit, diff, call: callModel, signal: AbortSignal.timeout(REVIEW_TIMEOUT_MS) }) };
  const service = createEngineerCopilotService({ repository, store: deps.store, reviewer: reviewer || undefined });
  registerEngineerCopilotRoutes(app, service, deps);
  if (deps.pool) startPool(app, deps, deps.pool, service);
  return service;
}

function startPool(app: FastifyInstance, deps: EngineerCopilotWiring, pool: NonNullable<EngineerCopilotWiring["pool"]>, service: EngineerCopilotService) {
  const { store } = deps;
  const activeSession = async (pane: Pane) => {
    const session = await store.getActivePaneCliSession(pane.id);
    return session && session.purpose === "NORMAL" && session.isActive && session.status !== "EXITED" && session.status !== "ERROR" ? session : null;
  };
  const stalled: EngineerPoolDeps["stalled"] = async (pane) => {
    const seen = await pool.inspect(pane).catch(() => null);
    if (seen?.paceHold) return { reason: `Space Gateway's pace cap holds it until ${seen.paceHold.resumesAt}`, limited: true, until: Date.parse(seen.paceHold.resumesAt) || null };
    if (seen?.usageLimited || seen?.gatewayStopAt) return { reason: "its model hit a usage limit", limited: true, until: null };
    if (seen?.state === "EXITED" || seen?.state === "ERROR") return { reason: `its CLI ${seen.state === "EXITED" ? "exited" : "failed"}`, limited: false, until: null };
    return null;
  };
  const tick = createEngineerPool({ ...pool, service, store, stalled, queue: () => readDeployQueue(), kickoff: {
    ready: async (pane) => Boolean(await activeSession(pane)) && atEmptyPrompt(await pool.inspect(pane).catch(() => ({ state: "UNKNOWN" }) as unknown as RoomPaneObservation)),
    send: async (pane, text) => {
      const session = await activeSession(pane);
      if (!session) throw new SpaceConflictError(`Engineer worker ${pane.id} has no running CLI session yet.`);
      const traceId = `engineer-copilot:${makeSpaceId("kickoff")}`;
      await pool.terminal.runSerializedTerminalMutation(session.sessionId, () => submitCliPrompt(pool.terminal, session.sessionId, text, traceId, `${traceId}:kickoff`, { paneId: pane.id }));
    } } }).tick;
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void tick().catch((error: unknown) => pool.log.warn({ err: error }, "Engineer pool tick failed")).finally(() => { running = false; });
  }, 60_000);
  timer.unref();
  app.addHook("onClose", async () => clearInterval(timer));
}
