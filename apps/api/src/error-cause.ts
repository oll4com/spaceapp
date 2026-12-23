import { NOUS_CLI_KILLED } from "@space/contracts";
/** Φ2 (12/11: 8 min after a boot every Nous pane tool failed with a bare pool timeout): a failed tool's cause and when to retry, read from codes only. */
export const ERROR_CAUSES = {
  // 13/11 Score lever (57014 on 13/11 02:08 read as "database unavailable"): the database answered; the query ran past its limit.
  QUERY_TIMEOUT: " (Cause: query too slow: it ran past its time limit and was cancelled. Narrow it (a WHERE on an indexed or time column, fewer joins, a LIMIT) and run it again.)",
  DATABASE_DOWN: " (Cause: database unavailable: PostgreSQL is not answering or the connection pool is full, as just after a boot. Space reconnects by itself: retry in 1 minute; "
    + "read the pane first if this was a send.)",
  ROOM_LOCK: " (Cause: room lock held: another operation in this room had not finished. Retry in 1 minute; read the pane first, that operation may have done it.)",
  RUNTIME_NOT_READY: " (Cause: runtime not ready: the pane's CLI is starting, stopped or not attached yet. Retry in 30 seconds, once space_read_pane shows its prompt; reopen it if it is closed.)"
} as const;
export type ErrorCauseCode = keyof typeof ERROR_CAUSES;

// PostgreSQL admin/crash shutdown, starting up, too many clients, connection exceptions; node's refused or reset socket.
const DATABASE_DOWN_CODES = new Set(["57P01", "57P02", "57P03", "53300", "08000", "08001", "08003", "08006", "ECONNREFUSED", "ECONNRESET", "CONNECTION_DROPPED"]);

/** Marks an error with the cause Space knows it has (a missing pane controller, a room lock wait). */
export const withCauseCode = <E extends Error>(error: E, causeCode: ErrorCauseCode): E => Object.assign(error, { causeCode });
/** A failed database checkout or a dropped connection: tagged only when PostgreSQL or node gave no code of its own. */
export function databaseDown<E>(error: E): E {
  if (error && typeof error === "object" && (error as { code?: unknown }).code === undefined) Object.assign(error, { causeCode: "DATABASE_DOWN" });
  return error;
}

/** The cause an error's codes name: PostgreSQL's SQLSTATE (`code`, or nous/db.ts's `dbCode`), node's errno, Space's `causeCode` or `holdCode`. */
export function errorCauseCode(error: unknown): ErrorCauseCode | null {
  const { code, dbCode, causeCode, holdCode } = (error && typeof error === "object" ? error : {}) as Record<string, unknown>;
  if (code === "57014" || dbCode === "57014") return "QUERY_TIMEOUT";
  for (const value of [causeCode, dbCode]) if (typeof value === "string" && Object.hasOwn(ERROR_CAUSES, value)) return value as ErrorCauseCode;
  if ([code, dbCode].some((value) => typeof value === "string" && DATABASE_DOWN_CODES.has(value))) return "DATABASE_DOWN";
  if (code === "ROOM_LOCK_TIMEOUT") return "ROOM_LOCK";
  if (holdCode === "CLI_ENDED") return "RUNTIME_NOT_READY";
  return null;
}

/** A failed outcome's typed `errorCause`, or nothing. */
export const errorCauseField = (error: unknown): { errorCause?: ErrorCauseCode } => { const cause = errorCauseCode(error); return cause ? { errorCause: cause } : {}; };
/** The cause sentence a failed tool's answer ends with, or "". */
export const errorCause = (error: unknown): string => { const cause = errorCauseCode(error); return cause ? ERROR_CAUSES[cause] : ""; };

/** Node's errno on an untagged error names no owner (the worker's, the gateway's or a provider's socket): not Space's database. */
const UNOWNED_ERRNO = new Set(["ECONNREFUSED", "ECONNRESET"]);
export type TurnFailureCode = typeof NOUS_CLI_KILLED | "DATABASE_DOWN" | "QUERY_TIMEOUT";

/** Φ2: the code of a turn failure that is Space's own restart (the worker's CLI killed by a signal) or database, from codes only. */
export function turnFailureCode(error: unknown): TurnFailureCode | undefined {
  const { code, causeCode } = (error ?? {}) as { code?: unknown; causeCode?: unknown };
  if (code === NOUS_CLI_KILLED) return NOUS_CLI_KILLED;
  if (causeCode === undefined && typeof code === "string" && UNOWNED_ERRNO.has(code)) return undefined;
  const cause = errorCauseCode(error);
  return cause === "DATABASE_DOWN" || cause === "QUERY_TIMEOUT" ? cause : undefined;
}
