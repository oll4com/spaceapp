import { createSpacePgPool, type PgPoolLike } from "./space-store.js";

// Pane Watch (migration 0471, plan clipboard:JDehxybeEgwv): one row per pane with the short hash of each part Space last saw,
// its version (one up per change), when it last changed and which parts. Nous's checks stay in nous_pane_checks.
export interface NousPaneWatchRow { paneId: string; roomId: string; parts: Record<string, string>; version: number; changedAt: string; changed: string[] }

export interface NousPaneWatchRepository {
  list(owner: string): Promise<NousPaneWatchRow[]>;
  save(owner: string, row: NousPaneWatchRow): Promise<void>;
  dispose(): Promise<void>;
}

export class InMemoryNousPaneWatchRepository implements NousPaneWatchRepository {
  private readonly rows = new Map<string, Map<string, NousPaneWatchRow>>();
  async list(owner: string) { return [...(this.rows.get(owner)?.values() ?? [])].map((row) => structuredClone(row)); }
  async save(owner: string, row: NousPaneWatchRow) {
    const rows = this.rows.get(owner) ?? new Map<string, NousPaneWatchRow>();
    rows.set(row.paneId, structuredClone(row));
    this.rows.set(owner, rows);
  }
  async dispose() {}
}

interface Row { paneId: string; roomId: string; parts: Record<string, string>; version: number; changedAt: Date | string; changed: string[] }
const columns = `pane_id AS "paneId", room_id AS "roomId", parts, version, changed_at AS "changedAt", changed`;

export class PostgresNousPaneWatchRepository implements NousPaneWatchRepository {
  constructor(private readonly pool: PgPoolLike) {}
  static fromConnectionString(url: string) { return new PostgresNousPaneWatchRepository(createSpacePgPool(url, { max: 1 })); }
  async list(owner: string) {
    const result = await this.pool.query<Row>(`SELECT ${columns} FROM nous_pane_watch WHERE owner_user_id = $1`, [owner]);
    return result.rows.map((row) => ({ ...row, changedAt: new Date(row.changedAt).toISOString() }));
  }
  async save(owner: string, row: NousPaneWatchRow) {
    await this.pool.query(`INSERT INTO nous_pane_watch (owner_user_id, pane_id, room_id, parts, version, changed_at, changed) VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT (owner_user_id, pane_id) DO UPDATE SET room_id = EXCLUDED.room_id, parts = EXCLUDED.parts, version = EXCLUDED.version,
        changed_at = EXCLUDED.changed_at, changed = EXCLUDED.changed`, [owner, row.paneId, row.roomId, JSON.stringify(row.parts), row.version, row.changedAt, row.changed]);
  }
  async dispose() { await (this.pool as PgPoolLike & { end?: () => Promise<void> }).end?.(); }
}
