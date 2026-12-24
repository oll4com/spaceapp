import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { acceptsInstall, appBinary, bundledNpm, cliEnvironment, findCli, installCli, knownCliDirectories, launchArguments, runAdapter, sessionEnvironment, updateAppCli, type NpmRunner } from "../src/desktop-cli-adapter.js";
import { opencodeNativeSessionId } from "../src/qoder-native-session.js";

describe("desktop CLI adapter", () => {
  it("takes PATH first, then the installers' folders a GUI app's PATH lacks", () => {
    const installed = new Set(["/home/someone/.local/bin/claude", "/usr/bin/claude"]);
    const isExecutable = (file: string) => installed.has(file);
    expect(findCli("claude", { path: "/usr/bin:/opt/x", home: "/home/someone", isExecutable })).toBe("/usr/bin/claude");
    expect(findCli("claude", { path: "/opt/x", home: "/home/someone", isExecutable })).toBe("/home/someone/.local/bin/claude");
    expect(findCli("codex", { path: "/opt/x", home: "/home/someone", isExecutable })).toBeNull();
    expect(knownCliDirectories("/h")).toContain("/opt/homebrew/bin");
  });

  it("drops the server's settings folders and user so the CLI uses the user's own sign-in", () => {
    const env = cliEnvironment(
      { HOME: "/home/someone", USER: "spaceapp-user", CLAUDE_CONFIG_DIR: "/home/someone/.codex/space-claude", CODEX_HOME: "/x", XDG_DATA_HOME: "/y", SPACE_PANE_ID: "pane:1" },
      "someone",
      "/app/node"
    );
    expect(env).toEqual({ HOME: "/home/someone", USER: "someone", LOGNAME: "someone", SPACE_PANE_ID: "pane:1", PATH: "/app/node" });
  });

  it("puts the app's Node last on PATH, under the name Windows gave it, so npm CLIs run on a computer without Node", () => {
    expect(cliEnvironment({ HOME: "/h", PATH: `/usr/bin${delimiter}/opt/x` }, "u", "/app/node").PATH).toBe(`/usr/bin${delimiter}/opt/x${delimiter}/app/node`);
    const windows = cliEnvironment({ HOME: "/h", Path: "C:\\Windows" }, "u", "C:\\app");
    expect([windows.Path, windows.PATH]).toEqual([`C:\\Windows${delimiter}C:\\app`, undefined]);
  });

  it("gives a fresh Claude pane the session id the API resumes, and leaves a resume alone", () => {
    const env = { SPACE_CLAUDE_SESSION_ID: "0b7c", SPACE_CLAUDE_MODEL: "opus" };
    expect(launchArguments("claude", [], env)).toEqual(["--session-id", "0b7c", "--model", "opus"]);
    expect(launchArguments("claude", ["--resume", "0b7c"], env)).toEqual(["--model", "opus", "--resume", "0b7c"]);
    expect(launchArguments("codex", ["resume", "t1"], env)).toEqual(["resume", "t1"]);
  });

  it("adds Space Control for this session only, with the token left in the env", () => {
    const env = { SPACE_CONTROL_TOKEN: "t0k", SPACE_CONTROL_ENDPOINT: "http://127.0.0.1:4/api/cli/control/mcp" };
    const claude = launchArguments("claude", [], env);
    expect(claude[0]).toBe("--mcp-config");
    expect(JSON.parse(claude[1]!).mcpServers.space_control.headers).toEqual({ "x-space-control-token": "${SPACE_CONTROL_TOKEN}" });
    expect(claude).not.toContain("--strict-mcp-config");
    expect(launchArguments("codex", ["resume", "t1"], env)).toEqual(["-c", 'mcp_servers.space_control.url="http://127.0.0.1:4/api/cli/control/mcp"',
      "-c", 'mcp_servers.space_control.env_http_headers={"x-space-control-token"="SPACE_CONTROL_TOKEN"}', "resume", "t1"]);
    expect(launchArguments("opencode", ["--session", "s1"], env)).toEqual(["--standalone", "--session", "s1"]);
    expect(launchArguments("opencode", [], { SPACE_CLI_SESSION_ID: "cli_session:a" })).toEqual(["--standalone", "--session", opencodeNativeSessionId("cli_session:a")]);
    // After an app restart Space asks for the folder's latest conversation, which can be another pane's.
    expect(launchArguments("opencode", ["--continue"], { SPACE_CLI_SESSION_ID: "cli_session:a" })).toEqual(["--standalone", "--session", opencodeNativeSessionId("cli_session:a")]);
    const [flag, qoder, ...rest] = launchArguments("qoder", ["-p", "x"], env);
    expect([flag, rest]).toEqual(["--mcp-config", ["-p", "x"]]);
    expect(JSON.parse(qoder!).mcpServers.space_control.headers).toEqual({ "x-space-control-token": "${SPACE_CONTROL_TOKEN}" });
    expect(qoder).not.toContain("t0k");
    expect(launchArguments("qoder", ["-p", "x"], {})).toEqual(["-p", "x"]);
    const opencode = JSON.parse(sessionEnvironment("opencode", env).OPENCODE_CONFIG_CONTENT!);
    expect(opencode.mcp.servers.space_control).toEqual({ type: "remote", url: env.SPACE_CONTROL_ENDPOINT, headers: { "x-space-control-token": "{env:SPACE_CONTROL_TOKEN}" } });
    expect(JSON.stringify(opencode)).not.toContain("t0k");
    expect(sessionEnvironment("opencode", { ...env, OPENCODE_CONFIG_CONTENT: "{}" })).toEqual({});
    expect(sessionEnvironment("opencode", {})).toEqual({});
    expect(sessionEnvironment("gemini", env)).toEqual({});
    expect(JSON.stringify([...claude, ...launchArguments("codex", [], env)])).not.toContain("t0k");
  });

  it("finds the copy this app installed only after the user's own, and the npm the app's Node ships with", () => {
    const tools = mkdtempSync(join(tmpdir(), "dca-tools-"));
    mkdirSync(join(tools, "codex"));
    writeFileSync(join(tools, "codex", "current"), "1.2.3\n");
    const own = join(tools, "codex", "1.2.3", "node_modules", ".bin", "codex");
    const installed = new Set([own, "/usr/local/bin/codex"]);
    const isExecutable = (file: string) => installed.has(file);
    expect(findCli("codex", { path: "/opt/x", home: "/h", tools, isExecutable })).toBe("/usr/local/bin/codex");
    installed.delete("/usr/local/bin/codex");
    expect(findCli("codex", { path: "/opt/x", home: "/h", tools, isExecutable })).toBe(own);
    expect(bundledNpm("/app/node/bin/node", (file) => file === "/app/node/lib/node_modules/npm/bin/npm-cli.js")).toBe("/app/node/lib/node_modules/npm/bin/npm-cli.js");
    expect(bundledNpm("/app/node/node", (file) => file === "/app/node/node_modules/npm/bin/npm-cli.js")).toBe("/app/node/node_modules/npm/bin/npm-cli.js");
    expect(bundledNpm("/app/node/node", () => false)).toBeNull();
  });

  it("installs a missing CLI on Enter or yes, and declines on anything else, such as a typed prompt", () => {
    expect(["", " ", "y", "YES"].map(acceptsInstall)).toEqual([true, true, true, true]);
    expect(["n", "no", "Create hello.md", "yes please"].map(acceptsInstall)).toEqual([false, false, false, false]);
  });

  it("installs into a version folder, switches current, updates once a day and keeps the version a running pane uses", async () => {
    const tools = mkdtempSync(join(tmpdir(), "dca-update-"));
    let latest = "2.0.0";
    const calls: string[] = [];
    const npm: NpmRunner = async (args) => {
      calls.push(args[0]!);
      if (args[0] === "view") return { code: 0, stdout: JSON.stringify(["2.0.0", latest]) };
      const pkg = join(args[2]!, "node_modules", "@opencode", "cli");
      mkdirSync(pkg, { recursive: true });
      writeFileSync(join(pkg, "package.json"), JSON.stringify({ version: latest }));
      return { code: 0, stdout: "" };
    };
    expect(await installCli("opencode", tools, npm)).toBe(join(tools, "opencode", "2.0.0", "node_modules", ".bin", "opencode"));
    expect(appBinary(tools, "opencode", "opencode", "win32")).toBe(join(tools, "opencode", "2.0.0", "node_modules", ".bin", "opencode.cmd"));
    const day = Date.now();
    expect(await updateAppCli("opencode", tools, npm, day)).toBeNull();
    latest = "2.1.0";
    expect(await updateAppCli("opencode", tools, npm, day + 60_000)).toBeNull();
    expect(calls).toEqual(["install", "view"]);
    expect(await updateAppCli("opencode", tools, npm, day + 25 * 3_600_000)).toBe(appBinary(tools, "opencode"));
    expect(readFileSync(join(tools, "opencode", "current"), "utf8")).toBe("2.1.0");
    expect(existsSync(join(tools, "opencode", "2.0.0"))).toBe(true);
    latest = "2.2.0";
    await updateAppCli("opencode", tools, npm, day + 50 * 3_600_000);
    expect(existsSync(join(tools, "opencode", "2.0.0"))).toBe(false);
    expect(existsSync(join(tools, "opencode", "2.1.0"))).toBe(true);
    expect(calls.at(-2)).toBe("view");
  });
});

describe("desktop CLI adapter: the user's settings (Phase 4.2)", () => {
  it("starts Claude, Codex and OpenCode with Space Control and leaves every file in the user's home as it was", async () => {
    const root = mkdtempSync(join(tmpdir(), "dca-home-"));
    const home = join(root, "home"), bin = join(root, "bin"), seen = join(root, "argv");
    mkdirSync(join(home, ".claude"), { recursive: true });
    mkdirSync(join(home, ".codex"), { recursive: true });
    mkdirSync(join(home, ".config", "opencode"), { recursive: true });
    mkdirSync(bin);
    writeFileSync(join(home, ".config", "opencode", "opencode.json"), JSON.stringify({ mcp: { mine: { type: "local", command: ["x"] } } }));
    writeFileSync(join(home, ".claude", "settings.json"), JSON.stringify({ mcpServers: { mine: { command: "x" } } }));
    writeFileSync(join(home, ".claude.json"), "{}");
    writeFileSync(join(home, ".codex", "config.toml"), "[mcp_servers.mine]\ncommand = \"x\"\n");
    for (const cli of ["claude", "codex", "opencode"]) {
      writeFileSync(join(bin, cli), `#!/bin/sh\nprintf '%s\\n' "$@" "$OPENCODE_CONFIG_CONTENT" >> '${seen}'\n`);
      chmodSync(join(bin, cli), 0o755);
    }
    const snapshot = (folder: string): Record<string, string> => Object.fromEntries(readdirSync(folder, { recursive: true, encoding: "utf8" })
      .map((entry) => join(folder, entry)).filter((file) => statSync(file).isFile()).map((file) => [file, readFileSync(file, "utf8")]));
    const before = snapshot(home);
    const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: home, SPACE_CONTROL_TOKEN: "t0k", SPACE_CONTROL_ENDPOINT: "http://127.0.0.1:4/api/cli/control/mcp" };
    expect(await runAdapter("claude", [], env)).toBe(0);
    expect(await runAdapter("codex", [], env)).toBe(0);
    expect(await runAdapter("opencode", [], env)).toBe(0);
    expect(snapshot(home)).toEqual(before);
    const argv = readFileSync(seen, "utf8");
    expect(argv).toContain("--mcp-config");
    expect(argv).toContain("mcp_servers.space_control.url=");
    expect(argv).toContain('"x-space-control-token":"{env:SPACE_CONTROL_TOKEN}"');
    expect(argv).not.toContain("t0k");
  });
});

describe("desktop CLI adapter: second wave (Phase 4.3)", () => {
  it("reads Cursor's sign-in from `cursor-agent status`, which exits 0 when signed out too", async () => {
    const root = mkdtempSync(join(tmpdir(), "dca-cursor-"));
    const state = join(root, "state");
    writeFileSync(join(root, "cursor-agent"), `#!/bin/sh\n[ "$1" = status ] && cat '${state}'\nexit 0\n`);
    chmodSync(join(root, "cursor-agent"), 0o755);
    const env = { PATH: `${root}:/usr/bin:/bin`, HOME: join(root, "home") };
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    try {
      writeFileSync(state, "Not logged in\n");
      expect(await runAdapter("cursor", ["credential-status"], env)).toBe(0);
      writeFileSync(state, "Logged in as someone@example.invalid\n");
      expect(await runAdapter("cursor", ["credential-status"], env)).toBe(0);
      expect(out.mock.calls.map(([text]) => String(text))).toEqual(["READY\n"]);
      expect(await runAdapter("omp", ["credential-status"], env)).toBe(64);
      // Not installed: the sign-in pane must still open, because it offers the install.
      expect(await runAdapter("qwen", ["credential-observation"], env)).toBe(0);
      expect(String(out.mock.calls.at(-1)?.[0])).toBe("OBSERVATION:MISSING\n");
    } finally {
      out.mockRestore();
    }
  });
});

describe("desktop CLI adapter: one-turn sign-in check (Grok, Copilot, Kimi, Qwen, DeepSeek)", () => {
  it("asks one short turn, remembers a pass for hours, asks again for the smoke, and never remembers a failure", async () => {
    const root = mkdtempSync(join(tmpdir(), "dca-turn-"));
    const runs = join(root, "runs"), mode = join(root, "mode"), tools = join(root, "tools");
    // A fake grok: echoes the code in its prompt while "signed in", answers nothing otherwise.
    writeFileSync(join(root, "grok"), `#!/bin/sh\necho x >> '${runs}'\n[ "$(cat '${mode}')" = in ] || exit 1\nprintf '%s\\n' "$2" | grep -o 'SPACE_OK_[0-9a-f]*'\n`);
    chmodSync(join(root, "grok"), 0o755);
    const env = { PATH: `${root}:/usr/bin:/bin`, HOME: join(root, "home"), SPACE_DESKTOP_CLI_TOOLS: tools };
    const count = () => (existsSync(runs) ? readFileSync(runs, "utf8").split("\n").filter(Boolean).length : 0);
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    try {
      writeFileSync(mode, "out");
      await runAdapter("grok", ["credential-status"], env);
      await runAdapter("grok", ["credential-status"], env);
      expect(count()).toBe(2);
      writeFileSync(mode, "in");
      await runAdapter("grok", ["credential-status"], env);
      await runAdapter("grok", ["credential-status"], env);
      await runAdapter("grok", ["credential-observation"], env);
      await runAdapter("grok", ["credential-observation"], env);
      expect(count()).toBe(3);
      await runAdapter("grok", ["credential-smoke"], env);
      expect(count()).toBe(4);
      const written = out.mock.calls.map(([text]) => String(text));
      expect(written.slice(0, 2)).toEqual(["READY\n", "READY\n"]);
      expect(written[2]).toMatch(/^OBSERVATION:[0-9a-f]{64}\n$/);
      expect(written[3]).toBe(written[2]);
      expect(written[4]).toBe("SPACE_GROK_OK\n");
      expect(existsSync(join(tools, ".signed-in", "grok"))).toBe(true);
    } finally {
      out.mockRestore();
    }
  });
});

describe("desktop CLI adapter: archive installs", () => {
  it("finds an archive-installed CLI at <version>/<binary>, not under node_modules", () => {
    const tools = mkdtempSync(join(tmpdir(), "space-tools-"));
    mkdirSync(join(tools, "gemini", "1.6.1"), { recursive: true });
    writeFileSync(join(tools, "gemini", "current"), "1.6.1");
    expect(appBinary(tools, "gemini", "agy")).toBe(join(tools, "gemini", "1.6.1", "agy"));
    expect(findCli("agy", { path: "", home: "/nowhere", tools, appCli: "gemini", isExecutable: (file) => file.endsWith("/1.6.1/agy") }))
      .toBe(join(tools, "gemini", "1.6.1", "agy"));
  });
});

describe("desktop CLI adapter: models and the server wrappers' own actions", () => {
  it("answers `models` from the CLI's listing without HOME from the API, and never starts the CLI for a server-only action", async () => {
    const root = mkdtempSync(join(tmpdir(), "dca-models-"));
    const runs = join(root, "runs");
    writeFileSync(join(root, "grok"), `#!/bin/sh\necho "$HOME $*" >> '${runs}'\n[ "$2" = models ] && printf '  * grok-5\\n'\nexit 0\n`);
    chmodSync(join(root, "grok"), 0o755);
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      // The API's catalog run: PATH and locale only.
      expect(await runAdapter("grok", ["models"], { PATH: `${root}:/usr/bin:/bin`, LANG: "C.UTF-8" })).toBe(0);
      expect(out.mock.calls.map(([text]) => String(text)).join("")).toBe("grok-5\tgrok-5\n");
      for (const action of ["usage-info", "profile-info", "agent-chat", "history-purge-preview"]) {
        expect(await runAdapter("grok", [action, "main"], { PATH: `${root}:/usr/bin:/bin` })).toBe(2);
      }
      expect(readFileSync(runs, "utf8").trim().split("\n")).toEqual([`${homedir()} --no-auto-update models`]);
    } finally {
      out.mockRestore();
      err.mockRestore();
    }
  });
});
