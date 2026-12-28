import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { buildManifest, signManifest } from "../../../scripts/launcher-manifest.mjs";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const shipped = readFileSync(join(repoRoot, "install.ps1"), "utf8");
const windowsOnly = { skip: process.platform !== "win32" && "install.ps1 runs in Windows PowerShell 5.1" };

// Runs install.ps1 through iex, with downloads, winget and the registry PATH replaced; the launcher only records its start.
function install({ version = "9.9.9", tamperManifest = false, tamperLauncher = false, node = "current", wingetExit = 0, registryNode = false } = {}) {
  // A space and Greek letters: a real user folder has them.
  const root = mkdtempSync(join(tmpdir(), "spaceapp ps1 Γιώργος "));
  try {
    const [served, pkg, old, session] = ["served", "package/bin", "old", "session"].map((name) => join(root, name));
    const earlier = join(root, "local", "run-spaceapp", version);
    for (const dir of [served, pkg, old, session, earlier]) mkdirSync(dir, { recursive: true });
    writeFileSync(join(earlier, "stale"), "");
    writeFileSync(join(pkg, "spaceapp.mjs"),
      'import { existsSync, writeFileSync } from "node:fs"; writeFileSync(process.env.TEST_OUT, JSON.stringify({ stale: existsSync(new URL("../stale", import.meta.url)), args: process.argv.slice(2), entry: process.argv[1], path: process.env.PATH }));');
    const name = `run-spaceapp-${version}.tgz`;
    assert.equal(spawnSync(join(process.env.SystemRoot, "System32", "tar.exe"), ["-czf", name, "package"], { cwd: root }).status, 0);
    copyFileSync(join(root, name), join(served, name));
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const manifest = buildManifest([{ kind: "launcher", name: "run-spaceapp", version, file: join(served, name) }]);
    writeFileSync(join(served, "launcher-manifest.txt.sig"), `${signManifest(manifest, privateKey.export({ type: "pkcs8", format: "pem" }))}\n`);
    writeFileSync(join(served, "launcher-manifest.txt"), tamperManifest ? manifest.replace(version, "9.9.8") : manifest);
    if (tamperLauncher) writeFileSync(join(served, name), "not the signed launcher");
    writeFileSync(join(old, "node.cmd"), "@echo 18.0.0\r\n");
    const script = shipped
      .replace(/\$PubKey = '[^']*'/, `$PubKey = '${publicKey.export({ type: "spki", format: "der" }).toString("base64")}'`)
      .replace("[Environment]::GetEnvironmentVariable('Path', 'Machine')", "$env:TEST_REGISTRY_PATH")
      .replace("[Environment]::GetEnvironmentVariable('Path', 'User')", "$null");
    writeFileSync(join(root, "install.ps1"), script);
    writeFileSync(join(root, "run.ps1"), [
      "function Invoke-WebRequest([switch]$UseBasicParsing, $Uri, $OutFile) { Copy-Item -LiteralPath (Join-Path $env:TEST_SERVED ($Uri -split '/')[-1]) $OutFile }",
      "function winget { $global:LASTEXITCODE = [int]$env:TEST_WINGET_EXIT }",
      "Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'install.ps1') | Invoke-Expression"
    ].join("\r\n"));
    const system = join(process.env.SystemRoot, "System32");
    const nodeDir = dirname(process.execPath);
    const out = join(root, "started.json");
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(path|psmodulepath|localappdata)$/i.test(key)));
    const result = spawnSync(join(system, "WindowsPowerShell", "v1.0", "powershell.exe"),
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", join(root, "run.ps1")], {
        encoding: "utf8",
        env: {
          ...env,
          Path: [{ current: nodeDir, old, none: "" }[node], session, system].filter(Boolean).join(";"),
          LOCALAPPDATA: join(root, "local"),
          TEST_SERVED: served,
          TEST_OUT: out,
          TEST_WINGET_EXIT: String(wingetExit),
          TEST_REGISTRY_PATH: registryNode ? nodeDir : system
        }
      });
    // PowerShell wraps its error text at the console width.
    return { status: result.status, output: (result.stdout + result.stderr).replace(/\s+/g, " "), session, root,
      started: existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : null };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("install.ps1 and install.sh trust the same key and the same oldest launcher", () => {
  const sh = readFileSync(join(repoRoot, "install.sh"), "utf8");
  assert.equal(shipped.match(/\$PubKey = '([^']+)'/)[1], sh.match(/BEGIN PUBLIC KEY-----\r?\n(\S+)/)[1]);
  assert.equal(shipped.match(/\$MinLauncherVersion = '([^']+)'/)[1], sh.match(/^MIN_LAUNCHER_VERSION=(\S+)$/m)[1]);
});

test("the launcher runs from its bare tarball, as both installers start it", () => {
  const pkg = JSON.parse(readFileSync(join(repoRoot, "packages/run-spaceapp/package.json"), "utf8"));
  assert.equal(pkg.bin["run-spaceapp"], "bin/spaceapp.mjs");
  assert.deepEqual(Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies, ...pkg.peerDependencies }), []);
});

test("install.ps1 runs the verified launcher from a folder that survives a restart", windowsOnly, () => {
  const { started, output, root } = install();
  assert.ok(started, output);
  assert.deepEqual(started.args, ["install"]);
  assert.equal(started.stale, false);
  assert.equal(started.entry, join(root, "local", "run-spaceapp", "9.9.9", "bin", "spaceapp.mjs"));
});

for (const [what, options, message] of [
  ["a manifest changed after signing", { tamperManifest: true }, /signature does not verify/],
  ["a launcher that is not the signed one", { tamperLauncher: true }, /Checksum mismatch/],
  ["a signed launcher below the rollback guard", { version: "1.2.9" }, /older than/]
]) {
  test(`install.ps1 refuses ${what}`, windowsOnly, () => {
    const { started, output, status } = install(options);
    assert.equal(started, null);
    assert.notEqual(status, 0);
    assert.match(output, message);
  });
}

test("install.ps1 finds the Node.js winget installed and keeps this session's own PATH entries", windowsOnly, () => {
  for (const node of ["none", "old"]) {
    const { started, output, session } = install({ node, registryNode: true });
    assert.ok(started, output);
    assert.ok(started.path.split(";").includes(session), started.path);
  }
});

test("install.ps1 names the real cause when Node.js is still missing after winget", windowsOnly, () => {
  assert.match(install({ node: "none", wingetExit: -1978335212 }).output, /winget could not install Node\.js LTS \(exit code -1978335212\)/);
  assert.match(install({ node: "none" }).output, /not on PATH yet/);
  assert.match(install({ node: "old", wingetExit: -1978335189 }).output, /An older Node\.js comes first on PATH/);
});
