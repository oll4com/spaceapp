import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// 2/11 (operator 10:16 BKK «κλεισε οτι μπορεις να κανεις εσυ -- και αφησε μονο οτι πραγματικα θες απο εμας!! και φτιαξε/αναβαθμησε τον κωδικα σου
// ωστε να μην ξανασυμβει αυτο!!»: ~32 Needs you cards, about 15 his): every card Nous can handle goes to Nous first, the same topic is one card,
// a Mail flag the operator always handles himself is never raised, and the daily review counts what reached him.
import { describe, expect, it, vi } from "vitest";
import Fastify from "fastify";
import { eventSchema, isNousFirstCard, makeNeedsYouAsk, needsYouBlockingGaps, needsYouBrief, sameNeedsYouTopic, type NotificationRaiseInput, type Pane, type Room, type SpaceNotification } from "@space/contracts";
import { InMemorySpaceNotificationsRepository } from "@space/db";
import { makeSpaceId, SpaceEventBus } from "@space/runtime";
import { createNotificationService } from "../src/notifications/service.js";
import { remakeNeedsYouCard } from "../src/notifications/needs-you-remake.js";
import { registerNousPaneBoardRoutes } from "../src/nous/pane-board-routes.js";
import { baseRateRecommendation } from "../src/nous/pane-notices.js";
import { heldCardLine, heldForNousNote, heldQuestionItem, sweepCopilotQuestions } from "../src/nous/copilot-questions.js";
import { createNousPaneNotices } from "../src/nous/pane-notices.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";
import { itemActed } from "../src/nous/turn-items.js";
import { nousReads } from "../src/nous/nous-reads.js";
import { needsYouLines } from "../src/nous/daily-review.js";
import { heldNeedsHands } from "../src/nous/hands-only.js";
import { parseBody, parseQuery } from "../src/route-parsing.js";
import { kindRead } from "./support/text-read-fake.js";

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
      expiringCode: async (card) => { const read = await kindRead("EXPIRING_CODE", "482913", "771 204", "Scan the QR")({ question: "", kinds: ["EXPIRING_CODE", "OTHER"], text: `${card.title}\n${card.body}` }); return read?.kind !== "OTHER"; },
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

  it("a card's code reads as expiring when the model says so or gives no answer, and as Nous's first only when it says OTHER", async () => {
    const root = mkdtempSync(join(tmpdir(), "nous-reads-"));
    writeFileSync(join(root, "key"), "test-key");
    const reads = (over: Record<string, unknown> = {}) => nousReads({ instance: "dev", publicDistribution: false, browserEvidenceArtifactRoot: root, codexLbBaseUrl: "http://gateway.test/v1", codexLbKeyFile: join(root, "key"), ...over } as never);
    vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init: { body: string }) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ kind: init.body.includes("482913") ? "EXPIRING_CODE" : "OTHER", confidence: 0.9 }) } }] }), { status: 200, headers: { "content-type": "application/json" } })));
    try {
      expect(await reads().expiringCode({ title: "Iris needs you", body: "Type 482913 within 60 seconds." })).toBe(true);
      expect(await reads().expiringCode({ title: "Iris needs you", body: "Which plan should the link use?" })).toBe(false);
      expect(await reads({ codexLbBaseUrl: null }).expiringCode({ title: "Iris needs you", body: "Which plan next?" })).toBe(true);
    } finally { vi.unstubAllGlobals(); rmSync(root, { recursive: true, force: true }); }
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
    // Since 12/12 (stage 5) a copilot NEEDS_USER card's topic is its question, so another topic asks its own.
    const other = await f.notifications.raise(f.card({ body: "Your example.invalid domain expires on 20/11: renew it", link: { target: "thread:a@b.gr:t3" },
      payload: { ask: makeNeedsYouAsk("Renew the example.invalid domain before 20/11?", { kind: "MAIL_FIX", account: "a@b.gr", threadId: "t3" }, ["I handled it", "Ignore it"]) } }));
    expect(other.id).not.toBe(one.id);
    expect(await f.notifications.resolve(owner, (two.payload.mergedKeys as string[])[0]!)).toBe(1);
    expect((await f.notifications.get(owner, one.id))?.status).toBe("RESOLVED");
    expect((await f.notifications.get(owner, other.id))?.status).toBe("OPEN");
  });

  it("a card marked ownTopic (a mail's re-asked Needs you) never folds into another by topic, nor another into it (12/12: 63 re-asks became one card)", async () => {
    const f = fixture();
    const body = "Google Cloud billing account 01A2B3-C4D5E6-F7G8H9: the payment failed, update the card";
    const one = await f.notifications.raise(f.card({ body, link: { target: "thread:a@b.gr:t1" }, payload: { ...f.card({}).payload, ownTopic: true } }));
    const two = await f.notifications.raise(f.card({ body, link: { target: "thread:a@b.gr:t2" }, payload: { ...f.card({}).payload, ownTopic: true } }));
    const three = await f.notifications.raise(f.card({ body, link: { target: "thread:a@b.gr:t3" } }));
    expect(new Set([one.id, two.id, three.id]).size).toBe(3);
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

  it("stage 10 (plan clipboard:wPbwNNNHg2q7): the daily review names incomplete briefs that reached the operator, questions back and their replies, and closes without him", () => {
    const at = "2026-12-12T03:00:00.000Z";
    const since = "2026-12-12T00:00:00.000Z";
    const minutes = (n: number) => new Date(Date.parse(at) + n * 60_000).toISOString();
    const record = (over: Partial<SpaceNotification>): SpaceNotification => ({ id: `notification:${makeSpaceId("n").slice(2)}`, ownerUserId: owner, roomId: room.id, paneId: pane.id,
      source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION", title: "Renew the example.test domain?", body: "", link: {}, dedupeKey: "k", status: "OPEN", payload: {}, createdAt: at, updatedAt: at,
      readAt: null, ackedAt: null, resolvedAt: null, ...over }) as SpaceNotification;
    const brief = (why: string) => ({ brief: { subject: "The example.test domain", origin: { source: "AGENT", room: "Alpha", triggers: [] }, why, gaps: [] } });
    expect(needsYouLines([], since).slice(1)).toEqual([
      "- Needs you cards that reached the operator with an incomplete brief (target 0): 0",
      "- Questions back on Needs you cards (\"I need more information\" or a problem): 0; answered by the pane or Nous they went to within 30 minutes: 0",
      "- Closed without the operator's answer, by who and why: 0"
    ]);
    const back = (to: "AGENT" | "NOUS" | "SPACE", asked: string, repliedAt?: string) => ({ kind: "UNCLEAR", text: "Which account?", at: asked, to: { kind: to, name: to }, ...(repliedAt ? { repliedAt } : {}) });
    const lines = needsYouLines([
      record({ payload: brief("Only the operator can pay for it") }),
      record({}),
      record({ payload: { ...brief(""), heldForNous: { until: at }, releasedFromNous: at } }),
      record({ payload: { heldForNous: { until: at } }, status: "RESOLVED" }),
      record({ payload: { ...brief("Only the operator can pay for it"), back: [back("AGENT", "2026-12-11T23:00:00.000Z"), back("AGENT", at, minutes(10)), back("NOUS", at, minutes(45)), back("SPACE", at, at)] } }),
      record({ status: "RESOLVED", payload: { ...brief("Only the operator can pay for it"), resolvedBy: "nous", resolvedReason: "the pane finished it" } }),
      record({ status: "RESOLVED", payload: { ...brief("Only the operator can pay for it"), resolvedBy: "nous", resolvedReason: "the pane finished it" } }),
      record({ source: "MAIL_COPILOT", kind: "NEEDS_USER", status: "RESOLVED", payload: { ...brief("Only the operator can pay for it"), resolvedReason: "you handled its mail thread in Mail" } }),
      record({ status: "RESOLVED", payload: { ...brief("Only the operator can pay for it"), answer: { text: "Renew it" } } })
    ], since);
    expect(lines.slice(1)).toEqual([
      "- Needs you cards that reached the operator with an incomplete brief (target 0): 2 (by gap: SUBJECT 1, WHY 2, ORIGIN 1). Each one's producer wrote a card without what, why or where: fix it there.",
      "- Questions back on Needs you cards (\"I need more information\" or a problem): 3; answered by the pane or Nous they went to within 30 minutes: 1 (1 Space answered itself: no pane or Nous could). Each one not answered in time left the operator waiting: name why.",
      "- Closed without the operator's answer, by who and why: 4 (\"Agent · no reason was recorded\" 1; \"Nous · the pane finished it\" 2; \"Mail Copilot · you handled its mail thread in Mail\" 1). A close with no reason is its closer's miss."
    ]);
  });
});

describe("12/12 (plan clipboard:wPbwNNNHg2q7 stage 6): a card that arrives without its brief is held for Nous to complete, never refused and never lost", () => {
  const HOUR = 3_600_000;
  const START = Date.parse("2026-12-12T09:00:00.000Z");
  const fullRoom = { ...room, kind: "WORKSPACE", ownerUserId: owner } as Room;
  const fullPane = { ...pane, mode: "TERMINAL", isClosed: false } as unknown as Pane;
  function gate(holds = true) {
    let at = START;
    const now = () => new Date(at).toISOString();
    const service = createNotificationService({ repository: new InMemorySpaceNotificationsRepository(now, true), eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never, now,
      recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: now() }),
      nous: { held: async () => false, raised: () => {}, holdsCopilotQuestions: async () => holds, needsHands: heldNeedsHands } });
    const nous = createNousTools({ rooms: async () => [fullRoom], listPanes: async () => [fullPane], notifications: service, paneNotices: createNousPaneNotices({ notifications: service }) } as unknown as NousToolDeps);
    // An agent's ask that reached raise with no subject and no why (a source whose error nobody reads: a Space timer, a signature request).
    const ask = (over: Partial<NotificationRaiseInput> = {}, payload: Record<string, unknown> = {}): NotificationRaiseInput => ({ ownerUserId: owner, roomId: room.id, paneId: pane.id, source: "AGENT",
      kind: "NEEDS_YOU", severity: "ATTENTION", title: "Emma needs you", body: "", link: { roomId: room.id, paneId: pane.id }, dedupeKey: `agent:needs-you:${pane.id}`, telegram: null,
      payload: { ask: { question: "Sign in to the Acme partner portal in Emma's browser", options: ["Done", "Failed"], answer: { kind: "PANE" } }, ...payload }, ...over });
    const shown = async () => (await service.list(owner, { status: "NEEDS_YOU", limit: 50 })).map((item) => item.id);
    // The sweep as Nous's wiring runs it each minute: Nous saw the card in two turns, and a card that needs no hands stays Nous's (5/12).
    const sweep = () => sweepCopilotQuestions({ notifications: service, sources: ["AGENT"], openItemIds: async () => new Set(), paneKept: async () => true, holds: async () => holds, shown: () => 2,
      rewake: async () => {}, needsHands: heldNeedsHands, missingSince: new Map(), now: () => at });
    const focus = (extra: Record<string, unknown>) => nous.execute("space_focus_pane", { hands: "SIGN_IN", room: "Alpha", pane: "Emma", reason: "Sign in to the Acme partner portal as the company admin", checked: ["Vault: no Acme login"], ...extra },
      { owner, turnId: "turn:1", callId: "call:1", traceId: "trace:1" });
    return { service, ask, shown, sweep, focus, tick: (ms: number) => { at += ms; }, at: () => at };
  }
  const STATED = { about: "The Acme partner portal of the company account, where March's payout waits", why: "Only you hold the phone its sign-in texts" };

  it("holds it on the same clock with what it lacks; Nous may not show it until its note says that, and then it shows complete", async () => {
    const f = gate();
    const card = await f.service.raise(f.ask());
    expect(card.payload.heldForNous).toEqual({ until: new Date(START + HOUR).toISOString(), reason: "brief incomplete: SUBJECT, WHY" });
    expect(await f.shown()).toEqual([]);
    expect(heldCardLine(card)).toContain("Its brief is incomplete (SUBJECT, WHY)");
    // A note without them: refused by field, with an example; the card stays held.
    const refused = await f.focus({});
    expect(refused).toMatchObject({ ok: false, refused: true, display: "The pane's held card stays held",
      result: expect.stringMatching(/did not say what it is about, why it needs the operator.*`about` is missing.*e\.g\..*`why` is missing.*Nothing was shown\.$/s) });
    expect(await f.focus({ about: STATED.about })).toMatchObject({ ok: false, result: expect.stringMatching(/^(?!.*`about` is missing).*`why` is missing/s) });
    expect((await f.service.get(owner, card.id))!.payload.heldForNous).toBeTruthy();
    expect(await f.shown()).toEqual([]);
    // Completed: shown at once, the brief rebuilt from Nous's words, nothing left that holds a card.
    expect(await f.focus(STATED)).toMatchObject({ ok: true, display: "Showed the pane's held card to the operator" });
    const released = (await f.service.get(owner, card.id))!;
    expect(released.payload.heldForNous).toBeUndefined();
    expect(await f.shown()).toEqual([card.id]);
    expect(needsYouBrief(released)).toMatchObject({ subject: STATED.about, why: STATED.why });
    expect(needsYouBlockingGaps(released)).toEqual([]);
  });

  it("a card that says what it is about and why is held as before, with no reason; a held card's refresh keeps the reason its new words earn", async () => {
    const f = gate();
    const complete = await f.service.raise(f.ask({}, { why: STATED.why, ask: { question: "Sign in to the Acme partner portal in Emma's browser", about: STATED.about, answer: { kind: "PANE" } } }));
    expect(complete.payload.heldForNous).toEqual({ until: new Date(START + HOUR).toISOString() });
    // Its agent asks again without them while it is held: the same hold, now with the reason; and complete again: without it.
    expect((await f.service.raise(f.ask())).payload.heldForNous).toEqual({ until: new Date(START + HOUR).toISOString(), reason: "brief incomplete: SUBJECT, WHY" });
    expect((await f.service.raise(f.ask({}, { what: STATED.about, why: STATED.why }))).payload.heldForNous).toEqual({ until: new Date(START + HOUR).toISOString() });
  });

  it("the hold never outlives the hour: left alone, the card reaches the operator with its gaps written on it; a card that needs no hands stays Nous's as before (5/12)", async () => {
    const f = gate();
    const card = await f.service.raise(f.ask());
    f.tick(HOUR - 60_000);
    expect(await f.sweep()).toEqual({ resolved: 0, released: 0 });
    f.tick(2 * 60_000);
    expect(await f.sweep()).toEqual({ resolved: 0, released: 1 });
    const out = (await f.service.get(owner, card.id))!;
    expect(out.payload.heldForNous).toBeUndefined();
    expect(await f.shown()).toEqual([card.id]);
    expect(needsYouBrief(out).gaps).toEqual(expect.arrayContaining(["SUBJECT", "WHY"]));
    // The gate adds nothing to the existing rule: a question Nous can answer is woken hourly, with or without a reason.
    const g = gate();
    const plain = await g.service.raise(g.ask({}, { ask: { question: "Which colour ships?", options: ["Red", "Blue"], answer: { kind: "PANE" } } }));
    g.tick(HOUR + 60_000);
    expect(await g.sweep()).toEqual({ resolved: 0, released: 0, rewoken: 1 });
    expect((await g.service.get(owner, plain.id))!.payload.heldForNous).toMatchObject({ reason: "brief incomplete: SUBJECT, WHY", until: new Date(g.at() + HOUR).toISOString() });
  });

  it("with Nous off or paused nothing is held: the card reaches the operator at once with its gaps written on it", async () => {
    const f = gate(false);
    const card = await f.service.raise(f.ask());
    expect(card.payload.heldForNous).toBeUndefined();
    expect(await f.shown()).toEqual([card.id]);
    expect(needsYouBrief(card).gaps).toEqual(expect.arrayContaining(["SUBJECT", "WHY"]));
    // Nous paused while it holds one: the next sweep releases it, gaps and all.
    let holds = true;
    const g = gate();
    const held = await g.service.raise(g.ask());
    holds = false;
    expect(await sweepCopilotQuestions({ notifications: g.service, sources: ["AGENT"], openItemIds: async () => new Set(), paneKept: async () => true, holds: async () => holds, missingSince: new Map(), now: g.at }))
      .toEqual({ resolved: 0, released: 1 });
    expect(await g.shown()).toEqual([held.id]);
  });

  it("only a new card is held: a refresh of a card the operator sees, and a brief rebuild, never move it back behind Nous", async () => {
    const f = gate();
    const card = await f.service.raise(f.ask());
    f.tick(HOUR + 60_000);
    await f.sweep();
    expect(await f.shown()).toEqual([card.id]);
    const again = await f.service.raise(f.ask({ body: "Still waiting on the sign-in." }));
    expect(again.id).toBe(card.id);
    expect(again.payload.heldForNous).toBeUndefined();
    expect((await f.service.remake(again, remakeNeedsYouCard)).card.payload.heldForNous).toBeUndefined();
    expect(await f.shown()).toEqual([card.id]);
  });

  it("task 6: a one-time code, an URGENT card, a deadline under 12 h and a browser handoff are never held for their brief", async () => {
    const f = gate();
    const reason = async (over: Partial<NotificationRaiseInput>, payload: Record<string, unknown>) => (await f.service.raise(f.ask({ dedupeKey: `agent:needs-you:${makeSpaceId("pane")}`, ...over }, payload))).payload.heldForNous as { reason?: string } | undefined;
    // The existing Nous-first hour still applies to a code or a deadline card; the gate adds no reason, so nothing refuses its release.
    expect(await reason({}, { ask: { question: "Type the code Acme texted you", code: true, answer: { kind: "PANE" } } })).toEqual({ until: new Date(START + HOUR).toISOString() });
    const soon = (hours: number) => ({ ask: { question: "Which colour ships?", deadline: new Date(START + hours * HOUR).toISOString(), answer: { kind: "PANE" } } });
    expect(await reason({}, soon(2))).toEqual({ until: new Date(START + HOUR).toISOString() });
    expect((await reason({}, soon(13)))?.reason).toBe("brief incomplete: SUBJECT, WHY");
    expect(await reason({ severity: "URGENT" }, {})).toBeUndefined();
    // A sign-in or CAPTCHA handoff is no Nous-first card: it is in Needs you at once, whatever its brief lacks.
    const handoff = await f.service.raise(f.ask({ source: "BROWSER_HANDOFF", kind: "BROWSER_HANDOFF_REQUESTED", dedupeKey: `browser-handoff:${pane.id}`, body: "CAPTCHA: the page shows a puzzle." }, {}));
    expect(handoff.payload.heldForNous).toBeUndefined();
    expect(await f.shown()).toContain(handoff.id);
  });
});
