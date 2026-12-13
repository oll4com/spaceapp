// Needs you plan stage 4 (clipboard:wPbwNNNHg2q7, operator 12/12): an answer that asks for more information or reports a problem keeps the
// card open with his words (`payload.back`); the asker's reply comes back onto the same card, and it never ends silently.
import { afterEach, describe, expect, it, vi } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { eventSchema, heldForNous, NEEDS_YOU_BACK_REPLY_MS, NEEDS_YOU_MORE_INFO, needsYouBack, needsYouBackState,
  type NeedsYouAsk, type NotificationRaiseInput, type NousMessage, type Pane, type Room, type SpaceNotification } from "@space/contracts";
import { InMemoryInboxRepository, InMemorySpaceNotificationsRepository } from "@space/db";
import { makeSpaceId, SpaceConflictError, SpaceEventBus, SpaceNotFoundError } from "@space/runtime";
import { ZodError } from "zod";
import { createInboxService } from "../src/inbox/service.js";
import { NEEDS_YOU_BACK_NOBODY, needsYouBackKind } from "../src/notifications/needs-you-back.js";
import { createNotificationService } from "../src/notifications/service.js";
import { focusNeedHold } from "../src/nous/focus-need.js";
import type { BoardPaneInput } from "../src/nous/pane-board.js";
import { registerNousPaneBoardRoutes, type PaneBoardRouteDeps } from "../src/nous/pane-board-routes.js";
import { createNousPaneNotices } from "../src/nous/pane-notices.js";
import { cardAnswerOnly } from "../src/nous/progress.js";
import { createUnansweredWaits } from "../src/nous/unanswered-waits.js";
import { parseBody, parseQuery } from "../src/route-parsing.js";

const owner = "user:operator";
const MIN = 60_000;
const room = { id: "room:alpha0001", name: "Alpha", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null } as unknown as Room;
const pane = { id: "pane:andy0001", paneName: "Andy", title: "Andy", roomId: room.id, mode: "TERMINAL", isClosed: false } as unknown as Pane;
const QUESTION = "Which colour for the invoice header?";
const ask: NeedsYouAsk = { question: QUESTION, options: ["red", "blue"], answer: { kind: "PANE" } };
const recordRoomEvent = async (input: Record<string, unknown>) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() });

describe("needs-you: a question back or a problem report keeps the card open", () => {
  const apps: FastifyInstance[] = [];
  afterEach(async () => { vi.useRealTimers(); await Promise.all(apps.splice(0).map((app) => app.close())); });

  async function fixture() {
    const state = { paneOpen: true, nousOn: true };
    const notifications = createNotificationService({ repository: new InMemorySpaceNotificationsRepository(), eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
      recordRoomEvent: recordRoomEvent as never, nous: { held: async () => false, raised: () => {} } });
    const threads = new InMemoryInboxRepository();
    const inbox = createInboxService({ repository: threads, notifications, requests: { page: async () => ({ requests: [], hasMore: false }) },
      decisions: { list: async () => [], get: async () => null }, paneKept: async () => state.paneOpen, panePlans: async () => new Map() });
    const deps = {
      answerPrompt: vi.fn<PaneBoardRouteDeps["answerPrompt"]>(),
      answerCopilot: vi.fn<PaneBoardRouteDeps["answerCopilot"]>(async () => "Answered; the copilot continues with it."),
      send: vi.fn<PaneBoardRouteDeps["send"]>(async () => ({}) as NousMessage),
      sendToPane: vi.fn<PaneBoardRouteDeps["sendToPane"]>(async () => ({ ok: true, display: "Sent to Andy", result: "ok" })),
      typeCode: vi.fn<PaneBoardRouteDeps["typeCode"]>(async () => null),
      decideCopilot: vi.fn<PaneBoardRouteDeps["decideCopilot"]>(async () => "Approved."),
      ledger: vi.fn<NonNullable<PaneBoardRouteDeps["ledger"]>>(async () => {}),
      inbox: vi.fn<NonNullable<PaneBoardRouteDeps["inbox"]>>(async () => {})
    };
    const app = Fastify();
    apps.push(app);
    app.setErrorHandler((error, _request, reply) => reply.code(error instanceof SpaceNotFoundError ? 404 : error instanceof SpaceConflictError ? 409 : error instanceof ZodError ? 422
      : (error as { statusCode?: number }).statusCode ?? 500).send({ error: (error as Error).message }));
    registerNousPaneBoardRoutes(app, { routeOptions: {}, owner: async () => owner, parseBody, parseQuery, rememberAlways: async () => {}, alwaysKinds: async () => [], assertPerson: () => {},
      board: { board: vi.fn(), tick: vi.fn() } as never, notifications, nousOn: async () => state.nousOn,
      pane: async (_owner, paneId) => state.paneOpen && paneId === pane.id ? { room, pane } : null, ...deps });
    const card = (extra: Partial<NotificationRaiseInput> = {}): NotificationRaiseInput => ({ ownerUserId: owner, roomId: room.id, paneId: pane.id, source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION",
      title: "Andy needs you", body: "Pick the colour of the invoice header", link: {}, dedupeKey: `agent:needs-you:${pane.id}`, telegram: null, payload: { ask }, ...extra });
    const raise = async (extra: Partial<NotificationRaiseInput> = {}) => (await notifications.raise(card(extra))).id;
    /** A card of its own key, so one test can answer several. */
    const fresh = (payload: Record<string, unknown> = { ask }, extra: Partial<NotificationRaiseInput> = {}) => raise({ dedupeKey: `test:${makeSpaceId("k")}`, payload, ...extra });
    const answer = (id: string, payload: Record<string, unknown>) => app.inject({ method: "POST", url: `/api/notifications/${id}/answer`, payload });
    const get = async (id: string) => (await notifications.get(owner, id))!;
    const inNeedsYou = async () => (await notifications.list(owner, { status: "NEEDS_YOU", limit: 50 })).map((item) => item.id);
    const thread = async (id: string) => {
      await inbox.syncNotification(owner, id);
      const row = (await threads.threadOfRef(owner, id))!;
      return { row, events: await threads.events(owner, row.id) };
    };
    return { state, notifications, inbox, deps, card, raise, fresh, answer, get, inNeedsYou, thread };
  }

  it("typed words are a question back only when they clearly ask back; in doubt they are an answer (both polarities)", () => {
    const kind = (input: { text?: string; option?: string; back?: "UNCLEAR" | "PROBLEM" }, payload: Record<string, unknown> = { ask }) =>
      needsYouBackKind({ source: "AGENT", title: "Andy needs you", body: "", payload }, input);
    for (const text of ["Δεν καταλαβαίνω ποιο τιμολόγιο εννοείς", "δεν καταλαβα τι ζητας", "I don't understand what you need from me", "This is not clear", "Ασαφές",
      "Εξήγησέ μου τι θα αλλάξει", "What do you mean by header", "I need more information", "Χρειάζομαι περισσότερες πληροφορίες", "Which invoice is this about?", "ποιο τιμολογιο;"]) {
      expect([text, kind({ text })]).toEqual([text, "UNCLEAR"]);
    }
    // The lead's examples: "understood, go on" with and without accents, and its English twin, are answers.
    for (const text of ["καταλαβα, προχωρα", "Κατάλαβα, προχώρα", "I understand, proceed", "Understood, go on", "red", "ναι", "Use the blue one from last month",
      "Yes, and can you also add the logo to every invoice we send this year?", "Όχι, γιατί να αλλάξει;", "μη μου το εξηγήσεις, προχώρα", "No need to explain it to me, go on"]) {
      expect([text, kind({ text })]).toEqual([text, null]);
    }
    for (const text of ["There is a problem: the page is blank", "Failed", "Απέτυχε", "Need links/steps", "Χρειάζομαι link/βήματα"]) expect([text, kind({ text })]).toEqual([text, "PROBLEM"]);
    // An option is a problem report only when it is one of the preset ones; the button always counts; a field form is never read as words.
    expect(kind({ option: "Failed" })).toBe("PROBLEM");
    expect(kind({ option: "There is a problem", text: "the page is blank" })).toBe("PROBLEM");
    expect(kind({ option: "red" })).toBeNull();
    expect(kind({ option: "Need help from an agent" })).toBeNull();
    expect(kind({ text: "red", back: "UNCLEAR" })).toBe("UNCLEAR");
    expect(kind({ text: '{"Company":"I don\'t understand which one"}' }, { ask: { question: "Which company?", answerKind: "text", fields: [{ label: "Company", type: "text" }], answer: { kind: "PANE" } } })).toBeNull();
  });

  it("pane alive: the button sends his words to the pane with what the card lacks, keeps the card open, and the reply lands on the same card", async () => {
    const f = await fixture();
    const id = await f.raise();
    const reply = await f.answer(id, { text: NEEDS_YOU_MORE_INFO, back: "UNCLEAR" });
    expect(reply.statusCode).toBe(200);
    expect(reply.json()).toMatchObject({ routed: "PANE", display: "Sent to Andy: it gets your answer as its next prompt. The card stays open: Andy's reply comes back on it." });
    // His words exactly as always, then the fixed note naming the brief's gaps.
    const typed = f.deps.sendToPane.mock.calls[0]![3];
    expect(typed).toContain(`Operator's answer to your needs-you (${QUESTION}): ${NEEDS_YOU_MORE_INFO}\nThis is no answer: the operator asked back`);
    expect(typed).toMatch(/Your card stays open and waits 30 minutes for you\. Reply on that same card: .*add what the card lacks: .*why it needs the operator.*Never a new card for it\./);
    let card = await f.get(id);
    expect(card).toMatchObject({ status: "READ", payload: { back: [{ kind: "UNCLEAR", text: NEEDS_YOU_MORE_INFO, at: expect.any(String), to: { kind: "AGENT", name: "Andy" } }] } });
    expect(card.payload.answer).toBeUndefined();
    // It waits on Andy: out of Needs you (like a card held for Nous) while the Thread says whom it waits on.
    expect(heldForNous(card)).toBe(true);
    expect(await f.inNeedsYou()).toEqual([]);
    expect((await f.thread(id)).row).toMatchObject({ waitingFor: "AGENT", closedAt: null });
    expect((await f.thread(id)).events.at(-1)!.ask).toMatchObject({ open: true, forOperator: false, back: { kind: "UNCLEAR", to: "AGENT", who: "Andy", since: needsYouBack(card)[0]!.at } });
    // Nous always gets its line; the ledger writes ASKS_BACK for the card's source, never a hit or a miss.
    expect(f.deps.inbox).toHaveBeenCalledWith(owner, `card-back:${id}`, expect.stringMatching(new RegExp(`asked back .* on Needs-you card ${id} \\(Alpha · Andy\\) "${QUESTION.replace("?", "\\?")}": "${NEEDS_YOU_MORE_INFO}"\\. .*Andy got their words and owes the reply`)));
    expect(f.deps.ledger.mock.calls).toEqual([[owner, { source: "ASKS_BACK:AGENT", kind: "AGENT:NEEDS_YOU", title: QUESTION, predicted: null, answer: NEEDS_YOU_MORE_INFO, match: null, ref: id }]]);
    expect(f.deps.send).not.toHaveBeenCalled();

    // The producer's unchanged refresh keeps his words and is no reply.
    expect(await f.raise()).toBe(id);
    expect(needsYouBackState(await f.get(id))).toMatchObject({ state: "WAITING", entry: { text: NEEDS_YOU_MORE_INFO } });
    // The reply: the same key raised with what was missing is the SAME record, unread again, with his words and what was added.
    const more = "The header is the top band of invoice 2026-041; red is the brand colour, blue matches the new logo.";
    expect(await f.raise({ body: `Pick the colour of the invoice header\n${more}` })).toBe(id);
    card = await f.get(id);
    expect(card).toMatchObject({ id, status: "OPEN", payload: { alertAt: expect.any(String), back: [{ kind: "UNCLEAR", text: NEEDS_YOU_MORE_INFO, repliedAt: expect.any(String), added: more }] } });
    expect(await f.inNeedsYou()).toEqual([id]);
    const after = await f.thread(id);
    expect(after.row.waitingFor).toBe("OPERATOR");
    expect(after.events.at(-1)!.ask).toMatchObject({ forOperator: true });
    expect(after.events.at(-1)!.ask!.back).toBeUndefined();
    // Answered now, it closes as every answer does.
    expect((await f.answer(id, { option: "red" })).json()).toMatchObject({ routed: "PANE", notification: { status: "ACKED", payload: { answer: { text: "red" }, back: [{ repliedAt: expect.any(String) }] } } });
  });

  it("typed words that ask back or report a problem keep the card open; every other answer closes it as before", async () => {
    let f = await fixture();
    const unclear = await f.fresh();
    expect((await f.answer(unclear, { text: "Δεν καταλαβαίνω ποιο τιμολόγιο εννοείς" })).json()).toMatchObject({ routed: "PANE", notification: { status: "READ", payload: { back: [{ kind: "UNCLEAR", text: "Δεν καταλαβαίνω ποιο τιμολόγιο εννοείς" }] } } });
    // Words for Nous keep the card-answer envelope its readers parse; the note after it makes a question back a correction, never exempt as an answer.
    const n = await fixture();
    const nous = await n.fresh({ ask: { ...ask, answer: { kind: "NOUS" } } });
    expect((await n.answer(nous, { text: "What do you mean by header" })).json()).toMatchObject({ routed: "NOUS", notification: { status: "READ", payload: { back: [{ kind: "UNCLEAR", to: { kind: "NOUS", name: "Nous" } }] } } });
    const asked = n.deps.send.mock.calls[0]![1];
    expect(asked).toBe(`[Alpha · Andy] My answer to "${QUESTION}": What do you mean by header\n(Card stays open: the operator asked back (the card was not clear to them: a correction); reply on this same card ${nous}, never a new one.)`);
    expect(cardAnswerOnly(asked)).toBe(false);
    expect(cardAnswerOnly(`[Alpha · Andy] My answer to "${QUESTION}": red`)).toBe(true);
    expect(n.deps.ledger).toHaveBeenLastCalledWith(owner, expect.objectContaining({ source: "ASKS_BACK:AGENT", match: null, ref: nous }));

    // A preset problem on a card that only acknowledged before (Done, all good / There is a problem) goes to Nous instead of "Noted".
    f = await fixture();
    const done = await f.fresh({ ask: { question: "Is the invoice in your mailbox?", options: ["Done, all good", "There is a problem"], answer: { kind: "ACK" } } });
    expect((await f.answer(done, { option: "There is a problem", text: "nothing arrived" })).json()).toMatchObject({ routed: "NOUS",
      display: "Sent to Nous about Andy. The card stays open: Nous's reply comes back on it.", notification: { status: "READ", payload: { back: [{ kind: "PROBLEM", text: "There is a problem: nothing arrived", to: { kind: "NOUS", name: "Nous" } }] } } });
    const problem = f.deps.send.mock.calls.at(-1)![1];
    expect(problem).toBe(`[Alpha · Andy] My answer to "Is the invoice in your mailbox?": There is a problem: nothing arrived\n(Card stays open: the operator reported a problem; reply on this same card ${done}, never a new one.)`);
    // A problem report is still the answer it always was to the ledger (the 7-day "Failed" holds read it); only a question back is ASKS_BACK.
    expect(f.deps.ledger).toHaveBeenLastCalledWith(owner, expect.objectContaining({ source: "NEEDS_YOU:AGENT", answer: "There is a problem: nothing arrived", ref: done }));
    expect(cardAnswerOnly(problem)).toBe(true);
    expect((await f.answer(done, { option: "Done, all good" })).json()).toMatchObject({ routed: "ACK", notification: { status: "ACKED" } });

    for (const input of [{ option: "red" }, { text: "καταλαβα, προχωρα" }, { text: "I understand, proceed" }, { option: "blue", text: "as last time" }]) {
      const id = await f.fresh();
      const closed = (await f.answer(id, input)).json() as { notification: SpaceNotification; display: string };
      expect(closed.notification).toMatchObject({ status: "ACKED", payload: { answer: { text: [input.option, input.text].filter(Boolean).join(": ") } } });
      expect(closed.notification.payload.back).toBeUndefined();
      expect(closed.display).toBe("Sent to Andy: it gets your answer as its next prompt.");
    }
    // A code card takes only its code; a field form is an answer whatever its values say.
    const code = await f.fresh({ ask: { question: "Type the SMS code", code: true, answer: { kind: "PANE" } } });
    expect((await f.answer(code, { text: "I need more information", back: "UNCLEAR" })).statusCode).toBe(409);
    expect(f.deps.typeCode).not.toHaveBeenCalled();
    expect((await f.get(code)).payload.back).toBeUndefined();
  });

  it("pane closed: nothing is refused or lost; Nous gets his words and owes the reply", async () => {
    const f = await fixture();
    const id = await f.raise();
    f.state.paneOpen = false;
    // An answer for a closed pane is refused as before; a question back is not.
    expect((await f.answer(id, { option: "red" })).statusCode).toBe(409);
    const reply = await f.answer(id, { text: "Which invoice is this about?" });
    expect(reply.json()).toMatchObject({ routed: "NOUS", display: "Sent to Nous. The card stays open: Nous's reply comes back on it." });
    expect(f.deps.sendToPane).not.toHaveBeenCalled();
    expect(f.deps.send.mock.calls[0]![1]).toBe(`My answer to "${QUESTION}": Which invoice is this about?\n(Card stays open: the operator asked back (the card was not clear to them: a correction); reply on this same card ${id}, never a new one.)`);
    expect(await f.get(id)).toMatchObject({ status: "READ", payload: { back: [{ kind: "UNCLEAR", text: "Which invoice is this about?", to: { kind: "NOUS", name: "Nous" } }] } });
    expect(f.deps.inbox).toHaveBeenCalledWith(owner, `card-back:${id}`, expect.stringContaining("The reply is yours: raise the same card again"));
    expect(await f.inNeedsYou()).toEqual([]);
    expect((await f.thread(id)).events.at(-1)!.ask).toMatchObject({ forOperator: false, back: { to: "NOUS", who: "Nous" } });
  });

  it("Nous's own reply to a question back on an agent's card lands on that card, its note first", async () => {
    const f = await fixture();
    const id = await f.raise();
    f.state.paneOpen = false;
    await f.answer(id, { text: "Which invoice is this about?" });
    const notices = createNousPaneNotices({ notifications: f.notifications, ledger: async () => [] });
    const waiting = (await notices.open(owner)).find((card) => card.id === id)!;
    const released = await notices.release(owner, waiting, [{ text: "It is invoice 2026-041, the one for the March order." }]);
    expect(released).toMatchObject({ id, status: "OPEN", body: expect.stringMatching(/^Nous: It is invoice 2026-041/),
      payload: { back: [{ text: "Which invoice is this about?", repliedAt: expect.any(String), added: "Nous: It is invoice 2026-041, the one for the March order." }] } });
    expect(await f.inNeedsYou()).toEqual([id]);
  });

  it("Nous off: Space answers on the card itself, which stays in Needs you and points to Show everything", async () => {
    const f = await fixture();
    const id = await f.raise();
    f.state.paneOpen = false;
    f.state.nousOn = false;
    const reply = await f.answer(id, { text: NEEDS_YOU_MORE_INFO, back: "UNCLEAR" });
    expect(reply.json()).toMatchObject({ routed: "NOUS", display: `Kept on the card, which stays in Needs you: ${NEEDS_YOU_BACK_NOBODY}` });
    expect(NEEDS_YOU_BACK_NOBODY).toContain("Show everything");
    const card = await f.get(id);
    expect(card.payload.back).toEqual([{ kind: "UNCLEAR", text: NEEDS_YOU_MORE_INFO, at: expect.any(String), to: { kind: "SPACE", name: "Space" }, repliedAt: expect.any(String), added: NEEDS_YOU_BACK_NOBODY }]);
    expect(needsYouBackState(card)!.state).toBe("REPLIED");
    expect(await f.inNeedsYou()).toEqual([id]);
    expect((await f.thread(id)).events.at(-1)!.ask!.back).toBeUndefined();
    // His words are still kept in Nous's conversation for when it is on again.
    expect(f.deps.send).toHaveBeenCalledWith(owner, expect.stringContaining(`: ${NEEDS_YOU_MORE_INFO}`), expect.anything());
    // With the pane alive the agent itself owes the reply, Nous on or off; a card whose answers go to Nous gets Space's own reply and waits on the operator.
    const live = await fixture();
    live.state.nousOn = false;
    const other = await live.raise();
    expect((await live.answer(other, { text: NEEDS_YOU_MORE_INFO, back: "UNCLEAR" })).json()).toMatchObject({ routed: "PANE", notification: { payload: { back: [{ to: { kind: "AGENT", name: "Andy" } }] } } });
    const off = await fixture();
    off.state.nousOn = false;
    const toNous = await off.raise({ payload: { ask: { ...ask, answer: { kind: "NOUS" } } } });
    expect((await off.answer(toNous, { text: "Failed" })).json()).toMatchObject({ routed: "NOUS", notification: { payload: { back: [{ kind: "PROBLEM", to: { kind: "SPACE" }, added: NEEDS_YOU_BACK_NOBODY }] } } });
    expect((await off.thread(toNous)).row.waitingFor).toBe("OPERATOR");
  });

  it("the limit: with no reply in NEEDS_YOU_BACK_REPLY_MS the card is back in Needs you as No reply, alerts once, and joins Nous's unanswered waits", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t0 = Date.parse("2026-12-12T09:00:00.000Z");
    vi.setSystemTime(t0);
    const f = await fixture();
    const id = await f.raise();
    await f.answer(id, { text: NEEDS_YOU_MORE_INFO, back: "UNCLEAR" });
    const waits = createUnansweredWaits({ lastWorkReport: async () => null, promptedAt: () => -Infinity, nousCard: () => false });
    const board = async (): Promise<BoardPaneInput[]> => [{ room, pane, state: "idle", model: null, report: null, plan: null, check: null, notifications: [await f.get(id)], decisions: [], copilotItems: [], waitingWork: 0 } as unknown as BoardPaneInput];
    vi.setSystemTime(t0 + NEEDS_YOU_BACK_REPLY_MS - MIN);
    expect(await f.inNeedsYou()).toEqual([]);
    expect(await f.notifications.backNoReply(owner)).toBe(0);
    expect(await waits.due(owner, await board(), Date.now())).toEqual([]);

    vi.setSystemTime(t0 + NEEDS_YOU_BACK_REPLY_MS + MIN);
    // By the clock alone it is back, whether or not the sweep ran.
    expect(needsYouBackState(await f.get(id), Date.now())!.state).toBe("NO_REPLY");
    expect(await f.inNeedsYou()).toEqual([id]);
    expect(await f.notifications.backNoReply(owner)).toBe(1);
    const card = await f.get(id);
    expect(card).toMatchObject({ id, status: "OPEN", payload: { alertAt: new Date(t0 + NEEDS_YOU_BACK_REPLY_MS + MIN).toISOString(), back: [{ text: NEEDS_YOU_MORE_INFO, to: { name: "Andy" }, noReplyAt: expect.any(String) }] } });
    expect(card.payload.back).toHaveLength(1);
    expect(await f.notifications.backNoReply(owner)).toBe(0);
    await f.inbox.tick(owner);
    expect((await f.thread(id)).row.waitingFor).toBe("OPERATOR");
    const items = await waits.due(owner, await board(), Date.now());
    expect(items).toEqual([expect.objectContaining({ key: `wait-back:${id}:${new Date(t0).toISOString()}`, kind: "WAIT", pane: pane.id })]);
    expect(items[0]!.line).toContain(`the operator asked back on Needs-you card ${id} at 09:00 UTC ("${NEEDS_YOU_MORE_INFO}") and Andy did not reply in 30 minutes`);
    expect(items[0]!.line).toContain('back in their Needs you as "No reply from Andy"');
    waits.listed(items, Date.now());
    expect(await waits.due(owner, await board(), Date.now() + MIN)).toEqual([]);
    // A late reply still lands on that same card.
    expect(await f.raise({ body: "Pick the colour of the invoice header\nIt is invoice 2026-041." })).toBe(id);
    expect(needsYouBackState(await f.get(id), Date.now())).toMatchObject({ state: "REPLIED", entry: { added: "It is invoice 2026-041.", noReplyAt: expect.any(String) } });
    expect(await waits.due(owner, await board(), Date.now() + 2 * 60 * MIN)).toEqual([]);
  });

  it("a card closed while its asker owes the reply writes an UPDATE with the reason on the same Thread; his own later answer does not", async () => {
    const f = await fixture();
    const id = await f.raise();
    await f.answer(id, { text: "Which invoice is this about?" });
    const open = await f.thread(id);
    expect(await f.notifications.resolve(owner, `agent:needs-you:${pane.id}`, "the pane said it no longer needs the operator (needs-you --needs none)")).toBe(1);
    const closed = await f.thread(id);
    expect(closed.row.id).toBe(open.row.id);
    const news = closed.events.filter((event) => event.type === "UPDATE");
    expect(news).toEqual([expect.objectContaining({ actor: "Space", priority: "ATTENTION", title: "Closed before your question was answered: Question from Andy",
      body: 'You wrote: "Which invoice is this about?"\nAndy had not replied. Why it closed: the pane said it no longer needs the operator (needs-you --needs none).' })]);
    // Written once, however often the record is mirrored again.
    expect((await f.thread(id)).events.filter((event) => event.type === "UPDATE")).toHaveLength(1);

    const own = await f.fresh();
    await f.answer(own, { text: NEEDS_YOU_MORE_INFO, back: "UNCLEAR" });
    await f.thread(own);
    expect((await f.answer(own, { option: "red" })).json()).toMatchObject({ notification: { status: "ACKED" } });
    expect((await f.thread(own)).events.filter((event) => event.type === "UPDATE")).toEqual([]);
  });

  it("the 2-hour holds do not block a reply the operator is owed (R16-2 for Nous's cards, focus-need (d) for an agent's)", async () => {
    // R16-2: Nous may not ask again what he answered on a card in the last 2 hours; the reply to his problem report on that open card is no second ask.
    const service = createNotificationService({ repository: new InMemorySpaceNotificationsRepository(undefined, true), eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
      recordRoomEvent: recordRoomEvent as never, nous: { held: async () => false, raised: () => {} } });
    const rows: Array<{ source: string; title: string; answer: string; at: string; ref: string }> = [];
    const notices = createNousPaneNotices({ notifications: service, ledger: async () => rows });
    const question = "Turn on the allowance switches in Settings now?";
    const notify = (text: string) => notices.notify(owner, room, pane, { room: "Alpha", pane: "Andy", title: "Allowances", checked: ["Settings: two of the four switches are still off"],
      items: [{ text, question, about: "A choice the operator has met before (test)", why: "Only the operator turns his own allowances on", effects: ["I go on with them on", "They stay off"], options: ["Yes", "No"], recommended: "Yes" }] });
    expect((await notify("The allowance switches.")).ok).toBe(true);
    const [card] = await service.list(owner, { status: "WAITING", limit: 5 });
    rows.push({ source: "NEEDS_YOU:NOUS", title: question, answer: "There is a problem: the Settings page is blank", at: new Date(Date.now() - 5 * MIN).toISOString(), ref: card!.id });
    expect(await notify("The allowance switches, in Settings under Nous.")).toMatchObject({ ok: false, refused: true, display: "The operator already answered this" });
    await service.setStatus(owner, card!.id, "READ", { back: [{ kind: "PROBLEM", text: "There is a problem: the Settings page is blank", at: new Date(Date.now() - 5 * MIN).toISOString(), to: { kind: "NOUS", name: "Nous" } }] });
    expect((await notify("The allowance switches, in Settings under Nous: reload the page first, it was fixed.")).ok).toBe(true);
    const [same, ...others] = await service.list(owner, { status: "WAITING", limit: 5 });
    expect(others).toEqual([]);
    expect(same).toMatchObject({ id: card!.id, status: "OPEN", payload: { back: [{ kind: "PROBLEM", repliedAt: expect.any(String), added: expect.stringContaining("reload the page first") }] } });

    // Focus-need (d): an agent's card about what he answered on the pane in the last 2 hours is held, unless its open card owes him a reply.
    const now = Date.parse("2026-12-12T05:00:00Z");
    const agentCard: NotificationRaiseInput = { ownerUserId: owner, roomId: room.id, paneId: pane.id, source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION", title: "Andy needs you",
      body: "Approve the Upwork 2FA request for someone@example.invalid on the phone again", link: { roomId: room.id, paneId: pane.id }, dedupeKey: null, telegram: null, payload: {} };
    const answered = { ...agentCard, id: "notification:1", status: "ACKED", body: "Approve the Upwork 2FA request for someone@example.invalid on the phone", createdAt: "2026-12-12T04:10:00Z",
      payload: { answer: { text: "I approved it", at: "2026-12-12T04:20:00Z", routed: true } } } as unknown as SpaceNotification;
    const owing = { ...answered, id: "notification:2", status: "READ", payload: { back: [{ kind: "UNCLEAR", text: "Which request?", at: "2026-12-12T04:50:00Z", to: { kind: "AGENT", name: "Andy" } }] } } as unknown as SpaceNotification;
    const hold = (cards: SpaceNotification[]) => focusNeedHold({ latestAttempt: async () => null, agentCards: async () => cards, now: () => now }, agentCard);
    expect(await hold([answered])).toMatch(/the operator answered this at 04:20 UTC/);
    expect(await hold([answered, owing])).toBeNull();
    // Once replied (or closed), the hold is back.
    expect(await hold([answered, { ...owing, status: "RESOLVED" } as SpaceNotification])).toMatch(/the operator answered this/);
  });
});
