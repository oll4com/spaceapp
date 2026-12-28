type AzureCapability = "tools" | "reasoning.effort" | "reasoning.context";
type Refusal = { param: AzureCapability; detail: string; confirmOnResource: boolean };

const CUSTOM_TOOL_REFUSALS = new Set(["invalid value: 'custom'", "invalid value: 'custom'."]);

/** A few pre-output validation errors vary on the very same resource; arbitrary 400s must never replay a turn. */
export function azureCodexRefusal(error: { code?: unknown; param?: unknown; message?: unknown } | null | undefined): Refusal | null {
  if (error?.param === "tools" && error.code === "unknown_parameter" && typeof error.message === "string" && CUSTOM_TOOL_REFUSALS.has(error.message.toLowerCase())) {
    return { param: "tools", detail: "Azure rejected the custom tool format (tools).", confirmOnResource: true };
  }
  if (error?.param === "reasoning.effort" && (error.code === "unsupported_parameter" || error.code === "unsupported_value")) {
    return { param: "reasoning.effort", detail: "Azure rejected the requested reasoning effort (reasoning.effort).", confirmOnResource: error.code === "unsupported_parameter" };
  }
  if (error?.param === "reasoning.context" && error.code === "unsupported_parameter") {
    return { param: "reasoning.context", detail: "Azure rejected the reasoning context (reasoning.context).", confirmOnResource: false };
  }
  return null;
}

export function requestedAzureCapability(body: Record<string, unknown>, param: AzureCapability) {
  if (param !== "tools") {
    const reasoning = body.reasoning as Record<string, unknown> | null;
    return typeof reasoning?.[param === "reasoning.effort" ? "effort" : "context"] === "string";
  }
  const custom = (tool: {type?: unknown; name?: unknown} | null) => tool?.type === "custom" && typeof tool.name === "string" && !!tool.name;
  const hasCustom = (tools: unknown) => Array.isArray(tools) && tools.some(t => custom(t) || (t?.type === "namespace" && Array.isArray(t.tools) && t.tools.some(custom)));
  return hasCustom(body.tools) || (Array.isArray(body.input) && body.input.some(i => i?.type === "additional_tools" && hasCustom(i.tools)));
}

/** Azure's 400 to hosted web search a deployment does not serve names neither a code nor a parameter (16/12: gpt-6.3-astra-2026-12-11). */
export const isUntypedAzureRefusal = (error: { code?: unknown; param?: unknown } | null | undefined) => Boolean(error) && error!.code == null && error!.param == null;

/** The body without hosted web search tools (null: none to drop); the turn runs on, only without web search. */
export function withoutHostedWebSearch<T extends Record<string, unknown>>(body: T): T | null {
  const webSearch = (tool: unknown) => /^web_search/.test(String((tool as { type?: unknown } | null)?.type ?? ""));
  if (!Array.isArray(body.tools) || !body.tools.some(webSearch)) return null;
  const next: Record<string, unknown> = { ...body, tools: body.tools.filter((tool: unknown) => !webSearch(tool)) };
  if (webSearch(body.tool_choice)) delete next.tool_choice; // it would name a tool no longer sent
  return next as T;
}
