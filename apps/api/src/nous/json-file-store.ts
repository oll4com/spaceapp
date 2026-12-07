import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** A small JSON object kept in one file under `dir` so a standing-orders mark outlives an API restart; {} when the file is missing or unreadable. */
export function jsonFileStore<T>(dir: string, name: string): { read(): Promise<Record<string, T>>; write(entries: Record<string, T>): Promise<void> } {
  return {
    read: async () => JSON.parse(await readFile(join(dir, name), "utf8").catch(() => "{}")) as Record<string, T>,
    write: async (entries) => { await mkdir(dir, { recursive: true }); await writeFile(join(dir, name), `${JSON.stringify(entries, null, 1)}\n`); }
  };
}
