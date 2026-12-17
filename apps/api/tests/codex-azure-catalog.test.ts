import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createCodexAzureCatalog, readAzureCodexCapabilities } from "../src/codex-azure-catalog.js";

it("refreshes an already-open Codex picker from the replaced Azure snapshot and keeps the last good list", async () => {
  const dir = await mkdtemp(join(tmpdir(), "space-azure-settings-"));
  try {
    const file = join(dir, "catalog.json");
    const read = createCodexAzureCatalog(file, () => ["gpt-4.1"]);
    const native = [{ id: "astra", displayName: "Astra", isDefault: true, defaultReasoningEffort: "high", supportedReasoningEfforts: ["high"] }];
    expect(await read(native)).toEqual(native);
    const put = async (models: unknown[]) => {
      await writeFile(`${file}.tmp`, JSON.stringify({ models }));
      await rename(`${file}.tmp`, file);
    };
    await put([
      { slug: "astra", display_name: "Astra (Azure credits)", default_reasoning_level: "high",
        supported_reasoning_levels: ["low", "medium", "high", "xhigh", "max"].map(effort => ({ effort })) },
      { slug: "astra", display_name: "astra", default_reasoning_level: "low", supported_reasoning_levels: [{ effort: "low" }] },
      { slug: "astra-alias", display_name: "Astra", default_reasoning_level: null, supported_reasoning_levels: [] },
      { slug: "gpt-4.1", display_name: "gpt-4.1", default_reasoning_level: null, supported_reasoning_levels: [] }
    ]);
    const good = await read(native);
    expect(good).toEqual([
      expect.objectContaining({ id: "astra", displayName: "astra", isDefault: true, supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max"] }),
      expect.objectContaining({ id: "astra-alias", displayName: "astra-alias", defaultReasoningEffort: "none", reasoningOptions: [] })
    ]);
    await put([{ slug: "broken" }]);
    expect(await read(native)).toBe(good);
    await put([{slug:'gpt-4.1', display_name:'Retired', supported_reasoning_levels:[]}]);
    expect(await read(native)).toEqual([]);
    await put([
      {slug:'release', supported_reasoning_levels:[{effort:'xhigh'}, {effort:'max'}]},
      {slug:'alias', space_azure_identity:{model:'underlying', version:'v1'}, supported_reasoning_levels:[{effort:'low'}], ignored:true},
      {slug:'ambiguous', space_azure_identity:null, supported_reasoning_levels:[{effort:'high'}]},
      {slug:'hidden', visibility:'hide', supported_reasoning_levels:[{effort:'high'}]},
      {slug:'bad', supported_reasoning_levels:[{effort:'bad effort'}]}
    ]);
    expect(await readAzureCodexCapabilities(file)).toEqual([
      {id:'release',model:'release',efforts:['xhigh','max']},
      {id:'alias',model:'underlying',version:'v1',efforts:['low']},
      {id:'hidden',model:'hidden',efforts:[]}
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
