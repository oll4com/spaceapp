import { describe, expect, it, vi } from "vitest";
import { InMemoryNousRepository } from "@space/db";
import { createNousService, toolSubjects, type NousRunner } from "../src/nous/service.js";
import { otherTurnAct, type OverlapTurn } from "../src/nous/turn-overlap.js";
import type { NousTurnAct } from "../src/nous/turn-items.js";

// Operator 17/12 (02:51Z: an operator turn and an inbox turn beside it answered Kate's LinkedIn question both ways, 10 s apart).
const act = (name: string, args: Record<string, unknown>, ok = true): NousTurnAct => ({ name, args, ok, subjects: toolSubjects(name, args) });
const turn = (turnId: string, reason: string, acts: NousTurnAct[] = []): OverlapTurn => ({ turnId, reason, acts });
const toKate = (text: string, ok = true) => act("space_send_to_pane", { room: "Ops", panes: ["Kate"], text }, ok);
const kate = toolSubjects("space_send_to_pane", { room: "Ops", panes: ["Kate"], text: "x" });

describe("the subjects a call acts on", () => {
  it("names a pane by room and name, case-folded, or by its id, and a plan by its id", () => {
    expect(kate).toEqual(["pane ops/kate"]);
    expect(toolSubjects("space_send_to_pane", { room: "OPS", panes: ["kate"], text: "x" })).toEqual(["pane ops/kate"]);
    expect(toolSubjects("space_close_pane", { room: "Ops", panes: ["pane:xx_lbqlncbz3"] })).toEqual(["pane pane:xx_lbqlncbz3"]);
    expect(toolSubjects("space_answer_pane", { room: "Ops", pane: "Kate", answer: "C" })).toEqual(["pane ops/kate"]);
    expect(toolSubjects("space_plan_update", { plan: "clipboard:SzUQxpr8eu8z" })).toEqual(["plan clipboard:szuqxpr8eu8z"]);
    expect(toolSubjects("space_send_to_pane", { room: "Ops", panes: ["Kate", "Iris"], text: "x" })).toEqual(["pane ops/kate", "pane ops/iris"]);
  });
  it("gives reads and opens no subject", () => {
    for (const name of ["space_pane_reports", "space_world", "space_open_panes", "space_memory_recall"]) expect(toolSubjects(name, { room: "Ops", panes: ["Kate"] })).toEqual([]);
  });
});

describe("another live turn already acted on it", () => {
  const operator = turn("nous_turn:op", "OPERATOR", [toKate("Answer to your needs-decision: take option C.")]);
  it("holds an inbox turn's send to the pane the operator turn just told, quoting what that turn sent", () => {
    const held = otherTurnAct(turn("nous_turn:in", "INBOX"), [operator], kate);
    expect(held).toContain("your operator turn nous_turn:op, still running beside this one, already acted on pane ops/kate with space_send_to_pane");
    expect(held).toContain("«Answer to your needs-decision: take option C.»");
    expect(held).toContain("do not repeat, answer again or contradict it");
  });
  it.each(["INBOX", "STANDING", "GOAL", "DECISION", "HEARTBEAT"])("holds a %s turn", (reason) => {
    expect(otherTurnAct(turn("nous_turn:bg", reason), [operator], kate)).not.toBeNull();
  });
  it("never holds the operator's own turn, whatever acted before it", () => {
    const inbox = turn("nous_turn:in", "INBOX", [toKate("Δεν δίνουμε προσωπικό LinkedIn.")]);
    expect(otherTurnAct(turn("nous_turn:op", "OPERATOR"), [inbox, turn("nous_turn:g", "GOAL", [toKate("x")])], kate)).toBeNull();
  });
  it("holds a goal turn on a plan an inbox turn updated, and an inbox turn on a pane a goal turn closed", () => {
    const plan = toolSubjects("space_plan_update", { plan: "clipboard:SzUQxpr8eu8z" });
    expect(otherTurnAct(turn("g", "GOAL"), [turn("i", "INBOX", [act("space_plan_update", { plan: "clipboard:SzUQxpr8eu8z", progress: 50 })])], plan)).toContain("plan clipboard:szuqxpr8eu8z");
    expect(otherTurnAct(turn("i", "INBOX"), [turn("g", "GOAL", [act("space_close_pane", { room: "Ops", panes: ["Kate"] })])], kate)).toContain("with space_close_pane");
  });
  it("lets it through when the other turn's act was refused or failed: nothing happened there", () => {
    expect(otherTurnAct(turn("i", "INBOX"), [turn("op", "OPERATOR", [toKate("x", false)])], kate)).toBeNull();
  });
  it("lets through another pane, another room's pane of the same name, and its own earlier acts", () => {
    expect(otherTurnAct(turn("i", "INBOX"), [operator], toolSubjects("space_send_to_pane", { room: "Ops", panes: ["Iris"], text: "x" }))).toBeNull();
    expect(otherTurnAct(turn("i", "INBOX"), [operator], toolSubjects("space_send_to_pane", { room: "Alex", panes: ["Kate"], text: "x" }))).toBeNull();
    const self = turn("i", "INBOX", [toKate("first")]);
    expect(otherTurnAct(self, [self], kate)).toBeNull();
  });
  it("lets through a call with no subject and a turn with no other live turn", () => {
    expect(otherTurnAct(turn("i", "INBOX"), [operator], [])).toBeNull();
    expect(otherTurnAct(turn("i", "INBOX"), [], kate)).toBeNull();
  });
  it("meets any of several panes, quotes the latest act on it, and clips a long text", () => {
    const long = `Plan: ${"λέξη ".repeat(60)}`;
    const other = turn("op", "OPERATOR", [toKate("older"), act("space_answer_pane", { room: "Ops", pane: "Kate", answer: long })]);
    const held = otherTurnAct(turn("i", "INBOX"), [other], toolSubjects("space_send_to_pane", { room: "Ops", panes: ["Iris", "Kate"], text: "x" }))!;
    expect(held).toContain("with space_answer_pane");
    expect(held).not.toContain("older");
    expect(held).toMatch(/…»\)/);
  });
});

describe("in the service: turns side by side", () => {
  const owner = "user:overlap";
  type Call = [string, Record<string, unknown>];
  // Each reason's turn runs its calls, then waits at its gate: the other turn acts while it is still live.
  function fixture() {
    const repository = new InMemoryNousRepository();
    const late: { service?: ReturnType<typeof createNousService> } = {};
    const gates: Record<string, { open: () => void; wait: Promise<void> }> = {};
    for (const reason of ["OPERATOR", "INBOX"]) { let open!: () => void; gates[reason] = { open: () => open(), wait: new Promise<void>((resolve) => { open = resolve; }) }; }
    const calls: Record<string, Call[]> = { OPERATOR: [], INBOX: [] };
    const results: Record<string, string[]> = { OPERATOR: [], INBOX: [] };
    const execute = vi.fn(async (name: string, _args: Record<string, unknown>) => ({ ok: true, display: "Sent", result: `ran ${name}` }));
    const runner: NousRunner = async (input) => {
      const reason = input.reason === "OPERATOR" ? "OPERATOR" : "INBOX";
      for (const [index, [name, args]] of calls[reason]!.entries()) results[reason]!.push((await late.service!.callTool(owner, input.turnId, name, args, `toolu_${reason}_${index}`)).result);
      await gates[reason]!.wait;
      return { text: "Done.", isError: false };
    };
    const service = late.service = createNousService({
      repository, runner, tools: { execute } as never,
      world: async () => ({ text: "# The world now", overview: { plans: [], needsHands: [], trains: "", planMap: null } }),
      settings: async () => ({ enabled: true, maxTurnsPerHour: 20 }) as never, saveSettings: async (_owner, value) => value,
      notifications: { raise: vi.fn(async () => ({}) as never), resolve: vi.fn(async () => {}) } as never, executeAction: vi.fn(async () => ""),
      autonomous: false, limits: { inboxDebounceMs: 5 }
    });
    const sentTo = () => execute.mock.calls.map(([, args]) => `${(args.panes as string[])[0]}: ${String(args.text)}`);
    return { service, gates, calls, results, sentTo };
  }
  const send = (pane: string, text: string): Call => ["space_send_to_pane", { room: "Ops", panes: [pane], text }];

  it("holds an inbox turn's second answer to Kate while the operator turn that answered her runs, and runs its send to another pane", async () => {
    const f = fixture();
    f.calls.OPERATOR!.push(send("Kate", "Answer to your needs-decision: take option C."));
    f.calls.INBOX!.push(send("Kate", "Απάντηση: δεν δίνουμε προσωπικό LinkedIn."), send("Iris", "Continue the Honeycomb step."));
    await f.service.send(owner, "Δώσε στην Kate την επιλογή C", { person: true });
    await vi.waitFor(() => expect(f.results.OPERATOR).toHaveLength(1));
    await f.service.notice(owner, "pane-report:kate", "Kate: NEEDS_DECISION LinkedIn URL");
    await vi.waitFor(() => expect(f.results.INBOX).toHaveLength(2));
    expect(f.results.INBOX![0]).toContain("your operator turn");
    expect(f.results.INBOX![0]).toContain("already acted on pane ops/kate with space_send_to_pane («Answer to your needs-decision: take option C.»)");
    expect(f.results.INBOX![1]).toBe("ran space_send_to_pane");
    expect(f.sentTo()).toEqual(["Kate: Answer to your needs-decision: take option C.", "Iris: Continue the Honeycomb step."]);
    f.gates.OPERATOR!.open(); f.gates.INBOX!.open();
    await f.service.idle(owner);
  });

  it("never holds the operator turn on a pane an inbox turn still running already told", async () => {
    const f = fixture();
    f.calls.INBOX!.push(send("Kate", "Draft the OVH reply."));
    f.calls.OPERATOR!.push(send("Kate", "Answer: option C, from the operator."));
    await f.service.notice(owner, "pane-report:kate", "Kate: NEEDS_DECISION");
    await vi.waitFor(() => expect(f.results.INBOX).toHaveLength(1));
    await f.service.send(owner, "Πες στην Kate C", { person: true });
    await vi.waitFor(() => expect(f.results.OPERATOR).toHaveLength(1));
    expect(f.results.OPERATOR![0]).toMatch(/^ran space_send_to_pane/);
    expect(f.results.OPERATOR![0]).not.toContain("Not done");
    expect(f.sentTo()).toEqual(["Kate: Draft the OVH reply.", "Kate: Answer: option C, from the operator."]);
    f.gates.OPERATOR!.open(); f.gates.INBOX!.open();
    await f.service.idle(owner);
  });

  it("lets a later inbox turn act on Kate once the operator turn that told her has ended", async () => {
    const f = fixture();
    f.calls.OPERATOR!.push(send("Kate", "Answer: option C."));
    f.gates.OPERATOR!.open(); f.gates.INBOX!.open();
    await f.service.send(owner, "Δώσε στην Kate την επιλογή C", { person: true });
    await f.service.idle(owner);
    f.calls.INBOX!.push(send("Kate", "Save the decision to memory."));
    await f.service.notice(owner, "finished:kate", "Finished pane Ops/Kate");
    await vi.waitFor(() => expect(f.results.INBOX).toHaveLength(1));
    await f.service.idle(owner);
    expect(f.results.INBOX).toEqual(["ran space_send_to_pane"]);
    expect(f.sentTo()).toEqual(["Kate: Answer: option C.", "Kate: Save the decision to memory."]);
  });
});
