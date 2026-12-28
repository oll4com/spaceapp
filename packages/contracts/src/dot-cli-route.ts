import { NOUS_FREE_POOLS } from "./nous.js";

export interface DotCliRoute { provider: "claude" | "gemini" | "opencode"; model: string; pool?: string }

/**
 * The isolated agent-tools run that gives a Dot its Space tools on a Chat provider other than Codex. Null: that model has no such run,
 * so the turn goes without the tools (OpenCode Zen's free models refuse a request that carries only Space's tools). OpenCode ids are `<OpenCode provider>/<model>`; the runner calls the same Gateway endpoint for each.
 */
export function dotCliRoute(providerId: string | null | undefined, modelId: string | null | undefined): DotCliRoute | null {
  const model = modelId && modelId !== "auto" ? modelId : "";
  if (providerId === "cli:claude") return { provider: "claude", model };
  if (providerId === "cli:gemini") return model ? { provider: "gemini", model } : null;
  if (providerId !== "opencode") return null;
  const slash = model.indexOf("/");
  const source = model.slice(0, Math.max(slash, 0)), name = model.slice(slash + 1);
  if (source === "space-gateway-claude") return { provider: "opencode", model: name };
  if (source === "space-gateway-bedrock") return { provider: "opencode", model: name, pool: "bedrock" };
  const pool = Object.values(NOUS_FREE_POOLS).find(({ slug }) => source === `space-gateway-${slug}`);
  return pool ? { provider: "opencode", model: `${pool.prefix}:${name}` } : null;
}
