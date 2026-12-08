#!/usr/bin/env node
// Writes launcher-manifest.txt and its Ed25519 signature (.sig, base64) for install.sh, which refuses any download the
// signed manifest does not name. Usage:
//   node scripts/launcher-manifest.mjs --key <ed25519-private.pem> --out <dir> \
//     launcher run-spaceapp <version> <run-spaceapp-x.tgz> node linux-x64 <version> <node-...-linux-x64.tar.gz> ...
import { createHash, createPrivateKey, sign } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const MANIFEST_HEADER = "spaceapp-launcher-manifest 1";
const KINDS = { launcher: /^run-spaceapp$/, node: /^linux-(x64|arm64)$/ };

export function buildManifest(entries) {
  const lines = [MANIFEST_HEADER];
  for (const { kind, name, version, file } of entries) {
    if (!KINDS[kind]?.test(name)) throw new Error(`unknown manifest entry: ${kind} ${name}`);
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`invalid version for ${kind} ${name}: ${version}`);
    lines.push(`${kind} ${name} ${version} ${createHash("sha256").update(readFileSync(file)).digest("hex")}`);
  }
  if (!lines.some((line) => line.startsWith("launcher "))) throw new Error("the manifest needs the run-spaceapp launcher entry");
  return `${lines.join("\n")}\n`;
}

export function signManifest(text, privateKeyPem) {
  const key = createPrivateKey(privateKeyPem);
  if (key.asymmetricKeyType !== "ed25519") throw new Error("the release key must be Ed25519");
  return sign(null, Buffer.from(text), key).toString("base64");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const take = (flag) => {
    const at = args.indexOf(flag);
    if (at < 0 || !args[at + 1]) throw new Error(`missing ${flag}`);
    return args.splice(at, 2)[1];
  };
  const keyPath = take("--key");
  const out = take("--out");
  if (args.length === 0 || args.length % 4 !== 0) throw new Error("entries are groups of: <kind> <name> <version> <file>");
  const entries = [];
  for (let i = 0; i < args.length; i += 4) entries.push({ kind: args[i], name: args[i + 1], version: args[i + 2], file: args[i + 3] });
  const text = buildManifest(entries);
  writeFileSync(join(out, "launcher-manifest.txt"), text);
  writeFileSync(join(out, "launcher-manifest.txt.sig"), `${signManifest(text, readFileSync(keyPath))}\n`);
  process.stdout.write(text);
}
