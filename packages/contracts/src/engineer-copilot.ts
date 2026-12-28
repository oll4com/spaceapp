import { z } from "zod";

// SpaceApp Engineer Copilot (plan clipboard:Gi_zzOto4H1X, design docs/plans/2026-12-05-engineer-copilot.md; operator 5/12
// nous_msg:8d9515827e4b4fe4b6fcbd66 and nous_msg:b777c8107d0f42d98c5c3748 «πολλά projects ταυτόχρονα όχι ενα»): Nous hands it every
// SpaceApp upgrade, automation, improvement, fix and check as a project; many projects run at once, each on its own worker pane.
// The Browser Host parses every pane row with the contracts it loaded at start, so the metadata is declared whole up front.
export const ENGINEER_COPILOT_PANE_MODE = "ENGINEER_COPILOT" as const;

const idOf = (prefix: string) => z.string().regex(new RegExp(`^${prefix}:[A-Za-z0-9_-]{6,80}$`));
const isoDateTime = z.string().datetime({ offset: true });
const text = (max: number) => z.string().trim().min(1).max(max);
export const engineerProjectIdSchema = idOf("engproj");
export const engineerMemoryIdSchema = idOf("engmem");
export const engineerEventIdSchema = idOf("engevt");
const paneIdSchema = idOf("pane");

/** Settings → Copilots → Use Engineer Copilot (operator 23/12): Off hands SpaceApp work out the way it goes without a lead pane; unset is On. */
export const engineerCopilotOn = (settings: { engineerCopilotEnabled?: boolean | undefined }): boolean => settings.engineerCopilotEnabled !== false;

// ---- pane metadata ------------------------------------------------------------------------------
/** The operator's 10 parallel upgrade projects (nous_msg:b777c810): the default; any higher number is the operator's (no cap). */
export const ENGINEER_DEFAULT_PARALLEL_LIMIT = 10;
export const engineerCopilotPaneSettingsSchema = z.object({
  /** No new worker opens while paused; running projects go on. */
  paused: z.boolean().default(false),
  parallelLimit: z.number().int().min(1).default(ENGINEER_DEFAULT_PARALLEL_LIMIT),
  /** Read by nothing since 23/12 (every project passes the lead's duplicate check); kept so stored settings still parse. */
  autoTriageSmall: z.boolean().optional()
}).strict();
export type EngineerCopilotPaneSettings = z.infer<typeof engineerCopilotPaneSettingsSchema>;

/** LEAD: the copilot pane (triage, review, settings). WORKER: a CLI pane running exactly one project. */
export const engineerPaneRoleSchema = z.enum(["LEAD", "WORKER"]);
export type EngineerPaneRole = z.infer<typeof engineerPaneRoleSchema>;
export const engineerCopilotPaneMetadataSchema = z.object({
  version: z.literal(1),
  role: engineerPaneRoleSchema.default("LEAD"),
  projectId: engineerProjectIdSchema.nullable().default(null),
  settings: engineerCopilotPaneSettingsSchema.default({ paused: false, parallelLimit: ENGINEER_DEFAULT_PARALLEL_LIMIT })
}).strict().refine((metadata) => metadata.role === "LEAD" ? metadata.projectId === null : metadata.projectId !== null,
  "A worker pane names its project; the lead pane names none.");
export type EngineerCopilotPaneMetadata = z.infer<typeof engineerCopilotPaneMetadataSchema>;
/** A worker is a CLI tab inside the lead pane (operator 23/12): ordinary pane lists, room caps and room counts leave it out. */
export const isEngineerTab = (pane: { engineerCopilotMetadata?: { role?: string } | null | undefined }): boolean => pane.engineerCopilotMetadata?.role === "WORKER";
/** What only the store's own caller (the Engineer pool) may set on a new pane; POST /api/panes drops it, so no request hides a pane. */
export type EngineerTabMark = { engineerCopilotMetadata?: EngineerCopilotPaneMetadata };
export const defaultEngineerCopilotPaneMetadata = (): EngineerCopilotPaneMetadata => engineerCopilotPaneMetadataSchema.parse({ version: 1 });
/** Panes never configured read as a lead with the defaults. */
export const resolveEngineerCopilotPaneMetadata = (metadata: EngineerCopilotPaneMetadata | null | undefined): EngineerCopilotPaneMetadata =>
  metadata ? engineerCopilotPaneMetadataSchema.parse(metadata) : defaultEngineerCopilotPaneMetadata();

// ---- projects -----------------------------------------------------------------------------------
export const ENGINEER_PROJECT_KINDS = ["UPGRADE", "AUTOMATION", "IMPROVEMENT", "FIX", "CHECK"] as const;
export const engineerProjectKindSchema = z.enum(ENGINEER_PROJECT_KINDS);
export const ENGINEER_PROJECT_SOURCES = ["NOUS", "GOAL", "REVIEW", "MONITORING", "SECURITY", "QUEUE", "GITHUB", "OPERATOR", "LEAD"] as const;
export const engineerProjectSourceSchema = z.enum(ENGINEER_PROJECT_SOURCES);
export const ENGINEER_PROJECT_STATUSES = ["QUEUED", "READY", "LEASED", "RUNNING", "WAITING_QUEUE", "BLOCKED", "NEEDS_DECISION", "DONE", "FAILED", "CANCELLED"] as const;
export const engineerProjectStatusSchema = z.enum(ENGINEER_PROJECT_STATUSES);
export type EngineerProjectStatus = z.infer<typeof engineerProjectStatusSchema>;
/** Holding a worker and its file areas: these count against the parallel limit. */
export const ENGINEER_ACTIVE_STATUSES: readonly EngineerProjectStatus[] = ["LEASED", "RUNNING", "WAITING_QUEUE"];
/** Finished: no longer counts for the duplicate guard. */
export const ENGINEER_CLOSED_STATUSES: readonly EngineerProjectStatus[] = ["DONE", "FAILED", "CANCELLED"];
/** Status moves the repository accepts; anything else is refused (null). LEASED→READY is the lease expiry, not a report; RUNNING and WAITING_QUEUE may stay (a report or another ticket); BLOCKED→RUNNING is its own worker resuming once its areas are free; NEEDS_DECISION→RUNNING once its question is answered (the service checks). */
export const ENGINEER_STATUS_MOVES: Readonly<Record<EngineerProjectStatus, readonly EngineerProjectStatus[]>> = {
  QUEUED: ["READY", "NEEDS_DECISION", "CANCELLED"],
  READY: ["QUEUED", "NEEDS_DECISION", "CANCELLED"],
  LEASED: ["RUNNING", "READY", "BLOCKED", "NEEDS_DECISION", "FAILED", "CANCELLED"],
  RUNNING: ["RUNNING", "WAITING_QUEUE", "BLOCKED", "NEEDS_DECISION", "DONE", "FAILED", "CANCELLED", "READY"],
  WAITING_QUEUE: ["WAITING_QUEUE", "RUNNING", "BLOCKED", "DONE", "FAILED", "CANCELLED", "READY"],
  BLOCKED: ["RUNNING", "READY", "CANCELLED", "FAILED"],
  NEEDS_DECISION: ["READY", "RUNNING", "CANCELLED"],
  DONE: [], FAILED: [], CANCELLED: []
};
/** 0 urgent (failed stable, live regression), 1 operator order, 2 goal/review/alert, 3 improvement. */
export const engineerPrioritySchema = z.number().int().min(0).max(3);
/** Leases run out after this without a heartbeat or report; a worker heartbeats every 10 minutes. */
export const ENGINEER_LEASE_MS = 30 * 60_000;
/** Lease expiries before a project is BLOCKED and goes to Nous. */
export const ENGINEER_MAX_ATTEMPTS = 3;

/** A repo-relative path or glob (`apps/api/src/nous/**`): no absolute paths, no `..`. */
export const engineerAreaSchema = z.string().trim().min(1).max(300)
  .regex(/^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9._\-/*{},@+]+$/, "Use a repo-relative path or glob, such as apps/api/src/nous/**.");
/** The worker models a project may require (the Engineer pool's two families); null on a project keeps the pool's own pick. */
export const ENGINEER_PROJECT_MODELS = ["claude:opus", "gpt-6-astra"] as const;
export const engineerProjectModelSchema = z.enum(ENGINEER_PROJECT_MODELS);
/** The model a project requires; any other stored value requires none. No code ever wrote `model` before this field (EngineerMovePatch.model had no caller; stable 0/609 rows set, 21/12), so no legacy row is pinned. */
export const engineerRequiredModel = (project: Pick<EngineerProject, "model">) => engineerProjectModelSchema.safeParse(project.model).data ?? null;
export const engineerProjectSchema = z.object({
  id: engineerProjectIdSchema,
  ownerUserId: z.string().min(1),
  kind: engineerProjectKindSchema,
  title: text(200),
  brief: text(20_000),
  source: engineerProjectSourceSchema,
  sourceRef: z.string().max(500).nullable(),
  dedupeKey: text(500),
  priority: engineerPrioritySchema,
  status: engineerProjectStatusSchema,
  planId: z.string().max(80).nullable(),
  areas: z.array(engineerAreaSchema),
  paneId: paneIdSchema.nullable(),
  worktree: z.string().max(500).nullable(),
  branch: z.string().max(200).nullable(),
  tickets: z.array(z.string().max(80)),
  /** The worker model the lead required at triage; the pool leases the project only on it. */
  model: z.string().max(120).nullable(),
  leaseUntil: isoDateTime.nullable(),
  attempts: z.number().int().min(0),
  blockedReason: z.string().max(2000).nullable(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  finishedAt: isoDateTime.nullable()
});
export type EngineerProject = z.infer<typeof engineerProjectSchema>;

/** What Nous (space_copilot_brief, copilot ENGINEER) and every intake hook send. */
export const engineerProjectSubmitSchema = z.object({
  kind: engineerProjectKindSchema,
  title: text(200),
  brief: text(20_000),
  source: engineerProjectSourceSchema,
  sourceRef: z.string().trim().min(1).max(500).nullable().default(null),
  dedupeKey: z.string().trim().min(1).max(500).nullable().default(null),
  priority: engineerPrioritySchema.default(2),
  areas: z.array(engineerAreaSchema).default([]),
  planId: z.string().trim().min(1).max(80).nullable().default(null),
  /** Set at submit, so a project that skips triage never leases on another model first. */
  model: engineerProjectModelSchema.nullable().default(null)
}).strict();
// `model` optional: intake hooks build inputs without parsing, and they require no model.
export type EngineerProjectSubmit = Omit<z.infer<typeof engineerProjectSubmitSchema>, "model"> & Partial<Pick<z.infer<typeof engineerProjectSubmitSchema>, "model">>;
/** S8: a Monitoring or Security agent's flag on its report that a card needs a SpaceApp code change; the report hands it to the Engineer Copilot. */
export const engineerFlagSchema = z.object({
  kind: engineerProjectKindSchema.default("FIX"), title: text(200), brief: text(20_000), areas: z.array(engineerAreaSchema).default([])
}).strict();
export type EngineerFlag = z.infer<typeof engineerFlagSchema>;

/**
 * The lead's duplicate check before a QUEUED project may open a tab (operator 23/12: about 150 of 251 cancelled projects were duplicates or
 * already done). `evidence`: what was looked at. `compared`: the projects of the same order (engineerSameOrder) the lead read and found different.
 */
export const engineerCheckSchema = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("NEW"), evidence: text(1000), compared: z.array(engineerProjectIdSchema).default([]) }).strict(),
  z.object({ outcome: z.literal("DUPLICATE_OF"), evidence: text(1000), projectId: engineerProjectIdSchema }).strict(),
  z.object({ outcome: z.literal("ALREADY_DONE"), evidence: text(1000) }).strict()
]);
export type EngineerCheck = z.infer<typeof engineerCheckSchema>;
type OrderKeys = Pick<EngineerProject, "id" | "dedupeKey" | "sourceRef" | "planId">;
/** Two projects, open or finished, that name the same key, source or plan. */
export const engineerSameOrder = (left: OrderKeys, right: OrderKeys): boolean => left.id !== right.id
  && (left.dedupeKey === right.dedupeKey || (left.sourceRef !== null && left.sourceRef === right.sourceRef) || (left.planId !== null && left.planId === right.planId));

/** The duplicate guard's key: the caller's, else source + reference, else the normalized title. */
export function engineerDedupeKey(input: Pick<EngineerProjectSubmit, "dedupeKey" | "source" | "sourceRef" | "title">): string {
  if (input.dedupeKey) return input.dedupeKey;
  if (input.sourceRef) return `${input.source.toLowerCase()}:${input.sourceRef}`;
  return `title:${input.title.toLowerCase().replace(/\s+/g, " ").trim()}`.slice(0, 500);
}

/** The literal part of an area before its first wildcard; a plain path is all literal. */
const literalPrefix = (area: string) => area.split(/[*{]/, 1)[0]!;
/**
 * Whether two areas may touch the same file.
 * shortcut: compares only the literal prefix before the first wildcard, so `*.md` overlaps every area and sibling globs with one
 * shared prefix collide; over-locking only delays a project, never lets two edit one file. Upgrade to real glob matching when
 * the Backlog tab shows projects waiting on false conflicts.
 */
export function engineerAreasOverlap(left: string, right: string): boolean {
  const a = literalPrefix(left);
  const b = literalPrefix(right);
  const under = (path: string, dir: string) => path === dir || path.startsWith(dir.endsWith("/") ? dir : `${dir}/`);
  if (a === left && b === right) return under(a, b) || under(b, a);
  if (a !== left && b !== right) return a.startsWith(b) || b.startsWith(a);
  const [glob, plain] = a !== left ? [a, b] : [b, a];
  return plain.startsWith(glob) || under(glob, plain);
}
/** The first held area one of `wanted` overlaps, or null. A project with no areas yet conflicts with nothing. */
export function engineerAreaConflict(wanted: readonly string[], held: readonly { projectId: string; areas: readonly string[] }[]): { projectId: string; area: string } | null {
  for (const project of held) for (const area of project.areas) if (wanted.some((own) => engineerAreasOverlap(own, area))) return { projectId: project.projectId, area };
  return null;
}
type Leasable = Pick<EngineerProject, "id" | "status" | "priority" | "areas" | "createdAt" | "model">;
/**
 * The next READY project to lease on `model`: highest priority, then oldest, skipping any whose areas overlap an active project's or
 * that requires another model, so a blocked project never holds the others back.
 */
export function engineerPickNext<T extends Leasable>(projects: readonly T[], model?: string): T | null {
  const held = projects.filter((project) => ENGINEER_ACTIVE_STATUSES.includes(project.status)).map((project) => ({ projectId: project.id, areas: project.areas }));
  const ready = projects.filter((project) => project.status === "READY" && [null, model].includes(engineerRequiredModel(project)))
    .sort((a, b) => a.priority - b.priority || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  return ready.find((project) => !engineerAreaConflict(project.areas, held)) ?? null;
}

// ---- memory and events --------------------------------------------------------------------------
export const ENGINEER_MEMORY_KINDS = ["LESSON", "RULE", "AREA_OWNER", "PLAYBOOK", "FACT"] as const;
export const engineerMemoryKindSchema = z.enum(ENGINEER_MEMORY_KINDS);
export const engineerMemorySchema = z.object({
  id: engineerMemoryIdSchema,
  ownerUserId: z.string().min(1),
  kind: engineerMemoryKindSchema,
  key: z.string().min(1).max(300).nullable(),
  text: text(4000),
  area: z.string().max(300).nullable(),
  tags: z.array(z.string().min(1).max(60)).max(20),
  source: z.enum(["USER", "AGENT"]),
  projectId: engineerProjectIdSchema.nullable(),
  pinned: z.boolean(),
  uses: z.number().int().min(0),
  lastUsedAt: isoDateTime.nullable(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime
});
export type EngineerMemory = z.infer<typeof engineerMemorySchema>;

export const ENGINEER_EVENT_TYPES = ["SUBMITTED", "DUPLICATE", "TRIAGED", "LEASED", "STARTED", "HEARTBEAT", "REPORT", "QUESTION", "ANSWER", "TICKET",
  "STATUS", "LEASE_EXPIRED", "NOTE", "SETTINGS_CHANGED"] as const;
export const engineerEventTypeSchema = z.enum(ENGINEER_EVENT_TYPES);
export type EngineerEventType = z.infer<typeof engineerEventTypeSchema>;
export const engineerEventSchema = z.object({
  id: engineerEventIdSchema,
  ownerUserId: z.string().min(1),
  projectId: engineerProjectIdSchema.nullable(),
  paneId: paneIdSchema.nullable(),
  type: engineerEventTypeSchema,
  message: text(2000),
  payload: z.record(z.string(), z.unknown()),
  createdAt: isoDateTime
});
export type EngineerEvent = z.infer<typeof engineerEventSchema>;

// ---- cross-family review panel (plan clipboard:wjbcnXYbOZBZ step 1-3): Opus builds, three model families judge the diff before the dev queue.
export const ENGINEER_REVIEW_FAMILIES = ["CLAUDE", "CODEX", "GEMINI"] as const;
export const engineerReviewFamilySchema = z.enum(ENGINEER_REVIEW_FAMILIES);
export type EngineerReviewFamily = z.infer<typeof engineerReviewFamilySchema>;
/** One reviewer's answer; win and shipping risk stay separate (a fix for a severe bug can still be a low-risk patch). */
export const engineerReviewVerdictSchema = z.object({
  win: z.enum(["HIGH", "MEDIUM", "LOW"]),
  /** LOW: you would ship this exact diff as is, with no fix, extra test or caveat; green CI alone is not LOW. */
  shippingRisk: z.enum(["LOW", "MEDIUM", "HIGH"]),
  complexityWorthIt: z.boolean(),
  findings: z.array(z.string().trim().min(1).max(1000))
}).strict();
export type EngineerReviewVerdict = z.infer<typeof engineerReviewVerdictSchema>;
/** Families that answered decide (operator 21/12: providers run out of tokens for days, so a silent family never blocks): SHIP when every answer is LOW risk
 * and worth its complexity, HOLD when one is not, MISSING when no family answered; MISSING lets the ticket through as before the panel. */
export const ENGINEER_REVIEW_OUTCOMES = ["SHIP", "HOLD", "MISSING"] as const;
export const engineerReviewEntrySchema = z.object({
  family: engineerReviewFamilySchema, model: z.string().min(1).max(120),
  verdict: engineerReviewVerdictSchema.nullable(), failure: z.string().max(300).nullable()
}).strict();
export type EngineerReviewEntry = z.infer<typeof engineerReviewEntrySchema>;
/** Proof of a UI change the worker took in its AGENT_PROOF room; the file stays under agent-workspace/reports, never in Agent Files. */
export const engineerEvidenceSchema = z.object({ kind: z.enum(["SCREENSHOT", "VIDEO"]), path: z.string().trim().min(1).max(500) }).strict();
export type EngineerEvidence = z.infer<typeof engineerEvidenceSchema>;
/** A project that touches the web app shows its change before the panel reviews it. */
export const engineerNeedsEvidence = (areas: readonly string[]) => areas.some((area) => engineerAreasOverlap(area, "apps/web/**"));
/** Kept as a NOTE event's payload. shortcut: the events table's type CHECK changes only in an N+1 release (migrations-n1-compatible); give REVIEW its own event type then. */
export const engineerReviewSchema = z.object({
  kind: z.literal("REVIEW"),
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  outcome: z.enum(ENGINEER_REVIEW_OUTCOMES),
  reviews: z.array(engineerReviewEntrySchema),
  base: z.string().max(200).optional(),
  // The merge-base the panel diffed from; the queue gate ships only when it is on the ticket's target (an update-ref'd base would shrink the diff).
  baseCommit: z.string().regex(/^[0-9a-f]{40}$/).optional(),
  evidence: z.array(engineerEvidenceSchema).default([])
}).strict();
export type EngineerReview = z.infer<typeof engineerReviewSchema>;

export function engineerReviewOutcome(reviews: readonly EngineerReviewEntry[]): EngineerReview["outcome"] {
  const verdicts = ENGINEER_REVIEW_FAMILIES.flatMap((family) => reviews.find((review) => review.family === family)?.verdict ?? []);
  if (!verdicts.length) return "MISSING";
  return verdicts.every((verdict) => verdict.shippingRisk === "LOW" && verdict.complexityWorthIt) ? "SHIP" : "HOLD";
}
