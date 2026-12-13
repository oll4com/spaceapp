import { describe, expect, it } from "vitest";
import type { Pane } from "@space/contracts";
import { paneIdAfterClose } from "../src/features/pane-grid/pane-grid-layout.js";

const pane = (id: string, order: number) => ({ id, order, createdAt: "2026-12-13T00:00:00Z" }) as Pane;

describe("Closing a pane keeps the pager position", () => {
  // Stored out of order on purpose: the pager follows grid order, not array order.
  const panes = [pane("c", 3), pane("a", 1), pane("e", 5), pane("b", 2), pane("d", 4)];

  it("shows the next pane, the previous one when the last closes, and nothing when none is left", () => {
    expect(paneIdAfterClose(panes, "c")).toBe("d");
    expect(paneIdAfterClose(panes, "a")).toBe("b");
    expect(paneIdAfterClose(panes, "e")).toBe("d");
    expect(paneIdAfterClose([pane("a", 1)], "a")).toBeNull();
    expect(paneIdAfterClose(panes, "missing")).toBeNull();
  });
});
