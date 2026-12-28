import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { instanceBackgroundJobEnabled } from "@space/contracts";
import { createGatewayDownWatch, gatewayHealthy } from "../src/gateway/gateway-down-watch.js";

describe("Space Gateway down watch", () => {
  it("alerts every admin once after a minute down and clears the card once the gateway has answered for 5 minutes", async () => {
    let up = true, clock = Date.parse("2026-10-19T12:24:58.000Z");
    const raised: Array<{ ownerUserId: string; severity: string; dedupeKey: string | null; title: string }> = [];
    const resolved: string[] = [];
    const watch = createGatewayDownWatch({
      probe: async () => { if (!up) throw new Error("ECONNREFUSED"); return true; },
      admins: async () => ["user:operator", "user:admin-2"],
      raise: async (n) => { raised.push(n as never); },
      resolve: async (owner, key) => { resolved.push(`${owner} ${key}`); },
      log: { warn() {} }, now: () => clock
    });
    await watch.tick();
    up = false;
    await watch.tick();
    clock += 59_000; await watch.tick();
    expect(raised).toEqual([]);
    clock += 2_000; await watch.tick();
    clock += 60_000; await watch.tick();
    expect(raised).toHaveLength(2);
    expect(raised[0]).toMatchObject({ ownerUserId: "user:operator", severity: "ATTENTION", dedupeKey: "gateway:down", title: "Space Gateway is down" });
    up = true; await watch.tick();
    clock += 299_000; await watch.tick();
    expect(resolved).toEqual([]);
    clock += 2_000; await watch.tick();
    expect(resolved).toEqual(["user:operator gateway:down", "user:admin-2 gateway:down"]);
  });

  it("keeps one card through a flapping gateway (2026-12-16: 6 blips in 47 min raised 30 cards)", async () => {
    let up = false, clock = Date.parse("2026-12-16T09:21:10.000Z");
    const raised: unknown[] = [], resolved: string[] = [];
    const watch = createGatewayDownWatch({
      probe: async () => up, admins: async () => ["user:operator"],
      raise: async (n) => { raised.push(n); }, resolve: async (owner) => { resolved.push(owner); },
      log: { warn() {} }, now: () => clock
    });
    await watch.tick();
    clock += 61_000; await watch.tick();
    for (const [upFor, downFor] of [[20_000, 120_000], [100_000, 120_000], [180_000, 120_000]]) {
      up = true; await watch.tick(); clock += upFor; await watch.tick();
      up = false; await watch.tick(); clock += downFor; await watch.tick();
    }
    expect(raised).toHaveLength(1);
    expect(resolved).toEqual([]);
    up = true; await watch.tick(); clock += 300_000; await watch.tick();
    expect(resolved).toEqual(["user:operator"]);
  });

  it("raises one card over a stand-in gateway that really flaps on a local port (refused, 503, back), and clears it after 5 min up", async () => {
    // A stand-in /health server, never the panes' gateway: 19/12 operator asked for a flap proof that does not stop it.
    let mode: "up" | "503" = "up";
    const handler = (_req: unknown, res: { writeHead(code: number): void; end(body: string): void }) => { res.writeHead(mode === "up" ? 200 : 503); res.end("{}"); };
    let server: Server = createServer(handler);
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const port = (server.address() as AddressInfo).port, url = `http://127.0.0.1:${port}`;
    const stop = () => new Promise<void>((done) => server.close(() => done()));
    const start = async () => { server = createServer(handler); await new Promise<void>((done) => server.listen(port, "127.0.0.1", done)); };
    let clock = Date.parse("2026-12-19T09:21:00.000Z");
    const raised: Array<{ ownerUserId: string; kind: string; dedupeKey: string | null }> = [], resolved: string[] = [];
    const watch = createGatewayDownWatch({
      probe: () => gatewayHealthy(url), admins: async () => ["user:operator", "user:admin-2"],
      raise: async (n) => { raised.push(n as never); }, resolve: async (owner) => { resolved.push(owner); },
      log: { warn() {} }, now: () => clock
    });
    try {
      await watch.tick();
      await stop(); await watch.tick();                          // connection refused
      clock += 61_000; await watch.tick();
      expect(raised.map((n) => `${n.ownerUserId} ${n.kind} ${n.dedupeKey}`)).toEqual(["user:operator GATEWAY_DOWN gateway:down", "user:admin-2 GATEWAY_DOWN gateway:down"]);
      await start(); clock += 20_000; await watch.tick();         // back for 20 s
      mode = "503"; clock += 20_000; await watch.tick();          // answers 503: down again
      clock += 120_000; await watch.tick();
      mode = "up"; clock += 20_000; await watch.tick();
      clock += 299_000; await watch.tick();
      expect(raised).toHaveLength(2);
      expect(resolved).toEqual([]);
      clock += 2_000; await watch.tick();
      expect(resolved).toEqual(["user:operator", "user:admin-2"]);
    } finally {
      if (server.listening) await stop();
    }
  });

  it("closes the card an earlier version left on a self-hosted install (1.2.0 lab vm_lab_n 2/11: Nous relayed it with a sudo command)", async () => {
    const resolved: string[] = [];
    const watch = createGatewayDownWatch({
      probe: async () => false, admins: async () => ["user:operator"], raise: async () => {},
      resolve: async (owner, key) => { resolved.push(`${owner} ${key}`); }, log: { warn() {} }
    });
    await watch.clearStale();
    expect(resolved).toEqual(["user:operator gateway:down"]);
    expect(instanceBackgroundJobEnabled({ SPACE_INSTANCE: "stable", SPACE_PUBLIC_DISTRIBUTION: "true" } as never, "gateway-down-notify")).toBe(false);
  });

  it("runs on stable only: dev shares stable's gateway and would announce it twice", () => {
    expect(instanceBackgroundJobEnabled({ SPACE_INSTANCE: "stable" } as never, "gateway-down-notify")).toBe(true);
    expect(instanceBackgroundJobEnabled({ SPACE_INSTANCE: "dev" } as never, "gateway-down-notify")).toBe(false);
  });
});
