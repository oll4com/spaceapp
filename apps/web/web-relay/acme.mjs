// ACME (RFC 8555) DNS-01 for this instance's own name <id>.on.spaceapp.dev (docs/agents/web-relay.md): the relay writes the TXT, the
// instance keeps the private key. Node crypto only: ES256 JWS and a P-256 CSR with one SAN.
import { createHash, generateKeyPairSync, sign } from "node:crypto";

export const LETS_ENCRYPT_DIRECTORY = "https://acme-v02.api.letsencrypt.org/directory";
const b64u = (data) => Buffer.from(data).toString("base64url");

// --- DER, only what a CSR needs ---
function derLength(n) {
  if (n < 0x80) return Buffer.from([n]);
  if (n < 0x100) return Buffer.from([0x81, n]);
  return Buffer.from([0x82, n >> 8, n & 0xff]);
}
const der = (tag, ...parts) => {
  const body = Buffer.concat(parts.map((part) => Buffer.from(part)));
  return Buffer.concat([Buffer.from([tag]), derLength(body.length), body]);
};
function oid(text) {
  const [a, b, ...rest] = text.split(".").map(Number);
  const bytes = [40 * a + b];
  for (const value of rest) {
    const chunk = [value & 0x7f];
    for (let v = value >> 7; v > 0; v >>= 7) chunk.unshift((v & 0x7f) | 0x80);
    bytes.push(...chunk);
  }
  return der(0x06, bytes);
}

/** A PKCS#10 request for `host` (CN and the one dNSName SAN), signed with the P-256 `privateKey`. */
export function buildCsr(host, privateKey, publicKey) {
  const name = der(0x30, der(0x31, der(0x30, oid("2.5.4.3"), der(0x0c, Buffer.from(host)))));
  const san = der(0x30, oid("2.5.29.17"), der(0x04, der(0x30, der(0x82, Buffer.from(host)))));
  const attributes = der(0xa0, der(0x30, oid("1.2.840.113549.1.9.14"), der(0x31, der(0x30, san))));
  const info = der(0x30, der(0x02, [0]), name, publicKey.export({ format: "der", type: "spki" }), attributes);
  const signature = sign("sha256", info, privateKey);
  return der(0x30, info, der(0x30, oid("1.2.840.10045.4.3.2")), der(0x03, [0], signature));
}

/** RFC 7638 thumbprint of a P-256 public JWK. */
export function jwkThumbprint(jwk) {
  return b64u(createHash("sha256").update(JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y })).digest());
}

/** The DNS-01 TXT value for a challenge token. */
export const dnsChallengeValue = (token, thumbprint) => b64u(createHash("sha256").update(`${token}.${thumbprint}`).digest());

/**
 * Gets a certificate for `host`. `setTxt(value)` must resolve once the relay wrote `_acme-challenge.<host>`; `clearTxt()` removes it.
 * Returns { certPem, keyPem } (a fresh P-256 key per certificate).
 */
export async function issueCertificate({ directoryUrl = LETS_ENCRYPT_DIRECTORY, host, accountKey, setTxt, clearTxt, fetchImpl = fetch,
  dnsSettleMs = 15_000, pollMs = 2_000, pollTries = 90 }) {
  const directory = await (await fetchImpl(directoryUrl)).json();
  const jwk = accountKey.publicKey.export({ format: "jwk" });
  const thumbprint = jwkThumbprint(jwk);
  let nonce = null, kid = null;
  const freshNonce = async () => (await fetchImpl(directory.newNonce, { method: "HEAD" })).headers.get("replay-nonce");
  async function post(url, payload, retry = true) {
    const protectedHeader = { alg: "ES256", nonce: nonce ?? (await freshNonce()), url, ...(kid ? { kid } : { jwk }) };
    nonce = null;
    const p = b64u(JSON.stringify(protectedHeader));
    const body = payload === undefined ? "" : b64u(JSON.stringify(payload));
    const signature = sign("sha256", Buffer.from(`${p}.${body}`), { key: accountKey.privateKey, dsaEncoding: "ieee-p1363" });
    const response = await fetchImpl(url, { method: "POST", headers: { "content-type": "application/jose+json" },
      body: JSON.stringify({ protected: p, payload: body, signature: b64u(signature) }) });
    nonce = response.headers.get("replay-nonce");
    if (response.ok) return response;
    const problem = await response.json().catch(() => ({}));
    if (retry && problem.type === "urn:ietf:params:acme:error:badNonce") return post(url, payload, false);
    throw new Error(`ACME ${response.status} ${problem.type ?? ""} ${problem.detail ?? ""}`.trim());
  }
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function poll(url, done) {
    for (let i = 0; i < pollTries; i++) {
      const state = await (await post(url)).json();
      if (done(state)) return state;
      if (state.status === "invalid") throw new Error(`ACME ${url} invalid: ${state.error?.detail ?? state.challenges?.find((c) => c.error)?.error?.detail ?? ""}`);
      await wait(pollMs);
    }
    throw new Error(`ACME ${url} still pending`);
  }

  kid = (await post(directory.newAccount, { termsOfServiceAgreed: true })).headers.get("location");
  const orderResponse = await post(directory.newOrder, { identifiers: [{ type: "dns", value: host }] });
  const orderUrl = orderResponse.headers.get("location");
  const order = await orderResponse.json();
  let wroteTxt = false;
  try {
    for (const authorizationUrl of order.authorizations) {
      const authorization = await (await post(authorizationUrl)).json();
      if (authorization.status === "valid") continue;
      const challenge = authorization.challenges.find((entry) => entry.type === "dns-01");
      if (!challenge) throw new Error("ACME offered no dns-01 challenge");
      await setTxt(dnsChallengeValue(challenge.token, thumbprint));
      wroteTxt = true;
      await wait(dnsSettleMs);
      await post(challenge.url, {});
      await poll(authorizationUrl, (state) => state.status === "valid");
    }
    const key = generateKeyPairSync("ec", { namedCurve: "P-256" });
    await post(order.finalize, { csr: b64u(buildCsr(host, key.privateKey, key.publicKey)) });
    const finished = await poll(orderUrl, (state) => state.status === "valid" && state.certificate);
    const certPem = await (await post(finished.certificate)).text();
    return { certPem, keyPem: key.privateKey.export({ format: "pem", type: "pkcs8" }) };
  } finally {
    if (wroteTxt) await clearTxt().catch(() => undefined);
  }
}
