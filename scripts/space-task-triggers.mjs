#!/usr/bin/env node
// space-task-triggers: a task runs when its check finds a reason, not on a timer (operator 13/12: timed tasks ran for nothing and spent tokens).
// Each check is a shell command of the task's pane user; it never runs in the API (its user holds the database and secrets).
// Set one up from the task's pane: space-task trigger <task:id> --check "<command>" [--every 15m]. Run each minute by the pane user's systemd timer
//   ~/.config/systemd/user/space-task-triggers.{timer,service} (OnCalendar=minutely; a oneshot never overlaps itself).
// A check exits 0 with its reason on stdout (the task runs when that reason differs from the last it ran for) or 1 for nothing to do.
// Any other exit or a timeout is an error, which runs the task (once per distinct error) when the next check fails too, so a broken check is never silent.
//   node space-task-triggers.mjs          one tick: the checks that are due
//   node space-task-triggers.mjs list     each trigger with its last check and run
// Every check is one JSON line in <dir>/triggers.log (result quiet | unchanged | fired | pending | error).
// A check reads the owner's mail, read-only, with its task's mail token: `space-capability call` for space_mailcopilot space_mail_accounts,
// space_mail_search and space_mail_thread_read (space-task-trigger-bin/ comes first on its PATH; SPACE_TASK_MAIL_TOKEN, SPACE_MAIL_COPILOT_ENDPOINT).
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const triggersDir = (env = process.env) => env.SPACE_TASK_TRIGGERS_DIR || join(homedir(), ".config", "space-task-triggers");
export const CHECK_TIMEOUT_MS = 120_000;
// The webhook takes 16 KB (TASK_WEBHOOK_MAX_BYTES); a longer reason is clipped there and the task can run its check for the rest.
const REASON_CHARS = 12_000;
// A closed task refuses its token (401) and may be reopened, so its check rests instead of going (22/12: 17 closed tasks were called every few minutes).
// shortcut: one reopened in the Tasks dock waits up to this long (space-task reopen wakes it at once); drop it once Space tells the runner of a reopen.
const REFUSED_REST_MS = 6 * 60 * 60_000;
// Class-B log: past 5 MB it rolls to triggers.log.1 and the older lines go.
const LOG_ROLL_BYTES = 5 * 1024 * 1024;

const fileOf = (dir, taskId) => join(dir, `${taskId.replace(/[^A-Za-z0-9_-]/g, "_")}.json`);

export function writeTrigger(dir, trigger) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = fileOf(dir, trigger.taskId);
  // Holds the webhook token: owner-only, written whole (rename) so a tick never reads half a file.
  writeFileSync(`${file}.tmp`, `${JSON.stringify(trigger, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}

export function readTrigger(dir, taskId) {
  try { return JSON.parse(readFileSync(fileOf(dir, taskId), "utf8")); } catch { return null; }
}

export function removeTrigger(dir, taskId) { rmSync(fileOf(dir, taskId), { force: true }); }

function readTriggers(dir) {
  let names;
  try { names = readdirSync(dir).filter((name) => name.endsWith(".json")); } catch { return []; }
  return names.map((name) => { try { return JSON.parse(readFileSync(join(dir, name), "utf8")); } catch { return null; } }).filter(Boolean);
}

function log(dir, entry) {
  const file = join(dir, "triggers.log");
  try { if (statSync(file).size > LOG_ROLL_BYTES) renameSync(file, `${file}.1`); } catch { /* no log yet */ }
  appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
}

const triggerBin = fileURLToPath(new URL("./space-task-trigger-bin", import.meta.url));

/** The check's environment: the runner's, plus its task's read-only mail token (never a pane's bridge token) when the trigger has one. */
export function checkEnv(trigger, env = process.env) {
  const out = { ...env, PATH: `${triggerBin}:${env.PATH ?? "/usr/local/bin:/usr/bin:/bin"}` };
  delete out.SPACE_BROWSER_ACTION_TOKEN;
  return trigger.mailToken && trigger.mailEndpoint ? { ...out, SPACE_TASK_MAIL_TOKEN: trigger.mailToken, SPACE_MAIL_COPILOT_ENDPOINT: trigger.mailEndpoint } : out;
}

/** quiet (exit 1), reason (exit 0) or error (anything else), with the whole output. */
export function runCheck(command, timeoutMs = CHECK_TIMEOUT_MS, env = process.env) {
  return new Promise((resolve) => {
    execFile("bash", ["-c", command], { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, env }, (error, stdout, stderr) => {
      if (!error) return resolve({ kind: "reason", exitCode: 0, output: String(stdout).trim() });
      if (error.code === 1 && !error.killed) return resolve({ kind: "quiet", exitCode: 1, output: "" });
      const why = error.killed ? `timed out after ${timeoutMs / 1000} s` : `exit ${error.code ?? error.message}`;
      resolve({ kind: "error", exitCode: typeof error.code === "number" ? error.code : null, output: `Check failed (${why}): ${String(stderr || stdout).trim()}`.trim() });
    });
  });
}

export async function checkOne(dir, trigger, nowMs = Date.now(), fetchImpl = fetch) {
  const started = Date.now();
  const check = await runCheck(trigger.command, CHECK_TIMEOUT_MS, checkEnv(trigger));
  const hash = createHash("sha256").update(check.output).digest("hex");
  const entry = { at: new Date(nowMs).toISOString(), task: trigger.taskId, title: trigger.title, exitCode: check.exitCode, ms: Date.now() - started };
  let result = "quiet";
  let refused = false;
  if (check.kind !== "quiet" && hash === trigger.lastFiredHash) result = "unchanged";
  // 22/12: every check that failed once (a network drop, a restart) passed at its next try, after its task had already run for nothing.
  else if (check.kind === "error" && !trigger.failing) { result = "error"; entry.error = "the check failed; the task runs if the next check fails too"; }
  else if (check.kind !== "quiet") {
    const reason = check.output.length > REASON_CHARS ? `${check.output.slice(0, REASON_CHARS)} … (clipped; run the check for the rest: ${trigger.command})` : check.output;
    try {
      const response = await fetchImpl(trigger.url, { method: "POST", signal: AbortSignal.timeout(30_000),
        headers: { authorization: `Bearer ${trigger.token}`, "content-type": "application/json" },
        body: JSON.stringify({ source: "space-task-triggers", check: check.kind === "error" ? "failed" : "found a reason", reason }) });
      // 409: the last call has not run yet, so this reason is offered again next time.
      result = response.status === 202 ? "fired" : response.status === 409 ? "pending" : "error";
      refused = response.status === 401;
      if (result === "error") entry.error = refused ? "Space refused the token (task done, deleted or its trigger replaced)" : `Space answered HTTP ${response.status}`;
    } catch (error) { result = "error"; entry.error = `Space unreachable: ${error.message}`; }
    if (check.kind === "error") entry.error = entry.error ?? "the check failed; the task was run to look at it";
  }
  entry.result = result;
  if (check.output) entry.reason = check.output.split("\n")[0].slice(0, 200); // the whole reason is in the task's run (space-task show)
  log(dir, entry);
  writeTrigger(dir, { ...trigger, lastCheckAt: entry.at, lastResult: result, failing: check.kind === "error" || undefined, restUntil: refused ? nowMs + REFUSED_REST_MS : undefined,
    // Operator 22/12: a reason that went away and came back is new; the same (often empty) text left a task that fired too early asleep for good.
    ...(result === "quiet" ? { lastFiredHash: undefined } : {}), ...(result === "fired" ? { lastFiredHash: hash, lastFiredAt: entry.at } : {}) });
  return entry;
}

export async function tick(dir = triggersDir(), nowMs = Date.now(), fetchImpl = fetch) {
  const due = readTriggers(dir).filter((trigger) => nowMs >= (trigger.restUntil ?? 0) && nowMs - Date.parse(trigger.lastCheckAt ?? 0) >= trigger.everyMinutes * 60_000);
  return Promise.all(due.map((trigger) => checkOne(dir, trigger, nowMs, fetchImpl)));
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const dir = triggersDir();
  if (process.argv[2] === "list") {
    const lines = readTriggers(dir).map((t) => `${t.taskId}  ${t.title}\n    every ${t.everyMinutes} min · check: ${t.command}\n    last check ${t.lastCheckAt ?? "never"} (${t.lastResult ?? "-"}) · last run ${t.lastFiredAt ?? "never"}`);
    console.log(lines.length ? `${lines.join("\n")}\nLog: ${join(dir, "triggers.log")}` : `No triggers in ${dir}.`);
  } else {
    tick(dir).catch((error) => { console.error(error.message); process.exit(1); });
  }
}
