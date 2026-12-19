import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { detectCommand } from "../src/cli-runtimes.js";
import { cmdLauncherLine, credentialAgentSocket } from "../src/windows-cli.js";

describe("SpaceApp Native on Windows: .cmd launchers", () => {
  it("finds a launcher by its .cmd and names it by the extensionless forward-slash path", async () => {
    const bin = mkdtempSync(join(tmpdir(), "wcli-"));
    writeFileSync(join(bin, "claude-vscode-parity.cmd"), "@echo off\r\n");
    writeFileSync(join(bin, "codex-vscode-parity"), "#!/bin/sh\n", { mode: 0o755 });
    expect(await detectCommand(bin, "claude-vscode-parity", "win32")).toBe(`${bin}/claude-vscode-parity`);
    expect(await detectCommand(bin, "codex-vscode-parity", "win32")).toBeNull();
    expect(await detectCommand(bin, "claude-vscode-parity", "linux")).toBeNull();
    expect(await detectCommand(bin, "codex-vscode-parity", "linux")).toBe(join(bin, "codex-vscode-parity"));
  });

  it("runs an extensionless launcher through its .cmd and leaves executables alone", () => {
    const exists = (path: string) => path === "C:/Users/a b/cli-bin/claude-vscode-parity.cmd";
    expect(cmdLauncherLine("C:/Users/a b/cli-bin/claude-vscode-parity", ["credential-status"], exists))
      .toBe('/d /s /c ""C:\\Users\\a b\\cli-bin\\claude-vscode-parity.cmd" "credential-status""');
    expect(cmdLauncherLine("C:/Users/a b/cli-bin/codex-vscode-parity", ["models"], exists)).toBeNull();
    expect(cmdLauncherLine("C:\\node\\node.exe", [], () => true)).toBeNull();
    // Space Control's MCP JSON (desktop-cli-adapter launchArguments) reaches the CLI whole: quotes escaped the MSVCRT way.
    const json = JSON.stringify({ mcpServers: { space_control: { url: "${SPACE_CONTROL_ENDPOINT}" } } });
    expect(cmdLauncherLine("C:\\t\\claude.cmd", ["--mcp-config", json, "C:\\x\\\"y"]))
      .toBe('/d /s /c ""C:\\t\\claude.cmd" "--mcp-config" "{\\"mcpServers\\":{\\"space_control\\":{\\"url\\":\\"${SPACE_CONTROL_ENDPOINT}\\"}}}" "C:\\x\\\\\\"y""');
    expect(() => cmdLauncherLine("C:\\t\\claude.cmd", ['{"a":"b&c"}'])).toThrow(/cannot take/);
  });

  it("puts the credential agent next to the pane host: a folder on Unix, a suffixed pipe on Windows", () => {
    expect(credentialAgentSocket("/run/space/pane-host.sock")).toBe("/run/space/credentials.sock");
    expect(credentialAgentSocket("\\\\.\\pipe\\spaceapp-pane-host-0a1b")).toBe("\\\\.\\pipe\\spaceapp-pane-host-0a1b-credentials");
  });
});
