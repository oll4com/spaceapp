import { SPACE_INSTALL_ROOT } from "@space/contracts";
import type { NousPromptModule } from "./prompt-modules.js";

// Nous RSI weekly search (plan clipboard:CCIzkVBIbPpG steps 6 and 8, docs/agents/nous-rsi.md): Space hands one idle strong pane the
// search for a better module text. The pane reflects and proposes (GEPA's strong model); the API's replays are the cheap rollouts and
// its gate the only judge. No code here calls a model.

/**
 * The model the replays and the gate run on.
 * shortcut: a text is tuned on Sonnet while Nous may read it on a stronger model; the ledger's `module:` row then measures it on Nous's
 * live predictions and re-opens it when WORSE. Replay on Nous's own model if such rows turn out WORSE.
 */
export const NOUS_RSI_REPLAY_MODEL = "claude-sonnet-5-5";
/**
 * The gate cannot accept on fewer VALIDATION cases: a clear win needs four cases won and none lost (gate.ts `gateVerdict`), and
 * HELD_OUT needs one. Below this a search would only spend.
 */
export const NOUS_RSI_MIN_VALIDATION = 4;

/** ISO week of a time, UTC ("2026-W48"): a piece's key, so each module is searched once a week. */
export function isoWeek(at: number): string {
  const day = new Date(at);
  day.setUTCHours(0, 0, 0, 0);
  // The week's Thursday decides its year.
  day.setUTCDate(day.getUTCDate() + 3 - (day.getUTCDay() + 6) % 7);
  const first = Date.UTC(day.getUTCFullYear(), 0, 4);
  return `${day.getUTCFullYear()}-W${String(1 + Math.round((day.getTime() - first) / 604_800_000)).padStart(2, "0")}`;
}

export interface RsiPiecesInput {
  /** The owner's switch, a model runner on this instance, and the spend mode NORMAL. */
  enabled: boolean;
  modules: NousPromptModule[];
  /** PREDICT cases per split now. */
  cases: { TRAIN: number; VALIDATION: number; HELD_OUT: number };
  now: number;
}

/** One backlog piece a module a week, only where the gate could accept something. */
export function rsiPieces({ enabled, modules, cases, now }: RsiPiecesInput): Array<{ key: string; text: string }> {
  if (!enabled || !cases.TRAIN || cases.VALIDATION < NOUS_RSI_MIN_VALIDATION || !cases.HELD_OUT) return [];
  const admin = `node ${SPACE_INSTALL_ROOT}/scripts/space-admin-action.mjs`;
  return modules.map((module) => ({ key: `rsi:${module.id}:${isoWeek(now)}`, text: [
    `Weekly search for a better text of Nous's prompt module "${module.id}" (docs/agents/nous-rsi.md; read it first). You propose, Space judges: you never score a text yourself.`,
    `1. The current text is the module's "text" in apps/api/src/nous/rsi/prompt-modules.ts on origin/dev, or its "seed" while the text is empty. Save it to a scratch file.`,
    `2. Read where it fails: ${admin} rsi-replay <file> model=${NOUS_RSI_REPLAY_MODEL} split=TRAIN gives each TRAIN card, the prediction and the operator's real answer (${cases.TRAIN} cards).`,
    `3. Read all the misses together and look for what several share (the kind of card, the risk, the wording, the hour): write up to three candidate texts, each the current text with general rules about how this operator answers added, sharpened or removed. `
      + `No card ids, no copied answers, no rule that holds for one card; the operator's own standing rules stay as they are.`,
    `4. Score each: ${admin} rsi-replay <candidate-file> model=${NOUS_RSI_REPLAY_MODEL} split=VALIDATION answers right or wrong per case (${cases.VALIDATION} cases). `
      + `Keep every candidate that wins a case no other wins, merge their rules into one text and score that too. Up to three such rounds.`,
    `5. Judge the best one once: ${admin} rsi-gate <current-file> <candidate-file> model=${NOUS_RSI_REPLAY_MODEL}. The first verdict of a text stands.`,
    `6. Accepted: in your own worktree from dev change only that module's "text" in apps/api/src/nous/rsi/prompt-modules.ts to exactly the accepted text (one JSON line, nothing else in the ticket), `
      + `submit to the dev merge queue (it ships only the text the gate recorded) and report the ticket with space-progress done. `
      + `Not accepted: change nothing and report "no candidate beat the current text" with the gate's reason with space-progress done.`
  ].join("\n") }));
}
