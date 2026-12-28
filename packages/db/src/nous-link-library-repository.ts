import { randomUUID } from "node:crypto";
import type { NousLink, NousLinkMessage, NousLinkPoint, NousLinkSource } from "@space/contracts";
import { createSpacePgPool, type PgPoolLike } from "./space-store.js";

// Nous app «Σύνδεσμοι» (migration 0508, plan clipboard:JcCA0tqzFUvL): class A rows, deleted only by their owner's own request.
export interface NousLinkRow extends NousLink {
  ownerUserId: string; materialId: string | null; source: NousLinkSource | null; sourceText: string | null; sourceChars: number;
  points: NousLinkPoint[]; messages: NousLinkMessage[]; dueAt: string | null; attempts: number;
}
export type NousLinkPatch = Partial<Pick<NousLinkRow, "title" | "status" | "error" | "materialId" | "source" | "sourceText" | "sourceChars" | "summary" | "points" | "messages" | "dueAt" | "attempts">>;
export type NewNousLink = Pick<NousLinkRow, "ownerUserId" | "url" | "platform" | "note" | "notify"> & { linkKey: string };

export interface NousLinkLibraryRepository {
  /** The owner's record of this link: a new one, or the existing one with a new note added to its own. */
  save(input: NewNousLink): Promise<{ row: NousLinkRow; created: boolean }>;
  /** Every link of the owner, newest first, without texts and messages. */
  list(owner: string): Promise<NousLink[]>;
  get(owner: string, id: string): Promise<NousLinkRow | null>;
  /** Writes when the row is still as the caller read it (`dueAt`, the worker's lease, and `status`); null when it changed or is not the owner's. */
  update(row: Pick<NousLinkRow, "ownerUserId" | "id" | "dueAt" | "status">, patch: NousLinkPatch): Promise<NousLinkRow | null>;
  /** Takes the row longest due, for any owner, until `lease`: no other worker gets it before then. */
  claim(now: string, lease: string): Promise<NousLinkRow | null>;
  /** False when the owner has no such link. */
  remove(owner: string, id: string): Promise<boolean>;
  dispose(): Promise<void>;
}

const newId = () => `nous_link:${randomUUID().replace(/-/g, "").slice(0, 24)}`;
const listed = ({ id, url, platform, title, note, notify, status, error, summary, createdAt, updatedAt }: NousLink): NousLink =>
  ({ id, url, platform, title, note, notify, status, error, summary, createdAt, updatedAt });

export class InMemoryNousLinkLibraryRepository implements NousLinkLibraryRepository {
  private readonly rows: Array<NousLinkRow & { linkKey: string }> = [];
  async save(input: NewNousLink) {
    const found = this.rows.find((row) => row.ownerUserId === input.ownerUserId && row.linkKey === input.linkKey);
    if (found) {
      if (input.note && !`\n${found.note}\n`.includes(`\n${input.note}\n`)) found.note = found.note ? `${found.note}\n${input.note}` : input.note;
      found.notify ||= input.notify;
      return { row: structuredClone(found), created: false };
    }
    const at = new Date().toISOString();
    const row = { ...input, id: newId(), title: null, status: "PENDING" as const, error: null, materialId: null, source: null, sourceText: null, sourceChars: 0,
      summary: null, points: [], messages: [], dueAt: at, attempts: 0, createdAt: at, updatedAt: at };
    this.rows.unshift(row);
    return { row: structuredClone(row), created: true };
  }
  async list(owner: string) { return this.rows.filter((row) => row.ownerUserId === owner).map(listed); }
  async get(owner: string, id: string) { return structuredClone(this.rows.find((row) => row.ownerUserId === owner && row.id === id) ?? null); }
  async update(was: Pick<NousLinkRow, "ownerUserId" | "id" | "dueAt" | "status">, patch: NousLinkPatch) {
    const row = this.rows.find((entry) => entry.ownerUserId === was.ownerUserId && entry.id === was.id && entry.dueAt === was.dueAt && entry.status === was.status);
    return row ? structuredClone(Object.assign(row, structuredClone(patch), { updatedAt: new Date().toISOString() })) : null;
  }
  async claim(now: string, lease: string) {
    const row = this.rows.filter((entry) => entry.dueAt !== null && entry.dueAt <= now).sort((a, b) => a.dueAt!.localeCompare(b.dueAt!))[0];
    if (!row) return null;
    Object.assign(row, { dueAt: lease, attempts: row.attempts + 1, status: row.status === "PENDING" ? "ANALYZING" : row.status });
    return structuredClone(row);
  }
  async remove(owner: string, id: string) {
    const index = this.rows.findIndex((row) => row.ownerUserId === owner && row.id === id);
    return index >= 0 && this.rows.splice(index, 1).length > 0;
  }
  async dispose() {}
}

type Row = Omit<NousLinkRow, "createdAt" | "updatedAt" | "dueAt"> & { createdAt: Date; updatedAt: Date; dueAt: Date | null };
const listColumns = `id, url, platform, title, note, notify, status, error, summary, created_at AS "createdAt", updated_at AS "updatedAt"`;
const columns = `${listColumns}, owner_user_id AS "ownerUserId", material_id AS "materialId", source, source_text AS "sourceText", source_chars AS "sourceChars",
  points, messages, due_at AS "dueAt", attempts`;
const PATCH_COLUMNS: Record<keyof NousLinkPatch, string> = { title: "title", status: "status", error: "error", materialId: "material_id", source: "source", sourceText: "source_text",
  sourceChars: "source_chars", summary: "summary", points: "points", messages: "messages", dueAt: "due_at", attempts: "attempts" };
const dated = <T extends { createdAt: Date; updatedAt: Date }>(row: T) => ({ ...row, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() });
const rowOf = (row: Row): NousLinkRow => ({ ...dated(row), dueAt: row.dueAt?.toISOString() ?? null });

export class PostgresNousLinkLibraryRepository implements NousLinkLibraryRepository {
  constructor(private readonly pool: PgPoolLike) {}
  static fromConnectionString(url: string) { return new PostgresNousLinkLibraryRepository(createSpacePgPool(url, { max: 1 })); }

  async save(input: NewNousLink) {
    const id = newId();
    // Milliseconds, as JavaScript reads it back: update() compares due_at with what the caller read.
    const result = await this.pool.query<Row>(`INSERT INTO nous_link_library AS saved (owner_user_id, id, url, link_key, platform, note, notify, due_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, date_trunc('milliseconds', now()))
      ON CONFLICT (owner_user_id, link_key) DO UPDATE SET notify = saved.notify OR excluded.notify, note = CASE
        WHEN excluded.note IS NULL OR strpos(E'\\n' || saved.note || E'\\n', E'\\n' || excluded.note || E'\\n') > 0 THEN saved.note ELSE concat_ws(E'\\n', saved.note, excluded.note) END
      RETURNING ${columns}`, [input.ownerUserId, id, input.url, input.linkKey, input.platform, input.note, input.notify]);
    const row = rowOf(result.rows[0]!);
    return { row, created: row.id === id };
  }
  async list(owner: string) {
    const result = await this.pool.query<NousLink & { createdAt: Date; updatedAt: Date }>(`SELECT ${listColumns} FROM nous_link_library WHERE owner_user_id = $1
      ORDER BY created_at DESC, id DESC`, [owner]);
    return result.rows.map((row) => dated(row));
  }
  async get(owner: string, id: string) {
    const result = await this.pool.query<Row>(`SELECT ${columns} FROM nous_link_library WHERE owner_user_id = $1 AND id = $2`, [owner, id]);
    return result.rows[0] ? rowOf(result.rows[0]) : null;
  }
  async update(was: Pick<NousLinkRow, "ownerUserId" | "id" | "dueAt" | "status">, patch: NousLinkPatch) {
    const entries = Object.entries(patch) as Array<[keyof NousLinkPatch, unknown]>;
    const result = await this.pool.query<Row>(`UPDATE nous_link_library SET updated_at = now()${entries.map(([key], index) => `, ${PATCH_COLUMNS[key]} = $${index + 5}`).join("")}
      WHERE owner_user_id = $1 AND id = $2 AND due_at IS NOT DISTINCT FROM $3::timestamptz AND status = $4 RETURNING ${columns}`,
    [was.ownerUserId, was.id, was.dueAt, was.status, ...entries.map(([, value]) => Array.isArray(value) ? JSON.stringify(value) : value)]);
    return result.rows[0] ? rowOf(result.rows[0]) : null;
  }
  async claim(now: string, lease: string) {
    const result = await this.pool.query<Row>(`UPDATE nous_link_library SET due_at = $2, attempts = attempts + 1, status = CASE status WHEN 'PENDING' THEN 'ANALYZING' ELSE status END
      WHERE (owner_user_id, id) = (SELECT owner_user_id, id FROM nous_link_library WHERE due_at <= $1 ORDER BY due_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING ${columns}`, [now, lease]);
    return result.rows[0] ? rowOf(result.rows[0]) : null;
  }
  async remove(owner: string, id: string) {
    return (await this.pool.query("DELETE FROM nous_link_library WHERE owner_user_id = $1 AND id = $2 RETURNING id", [owner, id])).rows.length > 0;
  }
  async dispose() { await (this.pool as PgPoolLike & { end?: () => Promise<void> }).end?.(); }
}
