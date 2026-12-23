#!/usr/bin/env node
// space-nous-step-log: Nous's step log (apps/api/src/nous/step-log.ts; operator 30/11) as a timeline: what came in, why Nous
// waited, and for each turn what it had to move, every call it made and what it left.
//
//   node scripts/space-nous-step-log.mjs [--day YYYY-MM-DD] [--problems | --cost | --coverage | --metrics [--days N]] [--turn <id>] [--owner user:operator] [--root <folder>]
//
// --problems shows only what went wrong: turns that did not end DONE, left an item, or had a failed, held or unfinished call,
// and the waits, pauses, holds and dropped lines between them. --cost shows $ by hour, reason and model, the turns that only read,
// and the calls repeated within 10 minutes; --coverage says per duty (goals, panes, requests, copilots…) whether Nous acted on it; --metrics the day's load numbers (space-nous-step-log-metrics.mjs), for N days ending at --day. The day is UTC, like the file names.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { metricsReport } from "./space-nous-step-log-metrics.mjs";
import { roundChecks } from "./space-nous-step-log-rounds.mjs";

export const DEFAULT_ROOT = "/opt/spaceapp/var/nous-step-log";
const TROUBLE = new Set(["wait", "pause", "hold", "line.dropped", "lines.dropped"]);
const short = (text, max = 160) => { const flat = String(text ?? "").replace(/\s+/g, " ").trim(); return flat.length > max ? `${flat.slice(0, max)}…` : flat; };
// 8/12: Nous sent space_nous_outcome requests as a JSON string twice, the tool took it, and the reader crashed on .filter.
const listArg = (value) => { if (Array.isArray(value)) return value; try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed : []; } catch { return []; } };
const items = (list) => (list ?? []).map((item) => `${item.kind} ${item.key}`).join(", ");

/** A line cut by a write in progress is skipped. */
export const parse = (text) => text.split("\n").filter(Boolean).flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });

/** The turns that did not end DONE, left something they had to move, or had a call that failed, was held or never finished. */
export function problemTurns(events) {
  const bad = new Set();
  for (const event of events) {
    if (event.step === "tool" && event.status !== "DONE") bad.add(event.turnId);
    if (event.step === "turn.end" && (event.status !== "DONE" || event.left?.length || event.unfinished?.length)) bad.add(event.turnId);
  }
  return bad;
}

/** A turn's calls from its facts: `failed` counts the held ones too, so they are taken out of it. */
const callCounts = (tools) => Object.values(tools ?? {}).reduce((sum, tool) => ({ calls: sum.calls + tool.calls, failed: sum.failed + tool.failed - tool.refused, held: sum.held + tool.refused }), { calls: 0, failed: 0, held: 0 });

export function describe(event) {
  switch (event.step) {
    case "turn.start": return `TURN START ${event.turnId} ${event.reason}${event.lines?.length ? ` · lines: ${event.lines.join(", ")}` : ""}${event.goal ? ` · goal ${event.goal}` : ""}`
      + `${event.standing ? ` · standing: ${short(event.standing, 100)}` : ""}${event.must?.length ? ` · must move ${event.must.length}: ${items(event.must)}` : ""}`;
    case "turn.prompt": return `  prompt ${event.chars} chars${event.answers?.length ? ` · answers ${event.answers.join(", ")}` : ""}${event.left?.length ? ` · left out: ${event.left.join("; ")}` : ""}`;
    case "turn.route": return `  route ${event.attempt}: ${event.route}${event.after ? ` (the earlier route refused: ${short(event.after)})` : ""}`;
    case "tool": return `  tool ${event.name}${event.helper ? ` [${event.helper}]` : ""} ${event.status} ${event.ms} ms ${short(JSON.stringify(event.args))} → ${short(event.status === "DONE" ? event.display : event.result)}`;
    case "turn.end": {
      const calls = callCounts(event.tools);
      return `TURN END ${event.turnId} ${event.status} ${Math.round(event.ms / 1_000)} s · ${calls.calls} calls, ${calls.failed} failed, ${calls.held} held`
        + `${event.must ? ` · moved ${event.must - (event.left?.length ?? 0)} of ${event.must}` : ""}${event.left?.length ? ` · LEFT: ${items(event.left)}` : ""}`
        + `${event.unfinished?.length ? ` · UNFINISHED: ${event.unfinished.map((call) => short(call, 80)).join("; ")}` : ""}${event.error ? ` · error: ${short(event.error)}` : ""} · answer: ${short(event.answer)}`;
    }
    case "message": return `${event.turnId ? "  " : ""}${event.kind} ${event.id}: ${short(event.content)}`;
    case "line": return `line ${event.key}${event.routine ? " (routine)" : ""}${event.must?.length ? ` · must move: ${items(event.must)}` : ""}: ${short(event.line)}`;
    case "items.held": return `  HELD for another turn: ${items(event.must)}`;
    case "items.left": return `  GIVEN UP (${event.why}): ${items(event.must)}`;
    case "tick": return `tick: ${event.paneLines} pane line(s), ${event.stalledPlans} stalled plan(s), standing turn ${event.turn ?? "none"}`;
    default: return `${event.step} ${short(JSON.stringify({ ...event, at: undefined, step: undefined }), 300)}`;
  }
}

// engproj:mJqYlh9xQEuS (REVIEW 21/12, counted by hand SQL): the day's waits over 61 min, folded per request as daily-review.ts deferralLines does,
// split by the hold their waitsOn names.
// shortcut: reads the call's args, not the row Space wrote (a pane wait tools.ts turned into a time wait is missed); read nous_messages meta.deferral for that.
export const DEFERRAL_MIN_MS = 61 * 60_000;
const REQUEST_ID = /\b(?:nous_msg|clipboard):[A-Za-z0-9_-]{6,80}/; // daily-review.ts REQUEST_IDS / requestKey
export function deferralReport(events) {
  const groups = new Map();
  events.forEach((event, index) => {
    if (event.step !== "tool" || event.status !== "DONE") return;
    const args = event.args ?? {}, at = Date.parse(event.at);
    const followup = event.name === "space_nous_followup" && args.op === "add" && !args.ticket && !args.pane;
    const dated = (event.name === "space_plan_update" || event.name === "space_goal_update") && args.waitsOn?.kind === "DATE";
    if (!followup && !dated) return;
    const until = followup ? (args.at ? Date.parse(args.at) : at + Number(args.inMinutes ?? 0) * 60_000) : Date.parse(args.waitsOn.until ?? "");
    if (!(until - at >= DEFERRAL_MIN_MS)) return;
    const named = String(followup ? args.note ?? "" : args.waitsOn.what ?? "").match(REQUEST_ID)?.[0];
    const key = named ? named.slice(0, named.indexOf(":") + 9) : followup ? `call ${index}` : String(args.plan ?? args.goal ?? `call ${index}`);
    const hold = followup ? args.waitsOn : args.waitsOn.hold;
    const kind = hold ? `waits on ${hold}` : "no hold";
    groups.set(key, kind); // the newest call of a request is its line, as in the REVIEW
  });
  const kinds = [...groups.values()].reduce((by, kind) => by.set(kind, (by.get(kind) ?? 0) + 1), new Map());
  const list = [...kinds].sort((a, b) => b[1] - a[1]).map(([kind, count]) => `${kind} ${count}`).join(", ");
  return `Deferrals over an hour (one per request, as the REVIEW folds them): ${groups.size}${groups.size ? ` (${list})` : ""}`;
}

export function render(events, { turn, problems } = {}) {
  const bad = problemTurns(events);
  const inTurn = (event) => event.turnId === turn || event.turnId === `nous_turn:${turn}`;
  const shown = events.filter((event) => turn ? inTurn(event)
    : !problems || (event.turnId ? bad.has(event.turnId) : TROUBLE.has(event.step) || (event.step === "standing" && (event.result === "PAUSED" || event.result === "OFF"))));
  const ends = events.filter((event) => event.step === "turn.end");
  const calls = ends.map((event) => callCounts(event.tools));
  const sum = (values) => values.reduce((total, value) => total + value, 0);
  // Where Nous's acts were stopped and what its prompts did not show it: both read by hand twice on 30/11 before they were counted here.
  const tally = (names) => [...names.reduce((by, name) => by.set(name, (by.get(name) ?? 0) + 1), new Map())].sort((a, b) => b[1] - a[1]).map(([name, times]) => `${name} ${times}`).join(", ");
  const stopped = tally(events.filter((event) => event.step === "tool" && event.status !== "DONE").map((event) => `${event.name} ${event.status}`));
  const prompts = events.filter((event) => event.step === "turn.prompt");
  const leftOut = tally(prompts.flatMap((event) => (event.left ?? []).map((part) => String(part).replace(/ \d+$/, ""))));
  const statuses = [...new Set(ends.map((event) => event.status))].map((status) => `${ends.filter((event) => event.status === status).length} ${status}`).join(", ");
  return [...shown.map((event) => `${String(event.at).slice(11, 19)} ${describe(event)}`), "",
    `Summary: ${ends.length} turns ended${statuses ? ` (${statuses})` : ""}, ${bad.size} with a problem · ${sum(calls.map((count) => count.calls))} calls, ${sum(calls.map((count) => count.failed))} failed, `
    + `${sum(calls.map((count) => count.held))} held · items: ${sum(ends.map((event) => event.must ?? 0))} to move, ${sum(ends.map((event) => event.left?.length ?? 0))} without an act, `
    + `${sum(events.filter((event) => event.step === "items.held").map((event) => event.must?.length ?? 0))} held for another turn, `
    + `${sum(events.filter((event) => event.step === "items.left").map((event) => event.must?.length ?? 0))} given up · ${events.filter((event) => event.step === "wait").length} waits, ${events.filter((event) => event.step === "tick").length} standing ticks`,
    deferralReport(turn ? events.filter(inTurn) : events),
    ...(stopped ? [`Calls not done: ${stopped}`] : []),
    ...(leftOut ? [`Left out of the prompt, in how many of ${prompts.length} prompts (the prompt names the tool that reads each): ${leftOut}`] : [])].join("\n");
}

// Plan clipboard:ctLH0WLP19Wf A7+A8 (operator 30/11: «πως κραταει σωστο καψιμο tokens χωρις να κανει εργασιες πολλαπλες χωρις λογο»).
// A read moves nothing; any other done call is an act. A repeat is the same tool and arguments again within 10 minutes.
export const READ = /(?:read|reports|open_requests|board|world|status|inspect|list|search|recall|db_query|git|token_state|notifications|copilot_items|copilot_state|conversation|lessons|instances|marketing_stats|net_check|^space_(?:plans|goals|tasks|appointments|programs|ops_\w+|web_\w+|vault_list|nous_shared_files|nous_decisions|notes))$/;
export const REPEAT_MS = 10 * 60_000;

// Queue.md 3/12 REVIEW: {threadId, account} after {account, threadId} is the same call (Nous's own key ignores the order too, repeat-read.ts callKey).
const callKey = (event) => `${event.name}\u0000${JSON.stringify(event.args ?? null, (_key, value) => value && typeof value === "object" && !Array.isArray(value)
  ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : value)}`;

/** An answer up to this long costs about what Space's own "Unchanged since…" line does: sent again it is no waste. */
export const RESENT_MIN_CHARS = 300;
/**
 * Fed the tool steps in order: did this one send its reader (Nous or one helper) the same whole answer again within REPEAT_MS? The only
 * repeat a code change can save (22/12: 341 of 368 repeats the daily review queued had a new answer). A poll of running helpers (runId) is none.
 * Null: two clipped answers alike as far as logged.
 */
export function resentWhole() {
  const last = new Map();
  return (event) => {
    const key = `${event.helper ?? ""}\u0000${callKey(event)}`;
    const at = Date.parse(event.at);
    const before = last.get(key);
    last.set(key, { at, result: event.result });
    if (event.args?.runId || !(at - (before?.at ?? -Infinity) < REPEAT_MS) || typeof event.result !== "string" || event.result !== before.result || event.result.length <= RESENT_MIN_CHARS) return false;
    return /…\[\+\d+ chars\]$/.test(event.result) ? null : true;
  };
}
/** A read whose answer was new to its reader, or as short as an "Unchanged" line: no waste. An unknown one (null) stays a repeat. */
export const freshRead = (event, resent) => READ.test(event.name) && typeof event.result === "string" && resent === false;

// wasted: only the repeats Nous could have skipped, a call again in the same turn or one retried after a refusal; a new turn's first look,
// another pane opened, a poll of running helpers (runId) and a read with a new answer are not waste.
function repeatCounts(events, wasted = false, same = null) {
  const last = new Map();
  const repeats = new Map();
  const isResent = resentWhole();
  for (const event of events.filter((entry) => entry.step === "tool")) {
    const key = callKey(event);
    const resent = isResent(event);
    const at = Date.parse(event.at);
    const before = last.get(key);
    if (at - (before?.at ?? -Infinity) < REPEAT_MS && (!wasted || ((before.turnId === event.turnId || before.status === "REFUSED") && !event.args?.runId && !freshRead(event, resent)))) {
      repeats.set(event.name, (repeats.get(event.name) ?? 0) + 1);
      // Queue.md 3/12 REVIEW: a repeat that got the same answer read nothing new; a changed one was a needed re-check (a release status after its captain changed).
      // A clipped result (step-log.ts "…[+N chars]") hides its tail, so two clipped ones are never called the same (3/12 queue reads differed past 8,000 chars).
      if (same && (READ.test(event.name) || event.args?.op === "status") && typeof event.result === "string"
        && (event.result.startsWith("Unchanged:") || event.result.includes(" (your last read ") || (event.result === before.result && !/…\[\+\d+ chars\]$/.test(event.result)))) same.set(event.name, (same.get(event.name) ?? 0) + 1);
    }
    last.set(key, { at, turnId: event.turnId, status: event.status, result: event.result });
  }
  return repeats;
}

/** How costReport's total and waste lines begin; the daily review (rsi/step-log-review.ts) quotes those lines. */
export const WASTE_LINES = { cost: "Cost:", idle: "turns that moved nothing", resent: "same whole answer" };

/** Cost and waste: $ per hour, per turn reason and per model; calls per turn by model; the turns that moved nothing; repeated calls. */
export function costReport(events) {
  const money = (value) => `$${value.toFixed(2)}`;
  const ends = events.filter((event) => event.step === "turn.end");
  const acts = new Map();
  for (const event of events) if (event.step === "tool" && event.status === "DONE" && !READ.test(event.name)) acts.set(event.turnId, (acts.get(event.turnId) ?? 0) + 1);
  const group = (key, inOrder = false) => [...ends.reduce((by, end) => { const name = key(end); const entry = by.get(name) ?? { turns: 0, usd: 0, calls: 0 };
    entry.turns += 1; entry.usd += end.costUsd ?? 0; entry.calls += callCounts(end.tools).calls; return by.set(name, entry); }, new Map())]
    .sort((a, b) => inOrder ? a[0].localeCompare(b[0]) : b[1].usd - a[1].usd).map(([name, entry]) => `${name} ${entry.turns} turns ${money(entry.usd)} ${Math.round(entry.calls / entry.turns)} calls/turn`).join(" · ");
  const idle = ends.filter((end) => !acts.has(end.turnId));
  const same = new Map();
  const repeats = repeatCounts(events, false, same);
  const isResent = resentWhole();
  const resent = events.filter((event) => event.step === "tool" && isResent(event)).reduce((by, event) => by.set(event.name, (by.get(event.name) ?? 0) + 1), new Map());
  return [`${WASTE_LINES.cost} ${money(ends.reduce((sum, end) => sum + (end.costUsd ?? 0), 0))} in ${ends.length} turns`,
    `  by hour (UTC): ${group((end) => String(end.at).slice(11, 13), true)}`,
    `  by reason: ${group((end) => end.reason)}`,
    `  by model: ${group((end) => end.model ?? "unknown")}`,
    `  ${WASTE_LINES.idle} (only reads): ${idle.length} of ${ends.length}, ${money(idle.reduce((sum, end) => sum + (end.costUsd ?? 0), 0))}`,
    // A1: the newest tick of each hour with load, score and quotas (ticks written before A1 carry none).
    `  load · score · quotas by hour (UTC): ${[...events.filter((event) => event.step === "tick" && event.load).reduce((by, tick) => by.set(String(tick.at).slice(11, 13), tick), new Map())]
      .map(([hour, tick]) => `${hour} load ${tick.load.overall}%/${tick.load.target}% ${tick.load.level}${tick.load.quota ? ` (${tick.load.quota})` : ""}${tick.score ? ` score ${tick.score.points}` : ""}`
        + `${tick.spend ? ` spend ${tick.spend.mode}${tick.spend.noRoom?.length ? ` no room: ${tick.spend.noRoom.join(", ")}` : ""}` : ""}`).join(" · ") || "no tick carries them yet"}`,
    `  ${WASTE_LINES.resent} sent again within 10 min: ${[...resent].sort((a, b) => b[1] - a[1]).map(([name, times]) => `${name} ${times}`).join(", ") || "none"}`,
    `  same call again within 10 min: ${[...repeats].sort((a, b) => b[1] - a[1]).map(([name, times]) => `${name} ${times}${same.get(name) ? ` (${same.get(name)} same answer)` : ""}`).join(", ") || "none"}`].join("\n");
}

// Plan clipboard:ctLH0WLP19Wf A8 (operator 30/11 «να ειμαι σιγουρος οτι τα εχει ολα υπο ελεγχο»): each duty, OK when Nous acted on it that day.
const DUTIES = [["goals", /^space_goal/], ["tasks", /^space_task/], ["panes", /^space_(?:read_pane|pane_|send_to_pane|open_panes|close_pane|answer_pane|stop_pane|restart_pane)/],
  ["requests", /^space_(?:open_requests|nous_outcome|request_done|reply_now)$/], ["copilots", /^space_copilot_/], ["programs", /^space_(?:programs|mail_campaign|marketing_stats)/],
  ["load · score · quotas", /^space_(?:token_state|world)$/], ["models", /^space_set_pane_model$/], ["helpers", /^space_subagents$/]];

/** One line per duty: OK or MISSING, its calls (acts, reads, refused or failed) and what it touched. */
export function coverageReport(events) {
  const tools = events.filter((event) => event.step === "tool");
  const lines = DUTIES.map(([duty, pattern]) => {
    const calls = tools.filter((event) => pattern.test(event.name));
    const done = calls.filter((event) => event.status === "DONE");
    const acts = done.filter((event) => !READ.test(event.name)).length;
    const touched = new Set(done.flatMap((event) => [event.args?.goal, event.args?.id, event.args?.pane, event.args?.paneId].filter((value) => typeof value === "string")));
    const ticks = duty.startsWith("load") ? events.filter((event) => event.step === "tick" && event.load).length : 0;
    const ok = acts > 0 || (ticks > 0 && done.length > 0);
    return `  ${ok ? "OK     " : "MISSING"} ${duty}: ${acts} acts, ${done.length - acts} reads, ${calls.length - done.length} refused or failed`
      + `${touched.size ? `, ${touched.size} touched` : ""}${duty.startsWith("load") ? `, ${ticks} ticks saw them` : ""}`;
  });
  // B1's check: GOAL turns per goal (a goal taking most of them while another has none is starving the rest).
  const goalTurns = [...events.filter((event) => event.step === "turn.start" && event.reason === "GOAL" && event.goal)
    .reduce((by, event) => by.set(event.goal, (by.get(event.goal) ?? 0) + 1), new Map())].sort((a, b) => b[1] - a[1]);
  const duty = dutyChecks(events);
  return ["Coverage (a duty is OK once Nous acted on it today):", ...lines,
    `  GOAL turns per goal: ${goalTurns.map(([goal, turns]) => `${goal.replace(/^nous_goal:/, "").slice(0, 8)} ${turns}`).join(", ") || "none"}`, ...duty, ...roundChecks(events, duty)].join("\n");
}

// Plan clipboard:ctLH0WLP19Wf A2-A6: the duty steps of step-log-duties.ts and subagents.ts, each check GREEN or RED with its numbers.
// The named times a duty may stay without an act; "now" is the log's last step, so a past day reads as it ended.
export const FIRST_PROMPT_MS = 10 * 60_000;
const OWN_RUNNER_PANES = new Set(["browser", "mail", "jobs", "security", "monitoring", "marketing", "engineer", "freelance"]);
export const COPILOT_QUIET_MS = 4 * 3_600_000;
export const GOAL_QUIET_MS = 24 * 3_600_000;
/** A goal with a deadline within DATED_SOON_MS gets DATED_GOAL_QUIET_MS (the shortest time): 91e45be1 had no turn on its last day (30/11). */
export const DATED_GOAL_QUIET_MS = 6 * 3_600_000;
export const DATED_SOON_MS = 7 * 86_400_000;
/** More must-move items than this in an hour with no helper started, while the panes are full (or unknown), is red. */
export const HELPER_ITEMS = 10;
/** B2's pass: no request said to look finished stays open longer than this. */
export const FINISHED_OPEN_MS = 3_600_000;
/** A7: the same call repeated this often in a day (same turn or after a refusal) is red. */
export const WASTED_REPEATS = 20;

export function dutyChecks(events) {
  const at = (event) => Date.parse(event.at);
  const now = Math.max(...events.map(at).filter(Number.isFinite));
  const of = (step) => events.filter((event) => event.step === step);
  const mins = (ms) => `${Math.round(ms / 60_000)} min`;
  const hours = (ms) => `${(ms / 3_600_000).toFixed(1)} h`;
  const check = (red, name, text) => `  ${red ? "RED  " : "GREEN"} ${name}: ${text}`;
  const ticks = of("tick");
  const tickBefore = (time) => ticks.filter((tick) => at(tick) <= time).at(-1);

  // A2: open → first prompt (a send or a copilot brief naming the pane's id or label), panes never prompted, the wait before a close, models against pools with no room.
  const prompts = [...of("pane.prompted").filter((event) => event.status === "DONE").flatMap((event) => (event.panes ?? []).map((ref) => [String(ref), at(event)])),
    ...of("copilot").filter((event) => event.action === "brief" && event.status === "DONE" && event.pane).map((event) => [String(event.pane), at(event)])];
  // Browser and copilot panes start from their own runner (12/12: Mail Copilot Andy's run kickoff), never from a Nous send; their own checks watch them. A mixed open still counts.
  const ownRunner = (event) => Array.isArray(event.types) && event.types.length > 0 && event.types.every((type) => OWN_RUNNER_PANES.has(type?.type));
  const opened = of("pane.opened").filter((event) => event.status === "DONE" && !ownRunner(event)).flatMap((event) => (event.panes ?? []).map((pane) => ({ ...pane, at: at(event), by: event.by })));
  const bareId = (value) => String(value).replace(/^pane:/, "");
  const firstPrompt = opened.map((pane) => ({ pane, first: prompts.filter(([ref, time]) => time >= pane.at && ((pane.id && bareId(ref) === bareId(pane.id)) || (pane.label && (ref === pane.label || ref.endsWith(`/${pane.label}`) || pane.label.endsWith(`/${ref}`)))))
    .map(([, time]) => time).sort((a, b) => a - b)[0] }));
  const never = firstPrompt.filter(({ pane, first }) => first === undefined && now - pane.at >= FIRST_PROMPT_MS);
  const waits = firstPrompt.filter(({ first }) => first !== undefined).map(({ pane, first }) => first - pane.at);
  const idle = of("pane.closed").filter((event) => event.status === "DONE").flatMap((event) => Object.values(event.promptedMinAgo ?? {}).filter((value) => value !== null));
  const models = of("pane.model").filter((event) => event.status === "DONE");
  // A quota-reset notification clears that pool's noRoom from the prior tick until the next tick refreshes it (2/12: 2 quota-handover Codex switches 2 s after CODEX_QUOTA_RESET).
  const resets = of("line").flatMap((event) => { const pool = /^notification:([a-z]+)-quota-reset:/.exec(String(event.key ?? ""))?.[1]; return pool ? [{ pool, at: at(event) }] : []; });
  // Claude sends no reset notification: a pool the next tick shows with room recovered between ticks (3/12 17:00Z: 5 handovers onto Claude Max as it went 100% → 88%).
  const tickAfter = (time) => ticks.find((tick) => at(tick) > time);
  const noRoom = models.filter((event) => {
    const time = at(event), tick = tickBefore(time), next = tickAfter(time);
    return (tick?.spend?.noRoom ?? []).includes(event.pool) && !resets.some((reset) => reset.pool === event.pool && reset.at > at(tick) && reset.at <= time)
      && !(next?.spend && !(next.spend.noRoom ?? []).includes(event.pool));
  });
  const byOpener = [...opened.reduce((by, pane) => by.set(pane.by, (by.get(pane.by) ?? 0) + 1), new Map())].map(([who, count]) => `${who} ${count}`).join(", ");
  const lines = [check(never.length > 0, "panes opened → first prompt", `${opened.length} opened${byOpener ? ` (${byOpener})` : ""}, ${waits.length} prompted`
    + `${waits.length ? ` after at most ${mins(Math.max(...waits))}` : ""}, ${never.length} never prompted ${mins(FIRST_PROMPT_MS)} on${never.length ? `: ${never.map(({ pane }) => pane.label || pane.id).join(", ")}` : ""}`),
  check(false, "idle before close", `${of("pane.closed").filter((event) => event.status === "DONE").length} closes, since Space's last prompt: ${idle.length ? `at most ${Math.max(...idle)} min, median ${idle.sort((a, b) => a - b)[Math.floor(idle.length / 2)]} min` : "not known"}`),
  check(noRoom.length > 0, "models against pool room", `${models.length} set, ${of("pane.model").length - models.length} refused or failed, ${noRoom.length} on a pool with no room${noRoom.length ? `: ${noRoom.map((event) => `${event.modelId} (${event.pool})`).join(", ")}` : ""}`)];

  // A3: per hour, the most items a turn had to move against the helpers started and how full the panes were.
  const byHour = (list) => list.reduce((by, event) => by.set(String(event.at).slice(11, 13), [...(by.get(String(event.at).slice(11, 13)) ?? []), event]), new Map());
  // A turn's space_subagents call with tasks counts too: logs written before helpers.start (30/11) carry only that.
  const starts = byHour([...of("helpers.start"), ...of("tool").filter((event) => event.name === "space_subagents" && event.status === "DONE" && event.args?.tasks)]);
  const redHours = [...byHour(of("turn.start"))].map(([hour, turns]) => {
    const must = Math.max(...turns.map((turn) => turn.must?.length ?? 0));
    const panes = tickBefore(Math.max(...turns.map(at)))?.load?.parts?.panes;
    return { hour, must, panes, red: must > HELPER_ITEMS && !starts.has(hour) && (panes === undefined || panes === null || panes >= 90) };
  }).filter((entry) => entry.red);
  const ends = of("helper.end");
  lines.push(check(redHours.length > 0, "helpers when work piles up", `${of("helpers.start").length} runs, ${ends.length} helpers ended (${ends.filter((end) => end.status !== "DONE").length} not DONE), `
    + `${ends.reduce((sum, end) => sum + (end.calls ?? 0), 0)} calls${redHours.length ? `; no helper while over ${HELPER_ITEMS} items at ${redHours.map((entry) => `${entry.hour}h (${entry.must} items${entry.panes == null ? "" : `, panes ${entry.panes}%`})`).join(", ")}` : ""}`));

  // A4: each copilot's open items (the newest items read) and its last exchange: an answer naming it, a copilot review decision, or a brief, state or control on its pane.
  // Step log 20/12 (RED copilot MAIL): space_ask_operator COPILOT calls also count for logs written before step-log-duties emitted action:"decide".
  const copilot = [...of("copilot").filter((event) => event.status === "DONE"),
    ...of("tool").filter((event) => event.status === "DONE" && event.name === "space_ask_operator" && event.args?.action?.type === "COPILOT" && typeof event.args.action.copilot === "string")
      .map((event) => ({ at: event.at, action: "decide", copilot: event.args.action.copilot }))].sort((a, b) => at(a) - at(b));
  const lastItems = copilot.filter((event) => event.action === "items").at(-1);
  const paneKind = Object.assign({}, ...copilot.filter((event) => event.panes).map((event) => event.panes));
  const kinds = new Set([...Object.keys(lastItems?.open ?? {}), ...copilot.map((event) => event.copilot ?? paneKind[event.pane]).filter(Boolean)]);
  for (const kind of [...kinds].sort()) {
    const last = copilot.filter((event) => event.action !== "items" && (event.copilot ?? paneKind[event.pane]) === kind).at(-1);
    const open = lastItems?.open?.[kind] ?? 0;
    lines.push(check(open > 0 && (!last || now - at(last) > COPILOT_QUIET_MS), `copilot ${kind}`, `${open} open, last exchange ${last ? `${last.action} ${hours(now - at(last))} ago` : "none today"}`));
  }
  if (!kinds.size) lines.push(check(false, "copilots", "no copilot items read or exchange today"));

  // A5: each ACTIVE goal of the newest tick, by its oldest last act first (its last GOAL turn, a goal update, or a GOAL turn started for it).
  const goals = ticks.filter((tick) => tick.goals).at(-1)?.goals ?? [];
  const acts = [...of("goal").filter((event) => event.status === "DONE"), ...of("turn.start").filter((event) => event.reason === "GOAL")];
  const goalRows = goals.map((goal) => {
    const last = Math.max(Date.parse(goal.lastWorkedAt ?? "") || -Infinity, ...acts.filter((event) => event.goal === goal.id).map(at));
    const dated = goal.until && Date.parse(goal.until) - now <= DATED_SOON_MS;
    return { goal, last, quiet: dated ? DATED_GOAL_QUIET_MS : GOAL_QUIET_MS, dated };
  }).sort((a, b) => a.last - b.last);
  // A goal waiting on a date not yet come is quiet on purpose (30/11: 0247c6c0 and 9d03b8f1 waited on DATE 1/12 and 5/12).
  const waitsOn = (goal) => /until (\S+)/.exec(goal.waits ?? "")?.[1];
  for (const row of goalRows) lines.push(check(now - row.last > row.quiet && !(Date.parse(waitsOn(row.goal) ?? "") > now), `goal ${row.goal.id.replace(/^nous_goal:/, "").slice(0, 8)}`,
    `last act ${row.last === -Infinity ? "never" : `${hours(now - row.last)} ago`} (allowed ${hours(row.quiet)}${row.dated ? `, due ${String(row.goal.until).slice(0, 10)}` : ""})${row.goal.waits ? ` · waits ${row.goal.waits}` : ""}`));
  if (!goalRows.length) lines.push(check(false, "goals", "no tick carries the ACTIVE goals yet"));

  // A6: each program's last act and its next due act; a due date already past is overdue.
  const programs = of("program").filter((event) => event.status === "DONE").reduce((by, event) => by.set(`${event.page}/${event.program}`, event), new Map());
  for (const [key, last] of [...programs].sort()) {
    const due = Date.parse(last.due ?? "");
    lines.push(check(Number.isFinite(due) && due < now, `program ${key}`, `last ${last.action}${last.state ? ` ${last.state}` : ""} ${hours(now - at(last))} ago`
      + `${last.due ? `, next due ${String(last.due).slice(0, 10)}${Number.isFinite(due) && due < now ? " (OVERDUE)" : ""}` : ", no due act"}${last.next ? ` · next: ${last.next}` : ""}`));
  }
  if (!programs.size) lines.push(check(false, "programs", "no program act today"));
  // A6 also for the programs no turn touched today: the newest tick names those past their reply date or due to re-apply.
  const due = ticks.filter((tick) => tick.programsDue).at(-1)?.programsDue;
  if (due) lines.push(check(due.length > 0, "programs due (newest tick)", due.join(", ") || "none"));

  // A7: the same call again within REPEAT_MS in the same turn or after a refusal (a read: with the same whole answer), past WASTED_REPEATS times in the day.
  const wasted = [...repeatCounts(events, true)].sort((a, b) => b[1] - a[1]);
  lines.push(check(wasted.some(([, times]) => times >= WASTED_REPEATS), "repeated calls", wasted.map(([name, times]) => `${name} ${times}`).join(", ") || "none"));
  // B10: the score's worst parts at the newest tick, to read next to the RED duties.
  const worst = ticks.filter((tick) => tick.score?.worst?.length).at(-1)?.score.worst;
  if (worst) lines.push(check(false, "score's worst parts", worst.join(", ")));

  // B2: a request said to look finished is closed (space_request_done) within FINISHED_OPEN_MS of its first such line; kept PENDING longer is red.
  const finished = of("line").flatMap((event) => [.../\((nous_msg:[0-9a-f]{8})[0-9a-f]*\) looks finished:/.exec(event.line ?? "")?.slice(1) ?? []].map((id) => [id, at(event)]))
    .reduce((by, [id, time]) => by.set(id, { first: Math.min(by.get(id)?.first ?? time, time), lines: (by.get(id)?.lines ?? 0) + 1 }), new Map());
  const closed = new Set(of("tool").filter((event) => event.name === "space_request_done" && event.status === "DONE").flatMap((event) => JSON.stringify(event.args ?? {}).match(/nous_msg:[0-9a-f]{8}/g) ?? []));
  // Kept PENDING naming what it waits on (a pane, tickets, a release or a follow-up: 30/11, 9 of 13 such waited on an unpublished APK or a stable FAIL) is a wait, not a miss.
  const waiting = new Set([...of("tool").filter((event) => event.name === "space_nous_outcome" && event.status === "DONE").flatMap((event) => listArg(event.args?.requests)
    .filter((entry) => entry.outcome === "PENDING" && (entry.pane || entry.tickets?.length || entry.release)).flatMap((entry) => String(entry.id ?? "").match(/nous_msg:[0-9a-f]{8}/g) ?? [])),
    // A follow-up naming it (whole id or the 8 characters, as Nous writes them) holds it off the push lines until it fires (datedHolds, followups.ts).
    ...of("tool").filter((event) => event.name === "space_nous_followup" && event.status === "DONE").flatMap((event) => [...JSON.stringify(event.args ?? {}).matchAll(/\b(?:nous_msg:)?([0-9a-f]{8})/g)].map(([, id]) => `nous_msg:${id}`))]);
  const late = [...finished].filter(([id, entry]) => !closed.has(id) && now - entry.first > FINISHED_OPEN_MS);
  const stuck = late.filter(([id]) => !waiting.has(id));
  const list = (rows) => rows.map(([id, entry]) => `${id.slice(9, 17)} ${hours(now - entry.first)} (${entry.lines} lines)`).join(", ");
  lines.push(check(stuck.length > 0, "requests that look finished", `${finished.size} said to, ${[...finished.keys()].filter((id) => closed.has(id)).length} closed with a Done, `
    + `${late.length} open past ${hours(FINISHED_OPEN_MS)}: ${late.length - stuck.length} waiting on a named pane, ticket, release or follow-up${late.length - stuck.length ? ` (${list(late.filter(([id]) => waiting.has(id)))})` : ""}, `
    + `${stuck.length} with no named wait${stuck.length ? ` (${list(stuck)})` : ""}`));
  return ["Duty checks (RED = a duty without its act in its named time):", ...lines];
}

async function main() {
  const { values } = parseArgs({ options: { day: { type: "string" }, owner: { type: "string", default: "user:operator" }, root: { type: "string", default: DEFAULT_ROOT },
    turn: { type: "string" }, problems: { type: "boolean", default: false }, cost: { type: "boolean", default: false }, coverage: { type: "boolean", default: false },
    metrics: { type: "boolean", default: false }, days: { type: "string", default: "1" } } });
  const last = values.day ?? new Date().toISOString().slice(0, 10);
  if (values.metrics) {
    const days = Array.from({ length: Math.max(1, Number(values.days) || 1) }, (_, n) => new Date(Date.parse(last) - n * 86_400_000).toISOString().slice(0, 10)).reverse();
    for (const day of days) {
      const text = await readFile(join(values.root, encodeURIComponent(values.owner), `${day}.jsonl`), "utf8").catch(() => null);
      console.log(text === null ? `${day}: no step log` : metricsReport(day, parse(text)));
    }
    return;
  }
  const file = join(values.root, encodeURIComponent(values.owner), `${last}.jsonl`);
  const text = await readFile(file, "utf8").catch(() => null);
  if (text === null) { console.error(`No step log at ${file}: Nous wrote no step that UTC day, or this instance does not run Nous.`); process.exit(1); }
  const events = parse(text);
  console.log(`${file} (times UTC)\n${values.cost ? costReport(events) : values.coverage ? coverageReport(events) : render(events, values)}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
