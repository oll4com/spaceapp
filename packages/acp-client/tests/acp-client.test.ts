import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { runAcpPrompt, type RunAcpPromptOptions } from "../src/index.js";

const agent = fileURLToPath(new URL("./fixtures/fake-acp-agent.mjs", import.meta.url));

function run(mode: string, overrides: Partial<RunAcpPromptOptions> = {}) {
  return runAcpPrompt({
    launch: { command: process.execPath, args: [agent], cwd: "/tmp", env: { ...process.env, FAKE_ACP_MODE: mode } },
    prompt: "world",
    clientInfo: { name: "space-test", version: "0" },
    timeoutMs: 10_000,
    maxTextBytes: 1_000,
    ...overrides
  });
}

describe("runAcpPrompt", () => {
  it("runs initialize, session/new and session/prompt and keeps only the agent's message text", async () => {
    await expect(run("ok")).resolves.toEqual({ sessionId: "sess-/tmp", stopReason: "end_turn", text: "Hello world" });
  });

  it("fails closed on a permission request without a handler and passes a handler's choice", async () => {
    expect((await run("permission")).text).toBe(JSON.stringify({ outcome: "selected", optionId: "no" }));
    const seen: string[] = [];
    const allowed = await run("permission", { onPermission: async (request) => {
      seen.push(request.toolCall.title ?? "");
      return { outcome: "selected", optionId: "yes" };
    } });
    expect(allowed.text).toBe(JSON.stringify({ outcome: "selected", optionId: "yes" }));
    expect(seen).toEqual(["Edit file"]);
  });

  it("refuses an option the agent did not offer", async () => {
    const result = await run("permission", { onPermission: async () => ({ outcome: "selected", optionId: "rm-rf" }) });
    expect(result.text).toBe(JSON.stringify({ outcome: "selected", optionId: "no" }));
  });

  it("answers client methods Space does not offer with method-not-found", async () => {
    expect((await run("fs")).text).toBe("-32601");
  });

  it("rejects another protocol version, an agent exit, an oversized answer and a relative command", async () => {
    await expect(run("old-protocol")).rejects.toThrow(/protocol version 0/);
    await expect(run("exit")).rejects.toThrow(/exited with code 3/);
    await expect(run("ok", { maxTextBytes: 3 })).rejects.toThrow(/byte limit/);
    await expect(run("ok", { launch: { command: "node", args: [agent], cwd: "/tmp" } })).rejects.toThrow(/absolute/);
  });

  it("sends session/cancel on abort and returns the agent's cancelled stop", async () => {
    const controller = new AbortController();
    const pending = run("hang", { signal: controller.signal, onUpdate: () => {} });
    setTimeout(() => controller.abort(), 300);
    await expect(pending).resolves.toMatchObject({ stopReason: "cancelled", text: "" });
  });

  it("times out a silent agent", async () => {
    await expect(run("hang", { timeoutMs: 300 })).rejects.toThrow(/timed out/);
  });
});
