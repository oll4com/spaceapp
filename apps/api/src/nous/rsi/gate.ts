import { createHash } from "node:crypto";
import type { NousEvalCase, NousEvalCasesRepository } from "@space/db";
import type { PredictionScore } from "../predictions.js";
import { evalSplit } from "./eval-cases.js";
import { replayPredict, replayRate, type ReplayCandidate, type ReplayRunner, type ReplayScore } from "./replay.js";

// Nous RSI gate (plan clipboard:CCIzkVBIbPpG step 4, docs/agents/nous-rsi.md): the only judge of a candidate text. It runs in the API,
// reads the labels no pane can read, and gives back as little as each split allows: TRAIN everything (a reflection reads its misses),
// VALIDATION right or wrong per case (a search needs the per-case front), HELD_OUT one pass or fail.

export interface NousGatePairs { wins: number; losses: number }
/** On the same cases: where the candidate was right and the current text wrong, and the reverse. Ties say nothing. */
export function pairedScores(current: ReplayScore[], candidate: ReplayScore[]): NousGatePairs {
  const was = new Map(current.map((score) => [score.source, score.matched]));
  let wins = 0, losses = 0;
  for (const score of candidate) {
    const before = was.get(score.source);
    if (before === false && score.matched === true) wins += 1;
    if (before === true && score.matched === false) losses += 1;
  }
  return { wins, losses };
}

/**
 * Accepted when the candidate clearly beats the current text on VALIDATION (wins over losses by two standard deviations of a coin
 * toss on the cases they differ on, the ledger's own bar) and is also ahead on HELD_OUT: a text that learned the VALIDATION cards by
 * heart wins there and gains nothing on cards it never met. Two replays of one text differ by noise alone: their wins and losses
 * are near equal, so the same text never passes against itself.
 */
export function gateVerdict(validation: NousGatePairs, heldOut: NousGatePairs): { accepted: boolean; reason: string } {
  const differ = validation.wins + validation.losses;
  if (!differ || validation.wins - validation.losses < 2 * Math.sqrt(differ)) {
    return { accepted: false, reason: `Not clearly better on VALIDATION: ${validation.wins} cases won, ${validation.losses} lost against the current text.` };
  }
  if (heldOut.wins <= heldOut.losses) return { accepted: false, reason: "Better on VALIDATION but not ahead of the current text on HELD_OUT: it fits the cases it was tuned on." };
  return { accepted: true, reason: `Better on VALIDATION (${validation.wins} won, ${validation.losses} lost) and ahead on HELD_OUT.` };
}

export interface NousGateResult {
  accepted: boolean; reason: string; asOf: string;
  validation: { current: PredictionScore; candidate: PredictionScore } & NousGatePairs;
  /** One fact about HELD_OUT and its size: nothing a search could climb. */
  heldOut: { passed: boolean; cases: number };
}
export interface NousGateDeps {
  cases: Pick<NousEvalCasesRepository, "list">;
  /** Null on an instance with no model runner (dev): the gate then answers that it cannot judge. */
  run: ReplayRunner | null;
  /**
   * Keeps every judged text's hash and result (plan step 8): the merge queue ships a candidate only when the API itself recorded its pass,
   * and the review counts the runs. The first verdict of a text stands: judging it again until noise passes it changes nothing.
   */
  record?(owner: string, hash: string, result: NousGateResult): Promise<void>;
  now?: () => number;
}
export class NousGateUnavailable extends Error {}
/** What the queue and the API both compute of a module's text (scripts/space-queue.mjs `rsiUnpassedModules`). */
export const candidateHash = (text: string): string => createHash("sha256").update(text.trim()).digest("hex");

export function createNousGate(deps: NousGateDeps) {
  const runner = () => { if (!deps.run) throw new NousGateUnavailable("This instance has no model runner for a replay."); return deps.run; };
  const split = async (owner: string, asOf: string) => evalSplit(await deps.cases.list(owner, "PREDICT"), asOf);
  const asOfNow = () => new Date(deps.now?.() ?? Date.now()).toISOString();
  return {
    /** A candidate on TRAIN (each case's card, its prediction, the operator's real answer) or on VALIDATION (right or wrong per case only). */
    async replay(owner: string, candidate: ReplayCandidate, on: "TRAIN" | "VALIDATION", signal?: AbortSignal) {
      const run = runner();
      const cases = (await split(owner, asOfNow()))[on];
      const scores = await replayPredict(candidate, cases, run, signal);
      const byId = new Map<string, NousEvalCase>(cases.map((item) => [item.source, item]));
      return { split: on, rate: replayRate(scores), cases: scores.map((score) => on === "TRAIN"
        ? { ...score, input: byId.get(score.source)!.input, answer: byId.get(score.source)!.expected.answer ?? null, status: byId.get(score.source)!.expected.status ?? null }
        : { source: score.source, matched: score.matched }) };
    },
    /** The current text and the candidate over the same VALIDATION and HELD_OUT cases, by the same model. */
    async judge(owner: string, input: { current: string; candidate: string; model: string }, signal?: AbortSignal): Promise<NousGateResult> {
      const run = runner();
      const asOf = asOfNow();
      const { VALIDATION, HELD_OUT } = await split(owner, asOf);
      const all = [...VALIDATION, ...HELD_OUT];
      const [current, candidate] = [await replayPredict({ model: input.model, instructions: input.current }, all, run, signal),
        await replayPredict({ model: input.model, instructions: input.candidate }, all, run, signal)];
      const held = new Set(HELD_OUT.map((item) => item.source));
      const part = (scores: ReplayScore[], heldOut: boolean) => scores.filter((score) => held.has(score.source) === heldOut);
      const validation = pairedScores(part(current, false), part(candidate, false));
      const heldOut = pairedScores(part(current, true), part(candidate, true));
      const verdict = gateVerdict(validation, heldOut);
      const result = { ...verdict, asOf, validation: { current: replayRate(part(current, false)), candidate: replayRate(part(candidate, false)), ...validation },
        heldOut: { passed: heldOut.wins > heldOut.losses, cases: HELD_OUT.length } };
      await deps.record?.(owner, candidateHash(input.candidate), result);
      return result;
    }
  };
}
