import { describe, expect, it, vi } from "vitest";
import type { Pane, Room, SpaceNotification } from "@space/contracts";
import type { PaneReport } from "@space/db";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";
import { closeoutSkipReason, questionOpen } from "../src/nous/standing-orders.js";
import { NOUS_SAVE_REQUEST, NOUS_SAVE_RETRY_TEXT, staleAutoQuestion } from "../src/nous/save-request.js";
import type { BoardPaneInput } from "../src/nous/pane-board.js";

/**
 * Daily Nous errors 30/11 (Cody 09:55Z / 10:19Z, Max 10:11Z / 10:13Z):
 * 1) A transient AUTO QUESTION ("Needs input") outlived its CLI prompt after the pane returned IDLE, trapping it in
 *    space_send_to_pane ("last report is question"), busyPaneGuard, and closeoutSkipReason ("awaits-operator").
 * 2) Answering that IDLE pane with empty Enter (space_answer_pane { answer: "" }) missed PANE_READY_GATE (IDLE absent),
 *    recording an unrefused tool failure (failed:1, refused:0) and telling Nous to send_to_pane instead.
 */

const owner = "user:operator";
const room = { id: "room:upg0001", name: "Nous Upgrades", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null, order: 1 } as unknown as Room;
const cody = { id: "pane:cody0001", roomId: room.id, paneName: "Cody", title: "Cody", mode: "TERMINAL", terminalRuntimeId: "cli:claude", isClosed: false } as unknown as Pane;
const ctx = { owner, turnId: "nous_turn:t1", callId: "toolu_1", traceId: "trace:1" };
const now = Date.parse("2026-11-30T10:20:00.000Z");
const autoQuestion: PaneReport = {
  id: "report:q1", roomId: room.id, paneId: cody.id, at: "2026-11-30T09:47:23.696Z",
  source: "AUTO", status: "QUESTION", summary: "Needs input", body: "Needs input",
  planId: null, step: null, percent: null, ticket: null, next: null, needs: null
};

function makeTools(overrides: Partial<NousToolDeps> = {}) {
  const deps: NousToolDeps = {
    world: async () => "world",
    rooms: async () => [room],
    listPanes: async () => [cody],
    inspectPane: async () => ({ text: "", state: "IDLE", sessionId: "cli_session:1", tasks: [] } as never),
    roomTool: vi.fn(async (name: string) => ({ ok: true, display: `ran ${name}`, result: `ran ${name}` })),
    plans: { list: async () => [], get: async () => null, update: vi.fn() as never },
    tasks: { list: async () => [], add: vi.fn() as never, update: vi.fn() as never, rebind: vi.fn() as never },
    clipboard: { list: async () => [], save: vi.fn() as never, complete: vi.fn() as never, remove: vi.fn(async () => {}) },
    memory: null,
    notifications: { list: async () => [], resolve: async () => true },
    releaseTrain: vi.fn(async () => ""),
    setNote: vi.fn(async () => {}),
    ask: vi.fn() as never,
    withdraw: vi.fn(async () => false),
    allowances: async () => ({ promote: false, warm: false }),
    answerPrompt: vi.fn(async () => ({})),
    paneNotices: {} as never,
    ...overrides
  };
  return createNousTools(deps);
}

describe("Daily Nous errors 30/11: stale AUTO QUESTION & empty-Enter on IDLE pane", () => {
  it("staleAutoQuestion clears only AUTO waiting reports when live state is provably not waiting", () => {
    expect(staleAutoQuestion(autoQuestion, "IDLE")).toBe(true);
    expect(staleAutoQuestion(autoQuestion, "RUNNING")).toBe(true);
    expect(staleAutoQuestion(autoQuestion, "EXITED")).toBe(true);
    expect(staleAutoQuestion(autoQuestion, "idle")).toBe(true);
    expect(staleAutoQuestion(autoQuestion, "done")).toBe(true);
    expect(staleAutoQuestion(autoQuestion, "working")).toBe(true);
    expect(staleAutoQuestion(autoQuestion, "WAITING_FOR_INPUT")).toBe(false);
    expect(staleAutoQuestion(autoQuestion, "waiting")).toBe(false);
    expect(staleAutoQuestion(autoQuestion, "UNKNOWN")).toBe(false);
    expect(staleAutoQuestion(autoQuestion, null)).toBe(false);
    expect(staleAutoQuestion({ source: "AGENT", status: "QUESTION" }, "IDLE")).toBe(false);
    expect(staleAutoQuestion({ source: "AUTO", status: "NEEDS_DECISION" }, "RUNNING")).toBe(true);
    expect(staleAutoQuestion({ source: "AUTO", status: "BLOCKED" }, "IDLE")).toBe(true);
    expect(staleAutoQuestion({ source: "AUTO", status: "NEEDS_DECISION" }, "WAITING_FOR_INPUT")).toBe(false);
    expect(staleAutoQuestion({ source: "AGENT", status: "NEEDS_DECISION" }, "IDLE")).toBe(false);
    expect(staleAutoQuestion({ source: "AUTO", status: "PROGRESS" }, "IDLE")).toBe(false);
  });

  it("space_answer_pane with empty Enter on an IDLE pane is a refusal, not an unrefused failure", async () => {
    const roomTool = vi.fn(async () => ({
      ok: false,
      display: "Cody is not waiting for an answer",
      result: "Cody is not waiting for an answer (state IDLE). It is at an empty prompt: send the answer as its next prompt (send_to_pane) instead.",
      holdCode: "PANE_NOT_READY", paneState: "IDLE"
    }));
    const answered = await makeTools({ roomTool }).execute("space_answer_pane", { room: room.name, pane: "Cody", answer: "" }, ctx);
    expect(answered).toMatchObject({ ok: false, refused: true });
    expect(answered.result).toContain("(state IDLE); its prompt is already gone, so nothing was typed.");
    expect(answered.result).not.toContain("send the answer as its next prompt");
  });

  it("space_send_to_pane sends to an IDLE pane whose only report is a stale AUTO QUESTION", async () => {
    const roomTool = vi.fn(async () => ({ ok: true, display: "Sent", result: "{\"status\":\"COMPLETED\"}" }));
    const sent = await makeTools({
      roomTool,
      paneLastReport: async () => autoQuestion,
      paneLastWorkReport: async () => null,
      paneNeeds: async () => []
    }).execute("space_send_to_pane", { room: room.name, panes: ["Cody"], text: "Build and verify Nous Cloud 0.1.20" }, ctx);
    expect(sent.ok).toBe(true);
    expect(roomTool).toHaveBeenCalledWith("send_to_pane", expect.objectContaining({ panes: [cody.id] }), expect.anything());
  });

  it("space_send_to_pane still holds an AUTO QUESTION pane when WAITING_FOR_INPUT, UNKNOWN, or backed by an open card or AGENT work", async () => {
    const roomTool = vi.fn(async () => ({ ok: true, display: "Sent", result: "{\"status\":\"COMPLETED\"}" }));
    const waiting = await makeTools({
      roomTool,
      inspectPane: async () => ({ text: "Proceed? [1. Yes | 2. No]", state: "WAITING_FOR_INPUT", sessionId: "cli_session:1", tasks: [] } as never),
      paneLastReport: async () => autoQuestion,
      paneNeeds: async () => []
    }).execute("space_send_to_pane", { room: room.name, panes: ["Cody"], text: "Build 0.1.20" }, ctx);
    expect(waiting).toMatchObject({ ok: false, refused: true, display: "Not sent: its question is open" });

    const unknown = await makeTools({
      roomTool,
      inspectPane: async () => ({ text: "", state: "UNKNOWN", sessionId: "cli_session:1", tasks: [] } as never),
      paneLastReport: async () => autoQuestion,
      paneNeeds: async () => []
    }).execute("space_send_to_pane", { room: room.name, panes: ["Cody"], text: "Build 0.1.20" }, ctx);
    expect(unknown).toMatchObject({ ok: false, refused: true, display: "Not sent: its question is open" });

    const openCard = { id: "notification:n1", source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION", status: "OPEN", paneId: cody.id, roomId: room.id, title: "Confirm", createdAt: "2026-11-30T09:50:00.000Z", payload: {} } as unknown as SpaceNotification;
    const withCard = await makeTools({
      roomTool,
      paneLastReport: async () => autoQuestion,
      paneNeeds: async () => [openCard]
    }).execute("space_send_to_pane", { room: room.name, panes: ["Cody"], text: "Build 0.1.20" }, ctx);
    expect(withCard).toMatchObject({ ok: false, refused: true, display: "Not sent: its question is open" });

    // Fresh: a progress report unmoved 2 h settles (workOpen) and no longer holds the pane.
    const activeWork: PaneReport = { ...autoQuestion, id: "report:w1", source: "AGENT", status: "PROGRESS", summary: "Building APK", at: new Date().toISOString() };
    const busy = await makeTools({
      roomTool,
      paneLastReport: async () => autoQuestion,
      paneLastWorkReport: async () => activeWork,
      paneNeeds: async () => []
    }).execute("space_send_to_pane", { room: room.name, panes: ["Cody"], text: "Unrelated task" }, ctx);
    expect(busy).toMatchObject({ ok: false, refused: true, display: "Not sent: busy pane" });
    expect(roomTool).not.toHaveBeenCalledWith("send_to_pane", expect.anything(), expect.anything());
  });

  it("standing-orders closeoutSkipReason and questionOpen release an idle pane with a stale AUTO QUESTION", () => {
    const boardInput = (state: string, extra: Partial<BoardPaneInput> = {}): BoardPaneInput => ({
      room, pane: cody, state, model: null, report: autoQuestion, plan: null, check: null,
      notifications: [], decisions: [], copilotItems: [], waitingWork: 0, ...extra
    });
    const closeCtx = {
      now, finishedAfterMs: 15 * 60_000, since: () => "2026-11-30T09:50:00.000Z",
      summaries: [], tasks: [], executions: [], plans: []
    };
    expect(closeoutSkipReason(boardInput("idle"), closeCtx)).toBeNull();
    expect(questionOpen(boardInput("idle"), closeCtx)).toBe(false);
    expect(questionOpen(boardInput("waiting"), closeCtx)).toBe(true);
    expect(closeoutSkipReason(boardInput("waiting"), closeCtx)).toBe("busy");
    // 11/12 Zoe: "waiting" on a failed run is stopped, not busy; once prompted again it works and is busy.
    const runFailed: PaneReport = { ...autoQuestion, id: "report:rf", status: "BLOCKED", summary: "Run failed 30 min ago: Z.AI credit; switch its model or restart it." };
    expect(closeoutSkipReason(boardInput("waiting", { report: runFailed }), closeCtx)).toBeNull();
    expect(closeoutSkipReason(boardInput("working", { report: runFailed }), closeCtx)).toBe("busy");
  });
});

describe("8/12 Max: an AUTO needs-decision or blocked report holds new work only while the CLI waits on screen", () => {
  const send = (report: PaneReport, state: string) => {
    const roomTool = vi.fn(async () => ({ ok: true, display: "Sent", result: "{\"status\":\"COMPLETED\"}" }));
    return makeTools({ roomTool, inspectPane: async () => ({ text: "", state, sessionId: "cli_session:1", tasks: [] } as never),
      paneLastReport: async () => report, paneLastWorkReport: async () => null, paneNeeds: async () => [] })
      .execute("space_send_to_pane", { room: room.name, panes: ["Cody"], text: "New task: next job application" }, ctx);
  };
  const decision: PaneReport = { ...autoQuestion, id: "report:d1", at: new Date().toISOString(), status: "NEEDS_DECISION", summary: "Chrome of pane Max lost its DevTools connection" };

  it("sends to an idle pane whose last report is an AUTO NEEDS_DECISION or BLOCKED; a RUNNING one is only busy, not waiting", async () => {
    expect((await send(decision, "IDLE")).ok).toBe(true);
    expect((await send({ ...decision, status: "BLOCKED" }, "IDLE")).ok).toBe(true);
    // Operator 28/11: a running turn still holds another task, but its stale AUTO report no longer reads as an open question.
    const running = await send(decision, "RUNNING");
    expect(running).toMatchObject({ ok: false, refused: true, display: "Not sent: busy pane" });
    expect(running.result).toContain("its turn is running");
    expect(running.result).not.toContain("needs-decision");
  });

  it("still holds it while WAITING_FOR_INPUT, and holds an agent-written needs-decision whatever the state", async () => {
    expect(await send(decision, "WAITING_FOR_INPUT")).toMatchObject({ ok: false, refused: true, display: "Not sent: its question is open" });
    expect(await send({ ...decision, source: "AGENT" }, "RUNNING")).toMatchObject({ ok: false, refused: true, display: "Not sent: its question is open" });
  });
});

describe("3/12 Bruno/Iris: an approved answer Space delivered clears the pane's question for new work", () => {
  // Φ1.5 (operator 19/12): the question is the pane's own question report, never words read from its answer.
  const asked: PaneReport = { ...autoQuestion, id: "report:a1", source: "AGENT", status: "QUESTION", at: "2026-12-03T12:57:25.000Z",
    summary: "Found Greek words in the English UI.", body: "Found Greek words in the English UI.\nΘες να τα διορθώσω στην επόμενη έκδοση;" };
  const decision = (answeredAt: string, outcome: string | null, outcomeCode: string | null = null) => ({ id: "nous_decision:d11a1b90", status: "APPROVED", category: "DESTRUCTIVE", title: "Iris: fix",
    answeredAt, createdAt: "2026-12-03T16:38:40.000Z", outcome, outcomeCode, refs: {},
    action: { type: "PANE_TEXT", mode: "ANSWER", roomId: room.id, paneId: cody.id, text: "Yes, fix them.", fingerprint: "330446322caab59a" } }) as never;
  const send = (decisions: unknown[]) => {
    const roomTool = vi.fn(async () => ({ ok: true, display: "Sent", result: "{\"status\":\"COMPLETED\"}" }));
    return makeTools({ roomTool, paneLastReport: async () => asked, paneLastWorkReport: async () => null, paneNeeds: async () => [],
      decisions: async () => decisions as never }).execute("space_send_to_pane", { room: room.name, panes: ["Cody"], text: "Fix the Greek words now." }, ctx);
  };

  it("sends once the approval was delivered after the question", async () => {
    expect((await send([decision("2026-12-03T16:50:32.000Z", "Answered Iris's prompt in Bruno.", "ANSWERED")])).ok).toBe(true);
  });

  it("still holds the question when the approval missed the pane, is older than the question, or there is none", async () => {
    for (const decisions of [[decision("2026-12-03T16:50:32.000Z", "Failed: Iris shows another question", "FAILED")], [decision("2026-12-03T16:50:32.000Z", null)],
      [decision("2026-12-03T11:00:00.000Z", "Answered Iris's prompt in Bruno.", "ANSWERED")], []]) {
      expect(await send(decisions)).toMatchObject({ ok: false, refused: true, display: "Not sent: its question is open" });
    }
  });
});

describe("NOUS_SAVE_REQUEST (4/12: a work brief naming space-memory-save in a step was refused as a save)", () => {
  it("is the save text or a text that opens by running the script, never a brief that names it among its steps", () => {
    for (const text of ["save to memory", NOUS_SAVE_RETRY_TEXT, "Run space-memory-save about the code card."]) expect(NOUS_SAVE_REQUEST.test(text)).toBe(true);
    expect(NOUS_SAVE_REQUEST.test("Operator order: rebuild the lab VM.\n\n2) Record the new VMID in two places:\n   - `space-memory-save`, superseding 6668c468")).toBe(false);
  });
});
