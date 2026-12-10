import { afterEach, describe, expect, it, vi } from "vitest";
import { createGatewayFallback } from "../src/gateway-fallback.js";

const answer = new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }));
const pools = [{ path: "/pools/gemini/v1", model: "a" }, { path: "/pools/zai/v1", model: "b" }, { path: "/pools/adaption/v1", model: "c" }];

describe("createGatewayFallback", () => {
  afterEach(() => vi.restoreAllMocks());

  it("rests a pool that had no room (503 no_accounts 5 min, 402 credit 1 h, retry-after when given) and asks all when every pool rests (plan p-C82oWsZkRi step 4)", async () => {
    let time = Date.parse("2026-12-10T08:00:00Z");
    vi.spyOn(Date, "now").mockImplementation(() => time);
    const status: Record<string, number> = { a: 503, b: 402, c: 200 };
    const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const model = JSON.parse(String(init?.body)).model as string;
      return status[model] === 200 ? answer.clone() : new Response("held", { status: status[model]! });
    });
    const ask = createGatewayFallback(fetchImpl as never);
    const asked = async () => {
      fetchImpl.mockClear();
      await ask({ root: "http://gw", headers: {}, pools, body: {}, timeoutMs: 1000 }).catch(() => null);
      return fetchImpl.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).model as string);
    };
    expect(await asked()).toEqual(["a", "b", "c"]);
    expect(await asked()).toEqual(["c"]);
    time += 5 * 60_000 + 1;
    expect(await asked()).toEqual(["a", "c"]);
    time += 55 * 60_000;
    expect(await asked()).toEqual(["a", "b", "c"]);
    // Every pool without room: all are asked, as before the rest.
    status.c = 429;
    expect(await asked()).toEqual(["c"]);
    expect(await asked()).toEqual(["a", "b", "c"]);
  });
});
