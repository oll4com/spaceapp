import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { childProcessEnv } from "@space/runtime";
import pinned from "./local-chat-models.json" with { type: "json" };

/**
 * SpaceApp Model on Space Gateway's `/pools/local/v1` (plan 20261203-spaceapp-model step 7): llama.cpp's llama-server (`--jinja`, OpenAI-compatible
 * with tool calls) on this host's CPU, started on the first request and then kept, like the local embeddings. The binary and the GGUF weights live
 * outside the repository in var/models (scripts/space-local-model-setup.mjs), pinned by revision and SHA-256 in local-chat-models.json: swapping
 * the model is changing its entry there.
 */
export interface LocalChatModel { repo: string; revision: string; file: { path: string; sha256: string } }
export const LOCAL_CHAT = pinned as { server: { build: string; url: string; sha256: string }; models: Record<string, LocalChatModel> };
export const LOCAL_CHAT_PORT = 18095;
/** Technical bound: the KV cache of a 16k window fits beside Postgres on the 7-11 GiB installs; a longer prompt is refused by llama-server itself. */
const CONTEXT_TOKENS = 16_384;
const THREADS = 4;
const READY_MS = 180_000;

const repoRoot = () => [new URL("../../../", import.meta.url), new URL("../../../../../", import.meta.url)].map((url) => fileURLToPath(url))
  .find((root) => existsSync(join(root, "packages/gateway/src/providers/local/local-chat-models.json"))) ?? process.cwd();

export class LocalChatUnavailable extends Error {}

export class LocalChatServer {
  private child: ChildProcess | null = null;
  private starting: Promise<string> | null = null;
  private serving: string | null = null;
  private readonly url: string;
  constructor(private readonly options: { modelsDir?: string; binary?: string; port?: number; fetchImpl?: typeof fetch } = {}) {
    this.url = `http://127.0.0.1:${options.port ?? LOCAL_CHAT_PORT}`;
    process.once("exit", () => void this.stop());
  }

  private dir() { return this.options.modelsDir ?? join(repoRoot(), "var/models"); }
  private weights(id: string) { const spec = LOCAL_CHAT.models[id]!; return join(this.dir(), id, spec.revision, spec.file.path); }
  /** The pinned models whose weights are on disk, in the file's order. */
  installed(): string[] { return Object.keys(LOCAL_CHAT.models).filter((id) => existsSync(this.weights(id))); }

  /** The base URL (`.../v1`) of a llama-server serving `model` (null: the first installed one), started when none answers for it. */
  async start(model: string | null): Promise<string> {
    const id = model ?? this.installed()[0];
    if (!id || !LOCAL_CHAT.models[id]) throw new LocalChatUnavailable(`Unknown local model ${model}.`);
    if (!existsSync(this.weights(id))) throw new LocalChatUnavailable(`The local model ${id} is not installed (node scripts/space-local-model-setup.mjs ${id}).`);
    while (this.starting) await this.starting.catch(() => undefined);
    if (this.serving === id && await this.answers(id)) return `${this.url}/v1`;
    // One model at a time: a 2B or 4B model next to another would not fit the small installs.
    await this.stop();
    this.starting = this.launch(id).finally(() => { this.starting = null; });
    return this.starting;
  }

  private async answers(id: string) {
    try {
      const response = await (this.options.fetchImpl ?? fetch)(`${this.url}/v1/models`, { signal: AbortSignal.timeout(2_000) });
      return response.ok && JSON.stringify(await response.json()).includes(`"${id}"`);
    } catch { return false; }
  }

  private async launch(id: string): Promise<string> {
    // A server a previous gateway worker left on the port with this model is used as it is.
    if (await this.answers(id)) { this.serving = id; return `${this.url}/v1`; }
    const binary = this.options.binary ?? join(this.dir(), "llama.cpp", `llama-${LOCAL_CHAT.server.build}`, "llama-server");
    if (!existsSync(binary)) throw new LocalChatUnavailable("llama-server is not installed (node scripts/space-local-model-setup.mjs).");
    // The gateway runs with the install root's .env; llama-server reads only its weights and the prompts (review F8).
    // --cache-ram 0: llama-server's default 8 GiB prompt cache would grow RAM by up to 8 GiB on 7-11 GiB installs.
    const child = spawn(binary, ["-m", this.weights(id), "--alias", id, "--jinja", "--host", "127.0.0.1", "--port", new URL(this.url).port,
      "-c", String(CONTEXT_TOKENS), "-t", String(THREADS), "--cache-ram", "0"], { env: childProcessEnv(), stdio: "ignore" });
    this.child = child;
    let exited = false;
    child.once("exit", () => { exited = true; if (this.child === child) { this.child = null; this.serving = null; } });
    child.once("error", () => { exited = true; });
    const until = Date.now() + READY_MS;
    while (!exited && Date.now() < until) {
      if (await this.answers(id)) { this.serving = id; return `${this.url}/v1`; }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    await this.stop();
    throw new LocalChatUnavailable(`The local model ${id} did not start.`);
  }

  /** Ends the server this worker started; resolves once it exited, so the next one can take the port. */
  stop(): Promise<void> {
    const child = this.child;
    this.child = null;
    this.serving = null;
    if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
    return new Promise((resolve) => { child.once("exit", () => resolve()); child.kill("SIGTERM"); });
  }
}

export const localChatServer = new LocalChatServer();
