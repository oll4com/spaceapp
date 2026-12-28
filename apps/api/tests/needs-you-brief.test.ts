// Plan clipboard:wPbwNNNHg2q7 stage 2 (operator 12/12): every needs-you card leaves `raise` with `payload.brief` (origin and subject), a title that
// only names who asks becomes the subject, and a lookup that fails or hangs never costs a card. Fixtures are made up; no line of the audit log is here.
import { describe, expect, it, vi } from "vitest";
import { eventSchema, makeNeedsYouAsk, needsYouBrief, needsYouBriefSchema, needsYouFixedQuestion as fixed, NEEDS_YOU_START_NOW, type NotificationRaiseInput } from "@space/contracts";
import { InMemoryInboxRepository, InMemorySpaceNotificationsRepository } from "@space/db";
import { SpaceEventBus, makeSpaceId } from "@space/runtime";
import { createInboxService } from "../src/inbox/service.js";
import { browserHandoffQuestion } from "../src/notifications/browser-handoff.js";
import { BRIEF_LOOKUP_MS, buildBrief, planStep, type BriefLookups } from "../src/notifications/needs-you-brief.js";
import { createNotificationService } from "../src/notifications/service.js";
import { handsKind } from "../src/nous/hands-only.js";

const OWNER = "user:1";
const PLAN = "clipboard:plan00000001";
const PANES: Record<string, { title: string; paneName?: string }> = {
  "pane:cli": { title: "Claude Code 2", paneName: "Andy" }, "pane:browser": { title: "Browser 1" }, "pane:mail": { title: "Mail 1" }, "pane:jobs": { title: "Jobs" },
  "pane:marketing": { title: "Marketing 1" }, "pane:freelance": { title: "Freelance 1" }, "pane:security": { title: "Security 1" }
};
const lookups = (): BriefLookups => ({
  handsKind,
  room: async () => ({ name: "Test room" }),
  pane: async (id) => PANES[id] ?? null,
  plan: async () => ({ title: "Launch the test shop", text: "Launch the test shop", steps: [
    { id: "s1", order: 1, title: "Buy the domain", status: "COMPLETED" }, { id: "s2", order: 2, title: "DNS record", status: "BLOCKED" }, { id: "s3", order: 3, title: "Go live", status: "PENDING" }] }) as never,
  tabUrl: async () => "https://www.shop.example.test/login",
  request: async () => "Renew the test shop's domain today\nand tell me when it is done.",
  lastReport: async (_owner, paneId) => paneId === "pane:cli" ? { summary: "Test shop deploy to staging" } : null
});
function setup(extra: BriefLookups = lookups()) {
  const repository = new InMemorySpaceNotificationsRepository();
  const service = createNotificationService({ repository, eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
    recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }) });
  service.setBriefLookups(extra);
  service.setMail(async () => ({ subject: "Invoice 4411 for hosting", text: "The invoice is attached.", at: "2026-12-10T08:15:00.000Z", from: "Billing Example" }));
  return { repository, service };
}
const card = (source: NotificationRaiseInput["source"], kind: string, paneId: string | null, title: string, body: string, rest: Partial<NotificationRaiseInput> = {}): NotificationRaiseInput =>
  ({ ownerUserId: OWNER, roomId: paneId ? "room:1" : null, paneId, source, kind, severity: "ATTENTION", title, body, link: paneId ? { roomId: "room:1", paneId } : {}, payload: {}, ...rest }) as NotificationRaiseInput;
const paneAsk = (question: string, options: string[] = []) => makeNeedsYouAsk(question, { kind: "PANE" }, options);

/** One case per source and kind (stage 2 task 10): what its producer raises today, and the brief and title it must be stored with. */
const CASES: Array<{ name: string; raise: NotificationRaiseInput; subject: string; title: string; origin: Record<string, unknown>; triggers: string[][]; why?: string }> = [
  { name: "AGENT",
    raise: card("AGENT", "NEEDS_YOU", "pane:cli", "Andy needs you", "Which region should the test shop use?", { dedupeKey: "agent:needs-you:pane:cli", payload: { asker: "Andy", ask: paneAsk("Which region should the test shop use?", ["EU", "US"]) } }),
    subject: "Test shop deploy to staging", title: "Test shop deploy to staging", origin: { source: "AGENT", room: "Test room", pane: "Claude Code 2", agent: "Andy" }, triggers: [] },
  { name: "NOUS NEEDS_HANDS",
    raise: card("NOUS", "NEEDS_HANDS", "pane:cli", "Test room/Andy needs you", "• Sign in to the registrar and renew the domain", { dedupeKey: "nous:needs-you:pane:cli",
      payload: { asker: "Test room/Andy", items: [{ text: "Sign in to the registrar and renew the domain", about: "Domain renewal of shop.example.test", ref: "pane:cli" }], checked: ["Order nous_msg:abc12345: renew the domain"] } }),
    subject: "Domain renewal of shop.example.test", title: "Domain renewal of shop.example.test", origin: { source: "NOUS", room: "Test room", pane: "Claude Code 2", agent: "Andy" },
    triggers: [["REQUEST", "Renew the test shop's domain today", "nous_msg:abc12345"]], why: "Only you can do this: it needs a sign-in or password." },
  { name: "NOUS NEEDS_YOU (plan card)",
    raise: card("NOUS", "NEEDS_YOU", null, "Launch the test shop", "The plan waits on you.", { dedupeKey: `nous:plan:${PLAN}`,
      payload: { derived: true, planId: PLAN, what: "The DNS record at the registrar", why: "Step 2 cannot go on without it", ask: makeNeedsYouAsk("Add the DNS record?", { kind: "NOUS" }, ["Done", "Later"]) } }),
    subject: "The DNS record at the registrar", title: "Launch the test shop", origin: { source: "NOUS" }, triggers: [["PLAN", "Launch the test shop: 2/3 \"DNS record\"", PLAN]], why: "Step 2 cannot go on without it" },
  { name: "BROWSER_HANDOFF",
    raise: card("BROWSER_HANDOFF", "BROWSER_HANDOFF_REQUESTED", "pane:browser", "The browser needs you", "LOGIN: The shop's admin asks for the password again. Open the tab and sign in.", { dedupeKey: "browser-handoff:pane:browser",
      link: { roomId: "room:1", paneId: "pane:browser", target: "tab:page-1" }, payload: { ask: paneAsk("Sign in to shop.example.test (someone@example.invalid)") } }),
    subject: "The shop's admin asks for the password again.", title: "The shop's admin asks for the password again.", origin: { source: "BROWSER_HANDOFF", room: "Test room", pane: "Browser 1" },
    triggers: [["PAGE", "shop.example.test (someone@example.invalid)", "tab:page-1"]], why: "Only you can do this: it needs a sign-in or password." },
  { name: "MAIL NEEDS_USER",
    raise: card("MAIL_COPILOT", "NEEDS_USER", "pane:mail", "Pay the hosting invoice now or on its due date?", "Pay the hosting invoice now or on its due date?", { dedupeKey: "mail-copilot:ask:1",
      link: { roomId: "room:1", paneId: "pane:mail", target: "thread:someone@example.invalid:thread-1" }, payload: { ask: makeNeedsYouAsk("Pay the hosting invoice now or on its due date?", { kind: "MAIL_FIX", account: "someone@example.invalid", threadId: "thread-1" }, ["Now", "On its due date"]) } }),
    subject: "\"Invoice 4411 for hosting\" from Billing Example", title: "Pay the hosting invoice now or on its due date?", origin: { source: "MAIL_COPILOT", room: "Test room", pane: "Mail 1" },
    triggers: [["MAIL", "\"Invoice 4411 for hosting\" from Billing Example, 2026-12-10", "thread:someone@example.invalid:thread-1"]], why: "Only you can do this: it needs a payment, card or KYC." },
  { name: "MAIL REVIEW",
    raise: card("MAIL_COPILOT", "REVIEW_REQUESTED", "pane:mail", "Mail Copilot needs you (Mail 1)", "Send this reply to the hosting company?", { dedupeKey: "mail-copilot:review:1",
      link: { roomId: "room:1", paneId: "pane:mail", target: "review:mailrev:abc12345" }, payload: { asker: "Mail 1", ask: makeNeedsYouAsk("Send this reply to the hosting company?", { kind: "COPILOT_DECISION", copilot: "MAIL", item: "REVIEW", itemId: "mailrev:abc12345" }, ["Approve", "Decline"]) } }),
    subject: "\"Invoice 4411 for hosting\" from Billing Example", title: "\"Invoice 4411 for hosting\" from Billing Example", origin: { source: "MAIL_COPILOT", room: "Test room", pane: "Mail 1" },
    triggers: [["MAIL", "\"Invoice 4411 for hosting\" from Billing Example, 2026-12-10", "review:mailrev:abc12345"]] },
  { name: "JOB",
    raise: card("JOB_COPILOT", "REVIEW_REQUESTED", "pane:jobs", "Jobs needs you", "The application to Example Ltd for the backend role is filled in. Send it?", { dedupeKey: "job-apply:review:1",
      link: { roomId: "room:1", paneId: "pane:jobs", target: "job-apply-event:1" }, payload: { asker: "Jobs", ask: paneAsk("Send the application?", ["Send", "Hold"]) } }),
    subject: "The application to Example Ltd for the backend role is filled in.", title: "The application to Example Ltd for the backend role is filled in.", origin: { source: "JOB_COPILOT", room: "Test room", pane: "Jobs" }, triggers: [] },
  { name: "MARKETING",
    raise: card("MARKETING_COPILOT", "REVIEW_REQUESTED", "pane:marketing", "Marketing Copilot needs you (Marketing 1)", "Publish this post?", { dedupeKey: "marketing-copilot:review:1",
      link: { roomId: "room:1", paneId: "pane:marketing", target: "post:1" }, payload: { asker: "Marketing 1", review: { id: "post:1", channel: "LINKEDIN", text: "Our test shop opens on Monday. Come and see it." },
        ask: makeNeedsYouAsk("Publish this post?", { kind: "COPILOT_DECISION", copilot: "MARKETING", item: "REVIEW", itemId: "post:1" }, ["Approve", "Decline"]) } }),
    subject: "Our test shop opens on Monday.", title: "Our test shop opens on Monday.", origin: { source: "MARKETING_COPILOT", room: "Test room", pane: "Marketing 1" }, triggers: [] },
  { name: "FREELANCE",
    raise: card("FREELANCE_COPILOT", "REVIEW_REQUESTED", "pane:freelance", "Freelance Copilot needs you (Freelance 1)", "Send this proposal?", { dedupeKey: "freelance-copilot:review:1",
      link: { roomId: "room:1", paneId: "pane:freelance", target: "lead:1" }, payload: { asker: "Freelance 1", review: { id: "lead:1", channel: "UPWORK", text: "Proposal for the Example Ltd data pipeline job. I can start on Monday." },
        ask: makeNeedsYouAsk("Send this proposal?", { kind: "COPILOT_DECISION", copilot: "FREELANCE", item: "REVIEW", itemId: "lead:1" }, ["Approve", "Decline"]) } }),
    subject: "Proposal for the Example Ltd data pipeline job.", title: "Proposal for the Example Ltd data pipeline job.", origin: { source: "FREELANCE_COPILOT", room: "Test room", pane: "Freelance 1" }, triggers: [] },
  { name: "SECURITY",
    raise: card("SECURITY_COPILOT", "SECURITY_QUESTION", "pane:security", "Security Copilot has a question", "Port 8080 on the test host answers from the internet. Close it?", { dedupeKey: "security:question:1",
      link: { roomId: "room:1", paneId: "pane:security", target: "question:1" }, payload: { asker: null, ask: makeNeedsYouAsk("Close port 8080 on the test host?", { kind: "COPILOT_QUESTION", copilot: "SECURITY", questionId: "1" }, ["Close it", "Leave it"]) } }),
    subject: "Port 8080 on the test host answers from the internet.", title: "Port 8080 on the test host answers from the internet.", origin: { source: "SECURITY_COPILOT", room: "Test room", pane: "Security 1" }, triggers: [] },
  { name: "ROOM_AGENT",
    raise: card("ROOM_AGENT", "QUESTION", "pane:cli", "Front page of the test shop", "About: Front page of the test shop\n\nWhich theme should the front page use?", { dedupeKey: "room-agent:question:1",
      link: { roomId: "room:1", paneId: "pane:cli", surface: "room-agent" } as never, payload: { eventId: "event:1", status: "WAITING", ask: paneAsk("Which theme should the front page use?") } }),
    subject: "Front page of the test shop", title: "Front page of the test shop", origin: { source: "ROOM_AGENT", room: "Test room", pane: "Claude Code 2", agent: "Andy" }, triggers: [] }
];

describe("needs-you brief at raise", () => {
  it.each(CASES)("$name: the card is stored with its origin, its subject and a title that says what it is about", async ({ raise, subject, title, origin, triggers, why }) => {
    const { service } = setup();
    const stored = (await service.raise(raise))!;
    const brief = needsYouBriefSchema.parse(stored.payload.brief);
    expect(brief.subject).toBe(subject);
    expect({ ...brief.origin, triggers: undefined }).toEqual({ ...origin, triggers: undefined });
    expect(brief.origin.triggers.map((trigger) => [trigger.kind, trigger.label, trigger.ref])).toEqual(triggers);
    // A subject taken from the card's own first words is flagged: its builder still states none.
    expect(brief.gaps.includes("SUBJECT_FROM_BODY")).toBe(["JOB_COPILOT", "MARKETING_COPILOT", "FREELANCE_COPILOT", "SECURITY_COPILOT"].includes(raise.source));
    if (why) expect(brief.why).toBe(why);
    else expect(brief.gaps).toContain("WHY");
    // Criterion 3: no title that only names who asks is stored when the card has a subject; the producer's stays for its own compares.
    expect(stored.title).toBe(title);
    expect(stored.payload.raisedTitle).toBe(title === raise.title ? undefined : raise.title);
    expect(needsYouBrief(stored)).toEqual(brief);
  });

  it("a copilot's card never takes its pane's last work report as its subject (stable 17/12: rule cards titled with an unrelated progress line)", async () => {
    const { service } = setup({ ...lookups(), lastReport: async () => ({ summary: "Correction to Nous about the 79 inbox threads" }) });
    const stored = (await service.raise(card("MAIL_COPILOT", "RULE_PROPOSED", "pane:mail", "Mail Copilot needs you (Mail 1)", "Rule proposed: Archive bank.example.test notices", { dedupeKey: "mail-copilot:mailrule:1",
      payload: { asker: "Mail 1", ask: makeNeedsYouAsk("Rule proposed: Archive bank.example.test notices", { kind: "COPILOT_DECISION", copilot: "MAIL", item: "RULE", itemId: "mailrule:1" }, ["Approve", "Decline"]) } })))!;
    expect(needsYouBrief(stored).subject).not.toMatch(/Correction to Nous/);
    expect(stored.title).toBe("Mail Copilot needs you (Mail 1)");
  });

  it("a mail campaign's review says why it needs the operator, though its producer states none", async () => {
    const { service } = setup();
    const stored = (await service.raise(card("MAIL_COPILOT", "CAMPAIGN_REVIEW", "pane:mail", "Approve mail campaign \"Spring news\"?", "Spring news goes to 40 consented contacts from the test shop's sender.", { dedupeKey: "mail-campaign:review:1",
      payload: { ask: makeNeedsYouAsk("Read and approve mail campaign \"Spring news\" in Mail Copilot → Campaigns", { kind: "COPILOT_DECISION", copilot: "MAIL", item: "CAMPAIGN", itemId: "campaign:1" }, ["Decline"]) } })))!;
    expect(needsYouBrief(stored).why).toMatch(/^No mail of a campaign is sent before you have read it/);
    expect(needsYouBrief(stored).gaps).not.toContain("WHY");
  });

  it("a lookup that throws, finds nothing or hangs never stops the card: it is raised with what the card says and the gaps", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const failing: BriefLookups = { room: async () => { throw new Error("store down"); }, pane: async () => null, plan: () => new Promise(() => undefined),
        lastReport: async () => { throw new Error("no report"); }, handsKind: () => { throw new Error("no kinds"); } };
      const { service } = setup(failing);
      service.setMail(async () => { throw new Error("IMAP timeout"); });
      const raising = service.raise(card("MAIL_COPILOT", "REVIEW_REQUESTED", "pane:mail", "Mail Copilot needs you (Mail 1)", "Send this reply to the hosting company?", { dedupeKey: "mail-copilot:review:2",
        link: { roomId: "room:1", paneId: "pane:mail", target: "review:mailrev:abc12345" }, payload: { asker: "Mail 1", planId: PLAN, ask: paneAsk("Send this reply to the hosting company?", ["Approve", "Decline"]) } }));
      await vi.advanceTimersByTimeAsync(BRIEF_LOOKUP_MS);
      const stored = (await raising)!;
      expect(stored.status).toBe("OPEN");
      const brief = needsYouBriefSchema.parse(stored.payload.brief);
      expect(brief).toMatchObject({ subject: "", why: "", origin: { source: "MAIL_COPILOT", triggers: [{ kind: "MAIL", label: "A mail thread" }, { kind: "PLAN", label: "A plan", ref: PLAN }] } });
      expect(brief.gaps).toEqual(expect.arrayContaining(["SUBJECT", "WHY", "EFFECTS", "LOOKUP_ROOM", "LOOKUP_PANE", "LOOKUP_MAIL", "LOOKUP_PLAN"]));
      // With no subject the producer's title stays: it still says who asks.
      expect(stored.title).toBe("Mail Copilot needs you (Mail 1)");
    } finally { vi.useRealTimers(); }
    // Not even a card the builder cannot read at all is refused.
    expect(await buildBrief({ ownerUserId: OWNER, source: "AGENT", kind: "NEEDS_YOU", title: "t", body: "b", payload: null as never })).toEqual(
      { subject: "", origin: { source: "AGENT", triggers: [] }, why: "", gaps: ["SUBJECT", "WHY", "ORIGIN", "LOOKUP_FAILED"] });
  });

  it("a card carried from a closed pane keeps who asked: the names of its first brief outlive the pane", async () => {
    const { service } = setup();
    const first = (await service.raise(CASES[0]!.raise))!;
    service.setBriefLookups({ ...lookups(), pane: async () => null, lastReport: async () => null });
    const carried = (await service.raise(card("NOUS", "NEEDS_YOU", null, first.title, first.body, { dedupeKey: `nous:plan:${PLAN}`, payload: { ...first.payload, planId: PLAN, carried: [{ paneId: "pane:cli", dedupeKey: first.dedupeKey, id: first.id }] } })))!;
    const brief = needsYouBrief(carried);
    // On a plan's card the plan and its step are the subject (task 6's order); the pane's own subject was its work report.
    expect(brief).toMatchObject({ subject: "Launch the test shop: 2/3 \"DNS record\"", origin: { source: "NOUS", pane: "Claude Code 2", agent: "Andy" } });
    expect([carried.title, carried.payload.raisedTitle]).toEqual(["Test shop deploy to staging", "Andy needs you"]);
    expect(brief.origin.triggers.map((trigger) => [trigger.kind, trigger.label])).toEqual([["PLAN", "Launch the test shop: 2/3 \"DNS record\""], ["TASK", "Asked by Andy"]]);
  });

  it("the same producer title on a refreshed card is still one card, and Nous's compare still reads the producer's title", async () => {
    const { service, repository } = setup();
    const first = (await service.raise(CASES[0]!.raise))!;
    const again = (await service.raise(CASES[0]!.raise))!;
    expect(again.id).toBe(first.id);
    expect((await repository.list(OWNER, { status: "ALL", limit: 10 })).map((record) => [record.title, record.payload.raisedTitle])).toEqual([["Test shop deploy to staging", "Andy needs you"]]);
  });

  it("a title is generic because its producer says so (payload.asker), never by its words; a card stored before the field keeps its subject", async () => {
    const { service, repository } = setup();
    const own = (await service.raise({ ...CASES[0]!.raise, title: "The landlord needs you", payload: { ask: CASES[0]!.raise.payload!.ask } }))!;
    expect([own.title, own.payload.raisedTitle]).toEqual(["The landlord needs you", undefined]);
    const old = await repository.raise({ ...CASES[0]!.raise, dedupeKey: "agent:needs-you:pane:old", severity: "ATTENTION", link: CASES[0]!.raise.link ?? {}, title: "An older subject",
      payload: { ask: CASES[0]!.raise.payload!.ask, raisedTitle: "Andy needs you" } } as never);
    const inbox = createInboxService({ repository: new InMemoryInboxRepository(), notifications: service, decisions: { list: async () => [], get: async () => null },
      requests: { page: async () => ({ requests: [], hasMore: false }) }, paneKept: async () => true, panePlans: async () => new Map() } as never);
    await inbox.rebuild(OWNER);
    const rebuilt = (await service.get(OWNER, old.notification.id))!;
    expect([rebuilt.title, rebuilt.payload.raisedTitle]).toEqual(["Test shop deploy to staging", "Andy needs you"]);
  });

  it("needs-you-rebuild fills the brief of every waiting card and writes nothing when it is already today's", async () => {
    const { service, repository } = setup({});
    // A card raised before briefs: stored without one.
    const old = await repository.raise({ ...CASES[0]!.raise, severity: "ATTENTION", link: CASES[0]!.raise.link ?? {}, payload: CASES[0]!.raise.payload ?? {} } as never);
    expect(old.notification.payload.brief).toBeUndefined();
    service.setBriefLookups(lookups());
    const inbox = createInboxService({ repository: new InMemoryInboxRepository(), notifications: service, decisions: { list: async () => [], get: async () => null },
      requests: { page: async () => ({ requests: [], hasMore: false }) }, paneKept: async () => true, panePlans: async () => new Map() } as never);
    await inbox.rebuild(OWNER);
    const rebuilt = (await service.get(OWNER, old.notification.id))!;
    expect(needsYouBriefSchema.parse(rebuilt.payload.brief)).toMatchObject({ subject: "Test shop deploy to staging", origin: { room: "Test room", pane: "Claude Code 2", agent: "Andy" } });
    // Step 11 (12/12): the rebuild writes the card again as today's raise would: a title that only names who asks gives way to the subject.
    expect([rebuilt.title, rebuilt.payload.raisedTitle]).toEqual(["Test shop deploy to staging", "Andy needs you"]);
    const addPayload = vi.spyOn(repository, "rewrite");
    await inbox.rebuild(OWNER);
    expect(addPayload).not.toHaveBeenCalled();
    // A rebuild that fails for one card keeps the card and the others.
    service.setBriefLookups({ ...lookups(), lastReport: async () => ({ summary: "Another summary" }) });
    addPayload.mockRejectedValueOnce(new Error("db down"));
    await expect(inbox.rebuild(OWNER)).resolves.toBeDefined();
    expect(addPayload).toHaveBeenCalledTimes(1);
    await inbox.rebuild(OWNER);
    expect(needsYouBrief((await service.get(OWNER, old.notification.id))!).subject).toBe("Another summary");
  });

  it("the questions Space writes itself are on the fixed list, so their cards are flagged until a subject stands beside them", () => {
    // Stage 5 (12/12): the bare phrase is what a handoff with no words of its own still asks; the agent's words make it the real question.
    for (const reason of ["LOGIN:", "MFA:", "CAPTCHA:", "OTHER:", null]) for (const site of ["shop.example.test", null]) expect(fixed(browserHandoffQuestion(reason, site)), `${reason} ${site}`).toBe(true);
    for (const reason of ["LOGIN: the order form", "MFA: the order form", "CAPTCHA: the order form", "OTHER: the order form"]) for (const site of ["shop.example.test", null]) expect(fixed(browserHandoffQuestion(reason, site)), `${reason} ${site}`).toBe(false);
    expect(fixed(NEEDS_YOU_START_NOW)).toBe(true);
    expect(fixed("Which region should the test shop use?")).toBe(false);
  });

  it("says a declared hands kind to the operator in the second person", async () => {
    const brief = await buildBrief(card("AGENT", "NEEDS_YOU", "pane:cli", "Andy needs you", "Approve it", { dedupeKey: "agent:hands", payload: { hands: "DEVICE_APPROVAL" } }));
    expect(brief.why).toBe("Only you can do this: it needs an approval on your own phone or bank app.");
  });
});

describe("planStep", () => {
  const plan = { steps: [{ order: 1, title: "Domain", status: "IN_PROGRESS" }, { order: 2, title: "DNS", status: "BLOCKED" }, { order: 3, title: "Go live", status: "PENDING" }] } as never;
  it("is the step the pane's report named, else the only blocked one", () => {
    expect(planStep(plan, 3)).toBe('3/3 "Go live"');
    expect(planStep(plan, undefined)).toBe('2/3 "DNS"');
    expect(planStep(plan, 9)).toBe('2/3 "DNS"');
  });
});
