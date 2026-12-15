import { describe, expect, it } from "vitest";
import { chooseBrowserSlot, TABS_BEFORE_NEW_BROWSER } from "../src/browser-slot.js";

const limits = { browserPanesPerRoom: 6, tabsPerBrowser: 6 };
const pick = (browsers: Array<[string, number]>, roomBrowsers: number, isolate = false, room = limits) =>
  chooseBrowserSlot({ browsers: browsers.map(([paneId, tabs]) => ({ paneId, tabs })), roomBrowsers, limits: room, isolate });

describe("chooseBrowserSlot (operator 14/12: least resources, fewest waits)", () => {
  it("shares a Subagent Browser until it holds TABS_BEFORE_NEW_BROWSER tabs, then opens another", () => {
    expect(pick([], 0).placement).toBe("browser");
    expect(pick([["a", 1], ["b", 2]], 2)).toMatchObject({ placement: "tab", paneId: "a" });
    expect(pick([["a", TABS_BEFORE_NEW_BROWSER]], 1)).toMatchObject({ placement: "browser", fallbackPaneId: "a" });
  });
  it("fills browsers up to the tab limit once the room has its Browser panes, and refuses only when all are full", () => {
    expect(pick([["a", 5], ["b", 4]], 6)).toMatchObject({ placement: "tab", paneId: "b" });
    expect(pick([["a", 6], ["b", 6]], 6).placement).toBe("full");
  });
  it("gives isolate its own browser, never a shared one", () => {
    expect(pick([["a", 1]], 1, true).placement).toBe("browser");
    expect(pick([["a", 1]], 6, true).placement).toBe("full");
  });
});
