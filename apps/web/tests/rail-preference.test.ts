import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readRailPreference, writeRailPreference } from "../src/features/copilot-kit/rail-preference.js";

const KEY = "space.test.rail-preference";
const TABS = ["chat", "files"] as const;

describe("rail preference helpers", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns the defaults when nothing is stored", () => {
    expect(readRailPreference(KEY, TABS, "chat")).toEqual({ width: 520, collapsed: false, tab: "chat" });
  });

  it("clamps the width and falls back for a non-number width", () => {
    window.localStorage.setItem(KEY, JSON.stringify({ width: 100, collapsed: true, tab: "files" }));
    expect(readRailPreference(KEY, TABS, "chat")).toEqual({ width: 300, collapsed: true, tab: "files" });
    window.localStorage.setItem(KEY, JSON.stringify({ width: 9999, collapsed: true, tab: "files" }));
    expect(readRailPreference(KEY, TABS, "chat")).toEqual({ width: 720, collapsed: true, tab: "files" });
    window.localStorage.setItem(KEY, JSON.stringify({ width: 300, collapsed: false, tab: "files" }));
    expect(readRailPreference(KEY, TABS, "chat").width).toBe(300);
    window.localStorage.setItem(KEY, JSON.stringify({ width: 720, collapsed: false, tab: "files" }));
    expect(readRailPreference(KEY, TABS, "chat").width).toBe(720);
    window.localStorage.setItem(KEY, JSON.stringify({ width: "wide", collapsed: true, tab: "files" }));
    expect(readRailPreference(KEY, TABS, "chat")).toEqual({ width: 520, collapsed: true, tab: "files" });
  });

  it("reads collapsed as true only for the boolean true", () => {
    window.localStorage.setItem(KEY, JSON.stringify({ width: 520, collapsed: true, tab: "chat" }));
    expect(readRailPreference(KEY, TABS, "chat").collapsed).toBe(true);
    window.localStorage.setItem(KEY, JSON.stringify({ width: 520, collapsed: "true", tab: "chat" }));
    expect(readRailPreference(KEY, TABS, "chat").collapsed).toBe(false);
    window.localStorage.setItem(KEY, JSON.stringify({ width: 520, collapsed: 1, tab: "chat" }));
    expect(readRailPreference(KEY, TABS, "chat").collapsed).toBe(false);
  });

  it("falls back to the default tab for an unknown stored tab", () => {
    window.localStorage.setItem(KEY, JSON.stringify({ width: 520, collapsed: false, tab: "nope" }));
    expect(readRailPreference(KEY, TABS, "chat").tab).toBe("chat");
  });

  it("returns the defaults without throwing on invalid JSON and non-object JSON", () => {
    window.localStorage.setItem(KEY, "{not json");
    expect(readRailPreference(KEY, TABS, "chat")).toEqual({ width: 520, collapsed: false, tab: "chat" });
    window.localStorage.setItem(KEY, "null");
    expect(readRailPreference(KEY, TABS, "chat")).toEqual({ width: 520, collapsed: false, tab: "chat" });
    window.localStorage.setItem(KEY, "[]");
    expect(readRailPreference(KEY, TABS, "chat")).toEqual({ width: 520, collapsed: false, tab: "chat" });
    window.localStorage.setItem(KEY, "123");
    expect(readRailPreference(KEY, TABS, "chat")).toEqual({ width: 520, collapsed: false, tab: "chat" });
  });

  it("returns the defaults without throwing when getItem throws", () => {
    const getItemSpy = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(readRailPreference(KEY, TABS, "chat")).toEqual({ width: 520, collapsed: false, tab: "chat" });
    expect(getItemSpy).toHaveBeenCalledTimes(1);
  });

  it("round-trips a valid value through write and read", () => {
    writeRailPreference(KEY, { width: 640, collapsed: true, tab: "files" });
    expect(readRailPreference(KEY, TABS, "chat")).toEqual({ width: 640, collapsed: true, tab: "files" });
  });

  it("does not throw when setItem throws", () => {
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    expect(() => writeRailPreference(KEY, { width: 640, collapsed: true, tab: "files" })).not.toThrow();
    expect(setItemSpy).toHaveBeenCalledTimes(1);
  });
});
