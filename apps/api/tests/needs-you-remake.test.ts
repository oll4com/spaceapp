// Plan clipboard:wPbwNNNHg2q7 step 11 (operator 12/12): a waiting needs-you card of an old shape is written again as today's producers write it,
// quietly, keeping its original words, closing nothing. Fixtures are made up; no line of the audit log is here.
import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";
import { eventSchema, makeNeedsYouAsk, needsYouAsk, NEEDS_YOU_FIXED_QUESTIONS, NEEDS_YOU_START_NOW, type NotificationRaiseInput, type SpaceNotification } from "@space/contracts";
import { InMemoryInboxRepository, InMemorySpaceNotificationsRepository } from "@space/db";
import { SpaceConflictError, SpaceEventBus, SpaceNotFoundError, makeSpaceId } from "@space/runtime";
import { registerInboxRoutes } from "../src/inbox/routes.js";
import { createInboxService } from "../src/inbox/service.js";
import { reaskQuestion } from "../src/mail-copilot/notify.js";
import { browserHandoffQuestion, browserHandoffTitle, withHandoffAccount } from "../src/notifications/browser-handoff.js";
import type { BriefLookups } from "../src/notifications/needs-you-brief.js";
import { briefMissing, remakeNeedsYouCard } from "../src/notifications/needs-you-remake.js";
import { needsUserBody } from "../src/notifications/needs-user-split.js";
import { createNotificationService } from "../src/notifications/service.js";
import { handsKind } from "../src/nous/hands-only.js";
import { withCheckedBlock } from "../src/nous/pane-notices.js";
import { spaceWaitBody } from "../src/nous/unanswered-waits.js";
import { parseBody, parseQuery } from "../src/route-parsing.js";

const OWNER = "user:1";
const ACCOUNT = "someone@example.invalid";
const QUESTION = "Which region should the test shop use?";
const PANES: Record<string, { title: string; paneName?: string }> = {
  "pane:cli": { title: "Claude Code 2", paneName: "Andy" }, "pane:wait": { title: "Codex 1", paneName: "Bea" }, "pane:browser": { title: "Browser 1" },
  "pane:mail": { title: "Mail 1" }, "pane:jobs": { title: "Jobs" }, "pane:room": { title: "Room agent" }, "pane:other": { title: "Claude Code 3", paneName: "Cy" }
};
const lookups = (): BriefLookups => ({
  handsKind, room: async () => ({ name: "Test room" }), pane: async (id) => PANES[id] ?? null, plan: async () => null, tabUrl: async () => null, request: async () => null,
  lastReport: async (_owner, paneId) => paneId === "pane:cli" ? { summary: "Test shop deploy to staging" } : null
});
const CHECKED = ["Read the whole thread"];
const OLD_REASK = `The hosting invoice is due. It still waits on you: what should happen with this mail?`;
const card = (source: NotificationRaiseInput["source"], kind: string, paneId: string, title: string, body: string, rest: Partial<NotificationRaiseInput> = {}): NotificationRaiseInput =>
  ({ ownerUserId: OWNER, roomId: "room:1", paneId, source, kind, severity: "ATTENTION", title, body, link: { roomId: "room:1", paneId }, payload: {}, telegram: null, ...rest }) as NotificationRaiseInput;
const twin = (dedupeKey: string, eventId: string, details: string, question: string): NotificationRaiseInput =>
  card("MAIL_COPILOT", "REPORT", "pane:mail", `Mail 1: ${details}`, `${details}\n\nWhat you need to do: ${question} (asked in its own card)`, { severity: "INFO", dedupeKey, payload: { eventId } });

/** One stored card per old shape, raised the way its producer did before stage 5. */
const OLD: Record<string, NotificationRaiseInput> = {
  startNow: card("AGENT", "NEEDS_YOU", "pane:cli", "Andy needs you", `Test shop deploy to staging\n\n${QUESTION}`,
    { dedupeKey: "agent:needs-you:pane:cli", payload: { ask: makeNeedsYouAsk(NEEDS_YOU_START_NOW, { kind: "PANE" }, ["Start now"]) } }),
  handoff: card("BROWSER_HANDOFF", "BROWSER_HANDOFF_REQUESTED", "pane:browser", "The browser needs you", "LOGIN: The shop's admin asks for the password again. Open the tab and sign in.",
    { dedupeKey: "browser-handoff:pane:browser", link: { roomId: "room:1", paneId: "pane:browser", target: "tab:page-1" }, payload: { ask: makeNeedsYouAsk(`Sign in to shop.example.test (${ACCOUNT})`, { kind: "PANE" }) } }),
  copilot: card("MAIL_COPILOT", "NEEDS_USER", "pane:mail", "Pay the hosting invoice now?", withCheckedBlock("Pay the hosting invoice now?", CHECKED, 2_000),
    { dedupeKey: "mail-copilot:ask:1", link: { roomId: "room:1", paneId: "pane:mail", target: `thread:${ACCOUNT}:thread-1` },
      payload: { eventId: "mail_event:1", ask: makeNeedsYouAsk("Pay the hosting invoice now?", { kind: "MAIL_FIX", account: ACCOUNT, threadId: "thread-1" }, ["Now", "Later"]) } }),
  reask: card("MAIL_COPILOT", "NEEDS_USER", "pane:mail", OLD_REASK, withCheckedBlock(OLD_REASK, CHECKED, 2_000),
    { dedupeKey: "mail-copilot:reask:2", link: { roomId: "room:1", paneId: "pane:mail", target: `thread:${ACCOUNT}:thread-2` },
      payload: { reasked: true, ownTopic: true, eventId: "mail_event:2", ask: makeNeedsYouAsk(OLD_REASK, { kind: "MAIL_FIX", account: ACCOUNT, threadId: "thread-2" }, ["I handled it", "Ignore it"]) } }),
  spaceWait: card("AGENT", "NEEDS_YOU", "pane:wait", "Test room/Bea needs you",
    "The migration is ready\n\nIt asked at 09:00 UTC; Nous was told and did not answer it or record a wait, so Space brings it to you. Your answer goes to the pane as its next prompt.",
    { dedupeKey: "agent:needs-you:pane:wait", payload: { releasedFromNous: true, spaceRaisedWait: "2026-12-12T09:00:00.000Z", ask: { question: "Run the migration now?", answer: { kind: "PANE" } } } }),
  roomAgent: card("ROOM_AGENT", "QUESTION", "pane:room", "A question from the room agent", "About: Renewing the shop domain\n\nShould it renew for one year?",
    { dedupeKey: "room-agent:q:1", payload: { ask: makeNeedsYouAsk("Should it renew for one year?", { kind: "PANE" }, ["Yes", "No"]) } }),
  job: card("JOB_COPILOT", "HANDOFF_REQUESTED", "pane:jobs", "Jobs needs you", "OTHER: The job board shows a consent page before the application form.",
    { dedupeKey: "job-copilot:handoff:1", payload: { ask: makeNeedsYouAsk("The browser needs you", { kind: "PANE" }) } })
};

function setup() {
  const repository = new InMemorySpaceNotificationsRepository();
  const push = { send: vi.fn(async () => "SENT" as const) };
  const service = createNotificationService({ repository, eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never, push: push as never,
    recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }) });
  service.setBriefLookups(lookups());
  service.setMail(async (_owner, named) => named.threadId === "thread-2" ? { subject: "Invoice 4411 for hosting", text: "The invoice is attached.", at: "2026-12-10T08:15:00.000Z", from: "Billing Example" } : null);
  service.setDossierReaders({ reports: async (_owner, paneId) => paneId === "pane:cli"
    ? [{ at: "2000-01-01T09:00:00.000Z", status: "NEEDS_YOU", summary: "Test shop deploy to staging", needs: QUESTION, next: null, body: null }] as never : [] });
  const inbox = createInboxService({ repository: new InMemoryInboxRepository(), notifications: service, decisions: { list: async () => [], get: async () => null },
    requests: { page: async () => ({ requests: [], hasMore: false }) }, paneKept: async () => true, panePlans: async () => new Map() } as never);
  return { repository, service, inbox, push };
}
async function seed(f: ReturnType<typeof setup>) {
  await f.service.raise(twin("mail-copilot:ask:1:report", "mail_event:1", "Hosting invoice 4411 is due on 20/12.", "Pay the hosting invoice now?"));
  await f.service.raise(twin(`mail-copilot:report:${ACCOUNT}:thread-2`, "mail_event:2", "The hosting invoice is due.", OLD_REASK));
  const ids: Record<string, string> = {};
  for (const [name, input] of Object.entries(OLD)) ids[name] = (await f.service.raise(input))!.id;
  return ids;
}
const all = async (f: ReturnType<typeof setup>) => f.repository.list(OWNER, { status: "ALL", limit: 500 });

describe("needs-you rebuild (plan step 11)", () => {
  it("writes every old shape as today's producer would, quietly, keeping status, times, order and the original words", async () => {
    const f = setup();
    const ids = await seed(f);
    await f.repository.setStatus(OWNER, ids.roomAgent!, "READ");
    const before = new Map((await all(f)).map((item) => [item.id, item]));
    const raise = vi.spyOn(f.repository, "raise");
    const telegram = vi.spyOn(f.repository, "enqueueTelegram");
    f.push.send.mockClear();

    const numbers = await f.inbox.rebuild(OWNER);
    expect(numbers).toMatchObject({ cards: 7, remade: 7 });
    expect(raise).not.toHaveBeenCalled();
    expect(telegram).not.toHaveBeenCalled();
    expect(f.push.send).not.toHaveBeenCalled();
    const after = await all(f);
    // Nothing is closed or deleted, the INFO twins included; order and times stay.
    expect(after.map((item) => item.id)).toEqual([...before.keys()]);
    for (const item of after) expect([item.status, item.createdAt, item.payload.alertAt]).toEqual([before.get(item.id)!.status, before.get(item.id)!.createdAt, before.get(item.id)!.payload.alertAt]);
    const get = async (name: string) => (await f.service.get(OWNER, ids[name]!))!;

    const start = await get("startNow");
    expect([start.title, needsYouAsk(start).question, start.body]).toEqual(["Test shop deploy to staging", QUESTION, "Test shop deploy to staging"]);
    expect(start.payload.remade).toMatchObject({ title: before.get(ids.startNow!)!.title, question: NEEDS_YOU_START_NOW, body: `Test shop deploy to staging\n\n${QUESTION}` });

    const handoff = await get("handoff");
    expect(needsYouAsk(handoff).question).toBe(withHandoffAccount(browserHandoffQuestion("LOGIN: The shop's admin asks for the password again. Open the tab and sign in.", "shop.example.test"), ACCOUNT));
    expect(NEEDS_YOU_FIXED_QUESTIONS.some((fixed) => fixed.test(needsYouAsk(handoff).question))).toBe(false);
    expect(needsYouAsk(handoff).question.endsWith(`(${ACCOUNT})`)).toBe(true);

    const copilot = await get("copilot");
    expect([copilot.title, copilot.body]).toEqual(["Pay the hosting invoice now?", needsUserBody("Hosting invoice 4411 is due on 20/12.", "Pay the hosting invoice now?", CHECKED)]);
    expect(needsYouAsk(copilot).options).toEqual(["Now", "Later"]);

    const reask = await get("reask");
    const asked = reaskQuestion({ message: "The hosting invoice is due.", payload: {} }, "Billing Example", "Invoice 4411 for hosting");
    expect(asked).toBe(`What should happen with the mail from Billing Example about "Invoice 4411 for hosting"?`);
    expect([reask.title, needsYouAsk(reask).question, needsYouAsk(reask).options]).toEqual([asked, asked, ["I handled it", "Ignore it"]]);
    expect(reask.body).toContain("Asked again: this mail waits in the inbox since 2026-12-10 08:15 UTC. No earlier card on it was found.");

    const wait = await get("spaceWait");
    expect(wait.body).toBe(spaceWaitBody({ paneName: "Bea", title: "Codex 1" }, "Run the migration now?", "The migration is ready", "2026-12-12T09:00:00.000Z"));
    expect(wait.body.startsWith(`About: Bea works on "Codex 1"`)).toBe(true);

    expect((await get("roomAgent")).title).toBe("Renewing the shop domain");
    const job = await get("job");
    expect([job.title, needsYouAsk(job).question]).toEqual([browserHandoffTitle("OTHER: The job board shows a consent page before the application form."),
      "The browser needs you: The job board shows a consent page before the application form"]);
    // The twins stay as they were.
    for (const item of after.filter((entry) => entry.kind === "REPORT")) expect(item).toEqual(before.get(item.id));
  });

  it("a second run changes nothing, and a later remake never overwrites the first original words", async () => {
    const f = setup();
    const ids = await seed(f);
    await f.inbox.rebuild(OWNER);
    const once = await all(f);
    const rewrite = vi.spyOn(f.repository, "rewrite");
    expect(await f.inbox.rebuild(OWNER)).toMatchObject({ cards: 7, remade: 0 });
    expect(rewrite).not.toHaveBeenCalled();
    expect(await all(f)).toEqual(once);
    // The pane's lookup changes: the brief is written again, the first remake's words stay.
    const first = (await f.service.get(OWNER, ids.startNow!))!.payload.remade;
    f.service.setBriefLookups({ ...lookups(), lastReport: async () => ({ summary: "Another summary" }) });
    await f.inbox.rebuild(OWNER);
    expect((await f.service.get(OWNER, ids.startNow!))!.payload.remade).toEqual(first);
  });

  it("operator 19/12: a mail review asks what Approve does and drops the review id; a handoff code leaves a Nous title; once, then nothing", async () => {
    const f = setup();
    const note = "Review: Replaces mailrev:XphNFIKpHrue. The shop only asks for the next step.";
    const review = (await f.service.raise(card("MAIL_COPILOT", "REVIEW_REQUESTED", "pane:mail", "Mail Copilot needs you (Mail 1)", note,
      { dedupeKey: "mail-copilot:mailrev:1", link: { roomId: "room:1", paneId: "pane:mail", target: `thread:${ACCOUNT}:thread-3` },
        payload: { ask: makeNeedsYouAsk(note, { kind: "COPILOT_DECISION", copilot: "MAIL", item: "REVIEW", itemId: "mailrev:1" }, ["Approve", "Decline"]),
          review: { text: "Hello", from: ACCOUNT, to: ["shop@example.test"], cc: [], subject: "Re: Your request", attachments: [], inReplyTo: "m1" } } })))!;
    // Stable 19/12: a carried Nous card took its title from its body's first sentence again on the next rebuild, code and all.
    const nous = (await f.service.raise(card("NOUS", "NEEDS_HANDS", "pane:other", "OTHER: Rotate the shop key on shop.example.test", "OTHER: Rotate the shop key on shop.example.test. Then save it.",
      { dedupeKey: "nous:pane:other", payload: { carried: [{ id: "notification:old1", paneId: "pane:other" }], ask: makeNeedsYouAsk("Rotate the shop key on shop.example.test", { kind: "NOUS" }, ["Done", "There is a problem"]) } })))!;
    const before = (await all(f)).length;
    await f.inbox.rebuild(OWNER);
    const made = (await f.service.get(OWNER, review.id))!;
    expect(needsYouAsk(made).question).toBe("Send this reply to shop@example.test from someone@example.invalid?");
    expect(made.body).toBe("Review: a corrected draft of an earlier one. The shop only asks for the next step.");
    expect(made.status).toBe(review.status);
    const titled = (await f.service.get(OWNER, nous.id))!;
    expect(titled.title).toBe("Rotate the shop key on shop.example.test");
    expect((titled.payload.brief as { subject: string }).subject).not.toMatch(/^OTHER:/);
    expect(titled.body).toBe("Rotate the shop key on shop.example.test. Then save it.");
    expect((await all(f)).length).toBe(before);
    const rewrite = vi.spyOn(f.repository, "rewrite");
    await f.inbox.rebuild(OWNER);
    expect(rewrite).not.toHaveBeenCalled();
    expect((await f.service.get(OWNER, nous.id))!.title).toBe("Rotate the shop key on shop.example.test");
  });

  it("a card of today's shape or one it does not know stays as it is", async () => {
    const f = setup();
    const known = (await f.service.raise(card("AGENT", "NEEDS_YOU", "pane:other", "Cy needs you", "Pick the theme for the test shop.",
      { dedupeKey: "agent:needs-you:pane:other", payload: { ask: makeNeedsYouAsk("Light or dark theme?", { kind: "PANE" }, ["Light", "Dark"]) } })))!;
    const stored = (await f.service.get(OWNER, known.id))!;
    expect(await f.service.remake(stored, remakeNeedsYouCard)).toEqual({ card: stored, remade: false });
    // A Start now card whose report is gone (kept 14 days) keeps its words.
    const gone = (await f.service.raise({ ...OLD.startNow!, paneId: "pane:other", link: { roomId: "room:1", paneId: "pane:other" }, dedupeKey: "agent:needs-you:pane:other2" }))!;
    const made = await f.service.remake((await f.service.get(OWNER, gone.id))!, remakeNeedsYouCard);
    expect(needsYouAsk(made.card).question).toBe(NEEDS_YOU_START_NOW);
    expect(made.card.payload.remade).toBeUndefined();
  });

  it("a card held for Nous or with a question back owed is remade and stays where it is; incomplete counts what still lacks a subject or why", async () => {
    const f = setup();
    const ids = await seed(f);
    await f.repository.addPayload(OWNER, ids.startNow!, { heldForNous: { at: "2026-12-12T09:00:00.000Z" } });
    await f.repository.addPayload(OWNER, ids.handoff!, { back: [{ kind: "UNCLEAR", text: "Which account?", at: new Date().toISOString(), to: { kind: "AGENT", name: "Andy" } }] });
    const numbers = await f.inbox.rebuild(OWNER);
    expect(numbers).toMatchObject({ cards: 7, remade: 7 });
    const waiting = (await all(f)).filter((item) => item.kind !== "REPORT");
    expect(numbers.incomplete).toBe(waiting.filter((item) => briefMissing(item).length > 0).length);
    expect(numbers.incomplete).toBeGreaterThan(0);
    expect((await f.service.get(OWNER, ids.startNow!))!.payload).toMatchObject({ heldForNous: { at: "2026-12-12T09:00:00.000Z" }, remade: { question: NEEDS_YOU_START_NOW } });
    expect((await f.service.get(OWNER, ids.handoff!))!.payload).toMatchObject({ back: [{ text: "Which account?" }], remade: { question: `Sign in to shop.example.test (${ACCOUNT})` } });
    expect((await f.service.dossier(OWNER, ids.startNow!, null))!.sections.flatMap((section) => section.entries.map((entry) => entry.label))).toContain("Before the rebuild");
  });

  it("POST /api/notifications/:id/rebuild remakes one waiting card of its owner and answers it, remade and its gaps", async () => {
    const f = setup();
    const ids = await seed(f);
    let owner = OWNER;
    const app = Fastify();
    app.setErrorHandler((error, _request, reply) => reply.code(error instanceof SpaceNotFoundError ? 404 : error instanceof SpaceConflictError ? 409 : error instanceof ZodError ? 422 : 500).send({ error: (error as Error).message }));
    registerInboxRoutes(app, { routeOptions: {}, owner: async () => owner, assertPerson: () => {}, parseBody, parseQuery, repository: new InMemoryInboxRepository(), inbox: f.inbox,
      notifications: f.service, answerNeedsYou: vi.fn(), answerDecision: vi.fn(), dismissDecision: vi.fn() } as never);
    const post = (id: string) => app.inject({ method: "POST", url: `/api/notifications/${encodeURIComponent(id)}/rebuild` });
    owner = "user:2";
    expect((await post(ids.startNow!)).statusCode).toBe(404);
    owner = OWNER;
    const first = await post(ids.startNow!);
    expect(first.statusCode).toBe(200);
    const body = first.json() as { notification: SpaceNotification; remade: boolean; gaps: string[] };
    expect([body.remade, needsYouAsk(body.notification).question, Array.isArray(body.gaps)]).toEqual([true, QUESTION, true]);
    expect((await post(ids.startNow!)).json()).toMatchObject({ remade: false });
    await f.repository.setStatus(OWNER, ids.handoff!, "RESOLVED");
    expect((await post(ids.handoff!)).statusCode).toBe(409);
    const twinId = (await all(f)).find((item) => item.kind === "REPORT")!.id;
    expect((await post(twinId)).statusCode).toBe(409);
    const all1 = await app.inject({ method: "POST", url: "/api/inbox/rebuild" });
    expect(all1.json()).toMatchObject({ cards: 6, remade: 5, rebuilt: expect.any(Number), threads: expect.any(Number), incomplete: expect.any(Number) });
    await app.close();
  });
});
