import { describe, expect, it } from "vitest";
import { nousCloudMode, nousSettingsSchema } from "../src/index.js";

describe("Nous Cloud mode default (operator 29/11: Simple is the default)", () => {
  it("starts a new box and a box without a saved choice in Simple; only a saved advanced opens Advanced", () => {
    expect(nousCloudMode(undefined)).toBe("simple");
    expect(nousCloudMode(null)).toBe("simple");
    expect(nousCloudMode(nousSettingsSchema.parse({}))).toBe("simple");
    expect(nousCloudMode({ cloudMode: null })).toBe("simple");
    expect(nousCloudMode({ cloudMode: "unknown" })).toBe("simple");
    expect(nousCloudMode({ cloudMode: "simple" })).toBe("simple");
    expect(nousCloudMode({ cloudMode: "advanced" })).toBe("advanced");
  });
});
