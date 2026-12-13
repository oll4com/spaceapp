import { describe, expect, it } from "vitest";
import { defaultUserSettings, type Pane } from "@space/contracts";
import { assertBrowserTabRoom } from "../src/browser-tab-limit.js";

const pane = { id: "pane:browser1", roomId: "room:alpha1" } as Pane;
const deps = (tabs: number | null, tabsPerBrowser = 6, owner: string | null = "user_owner") => ({
  store: { getRoom: async () => ({ ownerUserId: owner }), getUserSettings: async () => ({ ...defaultUserSettings, tabsPerBrowser }) } as never,
  listPages: async () => { if (tabs === null) throw new Error("no session"); return { pages: Array.from({ length: tabs }) } as never; }
});

describe("Tabs per browser", () => {
  it("refuses a tab past the owner's setting and lets one under it open", async () => {
    await expect(assertBrowserTabRoom(deps(6), pane)).rejects.toThrow(/6 of its 6 tabs .*Tabs per browser/);
    await expect(assertBrowserTabRoom(deps(1, 2), pane)).resolves.toBeUndefined();
    await expect(assertBrowserTabRoom(deps(2, 2), pane)).rejects.toThrow(/2 of its 2 tabs/);
  });
  it("lets a browser with no running session or a room with no owner open its tab", async () => {
    await expect(assertBrowserTabRoom(deps(null, 1), pane)).resolves.toBeUndefined();
    await expect(assertBrowserTabRoom(deps(9, 1, null), pane)).resolves.toBeUndefined();
  });
});
