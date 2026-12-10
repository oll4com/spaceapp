import { describe, expect, it } from "vitest";
import { InMemoryGatewayRepository, type GatewayApiKeyRecord } from "@space/db";
import { generateGatewayApiKey } from "../src/api-keys.js";
import { applyRequestPolicy, assertModelAllowed, checkKeyLimits, PolicyRejection, requestProvider, trackKeyRequest, trackKeySettlement } from "../src/policy.js";
import { createGatewayServer } from "../src/server.js";

const nowIso = "2030-01-01T00:00:00.000Z";
function keyWith(overrides: Partial<GatewayApiKeyRecord>): GatewayApiKeyRecord {
  return { id: `gw_key:${"c".repeat(32)}`, allowedModels: [], enforcedModel: null, limits: [], ...overrides } as GatewayApiKeyRecord;
}
const costCap = (currentValue: number) => ({ limitType: "COST_USD", limitWindow: "DAILY", maxValue: 1_000_000, currentValue, modelFilter: null,
  resetAt: "2030-01-02T00:00:00.000Z" }) as GatewayApiKeyRecord["limits"][number];

describe("Space Gateway hardening (security addendum step 8)", () => {
  it("a key with a model allowlist refuses a request that names no model", () => {
    const key = keyWith({ allowedModels: ["gpt-6"] });
    expect(() => assertModelAllowed(key, null)).toThrow(PolicyRejection);
    expect(() => applyRequestPolicy({ input: "hi" }, key)).toThrow(/needs a model/);
    expect(() => applyRequestPolicy({ model: "gpt-6", input: "hi" }, key)).not.toThrow();
    expect(() => assertModelAllowed(keyWith({}), null)).not.toThrow();
  });

  it("parallel requests cannot all pass a nearly spent cost cap", async () => {
    const key = keyWith({ id: `gw_key:${"d".repeat(32)}`, limits: [costCap(0)] });
    const releases: Array<() => void> = [];
    let admitted = 0;
    // Each request is tracked when it authenticates, then checked; every other running request holds a $0.20 reserve.
    for (let index = 0; index < 10; index += 1) {
      const release = trackKeyRequest(key.id);
      try {
        checkKeyLimits(key, null, nowIso);
        admitted += 1;
        releases.push(release);
      } catch (error) {
        expect(error).toBeInstanceOf(PolicyRejection);
        release();
      }
    }
    expect(admitted).toBe(5);
    // A settlement still being written keeps its cost counted.
    let finishWrite!: () => void;
    const settling = trackKeySettlement(key.id, { inputTokens: 0, outputTokens: 0, costMicros: 1_000_000 }, () => new Promise<void>((resolve) => { finishWrite = resolve; }));
    releases.forEach((release) => release());
    const next = trackKeyRequest(key.id);
    expect(() => checkKeyLimits(key, null, nowIso)).toThrow(PolicyRejection);
    finishWrite();
    await settling;
    expect(() => checkKeyLimits(keyWith({ id: key.id, limits: [costCap(0)] }), null, nowIso)).not.toThrow();
    next();
  });

  it("a spent cap names the key, its cap and the wait to its reset (engproj:HRQ5aeD8EpXc)", () => {
    const spent = keyWith({ name: "opencode-free-pools", limits: [costCap(1_005_581)] });
    expect(() => checkKeyLimits(spent, null, nowIso)).toThrow(
      'API key cost_usd daily limit exceeded (key "opencode-free-pools": $1.01 used of its $1.00 cap; an admin raises it in Space Gateway > API keys). Try again in 86400s');
  });

  it("a REQUESTS limit counts settled and running requests (Nous Cloud admin Phase 2)", () => {
    const requests = (currentValue: number) => keyWith({ id: `gw_key:${"e".repeat(32)}`, limits: [{ ...costCap(currentValue), limitType: "REQUESTS", maxValue: 3 }] });
    expect(() => checkKeyLimits(requests(2), null, nowIso)).not.toThrow();
    expect(() => checkKeyLimits(requests(3), null, nowIso)).toThrow(/requests daily limit exceeded/);
    const running = trackKeyRequest(requests(0).id);
    const current = trackKeyRequest(requests(0).id);
    expect(() => checkKeyLimits(requests(1), null, nowIso)).not.toThrow();
    expect(() => checkKeyLimits(requests(2), null, nowIso)).toThrow(PolicyRejection);
    running(); current();
  });

  it("limits how many requests one key starts per minute", async () => {
    const repository = new InMemoryGatewayRepository();
    const { plainKey, keyHash, keyPrefix } = generateGatewayApiKey();
    await repository.createApiKey({
      keyId: `gw_key:${"e".repeat(32)}`, name: "Rate", keyHash, keyPrefix, trafficClass: "INTERACTIVE", allowedModels: [],
      enforcedModel: null, allowedReasoningEfforts: [], enforcedReasoningEffort: null, accountIds: [], compressionOverride: null,
      limits: [], expiresAt: null, createdBy: null
    });
    const server = createGatewayServer({ repository, version: "test", credentialKeyPresent: () => false, keyRequestsPerMinute: 2 });
    const statuses: number[] = [];
    for (let index = 0; index < 3; index += 1) {
      statuses.push((await server.app.inject({ method: "POST", url: "/v1/responses", headers: { authorization: `Bearer ${plainKey}` }, payload: {} })).statusCode);
    }
    expect(statuses).toEqual([503, 503, 429]);
    await server.app.close();
  });
});

describe("requestProvider", () => {
  it("names the pooled Antigravity model calls antigravity, so only a key listing it reaches them (Nous Cloud, 28/11)", () => {
    expect(requestProvider("/v1internal:streamGenerateContent", false, false)).toBe("antigravity");
    expect(requestProvider("/v1internal:generateContent", false, false)).toBe("antigravity");
    expect(requestProvider("/v1internal:loadCodeAssist", false, false)).toBeNull();
    expect(requestProvider("/v1/chat/completions", false, false)).toBe("codex");
  });

  it("maps /images/v1/generate to its image model's provider so scoped Nous Cloud keys can edit photos (30/11)", () => {
    expect(requestProvider("/images/v1/generate", false, false, "gemini-3.1-flash-image")).toBe("antigravity");
    expect(requestProvider("/images/v1/generate", false, false, "gemini-3-pro-image")).toBe("antigravity");
    expect(requestProvider("/images/v1/generate", false, false, "gpt-image")).toBe("codex");
    expect(requestProvider("/images/v1/generate", false, false, "gpt-image-2")).toBe("codex");
    expect(requestProvider("/images/v1/generate", false, false, "unknown-model")).toBeNull();
    expect(requestProvider("/images/v1/generate", false, false, null)).toBeNull();
  });
});
