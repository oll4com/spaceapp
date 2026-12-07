import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import type { NousCloudPolicy } from "@space/contracts";
import { hashGatewayApiKey } from "@space/gateway";
import { registerNousCloudAdminRoutes } from "../src/nous-cloud-admin-routes.js";
import { registerNousCloudRoutes } from "../src/nous-cloud-routes.js";
import { createNousCloudPolicyReader, NOUS_CLOUD_BUILT_IN_ROUTES } from "../src/nous/nous-cloud-policy.js";

// Nous Cloud admin Phase 4: the boxes' central policy (Gateway setting nousCloudPolicy), its admin routes, the box route and the box's reader.
const ADMIN_KEY = "admin-key-0123456789abcdef";
const BOX_KEY = "sk-sgw-boxkeyboxkeyboxkeyboxkeyboxkey01";
const keys = new Map([
  [hashGatewayApiKey(BOX_KEY), { name: "Nous Cloud f91d383f650fc052", isActive: true, expiresAt: null, allowedProviders: ["claude"] }],
  [hashGatewayApiKey("sk-sgw-operatorkeyoperatorkeyoperator01"), { name: "Operator laptop", isActive: true, expiresAt: null, allowedProviders: ["claude"] }]
]);

function setup() {
  let policy: NousCloudPolicy = {};
  const service = () => ({ getSettings: async () => ({ nousCloudPolicy: policy }), updateSettings: async (patch: { nousCloudPolicy: NousCloudPolicy }) => ({ nousCloudPolicy: policy = patch.nousCloudPolicy }) }) as never;
  const keyFile = join(mkdtempSync(join(tmpdir(), "ncpolicy-")), "admin.key");
  writeFileSync(keyFile, `${ADMIN_KEY}\n`);
  const forwarded: string[] = [];
  const fetchImpl = (async (url: string) => { forwarded.push(url); return new Response("{}", { status: 200, headers: { "content-type": "application/json" } }); }) as unknown as typeof fetch;
  const app = Fastify();
  registerNousCloudAdminRoutes(app, { routeOptions: {}, service, keyFile });
  registerNousCloudRoutes(app, { routeOptions: {}, fetchImpl, gateway: { url: "http://127.0.0.1:4920/", keyByHash: async (hash) => keys.get(hash) ?? null, service } });
  const admin = { "x-space-nous-cloud-admin-key": ADMIN_KEY };
  const box = { authorization: `Bearer ${BOX_KEY}` };
  return { app, admin, box, forwarded };
}

describe("Nous Cloud policy", () => {
  it("the admin reads and replaces it; a wrong key, an unknown step or a step listed twice is refused", async () => {
    const { app, admin } = setup();
    expect((await app.inject({ url: "/api/nous-cloud/admin/policy", headers: { "x-space-nous-cloud-admin-key": "wrong" } })).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/nous-cloud/admin/policy", headers: admin })).json()).toEqual({ policy: {} });
    const policy = { turns: { operator: ["gemini", "claude"], background: ["gemini"] }, allowedModels: ["gemini-3.8-flash-high"] };
    const put = await app.inject({ method: "PUT", url: "/api/nous-cloud/admin/policy", headers: admin, payload: { policy } });
    expect(put.statusCode).toBe(200);
    expect(put.json().policy).toEqual(policy);
    for (const bad of [{ turns: { operator: ["free"] } }, { turns: { operator: ["claude", "claude"] } }, { turns: { operator: [] } }, { other: 1 }]) {
      expect((await app.inject({ method: "PUT", url: "/api/nous-cloud/admin/policy", headers: admin, payload: { policy: bad } })).statusCode, JSON.stringify(bad)).toBeGreaterThanOrEqual(400);
    }
    expect((await app.inject({ url: "/api/nous-cloud/admin/policy", headers: admin })).json().policy).toEqual(policy);
  });

  it("a box reads it with its own key only, and the Gateway route refuses a model outside it with 403 ('auto' passes)", async () => {
    const { app, admin, box, forwarded } = setup();
    await app.inject({ method: "PUT", url: "/api/nous-cloud/admin/policy", headers: admin, payload: { policy: { allowedModels: ["claude-sonnet-5-5"] } } });
    expect((await app.inject({ url: "/api/nous-cloud/gateway/v1/policy", headers: { authorization: "Bearer sk-sgw-operatorkeyoperatorkeyoperator01" } })).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/nous-cloud/gateway/v1/policy", headers: box })).json()).toEqual({ policy: { allowedModels: ["claude-sonnet-5-5"] } });
    // The Live caps stay on stable: a 1.2.6-fast.28 box parses the policy strictly.
    await app.inject({ method: "PUT", url: "/api/nous-cloud/admin/policy", headers: admin, payload: { policy: { allowedModels: ["claude-sonnet-5-5"], live: { usdPerDay: { f91d383f650fc052: 2 } } } } });
    expect((await app.inject({ url: "/api/nous-cloud/gateway/v1/policy", headers: box })).json()).toEqual({ policy: { allowedModels: ["claude-sonnet-5-5"] } });
    const send = (model: string) => app.inject({ method: "POST", url: "/api/nous-cloud/gateway/v1/messages", headers: box, payload: { model, messages: [] } });
    expect((await send("gpt-5.5")).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/api/nous-cloud/gateway/v1beta/models/gemini-3.8-flash-high:generateContent", headers: box, payload: {} })).statusCode).toBe(403);
    expect(forwarded).toHaveLength(0);
    expect((await send("claude-sonnet-5-5")).statusCode).toBe(200);
    expect((await send("auto")).statusCode).toBe(200);
    expect(forwarded).toHaveLength(2);
  });

  it("the box's reader asks at most every 5 minutes, keeps the last policy when the Gateway does not answer, and runs the built-in order before any", async () => {
    let now = 0;
    const answers: Array<Response | Error> = [new Error("down"), Response.json({ policy: { turns: { operator: ["gemini", "auto"] } } }), new Response("", { status: 502 })];
    let asked = 0;
    const reader = createNousCloudPolicyReader((async () => { asked += 1; const next = answers.shift()!; if (next instanceof Error) throw next; return next; }) as unknown as typeof fetch, () => now);
    const gateway = { baseUrl: "https://gw.example/api/nous-cloud/gateway/v1/", apiKey: BOX_KEY };
    expect(await reader.routes(gateway, true)).toEqual(NOUS_CLOUD_BUILT_IN_ROUTES.operator);
    expect(await reader.routes(gateway, true)).toEqual(NOUS_CLOUD_BUILT_IN_ROUTES.operator);
    expect(asked).toBe(1);
    now += 5 * 60_000;
    expect(await reader.routes(gateway, true)).toEqual(["gemini", "auto"]);
    expect(await reader.routes(gateway, false)).toEqual(NOUS_CLOUD_BUILT_IN_ROUTES.background);
    now += 5 * 60_000;
    expect(await reader.routes(gateway, true)).toEqual(["gemini", "auto"]);
    expect(asked).toBe(3);
  });
});
