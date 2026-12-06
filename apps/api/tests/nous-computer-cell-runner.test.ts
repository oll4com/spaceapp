import { createServer as createHttpServer, type IncomingHttpHeaders } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { WebSocket, WebSocketServer } from "ws";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFakeCellDriver } from "../src/computer/cell-driver.js";
import { createCellRunnerServer, createRemoteCellDriver } from "../src/computer/cell-runner.js";

const token = "t".repeat(40);
const cell = { tenantId: "tenant:abc", hostId: "nc-cells", memMib: 1024 };

describe("cell runner", () => {
  const fake = createFakeCellDriver({ snapshotBytes: 7 });
  const server = createCellRunnerServer(fake, token);
  let url = "";
  beforeAll(() => new Promise<void>((r) => server.listen(0, "127.0.0.1", () => ((url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`), r()))));
  afterAll(() => new Promise<void>((r) => server.close(() => r())));
  const post = (path: string, body: string, auth = `Bearer ${token}`) =>
    fetch(`${url}${path}`, { method: "POST", headers: { authorization: auth }, body }).then((r) => r.status);

  it("drives the host's driver through the remote driver, errors included", async () => {
    const remote = createRemoteCellDriver({ hosts: { "nc-cells": url, "nc-cells-2": "http://127.0.0.1:1" }, token });
    await remote.create(cell);
    expect(await remote.pauseAndSnapshot(cell)).toEqual({ snapshotBytes: 7 });
    await remote.syncClock(cell, 1_800_000_000_000);
    expect(await remote.exportUserData("tenant:abc", { hostId: null, objectKey: "k" })).toEqual({ exportKey: "exports/tenant:abc/user.ext4" });
    fake.failNext("restore", new Error("no snapshot"));
    await expect(remote.restore(cell)).rejects.toThrow("cell runner restore: 500 no snapshot");
    expect(fake.calls.map((c) => c.op)).toEqual(["create", "pauseAndSnapshot", "syncClock", "exportUserData", "restore"]);
    // Each call goes to its cell's host; a host with no runner fails before any request.
    await expect(remote.create({ ...cell, hostId: "nc-cells-2" })).rejects.toThrow();
    await expect(remote.create({ ...cell, hostId: "elsewhere" })).rejects.toThrow("no runner for host elsewhere");
    expect(fake.calls.length).toBe(5);
  });

  it("refuses a wrong token, an unknown op and bad args before the driver", async () => {
    const before = fake.calls.length;
    expect(await post("/v1/cells/create", JSON.stringify({ args: [cell] }), "Bearer wrong")).toBe(401);
    expect(await post("/v1/cells/create", JSON.stringify({ args: [cell] }), "")).toBe(401);
    expect(await post("/v1/cells/constructor", "{}")).toBe(404);
    expect(await post("/v1/cells/failNext", "{}")).toBe(404);
    expect(await post("/v1/cells/create", JSON.stringify({ args: [{ ...cell, memMib: "1g" }] }))).toBe(400);
    expect(await post("/v1/cells/download", JSON.stringify({ args: [cell] }))).toBe(400);
    expect(await post("/v1/cells/create", "not json")).toBe(400);
    expect(await post("/v1/cells/create", JSON.stringify({ args: [cell], pad: "x".repeat(70_000) })).catch(() => 413)).toBe(413);
    expect(fake.calls.length).toBe(before);
    expect(() => createCellRunnerServer(fake, "short")).toThrow("at least 32");
  });

  it("pipes GET /v1/cells/cdp/<tenant> to the browser cell's Chrome browser target, with the token, never passing it on", async () => {
    // A stand-in for the guest's Chrome on 127.0.0.1:9222, reached through the driver's cdp stream (vsock 5254 on a real host).
    const seen: IncomingHttpHeaders[] = [], tenants: string[] = [];
    const version = JSON.stringify({ Browser: "Chrome/158", webSocketDebuggerUrl: "ws://127.0.0.1:9222/devtools/browser/0f1e-ab" });
    // Like Chrome: a Content-Length and a kept-open connection, so the runner must stop reading at the body's end.
    const chrome = createHttpServer({ keepAlive: true }, (_req, res) => res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(version) }).end(version));
    const wss = new WebSocketServer({ server: chrome, path: "/devtools/browser/0f1e-ab" });
    wss.on("connection", (ws, req) => (seen.push(req.headers), ws.on("message", (m) => ws.send(`echo ${m}`))));
    await new Promise<void>((r) => chrome.listen(0, "127.0.0.1", r));
    const port = (chrome.address() as AddressInfo).port;
    const runner = createCellRunnerServer({ ...fake, cdp: async (tenantId: string) => (tenants.push(tenantId), connect(port, "127.0.0.1")) }, token);
    await new Promise<void>((r) => runner.listen(0, "127.0.0.1", r));
    const base = `ws://127.0.0.1:${(runner.address() as AddressInfo).port}/v1/cells/cdp/${encodeURIComponent("tenant:abc")}`;
    const open = (auth: string, at = base) => new Promise<WebSocket>((resolve, reject) => {
      const ws = new WebSocket(at, { headers: { authorization: auth } });
      ws.once("open", () => resolve(ws)).once("unexpected-response", (_req, res) => reject(new Error(String(res.statusCode)))).once("error", reject);
    });
    try {
      const ws = await open(`Bearer ${token}`);
      const answer = new Promise<string>((r) => ws.once("message", (m) => r(String(m))));
      ws.send('{"id":1,"method":"Browser.getVersion"}');
      expect(await answer).toBe('echo {"id":1,"method":"Browser.getVersion"}');
      ws.close();
      expect(tenants).toEqual(["tenant:abc", "tenant:abc"]);
      expect(seen[0]?.host).toBe("127.0.0.1:9222");
      expect(seen[0]?.authorization).toBeUndefined();
      await expect(open("Bearer wrong")).rejects.toThrow("401");
      await expect(open(`Bearer ${token}`, base.replace("/cdp/", "/cdp/x/y/"))).rejects.toThrow("404");
      // A bad %-escape is refused, and the runner still serves the next tenant (it used to throw out of the upgrade handler).
      await expect(open(`Bearer ${token}`, base.replace(/cdp\/.*$/, "cdp/%E0"))).rejects.toThrow("400");
      await expect(open(`Bearer ${token}`, `ws://127.0.0.1:${(server.address() as AddressInfo).port}/v1/cells/cdp/tenant`)).rejects.toThrow("404");
      expect(await post("/v1/cells/cdp", JSON.stringify({ args: ["tenant:abc"] }))).toBe(400);
      chrome.close();
      wss.close();
      await expect(open(`Bearer ${token}`)).rejects.toThrow("502");
    } finally {
      runner.close();
      chrome.close();
    }
  });
});
