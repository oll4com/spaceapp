import { describe, expect, it, vi } from "vitest";
import { nousSettingsSchema, type Pane, type PaneReport, type Room, type SpaceNotification } from "@space/contracts";
import { InMemoryNousPaneCloseoutsRepository, InMemoryNousPlanMarksRepository, type NousPaneCheck } from "@space/db";
import type { BoardPaneInput } from "../src/nous/pane-board.js";
import { createStandingOrders, type StandingOrdersDeps } from "../src/nous/standing-orders.js";
import { itemActed, type NousTurnItem } from "../src/nous/turn-items.js";
import { createUnansweredWaits, raisedWaitEnded, WAIT_RELIST_MS } from "../src/nous/unanswered-waits.js";
import { handsKind } from "../src/nous/hands-only.js";
import { fixedQuestion, NOT_FIXED } from "./support/needs-you-fixed.js";
const needsHands = (text: string) => Boolean(handsKind(text));

const MIN = 60_000;
const owner = "user:operator";
// 29/11 19:07Z Dino/Emma (Security Copilot) reported BLOCKED; nothing moved it until the operator asked on 30/11 03:32Z (nous_msg:34afa01f).
const BLOCKED_AT = "2026-11-29T19:07:02.329Z";
const T0 = Date.parse(BLOCKED_AT);
const room = { id: "room:dino0001", name: "Dino", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null, order: 1 } as unknown as Room;
const emma = { id: "pane:JiZWj8446EBw", roomId: room.id, paneName: "Emma", title: "Security Copilot", mode: "SECURITY_COPILOT", terminalRuntimeId: "cli:claude", isClosed: false } as unknown as Pane;
const summary = "public-host nc-cells χωρίς διαδρομή inventory: guest agent δεν τρέχει, SSH κλειδί μας απορρίπτεται";
const handsAsk = "Type the 6-digit SMS code Vodafone sent to your phone into this pane";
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

  it("operator 4/12: an hour after Nous was told with nothing moved, Space raises the operator's Needs you card once and tells Nous", async () => {
    const raise = vi.fn(async () => ({}));
    const gate = createUnansweredWaits({ lastWorkReport: async () => blocked, promptedAt: () => -Infinity, nousCard: () => false, needsHands, raise });
    const first = await gate.due(owner, [input()], T0 + 35 * MIN);
    gate.listed(first, T0 + 35 * MIN);
    expect(raise).not.toHaveBeenCalled();
    // A blocked report without a question stays Nous's.
    expect((await gate.due(owner, [input()], T0 + 35 * MIN + WAIT_RELIST_MS))[0]!.line).not.toContain("Space raised");
    // Operator 5/12: a decision Nous can take (no hands of the operator's) stays Nous's however long it waits.
    const nousDecision = { ...blocked, id: "report:4", status: "NEEDS_DECISION" } as unknown as PaneReport;
    const nous = createUnansweredWaits({ lastWorkReport: async () => nousDecision, promptedAt: () => -Infinity, nousCard: () => false, needsHands, raise });
    expect((await nous.due(owner, [input({ report: nousDecision })], T0 + 200 * MIN))[0]!.line).not.toContain("Space raised");
    expect(raise).not.toHaveBeenCalled();
    const decision = { ...blocked, id: "report:3", status: "NEEDS_DECISION", summary: handsAsk } as unknown as PaneReport;
    const ask = createUnansweredWaits({ lastWorkReport: async () => decision, promptedAt: () => -Infinity, nousCard: () => false, needsHands, raise });
    ask.listed(await ask.due(owner, [input({ report: decision })], T0 + 35 * MIN), T0 + 35 * MIN);
    const items = await ask.due(owner, [input({ report: decision })], T0 + 35 * MIN + WAIT_RELIST_MS);
    expect(raise).toHaveBeenCalledOnce();
    expect(raise).toHaveBeenCalledWith(expect.objectContaining({ source: "AGENT", kind: "NEEDS_YOU", paneId: emma.id, dedupeKey: `agent:needs-you:${emma.id}`,
      payload: expect.objectContaining({ releasedFromNous: true, ask: { question: handsAsk, answer: { kind: "PANE" } } }) }));
    expect(items[0]!.line).toContain("Space raised the operator's Needs you card");
    // 12/12 (plan clipboard:wPbwNNNHg2q7 stage 5): the card says what the pane works on beside Space's sentence, and its question is no constant one.
    const card = (raise.mock.calls[0] as unknown[])[0] as { body: string };
    expect(card.body.split("\n\n")).toEqual(['About: Emma works on "Security Copilot"', expect.stringMatching(/^It asked at 19:07 UTC; Nous was told/)]);
    expect(fixedQuestion(card)).toEqual(NOT_FIXED);
    // A question longer than the card's heading keeps its whole text in the body.
    const long = { ...decision, id: "report:5", summary: `${handsAsk}, ${"then confirm the order on the shop page ".repeat(9)}` } as unknown as PaneReport;
    const longRaise = vi.fn(async () => ({}));
    await createUnansweredWaits({ lastWorkReport: async () => long, promptedAt: () => -Infinity, nousCard: () => false, needsHands, raise: longRaise }).due(owner, [input({ report: long })], T0 + 200 * MIN);
    const longCard = (longRaise.mock.calls[0] as unknown[])[0] as { body: string; payload: { ask: { question: string } } };
    expect(longCard.payload.ask.question).toMatch(/the whole ask is under Details\)$/);
    expect(longCard.body).toContain(long.summary.replace(/\s+/g, " ").trim());
    expect(await ask.due(owner, [input({ report: decision })], T0 + 35 * MIN + 3 * WAIT_RELIST_MS)).toHaveLength(1);
    expect(raise).toHaveBeenCalledOnce();
    // Stable restarts on every promote and forgets the listing: an ask 90+ min old is raised at the first tick, once.
    const restarted = createUnansweredWaits({ lastWorkReport: async () => decision, promptedAt: () => -Infinity, nousCard: () => false, needsHands, raise });
    expect((await restarted.due(owner, [input({ report: decision })], T0 + 200 * MIN))[0]!.line).toContain("Space raised");
    expect(await restarted.due(owner, [input({ report: decision })], T0 + 215 * MIN)).toEqual([]);
    expect(raise).toHaveBeenCalledTimes(2);
    // A card the operator already had for this ask (its raise answers false) is not raised again; Nous still gets the ask.
    const before = createUnansweredWaits({ lastWorkReport: async () => decision, promptedAt: () => -Infinity, nousCard: () => false, needsHands, raise: async () => false });
    expect((await before.due(owner, [input({ report: decision })], T0 + 200 * MIN))[0]!.line).not.toContain("Space raised");
  });

  it("reads a CLI pane's ask behind the turn end that follows it", async () => {
    const turnEnd = { ...blocked, id: "report:2", at: "2026-11-29T19:07:30.000Z", source: "AUTO", status: "TURN_END" } as unknown as PaneReport;
    expect(await waits().due(owner, [input({ report: turnEnd })], T0 + 31 * MIN)).toHaveLength(1);
    const done = { ...blocked, status: "DONE" } as unknown as PaneReport;
    expect(await waits(-Infinity, done).due(owner, [input({ report: turnEnd })], T0 + 31 * MIN)).toEqual([]);
  });

  it("operator 3/12: lists a done answer that ends on a question nobody carried to the operator", async () => {
    const asks = { ...blocked, source: "AUTO", status: "TURN_END", summary: "Report written.", body: "Report written.\nShould I start the EIC proposal for January?" } as unknown as PaneReport;
    // Φ1.5 (operator 19/12): the answer's question is never read; the pane carries it as its own needs-decision report, and that one is listed.
    expect(await waits(-Infinity, null).due(owner, [input({ report: asks })], T0 + 40 * MIN)).toEqual([]);
    const decision = { ...blocked, status: "NEEDS_DECISION", summary: "Should I start the EIC proposal for January?" } as unknown as PaneReport;
    const items = await waits(-Infinity, decision).due(owner, [input({ report: asks })], T0 + 40 * MIN);
    expect(items).toHaveLength(1);
    expect(items[0]!.line).toContain('reported needs decision at 19:07 UTC ("Should I start the EIC proposal for January?")');
    const done = { ...asks, body: "Report written. Nothing was sent." } as unknown as PaneReport;
    expect(await waits(-Infinity, done).due(owner, [input({ report: done })], T0 + 40 * MIN)).toEqual([]);
  });

  it("leaves a pane that was prompted, is working, has its wait recorded, or holds the operator's card", async () => {
    const at = T0 + 40 * MIN;
    expect(await waits(T0 + 5 * MIN).due(owner, [input()], at)).toEqual([]);
    // Operator 4/12 (Bruno/Iris): a prompt that brought no newer report in 90 min never moved the pane.
    expect(await waits(T0 + 5 * MIN).due(owner, [input()], T0 + 96 * MIN)).toHaveLength(1);
    expect(await waits().due(owner, [input({ state: "working" })], at)).toEqual([]);
    const check = (next: number | null): NousPaneCheck => ({ paneId: emma.id, roomId: room.id, checkedAt: new Date(T0 + 10 * MIN).toISOString(), verdict: "WAITING_OPERATOR", note: null,
      nextCheckAt: next === null ? null : new Date(next).toISOString() });
    // Operator 3/12: WAITING_OPERATOR with no card behind it holds nothing (the card check above is what holds); another wait still does.
    expect(await waits().due(owner, [input({ check: check(at + 30 * MIN) })], at)).toHaveLength(1);
    expect(await waits().due(owner, [input({ check: { ...check(at + 30 * MIN), verdict: "WAITING_DATE" } })], at)).toEqual([]);
    // Operator 4/12 (Dino/Iris): a KEEP_OPEN look never hides the operator's ask either.
    expect(await waits().due(owner, [input({ check: { ...check(null), verdict: "KEEP_OPEN" } })], at)).toHaveLength(1);
    // Its look came due and nothing moved: listed again.
    expect(await waits().due(owner, [input({ check: check(at - MIN) })], at)).toHaveLength(1);
    expect(await waits().due(owner, [input({ notifications: [{ id: "notification:1", source: "SECURITY_COPILOT", payload: {} } as SpaceNotification] })], at)).toEqual([]);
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

describe("operator 4/12: a Space-raised ask that ended without the operator's answer settles its pane (Bruno/Iris stayed open)", () => {
  const card = { roomId: "room:a", paneId: "pane:a", payload: { spaceRaisedWait: "2026-12-02T12:57:25.792Z" } };
  it("writes DONE while the ask, or a heartbeat after it, is the pane's newest word", async () => {
    const reports = async () => [{ at: "2026-12-03T10:00:00.000Z", status: "HEARTBEAT" }, { at: card.payload.spaceRaisedWait, status: "TURN_END" }];
    expect(await raisedWaitEnded(card, "resolved by Nous", reports, "2026-12-04T07:08:00.000Z"))
      .toEqual(expect.objectContaining({ paneId: "pane:a", source: "AUTO", status: "DONE", at: "2026-12-04T07:08:00.000Z" }));
  });
  it("leaves a pane that reported since, and a card Space did not raise", async () => {
    expect(await raisedWaitEnded(card, "x", async () => [{ at: "2026-12-03T10:00:00.000Z", status: "FAILED" }])).toBeNull();
    expect(await raisedWaitEnded({ ...card, payload: {} }, "x", async () => [])).toBeNull();
  });
});
