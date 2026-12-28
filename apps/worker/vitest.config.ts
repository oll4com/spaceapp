import { resolve } from "node:path";
import { defineConfig } from "vitest/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { shortTmpRoot } from "../api/tests/support/short-tmp";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@space/db/native-cluster": resolve(__dirname, "../../packages/db/src/native-cluster.ts"),
      "@space/db": resolve(__dirname, "../../packages/db/src/index.ts"),
      "@space/contracts/sentry-node": resolve(__dirname, "../../packages/contracts/src/sentry-node.ts"),
      "@space/contracts": resolve(__dirname, "../../packages/contracts/src/index.ts"),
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
    // A Codex pane's TMPDIR (83 bytes) leaves no room for a test's Unix socket (~107 bytes): listen fails with EINVAL. Only past 66
    // bytes, where the Postgres tests' socket no longer fits anyway: the pane host's /tmp is private, so Docker cannot bind-mount from it.
    env: { TMPDIR: shortTmpRoot(undefined, 66) },
    maxWorkers: 2,
    minWorkers: 1
  }
});
