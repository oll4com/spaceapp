import { ENGINEER_CLOSED_STATUSES, ENGINEER_COPILOT_PANE_MODE, engineerCopilotPaneMetadataSchema, roomLimitReached, type DeployQueueReport, type EngineerProject, type Pane, type Room } from "@space/contracts";
import { makeSpaceId, type SpaceStore } from "@space/runtime";
import { placeRoom } from "../nous/pane-placement.js";
import { claudeMaxHasNoRoom, noRoomPools } from "../nous/quota-handover.js";
import type { NousProviderRoom } from "../nous/tokens.js";
import { notePromptFrom } from "../task-title-service.js";
import { queueIntake } from "./intake.js";
import type { EngineerCopilotService } from "./service.js";

/** Workers per Engineer room; the lead's room holds the lead and 15 workers (ACTIVE_PANE_CAP 16), more go to "Engineer Copilot 2", 3, … */
export const ENGINEER_WORKERS_PER_ROOM = 15;
const OVERFLOW_ROOM = /^Engineer Copilot(?: \d+)?$/;

export interface EngineerPoolDeps {
  service: EngineerCopilotService;
  store: Pick<SpaceStore, "listRooms" | "listPanes" | "getUserSettings" | "createRoom" | "updateEngineerCopilotMetadata">;
  /** Opens a pane as its owner through POST /api/panes (audit, room event, workspace). */
  openPane(owner: string, input: { roomId: string; title: string; mode: "TERMINAL"; modelId: string; terminalRuntimeId: string; categoryColor?: "red" }): Promise<Pane>;
  /** Starts the pane's CLI headless (startPaneCli); claudeCopilotLaunch pins the worker to Opus. */
  startCli(owner: string, pane: Pane): Promise<unknown>;
  closePane(owner: string, pane: Pane): Promise<unknown>;
  /** The kickoff is typed once, at the worker CLI's empty prompt. */
  kickoff: { ready(pane: Pane): Promise<boolean>; send(pane: Pane, text: string): Promise<void> };
  providerRooms?(owner: string): Promise<NousProviderRoom[]>;
  /** Why a LEASED worker (no space_engineer_next yet) cannot start: its model's limit or pace hold (until, when said), or its CLI ended; null while it may start. */
  stalled?(pane: Pane): Promise<{ reason: string; limited: boolean; until: number | null } | null>;
  serverLoad?(): Promise<string | null>;
  notice?(owner: string, key: string, line: string): unknown;
  /** S8 intake: the merge queue's report, whose abandoned FAILED / CONFLICT tickets become FIX projects. */
  queue?(): Promise<Pick<DeployQueueReport, "active" | "recent">>;
  log: { warn(details: unknown, message: string): void };
}

export interface EngineerPoolOwnerResult { owner: string; opened: string[]; closed: string[]; reason: string | null }

const workerOf = (pane: Pane) => pane.mode === "TERMINAL" && pane.engineerCopilotMetadata?.role === "WORKER" ? pane.engineerCopilotMetadata.projectId : null;

export const engineerWorkerKickoff = (project: EngineerProject) => [
  `You are an Engineer Copilot worker for SpaceApp project ${project.id}: ${project.title}.`,
  "Follow the space-engineer-copilot skill: call space_engineer_next first, work only inside the project's areas in a worktree from dev, heartbeat every 10 minutes,",
  "get a SHIP verdict from space_engineer_review on your committed diff before space-queue submit, deploy only through the dev merge queue, and finish with space_engineer_report (DONE, FAILED, BLOCKED or NEEDS_DECISION). Never touch User-Protected Code without the operator's yes."
].join(" ");

export const engineerLeadNudge = (queued: string[]) => `${queued.length} Engineer project(s) wait in QUEUED for your triage: ${queued.join(", ")}. `
  + "space_engineer_projects {status: \"QUEUED\"}, then space_engineer_triage (areas, priority) and space_engineer_status READY, or CANCELLED with the reason when the work is already done elsewhere.";

/**
 * The Engineer Copilot's worker pool (plan clipboard:Gi_zzOto4H1X S4, operator 5/12 nous_msg:b777c810: many projects at once, default 10):
 * each tick expires leases, closes workers whose project ended or moved on, types each new worker's kickoff, then leases READY projects up to
 * the lead's parallel limit and opens one Opus (or Astra while Claude has no room) worker pane for each. Restart-safe: a LEASED project's
 * worker is found by its pane metadata, and a LEASED project without one gets its pane, never a second one.
 */
export function createEngineerPool(deps: EngineerPoolDeps) {
  const { service, store } = deps;
  const kicked = new Set<string>();
  // Nous's notice keeps no memory of a line it handled, so each BLOCKED / NEEDS_DECISION state is told once per process.
  const noticed = new Set<string>();
  // Live 6/12: QUEUED projects (no areas, so no auto-triage) waited 8 h on an idle lead; the lead is told once per change of its QUEUED set.
  const nudged = new Map<string, string>();
  // Live 11/12: Opus workers were held by the gateway's pace cap while providerRooms (week quota) still showed room; the model that stalled a worker is skipped until then.
  const heldModels = new Map<string, number>();
  const held = (modelId: string) => (heldModels.get(modelId) ?? 0) > Date.now();
  // Live 14/12: a worker held open for the operator refused its close every minute (69 warns/day); each refusal reason is told once per pane.
  const closeRefused = new Map<string, string>();

  async function pickModel(owner: string): Promise<{ modelId: string; runtimeId: string; claudeShut: boolean } | string> {
    const rooms = (await deps.providerRooms?.(owner).catch(() => [])) ?? [];
    const claudeShut = (rooms.length > 0 && claudeMaxHasNoRoom(rooms)) || held("claude:opus");
    if (!claudeShut) return { modelId: "claude:opus", runtimeId: "cli:claude", claudeShut };
    if (!noRoomPools(rooms).some((room) => room.key === "codex") && !held("gpt-6-astra")) return { modelId: "gpt-6-astra", runtimeId: "cli:codex", claudeShut };
    return "Claude and Codex have no room now: no Engineer worker opens until one has (Opus, or Astra while Claude has none).";
  }

  async function tickOwner(owner: string, ownerRooms: Room[], panesByRoom: Map<string, Pane[]>, lead: Pane): Promise<EngineerPoolOwnerResult> {
    const result: EngineerPoolOwnerResult = { owner, opened: [], closed: [], reason: null };
    const workers = ownerRooms.flatMap((room) => panesByRoom.get(room.id) ?? []).filter((pane) => workerOf(pane));
    const projects = new Map((await service.projects(owner)).map((project) => [project.id, project]));
    const live: Pane[] = [];
    for (const worker of workers) {
      let project = projects.get(workerOf(worker)!);
      // A worker stalled before space_engineer_next: its project goes back to READY now, no attempt counted (expiry counts only real ones).
      const stall = project?.status === "LEASED" && (!project.paneId || project.paneId === worker.id) ? await deps.stalled?.(worker).catch(() => null) : null;
      if (project && stall) {
        // shortcut: a limit without a reset time holds its model 30 minutes (one lease); read the reset from the screen if that flaps.
        if (stall.limited && worker.modelId) heldModels.set(worker.modelId, stall.until ?? Date.now() + 30 * 60_000);
        const stalledProject = project;
        project = await service.setStatus(owner, project.id, "READY", { role: "LEAD", paneId: null }, `Worker ${worker.id} did not start: ${stall.reason}`).catch(() => stalledProject);
        projects.set(project.id, project);
      }
      const held = project && !ENGINEER_CLOSED_STATUSES.includes(project.status) && project.status !== "READY" && project.status !== "QUEUED"
        && (!project.paneId || project.paneId === worker.id) && !live.some((other) => workerOf(other) === project.id);
      if (held) { live.push(worker); continue; }
      await deps.closePane(owner, worker).then(() => { result.closed.push(worker.id); closeRefused.delete(worker.id); }, (error: unknown) => {
        const reason = error instanceof Error ? error.message : String(error);
        if (closeRefused.get(worker.id) === reason) return;
        closeRefused.set(worker.id, reason);
        deps.log.warn({ err: error, paneId: worker.id }, "Engineer pool could not close a worker");
      });
      kicked.delete(worker.id);
    }
    for (const worker of live) {
      const project = projects.get(workerOf(worker)!)!;
      if (project.status !== "LEASED" || kicked.has(worker.id) || !await deps.kickoff.ready(worker).catch(() => false)) continue;
      const kickoff = engineerWorkerKickoff(project);
      // Operator 19/12: the Engineer Copilot, not Nous, opens and starts a worker, so its title line shows the Engineer Copilot's icon.
      notePromptFrom(worker.id, kickoff, "ENGINEER_COPILOT");
      await deps.kickoff.send(worker, kickoff).then(() => kicked.add(worker.id), (error: unknown) => deps.log.warn({ err: error, paneId: worker.id }, "Engineer worker kickoff failed"));
    }
    for (const project of projects.values()) {
      const key = `engineer-copilot:${project.id}:${project.status}`;
      if ((project.status === "BLOCKED" || project.status === "NEEDS_DECISION") && !noticed.has(`${key}:${project.updatedAt}`)) {
        noticed.add(`${key}:${project.updatedAt}`);
        deps.notice?.(owner, key, `Engineer Copilot project ${project.id} "${project.title}" is ${project.status}: ${project.blockedReason ?? "no reason given"}.`);
      }
    }

    const settings = service.metadata(lead).settings;
    const queued = [...projects.values()].filter((project) => project.status === "QUEUED").map((project) => project.id).sort();
    if (!queued.length) nudged.delete(lead.id);
    // Stopped (paused): the lead is not asked to triage either; the first tick after Start nudges it.
    else if (!settings.paused && nudged.get(lead.id) !== queued.join() && await deps.kickoff.ready(lead).catch(() => false)) {
      await deps.kickoff.send(lead, engineerLeadNudge(queued)).then(() => nudged.set(lead.id, queued.join()), (error: unknown) => deps.log.warn({ err: error, paneId: lead.id }, "Engineer lead nudge failed"));
    }

    // shortcut: the queue is the instance's one SpaceApp repo, so every owner with a lead gets its tickets; route by the submitter pane's owner if a second owner runs a lead.
    if (deps.queue) for (const input of queueIntake(await deps.queue().catch(() => ({ active: [], recent: [] })), [...projects.values()], Date.now())) {
      await service.submit(owner, input, settings).catch((error: unknown) => deps.log.warn({ err: error, ticket: input.sourceRef }, "Engineer queue intake failed"));
    }
    if (settings.paused) return { ...result, reason: "The Engineer Copilot is paused." };
    if (await deps.serverLoad?.().catch(() => null) === "OVERLOADED") return { ...result, reason: "The server is OVERLOADED: no Engineer worker opens this minute." };
    const model = await pickModel(owner);
    if (typeof model === "string") return { ...result, reason: model };

    const rooms = [...ownerRooms];
    // Operator 13/12: a "Copilots only" room (even the lead's) takes no worker CLI pane; they go to an Engineer Copilot overflow room.
    const engineerRooms = () => rooms.filter((room) => !room.copilotsOnly && (room.id === lead.roomId || OVERFLOW_ROOM.test(room.name)));
    const roomFor = async (): Promise<Room | string> => {
      const { roomLimit, nous } = await store.getUserSettings(owner);
      // Operator 18/12: with Nous's placement "fill", a worker fills the fullest room with a free slot before any overflow room opens.
      const free = nous?.panePlacement === "fill"
        ? placeRoom("fill", rooms.filter((room) => !room.archivedAt).map((room) => ({ room, open: (panesByRoom.get(room.id) ?? []).length })))?.room
        : engineerRooms().find((room) => {
          const panes = panesByRoom.get(room.id) ?? [];
          return panes.filter((pane) => workerOf(pane)).length < ENGINEER_WORKERS_PER_ROOM && panes.length < room.paneCap;
        });
      if (free) return free;
      if (roomLimitReached(rooms, roomLimit)) return `Every Engineer room is full and the room limit of ${roomLimit} is reached: no overflow room opens.`;
      const taken = new Set(rooms.map((room) => room.name));
      let n = 2;
      while (taken.has(`Engineer Copilot ${n}`)) n += 1;
      const room = await store.createRoom({ name: `Engineer Copilot ${n}`, initialPaneCount: 0 }, makeSpaceId("trace"), owner);
      rooms.push(room);
      panesByRoom.set(room.id, []);
      return room;
    };
    const open = async (project: EngineerProject): Promise<string | null> => {
      const room = await roomFor();
      if (typeof room === "string") return room;
      const pane = await deps.openPane(owner, { roomId: room.id, title: `Engineer: ${project.title}`.slice(0, 120), mode: "TERMINAL", modelId: model.modelId, terminalRuntimeId: model.runtimeId, categoryColor: "red" });
      const worker = await store.updateEngineerCopilotMetadata(pane.id, engineerCopilotPaneMetadataSchema.parse({ version: 1, role: "WORKER", projectId: project.id }));
      panesByRoom.get(room.id)!.push(worker);
      result.opened.push(worker.id);
      await deps.startCli(owner, worker);
      return null;
    };

    // A LEASED project whose pane never opened (a crash between lease and open) gets it now; its lease already counts in the limit.
    const orphans = [...projects.values()].filter((project) => project.status === "LEASED" && !live.some((worker) => workerOf(worker) === project.id));
    for (const project of orphans) {
      const refused = await open(project).catch((error: unknown) => error instanceof Error ? error.message : String(error));
      if (refused) return { ...result, reason: refused };
    }
    for (;;) {
      const leased = await service.lease(owner, { parallelLimit: settings.parallelLimit, model: model.modelId, claudeShut: model.claudeShut });
      if (!leased.project) return { ...result, reason: leased.reason };
      const refused = await open(leased.project).catch((error: unknown) => error instanceof Error ? error.message : String(error));
      if (!refused) continue;
      // No pane: the project goes back to READY at once instead of waiting out its lease.
      await service.setStatus(owner, leased.project.id, "READY", { role: "LEAD", paneId: null }, `No worker pane opened: ${refused}`).catch(() => undefined);
      return { ...result, reason: refused };
    }
  }

  return {
    async tick(): Promise<EngineerPoolOwnerResult[]> {
      await service.expireLeases();
      const rooms = await store.listRooms(null);
      const panesByRoom = new Map(await Promise.all(rooms.map(async (room) => [room.id, await store.listPanes(room.id, false)] as const)));
      const results: EngineerPoolOwnerResult[] = [];
      const owners = new Map<string, Room[]>();
      // Rooms without an owner belong to the operator, as store.listRooms reads them.
      for (const room of rooms) { const owner = room.ownerUserId ?? "user:operator"; owners.set(owner, [...(owners.get(owner) ?? []), room]); }
      for (const [owner, ownerRooms] of owners) {
        // A lead in an Agent Proof room is a test: it never takes queue intake, leases or opens workers for the owner.
        const lead = ownerRooms.filter((room) => room.kind !== "AGENT_PROOF").flatMap((room) => panesByRoom.get(room.id) ?? []).find((pane) => pane.mode === ENGINEER_COPILOT_PANE_MODE);
        if (!lead) continue;
        results.push(await tickOwner(owner, ownerRooms, panesByRoom, lead).catch((error: unknown) => {
          deps.log.warn({ err: error, owner }, "Engineer pool tick failed");
          return { owner, opened: [], closed: [], reason: error instanceof Error ? error.message : String(error) };
        }));
      }
      return results;
    }
  };
}
