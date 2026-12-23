import { describe, expect, it, vi } from "vitest";
import { NOUS_GEMINI_BATCH_NOTE, turnRunner } from "../src/nous/wiring.js";
import { NOUS_FALLBACK_STEPS } from "../src/nous/turn-runner.js";
import { NOUS_NOTHING_NEW } from "../src/nous/service.js";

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

// Queue 10/12 REVIEW: GLM on OpenCode's free pool made 66 own calls per turn vs 16.4 allowed: the note skipped every OpenCode route and every route had 80 steps.
describe("the step budget of a turn on a route not run by Claude", () => {
  const options = { config: { cliApiBaseUrl: "https://space.example:4911" }, apiBaseUrl: "https://space.example:4911", auth: { sessionSecret: "s".repeat(64) } } as never;
  const turnOf = (reason: string) => ({ owner: "user:operator", turnId: "nous_turn:0123456789abcdef01234567", reason, system: "You are Nous.", prompt: "do it" }) as never;
  const runOn = async (run: ReturnType<typeof vi.fn>, provider: string, model: string, reason: string) =>
    turnRunner(options, { run, unavailable: async () => null } as never, (async () => ({ provider, model, effort: "high", fallbackModel: null })) as never, async () => false)(turnOf(reason), new AbortController().signal);

  it("gives GLM on OpenCode the turn-shape note and a background turn NOUS_FALLBACK_STEPS steps; Claude and the operator's own turns keep 80", async () => {
    const run = vi.fn(async () => ({ text: "ok", isError: false, costUsd: null, tokens: null }));
    await runOn(run, "opencode", "zai:glm-5.4", "INBOX");
    await runOn(run, "opencode", "claude-sonnet-5-5", "INBOX");
    await runOn(run, "claude", "claude-sonnet-5-5", "STANDING");
    await runOn(run, "opencode", "zai:glm-5.4", "OPERATOR");
    const calls = run.mock.calls.map((call) => (call as unknown as [{ system: string; maxTurns: number }])[0]);
    expect(calls.map((call) => call.system.includes(NOUS_GEMINI_BATCH_NOTE))).toEqual([true, false, false, true]);
    expect(calls.map((call) => call.maxTurns)).toEqual([NOUS_FALLBACK_STEPS, 80, 80, 80]);
    expect(NOUS_FALLBACK_STEPS).toBeLessThanOrEqual(16);
  });

  it("ends a background turn that used its budget quietly, so what is left waits for the next turn instead of a red failure", async () => {
    const run = vi.fn(async () => ({ text: "OpenCode stopped at the Nous turn limit.", isError: true, code: "TURN_LIMIT", costUsd: null, tokens: null }));
    expect(await runOn(run, "opencode", "zai:glm-5.4", "GOAL")).toMatchObject({ text: NOUS_NOTHING_NEW, isError: false });
    expect(await runOn(run, "claude", "claude-sonnet-5-5", "GOAL")).toMatchObject({ isError: true });
    const gemini = vi.fn(async () => ({ text: "Gemini Nous reached its tool call limit.", isError: true, code: "TURN_LIMIT", costUsd: null, tokens: null }));
    expect(await runOn(gemini, "gemini", "gemini-4-neon-high", "STANDING")).toMatchObject({ text: NOUS_NOTHING_NEW, isError: false });
  });
});
