import { describe, expect, it, vi } from "vitest";
import { nousSettingsSchema, type Pane, type PaneReport, type Room, type SpaceNotification } from "@space/contracts";
import { InMemoryNousPaneCloseoutsRepository, InMemoryNousPlanMarksRepository, type NousPaneCheck } from "@space/db";
import type { BoardPaneInput } from "../src/nous/pane-board.js";
import { createStandingOrders, type StandingOrdersDeps } from "../src/nous/standing-orders.js";
import { itemActed, type NousTurnItem } from "../src/nous/turn-items.js";
import { createUnansweredWaits, WAIT_RELIST_MS } from "../src/nous/unanswered-waits.js";

const MIN = 60_000;
const owner = "user:operator";
// 29/11 19:07Z Dino/Emma (Security Copilot) reported BLOCKED; nothing moved it until the operator asked on 30/11 03:32Z (nous_msg:34afa01f).
const BLOCKED_AT = "2026-11-29T19:07:02.329Z";
const T0 = Date.parse(BLOCKED_AT);
const room = { id: "room:dino0001", name: "Dino", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null, order: 1 } as unknown as Room;
const emma = { id: "pane:JiZWj8446EBw", roomId: room.id, paneName: "Emma", title: "Security Copilot", mode: "SECURITY_COPILOT", terminalRuntimeId: "cli:claude", isClosed: false } as unknown as Pane;
const summary = "public-host nc-cells χωρίς διαδρομή inventory: guest agent δεν τρέχει, SSH κλειδί μας απορρίπτεται";
const blocked = { id: "report:1", roomId: room.id, paneId: emma.id, at: BLOCKED_AT, source: "AGENT", status: "BLOCKED", summary } as unknown as PaneReport;
const input = (extra: Partial<BoardPaneInput> = {}): BoardPaneInput => ({ room, pane: emma, state: "idle", model: null, report: blocked, plan: null, check: null,
  notifications: [], decisions: [], copilotItems: [], waitingWork: 0, ...extra });
const waits = (prompted = -Infinity, last: PaneReport | null = blocked) => createUnansweredWaits({ lastWorkReport: async () => last, promptedAt: () => prompted, nousCard: () => false });

describe("Daily Nous errors 30/11: a pane's blocked or needs-decision report nobody moved comes back as an item (nous_msg:34afa01f)", () => {
  it("lists it once 30 minutes passed with nothing sent and no wait recorded, and again only after an hour", async () => {
    const gate = waits();
    expect(await gate.due(owner, [input()], T0 + 29 * MIN)).toEqual([]);
    const items = await gate.due(owner, [input()], T0 + 35 * MIN);
    expect(items).toEqual([expect.objectContaining({ key: `wait:${emma.id}:${BLOCKED_AT}`, kind: "WAIT", pane: emma.id, paneName: "Dino/Emma" })]);
    expect(items[0]!.line).toContain(`Dino/Emma (${emma.id}) · reported blocked at 19:07 UTC ("${summary}"), 35 min with nothing sent to it and no wait recorded → help it now`);
    expect(gate.section(items)).toMatch(/^## Panes asking for help .*\n- Dino\/Emma/);
    gate.listed(items, T0 + 35 * MIN);
    expect(await gate.due(owner, [input()], T0 + 50 * MIN)).toEqual([]);
    expect(await gate.due(owner, [input()], T0 + 35 * MIN + WAIT_RELIST_MS)).toHaveLength(1);
    // A turn that did not start lists nothing: the next tick lists it again.
    const fresh = waits();
    await fresh.due(owner, [input()], T0 + 35 * MIN);
    expect(await fresh.due(owner, [input()], T0 + 36 * MIN)).toHaveLength(1);
  });

  it("reads a CLI pane's ask behind the turn end that follows it", async () => {
    const turnEnd = { ...blocked, id: "report:2", at: "2026-11-29T19:07:30.000Z", source: "AUTO", status: "TURN_END" } as unknown as PaneReport;
    expect(await waits().due(owner, [input({ report: turnEnd })], T0 + 31 * MIN)).toHaveLength(1);
    const done = { ...blocked, status: "DONE" } as unknown as PaneReport;
    expect(await waits(-Infinity, done).due(owner, [input({ report: turnEnd })], T0 + 31 * MIN)).toEqual([]);
  });

  it("operator 3/12: lists a done answer that ends on a question nobody carried to the operator", async () => {
    const asks = { ...blocked, source: "AUTO", status: "TURN_END", summary: "Report written.", body: "Report written.\nShould I start the EIC proposal for January?" } as unknown as PaneReport;
    const items = await waits().due(owner, [input({ report: asks })], T0 + 40 * MIN);
    expect(items).toHaveLength(1);
    expect(items[0]!.line).toContain('its last answer asks the operator ("Should I start the EIC proposal for January?") at 19:07 UTC');
    const done = { ...asks, body: "Report written. Nothing was sent." } as unknown as PaneReport;
    expect(await waits(-Infinity, done).due(owner, [input({ report: done })], T0 + 40 * MIN)).toEqual([]);
  });

  it("leaves a pane that was prompted, is working, has its wait recorded, or holds the operator's card", async () => {
    const at = T0 + 40 * MIN;
    expect(await waits(T0 + 5 * MIN).due(owner, [input()], at)).toEqual([]);
    expect(await waits().due(owner, [input({ state: "working" })], at)).toEqual([]);
    const check = (next: number | null): NousPaneCheck => ({ paneId: emma.id, roomId: room.id, checkedAt: new Date(T0 + 10 * MIN).toISOString(), verdict: "WAITING_OPERATOR", note: null,
      nextCheckAt: next === null ? null : new Date(next).toISOString() });
    // Operator 3/12: WAITING_OPERATOR with no card behind it holds nothing (the card check above is what holds); another wait still does.
    expect(await waits().due(owner, [input({ check: check(at + 30 * MIN) })], at)).toHaveLength(1);
    expect(await waits().due(owner, [input({ check: { ...check(at + 30 * MIN), verdict: "WAITING_DATE" } })], at)).toEqual([]);
    // Its look came due and nothing moved: listed again.
    expect(await waits().due(owner, [input({ check: check(at - MIN) })], at)).toHaveLength(1);
    expect(await waits().due(owner, [input({ notifications: [{ id: "notification:1", source: "SECURITY_COPILOT" } as SpaceNotification] })], at)).toEqual([]);
  });

  it("counts a text or answer to the pane, a card, a recorded wait or a close as acting on it; reading it does not", () => {
    const item: NousTurnItem = { key: `wait:${emma.id}:${BLOCKED_AT}`, kind: "WAIT", pane: emma.id, paneName: "Dino/Emma", line: "Dino/Emma · reported blocked" };
    const act = (name: string, args: Record<string, unknown>) => ({ name, args, ok: true, subjects: [] });
    expect(itemActed(item, [act("space_send_to_pane", { room: "Dino", pane: "Emma", text: "qemu-guest-agent is running on public-host now" })])).toBe(true);
    expect(itemActed(item, [act("space_answer_pane", { room: "Dino", pane: "Emma", answer: "C" })])).toBe(true);
    expect(itemActed(item, [act("space_pane_checked", { room: "Dino", pane: "Emma", verdict: "WAITING_OPERATOR", nextCheckInMinutes: 60 })])).toBe(true);
    expect(itemActed(item, [act("space_pane_checked", { room: "Dino", pane: "Emma", verdict: "KEEP_OPEN" })])).toBe(false);
    expect(itemActed(item, [act("space_read_pane", { room: "Dino", pane: "Emma" })])).toBe(false);
    expect(itemActed(item, [act("space_send_to_pane", { room: "Bruno", pane: "Emma", text: "go on" })])).toBe(false);
  });

  it("brings a Standing orders turn with the pane as an item", async () => {
    const standing = vi.fn<StandingOrdersDeps["standing"]>(async () => "STARTED");
    const orders = createStandingOrders({ closeouts: new InMemoryNousPaneCloseoutsRepository(), marks: new InMemoryNousPlanMarksRepository(),
      settings: async () => nousSettingsSchema.parse({ enabled: true, standingOrders: { dailyReview: false, closeFinishedPanes: false } }), owners: async () => [owner],
      collect: async () => ({ rooms: [{ room, sample: { data: [emma], activity: { [emma.id]: "idle" }, details: {} } as never }], reports: [blocked], notifications: [], decisions: [],
        copilotItems: [], plans: [], checks: [], tasks: [], executions: [], summaries: [] }),
      reportsSince: async () => [], lowToken: async () => false, standing, notice: vi.fn(async () => {}), now: () => T0 + 40 * MIN,
      lastWorkReport: async () => blocked });
    await orders.tick();
    expect(standing).toHaveBeenCalledTimes(1);
    const [, reason, text, options] = standing.mock.calls[0]!;
    expect(reason).toBe("STANDING");
    expect(text).toContain("## Panes asking for help");
    expect(options?.items).toEqual([expect.objectContaining({ kind: "WAIT", pane: emma.id })]);
    await orders.tick();
    expect(standing).toHaveBeenCalledTimes(1);
  });
});
