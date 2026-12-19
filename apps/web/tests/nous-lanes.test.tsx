// Nous Lanes (plan clipboard:CHtRG1NBudx_): the dock's Lanes tab shows each lane's state and the lines it holds; the switches live in Settings › Nous (operator 19/12).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { NousLaneView } from "@space/contracts";
import { NousLanes } from "../src/features/nous/NousLanes.js";
import { liveRuntime } from "../src/live/live-runtime.js";
import { installSpaceRuntime } from "../src/runtime/SpaceRuntime.js";

const lanes: NousLaneView[] = [
  { id: "pane-steward", title: "Pane Steward", enabled: true, held: "the server is OVERLOADED", running: null, last: null, holding: ["Finished pane Andy (pane:a1) · DONE"] },
  { id: "copilot-desk", title: "Copilot Desk", enabled: false, held: null, running: null, last: null, holding: [] }
];

beforeEach(() => installSpaceRuntime(liveRuntime));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Nous Lanes tab", () => {
  it("shows why a lane waits and what it holds, with no switch of its own", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) =>
      new Response(JSON.stringify(String(input instanceof Request ? input.url : input).includes("/api/nous/lanes") ? { lanes } : {}), { status: 200, headers: { "content-type": "application/json" } })));
    render(<NousLanes active />);
    expect(await screen.findByText("Waiting: the server is OVERLOADED")).toBeTruthy();
    expect(screen.getByText("Holding 1 lines")).toBeTruthy();
    expect(screen.getByText("Off")).toBeTruthy();
    expect(screen.queryByRole("switch")).toBeNull();
  });
});
