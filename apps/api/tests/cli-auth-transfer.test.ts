import { mkdtemp, symlink } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { AgentRuntime } from "@space/contracts";
import { BOX_NO_FREE_MODEL, createCliAuthTransfer, wellFormed, createPublicCredentialHost, type CredentialHost } from "../src/cli-auth-transfer.js";
import { createCliCredentialStatusCache, observeCliRuntimeCredential } from "../src/cli-runtimes.js";

const login = JSON.stringify({ tokens: { refresh_token: "synthetic-refresh-token" } });
const b64 = (text: string) => Buffer.from(text).toString("base64");
const capture = (files: Record<string, string>) => ({ files, capturedAt: "2026-10-14T00:00:00.000Z", sourcePlatform: "linux" });
const runtime = (id: string, authState: "READY" | "LOGIN_REQUIRED" = "READY") =>
  ({ id, displayName: id, authState, detectedCommandPath: `/usr/local/bin/${id.slice(4)}-vscode-parity` }) as unknown as AgentRuntime;

function transfer(options: { publicDistribution?: boolean; answer?: string; exportThroughWrapper?: (path: string) => Promise<string> } = {}) {
  const warn = vi.fn();
  const invalidateRuntimes = vi.fn();
  const run = vi.fn(async () => ({ exitCode: 0, stdout: options.answer ?? "IMPORTED\n" }));
  const credentialHost: Pick<CredentialHost, "run"> = { run };
  const instance = createCliAuthTransfer({
    publicDistribution: options.publicDistribution ?? true,
    readRuntimes: async () => [runtime("cli:codex"), runtime("cli:claude"), runtime("cli:gemini", "LOGIN_REQUIRED")],
    invalidateRuntimes,
    warn,
    credentialHost,
    exportThroughWrapper: options.exportThroughWrapper
  });
  return { instance, run, warn, invalidateRuntimes };
}

describe("CLI login transfer", () => {
  it("hands each login to the target wrapper's credential-install and re-detects the badge", async () => {
    const { instance, run, invalidateRuntimes } = transfer({ answer: "IMPORTED backup=/var/lib/spaceapp-cli/providers/codex/auth.json.bak-1\n" });
    const report = await instance.apply({ "cli:codex": capture({ "auth.json": b64(login) }) }, { conflict: "backup-and-replace" });
    expect(report).toEqual([{ runtimeId: "cli:codex", result: "imported", backup: "/var/lib/spaceapp-cli/providers/codex/auth.json.bak-1", detect: "logged-in" }]);
    expect(run).toHaveBeenCalledExactlyOnceWith("/usr/local/bin/codex-vscode-parity", "credential-install",
      JSON.stringify({ files: { "auth.json": b64(login) }, conflict: "backup-and-replace" }));
    expect(invalidateRuntimes).toHaveBeenCalled();
  });

  it.each([
    ["SKIPPED already-logged-in\n", { result: "skipped", reason: "already-logged-in" }],
    ["FAILED not-a-regular-file\n", { result: "failed", reason: "not-a-regular-file" }],
    ["unexpected output\n", { result: "failed", reason: "write-failed" }]
  ])("reports the installer's answer %j", async (answer, expected) => {
    const { instance } = transfer({ answer });
    expect(await instance.apply({ "cli:claude": capture({ ".credentials.json": b64(login) }) }, { conflict: "skip-if-logged-in" }))
      .toEqual([{ runtimeId: "cli:claude", ...expected }]);
  });

  it.each(["../../.ssh/authorized_keys", "/etc/passwd", "config.toml"])("rejects the whole runtime for file name %s and sends nothing", async (name) => {
    const { instance, run, warn } = transfer();
    const report = await instance.apply({ "cli:codex": capture({ "auth.json": b64(login), [name]: b64("x") }) }, { conflict: "backup-and-replace" });
    expect(report).toEqual([{ runtimeId: "cli:codex", result: "failed", reason: "rejected-file-name" }]);
    expect(run).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith("security: rejected CLI login file name for cli:codex");
    expect(JSON.stringify(warn.mock.calls)).not.toContain("synthetic-refresh-token");
  });

  it("reports CLIs it cannot move or write instead of writing elsewhere", async () => {
    const operator = transfer({ publicDistribution: false });
    expect(await operator.instance.apply({ "cli:codex": capture({ "auth.json": b64(login) }), "cli:hermes": capture({ "auth.json": b64(login) }) }, { conflict: "backup-and-replace" })).toEqual([
      { runtimeId: "cli:codex", result: "failed", reason: "cannot-write-as-runtime-user" },
      { runtimeId: "cli:hermes", result: "skipped", reason: "not-supported-on-target" }
    ]);
    expect(operator.run).not.toHaveBeenCalled();
    const damaged = transfer();
    expect(await damaged.instance.apply({ "cli:codex": capture({ "auth.json": b64("not json") }) }, { conflict: "backup-and-replace" }))
      .toEqual([{ runtimeId: "cli:codex", result: "failed", reason: "unreadable-login-file" }]);
  });

  it("captures operator logins through the wrapper's credential-export only, and none on public installs", async () => {
    const exportThroughWrapper = vi.fn(async (path: string) => path.includes("claude") ? `${b64(login)}\n` : "");
    const operator = transfer({ publicDistribution: false, exportThroughWrapper });
    const { captured, skipped } = await operator.instance.capture(["cli:codex", "cli:claude", "cli:gemini"]);
    expect(Object.keys(captured)).toEqual(["cli:claude"]);
    expect(Buffer.from(captured["cli:claude"]!.files[".credentials.json"]!, "base64").toString("utf8")).toBe(login);
    expect(skipped).toEqual([{ runtimeId: "cli:codex", reason: "not-logged-in" }, { runtimeId: "cli:gemini", reason: "not-exportable" }]);
    expect(exportThroughWrapper).toHaveBeenCalledTimes(2);

    const publicInstall = transfer({ exportThroughWrapper });
    expect((await publicInstall.instance.capture(["cli:codex"])).skipped).toEqual([{ runtimeId: "cli:codex", reason: "not-exportable" }]);
    expect((await publicInstall.instance.list()).every((login) => !login.exportable)).toBe(true);
  });

  it("reads the badge and installs logins through the public CLI credential agent, not in the API container", async () => {
    // Short path: Unix socket paths are limited to about 100 bytes.
    const root = await mkdtemp("/tmp/space-public-cred-");
    const requests: Array<Record<string, string>> = [];
    const agent = createServer((socket) => {
      let body = "";
      socket.setEncoding("utf8").on("data", (chunk) => { body += chunk; }).on("end", () => {
        const request = JSON.parse(body) as Record<string, string>;
        requests.push(request);
        const stdout: Record<string, string> = {
          "credential-status": "READY\n",
          "credential-smoke": "SPACE_CODEX_OK\n",
          "credential-observation": `OBSERVATION:${"a".repeat(64)}\n`,
          "opencode-text": `${JSON.stringify({ type: "step_start" })}\n${JSON.stringify({ type: "text", part: { text: "Agent answer" } })}\n`,
          "opencode-models": JSON.stringify({ data: [{ id: "big-pickle", providerID: "opencode" }] }),
          "opencode-session": request.input === "cli_session:one" ? "ses_abc123\n" : "../etc\n"
        };
        socket.end(JSON.stringify({ exitCode: 0, stdout: stdout[request.action!] ?? "IMPORTED\n" }));
      });
    });
    await new Promise<void>((resolve) => agent.listen(join(root, "credentials.sock"), resolve));
    const host = createPublicCredentialHost({ publicDistribution: true, cliEnabled: true, cliHostSocketPath: join(root, "host.sock") })!;
    try {
      expect(createPublicCredentialHost({ publicDistribution: false, cliEnabled: true, cliHostSocketPath: join(root, "host.sock") })).toBeNull();
      expect(await host.status("/usr/local/bin/codex-vscode-parity")).toBe("READY");
      const instance = createCliAuthTransfer({
        publicDistribution: true, readRuntimes: async () => [runtime("cli:codex")], invalidateRuntimes: () => undefined, warn: () => undefined, credentialHost: host
      });
      expect(await instance.apply({ "cli:codex": capture({ "auth.json": b64(login) }) }, { conflict: "backup-and-replace" }))
        .toEqual([{ runtimeId: "cli:codex", result: "imported", detect: "logged-in" }]);
      expect(requests).toEqual([
        { command: "codex-vscode-parity", action: "credential-status" },
        { command: "codex-vscode-parity", action: "credential-install", input: JSON.stringify({ files: { "auth.json": b64(login) }, conflict: "backup-and-replace" }) }
      ]);
      // Decision B (1.1.7): the core image has no CLIs, so the smoke, the Room Agent's OpenCode tier and the
      // model bench run in the CLI container through the same agent.
      requests.length = 0;
      expect(await host.execute("/usr/local/bin/codex-vscode-parity", ["credential-smoke"], { encoding: "utf8", env: {}, timeout: 1_000, maxBuffer: 1_024 }))
        .toEqual({ stdout: "SPACE_CODEX_OK\n" });
      expect(await observeCliRuntimeCredential(runtime("cli:opencode"), host.execute)).toBe("a".repeat(64));
      await expect(host.execute("/usr/local/bin/codex-vscode-parity", ["login"], { encoding: "utf8", env: {}, timeout: 1_000, maxBuffer: 1_024 })).rejects.toThrow();
      expect(await host.openCodeText("opencode/big-pickle", "Hello", 5_000)).toBe("Agent answer");
      expect(JSON.parse(await host.openCodeModels("opencode")).data[0].id).toBe("big-pickle");
      expect(requests).toEqual([
        { command: "codex-vscode-parity", action: "credential-smoke" },
        { command: "opencode-vscode-parity", action: "credential-observation" },
        { command: "opencode-vscode-parity", action: "opencode-text", input: JSON.stringify({ modelId: "opencode/big-pickle", prompt: "Hello", timeoutMs: 5_000 }) },
        { command: "opencode-vscode-parity", action: "opencode-models", input: JSON.stringify({ provider: "opencode" }) }
      ]);
      // A pane's OpenCode session (run-spaceapp 1.2.7 left its nativeTaskRef null): only a session id comes back.
      expect(await host.openCodeSession("cli_session:one")).toBe("ses_abc123");
      expect(await host.openCodeSession("cli_session:two")).toBeNull();
      expect(requests.slice(-1)).toEqual([{ command: "opencode-vscode-parity", action: "opencode-session", input: "cli_session:two" }]);
      const aborted = new AbortController();
      aborted.abort();
      expect(await host.openCodeText("opencode/big-pickle", "Hello", 5_000, aborted.signal)).toBeNull();
      // A Nous Cloud box (operator 29/11): no free-model text and no Nous turn off its Gateway ever reach the CLI container.
      const box = createPublicCredentialHost({ publicDistribution: true, cliEnabled: true, cliHostSocketPath: join(root, "host.sock"),
        nousCloudGatewayUrl: "https://gw.example/v1", nousCloudGatewayKeyFile: "/run/key" })!;
      requests.length = 0;
      expect(await box.openCodeText("opencode/big-pickle", "Hello", 5_000)).toBeNull();
      expect(await box.openCodeModels("opencode")).toBe("");
      const turn = { system: "s", prompt: "p", mcpUrl: "http://x/api/cli/nous/mcp", mcpToken: "t".repeat(32), maxTurns: 1, shell: false, stream: false };
      await expect(box.openCodeAgentTools(turn, new AbortController().signal)).rejects.toThrow(BOX_NO_FREE_MODEL);
      expect(requests).toEqual([]);
      agent.close();
      // No agent (an older public image): the badge stays unverified and imports report it, never write elsewhere.
      expect(await host.status("/usr/local/bin/codex-vscode-parity")).toBeNull();
    } finally {
      agent.close();
    }
  });

  it("never follows a symlink in place of the credential socket, for a request or a streamed turn", async () => {
    const root = await mkdtemp("/tmp/space-public-link-");
    const connections = vi.fn();
    const other = createServer((socket) => { connections(); socket.destroy(); });
    await new Promise<void>((resolve) => other.listen(join(root, "other.sock"), resolve));
    await symlink(join(root, "other.sock"), join(root, "credentials.sock"));
    try {
      const host = createPublicCredentialHost({ publicDistribution: true, cliEnabled: true, cliHostSocketPath: join(root, "host.sock") })!;
      const refused = { code: "CLI_HOST_SOCKET_INVALID" };
      await expect(host.run("/usr/local/bin/codex-vscode-parity", "credential-status")).rejects.toMatchObject(refused);
      const turn = { system: "s", prompt: "p", mcpUrl: "http://x/api/cli/nous/mcp", mcpToken: "t".repeat(32), maxTurns: 1, shell: false, stream: false };
      await expect(host.openCodeAgentTools(turn, new AbortController().signal)).rejects.toMatchObject(refused);
      expect(connections).not.toHaveBeenCalled();
    } finally {
      other.close();
    }
  });

  it("asks a badge or a setup check again while the agent's pool answers busy, instead of reading a signed-in CLI as signed out", async () => {
    // c13 lab 9/11: a discovery probes every CLI at once, the agent runs 4 and answers the rest busy (exit 75).
    const root = await mkdtemp("/tmp/space-public-busy-");
    let asked = 0;
    const agent = createServer((socket) => {
      socket.setEncoding("utf8").on("data", () => undefined).on("end", () => {
        asked += 1;
        socket.end(JSON.stringify(asked <= 2 ? { exitCode: 75, stdout: "FAILED all slots taken\n" } : { exitCode: 0, stdout: "READY\n" }));
      });
    });
    await new Promise<void>((resolve) => agent.listen(join(root, "credentials.sock"), resolve));
    try {
      const host = createPublicCredentialHost({ publicDistribution: true, cliEnabled: true, cliHostSocketPath: join(root, "host.sock") })!;
      expect(await host.status("/usr/local/bin/codex-vscode-parity")).toBe("READY");
      expect(asked).toBe(3);
      // 1.3.2 lab 24/12: a busy observation read as no login ended the setup check on "Credential changed".
      asked = 0;
      expect(await host.execute("/usr/local/bin/opencode-vscode-parity", ["credential-observation"], { encoding: "utf8", env: {}, timeout: 5_000, maxBuffer: 256 })).toEqual({ stdout: "READY\n" });
      expect(asked).toBe(3);
    } finally {
      agent.close();
    }
  });

  it("names the agent by its pipe on Windows, where the pipe cannot be stat-ed", () => {
    const platform = vi.spyOn(process, "platform", "get").mockReturnValue("win32");
    const host = createPublicCredentialHost({ publicDistribution: true, cliEnabled: true, cliHostSocketPath: "\\\\.\\pipe\\pane-host-1" })!;
    expect(host.generation()).toContain("pane-host-1");
    platform.mockRestore();
  });

  it("reads a badge again at once when the CLI container's agent starts again, not after the 10-minute missing cache", async () => {
    // c14 lab 10/11: `spaceapp credentials set` recreates the CLI container and the API showed the CLI signed in 559-606 s later.
    const root = await mkdtemp("/tmp/space-public-restart-");
    const socketPath = join(root, "credentials.sock");
    const startAgent = async (answer: { exitCode: number; stdout: string }) => {
      const agent = createServer((socket) => {
        socket.setEncoding("utf8").on("data", () => undefined).on("end", () => socket.end(JSON.stringify(answer)));
      });
      await new Promise<void>((resolve) => agent.listen(socketPath, resolve));
      return agent;
    };
    const host = createPublicCredentialHost({ publicDistribution: true, cliEnabled: true, cliHostSocketPath: join(root, "host.sock") })!;
    const probe = vi.fn(host.status);
    const cache = createCliCredentialStatusCache({ probe, now: () => 0, generation: host.generation });
    const signedOut = await startAgent({ exitCode: 1, stdout: "MISSING\n" });
    expect(await cache.read("/usr/local/bin/codex-vscode-parity")).toBeNull();
    expect(await cache.read("/usr/local/bin/codex-vscode-parity")).toBeNull();
    expect(probe).toHaveBeenCalledOnce();
    await new Promise<void>((resolve) => signedOut.close(() => resolve()));
    // A real restart takes seconds; here the new socket can reuse the inode within one coarse ctime tick (CI on hz), which no restart does.
    await new Promise((resolve) => setTimeout(resolve, 50));
    const signedIn = await startAgent({ exitCode: 0, stdout: "READY\n" });
    try {
      expect(await cache.read("/usr/local/bin/codex-vscode-parity")).toBe("READY");
      expect(probe).toHaveBeenCalledTimes(2);
    } finally {
      signedIn.close();
    }
  });
});

describe("Nous on a public install (operator decision 2026-10-27, B+C3)", () => {
  it("streams a Nous turn from the CLI container's Claude Code, stops it with the turn, and reads the pane board's answer", async () => {
    const root = await mkdtemp("/tmp/space-public-nous-");
    const requests: Array<Record<string, unknown>> = [];
    let left = 0;
    let mode: "answer" | "hold" | "busy" = "answer";
    const lines = [
      JSON.stringify({ type: "stream_event", event: { type: "message_start" } }),
      JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "All " } } }),
      JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "moving." } } }),
      JSON.stringify({ type: "result", subtype: "success", result: "All moving.", num_turns: 2, total_cost_usd: 0.12 })
    ];
    const agent = createServer({ allowHalfOpen: true }, (socket) => {
      let body = "";
      let started = false;
      const start = () => {
        if (started) return;
        started = true;
        const request = JSON.parse(body.split("\n")[0]!) as Record<string, unknown>;
        requests.push(request);
        if (request.action === "agent-chat") { socket.end(`${JSON.stringify({ exitCode: 0, stdout: "One line.\n" })}\n`); return; }
        if (mode === "busy") { socket.end(`${JSON.stringify({ exitCode: 75, stdout: "FAILED busy\n" })}\n`); return; }
        if (mode === "hold") { socket.write(`${lines[0]}\n`); socket.once("end", () => { left += 1; socket.end(); }); return; }
        // The answer arrives in pieces, and the end record splits across writes.
        const out = `${lines.join("\n")}\n\n\x1e${JSON.stringify({ exitCode: 0, stderr: "" })}\n`;
        for (const piece of [out.slice(0, 50), out.slice(50, out.length - 9), out.slice(out.length - 9)]) socket.write(piece);
        socket.end();
      };
      socket.setEncoding("utf8").on("data", (chunk) => { body += chunk; if (body.includes("\n")) start(); }).on("end", start);
    });
    await new Promise<void>((resolve) => agent.listen(join(root, "credentials.sock"), resolve));
    const host = createPublicCredentialHost({ publicDistribution: true, cliEnabled: true, cliHostSocketPath: join(root, "host.sock") })!;
    const free = { system: "You are Nous.", prompt: "What waits?", mcpUrl: "http://spaceapp-core:4911/api/cli/nous/mcp",
      mcpToken: "tok_0123456789abcdefghij", maxTurns: 40, shell: false, stream: true }; // synthetic MCP test token; gitleaks:allow
    const request = { model: "claude-sonnet-5-5", effort: "medium", ...free, fallbackModel: null };
    try {
      const events: unknown[] = [];
      expect(await host.claudeAgentTools(request, new AbortController().signal, (event) => events.push(event)))
        .toEqual({ text: "All moving.", isError: false, turns: 2, costUsd: 0.12, tokens: null, sessionId: null });
      expect(events).toEqual([{ start: true }, { text: "All " }, { text: "moving." }]);
      // The request names the wrapper and its action; a null fallback model is left out (the CLI container refuses an empty one).
      expect(requests[0]).toEqual({ command: "claude-vscode-parity", action: "agent-tools", input: JSON.stringify({ model: "claude-sonnet-5-5", effort: "medium", system: "You are Nous.",
        prompt: "What waits?", mcpUrl: "http://spaceapp-core:4911/api/cli/nous/mcp", mcpToken: "tok_0123456789abcdefghij", maxTurns: 40, shell: false, stream: true }) }); // synthetic MCP test token; gitleaks:allow
      // The operator's Stop: the connection ends, so the CLI container stops the turn.
      mode = "hold";
      const stop = new AbortController();
      const held = host.claudeAgentTools(request, stop.signal);
      await vi.waitFor(() => expect(requests).toHaveLength(2));
      stop.abort();
      await expect(held).rejects.toThrow("The turn was stopped.");
      await vi.waitFor(() => expect(left).toBe(1));
      // The same turn on OpenCode's free model (no Claude Code signed in): its own wrapper and action, no Claude model in the request.
      mode = "answer";
      expect((await host.openCodeAgentTools(free, new AbortController().signal)).text).toBe("All moving.");
      expect(requests.at(-1)).toEqual({ command: "opencode-vscode-parity", action: "opencode-nous", input: JSON.stringify(free) });
      mode = "busy";
      await expect(host.claudeAgentTools(request, new AbortController().signal)).rejects.toThrow("The CLI container could not start the turn (FAILED busy).");
      expect(await host.claudeAgentChat({ model: "claude-haiku-5-5", effort: "low", prompt: "Summarize." })).toBe("One line.");
      expect(requests.at(-1)).toEqual({ command: "claude-vscode-parity", action: "agent-chat", input: JSON.stringify({ model: "claude-haiku-5-5", effort: "low", prompt: "Summarize." }) });
    } finally {
      agent.close();
    }
  });
});

describe("agent turn request JSON", () => {
  it("replaces a lone surrogate (an emoji cut in two) so the wrapper's jq parses it; whole emoji stay", () => {
    const json = JSON.stringify({ prompt: `cut \uD83D| tail \uDE00| whole 😀`, nested: { lines: ["\uD83D"] }, turns: 40 }, wellFormed);
    expect(json).not.toMatch(/\\ud[89a-f]/i);
    expect(JSON.parse(json)).toEqual({ prompt: "cut \uFFFD| tail \uFFFD| whole 😀", nested: { lines: ["\uFFFD"] }, turns: 40 });
  });
});
