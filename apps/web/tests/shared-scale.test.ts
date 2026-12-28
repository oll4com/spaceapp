import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const src = path.resolve(import.meta.dirname, "../src/features");
// Not on the shared scale: Warm and toolbar chrome, fixed-size widgets and keys, device mockups, demos and games, and screens still to move.
// This list only shrinks (docs/agents/ui-quiet-chrome.md).
const exempt = [
  "app-studio-pane/", "asteroids/", "benchmark/", "demo-mode/", "demos-pane/", "desktop-screens/", "desktop-titlebar/", "desktop-widgets/", "osk-keyboard/",
  "pane-working-time/", "prompt-variables/prompt-variables-menu.css", "system-health/", "terminal-pane/", "toolbar-metrics/toolbar-metrics.css", "worktrees/"
];
const files = globSync("**/*.css", { cwd: src }).sort()
  .filter((file) => file === "ui-theme/ui-theme-settings-card.css" || (!file.startsWith("ui-theme/") && !exempt.some((entry) => file.startsWith(entry))));

describe("shared font sizes and radii (operator 22/12)", () => {
  it.each(files)("%s uses only the shared scale", (file) => {
    const css = readFileSync(path.join(src, file), "utf8");
    expect(css.match(/(?<![-\w])(?:font-size|border(?:-[a-z]+)*-radius|font):[^;}]*?\d(?:px|rem)\b[^;}]*/g) ?? []).toEqual([]);
  });
});
