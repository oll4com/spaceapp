import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { GatewayAccount } from "@space/contracts";
import { ProviderFailure } from "../src/asteroids-arena/providers.js";
import { cliExitOutcome } from "../src/cli-adapters/notices.js";
import { createWorkerCliMoveRunner } from "../src/chess/chess-cli.js";
import { councilModelNote, createCouncilModelCaller } from "../src/council/wiring.js";
import { ENGINEER_REVIEW_MODELS, runEngineerReviewPanel } from "../src/engineer-copilot/review-panel.js";

const reset = new Date(Date.now() + 3_600_000).toISOString();
const account = (planType: string, used: number) => ({ provider: "ANTIGRAVITY", status: "ACTIVE", planType, primaryWindow: { usedPercent: null, resetAt: null }, secondaryWindow: { usedPercent: null, resetAt: null },
  quotaGroups: [{ key: "gemini", primaryWindow: { usedPercent: 0, resetAt: null }, secondaryWindow: { usedPercent: used, resetAt: reset } }] }) as unknown as GatewayAccount;

describe("council CLI model failures", () => {
  it("reads what a CLI printed before a non-zero exit: an answer, a spent quota or a plain failure", () => {
    expect(cliExitOutcome("e2e4", "")).toBe("ANSWER");
    expect(cliExitOutcome("", "Claude Code has no available tokens/quota right now: the account quota is exhausted.\n")).toBe("QUOTA");
    expect(cliExitOutcome("RESOURCE_EXHAUSTED: 429", "")).toBe("QUOTA");
    expect(cliExitOutcome("", "authentication failed: account quota is exhausted")).toBe("QUOTA");
    expect(cliExitOutcome("", "Error: 401 Unauthorized\n")).toBe("FAILED");
    expect(cliExitOutcome("Error: 401 Unauthorized\n", "")).toBe("FAILED");
    expect(cliExitOutcome("", "")).toBe("FAILED");
  });

  it("offers a public install no Claude default, and gateway models only while a gateway answers", () => {
    const fresh = { instance: "stable", publicDistribution: true };
    expect(councilModelNote(fresh, "claude", true)).not.toBeNull();
    expect(councilModelNote(fresh, "codex", false)).not.toBeNull();
    expect(councilModelNote(fresh, "codex", true)).toBeNull();
    expect(councilModelNote({ instance: "stable" }, "claude", true)).toBeNull();
    expect(councilModelNote({ instance: "dev" }, "antigravity", true)).toBe("Runs only on the stable instance.");
  });

  it("does not offer codex models while the Codex pool is spent (23/12)", () => {
    const spent = "Codex has no tokens until 2026-12-26 21:59 UTC.";
    expect(councilModelNote({ instance: "stable" }, "codex", true, spent)).toBe(spent);
    expect(councilModelNote({ instance: "stable" }, "claude", true, spent)).toBeNull();
    expect(councilModelNote({ instance: "stable" }, "openrouter", true, spent)).toBeNull();
  });

  it("turns the worker's EXIT output and TIMEOUT code into ProviderFailure kinds", async () => {
    const dir = await mkdtemp(join(tmpdir(), "council-cli-"));
    const socketPath = join(dir, "worker.sock");
    const answers: Record<string, unknown> = {
      quota: { error: "Claude Code has no available tokens/quota right now.", code: "EXIT", stdout: "", stderr: "Claude Code has no available tokens/quota right now." },
      timeout: { error: "No answer within 180 s.", code: "TIMEOUT" },
      plain: { error: "cli:claude exited with code 1.", code: "EXIT", stdout: "", stderr: "" }
    };
    const server = createServer((request, response) => {
      let body = "";
      request.on("data", (chunk) => { body += chunk; });
      request.on("end", () => response.writeHead(502, { "content-type": "application/json" }).end(JSON.stringify(answers[JSON.parse(body).prompt])));
    });
    await new Promise<void>((resolve) => server.listen(socketPath, resolve));
    const call = createCouncilModelCaller({
      config: { instance: "stable" },
      claudeUsageProvider: async () => { throw new Error("no usage"); },
      gatewayAccounts: async () => [],
      runCliMove: createWorkerCliMoveRunner(socketPath, null)
    });
    const failure = (prompt: string, modelId = "claude/claude-opus-5-5") => call({ modelId, prompt, role: "member", signal: new AbortController().signal, runId: "council_run:test" })
      .then(() => null, (error: unknown) => error);
    try {
      const quota = await failure("quota");
      expect(quota).toBeInstanceOf(ProviderFailure);
      expect((quota as ProviderFailure).kind).toBe("quota");
      expect(((await failure("timeout")) as ProviderFailure).kind).toBe("timeout");
      expect(((await failure("timeout", "antigravity/gemini-4-neon")) as ProviderFailure).kind).toBe("timeout");
      expect(await failure("plain")).not.toBeInstanceOf(ProviderFailure);
    } finally {
      server.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("names a spent Antigravity pool as quota when agy calls the hidden model unknown (22/12)", async () => {
    const unknownModel = new Error("invalid model selection");
    const failure = (accounts: () => Promise<GatewayAccount[]>, modelId = "antigravity/gemini-4-hydrogen-high") => createCouncilModelCaller({
      config: { instance: "stable" }, claudeUsageProvider: async () => { throw new Error("no usage"); }, gatewayAccounts: accounts, runCliMove: async () => { throw unknownModel; }
    })({ modelId, prompt: "p", role: "member", signal: new AbortController().signal, runId: "council_run:test" }).then(() => null, (error: unknown) => error);
    const spent = await failure(async () => [account("google-ai-pro", 100), account("free", 100)]);
    expect(spent).toMatchObject({ kind: "quota", message: `Antigravity has no quota for this model until ${reset} (agy: invalid model selection)` });
    const freeRoom = async () => [account("google-ai-pro", 100), account("free", 40)];
    expect(await failure(freeRoom)).toBe(unknownModel);
    // Neon runs on paid accounts only, so a free account's room does not count.
    expect(await failure(freeRoom, "antigravity/gemini-4-neon")).toMatchObject({ kind: "quota" });
    expect(await failure(async () => { throw new Error("gateway down"); })).toBe(unknownModel);
    // An account never sampled counts as room and a paused one does not, as in the gateway.
    expect(await failure(async () => [account("free", 100), { ...account("free", 0), quotaGroups: [] }])).toBe(unknownModel);
    expect(await failure(async () => [account("free", 100), { ...account("free", 0), status: "PAUSED" }])).toMatchObject({ kind: "quota" });
    expect(await failure(async () => [account("free", 100)], "claude/claude-opus-5-5")).toBe(unknownModel);
  });

  it("passes agy's own error on when the gateway accounts never answer", async () => {
    vi.useFakeTimers();
    try {
      const unknownModel = new Error("invalid model selection");
      const gatewayAccounts = vi.fn(() => new Promise<GatewayAccount[]>(() => undefined));
      const failure = createCouncilModelCaller({
        config: { instance: "stable" }, claudeUsageProvider: async () => { throw new Error("no usage"); }, gatewayAccounts, runCliMove: async () => { throw unknownModel; }
      })({ modelId: ENGINEER_REVIEW_MODELS.GEMINI, prompt: "p", role: "member", signal: new AbortController().signal, runId: "council_run:test" }).then(() => null, (error: unknown) => error);
      const settled = () => Promise.race([failure, Promise.resolve("still waiting")]);
      await vi.advanceTimersByTimeAsync(4_999);
      expect(gatewayAccounts).toHaveBeenCalledOnce();
      expect(await settled()).toBe("still waiting");
      await vi.advanceTimersByTimeAsync(1);
      expect(await settled()).toBe(unknownModel);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows quota, the reset time and agy's words in the review panel when the Antigravity pool is spent", async () => {
    const callModel = createCouncilModelCaller({
      config: { instance: "stable" }, claudeUsageProvider: async () => { throw new Error("no usage"); }, gatewayAccounts: async () => [account("google-ai-pro", 100)],
      runCliMove: async (input) => {
        if (input.runtimeId === "cli:gemini") throw new Error("invalid model selection");
        return JSON.stringify({ win: "HIGH", shippingRisk: "LOW", complexityWorthIt: true, findings: [] });
      }
    });
    const review = await runEngineerReviewPanel({ models: ENGINEER_REVIEW_MODELS, project: { id: "engproj:abcdef12", title: "t", brief: "b" }, commit: "a".repeat(40), diff: "d", signal: new AbortController().signal,
      // Codex goes over the network, so only Claude and Gemini take the real caller.
      call: async (input) => { if (input.modelId === ENGINEER_REVIEW_MODELS.CODEX) throw new ProviderFailure("quota", "limit"); return callModel(input); } });
    expect(review.reviews.find((item) => item.family === "GEMINI")).toMatchObject({ verdict: null,
      failure: `quota: Antigravity has no quota for this model until ${reset} (agy: invalid model selection)` });
    expect(review.reviews.find((item) => item.family === "CLAUDE")?.failure).toBeNull();
  });
});
