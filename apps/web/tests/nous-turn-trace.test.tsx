import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { noteSignedInUser } from "../src/auth-bootstrap-cache.js";
import NousTurnTrace from "../src/features/nous/NousTurnTrace.js";
import { defaultDateTimeSettings, writeDateTimeSettings } from "../src/features/date-time-settings/date-time-settings.js";
import { liveRuntime } from "../src/live/live-runtime.js";
import { installSpaceRuntime } from "../src/runtime/SpaceRuntime.js";

const turn = { turnId: "nous_turn:t1", ownerUserId: "user:operator", reason: "OPERATOR", status: "DONE", tools: {}, planPoints: 0, outcomes: [{}],
  startedAt: "2026-12-08T10:00:00.000Z", endedAt: "2026-12-08T10:01:30.000Z", model: "claude-opus-5-5", effort: "high", costUsd: 0.42, tokens: { input: 1200, output: 300 }, goalId: null, error: null };
const trace = { turnId: turn.turnId, turn, text: "Mail Dana the report", external: ["space_mail_review_request"],
  steps: [{ at: "2026-12-08T10:00:00.000Z", step: "turn.start", turnId: turn.turnId, reason: "OPERATOR" },
    { at: "2026-12-08T10:00:20.000Z", step: "tool", turnId: turn.turnId, name: "space_mail_review_request", status: "DONE", ms: 900, args: { to: "dana@example.com" } },
    { at: "2026-12-08T10:01:30.000Z", step: "turn.end", turnId: turn.turnId, status: "DONE", ms: 90_000, left: ["item"] }],
  totals: { tools: 1, failed: 0, ms: 90_000, costUsd: 0.42 } };

function serve(served: object = trace) {
  const calls: Array<{ url: string; method: string; body: unknown }> = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (url.startsWith("/api/nous/turns?")) { const day = url.slice(-10); return Response.json({ day, turns: turn.startedAt.startsWith(day) ? [turn] : [] }); }
    if (url === "/api/nous/turns/nous_turn%3At1/trace") return Response.json(served);
    if (url === "/api/nous/messages" && method === "POST") return Response.json({ message: { id: "nous_msg:new" } }, { status: 202 });
    return Response.json({});
  }));
  return calls;
}
function Host() {
  const [open, setOpen] = useState<string | null>(null);
  return <NousTurnTrace turnId={open} onOpen={setOpen} active />;
}

beforeEach(() => { installSpaceRuntime(liveRuntime); vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-08T12:00:00.000Z") }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); window.localStorage.clear(); });

// Plan clipboard:coWUp-NOwDb6 step 4: one Nous turn's steps from the step log, opened from the day's list; Run again resends its text.
describe("Nous turn trace", () => {
  it("lists a day's turns, opens one as a timeline and steps, and runs it again only after a confirm when it acted outside Space", async () => {
    const calls = serve();
    render(<Host />);
    const row = await screen.findByRole("button", { name: /Open the trace of the turn/ });
    expect(row.textContent).toContain("Claude Opus 5.5");
    expect(row.textContent).toContain("1m 30s");
    expect([...document.querySelector(".nous-turn-trace-stats")!.children].map((tile) => tile.textContent)).toEqual(["Turns1", "Cost$0.42", "Average duration1m 30s", "Failed0"]);
    fireEvent.click(row);
    const view = await screen.findByRole("region", { name: "Turn trace" });
    await within(view).findByText("Outcomes");
    const stats = view.querySelector("dl")!;
    expect([...stats.children].map((chip) => chip.textContent)).toEqual(["ModelClaude Opus 5.5", "Efforthigh", "Duration1m 30s", "Cost$0.4200", "Tools1",
      "Outcomes1", "Left1", "Tokensinput 1,200 · output 300"]);
    expect(within(view).getByRole("button", { name: "Copy the turn id" }).textContent).toBe("…_turn:t1");
    expect(within(view).getByRole("img", { name: /Timeline of 3 steps/ }).children).toHaveLength(3);
    expect(within(view).getByText("dana@example.com", { exact: false })).toBeTruthy();
    expect(within(view).getByText("No per-call gateway rows for this turn")).toBeTruthy();

    fireEvent.click(within(view).getByRole("button", { name: "Run again" }));
    expect(await screen.findByText(/It acted outside Space \(space_mail_review_request\)/)).toBeTruthy();
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    fireEvent.click(screen.getAllByRole("button", { name: "Run again" }).at(-1)!);
    await waitFor(() => expect(calls.find((call) => call.method === "POST")?.body).toEqual({ content: "Mail Dana the report\n\n(re-run of nous_turn:t1)" }));
    expect(await screen.findByText("Sent to Nous as a new message.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "All turns" }));
    expect(await screen.findByRole("button", { name: /Open the trace of the turn/ })).toBeTruthy();
  });

  it("draws the turn's gateway LLM calls in one lane with their count and summed cost", async () => {
    const call = (at: string, costUsd: number) => ({ at, step: "llm.call", turnId: turn.turnId, model: "claude-opus-5-5", status: "success", ms: 2_000, costUsd });
    serve({ ...trace, steps: [trace.steps[0]!, call("2026-12-08T10:00:12.000Z", 0.3), trace.steps[1]!, call("2026-12-08T10:01:02.000Z", 0.12), trace.steps[2]!] });
    render(<Host />);
    fireEvent.click(await screen.findByRole("button", { name: /Open the trace of the turn/ }));
    const view = await screen.findByRole("region", { name: "Turn trace" });
    expect((await within(view).findByText("LLM calls", { selector: "dt" })).nextSibling?.textContent).toBe("2 · $0.4200");
    const lanes = [...within(view).getByRole("img", { name: /Timeline of 5 steps/ }).children];
    expect(lanes.map((lane) => lane.querySelector(".nous-turn-trace-lane-name")!.textContent)).toEqual(["turn.start", "space_mail_review_request", "turn.end", "LLM calls"]);
    expect(lanes.at(-1)!.querySelectorAll(".nous-turn-trace-bar.is-llm")).toHaveLength(2);
    expect(within(view).queryByText("No per-call gateway rows for this turn")).toBeNull();
  });

  it("shows today's last list at once on coming back, while it reads again (operator 24/12)", async () => {
    noteSignedInUser({ user: { id: "user:operator" } });
    serve();
    render(<Host />);
    await screen.findByRole("button", { name: /Open the trace of the turn/ });
    cleanup();
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => undefined)));
    render(<Host />);
    expect(screen.getByRole("button", { name: /Open the trace of the turn/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Earlier day" }));
    expect(screen.queryByRole("button", { name: /Open the trace of the turn/ })).toBeNull();
    noteSignedInUser({ user: null });
  });

  it("lists the user's own day, not the UTC day", async () => {
    writeDateTimeSettings({ ...defaultDateTimeSettings, timeZone: "Pacific/Kiritimati" }); // UTC+14: 10:00Z on the 8th is the 9th
    serve();
    render(<Host />);
    expect((screen.getByLabelText("Day") as HTMLInputElement).value).toBe("2026-12-09");
    expect(await screen.findByRole("button", { name: /Open the trace of the turn/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Earlier day" }));
    expect(await screen.findByText("No turn on this day.")).toBeTruthy();
  });
});
