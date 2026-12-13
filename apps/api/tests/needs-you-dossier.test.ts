// Plan clipboard:wPbwNNNHg2q7 stage 3 (operator 12/12): a needs-you card's Show everything, read when asked. Every section reads on its own, history
// pages by cursor with no count cap, and only the owner reads it. Fixtures are made up; no line of the audit log is here.
import { afterEach, describe, expect, it, vi } from "vitest";
import { eventSchema, makeNeedsYouAsk, type InboxEvent, type NeedsYouDossier, type NotificationRaiseInput } from "@space/contracts";
import { InMemorySpaceNotificationsRepository } from "@space/db";
import { SpaceEventBus, makeSpaceId } from "@space/runtime";
import { DOSSIER_PAGE } from "../src/notifications/needs-you-dossier.js";
import { createNotificationService } from "../src/notifications/service.js";

const OWNER = "user:1";
const PLAN = "clipboard:plan00000001";
const ASKED = "2026-12-12T05:00:00.000Z";
afterEach(() => vi.useRealTimers());

function setup() {
  const repository = new InMemorySpaceNotificationsRepository();
  const service = createNotificationService({ repository, eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
    recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }) });
  service.setBriefLookups({
    room: async () => ({ name: "Test room" }) as never, pane: async () => ({ title: "Claude Code 2" }) as never,
    plan: async () => ({ title: "Launch the test shop", text: "Launch the test shop", steps: [
      { id: "s1", order: 1, title: "Buy the domain", status: "COMPLETED" }, { id: "s2", order: 2, title: "DNS record", status: "BLOCKED" }] }) as never
  });
  service.setMail(async () => ({ subject: "Invoice 4411 for hosting", text: "The invoice is attached: https://billing.example.test/4411", at: "2026-12-10T08:15:00.000Z", from: "Billing Example" }));
  return { repository, service };
}
const raise = (question: string, payload: Record<string, unknown> = {}, owner = OWNER): NotificationRaiseInput => ({ ownerUserId: owner, roomId: "room:1", paneId: "pane:cli",
  source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION", title: "Test shop deploy", body: question, dedupeKey: "agent:needs-you:pane:cli",
  link: { roomId: "room:1", paneId: "pane:cli", target: "thread:someone@example.invalid:thread-1" }, payload: { ask: makeNeedsYouAsk(question, { kind: "PANE" }, ["EU", "US"]), ...payload } }) as NotificationRaiseInput;
const section = (dossier: NeedsYouDossier | null, key: string) => dossier!.sections.find((entry) => entry.key === key)!;
const event = (index: number): InboxEvent => ({ id: `inbox_event:${index}`, threadId: "inbox_thread:1", at: new Date(Date.parse(ASKED) + index * 1000).toISOString(),
  type: "NOTE", actor: "NOUS", title: `Event ${index}`, body: `Body ${index}`, priority: "NORMAL" }) as never;

describe("needs-you dossier", () => {
  it("holds the card, its report, checked, recall, what and why, the plan and step, the mail, the Thread, earlier cards with answer and reason, reports since, links", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-11T05:00:00.000Z") });
    const { repository, service } = setup();
    const earlier = (await service.raise(raise("Which region should the test shop use?")))!;
    await repository.setStatus(OWNER, earlier.id, "RESOLVED", { answer: { text: "EU", at: "2026-12-11T06:00:00.000Z", routed: true }, resolvedReason: "answered in the pane" });
    vi.setSystemTime(new Date(ASKED));
    const card = (await service.raise(raise("Which region should the test shop use now?", { planId: PLAN, what: "The region, step 2", why: "Step 2 cannot go on without it",
      checked: ["The shop's config names no region"], recall: ["The operator chose EU for the last shop"] })))!;
    service.setDossierReaders({
      thread: async () => [event(1), event(2)],
      reports: async () => [{ at: "2026-12-12T06:00:00.000Z", status: "PROGRESS", summary: "Waiting for the region", needs: null, next: null, body: null },
        { at: ASKED, status: "NEEDS_YOU", summary: "Which region?", needs: "The region", next: null, body: "The whole report, longer than the card." }]
    });
    const dossier = await service.dossier(OWNER, card.id, null);
    expect(dossier!.cursor).toBeNull();
    expect(dossier!.sections.map((entry) => entry.key)).toEqual(["CARD", "REPORT", "CHECKED", "RECALL", "WHAT_WHY", "PLAN", "MAIL", "THREAD", "EARLIER", "REPORTS_SINCE", "LINKS"]);
    expect(section(dossier, "CARD").entries).toEqual(expect.arrayContaining([{ label: "Question", text: "Which region should the test shop use now?" }, { label: "Why you", text: "Step 2 cannot go on without it" },
      { label: "Answers", text: "1. EU\n2. US" }]));
    expect(section(dossier, "REPORT").entries.map((entry) => entry.text)).toEqual(["Which region?", "The region", "The whole report, longer than the card."]);
    expect(section(dossier, "CHECKED").entries[0]!.text).toBe("- The shop's config names no region");
    expect(section(dossier, "RECALL").entries[0]!.text).toBe("- The operator chose EU for the last shop");
    expect(section(dossier, "WHAT_WHY").entries.map((entry) => entry.text)).toEqual(["The region, step 2", "Step 2 cannot go on without it"]);
    expect(section(dossier, "PLAN").entries.map((entry) => entry.text)).toEqual([`Launch the test shop (${PLAN})`, "step 2 of 2 \"DNS record\"", "1. Buy the domain ✓\n2. DNS record"]);
    expect(section(dossier, "MAIL").entries[0]!.text).toContain("**Invoice 4411 for hosting** · Billing Example");
    expect(section(dossier, "THREAD").entries.map((entry) => entry.text)).toEqual(["**Event 1**\n\nBody 1", "**Event 2**\n\nBody 2"]);
    expect(section(dossier, "EARLIER").entries).toEqual([{ at: earlier.createdAt, label: "Answered", text: "**Which region should the test shop use?**\n\n«EU»\n\nanswered in the pane" }]);
    expect(section(dossier, "REPORTS_SINCE").entries).toEqual([{ at: "2026-12-12T06:00:00.000Z", label: "PROGRESS", text: "Waiting for the region" }]);
    expect(section(dossier, "LINKS").entries[0]!.text).toBe("- https://billing.example.test/4411");
  });

  it("12/12 stage 7: Earlier reads the closed cards of the topic, another key on the same mail thread too, with who closed it and why", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-11T05:00:00.000Z") });
    const { service } = setup();
    const other = (await service.raise({ ...raise("Pay invoice 4411?"), source: "MAIL_COPILOT", kind: "NEEDS_USER", dedupeKey: "mail-copilot:must-ask:someone@example.invalid:thread-1" }))!;
    await service.resolve(OWNER, other.dedupeKey!, "you handled its mail thread in Mail");
    vi.setSystemTime(new Date(ASKED));
    const card = (await service.raise({ ...raise("Which region should the test shop use now?"), source: "MAIL_COPILOT", kind: "NEEDS_USER" }))!;
    expect(card.payload.history).toEqual([expect.objectContaining({ how: "EARLIER", id: other.id, question: "Pay invoice 4411?", by: "Mail Copilot", reason: "you handled its mail thread in Mail" })]);
    service.setDossierReaders({ thread: async () => [], reports: async () => [] });
    expect(section(await service.dossier(OWNER, card.id, null), "EARLIER").entries).toEqual([{ at: other.createdAt, label: "Closed without an answer",
      text: "**Pay invoice 4411?**\n\nClosed by Mail Copilot: you handled its mail thread in Mail" }]);
  });

  it("leaves a section that fails or has nothing empty with its reason, never failing the whole", async () => {
    const { service } = setup();
    const card = (await service.raise({ ...raise("Ship it?"), link: { roomId: "room:1", paneId: "pane:cli" } } as NotificationRaiseInput))!;
    service.setDossierReaders({ thread: async () => { throw new Error("inbox down"); }, reports: async () => { throw new Error("reports down"); } });
    const dossier = await service.dossier(OWNER, card.id, null);
    expect(section(dossier, "THREAD")).toEqual({ key: "THREAD", entries: [], empty: "This could not be read now. Open Show everything again later." });
    expect(section(dossier, "REPORT").empty).toBe("This could not be read now. Open Show everything again later.");
    expect(section(dossier, "MAIL").empty).toBe("This card names no mail.");
    expect(section(dossier, "PLAN").empty).toBe("This card names no plan.");
    expect(section(dossier, "CHECKED").empty).toBe("Nothing was checked before asking.");
    expect(section(dossier, "CARD").entries.length).toBeGreaterThan(0);
  });

  it("pages the history by cursor with no count cap, and reads only the owner's card", async () => {
    const { service } = setup();
    const card = (await service.raise(raise("Ship it?")))!;
    const events = Array.from({ length: DOSSIER_PAGE + 50 }, (_, index) => event(index));
    service.setDossierReaders({ thread: async () => events });
    const first = await service.dossier(OWNER, card.id, null);
    expect(section(first, "THREAD").entries).toHaveLength(DOSSIER_PAGE);
    expect(first!.cursor).toBe(String(DOSSIER_PAGE));
    const next = await service.dossier(OWNER, card.id, first!.cursor);
    expect(next!.sections.map((entry) => entry.key)).toEqual(["THREAD", "EARLIER", "REPORTS_SINCE"]);
    expect(section(next, "THREAD").entries.map((entry) => entry.text.split("\n")[0])).toEqual(events.slice(DOSSIER_PAGE).map((entry) => `**${entry.title}**`));
    expect(next!.cursor).toBeNull();
    expect(await service.dossier("user:2", card.id, null)).toBeNull();
  });
});
