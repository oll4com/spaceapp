import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { InMemoryNousRepository } from "@space/db";
import { isNousEvalTurn, NOUS_EVAL_TURN_PREFIX, nousEvalToolsEnabled } from "../src/nous/eval-tools.js";
import { registerNousMcpRoute, signNousToken } from "../src/nous/mcp.js";
import { createNousService } from "../src/nous/service.js";
import { createNousTools, nousToolDefinitions, type NousToolDeps } from "../src/nous/tools.js";

const SECRET = "s".repeat(48);
const owner = "user:operator";

/** The real service and tools (public install), with only the follow-up store stubbed. */
function setup(evalTools: boolean | undefined) {
  const repository = new InMemoryNousRepository();
  const followups: Array<{ note?: string }> = [];
  const tools = createNousTools({ publicInstall: true, ownerTimeZone: async () => "UTC",
    followups: { run: async (_who: string, args: { note?: string }) => { followups.push(args); return { ok: true, display: "Follow-up set", result: "set" }; } } } as unknown as NousToolDeps);
  const service = createNousService({ repository, runner: async () => ({ text: "", isError: false }), tools,
    world: async () => ({ text: "", overview: { plans: [], needsHands: [], trains: "", planMap: null } }),
    settings: async () => ({ enabled: true, maxTurnsPerHour: 20 }), saveSettings: async (_o, value) => value,
    notifications: { raise: async () => ({}), resolve: async () => {} } as never, executeAction: async () => "" } as never);
  const app = Fastify();
  registerNousMcpRoute(app, { secret: SECRET, service, tools: nousToolDefinitions({ copilots: false, publicInstall: true }), routeOptions: {}, ...(evalTools === undefined ? {} : { evalTools }) });
  const call = (turnId: string, name: string, args: Record<string, unknown>, secret = SECRET) => app.inject({ method: "POST", url: "/api/cli/nous/mcp",
    headers: { authorization: `Bearer ${signNousToken(secret, { owner, turnId, expiresAt: Date.now() + 60_000 })}` },
    payload: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } } });
  return { app, repository, followups, call };
}

const followup = { op: "add", note: "check the sandbox room", inMinutes: 30 };

describe("Nous eval tools (SpaceApp Model stage C, plan clipboard:G4TViMv5ia8q step 4)", () => {
  it("is on only with SPACE_NOUS_EVAL_TOOLS=1 on a public install, and only for an eval turn id", () => {
    expect(nousEvalToolsEnabled({ SPACE_NOUS_EVAL_TOOLS: "1", SPACE_PUBLIC_DISTRIBUTION: "true" })).toBe(true);
    expect(nousEvalToolsEnabled({ SPACE_NOUS_EVAL_TOOLS: "1" })).toBe(false);
    expect(nousEvalToolsEnabled({ SPACE_PUBLIC_DISTRIBUTION: "true" })).toBe(false);
    expect(nousEvalToolsEnabled({})).toBe(false);
    expect(isNousEvalTurn(true, `${NOUS_EVAL_TURN_PREFIX}t1`)).toBe(true);
    expect(isNousEvalTurn(true, "nous_turn:t1")).toBe(false);
    expect(isNousEvalTurn(false, `${NOUS_EVAL_TURN_PREFIX}t1`)).toBe(false);
  });

  it("flag off (the default): an eval turn's token is refused like any ended turn, and nothing runs", async () => {
    for (const flag of [undefined, false]) {
      const { app, call, followups, repository } = setup(flag);
      expect((await call(`${NOUS_EVAL_TURN_PREFIX}t1`, "space_nous_followup", followup)).statusCode).toBe(403);
      expect(followups).toHaveLength(0);
      expect(await repository.listMessages(owner, 10)).toHaveLength(0);
      await app.close();
    }
  });

  it("flag on: a non-eval ended turn and a token signed with another secret stay refused", async () => {
    const { app, call, followups } = setup(true);
    expect((await call("nous_turn:ended", "space_nous_followup", followup)).statusCode).toBe(403);
    expect((await call(`${NOUS_EVAL_TURN_PREFIX}t1`, "space_nous_followup", followup, "o".repeat(48))).statusCode).toBe(401);
    expect(followups).toHaveLength(0);
    await app.close();
  });

  it("flag on: an eval turn runs the real tool, recorded as a TOOL row; public-hidden and unknown tools stay refused", async () => {
    const { app, call, followups, repository } = setup(true);
    const turn = `${NOUS_EVAL_TURN_PREFIX}t1`;
    const ran = (await call(turn, "space_nous_followup", followup)).json();
    expect(ran.result.isError).toBe(false);
    expect(followups.map((item) => item.note)).toEqual(["check the sandbox room"]);
    const hidden = (await call(turn, "space_git", {})).json();
    expect(hidden.result).toMatchObject({ isError: true });
    expect(hidden.result.content[0].text).toMatch(/self-hosted install/);
    expect((await call(turn, "space_nope", {})).json().result.isError).toBe(true);
    const rows = (await repository.listMessages(owner, 10)).filter((row) => row.kind === "TOOL");
    expect(rows.map((row) => row.turnId)).toEqual([turn, turn, turn]);
    await app.close();
  });
});
