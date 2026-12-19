/** The Lanes tab's log (operator 19/12: «θέλω τα lanes να κρατανε πληρες αναλυτικο log»): every step of the lanes from Nous's step log, newest first. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { NousLaneId, NousLaneLogEvent, NousLaneLogPage } from "@space/contracts";
import { NOUS_LANE_IDS } from "@space/contracts";

// Technical bound on one page; `before` (the oldest time returned) reads the next, older page.
export const LANE_LOG_PAGE = 150;
const DAY_MS = 86_400_000;
const TURN_STEPS = new Set(["turn.start", "turn.prompt", "turn.route", "tool", "turn.end"]);
type Raw = Record<string, unknown> & { at: string; step: string; turnId?: string; lane?: string; reason?: string; status?: string; error?: unknown };
const isLane = (value: unknown): value is NousLaneId => NOUS_LANE_IDS.includes(value as NousLaneId);

/** A call that failed or was held, a turn that did not end DONE, a wait or a lane off: what the "Problems" filter keeps. */
const problem = (event: Raw) => event.step === "lane.wait" || event.step === "lane.off"
  || (event.step === "tool" && event.status !== "DONE") || (event.step === "turn.end" && (event.status !== "DONE" || Boolean(event.error)));

/** One UTC day's lane events, oldest first. A lane turn's own steps carry no lane: its turn.start, turn.end and report name it. */
function dayEvents(text: string): NousLaneLogEvent[] {
  const rows = text.split("\n").flatMap((line) => { try { return line ? [JSON.parse(line) as Raw] : []; } catch { return []; } });
  const turns = new Map<string, NousLaneId | null>();
  for (const row of rows) if (row.turnId && ((row.step === "turn.start" || row.step === "turn.end") && row.reason === "LANE" || row.step === "lane.report"))
    turns.set(row.turnId, isLane(row.lane) ? row.lane : turns.get(row.turnId) ?? null);
  return rows.flatMap((row) => {
    const own = row.step.startsWith("lane.") || (TURN_STEPS.has(row.step) && row.turnId !== undefined && turns.has(row.turnId));
    if (!own) return [];
    const { at, step, turnId, lane, ...fields } = row;
    return [{ at, step, lane: isLane(lane) ? lane : turnId ? turns.get(turnId) ?? null : null, turnId: turnId ?? null, problem: problem(row), fields }];
  });
}

/** Lane events between `since` and `before` (exclusive), newest first, one page; a page never splits a time it ends on. */
export async function readLaneLog(root: string, owner: string, query: { since: string; before?: string; lane?: NousLaneId; problems?: boolean }): Promise<NousLaneLogPage> {
  const from = Date.parse(query.since), to = query.before ? Date.parse(query.before) : Date.now() + 1;
  const events: NousLaneLogEvent[] = [];
  for (let day = Math.floor((to - 1) / DAY_MS) * DAY_MS; day >= Math.floor(from / DAY_MS) * DAY_MS; day -= DAY_MS) {
    const text = await readFile(join(root, encodeURIComponent(owner), `${new Date(day).toISOString().slice(0, 10)}.jsonl`), "utf8").catch(() => "");
    const kept = dayEvents(text).filter((event) => { const at = Date.parse(event.at); return at >= from && at < to && (!query.lane || event.lane === query.lane) && (!query.problems || event.problem); });
    events.push(...kept.reverse());
    if (events.length > LANE_LOG_PAGE) break;
  }
  if (events.length <= LANE_LOG_PAGE) return { events, before: null };
  let end = LANE_LOG_PAGE;
  while (end < events.length && events[end]!.at === events[end - 1]!.at) end += 1;
  return { events: events.slice(0, end), before: events[end - 1]!.at };
}
