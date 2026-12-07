import { describe, expect, it, vi } from "vitest";
import type { Pane } from "@space/contracts";
import { isFanoutPromptPane, promptWhenReady } from "../src/pane-fanout-prompt.js";

const pane = (over: Partial<Pane> = {}) => ({ id: "pane:a", mode: "TERMINAL", terminalRuntimeId: "cli:claude", ...over }) as Pane;

describe("promptWhenReady", () => {
  it("starts a pane without a session, waits for its prompt, then sends once", async () => {
    const states = ["UNKNOWN", "RUNNING", "IDLE"];
    const deps = { hasSession: vi.fn(async () => false), start: vi.fn(async () => undefined),
      inspect: vi.fn(async () => ({ state: states.shift() ?? "IDLE" })), send: vi.fn(async () => ({ submitted: true })), sleep: async () => undefined };
    await expect(promptWhenReady(deps, pane(), "go", "trace:1")).resolves.toEqual({ submitted: true });
    expect(deps.start).toHaveBeenCalledOnce();
    expect(deps.inspect).toHaveBeenCalledTimes(3);
    expect(deps.send).toHaveBeenCalledExactlyOnceWith(pane(), "go", "trace:1");
  });

  it("never sends to a CLI that does not reach its prompt", async () => {
    const deps = { hasSession: async () => true, start: vi.fn(), inspect: async () => ({ state: "RUNNING" }), send: vi.fn(), sleep: async () => undefined };
    await expect(promptWhenReady(deps, pane(), "go", "trace:1", 0)).rejects.toThrow(/not sent/);
    expect(deps.start).not.toHaveBeenCalled();
    expect(deps.send).not.toHaveBeenCalled();
  });

  it("takes agent CLI panes only, never a root shell", () => {
    expect(isFanoutPromptPane(pane())).toBe(true);
    expect(isFanoutPromptPane(pane({ terminalRuntimeId: "cli:root" }))).toBe(false);
    expect(isFanoutPromptPane(pane({ mode: "FILES", terminalRuntimeId: null }))).toBe(false);
  });
});
