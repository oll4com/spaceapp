import { afterEach, describe, expect, it, vi } from "vitest";
import { eventSchema } from "@space/contracts";
import { InMemorySpaceNotificationsRepository } from "@space/db";
import { InMemorySpaceStore, SpaceEventBus, makeSpaceId } from "@space/runtime";
import { browserHandoffFocus, browserHandoffNotificationKey, browserHandoffQuestion, handoffReasonWithPurpose, withHandoffAccount, browserHandoffTarget, operatorWaitCloseGuard, browserHandoffTitle, nightHandoffLine, reportsEndTakenStep, settleBrowserHandoffNotifications, startBrowserHandoffNotifications } from "../src/notifications/browser-handoff.js";
import { createNotificationService } from "../src/notifications/service.js";
import { fixedQuestion, NOT_FIXED } from "./support/needs-you-fixed.js";
import { renderDailyReview } from "../src/nous/daily-review.js";

const owner = "user:operator";
const goNow = (question: string) => ({ question, options: ["Go now"], recommended: "Go now", answer: { kind: "PANE" } });
// 7/12 nous_msg:9f664d80: a hands card also takes the operator's own Done or Failed (giving the browser back no longer closes it).
const handoffAsk = (question: string) => ({ ...goNow(question), options: ["Go now", "Done", "Failed"] });
afterEach(() => { vi.useRealTimers(); });

function setup() {
  const store = new InMemorySpaceStore();
  const repository = new InMemorySpaceNotificationsRepository();
  const notifications = createNotificationService({ repository, eventBus: new SpaceEventBus(), userSettings: async () => ({ notifications: null }) as never,
    recordRoomEvent: async (input) => eventSchema.parse({ ...input, id: makeSpaceId("event"), workflowId: null, createdAt: new Date().toISOString() }) });
  const room = store.createRoom({ name: "Handoffs", initialPaneCount: 0 });
  /** A browser pane whose agent asked for a handoff, and the notification the producer raised for it. */
  async function handoffPane(title: string, ttlSeconds = 1800, reason = "CAPTCHA: solve it") {
    const pane = store.createPane({ roomId: room.id, title, mode: "BROWSER" });
    const sessionId = `browser_session:${pane.id.replace(/[^A-Za-z0-9_-]/g, "_")}`;
    store.createPaneBrowserSession({ sessionId, paneId: pane.id, roomId: room.id, ownerAgentId: "agent:1", agentNumber: 1, profileId: `profile:${pane.id}`,
      profilePath: `/tmp/${pane.id}`, viewport: "desktop", targetUrl: "https://example.test/", currentUrl: "https://example.test/", title, status: "READY", isActive: true });
    const handoff = store.createBrowserHandoffRequest({ sessionId, paneId: pane.id, roomId: room.id, requestedByType: "AGENT", requestedById: "cli:cli_session:test",
      reason, ttlSeconds });
    const { notification } = await repository.raise({ ownerUserId: owner, roomId: room.id, paneId: pane.id, source: "BROWSER_HANDOFF", kind: "BROWSER_HANDOFF_REQUESTED",
      severity: "ATTENTION", title: "The browser needs you", body: "", link: { roomId: room.id, paneId: pane.id }, dedupeKey: browserHandoffNotificationKey(pane.id), payload: {}, telegram: null });
    return { pane, handoff, notification };
  }
  const statusOf = async (id: string) => (await repository.get(owner, id))?.status;
  store.upsertUser({ id: owner, email: "operator@example.test", role: "ADMIN" });
  /** The operator takes control and gives it back: the handoff is COMPLETED. */
  function complete({ pane, handoff }: { pane: { id: string }; handoff: { handoffRequestId: string; sessionId: string } }) {
    const lease = store.createBrowserControlLease({ leaseId: `browser_lease:${handoff.handoffRequestId.slice(-8)}`, sessionId: handoff.sessionId, paneId: pane.id, roomId: room.id,
      holderType: "OPERATOR", holderId: owner, reason: "Direct browser interaction", ttlSeconds: 60 });
    store.updateBrowserHandoffRequest(handoff.handoffRequestId, { status: "ACCEPTED", operatorUserId: owner, operatorEmail: "operator@example.test", operatorRole: "ADMIN", controlLeaseId: lease.leaseId });
    store.updateBrowserHandoffRequest(handoff.handoffRequestId, { status: "COMPLETED" });
  }
  return { store, repository, notifications, room, handoffPane, statusOf, complete };
}

describe("browser handoff notifications", () => {
  it("records a new handoff on the same pane and site within 24 hours without an alert, and counts handoffs in the daily review (R20-asks-1)", async () => {
    // 30/10: 50 handoff notices reached the operator, 1 acknowledged.
    const { store, repository, notifications, room } = setup();
    const eventBus = new SpaceEventBus();
    const raise = vi.spyOn(notifications, "raise");
    const stop = startBrowserHandoffNotifications({ store, notifications, eventBus, roomOwner: async () => owner, log: { warn: () => {} } });
    const pane = store.createPane({ roomId: room.id, title: "Job", mode: "BROWSER" });
    store.createPaneBrowserSession({ sessionId: "browser_session:job", paneId: pane.id, roomId: room.id, ownerAgentId: "agent:1", agentNumber: 1, profileId: "profile:job",
      profilePath: "/tmp/job", viewport: "desktop", targetUrl: "https://career5.successfactors.eu/", currentUrl: "https://career5.successfactors.eu/", title: "Allianz", status: "READY", isActive: true });
    const kate = store.createPane({ roomId: room.id, title: "Kate", mode: "TERMINAL", terminalRuntimeId: "cli:gemini" });
    const kateCli = store.createPaneCliSession({ paneId: kate.id, roomId: room.id, runtimeId: "cli:gemini", providerId: "gemini", agentId: "gemini", status: "RUNNING", purpose: "NORMAL" });
    const ask = async (reason: string, requestedById = "cli:cli_session:test", taken = false) => {
      const handoff = store.createBrowserHandoffRequest({ sessionId: "browser_session:job", paneId: pane.id, roomId: room.id, requestedByType: "AGENT", requestedById, reason, ttlSeconds: 1800 });
      eventBus.publish(store.listEvents(room.id).find((event) => event.traceId === handoff.handoffRequestId)!);
      await vi.waitFor(() => expect(raise.mock.calls.length).toBeGreaterThan(0));
      const call = raise.mock.calls.at(-1)!;
      raise.mockClear();
      // Taken: the operator went there and gave the browser back; otherwise the agent cancelled it.
      if (taken) store.updateBrowserHandoffRequest(handoff.handoffRequestId, { status: "ACCEPTED", operatorUserId: owner, operatorEmail: "operator@example.test", operatorRole: "ADMIN" });
      store.updateBrowserHandoffRequest(handoff.handoffRequestId, { status: taken ? "COMPLETED" : "CANCELLED" });
      const open = (await repository.list(owner, { status: "ALL", limit: 1 }))[0]!;
      await repository.setStatus(owner, open.id, "RESOLVED");
      return { payload: call[0].payload, options: call[1] };
    };
    expect(await ask("LOGIN: career5.successfactors.eu: sign in")).toEqual({ payload: { site: "career5.successfactors.eu", ask: handoffAsk("Sign in to career5.successfactors.eu") }, options: {} });
    expect(await ask("CAPTCHA: career5.successfactors.eu: tick the box")).toEqual({ payload: { site: "career5.successfactors.eu", repeat: true, ask: handoffAsk("Solve the check on career5.successfactors.eu: tick the box") }, options: { held: true } });
    // 2026-11-27 REVIEW (26/11: x.com on one pane asked again 75 min after the first, untaken): still a repeat 2 h later.
    const later = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 2 * 3_600_000);
    expect((await ask("CAPTCHA: career5.successfactors.eu: tick the box again")).options).toEqual({ held: true });
    later.mockRestore();
    // 6/11 PayPal: a one-time code is never held (it expires in minutes), and its card takes the code for the CLI that asked.
    expect(await ask("MFA: career5.successfactors.eu: the SMS code", `cli:${kateCli.sessionId}`)).toEqual({ payload: { site: "career5.successfactors.eu", codePane: kate.id,
      ask: { question: "Enter the sign-in code on career5.successfactors.eu: the SMS code", code: true, answer: { kind: "PANE" } } }, options: {} });
    expect((await ask("LOGIN: www.workday.com: sign in", undefined, true)).options).toEqual({});
    // nous_msg:42ec5f5c (6/11): after the operator took Leo's PayPal sign-in, Kate (another CLI on the same browser) asked for the PayPal code: a new ask, not a repeat.
    expect(await ask("LOGIN: www.workday.com: enter the code")).toEqual({ payload: { site: "www.workday.com", ask: handoffAsk("Sign in to www.workday.com: enter the code") }, options: {} });
    const handoffs = await repository.list(owner, { status: "ALL", source: "BROWSER_HANDOFF", limit: 10 });
    const since = new Date(Date.now() - 60_000).toISOString();
    expect(renderDailyReview({ facts: [], decisions: [], handoffs, since, day: "2026-10-31", hour: 3 }))
      .toContain("- Browser handoffs asked of the operator: 6 (2 repeats on the same pane and site, held without an alert); acknowledged 0");
    stop();
  });


  it("resolve when the handoff is cancelled, timed out or its pane closed or deleted, a taken one once its pane reports done, and stay while it is active", async () => {
    const start = Date.parse("2026-10-17T06:00:00.000Z");
    vi.useFakeTimers({ toFake: ["Date"], now: start });
    const { store, repository, notifications, handoffPane, statusOf, complete } = setup();
    const active = await handoffPane("Active");
    const completed = await handoffPane("Completed");
    const cancelled = await handoffPane("Cancelled");
    const timedOut = await handoffPane("Timed out", 60);
    const closed = await handoffPane("Closed");
    const read = await handoffPane("Read");
    complete(completed);
    store.updateBrowserHandoffRequest(cancelled.handoff.handoffRequestId, { status: "CANCELLED" });
    // A deleted pane leaves pane_id null; the dedupe key still names it.
    const { notification: deleted } = await repository.raise({ ownerUserId: owner, roomId: null, paneId: null, source: "BROWSER_HANDOFF", kind: "BROWSER_HANDOFF_REQUESTED",
      severity: "ATTENTION", title: "The browser needs you", body: "", link: {}, dedupeKey: browserHandoffNotificationKey("pane:deleted01"), payload: {}, telegram: null });
    store.updatePane(closed.pane.id, { isClosed: true, status: "CLOSED" });
    complete(read);
    await repository.setStatus(owner, read.notification.id, "READ");
    // The Job Copilot agent logs the same handoff as its own card; the settle ends it with the browser's.
    const { notification: jobCard } = await repository.raise({ ownerUserId: owner, roomId: completed.pane.roomId, paneId: completed.pane.id, source: "JOB_COPILOT", kind: "HANDOFF_REQUESTED",
      severity: "ATTENTION", title: "Upwork needs you", body: "", link: {}, dedupeKey: `job-apply:handoff:${completed.pane.id}`, payload: {}, telegram: null });
    vi.setSystemTime(start + 61_000);

    // One pane at a time (a closed pane's event) leaves the others for the sweep.
    expect(await settleBrowserHandoffNotifications({ store, notifications }, closed.pane.id)).toBe(1);
    expect(await statusOf(completed.notification.id)).toBe("OPEN");
    expect(await settleBrowserHandoffNotifications({ store, notifications })).toBe(3);
    for (const ended of [cancelled, timedOut, closed, { notification: deleted }]) expect(await statusOf(ended.notification.id)).toBe("RESOLVED");
    expect(store.getBrowserHandoffRequest(timedOut.handoff.handoffRequestId)?.status).toBe("EXPIRED");
    // Stage 7 (12/12): each says why it closed, and that Space closed it, where it used to say "resolved".
    const why = async (id: string) => { const payload = (await repository.get(owner, id))?.payload; return `${payload?.resolvedBy}: ${payload?.resolvedReason}`; };
    expect(await Promise.all([cancelled, timedOut, closed, { notification: deleted }].map((ended) => why(ended.notification.id)))).toEqual(["Space: the agent cancelled the browser handoff",
      "Space: the browser handoff ran out before anyone took it", "Space: its pane was closed", "Space: its pane was closed"]);
    expect(await statusOf(active.notification.id)).toBe("OPEN");
    // Operator 7/12 nous_msg:9f664d80: a browser taken and given back keeps its card (and the Job Copilot's) until the asking pane reports done.
    expect(await statusOf(completed.notification.id)).toBe("OPEN");
    expect(await statusOf(read.notification.id)).toBe("READ");
    expect(await statusOf(jobCard.id)).toBe("OPEN");
    const reports: Array<{ paneId: string; at: string }> = [];
    const reportedDone = vi.fn(async (_owner: string, paneId: string, since: string) => reports.some((report) => report.paneId === paneId && report.at > since));
    expect(await settleBrowserHandoffNotifications({ store, notifications, reportedDone })).toBe(0);
    // The handoff names no CLI pane of this store: the browser pane's own report counts.
    reports.push({ paneId: completed.pane.id, at: new Date().toISOString() });
    expect(await settleBrowserHandoffNotifications({ store, notifications, reportedDone })).toBe(1);
    for (const ended of [completed, { notification: jobCard }]) expect(await statusOf(ended.notification.id)).toBe("RESOLVED");
    expect(await why(jobCard.id)).toBe("Space: you took the browser and the agent reported the step done after it");
    expect(await statusOf(read.notification.id)).toBe("READ");
    // Resolved, never deleted: the Notification Center keeps them.
    expect((await repository.list(owner, { status: "ALL", limit: 50 })).length).toBe(8);
    store.updatePane(read.pane.id, { isClosed: true, status: "CLOSED" });
    expect(await settleBrowserHandoffNotifications({ store, notifications })).toBe(1);
  });

  it("13/12 BytePlus: a taken handoff's step ends on DONE/FAILED after the ask or on PROGRESS after the browser came back, not on a progress before it or a needs-you", () => {
    const asked = "2026-12-13T01:20:18.000Z", returned = "2026-12-13T01:47:58.000Z";
    expect(reportsEndTakenStep([{ status: "PROGRESS", at: "2026-12-13T01:48:50.000Z" }], asked, returned)).toBe(true);
    expect(reportsEndTakenStep([{ status: "PROGRESS", at: "2026-12-13T01:30:00.000Z" }, { status: "NEEDS_YOU", at: "2026-12-13T01:55:00.000Z" }], asked, returned)).toBe(false);
    expect(reportsEndTakenStep([{ status: "PROGRESS", at: "2026-12-13T01:48:50.000Z" }], asked, null)).toBe(false);
    expect(reportsEndTakenStep([{ status: "DONE", at: "2026-12-13T01:30:00.000Z" }], asked, null)).toBe(true);
  });

  it("tells a night handoff's agent after the operator's quiet hours: done, a closed browser's page to reopen, a kept one's card run out (Nous goal 91e45be1)", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const { store, notifications, handoffPane, complete } = setup();
    let night = true;
    const quiet = vi.fn(async () => night);
    const tell = vi.fn<(cliSessionId: string, text: string) => Promise<void>>(async () => {});
    const done = await handoffPane("Done", 36_000, `CAPTCHA: Shop: tick the box${nightHandoffLine("https://shop.test/cart")}`);
    await handoffPane("Closed", 36_000, "LOGIN: Bank: sign in\nClosed for the night; Take control reopens it on https://bank.test/login.");
    await handoffPane("Kept", 3_600, `CAPTCHA: Jobs: match the shapes${nightHandoffLine("https://jobs.test/apply")}`);
    await handoffPane("Day", 36_000);
    const stop = startBrowserHandoffNotifications({ store, notifications, eventBus: new SpaceEventBus(), roomOwner: async () => owner, log: { warn: () => {} }, wake: { quiet, tell } });
    // At night nobody is told; the day handoff is never a night one.
    await vi.waitFor(() => expect(quiet).toHaveBeenCalledTimes(1)); // only Closed: kept browsers (Done, Kept) wait for their end without asking
    expect(tell).not.toHaveBeenCalled();
    // The operator took Done overnight and gave it back; its agent is told in the morning to check the step (7/12: never "did it").
    complete(done);
    night = false;
    await vi.advanceTimersByTimeAsync(15_000);
    await vi.waitFor(() => expect(tell).toHaveBeenCalledTimes(2));
    expect(tell.mock.calls).toEqual(expect.arrayContaining([
      ["cli_session:test", expect.stringContaining('gave the browser back after the browser handoff you asked for last night ("Shop: tick the box"). Check')],
      ["cli_session:test", expect.stringContaining("Open https://bank.test/login again in the pane's browser and request the handoff again")]
    ]));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(tell).toHaveBeenCalledTimes(2);
    // The kept browser's card waits through the morning; its agent hears only once it runs out.
    await vi.advanceTimersByTimeAsync(3_600_000);
    await vi.waitFor(() => expect(tell).toHaveBeenCalledTimes(3));
    expect(tell).toHaveBeenLastCalledWith("cli_session:test", expect.stringContaining("Open https://jobs.test/apply again in the pane's browser if it no longer shows it"));
    stop();
  });

  it("tells a day handoff's agent once the browser is back or nobody took it, also after a busy CLI and an answered card, never one that went on (operator 23/12)", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const { store, repository, notifications, room, complete } = setup();
    const agent = store.createPane({ roomId: room.id, title: "Kate", mode: "TERMINAL", terminalRuntimeId: "cli:gemini" });
    const cli = store.createPaneCliSession({ paneId: agent.id, roomId: room.id, runtimeId: "cli:gemini", providerId: "gemini", agentId: "gemini", status: "RUNNING", purpose: "NORMAL" });
    const eventBus = new SpaceEventBus();
    const ask = async (name: string) => {
      const pane = store.createPane({ roomId: room.id, title: name, mode: "BROWSER" });
      const sessionId = `browser_session:${name}`;
      store.createPaneBrowserSession({ sessionId, paneId: pane.id, roomId: room.id, ownerAgentId: "agent:1", agentNumber: 1, profileId: `profile:${name}`,
        profilePath: `/tmp/${name}`, viewport: "desktop", targetUrl: "https://example.test/", currentUrl: "https://example.test/", title: name, status: "READY", isActive: true });
      const handoff = store.createBrowserHandoffRequest({ sessionId, paneId: pane.id, roomId: room.id, requestedByType: "AGENT", requestedById: `cli:${cli.sessionId}`, reason: `LOGIN: ${name}: sign in`, ttlSeconds: 1800 });
      eventBus.publish(store.listEvents(room.id).find((event) => event.traceId === handoff.handoffRequestId)!);
      const card = () => repository.list(owner, { status: "ALL", dedupeKey: browserHandoffNotificationKey(pane.id), limit: 1 }).then((cards) => cards[0]);
      await vi.waitFor(async () => expect((await card())?.payload).toMatchObject({ codePane: agent.id, ask: { options: ["Go now", "Done", "Failed"] } }));
      return { pane, handoff, card };
    };
    let busy = true;
    const tell = vi.fn<(cliSessionId: string, text: string) => Promise<void>>(async () => { if (busy) throw new Error("busy"); });
    const drivers = new Map<string, { paneId: string; at: number }>();
    const reported = new Set<string>();
    const stop = startBrowserHandoffNotifications({ store, notifications, eventBus, roomOwner: async () => owner, log: { warn: () => {} },
      reportedDone: async (_owner, paneId, since) => { expect(paneId).toBe(agent.id); return reported.has(since); },
      wake: { quiet: async () => true, tell, lastDriver: (paneId) => drivers.get(paneId) ?? null } });
    const back = await ask("Back");
    vi.setSystemTime(Date.now() + 1_000);
    const drove = await ask("Drove");
    vi.setSystemTime(Date.now() + 1_000);
    const done = await ask("Reported");
    vi.setSystemTime(Date.now() + 1_000);
    await ask("Untaken");
    await vi.advanceTimersByTimeAsync(15_000);
    expect(tell).not.toHaveBeenCalled();
    for (const taken of [back, drove, done]) complete(taken);
    drivers.set(back.pane.id, { paneId: agent.id, at: Date.now() - 1_000 }); // its own last look before the browser came back
    drivers.set(drove.pane.id, { paneId: agent.id, at: Date.now() + 1_000 });
    reported.add(done.handoff.requestedAt);
    await vi.advanceTimersByTimeAsync(15_000);
    await vi.waitFor(() => expect(tell).toHaveBeenCalledTimes(1));
    // Done on the card while the CLI is busy: it is still told once it is free.
    await repository.setStatus(owner, (await back.card())!.id, "ACKED");
    busy = false;
    tell.mockClear();
    await vi.advanceTimersByTimeAsync(15_000);
    await vi.waitFor(() => expect(tell).toHaveBeenCalledTimes(1));
    expect(tell).toHaveBeenCalledWith(cli.sessionId, expect.stringMatching(/"Back: sign in".* The operator gave the browser back/));
    await vi.advanceTimersByTimeAsync(1_800_000);
    await vi.waitFor(() => expect(tell).toHaveBeenCalledTimes(2));
    expect(tell).toHaveBeenLastCalledWith(cli.sessionId, expect.stringMatching(/"Untaken: sign in".* did not take it in time/));
    stop();
  });

  it("titles the notification with the agent's reason (site and what to click) and keeps room and pane", async () => {
    expect(browserHandoffTitle("CAPTCHA: Upwork: Cloudflare check, tick the box\nmore")).toBe("Upwork: Cloudflare check, tick the box");
    expect(browserHandoffTitle(null)).toBe("The browser needs you");
    expect(browserHandoffTitle("LOGIN: ")).toBe("The browser needs you");
    expect(browserHandoffTitle(`CAPTCHA: ${"x".repeat(250)}`)).toHaveLength(200);
    // Stage 8 (plan clipboard:wPbwNNNHg2q7): a long first line is cut at a word end, never inside one.
    const cut = browserHandoffTitle(`LOGIN: ${"Συνδέσου στο παράθυρο του λογαριασμού ".repeat(8)}`);
    expect(cut.length).toBeLessThanOrEqual(200);
    expect(cut).toMatch(/ \S+…$/u);
    expect(cut.endsWith("λογαριασμού…") || cut.endsWith("στο…") || cut.endsWith("του…") || cut.endsWith("παράθυρο…") || cut.endsWith("Συνδέσου…")).toBe(true);
    // An agent that asks in Greek is the question whole, no English phrase joined to it; an English one keeps Space's phrase.
    // 23/12 («για να υποβολή της αγγελίας»): the purpose stands in the agent's own words, no lead of Space's before it.
    const asked = handoffReasonWithPurpose("LOGIN: Συνδέσου στο example.com. Μην πατήσεις Resend.", "υποβολή της\nαίτησης.");
    expect(asked).toBe("LOGIN: Συνδέσου στο example.com. Μην πατήσεις Resend.\nFor: υποβολή της αίτησης.");
    expect(browserHandoffQuestion(`${asked}\nHeld for the morning`, "example.com")).toBe("Συνδέσου στο example.com: υποβολή της αίτησης");
    expect(browserHandoffQuestion(handoffReasonWithPurpose("LOGIN: Log in as the shop admin.", "submit the order"), "example.com")).toBe("Sign in to example.com: submit the order");
    expect(browserHandoffQuestion("LOGIN: Συνδέσου στο example.com για να σταλεί η αίτηση.", "example.com")).toBe("Συνδέσου στο example.com για να σταλεί η αίτηση");
    expect(withHandoffAccount(`Sign in to example.com ${"so that the order goes out ".repeat(12)}`, "someone@example.invalid")).toMatch(/ \S+… \(someone@example\.invalid\)$/);
    const { store, repository, notifications, room } = setup();
    const eventBus = new SpaceEventBus();
    const stop = startBrowserHandoffNotifications({ store, notifications, eventBus, roomOwner: async () => owner, log: { warn: () => {} } });
    const pane = store.createPane({ roomId: room.id, title: "Freelance", mode: "BROWSER" });
    store.createPaneBrowserSession({ sessionId: "browser_session:fl", paneId: pane.id, roomId: room.id, ownerAgentId: "agent:1", agentNumber: 1, profileId: "profile:fl",
      profilePath: "/tmp/fl", viewport: "desktop", targetUrl: "https://www.upwork.com/", currentUrl: "https://www.upwork.com/", title: "Upwork", status: "READY", isActive: true });
    const handoff = store.createBrowserHandoffRequest({ sessionId: "browser_session:fl", paneId: pane.id, roomId: room.id, requestedByType: "AGENT",
      requestedById: "cli:cli_session:test", reason: "CAPTCHA: Upwork: Cloudflare check, tick the box", ttlSeconds: 1800 });
    eventBus.publish(store.listEvents(room.id).find((event) => event.traceId === handoff.handoffRequestId)!);
    await vi.waitFor(async () => expect((await repository.list(owner, { status: "ALL", limit: 5 }))[0]).toMatchObject({
      title: "Upwork: Cloudflare check, tick the box", body: "CAPTCHA: Upwork: Cloudflare check, tick the box", roomId: room.id, paneId: pane.id,
      link: { roomId: room.id, paneId: pane.id, target: "url:https://www.upwork.com/" }, payload: { ask: handoffAsk("Solve the check on upwork.com: Cloudflare check, tick the box") } }));
    // A closed pane needs nobody: no card stays on it (Needs you, operator request 2026-10-24).
    const cards = await Promise.all([`agent:needs-you:${pane.id}`, `nous:pane:${pane.id}`].map((dedupeKey) => repository.raise({ ownerUserId: owner, roomId: room.id, paneId: pane.id,
      source: dedupeKey.startsWith("agent") ? "AGENT" : "NOUS", kind: dedupeKey.startsWith("agent") ? "NEEDS_YOU" : "NEEDS_HANDS", severity: "ATTENTION", title: "Freelance needs you", body: "",
      link: {}, dedupeKey, payload: {}, telegram: null })));
    store.updatePane(pane.id, { isClosed: true, status: "CLOSED" });
    eventBus.publish(eventSchema.parse({ id: makeSpaceId("event"), roomId: room.id, paneId: pane.id, turnId: null, workflowId: null, traceId: "pane-closed", type: "PANE_CLOSED",
      message: "closed", payload: {}, createdAt: new Date().toISOString() }));
    await vi.waitFor(async () => { for (const { notification } of cards) expect(await repository.get(owner, notification.id)).toSatisfy((card) => card?.status === "RESOLVED" || card?.paneId === null); });
    // 15/11 nous_msg:9f70dbbe: their asks, the handoff's too, stay in Needs you on one room item (no plan carries them), never resolved unseen.
    const kept = (await notifications.list(owner, { status: "NEEDS_YOU", limit: 20 })).filter((item) => item.dedupeKey === `nous:closed-pane:${pane.id}`);
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ roomId: room.id, paneId: null, source: "NOUS", kind: "NEEDS_HANDS", status: "OPEN" });
    expect((kept[0]!.payload.carried as Array<{ dedupeKey: string }>).map((card) => card.dedupeKey).sort())
      .toEqual([`agent:needs-you:${pane.id}`, `browser-handoff:${pane.id}`, `nous:pane:${pane.id}`].sort());
    stop();
  });

  it("correction 19/11 74a2b433 & goal 7365014c: a code or Go now card of another pane resolves when the browser holding its page closes; a yes/no card stays without its page; unrelated cards stay", async () => {
    const { store, repository, notifications, room } = setup();
    const eventBus = new SpaceEventBus();
    const stop = startBrowserHandoffNotifications({ store, notifications, eventBus, roomOwner: async () => owner, log: { warn: () => {} } });
    const browser = store.createPane({ roomId: room.id, title: "Work/Bob", mode: "BROWSER" });
    const card = async (paneId: string, code: boolean, page: string | null = browser.id) => (await repository.raise({ ownerUserId: owner, roomId: room.id, paneId,
      source: code ? "NOUS" : "AGENT", kind: code ? "NEEDS_HANDS" : "NEEDS_YOU", severity: "ATTENTION", title: code ? "Braintrust code" : "Solve WAF check", body: "",
      link: { roomId: room.id, paneId }, dedupeKey: `${code ? "nous:pane" : "agent:needs-you"}:${paneId}`,
      payload: { ...(page ? { browserPage: { roomId: room.id, paneId: page, target: "tab:page:1" } } : {}),
        ask: code ? { question: "The code?", code: true } : goNow("Press Begin and solve the AWS puzzle") }, telegram: null })).notification;
    const jack = store.createPane({ roomId: room.id, title: "Jack", mode: "TERMINAL" });
    const andy = store.createPane({ roomId: room.id, title: "Andy", mode: "TERMINAL" });
    const cleo = store.createPane({ roomId: room.id, title: "Cleo", mode: "TERMINAL" });
    const leo = store.createPane({ roomId: room.id, title: "Leo", mode: "TERMINAL" });
    const other = store.createPane({ roomId: room.id, title: "Other browser", mode: "BROWSER" });
    const [code, hands, elsewhere, unrelated] = [await card(jack.id, true), await card(andy.id, false), await card(cleo.id, true, other.id), await card(leo.id, false, null)];
    // 30/11 Bob's GoAffPro card: a yes/no ask about that page stays open and only loses the page (its Go).
    const bob = store.createPane({ roomId: room.id, title: "Bob", mode: "TERMINAL" });
    const yesNo = (await repository.raise({ ownerUserId: owner, roomId: room.id, paneId: bob.id, source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION",
      title: "Open 8 GoAffPro accounts?", body: "", link: { roomId: room.id, paneId: bob.id }, dedupeKey: `agent:needs-you:${bob.id}`,
      payload: { browserPage: { roomId: room.id, paneId: browser.id, target: "tab:page:2" }, ask: { question: "Open the 8 accounts?", options: ["Go now", "Yes", "No"], answer: { kind: "PANE" } } },
      telegram: null })).notification;
    // Operator 7/12: Dana's card, held for Nous when the browser closed, kept the dead page; carried onto its plan card, Teleport went nowhere.
    const dana = store.createPane({ roomId: room.id, title: "Dana", mode: "TERMINAL" });
    const held = (await repository.raise({ ownerUserId: owner, roomId: room.id, paneId: dana.id, source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION",
      title: "Dana needs you", body: "", link: { roomId: room.id, paneId: dana.id }, dedupeKey: `agent:needs-you:${dana.id}`,
      payload: { browserPage: { roomId: room.id, paneId: browser.id, target: "tab:page:3" }, heldForNous: { until: new Date(Date.now() + 3_600_000).toISOString() },
        ask: { question: "Tick the 4 boxes and press Create", options: ["Go now", "Failed", "Need links/steps"], answer: { kind: "PANE" } } }, telegram: null })).notification;
    store.updatePane(browser.id, { isClosed: true, status: "CLOSED" });
    eventBus.publish(eventSchema.parse({ id: makeSpaceId("event"), roomId: room.id, paneId: browser.id, turnId: null, workflowId: null, traceId: "pane-closed", type: "PANE_CLOSED",
      message: "closed", payload: {}, createdAt: new Date().toISOString() }));
    await vi.waitFor(async () => {
      expect((await repository.get(owner, code.id))?.status).toBe("RESOLVED");
      expect((await repository.get(owner, hands.id))?.status).toBe("RESOLVED");
    });
    expect((await repository.get(owner, hands.id))?.payload.resolvedReason).toBe("the browser holding its page was closed");
    await vi.waitFor(async () => expect((await repository.get(owner, yesNo.id))?.payload.browserPage).toBeNull());
    expect((await repository.get(owner, yesNo.id))).toMatchObject({ status: "OPEN", payload: { ask: { question: "Open the 8 accounts?" } } });
    await vi.waitFor(async () => expect((await repository.get(owner, held.id))?.payload.browserPage).toBeNull());
    expect((await repository.get(owner, elsewhere.id))?.status).toBe("OPEN");
    expect((await repository.get(owner, unrelated.id))?.status).toBe("OPEN");
    stop();
  });

  it("15/11 nous_msg:9f70dbbe & goal 7365014c: no pane closes while an unanswered Needs you item, a held handoff, or another pane's browser-bound card waits on it", async () => {
    const { store, repository, notifications, room, handoffPane, complete } = setup();
    const guard = operatorWaitCloseGuard({ store, roomOwner: async () => owner, list: (o, q) => notifications.list(o, q) });
    const held = await handoffPane("Arc");
    await expect(guard(store.getPane(held.pane.id))).rejects.toMatchObject({ code: "PANE_WAITS_FOR_OPERATOR", details: { handoff: true, needsYou: [{ id: held.notification.id }] } });
    // The handoff ended but its card still waits: the pane still stays.
    complete(held);
    await expect(guard(store.getPane(held.pane.id))).rejects.toMatchObject({ details: { handoff: false } });
    await notifications.resolve(owner, browserHandoffNotificationKey(held.pane.id));
    await expect(guard(store.getPane(held.pane.id))).resolves.toBeUndefined();
    // A CLI pane's needs-you card holds it too; an INFO notice does not.
    const cli = store.createPane({ roomId: room.id, title: "Andy", mode: "TERMINAL" });
    await repository.raise({ ownerUserId: owner, roomId: room.id, paneId: cli.id, source: "ROOM", kind: "TASK_DONE", severity: "INFO", title: "Done", body: "", link: {}, dedupeKey: `done:${cli.id}`, payload: {}, telegram: null });
    await expect(guard(cli)).resolves.toBeUndefined();
    await repository.raise({ ownerUserId: owner, roomId: room.id, paneId: cli.id, source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION", title: "Approve the invoice", body: "", link: {},
      dedupeKey: `agent:needs-you:${cli.id}`, payload: {}, telegram: null });
    await expect(guard(cli)).rejects.toThrow(/stays open: it waits for the operator \("Approve the invoice"/);
    // E (operator 15/12): unanswered 4+ h, its own card no longer holds the pane (the close carries it).
    const later = operatorWaitCloseGuard({ store, roomOwner: async () => owner, list: (o, q) => notifications.list(o, q), now: () => Date.now() + 4 * 60 * 60_000 + 1000 });
    await expect(later(cli)).resolves.toBeUndefined();
    // Goal 7365014c 22/11: a browser pane holding the page for a CLI pane's open Needs you card cannot be closed out from under it.
    const browser = store.createPane({ roomId: room.id, title: "CLI Browser", mode: "BROWSER" });
    const otherBrowser = store.createPane({ roomId: room.id, title: "Idle Browser", mode: "BROWSER" });
    const nik = store.createPane({ roomId: room.id, title: "Nik", mode: "TERMINAL" });
    const { notification: wafCard } = await repository.raise({ ownerUserId: owner, roomId: room.id, paneId: nik.id, source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION",
      title: "Nik needs you", body: "Solve AWS WAF in Kate", link: { roomId: room.id, paneId: nik.id }, dedupeKey: `agent:needs-you:${nik.id}`,
      payload: { browserPage: { roomId: room.id, paneId: browser.id, target: "tab:page:1" }, ask: goNow("Solve AWS WAF") }, telegram: null });
    await expect(guard(browser)).rejects.toMatchObject({ code: "PANE_WAITS_FOR_OPERATOR", details: { handoff: false, needsYou: [{ id: wafCard.id, title: "Nik needs you" }] } });
    await expect(later(browser)).rejects.toMatchObject({ code: "PANE_WAITS_FOR_OPERATOR" });
    await expect(guard(otherBrowser)).resolves.toBeUndefined();
    await notifications.resolve(owner, `agent:needs-you:${nik.id}`);
    await expect(guard(browser)).resolves.toBeUndefined();
  });

  it("points Go now at the handoff's own page and asks one short question, the agent's steps behind Details (operator nous_msg:4b36b80e)", async () => {
    // 6/11: Finn's Google sign-in arrived as a list of steps while the pane showed remoterocketship.com, and Go now had no page to go to.
    const { store, repository, notifications, room } = setup();
    const eventBus = new SpaceEventBus();
    const stop = startBrowserHandoffNotifications({ store, notifications, eventBus, roomOwner: async () => owner, log: { warn: () => {} } });
    const pane = store.createPane({ roomId: room.id, title: "Finn", mode: "BROWSER" });
    const google = "https://accounts.google.com/v3/signin/identifier?continue=x";
    const pages = [{ pageId: "page:rocket", kind: "PAGE" as const, url: "https://www.remoterocketship.com/jobs", title: "Jobs", isActive: true, openerPageId: null },
      { pageId: "page:google", kind: "POPUP" as const, url: google, title: "Sign in", isActive: false, openerPageId: "page:rocket" }];
    store.createPaneBrowserSession({ sessionId: "browser_session:finn", paneId: pane.id, roomId: room.id, ownerAgentId: "agent:1", agentNumber: 1, profileId: "profile:finn",
      profilePath: "/tmp/finn", viewport: "desktop", targetUrl: google, currentUrl: google, title: "Sign in", status: "READY", isActive: true });
    store.updatePaneBrowserSession("browser_session:finn", { pages, activePageId: "page:rocket" });
    const handoff = store.createBrowserHandoffRequest({ sessionId: "browser_session:finn", paneId: pane.id, roomId: room.id, requestedByType: "AGENT", requestedById: "cli:cli_session:test",
      reason: "LOGIN: [site:google.com] Sign in with the operator's account. Page https://accounts.google.com (open in the pane's browser) 1) Pick the account 2) Enter the password 3) Approve on the phone", ttlSeconds: 1800 });
    eventBus.publish(store.listEvents(room.id).find((event) => event.traceId === handoff.handoffRequestId)!);
    await vi.waitFor(async () => expect((await repository.list(owner, { status: "ALL", limit: 5 }))[0]).toMatchObject({
      link: { roomId: room.id, paneId: pane.id, target: "tab:page:google" }, payload: { site: "accounts.google.com", ask: handoffAsk("Sign in to accounts.google.com: Sign in with the operator's account") },
      body: "LOGIN: Sign in with the operator's account. Page https://accounts.google.com (open in the pane's browser)\n1) Pick the account\n2) Enter the password\n3) Approve on the phone" }));
    stop();
    // Operator 30/11 00:06 (AWS MFA card titled «[site:amazon.com] Google account …@gmail.com …», its steps cut off): the tab's real host, the steps
    // first. Operator 12/12 (plan clipboard:wPbwNNNHg2q7 stage 5): Space's context line (account, method) follows the steps in the body.
    const aws = [{ pageId: "page:aws", kind: "PAGE" as const, url: "https://us-east-2.signin.aws.amazon.com/oauth?x=1", title: "AWS", isActive: true, openerPageId: null }];
    const mfa = browserHandoffFocus({ currentUrl: aws[0]!.url, pages: aws },
      "MFA: [site:amazon.com] The page asks for the code from your authenticator app or MFA device. Enter the AWS root code 1) Open the authenticator 2) Type the code"
      + "\nSpace: Google account someone@gmail.com (site sign-in recipe for amazon.com), signed in. Stored method VAULT_LOGIN, account other@gmail.com.");
    expect(mfa).toMatchObject({ site: "us-east-2.signin.aws.amazon.com", target: "tab:page:aws", ask: { question: "Enter the sign-in code on us-east-2.signin.aws.amazon.com: The page asks for the code from your authenticator app or MFA device (other@gmail.com)" } });
    expect(mfa.body.split("\n\n")).toEqual(["MFA: The page asks for the code from your authenticator app or MFA device. Enter the AWS root code\n1) Open the authenticator\n2) Type the code",
      expect.stringMatching(/^Space: Google account \S+ \(site sign-in recipe for amazon\.com\), signed in\. Stored method VAULT_LOGIN, account \S+\.$/)]);
    // Stage 5: the question carries what the sign-in is for when the agent says it, and neither it nor a bare phrase counts as fixed.
    const purpose = browserHandoffFocus(null, "CAPTCHA: [site:shop.example.test] Tick the box on shop.example.test 1) Tick 2) Wait\nFor: submit the order");
    expect(purpose.ask.question).toBe("Solve the check on shop.example.test: submit the order");
    expect(fixedQuestion({ source: "BROWSER_HANDOFF", kind: "BROWSER_HANDOFF_REQUESTED", title: "Tick the box", body: purpose.body, payload: { ask: purpose.ask } })).toEqual(NOT_FIXED);
    expect(fixedQuestion({ source: "BROWSER_HANDOFF", kind: "BROWSER_HANDOFF_REQUESTED", title: "Upwork", body: mfa.body, payload: { ask: mfa.ask } })).toEqual(NOT_FIXED);
    expect(browserHandoffTitle("MFA: [site:amazon.com] Enter the AWS root code\nSpace: Google account someone@gmail.com")).toBe("Enter the AWS root code");
    // Operator 7/12 («έχω 10 account»): without a stored sign-in, the profile's Google account names it.
    expect(browserHandoffFocus(null, "MFA: [site:google.com] Enter the SMS code on accounts.google.com\nSpace: Google account space_mailbox_1@gmail.com.").ask.question).toBe("Enter the SMS code on accounts.google.com (space_mailbox_1@gmail.com)");
    // No open tab of that site: the page itself, as a new tab; without a session the address the reason names; nothing to go to: no target.
    expect(browserHandoffTarget({ currentUrl: "https://www.upwork.com/ab/account-security/login", pages }, null)).toBe("url:https://www.upwork.com/ab/account-security/login");
    expect(browserHandoffTarget({ currentUrl: "https://accounts.google.com/", pages }, null)).toBe("tab:page:google");
    // The page the reason names wins over whatever tab is active: the sign-in popup, not the jobs board behind it.
    const rocket = "https://www.remoterocketship.com/jobs";
    expect(browserHandoffTarget({ currentUrl: rocket, pages }, "LOGIN: [site:google.com] sign in", "google.com")).toBe("tab:page:google");
    expect(browserHandoffTarget({ currentUrl: rocket, pages }, "LOGIN: sign in at https://accounts.google.com/v3/signin/identifier?continue=x")).toBe("tab:page:google");
    expect(browserHandoffTarget({ currentUrl: rocket, pages }, "CAPTCHA: tick the box")).toBe("tab:page:rocket");
    expect(browserHandoffTarget(null, "LOGIN: open https://login.gsis.gr/x. 1) sign in")).toBe("url:https://login.gsis.gr/x");
    expect(browserHandoffTarget({ currentUrl: null, pages: [] }, "CAPTCHA: tick the box")).toBeUndefined();
  });

  it("opens the tab of the one site the title's lead names, else the asked tab, never an «Εδώ:» guess (operator 18/12, TrustMRR)", () => {
    const stripe = "https://dashboard.stripe.com/apikeys/create";
    const pages = [{ pageId: "page:stripe", url: stripe, title: "API keys", isActive: true }, { pageId: "page:trust", url: "https://trustmrr.com/dashboard", title: "TrustMRR", isActive: false }];
    const session = { currentUrl: stripe, pages };
    const card = "OTHER: Επικόλληση κλειδιού στο TrustMRR: το κλειδί Stripe «TrustMRR» φαίνεται μία φορά στην καρτέλα Stripe API keys.\n1) Στην καρτέλα Stripe πάτα αντιγραφή στο κλειδί.\n2) Εδώ: Add startup → Stripe API key → επικόλληση.\n3) Κλείσε το παράθυρο κλειδιού στο Stripe για να επικόλληση του κλειδιού στο TrustMRR.";
    // The real card: its lead before the first «: » names TrustMRR alone (Stripe comes after it), so the TrustMRR tab.
    expect(browserHandoffFocus(session, card)).toMatchObject({ target: "tab:page:trust", site: "trustmrr.com" });
    // The 06:51 card's lead names Stripe and TrustMRR: the asked tab.
    expect(browserHandoffTarget(session, "MFA: Κλειδί Stripe για TrustMRR:\n1) Πάτα «Create key»")).toBe("tab:page:stripe");
    expect(browserHandoffTarget(session, "OTHER: Finish the TrustMRR profile 1) Add startup")).toBe("tab:page:trust");
    // Two sites, with or without a «Here» step: the asked tab, no guess.
    expect(browserHandoffTarget(session, "OTHER: Paste the Stripe key into TrustMRR 1) copy 2) paste")).toBe("tab:page:stripe");
    expect(browserHandoffTarget(session, "OTHER: Paste the Stripe key into TrustMRR\n1) Here: paste it")).toBe("tab:page:stripe");
    expect(browserHandoffTarget(session, "OTHER: Paste the Stripe key into TrustMRR\n1) In the Stripe tab copy it\n2) Here: paste it")).toBe("tab:page:stripe");
    // No open tab of the one site the title names: the asked tab.
    expect(browserHandoffTarget(session, "OTHER: Finish the Upwork profile 1) Add startup")).toBe("tab:page:stripe");
  });
});
