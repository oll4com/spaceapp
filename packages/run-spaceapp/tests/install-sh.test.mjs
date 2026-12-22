import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { buildManifest, signManifest } from "../../../scripts/launcher-manifest.mjs";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
// The sandbox links the Linux host's sh, setsid and nproc; macOS and Windows runners have no such set.
const linuxOnly = { skip: process.platform !== "linux" && "install.sh sandbox needs Linux tools" };
const shipped = readFileSync(join(repoRoot, "install.sh"), "utf8");
// The only commands the sandbox PATH offers, so a host docker or qrencode never leaks into the test.
const TOOLS = ["sh", "setsid", "tar", "gzip", "awk", "sha256sum", "openssl", "base64", "cp", "basename", "mktemp", "rm", "mkdir",
  "cat", "head", "cut", "grep", "df", "uname", "id", "nproc", "sleep"];
const which = (tool) => spawnSync("sh", ["-c", `command -v ${tool}`], { encoding: "utf8" }).stdout.trim();

// A sandbox whose curl serves local files by URL basename and whose launcher only records how it was started.
function sandbox({ launcherVersion = "9.9.9", tamperLauncher = false, tamperManifest = false, withKey = true, withDocker = true, minLauncher = null, relayStatus = { state: "off", host: null, certificateExpires: null } } = {}) {
  const root = mkdtempSync(join(tmpdir(), "spaceapp-install-sh-"));
  const served = join(root, "served");
  const bin = join(root, "bin");
  const home = join(root, "home");
  for (const dir of [served, bin, home, join(root, "pkg", "package", "bin")]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(root, "pkg", "package", "bin", "spaceapp.mjs"), [
    'import { mkdirSync, writeFileSync } from "node:fs";',
    'const home = process.env.SPACEAPP_HOME;',
    'mkdirSync(home + "/secrets", { recursive: true });',
    'writeFileSync(home + "/secrets/setup-token", "T".repeat(43));',
    'writeFileSync(home + "/launcher-args.json", JSON.stringify(process.argv.slice(2)));'
  ].join("\n"));
  const tgz = join(served, `run-spaceapp-${launcherVersion}.tgz`);
  assert.equal(spawnSync("tar", ["-czf", tgz, "-C", join(root, "pkg"), "package"]).status, 0);
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  let manifest = buildManifest([{ kind: "launcher", name: "run-spaceapp", version: launcherVersion, file: tgz }]);
  const signature = signManifest(manifest, privateKey.export({ type: "pkcs8", format: "pem" }));
  if (tamperManifest) manifest = manifest.replace("9.9.9", "9.9.8");
  if (tamperLauncher) writeFileSync(tgz, "not the signed launcher");
  writeFileSync(join(served, "launcher-manifest.txt"), manifest);
  writeFileSync(join(served, "launcher-manifest.txt.sig"), `${signature}\n`);
  writeFileSync(join(served, "status"), JSON.stringify(relayStatus));
  const pem = publicKey.export({ type: "spki", format: "pem" }).trim();
  let script = withKey ? shipped.replace(/PUBKEY='[^']*'/, `PUBKEY='${pem}'`) : shipped;
  if (minLauncher) script = script.replace(/MIN_LAUNCHER_VERSION=\S+/, `MIN_LAUNCHER_VERSION=${minLauncher}`);
  writeFileSync(join(root, "install.sh"), script);
  writeFileSync(join(bin, "curl"), `#!/bin/sh\nout=\nwhile [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift 2;; http://*|https://*) url="$1"; shift;; *) shift;; esac; done\nif [ -n "$out" ]; then cp "${served}/$(basename "$url")" "$out"; else cat "${served}/$(basename "$url")"; fi\n`);
  chmodSync(join(bin, "curl"), 0o755);
  for (const tool of TOOLS) symlinkSync(which(tool), join(bin, tool));
  symlinkSync(process.execPath, join(bin, "node"));
  if (withDocker) {
    writeFileSync(join(bin, "docker"), "#!/bin/sh\nexit 0\n");
    chmodSync(join(bin, "docker"), 0o755);
  }
  const run = (...args) => spawnSync(join(bin, "setsid"), ["-w", join(bin, "sh"), join(root, "install.sh"), ...args], {
    encoding: "utf8",
    env: {
      PATH: bin,
      HOME: home,
      SPACEAPP_HOME: join(home, "spaceapp")
    }
  });
  return { run, launched: () => existsSync(join(home, "spaceapp", "launcher-args.json")), home };
}

test("install.sh runs the verified launcher unattended and prints the claim code", linuxOnly, () => {
  const box = sandbox();
  const result = box.run();
  assert.equal(result.status, 0, result.stderr);
  const args = JSON.parse(readFileSync(join(box.home, "spaceapp", "launcher-args.json"), "utf8"));
  assert.deepEqual(args.slice(0, 3), ["install", "--non-interactive", "--answers"]);
  assert.equal(JSON.parse(args[3]).confirm, true);
  assert.match(result.stdout, /run-spaceapp 9\.9\.9 verified against the signed manifest/);
  assert.match(result.stdout, new RegExp(`Claim code:  ${"T".repeat(43)}`));
  assert.match(result.stdout, /ssh -N -L 4911:127\.0\.0\.1:4911/);
});

test("install.sh prints the web relay's /setup address once the relay is online with a certificate", linuxOnly, () => {
  const host = `${"a".repeat(26)}.on.spaceapp.dev`;
  const box = sandbox({ relayStatus: { state: "online", host, certificateExpires: "2027-03-14T00:00:00.000Z" } });
  const result = box.run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, new RegExp(`Open: +https://${host.replaceAll(".", "\\.")}/setup`));
  assert.doesNotMatch(result.stdout, /ssh -N -L/);
});

test("install.sh passes --no-web-relay to the launcher and refuses any other option before it downloads", linuxOnly, () => {
  const box = sandbox();
  assert.equal(box.run("--no-web-relay").status, 0);
  assert.equal(JSON.parse(readFileSync(join(box.home, "spaceapp", "launcher-args.json"), "utf8")).at(-1), "--no-web-relay");
  const other = sandbox();
  const result = other.run("--relay");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /the only option is --no-web-relay/);
  assert.equal(other.launched(), false);
});

test("install.sh drops --no-web-relay for a launcher before the web relay (1.2.7 would stop with Usage), which is LAN-only already", linuxOnly, () => {
  const box = sandbox({ launcherVersion: "1.2.7", minLauncher: "1.2.7" });
  const result = box.run("--no-web-relay");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /run-spaceapp 1\.2\.7 has no web relay, so this install is LAN-only already/);
  assert.equal(JSON.parse(readFileSync(join(box.home, "spaceapp", "launcher-args.json"), "utf8")).includes("--no-web-relay"), false);
});

test("install.sh refuses a launcher whose checksum differs from the manifest", linuxOnly, () => {
  const box = sandbox({ tamperLauncher: true });
  const result = box.run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /checksum mismatch for launcher\.tgz/);
  assert.equal(box.launched(), false);
});

test("install.sh refuses a manifest whose signature does not verify", linuxOnly, () => {
  const box = sandbox({ tamperManifest: true });
  const result = box.run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /signature does not verify/);
  assert.equal(box.launched(), false);
});

test("install.sh refuses a signed manifest naming a launcher below MIN_LAUNCHER_VERSION (rollback)", linuxOnly, () => {
  // 9.10.0 also proves the compare is numeric: as text "9.9.9" sorts above "9.10.0".
  for (const minLauncher of ["10.0.0", "9.10.0"]) {
    const box = sandbox({ minLauncher });
    const result = box.run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, new RegExp(`run-spaceapp 9\\.9\\.9, older than ${minLauncher.replaceAll(".", "\\.")}`));
    assert.equal(box.launched(), false);
  }
  assert.equal(sandbox({ minLauncher: "9.9.9" }).run().status, 0);
});

test("the shipped MIN_LAUNCHER_VERSION is not above the launcher this repo releases", () => {
  const min = shipped.match(/^MIN_LAUNCHER_VERSION=(\d+\.\d+\.\d+)$/m)?.[1];
  assert.ok(min, "install.sh sets MIN_LAUNCHER_VERSION");
  const released = JSON.parse(readFileSync(join(repoRoot, "packages", "run-spaceapp", "package.json"), "utf8")).version;
  const [a, b] = [min, released].map((v) => v.split(".").map(Number));
  assert.ok(a[0] < b[0] || (a[0] === b[0] && (a[1] < b[1] || (a[1] === b[1] && a[2] <= b[2]))), `${min} > ${released}`);
});

test("the shipped install.sh refuses a manifest not signed by the release key", linuxOnly, () => {
  const box = sandbox({ withKey: false });
  const result = box.run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /signature does not verify/);
  assert.equal(box.launched(), false);
});

test("install.sh never installs Docker without a yes on the terminal", linuxOnly, () => {
  const box = sandbox({ withDocker: false });
  const result = box.run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Docker is required/);
  assert.equal(box.launched(), false);
});

test("the manifest rejects unknown entries and a missing launcher", () => {
  assert.throws(() => buildManifest([{ kind: "node", name: "linux-x64", version: "22.0.0", file: join(repoRoot, "install.sh") }]), /launcher entry/);
  assert.throws(() => buildManifest([{ kind: "evil", name: "x", version: "1.0.0", file: join(repoRoot, "install.sh") }]), /unknown manifest entry/);
});

test("install.ps1 installs Node.js only when missing, then runs the launcher, and is exported with install.sh", () => {
  const ps = readFileSync(join(repoRoot, "install.ps1"), "utf8");
  assert.match(ps, /winget install --id OpenJS\.NodeJS\.LTS/);
  assert.match(ps, /\[version\]'20\.11\.0'/);
  assert.match(ps, /^node "\$launcher\\bin\\spaceapp\.mjs" install @args$/m);
  assert.ok(ps.indexOf("Test-Node)) {") < ps.indexOf("winget install"));
  assert.match(readFileSync(join(repoRoot, "scripts/public-export.mjs"), "utf8"), /"install\.ps1"/);
});

// macOS: no node, no sha256sum, no nproc, no docker on PATH; uname/sysctl are stubs and curl serves a fake nodejs.org release.
function macSandbox({ tamperNode = false, arch = "arm64" } = {}) {
  const box = sandbox();
  const root = join(box.home, "..");
  const served = join(root, "served");
  const bin = join(root, "bin");
  const version = "22.1.0";
  const name = `node-v${version}-darwin-${arch}`;
  mkdirSync(join(root, "nodepkg", name, "bin"), { recursive: true });
  writeFileSync(join(root, "nodepkg", name, "bin", "node"), `#!/bin/sh\nexec "${process.execPath}" "$@"\n`);
  chmodSync(join(root, "nodepkg", name, "bin", "node"), 0o755);
  assert.equal(spawnSync("tar", ["-czf", join(served, `${name}.tar.gz`), "-C", join(root, "nodepkg"), name]).status, 0);
  const sum = spawnSync("sha256sum", [join(served, `${name}.tar.gz`)], { encoding: "utf8" }).stdout.split(" ")[0];
  writeFileSync(join(served, "SHASUMS256.txt"), `${tamperNode ? "0".repeat(64) : sum}  ${name}.tar.gz\n`);
  // The manifest names the Node.js version through a linux entry (its file is only hashed).
  writeFileSync(join(root, "linux-node.tgz"), "x");
  const keys = generateKeyPairSync("ed25519");
  const manifest = buildManifest([
    { kind: "launcher", name: "run-spaceapp", version: "9.9.9", file: join(served, "run-spaceapp-9.9.9.tgz") },
    { kind: "node", name: `linux-${arch}`, version, file: join(root, "linux-node.tgz") }
  ]);
  writeFileSync(join(served, "launcher-manifest.txt"), manifest);
  writeFileSync(join(served, "launcher-manifest.txt.sig"), `${signManifest(manifest, keys.privateKey.export({ type: "pkcs8", format: "pem" }))}\n`);
  const script = readFileSync(join(root, "install.sh"), "utf8").replace(/PUBKEY='[^']*'/, `PUBKEY='${keys.publicKey.export({ type: "spki", format: "pem" }).trim()}'`);
  writeFileSync(join(root, "install.sh"), script);
  for (const tool of ["node", "sha256sum", "nproc", "docker", "openssl", "base64"]) rmSync(join(bin, tool), { force: true });
  const stubs = {
    uname: `#!/bin/sh\n[ "$1" = -s ] && echo Darwin || echo ${arch === "x64" ? "x86_64" : arch}\n`,
    sysctl: '#!/bin/sh\ncase "$2" in hw.ncpu) echo 8;; hw.memsize) echo 17179869184;; esac\n',
    shasum: `#!/bin/sh\nexec "${which("sha256sum")}" "$3"\n`
  };
  for (const [tool, body] of Object.entries(stubs)) {
    rmSync(join(bin, tool), { force: true });
    writeFileSync(join(bin, tool), body);
    chmodSync(join(bin, tool), 0o755);
  }
  const run = () => spawnSync(join(bin, "setsid"), ["-w", join(bin, "sh"), join(root, "install.sh")], {
    encoding: "utf8", env: { PATH: bin, HOME: box.home, SPACEAPP_HOME: join(box.home, "spaceapp") }
  });
  return { run, home: box.home };
}

for (const arch of ["arm64", "x64"]) {
  test(`install.sh on macOS ${arch} downloads Node.js checked against SHASUMS256.txt and runs the signed launcher`, linuxOnly, () => {
    const box = macSandbox({ arch });
    const result = box.run();
    assert.equal(result.status, 0, result.stderr);
    assert.ok(existsSync(join(box.home, ".local", "share", "spaceapp", "node", "bin", "node")));
    assert.match(result.stdout, /SpaceApp install on macOS/);
    assert.match(result.stdout, /run-spaceapp 9\.9\.9 verified against the signed manifest/);
    assert.match(result.stdout, new RegExp(`Claim code:  ${"T".repeat(43)}`));
  });
}

test("install.sh on macOS refuses a Node.js tarball whose hash differs from SHASUMS256.txt", linuxOnly, () => {
  const result = macSandbox({ tamperNode: true }).run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /checksum mismatch for node\.tgz/);
});
