import { CREDIT_RUNWAY_GOAL_PERCENT, creditRunway, type NousProgram } from "@space/contracts";

const day = (value: string | null) => value?.slice(0, 10) ?? "none";
const num = (value: number | null) => (value === null ? "?" : value >= 100 ? Math.round(value).toLocaleString("en-US") : value.toFixed(2));

/** `space_programs runway` (operator 20/12): Nous's daily look at every approved credit, one line each, the trouble first (the Credits tab's reading). */
export function creditRunwayText(programs: NousProgram[], now = Date.now()): string {
  const lines = creditRunway(programs, now);
  if (!lines.length) return "No approved credit line with a total is in use.";
  return [`Goal: use at least ${CREDIT_RUNWAY_GOAL_PERCENT}% of each credit before it expires, without running out early. Pace = average since the start.`,
    ...lines.map((line) => {
      const unit = line.currency ?? "";
      const head = `${line.verdict} · ${line.programId} · ${line.what}: ${line.usedPercent === null ? "used ?" : `${line.usedPercent.toFixed(1)}% used`} of ${num(line.total)} ${unit}`;
      const pace = line.perDay === null ? "no usage reading" : `${num(line.perDay)} ${unit}/day, runs out ${line.runOutAt || !line.endAt ? day(line.runOutAt) : "after expiry"}`;
      const advice = line.verdict === "RUNS_OUT_EARLY" ? `; pause until ${day(line.pauseUntil)} or keep under ${num(line.targetPerDay)} ${unit}/day`
        : line.verdict === "UNDERUSED" ? `; spend up to ${num(line.targetPerDay)} ${unit}/day` : "";
      return `- ${head}; ${pace}; expires ${day(line.endAt)}${advice}${line.stale ? `; reading stale (${day(line.usageAt)})` : ""}`;
    })].join("\n");
}
