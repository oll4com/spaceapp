import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

// The executors left app.ts (ARCH-001 step 45); the real command runs sudo, so spawn and the last-good file are faked.
const spawn = vi.hoisted(() => vi.fn());
const writeFile = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../src/safe-child-process.js", async (importOriginal) => ({ ...await importOriginal<object>(), spawn }));
vi.mock("node:fs/promises", async (importOriginal) => ({ ...await importOriginal<object>(), writeFile }));

const { createCliModelsExecutors } = await import("../src/cli-models-executors.js");

function fakeChild(stdout: string) {
  const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: vi.fn() });
  setImmediate(() => { child.stdout.emit("data", stdout); child.emit("close", 0); });
  return child;
}

describe("createCliModelsExecutors", () => {
  const dirs: string[] = [];
  const tempDir = () => { const dir = mkdtempSync(join(tmpdir(), "cli-models-")); dirs.push(dir); return dir; };
  afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

  it("runs each runtime's models command once, caches it and keeps one executor per runtime", async () => {
    spawn.mockImplementation(() => fakeChild("model-a\nmodel-b\n"));
    // Its own state dir: the default one is the live /opt/spaceapp/var, whose last-good file would answer instead.
    const stateDir = tempDir();
    const executor = createCliModelsExecutors(stateDir);
    expect(executor("cli:kimi")).toBe(executor("cli:kimi"));

    expect(await executor("cli:kimi")()).toBe("model-a\nmodel-b\n");
    expect(await executor("cli:kimi")()).toBe("model-a\nmodel-b\n");
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(spawn.mock.calls[0]!.slice(0, 2)).toEqual(["/usr/bin/sudo", ["-n", "/opt/spaceapp/bin/space-cli-vpn-broker", "exec", "cli:kimi", "models"]]);
    expect(writeFile).toHaveBeenCalledWith(`${stateDir}/kimi-models.last-good.json`, expect.stringContaining("model-a"), "utf8");

    await executor("cli:deepseek")();
    expect(spawn.mock.calls[1]![1]).toEqual(["-n", "-u", "spaceapp-user", "--", "/opt/spaceapp/bin/deepseek-vscode-parity", "--run-inner", "models"]);
    expect(createCliModelsExecutors(stateDir)("cli:kimi")).not.toBe(executor("cli:kimi"));
  });

  it("answers from the kept last-good catalog until the daily check runs the command", async () => {
    spawn.mockReset().mockImplementation(() => fakeChild("model-new\n"));
    const stateDir = tempDir();
    writeFileSync(join(stateDir, "kimi-models.last-good.json"), JSON.stringify({ models: "model-kept\n" }));
    const executor = createCliModelsExecutors(stateDir)("cli:kimi");
    expect(await executor()).toBe("model-kept\n");
    expect(spawn).not.toHaveBeenCalled();
    expect(await executor(true)).toBe("model-new\n");
    expect(await executor()).toBe("model-new\n");
    expect(spawn).toHaveBeenCalledTimes(1);
  });
});
