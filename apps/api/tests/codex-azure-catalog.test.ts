import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createCodexAzureCatalog } from "../src/codex-azure-catalog.js";

it("refreshes an already-open Codex picker from the replaced Azure snapshot and keeps the last good list", async () => {
  const dir = await mkdtemp(join(tmpdir(), "space-azure-settings-"));
  try {
    const file = join(dir, "catalog.json");
    const read = createCodexAzureCatalog(file);
    const native = [{ id: "astra", displayName: "Astra", isDefault: true, defaultReasoningEffort: "high", supportedReasoningEfforts: ["high"] }];
    expect(await read(native)).toBe(native);
    const put = async (models: unknown[]) => {
      await writeFile(`${file}.tmp`, JSON.stringify({ models }));
      await rename(`${file}.tmp`, file);
    };
    await put([
      { slug: "astra", display_name: "Astra", default_reasoning_level: "high",
        supported_reasoning_levels: ["low", "medium", "high", "xhigh", "max"].map(effort => ({ effort })) },
      { slug: "gpt-4.1", display_name: "GPT-4.1", default_reasoning_level: null, supported_reasoning_levels: [] }
    ]);
    const good = await read(native);
    expect(good).toEqual([
      expect.objectContaining({ id: "astra", supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max"] }),
      expect.objectContaining({ id: "gpt-4.1", defaultReasoningEffort: "none", reasoningOptions: [] })
    ]);
    await put([{ slug: "broken" }]);
    expect(await read(native)).toBe(good);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
