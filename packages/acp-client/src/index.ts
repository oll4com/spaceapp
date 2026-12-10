import { spawn } from "node:child_process";
import { isAbsolute } from "node:path";
import type { Readable, Writable } from "node:stream";

/** Agent Client Protocol (https://agentclientprotocol.com) client side: newline-delimited JSON-RPC 2.0 over an agent's stdio. */
export const ACP_PROTOCOL_VERSION = 1;

export type AcpPermissionOptionKind = "allow_once" | "allow_always" | "reject_once" | "reject_always";

export interface AcpPermissionOption {
  optionId: string;
  name: string;
  kind: AcpPermissionOptionKind;
}

export interface AcpPermissionRequest {
  sessionId: string;
  toolCall: { toolCallId: string; title?: string; kind?: string; [key: string]: unknown };
  options: AcpPermissionOption[];
}

export type AcpPermissionOutcome = { outcome: "selected"; optionId: string } | { outcome: "cancelled" };

export interface AcpSessionUpdate {
  sessionUpdate: string;
  [key: string]: unknown;
}

export interface AcpClientHandlers {
  onUpdate?: (sessionId: string, update: AcpSessionUpdate) => void;
  /** Absent handler fails closed: the agent's reject option is chosen. */
  onPermission?: (request: AcpPermissionRequest) => Promise<AcpPermissionOutcome>;
}

export class AcpRpcError extends Error {
  constructor(readonly code: number, message: string, readonly data?: unknown) {
    super(message);
    this.name = "AcpRpcError";
  }
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

export function rejectPermissionOutcome(options: AcpPermissionOption[]): AcpPermissionOutcome {
  const reject = options.find((option) => option.kind === "reject_once") ?? options.find((option) => option.kind === "reject_always");
  return reject ? { outcome: "selected", optionId: reject.optionId } : { outcome: "cancelled" };
}

/** The owner calls close() when the agent process ends, so pending requests carry its exit reason. */
export class AcpClient {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private buffer = "";
  private closedError: Error | null = null;

  constructor(
    input: Readable,
    private readonly output: Writable,
    private readonly handlers: AcpClientHandlers = {}
  ) {
    input.setEncoding("utf8");
    input.on("data", (chunk: string) => this.receive(chunk));
    output.on("error", (error: Error) => this.close(error));
  }

  request(method: string, params: unknown): Promise<unknown> {
    if (this.closedError) return Promise.reject(this.closedError);
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }

  notify(method: string, params: unknown): void {
    if (!this.closedError) this.send({ jsonrpc: "2.0", method, params });
  }

  async initialize(clientInfo: { name: string; version: string }): Promise<{ protocolVersion: number; [key: string]: unknown }> {
    const result = (await this.request("initialize", {
      protocolVersion: ACP_PROTOCOL_VERSION,
      // Space gives ACP agents no file or terminal access through the client; they use their own sandbox.
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo
    })) as { protocolVersion?: unknown };
    if (result?.protocolVersion !== ACP_PROTOCOL_VERSION) {
      throw new AcpRpcError(-32600, `ACP agent speaks protocol version ${String(result?.protocolVersion)}, Space speaks ${ACP_PROTOCOL_VERSION}.`);
    }
    return result as { protocolVersion: number };
  }

  async newSession(cwd: string): Promise<string> {
    const result = (await this.request("session/new", { cwd, mcpServers: [] })) as { sessionId?: unknown };
    if (typeof result?.sessionId !== "string" || !result.sessionId) throw new AcpRpcError(-32603, "ACP agent returned no session id.");
    return result.sessionId;
  }

  async prompt(sessionId: string, text: string): Promise<string> {
    const result = (await this.request("session/prompt", { sessionId, prompt: [{ type: "text", text }] })) as { stopReason?: unknown };
    return typeof result?.stopReason === "string" ? result.stopReason : "end_turn";
  }

  cancel(sessionId: string): void {
    this.notify("session/cancel", { sessionId });
  }

  close(error: Error = new Error("ACP client closed.")): void {
    if (this.closedError) return;
    this.closedError = error;
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }

  private send(message: unknown): void {
    this.output.write(`${JSON.stringify(message)}\n`);
  }

  private receive(chunk: string): void {
    this.buffer += chunk;
    let newline: number;
    while ((newline = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (!line) continue;
      let message: Record<string, unknown>;
      try {
        message = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue; // Not protocol traffic; agents must log to stderr, but a stray line must not end the turn.
      }
      if (message && typeof message === "object") void this.dispatch(message);
    }
  }

  private async dispatch(message: Record<string, unknown>): Promise<void> {
    const { id, method } = message;
    if (typeof method !== "string") {
      const pending = typeof id === "number" ? this.pending.get(id) : undefined;
      if (!pending) return;
      this.pending.delete(id as number);
      const error = message.error as { code?: number; message?: string; data?: unknown } | undefined;
      if (error) pending.reject(new AcpRpcError(error.code ?? -32603, error.message ?? "ACP request failed.", error.data));
      else pending.resolve(message.result);
      return;
    }
    const params = (message.params ?? {}) as Record<string, unknown>;
    if (id === undefined || id === null) {
      if (method === "session/update" && typeof params.sessionId === "string" && params.update && typeof params.update === "object") {
        this.handlers.onUpdate?.(params.sessionId, params.update as AcpSessionUpdate);
      }
      return;
    }
    if (method !== "session/request_permission") {
      this.send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Space does not offer ${method}.` } });
      return;
    }
    const request = params as unknown as AcpPermissionRequest;
    const options = Array.isArray(request.options) ? request.options : [];
    try {
      const outcome = this.handlers.onPermission
        ? await this.handlers.onPermission({ ...request, options })
        : rejectPermissionOutcome(options);
      // An outcome naming an option the agent did not offer is refused rather than passed on.
      const valid = outcome.outcome === "cancelled" || options.some((option) => option.optionId === outcome.optionId);
      this.send({ jsonrpc: "2.0", id, result: { outcome: valid ? outcome : rejectPermissionOutcome(options) } });
    } catch {
      this.send({ jsonrpc: "2.0", id, result: { outcome: rejectPermissionOutcome(options) } });
    }
  }
}

export interface AcpLaunch {
  /** Absolute path; spawned without a shell, so args are never interpreted. */
  command: string;
  args: readonly string[];
  cwd: string;
  env?: NodeJS.ProcessEnv;
}

export interface RunAcpPromptOptions extends AcpClientHandlers {
  launch: AcpLaunch;
  prompt: string;
  clientInfo: { name: string; version: string };
  timeoutMs: number;
  /** Technical bound on the collected answer; the turn fails rather than holding unbounded agent output. */
  maxTextBytes: number;
  signal?: AbortSignal;
}

export interface AcpPromptResult {
  sessionId: string;
  stopReason: string;
  text: string;
}

/** One Chat turn: start the agent, open a session, send the prompt, collect its message chunks, stop the agent. */
export async function runAcpPrompt(options: RunAcpPromptOptions): Promise<AcpPromptResult> {
  const { launch } = options;
  if (!isAbsolute(launch.command) || !launch.args.every((arg) => typeof arg === "string")) {
    throw new Error("ACP agent launch needs an absolute command path and string arguments.");
  }
  options.signal?.throwIfAborted();
  const child = spawn(launch.command, [...launch.args], {
    cwd: launch.cwd,
    env: launch.env,
    shell: false,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true
  });
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => { if (stderr.length < 4096) stderr += chunk.slice(0, 4096 - stderr.length); });
  child.stdin.on("error", () => {});

  let text = "";
  let textBytes = 0;
  let sessionId: string | null = null;
  const client = new AcpClient(child.stdout, child.stdin, {
    onPermission: options.onPermission,
    onUpdate: (updateSessionId, update) => {
      options.onUpdate?.(updateSessionId, update);
      if (updateSessionId !== sessionId || update.sessionUpdate !== "agent_message_chunk") return;
      const content = update.content as { type?: string; text?: string } | undefined;
      if (content?.type !== "text" || typeof content.text !== "string") return;
      textBytes += Buffer.byteLength(content.text, "utf8");
      if (textBytes > options.maxTextBytes) {
        client.close(new Error(`ACP agent answer exceeds the ${options.maxTextBytes} byte limit.`));
        return;
      }
      text += content.text;
    }
  });
  child.on("error", (error) => client.close(error));
  child.on("close", (code) => client.close(new Error(stderr.trim().slice(0, 500) || `ACP agent exited with code ${code ?? "unknown"}.`)));
  const timer = setTimeout(() => client.close(new Error("ACP agent turn timed out.")), options.timeoutMs);
  const onAbort = () => { if (sessionId) client.cancel(sessionId); else client.close(new Error("ACP agent turn stopped.")); };
  options.signal?.addEventListener("abort", onAbort);
  try {
    await client.initialize(options.clientInfo);
    sessionId = await client.newSession(launch.cwd);
    if (options.signal?.aborted) onAbort();
    const stopReason = await client.prompt(sessionId, options.prompt);
    return { sessionId, stopReason, text };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onAbort);
    client.close();
    if (child.exitCode === null) child.kill("SIGTERM");
  }
}
