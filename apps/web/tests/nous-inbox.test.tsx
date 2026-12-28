import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InboxEvent, InboxPage, InboxThreadView, InboxTrack } from "@space/contracts";
import { NousInbox, useInboxView } from "../src/features/nous/NousInbox.js";
import { requestInboxView } from "../src/features/nous/nous-done-events.js";
import { resetNotificationStore } from "../src/features/notifications/notification-store.js";
import { installSpaceRuntime } from "../src/runtime/SpaceRuntime.js";
import { liveRuntime } from "../src/live/live-runtime.js";

const apiMock = vi.hoisted(() => ({
  inbox: vi.fn(), inboxThread: vi.fn(), actInbox: vi.fn(async () => ({ badge: 0, attention: false, thread: null, display: null })),
  inboxDoneAll: vi.fn(async () => ({ done: [], skipped: [], badge: 0, attention: false })),
  inboxRebuild: vi.fn(async () => ({ rebuilt: 2, threads: 9, cards: 9, remade: 4, incomplete: 2, badge: 5, attention: true })),
  notificationsPending: vi.fn(async () => ({ total: 0, bySource: {}, byRoom: {}, byPane: {}, latest: [] })), notifications: vi.fn(async () => ({ notifications: [] })),
  nousPaneBoard: vi.fn(async () => ({ board: { rooms: [], settings: {} } })),
  deployQueueTicket: vi.fn(async (id: string) => ({ ticket: { id, status: "DEPLOYED", summary: "Tabs on dev", note: null } })),
  // Pane-report text renders AgentFileMentions, which reads the Agent Files index.
  artifacts: vi.fn(async () => ({ data: [], pagination: { page: 1, pageSize: 100, totalItems: 0, totalPages: 0 } }))
}));
vi.mock("../src/api.js", () => ({ api: apiMock }));

const at = "2026-11-15T10:00:00.000Z";
const event = (id: string, extra: Partial<InboxEvent>): InboxEvent => ({ id: `inbox_event:${id}`, threadId: "", at, type: "UPDATE", actor: "nous", title: id, body: "", priority: "ATTENTION", ...extra });
const thread = (id: string, extra: Partial<InboxThreadView>): InboxThreadView => ({ id: `inbox_thread:${id}`, ownerUserId: "user:me", key: id, title: id, origin: "NOUS", originLabel: "Nous",
  waitingFor: "NOBODY", unseen: false, closedAt: null, closedBy: null, priority: "ATTENTION", now: "", progress: null, refs: {}, createdAt: at, lastEventAt: at, openAsks: [], ...extra });
const ask = thread("ask", { title: "Pick a colour", waitingFor: "OPERATOR", tab: "NEEDS", openAsks: [event("q", { type: "ASK", title: "Red or blue?", ref: "notification:q",
  ask: { open: true, forOperator: true, kind: "QUESTION", options: ["red", "blue"], recommended: "red" } })] });
const done = thread("done", { title: "Rename the tab", unseen: true, tab: "DONE", news: "REPORT", report: "Renamed\nChecked: the tab reads Updates on dev", refs: { where: "dev", ticketIds: ["q-1"] } });
const fresh = thread("fresh", { title: "Tests passed", unseen: true, tab: "UPDATES", news: "UPDATE" });
const alert = thread("alert", { title: "Deploy failed", origin: "SYSTEM", originLabel: "System", unseen: true, tab: "UPDATES", news: "ALERT" });
const quiet = thread("quiet", { title: "Mail from a shop", origin: "COPILOT", originLabel: "Mail Copilot", unseen: true, priority: "INFO", tab: "UPDATES", news: "ALERT" });
// An open request with a plan and unread news: under Requests, and under Updates too until it is seen (plan JD8EbQgQdRls §3).
const working = thread("working", { title: "Build the inbox", waitingFor: "NOUS", progress: 40, now: "Step 2 · 40%: Step 2 is live", refs: { planId: "clipboard:p1" }, unseen: true, openRequest: true,
  tab: "REQUESTS", news: "PROGRESS", requestNews: true, workers: [{ paneId: "pane:1", pane: "Jack", room: "Work", planId: "clipboard:p1", plan: "Inbox plan", progress: 40, status: "PROGRESS" },
    { paneId: "pane:2", pane: "Kate", progress: 80, status: "DONE" }] });
const closed = thread("closed", { title: "Old report", closedAt: at, closedBy: "SOURCE" });
const page: InboxPage = { threads: [ask, done, fresh, alert, quiet, working, closed], cursor: "older", summary: { operator: 1, unseen: 3, working: 1, tabs: { needs: 1, done: 1, updates: 3, requests: 1 } }, badge: 5, attention: true };
const titles = () => [...document.querySelectorAll("article.inbox-thread")].map((card) => card.getAttribute("aria-label"));
const openTab = (name: RegExp) => fireEvent.click(within(screen.getByRole("group", { name: "Inbox tabs" })).getByRole("button", { name }));

function Harness() {
  const [opened, setOpened] = useState(0);
  const [plan, setPlan] = useState("");
  useInboxView(() => setOpened((value) => value + 1));
  return <><output aria-label="opened">{opened}</output><output aria-label="plan">{plan}</output>
    <NousInbox active focus={null} sources={{ decisions: [], needs: [], renderDecision: () => null, onOpenPlan: setPlan }} /></>;
}

beforeEach(() => {
  // The chosen tab is kept in the runtime's localStorage (nous-ui-state), which the test setup empties before each test.
  installSpaceRuntime(liveRuntime);
  resetNotificationStore("user:me");
  apiMock.inbox.mockImplementation(async ({ cursor, q }: { cursor?: string; q?: string } = {}) =>
    q ? { ...page, threads: [fresh], cursor: null } : cursor ? { ...page, threads: [thread("older", { title: "Older report", closedAt: at })], cursor: null } : page);
  apiMock.inboxThread.mockResolvedValue({ thread: working, events: [event("r", { type: "REQUEST", title: "Build the inbox" }), event("n", { type: "NOTE", title: "Checked the queue" })] });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("Nous › «Εισερχόμενα» v2 in four tabs (plans clipboard:aE7U1J_gU9OV step 3, clipboard:JD8EbQgQdRls step 2)", () => {
  it("opens the first tab with something, shows each Thread under its tab with the server's counter and keeps the chosen tab", async () => {
    const view = render(<Harness />);
    const card = await screen.findByRole("article", { name: "Pick a colour" });
    const tabs = screen.getByRole("group", { name: "Inbox tabs" });
    expect(within(tabs).getAllByRole("button").map((chip) => [chip.textContent, chip.getAttribute("aria-pressed")])).toEqual([["Needs you1", "true"], ["Done1", "false"], ["Updates3", "false"], ["Requests1", "false"], ["Archived", "false"]]);
    expect(titles()).toEqual(["Pick a colour"]);
    // The closed page this view asks for is the Archive, every tab's.
    expect(apiMock.inbox).toHaveBeenCalledWith({});
    expect(within(card).queryByRole("button", { name: "Done" })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "red" }));
    await waitFor(() => expect(apiMock.actInbox).toHaveBeenCalledWith("inbox_thread:ask", { verb: "ANSWER", askId: "notification:q", optionId: "o0" }));

    // Done: the request, its summary and what was checked, where it is live and its ticket, seen with «Seen it».
    openTab(/^Done/);
    expect(titles()).toEqual(["Rename the tab"]);
    const report = screen.getByRole("article", { name: "Rename the tab" });
    expect(report.querySelector(".inbox-thread-report")!.textContent).toBe("Renamed\nChecked: the tab reads Updates on dev");
    expect(report.querySelector(".inbox-thread-meta")!.textContent).toContain("Dev");
    fireEvent.click(within(report).getByRole("link", { name: "q-1" }));
    expect(await within(report).findByText("q-1 · Live")).toBeTruthy();
    fireEvent.click(within(report).getByRole("button", { name: "Seen it" }));
    await waitFor(() => expect(apiMock.actInbox).toHaveBeenCalledWith("inbox_thread:done", { verb: "DONE" }));

    // Updates: the request's news first, then every counted update or alert, then the uncounted (INFO) alerts in one fold; «Seen all» leaves Done alone.
    // Operator 26/11 20:38 BKK: the chip (3) is the unseen cards, never one card and the rest folded; 27/11: a read one leaves for the Archive.
    openTab(/^Updates/);
    expect(titles()).toEqual(["Build the inbox", "Tests passed", "Deploy failed", "Mail from a shop"]);
    const top = [...document.querySelectorAll(".nous-inbox > .nous-inbox-cards > article.inbox-thread")].map((card) => card.getAttribute("aria-label"));
    expect(top).toHaveLength(page.summary.tabs!.updates);
    // Operator 01/12: the request's card leads with its new step, its request second, so it never reads as finished.
    const news = screen.getByRole("article", { name: "Build the inbox" });
    expect(news.classList.contains("is-update")).toBe(true);
    expect([...news.querySelectorAll(".inbox-thread-who, .inbox-thread-update, .inbox-thread-now")].map((line) => line.textContent))
      .toEqual(["New step on a request in progress", "Step 2 · 40%: Step 2 is live", "Request: Build the inbox"]);
    const fold = document.querySelector("details.nous-inbox-alerts")!;
    expect(fold.querySelector("summary")!.textContent).toBe("Alerts from copilots and the system (1)");
    expect(within(fold as HTMLElement).getByRole("article", { name: "Mail from a shop" })).toBeTruthy();
    fireEvent.click(within(screen.getByRole("article", { name: "Tests passed" })).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(apiMock.actInbox).toHaveBeenCalledWith("inbox_thread:fresh", { verb: "DONE" }));
    fireEvent.click(screen.getByRole("button", { name: "Seen all" }));
    await waitFor(() => expect(apiMock.inboxDoneAll).toHaveBeenCalledWith(["inbox_thread:working", "inbox_thread:fresh", "inbox_thread:alert", "inbox_thread:quiet"]));
    expect(screen.queryByRole("button", { name: "Load earlier" })).toBeNull();

    // Archived: every closed Thread whatever its tab, paged back with Load earlier.
    openTab(/^Archived/);
    expect(titles()).toEqual(["Old report"]);
    fireEvent.click(screen.getByRole("button", { name: "Load earlier" }));
    expect(await screen.findByRole("article", { name: "Older report" })).toBeTruthy();
    expect(apiMock.inbox).toHaveBeenCalledWith({ cursor: "older" });

    // Requests: the work in progress with its last progress line (seen, never closed, from here too).
    openTab(/^Requests/);
    expect(titles()).toEqual(["Build the inbox"]);
    const request = screen.getByRole("article", { name: "Build the inbox" });
    expect(request.querySelector(".inbox-thread-now")!.textContent).toBe("Step 2 · 40%: Step 2 is live");
    expect(within(request).queryByRole("button", { name: "Done" })).toBeNull();
    expect(within(request).getByRole("button", { name: "Seen it" })).toBeTruthy();
    expect(within(request).getByRole("button", { name: "Not relevant" })).toBeTruthy();
    // Operator 21/12: how far it is and the panes on it, each with its own %.
    expect(request.querySelector(".inbox-work-total strong")!.textContent).toBe("40%");
    expect(within(within(request).getByRole("list", { name: "Panes on it" })).getAllByRole("listitem").map((row) => [row.className, row.textContent]))
      .toEqual([["is-progress", "Jack · WorkInbox plan40%"], ["is-done", "Kate80%"]]);
    // Operator 22/12: no list of every request under the open ones.
    expect(screen.queryByText("All requests")).toBeNull();

    // The choice is kept on this device: the Inbox opens on it again.
    view.unmount();
    render(<Harness />);
    await screen.findByRole("article", { name: "Build the inbox" });
    expect(within(screen.getByRole("group", { name: "Inbox tabs" })).getByRole("button", { name: /^Requests/ }).getAttribute("aria-pressed")).toBe("true");
  });

  // Operator 22/12: a request says its true %, its steps, what it is most likely stuck on, and its history on Details.
  it("shows a request's progress, its steps, where it is stuck and its history", async () => {
    const track: InboxTrack = { percent: 34, unreported: true, steps: [{ code: "SENT", state: "DONE", at }, { code: "TAKEN", state: "DONE", at }, { code: "ASSIGNED", state: "DONE" },
      { code: "WORK", state: "NOW", percent: 34 }, { code: "LIVE", state: "TODO" }, { code: "CONFIRMED", state: "TODO" }], hold: { code: "BLOCKED", who: "Jack", detail: "No access to the server", since: at } };
    const request = thread("request", { title: "Fix the export", waitingFor: "NOUS", tab: "REQUESTS", openRequest: true, refs: { requestId: "nous_msg:r1" }, now: "Fix the export", track });
    apiMock.inbox.mockResolvedValue({ ...page, threads: [request], cursor: null });
    apiMock.inboxThread.mockResolvedValue({ thread: { ...request, track: { ...track, plans: [{ id: "clipboard:p9", title: "Export plan", steps: [{ title: "Read the code", status: "COMPLETED", progress: 100, at }, { title: "Fix it", status: "IN_PROGRESS", progress: 40 }] }],
      history: [{ id: "report:2", at: "2026-11-15T12:00:00.000Z", pane: "Jack", status: "BLOCKED", summary: "The server refuses the login", needs: "access" }, { id: "report:1", at: "2026-11-15T11:00:00.000Z", pane: "Jack", status: "PROGRESS", summary: "Found the cause", percent: 34 }] } },
    events: [event("r", { type: "REQUEST", title: "Fix the export" }), event("p", { type: "PROGRESS", title: "Repeats a report" })] });
    render(<Harness />);
    openTab(/^Requests/);
    const card = await screen.findByRole("article", { name: "Fix the export" });
    expect(card.querySelector(".inbox-work-total strong")!.textContent).toBe("34%");
    expect(within(card).getByRole("list", { name: "Steps" }).querySelector("[aria-current=step]")!.textContent).toBe("Work 34%");
    expect(card.querySelector("[data-hold=BLOCKED]")!.textContent).toMatch(/^Most likely stuck onJack is blocked · since .*No access to the server$/);
    // What only repeats the title is not said twice.
    expect(card.querySelector(".inbox-thread-now")).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Details" }));
    expect(await within(card).findByText("1 of 2 steps done")).toBeTruthy();
    await waitFor(() => expect([...card.querySelectorAll(".inbox-event")].map((row) => row.querySelector("div, strong")!.textContent)).toEqual(["The server refuses the login", "Found the cause", "Fix the export"]));
  });

  it("opens on Needs you with nothing anywhere and says so", async () => {
    apiMock.inbox.mockResolvedValue({ threads: [closed], cursor: null, summary: { operator: 0, unseen: 0, working: 0, tabs: { needs: 0, done: 0, updates: 0, requests: 0 } }, badge: 0, attention: false });
    render(<Harness />);
    expect(await screen.findByText("Nothing waits for you")).toBeTruthy();
    expect(titles()).toEqual([]);
    expect(screen.queryByRole("button", { name: "Seen all" })).toBeNull();
  });

  it("confirms Not relevant before cancelling an open ask, opens a timeline with Nous's notes folded and searches every Thread", async () => {
    render(<Harness />);
    const card = await screen.findByRole("article", { name: "Pick a colour" });
    fireEvent.click(within(card).getByRole("button", { name: "Not relevant" }));
    expect(apiMock.actInbox).not.toHaveBeenCalled();
    fireEvent.click(within(await screen.findByRole("alertdialog", { hidden: true })).getByRole("button", { name: "Not relevant", hidden: true }));
    await waitFor(() => expect(apiMock.actInbox).toHaveBeenCalledWith("inbox_thread:ask", { verb: "DISMISS" }));

    openTab(/^Requests/);
    const plan = screen.getByRole("article", { name: "Build the inbox" });
    fireEvent.click(within(plan).getByRole("button", { name: "Open plan" }));
    expect(screen.getByLabelText("plan").textContent).toBe("clipboard:p1");
    fireEvent.click(within(plan).getByRole("button", { expanded: false }));
    await within(plan).findByText("Nous notes (1)");
    expect(within(plan).getByText("Request", { exact: false })).toBeTruthy();

    fireEvent.change(screen.getAllByRole("searchbox")[0]!, { target: { value: "tests" } });
    await waitFor(() => expect(apiMock.inbox).toHaveBeenCalledWith({ q: "tests" }));
    await waitFor(() => expect(titles()).toEqual(["Tests passed"]));
    expect(screen.queryByRole("group", { name: "Inbox tabs" })).toBeNull();
  });

  it("Needs you plan step 11: Rebuild cards on Needs you confirms first, then says how many were rebuilt of how many and how many still lack a subject or why", async () => {
    render(<Harness />);
    await screen.findByRole("article", { name: "Pick a colour" });
    fireEvent.click(screen.getByRole("button", { name: "Rebuild cards" }));
    expect(apiMock.inboxRebuild).not.toHaveBeenCalled();
    fireEvent.click(within(await screen.findByRole("alertdialog", { hidden: true })).getByRole("button", { name: "Rebuild cards", hidden: true }));
    expect(await screen.findByText("Rebuilt 4 of 9 cards. 2 still do not say what they are about or why they need you.")).toBeTruthy();
    expect(apiMock.inboxRebuild).toHaveBeenCalledTimes(1);
    openTab(/^Done/);
    expect(screen.queryByRole("button", { name: "Rebuild cards" })).toBeNull();
  });

  it("shows «Seen all» on Done when Done threads exist, marks only Done IDs, and hides it when Done is empty", async () => {
    const done2 = thread("done2", { title: "Fix the footer", unseen: true, tab: "DONE", news: "REPORT", report: "Fixed on dev" });
    apiMock.inbox.mockResolvedValue({
      ...page,
      threads: [ask, done, done2, fresh, alert, working, closed],
      summary: { operator: 1, unseen: 4, working: 1, tabs: { needs: 1, done: 2, updates: 3, requests: 1 } },
      badge: 6
    });
    render(<Harness />);
    await screen.findByRole("article", { name: "Pick a colour" });
    openTab(/^Done/);
    expect(titles()).toEqual(["Rename the tab", "Fix the footer"]);
    fireEvent.click(screen.getByRole("button", { name: "Seen all" }));
    await waitFor(() => expect(apiMock.inboxDoneAll).toHaveBeenCalledWith(["inbox_thread:done", "inbox_thread:done2"]));

    // Updates «Seen all» still marks only Updates + Alerts + request news, leaving Done alone.
    apiMock.inboxDoneAll.mockClear();
    openTab(/^Updates/);
    fireEvent.click(screen.getByRole("button", { name: "Seen all" }));
    await waitFor(() => expect(apiMock.inboxDoneAll).toHaveBeenCalledWith(["inbox_thread:working", "inbox_thread:fresh", "inbox_thread:alert"]));

    // When Done is empty, «Seen all» is hidden.
    cleanup();
    apiMock.inbox.mockResolvedValue({ ...page, threads: [fresh, closed], summary: { operator: 0, unseen: 1, working: 0, tabs: { needs: 0, done: 0, updates: 1, requests: 0 } }, badge: 1, attention: false });
    render(<Harness />);
    await screen.findByRole("article", { name: "Tests passed" });
    openTab(/^Done/);
    expect(screen.getByText("You’re up to date")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Seen all" })).toBeNull();
  });

  it("shows an ask's files as chips when the dock has not loaded its decision (nous_msg:acb1aa48)", async () => {
    const files = thread("files", { title: "Approve the outreach", waitingFor: "OPERATOR", tab: "NEEDS", openAsks: [event("d", { type: "ASK", title: "Send the 12 notes?", ref: "nous_decision:d",
      ask: { open: true, forOperator: true, kind: "APPROVAL", options: [], files: ["/home/me/agent-workspace/outreach-12-FINAL.md"] } })] });
    apiMock.inbox.mockResolvedValue({ ...page, threads: [files], summary: { ...page.summary, tabs: { needs: 1, done: 0, updates: 0, requests: 0 } } });
    render(<Harness />);
    const card = await screen.findByRole("article", { name: "Approve the outreach" });
    expect(within(card).getByRole("button", { name: "outreach-12-FINAL.md" }).getAttribute("data-file-ref")).toBe("/home/me/agent-workspace/outreach-12-FINAL.md");
  });

  it("operator nous_msg:9e8947ef (4/12 14:17 BKK): a pane's question card the dock has not loaded shows the CV and changelog it carries as chips", async () => {
    const cv = thread("cv", { title: "Βιογραφικό v9 (Job Copilot)", waitingFor: "OPERATOR", tab: "NEEDS", openAsks: [event("q", { type: "ASK", title: "Βιογραφικό v9 (Job Copilot)",
      ref: "notification:4ae05df927304bec9a96ab9f", ask: { open: true, forOperator: true, kind: "QUESTION", options: ["Ναι, έγκριση όπως είναι", "Θέλω αλλαγές"],
        files: ["artifact:6jFUdN6Whaxw", "artifact:2fHYRm6kRBCf"] } })] });
    apiMock.inbox.mockResolvedValue({ ...page, threads: [cv], summary: { ...page.summary, tabs: { needs: 1, done: 0, updates: 0, requests: 0 } } });
    render(<Harness />);
    const card = await screen.findByRole("article", { name: "Βιογραφικό v9 (Job Copilot)" });
    expect([...card.querySelectorAll(".ny-file")].map((chip) => chip.getAttribute("data-file-ref"))).toEqual(["artifact:6jFUdN6Whaxw", "artifact:2fHYRm6kRBCf"]);
  });

  it("plan g4ym6_9tFv5J: a prompt under a Done request shows at once as In progress, reaches Nous as FOLLOW_UP, and a failure gives the text back", async () => {
    const request = thread("request", { title: "Fix the Inbox", unseen: true, tab: "DONE", news: "REPORT", report: "Fixed on dev", refs: { requestId: "nous_msg:asked0001", requestStatus: "DONE", where: "dev" } });
    apiMock.inbox.mockResolvedValue({ ...page, threads: [request], summary: { operator: 0, unseen: 1, working: 0, tabs: { needs: 0, done: 1, updates: 0, requests: 0 } } });
    let finish: (value: unknown) => void = () => undefined;
    apiMock.actInbox.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }) as never);
    render(<Harness />);
    const card = await screen.findByRole("article", { name: "Fix the Inbox" });
    expect(card.querySelector(".inbox-thread-meta")!.textContent).toContain("Done");
    // Beside «Seen it» and «Not relevant», never on a Thread that is no request's.
    expect(within(card).getByRole("button", { name: "Seen it" })).toBeTruthy();
    const field = within(card).getByRole("textbox", { name: "Follow-up for Nous" });
    fireEvent.change(field, { target: { value: "  Also on the phone  " } });
    fireEvent.click(within(card).getByRole("button", { name: "Send" }));
    expect(card.querySelector(".inbox-follow-up-pending")!.textContent).toContain("Also on the phone");
    expect(card.querySelector(".inbox-follow-up-pending")!.textContent).toContain("Sending…");
    expect(card.querySelector(".inbox-thread-meta")!.textContent).toContain("In progress");
    expect((field as HTMLInputElement).value).toBe("");
    expect(apiMock.actInbox).toHaveBeenCalledWith("inbox_thread:request", { verb: "FOLLOW_UP", prompt: "Also on the phone", clientId: expect.stringMatching(/^[A-Za-z0-9_-]{8,64}$/) });
    finish({ badge: 0, attention: false, thread: null, display: null, messageId: "nous_msg:fu000001", reopened: true });
    await waitFor(() => expect(card.querySelector(".inbox-follow-up-pending")!.textContent).toContain("Sent to Nous"));

    apiMock.actInbox.mockRejectedValueOnce(new Error("Nous is offline"));
    fireEvent.change(field, { target: { value: "One more" } });
    fireEvent.click(within(card).getByRole("button", { name: "Send" }));
    expect(await within(card).findByRole("alert")).toBeTruthy();
    expect(within(card).getByRole("alert").textContent).toBe("Nous is offline");
    expect((field as HTMLInputElement).value).toBe("One more");
    expect(card.querySelector(".inbox-follow-up-pending")).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Follow-up for Nous" })).toBeTruthy();
  });

  it("operator 14/12: Done and Seen all leave at once and run in the background; a refusal brings the card back with the reason", async () => {
    let refuse: (reason: Error) => void = () => undefined;
    apiMock.actInbox.mockImplementationOnce(() => new Promise((_, reject) => { refuse = reject; }) as never);
    render(<Harness />);
    await screen.findByRole("article", { name: "Pick a colour" });
    openTab(/^Done/);
    fireEvent.click(within(screen.getByRole("article", { name: "Rename the tab" })).getByRole("button", { name: "Seen it" }));
    expect(screen.queryByRole("article", { name: "Rename the tab" })).toBeNull();
    expect(within(screen.getByRole("group", { name: "Inbox tabs" })).getByRole("button", { name: /^Done/ }).textContent).toBe("Done");
    refuse(new Error("Server busy"));
    expect(await screen.findByRole("article", { name: "Rename the tab" })).toBeTruthy();
    expect(screen.getByText("Not done: Rename the tab (Server busy). It is back in the Inbox.")).toBeTruthy();

    apiMock.inboxDoneAll.mockImplementationOnce(() => new Promise(() => undefined) as never);
    openTab(/^Updates/);
    fireEvent.click(screen.getByRole("button", { name: "Seen all" }));
    expect(titles()).toEqual([]);
  });

  it("opens when the bell asks for the inbox", async () => {
    render(<Harness />);
    requestInboxView();
    await waitFor(() => expect(screen.getByLabelText("opened").textContent).toBe("1"));
  });
});

describe("Every tab: sent time and sort (operator 28/11)", () => {
  it("shows when each request was sent and its latest update, and sorts by the chosen order, kept", async () => {
    const request = (id: string, createdAt: string, lastEventAt: string) => thread(id, { waitingFor: "NOUS", openRequest: true, tab: "REQUESTS", createdAt, lastEventAt });
    const a = request("a", "2026-11-15T08:00:00.000Z", "2026-11-15T12:00:00.000Z");
    const b = request("b", "2026-11-15T09:00:00.000Z", "2026-11-15T09:00:00.000Z");
    const c = request("c", "2026-11-15T10:00:00.000Z", "2026-11-15T11:00:00.000Z");
    apiMock.inbox.mockResolvedValue({ ...page, threads: [a, c, b], summary: { ...page.summary, tabs: { needs: 0, done: 0, updates: 0, requests: 3 } } });
    const view = render(<Harness />);
    await screen.findByRole("article", { name: "a" });
    expect(titles()).toEqual(["c", "b", "a"]);
    const meta = (id: string) => screen.getByRole("article", { name: id }).querySelector(".inbox-thread-meta")!;
    expect([...meta("a").querySelectorAll("time")].map((time) => time.getAttribute("dateTime"))).toEqual([a.createdAt, a.lastEventAt]);
    expect(meta("b").querySelectorAll("time")).toHaveLength(1);
    const sort = screen.getByRole("combobox", { name: "Sort" });
    for (const [value, order] of [["OLDEST", ["a", "b", "c"]], ["UPDATED", ["a", "c", "b"]], ["QUIET", ["b", "c", "a"]]] as const) {
      fireEvent.change(sort, { target: { value } });
      expect(titles()).toEqual(order);
    }
    view.unmount();
    render(<Harness />);
    await screen.findByRole("article", { name: "a" });
    expect(titles()).toEqual(["b", "c", "a"]);
    // Every tab sorts by the same choice: Done here.
    view.unmount(); cleanup();
    const d = (id: string, createdAt: string) => thread(id, { unseen: true, tab: "DONE", news: "REPORT", createdAt, lastEventAt: createdAt });
    apiMock.inbox.mockResolvedValue({ ...page, threads: [d("x", "2026-11-15T08:00:00.000Z"), d("y", "2026-11-15T09:00:00.000Z")], summary: { ...page.summary, tabs: { needs: 0, done: 2, updates: 0, requests: 0 } } });
    render(<Harness />);
    await screen.findByRole("article", { name: "x" });
    expect(titles()).toEqual(["x", "y"]);
    fireEvent.change(screen.getByRole("combobox", { name: "Sort" }), { target: { value: "NEWEST" } });
    expect(titles()).toEqual(["y", "x"]);
  });
});
