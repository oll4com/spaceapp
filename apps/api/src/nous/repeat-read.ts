import type { NousToolOutcome } from "./tool-deps.js";

/** Tools that only read (their descriptions say so); an act repeated keeps its own answer. */
const READS = /^space_(?:queue_status|mail_read|git|pane_board|pane_reports|plan_read|files_list|files_read|appointments|read_pane|token_state|notifications|world|db_query|copilot_items|room_status|plans|goals|tasks)$/;
const UNCHANGED_READ = "Unchanged: the same answer as your same call earlier in this turn (nothing moved since). Act on it, or go on with other work, instead of reading it again.";

/**
 * Plan clipboard:ctLH0WLP19Wf B3 (30/11 stable: 50 reads in a turn answered word for word as the same call earlier in that turn, 255k
 * characters sent again): such a repeat gets one short line (the first answer stays in `calls`, so a third repeat still matches).
 */
export function sameReadAnswer(calls: readonly { key: string; outcome: NousToolOutcome }[] | undefined, name: string, key: string, outcome: NousToolOutcome): NousToolOutcome {
  return outcome.ok && READS.test(name) && outcome.result.length > UNCHANGED_READ.length && calls?.some((call) => call.key === key && call.outcome.result === outcome.result)
    ? { ...outcome, display: `${outcome.display} (unchanged)`, result: UNCHANGED_READ } : outcome;
}
