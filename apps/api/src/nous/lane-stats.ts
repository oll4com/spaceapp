/** The Lanes tab's statistics (operator 19/12): each lane's turns, cost, time, reports and tools since a time, and its turns per bucket. */
import type { NousLaneStats, NousTurnFacts } from "@space/contracts";
import { NOUS_LANES } from "./lanes.js";
import { heldToolFailures } from "./tool-holds.js";

const SIZE = { hour: 3_600_000, day: 86_400_000 } as const;

const outputTokens = (tokens: NousTurnFacts["tokens"]): number =>
  Object.values(tokens ?? {}).reduce<number>((sum, usage) => sum + (Number((usage as { outputTokens?: unknown } | null)?.outputTokens) || 0), 0);

/** The most lane turns that ran at once: a sweep over their start and end times. */
function peak(turns: readonly NousTurnFacts[]): number {
  const edges = turns.flatMap((turn) => [[Date.parse(turn.startedAt), 1], [Date.parse(turn.endedAt), -1]] as const)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let now = 0, most = 0;
  for (const [, step] of edges) most = Math.max(most, now += step);
  return most;
}

export function laneStats(facts: readonly NousTurnFacts[], since: string, bucket: "hour" | "day", now: number): NousLaneStats {
  const from = Date.parse(since);
  const size = SIZE[bucket];
  const buckets = Math.max(1, Math.ceil((now - from) / size));
  const inRange = facts.filter((fact) => Date.parse(fact.startedAt) >= from);
  const laneTurns = inRange.filter((fact) => fact.reason === "LANE" && fact.laneId);
  return {
    since, bucket, buckets, nousTurns: inRange.length, peakConcurrent: peak(laneTurns),
    lanes: NOUS_LANES.map((lane) => {
      const turns = laneTurns.filter((fact) => fact.laneId === lane.id);
      const series = new Array<number>(buckets).fill(0);
      const tools = new Map<string, { name: string; calls: number; failed: number; held: number }>();
      for (const turn of turns) {
        series[Math.min(buckets - 1, Math.floor((Date.parse(turn.startedAt) - from) / size))]! += 1;
        for (const [name, use] of Object.entries(turn.tools)) {
          const row = tools.get(name) ?? { name, calls: 0, failed: 0, held: 0 };
          // A guard's refusal (Pane Watch, held questions) is counted as held, as in the Score, never as a failure.
          const held = heldToolFailures(name, use);
          row.calls += use.calls; row.failed += Math.max(0, use.failed - use.refused) - held; row.held += use.refused + held;
          tools.set(name, row);
        }
      }
      const seconds = turns.reduce((sum, turn) => sum + Math.max(0, Date.parse(turn.endedAt) - Date.parse(turn.startedAt)) / 1000, 0);
      return { id: lane.id, title: lane.title, turns: turns.length, failed: turns.filter((turn) => turn.status === "FAILED" || turn.status === "TIMEOUT").length,
        stopped: turns.filter((turn) => turn.status === "STOPPED").length,
        costUsd: turns.reduce((sum, turn) => sum + (turn.costUsd ?? 0), 0), outputTokens: turns.reduce((sum, turn) => sum + outputTokens(turn.tokens), 0),
        avgSeconds: turns.length ? seconds / turns.length : 0, reports: tools.get("space_lane_report")?.calls ?? 0,
        tools: [...tools.values()].sort((a, b) => b.calls - a.calls), series };
    })
  };
}
