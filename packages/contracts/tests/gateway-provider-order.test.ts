import { describe, expect, it } from "vitest";
import { GATEWAY_DEFAULT_PROVIDER_ORDER, gatewayProviderOrderOf, gatewayProviderOrderSchema, gatewayProviderSchema, gatewayStatusSchema, nousModelMatchesProvider, nousSpaceModel, GATEWAY_FREE_KEY_PROVIDERS, vaultAgentKeySaveRequestSchema } from "../src/index.js";

const on = (route: string, enabled = true) => ({ route, enabled });

describe("Space Gateway provider order", () => {
  it("puts the routes in order: subscriptions on, cloud credits and the local model off", () => {
    expect(GATEWAY_DEFAULT_PROVIDER_ORDER).toEqual([on("CLAUDE"), on("CODEX"), on("CLAUDE_OPENCODE"), on("AZURE_OPENAI"), on("ANTIGRAVITY"), on("ANTIGRAVITY_CLAUDE"), on("ANTIGRAVITY_FLASH"), on("BEDROCK", false), on("VERTEX", false), on("LOCAL", false)]);
    expect(gatewayProviderOrderSchema.safeParse(GATEWAY_DEFAULT_PROVIDER_ORDER).success).toBe(true);
  });

  it("gives a stored order and keeps the operator's choices", () => {
    const stored = [on("CODEX"), on("OPENROUTER"), on("CLAUDE"), on("CLAUDE_OPENCODE", false), on("ANTIGRAVITY"), on("OPENAI_API", false), on("DEEPSEEK", false)];
    expect(gatewayProviderOrderOf(stored)).toEqual([on("CODEX"), on("CLAUDE"), on("CLAUDE_OPENCODE", false), on("AZURE_OPENAI"), on("ANTIGRAVITY"), on("ANTIGRAVITY_CLAUDE"), on("ANTIGRAVITY_FLASH"), on("BEDROCK", false), on("VERTEX", false), on("LOCAL", false)]);
    const legacy = [on("CLAUDE"), on("CODEX"), on("CLAUDE_OPENCODE"), on("ANTIGRAVITY"), on("ANTIGRAVITY_CLAUDE"), on("ANTIGRAVITY_FLASH"), on("BEDROCK"), on("LOCAL", false), on("VERTEX", false)];
    expect(gatewayProviderOrderOf(legacy)).toEqual([...legacy.slice(0, 3), on("AZURE_OPENAI"), ...legacy.slice(3)]);
    const reordered = [on("AZURE_OPENAI", false), ...legacy];
    expect(gatewayProviderOrderOf(reordered)).toEqual(reordered);
  });

  it("takes a status row for every provider (12/11: a fixed 20 answered 422 once the providers passed 20)", () => {
    const rows = gatewayProviderSchema.options.map((provider) => ({ provider, total: 1, active: 1 }));
    expect(rows.length).toBeGreaterThan(20);
    expect(gatewayStatusSchema.shape.accounts.shape.byProvider.safeParse(rows).success).toBe(true);
  });

  it("parses Space route models and matches native Antigravity argon vs flash", () => {
    expect(nousSpaceModel("gemini:gemini-4-argon-high")).toEqual({ route: "ANTIGRAVITY", model: "gemini-4-argon-high" });
    expect(nousSpaceModel("gemini:gemini-3.8-flash-high")).toEqual({ route: "ANTIGRAVITY_FLASH", model: "gemini-3.8-flash-high" });
    expect(nousSpaceModel("gemini-flash:gemini-3.8-flash-high")).toEqual({ route: "ANTIGRAVITY_FLASH", model: "gemini-3.8-flash-high" });
    expect(nousSpaceModel("claude:claude-sonnet-5-5")).toEqual({ route: "CLAUDE", model: "claude-sonnet-5-5" });
    expect(nousModelMatchesProvider("azure:gpt-6.2-sol", "space")).toBe(true);
    expect(nousModelMatchesProvider("azure:gpt-6.2-astra", "space")).toBe(false);
    expect(nousModelMatchesProvider("groq:llama-3.3-70b-versatile", "space")).toBe(false);
  });

  it("takes the free key pool a saved Vault key joins by its typed provider, never its label, and refuses a paid pool (operator 7/11)", () => {
    const save = (gatewayProvider?: unknown) => vaultAgentKeySaveRequestSchema.safeParse({ label: "Groq API key", value: "k", ...(gatewayProvider === undefined ? {} : { gatewayProvider }) });
    for (const provider of GATEWAY_FREE_KEY_PROVIDERS) expect(save(provider).data?.gatewayProvider).toBe(provider);
    expect([save().data?.gatewayProvider, save(null).data?.gatewayProvider]).toEqual([null, null]);
    for (const paid of ["OPENAI_API", "OPENROUTER", "DEEPSEEK", "CLAUDE", "Groq"]) expect(save(paid).success).toBe(false);
  });
});
