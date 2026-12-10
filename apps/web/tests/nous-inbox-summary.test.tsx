import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InboxEvent, InboxPage, InboxThreadView, SpaceNotification } from "@space/contracts";
import { NousInbox } from "../src/features/nous/NousInbox.js";
import { resetNotificationStore } from "../src/features/notifications/notification-store.js";
import { installSpaceRuntime } from "../src/runtime/SpaceRuntime.js";
import { liveRuntime } from "../src/live/live-runtime.js";
// @ts-expect-error The proof module is plain JavaScript.
import { readNeedsYouCards } from "./needs-you-cards.mjs";

const apiMock = vi.hoisted(() => ({
  inbox: vi.fn(), inboxThread: vi.fn(async () => ({ thread: null, events: [] })), actInbox: vi.fn(),
  notificationsPending: vi.fn(async () => ({ total: 0, bySource: {}, byRoom: {}, byPane: {}, latest: [] })), notifications: vi.fn(async () => ({ notifications: [] })),
  nousPaneBoard: vi.fn(async () => ({ board: { rooms: [], settings: {} } })),
  // Pane-report text renders AgentFileMentions, which reads the Agent Files index.
  artifacts: vi.fn(async () => ({ data: [], pagination: { page: 1, pageSize: 100, totalItems: 0, totalPages: 0 } }))
}));
vi.mock("../src/api.js", () => ({ api: apiMock }));

const at = "2026-11-16T05:00:00.000Z";
const thread = (id: string, extra: Partial<InboxThreadView>): InboxThreadView => ({ id: `inbox_thread:${id}`, ownerUserId: "user:me", key: id, title: id, origin: "NOUS", originLabel: "Nous",
  waitingFor: "NOBODY", unseen: false, closedAt: null, closedBy: null, priority: "ATTENTION", now: "", progress: null, refs: {}, createdAt: at, lastEventAt: at, openAsks: [], ...extra });
const show = async (page: InboxPage) => {
  resetNotificationStore("user:me");
  apiMock.inbox.mockResolvedValue(page);
  render(<NousInbox active focus={null} sources={{ decisions: [], needs: [], renderDecision: () => null, onOpenPlan: () => undefined }} />);
  await screen.findByRole("article", { name: page.threads[0]!.title });
};

beforeEach(() => installSpaceRuntime(liveRuntime));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("Nous › Inbox tabs: no dead controls (plan clipboard:LkwKdOOh2mXK step 9, tabs: plan clipboard:JD8EbQgQdRls)", () => {
  it("shows a counter only on a tab that holds something, and «Seen all» only when Done or Updates has unread items", async () => {
    await show({ threads: [thread("ask", { title: "Pick a colour", waitingFor: "OPERATOR" }), thread("old", { title: "Old report", closedAt: at, closedBy: "SOURCE" })],
      cursor: null, summary: { operator: 1, unseen: 0, working: 0, held: 0, tabs: { needs: 1, done: 0, updates: 0, requests: 0 } }, badge: 1, attention: true });
    const tabs = within(screen.getByRole("group", { name: "Inbox tabs" })).getAllByRole("button");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Needs you1", "Done", "Updates", "Requests", "Archived"]);
    fireEvent.click(tabs[1]!);
    expect(screen.getByText("You’re up to date")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Seen all" })).toBeNull();
    // f426883907: a closed Thread of any tab lists under Archived, not Updates.
    fireEvent.click(tabs[2]!);
    expect(screen.getByText("No updates yet")).toBeTruthy();
    fireEvent.click(tabs[4]!);
    expect(await screen.findByRole("article", { name: "Old report" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Seen all" })).toBeNull();
  });

  it("operator 8/12 (nous_msg:d5a10172): a request whose plan is done shows its answer on the Updates card, under its progress line", async () => {
    const answer = "1. Amount: $100k Canislog Pro.\n2. Term: 1 year from activation.";
    await show({ threads: [thread("datadog", { title: "Canislog for Startups", openRequest: true, requestNews: true, news: "PROGRESS", tab: "REQUESTS", progress: 100,
      now: "Done · 100%: Plan done: step 6", refs: { requestId: "nous_msg:d5a10172", planId: "clipboard:d8kHUoY_J_ae", requestStatus: "IN_PROGRESS" }, report: answer })],
      cursor: null, summary: { operator: 0, unseen: 1, working: 1, held: 0, tabs: { needs: 0, done: 0, updates: 1, requests: 1 } }, badge: 1, attention: false });
    const card = screen.getByRole("article", { name: "Canislog for Startups" });
    expect(card.classList.contains("is-update")).toBe(true);
    const shown = card.querySelector(".inbox-thread-report")!;
    expect(shown.textContent).toBe(answer);
    // The answer is the card's first block after its heading (the progress line and the bar), before tickets, asks and buttons.
    expect(shown.previousElementSibling?.matches("progress, .inbox-thread-head")).toBe(true);
    expect(card.querySelector(".inbox-thread-head")!.textContent).toContain("Done · 100%: Plan done: step 6");
  });
});

// Stable 30/11 (PROVE_NEEDS_YOU_TARGET on the real cards): a Thread that IS one card listed the card's own ask under History, so the card said its
// heading (aaa8621a, a copilot card whose question is its body) or its «What it needs» (596b98bc, an agent card) twice, the second time untranslated.
describe("Nous › Inbox: a one-card Thread's History", () => {
  const card = (id: string, patch: Partial<SpaceNotification>): SpaceNotification => ({ id, ownerUserId: "user:me", roomId: null, paneId: null, source: "AGENT", kind: "NEEDS_YOU",
    severity: "ATTENTION", title: "Dana needs you", body: "", link: {}, dedupeKey: null, status: "OPEN", payload: {}, createdAt: at, updatedAt: at, readAt: null, ackedAt: null,
    resolvedAt: null, ...patch } as SpaceNotification);
  const event = (item: SpaceNotification, type: InboxEvent["type"], patch: Partial<InboxEvent> = {}): InboxEvent => ({ id: `inbox_event:${item.id}:${type}`,
    threadId: `inbox_thread:${item.id}`, at, type, actor: "agent", title: item.title, body: item.body, priority: "ATTENTION", ref: item.id, ...patch });
  const read = () => (readNeedsYouCards({ language: "en", why: "What it needs", steps: "Steps", original: "Show original" }) as Array<Record<string, unknown>>)
    .map(({ headingOnce, whyOnce }) => ({ headingOnce, whyOnce }));

  it("leaves out the card's own ask and alert, keeps the rest, and shows no History when nothing else happened", async () => {
    const copilot = card("notification:copilot0001", { source: "FREELANCE_COPILOT", kind: "NEEDS_USER", title: "Freelance Copilot needs you",
      body: "Fiverr weekly report: 57 impressions, 1 click, 0 orders; the identity check is due by 5/12.\n\nChecked first:\n• Pipeline: the copilot's leads and runs" });
    const agent = card("notification:agent000001", { body: "The Apple enrolment form asks for your legal name, phone and home address, which I do not have.",
      payload: { ask: { question: "Fill your details on the identity page, then Continue", options: ["Go now", "Failed"], recommended: "Go now", answer: { kind: "PANE" } } } });
    for (const [item, others] of [[copilot, []], [agent, [event(agent, "PROGRESS", { title: "Dana reported", body: "Waiting on the identity page." })]]] as const) {
      apiMock.inboxThread.mockResolvedValueOnce({ thread: null, events: [event(item, "ALERT"), event(item, "ASK"), ...others] } as never);
      resetNotificationStore("user:me");
      apiMock.inbox.mockResolvedValue({ threads: [thread(item.id, { title: `Thread ${item.title}`, waitingFor: "OPERATOR", openAsks: [event(item, "ASK", { ask: { open: true, forOperator: true, kind: "QUESTION", options: [] } as never })] })],
        cursor: null, summary: { operator: 1, unseen: 0, working: 0, held: 0, tabs: { needs: 1, done: 0, updates: 0, requests: 0 } }, badge: 1, attention: true });
      render(<NousInbox active focus={null} sources={{ decisions: [], needs: [item], renderDecision: () => null, onOpenPlan: () => undefined }} />);
      const article = await screen.findByRole("article", { name: item.title });
      fireEvent.click(within(article).getByRole("button", { name: "Details" }));
      fireEvent.click(within(article).getByRole("button", { name: "More" }));
      await vi.waitFor(() => expect(apiMock.inboxThread).toHaveBeenCalled());
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(read()).toEqual([{ headingOnce: true, whyOnce: true }]);
      const timeline = article.querySelector(".ny-history .inbox-thread-timeline");
      expect(timeline ? [...timeline.querySelectorAll("li")].map((row) => row.querySelector("strong")?.textContent) : null).toEqual(others.length ? ["Dana reported"] : null);
      cleanup();
      vi.clearAllMocks();
    }
  });
});
