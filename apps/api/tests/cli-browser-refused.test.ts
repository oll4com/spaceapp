import { withHoldCode } from "@space/contracts";
import { describe, expect, it, vi } from "vitest";
import { SpaceConflictError, SpaceFeatureDisabledError } from "@space/runtime";
import { roomBrowserPaneRefusal } from "@space/contracts";
import { isRoomFullRefusal, roomFullBrowserError } from "../src/browser-room-full.js";
import { tellBrowserRefused } from "../src/cli-browser-bridge-routes.js";

describe("an agent browser the host refused", () => {
  const store = { getRoom: async (id: string) => ({ id, ownerUserId: "user:owner" }) as never };
  const claims = { roomId: "room:x", paneId: "pane:cli" };

  it("tells Nous once per CLI pane when no display is free, and nothing for other errors (13/11)", async () => {
    const notice = vi.fn(async () => undefined);
    await tellBrowserRefused(new SpaceFeatureDisabledError("BROWSER_SESSION_CAPACITY", "No Xvfb display is available for a headed browser session."), { store, notice }, claims, "pane:browser");
    expect(notice).toHaveBeenCalledWith("user:owner", "browser-no-display:pane:cli", expect.stringContaining("No Xvfb display is available"));
    await tellBrowserRefused(new Error("BROWSER_ROUTE: another pane uses this browser account on another network route"), { store, notice }, claims, "pane:browser");
    await tellBrowserRefused(new Error("boom"), { store, notice }, claims, "pane:browser");
    expect(notice).toHaveBeenCalledTimes(1);
  });
});

describe("an agent browser a full room refused (operator goal 17/12)", () => {
  const store = { getRoom: async (id: string) => ({ id, name: "Alex", ownerUserId: "user:owner" }) as never };
  const claims = { roomId: "room:x", paneId: "pane:cli" };

  it("knows the store's full-room refusals and nothing else", () => {
    expect(isRoomFullRefusal(withHoldCode(new SpaceConflictError("Room room:x is capped at 16 active panes."), "ROOM_FULL"))).toBe(true);
    expect(isRoomFullRefusal(withHoldCode(new SpaceConflictError(roomBrowserPaneRefusal("room:x", 4, 1, 4)!), "BROWSER_PANES_FULL"))).toBe(true);
    // Φ1.1: the code decides, never the words.
    expect(isRoomFullRefusal(new SpaceConflictError("Room room:x is capped at 16 active panes."))).toBe(false);
    expect(isRoomFullRefusal(new Error("Room room:x is capped at 16 active panes."))).toBe(false);
    expect(isRoomFullRefusal(new SpaceConflictError("Pane pane:b is the browser of another agent's TERMINAL pane"))).toBe(false);
  });

  it("tells the agent its ways out and Nous to free a slot, once per CLI pane", async () => {
    const notice = vi.fn(async () => undefined);
    const error = await roomFullBrowserError(new SpaceConflictError("Room room:x is capped at 16 active panes."), { store, notice }, claims);
    expect(error).toBeInstanceOf(SpaceConflictError);
    expect(error.message).toMatch(/capped at 16 active panes\. No browser pane was opened\. .*targetPaneId.*slot.*Nous was told/);
    expect(notice).toHaveBeenCalledWith("user:owner", "browser-room-full:pane:cli", expect.stringContaining("in Alex could not open a browser"));
    // No Nous on this runtime: the agent still gets the message.
    await expect(roomFullBrowserError(new SpaceConflictError("x"), { store }, claims)).resolves.toBeInstanceOf(SpaceConflictError);
  });
});
