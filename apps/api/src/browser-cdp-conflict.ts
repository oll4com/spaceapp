import { SpaceConflictError } from "@space/runtime";

const TRY_AGAIN = "The browser tab changed, closed or stopped answering during the command; list the pages and try again.";

/** Chrome closed, reloaded, navigated or hung the tab under a command: a retry (which probes a stalled client) fixes it, so 409 not 500 (goal e803 audit, 4-6/12 API 500s). */
export class CdpGoneError extends SpaceConflictError {
  constructor(message: string, readonly cdpCode?: number) { super(`${message} ${TRY_AGAIN}`); }
}

const SESSION_NOT_FOUND = -32001;
const SERVER_ERROR = -32000;
/** JSON-RPC "invalid params": also how Chrome refuses the move or end of a touch that is already over. */
export const CDP_INVALID_PARAMS = -32602;

/** Chrome's refusal of a command. Gone: the session; a Runtime command's page context; the target a Target command names (Chrome calls that id an invalid parameter). */
export function cdpCommandError(method: string, error: { code?: number; message?: string }): Error {
  const message = error.message ?? "Chrome DevTools Protocol command failed.";
  const gone = error.code === SESSION_NOT_FOUND || (error.code === SERVER_ERROR && method.startsWith("Runtime.")) || (error.code === CDP_INVALID_PARAMS && method.startsWith("Target."));
  return gone ? new CdpGoneError(message, error.code) : Object.assign(new Error(message), { cdpCode: error.code });
}

// shortcut: a Browser Host started before 23/12 sends these only as text; delete this test and both functions below after its next restart.
const TRANSIENT = /No target with given id|Cannot find context with specified id|Execution context was destroyed|Target closed|Session with given id not found|Chrome DevTools Protocol socket (closed|is not open|failed to open)|Timed out opening Chrome DevTools Protocol socket|Chrome DevTools Protocol [\w.]+ timed out after/;

/** A transient CDP target/context/socket error as a SpaceConflictError (409) with a retry hint; any other error unchanged. */
export function cdpConflict(error: unknown): unknown {
  if (!(error instanceof Error) || error instanceof SpaceConflictError || !TRANSIENT.test(error.message)) return error;
  return new CdpGoneError(error.message);
}

export const withCdpConflict = <A extends unknown[], R>(handler: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => {
  try { return await handler(...args); } catch (error) { throw cdpConflict(error); }
};
