import { createSpacePgPool, type PgPoolLike } from "./space-store.js";

// Nous RSI lesson counters (migration 0425, plan clipboard:CCIzkVBIbPpG step 5): recalls per lesson.

export interface NousLessonStat { key: string; shown: number; lastShownAt: string }
export interface NousLessonStatsRepository {
  /** These lessons were recalled into a turn now. */
  shown(owner: string, keys: string[], at?: Date): Promise<void>;
  list(owner: string): Promise<NousLessonStat[]>;
  dispose(): Promise<void>;
}

export class InMemoryNousLessonStatsRepository implements NousLessonStatsRepository {
  private readonly rows = new Map<string, Map<string, NousLessonStat>>();
  async shown(owner: string, keys: string[], at = new Date()) {
    const own = this.rows.get(owner) ?? new Map<string, NousLessonStat>();
    this.rows.set(owner, own);
    for (const key of new Set(keys)) own.set(key, { key, shown: (own.get(key)?.shown ?? 0) + 1, lastShownAt: at.toISOString() });
  }
  async list(owner: string) { return [...this.rows.get(owner)?.values() ?? []].map((row) => ({ ...row })); }
  async dispose() {}
}

export class PostgresNousLessonStatsRepository implements NousLessonStatsRepository {
  constructor(private readonly pool: PgPoolLike) {}
  static fromConnectionString(url: string) { return new PostgresNousLessonStatsRepository(createSpacePgPool(url, { max: 1 })); }
  async shown(owner: string, keys: string[], at = new Date()) {
    if (!keys.length) return;
    await this.pool.query(`INSERT INTO nous_lesson_stats (owner_user_id, key, shown, last_shown_at) SELECT $1, key, 1, $3 FROM unnest($2::text[]) AS key
      ON CONFLICT (owner_user_id, key) DO UPDATE SET shown = nous_lesson_stats.shown + 1, last_shown_at = EXCLUDED.last_shown_at`, [owner, [...new Set(keys)], at.toISOString()]);
  }
  async list(owner: string) {
    const result = await this.pool.query<{ key: string; shown: number; lastShownAt: Date | string }>(`SELECT key, shown, last_shown_at AS "lastShownAt" FROM nous_lesson_stats WHERE owner_user_id = $1 ORDER BY key`, [owner]);
    return result.rows.map((row) => ({ key: row.key, shown: row.shown, lastShownAt: new Date(row.lastShownAt).toISOString() }));
  }
  async dispose() { await (this.pool as PgPoolLike & { end?: () => Promise<void> }).end?.(); }
}
