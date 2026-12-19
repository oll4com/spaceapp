import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createPublicCredentialHost } from "../src/cli-auth-transfer.js";
import { runCredentialAction, startDesktopCredentialAgent } from "../src/desktop-credential-agent.js";

// A Unix socket path has a ~104-byte limit, which a deep TMPDIR can pass.
const root = mkdtempSync("/tmp/dca-");
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("desktop credential agent", () => {
  it("answers the API's credential check with the launcher's result and refuses anything else", async () => {
    const bin = join(root, "cli-bin");
    const run = join(root, "run");
    mkdirSync(bin);
    mkdirSync(run);
    writeFileSync(join(bin, "claude-vscode-parity"), '#!/bin/sh\n[ "$1" = credential-status ] && echo READY && exit 0\nexit 3\n');
    chmodSync(join(bin, "claude-vscode-parity"), 0o755);
    const server = await startDesktopCredentialAgent(join(run, "credentials.sock"), bin);
    try {
      const host = createPublicCredentialHost({ publicDistribution: true, cliEnabled: true, cliHostSocketPath: join(run, "pane-host.sock") });
      await expect(host?.run(join(bin, "claude-vscode-parity"), "credential-status")).resolves.toEqual({ exitCode: 0, stdout: "READY\n" });
      await expect(host?.run(join(bin, "claude-vscode-parity"), "credential-smoke")).resolves.toEqual({ exitCode: 3, stdout: "" });
      await expect(runCredentialAction({ command: "claude-vscode-parity", action: "agent-tools" }, bin)).resolves.toEqual({ exitCode: 64, stdout: "FAILED bad-request\n" });
      await expect(runCredentialAction({ command: "../sh", action: "credential-status" }, bin)).resolves.toEqual({ exitCode: 64, stdout: "FAILED bad-request\n" });
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
