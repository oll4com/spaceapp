import { describe, expect, it } from "vitest";
import { wellFormedTurn } from "../src/nous/turn-runner.js";

describe("Nous turn request (stable 19/12: 138 turns refused by the wrapper's jq)", () => {
  it("replaces half a surrogate pair in the prompt and system, keeps whole emoji and other fields", () => {
    const acted = () => false;
    const cut = "😀".slice(0, 1);
    const body = wellFormedTurn({ system: `rules ${cut}`, prompt: `a ${cut}b 😀 ${"😀".slice(1)}`, model: "m", acted });
    expect(body).toEqual({ system: "rules \uFFFD", prompt: "a \uFFFDb 😀 \uFFFD", model: "m", acted });
    expect(JSON.stringify(body)).not.toMatch(/\\ud[89a-f]/i);
  });
});
