import { describe, expect, it, vi } from "vitest";
import { nousSettingsSchema, type Pane, type Room } from "@space/contracts";
import { InMemoryNousPaneCloseoutsRepository, InMemoryNousPlanMarksRepository } from "@space/db";
import { createStandingOrders, NOUS_SAVE_TEXT, type StandingOrdersDeps } from "../src/nous/standing-orders.js";
import { createToolKit } from "../src/nous/tool-kit.js";

// Plan clipboard:y53qIzTT8fWv step 5: on 22/12 107 of 176 "open work" refusals followed a Finished pane line that asked for that very save or close.
const owner = "user:operator", MIN = 60_000, T0 = Date.now();
const iso = (ms: number) => new Date(ms).toISOString();
const room = { id: "room:bruno0001", name: "Bruno", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null, order: 1 } as unknown as Room;
const until = iso(T0 + 120 * MIN), saved = "space_memory:ab12cd34ef56";
const plan = (paneId: string, waitsOn: unknown = null) => ({ id: "clipboard:p1", title: "Shop refresh", text: "", source: "PLAN", isCompleted: false, progressPercentage: 40, paneId, lastProgressAt: iso(T0), createdAt: iso(T0),
  executionStatus: "IN_PROGRESS", steps: [{ id: "step-1", order: 1, title: "Check the feed", status: "PENDING", progress: 0 }], waitsOn });
// finishedAfterMinutes 5 is Turbo's: a pane is finished 5 minutes after its report, which the guard settles only after 30.
let seq = 0;

/** The tick's Finished pane line for a pane with a WAITING_DATE check, and what the real save and close guards say about it. */
async function read(options: { plans?: (paneId: string) => unknown[]; status?: string; reportAge?: number; verified?: boolean } = {}) {
  const pane = { id: `pane:undated${++seq}`, roomId: room.id, paneName: "Hugo", title: "Hugo", mode: "TERMINAL", terminalRuntimeId: "cli:claude", isClosed: false, createdAt: iso(T0 - 300 * MIN) } as unknown as Pane;
  const age = options.reportAge ?? 8, last = { status: options.status ?? "WAITING", at: iso(T0 - age * MIN), summary: "Waits for the 00:00 run", left: ["the 00:00 run"] };
  const plans = options.plans?.(pane.id) ?? [], since = iso(T0 - (age - 1) * MIN);
  const newest = { id: "report:1", roomId: room.id, paneId: pane.id, ...last, source: "AGENT", body: null, planId: null, step: null, percent: null, ticket: null, next: null, needs: null };
  const closeouts = new InMemoryNousPaneCloseoutsRepository();
  if (options.verified) await closeouts.save(owner, { paneId: pane.id, roomId: room.id, ownerUserId: owner, state: "VERIFIED", requestedAt: iso(T0 - 3 * MIN), retriedAt: null, verifiedMemoryId: saved, closedAt: null, reason: null, updatedAt: iso(T0 - MIN) } as never);
  const notice = vi.fn<NonNullable<StandingOrdersDeps["notice"]>>(async () => {}), closePane = vi.fn(async () => false);
  const orders = createStandingOrders({
    closeouts, marks: new InMemoryNousPlanMarksRepository(), owners: async () => [owner],
    settings: async () => nousSettingsSchema.parse({ enabled: true, standingOrders: { dailyReview: false, finishedAfterMinutes: 5 } }),
    collect: async () => ({ rooms: [{ room, sample: { data: [pane], sampledAt: iso(T0), activity: { [pane.id]: "done" }, details: { [pane.id]: { status: "done", since, source: "native" } } } }], reports: [newest], notifications: [], decisions: [], copilotItems: [],
      plans, checks: [{ paneId: pane.id, roomId: room.id, checkedAt: iso(T0 - 10 * MIN), verdict: "WAITING_DATE", note: null, nextCheckAt: until }], tasks: [], executions: [], summaries: [], browsers: new Map(), prompts: new Set(), pendingWorktrees: new Set() }) as never,
    reportsSince: async () => [], lowToken: async () => false, standing: async () => "STARTED", notice, paneRound: async () => null, away: async () => false, now: () => T0, closePane, lastWorkReport: async () => last,
    review: { facts: async () => [], decisions: async () => [], timeZone: async () => "Asia$1Jakarta", busy: () => false }
  } as unknown as StandingOrdersDeps);
  await orders.tickOwner(owner);
  const kit = createToolKit({ inspectPane: async () => ({ state: "IDLE" }), queuedPrompts: async () => new Map(), plans: { list: async () => plans }, paneLastWorkReport: async () => last, paneLastReport: async () => newest, closeouts: orders } as never);
  const line = notice.mock.calls.filter(([, key]) => key === `finished:${pane.id}`).map(([, , text]) => text).join("\n");
  return { line, asks: line.includes(`"${NOUS_SAVE_TEXT}"`) || line.includes("close it now (space_close_pane)"), refused: Boolean(await kit.openWorkGuard(owner, room.id, [pane])), closePane };
}

describe("plan y53qIzTT8fWv step 5: the Finished pane line asks for a save or a close only when the guard takes it", () => {
  it("a pane waiting for a date whose plan has a step that could run before it: names the plan and what frees the pane, saved or not", async () => {
    for (const verified of [false, true]) {
      const got = await read({ verified, plans: (id) => [plan(id)] });
      expect(got).toMatchObject({ refused: true, asks: false });
      expect(got.line).toContain("[clipboard:p1]");
      expect(got.line).toContain("space_plan_update waitsOn DATE");
      // Space itself closes it no sooner than Nous may.
      expect(got.closePane).not.toHaveBeenCalled();
    }
    expect(await read({ plans: (id) => [plan(id, { kind: "DATE", until: iso(T0 + 60 * MIN) })] })).toMatchObject({ refused: true, asks: false });
  });

  it("still asks for it when only the date is left (operator 18/12), when the report has settled, and for another pane's plan", async () => {
    expect(await read()).toMatchObject({ refused: false, asks: true });
    expect(await read({ verified: true })).toMatchObject({ refused: false, asks: true });
    expect(await read({ plans: (id) => [plan(id, { kind: "DATE", until })] })).toMatchObject({ refused: false, asks: true });
    expect(await read({ plans: (id) => [plan(id)], reportAge: 45 })).toMatchObject({ refused: false, asks: true });
    expect(await read({ plans: () => [plan("pane:other")] })).toMatchObject({ refused: false, asks: true });
  });
});
