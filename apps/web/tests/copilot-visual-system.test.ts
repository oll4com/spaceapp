import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Operator 15/12: one look in every copilot. The rail's tonal-pill language must also style main surfaces and the command bar.
const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../src/features/copilot-kit/copilot-pane.css"), "utf8");
const controls = css.slice(css.indexOf("---- rail controls"), css.indexOf("---- crowded strips"));

describe("copilot visual system", () => {
  it("styles rail and main surfaces with the same rules", () => {
    const rules = controls.split("\n").filter((line) => /^[.:]/.test(line) && line.includes("{") && !line.startsWith(".jc-bar") && !line.startsWith(".jc-run-pill") && !line.startsWith(".jc-main .jc-empty"));
    expect(rules.length).toBeGreaterThan(30);
    for (const rule of rules) expect(rule.startsWith(":is(.jc-rail, .jc-main)"), rule).toBe(true);
  });

  it("gives the command bar pill buttons and a filled accent Start", () => {
    expect(controls).toMatch(/\.jc-bar \.jc-button \{[^}]*border-radius: var\(--space-radius-full\)/);
    expect(controls).toMatch(/\.jc-bar \.jc-button\.primary \{ background: var\(--jc-accent\); color: var\(--jc-on-accent\); \}/);
  });

  it("never clips a narrow pane's status pill or rail labels (19/12)", () => {
    expect(css).toMatch(/\.jc-pane\[data-layout="stacked"\] \.jc-run-pill \{ flex-wrap: wrap;/);
    expect(css).toMatch(/\.jc-pane\[data-layout="stacked"\] \.jc-rail-tabs \{ grid-auto-columns: minmax\(max-content, 1fr\); \}/);
  });
});
