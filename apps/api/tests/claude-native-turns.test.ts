import { afterEach, expect, it, vi } from "vitest";
import { appendFile, mkdtemp, mkdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { InMemorySpaceStore } from "@space/runtime";
import {
  claudeProjectDirName,
  claudeTaskTimeline,
  createClaudeNativeRefRecorder,
  readClaudeNativeTurns,
  validClaudeTurnReadIdentity
} from "../src/claude-native-turns.js";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

const nativeSessionId = "85de09e6-3d1f-4e13-9173-142a9e9a36cf";
const observedAt = "2026-10-10T07:30:00.000Z";
const line = (value: Record<string, unknown>) => JSON.stringify(value);
const prompt = (timestamp: string, content: unknown, extra: Record<string, unknown> = {}) =>
  line({ type: "user", timestamp, promptId: `prompt-${timestamp}`, message: { role: "user", content }, ...extra });
const assistant = (timestamp: string, model = "claude-opus-5-5", effort = "xhigh") =>
  line({ type: "assistant", timestamp, effort, message: { model, content: [{ type: "text", text: "ok" }] } });
const turnDuration = (timestamp: string, durationMs: number) => line({ type: "system", subtype: "turn_duration", timestamp, durationMs });

it("builds Claude turns from prompts, assistant models and native turn durations", () => {
  const { tasks, modelId, reasoningEffort } = claudeTaskTimeline([
    prompt("2026-10-10T06:49:15.478Z", "<command-name>/model</command-name>"),
    prompt("2026-10-10T06:49:15.480Z", "<local-command-stdout>Kept model</local-command-stdout>"),
    prompt("2026-10-10T06:49:15.481Z", [{ type: "text", text: "Base directory for this skill" }], { isMeta: true }),
    prompt("2026-10-10T06:49:22.386Z", "continue"),
    assistant("2026-10-10T06:49:30.000Z"),
    prompt("2026-10-10T06:49:31.000Z", [{ type: "tool_result", content: "done" }]),
    assistant("2026-10-10T06:55:00.000Z", "claude-sonnet-5-5", "high"),
    turnDuration("2026-10-10T06:56:36.259Z", 433_918),
    prompt("2026-10-10T06:58:31.766Z", "<task-notification> <task-id>a1</task-id>"),
    assistant("2026-10-10T06:58:40.000Z", "claude-sonnet-5-5", "high"),
    turnDuration("2026-10-10T06:58:55.659Z", 23_913)
  ], false, observedAt);
  expect(tasks.map(task => [task.title, task.status, task.timing.startedAt, task.timing.completedAt, task.timing.durationMs])).toEqual([
    ["continue", "COMPLETED", "2026-10-10T06:49:22.386Z", "2026-10-10T06:56:36.259Z", 433_918],
    ["Background task notification", "COMPLETED", "2026-10-10T06:58:31.766Z", "2026-10-10T06:58:55.659Z", 23_913]
  ]);
  expect(tasks[0]!.modelsUsed.map(model => [model.modelId, model.reasoningEffort, model.completedAt])).toEqual([
    ["claude-opus-5-5", "xhigh", "2026-10-10T06:55:00.000Z"],
    ["claude-sonnet-5-5", "high", "2026-10-10T06:56:36.259Z"]
  ]);
  expect(tasks[0]!.modelsUsed[0]).toMatchObject({ providerId: "anthropic", source: "NATIVE", turnId: tasks[0]!.taskId });
  expect(tasks.every(task => task.timing.source === "NATIVE" && task.timing.observedAt === observedAt)).toBe(true);
  expect([modelId, reasoningEffort]).toEqual(["claude-sonnet-5-5", "high"]);
});

it("keeps the live turn running only while Claude reports busy, and closes interrupted or abandoned turns", () => {
  const lines = [
    prompt("2026-10-10T07:00:00.000Z", "first"),
    assistant("2026-10-10T07:00:10.000Z"),
    prompt("2026-10-10T07:00:12.000Z", [{ type: "text", text: "[Request interrupted by user]" }]),
    prompt("2026-10-10T07:01:00.000Z", "second"),
    assistant("2026-10-10T07:01:05.000Z"),
    // The CLI died without a turn_duration; the next prompt closes this turn at its last activity.
    prompt("2026-10-10T07:20:00.000Z", "third"),
    assistant("2026-10-10T07:20:04.000Z", "<synthetic>")
  ];
  const busy = claudeTaskTimeline(lines, true, observedAt).tasks;
  expect(busy.map(task => [task.title, task.status, task.timing.durationMs])).toEqual([
    ["first", "INTERRUPTED", 12_000],
    ["second", "INTERRUPTED", 5_000],
    ["third", "RUNNING", null]
  ]);
  expect(busy[2]!.modelsUsed).toEqual([]);
  const idle = claudeTaskTimeline(lines, false, observedAt).tasks;
  expect(idle.at(-1)).toMatchObject({ title: "third", status: "INTERRUPTED", timing: { completedAt: "2026-10-10T07:20:04.000Z", durationMs: 4_000 } });
  expect(claudeTaskTimeline(["not json", "", line({ type: "assistant", isSidechain: true, timestamp: "x" })], false, observedAt).tasks).toEqual([]);
});

it("flags a turn cut off by a server error until the next prompt, but not rate or sign-in limits", () => {
  const apiError = (timestamp: string, error: string) => line({ type: "assistant", timestamp, isApiErrorMessage: true, error,
    message: { model: "<synthetic>", content: [{ type: "text", text: "API Error: Connection lost mid-response." }] } });
  const cut = [prompt("2026-10-15T06:18:00.000Z", "deploy it"), assistant("2026-10-15T06:20:00.000Z"),
    apiError("2026-10-15T06:26:04.841Z", "server_error"), turnDuration("2026-10-15T06:26:04.852Z", 489_908)];
  expect(claudeTaskTimeline(cut, false, observedAt).apiError).toBe(true);
  expect(claudeTaskTimeline([...cut, prompt("2026-10-15T06:29:35.550Z", "<task-notification>")], true, observedAt).apiError).toBe(false);
  expect(claudeTaskTimeline([...cut, assistant("2026-10-15T06:27:00.000Z")], false, observedAt).apiError).toBe(false);
  expect(claudeTaskTimeline([cut[0]!, apiError("2026-10-15T06:26:04.841Z", "rate_limit")], false, observedAt).apiError).toBe(false);
});

// Operator order 2026-10-20: a pane stopped at its account's usage limit moves to Space Gateway (claude-limit-move.ts).
it("records the latest answer's account usage limit (429) with its reset, until the next prompt or answer", () => {
  const limit = line({ type: "assistant", timestamp: "2026-10-20T13:55:00.000Z", isApiErrorMessage: true, error: "rate_limit", apiErrorStatus: 429,
    quotaLimits: { status: "rejected", resetsAt: 1792258200, rateLimitType: "five_hour" },
    message: { model: "<synthetic>", content: [{ type: "text", text: "You've hit your session limit · resets 8:30pm (Europe/Athens)" }] } });
  const stopped = [prompt("2026-10-20T13:50:00.000Z", "build it"), assistant("2026-10-20T13:54:00.000Z"), limit];
  expect(claudeTaskTimeline(stopped, false, observedAt).rateLimit).toEqual({ at: "2026-10-20T13:55:00.000Z", resetsAt: new Date(1792258200_000).toISOString() });
  expect(claudeTaskTimeline(stopped, false, observedAt).apiError).toBe(false);
  expect(claudeTaskTimeline([...stopped, prompt("2026-10-20T14:01:00.000Z", "continue")], true, observedAt).rateLimit).toBeNull();
  expect(claudeTaskTimeline([...stopped, assistant("2026-10-20T14:02:00.000Z")], false, observedAt).rateLimit).toBeNull();
});

// Operator 6/11 (plan clipboard:DotwYXVD2N3n): Cleo/Finn's briefs ended on Space Gateway's pace hold and read COMPLETED although none ran.
it("keeps a turn Space Gateway's pace cap refused out of COMPLETED, with the pace day's opening, until a new prompt runs", () => {
  const paceHold = line({ type: "assistant", timestamp: "2026-11-06T04:14:57.000Z", isApiErrorMessage: true, error: "rate_limit", apiErrorStatus: 429,
    message: { model: "<synthetic>", content: [{ type: "text", text: "API Error: Request rejected (429) · Space Gateway is holding background work: every account used "
      + "today's share of its week (used today/allowance: lab 16%/14%, space_owner 8%/8%), so none runs out before its weekly reset. The operator's turns still run; "
      + "background work resumes at 2026-11-06 21:00 UTC." }] } });
  const held = [prompt("2026-11-06T04:13:20.000Z", "Targeted job application round"), paceHold, turnDuration("2026-11-06T04:14:58.000Z", 98_000)];
  const timeline = claudeTaskTimeline(held, false, observedAt);
  expect(timeline.tasks.at(-1)!.status).toBe("WAITING_FOR_INPUT");
  expect(timeline.paceHold).toEqual({ taskId: "prompt-2026-11-06T04:13:20.000Z", at: "2026-11-06T04:14:58.000Z", resumesAt: "2026-11-06T21:00:00.000Z" });
  expect(timeline.rateLimit).toEqual({ at: "2026-11-06T04:14:57.000Z", resetsAt: "2026-11-06T21:00:00.000Z", paceHold: true });
  // Without a turn_duration (the refusal ends the turn while the session idles) it is held too; an operator's interrupt is not.
  expect(claudeTaskTimeline(held.slice(0, 2), false, observedAt).paceHold?.resumesAt).toBe("2026-11-06T21:00:00.000Z");
  expect(claudeTaskTimeline([...held.slice(0, 2), prompt("2026-11-06T04:15:00.000Z", "[Request interrupted by user]")], false, observedAt).tasks.at(-1)!.status).toBe("INTERRUPTED");
  // Space types continue: the new turn runs, and the hold is gone.
  const resumed = claudeTaskTimeline([...held, prompt("2026-11-06T21:01:00.000Z", "continue"), assistant("2026-11-06T21:02:00.000Z"), turnDuration("2026-11-06T21:02:30.000Z", 90_000)], false, observedAt);
  expect(resumed.paceHold).toBeNull();
  expect(resumed.tasks.map((task) => task.status)).toEqual(["WAITING_FOR_INPUT", "COMPLETED"]);
  // A plain usage limit is no pace hold.
  const limit = line({ type: "assistant", timestamp: "2026-11-06T04:14:57.000Z", isApiErrorMessage: true, error: "rate_limit",
    message: { model: "<synthetic>", content: [{ type: "text", text: "All 2 Claude accounts in Space Gateway reached their usage limit. The first one is back in 40m (at 05:00)." }] } });
  expect(claudeTaskTimeline([held[0]!, limit, held[2]!], false, observedAt)).toMatchObject({ paceHold: null, tasks: [{ status: "COMPLETED" }] });
});

// Managed plans read each stage's end and final answer here (plan clipboard:t_7CKCjc3C7r).
it("returns every turn's answer until they pass a million characters together, the newest always (23/12: only the newest 8)", () => {
  const turn = (index: number, size: number) => {
    const at = (second: number) => `2026-10-21T01:${String(index).padStart(2, "0")}:0${second}.000Z`;
    return [prompt(at(0), `turn ${index}`), line({ type: "assistant", timestamp: at(1), message: { id: `m${index}`, model: "claude-haiku-4-5", content: [{ type: "text", text: "x".repeat(size) }] } }), turnDuration(at(2), 2_000)];
  };
  const answers = (...sizes: number[]) => claudeTaskTimeline(sizes.flatMap((size, index) => turn(index, size)), false, observedAt).turnResults!.map((result) => result.answer?.length);
  expect(answers(...Array.from({ length: 20 }, () => 10))).toHaveLength(20);
  expect(answers(10, 600_000, 400_000)).toEqual([600_000, 400_000]);
  expect(answers(10, 1_200_000)).toEqual([1_200_000]);
});

it("returns the newest turns' ends and final answers, and keeps an auto-compacted turn as one turn", () => {
  const said = (timestamp: string, id: string, text: string, extra: Record<string, unknown> = {}) =>
    line({ type: "assistant", timestamp, effort: "low", message: { id, model: "claude-haiku-4-5", content: [{ type: "text", text }] }, ...extra });
  const lines = [
    prompt("2026-10-21T01:00:00.000Z", "[space-plan:a] stage one"),
    said("2026-10-21T01:00:05.000Z", "m1", "Working."),
    prompt("2026-10-21T01:01:00.000Z", "This session is being continued from a previous conversation", { isCompactSummary: true }),
    said("2026-10-21T01:02:00.000Z", "m2", "Done."),
    said("2026-10-21T01:02:01.000Z", "m2", "```json\n{\"outcome\":\"COMPLETED\"}\n```"),
    turnDuration("2026-10-21T01:02:02.000Z", 122_000),
    prompt("2026-10-21T01:03:00.000Z", "[space-plan:b] stage two"),
    prompt("2026-10-21T01:03:05.000Z", [{ type: "text", text: "[Request interrupted by user]" }]),
    prompt("2026-10-21T01:04:00.000Z", "[space-plan:c] stage two again"),
    said("2026-10-21T01:04:10.000Z", "m3", "limit", { isApiErrorMessage: true, error: "rate_limit", quotaLimits: { resetsAt: 1792519200 } })
  ];
  const timeline = claudeTaskTimeline(lines, false, observedAt);
  expect(timeline.tasks.map(task => [task.title, task.status])).toEqual([
    ["[space-plan:a] stage one", "COMPLETED"], ["[space-plan:b] stage two", "INTERRUPTED"], ["[space-plan:c] stage two again", "INTERRUPTED"]]);
  expect(timeline.turnResults).toEqual([
    { taskId: "prompt-2026-10-21T01:00:00.000Z", ended: "COMPLETED", answer: "Done.\n```json\n{\"outcome\":\"COMPLETED\"}\n```", apiError: null, resetsAt: null },
    { taskId: "prompt-2026-10-21T01:03:00.000Z", ended: "INTERRUPTED", answer: null, apiError: null, resetsAt: null },
    // Only the idle session closes this one: not an end the transcript recorded.
    { taskId: "prompt-2026-10-21T01:04:00.000Z", ended: null, answer: null, apiError: "rate_limit", resetsAt: new Date(1792519200_000).toISOString() }
  ]);
  // 31/10 Cleo/Andy: Space Gateway's pool 429 has no quotaLimits; its wait is read from its words.
  const pool = claudeTaskTimeline([...lines, prompt("2026-10-31T07:06:51.000Z", "Mail Copilot run started"),
    said("2026-10-31T07:09:55.579Z", "m4", "API Error: Request rejected (429) · All 5 Claude accounts in Space Gateway reached their usage limit. The first one is back in 2h 5m (at 11:15).", { isApiErrorMessage: true, error: "rate_limit" })], false, observedAt);
  expect(pool.poolHold).toMatchObject({ taskId: "prompt-2026-10-31T07:06:51.000Z", stoppedAt: "2026-10-31T07:09:55.579Z" });
  expect(pool.rateLimit).toEqual({ at: "2026-10-31T07:09:55.579Z", resetsAt: "2026-10-31T09:14:55.579Z" });
});

async function fixture(options: { environ?: string; procStart?: string; ancestors?: number[]; session?: Record<string, unknown> } = {}) {
  const root = await mkdtemp(join(tmpdir(), "claude-native-turns-"));
  roots.push(root);
  const procRoot = join(root, "proc"), configDir = join(root, "space-claude");
  const cwd = "/opt/spaceapp/var/worktrees/space/wt-mv219m70-6bed9c";
  const chain = options.ancestors ?? [4000, 3000];
  const writeStat = async (pid: number, ppid: number, start = "100") => {
    await mkdir(join(procRoot, String(pid)), { recursive: true });
    const fields = ["S", String(ppid), ...Array.from({ length: 17 }, () => "0"), start];
    await writeFile(join(procRoot, String(pid), "stat"), `${pid} (claude (x)) ${fields.join(" ")}`);
  };
  await writeStat(5000, chain[0]!, "148353311");
  for (const [index, pid] of chain.entries()) await writeStat(pid, chain[index + 1] ?? 1);
  await writeFile(join(procRoot, "5000", "environ"),
    options.environ ?? "HOME=/var/lib/spaceapp-user\0SPACE_PANE_ID=pane:aOkhY3lGc3Pt\0SPACE_CLI_SESSION_ID=cli_session:IvjjxTLwxQvE\0");
  await mkdir(join(configDir, "sessions"), { recursive: true });
  await writeFile(join(configDir, "sessions", "5000.json"), JSON.stringify({
    pid: 5000, sessionId: nativeSessionId, cwd, procStart: options.procStart ?? "148353311", status: "busy", kind: "interactive", ...options.session
  }));
  await writeFile(join(configDir, "sessions", "5000.aaaa.key"), "secret");
  await mkdir(join(configDir, "projects", claudeProjectDirName(cwd)), { recursive: true });
  await writeFile(join(configDir, "projects", claudeProjectDirName(cwd), `${nativeSessionId}.jsonl`), [
    prompt("2026-10-10T07:00:00.000Z", "deploy the fix"),
    assistant("2026-10-10T07:00:05.000Z")
  ].join("\n") + "\n");
  return { procRoot, configDir };
}

const identity = { paneId: "pane:aOkhY3lGc3Pt", sessionId: "cli_session:IvjjxTLwxQvE", rootPid: 3000 };

it("reads only the Claude process that descends from the pane host and carries this Space session identity", async () => {
  const paths = await fixture();
  const result = await readClaudeNativeTurns(identity, { ...paths, now: () => new Date(observedAt) });
  expect(result).toMatchObject({ nativeSessionId, busy: true, status: "busy", waitingFor: null, statusUpdatedAt: null, modelId: "claude-opus-5-5", reasoningEffort: "xhigh" });
  expect(result!.tasks.map(task => [task.title, task.status])).toEqual([["deploy the fix", "RUNNING"]]);
  expect(claudeProjectDirName("/work/repo/worktrees/wt-mv219m70-6bed9c.1")).toBe("-work-repo-worktrees-wt-mv219m70-6bed9c-1");
});

it("parses a transcript again only when its size, mtime or busy flag changed, or after 10 minutes unread (CPU plan 4.5)", async () => {
  const paths = await fixture();
  const transcript = join(paths.configDir, "projects", claudeProjectDirName("/opt/spaceapp/var/worktrees/space/wt-mv219m70-6bed9c"), `${nativeSessionId}.jsonl`);
  const sessionFile = join(paths.configDir, "sessions", "5000.json");
  const read = async (minute: number) => (await readClaudeNativeTurns(identity, { ...paths, now: () => new Date(Date.parse(observedAt) + minute * 60_000) }))!;
  // Other words in the same bytes and mtime: only a cached timeline still names the earlier prompt.
  const mtime = new Date("2026-10-10T07:00:10.000Z");
  const rewrite = async (from: string, to: string) => {
    await writeFile(transcript, (await readFile(transcript, "utf8")).replace(from, to));
    await utimes(transcript, mtime, mtime);
  };
  await utimes(transcript, mtime, mtime);
  expect((await read(0)).tasks[0]!.title).toBe("deploy the fix");
  await rewrite("deploy the fix", "deploy the gap");
  expect((await read(1)).tasks.map((task) => [task.title, task.status, task.timing.observedAt]))
    .toEqual([["deploy the fix", "RUNNING", "2026-10-10T07:31:00.000Z"]]);
  await writeFile(sessionFile, JSON.stringify({ ...JSON.parse(await readFile(sessionFile, "utf8")), status: "idle" }));
  expect((await read(2)).tasks.map((task) => [task.title, task.status])).toEqual([["deploy the gap", "INTERRUPTED"]]);
  await rewrite("deploy the gap", "deploy the fix");
  expect((await read(3)).tasks[0]!.title).toBe("deploy the gap");
  expect((await read(14)).tasks[0]!.title).toBe("deploy the fix");
  await appendFile(transcript, `${prompt("2026-10-10T07:40:00.000Z", "and the docs")}\n`);
  expect((await read(15)).tasks.map((task) => task.title)).toEqual(["deploy the fix", "and the docs"]);
});

it("reports Claude's own live status: waiting with its reason, a finished turn with background shells as not busy, unknown values as null", async () => {
  const waiting = await readClaudeNativeTurns(identity, await fixture({ session: {
    status: "waiting", waitingFor: "  permission\n prompt ", statusUpdatedAt: Date.parse("2026-10-10T07:10:00.000Z")
  } }));
  expect(waiting).toMatchObject({ busy: false, status: "waiting", waitingFor: "permission prompt", statusUpdatedAt: "2026-10-10T07:10:00.000Z" });
  expect(waiting!.tasks.at(-1)!.status).toBe("INTERRUPTED");
  expect(await readClaudeNativeTurns(identity, await fixture({ session: { status: "shell" } }))).toMatchObject({ busy: false, status: "shell" });
  expect(await readClaudeNativeTurns(identity, await fixture({ session: { status: "idle", waitingFor: "stale" } })))
    .toMatchObject({ busy: false, status: "idle", waitingFor: null });
  expect(await readClaudeNativeTurns(identity, await fixture({ session: { status: "launching", statusUpdatedAt: "x" } })))
    .toMatchObject({ busy: false, status: null, statusUpdatedAt: null });
});

it("fails closed for another pane's session, a reused PID, or a process outside the pane host tree", async () => {
  expect(await readClaudeNativeTurns({ ...identity, sessionId: "cli_session:OtherSession1" }, await fixture())).toBeNull();
  expect(await readClaudeNativeTurns({ ...identity, paneId: "pane:OtherPane123" }, await fixture())).toBeNull();
  expect(await readClaudeNativeTurns(identity, await fixture({ procStart: "999" }))).toBeNull();
  expect(await readClaudeNativeTurns(identity, await fixture({ ancestors: [4000, 2000] }))).toBeNull();
  expect(await readClaudeNativeTurns({ ...identity, rootPid: null }, await fixture())).toBeNull();
});

it("validates the fixed launcher identity arguments", () => {
  expect(validClaudeTurnReadIdentity(identity)).toBe(true);
  expect(validClaudeTurnReadIdentity({ ...identity, paneId: "pane:../x" })).toBe(false);
  expect(validClaudeTurnReadIdentity({ ...identity, sessionId: "cli_session:a;b" })).toBe(false);
  expect(validClaudeTurnReadIdentity({ ...identity, rootPid: 1 })).toBe(false);
  expect(validClaudeTurnReadIdentity({ ...identity, rootPid: Number.NaN })).toBe(false);
});

it("reports Claude's saved session title, preferring a /rename title over its AI title", () => {
  const sessionId = nativeSessionId;
  const ai = (aiTitle: string) => line({ type: "ai-title", aiTitle, sessionId });
  const automatic = claudeTaskTimeline([
    prompt("2026-10-10T06:49:22.386Z", "Improve pane titles"),
    ai("Pane title summaries"),
    assistant("2026-10-10T06:49:30.000Z"),
    ai("Pane title summaries"),
  ], false, observedAt);
  expect([automatic.title, automatic.titleManual]).toEqual(["Pane title summaries", false]);
  expect(automatic.tasks).toHaveLength(1);
  const renamed = claudeTaskTimeline([
    ai("Pane title summaries"),
    line({ type: "custom-title", customTitle: "My pinned name", sessionId }),
    ai("Later automatic title"),
  ], false, observedAt);
  expect([renamed.title, renamed.titleManual]).toEqual(["My pinned name", true]);
  expect(claudeTaskTimeline([prompt("2026-10-10T06:49:22.386Z", "No title yet")], false, observedAt).title).toBeNull();
});

it("records the live Claude conversation on its task once a turn is written, so resume survives the process", async () => {
  const store = new InMemorySpaceStore();
  const room = store.createRoom({ name: "Claude native ref", initialPaneCount: 0 });
  const pane = store.createPane({ roomId: room.id, title: "Claude Code CLI", mode: "TERMINAL", terminalRuntimeId: "cli:claude", cwd: "/etc" });
  const session = store.createPaneCliSession({
    paneId: pane.id, roomId: room.id, runtimeId: "cli:claude", providerId: "anthropic", agentId: "claude",
    modelId: null, reasoningEffort: "medium", cwd: "/etc", status: "RUNNING", statusReason: "test session", isActive: true
  });
  const revisionId = session.cliTaskRevisionId!;
  const getRevision = vi.spyOn(store, "getCliTaskRevision");
  const record = createClaudeNativeRefRecorder(store);
  const turn = claudeTaskTimeline([prompt("2026-10-10T06:49:22.386Z", "continue")], true, observedAt).tasks;

  await record(session, { nativeSessionId, tasks: [] });
  expect(store.getCliTaskRevision(revisionId)?.nativeTaskRef ?? null).toBeNull();

  await record(session, { nativeSessionId, tasks: turn });
  expect(store.getCliTaskRevision(revisionId)?.nativeTaskRef).toBe(nativeSessionId);

  const readsAfterRecord = getRevision.mock.calls.length;
  await record(session, { nativeSessionId, tasks: turn });
  expect(getRevision.mock.calls.length).toBe(readsAfterRecord);
});

it("names the newest main-chain answer's whole request input as contextTokens, null after a compaction (scheduled-task /clear, 30/11)", () => {
  const usage = (timestamp: string, cacheRead: number, extra: Record<string, unknown> = {}) => line({ type: "assistant", timestamp, ...extra,
    message: { id: `msg-${timestamp}`, model: "claude-opus-5-5", content: [{ type: "text", text: "ok" }], usage: { input_tokens: 2, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: 1_000 } } });
  const lines = [prompt("2026-10-10T06:50:00.000Z", "Read the mail signals."), usage("2026-10-10T06:50:05.000Z", 150_000),
    usage("2026-10-10T06:50:06.000Z", 900_000, { isSidechain: true }), turnDuration("2026-10-10T06:50:07.000Z", 7_000)];
  expect(claudeTaskTimeline(lines, false, observedAt).contextTokens).toBe(151_002);
  expect(claudeTaskTimeline([...lines, line({ type: "system", subtype: "compact_boundary", timestamp: "2026-10-10T06:51:00.000Z" })], false, observedAt).contextTokens).toBeNull();
  expect(claudeTaskTimeline([prompt("2026-10-10T06:50:00.000Z", "hi")], false, observedAt).contextTokens).toBeNull();
});
