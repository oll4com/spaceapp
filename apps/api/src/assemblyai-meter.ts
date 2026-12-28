import { appendFile, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { LIVEKIT_LEDGER } from "./livekit-meter.js";

/** AssemblyAI has no usage API, so Space keeps one line per Live session: when it ended and the seconds it was open, which is what AssemblyAI bills. */
const ASSEMBLYAI_LEDGER = join(dirname(LIVEKIT_LEDGER), "assemblyai-realtime.log");
export const recordAssemblyAi = (seconds: number, path = ASSEMBLYAI_LEDGER) => appendFile(path, `${new Date().toISOString()} ${seconds}\n`);
export async function assemblyAiSeconds(path = ASSEMBLYAI_LEDGER): Promise<number> {
  const text = await readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return ""; throw error; });
  return text.split("\n").reduce((sum, line) => sum + (Number(line.split(" ")[1]) || 0), 0);
}
