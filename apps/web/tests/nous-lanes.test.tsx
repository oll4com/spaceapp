// Nous Lanes step 8 (plan clipboard:CHtRG1NBudx_): the dock's Lanes tab shows each lane's state and the lines it holds, and its switch saves nous.lanes.<id>.enabled.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  it("shows why a lane waits and what it holds, and turns a lane on with one field of the lanes group", async () => {
    const saves: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "PATCH") saves.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify(String(input instanceof Request ? input.url : input).includes("/api/nous/lanes") ? { lanes } : { settings: {} }), { status: 200, headers: { "content-type": "application/json" } });
    }));
    render(<NousLanes active />);
    expect(await screen.findByText("Waiting: the server is OVERLOADED")).toBeTruthy();
    expect(screen.getByText("Holding 1 lines")).toBeTruthy();
    expect(screen.getByText("Off")).toBeTruthy();
    fireEvent.click(screen.getByRole("switch", { name: "Turn Copilot Desk on" }));
    await waitFor(() => expect(saves).toEqual([{ lanes: { "copilot-desk": { enabled: true } } }]));
  });
});
