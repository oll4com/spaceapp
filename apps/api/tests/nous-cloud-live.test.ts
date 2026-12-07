import { EventEmitter } from "node:events";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import websocket from "@fastify/websocket";
import type { WebSocket } from "ws";
import { describe, expect, it, vi } from "vitest";
import type { NousCloudPolicy } from "@space/contracts";
import { hashGatewayApiKey } from "@space/gateway";
import { createLiveKitMeter } from "../src/livekit-meter.js";
import { NOUS_CLOUD_LIVE_LIMIT, NOUS_CLOUD_LIVE_MODEL, registerNousCloudLiveRoutes } from "../src/nous-cloud-live.js";
import { registerNousCloudAdminRoutes } from "../src/nous-cloud-admin-routes.js";

// Plan clipboard:-5Mce2Hy6JSm step 4: a box's Live through stable with its own key, metered per account, capped per account (none by default).
const BOX_KEY = "sk-sgw-boxkeyboxkeyboxkeyboxkeyboxkey01";
const OTHER_BOX_KEY = "sk-sgw-otherboxotherboxotherboxotherb01"; // a synthetic test key, not a credential; gitleaks:allow
const keys = new Map([
  [hashGatewayApiKey(BOX_KEY), { name: "Nous Cloud f91d383f650fc052", isActive: true, expiresAt: null, allowedProviders: ["antigravity"] }],
  [hashGatewayApiKey(OTHER_BOX_KEY), { name: "Nous Cloud ab12cd34ef56ab78", isActive: true, expiresAt: null, allowedProviders: ["antigravity"] }],
  [hashGatewayApiKey("sk-sgw-operatorkeyoperatorkeyoperator01"), { name: "Operator laptop", isActive: true, expiresAt: null, allowedProviders: ["claude"] }]
]);

class FakeSocket extends EventEmitter {
  readyState = 0;
  sent: unknown[] = [];
  send(data: unknown) { this.sent.push(data); }
  close() { this.readyState = 3; this.emit("close"); }
  terminate() { this.close(); }
  open() { this.readyState = 1; this.emit("open"); }
  receive(message: unknown) { this.emit("message", Buffer.from(JSON.stringify(message)), false); }
}

async function setup() {
  let policy: NousCloudPolicy = {};
  const service = () => ({ getSettings: async () => ({ nousCloudPolicy: policy }) }) as never;
  const now = Date.parse("2026-12-05T10:00:00Z");
  const meter = createLiveKitMeter(join(mkdtempSync(join(tmpdir(), "nclive-")), "ledger.jsonl"), () => now);
  const upstreams: Array<{ url: string; socket: FakeSocket }> = [];
  const asked: Array<{ url: string; auth: string; body: { model: string; system: string; messages: unknown[] } }> = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    asked.push({ url, auth: String((init.headers as Record<string, string>).authorization), body: JSON.parse(String(init.body)) });
    return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Γεια σου!" } }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const app = Fastify();
  await app.register(websocket);
  registerNousCloudLiveRoutes(app, { routeOptions: {}, websocketRouteOptions: { websocket: true }, meter, now: () => now, fetch: fetchImpl,
    gateway: { url: "http://127.0.0.1:4920/", keyByHash: async (hash) => keys.get(hash) ?? null, service },
    grantKeys: async () => ({ livekit: { url: "wss://x.livekit.cloud", apiKey: "APIkey", apiSecret: "secret" }, cartesia: "c" }),
    connect: (url) => { const socket = new FakeSocket(); upstreams.push({ url, socket }); return socket as unknown as WebSocket; } });
  registerNousCloudAdminRoutes(app, { routeOptions: {}, service, meter, now: () => now, keyFile: join(tmpdir(), "nclive-none.key") });
  await app.ready();
  const session = (key: string, payload: unknown = { language: "auto", instructions: "You are Nous Live." }) =>
    app.inject({ method: "POST", url: "/api/nous-cloud/gateway/v1/live/session", headers: { authorization: `Bearer ${key}` }, payload: payload as object });
  return { app, meter, upstreams, asked, session, setPolicy: (next: NousCloudPolicy) => { policy = next; } };
}

describe("Nous Cloud Live through stable", () => {
  it("opens a session with the box key only, then hears, answers on the key's model and speaks, metering it all on the account", async () => {
    const { app, meter, upstreams, asked, session } = await setup();
    expect((await session("sk-sgw-operatorkeyoperatorkeyoperator01")).statusCode).toBe(401);
    expect((await session(BOX_KEY, { language: "auto" })).statusCode).toBe(400);
    const { ticket } = (await session(BOX_KEY)).json();
    expect(ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const box = await app.injectWS(`/api/nous-cloud/gateway/v1/live/voice/${ticket}`);
    const heard: Array<string | Buffer> = [];
    box.on("message", (data: Buffer, binary: boolean) => heard.push(binary ? data : data.toString("utf8")));
    // LiveKit hears ("auto" still on Deepgram: the Cartesia key is not used, so every second is on the LiveKit meter).
    const { url: sttUrl, socket: stt } = upstreams[0]!;
    expect(sttUrl).toContain("/stt?model=deepgram%2Fnova-3");
    stt.open();
    for (let second = 0; second < 3; second++) box.send(Buffer.alloc(32_000));
    await vi.waitFor(() => expect(stt.sent).toHaveLength(4));
    stt.receive({ type: "final_transcript", transcript: "Τι ώρα είναι;" });
    await vi.waitFor(() => expect(upstreams).toHaveLength(2));
    expect(NOUS_CLOUD_LIVE_MODEL).toBe("codex:gpt-5.6-luna");
    expect(asked[0]).toMatchObject({ url: "http://127.0.0.1:4920/pools/space/v1/chat/completions", auth: `Bearer ${BOX_KEY}`,
      body: { model: NOUS_CLOUD_LIVE_MODEL, store: false, messages: [{ role: "system", content: "You are Nous Live." }, { role: "user", content: "Τι ώρα είναι;" }] } });
    const tts = upstreams[1]!.socket;
    tts.open();
    tts.receive({ type: "output_audio", audio: Buffer.from([1, 0, 2, 0]).toString("base64") });
    tts.receive({ type: "done" });
    await vi.waitFor(() => expect(heard.filter((item) => typeof item === "string").map((item) => JSON.parse(item as string))).toEqual([
      { type: "user_transcript", text: "Τι ώρα είναι;" }, { type: "assistant_text", text: "Γεια σου!" }, { type: "listening" }]));
    expect(heard.find((item) => Buffer.isBuffer(item))).toEqual(Buffer.from([1, 0, 2, 0]));
    box.terminate();
    await vi.waitFor(async () => expect((await meter.byAccount(0)).get("f91d383f650fc052")).toMatchObject({ seconds: 3, characters: 9 }));
    expect((await meter.byAccount(0)).has("ab12cd34ef56ab78")).toBe(false);

    // A ticket is one use.
    const again = await app.injectWS(`/api/nous-cloud/gateway/v1/live/voice/${ticket}`);
    const code = await new Promise<number>((resolve) => again.on("close", (closeCode: number) => resolve(closeCode)));
    expect(code).toBe(1008);
    await app.close();
  });

  it("caps only the accounts the policy names (none by default), and the admin sees each account's Live minutes and cost", async () => {
    const { app, meter, session, setPolicy } = await setup();
    await meter.record({ source: "live", kind: "stt", model: "deepgram/nova-3", seconds: 600, account: "f91d383f650fc052" });
    expect((await session(BOX_KEY)).statusCode).toBe(200);
    setPolicy({ live: { usdPerDay: { f91d383f650fc052: 0.05 } } });
    const refused = await session(BOX_KEY);
    expect([refused.statusCode, refused.json().error.message]).toEqual([403, NOUS_CLOUD_LIVE_LIMIT]);
    expect((await session(OTHER_BOX_KEY)).statusCode).toBe(200);
    setPolicy({ live: { usdPerDay: { f91d383f650fc052: 1 } } });
    expect((await session(BOX_KEY)).statusCode).toBe(200);
    await app.close();
  });
});
