import { isSubstantiveTaskRequest, taskRequestFingerprint, type TaskTopic } from "@space/contracts";

/** Operator 27/11: a title line whose prompt Nous sent shows the Nous icon (19/12: a copilot's, its own). Fingerprints of the prompts Space typed for them, by pane. */
// shortcut: in memory for a day (a line is written seconds after its prompt), so a prompt Space typed just before an API restart reads as the operator's; persist it if that shows up.
const NOUS_PROMPT_KEEP_MS = 24 * 60 * 60_000;
export type PromptSender = "NOUS" | NonNullable<TaskTopic["fromCopilot"]> | "AGENT";
const nousPrompts = new Map<string, Array<{ fingerprint: string; at: number; by: PromptSender }>>();
export function notePromptFrom(paneId: string, text: string, by: PromptSender = "NOUS", at = Date.now()): void {
  const fingerprint = taskRequestFingerprint(text);
  // A "yes" or "continue" never makes a title line; kept, it would mark any later line that contains it (review 28/11).
  if (!fingerprint || !isSubstantiveTaskRequest(text)) return;
  const kept = (nousPrompts.get(paneId) ?? []).filter((entry) => at - entry.at < NOUS_PROMPT_KEEP_MS);
  // Every prompt Space types is noted AGENT (noteSpaceWorkPrompt); Nous's or a copilot's, noted just before it, keeps its sender.
  if (by === "AGENT" && kept.some((entry) => entry.fingerprint === fingerprint && at - entry.at < 60_000)) return;
  nousPrompts.set(paneId, [...kept, { fingerprint, at, by }]);
}
/** The CLI may wrap a prompt (reminders, envelopes), so its request holds the text Nous sent, as whole words (fingerprints are space-separated). */
export function promptFrom(paneId: string, request: string, now = Date.now()): PromptSender | null {
  const fingerprint = taskRequestFingerprint(request);
  if (!fingerprint) return null;
  return (nousPrompts.get(paneId) ?? []).findLast((entry) => now - entry.at < NOUS_PROMPT_KEEP_MS && ` ${fingerprint} `.includes(` ${entry.fingerprint} `))?.by ?? null;
}
