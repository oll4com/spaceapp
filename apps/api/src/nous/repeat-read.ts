import type { NousToolOutcome } from "./tool-deps.js";

/** Tools that only read (their descriptions say so); an act repeated keeps its own answer. */
// Queue.md 9/12 REVIEW (step log 9-10/12: open_requests, nous_decisions, copilot_state, ops views, conversation, mail_search sent again in full, 400k+ chars).
// format: id-prefix
const READS = /^space_(?:queue_status|mail_read|mail_search|mail_campaigns|git|pane_board|pane_reports|plan_read|files_list|files_read|appointments|read_pane|token_state|notifications|world|db_query|copilot_items|copilot_state|room_status|plans|goals|tasks|nous_decisions|conversation|tool_result|browser_tabs|web_read|vault_list|ops_\w+)$/;
/** Queue.md 3/12 REVIEW (space_programs read again in its turn word for word): the read actions of tools that also write. */
const readAction = (name: string, args: Record<string, unknown> | undefined) =>
  READS.test(name) || (name === "space_open_requests" && !args?.close && !args?.closeFile) || (name === "space_subagents" && !!args?.runId && !args.tasks)
  || (name === "space_programs" && (args?.action === "list" || args?.action === "read")) || (name === "space_release" && args?.op === "status");
/** Queue.md 3/12 REVIEW (turn a5b8827d: the same mail thread read as {threadId, account} after {account, threadId}, sent again in full): a call's key ignores argument order. */
export const callKey = (name: string, args: Record<string, unknown>) =>
  `${name} ${JSON.stringify(args, (_key, value: unknown) => value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : value)}`;
const UNCHANGED_READ = "Unchanged: the same answer as your same call earlier in this turn (nothing moved since). Act on it, or go on with other work, instead of reading it again.";

/**
 * Plan clipboard:ctLH0WLP19Wf B3 (30/11 stable: 50 reads in a turn answered word for word as the same call earlier in that turn, 255k
 * characters sent again): such a repeat gets one short line (the first answer stays in `calls`, so a third repeat still matches).
 */
export function sameReadAnswer(calls: readonly { key: string; outcome: NousToolOutcome }[] | undefined, name: string, key: string, outcome: NousToolOutcome,
  args?: Record<string, unknown>): NousToolOutcome {
  return outcome.ok && readAction(name, args) && outcome.result.length > UNCHANGED_READ.length && calls?.some((call) => call.key === key && call.outcome.result === outcome.result)
    ? { ...outcome, display: `${outcome.display} (unchanged)`, result: UNCHANGED_READ } : outcome;
}
