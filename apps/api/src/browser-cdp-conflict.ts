import { SpaceConflictError } from "@space/runtime";

// Chrome closed, reloaded, navigated or hung the tab under a command: a retry (which probes a stalled client) fixes it, so 409 not 500 (goal e803 audit, 4-6/12 API 500s).
const TRANSIENT = /No target with given id|Cannot find context with specified id|Execution context was destroyed|Target closed|Session with given id not found|Chrome DevTools Protocol socket (closed|is not open|failed to open)|Timed out opening Chrome DevTools Protocol socket|Chrome DevTools Protocol [\w.]+ timed out after/;

/** A transient CDP target/context/socket error as a SpaceConflictError (409) with a retry hint; any other error unchanged. */
export function cdpConflict(error: unknown): unknown {
  if (!(error instanceof Error) || error instanceof SpaceConflictError || !TRANSIENT.test(error.message)) return error;
  return new SpaceConflictError(`The browser tab changed, closed or stopped answering during the command (${error.message}); list the pages and try again.`);
}

export const withCdpConflict = <A extends unknown[], R>(handler: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => {
  try { return await handler(...args); } catch (error) { throw cdpConflict(error); }
};
