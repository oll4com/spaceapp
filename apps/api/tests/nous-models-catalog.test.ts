import { describe, expect, it } from "vitest";
import type { Model } from "@space/contracts";
import { aaFor, nousModelsView } from "../src/nous/models-catalog.js";

const model = (over: Partial<Model>): Model => ({ id: "m", providerId: "p", displayName: "M", status: "VERIFIED", contextWindow: null, supportsTools: true,
  supportsVision: false, supportsRealtime: false, supportsReasoning: false, defaultReasoningEffort: null, ...over });

describe("Nous › Models view", () => {
  it("joins the ranking, the providers' models and the voice registry, inputs from typed fields only", () => {
    const view = nousModelsView({ checkedAt: "2026-12-20T00:00:00.000Z", artificialAnalysis: "used", models: [
      { id: "zai:glm", provider: "space-gateway-zai", model: "glm", score: 4, ms: 900, ok: true, aa: { intelligence: 40, coding: 35, bogus: 1, legal: "x" } },
      { id: "nvidia:down", provider: "space-gateway-nvidia", model: "down", score: 0, ok: false }
    ] }, [model({ id: "vis", supportsVision: true }), model({ id: "off", status: "DISABLED" })],
    [{ id: "gemini", displayName: "Gemini", configured: false, models: [{ id: "gemini-4-live", label: "Gemini 4 Live", capabilities: { vision: true } }] }] as never);
    const byId = new Map(view.models.map((row) => [row.id, row]));
    expect(byId.get("zai:glm")).toMatchObject({ source: "gateway", inputs: ["text"], available: true, check: 4, aa: { intelligence: 40, coding: 35 } });
    expect(byId.get("zai:glm")?.aa).not.toHaveProperty("bogus");
    expect(byId.get("nvidia:down")?.available).toBe(false);
    expect(byId.get("p:vis")).toMatchObject({ source: "provider", inputs: ["text", "image"], available: true });
    expect(byId.get("p:off")?.available).toBe(false);
    expect(byId.get("gemini:gemini-4-live")).toMatchObject({ source: "voice", inputs: ["audio", "image"], available: false });
    expect(byId.has("transcription:gemini-4-live")).toBe(false);
    expect(byId.get("transcription:whisper-1")?.inputs).toEqual(["audio"]);
  });

  it("shows no gateway rows before the first ranking", () => {
    expect(nousModelsView(null, [], []).models.every((row) => row.source === "voice")).toBe(true);
  });

  it("adds the CLI catalog and every key pool, scores each from the AA catalog and reads Codex's typed modalities", () => {
    const aaCatalog = { claudefable52medium: { intelligence: 54 }, claudefable52high: { intelligence: 57, legal: 40 }, gpt6sol: { intelligence: 39 }, glm53: { intelligence: 32 } };
    const view = nousModelsView({ models: [{ id: "zai:glm-5.3", provider: "space-gateway-zai", model: "glm-5.3", score: 3, ok: true }], aaCatalog }, [], [], {
      council: [{ id: "claude/claude-fable-5-2", displayName: "Claude Fable 5.2", providerId: "claude", available: true, note: null },
        { id: "codex/gpt-6-sol", displayName: "GPT-6 Sol", providerId: "codex", available: false, note: null }],
      pools: [{ provider: "zai", models: ["glm-5.3", "glm-5.3-flash"], error: null }, { provider: "azure-openai", models: null, error: "No active key." }] as never,
      modalities: new Map([["gpt-6-sol", { inputModalities: ["text", "image", "video"] }]])
    });
    const byId = new Map(view.models.map((row) => [row.id, row]));
    expect(byId.get("claude/claude-fable-5-2")).toMatchObject({ source: "cli", inputs: ["text"], available: true, aa: { intelligence: 57, legal: 40 } });
    expect(byId.get("codex/gpt-6-sol")).toMatchObject({ inputs: ["text", "image"], available: false, aa: { intelligence: 39 } });
    expect(byId.get("zai:glm-5.3")?.aa).toEqual({ intelligence: 32 });
    expect(byId.has("pool:zai:glm-5.3")).toBe(false);
    expect(byId.get("pool:zai:glm-5.3-flash")).toMatchObject({ source: "gateway", available: true, aa: { intelligence: 32 } });
    expect(aaFor(aaCatalog, "gpt-6")).toEqual({});
  });
});
