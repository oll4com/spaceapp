// Nous RSI prompt modules (plan clipboard:CCIzkVBIbPpG step 7): the candidate file's format, and a persona that is unchanged until a text passed the gate.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NOUS_PERSONA } from "../src/nous/service.js";
import { currentModuleText, NOUS_PROMPT_MODULES, withPromptModules } from "../src/nous/rsi/prompt-modules.js";
import { candidateModules } from "../../../scripts/space-rsi-separation.mjs";

describe("Nous RSI prompt modules", () => {
  it("the file holds one module a line as JSON and nothing else, so the merge queue reads exactly what runs", () => {
    const source = readFileSync(new URL("../src/nous/rsi/prompt-modules.ts", import.meta.url), "utf8");
    expect(candidateModules(source)).toEqual(NOUS_PROMPT_MODULES);
    expect(new Set(NOUS_PROMPT_MODULES.map((module) => module.id)).size).toBe(NOUS_PROMPT_MODULES.length);
    // Anything but a JSON line between the brackets is refused, whatever it would evaluate to.
    // Holds once a module carries an accepted text too: the extra line goes after the last module, whatever its text.
    expect(candidateModules(source.replace(/("text":"(?:[^"\\]|\\.)*"})(\n\];)/, '$1,\n  { id: "x", heading: "", seed: "", text: "unseen" }$2'))).toBeNull();
    expect(candidateModules("export const OTHER = [];")).toBeNull();
  });

  it("the persona is exactly NOUS_PERSONA while no module holds an accepted text, and carries one under its heading", () => {
    // Read with every text emptied, so the case holds after the gate accepted a text (30/11, predict-operator).
    const empty = NOUS_PROMPT_MODULES.map((module) => ({ ...module, text: "" }));
    expect(withPromptModules(NOUS_PERSONA, empty)).toBe(NOUS_PERSONA);
    const accepted = [{ ...NOUS_PROMPT_MODULES[0]!, text: "Says yes to a mail that is ready.\n" }];
    expect(withPromptModules("PERSONA", accepted)).toBe(`PERSONA\n${accepted[0]!.heading}\nSays yes to a mail that is ready.`);
    expect(currentModuleText("predict-operator", empty)).toBe(NOUS_PROMPT_MODULES[0]!.seed);
    expect(currentModuleText("predict-operator", accepted)).toBe("Says yes to a mail that is ready.");
    expect(currentModuleText("nothing")).toBeNull();
  });
});
