import Fastify from "fastify";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { GatewayRequestLog, NousTurnFacts } from "@space/contracts";
import { HISTORY_ROUTES, registerHistoryPeriod, withinHistory } from "../src/history-period-routes.js";
import { registerNousRoutes } from "../src/nous/routes.js";
import type { NousService } from "../src/nous/service.js";
import { createNousStepLog } from "../src/nous/step-log.js";
import { createNousTurnTrace } from "../src/nous/turn-trace.js";

const owner = "user:operator";
const fact = (turnId: string, startedAt: string): NousTurnFacts => ({ turnId, ownerUserId: owner, reason: "OPERATOR", status: "DONE", tools: {}, planPoints: 0, outcomes: [],
  startedAt, endedAt: startedAt, model: "m", effort: "high", costUsd: 0.42, tokens: null, goalId: null, error: null });

// Plan clipboard:coWUp-NOwDb6 step 4: the dock's Turn trace reads one turn's steps from the step log.
describe("Nous turn trace", () => {
  it("keeps one turn's steps across midnight, its operator text and external tools, redacted, for an ADMIN only, inside the history period", async () => {
    const root = await mkdtemp(join(tmpdir(), "nous-turn-trace-"));
    let clock = Date.parse("2026-12-07T23:59:00Z");
    const log = createNousStepLog({ root, now: () => clock });
    const at = (iso: string) => { clock = Date.parse(iso); };
    log(owner, "message", { id: "msg:1", kind: "OPERATOR", turnId: null, content: "Mail Dana the report" });
    log(owner, "turn.start", { turnId: "t1", reason: "OPERATOR" });
    log(owner, "turn.start", { turnId: "other", reason: "HEARTBEAT" });
    log(owner, "turn.prompt", { turnId: "t1", chars: 10, answers: ["msg:1"] });
    at("2026-12-08T00:00:30Z");
    log(owner, "tool", { turnId: "t1", name: "space_mail_review_request", status: "DONE", ms: 900, args: { apiKey: "sk-live-abc" } });
    log(owner, "tool", { turnId: "t1", name: "space_mail_search", status: "DONE", ms: 40 }); // reads mail, sends nothing: not external
    log(owner, "tool", { turnId: "t1", name: "space_list_rooms", status: "FAILED", ms: 50 });
    log(owner, "turn.end", { turnId: "t1", status: "DONE", ms: 90_000, costUsd: 0.42 });
    await new Promise((resolve) => setTimeout(resolve, 50));

    const source = { root, facts: async () => [fact("t1", "2026-12-07T23:59:00.000Z"), fact("t0", "2026-12-06T10:00:00.000Z")], now: () => clock };
    const app = Fastify();
    app.decorateRequest("user", null);
    app.addHook("onRequest", async (request) => { (request as unknown as { user: object }).user = { id: owner, role: request.headers["x-role"] ?? "ADMIN" }; });
    registerHistoryPeriod(app, async () => ({ history: { periodDays: 90 } }));
    registerNousRoutes(app, {} as NousService, { routeOptions: {}, owner: async () => owner, parseQuery: (schema, query) => schema.parse(query), turnTrace: source } as Parameters<typeof registerNousRoutes>[2]);
    try {
      const res = await app.inject({ url: "/api/nous/turns/t1/trace" });
      expect(res.statusCode).toBe(200);
      const trace = res.json();
      expect(trace.steps.map((row: { step: string }) => row.step)).toEqual(["turn.start", "turn.prompt", "tool", "tool", "tool", "turn.end"]);
      expect(trace.text).toBe("Mail Dana the report");
      expect(trace.external).toEqual(["space_mail_review_request"]);
      expect(trace.totals).toEqual({ tools: 3, failed: 1, ms: 90_000, costUsd: 0.42, llmCostUsd: null });
      expect(JSON.stringify(trace)).not.toContain("sk-live-abc");

      expect((await app.inject({ url: "/api/nous/turns/t1/trace", headers: { "x-role": "OPERATOR" } })).statusCode).toBe(403);
      expect((await app.inject({ url: "/api/nous/turns", headers: { "x-role": "OPERATOR" } })).statusCode).toBe(403);
      expect((await app.inject({ url: "/api/nous/turns/missing/trace" })).statusCode).toBe(404);
      expect((await app.inject({ url: "/api/nous/turns?day=2026-12-07" })).json().turns.map((turn: NousTurnFacts) => turn.turnId)).toEqual(["t1"]);

      // The History period floors the steps (views delete nothing: the log keeps them); periodDays itself is history-period-routes' own test.
      const floored = withinHistory(trace, HISTORY_ROUTES["/api/nous/turns/:turnId/trace"]!, "2026-12-08T00:00:00.000Z").payload as { steps: unknown[] };
      expect(floored.steps).toHaveLength(4);
    } finally { await app.close(); await rm(root, { recursive: true, force: true }); }
  });

  it("joins the turn's gateway calls inside its window as llm.call steps and sums their cost", async () => {
    const root = await mkdtemp(join(tmpdir(), "nous-turn-trace-"));
    const log = createNousStepLog({ root, now: () => Date.parse("2026-12-08T10:00:00Z") });
    log(owner, "turn.start", { turnId: "t1", reason: "OPERATOR" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const row = (requestedAt: string, costUsd: number | null) => ({ requestedAt, model: "claude-opus-5-5", status: "success", provider: "claude", latencyMs: 2_000,
      inputTokens: 100, cachedInputTokens: 50, cacheCreationTokens: 10, outputTokens: 20, costUsd }) as GatewayRequestLog;
    const asked: string[][] = [];
    const facts = async () => [{ ...fact("t1", "2026-12-08T10:00:00.000Z"), endedAt: "2026-12-08T10:05:00.000Z" }];
    try {
      const trace = await createNousTurnTrace({ root, facts, now: () => Date.parse("2026-12-08T12:00:00Z"),
        calls: async (turnId, since, until) => { asked.push([turnId, since, until]); return [row("2026-12-08T10:00:10.000Z", 0.3), row("2026-12-08T10:01:00.000Z", 0.12)]; } }).trace(owner, "t1");
      expect(asked).toEqual([["t1", "2026-12-08T09:59:00.000Z", "2026-12-08T10:06:00.000Z"]]);
      expect(trace!.steps.map((step) => [step.step, step.at])).toEqual([["turn.start", "2026-12-08T10:00:00.000Z"], ["llm.call", "2026-12-08T10:00:12.000Z"], ["llm.call", "2026-12-08T10:01:02.000Z"]]);
      expect(trace!.steps[1]).toMatchObject({ model: "claude-opus-5-5", ms: 2_000, inputTokens: 100, cachedInputTokens: 50, cacheCreationTokens: 10, outputTokens: 20, costUsd: 0.3 });
      expect(trace!.totals.llmCostUsd).toBeCloseTo(0.42);
      // No gateway rows (older turns, Nous Cloud direct) or a failed read: the step-log view as before, llmCostUsd null.
      const none = await createNousTurnTrace({ root, facts, calls: async () => { throw new Error("db down"); } }).trace(owner, "t1");
      expect(none!.steps.map((step) => step.step)).toEqual(["turn.start"]);
      expect(none!.totals.llmCostUsd).toBeNull();
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
