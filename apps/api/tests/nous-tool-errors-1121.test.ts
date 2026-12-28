import { describe, expect, it, vi } from "vitest";
import type { Pane, Room } from "@space/contracts";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";

/** Token audit 21/11: input forms Nous used that were refused and retried are read as what they mean on the first call. */

const owner = "user:operator";
const ctx = { owner, turnId: "nous_turn:t21", callId: "toolu_21", traceId: "trace:21" };
const work = { id: "room:work00001", name: "Work", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null } as unknown as Room;
const home = { id: "room:home00001", name: "Home", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null } as unknown as Room;
const kate = { id: "pane:kate00001", roomId: work.id, paneName: "Kate", title: "Kate", mode: "DESIGN", terminalRuntimeId: "cli:claude", isClosed: false } as unknown as Pane;
const kateHome = { ...kate, id: "pane:kate00002", roomId: home.id } as unknown as Pane;

const tools = (overrides: Partial<NousToolDeps> = {}) => createNousTools({
  world: async () => "world", rooms: async () => [work, home], listPanes: async (roomId: string) => roomId === work.id ? [kate] : [kateHome],
  roomTool: vi.fn(async () => ({ ok: true, display: "ran", result: "ran" })),
  inspectPane: async () => ({ text: "", state: "UNKNOWN", sessionId: "session:1", tasks: [] }),
  allowances: async () => ({ promote: false, warm: false }), notifications: { list: async () => [], resolve: async () => true }, paneNotices: {},
  ...overrides
} as unknown as NousToolDeps);

describe("token audit 21/11: first calls that used to be refused", () => {
  it("reads a follow-up's missing or reworded op", async () => {
    const run = vi.fn(async () => ({ ok: true, display: "done", result: "done" }));
    const nous = tools({ followups: { run } } as never);
    for (const [args, op] of [
      [{ note: "Check the deploy", inMinutes: 30 }, "add"],
      [{ op: "Schedule", note: "Check the deploy", inMinutes: 30 }, "add"],
      [{ followup: "nous_followup:abcdef12" }, "cancel"],
      [{ op: "remove", followup: "nous_followup:abcdef12" }, "cancel"],
      [{}, "list"],
      [{ op: "show" }, "list"]
    ] as const) {
      expect((await nous.execute("space_nous_followup", args, ctx)).refused, JSON.stringify(args)).toBeFalsy();
      expect(run).toHaveBeenLastCalledWith(owner, expect.objectContaining({ op }), null);
    }
    expect(await nous.execute("space_nous_followup", { op: "snooze" }, ctx)).toMatchObject({ ok: false });
    for (const followup of ["abcdef12", "followup:abcdef12"]) {
      await nous.execute("space_nous_followup", { op: "cancel", followup }, ctx);
      expect(run).toHaveBeenLastCalledWith(owner, expect.objectContaining({ followup: "nous_followup:abcdef12" }), null);
    }
  });

  it("refuses a pane follow-up whose pane no room of Nous's holds, never as a missing room", async () => {
    const run = vi.fn(async () => ({ ok: true, display: "done", result: "done" }));
    const out = await tools({ followups: { run } } as never).execute("space_nous_followup", { op: "add", note: "Read Dana", pane: "pane:offroom00001" }, ctx);
    expect(out).toMatchObject({ ok: false, refused: true });
    expect(out.result).toMatch(/No room you may act in holds "pane:offroom00001".*another pane/);
    expect(run).not.toHaveBeenCalled();
    // A pane one room holds still gets its room inferred.
    await tools({ followups: { run }, listPanes: async (roomId: string) => roomId === work.id ? [kate] : [] } as never)
      .execute("space_nous_followup", { op: "add", note: "Read Kate", pane: kate.id }, ctx);
    expect(run).toHaveBeenLastCalledWith(owner, expect.objectContaining({ op: "add" }), expect.objectContaining({ paneId: kate.id }));
  });

  it("reads an outcome written in the close words (note, messageId) and a bare pane id", async () => {
    const real = { id: "nous_msg:real0001", kind: "OPERATOR", ownerUserId: owner, meta: { person: true }, content: "Fix the export" };
    const nous = createNousTools({ listConversation: async () => [real] } as unknown as NousToolDeps);
    const turn = { ...ctx, turn: { reason: "STANDING", operatorMessage: null, replyTo: [] } } as never;
    const result = await nous.execute("space_nous_outcome", { requests: [{ messageId: real.id, note: "Export fix sent to Kate", outcome: "PENDING", pane: "kate00001abc" }] }, turn);
    expect(result).toMatchObject({ ok: true });
    expect((result as { outcomes?: unknown[] }).outcomes?.[0]).toMatchObject({ summary: "Export fix sent to Kate" });
  });

  it("answers an outcome naming no request in a turn without an operator message, and still refuses it in an operator turn", async () => {
    const nous = createNousTools({ listConversation: async () => [] } as unknown as NousToolDeps);
    const inbox = { ...ctx, turn: { reason: "INBOX", operatorMessage: null, replyTo: [] } } as never;
    for (const args of [{ summary: "Inbox turn, no operator message: kicked Leo." }, {}, { requests: [], claims: [] }]) {
      expect(await nous.execute("space_nous_outcome", args, inbox), JSON.stringify(args)).toMatchObject({ ok: true, result: expect.stringContaining("needs no outcome") });
    }
    const operator = { ...ctx, turn: { reason: "OPERATOR", operatorMessage: { id: "nous_msg:op1", content: "Fix it", person: true }, replyTo: ["nous_msg:op1"] } } as never;
    expect(await nous.execute("space_nous_outcome", { summary: "Fixed it" }, operator)).toMatchObject({ ok: false });
    expect(await nous.execute("space_nous_outcome", { requests: [], claims: [] }, operator)).toMatchObject({ ok: false });
  });

  it("reads a pane written Room/Pane with no room as that pane in that room, and one pane in a list as that pane", async () => {
    const state = vi.fn(async () => "state");
    const nous = tools({ copilots: { state } } as never);
    for (const pane of ["Work/Kate", "Work / Kate", ["Work/Kate"]]) {
      expect(await nous.execute("space_copilot_state", { pane }, ctx), JSON.stringify(pane)).toMatchObject({ ok: true });
      expect(state).toHaveBeenLastCalledWith(owner, expect.objectContaining({ id: kate.id }), undefined);
    }
    // Kate is open in two rooms: with no room named the answer still asks which.
    expect(await nous.execute("space_copilot_state", { pane: "Kate" }, ctx)).toMatchObject({ ok: false, result: expect.stringContaining("room is required") });
    // An unknown room before the slash is left as written.
    expect((await nous.execute("space_copilot_state", { pane: "Nowhere/Kate" }, ctx)).ok).toBe(false);
  });

  it("7/12: a bare space_copilot_state names the copilot panes to call it with", async () => {
    const state = vi.fn(async () => "state");
    const out = await tools({ copilots: { state } } as never).execute("space_copilot_state", { copilot: "MAIL" }, ctx);
    expect(out).toMatchObject({ ok: false, refused: true });
    expect(out.result).toContain('Copilot panes: {room: "Work", pane: "Kate"} (DESIGN), {room: "Home", pane: "Kate"} (DESIGN).');
    expect(state).not.toHaveBeenCalled();
  });

  it("7/12: space_copilot_state naming only a kind reads the one open pane of that kind; two of a kind still ask which", async () => {
    const state = vi.fn(async () => "state");
    const max = { ...kate, id: "pane:max000001", paneName: "Max", title: "Max", mode: "JOB_APPLY" } as unknown as Pane;
    const nous = tools({ copilots: { state }, listPanes: async (roomId: string) => roomId === work.id ? [kate, max] : [kateHome] } as never);
    for (const copilot of ["JOB", "job copilot"]) {
      expect(await nous.execute("space_copilot_state", { copilot }, ctx), copilot).toMatchObject({ ok: true });
      expect(state).toHaveBeenLastCalledWith(owner, expect.objectContaining({ id: max.id }), undefined);
    }
    state.mockClear();
    expect(await nous.execute("space_copilot_state", { copilot: "DESIGN" }, ctx)).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("Copilot panes:") });
    expect(state).not.toHaveBeenCalled();
  });
});

describe("6-7/12: Engineer briefs that named no pane", () => {
  it("a brief naming the Engineer kind, or carrying a project, goes to the one open Engineer pane; a word priority is its number", async () => {
    const brief = vi.fn(async () => "briefed");
    const lead = { ...kate, id: "pane:emma00001", paneName: "Emma", title: "Emma", mode: "ENGINEER_COPILOT" } as unknown as Pane;
    const nous = tools({ copilots: { brief }, listPanes: async (roomId: string) => roomId === work.id ? [kate, lead] : [kateHome] } as never);
    for (const args of [{ copilot: "ENGINEER", text: "Fix the pools.", project: { kind: "FIX", priority: "HIGH" } }, { text: "Fix the pools.", project: { kind: "FIX", priority: "HIGH" } }]) {
      expect(await nous.execute("space_copilot_brief", args, ctx), JSON.stringify(args)).toMatchObject({ ok: true });
      expect(brief).toHaveBeenLastCalledWith(owner, expect.objectContaining({ id: lead.id }), "Fix the pools.", expect.objectContaining({ priority: 1 }));
    }
    brief.mockClear();
    // Two Design panes: a brief by kind still asks which.
    expect(await nous.execute("space_copilot_brief", { copilot: "DESIGN", text: "A banner." }, ctx)).toMatchObject({ ok: false, result: expect.stringContaining("room:") });
    expect(brief).not.toHaveBeenCalled();
  });
});
