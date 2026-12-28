import { createHash } from "node:crypto";
import type { NousTurnFacts } from "@space/contracts";
import type { NousChange, NousChangeCounts, NousChangesRepository, NousChangeVerdict, NousNote } from "@space/db";
import { STEPLOG_METRIC } from "./step-log-review.js";

// Nous RSI change ledger (plan clipboard:CCIzkVBIbPpG step 1, docs/agents/nous-rsi.md): each shipped self-change is measured by code.

/** The window on each side of a change's deploy: the daily review's causes are counted over days, a week holds every weekday once. */
export const NOUS_CHANGE_WINDOW_MS = 7 * 86_400_000;
const TICKET = /\bq-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)-[0-9a-f]{4}\b/;

/**
 * What a queue line says must fall: its own `metric:<…>` field, else the tools it names before "; fix:" (the cause and its evidence).
 * shortcut: a line naming no tool has no metric and stays UNMEASURED, until the REVIEW orders write `metric:` on every line (plan step 10).
 */
export function lineMetric(line: string): string | null {
  const named = /\bmetric:(\S+?)[;.\]]?(?:\s|$)/.exec(line)?.[1];
  if (named) return named;
  const tools = [...new Set(line.split("; fix:")[0]!.match(/\bspace_[a-z0-9_]+\b/g) ?? [])];
  return tools.length ? tools.map((tool) => `tool:${tool}`).join(",") : null;
}

/**
 * queue.md's lines that say DONE and name a merge-queue ticket: one change per ticket, the first line that names it, measured by the first metric
 * any of its lines gives (queue 3/12 idle-panes: q-20261204-065856-81b2's second line held the metric, the row read UNMEASURED).
 * shortcut: the deploy time is the ticket id's submit time (UTC); dev deploys minutes later and stable at the next promote, which puts
 * a few hours of the old code in the "after" week (against the change, never for it). Read the promote's time if verdicts need the hours.
 */
export function queueChanges(text: string): Array<Pick<NousChange, "ref" | "cause" | "metric" | "deployedAt">> {
  const changes = new Map<string, Pick<NousChange, "ref" | "cause" | "metric" | "deployedAt">>();
  for (const line of text.split("\n")) {
    const ticket = /\bDONE\b/.test(line) ? TICKET.exec(line) : null;
    if (!ticket) continue;
    const [ref, year, month, day, hour, minute, second] = ticket;
    const known = changes.get(ref);
    if (known) known.metric ??= lineMetric(line);
    else changes.set(ref, { ref, cause: line.trim(), metric: lineMetric(line), deployedAt: `${year}-${month}-${day}T${hour}:${minute}:${second}.000Z` });
  }
  return [...changes.values()];
}

/**
 * Raw counts of a metric over the turns started in [from, to). `tool:<name>` is that tool's failed calls that were mistakes (failed minus
 * the gate's refusals); `tool:<name>~<text>` only its kept error texts holding <text> (no comma in it). Parts joined by a comma add up.
 * Null when the metric is not one this reads.
 */
export function countMetric(facts: NousTurnFacts[], metric: string, from: number, to: number): NousChangeCounts | null {
  const parts = metric.split(",").map((part) => /^tool:([a-z0-9_]+)(?:~(.+))?$/i.exec(part.trim()));
  if (parts.some((part) => !part)) return null;
  const turns = facts.filter((turn) => { const at = Date.parse(turn.startedAt); return at >= from && at < to; });
  let count = 0;
  for (const turn of turns) for (const part of parts) {
    const tool = turn.tools[part![1]!];
    if (!tool) continue;
    const text = part![2]?.toLowerCase();
    count += text ? (tool.errors ?? (tool.error ? [tool.error] : [])).filter((error) => error.toLowerCase().includes(text)).length : Math.max(tool.failed - tool.refused, 0);
  }
  return { count, turns: turns.length };
}

/**
 * Two counts as rates per turn (a busier week has more of everything): were the "after" week's share of the failures the same as its
 * share of the turns, how far off is it? Two standard deviations either way is a clear case; the rest is NO_EFFECT. A filter for clear
 * cases, not a proof: other changes shipped the same week.
 */
export function changeVerdict(before: NousChangeCounts, after: NousChangeCounts): NousChangeVerdict {
  if (!before.turns || !after.turns) return "UNMEASURED";
  const total = before.count + after.count, share = after.turns / (before.turns + after.turns);
  // z reaches -2 (KEPT) at best when the after week has none, +2 (WORSE) when the week before has none: below both, no count can judge
  // (28/11 metric:tool:space_set_pane_model 2 then 1 failures in ~3,300 turns a week read "did not lower it").
  const reachable = (side: number) => total * side / (1 - side) >= 4;
  if (!reachable(share) && !reachable(1 - share)) return "UNMEASURED";
  const z = (after.count - total * share) / Math.sqrt(total * share * (1 - share));
  return z <= -2 ? "KEPT" : z >= 2 ? "WORSE" : "NO_EFFECT";
}

/**
 * Whether a NO_EFFECT verdict says the fix did not lower its cause: only when the week before had enough mistakes that none after would
 * read KEPT (14/12 q-20261207-021232-019e: 1 before, 4 from other causes after, reopened as a fifth failed fix of space_ask_operator).
 */
export const couldReadKept = (before: NousChangeCounts, after: NousChangeCounts): boolean => {
  const share = after.turns / (before.turns + after.turns);
  return before.count * share / (1 - share) >= 4;
};
const notLoweredVerdict = (verdict: NousChangeVerdict, before: NousChangeCounts, after: NousChangeCounts): boolean =>
  verdict === "WORSE" || (verdict === "NO_EFFECT" && couldReadKept(before, after));

/**
 * A lesson is a change too (plan step 5): one row per text it ever had (`<key>@<when written>`), measured like a fix by the tools it
 * names. This replaces ACE's per-turn helpful/harmful marks: a lesson is recalled exactly when its tool is about to be used, so a
 * mark per turn would count the hard turns against it; the rate of that tool's mistakes before and after the lesson does not.
 * A user skill (`skills-<name>`, plan clipboard:lIJvTm_bz0ck step Δ7) is measured the same way, by the tools its steps name.
 * 22/12 (40 of a week's lessons UNMEASURED): a text with no metric is a note, not an improvement, and gets no row; review.ts counts it.
 */
export const lessonChanges = (notes: NousNote[]): Array<Pick<NousChange, "kind" | "ref" | "cause" | "metric" | "deployedAt">> =>
  // format: id-prefix
  notes.filter((note) => /^lessons(?:-|$)|^skills-/.test(note.key) && lineMetric(note.text)).map((note) => ({ kind: "LESSON" as const, ref: `${note.key}@${note.updatedAt}`, cause: note.key, metric: lineMetric(note.text), deployedAt: note.updatedAt }));

/** Plan step 9: a module text that runs is a change too, measured by the misses of Nous's own live predictions a week each side of it. */
export const NOUS_PREDICTIONS_METRIC = "predictions";
export const moduleChanges = (modules: Array<{ id: string; text: string }>, at: string): Array<Pick<NousChange, "kind" | "ref" | "cause" | "metric" | "deployedAt">> =>
  modules.filter((module) => module.text.trim()).map((module) => ({ kind: "PROMPT" as const, ref: `module:${module.id}@${createHash("sha256").update(module.text.trim()).digest("hex").slice(0, 12)}`,
    cause: module.text.trim(), metric: NOUS_PREDICTIONS_METRIC, deployedAt: at }));

/**
 * The queue line of a change that did not work, in the shape the hand-out reads ("- OPEN <day> …: <cause>; evidence: …; fix: …"), its
 * metric kept. `earlier` (plan step 11): fixes of the same metric that also did not lower it, so the next pane takes another road.
 * shortcut: one pane and one new fix at a time; several fixes of one cause shipped together cannot be measured apart by a week's count.
 */
export const worseLine = (row: NousChange, after: NousChangeCounts, day: string, verdict: NousChangeVerdict = "WORSE", earlier: NousChange[] = []): string => {
  const said = verdict === "WORSE" ? "made its cause worse" : "did not lower its cause";
  const head = row.kind === "PROMPT" ? `the module text ${row.ref} made Nous's live predictions worse`
    : earlier.length ? `${earlier.length + 1} fixes of one cause did not lower it (${[...earlier.map((item) => item.ref), row.ref].join(", ")}); the last ${said}` : `the fix of ${row.ref} ${said}`;
  const fix = row.kind === "PROMPT" ? "put the module's text before this one back in apps/api/src/nous/rsi/prompt-modules.ts (git log shows it; an empty text or one the gate passed ships through the dev queue)"
    : earlier.length ? `read what each of these changed and do not repeat any of them: find why the count stays (read the failing calls' error texts), then fix that cause or say in the line why code cannot`
      : `read what ${row.ref} changed and why the count rose, then revert it or fix the cause another way`;
  return `- OPEN ${day} RSI: ${head}; metric:${row.metric}; `
    + `evidence: ${row.before!.count} in ${row.before!.turns} turns the week before it, ${after.count} in ${after.turns} the week after (counted by Space, rsi/changes.ts); `
    + `fix: ${fix}. Its line: ${row.cause.replace(/\s+/g, " ")}`;
};

export interface NousChangesDeps {
  repository: NousChangesRepository;
  /** nous/upgrades/queue.md, "" when it cannot be read. */
  queueText(): Promise<string>;
  /** Whether a merge-queue ticket's change runs on the operator's instance. */
  onStable(ticketId: string): Promise<boolean>;
  turnFacts(owner: string, since: string): Promise<NousTurnFacts[]>;
  /** The owner's notes; the lessons among them are measured as LESSON changes. */
  notes?(owner: string): Promise<NousNote[]>;
  /** Appends one line to nous/upgrades/queue.md (plan step 10): a fix measured WORSE goes back to the panes by itself. */
  reopen?(line: string): Promise<void>;
  /** The prompt modules this process runs with (plan step 9). */
  modules?(): Array<{ id: string; text: string }>;
  /** Misses (`count`) of Nous's live predictions among the cards answered in [from, to) (`turns`). */
  predictions?(owner: string, from: number, to: number): Promise<NousChangeCounts>;
  /** A `steplog:` metric counted in Nous's step log (step-log-review.ts); null when it cannot be read. */
  stepLog?(owner: string, metric: string, from: number, to: number): Promise<NousChangeCounts | null>;
  now?: () => number;
}

export function createNousChanges(deps: NousChangesDeps) {
  const now = () => deps.now?.() ?? Date.now();
  return {
    /** Every DONE ticket that is live and every lesson text gets its row with the week before; every row whose week after has passed gets it and a verdict. */
    async tick(owner: string): Promise<void> {
      const rows = await deps.repository.list(owner);
      const known = new Set(rows.map((row) => `${row.kind}:${row.ref}`));
      const fresh: Array<ReturnType<typeof lessonChanges>[number]> = [];
      let queue = await deps.queueText();
      for (const change of queueChanges(queue)) if (!known.has(`CODE:${change.ref}`) && await deps.onStable(change.ref).catch(() => false)) fresh.push({ kind: "CODE", ...change });
      fresh.push(...lessonChanges(await deps.notes?.(owner).catch(() => []) ?? []).filter((change) => !known.has(`LESSON:${change.ref}`)));
      // A module text is live from the moment this process runs with it: its first tick is its deploy time.
      fresh.push(...moduleChanges(deps.predictions ? deps.modules?.() ?? [] : [], new Date(now()).toISOString()).filter((change) => !known.has(`PROMPT:${change.ref}`)));
      const due = rows.filter((row) => row.verdict === null && row.metric !== null && row.before !== null && Date.parse(row.deployedAt) + NOUS_CHANGE_WINDOW_MS <= now());
      if (!fresh.length && !due.length) return;
      const since = Math.min(...fresh.map((change) => Date.parse(change.deployedAt) - NOUS_CHANGE_WINDOW_MS), ...due.map((row) => Date.parse(row.deployedAt)));
      const facts = await deps.turnFacts(owner, new Date(since).toISOString());
      const count = async (metric: string, from: number, to: number) => metric === NOUS_PREDICTIONS_METRIC ? await deps.predictions?.(owner, from, to) ?? null
        : metric.startsWith(STEPLOG_METRIC) ? await deps.stepLog?.(owner, metric, from, to).catch(() => null) ?? null : countMetric(facts, metric, from, to);
      for (const change of fresh) {
        const at = Date.parse(change.deployedAt);
        const before = change.metric ? await count(change.metric, at - NOUS_CHANGE_WINDOW_MS, at) : null;
        const row: NousChange = { ownerUserId: owner, ...change, metric: before ? change.metric : null, before, after: null,
          verdict: before ? null : "UNMEASURED", measuredAt: before ? null : new Date(now()).toISOString() };
        if (await deps.repository.add(row) && before && at + NOUS_CHANGE_WINDOW_MS <= now()) due.push(row);
      }
      // Judged again from the stored counts: a verdict stored under an older rule (28/11 1 then 0 read NO_EFFECT) is no earlier failure.
      const failed = rows.filter((row) => row.kind === "CODE" && row.before && row.after && notLoweredVerdict(changeVerdict(row.before, row.after), row.before, row.after));
      for (const row of due) {
        const at = Date.parse(row.deployedAt);
        const after = await count(row.metric!, at, at + NOUS_CHANGE_WINDOW_MS);
        if (!after) continue;
        const verdict = changeVerdict(row.before!, after);
        await deps.repository.measured(owner, row.kind, row.ref, after, verdict, new Date(now()));
        // One NO_EFFECT is mostly small counts: the review names it and Nous judges (rsi/review.ts). WORSE, or a second fix of the same
        // metric that did not lower it, is the clear case (plan steps 10 and 11).
        // UNMEASURED (no turns on a side) is no evidence either way: 90 lines of "0 in 0 turns" went back to the panes on 28/11.
        const notLowered = row.kind === "CODE" && notLoweredVerdict(verdict, row.before!, after);
        const earlier = notLowered ? failed.filter((item) => item.metric === row.metric && item.ref !== row.ref) : [];
        if (notLowered) failed.push(row);
        // Once per ref and metric: a ledger that forgets its rows (in-memory, tests on the real paths) re-judged 4539 and appended it 115 times 8-10/12.
        const said = queue.split("\n").some((line) => line.includes(" RSI: ") && line.includes(row.ref) && line.includes(`metric:${row.metric}`));
        if (row.kind !== "LESSON" && (verdict === "WORSE" || earlier.length) && !said) {
          const line = worseLine(row, after, new Date(now()).toISOString().slice(0, 10), verdict, earlier);
          queue += `\n${line}\n`;
          await deps.reopen?.(line).catch(() => undefined);
        }
      }
    }
  };
}
