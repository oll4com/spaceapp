import { describe, expect, it } from "vitest";
import { memoryTagSchema } from "@space/contracts";
import { nousToolDefinitions } from "../src/nous/tool-definitions.js";

describe("Nous tool schemas", () => {
  it("emit no Unicode-property (\\p{…}) patterns the provider rejects", () => {
    for (const options of [{ copilots: true }, { copilots: true, publicInstall: true }]) {
      const offenders = nousToolDefinitions(options).filter((tool) => JSON.stringify(tool.inputSchema).includes("\\\\p{")).map((tool) => tool.name);
      expect(offenders).toEqual([]);
    }
  });

  it("keeps server-side tag validation", () => {
    expect(memoryTagSchema.safeParse("ok tag").success).toBe(true);
    expect(memoryTagSchema.safeParse("bad  tag!").success).toBe(false);
  });
});
