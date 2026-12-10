import { describe, expect, it, vi } from "vitest";
import type { Pane } from "@space/contracts";
import { askSetupFirstQuestion, SETUP_FIRST_QUESTION_PROMPT } from "../src/setup-first-question.js";

const pane = (over: Partial<Pane> = {}) => ({ id: "pane:a", mode: "TERMINAL", terminalRuntimeId: "cli:opencode", isClosed: false, ...over }) as Pane;
const deps = (panes: Pane[], states: string[]) => ({
  listPanes: vi.fn(async () => panes),
  hasSession: vi.fn(async () => true),
  start: vi.fn(async () => undefined),
  inspect: vi.fn(async () => ({ state: states.shift() ?? "IDLE" })),
  send: vi.fn(async () => undefined),
  sleep: async () => undefined
});

describe("askSetupFirstQuestion", () => {
  it("types the A-D question into the starter agent pane and times the first answer", async () => {
    const d = deps([pane({ id: "pane:shell", terminalRuntimeId: "cli:root" }), pane()], ["IDLE", "WORKING", "WORKING", "WAITING_FOR_INPUT"]);
    const seconds = await askSetupFirstQuestion(d, "room:start", "trace:1", Date.now() - 42_000);
    expect(d.send).toHaveBeenCalledWith(expect.objectContaining({ id: "pane:a" }), SETUP_FIRST_QUESTION_PROMPT, "trace:1");
    expect(SETUP_FIRST_QUESTION_PROMPT).toMatch(/A\).*B\).*C\).*D\)/);
    expect(seconds).toBeGreaterThanOrEqual(42);
  });

  it("does nothing without an agent pane, and reports no time when the agent never got busy", async () => {
    const none = deps([pane({ terminalRuntimeId: "cli:root" })], []);
    expect(await askSetupFirstQuestion(none, "room:start", "trace:1")).toBeNull();
    expect(none.send).not.toHaveBeenCalled();
    const idle = deps([pane()], []);
    expect(await askSetupFirstQuestion(idle, "room:start", "trace:1", Date.now(), 5)).toBeNull();
  });
});
