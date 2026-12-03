// Nous RSI gate routes (plan clipboard:CCIzkVBIbPpG steps 4 and 8): who may call them and what a caller reads when the gate cannot judge.
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { InMemoryNousChangesRepository, InMemoryNousEvalCasesRepository } from "@space/db";
import type { NousDecision } from "@space/contracts";
import { decisionCase } from "../src/nous/rsi/eval-cases.js";
import { currentModuleText } from "../src/nous/rsi/prompt-modules.js";
import { registerNousRsiRoutes } from "../src/nous/rsi/routes.js";

const hash = "a".repeat(64);
function served(role: string, run: Parameters<typeof registerNousRsiRoutes>[1]["run"] = null, cases = new InMemoryNousEvalCasesRepository(), waitMs?: number) {
  const app = Fastify();
  const changes = new InMemoryNousChangesRepository();
  app.addHook("onRequest", async (request) => { (request as unknown as { user: { role: string } }).user = { role }; });
  registerNousRsiRoutes(app, { cases, changes, run, routeOptions: {}, owner: async () => "user:operator",
    parseBody: (schema, body) => schema.parse(body), parseQuery: (schema, query) => schema.parse(query), ...(waitMs ? { waitMs } : {}) });
  return { app, changes };
}
// The module's live text, read here: the seed stopped being it when the gate accepted a text (16348426e8, 30/11) and this case answered 500.
const gateBody = { current: currentModuleText("predict-operator")!, candidate: "Predict better.", model: "cheap" };

async function seeded() {
  const cases = new InMemoryNousEvalCasesRepository();
  await cases.add(Array.from({ length: 10 }, (_, index) => decisionCase({ id: `nous_decision:${index}`, ownerUserId: "user:operator", title: `Card ${index}`, category: "EXTERNAL", options: [], action: null,
    status: "APPROVED", createdAt: "2026-10-01T00:00:00.000Z", answeredAt: new Date(Date.parse("2026-10-01T10:00:00.000Z") + index * 86_400_000).toISOString(), recommendation: "Go.", body: "", answer: null,
    refs: {} } as unknown as NousDecision)!));
  return cases;
}

describe("Nous RSI gate routes", () => {
  it("a run that outlasts one request answers 202, and the same request sent again joins it: no model call twice", async () => {
    let calls = 0;
    let answer!: (text: string) => void;
    const { app } = served("ADMIN", () => { calls += 1; return new Promise<string>((resolve) => { answer = resolve; }); }, await seeded(), 30);
    const ask = () => app.inject({ method: "POST", url: "/api/nous/rsi/replay", payload: { instructions: "Predict.", model: "cheap", split: "TRAIN" } });
    const first = await ask();
    expect(first.statusCode).toBe(202);
    expect(first.json()).toMatchObject({ state: "RUNNING" });
    const second = ask();
    answer(JSON.stringify(Array.from({ length: 6 }, (_, index) => ({ n: index + 1, prediction: "yes" }))));
    expect((await second).json()).toMatchObject({ split: "TRAIN", rate: { matched: 6, total: 6 } });
    expect(calls).toBe(1);
    // Read once: the same request after that is a new run.
    void ask();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(calls).toBe(2);
    answer("[]");
  });

  it("an instance with no model runner says so, in words the caller reads", async () => {
    const { app } = served("ADMIN");
    const answer = await app.inject({ method: "POST", url: "/api/nous/rsi/gate", payload: gateBody });
    expect(answer.statusCode).toBe(503);
    expect(answer.json().error).toMatchObject({ code: "RSI_GATE_UNAVAILABLE", message: "This instance has no model runner for a replay." });
  });

  it("a failed model call is a 502 with its reason", async () => {
    const { app } = served("ADMIN", async () => { throw new Error("The model did not answer."); }, await seeded());
    const answer = await app.inject({ method: "POST", url: "/api/nous/rsi/replay", payload: { instructions: "Predict.", model: "cheap", split: "TRAIN" } });
    expect(answer.statusCode).toBe(502);
    expect(answer.json().error).toMatchObject({ code: "RSI_REPLAY_FAILED", message: "The model did not answer." });
  });

  it("judges a candidate only against a prompt module's live text, never a baseline the caller picks", async () => {
    let calls = 0;
    const { app, changes } = served("ADMIN", async () => { calls += 1; return "[]"; }, await seeded());
    const answer = await app.inject({ method: "POST", url: "/api/nous/rsi/gate", payload: { ...gateBody, current: "Answer nothing." } });
    expect(answer.statusCode).toBeGreaterThanOrEqual(400);
    expect(answer.body).toContain("live text");
    expect(calls).toBe(0);
    expect(await changes.list("user:operator")).toEqual([]);
  });

  it("only an accepted text counts as passed, and only an administrator may ask", async () => {
    const { app, changes } = served("ADMIN");
    const row = { ownerUserId: "user:operator", kind: "PROMPT" as const, cause: "", metric: "predictions", deployedAt: new Date().toISOString(), before: null, after: null, measuredAt: new Date().toISOString() };
    await changes.add({ ...row, ref: `gate:${hash}`, verdict: "NO_EFFECT" });
    await changes.add({ ...row, ref: `gate:${"b".repeat(64)}`, verdict: "KEPT" });
    expect((await app.inject({ url: `/api/nous/rsi/pass/${hash}` })).json()).toEqual({ passed: false });
    expect((await app.inject({ url: `/api/nous/rsi/pass/${"b".repeat(64)}` })).json()).toEqual({ passed: true });
    expect((await served("USER").app.inject({ url: `/api/nous/rsi/pass/${hash}` })).statusCode).toBe(403);
    expect((await served("USER").app.inject({ method: "POST", url: "/api/nous/rsi/gate", payload: gateBody })).statusCode).toBe(403);
  });
});
