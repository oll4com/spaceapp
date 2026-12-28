/**
 * What a headless Nous turn prints (Claude's result format, also normalized by the other providers), read in the worker and, on a
 * public install, the CLI container's credential agent (plan clipboard:1NF6u6gcCwtj, operator decision 2026-10-27).
 */

/** What a streamed turn reports while it runs: a new assistant message began (the draft starts over), or more of its text. */
export type NousTurnEvent = { start: true } | { text: string };

/** The turn's own stops: its steps, its time, stopped by Space, or a route that never answered. */
export type NousTurnStopCode = "TURN_LIMIT" | "TURN_TIMEOUT" | "TURN_STOPPED" | "NO_REPLY";
/** Why a route failed a turn with no HTTP status to name (space-*-nous-turn.mjs): GATEWAY_UNREACHABLE when nothing answered at all. */
export type NousRunnerFailureCode = "GATEWAY_UNREACHABLE" | "CONNECTION_LOST" | "SIGN_IN_NEEDED" | "EMPTY_ANSWER" | "TOOL_REFUSED" | "CONTENT_BLOCKED" | "START_FAILED";

export interface NousTurnResult {
  text: string;
  isError: boolean;
  turns: number | null;
  /** Reported cost and token usage per model; null when the provider does not report them. */
  costUsd: number | null;
  tokens: Record<string, unknown> | null;
  /** Claude Code's session id: its transcript is <session id>.jsonl (step log turn.end `session`, 17/12 NOTHING_NEW diagnosis). */
  sessionId?: string | null;
  /** Why it failed, from the runner: a NousTurnStopCode, a NousRunnerFailureCode, Space Gateway's refusal code, or `http_<status>`; missing when the runner named none. */
  code?: string;
}

const MAX_USAGE_JSON_CHARS = 8_192;
/** The longest answer kept, and the longest stream-json line read. */
export const NOUS_TURN_MAX_OUTPUT_BYTES = 256 * 1024;
/** Φ2: the code of the error a turn ends with when its CLI was killed by a signal (a server restart); the API reads it, never the words. */
export const NOUS_CLI_KILLED = "CLI_KILLED";
// format: source-code
const RESULT_LINE_HEAD = /"type"\s*:\s*"result"/;
const OVERSIZED_RESULT = "Claude Code's answer exceeded the output limit.";

/** Claude Code's `--output-format json` result: the answer, whether it is an error, and how many turns it took. */
export function parseNousTurnOutput(stdout: string): NousTurnResult {
  const line = stdout.trim().split("\n").reverse().find((entry) => entry.trim().startsWith("{"));
  if (!line) throw new Error(stdout.trim().slice(0, 180) || "Claude Code gave no answer.");
  const parsed = JSON.parse(line) as { type?: unknown; provider?: unknown; result?: unknown; is_error?: unknown; num_turns?: unknown; subtype?: unknown; total_cost_usd?: unknown; modelUsage?: unknown; session_id?: unknown; code?: unknown;
    terminal_reason?: unknown; api_error?: unknown; api_error_status?: unknown };
  if (!parsed || parsed.type !== "result") throw new Error("The CLI stopped before returning a result.");
  const provider = ({ codex: "Codex", gemini: "Gemini", openrouter: "OpenRouter", deepseek: "DeepSeek", opencode: "OpenCode" } as Record<string, string>)[String(parsed.provider)] ?? "Claude Code";
  const text = typeof parsed.result === "string" ? parsed.result : "";
  const isError = parsed.is_error === true || (typeof parsed.subtype === "string" && parsed.subtype !== "success");
  const usage = parsed.modelUsage && typeof parsed.modelUsage === "object" && !Array.isArray(parsed.modelUsage) ? parsed.modelUsage as Record<string, unknown> : null;
  const code = !isError ? undefined : parsed.subtype === "error_max_turns" ? "TURN_LIMIT" : typeof parsed.code === "string" ? parsed.code
    : typeof parsed.api_error_status === "number" ? `http_${parsed.api_error_status}`
    : parsed.terminal_reason === "api_error" ? (parsed.api_error === "connection_failed" ? "GATEWAY_UNREACHABLE" : "CONNECTION_LOST") : undefined;
  return { text: text || (isError ? `${provider} stopped (${String(parsed.subtype ?? "error")}).` : ""), isError, turns: typeof parsed.num_turns === "number" ? parsed.num_turns : null,
    costUsd: typeof parsed.total_cost_usd === "number" && Number.isFinite(parsed.total_cost_usd) && parsed.total_cost_usd >= 0 ? parsed.total_cost_usd : null,
    tokens: usage && JSON.stringify(usage).length <= MAX_USAGE_JSON_CHARS ? usage : null, sessionId: typeof parsed.session_id === "string" ? parsed.session_id : null, ...(code ? { code } : {}) };
}

/**
 * One line of Claude Code's stream-json output (--include-partial-messages): the start of an assistant message, a text delta,
 * the final result record, or nothing of interest (thinking and tool-input deltas, tool results, unknown shapes). A shape this
 * reader does not know only costs the dock its draft: the result line is still parsed at the end.
 */
export function readNousStreamLine(line: string): NousTurnEvent | { result: true } | null {
  let parsed: { type?: unknown; event?: { type?: unknown; delta?: { type?: unknown; text?: unknown } } };
  try { parsed = JSON.parse(line) as typeof parsed; } catch { return null; }
  if (!parsed || typeof parsed !== "object") return null;
  if (parsed.type === "result") return { result: true };
  if (parsed.type !== "stream_event" || !parsed.event || typeof parsed.event !== "object") return null;
  if (parsed.event.type === "message_start") return { start: true };
  if (parsed.event.type === "content_block_delta" && parsed.event.delta?.type === "text_delta" && typeof parsed.event.delta.text === "string") return { text: parsed.event.delta.text };
  return null;
}

/**
 * Splits streamed stdout into lines for `takeLine`. A line longer than `maxLineChars` is dropped unread, not buffered: stream-json
 * echoes every tool result whole, and an image a tool returns (an attachment view, a look) is base64 that can pass the limit on its
 * own (2026-10-24: a 249 KB screenshot view failed every turn that opened it). Only an oversized result record is an error, because
 * the answer is in it. `push` and `end` return that error's message, else null.
 */
export function splitNousStreamLines(maxLineChars: number, takeLine: (line: string) => void): { push(chunk: string): string | null; end(): string | null } {
  let pending = "";
  let skippedHead: string | null = null;
  const dropped = (head: string) => (RESULT_LINE_HEAD.test(head) ? OVERSIZED_RESULT : null);
  return {
    push(chunk) {
      let rest = chunk;
      while (rest) {
        const newline = rest.indexOf("\n");
        if (skippedHead !== null) {
          if (newline < 0) return null;
          const head = skippedHead;
          skippedHead = null;
          rest = rest.slice(newline + 1);
          if (dropped(head)) return OVERSIZED_RESULT;
          continue;
        }
        if (newline < 0) {
          pending += rest;
          if (pending.length > maxLineChars) { skippedHead = pending.slice(0, 512); pending = ""; }
          return null;
        }
        const line = pending + rest.slice(0, newline);
        pending = "";
        rest = rest.slice(newline + 1);
        if (line.length > maxLineChars) { if (dropped(line.slice(0, 512))) return OVERSIZED_RESULT; continue; }
        takeLine(line);
      }
      return null;
    },
    end() {
      if (skippedHead !== null) { const head = skippedHead; skippedHead = null; return dropped(head); }
      if (pending) { const line = pending; pending = ""; takeLine(line); }
      return null;
    }
  };
}

/** The `{code, message}` line the launcher or the CLI VPN broker ends a failed run with, wherever it stands in stderr. */
function launcherFailure(stderr: string): Error | null {
  for (const line of stderr.split("\n")) {
    if (!line.trimStart().startsWith("{")) continue;
    try {
      const { code, message } = JSON.parse(line) as { code?: unknown; message?: unknown };
      if (typeof code === "string" && typeof message === "string") return Object.assign(new Error(message.slice(0, 300)), { code });
    } catch { /* not that line */ }
  }
  return null;
}

/**
 * Reads one turn's stdout as it arrives (`push` returns an error that ends the turn, else null) and gives its result once the
 * process ended (`finish` throws with the reason). Streamed, only the last JSON line (the result record) is kept.
 */
export function createNousTurnReader(stream: boolean, onEvent?: (event: NousTurnEvent) => void) {
  let stdout = "";
  let lastJsonLine: string | null = null;
  let answered = false;
  const lines = splitNousStreamLines(NOUS_TURN_MAX_OUTPUT_BYTES, (line) => {
    if (!line.trim()) return;
    const event = readNousStreamLine(line);
    if (event && "result" in event) { lastJsonLine = line; answered = true; }
    if (event && !("result" in event)) onEvent?.(event);
  });
  return {
    push(chunk: string): string | null {
      if (stream) return lines.push(chunk);
      stdout += chunk;
      return stdout.length > NOUS_TURN_MAX_OUTPUT_BYTES ? OVERSIZED_RESULT : null;
    },
    /** Streamed, the result record has arrived whole: the answer is final even while the process lingers (`finish(0, stderr)` then reads it). */
    answered: () => answered,
    finish(code: number | null, stderr: string, signal: string | null = null): NousTurnResult {
      const ended = stream ? lines.end() : null;
      if (ended) throw new Error(ended);
      // Streamed, the result record went through before the launcher's quota check: its message on stderr must still reach the API.
      const refused = code !== 0 ? launcherFailure(stderr) : null;
      if (refused) throw refused;
      let result: NousTurnResult | null = null;
      try { result = parseNousTurnOutput(stream ? lastJsonLine ?? "" : stdout); } catch { /* no result record: said below */ }
      // A completion printed before a crash/kill is not a successful turn.
      if (result && (code === 0 || result.isError)) return result;
      // sudo's own lines (its timestamp directory on a read-only /run) only follow the exit code, and stdout is never read: it is the
      // turn's own stream-json (12/11: a turn killed mid-stream by a host restart put a cut fragment of its tool input in the chat).
      const said = stderr.split("\n").map((value) => value.trim()).filter(Boolean);
      const line = said.find((value) => !value.startsWith("sudo:"));
      if (line) throw new Error(line.slice(0, 300));
      // The wrapper exits 128+n when Claude Code was killed by signal n.
      const killed = signal ?? ({ 137: "SIGKILL", 143: "SIGTERM" } as Record<number, string>)[code ?? -1];
      throw Object.assign(new Error(`The CLI ${killed ? `was stopped by ${killed} (likely a server restart)` : `exited with code ${code ?? "unknown"}`}${result ? "" : " before it returned a result"}.${!killed && said[0] ? ` ${said[0].slice(0, 300)}` : ""}`),
        killed ? { code: NOUS_CLI_KILLED } : {});
    }
  };
}
