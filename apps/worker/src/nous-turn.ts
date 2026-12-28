import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { createNousTurnReader, NOUS_PROMPT_MAX_CHARS, NOUS_SYSTEM_MAX_CHARS, type NousTurnEvent, type NousTurnResult, type NousTurnStopCode } from "@space/contracts";
import { CHESS_CLI_WORKSPACE } from "./chess-cli-move.js";
import { SPACE_INSTALL_ROOT } from "@space/contracts";

// The reader is shared with the public install's path (the CLI container's credential agent): one parser for both.
export { parseNousTurnOutput, readNousStreamLine, splitNousStreamLines, type NousTurnEvent, type NousTurnResult } from "@space/contracts";

/**
 * Nous, the mind of SpaceApp: one turn of the selected CLI provider whose
 * only tools are Nous's, served by the API over HTTP MCP with a token for that turn. It runs here, not in the API,
 * because CLI processes must never live in the space-api cgroup; the path is the chess moves' (sudo -> CLI broker ->
 * runtime namespace -> the provider wrapper as the operator), in the wrapper's agent-tools mode.
 */
export interface NousTurnInput {
  /** Omitted by older callers, which continue to use Claude Code. "opencode" runs Claude, Azure or free pools through the isolated runner. */
  provider?: "claude" | "codex" | "gemini" | "openai" | "openrouter" | "deepseek" | "opencode";
  model: string;
  effort: string;
  /** Claude Code account profile (not "main"), passed as SPACE_CLAUDE_ACCOUNT_PROFILE. */
  claudeProfile: string | null;
  system: string;
  prompt: string;
  mcpUrl: string;
  mcpToken: string;
  maxTurns: number;
  timeoutMs: number;
  /** Bash in the turn, without privilege gain (operator order 2026-10-24: the operator's Nous setting "Shell"). */
  shell: boolean;
  /** Claude Code's --fallback-model when the main model is overloaded or unavailable; null unless the operator chose one (off by default). */
  fallbackModel: string | null;
  /** A Gateway pool slug (e.g. "bedrock") when the turn runs through a pool endpoint instead of `/v1/messages`; null for the default Claude API key endpoint. */
  pool?: string | null;
  /** Stream the answer's text as it is written (stream-json with partial messages); the API shows it in the dock as a draft. */
  stream: boolean;
  /** Who runs it, tagged on its Space Gateway requests (x-space-project) so the request logs tell turns and helpers apart. */
  caller: "nous" | "nous-helper" | "nous-operator" | "agent-chat";
  /** The Nous turn (or helper) id, sent as x-space-turn-id so the gateway's request log ties each LLM call to its turn; a correlation id, never auth. */
  turnId?: string;
}

const BROKER = `${SPACE_INSTALL_ROOT}/bin/space-cli-vpn-broker`;
const PATH_ENV = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";
export const NOUS_TURN_MAX_BODY_BYTES = 640 * 1024;
const MAX_PROMPT_CHARS = NOUS_PROMPT_MAX_CHARS;
const MAX_SYSTEM_CHARS = NOUS_SYSTEM_MAX_CHARS;
const MAX_TIMEOUT_MS = 20 * 60_000;
/**
 * Daily Nous errors 15/11 (02:23Z TIMEOUT: answered at 02:10Z, a leftover child kept the CLI open to the 20-minute stop): once the result
 * record is in, the process gets this long to exit (the launcher's quota check still writes stderr after it), then is stopped and the answer kept.
 */
export const NOUS_ANSWERED_EXIT_MS = 15_000;
/**
 * Daily Nous errors 23/11 (07:29-07:49Z TIMEOUT, nous_turn:2ea87f2c, 0 tools, no tokens): CLI requests stopped reaching Space Gateway
 * and the turn waited 20 minutes for its first reply. A streamed Claude turn with no reply started (message_start) by then fails as
 * unavailable, which the route failover takes to the next route. Tool runs come after the first reply, so they never meet it.
 * 2 min, not 5 (28/11): Nous's slowest first token in 14 days of Gateway logs was 18 s (54,723 requests), and each stop cost 5 minutes.
 */
export const NOUS_FIRST_REPLY_MS = 2 * 60_000;
/**
 * Daily Nous errors 28/11 (01:56-02:16Z and 02:00-02:20Z TIMEOUTs, nous_turn:f1b2e3e2 / 11ea7767): after Claude's silence stop the turn failed over
 * to cli:codex, whose one request sat 14 min unanswered with no stop of its own. The key-pool runners (scripts/space-chat-, -gemini-, -opencode-nous-turn.mjs)
 * send message_start only after a whole non-streamed answer: the slowest in 14 days of Gateway logs was 175 s (Antigravity), none over 5 min (47,745 requests).
 */
export const NOUS_FIRST_ANSWER_MS = 5 * 60_000;
const MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/+-]{0,159}$/;
const EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
const CLAUDE_PROFILE_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MCP_URL_PATTERN = /^https?:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?\/api\/cli\/nous\/mcp$/;
const TOKEN_PATTERN = /^[A-Za-z0-9._-]{20,512}$/;
const TURN_ID_PATTERN = /^[A-Za-z0-9:._-]{1,120}$/;

/** `code` INVALID_PROMPT: the prompt or system prompt is over its bound, the turn's own fault on every route. */
export class NousTurnInputError extends Error { constructor(message: string, readonly code?: "INVALID_PROMPT") { super(message); } }

export function validateNousTurnInput(raw: unknown): NousTurnInput {
  const input = (raw ?? {}) as Partial<NousTurnInput>;
  const provider = input.provider ?? "claude";
  if (!["claude", "codex", "gemini", "openai", "openrouter", "deepseek", "opencode"].includes(provider)) throw new NousTurnInputError("Invalid Nous provider.");
  const text = (value: unknown, max: number, label: string, allowEmpty = false) => {
    if (typeof value !== "string" || (!allowEmpty && !value.trim()) || value.length > max) throw new NousTurnInputError(`Invalid ${label}.`, "INVALID_PROMPT");
    return value;
  };
  if (typeof input.model !== "string" || !MODEL_PATTERN.test(input.model)) throw new NousTurnInputError("Invalid model.");
  if (typeof input.effort !== "string" || !EFFORTS.includes(input.effort)) throw new NousTurnInputError("Invalid reasoning effort.");
  const claudeProfile = input.claudeProfile ?? null;
  if (claudeProfile !== null && (typeof claudeProfile !== "string" || !CLAUDE_PROFILE_PATTERN.test(claudeProfile))) throw new NousTurnInputError("Invalid Claude account profile.");
  const fallbackModel = input.fallbackModel ?? null;
  if (fallbackModel !== null && (typeof fallbackModel !== "string" || !MODEL_PATTERN.test(fallbackModel))) throw new NousTurnInputError("Invalid fallback model.");
  if (typeof input.mcpUrl !== "string" || !MCP_URL_PATTERN.test(input.mcpUrl)) throw new NousTurnInputError("Invalid Nous tool endpoint.");
  if (typeof input.mcpToken !== "string" || !TOKEN_PATTERN.test(input.mcpToken)) throw new NousTurnInputError("Invalid Nous tool token.");
  const maxTurns = Math.round(Number(input.maxTurns));
  if (!Number.isInteger(maxTurns) || maxTurns < 1 || maxTurns > 99) throw new NousTurnInputError("Invalid turn limit.");
  return {
    provider, model: input.model, effort: input.effort, claudeProfile, maxTurns,
    system: text(input.system, MAX_SYSTEM_CHARS, "system prompt", true),
    prompt: text(input.prompt, MAX_PROMPT_CHARS, "prompt"),
    mcpUrl: input.mcpUrl, mcpToken: input.mcpToken, shell: input.shell === true, fallbackModel, stream: input.stream === true,
    caller: input.caller === "nous-helper" || input.caller === "nous-operator" ? input.caller : "nous",
    ...(typeof input.turnId === "string" && TURN_ID_PATTERN.test(input.turnId) ? { turnId: input.turnId } : {}),
    ...(typeof input.pool === "string" && /^[a-z0-9-]{1,40}$/.test(input.pool) ? { pool: input.pool } : {}),
    timeoutMs: Math.max(10_000, Math.min(MAX_TIMEOUT_MS, Math.round(Number(input.timeoutMs)) || MAX_TIMEOUT_MS))
  };
}

const coded = (message: string, code: NousTurnStopCode) => Object.assign(new Error(message), { code });

export async function runNousTurn(input: NousTurnInput, signal: AbortSignal, onEvent?: (event: NousTurnEvent) => void): Promise<NousTurnResult> {
  signal.throwIfAborted();
  await mkdir(CHESS_CLI_WORKSPACE, { recursive: true, mode: 0o755 });
  return new Promise<NousTurnResult>((resolve, reject) => {
    // Key-pool providers run in the Codex wrapper's agent-tools mode, whose runner owns their chat tool loop.
    const runtime = input.provider === "gemini" ? "cli:gemini" : input.provider === "opencode" ? "cli:opencode" : !input.provider || input.provider === "claude" ? "cli:claude" : "cli:codex";
    const child = spawn("/usr/bin/sudo", ["-n", BROKER, "exec", runtime, "agent-tools"], {
      cwd: CHESS_CLI_WORKSPACE,
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        PATH: PATH_ENV, LANG: "C.UTF-8", SPACE_CLI_WORKSPACE: CHESS_CLI_WORKSPACE,
        SPACE_AGENT_CHAT_MODEL: input.model, SPACE_AGENT_CHAT_REASONING_EFFORT: input.effort,
        ...((!input.provider || input.provider === "claude") && input.claudeProfile && input.claudeProfile !== "main" ? { SPACE_CLAUDE_ACCOUNT_PROFILE: input.claudeProfile } : {})
      }
    });
    const claude = (input.provider ?? "claude") === "claude";
    const silentMs = claude ? NOUS_FIRST_REPLY_MS : NOUS_FIRST_ANSWER_MS;
    const firstReply = input.stream ? setTimeout(() => {
      stop();
      finish(coded(`${claude ? "Claude" : input.provider} sent no reply within ${silentMs / 60_000} minutes of the start: the route was unavailable.`, "NO_REPLY"));
    }, silentMs) : undefined;
    const reader = createNousTurnReader(input.stream, (event) => { clearTimeout(firstReply); onEvent?.(event); });
    let stderr = "";
    let settled = false;
    const finish = (error: Error | null, result?: NousTurnResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      clearTimeout(lingering);
      clearTimeout(firstReply);
      signal.removeEventListener("abort", onAbort);
      if (error) reject(error);
      else resolve(result!);
    };
    const stop = () => { try { child.kill("SIGTERM"); } catch { /* already gone */ } };
    const onAbort = () => { stop(); finish(coded("The turn was stopped.", "TURN_STOPPED")); };
    let lingering: ReturnType<typeof setTimeout> | undefined;
    const deadline = setTimeout(() => { stop(); finish(coded(`No answer within ${Math.round(input.timeoutMs / 60_000)} minutes.`, "TURN_TIMEOUT")); }, input.timeoutMs);
    signal.addEventListener("abort", onAbort, { once: true });
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      const error = reader.push(chunk);
      if (error) { stop(); finish(new Error(error)); }
      else if (!lingering && reader.answered()) lingering = setTimeout(() => {
        stop();
        try { finish(null, reader.finish(0, stderr)); } catch (failure) { finish(failure as Error); }
      }, NOUS_ANSWERED_EXIT_MS);
    });
    child.stderr.on("data", (chunk: string) => { if (stderr.length < 8_192) stderr += chunk.slice(0, 8_192 - stderr.length); });
    child.on("error", (error) => finish(error));
    child.on("close", (code, killedBy) => {
      try {
        finish(null, reader.finish(code, stderr, killedBy));
      } catch (error) {
        finish(error as Error);
      }
    });
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify({ provider: input.provider ?? "claude", model: input.model, effort: input.effort, timeoutMs: input.timeoutMs, prompt: input.prompt, system: input.system, mcpUrl: input.mcpUrl, mcpToken: input.mcpToken, maxTurns: input.maxTurns, shell: input.shell, caller: input.caller,
      ...(input.turnId ? { turnId: input.turnId } : {}),
      ...(input.fallbackModel ? { fallbackModel: input.fallbackModel } : {}), ...(input.pool ? { pool: input.pool } : {}), ...(input.stream ? { stream: true } : {}) }));
  });
}
