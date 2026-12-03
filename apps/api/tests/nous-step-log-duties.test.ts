import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { NousGoal } from "@space/contracts";
import { noteSpacePrompt } from "../src/space-prompts.js";
import { createNousStepLog } from "../src/nous/step-log.js";
import { dutySteps, withDutySteps } from "../src/nous/step-log-duties.js";
import { tickSnapshot } from "../src/nous/step-snapshot.js";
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
    noteSpacePrompt("pane:p1", 1_000);
    expect(dutySteps("space_close_pane", { room: "Alex", panes: ["pane:p1", "pane:never", "Bob"] }, turn, done(), 1_000 + 25 * 60_000)[0]![1])
      .toMatchObject({ promptedMinAgo: { "pane:p1": 25, "pane:never": null }, force: false });
    expect(dutySteps("space_set_pane_model", { room: "Alex", pane: "pane:p1", modelId: "claude-opus-5-5" }, turn, { ok: false, refused: true, display: "", result: "held" })[0])
      .toEqual(["pane.model", expect.objectContaining({ status: "REFUSED", pool: "claude", modelId: "claude-opus-5-5", effort: null })]);
    // 1/12: these two read as codex, so A2 called a Claude Opus switch "on a pool with no room: codex".
    expect(["claude:opus", "space-gateway-claude/claude-opus-5-5", "gpt-6-astra", "gemini-4-neon"].map((modelId) => dutySteps("space_set_pane_model", { room: "Alex", pane: "pane:p1", modelId }, turn, done())[0]![1].pool))
      .toEqual(["claude", "anthropic", "codex", "gemini"]);
  });

  it("A4: copilot exchanges by kind, with the open items per copilot and their panes; A5/A6: goal and program acts", () => {
    const items = "MAIL QUESTION [q1] pane pane:m: Reply to Bob\nMAIL REVIEW [r1]: Draft\nMAIL CAMPAIGN [c1]: Mail campaign X (waits for the operator's approval)\nFREELANCE ACCOUNT [PEOPLEPERHOUR]: account needs you\nJOB QUESTION [j1] pane pane:j: Salary?";
    expect(dutySteps("space_copilot_items", {}, turn, done(items))[0]![1]).toMatchObject({ action: "items", open: { MAIL: 2, JOB: 1 }, panes: { "pane:m": "MAIL", "pane:j": "JOB" } });
    // 1/12: what only the operator moves (an account that needs them, a campaign for their approval) is no open item of Nous's.
    expect((dutySteps("space_copilot_items", {}, turn, done(items))[0]![1] as { open: unknown }).open).toEqual({ MAIL: 2, JOB: 1 });
    expect(dutySteps("space_copilot_answer", { copilot: "JOB", question: "Salary?", answer: "€60k" }, turn, done())[0]![1])
      .toEqual({ by: "nous turn", turnId: "nous_turn:t1", status: "DONE", action: "answer", copilot: "JOB", room: null, pane: null });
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
