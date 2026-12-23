import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { jsonFileStore } from "../src/nous/json-file-store.js";

it("never shows a read half of a write (SPACEAPP-API-2S)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "space-json-store-"));
  try {
    const store = jsonFileStore<string>(dir, "state.json");
    expect(await store.read()).toEqual({});
    const entries = { a: "x".repeat(4_000_000) };
    await store.write(entries);
    let writing = true;
    const writes = (async () => { for (let round = 0; round < 10; round += 1) await store.write(entries); })().finally(() => { writing = false; });
    while (writing) expect((await store.read()).a?.length).toBe(4_000_000);
    await writes;
    expect(await readdir(dir)).toEqual(["state.json"]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
