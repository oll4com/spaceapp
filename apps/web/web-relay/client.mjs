// Instance side of the web relay (docs/agents/web-relay.md): an outbound control socket, a Let's Encrypt certificate for
// <id>.on.spaceapp.dev through the relay's DNS-01, and each browser tunnel fed as TLS into the web server.
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, X509Certificate } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import tls from "node:tls";
import WebSocket, { createWebSocketStream } from "ws";
import { issueCertificate, LETS_ENCRYPT_DIRECTORY } from "./acme.mjs";

const RENEW_BEFORE_MS = 30 * 86_400_000;
const RENEW_CHECK_MS = 12 * 3_600_000;
const b64u = (data) => Buffer.from(data).toString("base64url");

/** The relay closes a tunnel on a frame over 65,535 bytes (oll4-cloud WEB_RELAY_LIMITS.maxFrame). */
export const RELAY_MAX_FRAME = 65_535;

/** TLS hands the stream writes far larger than one frame (a big script got cut at 16 KB, e2e 14/12): send them in pieces. */
export function splitFrames(duplex) {
  const sendWhole = duplex._write.bind(duplex);
  duplex._write = function writeSplit(chunk, encoding, callback) {
    if (chunk.length <= RELAY_MAX_FRAME) return sendWhole(chunk, encoding, callback);
    sendWhole(chunk.subarray(0, RELAY_MAX_FRAME), encoding,
      (error) => (error ? callback(error) : writeSplit(chunk.subarray(RELAY_MAX_FRAME), encoding, callback)));
  };
  return duplex;
}

/** Only wss, except ws to a loopback relay (tests, a local relay). */
export function checkRelayUrl(text) {
  const url = new URL(text);
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const loopback = hostname === "localhost" || hostname === "::1" || /^127\.\d+\.\d+\.\d+$/.test(hostname);
  if (url.protocol !== "wss:" && !(url.protocol === "ws:" && loopback)) throw new Error("SPACE_WEB_RELAY_URL must be wss://");
  return url.origin;
}

// A browser reaches the relay over the internet (DNAT without SNAT), so only a public address is real; anything else is a lying
// relay that must not look like the LAN, a trusted proxy or an IP allow list entry (security review B2, 14/12).
const NOT_PUBLIC = new net.BlockList();
for (const [prefix, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]]) NOT_PUBLIC.addSubnet(prefix, bits, "ipv4");
const GLOBAL_V6 = new net.BlockList();
GLOBAL_V6.addSubnet("2000::", 3, "ipv6");

/** The address the API sees for a relayed browser: public only, never loopback, so isLoopbackRequest is never true over the relay. */
export function relayClientAddress(addr) {
  const ip = typeof addr === "string" ? addr.replace(/^::ffff:(?=\d+\.)/i, "") : "";
  const family = net.isIP(ip);
  if (family === 4 && !NOT_PUBLIC.check(ip, "ipv4")) return ip;
  if (family === 6 && GLOBAL_V6.check(ip, "ipv6")) return ip;
  return "0.0.0.0";
}

function writePrivate(file, data) {
  writeFileSync(`${file}.tmp`, data, { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}

function loadIdentity(stateDir) {
  const file = path.join(stateDir, "identity.pem");
  if (!existsSync(file)) writePrivate(file, generateKeyPairSync("ed25519").privateKey.export({ format: "pem", type: "pkcs8" }));
  const privateKey = createPrivateKey(readFileSync(file));
  const raw = createPublicKey(privateKey).export({ format: "der", type: "spki" }).subarray(-32);
  return { privateKey, publicB64: b64u(raw), sign: (label, data) => b64u(sign(null, Buffer.concat([Buffer.from(label), data]), privateKey)) };
}

function loadAccountKey(stateDir) {
  const file = path.join(stateDir, "acme-account.pem");
  if (!existsSync(file)) writePrivate(file, generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "pem", type: "pkcs8" }));
  const privateKey = createPrivateKey(readFileSync(file));
  return { privateKey, publicKey: createPublicKey(privateKey) };
}

/**
 * Starts the relay client; `server` is the web app's http.Server (each tunnel's TLS socket is emitted to it as a connection).
 * `onSocket(tlsSocket, addr)` lets the caller tag the socket. Returns { status(), close() }.
 */
export function startWebRelay({ url, stateDir, server, acmeDirectory = LETS_ENCRYPT_DIRECTORY, onSocket = () => {}, log = console,
  acmeOptions = {}, WebSocketImpl = WebSocket }) {
  const origin = checkRelayUrl(url);
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  chmodSync(stateDir, 0o700);
  const identity = loadIdentity(stateDir);
  const certFile = path.join(stateDir, "cert.pem"), keyFile = path.join(stateDir, "key.pem");
  let secureContext = null, certExpiry = null, host = null, state = "connecting", control = null, closed = false;
  let backoffMs = 1_000, retryTimer = null, issuing = null, pendingAcme = null;

  function loadCert() {
    if (!existsSync(certFile) || !existsSync(keyFile)) return;
    const cert = readFileSync(certFile), key = readFileSync(keyFile);
    const parsed = new X509Certificate(cert);
    if (host && !parsed.checkHost(host)) return;
    certExpiry = new Date(parsed.validTo);
    secureContext = tls.createSecureContext({ cert, key });
  }

  // One acme-set/acme-clear answer at a time: the relay answers in order.
  function acme(message) {
    return new Promise((resolve, reject) => {
      if (!control || control.readyState !== WebSocket.OPEN) return reject(new Error("relay offline"));
      pendingAcme = { resolve, reject };
      control.send(JSON.stringify(message));
    });
  }

  async function ensureCert() {
    loadCert();
    if (secureContext && certExpiry.getTime() - Date.now() > RENEW_BEFORE_MS) return;
    if (issuing) return issuing;
    issuing = issueCertificate({ directoryUrl: acmeDirectory, host, accountKey: loadAccountKey(stateDir), ...acmeOptions,
      setTxt: (value) => acme({ t: "acme-set", value }), clearTxt: () => acme({ t: "acme-clear" }) })
      .then(({ certPem, keyPem }) => {
        writePrivate(keyFile, keyPem);
        writePrivate(certFile, certPem);
        loadCert();
        log.info?.(JSON.stringify({ service: "space-web", event: "web-relay.cert", host, expires: certExpiry?.toISOString() }));
      })
      .catch((error) => log.error?.(JSON.stringify({ service: "space-web", event: "web-relay.cert-failed", error: String(error.message ?? error) })))
      .finally(() => { issuing = null; });
    return issuing;
  }
  const renewTimer = setInterval(() => { if (host && state === "online") void ensureCert(); }, RENEW_CHECK_MS);
  renewTimer.unref();

  function accept(sid, addr) {
    if (!secureContext) return; // no certificate yet: the relay drops the browser after 10 s
    const ws = new WebSocketImpl(`${origin}/v1/accept-web/${sid}?sig=${identity.sign("spaceapp-web-relay-accept-v1", Buffer.from(sid))}`);
    // The ClientHello can come with the upgrade answer, so the stream is attached before `open`.
    const duplex = splitFrames(createWebSocketStream(ws));
    duplex.on("error", () => duplex.destroy());
    const socket = new tls.TLSSocket(duplex, { isServer: true, secureContext });
    socket.on("error", () => socket.destroy());
    onSocket(socket, relayClientAddress(addr));
    server.emit("connection", socket);
  }

  function connect() {
    if (closed) return;
    const ws = new WebSocketImpl(`${origin}/v1/listen-web`);
    control = ws;
    ws.on("message", (data, binary) => {
      if (binary) return;
      let message;
      try { message = JSON.parse(String(data)); } catch { return; }
      if (message.t === "challenge" && typeof message.nonce === "string") {
        // The open relay refuses an instance without a version: run-spaceapp 1.3.0 has a Node with CVE-2026-143945 and sends none.
        ws.send(JSON.stringify({ t: "listen-web", identity: identity.publicB64, version: process.env.SPACE_APP_VERSION,
          sig: identity.sign("spaceapp-web-relay-listen-v1", Buffer.from(message.nonce, "base64url")) }));
      } else if (message.t === "listening") {
        host = message.host;
        state = "online";
        backoffMs = 1_000;
        log.info?.(JSON.stringify({ service: "space-web", event: "web-relay.online", host }));
        void ensureCert();
      } else if (message.t === "incoming" && typeof message.sid === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(message.sid)) {
        accept(message.sid, message.addr);
      } else if (message.t === "acme" && pendingAcme) {
        const pending = pendingAcme;
        pendingAcme = null;
        if (message.ok) pending.resolve();
        else pending.reject(new Error(`relay acme: ${message.error ?? "failed"}`));
      }
    });
    ws.on("error", () => undefined);
    ws.on("close", (code) => {
      if (control === ws) control = null;
      pendingAcme?.reject(new Error("relay closed"));
      pendingAcme = null;
      if (closed) return;
      state = "offline";
      // 4403 denied: the relay shut this id; retry slowly.
      const delay = code === 4403 ? 3_600_000 : backoffMs;
      backoffMs = Math.min(backoffMs * 2, 60_000);
      retryTimer = setTimeout(connect, delay);
      retryTimer.unref();
    });
  }
  connect();

  return {
    status: () => ({ state, host, certificateExpires: certExpiry?.toISOString() ?? null }),
    close() {
      closed = true;
      clearTimeout(retryTimer);
      clearInterval(renewTimer);
      control?.close();
    }
  };
}
