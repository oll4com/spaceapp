import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { activeImages, downloadSize, downloadSummary } from "../src/image-sizes.mjs";

const compose = readFileSync(new URL("../templates/compose.yml", import.meta.url), "utf8");
const env = "SPACEAPP_IMAGE_TAG=1.2.3\nSPACEAPP_BROWSER_IMAGE_DIGEST=@sha256:" + "b".repeat(64) + "\n";
const has = (refs, word) => refs.some((ref) => ref.includes(word));

test("the small profile pulls no browser or workflow image; the browser profile adds only the browser", () => {
  const small = activeImages(compose, env, []);
  assert.ok(has(small, "spaceapp-core:1.2.3") && has(small, "spaceapp-cli:1.2.3") && has(small, "pgvector"));
  assert.ok(!has(small, "spaceapp-browser") && !has(small, "temporal") && !has(small, "codex-lb"));
  const withBrowser = activeImages(compose, env, ["standard"]);
  assert.ok(has(withBrowser, "spaceapp-browser:1.2.3@sha256:" + "b".repeat(64)));
  assert.ok(!has(withBrowser, "temporal"));
  assert.ok(has(activeImages(compose, env, ["standard", "workflows"]), "temporal"));
});

test("download size sums compressed layers once, follows the token challenge and the arm64 entry", async () => {
  const calls = [];
  const json = (body, status = 200, headers = {}) => ({ status, ok: status < 400, headers: new Headers(headers), json: async () => body });
  const request = async (url, options = {}) => {
    calls.push(url);
    if (url.startsWith("https://auth.test/")) return json({ token: "t" });
    if (!options.headers?.authorization) return json({}, 401, { "www-authenticate": 'Bearer realm="https://auth.test/token",service="reg"' });
    if (url.endsWith("/manifests/1")) return json({ manifests: [
      { digest: "sha256:amd", platform: { os: "linux", architecture: "amd64" } },
      { digest: "sha256:arm", platform: { os: "linux", architecture: "arm64" } }] });
    if (url.endsWith("/manifests/sha256:arm")) return json({ config: { digest: "c", size: 10 }, layers: [{ digest: "shared", size: 100 }, { digest: "own", size: 50 }] });
    throw new Error(`unexpected ${url}`);
  };
  const size = await downloadSize(["reg.test/a/x:1", "reg.test/a/y:1"], request, "arm64");
  assert.equal(size.total, 160);
  assert.equal(size.perImage["reg.test/a/x:1"], 160);
  assert.match(downloadSummary({ total: 2.1e9, perImage: { a: 1, b: 2 } }), /2 images, about 2\.1 GB .*3 min/);
});

test("an unreachable registry gives no estimate instead of failing the install", async () => {
  assert.equal(await downloadSize(["ghcr.io/a/b:1"], async () => { throw new Error("offline"); }, "x64"), null);
});
