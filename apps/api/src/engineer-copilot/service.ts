import { z } from "zod";
import {
  ENGINEER_ACTIVE_STATUSES, ENGINEER_CLOSED_STATUSES, ENGINEER_COPILOT_PANE_MODE, ENGINEER_LEASE_MS, engineerAreaConflict, engineerAreaSchema, engineerAreasOverlap, engineerCheckSchema, engineerCopilotOn, engineerCopilotPaneMetadataSchema, engineerDedupeKey, engineerMemoryKindSchema, engineerEvidenceSchema, engineerNeedsEvidence, engineerProjectIdSchema, engineerProjectModelSchema, engineerProjectSubmitSchema, engineerRequiredModel, engineerReviewSchema, engineerSameOrder, resolveEngineerCopilotPaneMetadata,
  type EngineerCheck, type EngineerCopilotPaneMetadata, type EngineerEvidence, type EngineerReview, type EngineerCopilotPaneSettings, type EngineerEventType, type EngineerProject, type EngineerProjectStatus, type Pane, withHoldCode
} from "@space/contracts";
import type { EngineerCopilotRepository, EngineerEventFilter, EngineerProjectFilter, EngineerMemoryQuery, EngineerMovePatch, EngineerTriagePatch } from "@space/db";
import { SpaceConflictError, SpaceNotFoundError, type SpaceStore } from "@space/runtime";
import { ENGINEER_MODEL_RULE, engineerModelAllowed } from "./model-pin.js";
import { rankByWords } from "../nous/retrieval.js";
import { PROTECTED_CODE } from "../space-lines.js";

// SpaceApp Engineer Copilot (plan clipboard:Gi_zzOto4H1X S3): the rules the lead's prompt cannot skip. Nous and the intake hooks submit projects
// (one open project per dedupe key), the lead triages them, the pool leases many at once (operator 5/12 nous_msg:b777c810: 10+ in parallel), and
// each worker pane runs, heartbeats and reports only its own project. Areas that touch User-Protected Code wait for the operator (NEEDS_DECISION).

/**
 * The User-Protected Code files of AGENTS.md (Warm / room switch, terminal anti-flicker, upper-rail minimized toggle), conservatively wide.
 * shortcut: a fixed path list, not the operator's wording; move it to a shared guard file when a second caller needs it.
 */
export const ENGINEER_PROTECTED_AREAS = [
  "apps/web/src/App.tsx", "apps/web/src/styles.css", "apps/web/src/features/pane-card/**", "apps/web/src/features/pane-visibility/**",
  "apps/web/src/features/terminal-pane/**", "apps/web/src/room-runtime-cache.ts", "apps/web/src/warm-room-settings.ts", "apps/web/src/warm-room-startup.ts",
  "apps/web/src/workspace-session.ts", "apps/web/src/features/system-health/SystemHealth.tsx"
] as const;
export const engineerProtectedArea = (areas: readonly string[]): string | null =>
  areas.find((area) => ENGINEER_PROTECTED_AREAS.some((protectedArea) => engineerAreasOverlap(area, protectedArea))) ?? null;
const protectedReason = (area: string) => `Area ${area} touches ${PROTECTED_CODE} (Warm, terminal anti-flicker or the upper-rail toggle): the operator approves this exact change first.`;

export const engineerMemoryCreateSchema = z.object({
  kind: engineerMemoryKindSchema, key: z.string().trim().min(1).max(300).nullable().default(null), text: z.string().trim().min(1).max(4000),
  area: z.string().trim().min(1).max(300).nullable().default(null), tags: z.array(z.string().trim().min(1).max(60)).max(20).default([]), pinned: z.boolean().default(false)
}).strict();
export const engineerReportSchema = z.object({
  message: z.string().trim().min(1).max(2000),
  status: z.enum(["RUNNING", "WAITING_QUEUE", "BLOCKED", "NEEDS_DECISION", "DONE", "FAILED"]).optional(),
  ticket: z.string().trim().regex(/^q-[A-Za-z0-9-]{6,80}$/).optional(),
  worktree: z.string().trim().min(1).max(500).optional(), branch: z.string().trim().min(1).max(200).optional()
}).strict();
export const engineerTriageSchema = z.object({
  kind: engineerProjectSubmitSchema.shape.kind.optional(), title: z.string().trim().min(1).max(200).optional(), brief: z.string().trim().min(1).max(20_000).optional(),
  priority: z.number().int().min(0).max(3).optional(), areas: z.array(engineerAreaSchema).optional(), planId: z.string().trim().min(1).max(80).nullable().optional(),
  model: engineerProjectModelSchema.nullable().optional(),
  /** Required while the project is QUEUED. */
  check: engineerCheckSchema.optional()
}).strict();

const CHILD_SETTLED: readonly EngineerProjectStatus[] = ["DONE", "FAILED", "CANCELLED", "NEEDS_DECISION"];
/** What a worker sends to split out one finding as its own project; `key` names the finding so a second report of it is a duplicate. */
export const engineerSpawnSchema = z.object({
  kind: engineerProjectSubmitSchema.shape.kind, title: z.string().trim().min(1).max(200), brief: z.string().trim().min(1).max(20_000),
  areas: z.array(engineerAreaSchema).default([]), key: z.string().trim().min(1).max(200)
}).strict();

/** `waitingTabs`: CLIs that still run for projects not active now (they wait for an answer); they take a slot too. */
export interface EngineerLeaseOptions { parallelLimit: number; model: string; claudeShut: boolean; waitingTabs?: number }
/** MODEL_PIN: `engineerModelAllowed` (model-pin.ts, operator 5/12) refuses the required model now (Astra while Claude has room); the missing authorization is the operator's approval for `engineerModelAllowed` to accept gpt-6-astra for a project whose typed `model` is gpt-6-astra while Claude has room (today only with `claudeShut`); this field alone never lifts it. MODEL_UNAVAILABLE: allowed, but the pool cannot open it now. */
export interface EngineerModelHold { project: EngineerProject; model: string; code: "MODEL_PIN" | "MODEL_UNAVAILABLE" }
/** The cross-family review panel (review-panel.ts); absent where Claude and Gemini cannot run (dev, tests), and then no gate applies. */
export interface EngineerReviewer {
  head(worktree: string): Promise<string>;
  read(worktree: string, base: string | undefined): Promise<{ commit: string; diff: string; baseCommit: string }>;
  /** Whether the reviewed merge-base is on the ticket's target (SpaceApp: dev's live HEAD, which only the queue moves). */
  onTarget(worktree: string, baseCommit: string): Promise<boolean>;
  run(project: EngineerProject, commit: string, diff: string): Promise<EngineerReview>;
  checkEvidence(evidence: readonly EngineerEvidence[]): Promise<void>;
}
// base: the remote ref the diff is measured from (nous-app: origin/rel/nous-<previous>, required there; SpaceApp: only origin/dev, an alias the reader resolves to dev's live clone HEAD); origin/ only, so never a git option; other bases resolve under refs/remotes/.
export const engineerReviewRequestSchema = z.object({ worktree: z.string().trim().min(1).max(500), base: z.string().trim().regex(/^origin\/[A-Za-z0-9][\w./-]*$/).max(200).refine((ref) => !ref.includes("..")).optional(),
  evidence: z.array(engineerEvidenceSchema).default([]) }).strict();
export interface EngineerCopilotServiceDeps {
  repository: EngineerCopilotRepository;
  store: Pick<SpaceStore, "updateEngineerCopilotMetadata" | "getUserSettings">;
  reviewer?: EngineerReviewer;
}

export function createEngineerCopilotService({ repository, store, reviewer }: EngineerCopilotServiceDeps) {
  const event = (owner: string, projectId: string | null, paneId: string | null, type: EngineerEventType, message: string, payload: Record<string, unknown> = {}) =>
    repository.createEvent({ ownerUserId: owner, projectId, paneId, type, message: message.slice(0, 2000), payload });
  async function project(owner: string, id: string) {
    const found = await repository.getProject(owner, id);
    if (!found) throw new SpaceNotFoundError(`Engineer project ${id} was not found.`);
    return found;
  }
  async function move(owner: string, id: string, to: EngineerProjectStatus, patch: EngineerMovePatch, paneId: string | null, message: string) {
    const current = await project(owner, id);
    const next = await repository.move(owner, id, to, patch, ENGINEER_LEASE_MS);
    if (!next) throw new SpaceConflictError(`Engineer project ${id} cannot move from ${current.status} to ${to}.`);
    if (current.status !== to) await event(owner, id, paneId, "STATUS", message, { from: current.status, to });
    // A child (split by the lead or spawned by a worker) tells its parent when it stops running, so the parent's worker can follow it.
    if (current.status !== to && CHILD_SETTLED.includes(to) && current.source === "LEAD" && current.sourceRef && engineerProjectIdSchema.safeParse(current.sourceRef).success && await repository.getProject(owner, current.sourceRef)) {
      await event(owner, current.sourceRef, paneId, "NOTE", `Child ${id} is ${to}: ${current.title}`, { kind: "CHILD_STATUS", childId: id, status: to });
    }
    return next;
  }
  /** Projects with a protected area wait for the operator instead of being leased. */
  async function holdIfProtected(owner: string, found: EngineerProject, paneId: string | null) {
    const area = engineerProtectedArea(found.areas);
    return area ? move(owner, found.id, "NEEDS_DECISION", { blockedReason: protectedReason(area) }, paneId, protectedReason(area)) : found;
  }
  /** NEEDS_DECISION and BLOCKED hold no areas, so another project may have leased them meanwhile. */
  async function heldArea(owner: string, found: EngineerProject) {
    // shortcut: checked outside the pool's owner lock, so a lease in the same instant could overlap; move it into the repository if that ever happens.
    const active = await repository.listProjects(owner, { statuses: [...ENGINEER_ACTIVE_STATUSES] });
    return engineerAreaConflict(found.areas, active.map((other) => ({ projectId: other.id, areas: other.areas })));
  }
  /** The project's newest question has an answer, so its worker may leave NEEDS_DECISION. */
  async function answered(owner: string, id: string) {
    const [question] = await repository.listEvents(owner, { projectId: id, types: ["QUESTION"], limit: 1 });
    // 12/12 engproj:5I3PzLegJzHT: NEEDS_DECISION reported without space_engineer_ask had no question to answer and locked forever; Nous answers it as pane text.
    if (!question) return true;
    return (await repository.listEvents(owner, { projectId: id, types: ["ANSWER"] })).some((item) => item.payload.questionId === question.id);
  }
  /** A worker's stopped project whose question is answered goes back to RUNNING by itself; a protected-code hold has no pane and waits for setStatus. */
  async function resume(owner: string, found: EngineerProject, by: string | null) {
    if ((found.status !== "NEEDS_DECISION" && found.status !== "BLOCKED") || !found.paneId || await heldArea(owner, found) || !(await answered(owner, found.id))) return;
    await move(owner, found.id, "RUNNING", {}, by, `Question answered; back to RUNNING on ${found.paneId}.`);
  }
  function assertLead(pane: Pane) {
    if (pane.mode !== ENGINEER_COPILOT_PANE_MODE) throw new SpaceConflictError("This belongs to the Engineer Copilot's lead pane.");
  }
  /** A worker pane acts only on the project it was opened for. */
  function workerProject(pane: Pane): string {
    const metadata = pane.engineerCopilotMetadata;
    if (pane.mode !== "TERMINAL" || metadata?.role !== "WORKER" || !metadata.projectId) throw new SpaceConflictError("Only an Engineer Copilot worker pane runs a project.");
    return metadata.projectId;
  }
  const reviewsRunning = new Set<string>();
  const newestReview = async (owner: string, id: string) => {
    for (const note of await repository.listEvents(owner, { projectId: id, types: ["NOTE"] })) {
      const parsed = engineerReviewSchema.safeParse(note.payload);
      if (parsed.success) return parsed.data;
    }
    return null;
  };
  /** A ticket may wait in the queue once the panel shipped this exact commit, or a person answered the gate's question about it. */
  async function reviewCleared(owner: string, id: string, commit: string, worktree: string) {
    const review = await newestReview(owner, id);
    // MISSING: no family saw the diff, so its base cannot have hidden anything from them (operator 21/12: it passes).
    if (review?.commit === commit && (review.outcome === "MISSING" || (review.outcome === "SHIP" && review.baseCommit && await reviewer!.onTarget(worktree, review.baseCommit)))) return true;
    const gates = (await repository.listEvents(owner, { projectId: id, types: ["QUESTION"] })).filter((item) => item.payload.kind === "REVIEW_GATE" && item.payload.commit === commit);
    if (!gates.length) return false;
    return (await repository.listEvents(owner, { projectId: id, types: ["ANSWER"] })).some((item) => gates.some((gate) => gate.id === item.payload.questionId));
  }

  /** The one way in (Nous, intake hooks, the lead, the operator). Every project waits in QUEUED for the lead's duplicate check. */
  async function submit(owner: string, raw: unknown, paneId: string | null = null) {
    const input = engineerProjectSubmitSchema.parse(raw);
    if (!engineerCopilotOn(await store.getUserSettings(owner))) {
      // Work the copilot already runs stays its own until it ends, so the old way never starts it a second time.
      const key = engineerDedupeKey(input);
      const open = (await repository.listProjects(owner, {})).find((item) => item.dedupeKey === key && !ENGINEER_CLOSED_STATUSES.includes(item.status));
      if (open) return { project: open, duplicateOf: open.id };
      throw new SpaceConflictError("The Engineer Copilot is off (Settings → Copilots), so it takes no new project. Nous: hand this work to a pane under the plan rule. A worker: do it inside your own project.");
    }
    const { project: found, duplicate } = await repository.submit(owner, input, "QUEUED");
    // A duplicate never drops a required model silently: the lead changes an open project's model by triage.
    if (duplicate && input.model && engineerRequiredModel(found) !== input.model) throw new SpaceConflictError(`Engineer project ${found.id} is already open and requires ${engineerRequiredModel(found) ?? "no model"}; set ${input.model} on it with space_engineer_triage.`);
    if (duplicate) return { project: found, duplicateOf: found.id };
    await event(owner, found.id, paneId, "SUBMITTED", found.title, { source: found.source, sourceRef: found.sourceRef, status: found.status });
    return { project: await holdIfProtected(owner, found, paneId), duplicateOf: null };
  }

  return {
    metadata: (pane: Pane): EngineerCopilotPaneMetadata => resolveEngineerCopilotPaneMetadata(pane.engineerCopilotMetadata),
    async updateSettings(owner: string, pane: Pane, settings: EngineerCopilotPaneSettings) {
      assertLead(pane);
      const updated = await store.updateEngineerCopilotMetadata(pane.id, { version: 1, role: "LEAD", projectId: null, settings });
      await event(owner, null, pane.id, "SETTINGS_CHANGED", `Settings: parallel limit ${settings.parallelLimit}${settings.paused ? ", paused" : ""}.`, { ...settings });
      return resolveEngineerCopilotPaneMetadata(updated.engineerCopilotMetadata);
    },

    submit,
    project,
    projects: (owner: string, statuses?: EngineerProjectStatus[], page: Omit<EngineerProjectFilter, "statuses"> = {}) => repository.listProjects(owner, statuses ? { ...page, statuses } : page),
    events: (owner: string, filter: EngineerEventFilter) => repository.listEvents(owner, filter),

    /** What the lead compares a QUEUED project with: the projects of the same order first, then the ones whose words match best. */
    async similar(owner: string, found: EngineerProject) {
      const others = (await repository.listProjects(owner, {})).filter((other) => other.id !== found.id);
      const same = others.filter((other) => engineerSameOrder(found, other));
      const words = rankByWords(others.filter((other) => !same.includes(other)), (other) => `${other.title} ${other.brief}`, found.title).map(({ doc }) => doc);
      return [...same, ...words].map((other) => ({ id: other.id, title: other.title, status: other.status, branch: other.branch, tickets: other.tickets, finishedAt: other.finishedAt, sameOrder: same.includes(other) }));
    },
    async triage(owner: string, pane: Pane, id: string, { check, ...patch }: EngineerTriagePatch & { check?: EngineerCheck }) {
      assertLead(pane);
      const current = await project(owner, id);
      if (current.status === "QUEUED") {
        if (!check) throw new SpaceConflictError(`Engineer project ${id} needs your duplicate check: read it with space_engineer_project (its \`similar\` projects) and what is on dev, then triage with check {outcome: NEW | DUPLICATE_OF | ALREADY_DONE, evidence}.`);
        if (check.outcome === "NEW") {
          const unread = (await repository.listProjects(owner, {})).filter((other) => engineerSameOrder(current, other) && !check.compared.includes(other.id));
          if (unread.length) throw new SpaceConflictError(`Engineer project ${id} shares its key, source or plan with ${unread.map((other) => `${other.id} (${other.status}) "${other.title}"`).join("; ")}. Read them, then answer DUPLICATE_OF or ALREADY_DONE, or NEW with their ids in check.compared.`);
        } else {
          const twin = check.outcome === "DUPLICATE_OF" ? await project(owner, check.projectId) : null;
          if (twin?.id === id) throw new SpaceConflictError("A project is not a duplicate of itself.");
          const cancelled = await move(owner, id, "CANCELLED", {}, pane.id, twin ? `Duplicate of ${twin.id}: ${check.evidence}` : `Already done: ${check.evidence}`);
          await event(owner, id, pane.id, "TRIAGED", `${check.outcome}: ${current.title}`, { check });
          if (twin) await event(owner, twin.id, pane.id, "DUPLICATE", current.title, { source: current.source, sourceRef: current.sourceRef, duplicateId: id });
          return cancelled;
        }
      }
      const triaged = await repository.triage(owner, id, patch);
      if (!triaged) throw new SpaceConflictError(`Engineer project ${id} is not QUEUED or READY, so it cannot be triaged.`);
      await event(owner, id, pane.id, "TRIAGED", `Ready: ${triaged.title}`, { areas: triaged.areas, priority: triaged.priority, model: triaged.model, ...(check ? { check } : {}) });
      return holdIfProtected(owner, triaged, pane.id);
    },
    /** Cancel, retry or requeue (the lead or the operator). Only a person releases a project held for protected code; Nous counts when the warm allowance is on. */
    async setStatus(owner: string, id: string, to: "READY" | "QUEUED" | "CANCELLED", by: { role: "LEAD" | "OPERATOR"; paneId: string | null; warmAllowance?: boolean }, reason: string) {
      const current = await project(owner, id);
      if (to === "READY" && current.status === "QUEUED" && by.role === "LEAD") throw new SpaceConflictError(`Engineer project ${id} is QUEUED: triage it with your duplicate check (space_engineer_triage) instead.`);
      const area = engineerProtectedArea(current.areas);
      if (to === "READY" && current.status === "NEEDS_DECISION" && area && by.role !== "OPERATOR" && !by.warmAllowance) throw new SpaceConflictError(protectedReason(area));
      return move(owner, id, to, {}, by.paneId, `${by.role === "OPERATOR" ? "Operator" : by.warmAllowance ? "Nous (warm approved)" : "Lead"}: ${reason}`);
    },

    /** The pool's lease: never on a model the pin refuses, never past the parallel limit, never on an area another active project holds. */
    async lease(owner: string, options: EngineerLeaseOptions): Promise<{ project: EngineerProject | null; reason: string | null; modelHeld?: EngineerModelHold[] }> {
      if (!engineerModelAllowed(options.model, options.claudeShut)) return { project: null, reason: `${options.model} is refused. ${ENGINEER_MODEL_RULE}` };
      // READY projects that require the other model: reported on every empty lease, so a full pool never hides them.
      const idle = async (reason: string) => {
        const modelHeld = (await repository.listProjects(owner, { statuses: ["READY"] })).flatMap((project): EngineerModelHold[] => {
          const model = engineerRequiredModel(project);
          return model === null || model === options.model ? [] : [{ project, model, code: engineerModelAllowed(model, options.claudeShut) ? "MODEL_UNAVAILABLE" : "MODEL_PIN" }];
        });
        const held = modelHeld.map((hold) => `${hold.project.id} waits for ${hold.model} (${hold.code}${hold.code === "MODEL_PIN" ? ": engineerModelAllowed in model-pin.ts accepts gpt-6-astra only with claudeShut; missing: the operator's approval for it to accept gpt-6-astra for a project whose typed model is gpt-6-astra" : ""})`).join(", ");
        return { project: null, modelHeld, reason: modelHeld.length ? `${reason} On ${options.model}: ${held}. ${ENGINEER_MODEL_RULE}` : reason };
      };
      const active = await repository.countActive(owner);
      const waiting = options.waitingTabs ?? 0;
      if (active + waiting >= options.parallelLimit) return idle(`${active} projects run${waiting ? ` and ${waiting} more CLI tabs wait for an answer` : ""}, the parallel limit is ${options.parallelLimit}.`);
      const leased = await repository.leaseNext(owner, ENGINEER_LEASE_MS, options.model);
      if (!leased) return idle("No READY project whose areas are free.");
      await event(owner, leased.id, null, "LEASED", `Leased on ${options.model}: ${leased.title}`, { model: options.model, areas: leased.areas });
      return { project: leased, reason: null };
    },
    /** Projects whose ticket still waits or runs in the merge queue keep their lease: their worker has nothing to report. */
    async renewQueued(owner: string, tickets: ReadonlySet<string>) {
      for (const found of await repository.listProjects(owner, { statuses: ["WAITING_QUEUE"] })) {
        if (found.paneId && found.tickets.some((ticket) => tickets.has(ticket))) await repository.renewLease(owner, found.id, found.paneId, ENGINEER_LEASE_MS);
      }
    },
    /** Leases past their time (attempts + 1): one more on its own open tab, else back to READY; BLOCKED after the third. */
    async expireLeases(openPanes: readonly string[] = []) {
      const expiry = await repository.expireLeases(openPanes);
      for (const found of [...expiry.requeued, ...expiry.blocked, ...expiry.kept]) {
        await event(found.ownerUserId, found.id, found.paneId, "LEASE_EXPIRED", found.status === "BLOCKED" ? `Blocked after ${found.attempts} expired leases.` : `Lease expired (attempt ${found.attempts}); ${found.status === "READY" ? "back to READY" : "its tab goes on"}.`,
          { attempts: found.attempts, status: found.status });
      }
      return expiry;
    },

    // ---- a worker pane's own project
    async next(owner: string, pane: Pane) {
      const id = workerProject(pane);
      const current = await project(owner, id);
      if (current.status === "LEASED") {
        const started = await move(owner, id, "RUNNING", { paneId: pane.id }, pane.id, "Started.");
        await event(owner, id, pane.id, "STARTED", `Worker ${pane.id} started.`);
        return { project: started };
      }
      if (current.paneId !== pane.id) throw new SpaceConflictError(`Engineer project ${id} is ${current.status} and not held by this pane.`);
      return { project: (await repository.renewLease(owner, id, pane.id, ENGINEER_LEASE_MS)) ?? current };
    },
    async heartbeat(owner: string, pane: Pane, step: string | null) {
      const id = workerProject(pane);
      const renewed = await repository.renewLease(owner, id, pane.id, ENGINEER_LEASE_MS);
      if (!renewed) throw new SpaceConflictError(`This pane no longer holds Engineer project ${id}: stop and report.`);
      if (step) await event(owner, id, pane.id, "HEARTBEAT", step);
      return { project: renewed };
    },
    /**
     * 13/12 engproj:WcKqrCAp-Kwo: a quota handover moved a worker's task to another pane but left the project on the closed one, so the
     * successor's space_engineer_next was refused and the lease expired into a fresh worker. The project moves first (one conditional write),
     * then the successor becomes its worker; the pool never sees a pane tagged for a project another pane holds.
     */
    async handOver(owner: string, id: string, fromPaneId: string, toPaneId: string) {
      const moved = await repository.transferPane(owner, id, fromPaneId, toPaneId, ENGINEER_LEASE_MS);
      if (!moved) throw new SpaceConflictError(`Engineer project ${id} is not held by ${fromPaneId}: no handover.`);
      await store.updateEngineerCopilotMetadata(toPaneId, engineerCopilotPaneMetadataSchema.parse({ version: 1, role: "WORKER", projectId: id }));
      await event(owner, id, toPaneId, "STARTED", `Worker ${toPaneId} took over from ${fromPaneId} (quota handover).`);
      return { project: moved };
    },
    async report(owner: string, pane: Pane, input: z.infer<typeof engineerReportSchema>) {
      const id = workerProject(pane);
      const current = await project(owner, id);
      if (current.paneId !== pane.id) throw new SpaceConflictError(`This pane no longer holds Engineer project ${id}.`);
      let to = input.status ?? (input.ticket ? "WAITING_QUEUE" : current.status);
      let message = input.message;
      const worktree = input.worktree ?? current.worktree;
      // A retry ticket from WAITING_QUEUE passed the gate already.
      if (reviewer && to === "WAITING_QUEUE" && input.ticket && current.status !== "WAITING_QUEUE") {
        const commit = worktree ? await reviewer.head(worktree) : null;
        if (!commit || !(await reviewCleared(owner, id, commit, worktree!))) {
          const review = await newestReview(owner, id);
          message = `${input.ticket} went to the queue without a low-risk panel review of ${commit ?? "its commit"} against its target (newest panel: ${review ? `${review.outcome} on ${review.commit.slice(0, 12)} from base ${review.baseCommit?.slice(0, 12) ?? "unknown"}` : "none"}; a SHIP counts only from a base on dev). Ship it anyway, or fix (or request space_engineer_review again) and review again?`;
          if (current.status !== "RUNNING") throw new SpaceConflictError(`${message} Resume with RUNNING, request space_engineer_review, then report the ticket.`);
          await event(owner, id, pane.id, "QUESTION", message, { kind: "REVIEW_GATE", commit, ticket: input.ticket });
          to = "NEEDS_DECISION";
        }
      }
      const leavingDecision = current.status === "NEEDS_DECISION" && to !== "NEEDS_DECISION";
      if (leavingDecision && !(await answered(owner, id))) throw new SpaceConflictError(`Engineer project ${id} waits for an answer to its question: stay NEEDS_DECISION until it is answered.`);
      // 12/12 engproj:RGtKGPebBicr: ending (DONE/FAILED) holds no area, so only a return to work waits for free areas.
      const ending = to === "DONE" || to === "FAILED";
      if (!ending && ((current.status === "BLOCKED" && to === "RUNNING") || leavingDecision)) {
        const held = await heldArea(owner, current);
        if (held) throw new SpaceConflictError(`Area ${held.area} is still held by ${held.projectId}: stay ${current.status} and report RUNNING again once it is free.`);
      }
      // An answered question resumes the project; a worker that finished meanwhile reports DONE (or any other end) straight from NEEDS_DECISION.
      if (leavingDecision && to !== "RUNNING") await move(owner, id, "RUNNING", {}, pane.id, "Question answered; resumed.");
      const reported = await move(owner, id, to, { ticket: input.ticket, worktree: input.worktree, branch: input.branch,
        blockedReason: to === "BLOCKED" || to === "NEEDS_DECISION" ? message : undefined }, pane.id, message);
      if (input.ticket) await event(owner, id, pane.id, "TICKET", input.ticket, { ticket: input.ticket });
      await event(owner, id, pane.id, "REPORT", input.message, { status: to });
      return { project: reported };
    },
    /** A running worker splits out one finding (a hunt's improvement, an independent fix) as a child project; no cap on how many. */
    async spawn(owner: string, pane: Pane, input: z.infer<typeof engineerSpawnSchema>) {
      const id = workerProject(pane);
      const parent = await project(owner, id);
      if (parent.paneId !== pane.id || parent.status !== "RUNNING") throw new SpaceConflictError(`Engineer project ${id} is ${parent.status} and not running on this pane.`);
      const result = await submit(owner, { kind: input.kind, title: input.title, brief: `${input.brief}\n\nSplit out of ${id} (${parent.title}).`, source: "LEAD", sourceRef: id,
        dedupeKey: `child:${id}:${input.key}`.slice(0, 500), priority: parent.priority, areas: input.areas, planId: parent.planId }, pane.id);
      if (!result.duplicateOf) await event(owner, id, pane.id, "NOTE", `Spawned ${result.project.id}: ${result.project.title}`, { kind: "CHILD_SPAWNED", childId: result.project.id });
      return result;
    },
    /** Starts the panel on the worktree's committed diff; its verdict lands as a REVIEW note the worker reads with space_engineer_project. */
    async requestReview(owner: string, pane: Pane, { worktree, base, evidence = [] }: z.input<typeof engineerReviewRequestSchema>) {
      const id = workerProject(pane);
      const current = await project(owner, id);
      if (current.paneId !== pane.id || current.status !== "RUNNING") throw new SpaceConflictError(`Engineer project ${id} is ${current.status} and not running on this pane.`);
      if (!reviewer) throw new SpaceConflictError("The review panel runs only on the stable instance (Claude and Gemini run in its worker).");
      if (engineerNeedsEvidence(current.areas) && !evidence.length) {
        throw new SpaceConflictError("This project changes the web app: take a screenshot or video of the change in your AGENT_PROOF room, keep it under agent-workspace/reports (never Agent Files), and pass it as evidence.");
      }
      await reviewer.checkEvidence(evidence);
      const { commit, diff, baseCommit } = await reviewer.read(worktree, base);
      const key = `${id}:${commit}:${base ?? ""}`;
      if (reviewsRunning.has(key)) return { started: false, commit };
      reviewsRunning.add(key);
      void reviewer.run(current, commit, diff)
        .then((verdicts) => ({ ...verdicts, base, baseCommit, evidence }))
        .then((review) => event(owner, id, pane.id, "NOTE", `Panel ${review.outcome} on ${commit.slice(0, 12)} against ${(base ?? "origin/dev") === "origin/dev" ? "dev" : base}: ${review.reviews.map((item) => item.verdict ? `${item.model} win ${item.verdict.win}, risk ${item.verdict.shippingRisk}` : `${item.model} missing (${item.failure})`).join("; ")}`, review))
        .catch(() => event(owner, id, pane.id, "NOTE", `Panel review of ${commit.slice(0, 12)} failed; request it again.`, { kind: "REVIEW_FAILED", commit, base }))
        .finally(() => reviewsRunning.delete(key));
      return { started: true, commit };
    },
    async ask(owner: string, pane: Pane, question: string) {
      const id = workerProject(pane);
      return { question: await event(owner, id, pane.id, "QUESTION", question) };
    },
    async answer(owner: string, questionId: string, answer: string, by: { role: "LEAD" | "OPERATOR" | "NOUS"; paneId: string | null }) {
      const question = (await repository.listEvents(owner, { types: ["QUESTION"] })).find((item) => item.id === questionId);
      if (!question) throw withHoldCode(new SpaceNotFoundError(`Question ${questionId} was not found.`), "QUESTION_GONE");
      const reply = await event(owner, question.projectId, by.paneId, "ANSWER", answer, { questionId, by: by.role });
      const found = question.projectId ? await repository.getProject(owner, question.projectId) : null;
      if (found) await resume(owner, found, by.paneId);
      return { answer: reply };
    },
    /** Nous's words to an open project, by its id: the answer its stop waits for, or a message its tab reads next. Null: it ended, or it waits for the operator (User-Protected Code). */
    async answerProject(owner: string, id: string, answer: string) {
      const found = await project(owner, id);
      const held = found.status === "NEEDS_DECISION" && (!found.paneId || (found.blockedReason ?? "").includes(PROTECTED_CODE));
      if (held || ENGINEER_CLOSED_STATUSES.includes(found.status)) return null;
      const [question] = await repository.listEvents(owner, { projectId: id, types: ["QUESTION"], limit: 1 });
      await event(owner, id, null, "ANSWER", answer, { by: "NOUS", ...(question && !(await answered(owner, id)) ? { questionId: question.id } : {}) });
      await resume(owner, found, null);
      return project(owner, id);
    },
    /** 22/12: an answer that came while another project held the areas was never tried again, so answered projects stood for up to 35 hours. */
    async resumeAnswered(owner: string) {
      for (const found of await repository.listProjects(owner, { statuses: ["NEEDS_DECISION", "BLOCKED"] })) {
        const [answer] = await repository.listEvents(owner, { projectId: found.id, types: ["ANSWER"], limit: 1 });
        // An answer older than this stop belongs to an earlier question.
        if (answer && answer.createdAt > found.updatedAt) await resume(owner, found, null);
      }
    },
    async widenAreas(owner: string, pane: Pane, areas: string[]) {
      const id = workerProject(pane);
      const area = engineerProtectedArea(areas);
      if (area) throw new SpaceConflictError(`${protectedReason(area)} Ask with space_engineer_ask; Nous takes it to the operator.`);
      const result = await repository.widenAreas(owner, id, areas);
      if (!result) throw new SpaceConflictError(`Engineer project ${id} is not running, so its areas cannot change.`);
      if ("conflict" in result) return { granted: false as const, heldBy: result.conflict.projectId, area: result.conflict.area };
      await event(owner, id, pane.id, "NOTE", `Areas widened: ${areas.join(", ")}`, { areas });
      return { granted: true as const, project: result.project };
    },

    // ---- memory (the copilot's own; Space Memory stays the shared one)
    async recall(owner: string, query: EngineerMemoryQuery) {
      const memories = await repository.listMemory(owner, query);
      await repository.touchMemories(owner, memories.map((memory) => memory.id));
      return memories;
    },
    remember: (owner: string, input: z.infer<typeof engineerMemoryCreateSchema>, source: "USER" | "AGENT", projectId: string | null = null) =>
      repository.upsertMemory({ ownerUserId: owner, ...input, source, projectId }),
    async forget(owner: string, id: string) {
      if (!(await repository.deleteMemory(owner, id))) throw new SpaceNotFoundError(`Memory ${id} was not found.`);
      return { deleted: true };
    },
    /** A worker's own project id, for its memory saves and reads. */
    workerProject
  };
}
export type EngineerCopilotService = ReturnType<typeof createEngineerCopilotService>;
