import type { NousChange, NousLessonStat, NousNote } from "@space/db";
import { lineMetric, NOUS_CHANGE_WINDOW_MS, NOUS_PREDICTIONS_METRIC } from "./changes.js";
import type { NousEvalSplit } from "./eval-cases.js";

// Nous RSI in the daily review (plan clipboard:CCIzkVBIbPpG steps 5 and 12): what the ledger measured, said in the review's own lines.

/** A lesson nothing recalled for this long is paid for on no turn and read by no one: named for a merge or a delete. */
export const NOUS_LESSON_UNSHOWN_MS = 30 * 86_400_000;
const counts = (change: NousChange) => change.metric === NOUS_PREDICTIONS_METRIC
  ? `predictions missed: ${change.before?.count ?? "?"} of ${change.before?.turns ?? "?"} answered cards before, ${change.after?.count ?? "?"} of ${change.after?.turns ?? "?"} after`
  : `${change.metric}: ${change.before?.count ?? "?"} in ${change.before?.turns ?? "?"} turns before, ${change.after?.count ?? "?"} in ${change.after?.turns ?? "?"} after`;
/** A queue line's cause, as utilization.ts reads it: the text before "; evidence:". */
const causeOf = (change: NousChange) => change.kind === "LESSON" ? change.cause : `${change.ref}: ${change.cause.split("; evidence:")[0]!.trim()}`;

export interface RsiReviewInput {
  changes: NousChange[]; notes: NousNote[]; stats: NousLessonStat[];
  cases?: Record<string, Record<NousEvalSplit, number>>;
  now: number;
}

/** The "## Self-improvement, measured" lines; empty when nothing was ever measured (a fresh instance). */
export function renderRsiReview({ changes, notes, stats, cases, now }: RsiReviewInput): string[] {
  // format: id-prefix
  const lessons = notes.filter((note) => /^lessons(?:-|$)/.test(note.key));
  if (!changes.length && !lessons.length) return [];
  const recent = changes.filter((change) => change.measuredAt !== null && now - Date.parse(change.measuredAt) < NOUS_CHANGE_WINDOW_MS);
  const of = (kind: NousChange["kind"], verdict: NousChange["verdict"]) => recent.filter((change) => change.kind === kind && change.verdict === verdict);
  const line = (kind: NousChange["kind"], name: string) => `- ${name} measured in the last 7 days: ${of(kind, "KEPT").length} worked (KEPT), ${of(kind, "NO_EFFECT").length} moved nothing (NO_EFFECT), `
    + `${of(kind, "WORSE").length} made it worse (WORSE), ${of(kind, "UNMEASURED").length} named nothing countable (UNMEASURED); ${changes.filter((change) => change.kind === kind && change.verdict === null).length} still inside their week`;
  // The newest text of each lesson: an older text's verdict is about a lesson that no longer reads that way.
  const skills = notes.filter((note) => note.key.startsWith("skills-"));
  const current = new Set([...lessons, ...skills].map((note) => `${note.key}@${note.updatedAt}`));
  const worse = changes.filter((change) => change.kind === "LESSON" && change.verdict === "WORSE" && current.has(change.ref));
  const [worseSkills, worseLessons] = [worse.filter((change) => change.cause.startsWith("skills-")), worse.filter((change) => !change.cause.startsWith("skills-"))];
  const unmetered = lessons.filter((note) => !lineMetric(note.text));
  const shownAt = new Map(stats.map((stat) => [stat.key, Date.parse(stat.lastShownAt)]));
  const unshown = lessons.filter((note) => now - Date.parse(note.updatedAt) >= NOUS_LESSON_UNSHOWN_MS && now - (shownAt.get(note.key) ?? 0) >= NOUS_LESSON_UNSHOWN_MS).map((note) => note.key);
  // PROMPT rows are two things (plan steps 8 and 9): the gate's runs (`gate:`) and the texts that went live (`module:`).
  const gates = recent.filter((change) => change.ref.startsWith("gate:"));
  const modules = changes.filter((change) => change.ref.startsWith("module:"));
  return [line("CODE", "Fixes"), line("LESSON", "Lessons"),
    ...(unmetered.length ? [`- ${unmetered.length} of ${lessons.length} lessons name no tool and no metric: they are notes, never counted as improvements. A lesson about a call that goes wrong ends with metric:tool:<that tool>.`] : []),
    ...(gates.length ? [`- Prompt search: the gate judged ${gates.length} candidate text${gates.length === 1 ? "" : "s"} in the last 7 days and accepted ${gates.filter((change) => change.verdict === "KEPT").length} (each a replay of the validation and held-out cases, twice).`] : []),
    ...modules.map((change) => `- Prompt text ${change.ref}, live since ${change.deployedAt.slice(0, 10)}: ${change.verdict ?? "still inside its week"} on your live predictions${change.before ? ` (${counts(change)})` : ""}.`),
    ...of("CODE", "WORSE").map((change) => `  - WORSE ${causeOf(change)} (${counts(change)}): unless an OPEN line in nous/upgrades/queue.md already names ${change.ref} (Space appends one itself while the RSI standing order is on), append it there as OPEN again with those words.`),
    ...of("CODE", "NO_EFFECT").map((change) => `  - NO_EFFECT ${causeOf(change)} (${counts(change)}): if the cause still repeats above, queue it again with "the fix of ${change.ref} did not move the count" so the next pane tries another fix.`),
    ...(worseLessons.length ? [`- Lessons whose tool failed more after them: ${worseLessons.map((change) => `${change.cause} (${counts(change)})`).join("; ")}. Rewrite or delete each (space_lessons), unless the operator's own words set it.`] : []),
    ...(worseSkills.length ? [`- Skills whose tools failed more after them: ${worseSkills.map((change) => `${change.cause} (${counts(change)})`).join("; ")}. Read each, find the step that fails and save it corrected (space_skill_save, same name), or delete it.`] : []),
    ...(unshown.length ? [`- Lessons no turn recalled in 30 days (${unshown.length}): ${unshown.join(", ")}. Merge each into the lesson of its cause or delete it.`] : []),
    ...(cases ? [`- Evaluation set: ${Object.entries(cases).map(([kind, split]) => `${kind} ${split.TRAIN + split.VALIDATION + split.HELD_OUT} (train ${split.TRAIN}, validation ${split.VALIDATION}, held out ${split.HELD_OUT})`).join("; ")}`] : []),
    "- A verdict is a rate per turn over a week each side, two standard deviations apart: it shows clear cases only. Read it, never write one."];
}

/** Recalls counted where they happen: every lesson a recall returns was put before a turn. */
export const countLessonsShown = <T extends { recall(owner: string, text: string, notes?: NousNote[]): Promise<Array<{ key: string }>> }>(lessons: T, shown: (owner: string, keys: string[]) => Promise<void>): T => ({
  ...lessons,
  recall: async (owner: string, text: string, notes?: NousNote[]) => {
    const matches = await lessons.recall(owner, text, notes);
    if (matches.length) void shown(owner, matches.map((match) => match.key)).catch(() => undefined);
    return matches;
  }
});
export { countStepLog, stepLogReview } from "./step-log-review.js";
