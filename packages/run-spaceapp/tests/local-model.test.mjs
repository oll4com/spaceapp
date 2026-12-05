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
  installResourceChecks,
  LOCAL_MODELS,
  localModelNeeds,
  localModelOf,
  prepareInstallation,
  PROFILE_LOCAL_MODEL,
  PROFILE_REQUIREMENTS,
  profileRuntimeSettings,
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
  assert.match(service, /"--cache-ram", "0"/); // llama-server's default 8 GiB prompt cache would outgrow the container's cap
  assert.doesNotMatch(service, /ports:/);
});

const GiB = 1024 ** 3;
const bytesOf = (limit) => Number.parseFloat(limit) * 1024 ** (limit.endsWith("g") ? 3 : 2);

test("each profile's service caps plus its model fit the memory the profile requires", () => {
  for (const [profile, id] of Object.entries(PROFILE_LOCAL_MODEL)) {
    if (!id) continue;
    const s = profileRuntimeSettings(profile);
    const caps = [s.coreMemoryLimit, s.cliMemoryLimit, s.postgresMemoryLimit, LOCAL_MODELS[id].memoryLimit,
      ...(s.temporalEnabled ? [s.temporalMemoryLimit] : []), ...(s.browserEnabled ? [s.browserMemoryLimit] : [])];
    const total = caps.reduce((sum, limit) => sum + bytesOf(limit), 0);
    assert.ok(total <= PROFILE_REQUIREMENTS[profile].memoryBytes, `${profile}: ${total / GiB} GiB of caps > ${PROFILE_REQUIREMENTS[profile].memoryBytes / GiB}`);
  }
});

test("preflight counts the model's download until it is on disk, and its cap in Docker's memory", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-local-model-preflight-"));
  assert.equal(localModelNeeds(root, config("large", false)), null);
  const need = localModelNeeds(root, config("large", true));
  assert.deepEqual(need, { id: "spaceapp-4b", memoryBytes: 3 * GiB, downloadBytes: LOCAL_MODELS["spaceapp-4b"].bytes });
  const { freshDiskBytes, memoryBytes, cpuCount } = PROFILE_REQUIREMENTS.large;
  const resources = { cpuCount, totalMemoryBytes: memoryBytes, freeDiskBytes: freshDiskBytes + 1 * GiB, engineMemoryBytes: 9 * GiB };
  const check = (name, localModel) => installResourceChecks(resources, "large", { localModel }).find((c) => c.name === name);
  assert.equal(check("Free disk", null).ok, true);
  assert.equal(check("Free disk", need).ok, false); // 1 GiB spare < the 2.6 GiB download
  assert.match(check("Free disk", need).detail, /with SpaceApp Model spaceapp-4b/);
  assert.equal(check("Free disk", { ...need, downloadBytes: 0 }).ok, true);
  assert.equal(check("Docker memory", null).ok, true); // 7 GiB for large
  assert.equal(check("Docker memory", need).ok, false); // 7 + 3 GiB > 9 GiB allocated
});
