import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { downloadBinary, moduleBinaries, moduleFilesBytes, parseSignedManifest, removeModuleFiles } from "../src/module-downloads.js";

const payload = Buffer.from("x".repeat(50_000) + "end");
const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const servers: Server[] = [];
afterEach(() => { for (const server of servers.splice(0)) server.close(); });

/** Serves `files` with Range support and records each request's headers and url. */
async function serve(files: Record<string, Buffer>, seen: Array<{ url: string; headers: IncomingHttpHeaders }> = []) {
  const server = createServer((request, response) => {
    seen.push({ url: request.url ?? "", headers: request.headers });
    const body = files[new URL(request.url ?? "/", "http://x").pathname];
    if (!body) { response.writeHead(404).end(); return; }
    const range = /bytes=(\d+)-/.exec(request.headers.range ?? "");
    if (range) { response.writeHead(206).end(body.subarray(Number(range[1]))); return; }
    response.writeHead(200).end(body);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

describe("module downloads (SpaceApp Native Phase 6.2)", () => {
  it("resumes a .part file with a Range request and keeps the file only when its sha256 matches", async () => {
    const seen: Array<{ url: string; headers: IncomingHttpHeaders }> = [];
    const base = await serve({ "/tool.bin": payload }, seen);
    const dir = await mkdtemp(join(tmpdir(), "space-mod-"));
    await writeFile(join(dir, "tool.bin.part"), payload.subarray(0, 20_000));
    const file = await downloadBinary({ name: "tool.bin", url: `${base}/tool.bin`, size: payload.length, sha256: sha(payload) }, dir, {});
    expect(seen[0]?.headers.range).toBe("bytes=20000-");
    expect(sha(await readFile(file))).toBe(sha(payload));
    expect(await readdir(dir)).toEqual(["tool.bin"]);
    // Already there and intact: nothing is fetched again.
    await downloadBinary({ name: "tool.bin", url: `${base}/tool.bin`, size: payload.length, sha256: sha(payload) }, dir, {});
    expect(seen).toHaveLength(1);
  });

  it("deletes a download whose sha256 or size does not match, and refuses plain http off loopback", async () => {
    const base = await serve({ "/tool.bin": payload });
    const dir = await mkdtemp(join(tmpdir(), "space-mod-"));
    await expect(downloadBinary({ name: "tool.bin", url: `${base}/tool.bin`, size: payload.length, sha256: "0".repeat(64) }, dir, {}))
      .rejects.toMatchObject({ code: "CHECKSUM_MISMATCH" });
    await expect(downloadBinary({ name: "tool.bin", url: `${base}/tool.bin`, size: 1000, sha256: sha(payload) }, dir, {}))
      .rejects.toMatchObject({ code: "DOWNLOAD_TOO_LARGE" });
    expect(await readdir(dir)).not.toContain("tool.bin");
    await expect(downloadBinary({ name: "tool.bin", url: "http://downloads.example.invalid/tool.bin", size: 3, sha256: sha(payload) }, dir, {}))
      .rejects.toMatchObject({ code: "DOWNLOAD_URL_REJECTED" });
  });

  it("goes through HTTP_PROXY from the environment", async () => {
    const seen: Array<{ url: string; headers: IncomingHttpHeaders }> = [];
    const proxy = await serve({ "/tool.bin": payload }, seen);
    const dir = await mkdtemp(join(tmpdir(), "space-mod-"));
    // The proxy gets the absolute URL of a host that does not exist: only the proxy could have answered.
    await downloadBinary({ name: "tool.bin", url: "http://localhost:9/tool.bin", size: payload.length, sha256: sha(payload) }, dir, { HTTP_PROXY: proxy });
    expect(seen[0]?.url).toBe("http://localhost:9/tool.bin");
  });

  it("trusts a manifest only with a valid Ed25519 signature over its bytes", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const pem = publicKey.export({ type: "spki", format: "pem" }).toString();
    const base = await serve({ "/tool.bin": payload });
    const body = Buffer.from(JSON.stringify({ modules: { video: { binaries: { [process.platform]: [{ name: "tool.bin", url: `${base}/tool.bin`, size: payload.length, sha256: sha(payload) }] } } } }));
    const signature = sign(null, body, privateKey).toString("base64");
    expect(parseSignedManifest(body, signature, pem).modules.video?.binaries[process.platform]).toHaveLength(1);
    expect(() => parseSignedManifest(Buffer.concat([body, Buffer.from(" ")]), signature, pem)).toThrow(/not signed/);
    const evil = Buffer.from(JSON.stringify({ modules: { video: { binaries: { linux: [{ name: "../x", url: "https://a.example", size: 1, sha256: "0".repeat(64) }] } } } }));
    expect(() => parseSignedManifest(evil, sign(null, evil, privateKey).toString("base64"), pem)).toThrow();

    const manifestBase = await serve({ "/m.json": body, "/m.json.sig": Buffer.from(signature) });
    expect(await moduleBinaries("video", [], { SPACE_MODULES_MANIFEST_URL: `${manifestBase}/m.json` }, process.platform, pem)).toHaveLength(1);
    // No key yet (production today): the binaries pinned in the app are used and nothing is fetched.
    expect(await moduleBinaries("video", [], { SPACE_MODULES_MANIFEST_URL: "https://modules.example.invalid/m.json" }, process.platform, null)).toEqual([]);
  });

  it("removes only <data>/modules/<id>", async () => {
    const root = await mkdtemp(join(tmpdir(), "space-data-"));
    await mkdir(join(root, "modules", "video"), { recursive: true });
    await mkdir(join(root, "modules", "design"), { recursive: true });
    await writeFile(join(root, "modules", "video", "a.bin"), "12345");
    await writeFile(join(root, "modules", "design", "b.bin"), "1");
    await writeFile(join(root, "user-notes.txt"), "keep");
    expect(await moduleFilesBytes(root, "video")).toBe(5);
    expect(await removeModuleFiles(root, "video")).toBe(5);
    expect((await readdir(join(root, "modules"))).sort()).toEqual(["design"]);
    expect(await readFile(join(root, "user-notes.txt"), "utf8")).toBe("keep");
  });
});
