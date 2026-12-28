import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { NousGoal } from "@space/contracts";
import { noteSpacePrompt } from "../src/space-prompts.js";
import { createNousStepLog } from "../src/nous/step-log.js";
import { dutySteps, withDutySteps, copilotItemsMeta, copilotPaneMeta } from "../src/nous/step-log-duties.js";
import { tickSnapshot } from "../src/nous/step-snapshot.js";
import { heldForOpeningTurn, TURN_OPENED_HOLD_MS } from "../src/nous/turn-opened-panes.js";
import { createNousSubagents } from "../src/nous/subagents.js";
import { coverageReport } from "../../../scripts/space-nous-step-log.mjs";

// Plan clipboard:ctLH0WLP19Wf A2-A6 (operator 30/11): every pane, helper, copilot, goal and program act is a step the reader checks.
const done = (result = "") => ({ ok: true, display: "", result });
const turn = { turnId: "nous_turn:t1" };

describe("Nous's duty steps", () => {
  it("A2: a pane's open with its ids and opener, its prompts without the text, its close with the wait since its last prompt, and its model's pool", () => {
    expect(dutySteps("space_open_panes", { room: "Alex", panes: [{ type: "claude", count: 1 }] }, { turnId: "standing-sweep-pane" },
      done("Opened 1 pane: Alex/Bruno (pane:p1)"))).toEqual([["pane.opened", { by: "standing-sweep-pane", turnId: "standing-sweep-pane", status: "DONE", room: "Alex",
      types: [{ type: "claude", count: 1 }], panes: [{ id: "pane:p1", label: "Alex/Bruno" }] }]]);
    const [[step, sent]] = dutySteps("space_send_to_pane", { room: "Alex", panes: ["pane:p1"], text: "secret brief body" }, turn, done()) as [[string, Record<string, unknown>]];
    expect(step).toBe("pane.prompted");
    expect(JSON.stringify(sent)).not.toContain("brief body");
    expect(sent).toMatchObject({ by: "nous turn", panes: ["pane:p1"] });
    expect(dutySteps("space_send_to_pane", { room: "Dino", pane: "Paul", text: "Go." }, turn, done())[0]![1]).toMatchObject({ panes: ["Paul"] });
    expect(sent).not.toHaveProperty("reason");
    // 4/12: a refused hand-out names its backlog piece and why.
    expect(dutySteps("space_send_to_pane", { room: "Alex", panes: ["pane:p1"], text: "Fix it." }, { turnId: "standing-dispatch", piece: "upgrade:abc" },
      { ok: false, refused: true, display: "Not sent", result: "Not sent to Bob: the operator's pane." })[0]![1])
      .toMatchObject({ by: "standing-dispatch", status: "REFUSED", piece: "upgrade:abc", reason: "Not sent to Bob: the operator's pane." });
    noteSpacePrompt("pane:p1", 1_000);
    expect(dutySteps("space_close_pane", { room: "Alex", panes: ["pane:p1", "pane:never", "Bob"] }, turn, done(), 1_000 + 25 * 60_000)[0]![1])
      .toMatchObject({ promptedMinAgo: { "pane:p1": 25, "pane:never": null }, force: false });
    // 12/12: a refused close carries why; a done one carries no reason.
    expect(dutySteps("space_close_pane", { room: "Alex", panes: ["Bob"] }, turn, { ok: false, refused: true, display: "", result: "Bob last reported progress." })[0]![1])
      .toMatchObject({ status: "REFUSED", reason: "Bob last reported progress." });
    expect(dutySteps("space_close_pane", { room: "Alex", panes: ["Bob"] }, turn, done())[0]![1]).not.toHaveProperty("reason");
    expect(dutySteps("space_set_pane_model", { room: "Alex", pane: "pane:p1", modelId: "claude-opus-5-5" }, turn, { ok: false, refused: true, display: "", result: "held" })[0])
      .toEqual(["pane.model", expect.objectContaining({ status: "REFUSED", pool: "claude", modelId: "claude-opus-5-5", effort: null })]);
    // 1/12: these two read as codex, so A2 called a Claude Opus switch "on a pool with no room: codex".
    expect(["claude:opus", "space-gateway-claude/claude-opus-5-5", "gpt-6-astra", "gemini-4-neon"].map((modelId) => dutySteps("space_set_pane_model", { room: "Alex", pane: "pane:p1", modelId }, turn, done())[0]![1].pool))
      .toEqual(["claude", "anthropic", "codex", "gemini"]);
  });

  // Queue.md 3/12 REVIEW (repeated space_open_panes): only a Nous turn's own open holds its new pane from the load push.
  it("marks the panes a Nous turn opened for that turn, never Space's own sweep panes or a refused open", async () => {
    const execute = withDutySteps(async (_name, args, { turnId }) => (args as { refuse?: boolean }).refuse ? { ok: false, refused: true, display: "", result: "Opened 0 panes (pane:px)" }
      : done(turnId === "standing-sweep-pane" ? "Opened 1 pane: Sweep (pane:ps)" : "Opened 2 panes: Hugo (pane:ph1), Iris (pane:ph2). They connect in a few seconds."));
    const ctx = { owner: "user:turn-opened", callId: "c", traceId: "t" };
    await execute("space_open_panes", { room: "Dino", panes: [{ type: "claude", count: 2 }] }, { ...ctx, turnId: "nous_turn:t9" });
    await execute("space_open_panes", { room: "Dino", panes: [{ type: "codex", count: 1 }] }, { ...ctx, turnId: "standing-sweep-pane" });
    await execute("space_open_panes", { room: "Dino", refuse: true }, { ...ctx, turnId: "nous_turn:t9" });
    expect(["pane:ph1", "pane:ph2", "pane:ps", "pane:px"].map((id) => heldForOpeningTurn(ctx.owner, id))).toEqual([true, true, false, false]);
    expect(heldForOpeningTurn(ctx.owner, "pane:ph1", Date.now() + TURN_OPENED_HOLD_MS)).toBe(false);
  });

  // Same REVIEW, 4/12 06:25Z Dino/Emma → Hugo: a brief held once to the turn's new pane, then another pane opened for it.
  it("holds a turn's next open once while the pane it opened waits for a brief held once; a sent brief or a second open passes", async () => {
    let opens = 0;
    const execute = withDutySteps(async (name, args) => name === "space_open_panes" ? done(`Opened 1 pane: P${++opens} (pane:po${opens}). They connect in a few seconds.`)
      : (args as { text: string }).text === "held" ? { ok: false, refused: true, heldOnce: true, display: "The sign-up names no address", result: "The brief has the pane sign up and names no address." }
      : (args as { text: string }).text === "busy" ? { ok: false, refused: true, display: "Not sent: busy pane", result: "Busy-pane guard" } : done("Sent"));
    const ctx = { owner: "user:brief-held", callId: "c", traceId: "t", turnId: "nous_turn:bh1" };
    const open = () => execute("space_open_panes", { room: "Dino", panes: [{ type: "claude", count: 1 }] }, ctx);
    const send = (pane: string, text: string, turnId = ctx.turnId) => execute("space_send_to_pane", { room: "Dino", panes: [pane], text }, { ...ctx, turnId });
    await open();
    await send("P1", "busy");
    expect(await open()).toMatchObject({ ok: true }); // a pane-state refusal: another pane is a fair choice
    await send("p2", "held");
    expect(await send("P2", "held", "nous_turn:other")).toMatchObject({ refused: true }); // another turn's send marks nothing of this turn
    const held = await open();
    expect(held).toMatchObject({ ok: false, refused: true, display: "Brief the pane you opened first", result: expect.stringContaining("P2 (pane:po2), which this turn opened") });
    expect(held.result).toContain("names no address");
    expect(opens).toBe(2);
    expect(await open()).toMatchObject({ ok: true }); // named once: other work still opens
    await send("pane:po3", "held");
    await send("P3", "go");
    expect(await open()).toMatchObject({ ok: true });
    expect(await execute("space_open_panes", { room: "Dino", panes: [] }, { ...ctx, turnId: "standing-sweep-pane" })).toMatchObject({ ok: true });
  });

  it("A4: copilot exchanges by kind, with the open items per copilot and their panes; A5/A6: goal and program acts", () => {
    const items = "MAIL QUESTION [q1] pane pane:m: Reply to Bob\nMAIL REVIEW [r1]: Draft\nMAIL CAMPAIGN [c1]: Mail campaign X (waits for the operator's approval)\nFREELANCE ACCOUNT [PEOPLEPERHOUR]: account needs you\nJOB QUESTION [j1] pane pane:j: Salary?";
    expect(dutySteps("space_copilot_items", {}, turn, done(items))[0]![1]).toMatchObject({ action: "items", open: { MAIL: 2, JOB: 1 }, panes: { "pane:m": "MAIL", "pane:j": "JOB" } });
    // 1/12: what only the operator moves (an account that needs them, a campaign for their approval) is no open item of Nous's.
    expect((dutySteps("space_copilot_items", {}, turn, done(items))[0]![1] as { open: unknown }).open).toEqual({ MAIL: 2, JOB: 1 });
    expect(dutySteps("space_copilot_answer", { copilot: "JOB", question: "Salary?", answer: "€60k" }, turn, done())[0]![1])
      .toEqual({ by: "nous turn", turnId: "nous_turn:t1", status: "DONE", action: "answer", copilot: "JOB", room: null, pane: null });
    // Step log 20/12 (RED copilot MAIL/MONITORING): space_ask_operator COPILOT logs action:"decide", brief/state/control carry typed pane kind & id, cached items keep typed open counts.
    expect(dutySteps("space_ask_operator", { action: { type: "COPILOT", copilot: "MAIL", item: "REVIEW", itemId: "mailrev:r1", paneId: "pane:m1", decision: "approve" } }, turn, done())[0])
      .toEqual(["copilot", { by: "nous turn", turnId: "nous_turn:t1", status: "DONE", action: "decide", copilot: "MAIL", room: null, pane: "pane:m1" }]);
    expect(dutySteps("space_ask_operator", { title: "Price?" }, turn, done())).toEqual([]);
    expect(dutySteps("space_copilot_brief", { room: "Alex", pane: "Leo", text: "Check alert" }, turn, { ...done("Briefed"), meta: copilotPaneMeta({ id: "pane:mon1", mode: "MONITORING_COPILOT" }) })[0])
      .toEqual(["copilot", { by: "nous turn", turnId: "nous_turn:t1", status: "DONE", action: "brief", copilot: "MONITORING", room: "Alex", pane: "pane:mon1" }]);
    expect(dutySteps("space_copilot_items", {}, turn, { ...done("Unchanged since your last read"), meta: copilotItemsMeta([
      { copilot: "MAIL", kind: "REVIEW", id: "mailrev:r1", paneId: "pane:m1" }, { copilot: "MAIL", kind: "CAMPAIGN_PAUSED", id: "mcamp:c1", paneId: "pane:m1" }, { copilot: "MONITORING", kind: "BRIEF_PENDING", id: "b1", paneId: "pane:mon1" },
      // Step log 23/12 (RED copilot MAIL): mailrev:773bsmBSbKLI waited on the operator's open nous_decision:220ecd6c for hours.
      { copilot: "MAIL", kind: "REVIEW", id: "mailrev:asked", paneId: "pane:m1" }
    ], [{ action: { type: "COPILOT", copilot: "MAIL", item: "REVIEW", itemId: "mailrev:asked", paneId: "pane:m1", decision: "approve" } }]) })[0]![1]).toMatchObject({ action: "items", open: { MAIL: 1, MONITORING: 1 }, panes: { "pane:m1": "MAIL", "pane:mon1": "MONITORING" } });
    expect(dutySteps("space_goal_update", { goal: "nous_goal:g1", progress: 40 }, turn, done())).toEqual([["goal", expect.objectContaining({ goal: "nous_goal:g1", progress: 40 })]]);
    expect(dutySteps("space_programs", { action: "list" }, turn, done())).toEqual([]);
    expect(dutySteps("space_programs", { action: "upsert", entry: { id: "nvidia-inception", status: "APPLIED", nextAction: "Answer\nthe form", expectedReplyBy: "2026-12-05" } }, turn, done())[0]![1])
      .toMatchObject({ action: "upsert", page: "startup", program: "nvidia-inception", state: "APPLIED", next: "Answer the form", due: "2026-12-05" });
    expect(dutySteps("space_mail_campaign_submit", { campaign: "mcamp:abc" }, turn, done())[0]![1]).toMatchObject({ page: "marketing", program: "mcamp:abc", action: "submit" });
    expect(dutySteps("space_read_pane", { pane: "x" }, turn, done())).toEqual([]);
  });

  it("A5: a tick names each ACTIVE goal with its last GOAL turn and deadline, never its words", () => {
    const goal = { id: "nous_goal:91e45be1", text: "€3,000 from remote work", lastWorkedAt: null, limit: { kind: "DATE", until: "2026-11-30T21:59:00.000Z" } } as unknown as NousGoal;
    expect(tickSnapshot(null, null, null, [goal])).toEqual({ goals: [{ id: "nous_goal:91e45be1", lastWorkedAt: null, until: "2026-11-30T21:59:00.000Z", waits: null }] });
  });

  it("writes the steps of every call and of each helper run into the day's file, and the reader checks them", async () => {
    const root = await mkdtemp(join(tmpdir(), "nous-duties-"));
    const owner = "user:operator";
    let clock = Date.parse("2026-11-30T09:00:00.000Z");
    createNousStepLog({ root, now: () => clock });
    const execute = withDutySteps(async (name) => name === "space_open_panes" ? done("Opened 1 pane: Alex/Bruno (pane:p9)") : done());
    await execute("space_open_panes", { room: "Alex", panes: [{ type: "claude", count: 1 }] }, { owner, turnId: "nous_turn:t1", callId: "c", traceId: "t" });
    const helpers = createNousSubagents({ run: async () => ({ text: "Checked 3 panes.", isError: false }), answerMs: 1_000,
      parent: () => ({ deadline: Date.now() + 20 * 60_000, signal: new AbortController().signal, reason: "INBOX" }) } as never);
    await helpers.run(owner, "nous_turn:t1", [{ title: "Check Alex's panes", instructions: "Read them." }]);
    clock += 30 * 60_000;
    await execute("space_send_to_pane", { room: "Alex", panes: ["Alex/Bruno"], text: "Go." }, { owner, turnId: "nous_turn:t2", callId: "c", traceId: "t" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const folder = join(root, encodeURIComponent(owner));
    const events = (await readFile(join(folder, (await readdir(folder))[0]!), "utf8")).split("\n").filter(Boolean).map((line) => JSON.parse(line) as { step: string });
    expect(events.map((event) => event.step)).toEqual(["pane.opened", "helpers.start", "helper.end", "pane.prompted"]);
    expect(events[2]).toMatchObject({ title: "Check Alex's panes", status: "DONE", answerChars: 16 });
    expect(JSON.stringify(events)).not.toContain("Checked 3 panes");
    expect(coverageReport(events)).toMatch(/GREEN panes opened → first prompt: 1 opened \(nous turn 1\), 1 prompted after at most 30 min, 0 never prompted/);
  });
});
