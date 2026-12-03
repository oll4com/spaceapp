#!/usr/bin/env node
// Installs the security scanners once, outside the repository and without root, the way scripts/space-android-toolchain-setup.mjs
// installs its toolchain: each pinned by version, URL, SHA-256 and size. Trivy (the release gates' version) scans the Security Copilot's
// images and the merge queue's Dockerfiles; TruffleHog and Nuclei serve the merge-queue gate and the Copilot's domain scans. Run as spaceapp-user.
// Trivy's dir is /opt/spaceapp/var/toolchains/trivy or SPACE_SECURITY_SCANNER_DIR; the others /opt/spaceapp/var/toolchains/<name>:
//   node scripts/space-security-scanner-setup.mjs --status [name]     JSON: installed or not (default trivy)
//   node scripts/space-security-scanner-setup.mjs --install [name|all]   (names: trivy, trufflehog, nuclei, nuclei-templates)
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, readFileSync } from "node:fs";
import { chmod, mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export const DEFAULT_SCANNER_DIR = "/opt/spaceapp/var/toolchains/trivy";
const gh = (repo, tag, file) => `https://github.com/${repo}/releases/download/${tag}/${file}`;
export const TRIVY = {
  name: "trivy", version: "0.70.0", archive: "tar.gz", versionArgs: ["--version"], versionPattern: /Version:\s*v?(\S+)/,
  url: gh("aquasecurity/trivy", "v0.70.0", "trivy_0.70.0_Linux-64bit.tar.gz"),
  sha256: "8b4376d5d6befe5c24d503f10ff136d9e0c49f9127a4279fd110b727929a5aa9",
  size: 47748408
};
export const SCANNERS = {
  trivy: TRIVY,
  trufflehog: {
    name: "trufflehog", version: "3.100.1", archive: "tar.gz", versionArgs: ["--version"], versionPattern: /trufflehog\s+v?(\S+)/,
    url: gh("trufflesecurity/trufflehog", "v3.100.1", "trufflehog_3.100.1_linux_amd64.tar.gz"),
    sha256: "b2460688116f29ce33f1afe16d14fef3fa3db928e74ba55a6c9fed392c60ad69",
    size: 36720105
  },
  nuclei: {
    name: "nuclei", version: "3.11.1", archive: "zip", versionArgs: ["-version", "-disable-update-check"], versionPattern: /Engine Version:\s*v?(\S+)/,
    url: gh("projectdiscovery/nuclei", "v3.11.1", "nuclei_3.11.1_linux_amd64.zip"),
    sha256: "ea63d4ae232808cd7c6bc00d0142428e231fab59dae01042246097d195835ab6",
    size: 46148343
  }
};
// The Security Copilot's Nuclei templates: the tag's GitHub archive (the same bytes on two downloads, 28/11), commit for the record.
export const NUCLEI_TEMPLATES = {
  name: "nuclei-templates", version: "10.5.3", commit: "06e2a782a9a17331248f1d5b970e155b825213df",
  url: "https://github.com/projectdiscovery/nuclei-templates/archive/refs/tags/v10.5.3.tar.gz",
  sha256: "6a4b0670b52c5186391ed41bbe26de5f14a682aa7dc37aa9bec6e896accf2be5",
  size: 10341577
};
// Semgrep ships as Python; its official image pinned by digest is the binary (docker run --rm, read-only mount).
export const SEMGREP_IMAGE = "semgrep/semgrep:1.187.0@sha256:0c8dfa7aa1ca8c50233ec9110e8cd88d139dedd603d56507493f74c6f4b3e062";

export const scannerDir = (name = "trivy") => name === "trivy" ? process.env.SPACE_SECURITY_SCANNER_DIR || DEFAULT_SCANNER_DIR : `/opt/spaceapp/var/toolchains/${name}`;
const spec = (name) => {
  const found = SCANNERS[name];
  if (!found) throw new Error(`Unknown scanner ${name}; one of ${Object.keys(SCANNERS).join(", ")}.`);
  return found;
};
export const scannerPaths = (name, dir = scannerDir(name)) => ({ binary: join(dir, spec(name).version, name), cache: join(dir, "cache") });
export const trivyPaths = (dir = scannerDir()) => scannerPaths("trivy", dir);

const sha256 = (file) => new Promise((resolve, reject) => {
  const hash = createHash("sha256");
  createReadStream(file).on("data", (chunk) => hash.update(chunk)).on("end", () => resolve(hash.digest("hex"))).on("error", reject);
});

export function scannerStatus(name, dir = scannerDir(name)) {
  const tool = spec(name), paths = scannerPaths(name, dir);
  let version = null;
  if (existsSync(paths.binary)) {
    const run = spawnSync(paths.binary, tool.versionArgs, { encoding: "utf8", timeout: 30_000 });
    version = tool.versionPattern.exec(`${run.stdout ?? ""}\n${run.stderr ?? ""}`)?.[1] ?? null;
  }
  return { ok: version === tool.version, dir, pinned: tool.version, installed: version, binary: paths.binary, cache: paths.cache };
}
export const status = (dir = scannerDir()) => scannerStatus("trivy", dir);

async function downloadPinned(tool, staging) {
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { recursive: true });
  const archive = join(staging, `${tool.name}.${tool.archive ?? "tar.gz"}`);
  const response = await fetch(tool.url, { redirect: "follow" });
  if (!response.ok || !response.body) throw new Error(`${tool.name}: HTTP ${response.status}.`);
  await pipeline(Readable.fromWeb(response.body), createWriteStream(archive));
  const actual = await sha256(archive), size = (await stat(archive)).size;
  if (actual !== tool.sha256 || size !== tool.size) {
    await rm(staging, { recursive: true, force: true });
    throw new Error(`${tool.name}: SHA-256 ${actual} (${size} bytes) is not the pinned ${tool.sha256} (${tool.size} bytes).`);
  }
  return archive;
}

export async function installScanner(name, dir = scannerDir(name)) {
  if (name === NUCLEI_TEMPLATES.name) return installTemplates(dir);
  const tool = spec(name), paths = scannerPaths(name, dir);
  if (scannerStatus(name, dir).ok) return scannerStatus(name, dir);
  const staging = join(dir, `${tool.version}.installing`);
  const archive = await downloadPinned(tool, staging);
  const unpack = tool.archive === "zip"
    ? spawnSync("unzip", ["-o", "-q", archive, name, "-d", staging], { stdio: "inherit" })
    : spawnSync("tar", ["-xzf", archive, "-C", staging, name], { stdio: "inherit" });
  if (unpack.status !== 0) throw new Error(`${name}: the archive did not unpack.`);
  await chmod(join(staging, name), 0o755);
  await rm(archive);
  await rm(join(dir, tool.version), { recursive: true, force: true });
  await rename(staging, join(dir, tool.version));
  await mkdir(paths.cache, { recursive: true });
  return scannerStatus(name, dir);
}

export const templatesPaths = (dir = scannerDir(NUCLEI_TEMPLATES.name)) => ({ root: join(dir, NUCLEI_TEMPLATES.version), marker: join(dir, NUCLEI_TEMPLATES.version, ".space-pinned") });
export function templatesStatus(dir = scannerDir(NUCLEI_TEMPLATES.name)) {
  const paths = templatesPaths(dir);
  const installed = existsSync(paths.marker) ? readFileSync(paths.marker, "utf8").trim() : null;
  return { ok: installed === NUCLEI_TEMPLATES.sha256, dir, pinned: NUCLEI_TEMPLATES.version, installed: installed === NUCLEI_TEMPLATES.sha256 ? NUCLEI_TEMPLATES.version : null, root: paths.root };
}
export async function installTemplates(dir = scannerDir(NUCLEI_TEMPLATES.name)) {
  if (templatesStatus(dir).ok) return templatesStatus(dir);
  const staging = join(dir, `${NUCLEI_TEMPLATES.version}.installing`);
  const archive = await downloadPinned(NUCLEI_TEMPLATES, staging);
  const tree = join(staging, "tree");
  await mkdir(tree);
  if (spawnSync("tar", ["-xzf", archive, "-C", tree, "--strip-components=1"], { stdio: "inherit" }).status !== 0) throw new Error("nuclei-templates: the archive did not unpack.");
  await writeFile(join(tree, ".space-pinned"), `${NUCLEI_TEMPLATES.sha256}\n`);
  await rm(join(dir, NUCLEI_TEMPLATES.version), { recursive: true, force: true });
  await rename(tree, join(dir, NUCLEI_TEMPLATES.version));
  await rm(staging, { recursive: true, force: true });
  return templatesStatus(dir);
}
export const install = (dir = scannerDir()) => installScanner("trivy", dir);

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  const [flag, name = "trivy"] = process.argv.slice(2);
  const names = name === "all" ? [...Object.keys(SCANNERS), NUCLEI_TEMPLATES.name] : [name];
  const statusOf = (n) => n === NUCLEI_TEMPLATES.name ? templatesStatus() : scannerStatus(n);
  (async () => {
    if (flag === "--status") console.log(JSON.stringify(names.length === 1 ? statusOf(name) : Object.fromEntries(names.map((n) => [n, statusOf(n)])), null, 2));
    else if (flag === "--install") for (const n of names) console.log(JSON.stringify(await installScanner(n), null, 2));
    else throw new Error("Usage: space-security-scanner-setup.mjs --status [name|all] | --install [name|all]");
  })().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
