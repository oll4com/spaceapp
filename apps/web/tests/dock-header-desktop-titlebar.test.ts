import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("dock header desktop titlebar integration", () => {
  const titlebarCss = readFileSync(resolve(__dirname, "../src/features/desktop-titlebar/desktop-window-titlebar.css"), "utf8");
  const stylesCss = readFileSync(resolve(__dirname, "../src/styles.css"), "utf8");
  const workspaceChromeCss = readFileSync(resolve(__dirname, "../src/features/ui-theme/workspace-chrome.css"), "utf8");
  const desktopNavCss = readFileSync(resolve(__dirname, "../src/features/ui-theme/desktop-navigation.css"), "utf8");

  it("declares root desktop-titlebar-height fallback and titlebar heights", () => {
    expect(titlebarCss).toMatch(/--desktop-titlebar-height:\s*0px/);
    expect(titlebarCss).toMatch(/body\[data-desktop-titlebar="true"\]\s*\{\s*--desktop-titlebar-height:\s*32px/);
    // A :has() setting this inherited variable on body restyled the whole page on every DOM change (desktop hangs 2026-10-26).
    expect(titlebarCss).not.toContain(":has(");
  });

  it("resets desktop-titlebar-height to 0px in fullscreen mode", () => {
    expect(titlebarCss).toMatch(/\[data-browser-fullscreen="true"\]/);
    expect(titlebarCss).toMatch(/--desktop-titlebar-height:\s*0px\s*!important/);
  });

  it("offsets side-surface-drawer below desktop titlebar and safe area", () => {
    expect(stylesCss).toMatch(/\.side-surface-drawer\s*\{[^}]*inset:\s*max\(var\(--desktop-titlebar-height,\s*0px\)/);
    expect(workspaceChromeCss).toMatch(/\.side-surface-drawer[^}]*inset:\s*max\(var\(--desktop-titlebar-height,\s*0px\)/);
  });

  it("offsets surface-dismiss-layer below desktop titlebar and safe area", () => {
    expect(stylesCss).toMatch(/\.surface-dismiss-layer\s*\{[^}]*inset:\s*max\(var\(--desktop-titlebar-height,\s*0px\)/);
  });

  it("starts fullscreen docks (Nous, dock kit, Settings) below the desktop titlebar and safe area", () => {
    const nousCss = readFileSync(resolve(__dirname, "../src/features/nous/nous.css"), "utf8");
    const dockKitCss = readFileSync(resolve(__dirname, "../src/features/dock-kit/dock-kit.css"), "utf8");
    expect(nousCss).toMatch(/\.dock-panel\.nous-dock\.is-fullscreen\s*\{[^}]*inset:\s*max\(var\(--desktop-titlebar-height,\s*0px\),\s*env\(safe-area-inset-top/);
    expect(dockKitCss).toMatch(/\.dock-kit-shell\.is-fullscreen\s*\{[^}]*inset:\s*max\(var\(--desktop-titlebar-height,\s*0px\),\s*env\(safe-area-inset-top/);
    const settingsCss = readFileSync(resolve(__dirname, "../src/features/settings/settings-disclosure.css"), "utf8");
    expect(settingsCss).toMatch(/\.settings-dock\.is-fullscreen\s*\{[^}]*inset:\s*max\(var\(--desktop-titlebar-height,\s*0px\),\s*env\(safe-area-inset-top/);
  });

  it("keeps the update dot static (renderer profile 10/11)", () => {
    expect(titlebarCss).toMatch(/\.desktop-window-titlebar-update-dot \{[^}]*\}/);
    expect(titlebarCss.match(/\.desktop-window-titlebar-update-dot \{[^}]*\}/)?.[0]).not.toContain("animation");
  });

  it("ensures side-surface-inline has overflow: hidden so dock header cannot scroll offscreen", () => {
    expect(desktopNavCss).toMatch(/\.space-shell\.shell-desktop\s+\.side-surface-inline\s*\{[^}]*overflow:\s*hidden;/);
  });

  // Operator 2026-11-30: the DEBUG ON badge hid under the desktop title bar outside fullscreen; it sits above every layer, the bar included.
  // Operator 2026-12-22: below the bar it covered dock and pane titles, so it sits in the bar's empty middle.
  it("keeps the DEBUG ON badge in the middle of the title bar, above it and every dock", () => {
    const diagCss = readFileSync(resolve(__dirname, "../src/features/app-diagnostics/app-diagnostics-settings.css"), "utf8");
    const rule = diagCss.match(/\.app-diagnostics-indicators \{([^}]*)\}/)![1]!;
    expect(rule).toMatch(/top:\s*max\(0\.2rem,/);
    expect(rule).toMatch(/left:\s*50%;\s*transform:\s*translateX\(-50%\)/);
    expect(rule).not.toMatch(/right:/);
    expect(Number(rule.match(/z-index:\s*(\d+)/)![1])).toBeGreaterThan(100000);
  });

  it("gives the desktop dock card the board's top and bottom gutter", () => {
    expect(desktopNavCss).toMatch(/\.space-shell\.shell-desktop \.side-surface-inline \{ margin-block: var\(--workspace-board-padding, 0\.375rem\); \}/);
  });
});
