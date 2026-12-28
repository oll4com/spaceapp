import { sentryWebBuild } from "./vite.sentry.js";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { searchForWorkspaceRoot, type Rollup } from "vite";
import { defineConfig } from "vitest/config";
import { retainOpenTabAssets } from "./vite.asset-retention.js";
import { chunkFingerprints } from "./vite.chunk-fingerprints.js";
import { entrySharedChunk, stableImports } from "./vite.stable-imports.js";
import react from "@vitejs/plugin-react";
import { demoBundleBoundaryPlugin } from "./vite.demo-boundary.js";

export function manualChunkForModule(moduleId: string): string | undefined {
  const normalizedId = moduleId.replaceAll("\\", "/");
  if (
    normalizedId.includes("/node_modules/react/") ||
    normalizedId.includes("/node_modules/react-dom/") ||
    normalizedId.includes("/node_modules/scheduler/")
  ) return "vendor-react";
  if (normalizedId.includes("/node_modules/@xterm/")) return "vendor-xterm";
  if (normalizedId.includes("/node_modules/lucide-react/")) return "vendor-icons";
  if (normalizedId.includes("/node_modules/zod/")) return "vendor-validation";
  // The app shell's libraries no deploy changes: in their own chunk they stay cached while App is fetched again. Not motion: it loads lazily.
  if (/\/node_modules\/(tldts|tldts-core|react-markdown|remark-[^/]+|micromark[^/]*|mdast-[^/]+|hast-[^/]+|unified|vfile[^/]*|property-information)\//.test(normalizedId)) return "vendor-shell";
  return undefined;
}

/** Worktrees link packages to the live checkout's node_modules; Vite denies `?raw` imports of the real files outside its allow list. */
export function serverFsAllow(): string[] {
  const iconPackage = dirname(dirname(dirname(createRequire(import.meta.url).resolve("@phosphor-icons/core/assets/regular/rocket.svg"))));
  return [searchForWorkspaceRoot(process.cwd()), iconPackage];
}

export default defineConfig(async ({ command }) => {
  const sentry = await sentryWebBuild(process.env, command);
  const entryShared = entrySharedChunk();
  return {
  plugins: [react(), demoBundleBoundaryPlugin(), stableImports(), retainOpenTabAssets(), chunkFingerprints(), ...sentry.plugins],
  // The icon package ships as source; the alias keeps worktrees (which share live node_modules) resolving this checkout.
  resolve: { alias: [{ find: /^@space\/icons$/, replacement: fileURLToPath(new URL("../../packages/icons/src/app-icons.tsx", import.meta.url)) }] },
  build: {
    sourcemap: sentry.sourcemap,
    emptyOutDir: false,
    cssCodeSplit: true,
    rollupOptions: {
      output: {
        manualChunks: (id: string, api: Rollup.ManualChunkMeta) => manualChunkForModule(id) ?? entryShared(id, api)
      }
    }
  },
  server: {
    host: process.env.SPACE_WEB_HOST ?? "0.0.0.0",
    port: Number.parseInt(process.env.SPACE_WEB_PORT ?? "4911", 10),
    fs: { allow: serverFsAllow() },
    proxy: {
      "/api": "http://127.0.0.1:4910",
      "/plugins": "http://127.0.0.1:4910",
      "/healthz": "http://127.0.0.1:4910",
      "/readyz": "http://127.0.0.1:4910",
      "/version": "http://127.0.0.1:4910"
    }
  },
  test: {
    // Node 26 enables its own Web Storage globals; use jsdom storage in browser tests.
    execArgv: ["--no-experimental-webstorage"],
    environment: "jsdom",
    globals: true,
    // public-host runs many agents at once. With the default one worker per core, a full web run
    // loaded the host so far that about 400 rendering tests passed the 5 s limit (2026-10-12);
    // with 4 workers and 20 s the same files had no timeouts.
    maxWorkers: 4,
    testTimeout: 20_000,
    // Shared CI runners (GitHub) occasionally miss a 1 s waitFor in the long jsdom UI tests; locally a failure stays a failure.
    retry: process.env.CI ? 2 : 0,
    hookTimeout: 20_000,
    setupFiles: ["./tests/setup-testing-library.ts"],
    // Worktrees share node_modules with the live checkout, so tests pin the contracts package to
    // this checkout's source (the API suite does the same); builds keep resolving the built package.
    alias: [{ find: /^@space\/contracts$/, replacement: fileURLToPath(new URL("../../packages/contracts/src/index.ts", import.meta.url)) }]
  }
  };
});
