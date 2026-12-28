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
