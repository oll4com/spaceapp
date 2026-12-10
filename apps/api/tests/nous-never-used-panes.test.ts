import { describe, expect, it, vi } from "vitest";
import { nousSettingsSchema, type Pane, type Room } from "@space/contracts";
import { InMemoryNousPaneChecksRepository, InMemoryNousPaneCloseoutsRepository, InMemoryNousPlanMarksRepository, type PaneReport } from "@space/db";
import { createNousPaneWatch, paneVerdictHint } from "../src/nous/pane-watch.js";
import { createStandingOrders, NOUS_SAVE_TEXT, type StandingOrdersDeps } from "../src/nous/standing-orders.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";

// Item 1 (the reroute chain that opened them) is covered by nous-busy-reroute-cascade.test.ts.
// Operator 7/12 23:49 BKK (engproj:SHQo7xg9LmiI): 11 GLM panes opened in Bruno with no task, kept open, then each asked "save to memory".
const owner = "user:operator";
const MIN = 60_000;
const T0 = Date.parse("2026-12-07T16:41:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();
const room = { id: "room:bruno0001", name: "Bruno", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null, order: 1 } as unknown as Room;
let seq = 0;
const glm = (name: string, extra: Partial<Pane> = {}) => ({ id: `pane:nu${name.toLowerCase()}${++seq}`, roomId: room.id, paneName: name, title: name, mode: "TERMINAL",
  terminalRuntimeId: "cli:opencode", modelId: "space-gateway-zai/glm-5.4", isClosed: false, createdAt: iso(T0 - 30 * MIN), updatedAt: iso(T0 - 30 * MIN), ...extra }) as unknown as Pane;
const ctx = { owner, turnId: "nous_turn:nu1", callId: "toolu_nu", traceId: "trace:nu" };
const progress = (paneId: string): PaneReport => ({ id: `report:${paneId}`, roomId: room.id, paneId, at: iso(T0 - 5 * MIN), source: "AGENT", status: "PROGRESS", summary: "Working on step 2.",
  body: null, planId: null, step: null, percent: null, ticket: null, next: null, needs: null });

function standing(panes: Pane[], options: { reports?: PaneReport[]; dispatch?: StandingOrdersDeps["dispatch"]; checks?: never[] } = {}) {
  const notice = vi.fn<NonNullable<StandingOrdersDeps["notice"]>>(async () => {});
  const sample = { data: panes, sampledAt: iso(T0), activity: Object.fromEntries(panes.map((pane) => [pane.id, "idle"])),
    details: Object.fromEntries(panes.map((pane) => [pane.id, { status: "idle", since: null, source: "native" }])) } as never;
  const orders = createStandingOrders({
    closeouts: new InMemoryNousPaneCloseoutsRepository(), marks: new InMemoryNousPlanMarksRepository(), owners: async () => [owner],
    settings: async () => nousSettingsSchema.parse({ enabled: true, standingOrders: { dailyReview: false } }),
    collect: async () => ({ rooms: [{ room, sample }], reports: options.reports ?? [], notifications: [], decisions: [], copilotItems: [], plans: [], checks: options.checks ?? [], tasks: [], executions: [], summaries: [], browsers: new Map(), prompts: new Set(), pendingWorktrees: new Set() }) as never,
    reportsSince: async () => [], lowToken: async () => false, standing: async () => "STARTED", notice, paneRound: async () => null, away: async () => false, now: () => T0,
    ...(options.dispatch ? { dispatch: options.dispatch } : {}),
    review: { facts: async () => [], decisions: async () => [], timeZone: async () => "Asia$1Jakarta", busy: () => false }
  } as StandingOrdersDeps);
  return { orders, notice };
}

describe("2. a never-used pane closes with nothing to save, and Space never asks it to save", () => {
  it("roomCloseouts reads it closable (nothing to save), even behind Nous's own KEEP_OPEN mark; a pane that worked still needs its save", async () => {
    const [bob, emma, old] = [glm("Bob"), glm("Emma"), glm("Old", { createdAt: iso(T0 - 20 * 1440 * MIN) })];
    const keep = { paneId: bob.id, roomId: room.id, checkedAt: iso(T0 - 10 * MIN), verdict: "KEEP_OPEN", note: "stay open", nextCheckAt: iso(T0 + 30 * MIN) } as never;
    const { orders } = standing([bob, emma, old], { reports: [{ ...progress(emma.id), status: "DONE" }], checks: [keep] });
    const rows = await orders.roomCloseouts(owner, room.id);
    expect(rows.find((row) => row.pane.id === bob.id)).toMatchObject({ closable: true, save: "never used: nothing to save" });
    expect(rows.find((row) => row.pane.id === emma.id)).toMatchObject({ closable: false, save: "save not asked" });
    // Older than the 14 days pane reports are kept: its reports may be gone, not its work, so it still saves first.
    expect(rows.find((row) => row.pane.id === old.id)).toMatchObject({ closable: false, save: "save not asked" });
  });

  it("standing orders list it for close after 10 minutes idle and never send it \"save to memory\"", async () => {
    const zoe = glm("Zoe");
    const dispatch = vi.fn<NonNullable<StandingOrdersDeps["dispatch"]>>(async () => true);
    const { orders, notice } = standing([zoe], { dispatch });
    await orders.tickOwner(owner);
    expect(dispatch.mock.calls.filter(([, , , text]) => text === NOUS_SAVE_TEXT)).toEqual([]);
    expect(notice.mock.calls.map(([, , line]) => line).join("\n")).toMatch(/Zoe .*never used: no prompt and no report since it opened, nothing to save → close it \(space_close_pane\), or send its task/);
    // Just opened: not listed yet.
    const fresh = standing([glm("Nik", { updatedAt: iso(T0 - 3 * MIN), createdAt: iso(T0 - 3 * MIN) })]);
    await fresh.orders.tickOwner(owner);
    expect(fresh.notice.mock.calls.map(([, , line]) => line).join("\n")).not.toMatch(/never used/);
  });
});

describe("3. space_pane_checked brings a never-used pane on the result of KEEP_OPEN, as OK_WORKING", () => {
  it("brings \"close it or send its task\" on the result; a pane with a report may still be kept", async () => {
    const kate = glm("Kate", { createdAt: iso(Date.now() - 10 * MIN) });
    const watch = createNousPaneWatch({ repository: new InMemoryNousPaneChecksRepository() });
    const tools = (report: unknown) => createNousTools({ rooms: async () => [room], listPanes: async () => [kate], paneWatch: watch, inspectPane: async () => ({ state: "IDLE" }),
      paneLastReport: async () => report } as unknown as NousToolDeps);
    const keep = { room: "Bruno", pane: "Kate", verdict: "KEEP_OPEN", note: "kept for later work", nextCheckInMinutes: 30 };
    expect(await tools(null).execute("space_pane_checked", keep, ctx)).toMatchObject({ ok: true,
      result: expect.stringMatching(/From your memory: .*has no work\. KEEP_OPEN is refused: close it \(space_close_pane; nothing to save\) or send its task \(space_send_to_pane\)/) });
    expect(await tools(progress(kate.id)).execute("space_pane_checked", keep, ctx)).toMatchObject({ ok: true, result: expect.not.stringContaining("From your memory") });
  });

  it("the world line names both refusals and the next act", () => {
    expect(paneVerdictHint(glm("Max"), "idle", undefined, T0)).toBe("no work since it opened: OK_WORKING is refused, KEEP_OPEN too; close it (nothing to save) or send its task");
  });
});
