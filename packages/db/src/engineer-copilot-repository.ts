import { randomBytes } from "node:crypto";
import {
  ENGINEER_ACTIVE_STATUSES, ENGINEER_CLOSED_STATUSES, ENGINEER_LEASE_MS, ENGINEER_MAX_ATTEMPTS, ENGINEER_STATUS_MOVES, engineerAreaConflict, engineerDedupeKey, engineerPickNext,
  type EngineerEvent, type EngineerEventType, type EngineerMemory, type EngineerProject, type EngineerProjectStatus, type EngineerProjectSubmit
} from "@space/contracts";
import { rollbackKeepingError } from "./rollback.js";
import { createSpacePgPool, type PgClientLike, type PgPoolLike } from "./space-store.js";

// SpaceApp Engineer Copilot storage (migration 0438, plan clipboard:Gi_zzOto4H1X S2): the projects Nous hands it, many at once, each
// with a lease and its file areas; the copilot's own memory and the project feed. The lease and area rules live in contracts
// (engineerPickNext, engineerAreaConflict) so both stores decide alike. Postgres live, in-memory for tests.

const newId = (prefix: string) => `${prefix}:${randomBytes(9).toString("base64url")}`;
const copy = <T>(row: T): T => structuredClone(row);
const plusMs = (at: string, ms: number) => new Date(Date.parse(at) + ms).toISOString();
const isActive = (status: EngineerProjectStatus) => ENGINEER_ACTIVE_STATUSES.includes(status);

export interface EngineerProjectFilter { statuses?: EngineerProjectStatus[]; /** No limit: every matching project. */ limit?: number; /** Newest updated first (a page of finished projects). */ recent?: boolean }
/** `model: null` clears the required model; an omitted one keeps it. */
export type EngineerTriagePatch = Partial<Pick<EngineerProject, "kind" | "title" | "brief" | "priority" | "areas" | "planId" | "model">>;
/** Fields a status move may set alongside the status. */
/** No `model`: it is the model the lead required at triage, never the running worker's. */
export type EngineerMovePatch = Partial<Pick<EngineerProject, "paneId" | "worktree" | "branch" | "blockedReason">> & { ticket?: string };
export type EngineerMemoryCreateRecord = Omit<EngineerMemory, "id" | "uses" | "lastUsedAt" | "createdAt" | "updatedAt">;
export interface EngineerMemoryQuery { query?: string | null; kinds?: EngineerMemory["kind"][]; area?: string | null; limit?: number }
export type EngineerEventCreateRecord = Omit<EngineerEvent, "id" | "createdAt">;
export interface EngineerEventFilter { projectId?: string; types?: EngineerEventType[]; limit?: number }
/** `kept`: its CLI tab is still open, so it holds the project for one more lease. */
export interface EngineerLeaseExpiry { requeued: EngineerProject[]; blocked: EngineerProject[]; kept: EngineerProject[] }

export interface EngineerCopilotRepository {
  /** A new project, or the open project with the same dedupe key (`duplicate: true`) and a DUPLICATE event on it. */
  submit(owner: string, input: EngineerProjectSubmit, status: "QUEUED" | "READY"): Promise<{ project: EngineerProject; duplicate: boolean }>;
  getProject(owner: string, id: string): Promise<EngineerProject | null>;
  /** Priority, then oldest first. */
  listProjects(owner: string, filter: EngineerProjectFilter): Promise<EngineerProject[]>;
  /** Changes a QUEUED or READY project and makes it READY; null otherwise. */
  triage(owner: string, id: string, patch: EngineerTriagePatch): Promise<EngineerProject | null>;
  /** The next READY project whose areas no active project holds becomes LEASED (one owner-wide lock, so two ticks never take one area twice). */
  /** The next READY project with free areas that requires no model or `model`. */
  leaseNext(owner: string, leaseMs: number, model: string): Promise<EngineerProject | null>;
  /** A move ENGINEER_STATUS_MOVES allows; an active target renews the lease, READY frees the pane, a closed one stamps finishedAt. Null if refused. */
  move(owner: string, id: string, to: EngineerProjectStatus, patch: EngineerMovePatch, leaseMs: number): Promise<EngineerProject | null>;
  /** The worker's heartbeat: renews an active project's lease while `paneId` is its pane; null otherwise. */
  renewLease(owner: string, id: string, paneId: string, leaseMs: number): Promise<EngineerProject | null>;
  /** A quota handover: an open project held by `fromPaneId` moves to `toPaneId` in one write (an active one's lease renewed); null if another pane holds it. */
  transferPane(owner: string, id: string, fromPaneId: string, toPaneId: string, leaseMs: number): Promise<EngineerProject | null>;
  /** Adds areas to an active project, or names the project that holds one of them. */
  widenAreas(owner: string, id: string, areas: string[]): Promise<{ project: EngineerProject } | { conflict: { projectId: string; area: string } } | null>;
  /** Active projects past their lease (attempts + 1): held by an open tab (`openPanes`) they get one more lease on it, else they go back to READY; BLOCKED once attempts reach ENGINEER_MAX_ATTEMPTS. */
  expireLeases(openPanes?: readonly string[]): Promise<EngineerLeaseExpiry>;
  countActive(owner: string): Promise<number>;
  listMemory(owner: string, query: EngineerMemoryQuery): Promise<EngineerMemory[]>;
  /** Inserts, or replaces the memory with the same kind, key and area. */
  upsertMemory(input: EngineerMemoryCreateRecord): Promise<EngineerMemory>;
  deleteMemory(owner: string, id: string): Promise<boolean>;
  touchMemories(owner: string, ids: string[]): Promise<void>;
  createEvent(input: EngineerEventCreateRecord): Promise<EngineerEvent>;
  /** Newest first. */
  listEvents(owner: string, filter: EngineerEventFilter): Promise<EngineerEvent[]>;
  dispose(): Promise<void>;
}

const projectOrder = (a: EngineerProject, b: EngineerProject) => a.priority - b.priority || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
const tokens = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((token) => token.length > 1);
function moved(project: EngineerProject, to: EngineerProjectStatus, patch: EngineerMovePatch, leaseMs: number, at: string): EngineerProject {
  const { ticket, ...fields } = patch;
  const next: EngineerProject = { ...project, ...Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined && value !== null)), status: to, updatedAt: at };
  if (ticket && !next.tickets.includes(ticket)) next.tickets = [...next.tickets, ticket];
  next.leaseUntil = isActive(to) ? plusMs(at, leaseMs) : null;
  if (to === "READY") next.paneId = null;
  if (ENGINEER_CLOSED_STATUSES.includes(to)) next.finishedAt = at;
  return next;
}

export class InMemoryEngineerCopilotRepository implements EngineerCopilotRepository {
  private projects = new Map<string, EngineerProject>();
  private memories = new Map<string, EngineerMemory>();
  private events = new Map<string, EngineerEvent>();
  constructor(private now: () => string = () => new Date().toISOString()) {}
  private owned(owner: string) { return [...this.projects.values()].filter((row) => row.ownerUserId === owner); }

  async submit(owner: string, input: EngineerProjectSubmit, status: "QUEUED" | "READY") {
    const dedupeKey = engineerDedupeKey(input);
    const open = this.owned(owner).find((row) => row.dedupeKey === dedupeKey && !ENGINEER_CLOSED_STATUSES.includes(row.status));
    if (open) {
      await this.createEvent({ ownerUserId: owner, projectId: open.id, paneId: null, type: "DUPLICATE", message: input.title, payload: { source: input.source, sourceRef: input.sourceRef } });
      return { project: copy(open), duplicate: true };
    }
    const at = this.now();
    const project: EngineerProject = { id: newId("engproj"), ownerUserId: owner, kind: input.kind, title: input.title, brief: input.brief, source: input.source,
      sourceRef: input.sourceRef, dedupeKey, priority: input.priority, status, planId: input.planId, areas: [...input.areas], paneId: null, worktree: null, branch: null,
      tickets: [], model: input.model ?? null, leaseUntil: null, attempts: 0, blockedReason: null, createdAt: at, updatedAt: at, finishedAt: null };
    this.projects.set(project.id, project);
    return { project: copy(project), duplicate: false };
  }
  async getProject(owner: string, id: string) { const row = this.projects.get(id); return row?.ownerUserId === owner ? copy(row) : null; }
  async listProjects(owner: string, filter: EngineerProjectFilter) {
    return this.owned(owner).filter((row) => !filter.statuses?.length || filter.statuses.includes(row.status))
      .sort((a, b) => (filter.recent ? b.updatedAt.localeCompare(a.updatedAt) : 0) || projectOrder(a, b)).slice(0, filter.limit).map(copy);
  }
  async triage(owner: string, id: string, patch: EngineerTriagePatch) {
    const row = this.projects.get(id);
    if (row?.ownerUserId !== owner || !["QUEUED", "READY"].includes(row.status)) return null;
    const next = { ...row, ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined && value !== null)), status: "READY" as const, updatedAt: this.now() };
    if (patch.model === null) next.model = null;
    this.projects.set(id, next);
    return copy(next);
  }
  async leaseNext(owner: string, leaseMs: number, model: string) {
    const pick = engineerPickNext(this.owned(owner), model);
    if (!pick) return null;
    const next = moved(pick, "LEASED", {}, leaseMs, this.now());
    this.projects.set(pick.id, next);
    return copy(next);
  }
  async move(owner: string, id: string, to: EngineerProjectStatus, patch: EngineerMovePatch, leaseMs: number) {
    const row = this.projects.get(id);
    if (row?.ownerUserId !== owner || !ENGINEER_STATUS_MOVES[row.status].includes(to)) return null;
    const next = moved(row, to, patch, leaseMs, this.now());
    this.projects.set(id, next);
    return copy(next);
  }
  async renewLease(owner: string, id: string, paneId: string, leaseMs: number) {
    const row = this.projects.get(id);
    if (row?.ownerUserId !== owner || !isActive(row.status) || row.paneId !== paneId) return null;
    const at = this.now();
    const next = { ...row, leaseUntil: plusMs(at, leaseMs), updatedAt: at };
    this.projects.set(id, next);
    return copy(next);
  }
  async transferPane(owner: string, id: string, fromPaneId: string, toPaneId: string, leaseMs: number) {
    const row = this.projects.get(id);
    if (row?.ownerUserId !== owner || ENGINEER_CLOSED_STATUSES.includes(row.status) || row.paneId !== fromPaneId) return null;
    const at = this.now();
    const next = { ...row, paneId: toPaneId, leaseUntil: isActive(row.status) ? plusMs(at, leaseMs) : row.leaseUntil, updatedAt: at };
    this.projects.set(id, next);
    return copy(next);
  }
  async widenAreas(owner: string, id: string, areas: string[]) {
    const row = this.projects.get(id);
    if (row?.ownerUserId !== owner || !isActive(row.status)) return null;
    const held = this.owned(owner).filter((other) => other.id !== id && isActive(other.status)).map((other) => ({ projectId: other.id, areas: other.areas }));
    const conflict = engineerAreaConflict(areas, held);
    if (conflict) return { conflict };
    const next = { ...row, areas: [...new Set([...row.areas, ...areas])], updatedAt: this.now() };
    this.projects.set(id, next);
    return { project: copy(next) };
  }
  async expireLeases(openPanes: readonly string[] = []) {
    const at = this.now();
    const result: EngineerLeaseExpiry = { requeued: [], blocked: [], kept: [] };
    for (const row of this.projects.values()) {
      if (!isActive(row.status) || !row.leaseUntil || row.leaseUntil >= at) continue;
      const attempts = row.attempts + 1;
      const blocked = attempts >= ENGINEER_MAX_ATTEMPTS;
      const kept = row.paneId !== null && openPanes.includes(row.paneId);
      const next: EngineerProject = { ...row, attempts, status: blocked ? "BLOCKED" : kept ? row.status : "READY", paneId: kept ? row.paneId : null,
        leaseUntil: kept && !blocked ? plusMs(at, ENGINEER_LEASE_MS) : null, updatedAt: at,
        blockedReason: blocked ? `Lease ran out ${attempts} times without a heartbeat.` : row.blockedReason };
      this.projects.set(row.id, next);
      (blocked ? result.blocked : kept ? result.kept : result.requeued).push(copy(next));
    }
    return result;
  }
  async countActive(owner: string) { return this.owned(owner).filter((row) => isActive(row.status)).length; }

  async listMemory(owner: string, query: EngineerMemoryQuery) {
    const words = tokens(query.query ?? "");
    const score = (row: EngineerMemory) => {
      if (!words.length) return 0;
      const haystack = new Set(tokens(`${row.key ?? ""} ${row.text} ${row.area ?? ""} ${row.tags.join(" ")}`));
      return words.filter((word) => haystack.has(word)).length / words.length;
    };
    return [...this.memories.values()].filter((row) => row.ownerUserId === owner && (!query.kinds?.length || query.kinds.includes(row.kind))
      && (!query.area || !row.area || row.area === query.area) && (!words.length || score(row) > 0))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || score(b) - score(a) || b.uses - a.uses || b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, query.limit).map(copy);
  }
  async upsertMemory(input: EngineerMemoryCreateRecord) {
    const at = this.now();
    const existing = input.key ? [...this.memories.values()].find((row) => row.ownerUserId === input.ownerUserId && row.kind === input.kind && row.key === input.key && row.area === input.area) : undefined;
    if (existing) {
      const next = { ...existing, text: input.text, tags: input.tags.length ? input.tags : existing.tags, source: input.source, projectId: input.projectId ?? existing.projectId,
        pinned: existing.pinned || input.pinned, updatedAt: at };
      this.memories.set(existing.id, next);
      return copy(next);
    }
    const row: EngineerMemory = { ...copy(input), id: newId("engmem"), uses: 0, lastUsedAt: null, createdAt: at, updatedAt: at };
    this.memories.set(row.id, row);
    return copy(row);
  }
  async deleteMemory(owner: string, id: string) { return this.memories.get(id)?.ownerUserId === owner ? this.memories.delete(id) : false; }
  async touchMemories(owner: string, ids: string[]) {
    for (const id of ids) { const row = this.memories.get(id); if (row?.ownerUserId === owner) this.memories.set(id, { ...row, uses: row.uses + 1, lastUsedAt: this.now() }); }
  }
  async createEvent(input: EngineerEventCreateRecord) {
    const row: EngineerEvent = { ...copy(input), id: newId("engevt"), createdAt: this.now() };
    this.events.set(row.id, row);
    return copy(row);
  }
  async listEvents(owner: string, filter: EngineerEventFilter) {
    return [...this.events.values()].filter((row) => row.ownerUserId === owner && (!filter.projectId || row.projectId === filter.projectId)
      && (!filter.types?.length || filter.types.includes(row.type)))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)).slice(0, filter.limit).map(copy);
  }
  async dispose() {}
}

// ---- Postgres ------------------------------------------------------------------------------------
const iso = (value: unknown) => value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
const isoOrNull = (value: unknown) => value === null || value === undefined ? null : iso(value);
const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
function searchText(query: string | null | undefined): string | null {
  const text = (query ?? "").replace(/[^\p{L}\p{N}\s'"@.-]+/gu, " ").trim();
  return text.length > 0 ? text.slice(0, 500) : null;
}
const PROJECT_COLUMNS = `id, owner_user_id AS "ownerUserId", kind, title, brief, source, source_ref AS "sourceRef", dedupe_key AS "dedupeKey", priority, status,
  plan_id AS "planId", areas, pane_id AS "paneId", worktree, branch, tickets, model, lease_until AS "leaseUntil", attempts, blocked_reason AS "blockedReason",
  created_at AS "createdAt", updated_at AS "updatedAt", finished_at AS "finishedAt"`;
const MEMORY_COLUMNS = `id, owner_user_id AS "ownerUserId", kind, key, text, area, tags, source, project_id AS "projectId", pinned, uses, last_used_at AS "lastUsedAt",
  created_at AS "createdAt", updated_at AS "updatedAt"`;
const EVENT_COLUMNS = `id, owner_user_id AS "ownerUserId", project_id AS "projectId", pane_id AS "paneId", type, message, payload, created_at AS "createdAt"`;
const projectRow = (raw: Record<string, unknown>): EngineerProject => ({ ...(raw as unknown as EngineerProject), priority: Number(raw.priority), attempts: Number(raw.attempts),
  areas: (raw.areas as string[] | null) ?? [], tickets: (raw.tickets as string[] | null) ?? [], leaseUntil: isoOrNull(raw.leaseUntil), createdAt: iso(raw.createdAt),
  updatedAt: iso(raw.updatedAt), finishedAt: isoOrNull(raw.finishedAt) });
const memoryRow = (raw: Record<string, unknown>): EngineerMemory => ({ ...(raw as unknown as EngineerMemory), tags: (raw.tags as string[] | null) ?? [], uses: Number(raw.uses),
  lastUsedAt: isoOrNull(raw.lastUsedAt), createdAt: iso(raw.createdAt), updatedAt: iso(raw.updatedAt) });
const eventRow = (raw: Record<string, unknown>): EngineerEvent => ({ ...(raw as unknown as EngineerEvent), payload: object(raw.payload), createdAt: iso(raw.createdAt) });
const ACTIVE_SQL = `status IN (${ENGINEER_ACTIVE_STATUSES.map((status) => `'${status}'`).join(",")})`;

export class PostgresEngineerCopilotRepository implements EngineerCopilotRepository {
  constructor(private pool: PgPoolLike, private now: () => string = () => new Date().toISOString()) {}
  static fromConnectionString(url: string) { return new PostgresEngineerCopilotRepository(createSpacePgPool(url, { max: 2 })); }
  private async one<T>(sql: string, values: unknown[], map: (raw: Record<string, unknown>) => T, client: PgClientLike = this.pool): Promise<T | null> {
    const row = (await client.query<Record<string, unknown>>(sql, values)).rows[0];
    return row ? map(row) : null;
  }
  private async many<T>(sql: string, values: unknown[], map: (raw: Record<string, unknown>) => T, client: PgClientLike = this.pool): Promise<T[]> {
    return (await client.query<Record<string, unknown>>(sql, values)).rows.map(map);
  }
  /** One transaction holding the owner's project lock, so lease and area decisions never race (two pool ticks, two API workers). */
  private async ownerLocked<T>(owner: string, operation: (client: PgClientLike) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    let rollbackFailed = false;
    await client.query("BEGIN");
    try {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('engineer_copilot_projects:' || $1))", [owner]);
      const result = await operation(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      const rollback = await rollbackKeepingError(client, error);
      rollbackFailed = rollback.failed;
      throw rollback.error;
    } finally {
      client.release?.(rollbackFailed || undefined);
    }
  }

  async submit(owner: string, input: EngineerProjectSubmit, status: "QUEUED" | "READY"): Promise<{ project: EngineerProject; duplicate: boolean }> {
    const dedupeKey = engineerDedupeKey(input);
    const created = await this.one(`INSERT INTO engineer_copilot_projects(id, owner_user_id, kind, title, brief, source, source_ref, dedupe_key, priority, status, plan_id, areas, created_at, updated_at, model)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::text[],$13::timestamptz,$13::timestamptz,$14)
      ON CONFLICT (owner_user_id, dedupe_key) WHERE status NOT IN ('DONE','FAILED','CANCELLED') DO NOTHING RETURNING ${PROJECT_COLUMNS}`,
    [newId("engproj"), owner, input.kind, input.title, input.brief, input.source, input.sourceRef, dedupeKey, input.priority, status, input.planId, input.areas, this.now(), input.model ?? null], projectRow);
    if (created) return { project: created, duplicate: false };
    const open = await this.one(`SELECT ${PROJECT_COLUMNS} FROM engineer_copilot_projects WHERE owner_user_id=$1 AND dedupe_key=$2
      AND status NOT IN ('DONE','FAILED','CANCELLED')`, [owner, dedupeKey], projectRow);
    // The open twin closed between the insert and this read: submit once more.
    if (!open) return this.submit(owner, input, status);
    await this.createEvent({ ownerUserId: owner, projectId: open.id, paneId: null, type: "DUPLICATE", message: input.title, payload: { source: input.source, sourceRef: input.sourceRef } });
    return { project: open, duplicate: true };
  }
  getProject(owner: string, id: string) { return this.one(`SELECT ${PROJECT_COLUMNS} FROM engineer_copilot_projects WHERE owner_user_id=$1 AND id=$2`, [owner, id], projectRow); }
  listProjects(owner: string, filter: EngineerProjectFilter) {
    return this.many(`SELECT ${PROJECT_COLUMNS} FROM engineer_copilot_projects WHERE owner_user_id=$1 AND ($2::text[] IS NULL OR status = ANY($2::text[]))
      ORDER BY CASE WHEN $4::boolean THEN updated_at END DESC NULLS LAST, priority, created_at, id LIMIT $3`, [owner, filter.statuses?.length ? filter.statuses : null, filter.limit ?? null, filter.recent ?? false], projectRow);
  }
  triage(owner: string, id: string, patch: EngineerTriagePatch) {
    return this.one(`UPDATE engineer_copilot_projects SET kind=coalesce($3, kind), title=coalesce($4, title), brief=coalesce($5, brief), priority=coalesce($6, priority),
        areas=coalesce($7::text[], areas), plan_id=coalesce($8, plan_id), model=CASE WHEN $11::boolean THEN $10::text ELSE model END, status='READY', updated_at=$9::timestamptz
      WHERE owner_user_id=$1 AND id=$2 AND status IN ('QUEUED','READY') RETURNING ${PROJECT_COLUMNS}`,
    [owner, id, patch.kind ?? null, patch.title ?? null, patch.brief ?? null, patch.priority ?? null, patch.areas ?? null, patch.planId ?? null, this.now(), patch.model ?? null, patch.model !== undefined], projectRow);
  }
  leaseNext(owner: string, leaseMs: number, model: string) {
    return this.ownerLocked(owner, async (client) => {
      const candidates = await this.many(`SELECT ${PROJECT_COLUMNS} FROM engineer_copilot_projects WHERE owner_user_id=$1 AND (status='READY' OR ${ACTIVE_SQL})`,
        [owner], projectRow, client);
      const pick = engineerPickNext(candidates, model);
      if (!pick) return null;
      const at = this.now();
      // Triage takes no owner lock: the lease refuses a row whose required model changed since it was read.
      return this.one(`UPDATE engineer_copilot_projects SET status='LEASED', lease_until=$3::timestamptz, updated_at=$4::timestamptz
        WHERE owner_user_id=$1 AND id=$2 AND status='READY' AND model IS NOT DISTINCT FROM $5::text RETURNING ${PROJECT_COLUMNS}`, [owner, pick.id, plusMs(at, leaseMs), at, pick.model], projectRow, client);
    });
  }
  async move(owner: string, id: string, to: EngineerProjectStatus, patch: EngineerMovePatch, leaseMs: number) {
    const from = (Object.keys(ENGINEER_STATUS_MOVES) as EngineerProjectStatus[]).filter((status) => ENGINEER_STATUS_MOVES[status].includes(to));
    if (!from.length) return null;
    const at = this.now();
    // $5 must stay referenced (READY clears the pane): an unused parameter fails with "could not determine data type of parameter $5".
    return this.one(`UPDATE engineer_copilot_projects SET status=$3, pane_id=CASE WHEN $3 = 'READY' THEN NULL ELSE coalesce($5::text, pane_id) END, worktree=coalesce($6, worktree), branch=coalesce($7, branch),
        blocked_reason=coalesce($8, blocked_reason), tickets=CASE WHEN $9::text IS NULL OR $9 = ANY(tickets) THEN tickets ELSE array_append(tickets, $9) END,
        lease_until=$10::timestamptz, finished_at=CASE WHEN $11 THEN $12::timestamptz ELSE finished_at END, updated_at=$12::timestamptz
      WHERE owner_user_id=$1 AND id=$2 AND status = ANY($4::text[]) RETURNING ${PROJECT_COLUMNS}`,
    [owner, id, to, from, patch.paneId ?? null, patch.worktree ?? null, patch.branch ?? null, patch.blockedReason ?? null, patch.ticket ?? null,
      isActive(to) ? plusMs(at, leaseMs) : null, ENGINEER_CLOSED_STATUSES.includes(to), at], projectRow);
  }
  renewLease(owner: string, id: string, paneId: string, leaseMs: number) {
    const at = this.now();
    return this.one(`UPDATE engineer_copilot_projects SET lease_until=$4::timestamptz, updated_at=$5::timestamptz
      WHERE owner_user_id=$1 AND id=$2 AND pane_id=$3 AND ${ACTIVE_SQL} RETURNING ${PROJECT_COLUMNS}`, [owner, id, paneId, plusMs(at, leaseMs), at], projectRow);
  }
  transferPane(owner: string, id: string, fromPaneId: string, toPaneId: string, leaseMs: number) {
    const at = this.now();
    return this.one(`UPDATE engineer_copilot_projects SET pane_id=$4, lease_until=CASE WHEN ${ACTIVE_SQL} THEN $5::timestamptz ELSE lease_until END, updated_at=$6::timestamptz
      WHERE owner_user_id=$1 AND id=$2 AND pane_id=$3 AND status <> ALL($7::text[]) RETURNING ${PROJECT_COLUMNS}`,
    [owner, id, fromPaneId, toPaneId, plusMs(at, leaseMs), at, [...ENGINEER_CLOSED_STATUSES]], projectRow);
  }
  widenAreas(owner: string, id: string, areas: string[]) {
    return this.ownerLocked(owner, async (client) => {
      const active = await this.many(`SELECT ${PROJECT_COLUMNS} FROM engineer_copilot_projects WHERE owner_user_id=$1 AND ${ACTIVE_SQL}`, [owner], projectRow, client);
      if (!active.some((project) => project.id === id)) return null;
      const conflict = engineerAreaConflict(areas, active.filter((project) => project.id !== id).map((project) => ({ projectId: project.id, areas: project.areas })));
      if (conflict) return { conflict };
      const project = await this.one(`UPDATE engineer_copilot_projects SET areas=ARRAY(SELECT area FROM unnest(areas || $3::text[]) WITH ORDINALITY AS t(area, n) GROUP BY area ORDER BY min(n)), updated_at=$4::timestamptz
        WHERE owner_user_id=$1 AND id=$2 RETURNING ${PROJECT_COLUMNS}`, [owner, id, areas, this.now()], projectRow, client);
      return project ? { project } : null;
    });
  }
  async expireLeases(openPanes: readonly string[] = []) {
    const at = this.now();
    const rows = await this.many(`UPDATE engineer_copilot_projects SET attempts=attempts+1, updated_at=$1::timestamptz,
        pane_id=CASE WHEN pane_id = ANY($3::text[]) THEN pane_id END,
        lease_until=CASE WHEN attempts+1 < $2 AND pane_id = ANY($3::text[]) THEN $4::timestamptz END,
        status=CASE WHEN attempts+1 >= $2 THEN 'BLOCKED' WHEN pane_id = ANY($3::text[]) THEN status ELSE 'READY' END,
        blocked_reason=CASE WHEN attempts+1 >= $2 THEN 'Lease ran out ' || (attempts+1) || ' times without a heartbeat.' ELSE blocked_reason END
      WHERE ${ACTIVE_SQL} AND lease_until < $1::timestamptz RETURNING ${PROJECT_COLUMNS}`, [at, ENGINEER_MAX_ATTEMPTS, openPanes, plusMs(at, ENGINEER_LEASE_MS)], projectRow);
    return { requeued: rows.filter((row) => row.status === "READY"), blocked: rows.filter((row) => row.status === "BLOCKED"), kept: rows.filter((row) => isActive(row.status)) };
  }
  async countActive(owner: string) {
    const row = (await this.pool.query<{ count: string }>(`SELECT count(*) AS count FROM engineer_copilot_projects WHERE owner_user_id=$1 AND ${ACTIVE_SQL}`, [owner])).rows[0];
    return Number(row?.count ?? 0);
  }

  listMemory(owner: string, query: EngineerMemoryQuery) {
    const text = searchText(query.query);
    return this.many(`SELECT ${MEMORY_COLUMNS} FROM engineer_copilot_memory WHERE owner_user_id=$1 AND ($3::text[] IS NULL OR kind = ANY($3::text[]))
        AND ($4::text IS NULL OR area IS NULL OR area=$4) AND ($2::text IS NULL OR search @@ websearch_to_tsquery('simple', $2))
      ORDER BY pinned DESC, CASE WHEN $2::text IS NULL THEN 0 ELSE ts_rank(search, websearch_to_tsquery('simple', $2)) END DESC, uses DESC, updated_at DESC LIMIT $5`,
    [owner, text, query.kinds?.length ? query.kinds : null, query.area ?? null, query.limit ?? null], memoryRow);
  }
  async upsertMemory(input: EngineerMemoryCreateRecord) {
    return (await this.one(`INSERT INTO engineer_copilot_memory(id, owner_user_id, kind, key, text, area, tags, source, project_id, pinned)
      VALUES ($1,$2,$3,$4,$5,$6,$7::text[],$8,$9,$10)
      ON CONFLICT (owner_user_id, kind, key, scope) WHERE key IS NOT NULL DO UPDATE SET text = EXCLUDED.text,
        tags = CASE WHEN cardinality(EXCLUDED.tags) > 0 THEN EXCLUDED.tags ELSE engineer_copilot_memory.tags END, source = EXCLUDED.source,
        project_id = coalesce(EXCLUDED.project_id, engineer_copilot_memory.project_id), pinned = engineer_copilot_memory.pinned OR EXCLUDED.pinned, updated_at = now()
      RETURNING ${MEMORY_COLUMNS}`,
    [newId("engmem"), input.ownerUserId, input.kind, input.key, input.text, input.area, input.tags, input.source, input.projectId, input.pinned], memoryRow))!;
  }
  async deleteMemory(owner: string, id: string) {
    return ((await this.pool.query("DELETE FROM engineer_copilot_memory WHERE owner_user_id=$1 AND id=$2", [owner, id])) as { rowCount?: number | null }).rowCount! > 0;
  }
  async touchMemories(owner: string, ids: string[]) {
    if (ids.length) await this.pool.query("UPDATE engineer_copilot_memory SET uses = uses + 1, last_used_at = now() WHERE owner_user_id=$1 AND id = ANY($2::text[])", [owner, ids]);
  }
  async createEvent(input: EngineerEventCreateRecord) {
    return (await this.one(`INSERT INTO engineer_copilot_events(id, owner_user_id, project_id, pane_id, type, message, payload) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)
      RETURNING ${EVENT_COLUMNS}`, [newId("engevt"), input.ownerUserId, input.projectId, input.paneId, input.type, input.message, JSON.stringify(input.payload)], eventRow))!;
  }
  listEvents(owner: string, filter: EngineerEventFilter) {
    return this.many(`SELECT ${EVENT_COLUMNS} FROM engineer_copilot_events WHERE owner_user_id=$1 AND ($2::text IS NULL OR project_id=$2)
        AND ($3::text[] IS NULL OR type = ANY($3::text[])) ORDER BY created_at DESC, id DESC LIMIT $4`,
    [owner, filter.projectId ?? null, filter.types?.length ? filter.types : null, filter.limit ?? null], eventRow);
  }
  async dispose() { await (this.pool as PgPoolLike & { end?: () => Promise<void> }).end?.(); }
}
