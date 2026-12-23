import { lookup } from "node:dns/promises";
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { connect, type AddressInfo, type Socket } from "node:net";
import { pipeline } from "node:stream";
import { isPublicAddress, publicTarget } from "./public-url-fetch.js";

type Resolver = (hostname: string) => Promise<Array<{ address: string; family: number }>>;
// shortcut: web ports only (80/443), so a looked-at page cannot probe other services; allow more if real pages need them.
const WEB_PORTS = new Set([80, 443]);

/**
 * A forward proxy (CONNECT and plain HTTP) that reaches only the hosts `allow` passes, on the address it checked; what it refused is listed.
 * `anyPort` is for pane browsers: sites on other ports open, and no list is kept (their proxy lives as long as the Browser Host).
 */
export async function startFenceProxy(resolve: Resolver = (host) => lookup(host, { all: true }), allow: (address: string) => boolean = isPublicAddress, anyPort = false) {
  const refused: string[] = [];
  const refuse = (host: string) => { if (!anyPort) refused.push(host); };
  const target = async (host: string, port: number) => {
    if (!anyPort && !WEB_PORTS.has(port)) throw new Error(`port ${port} is not a web port`);
    return (await publicTarget(new URL(`http://${host.includes(":") && !host.startsWith("[") ? `[${host}]` : host}/`), resolve, allow)).address;
  };
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let url: URL;
    try { url = new URL(req.url ?? ""); } catch { res.writeHead(400).end(); return; }
    const port = Number(url.port || 80);
    target(url.hostname, port).then((address) => {
      if (res.destroyed) return;
      const headers = { ...req.headers }; delete headers["proxy-connection"]; delete headers["proxy-authorization"];
      const upstream = httpRequest({ host: address, port, method: req.method, path: `${url.pathname}${url.search}`, headers: { ...headers, host: url.host } }, (answer) => {
        // Both throw here, outside any promise: writeHead on a status it refuses (099), pipeline on a page Chrome already left. That ends this request, not the process.
        try { res.writeHead(answer.statusCode ?? 502, answer.headers); pipeline(answer, res, () => undefined); } catch { res.destroy(); answer.destroy(); }
      });
      upstream.on("error", () => res.destroy());
      res.on("close", () => upstream.destroy());
      pipeline(req, upstream, () => undefined);
    }, () => { refuse(url.host); res.writeHead(403).end(); }).catch(() => res.destroy());
  });
  server.on("connect", (req: IncomingMessage, socket: Socket, head: Buffer) => {
    const match = /^(\[[^\]]+\]|[^:]+):(\d+)$/.exec(req.url ?? "");
    const host = match?.[1]?.replace(/^\[|\]$/g, "") ?? "";
    const port = Number(match?.[2]);
    socket.on("error", () => socket.destroy());
    target(host, port).then((address) => {
      if (socket.destroyed) return;
      const upstream = connect(port, address, () => { socket.write("HTTP/1.1 200 Connection Established\r\n\r\n"); upstream.write(head); upstream.pipe(socket); socket.pipe(upstream); });
      upstream.on("error", () => socket.destroy());
      socket.on("close", () => upstream.destroy());
    }, () => { refuse(req.url ?? ""); socket.end("HTTP/1.1 403 Forbidden\r\n\r\n"); }).catch(() => socket.destroy());
  });
  await new Promise<void>((done, fail) => { server.once("error", fail); server.listen(0, "127.0.0.1", done); });
  return { port: (server.address() as AddressInfo).port, refused, close: () => new Promise<void>((done) => { server.closeAllConnections(); server.close(() => done()); }) };
}
