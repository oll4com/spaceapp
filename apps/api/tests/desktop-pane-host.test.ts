import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CliHostClient } from "@space/cli-host";
import { conptyCommand, spawnConpty, startDesktopPaneHost } from "../src/desktop-pane-host.js";

describe("desktop pane host (Windows, Φ1-4 part 3)", () => {
  it("starts a CLI directly and a .cmd launcher through cmd.exe", () => {
    expect(conptyCommand({ command: "C:\\Tools\\agy.exe", args: ["--version"] })).toEqual(["C:\\Tools\\agy.exe", ["--version"]]);
    expect(conptyCommand({ command: "C:\\a b\\cli-bin\\claude-vscode-parity.CMD", args: ["x", "b c&d", "C:\\dir\\"] }))
      .toEqual(["cmd.exe", '/d /s /c ""C:\\a b\\cli-bin\\claude-vscode-parity.CMD" "x" "b c&d" "C:\\dir\\\\""']);
    // cli-runtimes reports a launcher by its extensionless forward-slash path; ConPTY gets its .cmd with backslashes.
    expect(conptyCommand({ command: "C:/a b/cli-bin/codex-vscode-parity", args: ["resume"] }, (path) => path === "C:/a b/cli-bin/codex-vscode-parity.cmd"))
      .toEqual(["cmd.exe", '/d /s /c ""C:\\a b\\cli-bin\\codex-vscode-parity.cmd" "resume""']);
    for (const bad of ['a"b&c', "%PATH%", "!x!", "a\nb"]) expect(() => conptyCommand({ command: "C:\\l.cmd", args: [bad] })).toThrow(/cannot take/);
  });

  it("serves the cli-host protocol and runs a session without a shell in between", async () => {
    const socket = join(mkdtempSync(join(tmpdir(), "dph-")), "pane-host.sock");
    const host = await startDesktopPaneHost(socket, spawnConpty);
    const client = new CliHostClient({ socketPath: socket });
    try {
      let output = "";
      const done = new Promise<void>((resolve) => {
        void client.attach({
          identity: { cliSessionId: "s1", paneId: "p1", roomId: "r1", runtimeId: "cli:test", codexThreadId: null, modelId: null, reasoningEffort: null },
          spawn: { command: "/bin/echo", args: ["space-pane-ok"], cwd: tmpdir(), env: { PATH: "/usr/bin:/bin" }, cols: 80, rows: 24 }
        }, (event) => { if (event.type === "output") output += event.data; if (output.includes("space-pane-ok")) resolve(); });
      });
      await done;
      expect(output).toContain("space-pane-ok");
    } finally {
      await client.close();
      await host.close();
    }
  });
});
