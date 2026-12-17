import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { paneCliModelOptionSchema, type PaneCliModelSettings } from "@space/contracts";
import { z } from "zod";
import { createStaleWhileRevalidateCache } from "./stale-while-revalidate.js";

type Model = PaneCliModelSettings["models"][number];

/** Share only advertised options, never a pane's selected model, thread, control or credentials. */
export function createPickerCatalogCache(options: { keptPath?: string; now?: () => number; freshMs?: number } = {}) {
  const cache = createStaleWhileRevalidateCache<Model[]>({
    freshMs: options.freshMs ?? Infinity, errorTtlMs: 15_000, maxEntries: Infinity, now: options.now
  });
  const kept = readKeptCatalogs(options.keptPath);
  for (const [key, models] of kept) cache.seed(key, models);
  let keeping = Promise.resolve();
  const keep = (key: string, models: Model[]) => {
    const { keptPath } = options;
    if (!keptPath) return;
    kept.set(key, models);
    const text = JSON.stringify(Object.fromEntries(kept));
    // A lost write only costs the next restart one wait, so it never fails the read.
    keeping = keeping.then(async () => {
      await mkdir(dirname(keptPath), { recursive: true });
      await writeFile(`${keptPath}.tmp`, text, { mode: 0o600 });
      await rename(`${keptPath}.tmp`, keptPath);
    }).catch(() => undefined);
  };
  return {
    peek: cache.peek,
    load(key: string, read: () => Promise<Model[]>, mode: "daily" | "cold" | "normal" = "normal") {
      const fetch = async () => {
        const models = await read();
        keep(key, models);
        return models;
      };
      if (mode === "daily") return cache.refresh(key, fetch);
      if (mode === "cold" && cache.peek(key)) return Promise.resolve(cache.peek(key)!);
      return cache.get(key, fetch);
    }
  };
}

/** A missing, unreadable or malformed file keeps nothing: those keys wait for one load, as before. */
function readKeptCatalogs(path: string | undefined): Map<string, Model[]> {
  const kept = new Map<string, Model[]>();
  if (!path) return kept;
  try {
    for (const [key, raw] of Object.entries(JSON.parse(readFileSync(path, "utf8")))) {
      const parsed = z.array(paneCliModelOptionSchema).safeParse(raw);
      if (parsed.success && (parsed.data.length || key === "managed")) kept.set(key, parsed.data);
    }
  } catch { /* no kept catalogs */ }
  return kept;
}
