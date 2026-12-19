import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../src/features/ui-theme/workspace-chrome.css"), "utf8");

// Operator 18/12: one visible pane = the dock header's button size; two or more visible panes = small header buttons.
describe("pane header sizes", () => {
  it("defines one big size shared with the dock header and a small size from two panes", () => {
    expect(css).toContain(".space-shell {\n  --pane-header-control-size: 2.25rem;");
    expect(css).toContain('.pane-grid:not(.maximized):not([data-visible-pane-count="1"]) {\n    --pane-header-control-size: 1.68rem;');
    expect(css).toMatch(/\.dock-nav-controls \.icon-button \{\n\s+width: var\(--pane-header-control-size\);/);
    expect(css).toContain("@media (min-width: 768px) and (pointer: fine)");
  });
});
