import { describe, expect, it, vi } from "vitest";
import Fastify from "fastify";
import { InMemoryNousRepository } from "@space/db";
import { registerNousMcpRoute, signNousToken } from "../src/nous/mcp.js";
import { createNousService, NOUS_PERSONA, type NousRunner } from "../src/nous/service.js";
import { createNousSubagents, NOUS_HELPER_READS_ONLY, NOUS_SUBAGENT_EXCLUDED, nousSubagentTools, type NousSubagentDeps } from "../src/nous/subagents.js";
import { createNousTools, nousToolDefinitions, type NousToolDeps } from "../src/nous/tools.js";

// Plan clipboard:BeaSM1Sle5du (operator request 2026-10-20): Nous runs up to 5 helpers at once through space_subagents.
const owner = "user:operator";
const turnId = "nous_turn:parent0001";
const otherTurnId = "nous_turn:parent0002";
const minute = 60_000;

/** Helpers that wait until the test lets them answer. */
function fixture(options: { deadlineIn?: number; load?: "CALM" | "BUSY" | "OVERLOADED"; capMs?: number; answerMs?: number; reason?: string; tokenMode?: "NORMAL" | "LOW" | "CRITICAL" } = {}) {
  const parentController = new AbortController();
  let parentRunning = true;
  const release: Array<() => void> = [];
  const started: Array<{ subagentId: string; timeoutMs: number; prompt: string }> = [];
  const run: NousSubagentDeps["run"] = (input, signal) => new Promise((resolve, reject) => {
    started.push({ subagentId: input.subagentId, timeoutMs: input.timeoutMs, prompt: input.prompt });
    if (input.prompt.includes("FAIL")) { reject(new Error("The helper's Claude Code stopped.")); return; }
    signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    release.push(() => resolve({ text: `Report of ${input.prompt.split("\n")[0]}`, isError: false }));
  });
  const subagents = createNousSubagents({ run, ...(options.capMs ? { capMs: options.capMs } : {}), ...(options.answerMs ? { answerMs: options.answerMs } : {}),
    parent: (who, id) => who === owner && (id === turnId || id === otherTurnId) && parentRunning ? { deadline: Date.now() + (options.deadlineIn ?? 20 * minute), signal: parentController.signal, ...(options.reason ? { reason: options.reason } : {}) } : null,
    ...(options.load ? { load: async () => options.load! } : {}), ...(options.tokenMode ? { tokenMode: async () => options.tokenMode! } : {}) });
  const task = (title: string) => ({ title, instructions: `Check ${title}.` });
  return { subagents, started, release, task, endParent: () => { parentRunning = false; parentController.abort(); } };
}

describe("Nous's helpers (space_subagents)", () => {
  it("caps LOW mode at one helper for every turn but a goal turn, which keeps the load cap (operator order 2026-10-27)", async () => {
    const low = fixture({ tokenMode: "LOW", reason: "INBOX", answerMs: 20 });
    // Over the cap the first that fit start; the rest answer "Not started" for the turn to send again (1.2.0 lab 2/11).
    const capped = await low.subagents.run(owner, turnId, [low.task("a"), low.task("b")]);
    expect(low.started).toHaveLength(1);
    expect((capped as { results: unknown[] }).results).toEqual([expect.objectContaining({ title: "a", status: "RUNNING" }),
      expect.objectContaining({ title: "b", status: "FAILED", answer: "Not started: At most 1 helpers run at once in LOW mode; send it again when one finishes." })]);
    expect(await low.subagents.run(owner, turnId, [low.task("c")])).toEqual({ refused: expect.stringContaining("At most 1 helpers run at once in LOW mode; 1 are running") });
    // Slice 33 (step log 14-17/12, ×22): the running helper was another turn's; the refusal names the call that helps, not "wait".
    const mine = await low.subagents.run(owner, turnId, [low.task("d")]) as { refused: string };
    expect(mine.refused).toMatch(/Yours from this turn: space_subagents \{"runId": "nous_helpers:\w+"\} waits for it\./);
    const other = await low.subagents.run(owner, otherTurnId, [{ title: "Skroutz", instructions: "Use space_mail_search and space_mail_read." }]) as { refused: string };
    expect(other.refused).toContain('Running for another turn: "a"; not yours to wait for');
    expect(other.refused).toContain("Next: do the task yourself in this turn with space_mail_search, space_mail_read (named in its instructions)");
    expect(other.refused).not.toContain("Yours from this turn");
    low.release.forEach((release) => release());
    const goal = fixture({ tokenMode: "LOW", reason: "GOAL", answerMs: 20 });
    const started = await goal.subagents.run(owner, turnId, [goal.task("a"), goal.task("b"), goal.task("c")]);
    expect("refused" in started).toBe(false);
    expect(goal.started).toHaveLength(3);
    const busy = fixture({ tokenMode: "LOW", reason: "GOAL", load: "BUSY", answerMs: 20 });
    expect(JSON.stringify(await busy.subagents.run(owner, turnId, [busy.task("a"), busy.task("b"), busy.task("c")]))).toContain("Not started: At most 2 helpers run at once while the server is BUSY");
    expect(busy.started).toHaveLength(2);
    busy.release.forEach((release) => release());
    const critical = fixture({ tokenMode: "CRITICAL", reason: "GOAL" });
    expect(await critical.subagents.run(owner, turnId, [critical.task("a")])).toEqual({ refused: expect.stringContaining("CRITICAL") });
    goal.release.forEach((release) => release());
  });

  it("keeps the operator's, memory, notes and structural tools with the parent, and gives helpers the reads and routine pane work", () => {
    const all = nousToolDefinitions({ copilots: true });
    const helperTools = nousSubagentTools(all).map((tool) => tool.name);
    const parentOnly = ["space_ask_operator", "space_withdraw_decision", "space_nous_away", "space_nous_outcome", "space_notify_operator", "space_focus_pane",
      "space_release", "space_council_approve", "space_vault_fill", "space_vault_save", "space_memory_save", "space_note", "space_subagents", "space_files_write", "space_agent_files_add"];
    for (const name of parentOnly) expect(NOUS_SUBAGENT_EXCLUDED.has(name), name).toBe(true);
    expect(helperTools.filter((name) => NOUS_SUBAGENT_EXCLUDED.has(name))).toEqual([]);
    expect(helperTools).toEqual(expect.arrayContaining(["space_world", "space_read_pane", "space_send_to_pane", "space_answer_pane", "space_pane_checked",
      "space_plan_update", "space_pane_reports", "space_mail_read", "space_files_read",
      // The workbench's reads (plan clipboard:GZNzxm7FNwjM).
      "space_web_read", "space_web_search", "space_net_check", "space_self_check", "space_git", "space_queue_status", "space_nous_decisions", "space_nous_turn_costs"]));
    // Every excluded name is a real tool (no typo leaves a tool open).
    const names = new Set(all.map((tool) => tool.name));
    expect([...NOUS_SUBAGENT_EXCLUDED].filter((name) => !names.has(name) && !name.startsWith("space_vault_"))).toEqual([]);
    expect(names.has("space_subagents")).toBe(true);
    // A tool helpers keep for reads says so in their list, so a helper never tries its writes (11/11: 19 refused programs upserts).
    for (const name of Object.keys(NOUS_HELPER_READS_ONLY)) {
      expect(names.has(name), name).toBe(true);
      expect(nousSubagentTools(all).find((tool) => tool.name === name)?.description).toMatch(/^As a helper you may only/);
      expect(all.find((tool) => tool.name === name)?.description).not.toMatch(/As a helper/);
    }
  });

  it("tells Nous when to use helpers and that it keeps the decisions and the final answer", () => {
    expect(NOUS_PERSONA).toContain("Helpers (space_subagents) are mandatory when a turn has two or more independent things to handle");
    expect(NOUS_PERSONA).toMatch(/never use them for one quick action/);
    expect(NOUS_PERSONA).toMatch(/You keep the decisions, the operator's cards, memory and notes, the outcome and the final answer/);
  });

  it("has no count cap while the server is CALM (operator 31/10 16:25 BKK); 2 while BUSY, none while OVERLOADED", async () => {
    const f = fixture();
    const first = f.subagents.run(owner, turnId, [f.task("Alex"), f.task("Bruno"), f.task("Clara"), f.task("Dino"), f.task("Eva"), f.task("Finn")]);
    await vi.waitFor(() => expect(f.started).toHaveLength(6));
    const second = f.subagents.run(owner, turnId, [f.task("Gus"), f.task("Hana")]);
    await vi.waitFor(() => expect(f.started).toHaveLength(8));
    expect(f.subagents.liveCount(owner)).toBe(8);
    f.release.forEach((answer) => answer());
    const results = [...("results" in (await first) ? (await first as { results: unknown[] }).results : []), ...((await second) as { results: unknown[] }).results];
    expect(results).toHaveLength(8);
    expect(f.subagents.liveCount(owner)).toBe(0);

    const busy = fixture({ load: "BUSY", answerMs: 20 });
    expect(((await busy.subagents.run(owner, turnId, [busy.task("A"), busy.task("B"), busy.task("C")])) as { results: Array<{ status: string }> }).results.map((r) => r.status)).toEqual(["RUNNING", "RUNNING", "FAILED"]);
    busy.release.forEach((release) => release());
    const overloaded = fixture({ load: "OVERLOADED" });
    expect(await overloaded.subagents.run(owner, turnId, [overloaded.task("A")])).toEqual({ refused: expect.stringMatching(/OVERLOADED: no helpers start now/) });
    expect(await f.subagents.run(owner, "nous_turn:other", [f.task("A")])).toEqual({ refused: "Helpers start only from a running Nous turn." });
  });

  it("returns a helper's whole answer (until 31/10 cut at 6,000; execute pages a long one)", async () => {
    const long = "finding ".repeat(1_000);
    const subagents = createNousSubagents({ run: async () => ({ text: long, isError: false }),
      parent: (who, id) => who === owner && id === turnId ? { deadline: Date.now() + 20 * minute, signal: new AbortController().signal } : null });
    const outcome = await subagents.run(owner, turnId, [{ title: "Long report", instructions: "Write it all." }]);
    expect((outcome as { results: Array<{ answer: string }> }).results[0]!.answer).toBe(long.trim());
  });

  it("keeps a long task title whole (no cap, operator 31/10 16:25 BKK); a task without instructions names the field (queue item 45f)", async () => {
    const f = fixture({ answerMs: 20 });
    const tools = createNousTools({ subagents: f.subagents } as unknown as NousToolDeps);
    const ctx = { owner, turnId, callId: "toolu_1", traceId: "trace:1" };
    const title = "Check the release train, the lab proof and every pane that joined 1.1.9 tonight please";
    expect(title).toHaveLength(86);
    const started = await tools.execute("space_subagents", { tasks: [{ title, instructions: "Read the train." }] }, ctx);
    expect(started).toMatchObject({ ok: true });
    expect(started.result).not.toContain("Clipped");
    expect(f.started[0]!.prompt.split("\n")[0]).toBe(`# Your task from Nous: ${title}`);
    const refused = await tools.execute("space_subagents", { tasks: [{ title: "Clara" }] }, ctx);
    expect(refused).toMatchObject({ ok: false, display: "Starting 1 helper(s): invalid tasks.0.instructions (Invalid input: expected string, received undefined)" });
    f.endParent();
  });

  it("caps each helper by the parent's remaining time, and a failed or timed-out helper never fails the others", async () => {
    const f = fixture({ deadlineIn: 5 * minute });
    const running = f.subagents.run(owner, turnId, [f.task("Alex")]);
    await vi.waitFor(() => expect(f.started).toHaveLength(1));
    // 5 minutes left - 1 minute margin
    expect(f.started[0]!.timeoutMs).toBeGreaterThan(3.9 * minute);
    expect(f.started[0]!.timeoutMs).toBeLessThanOrEqual(4 * minute);
    f.release[0]!();
    await running;
    // No 10-minute helper cap any more (operator 31/10 16:25 BKK): 20 minutes left gives the helper 19.
    const long = fixture({ deadlineIn: 20 * minute });
    const longRun = long.subagents.run(owner, turnId, [long.task("Alex")]);
    await vi.waitFor(() => expect(long.started).toHaveLength(1));
    expect(long.started[0]!.timeoutMs).toBeGreaterThan(18.9 * minute);
    long.release[0]!();
    await longRun;
    expect(await fixture({ deadlineIn: 90_000 }).subagents.run(owner, turnId, [f.task("Late")])).toEqual({ refused: expect.stringMatching(/under 2 minutes left/) });

    const mixed = fixture({ capMs: 150 });
    const outcome = mixed.subagents.run(owner, turnId, [mixed.task("Alex"), { title: "Broken", instructions: "FAIL" }, mixed.task("Slow")]);
    await vi.waitFor(() => expect(mixed.started).toHaveLength(3));
    mixed.release[0]!();
    const { results } = (await outcome) as { results: Array<{ title: string; status: string; answer: string; toolCalls: number; durationMs: number }> };
    expect(results.map(({ title, status }) => [title, status])).toEqual([["Alex", "DONE"], ["Broken", "FAILED"], ["Slow", "TIMEOUT"]]);
    expect(results[0]).toMatchObject({ answer: "Report of # Your task from Nous: Alex", toolCalls: 0 });
    expect(results[1]!.answer).toBe("The helper's Claude Code stopped.");
  });

  it("answers within the window with RUNNING for slow helpers and their run id, then reads them later (stable 2026-10-19: a 91 s helper timed the call out at 60 s)", async () => {
    const f = fixture({ answerMs: 150 });
    const call = f.subagents.run(owner, turnId, [f.task("Clara"), f.task("Paul")]);
    await vi.waitFor(() => expect(f.started).toHaveLength(2));
    f.release[0]!(); // Clara answers at once; Paul keeps working past the window
    const first = (await call) as { runId: string; done: boolean; results: Array<{ title: string; status: string; answer: string }> };
    expect(first.done).toBe(false);
    expect(first.runId).toMatch(/^nous_helpers:[a-f0-9]{20}$/);
    expect(first.results.map(({ title, status }) => [title, status])).toEqual([["Clara", "DONE"], ["Paul", "RUNNING"]]);
    expect(first.results[0]!.answer).toBe("Report of # Your task from Nous: Clara");
    expect(f.subagents.liveCount(owner)).toBe(1);
    // Another owner cannot read it; reading waits for Paul.
    expect(await f.subagents.wait("user:someone", first.runId)).toBeNull();
    const reading = f.subagents.wait(owner, first.runId);
    f.release[1]!();
    expect((await reading)!).toMatchObject({ runId: first.runId, done: true, results: [{ title: "Clara", status: "DONE" }, { title: "Paul", status: "DONE", answer: "Report of # Your task from Nous: Paul" }] });
    // The tool takes tasks or a run id.
    const schema = nousToolDefinitions({ copilots: false }).find((tool) => tool.name === "space_subagents")!.inputSchema as { properties: Record<string, unknown> };
    expect(Object.keys(schema.properties).sort()).toEqual(["runId", "tasks"]);
  });

  it("serves a helper only the helpers' tools while it and its parent run, records its calls under the parent, and revokes its token after", async () => {
    const secret = "nous-subagent-secret-with-enough-length";
    const f = fixture();
    const callTool = vi.fn(async () => ({ ok: true, display: "Read Andy's screen", result: "Andy is idle." }));
    const app = Fastify();
    registerNousMcpRoute(app, { secret, service: { turnRunning: () => false, callTool }, routeOptions: {}, tools: nousToolDefinitions({ copilots: false }), subagents: f.subagents });
    await app.ready();
    const rpc = (token: string, body: unknown) => app.inject({ method: "POST", url: "/api/cli/nous/mcp", payload: body as object, headers: { authorization: `Bearer ${token}` } });
    try {
      const running = f.subagents.run(owner, turnId, [f.task("Alex"), f.task("Bruno")]);
      await vi.waitFor(() => expect(f.started).toHaveLength(2));
      const helperId = f.started[0]!.subagentId;
      const token = signNousToken(secret, { owner, turnId: helperId, expiresAt: Date.now() + minute });
      const listed = (await rpc(token, { jsonrpc: "2.0", id: 1, method: "tools/list" })).json().result.tools.map((tool: { name: string }) => tool.name) as string[];
      expect(listed).toContain("space_send_to_pane");
      expect(listed.filter((name) => NOUS_SUBAGENT_EXCLUDED.has(name))).toEqual([]);
      const refused = (await rpc(token, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "space_ask_operator", arguments: {} } })).json().result;
      expect(refused).toEqual({ content: [{ type: "text", text: "space_ask_operator stays with Nous: say in your report what it should do." }], isError: true });
      // Step 17 (y53qIzTT8fWv): a mail a helper reads could steer it, so the server refuses its writes outside pane and plan work.
      for (const name of ["space_mail_modify", "space_alarm_update", "space_skill_save", "space_site_signin_record"]) {
        expect(listed).not.toContain(name);
        expect((await rpc(token, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: {} } })).json().result.content[0].text, name).toBe(`${name} stays with Nous: say in your report what it should do.`);
      }
      expect(callTool).not.toHaveBeenCalled();
      await rpc(token, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "space_read_pane", arguments: { room: "Main", pane: "Andy" }, _meta: { "claudecode/toolUseId": "toolu_h1" } } });
      expect(callTool).toHaveBeenCalledWith(owner, turnId, "space_read_pane", { room: "Main", pane: "Andy" }, "toolu_h1", { subagentId: helperId, title: "Alex" });
      // The parent's own turn token is not a helper's.
      expect((await rpc(signNousToken(secret, { owner, turnId, expiresAt: Date.now() + minute }), { jsonrpc: "2.0", id: 4, method: "tools/list" })).statusCode).toBe(403);
      f.release.forEach((answer) => answer());
      const { results } = (await running) as { results: Array<{ subagentId: string; toolCalls: number }> };
      expect(results.find((result) => result.subagentId === helperId)!.toolCalls).toBe(1);
      // Done: the helper's token no longer works.
      expect((await rpc(token, { jsonrpc: "2.0", id: 5, method: "tools/list" })).json()).toEqual({ error: "This Nous helper is over." });

      // The parent ending revokes a running helper's token too.
      const again = f.subagents.run(owner, turnId, [f.task("Clara")]);
      await vi.waitFor(() => expect(f.started).toHaveLength(3));
      const late = signNousToken(secret, { owner, turnId: f.started[2]!.subagentId, expiresAt: Date.now() + minute });
      f.endParent();
      expect((await rpc(late, { jsonrpc: "2.0", id: 6, method: "tools/list" })).statusCode).toBe(403);
      expect(((await again) as { results: Array<{ status: string }> }).results[0]!.status).toBe("FAILED");
    } finally {
      await app.close();
    }
  });

  it("audits a helper's call in the conversation with its subagent id and the parent turn id", async () => {
    const repository = new InMemoryNousRepository();
    const runner: NousRunner = async (input) => {
      expect(service.turnContext(owner, input.turnId)).toMatchObject({ deadline: expect.any(Number), signal: expect.any(AbortSignal) });
      await service.callTool(owner, input.turnId, "space_world", {}, "toolu_helper", { subagentId: "nous_helper:abc123", title: "Check Alex" });
      return { text: "Done.", isError: false };
    };
    const service = createNousService({ repository, runner, tools: { execute: vi.fn(async () => ({ ok: true, display: "Looked at everything", result: "# The world now" })) } as never,
      world: async () => ({ text: "# The world now", overview: {} as never }),
      settings: async () => ({ enabled: true, maxTurnsPerHour: 20, mayPromote: false, mayApproveWarm: false }), saveSettings: async (_owner, value) => value,
      notifications: { raise: vi.fn(async () => ({}) as never), resolve: vi.fn(async () => {}) }, executeAction: vi.fn() });
    await service.send(owner, "Check every pane", { person: true });
    await service.idle(owner);
    const tool = (await repository.listMessages(owner, 20)).find((message) => message.kind === "TOOL")!;
    expect(tool).toMatchObject({ status: "DONE", content: "Check Alex: Looked at everything", meta: { name: "space_world", subagentId: "nous_helper:abc123", parentTurnId: tool.turnId } });
    expect(service.turnContext(owner, tool.turnId!)).toBeNull();
  });

  it("answers a helper's own read repeated word for word in the turn with the Unchanged line, never another helper's (queue.md 9/12 REVIEW)", async () => {
    const world = "# The world now ".repeat(20);
    const answers: string[] = [];
    const runner: NousRunner = async (input) => {
      for (const subagentId of ["nous_helper:a", "nous_helper:a", "nous_helper:b"])
        answers.push((await service.callTool(owner, input.turnId, "space_world", {}, "toolu_h", { subagentId, title: "Check" })).result);
      return { text: "Done.", isError: false };
    };
    const service = createNousService({ repository: new InMemoryNousRepository(), runner, tools: { execute: vi.fn(async () => ({ ok: true, display: "Looked", result: world })) } as never,
      world: async () => ({ text: world, overview: {} as never }),
      settings: async () => ({ enabled: true, maxTurnsPerHour: 20, mayPromote: false, mayApproveWarm: false }), saveSettings: async (_owner, value) => value,
      notifications: { raise: vi.fn(async () => ({}) as never), resolve: vi.fn(async () => {}) }, executeAction: vi.fn() });
    await service.send(owner, "Check every pane", { person: true });
    await service.idle(owner);
    expect(answers[0]).toContain("# The world now");
    expect(answers[1]).toMatch(/^Unchanged: /);
    expect(answers[2]).toContain("# The world now");
  });
});

// Guard (plan clipboard:CHtRG1NBudx_ 0.3; daily errors 13/11 02:43: a run read after an API restart was "No such helper run").
describe("Nous's helper runs across an API restart", async () => {
  const { mkdtemp, readdir, utimes, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { NOUS_HELPER_RESTART_ANSWER } = await import("../src/nous/subagents.js");
  const helpers = (runsDir: string, run: NousSubagentDeps["run"]) => createNousSubagents({ run, runsDir, answerMs: 20,
    parent: () => ({ deadline: Date.now() + 20 * minute, signal: new AbortController().signal }) });

  it("reads a finished run after a restart, a run cut by it as FAILED, and nothing of another owner's or a made-up id", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nous-helper-runs-"));
    const before = helpers(dir, async (input) => input.prompt.includes("slow") ? new Promise(() => {}) : { text: "Checked 3 panes.", isError: false });
    const finished = await before.run(owner, turnId, [{ title: "quick", instructions: "Check." }]) as { runId: string };
    const cut = await before.run(owner, turnId, [{ title: "slow", instructions: "slow check" }]) as { runId: string; results: Array<{ status: string }> };
    expect(cut.results[0]!.status).toBe("RUNNING");
    await vi.waitFor(async () => expect(await readdir(dir)).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 50));

    const after = helpers(dir, async () => ({ text: "unused", isError: false }));
    expect(await after.wait(owner, finished.runId)).toEqual({ runId: finished.runId, done: true,
      results: [expect.objectContaining({ title: "quick", status: "DONE", answer: "Checked 3 panes." })] });
    expect(await after.wait(owner, cut.runId)).toEqual({ runId: cut.runId, done: true,
      results: [expect.objectContaining({ title: "slow", status: "FAILED", answer: NOUS_HELPER_RESTART_ANSWER })] });
    expect(await after.wait("user:other", finished.runId)).toBeNull();
    expect(await after.wait(owner, "nous_helpers:../../etc/passwd")).toBeNull();
  });

  it("deletes run files past NOUS_HELPER_RUNS_KEEP_MS when it starts", async () => {
    const dir = await mkdtemp(join(tmpdir(), "nous-helper-runs-"));
    await writeFile(join(dir, "nous_helpers_old.json"), "{}");
    await writeFile(join(dir, "nous_helpers_new.json"), "{}");
    const old = new Date(Date.now() - 8 * 24 * 60 * minute);
    await utimes(join(dir, "nous_helpers_old.json"), old, old);
    helpers(dir, async () => ({ text: "", isError: false }));
    await vi.waitFor(async () => expect(await readdir(dir)).toEqual(["nous_helpers_new.json"]));
  });
});
