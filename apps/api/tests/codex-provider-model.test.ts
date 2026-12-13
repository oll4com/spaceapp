import { describe, expect, it } from "vitest";
import { carryCodexModel } from "../src/codex-provider-model.js";

const model = (slug: string, efforts = ["low", "medium", "high"]) => ({ slug, efforts, defaultEffort: "medium" });

describe("carryCodexModel", () => {
  const azure = [model("gpt-5-mini"), model("gpt-6-astra"), model("gpt-6.2-astra", ["medium", "xhigh"]), model("gpt-6.2-astra-eu"), model("gpt-6.4-astra")];
  it("keeps the model, else the newest older one of its family, with the effort when offered", () => {
    expect(carryCodexModel({ modelId: "gpt-5-mini", reasoningEffort: "high" }, azure)).toEqual({ modelId: "gpt-5-mini", reasoningEffort: "high" });
    expect(carryCodexModel({ modelId: "gpt-6.3-astra", reasoningEffort: "xhigh" }, azure)).toEqual({ modelId: "gpt-6.2-astra", reasoningEffort: "xhigh" });
    expect(carryCodexModel({ modelId: "gpt-6.3-astra", reasoningEffort: "low" }, azure)).toEqual({ modelId: "gpt-6.2-astra", reasoningEffort: "medium" });
    expect(carryCodexModel({ modelId: "gpt-6.10-astra", reasoningEffort: null }, azure)).toEqual({ modelId: "gpt-6.4-astra", reasoningEffort: "medium" });
  });
  it("gives nothing when the family has no older model", () => {
    expect(carryCodexModel({ modelId: "gpt-5.9-astra", reasoningEffort: "high" }, azure)).toBeNull();
    expect(carryCodexModel({ modelId: "gpt-6.3-sol", reasoningEffort: "high" }, azure)).toBeNull();
    expect(carryCodexModel({ modelId: "gateway-only", reasoningEffort: "high" }, azure)).toBeNull();
  });
});
