import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { publicPaths } from "../src/api-request-classes.js";
import { registerNousMcpRoute, signNousToken } from "../src/nous/mcp.js";
import { NOUS_SELFTEST_HEADER, NOUS_SELFTEST_ROUTE, NOUS_SELFTEST_TURN_PREFIX, registerNousSelftest, selftestToken, verifySelftestToken } from "../src/nous/selftest.js";
import type { NousRunner } from "../src/nous/service.js";

const SECRET = "s".repeat(48);

function setup(answer: (input: Parameters<NousRunner>[0]) => Promise<{ text: string; isError: boolean; model?: string }>) {
  const app = Fastify();
  const calls: Parameters<NousRunner>[0][] = [];
  registerNousSelftest(app, { routeOptions: {}, secret: SECRET, owner: async () => "user:owner", selectModel: async () => ({ model: "auto", effort: "low", fallbackModel: null }) as never,
    runner: async (input) => (calls.push(input), answer(input)) });
  const post = (token?: string) => app.inject({ method: "POST", url: NOUS_SELFTEST_ROUTE, headers: token ? { [NOUS_SELFTEST_HEADER]: token } : {} });
  return { app, calls, post };
}

describe("Nous selftest (plan clipboard:wlUxcV7ZoUHe step 8)", () => {
  it("is open without a session, only to a fresh token signed with the session secret", async () => {
    expect(publicPaths.has(NOUS_SELFTEST_ROUTE)).toBe(true);
    const now = Date.now();
    expect(verifySelftestToken(SECRET, selftestToken(SECRET, now + 60_000), now)).toBe(true);
    expect(verifySelftestToken(SECRET, selftestToken(SECRET, now - 1), now)).toBe(false);
    expect(verifySelftestToken(SECRET, selftestToken(SECRET, now + 10 * 60_000), now)).toBe(false);
    expect(verifySelftestToken(SECRET, selftestToken("other".repeat(10), now + 60_000), now)).toBe(false);
    const { post, calls } = setup(async () => ({ text: "SELFTEST-OK", isError: false }));
    expect((await post()).statusCode).toBe(401);
    expect((await post(selftestToken("other".repeat(10), Date.now() + 60_000))).statusCode).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it("runs one fixed prompt on the owner's operator route and answers ok; the conversation is never read or written", async () => {
    const { post, calls } = setup(async () => ({ text: "SELFTEST-OK", isError: false, model: "space:auto" }));
    const res = await post(selftestToken(SECRET, Date.now() + 60_000));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, model: "space:auto", answer: "SELFTEST-OK" });
    expect(calls).toHaveLength(1);
    // The runner alone: no message history in its prompt, a turn id of its own, the operator's route.
    expect(calls[0]).toMatchObject({ owner: "user:owner", reason: "OPERATOR", prompt: "Reply with exactly SELFTEST-OK and nothing else." });
    expect(calls[0]!.turnId).toMatch(/^selftest-/);
  });

  it("a wrong answer, an error result or a thrown runner is 502 ok false; one at a time", async () => {
    expect((await setup(async () => ({ text: "hello", isError: false })).post(selftestToken(SECRET, Date.now() + 60_000))).json()).toMatchObject({ ok: false });
    expect((await setup(async () => ({ text: "SELFTEST-OK", isError: true })).post(selftestToken(SECRET, Date.now() + 60_000))).statusCode).toBe(502);
    const thrown = await setup(async () => { throw new Error("quota: no route has room"); }).post(selftestToken(SECRET, Date.now() + 60_000));
    expect(thrown.json()).toMatchObject({ ok: false, error: "quota: no route has room" });
    let release!: () => void;
    const { post } = setup(() => new Promise((done) => (release = () => done({ text: "SELFTEST-OK", isError: false }))));
    const first = post(selftestToken(SECRET, Date.now() + 60_000));
    await new Promise((r) => setTimeout(r, 20));
    expect((await post(selftestToken(SECRET, Date.now() + 60_000))).statusCode).toBe(429);
    release();
    expect((await first).statusCode).toBe(200);
  });

  it("its turn reaches the Nous MCP with no tools, which OpenCode's free model needs (1.2.6 lab: a 403 failed it); any other ended turn stays refused", async () => {
    const app = Fastify();
    const callTool = async () => { throw new Error("never called"); };
    registerNousMcpRoute(app, { secret: SECRET, tools: [{ name: "space_status" }] as never, routeOptions: {}, service: { turnRunning: () => false, callTool } as never });
    const rpc = (turnId: string, method: string, params?: unknown) => app.inject({ method: "POST", url: "/api/cli/nous/mcp",
      headers: { authorization: `Bearer ${signNousToken(SECRET, { owner: "user:owner", turnId, expiresAt: Date.now() + 60_000 })}` }, payload: { jsonrpc: "2.0", id: 1, method, params } });
    const turn = `${NOUS_SELFTEST_TURN_PREFIX}1`;
    expect((await rpc(turn, "initialize")).statusCode).toBe(200);
    expect((await rpc(turn, "tools/list")).json().result.tools).toEqual([]);
    expect((await rpc(turn, "tools/call", { name: "space_status", arguments: {} })).json().result.isError).toBe(true);
    expect((await rpc("nous_turn:ended", "tools/list")).statusCode).toBe(403);
    await app.close();
  });

  it("hands a Dot turn's token to the worker and never to Nous's tools", async () => {
    const app = Fastify();
    const handed: unknown[] = [];
    const callTool = async () => { throw new Error("never called"); };
    registerNousMcpRoute(app, { secret: SECRET, tools: [{ name: "space_status" }] as never, routeOptions: {}, service: { turnRunning: () => true, callTool } as never,
      dotMcp: async (token, message) => { handed.push([token, message]); return { status: 403, body: { error: "This Dot turn is over." } }; } });
    const token = `dot.${"a".repeat(43)}`;
    const payload = { jsonrpc: "2.0", id: 1, method: "tools/list" };
    const answer = (bearer: string) => app.inject({ method: "POST", url: "/api/cli/nous/mcp", headers: { authorization: `Bearer ${bearer}` }, payload });
    expect((await answer(token)).statusCode).toBe(403);
    expect(handed).toEqual([[token, payload]]);
    expect((await answer("dot.short")).statusCode).toBe(401);
    expect(handed).toHaveLength(1);
    await app.close();
  });
});
