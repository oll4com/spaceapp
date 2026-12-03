import { describe, expect, it } from "vitest";
import { resolvePaneGridColumnCount, squarestPaneGridColumnCount } from "../src/features/pane-grid/pane-grid-layout.js";

describe("Automatic pane layout", () => {
  it("picks the columns with the largest, most square panes", () => {
    expect(squarestPaneGridColumnCount(4, 5, 1700, 950)).toBe(3);
    expect(squarestPaneGridColumnCount(4, 6, 1700, 950)).toBe(3);
    expect(squarestPaneGridColumnCount(4, 4, 1700, 950)).toBe(2);
    expect(squarestPaneGridColumnCount(4, 8, 1900, 950)).toBe(4);
    expect(squarestPaneGridColumnCount(4, 3, 1000, 1600)).toBe(1);
  });

  it("keeps the width cap and the width-only fallback without a height", () => {
    const base = { shellMode: "desktop" as const, paneDensity: "regular" as const, containerWidth: 1700, rootRemSize: 16, paneLayoutColumns: null, visiblePaneCount: 5 };
    expect(resolvePaneGridColumnCount({ ...base, containerHeight: 950 })).toBe(3);
    expect(resolvePaneGridColumnCount(base)).toBe(4);
    expect(resolvePaneGridColumnCount({ ...base, containerHeight: 950, paneLayoutColumns: 4 })).toBe(4);
  });
});
