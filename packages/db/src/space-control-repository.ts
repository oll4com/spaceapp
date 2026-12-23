import { createDedicatedSpacePgPool, createSpacePgPool, type PgPoolLike } from "./space-store.js";
export interface ControlRecord {kind:"operation"|"layout"|"snapshot"|"schedule"|"grant"|"pane_state"|"watch"|"audit"|"settings_snapshot"|"release_train"|"nous_held"|"cli_composer_submission"; actorId:string; key:string; roomId:string; version:number; value:unknown}
/** A release train is product-wide, not part of a room: its row keeps no room (NULL), so a room's ON DELETE CASCADE cannot take it
 * (stable 2026-10-28 lost run-spaceapp 1.1.9 with its captain's old room; migration 0260). It reads back with an empty roomId. */
export const roomlessControlKinds: ReadonlySet<ControlRecord["kind"]> = new Set(["release_train"]);
const storedRoom = (r: ControlRecord): string | null => roomlessControlKinds.has(r.kind) ? null : r.roomId;
export interface ControlRepository {
  get(kind:ControlRecord["kind"],actorId:string,key:string):Promise<ControlRecord|null>;
  list(kind:ControlRecord["kind"],actorId:string|null,roomId?:string):Promise<ControlRecord[]>;
  /**
   * Records of every actor whose `value.status` is one of `statuses`, in
   * `list()` order and with the same 1000-row cap, applied after the status
   * filter. Optional so older or test repositories fall back to `list()`.
   */
  listActive?(kind:ControlRecord["kind"],statuses:readonly string[]):Promise<ControlRecord[]>;
  write(record:ControlRecord,expectedVersion:number):Promise<boolean>;
  withLock<T>(key:string,work:()=>Promise<T>,timeoutMs?:number):Promise<T>;
  dispose():Promise<void>;
}
function controlRecordStatus(value:unknown):string|null{
  if(!value||typeof value!=="object"||Array.isArray(value))return null;
  const status=(value as {status?:unknown}).status;
  return typeof status==="string"?status:null;
}
/** One space_control_records row as SELECT returns it. */
type ControlRow={kind:ControlRecord["kind"];actor_id:string;record_key:string;room_id:string|null;version:number;value:unknown;dot_id?:string|null};

/** withLock gave up: WAITING never got the lock, HOLDING ran past the timeout with it. `key` tells it from a lock taken inside the work. */
export class LockTimeoutError extends Error {
  readonly causeCode = "ROOM_LOCK";
  constructor(readonly key: string, readonly phase: "WAITING" | "HOLDING", ms: number) {
    super(phase === "HOLDING" ? `Operation timed out holding lock for "${key}" after ${ms}ms to prevent room freeze.` : `Lock acquisition timed out waiting for "${key}" after ${ms}ms to prevent room freeze.`);
  }
}

export class InMemoryControlRepository implements ControlRepository {
  private records=new Map<string,ControlRecord>();
  private locks=new Map<string,Promise<unknown>>();
  async withLock<T>(key:string,work:()=>Promise<T>,timeoutMs=12000):Promise<T>{
    const prior=this.locks.get(key)??Promise.resolve();
    let acquireTimer: ReturnType<typeof setTimeout> | undefined;
    let executionTimer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;

    const acquirePromise = new Promise<never>((_, reject) => {
      acquireTimer = setTimeout(() => {
        timedOut = true;
        reject(new LockTimeoutError(key, "WAITING", timeoutMs));
      }, timeoutMs);
    });

    const next=prior.catch(()=>{}).then(async () => {
      if (acquireTimer) clearTimeout(acquireTimer);
      if (timedOut) return;
      const timeoutPromise = new Promise<never>((_, reject) => {
        executionTimer = setTimeout(() => reject(new LockTimeoutError(key, "HOLDING", timeoutMs)), timeoutMs);
      });
      return Promise.race([work(), timeoutPromise]).finally(() => {
        if (executionTimer) clearTimeout(executionTimer);
      });
    });

    this.locks.set(key,next);
    try{
      return await Promise.race([next, acquirePromise]) as T;
    }finally{
      if (acquireTimer) clearTimeout(acquireTimer);
      // A waiter that timed out stays queued behind the holder until it settles, so the next caller still waits.
      void next.catch(()=>{}).finally(()=>{if(this.locks.get(key)===next)this.locks.delete(key);});
    }
  }
  private key(kind:string,actor:string,key:string){return JSON.stringify([kind,actor,key]);}
  async get(kind:ControlRecord["kind"],actorId:string,key:string){return structuredClone(this.records.get(this.key(kind,actorId,key))??null);}
  async list(kind:ControlRecord["kind"],actorId:string|null,roomId?:string){return structuredClone([...this.records.values()].filter(r=>r.kind===kind && (actorId===null||r.actorId===actorId)&&(!roomId||r.roomId===roomId)));}
  async listActive(kind:ControlRecord["kind"],statuses:readonly string[]){return structuredClone([...this.records.values()].filter(r=>r.kind===kind&&statuses.includes(controlRecordStatus(r.value)??"")));}
  async write(record:ControlRecord,expectedVersion:number){const key=this.key(record.kind,record.actorId,record.key);if((this.records.get(key)?.version??0)!==expectedVersion)return false;this.records.set(key,structuredClone({...record,roomId:storedRoom(record)??"",version:expectedVersion+1}));return true;}
  async dispose(){}
}
export class PostgresControlRepository implements ControlRepository {
  constructor(private pool:PgPoolLike,private lockPool:PgPoolLike=pool){}
  // The lock client is held while work() queries the shared pool, so it stays on a pool of its own.
  static fromConnectionString(url:string){return new PostgresControlRepository(createSpacePgPool(url,{max:10}),createDedicatedSpacePgPool(url,{max:10}));}
  async withLock<T>(key:string,work:()=>Promise<T>,timeoutMs=12000):Promise<T>{
    const client=await this.lockPool.connect();
    let lockAcquired = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try{
      const start = Date.now();
      const maxAcquireWait = timeoutMs;
      while (!lockAcquired) {
        const res = await client.query<{ acquired: boolean }>(
          "SELECT pg_try_advisory_lock(hashtextextended($1, 207)) AS acquired",
          [key]
        );
        if (res.rows[0]?.acquired) {
          lockAcquired = true;
          break;
        }
        if (Date.now() - start >= maxAcquireWait) {
          throw new LockTimeoutError(key, "WAITING", Date.now() - start);
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      const remaining = Math.max(1000, timeoutMs - (Date.now() - start));
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new LockTimeoutError(key, "HOLDING", remaining)), remaining);
      });
      return await Promise.race([work(), timeoutPromise]);
    }finally{
      if (timer) clearTimeout(timer);
      if (lockAcquired) {
        try {
          await client.query("SELECT pg_advisory_unlock(hashtextextended($1, 207))",[key]);
        } catch { /* best effort: a failed unlock must not hide the work's result */ }
      }
      client.release?.();
    }
  }
  private row(r:ControlRow):ControlRecord{return {kind:r.kind,actorId:r.actor_id,key:r.record_key,roomId:r.room_id??"",version:r.version,value:r.dot_id && r.value && typeof r.value === "object" && !Array.isArray(r.value) ? {...r.value,dotId:r.dot_id} : r.value};}
  async get(kind:ControlRecord["kind"],actorId:string,key:string){const r=await this.pool.query<ControlRow>("SELECT * FROM space_control_records WHERE kind=$1 AND actor_id=$2 AND record_key=$3",[kind,actorId,key]);return r.rows[0]?this.row(r.rows[0]):null;}
  async list(kind:ControlRecord["kind"],actorId:string|null,roomId?:string){const r=await this.pool.query<ControlRow>("SELECT * FROM space_control_records WHERE kind=$1 AND ($2::text IS NULL OR actor_id=$2) AND ($3::text IS NULL OR room_id=$3) ORDER BY updated_at DESC",[kind,actorId,roomId??null]);return r.rows.map(row=>this.row(row));}
  /** Status filter runs in SQL, so settled history is neither transferred nor parsed by the control tick. */
  async listActive(kind:ControlRecord["kind"],statuses:readonly string[]){const r=await this.pool.query<ControlRow>("SELECT kind,actor_id,record_key,room_id,version,value,dot_id FROM space_control_records WHERE kind=$1 AND value->>'status'=ANY($2::text[]) ORDER BY updated_at DESC",[kind,[...statuses]]);return r.rows.map(row=>this.row(row));}
  /** Identity is (kind, actor, key); room_id follows the latest write so a pane record stays writable after the pane moves rooms. */
  async write(r:ControlRecord,expectedVersion:number){
    const out=expectedVersion===0?await this.pool.query("INSERT INTO space_control_records(kind,actor_id,record_key,room_id,value) VALUES($1,$2,$3,$4,$5::jsonb) ON CONFLICT DO NOTHING RETURNING version",[r.kind,r.actorId,r.key,storedRoom(r),JSON.stringify(r.value)]):
      await this.pool.query("UPDATE space_control_records SET value=$5::jsonb,room_id=$4,version=version+1,updated_at=now() WHERE kind=$1 AND actor_id=$2 AND record_key=$3 AND version=$6 RETURNING version",[r.kind,r.actorId,r.key,storedRoom(r),JSON.stringify(r.value),expectedVersion]);
    return out.rows.length===1;
  }
  async dispose(){await (this.pool as PgPoolLike & {end?:()=>Promise<void>}).end?.();if(this.lockPool!==this.pool)await (this.lockPool as PgPoolLike & {end?:()=>Promise<void>}).end?.();}
}
