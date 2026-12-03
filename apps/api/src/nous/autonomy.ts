import type { NousAutonomy, NousSettingsInput } from "@space/contracts";
import { NOUS_CAPABILITY_APPROVALS } from "./capabilities.js";

// Plan clipboard:lIJvTm_bz0ck step Ε13 (operator 1/12, option A): the person's autonomy level from the phone. A turn the person started
// (their message, their answer to a decision) does what they asked at every level; the level holds what Nous does by itself.
const PERSON_STARTED = new Set(["OPERATOR", "DECISION"]);

/** Why this tool call is held at this level, or null. Tools outside NOUS_CAPABILITY_APPROVALS (reads, the answer itself) always run. */
export function nousAutonomyRefusal(level: NousAutonomy | undefined, reason: string | undefined, tool: string): string | null {
  const approval = NOUS_CAPABILITY_APPROVALS[tool];
  if (!level || level === "small" || level === "category" || (reason && PERSON_STARTED.has(reason)) || !approval || approval === "none") return null;
  if (level === "propose" && approval === "decide") return null;
  return level === "observe"
    ? "Not run: the person set Nous to Observe, so in a turn they did not start you change nothing and ask nothing; tell them what you saw in your answer."
    : "Not run: the person set Nous to Propose, so in a turn they did not start you change nothing yourself; propose it with space_ask_operator and wait for their yes.";
}

/** Category is the level that lets the server approve Nous's learned sends to third parties (maySend); any other level set turns that off. */
export const nousAutonomyAllowances = (patch: NousSettingsInput): Partial<NousSettingsInput> => patch.autonomy ? { maySend: patch.autonomy === "category" } : {};
