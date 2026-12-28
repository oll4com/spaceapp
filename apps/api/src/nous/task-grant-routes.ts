import { GLM_HELPER_MODEL } from "./glm-helper.js";
import type { HandoverTarget } from "./quota-handover.js";

/**
 * Nous 10/12 (needs-decision 78190, option A; operator standing order nous_msg:cafa6e87 "AWS Opus 4.6 / Sonnet before the GLM options"):
 * a scheduled NON-CODE run whose Gemini, Claude and Codex pools have no room goes to an OpenCode pane on granted credit, in this order:
 * Claude on Amazon Bedrock, Azure OpenAI, Z.ai GLM last (its $300 grant sits at the Gateway's 90% stop). Never code (CODE_MODEL_RULE).
 */
export const TASK_GRANT_ROUTES: readonly HandoverTarget[] = [
  { pool: "gateway-bedrock", type: "opencode", modelId: "space-gateway-bedrock/claude-opus-4-6", name: "Claude Opus 4.6 on Amazon Bedrock", runtimeId: "cli:opencode" },
  { pool: "gateway-azure_openai", type: "opencode", modelId: "space-gateway-azure/gpt-6.2-astra", name: "GPT-6.2 Astra on Azure OpenAI", runtimeId: "cli:opencode" },
  { pool: "gateway-zai", type: "opencode", modelId: GLM_HELPER_MODEL, name: "Z.ai GLM", runtimeId: "cli:opencode" }
];

type Rooms = ReadonlyArray<{ key: string; accounts: number; api?: { exhausted: boolean } | null }>;

/** A Gateway key pool serves while it has a serving account and the ledger has not marked it spent (these pools report no percentage left). */
const grantOpen = (rooms: Rooms, pool: string): boolean => rooms.some((room) => room.key === pool && room.accounts > 0 && !room.api?.exhausted);

/** The first granted route that serves now, or null. */
export const taskGrantRoute = (rooms: Rooms): HandoverTarget | null => TASK_GRANT_ROUTES.find((route) => grantOpen(rooms, route.pool)) ?? null;

/** The granted route an open pane's model spends (by its Gateway provider prefix), with whether that grant serves now; null for any other pane. */
export function paneGrant(rooms: Rooms, modelId: string | null | undefined): { route: HandoverTarget; open: boolean } | null {
  const route = TASK_GRANT_ROUTES.find((entry) => (modelId ?? "").startsWith(`${entry.modelId!.split("/")[0]}/`));
  return route ? { route, open: grantOpen(rooms, route.pool) } : null;
}

/** The rooms without the granted routes OpenCode gets no answer on now (openCodeRouteServes), so no run opens or takes a pane there. */
export async function servingGrants<T extends Rooms[number]>(rooms: T[], serves?: (modelId: string) => Promise<boolean>): Promise<T[]> {
  if (!serves) return rooms;
  const closed = await Promise.all(TASK_GRANT_ROUTES.filter((route) => grantOpen(rooms, route.pool)).map(async (route) => await serves(route.modelId!) ? null : route.pool));
  return rooms.filter((room) => !closed.includes(room.key));
}
