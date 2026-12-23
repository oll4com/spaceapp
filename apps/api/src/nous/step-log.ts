import { appendFile, mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { redactSecretText } from "@space/runtime";

/**
 * Operator 30/11 («θέλω ένα πλήρη log ώστε να δούμε τι κάνει ο Nous σε κάθε βήμα και αν κάνει ό,τι πρέπει»): every step of Nous as one JSON
 * line in `<var>/nous-step-log/<owner>/<UTC day>.jsonl`; read it with `node scripts/space-nous-step-log.mjs`. Notes: docs/agents/nous-step-log.md.
 */
/** Class-B log: a day's file is removed after this many days. */
export const NOUS_STEP_LOG_DAYS = 30;
/** Technical bound on one text field of one step; the cut names how many characters it left out. */
export const NOUS_STEP_LOG_TEXT_CHARS = 8_000;

export type NousStepLog = (owner: string, step: string, details?: Record<string, unknown>) => void;
/** The service's log, for the duty steps written outside it (step-log-duties.ts, subagents.ts); a no-op until a service creates one (dev, tests). */
export let activeStepLog: NousStepLog = () => undefined;

const DAY_FILE = /^\d{4}-\d{2}-\d{2}\.jsonl$/;
/** A field named like a credential never reaches the file, whatever its text looks like. */
// format: secret-redaction
const SECRET_FIELD = /pass(word|wd|phrase)?$|secret|token|api[-_]?key|authorization|cookie|credential|^(otp|cvv|cvc|pin)$/i;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const safeText = (key: string, value: unknown) => {
  if (typeof value !== "string") return value;
  if (SECRET_FIELD.test(key)) return "[REDACTED]";
  const safe = redactSecretText(value);
  const text = safe.length > NOUS_STEP_LOG_TEXT_CHARS ? `${safe.slice(0, NOUS_STEP_LOG_TEXT_CHARS)}…[+${safe.length - NOUS_STEP_LOG_TEXT_CHARS} chars]` : safe;
  // A cut inside an emoji leaves half a surrogate pair, written as "\ud83c", and jq then refuses the whole day file (stable 12/12).
  return text.replace(LONE_SURROGATE, "\uFFFD");
};

export function createNousStepLog(deps: { root: string; warn?(error: unknown): void; now?: () => number }): NousStepLog {
  const now = deps.now ?? Date.now;
  const opened = new Map<string, string>();
  let tail: Promise<unknown> = Promise.resolve();

  async function append(owner: string, day: string, line: string) {
    const folder = join(deps.root, encodeURIComponent(owner));
    if (opened.get(owner) !== day) {
      await mkdir(folder, { recursive: true, mode: 0o750 });
      const oldest = `${new Date(now() - NOUS_STEP_LOG_DAYS * 86_400_000).toISOString().slice(0, 10)}.jsonl`;
      for (const name of await readdir(folder)) if (DAY_FILE.test(name) && name < oldest) await rm(join(folder, name), { force: true });
      opened.set(owner, day);
    }
    await appendFile(join(folder, `${day}.jsonl`), line, { mode: 0o640 });
  }

  // Written in call order by one writer; a step that cannot be written never fails the turn it describes.
  return activeStepLog = (owner, step, details = {}) => {
    try {
      const at = new Date(now()).toISOString();
      // space_vault_save takes a password and space_vault_key_save a key as arguments: a Vault call's arguments are never written.
      const kept = step === "tool" && String(details.name).startsWith("space_vault") ? { ...details, args: "[Vault call: its arguments are never logged]" } : details;
      const line = `${JSON.stringify({ at, step, ...kept }, safeText)}\n`;
      tail = tail.then(() => append(owner, at.slice(0, 10), line)).catch((error: unknown) => deps.warn?.(error));
    } catch (error) { deps.warn?.(error); }
  };
}
