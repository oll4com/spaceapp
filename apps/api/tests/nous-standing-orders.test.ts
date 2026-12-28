import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { nousSettingsSchema, type ClipboardItem, type NousDecision, type NousGlobalHold, type Pane, type Room, type SpaceNotification, type TaskItem } from "@space/contracts";
import { InMemoryNousFollowupsRepository, InMemoryNousPaneCloseoutsRepository, InMemoryNousPlanMarksRepository, InMemoryNousPaneWatchRepository, type NousPaneCheck, type NousPaneSummaryRow, type PaneReport } from "@space/db";
import type { DashboardAgentsSample } from "../src/room-routes.js";
import type { BoardPaneInput } from "../src/nous/pane-board.js";
import { closeoutSince, closeoutSkipReason, createStandingOrders, parkedPane, questionOpen, keptOpenForTask, NOUS_SAVE_RETRY_TEXT, NOUS_SAVE_TEXT, NOUS_SWEEP_PANE_TITLE, paneBoundToWork, paneHasPendingTask, panePendingWorktrees, savesToMemory, verifyMemorySave, worktreeHasPendingDeliverables, WORKTREE_CLEAN_TTL_MS, type CloseoutBrowser, type StandingOrdersDeps, type SweepRequest } from "../src/nous/standing-orders.js";
import { createPaneChangeLog, paneParts } from "../src/nous/pane-change-log.js";
import { createPaneSaves } from "../src/nous/last-answer.js";
import { taskRunPanes } from "../src/nous/pane-later-holds.js";
import { nousUtilization } from "../src/nous/utilization.js";
import { itemActed, type NousTurnItem } from "../src/nous/turn-items.js";
import { deferralLines, localDayHour, renderDailyReview, requestKey, type NousDeferral } from "../src/nous/daily-review.js";
import { createNousFollowups } from "../src/nous/followups.js";
import { promptsComing } from "../src/nous/requests-waiting.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";
import { awaitsOperator, reportSettled, workOpen } from "../src/nous/save-request.js";
import { noteOperatorPaneInput, operatorPromptedLast } from "../src/queue-operator-grants.js";
import { noteSpacePrompt } from "../src/space-prompts.js";
import { noteSpaceWorkPrompt } from "../src/cli-prompt-submit.js";
import { buildPlanMap } from "../src/nous/plan-map.js";
import type { NousTurnFacts, RoomAgentEvent } from "@space/contracts";

// Standing orders (operator orders 2026-10-21): Space brings finished panes and stalled plans to Nous every tick, in code.
const owner = "user:operator";
const T0 = Date.parse("2026-10-21T10:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();
const MIN = 60_000;
const room = { id: "room:main0001", name: "Main", kind: "WORKSPACE", ownerUserId: owner, archivedAt: null, order: 1 } as unknown as Room;
const cli = (id: string, name: string, extra: Partial<Pane> = {}) => ({ id, roomId: room.id, paneName: name, title: name, mode: "TERMINAL", terminalRuntimeId: "cli:claude", isClosed: false, ...extra }) as unknown as Pane;
const andy = cli("pane:andy0001", "Andy");
const plan = (id: string, paneId: string | null, percent: number, lastProgressAt: string, steps: string[] = ["PENDING"]) => ({
  id, title: `Plan ${id.slice(-1)}`, text: "", progressPercentage: percent, paneId, lastProgressAt, createdAt: lastProgressAt, executionStatus: "IN_PROGRESS",
  steps: steps.map((status, index) => ({ id: `step-${index + 1}`, order: index + 1, title: `Step ${index + 1}`, status, progress: 0, agent: null, notes: null, proof: null, startedAt: null, completedAt: null }))
}) as unknown as ClipboardItem;
const report = (paneId: string, at: string, summary: string, body: string | null = null): PaneReport =>
  ({ id: `report:${at}`, roomId: room.id, paneId, at, source: "AUTO", status: "TURN_END", summary, body, planId: null, step: null, percent: null, ticket: null, next: null, needs: null });

type PaneState = { pane: Pane; state: string; since: string | null; reason?: string };
const sample = (panes: PaneState[]): DashboardAgentsSample => ({
  data: panes.map((entry) => entry.pane), sampledAt: iso(T0),
  activity: Object.fromEntries(panes.map((entry) => [entry.pane.id, entry.state])) as never,
  details: Object.fromEntries(panes.map((entry) => [entry.pane.id, { status: entry.state, since: entry.since, source: "native", ...(entry.reason ? { reason: entry.reason } : {}) }])) as never
});
const input = (pane: Pane, state: string, extra: Partial<BoardPaneInput> = {}): BoardPaneInput =>
  ({ room, pane, state, model: null, report: null, plan: null, check: null, notifications: [], decisions: [], copilotItems: [], ...extra });
const check = (verdict: NousPaneCheck["verdict"], nextCheckAt: string | null = null): NousPaneCheck => ({ paneId: andy.id, roomId: room.id, checkedAt: iso(T0 - 10 * MIN), verdict, note: null, nextCheckAt });
const task = (paneId: string | null, schedule: unknown = { kind: "DAILY" }): TaskItem => ({ id: "task:digest001", title: "Daily digest", paneId, roomId: room.id, schedule, status: "OPEN" }) as unknown as TaskItem;
const card = (updatedAt: string) => ({ id: "notification:card0001", source: "NOUS", kind: "NEEDS_HANDS", severity: "ATTENTION", status: "OPEN", paneId: andy.id, roomId: room.id,
  dedupeKey: `nous:pane:${andy.id}`, title: "Sign in to GitLab", payload: {}, updatedAt }) as unknown as SpaceNotification;
const summary = (waitsOn: NousPaneSummaryRow["waitsOn"], generatedAt: string): NousPaneSummaryRow =>
  ({ id: "1", paneId: andy.id, roomId: room.id, fingerprint: "f", line: "…", waitsOn, needsOperator: waitsOn === "OPERATOR", until: null, detail: null, model: null, source: "FALLBACK", batchId: null, generatedAt, inputReportId: null, tokensIn: null, tokensOut: null }) as never;

describe("finished panes (close-out candidates)", () => {
  it("lists every pane type once nobody used it 30 minutes: its record, its browser and its playback count as use; a held browser keeps its pane (operator 27/10)", () => {
    const web = cli("pane:web00001", "Web", { mode: "BROWSER", terminalRuntimeId: null, updatedAt: iso(T0 - 90 * MIN) } as Partial<Pane>);
    const shell = cli("pane:sh000001", "Shell", { terminalRuntimeId: "shell", updatedAt: iso(T0 - 90 * MIN) } as Partial<Pane>);
    const tube = cli("pane:tube0001", "Tube", { mode: "YOUTUBE", terminalRuntimeId: null, updatedAt: iso(T0 - 90 * MIN) } as Partial<Pane>);
    const browser = (patch: Partial<CloseoutBrowser> = {}): CloseoutBrowser => ({ tabs: 2, held: null, activeAt: iso(T0 - 40 * MIN), ...patch });
    const base = { since: () => null, tasks: [], executions: [], summaries: [], now: T0, finishedAfterMs: 30 * MIN };
    expect(savesToMemory(andy)).toBe(true);
    expect([web, shell, tube].map(savesToMemory)).toEqual([false, false, false]);
    expect(savesToMemory(cli("pane:job00001", "Jo", { mode: "JOB_APPLY", terminalRuntimeId: "cli:claude" } as Partial<Pane>))).toBe(true);
    // Unused 40 minutes: listed; its browser on screen 5 minutes ago (the tab polls and frames stamp it): fresh.
    expect(closeoutSkipReason(input(web, "idle"), { ...base, browsers: new Map([[web.id, browser()]]) })).toBeNull();
    expect(closeoutSince(input(web, "idle"), { ...base, browsers: new Map([[web.id, browser()]]) })).toBe(iso(T0 - 40 * MIN));
    expect(closeoutSkipReason(input(web, "idle"), { ...base, browsers: new Map([[web.id, browser({ activeAt: iso(T0 - 5 * MIN) })]]) })).toBe("fresh");
    // A browser someone holds stays open: a handoff, a control lease, a Vault fence, or a read that failed; an unreadable browser list lists no browser.
    for (const held of ["handoff", "control", "vault", "unknown"] as const) {
      expect(closeoutSkipReason(input(web, "idle"), { ...base, browsers: new Map([[web.id, browser({ held })]]) })).toBe("browser-held");
    }
    expect(closeoutSkipReason(input(web, "idle"), { ...base, browsers: null })).toBe("unknown");
    expect(closeoutSkipReason(input(andy, "done"), { ...base, since: () => iso(T0 - 31 * MIN), browsers: null })).toBeNull();
    // A CLI pane whose browser is under a handoff is not finished either.
    expect(closeoutSkipReason(input(andy, "done"), { ...base, since: () => iso(T0 - 31 * MIN), browsers: new Map([[andy.id, browser({ held: "handoff" })]]) })).toBe("browser-held");
    // A video playing 2 minutes ago keeps its YouTube pane; a plain shell goes by its record; a pane changed 5 minutes ago is fresh.
    expect(closeoutSkipReason(input(tube, "idle"), { ...base, usedAt: new Map([[tube.id, iso(T0 - 2 * MIN)]]) })).toBe("fresh");
    expect(closeoutSkipReason(input(tube, "idle"), base)).toBeNull();
    expect(closeoutSkipReason(input(shell, "idle"), base)).toBeNull();
    expect(closeoutSkipReason(input(shell, "working"), base)).toBe("busy");
    expect(closeoutSkipReason(input({ ...web, updatedAt: iso(T0 - 5 * MIN) } as Pane, "idle"), base)).toBe("fresh");
    // The same keep-open rules hold: the Mail Copilot always runs, a KEEP_OPEN check and an open notification keep any pane.
    expect(closeoutSkipReason(input(web, "idle", { check: { ...check("KEEP_OPEN", iso(T0 + 60 * MIN)), paneId: web.id } }), base)).toBe("keep-open");
    expect(closeoutSkipReason(input(web, "idle", { notifications: [{ id: "n1" } as SpaceNotification] }), base)).toBe("waiting-operator");
  });

  it("names a CLI pane done or idle 30 minutes with nothing waiting on it, and why every other pane is skipped", () => {
    const base = { since: () => iso(T0 - 31 * MIN), tasks: [], executions: [], summaries: [], now: T0, finishedAfterMs: 30 * MIN };
    expect(closeoutSkipReason(input(andy, "done"), base)).toBeNull();
    expect(closeoutSkipReason(input(andy, "idle"), base)).toBeNull();
    expect(closeoutSkipReason(input(andy, "working"), base)).toBe("busy");
    expect(closeoutSkipReason(input(andy, "waiting"), base)).toBe("busy");
    expect(closeoutSkipReason(input(andy, "done"), { ...base, since: () => iso(T0 - 10 * MIN) })).toBe("fresh");
    expect(closeoutSkipReason(input(andy, "done"), { ...base, since: () => null })).toBe("unknown");
    // Operator 30/11 (W49 step 2b): a CLI pane that never reported counts from its last update when the dashboard has no since; one with a report stays unknown.
    const quiet = { ...andy, updatedAt: iso(T0 - 31 * MIN) } as Pane;
    expect(closeoutSkipReason(input(quiet, "idle"), { ...base, since: () => null })).toBeNull();
    expect(closeoutSkipReason(input({ ...andy, updatedAt: iso(T0 - 10 * MIN) } as Pane, "idle"), { ...base, since: () => null })).toBe("fresh");
    expect(closeoutSkipReason(input(quiet, "idle", { report: report(andy.id, iso(T0 - 40 * MIN), "Done") }), { ...base, since: () => null })).toBe("unknown");
    // Every pane type is a candidate (operator 27/10 «όλα του τύπου Panes»): a browser and a plain shell unused 30 minutes too.
    expect(closeoutSkipReason(input(cli("pane:web00001", "Web", { mode: "BROWSER" } as Partial<Pane>), "idle"), base)).toBeNull();
    expect(closeoutSkipReason(input(cli("pane:sh000001", "Shell", { terminalRuntimeId: "shell" } as Partial<Pane>), "idle"), base)).toBeNull();
    // The operator's own pane is closed like any other once its task is done (operator order 2026-10-24).
    expect(closeoutSkipReason(input(andy, "done", { check: check("OPERATOR_TEST") }), base)).toBeNull();
    expect(closeoutSkipReason(input(andy, "done", { check: check("OPERATOR_TEST") }), { ...base, closeOperatorPanes: false })).toBe("operator-test");
    expect(closeoutSkipReason(input(andy, "done", { check: check("KEEP_OPEN", iso(T0 + 60 * MIN)) }), base)).toBe("keep-open");
    // Operator 18/12: a dated wait closes the pane (its reopen task brings it back).
    expect(closeoutSkipReason(input(andy, "done", { check: check("WAITING_DATE", iso(T0 + 60 * MIN)) }), base)).toBeNull();
    // A kept pane whose next check passed is back on the list; OK_WORKING never keeps one.
    expect(closeoutSkipReason(input(andy, "done", { check: check("KEEP_OPEN", iso(T0 - MIN)) }), base)).toBeNull();
    expect(closeoutSkipReason(input(andy, "done", { check: check("OK_WORKING") }), base)).toBeNull();
    expect(closeoutSkipReason(input(andy, "done", { notifications: [{ id: "n1" } as SpaceNotification] }), base)).toBe("waiting-operator");
    expect(closeoutSkipReason(input(andy, "done", { decisions: [{ id: "d1" } as NousDecision] }), base)).toBe("waiting-operator");
    // E (operator 15/12): an operator card unanswered 4+ h hands the pane to Nous to close (its cards move to Needs you); a decision beside it still holds it.
    const ask = (age: number, patch: Partial<SpaceNotification> = {}) => ({ id: "n2", source: "AGENT", kind: "NEEDS_YOU", severity: "ATTENTION", paneId: andy.id, roomId: andy.roomId,
      dedupeKey: `agent:needs-you:${andy.id}`, updatedAt: iso(T0 - age), ...patch } as SpaceNotification);
    expect(closeoutSkipReason(input(andy, "done", { notifications: [ask(3 * 60 * MIN)] }), base)).toBe("waiting-operator");
    expect(closeoutSkipReason(input(andy, "done", { notifications: [ask(5 * 60 * MIN)] }), base)).toBe("operator-park");
    expect(closeoutSkipReason(input(andy, "done", { notifications: [ask(5 * 60 * MIN)], decisions: [{ id: "d1" } as NousDecision] }), base)).toBe("waiting-operator");
    // Live 15/12 (Google Cloud billing, Unblock relay: CLI at "Waiting for input" 6 h): a waiting CLI parks too; without an old card it stays busy.
    expect(closeoutSkipReason(input(andy, "waiting", { notifications: [ask(5 * 60 * MIN)] }), base)).toBe("operator-park");
    expect(closeoutSkipReason(input(andy, "waiting", { notifications: [ask(3 * 60 * MIN)] }), base)).toBe("busy");
    // A copilot's alert is no carried ask: it keeps the pane (live 15/12: Security Copilot 9's SECURITY_CRITICAL, 18 h old).
    expect(closeoutSkipReason(input(andy, "done", { notifications: [ask(5 * 60 * MIN, { source: "SECURITY_COPILOT", kind: "SECURITY_CRITICAL", dedupeKey: null })] }), base)).toBe("waiting-operator");
    // Only Nous's own card waits: Nous re-checks it once pane and card are both 30 minutes old; another notification beside it still waits.
    expect(closeoutSkipReason(input(andy, "done", { notifications: [card(iso(T0 - 31 * MIN))] }), base)).toBe("card-check");
    expect(closeoutSkipReason(input(andy, "done", { notifications: [card(iso(T0 - 10 * MIN))] }), base)).toBe("waiting-operator");
    expect(closeoutSkipReason(input(andy, "done", { notifications: [card(iso(T0 - 31 * MIN))] }), { ...base, since: () => iso(T0 - 10 * MIN) })).toBe("waiting-operator");
    expect(closeoutSkipReason(input(andy, "done", { notifications: [card(iso(T0 - 31 * MIN)), { id: "n1" } as SpaceNotification] }), base)).toBe("waiting-operator");
    expect(closeoutSkipReason(input(andy, "done", { notifications: [card(iso(T0 - 31 * MIN))], check: check("WAITING_OPERATOR", iso(T0 + 60 * MIN)) }), base)).toBe("keep-open");
    // A task pane closes too (the scheduler reopens it), unless its task runs within the hour (operator order 2026-10-24), a recurring one within 6 h (operator 15/12, C).
    expect(closeoutSkipReason(input(andy, "done"), { ...base, tasks: [task(andy.id)] })).toBeNull();
    expect(closeoutSkipReason(input(andy, "done"), { ...base, tasks: [task(andy.id, { kind: "DAILY", nextRunAt: iso(T0 + 30 * MIN) })] })).toBe("task");
    expect(closeoutSkipReason(input(andy, "done"), { ...base, tasks: [task(andy.id, { kind: "DAILY", nextRunAt: iso(T0 + 3 * 60 * MIN) })] })).toBe("task");
    expect(closeoutSkipReason(input(andy, "done"), { ...base, tasks: [task(andy.id, { kind: "DAILY", nextRunAt: iso(T0 + 7 * 60 * MIN) })] })).toBeNull();
    // Step log 12/12 (idle panes RED 00-10h): Nous's mark keeping a pane for its scheduled task holds nothing, the scheduler reopens it; another reason still holds.
    const kept = (note: string, verdict: NousPaneCheck["verdict"] = "KEEP_OPEN") => ({ check: { ...check(verdict, iso(T0 + 23 * 60 * MIN)), note } });
    const daily = [task(andy.id, { kind: "DAILY", nextRunAt: iso(T0 + 7 * 60 * MIN) })];
    expect(closeoutSkipReason(input(andy, "done", kept("Bound to daily task \"disk2 growth watch\"; reopens at next run.")), { ...base, tasks: daily })).toBeNull();
    expect(closeoutSkipReason(input(andy, "done", kept("Idle, bound to spaceapp-mcp task; nothing new.", "WAITING_DATE")), { ...base, tasks: daily })).toBeNull();
    expect(closeoutSkipReason(input(andy, "done", kept("Bound to daily task.", "WAITING_OTHER")), { ...base, tasks: daily })).toBe("keep-open");
    expect(closeoutSkipReason(input(andy, "done", kept("Bound to daily task.")), { ...base, tasks: [task(andy.id, { kind: "DAILY", nextRunAt: iso(T0 + 30 * MIN) })] })).toBe("task");
    expect(closeoutSkipReason(input(andy, "done", kept("Bound to daily task.")), base)).toBe("keep-open");
    expect(closeoutSkipReason(input(andy, "done", kept("Engineer Copilot lead pane; keep open.")), { ...base, tasks: daily })).toBe("keep-open");
    expect(closeoutSkipReason(input(andy, "done", kept("Bound to daily task.", "BLOCKED")), { ...base, tasks: daily })).toBe("keep-open");
    // Operator 13/12 (Hugo "kept for its next dated check", Oscar running a task in place of its own pane): a pane a task's run prompted last closes once it finished, whatever the note.
    const ran = { ...base, taskRunAt: new Map([[andy.id, T0 - 40 * MIN]]) };
    expect(closeoutSkipReason(input(andy, "done", kept("Daily check done; kept for its next dated check.")), ran)).toBeNull();
    expect(closeoutSkipReason(input(andy, "done", kept("Cycle ended, the daily job stays scheduled.", "WAITING_DATE")), ran)).toBeNull();
    expect(closeoutSkipReason(input(andy, "done", kept("Waits for the vendor.", "WAITING_OTHER")), ran)).toBe("keep-open");
    // Work prompted after the run, a run still going (finished before it) or no run keep the mark; a task due within the hour still holds the pane.
    expect(closeoutSkipReason(input(andy, "done", kept("Kept for step 3.")), { ...ran, promptedAt: () => T0 - 35 * MIN })).toBe("keep-open");
    expect(closeoutSkipReason(input(andy, "done", kept("Kept for step 3.")), { ...ran, taskRunAt: new Map([[andy.id, T0 - 20 * MIN]]) })).toBe("keep-open");
    expect(closeoutSkipReason(input(andy, "done", kept("Kept for step 3.")), base)).toBe("keep-open");
    expect(closeoutSkipReason(input(andy, "done", kept("Kept for step 3.", "WAITING_OPERATOR")), ran)).toBe("keep-open");
    expect(closeoutSkipReason(input(andy, "done", kept("Kept.")), { ...ran, tasks: [task(andy.id, { kind: "DAILY", nextRunAt: iso(T0 + 30 * MIN) })] })).toBe("task");
    // REVIEW 15/12: a WAITING_DATE mark on a finished pane whose verified save covers its last work passes to the close; unsaved, KEEP_OPEN or WAITING_OPERATOR still hold.
    const saved = { ...base, saved: (id: string) => id === andy.id };
    expect(closeoutSkipReason(input(andy, "done", kept("Idle; disk cleanup done.", "WAITING_DATE")), saved)).toBeNull();
    // Pane Watch step 6: unsaved, a mark 23 h away holds no more either; the save is asked first, as for any finished pane.
    expect(closeoutSkipReason(input(andy, "done", kept("Idle; disk cleanup done.", "WAITING_DATE")), base)).toBeNull();
    expect(closeoutSkipReason(input(andy, "done", kept("Kept for step 3.")), saved)).toBe("keep-open");
    expect(closeoutSkipReason(input(andy, "done", kept("Waits on the operator.", "WAITING_OPERATOR")), saved)).toBe("keep-open");
    // Copilot-style panes run a CLI and close the same way.
    expect(closeoutSkipReason(input(cli("pane:mkt00001", "Kate", { mode: "MARKETING_COPILOT" } as Partial<Pane>), "idle"), base)).toBeNull();
    // ...unless it still owns an approved post scheduled, or that could not be read (operator rule 9/11).
    expect(closeoutSkipReason(input(cli("pane:mkt00001", "Kate", { mode: "MARKETING_COPILOT" } as Partial<Pane>), "idle"), { ...base, scheduled: new Set(["pane:mkt00001"]) })).toBe("scheduled");
    expect(closeoutSkipReason(input(cli("pane:mkt00001", "Kate", { mode: "MARKETING_COPILOT" } as Partial<Pane>), "idle"), { ...base, scheduled: null })).toBe("scheduled");
    // 29/11: Nous closed Job Copilot 68 as finished with 89 applications queued; a Job Copilot pane with a queue is not finished either.
    const job = cli("pane:job00001", "Hugo", { mode: "JOB_APPLY" } as Partial<Pane>);
    expect(closeoutSkipReason(input(job, "idle"), { ...base, scheduled: new Set([job.id]) })).toBe("scheduled");
    expect(closeoutSkipReason(input(job, "idle"), { ...base, scheduled: new Set() })).toBeNull();
    // The Mail Copilot always runs: never a finished pane, however long it idles (operator 2026-10-27).
    expect(closeoutSkipReason(input(cli("pane:mail0001", "Emma", { mode: "MAIL_COPILOT" } as Partial<Pane>), "idle"), { ...base, since: () => iso(T0 - 3 * 24 * 60 * MIN) })).toBe("always-on");
    expect(closeoutSkipReason(input(andy, "done"), { ...base, tasks: [task(andy.id, null), task("pane:other001")] })).toBeNull();
    expect(closeoutSkipReason(input(andy, "done"), { ...base, executions: [{ planId: "clipboard:x", paneId: andy.id }] })).toBe("managed");
    expect(closeoutSkipReason(input(andy, "done", { plan: plan("clipboard:a", andy.id, 60, iso(T0 - 5 * 3_600_000), ["COMPLETED", "PENDING"]) }), base)).toBe("plan-open");
    expect(closeoutSkipReason(input(andy, "done", { plan: plan("clipboard:a", andy.id, 100, iso(T0 - 5 * 3_600_000), ["COMPLETED"]) }), base)).toBeNull();
    expect(closeoutSkipReason(input(andy, "done", { plan: plan("clipboard:a", andy.id, 70, iso(T0 - 5 * 3_600_000), []) }), base)).toBe("plan-open");
    // The board's wait holds while the pane is fresh; a pane finished 30 minutes goes back to Nous to re-check it.
    expect(closeoutSkipReason(input(andy, "done"), { ...base, summaries: [summary("OPERATOR", iso(T0 - 5 * MIN))] })).toBe("board-check");
    expect(closeoutSkipReason(input(andy, "done"), { ...base, since: () => iso(T0 - 10 * MIN), summaries: [summary("OPERATOR", iso(T0 - 5 * MIN))] })).toBe("board-waits");
    expect(closeoutSkipReason(input(andy, "done"), { ...base, summaries: [summary("OPERATOR", iso(T0 - 60 * MIN))] })).toBeNull();
    expect(closeoutSkipReason(input(andy, "done"), { ...base, summaries: [summary("NONE", iso(T0 - 5 * MIN))] })).toBeNull();
    expect(keptOpenForTask(andy.id, [task(andy.id)])?.title).toBe("Daily digest");
  });

  it("plan clipboard:CTVaL1V3kAFM step 9: the step a reason's text names (CLOSEOUT_NEXT) frees the pane", () => {
    const base = { since: () => iso(T0 - 31 * MIN), tasks: [] as TaskItem[], executions: [], summaries: [] as NousPaneSummaryRow[], now: T0, finishedAfterMs: 30 * MIN };
    const reason = (extra: Partial<BoardPaneInput> = {}, ctx: Partial<typeof base> & { pendingWorktrees?: Set<string> } = {}) => closeoutSkipReason(input(andy, "done", extra), { ...base, ...ctx });
    // keep-open: an OK_WORKING verdict clears it.
    expect([reason({ check: check("KEEP_OPEN", iso(T0 + 60 * MIN)) }), reason({ check: check("OK_WORKING") })]).toEqual(["keep-open", null]);
    // Operator 18/12: any dated wait keeps no CLI pane open (it saves, closes, its reopen task brings it back); KEEP_OPEN still holds.
    expect([reason({ check: check("WAITING_DATE", iso(T0 + 13 * 60 * MIN)) }), reason({ check: check("WAITING_DATE", iso(T0 + 2 * 60 * MIN)) })]).toEqual([null, null]);
    // Operator 21/12: a wait for someone else with no date holds it as KEEP_OPEN does; never a date park.
    expect([reason({ check: check("WAITING_OTHER", iso(T0 + 60 * MIN)) }), reason({ check: check("WAITING_OTHER", iso(T0 - MIN)) })]).toEqual(["keep-open", null]);
    // card-check: the card resolved frees it; still the operator's, WAITING_OPERATOR with a next check holds it as Nous's own mark.
    const own = [card(iso(T0 - 31 * MIN))];
    expect([reason({ notifications: own }), reason(), reason({ notifications: own, check: check("WAITING_OPERATOR", iso(T0 + 60 * MIN)) })]).toEqual(["card-check", null, "keep-open"]);
    // task: marked done, its schedule removed, or bound to another pane.
    const due = task(andy.id, { kind: "DAILY", nextRunAt: iso(T0 + 30 * MIN) });
    expect([due, { ...due, status: "DONE" }, { ...due, schedule: null }, { ...due, paneId: "pane:other001" }].map((item) => reason({}, { tasks: [item as TaskItem] }))).toEqual(["task", null, null, null]);
    // pending-deliverables: committed and delivered.
    expect([reason({}, { pendingWorktrees: new Set([andy.id]) }), reason({}, { pendingWorktrees: new Set() })]).toEqual(["pending-deliverables", null]);
    // plan-open: the step recorded done; what the plan waits on keeps it (operator 15/12), save a date (operator 18/12: it closes, a task reopens it).
    const open = plan("clipboard:a", andy.id, 60, iso(T0 - 5 * 3_600_000), ["COMPLETED", "PENDING"]);
    expect([reason({ plan: open }), reason({ plan: plan("clipboard:a", andy.id, 100, iso(T0 - MIN), ["COMPLETED", "COMPLETED"]) }),
      reason({ plan: { ...open, waitsOn: { kind: "DATE", what: "the release", until: iso(T0 + 24 * 3_600_000) } } as ClipboardItem }),
      reason({ plan: { ...open, waitsOn: { kind: "THIRD_PARTY", what: "the vendor" } } as ClipboardItem })]).toEqual(["plan-open", null, null, "plan-open"]);
    // awaits-operator: answered, its next answer asks nothing (Φ1.5: its needs-you report asks, never its answer's words).
    expect([reason({ report: { ...report(andy.id, iso(T0 - 31 * MIN), "Which of the two do you want?"), source: "AGENT", status: "NEEDS_YOU" } }), reason({ report: report(andy.id, iso(T0 - 31 * MIN), "Applied option A.") })]).toEqual(["awaits-operator", null]);
    // board-waits: the wait its text names passes, then its line asks for Nous's check.
    const waits = [summary("OPERATOR", iso(T0 - 5 * MIN))];
    expect([reason({}, { since: () => iso(T0 - 10 * MIN), summaries: waits }), reason({}, { summaries: waits })]).toEqual(["board-waits", "board-check"]);
  });

  it("operator 15/12 nous_msg:7e13ef86: a done pane whose linked plan has a step not done is never a finished pane, whatever the step waits on (replaces R10-3)", async () => {
    // Felix/Bob (plan o8J59R37ZYv8: step 2 waits on a ticket, 3-4 pending) and Hugo (plan DRPk21upxlq0: step 8 waits on a ticket) were told to save and close.
    const base = { since: () => iso(T0 - 31 * MIN), tasks: [], executions: [], summaries: [], now: T0, finishedAfterMs: 30 * MIN };
    const felix = plan("clipboard:o8J59R37ZYv8", andy.id, 25, iso(T0 - 5 * 3_600_000), ["COMPLETED", "BLOCKED", "PENDING", "PENDING"]);
    const hugo = plan("clipboard:DRPk21upxlq0", andy.id, 45, iso(T0 - 5 * 3_600_000), ["COMPLETED", "BLOCKED", "IN_PROGRESS", "PENDING"]);
    const waiting = (waitsOn: unknown) => input(andy, "done", { plan: { ...felix, waitsOn } as ClipboardItem });
    for (const waitsOn of [{ kind: "THIRD_PARTY", what: "ticket ef46", until: null }, { kind: "PROMOTE", what: "the 18:15 promote", until: null }])
      expect(closeoutSkipReason(waiting(waitsOn), base)).toBe("plan-open");
    // Operator 18/12 16:45Z: a date is the one wait that closes it; space_close_pane adds the task that reopens it.
    expect(closeoutSkipReason(waiting({ kind: "DATE", what: "Monday", until: iso(T0 + 60 * MIN) }), base)).toBeNull();
    expect(closeoutSkipReason(input(andy, "done", { plan: hugo }), { ...base, summaries: [summary("PROMOTE", iso(T0 - 5 * MIN))] })).toBe("plan-open");
    expect(closeoutSkipReason(input(andy, "done", { plan: { ...felix, dependsOn: ["clipboard:b"] } as ClipboardItem }), { ...base, plans: [plan("clipboard:b", null, 40, iso(T0))] })).toBe("plan-open");
    // Nous's own WAITING_DATE mark lets it close while its plan is open (operator 18/12); a KEEP_OPEN mark does not.
    const mark = { verdict: "WAITING_DATE", nextCheckAt: iso(T0 + 60 * MIN), note: "waits on ticket ef46" } as NousPaneCheck;
    expect(closeoutSkipReason(input(andy, "done", { plan: hugo, check: mark }), { ...base, saved: () => true })).toBeNull();
    expect(closeoutSkipReason(input(andy, "done", { plan: hugo, check: { ...mark, verdict: "KEEP_OPEN" } }), { ...base, saved: () => true })).toBe("plan-open");
    expect(closeoutSkipReason(input(andy, "done", { plan: { ...hugo, progressPercentage: 100, executionStatus: "COMPLETED", steps: hugo.steps.map((step) => ({ ...step, status: "COMPLETED" })) } as ClipboardItem, check: mark }), { ...base, saved: () => true })).toBeNull();
    // The standing turn does not list it as finished.
    const f = fixture({ plans: [{ ...felix, waitsOn: { kind: "THIRD_PARTY", what: "ticket ef46", until: null } } as ClipboardItem] });
    await f.orders.tick();
    expect(f.finished()).not.toContain("Main/Andy");
  });

  it("verifies a save only from reports after the request: a memory id, the transcript's answer after a turn ended, or the word saved", () => {
    const since = iso(T0);
    expect(verifyMemorySave([report(andy.id, iso(T0 - MIN), "Saved space_memory:0ld0ld0ld0ld")], since, "space_memory:0ld0ld0ld0ld")).toBeNull();
    expect(verifyMemorySave([report(andy.id, iso(T0 + 2 * MIN), "Done.", "Wrote space_memory:ab12cd34ef56 with the lessons.")], since, null)).toBe("space_memory:ab12cd34ef56");
    expect(verifyMemorySave([report(andy.id, iso(T0 + 2 * MIN), "Turn ended.")], since, "Saved it: space_memory:ab12cd34ef56")).toBe("space_memory:ab12cd34ef56");
    expect(verifyMemorySave([report(andy.id, iso(T0 + 2 * MIN), "Memory saved (deduplicated).")], since, null)).toBe("saved");
    expect(verifyMemorySave([report(andy.id, iso(T0 + 2 * MIN), "Still working on the export.")], since, null)).toBeNull();
    expect(verifyMemorySave([report(andy.id, iso(T0 + 2 * MIN), "Nothing new to save from this pane.")], since, null)).toBe("saved");
  });
});

function fixture(options: { panes?: PaneState[]; plans?: ClipboardItem[]; tasks?: TaskItem[]; reports?: PaneReport[]; summaries?: NousPaneSummaryRow[]; checks?: NousPaneCheck[]; notifications?: SpaceNotification[]; standing?: StandingOrdersDeps["standing"]; away?: boolean; planMap?: StandingOrdersDeps["planMap"];
  browsers?: Map<string, CloseoutBrowser> | null; utilizationLow?: StandingOrdersDeps["utilizationLow"]; reviewLoad?: (owner: string) => Promise<string | null>;
  spend?: Awaited<ReturnType<NonNullable<StandingOrdersDeps["spend"]>>>; requests?: StandingOrdersDeps["requests"]; executions?: Array<{ planId: string; paneId: string }>;
  closePane?: StandingOrdersDeps["closePane"]; paneWorking?: StandingOrdersDeps["paneWorking"]; lastWorkReport?: StandingOrdersDeps["lastWorkReport"]; saveTurn?: StandingOrdersDeps["saveTurn"]; paneSaves?: StandingOrdersDeps["paneSaves"]; prompts?: ReadonlySet<string> | null; parked?: ClipboardItem[];
  dispatch?: StandingOrdersDeps["dispatch"]; datedHolds?: StandingOrdersDeps["datedHolds"]; elsewhere?: Set<string>; parkedStore?: StandingOrdersDeps["parkedStore"]; watch?: StandingOrdersDeps["watch"] } = {}) {
  let clock = T0;
  const closeouts = new InMemoryNousPaneCloseoutsRepository();
  const marks = new InMemoryNousPlanMarksRepository();
  const state = { panes: options.panes ?? [{ pane: andy, state: "done", since: iso(T0 - 31 * MIN) }], plans: options.plans ?? [], tasks: options.tasks ?? [], reports: options.reports ?? [],
    summaries: options.summaries ?? [], checks: options.checks ?? [], notifications: options.notifications ?? [], settings: nousSettingsSchema.parse({ enabled: true, standingOrders: { dailyReview: false } }), away: options.away ?? false, unread: false, lowToken: false,
    facts: [] as NousTurnFacts[], decisions: [] as NousDecision[], timeZone: "Asia$1Jakarta", browsers: options.browsers, reviewBusy: false, spend: options.spend };
  const standing = vi.fn<StandingOrdersDeps["standing"]>(options.standing ?? (async () => "STARTED"));
  const notice = vi.fn<NonNullable<StandingOrdersDeps["notice"]>>(async () => {});
  let tickFrom = 0; // the notices of the newest tick (collect runs once per tick)
  const collect = vi.fn<StandingOrdersDeps["collect"]>(async () => (tickFrom = notice.mock.calls.length, { rooms: [{ room, sample: state.unread ? null : sample(state.panes) }], reports: state.reports.filter((entry, index, all) => all.findIndex((other) => other.paneId === entry.paneId) === index),
    notifications: state.notifications, decisions: [], copilotItems: [], plans: state.plans, checks: state.checks, tasks: state.tasks, executions: (options.executions ?? []) as never, summaries: state.summaries,
    ...(state.browsers !== undefined ? { browsers: state.browsers } : {}), ...(options.prompts !== undefined ? { prompts: options.prompts } : {}), ...(options.elsewhere ? { elsewhere: options.elsewhere } : {}) }));
  const orders = createStandingOrders({
    closeouts, marks, settings: async () => state.settings, owners: async () => [owner],
    collect,
    reportsSince: async (_owner, paneId, since) => state.reports.filter((entry) => entry.paneId === paneId && entry.at >= since),
    ...(options.planMap ? { planMap: options.planMap } : {}), ...(options.parked ? { parked: async () => options.parked! } : {}), ...(options.parkedStore ? { parkedStore: options.parkedStore } : {}), ...(options.closePane ? { closePane: options.closePane } : {}),
    ...(options.paneWorking ? { paneWorking: options.paneWorking } : {}), ...(options.watch ? { watch: options.watch } : {}),
    // Φ1.5: a fixture's done report with no left of its own leaves nothing (left []), as `space-progress done --left none`.
    ...(options.lastWorkReport ? { lastWorkReport: async (...args: [string, string]) => { const last = await options.lastWorkReport!(...args); return last?.status === "DONE" && !("left" in last) ? { ...last, left: [] } : last; } } : {}), ...(options.saveTurn ? { saveTurn: options.saveTurn } : {}),
    ...(options.paneSaves ? { paneSaves: options.paneSaves } : {}),
    ...(options.dispatch ? { dispatch: options.dispatch } : {}), ...(options.datedHolds ? { datedHolds: options.datedHolds } : {}),
    lowToken: async () => state.lowToken, standing, notice, paneRound: async () => null, away: async () => state.away, now: () => clock,
    ...(options.utilizationLow ? { utilizationLow: options.utilizationLow } : {}),
    ...(options.spend ? { spend: async () => state.spend! } : {}), ...(options.requests ? { requests: options.requests } : {}),
    review: { facts: async (_owner, since) => state.facts.filter((turn) => turn.startedAt >= since), decisions: async () => state.decisions, timeZone: async () => state.timeZone,
      busy: () => state.reviewBusy, ...(options.reviewLoad ? { load: options.reviewLoad } : {}) }
  });
  return { orders, closeouts, marks, standing, collect, notice, state, advance: (ms: number) => { clock += ms; }, text: (call = -1) => (standing.mock.calls.at(call) as unknown as [string, string, string])[2],
    // Item 7 A: the newest tick's "Finished pane" inbox lines, in the old list's form.
    finished: () => notice.mock.calls.slice(tickFrom).filter(([, key]) => key.startsWith("finished:")).map(([, , line]) => `- ${line.replace(/^Finished pane /, "").replace(/ \(pane:[\w-]+\) · /, " · ")}`).join("\n") };
}

describe("taskRunPanes (operator 13/12: panes a task's run prompted last)", () => {
  it("reads every page, skips untyped runs and keeps each pane's newest run beside its bound tasks' last run", async () => {
    const pages: Record<string, { runs: Array<{ id: string; paneId: string | null; at: string; typed: boolean }>; hasMore: boolean }> = {
      first: { runs: [{ id: "9", paneId: "pane:oscar001", at: iso(T0 - 5 * MIN), typed: false }, { id: "8", paneId: "pane:oscar001", at: iso(T0 - 20 * MIN), typed: true }], hasMore: true },
      "8": { runs: [{ id: "7", paneId: "pane:hugo0001", at: iso(T0 - 90 * MIN), typed: true }, { id: "6", paneId: null, at: iso(T0), typed: true }], hasMore: false } };
    const seen: Array<string | undefined> = [];
    const tasks = [{ paneId: "pane:hugo0001", schedule: { lastRunAt: iso(T0 - 60 * MIN) } }] as unknown as TaskItem[];
    const last = await taskRunPanes(tasks, async ({ before }) => { seen.push(before); return pages[before ?? "first"]!; });
    expect(seen).toEqual([undefined, "8"]);
    expect([...last]).toEqual([["pane:hugo0001", T0 - 60 * MIN], ["pane:oscar001", T0 - 20 * MIN]]);
  });
});

describe("a pane that reports it finished comes at once (operator 28/10 14:59 BKK «θελω αμεσα»)", () => {
  const done = (status: PaneReport["status"], source: PaneReport["source"] = "AGENT", paneId = andy.id): PaneReport =>
    ({ ...report(paneId, iso(T0 - MIN), "Finished the task."), source, status, id: `report:${status}` });
  const base = { since: () => iso(T0 - MIN), tasks: [], executions: [], summaries: [], now: T0, finishedAfterMs: 30 * MIN };

  it("skips the 30-minute wait for its own done or failed report, or Space's turn end with the pane idle; any other report keeps it", () => {
    for (const status of ["DONE", "FAILED"] as const) expect(closeoutSkipReason(input(andy, "idle", { report: done(status) }), base), status).toBeNull();
    expect(closeoutSkipReason(input(andy, "done", { report: done("TURN_END", "AUTO") }), base)).toBeNull();
    expect(closeoutSkipReason(input(andy, "idle", { report: done("PROGRESS") }), base)).toBe("fresh");
    expect(closeoutSkipReason(input(andy, "idle"), base)).toBe("fresh");
    // Still working, or something waits on it: not finished.
    expect(closeoutSkipReason(input(andy, "working", { report: done("DONE") }), base)).toBe("busy");
    expect(closeoutSkipReason(input(andy, "idle", { report: done("DONE"), decisions: [{ id: "d" } as NousDecision] }), base)).toBe("waiting-operator");
    expect(closeoutSkipReason(input(andy, "idle", { report: done("DONE"), check: check("KEEP_OPEN", iso(T0 + 60 * MIN)) }), base)).toBe("keep-open");
    // A pane without an AI CLI keeps the idle rule.
    const web = cli("pane:web00001", "Web", { mode: "BROWSER", terminalRuntimeId: null, updatedAt: iso(T0 - MIN) } as Partial<Pane>);
    expect(closeoutSkipReason(input(web, "idle", { report: done("DONE", "AGENT", web.id) }), base)).toBe("fresh");
  });

  // Operator 8/11 20:08 BKK: Bob ended its turn with a choice for the operator and Nous asked it to save to memory.
  const BOB_TAIL = "Πρόταση: Α) κρατάμε το σημερινό όριο, Β) το βγάζουμε εντελώς.\nΠείτε μου ποιο από τα δύο θέλετε";
  it("keeps a pane whose last answer asks the operator, reports blocked or needs a decision, or the operator prompted last (operator 8/11 «σταματα να ζητας save»)", () => {
    const bob = cli("pane:bob00001", "Bob");
    const turnEnd = (body: string) => ({ ...report(bob.id, iso(T0 - MIN), body.split("\n")[0]!, body), id: "report:bob" });
    // Φ1.5 (operator 19/12): its answer is never read; a pane that asks reports needs-you or needs-decision, and the save needs its done left [].
    expect(closeoutSkipReason(input(bob, "idle", { report: turnEnd(BOB_TAIL) }), base)).toBeNull();
    expect(closeoutSkipReason(input(bob, "idle", { report: turnEnd("Deployed on dev, tests green.\nDone.") }), base)).toBeNull();
    for (const status of ["BLOCKED", "NEEDS_DECISION"] as const)
      expect(closeoutSkipReason(input(bob, "idle", { report: { ...turnEnd("Which route?"), source: "AGENT", status } }), base), status).toBe("awaits-operator");
    const operatorLast = { ...base, operatorPromptedLast: (paneId: string) => paneId === bob.id };
    expect(closeoutSkipReason(input(bob, "idle", { report: turnEnd("Deployed on dev, tests green.") }), operatorLast)).toBe("awaits-operator");
    expect(closeoutSkipReason(input(andy, "idle", { report: done("DONE") }), operatorLast)).toBeNull();
    // Operator-approved 21/12: Nous's dated wait closes it now (its reopen task carries the question), unless the operator has something open on it; 22/12 (engproj:XvqAgFoWRgBE): that they prompted it last holds it no more.
    const dated = { report: turnEnd(BOB_TAIL), check: check("WAITING_DATE", iso(T0 + 48 * 60 * MIN)) };
    expect(closeoutSkipReason(input(bob, "idle", dated), base)).toBeNull();
    expect(closeoutSkipReason(input(bob, "idle", dated), operatorLast)).toBeNull();
    // Φ1.5: its answer is not read, so the open decision holds it as waiting-operator.
    expect(closeoutSkipReason(input(bob, "idle", { ...dated, decisions: [{ id: "d" } as NousDecision] }), base)).toBe("waiting-operator");
  });

  it("28/11 nous_msg:57f3908d: a waiting, needs-decision or blocked report idle 30+ min with nothing open for the operator is finished; an open card, decision or the operator's own prompt still keeps it", () => {
    const ask = (status: PaneReport["status"], minutes: number) => ({ ...report(andy.id, iso(T0 - minutes * MIN), "Which route?"), source: "AGENT" as const, status });
    const idle45 = { ...base, since: () => iso(T0 - 45 * MIN) };
    for (const status of ["WAITING", "NEEDS_DECISION", "BLOCKED"] as const) {
      expect(closeoutSkipReason(input(andy, "idle", { report: ask(status, 10) }), { ...base, since: () => iso(T0 - 10 * MIN) }), status).toBe("awaits-operator");
      expect(closeoutSkipReason(input(andy, "idle", { report: ask(status, 45) }), idle45), status).toBeNull();
    }
    expect(closeoutSkipReason(input(andy, "idle", { report: ask("WAITING", 45), decisions: [{ id: "d" } as NousDecision] }), idle45)).toBe("awaits-operator");
    expect(closeoutSkipReason(input(andy, "idle", { report: ask("WAITING", 45), notifications: [{ id: "n1" } as SpaceNotification] }), idle45)).toBe("awaits-operator");
    expect(closeoutSkipReason(input(andy, "idle", { report: ask("WAITING", 45) }), { ...idle45, operatorPromptedLast: () => true })).toBe("awaits-operator");
    expect(closeoutSkipReason(input(andy, "idle", { report: ask("NEEDS_YOU", 45) }), idle45)).toBe("awaits-operator");
    // Nous's own keep-open mark no longer hides an open decision of the operator: that one is never closable.
    expect(closeoutSkipReason(input(andy, "idle", { report: done("DONE"), decisions: [{ id: "d" } as NousDecision], check: check("KEEP_OPEN", iso(T0 + 60 * MIN)) }), base)).toBe("waiting-operator");
  });

  it("reads a question or a choice at the end of an answer, never a code line ending in ';'", () => {
    // Φ1.5 (operator 19/12): no answer is read at all, a question at its end included; only its report or the operator's own prompt waits.
    const turn = (body: string) => ({ status: "TURN_END", summary: body, body });
    expect(awaitsOperator(turn(BOB_TAIL), false)).toBeNull();
    expect(awaitsOperator(turn("Θέλετε να το ανεβάσω στο dev;"), false)).toBeNull();
    expect(awaitsOperator({ ...turn("Ready. Want me to submit it to the queue?"), status: "NEEDS_DECISION" }, false)).toBe("its last report is needs decision");
    expect(awaitsOperator(turn("Θες να τα στείλω στο dev;\n\n---\nΔεν έλεγξα τη βάση του spaceapp-hz."), false)).toBeNull();
    expect(awaitsOperator(turn("Deployed.\n\n---\nΔεν έλεγξα τη βάση του spaceapp-hz."), false)).toBeNull();
    expect(awaitsOperator(turn("Fixed it:\nconst x = 1;"), false)).toBeNull();
    expect(awaitsOperator(turn("All done, tests green."), false)).toBeNull();
    expect(awaitsOperator(null, true)).toBe("the operator prompted it last and has not written since its answer");
  });

  // 14/11 21:41Z: Nous's save request to Cleo/Bob was refused on Bob's done report, whose "your call" was to Nous and whose last line a caveat.
  const BOB_DONE = [
    "Only an actual FAIL counts as an error (apps/api/src/nous/cli-update.ts:73).",
    "Both stay in the error list only because it covers 7 days: the gemini failure drops off on 19/11 and the timeouts on 20/11. At least three earlier slices had already looked at these two and changed nothing. My suggestion is that the error list stop sending panes after a failure whose last occurrence came before its fix. That is a change to the scoring code, which I haven't made; it's your call.",
    "I didn't open the 13/11 turn's transcript myself; the query text comes from the earlier slices' notes. I didn't create a worktree, so the hold on Paul's tools.ts never applied.",
  ].join("\n");
  it("reads a done report's closing caveats as done, never as a question to the operator", () => {
    const turn = (body: string) => ({ status: "TURN_END", summary: body, body });
    expect(awaitsOperator(turn(BOB_DONE), false)).toBeNull();
    expect(awaitsOperator(turn("Deployed on dev.\nNot checked: the stable instance."), false)).toBeNull();
    // Φ1.5 (operator 19/12): a question in the answer asks nothing by itself (operator 15/12's direct ask now comes as the pane's needs-you report).
    expect(awaitsOperator(turn("Which route do you want, A or B?\nI didn't run the full suite."), false)).toBeNull();
    expect(awaitsOperator(turn("Deployed on dev.\nI didn't promote it; want me to?"), false)).toBeNull();
    expect(awaitsOperator({ ...turn("Προτείνω να κάνω τώρα τα A και B και να μου πεις τι θέλεις για τα C, D και E."), status: "NEEDS_YOU" }, false)).toBe("its last report is needs you");
    expect(awaitsOperator(turn("Tell me which option you want.\nNot checked: the stable instance."), false)).toBeNull();
  });

  it("tells whose prompt a pane answered last: Space's or the operator's", () => {
    const pane = "pane:who00001";
    expect(operatorPromptedLast(pane)).toBe(false);
    noteOperatorPaneInput(pane, "κάνε το\r", T0);
    expect(operatorPromptedLast(pane)).toBe(true);
    noteSpacePrompt(pane, T0 + MIN);
    expect(operatorPromptedLast(pane)).toBe(false);
  });

  it("ends an OK_WORKING verdict on a done report, and space_pane_checked brings a pane idle after its done report on the result of OK_WORKING", async () => {
    const { InMemoryNousPaneChecksRepository } = await import("@space/db");
    const { createNousPaneWatch } = await import("../src/nous/pane-watch.js");
    const { createNousTools } = await import("../src/nous/tools.js");
    const repository = new InMemoryNousPaneChecksRepository();
    const watch = createNousPaneWatch({ repository, now: () => T0 });
    await watch.checked(owner, room, andy, { room: "Main", pane: "Andy", verdict: "OK_WORKING" });
    expect(await watch.clearWorking(owner, room.id, andy.id)).toBe(true);
    expect((await repository.list(owner))[0]).toMatchObject({ verdict: null, nextCheckAt: null });
    await watch.checked(owner, room, andy, { room: "Main", pane: "Andy", verdict: "KEEP_OPEN", nextCheckInMinutes: 30, note: "a deploy" });
    expect(await watch.clearWorking(owner, room.id, andy.id)).toBe(false);
    let state = "IDLE";
    const tools = createNousTools({ rooms: async () => [room], listPanes: async () => [andy], paneWatch: watch, inspectPane: async () => ({ state }),
      paneLastReport: async () => ({ status: "DONE", source: "AGENT", at: iso(T0 - MIN), summary: "Finished the task." }) } as never);
    const ctx = { owner, turnId: "turn:1", callId: "call:1", traceId: "trace:1" };
    const refused = await tools.execute("space_pane_checked", { room: "Main", pane: "Andy", verdict: "OK_WORKING" }, ctx);
    expect(refused).toMatchObject({ ok: true, result: expect.stringMatching(/From your memory: Andy reported done at 09:59 UTC \("Finished the task\."\) and sits idle at its prompt \(IDLE\), so OK_WORKING would hide a finished pane\. Send it exactly "save to memory" and close it once the save shows/) });
    // Plan clipboard:CTVaL1V3kAFM step 9: the save is proposed only when its own guard lets it through; else its refusal says what comes first.
    const kept = createNousTools({ rooms: async () => [room], listPanes: async () => [andy], paneWatch: watch, inspectPane: async () => ({ state: "IDLE" }),
      paneLastReport: async () => ({ status: "DONE", source: "AGENT", at: iso(T0 - MIN), summary: "Finished the task." }),
      closeouts: { roomCloseouts: async () => [{ pane: andy, state: "done", since: iso(T0 - 40 * MIN), idleMinutes: 40, save: "save not asked", closable: false, skip: "plan-open" }] } } as never);
    expect((await kept.execute("space_pane_checked", { room: "Main", pane: "Andy", verdict: "OK_WORKING" }, ctx)).result).toMatch(
      /Its "save to memory" is refused now: Andy is kept open \(plan-open: .*once it can run.*\).* Once that is cleared, send it exactly "save to memory" and close it once the save shows/);
    state = "RUNNING";
    expect((await tools.execute("space_pane_checked", { room: "Main", pane: "Andy", verdict: "OK_WORKING" }, ctx))).toMatchObject({ ok: true, result: expect.not.stringContaining("From your memory") });
    // 1/12 Zoe (opened with no prompt, checked "ok working"): no report and idle 2 min after opening is no work; RUNNING, or just opened, passes.
    const unused = (age: number, now: string) => createNousTools({ rooms: async () => [room], listPanes: async () => [{ ...andy, createdAt: new Date(Date.now() - age).toISOString() }],
      paneWatch: watch, inspectPane: async () => ({ state: now }), paneLastReport: async () => null } as never).execute("space_pane_checked", { room: "Main", pane: "Andy", verdict: "OK_WORKING" }, ctx);
    expect(await unused(5 * MIN, "IDLE")).toMatchObject({ ok: true, result: expect.stringMatching(/From your memory: Andy has no report and sits idle at its prompt since it opened: it has no work\./) });
    expect(await unused(5 * MIN, "RUNNING")).toMatchObject({ ok: true, result: expect.not.stringContaining("From your memory") });
    expect(await unused(MIN, "IDLE")).toMatchObject({ ok: true, result: expect.not.stringContaining("From your memory") });
    // R21-appstudio-kick (c): a brief-taking pane idle with briefs waiting is not working either.
    let briefState = "IDLE";
    const briefTools = createNousTools({ rooms: async () => [room], listPanes: async () => [andy], paneWatch: watch, inspectPane: async () => ({ state: briefState }),
      briefsWaiting: (paneId: string) => paneId === andy.id ? "3 briefs waiting since 17:38 UTC" : null } as never);
    const held = await briefTools.execute("space_pane_checked", { room: "Main", pane: "Andy", verdict: "OK_WORKING" }, ctx);
    expect(held).toMatchObject({ ok: true,
      result: expect.stringMatching(/From your memory: Andy sits idle at its prompt with 3 briefs waiting since 17:38 UTC, so OK_WORKING would hide it\./) });
    // 5/11: the hold names the calls that work when the run already reads RUNNING; a pane RUNNING now (just kicked off) is working.
    expect(held.result).toContain("space_send_to_pane (the next brief) or space_restart_pane; space_copilot_control start only when its run is off");
    briefState = "RUNNING";
    expect((await briefTools.execute("space_pane_checked", { room: "Main", pane: "Andy", verdict: "OK_WORKING" }, ctx))).toMatchObject({ ok: true, result: expect.not.stringContaining("From your memory") });
    briefState = "IDLE";
    expect((await briefTools.execute("space_pane_checked", { room: "Main", pane: "Andy", verdict: "KEEP_OPEN", nextCheckInMinutes: 30, note: "briefs wait for the next batch" }, ctx)).ok).toBe(true);
  });

  it("lists a recurring agent task Space knows no pane or room for in the Standing orders turn, never as a reason for one (R44-3)", async () => {
    const lost = { id: "task:VeYqNEXNFozx", title: "Nous daily upgrade round", source: "AGENT", paneId: null, roomId: null, status: "OPEN",
      schedule: { recurrence: { kind: "DAILY", time: "03:40" }, timeZone: "Asia$1Jakarta", nextRunAt: iso(T0 + 60 * MIN) } } as unknown as TaskItem;
    const reminder = { ...lost, id: "task:accountant1", title: "Call the accountant", source: "MANUAL" } as TaskItem;
    const f = fixture({ panes: [{ pane: andy, state: "idle", since: iso(T0 - 10 * MIN) }], plans: [plan("clipboard:a", andy.id, 40, iso(T0 - 4 * 3_600_000))], tasks: [lost, reminder] });
    await f.orders.tick();
    expect(f.text()).toContain("## Scheduled agent tasks with no pane");
    expect(f.text()).toContain('- [task:VeYqNEXNFozx] "Nous daily upgrade round" · next run');
    expect(f.text()).not.toContain("task:accountant1");
    // Alone it starts no turn.
    const quiet = fixture({ panes: [], tasks: [lost] });
    await quiet.orders.tick();
    expect(quiet.standing).not.toHaveBeenCalled();
  });

  it("lists it in the inbox a minute after the report (soon), beside its FINISHED notice, with no STANDING turn (item 7 A, round 14/11)", async () => {
    const f = fixture({ panes: [{ pane: andy, state: "idle", since: iso(T0 - MIN) }], reports: [done("DONE")] });
    await f.orders.tick();
    expect(f.notice).toHaveBeenCalledWith(owner, `finished:${andy.id}`, expect.stringContaining(`Finished pane Main/Andy (${andy.id}) · idle 1 min · save not asked yet → send it exactly "save to memory"`), undefined, true);
    // Φ1.5 (operator 19/12): the line never carries the pane's answer for Nous to judge; what is left comes from its done report's left[].
    expect(f.notice.mock.calls.find((call) => (call as unknown[])[1] === `finished:${andy.id}`)?.[2]).not.toContain("its last answer");
    expect(f.standing).not.toHaveBeenCalled();
    // The next done report brings the tick back within a minute instead of after tickMinutes (10).
    const calls = f.collect.mock.calls.length;
    f.advance(MIN);
    await f.orders.tick();
    expect(f.collect.mock.calls.length).toBe(calls);
    f.orders.soon(owner);
    await f.orders.tick();
    expect(f.collect.mock.calls.length).toBe(calls + 1);
    // Turbo (operator 18/12): the tick comes every 2 minutes, not tickMinutes.
    f.state.settings = { ...f.state.settings, turboMode: true };
    f.advance(2 * MIN);
    await f.orders.tick();
    expect(f.collect.mock.calls.length).toBe(calls + 2);
  });
});

describe("the daily self-review (operator decision 2026-10-24)", () => {
  const facts = (turnId: string, reason: NousTurnFacts["reason"], startedAt: string, extra: Partial<NousTurnFacts> = {}): NousTurnFacts =>
    ({ turnId, ownerUserId: owner, reason, status: "DONE", tools: {}, planPoints: 0, outcomes: [], startedAt, endedAt: startedAt, model: null, effort: null, costUsd: null, tokens: null, ...extra });

  it("reads the operator's local day and hour, UTC for an unknown zone", () => {
    expect(localDayHour(Date.parse("2026-10-23T19:30:00.000Z"), "Asia$1Jakarta")).toEqual({ day: "2026-10-24", hour: 2 });
    expect(localDayHour(Date.parse("2026-10-23T19:30:00.000Z"), "Mars/Olympus")).toEqual({ day: "2026-10-23", hour: 19 });
  });

  it("renders the last 24 hours of turn facts: turns by reason, the tools that failed most (gates left out), decisions, corrections, then the orders", () => {
    const since = "2026-10-23T03:00:00.000Z";
    const text = renderDailyReview({ since, day: "2026-10-24", hour: 3, decisions: [
      { id: "nous_decision:a", title: "Rename the room?", category: "DIRECTION", action: null, status: "APPROVED", createdAt: "2026-10-23T09:30:00.000Z", answeredAt: "2026-10-23T10:00:00.000Z", couldHaveDecided: true } as NousDecision,
      { id: "nous_decision:b", title: "Old", category: "DIRECTION", action: null, status: "ANSWERED", createdAt: "2026-10-22T09:00:00.000Z", answeredAt: "2026-10-22T10:00:00.000Z" } as NousDecision,
      { id: "nous_decision:c", title: "Delete the export", category: "DESTRUCTIVE", action: { type: "SPACE_CONTROL" }, status: "OPEN", createdAt: "2026-10-23T11:00:00.000Z", answeredAt: null,
        refs: { prediction: { optionId: "approve", confidence: 80 } } } as unknown as NousDecision
    ], cards: [
      { dedupeKey: "nous:pane:pane:andy0001", createdAt: "2026-10-20T08:00:00.000Z", payload: { alertAt: "2026-10-23T08:00:00.000Z" } } as unknown as SpaceNotification,
      { dedupeKey: "nous:general", createdAt: "2026-10-23T09:00:00.000Z", payload: {} } as unknown as SpaceNotification,
      { dedupeKey: "nous:pane:pane:bob00001", createdAt: "2026-10-22T08:00:00.000Z", payload: { alertAt: "2026-10-22T08:00:00.000Z" } } as unknown as SpaceNotification,
      { dedupeKey: "nous:decision:nous_decision:c", createdAt: "2026-10-23T11:00:00.000Z", payload: {} } as unknown as SpaceNotification,
      // Evening audit 29/10: a done request and a low-spend notice ask nothing, so they are no question.
      { kind: "REQUEST_DONE", dedupeKey: "nous:done:clipboard:plan01", createdAt: "2026-10-23T12:00:00.000Z", payload: {} } as unknown as SpaceNotification,
      { kind: "LOW_SPEND_CRITICAL", dedupeKey: "nous:low-spend:critical", createdAt: "2026-10-23T13:00:00.000Z", payload: {} } as unknown as SpaceNotification
    ], facts: [
      facts("t1", "OPERATOR", "2026-10-23T09:00:00.000Z", { tools: { space_send_to_pane: { calls: 4, failed: 3, refused: 1, error: "Not sent: Andy: the room is busy" }, space_world: { calls: 2, failed: 0, refused: 0 } }, outcomes: [{ summary: "Rename the room", outcome: "SELF", correction: true }] }),
      facts("t2", "INBOX", "2026-10-23T12:00:00.000Z", { status: "TIMEOUT", tools: { space_read_pane: { calls: 3, failed: 1, refused: 0, error: "Could not find Zed" }, space_send_to_pane: { calls: 1, failed: 1, refused: 0, error: "Not sent: Andy: the room is busy" } } }),
      facts("t3", "INBOX", "2026-10-22T12:00:00.000Z", { tools: { space_git: { calls: 9, failed: 9, refused: 0 } } }),
      facts("t4", "REVIEW", "2026-10-23T03:05:00.000Z", { tools: { space_note: { calls: 1, failed: 1, refused: 0 } } })
    ] });
    expect(text).toContain("# Daily self-review (from Space, not the operator; once a day at 03:00 in the operator's zone; today 2026-10-24)");
    expect(text).toContain("- Turns: 2 (OPERATOR 1; INBOX 1, 1 failed); turns that failed, timed out or were stopped: 1");
    expect(text).toContain("- Tool calls: 10; mistakes (failed calls that were not a gate holding back): 4; held by a gate: 1");
    expect(text).toContain("- Tools that failed most: space_send_to_pane 3 of 5, space_read_pane 1 of 3");
    // 2/11 REVIEW: each tool's first error per turn, so the review names the cause.
    expect(text).toContain("- Error samples (each failed call's first line): space_send_to_pane: \"Not sent: Andy: the room is busy\" ×2; space_read_pane: \"Could not find Zed\"");
    expect(text).toContain("- Decisions the operator answered: 1 (approved 1, declined 0, in words 0); \"you could have decided this\": 1");
    expect(text).toContain("- Corrections by the operator: 1: \"Rename the room\"");
    // Ask last (goal ee5a573e): the questions the operator got in the last 24 hours.
    expect(text).toContain("## Questions to the operator (ask last, goal ee5a573e)\n- Operator asks (goal 7365014c criterion 4, target at most 5 a day): 2 (decisions 2, Nous cards 0, agent cards 0, copilot questions 0)\n- Cards and focus requests raised: 2\n- Cards that reached the operator by subject (R66): 2 subjects; on more than one card: none\n- Decisions asked: 2; questions among them (DIRECTION or without an action): 1\n- Decisions asked without a prediction: 1\n- \"You could have decided this\": 1: \"Rename the room?\"");
    expect(text).toContain('titled "Nous daily review 2026-10-24" tagged nous-review');
  });

  it("scores the operator's answers against Nous's predictions over 7 and 30 days (goal 7365014c-a)", () => {
    const since = "2026-10-27T03:00:00.000Z";
    const decision = (id: string, status: string, answeredAt: string, optionId: string | null, answer: string | null = null) => ({ id, title: id, category: "EXTERNAL", action: null,
      options: [], status, createdAt: answeredAt, answeredAt, recommendation: "Yes.", refs: { ...(optionId ? { prediction: { optionId, confidence: 80 } } : {}), ...(answer ? { answeredBy: "ALWAYS" } : {}) }, body: "", answer }) as unknown as NousDecision;
    // Φ1.3 (6): d is Space's own answer by refs.answeredBy, not by its words.
    const text = renderDailyReview({ since, day: "2026-10-28", hour: 3, facts: [], decisions: [
      decision("nous_decision:a", "APPROVED", "2026-10-27T10:00:00.000Z", "approve"),
      decision("nous_decision:b", "DECLINED", "2026-10-26T10:00:00.000Z", "approve"),
      decision("nous_decision:c", "APPROVED", "2026-10-10T10:00:00.000Z", "approve"),
      decision("nous_decision:d", "APPROVED", "2026-10-27T11:00:00.000Z", "approve", 'Approved by your "Always approve" for: approve the marketing copilot\'s reviews'),
      decision("nous_decision:e", "APPROVED", "2026-10-27T12:00:00.000Z", null)
    ], cards: [
      { dedupeKey: "nous:pane:pane:andy0001", createdAt: "2026-10-27T08:00:00.000Z", updatedAt: "2026-10-27T09:00:00.000Z",
        payload: { ask: { question: "Postal code?", options: ["10260", "10110"], recommended: "10260" }, answer: { text: "10260", at: "2026-10-27T09:00:00.000Z" } } } as unknown as SpaceNotification
    ] });
    expect(text).toContain("- Predictions (goal 7365014c): decisions 1 of 2 as predicted (50%) over 7 days, 2 of 3 as predicted (67%) over 30; cards 1 of 1 as predicted (100%) over 7 days, 1 of 1 as predicted (100%) over 30.");
  });

  it("lists the cards answered against Nous's recommendation and orders the day's causes into the upgrade queue (items 30 and 13)", () => {
    const since = "2026-10-27T03:00:00.000Z";
    const card = (title: string, text: string, by?: string) => ({ title, dedupeKey: "nous:pane:pane:a", createdAt: since, updatedAt: since,
      payload: { ask: { question: title, options: ["Keep", "Close"], recommended: "Close" }, answer: { text, at: "2026-10-27T09:00:00.000Z", ...(by ? { by } : {}) } } }) as unknown as SpaceNotification;
    const text = renderDailyReview({ since, day: "2026-10-28", hour: 3, facts: [], decisions: [], cards: [card("Close Bob?", "Keep"), card("Close Cody?", "Close"), card("Close Dana?", "Keep", "ALWAYS")] });
    expect(text).toContain('- Cards answered against your recommendation: 1: "Close Bob?" recommended "Close", answered "Keep"');
    expect(text).toContain('4. Append to nous/upgrades/queue.md (space_files_write, mode append) a "## 2026-10-28 REVIEW" block');
    expect(text).toMatch(/\n5\. End with five lines/);
  });

  it("names each wait of the day and who ended it, flickers left out (queue item 21)", async () => {
    const since = "2026-10-27T03:00:00.000Z";
    const wait = (paneName: string, status: string, createdAt: string, updatedAt: string, kind = "WAITING", decision: string | null = null, outcome: RoomAgentEvent["outcome"] = null) =>
      ({ eventId: `room_agent_event:${paneName}`, roomId: "room:a", paneId: `pane:${paneName}`, paneName, kind, title: `${paneName} is waiting: Permission prompt`, status, createdAt, updatedAt, decision, outcome }) as unknown as RoomAgentEvent;
    const { waitLines } = await import("../src/nous/daily-review.js");
    expect(waitLines([
      wait("Cody", "RESOLVED", "2026-10-27T18:05:43.000Z", "2026-10-27T18:07:48.000Z", "WAITING", "The pane moved on."),
      wait("Hugo", "HANDLED", "2026-10-27T09:06:39.000Z", "2026-10-27T09:07:09.000Z", "WAITING", 'Απάντησε "1".', "NOUS"),
      wait("Emma", "RESOLVED", "2026-10-27T13:42:38.000Z", "2026-10-27T13:42:44.000Z"), wait("Dana", "RESOLVED", "2026-10-26T17:35:47.000Z", "2026-10-26T17:38:25.000Z"),
      wait("Bob", "FINISHED", "2026-10-27T10:00:00.000Z", "2026-10-27T10:00:00.000Z", "FINISHED")
    ], since)).toEqual(['- 09:06 UTC Hugo WAITING "Permission prompt": answered (0.5 min): closed by Nous (a send or an answer)',
      '- 18:05 UTC Cody WAITING "Permission prompt": UNANSWERED (2.1 min): closed by the pane itself (it moved on) (closed by its CLI within 3 min: out of the adjusted score)']);
    const text = renderDailyReview({ since, day: "2026-10-28", hour: 3, facts: [], decisions: [], waits: [] });
    expect(text).toContain("## Waits on panes (the scorecard's unblocking, queue item 21)\n- No pane waited (flickers under 30 s left out).");
    expect(text).toContain("every UNANSWERED wait above");
  });

  it("counts the cards held because Space already had the answer, and their lessons, beside the cards raised (R65)", () => {
    const since = "2026-11-03T03:00:00.000Z";
    const text = renderDailyReview({ since, day: "2026-11-04", hour: 3, facts: [], decisions: [], cardHolds: { rule: 2, memory: 1, lessons: ["lessons-2026-11-03"] } });
    expect(text).toContain("- Cards and focus requests raised: 0\n- Cards held because Space already had the answer (R65, R66): 3 (a rule or earlier answer 2, a memory 1, "
      + "a stored sign-in 0, Space's records 0, an open card on the same subject 0); lessons of this kind: 1 (lessons-2026-11-03)");
    expect(renderDailyReview({ since, day: "2026-11-04", hour: 3, facts: [], decisions: [] })).not.toContain("(R65");
  });

  // R66 (4/11: 33 questions reached the operator, five subjects on two cards from two panes): the refusals by kind, and the cards by subject.
  it("counts R66's refusals by kind and the cards that reached the operator by subject (R66)", () => {
    const since = "2026-11-04T03:00:00.000Z";
    const card = (id: string, pane: string, text: string) => ({ id, ownerUserId: "user:operator", roomId: "room:a", paneId: pane, source: "NOUS", kind: "NEEDS_HANDS",
      severity: "ATTENTION", status: "OPEN", title: "needs you", body: text, link: { roomId: "room:a" }, dedupeKey: `nous:pane:${pane}`, createdAt: "2026-11-04T06:00:00.000Z",
      updatedAt: "2026-11-04T06:00:00.000Z", payload: { items: [{ text }], alertAt: "2026-11-04T06:00:00.000Z" } }) as unknown as SpaceNotification;
    const text = renderDailyReview({ since, day: "2026-11-05", hour: 3, facts: [], decisions: [], cards: [
      card("notification:a1", "pane:a", "DeepInfra sign-up: solve the Cloudflare Turnstile"), card("notification:b1", "pane:b", "DeepInfra Turnstile blocks the sign-up: solve it"),
      card("notification:c1", "pane:c", "Skroutz return: print the label")],
      cardHolds: { rule: 1, memory: 2, signin: 3, records: 1, duplicate: 4, lessons: [] } });
    expect(text).toContain("- Cards held because Space already had the answer (R65, R66): 11 (a rule or earlier answer 1, a memory 2, a stored sign-in 3, Space's records 1, "
      + "an open card on the same subject 4); lessons of this kind: 0");
    expect(text).toContain("- Cards that reached the operator by subject (R66): 2 subjects; on more than one card: \"DeepInfra sign-up: solve the Cloudflare Turnstile\" 2");
  });

  it("counts the operator's answers in every rail, one line per source, then Nous's decisions (goal 7365014c-b)", async () => {
    const since = "2026-10-27T03:00:00.000Z";
    const rails = [
      { source: "Mail Copilot", type: "REVIEW_DECIDED", decision: "approve", count: 3 }, { source: "Mail Copilot", type: "REVIEW_DECIDED", decision: "edit", count: 1 },
      { source: "Mail Copilot", type: "RULE_DECIDED", decision: "approve", count: 1 }, { source: "Marketing Copilot", type: "REVIEW_DECIDED", decision: "approve", count: 4 },
      { source: "Job Copilot", type: "ANSWERED", decision: "Nous", count: 2 }, { source: "Needs you", type: "AGENT", decision: "answered", count: 1 }
    ];
    // Answered an hour ago: space_nous_decisions {summary} counts the last day from now, so a fixed date falls out of it a day later.
    const decisions = [{ id: "nous_decision:a", status: "APPROVED", answeredAt: new Date(Date.now() - 3_600_000).toISOString(), createdAt: since } as unknown as NousDecision];
    const text = renderDailyReview({ since, day: "2026-10-28", hour: 3, facts: [], decisions, rails });
    expect(text).toContain(["## The operator's answers in every rail (goal 7365014c-b)", "- Mail Copilot: reviews approve 3, edit 1; rules approve 1",
      "- Marketing Copilot: reviews approve 4", "- Job Copilot: questions Nous 2", "- Needs you: agent answered 1", "- (Nous, Space and unknown are not the operator's answers; Go now is a visit to the pane, not an answer to it.)", "- Nous decisions: approved 1, declined 0, in words 0", "## Orders"].join("\n"));
    expect(renderDailyReview({ since, day: "2026-10-28", hour: 3, facts: [], decisions, rails: null })).toContain("- The rails could not be read here.");
    expect(renderDailyReview({ since, day: "2026-10-28", hour: 3, facts: [], decisions })).not.toContain("every rail");
    const { createNousTools } = await import("../src/nous/tools.js");
    const railDecisions = vi.fn<(owner: string, since: string) => Promise<typeof rails>>(async () => rails);
    const tools = createNousTools({ rooms: async () => [], listPanes: async () => [], decisions: async () => decisions, railDecisions } as never);
    const summary = await tools.execute("space_nous_decisions", { summary: true }, { owner: "user:operator", turnId: "turn:1", callId: "call:1", traceId: "trace:1" });
    expect(summary.result).toContain("- Mail Copilot: reviews approve 3, edit 1; rules approve 1");
    expect(summary.result).toContain("- Nous decisions: approved 1");
    expect(Date.now() - Date.parse(railDecisions.mock.calls[0]![1])).toBeGreaterThan(86_000_000);
  });

  it("brings the utilization-low line every 10 minutes while it stays low (the push, operator 3/11 23:11 BKK), and the REVIEW names the day's average (Load, plan clipboard:f4SH36t3fJ6c)", async () => {
    // 21/11: the count is runnable plans only; this one's pane is working, so 0 (the wiring decides whether other work waits).
    const low = vi.fn(async (_owner: string, plans: number) => `Utilization stayed under the 90% target for 15 min. Runnable: ${plans} plans`);
    const f = fixture({ panes: [{ pane: andy, state: "working", since: iso(T0 - MIN) }], plans: [plan("clipboard:a", andy.id, 40, iso(T0 - 5 * MIN)) as ClipboardItem],
      utilizationLow: low, reviewLoad: async () => "## Utilization\n2026-10-20: average 41% of capacity in use" });
    f.state.settings = nousSettingsSchema.parse({ enabled: true });
    await f.orders.tickOwner(owner);
    expect(low).toHaveBeenCalledWith(owner, 0, false);
    // Operator 22/12 (nous_decision:03323ce6): idle capacity with no work to hand out is a line, not an item to act on.
    const idle = "Utilization stayed under the 90% target for 15 min. Runnable: 0 plans";
    expect(f.notice).toHaveBeenCalledWith(owner, "utilization-low", idle, [], false);
    expect(f.standing.mock.calls.find((call) => call[1] === "REVIEW")?.[2]).toContain("## Utilization\n2026-10-20: average 41% of capacity in use");
    f.advance(5 * MIN);
    await f.orders.tickOwner(owner);
    expect(f.notice.mock.calls.filter((call) => (call as unknown[])[1] === "utilization-low")).toHaveLength(1);
    // The next tick (10 minutes, a few seconds early as the minute tick runs it) brings it again.
    f.advance(5 * MIN - 5_000);
    await f.orders.tickOwner(owner);
    expect(f.notice.mock.calls.filter((call) => (call as unknown[])[1] === "utilization-low")).toHaveLength(2);
  });

  it("2026-11-26 REVIEW (9 % while every pool was out of quota): with every not-working CLI pane on a pool with no room, the line names quota and Utilization is no item", async () => {
    const low = vi.fn(async () => "Utilization stayed under the 90% target for 15 min (now 9%) while the server is CALM and no pool is at its limit. Runnable: 0 plans.");
    const cody = cli("pane:cody0001", "Cody", { terminalRuntimeId: "cli:codex" });
    const panes: PaneState[] = [{ pane: andy, state: "idle", since: iso(T0 - 70 * MIN) }, { pane: cody, state: "done", since: iso(T0 - 70 * MIN) }];
    const f = fixture({ panes, utilizationLow: low, spend: { mode: "NORMAL", avoid: [], refused: ["claude", "codex"] } });
    f.state.settings = nousSettingsSchema.parse({ enabled: true });
    await f.orders.tickOwner(owner);
    const [, , text, items] = f.notice.mock.calls.find((call) => (call as unknown[])[1] === "utilization-low") as unknown as [string, string, string, Array<{ kind: string }>];
    expect(text).toMatch(/^Cause: quota\. .*\(claude, codex\)/);
    expect(text).not.toContain("no pool is at its limit");
    expect(items.filter((item) => item.kind === "UTILIZATION")).toEqual([]);
    // One pool with room: the line carries no quota cause; with no work to hand out Utilization is still no item (nous_decision:03323ce6).
    const room1 = fixture({ panes, utilizationLow: low, spend: { mode: "NORMAL", avoid: [], refused: ["codex"] } });
    room1.state.settings = nousSettingsSchema.parse({ enabled: true });
    await room1.orders.tickOwner(owner);
    const [, , text1, items1] = room1.notice.mock.calls.find((call) => (call as unknown[])[1] === "utilization-low") as unknown as [string, string, string, Array<{ kind: string }>];
    expect(text1).not.toContain("Cause: quota");
    expect(items1.map((item) => item.kind)).not.toContain("UTILIZATION");
  });

  it("28/11 (nous_msg:d2faedf0, work on Gemini panes stalled while the pool had no room): a plan or request on a no-room pane goes to a free pane with room, never dispatched to its own", async () => {
    const low = vi.fn(async () => "Utilization stayed under the 90% target for 15 min.");
    const gina = cli("pane:gina0001", "Gina", { terminalRuntimeId: "cli:gemini" });
    const ready = plan("clipboard:g", gina.id, 40, iso(T0 - 4 * 60 * MIN));
    const request: SweepRequest = { key: "req:g", messageId: "nous_msg:g1", words: "Fix X", pane: gina.id, paneName: "Main/Gina", paneState: "idle", paneSince: iso(T0 - 60 * MIN), openedAt: iso(T0 - 90 * MIN) };
    const dispatch = vi.fn<NonNullable<StandingOrdersDeps["dispatch"]>>(async () => true);
    const f = fixture({ panes: [{ pane: gina, state: "idle", since: iso(T0 - 60 * MIN) }, { pane: andy, state: "idle", since: iso(T0 - 60 * MIN) }], plans: [ready], utilizationLow: low, dispatch,
      spend: { mode: "NORMAL", avoid: [], refused: ["gemini"] }, requests: { zone: async () => "UTC", open: async () => [request], progress: async () => {} } });
    f.state.settings = nousSettingsSchema.parse({ enabled: true });
    await f.orders.tickOwner(owner);
    expect(dispatch.mock.calls.filter((call) => call[2] === gina.id)).toEqual([]);
    const [, , text] = f.notice.mock.calls.find((call) => (call as unknown[])[1] === "utilization-low") as unknown as [string, string, string];
    // Space hands the plan to the free pane with room itself.
    expect(dispatch.mock.calls.find((call) => call[2] === andy.id)?.[3]).toContain("clipboard:g");
    expect(text).toContain("Main/Andy ← plan:clipboard:g");
    expect(text).not.toContain("send it to Gina now");
    expect(text).toContain("· its pane's pool has no room now: finished → Done (space_request_done); else send its next step to a pane naming it (a new pane when its own is gone or its pool has no room: a free pane with room).");
    // With room in the pool the plan stays its own pane's.
    const roomy = fixture({ panes: [{ pane: gina, state: "idle", since: iso(T0 - 60 * MIN) }], plans: [ready], utilizationLow: low, dispatch: vi.fn(async () => true), spend: { mode: "NORMAL", avoid: [], refused: [] } });
    roomy.state.settings = nousSettingsSchema.parse({ enabled: true });
    await roomy.orders.tickOwner(owner);
    expect(roomy.notice.mock.calls.find((call) => (call as unknown[])[1] === "utilization-low")?.[2]).not.toContain("pool has no room");
  });

  it("28/11 08:01 UTC (operator stopped Dino/Cody, Space sent it 'Continue plan' 51 s later): an interrupted pane gets no step and no hand-out until a new prompt", async () => {
    const low = vi.fn(async () => "Utilization stayed under the 90% target for 15 min.");
    const ready = plan("clipboard:c", andy.id, 40, iso(T0 - 4 * 60 * MIN));
    const run = async (reason?: string) => {
      const dispatch = vi.fn<NonNullable<StandingOrdersDeps["dispatch"]>>(async () => true);
      const f = fixture({ panes: [{ pane: andy, state: "idle", since: iso(T0 - MIN), ...(reason ? { reason } : {}) }], plans: [ready], utilizationLow: low, dispatch });
      f.state.settings = nousSettingsSchema.parse({ enabled: true });
      await f.orders.tickOwner(owner);
      return { dispatch, text: String(f.notice.mock.calls.find((call) => (call as unknown[])[1] === "utilization-low")?.[2] ?? "") };
    };
    const stopped = await run("Interrupted");
    expect(stopped.dispatch.mock.calls.filter((call) => call[2] === andy.id)).toEqual([]);
    expect(stopped.text).not.toContain("clipboard:c");
    // The same pane, not interrupted, gets its next step from Space.
    expect((await run()).dispatch.mock.calls.find((call) => call[2] === andy.id)?.[3]).toContain("Continue plan clipboard:c");
  });

  it("28/11 08:02 UTC (operator ran clipboard:CCIzkVBIbPpG in their Nous-off room; Nous dispatched it again): a plan a hidden-room pane works on is never 'open a pane'", async () => {
    const low = vi.fn(async () => "Utilization stayed under the 90% target for 15 min.");
    const run = async (elsewhere?: Set<string>) => {
      const f = fixture({ panes: [{ pane: andy, state: "working", since: iso(T0 - MIN) }], plans: [plan("clipboard:x", null, 0, iso(T0 - 20 * MIN))], utilizationLow: low, ...(elsewhere ? { elsewhere } : {}) });
      f.state.settings = nousSettingsSchema.parse({ enabled: true });
      await f.orders.tickOwner(owner);
      return String(f.notice.mock.calls.find((call) => (call as unknown[])[1] === "utilization-low")?.[2] ?? "");
    };
    expect(await run()).toContain("Plan [clipboard:x]");
    expect(await run(new Set(["clipboard:x"]))).not.toContain("clipboard:x");
  });

  it("28/11 (112 push turns with no free-pane section while 20 of 23 requests were no item): a pane whose request's wait is recorded is a free pane; a fresh request still holds it", async () => {
    const low = vi.fn(async () => "Utilization stayed under the 90% target for 15 min.");
    const request: SweepRequest = { key: "req:a", messageId: "nous_msg:a1", words: "Fix Y", pane: andy.id, paneName: "Main/Andy", paneState: "done", paneSince: iso(T0 - 10 * MIN), openedAt: iso(T0 - 90 * MIN) };
    const run = async (holds: Set<string>) => {
      const f = fixture({ panes: [{ pane: andy, state: "done", since: iso(T0 - 10 * MIN) }], utilizationLow: low, datedHolds: async () => holds,
        requests: { zone: async () => "UTC", open: async () => [request], progress: async () => {} } });
      f.state.settings = nousSettingsSchema.parse({ enabled: true });
      await f.orders.tickOwner(owner);
      return (f.notice.mock.calls.find((call) => (call as unknown[])[1] === "utilization-low")?.[2] ?? "") as string;
    };
    expect(await run(new Set())).not.toContain("Free CLI panes");
    expect(await run(new Set([requestKey("nous_msg:a1")]))).toContain("Free CLI panes (each gets work before it closes):");
  });

  it("R21-4 (REVIEW 1/11: 61 % with 4 of 23 CLI panes working; operator 1/11 23:05 BKK): the utilization line carries every stalled plan with no working pane and a step that can run, whatever its whole-plan wait", async () => {
    const low = vi.fn(async () => "Utilization stayed under the 90% target for 15 min.");
    const bob = cli("pane:bob00001", "Bob"), cody = cli("pane:cody0001", "Cody"), dana = cli("pane:dana0001", "Dana");
    const ready = plan("clipboard:r", andy.id, 40, iso(T0 - 4 * 60 * MIN));
    // A wait on the operator recorded on the whole plan no longer hides its other steps (13 of 31 plans sat unlisted on 1/11).
    const operator = { ...plan("clipboard:o", bob.id, 40, iso(T0 - 4 * 60 * MIN)), waitsOn: { kind: "OPERATOR", what: "his sign-in", until: null } } as ClipboardItem;
    const working = plan("clipboard:w", cody.id, 40, iso(T0 - 4 * 60 * MIN));
    const fresh = plan("clipboard:f", dana.id, 40, iso(T0 - 10 * MIN));
    const paneless = plan("clipboard:n", null, 40, iso(T0 - 4 * 60 * MIN), ["COMPLETED", "PENDING"]);
    const blocked = plan("clipboard:b", null, 40, iso(T0 - 4 * 60 * MIN), ["COMPLETED", "BLOCKED"]);
    const f = fixture({ panes: [{ pane: andy, state: "idle", since: iso(T0 - 60 * MIN) }, { pane: bob, state: "idle", since: iso(T0 - 60 * MIN) },
      { pane: cody, state: "working", since: iso(T0 - 5 * MIN) }, { pane: dana, state: "idle", since: iso(T0 - 5 * MIN) }], plans: [ready, operator, working, fresh, paneless, blocked], utilizationLow: low });
    f.state.settings = nousSettingsSchema.parse({ enabled: true });
    await f.orders.tickOwner(owner);
    const [, , text, items] = f.notice.mock.calls.find((call) => (call as unknown[])[1] === "utilization-low") as unknown as [string, string, string, Array<Record<string, unknown>>];
    expect(text).toBe(["Utilization stayed under the 90% target for 15 min.", "Plans not on a pane (open a pane for each now):", `- ${items[1]!.line}`,
      "Plans whose pane is idle or done (send each its next step now):", `- ${items[2]!.line}`, `- ${items[3]!.line}`, `- ${items[4]!.line}`].join("\n"));
    expect(items).toEqual([{ key: "utilization", kind: "UTILIZATION", line: `${text}\n3 CLI panes are not working: this item moves by 3 dispatches (a pane each), helpers, or what blocks the rest recorded (space_nous_followup add with about UTILIZATION); "save to memory" is no dispatch.`, always: true, need: 3 },
      expect.objectContaining({ key: "plan:clipboard:n", line: expect.stringContaining("no open pane · next: 2. Step 2 (PENDING): open a pane for it now at the plan's minimum model (space_open_panes) and send it \"Implement the following plan. Plan ID: clipboard:n\"") }),
      expect.objectContaining({ key: "plan:clipboard:r", kind: "PLAN", plan: "clipboard:r", pane: andy.id, line: expect.stringContaining("Andy idle · next: 1. Step 1 (PENDING): send it to Andy now") }),
      expect.objectContaining({ key: "plan:clipboard:o", pane: bob.id, line: expect.stringContaining("Bob idle · next: 1. Step 1 (PENDING): send it to Bob now") }),
      // R57: an idle pane gets its plan's next step before the plan stalls.
      expect.objectContaining({ key: "plan:clipboard:f", pane: dana.id, line: expect.stringContaining("Dana idle · next: 1. Step 1 (PENDING): send it to Dana now") })]);
    // The item is moved only by a step sent naming the plan or its pane (or its wait recorded).
    const item = items[2] as unknown as NousTurnItem;
    expect(itemActed(item, [{ name: "space_send_to_pane", ok: true, subjects: [`pane ${andy.id}`], args: { room: "Main", panes: [andy.id], text: "Next step of clipboard:r" } }])).toBe(true);
    expect(itemActed(item, [{ name: "space_send_to_pane", ok: true, subjects: [`pane ${cody.id}`], args: { room: "Main", panes: [cody.id], text: "Something else" } }])).toBe(false);
  });

  it("R57 (REVIEW 4/11: 60 % while 14 CLI panes sat idle or done; operator 3/11 «πιεζει τα παντα στο 90% συνεχομενα»): the push hands an idle or done pane its open plan's next step before the plan stalls; never a working or waiting pane, a managed plan or one whose open steps are BLOCKED", async () => {
    const low = vi.fn(async () => "Utilization stayed under the 90% target for 15 min.");
    const bob = cli("pane:bob00001", "Bob"), cody = cli("pane:cody0001", "Cody"), dana = cli("pane:dana0001", "Dana"), eve = cli("pane:eve00001", "Eve"), finn = cli("pane:finn0001", "Finn");
    // Every plan moved 20 minutes ago: none is stalled yet.
    const moved = iso(T0 - 20 * MIN);
    const done = plan("clipboard:d", andy.id, 50, moved, ["COMPLETED", "PENDING"]), idle = plan("clipboard:i", bob.id, 50, moved, ["COMPLETED", "IN_PROGRESS"]);
    const asks = plan("clipboard:a", cody.id, 50, moved), blocked = plan("clipboard:b", dana.id, 50, moved, ["COMPLETED", "BLOCKED"]);
    const managed = plan("clipboard:m", eve.id, 50, moved), working = plan("clipboard:w", finn.id, 50, moved);
    const f = fixture({ panes: [{ pane: andy, state: "done", since: iso(T0 - 15 * MIN) }, { pane: bob, state: "idle", since: iso(T0 - 15 * MIN) },
      { pane: cody, state: "waiting", since: iso(T0 - 15 * MIN) }, { pane: dana, state: "idle", since: iso(T0 - 15 * MIN) }, { pane: eve, state: "idle", since: iso(T0 - 15 * MIN) },
      { pane: finn, state: "working", since: iso(T0 - 5 * MIN) }], plans: [done, idle, asks, blocked, managed, working], utilizationLow: low, executions: [{ planId: managed.id, paneId: eve.id }] });
    f.state.settings = nousSettingsSchema.parse({ enabled: true });
    await f.orders.tickOwner(owner);
    const [, , text, items] = f.notice.mock.calls.find((call) => (call as unknown[])[1] === "utilization-low") as unknown as [string, string, string, Array<Record<string, unknown>>];
    // The line names each pane→step pair, and each is an item: Nous cannot answer NOTHING_NEW while one waits.
    // 21/11: Dana, whose plan can only wait on its BLOCKED step, is free capacity for other work.
    expect(text).toBe(["Utilization stayed under the 90% target for 15 min.", "Free CLI panes (each gets work before it closes):", `- ${items[1]!.line}`,
      "Plans whose pane is idle or done (send each its next step now):", `- ${items[2]!.line}`, `- ${items[3]!.line}`].join("\n"));
    // 19/12 recount: a free pane the close guard holds says so, so no "save to memory" goes to it.
    expect(items[1]!.line).toContain("Space's close guard holds it: plan-open; never \"save to memory\" nor close it");
    // 19/12 recount: Cody, held by the close guard on its open question with no item to act on, is no dispatch to count.
    expect(items).toEqual([{ key: "utilization", kind: "UTILIZATION", line: expect.stringContaining(`${text}\n4 CLI panes are not working: this item moves by 2 dispatches`), always: true, need: 2 },
      expect.objectContaining({ key: `free:${dana.id}`, pane: dana.id }),
      expect.objectContaining({ key: "plan:clipboard:d", kind: "PLAN", plan: "clipboard:d", pane: andy.id, line: expect.stringContaining("Andy done · next: 2. Step 2 (PENDING): send it to Andy now") }),
      expect.objectContaining({ key: "plan:clipboard:i", kind: "PLAN", plan: "clipboard:i", pane: bob.id, line: expect.stringContaining("Bob idle · next: 2. Step 2 (IN_PROGRESS): send it to Bob now") })]);
    // Not stalled: the stalled nudges stay as they were.
    expect(f.standing.mock.calls.filter((call) => (call as unknown[])[1] === "STANDING")).toHaveLength(0);
  });

  it("asks the review again after a FAILED or STOPPED review turn, never while one runs or waits, never after a review that ran, at most 3 failed turns a day (R10-19)", async () => {
    // 29/10 Jakarta: the REVIEW failed at 22:38 UTC during the Space Gateway outage and nothing asked again; the day was measured by hand.
    const on = nousSettingsSchema.parse({ enabled: true });
    const f = fixture({ panes: [{ pane: andy, state: "working", since: iso(T0 - MIN) }] });
    f.state.settings = on;
    const failedAt = (id: string, at: number, status: NousTurnFacts["status"] = "FAILED") => facts(id, "REVIEW", iso(at), { status, endedAt: iso(at + 2 * MIN) });
    f.state.facts = [facts("yesterday", "REVIEW", iso(T0 - 26 * 3_600_000))];
    await f.orders.tickOwner(owner);
    expect(f.standing).toHaveBeenCalledTimes(1);
    // The turn failed, and the service's own retry waits in its queue: nothing is asked meanwhile.
    f.state.facts.push(failedAt("r1", T0));
    f.state.reviewBusy = true;
    f.advance(10 * MIN);
    await f.orders.tickOwner(owner);
    expect(f.standing).toHaveBeenCalledTimes(1);
    // The retry failed too (STOPPED counts the same) and nothing runs: the next tick asks again.
    f.state.facts.push(failedAt("r2", T0 + 11 * MIN, "STOPPED"));
    f.state.reviewBusy = false;
    f.advance(10 * MIN);
    await f.orders.tickOwner(owner);
    expect(f.standing).toHaveBeenCalledTimes(2);
    expect(f.standing.mock.calls[1]![1]).toBe("REVIEW");
    // Asked and not ended yet: the next tick waits.
    f.advance(10 * MIN);
    await f.orders.tickOwner(owner);
    expect(f.standing).toHaveBeenCalledTimes(2);
    // A third failed turn that day: no more retries until tomorrow.
    f.state.facts.push(failedAt("r3", T0 + 31 * MIN));
    for (let tick = 0; tick < 3; tick += 1) { f.advance(10 * MIN); await f.orders.tickOwner(owner); }
    expect(f.standing).toHaveBeenCalledTimes(2);
    // After a restart: a FAILED row of today alone is asked again; one that ran (DONE) is the day's review; a running one waits.
    const restarted = (rows: NousTurnFacts[], busy = false) => { const g = fixture({ panes: [{ pane: andy, state: "working", since: iso(T0 - MIN) }] });
      g.state.settings = on; g.state.facts = rows; g.state.reviewBusy = busy; return g; };
    const retry = restarted([failedAt("f1", T0 - 3 * 3_600_000)]);
    await retry.orders.tickOwner(owner);
    expect(retry.standing).toHaveBeenCalledTimes(1);
    const ran = restarted([failedAt("f1", T0 - 3 * 3_600_000), facts("d1", "REVIEW", iso(T0 - 2 * 3_600_000))]);
    await ran.orders.tickOwner(owner);
    expect(ran.standing).not.toHaveBeenCalled();
    const running = restarted([failedAt("f1", T0 - 3 * 3_600_000)], true);
    await running.orders.tickOwner(owner);
    expect(running.standing).not.toHaveBeenCalled();
  });

  it("counts a TIMEOUT review only when it wrote its findings; a bare one is retried once (R11-7)", async () => {
    const on = nousSettingsSchema.parse({ enabled: true });
    const restarted = (rows: NousTurnFacts[]) => { const g = fixture({ panes: [{ pane: andy, state: "working", since: iso(T0 - MIN) }] }); g.state.settings = on; g.state.facts = rows; return g; };
    const timeout = (id: string, at: number, tools: NousTurnFacts["tools"] = {}) => facts(id, "REVIEW", iso(at), { status: "TIMEOUT", endedAt: iso(at + 20 * MIN), tools });
    // It wrote its note (or appended to queue.md): the day's review.
    const wroteNote = restarted([timeout("t1", T0 - 3 * 3_600_000, { space_note: { calls: 1, failed: 0, refused: 0 } })]);
    await wroteNote.orders.tickOwner(owner);
    expect(wroteNote.standing).not.toHaveBeenCalled();
    // A timeout that wrote nothing is asked again once; a second bare timeout ends the day's retries.
    const bare = restarted([timeout("t1", T0 - 3 * 3_600_000, { space_world: { calls: 4, failed: 0, refused: 0 }, space_note: { calls: 1, failed: 1, refused: 0 } })]);
    await bare.orders.tickOwner(owner);
    expect(bare.standing).toHaveBeenCalledTimes(1);
    const twice = restarted([timeout("t1", T0 - 3 * 3_600_000), timeout("t2", T0 - 2 * 3_600_000)]);
    await twice.orders.tickOwner(owner);
    expect(twice.standing).not.toHaveBeenCalled();
  });

  it("starts the review once per local day at or after the chosen hour, never twice while it runs, and not on a day a REVIEW turn already ran", async () => {
    // T0 is 10:00 UTC = 17:00 Jakarta; the review hour is 3, so today's review is due and no REVIEW turn ran today.
    const on = nousSettingsSchema.parse({ enabled: true });
    const f = fixture({ panes: [{ pane: andy, state: "working", since: iso(T0 - MIN) }] });
    f.state.settings = on;
    f.state.facts = [facts("old", "REVIEW", iso(T0 - 26 * 3_600_000)), facts("t1", "OPERATOR", iso(T0 - 2 * 3_600_000), { tools: { space_git: { calls: 1, failed: 1, refused: 0 } } })];
    await f.orders.tickOwner(owner);
    expect(f.standing).toHaveBeenCalledTimes(1);
    expect(f.standing.mock.calls[0]![1]).toBe("REVIEW");
    expect(f.text()).toContain("- Tools that failed most: space_git 1 of 1");
    // The next tick of the same day asks nothing more (the review runs or ran), even before its facts row exists.
    f.advance(10 * MIN);
    await f.orders.tickOwner(owner);
    expect(f.standing).toHaveBeenCalledTimes(1);
    // A restart forgets the day, but a REVIEW facts row of today says it ran.
    const again = fixture({ panes: [{ pane: andy, state: "working", since: iso(T0 - MIN) }] });
    again.state.settings = on;
    again.state.facts = [facts("today", "REVIEW", iso(T0 - 3 * 3_600_000))];
    await again.orders.tickOwner(owner);
    expect(again.standing).not.toHaveBeenCalled();
    // Before the hour nothing starts: 19:30 UTC the day before is 02:30 Jakarta.
    const early = fixture({ panes: [{ pane: andy, state: "working", since: iso(T0 - MIN) }] });
    early.state.settings = on;
    early.advance(Date.parse("2026-10-21T19:30:00.000Z") - T0);
    await early.orders.tickOwner(owner);
    expect(early.standing).not.toHaveBeenCalled();
    // Off in Settings: nothing, whatever the hour.
    const off = fixture({ panes: [{ pane: andy, state: "working", since: iso(T0 - MIN) }] });
    await off.orders.tickOwner(owner);
    expect(off.standing).not.toHaveBeenCalled();
  });
});

describe("the standing orders tick", () => {
  it("lists a browser pane and a plain shell unused 30 minutes to close without a save, leaves a held browser alone, and shows a crowded browser's tabs (operator 27/10)", async () => {
    const web = cli("pane:web00001", "Web", { mode: "BROWSER", terminalRuntimeId: null, updatedAt: iso(T0 - 90 * MIN) } as Partial<Pane>);
    const held = cli("pane:held0001", "Held", { mode: "BROWSER", terminalRuntimeId: null, updatedAt: iso(T0 - 90 * MIN) } as Partial<Pane>);
    const shell = cli("pane:sh000001", "Shell", { terminalRuntimeId: "shell", updatedAt: iso(T0 - 90 * MIN) } as Partial<Pane>);
    const browsers = new Map<string, CloseoutBrowser>([[web.id, { tabs: 7, held: null, activeAt: iso(T0 - 40 * MIN) }], [held.id, { tabs: 1, held: "handoff", activeAt: iso(T0 - 50 * MIN) }],
      [andy.id, { tabs: 5, held: null, activeAt: iso(T0 - 2 * MIN) }]]);
    const f = fixture({ panes: [{ pane: andy, state: "done", since: iso(T0 - 31 * MIN) }, { pane: web, state: "idle", since: null }, { pane: held, state: "idle", since: null }, { pane: shell, state: "idle", since: null }], browsers });
    // Operator 13/12: the tick names its idle CLI panes for the step log; browser panes are not CLI panes.
    expect(await f.orders.tickOwner(owner)).toEqual({ paneLines: 3, stalledPlans: 0, turn: null, idlePanes: ["Main/Andy", "Main/Shell"] });
    const text = f.finished();
    // The AI CLI pane still saves first; its crowded browser shows so its finished tabs close if it stays open.
    expect(text).toContain(`- Main/Andy · done 31 min · browser: 5 tabs (kept open: have it close the finished ones, browser hygiene) · save not asked yet`); expect(text).toContain(`→ send it exactly "${NOUS_SAVE_TEXT}"`);
    expect(text).toContain("- Main/Web · browser pane · unused 40 min · browser: 7 tabs (they close with it) · no CLI, nothing to save → close it (space_close_pane); still in use: space_pane_checked KEEP_OPEN with the reason and nextCheckInMinutes");
    expect(text).toContain("- Main/Shell · shell (no AI CLI) · unused 1.5 h · no CLI, nothing to save → close it (space_close_pane) after a look (space_read_pane: a command still running keeps it open); still in use:");
    expect(text).not.toContain("Main/Held");
    // Nous closed the browser pane (space_close_pane): no row is needed, and a closed pane leaves the board.
    await f.orders.closed(owner, [web.id]);
    expect(await f.closeouts.list(owner)).toEqual([]);
    f.state.panes = f.state.panes.filter((entry) => entry.pane.id !== web.id);
    f.advance(8 * 60 * MIN);
    await f.orders.tickOwner(owner);
    expect(f.finished()).toContain("Main/Andy");
    expect(f.finished()).not.toContain("Main/Web");
    // An unreadable browser list lists no pane without a CLI this tick; the CLI pane's line still comes.
    const blind = fixture({ panes: [{ pane: andy, state: "done", since: iso(T0 - 31 * MIN) }, { pane: web, state: "idle", since: null }], browsers: null });
    expect(await blind.orders.tickOwner(owner)).toMatchObject({ paneLines: 1, turn: null });
    expect(blind.finished()).toContain("Main/Andy");
    expect(blind.finished()).not.toContain("Main/Web");
  });

  it("Pane Watch step 3: past 8 h the same line comes back only when the pane changed since Nous last checked it", async () => {
    const audit = vi.fn(async () => {});
    const f = fixture({ watch: createPaneChangeLog({ repository: new InMemoryNousPaneWatchRepository(), audit }) });
    await f.orders.tickOwner(owner);
    expect(f.finished()).toContain("Main/Andy");
    expect(audit).toHaveBeenCalledTimes(1);
    // Nous read the pane after that line; nothing changed since: 8 h later the line stays out.
    f.state.checks = [{ ...check("OK_WORKING"), checkedAt: iso(T0 + MIN) }];
    f.advance(8 * 60 * MIN);
    await f.orders.tickOwner(owner);
    expect(f.finished()).not.toContain("Main/Andy");
    // A new report on the pane is a change: the line comes back on the next tick.
    f.state.reports = [report(andy.id, iso(T0 + 8 * 60 * MIN), "Answered the reviewer")];
    f.advance(MIN);
    await f.orders.tickOwner(owner);
    expect(f.finished()).toContain("Main/Andy");
    // Step 6: a far dated wait asks the save and tells Nous how the pane comes back.
    const far = fixture({ checks: [{ ...check("WAITING_DATE", iso(T0 + 20 * 60 * MIN)), checkedAt: iso(T0 - 40 * MIN) }] });
    await far.orders.tickOwner(owner);
    expect(far.finished()).toMatch(/Main\/Andy .* waits until .*space_close_pane adds the task that reopens it then .* save not asked yet/);
    // A heartbeat is not a change: the report part stays as it was.
    const before = paneParts(input(andy, "done", { report: f.state.reports[0]! }));
    expect(paneParts(input(andy, "done", { report: { ...f.state.reports[0]!, id: "report:beat", status: "HEARTBEAT" } }), before)).toEqual(before);
  });

  it("asks Nous to re-check its own old card on a finished pane, and stays quiet once Nous records that the operator still owes it", async () => {
    const f = fixture({ notifications: [card("2026-10-19T13:32:00.000Z")] });
    expect(await f.orders.tickOwner(owner)).toMatchObject({ paneLines: 1, stalledPlans: 0, turn: "STARTED" });
    expect(f.text()).toContain("## Your cards on finished panes");
    expect(f.text()).toContain(`- Main/Andy · done 31 min · your card "Sign in to GitLab" [notification:card0001] since 2026-10-19 13:32 UTC still open → read the pane (space_pane_reports); `
      + "nothing left for the operator: resolve it (space_resolve_notification); still theirs: space_pane_checked WAITING_OPERATOR with nextCheckInMinutes");
    expect(f.text()).not.toContain("save not asked yet");
    f.state.checks = [check("WAITING_OPERATOR", iso(T0 + 24 * 60 * MIN))];
    f.advance(31 * MIN);
    expect(await f.orders.tickOwner(owner)).toMatchObject({ paneLines: 0, turn: null });
    // Resolved: the pane is an ordinary finished pane again.
    f.state.checks = [];
    f.state.notifications = [];
    f.advance(31 * MIN);
    await f.orders.tickOwner(owner);
    expect(f.finished()).toContain("save not asked yet");
  });

  it("goal 5acd171d 1/12: Space sends the save itself to a TERMINAL pane that reported done or failed, no Nous line; a failed send, an open report or a copilot pane still asks Nous", async () => {
    const reported = (status: string) => async () => ({ status, at: iso(T0 - 40 * MIN), summary: "Fixed the export." });
    const dispatch = vi.fn<NonNullable<StandingOrdersDeps["dispatch"]>>(async () => true);
    const sent = fixture({ dispatch, lastWorkReport: reported("DONE") });
    expect(await sent.orders.tickOwner(owner)).toMatchObject({ paneLines: 0, turn: null });
    expect(dispatch).toHaveBeenCalledWith(owner, room.id, andy.id, NOUS_SAVE_TEXT);
    expect(sent.finished()).toBe("");
    const failed = fixture({ dispatch: vi.fn(async () => false), lastWorkReport: reported("FAILED") });
    await failed.orders.tickOwner(owner);
    // Operator 15/12: a failed report is not done, so its pane gets its next step, never a save.
    expect(failed.finished()).toContain("last reported failed");
    const quiet = vi.fn<NonNullable<StandingOrdersDeps["dispatch"]>>(async () => true);
    const progress = fixture({ dispatch: quiet, lastWorkReport: async () => ({ status: "PROGRESS", at: iso(T0 - 120 * MIN), summary: "halfway" }), reports: [report(andy.id, iso(T0 - 31 * MIN), "ran clean")] });
    await progress.orders.tickOwner(owner);
    expect(progress.finished()).toContain("its work is not finished");
    for (const f of [fixture({ dispatch: quiet }),
      fixture({ dispatch: quiet, lastWorkReport: reported("DONE"), panes: [{ pane: cli("pane:sec00001", "Sam", { mode: "SECURITY_COPILOT" }), state: "done", since: iso(T0 - 31 * MIN) }] })]) {
      await f.orders.tickOwner(owner);
      expect(f.finished()).toContain("save not asked yet");
    }
    expect(quiet).not.toHaveBeenCalledWith(owner, room.id, expect.anything(), NOUS_SAVE_TEXT);
  });

  it("4/12 Cody (idle 3 h on a board wait nobody opened): a board-check pane whose own last report is DONE gets Space's save after STALE_WAIT_MS, before it only Nous's line", async () => {
    const done = async () => ({ status: "DONE", at: iso(T0 - 40 * MIN), summary: "Azure daily check done." });
    for (const [finished, sends] of [[20, false], [40, true]] as const) {
      const dispatch = vi.fn<NonNullable<StandingOrdersDeps["dispatch"]>>(async () => true);
      const f = fixture({ dispatch, lastWorkReport: done, panes: [{ pane: andy, state: "done", since: iso(T0 - finished * MIN) }],
        reports: [report(andy.id, iso(T0 - finished * MIN), "Azure check done; the deck waits on your PDF approval.")], summaries: [summary("OPERATOR", iso(T0 - 5 * MIN))] });
      await f.orders.tickOwner(owner);
      expect(dispatch.mock.calls.some((call) => call[3] === NOUS_SAVE_TEXT), `${finished} min`).toBe(sends);
      expect(f.finished().includes("the board says it waits on operator"), `${finished} min`).toBe(!sends);
    }
  });

  it("goal 5acd171d 1/12 (30/11: 194 of 313 saves refused): a save the guard refused (turn still runs, operator pane, needs you, saved already) gets no line; the next tick sends it once the guard passes", async () => {
    let verdict: boolean | null = null;
    const dispatch = vi.fn<NonNullable<StandingOrdersDeps["dispatch"]>>(async () => verdict);
    const f = fixture({ dispatch, lastWorkReport: async () => ({ status: "DONE", at: iso(T0 - 40 * MIN), summary: "Fixed the export." }) });
    expect(await f.orders.tickOwner(owner)).toMatchObject({ paneLines: 0, turn: null });
    expect(dispatch).toHaveBeenCalledWith(owner, room.id, andy.id, NOUS_SAVE_TEXT);
    expect(f.finished()).toBe("");
    // Its turn ended, its report came: the guard passes and Space sends it, still with no line for Nous.
    verdict = true;
    f.advance(10 * MIN);
    await f.orders.tickOwner(owner);
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(f.finished()).toBe("");
  });

  it("asks Nous to send the save, verifies it from the pane's reports, asks for the close, and stops once Nous closed the pane", async () => {
    const f = fixture();
    expect(await f.orders.tickOwner(owner)).toMatchObject({ paneLines: 1, stalledPlans: 0, turn: null });
    expect(f.finished()).toContain(`- Main/Andy · done 31 min · save not asked yet`); expect(f.finished()).toContain(`→ send it exactly "${NOUS_SAVE_TEXT}" (space_send_to_pane, when now)`);
    // The same unhandled line is not repeated within 30 minutes.
    f.advance(10 * MIN);
    expect(await f.orders.tickOwner(owner)).toMatchObject({ paneLines: 0, turn: null });
    // Nous sent "save to memory" (tools.ts): the pane works, then its turn ends with the memory id in its report.
    await f.orders.saveRequested(owner, room.id, [andy.id]);
    expect((await f.closeouts.list(owner))[0]).toMatchObject({ paneId: andy.id, state: "SAVE_REQUESTED", requestedAt: iso(T0 + 10 * MIN) });
    f.state.panes = [{ pane: andy, state: "working", since: iso(T0 + 10 * MIN) }];
    f.advance(MIN);
    expect(await f.orders.tickOwner(owner)).toMatchObject({ paneLines: 0, turn: null });
    f.state.panes = [{ pane: andy, state: "done", since: iso(T0 + 12 * MIN) }];
    f.state.reports = [report(andy.id, iso(T0 + 12 * MIN), "Saved what I learned: space_memory:ab12cd34ef56.")];
    f.advance(3 * MIN);
    expect(await f.orders.tickOwner(owner)).toMatchObject({ paneLines: 1, turn: null });
    expect((await f.closeouts.list(owner))[0]).toMatchObject({ state: "VERIFIED", verifiedMemoryId: "space_memory:ab12cd34ef56" });
    expect(f.finished()).toContain("- Main/Andy · done 2 min · save asked 10:10 UTC, verified space_memory:ab12cd34ef56 → close it now (space_close_pane)");
    // Nous closed it (tools.ts): the row is closed and the pane is gone from the board.
    await f.orders.closed(owner, [andy.id]);
    expect((await f.closeouts.list(owner))[0]).toMatchObject({ state: "CLOSED", reason: "closed by Nous after its memory save" });
    f.state.panes = [];
    f.advance(10 * MIN);
    expect(await f.orders.tickOwner(owner)).toMatchObject({ paneLines: 0, stalledPlans: 0, turn: null });
    // One inbox line per finish, no STANDING turn (item 7 A).
    expect(f.notice.mock.calls.filter(([, key]) => key === `finished:${andy.id}`)).toHaveLength(2);
    expect(f.standing).not.toHaveBeenCalled();
  });

  it("27/11 Bruno/Kate: a save turn the monitor missed (no report) is verified from the pane's own completed save turn, never before it ran", async () => {
    let turn: string | null = null;
    const saveTurn = vi.fn<NonNullable<StandingOrdersDeps["saveTurn"]>>(async () => turn);
    const f = fixture({ saveTurn });
    await f.orders.saveRequested(owner, room.id, [andy.id]);
    // Still working on it: not read, not verified.
    f.state.panes = [{ pane: andy, state: "working", since: iso(T0) }];
    f.advance(3 * MIN);
    await f.orders.tickOwner(owner);
    expect(saveTurn).not.toHaveBeenCalled();
    // Idle, but its transcript has no completed save turn since the ask (the prompt never reached it): stays unverified.
    f.state.panes = [{ pane: andy, state: "done", since: iso(T0 + 3 * MIN) }];
    f.advance(MIN);
    await f.orders.tickOwner(owner);
    expect(saveTurn).toHaveBeenCalledWith(andy, iso(T0));
    expect((await f.closeouts.list(owner))[0]).toMatchObject({ state: "SAVE_REQUESTED" });
    // Its save turn completed with nothing new to save, no report filed: verified.
    turn = "Nothing new to save: everything is already in Space Memory.";
    f.advance(MIN);
    await f.orders.tickOwner(owner);
    expect((await f.closeouts.list(owner))[0]).toMatchObject({ state: "VERIFIED", verifiedMemoryId: "saved" });
    // A retried ask answered with an id keeps the id.
    await f.orders.saveRequested(owner, room.id, [andy.id]);
    await f.orders.saveRequested(owner, room.id, [andy.id]);
    turn = "Saved: space_memory:ab12cd34ef56";
    f.advance(3 * MIN);
    await f.orders.tickOwner(owner);
    expect((await f.closeouts.list(owner))[0]).toMatchObject({ state: "VERIFIED", verifiedMemoryId: "space_memory:ab12cd34ef56" });
  });

  it("Φ1.5 (operator 19/12): a done report's left[] decides: work left goes back to the pane, no save from Nous or Space; [] gets Space's save; a done naming no left is asked for one", async () => {
    let last: { status: string; at: string; summary: string; left: string[] | null } = { status: "DONE", at: iso(T0 - 40 * MIN), summary: "Export done.", left: ["Fix the failing login test", "Rerun tsc"] };
    const dispatch = vi.fn<NonNullable<StandingOrdersDeps["dispatch"]>>(async () => true);
    const f = fixture({ dispatch, lastWorkReport: async () => last });
    await f.orders.tickOwner(owner);
    expect(f.finished()).toBe("- Main/Andy · done 31 min · its done report of 09:20 UTC leaves: \"Fix the failing login test\" | \"Rerun tsc\" → send it that work (space_send_to_pane); no save or close until it reports done with --left none");
    expect(dispatch).not.toHaveBeenCalled();
    const unnamed = fixture({ dispatch, lastWorkReport: async () => ({ ...last, left: null }) });
    await unnamed.orders.tickOwner(owner);
    expect(unnamed.finished()).toContain("its done report of 09:20 UTC names no left (what is still to do) → ask it to report done again with --left");
    expect(dispatch).not.toHaveBeenCalled();
    last = { ...last, at: iso(T0 + 41 * MIN), left: [] };
    f.advance(40 * MIN);
    await f.orders.tickOwner(owner);
    expect(dispatch).toHaveBeenCalledWith(owner, room.id, andy.id, NOUS_SAVE_TEXT);
  });

  it("token audit 21/11: a finished pane whose newest own report is open asks for its next step or its wait, never a save or close the close tool refuses", async () => {
    let last: { status: string; at: string; summary: string } | null = { status: "PROGRESS", at: iso(T0 - 40 * MIN), summary: "Step 6 halfway:\nINBOX 27/h" };
    const closePane = vi.fn<NonNullable<StandingOrdersDeps["closePane"]>>(async () => true);
    const f = fixture({ closePane, lastWorkReport: async () => last });
    expect(await f.orders.tickOwner(owner)).toMatchObject({ paneLines: 1, turn: null });
    expect(f.finished()).toBe("- Main/Andy · done 31 min · last reported progress at 09:20 UTC (\"Step 6 halfway: INBOX 27/h\"), no done report since: its work is not finished (operator 15/12: finished = no open plan step AND its last report done), so no save or close "
      + "→ send its next step or \"continue\" (space_send_to_pane), or record its wait (space_pane_checked WAITING_OPERATOR, WAITING_DATE, WAITING_OTHER or BLOCKED with nextCheckInMinutes)");
    // A save verified earlier: Space closes no pane with open work either.
    await f.orders.saveRequested(owner, room.id, [andy.id]);
    f.state.reports = [report(andy.id, iso(T0 + MIN), "Saved what I learned: space_memory:ab12cd34ef56.")];
    f.advance(20 * MIN);
    await f.orders.tickOwner(owner);
    expect(closePane).not.toHaveBeenCalled();
    // Operator 15/12: a failed report, or no report of its own, is not done either: no close, its next step.
    last = { status: "FAILED", at: iso(T0 + 2 * MIN), summary: "Step 6 failed" };
    f.advance(40 * MIN);
    await f.orders.tickOwner(owner);
    expect(closePane).not.toHaveBeenCalled();
    expect(f.finished()).toContain("last reported failed");
    last = null;
    f.advance(40 * MIN);
    await f.orders.tickOwner(owner);
    expect(closePane).not.toHaveBeenCalled();
    expect(f.finished()).toContain("no report of its own, no done report since");
    // Its done report: the close goes ahead as before.
    last = { status: "DONE", at: iso(T0 + 2 * MIN), summary: "Step 6 done" };
    f.advance(40 * MIN);
    await f.orders.tickOwner(owner);
    expect(closePane).toHaveBeenCalledWith(owner, room.id, andy.id);
  });

  it("plan clipboard:CTVaL1V3kAFM step 2: the tick and the tools read one settled report, at 29 and 31 minutes", async () => {
    const ago = (min: number) => iso(T0 - min * MIN);
    const turnEnd = (min: number, source = "AUTO") => ({ status: "TURN_END", source, at: ago(min) });
    for (const status of ["WAITING", "NEEDS_DECISION", "BLOCKED"]) {
      expect(workOpen({ status, at: ago(29) }, null, null, T0), status).toBe(true);
      expect(workOpen({ status, at: ago(31) }, null, null, T0), status).toBe(false);
      // The clock is the newest of the report, the pane's newest report and its state: either one moving holds it.
      expect(workOpen({ status, at: ago(120) }, turnEnd(29), ago(90), T0), status).toBe(true);
      expect(workOpen({ status, at: ago(120) }, turnEnd(90), ago(29), T0), status).toBe(true);
      expect(reportSettled({ status, at: ago(120) }, turnEnd(90), ago(31), T0), status).toBe(true);
    }
    for (const status of ["PROGRESS", "STARTED"]) {
      // Only Space's own turn end after it settles a progress report (28/11: scheduled runs report their result as progress).
      expect(workOpen({ status, at: ago(120) }, null, ago(119), T0), status).toBe(true);
      expect(workOpen({ status, at: ago(120) }, turnEnd(31, "AGENT"), ago(31), T0), status).toBe(true);
      expect(workOpen({ status, at: ago(120) }, turnEnd(29), ago(29), T0), status).toBe(true);
      expect(workOpen({ status, at: ago(120) }, turnEnd(31), ago(29), T0), status).toBe(true);
      expect(workOpen({ status, at: ago(120) }, turnEnd(31), ago(31), T0), status).toBe(false);
      // Operator 3/12 (Eva/Cody: Codex stopped mid-turn on its quota, no turn end, open 3 days): unmoved two hours settles it.
      expect(workOpen({ status, at: ago(130) }, null, ago(119), T0), status).toBe(true);
      expect(workOpen({ status, at: ago(4320) }, null, ago(121), T0), status).toBe(false);
    }
    for (const status of ["NEEDS_YOU", "QUESTION"]) expect(workOpen({ status, at: ago(600) }, turnEnd(599), ago(599), T0), status).toBe(true);
    for (const status of ["DONE", "FAILED"]) expect(workOpen({ status, at: ago(1) }, null, null, T0), status).toBe(false);
    expect(workOpen(null, turnEnd(1), ago(1), T0)).toBe(false);

    // The tick's line follows it: open work at 29 minutes, the save at 31 (it read only the report and the state before, never Space's turn end).
    const last = { status: "PROGRESS", at: ago(120), summary: "Mail signals: read 0" };
    const tick = async (min: number) => {
      const f = fixture({ lastWorkReport: async () => last, panes: [{ pane: andy, state: "done", since: ago(min) }], reports: [report(andy.id, ago(min), "ran clean")] });
      await f.orders.tickOwner(owner);
      return f.finished();
    };
    // Operator 15/12: settled (28/11) frees it for its next step, never for a save or close: finished needs its last report done.
    expect(await tick(29)).toContain("its work is not finished");
    expect(await tick(31)).toContain("its work is not finished");

    // 2/12 Phase C (Bruno/Kate, Iris, Bob, Emma): a settled progress pane that just finished its "save to memory" turn (< SETTLE_MS, SAVE_REQUESTED) must not reopen as "its work is open".
    const closePane = vi.fn<NonNullable<StandingOrdersDeps["closePane"]>>(async () => true);
    const saving = fixture({ closePane, lastWorkReport: async () => last, panes: [{ pane: andy, state: "done", since: ago(31) }], reports: [report(andy.id, ago(31), "ran clean")] });
    await saving.orders.saveRequested(owner, room.id, [andy.id]);
    saving.advance(MIN);
    saving.state.panes = [{ pane: andy, state: "done", since: iso(T0 + 45_000) }];
    saving.state.reports = [report(andy.id, iso(T0 + 45_000), "Saved to Space Memory: space_memory:ab12cd34ef56.")];
    await saving.orders.tickOwner(owner);
    expect(saving.finished()).toContain("its work is not finished");
    saving.advance(2 * MIN);
    await saving.orders.tickOwner(owner);
    expect(closePane).not.toHaveBeenCalled();
  });

  it("plan clipboard:CTVaL1V3kAFM step 8: a prompt typed after the tick's snapshot, or a turn that runs now, keeps the pane open on Space's own close", async () => {
    const closePane = vi.fn<NonNullable<StandingOrdersDeps["closePane"]>>(async () => true);
    const state = { working: true, typed: false };
    // lastWorkReport is read between the snapshot and the close: the prompt lands there.
    const deps = (pane: Pane) => ({ closePane, paneWorking: async () => state.working,
      lastWorkReport: async () => { if (state.typed) noteSpacePrompt(pane.id, T0 + 6 * MIN); return { status: "DONE", at: iso(T0 - 40 * MIN), summary: "Fixed the export." }; } });
    // The close after a save Space verified.
    const eve = cli("pane:eve8step", "Eve");
    const f = fixture({ ...deps(eve), panes: [{ pane: eve, state: "done", since: iso(T0 - 31 * MIN) }] });
    await f.orders.saveRequested(owner, room.id, [eve.id]);
    f.state.panes = [{ pane: eve, state: "done", since: iso(T0 + 2 * MIN) }];
    f.state.reports = [report(eve.id, iso(T0 + 2 * MIN), "Saved what I learned: space_memory:ab12cd34ef56.")];
    f.advance(5 * MIN);
    // The snapshot read it done, its turn runs now: no close and no "close it now" line; the row stays verified for the next tick.
    expect(await f.orders.tickOwner(owner)).toMatchObject({ paneLines: 0, stalledPlans: 0, turn: null });
    state.working = false; state.typed = true;
    expect(await f.orders.tickOwner(owner)).toMatchObject({ paneLines: 0, stalledPlans: 0, turn: null });
    expect(closePane).not.toHaveBeenCalled();
    expect((await f.closeouts.list(owner))[0]).toMatchObject({ state: "VERIFIED" });
  });

  it("closes a pane whose save it verified itself, with no turn; a refused close, or work after the save, goes back to Nous (plan qH5emwVaV6yO step 10)", async () => {
    const closePane = vi.fn<NonNullable<StandingOrdersDeps["closePane"]>>(async () => true);
    const f = fixture({ closePane });
    await f.orders.saveRequested(owner, room.id, [andy.id]);
    f.state.panes = [{ pane: andy, state: "done", since: iso(T0 + 2 * MIN) }];
    f.state.reports = [report(andy.id, iso(T0 + 2 * MIN), "Saved what I learned: space_memory:ab12cd34ef56.")];
    f.advance(5 * MIN);
    // Verified this tick, the pane fresh from its save turn: closed at once, no STANDING turn.
    expect(await f.orders.tickOwner(owner)).toMatchObject({ paneLines: 0, stalledPlans: 0, turn: null });
    expect(closePane).toHaveBeenCalledWith(owner, room.id, andy.id);
    expect((await f.closeouts.list(owner))[0]).toMatchObject({ state: "CLOSED", reason: "closed by Space after its memory save" });
    // Operator 3/12: Nous hears every close Space makes itself.
    expect(f.notice).toHaveBeenCalledWith(owner, `space-closed:${andy.id}`, expect.stringContaining(`Space closed Main/Andy (${andy.id}) after its memory save space_memory:ab12cd34ef56`));
    expect(f.standing).not.toHaveBeenCalled();
    // The close refused (a needs-you card came, the room tool said no): Nous gets the line as before.
    const refused = fixture({ closePane: async () => false });
    await refused.orders.saveRequested(owner, room.id, [andy.id]);
    refused.state.panes = [{ pane: andy, state: "done", since: iso(T0 + 2 * MIN) }];
    refused.state.reports = f.state.reports;
    refused.advance(5 * MIN);
    expect(await refused.orders.tickOwner(owner)).toMatchObject({ paneLines: 1, turn: null });
    expect(refused.finished()).toContain("verified space_memory:ab12cd34ef56 → close it now (space_close_pane)");
    // A needs-you on the pane keeps it open whatever the save; once answered, a pane that worked again since the save goes to Nous.
    closePane.mockClear();
    const waiting = fixture({ closePane });
    await waiting.orders.saveRequested(owner, room.id, [andy.id]);
    waiting.state.panes = [{ pane: andy, state: "done", since: iso(T0 + 2 * MIN) }];
    waiting.state.reports = f.state.reports;
    waiting.state.notifications = [{ id: "n1", paneId: andy.id, roomId: room.id, source: "AGENT", kind: "NEEDS_YOU", status: "OPEN", severity: "ATTENTION", payload: {}, updatedAt: iso(T0) } as unknown as SpaceNotification];
    waiting.advance(5 * MIN);
    await waiting.orders.tickOwner(owner);
    expect(closePane).not.toHaveBeenCalled();
    waiting.state.notifications = [];
    waiting.state.panes = [{ pane: andy, state: "done", since: iso(T0 + 40 * MIN) }];
    waiting.advance(40 * MIN);
    expect(await waiting.orders.tickOwner(owner)).toMatchObject({ paneLines: 1, turn: null });
    // Step 3 (plan clipboard:CTVaL1V3kAFM): the close would be refused, so the line asks a new save, never "close it now".
    expect(waiting.finished()).toContain(`worked after its save space_memory:ab12cd34ef56 (10:05 UTC), not saved since`); expect(waiting.finished()).toContain(`→ send it exactly "${NOUS_SAVE_TEXT}"`);
    expect(waiting.finished()).not.toContain("close it now");
    expect(closePane).not.toHaveBeenCalled();
    expect((await waiting.closeouts.list(owner))[0]).toMatchObject({ state: "VERIFIED" });
  });

  it("never closes a pane prompted since it finished, or with a prompt held or scheduled for it (13/11 Eva/Andy: closed 18 s after Nous typed its plan step)", async () => {
    const closePane = vi.fn<NonNullable<StandingOrdersDeps["closePane"]>>(async () => true);
    const eva = cli("pane:eva00001", "Eva");
    const verified = async (options: { prompts?: ReadonlySet<string> | null } = {}) => {
      const f = fixture({ closePane, panes: [{ pane: eva, state: "done", since: iso(T0 + 2 * MIN) }], ...options });
      noteSpacePrompt(eva.id, T0); // the save's own text, typed just before its row: not new work
      await f.orders.saveRequested(owner, room.id, [eva.id]);
      f.state.reports = [report(eva.id, iso(T0 + 2 * MIN), "Saved what I learned: space_memory:ab12cd34ef56.")];
      f.advance(5 * MIN);
      return f;
    };
    await (await verified()).orders.tickOwner(owner);
    expect(closePane).toHaveBeenCalledWith(owner, room.id, eva.id);
    closePane.mockClear();
    // Nous types the next plan step at +4 min; the dashboard still reads done since +2: kept, and no "close it now" line.
    const f = await verified();
    noteSpacePrompt(eva.id, T0 + 4 * MIN);
    expect(await f.orders.tickOwner(owner)).toMatchObject({ paneLines: 0, turn: null });
    // Step 3 (plan clipboard:CTVaL1V3kAFM): the prompt voided the ask, so the save from before it verifies nothing.
    expect((await f.closeouts.list(owner))[0]).toMatchObject({ state: "SAVE_REQUESTED" });
    // Its turn ended after the prompt: no longer new, and it worked after the ask, so Nous asks a new save (the close would be refused).
    f.state.panes = [{ pane: eva, state: "done", since: iso(T0 + 20 * MIN) }];
    f.advance(40 * MIN);
    await f.orders.tickOwner(owner);
    expect(f.finished()).toContain(`Main/Eva · done 25 min · worked after its save was asked (10:00 UTC), not saved since`); expect(f.finished()).toContain(`→ send it exactly "${NOUS_SAVE_TEXT}"`);
    expect((await f.orders.roomCloseouts(owner, room.id))[0]).toMatchObject({ closable: false, save: "save asked 10:00 UTC predates its last work, not asked since" });
    // The new ask is a first ask, not "asked twice".
    expect((await f.orders.saveRepeats(owner, [eva.id])).size).toBe(0);
    await f.orders.saveRequested(owner, room.id, [eva.id]);
    expect((await f.closeouts.list(owner))[0]).toMatchObject({ state: "SAVE_REQUESTED", requestedAt: iso(T0 + 45 * MIN), retriedAt: null });
    // A prompt held or scheduled for it, or a failed read of them, keeps it too.
    for (const prompts of [new Set([eva.id]), null]) await (await verified({ prompts })).orders.tickOwner(owner);
    // The operator's own line after it finished counts like Space's.
    const typed = await verified();
    noteOperatorPaneInput(eva.id, "και το επόμενο\r", T0 + 4 * MIN);
    await typed.orders.tickOwner(owner);
    expect(closePane).not.toHaveBeenCalled();
    expect([...promptsComing([
      { kind: "nous_held", actorId: owner, key: "pane:a", value: { status: "HELD" } },
      { kind: "schedule", actorId: owner, key: "s1", value: { status: "SCHEDULED", condition: "AT_TIME", command: { actions: [{ kind: "pane", operation: "continue", target: { paneIds: ["pane:b"] } }] } } },
      { kind: "schedule", actorId: owner, key: "s2", value: { status: "COMPLETED", command: { actions: [{ target: { paneIds: ["pane:c"] } }] } } },
      { kind: "schedule", actorId: "user:other", key: "s3", value: { status: "SCHEDULED", command: { actions: [{ target: { paneIds: ["pane:d"] } }] } } }
    ], owner)]).toEqual(["pane:a", "pane:b"]);
  });

  it("hands an unverified save back to Nous after 20 minutes: ask once more, then close or keep open", async () => {
    const f = fixture();
    await f.orders.saveRequested(owner, room.id, [andy.id]);
    f.advance(21 * MIN);
    expect(await f.orders.tickOwner(owner)).toMatchObject({ paneLines: 1, turn: null });
    expect(f.finished()).toContain(`save asked 10:00 UTC, not verified after 21 min → read its reports (space_pane_reports); ask once more with exactly "${NOUS_SAVE_RETRY_TEXT}", or record KEEP_OPEN`);
    await f.orders.saveRequested(owner, room.id, [andy.id]);
    expect((await f.closeouts.list(owner))[0]).toMatchObject({ state: "SAVE_RETRIED", retriedAt: iso(T0 + 21 * MIN) });
    f.advance(21 * MIN);
    expect(await f.orders.tickOwner(owner)).toMatchObject({ paneLines: 1, turn: null });
    expect(f.finished()).toContain("save asked 10:21 UTC, not verified after 21 min → read its reports (space_pane_reports); asked twice and space_close_pane refuses it unverified: its work finished, "
      + "save its state yourself (space_memory_save naming its pane id or \"Room/Pane\"), then close it (space_close_pane), or record KEEP_OPEN");
    // KEEP_OPEN with a next check takes the pane off the list until then; a pane closed elsewhere ends its row.
    f.state.checks = [check("KEEP_OPEN", iso(T0 + 3 * 3_600_000))];
    f.advance(31 * MIN);
    expect(await f.orders.tickOwner(owner)).toMatchObject({ paneLines: 0, turn: null });
    // A room whose activity could not be read closes nothing.
    f.state.unread = true;
    await f.orders.tickOwner(owner);
    expect((await f.closeouts.list(owner))[0]).toMatchObject({ state: "SAVE_RETRIED" });
    f.state.unread = false;
    f.state.panes = [];
    await f.orders.tickOwner(owner);
    expect((await f.closeouts.list(owner))[0]).toMatchObject({ state: "CLOSED", reason: "closed elsewhere" });
  });

  it("keeps the save ask when space_answer_pane's fallback only typed a menu key (6/12 Eva/Kate: \"0\" to a CLI survey, then a second save 135 s later)", async () => {
    const f = fixture();
    const pane = "pane:menukey1";
    await f.orders.saveRequested(owner, room.id, [pane]);
    noteSpaceWorkPrompt(pane, "0"); // what sendInstead's space_send_to_pane reaches through submitCliPrompt
    f.advance(23_000);
    expect((await f.orders.saveRepeats(owner, [pane])).get(pane)).toMatch(/^asked 10:00 UTC, .*after 20 min/);
  });

  it("refuses a save asked again before its 20 minutes, or a third time; new work typed since frees it (21/11: load 13-19 %, 25 saves against 9 work sends)", async () => {
    const f = fixture();
    const pane = "pane:repeat01"; // its own id: the prompt clock is module-wide
    expect((await f.orders.saveRepeats(owner, [pane])).size).toBe(0);
    await f.orders.saveRequested(owner, room.id, [pane]);
    f.advance(5 * MIN);
    expect((await f.orders.saveRepeats(owner, [pane])).get(pane)).toMatch(/^asked 10:00 UTC, .*after 20 min/);
    f.advance(16 * MIN);
    expect((await f.orders.saveRepeats(owner, [pane])).size).toBe(0);
    await f.orders.saveRequested(owner, room.id, [pane]);
    f.advance(30 * MIN);
    expect((await f.orders.saveRepeats(owner, [pane])).get(pane)).toMatch(/^asked twice already \(last 10:21 UTC\).*finished and it cannot save: save its state yourself \(space_memory_save naming its pane id or "Room\/Pane"\), then close it$/);
    noteSpacePrompt(pane, T0 + 52 * MIN);
    expect((await f.orders.saveRepeats(owner, [pane])).size).toBe(0);
    // 21/11 Dana: a verified save is not asked again until new work reaches the pane.
    const rows = await f.closeouts.list(owner);
    await f.closeouts.save(owner, { ...rows[0]!, state: "VERIFIED", verifiedMemoryId: "space_memory:d5361e10", requestedAt: iso(T0 + 53 * MIN), retriedAt: null, updatedAt: iso(T0 + 53 * MIN) });
    expect((await f.orders.saveRepeats(owner, [pane])).get(pane)).toBe("saved already (space_memory:d5361e10, 10:53 UTC): close it (space_close_pane) or give it its next work");
    // Goal 5acd171d: only a verified save with nothing typed since starts its next work fresh.
    expect(await f.orders.savedUnprompted(owner, [pane, "pane:other001"])).toEqual(new Set([pane]));
    noteSpacePrompt(pane, T0 + 54 * MIN);
    expect((await f.orders.saveRepeats(owner, [pane])).size).toBe(0);
    expect((await f.orders.savedUnprompted(owner, [pane])).size).toBe(0);
  });

  it("brings a pane the board says waits on the operator back to Nous once it is finished 30 minutes, until Nous records the wait", async () => {
    const f = fixture({ summaries: [summary("OPERATOR", iso(T0 - 5 * MIN))] });
    expect(await f.orders.tickOwner(owner)).toMatchObject({ paneLines: 1, turn: null });
    expect(f.finished()).toContain(`- Main/Andy · done 31 min · the board says it waits on operator ("…"), nothing is open for the operator → read it (space_pane_reports): send it exactly "${NOUS_SAVE_TEXT}"`);
    f.state.checks = [check("WAITING_OPERATOR", iso(T0 + 24 * 60 * MIN))];
    f.advance(31 * MIN);
    expect(await f.orders.tickOwner(owner)).toMatchObject({ paneLines: 0, turn: null });
  });

  it("keeps a pane whose task runs within the hour open, closes other task panes with a note, and brings nothing when the orders are off", async () => {
    const bob = cli("pane:bob00001", "Bob");
    const f = fixture({ panes: [{ pane: andy, state: "done", since: iso(T0 - 2 * 3_600_000) }, { pane: bob, state: "done", since: iso(T0 - 31 * MIN) }],
      tasks: [task(andy.id, { kind: "DAILY", nextRunAt: iso(T0 + 20 * MIN) }), { ...task(bob.id), id: "task:weekly001", title: "Weekly report" }] });
    expect(await f.orders.tickOwner(owner)).toMatchObject({ paneLines: 1 });
    expect(f.finished()).not.toContain("Main/Andy");
    expect(f.finished()).toContain('- Main/Bob · done 31 min · task "Weekly report": Space reopens the pane when it runs · save not asked yet');
    f.state.settings = nousSettingsSchema.parse({ enabled: true, standingOrders: { closeFinishedPanes: false, dailyReview: false } });
    f.advance(31 * MIN);
    expect(await f.orders.tickOwner(owner)).toMatchObject({ paneLines: 0, stalledPlans: 0, turn: null });
    expect(f.notice.mock.calls.filter(([, key]) => key.startsWith("finished:"))).toHaveLength(1);
  });

  it("brings every stalled plan once per stalled window, and again when the turn could not start", async () => {
    const stalled = plan("clipboard:a", andy.id, 40, iso(T0 - 4 * 3_600_000));
    const f = fixture({ panes: [{ pane: andy, state: "idle", since: iso(T0 - 10 * MIN) }], plans: [stalled, plan("clipboard:b", andy.id, 10, iso(T0 - 30 * MIN))],
      standing: async () => "CAPPED" });
    expect(await f.orders.tickOwner(owner)).toMatchObject({ paneLines: 0, stalledPlans: 1, turn: "CAPPED" });
    expect(f.text()).toContain("## Stalled plans (operator rule: every open plan moves to 100%; take exactly one concrete action per plan now)");
    expect(f.text()).toContain('- [clipboard:a] "Plan a" IN_PROGRESS 40% · unchanged 4 h');
    expect(f.text()).not.toContain("clipboard:b");
    // Capped: not marked as nudged, so the next tick brings it again; started: marked, and quiet for the stalled window.
    f.standing.mockImplementation(async () => "STARTED");
    f.advance(10 * MIN);
    expect(await f.orders.tickOwner(owner)).toMatchObject({ stalledPlans: 1, turn: "STARTED" });
    f.advance(2 * 3_600_000);
    expect(await f.orders.tickOwner(owner)).toMatchObject({ stalledPlans: 0, turn: null });
    // Eight hours on (the window is at least 8 h, operator 5/11 20:44 BKK), plan a comes again and plan b joins it.
    f.advance(6 * 3_600_000);
    expect(await f.orders.tickOwner(owner)).toMatchObject({ stalledPlans: 2, turn: "STARTED" });
    expect(f.text()).toContain("clipboard:b");
  });

  it("leaves a plan the plan map holds on a date, another plan or the server out of the stalled nudges once its waiting steps are BLOCKED (2026-10-25; operator 3/11 23:11 BKK)", async () => {
    const stalled = plan("clipboard:a", andy.id, 40, iso(T0 - 4 * 3_600_000));
    const held = plan("clipboard:b", andy.id, 10, iso(T0 - 5 * 3_600_000), ["COMPLETED", "BLOCKED"]);
    const f = fixture({ panes: [{ pane: andy, state: "idle", since: iso(T0 - 10 * MIN) }], plans: [stalled, held], standing: async () => "STARTED",
      planMap: async (_owner, plans) => buildPlanMap({ plans: plans.map((item) => item.id === "clipboard:b" ? { ...item, waitsOn: { kind: "DATE", what: "the launch window", until: iso(T0 + 86_400_000) } } : item),
        executions: [], summaries: [], reports: [], holds: [], now: new Date(T0) }) });
    expect(await f.orders.tickOwner(owner)).toMatchObject({ stalledPlans: 1, turn: "STARTED" });
    expect(f.text()).toContain("[clipboard:a]");
    expect(f.text()).not.toContain("[clipboard:b]");
  });

  it("operator 3/11 23:11 BKK: a plan behind another plan or a closed pane's wait, with a step that can run, is nudged; a hard server hold keeps every held plan out", async () => {
    // 3/11: 10 plans sat "Not on a pane" for hours; 6 had a dependsOn on an open plan, and the plan map's PLAN hold hid every step they could run.
    const root = plan("clipboard:r", andy.id, 40, iso(T0 - 10 * MIN));
    const leaf = { ...plan("clipboard:l", "pane:gone0001", 60, iso(T0 - 10 * MIN)), dependsOn: ["clipboard:r"] } as ClipboardItem;
    const holds: NousGlobalHold[] = [];
    const f = fixture({ panes: [{ pane: andy, state: "working", since: iso(T0 - 5 * MIN) }], plans: [root, leaf], standing: async () => "STARTED",
      planMap: async (_owner, plans) => buildPlanMap({ plans, executions: [], summaries: [], reports: [], holds, now: new Date(T0) }) });
    expect(await f.orders.tickOwner(owner)).toMatchObject({ stalledPlans: 1, turn: "STARTED" });
    expect(f.text()).toContain("- [clipboard:l] \"Plan l\" IN_PROGRESS 60% · unchanged 0.2 h");
    expect(f.text()).toContain("no open pane · STALLED: no open pane · its plan waits on another plan: Plan r: that wait covers only the steps it names");
    // The merge queue paused: nothing that waits is nudged until it clears.
    holds.push({ kind: "QUEUE_PAUSED", text: "The dev merge queue is paused.", since: iso(T0) });
    f.advance(4 * 3_600_000);
    expect(await f.orders.tickOwner(owner)).toMatchObject({ stalledPlans: 0 });
  });

  it("a parked plan whose NOUS or AGENT condition stays open past the stalled window is an item to act on, once per window (operator 13/11 nous_msg:4080b166)", async () => {
    const condition = (id: string, who: string, state = "OPEN") => ({ id, who, what: `do ${id}`, check: { kind: "MANUAL" }, state, checkedAt: null, metAt: state === "MET" ? iso(T0 - 9 * 3_600_000) : null, evidence: null });
    const parked = (id: string, since: number, conditions: unknown[]) => ({ ...plan(id, null, 60, iso(since)), isCompleted: true,
      parked: { reason: `Closed ${id}`, since: iso(since), conditions, resumedAt: null } }) as unknown as ClipboardItem;
    let stored: Record<string, number> = {};
    const parkedStore = { read: async () => stored, write: async (entries: Record<string, number>) => { stored = entries; } };
    const list = [
      parked("clipboard:mine", T0 - 10 * 3_600_000, [condition("c1", "NOUS"), condition("c2", "OPERATOR")]),
      parked("clipboard:theirs", T0 - 10 * 3_600_000, [condition("c1", "THIRD_PARTY")]),
      parked("clipboard:fresh", T0 - 30 * MIN, [condition("c1", "AGENT")]),
      // A condition met 9 h ago is progress: the clock starts there.
      parked("clipboard:moved", T0 - 20 * 3_600_000, [condition("c1", "MET", "MET"), condition("c2", "AGENT")]),
      // 4/12: a THIRD_PARTY wait comes back once a day to check for their answer.
      parked("clipboard:waited", T0 - 30 * 3_600_000, [condition("c1", "THIRD_PARTY"), condition("c2", "OPERATOR")])];
    const f = fixture({ panes: [], parked: list, parkedStore });
    await f.orders.tickOwner(owner);
    expect(f.text()).toContain("## Parked plans waiting on you");
    expect(f.text()).toContain('- Parked plan [clipboard:mine] "Plan e" closed at 60%, unmoved 10 h · c1 NOUS: do c1: do it now');
    expect(f.text()).toContain("[clipboard:moved]");
    expect(f.text()).toContain('- Parked plan [clipboard:waited] "Plan d" closed at 60%, unmoved 30 h · c1 THIRD_PARTY: do c1: check for their answer now');
    for (const id of ["clipboard:theirs", "clipboard:fresh"]) expect(f.text()).not.toContain(id);
    const [, , , options] = f.standing.mock.calls.at(-1)!;
    expect(options?.items?.map((item) => item.key)).toEqual(["parked:clipboard:mine", "parked:clipboard:moved", "parked:clipboard:waited"]);
    // Once per window.
    f.advance(30 * MIN);
    const calls = f.standing.mock.calls.length;
    await f.orders.tickOwner(owner);
    expect(f.standing.mock.calls.slice(calls).some((call) => String(call[2]).includes("Parked plans waiting on you"))).toBe(false);
    // 5/12: an API restart (a new instance on the same store) lists none again before its window (4/12: PW27POretOHM listed after each of 10 restarts).
    const restarted = fixture({ panes: [], parked: list, parkedStore });
    await restarted.orders.tickOwner(owner);
    expect(restarted.standing.mock.calls.some((call) => String(call[2]).includes("Parked plans waiting on you"))).toBe(false);
  });

  it("the push: open requests whose pane is done 15+ min (Turbo 5+) come with the plans as items, never one whose pane works, rested less, or is closed or gone (operator 3/11 23:11 BKK)", async () => {
    const low = vi.fn(async () => "Utilization stayed under the 90% target for 15 min.");
    const request = (key: string, extra: Partial<SweepRequest>): SweepRequest => ({ key, messageId: `nous_msg:${key}`, words: `request ${key}`, openedAt: iso(T0 - 3 * 60 * MIN), ...extra });
    const open = [request("gone", { pane: "pane:gone0001" }), request("idle", { pane: andy.id, paneName: "Andy", paneState: "idle", paneSince: iso(T0 - 40 * MIN) }),
      request("fresh", { pane: andy.id, paneName: "Andy", paneState: "idle", paneSince: iso(T0 - 10 * MIN) }), request("busy", { pane: andy.id, paneName: "Andy", paneState: "working", paneSince: iso(T0 - 90 * MIN) }),
      // queue 3/12 REVIEW: one that waits on the operator's open card is no push item until the card is answered.
      request("carded", { pane: andy.id, paneName: "Andy", paneState: "idle", paneSince: iso(T0 - 40 * MIN), waitsOn: "nous_decision:11a554c2a18e4757bf24f769" })];
    const f = fixture({ panes: [{ pane: andy, state: "idle", since: iso(T0 - 40 * MIN) }], utilizationLow: low,
      requests: { zone: async () => "UTC", open: async () => open, progress: async () => {} } });
    f.state.settings = nousSettingsSchema.parse({ enabled: true });
    await f.orders.tickOwner(owner);
    const [, , text, items] = f.notice.mock.calls.find((call) => (call as unknown[])[1] === "utilization-low") as unknown as [string, string, string, Array<Record<string, unknown>>];
    expect(text).toContain("Open requests whose pane is done:");
    expect(items.slice(1)).toEqual([expect.objectContaining({ key: "request:idle", kind: "REQUEST", requestKey: "idle", messageId: "nous_msg:idle", paneName: "Andy", line: expect.stringContaining("Andy idle since") })]);
  });

  it("the push never carries a request whose pane is closed or gone, unchanged or changed, every 10 min: request-done's one line routes it (21/11 REVIEW: 521 INBOX turns/24h)", async () => {
    const low = vi.fn(async () => "Utilization stayed under the 90% target for 15 min.");
    const openedAt = iso(T0 - 3 * 60 * MIN);
    const open: SweepRequest[] = [{ key: "gone", messageId: "nous_msg:gone", words: "request gone", openedAt, pane: "pane:gone0001" },
      { key: "idle", messageId: "nous_msg:idle", words: "request idle", openedAt, pane: andy.id, paneName: "Andy", paneState: "idle", paneSince: iso(T0 - 40 * MIN) }];
    const f = fixture({ panes: [{ pane: andy, state: "idle", since: iso(T0 - 40 * MIN) }], utilizationLow: low,
      requests: { zone: async () => "UTC", open: async () => open, progress: async () => {} } });
    f.state.settings = nousSettingsSchema.parse({ enabled: true });
    const keys: string[][] = [];
    for (let round = 0; round < 4; round += 1) {
      if (round === 3) open[0] = { ...open[0]!, report: "new step reported" };
      const before = f.notice.mock.calls.length;
      await f.orders.tickOwner(owner);
      const call = f.notice.mock.calls.slice(before).find((entry) => (entry as unknown[])[1] === "utilization-low") as unknown as [string, string, string, Array<{ key: string }>];
      keys.push(call[3].map((item) => item.key).filter((key) => key.startsWith("request:")));
      f.advance(11 * MIN);
    }
    expect(keys).toEqual([["request:idle"], ["request:idle"], ["request:idle"], ["request:idle"]]);
  });

  it("a requests sweep with no item (every request's pane working) starts no turn of its own and waits 15 minutes (goal 5acd171d)", async () => {
    const working: SweepRequest = { key: "busy", messageId: "nous_msg:busy", words: "request busy", openedAt: iso(T0 - 60 * MIN), pane: "pane:cody0001", paneName: "Main/Cody",
      paneState: "working", paneSince: iso(T0 - 10 * MIN), report: null, evidence: null };
    let requests = [working];
    const open = vi.fn(async () => requests);
    const f = fixture({ panes: [], requests: { zone: async () => "Asia$1Jakarta", open, progress: async () => {} } });
    await f.orders.tickOwner(owner);
    expect(f.standing).not.toHaveBeenCalled();
    // Swept: the next tick within 15 minutes does not read it again; once a request needs an act, the sweep is a turn.
    f.advance(10 * MIN);
    await f.orders.tickOwner(owner);
    expect(open).toHaveBeenCalledTimes(1);
    requests = [{ ...working, paneState: "idle" }];
    f.advance(21 * MIN);
    await f.orders.tickOwner(owner);
    expect(f.text()).toContain("Main/Cody idle");
  });

  it("1/12 stable (9 API restarts, a STANDING turn each for the same requests): an unchanged sweep is not swept again after a restart", async () => {
    const idle: SweepRequest = { key: "idle", messageId: "nous_msg:idle", words: "request idle", openedAt: iso(T0 - 60 * MIN), pane: "pane:cody0001", paneName: "Main/Cody",
      paneState: "idle", paneSince: iso(T0 - 40 * MIN), report: null, evidence: null };
    const lines = new Map<string, string>();
    const requests = (open: SweepRequest[]) => ({ zone: async () => "Asia$1Jakarta", open: async () => open, progress: async () => {}, seenAt: async (_owner: string, key: string) => lines.get(key) ?? null });
    const standing: StandingOrdersDeps["standing"] = async (_owner, _reason, _text, options) => { for (const key of Object.keys(options?.meta ?? {})) lines.set(key, iso(T0)); return "STARTED"; };
    const before = fixture({ panes: [], standing, requests: requests([idle]) });
    await before.orders.tickOwner(owner);
    expect(before.text()).toContain("Main/Cody idle");
    const after = fixture({ panes: [], standing, requests: requests([idle]) });
    await after.orders.tickOwner(owner);
    expect(after.standing).not.toHaveBeenCalled();
    // A changed request is swept at once after the restart.
    const changed = fixture({ panes: [], standing, requests: requests([{ ...idle, report: "05:00 UTC done: shipped" }]) });
    await changed.orders.tickOwner(owner);
    expect(changed.text()).toContain("newest report 05:00 UTC done: shipped");
  });

  it("the requests sweep never lists a request whose closed pane request-done already told (paneGone): no turn for it every 8 hours (21/11 REVIEW)", async () => {
    const gone: SweepRequest = { key: "gone", messageId: "nous_msg:gone", words: "request gone", openedAt: iso(T0 - 3 * 60 * MIN), pane: "pane:gone0001", goneTold: true };
    const f = fixture({ panes: [], requests: { zone: async () => "Asia$1Jakarta", open: async () => [gone], progress: async () => {} } });
    await f.orders.tickOwner(owner);
    expect(f.standing).not.toHaveBeenCalled();
    // Not yet told: it is still swept.
    const told = fixture({ panes: [], requests: { zone: async () => "Asia$1Jakarta", open: async () => [{ ...gone, goneTold: false }], progress: async () => {} } });
    await told.orders.tickOwner(owner);
    expect(told.text()).toContain("pane:gone0001 closed or gone");
  });

  it("runs each owner on its own interval from the minute tick, and the Away round every 30 minutes while the operator is away", async () => {
    const f = fixture({ panes: [], away: true });
    await f.orders.tick();
    expect(f.standing).toHaveBeenCalledWith(owner, "HEARTBEAT", expect.stringMatching(/^Away round: 0 open plans; look over the plans and the panes/));
    f.advance(5 * MIN);
    await f.orders.tick();
    expect(f.standing).toHaveBeenCalledTimes(1);
    f.advance(6 * MIN);
    await f.orders.tick();
    expect(f.standing).toHaveBeenCalledTimes(1);
    f.advance(20 * MIN);
    await f.orders.tick();
    expect(f.standing).toHaveBeenCalledTimes(2);
    f.state.settings = nousSettingsSchema.parse({ enabled: false });
    f.advance(31 * MIN);
    await f.orders.tick();
    expect(f.standing).toHaveBeenCalledTimes(2);
  });
});

describe("standing orders with low Claude quota", () => {
  it("skips stalled-plan nudges while conserving, keeps save/close checks, and nudges after recovery", async () => {
    const stalled = plan("clipboard:stalled", null, 40, iso(T0 - 4 * 3_600_000));
    const f = fixture({ plans: [stalled] });
    f.state.lowToken = true;
    expect(await f.orders.tickOwner(owner)).toMatchObject({ paneLines: 1, stalledPlans: 0, turn: null });
    expect(f.finished()).toContain("save not asked yet");
    expect(f.standing).not.toHaveBeenCalled();
    const marks = await f.marks.observe(owner, [{ planId: stalled.id, percent: 40, since: iso(T0 - 4 * 3_600_000) }]);
    expect(marks.get(stalled.id)?.lastNudgedAt).toBeNull();
    f.state.lowToken = false;
    f.advance(11 * MIN);
    expect(await f.orders.tickOwner(owner)).toMatchObject({ stalledPlans: 1, turn: "STARTED" });
    expect(f.text()).toContain("clipboard:stalled");
  });
});

describe("standing orders move work on their own (plan clipboard:ZWJJdBgHm64Z, operator 31/10 22:19 BKK)", () => {
  const H = 3_600_000;
  it("B: in LOW nudges the stalled plans whose pane runs on a pool the Provider advice does not avoid; CRITICAL skips them all", async () => {
    // 31/10 from 22:18 BKK: LOW while Claude Max still had 79 % of its week and Codex was the pool short of room, and every plan stopped.
    const cody = cli("pane:cody0001", "Cody", { terminalRuntimeId: "cli:codex" });
    const panes: PaneState[] = [{ pane: andy, state: "working", since: iso(T0 - MIN) }, { pane: cody, state: "working", since: iso(T0 - MIN) }];
    const plans = [plan("clipboard:onclaude", andy.id, 40, iso(T0 - 4 * H)), plan("clipboard:oncodex", cody.id, 40, iso(T0 - 4 * H)), plan("clipboard:nopane", null, 40, iso(T0 - 4 * H))];
    const f = fixture({ panes, plans, spend: { mode: "LOW", avoid: ["codex"] } });
    expect(await f.orders.tickOwner(owner)).toMatchObject({ stalledPlans: 2, turn: "STARTED" });
    expect(f.text()).toContain("clipboard:onclaude");
    expect(f.text()).toContain("clipboard:nopane");
    expect(f.text()).not.toContain("clipboard:oncodex");
    // Hold A: each nudged plan is an item of that turn.
    expect((f.standing.mock.calls.at(-1)![3] as { items: Array<{ key: string; kind: string; pane?: string }> }).items).toEqual([
      expect.objectContaining({ key: "plan:clipboard:onclaude", kind: "PLAN", plan: "clipboard:onclaude", pane: andy.id }),
      expect.objectContaining({ key: "plan:clipboard:nopane", kind: "PLAN", plan: "clipboard:nopane" })]);
    const critical = fixture({ panes, plans, spend: { mode: "CRITICAL", avoid: [] } });
    expect(await critical.orders.tickOwner(owner)).toMatchObject({ stalledPlans: 0 });
  });

  it("C: by day, when one changes (at most every 15 minutes; unchanged every 4 hours), lists every open request with its pane, report and evidence; the ones not moving are items; D keeps the 09:00 count", async () => {
    // T0 is 17:00 in Jakarta. Request a looks finished (its pane idle); request b's pane works: listed, no item.
    const open: SweepRequest[] = [
      { key: "request-done:open:a", messageId: "nous_msg:aaaaaaaaaaaaaaaaaaaaaaaa", words: "Quotas tab: share left at reset", plan: "clipboard:quota1", pane: andy.id, paneName: "Main/Andy",
        paneState: "idle", paneSince: iso(T0 - 2 * H), report: "08:00 UTC done: live on dev", evidence: "plan clipboard:quota1 is 100% (completed)", openedAt: iso(T0 - 5 * H) },
      { key: "request-done:open:b", messageId: "nous_msg:bbbbbbbbbbbbbbbbbbbbbbbb", words: "Write the brief", pane: "pane:cody0001", paneName: "Main/Cody", paneState: "working",
        paneSince: iso(T0 - 10 * MIN), report: null, evidence: null, openedAt: iso(T0 - H) },
      // queue 3/12 REVIEW (HeyGen v2 pushed each sweep while its decision card waited): listed with its card, no item, even with "looks finished" evidence.
      { key: "request-done:open:c", messageId: "nous_msg:cccccccccccccccccccccccc", words: "HeyGen email v2", paneState: null, report: null, evidence: "ticket q-1 is live on stable",
        openedAt: iso(T0 - 6 * H), waitsOn: "nous_decision:11a554c2a18e4757bf24f769" }];
    let requests = open;
    const progress = vi.fn(async () => {});
    const f = fixture({ panes: [{ pane: andy, state: "working", since: iso(T0 - MIN) }], requests: { zone: async () => "Asia$1Jakarta", open: async () => requests, progress } });
    expect(await f.orders.tickOwner(owner)).toMatchObject({ turn: "STARTED" });
    expect(progress).toHaveBeenCalledWith(owner, "2026-10-21", "09:00");
    expect(f.text()).toContain("## Open requests (requests sweep by day when one changes, unchanged every 4 h;");
    expect(f.text()).toContain("- [nous_msg:aaaaaaaaaaaaaaaaaaaaaaaa] «Quotas tab: share left at reset» · open 5 h · clipboard:quota1 · Main/Andy idle since 08:00 UTC · newest report 08:00 UTC done: live on dev · looks finished: plan clipboard:quota1 is 100% (completed)");
    expect(f.text()).toContain("«Write the brief» · open 1 h · Main/Cody working since 09:50 UTC · no report");
    expect(f.text()).toContain("«HeyGen email v2» · open 6 h · no pane · no report · looks finished: ticket q-1 is live on stable · waits on the operator's nous_decision:11a554c2a18e4757bf24f769: no act until it is answered");
    expect((f.standing.mock.calls.at(-1)![3] as { items: Array<{ key: string }> }).items.map((item) => item.key)).toEqual(["request:request-done:open:a"]);
    // At most every 15 minutes, and only on a change (operator 5/11 20:44 BKK): the same requests in the same states wait 4 hours.
    f.advance(10 * MIN);
    await f.orders.tickOwner(owner);
    expect(f.standing).toHaveBeenCalledTimes(1);
    f.advance(21 * MIN);
    await f.orders.tickOwner(owner);
    expect(f.standing).toHaveBeenCalledTimes(1);
    requests = [open[0]!, { ...open[1]!, paneState: "idle", report: "10:20 UTC brief written" }, open[2]!];
    await f.orders.tickOwner(owner);
    expect(f.standing).toHaveBeenCalledTimes(2);
    expect(f.text()).toContain("Main/Cody idle since 09:50 UTC · newest report 10:20 UTC brief written");
    expect(progress).toHaveBeenCalledTimes(1);
    // Nothing open: no turn. At night (00:00 in Jakarta): no sweep.
    requests = [];
    f.advance(31 * MIN);
    await f.orders.tickOwner(owner);
    expect(f.standing).toHaveBeenCalledTimes(2);
    requests = open;
    f.advance(6 * H);
    await f.orders.tickOwner(owner);
    expect(f.standing).toHaveBeenCalledTimes(2);
    // Turbo holds no work at night (operator 22/12).
    f.state.settings = { ...f.state.settings, turboMode: true };
    await f.orders.tickOwner(owner);
    expect(f.text()).toContain("unchanged every 1 h;");
  });

  it("D: the REVIEW reports the In progress counts kept at 09:00 and 21:00 and the requests with no act for 6 hours", () => {
    const text = renderDailyReview({ facts: [], decisions: [], since: "2026-10-30T20:00:00.000Z", day: "2026-11-01", hour: 3,
      requests: { progress: [{ day: "2026-10-31", slot: "09:00", count: 35 }, { day: "2026-10-31", slot: "21:00", count: 12 }], open: 19, quiet: 4 } });
    expect(text).toContain("## Operator requests (they move on your own, plan clipboard:ZWJJdBgHm64Z)");
    expect(text).toContain("- In progress (the Requests tab): 2026-10-31 09:00 35, 2026-10-31 21:00 12; open now: 19; open more than 6 h with no act: 4 (each one is a miss");
    expect(renderDailyReview({ facts: [], decisions: [], since: "2026-10-30T20:00:00.000Z", day: "2026-11-01", hour: 3 })).not.toContain("## Operator requests");
  });

  it("2026-11-16 REVIEW (15/11: nous_msg:a6bd8d9a ×8 follow-ups): a second open follow-up naming the same operator message or plan joins the first (12/12), replaces swaps it", async () => {
    const followups = createNousFollowups({ repository: new InMemoryNousFollowupsRepository(), notice: async () => {} });
    const tools = createNousTools({ followups } as unknown as NousToolDeps);
    const ctx = { owner: "user:operator", turnId: "nous_turn:fu16", callId: "call:1", traceId: "trace:1" };
    const add = (args: Record<string, unknown>) => tools.execute("space_nous_followup", { op: "add", inMinutes: 30, ...args }, ctx);
    const first = await add({ note: "Answer the operator's nous_msg:a6bd8d9a01 once Cody reports" });
    expect(first.ok).toBe(true);
    const firstId = first.result.match(/nous_followup:[A-Za-z0-9_-]+/)![0];
    const again = await add({ note: "Re-check nous_msg:a6bd8d9a01: did Cody report?" });
    expect(again).toMatchObject({ ok: true, display: `Added to ${firstId}`, result: expect.stringContaining("this note joined it") });
    expect((await add({ note: "Plan clipboard:1NF6u6gcCwtj step 4 check" })).ok).toBe(true);
    expect((await add({ note: "Plan clipboard:1NF6u6gcCwtj again" })).display).toMatch(/^Added to nous_followup:/);
    // replaces cancels the open one and sets the new one: one open follow-up per request.
    expect((await add({ note: "Re-check nous_msg:a6bd8d9a01: did Cody report?", replaces: firstId })).ok).toBe(true);
    const open = (await tools.execute("space_nous_followup", { op: "list" }, ctx)).result.split("\n").filter((line) => line.includes("OPEN") && line.includes("nous_msg:a6bd8d9a01"));
    expect(open).toHaveLength(1);
    expect(open[0]).toContain("did Cody report?");
    // A different request is not a duplicate.
    expect((await add({ note: "Answer nous_msg:f4e7160001" })).ok).toBe(true);
  });

  it("R22-5 (goal 35813e48 «Μην αφήνεις για αύριο ότι μπορείς να κάνεις σήμερα τώρα!!»): the REVIEW lists the day's deferrals, justified or not, and counts the misses", async () => {
    // The tools record each deferral on their row: a plan's or goal's DATE wait, a follow-up on a time.
    const plan = { id: "clipboard:plan0001", source: "PLAN", title: "S6 push proof", executionStatus: "IN_PROGRESS", progressPercentage: 40, steps: [],
      waitsOn: { kind: "DATE", what: "Push proof held by quiet hours", until: "2026-11-01T02:00:00.000Z", hold: "TIME" } } as unknown as ClipboardItem;
    const followups = createNousFollowups({ repository: new InMemoryNousFollowupsRepository(), notice: async () => {} });
    const tools = createNousTools({ plans: { get: async () => plan, update: async () => plan }, followups } as unknown as NousToolDeps);
    const ctx = { owner: "user:operator", turnId: "nous_turn:r225", callId: "call:1", traceId: "trace:1" };
    expect((await tools.execute("space_plan_update", { plan: plan.id, waitsOn: { kind: "DATE", what: "Push proof held by quiet hours", until: "2099-11-01T09:00:00+07:00", hold: "TIME" } }, ctx)).meta)
      .toEqual({ deferral: { kind: "PLAN", id: plan.id, until: "2026-11-01T02:00:00.000Z", what: "Push proof held by quiet hours", waitsOn: "TIME" } });
    expect((await tools.execute("space_plan_update", { plan: plan.id, progressPercentage: 50 }, ctx)).meta).toBeUndefined();
    // Queue items 846 + 915: a time follow-up over an hour that names no real hold needs its reason, which the record keeps.
    expect((await tools.execute("space_nous_followup", { op: "add", note: "Check Bob's merge", inMinutes: 180, waitsOn: "THIRD_PARTY", reason: "Bob's CI run needs 3 h" }, ctx)).meta)
      .toMatchObject({ deferral: { kind: "FOLLOWUP", id: expect.stringMatching(/^nous_followup:/), what: "Check Bob's merge (wait reason: Bob's CI run needs 3 h)" } });

    const since = "2026-10-31T20:00:00.000Z";
    const deferral = (at: string, kind: NousDeferral["kind"], id: string, until: string, what: string, waitsOn: string | null = null): NousDeferral => ({ at, kind, id, until, what, waitsOn });
    const text = renderDailyReview({ facts: [], decisions: [], since, day: "2026-11-01", hour: 3, deferrals: [
      deferral("2026-10-31T21:39:00.000Z", "PLAN", "clipboard:plan0001", "2026-11-01T02:00:00.000Z", "Push proof held by quiet hours", "TIME"),
      deferral("2026-10-31T22:10:00.000Z", "GOAL", "nous_goal:35813e48", "2026-11-01T03:00:00.000Z", "Retry the Job CV gaps in the morning"),
      deferral("2026-10-31T22:20:00.000Z", "FOLLOWUP", "nous_followup:aaaaaa", "2026-11-01T01:20:00.000Z", "Check Bob's merge", "THIRD_PARTY"),
      deferral("2026-10-31T22:30:00.000Z", "PLAN", "clipboard:plan0002", "2026-11-03T09:00:00.000Z", "NVIDIA sign-in needs the operator's 2FA code", "OPERATOR"),
      deferral("2026-10-31T22:40:00.000Z", "GOAL", "nous_goal:ee5a573e", "2026-11-02T09:00:00.000Z", "Waits for Telnyx support's reply", "THIRD_PARTY"),
      deferral("2026-10-31T22:50:00.000Z", "PLAN", "clipboard:plan0003", "2026-11-01T00:00:00.000Z", "Codex weekly limit resets at 00:00 UTC", "QUOTA_RESET"),
      deferral("2026-10-31T23:00:00.000Z", "PLAN", "clipboard:plan0004", "2026-11-05T09:00:00.000Z", "The interview is on 2026-11-05"),
      // A follow-up an hour or less ahead is a check, and a deferral before the window is yesterday's.
      deferral("2026-10-31T23:10:00.000Z", "FOLLOWUP", "nous_followup:bbbbbb", "2026-11-01T00:00:00.000Z", "Read Andy's report"),
      deferral("2026-10-31T19:00:00.000Z", "PLAN", "clipboard:old00001", "2026-11-01T09:00:00.000Z", "Old")] });
    const section = text.slice(text.indexOf("## Deferrals today"), text.indexOf("## Orders"));
    expect(section.split("\n").filter(Boolean)).toEqual([
      "## Deferrals today (goal 35813e48: nothing left for tomorrow that can run today; DATE waits on plans and goals and follow-ups, over an hour ahead)",
      '- 2026-10-31 21:39 UTC plan clipboard:plan0001 until 2026-11-01T02:00:00.000Z: "Push proof held by quiet hours" → justified (waits on TIME)',
      '- 2026-10-31 22:10 UTC goal nous_goal:35813e48 until 2026-11-01T03:00:00.000Z: "Retry the Job CV gaps in the morning" → COULD HAVE RUN TODAY',
      '- 2026-10-31 22:20 UTC followup nous_followup:aaaaaa until 2026-11-01T01:20:00.000Z: "Check Bob\'s merge" → justified (waits on THIRD_PARTY)',
      '- 2026-10-31 22:30 UTC plan clipboard:plan0002 until 2026-11-03T09:00:00.000Z: "NVIDIA sign-in needs the operator\'s 2FA code" → justified (waits on OPERATOR)',
      '- 2026-10-31 22:40 UTC goal nous_goal:ee5a573e until 2026-11-02T09:00:00.000Z: "Waits for Telnyx support\'s reply" → justified (waits on THIRD_PARTY)',
      '- 2026-10-31 22:50 UTC plan clipboard:plan0003 until 2026-11-01T00:00:00.000Z: "Codex weekly limit resets at 00:00 UTC" → justified (waits on QUOTA_RESET)',
      '- 2026-10-31 23:00 UTC plan clipboard:plan0004 until 2026-11-05T09:00:00.000Z: "The interview is on 2026-11-05" → COULD HAVE RUN TODAY',
      "- Could have run today: 2 of 7 (each one is a miss: run it in this turn, or record what really holds it)"]);
    expect(text).toContain("every deferral that could have run today");
    expect(renderDailyReview({ facts: [], decisions: [], since, day: "2026-11-01", hour: 3, deferrals: [] })).toContain("## Deferrals today (goal 35813e48: nothing left for tomorrow that can run today; DATE waits on plans and goals and follow-ups, over an hour ahead)\n- none\n- Could have run today: 0 of 0");
    expect(renderDailyReview({ facts: [], decisions: [], since, day: "2026-11-01", hour: 3 })).not.toContain("## Deferrals today");
  });

  it("2026-11-02 REVIEW: a wait on the batched promote, a ticket or low-spend is justified, and a plan wait names its open steps when no pane works on them", async () => {
    const at = "2026-11-01T21:00:00.000Z";
    const lines = deferralLines([
      { at, kind: "FOLLOWUP", id: "nous_followup:cccccc", until: "2026-11-01T23:00:00.000Z", what: "Promote dev once the 23:55 BKK batch is due (rule 04c051fe)", waitsOn: "TIME" },
      { at, kind: "FOLLOWUP", id: "nous_followup:dddddd", until: "2026-11-01T23:00:00.000Z", what: "Read q-20261101-203918-36f6 once it is DEPLOYED", waitsOn: "TICKET" },
      { at, kind: "PLAN", id: "clipboard:plan0005", until: "2026-11-02T01:00:00.000Z", what: "Low-spend LOW: Claude windows full", waitsOn: "QUOTA_RESET" }], "2026-11-01T20:00:00.000Z");
    expect(lines.slice(0, 3).map((line) => line.split("→ ")[1])).toEqual(["justified (waits on TIME)", "justified (waits on TICKET)", "justified (waits on QUOTA_RESET)"]);
    // Daily self-upgrade 5/11: a wait the run-now gate let through on Nous's reason is Nous's judgment, not a miss for a code item.
    const reasoned = deferralLines([
      { at, kind: "PLAN", id: "clipboard:plan0008", until: "2026-11-01T23:00:00.000Z", what: "Check the Reddit post (reason: the subreddit's posting slot)", waitsOn: null },
      { at, kind: "GOAL", id: "nous_goal:35813e48", until: "2026-11-02T01:00:00.000Z", what: "Goal reminder (reason: the operator asked for the evening)", waitsOn: "OPERATOR" },
      { at, kind: "PLAN", id: "clipboard:plan0007", until: "2026-11-02T01:00:00.000Z", what: "Measure tomorrow", waitsOn: null }], "2026-11-01T20:00:00.000Z");
    // 14/11 REVIEW item 6: a plan or goal wait an hour or less ahead is a check like a follow-up; another job owning the slot is a running job's hold.
    expect(deferralLines([
      { at, kind: "PLAN", id: "clipboard:bpqbhztxAFG3", until: "2026-11-01T23:00:00.000Z", what: "public-host emulator slot: Bob's battery measurement owns it until ~22:57 UTC", waitsOn: "PANE_TURN" },
      { at, kind: "FOLLOWUP", id: "nous_followup:vm_lab_e", until: "2026-11-01T23:00:00.000Z", what: "Send Hector/Dana 'resume option A' once hypervisor public-host restic/vzdump backup finishes (~04:15 UTC)", waitsOn: "TIME" },
      { at, kind: "GOAL", id: "nous_goal:7365014c", until: "2026-11-01T21:45:00.000Z", what: "morning batch", waitsOn: null }], "2026-11-01T20:00:00.000Z"))
      .toEqual([expect.stringContaining("→ justified (waits on PANE_TURN)"), expect.stringContaining("→ justified (waits on TIME)"), "- Could have run today: 0 of 2"]);
    // 6/12 REVIEW (7 of 71 were inMinutes 60): the row is written ms before `until`, so a 60-minute check is no deferral; 61 minutes is.
    expect(deferralLines([{ at: "2026-11-01T21:00:00.017Z", kind: "FOLLOWUP", id: "nous_followup:hour01", until: "2026-11-01T22:00:00.040Z", what: "Read Cleo/Andy report", waitsOn: "TIME" }], "2026-11-01T20:00:00.000Z")).toEqual(["- none", "- Could have run today: 0 of 0"]);
    expect(deferralLines([{ at, kind: "FOLLOWUP", id: "nous_followup:hour02", until: "2026-11-01T22:01:00.000Z", what: "Read Cleo/Andy report", waitsOn: "TIME" }], "2026-11-01T20:00:00.000Z").at(-1)).toContain("0 of 1");
    expect(reasoned.map((line) => line.split("→ ")[1] ?? line)).toEqual(["HELD ONLY BY YOUR REASON", "justified (waits on OPERATOR)", "COULD HAVE RUN TODAY",
      "- Could have run today: 1 of 3 (each one is a miss: run it in this turn, or record what really holds it)",
      "- Held only by the reason you gave: 1 (judge each: a reason that holds nothing is a lesson and the work runs now; no code item)"]);
    // 16/11 REVIEW (nous_msg:a6bd8d9a ×8): the waits of one request are one line, its newest, with their count.
    const repeated = deferralLines([
      { at, kind: "FOLLOWUP", id: "nous_followup:aaaaa1", until: "2026-11-02T02:00:00.000Z", what: "Answer nous_msg:a6bd8d9a4b2c", waitsOn: "TIME" },
      { at: "2026-11-01T21:30:00.000Z", kind: "FOLLOWUP", id: "nous_followup:aaaaa2", until: "2026-11-02T02:10:00.000Z", what: "Answer nous_msg:a6bd8d9a again", waitsOn: "TIME" },
      { at, kind: "FOLLOWUP", id: "nous_followup:bbbbb1", until: "2026-11-02T02:00:00.000Z", what: "Answer nous_msg:f4e71600", waitsOn: "TIME" }], "2026-11-01T20:00:00.000Z");
    expect(repeated).toEqual([expect.stringContaining("nous_followup:bbbbb1 until"),
      expect.stringContaining("21:30 UTC followup nous_followup:aaaaa2 (×2: nous_followup:aaaaa1, nous_followup:aaaaa2) until"), "- Could have run today: 0 of 2"]);
    const plan = { id: "clipboard:plan0006", source: "PLAN", title: "Proof", executionStatus: "IN_PROGRESS", progressPercentage: 40, roomId: "room:main0001", paneId: "pane:andy0001",
      steps: [{ order: 1, title: "Build", status: "COMPLETED" }, { order: 2, title: "Measure", status: "PENDING" }],
      waitsOn: { kind: "DATE", what: "Measure tomorrow", until: "2099-11-02T02:00:00.000Z" } } as unknown as ClipboardItem;
    const andy = { id: "pane:andy0001", roomId: "room:main0001", isClosed: false } as unknown as Pane;
    let state = "IDLE";
    const tools = createNousTools({ plans: { get: async () => plan, update: async () => plan }, listPanes: async () => [andy],
      inspectPane: async () => ({ state }) } as unknown as NousToolDeps);
    const ctx = { owner: "user:operator", turnId: "nous_turn:r31", callId: "call:1", traceId: "trace:1" };
    const wait = () => tools.execute("space_plan_update", { plan: plan.id, waitsOn: { kind: "DATE", what: "Measure tomorrow", until: "2099-11-02T02:00:00.000Z" }, reason: "the device is busy" }, ctx);
    expect((await wait()).result).toContain('This wait holds the whole plan and no pane works on it now; still open: step 2 "Measure".');
    state = "RUNNING";
    expect((await wait()).result).not.toContain("This wait holds the whole plan");
    // 15/11 correction 57d56dcf, operator 10/12 space_memory:7e946cdd: without a reason, a third-party wait on open steps no pane works on is set with the memory note to send them.
    state = "IDLE";
    const bare = () => tools.execute("space_plan_update", { plan: plan.id, waitsOn: { kind: "THIRD_PARTY", what: "IONOS reply" } }, ctx);
    expect(await bare()).toMatchObject({ ok: true, result: expect.stringContaining('From your memory: this THIRD_PARTY wait holds the whole plan and no pane works on it now; still open: step 2 "Measure"') });
    expect((await tools.execute("space_plan_update", { plan: plan.id, waitsOn: { kind: "OPERATOR", what: "Your answer", ask: { question: "Your answer?", answer: "TEXT" } } }, ctx)).ok).toBe(true);
    state = "RUNNING";
    expect((await bare()).result).not.toContain("From your memory");
  });
});

describe("the pendings list at the operator's times (R13-9, goal ab5f85bd)", () => {
  it("brings ONE pendings turn per slot in the operator's day, only when something waits, never twice within 3 hours or in quiet hours", async () => {
    // Nous 29/10 13:15 BKK: the 3-hour pendings list was a chain of follow-ups that a lost turn broke.
    let clock = Date.parse("2026-10-29T03:00:00.000Z"); // 10:00 in Jakarta: slot 09:50
    let quiet = false;
    // R21-asklast-pendings: an item's account facts are listed under it.
    let waiting = [{ id: "nous_decision:abc", title: 'decision "Send the Upwork reply?"', since: "2026-10-29T01:00:00.000Z", where: null,
      facts: ["Vault login for upwork.com: an agent signs in (space_vault_fill); not the operator's"] }];
    const posted: string[] = [];
    const standing = vi.fn<StandingOrdersDeps["standing"]>(async (_owner, _reason, _text, options) => { posted.push(new Date(clock).toISOString()); void options; return "STARTED"; });
    const orders = createStandingOrders({ closeouts: new InMemoryNousPaneCloseoutsRepository(), marks: new InMemoryNousPlanMarksRepository(),
      settings: async () => nousSettingsSchema.parse({ enabled: true, standingOrders: { dailyReview: false, closeFinishedPanes: false } }), owners: async () => [owner],
      collect: async () => ({ rooms: [], reports: [], notifications: [], decisions: [], copilotItems: [], plans: [], checks: [], tasks: [], executions: [], summaries: [] }),
      reportsSince: async () => [], lowToken: async () => false, standing, notice: vi.fn(async () => {}), now: () => clock,
      pendings: { waiting: async () => waiting, clock: async () => ({ zone: "Asia$1Jakarta", quiet }), lastAt: async () => posted.at(-1) ?? null } });
    const tick = async (minutes: number) => { clock += minutes * 60_000; await orders.tick(); };
    await orders.tick();
    expect(standing).toHaveBeenCalledTimes(1);
    const [, reason, text, options] = standing.mock.calls[0]!;
    expect(reason).toBe("STANDING");
    expect(text).toContain("# Pendings list (from Space at the operator's 09:50");
    expect(text).toContain('- [nous_decision:abc] decision "Send the Upwork reply?" · 2 h\n  · Vault login for upwork.com: an agent signs in (space_vault_fill); not the operator\'s');
    expect(text).toContain("what they say an agent does (a Vault login, a Vault unlock) is not the operator's");
    expect(options).toEqual({ meta: { pendingsList: "2026-10-29 09:50" } });
    await tick(11);
    expect(standing).toHaveBeenCalledTimes(1);
    // 12:50 is 2 h 50 min after the list: under 3 hours, so none; 15:50 brings the next.
    await tick(2 * 60 + 40);
    expect(standing).toHaveBeenCalledTimes(1);
    await tick(3 * 60);
    expect(standing).toHaveBeenCalledTimes(2);
    // Nothing waiting, or quiet hours: no turn.
    waiting = [];
    await tick(3 * 60);
    quiet = true;
    waiting = [{ id: "nous_decision:def", title: "decision", since: null as never, where: null }];
    await tick(3 * 60);
    expect(standing).toHaveBeenCalledTimes(2);
  });
});

describe("R43-1: roomCloseouts lists a room's finished panes, oldest finished first, closable only with a verified save", () => {
  it("closes a pane whose save was verified after its last work, its own question or KEEP_OPEN check too; never a stale save or a Mail Copilot", async () => {
    const bob = cli("pane:bob00001", "Bob"); const cody = cli("pane:cody0001", "Cody"); const dana = cli("pane:dana0001", "Dana");
    const emma = cli("pane:mail0001", "Emma", { mode: "MAIL_COPILOT" } as Partial<Pane>);
    const fay = cli("pane:fay00001", "Fay"); const gil = cli("pane:gil00001", "Gil"); const hal = cli("pane:hal00001", "Hal");
    const question = (paneId: string): PaneReport => ({ ...report(paneId, iso(T0 - 46 * MIN), "Merge it to dev?"), source: "AGENT", status: "NEEDS_YOU", id: `report:q${paneId.slice(5, 8)}` }); // Φ1.5: its own needs-you report asks (an AUTO QUESTION on a done pane is a gone screen prompt, 30/11)
    const f = fixture({
      panes: [{ pane: andy, state: "done", since: iso(T0 - 40 * MIN) }, { pane: bob, state: "done", since: iso(T0 - 50 * MIN) },
        { pane: cody, state: "done", since: iso(T0 - 60 * MIN) }, { pane: dana, state: "done", since: iso(T0 - 70 * MIN) },
        { pane: emma, state: "idle", since: iso(T0 - 3 * 24 * 60 * MIN) },
        { pane: fay, state: "done", since: iso(T0 - 45 * MIN) }, { pane: gil, state: "done", since: iso(T0 - 45 * MIN) }, { pane: hal, state: "done", since: iso(T0 - 45 * MIN) }],
      checks: [{ ...check("KEEP_OPEN", iso(T0 + 60 * MIN)), paneId: dana.id }, { ...check("WAITING_OPERATOR", iso(T0 + 60 * MIN)), paneId: hal.id }],
      reports: [question(fay.id), question(gil.id)]
    });
    const row = (paneId: string, at: number) => ({ paneId, roomId: room.id, state: "VERIFIED" as const, requestedAt: iso(at - MIN), retriedAt: null,
      verifiedMemoryId: `space_memory:${paneId.slice(5, 9)}`, closedAt: null, reason: null, updatedAt: iso(at) });
    await f.closeouts.save(owner, row(andy.id, T0 - 30 * MIN));
    await f.closeouts.save(owner, row(bob.id, T0 - 55 * MIN)); // verified before Bob's last work ended
    await f.closeouts.save(owner, row(dana.id, T0 - 60 * MIN));
    await f.closeouts.save(owner, row(fay.id, T0 - 20 * MIN));
    await f.closeouts.save(owner, row(hal.id, T0 - 20 * MIN));
    const list = await f.orders.roomCloseouts(owner, room.id);
    expect(list.map((entry) => entry.pane.paneName).slice(0, 5)).toEqual(["Emma", "Dana", "Cody", "Bob", "Fay"]);
    const by = Object.fromEntries(list.map((entry) => [entry.pane.paneName, entry]));
    expect(by.Andy).toMatchObject({ closable: true, idleMinutes: 40, save: "save verified space_memory:andy" });
    expect(by.Bob).toMatchObject({ closable: false, save: expect.stringContaining("not verified") });
    expect(by.Cody).toMatchObject({ closable: false, save: "save not asked" });
    // 28/11 Copilots/Oscar: "saved already, close it" also closes past Nous's own KEEP_OPEN or WAITING_OPERATOR check.
    expect(by.Dana).toMatchObject({ closable: true, skip: "keep-open" });
    expect(by.Hal).toMatchObject({ closable: true, skip: "keep-open" });
    // 28/11 Dino/Cody: a pane whose question waits on the operator closes once its save is verified after it; unsaved it stays open.
    expect(by.Fay).toMatchObject({ closable: true, skip: "awaits-operator" });
    expect(by.Gil).toMatchObject({ closable: false, skip: "awaits-operator", save: "save not asked" });
    expect(by.Emma).toMatchObject({ closable: false, skip: "always-on" });
  });
});

describe("operator 21/12: a plan-open closeout names what holds it", () => {
  it("gives the plan's first open step, a plan with no steps, or the last own report; nothing for another skip", async () => {
    const old = iso(T0 - 40 * MIN), read = async (options: Parameters<typeof fixture>[0]) => (await fixture({ panes: [{ pane: andy, state: "done", since: old }], ...options }).orders.roomCloseouts(owner, room.id))[0]!;
    expect(await read({ plans: [plan("clipboard:a", andy.id, 60, old, ["COMPLETED", "BLOCKED", "PENDING"])] })).toMatchObject({ skip: "plan-open", planOpen: { planId: "clipboard:a", stepOrder: 2, stepStatus: "BLOCKED" } });
    expect(await read({ plans: [plan("clipboard:a", andy.id, 70, old, [])] })).toMatchObject({ skip: "plan-open", planOpen: { planId: "clipboard:a", stepOrder: null, stepStatus: null } });
    expect(await read({ lastWorkReport: async () => ({ status: "BLOCKED", at: old, summary: "Needs a key" }) })).toMatchObject({ skip: "plan-open", planOpen: { reportStatus: "BLOCKED", reportAt: old } });
    expect(await read({})).not.toHaveProperty("planOpen");
  });
});

describe("27/11: a board-check pane (board reads a wait, finished past the fresh window) saves and closes like a finished pane", () => {
  it("is closable and auto-closed once its save is verified after it last worked; without a verified save it stays open", async () => {
    const bob = cli("pane:bob00001", "Bob");
    const closePane = vi.fn<NonNullable<StandingOrdersDeps["closePane"]>>(async () => true);
    const f = fixture({ closePane, panes: [{ pane: andy, state: "done", since: iso(T0 - 40 * MIN) }, { pane: bob, state: "done", since: iso(T0 - 40 * MIN) }],
      summaries: [summary("PROMOTE", iso(T0 - 35 * MIN)), { ...summary("PROMOTE", iso(T0 - 35 * MIN)), id: "2", paneId: bob.id }] });
    await f.closeouts.save(owner, { paneId: andy.id, roomId: room.id, state: "VERIFIED", requestedAt: iso(T0 - 32 * MIN), retriedAt: null,
      verifiedMemoryId: "space_memory:andy", closedAt: null, reason: null, updatedAt: iso(T0 - 30 * MIN) });
    const by = Object.fromEntries((await f.orders.roomCloseouts(owner, room.id)).map((entry) => [entry.pane.paneName, entry]));
    expect(by.Andy).toMatchObject({ skip: "board-check", closable: true });
    expect(by.Bob).toMatchObject({ skip: "board-check", closable: false, save: "save not asked" });
    await f.orders.tickOwner(owner);
    expect(closePane.mock.calls.map((call) => call[2])).toEqual([andy.id]);
  });
});

describe("2026-11-25 REVIEW: protect task-bound panes and pending deliverables from sweep assignment and closeout", () => {
  it("operator 4/12: names a finished pane held by a one-off task that ran over an hour ago and was never marked done", async () => {
    const ran = (min: number) => ({ ...task(andy.id, { kind: "ONCE", lastRunAt: iso(T0 - min * MIN), nextRunAt: null }), id: "task:once1", title: "Azure deadline", status: "OPEN" }) as unknown as TaskItem;
    const fresh = fixture({ tasks: [ran(20)] });
    await fresh.orders.tickOwner(owner);
    expect(fresh.finished()).not.toContain("task:once1");
    const f = fixture({ tasks: [ran(61)] });
    await f.orders.tickOwner(owner);
    expect(f.finished()).toContain('held by one-off task "Azure deadline" [task:once1]');
    expect(f.finished()).toContain("space_task_update status DONE");
  });

  const base = { since: () => iso(T0 - 45 * MIN), tasks: [] as TaskItem[], executions: [] as Array<{ planId: string; paneId: string }>, summaries: [] as NousPaneSummaryRow[], now: T0, finishedAfterMs: 30 * MIN };

  it("keeps panes with RUNNING tasks, uncompleted ran tasks, multi-task due soon, or pending worktree deliverables out of closeout and auto-close", async () => {
    const runningUnscheduled = { ...task(andy.id, null), id: "task:run1", status: "RUNNING" } as unknown as TaskItem;
    const ranOnce = { ...task(andy.id, { kind: "ONCE", lastRunAt: iso(T0 - 20 * MIN), nextRunAt: null }), id: "task:once1", status: "OPEN" } as unknown as TaskItem;
    const farScheduled = { ...task(andy.id, { kind: "DAILY", nextRunAt: iso(T0 + 5 * 60 * MIN) }), id: "task:far1", status: "OPEN" } as unknown as TaskItem;
    const dueScheduled = { ...task(andy.id, { kind: "DAILY", nextRunAt: iso(T0 + 20 * MIN) }), id: "task:due1", status: "OPEN" } as unknown as TaskItem;
    const doneTask = { ...task(andy.id, { kind: "DAILY", nextRunAt: iso(T0 + 10 * MIN) }), id: "task:done1", status: "DONE" } as unknown as TaskItem;

    expect(paneHasPendingTask(andy.id, [runningUnscheduled], T0)).toBe(true);
    expect(paneHasPendingTask(andy.id, [ranOnce], T0)).toBe(true);
    expect(paneHasPendingTask(andy.id, [farScheduled, dueScheduled], T0)).toBe(true);
    expect(paneHasPendingTask(andy.id, [doneTask], T0)).toBe(false);

    expect(closeoutSkipReason(input(andy, "done"), { ...base, tasks: [runningUnscheduled] })).toBe("task");
    expect(closeoutSkipReason(input(andy, "done"), { ...base, tasks: [ranOnce] })).toBe("task");
    expect(closeoutSkipReason(input(andy, "done"), { ...base, tasks: [farScheduled, dueScheduled] })).toBe("task");
    expect(closeoutSkipReason(input(andy, "done"), { ...base, tasks: [doneTask] })).toBeNull();

    // Pending worktree deliverables protect the pane; a failed read (null) protects CLI panes conservatively without blocking browsers.
    const web = cli("pane:web00001", "Web", { mode: "BROWSER", terminalRuntimeId: null, updatedAt: iso(T0 - 60 * MIN) } as Partial<Pane>);
    expect(closeoutSkipReason(input(andy, "done"), { ...base, pendingWorktrees: new Set([andy.id]) })).toBe("pending-deliverables");
    expect(closeoutSkipReason(input(andy, "done"), { ...base, pendingWorktrees: null })).toBe("pending-deliverables");
    expect(closeoutSkipReason(input(web, "idle"), { ...base, pendingWorktrees: null })).toBeNull();

    // Even with a verified memory save, Space never auto-closes a pane with a pending task or pending worktree deliverables.
    const closePane = vi.fn<NonNullable<StandingOrdersDeps["closePane"]>>(async () => true);
    const bob = cli("pane:bob00001", "Bob");
    const closeouts = new InMemoryNousPaneCloseoutsRepository();
    const verifiedRow = (paneId: string) => ({ paneId, roomId: room.id, state: "VERIFIED" as const, requestedAt: iso(T0 - 10 * MIN), retriedAt: null,
      verifiedMemoryId: "space_memory:ab12cd34ef56", closedAt: null, reason: null, updatedAt: iso(T0 - 5 * MIN) });
    await closeouts.save(owner, verifiedRow(andy.id));
    await closeouts.save(owner, verifiedRow(bob.id));
    const orders = createStandingOrders({
      closeouts, marks: new InMemoryNousPlanMarksRepository(),
      settings: async () => nousSettingsSchema.parse({ enabled: true, standingOrders: { dailyReview: false } }),
      owners: async () => [owner],
      collect: async () => ({
        rooms: [{ room, sample: sample([{ pane: andy, state: "done", since: iso(T0 - 40 * MIN) }, { pane: bob, state: "done", since: iso(T0 - 40 * MIN) }]) }],
        reports: [], notifications: [], decisions: [], copilotItems: [], plans: [], checks: [],
        tasks: [runningUnscheduled], executions: [], summaries: [], pendingWorktrees: new Set([bob.id])
      }),
      reportsSince: async () => [], closePane, standing: async () => "STARTED", notice: async () => {}, now: () => T0
    });
    await orders.tickOwner(owner);
    expect(closePane).not.toHaveBeenCalled();
    const list = await orders.roomCloseouts(owner, room.id);
    expect(list.find((entry) => entry.pane.id === andy.id)).toMatchObject({ closable: false, skip: "task" });
    expect(list.find((entry) => entry.pane.id === bob.id)).toMatchObject({ closable: false, skip: "pending-deliverables" });
  });

  it("never dispatches hygiene sweeps to panes owning a task, open plan, managed execution, open request, or pending worktree deliverables — even with NOUS_SWEEP_PANE_TITLE", async () => {
    const sweepPaneOf = (id: string, name: string) => cli(id, name, { title: NOUS_SWEEP_PANE_TITLE, titleSource: "manual" } as Partial<Pane>);
    const taskPane = sweepPaneOf("pane:task0001", "TaskSweep");
    const planPane = sweepPaneOf("pane:plan0001", "PlanSweep");
    const reqPane = sweepPaneOf("pane:req00001", "ReqSweep");
    const dirtyPane = sweepPaneOf("pane:dirt0001", "DirtySweep");
    const cleanSweep = sweepPaneOf("pane:free0001", "CleanSweep");

    const openTask = task(taskPane.id, { kind: "DAILY", nextRunAt: iso(T0 + 6 * 60 * MIN) });
    const blockedPlan = plan("clipboard:blk1", planPane.id, 50, iso(T0 - 60 * MIN), ["COMPLETED", "BLOCKED"]);
    // Fresh open request (< 30 min idle): not in requestItems yet, but still bound to reqPane.
    const freshRequest: SweepRequest = { key: "req:fresh", messageId: "nous_msg:fresh1", words: "Finish feature X", pane: reqPane.id, paneName: "Main/ReqSweep",
      paneState: "idle", paneSince: iso(T0 - 10 * MIN), openedAt: iso(T0 - 20 * MIN) };

    expect(paneBoundToWork(taskPane.id, { tasks: [openTask] })).toBe(true);
    expect(paneBoundToWork(planPane.id, { plans: [blockedPlan] })).toBe(true);
    expect(paneBoundToWork(reqPane.id, { requests: [freshRequest] })).toBe(true);
    expect(paneBoundToWork(dirtyPane.id, { pendingWorktrees: new Set([dirtyPane.id]) })).toBe(true);
    expect(paneBoundToWork(cleanSweep.id, { tasks: [openTask], plans: [blockedPlan], requests: [freshRequest], pendingWorktrees: new Set([dirtyPane.id]) })).toBe(false);

    const dispatch = vi.fn<NonNullable<StandingOrdersDeps["dispatch"]>>(async () => true);
    const paneStates = [taskPane, planPane, reqPane, dirtyPane, cleanSweep].map((pane) => ({ pane, state: "idle", since: iso(T0 - 20 * MIN) }));
    const details = Object.fromEntries(paneStates.map((entry) => [entry.pane.id, { status: entry.state, since: entry.since, source: "native", modelId: "gpt-6-astra" }]));
    const orders = createStandingOrders({
      closeouts: new InMemoryNousPaneCloseoutsRepository(), marks: new InMemoryNousPlanMarksRepository(),
      settings: async () => nousSettingsSchema.parse({ enabled: true, standingOrders: { dailyReview: false, closeFinishedPanes: false } }),
      owners: async () => [owner],
      collect: async () => ({
        rooms: [{ room, sample: { data: paneStates.map((entry) => entry.pane), sampledAt: iso(T0), activity: Object.fromEntries(paneStates.map((entry) => [entry.pane.id, entry.state])) as never, details: details as never } }],
        reports: [], notifications: [], decisions: [], copilotItems: [], plans: [blockedPlan], checks: [],
        tasks: [openTask], executions: [], summaries: [], pendingWorktrees: new Set([dirtyPane.id])
      }),
      requests: { zone: async () => "UTC", open: async () => [freshRequest], progress: async () => {} },
      utilizationLow: async () => "Utilization stayed under the 90% target for 15 min.",
      dispatch, sweep: () => [{ key: "sweep:a", text: "Sweep a" }, { key: "sweep:b", text: "Sweep b" }],
      reportsSince: async () => [], standing: async () => "STARTED", notice: async () => {}, now: () => T0
    });
    await orders.tickOwner(owner);
    // Only cleanSweep receives a sweep; none of the bound or dirty panes receives one.
    expect(dispatch.mock.calls).toEqual([[owner, room.id, cleanSweep.id, "Sweep a", "sweep:a"]]);
  });

  it("hands no work to a task-bound or dirty-worktree pane behind a card (closeoutSkipReason answers card-check before its task check)", async () => {
    const farOnly = task(andy.id, { kind: "DAILY", nextRunAt: iso(T0 + 5 * 60 * MIN) });
    // A Nous card makes closeoutSkipReason answer "card-check" before its task check: the hand-out must still skip the bound panes.
    const bob = cli("pane:bob00001", "Bob"), cody = cli("pane:cody0001", "Cody");
    const cardOn = (pane: Pane) => ({ ...card(iso(T0 - 50 * MIN)), id: `notification:${pane.id}`, paneId: pane.id, dedupeKey: `nous:pane:${pane.id}` }) as unknown as SpaceNotification;
    const dispatch = vi.fn<NonNullable<StandingOrdersDeps["dispatch"]>>(async () => true);
    const paneStates = [andy, bob, cody].map((pane) => ({ pane, state: "idle", since: iso(T0 - 50 * MIN) }));
    const details = Object.fromEntries(paneStates.map((entry) => [entry.pane.id, { status: entry.state, since: entry.since, source: "native", modelId: "claude-opus-5-5" }]));
    const orders = createStandingOrders({
      closeouts: new InMemoryNousPaneCloseoutsRepository(), marks: new InMemoryNousPlanMarksRepository(),
      settings: async () => nousSettingsSchema.parse({ enabled: true, standingOrders: { dailyReview: false, closeFinishedPanes: false } }),
      owners: async () => [owner],
      collect: async () => ({
        rooms: [{ room, sample: { data: paneStates.map((entry) => entry.pane), sampledAt: iso(T0), activity: Object.fromEntries(paneStates.map((entry) => [entry.pane.id, entry.state])) as never, details: details as never } }],
        reports: [], notifications: [cardOn(andy), cardOn(bob), cardOn(cody)], decisions: [], copilotItems: [], plans: [], checks: [],
        tasks: [farOnly], executions: [], summaries: [], pendingWorktrees: new Set([bob.id])
      }),
      requests: { zone: async () => "UTC", open: async () => [], progress: async () => {} },
      utilizationLow: async () => "Utilization stayed under the 90% target for 15 min.",
      dispatch, backlog: async () => [{ key: "queue:1", text: "Fix one" }, { key: "queue:2", text: "Fix two" }],
      reportsSince: async () => [], standing: async () => "STARTED", notice: async () => {}, now: () => T0
    });
    await orders.tickOwner(owner);
    expect(dispatch.mock.calls).toEqual([[owner, room.id, cody.id, "Fix one", "queue:1"]]);
  });

  it("operator 22/12: a pane waiting for a deploy takes other work, delivered commits or not; one whose wait asks the operator, or that Nous marked, does not", async () => {
    const bob = cli("pane:bob00001", "Bob"), cody = cli("pane:cody0001", "Cody"), dana = cli("pane:dana0001", "Dana"), emma = cli("pane:emma0001", "Emma"), all = [andy, bob, cody, dana, emma];
    const details = Object.fromEntries(all.map((pane) => [pane.id, { status: "idle", since: iso(T0 - 10 * MIN), source: "native", modelId: "claude-opus-5-5" }]));
    const report = (paneId: string) => ({ status: paneId === cody.id ? "PROGRESS" : "WAITING", at: iso(T0 - 10 * MIN), summary: "waits for the deploy", needs: paneId === dana.id ? "approve A or B" : null });
    const notice = vi.fn<StandingOrdersDeps["notice"]>(async () => {});
    const orders = createStandingOrders({
      closeouts: new InMemoryNousPaneCloseoutsRepository(), marks: new InMemoryNousPlanMarksRepository(),
      settings: async () => nousSettingsSchema.parse({ enabled: true, standingOrders: { dailyReview: false, closeFinishedPanes: false } }),
      owners: async () => [owner],
      collect: async () => ({
        rooms: [{ room, sample: { data: all, sampledAt: iso(T0), activity: Object.fromEntries(all.map((pane) => [pane.id, "idle"])) as never, details: details as never } }],
        reports: all.map((pane) => ({ ...report(pane.id), id: `r:${pane.id}`, paneId: pane.id, roomId: room.id, source: "AGENT" })) as never,
        notifications: [], decisions: [], copilotItems: [], plans: [],
        checks: [{ paneId: emma.id, verdict: "KEEP_OPEN", nextCheckAt: iso(T0 + 60 * MIN), checkedAt: iso(T0 - 5 * MIN) }] as never,
        tasks: [], executions: [], summaries: [], pendingWorktrees: new Set([andy.id, cody.id])
      }),
      lastWorkReport: async (_owner, paneId) => report(paneId),
      requests: { zone: async () => "UTC", open: async () => [], progress: async () => {} },
      utilizationLow: async () => "Utilization stayed under the 90% target for 15 min.",
      backlog: async () => [{ key: "queue:1", text: "Fix one" }],
      reportsSince: async () => [], standing: async () => "STARTED", notice, now: () => T0
    });
    await orders.tickOwner(owner);
    const items = (notice.mock.calls as unknown[][]).find((call) => call[1] === "utilization-low")![3] as Array<{ key: string; line: string }>;
    expect(items.filter((item) => item.key.startsWith("free:")).map((item) => item.key)).toEqual([`free:${andy.id}`, `free:${bob.id}`]);
    expect(items.find((item) => item.key === `free:${andy.id}`)!.line).toContain("its own work waits on others");
  });

  it("operator 15/12: with no dispatch Space hands out nothing; each waiting piece is a Nous item until Nous gives it to a pane", async () => {
    let clock = T0;
    const notice = vi.fn<StandingOrdersDeps["notice"]>(async () => {});
    const details = { [andy.id]: { status: "idle", since: iso(T0 - 50 * MIN), source: "native", modelId: "claude-opus-5-5" } };
    const orders = createStandingOrders({
      closeouts: new InMemoryNousPaneCloseoutsRepository(), marks: new InMemoryNousPlanMarksRepository(),
      settings: async () => nousSettingsSchema.parse({ enabled: true, standingOrders: { dailyReview: false, closeFinishedPanes: false } }),
      owners: async () => [owner],
      collect: async () => ({
        rooms: [{ room, sample: { data: [andy], sampledAt: iso(T0), activity: { [andy.id]: "idle" } as never, details: details as never } }],
        reports: [], notifications: [], decisions: [], copilotItems: [], plans: [], checks: [], tasks: [], executions: [], summaries: [], pendingWorktrees: new Set<string>()
      }),
      requests: { zone: async () => "UTC", open: async () => [], progress: async () => {} },
      utilizationLow: async () => "Utilization stayed under the 90% target for 15 min.",
      backlog: async () => [{ key: "queue:1", text: "Fix one" }],
      reportsSince: async () => [], standing: async () => "STARTED", notice, now: () => clock
    });
    const workKeys = () => (notice.mock.calls.at(-1)?.[3] ?? []).map((item) => item.key).filter((key) => key.startsWith("work:"));
    await orders.tickOwner(owner);
    expect(workKeys()).toEqual(["work:queue:1"]);
    expect(String(notice.mock.calls.at(-1)?.[2])).toContain("[queue:1] (code: Opus, Fable or Astra only) Fix one");
    const calls = notice.mock.calls.length;
    await orders.gave(owner, "queue:1", andy.id);
    clock += 3 * 3_600_000;
    await orders.tickOwner(owner);
    expect(notice.mock.calls.length).toBeGreaterThan(calls);
    expect(notice.mock.calls.slice(calls).flatMap((call) => call[3] ?? []).filter((item) => item.key.startsWith("work:"))).toEqual([]);
  });

  it("submits SpaceApp backlog lines to the Engineer Copilot while a lead exists, and keeps the pane hand-out without one (plan Gi_zzOto4H1X S7)", async () => {
    const run = async (engineer: StandingOrdersDeps["engineer"]) => {
      const dispatch = vi.fn<NonNullable<StandingOrdersDeps["dispatch"]>>(async () => true);
      const details = { [andy.id]: { status: "idle", since: iso(T0 - 50 * MIN), source: "native", modelId: "claude-opus-5-5" } };
      await createStandingOrders({
        closeouts: new InMemoryNousPaneCloseoutsRepository(), marks: new InMemoryNousPlanMarksRepository(),
        settings: async () => nousSettingsSchema.parse({ enabled: true, standingOrders: { dailyReview: false, closeFinishedPanes: false } }),
        owners: async () => [owner],
        collect: async () => ({
          rooms: [{ room, sample: { data: [andy], sampledAt: iso(T0), activity: { [andy.id]: "idle" } as never, details: details as never } }],
          reports: [], notifications: [], decisions: [], copilotItems: [], plans: [], checks: [], tasks: [], executions: [], summaries: [], pendingWorktrees: new Set<string>()
        }),
        requests: { zone: async () => "UTC", open: async () => [], progress: async () => {} },
        utilizationLow: async () => "Utilization stayed under the 90% target for 15 min.",
        dispatch, backlog: async () => [{ key: "upgrade:held", text: "Fix held" }, { key: "upgrade:a", text: "Fix a" }, { key: "goal:g1", text: "Goal one" }],
        engineer, reportsSince: async () => [], standing: async () => "STARTED", notice: async () => {}, now: () => T0
      }).tickOwner(owner);
      return dispatch.mock.calls.map((call) => call[4]);
    };
    const submit = vi.fn(async () => {});
    // The lead holds upgrade:held already; upgrade:a becomes a project; the goal piece is not SpaceApp code by its key, so the free pane takes it.
    expect(await run(async () => ({ holds: (key) => key === "upgrade:held", submit }))).toEqual(["goal:g1"]);
    expect(submit.mock.calls).toEqual([[{ key: "upgrade:a", text: "Fix a", strong: true, roomId: null, engineer: true, planId: null, title: "upgrade:a" }]]);
    // No lead pane: the push hands the first piece to the free pane as before.
    expect(await run(async () => null)).toEqual(["upgrade:held"]);
    // A failing submit keeps the pane path.
    expect(await run(async () => ({ holds: () => false, submit: async () => { throw new Error("db down"); } }))).toEqual(["upgrade:held"]);
  });

  it("submits a plan without a pane to the Engineer Copilot only when it was read as SpaceApp work", async () => {
    const run = async (spaceAppPlan: StandingOrdersDeps["spaceAppPlan"]) => {
      const submit = vi.fn<(piece: { key: string }) => Promise<void>>(async () => {});
      const dispatch = vi.fn<NonNullable<StandingOrdersDeps["dispatch"]>>(async () => true);
      const details = { [andy.id]: { status: "idle", since: iso(T0 - 50 * MIN), source: "native", modelId: "claude-opus-5-5" } };
      await createStandingOrders({
        closeouts: new InMemoryNousPaneCloseoutsRepository(), marks: new InMemoryNousPlanMarksRepository(),
        settings: async () => nousSettingsSchema.parse({ enabled: true, standingOrders: { dailyReview: false, closeFinishedPanes: false } }),
        owners: async () => [owner],
        collect: async () => ({
          rooms: [{ room, sample: { data: [andy], sampledAt: iso(T0), activity: { [andy.id]: "idle" } as never, details: details as never } }],
          reports: [], notifications: [], decisions: [], copilotItems: [], plans: [plan("clipboard:p", null, 40, iso(T0 - 240 * MIN))] as never, checks: [], tasks: [], executions: [], summaries: [], pendingWorktrees: new Set<string>()
        }),
        requests: { zone: async () => "UTC", open: async () => [], progress: async () => {} },
        utilizationLow: async () => "Utilization stayed under the 90% target for 15 min.",
        dispatch, backlog: async () => [], engineer: async () => ({ holds: () => false, submit }), spaceAppPlan,
        reportsSince: async () => [], standing: async () => "STARTED", notice: async () => {}, now: () => T0
      }).tickOwner(owner);
      return { submitted: submit.mock.calls.map(([piece]) => piece.key), dispatched: dispatch.mock.calls.map((call) => call[4]) };
    };
    expect(await run(async () => true)).toEqual({ submitted: ["plan:clipboard:p"], dispatched: [] });
    // Another project's plan, or one nobody could read, goes to the free pane.
    expect(await run(async () => false)).toEqual({ submitted: [], dispatched: ["plan:clipboard:p"] });
  });

  it("detects dirty files and unmerged commits in managed worktrees via panePendingWorktrees without flagging clean or root-repo panes", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "space-standing-wt-"));
    const git = (cwd: string, args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" }).toString().trim();
    try {
      const repo = join(tmp, "repo");
      const wtRoot = join(tmp, "worktrees");
      const wtClean = join(wtRoot, "space", "wt-clean");
      const wtDirty = join(wtRoot, "space", "wt-dirty");
      const wtAhead = join(wtRoot, "space", "wt-ahead");
      git(tmp, ["init", "-b", "dev", repo]);
      git(repo, ["config", "user.name", "Test"]);
      git(repo, ["config", "user.email", "test@example.com"]);
      writeFileSync(join(repo, "README.md"), "base\n");
      git(repo, ["add", "."]);
      git(repo, ["commit", "-m", "init"]);
      git(repo, ["worktree", "add", "-b", "feat/clean", wtClean, "dev"]);
      git(repo, ["worktree", "add", "-b", "feat/dirty", wtDirty, "dev"]);
      git(repo, ["worktree", "add", "-b", "feat/ahead", wtAhead, "dev"]);

      writeFileSync(join(wtDirty, "deliverable.txt"), "uncommitted\n");
      writeFileSync(join(wtAhead, "committed.txt"), "ahead\n");
      git(wtAhead, ["add", "."]);
      git(wtAhead, ["commit", "-m", "pending deliverable"]);

      expect(await worktreeHasPendingDeliverables(wtClean)).toBe(false);
      expect(await worktreeHasPendingDeliverables(wtDirty)).toBe(true);
      expect(await worktreeHasPendingDeliverables(wtAhead)).toBe(true);

      // Registry lookup also catches a pane whose cwd is the root repo while its recorded worktree has pending deliverables.
      const registryPath = join(wtRoot, ".worktree-registry.json");
      writeFileSync(registryPath, JSON.stringify({ version: 1, worktrees: { [wtAhead]: { paneId: "pane:reg00001", worktreePath: wtAhead, status: "ACTIVE" } } }));
      const pending = await panePendingWorktrees([
        { id: "pane:root0001", cwd: repo },
        { id: "pane:clean001", cwd: wtClean },
        { id: "pane:dirty001", cwd: wtDirty },
        { id: "pane:reg00001", cwd: repo }
      ], { worktreesRoot: wtRoot, registryPath });
      expect([...pending].sort()).toEqual(["pane:dirty001", "pane:reg00001"]);

      // Once merged into dev, the ahead worktree is no longer pending.
      git(repo, ["merge", "--ff-only", "feat/ahead"]);
      expect(await worktreeHasPendingDeliverables(wtAhead)).toBe(false);

      // Plan clipboard:CTVaL1V3kAFM step 7: a git that fails (here a checkout whose repository entry is gone) reads as pending, so its pane is
      // kept; a missing path and a folder in no checkout stay clean.
      const wtBroken = join(wtRoot, "space", "wt-broken"), plain = join(wtRoot, "space", "plain");
      mkdirSync(wtBroken); mkdirSync(plain);
      writeFileSync(join(wtBroken, ".git"), `gitdir: ${join(tmp, "gone")}\n`);
      expect(await worktreeHasPendingDeliverables(wtBroken)).toBe(true);
      expect(await worktreeHasPendingDeliverables(plain)).toBe(false);
      expect(await worktreeHasPendingDeliverables(join(wtRoot, "space", "wt-missing"))).toBe(false);
      expect([...await panePendingWorktrees([{ id: "pane:broken01", cwd: wtBroken }, { id: "pane:plain001", cwd: plain }, { id: "pane:gone0001", cwd: join(wtRoot, "space", "wt-missing") }],
        { worktreesRoot: wtRoot, registryPath })]).toEqual(["pane:broken01"]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("plan clipboard:u78xLyqRp6kD: a pane's own Space Memory save verifies its closeout at once (27/11: Iris refused 16 s after its save)", () => {
  const saved = new Map<string, string>(); // paneId -> the createdAt of its stamped save
  const paneSaves = vi.fn<NonNullable<StandingOrdersDeps["paneSaves"]>>(async (paneId, since) => (saved.get(paneId) ?? "") >= since ? `space_memory:${paneId.slice(5)}` : null);

  it("space_close_pane's roomCloseouts verifies an asked save now, a fresh pane included; saveRepeats then says saved already", async () => {
    const iris = cli("pane:irisfix01", "Iris");
    const f = fixture({ paneSaves, panes: [{ pane: iris, state: "done", since: iso(T0 - 2 * MIN) }] });
    noteSpacePrompt(iris.id, T0 - 30 * MIN);
    await f.orders.saveRequested(owner, room.id, [iris.id]);
    await f.orders.saveRequested(owner, room.id, [iris.id]);
    // No save yet: refused, and the retry line no longer says "the save is there: close it".
    expect((await f.orders.roomCloseouts(owner, room.id))[0]).toMatchObject({ closable: false, save: expect.stringContaining("not verified") });
    expect((await f.orders.saveRepeats(owner, [iris.id])).get(iris.id)).toMatch(/^asked twice already .*Space sees no save yet/);
    saved.set(iris.id, iso(T0 + 10_000));
    f.advance(16_000);
    expect((await f.orders.roomCloseouts(owner, room.id))[0]).toMatchObject({ skip: "fresh", closable: true, save: "save verified space_memory:irisfix01" });
    expect((await f.closeouts.list(owner))[0]).toMatchObject({ state: "VERIFIED", verifiedMemoryId: "space_memory:irisfix01" });
    expect((await f.orders.saveRepeats(owner, [iris.id])).get(iris.id)).toMatch(/^saved already \(space_memory:irisfix01/);
  });

  it("a pane that saved on its own after its last prompt closes without a save ask; an older save or an unknown prompt time never counts", async () => {
    const max = cli("pane:maxself01", "Max"); const ned = cli("pane:nedself01", "Ned"); const ola = cli("pane:olaself01", "Ola");
    const closePane = vi.fn<NonNullable<StandingOrdersDeps["closePane"]>>(async () => true);
    const f = fixture({ paneSaves, closePane, panes: [max, ned, ola].map((pane) => ({ pane, state: "done", since: iso(T0 - 40 * MIN) })) });
    noteSpacePrompt(max.id, T0 - 60 * MIN); saved.set(max.id, iso(T0 - 45 * MIN));
    noteSpacePrompt(ned.id, T0 - 60 * MIN); saved.set(ned.id, iso(T0 - 70 * MIN)); // saved before its last task
    saved.set(ola.id, iso(T0 - 45 * MIN)); // no prompt known (API restart): no proof the save is of its last work
    await f.orders.tickOwner(owner);
    expect(closePane.mock.calls.map((call) => call[2])).toEqual([max.id]);
    expect(f.finished()).toContain(`save not asked yet`); expect(f.finished()).toContain(`→ send it exactly "${NOUS_SAVE_TEXT}"`);
    expect(f.finished()).not.toContain("Max");
  });

  it("plan clipboard:CTVaL1V3kAFM step 3: an own save the pane reported progress after never counts; with no prompt time known, a save after it finished does", async () => {
    const mid = cli("pane:midsave01", "Mid"); const note = cli("pane:notesave1", "Note");
    const closePane = vi.fn<NonNullable<StandingOrdersDeps["closePane"]>>(async () => true);
    const f = fixture({ paneSaves, closePane, panes: [mid, note].map((pane) => ({ pane, state: "done", since: iso(T0 - 40 * MIN) })),
      reports: [{ ...report(mid.id, iso(T0 - 45 * MIN), "Halfway: the parser is in, the tests are next."), source: "AGENT", status: "PROGRESS" }] });
    noteSpacePrompt(mid.id, T0 - 60 * MIN); saved.set(mid.id, iso(T0 - 50 * MIN)); // saved mid-turn, then worked on
    saved.set(note.id, iso(T0 - 10 * MIN)); // no prompt known; Nous's note naming the pane, written after it finished
    await f.orders.tickOwner(owner);
    expect(closePane.mock.calls.map((call) => call[2])).toEqual([note.id]);
    expect(f.finished()).toContain(`Main/Mid · done 40 min · save not asked yet`); expect(f.finished()).toContain(`→ send it exactly "${NOUS_SAVE_TEXT}"`);
  });

  it("plan clipboard:CTVaL1V3kAFM step 3: a verified save a later work prompt voided closes nothing, in the tick and the tools alike", async () => {
    const kim = cli("pane:kimvoid01", "Kim");
    const closePane = vi.fn<NonNullable<StandingOrdersDeps["closePane"]>>(async () => false);
    const f = fixture({ closePane, panes: [{ pane: kim, state: "done", since: iso(T0 + 2 * MIN) }] });
    await f.orders.saveRequested(owner, room.id, [kim.id]);
    f.state.reports = [report(kim.id, iso(T0 + 2 * MIN), "Saved what I learned: space_memory:ab12cd34ef56.")];
    f.advance(5 * MIN);
    await f.orders.tickOwner(owner); // verified; the close was refused
    expect(await f.orders.savedUnprompted(owner, [kim.id])).toEqual(new Set([kim.id]));
    noteSpacePrompt(kim.id, T0 + 10 * MIN);
    f.state.panes = [{ pane: kim, state: "done", since: iso(T0 + 20 * MIN) }];
    f.advance(40 * MIN);
    closePane.mockClear();
    await f.orders.tickOwner(owner);
    expect(closePane).not.toHaveBeenCalled();
    expect(f.finished()).toContain("Main/Kim · done 25 min · worked after its save space_memory:ab12cd34ef56 (10:05 UTC), not saved since");
    expect((await f.orders.roomCloseouts(owner, room.id))[0]).toMatchObject({ closable: false, save: expect.stringContaining("predates its last work") });
    expect((await f.orders.saveRepeats(owner, [kim.id])).size).toBe(0);
    expect((await f.orders.savedUnprompted(owner, [kim.id])).size).toBe(0);
  });

  it("a save made after the first ask counts after a second ask (27/11 Copilots/Finn), unless the pane STARTED new work after it", async () => {
    const finn = cli("pane:finnsave1", "Finn"); const dana = cli("pane:danasave1", "Dana");
    const f = fixture({ paneSaves, panes: [finn, dana].map((pane) => ({ pane, state: "done", since: iso(T0 - 2 * MIN) })) });
    await f.orders.saveRequested(owner, room.id, [finn.id, dana.id]);
    saved.set(finn.id, iso(T0 + 13_000)); saved.set(dana.id, iso(T0 + 13_000));
    f.advance(40 * MIN);
    f.state.reports.push({ ...report(dana.id, iso(T0 + 20 * MIN), "Started new work."), status: "STARTED", id: "report:dana-started" });
    await f.orders.saveRequested(owner, room.id, [finn.id, dana.id]);
    const rows = await f.orders.roomCloseouts(owner, room.id);
    expect(rows.find((row) => row.pane.id === finn.id)).toMatchObject({ closable: true, save: "save verified space_memory:finnsave1" });
    expect(rows.find((row) => row.pane.id === dana.id)).toMatchObject({ closable: false, save: expect.stringContaining("not verified") });
  });
});

describe("28/11 Work/Dana, Bruno/Hugo: the save and close guards agree after a pane worked past its verified save", () => {
  it("a save verified before later work (a scheduled task's turns) asks a new save; a save naming the pane after that work closes it", async () => {
    const dana = cli("pane:danatask1", "Dana");
    let savedAt = "";
    const paneSaves = vi.fn<NonNullable<StandingOrdersDeps["paneSaves"]>>(async (_paneId, since) => savedAt >= since ? "space_memory:6eec03f9" : null);
    const f = fixture({ paneSaves, panes: [{ pane: dana, state: "done", since: iso(T0 - 45 * MIN) }] });
    noteSpacePrompt(dana.id, T0 - 11 * 60 * MIN);
    await f.closeouts.save(owner, { paneId: dana.id, roomId: room.id, state: "VERIFIED", requestedAt: iso(T0 - 10 * 60 * MIN), retriedAt: null,
      verifiedMemoryId: "space_memory:9f7db69f", closedAt: null, reason: null, updatedAt: iso(T0 - 10 * 60 * MIN) });
    // No Nous prompt since the save, but the task's turn ended after it: a new "save to memory" is allowed, the close is not.
    expect((await f.orders.saveRepeats(owner, [dana.id])).size).toBe(0);
    expect((await f.orders.roomCloseouts(owner, room.id))[0]).toMatchObject({ closable: false, save: expect.stringContaining("predates its last work") });
    // Its next work keeps the session: what it did since the save is not in memory yet.
    expect((await f.orders.savedUnprompted(owner, [dana.id])).size).toBe(0);
    // The old save never re-verifies; Nous's own save naming the pane after the work does.
    paneSaves.mockClear();
    savedAt = iso(T0 - 50 * MIN);
    expect((await f.orders.roomCloseouts(owner, room.id))[0]).toMatchObject({ closable: false });
    expect(paneSaves).toHaveBeenCalledWith(dana.id, iso(T0 - 45 * MIN), { pane: "Dana", room: "Main" });
    savedAt = iso(T0 - 5 * MIN);
    expect((await f.orders.roomCloseouts(owner, room.id))[0]).toMatchObject({ closable: true, save: "save verified space_memory:6eec03f9" });
    expect((await f.orders.saveRepeats(owner, [dana.id])).get(dana.id)).toMatch(/^saved already \(space_memory:6eec03f9/);
    expect(await f.orders.savedUnprompted(owner, [dana.id])).toEqual(new Set([dana.id]));
  });

  it("a blocked report idle 30+ min is no open question at an idle prompt; a fresh one, or an open decision, still is", () => {
    const hugo = cli("pane:hugoblk1", "Hugo");
    const blocked = (at: number) => ({ ...report(hugo.id, iso(at), "promote held, next allowed 03:36Z"), status: "BLOCKED", source: "AGENT" }) as PaneReport;
    const ctx = { since: () => iso(T0 - 40 * MIN), summaries: [], now: T0 };
    expect(questionOpen(input(hugo, "idle", { report: blocked(T0 - 40 * MIN) }), ctx)).toBe(false);
    expect(questionOpen(input(hugo, "idle", { report: blocked(T0 - 10 * MIN) }), ctx)).toBe(true);
    expect(questionOpen(input(hugo, "idle", { report: blocked(T0 - 40 * MIN), decisions: [{ id: "nous_decision:x" }] as never }), ctx)).toBe(true);
  });

  it("operator 15/12 (C): a recurring task due within 6 h keeps its pane from closing, yet Load does not count it parked; a one-off does neither", () => {
    const jack = cli("pane:taskrec1", "Jack");
    const due = (kind: "INTERVAL" | "ONCE", hours: number) => [task(jack.id, { recurrence: kind === "ONCE" ? { kind, at: iso(T0 + hours * 60 * MIN) } : { kind, minutes: 180 }, timeZone: "UTC", nextRunAt: iso(T0 + hours * 60 * MIN), lastRunAt: null, lastOutcome: null })];
    const ctx = (tasks: TaskItem[]) => ({ since: () => iso(T0 - 40 * MIN), summaries: [], now: T0, tasks, executions: [], finishedAfterMs: 30 * MIN });
    expect(closeoutSkipReason(input(jack, "done"), ctx(due("INTERVAL", 3)))).toBe("task");
    expect(parkedPane(input(jack, "idle"), ctx(due("INTERVAL", 3)))).toBe(false);
    expect(closeoutSkipReason(input(jack, "done"), ctx(due("INTERVAL", 7)))).not.toBe("task");
    expect(closeoutSkipReason(input(jack, "done"), ctx(due("ONCE", 3)))).not.toBe("task");
  });

  it("operator 28/11: a pane is parked while its question waits on the operator or a task holds it; a free pane is not", () => {
    const hugo = cli("pane:hugoprk1", "Hugo");
    const ctx = { since: () => iso(T0 - 40 * MIN), summaries: [], now: T0, tasks: [task("pane:taskprk1", { kind: "DAILY", nextRunAt: iso(T0 + 6 * 60 * MIN) })], executions: [] };
    expect(parkedPane(input(hugo, "idle"), ctx)).toBe(false);
    expect(parkedPane(input(hugo, "idle", { decisions: [{ id: "nous_decision:x" }] as never }), ctx)).toBe(true);
    // 28/11 14:40 BKK: a task due in 6 h does not hold its pane now; one due within the hour or running does.
    expect(parkedPane(input(cli("pane:taskprk1", "Jack"), "idle"), ctx)).toBe(false);
    expect(parkedPane(input(cli("pane:taskprk1", "Jack"), "idle"), { ...ctx, tasks: [task("pane:taskprk1", { kind: "DAILY", nextRunAt: iso(T0 + 30 * MIN) })] })).toBe(true);
    expect(parkedPane(input(cli("pane:taskprk1", "Jack"), "idle"), { ...ctx, tasks: [{ ...task("pane:taskprk1", null), status: "RUNNING" } as TaskItem] })).toBe(true);
  });

  it("operator 28/11 14:40 BKK (nous_msg:8277b302): 6 working of 13 with recurring tasks due later reads half, not 100 %", () => {
    const due = [6 * 60, 24 * 60, 3 * 24 * 60, 15 * 24 * 60, 30 * 24 * 60, 2 * 60];
    const working = Array.from({ length: 6 }, (_, at) => cli(`pane:work000${at}`, `W${at}`));
    const idle = Array.from({ length: 7 }, (_, at) => cli(`pane:idle000${at}`, `I${at}`));
    // Six idle panes hold recurring tasks due in hours to a month (stable 07:40Z); one is due in 30 minutes.
    const tasks = [...due.map((minutes, at) => task(idle[at]!.id, { kind: "DAILY", nextRunAt: iso(T0 + minutes * MIN) })), task(idle[6]!.id, { kind: "DAILY", nextRunAt: iso(T0 + 30 * MIN) })];
    const ctx = { since: () => iso(T0 - 40 * MIN), summaries: [], now: T0, tasks, executions: [] };
    const parked = idle.filter((pane) => parkedPane(input(pane, "idle"), ctx)).length;
    expect(parked).toBe(1);
    const load = nousUtilization({ cpuPercent: 30, load5: 10, cores: 20, memTotalBytes: null, memAvailableBytes: null, swapPercent: null, psi: { cpu: null, memory: null, io: null },
      tokens: null, panes: { working: working.length, open: working.length + idle.length, parked }, helpers: null });
    expect(load.overall).toBe(50);
  });
});

describe("createPaneSaves: a pane's save by its stamp, or by the id its screen printed (27/11: a sleeping pane's unstamped save)", () => {
  const since = "2026-11-27T07:45:00.000Z";
  const entries = [
    { id: "space_memory:aaaaaaaaaaaaaaaaaaaaaaaa", createdAt: "2026-11-27T07:40:00.000Z", body: "- Source: x; provenance=operator" },
    { id: "space_memory:decfd7a3bbbbbbbbbbbbbbbb", createdAt: "2026-11-27T07:45:29.000Z", body: "- Source: x; provenance=agent:claude-opus-5-5" },
    { id: "space_memory:cccccccccccccccccccccccc", createdAt: "2026-11-27T07:46:00.000Z", body: "- Source: x; provenance=pane:other001" }
  ];
  const store = (chunks: Array<{ createdAt: string; content: string }>) => ({
    listPaneCliSessions: async () => [{ sessionId: "cli_session:s1", updatedAt: "2026-11-27T09:00:00.000Z" }, { sessionId: "cli_session:old", updatedAt: "2026-11-26T09:00:00.000Z" }],
    listPaneCliTranscriptChunks: async (sessionId: string) => sessionId === "cli_session:s1" ? chunks : [{ createdAt: "2026-11-26T09:00:00.000Z", content: "space_memory:cccccccccccccccccccccccc" }]
  }) as never;

  it("takes the stamped save first, else an entry after the ask whose id the screen showed after it, split across chunks too", async () => {
    const stamped = createPaneSaves({ store: store([]), entries: async () => [...entries, { id: "space_memory:dddddddddddddddddddddddd", createdAt: "2026-11-27T07:50:00.000Z", body: "provenance=space-memory-save pane:finn0001" }] });
    expect(await stamped("pane:finn0001", since)).toBe("space_memory:dddddddddddddddddddddddd");
    const screen = createPaneSaves({ store: store([{ createdAt: "2026-11-27T07:45:30.000Z", content: "Saved \x1b[1mspace_memory:decfd7a3bbbb" }, { createdAt: "2026-11-27T07:45:30.100Z", content: "bbbbbbbbbbbb\x1b[0m." }]), entries: async () => entries });
    expect(await screen("pane:finn0001", since)).toBe("space_memory:decfd7a3bbbbbbbbbbbbbbbb");
  });

  it("never counts an id shown before the ask, an entry made before it, or another session's old screen", async () => {
    const before = createPaneSaves({ store: store([{ createdAt: "2026-11-27T07:30:00.000Z", content: "space_memory:decfd7a3bbbbbbbbbbbbbbbb" }, { createdAt: "2026-11-27T07:50:00.000Z", content: "recalled space_memory:aaaaaaaaaaaaaaaaaaaaaaaa" }]), entries: async () => entries });
    expect(await before("pane:finn0001", since)).toBeNull();
  });

  it("counts Nous's own note naming the pane (operator 28/11: Antigravity panes cannot save), never another pane's or a non-Nous one", async () => {
    const note = (body: string) => createPaneSaves({ store: store([]), entries: async () => [...entries, { id: "space_memory:eeeeeeeeeeeeeeeeeeeeeeee", createdAt: "2026-11-27T07:50:00.000Z", body }] });
    const names = { pane: "Kate", room: "Work" };
    const nous = "- Source: Space API memory.save; provenance=nous:observation; trace=x.\n  ";
    expect(await note(`${nous}Pane Kate in room Work (Gemini, no quota). Step 4 continues with Bruno/Leo.`)("pane:kate0001", since, names)).toBe("space_memory:eeeeeeeeeeeeeeeeeeeeeeee");
    expect(await note(`${nous}Handoff: work/kate state`)("pane:kate0001", since, names)).toBe("space_memory:eeeeeeeeeeeeeeeeeeeeeeee");
    expect(await note(`${nous}closing pane:kate0001`)("pane:kate0001", since)).toBe("space_memory:eeeeeeeeeeeeeeeeeeeeeeee");
    // 28/11 space_memory:6eec03f9: the name in the title only.
    const titled = createPaneSaves({ store: store([]), entries: async () => [...entries, { id: "space_memory:ffffffffffffffffffffffff", createdAt: "2026-11-27T07:50:00.000Z", title: "Work/Kate: state", body: `${nous}Step 4 continues.` }] });
    expect(await titled("pane:kate0001", since, names)).toBe("space_memory:ffffffffffffffffffffffff");
    expect(await note(`${nous}Pane Kate in room Alex (Gemini, no quota).`)("pane:kate0001", since, names)).toBeNull();
    expect(await note(`${nous}closing pane:kate00012`)("pane:kate0001", since, names)).toBeNull();
    expect(await note("- Source: x; provenance=operator; Pane Kate in room Work")("pane:kate0001", since, names)).toBeNull();
  });
});

describe("worktree pending cache", () => {
  it("reuses a worktree's git reads across calls: clean is re-read after WORKTREE_CLEAN_TTL_MS (vm_lab_j 4/12 git storm)", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "space-standing-wt-ttl-"));
    const git = (cwd: string, args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" }).toString().trim();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const repo = join(tmp, "repo"), wtRoot = join(tmp, "worktrees"), wt = join(wtRoot, "space", "wt-ttl");
      git(tmp, ["init", "-b", "dev", repo]);
      writeFileSync(join(repo, "README.md"), "base\n");
      git(repo, ["add", "."]);
      git(repo, ["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-m", "init"]);
      git(repo, ["worktree", "add", "-b", "feat/ttl", wt, "dev"]);
      const panes = [{ id: "pane:ttl00001", cwd: wt }];
      const options = { worktreesRoot: wtRoot, registryPath: join(wtRoot, "none.json") };
      expect([...await panePendingWorktrees(panes, options)]).toEqual([]);
      writeFileSync(join(wt, "new.txt"), "dirty\n");
      expect([...await panePendingWorktrees(panes, options)]).toEqual([]);
      vi.setSystemTime(Date.now() + WORKTREE_CLEAN_TTL_MS + 1);
      expect([...await panePendingWorktrees(panes, options)]).toEqual(["pane:ttl00001"]);
    } finally {
      vi.useRealTimers();
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
