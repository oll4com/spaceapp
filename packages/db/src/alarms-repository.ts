import { randomUUID } from "node:crypto";
import type { Alarm } from "@space/contracts";
import { createSpacePgPool, type PgPoolLike } from "./space-store.js";

// The operator's alarms (migration 0427, class A): only an explicit delete removes one. The service settles each row (date, nextAt) before it saves.
export interface AlarmsRepository {
  list(owner: string): Promise<Alarm[]>;
  get(owner: string, id: string): Promise<Alarm | null>;
  /** Every owner's alarms whose next ring is at or before `now`: what the ring tick reads. */
  due(now: string): Promise<Alarm[]>;
  /** Writes the alarm as given (a new id when it has none). */
  save(alarm: Omit<Alarm, "id"> & { id?: string }): Promise<Alarm>;
  delete(owner: string, id: string): Promise<boolean>;
  dispose(): Promise<void>;
}

export const newAlarmId = () => `alarm:${randomUUID().replace(/-/g, "").slice(0, 16)}`;
const byTime = (a: Alarm, b: Alarm) => a.time.localeCompare(b.time) || a.createdAt.localeCompare(b.createdAt);

export class InMemoryAlarmsRepository implements AlarmsRepository {
  private rows = new Map<string, Alarm>();
  async list(owner: string) { return structuredClone([...this.rows.values()].filter((row) => row.ownerUserId === owner).sort(byTime)); }
  async get(owner: string, id: string) { const row = this.rows.get(id); return row?.ownerUserId === owner ? structuredClone(row) : null; }
  async due(now: string) { return structuredClone([...this.rows.values()].filter((row) => row.nextAt !== null && Date.parse(row.nextAt) <= Date.parse(now))); }
  async save(alarm: Omit<Alarm, "id"> & { id?: string }) { const row = { ...alarm, id: alarm.id ?? newAlarmId() } as Alarm; this.rows.set(row.id, structuredClone(row)); return row; }
  async delete(owner: string, id: string) { return (await this.get(owner, id)) !== null && this.rows.delete(id); }
  async dispose() {}
}

interface Row { id: string; owner_user_id: string; label: string; clock: string; days: number[]; on_date: string | null; time_zone: string; sound: Alarm["sound"];
  snooze_minutes: number; enabled: boolean; next_at: Date | string | null; created_at: Date | string; updated_at: Date | string }
// on_date as text: a date column read through pg becomes a local-midnight Date.
const COLUMNS = "id, owner_user_id, label, clock, days, on_date::text AS on_date, time_zone, sound, snooze_minutes, enabled, next_at, created_at, updated_at";
const at = (value: Date | string) => new Date(value).toISOString();
const fromRow = (row: Row): Alarm => ({ id: row.id, ownerUserId: row.owner_user_id, label: row.label, time: row.clock, days: row.days ?? [], date: row.on_date,
  timeZone: row.time_zone, sound: row.sound, snoozeMinutes: row.snooze_minutes, enabled: row.enabled, nextAt: row.next_at ? at(row.next_at) : null,
  createdAt: at(row.created_at), updatedAt: at(row.updated_at) });

export class PostgresAlarmsRepository implements AlarmsRepository {
  constructor(private readonly pool: PgPoolLike) {}
  static fromConnectionString(url: string) { return new PostgresAlarmsRepository(createSpacePgPool(url, { max: 2 })); }
  async list(owner: string) {
    return (await this.pool.query<Row>(`SELECT ${COLUMNS} FROM alarms WHERE owner_user_id = $1 ORDER BY clock, created_at`, [owner])).rows.map(fromRow);
  }
  async get(owner: string, id: string) {
    const row = (await this.pool.query<Row>(`SELECT ${COLUMNS} FROM alarms WHERE owner_user_id = $1 AND id = $2`, [owner, id])).rows[0];
    return row ? fromRow(row) : null;
  }
  async due(now: string) { return (await this.pool.query<Row>(`SELECT ${COLUMNS} FROM alarms WHERE next_at <= $1`, [now])).rows.map(fromRow); }
  async save(alarm: Omit<Alarm, "id"> & { id?: string }) {
    const row = { ...alarm, id: alarm.id ?? newAlarmId() } as Alarm;
    await this.pool.query(`INSERT INTO alarms (id, owner_user_id, label, clock, days, on_date, time_zone, sound, snooze_minutes, enabled, next_at, created_at, updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
      ON CONFLICT (id) DO UPDATE SET label = EXCLUDED.label, clock = EXCLUDED.clock, days = EXCLUDED.days, on_date = EXCLUDED.on_date, time_zone = EXCLUDED.time_zone,
        sound = EXCLUDED.sound, snooze_minutes = EXCLUDED.snooze_minutes, enabled = EXCLUDED.enabled, next_at = EXCLUDED.next_at, updated_at = EXCLUDED.updated_at
      WHERE alarms.owner_user_id = EXCLUDED.owner_user_id`,
      [row.id, row.ownerUserId, row.label, row.time, row.days, row.date, row.timeZone, row.sound, row.snoozeMinutes, row.enabled, row.nextAt, row.createdAt, row.updatedAt]);
    return row;
  }
  async delete(owner: string, id: string) { return ((await this.pool.query("DELETE FROM alarms WHERE owner_user_id = $1 AND id = $2", [owner, id])).rowCount ?? 0) > 0; }
  async dispose() { await (this.pool as PgPoolLike & { end?: () => Promise<void> }).end?.(); }
}
