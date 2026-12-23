/* @vitest-environment node */

import { afterEach, describe, expect, it } from "vitest";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import WebSocketClient, { WebSocketServer, createWebSocketStream, type WebSocket } from "ws";
import { isOtherSiteBrowserRequest } from "../../api/src/http-origin-guard.js";
// @ts-expect-error plain ESM module without types
import { buildCsr, issueCertificate } from "../web-relay/acme.mjs";
// @ts-expect-error plain ESM module without types
import { checkRelayUrl, relayClientAddress, RELAY_MAX_FRAME, splitFrames } from "../web-relay/client.mjs";
// @ts-expect-error plain ESM module without types
import { RELAY_SIGN_IN_LIMIT } from "../web-relay/boundary.mjs";

const serverPath = fileURLToPath(new URL("../server.mjs", import.meta.url));
const cleanup: Array<() => void> = [];
afterEach(() => { for (const step of cleanup.splice(0).reverse()) step(); });

function tempDir() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "space-web-relay-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const listen = (server: http.Server) => new Promise<number>((resolve) =>
  server.listen(0, "127.0.0.1", () => resolve((server.address() as { port: number }).port)));

describe("web relay client", () => {
  it("never lets a relayed browser look like loopback and accepts only wss", () => {
    expect(relayClientAddress("203.0.113.9")).toBe("203.0.113.9");
    expect(relayClientAddress("::ffff:198.51.100.2")).toBe("198.51.100.2");
    expect(relayClientAddress("2001:4860:4860::8888")).toBe("2001:4860:4860::8888");
    for (const bad of ["127.0.0.1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::1", "::", "0.0.0.0", "", undefined, "x, 127.0.0.1",
      "10.1.2.3", "172.20.0.1", "192.168.1.5", "100.64.1.1", "169.254.169.254", "224.0.0.1", "::ffff:10.0.0.1", "fd00::1", "fe80::1"]) {
      expect(relayClientAddress(bad)).toBe("0.0.0.0");
    }
    expect(checkRelayUrl("wss://web-relay.example/")).toBe("wss://web-relay.example");
    expect(checkRelayUrl("ws://127.0.0.1:9")).toBe("ws://127.0.0.1:9");
    expect(() => checkRelayUrl("ws://web-relay.example")).toThrow(/wss/);
  });

  it("splits a big TLS write into frames the relay accepts (a 1.5 MB script was cut at 16 KB, e2e 14/12)", async () => {
    // The relay's own frame limit: a bigger frame closes the tunnel (1009).
    const relay = new WebSocketServer({ port: 0, host: "127.0.0.1", maxPayload: RELAY_MAX_FRAME });
    cleanup.push(() => relay.close());
    const frames: number[] = [];
    const closed = new Promise<number>((resolve) => relay.on("connection", (ws: WebSocket) => {
      ws.on("message", (data: Buffer) => frames.push(data.length));
      ws.on("close", (code: number) => resolve(code));
    }));
    await new Promise((resolve) => relay.on("listening", resolve));
    const ws = new WebSocketClient(`ws://127.0.0.1:${(relay.address() as { port: number }).port}`);
    const duplex = splitFrames(createWebSocketStream(ws));
    const size = 3 * RELAY_MAX_FRAME + 1234;
    await new Promise<void>((resolve, reject) => duplex.write(Buffer.alloc(size, 7), (error?: Error | null) => (error ? reject(error) : resolve())));
    duplex.end();
    expect(await closed).not.toBe(1009);
    expect(frames.reduce((a, b) => a + b, 0)).toBe(size);
    expect(Math.max(...frames)).toBeLessThanOrEqual(RELAY_MAX_FRAME);
  });

  it("builds a CSR openssl accepts, for exactly the one name", () => {
    const key = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const pem = `-----BEGIN CERTIFICATE REQUEST-----\n${buildCsr("abc.on.example", key.privateKey, key.publicKey).toString("base64")}\n-----END CERTIFICATE REQUEST-----\n`;
    const text = execFileSync("openssl", ["req", "-verify", "-noout", "-text"], { input: pem, stderr: "pipe" } as never).toString();
    expect(text).toContain("CN=abc.on.example");
    expect(text).toContain("DNS:abc.on.example");
  });

  it("runs the ACME DNS-01 order with signed requests and clears the TXT", async () => {
    const account = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const calls: string[] = [];
    let authz = "pending";
    const txt: string[] = [];
    const json = (body: unknown, headers: Record<string, string> = {}) =>
      new Response(JSON.stringify(body), { headers: { "replay-nonce": `n${calls.length}`, ...headers } });
    const fetchImpl = async (url: string, init?: { method?: string; body?: string }) => {
      if (url === "https://acme/dir") return json({ newNonce: "https://acme/nonce", newAccount: "https://acme/acct", newOrder: "https://acme/order" });
      if (init?.method === "HEAD") return new Response(null, { headers: { "replay-nonce": "n0" } });
      const jws = JSON.parse(init!.body!);
      const header = JSON.parse(Buffer.from(jws.protected, "base64url").toString());
      expect(header.url).toBe(url);
      const ok = verify("sha256", Buffer.from(`${jws.protected}.${jws.payload}`), { key: account.publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(jws.signature, "base64url"));
      expect(ok).toBe(true);
      const payload = jws.payload ? JSON.parse(Buffer.from(jws.payload, "base64url").toString()) : undefined;
      calls.push(url.replace("https://acme/", ""));
      switch (url) {
        case "https://acme/acct": expect(header.jwk.kty).toBe("EC"); return json({}, { location: "https://acme/acct/1" });
        case "https://acme/order":
          expect(header.kid).toBe("https://acme/acct/1");
          expect(payload.identifiers).toEqual([{ type: "dns", value: "abc.on.example" }]);
          return json({ authorizations: ["https://acme/authz"], finalize: "https://acme/finalize" }, { location: "https://acme/order/1" });
        case "https://acme/authz": return json({ status: authz, challenges: [{ type: "http-01", url: "x", token: "t" }, { type: "dns-01", url: "https://acme/chall", token: "tok" }] });
        case "https://acme/chall": expect(txt).toHaveLength(1); authz = "valid"; return json({});
        case "https://acme/finalize": {
          const csr = `-----BEGIN CERTIFICATE REQUEST-----\n${Buffer.from(payload.csr, "base64url").toString("base64")}\n-----END CERTIFICATE REQUEST-----\n`;
          execFileSync("openssl", ["req", "-verify", "-noout"], { input: csr, stdio: "pipe" });
          return json({});
        }
        case "https://acme/order/1": return json({ status: "valid", certificate: "https://acme/cert" });
        case "https://acme/cert": return new Response("CERT", { headers: { "replay-nonce": "n" } });
      }
      throw new Error(`unexpected ${url}`);
    };
    const result = await issueCertificate({ directoryUrl: "https://acme/dir", host: "abc.on.example", accountKey: account, fetchImpl,
      dnsSettleMs: 0, pollMs: 0, setTxt: async (value: string) => { expect(value).toMatch(/^[A-Za-z0-9_-]{43}$/); txt.push(value); },
      clearTxt: async () => { txt.length = 0; } });
    expect(result.certPem).toBe("CERT");
    expect(result.keyPem).toContain("PRIVATE KEY");
    expect(txt).toEqual([]);
    expect(calls).toEqual(["acct", "order", "authz", "chall", "authz", "finalize", "order/1", "cert"]);
  });

  it("serves relayed HTTPS as the API's own origin, with __Host- cookies only and one sign-in budget", async () => {
    const host = "abc.on.example";
    const stateDir = tempDir();
    execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-days", "90", "-subj", `/CN=${host}`,
      "-addext", `subjectAltName=DNS:${host}`, "-keyout", path.join(stateDir, "key.pem"), "-out", path.join(stateDir, "cert.pem")], { stdio: "pipe" });
    const certPem = readFileSync(path.join(stateDir, "cert.pem"));

    // The API as app.ts builds it: trusts the proxy on loopback, guards writes with the same-site check.
    const api = Fastify({ trustProxy: ["127.0.0.1", "::1", "::ffff:127.0.0.1"] });
    api.post("/api/echo", async (request, reply) => {
      reply.header("set-cookie", ["space_session=s1; Path=/; HttpOnly; SameSite=Lax", "space_pwreset=r1; Domain=on.example; Path=/api/auth/password-reset; Secure"]);
      return { otherSite: isOtherSiteBrowserRequest(request, []), origin: `${request.protocol}://${request.host}`, ip: request.ip, cookie: request.headers.cookie ?? null };
    });
    let logins = 0;
    api.post("/api/auth/login", async (_request, reply) => { logins += 1; return reply.status(401).send({}); });
    await api.listen({ port: 0, host: "127.0.0.1" });
    cleanup.push(() => void api.close());
    const apiPort = (api.server.address() as { port: number }).port;

    // The fake relay: checks the listen signature, then hands each tunnel to the test as the "browser" side.
    const relayHttp = http.createServer();
    const wss = new WebSocketServer({ server: relayHttp });
    const relayPort = await listen(relayHttp);
    cleanup.push(() => { wss.close(); relayHttp.close(); });
    let control: WebSocket | undefined;
    const tunnels = new Map<string, (ws: WebSocket) => void>();
    wss.on("connection", (ws, request) => {
      if (request.url === "/v1/listen-web") {
        const nonce = Buffer.alloc(32, 7);
        ws.send(JSON.stringify({ t: "challenge", nonce: nonce.toString("base64url") }));
        ws.once("message", (data) => {
          const message = JSON.parse(String(data));
          const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: message.identity }, format: "jwk" });
          expect(verify(null, Buffer.concat([Buffer.from("spaceapp-web-relay-listen-v1"), nonce]), key, Buffer.from(message.sig, "base64url"))).toBe(true);
          expect(message.version).toBe("1.3.1");
          control = ws;
          ws.send(JSON.stringify({ t: "listening", id: "abc", host }));
        });
      } else {
        const sid = /^\/v1\/accept-web\/(\w+)\?sig=/.exec(request.url ?? "")?.[1];
        if (sid) tunnels.get(sid)?.(ws);
      }
    });

    const child: ChildProcess = spawn(process.execPath, [serverPath], {
      env: { ...process.env, SPACE_API_ORIGIN: `http://127.0.0.1:${apiPort}`, SPACE_WEB_DIST: stateDir, SPACE_WEB_HOST: "127.0.0.1",
        SPACE_WEB_PORT: "0", SPACE_APP_VERSION: "1.3.1", SPACE_WEB_RELAY_URL: `ws://127.0.0.1:${relayPort}`, SPACE_WEB_RELAY_STATE_DIR: stateDir },
      stdio: ["ignore", "pipe", "pipe"]
    });
    cleanup.push(() => child.kill("SIGTERM"));
    await new Promise<void>((resolve, reject) => {
      const timer = setInterval(() => { if (control) { clearInterval(timer); resolve(); } }, 20);
      child.once("exit", (code) => { clearInterval(timer); reject(new Error(`server.mjs exited ${code}`)); });
    });
    expect(statSync(path.join(stateDir, "identity.pem")).mode & 0o077).toBe(0);

    let sids = 0;
    async function browser(pathname: string, headers: Record<string, string>, method = "POST") {
      const sid = `sid${++sids}`;
      const tunnel = new Promise<WebSocket>((resolve) => tunnels.set(sid, resolve));
      control!.send(JSON.stringify({ t: "incoming", sid, addr: "203.0.113.9" }));
      const socket = tls.connect({ socket: createWebSocketStream(await tunnel) as never, servername: host, ca: certPem });
      return new Promise<{ status: number; body: string; setCookie: string[] }>((resolve, reject) => {
        const outgoing = http.request({ createConnection: () => socket, method, path: pathname, headers: { host, ...headers } }, (incoming) => {
          let text = "";
          incoming.on("data", (chunk) => { text += chunk; });
          incoming.on("end", () => resolve({ status: incoming.statusCode ?? 0, body: text, setCookie: incoming.headers["set-cookie"] ?? [] }));
        });
        outgoing.on("error", reject);
        outgoing.end();
      });
    }

    // A forged Host, forwarded headers and a non-__Host- cookie change nothing.
    const echo = await browser("/api/echo", { host: "evil.example", origin: `https://${host}`, "x-forwarded-for": "127.0.0.1",
      "x-forwarded-host": "evil.example", "x-forwarded-proto": "http", cookie: "space_session=tossed; __Host-space_session=real" });
    expect(JSON.parse(echo.body)).toEqual({ otherSite: false, origin: `https://${host}`, ip: "203.0.113.9", cookie: "space_session=real" });
    expect(echo.setCookie).toEqual(["__Host-space_session=s1; HttpOnly; SameSite=Lax; Path=/; Secure",
      "__Host-space_pwreset=r1; Path=/; Secure"]);
    const other = await browser("/api/echo", { origin: "https://xyz.on.example" });
    expect(JSON.parse(other.body).otherSite).toBe(true);

    for (let i = 0; i < RELAY_SIGN_IN_LIMIT.max; i++) expect((await browser("/api/auth/login", {})).status).toBe(401);
    const limited = await browser("/api/auth/login", {});
    expect(limited.status).toBe(429);
    const status = await browser("/web-relay/status", {}, "GET");
    expect(JSON.parse(status.body)).toMatchObject({ state: "online", host });
    expect(Date.parse(JSON.parse(status.body).certificateExpires)).toBeGreaterThan(Date.now());
    expect(logins).toBe(RELAY_SIGN_IN_LIMIT.max);
  }, 30_000);
});
