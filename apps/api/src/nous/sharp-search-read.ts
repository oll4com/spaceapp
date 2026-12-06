import { promisify } from "node:util";
import { SPACE_INSTALL_ROOT } from "@space/contracts";
import { execFile } from "../safe-child-process.js";

// Belluxx/sharp-search 1.1.1 without Docker (scripts/install-sharp-search.sh, docs/agents/sharp-search.md): the API user is not in the docker group.
const RUNTIME = `${SPACE_INSTALL_ROOT}/var/mcp-runtimes/sharp-search/1.1.1`;
const run = promisify(execFile);

/** space_web_read's second try at a page its site refused: fetch.py pins every hop to a checked public address and gives up after its own 30 s. */
export async function readThroughSharpSearch(url: string, runtime = RUNTIME): Promise<{ url: string; title: string; text: string }> {
  const { stdout } = await run(`${runtime}/.venv/bin/python`, ["-I", `${runtime}/fetch.py`, url], { timeout: 35_000, maxBuffer: 16 * 1024 * 1024, encoding: "utf8" });
  const page = JSON.parse(stdout) as { url?: unknown; title?: unknown; text?: unknown };
  if (typeof page.url !== "string" || typeof page.text !== "string") throw new Error("sharp-search returned no page.");
  return { url: page.url, title: typeof page.title === "string" ? page.title : "", text: page.text };
}
