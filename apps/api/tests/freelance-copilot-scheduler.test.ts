import { describe, expect, it, vi } from "vitest";
import { defaultFreelanceCopilotPaneMetadata, type FreelanceEvent, type Pane, type Room } from "@space/contracts";
import { InMemoryFreelanceCopilotRepository } from "@space/db";
import { SpaceNotFoundError } from "@space/runtime";
import { isOnlyOpenPane } from "../src/copilot-only-pane.js";
import { createFreelanceCopilotScheduler } from "../src/freelance-copilot/scheduler.js";
import { createFreelanceCopilotService } from "../src/freelance-copilot/service.js";
import { freelanceNotificationFor } from "../src/freelance-copilot/wiring.js";
import type { MailboxFactory } from "../src/job-apply/mailbox.js";

const owner = "user:operator";
const room = { id: "room:fl0000001", ownerUserId: owner } as Room;
const crypto = { seal: (plain: string) => plain, open: (sealed: string) => sealed };
function pane(id: string, paused = false): Pane {
  const metadata = defaultFreelanceCopilotPaneMetadata();
  return { id, roomId: room.id, mode: "FREELANCE_COPILOT", title: "Freelance Copilot", isClosed: false, freelanceCopilotMetadata: { ...metadata, settings: { ...metadata.settings, paused } } } as Pane;
}

describe("a closed Freelance pane with follow-ups due (queue item 44)", () => {
  it("reopens the owner's newest closed pane when follow-ups or approved messages are due and none is open; a refused reopen notifies", async () => {
    const closed = { ...pane("pane:flclose01"), paneName: "Leo", isClosed: true, updatedAt: "2026-10-28T03:00:00.000Z" } as Pane;
    let due = 1;
    let refuse = false;
    const reopened: string[] = [];
    const notified: string[] = [];
    const service = { settingsOf: (target: Pane) => ({ paused: Boolean(target.freelanceCopilotMetadata?.settings.paused) }), pollMail: async () => 0, weeklyDigest: async () => undefined,
      runView: async () => ({ backlog: 0 }), queueHunt: async () => null, closeOrphanBriefs: async () => 0, followUpsDue: async () => Array.from({ length: due }, () => ({})), approvedDue: async () => [] } as never;
    let panes: Pane[] = [closed];
    let at = Date.parse("2026-10-28T06:00:00.000Z");
    const scheduler = createFreelanceCopilotScheduler({ service, log: { warn: vi.fn() }, // Like the real store: closed panes only when asked (28/10 Cleo/Bob was never reopened: the scheduler did not ask).
      store: { listRooms: () => [{ ...room, name: "Bruno" } as Room], listPanes: (_roomId: string, includeClosed = false) => includeClosed ? panes : panes.filter((entry) => !entry.isClosed) },
      hasAgent: async () => true, hasActiveRun: async () => false, startRun: vi.fn(async () => {}), notifyBacklog: async (_owner, _room, target) => { notified.push(target.id); },
      reopen: { reopen: async (_owner, target) => { if (refuse) throw new Error("refused"); reopened.push(target.id); }, now: () => at } });
    await scheduler.tick();
    expect(reopened).toEqual([closed.id]);
    // Nothing due, or an open Freelance pane: it stays closed.
    due = 0; at += 11 * 60_000; await scheduler.tick();
    due = 1; panes = [closed, pane("pane:flopen001")]; at += 11 * 60_000; await scheduler.tick();
    expect(reopened).toEqual([closed.id]);
    panes = [closed]; refuse = true; at += 11 * 60_000; await scheduler.tick();
    expect(notified).toEqual([closed.id]);
  });
});

describe("freelance copilot scheduler", () => {
  it("turns new mail into work, starts a run where the agent runs, notifies elsewhere, and leaves paused panes alone", async () => {
    const inbox = [{ uid: 1, from: "donotreply@upwork.com", subject: "Old", receivedAt: new Date().toISOString(), snippet: "", text: "" }];
    const mailboxes: MailboxFactory = { async open() { return { recent: async () => inbox, texts: async () => inbox.map((entry) => ({ ...entry })), close: async () => undefined }; } };
    const service = createFreelanceCopilotService({ repository: new InMemoryFreelanceCopilotRepository(), crypto, mailboxes });
    await service.connectMailbox(owner, { host: "example.invalid", port: 993, secure: true, user: "work@example.invalid", password: "p" });
    const withAgent = pane("pane:fl0000001");
    const withoutAgent = pane("pane:fl0000002");
    const paused = pane("pane:fl0000003", true);
    const started: string[] = [];
    const notified: Array<{ paneId: string; backlog: number }> = [];
    const scheduler = createFreelanceCopilotScheduler({
      service, log: { warn: vi.fn() },
      store: { listRooms: () => [room], listPanes: () => [withAgent, withoutAgent, paused, { ...pane("pane:closed01"), isClosed: true }] },
      hasAgent: async (target) => target.id === withAgent.id,
      hasActiveRun: async (target) => Boolean(await service.activeRun(target.id)),
      startRun: async (_owner, target) => { await service.startRun(owner, target.id); started.push(target.id); },
      notifyBacklog: async (_owner, _room, target, backlog) => { notified.push({ paneId: target.id, backlog }); }
    });
    // The first tick only sets the mailbox cursor: no mail waits yet, so the pane whose agent runs starts a job hunt (operator 14/11).
    expect(await scheduler.tick()).toEqual({ started: 1, notified: 0, mails: 0 });
    expect(started).toEqual([withAgent.id]);
    await service.stopRun(owner, withAgent.id);
    inbox.push({ uid: 2, from: "donotreply@upwork.com", subject: "New message from Acme", receivedAt: new Date().toISOString(), snippet: "Hi", text: "Hi" });
    expect(await scheduler.tick()).toEqual({ started: 1, notified: 1, mails: 1 });
    expect(started).toEqual([withAgent.id, withAgent.id]);
    expect(notified).toEqual([{ paneId: withoutAgent.id, backlog: 1 }]);
    // The started run is active: the next tick leaves that pane alone and reads no mail twice.
    expect(await scheduler.tick()).toEqual({ started: 0, notified: 1, mails: 0 });
  });

  it("gives an idle pane one job-hunt brief and a run; none while a hunt is recent or open, none when paused or without an agent (operator 14/11)", async () => {
    let at = Date.parse("2026-11-14T05:00:00.000Z");
    const clock = () => new Date(at).toISOString();
    const service = createFreelanceCopilotService({ repository: new InMemoryFreelanceCopilotRepository(clock), crypto, mailboxes: { open: async () => { throw new Error("no mailbox"); } }, now: clock });
    const idle = pane("pane:flhunt001");
    const paused = pane("pane:flhunt002", true);
    const noAgent = pane("pane:flhunt003");
    const started: string[] = [];
    const scheduler = createFreelanceCopilotScheduler({
      service, log: { warn: vi.fn() }, store: { listRooms: () => [room], listPanes: () => [idle, paused, noAgent] },
      hasAgent: async (target) => target.id !== noAgent.id, hasActiveRun: async (target) => Boolean(await service.activeRun(target.id)),
      startRun: async (_owner, target) => { await service.startRun(owner, target.id); started.push(target.id); }, notifyBacklog: vi.fn(async () => {})
    });
    const hunts = async () => (await service.listEvents(owner, { types: ["BRIEF"] })).filter((brief) => brief.payload.hunt === true);
    expect((await scheduler.tick()).started).toBe(1);
    expect(started).toEqual([idle.id]);
    expect((await hunts()).map((hunt) => [hunt.paneId, hunt.status])).toEqual([[idle.id, "PENDING"]]);
    // The agent does the hunt and the run finishes: a hunt 10 min old waits, one 21 min old is followed by the next.
    const next = await service.nextItem(owner, idle, { waitMs: 0 });
    if (next.done || !("item" in next)) throw new Error("the hunt was not handed out");
    await service.reportItem(owner, idle, { eventId: next.item.id, outcome: "done", summary: "Applied to 6 jobs" });
    expect((await service.nextItem(owner, idle, { waitMs: 0 })).done).toBe(true);
    at += 10 * 60_000;
    expect((await scheduler.tick()).started).toBe(0);
    at += 11 * 60_000;
    expect((await scheduler.tick()).started).toBe(1);
    expect(await hunts()).toHaveLength(2);
    // A hunt taken and never reported (a crashed CLI) blocks the next one: one open hunt at a time.
    await service.nextItem(owner, idle, { waitMs: 0 });
    await service.stopRun(owner, idle.id);
    at += 25 * 60_000;
    expect((await scheduler.tick()).started).toBe(0);
    expect(await hunts()).toHaveLength(2);
  });

  it("backs off hunts that keep ending without a job (a standing block), tells Nous once, and hunts again on a new mail or 3 h later (21/11, Dana)", async () => {
    let at = Date.parse("2026-11-21T07:00:00.000Z");
    const clock = () => new Date(at).toISOString();
    const repository = new InMemoryFreelanceCopilotRepository(clock);
    const notice = vi.fn();
    const service = createFreelanceCopilotService({ repository, crypto, mailboxes: { open: async () => { throw new Error("no mailbox"); } }, now: clock, notice,
      onlyAgent: (forOwner, target) => isOnlyOpenPane({ listRooms: () => [room, { id: "room:gone0001", ownerUserId: owner } as Room, { id: "room:other0001", ownerUserId: "user:other" } as Room],
        listPanes: (roomId) => { if (roomId === "room:gone0001") throw new SpaceNotFoundError("deleted"); return roomId === room.id ? open : [pane("pane:flother01")]; } }, forOwner, target) });
    const dana = pane("pane:flblock01");
    let open = [dana, { ...pane("pane:mktopen01"), mode: "MARKETING_COPILOT" } as Pane];
    const hunt = async (outcome: "done" | "skipped" | "empty") => {
      at += 21 * 60_000;
      if (!(await service.queueHunt(owner, dana))) return false;
      await service.startRun(owner, dana.id);
      const next = await service.nextItem(owner, dana, { waitMs: 0 });
      if (next.done || !("item" in next)) throw new Error("the hunt was not handed out");
      if (outcome === "done") await service.addLead(owner, dana, { channel: "UPWORK", url: null, externalId: `job-${at}`, title: "React dashboard fix", budget: null, status: "QUALIFIED", facts: {}, client: null, description: null, score: 80, notes: null }, "AGENT");
      await service.reportItem(owner, dana, { eventId: next.item.id, outcome: outcome === "empty" ? "done" : outcome, summary: outcome === "done" ? "Applied to 2 jobs" : "No application. Upwork: Connects 0 (10 needed, not buying)" });
      await service.stopRun(owner, dana.id);
      return true;
    };
    expect(await hunt("done")).toBe(true);
    expect(await hunt("skipped")).toBe(true);
    expect(await hunt("skipped")).toBe(true);
    // Two hunts in a row closed without a job: the next waits, and Nous hears of the block once.
    expect(await hunt("skipped")).toBe(false);
    expect(await hunt("skipped")).toBe(false);
    expect(notice).toHaveBeenCalledTimes(1);
    expect(notice.mock.calls[0]![2]).toContain("Connects 0");
    // The header's next start: the held hunt, or a follow-up due before it; nothing while paused.
    const last = (await repository.listEvents(owner, { paneId: dana.id, types: ["BRIEF"] }))[0]!;
    expect((await service.runView(owner, dana, true)).next).toEqual({ reason: "JOB_HUNT", at: new Date(Date.parse(last.createdAt) + 3 * 60 * 60_000).toISOString() });
    const followUpAt = new Date(at + 60_000).toISOString();
    const { lead } = await service.addLead(owner, dana, { channel: "UPWORK", url: null, externalId: "follow-up", title: "API work", budget: null, status: "QUALIFIED", facts: {}, client: null, description: null, score: 80, notes: null }, "USER");
    await repository.updateLead(owner, lead.id, { status: "PROPOSED", nextActionAt: followUpAt });
    expect((await service.runView(owner, dana, true)).next).toEqual({ reason: "FOLLOW_UP", at: followUpAt });
    expect((await service.runView(owner, pane(dana.id, true), true)).next).toBeNull();
    // Follow-ups are owner-wide: with a second Freelance pane open, either may take it.
    open = [dana, pane("pane:flsecond1")];
    expect((await service.runView(owner, dana, true)).next).toBeNull();
    open = [dana];
    // A hunt still taken holds the next one: only the follow-up is a real start.
    await repository.setEventStatus(owner, last.id, "TAKEN");
    expect((await service.runView(owner, dana, true)).next).toEqual({ reason: "FOLLOW_UP", at: followUpAt });
    await repository.updateLead(owner, lead.id, { nextActionAt: null });
    expect((await service.runView(owner, dana, true)).next).toBeNull();
    await repository.setEventStatus(owner, last.id, "DONE");
    // A new job-alert mail lets the next hunt run; it is skipped again and the block is not told twice.
    await repository.createEvent({ ownerUserId: owner, paneId: dana.id, runId: null, leadId: null, messageId: null, type: "MAIL", status: "DONE", message: "Mail from Upwork: New job alert", payload: { channel: "upwork" } });
    expect(await hunt("skipped")).toBe(true);
    expect(await hunt("skipped")).toBe(false);
    at += 3 * 60 * 60_000;
    expect(await hunt("skipped")).toBe(true);
    expect(notice).toHaveBeenCalledTimes(1);
      // 1/12 stable: hunts closed "done" that found, drafted and sent nothing (Upwork Connects 0, 51 of 55 in a day) are a block too; one with a lead is not.
    at += 3 * 60 * 60_000;
    expect(await hunt("done")).toBe(true);
    expect(await hunt("empty")).toBe(true);
    expect(await hunt("empty")).toBe(true);
    expect(await hunt("empty")).toBe(false);
    expect(notice).toHaveBeenCalledTimes(2);
    // 22/12: the block lasts weeks, so the wait grows (6, 12, 24 hours from the fifth on), and a mail from no platform does not end it.
    for (let jobless = 2; jobless < 5; jobless += 1) {
      at += 3 * 60 * 60_000;
      expect(await hunt("empty")).toBe(true);
    }
    at += 3 * 60 * 60_000;
    await repository.createEvent({ ownerUserId: owner, paneId: dana.id, runId: null, leadId: null, messageId: null, type: "MAIL", status: "DONE", message: "Mail: Newsletter", payload: { channel: null } });
    expect(await hunt("empty")).toBe(false);
    at += 3 * 60 * 60_000;
    expect(await hunt("empty")).toBe(true);
  });

  it.each([6, 7, 8])("shows the time queueHunt starts the next hunt after %i jobless ones, from the newest hunts only", async (jobless) => {
    let at = Date.parse("2026-12-01T07:00:00.000Z");
    const clock = () => new Date(at).toISOString();
    const repository = new InMemoryFreelanceCopilotRepository(clock);
    const service = createFreelanceCopilotService({ repository, crypto, mailboxes: { open: async () => { throw new Error("no mailbox"); } }, now: clock, onlyAgent: async () => true });
    const target = pane("pane:flheader1");
    const event = (type: FreelanceEvent["type"], payload: Record<string, unknown>) => repository.createEvent({ ownerUserId: owner, paneId: target.id, runId: null, leadId: null, messageId: null, type, status: type === "BRIEF" ? "DONE" : null, message: type, payload });
    // The oldest hunt found a job, so the streak is exactly `jobless` long.
    for (let index = 0; index <= jobless; index += 1) {
      const hunt = await event("BRIEF", { hunt: true });
      at += 60_000;
      if (index === 0) await event("LEAD_ADDED", {});
      await event("NOTE", { itemId: hunt.id, outcome: "done" });
      at += 24 * 60 * 60_000;
    }
    at -= 24 * 60 * 60_000 - 60_000;
    const listEvents = vi.spyOn(repository, "listEvents");
    const next = (await service.runView(owner, target, true)).next!;
    const reads = listEvents.mock.calls.map(([, filter]) => filter).filter((filter) => !filter.status && filter.types?.some((type) => ["BRIEF", "NOTE", "SENT", "MAIL"].includes(type)));
    expect(reads).not.toHaveLength(0);
    for (const filter of reads) expect(filter.limit ?? filter.since).toBeDefined();
    expect(next.reason).toBe("JOB_HUNT");
    at = Date.parse(next.at) - 1;
    expect(await service.queueHunt(owner, target)).toBeNull();
    at += 1;
    expect(await service.queueHunt(owner, target)).not.toBeNull();
  });

  it("reads the messages of every taken follow-up at once; one written since its take is not due again", async () => {
    let at = Date.parse("2026-12-01T07:00:00.000Z");
    const clock = () => new Date(at).toISOString();
    const repository = new InMemoryFreelanceCopilotRepository(clock);
    const service = createFreelanceCopilotService({ repository, crypto, mailboxes: { open: async () => { throw new Error("no mailbox"); } }, now: clock });
    const lead = (title: string, taken: boolean) => repository.createLead({ ownerUserId: owner, paneId: "pane:flfollow1", channel: "UPWORK", url: null, externalId: title, title, client: null, description: null, budget: null, score: null,
      status: "PROPOSED", nextActionAt: clock(), contractValue: null, notes: null, payload: taken ? { followUpTakenAt: clock() } : {} });
    const write = (leadId: string) => repository.createMessage({ ownerUserId: owner, paneId: "pane:flfollow1", leadId, channel: "UPWORK", direction: "OUT", kind: "FOLLOW_UP", body: "Checking in", bid: null, connects: null,
      status: "IN_REVIEW", reviewNote: null, ruleId: null, sentUrl: null, sentAt: null, evidence: {} });
    const written = await lead("written", true);
    at += 60_000;
    await write(written.id);
    const older = await lead("untaken", false);
    await write(older.id);
    at += 60_000;
    // Its only follow-up came before this take.
    const again = await lead("again", false);
    await write(again.id);
    at += 60_000;
    await repository.updateLead(owner, again.id, { payload: { followUpTakenAt: clock() } });
    const listMessages = vi.spyOn(repository, "listMessages");
    expect((await service.followUpsDue(owner, pane("pane:flfollow1"))).map((entry) => entry.title).sort()).toEqual(["again", "untaken"]);
    expect(listMessages).toHaveBeenCalledTimes(1);
    // An agent's text in place of the take time neither fails the read nor brings the written one back.
    for (const text of ["none", ""]) {
      const odd = await lead(`odd ${text}`, false);
      await repository.updateLead(owner, odd.id, { payload: { followUpTakenAt: text } });
    }
    expect((await service.followUpsDue(owner, pane("pane:flfollow1"))).map((entry) => entry.title).sort()).toEqual(["again", "odd ", "odd none", "untaken"]);
    expect(listMessages).toHaveBeenLastCalledWith(owner, {});
  });

  it("pairs every needs-you notification with the decision that resolves it, the client handoff first", () => {
    const event = (type: FreelanceEvent["type"]) => ({ id: "flevt:abc123", type, leadId: "fllead:l1", messageId: "flmsg:m1", payload: { questionId: "flq:q1", ruleId: "flrule:r1" } }) as FreelanceEvent;
    expect(freelanceNotificationFor(event("CLIENT_READY"))).toEqual({ action: "clientReady", key: "client-ready:fllead:l1" });
    expect(freelanceNotificationFor(event("LEAD_DECIDED"))).toEqual({ action: "resolve", key: "client-ready:fllead:l1" });
    expect(freelanceNotificationFor(event("REVIEW_REQUESTED"))).toEqual({ action: "raise", key: "review:flmsg:m1" });
    expect(freelanceNotificationFor(event("REVIEW_DECIDED"))).toEqual({ action: "resolve", key: "review:flmsg:m1" });
    expect(freelanceNotificationFor(event("SEND_FAILED"))).toEqual({ action: "raise", key: "failed:flmsg:m1" });
    expect(freelanceNotificationFor(event("SENDING"))).toEqual({ action: "resolve", key: "failed:flmsg:m1" });
    expect(freelanceNotificationFor(event("SENT"))).toBeNull();
  });

  it("skips a room deleted between listRooms and listPanes without aborting the tick for remaining rooms", async () => {
    const gone = { id: "room:proofgone1", ownerUserId: owner } as Room;
    const service = createFreelanceCopilotService({ repository: new InMemoryFreelanceCopilotRepository(), crypto, mailboxes: { open: async () => { throw new Error("no mailbox"); } } });
    const livePane = pane("pane:flsurvive1");
    const started: string[] = [];
    const warn = vi.fn();
    const scheduler = createFreelanceCopilotScheduler({
      service, log: { warn },
      store: {
        listRooms: () => [gone, room],
        listPanes: (roomId) => {
          if (roomId === gone.id) throw new SpaceNotFoundError(`Room ${roomId} was not found.`);
          return [livePane];
        }
      },
      hasAgent: async () => true, hasActiveRun: async () => false,
      startRun: async (_owner, target) => { started.push(target.id); },
      notifyBacklog: vi.fn(async () => {})
    });
    expect((await scheduler.tick()).started).toBe(1);
    expect(started).toEqual([livePane.id]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("closes briefs a deleted pane left open and a closed pane left TAKEN once stale; an open pane's and a fresh orphan's stay (audit 6/12)", async () => {
    let at = Date.parse("2026-12-06T10:00:00.000Z");
    const clock = () => new Date(at).toISOString();
    const repository = new InMemoryFreelanceCopilotRepository(clock);
    const service = createFreelanceCopilotService({ repository, crypto, now: clock, mailboxes: { open: async () => { throw new Error("no mailbox"); } } });
    const open = pane("pane:florphop1");
    const closed = { ...pane("pane:florphcl1"), isClosed: true } as Pane;
    const gone = await service.createBrief(owner, pane("pane:florphgo1"), { text: "deleted pane's brief" });
    const closedTaken = await service.createBrief(owner, closed, { text: "closed pane's taken brief" });
    const closedPending = await service.createBrief(owner, closed, { text: "closed pane's pending brief" });
    const mine = await service.createBrief(owner, open, { text: "open pane's brief" });
    expect((await repository.takeNextWorkItem(owner, closed.id, 30 * 60_000))?.id).toBe(closedTaken.id);
    expect((await repository.takeNextWorkItem(owner, open.id, 30 * 60_000))?.id).toBe(mine.id);
    const scheduler = createFreelanceCopilotScheduler({ service, log: { warn: vi.fn() }, store: { listRooms: () => [room], listPanes: () => [open, closed] },
      hasAgent: async () => false, hasActiveRun: async () => true, startRun: vi.fn(async () => {}), notifyBacklog: vi.fn(async () => {}) });
    const status = async () => Object.fromEntries((await service.listEvents(owner, { types: ["BRIEF"] })).map((brief) => [brief.message, brief.status]));
    await scheduler.tick();
    // Fresh: a pane opened during the tick keeps its brief.
    expect(Object.values(await status())).not.toContain("DONE");
    at += 31 * 60_000;
    await scheduler.tick();
    // The open pane retakes its own stale brief itself; a closed pane's PENDING brief waits for a reopen.
    expect(await status()).toEqual({ [gone.message]: "DONE", [closedTaken.message]: "DONE", [closedPending.message]: "PENDING", [mine.message]: "TAKEN" });
  });

  it("runView reads a RUNNING run's kick wait as `waiting` until the run moves (audit 6/12: RUNNING with 0 counters at the usage limit)", async () => {
    let at = Date.parse("2026-12-06T10:00:00.000Z");
    const clock = () => new Date(at).toISOString();
    const repository = new InMemoryFreelanceCopilotRepository(clock);
    const service = createFreelanceCopilotService({ repository, crypto, now: clock, mailboxes: { open: async () => { throw new Error("no mailbox"); } } });
    const target = pane("pane:flwait001");
    expect(await service.runWaited(owner, target, "usage limit")).toBeNull();
    await service.createBrief(owner, target, { text: "find a React job" });
    await service.startRun(owner, target.id);
    expect((await service.runView(owner, target)).waiting).toBeNull();
    at += 60_000;
    await service.runWaited(owner, target, "the model is at its usage limit");
    const view = await service.runView(owner, target);
    expect(view).toMatchObject({ status: "RUNNING", waiting: "the model is at its usage limit" });
    expect((await service.listEvents(owner, { paneId: target.id, types: ["NOTE"] }))[0]?.message).toBe("Run waiting 30 minutes: the model is at its usage limit");
    at += 60_000;
    expect((await service.nextItem(owner, target, { waitMs: 0 })).done).toBe(false);
    expect((await service.runView(owner, target)).waiting).toBeNull();
  });

  it("tells Nous once when the mailbox stays unreadable 30 minutes, and once when it reads again (stable 9-10/12: 20 h of IMAP timeouts nobody heard)", async () => {
    let at = Date.parse("2026-12-09T06:31:00.000Z");
    let down = true;
    const notice = vi.fn();
    const service = { settingsOf: () => ({ paused: false }), pollMail: async () => { if (down) throw new Error("Failed to establish connection in required time"); return 0; },
      weeklyDigest: async () => undefined, runView: async () => ({ backlog: 0 }), queueHunt: async () => null, closeOrphanBriefs: async () => 0, followUpsDue: async () => [], approvedDue: async () => [] } as never;
    const scheduler = createFreelanceCopilotScheduler({ service, log: { warn: vi.fn() }, notice, now: () => at, store: { listRooms: () => [room], listPanes: () => [pane("pane:flmail001")] },
      hasAgent: async () => false, hasActiveRun: async () => false, startRun: vi.fn(async () => {}), notifyBacklog: vi.fn(async () => {}) });
    for (let tick = 0; tick < 6; tick += 1) { await scheduler.tick(); at += 5 * 60_000; }
    expect(notice).not.toHaveBeenCalled();
    await scheduler.tick(); at += 5 * 60_000; await scheduler.tick();
    expect(notice.mock.calls).toEqual([[owner, "freelance-copilot:mailbox:pane:flmail001",
      "Freelance Copilot (pane:flmail001) has not read its mailbox since 2026-12-09T06:31Z: Failed to establish connection in required time. Client mail waits until it reads again."]]);
    down = false; await scheduler.tick(); await scheduler.tick();
    expect(notice.mock.calls.slice(1)).toEqual([[owner, "freelance-copilot:mailbox:pane:flmail001", "Freelance Copilot (pane:flmail001) reads its mailbox again."]]);
  });
});
