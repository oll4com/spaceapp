import { createHash, createPublicKey, verify } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, rename, rm, stat, statfs } from "node:fs/promises";
import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { z } from "zod";

// SpaceApp Native Phase 6.2 (plan clipboard:h1Gkm3AUkEMV): a module's binaries are fetched when it is turned on, resumed after a
// break, checked against their sha256, and listed by a manifest signed with Ed25519. Only <data>/modules/<id> is ever removed.

/** shortcut: no production key yet, so only the binaries pinned in module-registry.ts (shipped inside the signed app) download;
 * set it when the operator creates the signing key and hosts the manifest (plan step 7, open item). */
export const MODULES_MANIFEST_PUBLIC_KEY: string | null = null;

const binarySchema = z.object({
  name: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/),
  url: z.string().url(),
  size: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/)
});
export type ModuleBinary = z.infer<typeof binarySchema>;
const manifestSchema = z.object({ modules: z.record(z.string(), z.object({ binaries: z.record(z.string(), z.array(binarySchema)) })) });
export type SignedModulesManifest = z.infer<typeof manifestSchema>;

/** The manifest's bytes are trusted only when the Ed25519 signature over exactly those bytes verifies. */
export function parseSignedManifest(body: Buffer, signatureBase64: string, publicKeyPem: string): SignedModulesManifest {
  if (!verify(null, body, createPublicKey(publicKeyPem), Buffer.from(signatureBase64.trim(), "base64"))) {
    throw new ModuleDownloadError("MANIFEST_SIGNATURE_INVALID", "The modules manifest is not signed by SpaceApp.");
  }
  return manifestSchema.parse(JSON.parse(body.toString("utf8")));
}

export class ModuleDownloadError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

export const moduleFilesDir = (dataRoot: string, id: string) => join(dataRoot, "modules", id);

async function sha256Of(file: string): Promise<string | null> {
  const hash = createHash("sha256");
  try { await pipeline(createReadStream(file), hash); } catch { return null; }
  return hash.digest("hex");
}

const MAX_REDIRECTS = 5;
/** GET through HTTPS_PROXY/HTTP_PROXY/NO_PROXY from env; plain http only on loopback (tests, a local mirror). */
function get(url: string, headers: Record<string, string>, env: NodeJS.ProcessEnv, redirects = 0): Promise<IncomingMessage> {
  const target = new URL(url);
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(target.hostname);
  if (target.protocol !== "https:" && !(target.protocol === "http:" && loopback)) {
    return Promise.reject(new ModuleDownloadError("DOWNLOAD_URL_REJECTED", `Module downloads need https: ${target.origin}`));
  }
  const client = target.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const request = client.get(target, { headers, agent: new client.Agent({ proxyEnv: env }) }, (response) => {
      const status = response.statusCode ?? 0;
      if (status >= 300 && status < 400 && response.headers.location && redirects < MAX_REDIRECTS) {
        response.resume();
        resolve(get(new URL(response.headers.location, target).href, headers, env, redirects + 1));
        return;
      }
      resolve(response);
    });
    request.setTimeout(60_000, () => request.destroy(new ModuleDownloadError("DOWNLOAD_TIMEOUT", `No answer from ${target.host} for 60 s.`)));
    request.on("error", reject);
  });
}

/** Downloads one binary into dir, resuming a .part file; returns its path once the sha256 matches. */
export async function downloadBinary(binary: ModuleBinary, dir: string, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const file = join(dir, binary.name);
  const part = `${file}.part`;
  if (await sha256Of(file) === binary.sha256) return file;
  await mkdir(dir, { recursive: true });
  let have = (await stat(part).catch(() => null))?.size ?? 0;
  if (have >= binary.size) { await rm(part, { force: true }); have = 0; }
  const disk = await statfs(dir);
  if (disk.bavail * disk.bsize < binary.size - have) {
    throw new ModuleDownloadError("NOT_ENOUGH_SPACE", `${binary.name} needs ${Math.ceil((binary.size - have) / 1_048_576)} MB free.`);
  }
  const response = await get(binary.url, have ? { Range: `bytes=${have}-` } : {}, env);
  const status = response.statusCode ?? 0;
  if (status !== 200 && status !== 206) {
    response.resume();
    throw new ModuleDownloadError("DOWNLOAD_FAILED", `${binary.name}: the server answered ${status}.`);
  }
  // 200 to a Range request: the server sends the whole file again.
  let written = status === 206 ? have : 0;
  await pipeline(response, async function* (source: AsyncIterable<Buffer>) {
    for await (const chunk of source) {
      written += chunk.length;
      if (written > binary.size) throw new ModuleDownloadError("DOWNLOAD_TOO_LARGE", `${binary.name} is larger than its manifest says.`);
      yield chunk;
    }
  }, createWriteStream(part, { flags: status === 206 ? "a" : "w" }));
  if (await sha256Of(part) !== binary.sha256) {
    await rm(part, { force: true });
    throw new ModuleDownloadError("CHECKSUM_MISMATCH", `${binary.name} does not match its sha256; it was deleted.`);
  }
  await rename(part, file);
  return file;
}

/** Bytes kept in <data>/modules/<id> (0 when nothing was downloaded). */
export async function moduleFilesBytes(dataRoot: string, id: string): Promise<number> {
  const dir = moduleFilesDir(dataRoot, id);
  const names = await readdir(dir).catch(() => [] as string[]);
  const sizes = await Promise.all(names.map(async (name) => (await stat(join(dir, name)).catch(() => null))?.size ?? 0));
  return sizes.reduce((sum, size) => sum + size, 0);
}

/** Removes only the module's downloaded binaries; user data lives elsewhere and is never touched here. */
export async function removeModuleFiles(dataRoot: string, id: string): Promise<number> {
  const bytes = await moduleFilesBytes(dataRoot, id);
  await rm(moduleFilesDir(dataRoot, id), { recursive: true, force: true });
  return bytes;
}

const MANIFEST_MAX_BYTES = 1_048_576;
async function fetchSmall(url: string, env: NodeJS.ProcessEnv): Promise<Buffer> {
  const response = await get(url, {}, env);
  if (response.statusCode !== 200) { response.resume(); throw new ModuleDownloadError("MANIFEST_UNAVAILABLE", `The modules manifest answered ${response.statusCode}.`); }
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of response as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MANIFEST_MAX_BYTES) { response.destroy(); throw new ModuleDownloadError("MANIFEST_TOO_LARGE", "The modules manifest is over 1 MB."); }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** The binaries a module needs here: from the signed manifest at SPACE_MODULES_MANIFEST_URL (+ ".sig") once a key is set, else the pinned ones. */
export async function moduleBinaries(id: string, pinned: ModuleBinary[], env: NodeJS.ProcessEnv, platform: string = process.platform,
  publicKeyPem: string | null = MODULES_MANIFEST_PUBLIC_KEY): Promise<ModuleBinary[]> {
  const url = env.SPACE_MODULES_MANIFEST_URL;
  if (!url || !publicKeyPem) return pinned;
  const [body, signature] = await Promise.all([fetchSmall(url, env), fetchSmall(`${url}.sig`, env)]);
  return parseSignedManifest(body, signature.toString("utf8"), publicKeyPem).modules[id]?.binaries[platform] ?? [];
}
