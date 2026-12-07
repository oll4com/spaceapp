import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { LOCAL_CHAT, LocalChatServer, LocalChatUnavailable } from "../src/providers/local/chat.js";

const root = mkdtempSync(join(tmpdir(), "space-local-chat-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const weights = (id: string) => {
  const spec = LOCAL_CHAT.models[id]!;
  const path = join(root, "models", id, spec.revision, spec.file.path);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "gguf");
};
// A stand-in for llama-server: it serves its --alias on /v1/models at --port, as the real one does once the weights are loaded.
const binary = join(root, "llama-server");
writeFileSync(binary, `#!/usr/bin/env node
const args = process.argv.slice(2), arg = (name) => args[args.indexOf(name) + 1];
if (!args.includes("--jinja") || arg("--cache-ram") !== "0") process.exit(2);
require("node:http").createServer((request, response) => {
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify(request.url === "/v1/models" ? { object: "list", data: [{ id: arg("--alias") }] } : {}));
}).listen(Number(arg("--port")), "127.0.0.1");
`);
chmodSync(binary, 0o755);
const freePort = () => new Promise<number>((resolve) => {
  const server = createServer().listen(0, "127.0.0.1", () => { const { port } = server.address() as { port: number }; server.close(() => resolve(port)); });
});

describe("SpaceApp Model's llama-server", () => {
  it("pins each model by revision and SHA-256", () => {
    for (const spec of Object.values(LOCAL_CHAT.models)) {
      expect(spec.revision).toMatch(/^[0-9a-f]{40}$/);
      expect(spec.file.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(LOCAL_CHAT.server.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("starts only an installed model, keeps it for the next request, and runs one model at a time", async () => {
    weights("spaceapp-0.8b");
    weights("spaceapp-2b");
    const port = await freePort();
    const server = new LocalChatServer({ modelsDir: join(root, "models"), binary, port });
    try {
      expect(server.installed()).toEqual(["spaceapp-0.8b", "spaceapp-2b"]);
      await expect(server.start("spaceapp-4b")).rejects.toBeInstanceOf(LocalChatUnavailable);
      await expect(server.start("qwen3-8b")).rejects.toThrow(/Unknown local model/);
      const base = `http://127.0.0.1:${port}/v1`;
      expect(await server.start(null)).toBe(base);
      const first = await (await fetch(`${base}/models`)).json();
      expect(first.data[0].id).toBe("spaceapp-0.8b");
      expect(await server.start("spaceapp-0.8b")).toBe(base);
      // Another model takes the port only after the first one exited.
      expect(await server.start("spaceapp-2b")).toBe(base);
      expect((await (await fetch(`${base}/models`)).json()).data[0].id).toBe("spaceapp-2b");
    } finally { await server.stop(); }
    await expect(fetch(`http://127.0.0.1:${port}/v1/models`)).rejects.toThrow();
  });

  it("says so when llama-server is not installed", async () => {
    weights("spaceapp-0.8b");
    const server = new LocalChatServer({ modelsDir: join(root, "models"), binary: join(root, "missing"), port: await freePort() });
    await expect(server.start(null)).rejects.toThrow(/llama-server is not installed/);
  });
});
