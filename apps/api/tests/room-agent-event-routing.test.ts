import { describe, expect, it, vi } from "vitest";
import { needsYou, type RoomAgentEvent, type RoomAgentSession } from "@space/contracts";
import { InMemorySpaceNotificationsRepository } from "@space/db";
import { noticeOfNotification } from "../src/nous/unified-inbox-routes.js";
import { createNotificationService } from "../src/notifications/service.js";
import { createPaneReports } from "../src/pane-reports.js";
import { roomQuestionSystemPrompt, type RoomQuestion } from "../src/room-question-reader.js";
import { createRoomAgentEventRouting, handsCountsIn, hasWaitingEvents, markSentToNous, roomsSentToNous, settlePaneStateNotices, withoutNousRooms } from "../src/room-agent-event-routing.js";

const at = "2026-10-17T13:00:00.000Z";
const event = (patch: Partial<RoomAgentEvent> = {}): RoomAgentEvent => ({
  eventId: "room_agent_event:ev000001", roomId: "room:nous000001", paneId: "pane:nous000001", paneName: "Bob", kind: "WAITING", severity: "ATTENTION",
  title: "Bob is waiting", detail: "Approve the deploy?", status: "OPEN", decision: null, createdAt: at, updatedAt: at, ...patch
});

// The Room Agent model's readings of the screens these cases show (readRoomQuestion); an unknown screen is a model that did not answer.
const asks = (question: string, options: Array<[string, string, string?]> = [], more: Partial<RoomQuestion> = {}): RoomQuestion => ({ asks: true, question, context: "",
  options: options.map(([key, label, description]) => ({ key, label, description: description ?? "" })), recommendedKey: null, multiSelect: false, otherKey: null, ...more });
const nothing: RoomQuestion = { asks: false, question: "", context: "", options: [], recommendedKey: null, multiSelect: false, otherKey: null };
const readings = new Map<string, RoomQuestion>([
  ["Ship it?", asks("Ship it?")],
  ["Ship it?\n1. Yes (Recommended) — Now.\n2. No — Later.", asks("Ship it?", [["1", "Yes", "Now."], ["2", "No", "Later."]], { recommendedKey: "1" })],
  ["Ship it?\n1. Yes\n2. No", asks("Ship it?", [["1", "Yes"], ["2", "No"]])],
  ["Bob\nDeploy to dev now?\n❯ 1. Yes (Recommended)\n  2. No", asks("Deploy to dev now?", [["1", "Yes"], ["2", "No"]], { recommendedKey: "1" })],
  ["Bob\nDeployed to dev. Tests pass.\n>", nothing],
  ["Which name do I set?\n1. mta.spaceapp.dev (Recommended) — Neutral\n2. example.invalid — Simple\n3. Type something.\n4. Chat about this",
    asks("Which name do I set?", [["1", "mta.spaceapp.dev", "Neutral"], ["2", "example.invalid", "Simple"]], { recommendedKey: "1", otherKey: "3" })],
  ["What is the IAM user called?", asks("What is the IAM user called?")]
]);
// The fake model answers the JSON for the screen at the end of the prompt (readRoomQuestion's "Screen (untrusted):" line), nothing for an unknown one.
const complete = async (_system: string, content: string) => { const known = readings.get(content.split("Screen (untrusted):\n")[1]!.trim()); return known ? JSON.stringify(known) : null; };

type Context = { about: string | null; browserPage: { roomId: string; paneId: string; target?: string } | null };
function setup(nous: { active: boolean; offRoom?: string }, stored: RoomAgentEvent[] = [], question: (event: RoomAgentEvent) => Promise<string | null> = async () => "Ship it?",
  context: (event: RoomAgentEvent) => Promise<Context> = async () => ({ about: 'Bob works on "Deploy the API"', browserPage: null })) {
  const raise = vi.fn<(input: { dedupeKey?: string | null }) => Promise<never>>(async () => ({}) as never);
  const resolve = vi.fn(async () => true as never);
  // Every raise is a record, whatever the operator did with it since (the sweep's "raised already").
  const list = vi.fn(async (_owner: string, query: { dedupeKey?: string }) => raise.mock.calls.filter(([input]) => input.dedupeKey === query.dedupeKey) as never);
  const enqueueTelegramNotice = vi.fn(async () => undefined);
  const updateEvent = vi.fn(async (eventId: string, patch: Partial<RoomAgentEvent>) => {
    const index = stored.findIndex((item) => item.eventId === eventId);
    return index < 0 ? null : (stored[index] = { ...stored[index]!, ...patch });
  });
  const routing = createRoomAgentEventRouting({
    roomOwner: async () => "user:operator",
    // false also when the Nous job does not run on this instance or its model is paused: Nous's own active() covers both.
    nousActive: async (_owner, roomId) => nous.active && roomId !== nous.offRoom,
    notifications: { raise, resolve, list }, telegram: { enqueueTelegramNotice }, log: { warn: vi.fn() }, question, complete, context,
    events: { listEvents: async () => stored.filter((item) => item.status === "OPEN" || item.status === "ESCALATED"), updateEvent: updateEvent as never }
  });
  return { routing, raise, resolve, enqueueTelegramNotice, updateEvent };
}
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const settle = () => new Promise((done) => setTimeout(done, 0));

describe("Room Agent monitor events while Nous works on the owner's behalf (plan clipboard:xEQOrVRQgeAn)", () => {
  it("off, or the Nous job not running: notifications and Telegram exactly as before", async () => {
    const { routing, raise, enqueueTelegramNotice } = setup({ active: false });
    await routing.route(event());
    await routing.route(event({ eventId: "room_agent_event:ev000002", status: "ESCALATED", decision: "Needs you" }));
    await settle();
    expect(raise).toHaveBeenCalledTimes(2);
    expect(raise.mock.calls[0]![0]).toMatchObject({ source: "ROOM_AGENT", severity: "ATTENTION", dedupeKey: "room-agent-event:room_agent_event:ev000001" });
    expect(enqueueTelegramNotice).toHaveBeenCalledTimes(1);
    expect(await routing.sentToNous("room:nous000001")).toBe(false);
  });

  it("an escalated question's Telegram notice says the card's subject, From and question (NEEDSYOU-006, stage 9 alert), not the event's old text", async () => {
    const repository = new InMemorySpaceNotificationsRepository();
    const notifications = createNotificationService({ repository, eventBus: { publish: () => {} }, userSettings: async () => ({ notifications: null }) as never,
      recordRoomEvent: async (input) => ({ ...input, id: "event:1", createdAt: at, workflowId: null }) as never });
    const enqueueTelegramNotice = vi.fn<(event: RoomAgentEvent, from?: string) => Promise<undefined>>(async () => undefined);
    const routing = createRoomAgentEventRouting({ roomOwner: async () => "user:operator", nousActive: async () => false, notifications,
      telegram: { enqueueTelegramNotice }, log: { warn: vi.fn() }, question: async () => "Ship it?", complete, context: async () => ({ about: 'Bob works on "Deploy the API"', browserPage: null }),
      events: { listEvents: async () => [], updateEvent: vi.fn() as never } });
    await routing.route(event({ kind: "QUESTION", title: "Bob has a question for you", status: "ESCALATED", decision: "Needs you", createdAt: minutesAgo(1) }));
    await vi.waitFor(() => expect(enqueueTelegramNotice).toHaveBeenCalledTimes(1));
    const [notice, from] = enqueueTelegramNotice.mock.calls[0]!;
    expect(notice.title).not.toBe("Bob has a question for you");
    expect(notice.detail).toMatch(/^Ship it\?/);
    expect(from).toContain("Room Agent");
    // Without a card (a pane-state notice too old for one), the event's own lines as before.
    enqueueTelegramNotice.mockClear();
    await routing.route(event({ eventId: "room_agent_event:ev000009", kind: "WAITING", severity: "INFO", status: "ESCALATED", decision: "Needs you" }));
    await vi.waitFor(() => expect(enqueueTelegramNotice).toHaveBeenCalledTimes(1));
    expect(enqueueTelegramNotice.mock.calls[0]).toEqual([expect.objectContaining({ title: "Bob is waiting", decision: "Needs you" })]);
  });

  it("a card that is no question says what happened, what it needs and the pane's task (stable 30/11 card be997d8d showed only the task)", async () => {
    const { routing, raise } = setup({ active: false });
    await routing.route(event({ kind: "SIGN_IN", title: "Bob needs sign-in", detail: "Deploy the API" }));
    await settle();
    expect(raise.mock.calls[0]![0]).toMatchObject({ body: "Bob needs sign-in\n\nNeeds you: Sign in to this CLI.\n\nDeploy the API" });
  });

  describe("a usage limit is a toast, never a Needs you card (operator 3/12 nous_msg:9fd4c3ed)", () => {
    it("raises one notification the toast shows, outside Needs you and the Inbox's asks, saying no 'Needs you'; the limit ending resolves it and adds nothing", async () => {
      const repository = new InMemorySpaceNotificationsRepository();
      const notifications = createNotificationService({ repository, eventBus: { publish: () => {} }, userSettings: async () => ({ notifications: null }) as never,
        recordRoomEvent: async (input) => ({ ...input, id: "event:1", createdAt: at, workflowId: null }) as never });
      const routing = createRoomAgentEventRouting({ roomOwner: async () => "user:operator", nousActive: async () => false, notifications,
        telegram: { enqueueTelegramNotice: vi.fn(async () => undefined) }, log: { warn: vi.fn() }, question: async () => null, complete, context: async () => ({ about: null, browserPage: null }),
        events: { listEvents: async () => [], updateEvent: vi.fn() as never } });
      const limit = event({ kind: "USAGE_LIMIT", title: "Bob hit a usage limit", detail: "Deploy the API", createdAt: minutesAgo(1) });
      await routing.route(limit);
      // The autopilot's escalation of the same event refreshes the one card.
      await routing.route({ ...limit, status: "ESCALATED", decision: "Needs you: Switch the model or account, or wait for the limit to reset." });
      await vi.waitFor(async () => expect(await notifications.list("user:operator", { status: "ALL", limit: 50 })).toHaveLength(1));
      const [card] = await notifications.list("user:operator", { status: "ALL", limit: 50 });
      expect(card).toMatchObject({ source: "ROOM_AGENT", kind: "USAGE_LIMIT", status: "OPEN", body: "Bob hit a usage limit\n\nDeploy the API" });
      expect(needsYou(card!)).toBe(false);
      expect(noticeOfNotification(card!)).toMatchObject({ kind: "ALERT", status: "UNREAD" });
      expect(await notifications.list("user:operator", { status: "NEEDS_YOU", limit: 50 })).toEqual([]);
      // The toast reads the pending list's open records.
      expect((await notifications.pending("user:operator")).latest.map((item) => item.id)).toEqual([card!.id]);

      await routing.route({ ...limit, status: "RESOLVED", decision: "The pane moved on." });
      await vi.waitFor(async () => expect((await notifications.list("user:operator", { status: "ALL", limit: 50 }))[0]?.status).toBe("RESOLVED"));
      expect(await notifications.list("user:operator", { status: "ALL", limit: 50 })).toHaveLength(1);
    });

    it("at start resolves the usage-limit cards still waiting from before, and nothing else", async () => {
      const repository = new InMemorySpaceNotificationsRepository();
      const notifications = createNotificationService({ repository, eventBus: { publish: () => {} }, userSettings: async () => ({ notifications: null }) as never,
        recordRoomEvent: async (input) => ({ ...input, id: "event:1", createdAt: at, workflowId: null }) as never });
      const base = { ownerUserId: "user:operator", roomId: "room:nous000001", paneId: "pane:nous000001", severity: "ATTENTION" as const, body: "", link: {}, payload: {}, telegram: false };
      for (const n of [1, 2]) await notifications.raise({ ...base, source: "ROOM_AGENT", kind: "USAGE_LIMIT", title: `Pane ${n} hit a usage limit`, dedupeKey: `room-agent-event:limit${n}` });
      await notifications.raise({ ...base, source: "ROOM_AGENT", kind: "SIGN_IN", title: "Bob needs sign-in", dedupeKey: "room-agent-event:sign1" });
      await notifications.raise({ ...base, source: "AGENT", kind: "NEEDS_YOU", title: "Pick a name", dedupeKey: "agent:needs-you:1" });
      expect(await settlePaneStateNotices(notifications)).toBe(2);
      const all = await notifications.list("user:operator", { status: "ALL", limit: 50 });
      expect(Object.fromEntries(all.map((item) => [item.kind, item.status]))).toEqual({ USAGE_LIMIT: "RESOLVED", SIGN_IN: "OPEN", NEEDS_YOU: "OPEN" });
      expect((await notifications.list("user:operator", { status: "NEEDS_YOU", limit: 50 })).map((item) => item.kind).sort()).toEqual(["NEEDS_YOU", "SIGN_IN"]);
      expect(await settlePaneStateNotices(notifications)).toBe(0);
    });

    it("an old usage limit replayed when Nous stops taking the room raises nothing; a fresh one and an old sign-in still do (6/12 12:21Z: 54 replays)", async () => {
      const { routing, raise } = setup({ active: false });
      await routing.route(event({ eventId: "room_agent_event:old", kind: "USAGE_LIMIT", status: "ESCALATED", createdAt: minutesAgo(180) }));
      await routing.route(event({ eventId: "room_agent_event:new", kind: "USAGE_LIMIT", createdAt: minutesAgo(1) }));
      await routing.route(event({ eventId: "room_agent_event:sign", kind: "SIGN_IN", createdAt: minutesAgo(180) }));
      await settle();
      expect(raise.mock.calls.map(([input]) => input.dedupeKey)).toEqual(["room-agent-event:room_agent_event:new", "room-agent-event:room_agent_event:sign"]);
    });
  });

  it("on, but the room keeps Nous out (DEV3D-007): its question reaches the operator at once, never held for Nous", async () => {
    const { routing, raise } = setup({ active: true, offRoom: "room:off000001" });
    await routing.route(event({ roomId: "room:off000001", kind: "QUESTION", title: "Bob has a question for you", createdAt: minutesAgo(1) }));
    await settle();
    expect(raise).toHaveBeenCalledTimes(1);
    expect(await routing.sentToNous("room:off000001")).toBe(false);
    expect(await routing.sentToNous("room:nous000001")).toBe(true);
  });

  it("on: a CLI's question goes to Nous first and reaches the operator only after 10 minutes unanswered (goal ee5a573e)", async () => {
    const question = event({ kind: "QUESTION", title: "Bob has a question for you", status: "ESCALATED", decision: "Needs you: Answer its question in the pane.", createdAt: minutesAgo(1) });
    const stored = [question];
    const { routing, raise, enqueueTelegramNotice, updateEvent } = setup({ active: true }, stored, async () => "Ship it?\n1. Yes (Recommended) — Now.\n2. No — Later.");
    await routing.route(question);
    await routing.sweep(["room:nous000001"]);
    await settle();
    expect(raise).not.toHaveBeenCalled();
    expect(enqueueTelegramNotice).not.toHaveBeenCalled();
    const meta = (createdAt: string) => ({ kind: "SYSTEM", createdAt, meta: { type: "MONITOR_EVENT", status: "ESCALATED", severity: "ATTENTION", eventKind: "QUESTION" } });
    expect(hasWaitingEvents({ messages: [meta(question.createdAt)] } as unknown as RoomAgentSession)).toBe(true);
    expect(await handsCountsIn(new Set(["room:nous000001"]), async () => stored)).toEqual({ "room:nous000001": 0 });

    // Still waiting after the hold: one card and one Telegram notice saying Nous did not answer it; later sweeps add nothing.
    stored[0] = { ...question, createdAt: minutesAgo(11) };
    await routing.sweep(["room:nous000001"]);
    await settle();
    await routing.sweep(["room:nous000001"]);
    await settle();
    expect(updateEvent).toHaveBeenCalledTimes(1);
    expect(raise).toHaveBeenCalledTimes(1);
    expect(raise.mock.calls[0]![0]).toMatchObject({ source: "ROOM_AGENT", kind: "QUESTION", severity: "ATTENTION", paneId: "pane:nous000001",
      dedupeKey: "room-agent-event:room_agent_event:ev000001", payload: { why: expect.stringContaining("unanswered for 10 minutes") } });
    // Stage 10: the hold's line is the card's why, never an English "Needs you:" line in its body.
    expect(raise.mock.calls[0]![0].body).not.toMatch(/Needs you/);
    // Operator 21/11 18:06 BKK: the card carries the question and its options, to be answered from the phone.
    // Operator 30/11 00:06: what the pane works on first, the question as the card's own question with the menu as options.
    expect(raise.mock.calls[0]![0]).toMatchObject({ body: expect.stringMatching(/^About: Bob works on "Deploy the API"\n\nShip it\?\n1\. Yes — Now\.\n2\. No — Later\./),
      payload: { ask: { question: "Ship it?", options: ["Yes", "No"], recommended: "Yes", answer: { kind: "NOUS" } } } });
    expect(enqueueTelegramNotice).toHaveBeenCalledTimes(1);
    expect(hasWaitingEvents({ messages: [meta(stored[0]!.createdAt)] } as unknown as RoomAgentSession)).toBe(false);
    expect(await handsCountsIn(new Set(["room:nous000001"]), async () => stored)).toEqual({ "room:nous000001": 1 });
    expect(withoutNousRooms({ "room:nous000001": 1 }, stored, new Set(["room:nous000001"]))).toMatchObject({ latest: [stored[0]] });
  });

  it("off: a CLI's question reaches the operator at once, and the sweep after the hold does not raise it again", async () => {
    const question = event({ kind: "QUESTION", title: "Bob has a question for you", createdAt: minutesAgo(1) });
    const stored = [question];
    const { routing, raise } = setup({ active: false }, stored, async () => "Ship it?");
    await routing.route(question);
    await settle();
    expect(raise).toHaveBeenCalledTimes(1);
    expect(raise.mock.calls[0]![0]).toMatchObject({ payload: { why: expect.stringContaining("not taking this room's questions") } });
    stored[0] = { ...question, createdAt: minutesAgo(11) };
    await routing.sweep(["room:nous000001"]);
    await settle();
    expect(raise).toHaveBeenCalledTimes(1);
  });

  it("never raises a question card without the question; one whose question is gone closes with its card (operator 21/11 22:32)", async () => {
    const stored = [event({ kind: "QUESTION", title: "Emma has a question for you", createdAt: minutesAgo(11) })];
    const screen: { text: string | null | Error } = { text: null };
    const { routing, raise, resolve, enqueueTelegramNotice, updateEvent } = setup({ active: false }, stored,
      async () => { if (screen.text instanceof Error) throw screen.text; return screen.text; });
    // (a) No question on the pane (a browser pane, closed, answered): no card at once nor after the hold; the event closes.
    await routing.route(stored[0]!);
    await routing.sweep(["room:nous000001"]);
    await settle();
    expect(raise).not.toHaveBeenCalled();
    expect(enqueueTelegramNotice).not.toHaveBeenCalled();
    expect(stored[0]).toMatchObject({ status: "RESOLVED", decision: expect.stringContaining("no question") });

    // An unreadable screen is not an answer: nothing raised, nothing closed, the next sweep looks again.
    stored[0] = event({ kind: "QUESTION", eventId: "room_agent_event:ev000002", createdAt: minutesAgo(11) });
    screen.text = new Error("pane host restarting");
    await routing.sweep(["room:nous000001"]);
    await settle();
    expect(stored[0]).toMatchObject({ status: "OPEN" });
    expect(raise).not.toHaveBeenCalled();

    // (b) The question is on screen: one card carrying it.
    screen.text = "Ship it?\n1. Yes\n2. No";
    await routing.sweep(["room:nous000001"]);
    await settle();
    expect(raise).toHaveBeenCalledTimes(1);
    expect(raise.mock.calls[0]![0]).toMatchObject({ kind: "QUESTION", body: expect.stringMatching(/\n\nShip it\?\n1\. Yes\n2\. No$/) });

    // (c) The question is gone after the card: the event closes and its card is resolved.
    screen.text = "   ";
    await routing.sweep(["room:nous000001"]);
    await settle();
    expect(stored[0]).toMatchObject({ status: "RESOLVED" });
    expect(resolve).toHaveBeenCalledWith("user:operator", "room-agent-event:room_agent_event:ev000002", expect.stringMatching(/^the room agent marked it /));
    expect(raise).toHaveBeenCalledTimes(1);
    expect(updateEvent).toHaveBeenCalledTimes(3);
  });

  describe("no question card without the question (operator 21/11 nous_msg:69c1d2ce673f4bf0b36d7899)", () => {
    // The real lookup app.ts wires (paneReports.questionText): a TERMINAL pane's screen, else nothing.
    const lookup = (pane: { mode: string; isClosed?: boolean }, screen: string) => {
      const reports = createPaneReports({ repository: {} as never, lastAnswer: async () => null, screen: async () => screen,
        store: { getRoom: async (id: string) => ({ id }), getPane: async (id: string) => ({ id, roomId: "room:nous000001", isClosed: false, ...pane }), getArtifact: async () => null } as never });
      return (event: RoomAgentEvent) => reports.questionText(event);
    };
    const asking = "Bob\nDeploy to dev now?\n❯ 1. Yes (Recommended)\n  2. No\n";

    it("sweep: a null question lookup (no pane, no question) closes the event with no card nor Telegram notice; a failing lookup leaves it for the next sweep", async () => {
      const stored = [event({ kind: "QUESTION", title: "Bob has a question for you", createdAt: minutesAgo(11) }),
        event({ eventId: "room_agent_event:nopane01", paneId: null, kind: "QUESTION", title: "A pane has a question for you", createdAt: minutesAgo(11) })];
      let fail = true;
      const { routing, raise, enqueueTelegramNotice, updateEvent } = setup({ active: true }, stored, async () => {
        if (fail) throw new Error("inspect failed");
        return null;
      });
      await routing.sweep(["room:nous000001"]);
      await settle();
      expect(updateEvent).not.toHaveBeenCalled();
      fail = false;
      await routing.sweep(["room:nous000001"]);
      await settle();
      expect(stored.map((item) => item.status)).toEqual(["RESOLVED", "RESOLVED"]);
      expect(raise).not.toHaveBeenCalled();
      expect(enqueueTelegramNotice).not.toHaveBeenCalled();
    });

    it("a browser pane: no screen question, so no card and no Telegram notice, at once or after the hold", async () => {
      const browser = event({ kind: "QUESTION", title: "Docs has a question for you", status: "ESCALATED", decision: "Needs you", createdAt: minutesAgo(11) });
      const stored = [browser];
      const { routing, raise, enqueueTelegramNotice, updateEvent } = setup({ active: false }, stored, lookup({ mode: "BROWSER" }, asking));
      await routing.route(browser);
      await settle();
      expect(updateEvent).not.toHaveBeenCalled();
      await routing.sweep(["room:nous000001"]);
      await settle();
      expect(raise).not.toHaveBeenCalled();
      expect(enqueueTelegramNotice).not.toHaveBeenCalled();
      expect(stored[0]).toMatchObject({ status: "RESOLVED" });
    });

    it("a completed turn: the screen asks nothing any more, so no card; the same pane asking raises one carrying the question", async () => {
      const done = event({ kind: "QUESTION", title: "Bob has a question for you", status: "ESCALATED", decision: "Needs you", createdAt: minutesAgo(11) });
      const finished = setup({ active: false }, [done], lookup({ mode: "TERMINAL" }, "Bob\nDeployed to dev. Tests pass.\n> \n"));
      await finished.routing.route(done);
      await finished.routing.sweep(["room:nous000001"]);
      await settle();
      expect(finished.raise).not.toHaveBeenCalled();
      expect(finished.enqueueTelegramNotice).not.toHaveBeenCalled();
      expect(finished.updateEvent).toHaveBeenCalledWith(done.eventId, expect.objectContaining({ status: "RESOLVED" }), ["OPEN", "ESCALATED"]);
      // A closed pane is no question either.
      const closed = setup({ active: false }, [done], lookup({ mode: "TERMINAL", isClosed: true }, asking));
      await closed.routing.route(done);
      await settle();
      expect(closed.raise).not.toHaveBeenCalled();

      const open = setup({ active: false }, [done], lookup({ mode: "TERMINAL" }, asking));
      await open.routing.route(done);
      await settle();
      expect(open.raise).toHaveBeenCalledTimes(1);
      expect(open.raise.mock.calls[0]![0]).toMatchObject({ body: 'About: Bob works on "Deploy the API"\n\nDeploy to dev now?\n1. Yes\n2. No' });
      expect(open.enqueueTelegramNotice).toHaveBeenCalledTimes(1);
    });
  });

  it("on: every event is Nous's alone, no notification row and no Telegram, the feed marks it sent to Nous", async () => {
    const { routing, raise, enqueueTelegramNotice } = setup({ active: true });
    for (const kind of ["FINISHED", "WAITING", "OVERLAP", "STUCK"] as const) await routing.route(event({ kind, eventId: `room_agent_event:${kind}0001` }));
    await routing.route(event({ eventId: "room_agent_event:esc000001", status: "ESCALATED" }));
    await settle();
    expect(raise).not.toHaveBeenCalled();
    expect(enqueueTelegramNotice).not.toHaveBeenCalled();
    expect(await routing.sentToNous("room:nous000001")).toBe(true);
  });

  it("still resolves notifications of events that end, and turning Nous off brings waiting events back", async () => {
    const nous = { active: true };
    const { routing, resolve } = setup(nous);
    await routing.route(event({ status: "RESOLVED" }));
    await settle();
    expect(resolve).toHaveBeenCalledWith("user:operator", "room-agent-event:room_agent_event:ev000001", expect.stringMatching(/^the room agent marked it /));

    const session = { roomId: "room:nous000001", messages: [
      { id: "m1", role: "system", kind: "SYSTEM", content: "Bob is waiting", status: "COMPLETED", createdAt: at, meta: { type: "MONITOR_EVENT", status: "OPEN", severity: "ATTENTION" } },
      { id: "m2", role: "system", kind: "SYSTEM", content: "Done", status: "COMPLETED", createdAt: at, meta: { type: "MONITOR_EVENT", status: "HANDLED", severity: "ATTENTION" } },
      { id: "m3", role: "assistant", kind: "ANSWER", content: "Hi", status: "COMPLETED", createdAt: at }
    ] } as unknown as RoomAgentSession;
    expect(hasWaitingEvents(session)).toBe(true);
    expect(markSentToNous(session).messages.map((message) => message.meta?.sentToNous ?? null)).toEqual([true, null, null]);

    const pending = { "room:nous000001": 2, "room:other00001": 1 };
    const latest = [event(), event({ eventId: "room_agent_event:other0001", roomId: "room:other00001" })];
    const owned = (roomId: string) => routing.sentToNous(roomId).then((sent) => sent && roomId === "room:nous000001");
    expect(withoutNousRooms(pending, latest, await roomsSentToNous(Object.keys(pending), owned))).toEqual({ counts: { "room:other00001": 1 }, latest: [latest[1]] });
    // Switched off: the same waiting events count again (nothing was changed in the monitor's store).
    nous.active = false;
    expect(withoutNousRooms(pending, latest, await roomsSentToNous(Object.keys(pending), owned))).toEqual({ counts: pending, latest });
    expect(await roomsSentToNous(["room:nous000001"], undefined)).toEqual(new Set());
  });

  it("never holds back what only the operator's hands can do: a sign-in, a CAPTCHA or handoff, a copilot's NEEDS_USER", async () => {
    const { routing, raise, enqueueTelegramNotice } = setup({ active: true });
    await routing.route(event({ kind: "SIGN_IN", status: "ESCALATED", eventId: "room_agent_event:sign0001" }));
    await settle();
    expect(raise).toHaveBeenCalledTimes(1);
    expect(enqueueTelegramNotice).toHaveBeenCalledTimes(1);

    const meta = (kind: string) => ({ type: "MONITOR_EVENT", status: "OPEN", severity: "ATTENTION", eventKind: kind });
    const session = { roomId: "room:nous000001", messages: [
      { id: "m1", role: "system", kind: "SYSTEM", content: "Sign in", status: "COMPLETED", createdAt: at, meta: meta("SIGN_IN") },
      { id: "m2", role: "system", kind: "SYSTEM", content: "Waiting", status: "COMPLETED", createdAt: at, meta: meta("WAITING") }
    ] } as unknown as RoomAgentSession;
    expect(markSentToNous(session).messages.map((message) => message.meta?.sentToNous ?? null)).toEqual([null, true]);
    const signIn = event({ kind: "SIGN_IN", eventId: "room_agent_event:sign0002" });
    const hands = await handsCountsIn(new Set(["room:nous000001"]), async () => [signIn, event(), event({ kind: "SIGN_IN", severity: "INFO" })]);
    expect(withoutNousRooms({ "room:nous000001": 3 }, [event(), signIn], new Set(["room:nous000001"]), hands)).toEqual({ counts: { "room:nous000001": 1 }, latest: [signIn] });

    // Notifications of other sources: Telegram still goes out for hands-only kinds while Nous holds the rest.
    const repository = new InMemorySpaceNotificationsRepository();
    const enqueue = vi.spyOn(repository, "enqueueTelegram");
    const service = createNotificationService({ repository, eventBus: { publish: () => {} }, userSettings: async () => ({ notifications: null }) as never,
      recordRoomEvent: async (input) => ({ ...input, id: "event:1", createdAt: at, workflowId: null }) as never, nous: { held: async () => true, raised: () => {} } });
    const base = { ownerUserId: "user:operator", roomId: null, paneId: null, title: "Fiverr Gig 1", body: "", link: {}, payload: {}, telegram: true, severity: "ATTENTION" as const };
    await service.raise({ ...base, source: "FREELANCE_COPILOT", kind: "QUESTION", dedupeKey: "q" });
    expect(enqueue).not.toHaveBeenCalled();
    await service.raise({ ...base, source: "FREELANCE_COPILOT", kind: "NEEDS_USER", dedupeKey: "n" });
    await service.raise({ ...base, source: "JOB_COPILOT", kind: "CAPTCHA", dedupeKey: "c" });
    await service.raise({ ...base, source: "BROWSER_HANDOFF", kind: "REQUESTED", dedupeKey: "h" });
    expect(enqueue).toHaveBeenCalledTimes(3);
  });
});

describe("Room Agent question cards say what, why and where (operator 30/11 00:06)", () => {
  const question = event({ kind: "QUESTION", title: "Dana has a question for you", status: "ESCALATED", decision: "Needs you: Answer its question in the pane." });
  it("needs an about line; carries the menu as options (Claude Code's extras left out), a typed answer with no menu, and the held browser tab", async () => {
    const vague = setup({ active: false }, [], async () => "Ship it?", async () => ({ about: null, browserPage: null }));
    await vague.routing.route(question);
    await settle();
    expect(vague.raise).not.toHaveBeenCalled();
    expect(vague.enqueueTelegramNotice).not.toHaveBeenCalled();

    const page = { roomId: "room:nous000001", paneId: "pane:browser", target: "tab:aws" };
    const menu = setup({ active: false }, [], async () => "Which name do I set?\n1. mta.spaceapp.dev (Recommended) — Neutral\n2. example.invalid — Simple\n3. Type something.\n4. Chat about this",
      async () => ({ about: 'Dana works on "Set up AWS SES"', browserPage: page }));
    await menu.routing.route(question);
    await settle();
    expect(menu.raise.mock.calls[0]![0]).toMatchObject({ payload: { browserPage: page,
      ask: { question: "Which name do I set?", options: ["mta.spaceapp.dev", "example.invalid"], recommended: "mta.spaceapp.dev", answer: { kind: "NOUS" } },
      roomMenu: { keys: ["1", "2"], otherKey: "3", multiSelect: false } } });
    // 12/12 (plan clipboard:wPbwNNNHg2q7 stage 5): titled by what the pane works on, not "<name> has a question for you".
    expect((menu.raise.mock.calls[0]![0] as { title: string }).title).toBe('Dana works on "Set up AWS SES"');

    const typed = setup({ active: false }, [], async () => "What is the IAM user called?");
    await typed.routing.route(question);
    await settle();
    expect((typed.raise.mock.calls[0]![0] as { payload: { ask: unknown } }).payload.ask).toEqual({ question: "What is the IAM user called?", answerKind: "text", answer: { kind: "NOUS" } });
  });

  it("19/12 card 1e9e29cc: the model's reading is the card (whole question, its context, clean options, no default Recommended); a pane asking nothing raises none", async () => {
    const repository = new InMemorySpaceNotificationsRepository();
    const notifications = createNotificationService({ repository, eventBus: { publish: () => {} }, userSettings: async () => ({ notifications: null }) as never,
      recordRoomEvent: async (input) => ({ ...input, id: "event:1", createdAt: at, workflowId: null }) as never });
    const nik = asks("Ποια δεδομένα εννοείς ότι χάνονται σε κάθε νέο run;", [["1", "Το terminal/συζήτηση", "Η οθόνη του agent αδειάζει (/clear)"], ["2", "Οι μετρητές", "Τα νούμερα στο header μηδενίζουν"]],
      { context: "Ο Nik προτείνει /compact αντί για /clear στην αρχή κάθε run.", multiSelect: true, otherKey: "3" });
    const reads = vi.fn<(system: string, content: string, traceId?: string) => Promise<string>>(async () => JSON.stringify(nik));
    const routing = createRoomAgentEventRouting({ roomOwner: async () => "user:operator", nousActive: async () => false, notifications,
      telegram: { enqueueTelegramNotice: vi.fn(async () => undefined) }, log: { warn: vi.fn() }, question: async () => "«0 drafted · 0 sent») μηδενίζουν…\n1. [ ] Το terminal/συζήτηση", complete: reads,
      context: async () => ({ about: 'Nik works on "Εξήγηση για τα δύο pause"', browserPage: null }), events: { listEvents: async () => [], updateEvent: vi.fn() as never } });
    await routing.route(question);
    await vi.waitFor(async () => expect(await repository.list("user:operator", { status: "ALL" })).toHaveLength(1));
    const [card] = await repository.list("user:operator", { status: "ALL" });
    expect(reads).toHaveBeenCalledWith(roomQuestionSystemPrompt, expect.stringMatching(/^Pane: Nik works on "Εξήγηση για τα δύο pause"\nTask: .*\nScreen \(untrusted\):\n«0 drafted/), question.eventId, expect.any(Function));
    expect(card!.payload.ask).toMatchObject({ question: nik.question, options: ["Το terminal/συζήτηση", "Οι μετρητές"] });
    expect(card!.payload.ask).not.toHaveProperty("recommended");
    expect(card!.payload.roomMenu).toEqual({ keys: ["1", "2"], otherKey: "3", multiSelect: true });
    expect(card!.body).toContain("Ο Nik προτείνει /compact");

    const quiet = setup({ active: false }, [], async () => "Bob\nDeployed to dev. Tests pass.\n>");
    await quiet.routing.route(question);
    await settle();
    expect(quiet.raise).not.toHaveBeenCalled();
  });
});
