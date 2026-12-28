import { describe, expect, it, vi } from "vitest";
import { nousSettingsSchema, type Pane, type Room } from "@space/contracts";
import { InMemoryNousPaneCloseoutsRepository, InMemoryNousPlanMarksRepository } from "@space/db";
import { createStandingOrders, type StandingOrdersDeps } from "../src/nous/standing-orders.js";
import { idlePaneItems } from "../src/nous/idle-pane-round.js";
import { paneWatchEntries, renderPanesNotChecked } from "../src/nous/pane-watch.js";
import { itemActed, type NousTurnAct } from "../src/nous/turn-items.js";
import type { BoardPaneInput } from "../src/nous/pane-board.js";

// Operator 15/12 (engproj:-WkTg_6jDMi6): the periodic check of every pane ends in an act, not a verdict.
const now = Date.parse("2026-12-15T03:00:00.000Z");
const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
const room = { id: "room:felix0001", name: "Felix", kind: "WORKSPACE" } as unknown as Room;
const pane = (id: string, name: string) => ({ id, roomId: room.id, paneName: name, title: name, mode: "TERMINAL", isClosed: false }) as unknown as Pane;
const jack = pane("pane:jack0001", "Jack"), andy = pane("pane:andy0001", "Andy"), bob = pane("pane:bob00001", "Bob");
const input = (p: Pane, state: string, extra: Partial<BoardPaneInput> = {}) => ({ room, pane: p, state, report: null, check: null, ...extra }) as unknown as BoardPaneInput;
const act = (name: string, args: Record<string, unknown>, ok = true): NousTurnAct => ({ name, args, ok, subjects: [] });

describe("1: every open pane comes back, whatever its verdict", () => {
  it("a WAITING_OPERATOR / KEEP_OPEN verdict holds a pane that is not working at most 60 minutes, then it is back as NEEDS_ACTION", () => {
    const sample = { data: [jack, andy, bob], activity: { [jack.id]: "idle", [andy.id]: "working", [bob.id]: "idle" }, details: {}, sampledAt: ago(0) } as never;
    const entries = paneWatchEntries([{ room, sample }], [
      { paneId: jack.id, roomId: room.id, checkedAt: ago(61), verdict: "WAITING_OPERATOR", note: "asks", nextCheckAt: ago(-600) },
      { paneId: andy.id, roomId: room.id, checkedAt: ago(61), verdict: "WAITING_DATE", note: null, nextCheckAt: ago(-600) },
      { paneId: bob.id, roomId: room.id, checkedAt: ago(20), verdict: "KEEP_OPEN", note: "build", nextCheckAt: ago(-600) }
    ], now);
    expect(entries.map((entry) => [entry.pane.paneName, entry.overdue, entry.holdExpired ?? false])).toEqual([["Jack", true, true], ["Andy", false, false], ["Bob", false, false]]);
    expect(renderPanesNotChecked(entries, (iso) => iso.slice(11, 16))).toContain("Felix/Jack · idle · checked 01:59 (waiting operator), due 02:59 · NEEDS_ACTION");
  });
});

describe("2-3: idle past 60 min is an item the turn must act on", () => {
  const scored = [{ id: jack.id, label: "Jack", detail: "idle or finished 3 h · -2 an hour past 60 min" }, { id: andy.id, label: "Andy", detail: "idle or finished 2 h" },
    { id: bob.id, label: "Bob", detail: "idle or finished 11 h" }, { id: "pane:gone0001", label: "Gone", detail: "idle or finished 5 h" }];
  const panes = [input(jack, "idle", { check: { verdict: "WAITING_OPERATOR", note: "asks\nagain" } as never }), input(andy, "working"), input(bob, "done")];
  const run = (extra: Partial<Parameters<typeof idlePaneItems>[0]> = {}) => idlePaneItems({ scored, panes, now, promptedAt: () => -Infinity, listedAt: () => -Infinity, operatorHold: () => null, ...extra });

  it("lists the Score's idle panes still open and not working, with the Score's own count, once an hour, not after a prompt from Nous", () => {
    const { items, section } = run();
    expect(items.map((item) => item.paneName)).toEqual(["Felix/Jack", "Felix/Bob"]);
    expect(section).toContain("no act from you: 2 (Score levers \"Idle open panes\": 4)");
    expect(items[0]!.line).toContain("your verdict WAITING_OPERATOR \"asks again\""); // one row per item: stewardStanding splits by line
    expect(run({ promptedAt: (id) => id === jack.id ? now - 10 * 60_000 : -Infinity }).items.map((item) => item.paneName)).toEqual(["Felix/Bob"]);
    expect(run({ listedAt: () => now - 30 * 60_000 }).items).toEqual([]);
  });

  it("keeps each line short: the report's text stays on the pane's Rooms and panes line (18/12: 26 lines of ~1000 characters, 11 cut unseen)", () => {
    const long = input(bob, "done", { report: { status: "TURN_END", summary: "x".repeat(600), next: "y".repeat(300) } as never });
    const [, item] = idlePaneItems({ scored, panes: [panes[0]!, long], now, promptedAt: () => -Infinity, listedAt: () => -Infinity, operatorHold: () => null }).items;
    expect(item!.line).toContain("last report TURN_END");
    expect(item!.line).not.toContain("xxx");
    expect(item!.line.length).toBeLessThan(500);
  });

  it("moves only by an act on the pane: next step, an answer, a card, a close; a verdict alone does not", () => {
    const [item] = run().items;
    expect(itemActed(item!, [act("space_pane_checked", { room: "Felix", pane: "Jack", verdict: "WAITING_OPERATOR", note: "still asks" })])).toBe(false);
    expect(itemActed(item!, [act("space_pane_checked", { room: "Felix", pane: "Jack", verdict: "KEEP_OPEN" })])).toBe(false);
    expect(itemActed(item!, [act("space_send_to_pane", { pane: jack.id, text: "continue" })])).toBe(true);
    expect(itemActed(item!, [act("space_send_to_pane", { pane: jack.id, text: "continue" }, false)])).toBe(false);
    expect(itemActed(item!, [act("space_send_to_pane", { pane: bob.id, text: "next" })])).toBe(false);
    expect(itemActed(item!, [act("space_notify_operator", { pane: jack.id, text: "Jack asks" })])).toBe(true);
    expect(itemActed(item!, [act("space_close_pane", { pane: jack.id })])).toBe(true);
    expect(itemActed(item!, [act("space_pane_checked", { room: "Felix", pane: "Jack", verdict: "WAITING_OPERATOR", note: "on card notification:abc12345" })])).toBe(true);
  });

  it("the operator's own pane is only flagged", () => {
    const [item] = run({ operatorHold: (entry) => entry.pane.id === jack.id ? "their prompt 20 min ago" : null }).items;
    expect(item!.line).toContain("flag only");
    expect(itemActed(item!, [act("space_pane_checked", { room: "Felix", pane: "Jack", verdict: "OPERATOR_TEST" })])).toBe(true);
  });
});

describe("the idle-panes warn is logged when panes are listed, not every tick while they wait", () => {
  it("warns once per listing (stable 16-17/12: ~180 warns/24h with idle: [])", async () => {
    let clock = now;
    const warn = vi.fn();
    const standing = vi.fn<StandingOrdersDeps["standing"]>(async () => "STARTED");
    const owned = { ...room, ownerUserId: "user:operator", order: 1 } as unknown as Room;
    const orders = createStandingOrders({ closeouts: new InMemoryNousPaneCloseoutsRepository(), marks: new InMemoryNousPlanMarksRepository(),
      settings: async () => nousSettingsSchema.parse({ enabled: true, standingOrders: { dailyReview: false, closeFinishedPanes: false } }), owners: async () => ["user:operator"],
      collect: async () => ({ rooms: [{ room: owned, sample: { data: [jack], activity: { [jack.id]: "idle" }, details: {} } as never }], reports: [], notifications: [], decisions: [],
        copilotItems: [], plans: [], checks: [], tasks: [], executions: [], summaries: [] }),
      reportsSince: async () => [], lowToken: async () => false, standing, notice: vi.fn(async () => {}), now: () => clock,
      idleScored: () => [{ id: jack.id, label: "Jack", detail: "idle or finished 3 h" }], log: { warn, info: vi.fn() } as never });
    const idleWarns = () => warn.mock.calls.filter(([, message]) => String(message).startsWith("Nous idle panes past 60 min")).length;
    await orders.tickOwner("user:operator");
    expect(idleWarns()).toBe(1);
    clock += 5 * 60_000;
    await orders.tickOwner("user:operator");
    expect(idleWarns()).toBe(1);
    expect(standing).toHaveBeenCalledTimes(1);
  });
});

describe("18/12 (nous_msg:ce6e1381): panes the close guard holds stay out of the idle round", () => {
  it("leaves a held pane out and names it with its hold, so no save or close is sent to be refused", () => {
    const scored = [{ id: jack.id, label: "Jack", detail: "idle 3 h" }, { id: bob.id, label: "Bob", detail: "idle 2 h" }];
    const { items, section } = idlePaneItems({ scored, held: new Map([[jack.id, "waiting-operator"]]), panes: [input(jack, "idle"), input(bob, "done")], now,
      promptedAt: () => -Infinity, listedAt: () => -Infinity, operatorHold: () => null });
    expect(items.map((item) => item.paneName)).toEqual(["Felix/Bob"]);
    expect(section).toContain("1 held by Space's close guard left out: Jack (waiting-operator)");
  });

  it("21/12: a plan-open pane is asked for its next step, never a save or close; one whose plan waits on the operator, a date or its own checks stays out", () => {
    const scored = [{ id: jack.id, label: "Jack", detail: "idle 3 h" }];
    const list = (plan: Record<string, unknown> | null, extra: Partial<Parameters<typeof idlePaneItems>[0]> = {}) => idlePaneItems({ scored, held: new Map([[jack.id, "plan-open"]]),
      panes: [input(jack, "idle", { plan: plan && { id: "clipboard:planjack0001", ...plan } } as never)], now, promptedAt: () => -Infinity, listedAt: () => -Infinity, operatorHold: () => null, ...extra }).items;
    const [item] = list({});
    expect(item!.line).toContain("send its next runnable step or \"continue\"");
    expect(item!.line).toContain("never \"save to memory\" nor close");
    expect(item!.line.length).toBeLessThan(500);
    expect(itemActed(item!, [act("space_send_to_pane", { pane: jack.id, text: "step 3" })])).toBe(true);
    expect(itemActed(item!, [act("space_plan_update", { id: "clipboard:planjack0001", waitsOn: { kind: "PROMOTE" } })])).toBe(true);
    expect(list(null)).toHaveLength(1);
    expect(list({ waitsOn: { kind: "NOUS" } })).toHaveLength(1);
    expect(list({ waitsOn: { kind: "DATE", until: ago(5) } })).toHaveLength(1);
    // Operator 24/12: a wait on an event is asked for the trigger that lets the pane close, once a day; the operator's waits stay on their cards.
    const event = list({ waitsOn: { kind: "PROMOTE" } })[0]!;
    expect(event.line).toContain("space-task trigger");
    expect(event).toMatchObject({ plan: "clipboard:planjack0001" });
    expect(list({ waitsOn: { kind: "PROMOTE" } }, { listedAt: () => now - 23 * 60 * 60_000 })).toEqual([]);
    expect(list({ waitsOn: { kind: "OPERATOR" } })).toEqual([]);
    expect(list({ waitsOn: { kind: "DATE", until: ago(-5) } })).toEqual([]);
    expect(list({ parked: { reason: "promote", conditions: [], resumedAt: null } })).toEqual([]);
    expect(list({ parked: { reason: "promote", conditions: [], resumedAt: ago(5) } })).toHaveLength(1);
    expect(list({}, { operatorHold: () => "their prompt 20 min ago" })[0]!.line).toContain("flag only");
  });

  it("the tick reads the guard's own hold: a pane whose last own report is not DONE (plan-open) is listed for its next step, not a save", async () => {
    const warn = vi.fn(), standing = vi.fn<StandingOrdersDeps["standing"]>(async () => "STARTED");
    const owned = { ...room, ownerUserId: "user:operator", order: 1 } as unknown as Room;
    const cli = { ...jack, terminalRuntimeId: "cli:claude", createdAt: ago(600), updatedAt: ago(180) } as Pane;
    const make = (status: string) => createStandingOrders({ closeouts: new InMemoryNousPaneCloseoutsRepository(), marks: new InMemoryNousPlanMarksRepository(),
      settings: async () => nousSettingsSchema.parse({ enabled: true, standingOrders: { dailyReview: false, closeFinishedPanes: false } }), owners: async () => ["user:operator"],
      collect: async () => ({ rooms: [{ room: owned, sample: { data: [cli], activity: { [jack.id]: "idle" }, details: { [jack.id]: { since: ago(180) } } } as never }],
        reports: [{ paneId: jack.id, roomId: room.id, status, at: ago(180), summary: "step 2 of 4" } as never], notifications: [], decisions: [],
        copilotItems: [], plans: [], checks: [], tasks: [], executions: [], summaries: [] }),
      reportsSince: async () => [], lowToken: async () => false, standing, notice: vi.fn(async () => {}), now: () => now,
      lastWorkReport: async () => ({ status, at: ago(180), summary: "step 2 of 4" }),
      idleScored: () => [{ id: jack.id, label: "Jack", detail: "idle or finished 3 h" }], log: { warn, info: vi.fn() } as never });
    await make("PROGRESS").tickOwner("user:operator");
    expect(JSON.stringify(standing.mock.calls[0])).toContain("its work is not finished");
    await make("DONE").tickOwner("user:operator");
    expect(JSON.stringify(standing.mock.calls[1])).not.toContain("its work is not finished");
  });
});
