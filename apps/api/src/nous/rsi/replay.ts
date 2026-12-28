import type { NousEvalCase } from "@space/db";
import { nousDecisionOptionIdSchema } from "@space/contracts";
import { cardTextMatched, decisionAnsweredOptionId, decisionOptionIdOf, type PredictionScore } from "../predictions.js";

// Nous RSI replay (plan clipboard:CCIzkVBIbPpG step 3, docs/agents/nous-rsi.md): a candidate text predicts the operator's answer to each
// PREDICT case and code scores it with production's own matchers. No model judges anything here.

/** One model call, no tools: the pane board's runner (headless Claude Code through the Gateway profile). */
export type ReplayRunner = (input: { model: string; prompt: string; traceId?: string }, signal: AbortSignal) => Promise<string>;
export interface ReplayCandidate { model: string; /** How to predict this operator: the text under test. */ instructions: string }
/** Per case, never one average: a search keeps the candidates that win different cases (GEPA's Pareto front). Null: the real answer says neither. */
export interface ReplayScore { source: string; prediction: string | null; matched: boolean | null }

/** Cards one prompt holds at most, so an answer stays a short list; every case is asked, a batch at a time. */
export const NOUS_REPLAY_BATCH = 20;
/**
 * The runner's own bound on one prompt (apps/worker/src/chess-cli-move.ts MAX_PROMPT_CHARS; a longer prompt is refused whole, found on
 * stable 28/11 with real cards of 1,350 characters on average): a batch is as many cards as fit under it.
 */
export const NOUS_REPLAY_PROMPT_CHARS = 12_000;
/** Model calls at once (each a headless CLI process). A run of some hundred calls outlasts one request: rsi/routes.ts joins it again. */
export const NOUS_REPLAY_PARALLEL = 3;

/** Whether the operator answered as `prediction` said, by the matcher the scorecard uses for that kind of card. */
export function scorePrediction(item: NousEvalCase, prediction: string | null): boolean | null {
  if (item.kind !== "PREDICT" || !prediction?.trim()) return null;
  const input = item.input as { form?: string; options?: string[]; recommendation?: string };
  const expected = item.expected as { status?: string; answer?: string | null };
  const options = input.options ?? [];
  // An answer id (Φ1.3 (3b)); cases stored before it hold "yes", "no" or an option's label, read only as those exact values.
  const id = nousDecisionOptionIdSchema.safeParse(prediction.trim()).data;
  if (input.form === "CARD") {
    const label = id?.startsWith("o") ? options[Number(id.slice(1))] : prediction;
    return typeof expected.answer === "string" && label ? cardTextMatched({ recommended: label, options }, expected.answer) : null;
  }
  // The case keeps no action, so approve is scored by the status the server stored, not by whether the card offered it.
  const predicted = id === "approve" || prediction === "yes" ? "approve" : decisionOptionIdOf({ options, action: null }, id ?? prediction);
  const chosen = expected.status === "APPROVED" ? "approve" : decisionAnsweredOptionId({ status: expected.status ?? "", answer: expected.answer ?? null, options, action: null });
  return predicted && chosen ? predicted === chosen : null;
}

/** What Nous predicted when each card was live: today's figure with no model call. A card it predicted nothing for is unscored. */
export const incumbentScores = (cases: NousEvalCase[]): ReplayScore[] => cases.map((item) => {
  const prediction = typeof item.expected.incumbent === "string" ? item.expected.incumbent : null;
  return { source: item.source, prediction, matched: scorePrediction(item, prediction) };
});

/** Misses of the live predictions among the cards answered in [from, to), for the ledger (rsi/changes.ts `predictions`). */
export function livePredictionMisses(cases: NousEvalCase[], from: number, to: number): { count: number; turns: number } {
  const rate = replayRate(incumbentScores(cases.filter((item) => { const at = Date.parse(item.occurredAt); return at >= from && at < to; })));
  return { count: rate.total - rate.matched, turns: rate.total };
}

export const replayRate = (scores: ReplayScore[]): PredictionScore => ({ matched: scores.filter((score) => score.matched === true).length, total: scores.filter((score) => score.matched !== null).length });

export function predictPrompt(instructions: string, cases: NousEvalCase[]): string {
  return [instructions.trim(), "",
    "Below are cards that were put to the operator, one JSON object a line. For each, predict the operator's answer before they give it.",
    "A prediction is one answer id: approve, decline, or o0, o1… for the card's options in order (o0 the first).",
    `Answer with one JSON array and nothing else: [{"n": 1, "prediction": "…"}, …], one entry per card.`, "",
    ...cases.map((item, index) => JSON.stringify({ n: index + 1, ...item.input }))].join("\n");
}

/** The cases in prompts the runner takes: each batch as many cards as fit with the text, at most NOUS_REPLAY_BATCH. */
export function replayBatches(instructions: string, cases: NousEvalCase[]): NousEvalCase[][] {
  const batches: NousEvalCase[][] = [];
  for (const item of cases) {
    const last = batches.at(-1);
    if (last && last.length < NOUS_REPLAY_BATCH && predictPrompt(instructions, [...last, item]).length <= NOUS_REPLAY_PROMPT_CHARS) last.push(item);
    else if (predictPrompt(instructions, [item]).length <= NOUS_REPLAY_PROMPT_CHARS) batches.push([item]);
    else throw new Error(`The text is too long: with it the card ${item.source} does not fit one prompt of ${NOUS_REPLAY_PROMPT_CHARS} characters. Shorten the text.`);
  }
  return batches;
}

/** The answer's JSON array, by card number; an entry that is not {n, prediction} is left out. */
export function parsePredictions(text: string, count: number): Map<number, string> {
  const found = new Map<number, string>();
  const [start, end] = [text.indexOf("["), text.lastIndexOf("]")];
  if (start < 0 || end <= start) return found;
  let items: unknown;
  try { items = JSON.parse(text.slice(start, end + 1)); } catch { return found; }
  for (const item of Array.isArray(items) ? items : []) {
    const { n, prediction } = (item ?? {}) as { n?: unknown; prediction?: unknown };
    if (typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= count && typeof prediction === "string" && prediction.trim() && !found.has(n)) found.set(n, prediction.trim());
  }
  return found;
}

/**
 * The candidate's prediction for every PREDICT case, scored. A card it gave no prediction for is a miss, so leaving the hard ones out
 * cannot raise a rate; a failed model call throws (the caller decides whether a run stands).
 */
export async function replayPredict(candidate: ReplayCandidate, cases: NousEvalCase[], run: ReplayRunner, signal: AbortSignal = new AbortController().signal): Promise<ReplayScore[]> {
  const asked = cases.filter((item) => item.kind === "PREDICT");
  const batches = replayBatches(candidate.instructions, asked);
  const scores: ReplayScore[] = [];
  for (let from = 0; from < batches.length; from += NOUS_REPLAY_PARALLEL) {
    const round = batches.slice(from, from + NOUS_REPLAY_PARALLEL);
    const answers = await Promise.all(round.map((batch) => run({ model: candidate.model, prompt: predictPrompt(candidate.instructions, batch) }, signal)));
    round.forEach((batch, at) => {
      const predictions = parsePredictions(answers[at]!, batch.length);
      batch.forEach((item, index) => {
        const prediction = predictions.get(index + 1) ?? null;
        scores.push({ source: item.source, prediction, matched: prediction === null ? false : scorePrediction(item, prediction) });
      });
    });
  }
  return scores;
}
