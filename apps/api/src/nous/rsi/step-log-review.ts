import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { NousChangeCounts } from "@space/db";

/**
 * Operator 1/12 («να προσθεσεις σε αυτην την διαδικασια και το εργαλειο log του nous»): the daily upgrade round reads the step log the way the
 * hand-run rounds of 30/11–1/12 did (RED checks, waste), and a fix it queues is measured before/after by a step-log count (`metric:steplog:`).
 */
export const STEPLOG_METRIC = "steplog:";
const DAY_MS = 86_400_000;
// The reader the operator and the panes run by hand (scripts/space-nous-step-log.mjs), so the review shows the same checks.
const READER = new URL("../../../../../scripts/space-nous-step-log.mjs", import.meta.url).href;
type StepEvent = { at: string; step: string; turnId?: string; key?: string; name?: string; reason?: string; args?: unknown; result?: unknown; helper?: string };
type Reader = { parse(text: string): StepEvent[]; coverageReport(events: StepEvent[]): string; costReport(events: StepEvent[]): string; REPEAT_MS: number; WASTE_LINES: Record<string, string>; resentWhole(): (event: StepEvent) => boolean | null };
const dayFile = (root: string, owner: string, day: string) => join(root, encodeURIComponent(owner), `${day}.jsonl`);

/** The daily review's step-log lines: the RED checks and the waste of the last whole UTC day, as `--coverage` and `--cost` print them. */
export async function stepLogReview(root: string, owner: string, now: number): Promise<string[]> {
  const day = new Date(now - DAY_MS).toISOString().slice(0, 10);
  const text = await readFile(dayFile(root, owner, day), "utf8").catch(() => null);
  if (text === null) return [];
  const reader = await import(READER) as Reader;
  const events = reader.parse(text);
  const red = reader.coverageReport(events).split("\n").map((line) => line.trim()).filter((line) => /^(RED|MISSING)\b/.test(line));
  const waste = reader.costReport(events).split("\n").map((line) => line.trim()).filter((line) => Object.values(reader.WASTE_LINES).some((lead) => line.startsWith(lead)));
  return [`## Step log ${day} (UTC; node scripts/space-nous-step-log.mjs --coverage, --cost or --turn <id> --day ${day} reads it all)`,
    ...(red.length ? red : ["GREEN: every duty check"]).map((line) => `- ${line}`), ...waste.map((line) => `- ${line}`),
    "- Each RED check and each tool that sent the same whole answer again above that no OPEN or DONE line of nous/upgrades/queue.md already names is a cause for order 4, measured by the step log: "
    + "metric:steplog:<step>[:<key, tool or reason it starts with>] counts those steps per turn (steplog:line:copilot-round:MAIL, steplog:turn.start:STANDING, steplog:items.held), "
    + "metric:steplog:resent:<tool> the same whole answer again within 10 minutes (steplog:resent:space_files_read). Reads repeated with a new answer (--cost: same call again) are no cause."];
}

/**
 * A `steplog:` metric's count in [from, to) and the turns that ended there; null for a metric of another form.
 * Streamed a line at a time: a day's file is tens of MB and a window reads eight of them.
 */
export async function countStepLog(root: string, owner: string, metric: string, from: number, to: number): Promise<NousChangeCounts | null> {
  const parts = metric.split(",").map((part) => /^steplog:(repeat:|resent:)?([a-z.]+|space_[a-z0-9_]+)(?::(\S+))?$/i.exec(part.trim()));
  if (parts.some((part) => !part)) return null;
  const { REPEAT_MS, resentWhole } = await import(READER) as Reader;
  const isResent = parts.map(() => resentWhole());
  let count = 0, turns = 0;
  const last = new Map<string, number>();
  for (let day = Math.floor(from / DAY_MS) * DAY_MS; day < to; day += DAY_MS) {
    const input = createReadStream(dayFile(root, owner, new Date(day).toISOString().slice(0, 10)), "utf8");
    const opened = await new Promise<boolean>((resolve) => input.once("open", () => resolve(true)).once("error", () => resolve(false)));
    if (!opened) continue;
    for await (const line of createInterface({ input, crlfDelay: Infinity })) {
      // Only the steps a metric can count are parsed.
      if (!line.includes('"step":"turn.end"') && !parts.some((part) => line.includes(`"step":"${part![1] ? "tool" : part![2]}"`))) continue;
      let event: StepEvent;
      try { event = JSON.parse(line) as StepEvent; } catch { continue; }
      const at = Date.parse(event.at);
      if (!(at >= from && at < to)) continue;
      if (event.step === "turn.end") turns += 1;
      for (const [index, part] of parts.entries()) {
        if (part![1]) {
          if (event.step !== "tool" || event.name !== part![2]) continue;
          if (part![1] === "resent:") { if (isResent[index]!(event)) count += 1; continue; }
          const key = `${event.name}\u0000${JSON.stringify(event.args ?? null)}`;
          if (at - (last.get(key) ?? -Infinity) < REPEAT_MS) count += 1;
          last.set(key, at);
        } else if (event.step === part![2] && (!part![3] || String(event.key ?? event.name ?? event.reason ?? "").startsWith(part![3]))) count += 1;
      }
    }
  }
  return { count, turns };
}
