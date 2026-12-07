import { describe, expect, it, vi } from "vitest";
import { NOUS_GEMINI_BATCH_NOTE, turnRunner } from "../src/nous/wiring.js";

// Queue 3/12 REVIEW: fallback turns made 41.3 own calls vs Claude's 8.2; Codex and Antigravity's Claude had no turn-shape note, and ~15 of a turn's calls re-read what the prompt shows.
describe("the turn-shape note on routes not run by a Claude runner", () => {
  it("joins Gemini, Antigravity's Claude and Codex turns, never Claude Code's or OpenCode's", async () => {
    const run = vi.fn(async () => ({ text: "ok", isError: false, costUsd: null, tokens: null }));
    const options = { config: { cliApiBaseUrl: "https://space.example:4911" }, apiBaseUrl: "https://space.example:4911", auth: { sessionSecret: "s".repeat(64) } } as never;
    const turn = { owner: "user:operator", turnId: "nous_turn:0123456789abcdef01234567", reason: "STANDING", system: "You are Nous.", prompt: "do it" } as never;
    const routes = [["gemini", "gemini-4-neon-high"], ["gemini", "claude-sonnet-5-5-medium"], ["codex", "gpt-6.1-sol"], ["claude", "claude-sonnet-5-5"], ["opencode", "claude-sonnet-5-5"]];
    for (const [provider, model] of routes) await turnRunner(options, { run, unavailable: async () => null } as never, (async () => ({ provider, model, effort: "medium", fallbackModel: null })) as never, async () => false)(turn, new AbortController().signal);
    expect(run.mock.calls.map((call) => (call as unknown as [{ system: string }])[0].system.includes(NOUS_GEMINI_BATCH_NOTE))).toEqual([true, true, true, false, false]);
    expect(NOUS_GEMINI_BATCH_NOTE).toContain("read with a tool only what no section shows, and read nothing twice in a turn unless a call of yours changed it");
  });
});
