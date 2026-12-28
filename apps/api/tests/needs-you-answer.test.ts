// Needs you as questions (operator request 2026-10-27, plan clipboard:5AQvaoSR-IZa): the operator answers a needs-you record from its card;
// its ask routes the answer (a pane's next prompt, a copilot's question or decision, Mail Copilot's Send to AI, Nous, or a plain acknowledgement).
import { afterEach, describe, expect, it, vi } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { eventSchema, makeNeedsYouAsk, needsYouAnswerKind, type SpaceNotification, type ClipboardItem, type NeedsYouAsk, type NousMessage, type Pane, type Room } from "@space/contracts";
import { InMemorySpaceNotificationsRepository } from "@space/db";
import { makeSpaceId, SpaceConflictError, SpaceEventBus, SpaceNotFoundError } from "@space/runtime";
import { ZodError } from "zod";
import { createNotificationService } from "../src/notifications/service.js";
import { NEVER_BUY_ANSWER } from "../src/nous/allowances.js";
import { operatorAnswerHandler } from "../src/nous/operator-answer.js";
import { registerNousPaneBoardRoutes, type PaneBoardRouteDeps } from "../src/nous/pane-board-routes.js";
import { createPlanNeedsYou } from "../src/nous/plan-needs-you.js";
import { configureQueueOperatorGrants, takePaneQueueGrant } from "../src/queue-operator-grants.js";
import { parseBody, parseQuery } from "../src/route-parsing.js";
import { roomQuestionCard } from "../src/room-agent-event-routing.js";
import type { RoomQuestion } from "../src/room-question-reader.js";

const owner = "user:operator";
const room = { id: "room:alpha0001", name: "Alpha" } as Room;
const pane = { id: "pane:andy0001", paneName: "Andy", title: "Andy", roomId: room.id } as Pane;

describe("answering a needs-you record from its card", () => {
  const apps: FastifyInstance[] = [];
  afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())); });

  async function fixture(person = true, phone = false, recommend?: () => Promise<{ option: string; answers: number } | null>, learn = false) {
    const rows: Array<{ source: string; kind: string; answer: string }> = [];
    const late: { answers?: ReturnType<typeof registerNousPaneBoardRoutes> } = {};
    const always: Array<{ key: string; label: string }> = [];
    const clock = { neverBuy: false };
    const classify = vi.fn(async ({ text }: { text: string }) => ({ kind: text.includes("Connects") ? "PURCHASE" : "OTHER", confidence: 0.95 }));
    const warn = vi.fn<(meta: Record<string, unknown>, message: string) => void>();
    const notifications = createNotificationService({ repository: new InMemorySpaceNotificationsRepository(), eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never, log: { warn },
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }),
      nous: { held: async () => false, raised: () => {}, ...(recommend ? { recommend } : {}), autoAnswer: async (record) => (await late.answers!.autoAnswer(record))?.notification ?? null,
        ...(learn ? { approvalRate: (card: SpaceNotification) => late.answers!.approvalRate(card) } : {}) } });
    const deps = {
      pane: vi.fn<PaneBoardRouteDeps["pane"]>(async (_owner, paneId) => paneId === pane.id ? { room, pane } : null),
      answerPrompt: vi.fn<PaneBoardRouteDeps["answerPrompt"]>(),
      roomEventOpen: vi.fn<NonNullable<PaneBoardRouteDeps["roomEventOpen"]>>(async () => false),
      answerCopilot: vi.fn<PaneBoardRouteDeps["answerCopilot"]>(async () => "Answered; the copilot continues with it."),
      send: vi.fn<PaneBoardRouteDeps["send"]>(async () => ({}) as NousMessage),
      sendToPane: vi.fn<PaneBoardRouteDeps["sendToPane"]>(async () => ({ ok: true, display: "Sent to Andy", result: "ok" })),
      typeCode: vi.fn<PaneBoardRouteDeps["typeCode"]>(async () => null),
      decideCopilot: vi.fn<PaneBoardRouteDeps["decideCopilot"]>(async () => "The mail copilot's review was approved."),
      requestMailFix: vi.fn<NonNullable<PaneBoardRouteDeps["requestMailFix"]>>(async () => {}),
      briefCopilot: vi.fn<NonNullable<PaneBoardRouteDeps["briefCopilot"]>>(async () => "The Freelance Copilot has the brief."),
      ledger: vi.fn<NonNullable<PaneBoardRouteDeps["ledger"]>>(async (_owner, row) => { rows.push(row); }),
      ...(learn ? { ledgerAnswers: async (_owner: string, source: string, kinds: string[]) => rows.filter((row) => row.source === source && kinds.includes(row.kind)).map((row) => row.answer),
        learnedApprovePercent: async () => 60 } : {}),
      inbox: vi.fn<NonNullable<PaneBoardRouteDeps["inbox"]>>(async () => {}),
      unblockPlan: vi.fn<NonNullable<PaneBoardRouteDeps["unblockPlan"]>>(async () => true),
      planWait: vi.fn<NonNullable<PaneBoardRouteDeps["planWait"]>>(async () => null)
    };
    const app = Fastify();
    apps.push(app);
    // What the mobile gate sets for a paired phone's request (apps/api/src/mobile/gate.ts).
    if (phone) app.addHook("onRequest", async (request) => { request.mobileDevice = { id: "appdev:phone0001", scopes: ["read", "act"], person: true, rule: { scope: "act", person: true } }; });
    app.setErrorHandler((error, _request, reply) => reply.code(error instanceof SpaceNotFoundError ? 404 : error instanceof SpaceConflictError ? 409 : error instanceof ZodError ? 422
      : (error as { statusCode?: number }).statusCode ?? 500).send({ error: error.message }));
    late.answers = registerNousPaneBoardRoutes(app, { routeOptions: {}, owner: async () => owner, parseBody, parseQuery,
      rememberAlways: async (_owner, kind) => { always.push(kind); }, alwaysKinds: async () => always.map((kind) => kind.key), neverBuy: async () => clock.neverBuy, classify: classify as never,
      assertPerson: () => { if (!person) throw Object.assign(new Error("Only the operator answers."), { statusCode: 403 }); },
      board: { board: vi.fn(), tick: vi.fn() } as never, notifications,
      ...deps });
    const raise = async (ask: NeedsYouAsk | null, kind = "NEEDS_YOU", source: "AGENT" | "MAIL_COPILOT" | "FREELANCE_COPILOT" | "NOUS" = "AGENT", link: Record<string, string> = {}) => (await notifications.raise({ ownerUserId: owner, roomId: room.id, paneId: pane.id, source, kind,
      severity: "ATTENTION", title: "Andy needs you", body: "Pick the colour\nNeeds: red or blue", link, dedupeKey: `test:${makeSpaceId("k")}`, payload: ask ? { ask } : {} })).id;
    const answer = (id: string, payload: Record<string, unknown>, headers: Record<string, string> = {}) => app.inject({ method: "POST", url: `/api/notifications/${id}/answer`, payload, headers });
    return { app, notifications, deps, raise, answer, always, clock, classify, warn, late };
  }

  it("operator 14/12: each answer moves a review kind's acceptance rate on its waiting cards, and at the threshold Space approves them", async () => {
    const f = await fixture(true, false, undefined, true);
    const review = (n: number) => f.raise({ question: `Send reply ${n}?`, options: ["Approve", "Decline"], recommended: "Approve",
      answer: { kind: "COPILOT_DECISION", copilot: "MAIL", item: "REVIEW", itemId: `mailrev:abc00010${n}` } }, "REVIEW_REQUESTED", "MAIL_COPILOT");
    const rate = async (id: string) => (await f.notifications.get(owner, id))?.payload.approvalRate;
    const ids = await Promise.all([1, 2, 3, 4, 5, 6].map(review));
    expect(await rate(ids[5]!)).toEqual({ approved: 0, answers: 0, percent: 0, threshold: 60 });
    // approved / (answers + 1): a Decline and an Approve are 33 %, one more Approve 50 %.
    for (const [index, option] of [[0, "Decline"], [1, "Approve"]] as const) expect((await f.answer(ids[index]!, { option })).statusCode).toBe(200);
    await vi.waitFor(async () => expect(await rate(ids[5]!)).toMatchObject({ approved: 1, answers: 2, percent: 33 }));
    expect((await f.answer(ids[2]!, { option: "Approve" })).statusCode).toBe(200);
    await vi.waitFor(async () => expect(await rate(ids[5]!)).toMatchObject({ approved: 2, answers: 3, percent: 50 }));
    // 3 of 4: 60 % reaches the threshold, so the two still waiting are approved for the operator.
    expect((await f.answer(ids[3]!, { option: "Approve" })).statusCode).toBe(200);
    await vi.waitFor(async () => expect((await f.notifications.get(owner, ids[5]!))?.payload.answer).toMatchObject({ text: "Approve", by: "LEARNED" }));
    expect((await f.notifications.get(owner, ids[4]!))?.payload.answer).toMatchObject({ by: "LEARNED" });
    // Space's approval by the rate is no operator answer: the rail event says "space"; the operator's own clicks say "card".
    expect(f.deps.decideCopilot).toHaveBeenCalledWith(owner, expect.objectContaining({ itemId: "mailrev:abc000106", decision: "approve" }), "space");
    expect(f.deps.decideCopilot).toHaveBeenCalledWith(owner, expect.objectContaining({ itemId: "mailrev:abc000101", decision: "reject" }), "card");
    // A new card of the kind is approved at raise, before anyone is alerted; another copilot's kind is not.
    const next = await review(7);
    expect((await f.notifications.get(owner, next))).toMatchObject({ status: "ACKED", payload: { answer: { by: "LEARNED" }, approvalRate: { percent: 60 } } });
    const other = await f.raise({ question: "Post it?", options: ["Approve", "Decline"], recommended: "Approve",
      answer: { kind: "COPILOT_DECISION", copilot: "FREELANCE", item: "REVIEW", itemId: "frrev:abc000001" } }, "REVIEW_REQUESTED", "FREELANCE_COPILOT");
    expect((await f.notifications.get(owner, other))?.status).toBe("OPEN");
  });

  it("operator 22/12: a personOnly review (a server reboot) is never approved by the rate or a standing answer, at raise or while it waits", async () => {
    const f = await fixture(true, false, undefined, true);
    const review = async (n: number, more: Record<string, unknown> = {}) => (await f.notifications.raise({ ownerUserId: owner, roomId: room.id, paneId: pane.id, source: "SECURITY_COPILOT", kind: "SECURITY_REVIEW",
      severity: "ATTENTION", title: `Approve change ${n}?`, body: "x", link: {}, dedupeKey: `security:review:${n}`, payload: { ...more, ask: { question: `Approve change ${n}?`, options: ["Approve", "Decline"], recommended: "Approve",
        answer: { kind: "COPILOT_DECISION", copilot: "SECURITY", item: "REVIEW", itemId: `secevt:abc00010${n}` } } } })).id;
    const waiting = await review(1, { personOnly: true });
    const upgrades = [await review(2), await review(3), await review(4)];
    expect((await f.answer(upgrades[0]!, { option: "Approve", always: true })).statusCode).toBe(200);
    expect((await f.answer(upgrades[1]!, { option: "Approve" })).statusCode).toBe(200);
    // 2 of 3 passes 60 %: the waiting upgrade is approved, the waiting reboot and a new one still ask.
    await vi.waitFor(async () => expect((await f.notifications.get(owner, upgrades[2]!))?.payload.answer).toMatchObject({ by: "LEARNED" }));
    expect((await f.notifications.get(owner, await review(5)))?.status).toBe("ACKED");
    for (const id of [waiting, await review(6, { personOnly: true })]) {
      const card = await f.notifications.get(owner, id);
      expect(card?.status).toBe("OPEN");
      expect(card?.payload).not.toHaveProperty("answer");
      expect(card?.payload).not.toHaveProperty("approvalRate");
    }
    expect((await f.answer(waiting, { option: "Approve" })).statusCode).toBe(200);
  });

  it("20/12 ledger mismatches (notification:8697019f, e402556c): a card the copilot closed before the answer landed keeps the answer, status unchanged", async () => {
    const f = await fixture();
    const id = await f.raise({ question: "Send this reply?", options: ["Approve", "Decline"], recommended: "Approve",
      answer: { kind: "COPILOT_DECISION", copilot: "MAIL", item: "REVIEW", itemId: "mailrev:race00001" } }, "REVIEW_REQUESTED", "MAIL_COPILOT");
    // The copilot resolves its own card while it decides, before the answer route writes the answer.
    f.deps.decideCopilot.mockImplementationOnce(async () => { await f.notifications.setStatus(owner, id, "RESOLVED", { resolvedReason: "This review was decided in Mail Copilot." }); return "Approved."; });
    expect((await f.answer(id, { option: "Approve" })).statusCode).toBe(200);
    const card = await f.notifications.get(owner, id);
    expect(card).toMatchObject({ status: "RESOLVED", payload: { resolvedReason: "This review was decided in Mail Copilot.", answer: { text: "Approve" } } });
    expect(f.deps.ledger).toHaveBeenCalledWith(owner, expect.objectContaining({ source: "NEEDS_YOU:MAIL_COPILOT", ref: id, answer: "Approve" }));
  });

  // Operator 19/12: the card is the Room Agent model's reading; the pick types its stored key while the card's monitor event is still open.
  const roomCard = (f: Awaited<ReturnType<typeof fixture>>, read: RoomQuestion) => async () => {
    const { ask, body, roomMenu } = roomQuestionCard(read);
    return (await f.notifications.raise({ ownerUserId: owner, roomId: room.id, paneId: pane.id, source: "ROOM_AGENT", kind: "QUESTION", severity: "ATTENTION",
      title: "Andy works on tokens", body, link: { roomId: room.id, paneId: pane.id }, dedupeKey: `test:${makeSpaceId("k")}`, payload: { eventId: "room_agent_event:ev1", ask, roomMenu } })).id;
  };
  const reading = (question: string, labels: string[], more: Partial<RoomQuestion> = {}): RoomQuestion => ({ asks: true, question, context: "", recommendedKey: null, multiSelect: false,
    otherKey: null, options: labels.map((label, index) => ({ key: String(index + 1), label, description: "" })), ...more });

  it("operator 17/12 (Jack, card b7670189): a pane's menu pick is typed as its key while the screen still asks it, else it goes to Nous", async () => {
    const f = await fixture();
    const card = roomCard(f, reading("Step 5: close it?", ["Close it", "Build it anyway"], { recommendedKey: "1", otherKey: "3" }));
    f.deps.roomEventOpen.mockResolvedValue(true);
    f.deps.answerPrompt.mockResolvedValue({ ok: true, display: "Answered Andy", result: "typed" });
    expect((await f.answer(await card(), { option: "Build it anyway" })).json()).toMatchObject({ routed: "PANE" });
    expect(f.deps.answerPrompt).toHaveBeenLastCalledWith(owner, room, pane, "2");
    expect(f.deps.send).toHaveBeenLastCalledWith(owner, expect.stringContaining("Space typed 2 into the pane's menu"), expect.anything());
    // The pane moved on (its monitor event resolved): nothing is typed, Nous gets the answer as before.
    f.deps.answerPrompt.mockClear();
    const moved = await card();
    f.deps.roomEventOpen.mockResolvedValue(false);
    expect((await f.answer(moved, { option: "Close it" })).json()).toMatchObject({ routed: "NOUS" });
    expect(f.deps.answerPrompt).not.toHaveBeenCalled();
    // A multi-select menu (19/12, card 1e9e29cc) is ticked by Nous, never one key typed by Space.
    f.deps.roomEventOpen.mockResolvedValue(true);
    const ticks = await roomCard(f, reading("Which data is lost?", ["The terminal", "The counters"], { multiSelect: true }))();
    expect((await f.answer(ticks, { option: "The counters" })).json()).toMatchObject({ routed: "NOUS" });
    expect(f.deps.answerPrompt).not.toHaveBeenCalled();
    // A prompt the guardrails refuse is not typed: Nous gets it with the reason.
    f.deps.answerPrompt.mockResolvedValue({ ok: false, refused: true, display: "Refused", result: "a release needs its check" });
    expect((await f.answer(await card(), { option: "Close it" })).json()).toMatchObject({ routed: "NOUS" });
    expect(f.deps.send).toHaveBeenLastCalledWith(owner, expect.stringContaining("Space did not type it: a release needs its check"), expect.anything());
    // 23/12 (Bob, card 95b9f9ad): a failed pick says why in words, never the tool's JSON.
    f.deps.answerPrompt.mockResolvedValue({ ok: false, display: "Could not answer Andy: its composer holds text", result: '{"status":"FAILED"}' });
    const failed = await card();
    expect((await f.answer(failed, { option: "Close it" })).statusCode).toBe(409);
    expect((await f.notifications.get(owner, failed))?.payload).toMatchObject({ answerError: { text: "Could not answer Andy: its composer holds text" } });
  });

  it("operator 17/12 (Iris, card 4ce7c0bc): their own words go into the menu's Type something entry while the screen still asks it", async () => {
    const f = await fixture();
    const card = roomCard(f, reading("Mark them read?", ["Leave them", "Mark all read"], { otherKey: "3" }));
    f.deps.roomEventOpen.mockResolvedValue(true);
    f.deps.answerPrompt.mockResolvedValue({ ok: true, display: "Answered Iris", result: "typed" });
    expect((await f.answer(await card(), { text: "check them\none by one" })).json()).toMatchObject({ routed: "PANE" });
    expect(f.deps.answerPrompt.mock.calls.map((call) => call.slice(3))).toEqual([["3", false], ["check them one by one"]]);
    // The pane moved on: nothing is typed, Nous gets the words as before.
    f.deps.answerPrompt.mockClear();
    f.deps.roomEventOpen.mockResolvedValue(false);
    expect((await f.answer(await card(), { text: "check them" })).json()).toMatchObject({ routed: "NOUS" });
    expect(f.deps.answerPrompt).not.toHaveBeenCalled();
  });

  it("from a paired phone, answers bound for a pane or a copilot question go to Nous and type nothing (Nous Pro 1b-4b, review P1-1)", async () => {
    const f = await fixture(true, true);
    const pane = await f.raise({ question: "Pick the colour", options: ["red", "blue"], recommended: "red", answer: { kind: "PANE" } });
    expect((await f.answer(pane, { option: "red" })).json()).toMatchObject({ routed: "NOUS" });
    expect(f.deps.sendToPane).not.toHaveBeenCalled();
    expect(f.deps.send).toHaveBeenLastCalledWith(owner, expect.stringContaining("Space typed nothing into the pane"), expect.objectContaining({ person: true, mobile: { device: "appdev:phone0001", scopes: ["read", "act"] } }));
    const question = await f.raise({ question: "Which CV?", options: ["A", "B"], recommended: "A", answer: { kind: "COPILOT_QUESTION", copilot: "JOB", questionId: "jobq:1" } });
    expect((await f.answer(question, { option: "A" })).json()).toMatchObject({ routed: "NOUS" });
    expect(f.deps.answerCopilot).not.toHaveBeenCalled();
    // A copilot decision keeps its route; the channel itself asks for decide and the signature (1b-5).
    const review = await f.raise({ question: "Send the reply to Maria?", options: ["Approve", "Decline"], answer: { kind: "COPILOT_DECISION", copilot: "MAIL", item: "REVIEW", itemId: "mailrev:abc000002" } });
    expect((await f.answer(review, { option: "Decline" })).json()).toMatchObject({ routed: "COPILOT_DECISION" });
  });

  it("operator 13/11 14:41 WIB: Approve on a plan's card unblocks the plan and tells Nous; Reject only tells Nous", async () => {
    const f = await fixture();
    const raisePlan = async () => (await f.notifications.raise({ ownerUserId: owner, roomId: room.id, paneId: null, source: "NOUS", kind: "NEEDS_YOU", severity: "ATTENTION",
      title: "Legal case", body: "Submit the case?", link: { roomId: room.id }, dedupeKey: `nous:plan:clipboard:S6PyXKwpBrit`, telegram: null,
      payload: { planId: "clipboard:S6PyXKwpBrit", ask: { question: "Should Bruno submit the case?", options: ["Approve", "Reject"], recommended: "Approve", answer: { kind: "NOUS" } } } })).id;
    const id = await raisePlan();
    expect((await f.answer(id, { option: "Approve" })).json()).toMatchObject({ routed: "NOUS", display: "Approved: the plan no longer waits on you, and Nous carries on." });
    expect(f.deps.unblockPlan).toHaveBeenCalledWith(owner, "clipboard:S6PyXKwpBrit");
    expect(f.deps.send).toHaveBeenLastCalledWith(owner, expect.stringMatching(/^\[Plan Legal case · clipboard:S6PyXKwpBrit\] My answer to "Should Bruno submit the case\?": Approve\n\(Space cleared/), expect.anything());
    const again = await raisePlan();
    expect((await f.answer(again, { option: "Reject" })).statusCode).toBe(200);
    expect(f.deps.unblockPlan).toHaveBeenCalledTimes(1);
    expect(f.deps.send).toHaveBeenLastCalledWith(owner, expect.stringContaining(": Reject"), expect.anything());
  });

  it("30/11 addendum (lessons-1101-hands-card-recommend): Space's plan card recommends from his past answers only, is never answered for him, and «Κάν' το εσύ» hands the work to an agent", async () => {
    const f = await fixture(true, false, async () => ({ option: "Do it yourself", answers: 7 }));
    const id = (await f.notifications.raise({ ownerUserId: owner, roomId: room.id, paneId: null, source: "NOUS", kind: "NEEDS_YOU", severity: "ATTENTION",
      title: "Wise", body: "Verify the Wise account", link: { roomId: room.id }, dedupeKey: "nous:plan:clipboard:wiseVerify1", telegram: null,
      payload: { planId: "clipboard:wiseVerify1", derived: true, what: "Verify the Wise account", ask: { question: "Verify the Wise account", options: ["Done", "Do it yourself"], answer: { kind: "NOUS" } } } })).id;
    const card = (await f.notifications.get(owner, id))!;
    expect(card.payload).toMatchObject({ ask: { recommended: "Do it yourself" }, baseRate: { answers: 7 } });
    expect(needsYouAnswerKind(card)).toBeNull();
    f.deps.planWait.mockResolvedValue("Verify the Wise account");
    expect((await f.answer(id, { option: "Do it yourself" })).statusCode).toBe(200);
    expect(f.deps.unblockPlan).not.toHaveBeenCalled();
    expect(f.deps.send).toHaveBeenLastCalledWith(owner, expect.stringContaining("He wants an agent to do it"), expect.anything());
    expect(await f.notifications.get(owner, id)).toMatchObject({ status: "ACKED", payload: { answeredWait: "Verify the Wise account" } });
  });

  it("operator 14/11 00:41 WIB (nous_msg:f8a4d2df): Space's own plan card leaves Needs you on every answer; Done also clears the plan's wait", async () => {
    const f = await fixture();
    const raisePlan = async () => (await f.notifications.raise({ ownerUserId: owner, roomId: room.id, paneId: null, source: "NOUS", kind: "NEEDS_YOU", severity: "ATTENTION",
      title: "Hetzner move", body: "Pay the invoice", link: { roomId: room.id }, dedupeKey: "nous:plan:clipboard:a1HyMJ9g-0eC", telegram: null,
      payload: { planId: "clipboard:a1HyMJ9g-0eC", derived: true, what: "Pay the invoice",
        ask: { question: "This plan waits on you: Pay the invoice", options: ["Done", "Need help from an agent", "Not now"], answer: { kind: "NOUS" } } } })).id;
    f.deps.planWait.mockResolvedValue("Pay the invoice");
    const notNow = await raisePlan();
    expect((await f.answer(notNow, { option: "Not now" })).json()).toMatchObject({ display: "Not now: it leaves Needs you and comes back only when the plan's wait changes." });
    expect(f.deps.send).not.toHaveBeenCalled();
    expect(await f.notifications.get(owner, notNow)).toMatchObject({ status: "ACKED", payload: { answer: { text: "Not now" }, answeredWait: "Pay the invoice" } });
    for (const input of [{ option: "Need help from an agent" }, { text: "I paid it by bank transfer" }]) {
      const id = await raisePlan();
      expect((await f.answer(id, input)).json()).toMatchObject({ routed: "NOUS", display: "Sent to Nous." });
      expect(f.deps.send).toHaveBeenLastCalledWith(owner, expect.stringContaining(`: ${input.option ?? input.text}`), expect.anything());
      expect(await f.notifications.get(owner, id)).toMatchObject({ status: "ACKED", payload: { answeredWait: "Pay the invoice" } });
    }
    expect(f.deps.unblockPlan).not.toHaveBeenCalled();
    const done = await raisePlan();
    expect((await f.answer(done, { option: "Done" })).json()).toMatchObject({ display: "Done: the plan no longer waits on you, and Nous carries on." });
    expect(f.deps.unblockPlan).toHaveBeenCalledWith(owner, "clipboard:a1HyMJ9g-0eC");
    // Done ended the wait: if it is set again, it is asked again.
    expect(await f.notifications.get(owner, done)).toMatchObject({ status: "ACKED", payload: { answeredWait: null } });
    expect(await f.notifications.list(owner, { status: "NEEDS_YOU", limit: 200 })).toEqual([]);
  });

  it("operator 14/11 00:41 WIB: an answered plan item (a parked plan's condition, or Nous's card) leaves Needs you and Space does not raise it again", async () => {
    const f = await fixture();
    const condition = (what: string) => ({ reason: "Waits", since: "2026-11-13T05:00:00.000Z", resumedAt: null,
      conditions: [{ id: "c2", who: "OPERATOR", what, check: { kind: "MANUAL" }, state: "OPEN", checkedAt: null, metAt: null, evidence: null }] });
    const planOf = (what: string, paneId: string | null = pane.id) => ({ id: "clipboard:-VCYK0c2heK9", title: "Step 8", text: "Step 8\nThe contract starts the hosting", roomId: room.id, paneId, isCompleted: true,
      executionStatus: "COMPLETED", waitsOn: null, parked: condition(what) }) as unknown as ClipboardItem;
    const state = { plans: [planOf("Sign the contract")] };
    const needs = createPlanNeedsYou({ notifications: f.notifications, plans: async () => state.plans, decisions: async () => [] });
    f.deps.planWait.mockImplementation((who, record) => needs.waitOf(who, record));
    const waiting = () => f.notifications.list(owner, { status: "NEEDS_YOU", limit: 200 });
    // The in-memory store orders by the millisecond: a later card on the same key must not share its predecessor's.
    const tick = () => new Promise((resolve) => setTimeout(resolve, 2));
    expect((await needs.sync(owner)).raised).toBe(1);
    const [item] = await waiting();
    expect((await f.answer(item!.id, { text: "I signed it this morning" })).json()).toMatchObject({ routed: "NOUS", display: "Sent to Nous." });
    expect(f.deps.send).toHaveBeenLastCalledWith(owner, expect.stringContaining("I signed it this morning"), expect.anything());
    expect(await waiting()).toEqual([]);
    // Until Nous marks the condition met, the next syncs (the Nous turn the answer starts) raise nothing for it.
    expect(await needs.sync(owner)).toEqual({ raised: 0, resolved: 0, missing: [] });
    expect(await waiting()).toEqual([]);
    // New words, or the same wait reopened, ask again.
    state.plans = [planOf("Sign the new contract")];
    await tick();
    expect((await needs.sync(owner)).raised).toBe(1);
    const [renewed] = await waiting();
    await f.answer(renewed!.id, { text: "Later" });
    expect(await needs.sync(owner)).toEqual({ raised: 0, resolved: 0, missing: [] });
    await tick();
    expect((await needs.sync(owner, ["clipboard:-VCYK0c2heK9"])).raised).toBe(1);
    // Nous's card on the plan's pane (space_notify_operator): answered, it goes and Space's own does not take its place.
    state.plans = [planOf("Pick the colour", pane.id)];
    await f.notifications.raise({ ownerUserId: owner, roomId: room.id, paneId: pane.id, source: "NOUS", kind: "NEEDS_YOU", severity: "ATTENTION", title: "Colour",
      body: "Pick the colour", link: { roomId: room.id, paneId: pane.id }, dedupeKey: `nous:pane:${pane.id}`, telegram: null,
      payload: { ask: { question: "Red or blue?", options: ["red", "blue"], answer: { kind: "NOUS" } } } });
    expect((await needs.sync(owner)).resolved).toBe(1);
    const [notice] = await waiting();
    expect(notice!.dedupeKey).toBe(`nous:pane:${pane.id}`);
    expect((await f.answer(notice!.id, { option: "red" })).json()).toMatchObject({ routed: "NOUS" });
    expect(await f.notifications.get(owner, notice!.id)).toMatchObject({ status: "ACKED", payload: { answeredWait: "Pick the colour" } });
    expect(await needs.sync(owner)).toEqual({ raised: 0, resolved: 0, missing: [] });
    expect(await waiting()).toEqual([]);
  });

  it("only a Go now visit leaves an answer on a card that still waits, whoever the answer goes to", async () => {
    const f = await fixture();
    const targets: NeedsYouAsk["answer"][] = [{ kind: "PANE" }, { kind: "NOUS" }, { kind: "ACK" }, { kind: "COPILOT_QUESTION", copilot: "JOB", questionId: "jobq:1" },
      { kind: "COPILOT_DECISION", copilot: "MAIL", item: "REVIEW", itemId: "mailrev:abc123" }, { kind: "MAIL_FIX", account: "someone@example.invalid", threadId: "t1" }];
    for (const target of targets) {
      const id = await f.raise({ question: "Send it?", options: ["Approve", "Decline"], answer: target });
      expect((await f.answer(id, { option: "Approve" })).statusCode, target.kind).toBe(200);
      expect(await f.notifications.get(owner, id), target.kind).toMatchObject({ status: "ACKED", payload: { answer: { text: "Approve" } } });
    }
    // A pane that did not take the words sends them to Nous: still answered.
    f.deps.sendToPane.mockResolvedValueOnce({ ok: false, refused: true, display: "Held", result: "busy" });
    const held = await f.raise({ question: "Which colour?", options: ["Red", "Blue"], answer: { kind: "PANE" } });
    await f.answer(held, { option: "Blue" });
    expect(await f.notifications.get(owner, held)).toMatchObject({ status: "ACKED", payload: { answer: { text: "Blue", routed: "NOUS" } } });
    // A problem report keeps the card waiting, and is no answer on it.
    const back = await f.raise({ question: "Sign in", options: ["Go now", "Failed", "Need links/steps"], recommended: "Go now", answer: { kind: "PANE" } });
    await f.answer(back, { option: "Failed" });
    const kept = await f.notifications.get(owner, back);
    expect([kept?.status, kept?.payload.answer, (kept?.payload.back as unknown[]).length]).toEqual(["READ", undefined, 1]);
  });

  it("R27-2: Go now on a Nous hands card keeps it READ for the visit, is scored once and starts no Nous turn", async () => {
    // Mercor card 11:52 (1/11) went unscored; the operator answered «open the page and go to the point» 2/2.
    const f = await fixture();
    const id = await f.raise({ question: "Sign in to Mercor", options: ["Go now", "Failed", "Need links/steps"], recommended: "Go now", answer: { kind: "NOUS" } }, "NEEDS_HANDS", "NOUS");
    expect((await f.answer(id, { option: "Go now" })).json()).toMatchObject({ routed: "NOUS", display: "Going to Andy: the card stays until its work is done." });
    expect(await f.notifications.get(owner, id)).toMatchObject({ status: "READ", payload: { answer: { text: "Go now", routed: "NOUS", visit: true } } });
    // Going again (the banner after the card's button) is the same answer: one ledger row, and the record keeps waiting for the work.
    expect((await f.answer(id, { option: "Go now" })).statusCode).toBe(200);
    expect(f.deps.ledger).toHaveBeenCalledTimes(1);
    expect(f.deps.ledger).toHaveBeenCalledWith(owner, expect.objectContaining({ source: "NEEDS_YOU:NOUS", predicted: "Go now", answer: "Go now", match: true, ref: id }));
    expect(f.deps.send).not.toHaveBeenCalled();
    // A READ card (the operator said Not now first) takes the answer too; any other option still goes to Nous. Operator 12/12 (plan
    // clipboard:wPbwNNNHg2q7 stage 4): "Failed" reports a problem, so the card no longer closes on it; it waits for Nous's reply on the same card.
    const later = await f.raise({ question: "Sign in to Contra", options: ["Go now", "Failed", "Need links/steps"], recommended: "Go now", answer: { kind: "NOUS" } }, "NEEDS_HANDS", "NOUS");
    await f.notifications.setStatus(owner, later, "READ");
    await f.answer(later, { option: "Go now" });
    expect(await f.notifications.get(owner, later)).toMatchObject({ status: "READ", payload: { answer: { text: "Go now" } } });
    expect((await f.answer(later, { option: "Failed" })).json()).toMatchObject({ routed: "NOUS" });
    expect(f.deps.send).toHaveBeenCalledWith(owner, expect.stringContaining('My answer to "Sign in to Contra": Failed'), expect.anything());
    expect(await f.notifications.get(owner, later)).toMatchObject({ status: "READ", payload: { answer: { text: "Go now" }, back: [{ kind: "PROBLEM", text: "Failed", to: { kind: "NOUS", name: "Nous" } }] } });
    expect(f.deps.ledger).toHaveBeenLastCalledWith(owner, expect.objectContaining({ source: "NEEDS_YOU:NOUS", answer: "Failed", match: false, ref: later }));
  });

  it("operator 23/11 08:56 WIB: words typed into a card that closed meanwhile reach Nous; a pick or a code on it is still refused", async () => {
    const f = await fixture();
    const id = await f.raise({ question: "Which colour?", options: ["Red", "Blue"], answer: { kind: "PANE" } });
    expect((await f.answer(id, { option: "Blue" })).statusCode).toBe(200);
    expect((await f.answer(id, { option: "Red" })).statusCode).toBe(409);
    expect((await f.answer(id, { text: "make it darker" })).json()).toMatchObject({ routed: "NOUS", notification: { status: "ACKED", payload: { answer: { text: "Blue" } } } });
    expect(f.deps.send).toHaveBeenLastCalledWith(owner, "[Alpha · Andy] My answer to \"Which colour?\": make it darker (the card had already closed)", expect.objectContaining({ person: true }));
    const code = await f.raise({ question: "The code", code: true, answer: { kind: "PANE" } }, "NEEDS_HANDS", "NOUS");
    await f.notifications.setStatus(owner, code, "ACKED");
    expect((await f.answer(code, { text: "481516" })).statusCode).toBe(409);
  });

  it("R27-3 (AWS MFA card 270d9406, 29/11): a bare code typed on a card that asks for a code without code: true is a code too, kept nowhere", async () => {
    const f = await fixture();
    const ask: NeedsYouAsk = { question: "The AWS sign-in page asks for the MFA code from your authenticator app. Open the page and type it?",
      options: ["Το έκανα", "Not now"], recommended: "Το έκανα", answer: { kind: "PANE" } };
    const id = await f.raise(ask, "NEEDS_HANDS", "NOUS");
    expect((await f.answer(id, { option: "Το έκανα", text: "136 623" })).json()).toMatchObject({ routed: "PANE", display: "Typed into Andy; the code is kept nowhere." });
    const record = await f.notifications.get(owner, id);
    expect(record).toMatchObject({ status: "ACKED", payload: { answer: { text: "(a one-time code, typed into the pane; not kept)" } } });
    for (const code of ["731905", "136 623"]) expect(JSON.stringify([record, f.deps.send.mock.calls, f.deps.ledger.mock.calls, f.deps.inbox.mock.calls])).not.toContain(code);
    // A card with no pane to type into refuses the code and keeps nothing; words with no code still reach Nous.
    const paneless = (await f.notifications.raise({ ownerUserId: owner, roomId: null, paneId: null, source: "NOUS", kind: "NEEDS_HANDS", severity: "ATTENTION",
      title: "AWS MFA", body: "Type the MFA code in the page.", link: {}, dedupeKey: "test:aws-mfa", telegram: null, payload: { ask: { ...ask, answer: { kind: "NOUS" } } } })).id;
    const refused = await f.answer(paneless, { text: "731905" });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error).toContain("type it in the page itself");
    expect(JSON.stringify([await f.notifications.get(owner, paneless), f.deps.send.mock.calls])).not.toContain("731905");
    expect((await f.answer(paneless, { option: "Not now" })).json()).toMatchObject({ routed: "NOUS" });
    // Digits on a card that asks for no code stay its answer.
    const amount = await f.raise({ question: "Which amount do we claim?", options: ["11000", "20500"], answer: { kind: "PANE" } });
    expect((await f.answer(amount, { text: "15000" })).json()).toMatchObject({ routed: "PANE" });
    expect(f.deps.sendToPane).toHaveBeenLastCalledWith(owner, room, pane, expect.stringContaining("15000"));
  });

  it("R27-3: a one-time code goes into the pane's prompt and is kept nowhere: not the record, the ledger, Nous or an inbox line", async () => {
    const f = await fixture();
    const ask: NeedsYouAsk = { question: "The 6-digit Upwork code from your SMS", code: true, answer: { kind: "PANE" } };
    const id = await f.raise(ask, "NEEDS_HANDS", "NOUS");
    expect((await f.answer(id, { option: "Go now" })).statusCode).toBe(409);
    expect((await f.answer(id, { text: " 481 516 " })).json()).toMatchObject({ routed: "PANE", display: "Typed into Andy; the code is kept nowhere." });
    expect(f.deps.typeCode).toHaveBeenCalledWith(owner, room, pane, "Operator's one-time code for your needs-you (The 6-digit Upwork code from your SMS): 481 516");
    expect(f.deps.sendToPane).not.toHaveBeenCalled();
    const record = await f.notifications.get(owner, id);
    expect(record).toMatchObject({ status: "ACKED", payload: { answer: { text: "(a one-time code, typed into the pane; not kept)", routed: "PANE" } } });
    // The whole code, either way it was typed: "481" alone is in about 1 random id in 200 (CI 42895663412).
    for (const code of ["481516", "481 516"]) expect(JSON.stringify(record)).not.toContain(code);
    expect(f.deps.ledger).not.toHaveBeenCalled();
    expect(f.deps.send).not.toHaveBeenCalled();
    // A pane that does not take it (15/11 Dino/Jack: 3 codes never arrived, the card stayed ACKED): 409 without the code, the card stays
    // open saying so, Nous hears it urgently without the code.
    const again = await f.raise(ask, "NEEDS_HANDS", "NOUS");
    f.deps.typeCode.mockResolvedValueOnce("Andy refused \"Operator's one-time code …: 902211\" (pane closed)");
    const failed = await f.answer(again, { text: "902211" });
    expect(failed.statusCode).toBe(409);
    expect(failed.json().error).toContain("Your code did not arrive");
    expect(failed.json().error).toContain("type a fresh one");
    expect((await f.notifications.get(owner, again))?.payload).toMatchObject({ answerError: { text: expect.stringContaining("type a fresh one") } });
    expect(f.deps.inbox).toHaveBeenCalledWith(owner, `needs-you-answer-failed:${again}`, expect.stringMatching(/^Urgent: /));
    expect(JSON.stringify([failed.json(), f.deps.inbox.mock.calls, await f.notifications.get(owner, again)])).not.toContain("902211");
    expect(await f.notifications.get(owner, again)).toMatchObject({ status: "OPEN" });
    // From a phone Space types into no pane, and a code goes nowhere else.
    const phone = await fixture(true, true);
    const fromPhone = await phone.raise(ask, "NEEDS_HANDS", "NOUS");
    expect((await phone.answer(fromPhone, { text: "481516" })).statusCode).toBe(409);
    expect(phone.deps.typeCode).not.toHaveBeenCalled();
    expect(phone.deps.send).not.toHaveBeenCalled();
  });

  it("a browser handoff's one-time code goes to the CLI that asked (codePane), not the browser pane the card is about (6/11 PayPal)", async () => {
    const f = await fixture();
    const id = (await f.notifications.raise({ ownerUserId: owner, roomId: room.id, paneId: "pane:dana0001", source: "BROWSER_HANDOFF", kind: "BROWSER_HANDOFF_REQUESTED", severity: "ATTENTION",
      title: "PayPal sent an SMS code", body: "MFA: PayPal sent an SMS code", link: { roomId: room.id, paneId: "pane:dana0001", target: "tab:page:paypal01" }, dedupeKey: "browser-handoff:pane:dana0001",
      payload: { codePane: pane.id, ask: { question: "Enter the sign-in code on paypal.com", code: true, answer: { kind: "PANE" } } } })).id;
    expect((await f.answer(id, { text: "123456" })).json()).toMatchObject({ routed: "PANE", display: "Typed into Andy; the code is kept nowhere." });
    expect(f.deps.typeCode).toHaveBeenCalledWith(owner, room, pane, "Operator's one-time code for your needs-you (Enter the sign-in code on paypal.com): 123456");
  });

  it("Done on a browser handoff's card goes to the CLI that asked, not the browser pane (operator 23/12)", async () => {
    const f = await fixture();
    const browser = { ...pane, id: "pane:browser01", mode: "BROWSER" } as typeof pane;
    f.deps.pane.mockImplementation(async (_owner, paneId) => paneId === pane.id ? { room, pane } : paneId === browser.id ? { room, pane: browser } : null);
    const card = async (codePane: string) => (await f.notifications.raise({ ownerUserId: owner, roomId: room.id, paneId: browser.id, source: "BROWSER_HANDOFF", kind: "BROWSER_HANDOFF_REQUESTED", severity: "ATTENTION",
      title: "Sign in", body: "", link: { roomId: room.id, paneId: browser.id }, dedupeKey: `browser-handoff:${codePane}`,
      payload: { codePane, ask: { question: "Sign in to shop.test", options: ["Go now", "Done", "Failed"], answer: { kind: "PANE" } } } })).id;
    expect((await f.answer(await card(pane.id), { option: "Done" })).json()).toMatchObject({ routed: "PANE" });
    expect(f.deps.sendToPane).toHaveBeenLastCalledWith(owner, room, pane, expect.stringContaining("Done"));
    // The asking pane is closed: the card's own pane, whose refusal sends the answer to Nous.
    await f.answer(await card("pane:closed01"), { option: "Done" });
    expect(f.deps.sendToPane).toHaveBeenLastCalledWith(owner, room, browser, expect.stringContaining("Done"));
  });

  it("keeps the card waiting with the reason when its route fails, answers 409 with the copilot's words and tells Nous once (R13-6)", async () => {
    // 29/10 11:22 WIB: Approve answered INTERNAL_ERROR and the card looked answered.
    const f = await fixture();
    f.deps.decideCopilot.mockRejectedValueOnce(new Error("Gmail refused the send: token sk-abcdefghijklmnopqrstuvwx expired"));
    const id = await f.raise({ question: "Send the reply to Maria?", options: ["Approve", "Decline"], answer: { kind: "COPILOT_DECISION", copilot: "MAIL", item: "REVIEW", itemId: "mailrev:abc000001" } });
    const failed = await f.answer(id, { option: "Approve" });
    expect(failed.statusCode).toBe(409);
    expect(failed.json().error).toMatch(/^Not done: Gmail refused the send: .* The card stays open: try again, or answer in the pane\.$/);
    expect(failed.json().error).not.toContain("sk-abcdefghijklmnopqrstuvwx");
    const record = await f.notifications.get(owner, id);
    expect(record).toMatchObject({ status: "OPEN", payload: { answerError: { text: expect.stringContaining("Gmail refused the send") } } });
    expect(f.deps.inbox).toHaveBeenCalledWith(owner, `needs-you-answer-failed:${id}`, expect.stringContaining("did not go through: Gmail refused the send"));
    expect(f.deps.ledger).not.toHaveBeenCalled();
    // The next try goes through and answers the card.
    expect((await f.answer(id, { option: "Approve" })).json()).toMatchObject({ routed: "COPILOT_DECISION", notification: { status: "ACKED" } });
  });

  it("Φ1.3 (R21-pred-1 rewritten): words stay the operator's words, kept as typed and unscored; a pick is kept with its option id and scored by it", async () => {
    const f = await fixture();
    const card = await f.raise({ question: "Did the download work?", options: ["Installed, download works", "Still fails"], recommended: "Installed, download works", answer: { kind: "PANE" } });
    const words = (await f.answer(card, { text: "ναι δουλεψε μια χαρα" })).json() as { notification: { payload: { answer: Record<string, unknown> } } };
    expect(words.notification.payload.answer).toMatchObject({ text: "ναι δουλεψε μια χαρα" });
    expect(words.notification.payload.answer.optionId).toBeUndefined();
    expect(f.deps.ledger).toHaveBeenLastCalledWith(owner, expect.objectContaining({ predicted: "Installed, download works", answer: "ναι δουλεψε μια χαρα", match: null, ref: card }));
    const failed = await f.raise({ question: "Did the download work?", options: ["Installed, download works", "Still fails"], recommended: "Still fails", answer: { kind: "PANE" } });
    expect((await f.answer(failed, { optionId: "o0", text: "works now" })).json()).toMatchObject({ notification: { payload: { answer: { text: "Installed, download works: works now", optionId: "o0" } } } });
    expect(f.deps.ledger).toHaveBeenLastCalledWith(owner, expect.objectContaining({ answer: "Installed, download works: works now", match: false }));
  });

  it("Φ1.3: a card's option goes by its id; an id the ask does not list, or a label that disagrees with it, is refused", async () => {
    const f = await fixture();
    const ask: NeedsYouAsk = { question: "Which colour?", options: ["Red", "Blue"], recommended: "Blue", answer: { kind: "PANE" } };
    const card = await f.raise(ask);
    expect((await f.answer(card, { optionId: "o2" })).statusCode).toBe(409);
    expect((await f.answer(card, { optionId: "o1", option: "Red" })).statusCode).toBe(409);
    expect((await f.answer(card, { optionId: "x1" })).statusCode).toBe(422);
    expect((await f.answer(card, { optionId: "o1", text: "the darker one" })).json()).toMatchObject({ routed: "PANE", notification: { status: "ACKED", payload: { answer: { text: "Blue: the darker one" } } } });
    expect(f.deps.ledger).toHaveBeenLastCalledWith(owner, expect.objectContaining({ predicted: "Blue", match: true, ref: card }));
    const always = await f.raise({ ...ask, question: "Which colour now?" });
    expect((await f.answer(always, { optionId: "o1", always: true })).json()).toMatchObject({ notification: { status: "ACKED" } });
  });

  it("answers the next card of a kind the operator chose \"Always answer like this\" for, never one with another recommendation or a hands item (goal 7365014c-d)", async () => {
    const f = await fixture();
    const ask = (question: string, recommended = "Blue"): NeedsYouAsk => ({ question, options: ["Red", "Blue"], recommended, answer: { kind: "PANE" } });
    const first = await f.raise(ask("Which colour for 3 panes?"));
    expect((await f.answer(first, { option: "Blue", always: true, text: "darker" })).statusCode).toBe(409);
    expect((await f.answer(first, { option: "Red", always: true })).statusCode).toBe(409);
    expect((await f.answer(await f.raise(ask("Sign in?"), "SIGN_IN_NEEDED"), { option: "Blue", always: true })).statusCode).toBe(409);
    expect(f.always).toEqual([]);
    expect((await f.answer(first, { option: "Blue", always: true })).json()).toMatchObject({ routed: "PANE", notification: { status: "ACKED" } });
    expect(f.always).toEqual([expect.objectContaining({ label: expect.stringContaining('answer "Blue"') })]);
    // Goal 7365014c-e: the operator's answer goes to the decision ledger; Space's own answers below do not.
    expect(f.deps.ledger).toHaveBeenCalledTimes(1);
    expect(f.deps.ledger).toHaveBeenCalledWith(owner, expect.objectContaining({ source: "NEEDS_YOU:AGENT", title: "Which colour for 3 panes?", predicted: "Blue", answer: "Blue", match: true, ref: first }));
    // The same question (other numbers) and the same recommendation: answered at once, no alert, nothing sent to Nous as the operator.
    f.deps.sendToPane.mockClear();
    const next = await f.notifications.get(owner, await f.raise(ask("Which colour for 5 panes?")));
    expect(next).toMatchObject({ status: "ACKED", payload: { answer: { text: "Blue", routed: "PANE", by: "ALWAYS" } } });
    expect(f.deps.sendToPane).toHaveBeenCalledWith(owner, room, pane, "Operator's answer to your needs-you (Which colour for 5 panes?): Blue");
    // Another recommendation, or another question, still waits for the operator.
    expect((await f.notifications.get(owner, await f.raise(ask("Which colour for 5 panes?", "Red"))))?.status).toBe("OPEN");
    expect((await f.notifications.get(owner, await f.raise(ask("Delete the branch?"))))?.status).toBe("OPEN");
    expect(f.deps.sendToPane).toHaveBeenCalledTimes(1);
    expect(f.deps.ledger).toHaveBeenCalledTimes(1);
  });

  it("answers the next vouched review of the same rail by its decision alone, never an unvouched one or another rail's (R15-2)", async () => {
    const f = await fixture();
    const review = (copilot: string, itemId: string, question: string, vouched = true): NeedsYouAsk => ({ question, options: ["Approve", "Decline"],
      ...(vouched ? { recommended: "Approve" } : {}), answer: { kind: "COPILOT_DECISION", copilot, item: "REVIEW", itemId } });
    const first = await f.raise(review("MAIL", "mailrev:a", "Reply to Maria about the invoice?"), "REVIEW_REQUESTED", "MAIL_COPILOT");
    expect((await f.answer(first, { option: "Approve", always: true })).json()).toMatchObject({ routed: "COPILOT_DECISION", notification: { status: "ACKED" } });
    expect(f.always).toEqual([{ key: "needs-you:MAIL_COPILOT:REVIEW:Approve", label: 'answer "Approve" on every vouched Mail Copilot review' }]);
    // Another vouched Mail review in other words: decided at once by Space, with no alert.
    const next = await f.notifications.get(owner, await f.raise(review("MAIL", "mailrev:b", "Send the delivery note to Telnyx?"), "REVIEW_REQUESTED", "MAIL_COPILOT"));
    expect(next).toMatchObject({ status: "ACKED", payload: { answer: { text: "Approve", routed: "COPILOT_DECISION", by: "ALWAYS" } } });
    expect(f.deps.decideCopilot).toHaveBeenCalledTimes(2);
    // An unvouched Mail review, and a vouched review of another rail, still wait for the operator.
    expect((await f.notifications.get(owner, await f.raise(review("MAIL", "mailrev:c", "Reply to Bob?", false), "REVIEW_REQUESTED", "MAIL_COPILOT")))?.status).toBe("OPEN");
    expect((await f.notifications.get(owner, await f.raise(review("FREELANCE", "frev:d", "Send the proposal?"), "REVIEW_REQUESTED", "FREELANCE_COPILOT")))?.status).toBe("OPEN");
    expect(f.deps.decideCopilot).toHaveBeenCalledTimes(2);
  });

  it("leaves an ask about when to hand over to the operator (Φ6 (59))", async () => {
    const f = await fixture();
    const record = await f.notifications.get(owner, await f.raise({ question: "When should I hand over the 3 sign-ups?", options: ["Now, one by one", "Later today"], answer: { kind: "PANE" } }));
    expect(record?.status).toBe("OPEN");
    expect(f.deps.sendToPane).not.toHaveBeenCalled();
  });

  it("audit §4 item 4: with \"Never buy\" on, a purchase question is answered no purchase at once; off, or a review, it is the operator's", async () => {
    // L1261 (14/11, «Καμία αγορά»), L861 (a Nous hands card to buy 80 Connects).
    const f = await fixture();
    const connects: NeedsYouAsk = { question: "Πόσα Upwork Connects να αγοράσουμε για τις προτάσεις;", options: ["20", "80"], recommended: "20", answer: { kind: "COPILOT_QUESTION", copilot: "FREELANCE", questionId: "flq:1" } };
    const first = await f.raise(connects, "NEEDS_USER", "FREELANCE_COPILOT");
    expect((await f.notifications.get(owner, first))?.status).toBe("OPEN");
    // An open card of the pane takes a new one in (mergedKeys): only a new card is answered, so the operator answers this one first.
    expect((await f.answer(first, { option: "20" })).statusCode).toBe(200);
    f.clock.neverBuy = true;
    const record = await f.notifications.get(owner, await f.raise({ ...connects, question: "Buy 20 Upwork Connects ($3.72) for the low-price proposals?" }, "NEEDS_USER", "FREELANCE_COPILOT"));
    expect(record).toMatchObject({ status: "ACKED", payload: { answer: { text: NEVER_BUY_ANSWER, by: "NEVER_BUY" } } });
    expect(f.deps.answerCopilot).toHaveBeenLastCalledWith(owner, expect.objectContaining({ copilot: "FREELANCE", questionId: "flq:1", answer: NEVER_BUY_ANSWER, railBy: "space" }));
    const hands = await f.notifications.get(owner, await f.raise({ question: "Ξαναπερνάς την κάρτα στο Upwork, ώστε να αγοράσει τα 80 Connects;", options: ["Ναι", "Όχι"], answer: { kind: "NOUS" } }, "NEEDS_HANDS", "NOUS"));
    expect(hands?.status).toBe("ACKED");
    expect(f.deps.send).toHaveBeenLastCalledWith(owner, expect.stringContaining(`Space answered by the operator's "Never buy" rule`), expect.objectContaining({ person: false }));
    // A review (spending Connects already bought is no purchase question), and a question with no paid thing, stay the operator's.
    const review = await f.raise({ question: "Buy time: send the proposal for 16 Connects?", options: ["Approve", "Decline"], answer: { kind: "COPILOT_DECISION", copilot: "FREELANCE", item: "REVIEW", itemId: "flrev:abc000001" } }, "REVIEW_REQUESTED", "FREELANCE_COPILOT");
    expect((await f.notifications.get(owner, review))?.status).toBe("OPEN");
    expect((await f.notifications.get(owner, await f.raise({ question: "Renew the TLS certificate now?", options: ["Yes", "No"], answer: { kind: "PANE" } })))?.status).toBe("OPEN");
    expect(f.deps.ledger).toHaveBeenCalledTimes(1); // the operator's own answer only
    // 23/12: a bill, a dispute or a filled form is read as no purchase, and a question nobody could read is the operator's too.
    f.classify.mockResolvedValueOnce(null as never);
    expect((await f.notifications.get(owner, await f.raise({ question: "Buy 30 Upwork Connects?", options: ["Yes", "No"], answer: { kind: "PANE" } })))?.status).toBe("OPEN");
    // Off, no card is read.
    f.clock.neverBuy = false;
    f.classify.mockClear();
    await f.raise({ question: "Buy 40 Upwork Connects?", options: ["Yes", "No"], answer: { kind: "PANE" } });
    expect(f.classify).not.toHaveBeenCalled();
  });

  it("Φ1.6: with \"Never buy\" on, a card with buy words whose declared hands are not PAYMENT stays the operator's; PAYMENT is declined", async () => {
    const f = await fixture();
    f.clock.neverBuy = true;
    const raised = async (hands: string) => (await f.notifications.raise({ ownerUserId: owner, roomId: room.id, paneId: pane.id, source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION", title: "Andy needs you",
      body: "Upwork", link: {}, dedupeKey: `test:${makeSpaceId("k")}`, payload: { hands, ask: { question: "Buy 20 Upwork Connects ($3.72) for the proposals?", options: ["Yes", "No"], answer: { kind: "NOUS" } } } })).id;
    expect((await f.notifications.get(owner, await raised("PAYMENT")))?.status).toBe("ACKED");
    expect((await f.notifications.get(owner, await raised("DEVICE_APPROVAL")))?.status).toBe("OPEN");
  });

  it("carries where the operator answered from to Nous; Space's own answers carry none (plan clipboard:4TXfIZzj8ITW)", async () => {
    const f = await fixture();
    const id = await f.raise(makeNeedsYouAsk("Which colour?", { kind: "NOUS" }, ["Red", "Blue"], "Blue"));
    const phone = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Mobile Safari/537.36";
    expect((await f.answer(id, { option: "Red" }, { "user-agent": phone, "x-space-client": "app=WEB; view=nous:needs-you; vp=412x915" })).statusCode).toBe(200);
    expect(f.deps.send).toHaveBeenCalledWith(owner, expect.stringContaining("Red"), expect.objectContaining({ person: true,
      client: { app: "WEB", os: "ANDROID", form: "PHONE", view: "nous:needs-you", viewport: "412x915" } }));
    // 2026-11-15 REVIEW 5(a): the card keeps the answering device for failedRepeatHold.
    expect((await f.notifications.get(owner, id))?.payload.answer).toMatchObject({ text: "Red", form: "PHONE" });
  });

  it("operator 21/12 (card a45b56): Approve in person on an agent's queue-approval card holds that grant for the asking pane; Decline holds none", async () => {
    configureQueueOperatorGrants("t".repeat(32));
    const f = await fixture();
    // The operator in person at their browser (isOperatorPerson); the fixture's other requests carry no user.
    f.app.addHook("onRequest", async (request) => { request.user = { role: "ADMIN" } as never; });
    const card = async () => (await f.notifications.raise({ ownerUserId: owner, roomId: room.id, paneId: pane.id, source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION", title: "Andy needs you",
      body: "Lock change", link: {}, dedupeKey: `test:${makeSpaceId("k")}`, payload: { queueOp: "approve:q-20261221-022739-12fa",
        ask: { question: "Γράψε: space-queue approve q-20261221-022739-12fa", options: ["Approve", "Decline"], recommended: "Approve", answer: { kind: "PANE" } } } })).id;
    expect((await f.answer(await card(), { option: "Decline" })).statusCode).toBe(200);
    expect(takePaneQueueGrant(pane.id, "approve:q-20261221-022739-12fa")).toBeNull();
    expect((await f.answer(await card(), { option: "Approve" })).json()).toMatchObject({ routed: "PANE" });
    expect(takePaneQueueGrant(pane.id, "approve:q-20261221-022739-12fa")).toEqual(expect.any(String));
  });

  it("Φ1.3 (3c): the operator's words on a card, recorded by Nous (space_record_operator_answer), take its button's path; only their own later message counts", async () => {
    const f = await fixture();
    const said = (createdAt: string) => ({ id: "nous_msg:op000001", ownerUserId: owner, turnId: null, kind: "OPERATOR", status: "DONE", content: "το μπλε", meta: { person: true }, createdAt }) as NousMessage;
    let rows = [said("2099-01-01T00:00:00.000Z")];
    const tool = operatorAnswerHandler({ listConversation: async () => rows, notifications: { get: (who, id) => f.notifications.get(who, id) },
      answerCard: (who, card, option) => f.late.answers!.recordedAnswer(who, card, option) }, async (_owner, id) => id).space_record_operator_answer;
    const ctx = { owner, turnId: "turn:1", callId: "call:1", traceId: "trace:1" } as never;
    const ask: NeedsYouAsk = { question: "Which colour?", options: ["Red", "Blue"], recommended: "Blue", answer: { kind: "PANE" } };
    const card = await f.raise(ask);
    for (const [args, display] of [[{ card, optionId: "approve" }, "Not one of its answers"], [{ card, optionId: "o2" }, "Not one of its answers"],
      [{ card, decision: "nous_decision:abc12345", optionId: "o1" }, "Name one ask"]] as const) {
      expect(await tool({ ...args, operatorMessageId: "nous_msg:op000001" } as never, ctx)).toMatchObject({ ok: false, refused: true, display });
    }
    rows = [said("2000-01-01T00:00:00.000Z")];
    expect(await tool({ card, optionId: "o1", operatorMessageId: "nous_msg:op000001" }, ctx)).toMatchObject({ ok: false, refused: true, display: "Written before the ask" });
    expect(f.deps.sendToPane).not.toHaveBeenCalled();
    rows = [said("2099-01-01T00:00:00.000Z")];
    expect(await tool({ card, optionId: "o1", operatorMessageId: "nous_msg:op000001" }, ctx)).toMatchObject({ ok: true, display: "Recorded the operator's answer: Blue" });
    expect(f.deps.sendToPane).toHaveBeenCalledWith(owner, room, pane, "Operator's answer to your needs-you (Which colour?): Blue");
    expect(await f.notifications.get(owner, card)).toMatchObject({ status: "ACKED", payload: { answer: { text: "Blue", optionId: "o1", routed: "PANE" } } });
    expect(f.deps.ledger).toHaveBeenLastCalledWith(owner, expect.objectContaining({ predicted: "Blue", answer: "Blue", match: true, ref: card }));
    expect(await tool({ card, optionId: "o0", operatorMessageId: "nous_msg:op000001" }, ctx)).toMatchObject({ ok: true, display: "That card was already answered" });
    // A card Nous answers: the words are already Nous's, so no message goes back to it.
    const nousCard = await f.raise({ ...ask, question: "Which colour for Nous?", answer: { kind: "NOUS" } }, "NEEDS_YOU", "NOUS");
    expect(await tool({ card: nousCard, optionId: "o0", operatorMessageId: "nous_msg:op000001" }, ctx)).toMatchObject({ ok: true });
    expect(f.deps.send).not.toHaveBeenCalled();
    expect(await f.notifications.get(owner, nousCard)).toMatchObject({ status: "ACKED", payload: { answer: { text: "Red", optionId: "o0" } } });
    // The button's own refusal comes back to Nous: a copilot decision takes Approve or Decline only.
    const review = await f.raise({ question: "Send it?", options: ["Later", "Approve"], answer: { kind: "COPILOT_DECISION", copilot: "MAIL", item: "REVIEW", itemId: "mailrev:abc123" } }, "REVIEW_REQUESTED", "MAIL_COPILOT");
    expect(await tool({ card: review, optionId: "o0", operatorMessageId: "nous_msg:op000001" }, ctx)).toMatchObject({ ok: false, refused: true, display: "Not recorded" });
    expect(f.deps.decideCopilot).not.toHaveBeenCalled();
  });

  it("sends a pane's answer as its next prompt, keeps it on the record and acknowledges it once", async () => {
    const f = await fixture();
    const id = await f.raise({ question: "Which colour?", options: ["Red", "Blue"], recommended: "Blue", answer: { kind: "PANE" } });
    const sent = await f.answer(id, { option: "Blue", text: "the darker one" });
    expect(sent.json()).toMatchObject({ routed: "PANE", display: "Sent to Andy: it gets your answer as its next prompt.", notification: { status: "ACKED", payload: { answer: { text: "Blue: the darker one", routed: "PANE" } } } });
    expect(f.deps.sendToPane).toHaveBeenCalledWith(owner, room, pane, "Operator's answer to your needs-you (Which colour?): Blue: the darker one");
    expect((await f.answer(id, { option: "Red" })).statusCode).toBe(409);
    expect((await f.answer(await f.raise({ question: "Which colour?", options: ["Red"], answer: { kind: "PANE" } }), { option: "Green" })).statusCode).toBe(409);
    // Text the safety check holds goes to Nous with the reason instead.
    f.deps.sendToPane.mockResolvedValueOnce({ ok: false, refused: true, display: "Held back", result: "That text asks for a release." });
    expect((await f.answer(await f.raise({ question: "Release?", answer: { kind: "PANE" } }), { text: "promote it" })).json()).toMatchObject({ routed: "NOUS" });
    expect(f.deps.send).toHaveBeenLastCalledWith(owner, "[Alpha · Andy] My answer to \"Release?\": promote it\n(Space did not type it: That text asks for a release.)", { person: true, refs: { roomId: room.id, paneId: pane.id }, client: { app: "UNKNOWN" } });
  });

  it("answers a copilot's question, decides its review, hands a mail to Mail Copilot, acknowledges, and reaches Nous without an ask", async () => {
    const f = await fixture();
    expect((await f.answer(await f.raise({ question: "Greek or English?", options: ["Greek", "English"], answer: { kind: "COPILOT_QUESTION", copilot: "JOB", questionId: "jobq:1" } }), { option: "Greek" })).json())
      .toMatchObject({ routed: "COPILOT_QUESTION", display: "Answered; the copilot continues with it." });
    expect(f.deps.answerCopilot).toHaveBeenCalledWith(owner, { copilot: "JOB", questionId: "jobq:1", paneId: pane.id, answer: "Greek", railBy: "card" });

    const review = await f.raise({ question: "Send the reply?", options: ["Approve", "Decline"], answer: { kind: "COPILOT_DECISION", copilot: "MAIL", item: "REVIEW", itemId: "mailr:1" } });
    expect((await f.answer(review, { text: "no option" })).statusCode).toBe(409);
    expect((await f.answer(review, { option: "Decline", text: "too formal" })).json()).toMatchObject({ routed: "COPILOT_DECISION" });
    expect(f.deps.decideCopilot).toHaveBeenCalledWith(owner, { type: "COPILOT", copilot: "MAIL", item: "REVIEW", itemId: "mailr:1", paneId: pane.id, decision: "reject", note: "too formal" }, "card");
    await f.answer(await f.raise({ question: "Restart nginx?", options: ["Approve", "Decline"], answer: { kind: "COPILOT_DECISION", copilot: "SECURITY", item: "REVIEW", itemId: "secevt:1" } }), { option: "Approve" });
    expect(f.deps.decideCopilot).toHaveBeenLastCalledWith(owner, expect.objectContaining({ copilot: "SECURITY", decision: "approve" }), "card");

    const mail = { question: "What should Mail Copilot do with this mail?", options: ["I handled it", "Ignore it"], answer: { kind: "MAIL_FIX" as const, account: "op@example.com", threadId: "t1" } };
    expect((await f.answer(await f.raise(mail), { text: "Reply that I sign on Monday" })).json()).toMatchObject({ routed: "MAIL_FIX" });
    expect(f.deps.requestMailFix).toHaveBeenCalledWith(owner, pane, { account: "op@example.com", threadId: "t1", note: "Reply that I sign on Monday" });
    expect((await f.answer(await f.raise(mail), { option: "I handled it" })).json()).toMatchObject({ routed: "ACK", display: "Noted: I handled it." });
    expect(f.deps.requestMailFix).toHaveBeenCalledTimes(1);
    // 8/12 audit: a yes/no flag's Yes goes to the copilot with its question, the operator's words after it.
    const ship = { ...mail, question: "Ship the paid order now?", options: ["Yes", "No", "I handled it", "Ignore it"] };
    expect((await f.answer(await f.raise(ship), { option: "Yes", text: "by ACS" })).json()).toMatchObject({ routed: "MAIL_FIX" });
    expect(f.deps.requestMailFix).toHaveBeenLastCalledWith(owner, pane, { account: "op@example.com", threadId: "t1", note: "Ship the paid order now? → Yes. by ACS" });

    expect((await f.answer(await f.raise(null), { text: "Use the staging key" })).json()).toMatchObject({ routed: "NOUS", display: "Sent to Nous about Andy." });
    expect(f.deps.send).toHaveBeenLastCalledWith(owner, "[Alpha · Andy] My answer to \"Pick the colour\": Use the staging key", { person: true, refs: { roomId: room.id, paneId: pane.id }, client: { app: "UNKNOWN" } });
    expect((await f.answer("notification:missing0001", { text: "x" })).statusCode).toBe(404);
    expect((await f.answer(await f.raise(null), {})).statusCode).toBe(422);
  });

  it("treats an Approve with a note of more than a few words on a Mail, Marketing or Freelance review as a redraft: nothing is sent (R20-9)", async () => {
    // Operator P1 30/10 21:15 WIB: "Approve: <another reply>" on mailrev:exampleRev19 sent the old draft unchanged.
    const f = await fixture();
    const decide = (copilot: "MAIL" | "FREELANCE", itemId: string) => ({ question: "Send the reply?", options: ["Approve", "Decline"], answer: { kind: "COPILOT_DECISION" as const, copilot, item: "REVIEW", itemId } });
    const mail = await f.raise(decide("MAIL", "mailrev:exampleRev19"), "REVIEW_REQUESTED", "MAIL_COPILOT", { target: "thread:op@example.com:t9" });
    expect((await f.answer(mail, { option: "Approve", text: "say we ship on Monday, not Friday" })).json())
      .toMatchObject({ routed: "COPILOT_DECISION", display: "Not sent: your note went back to the copilot, which drafts a new version for you to review." });
    expect(f.deps.decideCopilot).toHaveBeenLastCalledWith(owner, expect.objectContaining({ copilot: "MAIL", itemId: "mailrev:exampleRev19", decision: "reject", note: "Redraft requested: say we ship on Monday, not Friday" }), "card");
    expect(f.deps.requestMailFix).toHaveBeenCalledWith(owner, pane, { account: "op@example.com", threadId: "t9",
      note: expect.stringMatching(/^The operator did not approve review mailrev:exampleRev19 as it is; draft it again following their note \(the old draft was not sent\): say we ship on Monday, not Friday$/) });
    await f.answer(await f.raise(decide("FREELANCE", "flmsg:1"), "REVIEW_REQUESTED", "FREELANCE_COPILOT"), { option: "Approve", text: "lower the rate to 45 an hour please" });
    expect(f.deps.briefCopilot).toHaveBeenCalledWith(owner, pane, expect.stringContaining("lower the rate to 45 an hour please"));
    // A short note still approves.
    await f.answer(await f.raise(decide("MAIL", "mailrev:short001"), "REVIEW_REQUESTED", "MAIL_COPILOT", { target: "thread:op@example.com:t10" }), { option: "Approve", text: "looks good" });
    expect(f.deps.decideCopilot).toHaveBeenLastCalledWith(owner, expect.objectContaining({ itemId: "mailrev:short001", decision: "approve", note: "looks good" }), "card");
  });

  it("operator 4/11 18:42 WIB: a value the card asks for (answerKind text) is typed on the card and reaches Nous as the operator's answer", async () => {
    const f = await fixture();
    const id = await f.raise({ question: "Which phone goes on Form A as the applicant's phone?", answerKind: "text", answer: { kind: "NOUS" } }, "NEEDS_HANDS", "NOUS");
    expect((await f.answer(id, { text: "+66 00 000 0000" })).json()).toMatchObject({ routed: "NOUS", display: "Sent to Nous about Andy." });
    expect(f.deps.send).toHaveBeenLastCalledWith(owner, "[Alpha · Andy] My answer to \"Which phone goes on Form A as the applicant's phone?\": +66 00 000 0000",
      { person: true, refs: { roomId: room.id, paneId: pane.id }, client: { app: "UNKNOWN" } });
    expect((await f.notifications.list(owner, { status: "WAITING", limit: 20 })).map((item) => item.id)).not.toContain(id);
  });

  it("Goal 7365014c: recommendedDefault cards log predicted: null and match: null; real recommended and baseRate cards still score", async () => {
    const f = await fixture();
    // Space's derived plan-wait card: raise() recommends nothing on it (30/11, plan clipboard:_PGpeausc0_y), so nothing is predicted.
    const planCard = (await f.notifications.raise({ ownerUserId: owner, roomId: room.id, paneId: null, source: "NOUS", kind: "NEEDS_YOU", severity: "ATTENTION",
      title: "Space Link", body: "Pair the phone", link: { roomId: room.id }, dedupeKey: "nous:plan:clipboard:spaceLink1", telegram: null,
      payload: { planId: "clipboard:spaceLink1", derived: true, what: "Pair the phone", ask: { question: "Pair the phone", options: ["Done"], answer: { kind: "NOUS" } } } }));
    expect(planCard.payload.recommendedDefault).toBeUndefined();
    expect((await f.answer(planCard.id, { option: "Done" })).statusCode).toBe(200);
    expect(f.deps.ledger).toHaveBeenLastCalledWith(owner, expect.objectContaining({ predicted: null, answer: "Done", match: null, ref: planCard.id }));

    // Operator 19-20/12: no default any more; a card nobody recommended on logs predicted: null and match: null.
    const unrecommended = await f.raise({ question: "Check the tab", options: ["Go now", "Not now"], answer: { kind: "NOUS" } }, "NEEDS_HANDS", "NOUS");
    expect((await f.notifications.get(owner, unrecommended))?.payload).not.toHaveProperty("recommendedDefault");
    expect((await f.answer(unrecommended, { option: "Go now" })).statusCode).toBe(200);
    expect(f.deps.ledger).toHaveBeenLastCalledWith(owner, expect.objectContaining({ predicted: null, answer: "Go now", match: null, ref: unrecommended }));
    expect(f.warn.mock.calls.filter(([, message]) => message.startsWith("Needs you card with options"))).toEqual([]);

    // Real producer recommended still scores match: true and match: false.
    const realHit = await f.raise({ question: "Ship now?", options: ["Ship", "Wait"], recommended: "Ship", answer: { kind: "NOUS" } }, "NEEDS_YOU", "NOUS");
    expect((await f.answer(realHit, { option: "Ship" })).statusCode).toBe(200);
    expect(f.deps.ledger).toHaveBeenLastCalledWith(owner, expect.objectContaining({ predicted: "Ship", answer: "Ship", match: true, ref: realHit }));
    const realMiss = await f.raise({ question: "Ship now?", options: ["Ship", "Wait"], recommended: "Ship", answer: { kind: "NOUS" } }, "NEEDS_YOU", "NOUS");
    expect((await f.answer(realMiss, { option: "Wait" })).statusCode).toBe(200);
    expect(f.deps.ledger).toHaveBeenLastCalledWith(owner, expect.objectContaining({ predicted: "Ship", answer: "Wait", match: false, ref: realMiss }));

    // Learned baseRate recommendation (no recommendedDefault) still scores match: true and match: false.
    const fb = await fixture(true, false, async () => ({ option: "Approve", answers: 5 }));
    const baseHit = await fb.raise({ question: "Approve the draft?", options: ["Approve", "Decline"], answer: { kind: "NOUS" } }, "NEEDS_YOU", "NOUS");
    expect((await fb.notifications.get(owner, baseHit))?.payload).toMatchObject({ baseRate: { option: "Approve", answers: 5 }, ask: { recommended: "Approve" } });
    expect((await fb.answer(baseHit, { option: "Approve" })).statusCode).toBe(200);
    expect(fb.deps.ledger).toHaveBeenLastCalledWith(owner, expect.objectContaining({ predicted: "Approve", answer: "Approve", match: true, ref: baseHit }));
    const baseMiss = await fb.raise({ question: "Approve the draft?", options: ["Approve", "Decline"], answer: { kind: "NOUS" } }, "NEEDS_YOU", "NOUS");
    expect((await fb.answer(baseMiss, { option: "Decline" })).statusCode).toBe(200);
    expect(fb.deps.ledger).toHaveBeenLastCalledWith(owner, expect.objectContaining({ predicted: "Approve", answer: "Decline", match: false, ref: baseMiss }));
  });

  it("takes answers from a person only", async () => {
    const f = await fixture(false);
    expect((await f.answer(await f.raise({ question: "Which colour?", answer: { kind: "PANE" } }), { text: "Blue" })).statusCode).toBe(403);
    expect(f.deps.sendToPane).not.toHaveBeenCalled();
  });
});
