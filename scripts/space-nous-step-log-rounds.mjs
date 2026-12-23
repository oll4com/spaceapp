// Plan clipboard:ctLH0WLP19Wf B3, B5, B10, B11, B12: the reader's checks of the fixes, after the duty checks (space-nous-step-log.mjs --coverage).
// Each named number is what a check allows.
import { freshRead, READ, resentWhole } from "./space-nous-step-log.mjs";

/** B5: a fallback provider's own calls per turn (helpers' calls apart) may be at most this many times Claude's, over at least FALLBACK_MIN_TURNS turns. */
export const FALLBACK_CALLS_RATIO = 2;
export const FALLBACK_MIN_TURNS = 3;
/** B11: CLI panes open and not working at an hour's newest tick. */
export const IDLE_PANES_MAX = 3;
/** B3: the same read with the same arguments and the same whole answer again within 10 minutes, per tool and hour. */
export const REPEATS_PER_HOUR = 4;
export const REPEAT_WATCHED = ["space_queue_status", "space_pane_board", "space_world"];
const REPEAT_MS = 10 * 60_000;
/** B12: the share of the day's cost spent by turns that moved nothing (only reads). */
export const IDLE_COST_SHARE = 0.1;
/** B10: each score part and the checks that show its cause (a part named here with no check line has none in the step log). */
export const SCORE_CHECKS = {
  Goals: ["goal "], "Open requests": ["requests that look finished"], "Idle open panes": ["idle panes"], "Open panes": ["idle panes", "panes opened"],
  Utilization: ["helpers when work piles up", "idle panes"], "Lost tokens": ["models against pool room"], "Big projects": ["program", "copilot"], Marketing: ["program marketing"]
};

export function roundChecks(events, dutyLines = []) {
  const of = (step) => events.filter((event) => event.step === step);
  const check = (red, name, text) => `  ${red ? "RED  " : "GREEN"} ${name}: ${text}`;
  const hour = (event) => String(event.at).slice(11, 13);
  const lines = [];

  // B5: own calls per turn by provider.
  const ends = of("turn.end");
  const provider = new Map(ends.map((end) => [end.turnId, String(end.model ?? "unknown").split(":")[0]]));
  // A failover turn's earlier attempts ran on other routes: only calls from its last route start are the ended model's (3/12: 39 Codex + 43 Gemini calls counted as Gemini's).
  const lastRoute = of("turn.route").reduce((by, route) => by.set(route.turnId, route.at), new Map());
  const own = of("tool").filter((event) => !event.helper && !(event.at < (lastRoute.get(event.turnId) ?? ""))).reduce((by, event) => by.set(event.turnId, (by.get(event.turnId) ?? 0) + 1), new Map());
  const perTurn = [...ends.reduce((by, end) => { const name = provider.get(end.turnId); const entry = by.get(name) ?? { turns: 0, calls: 0 };
    entry.turns += 1; entry.calls += own.get(end.turnId) ?? 0; return by.set(name, entry); }, new Map())].map(([name, entry]) => ({ name, ...entry, mean: entry.calls / entry.turns }));
  const claude = perTurn.find((entry) => entry.name === "claude");
  const heavy = claude ? perTurn.filter((entry) => entry.name !== "claude" && entry.turns >= FALLBACK_MIN_TURNS && entry.mean > FALLBACK_CALLS_RATIO * claude.mean) : [];
  lines.push(check(heavy.length > 0, "fallback turns", perTurn.length ? `own calls per turn ${perTurn.map((entry) => `${entry.name} ${entry.mean.toFixed(1)} (${entry.turns} turns)`).join(", ")}`
    + `; allowed ${FALLBACK_CALLS_RATIO}× Claude's${claude ? ` = ${(FALLBACK_CALLS_RATIO * claude.mean).toFixed(1)}` : " (no Claude turn)"}` : "no turn ended"));

  // B11: idle CLI panes at each hour's newest tick ("W of N working").
  const idleHours = [...of("tick").filter((tick) => tick.load?.panes).reduce((by, tick) => by.set(hour(tick), tick), new Map())].map(([at, tick]) => {
    const [, working, open] = /(\d+) of (\d+) working/.exec(tick.load.panes) ?? [];
    return { at, idle: working === undefined ? null : Number(open) - Number(working), names: tick.idlePanes };
  }).filter((entry) => entry.idle !== null);
  const over = idleHours.filter((entry) => entry.idle > IDLE_PANES_MAX);
  // Operator 13/12: a tick names its idle panes (standing-orders.ts idlePanes); each shows the over hours it sat idle in.
  const named = new Map();
  for (const entry of over) for (const name of entry.names ?? []) named.set(name, [...(named.get(name) ?? []), `${entry.at}h`]);
  lines.push(check(over.length > 0, "idle panes", idleHours.length ? `not working at each hour's last tick: ${idleHours.map((entry) => `${entry.at}h ${entry.idle}`).join(", ")}; allowed ${IDLE_PANES_MAX}`
    + (named.size ? ` · idle then: ${[...named].map(([name, hours]) => `${name} ${hours.join(" ")}`).join(", ")}` : "") : "no tick carries the panes yet"));

  // B3: repeats of the watched reads per hour.
  const last = new Map();
  const repeats = new Map();
  const isResent = resentWhole();
  for (const event of of("tool").filter((entry) => REPEAT_WATCHED.includes(entry.name))) {
    const key = `${event.name}\u0000${JSON.stringify(event.args ?? null)}`;
    const at = Date.parse(event.at);
    const resent = isResent(event);
    if (at - (last.get(key) ?? -Infinity) < REPEAT_MS && !freshRead(event, resent)) repeats.set(`${event.name} ${hour(event)}h`, (repeats.get(`${event.name} ${hour(event)}h`) ?? 0) + 1);
    last.set(key, at);
  }
  const busy = [...repeats].filter(([, count]) => count > REPEATS_PER_HOUR);
  lines.push(check(busy.length > 0, "repeated reads", `${[...repeats.values()].reduce((sum, count) => sum + count, 0)} repeats of ${REPEAT_WATCHED.join(", ")} within 10 min; `
    + `allowed ${REPEATS_PER_HOUR} per tool an hour${busy.length ? `; over at ${busy.map(([key, count]) => `${key} ${count}`).join(", ")}` : ""}`));

  // B12: the cost of turns that moved nothing.
  const acted = new Set(of("tool").filter((event) => event.status === "DONE" && !READ.test(event.name)).map((event) => event.turnId));
  const total = ends.reduce((sum, end) => sum + (end.costUsd ?? 0), 0);
  const idleCost = ends.filter((end) => !acted.has(end.turnId)).reduce((sum, end) => sum + (end.costUsd ?? 0), 0);
  lines.push(check(total > 0 && idleCost / total > IDLE_COST_SHARE, "turns that moved nothing", `${ends.filter((end) => !acted.has(end.turnId)).length} of ${ends.length} turns, `
    + `$${idleCost.toFixed(2)} of $${total.toFixed(2)} (${total ? Math.round(100 * idleCost / total) : 0}%); allowed ${Math.round(100 * IDLE_COST_SHARE)}%`));

  // B10: the newest tick's worst score parts, each beside its checks: GREEN when one of them is RED (the cause shows), RED when none shows it.
  const all = [...dutyLines, ...lines];
  const scored = of("tick").filter((tick) => tick.score?.worst).at(-1)?.score;
  for (const part of scored?.worst ?? []) {
    const name = String(part).replace(/\s+[-+]?\d+$/, "");
    // The score's window (7 d) counts more than one day's acts: name what it counts beside the verdict (queue 3/12 REVIEW).
    const counts = scored.why?.[name] ? ` · the score counts: ${scored.why[name]}` : "";
    const named = (SCORE_CHECKS[name] ?? []).flatMap((prefix) => all.filter((line) => line.slice(8).startsWith(prefix)));
    const red = named.filter((line) => line.startsWith("  RED"));
    lines.push(check(red.length === 0, `score ${part}`, !SCORE_CHECKS[name] ? "no step-log check shows this part: read it in space_nous_score"
      : red.length ? `shown by ${red.length} red check${red.length === 1 ? "" : "s"} (${red.map((line) => line.slice(8, line.indexOf(":"))).join(", ")})` : `its checks are green (${named.length}): the score and the step log disagree`) + counts);
  }
  return lines;
}
