import { describe, expect, it, vi } from "vitest";
import type { MemoryEntry } from "@space/contracts";
import { recallMemories, renderRecalled } from "../src/nous/memory-recall.js";

const entry = (n: number, chars = 10): MemoryEntry => ({ id: `space_memory:e${n}`, scope: "SYSTEM", roomId: null, title: `Entry ${n}`, body: `b${n} `.padEnd(chars, "x"),
  provenance: "/opt/spaceapp/docs/space_memory_2026-12.md", createdAt: "2026-12-22T01:00:00.000Z" });

describe("Nous Space Memory recall", () => {
  it("carries the best matches whole within the bound and lists the others with the id that reads them", () => {
    const [one, two, rest, ...none] = renderRecalled([entry(1, 5_000), entry(2, 2_000), entry(3, 5_000), entry(4)]);
    expect(one).toContain(entry(1, 5_000).body);
    expect(two).toContain(entry(2, 2_000).body);
    expect(rest).toBe('2 more by title (space_memory_recall {"query": "<id>"} reads one whole):\n- [space_memory:e3] 2026-12-22 01:00Z "Entry 3"\n- [space_memory:e4] 2026-12-22 01:00Z "Entry 4"');
    expect(none).toEqual([]);
  });

  it("gives a long first match whole, and no list when everything fits", () => {
    expect(renderRecalled([entry(1, 20_000)])).toEqual([expect.stringContaining(entry(1, 20_000).body)]);
    expect(renderRecalled([entry(1), entry(2)])).toHaveLength(2);
  });

  it("reads one entry by its id, and pages a search by its offset", async () => {
    const all = Array.from({ length: 30 }, (_, n) => entry(n));
    const list = vi.fn(async () => all);
    expect(await recallMemories(list, "space_memory:e7", 0)).toEqual([entry(7)]);
    expect(await recallMemories(list, "entry", 25)).toEqual(all.slice(25));
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ q: "entry" }));
  });
});
