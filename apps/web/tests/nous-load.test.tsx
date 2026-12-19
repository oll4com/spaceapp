import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { NousLinkedLoad, NousLoad as NousLoadView } from "@space/contracts";
import { NousLoad } from "../src/features/nous/NousLoad.js";
import { liveRuntime } from "../src/live/live-runtime.js";
import { installSpaceRuntime } from "../src/runtime/SpaceRuntime.js";

// Load (operator 31/10 13:58 BKK, plan clipboard:f4SH36t3fJ6c): the share of the server and token capacity in use, a graph with no numbers on
// it and the numbers beside it; the last answer shows at once from localStorage, then GET /api/nous/load refreshes it every 10 s while open.
const view = (overall: number, extra: Partial<NousLoadView> = {}): NousLoadView => ({ at: "2026-10-31T07:00:00.000Z", overall, target: 90, level: "CALM", limit: null, range: "1h",
  parts: [{ key: "cpu", label: "CPU", percent: 31.5, detail: "16 cores" }, { key: "tokens", label: "Tokens", percent: null, detail: "no Gateway sample" }],
  series: [{ at: "2026-10-31T06:59:50.000Z", value: overall - 2 }, { at: "2026-10-31T07:00:00.000Z", value: overall }],
  averages: { hour: { value: 41, previous: 44 }, today: { value: 38, previous: 30 }, week: { value: 35.2, previous: 35 }, month: { value: null, previous: null }, bestDay: { day: "2026-10-30", value: 52 } },
  ...extra });

function serve(answer: (url: string) => NousLoadView, settings: object = {}) {
  const urls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (!url.startsWith("/api/nous/load")) return Response.json(url.startsWith("/api/user-settings") ? settings : {});
    urls.push(url);
    return Response.json(answer(url));
  }));
  return urls;
}

beforeEach(() => { installSpaceRuntime(liveRuntime); localStorage.clear(); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("shows the cached answer at once, then the fresh one with its parts, averages and trends beside a graph without numbers", async () => {
  localStorage.setItem("space.nous.load.v1:1h", JSON.stringify(view(12)));
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  vi.stubGlobal("fetch", vi.fn(async () => { await gate; return Response.json(view(42)); }));
  render(<NousLoad active />);
  expect(screen.getByRole("img", { name: /12% now, target 90%/ })).toBeTruthy();
  release();
  expect(await screen.findByRole("img", { name: /over the last hour; 42% now, target 90%/ })).toBeTruthy();
  expect(screen.getByText("48% headroom to use")).toBeTruthy();
  const parts = screen.getByRole("list", { name: "Parts" });
  expect(within(parts).getByText("32%")).toBeTruthy();
  expect(within(parts).getByText("–")).toBeTruthy();
  const averages = screen.getByLabelText("Averages");
  expect(within(averages).getByLabelText("up 8 points from yesterday").textContent).toBe("▲ 8");
  expect(within(averages).getByLabelText("down 3 points from the hour before").textContent).toBe("▼ 3");
  expect(within(averages).getByLabelText("about the same as the 7 days before")).toBeTruthy();
  expect(screen.getByText("Best day 2026-10-30: 52%")).toBeTruthy();
  expect(JSON.parse(localStorage.getItem("space.nous.load.v1:1h")!).overall).toBe(42);
  // The graph draws no text: it is one canvas, named for screen readers.
  expect(document.querySelectorAll(".nous-load-graph > *")).toHaveLength(1);
  expect(document.querySelector(".nous-load-graph canvas")).toBeTruthy();
});

it("shows the Load target of the spend mode in force (Settings → Nous → Low-spend mode, 13/11)", async () => {
  serve(() => view(42, { target: 80, targetMode: "NORMAL" }));
  render(<NousLoad active />);
  expect(await screen.findByText("of capacity in use · target 80% · NORMAL")).toBeTruthy();
  expect(screen.getByText("38% headroom to use")).toBeTruthy();
});

it("names the hard limit instead of the headroom", async () => {
  serve(() => view(100, { level: "OVERLOADED", limit: "server OVERLOADED (CPU 95%)" }));
  render(<NousLoad active />);
  expect(await screen.findByText("At a limit: server OVERLOADED (CPU 95%)")).toBeTruthy();
});

it("reads every 10 s only while the tab is open, and reads the range chosen", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const urls = serve((url) => view(40, { range: url.endsWith("24h") ? "24h" : "1h" }));
  const { rerender } = render(<NousLoad active />);
  await waitFor(() => expect(urls).toEqual(["/api/nous/load?range=1h"]));
  await act(async () => { vi.advanceTimersByTime(10_000); });
  await waitFor(() => expect(urls).toHaveLength(2));
  fireEvent.click(await screen.findByRole("button", { name: "24 h" }));
  await waitFor(() => expect(urls.at(-1)).toBe("/api/nous/load?range=24h"));
  rerender(<NousLoad active={false} />);
  const count = urls.length;
  await act(async () => { vi.advanceTimersByTime(30_000); });
  expect(urls).toHaveLength(count);
});

// History period (plan clipboard:8riKjb1krKyL): no range longer than the owner's period is offered.
it("offers no range longer than the History period", async () => {
  serve(() => view(40), { history: { periodDays: 7 } });
  render(<NousLoad active />);
  await screen.findByRole("button", { name: "7 days" });
  await waitFor(() => expect(screen.queryByRole("button", { name: "30 days" })).toBeNull());
});

// Operator nous_msg:766c70a6: every linked SpaceApp's row beside this one's load, how many answer, and one that does not answer kept listed.
const row = (id: string, rest: Partial<NousLinkedLoad> = {}): NousLinkedLoad => ({ id, label: id.slice(5), host: `${id.slice(5)}.example`, answering: true,
  answeredAt: "2026-11-15T02:00:00.000Z", overall: 70, level: "BUSY", error: null,
  parts: [{ key: "cpu", label: "CPU", percent: 41, detail: "8 cores" }, { key: "load", label: "Load", percent: 30, detail: "2.4 on 8 cores (5 min)" },
    { key: "panes", label: "CLI panes", percent: 50, detail: "2 of 4 working" }], ...rest });
const threeLinks = [row("link:hz"), row("link:b", { overall: null, level: null, parts: [{ key: "memory", label: "Memory", percent: 47, detail: "in use" }] }),
  row("link:c", { answering: false, answeredAt: "2026-11-14T22:10:00.000Z", overall: null, level: null, parts: [], error: "That SpaceApp did not answer." })];

it("lists three linked SpaceApps with the count, each one's parts, and one not answering since when, with the average over those that answer", async () => {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith("/api/instance-links/load")) return Response.json({ instances: threeLinks.map((entry) => ({ row: entry })) });
    return Response.json(url.startsWith("/api/nous/load") ? view(40) : {});
  }));
  render(<NousLoad active />);
  const linked = await screen.findByRole("region", { name: "Linked SpaceApps" });
  expect(linked.textContent).toContain("3 linked · 2 connected · 55% average over this SpaceApp and them");
  const [hz, b, c] = within(linked).getAllByRole("listitem");
  expect(hz!.textContent).toContain("hz hz.example");
  expect(hz!.textContent).toContain("70% · BUSY");
  expect(hz!.textContent).toContain("CPU 41% · Load 30%, 2.4 on 8 cores (5 min) · CLI panes 2 of 4 working");
  expect(b!.textContent).toContain("Memory 47%");
  // One built before /api/nous/load has no Load %: just when it answered.
  expect(b!.textContent).not.toContain("–");
  expect(c!.textContent).toMatch(/not answering since \S+ \d\d:\d\d/);
  expect(c!.textContent).toContain("That SpaceApp did not answer.");
});

it("shows nothing more without links", async () => {
  serve(() => view(40));
  render(<NousLoad active />);
  await screen.findByRole("button", { name: "7 days" });
  expect(screen.queryByRole("region", { name: "Linked SpaceApps" })).toBeNull();
});

it("shows work per token beside the load (operator 19/12): $/WU against the period before, green when a unit got cheaper", async () => {
  const period = (wu: number, usd: number, failed = 0) => ({ days: 1, wu, usd, tokens: usd * 2e6, failed, usdPerWu: wu ? usd / wu : null, mtokPerWu: wu ? usd * 2 / wu : null, failedPerWu: wu ? failed / wu : null });
  serve(() => view(42, { work: { today: { value: period(5, 20), previous: period(506, 1255) }, yesterday: { value: period(506, 1255, 20), previous: period(126, 716, 46) },
    week: { value: period(0, 300), previous: period(0, 0) }, month: { value: period(900, 3000), previous: period(900, 3000) }, days: [{ day: "2026-12-17", wu: 126, usd: 716, failed: 46 }, { day: "2026-12-18", wu: 0, usd: 5, failed: 0 }, { day: "2026-12-19", wu: 506, usd: 1255, failed: 20 }] } }));
  render(<NousLoad active />);
  const work = await screen.findByLabelText("Work per token");
  // The graph skips a day with no WU: 2 days, the latest $2.48.
  expect(screen.getByRole("img", { name: /each of the last 2 days with work; the latest \$2\.48/ })).toBeTruthy();
  expect(within(work).getByText("$2.48/WU")).toBeTruthy();
  expect(within(work).getByLabelText("better, 56% less a unit than the day before").textContent).toBe("▼ 56%");
  expect(within(work).getByLabelText("worse, 61% more a unit than yesterday").className).toContain("is-worse");
  expect(within(work).getByText("no WU")).toBeTruthy();
  expect(within(work).getByText("506 WU · $1255 · 5.0M tokens/WU · FAILED 0.04/WU")).toBeTruthy();
});
