// 2/11 (operator 10:16 BKK «κλεισε οτι μπορεις να κανεις εσυ -- και αφησε μονο οτι πραγματικα θες απο εμας!! και φτιαξε/αναβαθμησε τον κωδικα σου
// ωστε να μην ξανασυμβει αυτο!!»: ~32 Needs you cards, about 15 his): every card Nous can handle goes to Nous first, the same topic is one card,
// a Mail flag the operator always handles himself is never raised, and the daily review counts what reached him.
import { describe, expect, it, vi } from "vitest";
import Fastify from "fastify";
import { eventSchema, isNousFirstCard, makeNeedsYouAsk, sameNeedsYouTopic, type NotificationRaiseInput, type Pane, type Room, type SpaceNotification } from "@space/contracts";
import { InMemorySpaceNotificationsRepository } from "@space/db";
import { makeSpaceId, SpaceEventBus } from "@space/runtime";
import { createNotificationService } from "../src/notifications/service.js";
import { registerNousPaneBoardRoutes } from "../src/nous/pane-board-routes.js";
import { baseRateRecommendation } from "../src/nous/pane-notices.js";
import { heldForNousNote, heldQuestionItem } from "../src/nous/copilot-questions.js";
import { itemActed } from "../src/nous/turn-items.js";
import { needsYouLines } from "../src/nous/daily-review.js";
import { heldNeedsHands } from "../src/nous/hands-only.js";
import { parseBody, parseQuery } from "../src/route-parsing.js";

const owner = "user:operator";
const room = { id: "room:alpha0001", name: "Alpha" } as Room;
const pane = { id: "pane:emma00001", paneName: "Emma", title: "Emma", roomId: room.id } as Pane;

function fixture(ledger: Array<{ source: string; kind: string; answer: string }> = []) {
  const raised: SpaceNotification[] = [];
  const inbox: Array<{ key: string; line: string }> = [];
  const late: { answers?: ReturnType<typeof registerNousPaneBoardRoutes> } = {};
  const notifications = createNotificationService({ repository: new InMemorySpaceNotificationsRepository(), eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
    recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }),
    nous: { held: async () => false, raised: (item) => { raised.push(item); }, holdsCopilotQuestions: async () => true, needsHands: heldNeedsHands,
      autoAnswer: async (record) => (await late.answers!.autoAnswer(record))?.notification ?? null, recommend: async (card) => baseRateRecommendation(ledger, card) } });
  late.answers = registerNousPaneBoardRoutes(Fastify(), { routeOptions: {}, owner: async () => owner, parseBody, parseQuery, rememberAlways: async () => {}, alwaysKinds: async () => [],
    assertPerson: () => {}, inbox: async (_owner: string, key: string, line: string) => { inbox.push({ key, line }); }, board: { board: vi.fn(), tick: vi.fn() } as never, notifications, pane: async () => ({ room, pane }),
    answerPrompt: vi.fn(), answerCopilot: vi.fn(), send: vi.fn(), sendToPane: vi.fn(), decideCopilot: vi.fn() } as never);
  const card = (over: Partial<NotificationRaiseInput>): NotificationRaiseInput => ({ ownerUserId: owner, roomId: room.id, paneId: pane.id, source: "MAIL_COPILOT", kind: "NEEDS_USER",
    severity: "ATTENTION", title: "Mail Copilot needs you (Emma)", body: "", link: {}, dedupeKey: `mail-copilot:${makeSpaceId("mailev")}`, telegram: null,
    payload: { ask: makeNeedsYouAsk("What should Mail Copilot do with this mail?", { kind: "MAIL_FIX", account: "a@b.gr", threadId: "t1" }, ["I handled it", "Ignore it"]) }, ...over });
  const waiting = async () => notifications.list(owner, { status: "NEEDS_YOU", limit: 200 });
  return { notifications, raised, inbox, card, waiting };
}

describe("Needs you keeps only what needs the operator (2/11)", () => {
  it("rule 1: every copilot NEEDS_USER and every agent's needs-you go to Nous first; Nous's own cards and hands kinds do not", () => {
    for (const source of ["MAIL_COPILOT", "JOB_COPILOT", "DESIGN", "SECURITY_COPILOT"] as const) expect(isNousFirstCard({ source, kind: "NEEDS_USER", dedupeKey: "k" })).toBe(true);
    expect(isNousFirstCard({ source: "AGENT", kind: "NEEDS_YOU", dedupeKey: "agent:needs-you:pane:x" })).toBe(true);
    expect(isNousFirstCard({ source: "NOUS", kind: "NEEDS_HANDS", dedupeKey: "nous:pane:x" })).toBe(false);
    expect(isNousFirstCard({ source: "BROWSER_HANDOFF", kind: "HANDOFF_REQUESTED", dedupeKey: "k" })).toBe(false);
    expect(isNousFirstCard({ source: "SECURITY_COPILOT", kind: "SECURITY_REVIEW", dedupeKey: "k" })).toBe(false);
  });

  it("operator 4/12: a held agent ask Space raises again as released from Nous reaches the operator's Needs you", async () => {
    const f = fixture();
    const ask = (extra: Record<string, unknown>) => f.card({ source: "AGENT", kind: "NEEDS_YOU", title: "Emma needs you", body: "Pick A or B", dedupeKey: `agent:needs-you:${pane.id}`,
      payload: { ask: { question: "Pick A or B", answer: { kind: "PANE" } }, ...extra } });
    expect((await f.notifications.raise(ask({}), { realert: true })).payload.heldForNous).toBeTruthy();
    const released = await f.notifications.raise(ask({ releasedFromNous: true }), { realert: true });
    expect(released.payload.heldForNous).toBeFalsy();
    expect((await f.waiting()).map((item) => item.id)).toEqual([released.id]);
  });

  it("rule 1: an agent's needs-you is held out of Needs you, stays held when the agent asks again, and a text to its pane is an act on it", async () => {
    const f = fixture();
    const ask = (question: string) => f.card({ source: "AGENT", kind: "NEEDS_YOU", title: "Emma needs you", body: question, dedupeKey: `agent:needs-you:${pane.id}`,
      payload: { ask: { question, answer: { kind: "PANE" } } } });
    const first = await f.notifications.raise(ask("Paste the Baseten API key from the one-time link"), { realert: true });
    expect(first.payload.heldForNous).toBeTruthy();
    expect(await f.waiting()).toEqual([]);
    // The second ask refreshes the same record: still held (a raise replaces the payload), and Nous hears the new ask.
    const again = await f.notifications.raise(ask("Open the Baseten link and paste the key"), { realert: true });
    expect(again).toMatchObject({ id: first.id, body: "Open the Baseten link and paste the key", payload: { heldForNous: first.payload.heldForNous } });
    expect(await f.waiting()).toEqual([]);
    expect(f.raised.map((item) => item.body)).toEqual(["Paste the Baseten API key from the one-time link", "Open the Baseten link and paste the key"]);
    // Its held line tells Nous to do it or have an agent do it, and a text to the pane by its id settles the turn's item.
    expect(heldForNousNote(again)).toContain(`space_send_to_pane {"pane":"${pane.id}"}`);
    const item = heldQuestionItem(again, "line");
    expect(itemActed(item, [{ name: "space_send_to_pane", args: { room: room.id, pane: pane.id, text: "The key is in the Vault" }, ok: true, subjects: [] }])).toBe(true);
    expect(itemActed(item, [{ name: "space_send_to_pane", args: { room: room.id, pane: "pane:other0001", text: "x" }, ok: true, subjects: [] }])).toBe(false);
  });

  it("13/11 19:25 BKK (Iris, public-host Space Link): an agent's needs-you right after the operator answered its pane, or with a code that expires in minutes, shows at once", async () => {
    const f = fixture();
    const ask = (question: string, paneId = pane.id) => f.card({ source: "AGENT", kind: "NEEDS_YOU", paneId, title: "Iris needs you", body: question, dedupeKey: `agent:needs-you:${paneId}`,
      payload: { ask: { question, answer: { kind: "PANE" } } } });
    const ready = await f.notifications.raise(ask("Pair public-host with Space Link now?"), { realert: true });
    expect(ready.payload.heldForNous).toBeTruthy();
    await f.notifications.setStatus(owner, ready.id, "ACKED", { answer: { text: "Ready now", at: new Date().toISOString(), routed: "PANE" } });
    const code = await f.notifications.raise(ask("Type 482 913 on the public-host Space Link page."), { realert: true });
    expect(code.payload.heldForNous).toBeFalsy();
    expect((await f.waiting()).map((item) => item.id)).toContain(code.id);
    // No answer on that pane, but a code that dies in two minutes: shown too; an ordinary ask there is still Nous's first.
    const other = "pane:other0001";
    expect((await f.notifications.raise(ask("Enter the 2-minute pairing code 771 204 on the link page.", other), { realert: true })).payload.heldForNous).toBeFalsy();
    expect((await f.notifications.raise(ask("Which plan should the link use?", "pane:third0001"), { realert: true })).payload.heldForNous).toBeTruthy();
    // Follow-up: codes in seconds (Iris's 120 s code), Greek ones and QR codes show too; a held ask refreshed with a code leaves the hold.
    for (const [question, at] of [["Type the 120 s public-host pairing code 482913.", "pane:fourth001"], ["Ο κωδικός λήγει σε 120 δευτερόλεπτα: 482913", "pane:fifth0001"], ["Scan the QR on the public-host page.", "pane:sixth0001"], ["Type the 120 s Space-Link pairing code 482913.", "pane:sixthb001"], ["Enter the 2 minute one-time code 482913.", "pane:sixthc001"]]) {
      expect((await f.notifications.raise(ask(question!, at), { realert: true })).payload.heldForNous).toBeFalsy();
    }
    // DEV3D-039: seconds and "code" in an ordinary card are no expiring code.
    for (const [question, at] of [["The code review is done; tests ran in 45s. Merge now?", "pane:seventh01"], ["Rewrite the encoder? It takes 30 s per file.", "pane:eighth001"]]) {
      expect((await f.notifications.raise(ask(question!, at), { realert: true })).payload.heldForNous).toBeTruthy();
    }
    // DEV3D-049: a code entered "within" seconds, before it "changes", or «μέσα σε» seconds shows at once too.
    for (const [question, at] of [["Enter the pairing code 482913 within 60 seconds.", "pane:ninth0001"], ["Type the code 482913 on the page before it changes in 30 s.", "pane:tenth0001"], ["Πληκτρολόγησε τον κωδικό 482913 μέσα σε 60 δευτερόλεπτα.", "pane:eleven001"]]) {
      expect((await f.notifications.raise(ask(question!, at), { realert: true })).payload.heldForNous).toBeFalsy();
    }
    const refreshed = await f.notifications.raise(ask("Type the 120 s pairing code 482913 now.", "pane:third0001"), { realert: true });
    expect(refreshed.payload.heldForNous).toBeFalsy();
    expect((await f.waiting()).map((item) => item.id)).toContain(refreshed.id);
  });

  // Operator 5/12 (nous_msg:d8ba6f30): cards 72025/72208 asked him to type a PR text and press Create pull request on a browser pane; 72025 skipped Nous
  // (7 min after his 2FA answer on that pane), 72208 was released by Nous because its "Checked first" line said "signed in". Both reached him as a focus.
  it("5/12 72208: an agent's needs-you to type text and click a button on a browser page stays Nous's, right after an answer too", async () => {
    const f = fixture();
    const target = "url:https://github.com/unocss/unocss/compare/main...oll4com:unocss:fix/runtime-global-exports";
    const ask = (body: string) => f.card({ source: "AGENT", kind: "NEEDS_YOU", title: "Kate needs you", body, dedupeKey: `agent:needs-you:${pane.id}`,
      payload: { ask: { question: "Start now?", options: ["Go now", "Later today"], recommended: "Go now", answer: { kind: "PANE" } },
        browserPage: { paneId: "pane:browser001", roomId: room.id, target }, checked: ["since the answer: new pane is signed in as oll4com with the PR form open"] } });
    const twoFa = await f.notifications.raise(ask("Approve the GitHub 2FA for oll4com on your phone (passkey or GitHub Mobile)."), { realert: true });
    await f.notifications.setStatus(owner, twoFa.id, "ACKED", { answer: { text: "Answered in the page", at: new Date().toISOString(), routed: "PAGE" } });
    const body = "Type the unocss PR title and description in your own words, then click 'Create pull request', in pane pane:browser001 at "
      + `${target.slice(4)}\n\nChecked first:\n• since the answer: new pane is signed in as oll4com with the PR form open`;
    const pr = await f.notifications.raise(ask(body), { realert: true });
    expect(pr.payload.heldForNous).toBeTruthy();
    expect((await f.waiting()).map((item) => item.id)).not.toContain(pr.id);
    // Nous's release (heldAnswer) reads this: the checked evidence is no ask, so a PR text stays Nous's to write.
    expect(heldNeedsHands(pr)).toBe(false);
  });

  // Operator 2/12 (nous_msg:48a2da9a): Mail Copilot's SK885776 stock and price question skipped Nous because the operator had answered that pane minutes before.
  it("keeps a copilot's next question held for Nous after the operator answered its pane; only an agent's next ask shows at once", async () => {
    const f = fixture();
    const first = await f.notifications.raise(f.card({ body: "Hetzner sent invoice 080000000001 for 129,50 €." }), { realert: true });
    expect(first.payload.heldForNous).toBeTruthy();
    await f.notifications.setStatus(owner, first.id, "ACKED", { answer: { text: "Ignore it", at: new Date().toISOString(), routed: "NOUS" } });
    const stock = await f.notifications.raise(f.card({ title: "Υπάρχει σε απόθεμα ο SK885776, σε ποια τιμή και με ποιον χρόνο παράδοσης να απαντήσω στην πελάτισσα;",
      body: "Η Argyro Nathena ζητά ακόμη έναν θερμοστάτη Fan Coil SK885776 (είχε πάρει 4 το 2023)." }), { realert: true });
    expect(stock.payload.heldForNous).toBeTruthy();
    expect(await f.waiting()).toEqual([]);
    const agent = await f.notifications.raise(f.card({ source: "AGENT", kind: "NEEDS_YOU", title: "Emma needs you", body: "Pair public-host with Space Link now?", dedupeKey: `agent:needs-you:${pane.id}`,
      payload: { ask: { question: "Pair public-host with Space Link now?", answer: { kind: "PANE" } } } }), { realert: true });
    expect(agent.payload.heldForNous).toBeFalsy();
  });

  it("rule 2: a second card about the same billing account refreshes the first; resolving either key closes it", async () => {
    const f = fixture();
    const one = await f.notifications.raise(f.card({ body: "Google Cloud billing account 01A2B3-C4D5E6-F7G8H9: the payment failed, update the card", link: { target: "thread:a@b.gr:t1" } }));
    const two = await f.notifications.raise(f.card({ body: "Billing account 01A2B3-C4D5E6-F7G8H9 will be suspended in 3 days", link: { target: "thread:a@b.gr:t2" } }));
    expect(two.id).toBe(one.id);
    expect(two.body).toContain("suspended");
    expect(two.payload.mergedKeys).toEqual([expect.stringMatching(/^mail-copilot:/)]);
    // Nous hears the update of the card it holds; the operator gets no second card.
    expect(f.raised.map((item) => item.id)).toEqual([one.id, one.id]);
    // Another topic on the same pane stays its own card.
    const other = await f.notifications.raise(f.card({ body: "Your example.invalid domain expires on 20/11: renew it", link: { target: "thread:a@b.gr:t3" } }));
    expect(other.id).not.toBe(one.id);
    expect(await f.notifications.resolve(owner, (two.payload.mergedKeys as string[])[0]!)).toBe(1);
    expect((await f.notifications.get(owner, one.id))?.status).toBe("RESOLVED");
    expect((await f.notifications.get(owner, other.id))?.status).toBe("OPEN");
  });

  it("rule 2: the topic test: same thread or page, a shared id or host, or most words; never across panes, sources or into questions", () => {
    const base = { source: "MAIL_COPILOT" as const, kind: "NEEDS_USER", paneId: pane.id, title: "Mail Copilot needs you (Emma)" };
    expect(sameNeedsYouTopic({ ...base, body: "a", link: { target: "thread:x:1" } }, { ...base, body: "b", link: { target: "thread:x:1" } })).toBe(true);
    expect(sameNeedsYouTopic({ ...base, body: "AWS case 172839465 opened" }, { ...base, body: "Reply on AWS case 172839465 waiting" })).toBe(true);
    expect(sameNeedsYouTopic({ ...base, body: "papaki.gr says example.invalid expires" }, { ...base, body: "Renew example.invalid before Friday" })).toBe(true);
    expect(sameNeedsYouTopic({ ...base, body: "Maria (maria@gmail.com) asks to move Friday's lunch" }, { ...base, body: "Your accountant (nikos@gmail.com) needs the VAT receipts" })).toBe(false);
    expect(sameNeedsYouTopic({ ...base, body: "AWS case 172839465 opened" }, { ...base, paneId: "pane:other0001", body: "AWS case 172839465 opened" })).toBe(false);
    expect(sameNeedsYouTopic({ ...base, kind: "QUESTION", body: "AWS case 172839465" }, { ...base, kind: "QUESTION", body: "AWS case 172839465" })).toBe(false);
  });

  it("rule 4: a Mail flag whose base rate is \"I handled it\" (2 answers or more) raises no card and reaches Nous's inbox to act on (5/11)", async () => {
    const answer = { source: "NEEDS_YOU:MAIL_COPILOT", kind: "MAIL_COPILOT:NEEDS_USER", answer: "I handled it" };
    const once = fixture([answer]);
    // One answer is no habit yet: the card is held for Nous like any other.
    expect((await once.notifications.raise(once.card({ body: "example.invalid expires on 20/11" }))).status).toBe("OPEN");
    const f = fixture([answer, answer]);
    const card = await f.notifications.raise(f.card({ body: "Auth0 for Startups approved: activate by 5/11" }));
    expect(card).toMatchObject({ status: "ACKED", payload: { baseRate: { option: "I handled it", answers: 2 }, answer: { text: "I handled it", routed: "NOUS", by: "HANDLED" } } });
    expect(f.raised).toEqual([]);
    expect(await f.waiting()).toEqual([]);
    // The operator's past answers were about earlier mails: Nous gets this one with its summary, account and thread (5/11: Auth0, E2B, Temu closed unread).
    expect(f.inbox).toEqual([{ key: `mail-handled:${card.id}`, line: expect.stringContaining("on a@b.gr, thread t1: Auth0 for Startups approved: activate by 5/11.") }]);
    // Other kinds keep R16-9's five answers.
    expect(baseRateRecommendation([answer, answer].map((row) => ({ ...row, source: "NEEDS_YOU:AGENT", kind: "AGENT:NEEDS_YOU" })), { source: "AGENT", kind: "NEEDS_YOU", options: ["I handled it"] })).toBeNull();
  });

  it("rule 6: the daily review counts Needs you cards, what reached the operator and what closed without him", () => {
    const at = "2026-11-02T03:00:00.000Z";
    const record = (over: Partial<SpaceNotification>): SpaceNotification => ({ id: `notification:${makeSpaceId("n").slice(2)}`, ownerUserId: owner, roomId: room.id, paneId: pane.id,
      source: "MAIL_COPILOT", kind: "NEEDS_USER", severity: "ATTENTION", title: "t", body: "", link: {}, dedupeKey: "k", status: "OPEN", payload: {}, createdAt: at, updatedAt: at,
      readAt: null, ackedAt: null, resolvedAt: null, ...over }) as SpaceNotification;
    const lines = needsYouLines([
      record({ payload: { heldForNous: { until: at } }, status: "RESOLVED" }),
      record({ source: "AGENT", kind: "NEEDS_YOU", payload: { heldForNous: { until: at } }, status: "RESOLVED" }),
      record({ status: "ACKED", payload: { answer: { by: "HANDLED", routed: "NOUS" } } }),
      record({ source: "NOUS", kind: "NEEDS_HANDS" }),
      record({ kind: "MAIL_RECEIVED", severity: "INFO" }),
      record({ createdAt: "2026-10-30T00:00:00.000Z" })
    ], "2026-11-01T03:00:00.000Z");
    expect(lines[0]).toContain("Needs you cards raised: 4; reached the operator: 1; closed without him: 3 (3 never reached him: MAIL_COPILOT 2, AGENT 1); Mail flags his \"I handled it\" base rate gave you to act on: 1; still waiting on him: 1.");
  });
});
