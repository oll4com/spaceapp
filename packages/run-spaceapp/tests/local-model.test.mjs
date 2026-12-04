import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  composeCommand,
  createDefaultConfig,
  ensureLocalModel,
  LOCAL_MODELS,
  localModelOf,
  prepareInstallation,
  PROFILE_LOCAL_MODEL,
  renderRuntimeEnv
} from "../src/index.mjs";

const config = (profile, localModel) => ({ ...createDefaultConfig({ version: "1.2.0", profile }), localModel });

test("SpaceApp Model is off by default and each profile carries its own size once on", () => {
  assert.deepEqual(PROFILE_LOCAL_MODEL, { small: "spaceapp-0.8b", medium: "spaceapp-2b", large: "spaceapp-4b", light: null, standard: null });
  for (const profile of Object.keys(PROFILE_LOCAL_MODEL)) {
    assert.equal(localModelOf(createDefaultConfig({ version: "1.2.0", profile })), null);
    assert.equal(localModelOf(config(profile, true)), PROFILE_LOCAL_MODEL[profile]);
  }
  for (const spec of Object.values(LOCAL_MODELS)) {
    assert.match(spec.revision, /^[0-9a-f]{40}$/);
    assert.match(spec.sha256, /^[0-9a-f]{64}$/);
  }
});

test("only an installation with the model on runs its container and gives the core its URL", () => {
  const off = renderRuntimeEnv(config("medium", false));
  assert.match(off, /^SPACEAPP_LOCAL_MODEL_URL=$/m);
  assert.match(off, /^SPACEAPP_LOCAL_MODEL=$/m);
  const on = renderRuntimeEnv(config("medium", true));
  assert.match(on, /^SPACEAPP_LOCAL_MODEL_URL=http:\/\/spaceapp-model:8080\/v1$/m);
  assert.match(on, /^SPACEAPP_LOCAL_MODEL=spaceapp-2b$/m);
  assert.match(on, new RegExp(`^SPACEAPP_LOCAL_MODEL_FILE=spaceapp-2b/${LOCAL_MODELS["spaceapp-2b"].revision}/Qwen3.5-2B-Q4_K_M.gguf$`, "m"));
  const home = join(tmpdir(), "spaceapp-home");
  assert.ok(composeCommand("up", home, { profile: "large", localModel: true }).args.join(" ").includes("--profile model"));
  assert.ok(!composeCommand("up", home, { profile: "large", localModel: false }).args.includes("model"));
  assert.ok(!composeCommand("up", home, { profile: "light", localModel: true }).args.includes("model"));
});

test("install switches the model on and off without touching the rest of the configuration", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-local-model-config-"));
  const on = (await prepareInstallation(root, { version: "1.2.0", profile: "small", localModel: true })).config;
  assert.equal(on.localModel, true);
  assert.equal(localModelOf(on), "spaceapp-0.8b");
  const off = (await prepareInstallation(root, { version: "1.2.0", profile: "small", localModel: false })).config;
  assert.equal(localModelOf(off), null);
});

test("a download that does not match the pinned SHA-256 is refused and leaves nothing behind", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-local-model-sha-"));
  const requested = [];
  const fetchImpl = async (url) => { requested.push(url); return new Response("not the weights"); };
  await assert.rejects(ensureLocalModel(root, config("small", true), { fetchImpl }), /SHA-256 .* is not the pinned/);
  const spec = LOCAL_MODELS["spaceapp-0.8b"];
  assert.deepEqual(requested, [`https://huggingface.co/${spec.repo}/resolve/${spec.revision}/${spec.path}`]);
  assert.deepEqual(await readdir(join(root, "models", "spaceapp-0.8b", spec.revision)), []);
  // Off: nothing is fetched at all.
  assert.equal(await ensureLocalModel(root, config("small", false), { fetchImpl }), null);
  assert.equal(requested.length, 1);
  assert.ok(!existsSync(join(root, "models", "spaceapp-2b")));
});

test("the compose service is pinned by digest, reads its weights read-only and publishes no host port", () => {
  const compose = readFileSync(new URL("../templates/compose.yml", import.meta.url), "utf8");
  const service = compose.slice(compose.indexOf("\n  spaceapp-model:"), compose.indexOf("\n  codex-lb:"));
  assert.match(service, /image: ghcr\.io\/ggml-org\/llama\.cpp:server-b\d+@sha256:[0-9a-f]{64}/);
  assert.match(service, /profiles: \["model"\]/);
  assert.match(service, /- \.\/models:\/models:ro/);
  assert.doesNotMatch(service, /ports:/);
});
