import { readFileSync } from "node:fs";
import { execFile } from "./safe-child-process.js";
import { promisify } from "node:util";
import { normalizeCodexThreadTitle, threadRenameSql } from "./codex-parity.js";
import { SPACE_AGENT_HOME } from "@space/contracts";

const execFileAsync = promisify(execFile);
const stateDbPath = process.env.CODEX_STATE_DB_PATH || `${SPACE_AGENT_HOME}/.codex/state_5.sqlite`;

async function main() {
  const threadId = process.argv[2];
  if (!threadId) {
    throw new Error("Missing thread id.");
  }
  const title = normalizeCodexThreadTitle(readFileSync(0, "utf8"));
  await execFileAsync("sqlite3", [
    stateDbPath,
    await threadRenameSql(stateDbPath, threadId, title)
  ], {
    timeout: 5000,
    maxBuffer: 64 * 1024
  });
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
