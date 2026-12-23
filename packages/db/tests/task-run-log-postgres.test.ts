// The full task run log (migration 0479, operator 18/12): reason codes, the sent prompt, CLI and model, ended time, the per-run events
// the trigger writes, and the reversible backfill of NO_REPORT runs whose pane had answered. Skips without Docker.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyPendingMigrations } from "../src/migration-runner.js";
import { loadMigrations } from "../src/migrations.js";
import { PostgresSpaceStore } from "../src/space-store.js";
import { disposablePostgresUnavailableReason, startDisposablePostgres, type DisposablePostgres } from "./support/disposable-postgres.js";

const unavailable = disposablePostgresUnavailableReason();
const owner = "user:taskrunlog";

describe.skipIf(unavailable !== null)(`Task run log on PostgreSQL${unavailable ? ` (skipped: ${unavailable})` : ""}`, () => {
  let server: DisposablePostgres;
  let pool: pg.Pool;
  const legacy: Record<string, string> = {};

  beforeAll(async () => {
    server = await startDisposablePostgres("taskrunlog");
    await server.createDatabase("space_task_run_log");
    pool = server.pool("space_task_run_log", 2);
    const all = await loadMigrations();
    const at = all.findIndex((migration) => migration.id === "0479_task_run_log");
    expect(at).toBeGreaterThan(0);
    const client = await pool.connect();
    try { await applyPendingMigrations(client, all.slice(0, at)); } finally { client.release(); }
    await pool.query("INSERT INTO users(id, email, role) VALUES ($1, 'taskrunlog@space.local', 'ADMIN')", [owner]);
    await pool.query(`INSERT INTO rooms(id,name,trace_id,owner_user_id,room_order) VALUES ('room:taskrunlog1','Alex','trace:taskrunlog1','${owner}',0);
      INSERT INTO panes(id,room_id,title,pane_name,mode,status,pane_order) VALUES ('pane:taskrunlog1','room:taskrunlog1','Claude','Andy','TERMINAL','IDLE',0)`);
    // Runs as N-1 left them: answered by a progress report, by a pruned report, only started, no report; failures from Space and from the agent.
    const run = async (key: string, status: string, report: string | null, reportAt: string | null, typed = true, detail = "Sent.") => {
      const row = await pool.query<{ id: string }>(`INSERT INTO task_runs (owner_user_id, task_id, task_title, pane_id, due_at, at, status, typed, detail, report, report_at)
        VALUES ($1, 'task:legacy', 'Legacy', 'pane:taskrunlog1', '2026-12-01T00:00:00Z', $2, $3, $4, $5, $6, $7) RETURNING id`,
        [owner, `2026-12-01T00:0${Object.keys(legacy).length}:00Z`, status, typed, detail, report, reportAt]);
      legacy[key] = String(row.rows[0]!.id);
    };
    await run("progress", "NO_REPORT", "Checked 53/53.", "2026-12-01T00:00:30Z");
    await run("pruned", "NO_REPORT", "Mail signals: read 4.", "2026-12-01T00:01:30Z");
    await run("started", "NO_REPORT", "Step 1: checking.", "2026-12-01T00:02:30Z");
    await run("silent", "NO_REPORT", null, null);
    await run("infra", "FAILED", "Run failed 30 min ago: No accounts are available in Space Gateway.; switch its model or restart it.", "2026-12-01T00:04:30Z");
    await run("agent", "FAILED", "Ticket portal down.", "2026-12-01T00:05:30Z");
    await run("route", "FAILED", null, null, false, "Failed: the task's pane no longer exists; rebind the task to an open pane.");
    await pool.query(`INSERT INTO pane_reports (owner_user_id, room_id, pane_id, at, source, status, summary) VALUES
      ($1, 'room:taskrunlog1', 'pane:taskrunlog1', '2026-12-01T00:00:30Z', 'AGENT', 'PROGRESS', 'Checked 53/53.'),
      ($1, 'room:taskrunlog1', 'pane:taskrunlog1', '2026-12-01T00:02:30Z', 'AGENT', 'STARTED', 'Step 1: checking.')`, [owner]);
    const client2 = await pool.connect();
    try { await applyPendingMigrations(client2, all); } finally { client2.release(); }
  }, 120_000);
  afterAll(async () => { await pool?.end(); await server?.stop(); });

  it("backfills answered NO_REPORT runs and every reason, keeping the old status in the run's events", async () => {
    const rows = new Map((await pool.query<{ id: string; status: string; reason: string | null; events: Array<Record<string, unknown>> }>(
      "SELECT id::text, status, reason, events FROM task_runs WHERE task_id = 'task:legacy'")).rows.map((row) => [row.id, row]));
    const of = (key: string) => rows.get(legacy[key]!)!;
    expect(Object.fromEntries(Object.keys(legacy).map((key) => [key, [of(key).status, of(key).reason]]))).toEqual({
      progress: ["SUCCEEDED", null], pruned: ["SUCCEEDED", null], started: ["NO_REPORT", "NO_REPORT_TIMEOUT"], silent: ["NO_REPORT", "NO_REPORT_TIMEOUT"],
      infra: ["FAILED", "INFRA_QUOTA"], agent: ["FAILED", "TASK_FAILED"], route: ["FAILED", "ROUTE"] });
    expect(of("progress").events).toEqual([expect.objectContaining({ status: "SUCCEEDED", from: "NO_REPORT", note: "backfill 0479" })]);
    // Reversible: the backfilled rows are the ones whose events say so.
    const reverted = await pool.query(`SELECT count(*)::int AS n FROM task_runs WHERE events @> '[{"note": "backfill 0479", "from": "NO_REPORT"}]'`);
    expect(reverted.rows[0]!.n).toBe(2);
  });

  it("logs a new run from its send to its report, with the prompt, CLI, model, reason and ended time", async () => {
    const store = new PostgresSpaceStore(pool);
    const task = await store.upsertTaskItem({ ownerUserId: owner, title: "Check the ticket", objective: "Check it.", status: "OPEN", source: "AGENT",
      paneId: "pane:taskrunlog1", roomId: "room:taskrunlog1", schedule: { recurrence: { kind: "INTERVAL", minutes: 120 }, timeZone: "UTC" } });
    const send = async (at: string) => {
      const due = (await store.getTaskItem(owner, task.id))!.schedule!.nextRunAt!;
      expect(await store.claimTaskSchedule(task.id, due, { nextRunAt: new Date(Date.parse(at) + 7_200_000).toISOString(), outcome: "Sent to the CLI.", status: "RUNNING",
        at, paneId: "pane:taskrunlog1", roomId: "room:taskrunlog1", input: "Check it.", runtimeId: "cli:codex", modelId: "gpt-5.5" })).toBe(true);
      return (await store.listTaskRuns(owner, { limit: 1, taskId: task.id })).runs[0]!;
    };
    const report = (at: string, status: string, summary: string, source: string, quota?: boolean) => store.noteTaskRunReport(owner, { paneId: "pane:taskrunlog1", at, status, summary, source, quota });

    const first = await send("2026-12-18T10:00:00.000Z");
    expect(first).toMatchObject({ status: "RUNNING", input: "Check it.", runtimeId: "cli:codex", modelId: "gpt-5.5", reason: null, endedAt: null,
      events: [expect.objectContaining({ status: "RUNNING", from: null, text: "Sent to the CLI.", paneId: "pane:taskrunlog1" })] });
    expect(await report("2026-12-18T10:30:00.000Z", "BLOCKED", "Run failed 30 min ago: Your requests to gpt-4o have exceeded token rate limit.", "AUTO", true)).toBe(true);
    const failed = (await store.listTaskRuns(owner, { limit: 1, taskId: task.id })).runs[0]!;
    expect(failed).toMatchObject({ status: "FAILED", reason: "INFRA_QUOTA" });
    expect(failed.endedAt).not.toBeNull();
    expect(failed.events.map((event) => [event.status, event.from])).toEqual([["RUNNING", null], ["FAILED", "RUNNING"]]);
    expect(failed.events[1]!.text).toMatch(/^Report: Run failed/);

    await send("2026-12-18T12:00:00.000Z");
    expect(await report("2026-12-18T12:05:00.000Z", "FAILED", "The portal refused the form.", "AGENT")).toBe(true);
    // A result given as a progress report, with no turn end, is an answer: SUCCEEDED at the 6 h settle, not NO_REPORT.
    await send("2026-12-18T14:00:00.000Z");
    await pool.query(`INSERT INTO pane_reports (owner_user_id, room_id, pane_id, at, source, status, summary) VALUES ($1, 'room:taskrunlog1', 'pane:taskrunlog1', '2026-12-18T14:01:00Z', 'AGENT', 'PROGRESS', 'Nothing new.')`, [owner]);
    expect(await report("2026-12-18T14:01:00.000Z", "PROGRESS", "Nothing new.", "AGENT")).toBe(true);
    await send("2026-12-18T16:00:00.000Z");
    expect(await store.settleTaskRuns("2026-12-18T22:00:01.000Z")).toBe(2);

    const page = await store.listTaskRuns(owner, { limit: 10, taskId: task.id });
    expect(page.runs.map((run) => [run.status, run.reason])).toEqual([["NO_REPORT", "NO_REPORT_TIMEOUT"], ["SUCCEEDED", null], ["FAILED", "TASK_FAILED"], ["FAILED", "INFRA_QUOTA"]]);
    expect(page.reasonCounts).toEqual({ NO_REPORT_TIMEOUT: 1, TASK_FAILED: 1, INFRA_QUOTA: 1 });
    expect((await store.listTaskRuns(owner, { limit: 10, taskId: task.id, reason: "INFRA_QUOTA" })).runs.map((run) => run.reportAt)).toEqual(["2026-12-18T10:30:00.000Z"]);
  });

  it("retries an INFRA_QUOTA run as its child, keeps the regular next run, keeps the task's runtime, and stops after TASK_QUOTA_RETRIES (migration 0480)", async () => {
    const store = new PostgresSpaceStore(pool);
    await pool.query(`INSERT INTO panes(id,room_id,title,pane_name,mode,status,pane_order) VALUES ('pane:taskrunlog2','room:taskrunlog1','Codex','Rita','TERMINAL','IDLE',1)`);
    const task = await store.upsertTaskItem({ ownerUserId: owner, title: "Quota retry", objective: "Retry me.", status: "OPEN", source: "AGENT", runtimeId: "cli:codex",
      paneId: "pane:taskrunlog2", roomId: "room:taskrunlog1", schedule: { recurrence: { kind: "DAILY", time: "09:00" }, timeZone: "UTC" } });
    expect(task.runtimeId).toBe("cli:codex");
    expect((await store.updateTaskItem(owner, task.id, { runtimeId: null })).runtimeId).toBeNull();
    await store.updateTaskItem(owner, task.id, { runtimeId: "cli:codex" });
    let clock = Date.now();
    const iso = (ms: number) => new Date(ms).toISOString();
    const sendAndFail = async () => {
      const due = (await store.getTaskItem(owner, task.id))!.schedule!.nextRunAt!;
      expect(await store.claimTaskSchedule(task.id, due, { nextRunAt: iso(clock + 86_400_000), outcome: "Sent to the CLI.", status: "RUNNING", at: iso(clock), paneId: "pane:taskrunlog2" })).toBe(true);
      expect(await store.noteTaskRunReport(owner, { paneId: "pane:taskrunlog2", at: iso(clock + 1_000), status: "FAILED", summary: "Run failed: Codex hit its usage limit.", source: "AUTO", quota: true })).toBe(true);
    };
    await sendAndFail();
    const regular = (await store.getTaskItem(owner, task.id))!.schedule!.nextRunAt!;
    const first = (await store.listTaskRuns(owner, { limit: 1, taskId: task.id })).runs[0]!;
    expect(first).toMatchObject({ status: "FAILED", reason: "INFRA_QUOTA" });
    // Too soon after the failure: no retry yet.
    expect(await store.retryQuotaTaskRuns(iso(Date.now() + 60_000))).toBe(0);
    for (let retry = 1; retry <= 3; retry += 1) {
      clock = Date.now() + retry * 11 * 60_000;
      expect(await store.retryQuotaTaskRuns(iso(clock))).toBe(1);
      expect((await store.getTaskItem(owner, task.id))!.schedule!.nextRunAt).toBe(iso(clock));
      await sendAndFail();
      // The retry gave the regular next run back, never its own claim's.
      expect((await store.getTaskItem(owner, task.id))!.schedule!.nextRunAt).toBe(regular);
    }
    expect(await store.retryQuotaTaskRuns(iso(Date.now() + 60 * 60_000))).toBe(0);
    const page = await store.listTaskRuns(owner, { limit: 10, taskId: task.id });
    expect(page.runs.map((run) => run.id)).toEqual([first.id]);
    expect(page.runs[0]!.steps.map((step) => [step.parentRunId, step.status, step.reason])).toEqual(Array(3).fill([first.id, "FAILED", "INFRA_QUOTA"]));
  });
});
