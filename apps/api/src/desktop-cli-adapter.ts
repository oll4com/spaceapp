// SpaceApp Native (plan clipboard:h1Gkm3AUkEMV, Phase 4): the desktop's `<cli>-vscode-parity` command. The supervisor writes a
// launcher per CLI into SPACE_CLI_COMMAND_PATH that runs `node desktop-cli-adapter.js <cli> <args>`; this finds the user's own
// installed CLI and answers the API's wrapper contract (cli-runtimes.ts) without reading a token or writing the user's settings.
import { createHash, randomBytes } from "node:crypto";
import { accessSync, constants, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { constants as osConstants, homedir, userInfo } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { childProcessEnv } from "./child-process-env.js";
import { cursorSignedOut, modelsTsv } from "./cli-adapters/desktop-models.js";
import { antigravityRelease, cursorRelease, kimiRelease, download, installArchive, placeVersion, type ArchiveRelease } from "./desktop-cli-archives.js";
import { opencodeNativeSessionId } from "./qoder-native-session.js";
import { execFile, spawn } from "./safe-child-process.js";

export type DesktopCli = "claude" | "codex" | "opencode" | "gemini" | "cursor" | "hermes" | "omp" | "qoder" | "muse" | "droid"
  | "grok" | "copilot" | "kimi" | "qwen" | "deepseek";

interface CliProfile {
  /** Official status command: exit 0 when signed in. */
  status: string[] | null;
  login: string[];
  smokeMarker: string;
  /** What "install when missing" puts in the app's own folder (scripts/cli-maintenance-adapters.mjs names the same packages). */
  npmPackage: string | null;
  /** A status command that exits 0 either way says this when signed out. */
  signedOut?: (stdout: string) => boolean;
  /** No status command: one short turn that must echo the prompt's code proves the sign-in (the server's smoke prompt). */
  turn?: (prompt: string) => string[];
  /** The executable, when it is not named after the CLI. */
  binary?: string;
  /** Not on npm: the vendor's own archive for this computer (desktop-cli-archives.ts), or null where none is safe to install. */
  release?: () => Promise<ArchiveRelease | null>;
}

const profiles: Record<DesktopCli, CliProfile> = {
  claude: { status: ["auth", "status"], login: ["auth", "login"], smokeMarker: "SPACE_CLAUDE_OK", npmPackage: "@anthropic-ai/claude-code" },
  codex: { status: ["login", "status"], login: ["login", "--device-auth"], smokeMarker: "SPACE_CODEX_OK", npmPackage: "@openai/codex" },
  // OpenCode starts on a free model without a sign-in; `auth login` adds a provider.
  opencode: { status: null, login: ["auth", "login", "--standalone"], smokeMarker: "SPACE_OPENCODE_OK", npmPackage: "@opencode/cli@2" },
  // Gemini is Google's Antigravity CLI `agy`, as on the server (authMode NONE: the API asks only `--version`, the TUI signs in).
  // shortcut: no install offer, agy ships from Google's own updater, not npm; add its installer when a desktop user lacks it.
  gemini: { status: null, login: ["login"], smokeMarker: "SPACE_GEMINI_OK", npmPackage: null, binary: "agy", release: () => antigravityRelease() },
  // Second wave (Phase 4.3). Cursor has an official status command; the others are authMode NONE (the API asks `--version` and
  // the CLI signs in or asks for its key in its own TUI). No install offer: none of them is a plain npm package Space installs.
  cursor: { status: ["status"], signedOut: cursorSignedOut, login: ["login"], smokeMarker: "SPACE_CURSOR_OK", npmPackage: null, binary: "cursor-agent", release: () => cursorRelease() },
  hermes: { status: null, login: ["setup"], smokeMarker: "SPACE_HERMES_OK", npmPackage: null },
  omp: { status: null, login: [], smokeMarker: "SPACE_OMP_OK", npmPackage: null },
  qoder: { status: null, login: ["login"], smokeMarker: "SPACE_QODER_OK", npmPackage: null, binary: "qodercli" },
  muse: { status: null, login: [], smokeMarker: "SPACE_MUSE_OK", npmPackage: null },
  droid: { status: null, login: [], smokeMarker: "SPACE_DROID_OK", npmPackage: null },
  // No official status command (the server reads their credential files in Space's own homes; the desktop never reads them).
  grok: { status: null, turn: (prompt) => ["-p", prompt, "--output-format", "plain", "--max-turns", "1"], login: ["login"], smokeMarker: "SPACE_GROK_OK",
    npmPackage: "@xai-official/grok" },
  copilot: { status: null, turn: (prompt) => ["--silent", "--output-format", "text", "--prompt", prompt], login: ["login"], smokeMarker: "SPACE_COPILOT_OK",
    npmPackage: "@github/copilot" },
  kimi: { status: null, turn: (prompt) => ["--prompt", prompt, "--output-format", "text"], login: ["login"], smokeMarker: "SPACE_KIMI_OK", npmPackage: null,
    release: () => kimiRelease() },
  qwen: { status: null, turn: (prompt) => ["--prompt", prompt, "--output-format", "text"], login: [], smokeMarker: "SPACE_QWEN_OK",
    npmPackage: "@qwen-code/qwen-code" },
  deepseek: { status: null, turn: (prompt) => ["run", "--output-format", "text", prompt], login: ["setup"], smokeMarker: "SPACE_DEEPSEEK_OK",
    npmPackage: "reasonix", binary: "reasonix" }
};

/** The API's exit code for "this CLI is not installed" (readInstalledStatus). */
export const NOT_INSTALLED_EXIT = 64;

const isDesktopCli = (value: string | undefined): value is DesktopCli => value !== undefined && Object.hasOwn(profiles, value);

/** Where installers put these CLIs; a GUI-launched app on macOS gets a PATH without most of them. */
export function knownCliDirectories(home: string): string[] {
  return [
    join(home, ".local", "bin"), join(home, "bin"), join(home, ".npm-global", "bin"), join(home, ".bun", "bin"),
    join(home, ".opencode", "bin"), join(home, ".claude", "local"), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"
  ];
}

const executable = (file: string): boolean => {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
};

/** The first executable `name` on PATH, then the known folders (the launchers are `<cli>-vscode-parity`, never `<cli>`). */
export function findCli(name: string, options: { path: string; home: string; tools?: string; appCli?: string; isExecutable?: (file: string) => boolean }): string | null {
  const check = options.isExecutable ?? executable;
  // The user's own install wins; the copy this app installed comes last.
  const folders = [...options.path.split(delimiter).filter(Boolean), ...knownCliDirectories(options.home),
];
  // Windows: a CLI is `<name>.exe` or an npm `<name>.cmd` (safe-child-process runs that through cmd.exe).
  const names = process.platform === "win32" ? [`${name}.exe`, `${name}.cmd`] : [name];
  for (const folder of folders) {
    const candidate = names.map((file) => join(folder, file)).find(check);
    if (candidate) return candidate;
  }
  const own = options.tools ? appBinary(options.tools, options.appCli ?? name, name) : null;
  return own && check(own) ? own : null;
}

const installedBinary = (cli: DesktopCli, env: NodeJS.ProcessEnv, tools?: string) =>
  findCli(profiles[cli].binary ?? cli, { path: env.PATH ?? "", home: env.HOME || homedir(), tools, appCli: cli });

/** Whether the CLI behind a launcher is on this computer; `cli-tools` is beside the launchers' folder (space.rs write_cli_launchers). */
export function launcherHasCli(launcher: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const cli = basename(launcher).split("-vscode-parity")[0];
  return isDesktopCli(cli) && installedBinary(cli, env, join(dirname(launcher), "..", "cli-tools")) !== null;
}

/**
 * The copy this app installed: `<tools>/<cli>/<version>/node_modules/.bin/<binary>` from npm, `<tools>/<cli>/<version>/<binary>`
 * from a vendor archive, the version named in `<tools>/<cli>/current`.
 */
export function appBinary(tools: string, cli: string, binary = cli, platform = process.platform): string | null {
  try {
    const version = readFileSync(join(tools, cli, "current"), "utf8").trim();
    return isDesktopCli(cli) && profiles[cli].release ? join(tools, cli, version, binary)
      // On Windows npm also writes a sh script under the plain name, which cannot start there.
      : join(tools, cli, version, "node_modules", ".bin", platform === "win32" ? `${binary}.cmd` : binary);
  } catch {
    return null;
  }
}

// The API applies the server's per-runtime settings (cli-runtime-descriptors.ts: CLAUDE_CONFIG_DIR, CODEX_HOME, OpenCode XDG_*)
// and the server user; on the desktop each CLI uses the user's own settings folder and sign-in.
const serverOnlyVariables = ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME"];

// Actions only the server wrappers (deploy/<cli>-vscode-parity) have; usage-info is Phase 4.9.
const serverOnlyActions = new Set(["usage-info", "profile-info", "remove-profile", "agent-chat", "task-metadata", "native-turns", "native-session"]);

/** The CLI's environment: the API's, minus the server's settings folders, with the real user and the app's Node last on PATH. */
export function cliEnvironment(env: NodeJS.ProcessEnv, user: string, nodeFolder = dirname(process.execPath)): NodeJS.ProcessEnv {
  // shortcut: an XDG_* the user set themselves is dropped too (the API does not pass it apart); keep it if a user reports it.
  const next: NodeJS.ProcessEnv = { ...env };
  for (const name of serverOnlyVariables) delete next[name];
  next.USER = user;
  next.LOGNAME = user;
  next.HOME ||= homedir();
  // npm CLIs start with `#!/usr/bin/env node` and their install scripts run `node`; a Mac without Node failed both (127). Last, so the user's own wins.
  const pathKey = Object.keys(next).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
  next[pathKey] = [next[pathKey], nodeFolder].filter(Boolean).join(delimiter);
  return next;
}

/**
 * Variables the CLI gets for this run only: OpenCode merges OPENCODE_CONFIG_CONTENT over the user's own config and expands
 * {env:…}, so Space Control joins their MCP servers and the token stays in the env. A user's own OPENCODE_CONFIG_CONTENT wins.
 */
export function sessionEnvironment(cli: DesktopCli, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (cli !== "opencode" || !env.SPACE_CONTROL_TOKEN || !env.SPACE_CONTROL_ENDPOINT || env.OPENCODE_CONFIG_CONTENT) return {};
  return { OPENCODE_CONFIG_CONTENT: JSON.stringify({ mcp: { servers: { space_control: { type: "remote", url: env.SPACE_CONTROL_ENDPOINT,
    headers: { "x-space-control-token": "{env:SPACE_CONTROL_TOKEN}" } } } } }) };
}

/** The pane's launch arguments, as the server wrapper maps them: a fresh Claude session takes the id the API will resume. */
/**
 * Phase 4.8: the server's Space MCP dispatcher (Finn, `space-mcp-dispatcher.mjs --desktop`) from this install with this Node, for
 * a Space pane of a runtime it serves (Codex, Claude); it reads the pane's SPACE_* variables. Null outside such a pane or install.
 */
export function spaceDispatcher(env: NodeJS.ProcessEnv, script = fileURLToPath(new URL("../../../deploy/space-mcp-dispatcher.mjs", import.meta.url))):
  { command: string; args: string[] } | null {
  return env.SPACE_CLI_RUNTIME_ID && existsSync(script) ? { command: process.execPath, args: [script, "--desktop"] } : null;
}

export function launchArguments(cli: DesktopCli, args: string[], env: NodeJS.ProcessEnv): string[] {
  const extra: string[] = [];
  // Space Control for this session only (Phase 4.2/4.8): a per-run option beside the user's own MCP servers, never written
  // to their settings; the token stays in the env (Claude and Qoder expand ${VAR}, Codex reads env_http_headers), never in argv.
  // OpenCode takes it through the env (sessionEnvironment). Gemini (agy) has no per-run MCP option: its servers live only in
  // ~/.gemini/config/mcp_config.json, which `agy mcp add` rewrites. Codex and Claude also get the Space MCP dispatcher (spaceDispatcher).
  const control = Boolean(env.SPACE_CONTROL_TOKEN && env.SPACE_CONTROL_ENDPOINT);
  const tools = control ? spaceDispatcher(env) : null;
  if (cli === "codex") {
    // Codex gives a stdio MCP server only the variables named in env_vars: the pane's SPACE_* names, never their values.
    const dispatcher = tools ? ["-c", `mcp_servers.space_dispatcher.command=${JSON.stringify(tools.command)}`,
      "-c", `mcp_servers.space_dispatcher.args=${JSON.stringify(tools.args)}`,
      "-c", `mcp_servers.space_dispatcher.env_vars=${JSON.stringify(Object.keys(env).filter((name) => name.startsWith("SPACE_")).sort())}`] : [];
    return control ? ["-c", `mcp_servers.space_control.url=${JSON.stringify(env.SPACE_CONTROL_ENDPOINT)}`,
      "-c", 'mcp_servers.space_control.env_http_headers={"x-space-control-token"="SPACE_CONTROL_TOKEN"}', ...dispatcher, ...args] : args;
  }
  if (cli === "qoder") {
    // Qoder takes Claude's --mcp-config JSON; shortcut: its ${VAR} in an HTTP header is unproven live (a signed-out qodercli exits
    // before MCP starts), and an unexpanded one only gets a 401.
    return control ? ["--mcp-config", JSON.stringify({ mcpServers: { space_control: { type: "http", url: env.SPACE_CONTROL_ENDPOINT,
      headers: { "x-space-control-token": "${SPACE_CONTROL_TOKEN}" } } } }), ...args] : args;
  }
  // OpenCode 2 otherwise starts a per-user background service that stays after the pane and the app are closed.
  if (cli === "opencode") {
    return ["--standalone", ...((args.length === 0 || args[0] === "--continue") && env.SPACE_CLI_SESSION_ID ? ["--session", opencodeNativeSessionId(env.SPACE_CLI_SESSION_ID)] : args)];
  }
  if (cli !== "claude") return args;
  if (control) {
    extra.push("--mcp-config", JSON.stringify({ mcpServers: { space_control: { type: "http", url: "${SPACE_CONTROL_ENDPOINT}",
      headers: { "x-space-control-token": "${SPACE_CONTROL_TOKEN}" } }, ...(tools ? { space_dispatcher: { type: "stdio", ...tools } } : {}) } }));
  }
  if (env.SPACE_CLAUDE_SESSION_ID && !args.includes("--resume") && !args.includes("--session-id")) extra.push("--session-id", env.SPACE_CLAUDE_SESSION_ID);
  if (env.SPACE_CLAUDE_MODEL && !args.includes("--model")) extra.push("--model", env.SPACE_CLAUDE_MODEL);
  if (env.SPACE_CLAUDE_EFFORT && !args.includes("--effort")) extra.push("--effort", env.SPACE_CLAUDE_EFFORT);
  return [...extra, ...args];
}

function signedIn(binary: string, profile: CliProfile, env: NodeJS.ProcessEnv, check?: TurnCheck): Promise<{ ok: boolean; stdout: string }> {
  const status = profile.status;
  if (profile.turn && check) return turnSignedIn(binary, profile.turn, env, check);
  if (!status) return Promise.resolve({ ok: true, stdout: "" });
  return new Promise((resolve) => {
    execFile(binary, status, { env, encoding: "utf8", timeout: 20_000, windowsHide: true }, (error, stdout) => resolve({ ok: !error && !profile.signedOut?.(stdout ?? ""), stdout: stdout ?? "" }));
  });
}

/** Where a passed turn is remembered (a file's time, no answer and no token), and whether to ask again regardless. */
export interface TurnCheck { mark: string | null; fresh: boolean; now?: number }

/** A passed turn counts for 6 hours (the API asks every 5 minutes); a failed one is not remembered, and costs no quota. */
export const TURN_READY_MS = 6 * 3_600_000;

async function turnSignedIn(binary: string, turn: (prompt: string) => string[], env: NodeJS.ProcessEnv, check: TurnCheck): Promise<{ ok: boolean; stdout: string }> {
  const now = check.now ?? Date.now();
  if (check.mark && !check.fresh) {
    try {
      if (now - statSync(check.mark).mtimeMs < TURN_READY_MS) return { ok: true, stdout: "" };
    } catch { /* not checked yet */ }
  }
  const code = `SPACE_OK_${randomBytes(8).toString("hex")}`;
  const ok = await new Promise<boolean>((resolve) => {
    execFile(binary, turn(`Reply with exactly ${code} and no other text. Do not use tools.`),
      { env, encoding: "utf8", timeout: 120_000, maxBuffer: 1024 * 1024, windowsHide: true }, (error, stdout) => resolve(!error && (stdout ?? "").includes(code)));
  });
  if (check.mark) {
    if (ok) {
      mkdirSync(dirname(check.mark), { recursive: true });
      writeFileSync(check.mark, "");
      utimesSync(check.mark, now / 1000, now / 1000);
    } else rmSync(check.mark, { force: true });
  }
  // stdout stays empty: the observation digest must not change with each turn's code.
  return { ok, stdout: "" };
}

/** Runs one adapter call; returns the exit code (the TUI's own, or the contract's). */
export async function runAdapter(cli: DesktopCli, args: string[], env: NodeJS.ProcessEnv): Promise<number> {
  const profile = profiles[cli];
  const tools = env.SPACE_DESKTOP_CLI_TOOLS;
  const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  // The API's probes run without a terminal and keep the plain "not installed" answer.
  const childEnv = cliEnvironment(env, userInfo().username);
  const binary = installedBinary(cli, env, tools) ?? (interactive && tools ? await offerInstall(cli, tools, childEnv) : null);
  const action = args[0];
  // No CLI is no sign-in, not a failed check: a failed check keeps the sign-in pane, which offers the install, from opening.
  if (!binary && action === "credential-observation") {
    process.stdout.write("OBSERVATION:MISSING\n");
    return 0;
  }
  if (!binary) {
    process.stderr.write(`${profile.binary ?? cli} is not installed on this computer; install it, then open the pane again.\n`);
    return NOT_INSTALLED_EXIT;
  }
  const mark = tools ? join(tools, ".signed-in", cli) : null;
  if (action === "credential-status") {
    if ((await signedIn(binary, profile, childEnv, { mark, fresh: false })).ok) process.stdout.write("READY\n");
    return 0;
  }
  if (action === "credential-observation") {
    // A digest of the status answer (no token in it) changes when the account or sign-in changes.
    const status = await signedIn(binary, profile, childEnv, { mark, fresh: false });
    process.stdout.write(status.ok ? `OBSERVATION:${createHash("sha256").update(`${cli}\0${status.stdout}`).digest("hex")}\n` : "OBSERVATION:MISSING\n");
    return 0;
  }
  if (action === "models") {
    // The API's catalog run passes only PATH and locale; the CLI still needs its home (cliEnvironment).
    process.stdout.write(await modelsTsv(cli, (listArgs) => new Promise((resolve) => {
      execFile(binary, listArgs, { env: childEnv, encoding: "utf8", timeout: 20_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true },
        (error, stdout) => resolve(error ? "" : stdout ?? ""));
    })));
    return 0;
  }
  if (serverOnlyActions.has(action ?? "") || action?.startsWith("history-purge-")) {
    // The server wrapper's own actions are never CLI arguments: started as one, a CLI would take the word as a prompt.
    process.stderr.write(`${action} is not available in the desktop app.\n`);
    return 2;
  }
  if (action === "credential-smoke") {
    // shortcut: a CLI with a status command counts as verified when signed in, as in the public image; the turn CLIs ask again.
    if ((await signedIn(binary, profile, childEnv, { mark, fresh: true })).ok) process.stdout.write(`${profile.smokeMarker}\n`);
    return 0;
  }
  const npm = bundledNpm(process.execPath);
  // Updates run beside the pane's CLI and take effect at its next start; a failure only waits for the next day.
  if (tools && binary === appBinary(tools, cli, profile.binary)) void updateAppCli(cli, tools, npm ? npmRunner(npm, env, false) : null).catch(() => null);
  if (action === "login" && mark) rmSync(mark, { force: true });
  const finalArgs = action === "login" ? profile.login : launchArguments(cli, args, env);
  return new Promise((done) => {
    const child = spawn(binary, finalArgs, { env: action === "login" ? childEnv : { ...childEnv, ...sessionEnvironment(cli, env) }, stdio: "inherit" });
    const forward = (signal: NodeJS.Signals) => () => child.kill(signal);
    for (const signal of ["SIGTERM", "SIGHUP", "SIGINT"] as const) process.on(signal, forward(signal));
    child.on("error", (error) => {
      process.stderr.write(`${cli} could not start: ${error.message}\n`);
      done(1);
    });
    child.on("exit", (code, signal) => done(code ?? 128 + (signal ? osConstants.signals[signal] : 0)));
  });
}

/** npm as shipped with the app's Node (lib/node_modules on macOS/Linux, node_modules beside node.exe on Windows), or null. */
export function bundledNpm(nodePath: string, exists: (file: string) => boolean = existsSync): string | null {
  const folder = dirname(nodePath);
  return [join(folder, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"), join(folder, "node_modules", "npm", "bin", "npm-cli.js")]
    .find((file) => exists(file)) ?? null;
}

// Named on the screen and passed to npm, so a user .npmrc pointing elsewhere cannot make the screen wrong.
const NPM_REGISTRY = "https://registry.npmjs.org";

const ask = (question: string): Promise<string> => new Promise((resolve) => {
  const lines = createInterface({ input: process.stdin, output: process.stdout });
  lines.question(question, (answer) => { lines.close(); resolve(answer); });
});

/** Enter means yes; any other text declines, so a prompt typed into the pane never installs anything. */
export const acceptsInstall = (answer: string): boolean => /^(y(es)?)?$/i.test(answer.trim());

/**
 * Phase 4.4: a pane that opens a missing CLI says what would be downloaded and from where, and installs it into the app's own
 * folder with the bundled npm only after Enter or a "y" (no administrator rights, nothing outside that folder). Returns the binary or null.
 */
async function offerInstall(cli: DesktopCli, tools: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  const { npmPackage, release, binary = cli } = profiles[cli];
  if (release) {
    const found = await release().catch(() => null);
    if (!found) return null;
    process.stdout.write(`\r\n${binary} is not installed on this computer.\r\n  Release: ${binary} ${found.version}\r\n  From:    ${found.url}\r\n` +
      `  Check:   ${found.checksum ? `${found.checksum.split(":")[0]?.toUpperCase()} published by the vendor` : "none published; HTTPS from the vendor's own server"}\r\n` +
      `  Into:    ${tools} (this app only, no administrator rights)\r\n`);
    if (!acceptsInstall(await ask("Install it now? [Y/n] "))) return null;
    try {
      await installArchive(join(tools, cli), found, binary);
    } catch (error) {
      process.stderr.write(`Installing ${binary} failed: ${(error as Error).message}\n`);
      return null;
    }
    const installed = appBinary(tools, cli, binary);
    return installed && executable(installed) ? installed : null;
  }
  const npm = bundledNpm(process.execPath);
  if (!npm || !npmPackage) return null;
  process.stdout.write((cli === "opencode" ? "\r\nWelcome. OpenCode is a free AI coding agent: no account or card needed.\r\n\r\n  1. Press Enter to install it (about 30 seconds).\r\n" +
    "  2. Type what you want done, for example: Create hello.md with a short greeting.\r\n\r\nHelp for the whole app: Workspace > Utilities > Help.\r\n" : "") +
    `\r\n${cli} is not installed on this computer.\r\n  Package: ${npmPackage}\r\n  From:    ${NPM_REGISTRY}\r\n` +
    `  Into:    ${tools} (this app only, no administrator rights)\r\n\r\n`);
  if (!acceptsInstall(await ask("Install it now? [Y/n] "))) return null;
  const installed = await installCli(cli, tools, npmRunner(npm, env, true));
  if (!installed) process.stderr.write(`Installing ${npmPackage} failed.\n`);
  return installed && executable(installed) ? installed : null;
}

export type NpmRunner = (args: string[]) => Promise<{ code: number; stdout: string }>;

function npmRunner(npm: string, env: NodeJS.ProcessEnv, show: boolean): NpmRunner {
  return (args) => new Promise((done) => {
    let stdout = "";
    const child = spawn(process.execPath, [npm, ...args, "--registry", NPM_REGISTRY, "--no-fund", "--no-audit"],
      { env: childProcessEnv(env), stdio: show ? "inherit" : ["ignore", "pipe", "ignore"], windowsHide: true });
    child.stdout?.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });
    child.on("error", () => done({ code: 1, stdout })).on("exit", (code) => done({ code: code ?? 1, stdout }));
  });
}

/**
 * Installs the CLI's package into a new version folder and then switches `current` (a rename), so a pane already running the
 * previous version keeps its files, as the server's update does (docs/agents/cli-upgrades.md). Returns the new binary or null.
 */
export async function installCli(cli: DesktopCli, tools: string, npm: NpmRunner): Promise<string | null> {
  const { npmPackage } = profiles[cli];
  if (!npmPackage) return null;
  const home = join(tools, cli);
  const staging = join(home, `.new-${process.pid}`);
  rmSync(staging, { recursive: true, force: true });
  if ((await npm(["install", "--prefix", staging, npmPackage])).code !== 0) {
    rmSync(staging, { recursive: true, force: true });
    return null;
  }
  const name = npmPackage.replace(/(.)@[^/]*$/, "$1");
  placeVersion(home, staging, (JSON.parse(readFileSync(join(staging, "node_modules", name, "package.json"), "utf8")) as { version: string }).version);
  return appBinary(tools, cli, profiles[cli].binary);
}

const readCurrent = (home: string) => {
  try {
    return readFileSync(join(home, "current"), "utf8").trim();
  } catch {
    return null;
  }
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Phase 4.5: a CLI this app installed updates itself at most once a day, with no question (operator rule 1/11, cli-upgrades.md);
 * the same package spec as the install, so OpenCode stays on major 2 as on the server. A CLI the user installed is left alone.
 */
export async function updateAppCli(cli: DesktopCli, tools: string, npm: NpmRunner | null, now = Date.now(), fetchTo = download): Promise<string | null> {
  const home = join(tools, cli);
  const stamp = join(home, "checked");
  try {
    if (now - statSync(stamp).mtimeMs < DAY_MS) return null;
  } catch { /* never checked */ }
  writeFileSync(stamp, "");
  utimesSync(stamp, now / 1000, now / 1000);
  const { npmPackage, release, binary = cli } = profiles[cli];
  if (release) {
    const found = await release();
    if (!found || found.version === readCurrent(home)) return null;
    await installArchive(home, found, binary, fetchTo);
    return appBinary(tools, cli, binary);
  }
  if (!npmPackage || !npm) return null;
  const view = await npm(["view", npmPackage, "version", "--json"]);
  if (view.code !== 0) return null;
  // A range spec ("@opencode/cli@2") lists every matching version; the newest is last.
  const versions = ([] as string[]).concat(JSON.parse(view.stdout) as string | string[]);
  const latest = versions.at(-1);
  return latest && latest !== readCurrent(home) ? installCli(cli, tools, npm) : null;
}

const self = fileURLToPath(import.meta.url);
// realpath: the install may reach this file through a symlink.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(self)) {
  const [cli, ...args] = process.argv.slice(2);
  if (!isDesktopCli(cli)) {
    process.stderr.write("usage: node desktop-cli-adapter.js <cli> [args]\n");
    process.exit(2);
  }
  runAdapter(cli, args, process.env).then((code) => process.exit(code));
}
