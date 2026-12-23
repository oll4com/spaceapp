import { expect, it } from "vitest";
import { claudeModelFamily } from "../src/claude-model-family.js";

it("reads the Claude family from a model id or its display name, by whole parts", () => {
  for (const [model, family] of [["claude-sonnet-5-5", "sonnet"], ["claude:opus", "opus"], ["space-gateway-claude/claude-haiku-5-5", "haiku"], ["Fable 5.2", "fable"], ["gpt-5.2-sol", null], ["magnopus-1", null], [null, null]] as const)
    expect(claudeModelFamily(model), String(model)).toBe(family);
});
