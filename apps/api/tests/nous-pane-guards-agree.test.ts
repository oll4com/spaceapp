import { describe, expect, it, vi } from "vitest";
import type { NousDecision, Pane, Room } from "@space/contracts";
import { InMemoryNousPaneChecksRepository } from "@space/db";
import { createApprovedPaneDelivery } from "../src/nous/approved-pane-delivery.js";
import { paneLaterHold } from "../src/nous/pane-later-holds.js";
import { createNousPaneWatch } from "../src/nous/pane-watch.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";

// engproj:VrLm7dDFstL7: space_pane_checked's notes must not say "close it" for a pane space_close_pane keeps open.
const owner = "user:operator";
const MIN = 60_000;
const room = { id: "room:bruno0001", name: "Bruno", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null, order: 1 } as unknown as Room;
const emma = { id: "pane:emma0001", roomId: room.id, paneName: "Emma", title: "Emma", mode: "TERMINAL", terminalRuntimeId: "cli:claude", isClosed: false,
  createdAt: new Date(Date.now() - 30 * MIN).toISOString() } as unknown as Pane;
const ctx = { owner, turnId: "nous_turn:ga1", callId: "toolu_ga", traceId: "trace:ga" };
const dueTask = (late: number) => ({ id: "task:aAf9ejJEwBT3", title: "Mail round 3/3", status: "OPEN", paneId: emma.id,
  schedule: { nextRunAt: new Date(Date.now() - late).toISOString() } });
const noWork = /has no report and sits idle at its prompt since it opened/;

function check(verdict: string, extra: Partial<NousToolDeps> = {}, pane: Pane = emma) {
  const tools = createNousTools({ rooms: async () => [room], listPanes: async () => [pane], paneWatch: createNousPaneWatch({ repository: new InMemoryNousPaneChecksRepository() }),
    inspectPane: async () => ({ state: "IDLE" }), paneLastReport: async () => null, tasks: { list: async () => [] }, ...extra } as unknown as NousToolDeps);
  return tools.execute("space_pane_checked", { room: "Bruno", pane: pane.paneName, verdict, note: "kept for its work", nextCheckInMinutes: 30 }, ctx);
}

describe("space_pane_checked agrees with space_close_pane", () => {
  it("baseline: a never-used idle pane with nothing keeping it is still told it has no work", async () => {
    expect((await check("KEEP_OPEN")).result).toMatch(noWork);
  });

  it("A: a pane bound to a due scheduled task is not told to close", async () => {
    const result = (await check("KEEP_OPEN", { tasks: { list: async () => [dueTask(-30 * MIN)] } } as never)).result;
    expect(result).not.toMatch(noWork);
    expect(result).not.toContain("From your memory");
  });

  it("B: a copilot pane whose run is on with briefs open takes OK_WORKING and KEEP_OPEN", async () => {
    const paul = { ...emma, id: "pane:paul0001", paneName: "Paul", title: "Paul", mode: "MONITORING_COPILOT" } as unknown as Pane;
    for (const verdict of ["OK_WORKING", "KEEP_OPEN"]) {
      expect((await check(verdict, { copilotRunOn: async () => true }, paul)).result).not.toMatch(noWork);
      expect((await check(verdict, { copilotRunOn: async () => false }, paul)).result).toMatch(noWork);
    }
  });

  it("D: a pane with a prompt typed, queued or held for it is not told it has no work", async () => {
    const closeouts = { roomCloseouts: async () => [{ pane: emma, state: "idle", skip: "prompted", closable: false, save: "", since: null, idleMinutes: 1 }] };
    expect((await check("KEEP_OPEN", { closeouts } as never)).result).not.toMatch(noWork);
  });

  it("C: a quota wait on a pane whose bound task is overdue is recorded, not refused as finished or as an untyped task", async () => {
    const run = (tasks: unknown[], verdict: string) => paneLaterHold({ verdict, note: "Its task waits until Claude Max has room again.", nextCheckInMinutes: 60 }, emma,
      async () => tasks as never, async () => "save", Date.now(), { owner, deps: { quotaWaits: async () => [], closeouts: { roomCloseouts: async () => [] } } });
    for (const verdict of ["BLOCKED", "WAITING_DATE", "KEEP_OPEN"]) expect(await run([dueTask(2 * 60 * MIN)], verdict)).toBeNull();
    expect((await run([], "BLOCKED"))?.display).toBe("is not waiting on its quota");
  });
});

describe("E: an approved PANE_TEXT for a pane without an AI CLI", () => {
  it("fails its decision with the reason instead of holding it for a prompt that never comes", async () => {
    const shell = { ...emma, terminalRuntimeId: "shell:bash" } as unknown as Pane;
    const decision = { id: "nous_decision:e1", status: "APPROVED", outcome: null, action: { type: "PANE_TEXT", mode: "PROMPT", paneId: shell.id, text: "go" } } as unknown as NousDecision;
    const setDecisionOutcome = vi.fn(async () => undefined);
    const inspectPane = vi.fn(async () => ({ state: "UNKNOWN" }) as never);
    const delivery = createApprovedPaneDelivery({ store: { getPane: async () => shell } as never, repository: { getDecision: async () => decision, setDecisionOutcome, listDecisions: async () => [] },
      inspectPane, answerCli: async () => undefined, held: null, executeAction: async () => "", warn: () => undefined });
    const held = await delivery.heldCheck(owner, decision.id, shell.id);
    expect(held).toMatchObject({ ok: false, dropped: true, result: expect.stringContaining("needs a pane with a CLI") });
    expect(setDecisionOutcome).toHaveBeenCalledWith(owner, decision.id, expect.stringMatching(/^Failed: Emma has no AI CLI/), "FAILED");
    expect(inspectPane).not.toHaveBeenCalled();
  });
});
