import { expect, it } from "vitest";
import { azureCodexRefusal } from "../src/providers/key-pools/azure-codex-refusal.js";

it("reads Azure's custom tool refusal only from its whole message", () => {
  const refusal = (message: string) => azureCodexRefusal({ code: "unknown_parameter", param: "tools", message });
  expect(refusal("Invalid value: 'custom'")?.param).toBe("tools");
  expect(refusal("Invalid value: 'custom'.")?.param).toBe("tools");
  expect(refusal("Invalid value: 'custom'. Supported values are: 'function'.")).toBeNull();
});
