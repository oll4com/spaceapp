// SpaceApp Native on Windows: the supervisor writes `<cli>-vscode-parity.cmd` launchers, which CreateProcess (execFile, ConPTY)
// cannot start; cli-runtimes reports them by their extensionless path so every `endsWith("/<cli>-vscode-parity")` check holds.
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * The cmd.exe argument line for a `.cmd`/`.bat` launcher (or an extensionless path whose `.cmd` exists), or null when `command`
 * runs directly. One line, `/d /s /c ""<launcher>" "<arg>" …"`, since `/c` alone drops the first and last quote once there are
 * more than two; the caller passes it verbatim (node-pty's string args, child_process `windowsVerbatimArguments`).
 */
export function cmdLauncherLine(command: string, args: readonly string[], exists: (path: string) => boolean = existsSync): string | null {
  // format: file-path
  const launcher = /\.(cmd|bat)$/i.test(command) ? command : !/\.[^\\/.]+$/.test(command) && exists(`${command}.cmd`) ? `${command}.cmd` : null;
  if (launcher === null) return null;
  // cmd.exe expands %…% and !…! even inside quotes, and an escaped `\"` still flips its quoting, which would bare & | < > ^;
  // launcher arguments are flags, ids and Space Control's MCP JSON, never prompt text.
  const unsafe = [launcher, ...args].find((arg) => /[%!\r\n]/.test(arg) || (arg.includes('"') && /[&|<>^()]/.test(arg)));
  if (unsafe !== undefined) throw new Error(`A Windows CLI launcher cannot take this argument: ${JSON.stringify(unsafe)}`);
  // The CLI's own argv parser (MSVCRT rules): `"` as `\"`, and backslashes before a quote doubled.
  const quote = (arg: string) => `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1")}"`;
  const quoted = [launcher.replaceAll("/", "\\"), ...args].map(quote).join(" ");
  return `/d /s /c "${quoted}"`;
}

/** The credential agent's socket next to the pane host's; a Windows pipe name holds no folder, so it gets a suffix instead. */
export function credentialAgentSocket(paneHostSocket: string): string {
  // format: file-path
  return /^\\\\[.?]\\pipe\\/i.test(paneHostSocket) ? `${paneHostSocket}-credentials` : join(dirname(paneHostSocket), "credentials.sock");
}
