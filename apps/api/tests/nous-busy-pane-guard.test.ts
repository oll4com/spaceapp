import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Pane, Room } from "@space/contracts";
import type { NousToolDeps } from "../src/nous/tool-deps.js";
import { InMemoryControlRepository, InMemoryRoomAgentMonitorRepository } from "@space/db";
import { createRoomAgentMonitor, openOverlapNames } from "../src/room-agent-monitor.js";
import { ADDRESSED_TO_PANE, busyPaneGuard, busyPaneReason, freshPanes, glmCodeGuard, ownWorkPanes, queuedAfterTurn, queuedPromptsReader, type BusyPaneFacts } from "../src/nous/busy-pane-guard.js";

// Operator 28/11 22:16 WIB (nous_msg:347b005c): Finn mid-way through a SEN analysis, Jack and Kate after a quota handover got unrelated briefs queued.
const idle: BusyPaneFacts = { running: false, queued: 0, reports: [], plans: [], tasks: [] };
const NEW = "New task: research the Q4 marketing budget and report.";

describe("busy-pane guard", () => {
  // Goal 5acd171d: 36 hand-offs of 5-6/12 spoke to the busy pane's own work in the second person and opened new panes (73.7M tokens); their openings, cut after the match.
  it("reads a second-person note on the pane's own task, report or needs-decision as addressed to it, but not new work", () => {
    const addressed = (text: string) => ADDRESSED_TO_PANE.test(text.normalize("NFD").replace(/\p{M}/gu, ""));
    for (const text of ["For your current disk2 backup task",
      "For your CURRENT task",
      "Nous: split of your handed-over work",
      "Kimi for Science (goal 6af25723, your task",
      "Your task",
      "Nous answers your needs-decision",
      "Your bills task",
      "Your lumora store task",
      "Answer to your needs-decision",
      "Your needs-decision",
      "New evidence for your alarm task",
      "Your alarm task",
      "Skroutz order check (your own task",
      "Your own task",
      "Answer to your decision on the NERO auto-invoicing task (your own task",
      "Your Unblock question",
      "Your GitHub/CodeTriage task",
      "Your Apify/Stripe work",
      "Note for your own directory task",
      "Decision on your 10845 report",
      "Goal 401b115b option A (your own task",
      "Goal nous_goal:401b115bbcb24a84b231a02e (your own public-repo task",
      "Goal 401b115b, your needs-decision",
      "Update for your task",
      "Decision nous_decision:a43df5fa (your task",
      "An update to your goal nous_goal:6af25723c40b48d0958ad761 task", "Answer to your 01:28 needs-decision"]) expect(addressed(text), text).toBe(true);
    for (const text of ["Goal 6af25723 (operator: find big free AI-token and hosting ",
      "space-queue promote",
      "New example.invalid store task from the operator's mail order nous_m",
      "Fix repeated Nous tool failures after 2026-12-05 13:59Z only",
      "Investigate MONITORING_ALERT ExamplestoreOfferAgentDown on of",
      "Check whether any ExampleStore campaign is APPROVED or SENDIN",
      "Read-only audit for operator request nous_msg:1de46cebc8fc4e",
      "Ανάλαβε την επανεκκίνηση ελέγχου για Telenova (nous_msg:df7a",
      "Ανάληψη του βήματος 3 του πλάνου clipboard:7ZnOYezmkbMi (το ",
      "Ανάλαβε τις εξής μη-κωδικές εργασίες (goal 6af25723 / startu",
      "Ανάλαβε δύο μη-κωδικούς ελέγχους υψηλής προτεραιότητας (ΚΑΜΙ",
      "Code work (Opus, worktree from dev, submit to the dev merge ",
      "Code work (Opus, worktree from dev, dev merge queue, tests r",
      "Implement the following plan. Plan ID: clipboard:pYBMqb_11b-",
      "Code work (Opus): your task is the launcher fix.", "Implement plan clipboard:abcDEF123456; your plan step 2 is next.", "New task, unrelated to your own task: draft the newsletter.",
      "Ανάλαβε: your task is the Telenova check.", "Research the Q4 marketing budget and report to your operator."]) expect(addressed(text), text).toBe(false);
  });
  it("refuses a new task to a pane with an unfinished task, whatever makes it unfinished", () => {
    expect(busyPaneReason({ ...idle, running: true }, NEW)).toBe("its turn is running");
    for (const status of ["STARTED", "PROGRESS", "HEARTBEAT", "BLOCKED", "NEEDS_DECISION", "NEEDS_YOU", "WAITING", "QUESTION"]) {
      expect(busyPaneReason({ ...idle, reports: [{ status, summary: "SEN analysis waits for the OK" }] }, NEW)).toContain("its last report is");
    }
    expect(busyPaneReason({ ...idle, plans: [{ id: "clipboard:abcDEF123456", step: "2. Write it (PENDING)" }] }, NEW)).toBe("plan clipboard:abcDEF123456 has open step 2. Write it (PENDING)");
  });

  it("knows a text naming any message merged into the pane's open request, by full id or first 8 characters, as its own work", async () => {
    const [first, merged] = ["nous_msg:aaaa1111bbbb2222", "nous_msg:cccc3333dddd4444"] as const;
    const request = (entry: object) => ({ key: "request-done:open:r1", text: JSON.stringify({ summary: "x", turnId: "t", openedAt: "2026-12-22T10:00:00.000Z", reportedAt: "2026-12-22T10:00:00.000Z", pane: "pane:own", ...entry }) });
    const own = async (text: string, entry: object) => [...await ownWorkPanes({ plans: { list: async () => [] }, tasks: { list: async () => [] }, listNotes: async () => [request(entry)] } as unknown as NousToolDeps,
      [{ id: "pane:own" }, { id: "pane:other" }] as Pane[], text, { owner: "user:operator" } as never)];
    for (const id of [first, merged, first.slice(0, 17), merged.slice(0, 17)]) expect(await own(`Next step of ${id}.`, { messageId: first, messageIds: [first, merged] }), id).toEqual(["pane:own"]);
    expect(await own(`Next step of ${first}.`, { messageId: first })).toEqual(["pane:own"]);
    expect(await own(`Next step of ${merged}.`, { messageId: first })).toEqual([]);
  });

  // 20/12 Bob: Nous's answer to his open needs-decision 90560 named its id but went to new panes (Hugo, Iris).
  it("queues an answer naming the pane's own open question report id behind its turn", () => {
    const answer = "Απάντηση Nous στα 90560/90524: επιλογή A, το engproj:QkS5Rs9jIgR9 προχωρά.";
    for (const id of ["90560", "90524"]) expect(busyPaneReason({ ...idle, running: true, reports: [{ id, status: "NEEDS_DECISION", summary: "A ή B;" }] }, answer)).toBeNull();
    expect(busyPaneReason({ ...idle, running: true, reports: [{ id: "9056", status: "NEEDS_DECISION", summary: "A ή B;" }] }, answer)).toContain("its turn is running");
    expect(busyPaneReason({ ...idle, running: true, reports: [{ id: "90560", status: "PROGRESS", summary: "x" }] }, answer)).toContain("its turn is running");
  });

  it("lets a finished or fresh pane take new work", () => {
    expect(busyPaneReason(idle, NEW)).toBeNull();
    for (const status of ["DONE", "FAILED", "TURN_END", "TODO"]) expect(busyPaneReason({ ...idle, reports: [{ status, summary: "x" }] }, NEW)).toBeNull();
    expect(busyPaneReason({ ...idle, running: true, reports: [{ status: "DONE", summary: "48fdd34408 deployed" }] }, "Commit 48fdd34408: revert it.")).toContain("its turn is running");
  });

  it("lets through a follow-up naming a commit or queue ticket the pane's own reports name, so no stray pane opens for it (7/12 Andy, Cody)", () => {
    const andy: BusyPaneFacts = { ...idle, running: true, reports: [{ status: "WAITING", summary: "Goal 401b115b: groq cap spent; probing until reset, then dev queue submit of 48fdd34408" }] };
    const cody: BusyPaneFacts = { ...idle, running: true, reports: [{ status: "TURN_END", summary: "The change is committed as 48fdd34408 but not submitted yet (q-20261206-215835-2c78)." }] };
    const text = "Goal nous_goal:401b115 / commit 48fdd34408 is superseded by 3d19d6c272: do not submit it, stop the probe loop.";
    expect(busyPaneReason(andy, text)).toBeNull();
    expect(busyPaneReason(cody, text)).toBeNull();
    expect(busyPaneReason(cody, "Ticket q-20261206-215835-2c78 conflicted: merge dev.")).toBeNull();
    expect(busyPaneReason(andy, "Commit 48fdd34 stays local.")).toBeNull();
    expect(busyPaneReason(andy, "Review commit 9abc1234def and report.")).toContain("its turn is running");
    expect(busyPaneReason(andy, NEW)).toContain("its turn is running");
  });

  it("lets through a text naming a task id the pane's open report names (7/12 03:03Z Leo, stray Cody)", () => {
    const leo: BusyPaneFacts = { ...idle, running: true, reports: [{ status: "BLOCKED", summary: "Fiverr weekly report (task:_tPzHwtkftrV, Mon 7/12) cannot run in this pane" }] };
    expect(busyPaneReason(leo, "Nous: the Fiverr weekly report you reported blocked (task _tPzHwtkftrV, Mon 7/12) is NOT yours: drop it.")).toBeNull();
    expect(busyPaneReason(leo, "Run task:_tPzHwtkftrVX now.")).toContain("its turn is running");
    expect(busyPaneReason({ ...leo, reports: [{ status: "DONE", summary: "task:_tPzHwtkftrV done" }] }, "task _tPzHwtkftrV again")).toContain("its turn is running");
  });

  it("lets through a follow-up naming the pane's own plan or task, and a bare continue after a quota reset", () => {
    const busy: BusyPaneFacts = { ...idle, running: true, reports: [{ status: "PROGRESS", summary: "step 2", planId: "clipboard:abcDEF123456" }], tasks: [{ id: "task:sen00001" }] };
    expect(busyPaneReason(busy, "Plan clipboard:abcDEF123456: also cover step 3.")).toBeNull();
    expect(busyPaneReason(busy, "For abcDEF123456 add the chart.")).toBeNull();
    expect(busyPaneReason(busy, "Task task:sen00001: use the new price.")).toBeNull();
    expect(busyPaneReason(busy, "continue")).toBeNull();
    expect(busyPaneReason(busy, "Continue from your last step: the quota reset.")).toBeNull();
    // Unsure is a refusal: another plan's id, or a brief that only starts with "continue".
    expect(busyPaneReason(busy, "Plan clipboard:zzzZZZ999999: start it.")).not.toBeNull();
    expect(busyPaneReason(busy, `Continue with a new task:\n${NEW}`)).not.toBeNull();
  });

  // Operator 5/12 (Kate refused plan clipboard:DoAIw4vesYt7 step 2, her own plan): its own plan or task queues after the queued prompt; other work is still held.
  it("queues its own plan or task behind a queued prompt, and holds other work", () => {
    const queued = queuedAfterTurn([
      { status: "SCHEDULED", condition: "AFTER_TURN", command: { actions: [{ kind: "pane", operation: "prompt", target: { paneIds: ["pane:jack0001"] } }] } },
      { status: "COMPLETED", condition: "AFTER_TURN", command: { actions: [{ kind: "pane", operation: "prompt", target: { paneIds: ["pane:kate0001"] } }] } },
      { status: "SCHEDULED", condition: "AFTER_TURN", command: { actions: [{ kind: "configure", target: { paneIds: ["pane:kate0001"] } }] } },
    ]);
    expect([...queued]).toEqual([["pane:jack0001", 1]]);
    expect(busyPaneReason({ ...idle, queued: 1, tasks: [{ id: "task:own00001" }] }, "Task task:own00001: next step.")).toBeNull();
    expect(busyPaneReason({ ...idle, queued: 1, plans: [{ id: "clipboard:DoAIw4vesYt7", step: "2. Build (PENDING)" }] }, "Plan clipboard:DoAIw4vesYt7 step 2: go.")).toBeNull();
    expect(busyPaneReason({ ...idle, queued: 1, tasks: [{ id: "task:own00001" }] }, NEW)).toBe("1 prompt already queued for after its turn");
    expect(queuedAfterTurn("not a list").size).toBe(0);
  });

  it("recognizes Alex/Cody's Greek same-task continuation only with its whole current identifier", () => {
    const taskKey = "native:cli:codex:default:01a2417b-4123-7d90-b8ce-9a47a59dfffe";
    const busy = { ...idle, running: true, taskKey };
    expect(busyPaneReason(busy, "Νέα εργασία: συμπλήρωση του pending-request audit.")).toContain(taskKey);
    const text = `Συνέχεια ΜΟΝΟ του τρέχοντος task ${taskKey}: πρόσθεσε τα ευρήματα του ίδιου pending-request audit.`;
    expect(busyPaneReason(busy, text)).toBeNull();
    expect(busyPaneReason(busy, text.normalize("NFD"))).toBeNull();
    expect(busyPaneReason(busy, `Continue your current task ${taskKey}: add the audit findings.`)).toBeNull();
    for (const refused of [
      text.replace(taskKey, "native:cli:codex:default:another-task"),
      text.replace(taskKey, taskKey + "-other"),
      `Νέο άσχετο task: ${taskKey}. ${NEW}`,
      `Συνέχεια νέου task ${taskKey}: ${NEW}`,
      `Μην συνεχίσεις το τρέχον task ${taskKey}: ${NEW}`
    ]) expect(busyPaneReason(busy, refused)).not.toBeNull();
    // Operator 5/12: a follow-up naming its own task id queues behind the queued prompt; a bare "continue" does not.
    expect(busyPaneReason({ ...busy, queued: 1 }, text)).toBeNull();
    expect(busyPaneReason({ ...busy, queued: 1 }, "continue")).toContain("1 prompt already queued for after its turn");
    expect(busyPaneReason({ ...busy, queued: 1 }, NEW)).toContain("1 prompt already queued for after its turn");
  });

  // REV1128-018: room:7cfQcniiVWiI held 93 schedules (147 KB); the room tool's 40,000-character answer did not parse, so none read as queued.
  it("counts a queued prompt in a room with a long schedule history", async () => {
    const records = new InMemoryControlRepository();
    const row = (key: string, value: unknown) => records.write({ kind: "schedule", actorId: "user:op", key, roomId: "room:big", version: 0, value } as never, 0);
    for (let i = 0; i < 100; i += 1) await row(`control_schedule:old${i}`, { status: "COMPLETED", condition: "AFTER_TURN", note: "x".repeat(2_000) });
    await row("control_schedule:jack", { status: "SCHEDULED", condition: "AFTER_TURN", command: { actions: [{ kind: "pane", operation: "prompt", target: { paneIds: ["pane:jack0001"] } }] } });
    expect([...await queuedPromptsReader(records)("user:op", "room:big")]).toEqual([["pane:jack0001", 1]]);
    expect((await queuedPromptsReader(records)("user:other", "room:big")).size).toBe(0);
  });

  it("lets through Nous's answer to an open room-monitor OVERLAP notice naming the pane, and nothing else (30/11 09:40 WIB)", async () => {
    // Bruno/Oscar and Bruno/Max were refused the overlap notice, so it stayed open and repeated.
    const overlaps = [{ title: "Max and Oscar change the same files", paneIds: ["pane:oscar001", "pane:max00001"], files: ["apps/api/src/nous/tools.ts"],
      detail: "Shared files: apps/api/src/nous/tools.ts. Worktrees: wt-oscar-1 (fix/oscar-checks), wt-max-2 (dev). Tickets: Max q-20261130-021528-ed88 QUEUED." }];
    const panes = [{ id: "pane:oscar001" }, { id: "pane:max00001" }] as Pane[];
    const monitor = createRoomAgentMonitor({ repository: new InMemoryRoomAgentMonitorRepository(), listRooms: async () => [{ id: "room:bruno", name: "Bruno", kind: "WORKSPACE", archivedAt: null } as Room],
      readActivity: async () => ({ data: panes, details: {} }), readOverlaps: async () => overlaps });
    monitor.start(3_600_000);
    try {
      await monitor.scanRoom("room:bruno");
      expect(openOverlapNames("pane:oscar001")).toEqual(["apps/api/src/nous/tools.ts", "q-20261130-021528-ed88"]);
      expect(openOverlapNames("pane:other01")).toEqual([]);
      const busy: BusyPaneFacts = { ...idle, running: true, overlap: openOverlapNames("pane:oscar001") };
      expect(busyPaneReason(busy, "Overlap notice: you own apps/api/src/nous/tools.ts; Max yields, runs git merge dev and submits after you.")).toBeNull();
      expect(busyPaneReason(busy, "Overlap with Max's q-20261130-021528-ed88: submit first, then Max merges dev.")).toBeNull();
      // A brief naming only the base branch, or nothing of the notice, stays refused.
      expect(busyPaneReason(busy, `Run git merge dev, then: ${NEW}`)).toBe("its turn is running");
      expect(busyPaneReason(busy, NEW)).toBe("its turn is running");
    } finally { monitor.stop(); }
    expect(openOverlapNames("pane:oscar001")).toEqual([]);
  });

  // REV1130-002: the main checkout's worktree is "space", so /opt/spaceapp, space_open_panes or "workspace" let any brief through.
  it("bypasses only for whole file paths and ticket ids of the notice, never worktree or branch names", async () => {
    const overlaps = [{ title: "Max and Oscar change the same files", paneIds: ["pane:oscar001", "pane:max00001"], files: ["apps/api/src/nous/tools.ts"],
      detail: "Shared files: apps/api/src/nous/tools.ts. Worktrees: space (main), wt-max-2 (fix/max). Tickets: Max q-20261130-021528-ed88 QUEUED." }];
    const monitor = createRoomAgentMonitor({ repository: new InMemoryRoomAgentMonitorRepository(), listRooms: async () => [{ id: "room:bruno", name: "Bruno", kind: "WORKSPACE", archivedAt: null } as Room],
      readActivity: async () => ({ data: [{ id: "pane:oscar001" }] as Pane[], details: {} }), readOverlaps: async () => overlaps });
    monitor.start(3_600_000);
    try {
      await monitor.scanRoom("room:bruno");
      const busy: BusyPaneFacts = { ...idle, running: true, overlap: openOverlapNames("pane:oscar001") };
      for (const text of ["New task: read /opt/spaceapp/docs/x.md and report.", "New task: open a workspace with space_open_panes.", "Use wt-max-2 for this: " + NEW,
        "New task: edit apps/api/src/nous/tools.tsx instead.", "New task: check q-20261130-021528-ed88x."]) expect(busyPaneReason(busy, text)).toBe("its turn is running");
      expect(busyPaneReason(busy, "Overlap: you own /opt/spaceapp/apps/api/src/nous/tools.ts; Max yields.")).toBeNull();
      expect(busyPaneReason(busy, "Max's ticket (q-20261130-021528-ed88) merges first.")).toBeNull();
    } finally { monitor.stop(); }
  });
});

// 11/12 Emma (Alex): a 09:39 needs-decision on her finished first task, a 10:31 turn end idle at her prompt; her own approved task was refused twice and no pane could take it.
describe("busy-pane guard: an idle pane's old work report", () => {
  const emma = { id: "pane:emma0001", roomId: "room:alex0001", paneName: "Emma", mode: "TERMINAL" } as Pane;
  const decision = { status: "NEEDS_DECISION", at: "2026-12-11T09:39:00.000Z", summary: "First task done; keep or drop the old snapshot?" };
  const own = "Your own task, operator-approved disk move: move the backups to the new volume and report.";
  const ctx = { owner: "user:op", turnId: "nous_turn:emma", callId: "c1", traceId: "t1" } as never;
  const guard = (newest: object, text: string, state = "IDLE") => busyPaneGuard({ inspectPane: async () => ({ state }), plans: { list: async () => [] }, tasks: { list: async () => [] },
    paneLastWorkReport: async () => decision, paneLastReport: async () => newest } as unknown as NousToolDeps, [emma], text, ctx, emma.roomId);
  // Her needs-decision is 21 min old here, short of the 30 min settle (workOpen).
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-11T10:00:00.000Z") }); });
  afterEach(() => { vi.useRealTimers(); });

  it("does not hold the pane on a work report older than its newest turn end, done or failed report", async () => {
    for (const status of ["TURN_END", "DONE", "FAILED"]) expect(await guard({ status, at: "2026-12-11T10:31:00.000Z", summary: "idle" }, own), status).toBeNull();
    expect(await guard({ status: "TURN_END", at: "2026-12-11T10:31:00.000Z", summary: "idle" }, NEW)).toBeNull();
    // The work report is still the newest: held.
    expect((await guard(decision, NEW))?.held).toEqual([emma]);
    // A mid-task report stays open past its turn's end.
    const progress = { ...decision, status: "PROGRESS", summary: "Half of the move is done." };
    const mid = busyPaneGuard({ inspectPane: async () => ({ state: "IDLE" }), plans: { list: async () => [] }, tasks: { list: async () => [] },
      paneLastWorkReport: async () => progress, paneLastReport: async () => ({ status: "TURN_END", at: "2026-12-11T10:31:00.000Z", summary: "idle" }) } as unknown as NousToolDeps, [emma], NEW, ctx, emma.roomId);
    expect((await mid)?.held).toEqual([emma]);
  });

  it("never refuses the pane's own task to it while it is idle, only while it runs or has a prompt queued", async () => {
    const open = { ...idle, reports: [decision] };
    expect(busyPaneReason(open, own)).toBeNull();
    expect(busyPaneReason(open, NEW)).toContain("its last report is needs-decision");
    expect(busyPaneReason(open, "Continue with a new task: research the Q4 marketing budget.")).toContain("its last report is needs-decision");
    // Operator 17/12: its own work queues behind its turn or prompt; only other work is held.
    expect(busyPaneReason({ ...open, running: true }, own)).toBeNull();
    expect(busyPaneReason({ ...open, queued: 1 }, own)).toBeNull();
    expect((await guard(decision, NEW, "RUNNING"))?.held).toEqual([emma]);
  });
});

// engproj:1TJyjBe5pIXp: the board read idle panes done (closeout tick, workOpen) while the guard still refused sends to them.
describe("busy-pane guard: an open report the closeout tick reads settled", () => {
  const pane = { id: "pane:kate0001", roomId: "room:alex0001", paneName: "Kate", mode: "TERMINAL" } as Pane;
  const ctx = { owner: "user:op", turnId: "nous_turn:kate", callId: "c1", traceId: "t1" } as never;
  const turnEnd = { status: "TURN_END", source: "AUTO", at: "2026-12-11T10:04:00.000Z", summary: "idle" };
  const guard = (work: object, newest: object, nowIso: string, state = "IDLE") => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(nowIso) });
    return busyPaneGuard({ inspectPane: async () => ({ state }), plans: { list: async () => [] }, tasks: { list: async () => [] },
      paneLastWorkReport: async () => work, paneLastReport: async () => newest } as unknown as NousToolDeps, [pane], NEW, ctx, pane.roomId);
  };
  afterEach(() => { vi.useRealTimers(); });

  it("drops a blocked or started report settled 30 min after its turn end, holds a fresh one and a running pane", async () => {
    const blocked = { status: "BLOCKED", at: "2026-12-11T10:00:00.000Z", summary: "Waiting on the build." };
    expect(await guard(blocked, turnEnd, "2026-12-11T10:35:00.000Z")).toBeNull();
    expect((await guard(blocked, turnEnd, "2026-12-11T10:09:00.000Z"))?.held).toEqual([pane]);
    expect(await guard({ ...blocked, status: "STARTED" }, turnEnd, "2026-12-11T10:35:00.000Z")).toBeNull();
    expect((await guard(blocked, turnEnd, "2026-12-11T10:35:00.000Z", "RUNNING"))?.text).toContain("its turn is running");
  });

  describe("operator 22/12 Finn: an idle pane whose turn ended after its own started report", () => {
    const started = { status: "STARTED", at: "2026-12-11T10:00:00.000Z", summary: "Close/save guard: typed reason." };
    const answer = "Yes: once Jack's tickets (1f0f, e4e0, ce26) are deployed, go on without Cody's.";
    const send = (text: string, { work = started as object, newest = turnEnd as object, state = "IDLE", deps = {} } = {}) => {
      vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-11T10:09:00.000Z") });
      return busyPaneGuard({ inspectPane: async () => ({ state }), plans: { list: async () => [] }, tasks: { list: async () => [] }, queuedPrompts: async () => new Map(),
        paneLastWorkReport: async () => work, paneLastReport: async () => newest, ...deps } as unknown as NousToolDeps, [pane], text, ctx, pane.roomId);
    };
    it.each([answer, "Yes, after q-20261222-150239-1f0f.", "Yes, after commit 943378144f.", "Yes, as on DestockPlus."])("takes: %s", async (text) => {
      expect(await send(text)).toBeNull();
      expect(await send(text, { work: { ...started, status: "PROGRESS" } })).toBeNull();
    });
    it.each([NEW, "Νέα εργασία: έλεγξε το DestockPlus.", "Go on with clipboard:other0000.", "Yes, after engproj:YH3A1y1PRUpV.", "Run task:other00001 now."])("holds declared or other work: %s", async (text) => {
      expect((await send(text))?.held).toEqual([pane]);
    });
    const plan = { id: "clipboard:own000001", paneId: pane.id, type: "PLAN", steps: [{ order: 1, title: "Build", status: "PENDING" }] };
    it.each(Object.entries({
      running: { state: "RUNNING" }, unknown: { state: "UNKNOWN" }, "no turn end": { newest: started }, "older turn end": { newest: { ...turnEnd, at: "2026-12-11T09:59:00.000Z" } }, heartbeat: { newest: { ...started, status: "HEARTBEAT", at: "2026-12-11T10:05:00.000Z" } },
      blocked: { work: { ...started, status: "BLOCKED" } }, "needs you": { work: { ...started, status: "NEEDS_YOU" }, newest: { ...started, status: "NEEDS_YOU" } },
      queued: { deps: { queuedPrompts: async () => new Map([[pane.id, 1]]) } }, plan: { deps: { plans: { list: async () => [plan] } } },
      "no queue reader": { deps: { queuedPrompts: undefined } }, "unread queue": { deps: { queuedPrompts: async () => { throw new Error("down"); } } }, "unread plans": { deps: { plans: { list: async () => { throw new Error("down"); } } } }
    }))("holds the same answer: %s", async (_name, held) => {
      expect((await send(answer, held))?.held).toEqual([pane]);
    });
  });

  it("14/12 DestockPlus: a running pane takes a text naming the plan of its settled work report as its own, never a new pane", async () => {
    const waiting = { status: "WAITING", at: "2026-12-11T10:00:00.000Z", summary: "Form filled, only the image code is left.", planId: "clipboard:-VCYK0c2heK9" };
    const send = (work: object) => { vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-11T10:35:00.000Z") });
      return busyPaneGuard({ inspectPane: async () => ({ state: "RUNNING" }), plans: { list: async () => [] }, tasks: { list: async () => [] },
        paneLastWorkReport: async () => work, paneLastReport: async () => turnEnd } as unknown as NousToolDeps, [pane],
        "Plan clipboard:-VCYK0c2heK9, DestockPlus: run the text solver on the form and open the account.", ctx, pane.roomId); };
    expect(await send(waiting)).toBeNull();
    // Another plan's settled report does not make this work its own.
    expect((await send({ ...waiting, planId: "clipboard:other0000" }))?.held).toEqual([pane]);
  });

  it("operator 22/12: a pane that waits on a deploy takes other work at once; a wait that asks the operator, a running turn or another open report holds it", async () => {
    const waiting = { status: "WAITING", source: "AGENT", at: "2026-12-11T10:00:00.000Z", summary: "q-1 is in the queue, waits for its deploy." };
    expect(await guard(waiting, waiting, "2026-12-11T10:01:00.000Z")).toBeNull();
    expect((await guard({ ...waiting, needs: "A or B?" }, waiting, "2026-12-11T10:01:00.000Z"))?.held).toEqual([pane]);
    expect((await guard(waiting, waiting, "2026-12-11T10:01:00.000Z", "RUNNING"))?.held).toEqual([pane]);
    expect((await guard({ ...waiting, status: "PROGRESS" }, waiting, "2026-12-11T10:01:00.000Z"))?.held).toEqual([pane]);
  });

  it("keeps holding on needs-you and question reports however old", async () => {
    for (const status of ["NEEDS_YOU", "QUESTION"]) {
      const ask = { status, source: "AGENT", at: "2026-12-11T06:00:00.000Z", summary: "Which volume?" };
      expect((await guard(ask, ask, "2026-12-11T10:35:00.000Z"))?.held, status).toEqual([pane]);
    }
  });
});

describe("glmCodeGuard (CODE_MODEL_RULE)", () => {
  const glm = { id: "pane:glm", title: "GLM", type: "opencode", modelId: "zai/glm-5" } as unknown as Pane;
  const held = (text: string) => glmCodeGuard([glm], text) !== null;
  it.each(["space-queue promote", "space-queue status q-20261208-125812-b15b", "Check the AWS Bedrock quota for Claude Opus and Sonnet",
    "Compare GPT-6 Astra with astra pricing", "Enter the MFA code from mail", "Fill the one-time code", "Type the verification code"])("passes non-code work: %s", (text) => {
    expect(held(text)).toBe(false);
  });
  it.each(["space-queue submit --worktree /tmp/wt", "Create a worktree from dev", "Fix the login bug", "Patch and build the APK",
    "Run the merge queue", "Engineer Copilot project", "Write the code change", "Review the code"])("holds code work: %s", (text) => {
    expect(held(text)).toBe(true);
  });
  const browser = "Non-code task: sign in to GitHub with the stored sign-in recipe, open the form, fill it from the repository README (notes.md) "
    + "with the source code link and the last commit, then save a screenshot of the build page.";
  it("passes marked browser work that names code nouns", () => {
    expect(held(browser.replace(/^Non-code task: /, ""))).toBe(true);
    expect(held(browser)).toBe(false);
  });
  it.each(["Non-code task: git push the branch", "Non-code task: create a worktree", "Non-code task: npm run build", "Non-code task: make the code change"])("holds marked code work: %s", (text) => {
    expect(held(text)).toBe(true);
  });
});

describe("busy-pane guard: a continuation naming the busy pane's topic (14/12 DestockPlus)", () => {
  const hugo = { ...idle, running: true, reports: [{ status: "NEEDS_DECISION", summary: "DestockPlus: δεν ανοίγει browser, το δωμάτιο έχει 16/16 panes" }],
    topic: "DestockPlus: δεν ανοίγει browser, το δωμάτιο έχει 16/16 panes" };
  it("is its own work, so it queues behind the pane instead of opening a new one", () => {
    expect(busyPaneReason(hugo, "Άδειασε μία θέση στο Felix. Άνοιξε τώρα τον browser και συνέχισε το DestockPlus όπως είχε οριστεί.")).toBeNull();
    expect(busyPaneReason(hugo, "Continue the destockplus sign-up and stop at the CAPTCHA.")).toBeNull();
  });
  it("holds another project or declared new work; more work on its own site queues behind it (operator 17/12)", () => {
    expect(busyPaneReason(hugo, "Ανέβασε 2 αγγελίες στο DestockPlus.")).toBeNull();
    expect(busyPaneReason(hugo, "Συνέχισε τον έλεγχο του aggelies247.")).toContain("its turn is running");
    expect(busyPaneReason(hugo, "Νέο task: συνέχισε το DestockPlus από την αρχή.")).toContain("its turn is running");
  });
});

it("14/12 07:27Z: two hand-offs at once each take only the pane they opened (Kate's text also reached Max, opened for Bob)", async () => {
  const panes: Pane[] = [];
  const open = async () => { await new Promise((resolve) => setTimeout(resolve, 5)); const id = `pane:new${panes.length + 1}`; panes.push({ id, isClosed: false } as Pane); return { ok: true, display: "", result: "", paneIds: [id] }; };
  const held = [{ id: "pane:kate", terminalRuntimeId: "cli:claude" } as Pane];
  const [a, b] = await Promise.all([freshPanes(held, open, async () => [...panes]), freshPanes(held, open, async () => [...panes])]);
  expect([a.opened.map((pane) => pane.id), b.opened.map((pane) => pane.id)]).toEqual([["pane:new1"], ["pane:new2"]]);
});

it("19/12 engproj:cwW5JLrLpk73: a hand-off takes only the panes its own open returned, never a pane another sender opened meanwhile", async () => {
  const panes = [{ id: "pane:other", isClosed: false } as Pane];
  const open = async () => { panes.push({ id: "pane:mine", isClosed: false } as Pane, { id: "pane:alsoOther", isClosed: false } as Pane); return { ok: true, display: "", result: "", paneIds: ["pane:mine"] }; };
  const fresh = await freshPanes([{ id: "pane:kate", terminalRuntimeId: "cli:claude" } as Pane], open, async () => [...panes]);
  expect(fresh.opened.map((pane) => pane.id)).toEqual(["pane:mine"]);
  // An open that returns no ids hands nothing on rather than guessing from the room.
  expect(await freshPanes([{ id: "pane:kate", terminalRuntimeId: "cli:claude" } as Pane], async () => ({ ok: true, display: "", result: "" }), async () => [...panes]))
    .toEqual({ opened: [], note: " No new pane opened for it (claude: the open returned no pane ids)." });
});

it("14/12 07:13Z: the Engineer worker's own project id is its own work, not a new pane's", async () => {
  const andy = { id: "pane:andy0014", roomId: "room:eng", paneName: "Andy", mode: "TERMINAL", terminalRuntimeId: "cli:claude", isClosed: false, engineerCopilotMetadata: { role: "WORKER", version: 1, projectId: "engproj:zkg550pR0x-r" } } as unknown as Pane;
  const deps = { inspectPane: async () => ({ state: "RUNNING" }), plans: { list: async () => [] }, tasks: { list: async () => [] },
    paneLastWorkReport: async () => ({ status: "NEEDS_YOU", at: new Date().toISOString(), summary: "Πάτησε «Check for updates»" }) } as unknown as NousToolDeps;
  const ctx = { owner: "user:o", turnId: "t" } as never;
  expect(await busyPaneGuard(deps, [andy], "Για το engproj:zkg550pR0x-r: το update έγινε· κλείσε το project ως ολοκληρωμένο.", ctx, "room:eng")).toBeNull();
  expect(await busyPaneGuard(deps, [andy], NEW, ctx, "room:eng")).not.toBeNull();
});

// Operator 17/12 («ο κανόνας της 05/12 αφορούσε μόνο άλλη δουλειά»): 02:51-02:52Z three notes on Kate's and Andy's own work opened Cody and Zoe beside them.
it("queues an answer, rule change or follow-up on a busy pane's own project behind its turn, and holds other work (17/12 Kate, Cody, Zoe)", () => {
  const kate = { ...idle, running: true, topic: "OVH EXAMPLECO: κάρτα ••0000 Pending confirmation. Ποιο LinkedIn URL δίνουμε για το Nous στον Alex Example; Draft έτοιμο" };
  for (const text of ["Απάντηση στο ερώτημά σου για το LinkedIn URL: δεν δίνουμε προσωπικό LinkedIn.", "Απάντηση στο ερώτημα για το Defender: επιλογή Α, κράτα το ως έχει.",
    "Αλλαγή κανόνα από τον χειριστή (nous_msg:71b409654ab64d368d319483), για τη δουλειά OVH που έχεις: πληρωμή μόνο μετά από needs-decision."]) expect(busyPaneReason(kate, text)).toBeNull();
  for (const text of ["Implement the following plan. Plan ID: clipboard:7ZnOYezmkbMi.", "Νέα εργασία: έλεγξε το Honeycomb.", "Πλάνο clipboard:SzUQxpr8eu8z, Honeycomb Pro500: κάνε reset.",
    "Συνέχισε τον έλεγχο του aggelies247.", "Διερεύνησε το εύρημα (task 3-xN0995qjcx).", "space-queue promote"]) expect(busyPaneReason(kate, text)).toContain("its turn is running");
});

it("engproj:cwW5JLrLpk73: through the room tools, a busy pane's new work reaches only the pane its open returned, not one opened beside it", async () => {
  const { createScenario } = await import("./support/nous-scenario.js");
  const world = await createScenario({ rooms: [{ name: "Main", panes: [{ name: "Andy", state: "RUNNING" }] }] });
  try {
    const andy = await world.pane("Main", "Andy");
    const create = world.store.createPane.bind(world.store);
    // Another sender opens Zed in the same room while this hand-off opens its own pane.
    world.store.createPane = (async (input: Parameters<typeof create>[0]) => { const made = await create(input), zed = await create({ ...input, title: "Zed", paneName: "Zed" } as never);
      world.host.set(zed.id, { state: "IDLE", sessionId: `cli_session:${zed.id.slice(5)}`, prompts: [], quota: false }); return made; }) as typeof create;
    world.script({ calls: [{ name: "space_send_to_pane", args: { room: "Main", panes: ["Andy"], text: "New task: write the release notes for 0.2.6.", newWork: true } }], text: "Sent." });
    await world.say("Write the release notes for 0.2.6.");
    const panes = await world.store.listPanes(andy.roomId, true), zed = panes.find((pane) => pane.paneName === "Zed")!, mine = panes.find((pane) => pane.paneName?.startsWith("New"))!;
    expect(world.host.get(mine.id)?.prompts.join("\n")).toContain("release notes");
    expect(world.host.get(zed.id)?.prompts ?? []).toEqual([]);
    expect(world.host.get(andy.id)?.prompts ?? []).toEqual([]);
  } finally { await world.close(); }
});
