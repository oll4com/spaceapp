/* @vitest-environment node */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Operator 30/11: a mail opened in the thread dialog showed only a thin white strip; the grid squeezed the overflow:hidden cards to fit.
describe("mail thread dialog", () => {
  it("keeps each message at its full height and scrolls the body", () => {
    const css = readFileSync(new URL("../src/features/mail-copilot-pane/mail-copilot-pane.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.mc-mail-view-body \{[^}]*grid-auto-rows: max-content;[^}]*overflow: auto;/);
  });

  // Operator 3/12 (nous_msg:5825a338): the actions wrapped into a cramped column beside a huge bold title.
  it("keeps the actions on one row beside a two-line subject", () => {
    const css = readFileSync(new URL("../src/features/mail-copilot-pane/mail-copilot-pane.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.mc-mail-view-actions \{[^}]*flex: 0 0 auto;[^}]*flex-wrap: nowrap;/);
    expect(css).toMatch(/\.mc-mail-view-title h2 \{[^}]*-webkit-line-clamp: 2;/);
  });

  // 3/12: after Archive the closed dialog stayed on screen behind "Conversation archived · Undo" (.jc-launch sets display: flex).
  it("hides the dialog once it is closed", () => {
    const css = readFileSync(new URL("../src/features/mail-copilot-pane/mail-copilot-pane.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.mc-mail-view:not\(\[open\]\) \{ display: none; \}/);
  });
});
