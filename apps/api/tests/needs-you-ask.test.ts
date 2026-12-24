import { describe, expect, it, vi } from "vitest";
import type { MailCopilotEvent, Pane, SpaceNotification } from "@space/contracts";
import { mailCopilotQuestionAskSchema, needsYouBriefGaps } from "@space/contracts";
import { notifyMailCopilotEvent, reaskLostNeedsUser } from "../src/mail-copilot/notify.js";
import { jobApplyNeedsYouAsk } from "../src/job-apply/service.js";
import { kindRead } from "./support/text-read-fake.js";
import { fixedQuestion, NOT_FIXED } from "./support/needs-you-fixed.js";

// Needs you as questions (plan clipboard:5AQvaoSR-IZa): every Mail Copilot needs-you record asks one question and names where the answer goes.
describe("Mail Copilot's needs-you questions", () => {
  const pane = { id: "pane:mail0001", roomId: "room:main0001", title: "Mail", mode: "MAIL_COPILOT", mailCopilotMetadata: null } as unknown as Pane;
  const event = (type: string, payload: Record<string, unknown>, message = "Needs you"): MailCopilotEvent =>
    ({ id: `mailevt:${type}`, type, message, payload, accountEmail: "op@example.com", threadId: "t1", messageId: null, paneId: pane.id, runId: null, ownerUserId: "user:operator", createdAt: "2026-10-27T04:00:00.000Z" }) as unknown as MailCopilotEvent;
  const askOf = async (input: MailCopilotEvent) => {
    const raise = vi.fn(async (value: { payload: Record<string, unknown> }) => value as never);
    await notifyMailCopilotEvent(input, { roomId: pane.roomId, pane, owner: "user:operator", notifications: { raise, resolve: vi.fn(async () => 0) }, classify: kindRead("YES_NO", "Sign the bank's form?") });
    return raise.mock.calls.map(([value]) => value.payload.ask).find(Boolean);
  };

  it("files the same subject from the same sender on one day under one Updates key, another subject, sender or day under its own (operator 4/12: Workable x6)", async () => {
    const raise = vi.fn(async (value: { dedupeKey: string }) => value as never);
    const mail = (id: string, from: string, subject: string, createdAt = "2026-12-04T05:00:00.000Z") => notifyMailCopilotEvent({ ...event("MAIL_RECEIVED", { from: { name: "Workable", address: from }, subject }),
      id, messageId: id, createdAt } as MailCopilotEvent, { roomId: pane.roomId, pane, owner: "user:operator", notifications: { raise, resolve: vi.fn(async () => 0) } });
    await mail("m1", "noreply@candidates.workablemail.com", "Thank you for applying");
    await mail("m2", "NoReply@candidates.workablemail.com", "Thank  you for applying", "2026-12-04T19:00:00.000Z");
    await mail("m3", "noreply@candidates.workablemail.com", "Your interview");
    await mail("m4", "jobs@elastic.co", "Thank you for applying");
    await mail("m5", "noreply@candidates.workablemail.com", "Thank you for applying", "2026-12-05T05:00:00.000Z");
    const keys = raise.mock.calls.map(([value]) => value.dedupeKey);
    expect(keys[0]).toBe(keys[1]);
    expect(new Set(keys).size).toBe(4);
  });

  it("asks the copilot's question, its review and rule decisions, and what to do with a mail only the operator handles", async () => {
    expect(await askOf(event("QUESTION", { questionId: "mailq:1", options: ["Yes", "No"] }, "Reply to Anna today?")))
      .toEqual({ question: "Reply to Anna today?", options: ["Yes", "No"], answer: { kind: "COPILOT_QUESTION", copilot: "MAIL", questionId: "mailq:1" } });
    expect(await askOf(event("QUESTION", { questionId: "mailq:2", options: ["Yes", "No"], recommended: "No" }, "Reply to Bob today?")))
      .toMatchObject({ options: ["Yes", "No"], recommended: "No" });
    expect(mailCopilotQuestionAskSchema.safeParse({ question: "Reply?", options: ["Yes", "No"], recommended: "Maybe" }).success).toBe(false);
    expect(await askOf(event("REVIEW_REQUESTED", { reviewId: "mailr:1" }, "Review the reply to Anna")))
      .toEqual({ question: "Review the reply to Anna", options: ["Approve", "Decline"], answer: { kind: "COPILOT_DECISION", copilot: "MAIL", item: "REVIEW", itemId: "mailr:1" } });
    // Operator 19/12: a review with its draft asks what Approve does (to whom, from where), never the agent's change note; the body says it in words.
    const raise = vi.fn(async (value: { body: string; payload: Record<string, unknown> }) => value as never);
    await notifyMailCopilotEvent(event("REVIEW_REQUESTED", { reviewId: "mailr:2", from: "crew@example.test",
      draft: { account: "op@example.com", to: ["isv@example.test"], subject: "Re: Onboarding", text: "Hello", threadId: "t1", inReplyToMessageId: "m1" } },
    "Review: Replaces mailrev:qvlhuxCZpgvT. New January date only."), { roomId: pane.roomId, pane, owner: "user:operator", notifications: { raise, resolve: vi.fn(async () => 0) } });
    expect(raise.mock.calls[0]![0].payload.ask).toMatchObject({ question: "Send this reply to isv@example.test from crew@example.test?", options: ["Approve", "Decline"] });
    expect(raise.mock.calls[0]![0].body).toBe("Review: Replaces an earlier draft. New January date only.");
    // 22/12: Bcc customers are counted in the question and listed on the card; a long To never passes the question's 300.
    raise.mockClear();
    const bcc = ["one@example.test", "two@example.test"], many = Array.from({ length: 30 }, (_, index) => `customer${index}@example.test`);
    for (const draft of [{ to: ["me@example.com"], bcc }, { to: many, cc: ["boss@example.test"] }]) {
      await notifyMailCopilotEvent(event("REVIEW_REQUESTED", { reviewId: "mailr:3", draft: { account: "op@example.com", subject: "News", text: "Hello", ...draft } }, "Review: news"),
        { roomId: pane.roomId, pane, owner: "user:operator", notifications: { raise, resolve: vi.fn(async () => 0) } });
    }
    const [hidden, long] = raise.mock.calls.map(([value]) => value.payload) as Array<{ ask: { question: string }; review: { bcc: string[] } }>;
    expect(hidden).toMatchObject({ ask: { question: "Send this new mail to me@example.com (plus 2 in Bcc) from op@example.com?" }, review: { bcc } });
    expect(long!.ask.question).toMatch(/… \(plus 1 in Cc\) from op@example\.com\?$/);
    expect(long!.ask.question.length).toBeLessThanOrEqual(300);
    expect(await askOf(event("RULE_PROPOSED", { ruleId: "mailrule:1" }, "Archive GitHub digests")))
      .toMatchObject({ answer: { kind: "COPILOT_DECISION", copilot: "MAIL", item: "RULE", itemId: "mailrule:1" } });
    // Operator 18/12: a rule card says what the rule does, never the pane's last report.
    expect(await askOf(event("RULE_PROPOSED", { ruleId: "mailrule:2", condition: { domain: "bank.example", subjectPattern: "transaction" }, action: { type: "ARCHIVE" } }, "Rule proposed: Archive bank")))
      .toMatchObject({ about: "ARCHIVE every mail from bank.example, subject like «transaction» (in op@example.com)" });
    expect(await askOf(event("NEEDS_USER", { ask: "Sign the bank's form?" }, "The bank asks for a signed form")))
      .toEqual({ question: "Sign the bank's form?", options: ["Yes", "No", "I handled it", "Ignore it"], answer: { kind: "MAIL_FIX", account: "op@example.com", threadId: "t1" } });
  });

  it("a send review and a rule proposal state why and one effect per option; the agent's own why wins (15/12 review: 40 such cards reached the operator without)", async () => {
    for (const [type, payload] of [["REVIEW_REQUESTED", { reviewId: "mailrev:1", draft: { account: "op@example.com", to: ["someone@example.invalid"], subject: "Hi", text: "Hello" } }], ["RULE_PROPOSED", { ruleId: "mailrule:1" }]] as const) {
      const raise = vi.fn(async (value: SpaceNotification) => value as never);
      await notifyMailCopilotEvent(event(type, payload), { roomId: pane.roomId, pane, owner: "user:operator", notifications: { raise, resolve: vi.fn(async () => 0) } });
      const card = raise.mock.calls[0]![0];
      // The builder (needs-you-brief.ts) takes `payload.why` and the stated effects; subject and origin it fills itself.
      const brief = { ...(card.payload.brief as object), subject: "A mail to a client", why: card.payload.why, origin: { source: "MAIL_COPILOT", pane: "Mail", triggers: [] } };
      expect(needsYouBriefGaps({ ...card, payload: { ...card.payload, brief } })).toEqual([]);
    }
    const raise = vi.fn(async (value: SpaceNotification) => value as never);
    await notifyMailCopilotEvent(event("RULE_PROPOSED", { ruleId: "mailrule:2", stated: { why: "Only you decide what is filed away for good." } }), { roomId: pane.roomId, pane, owner: "user:operator", notifications: { raise, resolve: vi.fn(async () => 0) } });
    expect(raise.mock.calls[0]![0].payload.why).toBe("Only you decide what is filed away for good.");
  });

  it("a NEEDS_USER asks its ask with its details as the body and no INFO twin; with no ask the report is all (operator 30/11 nous_msg:0e4208da, 12/12 stage 5)", async () => {
    const raise = vi.fn(async (value: { kind: string; severity: string; title: string; body: string; payload: Record<string, unknown> }) => value as never);
    const notifications = { raise, resolve: vi.fn(async () => 0) };
    await notifyMailCopilotEvent(event("NEEDS_USER", { ask: "Sign the bank's form?" }, "The bank asks for a signed form by Friday."), { roomId: pane.roomId, pane, owner: "user:operator", notifications });
    expect(raise).toHaveBeenCalledOnce();
    const question = raise.mock.calls[0]![0];
    expect(question).toMatchObject({ kind: "NEEDS_USER", severity: "ATTENTION", title: "Sign the bank's form?", payload: { ask: { question: "Sign the bank's form?" } } });
    expect(question.body).toMatch(/^The bank asks for a signed form by Friday\.\n\nChecked first:/);
    expect(fixedQuestion(question)).toEqual(NOT_FIXED);
    raise.mockClear();
    await notifyMailCopilotEvent(event("NEEDS_USER", {}, "Left a newsletter question in the inbox."), { roomId: pane.roomId, pane, owner: "user:operator", notifications });
    expect(raise).toHaveBeenCalledOnce();
    expect(raise.mock.calls[0]![0]).toMatchObject({ kind: "REPORT", severity: "INFO", body: "Left a newsletter question in the inbox.\n\nWhat you need to do: nothing" });
  });

  it("reports on one mail thread share one card, refreshed by the newest; another thread gets its own (audit 8/12: 151 of 328 reports repeated a thread)", async () => {
    const raise = vi.fn(async (value: { dedupeKey: string }) => value as never);
    const notifications = { raise, resolve: vi.fn(async () => 0) };
    await notifyMailCopilotEvent({ ...event("NEEDS_USER", {}, "Temu order waits."), id: "mailevt:a" }, { roomId: pane.roomId, pane, owner: "user:operator", notifications });
    await notifyMailCopilotEvent({ ...event("NEEDS_USER", {}, "Temu order still waits."), id: "mailevt:b" }, { roomId: pane.roomId, pane, owner: "user:operator", notifications });
    await notifyMailCopilotEvent({ ...event("NEEDS_USER", {}, "Other mail."), id: "mailevt:c", threadId: "t2" }, { roomId: pane.roomId, pane, owner: "user:operator", notifications });
    expect(raise.mock.calls.map(([value]) => value.dedupeKey)).toEqual(["mail-copilot:report:op@example.com:t1", "mail-copilot:report:op@example.com:t1", "mail-copilot:report:op@example.com:t2"]);
  });

  it("an inbox thread kept by NEEDS_USER gets its card again unless one waits, the operator answered, or it was re-asked since its newest mail (operator 12/12)", async () => {
    const card = (thread: string, extra: Record<string, unknown>) => ({ kind: "NEEDS_USER", status: "RESOLVED", createdAt: "2026-12-01T00:00:00.000Z", payload: {},
      link: { target: `thread:someone@example.invalid:${thread}` }, ...extra });
    const cards = [card("waits", { status: "READ" }), card("answered", { status: "ACKED", payload: { answer: { at: "2026-12-02T00:00:00.000Z" } } }),
      card("reasked", { payload: { reasked: true }, createdAt: "2026-12-02T00:00:00.000Z" }), card("lost", { resolvedAt: "2026-12-01T00:00:00.000Z", payload: { resolvedReason: "the copilot archived the thread" } }),
      card("answeredBefore", { status: "ACKED", payload: { answer: { at: "2026-11-01T00:00:00.000Z", text: "Later" } } })];
    const raise = vi.fn(async (value: { kind: string; dedupeKey: string; title: string; body: string; payload: Record<string, unknown> }) => value as never);
    const list = vi.fn(async (_owner: string, query: { kind?: string }) => (query.kind === "NEEDS_USER" ? cards : []) as never);
    const kept = ["waits", "answered", "reasked", "lost", "answeredBefore", "never"].map((threadId) => ({ receivedAt: "2026-12-01T12:00:00.000Z", from: "Shop Example", subject: `Order ${threadId}`,
      event: { ...event("NEEDS_USER", threadId === "never" ? { ask: "Pay the invoice today?" } : threadId === "lost" ? { stated: { hands: "IDENTITY" } } : {}, `Mail ${threadId} waits.`), id: `mailevt:${threadId}`, accountEmail: "someone@example.invalid", threadId } as MailCopilotEvent }));
    expect(await reaskLostNeedsUser(kept, { roomId: pane.roomId, pane, owner: "user:operator", notifications: { raise, list }, classify: kindRead("YES_NO", "Pay the invoice today?") })).toBe(3);
    const asks = raise.mock.calls.map(([value]) => value).filter((value) => value.kind === "NEEDS_USER");
    expect(raise).toHaveBeenCalledTimes(3);
    expect(asks.map((value) => value.dedupeKey)).toEqual(["lost", "answeredBefore", "never"].map((thread) => `mail-copilot:reask:someone@example.invalid:${thread}`));
    // Plan clipboard:wPbwNNNHg2q7 stage 5: an open question names the mail and offers no Yes/No; the body says since when it waits and how the last card ended.
    expect(asks[0]).toMatchObject({ title: 'What should happen with the mail from Shop Example about "Order lost"?', payload: { reasked: true, ownTopic: true,
      ask: { question: 'What should happen with the mail from Shop Example about "Order lost"?', options: ["I handled it", "Ignore it"], answer: { kind: "MAIL_FIX", threadId: "lost" } } } });
    // Φ6 (62): the hands the copilot declared with no ask are on the card Space raises later.
    expect(asks[0]!.payload.hands).toBe("IDENTITY");
    expect(asks[0]!.body).toContain("Asked again: this mail waits in the inbox since 2026-12-01 12:00 UTC. The previous card closed on 2026-12-01 00:00 UTC without your answer: the copilot archived the thread.");
    expect(asks[1]!.body).toContain('The previous card was answered by you on 2026-11-01 00:00 UTC: "Later", before this mail\'s newest message.');
    expect(asks[2]!.body).toContain("No earlier card on it was found.");
    // The event's own yes/no ask keeps Yes/No.
    expect(asks[2]!.payload.ask).toMatchObject({ question: "Pay the invoice today?", options: ["Yes", "No", "I handled it", "Ignore it"] });
    for (const ask of asks) expect(fixedQuestion(ask)).toEqual(NOT_FIXED);
  });

  it("a card Nous closed since the newest mail, or a thread the copilot says another thread's card asks, is not asked again (21/12: 8af90c1c, 8b7c85b4)", async () => {
    const card = (thread: string, extra: Record<string, unknown>) => ({ kind: "NEEDS_USER", status: "RESOLVED", createdAt: "2026-12-21T12:01:00.000Z", resolvedAt: "2026-12-21T12:58:00.000Z", payload: {},
      link: { target: `thread:someone@example.invalid:${thread}` }, ...extra });
    const cards = [card("nousClosed", { payload: { resolvedBy: "nous", resolvedReason: "Διπλή κάρτα" } }), card("nousBefore", { resolvedAt: "2026-12-20T00:00:00.000Z", payload: { resolvedBy: "nous" } }),
      card("open", { status: "OPEN", resolvedAt: null }), card("lostElsewhere", { payload: { resolvedReason: "its pane was closed" } })];
    const raise = vi.fn(async (value: { kind: string; dedupeKey: string }) => value as never);
    const list = vi.fn(async (_owner: string, query: { kind?: string }) => (query.kind === "NEEDS_USER" ? cards : []) as never);
    const kept = [["nousClosed"], ["nousBefore"], ["sameProcess", "open"], ["askedInLost", "lostElsewhere"]].map(([threadId, askedIn]) => ({ receivedAt: "2026-12-21T12:00:00.000Z", from: "Tests Example",
      event: { ...event("NEEDS_USER", askedIn ? { askedIn } : {}, "Same test."), id: `mailevt:${threadId}`, accountEmail: "someone@example.invalid", threadId } as MailCopilotEvent }));
    expect(await reaskLostNeedsUser(kept, { roomId: pane.roomId, pane, owner: "user:operator", notifications: { raise, list } })).toBe(2);
    expect(raise.mock.calls.map(([value]) => value.dedupeKey).filter((key) => key.includes("reask"))).toEqual(["nousBefore", "askedInLost"].map((thread) => `mail-copilot:reask:someone@example.invalid:${thread}`));
  });

  it("a no-ask report of a security alert or a failed payment gets its question card, one per thread; a copy and other reports stay reports (Nous 8/12, audit C21)", async () => {
    const raise = vi.fn(async (value: { kind: string; title: string; dedupeKey: string }) => value as never);
    const notifications = { raise, resolve: vi.fn(async () => 0) };
    // Φ3 (11): the copilot's typed alert decides the card, never the report's words.
    const send = (message: string, threadId = "t1", payload: Record<string, unknown> = {}) => notifyMailCopilotEvent({ ...event("NEEDS_USER", payload, message), id: `mailevt:${raise.mock.calls.length}`, threadId }, { roomId: pane.roomId, pane, owner: "user:operator", notifications });
    await send("Google Workspace Alerts: a sign-in for lab@example.invalid from IP 203.0.113.115 I cannot confirm.", "t1", { alert: "SECURITY_ALERT" });
    await send("Google Workspace Alerts: the same alert again.", "t1", { alert: "SECURITY_ALERT" });
    await send("LinkedIn Premium Career: the card needs updating.", "t2", { alert: "PAYMENT_FAILED" });
    await send("Hetzner: invoice 0870.", "t3", { alert: "PAYMENT_FAILED" });
    const asks = raise.mock.calls.map(([value]) => value).filter((value) => value.kind === "NEEDS_USER");
    expect(asks.map((value) => [value.title.slice(0, 16), value.dedupeKey])).toEqual([["Security alert o", "mail-copilot:must-ask:op@example.com:t1"],
      ["Security alert o", "mail-copilot:must-ask:op@example.com:t1"], ["A payment failed", "mail-copilot:must-ask:op@example.com:t2"], ["A payment failed", "mail-copilot:must-ask:op@example.com:t3"]]);
    raise.mockClear();
    await send("Google Workspace example.invalid: copy of the same failed payment, already open on another thread.", "t4", { askedIn: "t2" });
    await send("Telenova eBill: λογαριασμός 77,84 €, πληρωμή έως 28/12.", "t5");
    await send("Proxmox vzdump: το backup απέτυχε στις 2/12.", "t6");
    // Words alone ask nothing: "payment failed" / «ύποπτη σύνδεση» without the typed alert stay reports.
    await send("Hetzner: payment failed for invoice 0871.", "t7");
    await send("Google Workspace Alerts: ύποπτη σύνδεση για lab@example.invalid.", "t8");
    await send("An unknown alert kind.", "t9", { alert: "SOMETHING_ELSE" });
    expect(raise.mock.calls.map(([value]) => value.kind)).toEqual(["REPORT", "REPORT", "REPORT", "REPORT", "REPORT", "REPORT"]);
  });

  it("a decided review closes the agent card that asks only for it (27/11 card 9f8d98b7), not one that also asks for another review", async () => {
    const card = (pane: string, question: string) => ({ source: "AGENT", dedupeKey: `agent:needs-you:${pane}`, title: "Andy needs you", body: "", payload: { ask: { question } } });
    const list = vi.fn(async () => [card("pane:a", "Approve the Civo reply in Mail Copilot (review mailrev:Eds-1)"),
      card("pane:b", "Approve mailrev:Eds-1 and mailrev:Other2"), card("pane:c", "Approve mailrev:Other2")] as never);
    const resolve = vi.fn(async () => 1);
    await notifyMailCopilotEvent(event("REVIEW_DECIDED", { reviewId: "mailrev:Eds-1" }), { roomId: pane.roomId, pane, owner: "user:operator", notifications: { raise: vi.fn(), resolve, list } });
    expect(resolve.mock.calls.map((call) => (call as unknown[])[1])).toEqual(["mail-copilot:mailrev:Eds-1", "agent:needs-you:pane:a"]);
  });

  it("asks Job Copilot's question with its options and its review as Approve or Decline; other events ask nothing", () => {
    expect(jobApplyNeedsYouAsk({ type: "QUESTION", message: "Needs you: Notice period?", payload: { questionId: "jobq:1", question: "Notice period?", options: ["1 month", "3 months"] } }))
      .toEqual({ ask: { question: "Notice period?", options: ["1 month", "3 months"], answer: { kind: "COPILOT_QUESTION", copilot: "JOB", questionId: "jobq:1" } } });
    expect(jobApplyNeedsYouAsk({ type: "REVIEW_REQUESTED", message: "Review the Acme application", payload: { reviewId: "jobr:1" } }).ask)
      .toMatchObject({ options: ["Approve", "Decline"], answer: { kind: "COPILOT_DECISION", copilot: "JOB", item: "REVIEW", itemId: "jobr:1" } });
    expect(jobApplyNeedsYouAsk({ type: "HANDOFF_REQUESTED", message: "x", payload: {} })).toEqual({});
  });
});

// NEEDSYOU-004: the question routes of Design, Video, App Studio and Monitoring refuse an ask without about and why at entry (422), as the other copilots do.
describe("copilot question routes gate the brief at entry", async () => {
  const Fastify = (await import("fastify")).default;
  const { registerDesignAgentRoutes } = await import("../src/design/agent-routes.js");
  const { registerVideoAgentRoutes } = await import("../src/video/agent-routes.js");
  const { registerAppStudioAgentRoutes } = await import("../src/app-studio/agent-routes.js");
  const { registerMonitoringCopilotAgentRoutes } = await import("../src/monitoring-copilot/agent-routes.js");
  const routes = [
    { mode: "DESIGN", register: registerDesignAgentRoutes, url: "/api/cli/design/ask", body: { requestId: "dreq:abcdef12" } },
    { mode: "VIDEO", register: registerVideoAgentRoutes, url: "/api/cli/video/ask", body: { requestId: "vreq:abcdef12" } },
    { mode: "APP_STUDIO", register: registerAppStudioAgentRoutes, url: "/api/cli/app-studio/ask", body: {} },
    { mode: "MONITORING_COPILOT", register: registerMonitoringCopilotAgentRoutes, url: "/api/cli/monitoring-copilot/ask", body: {} }
  ];
  const about = "Grafana disk alert on the hz host for the dev instance";
  const why = "only the operator may approve deleting old backups";
  for (const route of routes) {
    it(`${route.mode}: 422 without about and why, asks with them`, async () => {
      const ask = vi.fn(async () => ({ id: "q1" }));
      const app = Fastify();
      app.setErrorHandler((error: Error & { statusCode?: number }, _request, reply) => reply.status(error.statusCode ?? 500).send({ message: error.message }));
      route.register(app, { ask } as never, {
        store: { getRoom: async () => ({ ownerUserId: "user:operator" }), getPane: async () => ({ id: "pane:abc12345", roomId: "room:abc12345", title: route.mode, mode: route.mode }) },
        routeOptions: {}, requireBridge: async () => ({ claims: { roomId: "room:abc12345", paneId: "pane:abc12345" } }),
        parseBody: (schema: { parse(value: unknown): unknown }, body: unknown) => schema.parse(body), parseQuery: (schema: { parse(value: unknown): unknown }, value: unknown) => schema.parse(value),
        audit: async () => undefined, uploadRoot: "/tmp"
      } as never);
      const post = (extra: Record<string, unknown>) => app.inject({ method: "POST", url: route.url, payload: { ...route.body, question: "Should I delete the backups older than 30 days?", ...extra } });
      const refused = await post({});
      expect(refused.statusCode).toBe(422);
      expect(refused.json().message).toMatch(/`about` is missing/);
      expect(ask).not.toHaveBeenCalled();
      expect((await post({ about, why })).statusCode).toBeLessThan(300);
      expect(JSON.stringify(ask.mock.calls[0])).toContain(why);
      await app.close();
    });
  }
});
