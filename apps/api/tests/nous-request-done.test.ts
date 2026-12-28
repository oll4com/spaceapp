import { describe, expect, it, vi } from "vitest";
import { unfinishedRead } from "./support/text-read-fake.js";
import type { TextRead } from "../src/text-classifier.js";
import { needsYou, notificationListQuerySchema, nousTurnOutcomeSchema, type ClipboardItem, type NousRequestStatus } from "@space/contracts";
import { InMemoryNousRepository, InMemorySpaceNotificationsRepository } from "@space/db";
import { SpaceEventBus } from "@space/runtime";
import { createNotificationService } from "../src/notifications/service.js";
import { createNousRequests, deriveNousRequests } from "../src/nous/requests.js";
import { reportedTickets, savedAnswerOnly, checkableEvidence, createNousRequestDone, createReleaseShipped, requestMessageIds, unfinishedLine, requestDoneReceiptKey, dispatchedAnswerOnly, priorityPanesOf, quietRequestsOf, sweptRequestsOf } from "../src/nous/request-done.js";
import { createNousTools, nousToolDefinitions, type NousToolDeps } from "../src/nous/tools.js";
import { nousSubagentTools } from "../src/nous/subagents.js";
import { itemActed } from "../src/nous/turn-items.js";
import { turnOutcome } from "../src/nous/service.js";
import { createNousFiles } from "../src/nous/files.js";
import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { registerNotificationRoutes } from "../src/notifications/routes.js";
import { createPlanNeedsYou } from "../src/nous/plan-needs-you.js";
import { DONE_WAITS_ON_OPERATOR, paneProgressSchema } from "../src/pane-reports.js";

const owner = "user:operator";
const ctx = { owner, turnId: "turn:operator001", callId: "call:done0001", traceId: "trace:done0001", turn: { reason: "OPERATOR", operatorMessage: { id: "nous_msg:operator001", content: "Build a Done tab", person: true } } };
const args = { plan: "clipboard:done0001", request: "Πρόσθεσε Done στο Nous", summary: "Προστέθηκε η καρτέλα Done με επιβεβαίωση.", where: "dev" as const, proof: [{ kind: "OTHER" as const }], verified: "Read the Done tab /nous/done on dev: the record shows", tickets: ["q-20261029-060000-abcd"] };

const PROMOTE_TICKET = "q-20261030-203351-eb04";
function fixture(quiet = false, evidence: { pane?: (since: string) => string | null; ticket?: (id: string) => boolean; statuses?: Record<string, NousRequestStatus>; open?: (paneId: string) => boolean | null; derived?: boolean; sessions?: Record<string, string>; reports?: Record<string, { at: string; status: string }>; paneTickets?: Record<string, Array<{ at: string; ticket: string }>>; projects?: Array<{ sourceRef: string | null; tickets: string[] }> } = {}) {
  const notes = new InMemoryNousRepository();
  const repository = new InMemorySpaceNotificationsRepository(() => "2026-10-29T12:00:00.000Z", true);
  const push = { send: vi.fn(async () => "SENT" as const) };
  const notifications = createNotificationService({ repository, push, eventBus: new SpaceEventBus(),
    now: () => quiet ? "2026-10-29T23:30:00.000Z" : "2026-10-29T12:00:00.000Z",
    userSettings: async () => ({ dateTime: { timeZone: "UTC" }, notifications: { quietHours: { enabled: quiet, start: "23:00", end: "09:00" } } }) as never,
    recordRoomEvent: async () => { throw new Error("Done is roomless"); } });
  let plan = { id: args.plan, source: "PLAN", title: "Done tab", progressPercentage: 70, executionStatus: "IN_PROGRESS" } as ClipboardItem;
  const notice = vi.fn(async (_owner: string, _key: string, _line: string, onDone?: () => Promise<void>) => { await onDone?.(); });
  // The repository stamps records at 29/10 12:00; the 24 h window is read on this clock.
  const clock = { now: Date.parse("2026-10-29T12:30:00.000Z") };
  // derived: the Requests tab's own derivation judges the messages and feeds space_open_requests' notDone.
  const requests = evidence.derived ? createNousRequests({ repository: notes, notifications, plans: async () => [] }) : undefined;
  const done = createNousRequestDone({ notes, notifications, plan: async (who, id) => who === owner && id === plan.id ? plan : null, notice, now: () => clock.now,
    isPromotion: async (id) => id === PROMOTE_TICKET,
    paneFinished: async (_who, _pane, since) => evidence.pane?.(since) ?? null, paneOpen: async (paneId) => evidence.open?.(paneId) ?? true,
    paneLastReport: async (_who, paneId) => evidence.reports?.[paneId] ?? null,
    ...(evidence.paneTickets ? { paneTickets: async (_who: string, paneId: string, since: string) => (evidence.paneTickets![paneId] ?? []).filter((report) => report.at >= since).map((report) => report.ticket) } : {}),
    ...(evidence.projects ? { doneProjects: async () => evidence.projects! } : {}),
    sessionPane: async (paneId) => evidence.sessions?.[paneId.replace(/^pane:/, "cli_session:")] ?? null, ticketOnStable: async (id) => evidence.ticket?.(id) ?? false, releaseShipped: createReleaseShipped(notes),
    requestStatus: async (who, ids) => requests ? requests.statuses(who, ids) : new Map(ids.flatMap((id) => evidence.statuses?.[id] ? [[id, evidence.statuses[id]!] as const] : [])) });
  const tools = createNousTools({ requestDone: done, requests, clipboard: { save: async () => plan },
    ...(evidence.sessions ? { cliSessionPane: async (id: string) => evidence.sessions![id] ?? null } : {}) } as unknown as NousToolDeps);
  return { notes, repository, notifications, done, tools, notice, push, clock, complete: () => { plan = { ...plan, progressPercentage: 100, executionStatus: "COMPLETED" }; } };
}

describe("Nous Done", () => {
  // Space Link v2 step 9b: a superior Nous's command is never dropped by this Nous; only its person or that Nous drop it.
  it("refuses to drop a superior Nous's command", async () => {
    const f = fixture();
    const done = createNousRequestDone({ notes: f.notes, notifications: f.notifications, plan: async () => null, notice: f.notice,
      requestStatus: async (_who, ids) => new Map(ids.map((id) => [id, "NOT_DONE" as const])), superiorCommands: async () => new Set(["nous_msg:superior0001"]) });
    const drop = "the operator no longer wants this one, superseded by a newer request";
    const result = await done.closeMany(owner, [{ messageId: "nous_msg:superior0001", outcome: "DROPPED", note: drop }, { messageId: "nous_msg:own00000001", outcome: "DROPPED", note: drop }]);
    expect(result.counts.errors).toEqual(["nous_msg:superior0001: a superior Nous's order (Space Link): only this SpaceApp's person or that Nous drops it; nothing was closed"]);
    expect(result.closed).toBe(1);
  });
  it("records one completion, alerts once, and preserves acknowledgement across retries and restarts", async () => {
    const f = fixture();
    await f.repository.registerPushDevice(owner, { token: "android-token-0000000000", platform: "ANDROID", appVersion: null });
    expect(await f.tools.execute("space_request_done", args, ctx)).toMatchObject({ ok: true });
    const [record] = await f.notifications.list(owner, notificationListQuerySchema.parse({ source: "NOUS", kind: "REQUEST_DONE" }));
    expect(record).toMatchObject({ kind: "REQUEST_DONE", source: "NOUS", severity: "ATTENTION", roomId: null, paneId: null,
      dedupeKey: `nous:done:${args.plan}`, link: { surface: "nous", target: "done" }, payload: { request: args.request, summary: args.summary, planId: args.plan, where: "dev", tickets: args.tickets } });
    expect(needsYou(record!)).toBe(false);
    expect(await f.notifications.list(owner, { status: "NEEDS_YOU", limit: 200 })).toEqual([]);
    await f.notifications.setStatus(owner, record!.id, "READ");
    await f.notifications.setStatus(owner, record!.id, "ACKED");
    await f.tools.execute("space_request_done", args, ctx);
    const restarted = createNousRequestDone({ notes: f.notes, notifications: f.notifications, plan: async () => null, notice: f.notice });
    await restarted.run(owner, args);
    expect((await f.notifications.get(owner, record!.id))?.status).toBe("ACKED");
    expect(await f.notifications.setStatus(owner, record!.id, "READ")).toMatchObject({ status: "ACKED" });
    expect(f.repository.telegram).toHaveLength(1);
    await vi.waitFor(() => expect(f.push.send).toHaveBeenCalledTimes(1));
    expect(await f.notifications.list("user:other", notificationListQuerySchema.parse({ kind: "REQUEST_DONE" }))).toEqual([]);
  });

  it("clips the operator quote and Nous summary with feedback, validates tickets, and excludes helpers", async () => {
    const f = fixture();
    const result = await f.tools.execute("space_request_done", { ...args, request: "x".repeat(800), summary: "s".repeat(900) }, ctx);
    expect(result).toMatchObject({ ok: true, result: expect.stringContaining("Clipped to fit") });
    const [record] = await f.notifications.list(owner, { status: "ALL", limit: 50 });
    expect(String(record!.payload.request).length).toBeLessThanOrEqual(300);
    expect(String(record!.payload.summary).length).toBeLessThanOrEqual(600);
    expect((await f.tools.execute("space_request_done", { ...args, tickets: ["javascript:alert(1)"] }, ctx)).ok).toBe(false);
    expect(nousToolDefinitions({ copilots: false }).some((tool) => tool.name === "space_request_done")).toBe(true);
    expect(nousSubagentTools(nousToolDefinitions({ copilots: false })).some((tool) => tool.name === "space_request_done")).toBe(false);
  });

  it("31/10 00:33 WIB: a promote ticket carries many requests and never makes two records one request; a feature ticket does", async () => {
    const f = fixture();
    const { plan: _plan, ...noPlan } = args;
    await f.tools.execute("space_request_done", { ...noPlan, tickets: [PROMOTE_TICKET] }, ctx);
    const other = { ...ctx, turnId: "turn:operator003", turn: { ...ctx.turn, operatorMessage: { ...ctx.turn.operatorMessage, id: "nous_msg:operator003" } } };
    const mail = { ...noPlan, request: "Fix the Gmail check", summary: "Gmail reads are paced per account and retried on rate limits.", tickets: [PROMOTE_TICKET] };
    expect(await f.tools.execute("space_request_done", mail, other)).toMatchObject({ ok: true, display: "Recorded the completed request in Done" });
  });

  it("dedupes retries by request id, and a second record of the same work within 24 h by plan, ticket or summary words (30/10: three records of one fix)", async () => {
    const f = fixture();
    const { plan: _plan, ...noPlan } = args;
    await f.tools.execute("space_request_done", noPlan, ctx);
    expect(await f.tools.execute("space_request_done", noPlan, ctx)).toMatchObject({ ok: true, display: "This request is already in Done" });
    const [first] = await f.notifications.list(owner, { status: "ALL", limit: 50 });
    // Another turn's id, the same work: refused (a hold), naming the record that is already in Done.
    const other = { ...ctx, turnId: "turn:operator002", turn: { ...ctx.turn, operatorMessage: { ...ctx.turn.operatorMessage, id: "nous_msg:operator002" } } };
    const again = await f.tools.execute("space_request_done", noPlan, other);
    expect(again).toMatchObject({ ok: false, refused: true, display: "Already in Done", result: expect.stringContaining(first!.id) });
    // Open requests 30/11 (81dbd065): the twin's message gets a receipt, so it reads Done instead of Not done forever; a retry says already in Done.
    expect((await f.notes.listNotes(owner)).find((note) => note.key === requestDoneReceiptKey("nous_msg:operator002"))?.text).toMatch(/^closed \S+ with no alert: /);
    expect(await f.tools.execute("space_request_done", noPlan, other)).toMatchObject({ ok: true, display: "This request is already in Done" });
    const fresh = (id: string) => ({ ...ctx, turnId: `turn:${id}`, turn: { ...ctx.turn, operatorMessage: { ...ctx.turn.operatorMessage, id: `nous_msg:${id}` } } });
    const { tickets: _tickets, ...noTicket } = noPlan;
    expect(await f.tools.execute("space_request_done", { ...noTicket, request: "Done tab", summary: "Η καρτέλα Done προστέθηκε με επιβεβαίωση στο Nous." }, fresh("operator013"))).toMatchObject({ refused: true });
    expect(await f.tools.execute("space_request_done", { ...noTicket, summary: "Something else entirely", tickets: args.tickets }, fresh("operator014"))).toMatchObject({ refused: true });
    expect(await f.tools.execute("space_request_done", { ...noTicket, summary: "Something else entirely" }, fresh("operator015"))).toMatchObject({ ok: true, display: "Recorded the completed request in Done" });
    // An inbox turn completing a no-code request can carry the original request id across retries in later turns.
    await f.tools.execute("space_request_done", { ...noPlan, id: "nous_msg:operator001" }, { ...ctx, turnId: "turn:inbox", turn: { reason: "INBOX", operatorMessage: null } });
    expect(await f.notifications.list(owner, { status: "ALL", limit: 50 })).toHaveLength(2);
    // After 24 h the same words are a new request.
    f.clock.now = Date.parse("2026-10-30T12:30:00.000Z");
    const later = { ...ctx, turnId: "turn:operator003", turn: { ...ctx.turn, operatorMessage: { ...ctx.turn.operatorMessage, id: "nous_msg:operator003" } } };
    expect(await f.tools.execute("space_request_done", noPlan, later)).toMatchObject({ ok: true, display: "Recorded the completed request in Done" });
  });

  it("refuses an operator turn's outcome while a completed request has no Done record, with the ready call; answerOnly and recorded ones pass (operator 31/10)", async () => {
    const f = fixture();
    const requests = [{ summary: "Fixed the Vault inbox import for every waiting login", outcome: "SELF" as const },
      { summary: "Answered which panes are open", outcome: "SELF" as const, answerOnly: true },
      { summary: "Release waits for the operator", outcome: "OPERATOR" as const }, { summary: "Mercor interviews", outcome: "PENDING" as const, pane: "pane:finn000001" }];
    const held = await f.tools.execute("space_nous_outcome", { requests }, ctx);
    expect(held).toMatchObject({ ok: false, refused: true, display: "1 completed request not in Done" });
    expect(held.result).toContain("Fixed the Vault inbox import for every waiting login");
    expect(held.result).toContain('space_request_done {"request":"Fixed the Vault inbox import for every waiting login"');
    expect(held.result).toContain('"id":"nous_msg:operator001"');
    expect(held.result).not.toContain("Answered which panes");
    expect(held).not.toHaveProperty("outcomes");
    // Background turns are not checked.
    expect(await f.tools.execute("space_nous_outcome", { requests }, { ...ctx, turn: { reason: "INBOX", operatorMessage: null } })).toMatchObject({ ok: true });
    // Recorded with words that share 60 % of the outcome's: it passes, and the outcomes keep answerOnly for the Requests tab (plan clipboard:2NOOFNJDUIMO).
    await f.tools.execute("space_request_done", { request: "φτιάξε το vault", summary: "Fixed the Vault inbox import: every waiting login imports on its own.", where: "stable", proof: [{ kind: "OTHER" as const }], verified: "Checked /nous/done on the surface the operator uses" }, ctx);
    const passed = await f.tools.execute("space_nous_outcome", { requests }, ctx);
    expect(passed).toMatchObject({ ok: true });
    expect(passed.outcomes).toEqual(requests);
  });

  it("18/12 16:23Z loop: a request closed done with no alert (receipt, no record) passes the outcome, as space_request_done reads it already in Done", async () => {
    const f = fixture();
    await f.notes.setNote(owner, requestDoneReceiptKey("nous_msg:operator001"), "closed 2026-10-29T12:10:00.000Z with no alert: proof brief sent");
    const requests = [{ summary: "Proof brief sent to Engineer Copilot pane", outcome: "SELF" as const }];
    expect(await f.tools.execute("space_request_done", { request: requests[0]!.summary, summary: "Sent.", where: "no code", id: "nous_msg:operator001" }, ctx)).toMatchObject({ ok: true, display: "This request is already in Done" });
    expect(await f.tools.execute("space_nous_outcome", { requests }, ctx)).toMatchObject({ ok: true });
    // Another request of the same turn still needs its Done.
    expect(await f.tools.execute("space_nous_outcome", { requests: [...requests, { summary: "Unrelated words here entirely", outcome: "SELF" as const }] }, ctx)).toMatchObject({ refused: true });
  });

  it("matches a completed request to its Done record by plan or by request id", async () => {
    const f = fixture();
    await f.tools.execute("space_request_done", args, ctx);
    await f.tools.execute("space_request_done", { request: "Ρώτα το Mercor", summary: "Mercor listings written to listings.md", where: "no code", id: "nous_msg:mercor001" }, ctx);
    const outcome = (summary: string, extra: Record<string, unknown>) => f.tools.execute("space_nous_outcome", { requests: [{ summary, outcome: "HELPER", ...extra }] }, ctx);
    expect(await outcome("Unrelated words here entirely", { plan: args.plan })).toMatchObject({ ok: true });
    expect(await outcome("Unrelated words here entirely", { id: "nous_msg:mercor001" })).toMatchObject({ ok: true });
    expect(await outcome("Unrelated words here entirely", { id: "nous_msg:other0001" })).toMatchObject({ ok: false, refused: true, result: expect.stringContaining('"id":"nous_msg:other0001"') });
    expect(await outcome("Unrelated words here entirely", { plan: "clipboard:other0001" })).toMatchObject({ refused: true, result: expect.stringContaining('"plan":"clipboard:other0001"') });
    // A record older than 24 h still has its receipt: space_request_done would answer "already in Done", so the outcome passes (18/12 loop).
    f.clock.now = Date.parse("2026-10-30T12:30:00.000Z");
    expect(await f.tools.execute("space_request_done", args, ctx)).toMatchObject({ display: "This request is already in Done" });
    expect(await outcome("Unrelated words here entirely", { plan: args.plan })).toMatchObject({ ok: true });
  });

  it("keeps quiet-hours completions in the tab without push, Telegram or a morning hands alert", async () => {
    const f = fixture(true);
    await f.repository.registerPushDevice(owner, { token: "android-token-0000000000", platform: "ANDROID", appVersion: null });
    await f.done.run(owner, args);
    expect(f.repository.telegram).toHaveLength(0);
    expect(f.push.send).not.toHaveBeenCalled();
    const [record] = await f.notifications.list(owner, { status: "ALL", limit: 50 });
    expect(record!.payload.heldUntil).toBeTruthy();
  });

  it("filters completions through the notification route and acknowledges forward only", async () => {
    const f = fixture();
    await f.done.run(owner, args);
    await f.notifications.raise({ ownerUserId: owner, source: "NOUS", kind: "OTHER", severity: "INFO", roomId: null, paneId: null, title: "Other", body: "", link: {}, payload: {}, dedupeKey: null, telegram: false });
    const app = Fastify();
    registerNotificationRoutes(app, f.notifications, { routeOptions: {}, authenticatedOwner: async () => owner,
      parseBody: (schema, value) => schema.parse(value), parseQuery: (schema, value) => schema.parse(value) });
    try {
      const response = await app.inject({ method: "GET", url: "/api/notifications?source=NOUS&kind=REQUEST_DONE&status=ALL&limit=200" });
      expect(response.statusCode).toBe(200);
      const rows = response.json().notifications;
      expect(rows).toHaveLength(1);
      const id = rows[0].id;
      expect((await app.inject({ method: "POST", url: `/api/notifications/${id}/ack` })).json().notification.status).toBe("ACKED");
      expect((await app.inject({ method: "POST", url: `/api/notifications/${id}/read` })).json().notification.status).toBe("ACKED");
    } finally { await app.close(); }
  });

  it("reminds once for a completed OPERATOR-created plan, persists it, and skips inbox plans and delivered requests", async () => {
    const f = fixture();
    await f.tools.execute("space_plan_create", { title: "Done tab", text: "Build it", minimumModel: "gpt-6.1-sol" }, ctx);
    await f.done.tick(owner);
    expect(f.notice).not.toHaveBeenCalled();
    f.complete();
    await f.done.tick(owner);
    expect(f.notice).toHaveBeenCalledTimes(1);
    expect(f.notice.mock.calls[0]?.[2]).toContain("space_request_done");
    const restarted = createNousRequestDone({ notes: f.notes, notifications: f.notifications, plan: async () => ({ progressPercentage: 100 }) as ClipboardItem, notice: f.notice });
    await restarted.tick(owner);
    expect(f.notice).toHaveBeenCalledTimes(1);
    const inbox = fixture();
    await inbox.tools.execute("space_plan_create", { title: "Background", text: "Work", minimumModel: "gpt-6.1-sol" }, { ...ctx, turn: { ...ctx.turn, reason: "INBOX" } });
    inbox.complete();
    await inbox.done.tick(owner);
    expect(inbox.notice).not.toHaveBeenCalled();
    const delivered = fixture();
    await delivered.tools.execute("space_plan_create", { title: "Done tab", text: "Build", minimumModel: "gpt-6.1-sol" }, ctx);
    await delivered.done.run(owner, args);
    delivered.complete();
    await delivered.done.tick(owner);
    expect(delivered.notice).not.toHaveBeenCalled();
  });

  // Operator 31/10 10:17 WIB («Ξεχνάς να μου περνάς πράγματα στο done»): about 80 PENDING requests in 30 hours, most with no id or plan, never came back.
  // Operator 6/11 nous_msg:2c610048: a task this turn sent somewhere is PENDING, never an answered question.
  it("names the answerOnly outcomes whose message this turn sent work for", () => {
    const [m1, m2] = ["nous_msg:aaaaaaaa1111", "nous_msg:bbbbbbbb2222"];
    const requests = [{ summary: "Background", id: m1, answerOnly: true }, { summary: "Question", id: m2, answerOnly: true }, { summary: "Task", id: m1 }];
    const sent = (name: string, args: Record<string, unknown>, ok = true) => [{ name, args, ok }];
    expect(dispatchedAnswerOnly(requests, sent("space_send_to_pane", { text: "For nous_msg:aaaaaaaa: background" }), [m1, m2])).toEqual(["Background"]);
    expect(dispatchedAnswerOnly(requests, sent("space_plan_create", { title: "Background", text: "nous_msg:aaaaaaaa" }), [m1, m2])).toEqual(["Background"]);
    expect(dispatchedAnswerOnly(requests, sent("space_send_to_pane", { text: "nous_msg:aaaaaaaa" }, false), [m1, m2])).toEqual([]);
    expect(dispatchedAnswerOnly(requests, sent("space_world", {}), [m1, m2])).toEqual([]);
    // One message in the turn: any dispatch is its own.
    expect(dispatchedAnswerOnly([{ summary: "Only", answerOnly: true }], sent("space_send_to_pane", { text: "do it" }), [m1])).toEqual(["Only"]);
    // 23/12 nous_msg:f357dc15: a proposal saved as a new note is not an answered question; changing a note is no new proposal.
    expect(savedAnswerOnly(requests, sent("space_clipboard_note", { text: "Proposal" }))).toEqual(["Background", "Question"]);
    expect(savedAnswerOnly(requests, sent("space_clipboard_note", { item: "clipboard:x", text: "Proposal" }))).toEqual([]);
  });

  describe("open requests", () => {
    const m1 = "nous_msg:open00000001", m2 = "nous_msg:open00000002";
    const turnCtx = { ...ctx, turn: { ...ctx.turn, replyTo: [m1, m2] } };
    const lines = (f: ReturnType<typeof fixture>) => f.notice.mock.calls.filter(([, key]) => String(key).startsWith("request-open:")).map(([, key, line]) => [key, line] as const);

    it("binds each PENDING request to the operator message it answers, keeps it open, and closes it on its Done record or real outcome", async () => {
      const f = fixture();
      const reported = await f.tools.execute("space_nous_outcome", { requests: [
        { summary: "Build the Requests tab for the operator", outcome: "PENDING", pane: "pane:bob0000001" },
        { summary: "Move the Telegram buttons", outcome: "PENDING", id: `${m2}-2`, tickets: ["q-20261029-060000-abcd"] }] }, turnCtx);
      expect(reported).toMatchObject({ ok: true, outcomes: [{ messageIds: [m1] }, { messageIds: [m2] }] });
      const byMessage = async () => (await f.done.openList(owner)).sort((left, right) => String(left.messageId).localeCompare(String(right.messageId)));
      expect((await byMessage()).map((entry) => [entry.messageId, entry.summary, entry.pane ?? entry.tickets])).toEqual([
        [m1, "Build the Requests tab for the operator", "pane:bob0000001"], [m2, "Move the Telegram buttons", ["q-20261029-060000-abcd"]]]);
      // Reported again in a later turn: the same open request, refreshed, never a second one.
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Build the Requests tab for the operator: tests left", outcome: "PENDING", pane: "pane:bob0000001" }] }, turnCtx);
      expect((await byMessage()).map((entry) => entry.summary)).toEqual(["Build the Requests tab for the operator: tests left", "Move the Telegram buttons"]);
      await f.tools.execute("space_request_done", { request: "tab με τα μηνύματα", summary: "Requests tab for the operator: built, the tests left are written.", where: "dev", proof: [{ kind: "OTHER" as const }], verified: "Checked /nous/done on the surface the operator uses" }, turnCtx);
      expect((await f.done.openList(owner)).map((entry) => entry.messageId)).toEqual([m2]);
      // Operator 7/12 (nous_msg:04acac63): OPERATOR or an answer is no end; the request stays open (Waits for you / In progress).
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Move the Telegram buttons", outcome: "OPERATOR", id: `${m2}-2` }] }, turnCtx);
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Move the Telegram buttons", outcome: "SELF", answerOnly: true, id: `${m2}-2` }] }, turnCtx);
      expect((await f.done.openList(owner)).map((entry) => entry.messageId)).toEqual([m2]);
      expect(await f.done.closeMany(owner, [{ messageId: m2, outcome: "OPERATOR", note: "waits on the operator's phone test" }])).toMatchObject({ closed: 0, counts: { errors: [expect.stringContaining("OPERATOR does not close")] } });
      expect((await f.done.openList(owner)).map((entry) => entry.messageId)).toEqual([m2]);
    });

    describe("a request several messages merged into (22/12: 13 messages in 7 days, all by a shared plan)", () => {
      const m3 = "nous_msg:open00000003";
      const plan = args.plan;
      const turnOf = (id: string, reason = "OPERATOR") => ({ ...ctx, turnId: `turn:${id.slice(-8)}`, turn: { ...ctx.turn, reason, replyTo: [id], operatorMessage: { ...ctx.turn.operatorMessage, id } } });
      const ids = async (f: ReturnType<typeof fixture>) => (await f.done.openList(owner)).map(requestMessageIds);
      const statuses = async (f: ReturnType<typeof fixture>) => Object.fromEntries((await f.notes.listNotes(owner)).filter((note) => note.key.startsWith("request-done:open:"))
        .map((note) => JSON.parse(note.text) as { messageId: string; messageIds?: string[]; status: string }).flatMap((entry) => requestMessageIds(entry).map((id) => [id, entry.status])));
      const merged = async (evidence: Parameters<typeof fixture>[1] = {}) => {
        const f = fixture(false, evidence);
        await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Build the Requests tab", outcome: "PENDING", plan }] }, turnOf(m1));
        await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Send the supplier his password", outcome: "PENDING", plan }] }, turnOf(m2));
        return f;
      };
      const proof = { where: "dev" as const, proof: [{ kind: "OTHER" as const }], verified: "Checked /nous/done on dev: the record shows there" };

      it("keeps every message's id; another turn's bare outcome adds none, and an old note with one id merges as well", async () => {
        const f = await merged();
        expect(await ids(f)).toEqual([[m1, m2]]);
        await f.done.reported(owner, "turn:inbox", [{ summary: "Next step sent", outcome: "PENDING", plan, messageIds: [m3] }], "INBOX");
        expect(await ids(f)).toEqual([[m1, m2]]);
        await f.done.reported(owner, "turn:inbox", [{ summary: "Next step sent", outcome: "PENDING", plan, id: m3, messageIds: [m3] }], "INBOX");
        expect(await ids(f)).toEqual([[m1, m2, m3]]);
        const old = fixture();
        await old.notes.setNote(owner, `request-done:open:${"a".repeat(24)}`, JSON.stringify({ messageId: m1, summary: "Old", plan, turnId: "t", openedAt: "2026-10-29T10:00:00.000Z", reportedAt: "2026-10-29T10:00:00.000Z" }));
        expect(await ids(old)).toEqual([[m1]]);
        await old.tools.execute("space_nous_outcome", { requests: [{ summary: "More of it", outcome: "PENDING", plan }] }, turnOf(m2));
        expect(await ids(old)).toEqual([[m1, m2]]);
      });

      it("a message's own work on another plan opens its own request instead of replacing the shared one's plan", async () => {
        const f = await merged();
        await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Order the domain", outcome: "PENDING", id: m2, plan: "clipboard:other001" }] }, turnOf(m2));
        expect((await f.done.openList(owner)).map((entry) => entry.plan).sort()).toEqual([plan, "clipboard:other001"].sort());
      });

      it("one message's Done and outcome on the unfinished plan leave the other's work open and name it; the completed plan ends all", async () => {
        const f = await merged();
        // 23/12: on an open plan a Done is refused; that one message closes by its id.
        expect((await f.tools.execute("space_request_done", args, turnOf(m1))).result).toContain(`${m1}, ${m2} is on ${plan}, open at 70%`);
        expect(await ids(f)).toEqual([[m1, m2]]);
        await f.done.closeMany(owner, [{ messageId: m1, outcome: "SELF", note: "The Requests tab is live on dev.", ...proof }]);
        await f.done.reported(owner, "turn:1", [{ summary: "Build the Requests tab", outcome: "SELF", plan, messageIds: [m1] }], "OPERATOR");
        expect(await ids(f)).toEqual([[m2]]);
        expect(await statuses(f)).toEqual({ [m1]: "DONE", [m2]: "OPEN" });
        await f.done.closeMany(owner, [{ messageId: m2, outcome: "SELF", note: "The supplier has his password", ...proof }]);
        expect(await ids(f)).toEqual([]);

        const whole = await merged();
        whole.complete();
        expect(await whole.tools.execute("space_request_done", args, turnOf(m1))).toMatchObject({ ok: true, result: expect.stringContaining(`also closed: ${m2}`) });
        expect(await ids(whole)).toEqual([]);
        expect(await statuses(whole)).toEqual({ [m1]: "DONE", [m2]: "DONE" });
      });

      it("one message's DONE project names the other message as open work, and its tickets do not bind to a merged request", async () => {
        const f = await merged({ projects: [{ id: "engproj:one", sourceRef: `${m1}#api`, tickets: ["q-20261222-000000-0000"] }] });
        const [entry] = await f.done.openList(owner);
        expect(await f.done.evidence(owner, entry!)).toContain(`${m2} may still be open work`);
        await f.notes.setNote(owner, entry!.key, JSON.stringify({ ...entry, plan: undefined }));
        await f.done.tick(owner);
        expect((await f.done.openList(owner))[0]?.tickets).toBeUndefined();
      });

      it("space_open_requests closes one message's part by messageId and all of it by key; reopening one leaves the others closed", async () => {
        const f = await merged();
        const first = await f.done.closeMany(owner, [{ messageId: m1, outcome: "SELF", note: "The Requests tab is live on dev.", ...proof }]);
        expect(first).toMatchObject({ closed: 1, done: 1 });
        expect(first.lines.join("\n")).toContain(`stays open for ${m2}`);
        expect(await ids(f)).toEqual([[m2]]);

        const byKey = await merged({ statuses: { [m2]: "ANSWERED" } });
        const [entry] = await byKey.done.openList(owner);
        const later = await byKey.notes.addMessage({ ownerUserId: owner, turnId: null, kind: "OPERATOR", status: "DONE", content: "Άφησέ τα και τα δύο" });
        const both = await byKey.done.closeMany(owner, [{ key: entry!.key, outcome: "DROPPED", note: "The operator withdrew both in a later message", byMessageId: later.id }]);
        expect(both.lines.join("\n")).toContain(`every message in it: ${m1}, ${m2}`);
        expect(await statuses(byKey)).toEqual({ [m1]: "CLOSED", [m2]: "CLOSED" });
        expect(await byKey.done.reopen(owner, m2, "It is wanted again")).toMatchObject({ ok: true });
        expect(await ids(byKey)).toEqual([[m2]]);
        expect(await statuses(byKey)).toMatchObject({ [m1]: "CLOSED" });
      });
    });

    // 1/12 (stable, 3× "Cannot read properties of undefined (reading 'has')"): service.ts names the model's raw requests before validation.
    it("leaves a raw request with no summary unnamed instead of throwing, and still names the others", async () => {
      const f = fixture();
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Build the Requests tab for the operator", outcome: "PENDING", pane: "pane:bob0000001" }] }, turnCtx);
      const raw = [{ outcome: "PENDING" }, { summary: "Build the Requests tab for the operator: tests left", outcome: "PENDING" }] as Array<{ summary: string; id?: string }>;
      const named = await f.done.named(owner, raw, [m1]);
      expect(named[0]).toBe(raw[0]);
      expect(named[1]).toMatchObject({ id: m1 });
    });

    // 20/11 sixth pass (16/11 1a3e96a0 → 66ac312a): a second complaint while the first correction's work runs names it in repeats.
    it("marks a request a correction opened, and holds a later correction without repeats once while it is open", async () => {
      const f = fixture();
      const correct = (request: object) => f.tools.execute("space_nous_outcome", { requests: [{ outcome: "PENDING", correction: true, repeats: "NEW", pane: "pane:finn000001", ...request }] }, turnCtx);
      expect(await correct({ summary: "Only very big free programs", id: m1 })).toMatchObject({ ok: true });
      expect((await f.done.openList(owner)).map((entry) => [entry.messageId, entry.correction])).toEqual([[m1, true]]);
      const held = await correct({ summary: "Small programs still in Finn's list", id: m2 }) as { ok: boolean; result: string };
      expect(held.ok).toBe(false);
      expect(held.result).toContain(m1);
      expect(await correct({ summary: "Small programs still in Finn's list", id: m2 })).toMatchObject({ ok: true });
    });

    it("binds a request reported without id to the earlier message whose open request it is, not the one this turn answers (correction nous_msg:4258ef8d 13/11)", async () => {
      const f = fixture();
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "LiveKit voice for the Nous dock", outcome: "PENDING", pane: "pane:finn000001" }] }, { ...ctx, turn: { ...ctx.turn, replyTo: [m1] } });
      const later = { ...ctx, turn: { ...ctx.turn, operatorMessage: { ...ctx.turn.operatorMessage, id: m2 }, replyTo: [m2] } };
      const requests = [{ summary: "LiveKit voice for the Nous dock works on stable", outcome: "SELF" as const }];
      const held = await f.tools.execute("space_nous_outcome", { requests }, later);
      expect(held.result).toContain(`"id":"${m1}"`);
      await f.tools.execute("space_request_done", { request: "LiveKit", summary: "LiveKit voice for the Nous dock works on stable.", where: "stable", id: m1, proof: [{ kind: "OTHER" as const }], verified: "Checked /nous/done on the surface the operator uses" }, later);
      expect(await f.tools.execute("space_nous_outcome", { requests }, later)).toMatchObject({ ok: true, outcomes: [{ id: m1, messageIds: [m1] }] });
      expect(await f.done.openList(owner)).toEqual([]);
      // A request no open one matches still answers this turn's message.
      expect(await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Answered which panes are open", outcome: "SELF", answerOnly: true }] }, later))
        .toMatchObject({ outcomes: [{ messageIds: [m2] }] });
    });

    it("23/12 (nous_msg:e5dcac0f): a Done naming its own plan or message leaves another message's request open when only a ticket is shared", async () => {
      const f = fixture();
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "AMD access expired, points pending", outcome: "PENDING", id: m1, tickets: args.tickets }] }, turnCtx);
      const other = { ...ctx, turn: { ...ctx.turn, operatorMessage: undefined, replyTo: [] } } as never;
      expect(await f.tools.execute("space_request_done", args, other)).toMatchObject({ ok: true, result: expect.stringContaining(`sharing its ticket: ${m1}`) });
      expect((await f.done.openList(owner)).map((entry) => entry.messageId)).toEqual([m1]);
    });

    it("brings an open request back once when its plan, pane or ticket finishes, and the quiet ones in one line a day", async () => {
      const state = { pane: null as string | null, ticket: false };
      const f = fixture(false, { pane: () => state.pane, ticket: () => state.ticket });
      const report = () => f.tools.execute("space_nous_outcome", { requests: [
        { summary: "Ship the plan for the dock", outcome: "PENDING", plan: args.plan }, { summary: "Bob fixes the pane board", outcome: "PENDING", pane: "pane:bob0000001", id: m2 },
        { summary: "Hotfix the Vault import", outcome: "PENDING", tickets: ["q-20261029-070000-beef"] }, { summary: "Answer the accountant", outcome: "PENDING" }] }, turnCtx);
      // "Answer the accountant" names no owner: held once, then recorded unchanged (it waits on someone outside).
      expect(await report()).toMatchObject({ refused: true });
      await report();
      await f.done.tick(owner);
      expect(lines(f)).toEqual([]);
      f.complete();
      state.pane = "pane:bob0000001 reported done 12:40 UTC: pane board fixed";
      state.ticket = true;
      await f.done.tick(owner);
      expect(lines(f).map(([, line]) => line).sort()).toEqual([
        expect.stringMatching(/^Request "Bob fixes the pane board" \(nous_msg:open00000002\) looks finished: pane:bob0000001 reported done 12:40 UTC/),
        expect.stringMatching(/^Request "Hotfix the Vault import" \(nous_msg:open00000001\) looks finished: ticket q-20261029-070000-beef is live on stable/),
        expect.stringMatching(/^Request "Ship the plan for the dock" \(nous_msg:open00000001\) looks finished: plan clipboard:done0001 is 100% \(completed\); record it with space_request_done/)]);
      await f.done.tick(owner);
      expect(lines(f)).toHaveLength(3);
      // Seven quiet hours later the three finished ones, still without Done, come back as finished; the fourth gets the day's one quiet line.
      f.clock.now += 7 * 3_600_000;
      await f.done.tick(owner);
      await f.done.tick(owner);
      expect(lines(f).slice(3).map(([key, line]) => key === "request-open:daily" ? line : "finished again")).toEqual(["finished again", "finished again", "finished again",
        expect.stringMatching(/^1 open request of the operator's had nothing new for 6 hours .+space_open_requests/)]);
      f.clock.now += 24 * 3_600_000;
      await f.done.tick(owner);
      expect(lines(f)).toHaveLength(11);
      expect((await f.tools.execute("space_open_requests", {}, turnCtx)).result).toContain("Answer the accountant");
    });

    it("Response time 30/11 (nous_msg:912d62ca, ticket on stable 19:05Z, Done 03:09Z): a handled looks-finished line comes back hourly until a Done, act or report", async () => {
      const f = fixture(false, { ticket: () => true });
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Request sweep by its pane", outcome: "PENDING", id: m2, tickets: ["q-20261129-185506-011f"] }] }, turnCtx);
      await f.done.tick(owner);
      expect(lines(f)).toHaveLength(1);
      f.clock.now += 59 * 60_000;
      await f.done.tick(owner);
      expect(lines(f)).toHaveLength(1);
      f.clock.now += 60_000;
      await f.done.tick(owner);
      expect(lines(f)[1]?.[1]).toMatch(/looks finished: ticket q-20261129-185506-011f is live on stable; still open with no Done, step or report since you handled this at 12:30 UTC; record it/);
      // Kept PENDING with what it waits on: that report is Nous's answer, so the line stays spent.
      f.clock.now += 60_000;
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Request sweep by its pane: the operator checks the list", outcome: "PENDING", id: m2, pane: "pane:bob0000001" }] }, turnCtx);
      f.clock.now += 2 * 3_600_000;
      await f.done.tick(owner);
      expect(lines(f)).toHaveLength(2);
    });

    it("1/12 (Teleport 0bfce178 pushed hourly): a PENDING report in the turn that carried the line keeps it spent, though the line ends after it", async () => {
      const f = fixture(false, { ticket: () => true });
      const ends: Array<() => Promise<void>> = [];
      f.notice.mockImplementation(async (_owner: string, _key: string, _line: string, onDone?: () => Promise<void>) => { if (onDone) ends.push(onDone); });
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Request sweep by its pane", outcome: "PENDING", id: m2, tickets: ["q-20261129-185506-011f"] }] }, turnCtx);
      await f.done.tick(owner);
      expect(lines(f)).toHaveLength(1);
      f.clock.now += 20 * 60_000;
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Request sweep: waits on the operator's answer", outcome: "PENDING", id: m2, pane: "pane:bob0000001" }] }, turnCtx);
      f.clock.now += 10_000;
      for (const end of ends.splice(0)) await end();
      f.clock.now += 2 * 3_600_000;
      await f.done.tick(owner);
      expect(lines(f)).toHaveLength(1);
    });

    it("30/11: a line handled before evidenceAt existed comes back an hour after the request's report", async () => {
      const f = fixture(false, { ticket: () => true });
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Simple mode on the boxes", outcome: "PENDING", id: m2, tickets: ["q-20261129-054001-ed06"] }] }, turnCtx);
      await f.done.tick(owner);
      const note = (await f.notes.listNotes(owner)).find((item) => item.key.startsWith("request-done:open:"))!;
      const { evidenceAt, ...legacy } = JSON.parse(note.text);
      expect(evidenceAt).toBeDefined();
      await f.notes.setNote(owner, note.key, JSON.stringify(legacy));
      f.clock.now += 3_600_000;
      await f.done.tick(owner);
      expect(lines(f)[1]?.[1]).toMatch(/still open with no Done, step or report since 12:30 UTC; record it/);
    });

    it("15/11 (plan OH_RK32of0w4, slow Dones): a pane's done on dev comes back when its ticket, bound or named in the report, reaches stable", async () => {
      const live = new Set<string>();
      const f = fixture(false, { pane: () => "pane:bob0000001 reported done 12:40 UTC: on dev, ticket q-20261115-015130-4db5 waits for promote", ticket: (id) => live.has(id) });
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Bob fixes the pane board", outcome: "PENDING", pane: "pane:bob0000001", id: m2 },
        { summary: "Bob ships the dock", outcome: "PENDING", pane: "pane:bob0000001", tickets: ["q-20261115-020000-abcd"] },
        { summary: "Ship the plan for the dock", outcome: "PENDING", pane: "pane:bob0000001", plan: args.plan }] }, turnCtx);
      const entries = await f.done.openList(owner);
      const evidence = async (summary: string) => f.done.evidence(owner, entries.find((entry) => entry.summary === summary)!);
      expect(await evidence("Bob fixes the pane board")).toMatch(/^pane:bob0000001 reported done/);
      expect(await evidence("Bob ships the dock")).toMatch(/^pane:bob0000001 reported done/);
      live.add("q-20261115-015130-4db5").add("q-20261115-020000-abcd");
      expect(await evidence("Bob fixes the pane board")).toBe("ticket q-20261115-015130-4db5 is live on stable");
      // A bound ticket is no longer hidden behind the pane's evidence (0093b06f waited 17 h).
      expect(await evidence("Bob ships the dock")).toBe("ticket q-20261115-020000-abcd is live on stable");
      // A plan's completion is its proof: a ticket its pane names is one step, not the request.
      expect(await evidence("Ship the plan for the dock")).toMatch(/^pane:bob0000001 reported done/);
    });

    it("Response time 30/11: a ticket the pane reported since the send is bound, so its first stable promote says the request looks finished", async () => {
      const live = new Set<string>();
      const f = fixture(false, { ticket: (id) => live.has(id), paneTickets: { "pane:bob0000001": [
        { at: "2026-10-29T12:10:00.000Z", ticket: "q-20261029-110000-0001" }, { at: "2026-10-29T12:40:00.000Z", ticket: "q-20261029-122000-beef" }] } });
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Bob fixes the pane board", outcome: "PENDING", pane: "pane:bob0000001", id: m2 },
        { summary: "Ship the plan for the board", outcome: "PENDING", pane: "pane:bob0000001", plan: args.plan }] }, turnCtx);
      await f.done.tick(owner);
      const bound = await f.done.openList(owner);
      // Only the ticket reported after the request reached the pane, and never on a plan's request.
      expect(bound.find((entry) => entry.summary === "Bob fixes the pane board")?.tickets).toEqual(["q-20261029-122000-beef"]);
      expect(bound.find((entry) => entry.summary === "Ship the plan for the board")?.tickets).toBeUndefined();
      expect(lines(f)).toHaveLength(0);
      live.add("q-20261029-122000-beef");
      f.clock.now += 60_000;
      await f.done.tick(owner);
      expect(lines(f)).toHaveLength(1);
      expect(lines(f)[0]?.[1]).toMatch(/looks finished: ticket q-20261029-122000-beef is live on stable/);
      // The pane's --ticket and the q-… its text names, only from reports since the send.
      expect(reportedTickets([{ at: "2026-10-29T12:40:00.000Z", ticket: "q-20261029-124000-aaaa", summary: "submitted", body: "also q-20261029-124100-bbbb" },
        { at: "2026-10-29T12:41:00.000Z", ticket: null, summary: "fix on dev q-20261029-124200-cccc" }, { at: "2026-10-29T11:00:00.000Z", ticket: "q-20261029-110000-dddd", summary: "old" }], "2026-10-29T12:30:00.000Z"))
        .toEqual(["q-20261029-124000-aaaa", "q-20261029-124100-bbbb", "q-20261029-124200-cccc"]);
    });

    it("Response time 7/12: a DONE Engineer project citing the request's message binds its tickets, so the request looks finished at the promote", async () => {
      const live = new Set<string>();
      const f = fixture(false, { ticket: (id) => live.has(id), projects: [{ sourceRef: `${m2}#api`, tickets: ["q-20261207-052957-f99a"] },
        { sourceRef: m1, tickets: ["q-20261207-000000-0000"] }, { sourceRef: null, tickets: ["q-20261207-000000-1111"] }] });
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Iris fixes the teleport", outcome: "PENDING", pane: "pane:iris000001", id: m2 }] }, turnCtx);
      await f.done.tick(owner);
      expect((await f.done.openList(owner))[0]?.tickets).toEqual(["q-20261207-052957-f99a"]);
      live.add("q-20261207-052957-f99a");
      f.clock.now += 60_000;
      await f.done.tick(owner);
      expect(lines(f).at(-1)?.[1]).toMatch(/looks finished: ticket q-20261207-052957-f99a is live on stable/);
    });

    it("W47 step 2: a request waiting on an app release looks finished once the operator writes from that release or newer", async () => {
      const f = fixture();
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "The tablet gets the Nous app 0.5.0", outcome: "PENDING", id: m2, release: "NOUS_ANDROID 0.5.0" }] }, turnCtx);
      const [entry] = await f.done.openList(owner);
      expect(entry).toMatchObject({ release: "NOUS_ANDROID 0.5.0" });
      const write = (app: string, version: string) => f.notes.addMessage({ ownerUserId: owner, turnId: null, kind: "OPERATOR", status: "DONE", content: "hi", meta: { client: { app, version, form: "TABLET" } } });
      await write("NOUS_ANDROID", "0.4.9");
      await write("SPACEAPP_ANDROID", "0.6.0");
      await write("NOUS_ANDROID", "0.5.0-rc.1");
      expect(await f.done.evidence(owner, entry!)).toBeNull();
      const shipped = await write("NOUS_ANDROID", "0.5.1");
      const said = `the operator wrote from NOUS_ANDROID 0.5.1 at ${shipped.createdAt.slice(0, 16).replace("T", " ")} UTC (${shipped.id})`;
      expect(await f.done.evidence(owner, entry!)).toBe(said);
      await f.done.tick(owner);
      expect(lines(f).map(([, line]) => line)).toEqual([expect.stringContaining(`"The tablet gets the Nous app 0.5.0" (${m2}) looks finished: ${said}`)]);
      expect((await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Nous on the tablet", outcome: "PENDING", id: m2, release: "NOUS 0.5" }] }, turnCtx)).ok).toBe(false);
      // B2 (plan clipboard:ctLH0WLP19Wf, 30/11 4e9fee56 pushed 3 times): after an API restart the check finds a newer message from the same
      // release; that is the evidence Nous handled, not a new line. A newer release is new.
      const later = (version: string) => createNousRequestDone({ notes: f.notes, notifications: f.notifications, plan: async () => null, notice: f.notice, now: () => f.clock.now,
        requestStatus: async () => new Map(), releaseShipped: async () => ({ client: `NOUS_ANDROID ${version}`, text: `the operator wrote from NOUS_ANDROID ${version} at 2026-10-29 13:05 UTC (nous_msg:later000000000000000001)` }) });
      f.clock.now += 10 * 60_000;
      await later("0.5.1").tick(owner);
      expect(lines(f)).toHaveLength(1);
      await later("0.5.2").tick(owner);
      expect(lines(f)).toHaveLength(2);
    });

    it("operator 19/12 (APK 0.7.4): a release request's DONE Engineer project asks for the RELEASE, and its Done waits until the operator writes from it", async () => {
      const f = fixture(false, { projects: [{ id: "engproj:pn8mB1u2dj6n", sourceRef: m2, tickets: [] }] });
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Turbo mode in the tablet app", outcome: "PENDING", id: m2, release: "NOUS_ANDROID 0.5.0" }] }, turnCtx);
      const [entry] = await f.done.openList(owner);
      expect(await f.done.evidence(owner, entry!)).toBe("Engineer Copilot project engproj:pn8mB1u2dj6n is DONE");
      await f.done.tick(owner);
      const [[, line]] = lines(f);
      expect(line).toMatch(/waits on NOUS_ANDROID 0\.5\.0, whose candidate looks ready: Engineer Copilot project engproj:pn8mB1u2dj6n is DONE; .*ask ONE RELEASE decision now/);
      expect(line).not.toMatch(/record it with space_request_done/);
      // Its act is the RELEASE decision and a PENDING with the release, which `finished` would not count.
      expect((f.notice.mock.calls.at(-1) as unknown[])[4]).toMatchObject({ items: [{ kind: "REQUEST", finished: false, messageId: m2 }] });
      const done = { id: m2, request: "Turbo mode in the tablet app", summary: "Turbo mode is in the 0.5.0 candidate (commit b34c548), waits on public-host proof and the release", where: "stable" as const,
        verified: "engproj:pn8mB1u2dj6n DONE, commit b34c548 in rel/nous-0.5.0" };
      expect(await f.done.run(owner, done)).toMatchObject({ ok: false, refused: true, held: true, display: "Not Done: NOUS_ANDROID 0.5.0 has not reached the operator",
        result: expect.stringContaining(`${m2} waits on NOUS_ANDROID 0.5.0`) });
      // The close path too: the request it closed comes back open.
      const closed = await f.tools.execute("space_open_requests", { close: [{ messageId: m2, outcome: "SELF", done: true, where: "stable", note: done.summary, proof: [{ kind: "OTHER" as const }], verified: done.verified }] }, turnCtx);
      expect(closed.result).toMatch(/^Closed 0\.\n.*waits on NOUS_ANDROID 0\.5\.0/);
      expect(await f.done.openList(owner)).toHaveLength(1);
      expect(await f.notifications.list(owner, { status: "ALL", kind: "REQUEST_DONE", limit: 5 })).toEqual([]);
      await f.notes.addMessage({ ownerUserId: owner, turnId: null, kind: "OPERATOR", status: "DONE", content: "hi", meta: { client: { app: "NOUS_ANDROID", version: "0.5.0", form: "TABLET" } } });
      expect(await f.done.run(owner, done)).toMatchObject({ ok: true });
    });

    it("20/11: an outcome with a release, a pane and tickets is kept in the turn's strict facts (34 turn rows lost 16-19/11)", () => {
      const kept = turnOutcome({ summary: "Tablet app", outcome: "PENDING", id: m2, release: "NOUS_ANDROID 0.5.0", pane: "pane:bob0000001", tickets: ["q-20261115-015130-4db5"] }, []);
      expect(nousTurnOutcomeSchema.parse(kept)).toEqual({ summary: "Tablet app", outcome: "PENDING", messageIds: [m2] });
    });

    it("hold A and D (plan clipboard:ZWJJdBgHm64Z): a looks-finished line carries its request as an item; an act on it restarts the 6-hour no-act count", async () => {
      const state = { pane: null as string | null };
      const f = fixture(false, { pane: () => state.pane });
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Bob fixes the pane board", outcome: "PENDING", pane: "pane:bob0000001", id: m2 }] }, turnCtx);
      state.pane = "pane:bob0000001 reported done 12:40 UTC: pane board fixed";
      await f.done.tick(owner);
      const [entry] = await f.done.openList(owner);
      // The turn that carries the line acts on this request before it may answer NOTHING_NEW (31/10 11:18 UTC: consumed with nothing done).
      expect((f.notice.mock.calls.at(-1) as unknown[])[4]).toMatchObject({ items: [{ key: `request:${entry!.key}`, kind: "REQUEST", requestKey: entry!.key, messageId: m2, pane: "pane:bob0000001", finished: true, always: true }] });
      expect(await f.done.evidence(owner, entry!)).toBe("pane:bob0000001 reported done 12:40 UTC: pane board fixed");
      // D: seven quiet hours read as no act; an act on it (hold A reports it) starts the count over.
      f.clock.now += 7 * 3_600_000;
      expect(quietRequestsOf(await f.notes.listNotes(owner), f.clock.now)).toHaveLength(1);
      await f.done.acted(owner, [entry!.key]);
      expect(quietRequestsOf(await f.notes.listNotes(owner), f.clock.now)).toEqual([]);
    });

    it("R21-5 (REVIEW 1/11: a725f601 waited 6+ hours on a closed pane): a request whose pane closed or went is an item at once, reopen or reassign, once per pane", async () => {
      const panes: Record<string, boolean | null> = { "pane:bob0000001": true, "pane:dana000001": null };
      const f = fixture(false, { open: (paneId) => paneId in panes ? panes[paneId]! : false });
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Bob fixes the pane board", outcome: "PENDING", pane: "pane:bob0000001", id: m2 },
        { summary: "Dana reads the bank mail", outcome: "PENDING", pane: "pane:dana000001" }] }, turnCtx);
      await f.done.tick(owner);
      const gone = () => f.notice.mock.calls.filter(([, key]) => String(key).startsWith("request-pane:"));
      expect(gone()).toEqual([]);
      // Closed, not after 6 hours: at the next minute tick; an unreadable pane (null) waits.
      panes["pane:bob0000001"] = false;
      await f.done.tick(owner);
      const bob = (await f.done.openList(owner)).find((entry) => entry.pane === "pane:bob0000001")!;
      expect(gone()).toHaveLength(1);
      expect(gone()[0]![2]).toMatch(/^Request "Bob fixes the pane board" \(nous_msg:open00000002\) lost its pane: pane:bob0000001 is closed or gone\. Reopen it .+"operation":"reopen".+or reassign/);
      expect((gone()[0] as unknown[])[4]).toMatchObject({ items: [{ key: `request:${bob.key}`, kind: "REQUEST", requestKey: bob.key, messageId: m2, pane: "pane:bob0000001" }] });
      await f.done.tick(owner);
      expect(gone()).toHaveLength(1);
      // Reassigned to another pane that closes too: one line for that pane.
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Bob fixes the pane board", outcome: "PENDING", pane: "pane:cody000001", id: m2 }] }, turnCtx);
      await f.done.tick(owner);
      expect(gone().map(([, , line]) => String(line).match(/pane:\w+ is closed/)?.[0])).toEqual(["pane:bob0000001 is closed", "pane:cody000001 is closed"]);
      // 22/12 (nous_msg:9a735683, d6c86b47: told once, left by that turn, open for days): a day with no report, act or send brings it back, once a day.
      f.clock.now += 23 * 3_600_000;
      await f.done.tick(owner);
      expect(gone()).toHaveLength(2);
      await f.done.acted(owner, [bob.key]);
      f.clock.now += 2 * 3_600_000;
      await f.done.tick(owner);
      expect(gone()).toHaveLength(2);
      f.clock.now += 22 * 3_600_000;
      await f.done.tick(owner);
      await f.done.tick(owner);
      expect(gone()).toHaveLength(3);
      expect(gone()[2]![2]).toContain("pane:cody000001 is closed or gone");
      // A reopen naming the pane is the act that moves the item.
      expect(itemActed({ key: "k", kind: "REQUEST", line: "", pane: "pane:cody000001" }, [{ name: "space_execute", ok: true, subjects: [],
        args: { room: "Alex", actions: [{ kind: "pane", operation: "reopen", target: { paneIds: ["pane:cody000001"] } }] } }])).toBe(true);
    });

    it("27/11 Response time (nous_msg:c2f90bd0: Kate's Gemini silent 8 h, the request waited for the 6 h daily line): a request's pane silent 2 h is an item once per silence", async () => {
      const reports: Record<string, { at: string; status: string }> = { "pane:kate0000001": { at: "2026-10-29T12:35:00.000Z", status: "HEARTBEAT" } };
      const f = fixture(false, { reports });
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Kate lists the bank orders", outcome: "PENDING", pane: "pane:kate0000001", id: m2 },
        { summary: "Dana reads the bank page", outcome: "PENDING", pane: "pane:dana000001" }] }, turnCtx);
      const silent = () => f.notice.mock.calls.filter(([, key]) => String(key).startsWith("request-silent:"));
      f.clock.now = Date.parse("2026-10-29T14:30:00.000Z");
      await f.done.tick(owner);
      expect(silent()).toEqual([]);
      // Two hours after its last report; Dana's pane never reported (a browser pane) and is not judged.
      f.clock.now = Date.parse("2026-10-29T14:36:00.000Z");
      await f.done.tick(owner);
      expect(silent().map(([, , line]) => line)).toEqual([expect.stringMatching(/^Request "Kate lists the bank orders" \(nous_msg:open00000002\): pane:kate0000001 has been silent since 2026-10-29 12:35 UTC \(its last report 12:35 UTC \(HEARTBEAT\)\); its CLI may have stopped\./)]);
      await f.done.tick(owner);
      expect(silent()).toHaveLength(1);
      // A wait on the operator is not silence; a new silence after a later report comes again.
      reports["pane:kate0000001"] = { at: "2026-10-29T15:00:00.000Z", status: "NEEDS_YOU" };
      f.clock.now = Date.parse("2026-10-29T18:00:00.000Z");
      await f.done.tick(owner);
      expect(silent()).toHaveLength(1);
      reports["pane:kate0000001"] = { at: "2026-10-29T18:10:00.000Z", status: "TURN_END" };
      f.clock.now = Date.parse("2026-10-29T20:11:00.000Z");
      await f.done.tick(owner);
      expect(silent()).toHaveLength(2);
    });

    it("17/11 (ten finished requests left 16 h behind an hourly low-mode follow-up): a follow-up naming a finished request does not move it; its Done does", () => {
      const item = { key: "k", kind: "REQUEST" as const, line: "", messageId: m2, finished: true };
      const followup = { name: "space_nous_followup", ok: true, subjects: [], args: { op: "add", note: `when the operator lifts low mode: close ${m2}` } };
      expect(itemActed(item, [followup])).toBe(false);
      expect(itemActed({ ...item, finished: undefined }, [followup])).toBe(true);
      expect(itemActed(item, [{ name: "space_request_done", ok: true, subjects: [], args: { id: m2 } }])).toBe(true);
    });

    it("29/11 (nous_msg:16412ee3, alarms kept PENDING for \"a new APK\" with no pane for 3 h): a finished request's PENDING moves it only naming its pane or tickets", () => {
      const item = { key: "k", kind: "REQUEST" as const, line: "", messageId: m2, plan: "clipboard:oqnxOPjB5ppG", finished: true };
      const outcome = (...requests: Array<Record<string, unknown>>) => ({ name: "space_nous_outcome", ok: true, subjects: [], args: { requests } });
      const apk = { plan: "clipboard:oqnxOPjB5ppG", outcome: "PENDING", summary: "Needs the stable promote and a new Nous Cloud APK" };
      expect(itemActed(item, [outcome(apk)])).toBe(false);
      expect(itemActed({ ...item, finished: undefined }, [outcome(apk)])).toBe(true);
      expect(itemActed(item, [outcome({ ...apk, pane: "pane:cody0000001" })])).toBe(true);
      expect(itemActed(item, [outcome({ ...apk, tickets: ["q-20261129-062757-bc28"] })])).toBe(true);
      expect(itemActed(item, [outcome({ ...apk, outcome: "DROPPED" })])).toBe(true);
      // Another request's PENDING beside this one's Done does not hold it; a dispatch naming it moves it.
      expect(itemActed(item, [outcome({ id: m2, outcome: "SELF", summary: "Done" }, { id: "nous_msg:other0000001", outcome: "PENDING", summary: "x" })])).toBe(true);
      expect(itemActed(item, [outcome(apk), { name: "space_send_to_pane", ok: true, subjects: [], args: { text: `Build the Nous Cloud APK for ${m2}` } }])).toBe(true);
    });

    it("15/11 (nous_msg:fd6f134c bound to pane:3Ql8m-8SktBT, Andy's session): a session id given as a pane binds its real pane, and an old such binding moves there without \"lost its pane\"", async () => {
      const sessions = { "cli_session:sess00000001": "pane:andy0000001" };
      const f = fixture(false, { open: (paneId) => paneId === "pane:andy0000001", sessions });
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Andy fixes the tool failures", outcome: "PENDING", pane: "pane:sess00000001", id: m2 }] }, turnCtx);
      const [entry] = await f.done.openList(owner);
      expect(entry!.pane).toBe("pane:andy0000001");
      // A binding written before the fix: the tick moves it to the session's pane and raises no line.
      const { key, ...rest } = entry!;
      await f.notes.setNote(owner, key, JSON.stringify({ ...rest, pane: "pane:sess00000001" }));
      await f.done.tick(owner);
      expect(f.notice.mock.calls.filter(([, k]) => String(k).startsWith("request-pane:"))).toEqual([]);
      expect((await f.done.openList(owner))[0]!.pane).toBe("pane:andy0000001");
    });

    it("R22-4 (1/11: nous_msg:cc96… read \"lost its pane\" while its plan was COMPLETED and \"looks finished\" was said): a finished request never reads lost its pane", async () => {
      const panes: Record<string, boolean | null> = { "pane:bob0000001": true, "pane:cody000001": true };
      const f = fixture(false, { open: (paneId) => panes[paneId] ?? false });
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Ship the plan for the dock", outcome: "PENDING", plan: args.plan, pane: "pane:bob0000001", id: m2 },
        { summary: "Cody checks the dock on mobile", outcome: "PENDING", pane: "pane:cody000001", id: `${m2}-2` }] }, turnCtx);
      await f.done.tick(owner);
      // The plan completes and the standing orders close both panes: the tick says "looks finished" once, and no "lost its pane".
      f.complete();
      panes["pane:bob0000001"] = false;
      panes["pane:cody000001"] = false;
      await f.done.tick(owner);
      const gone = () => f.notice.mock.calls.filter(([, key]) => String(key).startsWith("request-pane:")).map(([, , line]) => String(line));
      expect(lines(f).map(([, line]) => line)).toEqual([expect.stringMatching(/^Request "Ship the plan for the dock" \(nous_msg:open00000002\) looks finished: plan clipboard:done0001 is 100%/)]);
      expect(gone()).toEqual([]);
      // Later ticks: the finished one still never does; the other request of that message, not finished, is named once that line was said.
      await f.done.tick(owner);
      await f.done.tick(owner);
      expect(gone()).toEqual([expect.stringMatching(/^Request "Cody checks the dock on mobile" .+lost its pane: pane:cody000001 is closed or gone/)]);
    });

    it("decision 38050 (13/11 1ff7a8b3, a reused pane): only a done after the latest send naming the request says it looks finished", async () => {
      const reports: Array<{ at: string; summary: string }> = [];
      const f = fixture(false, { pane: (since) => reports.filter((report) => report.at >= since).map((report) => `pane:hector0001 reported done ${report.at.slice(11, 16)} UTC: ${report.summary}`).at(-1) ?? null });
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Keep the server at 90 % utilization", outcome: "PENDING", pane: "pane:hector0001", id: m2 }] }, turnCtx);
      // The reused pane finishes unrelated work, then Nous sends it this request: no line.
      reports.push({ at: "2026-10-29T12:40:00.000Z", summary: "Space Link step 9 shipped" });
      f.clock.now = Date.parse("2026-10-29T12:45:00.000Z");
      await f.done.rebound(owner, [{ paneId: "pane:hector0001", text: `Work on ${m2.slice(0, "nous_msg:".length + 8)}: keep the server at 90 %.` }]);
      await f.done.tick(owner);
      expect(lines(f)).toEqual([]);
      // Its done after the naming send: the line.
      reports.push({ at: "2026-10-29T12:50:00.000Z", summary: "utilization at 90 %" });
      await f.done.tick(owner);
      expect(lines(f).map(([, line]) => line)).toEqual([expect.stringMatching(/looks finished: pane:hector0001 reported done 12:50 UTC: utilization at 90 %/)]);
    });

    it("queue 1002 (8/11: requests sat 6+ hours on panes of a closed room): a send naming the request moves it to that pane only when its own pane is closed", async () => {
      const panes: Record<string, boolean | null> = { "pane:bob0000001": true };
      const f = fixture(false, { open: (paneId) => panes[paneId] ?? false });
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Bob fixes the pane board", outcome: "PENDING", pane: "pane:bob0000001", id: m2 }] }, turnCtx);
      const sent = { paneId: "pane:dana000001", text: `Take over ${m2.slice(0, "nous_msg:".length + 8)}: the pane board.` };
      // Its pane still open: a helper sent the same work keeps the request where it is.
      await f.done.rebound(owner, [sent]);
      expect((await f.done.openList(owner))[0]!.pane).toBe("pane:bob0000001");
      panes["pane:bob0000001"] = false;
      await f.done.tick(owner);
      await f.done.rebound(owner, [{ paneId: "pane:erin000001", text: "Unrelated work" }, sent]);
      const [moved] = await f.done.openList(owner);
      expect(moved).toMatchObject({ pane: "pane:dana000001" });
      expect(moved!.paneGone).toBeUndefined();
    });

    it("28/11 (nous_msg:ed0d7106, 6522fbcf stayed \"no pane\" after a send named them): a request with no pane binds the pane the first send naming it reached", async () => {
      const f = fixture(false, { open: () => true });
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Dana reads the bank mail", outcome: "PENDING", id: m2, tickets: ["q-20261128-000000-abcd"] }] }, turnCtx);
      expect((await f.done.openList(owner))[0]!.pane ?? null).toBeNull();
      await f.done.rebound(owner, [{ paneId: "pane:erin000001", text: "Unrelated work" }, { paneId: "pane:dana000001", text: `Work on ${m2.slice(0, "nous_msg:".length + 8)}: the bank mail.` }]);
      expect((await f.done.openList(owner))[0]).toMatchObject({ pane: "pane:dana000001" });
    });

    it("22/12 (nous_msg:ff74db6e, briefed to three panes and never followed): a send naming a Not done message with no open request opens it on that pane", async () => {
      const id = "nous_msg:ff74db6ec43346d7a2723913", done = "nous_msg:aa74db6ec43346d7a2723913";
      const f = fixture(false, { open: () => true, statuses: { [id]: "NOT_DONE", [done]: "DONE" } });
      const send = [{ paneId: "pane:dana000001", text: `Work on ${id}, after ${done}.` }];
      const asked = [{ messageId: id, text: "Fix the dock", createdAt: "2026-10-28T10:00:00.000Z" }];
      const swept = async (at: string) => sweptRequestsOf(await f.notes.listNotes(owner), asked, Date.parse(at));
      expect(await swept("2026-10-28T15:59:00.000Z")).toEqual([]);
      expect(await swept("2026-10-28T16:00:00.000Z")).toMatchObject([{ messageId: id, summary: "Fix the dock" }]);
      await f.done.rebound(owner, send);
      await f.done.rebound(owner, send);
      expect((await f.done.openList(owner)).map((entry) => [entry.messageId, entry.pane])).toEqual([[id, "pane:dana000001"]]);
    });

    it("22/12 (nous_msg:0045070c, Space's reopen note quoted to a pane as the operator's words): a request a send reopens reads as the operator's message", async () => {
      const statuses: Record<string, NousRequestStatus> = {};
      const f = fixture(false, { open: () => true, statuses });
      const asked = await f.notes.addMessage({ ownerUserId: owner, turnId: null, kind: "OPERATOR", status: "DONE", content: "Find 200 jobs a day" });
      statuses[asked.id] = "NOT_DONE";
      await f.done.rebound(owner, [{ paneId: "pane:dana000001", text: `Work on ${asked.id}.` }]);
      expect((await f.done.openList(owner)).map((entry) => [entry.messageId, entry.summary])).toEqual([[asked.id, "Find 200 jobs a day"]]);
    });

    it("backfills once the last 7 days' PENDING outcomes that have no Done record, bound to their turn's oldest message", async () => {
      const f = fixture();
      const asked = await f.notes.addMessage({ ownerUserId: owner, turnId: null, kind: "OPERATOR", status: "DONE", content: "Telegram και vault" });
      await f.notes.addMessage({ ownerUserId: owner, turnId: "nous_turn:back001", kind: "ANSWER", status: "DONE", content: "ok", meta: { reason: "OPERATOR", startedAt: asked.createdAt, replyTo: [asked.id] } });
      const facts = (turnId: string, at: string, outcomes: Array<{ summary: string; outcome: "SELF" | "PENDING" }>) => f.notes.addTurnFacts({ turnId, ownerUserId: owner, reason: "OPERATOR",
        status: "DONE", tools: {}, planPoints: 0, outcomes, startedAt: at, endedAt: at, model: null, effort: null, costUsd: null, tokens: null, goalId: null, error: null });
      await facts("nous_turn:old00001", "2026-10-20T10:00:00.000Z", [{ summary: "Something from long ago", outcome: "PENDING" }]);
      await facts("nous_turn:back001", "2026-10-28T10:00:00.000Z", [{ summary: "Telegram buttons on decisions", outcome: "PENDING" }, { summary: "Fixed the Vault inbox import", outcome: "PENDING" }]);
      // Operator 7/12: a later SELF with no Done record (and an answer) does not close it in the backfill either.
      await facts("nous_turn:back00b", "2026-10-28T10:30:00.000Z", [{ summary: "Telegram buttons on decisions", outcome: "SELF" }]);
      // 31/10: the backfill opened 478, mostly decision, inbox and standing turns' and operator turns with no message: none of them opens.
      await facts("nous_turn:nomsg001", "2026-10-28T09:00:00.000Z", [{ summary: "An operator turn that answered no message", outcome: "PENDING" }]);
      for (const reason of ["DECISION", "INBOX", "STANDING"] as const) await f.notes.addTurnFacts({ turnId: `nous_turn:${reason.toLowerCase()}01`, ownerUserId: owner, reason, status: "DONE", tools: {},
        planPoints: 0, outcomes: [{ summary: `Inbox round: no action (${reason})`, outcome: "PENDING", messageIds: [asked.id] }], startedAt: "2026-10-28T08:00:00.000Z",
        endedAt: "2026-10-28T08:00:00.000Z", model: null, effort: null, costUsd: null, tokens: null, goalId: null, error: null });
      await f.tools.execute("space_request_done", { request: "vault", summary: "Fixed the Vault inbox import: every waiting login imports.", where: "stable", proof: [{ kind: "OTHER" as const }], verified: "Checked /nous/done on the surface the operator uses" }, ctx);
      await f.done.tick(owner);
      expect((await f.done.openList(owner)).map((entry) => [entry.messageId, entry.summary, entry.turnId])).toEqual([[asked.id, "Telegram buttons on decisions", "nous_turn:back001"]]);
      await facts("nous_turn:back002", "2026-10-28T11:00:00.000Z", [{ summary: "Another one after the backfill", outcome: "PENDING" }]);
      await f.done.tick(owner);
      expect(await f.done.openList(owner)).toHaveLength(1);
    });

    it("opens only an operator turn's PENDING request bound to an operator message; other turns refresh or close but never open", async () => {
      const f = fixture();
      const inbox = { ...ctx, turnId: "turn:inbox001", turn: { reason: "INBOX", operatorMessage: null } };
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Inbox round: no action", outcome: "PENDING" }] }, inbox);
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Approved the release decision", outcome: "PENDING" }] }, { ...inbox, turn: { reason: "DECISION", operatorMessage: null } });
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "A turn that answered no message", outcome: "PENDING" }] }, { ...ctx, turn: { ...ctx.turn, replyTo: [] } });
      expect(await f.done.openList(owner)).toEqual([]);
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Build the Requests tab for the operator", outcome: "PENDING", pane: "pane:bob0000001" }] }, turnCtx);
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Build the Requests tab for the operator: tests left", outcome: "PENDING" }] }, inbox);
      expect((await f.done.openList(owner)).map((entry) => entry.summary)).toEqual(["Build the Requests tab for the operator: tests left"]);
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Build the Requests tab for the operator: tests left", outcome: "SELF" }] }, inbox);
      // 27/11 (nous_msg:583c7629): a SELF with no Done record no longer closes it (its message read Not done forever): it stays open and comes back.
      const [still] = await f.done.openList(owner);
      expect(still).toMatchObject({ messageId: m1, reportedDone: expect.stringMatching(/^SELF at /) });
      expect(await f.done.evidence(owner, still!)).toMatch(/^you reported it SELF at .* but no Done record names it/);
      await f.tools.execute("space_request_done", { request: "Build the Requests tab for the operator", summary: "Built the Requests tab: tests pass.", where: "dev", id: m1, proof: [{ kind: "OTHER" }],
        verified: "Checked /nous/requests on dev: the tab lists every message" }, inbox);
      expect(await f.done.openList(owner)).toEqual([]);
      // Closed, never deleted (nous_notes is class A): the note keeps its data with why it closed.
      const kept = (await f.notes.listNotes(owner)).filter((note) => note.key.startsWith("request-done:open:")).map((note) => JSON.parse(note.text));
      expect(kept).toEqual([expect.objectContaining({ messageId: m1, summary: "Build the Requests tab for the operator: tests left", closedReason: "recorded in Done", closedAt: expect.any(String) })]);
    });

    it("opens a PENDING another turn reports for a named operator message (operator 7/12: 80 PENDING messages had no request)", async () => {
      const f = fixture();
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Rooms and panes in the Nous app", outcome: "PENDING", id: m1, pane: "pane:bob0000001" }] },
        { ...ctx, turnId: "turn:goal0001", turn: { reason: "GOAL", operatorMessage: null } });
      expect((await f.done.openList(owner)).map((entry) => entry.messageId)).toEqual([m1]);
    });

    it("a SELF outcome of an open request whose Done record exists closes it with a receipt naming its message, so the Requests tab reads Done (27/11 nous_msg:583c7629)", async () => {
      const f = fixture();
      await f.tools.execute("space_nous_outcome", { requests: [{ summary: "Civo account lock warning", outcome: "PENDING", pane: "pane:finn000001" }] }, turnCtx);
      // A Done record its words or id do not tie to the open request (closeOpen leaves it open); the SELF names the record's id.
      await f.done.run(owner, { request: "Signup warning release", summary: "The warning is gone from the signup page.", where: "dev", id: "nous_msg:other0000001",
        verified: "Checked /signup on dev: no lock warning" });
      expect(await f.done.openList(owner)).toHaveLength(1);
      await f.done.reported(owner, "turn:inbox002", [{ summary: "Civo account lock warning", outcome: "SELF", messageIds: [m1] }], "INBOX");
      expect(await f.done.openList(owner)).toHaveLength(1);
      await f.done.reported(owner, "turn:inbox003", [{ summary: "Civo account lock warning", outcome: "SELF", messageIds: [m1], id: "nous_msg:other0000001" }], "INBOX");
      expect(await f.done.openList(owner)).toEqual([]);
      const notes = await f.notes.listNotes(owner);
      expect(notes.find((note) => note.key === requestDoneReceiptKey(m1))?.text).toMatch(/^recorded in Done .* \(outcome SELF at /);
      expect(notes.filter((note) => note.key.startsWith("request-done:open:")).map((note) => JSON.parse(note.text).closedReason)).toEqual(["recorded in Done"]);
    });

    it("closes once, silently, the open requests that are no operator request or whose message is already done or answered; the daily line counts the rest", async () => {
      const [a, b, c, d] = ["nous_msg:clean0000001", "nous_msg:clean0000002", "nous_msg:clean0000003", "nous_msg:clean0000004"];
      const f = fixture(false, { statuses: { [a]: "DONE", [b]: "ANSWERED", [c]: "IN_PROGRESS", [d]: "DONE" } });
      const open = (key: string, messageId: string | null, turnId: string, openedAt: string) => f.notes.setNote(owner, `request-done:open:${key}`,
        JSON.stringify({ messageId, summary: `Request ${key}`, turnId, openedAt, reportedAt: openedAt }));
      const facts = (turnId: string, reason: "OPERATOR" | "INBOX") => f.notes.addTurnFacts({ turnId, ownerUserId: owner, reason, status: "DONE", tools: {}, planPoints: 0,
        outcomes: [], startedAt: "2026-10-28T10:00:00.000Z", endedAt: "2026-10-28T10:00:00.000Z", model: null, effort: null, costUsd: null, tokens: null, goalId: null, error: null });
      await facts("nous_turn:oper0001", "OPERATOR");
      await facts("nous_turn:inbx0001", "INBOX");
      // As stable had it on 31/10: the backfill ran this morning.
      await f.notes.setNote(owner, "request-done:open-backfill", "2026-10-29T08:00:00.000Z");
      await open("000000000000000000000001", null, "nous_turn:dec00001", "2026-10-26T10:00:00.000Z");
      await open("000000000000000000000002", a, "nous_turn:inbx0001", "2026-10-26T11:00:00.000Z");
      await open("000000000000000000000003", a, "nous_turn:oper0001", "2026-10-26T12:00:00.000Z");
      await open("000000000000000000000004", b, "nous_turn:oper0001", "2026-10-27T12:00:00.000Z");
      await open("000000000000000000000005", c, "nous_turn:oper0001", "2026-10-27T13:00:00.000Z");
      // Opened after the backfill: its message's status is not judged.
      await open("000000000000000000000006", d, "nous_turn:oper0001", "2026-10-29T09:00:00.000Z");
      await f.done.tick(owner);
      expect((await f.done.openList(owner)).map((entry) => entry.key.slice(-1))).toEqual(["6", "5"]);
      const reasons = Object.fromEntries((await f.notes.listNotes(owner)).filter((note) => note.key.startsWith("request-done:open:")).map((note) => [note.key.slice(-1), JSON.parse(note.text).closedReason]));
      expect(reasons).toEqual({ 1: "backfill: not an operator request", 2: "backfill: not an operator request", 3: "already done", 4: "already done", 5: undefined, 6: undefined });
      expect(await f.notifications.list(owner, { status: "ALL", limit: 50 })).toEqual([]);
      // The daily line counts only what remains open and quiet (6 is 3.5 hours old).
      expect(lines(f)).toEqual([["request-open:daily", expect.stringMatching(/^1 open request of the operator's had nothing new for 6 hours \(oldest 2026-10-27 13:00 UTC/)]]);
      // Once: a request opened later whose message reads done stays open.
      await open("000000000000000000000007", a, "nous_turn:oper0001", "2026-10-28T10:00:00.000Z");
      await f.done.tick(owner);
      expect(await f.done.openList(owner)).toHaveLength(3);
    });

    it("lists newest first, 50 a call with the total, and closes ONE a call by key or message, with this turn's evidence, no Done notification unless done (operator 9/11)", async () => {
      const f = fixture();
      for (let n = 0; n < 60; n += 1) {
        const at = new Date(Date.parse("2026-10-29T00:00:00.000Z") + n * 60_000).toISOString();
        await f.notes.setNote(owner, `request-done:open:${String(n).padStart(24, "0")}`, JSON.stringify({ messageId: `nous_msg:bulk${String(n).padStart(8, "0")}`,
          summary: `Subject${n} topic${n} item${n}`, turnId: "nous_turn:oper0001", openedAt: at, reportedAt: at }));
      }
      await f.notes.setNote(owner, "request-done:open-backfill", "2026-10-28T00:00:00.000Z");
      await f.notes.setNote(owner, "request-done:open-cleanup", "2026-10-28T00:00:00.000Z");
      const read = async (args: Record<string, unknown>, context = ctx) => {
        const result = await f.tools.execute("space_open_requests", args, context);
        return { result, list: JSON.parse(result.result.slice(result.result.indexOf("{"))) as { total: number; shown: number; requests: Array<{ key: string; messageId: string }> } };
      };
      const first = await read({});
      expect(first.list).toMatchObject({ total: 60, offset: 0, shown: 50 });
      expect(first.list.requests[0]).toMatchObject({ key: "000000000000000000000059", messageId: "nous_msg:bulk00000059" });
      expect((await read({ offset: 50 })).list.requests.at(-1)!.key).toBe("000000000000000000000000");
      const drop = "Inbox round, not an operator request";
      // Helpers read, never close.
      const helper = await f.tools.execute("space_open_requests", { close: [{ key: "000000000000000000000059", outcome: "DROPPED", note: drop }] }, { ...ctx, turn: { reason: "HELPER", operatorMessage: null } });
      expect(helper).toMatchObject({ ok: false, refused: true });
      expect(nousSubagentTools(nousToolDefinitions({ copilots: false })).some((tool) => tool.name === "space_open_requests")).toBe(true);
      // 9/11 03:28 UTC: 35 closed in one call; now more than one item is refused whole.
      const bulk = await f.tools.execute("space_open_requests", { close: [{ key: "000000000000000000000000", outcome: "DROPPED", note: drop },
        { key: "000000000000000000000001", outcome: "DROPPED", note: drop }] }, ctx);
      expect(bulk).toMatchObject({ ok: false, refused: true, display: "Not closed: 2 requests in one call", result: expect.stringContaining("Check one, close one") });
      expect(await f.done.openList(owner)).toHaveLength(60);
      const one = async (item: Record<string, unknown>) => (await read({ close: [item] })).result.result;
      expect(await one({ key: "000000000000000000000000", outcome: "DROPPED", note: "x" })).toMatch(/^Closed 0\.\n000000000000000000000000: DROPPED needs a note naming why/);
      expect(await one({ key: "000000000000000000000000", outcome: "DROPPED", note: drop })).toMatch(/^Closed 1\./);
      // Operator rule 31/10 (STRICT): "already done" with nothing checkable is held; naming what was checked closes it.
      expect(await f.tools.execute("space_open_requests", { close: [{ messageId: "nous_msg:bulk00000058", outcome: "SELF", note: "Done long ago" }] }, ctx)).toMatchObject({ ok: false, refused: true, display: "Not closed: no proof" });
      // 27/11 (nous_msg:583c7629): a SELF or HELPER close always records its Done, so it needs where and verified like done.
      expect(await one({ messageId: "nous_msg:bulk00000058", outcome: "SELF", note: "Done long ago: q-20261029-060000-abcd is live on stable" })).toMatch(/^Closed 0\.\n.*needs where/);
      expect(await one({ messageId: "nous_msg:bulk00000057", outcome: "OPERATOR", note: "x", done: true })).toContain("nous_msg:bulk00000057: done takes SELF or HELPER");
      expect(await one({ key: "request-done:open:000000000000000000000056", outcome: "SELF", note: "/nous/requests", done: true })).toContain("needs where");
      expect(await one({ key: "000000000000000000000056", outcome: "SELF", note: "/nous/requests", done: true, where: "dev", proof: [{ kind: "OTHER" as const }], verified: "looked at it" })).toContain("done needs verified");
      expect(await one({ key: "000000000000000000000056", outcome: "SELF", note: "/nous/requests", done: true, where: "dev", proof: [{ kind: "OTHER" }] })).toContain("done needs verified");
      expect(await one({ messageId: "nous_msg:missing00001", outcome: "DROPPED", note: drop })).toContain("nous_msg:missing00001: no open request");
      expect((await read({})).list).toMatchObject({ total: 59 });
      expect(await f.notifications.list(owner, { status: "ALL", limit: 50 })).toEqual([]);
      // done: its Done record, bound to its operator message.
      const done = await read({ close: [{ key: "000000000000000000000057", outcome: "SELF", note: "Το bulk 57 έγινε.", done: true, where: "dev", proof: [{ kind: "OTHER" as const }], verified: "Checked /nous/done on the surface the operator uses" }] });
      expect(done.result.result).toMatch(/^Closed 1, 1 recorded in Done\./);
      const records = await f.notifications.list(owner, { status: "ALL", limit: 50 });
      expect(records).toEqual([expect.objectContaining({ kind: "REQUEST_DONE", dedupeKey: "nous:done:nous_msg:bulk00000057", body: "Το bulk 57 έγινε.\nChecked: Checked /nous/done on the surface the operator uses", payload: expect.objectContaining({ verified: "Checked /nous/done on the surface the operator uses" }) })]);
      expect(done.list.total).toBe(58);
    });

    it("closes an operator message with no open request by its messageId: DROPPED reads Answered, done reads Done, with no notification (Nous 6/11, 801 Not done)", async () => {
      const ids = ["nous_msg:noopen000001", "nous_msg:noopen000002", "nous_msg:noopen000003"];
      const f = fixture(false, { statuses: { [ids[0]!]: "NOT_DONE", [ids[1]!]: "NOT_DONE", [ids[2]!]: "DONE" } });
      await f.notes.setNote(owner, "request-done:open-backfill", "2026-10-28T00:00:00.000Z");
      await f.notes.setNote(owner, "request-done:open-cleanup", "2026-10-28T00:00:00.000Z");
      const drop = "Ερώτηση, απαντήθηκε στο chat";
      const close = async (item: Record<string, unknown>) => (await f.tools.execute("space_open_requests", { close: [item] }, ctx)).result;
      expect(await close({ messageId: ids[0], outcome: "DROPPED", note: drop })).toMatch(/^Closed 1\./);
      expect(await close({ messageId: ids[1], outcome: "SELF", note: "Έγινε, commit abc1234 στο stable", done: true, where: "stable", proof: [{ kind: "OTHER" as const }], verified: "commit abc1234 on main" })).toMatch(/^Closed 1, 1 recorded in Done\./);
      const result = [await close({ messageId: ids[1], outcome: "SELF", note: "Έγινε, commit abc1234 στο stable", done: true, where: "stable", proof: [{ kind: "OTHER" as const }], verified: "commit abc1234 on main" }),
        await close({ messageId: ids[2], outcome: "DROPPED", note: drop }), await close({ messageId: "nous_msg:missing00001", outcome: "DROPPED", note: drop })].join("\n");
      expect(result).toContain(`${ids[1]}: already done`);
      expect(result).toContain(`${ids[2]}: already done`);
      expect(result).toContain("nous_msg:missing00001: no open request");
      expect(await f.notifications.list(owner, { status: "ALL", limit: 50 })).toEqual([]);
      expect(await f.done.openList(owner)).toEqual([]);
      const message = (id: string) => ({ id, ownerUserId: owner, turnId: null, kind: "OPERATOR", status: "DONE", content: "Κάνε κάτι", meta: {},
        createdAt: "2026-10-29T10:00:00.000Z", updatedAt: "2026-10-29T10:00:00.000Z" }) as never;
      const answers = [{ turnId: "nous_turn:a", createdAt: "2026-10-29T10:05:00.000Z", startedAt: "2026-10-29T10:01:00.000Z", replyTo: ids.slice(0, 2) }];
      const derived = deriveNousRequests(ids.slice(0, 2).map(message), { answers, turns: [], done: [], notes: await f.notes.listNotes(owner), openDecisions: [] } as never, new Map());
      expect(derived.map((row) => row.status)).toEqual(["ANSWERED", "DONE"]);
    });

    it("lists the Requests tab's Not done messages as notDone until each is closed DROPPED or done (operator 9/11 10:21 WIB «Βλέπω 43 όπως έβλεπα»)", async () => {
      const f = fixture(false, { derived: true });
      await f.notes.setNote(owner, "request-done:open-backfill", "2026-10-28T00:00:00.000Z");
      await f.notes.setNote(owner, "request-done:open-cleanup", "2026-10-28T00:00:00.000Z");
      const [a, b] = [await f.notes.addMessage({ ownerUserId: owner, turnId: null, kind: "OPERATOR", status: "DONE", content: "Φτιάξε το Vault ".repeat(30) }),
        await f.notes.addMessage({ ownerUserId: owner, turnId: null, kind: "OPERATOR", status: "DONE", content: "Τρέξε το backup" })];
      const at = new Date(Date.now() + 1_000).toISOString();
      await f.notes.addMessage({ ownerUserId: owner, turnId: "nous_turn:nd000001", kind: "ANSWER", status: "DONE", content: "ok", meta: { reason: "OPERATOR", startedAt: a.createdAt, replyTo: [a.id, b.id] } });
      await f.notes.addTurnFacts({ turnId: "nous_turn:nd000001", ownerUserId: owner, reason: "OPERATOR", status: "DONE", tools: {}, planPoints: 0, startedAt: at, endedAt: at,
        outcomes: [{ summary: "Vault", outcome: "PENDING", messageIds: [a.id] }, { summary: "Backup", outcome: "PENDING", messageIds: [b.id] }],
        model: null, effort: null, costUsd: null, tokens: null, goalId: null, error: null });
      const read = async () => (await f.tools.execute("space_open_requests", {}, ctx)).result;
      const list = JSON.parse(await read()) as { total: number; notDone: { total: number; items: Array<{ messageId: string; createdAt: string; text: string }> } };
      expect(list).toMatchObject({ total: 0, notDone: { total: 2, items: [{ messageId: b.id, createdAt: b.createdAt, text: "Τρέξε το backup" }, { messageId: a.id }] } });
      expect(list.notDone.items[1]!.text).toHaveLength(300);
      await f.tools.execute("space_open_requests", { close: [{ messageId: a.id, outcome: "DROPPED", note: "Ο operator το άφησε, δεν το θέλει πια" }] }, ctx);
      await f.tools.execute("space_open_requests", { close: [{ messageId: b.id, outcome: "SELF", note: "Το backup έτρεξε.", done: true, where: "dev", proof: [{ kind: "OTHER" as const }], verified: "Read /var/log/space-backup.log on dev" }] }, ctx);
      expect(await read()).toBe("No open requests.");
    });

    it("closeFile: closes a file of ONE close item like close, refuses a file of more, never defaults verified, and a repeat answers already done (nous_msg:72999c27, operator 9/11)", async () => {
      const ids = ["nous_msg:file00000001", "nous_msg:file00000002", "nous_msg:file00000003"];
      const f = fixture(false, { statuses: { [ids[0]!]: "NOT_DONE", [ids[1]!]: "NOT_DONE", [ids[2]!]: "IN_PROGRESS" } });
      await f.notes.setNote(owner, "request-done:open-backfill", "2026-10-28T00:00:00.000Z");
      await f.notes.setNote(owner, "request-done:open-cleanup", "2026-10-28T00:00:00.000Z");
      await f.notes.setNote(owner, `request-done:open:${"a".repeat(24)}`, JSON.stringify({ messageId: ids[2], summary: "Fix the board", turnId: "nous_turn:oper0001",
        openedAt: "2026-10-29T10:00:00.000Z", reportedAt: "2026-10-29T10:00:00.000Z" }));
      const base = await mkdtemp(join(tmpdir(), "nous-close-file-"));
      const root = join(base, "agent-workspace");
      await mkdir(join(root, "audit"), { recursive: true });
      const line = (entry: Record<string, unknown>) => JSON.stringify(entry);
      const drop = "Ερώτηση, απαντήθηκε στο chat";
      await writeFile(join(base, "outside.jsonl"), `${line({ messageId: ids[0], outcome: "DROPPED", note: drop })}\n`);
      await symlink(join(base, "outside.jsonl"), join(root, "audit", "link.jsonl"));
      await writeFile(join(root, "audit", "many.jsonl"), [line({ messageId: ids[0], outcome: "DROPPED", note: drop }), "", line({ messageId: ids[1], outcome: "DROPPED", note: drop }), "{not json"].join("\n"));
      await writeFile(join(root, "audit", "unverified.jsonl"), line({ messageId: ids[1], outcome: "SELF", done: true, where: "stable", note: "Έγινε στο stable" }));
      await writeFile(join(root, "audit", "one.jsonl"), `${line({ messageId: ids[2], outcome: "HELPER", done: false, where: "dev", note: "n".repeat(900), proof: [{ kind: "OTHER" as const }], verified: "Read /nous/requests on dev" })}\n`);
      const files = createNousFiles({ root, artifactRoot: base, rooms: async () => [], listArtifacts: async () => [], getArtifact: async () => { throw new Error("none"); } });
      const tools = createNousTools({ requestDone: f.done, files } as unknown as NousToolDeps);
      const run = async (closeFile: string, context = ctx) => tools.execute("space_open_requests", { closeFile }, context);

      expect(await run("audit/one.jsonl", { ...ctx, turn: { reason: "HELPER", operatorMessage: null } })).toMatchObject({ ok: false, refused: true });
      expect(await run("/etc/passwd")).toMatchObject({ ok: false });
      expect(await run("audit/link.jsonl")).toMatchObject({ ok: false, result: expect.stringContaining("outside the agent workspace") });
      expect(await run("audit/many.jsonl")).toMatchObject({ ok: false, refused: true, display: expect.stringMatching(/^Not closed: 3 lines in /), result: expect.stringContaining("Check one, close one") });
      expect(await f.done.openList(owner)).toHaveLength(1);
      expect(await f.notes.listNotes(owner).then((notes) => notes.filter((note) => note.key.startsWith("request-done:open:")))).toHaveLength(1);

      // The old default "audit 6/11 results2" is gone: done with no verified is refused like a close item.
      expect(await run(`${root}/audit/unverified.jsonl`)).toMatchObject({ ok: false, refused: true, display: "Not closed: no proof" });

      const first = await run(`${root}/audit/one.jsonl`);
      expect(first.ok).toBe(true);
      expect(JSON.parse(first.result)).toMatchObject({ lines: 1, closed: 1, alreadyDone: 0, notOpen: 0, errors: [], open: 0 });
      // 27/11: a HELPER close records its Done even with done: false.
      expect(await f.notifications.list(owner, { status: "ALL", limit: 50 })).toEqual([expect.objectContaining({ kind: "REQUEST_DONE", dedupeKey: `nous:done:${ids[2]}` })]);
      const closed = (await f.notes.listNotes(owner)).filter((note) => note.key.startsWith("request-done:open:")).map((note) => JSON.parse(note.text) as { messageId: string; closedReason?: string });
      expect(closed.find((entry) => entry.messageId === ids[2])?.closedReason).toMatch(/^HELPER: n+…$/);
      // Idempotent: the same file again closes nothing new.
      expect(JSON.parse((await run("~/agent-workspace/audit/one.jsonl")).result)).toMatchObject({ lines: 1, closed: 0, alreadyDone: 1, notOpen: 0, open: 0 });
      expect((await f.notes.listNotes(owner)).filter((note) => note.key.startsWith("request-done:open:"))).toHaveLength(closed.length);
    });

    it("reopen: a message closed DROPPED (Answered) goes back to In progress with an audit line, other messages untouched, and closes again (operator 9/11 nous_msg:a45dfd55)", async () => {
      const f = fixture(false, { derived: true });
      await f.notes.setNote(owner, "request-done:open-backfill", "2026-10-28T00:00:00.000Z");
      await f.notes.setNote(owner, "request-done:open-cleanup", "2026-10-28T00:00:00.000Z");
      const [a, b] = [await f.notes.addMessage({ ownerUserId: owner, turnId: null, kind: "OPERATOR", status: "DONE", content: "Φτιάξε το Vault" }),
        await f.notes.addMessage({ ownerUserId: owner, turnId: null, kind: "OPERATOR", status: "DONE", content: "Τρέξε το backup" })];
      const at = new Date(Date.now() + 1_000).toISOString();
      await f.notes.addMessage({ ownerUserId: owner, turnId: "nous_turn:re000001", kind: "ANSWER", status: "DONE", content: "ok", meta: { reason: "OPERATOR", startedAt: a.createdAt, replyTo: [a.id, b.id] } });
      await f.notes.addTurnFacts({ turnId: "nous_turn:re000001", ownerUserId: owner, reason: "OPERATOR", status: "DONE", tools: {}, planPoints: 0, startedAt: at, endedAt: at,
        outcomes: [{ summary: "Vault", outcome: "PENDING", messageIds: [a.id] }, { summary: "Backup", outcome: "PENDING", messageIds: [b.id] }],
        model: null, effort: null, costUsd: null, tokens: null, goalId: null, error: null });
      const requests = createNousRequests({ repository: f.notes, notifications: f.notifications, plans: async () => [] });
      const status = async (id: string) => (await requests.page(owner, { limit: 50 })).requests.find((row) => row.messageId === id)?.status;
      const call = (args: Record<string, unknown>) => f.tools.execute("space_open_requests", args, ctx);
      const drop = "Ο operator το άφησε, δεν το θέλει πια";
      await call({ close: [{ messageId: a.id, outcome: "DROPPED", note: drop }] });
      await call({ close: [{ messageId: b.id, outcome: "SELF", note: "Το backup έτρεξε.", done: true, where: "dev", proof: [{ kind: "OTHER" as const }], verified: "Read /var/log/space-backup.log on dev" }] });
      expect(await status(a.id)).toBe("ANSWERED");
      expect(await status(b.id)).toBe("DONE");
      const notesBefore = (await f.notes.listNotes(owner)).filter((note) => note.key.startsWith("request-done:sent:")).map((note) => note.key);

      f.clock.now += 60_000;
      expect(await call({ reopen: { messageId: a.id, note: "short" } })).toMatchObject({ ok: false });
      expect(await call({ reopen: { messageId: a.id, note: "Το Vault δεν ανοίγει ακόμα στο stable" }, close: [{ messageId: b.id, outcome: "DROPPED", note: drop }] })).toMatchObject({ ok: false });
      // Daily Nous errors 28/11 06:34Z: the 8-character short id the world writes reopens the one message it names.
      expect(await call({ reopen: { messageId: a.id.slice(0, "nous_msg:".length + 8), note: "Το Vault δεν ανοίγει ακόμα στο stable" } })).toMatchObject({ ok: true, display: expect.stringMatching(/^Reopened /) });
      expect(await call({ reopen: { messageId: a.id, note: "Το Vault δεν ανοίγει ακόμα στο stable" } })).toMatchObject({ ok: false, result: expect.stringContaining("already open") });
      expect(await call({ reopen: { messageId: "nous_msg:nowhere00001", note: "Το Vault δεν ανοίγει ακόμα στο stable" } })).toMatchObject({ ok: false, result: expect.stringContaining("no such operator message") });
      expect(["IN_PROGRESS", "NOT_DONE"]).toContain(await status(a.id));
      expect(await status(b.id)).toBe("DONE");
      expect((await f.notes.listNotes(owner)).filter((note) => note.key.startsWith("request-done:sent:")).map((note) => note.key)).toEqual(notesBefore);
      const entries = (await f.notes.listNotes(owner)).filter((note) => note.key.startsWith("request-done:open:")).map((note) => JSON.parse(note.text) as { messageId: string; closedAt?: string; reopenedAt?: string; reopenNote?: string; reopens?: boolean });
      expect(entries.filter((entry) => entry.messageId === a.id)).toEqual(expect.arrayContaining([expect.objectContaining({ closedAt: expect.any(String), reopenedAt: expect.any(String), reopenNote: "Το Vault δεν ανοίγει ακόμα στο stable" })]));
      expect(entries.filter((entry) => entry.messageId === a.id && entry.reopens && !entry.closedAt)).toHaveLength(1);
      f.clock.now += 60_000;

      // It closes again, one at a time, with this turn's evidence.
      expect((await call({ close: [{ messageId: a.id, outcome: "SELF", note: "Το Vault ανοίγει.", done: true, where: "stable", proof: [{ kind: "OTHER" as const }], verified: "Opened http://127.0.0.1:4911/vault and read an item" }] })).result).toMatch(/^Closed 1, 1 recorded in Done\./);
      expect(await status(a.id)).toBe("DONE");
    });

    describe("a short id names its message (22/12 14:04Z: \"99930fb0\" recorded a Done and its request stayed open)", () => {
      const full = "nous_msg:99930fb0aaaaaaaaaaaaaaaa", other = "nous_msg:99930fb1bbbbbbbbbbbbbbbb";
      const done = { request: "Διόρθωσε το ημερολόγιο", summary: "Calendar sync repaired.", where: "stable" as const, proof: [{ kind: "OTHER" as const }], verified: "commit abc1234 on main" };
      const setup = async (...summaries: string[]) => {
        const f = fixture();
        // The Requests tab's own statuses judge the ids; only the two messages' ids are fixed here.
        const messages = [full, other].map((id) => ({ id, ownerUserId: owner, turnId: null, kind: "OPERATOR", status: "DONE", content: "Κάνε κάτι", meta: {}, createdAt: "2026-10-29T10:00:00.000Z", updatedAt: "2026-10-29T10:00:00.000Z" }));
        vi.spyOn(f.notes, "listOperatorMessages").mockResolvedValue(messages as never);
        const requests = createNousRequests({ repository: f.notes, notifications: f.notifications, plans: async () => [] });
        const requestDone = createNousRequestDone({ notes: f.notes, notifications: f.notifications, plan: async () => null, notice: f.notice, now: () => f.clock.now, requestStatus: requests.statuses });
        await requestDone.reported(owner, "turn:short0001", summaries.map((summary, index) => ({ summary, outcome: "PENDING" as const, id: index ? `${full}-${index + 1}` : full, messageIds: [full] })), "OPERATOR");
        const receipt = async (id: string) => (await f.notes.listNotes(owner)).some((note) => note.key === requestDoneReceiptKey(id));
        const tools = createNousTools({ requestDone, requests } as unknown as NousToolDeps);
        return { f, requestDone, tools, receipt, open: async () => (await requestDone.openList(owner)).map((entry) => entry.summary) };
      };

      it.each(["nous_msg:99930fb0", "99930fb0"])("%s closes the open request and writes the receipt on the full id", async (id) => {
        const t = await setup("Fix something else entirely");
        expect(await t.requestDone.run(owner, { ...done, id })).toMatchObject({ ok: true });
        expect(await t.open()).toEqual([]);
        expect([await t.receipt(full), await t.receipt(id), await t.requestDone.recorded(owner, { id })]).toEqual([true, false, true]);
        expect((await t.f.notifications.list(owner, { status: "ALL", limit: 50 }))[0]).toMatchObject({ dedupeKey: `nous:done:${full}` });
      });

      it("closes it when a twin already records the work", async () => {
        const t = await setup("Fix something else entirely");
        await t.requestDone.run(owner, { ...done, id: other });
        expect(await t.requestDone.run(owner, { ...done, id: "99930fb0" })).toMatchObject({ ok: false, display: "Already in Done" });
        expect(await t.open()).toEqual([]);
        expect(await t.receipt(full)).toBe(true);
      });

      it("keeps the -N part and binds a reported outcome to the full id", async () => {
        const t = await setup("Fix something else entirely", "Move the backup window");
        expect(await t.requestDone.run(owner, { ...done, id: "nous_msg:99930fb0-2" })).toMatchObject({ ok: true });
        expect(await t.receipt(`${full}-2`)).toBe(true);
        expect(await t.requestDone.named(owner, [{ summary: "Move it", id: "99930fb0-2" }, { summary: "Unknown", id: "nous_msg:77777777" }], []))
          .toEqual([{ summary: "Move it", id: `${full}-2` }, { summary: "Unknown", id: "nous_msg:77777777" }]);
      });

      it("space_open_requests closes by a short messageId, with the tool's one-request and proof kind holds", async () => {
        const close = { close: [{ messageId: "nous_msg:99930fb0", outcome: "SELF", note: "Repaired, commit abc1234", where: "stable", proof: [{ kind: "OTHER" as const }], verified: "commit abc1234 on main" }] };
        const run = async (call: unknown, ...summaries: string[]) => { const t = await setup(...summaries); return { t, result: await t.tools.execute("space_open_requests", structuredClone(call), ctx) }; };
        const one = await run(close, "Fix something else entirely");
        expect(one.result.result).toMatch(/^Closed 1, 1 recorded in Done\./);
        expect([await one.t.open(), await one.t.receipt(full)]).toEqual([[], true]);
        const two = await run(close, "Fix something else entirely", "Move the backup window");
        expect(two.result).toMatchObject({ ok: false, display: `Not closed: 2 open requests of ${full}` });
        expect(await two.t.open()).toHaveLength(2);
        const { proof: _kind, ...unsaid } = close.close[0]!;
        const ui = await run({ close: [unsaid] }, "Fix the product page");
        expect(ui.result).toMatchObject({ ok: false, display: "Not closed: no proof kind" });
        expect(await ui.t.open()).toHaveLength(1);
      });

      it("resolves against the Requests tab's own statuses, through the tool", async () => {
        const f = fixture(false, { derived: true });
        const asked = await f.notes.addMessage({ ownerUserId: owner, turnId: null, kind: "OPERATOR", status: "DONE", content: "Διόρθωσε το ημερολόγιο" });
        await f.done.reported(owner, "turn:short0002", [{ summary: "Fix something else entirely", outcome: "PENDING", id: asked.id, messageIds: [asked.id] }], "OPERATOR");
        expect(await f.tools.execute("space_request_done", { ...done, id: asked.id.slice("nous_msg:".length, "nous_msg:".length + 8) }, ctx)).toMatchObject({ ok: true });
        expect(await f.done.openList(owner)).toEqual([]);
        expect((await f.notes.listNotes(owner)).some((note) => note.key === requestDoneReceiptKey(asked.id))).toBe(true);
      });

      it("a full id and an id that names no message behave as before", async () => {
        const close = { outcome: "SELF" as const, note: "Repaired the product page, commit abc1234", where: "stable" as const, proof: [{ kind: "OTHER" as const }], verified: "commit abc1234 on main" };
        const t = await setup("Fix something else entirely", "Move the backup window");
        expect(await t.requestDone.closeMany(owner, [{ ...close, messageId: "nous_msg:77777777" }])).toMatchObject({ closed: 0, counts: { notOpen: 1, errors: [] } });
        expect(await t.requestDone.run(owner, { ...done, summary: "Unrelated words here", id: "nous_msg:77777777" })).toMatchObject({ ok: true });
        expect([await t.receipt("nous_msg:77777777"), (await t.open()).length]).toEqual([true, 2]);
        expect(await t.requestDone.named(owner, [{ summary: "Same", id: full }], [])).toEqual([{ summary: "Same", id: full }]);
        expect(await t.requestDone.closeMany(owner, [{ ...close, messageId: full }])).toMatchObject({ closed: 2 });
        const one = await setup("Fix something else entirely");
        expect(await one.requestDone.run(owner, { ...done, id: full })).toMatchObject({ ok: true });
        expect([await one.open(), await one.receipt(full)]).toEqual([[], true]);
      });

      it("an ambiguous short id closes and records nothing on any path, and says which messages it names", async () => {
        const t = await setup("Fix something else entirely");
        const id = "nous_msg:99930fb", before = await t.f.notes.listNotes(owner);
        for (const [tool, call] of [["space_request_done", { ...done, id }],
          ["space_open_requests", { close: [{ messageId: id, outcome: "DROPPED", note: "The operator no longer wants this one" }] }],
          ["space_nous_outcome", { requests: [{ summary: "Fix something else entirely", outcome: "PENDING", pane: "pane:bob0000001", id }] }]] as const) {
          const refused = await t.tools.execute(tool, call, turnCtx);
          expect(refused, tool).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("names 2 operator messages") });
          expect(refused.result).toContain(other);
        }
        expect(await t.f.notes.listNotes(owner)).toEqual(before);
        expect(await t.f.notifications.list(owner, { status: "ALL", limit: 50 })).toEqual([]);
      });
    });

    it("reopen of a message that reads Done quotes its Done record and reopens only with a note naming it (Daily Nous errors 28/11 nous_msg:e1cf06a2, 230fce7c)", async () => {
      const f = fixture(false, { derived: true });
      await f.notes.setNote(owner, "request-done:open-backfill", "2026-10-28T00:00:00.000Z");
      await f.notes.setNote(owner, "request-done:open-cleanup", "2026-10-28T00:00:00.000Z");
      const asked = await f.notes.addMessage({ ownerUserId: owner, turnId: null, kind: "OPERATOR", status: "DONE", content: "Κάνε ένα συνολικό πλάνο για Civo, E2B και Azure" });
      const at = new Date(Date.now() + 1_000).toISOString();
      await f.notes.addMessage({ ownerUserId: owner, turnId: "nous_turn:plan0001", kind: "ANSWER", status: "DONE", content: "ok", meta: { reason: "OPERATOR", startedAt: asked.createdAt, replyTo: [asked.id] } });
      await f.notes.addTurnFacts({ turnId: "nous_turn:plan0001", ownerUserId: owner, reason: "OPERATOR", status: "DONE", tools: {}, planPoints: 0, startedAt: at, endedAt: at,
        outcomes: [{ summary: "Infra plan", outcome: "PENDING", messageIds: [asked.id] }], model: null, effort: null, costUsd: null, tokens: null, goalId: null, error: null });
      const requests = createNousRequests({ repository: f.notes, notifications: f.notifications, plans: async () => [] });
      const status = async () => (await requests.page(owner, { limit: 50 })).requests.find((row) => row.messageId === asked.id)?.status;
      const call = (args: Record<string, unknown>) => f.tools.execute("space_open_requests", args, ctx);
      await f.done.run(owner, { request: "Συνολικό πλάνο Civo, E2B, Azure", summary: "Γράφτηκε το συνολικό πλάνο.", where: "no code", id: asked.id,
        verified: "Agent File artifact:GkyfzmToG6lw read back, 9 KB" });
      expect(await status()).toBe("DONE");
      const [record] = await f.notifications.list(owner, notificationListQuerySchema.parse({ status: "ALL", source: "NOUS", kind: "REQUEST_DONE" }));
      f.clock.now += 60_000;
      const refused = await call({ reopen: { messageId: asked.id, note: "Το πλάνο δεν παραδόθηκε ποτέ" } });
      // Daily Nous errors 30/11 08:43Z: a gate, so a free hold (refused), not a failed tool.
      expect(refused).toMatchObject({ ok: false, refused: true, display: "Not reopened: it reads Done" });
      expect(refused.result).toContain(`${asked.id} reads Done: ${record!.id}`);
      expect(refused.result).toContain("artifact:GkyfzmToG6lw");
      expect(await status()).toBe("DONE");
      expect(await call({ reopen: { messageId: asked.id, note: `${record!.id} missed the B2 disk and the German server` } })).toMatchObject({ ok: true });
      expect(["IN_PROGRESS", "NOT_DONE"]).toContain(await status());
    });

    it("reopen of a request already open is a refusal; an unknown message stays a failure (Daily Nous errors 22/12 14:02Z)", async () => {
      const f = fixture(false, { derived: true });
      const asked = await f.notes.addMessage({ ownerUserId: owner, turnId: null, kind: "OPERATOR", status: "DONE", content: "Φτιάξε το Inbox thread" });
      const reopen = (messageId: string) => f.tools.execute("space_open_requests", { reopen: { messageId, note: "The Inbox thread was never delivered" } }, ctx);
      expect(await reopen(asked.id)).toMatchObject({ ok: true });
      expect(await reopen(asked.id)).toMatchObject({ ok: false, refused: true, display: "Not reopened: already open", result: expect.stringContaining("already open since") });
      const unknown = await reopen("nous_msg:ffffffffffffffffffffffff");
      expect(unknown).toMatchObject({ ok: false, display: "Not reopened", result: expect.stringContaining("no such operator message") });
      expect(unknown.refused).not.toBe(true);
    });

    it("plan g4ym6_9tFv5J: the operator's Inbox follow-up reopens a Done request without the hold, and its next Done is a new record", async () => {
      const f = fixture(false, { derived: true });
      await f.notes.setNote(owner, "request-done:open-backfill", "2026-10-28T00:00:00.000Z");
      await f.notes.setNote(owner, "request-done:open-cleanup", "2026-10-28T00:00:00.000Z");
      const asked = await f.notes.addMessage({ ownerUserId: owner, turnId: null, kind: "OPERATOR", status: "DONE", content: "Φτιάξε το Inbox thread" });
      const at = new Date(Date.now() + 1_000).toISOString();
      await f.notes.addMessage({ ownerUserId: owner, turnId: "nous_turn:fu000001", kind: "ANSWER", status: "DONE", content: "ok", meta: { reason: "OPERATOR", startedAt: asked.createdAt, replyTo: [asked.id] } });
      await f.notes.addTurnFacts({ turnId: "nous_turn:fu000001", ownerUserId: owner, reason: "OPERATOR", status: "DONE", tools: {}, planPoints: 0, startedAt: at, endedAt: at,
        outcomes: [{ summary: "Inbox thread", outcome: "PENDING", messageIds: [asked.id] }], model: null, effort: null, costUsd: null, tokens: null, goalId: null, error: null });
      const done = { request: "Inbox thread", summary: "Το Inbox thread δείχνει το Done.", where: "dev" as const, id: asked.id, proof: [{ kind: "OTHER" as const }], verified: "Read /nous/inbox on dev: the thread shows the Done" };
      await f.done.run(owner, done);
      const [record] = await f.notifications.list(owner, notificationListQuerySchema.parse({ status: "ALL", source: "NOUS", kind: "REQUEST_DONE" }));
      f.clock.now += 60_000;

      expect(await f.done.reopen(owner, asked.id, "Operator follow-up in the Inbox: and the phone too")).toMatchObject({ ok: false, held: true });
      expect(await f.done.reopen(owner, asked.id, "Operator follow-up in the Inbox: and the phone too", { operator: true })).toMatchObject({ ok: true });
      // 15/12 04:10Z: an open request's reopen says since when and names the call that moves it.
      expect(await f.done.reopen(owner, asked.id, "Operator follow-up in the Inbox: again", { operator: true })).toMatchObject({ ok: false,
        line: expect.stringMatching(new RegExp(`^${asked.id}: already open since \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d UTC \\(«Operator follow-up in the Inbox: and the phone too»\\), so it reads In progress; nothing reopened\\. Move it instead: .*space_send_to_pane naming ${asked.id}.*space_request_done`)) });
      // The Inbox route acknowledges the Done he wrote under; the request's next Done is raised as a new record, never "already in Done".
      await f.notifications.setStatus(owner, record!.id, "ACKED", undefined, "followed up in the inbox");
      f.clock.now += 60_000;
      const again = await f.done.run(owner, { ...done, summary: "Το Inbox thread και το κινητό δείχνουν το follow-up." });
      expect(again).toMatchObject({ ok: true });
      expect(again.display).not.toBe("This request is already in Done");
      const records = await f.notifications.list(owner, notificationListQuerySchema.parse({ status: "ALL", source: "NOUS", kind: "REQUEST_DONE" }));
      expect(records).toHaveLength(2);
      // Φ1.4: each request note holds its status and the coded changes that led there (request-status.ts).
      const trail = (await f.notes.listNotes(owner)).filter((note) => note.key.startsWith("request-done:open:")).map((note) => JSON.parse(note.text) as { status: string; transitions: Array<{ from: string | null; to: string; code: string }> })
        .map((entry) => [entry.status, entry.transitions.map((step) => `${step.from}>${step.to}:${step.code}`).join(" ")]).sort();
      // The first Done closed no note (none was open); the reopen's fresh note opened, then its Done closed it.
      expect(trail).toEqual([["DONE", "null>OPEN:REOPENED_BY_NOUS OPEN>DONE:RECORDED_IN_DONE"]]);
      expect(records.find((item) => item.id !== record!.id)).toMatchObject({ status: "OPEN", dedupeKey: `nous:done:${asked.id}` });
    });
  });
});

describe("priority panes for Space Gateway's pace cap (operator rule 31/10, 6/11)", () => {
  it("names each pane of an open operator request once; closed requests, requests without a pane and malformed ids do not count", () => {
    const note = (key: string, entry: Record<string, unknown>) => ({ key: `request-done:open:${key}`, text: JSON.stringify({ messageId: null, summary: "Fix the focus", openedAt: "2026-11-06T03:00:00.000Z", reportedAt: "2026-11-06T03:00:00.000Z", ...entry }) });
    expect(priorityPanesOf([
      note("a", { pane: "pane:emma0001" }), note("b", { pane: "pane:emma0001" }), note("c", { pane: "pane:hugo0001" }),
      note("d", { pane: "pane:finn0001", closedAt: "2026-11-06T04:00:00.000Z" }), note("e", {}), note("f", { pane: "Emma" }),
      { key: "other:note", text: JSON.stringify({ pane: "pane:cody0001", summary: "x" }) }
    ])).toEqual(["pane:emma0001", "pane:hugo0001"]);
  });
});

describe("Done never carries what waits on the operator (operator 13/11 14:39 WIB)", () => {
  // Bruno/Bob's report of plan clipboard:YqhRIXfLAnfK reached Done with Got it while six decisions waited on the operator.
  const bob = { plan: "clipboard:YqhRIXfLAnfK", request: "Ελαφριοί τύποι CLI", where: "no code" as const,
    summary: "Ολοκληρώθηκε η μελέτη. Οι αποφάσεις Α–ΣΤ που είναι δικές σου βρίσκονται στην §7 του αρχείου." };
  it("refuses the Done record, keeps the plan open waiting on the operator and has Nous ask them on a card instead", async () => {
    const { notifications } = fixture();
    // The plan's text says what it is about: since 30/11 (8da0264c40, 1a1c4fa22c) Space raises its own card only when it can say why the plan waits.
    let plan = { id: bob.plan, source: "PLAN", title: "Light CLI types", text: "Light CLI types\nStudy which CLI types can run light; §7 of the report lists the decisions.", progressPercentage: 100, executionStatus: "COMPLETED", isCompleted: true,
      steps: [{ id: "step-1", order: 1, title: "Study the CLI types", status: "IN_PROGRESS", notes: "§7 lists the decisions" }], waitsOn: null, roomId: "room:bob00001",
      paneId: "pane:bob00001" } as unknown as ClipboardItem;
    const planNeedsYou = createPlanNeedsYou({ notifications, plans: async () => [plan], decisions: async () => [] });
    const done = createNousRequestDone({ notes: new InMemoryNousRepository(), notifications, plan: async (_who, id) => id === plan.id ? plan : null, notice: async () => undefined,
      // The wiring's hold, in memory: open under 100 % with the wait, then the plan's Needs you sync.
      holdForOperator: async (who, held, what) => { plan = { ...held, waitsOn: { kind: "OPERATOR", what, until: null }, progressPercentage: 99, executionStatus: "IN_PROGRESS", isCompleted: false }; await planNeedsYou.sync(who); } });
    const result = await done.run(owner, bob);
    expect(result).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("Not recorded in Done") });
    expect(await notifications.list(owner, notificationListQuerySchema.parse({ source: "NOUS", kind: "REQUEST_DONE", status: "ALL" }))).toEqual([]);
    expect(plan).toMatchObject({ isCompleted: false, progressPercentage: 99, waitsOn: { kind: "OPERATOR", what: expect.stringContaining("δικές σου") } });
    expect(result.result).toContain(`space_notify_operator with plan ${bob.plan}`);
    // Operator 13/11 23:56 WIB: the plan's Needs you item is there at once (Space's card until Nous raises a real one; plan-needs-you.ts).
    expect((await notifications.list(owner, { status: "NEEDS_YOU", limit: 200 })).map((card) => card.dedupeKey)).toEqual([`nous:plan:${bob.plan}`]);
    // A plan already waiting on the operator is refused whatever the summary says; a plain completion still records.
    expect(await done.run(owner, { ...bob, summary: "Έτοιμο." })).toMatchObject({ refused: true });
    plan = { ...plan, waitsOn: null };
    expect(await done.run(owner, { ...bob, summary: "Έτοιμο, τίποτα δεν περιμένει από σένα." })).toMatchObject({ ok: true });
  });

  it("refuses a pane's done report that leaves decisions to the operator; needs-you and a plain done pass", () => {
    const refused = paneProgressSchema.safeParse({ status: "done", left: [], summary: "Plan finished", report: bob.summary });
    expect(refused.success ? null : refused.error.issues[0]?.message).toBe(DONE_WAITS_ON_OPERATOR);
    expect(paneProgressSchema.safeParse({ status: "done", left: [], summary: "Done; two operator decisions pending in §7" }).success).toBe(false);
    expect(paneProgressSchema.safeParse({ status: "needs-you", summary: bob.summary, needs: "Αποφάσεις Α–ΣΤ", checked: ["file §7: the six decisions"] }).success).toBe(true);
    expect(paneProgressSchema.safeParse({ status: "done", left: [], summary: "Deployed; δεν υπάρχουν αποφάσεις δικές σου." }).success).toBe(true);
  });
});

/** Operator rule 31/10 (STRICT), ~8 of the 59 corrections 11-14/11: no close or Done without proof, no several requests under one reason. */
describe("close proof guard", () => {
  it("knows checkable evidence from a claim", () => {
    for (const text of ["q-20261114-142554-2a63 DEPLOYED on stable", "artifact:Ab12Cd34", "nous_msg:5d3c312e25ad", "http://127.0.0.1:4911/nous", "GET /api/nous/requests on stable: 11",
      "commit fd52739ba6 on main", "reports/done.png"]) expect(checkableEvidence(text), text).toBe(true);
    for (const text of ["Done long ago", "screenshot of the Done tab", "Checked on the surface the operator uses", "already done, verified", "stable: it works", "dev/stable both fine"]) expect(checkableEvidence(text), text).toBe(false);
  });

  it("holds a Done with nothing checkable, and a messageId close that would close several requests under one reason", async () => {
    const f = fixture();
    const bare = { ...args, plan: undefined, tickets: undefined };
    expect(await f.tools.execute("space_request_done", { ...bare, verified: "Checked it, it is already done" }, ctx)).toMatchObject({ ok: false, refused: true, display: "Done needs proof" });
    expect(await f.notifications.list(owner, { status: "ALL", limit: 50 })).toEqual([]);
    for (const n of [1, 2]) await f.notes.setNote(owner, `request-done:open:${String(n).repeat(24)}`, JSON.stringify({ messageId: "nous_msg:shared000001", summary: `Part ${n}`,
      turnId: "nous_turn:oper0001", openedAt: "2026-10-29T10:00:00.000Z", reportedAt: "2026-10-29T10:00:00.000Z" }));
    await f.notes.setNote(owner, "request-done:open-backfill", "2026-10-28T00:00:00.000Z");
    await f.notes.setNote(owner, "request-done:open-cleanup", "2026-10-28T00:00:00.000Z");
    const drop = "The operator withdrew this in nous_msg:later00001";
    expect(await f.tools.execute("space_open_requests", { close: [{ messageId: "nous_msg:shared000001", outcome: "DROPPED", note: drop }] }, ctx))
      .toMatchObject({ ok: false, refused: true, display: "Not closed: 2 open requests of nous_msg:shared000001", result: expect.stringContaining("111111111111111111111111") });
    expect(await f.done.openList(owner)).toHaveLength(2);
    expect((await f.tools.execute("space_open_requests", { close: [{ key: "1".repeat(24), outcome: "DROPPED", note: drop }] }, ctx)).result).toMatch(/^Closed 1\./);
    expect(await f.done.openList(owner)).toHaveLength(1);
  });
});

describe("A Done names its kinds of work, each with its proof (Φ6 (40))", () => {
  const ticket = "q-20261130-120000-abcd live on stable";
  const base = { ...args, plan: undefined, tickets: undefined, proof: undefined, where: "stable" as const, verified: ticket };
  async function open(f: ReturnType<typeof fixture>, key: string, messageId: string, summary: string) {
    await f.notes.setNote(owner, `request-done:open:${key.repeat(24)}`, JSON.stringify({ messageId, summary, turnId: "nous_turn:oper0001", openedAt: "2026-10-29T10:00:00.000Z", reportedAt: "2026-10-29T10:00:00.000Z" }));
    await f.notes.setNote(owner, "request-done:open-backfill", "2026-10-28T00:00:00.000Z");
    await f.notes.setNote(owner, "request-done:open-cleanup", "2026-10-28T00:00:00.000Z");
  }

  // 14/11 nous_msg:53161b99 (a page nobody looked at), 30/11 (routes the operator's box did not carry), 7/12 nous_msg:2a248577 (a release, not its feature).
  it.each([
    ["SCREEN", { kind: "SCREEN" }, { kind: "SCREEN", look: "https://examplestore.example/p/1" }],
    ["SCREEN with a ticket for a look", { kind: "SCREEN", look: "q-20261114-142554-2a63" }, { kind: "SCREEN", look: "artifact:abcdef12" }],
    ["BOX_ROUTES", { kind: "BOX_ROUTES", image: "stable" }, { kind: "BOX_ROUTES", image: "fast.12" }],
    ["APP_RELEASE", { kind: "APP_RELEASE", commit: "v0.6.11" }, { kind: "APP_RELEASE", commit: "cfe006a" }]
  ])("%s without its proof records nothing; with it the same Done is recorded", async (_name, bare, proven) => {
    const f = fixture();
    const done = { ...base, id: "nous_msg:kind00000001", request: "Διόρθωσέ το", summary: "Διορθώθηκε." };
    expect(await f.tools.execute("space_request_done", { ...done, proof: [{ kind: "OTHER" }, bare] }, ctx)).toMatchObject({ ok: false, refused: true });
    expect(await f.notifications.list(owner, { status: "ALL", limit: 50 })).toEqual([]);
    expect(await f.tools.execute("space_request_done", { ...done, proof: [{ kind: "OTHER" }, proven] }, ctx)).toMatchObject({ ok: true });
    // The kinds are the check's, never the record's: its strict payload stays what every client reads.
    expect((await f.notifications.list(owner, { status: "ALL", limit: 50 }))[0]!.payload).not.toHaveProperty("proof");
  });

  it("asks for the kinds whatever the words of the request are, and for none with no code", async () => {
    for (const request of ["Fix the examplestore product page", "Μετέφερε το αντίγραφο"]) {
      const f = fixture();
      const done = { ...base, id: "nous_msg:kind00000002", request, summary: "Έγινε." };
      expect(await f.tools.execute("space_request_done", done, ctx), request).toMatchObject({ ok: false, refused: true, display: "Done needs its proof kind", result: expect.stringContaining("SCREEN with look") });
      expect(await f.tools.execute("space_request_done", { ...done, where: "no code" }, ctx), request).toMatchObject({ ok: true });
    }
  });

  it("holds a close with no kinds and closes nothing; the look itself is checkable evidence", async () => {
    const f = fixture();
    await open(f, "5", "nous_msg:53161b99aaaa", "Fix the examplestore product page");
    const close = { key: "5".repeat(24), outcome: "SELF" as const, note: "Fixed", done: true, where: "dev" as const, verified: "the gallery and the price show" };
    expect(await f.tools.execute("space_open_requests", { close: [{ ...close, verified: ticket }] }, ctx)).toMatchObject({ ok: false, refused: true, display: "Not closed: no proof kind" });
    expect(await f.done.openList(owner)).toHaveLength(1);
    expect(await f.tools.execute("space_open_requests", { close: [{ ...close, proof: [{ kind: "OTHER" }] }] }, ctx)).toMatchObject({ ok: false, display: "Not closed: no proof" });
    expect((await f.tools.execute("space_open_requests", { close: [{ ...close, proof: [{ kind: "SCREEN", look: "https://examplestore.example/p/1" }] }] }, ctx)).result).toMatch(/^Closed 1, 1 recorded in Done\./);
  });

  // Slice 35: ×19 REFUSED in 7 days were requests no page work finished ("AWS sign-in shows a white page", no longer needed); the hold names their close.
  it("names the DROPPED close for a request no work finished, which closes with no proof", async () => {
    const f = fixture();
    await open(f, "6", "nous_msg:c2cec98248d1", "AWS root sign-in shows a white page");
    const held = await f.tools.execute("space_request_done", { ...base, id: "nous_msg:c2cec98248d1", request: "AWS root sign-in: white page",
      summary: "AWS rejected the Bedrock request, so the sign-in is no longer needed." }, ctx);
    expect(held).toMatchObject({ ok: false, refused: true, display: "Done needs its proof kind" });
    expect(held.result).toContain('space_open_requests {close: [{messageId: "nous_msg:c2cec98248d1", outcome: "DROPPED"');
    expect((await f.tools.execute("space_open_requests", { close: [{ messageId: "nous_msg:c2cec98248d1", outcome: "DROPPED",
      note: "AWS rejected the Bedrock request; the sign-in is no longer wanted." }] }, ctx)).ok).toBe(true);
    expect(await f.done.openList(owner)).toHaveLength(0);
  });
});

describe("Unfinished work is a Needs you, never Done (operator 26/11, nous_msg:3055345176be403e8e2b169f)", () => {
  // notification:91b298a0 reached Done at 05:39 UTC with this summary while its draft held [CONFIRM month/year].
  const incident = "Γράφτηκε η απάντηση στον Michael. Μένει να συμπληρώσεις από πότε χρησιμοποιείς Claude Code στο example.invalid και να τη στείλεις από το Upwork.";
  const draft = "Hi Michael,\n\nI have used Claude Code at example.invalid since [CONFIRM month/year].\n\nBest";
  const LEFT = "Μένει να συμπληρώσεις από πότε χρησιμοποιείς Claude Code στο example.invalid και να τη στείλεις από το Upwork.";
  const PLACEHOLDER = "I have used Claude Code at example.invalid since [CONFIRM month/year].";
  function asking(files: Record<string, string> = {}, read: TextRead = unfinishedRead(LEFT, PLACEHOLDER)) {
    const f = fixture();
    const asks: Array<{ title: string; refs: { files?: string[]; notificationId?: string } }> = [];
    const titles = new Map<string, string>();
    const done = createNousRequestDone({ notes: f.notes, notifications: f.notifications, plan: async () => null, notice: f.notice, now: () => f.clock.now,
      read, fileTexts: async (_who, refs) => refs.map((ref) => files[ref] ?? null),
      // The wiring's ask returns the open decision with the same title: one item however often it is asked.
      askOperator: async (_who, ask) => { asks.push(ask); if (!titles.has(ask.title)) titles.set(ask.title, `nous_decision:${titles.size + 1}`.padEnd(20, "0")); return titles.get(ask.title)!; } });
    return { ...f, done, asks, titles };
  }
  const reply = { id: "nous_msg:luchetta0001", request: "Reply to Michael Luchetta on Upwork", where: "no code" as const, verified: "artifact:3qJ0xCk09Pop holds the reply" };

  it("asks the model for the unfinished line, of a note and of a file apart, and tells an unread text from a finished one", async () => {
    const read = vi.fn(unfinishedRead(LEFT, PLACEHOLDER));
    expect(await unfinishedLine(read as TextRead, incident)).toBe(LEFT);
    expect(await unfinishedLine(read as TextRead, draft, true)).toBe(PLACEHOLDER);
    expect(await unfinishedLine(read as TextRead, "Το κενό [CONFIRM month/year] το συμπλήρωσα με «Μάρτιο 2025».")).toBeNull();
    expect(new Set(read.mock.calls.map(([input]) => input.question)).size).toBe(2);
    for (const unread of [undefined, async () => null, async () => { throw new Error("no gateway"); }]) expect(await unfinishedLine(unread, incident)).toBeUndefined();
  });

  it("records a Done the model could not read: it can be reopened", async () => {
    const f = asking({}, async () => null);
    expect(await f.done.run(owner, { ...reply, summary: incident })).toMatchObject({ ok: true });
    expect(f.asks).toEqual([]);
  });

  it("refuses the Done, asks ONE Needs you instead, and records a finished one", async () => {
    const f = asking();
    const result = await f.done.run(owner, { ...reply, summary: incident });
    expect(result).toMatchObject({ ok: false, refused: true, display: "Not finished: not Done", result: expect.stringContaining("Needs you (nous_decision:1") });
    await f.done.run(owner, { ...reply, summary: incident });
    expect(new Set(f.asks.map((ask) => ask.title))).toEqual(new Set(["Not finished: Reply to Michael Luchetta on Upwork"]));
    expect(f.titles.size).toBe(1);
    expect(await f.notifications.list(owner, notificationListQuerySchema.parse({ kind: "REQUEST_DONE" }))).toEqual([]);
    expect(await f.done.run(owner, { ...reply, summary: "Sent the reply to Michael on Upwork with the start date filled in." })).toMatchObject({ ok: true });
  });

  // nous_decision:004a5f08 rose beside the open f3f58c86 its message answered; 14944066 beside the open card its own note named; 79fe4aa9 named none.
  it("raises no second Needs you while the one the Done or its message names, or one asking the same, is open", async () => {
    const f = asking();
    const [decision, card] = ["nous_decision:f3f58c863c3a45ea9634c667", "notification:a87159e107664f15bf523b4b"];
    let open = [decision, card], same: string[] = [];
    const read = (async (input: { name: string }) => input.name === "same_question" ? { same } : unfinishedRead(LEFT)(input as never)) as TextRead;
    const done = createNousRequestDone({ notes: f.notes, notifications: f.notifications, plan: async () => null, notice: f.notice, now: () => f.clock.now, read,
      askOperator: async (_who, ask) => { f.asks.push(ask); return "nous_decision:asked0001"; }, openQuestions: async () => open.map((id) => ({ id, title: "Publish", text: "", askedAt: "2026-12-23T14:00:00.000Z" })) });
    const message = await f.notes.addMessage({ ownerUserId: owner, turnId: null, kind: "OPERATOR", status: "DONE", content: `Answer to decision ${decision} "Publish":\nGive me a file` });
    const waitsIn = async (id: string, extra: Record<string, string>) => expect(await done.run(owner, { ...reply, ...extra })).toMatchObject({ refused: true, result: expect.stringContaining(`Needs you (${id})`) });
    await waitsIn(decision, { id: message.id, summary: incident });
    await waitsIn(decision, { summary: `${incident} (f3f58c86)` });
    await waitsIn(card, { summary: `${incident} ${card}` });
    same = [card];
    await waitsIn(card, { summary: incident });
    expect(f.asks).toEqual([]);
    [open, same] = [[], []];
    await waitsIn("nous_decision:asked0001", { id: message.id, summary: incident });
    expect(f.asks).toHaveLength(1);
  });

  it("reads the draft a Done names and refuses its unfilled placeholder", async () => {
    const f = asking({ "artifact:3qJ0xCk09Pop": draft });
    const result = await f.done.run(owner, { ...reply, summary: "The reply to Michael is written." });
    expect(result).toMatchObject({ refused: true, result: expect.stringContaining("artifact:3qJ0xCk09Pop: I have used Claude Code at example.invalid since [CONFIRM") });
    expect(f.asks[0]!.refs.files).toEqual(["artifact:3qJ0xCk09Pop"]);
    const clean = asking({ "artifact:3qJ0xCk09Pop": draft.replace("[CONFIRM month/year]", "March 2025") });
    expect(await clean.done.run(owner, { ...reply, summary: "Sent the reply to Michael." })).toMatchObject({ ok: true });
  });

  it("a close with done: true that is unfinished keeps its request open", async () => {
    const f = asking();
    await f.notes.setNote(owner, `request-done:open:${"7".repeat(24)}`, JSON.stringify({ messageId: reply.id, summary: reply.request,
      turnId: "nous_turn:oper0001", openedAt: "2026-10-29T10:00:00.000Z", reportedAt: "2026-10-29T10:00:00.000Z" }));
    await f.notes.setNote(owner, "request-done:open-backfill", "2026-10-28T00:00:00.000Z");
    await f.notes.setNote(owner, "request-done:open-cleanup", "2026-10-28T00:00:00.000Z");
    const result = await f.done.closeMany(owner, [{ key: "7".repeat(24), outcome: "SELF", note: incident, done: true, where: "no code", verified: reply.verified }]);
    expect(result.closed).toBe(0);
    expect(result.counts.errors.join("\n")).toContain("not closed, Done not recorded");
    expect(await f.done.openList(owner)).toHaveLength(1);
    expect(f.asks).toHaveLength(1);
  });

  it("sends a Done already recorded with a placeholder back to open once, and leaves finished ones", async () => {
    const f = fixture();
    await f.tools.execute("space_request_done", { ...args, plan: undefined }, ctx);
    // The incident's record, written before this guard.
    const bad = await f.notifications.raise({ ownerUserId: owner, roomId: null, paneId: null, source: "NOUS", kind: "REQUEST_DONE", severity: "ATTENTION", title: "Your request is done", body: incident,
      dedupeKey: `nous:done:${reply.id}`, link: { surface: "nous", target: "done" }, payload: { request: reply.request, summary: incident, where: "no code", verified: reply.verified }, telegram: null });
    await f.notes.setNote(owner, requestDoneReceiptKey(reply.id), bad.id);
    const asks: string[] = [];
    const done = createNousRequestDone({ notes: f.notes, notifications: f.notifications, plan: async () => null, notice: f.notice, now: () => f.clock.now,
      read: unfinishedRead(LEFT), requestStatus: async (_who, ids) => new Map(ids.map((id) => [id, "DONE" as const])), askOperator: async (_who, ask) => { asks.push(ask.refs.notificationId!); return "nous_decision:asked0001"; } });
    await f.notes.setNote(owner, "request-done:open-backfill", "2026-10-28T00:00:00.000Z");
    await f.notes.setNote(owner, "request-done:open-cleanup", "2026-10-28T00:00:00.000Z");
    await done.tick(owner);
    await done.tick(owner);
    const records = await f.notifications.list(owner, notificationListQuerySchema.parse({ kind: "REQUEST_DONE" }));
    expect(records.find((record) => record.id === bad.id)?.status).toBe("RESOLVED");
    expect(records.filter((record) => record.status !== "RESOLVED")).toHaveLength(1);
    expect(asks).toEqual([bad.id]);
    expect((await f.notes.listNotes(owner)).some((note) => note.key === requestDoneReceiptKey(reply.id))).toBe(false);
    expect((await done.openList(owner)).map((entry) => entry.messageId)).toEqual([reply.id]);
  });
});

// Operator 23/12: six requests on open plans were closed as "not an operator request", judged on Nous's own summary of a later turn.
describe("dropping a request whose plan is open", () => {
  it("shows the operator's words, and closes only by another operator message or once the plan ended", async () => {
    const f = fixture();
    const say = (kind: "OPERATOR" | "ANSWER", content: string) => f.notes.addMessage({ ownerUserId: owner, turnId: null, kind, status: "DONE", content });
    const [asked, answer, later] = [await say("OPERATOR", "Κάνε ένα πλήρες πλάνο"), await say("ANSWER", "ok"), await say("OPERATOR", "Άφησέ το")];
    for (const key of ["request-done:open-backfill", "request-done:open-cleanup"]) await f.notes.setNote(owner, key, "2026-10-28T00:00:00.000Z");
    const open = () => f.notes.setNote(owner, `request-done:open:${"a".repeat(24)}`, JSON.stringify({ messageId: asked.id, summary: "Inbox turn: no operator request", plan: args.plan,
      turnId: "nous_turn:oper0001", openedAt: "2026-10-29T10:00:00.000Z", reportedAt: "2026-10-29T10:00:00.000Z" }));
    await open();
    expect(JSON.parse((await f.tools.execute("space_open_requests", {}, ctx)).result).requests[0]).toMatchObject({ words: "Κάνε ένα πλήρες πλάνο", summary: "Inbox turn: no operator request" });
    const drop = async (byMessageId?: string) => (await f.tools.execute("space_open_requests", { close: [{ messageId: asked.id, outcome: "DROPPED", note: "Not an operator request, my own summary", ...(byMessageId ? { byMessageId } : {}) }] }, ctx)).result;
    for (const by of [undefined, asked.id, answer.id]) {
      const held = await drop(by);
      expect(held).toMatch(/^Closed 0\./);
      expect(held).toContain("is open (70%) and the operator wrote «Κάνε ένα πλήρες πλάνο»");
    }
    expect(await f.done.openList(owner)).toHaveLength(1);
    expect(await drop(later.id)).toMatch(/^Closed 1\./);
    await open();
    f.complete();
    expect(await drop()).toMatch(/^Closed 1\./);
  });
});

describe("recording Done while the plan is open", () => {
  it("refuses a step's Done by ticket, id or plan; an explicit close ends that message alone and the plan's own Done still records", async () => {
    const statuses: Record<string, NousRequestStatus> = {};
    const f = fixture(false, { statuses });
    const say = (content: string) => f.notes.addMessage({ ownerUserId: owner, turnId: null, kind: "OPERATOR", status: "DONE", content });
    const [library, small] = [await say("Φτιάξε βιβλιοθήκη συνδέσμων"), await say("Στείλε μου τον κωδικό")];
    for (const key of ["request-done:open-backfill", "request-done:open-cleanup"]) await f.notes.setNote(owner, key, "2026-10-28T00:00:00.000Z");
    const ticket = "q-20261223-082448-9471";
    for (const [key, message, tickets] of [["a", library, [ticket]], ["b", small, []]] as const) await f.notes.setNote(owner, `request-done:open:${key.repeat(24)}`, JSON.stringify({ messageId: message.id,
      summary: `State line ${key}`, plan: args.plan, tickets, turnId: "nous_turn:oper0001", openedAt: "2026-10-29T10:00:00.000Z", reportedAt: "2026-10-29T10:00:00.000Z" }));
    const open = async () => (await f.done.openList(owner)).map((entry) => entry.messageId).sort();
    const step = { request: "Links library, step 2", summary: "Storing links is live", where: "stable" as const, verified: "GET /nous/links on stable answered 200" };
    for (const ref of [{ tickets: [ticket] }, { id: library.id }, { plan: args.plan }]) {
      const held = await f.done.run(owner, { ...step, ...ref }, "nous_turn:inbox001");
      expect(held).toMatchObject({ ok: false, refused: true });
      expect(held.result).toContain("open at 70%");
    }
    expect((await f.done.run(owner, { ...step, id: library.id })).result).toContain("«Φτιάξε βιβλιοθήκη συνδέσμων»");
    expect(await f.notifications.list(owner, notificationListQuerySchema.parse({ source: "NOUS", kind: "REQUEST_DONE" }))).toEqual([]);
    expect(await open()).toEqual([library.id, small.id].sort());
    expect(await f.done.closeMany(owner, [{ messageId: small.id, outcome: "SELF", note: "The code was sent in chat", where: "no code", verified: "Read the sent message nous_msg:sent0001 in the chat" }])).toMatchObject({ closed: 1, done: 1 });
    expect(await open()).toEqual([library.id]);
    // Reopened, a request keeps its open plan, from the newest close that has one.
    const drop = async () => f.done.closeMany(owner, [{ messageId: library.id, outcome: "DROPPED", note: "Withdrawn by the operator's later message", byMessageId: small.id }]);
    statuses[library.id] = "ANSWERED";
    for (let round = 0; round < 2; round += 1) {
      f.clock.now += 60_000;
      expect(await drop()).toMatchObject({ closed: 1 });
      expect(await f.done.reopen(owner, library.id, "Dropped by mistake")).toMatchObject({ ok: true });
      expect((await f.done.openList(owner)).map((entry) => entry.plan)).toEqual([args.plan]);
      expect(await f.done.run(owner, { ...step, id: library.id })).toMatchObject({ ok: false, refused: true });
    }
    // The real case (nous_msg:129d9673): its newest close lost the plan; the earlier, already reopened one still has it.
    const [last] = await f.done.openList(owner);
    f.clock.now += 60_000;
    await f.notes.setNote(owner, last!.key, JSON.stringify({ ...last, plan: undefined, status: "DONE", closedAt: new Date(f.clock.now).toISOString(), closedReason: "recorded in Done" }));
    f.clock.now += 60_000;
    expect(await f.done.reopen(owner, library.id, "Not finished")).toMatchObject({ ok: true });
    expect((await f.done.openList(owner)).map((entry) => entry.plan)).toEqual([args.plan]);
    f.complete();
    expect(await f.done.run(owner, { ...step, plan: args.plan, summary: "The whole links library is live" })).toMatchObject({ ok: true });
    expect(await open()).toEqual([]);
  });
});
