import Fastify from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { installPollEtag, pollEtagSource, POLLED_ROUTES } from "../src/poll-etag.js";
import { registerRoomListRoutes } from "../src/room-routes.js";

describe("polled routes answer 304 when nothing changed", () => {
  const apps: Array<ReturnType<typeof Fastify>> = [];
  afterEach(async () => { await Promise.all(apps.splice(0).map((app) => app.close())); });

  it("the room's dashboard agents: a new sample time alone is not a new body", async () => {
    const app = Fastify();
    apps.push(app);
    installPollEtag(app);
    let samples = 0;
    let status = "idle";
    registerRoomListRoutes(app, {
      readDashboardAgents: async () => ({ data: [], activity: { "pane:one": status }, details: {}, sampledAt: `2026-11-21T00:00:0${samples++}.000Z` }),
      assertRoomAccess: async () => ({}), routeOptions: {}
    } as never);
    const url = "/api/rooms/room:one/dashboard-agents";
    const first = await app.inject({ method: "GET", url });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({ data: [], activity: { "pane:one": "idle" }, details: {} });
    const poll = () => app.inject({ method: "GET", url, headers: { "if-none-match": first.headers.etag as string } });
    const unchanged = await poll();
    expect([unchanged.statusCode, unchanged.rawPayload.length, samples]).toEqual([304, 0, 2]);
    status = "working";
    const changed = await poll();
    expect([changed.statusCode, changed.json().activity]).toEqual([200, { "pane:one": "working" }]);
  });

  it("a read time or cursor alone is not a new body; a changed body is (PROBLEMS Π4)", async () => {
    const app = Fastify();
    apps.push(app);
    installPollEtag(app);
    let reads = 0;
    let rows = ["a"];
    app.get("/api/nous/messages", async () => ({ messages: rows, cursor: `2026-12-18T00:00:0${reads++}.000Z` }));
    const first = await app.inject({ method: "GET", url: "/api/nous/messages" });
    expect(first.json().cursor).toBe("2026-12-18T00:00:00.000Z");
    const poll = () => app.inject({ method: "GET", url: "/api/nous/messages", headers: { "if-none-match": first.headers.etag as string } });
    expect((await poll()).statusCode).toBe(304);
    rows = ["a", "b"];
    expect((await poll()).statusCode).toBe(200);
  });

  it("runtime settings: the VPN check and registry stamps inside are not a new body (PROBLEMS 18/12)", () => {
    const body = (at: string, mode: string) => JSON.stringify({ settings: [{ runtimeId: "cli:codex", mode }], checkedAt: at,
      runtimes: [{ id: "cli:codex", checkedAt: at }], vpnConnection: { status: "UP", lastHandshakeAt: at },
      egress: { checkedAt: at, profiles: { greece: { status: "UP", lastHandshakeAt: at } } } });
    const source = (at: string, mode = "on") => pollEtagSource("/api/cli/runtime-settings", body(at, mode));
    expect(source("2026-12-18T00:00:01.000Z")).toBe(source("2026-12-18T00:00:02.000Z"));
    expect(source("2026-12-18T00:00:01.000Z")).not.toBe(source("2026-12-18T00:00:01.000Z", "off"));
  });

  it("VPN routing status: its check stamp is not a new body, a session change is", () => {
    const source = (at: string, ids: string[]) => pollEtagSource("/api/cli/vpn/routing-status",
      JSON.stringify({ selectedRoute: "greece", applications: [{ runtimeId: "cli:claude", appliedSessionIds: ids }], checkedAt: at }));
    expect(source("2026-12-18T00:00:01.000Z", ["a"])).toBe(source("2026-12-18T00:01:01.000Z", ["a"]));
    expect(source("2026-12-18T00:00:01.000Z", ["a"])).not.toBe(source("2026-12-18T00:00:01.000Z", ["a", "b"]));
  });

  it("names only routes the API registers", async () => {
    // A renamed route would silently lose its 304: each name is found as a registered GET in the sources.
    const { readdirSync, readFileSync } = await import("node:fs");
    const dir = new URL("../src/", import.meta.url);
    const sources = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".ts") && name !== "poll-etag.ts")
      .map((name) => readFileSync(new URL(name, dir), "utf8"))
      // A copilot's routes are `${base}/state` with `const base = "/api/panes/:id/<copilot>"`.
      .map((text) => { const base = /const base = "([^"]+)"/.exec(text)?.[1]; return base ? text.replaceAll("`${base}", `"${base}`).replaceAll(/("\/api[^`"]*)`/g, '$1"') : text; }).join("\n");
    expect([...POLLED_ROUTES].filter((route) => !sources.includes(`"${route}"`) && !sources.includes(`'${route}'`))).toEqual([]);
  });
});
