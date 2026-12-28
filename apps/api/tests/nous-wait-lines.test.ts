// Queue item 39 (28/10 10:58 and 11:08 BKK): Alex/Jack's "Interrupted" flickered and its WAITING line reached Nous twice, two turns.
import { describe, expect, it } from "vitest";
import { createWaitLineGate, gaveUpWaitItem, NOUS_WAIT_LINE_REPEAT_MS, roomAgentGaveUp } from "../src/nous/wait-lines.js";
import { itemActed } from "../src/nous/turn-items.js";

describe("WAITING inbox lines", () => {
  it("sends the same pane's same wait once an hour, a changed question or another pane at once", () => {
    let clock = 0;
    const gate = createWaitLineGate(() => clock);
    const interrupted = "Jack is waiting: Interrupted\n\n";
    expect(gate("pane:jack", "WAITING", interrupted)).toBe(true);
    clock += 15_000;
    expect(gate("pane:jack", "WAITING", interrupted)).toBe(false);
    clock += 10 * 60_000;
    expect(gate("pane:jack", "WAITING", interrupted)).toBe(false);
    expect(gate("pane:jack", "WAITING", "Jack is waiting: Question for you\n\nShip it?")).toBe(true);
    expect(gate("pane:jack", "STUCK", interrupted)).toBe(true);
    expect(gate("pane:kate", "WAITING", interrupted)).toBe(true);
    clock += NOUS_WAIT_LINE_REPEAT_MS;
    expect(gate("pane:jack", "WAITING", "Jack is waiting: Question for you\n\nShip it?")).toBe(true);
  });
});

describe("a wait the Room Agent gave up on", () => {
  it("passes the gate after its OPEN line and tells Nous it is now its own (18/12 06:49 Andy)", () => {
    const gate = createWaitLineGate(() => 0);
    const stuck = { kind: "STUCK", status: "OPEN", decision: null as string | null };
    const text = (event: typeof stuck) => `Andy stopped on an API error\nGA4\n${roomAgentGaveUp(event)}`;
    expect(gate("pane:andy", "STUCK", text(stuck))).toBe(true);
    expect(gate("pane:andy", "STUCK", text(stuck))).toBe(false);
    const escalated = { ...stuck, status: "ESCALATED", decision: "Needs you: the pane stopped on an API error 3 times this hour." };
    expect(roomAgentGaveUp(escalated)).toContain("The Room Agent gave up on it (the pane stopped on an API error 3 times this hour.): it is yours now");
    expect(gate("pane:andy", "STUCK", text(escalated))).toBe(true);
    expect(roomAgentGaveUp({ ...escalated, kind: "USAGE_LIMIT" })).toBe("");
    expect(roomAgentGaveUp({ ...escalated, status: "HANDLED" })).toBe("");
  });
});

describe("slice 34: a given-up wait is a turn item", () => {
  it("holds a turn that only reads or verdicts the pane; an act on that pane moves it (16/12 Alex/Bob «…&& date -u», 95 min)", () => {
    const event = { eventId: "room_agent_event:bob", kind: "WAITING", status: "ESCALATED", paneId: "pane:bob", decision: "Needs you: the Room Agent could not find a prompt to answer." };
    const item = gaveUpWaitItem(event, "Alex/Bob", "Room \"Alex\" pane Bob: WAITING — Bob is waiting: Interrupted (…&& date -u)")!;
    expect(item).toMatchObject({ kind: "WAIT", pane: "pane:bob", always: true });
    const act = (name: string, args: Record<string, unknown>) => ({ name, args, ok: true, subjects: [] as string[] });
    expect(itemActed(item, [act("space_read_pane", { room: "Alex", pane: "Bob" }), act("space_pane_checked", { room: "Alex", pane: "Bob", verdict: "BLOCKED" })])).toBe(false);
    expect(itemActed(item, [act("space_send_to_pane", { room: "Alex", pane: "pane:kate", text: "continue" })])).toBe(false);
    expect(itemActed(item, [act("space_send_to_pane", { room: "Alex", pane: "pane:bob", text: "continue" })])).toBe(true);
    expect(itemActed(item, [act("space_answer_pane", { room: "Alex", pane: "Bob", text: "1" })])).toBe(true);
    expect(gaveUpWaitItem({ ...event, status: "OPEN" }, "Alex/Bob", "x")).toBeNull();
    expect(gaveUpWaitItem({ ...event, paneId: null }, "Alex/Bob", "x")).toBeNull();
  });
});
