import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { antigravityRelease, cursorRelease, installArchive, kimiRelease } from "../src/desktop-cli-archives.js";

const sha = (file: string) => createHash("sha512").update(readFileSync(file)).digest("hex");

describe("desktop CLI archives (agy, cursor-agent, kimi)", () => {
  it("reads agy from Google's manifest and cursor-agent from Cursor's installer, and refuses anything else", async () => {
    const manifest = { version: "1.6.1", url: "https://storage.googleapis.com/x/agy.tar.gz", sha512: "a".repeat(128) };
    let asked = "";
    const agy = await antigravityRelease("darwin", "arm64", (url) => { asked = url; return Promise.resolve(JSON.stringify(manifest)); });
    expect(asked).toMatch(/\/manifests\/darwin_arm64\.json$/);
    expect(agy).toEqual({ version: "1.6.1", url: manifest.url, checksum: `sha512:${"a".repeat(128)}`, strip: 0, file: "antigravity" });
    await expect(antigravityRelease("linux", "x64", () => Promise.resolve(JSON.stringify({ ...manifest, url: "https://evil.example/agy.tar.gz" })))).rejects.toThrow();
    await expect(antigravityRelease("linux", "x64", () => Promise.resolve(JSON.stringify({ ...manifest, sha512: "short" })))).rejects.toThrow();
    expect(await antigravityRelease("win32", "x64", () => Promise.reject(new Error("not asked")))).toBeNull();

    const script = 'OS="linux"\nDOWNLOAD_URL="https://downloads.cursor.com/lab/2026.12.15-99da7c2/${OS}/${ARCH}/agent-cli-package.tar.gz"\n';
    const sum = "af67770ce88e20bd9271acf9f72f2b734aa8a1b4d2d3b557691358ced1c46343";
    const cursor = (url: string) => Promise.resolve(url.endsWith(".sha256") ? `${sum}  agent-cli-package.tar.gz\n` : script);
    expect(await cursorRelease("linux", "arm64", cursor)).toEqual({ version: "2026.12.15-99da7c2",
      url: "https://downloads.cursor.com/lab/2026.12.15-99da7c2/linux/arm64/agent-cli-package.tar.gz", checksum: `sha256:${sum}`, strip: 1, file: "cursor-agent" });
    await expect(cursorRelease("linux", "x64", (url) => Promise.resolve(url.endsWith(".sha256") ? "<html>" : script))).rejects.toThrow(/SHA-256/);
    await expect(cursorRelease("linux", "x64", () => Promise.resolve('DOWNLOAD_URL="https://evil.example/a.tar.gz"'))).rejects.toThrow();

    const base = "https://github.com/MoonshotAI/kimi-code/releases/download/%40moonshot-ai/kimi-code%402.10.1";
    const asset = (name: string, digest = `sha256:${"b".repeat(64)}`) => ({ name, digest, browser_download_url: `${base}/${name}` });
    const releases = [{ tag_name: "kimi-code-desktop@1.7.1", assets: [asset("kimi-code-linux-x64.tar.gz")] },
      { tag_name: "@moonshot-ai/kimi-code@2.11.0-canary.1", prerelease: true, assets: [asset("kimi-code-linux-x64.tar.gz")] },
      { tag_name: "@moonshot-ai/kimi-code@2.10.1", assets: [asset("kimi-code-linux-x64.tar.gz"), asset("kimi-code-darwin-arm64.tar.gz", "sha256:bad")] }];
    const kimi = (platform: string, arch: string) => kimiRelease(platform, arch, () => Promise.resolve(JSON.stringify(releases)));
    expect(await kimi("linux", "x64")).toEqual({ version: "2.10.1", url: `${base}/kimi-code-linux-x64.tar.gz`, checksum: `sha256:${"b".repeat(64)}`, strip: 0, file: "kimi" });
    await expect(kimi("darwin", "arm64")).rejects.toThrow();
    await expect(kimi("linux", "arm64")).rejects.toThrow();
  });

  it("installs a checked archive under its version, renames the executable, and leaves nothing on a bad checksum", async () => {
    const root = mkdtempSync(join(tmpdir(), "space-archive-"));
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "antigravity"), "#!/bin/sh\necho agy\n");
    const archive = join(root, "agy.tar.gz");
    execFileSync("tar", ["-czf", archive, "-C", join(root, "src"), "antigravity"]);
    const fetchTo = (_url: string, file: string, algorithm: string) => { copyFileSync(archive, file); return Promise.resolve(createHash(algorithm).update(readFileSync(archive)).digest("hex")); };
    const home = join(root, "tools", "gemini");
    mkdirSync(home, { recursive: true });

    await expect(installArchive(home, { version: "1.6.1", url: "https://x.test/a", checksum: `sha512:${"0".repeat(128)}`, strip: 0, file: "antigravity" }, "agy", fetchTo))
      .rejects.toThrow(/SHA512/);
    expect(readdirSync(home)).toEqual([]);

    await installArchive(home, { version: "1.6.1", url: "https://x.test/a", checksum: `sha512:${sha(archive)}`, strip: 0, file: "antigravity" }, "agy", fetchTo);
    expect(readFileSync(join(home, "current"), "utf8")).toBe("1.6.1");
    expect(statSync(join(home, "1.6.1", "agy")).mode & 0o111).toBe(0o111);
    expect(execFileSync(join(home, "1.6.1", "agy"), { encoding: "utf8" })).toBe("agy\n");
    expect(existsSync(join(home, "1.6.1", "antigravity"))).toBe(false);
    expect(readdirSync(home).sort()).toEqual(["1.6.1", "current"]);
  });
});
