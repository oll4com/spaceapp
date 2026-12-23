import { ENGINEER_ACTIVE_STATUSES, ENGINEER_CLOSED_STATUSES, ENGINEER_COPILOT_PANE_MODE, engineerCopilotOn, engineerCopilotPaneMetadataSchema, engineerRequiredModel, type CreatePaneInput, type DeployQueueReport, type EngineerProject, type EngineerTabMark, type Pane, type Room } from "@space/contracts";
import type { SpaceStore } from "@space/runtime";
import { runningCliSession } from "../nous/copilot-control.js";
import { claudeMaxHasNoRoom, noRoomPools } from "../nous/quota-handover.js";
import type { NousProviderRoom } from "../nous/tokens.js";
import { notePromptFrom } from "../task-title-service.js";
import { queueIntake } from "./intake.js";
import { ENGINEER_MODEL_RULE } from "./model-pin.js";
import type { EngineerCopilotService } from "./service.js";

export interface EngineerPoolDeps {
  service: EngineerCopilotService;
  store: Pick<SpaceStore, "listRooms" | "listPanes" | "getUserSettings" | "getActivePaneCliSession">;
  /** Opens a CLI tab inside the lead pane: a TERMINAL pane every ordinary list leaves out (isEngineerTab). */
  openTab(owner: string, input: CreatePaneInput & Required<EngineerTabMark>): Promise<Pane>;
  /** The project's own earlier tab again: its conversation goes on when the CLI is still the same one. */
  reopenTab(owner: string, tab: Pane, model: { modelId: string; terminalRuntimeId: string }): Promise<Pane>;
  /** Starts the pane's CLI headless (startPaneCli; `restart` replaces a live one); claudeCopilotLaunch pins the worker to Opus. */
  startCli(owner: string, pane: Pane, restart?: boolean): Promise<unknown>;
  closePane(owner: string, pane: Pane): Promise<unknown>;
  /** The kickoff is typed once, at the worker CLI's empty prompt. */
  kickoff: { ready(pane: Pane): Promise<boolean>; send(pane: Pane, text: string): Promise<void> };
  providerRooms?(owner: string): Promise<NousProviderRoom[]>;
  /** Why a worker cannot go on: its model's limit or pace hold (until, when said), or its CLI ended; null while it may start. */
  stalled?(pane: Pane): Promise<{ reason: string; limited: boolean; until: number | null } | null>;
  serverLoad?(): Promise<string | null>;
  /** `onDone` runs after the Nous turn that read the line; `onDiscard` when no turn will. */
  notice?(owner: string, key: string, line: string, onDone?: () => Promise<void>, options?: { onDiscard: () => Promise<void> }): unknown;
  /** S8 intake: the merge queue's report, whose abandoned FAILED / CONFLICT tickets become FIX projects. */
  queue?(): Promise<Pick<DeployQueueReport, "active" | "recent">>;
  log: { warn(details: unknown, message: string): void };
}

export interface EngineerPoolOwnerResult { owner: string; opened: string[]; closed: string[]; reason: string | null }

const workerOf = (pane: Pane) => pane.mode === "TERMINAL" && pane.engineerCopilotMetadata?.role === "WORKER" ? pane.engineerCopilotMetadata.projectId : null;

export const engineerWorkerKickoff = (project: EngineerProject) => [
  `You are an Engineer Copilot worker for SpaceApp project ${project.id}: ${project.title}.`,
  "Follow the space-engineer-copilot skill: call space_engineer_next first, work only inside the project's areas in a worktree from dev, heartbeat every 10 minutes,",
  "get a SHIP or MISSING outcome from space_engineer_review on your committed diff before space-queue submit, deploy only through the dev merge queue, and finish with space_engineer_report (DONE, FAILED, BLOCKED or NEEDS_DECISION). Never touch User-Protected Code without the operator's yes.",
  ...(project.branch ? [`Earlier work on it is on branch ${project.branch}${project.worktree ? ` (worktree ${project.worktree})` : ""}: go on from there.`] : [])
].join(" ");

export const engineerLeaseNudge = (id: string) => `Engineer project ${id} is still yours, but its lease ran out with no heartbeat or report: read it with space_engineer_project, go on from where you stopped, or say what stopped it with space_engineer_report.`;

export const engineerAnswerNudge = (id: string) => `Your question on ${id} is answered: read the answer with space_engineer_project, then go on.`;

export const engineerLeadNudge = (queued: string[]) => `${queued.length} Engineer project(s) wait in QUEUED for your triage: ${queued.join(", ")}. `
  + "For each: space_engineer_project (its brief and `similar` projects), look on dev whether the work is already there, then space_engineer_triage with areas, priority and your check {outcome: NEW | DUPLICATE_OF | ALREADY_DONE, evidence}.";

/**
 * The Engineer Copilot's worker pool (plan clipboard:Gi_zzOto4H1X S4, operator 5/12 nous_msg:b777c810: many projects at once, default 10):
 * each tick expires leases, closes the tab of a project that ended or lost its turn, types each waiting line (kickoff, answer, lease), then leases
 * READY projects up to the lead's parallel limit. Operator 23/12: every worker is a CLI tab inside the lead pane, one per project; a project that
 * gets its turn again reopens its own tab. An open tab means a project that runs or waits for an answer; one whose CLI sleeps takes no slot.
 * A project that requires the other model (triage `model`) stays READY with a notice instead. Restart-safe: a project's tab is found by its metadata.
 */
export function createEngineerPool(deps: EngineerPoolDeps) {
  const { service, store } = deps;
  const cliRuns = async (pane: Pane) => runningCliSession(await store.getActivePaneCliSession(pane.id));
  const kicked = new Set<string>();
  // Answers already typed to their worker (shortcut: in memory; after an API restart one is typed again only if its worker did nothing since).
  const told = new Set<string>();
  // Nous's notice keeps no memory of a line it handled, so each BLOCKED / NEEDS_DECISION state is told once per process.
  const noticed = new Set<string>();
  // Live 6/12: QUEUED projects (no areas, so no auto-triage) waited 8 h on an idle lead; the lead is told once per change of its QUEUED set.
  const nudged = new Map<string, string>();
  // Live 11/12: Opus workers were held by the gateway's pace cap while providerRooms (week quota) still showed room; the model that stalled a worker is skipped until then.
  const heldModels = new Map<string, number>();
  const held = (modelId: string) => (heldModels.get(modelId) ?? 0) > Date.now();
  // Tabs whose lease ran out: asked once at their prompt, unless the project moved since (updatedAt).
  const overdue = new Map<string, string>();
  // A running worker at a limit is acted on at its second tick: a direct account moves to Space Gateway by itself meanwhile (claude-limit-move.ts).
  const limitSeen = new Set<string>();
  // Live 14/12: a worker held open for the operator refused its close every minute (69 warns/day); each refusal reason is told once per pane.
  const closeRefused = new Map<string, string>();

  async function pickModel(owner: string): Promise<{ modelId: string; runtimeId: string; claudeShut: boolean } | string> {
    const rooms = (await deps.providerRooms?.(owner).catch(() => [])) ?? [];
    const claudeShut = (rooms.length > 0 && claudeMaxHasNoRoom(rooms)) || held("claude:opus");
    if (!claudeShut) return { modelId: "claude:opus", runtimeId: "cli:claude", claudeShut };
    if (!noRoomPools(rooms).some((room) => room.key === "codex") && !held("gpt-6-astra")) return { modelId: "gpt-6-astra", runtimeId: "cli:codex", claudeShut };
    return "Claude and Codex have no room now: no Engineer worker opens until one has (Opus, or Astra while Claude has none).";
  }

  async function closeTab(owner: string, worker: Pane): Promise<boolean> {
    kicked.delete(worker.id);
    limitSeen.delete(worker.id);
    try {
      await deps.closePane(owner, worker);
      closeRefused.delete(worker.id);
      return true;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      if (closeRefused.get(worker.id) !== reason) deps.log.warn({ err: error, paneId: worker.id }, "Engineer pool could not close a worker");
      closeRefused.set(worker.id, reason);
      return false;
    }
  }
  const backToReady = (owner: string, project: EngineerProject, reason: string) => service.setStatus(owner, project.id, "READY", { role: "LEAD", paneId: null }, reason).catch(() => project);

  /** The lead pane is closed or its room is gone (operator 23/12): its tabs close with it and their projects wait, with branch and worktree, for the next lead. */
  async function closeWithLead(owner: string, tabs: Pane[]): Promise<EngineerPoolOwnerResult> {
    const closed: string[] = [];
    for (const tab of tabs) {
      const project = await service.project(owner, workerOf(tab)!).catch(() => null);
      if (project && project.paneId === tab.id && (project.status === "RUNNING" || project.status === "LEASED")) await backToReady(owner, project, "The Engineer Copilot pane closed.");
      if (await closeTab(owner, tab)) closed.push(tab.id);
    }
    return { owner, opened: [], closed, reason: "No Engineer Copilot pane is open." };
  }

  /** Off in Settings: a project no worker runs goes back to Nous once and closes here after the turn that read it. */
  async function handBack(owner: string, projects: ReadonlyMap<string, EngineerProject>) {
    const waits = (project: EngineerProject | undefined) => project?.status === "QUEUED" || project?.status === "READY";
    for (const project of projects.values()) {
      if (!waits(project)) continue;
      const close = async () => {
        if (waits(await service.project(owner, project.id))) await service.setStatus(owner, project.id, "CANCELLED", { role: "LEAD", paneId: null }, "The Engineer Copilot is off in Settings; the work went back to Nous.");
      };
      const parent = project.source === "LEAD" && project.sourceRef ? projects.get(project.sourceRef) : undefined;
      // A running parent does its child's part itself (the CHILD_STATUS note tells it), so Nous is not given it too.
      if (parent && !waits(parent) && !ENGINEER_CLOSED_STATUSES.includes(parent.status)) { await close(); continue; }
      const key = `engineer-off:${project.id}`;
      if (!deps.notice || noticed.has(key)) continue;
      noticed.add(key);
      deps.notice(owner, key, `The operator turned the Engineer Copilot off, so its waiting project ${project.id} "${project.title}" is yours to hand out under the plan rule (source ${project.source}${project.sourceRef ? ` ${project.sourceRef}` : ""}`
        + `${project.planId ? `, plan ${project.planId}` : ""}${project.branch ? `, work so far on branch ${project.branch}` : ""}). Its brief: ${project.brief}`, close, { onDiscard: async () => { noticed.delete(key); } });
    }
  }

  async function tickOwner(owner: string, ownerRooms: Room[], workers: Pane[], lead: Pane): Promise<EngineerPoolOwnerResult> {
    const result: EngineerPoolOwnerResult = { owner, opened: [], closed: [], reason: null };
    await service.resumeAnswered(owner);
    const projects = new Map((await service.projects(owner)).map((project) => [project.id, project]));
    const live: Pane[] = [];
    for (const worker of workers) {
      let project = projects.get(workerOf(worker)!);
      // A worker stalled before space_engineer_next: its project goes back to READY now, no attempt counted (expiry counts only real ones).
      // A running one at its model's limit goes the same way (operator 23/12): its own tab reopens on a model with room.
      const mine = project && (!project.paneId || project.paneId === worker.id);
      const stall = mine && (project!.status === "LEASED" || project!.status === "RUNNING") ? await deps.stalled?.(worker).catch(() => null) : null;
      const again = limitSeen.has(worker.id);
      if (project?.status === "RUNNING" && stall?.limited) limitSeen.add(worker.id); else limitSeen.delete(worker.id);
      if (project && stall && (project.status === "LEASED" || (stall.limited && again))) {
        // shortcut: a limit without a reset time holds its model 30 minutes (one lease); read the reset from the screen if that flaps.
        if (stall.limited && worker.modelId) heldModels.set(worker.modelId, stall.until ?? Date.now() + 30 * 60_000);
        project = await backToReady(owner, project, `Worker ${worker.id} ${project.status === "LEASED" ? "did not start" : "stopped"}: ${stall.reason}`);
        projects.set(project.id, project);
      }
      const held = project && !ENGINEER_CLOSED_STATUSES.includes(project.status) && project.status !== "READY" && project.status !== "QUEUED"
        && (!project.paneId || project.paneId === worker.id) && !live.some((other) => workerOf(other) === project.id);
      if (held) { live.push(worker); continue; }
      if (await closeTab(owner, worker)) result.closed.push(worker.id);
    }
    // A running project whose tab is gone (closed by hand, or with an earlier lead) waits for its turn again.
    for (const project of projects.values()) {
      if (project.status === "RUNNING" && !live.some((worker) => workerOf(worker) === project.id)) projects.set(project.id, await backToReady(owner, project, `Its tab ${project.paneId ?? ""} is closed.`));
    }
    const settings = service.metadata(lead).settings;
    const awake = new Set<string>();
    for (const worker of live) if (await cliRuns(worker)) awake.add(worker.id);
    /** A sleeping tab's CLI starts only while the limit has room; its line is typed on a later tick, at its prompt. */
    const say = async (worker: Pane, line: string): Promise<boolean> => {
      if (!awake.has(worker.id)) {
        if (awake.size >= settings.parallelLimit) return false;
        await deps.startCli(owner, worker).then(() => awake.add(worker.id), (error: unknown) => deps.log.warn({ err: error, paneId: worker.id }, "Engineer worker did not wake"));
        return false;
      }
      if (!await deps.kickoff.ready(worker).catch(() => false)) return false;
      // Operator 19/12: the Engineer Copilot, not Nous, opens and starts a worker, so its title line shows the Engineer Copilot's icon.
      notePromptFrom(worker.id, line, "ENGINEER_COPILOT");
      return deps.kickoff.send(worker, line).then(() => true, (error: unknown) => { deps.log.warn({ err: error, paneId: worker.id }, "Engineer worker line failed"); return false; });
    };
    for (const worker of live) {
      const project = projects.get(workerOf(worker)!)!;
      if (project.status === "LEASED") {
        if (!kicked.has(worker.id) && await say(worker, engineerWorkerKickoff(project))) kicked.add(worker.id);
        continue;
      }
      if (overdue.has(worker.id)) {
        if (overdue.get(worker.id) !== project.updatedAt || await say(worker, engineerLeaseNudge(project.id))) overdue.delete(worker.id);
        else continue;
      }
      // 22/12: nothing told a waiting worker its question was answered, so 48 of 77 answers ended in an expired lease.
      const answer = (await service.events(owner, { projectId: project.id })).find((event) => event.type === "ANSWER" || event.paneId === worker.id);
      if (answer?.type === "ANSWER" && !told.has(answer.id) && await say(worker, engineerAnswerNudge(project.id))) told.add(answer.id);
    }
    for (const project of projects.values()) {
      const key = `engineer-copilot:${project.id}:${project.status}`;
      if ((project.status === "BLOCKED" || project.status === "NEEDS_DECISION") && !noticed.has(`${key}:${project.updatedAt}`)) {
        noticed.add(`${key}:${project.updatedAt}`);
        deps.notice?.(owner, key, `Engineer Copilot project ${project.id} "${project.title}" is ${project.status}: ${project.blockedReason ?? "no reason given"}.`);
      }
    }

    if (!engineerCopilotOn(await store.getUserSettings(owner))) {
      await handBack(owner, projects);
      return { ...result, reason: "The Engineer Copilot is off in Settings." };
    }
    const queued = [...projects.values()].filter((project) => project.status === "QUEUED").map((project) => project.id).sort();
    if (!queued.length) nudged.delete(lead.id);
    // Stopped (paused): the lead is not asked to triage either; the first tick after Start nudges it.
    // 23/12: no project skips triage any more, so a lead whose CLI is down is started first.
    else if (!settings.paused && !await cliRuns(lead)) await deps.startCli(owner, lead).catch((error: unknown) => deps.log.warn({ err: error, paneId: lead.id }, "Engineer lead did not start"));
    else if (!settings.paused && nudged.get(lead.id) !== queued.join() && await deps.kickoff.ready(lead).catch(() => false)) {
      await deps.kickoff.send(lead, engineerLeadNudge(queued)).then(() => nudged.set(lead.id, queued.join()), (error: unknown) => deps.log.warn({ err: error, paneId: lead.id }, "Engineer lead nudge failed"));
    }

    // shortcut: the queue is the instance's one SpaceApp repo, so every owner with a lead gets its tickets; route by the submitter pane's owner if a second owner runs a lead.
    if (deps.queue) for (const input of queueIntake(await deps.queue().catch(() => ({ active: [], recent: [] })), [...projects.values()], Date.now())) {
      await service.submit(owner, input).catch((error: unknown) => deps.log.warn({ err: error, ticket: input.sourceRef }, "Engineer queue intake failed"));
    }
    if (settings.paused) return { ...result, reason: "The Engineer Copilot is paused." };
    if (await deps.serverLoad?.().catch(() => null) === "OVERLOADED") return { ...result, reason: "The server is OVERLOADED: no Engineer worker opens this minute." };
    const model = await pickModel(owner);
    if (typeof model === "string") return { ...result, reason: model };

    /** Null once the project's tab is open, else why not. */
    const open = async (project: EngineerProject): Promise<string | null> => {
      try { await openTab(project); return null; } catch (error) { return error instanceof Error ? error.message : String(error); }
    };
    const openTab = async (project: EngineerProject): Promise<void> => {
      const launch = { modelId: model.modelId, terminalRuntimeId: model.runtimeId };
      const own = (await store.listPanes(lead.roomId, true, true)).filter((pane) => workerOf(pane) === project.id).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
      const room = ownerRooms.find((each) => each.id === lead.roomId);
      const worker = own ? await deps.reopenTab(owner, own, launch) : await deps.openTab(owner, { roomId: lead.roomId, title: `Engineer: ${project.title}`.slice(0, 120), mode: "TERMINAL", ...launch,
        ...(room?.projectPath ? { cwd: room.projectPath } : {}), categoryColor: "red", engineerCopilotMetadata: engineerCopilotPaneMetadataSchema.parse({ version: 1, role: "WORKER", projectId: project.id }) });
      result.opened.push(worker.id);
      // A tab that refused its close is still on its old model: its CLI restarts on this one.
      await deps.startCli(owner, worker, own ? !own.isClosed : false);
    };
    // A LEASED project whose pane never opened (a crash between lease and open) gets it now; its lease already counts in the limit.
    const orphans = [...projects.values()].filter((project) => project.status === "LEASED" && !live.some((worker) => workerOf(worker) === project.id));
    for (const project of orphans) {
      // A project leased on the other model before a restart goes back to READY instead of opening on this one.
      if (![null, model.modelId].includes(engineerRequiredModel(project))) {
        const refused = await service.setStatus(owner, project.id, "READY", { role: "LEAD", paneId: null }, `Requires ${project.model}; the pool can open only ${model.modelId} now.`)
          .then(() => null, (error: unknown) => error instanceof Error ? error.message : String(error));
        // A stuck one never stops the other orphans or the lease loop; it is reported once.
        const key = `engineer-copilot:${project.id}:orphan-model:${model.modelId}`;
        if (refused && !noticed.has(key)) {
          noticed.add(key);
          deps.notice?.(owner, key, `Engineer Copilot project ${project.id} requires ${project.model} but could not go back to READY: ${refused}`);
        }
        continue;
      }
      const refused = await open(project);
      if (refused) return { ...result, reason: refused };
    }
    // Tabs that wait for an answer hold no lease, but a CLI that still runs takes its slot.
    const waitingTabs = live.filter((worker) => awake.has(worker.id) && !ENGINEER_ACTIVE_STATUSES.includes(projects.get(workerOf(worker)!)!.status)).length;
    for (;;) {
      const leased = await service.lease(owner, { parallelLimit: settings.parallelLimit, model: model.modelId, claudeShut: model.claudeShut, waitingTabs });
      for (const { project, model: required, code } of leased.modelHeld ?? []) {
        const key = `engineer-copilot:${project.id}:${code}:${required}:${model.modelId}`;
        if (noticed.has(key)) continue;
        noticed.add(key);
        deps.notice?.(owner, key, `Engineer Copilot project ${project.id} "${project.title}" requires ${required}; the pool can open only ${model.modelId} now, so it stays READY (${code}). ${ENGINEER_MODEL_RULE}`);
      }
      if (!leased.project) return { ...result, reason: leased.reason };
      const refused = await open(leased.project);
      if (!refused) continue;
      // No pane: the project goes back to READY at once instead of waiting out its lease.
      await service.setStatus(owner, leased.project.id, "READY", { role: "LEAD", paneId: null }, `No worker pane opened: ${refused}`).catch(() => undefined);
      return { ...result, reason: refused };
    }
  }

  return {
    async tick(): Promise<EngineerPoolOwnerResult[]> {
      const rooms = await store.listRooms(null);
      const panesByRoom = new Map(await Promise.all(rooms.map(async (room) => [room.id, await store.listPanes(room.id, false, true)] as const)));
      const results: EngineerPoolOwnerResult[] = [];
      const owners = new Map<string, Room[]>();
      // Rooms without an owner belong to the operator, as store.listRooms reads them.
      for (const room of rooms) { const owner = room.ownerUserId ?? "user:operator"; owners.set(owner, [...(owners.get(owner) ?? []), room]); }
      // 22/12: a deploy queue longer than the lease expired projects whose ticket was still waiting in it.
      const waiting = new Set((await deps.queue?.().catch(() => null))?.active.map((ticket) => ticket.id));
      if (waiting.size) for (const owner of owners.keys()) await service.renewQueued(owner, waiting);
      const { kept } = await service.expireLeases([...panesByRoom.values()].flat().filter(workerOf).map((pane) => pane.id));
      for (const project of kept) overdue.set(project.paneId!, project.updatedAt);
      for (const [owner, ownerRooms] of owners) {
        // A lead in an Agent Proof room is a test: it never takes queue intake, leases or opens workers for the owner.
        const lead = ownerRooms.filter((room) => room.kind !== "AGENT_PROOF").flatMap((room) => panesByRoom.get(room.id) ?? []).find((pane) => pane.mode === ENGINEER_COPILOT_PANE_MODE);
        const tabs = ownerRooms.flatMap((room) => panesByRoom.get(room.id) ?? []).filter(workerOf);
        if (!lead && !tabs.length) continue;
        results.push(await (lead ? tickOwner(owner, ownerRooms, tabs, lead) : closeWithLead(owner, tabs)).catch((error: unknown) => {
          deps.log.warn({ err: error, owner }, "Engineer pool tick failed");
          return { owner, opened: [], closed: [], reason: error instanceof Error ? error.message : String(error) };
        }));
      }
      return results;
    }
  };
}
