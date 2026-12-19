import { describe, expect, it } from "vitest";
import { optionalModuleIds } from "../src/config.js";
import { licensedModules, withinLicence } from "../src/desktop-licence.js";
import { MODULES } from "../src/module-registry.js";

const desktop = { SPACE_LOCAL_AUTH_SECRET: "x" };

describe("desktop licence gate", () => {
  it("is off on a server and on a desktop without entitlements", () => {
    expect(licensedModules({ SPACE_LICENCE_ENTITLEMENTS: "" })).toBeNull();
    expect(licensedModules(desktop)).toBeNull();
    const all = new Set(optionalModuleIds);
    expect(withinLicence(all, desktop)).toBe(all);
  });

  it("allows every module for '*' and only the entitled ones otherwise", () => {
    expect(licensedModules({ ...desktop, SPACE_LICENCE_ENTITLEMENTS: "*" })).toEqual(new Set(optionalModuleIds));
    expect(licensedModules({ ...desktop, SPACE_LICENCE_ENTITLEMENTS: "" })).toEqual(new Set());
    expect(licensedModules({ ...desktop, SPACE_LICENCE_ENTITLEMENTS: ` ${MODULES.games.entitlement} ,unknown` })).toEqual(new Set(["games"]));
    expect(withinLicence(new Set(["games", "job-copilot"]), { ...desktop, SPACE_LICENCE_ENTITLEMENTS: MODULES.games.entitlement })).toEqual(new Set(["games"]));
  });
});
