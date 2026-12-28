import { spawn } from "./safe-child-process.js";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readActiveFreeOpenCodeModel } from "./opencode-free-model.js";
import { isolatedEnvironment, openCodeTitlePermission, resolveNativeOpenCodeRuntime } from "./task-title-opencode.js";

export interface AdvancedMissionModelSelection {
  providerId: string | null;
  modelId: string;
  reasoningEffort: string | null;
  providerName: string | null;
  modelName: string;
  tier: "CODEX" | "OPENCODE";
}

export interface ResolveAdvancedMissionModelOptions {
  codexLbBaseUrl?: string | null;
  codexLbKeyFile?: string | null;
  fetchImpl?: typeof fetch;
  openCodeStateFile?: string;
}

/** The service root of a Codex-compatible base URL, which is usually configured with its `/v1` suffix. */
export function codexServiceRoot(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "").replace(/\/v1$/, "");
}

export async function checkCodexSolAvailability(
  baseUrl?: string | null,
  fetchImpl: typeof fetch = fetch,
  apiKey?: string | null
): Promise<boolean> {
  if (!baseUrl) return false;
  try {
    // The pooled weekly quota needs the service's API key (codex-lb and Space Gateway alike).
    const url = `${codexServiceRoot(baseUrl)}/api/codex/weekly-remaining`;
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(2000), ...(apiKey ? { headers: { authorization: `Bearer ${apiKey}` } } : {}) });
    if (!response.ok) return false;
    const data = (await response.json()) as Record<string, unknown>;
    const remaining = typeof data.remaining_percent === "number" ? data.remaining_percent : 0;
    const activeAccounts = typeof data.active_accounts_count === "number" ? data.active_accounts_count : 0;
    return activeAccounts > 0 && remaining > 0;
  } catch {
    return false;
  }
}

export async function resolveAdvancedMissionModel(
  options: ResolveAdvancedMissionModelOptions = {}
): Promise<AdvancedMissionModelSelection> {
  // Tier 1: Check Codex OpenAI Sol access & remaining quota
  const apiKey = options.codexLbKeyFile ? await fs.readFile(options.codexLbKeyFile, "utf8").then((text) => text.trim() || null, () => null) : null;
  const hasCodex = await checkCodexSolAvailability(options.codexLbBaseUrl, options.fetchImpl, apiKey);
  if (hasCodex) {
    return {
      providerId: null,
      modelId: "gpt-5.6-sol",
      reasoningEffort: "high",
      providerName: null,
      modelName: "GPT-5.6 Sol",
      tier: "CODEX"
    };
  }

  // Operator rule 4/12 (space_memory:88f3f39e): no Gemini tier; it showed "Gemini 3.8 Flash" (retired) while OpenCode answered.
  // Tier 2: Fall back to daily selected free OpenCode model
  const freeModel = readActiveFreeOpenCodeModel(options.openCodeStateFile);
  return {
    providerId: "cli:opencode",
    modelId: freeModel,
    reasoningEffort: null,
    providerName: "OpenCode",
    modelName: freeModel,
    tier: "OPENCODE"
  };
}

/**
 * The Room Agent's tier, checked at most once a minute: the check calls the quota service, and dock polls and chat
 * turns would otherwise repeat it every few seconds.
 */
export function createCachedModelSelection(options: ResolveAdvancedMissionModelOptions, ttlMs = 60_000): () => Promise<AdvancedMissionModelSelection> {
  let cache: { expires: number; value: Promise<AdvancedMissionModelSelection> } | null = null;
  return () => {
    if (cache && cache.expires > Date.now()) return cache.value;
    const value = resolveAdvancedMissionModel(options);
    const entry = { expires: Date.now() + ttlMs, value };
    cache = entry;
    value.catch(() => { if (cache === entry) cache = null; });
    return value;
  };
}


/**
 * One answer from `opencode run` (text only). Null when it fails or does not answer in time.
 * The prompt can hold a pane's untrusted screen, so the run gets a throwaway home and every tool request is refused, as the title maker's does.
 */
export async function runOpenCodeText(modelId: string, prompt: string, timeoutMs: number, signal?: AbortSignal, command?: string): Promise<string | null> {
  // 22/12: the API's user has no `opencode` on its PATH, so the Room Agent answered nothing whenever Codex was spent.
  const binary = command ?? await resolveNativeOpenCodeRuntime();
  if (!binary || signal?.aborted) return null;
  const root = await fs.mkdtemp(join(tmpdir(), "space-opencode-text-"));
  const env = isolatedEnvironment(root, { snapshot: false, share: "disabled", instructions: [], plugin: [], mcp: {}, permission: openCodeTitlePermission,
    agent: { "space-text": { mode: "primary", prompt: "Answer with text only; never use tools.", permission: openCodeTitlePermission } } });
  // The title's 1500-token cap would cut a long answer.
  delete env.OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX;
  return new Promise<string | null>((resolve) => {
    let stdout = "";
    let settled = false;
    // --standalone: OpenCode 2 would otherwise start its per-user background service for the run.
    const child = spawn(binary, ["run", "--standalone", "--format", "json", "--model", modelId, "--agent", "space-text"], {
      cwd: root, env, stdio: ["pipe", "pipe", "ignore"]
    });
    child.stdin.on("error", () => { /* it exited before reading the prompt; "close" answers */ });
    child.stdin.end(prompt);
    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve(value);
    };
    const onAbort = () => { try { child.kill("SIGKILL"); } catch { /* already exited */ } finish(null); };
    const timer = setTimeout(onAbort, timeoutMs);
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
    child.on("error", () => finish(null));
    child.on("close", (code) => {
      if (code !== 0 && !stdout.trim()) return finish(null);
      finish(openCodeRunAnswer(stdout));
    });
  }).finally(() => fs.rm(root, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined));
}

/** The answer in `opencode run --format json` output. */
export function openCodeRunAnswer(stdout: string): string | null {
  let extracted = "";
  for (const line of stdout.split("\n")) {
    try {
      const parsed = JSON.parse(line.trim());
      if (parsed.type === "text" && typeof parsed.part?.text === "string") extracted += parsed.part.text;
    } catch { /* not a JSON event line */ }
  }
  // Only text events are an answer: an error event ({"type":"error",...}) must never reach the operator raw.
  return extracted.trim() || null;
}
