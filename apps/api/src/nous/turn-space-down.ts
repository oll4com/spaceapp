import { NOUS_CLI_KILLED } from "@space/contracts";
import { turnFailureCode } from "../error-cause.js";
import { SpaceRouteError } from "./space-provider.js";

/** 12/11: a turn Space's restart killed or whose database stopped answering is not Nous failing; through the router, its last route's failure decides. */
export function spaceFailedUnderTurn(error: unknown): boolean {
  if (error instanceof SpaceRouteError) { const code = error.failures.at(-1)?.code; return code === NOUS_CLI_KILLED || code === "DATABASE_DOWN" || code === "QUERY_TIMEOUT"; }
  return turnFailureCode(error) !== undefined;
}
