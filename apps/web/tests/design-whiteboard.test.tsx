import { afterEach, describe, expect, it } from "vitest";
import { tabsForLayout } from "../src/features/design-pane/DesignPane.js";
import { readWhiteboard, whiteboardKey, writeWhiteboard } from "../src/features/design-pane/whiteboard-store.js";

afterEach(() => window.localStorage.clear());

describe("the Design pane whiteboard (Excalidraw, plan clipboard:uY7PO19Wt0Ke)", () => {
  it("is a rail tab in both layouts, before the page builder and Setup", () => {
    for (const layout of ["split", "stacked"] as const) {
      const tabs = tabsForLayout(layout);
      expect(tabs.indexOf("whiteboard")).toBe(tabs.indexOf("setup") - 2);
    }
  });

  it("keeps each pane's board apart, and reads nothing from a missing or broken record", () => {
    const scene = { elements: [{ id: "rect-1", type: "rectangle" }], files: {} };
    expect(writeWhiteboard("pane:a", scene)).toBe(true);
    expect(readWhiteboard("pane:a")).toEqual(scene);
    expect(readWhiteboard("pane:b")).toBeNull();
    window.localStorage.setItem(whiteboardKey("pane:b"), "{not json");
    expect(readWhiteboard("pane:b")).toBeNull();
    window.localStorage.setItem(whiteboardKey("pane:b"), JSON.stringify({ elements: "x" }));
    expect(readWhiteboard("pane:b")).toBeNull();
  });
});
