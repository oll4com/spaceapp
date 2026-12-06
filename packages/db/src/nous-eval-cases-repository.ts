import { createSpacePgPool, type PgPoolLike } from "./space-store.js";

// Nous RSI evaluation set (migration 0424, plan clipboard:CCIzkVBIbPpG step 2). Rows are never deleted or rewritten.

export type NousEvalKind = "PREDICT" | "TOOL" | "CORRECTION";
export interface NousEvalCase {
  ownerUserId: string; kind: NousEvalKind;
  /** The row it was cut from (a decision, a card, a turn's outcome): one case per owner, kind and source. */
  source: string;
  /** When the labelled thing happened (the operator answered, corrected): the split is by this time. */
  occurredAt: string;
  /** What a candidate is shown. */
  input: Record<string, unknown>;
  /** What really happened; the column is `sealed_expected`, which space_db_query cannot read. */
  expected: Record<string, unknown>;
}

export interface NousEvalCasesRepository {
  /** Adds the cases not there yet (a case is never rewritten); how many were new. */
  add(cases: NousEvalCase[]): Promise<number>;
  /** Oldest first. */
  list(owner: string, kind?: NousEvalKind): Promise<NousEvalCase[]>;
  /** The newest case's time per kind: where the next sync starts. */
  latest(owner: string): Promise<Partial<Record<NousEvalKind, string>>>;
  dispose(): Promise<void>;
}

export class InMemoryNousEvalCasesRepository implements NousEvalCasesRepository {
  private readonly rows = new Map<string, NousEvalCase>();
  async add(cases: NousEvalCase[]) {
    let added = 0;
    for (const item of cases) {
      const key = `${item.ownerUserId}\u0000${item.kind}\u0000${item.source}`;
      if (this.rows.has(key)) continue;
      this.rows.set(key, structuredClone(item));
      added += 1;
    }
    return added;
  }
  async list(owner: string, kind?: NousEvalKind) {
    return [...this.rows.values()].filter((row) => row.ownerUserId === owner && (!kind || row.kind === kind))
      .sort((left, right) => left.occurredAt.localeCompare(right.occurredAt) || left.source.localeCompare(right.source)).map((row) => structuredClone(row));
  }
  async latest(owner: string) {
    const latest: Partial<Record<NousEvalKind, string>> = {};
    for (const row of await this.list(owner)) latest[row.kind] = row.occurredAt;
    return latest;
  }
  async dispose() {}
}

export class PostgresNousEvalCasesRepository implements NousEvalCasesRepository {
  constructor(private readonly pool: PgPoolLike) {}
  static fromConnectionString(url: string) { return new PostgresNousEvalCasesRepository(createSpacePgPool(url, { max: 1 })); }

  async add(cases: NousEvalCase[]) {
    if (!cases.length) return 0;
    const result = await this.pool.query(`INSERT INTO nous_eval_cases (owner_user_id, kind, source, occurred_at, input, sealed_expected)
      SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::timestamptz[], $5::jsonb[], $6::jsonb[])
      ON CONFLICT (owner_user_id, kind, source) DO NOTHING`,
    [cases.map((item) => item.ownerUserId), cases.map((item) => item.kind), cases.map((item) => item.source), cases.map((item) => item.occurredAt),
      cases.map((item) => JSON.stringify(item.input)), cases.map((item) => JSON.stringify(item.expected))]);
    return result.rowCount ?? 0;
  }
  async list(owner: string, kind?: NousEvalKind) {
    const result = await this.pool.query<Omit<NousEvalCase, "occurredAt"> & { occurredAt: Date | string }>(`SELECT owner_user_id AS "ownerUserId", kind, source, occurred_at AS "occurredAt",
      input, sealed_expected AS expected FROM nous_eval_cases WHERE owner_user_id = $1 AND ($2::text IS NULL OR kind = $2) ORDER BY occurred_at ASC, source ASC`, [owner, kind ?? null]);
    return result.rows.map((row) => ({ ...row, occurredAt: new Date(row.occurredAt).toISOString() }));
  }
  async latest(owner: string) {
    const result = await this.pool.query<{ kind: NousEvalKind; at: Date | string }>(`SELECT kind, max(occurred_at) AS at FROM nous_eval_cases WHERE owner_user_id = $1 GROUP BY kind`, [owner]);
    return Object.fromEntries(result.rows.map((row) => [row.kind, new Date(row.at).toISOString()])) as Partial<Record<NousEvalKind, string>>;
  }
  async dispose() { await (this.pool as PgPoolLike & { end?: () => Promise<void> }).end?.(); }
}
