// Plan clipboard:y53qIzTT8fWv step 2: the UTILIZATION item asks no more dispatches than the push has work for.
import { describe, expect, it, vi } from "vitest";
import { nousSettingsSchema, type ClipboardItem, type Pane, type Room } from "@space/contracts";
import { InMemoryNousPaneCloseoutsRepository, InMemoryNousPlanMarksRepository } from "@space/db";
import { createStandingOrders, type StandingOrdersDeps } from "../src/nous/standing-orders.js";
import type { NousTurnItem } from "../src/nous/turn-items.js";

const T0 = Date.parse("2026-12-22T02:00:00.000Z");
const iso = (minutesAgo: number) => new Date(T0 - minutesAgo * 60_000).toISOString();
const room = { id: "room:main0001", name: "Main", kind: "WORKSPACE", ownerUserId: "user:operator", archivedAt: null, order: 1 } as unknown as Room;
const plan = (id: string) => ({ id, title: id, text: "", progressPercentage: 50, paneId: null, lastProgressAt: iso(20), createdAt: iso(20), executionStatus: "IN_PROGRESS",
  steps: [{ id: "step-1", order: 1, title: "Step 1", status: "PENDING", progress: 0, agent: null, notes: null, proof: null, startedAt: null, completedAt: null }] }) as unknown as ClipboardItem;

async function push(idlePanes: number, plans: ClipboardItem[]): Promise<NousTurnItem[]> {
  const panes = Array.from({ length: idlePanes }, (_, index) => ({ id: `pane:idle${String(index).padStart(4, "0")}`, roomId: room.id, paneName: `P${index}`, title: `P${index}`, mode: "TERMINAL", terminalRuntimeId: "cli:claude", isClosed: false }) as unknown as Pane);
  const sample = { data: panes, sampledAt: iso(0), activity: Object.fromEntries(panes.map((pane) => [pane.id, "done"])), details: Object.fromEntries(panes.map((pane) => [pane.id, { status: "done", since: iso(15), source: "native" }])) };
  const notice = vi.fn<NonNullable<StandingOrdersDeps["notice"]>>(async () => {});
  await createStandingOrders({ closeouts: new InMemoryNousPaneCloseoutsRepository(), marks: new InMemoryNousPlanMarksRepository(),
    settings: async () => nousSettingsSchema.parse({ enabled: true, standingOrders: { dailyReview: false } }), owners: async () => ["user:operator"],
    collect: async () => ({ rooms: [{ room, sample: sample as never }], reports: [], notifications: [], decisions: [], copilotItems: [], plans, checks: [], tasks: [], executions: [], summaries: [] }),
    reportsSince: async () => [], standing: async () => "STARTED", notice, now: () => T0, utilizationLow: async () => "Utilization stayed under the 90% target for 15 min.",
    review: { facts: async () => [], decisions: async () => [], timeZone: async () => "UTC" }, sweep: () => [] }).tickOwner("user:operator");
  return notice.mock.calls.find((call) => call[1] === "utilization-low")![3] as NousTurnItem[];
}

describe("UTILIZATION need", () => {
  it("12 idle panes and 2 pieces of work ask 2 dispatches", async () => {
    const items = await push(12, [plan("clipboard:aaaa0001"), plan("clipboard:bbbb0001")]);
    const item = items.find((entry) => entry.kind === "UTILIZATION")!;
    expect(item.need).toBe(2);
    expect(item.line).toContain("12 CLI panes are not working: this item moves by 2 dispatches");
    expect(items.filter((entry) => entry.key.startsWith("free:"))).toHaveLength(12);
  });

  it("asks nothing when the push has no work, and one per idle pane when work is plenty", async () => {
    expect((await push(12, [])).map((item) => item.kind)).not.toContain("UTILIZATION");
    expect((await push(2, ["a", "b", "c"].map((id) => plan(`clipboard:${id}aaa0001`)))).find((item) => item.kind === "UTILIZATION")!.need).toBe(2);
  });
});
