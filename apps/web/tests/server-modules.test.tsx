import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { chatPaneOn, noteChatPaneReady, noteServerModules, nousTabOnThisInstall, publicInstall, serverModuleOn } from "../src/features/pane-visibility/server-modules.js";
import { usePanesVisibility } from "../src/features/pane-visibility/use-panes-visibility.js";
import { OSK_CLI_COMMANDS, orderVisibleCliShortcuts } from "../src/features/osk-keyboard/cli-shortcuts.js";
import { canPlayAsteroids } from "../src/features/asteroids/eligibility.js";

// Review F14: panes and games of optional modules the server has off are hidden.
describe("server optional modules", () => {
  it("hides copilot panes and the games once the server reports its modules", () => {
    const { result } = renderHook(() => usePanesVisibility(window.sessionStorage));
    expect(result.current.isPaneHidden("add-jobs")).toBe(false);
    act(() => { noteServerModules({ optionalModules: ["mail-copilot"] }); });
    expect(result.current.isPaneHidden("add-jobs")).toBe(true);
    expect(result.current.isPaneHidden("add-marketing")).toBe(true);
    expect(result.current.isPaneHidden("add-mail")).toBe(false);
    expect(result.current.isPaneHidden("add-chat")).toBe(false);
    expect(serverModuleOn("games")).toBe(false);
    expect(canPlayAsteroids({ selectedRoomId: "room:a", displayedRoomId: "room:a", preparingRoomId: null, loaded: true, category: null,
      panes: [{ roomId: "room:a", isMinimized: true }] })).toBe(false);
    // A payload without the list (older server) changes nothing.
    act(() => { noteServerModules({ isAuthenticated: true }); });
    expect(result.current.isPaneHidden("add-mail")).toBe(false);
  });

  it("offers no chat pane on a public install before the server has said", () => {
    noteServerModules({ publicInstall: true });
    expect(chatPaneOn()).toBe(false);
    noteServerModules({ publicInstall: false });
    expect(chatPaneOn()).toBe(true);
  });

  // Plan RSGA3 step 5: pane agents off on a public install, so Create hides the chat pane instead of a raw env flag.
  it("hides the chat pane while the server reports pane agents off", () => {
    const { result } = renderHook(() => usePanesVisibility(window.sessionStorage));
    act(() => { noteChatPaneReady({ isChatPaneReady: false }); });
    expect(result.current.isPaneHidden("add-chat")).toBe(true);
    expect(result.current.isPaneHidden("chat")).toBe(true);
    act(() => { noteChatPaneReady({ isChatPaneReady: true }); });
    expect(result.current.isPaneHidden("add-chat")).toBe(false);
  });

  // Plan jGIuCTAgWpoC step 16: the operator's own business and deploy prompts leaked into fresh public installs.
  it("keeps the operator's own tabs and deploy shortcuts off a public install only", () => {
    const shortcuts = () => orderVisibleCliShortcuts(OSK_CLI_COMMANDS).map(({ id }) => id);
    expect(shortcuts()).toEqual(expect.arrayContaining(["deploy", "promote", "clean_worktree"]));
    expect(nousTabOnThisInstall("examplestore")).toBe(true);
    noteServerModules({ publicInstall: true });
    noteServerModules({ isAuthenticated: true });
    expect(publicInstall()).toBe(true);
    expect(shortcuts().filter((id) => ["deploy", "promote", "clean_worktree"].includes(id))).toEqual([]);
    expect(shortcuts()).toContain("continue");
    expect(["investors", "affiliate", "examplestore", "credits", "tokens"].some(nousTabOnThisInstall)).toBe(false);
    expect(nousTabOnThisInstall("plans")).toBe(true);
    const { result } = renderHook(() => usePanesVisibility(window.sessionStorage));
    expect(result.current.isPaneHidden("add-t3code")).toBe(true);
    noteServerModules({ publicInstall: false });
    expect(nousTabOnThisInstall("examplestore")).toBe(true);
  });
});
