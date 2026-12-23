import { controlResourceOperations } from "@space/contracts";
import { describe, expect, it } from "vitest";
import { controlEffects, EFFECTS, effectPolicy, effectsPolicy, RESOURCE_EFFECTS } from "../src/effects.js";
import { nousToolDefinitions } from "../src/nous/tool-definitions.js";
import { NOUS_TOOL_EFFECTS } from "../src/nous/tool-effects.js";
import { controlActionClass } from "../src/room-agent-tools.js";

describe("Φ1.6 effects registry (plan clipboard:eGnPLOrIPPAU)", () => {
  it("declares effects for every Nous tool and every Space Control resource operation", () => {
    const tools = nousToolDefinitions({ copilots: true }).map((tool) => tool.name);
    expect(tools.filter((name) => !Object.hasOwn(NOUS_TOOL_EFFECTS, name))).toEqual([]);
    expect(Object.keys(NOUS_TOOL_EFFECTS).filter((name) => !tools.includes(name as never))).toEqual([]);
    expect(controlResourceOperations.filter((operation) => !Object.hasOwn(RESOURCE_EFFECTS, operation))).toEqual([]);
  });

  it("passes every effect through the policy: none runs unasked, a purchase under Never buy is refused", () => {
    for (const effect of EFFECTS) expect(effectPolicy(effect).level, effect).toBe("ASK");
    expect(effectPolicy("PURCHASE", { neverBuy: true })).toEqual({ level: "REFUSE", category: "EXTERNAL" });
    const declared = new Set([...Object.values(NOUS_TOOL_EFFECTS), ...Object.values(RESOURCE_EFFECTS)].flat());
    for (const effect of declared) expect(EFFECTS).toContain(effect);
    expect(effectsPolicy([])).toBeNull();
    expect(effectsPolicy(["EXTERNAL_SEND", "PURCHASE"], { neverBuy: true })?.level).toBe("REFUSE");
  });

  it("classes a Space Control action by its registered effects, never its words; an unregistered kind or operation is destructive", () => {
    expect(controlActionClass("resource", "ops.deploy")).toMatchObject({ level: "PROTECTED", category: "RELEASE" });
    expect(controlActionClass("resource", "files.publish")).toEqual({ level: "DESTRUCTIVE", category: "EXTERNAL", reason: "files.publish" });
    expect(controlActionClass("resource", "files.delete")).toEqual({ level: "DESTRUCTIVE", category: "DESTRUCTIVE", reason: "files.delete" });
    expect(controlActionClass("resource", "settings.update")).toEqual({ level: "DESTRUCTIVE", category: "DESTRUCTIVE", reason: "settings.update" });
    expect(controlActionClass("pane", "close")).toEqual({ level: "DESTRUCTIVE", category: "DESTRUCTIVE", reason: "close panes" });
    expect(controlActionClass("pane", "prompt")).toEqual({ level: "SAFE", category: null, reason: null });
    expect(controlActionClass("clipboard", "delete")).toEqual({ level: "DESTRUCTIVE", category: "DESTRUCTIVE", reason: "delete a clipboard record" });
    expect(controlActionClass("cli", "")).toEqual({ level: "DESTRUCTIVE", category: "DESTRUCTIVE", reason: "cli" });
    expect(controlActionClass("resource", "files.shred")).toEqual({ level: "DESTRUCTIVE", category: "DESTRUCTIVE", reason: "files.shred" });
    expect(controlActionClass("teleport", "now")).toEqual({ level: "DESTRUCTIVE", category: "DESTRUCTIVE", reason: "teleport now" });
    expect(controlEffects("layout", "apply")).toEqual([]);
  });
});
