import type { Pane } from "@space/contracts";
import { isFreeZenModel } from "../opencode-free-model.js";
import { paneLabel } from "./digest.js";
import { openCodeRouteServes, reportedGatewayModel, routeClosedText } from "./gateway-no-accounts.js";
import { GLM_HELPER_MODEL, GLM_HELPER_NEXT, PAID_OPEN_MODEL } from "./glm-helper.js";
import { runtimeOfType } from "./quota-handover.js";
import type { NousToolOutcome } from "./tool-deps.js";
import { RUN_FAILED } from "../space-lines.js";

type RouteAdmin = Parameters<typeof openCodeRouteServes>[0];

/**
 * Operator 3/12 14:58 BKK (nous_msg:711db3e3): «never use big pickle: either the Claude accounts or the Antigravity models». 06:44 UTC Nous opened
 * Bob, Cody, Dana and Emma (room Bruno) as OpenCode panes, which start on OpenCode's own default (the free-model picker's opencode/big-pickle),
 * and goal pieces went to them until "Free usage limit reached". Space opens no OpenCode pane and hands no work to one on a free Zen model.
 */
export const FREE_ZEN_NEXT = "Use a Claude Code pane (type claude; code: claude-opus-5-5) or an Antigravity pane (type gemini; non-code only, CODE_MODEL_RULE); "
  + "never OpenCode's free Zen models such as big-pickle (operator 3/12, nous_msg:711db3e3).";

// Operator 15/12 (nous_msg:1b5e9399): while Claude Max has no room, code goes to the paid Azure/Bedrock gateway models, not to Claude.
const PAID_CODE_MODELS = ["space-gateway-azure/gpt-6.2-astra", "space-gateway-bedrock/claude-opus-4-6"];

/** FREE_ZEN_NEXT plus the paid OpenCode routes that serve now (operator 21/12: never one that does not). */
async function openNext(admin: RouteAdmin): Promise<string> {
  const [glm, ...serves] = await Promise.all([GLM_HELPER_MODEL, ...PAID_CODE_MODELS].map((model) => openCodeRouteServes(admin, model)));
  const models = PAID_CODE_MODELS.filter((_, index) => serves[index]);
  return FREE_ZEN_NEXT + (models.length ? ` For code while Claude Max has no room: an OpenCode pane on a paid gateway model that serves now (space_open_panes type opencode with modelId ${models.join(" or ")}).` : "")
    + (glm ? ` For non-code: ${GLM_HELPER_NEXT}.` : "");
}

export { PAID_OPEN_MODEL };

/** An OpenCode pane on a free Zen model; one with no model yet runs OpenCode's own default, which the free-model picker sets to a free one. */
export const freeZenPane = (pane: Pick<Pane, "terminalRuntimeId" | "modelId">): boolean =>
  pane.terminalRuntimeId === "cli:opencode" && (!pane.modelId || isFreeZenModel(pane.modelId));

/** The panes that may not take this work, as refusal text, or null; saves and answers are the caller's to skip. */
export function freeZenGuard(panes: Pane[]): { held: Pane[]; text: string } | null {
  const held = panes.filter(freeZenPane);
  return held.length ? { held, text: `Not sent to ${held.map((pane) => `${paneLabel(pane)} (OpenCode on ${pane.modelId ?? "its free default model"})`).join(", ")}: ${FREE_ZEN_NEXT}` } : null;
}

/** space_open_panes / Space Control panes.open: a new OpenCode pane starts on OpenCode's free default, so one opens only on a paid gateway `modelId` or where Space sets GLM on it (`glm`), and only while that route serves. */
export async function freeZenOpenRefusal(admin: RouteAdmin, types: string[], glm = false, modelId?: string): Promise<NousToolOutcome | null> {
  if (!types.some((type) => runtimeOfType(type) === "cli:opencode")) return null;
  const refuse = async (display: string, why: string): Promise<NousToolOutcome> => ({ ok: false, refused: true, display, result: `${why} ${await openNext(admin)} Nothing was opened.` });
  const model = modelId ?? (glm ? GLM_HELPER_MODEL : null);
  if (!model) return refuse("No OpenCode pane", "A new OpenCode pane starts on OpenCode's free Zen model (big-pickle), so Space opens none without a paid modelId.");
  if (!PAID_OPEN_MODEL.test(model)) return refuse("No OpenCode pane on that model",
    `${model} is not a paid Space Gateway model: a new OpenCode pane opens only on space-gateway-azure/*, space-gateway-bedrock/* or space-gateway-zai/*.`);
  return await openCodeRouteServes(admin, model) ? null : refuse("No OpenCode pane: its model is not served", routeClosedText(model));
}

/** Operator 15/12: Space Control panes.open with input.modelId is space_open_panes with that model (its paid-model check and model set), alone in its call. */
export function modelPanesOpen(room: string, actions: Array<Record<string, unknown>>): NousToolOutcome | { room: string; panes: Array<{ type: string; count: number }>; modelId: string } | null {
  const action = actions.find((entry) => entry.kind === "resource" && entry.operation === "panes.open" && typeof (entry.input as { modelId?: unknown } | undefined)?.modelId === "string");
  if (!action) return null;
  if (actions.length !== 1) return { ok: false, display: "panes.open with a model runs alone", result: "Send panes.open with input.modelId in a space_execute call of its own. Nothing was done." };
  const input = action.input as { counts?: Record<string, number>; modelId: string };
  return { room, panes: Object.entries(input.counts ?? {}).map(([type, count]) => ({ type, count })), modelId: input.modelId };
}

/** "Free usage limit reached", "Free usage exceeded", 429s, quota and balance stops of an OpenCode run (its screen or the run-failed report). */
const PROVIDER_LIMIT = /\b(?:usage|rate|quota) limit\b|\busage (?:exceeded|limit reached)\b|\bquota (?:reached|exceeded|exhausted)\b|\binsufficient (?:balance|credits?|funds|quota)\b|\b429\b/i;

/** An OpenCode pane whose last run stopped on its model's provider limit: stranded, so space_close_pane with moved saves its newest report and closes it. */
export function openCodeLimitStranded(pane: Pick<Pane, "terminalRuntimeId">, observed: { usageLimited?: boolean } | null, report: { summary: string } | null): boolean {
  // 18/12 Hugo (Ops, space-gateway-bedrock): Space's "Space Gateway no_accounts for <model>" block is a provider with no room too.
  return pane.terminalRuntimeId === "cli:opencode" && (Boolean(observed?.usageLimited) || Boolean(report && ((report.summary.startsWith(RUN_FAILED) && PROVIDER_LIMIT.test(report.summary))
    || reportedGatewayModel(report.summary, null) !== null)));
}
