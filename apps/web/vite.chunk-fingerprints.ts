import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import type { Plugin } from "vite";
import { chunkName } from "./src/features/instance-badge/chunk-fingerprint.js";

/**
 * PROBLEMS Π5 18/12: every deploy renames the entry (it holds every chunk's hashed name), so every tab was asked to reload. Each build
 * writes `assets/fingerprints-<entry>.json`: every JS/CSS file's content hash with the other files' hashes taken out of its names, so a
 * tab reloads only when a file it already runs changed (AppUpdateNotice). Kept and pruned with the assets (vite.asset-retention.ts).
 */
export function chunkFingerprints(): Plugin {
  let outDir = "";
  return {
    name: "space-chunk-fingerprints",
    apply: "build",
    enforce: "post",
    configResolved(config) { outDir = path.resolve(config.root, config.build.outDir); },
    async writeBundle(_options, bundle) {
      const files: Record<string, string> = {};
      let entry: string | null = null;
      for (const item of Object.values(bundle)) {
        if (!/\.(js|css)$/.test(item.fileName)) continue;
        const text = item.type === "chunk" ? item.code : typeof item.source === "string" ? item.source : Buffer.from(item.source).toString("utf8");
        // Sentry's debug id is a UUID of the final code, so it changes with a renamed import: left out like the hashes.
        const stable = text.replace(/[\w.-]+?-[\w-]{8}\.(?:js|css)/g, chunkName).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "uuid");
        files[item.fileName] = createHash("sha1").update(stable).digest("base64url");
        if (item.type === "chunk" && item.isEntry && /^assets\/index-/.test(item.fileName)) entry = item.fileName;
      }
      if (entry) await writeFile(path.join(outDir, "assets", `fingerprints-${path.basename(entry, ".js")}.json`), JSON.stringify({ files }));
    }
  };
}
