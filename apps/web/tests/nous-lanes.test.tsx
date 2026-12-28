// Nous Lanes (plan clipboard:CHtRG1NBudx_): the dock's Lanes tab shows each lane's state and the lines it holds; the switches live in Settings › Nous (operator 19/12).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { NousLaneLogPage, NousLaneStats, NousLaneView } from "@space/contracts";
import { NousLanes } from "../src/features/nous/NousLanes.js";
import { liveRuntime } from "../src/live/live-runtime.js";
import { installSpaceRuntime } from "../src/runtime/SpaceRuntime.js";

const lanes: NousLaneView[] = [
  { id: "pane-steward", title: "Pane Steward", enabled: true, held: "the server is OVERLOADED", running: null, last: null, holding: ["Finished pane Andy (pane:a1) · DONE"] },
  { id: "copilot-desk", title: "Copilot Desk", enabled: false, held: null, running: null, last: null, holding: [] }
];

const stats: NousLaneStats = { since: "2026-12-19T00:00:00.000Z", bucket: "hour", buckets: 3, nousTurns: 8, peakConcurrent: 2, lanes: [
  { id: "pane-steward", title: "Pane Steward", turns: 3, failed: 1, stopped: 1, costUsd: 0.5, outputTokens: 1200, avgSeconds: 40, reports: 3, tools: [{ name: "space_lane_report", calls: 3, failed: 0, held: 0 }, { name: "space_send_to_pane", calls: 4, failed: 1, held: 2 }], series: [1, 0, 2] },
  { id: "copilot-desk", title: "Copilot Desk", turns: 1, failed: 0, stopped: 0, costUsd: 0.1, outputTokens: 300, avgSeconds: 20, reports: 1, tools: [], series: [0, 1, 0] }] };
const log: NousLaneLogPage = { before: null, events: [
  { at: "2026-12-19T06:01:02.000Z", step: "tool", lane: "pane-steward", turnId: "nous_turn:t1", problem: true, fields: { name: "space_close_pane", status: "REFUSED", ms: 12, args: { pane: "Andy" }, result: "Andy is kept open" } },
  { at: "2026-12-19T06:01:00.000Z", step: "lane.line", lane: "pane-steward", turnId: null, problem: false, fields: { key: "finished:pane:a1", line: "Finished pane Andy" } }] };
const answer = (input: RequestInfo | URL) => {
  const url = String(input instanceof Request ? input.url : input);
  return new Response(JSON.stringify(url.includes("/api/nous/lanes/log") ? log : url.includes("/api/nous/lanes/stats") ? { stats } : url.includes("/api/nous/lanes") ? { lanes } : {}), { status: 200, headers: { "content-type": "application/json" } });
};

beforeEach(() => installSpaceRuntime(liveRuntime));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Nous Lanes tab", () => {
  it("shows why a lane waits and what it holds, with no switch of its own", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => answer(input)));
    render(<NousLanes active />);
    expect(await screen.findByText("Waiting: the server is OVERLOADED")).toBeTruthy();
    expect(screen.getByText("Holding 1 lines")).toBeTruthy();
    expect(screen.getByText("Off")).toBeTruthy();
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("shows the lane statistics for today, 7 or 30 days, with a chart and each lane's tools", async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL) => answer(input));
    vi.stubGlobal("fetch", fetch);
    render(<NousLanes active />);
    const kpis = await screen.findByRole("region", { name: "Lane statistics" });
    expect(kpis.textContent).toContain("Share of Nous's turns50%");
    expect(kpis.textContent).toContain("Most at once2");
    expect(kpis.textContent).toContain("Stopped1");
    expect(kpis.textContent).toContain("Failed1");
    expect(screen.getByRole("img", { name: "Lane turns per hour" })).toBeTruthy();
    const tools = screen.getByRole("list", { name: "Tools used" }).textContent;
    expect(tools).toContain("space_lane_report");
    expect(tools).toContain("4 · 2 held by guards · 1 failed");
    const urls = () => fetch.mock.calls.map(([input]) => String(input instanceof Request ? input.url : input));
    expect(urls().some((url) => url.includes("/api/nous/lanes/stats?") && url.includes("bucket=hour"))).toBe(true);
    screen.getByRole("button", { name: "30 days" }).click();
    await vi.waitFor(() => expect(urls().some((url) => url.includes("bucket=day"))).toBe(true));
  });

  it("shows the lanes' full log, each step folded with its whole text, a held call marked as a problem", async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL) => answer(input));
    vi.stubGlobal("fetch", fetch);
    render(<NousLanes active />);
    const log = await screen.findByRole("region", { name: "Lane log" });
    await vi.waitFor(() => expect(log.querySelectorAll(".nous-lane-log-row")).toHaveLength(2));
    const held = log.querySelector(".nous-lane-log-row.is-problem")!;
    expect(held.textContent).toContain("space_close_pane");
    expect(held.querySelector("pre")!.textContent).toContain("Andy is kept open");
    expect(log.textContent).toContain("finished:pane:a1");
    screen.getByRole("button", { name: "Problems" }).click();
    await vi.waitFor(() => expect(fetch.mock.calls.some(([input]) => String(input instanceof Request ? input.url : input).includes("problems=true"))).toBe(true));
  });
});
