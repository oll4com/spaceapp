import { describe, expect, it } from "vitest";
import { CODE_MODEL_RULE, renderTaskModels as render, TASK_MODELS, taskModelOrder as order } from "../src/nous/model-routing.js";
import { NOUS_PERSONA } from "../src/nous/service.js";
import { nousProviderAdvice, type NousProviderRoom } from "../src/nous/tokens.js";
import { nousUtilization, quotaLimit as quotaLimitText, renderNousUtilization, SWEEP_PANE_MODEL, sweepModel, sweepPaneType } from "../src/nous/utilization.js";

const room = (key: string, nowLeft: number | null, extra: Partial<NousProviderRoom> = {}): NousProviderRoom =>
  ({ key, name: key, provider: null, accounts: 2, nowLeft, lefts: nowLeft === null ? [] : [nowLeft, nowLeft], atReset: null, pace: null, points: null, ...extra } as NousProviderRoom);
const ahead = { pace: "AHEAD", atReset: { percent: 0, resetAt: "2026-12-03T00:00:00.000Z" } } as Partial<NousProviderRoom>;
const taskModelOrder = (rooms: NousProviderRoom[]) => order(rooms, nousProviderAdvice(rooms).avoid);
const renderTaskModels = (rooms: NousProviderRoom[]) => render(rooms, nousProviderAdvice(rooms).avoid);
const NOT_CODE = /flash|gemini|neon|antigravity/i;

describe("operator 30/11: serious code only on Claude Opus or GPT-6 Astra", () => {
  it("never routes code or review to Flash 3.8 or Antigravity, whatever the quotas", () => {
    for (const task of ["code change", "review"] as const) expect(TASK_MODELS[task].map((model) => model.model)).toEqual(["claude-opus-5-5", "gpt-6-astra"]);
    const geminiOnly = [room("claude", 0), room("codex", 1), room("gemini", 100)];
    expect(taskModelOrder(geminiOnly)["code change"]).toEqual([]);
    expect(renderTaskModels(geminiOnly)).toContain("code change → none has room: waits for a reset;");
    expect(renderTaskModels(geminiOnly)).toContain("research → Gemini 4 Neon (gemini-4-neon)");
    expect(CODE_MODEL_RULE).toMatch(/never Gemini 3\.8 Flash, Antigravity \(Gemini 4 Neon\) or Z\.ai GLM for code/);
    expect(CODE_MODEL_RULE).not.toMatch(/Neon[^;]*when Claude/);
  });

  it("the persona states the same rule: no Neon fallback for code", () => {
    expect(NOUS_PERSONA).toContain("serious code changes in any app (security, architecture, Warm too) only on Claude Opus or GPT-6 Astra");
    expect(NOUS_PERSONA).toContain("never Gemini 3.8 Flash, Antigravity (Gemini 4 Neon) or Sol for them");
    expect(NOUS_PERSONA).not.toMatch(/Neon[^.;]*when Claude models are unavailable/);
  });

  it("puts Codex first for code while Claude Max is past its pace, and leaves out a spent pool (B4)", () => {
    expect(taskModelOrder([room("claude", 60, ahead), room("codex", 40)])["code change"].map((model) => model.model)).toEqual(["gpt-6-astra", "claude-opus-5-5"]);
    expect(taskModelOrder([room("claude", 60), room("codex", 0)])["code change"].map((model) => model.model)).toEqual(["claude-opus-5-5"]);
  });

  it("sweeps change code, so their pane is GPT-6 Astra only", () => {
    expect(Object.values(SWEEP_PANE_MODEL).some((model) => NOT_CODE.test(model))).toBe(false);
    expect([sweepPaneType([]), sweepPaneType(["claude", "gemini"]), sweepPaneType(["codex"])]).toEqual(["codex", "codex", null]);
    expect([sweepModel("gemini-4-neon"), sweepModel("gpt-6-astra")]).toEqual([false, true]);
  });
});

describe("B9: the Load push counts only code pools with real room", () => {
  it("names the quotas as the limit when Claude Max and Codex are spent or past their pace", () => {
    expect(quotaLimitText([room("claude", 50, ahead), room("codex", 0), room("gemini", 90)])).toBe(
      "quotas are the limit: claude (runs out before its reset), codex (no room now); more panes would only stop on their usage limits");
    expect(quotaLimitText([room("claude", 50, ahead), room("codex", 30)])).toBeNull();
    // Turbo outranks pace (20/12: no push for 100 min with Claude Max 93 % left); a spent pool still stops it.
    expect(quotaLimitText([room("claude", 50, ahead), room("codex", 0)], true)).toBeNull();
    expect(quotaLimitText([room("claude", 0), room("codex", 0)], true)).toContain("claude (no room now), codex (no room now)");
    expect(quotaLimitText([room("gemini", 0)])).toBeNull();
  });

  it("the world line says quotas are the limit instead of pushing the headroom", () => {
    const base = nousUtilization({ cpuPercent: 10, load5: 1, cores: 20, memTotalBytes: null, memAvailableBytes: null, swapPercent: null,
      psi: { cpu: null, memory: null, io: null }, tokens: null, panes: { working: 1, open: 10 }, helpers: null });
    const summary = { ...base, at: 0, target: 90, underForMs: 20 * 60_000, averages: { today: { value: 10, previous: null }, week: { value: 10 } } } as never;
    expect(renderNousUtilization(summary)).toContain("headroom 80%");
    const line = renderNousUtilization(summary, "quotas are the limit: claude (no room now), codex (no room now)");
    expect(line).toContain(": under the target, and quotas are the limit: claude (no room now), codex (no room now); Space pushes no more work");
    expect(line).not.toContain("headroom");
  });
});
