import { describe, expect, it } from "vitest";
import { claudeCostUsd, costUsd, geminiCostUsd, inputPrices, priceForModel } from "../src/pricing/pricing.js";

describe("request cost (codex-lb parity)", () => {
  it("resolves exact, dated and aliased models, and refuses unknown gpt-5.x", () => {
    expect(priceForModel("gpt-5.5")?.model).toBe("gpt-5.5");
    expect(priceForModel("GPT-5.5")?.model).toBe("gpt-5.5");
    expect(priceForModel("gpt-5.5-2026-04-01")?.model).toBe("gpt-5.5");
    expect(priceForModel("gpt-5.6")?.model).toBe("gpt-5.6-sol");
    expect(priceForModel("gpt-5.6-sol-xhigh")?.model).toBe("gpt-5.6-sol");
    expect(priceForModel("gpt-5.99-new")).toBeNull();
    expect(priceForModel(null)).toBeNull();
  });

  it("prices cached input separately and applies service tiers and long context", () => {
    // gpt-5.5: input 5, cached 0.5, output 30 per 1M.
    expect(costUsd({ inputTokens: 100_000, cachedInputTokens: 40_000, outputTokens: 10_000 }, "gpt-5.5", null)).toBeCloseTo(0.06 * 5 + 0.04 * 0.5 + 0.01 * 30);
    // priority: input 12.5, cached 1.25, output 75.
    expect(costUsd({ inputTokens: 1_000_000, cachedInputTokens: 0, outputTokens: 0 }, "gpt-5.5", "priority")).toBeCloseTo(12.5);
    expect(costUsd({ inputTokens: 1_000_000, cachedInputTokens: 0, outputTokens: 0 }, "gpt-5.5", "fast")).toBeCloseTo(12.5);
    // over 272k input tokens: long-context rates (10 / 1 / 45).
    expect(costUsd({ inputTokens: 300_000, cachedInputTokens: 0, outputTokens: 0 }, "gpt-5.5", null)).toBeCloseTo(0.3 * 10);
    // flex long context without a flex long rate falls back to doubled flex input.
    expect(costUsd({ inputTokens: 300_000, cachedInputTokens: 0, outputTokens: 0 }, "gpt-5.6-sol", "flex")).toBeCloseTo(0.3 * 4);
  });

  it("keeps unknown usage or prices unknown", () => {
    expect(costUsd(null, "gpt-5.5", null)).toBeNull();
    expect(costUsd({ inputTokens: null, cachedInputTokens: null, outputTokens: 5 }, "gpt-5.5", null)).toBeNull();
    expect(costUsd({ inputTokens: 5, cachedInputTokens: null, outputTokens: 5 }, "mystery-model", null)).toBeNull();
    expect(costUsd({ inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 }, "gpt-5.5", null)).toBe(0);
  });
});

describe("GPT-6.1 Sol price", () => {
  it("uses the published standard and long-context cards (cached input half of GPT-6 Sol's)", () => {
    expect(costUsd({ inputTokens: 100_000, cachedInputTokens: 80_000, outputTokens: 1000 }, "gpt-6.1-sol", null)).toBeCloseTo(0.02 * 2 + 0.08 * 0.1 + 0.001 * 10, 10);
    expect(costUsd({ inputTokens: 300_000, cachedInputTokens: 0, outputTokens: 0 }, "gpt-6.1-sol", null)).toBeCloseTo(0.3 * 4, 10);
  });
});

describe("Gemini prices", () => {
  it("prices cached input lower and thinking as output, for the API and Antigravity names of a model", () => {
    const usage = { promptTokens: 1_000_000, cachedTokens: 800_000, outputTokens: 10_000, thoughtsTokens: 30_000 };
    const expected = 0.2 * 0.75 + 0.8 * 0.075 + 0.04 * 3.75;
    for (const model of ["gemini-3.8-flash", "gemini-3.8-flash-n", "gemini-3.8-flash-high", "models/gemini-3.8-flash"]) {
      expect(geminiCostUsd(usage, model, Date.UTC(2026, 11, 31))).toBeCloseTo(expected, 10);
      expect(geminiCostUsd(usage, model, Date.UTC(2027, 0, 1))).toBeCloseTo(expected * 2, 10);
    }
    expect(geminiCostUsd({ promptTokens: 300_000, cachedTokens: 0, outputTokens: 0, thoughtsTokens: null }, "gemini-3.1-pro-preview")).toBeCloseTo(0.3 * 4);
    expect(geminiCostUsd(usage, "gemini-9-flash")).toBeNull();
    expect(geminiCostUsd({ ...usage, outputTokens: null }, "gemini-3.8-flash")).toBeNull();
  });
});

describe("prices of the December 2026 models", () => {
  const million = { inputTokens: 1_000_000, cacheReadInputTokens: 1_000_000, cacheCreationInputTokens: 0, outputTokens: 1_000_000 };
  it("prices Claude 5.6 and Sonnet's cache reads at 0.05x input, and leaves an unknown model unpriced", () => {
    expect(claudeCostUsd(million, "claude-opus-5-6")).toBeCloseTo(4 + 0.2 + 20, 10);
    expect(claudeCostUsd(million, "claude-sonnet-5-6")).toBeCloseTo(2 + 0.1 + 10, 10);
    expect(claudeCostUsd(million, "claude-sonnet-5-5")).toBeCloseTo(2 + 0.1 + 10, 10);
    expect(claudeCostUsd({ ...million, speed: "fast" }, "claude-fable-5-2")).toBeCloseTo((8 + 0.2 + 40) * 2, 10);
    expect(claudeCostUsd(million, "claude-opus-5-9")).toBeNull();
  });
  it("prices GPT-6.3 Astra, long context and Fast mode included", () => {
    expect(costUsd({ inputTokens: 200_000, cachedInputTokens: 100_000, outputTokens: 10_000 }, "gpt-6.3-astra", null)).toBeCloseTo(0.8 + 0.04 + 0.4, 10);
    expect(costUsd({ inputTokens: 1_000_000, cachedInputTokens: 0, outputTokens: 0 }, "gpt-6.3-astra", "fast")).toBeCloseTo(32, 10);
  });
  it("prices Gemini 4 and Antigravity's Claude models, for savings too", () => {
    const usage = { promptTokens: 1_000_000, cachedTokens: 500_000, outputTokens: 0, thoughtsTokens: 1_000_000 };
    expect(geminiCostUsd(usage, "gemini-4-neon")).toBeCloseTo(1.5 + 0.075 + 15, 10);
    expect(geminiCostUsd(usage, "gemini-4-helium")).toBeCloseTo(0.75 + 0.0375 + 7.5, 10);
    expect(geminiCostUsd(usage, "claude-opus-5-5-high")).toBeCloseTo(2 + 0.1 + 20, 10);
    expect(inputPrices("gemini-4-neon", "ANTIGRAVITY")).toEqual({ input: 3, cachedInput: 0.15, cacheWrite: 3 });
  });
});
