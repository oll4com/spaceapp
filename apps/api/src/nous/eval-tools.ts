/**
 * SpaceApp Model stage C (plan clipboard:G4TViMv5ia8q step 4, operator 4/12): a training-data harness runs Nous's tools for real in a
 * throwaway public sandbox, without a live Nous turn. A token signed with the session secret whose turn id starts with
 * NOUS_EVAL_TURN_PREFIX skips only the MCP route's "turn is running" check; the public hidden set, argument checks, autonomy and
 * approval gates stay, and every call is still a TOOL row under that turn id. Sandbox only: off unless SPACE_NOUS_EVAL_TOOLS=1 on a
 * public install, so stable and dev never run it.
 */
export const NOUS_EVAL_TURN_PREFIX = "nous_eval:";

export const nousEvalToolsEnabled = (env: NodeJS.ProcessEnv = process.env): boolean =>
  env.SPACE_NOUS_EVAL_TOOLS === "1" && env.SPACE_PUBLIC_DISTRIBUTION === "true";

export const isNousEvalTurn = (enabled: boolean | undefined, turnId: string): boolean => enabled === true && turnId.startsWith(NOUS_EVAL_TURN_PREFIX);
