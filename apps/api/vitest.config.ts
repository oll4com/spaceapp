import { resolve } from "node:path";
import { defineConfig } from "vitest/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { shortTmpRoot } from "./tests/support/short-tmp";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const testTmp = shortTmpRoot(undefined, 66);

export default defineConfig({
  resolve: {
    alias: {
      "@space/cli-host": resolve(__dirname, "../../packages/cli-host/src/index.ts"),
      "@space/db": resolve(__dirname, "../../packages/db/src/index.ts"),
      "@space/gateway": resolve(__dirname, "../../packages/gateway/src/index.ts"),
      "@space/contracts/sentry-node": resolve(__dirname, "../../packages/contracts/src/sentry-node.ts"),
      "@space/contracts/sentry": resolve(__dirname, "../../packages/contracts/src/sentry.ts"),
      "@space/contracts": resolve(__dirname, "../../packages/contracts/src/index.ts"),
      "@space/memory-graph/recency": resolve(__dirname, "../../packages/memory-graph/src/recency.ts"),
      "@space/memory-graph": resolve(__dirname, "../../packages/memory-graph/src/index.ts"),
      "@space/opencode-control": resolve(__dirname, "../../packages/opencode-control/src/index.ts"),
      "@space/runtime/child-process-env": resolve(__dirname, "../../packages/runtime/src/child-process-env.ts"),
      "@space/runtime": resolve(__dirname, "../../packages/runtime/src/index.ts"),
      "@space/streaming": resolve(__dirname, "../../packages/streaming/src/index.ts")
    }
  },
  test: {
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.git/**"
    ],
    // Each test's own plugins folder instead of stable's /opt/spaceapp/var/plugins.
    setupFiles: ["./tests/support/isolate-plugins.ts", "./tests/support/isolate-programs.ts", "./tests/support/chrome-sandbox.ts"],
    // A Codex pane's TMPDIR (83 bytes) leaves no room for a test's Unix socket (~107 bytes): listen fails with EINVAL. Only past 66
    // bytes, where the Postgres tests' socket no longer fits anyway: the pane host's /tmp is private, so Docker cannot bind-mount from it.
    env: {
      TMPDIR: testTmp,
      // No test app reads or writes this server's Space Memory (30 MB in /opt/spaceapp/docs), whatever env it gives getApiConfig: the default
      // folder is read at import, so it is set here and not in a setup file. A folder that does not exist reads as empty memory.
      SPACE_HOST_DOCS_ROOT: path.join(testTmp, `space-test-docs-${process.pid}`),
      // Nor this server's live Sentry issues (23/12: 10 open ones failed the Monitoring route test); a missing file reads as no token.
      SPACE_SENTRY_READ_TOKEN_FILE: path.join(testTmp, `space-test-no-sentry-${process.pid}`)
    },
    maxWorkers: 2,
    minWorkers: 1,
    // Most API tests build the whole app; on the shared public-host that alone can pass 5 s under load
    // (two cli-runtimes tests in the full npm test of 2026-10-12).
    testTimeout: 20_000,
    hookTimeout: 20_000
  }
});
