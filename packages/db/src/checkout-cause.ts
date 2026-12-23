import type pg from "pg";

/** Node's errno codes on a database socket; they name no owner elsewhere (a worker's or the gateway's socket fails with them too). */
const SOCKET_ERRNO = new Set(["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EHOSTUNREACH", "ENOTFOUND"]);
/** Φ2: pg-pool's checkout timeout and pg's "Connection terminated" carry no code, and an errno names no owner; Space tags them `causeCode` (apps/api error-cause.ts reads it), never their words. */
export function databaseDown<E>(error: E): E {
  const code = error && typeof error === "object" ? (error as { code?: unknown }).code : null;
  if (code === undefined || (typeof code === "string" && SOCKET_ERRNO.has(code))) Object.assign(error as object, { causeCode: "DATABASE_DOWN" });
  return error;
}

type Callback = (error: Error | undefined, client?: pg.PoolClient, done?: (release?: unknown) => void) => void;
/** Every codeless or errno failed checkout is the database not answering; a PostgreSQL SQLSTATE keeps its own code alone. pool.query checks out through this too. */
export function tagCheckoutFailures(pool: pg.Pool): pg.Pool {
  const checkout = pool.connect.bind(pool) as unknown as (cb?: Callback) => Promise<pg.PoolClient> | undefined;
  pool.connect = ((cb?: Callback) => cb
    ? checkout((error, client, done) => cb(error && databaseDown(error), client, done))
    : checkout()!.catch((error: unknown) => { throw databaseDown(error); })) as typeof pool.connect;
  return pool;
}
