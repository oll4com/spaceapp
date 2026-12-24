import { describe, expect, it, vi } from "vitest";
import { fetchModelTactics } from "../benchmark-routes.js";

describe("fetchModelTactics with Jev AI", () => {
  it("computes tactical doctrine for openrouter/typesafe/jev-1.13", async () => {
    const tactic = await fetchModelTactics("openrouter/typesafe/jev-1.13", { rocks: 8, difficulty: 4 });
    expect(tactic).toBeDefined();
    expect(tactic.aggression).toBeGreaterThanOrEqual(0.2);
    expect(tactic.aggression).toBeLessThanOrEqual(1.0);
    expect(tactic.mobility).toBeGreaterThanOrEqual(0.3);
    expect(tactic.mobility).toBeLessThanOrEqual(1.0);
    expect(tactic.precision).toBeGreaterThanOrEqual(0.3);
    expect(tactic.precision).toBeLessThanOrEqual(1.0);
    expect(tactic.leadAiming).toBeGreaterThanOrEqual(0.0);
    expect(tactic.leadAiming).toBeLessThanOrEqual(1.0);
    expect(["nearest", "threat", "rocks", "enemies"]).toContain(tactic.targetPreference);
    expect(typeof tactic.tactic).toBe("string");
    expect(tactic.tactic.length).toBeGreaterThan(0);
    // Source should be "model" when live token is present or "fallback" if degraded
    expect(["model", "fallback"]).toContain(tactic.source);
    expect(tactic.latencyMs).toBeGreaterThanOrEqual(0);
  }, 15000);

  it("computes real-time live directive for openrouter/typesafe/jev-1.13", async () => {
    const { fetchModelLiveDirective } = await import("../benchmark-routes.js");
    const directive = await fetchModelLiveDirective("openrouter/typesafe/jev-1.13", {
      distanceToClosestHazard: 85,
      hazardType: "rock",
      hazardAngleDelta: 0.3,
      rocksCount: 8,
      enemiesCount: 2,
      hullHp: 3,
      shieldCharges: 0,
      bombsAvailable: 1,
      isImmune: false,
      speed: 120,
      elapsedSeconds: 10,
    });
    expect(directive).toBeDefined();
    expect(["emergency_dash", "tactical_bomb", "lock_and_fire", "strafe_circle", "breakaway", "full_assault"]).toContain(directive.action);
    expect(typeof directive.radioCallout).toBe("string");
    expect(directive.radioCallout.length).toBeGreaterThan(0);
    expect(directive.latencyMs).toBeGreaterThanOrEqual(0);
  }, 15000);

  it("computes tactical doctrine for codex/gpt-5.6-sol", async () => {
    const tactic = await fetchModelTactics("codex/gpt-5.6-sol", { rocks: 8, difficulty: 4 });
    expect(tactic).toBeDefined();
    expect(tactic.aggression).toBeGreaterThanOrEqual(0.2);
    expect(tactic.aggression).toBeLessThanOrEqual(1.0);
    expect(tactic.mobility).toBeGreaterThanOrEqual(0.3);
    expect(tactic.mobility).toBeLessThanOrEqual(1.0);
    expect(tactic.precision).toBeGreaterThanOrEqual(0.3);
    expect(tactic.precision).toBeLessThanOrEqual(1.0);
    expect(["nearest", "threat", "rocks", "enemies"]).toContain(tactic.targetPreference);
    expect(typeof tactic.tactic).toBe("string");
    expect(tactic.tactic.length).toBeGreaterThan(0);
    expect(["model", "fallback"]).toContain(tactic.source);
  }, 15000);

  it("computes real-time live directive for codex/gpt-5.6-sol", async () => {
    const { fetchModelLiveDirective } = await import("../benchmark-routes.js");
    const directive = await fetchModelLiveDirective("codex/gpt-5.6-sol", {
      distanceToClosestHazard: 75,
      hazardType: "enemy",
      hazardAngleDelta: 0.5,
      rocksCount: 6,
      enemiesCount: 3,
      hullHp: 4,
      shieldCharges: 0,
      bombsAvailable: 1,
      isImmune: false,
      speed: 150,
      elapsedSeconds: 15,
    });
    expect(directive).toBeDefined();
    expect(["emergency_dash", "tactical_bomb", "lock_and_fire", "strafe_circle", "breakaway", "full_assault"]).toContain(directive.action);
    expect(directive.radioCallout).toContain("CODEX");
    expect(directive.latencyMs).toBeGreaterThanOrEqual(0);
  }, 15000);

  it("registers and serves codex models in /api/asteroids/benchmark/models", async () => {
    const fastify = (await import("fastify")).default();
    const { registerBenchmarkRoutes, CODEX_LB_BASE_URL } = await import("../benchmark-routes.js");
    // A fixed Codex catalog: the host's live gateway and ~/.codex/models_cache.json differ by machine (hz lists only gpt-6.1-sol, 15/11).
    const realFetch = globalThis.fetch;
    const claude = (id: string, line: string, created_at: string, lifecycle = "active") => ({ id, display_name: id, line, lifecycle, created_at });
    let claudeRows = [claude("claude-opus-8", "opus", "2027-01-01"), claude("claude-opus-9", "opus", "2027-02-01"), claude("claude-opus-10", "opus", "2027-03-01", "deprecated"), claude("claude-novel-1", "novel", "2027-01-15")];
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => String(input) === `${CODEX_LB_BASE_URL}/backend-api/codex/models`
      ? Promise.resolve(Response.json({ models: [{ slug: "gpt-5.6-sol" }, { slug: "gpt-6-astra" }, { slug: "codex-auto-review", visibility: "hide" }] }))
      : String(input) === `${CODEX_LB_BASE_URL}/v1/models?limit=100` ? Promise.resolve(Response.json({ data: claudeRows })) : realFetch(input, init));
    registerBenchmarkRoutes(fastify, {});
    const res = await fastify.inject({ method: "GET", url: "/api/asteroids/benchmark/models" });
    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.payload) as { models: Array<{ id: string; providerId: string }>; providers: Array<{ id: string }> };
    expect(json.models).toBeDefined();
    const codexModels = json.models.filter((m) => m.providerId === "codex");
    expect(codexModels.length).toBeGreaterThan(0);
    expect(codexModels.map((m) => m.id)).toContain("codex/gpt-5.6-sol");
    const claudeModels = json.models.filter((m) => m.providerId === "claude").map((m) => m.id);
    // The newest active model of each family, a new family included; the fixed list only when the gateway has none.
    expect(claudeModels).toEqual(["claude/claude-opus-9", "claude/claude-novel-1"]);
    expect(codexModels.map((m) => m.id)).not.toContain("codex/codex-auto-review");
    claudeRows = [];
    const fallback = JSON.parse((await fastify.inject({ method: "GET", url: "/api/asteroids/benchmark/models" })).payload) as typeof json;
    expect(fallback.models.filter((m) => m.providerId === "claude").map((m) => m.id)).toEqual(["claude/claude-opus-5-6", "claude/claude-sonnet-5-6", "claude/claude-haiku-5-5", "claude/claude-fable-5-2"]);
    expect(json.models.find((m) => m.id === "baseline/scripted-pilot")).toMatchObject({ providerId: "baseline" });
    expect(json.providers.map((provider) => provider.id)).toContain("claude");
    fetchSpy.mockRestore();
    await fastify.close();
  });
});
