import { randomUUID } from "node:crypto";
import { nousAttachmentSchema, type NousAttachment, type NousAttachmentKind } from "@space/contracts";
import { createSpacePgPool, type PgPoolLike } from "./space-store.js";

// Files the operator sends Nous with a message (migration 0214, plan clipboard:hQg9iKGYDqx7). The API's Nous attachments
// module is the only writer; every read and write is scoped to the owner. Postgres on the live instances, in-memory for tests.

/** What the server keeps about a file beyond what the dock shows. */
export interface NousAttachmentMeta {
  width?: number | null;
  height?: number | null;
  durationSeconds?: number | null;
  /** Extracted text of a document (a file under the artifact root) and how much of the document it covers. */
  textPath?: string | null;
  readable?: string | null;
  /** Media library (plan clipboard:JES79C3K6kk7): AGENT = made by space_nous_image_edit, EDITED = saved from the app's editor; kept unsent. */
  origin?: "AGENT" | "EDITED";
  /** The photo this one was made from. */
  parentId?: string;
  /** A copy made only to send a library photo again; Media lists its source instead. */
  sourceId?: string;
}

/** A photo in the Media library; `messageKind` is its message's kind (OPERATOR = sent), null when it has none. */
export interface NousMediaRecord extends NousAttachmentRecord { messageKind: string | null }
export interface NousMediaQuery { id?: string; origin?: "SENT" | "AGENT" | "EDITED"; parentId?: string; before?: string; limit: number }

export interface NousAttachmentRecord extends NousAttachment {
  ownerUserId: string;
  sha256: string;
  storagePath: string;
  meta: NousAttachmentMeta;
}

export interface NewNousAttachment {
  ownerUserId: string; kind: NousAttachmentKind; filename: string; mimeType: string; byteSize: number; sha256: string;
  storagePath: string; meta: NousAttachmentMeta;
}

export interface NousAttachmentRepository {
  /** A new id for a file about to be stored, so its path can carry the id. */
  newId(): string;
  add(input: NewNousAttachment & { id: string }): Promise<NousAttachmentRecord>;
  get(owner: string, id: string): Promise<NousAttachmentRecord | null>;
  /** The owner's files among `ids` that no message has yet, in the order asked. */
  listUnsent(owner: string, ids: string[]): Promise<NousAttachmentRecord[]>;
  /** Gives unsent files to a message; returns how many it took. */
  link(owner: string, messageId: string, ids: string[]): Promise<number>;
  listForMessages(owner: string, messageIds: string[]): Promise<NousAttachmentRecord[]>;
  /** Removes rows and returns them, so their files can be deleted too. */
  remove(owner: string, id: string): Promise<NousAttachmentRecord | null>;
  /** Files never sent with a message, uploaded before `before`; a sent file stays with its message (Clear conversation keeps both). */
  removeUnsent(before: string): Promise<NousAttachmentRecord[]>;
  /** The owner's library photos, newest first: images sent or answered with a message, and kept AGENT/EDITED ones; `before` is the last id of the previous page. */
  listMedia(owner: string, query: NousMediaQuery): Promise<NousMediaRecord[]>;
  dispose(): Promise<void>;
}

const newId = () => `nous_file:${randomUUID().replace(/-/g, "").slice(0, 24)}`;

function recordOf(row: {
  id: string; ownerUserId: string; messageId: string | null; kind: string; filename: string; mimeType: string; byteSize: number | string;
  sha256: string; storagePath: string; meta: unknown; createdAt: Date | string;
}): NousAttachmentRecord {
  const meta = (row.meta && typeof row.meta === "object" ? row.meta : {}) as NousAttachmentMeta;
  const createdAt = row.createdAt instanceof Date ? row.createdAt.toISOString() : new Date(row.createdAt).toISOString();
  const shown = nousAttachmentSchema.parse({
    id: row.id, messageId: row.messageId, kind: row.kind, filename: row.filename, mimeType: row.mimeType, byteSize: Number(row.byteSize),
    width: meta.width ?? null, height: meta.height ?? null, durationSeconds: meta.durationSeconds ?? null, readable: meta.readable ?? null, createdAt
  });
  return { ...shown, ownerUserId: row.ownerUserId, sha256: row.sha256, storagePath: row.storagePath, meta };
}

export class InMemoryNousAttachmentRepository implements NousAttachmentRepository {
  private readonly rows = new Map<string, NousAttachmentRecord>();
  newId() { return newId(); }
  async add(input: NewNousAttachment & { id: string }) {
    const record = recordOf({ ...input, messageId: null, createdAt: new Date() });
    this.rows.set(record.id, record);
    return structuredClone(record);
  }
  async get(owner: string, id: string) {
    const row = this.rows.get(id);
    return row && row.ownerUserId === owner ? structuredClone(row) : null;
  }
  async listUnsent(owner: string, ids: string[]) {
    return ids.map((id) => this.rows.get(id)).filter((row): row is NousAttachmentRecord => Boolean(row && row.ownerUserId === owner && !row.messageId))
      .map((row) => structuredClone(row));
  }
  async link(owner: string, messageId: string, ids: string[]) {
    let linked = 0;
    for (const id of ids) {
      const row = this.rows.get(id);
      if (row && row.ownerUserId === owner && !row.messageId) { row.messageId = messageId; linked += 1; }
    }
    return linked;
  }
  async listForMessages(owner: string, messageIds: string[]) {
    const wanted = new Set(messageIds);
    return [...this.rows.values()].filter((row) => row.ownerUserId === owner && row.messageId && wanted.has(row.messageId))
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt)).map((row) => structuredClone(row));
  }
  async remove(owner: string, id: string) {
    const row = this.rows.get(id);
    if (!row || row.ownerUserId !== owner) return null;
    this.rows.delete(id);
    return row;
  }
  async removeUnsent(before: string) {
    const removed = [...this.rows.values()].filter((row) => !row.messageId && !row.meta.origin && row.createdAt < before);
    for (const row of removed) this.rows.delete(row.id);
    return removed;
  }
  // shortcut: in memory nothing knows message kinds, so a linked photo without meta.origin counts as sent; Postgres joins nous_messages.
  async listMedia(owner: string, query: NousMediaQuery) {
    const all = [...this.rows.values()]
      .filter((row) => row.ownerUserId === owner && row.kind === "IMAGE" && !row.meta.sourceId && (row.messageId || row.meta.origin))
      .map((row) => ({ ...structuredClone(row), messageKind: row.messageId ? "OPERATOR" : null }))
      .filter((row) => (!query.id || row.id === query.id) && (!query.origin || (row.meta.origin ?? "SENT") === query.origin) && (!query.parentId || row.meta.parentId === query.parentId))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id));
    const start = query.before ? all.findIndex((row) => row.id === query.before) + 1 : 0;
    return query.before && start === 0 ? [] : all.slice(start, start + query.limit);
  }
  async dispose() {}
}

const columns = `id, owner_user_id AS "ownerUserId", message_id AS "messageId", kind, filename, mime_type AS "mimeType", byte_size AS "byteSize",
  sha256, storage_path AS "storagePath", meta, created_at AS "createdAt"`;
type Row = Parameters<typeof recordOf>[0];
const mediaColumns = `a.id, a.owner_user_id AS "ownerUserId", a.message_id AS "messageId", a.kind, a.filename, a.mime_type AS "mimeType",
  a.byte_size AS "byteSize", a.sha256, a.storage_path AS "storagePath", a.meta, a.created_at AS "createdAt"`;

export class PostgresNousAttachmentRepository implements NousAttachmentRepository {
  constructor(private readonly pool: PgPoolLike) {}
  static fromConnectionString(url: string) { return new PostgresNousAttachmentRepository(createSpacePgPool(url, { max: 2 })); }
  newId() { return newId(); }
  async add(input: NewNousAttachment & { id: string }) {
    const result = await this.pool.query<Row>(`INSERT INTO nous_attachments (id, owner_user_id, kind, filename, mime_type, byte_size, sha256, storage_path, meta)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb) RETURNING ${columns}`,
    [input.id, input.ownerUserId, input.kind, input.filename, input.mimeType, input.byteSize, input.sha256, input.storagePath, JSON.stringify(input.meta)]);
    return recordOf(result.rows[0]!);
  }
  async get(owner: string, id: string) {
    const result = await this.pool.query<Row>(`SELECT ${columns} FROM nous_attachments WHERE owner_user_id = $1 AND id = $2`, [owner, id]);
    return result.rows[0] ? recordOf(result.rows[0]) : null;
  }
  async listUnsent(owner: string, ids: string[]) {
    if (!ids.length) return [];
    const result = await this.pool.query<Row>(`SELECT ${columns} FROM nous_attachments WHERE owner_user_id = $1 AND id = ANY($2::text[]) AND message_id IS NULL`, [owner, ids]);
    const byId = new Map(result.rows.map((row) => [row.id, recordOf(row)]));
    return ids.map((id) => byId.get(id)).filter((row): row is NousAttachmentRecord => Boolean(row));
  }
  async link(owner: string, messageId: string, ids: string[]) {
    if (!ids.length) return 0;
    const result = await this.pool.query(`UPDATE nous_attachments SET message_id = $2 WHERE owner_user_id = $1 AND id = ANY($3::text[]) AND message_id IS NULL`,
      [owner, messageId, ids]);
    return (result as { rowCount?: number | null }).rowCount ?? 0;
  }
  async listForMessages(owner: string, messageIds: string[]) {
    if (!messageIds.length) return [];
    const result = await this.pool.query<Row>(`SELECT ${columns} FROM nous_attachments WHERE owner_user_id = $1 AND message_id = ANY($2::text[])
      ORDER BY created_at ASC, id ASC`, [owner, messageIds]);
    return result.rows.map(recordOf);
  }
  async remove(owner: string, id: string) {
    const result = await this.pool.query<Row>(`DELETE FROM nous_attachments WHERE owner_user_id = $1 AND id = $2 RETURNING ${columns}`, [owner, id]);
    return result.rows[0] ? recordOf(result.rows[0]) : null;
  }
  async removeUnsent(before: string) {
    const result = await this.pool.query<Row>(`DELETE FROM nous_attachments WHERE message_id IS NULL AND created_at < $1 AND NOT (meta ? 'origin') RETURNING ${columns}`, [before]);
    return result.rows.map(recordOf);
  }
  async listMedia(owner: string, query: NousMediaQuery) {
    const origin = `COALESCE(a.meta->>'origin', CASE WHEN m.kind = 'OPERATOR' THEN 'SENT' ELSE 'AGENT' END)`;
    const result = await this.pool.query<Row & { messageKind: string | null }>(`SELECT ${mediaColumns}, m.kind AS "messageKind"
      FROM nous_attachments a LEFT JOIN nous_messages m ON m.id = a.message_id AND m.owner_user_id = a.owner_user_id
      WHERE a.owner_user_id = $1 AND a.kind = 'IMAGE' AND NOT (a.meta ? 'sourceId') AND (a.message_id IS NOT NULL OR a.meta ? 'origin')
        AND ($6::text IS NULL OR a.id = $6) AND ($2::text IS NULL OR ${origin} = $2) AND ($3::text IS NULL OR a.meta->>'parentId' = $3)
        AND ($4::text IS NULL OR (a.created_at, a.id) < (SELECT created_at, id FROM nous_attachments WHERE owner_user_id = $1 AND id = $4))
      ORDER BY a.created_at DESC, a.id DESC LIMIT $5`, [owner, query.origin ?? null, query.parentId ?? null, query.before ?? null, query.limit, query.id ?? null]);
    return result.rows.map((row) => ({ ...recordOf(row), messageKind: row.messageKind }));
  }
  async dispose() { await (this.pool as { end?: () => Promise<void> }).end?.(); }
}
