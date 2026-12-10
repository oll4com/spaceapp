import type { Pane } from "@space/contracts";
import { isFreeZenModel } from "../opencode-free-model.js";
import { paneLabel } from "./digest.js";
import { GLM_HELPER_NEXT } from "./glm-helper.js";
import { runtimeOfType } from "./quota-handover.js";
import type { NousToolOutcome } from "./tool-deps.js";

/**
 * Operator 3/12 14:58 BKK (nous_msg:711db3e3): «never use big pickle: either the Claude accounts or the Antigravity models». 06:44 UTC Nous opened
 * Bob, Cody, Dana and Emma (room Bruno) as OpenCode panes, which start on OpenCode's own default (the free-model picker's opencode/big-pickle),
 * and goal pieces went to them until "Free usage limit reached". Space opens no OpenCode pane and hands no work to one on a free Zen model.
 */
export const FREE_ZEN_NEXT = "Use a Claude Code pane (type claude; code: claude-opus-5-5) or an Antigravity pane (type gemini; non-code only, CODE_MODEL_RULE), "
  + `or ${GLM_HELPER_NEXT}; never OpenCode's free Zen models such as big-pickle (operator 3/12, nous_msg:711db3e3).`;

/** An OpenCode pane on a free Zen model; one with no model yet runs OpenCode's own default, which the free-model picker sets to a free one. */
export const freeZenPane = (pane: Pick<Pane, "terminalRuntimeId" | "modelId">): boolean =>
  pane.terminalRuntimeId === "cli:opencode" && (!pane.modelId || isFreeZenModel(pane.modelId));

/** The panes that may not take this work, as refusal text, or null; saves and answers are the caller's to skip. */
export function freeZenGuard(panes: Pane[]): { held: Pane[]; text: string } | null {
  const held = panes.filter(freeZenPane);
  return held.length ? { held, text: `Not sent to ${held.map((pane) => `${paneLabel(pane)} (OpenCode on ${pane.modelId ?? "its free default model"})`).join(", ")}: ${FREE_ZEN_NEXT}` } : null;
}

/** space_open_panes / Space Control panes.open: a new OpenCode pane starts on OpenCode's free default, so none is opened, except where Space sets GLM on it (`glm`). */
export function freeZenOpenRefusal(types: string[], glm = false): NousToolOutcome | null {
  return !glm && types.some((type) => runtimeOfType(type) === "cli:opencode") ? { ok: false, refused: true, display: "No OpenCode pane",
    result: `A new OpenCode pane starts on OpenCode's free Zen model (big-pickle), so Space opens none. ${FREE_ZEN_NEXT} Nothing was opened.` } : null;
}

/** "Free usage limit reached", "Free usage exceeded", 429s, quota and balance stops of an OpenCode run (its screen or the run-failed report). */
const PROVIDER_LIMIT = /\b(?:usage|rate|quota) limit\b|\busage (?:exceeded|limit reached)\b|\bquota (?:reached|exceeded|exhausted)\b|\binsufficient (?:balance|credits?|funds|quota)\b|\b429\b/i;

/** An OpenCode pane whose last run stopped on its model's provider limit: stranded, so space_close_pane with moved saves its newest report and closes it. */
export function openCodeLimitStranded(pane: Pick<Pane, "terminalRuntimeId">, observed: { usageLimited?: boolean } | null, report: { summary: string } | null): boolean {
  return pane.terminalRuntimeId === "cli:opencode" && (Boolean(observed?.usageLimited) || Boolean(report && /^Run failed\b/.test(report.summary) && PROVIDER_LIMIT.test(report.summary)));
}
