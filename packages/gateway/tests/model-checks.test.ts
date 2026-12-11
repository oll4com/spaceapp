import { describe, it } from "vitest";
import assert from "node:assert/strict";
import type { GatewayModelCheck } from "@space/db";
import { ModelChecks, verdictOf } from "../src/providers/key-pools/model-checks.js";

function createFakeRepo(initial: GatewayModelCheck[] = []) {
  const saved: GatewayModelCheck[] = [];
  return {
    saved,
    listModelChecks: async () => initial,
    saveModelCheck: async (check: GatewayModelCheck) => {
      saved.push(check);
    },
  };
}

describe("verdictOf", () => {
  it("returns true for 410 and 404", () => {
    assert.equal(verdictOf(410), true);
    assert.equal(verdictOf(404), true);
  });

  it("returns false for 200", () => {
    assert.equal(verdictOf(200), false);
  });

  it("returns null for 429, 500, and 400", () => {
    assert.equal(verdictOf(429), null);
    assert.equal(verdictOf(500), null);
    assert.equal(verdictOf(400), null);
  });
});

describe("ModelChecks", () => {
  it("marks a model dead on 404 and sets deadSince", async () => {
    const repo = createFakeRepo();
    const time = 1_700_000_000_000;
    const checks = new ModelChecks(repo, () => time);

    await checks.record("nvidia", "meta/llama-3", 404, "not found");

    assert.equal(checks.isDead("nvidia", "meta/llama-3"), true);
    assert.equal(checks.dead("nvidia").length, 1);
    assert.equal(checks.checkedAt("nvidia", "meta/llama-3"), time);
    assert.equal(repo.saved.length, 1);
    assert.deepEqual(repo.saved[0], {
      provider: "nvidia",
      model: "meta/llama-3",
      dead: true,
      status: 404,
      reason: "not found",
      deadSince: new Date(time).toISOString(),
      checkedAt: new Date(time).toISOString(),
    });
  });

  it("keeps model dead and saves nothing on a later 429", async () => {
    const repo = createFakeRepo();
    const time = 1_700_000_000_000;
    const checks = new ModelChecks(repo, () => time);

    await checks.record("nvidia", "meta/llama-3", 404, "not found");
    time += 5_000;
    await checks.record("nvidia", "meta/llama-3", 429, "rate limited");

    assert.equal(checks.isDead("nvidia", "meta/llama-3"), true);
    assert.equal(repo.saved.length, 1);
  });

  it("revives model on 200, clearing reason and deadSince", async () => {
    const repo = createFakeRepo();
    const time = 1_700_000_000_000;
    const checks = new ModelChecks(repo, () => time);

    await checks.record("nvidia", "meta/llama-3", 404, "not found");
    time += 10_000;
    await checks.record("nvidia", "meta/llama-3", 200, null);

    assert.equal(checks.isDead("nvidia", "meta/llama-3"), false);
    assert.equal(checks.dead("nvidia").length, 0);
    assert.equal(repo.saved.length, 2);
    assert.deepEqual(repo.saved[1], {
      provider: "nvidia",
      model: "meta/llama-3",
      dead: false,
      status: 200,
      reason: null,
      deadSince: null,
      checkedAt: new Date(time).toISOString(),
    });
  });

  it("saves every call when always = true", async () => {
    const repo = createFakeRepo();
    const time = 1_700_000_000_000;
    const checks = new ModelChecks(repo, () => time);

    await checks.record("nvidia", "meta/llama-3", 200, null, true);
    time += 1_000;
    await checks.record("nvidia", "meta/llama-3", 429, "rate limited", true);

    assert.equal(checks.isDead("nvidia", "meta/llama-3"), false);
    assert.equal(repo.saved.length, 2);
  });

  it("preserves deadSince when a dead model gets another 404", async () => {
    const repo = createFakeRepo();
    const firstTime = 1_700_000_000_000;
    let time = firstTime;
    const checks = new ModelChecks(repo, () => time);

    await checks.record("nvidia", "meta/llama-3", 404, "first");
    time += 60_000;
    await checks.record("nvidia", "meta/llama-3", 404, "second", true);

    assert.equal(checks.isDead("nvidia", "meta/llama-3"), true);
    assert.equal(repo.saved.length, 2);
    assert.equal(repo.saved[1]?.deadSince, new Date(firstTime).toISOString());
    assert.equal(repo.saved[1]?.checkedAt, new Date(time).toISOString());
    assert.equal(repo.saved[1]?.reason, "second");
  });

  it("restores state from repository on load()", async () => {
    const initial: GatewayModelCheck[] = [
      {
        provider: "nvidia",
        model: "meta/llama-3",
        dead: true,
        status: 410,
        reason: "gone",
        deadSince: "2026-12-01T00:00:00.000Z",
        checkedAt: "2026-12-01T00:00:00.000Z",
      },
    ];
    const repo = createFakeRepo(initial);
    const checks = new ModelChecks(repo, () => 1_700_000_000_000);

    await checks.load();

    assert.equal(checks.isDead("nvidia", "meta/llama-3"), true);
    assert.equal(checks.dead("nvidia").length, 1);
    assert.equal(checks.checkedAt("nvidia", "meta/llama-3"), Date.parse("2026-12-01T00:00:00.000Z"));
  });
});
