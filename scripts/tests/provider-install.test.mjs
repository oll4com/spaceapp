import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CURSOR_ARCHIVE_SHA256, installProvider, providers, vendorManifest, verifyCursorArchive } from "../../deploy/docker/provider-install.mjs";

// npm 11 warns about install scripts that package.json allowScripts does not cover and is moving to blocking them
// (1.1.6 rehearsal: an allow-scripts warning on Claude Code's first install). Claude Code's postinstall puts its native
// binary in place, so only it is approved, for exactly its pinned version.
test("only Claude Code, Qoder and Droid pinned install scripts are approved", () => {
  const approved = ["claude", "qoder", "droid"];
  for (const name of approved) {
    assert.equal(providers[name].allowScripts, true, name);
    assert.match(providers[name].package, /^(@[\w-]+\/)?[\w.-]+@\d+\.\d+\.\d+$/, name);
  }
  for (const [name, entry] of Object.entries(providers)) if (!approved.includes(name)) assert.equal(entry.allowScripts, undefined, name);
});

test("each npm provider installs from a lockfile resolved from its pinned vendor project (review INT5-C-F14)", async () => {
  assert.deepEqual(vendorManifest(providers.claude), { private: true, dependencies: { "@anthropic-ai/claude-code": "2.1.301" }, allowScripts: { "@anthropic-ai/claude-code@2.1.301": true } });
  assert.deepEqual(vendorManifest(providers.codex), { private: true, dependencies: { "@openai/codex": "0.145.0" } });
  for (const [name, entry] of Object.entries(providers)) {
    if (!entry.package) continue;
    // A changed pin needs node scripts/update-provider-locks.mjs.
    const lock = JSON.parse(await readFile(new URL(`../../deploy/docker/provider-locks/${name}.json`, import.meta.url), "utf8"));
    const [packageName, version] = Object.entries(vendorManifest(entry).dependencies)[0];
    assert.equal(lock.lockfileVersion, 3, name);
    assert.deepEqual(lock.packages[""].dependencies, { [packageName]: version }, name);
    const pkg = lock.packages[`node_modules/${packageName}`];
    assert.equal(pkg.version, version, name);
    assert.ok(pkg.bin[entry.bin], `${name}: missing ${entry.bin} in package`);
    if (name === "qoder" || name === "droid") {
      const native = Object.keys(pkg.optionalDependencies).map((dep) => lock.packages[`node_modules/${dep}`]);
      for (const cpu of ["x64", "arm64"]) {
        assert.ok(native.some((item) => item.os?.includes("linux") && item.cpu?.includes(cpu)), `${name}: no locked Linux ${cpu} dependency`);
      }
    }
    for (const [path, item] of Object.entries(lock.packages)) {
      if (!path || item.link) continue;
      assert.match(item.resolved, /^https:\/\/registry\.npmjs\.org\//, `${name} ${path}`);
      assert.match(item.integrity, /^sha512-/, `${name} ${path}`);
    }
  }
  const installer = await readFile(new URL("../../deploy/docker/provider-install.mjs", import.meta.url), "utf8");
  assert.match(installer, /execute\('npm',\['ci','--prefix',directory,'--no-audit','--no-fund'\]\)/);
  assert.doesNotMatch(installer, /'npm',\['install'/);
});

test("the Cursor agent archive is pinned by checksum and refused with other bytes before it is unpacked (review INT5-C-F14)", async () => {
  for (const arch of ["x64", "arm64"]) assert.match(CURSOR_ARCHIVE_SHA256[arch], /^[0-9a-f]{64}$/);
  assert.equal(providers.cursor.archive, true);
  assert.throws(() => verifyCursorArchive(Buffer.from("not the cursor agent"), "x64"), /pinned checksum/);
  assert.throws(() => verifyCursorArchive(Buffer.from("not the cursor agent"), "riscv64"), /pinned checksum/);
  if (!["x64", "arm64"].includes(process.arch)) return;
  const root = await mkdtemp(join(tmpdir(), "provider-install-cursor-"));
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("tampered archive");
  try {
    await assert.rejects(installProvider("cursor", root), /pinned checksum/);
    assert.deepEqual((await readdir(join(root, "cursor"))).filter((name) => name !== ".install-lock"), []);
  } finally {
    globalThis.fetch = realFetch;
    await rm(root, { recursive: true, force: true });
  }
});

test("only bundled and first-use providers have public wrapper links", async () => {
  const dockerfile = await readFile(new URL("../../Dockerfile", import.meta.url), "utf8");
  const wrapper = await readFile(new URL("../../deploy/docker/public-cli-wrapper.sh", import.meta.url), "utf8");
  // The public API detects the links in core, but the CLI container does the installation.
  const base = dockerfile.split("FROM runtime-base AS core")[0];
  const linked = base.match(/for name in ([a-z ]+); do/)[1].split(" ");
  assert.doesNotMatch(dockerfile, /@qoder-ai\/qodercli|@factory\/cli|@google\/gemini-cli/);
  assert.deepEqual(linked.sort(), ["opencode", ...Object.keys(providers)].sort(), "only expose launchable providers");
  for (const [name, entry] of Object.entries(providers)) {
    assert.match(wrapper, new RegExp(`^  ${name}\\)$`, "m"), name);
    assert.match(wrapper, new RegExp(`command_name="[^"]*${entry.bin}"`), name);
  }
});

// Exercise the real wrapper and installer in a disposable volume, with no host providers or npm on PATH.
async function cliFixture(t) {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-image-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const docker = new URL("../../deploy/docker/", import.meta.url);
  const bin = join(root, "bin");
  await mkdir(bin);
  await symlink("/usr/bin/basename", join(bin, "basename"));
  for (const name of ["cat", "chmod", "mkdir"]) await symlink(`/bin/${name}`, join(bin, name));
  await symlink(process.execPath, join(bin, "node"));
  const wrapper = (await readFile(new URL("public-cli-wrapper.sh", docker), "utf8"))
    .replaceAll("/var/lib/spaceapp-cli", root).replaceAll("/app/deploy/docker", root);
  await writeFile(join(root, "provider-install.mjs"), `
    import { installProvider } from ${JSON.stringify(new URL("provider-install.mjs", docker).href)};
    await installProvider(process.argv[2], ${JSON.stringify(join(root, "vendor"))});
  `);
  await writeFile(join(bin, "npm"), `#!/bin/sh
set -eu
[ "$1 $2" = 'ci --prefix' ] && [ -s "$3/package-lock.json" ] || exit 1
printf 'npm ci\\n' >&2
mkdir -p "$3/node_modules/.bin"
file="$3/node_modules/.bin/$EXPECTED_BIN"
printf '%s\\n' '#!/bin/sh' 'printf "%s\\n" "$0" "$@"' > "$file"
[ "$RESULT" = not-executable ] || chmod 700 "$file"
[ "$RESULT" != failed-postinstall ]
`, { mode: 0o700 });
  for (const name of ["qoder", "droid", "gemini"]) await writeFile(join(root, `${name}-vscode-parity`), wrapper);
  function run(name, result = "success", args = ["--run-inner", "--continue"]) {
    return spawnSync("/bin/bash", [join(root, `${name}-vscode-parity`), ...args], {
      cwd: root, encoding: "utf8", env: { PATH: bin, EXPECTED_BIN: providers[name]?.bin, RESULT: result }
    });
  }
  return { root, run };
}

test("Qoder, Droid and Gemini only install on use and never reuse an incomplete npm install", async (t) => {
  const { root, run } = await cliFixture(t);
  for (const name of ["qoder", "droid", "gemini"]) {
    const file = join(root, "vendor", name, "node_modules", ".bin", providers[name].bin);
    const probe = run(name, "success", ["inspect-env"]);
    assert.equal(probe.status, 0, probe.stderr);
    assert.doesNotMatch(probe.stderr, /npm ci/);
    const broken = run(name, "not-executable");
    assert.match(broken.stderr, /npm ci/);
    assert.notEqual(broken.status, 0);
    assert.match(broken.stderr, /did not produce an executable/);
    // Older volumes have no incomplete marker even when the command has lost its execute bit.
    await rm(join(root, "vendor", name, ".install-incomplete"), { force: true });
    const failed = run(name, "failed-postinstall");
    assert.match(failed.stderr, /npm ci/, `${name}: did not retry a non-executable command`);
    assert.notEqual(failed.status, 0);
    const repaired = run(name);
    assert.match(repaired.stderr, /npm ci/, `${name}: reused a shim left by a failed postinstall`);
    assert.equal(repaired.status, 0, repaired.stderr);
    assert.equal(repaired.stdout, `${file}\n--continue\n`);
    const cached = run(name);
    assert.equal(cached.status, 0, cached.stderr);
    assert.doesNotMatch(cached.stderr, /npm ci/);
    assert.equal(cached.stdout, repaired.stdout);
  }
});

test("a signed-out CLI answers MISSING, so its login pane can open", async (t) => {
  // 1.3.1 Windows lab (2026-12-23): exit 1 here kept every CLI's login pane closed.
  const { root, run } = await cliFixture(t);
  const wrapper = await readFile(join(root, "gemini-vscode-parity"), "utf8");
  for (const name of ["claude", "codex"]) await writeFile(join(root, `${name}-vscode-parity`), wrapper);
  for (const name of ["claude", "codex", "gemini"]) {
    const { status, stdout } = run(name, "success", ["credential-observation"]);
    assert.deepEqual({ status, stdout }, { status: 0, stdout: "OBSERVATION:MISSING\n" }, name);
  }
});

test("Gemini disables self-update without replacing settings it cannot merge", async (t) => {
  const { root, run } = await cliFixture(t);
  const settings = join(root, "providers", "gemini", ".gemini", "settings.json");
  const launch = () => {
    const result = run("gemini");
    assert.equal(result.status, 0, result.stderr);
  };
  launch();
  assert.deepEqual(JSON.parse(await readFile(settings, "utf8")), { general: { enableAutoUpdate: false } });
  await writeFile(settings, JSON.stringify({ general: { enableAutoUpdate: true, vimMode: true }, ui: { theme: "kept" } }));
  launch();
  assert.deepEqual(JSON.parse(await readFile(settings, "utf8")), { general: { enableAutoUpdate: false, vimMode: true }, ui: { theme: "kept" } });
  for (const content of ['{"general":', '[]', '{"general":"unknown"}']) {
    await writeFile(settings, content);
    launch();
    assert.equal(await readFile(settings, "utf8"), content);
  }
});
