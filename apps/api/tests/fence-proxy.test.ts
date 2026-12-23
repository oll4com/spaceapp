import { createServer, request } from "node:http";
import { connect, createServer as createTcpServer, type AddressInfo, type Server } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { startFenceProxy } from "../src/fence-proxy.js";

const closers: Array<() => unknown> = [];
afterEach(async () => { for (const close of closers.splice(0)) await close(); });
const listen = async (server: Server) => {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  closers.push(() => server.close());
  return (server.address() as AddressInfo).port;
};
const get = (proxy: number, path: string) => new Promise<{ status: number; body: string }>((resolve, reject) => {
  request({ host: "127.0.0.1", port: proxy, path }, (res) => {
    let body = "";
    res.on("data", (chunk) => { body += chunk; }).on("error", () => undefined).on("close", () => resolve({ status: res.statusCode ?? 0, body }));
  }).on("error", reject).end();
});

describe("the pane browsers' http proxy (EXT121-G12)", () => {
  it("refuses a name that moved to a private address after it was first checked, on any port", async () => {
    let hits = 0;
    const site = await listen(createServer((_req, res) => { hits += 1; res.end("page"); }));
    // 127.0.0.1 stands for the public address and 127.0.0.2 for the private one the record moves to.
    let address = "127.0.0.1";
    const proxy = await startFenceProxy(async () => [{ address, family: 4 }], (checked) => checked === "127.0.0.1", true);
    closers.push(proxy.close);
    expect(await get(proxy.port, `http://rebind.example:${site}/`)).toEqual({ status: 200, body: "page" });
    address = "127.0.0.2";
    expect((await get(proxy.port, `http://rebind.example:${site}/`)).status).toBe(403);
    const answer = await new Promise<string>((resolve) => {
      const socket = connect(proxy.port, "127.0.0.1", () => socket.write(`CONNECT rebind.example:${site} HTTP/1.1\r\nHost: rebind.example\r\n\r\n`));
      socket.once("data", (chunk) => resolve(String(chunk)));
    });
    expect(answer).toMatch(/^HTTP\/1\.1 403/);
    expect(hits).toBe(1);
    expect(proxy.refused).toEqual([]);
  });

  it("outlives a site that answers an impossible status or hangs up", async () => {
    const answers = ["HTTP/1.1 099 No\r\nContent-Length: 0\r\n\r\n", "HTTP/1.1 200 OK\r\nContent-Length: 50\r\n\r\ncut", ""];
    const site = await listen(createTcpServer((socket) => { socket.on("error", () => undefined); socket.once("data", () => socket.end(answers.shift() ?? "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok")); }));
    const proxy = await startFenceProxy(async () => [{ address: "127.0.0.1", family: 4 }], () => true, true);
    closers.push(proxy.close);
    const url = `http://odd.example:${site}/`;
    for (let turn = 0; turn < 3; turn += 1) await Promise.race([get(proxy.port, url).catch(() => null), new Promise((_, fail) => setTimeout(() => fail(new Error("left waiting")), 3_000))]);
    expect(await get(proxy.port, url)).toEqual({ status: 200, body: "ok" });
  });

  it("drops the site's side when the page leaves before the answer", async () => {
    let dropped: () => void = () => undefined;
    const siteDropped = new Promise<void>((resolve) => { dropped = resolve; });
    let asked: () => void = () => undefined;
    const siteAsked = new Promise<void>((resolve) => { asked = resolve; });
    const site = await listen(createServer((_req, res) => { res.on("close", dropped); asked(); }));
    const proxy = await startFenceProxy(async () => [{ address: "127.0.0.1", family: 4 }], () => true, true);
    closers.push(proxy.close);
    const page = request({ host: "127.0.0.1", port: proxy.port, path: `http://slow.example:${site}/` }).on("error", () => undefined);
    page.end();
    await siteAsked;
    page.destroy();
    await siteDropped;
  });
});
