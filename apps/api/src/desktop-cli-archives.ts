// SpaceApp Native (plan clipboard:h1Gkm3AUkEMV, Phase 4.4): CLIs that do not ship on npm, installed from their vendor's own archive
// into the app's folder, with the same version-folder layout as the npm installs (desktop-cli-adapter.ts).
import { createHash } from "node:crypto";
import { chmodSync, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { childProcessEnv } from "./child-process-env.js";
import { spawn } from "./safe-child-process.js";

/** One platform's release: a .tar.gz, its checksum when the vendor publishes one ("sha512:<hex>" or "sha256:<hex>", GitHub's
 * `digest` form), and the executable inside it. */
export interface ArchiveRelease { version: string; url: string; checksum: string | null; strip: number; file: string }

const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const fetchText = async (url: string): Promise<string> => {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${url} answered HTTP ${response.status}.`);
  return response.text();
};
const unixArch = (arch: string) => (arch === "arm64" ? "arm64" : "x64");

// The manifest scripts/cli-maintenance-adapters.mjs reads for the server (antigravity-manifest), one per platform.
const ANTIGRAVITY_MANIFESTS = "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests";

/** agy: Google's manifest (url and SHA-512). null on Windows. */
export async function antigravityRelease(platform: string = process.platform, arch: string = process.arch, read = fetchText): Promise<ArchiveRelease | null> {
  // shortcut: Windows ships a bare .exe, not an archive; add it with a public-host proof.
  if (platform !== "linux" && platform !== "darwin") return null;
  const manifest = JSON.parse(await read(`${ANTIGRAVITY_MANIFESTS}/${platform}_${arch === "arm64" ? "arm64" : "amd64"}.json`)) as Record<string, unknown>;
  const { version, url, sha512 } = manifest;
  if (typeof version !== "string" || !VERSION.test(version) || typeof url !== "string" || !url.startsWith("https://storage.googleapis.com/")
    || typeof sha512 !== "string" || !/^[0-9a-f]{128}$/.test(sha512)) throw new Error("The Antigravity release manifest is invalid.");
  return { version, url, checksum: `sha512:${sha512}`, strip: 0, file: "antigravity" };
}

/** cursor-agent: the version Cursor's own installer names. No checksum is published: HTTPS from downloads.cursor.com is the trust, as with that installer. */
export async function cursorRelease(platform: string = process.platform, arch: string = process.arch, read = fetchText): Promise<ArchiveRelease | null> {
  // shortcut: Windows has its own PowerShell installer; add it with a public-host proof.
  if (platform !== "linux" && platform !== "darwin") return null;
  const version = /^DOWNLOAD_URL="https:\/\/downloads\.cursor\.com\/lab\/(\d+\.\d+\.\d+-[0-9A-Za-z.-]+)\/\$\{OS\}\/\$\{ARCH\}\/agent-cli-package\.tar\.gz"$/m
    .exec(await read("https://cursor.com/install"))?.[1];
  if (!version) throw new Error("Cursor's installer no longer names a release this app can read.");
  const url = `https://downloads.cursor.com/lab/${version}/${platform}/${unixArch(arch)}/agent-cli-package.tar.gz`;
  // Cursor's download server keeps `<archive>.sha256` next to each archive (its installer does not check it; 18/12 it matched).
  const sha256 = /^([0-9a-f]{64})\s/.exec(await read(`${url}.sha256`))?.[1];
  if (!sha256) throw new Error("Cursor's download server no longer publishes a SHA-256 for this release.");
  return { version, url, checksum: `sha256:${sha256}`, strip: 1, file: "cursor-agent" };
}

const KIMI = "MoonshotAI/kimi-code";
// The repo also releases Kimi Code Desktop and canaries; only the CLI's stable tags count (as cli-maintenance-adapters.mjs).
const KIMI_TAG = "@moonshot-ai/kimi-code@";

/** kimi: the newest stable CLI release on GitHub, with the SHA-256 GitHub records for the asset. */
export async function kimiRelease(platform: string = process.platform, arch: string = process.arch, read = fetchText): Promise<ArchiveRelease | null> {
  // shortcut: Windows has a win32 archive too; add it with a public-host proof.
  if (platform !== "linux" && platform !== "darwin") return null;
  const releases = JSON.parse(await read(`https://api.github.com/repos/${KIMI}/releases?per_page=50`)) as Array<{
    tag_name?: unknown; prerelease?: unknown; draft?: unknown; assets?: Array<{ name?: unknown; digest?: unknown; browser_download_url?: unknown }> }>;
  const release = releases.find((item) => typeof item.tag_name === "string" && item.tag_name.startsWith(KIMI_TAG) && !item.prerelease && !item.draft);
  const version = String(release?.tag_name ?? "").slice(KIMI_TAG.length);
  const asset = release?.assets?.find((item) => item.name === `kimi-code-${platform}-${unixArch(arch)}.tar.gz`);
  const url = asset?.browser_download_url, digest = asset?.digest;
  if (!VERSION.test(version) || typeof url !== "string" || !url.startsWith(`https://github.com/${KIMI}/releases/download/`)
    || typeof digest !== "string" || !/^sha256:[0-9a-f]{64}$/.test(digest)) throw new Error("Kimi's GitHub release has no checked archive for this computer.");
  return { version, url, checksum: digest, strip: 0, file: "kimi" };
}

/** Streams the archive to `file`; returns its hash (hex) by `algorithm`. */
export async function download(url: string, file: string, algorithm: string): Promise<string> {
  const response = await fetch(url, { signal: AbortSignal.timeout(30 * 60_000) });
  if (!response.ok || !response.body) throw new Error(`${url} answered HTTP ${response.status}.`);
  const hash = createHash(algorithm);
  await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), async function* (source: AsyncIterable<Buffer>) {
    for await (const chunk of source) {
      hash.update(chunk);
      yield chunk;
    }
  }, createWriteStream(file));
  return hash.digest("hex");
}

function untar(archive: string, folder: string, strip: number): Promise<void> {
  return new Promise((resolve, reject) => {
    spawn("tar", ["-xzf", archive, "-C", folder, ...(strip ? [`--strip-components=${strip}`] : [])], { env: childProcessEnv(), stdio: "ignore" })
      .on("error", reject).on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`tar exited ${code}.`))));
  });
}

/** Moves a finished staging folder to `<home>/<version>` and points `current` at it (a rename, so a running pane keeps its files). */
export function placeVersion(home: string, staging: string, version: string): void {
  const target = join(home, version);
  if (existsSync(target)) rmSync(staging, { recursive: true, force: true });
  else renameSync(staging, target);
  let previous: string | null = null;
  try {
    previous = readFileSync(join(home, "current"), "utf8").trim();
  } catch { /* first install */ }
  writeFileSync(join(home, "current.tmp"), version);
  renameSync(join(home, "current.tmp"), join(home, "current"));
  // The version before stays for a pane that still runs it; older ones go. shortcut: a pane open across two updates loses its files.
  for (const entry of readdirSync(home)) {
    if (/^\d/.test(entry) && entry !== version && entry !== previous) rmSync(join(home, entry), { recursive: true, force: true });
  }
}

/** Downloads, checks the SHA-512 when there is one, unpacks and names the executable `binary`; throws and leaves nothing on failure. */
export async function installArchive(home: string, release: ArchiveRelease, binary: string, fetchTo = download): Promise<void> {
  const staging = join(home, `.new-${process.pid}`);
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  try {
    const archive = join(home, `.archive-${process.pid}.tar.gz`);
    try {
      const [algorithm = "sha512", expected] = release.checksum?.split(":") ?? [];
      const digest = await fetchTo(release.url, archive, algorithm);
      if (expected && digest !== expected) throw new Error(`The download does not match the published ${algorithm.toUpperCase()}; nothing was installed.`);
      await untar(archive, staging, release.strip);
    } finally {
      rmSync(archive, { force: true });
    }
    if (release.file !== binary) renameSync(join(staging, release.file), join(staging, binary));
    chmodSync(join(staging, binary), 0o755);
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    throw error;
  }
  placeVersion(home, staging, release.version);
}
