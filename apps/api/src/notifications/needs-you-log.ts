import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { SPACE_INSTALL_ROOT } from "@space/contracts";
import type { NousRepository } from "@space/db";

/**
 * Operator 7/12 («πλήρη καταγραφή για τα needs you… μέχρι να σου πω»): every Needs you card as stored at each change (raised, refreshed,
 * answered, dismissed, resolved: whole record, its text, link, payload with ask, answer and resolvedReason) and every Nous decision created
 * or answered, one JSON line each, to study and fix how cards are made.
 * shortcut: on until the operator says stop; then delete this file and its callers (notifications/service.ts publish, nous/wiring.ts, the visit bar's
 * BAR_* lines from notifications/routes.ts focus-log, operator 13/12).
 */
export const NEEDS_YOU_LOG = process.env.SPACE_NEEDS_YOU_LOG
  || (process.env.SPACE_INSTANCE === "dev" ? `${SPACE_INSTALL_ROOT}-dev/var/logs/needs-you-audit.jsonl` : `${SPACE_INSTALL_ROOT}/var/logs/needs-you-audit.jsonl`);

let ready: Promise<unknown> | null = null;
/** Appends one event; never throws (a lost line must not fail the card). Off under tests unless SPACE_NEEDS_YOU_LOG names a file. */
export function logNeedsYou(event: string, record: unknown, path: string | null = process.env.VITEST && !process.env.SPACE_NEEDS_YOU_LOG ? null : process.env.SPACE_NEEDS_YOU_LOG || NEEDS_YOU_LOG): Promise<void> {
  if (!path) return Promise.resolve();
  ready ??= mkdir(dirname(path), { recursive: true }).catch(() => null);
  return ready.then(() => appendFile(path, `${JSON.stringify({ at: new Date().toISOString(), event, record })}\n`, { mode: 0o640 })).catch(() => undefined);
}

/** Every Nous decision as created and as answered (approved, declined, answered, cancelled), whole. */
export function logDecisions(repository: Pick<NousRepository, "createDecision" | "answerDecision">): void {
  const create = repository.createDecision.bind(repository);
  const answer = repository.answerDecision.bind(repository);
  repository.createDecision = async (input) => { const decision = await create(input); void logNeedsYou("DECISION_CREATED", decision); return decision; };
  repository.answerDecision = async (owner, id, patch) => { const decision = await answer(owner, id, patch); if (decision) void logNeedsYou(`DECISION_${decision.status}`, decision); return decision; };
}
