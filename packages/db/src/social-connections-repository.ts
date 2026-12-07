import { randomUUID } from "node:crypto";
import { createSpacePgPool, type PgPoolLike } from "./space-store.js";

/** Social accounts a Nous Cloud box connected (plan clipboard:pYBMqb_11b-v). Secrets arrive sealed by the API. */
export interface SocialConnectionRecord {
  connectionId: string;
  ownerUserId: string;
  network: string;
  externalId: string;
  handle: string;
  instance: string | null;
  scopes: string[];
  refreshSecretEncrypted: string | null;
  accessTokenEncrypted: string;
  accessExpiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}
export type SocialConnectionInput = Omit<SocialConnectionRecord, "connectionId" | "createdAt" | "updatedAt">;
export interface SocialConnectionsRepository {
  /** Adds the account or, when it is connected again, replaces its handle, scopes and secrets. */
  upsert(input: SocialConnectionInput): Promise<SocialConnectionRecord>;
  list(owner: string): Promise<SocialConnectionRecord[]>;
  saveTokens(connectionId: string, input: { accessTokenEncrypted: string; accessExpiresAt: string | null; refreshSecretEncrypted?: string | null }): Promise<void>;
  delete(owner: string, connectionId: string): Promise<boolean>;
  dispose(): Promise<void>;
}
const columns = `connection_id AS "connectionId", owner_user_id AS "ownerUserId", network, external_id AS "externalId", handle, instance, scopes,
  refresh_secret_encrypted AS "refreshSecretEncrypted", access_token_encrypted AS "accessTokenEncrypted", access_expires_at AS "accessExpiresAt",
  created_at AS "createdAt", updated_at AS "updatedAt"`;
function record(row: Record<string, unknown>): SocialConnectionRecord {
  const iso = (value: unknown) => value === null || value === undefined ? null : new Date(value as string).toISOString();
  return { ...(row as unknown as SocialConnectionRecord), scopes: Array.isArray(row.scopes) ? row.scopes as string[] : [],
    accessExpiresAt: iso(row.accessExpiresAt), createdAt: iso(row.createdAt)!, updatedAt: iso(row.updatedAt)! };
}
export class PostgresSocialConnectionsRepository implements SocialConnectionsRepository {
  constructor(private pool: PgPoolLike) {}
  static fromConnectionString(url: string) { return new PostgresSocialConnectionsRepository(createSpacePgPool(url, { max: 2 })); }
  async upsert(input: SocialConnectionInput) {
    const row = (await this.pool.query<Record<string, unknown>>(`INSERT INTO social_connections(connection_id,owner_user_id,network,external_id,handle,instance,scopes,
      refresh_secret_encrypted,access_token_encrypted,access_expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      ON CONFLICT (owner_user_id,network,external_id) DO UPDATE SET handle=EXCLUDED.handle, instance=EXCLUDED.instance, scopes=EXCLUDED.scopes,
        refresh_secret_encrypted=EXCLUDED.refresh_secret_encrypted, access_token_encrypted=EXCLUDED.access_token_encrypted,
        access_expires_at=EXCLUDED.access_expires_at, updated_at=now()
      RETURNING ${columns}`, [`social:${randomUUID().replace(/-/g, "")}`, input.ownerUserId, input.network, input.externalId, input.handle, input.instance,
      input.scopes, input.refreshSecretEncrypted, input.accessTokenEncrypted, input.accessExpiresAt])).rows[0]!;
    return record(row);
  }
  async list(owner: string) {
    return (await this.pool.query<Record<string, unknown>>(`SELECT ${columns} FROM social_connections WHERE owner_user_id=$1 ORDER BY network, created_at`, [owner])).rows.map(record);
  }
  async saveTokens(connectionId: string, input: { accessTokenEncrypted: string; accessExpiresAt: string | null; refreshSecretEncrypted?: string | null }) {
    // A refresh that sent no new refresh secret keeps the stored one.
    await this.pool.query(`UPDATE social_connections SET access_token_encrypted=$2, access_expires_at=$3,
      refresh_secret_encrypted=COALESCE($4, refresh_secret_encrypted), updated_at=now() WHERE connection_id=$1`,
      [connectionId, input.accessTokenEncrypted, input.accessExpiresAt, input.refreshSecretEncrypted ?? null]);
  }
  async delete(owner: string, connectionId: string) {
    return (await this.pool.query(`DELETE FROM social_connections WHERE owner_user_id=$1 AND connection_id=$2 RETURNING connection_id`, [owner, connectionId])).rows.length === 1;
  }
  async dispose() { await (this.pool as PgPoolLike & { end?: () => Promise<void> }).end?.(); }
}
