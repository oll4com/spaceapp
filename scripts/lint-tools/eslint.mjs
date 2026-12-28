import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

// A new worktree has no install here, so a direct eslint call failed on the import below (23/12). npm's output goes to stderr: stdout is ESLint's report.
if (!existsSync(new URL("node_modules/typescript-eslint/package.json", import.meta.url))) {
  execFileSync("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: fileURLToPath(new URL(".", import.meta.url)), stdio: ["ignore", 2, 2] });
}

// Native TypeScript 7 has no JavaScript compiler API; keep the parser on its supported compiler.
export default (await import("typescript-eslint")).default;
